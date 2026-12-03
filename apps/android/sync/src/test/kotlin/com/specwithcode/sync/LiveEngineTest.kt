package com.specwithcode.sync

import com.specwithcode.transport.ConnectAuthorizer
import com.specwithcode.transport.ConnectConfig
import com.specwithcode.transport.InMemoryCredentialStore
import com.specwithcode.transport.InMemoryDpopKeyStore
import com.specwithcode.transport.MachineHttp
import com.specwithcode.transport.MachineConnection
import com.specwithcode.transport.MachineCredential
import com.specwithcode.transport.MachineRegistry
import com.specwithcode.transport.MachineRoute
import com.specwithcode.transport.PairingLink
import com.specwithcode.transport.RetryPolicy
import com.specwithcode.wire.WireJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Before
import java.io.File
import java.nio.file.Files
import java.time.Instant
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

/**
 * The engine against a fake machine: HTTP for the descriptor, ticket and snapshots, and a
 * WebSocket that answers Effect RPC requests the way the desktop server does.
 */
class LiveEngineTest {
    private val server = MockWebServer()
    private val requests = CopyOnWriteArrayList<String>()

    /** Every RPC request the phone sent: tag and payload. */
    private val calls = CopyOnWriteArrayList<Pair<String, JsonObject>>()
    private val peers = CopyOnWriteArrayList<FakeMachineSocket>()
    private lateinit var base: String
    private lateinit var dir: File
    private var engine: LiveEngine? = null
    @Volatile private var listConnectMachines = false

    @Volatile private var capabilities = """{"connectionProbe":true}"""
    private val descriptor: String get() =
        """{"environmentId":"env-1","label":"M4","platform":{"os":"darwin","arch":"arm64"},"serverVersion":"1.0.0","orchestrationProtocolVersion":2,"capabilities":$capabilities}"""

    /** The environment the socket's config names; another id plays a reused hostname. */
    @Volatile private var configEnvironmentId = "env-1"

    /** Extra `server.getConfig` fields, e.g. the completion-marker flags. */
    @Volatile private var configExtra = ""

    /** What `server.updateSettings` answers with. */
    @Volatile private var updatedSettings = "null"

    /** Permissions of the pairing's token. */
    @Volatile private var tokenPermissions = listOf("orchestration:read", "orchestration:operate")

    /** The pairing was revoked on the machine: authenticated HTTP calls are refused. */
    @Volatile private var revoked = false

    /** What the machine answers to `POST /api/studio/fleet/phone`, given the request body; null answers 404. */
    @Volatile private var roster: ((String) -> String)? = null

    /** Answers to RPC tags the fake does not know otherwise: the raw `exit` object. */
    private val answers = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** Plain answers by tag, sent as a success value; anything unknown answers `null`. */
    private val values = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** Answers built from the request, by tag; checked before [values]. */
    private val answerBy = java.util.concurrent.ConcurrentHashMap<String, (JsonObject) -> String>()

    /** Tags whose answer waits until the latch opens, on its own thread. */
    private val holdOn = java.util.concurrent.ConcurrentHashMap<String, java.util.concurrent.CountDownLatch>()

    /** Tags whose request drops the connection instead of answering. */
    private val dropOn: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()

    /** Open `subscribeShell` streams: the peer and the request id. */
    private val shellStreams = CopyOnWriteArrayList<Pair<FakeMachineSocket, String>>()

    /** What `subscribeDeviceState` sends as its first chunk; null answers as an unknown tag does. */
    @Volatile private var deviceState: String? = null

    /** `subscribeDeviceState` fails with the server's authorization error. */
    @Volatile private var refuseDevices = false

    /** Photo bytes posted to signed upload URLs: path and body. */
    private val uploads = CopyOnWriteArrayList<Pair<String, ByteArray>>()

    /** The shell the machine serves over HTTP; null serves the recorded fixture. */
    @Volatile private var shellJson: String? = null

    /** What `/api/orchestration/threads/thr_1/bounded` answers; null plays an older machine without the route. */
    @Volatile private var boundedThread: String? = null

    /** Optional ETag sent on `/api/orchestration/threads/thr_1/bounded`; matching `If-None-Match` answers 304. */
    @Volatile private var boundedThreadEtag: String? = null

    /** Optional latch held before answering `/api/orchestration/threads/thr_1/bounded`. */
    @Volatile private var boundedThreadLatch: java.util.concurrent.CountDownLatch? = null

    /** Optional custom dispatcher for `/api/orchestration/threads/thr_1/bounded`. */
    @Volatile private var boundedThreadHandler: ((RecordedRequest) -> MockResponse)? = null

    /** Optional override for `/api/orchestration/threads/thr_1`; set to 404 response for legacy untagged 404 test. */
    @Volatile private var legacyThreadStatus: Int = 200

    /** Optional override for `orchestration.subscribeThread` chunk sent on WS for `thr_1`. */
    @Volatile private var subscribeThreadChunk: String? = null

    /** Observed `If-None-Match` headers sent to `/api/orchestration/threads/thr_1/bounded`. */
    private val boundedIfNoneMatch = CopyOnWriteArrayList<String?>()

    /** Older pages of thr_1 by cursor; a cursor not listed answers 500. */
    private val historyPages = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** `attachments.createUploadUrl` fails with the server's error. */
    @Volatile private var refuseUploads = false

    private fun json(body: String) = MockResponse().setHeader("Content-Type", "application/json").setBody(body)

    @Before
    fun setUp() {
        dir = Files.createTempDirectory("live-engine").toFile()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                requests += "${request.method} ${request.requestUrl?.encodedPath}"
                return when (request.requestUrl?.encodedPath) {
                    "/.well-known/studio/environment" -> json(descriptor)
                    "/api/auth/websocket-ticket" -> if (revoked) {
                        json("""{"error":"unauthorized"}""").setResponseCode(401)
                    } else {
                        json("""{"ticket":"tk.sig","expiresAt":"2099-01-01T00:00:00.000Z"}""")
                    }
                    "/api/auth/session" -> json(if (revoked) """{"authenticated":false}""" else """{"authenticated":true,"scopes":[]}""")
                    "/api/orchestration/shell" -> json(shellJson ?: TestData.json("shellStreamItem.snapshot.json").jsonObject.getValue("snapshot").toString())
                    "/api/orchestration/threads/thr_1" -> if (legacyThreadStatus == 200) {
                        json(TestData.text("threadStreamItem.snapshot.json"))
                    } else {
                        MockResponse().setResponseCode(legacyThreadStatus)
                    }
                    "/api/orchestration/threads/thr_1/bounded" -> {
                        requests += "bounded boundLongTurns=${request.requestUrl?.queryParameter("boundLongTurns")}"
                        boundedThreadHandler?.let { return it(request) }
                        boundedThreadLatch?.await(10, java.util.concurrent.TimeUnit.SECONDS)
                        val inm = request.getHeader("If-None-Match")
                        boundedIfNoneMatch += inm
                        val etag = boundedThreadEtag
                        if (etag != null && inm == etag) {
                            MockResponse().setResponseCode(304).setHeader("ETag", etag)
                        } else {
                            boundedThread?.let { body ->
                                json(body).apply { if (etag != null) setHeader("ETag", etag) }
                            } ?: MockResponse().setResponseCode(404)
                        }
                    }
                    "/api/orchestration/threads/thr_gone/bounded" ->
                        json("""{"_tag":"EnvironmentResourceNotFoundError","message":"Thread not found."}""").setResponseCode(404)
                    "/api/orchestration/threads/thr_1/history" -> {
                        requests += "history ${request.requestUrl?.queryParameter("cursor")}"
                        historyPages[request.requestUrl?.queryParameter("cursor")]?.let { json(it) } ?: MockResponse().setResponseCode(500)
                    }
                    "/api/attachments/upload/tok.sig" -> {
                        uploads += request.requestUrl!!.encodedPath to request.body.readByteArray()
                        json("{}")
                    }
                    "/ws" -> MockResponse().withWebSocketUpgrade(FakeMachineSocket().also { peers += it })
                    "/v1/environments" -> if (listConnectMachines) {
                        json("""{"environments":[{"environmentId":"env-1","label":"M4","endpoint":{"httpBaseUrl":"${directRoute.httpBase}","wsBaseUrl":"${directRoute.wsBase}"}}]}""")
                    } else {
                        json("""{"environments":[]}""")
                    }
                    "/api/studio/fleet/phone" -> roster?.let { json(it(request.body.readUtf8())) } ?: MockResponse().setResponseCode(404)
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()
        base = server.url("/").toString()
    }

    @After
    fun tearDown() {
        engine?.shutdown()
        server.shutdown()
        dir.deleteRecursively()
    }

    private inner class FakeMachineSocket : WebSocketListener() {
        @Volatile var socket: WebSocket? = null

        override fun onOpen(webSocket: WebSocket, response: Response) {
            socket = webSocket
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            val element = WireJson.parseToJsonElement(text)
            val messages = if (element is kotlinx.serialization.json.JsonArray) element.map { it.jsonObject } else listOf(element.jsonObject)
            for (message in messages) handle(webSocket, message)
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }

        private fun handle(webSocket: WebSocket, message: JsonObject) {
            when (message["_tag"]?.jsonPrimitive?.content) {
                "Ping" -> webSocket.send("""{"_tag":"Pong"}""")
                "Request" -> {
                    val id = message.getValue("id").jsonPrimitive.content
                    val tag = message.getValue("tag").jsonPrimitive.content
                    val payload = message["payload"] as? JsonObject ?: JsonObject(emptyMap())
                    calls += tag to payload
                    when (tag) {
                        "server.getConfig" -> {
                            val environment = descriptor.replace("\"env-1\"", "\"$configEnvironmentId\"")
                            exit(webSocket, id, """{"environment":$environment,"providers":[]$configExtra}""")
                        }
                        "orchestration.subscribeShell" -> {
                            shellStreams += this to id
                            chunk(webSocket, id, """[{"kind":"synchronized"}]""")
                        }
                        // A deleted thread has no stream, as the server refuses it.
                        "orchestration.subscribeThread" -> if (payload["threadId"]?.jsonPrimitive?.content == "thr_gone") {
                            fail(webSocket, id, "Thread not found.")
                        } else {
                            chunk(webSocket, id, subscribeThreadChunk ?: TestData.text("threadEvents.json"))
                        }
                        "subscribeDeviceState" -> when {
                            refuseDevices -> failAuthorization(id)
                            deviceState != null -> chunk(webSocket, id, "[$deviceState]")
                            else -> fail(webSocket, id, "Unknown method")
                        }
                        "orchestration.dispatchCommand" -> exit(webSocket, id, """{"sequence":300}""")
                        "server.updateSettings" -> exit(webSocket, id, updatedSettings)
                        // The connection drops before the machine answers, as a sleeping laptop's would.
                        in dropOn -> webSocket.cancel()
                        in holdOn.keys -> {
                            val answer = values[tag] ?: "null"
                            val latch = holdOn.getValue(tag)
                            Thread { latch.await(); exit(webSocket, id, answer) }.start()
                        }
                        "attachments.createUploadUrl" -> if (refuseUploads) {
                            fail(webSocket, id, "The attachment was refused.")
                        } else {
                            exit(webSocket, id, """{"attachmentId":"pending-abc","relativeUrl":"/api/attachments/upload/tok.sig","expiresAt":1}""")
                        }
                        "assets.createUrl" -> exit(webSocket, id, """{"relativeUrl":"/api/assets/tok.sig","expiresAt":1}""")
                        "projects.coordinatorSend" -> exit(webSocket, id, """{"threadId":"thr_coord","created":true}""")
                        else -> answers[tag]?.let { webSocket.send("""{"_tag":"Exit","requestId":"$id","exit":$it}""") }
                            ?: exit(webSocket, id, answerBy[tag]?.invoke(payload) ?: values[tag] ?: "null")
                    }
                }
            }
        }

        /** Sends stream items on an open subscription. */
        fun push(id: String, values: String) {
            socket?.let { chunk(it, id, values) }
        }

        /** Ends a request with the server's authorization failure. */
        fun failAuthorization(id: String) {
            socket?.send(
                """{"_tag":"Exit","requestId":"$id","exit":{"_tag":"Failure","cause":[{"_tag":"Fail","error":""" +
                    """{"_tag":"EnvironmentAuthorizationError","message":"The token was revoked.","requiredScope":"orchestration:read"}}]}}""",
            )
        }

        private fun fail(webSocket: WebSocket, id: String, message: String) {
            webSocket.send(
                """{"_tag":"Exit","requestId":"$id","exit":{"_tag":"Failure","cause":[{"_tag":"Fail","error":""" +
                    """{"_tag":"OrchestrationCommandError","message":"$message"}}]}}""",
            )
        }

        private fun exit(webSocket: WebSocket, id: String, value: String) {
            webSocket.send("""{"_tag":"Exit","requestId":"$id","exit":{"_tag":"Success","value":$value}}""")
        }

        private fun chunk(webSocket: WebSocket, id: String, values: String) {
            webSocket.send("""{"_tag":"Chunk","requestId":"$id","values":$values}""")
        }
    }

    private suspend fun <T> eventually(timeoutMillis: Long = 10_000, check: () -> T?): T = withTimeout(timeoutMillis) {
        while (true) {
            check()?.let { return@withTimeout it }
            delay(20)
        }
        @Suppress("UNREACHABLE_CODE")
        error("unreachable")
    }

    /** A Connect account whose Clerk session can end, the way the hosted one clears it on a 401. */
    private class FakeAccount : ConnectAccount {
        @Volatile var session = true
        @Volatile var expired = false

        override fun isSignedIn(): Boolean = session

        override suspend fun signIn() {
            session = true
        }

        override suspend fun signOut() {
            session = false
        }

        override suspend fun sessionToken(refresh: Boolean): String? {
            if (expired) session = false
            return if (session) "jwt" else null
        }
    }

    private lateinit var registry: MachineRegistry
    private lateinit var credentials: InMemoryCredentialStore
    private val directRoute: MachineRoute get() = MachineRoute(base, base.replaceFirst("http", "ws"))
    /** The same fake machine under another host name, as the relay tunnel would reach it. */
    private val connectRoute: MachineRoute get() {
        val other = if ("localhost" in base) base.replace("localhost", "127.0.0.1") else base.replace(Regex("//[^:/]+"), "//localhost")
        return MachineRoute(other, other.replaceFirst("http", "ws"), issuer = ConnectAuthorizer.ISSUER)
    }

    private fun start(
        direct: Boolean = true,
        viaConnect: Boolean = false,
        account: ConnectAccount? = null,
        fleetCache: FleetCache? = null,
        threadSnapshotCache: ThreadSnapshotCache? = null,
        route: MachineRoute? = null,
        journal: HandoffJournal = InMemoryHandoffJournal(),
    ): Pair<LiveEngine, AppModel> = runBlocking {
        registry = MachineRegistry(File(dir, "machines.json"))
        val route = route ?: directRoute
        if (direct) registry.recordPairing("env-1", "M4", route)
        if (viaConnect) registry.recordConnect("env-1", "M4", connectRoute)
        credentials = InMemoryCredentialStore().apply {
            save(MachineCredential("tok-1", Instant.now().plusSeconds(86_400), tokenPermissions), "env-1", route.address)
        }
        val configuration = MachineConnection.Configuration(retry = RetryPolicy(baseDelayMillis = 20, maxDelayMillis = 100))
        val http = MachineHttp()
        val connect = account?.let {
            ConnectRuntime(ConnectConfig("pk_test_x", base.trimEnd('/')), it, InMemoryDpopKeyStore(), credentials, http, "device-1", "Test phone")
        }
        val live = LiveEngine(
            registry,
            credentials,
            "Test phone",
            http = http,
            configuration = configuration,
            connect = connect,
            fleetCache = fleetCache,
            threadSnapshotCache = threadSnapshotCache,
            handoffJournal = journal,
        )
        engine = live
        val model = AppModel(live)
        live.setActive(true)
        live to model
    }

    private fun payloads(tag: String) = calls.filter { it.first == tag }.map { it.second }

    private fun JsonElement?.int(): Int? = (this as? JsonPrimitive)?.content?.toIntOrNull()

    @Test
    fun shellSnapshotThenSubscribeFromItsSequence() = runBlocking {
        val (_, model) = start()
        val state = eventually { model.value.takeIf { it.projects.isNotEmpty() && !it.isLoading } }
        assertEquals(MachineStatus.Connected, state.machines.single().status)
        assertEquals("SpecWeave", state.projects.single().title)
        assertEquals(listOf("thr_1"), state.recentThreads.map { it.ref.threadId })
        assertTrue("GET /api/orchestration/shell" in requests)
        // The stream resumes after the HTTP snapshot instead of sending it again.
        val subscribe = eventually { payloads("orchestration.subscribeShell").firstOrNull() }
        assertEquals(42, subscribe["afterSequence"].int())
        // The server did not offer the completion marker, so none is asked for.
        assertNull(subscribe["requestCompletionMarker"])
        assertTrue(payloads("server.getConfig").isNotEmpty())
        eventually { model.value.machines.singleOrNull()?.takeIf { !it.isStale } }
        Unit
    }

    @Test
    fun threadSnapshotEventsAndSendWithStableCommandId() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val target = ChatTarget.Thread(ThreadRef("env-1", "thr_1"))
        val session = model.session(target)
        model.openSession(session)
        val chat = eventually { session.value.takeIf { it.isLoaded && it.rows.map { r -> r.id } == listOf("thr_1/ti_1", "thr_1/ti_asst") } }
        assertTrue(chat.isRunning)
        // The fixture events rename the thread; the title follows the projection.
        assertEquals("Fix login flow", chat.title)
        val subscribe = eventually { payloads("orchestration.subscribeThread").firstOrNull() }
        assertEquals("thr_1", (subscribe["threadId"] as JsonPrimitive).content)
        assertEquals(99, subscribe["afterSequence"].int())
        // Older history pages in on demand, so a bounded window is fine.
        assertEquals("true", subscribe["acceptBoundedSnapshot"].toString())
        // One long turn is windowed too, on the stream and over HTTP.
        assertEquals("true", subscribe["boundLongTurns"].toString())
        assertTrue("bounded boundLongTurns=1" in requests)
        // A machine without the bounded route sends the whole thread instead.
        assertTrue("GET /api/orchestration/threads/thr_1/bounded" in requests)
        assertTrue("GET /api/orchestration/threads/thr_1" in requests)
        assertFalse(chat.hasMoreHistory)
        assertNull(subscribe["requestCompletionMarker"])

        live.send("Ship it", target = target)
        val dispatch = eventually { payloads("orchestration.dispatchCommand").firstOrNull { (it["type"] as? JsonPrimitive)?.content == "message.dispatch" } }
        assertEquals("thr_1", (dispatch["threadId"] as JsonPrimitive).content)
        assertEquals("Ship it", (dispatch["text"] as JsonPrimitive).content)
        assertNotNull(dispatch["commandId"])
        assertNotNull(dispatch["messageId"])
        // The run is active, so the message queues behind it.
        assertEquals("queue_after_active", dispatch["dispatchMode"]?.jsonObject?.get("type")?.jsonPrimitive?.content)
        // Shown as sending until the machine echoes it.
        assertTrue(session.value.rows.any { it.kind == TranscriptRow.Kind.User("Ship it", UserMessageState.Sending) })
        model.closeSession(session)
    }

