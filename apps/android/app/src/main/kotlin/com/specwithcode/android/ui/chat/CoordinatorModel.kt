package com.specwithcode.android.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.specwithcode.sync.ProjectSettingsDraft

/**
 * A project coordinator's or Persi's model above the composer. Port of the iPhone's coordinator
 * model button: it shows the saved model and, where the phone may operate the machine, opens the
 * picker.
 */
@Composable
internal fun CoordinatorModelChip(name: String, canChoose: Boolean, onChoose: () -> Unit) {
    ModelOptionsChip(
        model = name,
        brand = null,
        traits = null,
        runtimeMode = null,
        canChooseModel = canChoose,
        hasPendingChanges = false,
        hasPendingModel = false,
        onChooseModel = onChoose,
        onOptions = onChoose,
        modifier = Modifier.testTag("chat.coordinatorModel"),
    )
}

/**
 * The coordinator's models, read fresh from the project's settings (the iPhone's
 * `CoordinatorPicker`). A pick saves at once as the project's coordinator model.
 */
@Composable
internal fun CoordinatorModelSheet(viewModel: ChatViewModel, machine: String?, onDismiss: () -> Unit) {
    var settings by remember { mutableStateOf<ProjectSettingsDraft?>(null) }
    LaunchedEffect(viewModel) {
        try {
            settings = viewModel.coordinatorSettings()
        } catch (error: Exception) {
            viewModel.showError(error.readable())
            onDismiss()
            return@LaunchedEffect
        }
        if (settings?.coordinatorChoices.isNullOrEmpty()) {
            viewModel.showError("This machine has no models to switch to.")
            onDismiss()
        }
    }
    val loaded = settings ?: return
    if (loaded.coordinatorChoices.isEmpty()) return
    ModelPickerSheet(
        models = loaded.coordinatorChoices,
        selectedId = loaded.selectedCoordinator?.id,
        recentIds = emptyList(),
        onPick = { choice ->
            viewModel.setCoordinatorModel(loaded, choice)
            onDismiss()
        },
        onDismiss = onDismiss,
        machine = machine,
    )
}
