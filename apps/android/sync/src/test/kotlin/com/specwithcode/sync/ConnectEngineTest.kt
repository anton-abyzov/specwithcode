package com.specwithcode.sync

import com.specwithcode.transport.ConnectConfig
import com.specwithcode.transport.InMemoryCredentialStore
import com.specwithcode.transport.InMemoryDpopKeyStore
import com.specwithcode.transport.MachineConnection
import com.specwithcode.transport.MachineCredential
import com.specwithcode.transport.MachineHttp
import com.specwithcode.transport.MachineRegistry
import com.specwithcode.transport.MachineRoute
import com.specwithcode.transport.RetryPolicy
import com.specwithcode.wire.WireJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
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
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Connect's account calls, push registration and device approval, against one MockWebServer that
 * plays both the relay (`/v1/...`) and a directly paired machine.
 */
class ConnectEngineTest {
    private val server = MockWebServer()
    private val requests = CopyOnWriteArrayList<Pair<String, String>>()
    private lateinit var base: String
    private lateinit var dir: File
    private var engine: LiveEngine? = null

    @Volatile private var ticket: () -> MockResponse = { json("""{"ticket":"tk.sig","expiresAt":"2099-01-01T00:00:00.000Z"}""") }
    @Volatile private var phones = """{"phones":[]}"""
    @Volatile private var removal = """{"removed":true,"current":false}"""
    private val deletionFailures = AtomicInteger(0)
    @Volatile private var deletionStatus = 200
    @Volatile private var devicesList = """{"health":"ok","canApprove":true,"pending":[{"id":"r1","label":"iPad","shortId":"7KQ2"}]}"""
    @Volatile private var environments: () -> MockResponse = { json("""{"environments":[]}""") }
    @Volatile private var registerStatus = 200
    private val subjects = InMemoryConnectSubjectStore()
    private val signedOutCalls = AtomicInteger(0)
    @Volatile private var approve = """{"status":"approved","device":{"label":"iPad","shortId":"7KQ2"}}"""

    private fun json(body: String, status: Int = 200) =
        MockResponse().setResponseCode(status).setHeader("Content-Type", "application/json").setBody(body)

    private val descriptor =
        """{"environmentId":"env-1","label":"M4","platform":{"os":"darwin","arch":"arm64"},"serverVersion":"1.0.0","orchestrationProtocolVersion":2,"capabilities":{"connectionProbe":true}}"""

