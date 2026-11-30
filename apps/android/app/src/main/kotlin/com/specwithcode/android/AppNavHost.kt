package com.specwithcode.android

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import com.specwithcode.android.app.AndroidSpeechEngine
import com.specwithcode.android.app.AppViewModel
import com.specwithcode.android.app.DeepLink
import com.specwithcode.android.push.AlertThread
import com.specwithcode.android.push.ForegroundThread
import com.specwithcode.android.push.NotificationPermissionRequest
import com.specwithcode.android.ui.chat.ChatScreen
import com.specwithcode.android.ui.connect.AllowDeviceCard
import com.specwithcode.android.ui.connect.ApprovalCodesBlock
import com.specwithcode.android.ui.connect.ConnectAccountCard
import com.specwithcode.android.ui.connect.ConnectPhonesCard
import com.specwithcode.sync.machinesAwaitingApproval
import com.specwithcode.sync.thisPhoneLine
import com.specwithcode.android.ui.chat.ChatViewModel
import com.specwithcode.android.ui.devices.DeviceViewerScreen
import com.specwithcode.android.ui.devices.MachineDevicesCard
import com.specwithcode.android.ui.devices.ThreadDeviceButton
import com.specwithcode.android.ui.home.AdaptiveLayout
import com.specwithcode.android.ui.home.HomeScreen
import com.specwithcode.android.ui.home.ProjectOverviewScreen
import com.specwithcode.android.ui.home.ProjectSidebar
import com.specwithcode.android.ui.home.RowActionHost
import com.specwithcode.android.ui.home.SidebarActions
import com.specwithcode.android.ui.home.rememberSidebarState
import androidx.navigation.compose.currentBackStackEntryAsState
import com.specwithcode.android.ui.linked.LinkedCoordinatorBanner
import com.specwithcode.android.ui.linked.LinkedMachinesPrompt
import com.specwithcode.android.ui.linked.LinkedProjectState
import com.specwithcode.android.ui.linked.OrchestratorSwitcher
import com.specwithcode.android.ui.machines.AddDeviceScreen
import com.specwithcode.android.ui.machines.MachineDetailScreen
import com.specwithcode.android.ui.machines.MachinesScreen
import com.specwithcode.android.ui.project.ProjectSettingsScreen
import com.specwithcode.android.ui.project.ProjectSettingsViewModel
import com.specwithcode.android.ui.settings.MachineDefaultsCard
import com.specwithcode.android.ui.settings.TeamRulesCard
import com.specwithcode.android.ui.settings.DeviceNameField
import com.specwithcode.android.ui.settings.DictationLanguageCard
import com.specwithcode.android.app.DeviceLabel
import com.specwithcode.android.ui.theme.WeaveSpacing
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.ui.platform.testTag
import com.specwithcode.android.ui.newthread.NewThreadScreen
import com.specwithcode.android.ui.newthread.NewThreadViewModel
import com.specwithcode.android.ui.pairing.PairingScreen
import com.specwithcode.android.ui.pairing.PairingViewModel
import com.specwithcode.android.ui.settings.LicensesScreen
import com.specwithcode.android.ui.settings.SettingsScreen
import com.specwithcode.android.ui.settings.SettingsUi
import com.specwithcode.android.ui.welcome.WelcomeScreen
import com.specwithcode.sync.ChatTarget
import com.specwithcode.sync.ProjectRef
import com.specwithcode.sync.ThreadRef
import kotlinx.serialization.Serializable

@Serializable data object WelcomeRoute

@Serializable data object HomeRoute

@Serializable data class PairRoute(val machineId: String? = null, val link: String? = null)

@Serializable data object MachinesRoute

/** [kind] is `aide`, `project` or `thread`; [id] is the project or thread id. */
@Serializable data class ChatRoute(val kind: String, val environmentId: String, val id: String) {
    fun target(): ChatTarget = when (kind) {
        "aide" -> ChatTarget.Aide(ProjectRef(environmentId, id))
        "project" -> ChatTarget.Project(ProjectRef(environmentId, id))
        else -> ChatTarget.Thread(ThreadRef(environmentId, id))
    }

