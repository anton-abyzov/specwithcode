package com.specwithcode.android

import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.specwithcode.android.ui.linked.OrchestratorChoices
import com.specwithcode.android.ui.machines.AddDeviceCopy
import com.specwithcode.android.ui.machines.AddDeviceKind
import com.specwithcode.android.ui.machines.expiryText
import com.specwithcode.android.ui.machines.notice
import com.specwithcode.android.ui.project.ProjectSettingsUi
import com.specwithcode.android.ui.project.ProjectSettingsViewModel
import com.specwithcode.android.ui.settings.MachineDefaults
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.AppModel
import com.specwithcode.sync.FixtureEngine
import com.specwithcode.sync.FixtureScenario
import com.specwithcode.sync.MachineSettings
import com.specwithcode.sync.MachineStatus
import com.specwithcode.sync.MachineSummary
import com.specwithcode.sync.ProjectMember
import com.specwithcode.sync.ProjectRef
import com.specwithcode.sync.ProjectSettingsDraft
import com.specwithcode.sync.RuntimeModeChoice
import com.specwithcode.sync.SyncError
import com.specwithcode.sync.TeamRulesInfo
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Before
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
class MachinesAndProjectsUiTest {
    private val dispatcher = StandardTestDispatcher()
    private val store = ViewModelStore()
    private val specweave = ProjectRef("env-studio-mac", "specweave")

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() {
        store.clear()
        Dispatchers.resetMain()
    }

    private fun TestScope.fixture(): Pair<AppModel, FixtureEngine> {
        val engine = FixtureEngine(FixtureScenario.Default, aideEnabled = true, scope = this)
        engine.latencyMs = 0
        engine.streamDelayMs = 0
        return AppModel(engine) to engine
    }

    private fun settingsViewModel(engine: AppEngine, project: ProjectRef): ProjectSettingsViewModel =
        ViewModelProvider.create(store, viewModelFactory { initializer { ProjectSettingsViewModel(engine, project) } })[ProjectSettingsViewModel::class]

    @Test fun projectSettingsLoadEditAndSave() = runTest(dispatcher) {
        val (model, engine) = fixture()
        val vm = settingsViewModel(engine, specweave)
        advanceUntilIdle()
        assertEquals(ProjectSettingsUi.Phase.Loaded, vm.ui.value.phase)
        assertFalse(vm.ui.value.canSave)
        vm.edit { it.copy(title = "SpecWeave core", paused = true) }
        vm.pickCoordinator(vm.ui.value.draft!!.coordinatorChoices.last())
        assertTrue(vm.ui.value.canSave)
        vm.save()
        advanceUntilIdle()
        assertEquals(ProjectSettingsUi.Done(archived = false), vm.ui.value.done)
        val saved = model.project(specweave)!!
        assertEquals("SpecWeave core", saved.title)
        assertTrue(saved.paused)
        assertEquals(engine.loadProjectSettings(specweave).savedCoordinator, vm.ui.value.draft!!.coordinatorChoices.last())
    }

    @Test fun projectSettingsBlankNameCannotSave() = runTest(dispatcher) {
        val (_, engine) = fixture()
        val vm = settingsViewModel(engine, specweave)
        advanceUntilIdle()
        vm.edit { it.copy(title = "   ") }
        assertTrue(vm.ui.value.isDirty)
        assertFalse(vm.ui.value.canSave)
    }

    @Test fun projectSettingsArchiveSavesArchived() = runTest(dispatcher) {
        val (model, engine) = fixture()
        val vm = settingsViewModel(engine, specweave)
        advanceUntilIdle()
        vm.archive()
        advanceUntilIdle()
        assertEquals(ProjectSettingsUi.Done(archived = true), vm.ui.value.done)
        assertTrue(model.project(specweave)?.archived ?: true)
    }

    @Test fun projectSettingsConflictShowsTheLatestCopy() = runTest(dispatcher) {
        val (_, fixture) = fixture()
        val latest = ProjectSettingsDraft("Renamed elsewhere", "goal", "", paused = false, archived = false, coordinatorModel = null, revision = 7)
        val engine = object : AppEngine by fixture {
            override suspend fun saveProjectSettings(draft: ProjectSettingsDraft, project: ProjectRef) = throw SyncError.ProjectConflict(latest)
        }
        val vm = settingsViewModel(engine, specweave)
        advanceUntilIdle()
        vm.edit { it.copy(goal = "mine") }
        vm.save()
        advanceUntilIdle()
        val ui = vm.ui.value
        assertNull(ui.done)
        assertEquals(latest, ui.draft)
        assertEquals(latest, ui.original)
        assertEquals(SyncError.ProjectConflict(null).message, ui.saveError)
        assertFalse(ui.isDirty)
    }

