package com.specwithcode.sync

import com.specwithcode.transport.RpcSocket
import com.specwithcode.wire.DeviceServiceState
import com.specwithcode.wire.RpcMethod
import com.specwithcode.wire.ServerError
import com.specwithcode.wire.WireJson
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.util.logging.Level

/**
 * Follows `subscribeDeviceState` on [socket]. It only reads state, so it never starts helpers or
 * installs tools on the machine. An authorization failure is final for the socket; other
 * failures subscribe again with backoff. Port of the iPhone's `LiveEngine+Devices.swift`.
 */
internal suspend fun LiveEngine.followDevices(entry: LiveEngine.MachineEntry, socket: RpcSocket) {
    var failures = 0
    // Whether this socket has delivered a value; until it has, an older socket's devices are stale.
    var received = false
    while (entry.connection.socket.value === socket) {
        try {
            socket.stream(RpcMethod.SubscribeDeviceState.tag).collect { values ->
                failures = 0
                received = true
                for (value in values) {
                    val state = runCatching { WireJson.decodeFromJsonElement(DeviceServiceState.serializer(), value) }.getOrNull() ?: continue
                    devicesChanged(entry, socket, MachineDevices.of(entry.environmentId, state))
                }
            }
            // The server never ends this stream; one that does has nothing to follow.
            return
        } catch (e: CancellationException) {
            throw e
        } catch (e: ServerError) {
            if (e.kind is ServerError.Kind.Authorization) {
                devicesChanged(entry, socket, MachineDevices(DeviceSupport.Unavailable(MachineDevices.NOT_ALLOWED_MESSAGE)))
                return
            }
            syncLog.log(Level.INFO, "Device subscription failed on ${entry.label}: ${e.message}")
            // A server without the method fails every time; say so until a value arrives on this socket.
            if (!received) {
                devicesChanged(entry, socket, MachineDevices(DeviceSupport.Unavailable(MachineDevices.UNSUPPORTED_MESSAGE)))
            }
        } catch (e: Exception) {
            // The socket closed: the next socket starts its own subscription.
            return
        }
        if (socket.isClosed) return
        delay(configuration.retry.delayMillis(failures++, configuration.random()))
    }
}

/** Keeps a new device list only for the machine's socket in use, and republishes when it changed. */
internal fun LiveEngine.devicesChanged(entry: LiveEngine.MachineEntry, socket: RpcSocket, devices: MachineDevices) {
    if (machines[entry.environmentId] !== entry || entry.connection.socket.value !== socket || entry.devices == devices) return
    entry.devices = devices
    publish()
}

/** A ticket and hub address for the device viewer on [machineId]'s route in use. */
internal suspend fun LiveEngine.deviceHubAccessOn(machineId: String, hostId: String): DeviceHubAccess {
    val (entry, hubPath) = withContext(engineDispatcher) {
        val entry = machines[machineId] ?: throw SyncError.UnknownMachine
        if (!entry.online) throw SyncError.MachineOffline(entry.label)
        entry.devices?.support?.message?.let { throw SyncError.SendBlocked(it) }
        entry to (entry.devices?.hubPath ?: MachineDevices.DEFAULT_HUB_PATH)
    }
    val (origin, ticket) = entry.connection.deviceHubTicket()
    return DeviceHubAccess.of(origin, hubPath, ticket, hostId)
        ?: throw SyncError.SendBlocked("This computer's address can't reach its devices.")
}
