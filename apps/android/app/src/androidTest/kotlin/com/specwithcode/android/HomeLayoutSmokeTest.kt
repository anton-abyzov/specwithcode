package com.specwithcode.android

import android.content.Intent
import org.junit.Assume.assumeTrue
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.hasText
import android.content.pm.ActivityInfo
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.longClick
import androidx.test.espresso.Espresso
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.specwithcode.android.ui.home.AdaptiveLayout
import com.specwithcode.android.ui.home.HomeScreen
import com.specwithcode.android.ui.home.ProjectSidebar
import com.specwithcode.android.ui.home.RowActionHost
import com.specwithcode.android.ui.home.SidebarActions
import com.specwithcode.android.ui.home.rememberSidebarState
import com.specwithcode.android.ui.theme.WeaveTheme
import com.specwithcode.sync.AppModel
import com.specwithcode.sync.AppearancePreference
import com.specwithcode.sync.FixtureEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Drawer search, row actions, a project's threads and the wide sidebar, on sample data. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class HomeLayoutSmokeTest {
    @get:Rule val compose = createEmptyComposeRule()

    private fun launch(): ActivityScenario<MainActivity> {
        val intent = Intent(ApplicationProvider.getApplicationContext(), MainActivity::class.java)
        intent.putExtra(MainActivity.EXTRA_FIXTURE, "default")
        return ActivityScenario.launch(intent)
    }

    private fun openDrawer() {
        compose.waitUntilExactlyOneExists(hasTestTag("home.drawer"), timeoutMillis = 15_000)
        compose.onNodeWithTag("home.drawer").performClick()
        compose.waitUntilExactlyOneExists(hasTestTag("drawer.projects"), timeoutMillis = 5_000)
    }

    @Test fun drawerSearchFindsAndOpensAThread() {
        launch().use {
            openDrawer()
            compose.onNodeWithTag("drawer.search").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("drawer.searchField"), timeoutMillis = 5_000)
            // Blank: the prompt shows above every project.
            compose.waitUntilExactlyOneExists(hasTestTag("drawer.searchHint") and hasText("Type a project or thread name."), timeoutMillis = 5_000)
            compose.waitUntilAtLeastOneExists(hasTestTag("search.project.specweave"), timeoutMillis = 5_000)
            compose.onNodeWithTag("drawer.searchField").performTextInput("zzz-nothing")
            compose.waitUntilExactlyOneExists(hasTestTag("drawer.searchHint") and hasText("No matches for “zzz-nothing”."), timeoutMillis = 5_000)
            compose.onNodeWithTag("drawer.searchCancel").performClick()
            compose.onNodeWithTag("drawer.search").performClick()
            compose.onNodeWithTag("drawer.searchField").performTextInput("release")
            compose.waitUntilExactlyOneExists(hasTestTag("search.thread.t-release"), timeoutMillis = 5_000)
            // A found thread offers the same actions as anywhere else.
            compose.onNodeWithTag("search.thread.t-release").performTouchInput { longClick() }
            compose.waitUntilExactlyOneExists(hasTestTag("rowAction.pin"), timeoutMillis = 5_000)
            compose.onNodeWithTag("rowAction.resolve").assertIsDisplayed()
            Espresso.pressBack()
            compose.waitUntilDoesNotExist(hasTestTag("rowAction.pin"), timeoutMillis = 5_000)
            compose.onNodeWithTag("search.thread.t-release").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)
        }
    }

    @Test fun longPressPinsAThreadAndOffersItsActions() {
        launch().use {
            compose.waitUntilExactlyOneExists(hasTestTag("thread.list"), timeoutMillis = 15_000)
            compose.onNodeWithTag("thread.list").performScrollToNode(hasTestTag("thread.row.t-handoff"))
            compose.onNodeWithTag("thread.row.t-handoff").performTouchInput { longClick() }
            compose.waitUntilExactlyOneExists(hasTestTag("rowAction.pin"), timeoutMillis = 5_000)
            compose.onNodeWithTag("rowAction.resolve").assertIsDisplayed()
            compose.onNodeWithTag("rowAction.unread").assertIsDisplayed()
            compose.onNodeWithTag("rowAction.copyId").assertIsDisplayed()
            compose.onNodeWithTag("rowAction.pin").performClick()
            compose.waitUntil(timeoutMillis = 5_000) {
                compose.onAllNodes(hasTestTag("thread.row.t-handoff") and hasContentDescription("pinned", substring = true)).fetchSemanticsNodes().isNotEmpty()
            }
        }
    }

    @Test fun projectMenuOpensItsThreadsGroupedByWhatTheyNeed() {
        launch().use {
            openDrawer()
            compose.onNodeWithTag("drawer.project.specweave").performTouchInput { longClick() }
            compose.waitUntilExactlyOneExists(hasTestTag("projectAction.threads"), timeoutMillis = 5_000)
            compose.onNodeWithTag("projectAction.threads").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("overview.list"), timeoutMillis = 5_000)
            compose.onNodeWithTag("overview.section.Needs you").assertIsDisplayed()
            compose.onNodeWithTag("overview.list").performScrollToNode(hasTestTag("overview.resolved"))
            compose.onNodeWithTag("overview.resolved").performClick()
            compose.onNodeWithTag("overview.list").performScrollToNode(hasTestTag("overview.thread.t-changelog"))
            compose.onNodeWithTag("overview.search").performClick()
            compose.onNodeWithTag("overview.searchField").performTextInput("ledger")
            compose.waitUntilExactlyOneExists(hasTestTag("overview.thread.t-ledger"), timeoutMillis = 5_000)
            compose.waitUntilDoesNotExist(hasTestTag("overview.thread.t-release"), timeoutMillis = 5_000)
            compose.onNodeWithTag("overview.thread.t-ledger").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)
        }
    }

    @Test fun aRotationKeepsTheOpenChatAndTheDrawersOpenProjects() {
        launch().use { scenario ->
            openDrawer()
            compose.onNodeWithTag("drawer.project.toggle.verified-skill").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("drawer.thread.t-ranking"), timeoutMillis = 5_000)
            compose.onNodeWithTag("drawer.thread.t-ranking").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)
            scenario.recreate()
            compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)
            scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
            openDrawer()
            compose.waitUntilExactlyOneExists(hasTestTag("drawer.thread.t-ranking"), timeoutMillis = 5_000)
        }
    }

    @Test fun aNewThreadDraftSurvivesChatsOpenedFromTheSidebar() {
        launch().use { scenario ->
            scenario.onActivity { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE }
            try {
                compose.waitUntilExactlyOneExists(hasTestTag("home.newThread"), timeoutMillis = 15_000)
                var wide = false
                scenario.onActivity { wide = it.resources.configuration.screenWidthDp >= 760 }
                assumeTrue("needs a window at least 760 dp wide in landscape", wide)
                compose.waitUntilExactlyOneExists(hasTestTag("sidebar"), timeoutMillis = 10_000)
                compose.onNodeWithTag("home.newThread").performClick()
                compose.waitUntilExactlyOneExists(hasTestTag("newThread.input"), timeoutMillis = 5_000)
                compose.onNodeWithTag("newThread.input").performTextInput("Unsent draft")
                fun openFromSidebar(query: String, id: String) {
                    if (compose.onAllNodes(hasTestTag("drawer.searchField")).fetchSemanticsNodes().isEmpty()) compose.onNodeWithTag("drawer.search").performClick()
                    compose.waitUntilExactlyOneExists(hasTestTag("drawer.searchField"), timeoutMillis = 5_000)
                    compose.onNodeWithTag("drawer.searchField").performTextClearance()
                    compose.onNodeWithTag("drawer.searchField").performTextInput(query)
                    compose.waitUntilExactlyOneExists(hasTestTag("search.thread.$id"), timeoutMillis = 5_000)
                    compose.onNodeWithTag("search.thread.$id").performClick()
                    compose.waitUntilExactlyOneExists(hasTestTag("chat.transcript"), timeoutMillis = 10_000)
                }
                openFromSidebar("release", "t-release")
                openFromSidebar("ledger", "t-ledger")
                // The chats replaced the new thread's screen; opening it again brings its words back.
                compose.onNodeWithTag("drawer.searchCancel").performClick()
                compose.waitUntilDoesNotExist(hasTestTag("drawer.searchField"), timeoutMillis = 5_000)
                compose.waitForIdle()
                scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
                compose.waitUntilExactlyOneExists(hasTestTag("home.newThread"), timeoutMillis = 5_000)
                compose.onNodeWithTag("home.newThread").performClick()
                compose.waitUntilExactlyOneExists(hasTestTag("newThread.input") and hasText("Unsent draft"), timeoutMillis = 5_000)
            } finally {
                scenario.onActivity { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
            }
        }
    }

    @Test fun settingsOfferTheDictationLanguageAndThePhonesName() {
        launch().use {
            compose.waitUntilExactlyOneExists(hasTestTag("home.settings"), timeoutMillis = 15_000)
            compose.onNodeWithTag("home.settings").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("settings.screen"), timeoutMillis = 5_000)
            compose.onNodeWithTag("settings.dictationLanguage").performScrollTo().performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("settings.dictationLanguage.de-DE"), timeoutMillis = 5_000)
            compose.onNodeWithTag("settings.dictationLanguage.de-DE").performClick()
            compose.waitUntilExactlyOneExists(hasTestTag("settings.dictationLanguage") and hasContentDescription("German", substring = true), timeoutMillis = 5_000)
            compose.onNodeWithTag("settings.deviceName").performScrollTo().performTextInput("Test phone")
        }
    }
}

