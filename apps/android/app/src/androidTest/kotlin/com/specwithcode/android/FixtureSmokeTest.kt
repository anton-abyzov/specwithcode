package com.specwithcode.android

import android.content.Intent
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Smoke checks on sample data. Nothing leaves the device: the fixture engine answers everything,
 * and the pairing check never presses Connect.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class FixtureSmokeTest {
    @get:Rule val compose = createEmptyComposeRule()

    private fun launch(fixture: String?, linked: String? = null): ActivityScenario<MainActivity> {
        val intent = Intent(ApplicationProvider.getApplicationContext(), MainActivity::class.java)
        fixture?.let { intent.putExtra(MainActivity.EXTRA_FIXTURE, it) }
        linked?.let { intent.putExtra(MainActivity.EXTRA_LINKED, it) }
        return ActivityScenario.launch(intent)
    }

    @Test fun threadListOpensAThreadSendsAndApproves() {
        launch("default").use {
            compose.waitUntilExactlyOneExists(hasTestTag("thread.list"), timeoutMillis = 15_000)

            // Sample threads from more than one project are listed.
            for (id in listOf("t-release", "t-handoff", "t-ranking")) {
                compose.onNodeWithTag("thread.list").performScrollToNode(hasTestTag("thread.row.$id"))
                compose.onNodeWithTag("thread.row.$id").assertIsDisplayed()
            }

            compose.onNodeWithTag("thread.list").performScrollToNode(hasTestTag("thread.row.t-release"))
            compose.onNodeWithTag("thread.row.t-release").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)
            compose.waitUntilExactlyOneExists(hasTestTag("approval.card"), timeoutMillis = 10_000)

            compose.onNodeWithTag("composer.input").performTextInput("Ship it")
            compose.onNodeWithTag("composer.send").assertIsEnabled().performClick()
            // The reply streams in below and can push the sent row out of the lazy list's
            // composition, so scroll the transcript to it rather than expecting it on screen.
            val sentRow = hasTestTag("transcript.row.user") and hasAnyDescendant(hasText("Ship it", substring = true))
            compose.waitUntil(timeoutMillis = 20_000) {
                runCatching { compose.onNodeWithTag("chat.transcript").performScrollToNode(sentRow) }.isSuccess
            }
            compose.onNode(sentRow).assertExists()

            // The approval card stays answerable; approving resolves it.
            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("approval.card"))
            compose.onNodeWithTag("approval.card").assertIsDisplayed()
            compose.waitUntil(timeoutMillis = 15_000) { compose.isEnabled("approval.approve") }
            compose.onNodeWithTag("approval.approve").performClick()
            compose.waitUntilDoesNotExist(hasTestTag("approval.approve"), timeoutMillis = 10_000)
            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("approval.card"))
            compose.onNodeWithTag("approval.card").assertIsDisplayed()
        }
    }

    @Test fun machinesSettingsAndProjectSettingsOpen() {
        launch("team-rules", linked = "coordinator-away").use {
            compose.waitUntilExactlyOneExists(hasTestTag("home.machines"), timeoutMillis = 15_000)

            // Machines > one machine: details and its team rules; then Add a device or machine.
            compose.onNodeWithTag("home.machines").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("machine.open.env-build-box"), timeoutMillis = 10_000)
            compose.onNodeWithTag("machine.open.env-build-box").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("machine.detail"), timeoutMillis = 10_000)
            compose.onNodeWithTag("teamRules.card").performScrollTo().assertIsDisplayed()
            // Opening a screen runs none of its row actions: still here, not in a browser.
            compose.onNodeWithTag("teamRules.contact").assertExists()
            compose.onNodeWithTag("machine.choose").performScrollTo().performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("machines.list"), timeoutMillis = 10_000)
            compose.onNodeWithTag("machines.list").performScrollToNode(hasTestTag("machines.addDevice"))
            compose.onNodeWithTag("machines.addDevice").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("addDevice.screen"), timeoutMillis = 10_000)
            compose.onNodeWithTag("addDevice.pair").assertExists()
            it.back()
            it.back()

            // Settings: the machine Defaults card reads the machine's own settings.
            compose.waitUntilExactlyOneExists(hasTestTag("home.settings"), timeoutMillis = 10_000)
            compose.onNodeWithTag("home.settings").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("settings.defaults"), timeoutMillis = 10_000)
            compose.onNodeWithTag("settings.defaults").performScrollTo()
            compose.waitUntilExactlyOneExists(hasTestTag("settings.defaults.mode"), timeoutMillis = 10_000)
            it.back()

            // A linked project's chat: the coordinator switcher, then the gear opens its settings.
            compose.waitUntilExactlyOneExists(hasTestTag("home.drawer"), timeoutMillis = 10_000)
            compose.onNodeWithTag("home.drawer").performClick()
            compose.onNodeWithTag("drawer.projects").performScrollToNode(hasTestTag("drawer.project.verified-skill"))
            compose.onNodeWithTag("drawer.project.verified-skill").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("orchestrator.switcher"), timeoutMillis = 10_000)
            compose.onNodeWithTag("chat.projectSettings").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("projectSettings.form"), timeoutMillis = 10_000)
            compose.onNodeWithTag("projectSettings.save").assertIsNotEnabled()
            compose.onNodeWithTag("projectSettings.form").performScrollToNode(hasTestTag("linked.machines"))
            compose.onNodeWithTag("linked.machines").assertIsDisplayed()
        }
    }

    @Test fun threadControlsPickAModelAndOpenTheSheets() {
        launch("default").use {
            compose.waitUntilExactlyOneExists(hasTestTag("thread.list"), timeoutMillis = 15_000)
            compose.onNodeWithTag("thread.list").performScrollToNode(hasTestTag("thread.row.t-release"))
            compose.onNodeWithTag("thread.row.t-release").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)

            // The model chip opens the picker; a search finds another model and picks it.
            compose.waitUntilExactlyOneExists(hasTestTag("chat.model-picker"), timeoutMillis = 10_000)
            compose.onNodeWithTag("chat.model-picker").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("model-picker.search"), timeoutMillis = 10_000)
            compose.onNodeWithTag("model-picker.search").performTextInput("sonnet")
            compose.waitUntilAtLeastOneExists(hasTestTag("model-picker.search.claudeAgent/claude-sonnet-5-5"), timeoutMillis = 10_000)
            compose.onNodeWithTag("model-picker.search.claudeAgent/claude-sonnet-5-5").performClick()
            compose.waitUntilDoesNotExist(hasTestTag("model-picker.search"), timeoutMillis = 10_000)
            compose.waitUntilExactlyOneExists(hasTestTag("chat.model-picker") and hasContentDescription("Model, Sonnet 5.5"), timeoutMillis = 10_000)
            compose.onNodeWithTag("chat.model-pending", useUnmergedTree = true).assertExists()

            // The options sheet lists reasoning and access.
            compose.onNodeWithTag("chat.model-options").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("model-options.effort.max"), timeoutMillis = 10_000)
            compose.onNodeWithTag("model-options.effort.max").performClick()
            compose.onNodeWithTag("model-options.done").performClick()
            compose.waitUntilDoesNotExist(hasTestTag("model-options"), timeoutMillis = 10_000)

            // The increment pill opens the ledger.
            compose.waitUntilExactlyOneExists(hasTestTag("chat.increment"), timeoutMillis = 10_000)
            compose.onNodeWithTag("chat.increment").performClick()
            compose.waitUntilAtLeastOneExists(hasText("Acceptance criteria", ignoreCase = true), timeoutMillis = 10_000)
            compose.onNodeWithTag("increment.done").performClick()
            compose.waitUntilDoesNotExist(hasTestTag("increment"), timeoutMillis = 10_000)

            // Handoff and thread info come from the thread menu.
            compose.onNodeWithTag("chat.menu").performClick()
            compose.onNodeWithTag("chat.menu.handoff").performClick()
            compose.waitUntilAtLeastOneExists(hasText("Standby copy ready"), timeoutMillis = 10_000)
            compose.onNodeWithTag("handoff.done").performClick()
            compose.waitUntilDoesNotExist(hasTestTag("handoff"), timeoutMillis = 10_000)
            compose.onNodeWithTag("chat.menu").performClick()
            compose.onNodeWithTag("chat.menu.info").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("thread-info.copy"), timeoutMillis = 10_000)
            compose.onNodeWithTag("thread-info.done").performClick()

            // A withheld tool output loads on demand.
            compose.waitUntilDoesNotExist(hasTestTag("thread-info"), timeoutMillis = 10_000)
            // At the default Show level the tool row sits in the "Worked" fold; open it first.
            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("transcript.row.fold"))
            compose.onNodeWithTag("transcript.row.fold").performClick()
            compose.waitUntil(timeoutMillis = 10_000) {
                runCatching { compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("transcript.withheld.load")) }.isSuccess
            }
            compose.onNodeWithTag("transcript.withheld.load").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("transcript.withheld.output"), timeoutMillis = 10_000)
        }
    }

    @Test fun artifactsRenderDiagramsTablesPicturesAndPageHistory() {
        launch("artifacts").use {
            compose.waitUntilExactlyOneExists(hasTestTag("thread.list"), timeoutMillis = 15_000)
            compose.onNodeWithTag("thread.list").performScrollToNode(hasTestTag("thread.row.t-verify-gate"))
            compose.onNodeWithTag("thread.row.t-verify-gate").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)

            // More rows than one page: the earliest wait behind "Show earlier messages".
            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("chat.showEarlier"))
            compose.onNodeWithTag("chat.showEarlier").performClick()
            compose.waitUntilDoesNotExist(hasTestTag("chat.showEarlier"), timeoutMillis = 5_000)

            // Diagrams draw offline with the bundled Mermaid.
            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("markdown.mermaid"))
            compose.waitUntil(timeoutMillis = 30_000) {
                compose.exists("markdown.mermaid.picture") || compose.exists("markdown.mermaid.wide")
            }
            assertFalse("A sample diagram failed to draw", compose.exists("mermaid.error"))
            val picture = if (compose.exists("markdown.mermaid.picture")) "markdown.mermaid.picture" else "markdown.mermaid.wide"
            compose.onAllNodes(hasTestTag(picture))[0].performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("mermaid.fullscreen"), timeoutMillis = 5_000)
            compose.onNodeWithTag("mermaid.close").performClick()
            compose.waitUntilDoesNotExist(hasTestTag("mermaid.fullscreen"), timeoutMillis = 5_000)

            // A table and a picture on the machine, loaded through the sample engine.
            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("markdown.table"))
            compose.onNodeWithTag("markdown.table").assertIsDisplayed()
            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("markdown.image"))
            compose.onNodeWithTag("markdown.image").assertIsDisplayed()
            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("markdown.mediaFallback"))
            compose.onNodeWithTag("markdown.mediaFallback").assertIsDisplayed()
        }
    }

    @Test fun manualPairingValidatesInput() {
        // No fixture: a fresh install starts on the welcome screen with no machines.
        launch(null).use {
            compose.waitUntil(timeoutMillis = 15_000) {
                compose.exists("welcome.screen") || compose.exists("home.settings")
            }
            val live = compose.exists("welcome.screen")
            if (live) {
                compose.onNodeWithTag("welcome.pair").performClick()
            } else {
                compose.onNodeWithTag("home.machines").performClick()
                compose.onNodeWithTag("machines.pair").performClick()
            }
            compose.waitUntilExactlyOneExists(hasTestTag("pairing.screen"), timeoutMillis = 10_000)
            compose.onNodeWithTag("pairing.mode.manual").performClick()
            compose.onNodeWithTag("pairing.connect").assertIsNotEnabled()

            // A bare IP address is paired over plain http, so the warning shows.
            compose.onNodeWithTag("pairing.manual.host").performTextInput("192.168.1.20:3773")
            compose.waitUntilExactlyOneExists(hasTestTag("pairing.cleartext"), timeoutMillis = 5_000)

            // Too short.
            compose.onNodeWithTag("pairing.manual.code").performTextInput("abc")
            compose.onNodeWithText("9 more characters").assertExists()
            compose.onNodeWithTag("pairing.connect").assertIsNotEnabled()

            // Twelve characters, but 0, 1, I and O are not in the code alphabet.
            compose.onNodeWithTag("pairing.manual.code").performTextClearance()
            compose.onNodeWithTag("pairing.manual.code").performTextInput("ABCD-EFGH-IJK0")
            compose.onNodeWithText("Use the 12-character code shown on your computer.").assertExists()
            compose.onNodeWithTag("pairing.connect").assertIsNotEnabled()

            // A valid code, typed lower case with dashes.
            compose.onNodeWithTag("pairing.manual.code").performTextClearance()
            compose.onNodeWithTag("pairing.manual.code").performTextInput("abcd-efgh-jkmn")
            compose.waitUntilDoesNotExist(hasText("Use the 12-character code shown on your computer."), timeoutMillis = 5_000)
            compose.onNodeWithTag("pairing.connect").performScrollTo()
            if (live) {
                compose.onNodeWithTag("pairing.connect").assertIsEnabled()
            } else {
                // Sample data never pairs.
                compose.onNodeWithTag("pairing.connect").assertIsNotEnabled()
            }

            // An unreadable address disables Connect again.
            compose.onNodeWithTag("pairing.manual.host").performTextClearance()
            compose.onNodeWithTag("pairing.manual.host").performTextInput("not a host")
            compose.onNodeWithTag("pairing.connect").assertIsNotEnabled()
        }
    }
}

private fun ActivityScenario<MainActivity>.back() = onActivity { it.onBackPressedDispatcher.onBackPressed() }

private fun ComposeTestRule.exists(tag: String): Boolean =
    onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

private fun ComposeTestRule.isEnabled(tag: String): Boolean {
    val nodes = onAllNodes(hasTestTag(tag)).fetchSemanticsNodes()
    return nodes.isNotEmpty() && nodes.none { SemanticsProperties.Disabled in it.config }
}
