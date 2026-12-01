package com.specwithcode.android.ui.newthread

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.specwithcode.android.app.InMemorySettingsStore
import com.specwithcode.android.app.RecentModels
import com.specwithcode.android.ui.chat.readable
import com.specwithcode.sync.ModelTraits
import com.specwithcode.wire.ModelOption
import com.specwithcode.sync.AppModel
import com.specwithcode.sync.AppState
import com.specwithcode.sync.ModelChoice
import com.specwithcode.sync.NewThreadRequest
import com.specwithcode.sync.ProjectRef
import com.specwithcode.sync.ProjectSummary
import com.specwithcode.sync.RuntimeModeChoice
import com.specwithcode.sync.ThreadRef
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

data class NewThreadUi(
    val projects: List<ProjectSummary> = emptyList(),
    val project: ProjectSummary? = null,
    val models: List<ModelChoice> = emptyList(),
    /** Null is the machine's default model. */
    val model: ModelChoice? = null,
    /** Options chosen for [model], sent with the first message. */
    val options: List<ModelOption> = emptyList(),
    val runtimeMode: RuntimeModeChoice = RuntimeModeChoice.ApprovalRequired,
    val text: String = "",
    val starting: Boolean = false,
    val error: String? = null,
    /** Set once the thread exists; the screen opens it. */
    val created: ThreadRef? = null,
    /** Models picked on this phone, newest first. */
    val recentModelIds: List<String> = emptyList(),
) {
    /** The picked model's options with the ones chosen here; null when it takes none. */
    val traits: ModelTraits?
        get() = model?.let { choice -> choice.traits(ModelTraits.merging(choice.selection, options)) }

    val canStart: Boolean get() = project != null && project.machineOnline && text.isNotBlank() && !starting

    /** Why Start is off, when it is not just an empty message. */
    val blockedReason: String?
        get() = when {
            projects.isEmpty() -> "No projects yet. Create one in SpecWithCode on your computer."
            project != null && !project.machineOnline -> "${project.machineLabel} is offline. Pick a project on a connected computer."
            else -> null
        }
}

/**
 * Unsent first messages of new threads, by the project the screen was opened for, kept while the
 * app runs. The screen itself can be replaced at any time (a sidebar tap, Back); its words stay,
 * and an open screen follows them, so words a failed start puts back show up there.
 */
class NewThreadDrafts {
    /**
     * A project's unsent words, and why the last start failed if it did. [restored] words came
     * back from a failed start and were not edited since.
     */
    data class Draft(val text: String = "", val error: String? = null, val restored: Boolean = false, val sent: Long = 0)

    /** One start: which [clear] it was sent under and its place among all starts, oldest first. */
    data class Sent(val generation: Int, val order: Long)

    private val drafts = MutableStateFlow<Map<String, Draft>>(emptyMap())

    /** Bumped by [clear]; a start sent before a clear never puts words back after it. */
    @Volatile var generation = 0
        private set

    private var order = 0L

    /** Takes a project's words for a start; a failure gives them back through [restore]. */
    @Synchronized
    fun send(project: ProjectRef?): Sent {
        order += 1
        set(project, "")
        return Sent(generation, order)
    }

    private fun key(project: ProjectRef?) = project?.let { "${it.environmentId}\n${it.projectId}" } ?: ""

    fun draft(project: ProjectRef?): Draft = drafts.value[key(project)] ?: Draft()

    fun flow(project: ProjectRef?): Flow<Draft> = drafts.map { it[key(project)] ?: Draft() }.distinctUntilChanged()

    fun text(project: ProjectRef?): String = draft(project).text

    /** Forgets every draft, e.g. when the app switches between live and sample data or signs out. */
    @Synchronized
    fun clear() {
        generation += 1
        drafts.value = emptyMap()
    }

    /** New words; they replace any earlier failure. */
    fun set(project: ProjectRef?, text: String) = drafts.update {
        if (text.isEmpty()) it - key(project) else it + (key(project) to Draft(text))
    }

    /**
     * Puts back words whose start failed or never ran, with why, unless the person typed newer
     * words or the drafts were cleared since the start was [sent].
     * Words another failed start put back give way only to a start sent after it, whatever order
     * the failures arrive in: the later message is the newer one.
     */
    @Synchronized
    fun restore(project: ProjectRef?, text: String, error: String?, sent: Sent) {
        if (generation != sent.generation) return
        drafts.update {
            val current = it[key(project)]
            val replaces = current == null || current.text.isEmpty() || (current.restored && current.sent < sent.order)
            if (replaces) it + (key(project) to Draft(text, error, restored = true, sent = sent.order)) else it
        }
    }
}

