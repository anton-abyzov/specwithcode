package com.specwithcode.android.ui.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.components.Banner
import com.specwithcode.android.ui.components.EmptyState
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppState
import com.specwithcode.sync.ChatTarget
import com.specwithcode.sync.ProjectRef
import kotlinx.coroutines.launch

/** Home: what needs you and recent threads, with projects and their threads in the drawer. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    state: AppState,
    isSample: Boolean,
    onOpenChat: (ChatTarget) -> Unit,
    onNewThread: (ProjectRef?) -> Unit,
    onMachines: () -> Unit,
    onSettings: () -> Unit,
    onExitSample: () -> Unit,
    /** Shown above the threads, e.g. "Allow this phone" while machines wait to approve it. */
    header: @Composable () -> Unit = {},
    /** The drawer's open projects and search, kept across folds and rotations. */
    sidebar: SidebarState = rememberSidebarState(),
    /** Row actions (pin, resolve, mark unread); null shows rows without them. */
    host: RowActionHost? = null,
    onProjectThreads: (ProjectRef) -> Unit = {},
    onEditProject: ((ProjectRef) -> Unit)? = null,
) {
    val overview = remember(state) { OverviewUi.from(state) }
    // Beside a persistent sidebar the drawer and its button go away.
    val besideSidebar = LocalSidebarVisible.current
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    fun closeDrawer() {
        scope.launch { drawer.close() }
    }
    fun open(target: ChatTarget) {
        closeDrawer()
        onOpenChat(target)
    }
    // Widening past the breakpoint with the drawer open would leave its scrim over Home with nothing to close it.
    LaunchedEffect(besideSidebar) { if (besideSidebar) drawer.snapTo(DrawerValue.Closed) }
    BackHandler(enabled = drawer.isOpen && !besideSidebar) { closeDrawer() }
    val actions = SidebarActions(
        onOpen = ::open,
        onNewThread = { closeDrawer(); onNewThread(it) },
        onProjectThreads = { closeDrawer(); onProjectThreads(it) },
        onEditProject = onEditProject?.let { edit -> { ref: ProjectRef -> closeDrawer(); edit(ref) } },
    )
    ModalNavigationDrawer(
        drawerState = drawer,
        gesturesEnabled = !besideSidebar,
        drawerContent = {
            if (!besideSidebar) {
                ModalDrawerSheet(drawerContainerColor = Weave.colors.canvas, modifier = Modifier.width(WeaveLayoutClass.SIDEBAR_WIDTH)) {
                    ProjectSidebar(state, sidebar, actions, host)
                }
            }
        },
    ) {
        Scaffold(
            containerColor = Weave.colors.canvas,
            topBar = {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = Weave.colors.canvas),
                    navigationIcon = {
                        if (!besideSidebar) {
                            IconButton(onClick = { scope.launch { drawer.open() } }, modifier = Modifier.testTag("home.drawer")) {
                                Icon(Icons.Filled.Menu, contentDescription = if (overview.totalPending > 0) "Projects, ${overview.totalPending} need you" else "Projects")
                            }
                        }
                    },
                    title = { Text("SpecWithCode") },
                    actions = {
                        TextButton(onClick = onMachines, modifier = Modifier.heightIn(min = WeaveSize.minTap).testTag("home.machines")) {
                            val online = state.machines.count { it.status.isOnline }
                            Text("$online/${state.machines.size} online")
                        }
                        IconButton(onClick = onSettings, modifier = Modifier.testTag("home.settings")) {
                            Icon(Icons.Filled.Settings, contentDescription = "Settings")
                        }
                    },
                )
            },
            floatingActionButton = {
                if (state.projects.isNotEmpty()) {
                    ExtendedFloatingActionButton(
                        onClick = { onNewThread(null) },
                        icon = { Icon(Icons.Filled.Add, contentDescription = null) },
                        text = { Text("New thread") },
                        modifier = Modifier.testTag("home.newThread"),
                    )
                }
            },
        ) { padding ->
            LazyColumn(
                Modifier.fillMaxSize().padding(padding).testTag("thread.list"),
                contentPadding = PaddingValues(start = WeaveSpacing.gutter, end = WeaveSpacing.gutter, bottom = 96.dp),
                verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
            ) {
                item("connect.header") { header() }
                if (isSample) {
                    item("sample") {
                        Banner(
                            "Nothing here reaches a computer.",
                            Tone.Accent,
                            Modifier.padding(vertical = WeaveSpacing.s2),
                            title = "This is sample data",
                            actionLabel = "Leave sample data",
                            onAction = onExitSample,
                        )
                    }
                }
                val offline = state.machines.filter { !it.status.isOnline && !it.isDisconnected }
                if (offline.isNotEmpty()) {
                    item("offline") {
                        Banner(
                            offline.joinToString { it.displayName } + if (offline.size == 1) " is offline. Its threads show their last known state." else " are offline. Their threads show their last known state.",
                            Tone.Neutral,
                            Modifier.padding(vertical = WeaveSpacing.s2),
                            actionLabel = "Machines",
                            onAction = onMachines,
                        )
                    }
                }
                overview.aide?.let { aide ->
                    item("aide") {
                        ProjectRow(aide, expanded = null, onToggle = {}, onOpen = { open(ChatTarget.Aide(aide.project.ref)) })
                    }
                }
                if (overview.needsYou.isNotEmpty()) {
                    header("Needs you")
                    items(overview.needsYou, key = { "needs/${it.ref.environmentId}/${it.ref.threadId}" }) { thread ->
                        ActionThreadRow(thread, host, showProject = true) { open(ChatTarget.Thread(thread.ref)) }
                    }
                }
                if (overview.recent.isNotEmpty()) {
                    header("Recent")
                    items(overview.recent, key = { "recent/${it.ref.environmentId}/${it.ref.threadId}" }) { thread ->
                        ActionThreadRow(thread, host, showProject = true) { open(ChatTarget.Thread(thread.ref)) }
                    }
                }
                if (overview.isEmpty && !state.isLoading) {
                    item("empty") {
                        EmptyState(
                            "No projects yet",
                            if (state.machines.isEmpty()) "Pair a computer to see its projects here." else "Projects you create in SpecWithCode on your computer show up here.",
                        )
                    }
                }
            }
        }
    }
}
