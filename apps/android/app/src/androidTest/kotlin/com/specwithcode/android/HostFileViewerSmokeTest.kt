package com.specwithcode.android

import android.content.Intent
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performFirstLinkClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.text.LinkAnnotation
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Opens every kind of host file the `artifacts` sample hands over, a file linked from inside a
 * report, and a thread link from a report. Nothing leaves the device: the sample engine serves
 * the files from its own folder.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class HostFileViewerSmokeTest {
    @get:Rule val compose = createEmptyComposeRule()

    private fun launch(): ActivityScenario<MainActivity> {
        val intent = Intent(ApplicationProvider.getApplicationContext(), MainActivity::class.java)
            .putExtra(MainActivity.EXTRA_FIXTURE, "artifacts")
        return ActivityScenario.launch(intent)
    }

    /** Taps the link in the message line that says [line], whose target ends with [target]. */
    private fun tapLink(line: String, target: String) {
        val node = hasText(line, substring = true)
        compose.waitUntil(10_000) { runCatching { compose.onNodeWithTag("chat.transcript").performScrollToNode(node) }.isSuccess || exists(node) }
        compose.onNode(node, useUnmergedTree = true).performFirstLinkClick { range ->
            when (val item = range.item) {
                is LinkAnnotation.Clickable -> item.tag.endsWith(target)
                is LinkAnnotation.Url -> item.url.endsWith(target)
                else -> false
            }
        }
    }

    /** With `-e screenshots true`, saves the screen to the app's external files folder for review. */
    private fun screenshot(name: String) {
        val arguments = androidx.test.platform.app.InstrumentationRegistry.getArguments()
        if (arguments.getString("screenshots") != "true") return
        compose.waitForIdle()
        Thread.sleep(500)
        val instrumentation = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        val folder = java.io.File(instrumentation.targetContext.getExternalFilesDir(null), "screens").apply { mkdirs() }
        instrumentation.uiAutomation.takeScreenshot()?.let { bitmap ->
            java.io.File(folder, "$name.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    private fun exists(matcher: SemanticsMatcher) = compose.onAllNodes(matcher, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** Opens [target] from [line], waits for [shows], then closes the viewer. */
    private fun opens(line: String, target: String, shows: String) {
        tapLink(line, target)
        compose.waitUntilExactlyOneExists(hasTestTag("hostFile.viewer"), timeoutMillis = 10_000)
        compose.waitUntil(30_000) { compose.has(shows) || compose.has("hostFile.error") }
        if (compose.has("hostFile.error")) {
            val texts = compose.onAllNodes(hasTestTag("hostFile.error"), useUnmergedTree = false).fetchSemanticsNodes().flatMap { node ->
                node.children.flatMap { it.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.Text) { emptyList() } }
            }
            throw AssertionError("$target showed an error: ${texts.joinToString()}")
        }
        screenshot(target.substringBeforeLast('.') + "-" + target.substringAfterLast('.'))
        assertEquals(target, compose.onNodeWithTag("hostFile.name", useUnmergedTree = true).fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].joinToString())
        compose.onNodeWithTag("hostFile.close").performClick()
        compose.waitUntilDoesNotExist(hasTestTag("hostFile.viewer"), timeoutMillis = 5_000)
    }

    @Test fun everyFileKindOpensAndALinkedFileClosesBackToItsReport() {
        launch().use {
            compose.waitUntilExactlyOneExists(hasTestTag("thread.list"), timeoutMillis = 15_000)
            compose.onNodeWithTag("thread.list").performScrollToNode(hasTestTag("thread.row.t-verify-gate"))
            compose.onNodeWithTag("thread.row.t-verify-gate").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)

            opens("Dashboard:", "release-dashboard.html", "hostFile.page.loaded")
            opens("Checks:", "release-checks.csv", "hostFile.sheet")
            opens("Diagram:", "release-flow.svg", "hostFile.svg")
            opens("Whiteboard:", "release-plan.excalidraw", "hostFile.whiteboard")
            opens("Checklist:", "release-checklist.pdf", "hostFile.pdf.page")
            // A backticked path is a link too.
            opens("Notes:", "notes.md", "markdown.document.title")
            opens("Saved it to", "chat-screenshot.png", "hostFile.picture")

            // The report: a title, its properties, then a file it links opens on top.
            tapLink("Report:", "2026-11-28-android-rendering-review.md")
            compose.waitUntil(15_000) { compose.has("markdown.properties") }
            compose.onNodeWithTag("markdown.document.title", useUnmergedTree = true).assertIsDisplayed()
            screenshot("report")
            tapLinkInViewer("Ship it.", "release-checks.csv")
            // The report underneath stays composed but hidden from touch and TalkBack.
            compose.waitUntil(15_000) { compose.has("hostFile.sheet") }
            assertEquals(1, compose.onAllNodesWithTag("hostFile.viewer").fetchSemanticsNodes().size)
            screenshot("report-linked-sheet")
            compose.onNodeWithTag("hostFile.close").performClick()
            compose.waitUntil(5_000) { !compose.has("hostFile.sheet") && compose.has("markdown.properties") }
            compose.onNodeWithTag("markdown.properties", useUnmergedTree = true).assertIsDisplayed()

            // The report's thread property names an ID that no longer exists; its title, the
            // link's label, still finds the thread. The viewer closes and the thread opens.
            compose.onAllNodes(hasText("Release 3.1 checklist") and hasAnyAncestor(hasTestTag("markdown.properties")), useUnmergedTree = true)
                .onFirst().performFirstLinkClick { range ->
                    (range.item as? LinkAnnotation.Clickable)?.tag?.endsWith("thread%3Asample-review-1563") == true
                }
            compose.waitUntilDoesNotExist(hasTestTag("hostFile.viewer"), timeoutMillis = 5_000)
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)
            // The thread the link names, not the one the report came from.
            compose.waitUntil(10_000) { exists(hasText("Release 3.1 checklist")) && !exists(hasText("Add verify gate to CI")) }
        }
    }

    private fun tapLinkInViewer(line: String, target: String) {
        val node = hasText(line, substring = true)
        compose.waitUntil(10_000) { exists(node) }
        compose.onAllNodes(node, useUnmergedTree = true)[0].performFirstLinkClick { range ->
            (range.item as? LinkAnnotation.Clickable)?.tag?.endsWith(target) == true
        }
    }
}

private fun ComposeTestRule.has(tag: String): Boolean =
    onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
