package com.specwithcode.android

import android.content.Intent
import android.graphics.Bitmap
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Google Play screenshots from the built-in sample data. Skipped unless the instrumentation
 * argument `playScreenshots` is `true`; `play/screenshots.sh` sets it, sizes the screen and pulls
 * the files from the app's external files folder.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class PlayScreenshots {
    @get:Rule val compose = createEmptyComposeRule()

    private val folder: File by lazy {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        File(context.getExternalFilesDir(null), "play").apply { deleteRecursively(); mkdirs() }
    }

    private fun shot(name: String) {
        compose.waitForIdle()
        // Let list scrolling and the streaming sample settle before the frame is taken.
        Thread.sleep(SETTLE_MILLIS)
        compose.waitForIdle()
        val bitmap = InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot()
        // Opaque, so the PNG is 24-bit without alpha, as Play asks.
        bitmap.setHasAlpha(false)
        File(folder, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun takePlayScreenshots() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("playScreenshots") == "true")
        val intent = Intent(ApplicationProvider.getApplicationContext(), MainActivity::class.java)
            .putExtra(MainActivity.EXTRA_FIXTURE, "default")
        ActivityScenario.launch<MainActivity>(intent).use { scenario ->
            compose.waitUntilExactlyOneExists(hasTestTag("thread.list"), timeoutMillis = 20_000)
            shot("1-home")

            compose.onNodeWithTag("thread.list").performScrollToNode(hasTestTag("thread.row.t-release"))
            compose.onNodeWithTag("thread.row.t-release").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("approval.card"), timeoutMillis = 15_000)
            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("approval.card"))
            shot("2-approval")
            scenario.back()

            compose.waitUntilExactlyOneExists(hasTestTag("thread.list"), timeoutMillis = 10_000)
            compose.onNodeWithTag("thread.list").performScrollToNode(hasTestTag("thread.row.t-handoff"))
            compose.onNodeWithTag("thread.row.t-handoff").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 15_000)
            shot("3-progress")
            scenario.back()

            // Phones open the projects drawer; wide screens show it beside the list already.
            compose.waitUntil(timeoutMillis = 10_000) {
                compose.onAllNodes(hasTestTag("home.drawer")).fetchSemanticsNodes().isNotEmpty() ||
                    compose.onAllNodes(hasTestTag("drawer.projects")).fetchSemanticsNodes().isNotEmpty()
            }
            if (compose.onAllNodes(hasTestTag("home.drawer")).fetchSemanticsNodes().isNotEmpty()) {
                compose.onNodeWithTag("home.drawer").performClick()
            }
            compose.onNodeWithTag("drawer.projects").performScrollToNode(hasTestTag("drawer.project.verified-skill"))
            compose.onNodeWithTag("drawer.project.verified-skill").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.coordinatorModel"), timeoutMillis = 15_000)
            shot("4-coordinator")
            scenario.back()

            compose.waitUntilExactlyOneExists(hasTestTag("home.machines"), timeoutMillis = 10_000)
            compose.onNodeWithTag("home.machines").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("machines.list"), timeoutMillis = 10_000)
            shot("5-machines")
        }
    }

    private fun ActivityScenario<MainActivity>.back() {
        onActivity { it.onBackPressedDispatcher.onBackPressed() }
    }

    private companion object {
        const val SETTLE_MILLIS = 1_500L
    }
}
