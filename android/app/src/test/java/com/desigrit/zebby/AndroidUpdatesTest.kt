package com.desigrit.zebby

import com.desigrit.zebby.network.*
import kotlinx.coroutines.runBlocking
import okhttp3.*
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class AndroidUpdatesTest {
    private fun lookup(body: String, code: Int = 200) = runBlocking {
        val http = Http(OkHttpClient.Builder().followRedirects(false).addInterceptor { chain ->
            val request = chain.request()
            assertEquals("GET", request.method)
            assertEquals("https://zebbythescout.com/android-preview.json", request.url.toString())
            assertNull(request.header("Authorization"))
            assertNull(request.body)
            Response.Builder().request(request).code(code).protocol(Protocol.HTTP_1_1)
                .message("test").body(body.toResponseBody()).build()
        }.build())
        checkAndroidUpdate(http, "0.4.9-preview")
    }

    @Test fun numericOrderingAndOfficialAssetOnly() {
        fun latest(version: String) = lookup(
            """{"channel":"android-preview","version":"$version","url":"https://example.org/wrong.apk"}"""
        )
        assertNull(latest("0.4.8"))
        assertNull(latest("0.4.9"))
        assertNull(latest("0.3.99"))
        assertEquals("https://github.com/desigrit/zebby-the-scout/releases/download/android-v0.4.10/Zebby-0.4.10-Android-preview.apk",
            latest("0.4.10")?.url)
        assertEquals("0.5.0", latest("0.5.0")?.version)
        assertEquals("1.0.0", latest("1.0.0")?.version)
    }

    @Test fun wrongChannelAndNetworkFailuresNeverReportUpToDate() {
        val valid = """{"channel":"android-preview","version":"0.5.0"}"""
        for (bad in listOf("{}", "<html>", valid.replace("android-preview","desktop"),
            valid.replace("0.5.0","0.5.0/extra"), valid.replace("0.5.0","v1.2"), valid + " ".repeat(4100))) {
            assertThrows(Exception::class.java) { lookup(bad) }
        }
        for (status in listOf(301, 404, 429, 503)) assertThrows(Exception::class.java) { lookup(valid, status) }
    }
}
