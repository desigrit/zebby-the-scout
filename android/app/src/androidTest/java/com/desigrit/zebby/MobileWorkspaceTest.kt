package com.desigrit.zebby

import android.graphics.Bitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.desigrit.zebby.data.*
import com.desigrit.zebby.network.BoardBrowser
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okhttp3.MediaType.Companion.toMediaType
import org.junit.Assert.*
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MobileWorkspaceTest {
    @get:Rule val rule=createAndroidComposeRule<MainActivity>()
    private val app get()=InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as ZebbyApplication
    private fun waitText(text:String) {
        try {
            rule.waitUntil(15000) {rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()}
        } catch (e:Throwable) {
            runCatching {capture("failure")}
            rule.onRoot(useUnmergedTree=true).printToLog("WorkspaceTest",maxDepth=15)
            throw AssertionError("Waiting for $text. Has database: ${app.store.hasDatabase}",e)
        }
    }
    private fun capture(name:String) {
        rule.waitForIdle()
        val inst=InstrumentationRegistry.getInstrumentation()
        inst.waitForIdleSync()
        android.os.SystemClock.sleep(450)
        File(app.filesDir,"$name.png").outputStream().use {inst.uiAutomation.takeScreenshot().compress(Bitmap.CompressFormat.PNG,100,it)}
    }
    @Test fun readAndAdvanceDynamicBoard()=runBlocking {
        val transport=OkHttpClient.Builder().addInterceptor { chain ->
            val page="""<!doctype html><html><main><a href="/job/42">Design Director</a>
                <form><button>Next</button></form>
                <button id="more" onclick="document.querySelector('main').innerHTML='<a href=/job/43>Product Manager</a>'">Load more jobs</button>
                <button>Apply</button></main></html>"""
            Response.Builder().request(chain.request()).code(200).protocol(Protocol.HTTP_1_1).message("OK")
                .body(page.toResponseBody("text/html".toMediaType())).build()
        }
        val browser=BoardBrowser(app,transport)
        try {
            browser.open("https://careers.example.org/jobs")
            val first=browser.snapshot()
            assertEquals(1,first.getJSONArray("controls").length())
            assertEquals("Design Director",first.getJSONArray("candidates").getJSONObject(0).getString("title"))
            browser.advance(first.getJSONArray("controls").getJSONObject(0))
            val second=browser.snapshot()
            assertEquals(0,second.getJSONArray("controls").length())
            assertEquals("https://careers.example.org/job/43",second.getJSONArray("candidates").getJSONObject(0).getString("url"))
        } finally { browser.close() }
    }

    @Test fun connectOrBrowseAWorkspace() {
        waitText("Create database")
        rule.onNodeWithText("OneDrive").assertExists()
        rule.onNodeWithText("Google Drive").assertExists()
        capture("welcome")
        rule.onNodeWithText("Create database").performScrollTo().assertIsEnabled().performClick()
        waitText("Create a plan")
        app.preferences.provider="chatgpt"
        val store=app.boards
        val b=store.save(null,"Northstar","https://jobs.lever.co/northstar","Product management")
        val old=Posting("https://jobs.lever.co/northstar/1","Product Manager, Payments","Product","Seattle")
        val fresh=Posting("https://jobs.lever.co/northstar/2","Group Product Manager","Product","New York")
        store.finish(b,Scan(listOf(old),1,"feed",""))
        store.finish(store.all().single(),Scan(listOf(old,fresh),1,"feed",""))
        rule.onNodeWithText("Boards").performClick()
        waitText("2 listings checked")
        rule.onNodeWithText("2 listings checked").performClick()
        waitText("Group Product Manager")
        rule.onNodeWithText("Existing listings checked").assertExists()
        capture("boards")
        rule.onNodeWithText("Mark reviewed").performClick()
        waitText("No new listings")
        rule.onNodeWithText("Settings").performClick()
        waitText("Connect ChatGPT")
        capture("account")
        rule.onNodeWithText("Google Drive").performScrollTo()
        capture("drive")
    }
}
