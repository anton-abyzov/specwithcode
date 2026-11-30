package com.specwithcode.android

import android.content.Intent
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The device viewer's chrome on sample data. Sample data has no real device, so this proves the
 * entry points, controls and refusal message, not a stream.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class DeviceViewerSmokeTest {
    @get:Rule val compose = createEmptyComposeRule()

    private fun launch(): ActivityScenario<MainActivity> {
        val intent = Intent(ApplicationProvider.getApplicationContext(), MainActivity::class.java)
        intent.putExtra(MainActivity.EXTRA_FIXTURE, "default")
        return ActivityScenario.launch(intent)
    }

    private fun assertViewerChrome() {
        compose.waitUntilExactlyOneExists(hasTestTag("device.viewer"), timeoutMillis = 10_000)
        compose.onNodeWithTag("device.close").assertIsDisplayed()
        compose.onNodeWithTag("device.home").assertIsNotEnabled()
        compose.waitUntilExactlyOneExists(hasTestTag("device.message") and hasText("Sample data has no real device to stream."), timeoutMillis = 10_000)
        compose.onNodeWithTag("device.reconnect").assertIsDisplayed()
        compose.onNodeWithTag("device.more").performClick()
        compose.waitUntilExactlyOneExists(hasTestTag("device.menu.back"), timeoutMillis = 5_000)
        compose.waitUntilDoesNotExist(hasTestTag("device.menu.rotate"), timeoutMillis = 2_000)
        compose.onNodeWithTag("device.menu.hide").performClick()
        compose.waitUntilExactlyOneExists(hasTestTag("device.showControls"), timeoutMillis = 5_000)
        compose.onNodeWithTag("device.showControls").performClick()
        compose.waitUntilExactlyOneExists(hasTestTag("device.close"), timeoutMillis = 5_000)
        compose.onNodeWithTag("device.close").performClick()
        compose.waitUntilDoesNotExist(hasTestTag("device.viewer"), timeoutMillis = 5_000)
    }

    @Test fun aThreadsDeviceOpensTheViewer() {
        launch().use {
            compose.waitUntilExactlyOneExists(hasTestTag("thread.list"), timeoutMillis = 15_000)
            compose.onNodeWithTag("home.drawer").performClick()
            compose.onNodeWithTag("drawer.search").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("drawer.searchField"), timeoutMillis = 5_000)
            compose.onNodeWithTag("drawer.searchField").performTextInput("release")
            compose.waitUntilExactlyOneExists(hasTestTag("search.thread.t-release"), timeoutMillis = 5_000)
            compose.onNodeWithTag("search.thread.t-release").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("thread.device"), timeoutMillis = 10_000)
            compose.onNodeWithTag("thread.device").performClick()
            assertViewerChrome()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 5_000)
        }
    }

    @Test fun aMachinesDevicesCardOpensTheViewer() {
        launch().use {
            compose.waitUntilExactlyOneExists(hasTestTag("home.machines"), timeoutMillis = 15_000)
            compose.onNodeWithTag("home.machines").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("machine.open.env-studio-mac"), timeoutMillis = 10_000)
            compose.onNodeWithTag("machine.open.env-studio-mac").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("machine.device"), timeoutMillis = 10_000)
            compose.onNodeWithTag("machine.device").performScrollTo().performClick()
            assertViewerChrome()
            compose.waitUntilExactlyOneExists(hasTestTag("machine.detail"), timeoutMillis = 5_000)
        }
    }
}

