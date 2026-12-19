package com.desigrit.zebby.network

import android.accounts.Account
import android.content.Context
import android.net.Uri
import com.desigrit.zebby.data.*
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import okhttp3.FormBody
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

internal fun url64(bytes:ByteArray)=Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
internal fun randomSecret()=url64(ByteArray(32).also { SecureRandom().nextBytes(it) })
internal fun challenge(verifier:String)=url64(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))

internal fun Http.form(endpoint:String,values:Map<String,String>,name:String):JSONObject {
    val data=FormBody.Builder().apply { values.forEach { (k,v)->add(k,v) } }.build()
    val request=Request.Builder().url(endpoint).post(data).build()
    return client.newCall(request).execute().use { response ->
        if(!response.isSuccessful) throw HttpFailure(response.code,"Reconnect $name to continue.")
        val raw=Http.bounded(response,256*1024)
        if(raw.isBlank()) JSONObject() else JSONObject(raw)
    }
}

private const val MS="https://login.microsoftonline.com/common/oauth2/v2.0"
private const val CLIENT="ab040015-acd7-4c98-88a5-2c7b7f85d6ba"
private const val CALLBACK="msauth://com.desigrit.zebby.debug/h9tJtBhorn3y5%2B0oSQMnZ8a8zfY%3D"
private const val MS_SCOPE="offline_access https://graph.microsoft.com/Files.ReadWrite"

class DriveAuth(private val http:Http,private val vault:Secrets) {
    fun authorize():Uri {
        val verifier=randomSecret()
        val state=randomSecret()
        vault.put("ms-pending",JSONObject().put("verifier",verifier).put("state",state).put("started",System.currentTimeMillis()).toString())
        val url="$MS/authorize".toHttpUrl().newBuilder()
        mapOf("client_id" to CLIENT,"response_type" to "code","redirect_uri" to CALLBACK,
            "scope" to MS_SCOPE,"state" to state,"prompt" to "select_account","code_challenge" to challenge(verifier),
            "code_challenge_method" to "S256").forEach { (k,v)->url.addQueryParameter(k,v) }
        return Uri.parse(url.build().toString())
    }
    @Synchronized fun finish(uri:Uri):String {
        val expected=Uri.parse(CALLBACK)
        val raw=vault.get("ms-pending")
        require(uri.scheme==expected.scheme && uri.encodedAuthority==expected.encodedAuthority && uri.path==expected.path && raw.isNotBlank()) { "Start OneDrive sign-in again." }
        val pending=JSONObject(raw)
        require(uri.getQueryParameters("state").singleOrNull()==pending.getString("state") &&
            System.currentTimeMillis()-pending.getLong("started") in 0..600000L) { "OneDrive sign-in expired. Try again." }
        vault.put("ms-pending","")
        val code=uri.getQueryParameters("code").singleOrNull() ?: error("OneDrive sign-in was cancelled.")
        val result=http.form("$MS/token",mapOf("client_id" to CLIENT,"redirect_uri" to CALLBACK,"scope" to MS_SCOPE,
            "grant_type" to "authorization_code","code" to code,"code_verifier" to pending.getString("verifier")),"OneDrive")
        val drive=OneDrive(http,result.getString("access_token")).driveId()
        vault.put("ms:$drive",session(result,result.getString("refresh_token")))
        return drive
    }
    private fun session(result:JSONObject,refresh:String)=JSONObject().put("access",result.getString("access_token"))
        .put("refresh",result.optString("refresh_token").ifBlank {refresh})
        .put("expires",System.currentTimeMillis()+result.getLong("expires_in")*1000).toString()
    @Synchronized fun oneDrive(id:String):OneDrive {
        val raw=vault.get("ms:$id")
        require(raw.isNotBlank()) { "Reconnect OneDrive in Settings." }
        var saved=JSONObject(raw)
        if(saved.getLong("expires") < System.currentTimeMillis()+90000) {
            val refresh=saved.getString("refresh")
            val result=http.form("$MS/token",mapOf("client_id" to CLIENT,"grant_type" to "refresh_token",
                "refresh_token" to refresh,"scope" to MS_SCOPE),"OneDrive")
            saved=JSONObject(session(result,refresh))
            vault.put("ms:$id",saved.toString())
        }
        return OneDrive(http,saved.getString("access")).also { require(it.driveId()==id) { "Choose the same OneDrive account." } }
    }
    fun picker(account:String="",interactive:Boolean=true):AuthorizationRequest {
        val builder=AuthorizationRequest.builder().setRequestedScopes(listOf(Scope("https://www.googleapis.com/auth/drive.file")))
            .setOptOutIncludingGrantedScopes(true)
        if(interactive) builder.setPrompt(AuthorizationRequest.Prompt.CONSENT or AuthorizationRequest.Prompt.SELECT_ACCOUNT)
            .addResourceParameter(AuthorizationRequest.ResourceParameter.PICKER_OAUTH_TRIGGER,"true")
            .addResourceParameter(AuthorizationRequest.ResourceParameter.PICKER_ALLOW_MULTIPLE,"true")
        if(account.isNotEmpty()) builder.setAccount(Account(account,"com.google"))
        return builder.build()
    }
    suspend fun google(context:Context,id:String):GoogleDrive {
        val result=withContext(Dispatchers.Main) {
            Identity.getAuthorizationClient(context).authorize(picker(vault.get("google:$id"),false)).await()
        }
        val token=result.accessToken
        require(!result.hasResolution() && !token.isNullOrBlank()) { "Reconnect Google Drive in Settings." }
        return GoogleDrive(http,token).also { require(it.driveId()==id) { "Choose the same Google Drive account." } }
    }
}