    companion object {
        fun of(target: ChatTarget): ChatRoute = when (target) {
            is ChatTarget.Aide -> ChatRoute("aide", target.project.environmentId, target.project.projectId)
            is ChatTarget.Project -> ChatRoute("project", target.project.environmentId, target.project.projectId)
            is ChatTarget.Thread -> ChatRoute("thread", target.thread.environmentId, target.thread.threadId)
        }
    }
}

@Serializable data class NewThreadRoute(val environmentId: String? = null, val projectId: String? = null)

@Serializable data object SettingsRoute

@Serializable data object LicensesRoute

@Serializable data class MachineRoute(val machineId: String)

@Serializable data object AddDeviceRoute

@Serializable data class ProjectSettingsRoute(val environmentId: String, val projectId: String)

/** A project's threads, grouped by what they need. */
/** A machine's simulator or emulator, by its `DeviceSessionSummary.id`, streamed full screen. */
@Serializable data class DeviceViewerRoute(val machineId: String, val key: String)

@Serializable data class ProjectThreadsRoute(val environmentId: String, val projectId: String)

/** Every screen, driven by the current session's [com.specwithcode.sync.AppModel]. */
@Composable
fun AppNavHost(app: AppViewModel, versionName: String, versionCode: Int, onPushPermission: () -> Unit = {}) {
    val session by app.session.collectAsStateWithLifecycle()
    val prefs by app.prefs.collectAsStateWithLifecycle()
    val signIn by app.signIn.collectAsStateWithLifecycle()
    NotificationPermissionRequest(enabled = signIn.signedIn && !session.isSample, onResult = onPushPermission)
    val details by app.timelineDetail.state.collectAsStateWithLifecycle()
    val phone by app.phone.collectAsStateWithLifecycle()
    // The first screen depends on the saved sign-in, read off the main thread: wait for it.
    if (!signIn.known && !session.isSample) {
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background))
        return
    }
    // A new session (sample data on or off) starts navigation over.
    key(session) {
        val model = session.model
        val state by model.state.collectAsStateWithLifecycle()
        val nav = rememberNavController()
        val start: Any = remember { if (AppViewModel.startsAtHome(model.value, session.isSample, signIn.signedIn)) HomeRoute else WelcomeRoute }
        val deepLink by app.pendingDeepLink.collectAsStateWithLifecycle()
        LaunchedEffect(deepLink) {
            when (val link = deepLink) {
                is DeepLink.Pair -> nav.navigate(PairRoute(link = link.link)) { launchSingleTop = true }
                is DeepLink.Thread -> nav.navigate(ChatRoute("thread", link.environmentId, link.threadId)) { launchSingleTop = true }
                // A notification about several threads: home, unless still on the welcome screen.
                DeepLink.Home -> if (nav.currentDestination?.hasRoute<WelcomeRoute>() != true) nav.goHome()
                null -> return@LaunchedEffect
            }
            app.consumeDeepLink()
        }
        // The sign-in state the screens last saw; null until the first pass.
        var lastSignedIn by remember { mutableStateOf<Boolean?>(null) }
        LaunchedEffect(signIn.signedIn) {
            val wasSignedIn = lastSignedIn
            lastSignedIn = signIn.signedIn
            val onWelcome = nav.currentDestination?.hasRoute<WelcomeRoute>() == true
            if (signIn.signedIn && onWelcome) nav.goHome()
            // Signing out with nothing paired: back to the start. Only on a real sign-out, so a
            // pairing link that opened the app on a cold start is not sent back to Welcome.
            if (wasSignedIn == true && !signIn.signedIn && !onWelcome && nav.currentDestination != null &&
                !AppViewModel.startsAtHome(model.value, session.isSample, signedIn = false)
            ) {
                nav.navigate(WelcomeRoute) { popUpTo(nav.graph.id) { inclusive = true } }
            }
        }
        // The drawer's open projects and search, shared by the phone's drawer and the wide sidebar.
        val sidebar = rememberSidebarState()
        val host = remember(model) { RowActionHost(model.engine, app.viewModelScope) }
        val entry by nav.currentBackStackEntryAsState()
        val destination = entry?.destination
        val showsSidebar = destination != null && !destination.hasRoute<WelcomeRoute>() && !destination.hasRoute<PairRoute>() && !destination.hasRoute<DeviceViewerRoute>()
        // A sidebar tap replaces what the detail shows, on top of Home.
        // The sidebar replaces the screen beside it. A new thread's unsent words are kept by
        // project in `newThreadDrafts`, so replacing its screen loses nothing. A new thread for
        // another project always gets its own screen.
        fun replaceDetail(route: Any) = nav.navigate(route) {
            popUpTo<HomeRoute>()
            launchSingleTop = route !is NewThreadRoute
        }
        val sidebarActions = SidebarActions(
            onOpen = { replaceDetail(ChatRoute.of(it)) },
            onNewThread = { replaceDetail(NewThreadRoute(it.environmentId, it.projectId)) },
            onProjectThreads = { replaceDetail(ProjectThreadsRoute(it.environmentId, it.projectId)) },
            onEditProject = { replaceDetail(ProjectSettingsRoute(it.environmentId, it.projectId)) },
        )
        AdaptiveLayout(showsSidebar, sidebar = { ProjectSidebar(state, sidebar, sidebarActions, host) }) { NavHost(nav, startDestination = start) {
            composable<WelcomeRoute> {
                WelcomeScreen(
                    signIn = signIn,
                    onSignIn = app::signIn,
                    onPair = { app.clearSignInError(); nav.navigate(PairRoute()) },
                    onSampleData = { app.useSampleData() },
                )
            }
            composable<HomeRoute> {
                // Lives as long as home does, so a Percy setup outlasts the row that started it.
                val homeScope = androidx.compose.runtime.rememberCoroutineScope()
                HomeScreen(
                    state = state,
                    isSample = session.isSample,
                    onOpenChat = { nav.navigate(ChatRoute.of(it)) },
                    onNewThread = { nav.navigate(NewThreadRoute(it?.environmentId, it?.projectId)) },
                    onMachines = { nav.navigate(MachinesRoute) },
                    onSettings = { nav.navigate(SettingsRoute) },
                    onExitSample = app::exitSampleData,
                    sidebar = sidebar,
                    host = host,
                    onProjectThreads = { nav.navigate(ProjectThreadsRoute(it.environmentId, it.projectId)) },
                    onEditProject = { nav.navigate(ProjectSettingsRoute(it.environmentId, it.projectId)) },
                    header = {
                        ApprovalCodesBlock(
                            waiting = machinesAwaitingApproval(state.machines),
                            thisPhoneLine = thisPhoneLine(state.thisPhoneName, state.thisPhoneShortId),
                            onStopAsking = { ids -> app.stopAsking(ids) },
                            stillWaiting = { machinesAwaitingApproval(model.value.machines).map { it.id }.toSet() },
                        )
                        com.specwithcode.android.ui.home.PercySetupRow(state, model.engine, homeScope) { nav.navigate(ChatRoute.of(it)) }
                    },
                )
            }
            composable<PairRoute> { entry ->
                val route = entry.toRoute<PairRoute>()
                val vm = viewModel { PairingViewModel({ link, expected -> model.engine.pair(link, expected) }, route.machineId, route.link) }
                PairingScreen(
                    viewModel = vm,
                    pairingAgain = route.machineId?.let { model.machine(it)?.displayName },
                    isSample = session.isSample,
                    onExitSample = app::exitSampleData,
                    onBack = { nav.popBackStack() },
                    onPaired = { nav.goHome() },
                )
            }
            composable<MachinesRoute> {
                MachinesScreen(
                    machines = state.machines,
                    engine = model.engine,
                    onBack = { nav.popBackStack() },
                    onPair = { nav.navigate(PairRoute(machineId = it?.id)) },
                    onOpen = { nav.navigate(MachineRoute(it.id)) },
                    onAddDevice = { nav.navigate(AddDeviceRoute) },
                )
            }
            composable<MachineRoute> { entry ->
                val route = entry.toRoute<MachineRoute>()
                MachineDetailScreen(
                    machine = state.machine(route.machineId),
                    engine = model.engine,
                    signedIn = signIn.signedIn,
                    onBack = { nav.popBackStack() },
                    onPair = { nav.navigate(PairRoute(machineId = it)) },
                    onMachines = { nav.popBackStack() },
                    onAccount = { nav.navigate(SettingsRoute) },
                    extra = { machine ->
                        if (!session.isSample) AllowDeviceCard(machine, model.engine)
                        MachineDevicesCard(machine, state) { nav.navigate(DeviceViewerRoute(machine.id, it.id)) }
                    },
                )
            }
            composable<AddDeviceRoute> {
                AddDeviceScreen(
                    signedIn = signIn.signedIn,
                    account = null,
                    onBack = { nav.popBackStack() },
                    onPair = { nav.navigate(PairRoute()) },
                )
            }
            composable<ProjectSettingsRoute> { entry ->
                val route = entry.toRoute<ProjectSettingsRoute>()
                val project = remember(route) { ProjectRef(route.environmentId, route.projectId) }
                val vm = viewModel { ProjectSettingsViewModel(model.engine, project) }
                ProjectSettingsScreen(
                    viewModel = vm,
                    state = state,
                    engine = model.engine,
                    onClose = { nav.popBackStack() },
                    onArchived = { nav.goHome() },
                )
            }
            composable<ChatRoute> { entry ->
                val route = entry.toRoute<ChatRoute>()
                val target = remember(route) { route.target() }
                // Alerts for the thread on screen are not shown.
                DisposableEffect(target) {
                    ForegroundThread.thread = (target as? ChatTarget.Thread)?.let { AlertThread(it.thread.environmentId, it.thread.threadId) }
                    onDispose { ForegroundThread.thread = null }
                }
                val appContext = LocalContext.current.applicationContext
                val vm = viewModel { ChatViewModel(model, target, app.timelineDetail, app.recentModels, speech = { AndroidSpeechEngine(appContext) }, dictationLanguage = { app.phone.value.dictationLanguage }) }
                ChatScreen(
                    viewModel = vm,
                    thread = (target as? ChatTarget.Thread)?.let { state.thread(it.thread) },
                    onBack = { nav.popBackStack() },
                    onOpenThread = { nav.navigate(ChatRoute.of(ChatTarget.Thread(it))) },
                    extraActions = {
                        (target as? ChatTarget.Thread)?.thread?.let { ref ->
                            ThreadDeviceButton(state.deviceSessions(ref)) { nav.navigate(DeviceViewerRoute(ref.environmentId, it.id)) }
                        }
                        val project = (target as? ChatTarget.Project)?.project ?: (target as? ChatTarget.Aide)?.project
                        if (target is ChatTarget.Project) {
                            OrchestratorSwitcher(target.project, state) { member ->
                                // Only the view changes: the chat shows that machine's coordinator.
                                nav.navigate(ChatRoute("project", member.environmentId, member.projectId)) {
                                    popUpTo<ChatRoute> { inclusive = true }
                                }
                            }
                        }
                        if (project != null) {
                            IconButton(
                                onClick = {
                                    val opened = LinkedProjectState.settingsTarget(project, model.engine, state)
                                    nav.navigate(ProjectSettingsRoute(opened.environmentId, opened.projectId))
                                },
                                modifier = Modifier.testTag("chat.projectSettings"),
                            ) { Icon(Icons.Filled.Settings, contentDescription = "Project settings") }
                        }
                    },
                    header = {
                        if (target is ChatTarget.Project) {
                            LinkedCoordinatorBanner(
                                target.project, state, model.engine,
                                onMachines = { nav.navigate(ProjectSettingsRoute(it.environmentId, it.projectId)) },
                                modifier = Modifier.padding(horizontal = WeaveSpacing.gutter, vertical = WeaveSpacing.s2),
                            )
                            LinkedMachinesPrompt(target.project, state, model.engine, onFailure = {})
                        }
                    },
                )
            }
            composable<NewThreadRoute> { entry ->
                val route = entry.toRoute<NewThreadRoute>()
                val initial = route.projectId?.let { ProjectRef(route.environmentId.orEmpty(), it) }
                val vm = viewModel { NewThreadViewModel(model, initial, app.recentModels, app.newThreadDrafts, startScope = app.viewModelScope) }
                NewThreadScreen(
                    viewModel = vm,
                    onBack = { nav.popBackStack() },
                    onCreated = { ref ->
                        nav.navigate(ChatRoute.of(ChatTarget.Thread(ref))) {
                            popUpTo<NewThreadRoute> { inclusive = true }
                        }
                    },
                )
            }
            composable<SettingsRoute> {
                SettingsScreen(
                    ui = SettingsUi(
                        appearance = prefs.appearance,
                        dynamicColor = prefs.dynamicColor,
                        timelineDetail = details.default,
                        isSample = session.isSample,
                        signedIn = signIn.signedIn,
                        machines = state.machines,
                        versionName = versionName,
                        versionCode = versionCode,
                    ),
                    onBack = { nav.popBackStack() },
                    onAppearance = app::setAppearance,
                    onDynamicColor = app::setDynamicColor,
                    onTimelineDetail = app::setTimelineDetail,
                    onSampleData = { on -> if (on) app.useSampleData() else app.exitSampleData() },
                    onMachines = { nav.navigate(MachinesRoute) },
                    onRemoveMachine = app::removeMachine,
                    onLicenses = { nav.navigate(LicensesRoute) },
                    onSignOut = app::signOut,
                    machineCards = {
                        MachineDefaultsCard(state.machines, model.engine)
                        val ruled = state.machines.filter { it.teamRules != null }
                        ruled.forEach { machine -> TeamRulesCard(machine.teamRules, machineName = machine.displayName.takeIf { state.machines.size > 1 }) }
                    },
                    phoneSection = {
                        DictationLanguageCard(phone.dictationLanguage, app::setDictationLanguage)
                        DeviceNameField(phone.deviceName, placeholder = DeviceLabel.resolve(null, android.os.Build.MODEL), onName = app::setDeviceName)
                    },
                    connectSection = {
                        if (signIn.signedIn && !session.isSample) {
                            ConnectAccountCard(signIn.accountLabel, signIn.busy, onDelete = app::deleteAccount)
                            ConnectPhonesCard(model.engine, onThisPhoneRemoved = app::refreshSignIn)
                            (model.engine as? com.specwithcode.sync.LiveEngine)?.let { com.specwithcode.android.ui.settings.AgentActivityCard(it) }
                        }
                    },
                )
            }
            composable<LicensesRoute> { LicensesScreen(onBack = { nav.popBackStack() }) }
            composable<DeviceViewerRoute> { entry ->
                val route = entry.toRoute<DeviceViewerRoute>()
                DeviceViewerScreen(route.machineId, route.key, state, model.engine, onClose = { nav.popBackStack() })
            }
            composable<ProjectThreadsRoute> { entry ->
                val route = entry.toRoute<ProjectThreadsRoute>()
                ProjectOverviewScreen(
                    project = remember(route) { ProjectRef(route.environmentId, route.projectId) },
                    state = state,
                    host = host,
                    onBack = { nav.popBackStack() },
                    onOpenThread = { nav.navigate(ChatRoute.of(ChatTarget.Thread(it))) },
                )
            }
        } }
    }
}

private fun NavHostController.goHome() {
    navigate(HomeRoute) {
        popUpTo(graph.id) { inclusive = true }
        launchSingleTop = true
    }
}
