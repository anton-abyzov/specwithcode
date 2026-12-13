package com.specwithcode.transport

import com.specwithcode.wire.WireDates
import com.specwithcode.wire.WireJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import okhttp3.RequestBody.Companion.toRequestBody
import java.time.Instant

/** How this phone signs a request about the machine's devices. */
sealed interface ConnectDevicesCredential {
    data class Bearer(val token: String) : ConnectDevicesCredential {
        override fun toString() = "Bearer"
    }

    data class Dpop(val token: String, val key: DpopKey) : ConnectDevicesCredential {
        override fun toString() = "Dpop"
    }
}

/**
 * `POST /api/auth/connect-devices/list`, reduced to what the phone shows. The server never puts
 * a waiting device's code in this list.
 */
data class ConnectDevicesList(
    /** This phone may approve here, and the machine's device list is healthy. */
    val canApprove: Boolean,
    val pending: List<Pending>,
) {
    data class Pending(val id: String, val label: String, val shortId: String? = null, val expiresAt: Instant? = null)
}

/** `POST /api/auth/connect-devices/approve`. */
data class ConnectDeviceApproval(val status: Status, val deviceLabel: String? = null, val deviceShortId: String? = null) {
    enum class Status(val raw: String) {
        Approved("approved"),
        NotFound("not-found"),
        Own("self"),
        Paused("paused"),
    }
}

@Serializable
private class ConnectDevicesListResponse(val health: String, val canApprove: Boolean, val pending: List<Request>) {
    @Serializable
    class Request(val id: String, val label: String, val shortId: String? = null, val expiresAt: String? = null)
}

@Serializable
private class ConnectDeviceApproveResponse(val status: String, val device: Device? = null) {
    @Serializable
    class Device(val label: String, val shortId: String? = null)
}

private val JSON_TYPE = "application/json".toMediaType()

suspend fun MachineHttp.connectDevicesList(credential: ConnectDevicesCredential, httpBase: String): ConnectDevicesList {
    val data = connectDevicesPost("/api/auth/connect-devices/list", "{}", credential, httpBase)
    val body = decode(ConnectDevicesListResponse.serializer(), data)
    return ConnectDevicesList(
        canApprove = body.canApprove && body.health == "ok",
        pending = body.pending.map { ConnectDevicesList.Pending(it.id, it.label, it.shortId, it.expiresAt?.let(WireDates::parse)) },
    )
}

/** The code goes only in this request's body. It is never logged or kept. */
suspend fun MachineHttp.approveConnectDevice(code: String, credential: ConnectDevicesCredential, httpBase: String): ConnectDeviceApproval {
    val payload = JsonObject(mapOf("code" to JsonPrimitive(code))).toString()
    val data = connectDevicesPost("/api/auth/connect-devices/approve", payload, credential, httpBase, oneShot = true)
    val body = decode(ConnectDeviceApproveResponse.serializer(), data)
    val status = ConnectDeviceApproval.Status.entries.firstOrNull { it.raw == body.status }
        ?: throw TransportException.InvalidResponse("Unknown approval status")
    return ConnectDeviceApproval(status, body.device?.label, body.device?.shortId)
}

private suspend fun MachineHttp.connectDevicesPost(
    path: String,
    body: String,
    credential: ConnectDevicesCredential,
    httpBase: String,
    oneShot: Boolean = false,
): ByteArray {
    val url = url(httpBase, path)
    val content = body.toRequestBody(JSON_TYPE)
    // A one-shot body stops the HTTP client from resending it on its own (e.g. after a 503 with
    // Retry-After: 0), which would hand a used code to the machine a second time.
    val sent = if (oneShot) OneShotBody(content) else content
    val builder = Request.Builder().url(url).header("Accept", "application/json").post(sent)
    when (credential) {
        is ConnectDevicesCredential.Bearer -> builder.header("Authorization", "Bearer ${credential.token}")
        is ConnectDevicesCredential.Dpop -> builder
            .header("Authorization", "DPoP ${credential.token}")
            .header("DPoP", DpopProof.make(credential.key, "POST", url, accessToken = credential.token, now = now()))
    }
    return perform(builder.build(), requestTimeoutMillis, authenticated = true)
}

private class OneShotBody(private val inner: RequestBody) : RequestBody() {
    override fun contentType(): MediaType? = inner.contentType()
    override fun contentLength(): Long = inner.contentLength()
    override fun isOneShot(): Boolean = true
    override fun writeTo(sink: BufferedSink) = inner.writeTo(sink)
}

/**
 * "7K3Q" for a DPoP key thumbprint (base64url of a SHA-256): each of its first four bytes picks
 * one character. The same rule as `packages/shared/src/deviceShortId.ts` and the iPhone, so the
 * phone and the machine show the same ID.
 */
object DeviceShortId {
    /** The characters approval codes are made of: no 0, 1, I, L or O to misread. */
    private const val ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
    private const val BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    const val LENGTH = 4

    /** Null when the text is not a thumbprint. The text is read as given, never trimmed. */
    fun make(thumbprint: String): String? {
        // Six base64url characters hold the first four bytes.
        val needed = (LENGTH * 8 + 5) / 6
        if (thumbprint.length < needed) return null
        val bytes = mutableListOf<Int>()
        var held = 0
        var bits = 0
        for (character in thumbprint.substring(0, needed)) {
            val value = BASE64URL.indexOf(character)
            if (value < 0) return null
            held = ((held shl 6) or value) and 0xffff
            bits += 6
            if (bits >= 8) {
                bits -= 8
                bytes += (held shr bits) and 0xff
            }
        }
        return bytes.take(LENGTH).joinToString("") { ALPHABET[it % ALPHABET.length].toString() }
    }
}
