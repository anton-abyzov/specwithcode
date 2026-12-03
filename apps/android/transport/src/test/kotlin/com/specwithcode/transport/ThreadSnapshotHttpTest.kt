package com.specwithcode.transport

import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

class ThreadSnapshotHttpTest {
    private val server = MockWebServer()
    private val now = Instant.parse("2026-11-28T10:00:00Z")
    private lateinit var base: String
    private lateinit var http: MachineHttp
    private val auth = MachineAuth.Bearer("tok-test")

    @Before
    fun setUp() {
        server.start()
        base = server.url("/").toString()
        http = MachineHttp(now = { now })
    }

    @After
    fun tearDown() = server.shutdown()

    private fun taken() = server.takeRequest(5, TimeUnit.SECONDS)!!

    private val minimalSnapshot = """
        {
          "snapshotSequence": 7,
          "hasMoreHistory": false,
          "projection": {
            "thread": {
              "id": "thr_1",
              "projectId": "proj_1",
              "title": "Fast",
              "providerInstanceId": "claudeAgent",
              "modelSelection": {"provider": "claudeAgent", "model": "claude-sonnet-5-5"},
              "runtimeMode": "full-access",
              "lineage": {"rootThreadId": "thr_1", "depth": 0, "relationshipToParent": "root"},
              "createdAt": "2026-11-28T10:00:00.000Z",
              "updatedAt": "2026-11-28T10:00:00.000Z"
            },
            "visibleTurnItems": []
          }
        }
    """.trimIndent()

    @Test
    fun requestsCompactBoundedWindowAndExtractsEtag(): Unit = runBlocking {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setHeader("ETag", "\"thr_1:7:c\"")
                .setBody(minimalSnapshot),
        )
        val result = http.threadBoundedSnapshot(auth, base, "thr_1")
        val present = assertIs<MachineHttp.BoundedThread.Present>(result)
        assertEquals(7, present.snapshot.snapshotSequence)
        assertEquals("\"thr_1:7:c\"", present.etag)

        val req = taken()
        val url = req.requestUrl!!
        assertEquals("/api/orchestration/threads/thr_1/bounded", url.encodedPath)
        assertEquals("1", url.queryParameter("boundLongTurns"))
        assertEquals("1", url.queryParameter("compact"))
        assertEquals("5", url.queryParameter("maxUserTurns"))
        assertEquals("150", url.queryParameter("maxTurnItems"))
        assertNull(req.getHeader("If-None-Match"))
    }

    @Test
    fun sendsIfNoneMatchAndHandles304NotModified(): Unit = runBlocking {
        server.enqueue(MockResponse().setResponseCode(304))
        val result = http.threadBoundedSnapshot(auth, base, "thr_1", ifNoneMatch = "\"thr_1:7:c\"")
        assertIs<MachineHttp.BoundedThread.NotModified>(result)

        val req = taken()
        assertEquals("\"thr_1:7:c\"", req.getHeader("If-None-Match"))
    }

    @Test
    fun distinguishes404MissingPlain404AndUnreadableBodyAsUnsupported(): Unit = runBlocking {
        server.enqueue(
            MockResponse()
                .setResponseCode(404)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"_tag":"EnvironmentResourceNotFoundError","message":"Thread not found."}"""),
        )
        assertIs<MachineHttp.BoundedThread.Missing>(http.threadBoundedSnapshot(auth, base, "thr_1"))

        server.enqueue(MockResponse().setResponseCode(404))
        assertIs<MachineHttp.BoundedThread.Unsupported>(http.threadBoundedSnapshot(auth, base, "thr_1"))

        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"unexpected":true}"""))
        assertIs<MachineHttp.BoundedThread.Unsupported>(http.threadBoundedSnapshot(auth, base, "thr_1"))
    }
}