    @Test fun projectSettingsLoadFailureOffersRetry() = runTest(dispatcher) {
        val (_, fixture) = fixture()
        val engine = object : AppEngine by fixture {
            override suspend fun loadProjectSettings(project: ProjectRef): ProjectSettingsDraft = throw SyncError.SendBlocked("Office Mac is offline.")
        }
        val vm = settingsViewModel(engine, specweave)
        advanceUntilIdle()
        assertEquals(ProjectSettingsUi.Phase.Failed("Office Mac is offline."), vm.ui.value.phase)
    }

    @Test fun machineDefaultsClampToTheTeamCeiling() {
        val rules = TeamRulesInfo(isHold = false, owner = "Acme", contact = null, ceiling = RuntimeModeChoice.AutoAcceptEdits, issues = emptyList(), rows = emptyList())
        val full = MachineSettings(RuntimeModeChoice.FullAccess, null)
        assertEquals(RuntimeModeChoice.AutoAcceptEdits, MachineDefaults.shownMode(full, rules))
        assertEquals(RuntimeModeChoice.FullAccess, MachineDefaults.shownMode(full, null))
        assertEquals(RuntimeModeChoice.ApprovalRequired, MachineDefaults.shownMode(MachineSettings(null, null), null))
        assertEquals(listOf(RuntimeModeChoice.ApprovalRequired, RuntimeModeChoice.AutoAcceptEdits), MachineDefaults.modes(rules))
        assertEquals("Set by Acme", MachineDefaults.lock(rules))
        assertNull(MachineDefaults.lock(rules.copy(ceiling = RuntimeModeChoice.FullAccess)))
    }

    @Test fun machineDefaultsPickTheChosenElseAnOnlineMachine() {
        val offline = MachineSummary("a", "Build box", MachineStatus.Offline)
        val online = MachineSummary("b", "Office Mac", MachineStatus.Connected)
        assertEquals("b", MachineDefaults.machineId(null, listOf(offline, online)))
        assertEquals("a", MachineDefaults.machineId("a", listOf(offline, online)))
        assertEquals("b", MachineDefaults.machineId("gone", listOf(offline, online)))
        assertNull(MachineDefaults.machineId(null, emptyList()))
    }

    @Test fun machineNoticeFollowsTheIphoneOrder() {
        val base = MachineSummary("m", "Office Mac", MachineStatus.Connected, tokenDaysLeft = 30)
        assertNull(base.notice())
        assertEquals("Paused on this phone", base.copy(isDisconnected = true, status = MachineStatus.Offline).notice()?.title)
        assertEquals("Office Mac is offline", base.copy(status = MachineStatus.Offline).notice()?.title)
        val expiring = base.copy(tokenDaysLeft = 2).notice()!!
        assertEquals("Pair again soon", expiring.title)
        assertTrue(expiring.pairAgain)
        assertEquals("Pair again", base.copy(status = MachineStatus.NeedsRepair).notice()?.title)
        assertEquals("Turned off by team rules", base.copy(teamRulesRefusal = "Phones are off.").notice()?.title)
        assertEquals("in 2 days", expiryText(2))
        assertEquals("today", expiryText(0))
        assertEquals("Unknown", expiryText(null))
    }

    @Test fun addDeviceStepsNameTheAccount() {
        val steps = AddDeviceCopy.steps(AddDeviceKind.Phone, "me@example.com")
        assertEquals(3, steps.size)
        assertEquals("Sign in as me@example.com.", steps[1])
        assertEquals("https://specwithcode.com/download", AddDeviceCopy.url(AddDeviceKind.Computer))
    }

    @Test fun orchestratorChoicesKeepOneEntryPerFolder() {
        val current = ProjectRef("m4", "p2")
        val members = listOf(
            ProjectMember(ProjectRef("m4", "p1"), "M4", machineOnline = true, isCoordinator = true, folder = "/src/app"),
            ProjectMember(current, "M4", machineOnline = true, folder = "/src/app"),
            ProjectMember(ProjectRef("box", "p9"), "build box", machineOnline = false, folder = "/work/app"),
            ProjectMember(ProjectRef("m4", "p3"), "M4", machineOnline = true, folder = "/src/app-2"),
        )
        val choices = OrchestratorChoices.choices(members, current)
        assertEquals(listOf("box", "m4", "m4"), choices.map { it.ref.environmentId })
        assertEquals(current, choices[1].ref)
        assertEquals("M4 · app", OrchestratorChoices.title(choices[1], choices))
        assertEquals("build box", OrchestratorChoices.title(choices[0], choices))
        assertEquals("Offline", OrchestratorChoices.detail(choices[0]))
        assertEquals("Online", OrchestratorChoices.detail(choices[1]))
        assertEquals("Coordinator", OrchestratorChoices.detail(members[0]))
    }
}