/** Starts a thread: pick a project, a model and how much it may do on its own, then the first message. */
class NewThreadViewModel(
    private val model: AppModel,
    private val initialProject: ProjectRef? = null,
    private val recentModels: RecentModels = RecentModels(InMemorySettingsStore()),
    private val drafts: NewThreadDrafts = NewThreadDrafts(),
    /**
     * Where a start runs. The app passes a scope that outlives this screen, so leaving it while a
     * start waits for a connection never cancels the start; null uses this screen's own scope.
     */
    private val startScope: CoroutineScope? = null,
) : ViewModel() {
    private data class Local(
        val project: ProjectRef?,
        val model: ModelChoice? = null,
        val options: List<ModelOption> = emptyList(),
        val runtimeMode: RuntimeModeChoice = RuntimeModeChoice.ApprovalRequired,
        val text: String = "",
        val starting: Boolean = false,
        val error: String? = null,
        val created: ThreadRef? = null,
    )

    private val local = MutableStateFlow(Local(initialProject))

    // The words live in [drafts], so a failed start's words reach whichever screen is open.
    val ui: StateFlow<NewThreadUi> = combine(model.state, local, recentModels.ids, drafts.flow(initialProject)) { state, l, recent, draft ->
        build(state, l, recent, draft)
    }.stateIn(viewModelScope, SharingStarted.Eagerly, build(model.value, local.value, recentModels.ids.value, drafts.draft(initialProject)))

    private fun build(state: AppState, local: Local, recent: List<String>, draft: NewThreadDrafts.Draft): NewThreadUi {
        val l = local.copy(text = draft.text, error = local.error ?: draft.error)
        val projects = state.projects.filter { !it.archived && !it.isAutomated }
        val project = l.project?.let { ref -> projects.firstOrNull { it.contains(ref) } }
            ?: projects.firstOrNull { it.machineOnline }
            ?: projects.firstOrNull()
        val models = project?.let { state.modelChoices[it.ref.environmentId] }.orEmpty()
        val chosen = l.model?.let { picked -> models.firstOrNull { it.id == picked.id } }
        return NewThreadUi(
            projects = projects,
            project = project,
            models = models,
            // By id: a catalog refresh may change a model's options without changing the model,
            // so only values it still offers are kept.
            model = chosen,
            options = chosen?.let { choice -> l.options.filter { ModelTraits.fits(it, choice.descriptors) } }.orEmpty(),
            recentModelIds = recent,
            runtimeMode = l.runtimeMode,
            text = l.text,
            starting = l.starting,
            error = l.error,
            created = l.created,
        )
    }

    fun selectProject(ref: ProjectRef) = local.update { it.copy(project = ref, model = null, options = emptyList(), error = null) }

    /** Picks the model, or null for the machine's default. Options belong to a model, so they reset. */
    fun selectModel(choice: ModelChoice?) {
        choice?.let { recentModels.remember(it.id) }
        local.update { if (it.model?.id == choice?.id) it.copy(model = choice) else it.copy(model = choice, options = emptyList()) }
    }

    /** Sets one of the picked model's options; its default value leaves nothing to send. */
    fun setOption(id: String, value: ModelOption.Value) = local.update { l ->
        val choice = l.model?.let { picked -> build(model.value, l, emptyList(), drafts.draft(initialProject)).models.firstOrNull { it.id == picked.id } } ?: return@update l
        val chosen = l.options.filter { it.id != id }.toMutableList()
        val default = choice.traits(choice.selection)?.controls?.firstOrNull { it.id == id }?.let { control ->
            when (val kind = control.kind) {
                is ModelTraits.Control.Kind.Select -> kind.current?.let { ModelOption.Value.Text(it) }
                is ModelTraits.Control.Kind.Toggle -> kind.current?.let { ModelOption.Value.Flag(it) }
            }
        }
        if (value != default) chosen += ModelOption(id, value)
        l.copy(options = chosen)
    }

    fun selectRuntimeMode(mode: RuntimeModeChoice) = local.update { it.copy(runtimeMode = mode) }
    fun setText(text: String) {
        local.update { it.copy(error = null) }
        drafts.set(initialProject, text)
    }

    fun start() {
        val current = build(model.value, local.value, recentModels.ids.value, drafts.draft(initialProject))
        val project = current.project ?: return
        if (!current.canStart) return
        local.update { it.copy(starting = true, error = null) }
        // Sent words leave the drafts now: a screen opened while the start is pending must not
        // offer them again. A failure puts them back if nothing newer was typed.
        val sent = drafts.send(initialProject)
        (startScope ?: viewModelScope).launch {
            try {
                val ref = model.engine.startThread(NewThreadRequest(project.ref, current.text.trim(), current.model, current.runtimeMode, current.options))
                local.update { it.copy(starting = false, created = ref) }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                drafts.restore(initialProject, current.text, error.readable(), sent)
                local.update { it.copy(starting = false, error = error.readable()) }
            }
        }.invokeOnCompletion { cause ->
            // Cancelled before it was sent, even before it ran: the words go back unless newer ones were typed.
            if (cause is CancellationException) drafts.restore(initialProject, current.text, null, sent)
        }
    }
}
