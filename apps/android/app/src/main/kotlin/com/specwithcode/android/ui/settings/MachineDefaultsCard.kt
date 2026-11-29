package com.specwithcode.android.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.chat.readable
import com.specwithcode.android.ui.components.DetailRow
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.RowDivider
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.MachineSettings
import com.specwithcode.sync.MachineSummary
import com.specwithcode.sync.RuntimeModeChoice
import com.specwithcode.sync.TeamRulesInfo
import kotlinx.coroutines.launch

/** The rules behind the Defaults card, kept pure for tests. */
object MachineDefaults {
    /** The machine the card shows: the one picked, else the first online one, else the first. */
    fun machineId(picked: String?, machines: List<MachineSummary>): String? =
        picked?.takeIf { id -> machines.any { it.id == id } } ?: machines.firstOrNull { it.status.isOnline }?.id ?: machines.firstOrNull()?.id

    /** What new threads really start with: a default above the team's limit is lowered to it. */
    fun shownMode(settings: MachineSettings, rules: TeamRulesInfo?): RuntimeModeChoice {
        val mode = settings.defaultRuntimeMode ?: RuntimeModeChoice.ApprovalRequired
        return rules?.clamped(mode) ?: mode
    }

    /** The modes the picker offers. */
    fun modes(rules: TeamRulesInfo?): List<RuntimeModeChoice> = rules?.allowedModes ?: RuntimeModeChoice.entries

    /** Who locks the picker, when the rules narrow it. */
    fun lock(rules: TeamRulesInfo?): String? = rules?.takeIf { it.limitsModes }?.setByLabel
}

/** The default approval mode for new threads on one machine, read with `server.getSettings` and saved to that machine. */
@Composable
fun MachineDefaultsCard(machines: List<MachineSummary>, engine: AppEngine, modifier: Modifier = Modifier) {
    if (machines.isEmpty()) return
    val scope = rememberCoroutineScope()
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val machineId = MachineDefaults.machineId(picked, machines)
    val machine = machines.firstOrNull { it.id == machineId }
    val rules = machine?.teamRules
    var settings by remember(machineId) { mutableStateOf<MachineSettings?>(null) }
    var loading by remember(machineId) { mutableStateOf(true) }
    var error by remember(machineId) { mutableStateOf<String?>(null) }
    val online = machine?.status?.isOnline == true
    LaunchedEffect(machineId, online) {
        val id = machineId ?: return@LaunchedEffect
        loading = true
        error = null
        try {
            settings = engine.loadMachineSettings(id)
        } catch (e: Exception) {
            settings = null
            error = e.readable()
        }
        loading = false
    }
    Column(modifier.testTag("settings.defaults"), verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
        GroupedCard(title = "Defaults") {
            if (machines.size > 1) {
                var open by remember { mutableStateOf(false) }
                DetailRow("Machine", trailing = {
                    Box {
                        TextButton(onClick = { open = true }, modifier = Modifier.testTag("settings.defaults.machine")) { Text(machine?.displayName ?: "Choose") }
                        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                            machines.forEach { option ->
                                DropdownMenuItem(text = { Text(option.displayName) }, onClick = { open = false; picked = option.id })
                            }
                        }
                    }
                })
                RowDivider()
            }
            DetailRow("New threads", subtitle = MachineDefaults.lock(rules), trailing = {
                val current = settings
                when {
                    loading -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    current != null -> {
                        var open by remember { mutableStateOf(false) }
                        Box {
                            TextButton(onClick = { open = true }, modifier = Modifier.testTag("settings.defaults.mode")) {
                                Text(MachineDefaults.shownMode(current, rules).label)
                            }
                            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                                MachineDefaults.modes(rules).forEach { mode ->
                                    DropdownMenuItem(
                                        text = { Text(mode.label) },
                                        modifier = Modifier.testTag("settings.defaults.mode.${mode.rawValue}"),
                                        onClick = {
                                            open = false
                                            val id = machineId ?: return@DropdownMenuItem
                                            val updated = current.copy(defaultRuntimeMode = mode)
                                            settings = updated
                                            scope.launch {
                                                try {
                                                    // Only the approval mode: a null model leaves the machine's default model as it is now.
                                                    engine.saveMachineSettings(MachineSettings(defaultRuntimeMode = mode, defaultModel = null), id)
                                                    error = null
                                                } catch (e: Exception) {
                                                    settings = current
                                                    error = e.readable()
                                                }
                                            }
                                        },
                                    )
                                }
                            }
                        }
                    }
                    else -> Text("Unavailable", style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
                }
            })
        }
        Text(
            error ?: "Used when a thread starts on ${machine?.displayName ?: "this machine"}. Changes go to that machine.",
            style = MaterialTheme.typography.bodySmall,
            color = if (error != null) Weave.colors.fail else Weave.colors.muted,
            modifier = Modifier.padding(horizontal = WeaveSpacing.s4).testTag("settings.defaults.footer"),
        )
    }
}