/** The same screens laid out at a tablet's and a phone's width, on any emulator. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
class WideLayoutTest {
    @get:Rule val compose = createComposeRule()

    private val width = mutableIntStateOf(0)
    private var settingsOpened = 0

    private fun show(widthDp: Int) {
        width.intValue = widthDp
        val model = AppModel(FixtureEngine(scope = CoroutineScope(Dispatchers.Main)).apply { latencyMs = 0; streamDelayMs = 0 })
        compose.setContent {
            WeaveTheme(AppearancePreference.Light) {
                Box(Modifier.requiredSize(width.intValue.dp, 800.dp)) {
                    val sidebar = rememberSidebarState()
                    val host = RowActionHost(model.engine, CoroutineScope(Dispatchers.Main))
                    val actions = SidebarActions({}, {}, {}, null)
                    AdaptiveLayout(showsSidebar = true, sidebar = { ProjectSidebar(model.value, sidebar, actions, host) }) {
                        HomeScreen(
                            state = model.value, isSample = true, onOpenChat = {}, onNewThread = {}, onMachines = {}, onSettings = { settingsOpened++ },
                            onExitSample = {}, sidebar = sidebar, host = host,
                        )
                    }
                }
            }
        }
    }

    @Test fun aTabletShowsTheSidebarBesideHome() {
        show(900)
        compose.waitUntilExactlyOneExists(hasTestTag("sidebar"), timeoutMillis = 5_000)
        compose.onNodeWithTag("drawer.projects").assertIsDisplayed()
        compose.onNodeWithTag("thread.list").assertIsDisplayed()
        compose.waitUntilDoesNotExist(hasTestTag("home.drawer"), timeoutMillis = 2_000)
    }

    @Test fun justUnderTheBreakpointKeepsTheDrawer() {
        show(759)
        compose.waitUntilExactlyOneExists(hasTestTag("home.drawer"), timeoutMillis = 5_000)
        compose.waitUntilDoesNotExist(hasTestTag("sidebar"), timeoutMillis = 2_000)
    }

    @Test fun widenedWithTheDrawerOpenLeavesHomeUsable() {
        show(759)
        compose.waitUntilExactlyOneExists(hasTestTag("home.drawer"), timeoutMillis = 5_000)
        compose.onNodeWithTag("home.drawer").performClick()
        compose.waitUntilExactlyOneExists(hasTestTag("drawer.projects"), timeoutMillis = 5_000)
        width.intValue = 900
        compose.waitUntilExactlyOneExists(hasTestTag("sidebar"), timeoutMillis = 5_000)
        compose.onNodeWithTag("home.settings").performClick()
        compose.waitUntil(timeoutMillis = 5_000) { settingsOpened == 1 }
    }
}
