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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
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

/** Starts a thread: pick a project, a model and how much it may do on its own, then the first message. */
class NewThreadViewModel(
    private val model: AppModel,
    initialProject: ProjectRef? = null,
    private val recentModels: RecentModels = RecentModels(InMemorySettingsStore()),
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

    val ui: StateFlow<NewThreadUi> = combine(model.state, local, recentModels.ids, ::build)
        .stateIn(viewModelScope, SharingStarted.Eagerly, build(model.value, local.value, recentModels.ids.value))

    private fun build(state: AppState, l: Local, recent: List<String>): NewThreadUi {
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
        val choice = l.model?.let { picked -> build(model.value, l, emptyList()).models.firstOrNull { it.id == picked.id } } ?: return@update l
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
    fun setText(text: String) = local.update { it.copy(text = text, error = null) }

    fun start() {
        val current = build(model.value, local.value, recentModels.ids.value)
        val project = current.project ?: return
        if (!current.canStart) return
        local.update { it.copy(starting = true, error = null) }
        viewModelScope.launch {
            try {
                val ref = model.engine.startThread(NewThreadRequest(project.ref, current.text.trim(), current.model, current.runtimeMode, current.options))
                local.update { it.copy(starting = false, created = ref) }
            } catch (error: Exception) {
                local.update { it.copy(starting = false, error = error.readable()) }
            }
        }
    }
}
