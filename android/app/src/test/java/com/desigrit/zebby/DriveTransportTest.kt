package com.desigrit.zebby

import androidx.test.core.app.ApplicationProvider
import com.desigrit.zebby.network.*
import java.io.File
import kotlinx.coroutines.runBlocking
import okhttp3.*
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[35])
class DriveTransportTest {
    private fun file()=File.createTempFile("sample",".sqlite",ApplicationProvider.getApplicationContext<ZebbyApplication>().cacheDir)
    private fun server(handle:(Request)->Pair<Int,String>)=Http(OkHttpClient.Builder().followRedirects(false).addInterceptor { chain ->
        val request=chain.request()
        val (status,body)=handle(request)
        Response.Builder().request(request).code(status).protocol(Protocol.HTTP_1_1).message("test")
            .apply { if(status==302) header("Location",body) }.body(body.toResponseBody()).build()
    }.build())
    private val file=DriveItem("id","Jobs.sqlite","\"a\"","parent")
    @Test fun microsoftTemporaryUrlNeverReceivesBearer() {
        val http=server { req ->
            if(req.url.host=="graph.microsoft.com") {
                assertEquals("Bearer example",req.header("Authorization"))
                302 to "https://download.example.com/temp"
            } else {
                assertNull(req.header("Authorization"))
                200 to "sample"
            }
        }
        val dest=file()
        OneDrive(http,"example").download(file,dest)
        assertEquals("sample",dest.readText())
    }
    @Test fun oneDriveChunksRecheckRevisionBeforeCommit()=runBlocking {
        val ranges=mutableListOf<String>()
        val bytes=5*1024*1024
        val source=file().apply { writeBytes(ByteArray(bytes+1)) }
        val http=server { req ->
            when(req.method) {
                "POST" -> {
                    assertEquals("\"a\"",req.header("If-Match"))
                    200 to """{"uploadUrl":"https://upload.example.org/opaque"}"""
                }
                "GET" -> {
                    assertEquals(1,ranges.size)
                    200 to """{"id":"id","name":"Jobs.sqlite","eTag":"\"a\"","parentReference":{"id":"parent"}}"""
                }
                else -> {
                    assertNull(req.header("Authorization"))
                    ranges+=req.header("Content-Range")!!
                    if(ranges.size==1) 202 to "{}"
                    else 200 to """{"id":"id","name":"Jobs.sqlite","eTag":"new","parentReference":{"id":"parent"}}"""
                }
            }
        }
        assertEquals("new",OneDrive(http,"example").update(file,source).etag)
        assertEquals(listOf("bytes 0-5242879/5242881","bytes 5242880-5242880/5242881"),ranges)
    }
    @Test fun googleConditionalUpdateStopsOnStaleVersion()=runBlocking {
        val http=server { req ->
            assertEquals("\"a\"",req.header("If-Match"))
            assertEquals("PUT",req.method)
            assertEquals("/upload/drive/v2/files/id",req.url.encodedPath)
            412 to "{}"
        }
        val error=runCatching { GoogleDrive(http,"example").update(file,file()) }.exceptionOrNull()
        assertEquals(412,(error as HttpFailure).status)
    }
    @Test fun oneDriveRejectsCrossHostPagingLinks() {
        val http=server { 200 to """{"value":[],"@odata.nextLink":"https://foreign.example.com/items"}""" }
        assertThrows(IllegalArgumentException::class.java) {OneDrive(http,"example").children("")}
    }
}
