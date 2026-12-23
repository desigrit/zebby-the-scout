package com.desigrit.zebby.network

import android.net.Uri
import com.desigrit.zebby.data.*
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okio.source
import okio.buffer
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.math.BigInteger
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.RSAPublicKeySpec
import java.util.Base64
import kotlin.coroutines.coroutineContext

private const val AUTH="https://auth.openai.com"
private const val API="https://api.openai.com/v1"
private const val TOKEN="$AUTH/api/accounts/oauth/token"
private const val DIRECT="chatgpt.tokens.use.direct"
private fun JSONArray.objects()=(0 until length()).mapNotNull { optJSONObject(it) }
internal fun planModels(data:JSONObject)=data.getJSONArray("models").objects().filter {
    it.optString("visibility")=="list" && it.optString("slug").matches(Regex("[\\w.:/-]{1,160}")) && it.optString("display_name").isNotBlank()
}.distinctBy { it.getString("slug") }.take(100).map { m ->
    val efforts=m.optJSONArray("supported_reasoning_levels") ?: JSONArray()
    val levels=(0 until efforts.length()).map { efforts.optJSONObject(it)?.optString("effort") ?: efforts.optString(it) }
        .filter { it in setOf("none","minimal","low","medium","high","xhigh","max","ultra") }.distinct()
    Model(m.getString("slug"),m.getString("display_name").take(120),"chatgpt",false,levels,
        m.optString("default_reasoning_level").takeIf { it in levels } ?: "default")
}
internal fun callback(url:String,state:String):HttpUrl? {
    if(!url.startsWith("/auth/callback?")) return null
    val result=("http://127.0.0.1"+url).toHttpUrlOrNull() ?: return null
    return result.takeIf { it.encodedPath=="/auth/callback" && it.queryParameterValues("state").singleOrNull()==state }
}

// A DNS failure happens before an HTTP request is sent. Never replay a single-use
// code after an HTTP response, a dropped connection, or a read timeout.
internal suspend fun <T> retryChatDns(
    failure:String="Can’t reach ChatGPT. Switch networks and try again.",
    pause:suspend (Long)->Unit={ delay(it) },
    request:suspend ()->T
):T {
    val delays=longArrayOf(1000,3000,7000)
    var attempt=0
    while(true) {
        coroutineContext.ensureActive()
        try { return request() }
        catch(e:IOException) {
            // Http.json and coroutine stack recovery can each add an IOException.
            // Only unwrap plain wrappers, never a timeout or an HTTP failure.
            val cause=generateSequence<Throwable>(e) { it.cause }.take(8)
                .firstOrNull { it.javaClass!=IOException::class.java }
            if(cause !is UnknownHostException) throw e
            if(attempt==delays.size) throw IOException(failure,e)
            pause(delays[attempt++])
        }
    }
}