    @Test
    fun reconnectTakesAFreshSnapshotAndResubscribes() = runBlocking {
        val (_, model) = start()
        eventually { model.value.takeIf { it.projects.isNotEmpty() } }
        eventually { payloads("orchestration.subscribeShell").firstOrNull() }
        val first = peers.first()
        first.socket?.close(1001, "going away")
        eventually { payloads("orchestration.subscribeShell").takeIf { it.size >= 2 } }
        assertTrue(requests.count { it == "GET /api/orchestration/shell" } >= 2)
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        Unit
    }

    @Test
    fun markerFlagsAreSentOnlyWhenTheServerOffersThem() = runBlocking {
        configExtra = ""","shellResumeCompletionMarker":true,"threadResumeCompletionMarker":true"""
        val (_, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val shell = eventually { payloads("orchestration.subscribeShell").firstOrNull() }
        assertEquals("true", shell["requestCompletionMarker"].toString())
        val session = model.session(ChatTarget.Thread(ThreadRef("env-1", "thr_1")))
        model.openSession(session)
        val thread = eventually { payloads("orchestration.subscribeThread").firstOrNull() }
        assertEquals("true", thread["requestCompletionMarker"].toString())
        model.closeSession(session)
    }

    @Test
    fun aServerThatResolvesCommandContextPicksTheDeliveryMode() = runBlocking {
        capabilities = """{"connectionProbe":true,"serverResolvedCommandContext":true}"""
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val target = ChatTarget.Thread(ThreadRef("env-1", "thr_1"))
        val session = model.session(target)
        model.openSession(session)
        eventually { session.value.takeIf { it.isLoaded && it.isRunning } }
        live.send("Ship it", target = target)
        val dispatch = eventually { payloads("orchestration.dispatchCommand").firstOrNull { (it["type"] as? JsonPrimitive)?.content == "message.dispatch" } }
        assertEquals("start_immediately", dispatch["dispatchMode"]?.jsonObject?.get("type")?.jsonPrimitive?.content)
        assertEquals("auto", dispatch["deliveryIntent"]?.jsonPrimitive?.content)
        model.closeSession(session)
    }

    @Test
    fun replyStyleChangesThroughAPerKeyProjectOverride() = runBlocking {
        capabilities = """{"connectionProbe":true,"projectSettingsOverrideChanges":true}"""
        configExtra = ""","settings":{"responseStyle":"concise","projectSettingsOverrides":{}}"""
        tokenPermissions = listOf("orchestration:read", "orchestration:operate", "settings:write")
        updatedSettings = """{"responseStyle":"concise","projectSettingsOverrides":{"proj_1":{"responseStyle":"detailed"}}}"""
        val (live, model) = start()
        val project = ProjectRef("env-1", "proj_1")
        val before = eventually { model.value.replyStyle(project) }
        assertEquals(ReplyStyle.Concise, before.style)
        assertTrue(before.canChange)
        live.setReplyStyle(ReplyStyle.Detailed, project)
        val patch = eventually { payloads("server.updateSettings").firstOrNull() }
        assertEquals(
            WireJson.parseToJsonElement("""{"patch":{"projectSettingsOverrideChanges":{"proj_1":{"set":{"responseStyle":"detailed"}}}}}"""),
            patch,
        )
        val after = eventually { model.value.replyStyle(project)?.takeIf { it.isProjectOwn } }
        assertEquals(ReplyStyle.Detailed, after.style)
    }

    @Test
    fun replyStyleIsReadOnlyWithoutTheCapabilityOrPermission() = runBlocking {
        configExtra = ""","settings":{"responseStyle":"detailed"}"""
        val (live, model) = start()
        val project = ProjectRef("env-1", "proj_1")
        val style = eventually { model.value.replyStyle(project) }
        assertEquals(ReplyStyle.Detailed, style.style)
        assertFalse(style.canChange)
        assertEquals("Update SpecWithCode on M4 to change this from the phone.", style.readOnlyReason)
        val refused = runCatching { live.setReplyStyle(ReplyStyle.Concise, project) }.exceptionOrNull()
        assertEquals("Update SpecWithCode on M4 to change this from the phone.", refused?.message)
        assertTrue(payloads("server.updateSettings").isEmpty(), "Nothing is sent")
    }

    @Test
    fun replyStyleNeedsTheSettingsPermission() = runBlocking {
        capabilities = """{"connectionProbe":true,"projectSettingsOverrideChanges":true}"""
        configExtra = ""","settings":{"responseStyle":"concise"}"""
        val (_, model) = start()
        val style = eventually { model.value.replyStyle(ProjectRef("env-1", "proj_1")) }
        assertFalse(style.canChange)
        assertEquals("This phone's pairing with M4 can't change settings.", style.readOnlyReason)
    }

    @Test
    fun aConfigFromAnotherEnvironmentDropsTheSocket() = runBlocking {
        configEnvironmentId = "env-other"
        val (_, model) = start()
        eventually { payloads("server.getConfig").takeIf { it.size >= 2 } }
        // Never subscribed, never showed the other machine's projects.
        assertTrue(payloads("orchestration.subscribeShell").isEmpty())
        assertTrue("GET /api/orchestration/shell" !in requests)
        assertTrue(model.value.projects.isEmpty())
        Unit
    }

    @Test
    fun aRevokedPairingIsNoticedWhileTheSocketStaysOpen() = runBlocking {
        val (_, model) = start()
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        val (peer, id) = eventually { shellStreams.lastOrNull() }
        // The machine revokes the phone and fails the open stream; the socket itself stays up.
        revoked = true
        peer.failAuthorization(id)
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.NeedsRepair } }
        Unit
    }

    @Test
    fun addingAHeldMachineAgainKeepsItsOneConnection() = runBlocking {
        val (live, model) = start()
        eventually { model.value.machines.singleOrNull() }
        val held = withContext(live.engineDispatcher) { live.machines.getValue("env-1") }
        withContext(live.engineDispatcher) { live.addMachine(held.record.copy(label = "Stale copy")) }
        val after = withContext(live.engineDispatcher) { live.machines.values.toList() }
        assertEquals(1, after.size)
        assertSame(held, after.single())
        assertEquals("M4", after.single().record.label)
    }

    @Test
    fun signingOutDropsConnectFromMachinesAlsoPairedDirectly() = runBlocking {
        val account = FakeAccount()
        val (live, model) = start(direct = true, viaConnect = true, account = account)
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        // A Connect session token cached from an earlier sign-in.
        credentials.save(MachineCredential("connect-tok", Instant.now().plusSeconds(86_400), emptyList()), "env-1", ConnectAuthorizer.ISSUER)
        live.connectSignOut()
        assertNull(registry.machine("env-1")?.connectRoute)
        assertEquals(Instant.EPOCH, credentials.credential("env-1", ConnectAuthorizer.ISSUER)?.expiresAt)
        val record = withContext(live.engineDispatcher) { live.machines.getValue("env-1").record }
        assertNull(record.connectRoute)
        val machine = eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        assertEquals(false, machine.viaConnect)
        assertEquals(false, machine.needsSignIn)
        assertEquals(directRoute.address, machine.address)
    }

    @Test
    fun anEndedClerkSessionAsksToSignInInsteadOfPairingAgain() = runBlocking {
        val account = FakeAccount()
        val (live, model) = start(direct = false, viaConnect = true, account = account)
        // Signed in at launch; the relay is not reachable yet, so the machine keeps retrying.
        eventually { model.value.machines.singleOrNull() }
        assertTrue(live.connect!!.isSignedIn())
        // The Clerk session ends elsewhere: the next relay call finds no session token.
        account.expired = true
        live.reconnect("env-1")
        val machine = eventually { model.value.machines.singleOrNull()?.takeIf { it.needsSignIn } }
        assertEquals(true, machine.viaConnect)
        assertEquals(false, live.connect!!.isSignedIn())
    }

    private fun success(value: String) = """{"_tag":"Success","value":$value}"""

    private val firstProject: String
        get() = TestData.json("shellStreamItem.snapshot.json").jsonObject.getValue("snapshot").jsonObject.getValue("projects").let {
            (it as kotlinx.serialization.json.JsonArray).first().toString()
        }

    @Test
    fun projectSettingsLoadAndSaveThroughWorkspaceReadAndMutate() = runBlocking {
        answers["projects.workspaceRead"] = success("""{"settings":{"revision":7,"goal":"Ship 1.0","instructions":"Small PRs","paused":false,"archived":false}}""")
        answers["projects.mutate"] = success(firstProject)
        val (live, model) = start()
        eventually { model.value.takeIf { it.projects.isNotEmpty() } }
        val project = ProjectRef("env-1", "proj_1")
        val draft = live.loadProjectSettings(project)
        assertEquals("SpecWeave", draft.title)
        assertEquals("Ship 1.0", draft.goal)
        assertEquals(7, draft.revision)
        assertEquals("proj_1", payloads("projects.workspaceRead").single()["projectId"]?.jsonPrimitive?.content)

        live.saveProjectSettings(draft.copy(goal = "Ship 1.0 on Android", paused = true), project)
        val command = payloads("projects.mutate").single()
        assertEquals("project.update", command["type"]?.jsonPrimitive?.content)
        assertEquals("proj_1", command["projectId"]?.jsonPrimitive?.content)
        // An unchanged name is not sent.
        assertNull(command["title"])
        val patch = command.getValue("workspaceSettings").jsonObject
        assertEquals(7, patch["expectedRevision"].int())
        assertEquals("Ship 1.0 on Android", patch["goal"]?.jsonPrimitive?.content)
        assertEquals("true", patch["paused"].toString())
        assertNull(patch["coordinatorModelSelection"])
    }

    @Test
    fun aStaleRevisionReportsTheLatestSettingsInsteadOfOverwriting() = runBlocking {
        answers["projects.workspaceRead"] = success("""{"settings":{"revision":8,"goal":"Newer goal"}}""")
        answers["projects.mutate"] = """{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"ProjectWorkspaceError","code":"conflict"}}]}"""
        val (live, model) = start()
        eventually { model.value.takeIf { it.projects.isNotEmpty() } }
        val project = ProjectRef("env-1", "proj_1")
        val stale = ProjectSettingsDraft("SpecWeave", "Old goal", "", paused = false, archived = false, coordinatorModel = null, revision = 7)
        val error = runCatching { live.saveProjectSettings(stale, project) }.exceptionOrNull()
        val conflict = assertNotNull(error as? SyncError.ProjectConflict)
        assertEquals(8, conflict.latest?.revision)
        assertEquals("Newer goal", conflict.latest?.goal)
        Unit
    }

    @Test
    fun aReadOnlyPairingCannotChangeProjectSettings() = runBlocking {
        tokenPermissions = listOf("orchestration:read")
        val (live, model) = start()
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        assertFalse(model.value.machines.single().canOperate)
        val draft = ProjectSettingsDraft("SpecWeave", "", "", paused = false, archived = false, coordinatorModel = null, revision = 1)
        val error = runCatching { live.saveProjectSettings(draft, ProjectRef("env-1", "proj_1")) }.exceptionOrNull()
        assertEquals(READ_ONLY_REASON, error?.message)
        assertTrue(payloads("projects.mutate").isEmpty())
    }

    @Test
    fun machineSettingsAreReadWithGetSettingsAndSavedWithUpdateSettings() = runBlocking {
        answers["server.getSettings"] = success("""{"defaultRuntimeMode":"auto-accept-edits"}""")
        updatedSettings = """{"defaultRuntimeMode":"approval-required"}"""
        val (live, model) = start()
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        val settings = live.loadMachineSettings("env-1")
        assertEquals(RuntimeModeChoice.AutoAcceptEdits, settings.defaultRuntimeMode)
        assertEquals(1, payloads("server.getSettings").size)
        live.saveMachineSettings(MachineSettings(RuntimeModeChoice.ApprovalRequired, null), "env-1")
        assertEquals(
            WireJson.parseToJsonElement("""{"patch":{"defaultRuntimeMode":"approval-required"}}"""),
            payloads("server.updateSettings").single(),
        )
    }

    @Test
    fun teamRulesAndNicknamesFromTheConfigReachTheMachineRow() = runBlocking {
        configExtra = ""","teamRules":{"status":"active","owner":"Acme IT","ceiling":"auto-accept-edits"},""" +
            """"settings":{"machineNicknames":{"env-1":{"name":"Studio","updatedAt":"2026-11-01T00:00:00.000Z"}}}"""
        val (_, model) = start()
        val machine = eventually { model.value.machines.singleOrNull()?.takeIf { it.teamRules != null && it.displayName == "Studio" } }
        assertEquals("Set by Acme IT", machine.teamRules?.setByLabel)
        assertEquals(listOf(RuntimeModeChoice.ApprovalRequired, RuntimeModeChoice.AutoAcceptEdits), machine.teamRules?.allowedModes)
        // The nickname names the machine's threads too.
        eventually { model.value.recentThreads.firstOrNull()?.takeIf { it.placement.owner == "Studio" } }
        Unit
    }

    // Thread controls

    private val thread = ChatTarget.Thread(ThreadRef("env-1", "thr_1"))

    @Test
    fun aMessageCarriesTheModelAndOptionsPickedOnThePhone() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val selection = com.specwithcode.wire.ModelSelection(
            "codex", "gpt-6.2-sol",
            listOf(com.specwithcode.wire.ModelOption("reasoningEffort", com.specwithcode.wire.ModelOption.Value.Text("xhigh"))),
        )
        live.send("Switch over", emptyList(), thread, selection)
        val dispatch = eventually { payloads("orchestration.dispatchCommand").firstOrNull { (it["type"] as? JsonPrimitive)?.content == "message.dispatch" } }
        val sent = dispatch["modelSelection"]?.jsonObject
        assertEquals("codex", sent?.get("instanceId")?.jsonPrimitive?.content)
        assertEquals("gpt-6.2-sol", sent?.get("model")?.jsonPrimitive?.content)
        assertEquals("""[{"id":"reasoningEffort","value":"xhigh"}]""", sent?.get("options").toString())
        // A plain send names no model, so the thread keeps its own.
        live.send("And this", target = thread)
        val plain = eventually { payloads("orchestration.dispatchCommand").filter { (it["type"] as? JsonPrimitive)?.content == "message.dispatch" }.getOrNull(1) }
        assertNull(plain["modelSelection"])
    }

    @Test
    fun theThreadSummaryCarriesItsModelAndRuntimeMode() = runBlocking {
        val (_, model) = start()
        val summary = eventually { model.value.recentThreads.firstOrNull() }
        assertNotNull(summary.modelSelection)
        assertNotNull(summary.runtimeMode)
        Unit
    }

    @Test
    fun aMachinesThreadListSurvivesARestartWhileItIsUnreachable() = runBlocking {
        val cacheDir = File(dir, "fleet")
        val (first, model) = start(fleetCache = FleetCache(cacheDir))
        eventually { model.value.takeIf { it.projects.isNotEmpty() && it.recentThreads.isNotEmpty() } }
        // Leaving the foreground saves the live list.
        first.setActive(false)
        eventually { File(cacheDir, "shells").listFiles()?.isNotEmpty()?.takeIf { it } }
        first.shutdown()
        engine = null

        // Next launch: the machine's saved address no longer answers.
        val gone = MachineRoute("http://127.0.0.1:9/", "ws://127.0.0.1:9/")
        val (_, again) = start(fleetCache = FleetCache(cacheDir), route = gone)
        val state = eventually { again.value.takeIf { it.projects.isNotEmpty() && it.recentThreads.isNotEmpty() } }
        assertEquals("SpecWeave", state.projects.single().title)
        val thread = state.recentThreads.first()
        assertNotNull(thread.placement.unknown, "an unreachable machine's thread is unknown, not idle")
        assertNotNull(thread.placement.unknown?.lastSeenAt)
        Unit
    }

    @Test
    fun removingAMachineKeepsItFromComingBackThroughTheFleet() = runBlocking {
        val cache = FleetCache(File(dir, "fleet"))
        val (live, model) = start(fleetCache = cache)
        eventually { model.value.machines.singleOrNull() }
        live.removeMachine("env-1")
        eventually { "env-1".takeIf { it in cache.dismissed() } }
        eventually { model.value.takeIf { it.machines.isEmpty() } }
        assertNull(registry.machine("env-1"))
    }

    @Test
    fun aRosterLinksTheFleetsOtherMachinesButNeverARemovedOne() = runBlocking {
        val other = MockWebServer()
        val otherRequests = CopyOnWriteArrayList<String>()
        other.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                otherRequests += "${request.method} ${request.requestUrl?.encodedPath}"
                return when (request.requestUrl?.encodedPath) {
                    "/.well-known/studio/environment" -> json(
                        """{"environmentId":"env-2","label":"Minis","platform":{"os":"darwin","arch":"arm64"},"serverVersion":"1.0.0","orchestrationProtocolVersion":2,"capabilities":{}}""",
                    )
                    "/oauth/token" -> json("""{"access_token":"tok-2","token_type":"Bearer","expires_in":2592000,"scope":"orchestration:read orchestration:operate"}""")
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        other.start()
        try {
            val otherBase = other.url("/").toString().trimEnd('/')
            val minis = """{"environmentId":"env-3","label":"Removed box","routes":[{"kind":"lan","httpBaseUrl":"$otherBase"}]},""" +
                """{"environmentId":"env-2","label":"Minis","routes":[{"kind":"lan","httpBaseUrl":"$otherBase"}]"""
            roster = { body ->
                if ("mint" in body) {
                    """{"hub":{"environmentId":"env-1","label":"M4"},"machines":[$minis,"pairing":{"code":"ABCDEFGHJKLM","expiresAt":"2099-01-01T00:00:00.000Z"}}]}"""
                } else {
                    """{"hub":{"environmentId":"env-1","label":"M4"},"machines":[$minis}]}"""
                }
            }
            val cache = FleetCache(File(dir, "fleet")).apply { dismiss("env-3") }
            val (_, model) = start(fleetCache = cache)
            val linked = eventually { model.value.machines.firstOrNull { it.id == "env-2" } }
            assertEquals("Minis", linked.label)
            assertNotNull(registry.machine("env-2"))
            assertTrue("POST /oauth/token" in otherRequests)
            // Only machines the phone cannot reach yet ask for a code; a removed one never does.
            assertTrue(model.value.machines.none { it.id == "env-3" })
            assertEquals(setOf("env-1"), cache.home())
        } finally {
            other.shutdown()
        }
    }

    @Test
    fun removingAMachineWhileItsRosterCodeIsSpentKeepsItRemoved() = runBlocking {
        val other = MockWebServer()
        val tokenAsked = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        other.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.requestUrl?.encodedPath) {
                "/.well-known/studio/environment" -> json(
                    """{"environmentId":"env-2","label":"Minis","platform":{"os":"darwin","arch":"arm64"},"serverVersion":"1.0.0","orchestrationProtocolVersion":2,"capabilities":{}}""",
                )
                "/oauth/token" -> {
                    tokenAsked.countDown()
                    release.await(10, java.util.concurrent.TimeUnit.SECONDS)
                    json("""{"access_token":"tok-2","token_type":"Bearer","expires_in":2592000,"scope":"orchestration:read orchestration:operate"}""")
                }
                else -> MockResponse().setResponseCode(404)
            }
        }
        other.start()
        try {
            val otherBase = other.url("/").toString().trimEnd('/')
            val minis = """{"environmentId":"env-2","label":"Minis","routes":[{"kind":"lan","httpBaseUrl":"$otherBase"}]"""
            roster = { body ->
                if ("mint" in body) {
                    """{"hub":{"environmentId":"env-1","label":"M4"},"machines":[$minis,"pairing":{"code":"ABCDEFGHJKLM","expiresAt":"2099-01-01T00:00:00.000Z"}}]}"""
                } else {
                    """{"hub":{"environmentId":"env-1","label":"M4"},"machines":[$minis}]}"""
                }
            }
            val cache = FleetCache(File(dir, "fleet"))
            val (live, model) = start(fleetCache = cache)
            assertTrue(tokenAsked.await(10, java.util.concurrent.TimeUnit.SECONDS), "the roster link starts")
            // Removed while the code exchange is in flight.
            live.removeMachine("env-2")
            eventually { "env-2".takeIf { it in cache.dismissed() } }
            release.countDown()
            eventually { live.takeIf { !it.fleetLinking } }
            assertNull(registry.machine("env-2"), "nothing from the stale exchange is saved")
            assertTrue(model.value.machines.none { it.id == "env-2" })
        } finally {
            release.countDown()
            other.shutdown()
        }
    }

    @Test
    fun theIncrementIsReadForTheThreadsProject() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        values["projects.threadIncrementProgressRead"] =
            """{"projectId":"proj_1","threads":[{"threadId":"thr_1","incrementId":"0970-phone","binding":"claim","boundTaskId":"T-02","boundAt":null,"title":"Phone","status":"active","incrementPath":"/w/.specweave/increments/0970-phone","specPath":null,"readable":true,""" +
            """"tasks":[{"id":"T-01","title":"One","status":"done","criteria":["AC-01"],"changedAt":"x"},{"id":"T-02","title":"Two","status":"open","criteria":[]}],"criteria":[{"id":"AC-01","text":"Works","met":true,"state":"met"}],"verify":null,"review":null}],"unplanned":[]}"""
        val read = live.incrementProgress(thread) as IncrementRead.Bound
        assertEquals("0970-phone", read.progress.incrementId)
        assertEquals(1, read.progress.settledCount)
        assertEquals("T-02", read.progress.boundTaskId)
        val payload = payloads("projects.threadIncrementProgressRead").single()
        assertEquals("proj_1", payload["projectId"]?.jsonPrimitive?.content)
        assertEquals("""["thr_1"]""", payload["threadIds"].toString())
        values["projects.threadIncrementProgressRead"] = """{"projectId":"proj_1","threads":[]}"""
        assertEquals(IncrementRead.Unbound, live.incrementProgress(thread))
        // An answer for another project is not this thread's.
        values["projects.threadIncrementProgressRead"] = """{"projectId":"proj_other","threads":[]}"""
        assertTrue(runCatching { live.incrementProgress(thread) }.exceptionOrNull() is SyncError.UnreadableAnswer)
    }

    @Test
    fun withheldOutputIsFetchedFromTheRowsSourceItem() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        values["orchestration.getTurnItem"] =
            """{"item":{"id":"ti_cmd","threadId":"thr_parent","runId":"run_1","ordinal":5,"status":"failed","startedAt":"2026-10-18T06:00:03.000Z","completedAt":"2026-10-18T06:00:05.000Z","updatedAt":"2026-10-18T06:00:05.123Z","type":"command_execution","input":"npm test","output":"3 files failed","exitCode":1}}"""
        val text = live.withheldOutput(thread, WithheldOutput("thr_parent", "ti_cmd", "2026-10-18T06:00:05.123Z"))
        assertEquals("3 files failed", text)
        val payload = payloads("orchestration.getTurnItem").single()
        assertEquals("thr_parent", payload["threadId"]?.jsonPrimitive?.content)
        assertEquals("ti_cmd", payload["itemId"]?.jsonPrimitive?.content)
        assertEquals("2026-10-18T06:00:05.123Z", payload["revision"]?.jsonPrimitive?.content)
        values["orchestration.getTurnItem"] = """{"item":null}"""
        assertTrue(runCatching { live.withheldOutput(thread, WithheldOutput("thr_parent", "ti_cmd")) }.isFailure)
    }

    @Test
    fun handoffOptionsExplainWhyNoMachineIsOffered() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        values["handoffMode.snapshot"] = """{"environmentId":"env-1","machineLabel":"M4","threads":[{"threadId":"thr_1","badge":"ready","continuedOn":null,"lastError":null}],"incoming":[]}"""
        val options = live.handoffOptions(thread.thread)
        assertEquals("ready", options.badge)
        assertTrue(options.destinations.isEmpty())
        assertTrue(options.notices.any { "no other machine" in it })
        // A source that says the thread already continued elsewhere offers nothing.
        values["handoffMode.snapshot"] = """{"threads":[{"threadId":"thr_1","badge":"continued","continuedOn":{"environmentId":"env-2","threadId":"thr_9"}}],"incoming":[]}"""
        assertEquals("continued", live.handoffOptions(thread.thread).badge)
    }

    @Test
    fun aDroppedHandoffIsJournaledAndNeverSentTwice() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        eventually { payloads("server.getConfig").takeIf { it.isNotEmpty() } }
        values["handoffMode.preflight"] = """[{"threadId":"thr_1","title":"Fix login","ok":true,"failures":[],"resume":false,"runEnding":"idle"}]"""
        dropOn += "handoffMode.handOff"
        val destination = HandoffDestination("env-1", "M4", usesReplica = false)
        assertTrue(live.checkHandoff(thread.thread, destination).allowed)
        val failure = runCatching { live.continueThread(thread.thread, destination) }.exceptionOrNull()
        assertTrue(failure is HandoffUncertain, "got $failure")
        // The machine reconnects; the move is still not sent again.
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        delay(300)
        assertEquals(1, payloads("handoffMode.handOff").size)
        assertTrue(runCatching { live.checkHandoff(thread.thread, destination) }.exceptionOrNull() is HandoffUncertain)
        values["handoffMode.snapshot"] = """{"threads":[{"threadId":"thr_1","badge":"ready"}],"incoming":[]}"""
        val options = live.handoffOptions(thread.thread)
        assertEquals("handing-off", options.badge)
        assertTrue(options.destinations.isEmpty())
    }

    @Test
    fun twoConfirmationsSendOneHandoff() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        eventually { payloads("server.getConfig").takeIf { it.isNotEmpty() } }
        values["handoffMode.preflight"] = """[{"threadId":"thr_1","title":"Fix login","ok":true,"failures":[],"resume":false,"runEnding":"idle"}]"""
        values["handoffMode.handOff"] = """{"environmentId":"env-1","threadId":"thr_9"}"""
        val release = java.util.concurrent.CountDownLatch(1)
        holdOn["handoffMode.preflight"] = release
        val destination = HandoffDestination("env-1", "Office Mac", usesReplica = false)
        // Both confirmations pass the journal check and wait on preflight together.
        val first = async { runCatching { live.continueThread(thread.thread, destination) } }
        val second = async { runCatching { live.continueThread(thread.thread, destination) } }
        eventually { payloads("handoffMode.preflight").takeIf { it.size == 2 } }
        release.countDown()
        val results = listOf(first.await(), second.await())
        assertEquals(1, payloads("handoffMode.handOff").size, "Only one handoff leaves the phone")
        assertTrue(results.any { it.exceptionOrNull() is HandoffUncertain })
    }

    @Test
    fun aHandoffReservationIsTakenOncePerThread() = runBlocking {
        val journal = InMemoryHandoffJournal()
        val ref = ThreadRef("env-1", "thr_1")
        assertEquals(HandoffReservation.Taken, journal.reserve(ref, "first"))
        assertEquals(HandoffReservation.AlreadyNoted, journal.reserve(ref, "second"), "A second reservation for one thread is refused")
        assertEquals("first", journal[ref])
        journal[ref] = null
        assertEquals(HandoffReservation.Taken, journal.reserve(ref, "again"))
    }

    @Test
    fun withheldOutputIsReadPageByPage() = runBlocking {
        val (live, _) = start()
        val item = """{"id":"ti_cmd","threadId":"thr_1","runId":"run_1","ordinal":5,"status":"completed","startedAt":"2026-10-18T06:00:03.000Z","completedAt":"2026-10-18T06:00:05.000Z","updatedAt":"2026-10-18T06:00:05.123Z","type":"command_execution","input":"seq","output":"aaa[truncated]","exitCode":0}"""
        answerBy["orchestration.getTurnItem"] = { payload ->
            when (payload["offset"]?.jsonPrimitive?.content) {
                null -> """{"item":$item,"truncated":[{"field":"output","offset":0,"end":3,"totalLength":6,"nextOffset":3,"revision":"r1"}]}"""
                "0" -> """{"item":$item,"page":{"field":"output","offset":0,"end":3,"totalLength":6,"nextOffset":3,"revision":"r1","text":"aaa"}}"""
                else -> """{"item":$item,"page":{"field":"output","offset":3,"end":6,"totalLength":6,"nextOffset":null,"revision":"r1","text":"bbb"}}"""
            }
        }
        assertEquals("aaabbb", live.withheldOutput(thread, WithheldOutput("thr_1", "ti_cmd")))
        val pages = payloads("orchestration.getTurnItem").drop(1)
        assertEquals(listOf("output", "output"), pages.map { it["field"]?.jsonPrimitive?.content })
        // Pages from two revisions never join.
        answerBy["orchestration.getTurnItem"] = { payload ->
            if (payload["field"] == null) """{"item":$item,"truncated":[{"field":"output","offset":0,"end":3,"totalLength":6,"nextOffset":3,"revision":"r1"}]}"""
            else """{"item":$item,"page":{"field":"output","offset":0,"end":3,"totalLength":6,"nextOffset":3,"revision":"r2","text":"aaa"}}"""
        }
        assertTrue(runCatching { live.withheldOutput(thread, WithheldOutput("thr_1", "ti_cmd")) }.isFailure)
        Unit
    }

    @Test
    fun aReturnedThreadStaysOpenableUntilTheSourceConfirmsIt() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        eventually { payloads("server.getConfig").takeIf { it.isNotEmpty() } }
        values["handoffMode.preflight"] = """[{"threadId":"thr_1","title":"Fix login","ok":true,"failures":[],"resume":false,"runEnding":"idle"}]"""
        values["handoffMode.handOff"] = """{"environmentId":"env-1","threadId":"thr_9"}"""
        values["handoffMode.snapshot"] = """{"threads":[{"threadId":"thr_1","badge":"ready"}],"incoming":[]}"""
        val destination = HandoffDestination("env-1", "Office Mac", usesReplica = false)
        val doubt = assertIs<HandoffUncertain>(runCatching { live.continueThread(thread.thread, destination) }.exceptionOrNull())
        val returned = ThreadRef("env-1", "thr_9")
        assertEquals(returned, doubt.continuation)
        // A sheet opened later reads the same thread back from the journal.
        val reopened = live.handoffOptions(thread.thread)
        assertEquals("handing-off", reopened.badge)
        assertEquals(returned, reopened.continuation?.thread)
        assertEquals(returned, assertIs<HandoffUncertain>(runCatching { live.checkHandoff(thread.thread, destination) }.exceptionOrNull()).continuation)
        // The source confirms it: the doubt clears and the thread is the confirmed continuation.
        values["handoffMode.snapshot"] = """{"threads":[{"threadId":"thr_1","badge":"continued","continuedOn":{"environmentId":"env-1","threadId":"thr_9"}}],"incoming":[]}"""
        val confirmed = live.handoffOptions(thread.thread)
        assertEquals("continued", confirmed.badge)
        assertEquals(returned, confirmed.continuation?.thread)
        assertEquals(1, payloads("handoffMode.handOff").size)
    }

    @Test
    fun withheldOutputStopsAtItsLimit() = runBlocking {
        val (live, _) = start()
        val item = """{"id":"ti_cmd","threadId":"thr_1","runId":"run_1","ordinal":5,"status":"completed","startedAt":"2026-10-18T06:00:03.000Z","completedAt":"2026-10-18T06:00:05.000Z","updatedAt":"2026-10-18T06:00:05.123Z","type":"command_execution","input":"seq","output":"aaa[truncated]","exitCode":0}"""
        val page = "a".repeat(2_100_000)
        answerBy["orchestration.getTurnItem"] = { payload ->
            val offset = payload["offset"]?.jsonPrimitive?.content?.toInt()
            if (offset == null) {
                """{"item":$item,"truncated":[{"field":"output","offset":0,"end":3,"totalLength":9000000,"nextOffset":3,"revision":"r1"}]}"""
            } else {
                """{"item":$item,"page":{"field":"output","offset":$offset,"end":${offset + page.length},"totalLength":9000000,"nextOffset":${offset + page.length},"revision":"r1","text":"$page"}}"""
            }
        }
        val text = live.withheldOutput(thread, WithheldOutput("thr_1", "ti_cmd"))
        assertEquals(WITHHELD_OUTPUT_LIMIT, text.substringBefore("\n\n").length)
        assertTrue(text.contains("open it in the desktop app"))
    }

    private val preflightOk = """[{"threadId":"thr_1","title":"Fix login","ok":true,"failures":[],"resume":false,"runEnding":"idle"}]"""

    @Test
    fun aHoldWithoutABadgeKeepsTheHandoffInDoubt() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        eventually { payloads("server.getConfig").takeIf { it.isNotEmpty() } }
        values["handoffMode.preflight"] = preflightOk
        val destination = HandoffDestination("env-1", "Office Mac", usesReplica = false)
        answers["handoffMode.handOff"] = """{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"HandoffModeError","code":"failed","message":"The destination did not answer."}}]}"""
        // Handoff mode is off, so the source shows no badge, but its transfer still holds the thread.
        values["handoffMode.snapshot"] = """{"threads":[{"threadId":"thr_1","badge":null,"lease":{"holderEnvironmentId":"env-1","holderLabel":"Office Mac","holderThreadId":"thr_1","epoch":3,"renewedAt":"2026-11-28T00:00:00.000Z","state":"handing-off"}}],"incoming":[]}"""
        assertIs<HandoffUncertain>(runCatching { live.continueThread(thread.thread, destination) }.exceptionOrNull())
        assertIs<HandoffUncertain>(runCatching { live.checkHandoff(thread.thread, destination) }.exceptionOrNull())
        assertEquals("handing-off", live.handoffOptions(thread.thread).badge)
        Unit
    }

    @Test
    fun onlyAProvenRefusalReleasesAHandoffAndThePersonCanForgetTheRest() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        eventually { payloads("server.getConfig").takeIf { it.isNotEmpty() } }
        values["handoffMode.preflight"] = preflightOk
        values["handoffMode.snapshot"] = """{"threads":[{"threadId":"thr_1","badge":"ready"}],"incoming":[{"sourceEnvironmentId":"env-1","sourceThreadId":"thr_1"}]}"""
        val destination = HandoffDestination("env-1", "Office Mac", usesReplica = false)
        // Refused before the handler ran: nothing moved, so the thread can be checked again.
        answers["handoffMode.handOff"] = """{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"EnvironmentAuthorizationError","requiredScope":"orchestration:operate"}}]}"""
        assertIs<SyncError.SendBlocked>(runCatching { live.continueThread(thread.thread, destination) }.exceptionOrNull())
        assertTrue(live.checkHandoff(thread.thread, destination).allowed)
        // Any other failure can hide a transfer under way, even with a ready source: in doubt.
        answers["handoffMode.handOff"] = """{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"HandoffModeError","code":"invalid","message":"Answer it first."}}]}"""
        assertEquals("Answer it first.", assertIs<HandoffUncertain>(runCatching { live.continueThread(thread.thread, destination) }.exceptionOrNull()).detail)
        assertIs<HandoffUncertain>(runCatching { live.checkHandoff(thread.thread, destination) }.exceptionOrNull())
        assertEquals("handing-off", live.handoffOptions(thread.thread).badge)
        assertTrue(live.handoffOptions(thread.thread).heldByPhone)
        val replica = HandoffDestination("env-1", "Office Mac", usesReplica = true)
        answers["handoffMode.continueHere"] = """{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"HandoffModeError","code":"not_found","message":"This machine holds no checkpoint of that thread."}}]}"""
        // The person checked the machines and forgets it: nothing is sent, and checks work again.
        live.forgetHandoff(thread.thread)
        assertTrue(!live.handoffOptions(thread.thread).heldByPhone)
        assertTrue(live.checkHandoff(thread.thread, destination).allowed)
        assertIs<HandoffUncertain>(runCatching { live.continueThread(thread.thread, replica) }.exceptionOrNull())
        assertIs<HandoffUncertain>(runCatching { live.checkHandoff(thread.thread, replica) }.exceptionOrNull())
        live.forgetHandoff(thread.thread)
        assertTrue(live.checkHandoff(thread.thread, replica).allowed)
        assertEquals(2, payloads("handoffMode.handOff").size)
        assertEquals(1, payloads("handoffMode.continueHere").size)
    }

    @Test
    fun aSavedThreadStaysOpenableWhenTheStatusCannotBeRead() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        eventually { payloads("server.getConfig").takeIf { it.isNotEmpty() } }
        values["handoffMode.preflight"] = preflightOk
        values["handoffMode.handOff"] = """{"environmentId":"env-1","threadId":"thr_9"}"""
        values["handoffMode.snapshot"] = """{"threads":[{"threadId":"thr_1","badge":"ready"}],"incoming":[]}"""
        val destination = HandoffDestination("env-1", "Office Mac", usesReplica = false)
        assertIs<HandoffUncertain>(runCatching { live.continueThread(thread.thread, destination) }.exceptionOrNull())
        values.remove("handoffMode.snapshot")
        answers["handoffMode.snapshot"] = """{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"HandoffModeError","code":"failed","message":"Status unavailable."}}]}"""
        val options = live.handoffOptions(thread.thread)
        assertEquals("handing-off", options.badge)
        assertEquals(ThreadRef("env-1", "thr_9"), options.continuation?.thread)
        assertTrue(options.notices.first().contains("Status unavailable."), options.notices.toString())
    }

    @Test
    fun aRefusalWhoseNoteCouldNotBeClearedIsClearedLater() = runBlocking {
        var failClears = true
        val journal = object : HandoffJournal by InMemoryHandoffJournal() {
            private val inner = InMemoryHandoffJournal()
            override fun get(thread: ThreadRef) = inner[thread]
            override fun set(thread: ThreadRef, note: String?) {
                if (note == null && failClears) return
                inner[thread] = note
            }
            override fun reserve(thread: ThreadRef, note: String) = inner.reserve(thread, note)
            override fun continuation(thread: ThreadRef) = inner.continuation(thread)
            override fun noteContinuation(thread: ThreadRef, continuation: ThreadRef) = inner.noteContinuation(thread, continuation)
        }
        val (live, model) = start(journal = journal)
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        eventually { payloads("server.getConfig").takeIf { it.isNotEmpty() } }
        values["handoffMode.preflight"] = preflightOk
        val destination = HandoffDestination("env-1", "Office Mac", usesReplica = false)
        answers["handoffMode.handOff"] = """{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"EnvironmentAuthorizationError","requiredScope":"orchestration:operate"}}]}"""
        assertIs<SyncError.SendBlocked>(runCatching { live.continueThread(thread.thread, destination) }.exceptionOrNull())
        assertIs<HandoffUncertain>(runCatching { live.checkHandoff(thread.thread, destination) }.exceptionOrNull())
        // Storage recovers: the next check clears the refused note without sending anything.
        failClears = false
        assertTrue(live.checkHandoff(thread.thread, destination).allowed)
        assertEquals(1, payloads("handoffMode.handOff").size)
    }

    @Test
    fun aStaleRosterExchangeNeverOverwritesAPairingByHand() = runBlocking {
        val other = MockWebServer()
        val tokenAsked = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val tokens = java.util.concurrent.atomic.AtomicInteger()
        other.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.requestUrl?.encodedPath) {
                "/.well-known/studio/environment" -> json(
                    """{"environmentId":"env-2","label":"Minis","platform":{"os":"darwin","arch":"arm64"},"serverVersion":"1.0.0","orchestrationProtocolVersion":2,"capabilities":{}}""",
                )
                "/oauth/token" -> if (tokens.getAndIncrement() == 0) {
                    // The roster's exchange: held until the person has removed and paired again.
                    tokenAsked.countDown()
                    release.await(10, java.util.concurrent.TimeUnit.SECONDS)
                    json("""{"access_token":"roster-token","token_type":"Bearer","expires_in":2592000,"scope":"orchestration:read"}""")
                } else {
                    json("""{"access_token":"manual-token","token_type":"Bearer","expires_in":2592000,"scope":"orchestration:read orchestration:operate"}""")
                }
                else -> MockResponse().setResponseCode(404)
            }
        }
        other.start()
        try {
            val otherBase = other.url("/").toString().trimEnd('/')
            val minis = """{"environmentId":"env-2","label":"Minis","routes":[{"kind":"lan","httpBaseUrl":"$otherBase"}]"""
            roster = { body ->
                if ("mint" in body) {
                    """{"hub":{"environmentId":"env-1","label":"M4"},"machines":[$minis,"pairing":{"code":"ABCDEFGHJKLM","expiresAt":"2099-01-01T00:00:00.000Z"}}]}"""
                } else {
                    """{"hub":{"environmentId":"env-1","label":"M4"},"machines":[$minis}]}"""
                }
            }
            val cache = FleetCache(File(dir, "fleet"))
            val (live, model) = start(fleetCache = cache)
            assertTrue(tokenAsked.await(10, java.util.concurrent.TimeUnit.SECONDS), "the roster link starts")
            live.removeMachine("env-2")
            eventually { "env-2".takeIf { it in cache.dismissed() } }
            val link = "$otherBase/#token=MNPQRSTUVWXY"
            live.pair(link, null)
            release.countDown()
            eventually { live.takeIf { !it.fleetLinking } }
            val route = PairingLink.parse(link).route
            assertEquals("manual-token", credentials.credential(route, "env-2")?.token)
            assertNotNull(registry.machine("env-2"))
            assertTrue(model.value.machines.any { it.id == "env-2" })
            assertFalse("env-2" in cache.dismissed())
        } finally {
            release.countDown()
            other.shutdown()
        }
    }


    private fun minisServer(token: String = "manual-token"): MockWebServer = MockWebServer().apply {
        dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.requestUrl?.encodedPath) {
                "/.well-known/studio/environment" -> json(
                    """{"environmentId":"env-2","label":"Minis","platform":{"os":"darwin","arch":"arm64"},"serverVersion":"1.0.0","orchestrationProtocolVersion":2,"capabilities":{}}""",
                )
                "/oauth/token" -> json("""{"access_token":"$token","token_type":"Bearer","expires_in":2592000,"scope":"orchestration:read"}""")
                else -> MockResponse().setResponseCode(404)
            }
        }
        start()
    }

    @Test
    fun aRemovalIsOneRegistryWriteThatSurvivesARestart() = runBlocking {
        val cache = FleetCache(File(dir, "fleet"))
        val (live, model) = start(fleetCache = cache)
        eventually { model.value.machines.singleOrNull() }
        live.removeMachine("env-1")
        eventually { model.value.takeIf { it.machines.isEmpty() } }
        val reopened = MachineRegistry(File(dir, "machines.json"))
        assertTrue(reopened.all().isEmpty())
        assertEquals(setOf("env-1"), reopened.removedIds())
    }

    @Test
    fun aRemovalThatCannotBeSavedLeavesTheMachineListed() = runBlocking {
        val (live, model) = start()
        eventually { model.value.machines.singleOrNull() }
        File(dir, "machines.json.tmp").mkdirs()
        try {
            live.removeMachine("env-1")
            eventually { live.takeIf { !it.machineLock("env-1").isLocked } }
            assertEquals(listOf("env-1"), model.value.machines.map { it.id })
            assertTrue(MachineRegistry(File(dir, "machines.json")).removedIds().isEmpty())
        } finally {
            File(dir, "machines.json.tmp").deleteRecursively()
        }
    }

    @Test
    fun aFailedPairingByHandKeepsTheMachineRemoved() = runBlocking {
        val other = minisServer()
        try {
            val (live, model) = start()
            eventually { model.value.takeIf { !it.isLoading } }
            registry.markRemoved("env-2", "Minis")
            // The registry cannot be written: its temporary file's place is taken by a folder.
            File(dir, "machines.json.tmp").mkdirs()
            val failed = runCatching { live.pair("${other.url("/").toString().trimEnd('/')}/#token=MNPQRSTUVWXY", null) }
            assertTrue(failed.isFailure)
            File(dir, "machines.json.tmp").deleteRecursively()
            assertEquals(setOf("env-2"), MachineRegistry(File(dir, "machines.json")).removedIds(), "the removal stays")
        } finally {
            File(dir, "machines.json.tmp").deleteRecursively()
            other.shutdown()
        }
    }

    @Test
    fun aPairingByHandSurvivesAFleetCacheThatCannotBeWritten() = runBlocking {
        val other = minisServer()
        try {
            val cache = FleetCache(File(dir, "fleet"))
            val (live, model) = start(fleetCache = cache)
            eventually { model.value.takeIf { !it.isLoading } }
            registry.markRemoved("env-2", "Minis")
            File(dir, "fleet/fleet.json.tmp").mkdirs()
            live.pair("${other.url("/").toString().trimEnd('/')}/#token=MNPQRSTUVWXY", null)
            val reopened = MachineRegistry(File(dir, "machines.json"))
            assertNotNull(reopened.machine("env-2"), "saved, and listed after a restart")
            assertTrue(reopened.removedIds().isEmpty())
        } finally {
            File(dir, "fleet/fleet.json.tmp").deleteRecursively()
            other.shutdown()
        }
    }
    @Test
    fun aStaleCacheDismissalNeverBlocksAPairedMachinesThreadList(): Unit = runBlocking {
        // A removal dismissed env-1 in the cache, and the pairing that undid it saved the registry
        // but not the cache. env-gone was removed for good and must stay dismissed.
        FleetCache(File(dir, "fleet")).apply { dismiss("env-1"); dismiss("env-gone") }
        File(dir, "fleet/fleet.json.tmp").mkdirs()
        try {
            val (live, model) = start(fleetCache = FleetCache(File(dir, "fleet")))
            eventually { model.value.takeIf { !it.isLoading && it.machines.singleOrNull()?.status == MachineStatus.Connected && it.projects.isNotEmpty() } }
            live.setActive(false)
            eventually { File(dir, "fleet/shells/env-1.json").takeIf { it.exists() } }
            assertNotNull(FleetCache(File(dir, "fleet")).cached("env-1").snapshot, "a paired machine can cache its offline threads")
        } finally {
            File(dir, "fleet/fleet.json.tmp").deleteRecursively()
        }
        engine?.shutdown()
        // Once the cache can be written, the next start saves the reconciled dismissals.
        val (_, model) = start(fleetCache = FleetCache(File(dir, "fleet")))
        eventually { model.value.takeIf { !it.isLoading } }
        val dismissed = eventually { FleetCache(File(dir, "fleet")).dismissed().takeIf { it == setOf("env-gone") } }
        assertEquals(setOf("env-gone"), dismissed)
    }
    @Test
    fun connectRediscoveryWaitsForARemovalInProgress(): Unit = runBlocking {
        val cache = FleetCache(File(dir, "fleet"))
        val account = FakeAccount().apply { session = false }
        val (live, model) = start(account = account, fleetCache = cache)
        eventually { model.value.takeIf { !it.isLoading && it.machines.size == 1 } }
        val monitor = FleetCache::class.java.getDeclaredField("lock").apply { isAccessible = true }.get(cache)
        account.session = true
        listConnectMachines = true
        val refresh = synchronized(monitor) {
            // Remove is paused after its registry write, at the cache dismissal.
            live.removeMachine("env-1")
            runBlocking { withTimeout(10_000) { while ("env-1" !in registry.removedIds()) delay(10) } }
            val refresh = async(Dispatchers.IO) { live.refreshConnect(throwing = true) }
            runBlocking { withTimeout(10_000) { while ("GET /v1/environments" !in requests) delay(10) } }
            // A negative check: given time, Connect still has not replaced the removal mark.
            val replaced = runBlocking { withTimeoutOrNull(500) { while ("env-1" in registry.removedIds()) delay(10) } }
            assertNull(replaced, "Connect waits for the removal to finish")
            refresh
        }
        refresh.await()
        // The removal finished, then Connect brought the machine back whole: both stores agree.
        val state = eventually { model.value.takeIf { it.machines.size == 1 } }
        assertEquals(registry.all().map { it.environmentId }, state.machines.map { it.id })
        assertNotNull(registry.machine("env-1")?.connectRoute)
        assertTrue("env-1" !in cache.dismissed())
    }
    @Test
    fun aDisconnectDuringAPairingAgainIsNeverUndone(): Unit = runBlocking {
        val other = minisServer()
        try {
            val cache = FleetCache(File(dir, "fleet"))
            val (live, model) = start(fleetCache = cache)
            eventually { model.value.takeIf { !it.isLoading } }
            val link = "${other.url("/").toString().trimEnd('/')}/#token=MNPQRSTUVWXY"
            live.pair(link, null)
            live.setConnectionEnabled(false, "env-2")
            val monitor = FleetCache::class.java.getDeclaredField("lock").apply { isAccessible = true }.get(cache)
            val (repair, disconnect) = synchronized(monitor) {
                // The pairing saved its enabled record and is paused at the cache, before adopting it.
                val repair = async(Dispatchers.IO) { live.pair(link, "env-2") }
                runBlocking { withTimeout(10_000) { while (registry.machine("env-2")?.enabled != true) delay(10) } }
                val disconnect = async(Dispatchers.IO) { live.setConnectionEnabled(false, "env-2") }
                // A negative check: given time, Disconnect still waits for the pairing.
                val written = runBlocking { withTimeoutOrNull(500) { while (registry.machine("env-2")?.enabled != false) delay(10) } }
                assertNull(written, "Disconnect waits for the pairing in progress")
                repair to disconnect
            }
            repair.await()
            disconnect.await()
            assertEquals(false, MachineRegistry(File(dir, "machines.json")).machine("env-2")?.enabled)
            assertEquals(false, withContext(live.engineDispatcher) { live.machines.getValue("env-2").record.enabled }, "the live machine agrees")
        } finally {
            other.shutdown()
        }
    }
    @Test
    fun aRosterReplyDuringARemovalNeverListsTheMachineAgain(): Unit = runBlocking {
        val rosterAsked = java.util.concurrent.CountDownLatch(1)
        val releaseRoster = java.util.concurrent.CountDownLatch(1)
        roster = {
            rosterAsked.countDown()
            releaseRoster.await(10, java.util.concurrent.TimeUnit.SECONDS)
            """{"hub":{"environmentId":"env-1","label":"M4"},"machines":[]}"""
        }
        val cache = FleetCache(File(dir, "fleet"))
        val (live, model) = start(fleetCache = cache)
        try {
            assertTrue(rosterAsked.await(10, java.util.concurrent.TimeUnit.SECONDS))
            eventually { model.value.takeIf { !it.isLoading && it.machines.size == 1 } }
            val monitor = FleetCache::class.java.getDeclaredField("lock").apply { isAccessible = true }.get(cache)
            synchronized(monitor) {
                // Remove is paused at its cache cleanup, with the live entry still present.
                live.removeMachine("env-1")
                runBlocking { withTimeout(10_000) { while (withContext(live.engineDispatcher) { "env-1" !in live.fleetRemoved }) delay(10) } }
                releaseRoster.countDown()
                // A negative check: given time, the roster reply does not list the machine again.
                val listed = runBlocking { withTimeoutOrNull(1_000) { while (withContext(live.engineDispatcher) { "env-1" !in live.fleetHome }) delay(10) } }
                assertNull(listed)
            }
            eventually { model.value.takeIf { it.machines.isEmpty() } }
            assertTrue("env-1" in registry.removedIds())
            assertEquals(emptySet(), withContext(live.engineDispatcher) { live.fleetHome.toSet() })
        } finally {
            releaseRoster.countDown()
        }
    }

    private val photo = OutgoingImage("img-1", "photo-1-1.jpg", byteArrayOf(-1, -40, -1, 1, 2, 3), byteArrayOf(9))

    @Test
    fun aThreadMessageUploadsThePhotoThenSendsItsPendingId() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val target = ChatTarget.Thread(ThreadRef("env-1", "thr_1"))
        val session = model.session(target)
        model.openSession(session)
        eventually { session.value.takeIf { it.isLoaded } }
        live.send("", listOf(photo), target)
        val ask = payloads("attachments.createUploadUrl").single()
        assertEquals("image", ask["type"]?.jsonPrimitive?.content)
        assertEquals("photo-1-1.jpg", ask["name"]?.jsonPrimitive?.content)
        assertEquals("image/jpeg", ask["mimeType"]?.jsonPrimitive?.content)
        assertEquals(photo.data.size, ask["sizeBytes"].int())
        val (path, body) = uploads.single()
        assertEquals("/api/attachments/upload/tok.sig", path)
        assertTrue(body.contentEquals(photo.data))
        val dispatch = payloads("orchestration.dispatchCommand").last { (it["type"] as? JsonPrimitive)?.content == "message.dispatch" }
        val attachment = (dispatch["attachments"] as kotlinx.serialization.json.JsonArray).single().jsonObject
        assertEquals("pending-abc", attachment["id"]?.jsonPrimitive?.content)
        assertEquals("image", attachment["type"]?.jsonPrimitive?.content)
        assertEquals(photo.data.size, attachment["sizeBytes"].int())
        // The local preview shows on the message until the machine echoes it.
        val pending = session.value.rows.mapNotNull { it.kind as? TranscriptRow.Kind.User }.last()
        assertEquals(UserMessageState.Sending, pending.state)
        assertTrue(pending.attachments.single().preview!!.contentEquals(byteArrayOf(9)))
        model.closeSession(session)
    }

    @Test
    fun aCoordinatorMessageCarriesThePendingId() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.projects.isNotEmpty() } }
        live.send("look", listOf(photo), ChatTarget.Project(ProjectRef("env-1", "proj_1")))
        val input = payloads("projects.coordinatorSend").single()
        assertEquals("look", input["prompt"]?.jsonPrimitive?.content)
        val attachment = (input["attachments"] as kotlinx.serialization.json.JsonArray).single().jsonObject
        assertEquals("pending-abc", attachment["id"]?.jsonPrimitive?.content)
        assertEquals(1, uploads.size)
    }

    @Test
    fun aFailedUploadSendsNothingAndDropsThePendingMessage() = runBlocking {
        refuseUploads = true
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val target = ChatTarget.Thread(ThreadRef("env-1", "thr_1"))
        val session = model.session(target)
        model.openSession(session)
        eventually { session.value.takeIf { it.isLoaded } }
        val error = runCatching { live.send("look", listOf(photo), target) }.exceptionOrNull()
        assertNotNull(error)
        assertTrue(payloads("orchestration.dispatchCommand").none { (it["type"] as? JsonPrimitive)?.content == "message.dispatch" })
        assertTrue(uploads.isEmpty())
        val chat = eventually { session.value.takeIf { it.lastError != null } }
        assertTrue(chat.rows.none { it.id.startsWith("pending:") })
        model.closeSession(session)
    }

    @Test
    fun photosTooLargeTogetherAreRefusedBeforeAnythingIsSent() = runBlocking {
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val big = OutgoingImage("big", "big.jpg", ByteArray(PhotoLimits.MAXIMUM_BYTES), byteArrayOf())
        val error = runCatching { live.send("", listOf(big, big, big), ChatTarget.Thread(ThreadRef("env-1", "thr_1"))) }.exceptionOrNull()
        assertEquals(PhotoLimits.TOO_LARGE_TOGETHER, error?.message)
        assertTrue(payloads("attachments.createUploadUrl").isEmpty())
    }

    @Test
    fun attachmentURLIsSignedByTheMachineOnTheSocketsRoute() = runBlocking {
        val (live, model) = start()
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        val shown = TranscriptAttachment("thr-1-abc", "a.jpg", "image/jpeg", isImage = true)
        val url = live.attachmentURL(shown, "env-1")
        assertEquals(base.trimEnd('/') + "/api/assets/tok.sig", url)
        val resource = payloads("assets.createUrl").single()["resource"]!!.jsonObject
        assertEquals("attachment", resource["_tag"]?.jsonPrimitive?.content)
        assertEquals("thr-1-abc", resource["attachmentId"]?.jsonPrimitive?.content)
        assertEquals("a.jpg", resource["fileName"]?.jsonPrimitive?.content)
        assertEquals("inline", resource["disposition"]?.jsonPrimitive?.content)
        assertNull(live.attachmentURL(shown, "env-unknown"))
    }

    @Test
    fun relativeAssetPathsStayOnTheMachinesOrigin() {
        assertEquals("http://192.168.1.20:8319/api/assets/t", resolveRelative("http://192.168.1.20:8319/", "/api/assets/t"))
        assertEquals("https://t.example/api/assets/t", resolveRelative("https://t.example/some/path/", "/api/assets/t"))
        assertNull(resolveRelative("https://t.example/", "//evil.example/x"))
        assertNull(resolveRelative("https://t.example/", "https://evil.example/x"))
        assertNull(resolveRelative("https://t.example/", "/\\evil.example/x"))
    }

    // Older history, archived links, coordinator models and Percy

    private val threadFixture: JsonObject get() = TestData.json("threadStreamItem.snapshot.json").jsonObject
    private val firstRow: JsonElement get() = (threadFixture.getValue("projection").jsonObject.getValue("visibleTurnItems") as kotlinx.serialization.json.JsonArray).first()

    /** thr_1 with its first row left out of the window and a cursor for it. */
    private fun boundedWithoutFirstRow(): String {
        val projection = threadFixture.getValue("projection").jsonObject
        val window = JsonObject(projection + mapOf("visibleTurnItems" to kotlinx.serialization.json.JsonArray(emptyList()), "turnItems" to kotlinx.serialization.json.JsonArray(emptyList())))
        return JsonObject(
            mapOf(
                "snapshotSequence" to JsonPrimitive(99),
                "projection" to window,
                "historyCursor" to JsonPrimitive("c1"),
                "hasMoreHistory" to JsonPrimitive(true),
                "latestLocalTurnOrdinal" to kotlinx.serialization.json.JsonNull,
            ),
        ).toString()
    }

    private val lastPage: String get() = """{"snapshotSequence":99,"items":[$firstRow],"nextCursor":null,"hasMoreHistory":false}"""

    @Test
    fun aBoundedThreadPagesItsOlderHistoryFromTheMachine() = runBlocking {
        boundedThread = boundedWithoutFirstRow()
        historyPages["c1"] = lastPage
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val session = model.session(ChatTarget.Thread(ThreadRef("env-1", "thr_1")))
        model.openSession(session)
        // The window and the live events, without the older row; the machine has more.
        val window = eventually { session.value.takeIf { it.isLoaded && it.rows.map { r -> r.id } == listOf("thr_1/ti_asst") } }
        assertTrue(window.hasMoreHistory)
        assertFalse("GET /api/orchestration/threads/thr_1" in requests)

        live.loadEarlier(session)
        val full = eventually { session.value.takeIf { it.rows.map { r -> r.id } == listOf("thr_1/ti_1", "thr_1/ti_asst") } }
        assertFalse(full.hasMoreHistory)
        assertFalse(full.loadingEarlier)
        assertEquals(listOf("history c1"), requests.filter { it.startsWith("history") })
        // Nothing more to ask for: a second tap sends nothing.
        live.loadEarlier(session)
        delay(200)
        assertEquals(1, requests.count { it.startsWith("history") })
        model.closeSession(session)
    }

    @Test
    fun aFailedHistoryPageCanBeAskedForAgain() = runBlocking {
        boundedThread = boundedWithoutFirstRow()
        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val session = model.session(ChatTarget.Thread(ThreadRef("env-1", "thr_1")))
        model.openSession(session)
        // The window and its live events first, so the rows below are only the window's.
        eventually { session.value.takeIf { it.hasMoreHistory && it.rows.map { r -> r.id } == listOf("thr_1/ti_asst") } }
        live.loadEarlier(session)
        val failed = eventually { session.value.takeIf { it.earlierError != null } }
        assertTrue(failed.hasMoreHistory)
        assertEquals(listOf("thr_1/ti_asst"), failed.rows.map { it.id })

        historyPages["c1"] = lastPage
        live.loadEarlier(session)
        val loaded = eventually { session.value.takeIf { it.rows.size == 2 } }
        assertNull(loaded.earlierError)
        assertEquals(listOf("history c1", "history c1"), requests.filter { it.startsWith("history") })
        model.closeSession(session)
    }

    @Test
    fun theMachinesOwnNotFoundMeansTheThreadIsGone() = runBlocking {
        val (_, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
        val session = model.session(ChatTarget.Thread(ThreadRef("env-1", "thr_gone")))
        model.openSession(session)
        eventually { session.value.takeIf { it.loadError != null && it.rows.isEmpty() } }
        eventually { requests.takeIf { "GET /api/orchestration/threads/thr_gone/bounded" in it } }
        // A structured not-found never falls back to the full snapshot.
        assertFalse("GET /api/orchestration/threads/thr_gone" in requests)
        model.closeSession(session)
    }

    private val archivedThread: String
        get() {
            val shell = TestData.json("shellStreamItem.snapshot.json").jsonObject.getValue("snapshot").jsonObject
            val thread = (shell.getValue("threads") as kotlinx.serialization.json.JsonArray).first().jsonObject
            return JsonObject(thread + mapOf("id" to JsonPrimitive("thr_old"), "title" to JsonPrimitive("Old release notes"), "archivedAt" to JsonPrimitive("2026-10-19T06:00:00.000Z"))).toString()
        }

    @Test
    fun aLinkToAnArchivedThreadOpensItAfterTheLiveListsMissIt() = runBlocking {
        answers["orchestration.getArchivedShellSnapshot"] =
            """{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"OrchestrationGetSnapshotError","message":"Not now."}}]}"""
        val (_, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() && !it.isLoading } }
        // A machine that cannot answer is skipped and the link stays honest.
        val error = runCatching { model.openThreadLink("thr_old", "env-1", origin = "env-1") }.exceptionOrNull()
        assertIs<SyncError.SendBlocked>(error)

        answers.remove("orchestration.getArchivedShellSnapshot")
        values["orchestration.getArchivedShellSnapshot"] = """{"schemaVersion":2,"snapshotSequence":43,"projects":[],"threads":[$archivedThread]}"""
        assertEquals(ThreadRef("env-1", "thr_old"), model.openThreadLink("thr_old", "env-1", origin = "env-1"))
        // A thread the live list holds never asks for the archived ones.
        val asked = payloads("orchestration.getArchivedShellSnapshot").size
        assertEquals(ThreadRef("env-1", "thr_1"), model.openThreadLink("thr_1", null, origin = "env-1"))
        assertEquals(asked, payloads("orchestration.getArchivedShellSnapshot").size)
    }

    /** The fixture shell with the project's coordinator on a saved model. */
    private fun shellWithCoordinatorModel(): String {
        val snapshot = TestData.json("shellStreamItem.snapshot.json").jsonObject.getValue("snapshot").jsonObject
        val projects = (snapshot.getValue("projects") as kotlinx.serialization.json.JsonArray).map { element ->
            val project = element.jsonObject
            val settings = project["workspaceSettings"] as? JsonObject ?: JsonObject(emptyMap())
            val selection = WireJson.parseToJsonElement("""{"instanceId":"claudeAgent","model":"claude-opus-5-5"}""")
            JsonObject(project + ("workspaceSettings" to JsonObject(settings + ("coordinatorModelSelection" to selection))))
        }
        return JsonObject(snapshot + ("projects" to kotlinx.serialization.json.JsonArray(projects))).toString()
    }

    @Test
    fun aCoordinatorChatShowsItsModelAndChangesItThroughProjectSettings() = runBlocking {
        shellJson = shellWithCoordinatorModel()
        answers["projects.workspaceRead"] = success("""{"settings":{"revision":3,"coordinatorModelSelection":{"instanceId":"claudeAgent","model":"claude-opus-5-5"}}}""")
        answers["projects.mutate"] = success(firstProject)
        val (live, model) = start()
        eventually { model.value.takeIf { it.projects.isNotEmpty() } }
        val project = ProjectRef("env-1", "proj_1")
        val session = model.session(ChatTarget.Project(project))
        model.openSession(session, startingCoordinator = false)
        val chat = eventually { session.value.takeIf { it.coordinatorModel != null && it.canEditCoordinatorModel } }
        assertTrue(chat.coordinatorModel!!.startsWith("claude-opus-5-5"))

        val draft = live.loadProjectSettings(project)
        val sonnet = ModelChoice("claudeAgent", "Claude Code", "claude-sonnet-5-5", "Sonnet 5.5")
        live.saveProjectSettings(draft.copy(pickedCoordinator = sonnet), project)
        val selection = payloads("projects.mutate").single().getValue("workspaceSettings").jsonObject.getValue("coordinatorModelSelection").jsonObject
        assertEquals("claude-sonnet-5-5", selection["model"]?.jsonPrimitive?.content)
        assertEquals("claudeAgent", selection["instanceId"]?.jsonPrimitive?.content)

        // The machine announces the project with its new coordinator model; the thread row is
        // unchanged, and the open chat follows anyway.
        val updated = WireJson.parseToJsonElement(shellWithCoordinatorModel()).jsonObject.getValue("projects")
            .let { it as kotlinx.serialization.json.JsonArray }.first { it.jsonObject["id"]?.jsonPrimitive?.content == "proj_1" }.jsonObject
        val settings = updated.getValue("workspaceSettings").jsonObject +
            ("coordinatorModelSelection" to WireJson.parseToJsonElement("""{"instanceId":"claudeAgent","model":"claude-sonnet-5-5"}"""))
        val event = JsonObject(mapOf("kind" to JsonPrimitive("project.updated"), "sequence" to JsonPrimitive(43), "project" to JsonObject(updated + ("workspaceSettings" to JsonObject(settings)))))
        val (peer, id) = eventually { shellStreams.lastOrNull() }
        peer.push(id, "[$event]")
        eventually { session.value.takeIf { it.coordinatorModel?.startsWith("claude-sonnet-5-5") == true } }
        model.closeSession(session)
    }

    @Test
    fun aReadOnlyPairingShowsTheCoordinatorModelWithoutAPicker() = runBlocking {
        tokenPermissions = listOf("orchestration:read")
        shellJson = shellWithCoordinatorModel()
        val (_, model) = start()
        eventually { model.value.takeIf { it.projects.isNotEmpty() } }
        val session = model.session(ChatTarget.Project(ProjectRef("env-1", "proj_1")))
        model.openSession(session, startingCoordinator = false)
        val chat = eventually { session.value.takeIf { it.coordinatorModel != null && it.machineOnline } }
        assertFalse(chat.canEditCoordinatorModel)
        model.closeSession(session)
    }

    @Test
    fun percyIsSetUpOnTheMachineOnceEveryMachineHasAnswered() = runBlocking {
        configExtra = ""","settings":{"aideEnabled":true}"""
        values["projects.createNew"] = """{"projectId":"proj_percy","workspaceRoot":"/tmp/percy"}"""
        val (live, model) = start()
        eventually { model.value.takeIf { it.projects.isNotEmpty() && it.aideEnabled && !it.isLoading } }
        val ref = live.setupAide()
        assertEquals(ProjectRef("env-1", "proj_percy"), ref)
        val input = payloads("projects.createNew").single()
        assertEquals("Percy", input["name"]?.jsonPrimitive?.content)
        assertEquals("personal", input["kind"]?.jsonPrimitive?.content)
    }

    @Test
    fun percyIsNotSetUpWhileNoMachineIsOnline() = runBlocking {
        configExtra = ""","settings":{"aideEnabled":true}"""
        // The pairing was revoked, so the machine never comes online and may still hold Percy.
        revoked = true
        val (live, model) = start()
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.NeedsRepair } }
        val error = runCatching { live.setupAide() }.exceptionOrNull()
        assertIs<SyncError.NoMachineConnected>(error)
        assertTrue(payloads("projects.createNew").isEmpty())
    }

    @Test
    fun deviceStateFollowsTheSocketAndTicketsReachTheHub() = runBlocking {
        deviceState = """{"hosts":[{"id":"local","kind":"local","label":"M4"}],"devices":[{"hostId":"local","id":"emulator-5554","platform":"android","name":"Pixel 9","version":"Android 16"}],"sessions":[{"threadId":"thr_1","hostId":"local","deviceId":"emulator-5554","platform":"android"}],"hostStatus":"ready"}"""
        val (live, model) = start()
        val devices = eventually { model.value.devices["env-1"]?.takeIf { it.sessions.isNotEmpty() } }
        assertEquals(DeviceSupport.Available, devices.support)
        assertEquals("Pixel 9", devices.sessions.single().name)
        assertEquals(listOf("Pixel 9"), model.value.deviceSessions(ThreadRef("env-1", "thr_1")).map { it.name })
        val access = live.deviceHubAccess("env-1", "local")
        assertEquals(base.trimEnd('/') + "/api/device-hub", access.httpBase)
        assertEquals("tk.sig", access.query["wsTicket"])
        assertEquals("local", access.query["hostId"])
    }

    @Test
    fun aServerWithoutDevicesSaysSoAndRefusesAccess() = runBlocking {
        val (live, model) = start()
        val devices = eventually { model.value.devices["env-1"] }
        assertEquals(MachineDevices.UNSUPPORTED_MESSAGE, devices.support.message)
        val error = runCatching { live.deviceHubAccess("env-1", "local") }.exceptionOrNull()
        assertEquals(MachineDevices.UNSUPPORTED_MESSAGE, error?.message)
        // It keeps asking with backoff, so a server updated in place starts answering.
        eventually { calls.count { it.first == "subscribeDeviceState" }.takeIf { it >= 2 } }
        Unit
    }

    @Test
    fun aReconnectToAServerWithoutDevicesDropsTheOldList() = runBlocking {
        deviceState = """{"devices":[{"hostId":"local","id":"emulator-5554","platform":"android","name":"Pixel 9"}],"sessions":[{"threadId":"thr_1","hostId":"local","deviceId":"emulator-5554","platform":"android"}],"hubBasePath":"/old-hub"}"""
        val (_, model) = start()
        eventually { model.value.devices["env-1"]?.takeIf { it.sessions.isNotEmpty() } }
        // The machine comes back on a build without device support.
        deviceState = null
        peers.first().socket?.close(1001, "going away")
        val devices = eventually { model.value.devices["env-1"]?.takeIf { it.support.message != null } }
        assertEquals(MachineDevices.UNSUPPORTED_MESSAGE, devices.support.message)
        assertTrue(devices.sessions.isEmpty())
        assertEquals(MachineDevices.DEFAULT_HUB_PATH, devices.hubPath)
    }

    @Test
    fun aPairingThatMayNotReadDevicesStopsAsking() = runBlocking {
        refuseDevices = true
        val (_, model) = start()
        val devices = eventually { model.value.devices["env-1"] }
        assertEquals(MachineDevices.NOT_ALLOWED_MESSAGE, devices.support.message)
        delay(400)
        assertEquals(1, calls.count { it.first == "subscribeDeviceState" })
    }

    @Test
    fun threadSnapshotCacheHydratesWarmReopenAndColdRestartWith304Revalidation(): Unit = runBlocking {
        boundedThread = JsonObject(
            mapOf(
                "snapshotSequence" to JsonPrimitive(99),
                "projection" to threadFixture.getValue("projection").jsonObject,
                "historyCursor" to JsonPrimitive("c1"),
                "hasMoreHistory" to JsonPrimitive(true),
                "latestLocalTurnOrdinal" to kotlinx.serialization.json.JsonNull,
            ),
        ).toString()
        subscribeThreadChunk = """[{"kind":"synchronized"}]"""
        boundedThreadEtag = """W/"thr-1-seq-42""""
        val cacheDir = File(dir, "thread-snapshots")
        val cache = ThreadSnapshotCache(cacheDir)
        val (live1, model1) = start(threadSnapshotCache = cache)
        eventually { model1.value.takeIf { it.recentThreads.isNotEmpty() } }

        val target = ChatTarget.Thread(ThreadRef("env-1", "thr_1"))
        val session1 = model1.session(target)
        model1.openSession(session1)
        val firstOpen = eventually { session1.value.takeIf { it.isLoaded && !it.isStale && it.rows.isNotEmpty() } }
        val expectedRows = firstOpen.rows
        // Disk write runs asynchronously on Dispatchers.IO; wait for it to flush.
        eventually { ThreadSnapshotCache(cacheDir).read("env-1", "thr_1") }
        assertEquals(listOf<String?>(null), boundedIfNoneMatch.toList())

        // Close and reopen in the same engine (warm RAM LRU hit + 304 Not Modified revalidation).
        model1.closeSession(session1)
        val session2 = model1.session(target)
        model1.openSession(session2)
        val warmReopen = eventually { session2.value.takeIf { it.isLoaded && !it.isStale && boundedIfNoneMatch.size >= 2 } }
        assertEquals(expectedRows, warmReopen.rows)
        assertEquals("""W/"thr-1-seq-42"""", boundedIfNoneMatch[1])
        model1.closeSession(session2)
        live1.shutdown()

        // Cold restart with a fresh cache pointed at the same directory: disk hydrates immediately
        // and revalidates with If-None-Match -> 304 Not Modified.
        val (_, model2) = start(threadSnapshotCache = ThreadSnapshotCache(cacheDir))
        eventually { model2.value.takeIf { it.recentThreads.isNotEmpty() } }
        val session3 = model2.session(target)
        model2.openSession(session3)
        val coldDiskOpen = eventually { session3.value.takeIf { it.isLoaded && !it.isStale && boundedIfNoneMatch.size >= 3 } }
        assertEquals(expectedRows, coldDiskOpen.rows)
        assertEquals("""W/"thr-1-seq-42"""", boundedIfNoneMatch[2])
        model2.closeSession(session3)
    }

    @Test
    fun delayedOlderHttpSnapshotNeverRollsBackNewerStreamStateOrOverwritesCache(): Unit = runBlocking {
        // Stale seq 10 snapshot held on HTTP until WS has already delivered seq 105 on a quiet socket.
        val projection = threadFixture.getValue("projection").jsonObject
        val staleWindow = JsonObject(
            projection + mapOf(
                "visibleTurnItems" to kotlinx.serialization.json.JsonArray(emptyList()),
                "turnItems" to kotlinx.serialization.json.JsonArray(emptyList()),
            ),
        )
        boundedThread = JsonObject(
            mapOf(
                "snapshotSequence" to JsonPrimitive(10),
                "projection" to staleWindow,
                "hasMoreHistory" to JsonPrimitive(false),
            ),
        ).toString()
        boundedThreadEtag = """W/"thr-1-seq-10""""
        val httpGate = java.util.concurrent.CountDownLatch(1)
        boundedThreadLatch = httpGate

        val freshSnapshot = JsonObject(
            mapOf(
                "kind" to JsonPrimitive("snapshot"),
                "snapshotSequence" to JsonPrimitive(105),
                "projection" to projection,
            ),
        )
        subscribeThreadChunk = """[$freshSnapshot,{"kind":"synchronized"}]"""

        val cacheDir = File(dir, "stale-guard-cache")
        val cache = ThreadSnapshotCache(cacheDir)
        val (live, model) = start(threadSnapshotCache = cache)
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }

        val target = ChatTarget.Thread(ThreadRef("env-1", "thr_1"))
        val session = model.session(target)
        model.openSession(session)

        // Wait for WS seq 105 snapshot to arrive (after the 300ms seed wait window) while HTTP is still blocked.
        val fromWs = eventually { session.value.takeIf { it.isLoaded && !it.isStale && it.rows.map { r -> r.id } == listOf("thr_1/ti_1") } }
        assertEquals(listOf("thr_1/ti_1"), fromWs.rows.map { it.id })

        // Now release the delayed HTTP seq 10 response.
        httpGate.countDown()
        eventually { boundedIfNoneMatch.takeIf { it.isNotEmpty() } }
        delay(250)

        // Live seq 105 rows must NOT be rolled back to stale empty seq 10, and stale seq 10 must NOT overwrite disk cache.
        assertEquals(listOf("thr_1/ti_1"), session.value.rows.map { it.id })
        assertNull(ThreadSnapshotCache(cacheDir).read("env-1", "thr_1"))
        model.closeSession(session)
        live.shutdown()
    }

    @Test
    fun untaggedLegacy404FallsThroughToStreamWithoutEvictingState(): Unit = runBlocking {
        // Older server / proxy returns plain untagged 404 on both /bounded and legacy /threads/{id}.
        boundedThread = null
        legacyThreadStatus = 404
        val freshSnapshot = JsonObject(
            mapOf(
                "kind" to JsonPrimitive("snapshot"),
                "snapshotSequence" to JsonPrimitive(105),
                "projection" to threadFixture.getValue("projection").jsonObject,
            ),
        )
        subscribeThreadChunk = """[$freshSnapshot,{"kind":"synchronized"}]"""

        val (live, model) = start()
        eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }

        val session = model.session(ChatTarget.Thread(ThreadRef("env-1", "thr_1")))
        model.openSession(session)

        // Both HTTP routes returned untagged 404; WS still populates the thread and no "no longer on" error appears.
        val loaded = eventually { session.value.takeIf { it.isLoaded && !it.isStale && it.rows.map { r -> r.id } == listOf("thr_1/ti_1") } }
        assertNull(loaded.loadError)
        assertTrue("GET /api/orchestration/threads/thr_1/bounded" in requests)
        assertTrue("GET /api/orchestration/threads/thr_1" in requests)
        model.closeSession(session)
        live.shutdown()
    }

    @Test
    fun reconnectReplacesInFlightSeedAndRetriesHttpRevalidation(): Unit = runBlocking {
        val projection = threadFixture.getValue("projection").jsonObject
        val freshBoundedBody = JsonObject(
            mapOf(
                "snapshotSequence" to JsonPrimitive(108),
                "projection" to projection,
                "hasMoreHistory" to JsonPrimitive(false),
            ),
        ).toString()
        val firstEntered = java.util.concurrent.CountDownLatch(1)
        val releaseFirst = java.util.concurrent.CountDownLatch(1)
        val attempts = java.util.concurrent.atomic.AtomicInteger(0)

        boundedThreadHandler = { _ ->
            when (attempts.incrementAndGet()) {
                1 -> {
                    firstEntered.countDown()
                    releaseFirst.await(10, java.util.concurrent.TimeUnit.SECONDS)
                    MockResponse().setResponseCode(500)
                }
                else -> json(freshBoundedBody).setHeader("ETag", """W/"thr-1-seq-108"""")
            }
        }
        // Keep the WS stream idle (not yet synchronized) so HTTP revalidation drives the snapshot on reconnect.
        subscribeThreadChunk = "[]"

        val (live, model) = start()
        try {
            eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
            val session = model.session(ChatTarget.Thread(ThreadRef("env-1", "thr_1")))
            model.openSession(session)

            // Wait for generation 0's HTTP seed to enter the server and stall while WS connects.
            assertTrue(firstEntered.await(5, java.util.concurrent.TimeUnit.SECONDS))
            eventually { peers.takeIf { it.isNotEmpty() } }

            // Force a socket reconnect while generation 0's HTTP seed is still in flight.
            // Generation 1 must NOT reuse generation 0's hung seed: it must cancel/replace it
            // and issue a fresh HTTP request that populates the thread even before attempt 1 releases.
            peers.first().socket?.close(1001, "reconnect")
            val loaded = eventually { session.value.takeIf { it.isLoaded && !it.isStale && it.rows.map { r -> r.id } == listOf("thr_1/ti_1") } }
            assertEquals(listOf("thr_1/ti_1"), loaded.rows.map { it.id })
            assertTrue(attempts.get() >= 2, "Expected reconnect to launch a new HTTP seed attempt, got ${attempts.get()}")
            model.closeSession(session)
        } finally {
            releaseFirst.countDown()
            live.shutdown()
        }
    }

    @Test
    fun warmCacheReconnectOnMarkerlessHostReplacesInFlightSeedAndRevalidates(): Unit = runBlocking {
        // Host omits threadResumeCompletionMarker (default configExtra = "").
        // Pre-populate disk cache with an older projection (seq 42, empty turn items) so
        // sync.begin(awaitsMarker = false) immediately marks isSynchronized = true on open.
        val fullProjection = threadFixture.getValue("projection").jsonObject
        val cachedProjection = JsonObject(
            fullProjection + mapOf(
                "visibleTurnItems" to kotlinx.serialization.json.JsonArray(emptyList()),
                "turnItems" to kotlinx.serialization.json.JsonArray(emptyList()),
            ),
        )
        val cachedSnapshot = com.specwithcode.wire.WireJson.decodeFromString(
            com.specwithcode.wire.ThreadSnapshot.serializer(),
            JsonObject(
                mapOf(
                    "snapshotSequence" to JsonPrimitive(42),
                    "projection" to cachedProjection,
                    "hasMoreHistory" to JsonPrimitive(false),
                ),
            ).toString(),
        )
        val cacheDir = File(dir, "markerless-warm-reconnect-cache")
        val cache = ThreadSnapshotCache(cacheDir)
        cache.save("env-1", "thr_1", cachedSnapshot, """W/"thr-1-seq-42"""")

        val freshBoundedBody = JsonObject(
            mapOf(
                "snapshotSequence" to JsonPrimitive(110),
                "projection" to fullProjection,
                "hasMoreHistory" to JsonPrimitive(false),
            ),
        ).toString()
        val firstEntered = java.util.concurrent.CountDownLatch(1)
        val releaseFirst = java.util.concurrent.CountDownLatch(1)
        val attempts = java.util.concurrent.atomic.AtomicInteger(0)

        boundedThreadHandler = { _ ->
            when (attempts.incrementAndGet()) {
                1 -> {
                    firstEntered.countDown()
                    releaseFirst.await(10, java.util.concurrent.TimeUnit.SECONDS)
                    MockResponse().setResponseCode(500)
                }
                else -> json(freshBoundedBody).setHeader("ETag", """W/"thr-1-seq-110"""")
            }
        }
        // Markerless socket resumes with no deltas after the cached sequence.
        subscribeThreadChunk = "[]"

        val (live, model) = start(threadSnapshotCache = cache)
        try {
            eventually { model.value.takeIf { it.recentThreads.isNotEmpty() } }
            val session = model.session(ChatTarget.Thread(ThreadRef("env-1", "thr_1")))
            model.openSession(session)

            // Wait for generation 0's HTTP seed to enter the server while the warm disk cache is
            // already hydrated and the markerless WS has connected.
            assertTrue(firstEntered.await(5, java.util.concurrent.TimeUnit.SECONDS))
            eventually { peers.takeIf { it.isNotEmpty() } }
            eventually { session.value.takeIf { it.isLoaded } }

            // Reconnect while generation 0's HTTP seed is still active. Even though sync.begin
            // marked isSynchronized = true from the cached resumeSequence on this markerless host,
            // generation 1 must replace the stale in-flight seed and apply seq 110.
            peers.first().socket?.close(1001, "reconnect")
            val revalidated = eventually {
                session.value.takeIf { it.isLoaded && !it.isStale && it.rows.map { r -> r.id } == listOf("thr_1/ti_1") }
            }
            assertEquals(listOf("thr_1/ti_1"), revalidated.rows.map { it.id })
            assertTrue(attempts.get() >= 2, "Expected reconnect on markerless host to launch a new HTTP seed attempt, got ${attempts.get()}")
            model.closeSession(session)
        } finally {
            releaseFirst.countDown()
            live.shutdown()
        }
    }
}
