package com.specwithcode.android

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.specwithcode.android.app.InMemorySettingsStore
import com.specwithcode.android.app.RecentModels
import com.specwithcode.android.app.SettingsHandoffJournal
import com.specwithcode.android.app.TimelineDetailPrefs
import com.specwithcode.android.ui.chat.ChatViewModel
import com.specwithcode.android.ui.chat.WithheldView
import com.specwithcode.android.ui.chat.evidenceLink
import com.specwithcode.android.ui.chat.handoffBadgeTitle
import com.specwithcode.android.ui.chat.relativeTime
import com.specwithcode.android.ui.chat.resultsTitle
import com.specwithcode.android.ui.components.ProviderMarks
import com.specwithcode.android.ui.newthread.NewThreadViewModel
import com.specwithcode.sync.AppModel
import com.specwithcode.sync.ChatTarget
import com.specwithcode.sync.FixtureEngine
import com.specwithcode.sync.FixtureScenario
import com.specwithcode.sync.HandoffReservation
import com.specwithcode.sync.IncrementRead
import com.specwithcode.sync.ModelPicker
import com.specwithcode.sync.ProjectRef
import com.specwithcode.sync.RuntimeModeChoice
import com.specwithcode.sync.ThreadRef
import com.specwithcode.sync.TranscriptRow.Kind
import com.specwithcode.wire.ModelOption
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
import java.time.Instant
import kotlin.reflect.KClass
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The thread controls: model and options, increment, withheld output and handoff journal. */
@OptIn(ExperimentalCoroutinesApi::class)
class ThreadControlsTest {
    private val dispatcher = StandardTestDispatcher()
    private val studio = "env-studio-mac"
    private val release = ThreadRef(studio, "t-release")
    private val store = ViewModelStore()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() {
        store.clear()
        Dispatchers.resetMain()
    }

    private fun TestScope.fixtureModel(): AppModel {
        val engine = FixtureEngine(FixtureScenario.Default, aideEnabled = true, scope = this)
        engine.latencyMs = 0
        engine.streamDelayMs = 0
        return AppModel(engine)
    }

    private inline fun <reified T : ViewModel> make(type: KClass<T>, noinline create: () -> T): T =
        ViewModelProvider.create(store, viewModelFactory { initializer { create() } })[type]

    @Test fun aPickedModelAndOptionGoWithTheNextMessage() = runTest(dispatcher) {
        val model = fixtureModel()
        val settings = InMemorySettingsStore()
        val recent = RecentModels(settings)
        val vm = make(ChatViewModel::class) { ChatViewModel(model, ChatTarget.Thread(release), TimelineDetailPrefs(settings), recent) }
        advanceUntilIdle()
        val composer = assertNotNull(vm.ui.value.composer)
        assertTrue(vm.ui.value.showsModelOptions)
        assertEquals("Opus 5.5", composer.chosenName)
        val sonnet = composer.choices.first { it.instanceId == "claudeAgent" && it.slug == "claude-sonnet-5-5" }
        vm.setModel(sonnet)
        vm.setOption("effort", ModelOption.Value.Text("max"))
        advanceUntilIdle()
        val picked = assertNotNull(vm.ui.value.composer)
        assertEquals("Sonnet 5.5", picked.chosenName)
        assertTrue(picked.hasPendingChanges)
        assertEquals(listOf(sonnet.id), settings.recentModelIds, "The pick is remembered for Recent")
        vm.setDraft("Try the smaller model")
        vm.send()
        advanceUntilIdle()
        val thread = assertNotNull(model.thread(release))
        assertEquals("claude-sonnet-5-5", thread.modelSelection?.model)
        assertEquals(ModelOption.Value.Text("max"), thread.modelSelection?.option("effort"))
        assertEquals("Sonnet 5.5", thread.identity.model)
        assertFalse(vm.ui.value.composer!!.hasPendingChanges, "Sent: nothing pending")
    }

    @Test fun accessChangesTheThreadsRuntimeMode() = runTest(dispatcher) {
        val model = fixtureModel()
        val vm = make(ChatViewModel::class) { ChatViewModel(model, ChatTarget.Thread(release)) }
        advanceUntilIdle()
        vm.setAccess(RuntimeModeChoice.AutoAcceptEdits)
        advanceUntilIdle()
        assertEquals(RuntimeModeChoice.AutoAcceptEdits, model.thread(release)?.runtimeMode)
    }

    @Test fun theIncrementPillReadsTheBoundIncrement() = runTest(dispatcher) {
        val model = fixtureModel()
        val vm = make(ChatViewModel::class) { ChatViewModel(model, ChatTarget.Thread(release)) }
        advanceUntilIdle()
        val increment = assertNotNull(vm.ui.value.increment)
        assertTrue(increment.tasks.isNotEmpty())
        // A thread without one shows no pill.
        val other = model.threadsByProject.values.flatten().first { it.ref != release && it.machineOnline }
        val plain = ChatViewModel(model, ChatTarget.Thread(other.ref))
        advanceUntilIdle()
        assertNull(plain.ui.value.increment)
        assertIs<IncrementRead.Unbound>(model.engine.incrementProgress(ChatTarget.Thread(other.ref)))
    }