    @Before
    fun setUp() {
        dir = Files.createTempDirectory("connect-engine").toFile()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val path = request.requestUrl!!.encodedPath
                requests += "${request.method} $path" to request.body.readUtf8()
                return when {
                    path == "/.well-known/studio/environment" -> json(descriptor)
                    path == "/api/auth/websocket-ticket" -> ticket()
                    path == "/api/auth/session" -> json("""{"authenticated":true,"scopes":[]}""")
                    path == "/api/orchestration/shell" -> json(TestData.json("shellStreamItem.snapshot.json").jsonObject.getValue("snapshot").toString())
                    path == "/api/auth/connect-devices/list" -> json(devicesList)
                    path == "/api/auth/connect-devices/approve" -> json(approve)
                    path == "/ws" -> MockResponse().withWebSocketUpgrade(MachineSocket())
                    path == "/v1/client/dpop-token" -> json("""{"access_token":"relay-tok","token_type":"DPoP","expires_in":300}""")
                    path == "/v1/environments" -> environments()
                    path == "/v1/mobile/devices" -> json("{}", registerStatus)
                    path.startsWith("/v1/mobile/devices/") -> json("{}")
                    path == "/v1/client/phones" -> json(phones)
                    path.startsWith("/v1/client/phones/") -> json(removal)
                    path == "/v1/client/account" -> if (deletionFailures.getAndDecrement() > 0) {
                        json("""{"code":"internal","reason":"upstream_unavailable"}""", 500)
                    } else if (deletionStatus != 200) {
                        json("""{"code":"forbidden"}""", deletionStatus)
                    } else {
                        json("""{"deleted":true,"environmentCount":2}""")
                    }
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

    /** Answers the RPCs the engine sends on connect. */
    private inner class MachineSocket : WebSocketListener() {
        override fun onMessage(webSocket: WebSocket, text: String) {
            val element = WireJson.parseToJsonElement(text)
            val messages = if (element is kotlinx.serialization.json.JsonArray) element.map { it.jsonObject } else listOf(element.jsonObject)
            for (message in messages) {
                when (message["_tag"]?.jsonPrimitive?.content) {
                    "Ping" -> webSocket.send("""{"_tag":"Pong"}""")
                    "Request" -> {
                        val id = message.getValue("id").jsonPrimitive.content
                        when (message.getValue("tag").jsonPrimitive.content) {
                            "server.getConfig" -> exit(webSocket, id, """{"environment":$descriptor,"providers":[]}""")
                            "orchestration.subscribeShell" ->
                                webSocket.send("""{"_tag":"Chunk","requestId":"$id","values":[{"kind":"synchronized"}]}""")
                            else -> exit(webSocket, id, "null")
                        }
                    }
                }
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }

        private fun exit(webSocket: WebSocket, id: String, value: String) {
            webSocket.send("""{"_tag":"Exit","requestId":"$id","exit":{"_tag":"Success","value":$value}}""")
        }
    }

    /** A signed-in account whose session JWT names `user_1`. */
    private class FakeAccount : ConnectAccount {
        @Volatile var session = true
        @Volatile var subject = "user_1"
        val events = CopyOnWriteArrayList<String>()

        override fun isSignedIn(): Boolean = session

        override suspend fun signIn() {
            session = true
        }

        override suspend fun signOut() {
            events += "signOut"
            session = false
        }

        override suspend fun sessionToken(refresh: Boolean): String? = if (session) jwt(subject) else null

        companion object {
            private fun part(text: String) = Base64.getUrlEncoder().withoutPadding().encodeToString(text.toByteArray())
            fun jwt(sub: String) = part("""{"alg":"RS256"}""") + "." + part("""{"sub":"$sub","aud":"studio-code-relay"}""") + ".sig"
        }
    }

    private lateinit var registry: MachineRegistry
    private val account = FakeAccount()

    private fun start(canReceivePushes: Boolean = true, paired: Boolean = true): Pair<LiveEngine, AppModel> = runBlocking {
        registry = MachineRegistry(File(dir, "machines.json"))
        val route = MachineRoute(base, base.replaceFirst("http", "ws"))
        if (paired) registry.recordPairing("env-1", "M4", route)
        val credentials = InMemoryCredentialStore().apply {
            save(MachineCredential("tok-1", Instant.now().plusSeconds(86_400), emptyList()), "env-1", route.address)
        }
        val http = MachineHttp()
        val connect = ConnectRuntime(
            ConnectConfig("pk_test_x", base.trimEnd('/')), account, InMemoryDpopKeyStore(), credentials, http, "device-1", "Pixel 9",
            device = ConnectDevice(
                label = "Pixel 9",
                androidApiLevel = 35,
                appVersion = "0.2.2",
                bundleId = "com.specwithcode.android",
                model = "Pixel 9",
                canReceivePushes = canReceivePushes,
            ),
            subjects = subjects,
            onSignedOut = { signedOutCalls.incrementAndGet() },
        )
        val configuration = MachineConnection.Configuration(retry = RetryPolicy(baseDelayMillis = 20, maxDelayMillis = 100), approvalRetryMillis = 50)
        val live = LiveEngine(registry, credentials, "Pixel 9", http = http, configuration = configuration, connect = connect)
        engine = live
        val model = AppModel(live)
        live.setActive(true)
        live to model
    }

    private suspend fun <T> eventually(timeoutMillis: Long = 10_000, check: () -> T?): T = withTimeout(timeoutMillis) {
        while (true) {
            check()?.let { return@withTimeout it }
            delay(20)
        }
        @Suppress("UNREACHABLE_CODE")
        error("unreachable")
    }

    private fun registrations(): List<JsonObject> =
        requests.filter { it.first == "POST /v1/mobile/devices" }.map { WireJson.parseToJsonElement(it.second).jsonObject }

    private fun JsonObject.text(key: String): String? = this[key]?.jsonPrimitive?.content

    @Test
    fun registersSignedInWithoutATokenThenWithOne() = runBlocking {
        val (live, _) = start()
        val first = eventually { registrations().firstOrNull() }
        assertEquals("device-1", first.text("deviceId"))
        assertEquals("android", first.text("platform"))
        assertEquals("35", first.text("androidApiLevel"))
        assertEquals("com.specwithcode.android", first.text("bundleId"))
        assertEquals("Pixel 9", first.text("model"))
        assertEquals("0.2.2", first.text("appVersion"))
        // The contract rejects iOS fields on an Android registration.
        for (key in listOf("iosMajorVersion", "apsEnvironment", "pushToStartToken", "pushToken")) assertFalse(key in first, key)
        val preferences = first.getValue("preferences").jsonObject
        assertEquals("false", preferences.text("notificationsEnabled"))
        assertEquals(
            setOf("notificationsEnabled", "liveActivitiesEnabled", "notifyOnApproval", "notifyOnInput", "notifyOnCompletion", "notifyOnFailure"),
            preferences.keys,
        )

        live.setPushToken("fcm-token-1")
        val second = eventually { registrations().getOrNull(1) }
        assertEquals("fcm-token-1", second.text("pushToken"))
        assertEquals("true", second.getValue("preferences").jsonObject.text("notificationsEnabled"))
        assertEquals("user_1", live.connect!!.push.userId)

        // The same token again is not sent again.
        live.setPushToken("fcm-token-1")
        live.connectRegisterThisPhone()
        assertEquals(2, registrations().size)
    }

    @Test
    fun theActivityCardIsAskedForWithATokenAndTheSwitchRegistersAgain() = runBlocking {
        val (live, _) = start()
        val first = eventually { registrations().firstOrNull() }
        // No token, no card.
        assertEquals("false", first.getValue("preferences").jsonObject.text("liveActivitiesEnabled"))
        live.setPushToken("fcm-token-1")
        val second = eventually { registrations().getOrNull(1) }
        assertEquals("true", second.getValue("preferences").jsonObject.text("liveActivitiesEnabled"))

        live.connectSetActivityEnabled(false)
        val third = eventually { registrations().getOrNull(2) }
        assertEquals("false", third.getValue("preferences").jsonObject.text("liveActivitiesEnabled"))
        // Alerts stay on.
        assertEquals("true", third.getValue("preferences").jsonObject.text("notificationsEnabled"))
        assertEquals("fcm-token-1", third.text("pushToken"))
        // The same choice again sends nothing.
        live.connectSetActivityEnabled(false)
        live.connectRegisterThisPhone()
        assertEquals(3, registrations().size)
    }

    @Test
    fun aBuildWithoutPushRegistersWithoutAToken() = runBlocking {
        val (live, _) = start(canReceivePushes = false)
        eventually { registrations().firstOrNull() }
        live.setPushToken("fcm-token-1")
        live.connectRegisterThisPhone()
        assertEquals(1, registrations().size)
        assertNull(registrations().single().text("pushToken"))
    }

    @Test
    fun signingOutUnregistersBeforeTheSessionEnds() = runBlocking {
        val (live, _) = start()
        eventually { registrations().firstOrNull() }
        assertEquals("user_1", live.connectAlertAccount()?.userId)
        val before = requests.size
        live.connectSignOut()
        assertTrue(requests.drop(before).any { it.first == "DELETE /v1/mobile/devices/device-1" })
        assertEquals(listOf("signOut"), account.events)
        assertFalse(account.session)
        assertNull(live.connect!!.push.userId)
        // An alert queued for the account that left is not shown.
        assertNull(live.connectAlertAccount())

        // Another account signs in: alerts are checked against its id, not the old one.
        account.subject = "user_2"
        account.session = true
        live.connectRegisterThisPhone()
        assertEquals("user_2", live.connect!!.push.userId)
    }

    @Test
    fun turningNotificationsOffClearsTheTokenOnTheRelay() = runBlocking {
        val (live, _) = start()
        live.setPushToken("fcm-token-1")
        eventually { registrations().firstOrNull { it.text("pushToken") == "fcm-token-1" } }
        val before = requests.size
        live.setPushToken(null)
        eventually { registrations().lastOrNull()?.takeIf { it.text("pushToken") == null && requests.size > before } }
        // The relay keeps an old token when a registration has none, so the row goes first.
        val after = requests.drop(before).map { it.first }
        assertEquals(listOf("DELETE /v1/mobile/devices/device-1", "POST /v1/mobile/devices"), after.filter { "/v1/mobile/devices" in it })
    }

    @Test
    fun nothingRegistersWhileSigningOutAndAColdStartStillUnregisters() = runBlocking {
        account.session = false
        val (live, _) = start()
        account.session = true
        // This process never registered, yet an earlier one may have: sign-out still asks.
        live.connectBeforeSignOut()
        assertTrue(requests.any { it.first == "DELETE /v1/mobile/devices/device-1" })
        val before = registrations().size
        live.setPushToken("fcm-token-late")
        live.connectRegisterThisPhone()
        assertEquals(before, registrations().size)
        live.connectAfterSignOut()
        live.connectRegisterThisPhone()
        assertEquals(before + 1, registrations().size)
    }

    @Test
    fun signingInAgainShowsTheNewShortId() = runBlocking {
        val (live, model) = start()
        eventually { model.value.thisPhoneShortId }
        live.connectSignOut()
        assertNull(model.value.thisPhoneShortId)
        account.session = true
        live.refreshConnect()
        assertNotNull(model.value.thisPhoneShortId)
        Unit
    }

    @Test
    fun aTokenWhoseAnswerWasLostIsStillClearedOnOptOut() = runBlocking {
        val (live, _) = start()
        eventually { registrations().firstOrNull() }
        // The relay stores the token but its answer is lost.
        registerStatus = 500
        live.setPushToken("fcm-token-1")
        eventually { registrations().firstOrNull { it.text("pushToken") == "fcm-token-1" } }
        registerStatus = 200
        val before = requests.size
        live.setPushToken(null)
        eventually { requests.drop(before).firstOrNull { it.first == "POST /v1/mobile/devices" } }
        val after = requests.drop(before).map { it.first }.filter { "/v1/mobile/devices" in it }
        assertEquals(listOf("DELETE /v1/mobile/devices/device-1", "POST /v1/mobile/devices"), after)
    }

    @Test
    fun aProcessStartedForAPushLeavesTheRelaysTokenAlone() = runBlocking {
        // Signed in, notifications on, the app not opened: the token is not known yet.
        start()
        eventually { registrations().firstOrNull() }
        assertTrue(requests.none { it.first == "DELETE /v1/mobile/devices/device-1" })
    }

    @Test
    fun noRefreshStartsWhileSigningOut() = runBlocking {
        val (live, _) = start()
        eventually { registrations().firstOrNull() }
        live.connectBeforeSignOut()
        val before = requests.count { it.first == "GET /v1/environments" }
        live.refreshConnect()
        assertEquals(before, requests.count { it.first == "GET /v1/environments" })
        live.connectAfterSignOut()
    }

    @Test
    fun removingThisPhoneFinishesSigningOutEvenIfTheScreenGoesAway() = runBlocking {
        removal = """{"removed":true,"current":true}"""
        val (live, _) = start()
        eventually { registrations().firstOrNull() }
        // The card's scope is cancelled while the local sign-out runs.
        val job = launch(Dispatchers.IO) { live.connectRemovePhone("device-1") }
        eventually { requests.firstOrNull { it.first.startsWith("DELETE /v1/client/phones/") } }
        job.cancel()
        eventually { account.events.firstOrNull() }
        assertFalse(account.session)
        eventually { if (signedOutCalls.get() == 1) Unit else null }
    }

    @Test
    fun aPhoneRemovedElsewhereSignsOutOnTheNextRefresh() = runBlocking {
        val (live, _) = start()
        eventually { registrations().firstOrNull() }
        environments = { json("""{"code":"auth_invalid","reason":"device_removed"}""", 401) }
        live.refreshConnect()
        assertEquals(listOf("signOut"), account.events)
        assertNull(subjects.read())
        assertEquals(1, signedOutCalls.get())
    }

    @Test
    fun alertsNeedTheCurrentSessionAndItsIdSurvivesARestart() = runBlocking {
        val (live, _) = start()
        eventually { registrations().firstOrNull() }
        assertEquals("user_1", subjects.read())
        val account = assertNotNull(live.connectAlertAccount())
        assertTrue(live.connectAlertStillCurrent(account))
        live.connectSignOut()
        // A worker that read the account before sign-out can't post after it.
        assertFalse(live.connectAlertStillCurrent(account))
        assertNull(live.connectAlertAccount())
        assertNull(subjects.read())
        assertEquals(1, signedOutCalls.get())
    }

    @Test
    fun aRefreshFromBeforeAnAccountDeletionDoesNotBringItsMachinesBack() = runBlocking {
        val (live, model) = start()
        eventually { registrations().firstOrNull() }
        environments = {
            json("""{"environments":[{"environmentId":"env-9","label":"Mini","endpoint":{"httpBaseUrl":"https://env-9.relay.invalid","wsBaseUrl":"wss://env-9.relay.invalid"}}]}""")
                .setHeadersDelay(500, java.util.concurrent.TimeUnit.MILLISECONDS)
        }
        val refresh = async(Dispatchers.IO) { live.refreshConnect() }
        eventually { requests.firstOrNull { it.first == "GET /v1/environments" } }
        live.connectDeleteAccount()
        refresh.await()
        assertTrue(registry.all().none { it.environmentId == "env-9" })
        assertTrue(model.value.machines.none { it.id == "env-9" })
    }

    @Test
    fun aSessionEndedElsewhereFinishesSigningOutHere() = runBlocking {
        val (live, _) = start()
        eventually { registrations().firstOrNull() }
        // Removed on another phone: the saved session is gone without a sign-out here.
        account.session = false
        live.refreshConnect()
        assertEquals(listOf("signOut"), account.events)
        assertNull(subjects.read())
        assertEquals(1, signedOutCalls.get())
        // Signed out for good: later refreshes do nothing more.
        live.refreshConnect()
        assertEquals(1, signedOutCalls.get())
    }

    @Test
    fun phonesListThisPhoneFirstAndRemovingItSignsOut() = runBlocking {
        phones = """{"phones":[
            {"deviceId":"ios-1","label":"iPhone","platform":"ios","model":"iPhone 16 Pro","iosMajorVersion":27,"appVersion":"0.1.4","lastSeenAt":"2026-11-28T08:00:00.000Z"},
            {"deviceId":"device-1","label":"Pixel 9","platform":"android","model":"Pixel 9","androidApiLevel":35,"appVersion":"0.2.2","lastSeenAt":"2026-11-28T09:00:00.000Z"}
        ]}"""
        val (live, _) = start()
        val list = live.connectPhones()
        assertEquals(listOf("device-1", "ios-1"), list.map { it.id })
        assertTrue(list[0].isThisPhone)
        assertEquals("Android 15 · App 0.2.2", list[0].settingsSubtitle(Instant.parse("2026-11-28T10:00:00Z")))
        assertEquals("iPhone 16 Pro", list[1].title)
        assertEquals("iOS 27 · App 0.1.4 · Seen 2 hr ago", list[1].settingsSubtitle(Instant.parse("2026-11-28T10:00:00Z")))

        live.connectRemovePhone("ios-1")
        assertTrue(account.session)
        removal = """{"removed":true,"current":true}"""
        eventually { registrations().firstOrNull() }
        val before = requests.size
        live.connectRemovePhone("device-1")
        assertFalse(account.session)
        // The relay already dropped this phone's registration: no unregister call.
        assertTrue(requests.drop(before).none { it.first == "DELETE /v1/mobile/devices/device-1" })
    }

    @Test
    fun deletingTheAccountRetriesAnInterruptedDeletionThenSignsOut() = runBlocking {
        deletionFailures.set(1)
        val (live, model) = start()
        // A computer known only through the account, beside the directly paired one.
        val connectOnly = MachineRoute("https://env-2.relay.invalid", "wss://env-2.relay.invalid")
        registry.recordConnect("env-2", "Mini", connectOnly)
        val direct = MachineRoute(base, base.replaceFirst("http", "ws"))
        registry.recordConnect("env-1", "M4", direct)
        live.connectDeleteAccount()
        assertEquals(2, requests.count { it.first == "DELETE /v1/client/account" })
        assertFalse(account.session)
        // The account's own computer is gone; the paired one stays, without its Connect route.
        assertEquals(listOf("env-1"), registry.all().map { it.environmentId })
        assertNull(registry.all().single().connectRoute)
        assertEquals(listOf("env-1"), model.value.machines.map { it.id })
    }

    @Test
    fun aRefusedDeletionKeepsThePersonSignedIn() = runBlocking {
        deletionStatus = 403
        val (live, _) = start()
        val failure = runCatching { live.connectDeleteAccount() }.exceptionOrNull()
        assertNotNull(failure)
        assertTrue(account.session)
    }

    @Test
    fun aMachineWaitingForApprovalShowsItsCodeAndThisPhonesId() = runBlocking {
        ticket = { json("""{"code":"auth_invalid","reason":"invalid_credential","refusal":"device_not_approved","approvalCode":"BWQ35F"}""", 401) }
        val (_, model) = start()
        val machine = eventually { model.value.machines.singleOrNull()?.takeIf { it.deviceApprovalCode != null } }
        assertEquals("BWQ35F", machine.deviceApprovalCode)
        assertEquals(MachineStatus.Offline, machine.status)
        assertTrue(machine.approvalReachable)
        assertNull(machine.lastErrorMessage)
        assertEquals(listOf("env-1"), machinesAwaitingApproval(model.value.machines).map { it.id })
        val shortId = eventually { model.value.thisPhoneShortId }
        assertEquals(4, shortId.length)
        assertEquals("This phone: Pixel 9 · ID $shortId", thisPhoneLine(model.value.thisPhoneName, shortId))

        // The owner types the code: the phone gets in on its own and the code goes away.
        ticket = { json("""{"ticket":"tk.sig","expiresAt":"2099-01-01T00:00:00.000Z"}""") }
        val connected = eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        assertNull(connected.deviceApprovalCode)
    }

    @Test
    fun allowDeviceListsWaitingDevicesAndReportsOutcomes() = runBlocking {
        val (live, model) = start()
        eventually { model.value.machines.singleOrNull()?.takeIf { it.status == MachineStatus.Connected } }
        val listing = assertIs<AllowDeviceListing.Ready>(live.allowDeviceListing("env-1"))
        assertEquals(listOf(WaitingDevice("r1", "iPad", "7KQ2")), listing.devices)
        assertEquals(AllowDeviceOutcome.Allowed("iPad", "7KQ2"), live.allowDevice("BWQ35F", "env-1"))
        val approveBody = requests.last { it.first == "POST /api/auth/connect-devices/approve" }.second
        assertEquals("""{"code":"BWQ35F"}""", approveBody)

        approve = """{"status":"not-found"}"""
        assertEquals(AllowDeviceOutcome.WrongCode, live.allowDevice("AAAAAA", "env-1"))
        devicesList = """{"health":"ok","canApprove":true,"pending":[{"id":"r1","label":"iPad","expiresAt":"2020-01-01T00:00:00.000Z"}]}"""
        assertEquals(AllowDeviceOutcome.Expired, live.allowDevice("AAAAAA", "env-1"))
        approve = """{"status":"paused"}"""
        assertEquals(AllowDeviceOutcome.Paused, live.allowDevice("AAAAAA", "env-1"))

        devicesList = """{"health":"ok","canApprove":false,"pending":[]}"""
        assertEquals(AllowDeviceListing.Unavailable, live.allowDeviceListing("env-1"))
        assertEquals(AllowDeviceListing.Unavailable, live.allowDeviceListing("nope"))
    }
}
