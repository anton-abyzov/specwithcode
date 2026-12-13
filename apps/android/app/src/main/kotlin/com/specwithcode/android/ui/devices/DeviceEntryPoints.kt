package com.specwithcode.android.ui.devices

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.specwithcode.android.ui.components.DetailRow
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.RowDivider
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppState
import com.specwithcode.sync.DeviceSessionSummary
import com.specwithcode.sync.DeviceSupport
import com.specwithcode.sync.MachineSummary
import com.specwithcode.sync.ThreadRef

/** "iOS 26.0 · M4 · Release checklist": the OS, host and the threads looking at it. */
fun AppState.deviceSubtitle(session: DeviceSessionSummary, machineId: String): String {
    val threads = session.threadIds.mapNotNull { thread(ThreadRef(machineId, it))?.title }
    return (listOf(session.detail).filter { it.isNotEmpty() } + threads).joinToString(" · ")
}

/** Simulators and emulators threads opened on [machine], on its detail screen. */
@Composable
fun MachineDevicesCard(machine: MachineSummary, state: AppState, onOpen: (DeviceSessionSummary) -> Unit) {
    val devices = state.devices[machine.id] ?: return
    if (!machine.status.isOnline) return
    val message = devices.support.message
    if (message != null) {
        GroupedCard(title = "Devices") { DetailRow("Unavailable", subtitle = message, tag = "machine.devicesUnavailable") }
        return
    }
    if (devices.support != DeviceSupport.Available) return
    GroupedCard(title = "Devices", modifier = Modifier.testTag("machine.devices")) {
        if (devices.sessions.isEmpty()) DetailRow("No devices open", icon = Icons.Filled.Phone)
        devices.sessions.forEachIndexed { index, session ->
            if (index > 0 || devices.sessions.isEmpty()) RowDivider()
            DetailRow(
                session.name, subtitle = state.deviceSubtitle(session, machine.id).ifEmpty { null }, icon = Icons.Filled.Phone,
                showsChevron = true, tag = "machine.device",
            ) { onOpen(session) }
        }
    }
    if (devices.sessions.isEmpty()) {
        Text(
            "Agents open simulators and emulators from their threads. They show here while open.",
            style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted,
            modifier = Modifier.padding(horizontal = WeaveSpacing.s4),
        )
    }
}

/** Opens the simulator or emulator a thread has open; a menu when it has several. Nothing when it has none. */
@Composable
fun ThreadDeviceButton(sessions: List<DeviceSessionSummary>, onOpen: (DeviceSessionSummary) -> Unit) {
    if (sessions.isEmpty()) return
    val single = sessions.singleOrNull()
    var menu by remember { mutableStateOf(false) }
    Box {
        IconButton(
            onClick = { if (single != null) onOpen(single) else menu = true },
            modifier = Modifier.testTag("thread.device"),
        ) {
            Icon(Icons.Filled.Phone, contentDescription = if (single != null) "Device, ${single.name}" else "Devices, ${sessions.size}")
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            sessions.forEach { session ->
                DropdownMenuItem(
                    text = { Text(if (session.detail.isEmpty()) session.name else "${session.name} · ${session.detail}") },
                    leadingIcon = { Icon(Icons.Filled.Phone, contentDescription = null) },
                    modifier = Modifier.testTag("thread.device.${session.deviceId}"),
                    onClick = { menu = false; onOpen(session) },
                )
            }
        }
    }
}
