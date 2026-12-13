package com.specwithcode.sync

import com.specwithcode.transport.ConnectDeviceApproval
import com.specwithcode.transport.DeviceShortId
import com.specwithcode.transport.MachineConnection
import com.specwithcode.transport.TransportException
import com.specwithcode.transport.approveConnectDevice
import com.specwithcode.transport.connectDevicesList
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Instant
import kotlin.coroutines.cancellation.CancellationException

// "Allow a device" on a machine that trusts this phone, and this phone's own wait on machines
// that don't yet. Port of the iPhone's `LiveEngine+AllowDevice.swift` and `noteApproval`.

/** Devices waiting for [machineId]'s approval, when this phone may approve there. */
suspend fun LiveEngine.allowDeviceListingOn(machineId: String): AllowDeviceListing {
    val entry = withContext(engineDispatcher) { machines[machineId] } ?: return AllowDeviceListing.Unavailable
    if (entry.approvalCode != null) return AllowDeviceListing.Unavailable
    if (!entry.online) return AllowDeviceListing.Unreachable
    return try {
        val list = entry.connection.withDeviceApprovalCredential({ it.canApprove }) { credential, base ->
            http.connectDevicesList(credential, base)
        }
        if (!list.canApprove) {
            AllowDeviceListing.Unavailable
        } else {
            AllowDeviceListing.Ready(list.pending.map { WaitingDevice(it.id, it.label, it.shortId, it.expiresAt) })
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        AllowDeviceListing.after(e)
    }
}

/** Approves the device showing [code]. The code goes only in the request body. */
suspend fun LiveEngine.allowDeviceOn(code: String, machineId: String, now: () -> Instant = Instant::now): AllowDeviceOutcome {
    val entry = withContext(engineDispatcher) { machines[machineId] } ?: return AllowDeviceOutcome.Unreachable
    if (entry.approvalCode != null || !entry.online) return AllowDeviceOutcome.Unreachable
    return try {
        val approval = entry.connection.withDeviceApprovalCredential(idempotent = false) { credential, base ->
            http.approveConnectDevice(code, credential, base)
        }
        if (approval.status != ConnectDeviceApproval.Status.NotFound) {
            AllowDeviceOutcome.from(approval, null, now())
        } else {
            val waiting = (allowDeviceListingOn(machineId) as? AllowDeviceListing.Ready)?.devices
            AllowDeviceOutcome.from(approval, waiting, now())
        }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        AllowDeviceOutcome.after(e)
    }
}

/**
 * Remembers or forgets this phone's approval code from a new connection status. A network
 * blip keeps it, so the row and the code stay up while the owner types it.
 */
internal fun noteApproval(current: String?, status: MachineConnection.Status): String? {
    val state = status.state
    if (state == MachineConnection.State.CONNECTED || state == MachineConnection.State.NEEDS_REPAIR ||
        state == MachineConnection.State.UNSUPPORTED
    ) {
        return null
    }
    return when (val error = status.lastError) {
        is TransportException.AwaitingApproval -> error.code
        null, is TransportException.Unreachable, is TransportException.TimedOut, is TransportException.Closed,
        is TransportException.UpgradeFailed,
        -> current
        is TransportException.Http -> if (error.status >= 500) current else null
        // The relay or the tunnel failed on the way, as with a broken tunnel.
        is TransportException.Connect -> if (!error.error.isPermanent) current else null
        else -> null
    }
}

/** This phone's short ID, which a waiting machine shows next to its code. Null without Connect. */
internal suspend fun LiveEngine.loadThisPhoneShortId(): String? {
    val runtime = connect ?: return null
    return withContext(Dispatchers.IO) {
        runCatching { DeviceShortId.make(runtime.relay.thumbprint()) }.getOrNull()
    }
}

