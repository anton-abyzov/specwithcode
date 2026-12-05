package com.specwithcode.wire

import java.time.OffsetDateTime
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class FastWireTest {
    @Test
    fun parsesUtcIso8601TimestampsFastAndAccurately() {
        val cases = listOf(
            "2026-11-28T10:15:30Z",
            "2026-11-28T10:15:30.1Z",
            "2026-11-28T10:15:30.12Z",
            "2026-11-28T10:15:30.123Z",
            "2026-11-28T10:15:30.123456Z",
            "2026-11-28T10:15:30.123456789Z",
            "2024-02-29T23:59:59.999Z",
            "1970-01-01T00:00:00Z",
            "2000-01-01T00:00:00Z",
            "2026-11-28T12:15:30+02:00",
            "2026-11-28T05:15:30-05:00",
        )
        for (raw in cases) {
            assertEquals(OffsetDateTime.parse(raw).toInstant(), WireDates.parse(raw), "Failed for $raw")
        }
    }

    @Test
    fun rejectsInvalidDates() {
        assertNull(WireDates.parse("2026-13-01T00:00:00Z"))
        assertNull(WireDates.parse("2026-02-29T00:00:00Z"))
        assertNull(WireDates.parse("not-a-date"))
    }

    @Test
    fun streamingThreadProjectionSkipsUnknownHeavyFieldsAndDecodesCompactSnapshots() {
        val json = """
            {
              "snapshotSequence": 42,
              "hasMoreHistory": true,
              "historyCursor": "cur-1",
              "projection": {
                "thread": {
                  "id": "thr-1",
                  "projectId": "proj-1",
                  "title": "Compact Thread",
                  "providerInstanceId": "claudeAgent",
                  "modelSelection": {"provider": "claudeAgent", "model": "claude-sonnet-5-5"},
                  "runtimeMode": "full-access",
                  "lineage": {"rootThreadId": "thr-1", "depth": 0, "relationshipToParent": "root"},
                  "createdAt": "2026-11-28T10:00:00.123Z",
                  "updatedAt": "2026-11-28T10:05:00.456Z"
                },
                "attempts": [
                  {"id": "att-1", "huge": {"nested": [1, 2, 3, {"a": "b"}]}}
                ],
                "checkpoints": [{"id": "cp-1", "blob": "ignored"}],
                "unknownExtra": {"deep": true},
                "visibleTurnItems": [
                  {
                    "position": 0,
                    "visibility": "local",
                    "sourceThreadId": "thr-1",
                    "sourceItemId": "item-1",
                    "item": {
                      "id": "item-1",
                      "threadId": "thr-1",
                      "ordinal": 1,
                      "status": "completed",
                      "updatedAt": "2026-11-28T10:00:01.000Z",
                      "type": "user_message",
                      "messageId": "msg-1",
                      "text": "Hello streaming"
                    }
                  }
                ]
              }
            }
        """.trimIndent()

        val bytes = json.toByteArray(Charsets.UTF_8)
        val snapshot = WireJson.decodeFromUtf8Bytes(ThreadSnapshot.serializer(), bytes)
        assertEquals(42, snapshot.snapshotSequence)
        assertEquals(true, snapshot.hasMoreHistory)
        assertEquals("cur-1", snapshot.historyCursor)
        assertEquals("thr-1", snapshot.projection.thread.id)
        assertEquals("Compact Thread", snapshot.projection.thread.title)
        assertTrue(snapshot.projection.turnItems.isEmpty(), "Compact snapshot omits turnItems on the wire")
        assertEquals(1, snapshot.projection.visibleTurnItems.size)
        val content = snapshot.projection.visibleTurnItems.first().item.content
        assertTrue(content is TurnItem.Content.UserMessageContent && content.value.text == "Hello streaming")
    }
}
