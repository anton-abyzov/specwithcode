package com.specwithcode.android.ui.project

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.specwithcode.android.ui.components.Banner
import com.specwithcode.android.ui.components.DetailRow
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.RowDivider
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.linked.LinkedProjectMachinesCard
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.AppState
import com.specwithcode.sync.ProjectKind

/** Name, goal, instructions, coordinator model and pause for a project or Persi, saved on its machine. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectSettingsScreen(
    viewModel: ProjectSettingsViewModel,
    state: AppState,
    engine: AppEngine,
    onClose: () -> Unit,
    onArchived: () -> Unit,
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val summary = state.project(viewModel.project)
    val isPersonal = summary?.kind == ProjectKind.Personal
    var confirmArchive by rememberSaveable { mutableStateOf(false) }
    var confirmDiscard by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(ui.done) {
        val done = ui.done ?: return@LaunchedEffect
        if (done.archived) onArchived() else onClose()
    }
    fun close() = if (ui.isDirty) confirmDiscard = true else onClose()
    BackHandler(enabled = ui.isDirty && !ui.saving) { confirmDiscard = true }
    Scaffold(
        containerColor = Weave.colors.canvas,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Weave.colors.canvas),
                navigationIcon = {
                    IconButton(onClick = ::close, enabled = !ui.saving, modifier = Modifier.testTag("projectSettings.close")) {
                        Icon(Icons.Filled.Close, contentDescription = "Close")
                    }
                },
                title = { Text("Settings") },
                actions = {
                    if (ui.saving) {
                        Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) }
                    } else {
                        IconButton(onClick = viewModel::save, enabled = ui.canSave, modifier = Modifier.testTag("projectSettings.save")) {
                            Icon(Icons.Filled.Check, contentDescription = "Save")
                        }
                    }
                },
            )
        },
    ) { padding ->
        val draft = ui.draft
        when (val phase = ui.phase) {
            ProjectSettingsUi.Phase.Loading -> Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.testTag("projectSettings.loading"))
            }
            is ProjectSettingsUi.Phase.Failed -> Column(
                Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(WeaveSpacing.gutter),
                verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s6),
            ) {
                Banner(phase.message, Tone.Fail, Modifier.testTag("projectSettings.failed"), title = "Couldn't load settings", actionLabel = "Try again", onAction = viewModel::load)
                // A linked copy whose machine is away still lists the other machines.
                if (!isPersonal) LinkedProjectMachinesCard(viewModel.project, state, engine)
            }
            ProjectSettingsUi.Phase.Loaded -> if (draft != null) Column(
                Modifier.fillMaxSize().padding(padding).imePadding().verticalScroll(rememberScrollState()).padding(WeaveSpacing.gutter).testTag("projectSettings.form"),
                verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s6),
            ) {
                ui.saveError?.let { Banner(it, Tone.Fail, Modifier.testTag("projectSettings.error"), actionLabel = "Dismiss", onAction = viewModel::dismissError) }
                OutlinedTextField(
                    value = draft.title,
                    onValueChange = { text -> viewModel.edit { it.copy(title = text) } },
                    label = { Text("Name") },
                    placeholder = { Text("Project name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("projectSettings.name"),
                )
                OutlinedTextField(
                    value = draft.goal,
                    onValueChange = { text -> viewModel.edit { it.copy(goal = text) } },
                    label = { Text("Goal") },
                    placeholder = { Text("What should this project achieve?") },
                    minLines = 3,
                    maxLines = 10,
                    modifier = Modifier.fillMaxWidth().testTag("projectSettings.goal"),
                )
                OutlinedTextField(
                    value = draft.instructions,
                    onValueChange = { text -> viewModel.edit { it.copy(instructions = text) } },
                    label = { Text("Instructions (optional)") },
                    placeholder = { Text("Anything the coordinator should always keep in mind") },
                    minLines = 2,
                    maxLines = 10,
                    modifier = Modifier.fillMaxWidth().testTag("projectSettings.instructions"),
                )
                GroupedCard {
                    var picking by remember { mutableStateOf(false) }
                    Box {
                        DetailRow(
                            "Coordinator model",
                            trailingText = draft.selectedCoordinator?.label ?: draft.coordinatorModel ?: "Default",
                            showsChevron = draft.coordinatorChoices.isNotEmpty(),
                            enabled = draft.coordinatorChoices.isNotEmpty(),
                            tag = "projectSettings.model",
                        ) { picking = true }
                        DropdownMenu(expanded = picking, onDismissRequest = { picking = false }) {
                            draft.coordinatorChoices.forEach { choice ->
                                DropdownMenuItem(
                                    text = { Text(choice.label) },
                                    leadingIcon = if (choice == draft.selectedCoordinator) ({ Icon(Icons.Filled.Check, contentDescription = "Chosen") }) else null,
                                    onClick = { picking = false; viewModel.pickCoordinator(choice) },
                                )
                            }
                        }
                    }
                    RowDivider()
                    DetailRow(
                        "Paused",
                        subtitle = "The coordinator starts no new work",
                        tag = "projectSettings.paused",
                        onClick = { viewModel.edit { it.copy(paused = !it.paused) } },
                        trailing = { Switch(checked = draft.paused, onCheckedChange = null) },
                    )
                }
                if (!isPersonal) {
                    LinkedProjectMachinesCard(viewModel.project, state, engine)
                    GroupedCard {
                        DetailRow("Archive", icon = Icons.Filled.Delete, destructive = true, enabled = !ui.saving, tag = "projectSettings.archive") { confirmArchive = true }
                    }
                }
            }
        }
    }
    if (confirmArchive) {
        val title = ui.draft?.title?.ifBlank { null } ?: "this project"
        AlertDialog(
            onDismissRequest = { confirmArchive = false },
            title = { Text("Archive $title?") },
            text = { Text("It leaves the drawer and its coordinator stops. You can restore it in SpecWithCode on ${summary?.machineLabel ?: "your computer"}.") },
            confirmButton = {
                TextButton(onClick = { confirmArchive = false; viewModel.archive() }, modifier = Modifier.testTag("projectSettings.archive.confirm")) {
                    Text("Archive project", color = Weave.colors.fail)
                }
            },
            dismissButton = { TextButton(onClick = { confirmArchive = false }) { Text("Cancel") } },
        )
    }
    if (confirmDiscard) {
        AlertDialog(
            onDismissRequest = { confirmDiscard = false },
            title = { Text("Discard changes?") },
            text = { Text("Your edits to this project's settings haven't been saved.") },
            confirmButton = {
                TextButton(onClick = { confirmDiscard = false; onClose() }, modifier = Modifier.testTag("projectSettings.discard")) {
                    Text("Discard changes", color = Weave.colors.fail)
                }
            },
            dismissButton = { TextButton(onClick = { confirmDiscard = false }) { Text("Keep editing") } },
        )
    }
}
