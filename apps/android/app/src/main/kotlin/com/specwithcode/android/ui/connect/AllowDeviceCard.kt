package com.specwithcode.android.ui.connect

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.components.Banner
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AllowDeviceCode
import com.specwithcode.sync.AllowDeviceListing
import com.specwithcode.sync.AllowDeviceOutcome
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.MachineSummary
import com.specwithcode.sync.WaitingDevice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * "Allow a device" for one machine: what the card shows and what it does. The typed code stays
 * here; it is never logged or stored, and it is cleared when the card goes away.
 */
class AllowDeviceController(private val engine: AppEngine, private val machineId: String, private val scope: CoroutineScope) {
    data class State(
        /** Null until the machine says this phone may approve; the card shows nothing then. */
        val waiting: List<WaitingDevice>? = null,
        val code: String = "",
        val sending: Boolean = false,
        val outcome: AllowDeviceOutcome? = null,
        /** The last refresh got no answer, though the machine's socket may still be up. */
        val unreachable: Boolean = false,
    ) {
        val canSubmit: Boolean get() = !sending && !waiting.isNullOrEmpty() && code.length == AllowDeviceCode.LENGTH
    }

    private val mutable = MutableStateFlow(State())
    val state: StateFlow<State> = mutable.asStateFlow()

    fun type(text: String) {
        val clean = AllowDeviceCode.normalized(text)
        mutable.update { if (clean != it.code && clean.isNotEmpty()) it.copy(code = clean, outcome = null) else it.copy(code = clean) }
    }

    /** False when this phone itself waits on the machine: asking again would renew that wait. */
    suspend fun refresh(): Boolean {
        val listing = engine.allowDeviceListing(machineId)
        mutable.update { it.copy(unreachable = listing == AllowDeviceListing.Unreachable) }
        return when (listing) {
            AllowDeviceListing.Unavailable -> {
                hide()
                true
            }
            AllowDeviceListing.WaitingHere -> {
                hide()
                false
            }
            AllowDeviceListing.Unreachable -> true
            is AllowDeviceListing.Ready -> {
                mutable.update { it.copy(waiting = listing.devices) }
                true
            }
        }
    }

    /** Refreshes every [intervalMillis] while the machine is online and the card is on screen. */
    suspend fun watch(intervalMillis: Long = REFRESH_MILLIS) {
        while (refresh()) delay(intervalMillis)
    }

    fun submit(online: Boolean) {
        val current = mutable.value
        if (!online || !current.canSubmit) return
        val typed = current.code
        mutable.update { it.copy(sending = true) }
        scope.launch {
            val result = engine.allowDevice(typed, machineId)
            mutable.update {
                it.copy(sending = false, outcome = result, code = if (result.isSuccess) "" else it.code)
            }
            if (result == AllowDeviceOutcome.NoLongerAllowed) hide() else refresh()
        }
    }

    fun hide() = mutable.update { State(unreachable = it.unreachable) }

    /** Forgets what was typed, e.g. when the card leaves the screen. */
    fun clear() = mutable.update { it.copy(code = "", outcome = null) }

    companion object {
        const val REFRESH_MILLIS = 5_000L
    }
}

/**
 * "Allow a device": on a machine that already approved this phone, lets the person type the
 * code another device shows. Shows nothing while this phone may not approve there, and nothing
 * on a machine still waiting to approve this phone.
 */
@Composable
fun AllowDeviceCard(machine: MachineSummary, engine: AppEngine) {
    val scope = rememberCoroutineScope()
    val controller = remember(machine.id, engine) { AllowDeviceController(engine, machine.id, scope) }
    val state by controller.state.collectAsState()
    val online = machine.status.isOnline
    LaunchedEffect(controller, online, machine.deviceApprovalCode) {
        if (online && machine.deviceApprovalCode == null) controller.watch()
    }
    DisposableEffect(controller) { onDispose { controller.clear() } }
    val waiting = state.waiting
    if (machine.deviceApprovalCode != null || waiting == null) return
    Column(
        verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s3),
        modifier = Modifier.padding(top = WeaveSpacing.s3).testTag("allowDevice.${machine.id}"),
    ) {
        GroupedCard(title = "Allow a device") {
            if (waiting.isEmpty()) {
                DeviceRow("No device is waiting", "When a device asks, type the code it shows.")
            }
            waiting.forEachIndexed { index, device ->
                if (index > 0) HorizontalDivider(color = Weave.colors.line, modifier = Modifier.padding(start = WeaveSpacing.s4))
                DeviceRow(device.label, device.shortId?.let { "ID $it" }, Modifier.testTag("allowDevice.waiting"))
            }
        }
        // The result sits above the box and Allow beside it, so the keyboard covers neither.
        val outcome = state.outcome
        when {
            !online -> Banner("Reconnect to ${machine.displayName} to allow a device.", Tone.Neutral)
            outcome != null -> Banner(
                outcome.message(machine.displayName),
                if (outcome.isSuccess) Tone.Pass else Tone.Warn,
                Modifier.testTag("allowDevice.result"),
            )
            state.unreachable -> Banner(AllowDeviceOutcome.Unreachable.message(machine.displayName), Tone.Warn, Modifier.testTag("allowDevice.result"))
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
            OutlinedTextField(
                value = state.code,
                onValueChange = controller::type,
                label = { Text("Code shown on the other device") },
                placeholder = { Text("6-character code") },
                singleLine = true,
                enabled = online && !state.sending,
                // Capitals only, and no autofill or suggestions: the code comes from another device's screen.
                keyboardOptions = KeyboardOptions(
                    capitalization = KeyboardCapitalization.Characters,
                    autoCorrectEnabled = false,
                    keyboardType = KeyboardType.Ascii,
                    imeAction = ImeAction.Done,
                ),
                keyboardActions = KeyboardActions(onDone = { controller.submit(online) }),
                modifier = Modifier.weight(1f).testTag("allowDevice.code"),
            )
            Button(
                onClick = { controller.submit(online) },
                enabled = online && state.canSubmit,
                modifier = Modifier.heightIn(min = WeaveSize.minTap).testTag("allowDevice.allow"),
            ) {
                if (state.sending) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text("Allow")
            }
        }
    }
}

@Composable
private fun DeviceRow(title: String, subtitle: String?, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s2)) {
        Text(title, style = MaterialTheme.typography.bodyLarge)
        subtitle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted) }
    }
}
