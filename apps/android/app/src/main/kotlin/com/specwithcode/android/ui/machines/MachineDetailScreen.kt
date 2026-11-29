package com.specwithcode.android.ui.machines

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import com.specwithcode.android.ui.chat.readable
import com.specwithcode.android.ui.components.Banner
import com.specwithcode.android.ui.components.DetailRow
import com.specwithcode.android.ui.components.EmptyState
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.RowDivider
import com.specwithcode.android.ui.components.StatusDot
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.components.tone
import com.specwithcode.android.ui.settings.TeamRulesCard
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.MachineStatus
import com.specwithcode.sync.MachineSummary
import kotlinx.coroutines.launch

/** Below this many days the pairing gets a warning. */
internal const val EXPIRY_WARNING_DAYS = 5

/** "today", "in 1 day", "in 5 days", or "Unknown". */
internal fun expiryText(days: Int?): String = when {
    days == null -> "Unknown"
    days < 1 -> "today"
    days == 1 -> "in 1 day"
    else -> "in $days days"
}

/** The notice a machine shows above its details, as the iPhone shows it; null when all is well. */
internal data class MachineNotice(val title: String?, val message: String, val tone: Tone, val pairAgain: Boolean = false)

internal fun MachineSummary.notice(): MachineNotice? = when {
    isDisconnected -> MachineNotice("Paused on this phone", "This phone keeps its pairing and drafts. Reconnect to use $displayName again.", Tone.Neutral)
    needsSignIn -> MachineNotice("Sign in again", "You signed out, so this phone can't reach $displayName. Sign in again in Settings.", Tone.Fail)
    status == MachineStatus.NeedsRepair && !hasDirectPairing && viaConnect -> MachineNotice(
        "Can't reach $displayName",
        "SpecWithCode Connect couldn't open a connection to $displayName. Make sure Connect is on in its Settings > Machines.",
        Tone.Fail,
    )
    status == MachineStatus.NeedsRepair -> MachineNotice(
        "Pair again",
        reapprovalNotice ?: "The pairing for $label has expired. Pair again to keep using it from this phone.",
        Tone.Fail,
        pairAgain = true,
    )
    status == MachineStatus.Unsupported -> MachineNotice("Update needed", "Update SpecWithCode on $label to use it from this phone.", Tone.Warn)
    teamRulesRefusal != null -> MachineNotice("Turned off by team rules", teamRulesRefusal!!, Tone.Warn)
    status == MachineStatus.Offline -> MachineNotice(
        "$displayName is offline",
        lastErrorMessage ?: "Its threads stay listed with their last known state. Open SpecWithCode on it, or check that it is awake and online.",
        Tone.Neutral,
    )
    hasDirectPairing && tokenDaysLeft != null && tokenDaysLeft!! < EXPIRY_WARNING_DAYS -> MachineNotice(
        "Pair again soon",
        "The pairing for $label expires ${expiryText(tokenDaysLeft)}. Pair again to keep using it from this phone.",
        Tone.Warn,
        pairAgain = true,
    )
    isStale -> MachineNotice(null, "Catching up with $label. Its projects and threads may be a little behind for a moment.", Tone.Neutral)
    else -> null
}

