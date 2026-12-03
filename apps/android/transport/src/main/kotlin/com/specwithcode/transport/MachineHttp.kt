package com.specwithcode.transport

import com.specwithcode.wire.EnvironmentDescriptor
import com.specwithcode.wire.OrchestrationProtocol
import com.specwithcode.wire.ShellSnapshot
import com.specwithcode.wire.ThreadHistoryPage
import com.specwithcode.wire.ThreadSnapshot
import com.specwithcode.wire.WireDates
import com.specwithcode.wire.WireJson
import com.specwithcode.wire.decodeFromUtf8Bytes
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Headers
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** One HTTP answer, read in full. */
class HttpResponse(val status: Int, val headers: Headers, val body: ByteArray) {
    val isSuccessful: Boolean get() = status in 200..299
}

/** Sends one HTTP request. Swapped for a fake in tests. */
fun interface HttpTransport {
    /** Throws [IOException] for network failures. */
    suspend fun send(request: Request, timeoutMillis: Long): HttpResponse
}

/**
 * OkHttp without cookies, cache or redirects: the server must see only the token, and a
 * token must never follow a redirect to another address.
 */
class OkHttpTransport(val client: OkHttpClient = defaultClient()) : HttpTransport {
    override suspend fun send(request: Request, timeoutMillis: Long): HttpResponse {
        val call = client.newCall(request)
        call.timeout().timeout(timeoutMillis, TimeUnit.MILLISECONDS)
        return call.await()
    }

    companion object {
        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .followRedirects(false)
            .followSslRedirects(false)
            .retryOnConnectionFailure(false)
            .build()
    }
}

internal suspend fun Call.await(): HttpResponse = suspendCancellableCoroutine { continuation ->
    continuation.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) {
            if (!continuation.isCancelled) continuation.resumeWithException(e)
        }

        override fun onResponse(call: Call, response: Response) {
            val result = try {
                response.use { HttpResponse(it.code, it.headers, it.body?.bytes() ?: ByteArray(0)) }
            } catch (e: IOException) {
                continuation.resumeWithException(e)
                return
            }
            continuation.resume(result)
        }
    })
}

/** A token from `POST /oauth/token`. A direct token lasts 30 days and cannot be refreshed. */
data class TokenGrant(val accessToken: String, val expiresAt: Instant, val scopes: List<String>) {
    override fun toString(): String = "TokenGrant(expiresAt=$expiresAt, scopes=$scopes)"
}

/** A short-lived ticket for `/ws?wsTicket=`. It can be reused until shortly before it expires. */
data class WebSocketTicket(val ticket: String, val expiresAt: Instant?) {
    override fun toString(): String = "WebSocketTicket(expiresAt=$expiresAt)"
}

/** `GET /api/auth/session`. */
data class SessionState(
    val authenticated: Boolean,
    val scopes: List<String>,
    val expiresAt: Instant? = null,
) {
    fun allows(scope: String): Boolean = scope in scopes
}

/** How a request to a machine is authorized. */
sealed interface MachineAuth {
    val token: String

    /** A direct pairing's token. */
    class Bearer(override val token: String) : MachineAuth

    /** A Connect token, bound to [key]. Every request carries a fresh proof with `ath`. */
    class Dpop(override val token: String, val key: DpopKey) : MachineAuth
}