    @Test fun withheldOutputLoadsOnDemand() = runTest(dispatcher) {
        val model = fixtureModel()
        val vm = make(ChatViewModel::class) { ChatViewModel(model, ChatTarget.Thread(release)) }
        advanceUntilIdle()
        val row = vm.ui.value.chat.rows.first { (it.kind as? Kind.Tool)?.withheld != null }
        val output = assertNotNull((row.kind as Kind.Tool).withheld)
        assertNull(vm.ui.value.withheld[row.id])
        vm.loadWithheld(row.id, output)
        advanceUntilIdle()
        val loaded = assertIs<WithheldView.Loaded>(vm.ui.value.withheld[row.id])
        assertTrue(loaded.text.contains("passed"), loaded.text)
    }

    @Test fun aHandoffInDoubtSurvivesARestart() {
        val settings = InMemorySettingsStore()
        val journal = SettingsHandoffJournal(settings)
        journal[release] = "Sent to Travel laptop"
        assertEquals("Sent to Travel laptop", SettingsHandoffJournal(settings)[release])
        assertEquals(settings.handoffNotes, SettingsHandoffJournal.decode(SettingsHandoffJournal.encode(settings.handoffNotes)))
        journal[release] = null
        assertNull(SettingsHandoffJournal(settings)[release])
        assertTrue(SettingsHandoffJournal.decode("not json").isEmpty())
        // A reservation is taken once, and never when the note cannot be saved.
        assertEquals(HandoffReservation.Taken, journal.reserve(release, "sent"))
        assertEquals(HandoffReservation.AlreadyNoted, journal.reserve(release, "again"))
        // The returned thread is kept with the note and cleared with it.
        val continued = com.specwithcode.sync.ThreadRef("env-2", "thr_9")
        journal.noteContinuation(release, continued)
        assertEquals(continued, SettingsHandoffJournal(settings).continuation(release))
        journal[release] = null
        assertNull(journal.continuation(release))
        assertTrue(settings.handoffNotes.isEmpty())
    }

    /** Like SharedPreferences: a commit changes memory first and may then fail to reach disk. */
    private class DiskFullPrefs {
        var memory: String? = null
        var disk: String? = null
        var full = false
        fun commit(value: String?): Boolean {
            memory = value
            if (full) return false
            disk = value
            return true
        }
    }

    @Test fun aFailedSaveReservesNothingAndLeavesTheNotesAsOnDisk() {
        val prefs = DiskFullPrefs()
        val store = object : com.specwithcode.android.app.SettingsStore by InMemorySettingsStore() {
            override val handoffNotes: Map<String, String> get() = SettingsHandoffJournal.decode(prefs.memory)
            override fun saveHandoffNotes(notes: Map<String, String>): Boolean =
                SettingsHandoffJournal.saveOrRestore(prefs.memory, SettingsHandoffJournal.encode(notes)) { prefs.commit(it) }
        }
        val journal = SettingsHandoffJournal(store)
        prefs.full = true
        assertEquals(HandoffReservation.NotSaved, journal.reserve(release, "sent"))
        assertNull(journal[release], "a reservation that was not saved leaves no note behind")
        prefs.full = false
        assertEquals(HandoffReservation.Taken, journal.reserve(release, "sent"))
        // A clear that cannot be saved keeps the note, as it is on disk.
        prefs.full = true
        journal[release] = null
        assertEquals("sent", journal[release])
        assertEquals(prefs.disk, prefs.memory)
    }

    @Test fun aFailedSendKeepsWhatWasTypedMeanwhile() = runTest(dispatcher) {
        val fixture = FixtureEngine(FixtureScenario.Default, aideEnabled = true, scope = this).apply { latencyMs = 0; streamDelayMs = 0 }
        val failing = object : com.specwithcode.sync.AppEngine by fixture {
            override suspend fun send(text: String, images: List<com.specwithcode.sync.OutgoingImage>, target: ChatTarget) {
                kotlinx.coroutines.delay(10)
                throw IllegalStateException("The machine did not answer.")
            }
        }
        val model = AppModel(failing)
        val vm = make(ChatViewModel::class) { ChatViewModel(model, ChatTarget.Thread(release)) }
        advanceUntilIdle()
        vm.setDraft("First")
        vm.send()
        vm.setDraft("Second")
        advanceUntilIdle()
        assertEquals("First\nSecond", vm.ui.value.draft)
    }

