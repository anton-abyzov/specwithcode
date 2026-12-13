package com.specwithcode.android.ui.project

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.specwithcode.android.ui.chat.readable
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.ModelChoice
import com.specwithcode.sync.ProjectRef
import com.specwithcode.sync.ProjectSettingsDraft
import com.specwithcode.sync.SyncError
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What the project settings screen shows. */
data class ProjectSettingsUi(
    val phase: Phase = Phase.Loading,
    val original: ProjectSettingsDraft? = null,
    val draft: ProjectSettingsDraft? = null,
    val saving: Boolean = false,
    val saveError: String? = null,
    /** Set once a save went through; the screen closes. [archived] says the project left the list. */
    val done: Done? = null,
) {
    sealed interface Phase {
        data object Loading : Phase
        data object Loaded : Phase
        data class Failed(val message: String) : Phase
    }

    data class Done(val archived: Boolean)

    val isDirty: Boolean get() = original != null && draft != original
    val canSave: Boolean get() = isDirty && !saving && !draft?.title?.trim().isNullOrEmpty()
}

/** Loads a project's settings from its machine, edits them and saves them with `projects.mutate`. */
class ProjectSettingsViewModel(private val engine: AppEngine, val project: ProjectRef) : ViewModel() {
    private val state = MutableStateFlow(ProjectSettingsUi())
    val ui: StateFlow<ProjectSettingsUi> = state.asStateFlow()

    init {
        load()
    }

    fun load() {
        state.update { it.copy(phase = ProjectSettingsUi.Phase.Loading) }
        viewModelScope.launch {
            try {
                val loaded = engine.loadProjectSettings(project)
                state.update { it.copy(phase = ProjectSettingsUi.Phase.Loaded, original = loaded, draft = loaded) }
            } catch (e: Exception) {
                state.update { it.copy(phase = ProjectSettingsUi.Phase.Failed(e.readable())) }
            }
        }
    }

    fun edit(change: (ProjectSettingsDraft) -> ProjectSettingsDraft) {
        state.update { ui -> ui.draft?.let { ui.copy(draft = change(it)) } ?: ui }
    }

    fun pickCoordinator(choice: ModelChoice) = edit { it.copy(pickedCoordinator = choice.takeIf { pick -> pick != it.savedCoordinator }) }

    fun dismissError() = state.update { it.copy(saveError = null) }

    fun save() {
        val draft = state.value.draft ?: return
        if (!state.value.canSave) return
        submit(draft, archived = false)
    }

    fun archive() {
        val draft = state.value.draft ?: return
        if (state.value.saving) return
        submit(draft.copy(archived = true), archived = true)
    }

    private fun submit(draft: ProjectSettingsDraft, archived: Boolean) {
        state.update { it.copy(saving = true, saveError = null) }
        viewModelScope.launch {
            try {
                engine.saveProjectSettings(draft, project)
                state.update { it.copy(saving = false, done = ProjectSettingsUi.Done(archived)) }
            } catch (e: SyncError.ProjectConflict) {
                // The machine's copy changed: show it, so the next save starts from the latest revision.
                val latest = e.latest
                state.update {
                    if (latest != null) it.copy(saving = false, original = latest, draft = latest, saveError = e.readable())
                    else it.copy(saving = false, saveError = e.readable())
                }
            } catch (e: Exception) {
                state.update { it.copy(saving = false, saveError = e.readable()) }
            }
        }
    }
}
