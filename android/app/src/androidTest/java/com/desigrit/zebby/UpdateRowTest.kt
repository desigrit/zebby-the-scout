package com.desigrit.zebby

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.desigrit.zebby.network.AndroidUpdate
import com.desigrit.zebby.ui.UpdateRow
import com.desigrit.zebby.ui.ZebbyTheme
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.atomic.AtomicInteger

@RunWith(AndroidJUnit4::class)
class UpdateRowTest {
    @get:Rule val rule = createComposeRule()

    @Test fun manualCheckRetryAndDownload() {
        val checks = AtomicInteger()
        val gate = CompletableDeferred<Unit>()
        var opened = ""
        rule.setContent {
            ZebbyTheme("light") {
                UpdateRow(check = {
                    when (checks.incrementAndGet()) {
                        1 -> { gate.await(); error("offline") }
                        2 -> null
                        else -> AndroidUpdate("0.5.1")
                    }
                }, download = { opened = it })
            }
        }
        fun waitFor(label: String) = rule.waitUntil(5000) {
            rule.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty()
        }
        val button = rule.onNodeWithText("Check for updates")
        button.assertIsEnabled()
        assertEquals(0, checks.get())
        button.performClick()
        waitFor("Checking…")
        button.assertIsNotEnabled()
        gate.complete(Unit)
        waitFor("Check failed. Try again.")
        button.performClick()
        waitFor("Up to date")
        button.performClick()
        waitFor("Download update")
        rule.onNodeWithText("0.5.1").assertExists()
        assertEquals("", opened)
        rule.onNodeWithText("Download update").performClick()
        assertEquals(AndroidUpdate("0.5.1").url, opened)
    }
}