    @Test fun newThreadSendsThePickedModelsOptions() = runTest(dispatcher) {
        val model = fixtureModel()
        val vm = make(NewThreadViewModel::class) { NewThreadViewModel(model, ProjectRef(studio, "specweave")) }
        advanceUntilIdle()
        val opus = vm.ui.value.models.first { it.instanceId == "claudeAgent" && it.slug == "claude-opus-5-5" }
        vm.selectModel(opus)
        vm.setOption("effort", ModelOption.Value.Text("xhigh"))
        vm.setOption("contextWindow", ModelOption.Value.Text("1m"))
        advanceUntilIdle()
        assertEquals(listOf(ModelOption("effort", ModelOption.Value.Text("xhigh"))), vm.ui.value.options, "The default context window sends nothing")
        assertTrue("Extra High" in vm.ui.value.traits!!.summary)
        vm.setText("Plan the release")
        vm.start()
        advanceUntilIdle()
        val created = assertNotNull(vm.ui.value.created)
        val thread = assertNotNull(model.thread(created))
        assertEquals("claude-opus-5-5", thread.modelSelection?.model)
        assertEquals(ModelOption.Value.Text("xhigh"), thread.modelSelection?.option("effort"))
    }

    @Test fun everyBrandHasAMarkAndTextHelpersReadWell() = runTest(dispatcher) {
        val choices = fixtureModel().value.modelChoices.getValue(studio)
        for (brand in listOf("amp", "antigravity", "auggie", "claude", "cline", "copilot", "cursor", "deepseek", "factory", "gemini", "goose", "grok", "junie", "kimi", "kiro", "meta", "mistral", "ollama", "openai", "opencode", "pi", "qwen")) {
            assertNotNull(ProviderMarks.drawable(brand), brand)
        }
        assertNull(ProviderMarks.drawable("unknown"))
        assertNotNull(ProviderMarks.drawable("qwen", dark = true))
        assertNotEquals(ProviderMarks.drawable("qwen"), ProviderMarks.drawable("qwen", dark = true))
        assertEquals(ProviderMarks.drawable("claude"), ProviderMarks.drawable("claude", dark = true))
        for (choice in choices) choice.brand?.let { assertNotNull(ProviderMarks.drawable(it), it) }
        assertEquals("Standby copy ready", handoffBadgeTitle("ready"))
        assertEquals("Handoff status unavailable", handoffBadgeTitle("odd"))
        val now = Instant.parse("2026-11-28T12:00:00Z")
        assertEquals("just now", relativeTime(now.minusSeconds(20), now))
        assertEquals("1 minute ago", relativeTime(now.minusSeconds(61), now))
        assertEquals("3 hours ago", relativeTime(now.minusSeconds(3 * 3600), now))
        assertEquals("2 days ago", relativeTime(now.minusSeconds(2 * 86_400), now))
        val found = ModelPicker.search("fast", choices)
        assertTrue(resultsTitle(found).startsWith("Fast · "))
        assertEquals("No exact match. Closest: 1 model", resultsTitle(ModelPicker.SearchResult(listOf(choices.first()), true, listOf("opsu"), emptyList())))
    }

    @Test fun onlyGithubAndClaudeEvidenceLinksOpen() {
        assertEquals("https://github.com/o/r/pull/1", evidenceLink("https://github.com/o/r/pull/1"))
        assertNull(evidenceLink("http://github.com/o/r"))
        assertNull(evidenceLink("https://example.com/x"))
    }

    @Test fun aCoordinatorChatShowsItsModelAndChangesIt() = runTest(dispatcher) {
        val model = fixtureModel()
        val project = model.value.projects.first { !it.archived }.ref
        val vm = make(ChatViewModel::class) { ChatViewModel(model, ChatTarget.Project(project)) }
        advanceUntilIdle()
        val chat = vm.ui.value.chat
        assertNull(vm.ui.value.composer, "A coordinator chat has no thread model picker")
        assertNotNull(chat.coordinatorModel)
        assertTrue(chat.canEditCoordinatorModel)
        val settings = assertNotNull(vm.coordinatorSettings())
        val other = settings.coordinatorChoices.first { it != settings.selectedCoordinator }
        vm.setCoordinatorModel(settings, other)
        advanceUntilIdle()
        assertEquals(other, model.engine.loadProjectSettings(project).savedCoordinator)
        assertEquals(other.label, vm.ui.value.chat.coordinatorModel)
    }

    @Test fun percySetupIsOfferedOnlyOnceEveryMachineHasAnsweredWithoutPercy() = runTest(dispatcher) {
        val model = fixtureModel()
        advanceUntilIdle()
        val loaded = model.value.copy(isLoading = false, allShellsLoaded = true)
        assertFalse(com.specwithcode.android.ui.home.offersPercySetup(loaded), "Persi already exists")
        val none = loaded.copy(aide = null)
        assertTrue(com.specwithcode.android.ui.home.offersPercySetup(none))
        assertFalse(com.specwithcode.android.ui.home.offersPercySetup(none.copy(allShellsLoaded = false)), "A machine may still hold Persi")
        assertFalse(com.specwithcode.android.ui.home.offersPercySetup(none.copy(aideEnabled = false)), "Persi is switched off")
    }
}
