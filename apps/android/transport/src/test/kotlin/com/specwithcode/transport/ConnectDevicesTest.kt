package com.specwithcode.transport

import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DeviceShortIdTest {
    /** The vectors `packages/shared/src/deviceShortId.test.ts`, the server and the iPhone assert. */
    @Test fun givesTheSharedVectors() {
        assertEquals("TSKR", DeviceShortId.make("NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs"))
        assertEquals("9229", DeviceShortId.make("_wAA_0FCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1w"))
    }

    @Test fun aRealKeyGetsFourCodeCharacters() {
        val thumbprint = SoftwareDpopKey().thumbprint
        val id = DeviceShortId.make(thumbprint)!!
        assertEquals(4, id.length)
        assertTrue(id.all { it in "23456789ABCDEFGHJKMNPQRSTUVWXYZ" })
        assertEquals(id, DeviceShortId.make(thumbprint.take(6)))
    }

    @Test fun textThatIsNoThumbprintGetsNothing() {
        for (text in listOf("", "abc", "not a thumbprint", "abc+/=xyz")) assertNull(DeviceShortId.make(text))
    }
}

class AwaitingApprovalTest {
    private val http = MachineHttp()

    @Test fun deviceNotApprovedIsAWaitNotARepair() {
        val error = http.errorFor(
            HttpResponse(401, okhttp3.Headers.headersOf(), """{"_tag":"EnvironmentAuthInvalidError","code":"auth_invalid","reason":"invalid_credential","refusal":"device_not_approved","approvalCode":"BWQ35F"}""".toByteArray()),
            authenticated = true,
        )
        val waiting = assertIs<TransportException.AwaitingApproval>(error)
        assertEquals("BWQ35F", waiting.code)
        assertEquals("Open SpecWithCode on the computer and type this code: BWQ35F", waiting.message)
        assertFalse(waiting.isPermanent)
    }

    @Test fun theRefusalWinsOverATeamRulesMessage() {
        val error = http.errorFor(
            HttpResponse(401, okhttp3.Headers.headersOf(), """{"refusal":"device_not_approved","approvalCode":"K7","teamRulesMessage":"Type K7 on M4."}""".toByteArray()),
            authenticated = true,
        )
        assertEquals("Type K7 on M4.", assertIs<TransportException.AwaitingApproval>(error).message)
    }
}

class ConnectDevicesTest {
    private val connectServer = MockWebServer()
    private val directServer = MockWebServer()
    private val connectRequests = CopyOnWriteArrayList<RecordedRequest>()
    private val directRequests = CopyOnWriteArrayList<RecordedRequest>()
    private val clock = Instant.parse("2026-11-28T10:00:00Z")

    /** Connect's descriptor fails at first, so the socket opens on the direct route. */
    @Volatile var connectDescriptorUp = false
    @Volatile var connectDevices: (RecordedRequest) -> MockResponse = { json("""{"health":"ok","canApprove":true,"pending":[]}""") }
    @Volatile var directDevices: (RecordedRequest) -> MockResponse = { json("""{"health":"ok","canApprove":false,"pending":[]}""") }
    @Volatile var directTicket: () -> MockResponse = { json("""{"ticket":"tk.sig","expiresAt":"2026-11-28T10:05:00.000Z"}""") }
    private val peers = CopyOnWriteArrayList<ServerSocket>()
    private val sleeps = CopyOnWriteArrayList<Long>()
    private val issued = AtomicInteger()

    private lateinit var connectBase: String
    private lateinit var directBase: String

