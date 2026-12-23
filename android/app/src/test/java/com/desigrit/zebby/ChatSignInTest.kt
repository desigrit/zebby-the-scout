package com.desigrit.zebby

import android.net.Uri
import com.desigrit.zebby.data.Secrets
import com.desigrit.zebby.network.*
import kotlinx.coroutines.*
import okhttp3.*
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.IOException
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.RSAPublicKey
import java.util.concurrent.atomic.AtomicInteger

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35])
class ChatSignInTest {
    private val vault=object:Secrets {
        var raw=""
        override fun get(name:String)=raw
        override fun put(name:String,value:String) { raw=value }
    }
    private fun chat(handler:(Request)->String):ChatPlan {
        val http=Http(OkHttpClient.Builder().addInterceptor { chain ->
            val request=chain.request()
            Response.Builder().request(request).code(200).protocol(Protocol.HTTP_1_1)
                .message("OK").body(handler(request).toResponseBody()).build()
        }.build())
        return ChatPlan(http,vault)
    }
    private fun respond(uri:Uri,query:String):String {
        val callback=Uri.parse(uri.getQueryParameter("redirect_uri"))
        return Socket("127.0.0.1",callback.port).use { browser ->
            browser.soTimeout=5000
            val path=callback.path+"?state="+uri.getQueryParameter("state")+"&"+query
            browser.getOutputStream().write("GET $path HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n".toByteArray())
            browser.getInputStream().bufferedReader().readText()
        }
    }
    @Test fun approvalWaitsForReturnAndDnsRecoveryDoesNotReplayExchange()=runBlocking {
        val key=KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        val public=key.public as RSAPublicKey
        val modulus=url64(public.modulus.toByteArray())
        val exponent=url64(public.publicExponent.toByteArray())
        val issuer="https://auth.openai.com"
        val tokenAttempts=AtomicInteger()
        val keyAttempts=AtomicInteger()
        val resumed=CompletableDeferred<Unit>()
        val returned=CompletableDeferred<String>()
        var nonce=""
        val plan=chat { request ->
            when(request.url.encodedPath) {
                "/api/accounts/oauth/token" -> {
                    if(tokenAttempts.incrementAndGet()==1) throw UnknownHostException("auth.openai.com")
                    val now=System.currentTimeMillis()/1000
                    val header=url64("""{"alg":"RS256","kid":"test"}""".toByteArray())
                    val claims=url64("""{"iss":"$issuer","aud":"demo","nonce":"$nonce","iat":$now,"exp":${now+300},"sub":"person"}""".toByteArray())
                    val data="$header.$claims"
                    val signature=Signature.getInstance("SHA256withRSA").apply {
                        initSign(key.private)
                        update(data.toByteArray())
                    }.sign()
                    JSONObject().put("id_token","$data."+url64(signature)).put("token_type","bearer")
                        .put("access_token","access").put("refresh_token","refresh")
                        .put("scope","chatgpt.tokens.use.direct").put("expires_in",300).toString()
                }
                "/.well-known/openid-configuration" -> """{"issuer":"$issuer","jwks_uri":"$issuer/keys"}"""
                "/keys" -> {
                    if(keyAttempts.incrementAndGet()==1) throw UnknownHostException("auth.openai.com")
                    """{"keys":[{"kid":"test","kty":"RSA","n":"$modulus","e":"$exponent"}]}"""
                }
                else -> throw IOException("Unexpected request")
            }
        }
        val attempt=async(Dispatchers.IO) {
            plan.connect(awaitReturn={ resumed.await() }) { url ->
                nonce=url.getQueryParameter("nonce")!!
                launch(Dispatchers.IO) { returned.complete(respond(url,"code=approved&client_id=demo")) }
            }
        }
        withTimeout(15000) {
            assertTrue(returned.await().contains("return to Zebby"))
            assertEquals(0,tokenAttempts.get())
            assertTrue(plan.accounts().isEmpty())
            assertFalse(vault.raw.contains("approved"))
            resumed.complete(Unit)
            assertEquals("person",attempt.await())
        }
        assertEquals(2,tokenAttempts.get())
        assertEquals(2,keyAttempts.get())
        assertEquals("person",plan.accounts().single().first)
    }
    @Test fun cancelledApprovalNeverExchangesOrSavesCredentials()=runBlocking {
        val plan=chat { fail("Unexpected request"); "" }
        val result=runCatching {
            plan.connect(awaitReturn={ fail("Unexpected foreground wait") }) { uri ->
                launch(Dispatchers.IO) { assertTrue(respond(uri,"error=access_denied").contains("cancelled")) }
            }
        }
        assertTrue(result.exceptionOrNull()?.message.orEmpty().contains("cancelled"))
        assertTrue(plan.accounts().isEmpty())
    }
    @Test fun persistentLookupFailureHasBoundedRetriesAndActionableError()=runBlocking {
        val pauses=mutableListOf<Long>()
        var attempts=0
        val failure=runCatching {
            retryChatDns<Unit>(pause={ pauses.add(it) }) {
                attempts++
                throw UnknownHostException("private resolver details")
            }
        }.exceptionOrNull()
        assertEquals(4,attempts)
        assertEquals(11000L,pauses.sum())
        assertEquals("Can’t reach ChatGPT. Switch networks and try again.",failure?.message)
    }
    @Test fun ambiguousOrRejectedRequestsAreNeverRetried()=runBlocking {
        val timeout=SocketTimeoutException().apply { initCause(UnknownHostException()) }
        for(failure in listOf(timeout,IOException("connection reset"),HttpFailure(400,"invalid grant"),CancellationException())) {
            var attempts=0
            val received=runCatching {
                retryChatDns<Unit>(pause={ fail("Unexpected retry") }) { attempts++;throw failure }
            }.exceptionOrNull()
            assertSame(failure,received)
            assertEquals(1,attempts)
        }
    }
}