// Sign in with ChatGPT for local open-source apps. Only the system browser sees the login page.
class ChatPlan(private val http:Http,private val vault:Secrets) {
    private val mutex=Mutex()
    private val listener=Mutex()
    private fun profile()=JSONObject(vault.get("chatgpt").ifBlank { "{}" })
    private fun write(p:JSONObject)=vault.put("chatgpt",p.toString())
    private fun account(p:JSONObject,id:String):JSONObject=p.optJSONObject("accounts")?.optJSONObject(id)
        ?: error("Connect your ChatGPT account in Settings.")
    fun accounts():List<Pair<String,String>> {
        val a=profile().optJSONObject("accounts") ?: return emptyList()
        return a.keys().asSequence().map { it to a.getJSONObject(it).getString("label") }.toList()
    }
    fun models(id:String):List<Model> = profile().optJSONObject("accounts")?.optJSONObject(id)?.optJSONObject("catalog")?.let { planModels(it) }.orEmpty()
    private suspend fun endpoint(name:String):String {
        val doc=http.json("$AUTH/.well-known/openid-configuration",deadlineSeconds=15)
        val url=doc.getString(name).toHttpUrl()
        require(doc.getString("issuer")==AUTH && url.isHttps && url.host=="auth.openai.com" && url.port==443 &&
            url.username.isEmpty() && url.password.isEmpty())
        return url.toString()
    }
    private suspend fun identity(token:String,client:String,nonce:String?):JSONObject {
        val parts=token.split(".")
        require(parts.size==3 && token.length<30000)
        val decoder=Base64.getUrlDecoder()
        val header=JSONObject(String(decoder.decode(parts[0]),Charsets.UTF_8))
        require(header.getString("alg")=="RS256")
        val keysUrl=retryChatDns { endpoint("jwks_uri") }
        val jwk=retryChatDns { http.json(keysUrl,deadlineSeconds=15) }.getJSONArray("keys").objects().firstOrNull {
            it.optString("kid")==header.getString("kid") && it.optString("kty")=="RSA" &&
                it.optString("alg","RS256")=="RS256" && it.optString("use","sig")=="sig"
        } ?: error("Unable to verify ChatGPT sign-in.")
        fun field(name:String)=BigInteger(1,decoder.decode(jwk.getString(name)))
        val key=KeyFactory.getInstance("RSA").generatePublic(RSAPublicKeySpec(field("n"),field("e")))
        val verifier=Signature.getInstance("SHA256withRSA")
        verifier.initVerify(key)
        verifier.update((parts[0]+"."+parts[1]).toByteArray())
        require(verifier.verify(decoder.decode(parts[2]))) { "Unable to verify ChatGPT sign-in." }
        val claims=JSONObject(String(decoder.decode(parts[1]),Charsets.UTF_8))
        val aud=if(claims.optJSONArray("aud")!=null) jsonArray(claims.getJSONArray("aud").toString()) else listOf(claims.getString("aud"))
        val time=System.currentTimeMillis()/1000
        require(claims.getString("iss")==AUTH && client in aud && (aud.size==1 || claims.optString("azp")==client) &&
            claims.getLong("exp")>time && claims.getLong("iat")<=time+60 && claims.getString("sub").isNotBlank() &&
            (nonce==null || claims.getString("nonce")==nonce)) { "ChatGPT identity could not be verified." }
        return claims
    }
    private suspend fun receive(server:ServerSocket,state:String):HttpUrl {
        server.soTimeout=700
        val deadline=System.nanoTime()+180_000_000_000L
        while(System.nanoTime()<deadline) {
            coroutineContext.ensureActive()
            try {
                server.accept().use { client ->
                    client.soTimeout=2000
                    val source=client.source().buffer()
                    val request=source.readUtf8LineStrict(16384).split(' ')
                    if(request.size!=3 || request.first()!="GET") return@use
                    val result=callback(request[1],state) ?: return@use
                    val message=if(!result.queryParameterValues("code").singleOrNull().isNullOrBlank() && "error" !in result.queryParameterNames)
                        "Close this tab and return to Zebby to finish connecting ChatGPT."
                    else "ChatGPT sign-in was cancelled. Return to Zebby."
                    client.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\n"+
                        "Content-Length: "+message.length+"\r\nConnection: close\r\n\r\n"+message).toByteArray())
                    return result
                }
            } catch(_:SocketTimeoutException) { continue }
            catch(_:java.io.IOException) { continue }
        }
        error("ChatGPT sign-in timed out. Try again.")
    }
    private fun tokens(a:JSONObject,result:JSONObject) {
        if(!a.has("refresh") || result.has("scope")) require(DIRECT in result.optString("scope").split(" ")) { "Allow ChatGPT plan usage when connecting." }
        require(result.optString("token_type").equals("bearer",true) && result.getLong("expires_in") in 1L..86400L)
        a.put("access",result.getString("access_token")).put("expiry",System.currentTimeMillis()+result.getLong("expires_in")*1000)
        if(result.has("refresh_token")) a.put("refresh",result.getString("refresh_token"))
        require(a.getString("refresh").isNotBlank())
    }
    suspend fun connect(previous:String="",awaitReturn:suspend ()->Unit,open:suspend (Uri)->Unit):String=listener.withLock {
        val existing=previous.takeIf { it.isNotBlank() }?.let { account(profile(),it).getString("client") }
        val host=mutex.withLock {
            val p=profile()
            p.optString("host").ifBlank { ("urn:uuid:"+id()).also { write(p.put("host",it)) } }
        }
        val state=randomSecret()
        val nonce=randomSecret()
        val verifier=randomSecret()
        val (redirect,result)=ServerSocket(0,4,InetAddress.getByName("127.0.0.1")).use { socket ->
            val callback="http://127.0.0.1:"+socket.localPort+"/auth/callback"
            val url="$AUTH/api/accounts/authorize".toHttpUrl().newBuilder()
            if(existing==null) url.addQueryParameter("agent_name_hint","Zebby")
            mapOf("client_id" to (existing ?: "dynamic_agent_client"),"ext_agent_host_id" to host,
                "response_type" to "code","redirect_uri" to callback,"scope" to "openid profile email offline_access resource.invoke $DIRECT",
                "resource" to API,"state" to state,"nonce" to nonce,"code_challenge_method" to "S256","code_challenge" to challenge(verifier))
                .forEach { (k,v)->url.addQueryParameter(k,v) }
            open(Uri.parse(url.build().toString()))
            callback to receive(socket,state)
        }
        val code=result.queryParameterValues("code").singleOrNull()?.takeIf { it.isNotBlank() && "error" !in result.queryParameterNames }
            ?: error("ChatGPT sign-in was cancelled.")
        val client=result.queryParameterValues("client_id").singleOrNull() ?: existing.orEmpty()
        require((existing==null || existing==client) && client!="dynamic_agent_client" && client.matches(Regex("[\\w.-]{1,200}"))) { "ChatGPT registration was incomplete." }
        // The browser can reach OpenAI while Android restricts Zebby's background data.
        // Keep the callback in memory and close the listener before waiting for the app.
        withTimeoutOrNull(90_000) { awaitReturn() } ?: error("ChatGPT sign-in timed out. Try again.")
        val grant=retryChatDns {
            http.form(TOKEN,mapOf("grant_type" to "authorization_code","client_id" to client,"code" to code,
                "code_verifier" to verifier,"redirect_uri" to redirect,"resource" to API),"ChatGPT")
        }
        val claims=identity(grant.getString("id_token"),client,nonce)
        val id=claims.getString("sub")
        require(existing==null || id==previous) { "Choose the same ChatGPT account when reconnecting." }
        val a=JSONObject().put("label",claims.optString("email","ChatGPT account").take(200)).put("client",client)
        tokens(a,grant)
        mutex.withLock {
            val p=profile()
            val accounts=p.optJSONObject("accounts") ?: JSONObject()
            write(p.put("accounts",accounts.put(id,a)))
        }
        id
    }
    private suspend fun bearer(id:String)=mutex.withLock {
        val p=profile()
        val a=account(p,id)
        if(a.getLong("expiry")<=System.currentTimeMillis()+90000) {
            val client=a.getString("client")
            val grant=retryChatDns {
                http.form(TOKEN,mapOf("grant_type" to "refresh_token","client_id" to client,
                    "refresh_token" to a.getString("refresh"),"resource" to API),"ChatGPT")
            }
            if(grant.has("id_token")) require(identity(grant.getString("id_token"),client,null).getString("sub")==id)
            tokens(a,grant)
            write(p)
        }
        mapOf("Authorization" to "Bearer "+a.getString("access"))
    }
    suspend fun disconnect(id:String)=mutex.withLock {
        val p=profile()
        val a=account(p,id)
        p.getJSONObject("accounts").remove(id)
        write(p)
        try {
            http.form(endpoint("revocation_endpoint"),mapOf("token" to a.getString("refresh"),
                "token_type_hint" to "refresh_token","client_id" to a.getString("client")),"ChatGPT")
        } catch(_:Exception) { error("Removed from this phone. Revoke the connection in ChatGPT settings.") }
    }
    suspend fun refresh(id:String):List<Model> {
        val headers=bearer(id)
        val result=retryChatDns("ChatGPT is connected. Switch networks, then refresh models in Manage accounts.") {
            http.json("$API/models",headers=headers,deadlineSeconds=30)
        }
        val models=planModels(result)
        require(models.isNotEmpty()) { "No models are available on this ChatGPT account." }
        mutex.withLock {
            val p=profile()
            account(p,id).put("catalog",result)
            write(p)
        }
        return models
    }
    suspend fun generate(id:String,model:String,thinking:String,instructions:String,input:JSONObject,kind:String,schema:JSONObject):String {
        val selected=models(id).firstOrNull { it.id==model } ?: error("Refresh your ChatGPT models in Settings.")
        val format=JSONObject().put("type","json_schema").put("name","zebby_$kind").put("strict",true).put("schema",schema)
        val text=JSONObject().put("type","input_text").put("text",input.toString())
        val body=JSONObject().put("instructions",instructions).put("model",model).put("store",false).put("stream",true)
            .put("input",JSONArray().put(JSONObject().put("role","user").put("content",JSONArray().put(text))))
            .put("text",JSONObject().put("format",format))
        if(thinking!="default" && thinking.isNotBlank()) {
            require(thinking in selected.levels) { "Choose a supported ChatGPT thinking level." }
            body.put("reasoning",JSONObject().put("effort",thinking))
        }
        return http.consume(http.response("$API/responses",body,bearer(id)+("Accept" to "text/event-stream"))) { r ->
            require(r.isSuccessful) { when(r.code) {
                401,403 -> "Reconnect your ChatGPT account in Settings."
                429,402 -> "ChatGPT usage limit reached. Try again later."
                else -> "ChatGPT could not complete the analysis ("+r.code+")."
            } }
            readPlanStream(r.body!!.source())
        }
    }
}

