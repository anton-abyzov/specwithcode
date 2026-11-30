package com.specwithcode.sync

import com.specwithcode.wire.DevicePlatform
import com.specwithcode.wire.DeviceServiceState
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import java.net.URI

/** One simulator or emulator a machine's threads have open, as the device viewer shows it. */
data class DeviceSessionSummary(
    val environmentId: String,
    val hostId: String,
    val deviceId: String,
    val isAndroid: Boolean,
    val name: String,
    /** OS version and host, e.g. "iOS 26.0 · M4". */
    val detail: String = "",
    /** Threads looking at the device, in the order they opened it. */
    val threadIds: List<String> = emptyList(),
) {
    /** `["<hostId>","<deviceId>"]`, the key `threadDevicePreviews.ts` uses. */
    val id: String get() = key(hostId, deviceId)

    companion object {
        fun key(hostId: String, deviceId: String): String = JsonArray(listOf(JsonPrimitive(hostId), JsonPrimitive(deviceId))).toString()

        /** The session with [key], else the first one. */
        fun select(sessions: List<DeviceSessionSummary>, key: String?): DeviceSessionSummary? =
            sessions.firstOrNull { it.id == key } ?: sessions.firstOrNull()
    }
}

/** Whether a machine can show devices at all. */
sealed interface DeviceSupport {
    /** The device state has not arrived yet. */
    data object Loading : DeviceSupport

    data object Available : DeviceSupport

    /** Device support is off, the pairing may not read it, or the machine is too old. */
    data class Unavailable(val reason: String) : DeviceSupport

    /** Why devices cannot be shown, or null. */
    val message: String? get() = (this as? Unavailable)?.reason
}

/** A machine's open devices, from `subscribeDeviceState`. */
data class MachineDevices(
    val support: DeviceSupport,
    val sessions: List<DeviceSessionSummary> = emptyList(),
    /** Origin-relative path of the device hub. */
    val hubPath: String = DEFAULT_HUB_PATH,
) {
    /** The devices a thread has open. */
    fun sessions(threadId: String): List<DeviceSessionSummary> = sessions.filter { threadId in it.threadIds }

    companion object {
        const val DEFAULT_HUB_PATH = "/api/device-hub"
        val loading = MachineDevices(DeviceSupport.Loading)

        const val DISABLED_MESSAGE = "Device support is off on this computer. Turn it on in SpecWithCode on the computer."
        const val NOT_ALLOWED_MESSAGE = "This pairing can't see devices. Pair the phone again to allow it."
        const val UNSUPPORTED_MESSAGE = "This computer's SpecWithCode doesn't share devices yet. Update it on the computer."

        /** The sessions in a `subscribeDeviceState` value, one per device. */
        fun of(environmentId: String, state: DeviceServiceState): MachineDevices {
            val byKey = LinkedHashMap<String, DeviceSessionSummary>()
            for (session in state.sessions) {
                val key = DeviceSessionSummary.key(session.hostId, session.deviceId)
                val known = byKey[key]
                if (known != null) {
                    if (session.threadId !in known.threadIds) byKey[key] = known.copy(threadIds = known.threadIds + session.threadId)
                    continue
                }
                val device = state.devices.firstOrNull { it.hostId == session.hostId && it.id == session.deviceId }
                val host = state.hosts.firstOrNull { it.id == session.hostId }
                val android = session.platform == DevicePlatform.Android
                byKey[key] = DeviceSessionSummary(
                    environmentId = environmentId,
                    hostId = session.hostId,
                    deviceId = session.deviceId,
                    isAndroid = android,
                    name = device?.name ?: if (android) "Android Emulator" else "iOS Simulator",
                    detail = listOfNotNull(device?.version, host?.label).filter { it.isNotEmpty() }.joinToString(" · "),
                    threadIds = listOf(session.threadId),
                )
            }
            val sessions = byKey.values.toList()
            val support = if (sessions.isEmpty() && state.hostStatus == "disabled") DeviceSupport.Unavailable(DISABLED_MESSAGE) else DeviceSupport.Available
            return MachineDevices(support, sessions, state.hubPath)
        }
    }
}

/**
 * What the device viewer's media requests need to reach `/api/device-hub` on a machine. `<img>`,
 * `EventSource` and `WebSocket` cannot set bearer or DPoP headers, so a short-lived WebSocket
 * ticket goes in the query instead (`packages/client-runtime/src/device/hubAccess.ts`).
 */
data class DeviceHubAccess(
    /** Absolute URL ending in the hub path, e.g. `http://mac:8319/api/device-hub`. */
    val httpBase: String,
    /** Same base with the `ws(s)` scheme. */
    val wsBase: String,
    /** `wsTicket`, and `hostId` for the host the device runs on. */
    val query: Map<String, String>,
    /** Always false: the phone has no cookie session. */
    val credentials: Boolean = false,
) {
    override fun toString(): String = "DeviceHubAccess(httpBase=$httpBase, wsBase=$wsBase)"

    companion object {
        /** The hub under a route's origin. Null for a path that is not origin-relative or a scheme that is not http(s). */
        fun of(origin: String, hubPath: String, ticket: String, hostId: String): DeviceHubAccess? {
            if (!hubPath.startsWith("/")) return null
            val uri = runCatching { URI(origin) }.getOrNull() ?: return null
            val scheme = uri.scheme?.lowercase() ?: return null
            val wsScheme = when (scheme) {
                "https" -> "wss"
                "http" -> "ws"
                else -> return null
            }
            val base = (uri.rawPath ?: "").trimEnd('/')
            val authority = uri.rawAuthority ?: return null
            return DeviceHubAccess(
                httpBase = "$scheme://$authority$base$hubPath",
                wsBase = "$wsScheme://$authority$base$hubPath",
                query = mapOf("wsTicket" to ticket, "hostId" to hostId),
            )
        }
    }
}