/** The plain HTTP endpoints of one machine. */
class MachineHttp(
    val transport: HttpTransport = OkHttpTransport(),
    val descriptorTimeoutMillis: Long = 10_000,
    val requestTimeoutMillis: Long = 15_000,
    val snapshotTimeoutMillis: Long = 20_000,
    /** `client_os` in the token exchange. */
    val clientOs: String = "Android",
    internal val now: () -> Instant = Instant::now,
) {
    companion object {
        /** The server's refusal while the phone waits for its owner's approval (1327). */
        const val DEVICE_NOT_APPROVED = "device_not_approved"

        /** The machine's own 404 for a thread it does not hold. */
        internal const val NOT_FOUND_TAG = "EnvironmentResourceNotFoundError"

        /** Default initial window size for bounded thread snapshots. */
        const val DEFAULT_BOUNDED_MAX_USER_TURNS = 5
        const val DEFAULT_BOUNDED_MAX_TURN_ITEMS = 150

        const val TOKEN_EXCHANGE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:token-exchange"
        const val BOOTSTRAP_TOKEN_TYPE = "urn:specweave-studio:params:oauth:token-type:environment-bootstrap"
        const val ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token"

        /** Token lifetime when the server leaves out `expires_in`. */
        const val DEFAULT_TOKEN_LIFETIME_SECONDS = 30L * 86_400

        /** At most this many machines mint a code per roster request. */
        const val PHONE_ROSTER_MINT_LIMIT = 16

        private val FORM = "application/x-www-form-urlencoded".toMediaType()
        private val JSON = "application/json".toMediaType()

        /** The form body for `POST /oauth/token`, encoded like `URLSearchParams`. */
        fun tokenExchangeBody(code: String, clientLabel: String, clientOs: String = "Android"): String = FormQuery.encode(
            listOf(
                "grant_type" to TOKEN_EXCHANGE_GRANT_TYPE,
                "subject_token" to code,
                "subject_token_type" to BOOTSTRAP_TOKEN_TYPE,
                "requested_token_type" to ACCESS_TOKEN_TYPE,
                "client_device_type" to "mobile",
                "client_os" to clientOs,
                "client_label" to clientLabel,
            ),
        )
    }

    /**
     * Fetches the descriptor and requires protocol 2. With [expectedEnvironmentId], an answer
     * from another machine fails before anything else is checked.
     */
    suspend fun descriptor(httpBase: String, expectedEnvironmentId: String? = null): EnvironmentDescriptor {
        val descriptor = rawDescriptor(httpBase)
        if (expectedEnvironmentId != null && descriptor.environmentId != expectedEnvironmentId) {
            throw TransportException.EnvironmentMismatch(expectedEnvironmentId, descriptor.environmentId)
        }
        return when (descriptor.compatibility) {
            EnvironmentDescriptor.Compatibility.Compatible -> descriptor
            is EnvironmentDescriptor.Compatibility.AppTooOld -> throw TransportException.AppTooOld(descriptor)
            is EnvironmentDescriptor.Compatibility.ServerTooOld -> throw TransportException.ServerTooOld(descriptor)
        }
    }

    /** The descriptor without the version check. */
    suspend fun rawDescriptor(httpBase: String): EnvironmentDescriptor {
        val request = request(httpBase, "/.well-known/studio/environment").get().build()
        return decode(EnvironmentDescriptor.serializer(), perform(request, descriptorTimeoutMillis, authenticated = false))
    }

    /** Spends a one-time pairing code for a bearer token. */
    suspend fun exchangePairingCode(code: String, httpBase: String, clientLabel: String): TokenGrant {
        val request = request(httpBase, "/oauth/token")
            .post(tokenExchangeBody(code, clientLabel, clientOs).toRequestBody(FORM))
            .build()
        val data = try {
            perform(request, requestTimeoutMillis, authenticated = false)
        } catch (e: TransportException.Http) {
            if (e.status == 401) throw TransportException.PairingCodeRejected()
            throw e
        }
        return grant(data)
    }

    /**
     * Spends a one-time SpecWithCode Connect credential. The machine accepts it only with a DPoP
     * proof from the key the relay bound it to, and the token it returns is bound to the same key.
     */
    suspend fun redeemConnectCredential(credential: String, httpBase: String, clientLabel: String, key: DpopKey): TokenGrant {
        val url = url(httpBase, "/oauth/token")
        val request = Request.Builder().url(url)
            .header("Accept", "application/json")
            .header("DPoP", DpopProof.make(key, "POST", url, now = now()))
            .post(tokenExchangeBody(credential, clientLabel, clientOs).toRequestBody(FORM))
            .build()
        val data = try {
            perform(request, requestTimeoutMillis, authenticated = false)
        } catch (e: TransportException.Http) {
            if (e.status == 401) throw TransportException.PairingCodeRejected()
            throw e
        }
        return grant(data)
    }

    /** A ticket for one socket open. */
    suspend fun websocketTicket(auth: MachineAuth, httpBase: String): WebSocketTicket {
        val request = authorized(auth, "POST", httpBase, "/api/auth/websocket-ticket", ByteArray(0).toRequestBody(null))
        val body = decode(TicketResponse.serializer(), perform(request, requestTimeoutMillis, authenticated = true))
        return WebSocketTicket(body.ticket, body.expiresAt?.let(WireDates::parse))
    }

    /**
     * Whether the token is still accepted. A rejected token comes back as
     * `authenticated == false` or as [TransportException.NeedsRepair].
     */
    suspend fun session(auth: MachineAuth, httpBase: String): SessionState {
        val request = authorized(auth, "GET", httpBase, "/api/auth/session", null)
        val body = decode(SessionResponse.serializer(), perform(request, requestTimeoutMillis, authenticated = true))
        return SessionState(body.authenticated, body.scopes ?: body.permissions ?: emptyList(), body.expiresAt?.let(WireDates::parse))
    }

    /** `GET /api/orchestration/shell`: the cold shell list. */
    suspend fun shellSnapshot(auth: MachineAuth, httpBase: String): ShellSnapshot {
        val request = authorized(auth, "GET", httpBase, "/api/orchestration/shell", null, orchestration = true)
        return decode(ShellSnapshot.serializer(), perform(request, snapshotTimeoutMillis, authenticated = true))
    }

    /** What `GET /api/orchestration/threads/{id}` answered. */
    sealed interface LegacyThread {
        data class Present(val snapshot: ThreadSnapshot) : LegacyThread

        /** The machine returned a tagged `EnvironmentResourceNotFoundError` 404. */
        data object Missing : LegacyThread

        /** Route missing (untagged 404): fall back to the live WebSocket stream. */
        data object Unsupported : LegacyThread
    }

    /**
     * `GET /api/orchestration/threads/{id}`. A 404 means the thread was deleted only when the
     * machine's own `EnvironmentResourceNotFoundError` tag says so; any other 404 is treated as
     * [LegacyThread.Unsupported] so the caller falls through to the WebSocket stream.
     */
    suspend fun threadSnapshot(auth: MachineAuth, httpBase: String, threadId: String): LegacyThread {
        val url = httpBase.toHttpBase().newBuilder().encodedPath("/").addPathSegments("api/orchestration/threads")
            .addPathSegment(threadId).query(null).fragment(null).build()
        val request = authorized(auth, "GET", url, null, orchestration = true)
        val response = try {
            transport.send(request, snapshotTimeoutMillis)
        } catch (e: IOException) {
            throw TransportException.fromIo(e)
        }
        if (response.status == 404) {
            val tag = runCatching {
                (WireJson.parseToJsonElement(response.body.decodeToString()).jsonObject["_tag"] as? JsonPrimitive)?.content
            }.getOrNull()
            return if (tag == NOT_FOUND_TAG) LegacyThread.Missing else LegacyThread.Unsupported
        }
        if (!response.isSuccessful) throw errorFor(response, authenticated = true)
        return LegacyThread.Present(decode(ThreadSnapshot.serializer(), response.body))
    }

    /** What `GET /api/orchestration/threads/{id}/bounded` answered. */
    sealed interface BoundedThread {
        data class Present(val snapshot: ThreadSnapshot, val etag: String? = null) : BoundedThread

        /** Conditional GET (`If-None-Match`) matched the server's current snapshot. */
        data object NotModified : BoundedThread

        /** The machine said the thread is gone. */
        data object Missing : BoundedThread

        /** An older machine without the route, or a body this build cannot read: use the full snapshot. */
        data object Unsupported : BoundedThread
    }

    /**
     * The recent window of a thread with a cursor for older history, as client-runtime's
     * `boundedThreadSnapshotHttp.ts` reads it. A 404 is "deleted" only when the machine's own
     * not-found error says so; any other 404 means the route is missing on an older server.
     *
     * Sends `compact=1` and bounded window limits so newer servers skip duplicating `turnItems`
     * and cut payload size; older servers ignore unknown query parameters. When [ifNoneMatch] is
     * provided, a matching `304 Not Modified` returns [BoundedThread.NotModified].
     */
    suspend fun threadBoundedSnapshot(
        auth: MachineAuth,
        httpBase: String,
        threadId: String,
        ifNoneMatch: String? = null,
        maxUserTurns: Int = DEFAULT_BOUNDED_MAX_USER_TURNS,
        maxTurnItems: Int = DEFAULT_BOUNDED_MAX_TURN_ITEMS,
    ): BoundedThread {
        // boundLongTurns=1: one long turn is windowed too (its pages keep that in the cursor).
        // compact=1: omits duplicate projection.turnItems (rebuilt locally from visibleTurnItems).
        val url = threadUrl(httpBase, threadId, "bounded").newBuilder()
            .addQueryParameter("boundLongTurns", "1")
            .addQueryParameter("compact", "1")
            .addQueryParameter("maxUserTurns", maxUserTurns.toString())
            .addQueryParameter("maxTurnItems", maxTurnItems.toString())
            .build()
        val request = authorized(auth, "GET", url, null, orchestration = true, ifNoneMatch = ifNoneMatch)
        val response = try {
            transport.send(request, snapshotTimeoutMillis)
        } catch (e: IOException) {
            throw TransportException.fromIo(e)
        }
        if (response.status == 304) return BoundedThread.NotModified
        if (response.status == 404) {
            val tag = runCatching {
                (WireJson.parseToJsonElement(response.body.decodeToString()).jsonObject["_tag"] as? JsonPrimitive)?.content
            }.getOrNull()
            return if (tag == NOT_FOUND_TAG) BoundedThread.Missing else BoundedThread.Unsupported
        }
        if (!response.isSuccessful) throw errorFor(response, authenticated = true)
        val snapshot = runCatching { WireJson.decodeFromUtf8Bytes(ThreadSnapshot.serializer(), response.body) }.getOrNull()
        val etag = response.headers["ETag"]?.trim()?.ifEmpty { null }
        return if (snapshot != null) BoundedThread.Present(snapshot, etag) else BoundedThread.Unsupported
    }

    /** `GET /api/orchestration/threads/{id}/history?cursor=`: the page older than [cursor]. */
    suspend fun threadHistoryPage(auth: MachineAuth, httpBase: String, threadId: String, cursor: String): ThreadHistoryPage {
        val url = threadUrl(httpBase, threadId, "history").newBuilder().addQueryParameter("cursor", cursor).build()
        val request = authorized(auth, "GET", url, null, orchestration = true)
        return decode(ThreadHistoryPage.serializer(), perform(request, snapshotTimeoutMillis, authenticated = true))
    }

    private fun threadUrl(httpBase: String, threadId: String, suffix: String): HttpUrl =
        httpBase.toHttpBase().newBuilder().encodedPath("/").addPathSegments("api/orchestration/threads")
            .addPathSegment(threadId).addPathSegment(suffix).query(null).fragment(null).build()

    /**
     * Posts bytes to a signed URL the machine issued. The token in the path is the credential,
     * so this works on any route.
     */
    suspend fun uploadSigned(body: ByteArray, contentType: String, relativeUrl: String, httpBase: String, timeoutMillis: Long = 120_000) {
        if (!relativeUrl.startsWith("/") || relativeUrl.startsWith("//")) throw TransportException.InvalidAddress(relativeUrl)
        val base = httpBase.toHttpBase()
        val url = base.resolve(relativeUrl) ?: throw TransportException.InvalidAddress(relativeUrl)
        // The parser reads `/\host` as another authority: the bytes go only to the machine's own origin.
        if (url.scheme != base.scheme || url.host != base.host || url.port != base.port) throw TransportException.InvalidAddress(relativeUrl)
        val request = Request.Builder().url(url).post(body.toRequestBody(contentType.toMediaType())).build()
        perform(request, timeoutMillis, authenticated = false)
    }

    /**
     * `POST /api/studio/fleet/phone`: the rest of a paired machine's fleet. [mint] names the
     * machines the phone has no working token for. A machine older than the roster answers 404 or 405.
     */
    suspend fun phoneRoster(auth: MachineAuth, httpBase: String, mint: List<String> = emptyList()): PhoneRoster {
        val ids = mint.take(PHONE_ROSTER_MINT_LIMIT)
        val body = if (ids.isEmpty()) JsonObject(emptyMap()) else JsonObject(mapOf("mint" to JsonArray(ids.map(::JsonPrimitive))))
        val request = authorized(auth, "POST", httpBase, "/api/studio/fleet/phone", body.toString().toRequestBody(JSON))
        return decode(PhoneRoster.serializer(), perform(request, requestTimeoutMillis, authenticated = true))
    }

    // Plumbing

    @Serializable
    private class TokenResponse(val access_token: String, val expires_in: Double? = null, val scope: String? = null)

    @Serializable
    private class TicketResponse(val ticket: String, val expiresAt: String? = null)

    @Serializable
    private class SessionResponse(
        val authenticated: Boolean,
        val permissions: List<String>? = null,
        val scopes: List<String>? = null,
        val expiresAt: String? = null,
    )

    private fun grant(data: ByteArray): TokenGrant {
        val body = decode(TokenResponse.serializer(), data)
        val lifetime = body.expires_in?.toLong() ?: DEFAULT_TOKEN_LIFETIME_SECONDS
        val scopes = body.scope.orEmpty().split(' ').filter { it.isNotEmpty() }
        return TokenGrant(body.access_token, now().plusSeconds(lifetime), scopes)
    }

    internal fun url(httpBase: String, path: String): HttpUrl =
        httpBase.toHttpBase().newBuilder().encodedPath(path).query(null).fragment(null).build()

    private fun request(httpBase: String, path: String): Request.Builder =
        Request.Builder().url(url(httpBase, path)).header("Accept", "application/json")

    private fun authorized(auth: MachineAuth, method: String, httpBase: String, path: String, body: RequestBody?, orchestration: Boolean = false) =
        authorized(auth, method, url(httpBase, path), body, orchestration)

    private fun authorized(
        auth: MachineAuth,
        method: String,
        url: HttpUrl,
        body: RequestBody?,
        orchestration: Boolean = false,
        ifNoneMatch: String? = null,
    ): Request {
        val builder = Request.Builder().url(url).header("Accept", "application/json").method(method, body)
        when (auth) {
            is MachineAuth.Bearer -> builder.header("Authorization", "Bearer ${auth.token}")
            is MachineAuth.Dpop -> builder
                .header("Authorization", "DPoP ${auth.token}")
                .header("DPoP", DpopProof.make(auth.key, method, url, accessToken = auth.token, now = now()))
        }
        if (orchestration) builder.header(OrchestrationProtocol.HEADER, OrchestrationProtocol.VERSION.toString())
        if (!ifNoneMatch.isNullOrBlank()) builder.header("If-None-Match", ifNoneMatch)
        return builder.build()
    }

    /**
     * Runs the request under a hard deadline and maps failures. `authenticated` requests turn
     * any 401 (unless Team rules refused it) into [TransportException.NeedsRepair].
     */
    internal suspend fun perform(request: Request, timeoutMillis: Long, authenticated: Boolean): ByteArray {
        val response = try {
            transport.send(request, timeoutMillis)
        } catch (e: IOException) {
            throw TransportException.fromIo(e)
        }
        if (response.isSuccessful) return response.body
        throw errorFor(response, authenticated)
    }

    internal fun errorFor(response: HttpResponse, authenticated: Boolean): TransportException {
        val body = runCatching { WireJson.parseToJsonElement(response.body.decodeToString()).jsonObject }.getOrNull()
        fun field(name: String) = (body?.get(name) as? JsonPrimitive)?.takeIf { it.isString }?.content
        val teamRules = field("teamRulesMessage")
        // The machine waits for its owner to type this phone's code; checked before Team rules,
        // since the same body may carry a message.
        if (field("refusal") == DEVICE_NOT_APPROVED) {
            val code = field("approvalCode").orEmpty()
            return TransportException.AwaitingApproval(
                code,
                teamRules?.takeIf { it.isNotEmpty() } ?: "Open SpecWithCode on the computer and type this code: $code",
            )
        }
        // Team rules said no: the credential is fine, so this is never "pair again".
        if (!teamRules.isNullOrEmpty()) return TransportException.TeamRules(teamRules)
        val reason = field("reason")
        // Every 401 on an authenticated call means the credential is gone (missing, invalid, or
        // the device must be approved again), as the TypeScript client treats it: never retried.
        if (authenticated && response.status == 401) {
            return TransportException.NeedsRepair(reason)
        }
        val retryAfter = if (response.status == 429) {
            (body?.get("retryAfterSeconds") as? JsonPrimitive)?.content?.toDoubleOrNull()?.toLong()
                ?: response.headers["retry-after"]?.trim()?.toLongOrNull()
        } else {
            null
        }
        return TransportException.Http(response.status, reason ?: field("code"), retryAfter)
    }

    internal fun <T> decode(serializer: KSerializer<T>, data: ByteArray): T = try {
        WireJson.decodeFromUtf8Bytes(serializer, data)
    } catch (e: IllegalArgumentException) {
        throw TransportException.InvalidResponse(e.javaClass.simpleName)
    }
}

/**
 * The other machines of a paired machine's fleet, from `POST /api/studio/fleet/phone`. A machine
 * the phone asked to `mint` for carries a one-time pairing code the phone spends on that machine.
 */
@Serializable
data class PhoneRoster(val hub: Hub, val machines: List<Machine>) {
    @Serializable
    data class Hub(val environmentId: String, val label: String)

    @Serializable
    data class Route(
        /** `lan`, `tailnet` or `fleet` (the machine's private fleet address). */
        val kind: String,
        val httpBaseUrl: String,
    )

    @Serializable
    data class Pairing(val code: String, val expiresAt: String)

    @Serializable
    data class Machine(
        val environmentId: String,
        val label: String,
        /** Best first: the private fleet address, then the addresses the machine reported. */
        val routes: List<Route> = emptyList(),
        val pairing: Pairing? = null,
        /** Why no code came back: `unreachable`, `identity_mismatch`, `pairing_unavailable` or `update_required`. */
        val problem: String? = null,
    )
}