internal suspend fun readPlanStream(source:okio.BufferedSource):String {
    val text=StringBuilder()
    var size=0
    val data=StringBuilder()
    while(!source.exhausted()) {
        coroutineContext.ensureActive()
        val line=source.readUtf8LineStrict(2L*1024*1024)
        size+=line.length+1
        require(size<8*1024*1024) { "ChatGPT returned too much data." }
        if(line.startsWith("data:")) data.appendLine(line.substring(5).trimStart())
        if(line.isNotEmpty() || data.isEmpty()) continue
        if(data.toString().trim()=="[DONE]") break
        val event=JSONObject(data.toString())
        data.clear()
        when(event.getString("type")) {
            "response.output_text.delta" -> text.append(event.getString("delta"))
            "response.failed","response.incomplete","error" -> error("ChatGPT stopped before completing the result.")
            "response.completed" -> {
                val response=event.getJSONObject("response")
                require(response.getString("status")=="completed")
                val parts=response.optJSONArray("output")?.objects().orEmpty().flatMap { it.optJSONArray("content")?.objects().orEmpty() }
                require(parts.none { it.optString("type")=="refusal" }) { "ChatGPT declined this request." }
                val answer=parts.filter { it.optString("type")=="output_text" }.joinToString("") { it.getString("text") }.ifBlank { text.toString() }
                require(answer.length in 2..250000) { "ChatGPT returned an incomplete result." }
                JSONObject(answer)
                return answer
            }
        }
    }
    error("ChatGPT disconnected before completing the result.")
}