/** One machine: status, address, versions, pairing expiry, team rules and actions. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MachineDetailScreen(
    machine: MachineSummary?,
    engine: AppEngine,
    signedIn: Boolean,
    onBack: () -> Unit,
    onPair: (String) -> Unit,
    onMachines: () -> Unit,
    onAccount: () -> Unit,
    /** Shown after the actions, e.g. "Allow a device". */
    extra: @Composable (MachineSummary) -> Unit = {},
) {
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }
    var changing by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    Scaffold(
        containerColor = Weave.colors.canvas,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Weave.colors.canvas),
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                title = { Text(machine?.displayName ?: "Machine") },
            )
        },
    ) { padding ->
        if (machine == null) {
            EmptyState("Machine removed", "This phone is no longer paired with it.", Modifier.padding(padding))
            return@Scaffold
        }
        fun setEnabled(enabled: Boolean) {
            changing = true
            scope.launch {
                try {
                    engine.setConnectionEnabled(enabled, machine.id)
                } catch (e: Exception) {
                    error = e.readable()
                } finally {
                    changing = false
                }
            }
        }
        Column(
            Modifier.fillMaxSize().padding(padding).verticalScroll(rememberScrollState()).padding(WeaveSpacing.gutter).testTag("machine.detail"),
            verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s6),
        ) {
            Hero(machine)
            error?.let { Banner(it, Tone.Fail, actionLabel = "Dismiss", onAction = { error = null }) }
            machine.notice()?.let { notice ->
                Banner(
                    notice.message, notice.tone, Modifier.testTag("machine.notice"), title = notice.title,
                    actionLabel = if (notice.pairAgain) "Pair again" else null,
                    onAction = if (notice.pairAgain) ({ onPair(machine.id) }) else null,
                )
            }
            GroupedCard {
                if (signedIn) {
                    DetailRow("SpecWithCode Connect", icon = Icons.Filled.Person, showsChevron = true, tag = "machine.connect", onClick = onAccount)
                    RowDivider()
                }
                if (machine.isDisconnected) {
                    DetailRow("Reconnect", icon = Icons.Filled.Refresh, enabled = !changing, tag = "machine.reconnect") { setEnabled(true) }
                } else {
                    DetailRow("Reconnect", icon = Icons.Filled.Refresh, tag = "machine.reconnect") { engine.reconnect(machine.id) }
                    RowDivider()
                    DetailRow(
                        "Disconnect", subtitle = "Pause on this phone. Keep pairing and drafts.", icon = Icons.Filled.Close,
                        enabled = !changing, tag = "machine.disconnect",
                    ) { setEnabled(false) }
                }
                RowDivider()
                DetailRow(
                    if (machine.hasDirectPairing) "Pair again" else "Pair with a link or QR code",
                    subtitle = "Fallback over local Wi-Fi or Tailscale", icon = Icons.Filled.Share, showsChevron = true, tag = "machine.pairAgain",
                ) { onPair(machine.id) }
                RowDivider()
                DetailRow("Choose another machine", showsChevron = true, tag = "machine.choose", onClick = onMachines)
            }
            extra(machine)
            GroupedCard(title = "Details") {
                DetailRow("Status", trailing = {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
                        StatusDot(if (machine.isDisconnected) Tone.Neutral else machine.status.tone())
                        Text(machine.statusText(), style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
                    }
                })
                machine.address?.let { RowDivider(); DetailRow("Address", subtitle = it) }
                machine.platform?.let { RowDivider(); DetailRow("Platform", trailingText = it) }
                machine.serverVersion?.let { RowDivider(); DetailRow("Server version", trailingText = it) }
                if (machine.viaConnect) {
                    RowDivider()
                    DetailRow("Preferred connection", trailingText = "SpecWithCode Connect")
                }
                if (machine.hasDirectPairing) {
                    RowDivider()
                    DetailRow("Pairing expires", trailingText = expiryText(machine.tokenDaysLeft).replaceFirstChar { it.uppercase() })
                }
            }
            TeamRulesCard(machine.teamRules)
            if (!machine.viaConnect) {
                GroupedCard {
                    DetailRow("Remove machine", icon = Icons.Filled.Delete, destructive = true, tag = "machine.remove") { confirmRemove = true }
                }
            }
        }
    }
    if (confirmRemove && machine != null) {
        AlertDialog(
            onDismissRequest = { confirmRemove = false },
            title = { Text("Remove ${machine.displayName}?") },
            text = { Text("This phone forgets the machine and its pairing. SpecWithCode keeps running on it, and you can pair again later.") },
            confirmButton = {
                TextButton(onClick = { confirmRemove = false; engine.removeMachine(machine.id); onBack() }, modifier = Modifier.testTag("machine.remove.confirm")) {
                    Text("Remove machine", color = Weave.colors.fail)
                }
            },
            dismissButton = { TextButton(onClick = { confirmRemove = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun Hero(machine: MachineSummary) {
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s4),
    ) {
        StatusDot(if (machine.isDisconnected) Tone.Neutral else machine.status.tone(), size = WeaveSpacing.s4)
        Column(verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1)) {
            Text(machine.displayName, style = MaterialTheme.typography.headlineSmall, color = Weave.colors.ink)
            if (machine.displayName != machine.label) Text(machine.label, style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
            Text(machine.statusText(), style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
        }
    }
}