    @Before fun setUp() {
        connectServer.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                connectRequests += request
                val path = request.requestUrl!!.encodedPath
                return when {
                    path == "/.well-known/studio/environment" ->
                        if (connectDescriptorUp) json(descriptorJson()) else MockResponse().setResponseCode(503)
                    path.startsWith("/api/auth/connect-devices/") -> connectDevices(request)
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        directServer.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                directRequests += request
                val path = request.requestUrl!!.encodedPath
                return when {
                    path == "/.well-known/studio/environment" -> json(descriptorJson())
                    path == "/api/auth/websocket-ticket" -> directTicket()
                    path == "/ws" -> ServerSocket().also { peers += it }.upgrade()
                    path.startsWith("/api/auth/connect-devices/") -> directDevices(request)
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        connectServer.start()
        directServer.start()
        connectBase = connectServer.url("/").toString()
        directBase = directServer.url("/").toString()
    }

    @After fun tearDown() {
        connectServer.shutdown()
        directServer.shutdown()
    }

    private val key = SoftwareDpopKey()

    private val authorizer = ConnectAuthorizing { _, _, _ ->
        MachineCredential("connect-${issued.incrementAndGet()}", clock.plusSeconds(600), emptyList()) to key
    }

    private fun connection(withConnect: Boolean = true): MachineConnection {
        val direct = MachineRoute(directBase, directBase.replaceFirst("http", "ws"))
        val connect = MachineRoute(connectBase, connectBase.replaceFirst("http", "ws"), kind = RouteKind.PUBLIC, learned = false, issuer = ConnectAuthorizer.ISSUER)
        val record = MachineRecord("env-1", "M4", listOf(direct), connectRoute = if (withConnect) connect else null)
        val credentials = InMemoryCredentialStore().apply {
            save(MachineCredential("direct-tok", clock.plusSeconds(86_400), emptyList()), "env-1", direct.address)
        }
        return MachineConnection(
            record, credentials, MachineHttp(now = { clock }),
            configuration = MachineConnection.Configuration(
                socket = RpcSocket.Configuration(pingIntervalMillis = 60_000),
                sleep = { sleeps += it; kotlinx.coroutines.delay(20) },
                random = { 0.5 },
                now = { clock },
            ),
            authorizer = if (withConnect) authorizer else null,
        )
    }

    private suspend fun MachineConnection.await(state: MachineConnection.State) =
        withTimeout(10_000) { status.first { it.state == state } }

    @Test fun listAndApproveSpeakTheServersShape() = runBlocking {
        val http = MachineHttp(now = { clock })
        directDevices = { request ->
            if (request.requestUrl!!.encodedPath.endsWith("/list")) {
                json("""{"health":"ok","canApprove":true,"pending":[{"id":"r1","label":"Pixel 9","shortId":"7KQ2","expiresAt":"2026-11-28T10:10:00.000Z"}]}""")
            } else {
                json("""{"status":"approved","device":{"label":"Pixel 9","shortId":"7KQ2"}}""")
            }
        }
        val list = http.connectDevicesList(ConnectDevicesCredential.Bearer("tok"), directBase)
        assertTrue(list.canApprove)
        assertEquals(listOf(ConnectDevicesList.Pending("r1", "Pixel 9", "7KQ2", Instant.parse("2026-11-28T10:10:00Z"))), list.pending)
        val listRequest = directRequests.last()
        assertEquals("POST", listRequest.method)
        assertEquals("Bearer tok", listRequest.getHeader("Authorization"))
        assertEquals("{}", listRequest.body.readUtf8())

        val approval = http.approveConnectDevice("BWQ35F", ConnectDevicesCredential.Dpop("dp-tok", key), directBase)
        assertEquals(ConnectDeviceApproval(ConnectDeviceApproval.Status.Approved, "Pixel 9", "7KQ2"), approval)
        val approveRequest = directRequests.last()
        assertEquals("/api/auth/connect-devices/approve", approveRequest.requestUrl!!.encodedPath)
        assertEquals("DPoP dp-tok", approveRequest.getHeader("Authorization"))
        assertTrue(approveRequest.getHeader("DPoP")!!.isNotEmpty())
        assertEquals("""{"code":"BWQ35F"}""", approveRequest.body.readUtf8())
    }

    @Test fun anUnhealthyListCannotApproveAndAnUnknownStatusIsRefused() = runBlocking {
        val http = MachineHttp(now = { clock })
        directDevices = { json("""{"health":"degraded","canApprove":true,"pending":[]}""") }
        assertFalse(http.connectDevicesList(ConnectDevicesCredential.Bearer("tok"), directBase).canApprove)
        directDevices = { json("""{"status":"exploded"}""") }
        assertFailsWith<TransportException.InvalidResponse> {
            http.approveConnectDevice("ABCDEF", ConnectDevicesCredential.Bearer("tok"), directBase)
        }
        Unit
    }

    @Test fun aWaitingPhoneRetriesSoonAndKeepsItsCodeInTheBackground() = runBlocking {
        directTicket = { json("""{"code":"auth_invalid","reason":"invalid_credential","refusal":"device_not_approved","approvalCode":"BWQ35F"}""", 401) }
        val connection = connection(withConnect = false)
        connection.setActive(true)
        val waiting = withTimeout(10_000) { connection.status.first { it.lastError is TransportException.AwaitingApproval && sleeps.size >= 2 } }
        assertEquals("BWQ35F", (waiting.lastError as TransportException.AwaitingApproval).code)
        assertTrue(waiting.state != MachineConnection.State.NEEDS_REPAIR)
        assertEquals(5_000L, sleeps.first())
        assertTrue(sleeps.all { it == 5_000L })
        connection.setActive(false)
        assertIs<TransportException.AwaitingApproval>(connection.status.value.lastError)
        assertEquals(MachineConnection.State.OFFLINE, connection.status.value.state)
        connection.close()
    }

    @Test fun connectIsTriedFirstAndADirectRefusalDoesNotHideItsFailure() = runBlocking {
        val connection = connection()
        connection.setActive(true)
        assertEquals(directBase, connection.await(MachineConnection.State.CONNECTED).route?.httpBase)
        val http = MachineHttp(now = { clock })

        // Connect answers: its DPoP credential is used and the direct route is not asked.
        val list = connection.withDeviceApprovalCredential { credential, base -> http.connectDevicesList(credential, base) }
        assertTrue(list.canApprove)
        assertTrue(connectRequests.last().getHeader("Authorization")!!.startsWith("DPoP connect-"))
        assertTrue(directRequests.none { it.requestUrl!!.encodedPath.startsWith("/api/auth/connect-devices/") })

        // Connect refuses twice (after one fresh credential), the direct session can't approve:
        // the caller sees Connect's failure, not "may not approve".
        connectDevices = { json("""{"code":"forbidden"}""", 403) }
        val failure = runCatching {
            connection.withDeviceApprovalCredential({ it.canApprove }) { credential, base -> http.connectDevicesList(credential, base) }
        }.exceptionOrNull()
        assertEquals(403, assertIs<TransportException.Http>(failure).status)
        assertTrue(directRequests.any { it.requestUrl!!.encodedPath == "/api/auth/connect-devices/list" })
        connection.close()
    }

    @Test fun aTypedCodeIsNeverReplayedOnAnotherRouteAfterAFailureThatMayHaveLanded() = runBlocking {
        val connection = connection()
        connection.setActive(true)
        connection.await(MachineConnection.State.CONNECTED)
        val http = MachineHttp(now = { clock })
        connectDevices = { MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) }
        val failure = runCatching {
            connection.withDeviceApprovalCredential { credential, base -> http.approveConnectDevice("BWQ35F", credential, base) }
        }.exceptionOrNull()
        assertTrue((failure as TransportException).mayHaveLanded, "got $failure")
        assertTrue(directRequests.none { it.requestUrl!!.encodedPath == "/api/auth/connect-devices/approve" })
        connection.close()
    }

    @Test fun anApprovalIsNotReplayedAfterAServerErrorOrAnUnreadableAnswer() = runBlocking {
        val connection = connection()
        connection.setActive(true)
        connection.await(MachineConnection.State.CONNECTED)
        val http = MachineHttp(now = { clock })
        for (answer in listOf(MockResponse().setResponseCode(502), json("""{"status":""", 200))) {
            connectDevices = { answer }
            val failure = runCatching {
                connection.withDeviceApprovalCredential(idempotent = false) { credential, base -> http.approveConnectDevice("BWQ35F", credential, base) }
            }.exceptionOrNull()
            assertTrue((failure as TransportException).mayHaveBeenApplied, "got $failure")
        }
        assertTrue(directRequests.none { it.requestUrl!!.encodedPath == "/api/auth/connect-devices/approve" })
        // The HTTP client itself does not resend the code after a 503 asking for an instant retry.
        val sentBefore = connectRequests.count { it.requestUrl!!.encodedPath == "/api/auth/connect-devices/approve" }
        connectDevices = { MockResponse().setResponseCode(503).setHeader("Retry-After", "0") }
        runCatching { connection.withDeviceApprovalCredential(idempotent = false) { credential, base -> http.approveConnectDevice("BWQ35F", credential, base) } }
        assertEquals(sentBefore + 1, connectRequests.count { it.requestUrl!!.encodedPath == "/api/auth/connect-devices/approve" })
        // A list may still fall back after the same failure: it changes nothing.
        connectDevices = { MockResponse().setResponseCode(502) }
        runCatching { connection.withDeviceApprovalCredential({ it.canApprove }) { credential, base -> http.connectDevicesList(credential, base) } }
        assertTrue(directRequests.any { it.requestUrl!!.encodedPath == "/api/auth/connect-devices/list" })
        connection.close()
    }

    @Test fun thisPhonesOwnWaitOnConnectIsNotAnsweredByTheDirectSession() = runBlocking {
        val connection = connection()
        connection.setActive(true)
        connection.await(MachineConnection.State.CONNECTED)
        val http = MachineHttp(now = { clock })
        connectDevices = { json("""{"refusal":"device_not_approved","approvalCode":"Q7"}""", 401) }
        val failure = runCatching {
            connection.withDeviceApprovalCredential { credential, base -> http.connectDevicesList(credential, base) }
        }.exceptionOrNull()
        assertIs<TransportException.AwaitingApproval>(failure)
        assertTrue(directRequests.none { it.requestUrl!!.encodedPath.startsWith("/api/auth/connect-devices/") })
        connection.close()
    }
}
