package com.specwithcode.android.app

import android.content.Context
import androidx.core.content.edit
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.AppModel
import com.specwithcode.sync.AppearancePreference
import com.specwithcode.sync.FixtureEngine
import com.specwithcode.sync.FixtureLinkedState
import com.specwithcode.sync.FixtureScenario
import com.specwithcode.sync.TimelineDetail
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Small app preferences. Credentials never live here. */
interface SettingsStore {
    var appearance: AppearancePreference
    var dynamicColor: Boolean

    /** The sample scenario in use, or null for real machines. */
    var sampleScenario: String?

    /** The Show level for every thread on this phone. */
    var timelineDetail: TimelineDetail

    /** Chats with their own Show level, oldest first. [TimelineDetailPrefs] caps the list. */
    var threadTimelineDetails: List<Pair<String, TimelineDetail>>

    /** Models picked on this phone, newest first, as `instanceId/slug`. */
    var recentModelIds: List<String>

    /** The name computers list this phone by; empty uses the phone's model. Read when the app starts. */
    var deviceName: String

    /** The language the composer's mic hears, as a BCP 47 tag; empty follows the phone's language. */
    var dictationLanguage: String

    /** Handoffs sent and not confirmed, by [com.specwithcode.sync.HandoffJournal.key]. */
    val handoffNotes: Map<String, String>

    /** Saves the handoff notes and waits until they are on disk; false when the write failed. */
    fun saveHandoffNotes(notes: Map<String, String>): Boolean
}

class InMemorySettingsStore(
    override var appearance: AppearancePreference = AppearancePreference.System,
    override var dynamicColor: Boolean = false,
    override var sampleScenario: String? = null,
    override var timelineDetail: TimelineDetail = TimelineDetail.Default,
    override var threadTimelineDetails: List<Pair<String, TimelineDetail>> = emptyList(),
    override var recentModelIds: List<String> = emptyList(),
    override var handoffNotes: Map<String, String> = emptyMap(),
    override var deviceName: String = "",
    override var dictationLanguage: String = "",
) : SettingsStore {
    override fun saveHandoffNotes(notes: Map<String, String>): Boolean {
        handoffNotes = notes
        return true
    }
}

class SharedPreferencesSettingsStore(context: Context) : SettingsStore {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    override var appearance: AppearancePreference
        get() = AppearancePreference.entries.firstOrNull { it.name == prefs.getString("appearance", null) } ?: AppearancePreference.System
        set(value) = prefs.edit { putString("appearance", value.name) }

    override var dynamicColor: Boolean
        get() = prefs.getBoolean("dynamic_color", false)
        set(value) = prefs.edit { putBoolean("dynamic_color", value) }

    override var sampleScenario: String?
        get() = prefs.getString("sample_scenario", null)
        set(value) = prefs.edit { putString("sample_scenario", value) }

    override var timelineDetail: TimelineDetail
        get() = TimelineDetail.fromRaw(prefs.getString("timeline_detail", null)) ?: TimelineDetail.Default
        set(value) = prefs.edit { putString("timeline_detail", value.rawValue) }

    override var threadTimelineDetails: List<Pair<String, TimelineDetail>>
        get() = TimelineDetailPrefs.decode(prefs.getString("thread_timeline_details", null))
        set(value) = prefs.edit { putString("thread_timeline_details", TimelineDetailPrefs.encode(value)) }

    override var recentModelIds: List<String>
        get() = prefs.getString("recent_models", null).orEmpty().lines().filter { it.isNotBlank() }
        set(value) = prefs.edit { putString("recent_models", value.joinToString("\n")) }

    override var deviceName: String
        get() = prefs.getString("device_name", null).orEmpty()
        set(value) = prefs.edit { putString("device_name", value) }

    override var dictationLanguage: String
        get() = prefs.getString("dictation_language", null).orEmpty()
        set(value) = prefs.edit { putString("dictation_language", value) }

    override val handoffNotes: Map<String, String>
        get() = SettingsHandoffJournal.decode(prefs.getString("handoff_notes", null))

    // Committed, not applied: a handoff is sent only once its note is on disk.
    override fun saveHandoffNotes(notes: Map<String, String>): Boolean =
        SettingsHandoffJournal.saveOrRestore(prefs.getString("handoff_notes", null), SettingsHandoffJournal.encode(notes)) {
            prefs.edit().putString("handoff_notes", it).commit()
        }
}

/** Which engine fills the app. */
sealed interface EngineMode {
    /** Sample data; nothing leaves the phone. */
    data class Sample(val scenario: FixtureScenario, val linked: FixtureLinkedState = FixtureLinkedState.Live) : EngineMode

    /** The person's own machines. */
    data object Live : EngineMode
}

/** The model screens read, and how it is filled. */
class AppSession(val model: AppModel, val mode: EngineMode, internal val scope: CoroutineScope) {
    val isSample: Boolean get() = mode is EngineMode.Sample
}

/**
 * Owns the current [AppSession]. Switching between sample data and real machines builds a new
 * model; screens follow [session].
 */
class AppSessionHolder(
    private val settings: SettingsStore,
    /** Builds the engine for real machines: the app passes its `LiveEngine`; tests keep [PendingLiveEngine]. */
    private val liveEngine: () -> AppEngine = { PendingLiveEngine() },
    private val scopeFactory: () -> CoroutineScope = { CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate) },
    /** Zero in tests so fixture replies finish at once. */
    private val fixtureDelays: Boolean = true,
    initialMode: EngineMode? = null,
) {
    private val mutableSession = MutableStateFlow(build(initialMode ?: savedMode()))
    val session: StateFlow<AppSession> = mutableSession.asStateFlow()

    val current: AppSession get() = mutableSession.value

    private fun savedMode(): EngineMode =
        settings.sampleScenario?.let { EngineMode.Sample(FixtureScenario.fromRaw(it)) } ?: EngineMode.Live

    private fun build(mode: EngineMode): AppSession {
        val scope = scopeFactory()
        val engine = when (mode) {
            is EngineMode.Sample -> FixtureEngine(mode.scenario, aideEnabled = true, scope = scope, linkedState = mode.linked).also {
                if (!fixtureDelays) {
                    it.latencyMs = 0
                    it.streamDelayMs = 0
                }
            }
            EngineMode.Live -> liveEngine()
        }
        val model = AppModel(engine)
        model.setAppearance(settings.appearance)
        return AppSession(model, mode, scope)
    }

    /** Whether the app is in the foreground; the engine in use follows it. */
    private var foreground = false

    /** Foreground (true) or background (false): passed to the engine in use, and to the next one after [switchTo]. */
    fun setActive(active: Boolean) {
        foreground = active
        current.model.engine.setActive(active)
    }

    /** Switches engines. [persist] is false for a one-off launch (e.g. a screenshot run). */
    fun switchTo(mode: EngineMode, persist: Boolean = true) {
        if (persist) settings.sampleScenario = (mode as? EngineMode.Sample)?.scenario?.rawValue
        if (mode == current.mode) return
        val old = current
        // The old engine lets go of its connections first; the live engine is reused later.
        old.model.engine.setActive(false)
        old.scope.cancel()
        val next = build(mode)
        mutableSession.value = next
        if (foreground) next.model.engine.setActive(true)
    }
}
