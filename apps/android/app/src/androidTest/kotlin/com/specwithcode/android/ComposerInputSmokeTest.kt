package com.specwithcode.android

import android.content.Intent
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** The composer's Attach and mic on sample data, and a sent photo that opens full screen. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class ComposerInputSmokeTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test fun theSamplePhotoOpensAndTheComposerOffersAttachAndMic() {
        val intent = Intent(ApplicationProvider.getApplicationContext(), MainActivity::class.java)
            .putExtra(MainActivity.EXTRA_FIXTURE, "default")
        ActivityScenario.launch<MainActivity>(intent).use {
            compose.waitUntilExactlyOneExists(hasTestTag("thread.list"), timeoutMillis = 15_000)
            compose.onNodeWithTag("thread.list").performScrollToNode(hasTestTag("thread.row.t-release"))
            compose.onNodeWithTag("thread.row.t-release").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)

            compose.onNodeWithTag("composer.attach").assertIsDisplayed().assertIsEnabled()
            compose.onNodeWithTag("composer.mic").assertIsDisplayed().assertIsEnabled()

            compose.onNodeWithTag("chat.transcript").performScrollToNode(hasTestTag("message.attachment"))
            compose.onAllNodesWithTag("message.attachment").onFirst().assertIsDisplayed().performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("message.attachment.viewer"), timeoutMillis = 5_000)
            compose.onNodeWithTag("message.attachment.close").performClick()
            compose.waitUntilDoesNotExist(hasTestTag("message.attachment.viewer"), timeoutMillis = 5_000)
        }
    }
}
