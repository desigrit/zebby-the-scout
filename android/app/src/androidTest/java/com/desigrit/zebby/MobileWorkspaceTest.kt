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
        rule.mainClock.advanceTimeBy(800)
        rule.waitForIdle()
        val inst=InstrumentationRegistry.getInstrumentation()
        inst.waitForIdleSync()
        android.os.SystemClock.sleep(900)
        File(app.filesDir,"$name.png").outputStream().use {inst.uiAutomation.takeScreenshot().compress(Bitmap.CompressFormat.PNG,100,it)}
    }
    @Test fun catalogIsSeekableInTheApkOnFirstLaunch() = runBlocking {
        app.assets.openFd("employer-logos.zlogos").use { assertTrue(it.length > 0) }
        for (company in listOf("Hugging Face", "3M", "Zyte")) {
            assertEquals(company, 64, app.employerLogos.load(company)?.bitmap?.width)
        }
        assertFalse(File(app.noBackupFilesDir, "employer-logos.bin").exists())
        assertFalse(File(app.noBackupFilesDir, "simple-icons.json").exists())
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
        val companies = listOf("Figma","Linear","Airbnb","Notion","Spotify","Google","Northstar",
            "Dropbox","Netflix","Microsoft","Meta","Pinterest","Adobe","GitHub","Asana","Atlassian")
        val titles = listOf("Product Manager, AI","Product Lead, Growth","Senior Product Manager",
            "Product Manager, Search","Product Lead, Discovery","Group Product Manager","Senior PM, Platform",
            "Product Lead, Sharing","Product Manager, Ads","Principal PM, Copilot","Product Lead, Reels",
            "Senior PM, Shopping","Product Manager, Firefly","PM, Developer Tools","Product Lead, Teams","Senior PM, Jira")
        val days = listOf(0,0,0,1,1,3,3,3,4,6,7,7,9,12,15,41)
        val store = app.store
        val today = java.time.LocalDate.now()
        for (i in companies.indices.reversed()) {
            val record = Job.fresh(false).with("company",companies[i]).with("title",titles[i])
                .with("match_strength",(93 - (i * 5 % 17)).toString()).with("applied_date",today.minusDays(days[i].toLong()).toString())
            store.save(when(i % 7) {
                0 -> record.withStatus(JobStatus.Interview,interview = InterviewType.PreLoop)
                2 -> record.withStatus(JobStatus.HeardBack)
                3 -> record.withStatus(JobStatus.Interview,interview = InterviewType.Recruiter)
                5 -> record.withStatus(JobStatus.Rejected,RejectionStage.Application)
                else -> record
            },analysis=true)
            if (i < 9) store.save(Job.fresh(true).with("company",companies[i]).with("title",titles[i])
                .with("match_strength",record["match_strength"])
                .with("match_notes","Your work on design tools and cross-functional launches aligns closely with this role."),analysis=true)
        }
        android.database.sqlite.SQLiteDatabase.openDatabase(store.file.path,null,0).use { db ->
            for(i in 3..8) db.execSQL("UPDATE plans SET updated_at=? WHERE company=?",arrayOf(
                today.minusDays((if (i == 8) 11 else i - 2).toLong()).toString(),companies[i]))
        }
        val boards=app.boards
        for ((i,company) in companies.take(7).withIndex()) {
            val base = "https://jobs.lever.co/" + company.lowercase()
            val board=boards.save(null,company,base,if (i % 2 == 0) "Product management" else "")
            val old=Posting("$base/1","Product Manager, Payments","Product","Seattle")
            val fresh=Posting("$base/2",titles[i],"Product","New York")
            boards.finish(board,Scan(listOf(old),1,"feed",""))
            if (i < 3) boards.finish(boards.all().first { it.id==board.id },Scan(listOf(old,fresh),1,"feed",""))
        }
        app.preferences.provider="credits"
        rule.activityRule.scenario.recreate()
        waitText("Figma")
        rule.onNodeWithText("Today").assertExists()
        rule.onNodeWithText("Last 7 days").performScrollTo()
        capture("plans")
        val compact = rule.activity.resources.configuration.screenWidthDp < 840
        fun settled() {
            rule.mainClock.advanceTimeBy(900)
            rule.waitForIdle()
        }
        if (compact) {
            rule.onNodeWithText("Product Manager, AI").performClick()
            waitText("Job & resume")
            capture("plan-drawer")
            rule.onNodeWithContentDescription("Close plan").performClick()
            settled()
            rule.onNodeWithTag("record-drawer").assertDoesNotExist()
        }
        fun navigate(name:String) = rule.onNodeWithContentDescription(name).performClick()
        navigate("Applications")
        waitText("Most recent")
        capture("applications")
        rule.onNodeWithContentDescription("Add application").performClick()
        waitText("Job listing link")
        settled()
        rule.onNodeWithTag("ink-Job title").performTextInput("Design lead")
        rule.onNodeWithTag("ink-Job title").assert(hasText("Design lead"))
        rule.onNodeWithTag("ink-Company").performTextInput("Figma")
        rule.onNodeWithTag("ink-Job title").assert(hasText("Design lead"))
        rule.onNodeWithText("Save application").assertIsEnabled()
        settled()
        capture("application-editor")
        rule.onNodeWithContentDescription("Close editor").performClick()
        waitText("Keep editing")
        rule.onNodeWithText("Keep editing").performClick()
        settled()
        rule.onNodeWithTag("ink-Job title").assert(hasText("Design lead"))
        rule.onNodeWithContentDescription("Close editor").performClick()
        rule.onNodeWithText("Discard").performClick()
        settled()
        rule.onNodeWithTag("focus-window").assertDoesNotExist()
        rule.onNodeWithTag("activity-summary").performClick()
        waitText("All applications")
        capture("activity")
        rule.onNodeWithText("No applications").assertDoesNotExist()
        rule.onNodeWithTag("activity-all").assert(hasText("16"))
        rule.onNodeWithTag("activity-HeardBack").assert(hasText("2")).performScrollTo().performClick()
        waitText("Heard back · 2")
        rule.onNodeWithText("Figma").assertDoesNotExist()
        rule.onNodeWithTag("activity-summary").performClick()
        waitText("All applications")
        rule.onNodeWithTag("activity-all").performScrollTo().performClick()
        waitText("Figma")
        settled()
        if (compact) {
            rule.onNodeWithText("Product Manager, AI").performClick()
            waitText("Application")
            capture("record")
            val drawer = rule.onNodeWithTag("record-drawer")
            val peek = drawer.fetchSemanticsNode().boundsInWindow.top
            assertTrue("A record should open above the list at half height", peek > 200f)
            drawer.performTouchInput { swipeUp() }
            capture("expanded")
            val expanded = drawer.fetchSemanticsNode().boundsInWindow.top
            assertTrue("Dragging up should expand the record", expanded < peek * .55f)
            drawer.performTouchInput { swipe(center.copy(y=height*.07f),center.copy(y=height*.51f),550) }
            settled()
            assertTrue("Dragging down should return to the preview", drawer.fetchSemanticsNode().boundsInWindow.top > expanded + 100)
            rule.onNodeWithContentDescription("Close application").performClick()
            settled()
            drawer.assertDoesNotExist()
        }
        rule.onNodeWithContentDescription("Change status for Product Lead, Growth at Linear").performClick()
        rule.onNodeWithText("Interview scheduled").performClick()
        capture("status")
        rule.onNodeWithText("Full loop").performClick()
        rule.waitUntil(10000) { store.all(false).first { it.company=="Linear" }.interviewType == InterviewType.FullLoop }
        assertEquals(88,store.all(false).first { it.company=="Linear" }.score)
        navigate("Boards")
        waitText("New listings")
        rule.onNodeWithText("Figma").assert(hasContentDescription("Custom instructions"))
        rule.onNodeWithText("Linear").assert(!hasContentDescription("Custom instructions"))
        rule.onNodeWithText("Product Manager, AI").assertDoesNotExist()
        capture("boards")
        rule.onNodeWithContentDescription("Add board").performClick()
        waitText("Careers page")
        rule.onNodeWithTag("ink-Careers page").performTextInput("https://figma.com/careers")
        rule.onNodeWithText("Fill").performClick()
        rule.onNodeWithTag("ink-Company").assert(hasText("Figma"))
        settled()
        capture("board-editor")
        rule.onNodeWithContentDescription("Close editor").performClick()
        rule.onNodeWithText("Discard").performClick()
        settled()
        rule.onNodeWithTag("board-count-Figma").assert(hasText("1 new")).performClick()
        waitText("Product Manager, AI")
        rule.onNodeWithText("Existing listings checked").assertDoesNotExist()
        rule.onNodeWithText("Product Manager, Payments").assertDoesNotExist()
        capture("new-listings")
        rule.onNodeWithContentDescription("Close listings").performClick()
        settled()
        rule.onNodeWithText("Figma").performClick()
        waitText("2 listings checked")
        waitText("Existing listings checked")
        rule.onNodeWithTag("board-drawer").performTouchInput { swipeUp() }
        capture("listings")
        rule.onNodeWithText("Product Manager, Payments").assertExists()
        rule.onNodeWithText("Mark reviewed").performScrollTo().performClick()
        rule.waitUntil(10000) { boards.all().first { it.company=="Figma" }.added==0 }
        settled()
        navigate("Settings")
        waitText("Thinking")
        rule.onNodeWithText("Saved").assertDoesNotExist()
        capture("settings")
        val plum = rule.onNodeWithContentDescription("Plum")
        plum.performScrollTo()
        rule.waitForIdle()
        plum.assertIsDisplayed().performClick()
        rule.waitUntil(10000) { app.preferences["palette"]=="Plum" }
        rule.onNodeWithText("Analyze with").performScrollTo().performClick()
        rule.onNodeWithText("ChatGPT plan").performClick()
        waitText("Connect ChatGPT")
        capture("account")
        // Seed only an account label in the emulator, with no real sign-in or model catalog.
        app.vault.put("chatgpt", """{"accounts":{"demo":{"label":"reader@example.org"}}}""")
        app.preferences.put("chat-account","demo")
        rule.runOnUiThread { androidx.lifecycle.ViewModelProvider(rule.activity)[ZebbyViewModel::class.java].reload() }
        waitText("reader@example.org")
        rule.onNodeWithText("Connect ChatGPT").assertDoesNotExist()
        rule.onNodeWithText("Manage accounts").performScrollTo().performClick()
        rule.onNodeWithText("Add account").assertExists()
        rule.onNodeWithText("Connect ChatGPT").assertDoesNotExist()
        rule.onNodeWithText("Manage accounts").performClick()
        capture("connected")
        rule.onNodeWithText("Help").performScrollTo().performClick()
        waitText("Check for updates")
        capture("updates")
        rule.onNodeWithContentDescription("Close Help").performClick()
        settled()
        rule.onNodeWithText("Workspace").performScrollTo().performClick()
        waitText("Google Drive")
        rule.onNodeWithText("Google Drive").performScrollTo()
        capture("drive")
    }
}
