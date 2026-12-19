package com.desigrit.zebby

import android.graphics.Bitmap
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.desigrit.zebby.data.*
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MobileWorkspaceTest {
    @get:Rule val rule=createAndroidComposeRule<MainActivity>()
    private val app get()=InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as ZebbyApplication
    private fun waitText(text:String) {
        rule.waitUntil(15000) {rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()}
    }
    private fun capture(name:String) {
        rule.waitForIdle()
        val inst=InstrumentationRegistry.getInstrumentation()
        inst.waitForIdleSync()
        android.os.SystemClock.sleep(450)
        File(app.filesDir,"$name.png").outputStream().use {inst.uiAutomation.takeScreenshot().compress(Bitmap.CompressFormat.PNG,100,it)}
    }
    @Test fun connectOrBrowseAWorkspace() {
        waitText("Create database")
        rule.onNodeWithText("OneDrive").assertExists()
        rule.onNodeWithText("Google Drive").assertExists()
        capture("welcome")
        rule.onNodeWithText("Create database").performClick()
        waitText("New plan")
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
