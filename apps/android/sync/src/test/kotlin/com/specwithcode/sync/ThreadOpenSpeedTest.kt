package com.specwithcode.sync

import com.specwithcode.wire.AppThread
import com.specwithcode.wire.ModelSelection
import com.specwithcode.wire.ProjectedTurnItem
import com.specwithcode.wire.RuntimeMode
import com.specwithcode.wire.ThreadLineage
import com.specwithcode.wire.ThreadProjection
import com.specwithcode.wire.ThreadSnapshot
import com.specwithcode.wire.TurnItem
import com.specwithcode.wire.TurnItemStatus
import com.specwithcode.wire.TurnItemVisibility
import java.io.File
import java.nio.file.Files
import java.time.Instant
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ThreadOpenSpeedTest {
    private val dir: File = Files.createTempDirectory("thread-snapshot-cache").toFile()
    private val now = Instant.parse("2026-11-28T10:00:00Z")

    @AfterTest
    fun cleanUp() {
        dir.deleteRecursively()
    }

    private fun appThread(threadId: String, title: String = "Thread $threadId") = AppThread(
        id = threadId,
        projectId = "proj-1",
        title = title,
        providerInstanceId = "claudeAgent",
        modelSelection = ModelSelection(instanceId = "claudeAgent", model = "claude-sonnet-5-5"),
        runtimeMode = RuntimeMode.FullAccess,
        lineage = ThreadLineage(rootThreadId = threadId),
        createdAt = now,
        updatedAt = now,
    )

    private fun userItem(id: String, threadId: String, ordinal: Int, text: String) = TurnItem(
        id = id,
        threadId = threadId,
        ordinal = ordinal,
        status = TurnItemStatus.Completed,
        updatedAt = now,
        content = TurnItem.Content.UserMessageContent(
            TurnItem.UserMessage(messageId = "msg-$id", text = text),
        ),
    )

    private fun assistantItem(id: String, threadId: String, ordinal: Int, text: String) = TurnItem(
        id = id,
        threadId = threadId,
        ordinal = ordinal,
        status = TurnItemStatus.Completed,
        updatedAt = now,
        content = TurnItem.Content.AssistantMessageContent(
            TurnItem.AssistantMessage(messageId = "msg-$id", text = text),
        ),
    )

    private fun compactSnapshot(threadId: String, seq: Int, text: String = "Hi"): ThreadSnapshot {
        val item = userItem("item-$seq", threadId, ordinal = 1, text = text)
        val visible = listOf(
            ProjectedTurnItem(
                position = 0,
                visibility = TurnItemVisibility.Local,
                sourceThreadId = threadId,
                sourceItemId = item.id,
                item = item,
            ),
        )
        return ThreadSnapshot(
            snapshotSequence = seq,
            projection = ThreadProjection(
                thread = appThread(threadId),
                turnItems = emptyList(),
                visibleTurnItems = visible,
            ),
        )
    }

    @Test
    fun snapshotCachePersistsAcrossRestartsAndKeepsLruSynchronizedOnRead() {
        val cache = ThreadSnapshotCache(dir, maxEntries = 2)
        cache.save("env-1", "t-1", compactSnapshot("t-1", 1, "first"), etag = "\"e1\"", now = now)
        cache.save("env-1", "t-2", compactSnapshot("t-2", 2, "second"), etag = "\"e2\"", now = now)

        // Touch t-1 so t-2 becomes the LRU entry in both RAM and disk index.
        val hit = cache.read("env-1", "t-1")
        assertNotNull(hit)
        assertEquals("\"e1\"", hit.etag)

        // Saving t-3 must evict t-2, not t-1.
        cache.save("env-1", "t-3", compactSnapshot("t-3", 3, "third"), etag = "\"e3\"", now = now)

        val cold = ThreadSnapshotCache(dir, maxEntries = 2)
        assertNotNull(cold.read("env-1", "t-1"), "t-1 should survive disk LRU after read()")
        assertNull(cold.read("env-1", "t-2"), "t-2 should have been evicted from disk")
        val t3 = cold.read("env-1", "t-3")
        assertNotNull(t3)
        assertEquals("\"e3\"", t3.etag)
    }

    @Test
    fun snapshotCacheRemoveMachineEvictsOnlyThatMachineAndRecoversFromCorruption() {
        val cache = ThreadSnapshotCache(dir, maxEntries = 4)
        cache.save("env-1", "t-1", compactSnapshot("t-1", 1), etag = "\"e1\"", now = now)
        cache.save("env-2", "t-2", compactSnapshot("t-2", 2), etag = "\"e2\"", now = now)

        cache.removeMachine("env-1")
        val fresh = ThreadSnapshotCache(dir, maxEntries = 4)
        assertNull(fresh.read("env-1", "t-1"))
        assertNotNull(fresh.read("env-2", "t-2"))

        // Corrupt the snapshot file on disk; read must drop it cleanly rather than crashing.
        File(dir, "snapshots").listFiles()?.forEach { it.writeText("{corrupt") }
        val afterCorrupt = ThreadSnapshotCache(dir, maxEntries = 4)
        assertNull(afterCorrupt.read("env-2", "t-2"))
    }

    @Test
    fun compactSnapshotExpandsTurnItemsAndHandlesUnsynchronizedHydrationPlusConfirm() {
        val sync = ThreadSync()
        sync.begin("t-1", awaitsMarker = true)
        sync.seed(compactSnapshot("t-1", 10, "compact hello"), synchronized = false)

        assertTrue(sync.hasProjection)
        assertFalse(sync.isSynchronized)
        assertEquals(1, sync.projection?.turnItems?.size)
        assertEquals("item-10", sync.projection?.turnItems?.first()?.id)

        val before = sync.projection
        assertTrue(sync.confirmSynchronized())
        assertTrue(sync.isSynchronized)
        assertTrue(sync.projection === before, "confirmSynchronized must keep projection identity")
        assertFalse(sync.confirmSynchronized(), "second confirm is a no-op")
    }

    @Test
    fun transcriptMapperPreservesOrderForSortedAndUnsortedVisibleItems() {
        val itemA = userItem("a", "t-1", ordinal = 1, text = "first")
        val itemB = assistantItem("b", "t-1", ordinal = 2, text = "second")
        val sortedProjection = ThreadProjection(
            thread = appThread("t-1", "Sorted"),
            visibleTurnItems = listOf(
                ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", "a", itemA),
                ProjectedTurnItem(1, TurnItemVisibility.Local, "t-1", "b", itemB),
            ),
        )
        val unsortedProjection = sortedProjection.copy(
            visibleTurnItems = sortedProjection.visibleTurnItems.reversed(),
        )
        val sortedRows = TranscriptMapper.rows(sortedProjection, "env-1")
        val unsortedRows = TranscriptMapper.rows(unsortedProjection, "env-1")
        assertEquals(listOf("t-1/a", "t-1/b"), sortedRows.map { it.id })
        assertEquals(sortedRows, unsortedRows)
    }
}
