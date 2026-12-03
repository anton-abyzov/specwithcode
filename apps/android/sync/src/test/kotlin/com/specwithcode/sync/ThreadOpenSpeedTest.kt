package com.specwithcode.sync

import com.specwithcode.wire.AppThread
import com.specwithcode.wire.ModelSelection
import com.specwithcode.wire.ProjectedTurnItem
import com.specwithcode.wire.RuntimeMode
import com.specwithcode.wire.ThreadHistoryPage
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
    fun compactSnapshotUnionsOutOfWindowTurnItemsWithLocalVisibleRows() {
        val outOfWindow = userItem("old-1", "t-1", ordinal = 1, text = "out of window")
        val inWindowA = userItem("win-2", "t-1", ordinal = 2, text = "window user")
        val inWindowB = assistantItem("win-3", "t-1", ordinal = 3, text = "window assistant")
        val foreign = assistantItem("sub-1", "t-sub", ordinal = 1, text = "child row")
        val projection = ThreadProjection(
            thread = appThread("t-1"),
            turnItems = listOf(outOfWindow, inWindowA),
            visibleTurnItems = listOf(
                ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", inWindowA.id, inWindowA),
                ProjectedTurnItem(1, TurnItemVisibility.Local, "t-1", inWindowB.id, inWindowB),
                ProjectedTurnItem(2, TurnItemVisibility.Inherited, "t-sub", foreign.id, foreign),
            ),
        )
        val expanded = ThreadReducer.expandCompactTurnItems(projection)
        assertEquals(listOf("old-1", "win-2", "win-3"), expanded.turnItems.map { it.id })
    }

    @Test
    fun authoritativeSameSequenceSeedPreservesExpandedOlderHistory() {
        val sync = ThreadSync()
        sync.begin("t-1", awaitsMarker = true)
        val newerItem = assistantItem("new-1", "t-1", ordinal = 2, text = "cached reply")
        val initial = ThreadSnapshot(
            snapshotSequence = 42,
            projection = ThreadProjection(
                thread = appThread("t-1"),
                turnItems = emptyList(),
                visibleTurnItems = listOf(
                    ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", newerItem.id, newerItem),
                ),
            ),
            historyCursor = "cursor-1",
            hasMoreHistory = true,
        )
        sync.seed(initial, synchronized = false)

        // Simulate user paging in older history before the authoritative HTTP 200 refresh arrives.
        val olderItem = userItem("old-0", "t-1", ordinal = 1, text = "earlier prompt")
        val olderPage = com.specwithcode.wire.ThreadHistoryPage(
            snapshotSequence = 42,
            items = listOf(
                ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", olderItem.id, olderItem),
            ),
            nextCursor = "cursor-0",
            hasMoreHistory = true,
        )
        val request = assertNotNull(sync.beginHistoryPage("t-1", "cursor-1"))
        assertTrue(sync.applyHistoryPage("t-1", request, olderPage))
        assertTrue(sync.history.expanded)
        assertEquals(listOf("old-0", "new-1"), sync.projection?.visibleTurnItems?.map { it.item.id })

        // Authoritative HTTP 200 at the same sequence must refresh in-window items without dropping older history.
        val refreshedNewer = assistantItem("new-1", "t-1", ordinal = 2, text = "authoritative reply")
        val authoritative = ThreadSnapshot(
            snapshotSequence = 42,
            projection = ThreadProjection(
                thread = appThread("t-1"),
                turnItems = emptyList(),
                visibleTurnItems = listOf(
                    ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", refreshedNewer.id, refreshedNewer),
                ),
            ),
            historyCursor = "cursor-1",
            hasMoreHistory = true,
        )
        sync.seed(authoritative, synchronized = true)
        assertTrue(sync.isSynchronized)
        assertTrue(sync.history.expanded)
        assertEquals("cursor-0", sync.history.historyCursor)
        assertEquals(listOf("old-0", "new-1"), sync.projection?.visibleTurnItems?.map { it.item.id })
        val reply = sync.projection?.visibleTurnItems?.last()?.item?.content as? TurnItem.Content.AssistantMessageContent
        assertEquals("authoritative reply", reply?.value?.text)

        // Clearing after 404 wipes projection, cursor, and history cleanly.
        sync.clear()
        assertFalse(sync.hasProjection)
        assertNull(sync.projection)
        assertNull(sync.resumeSequence)
        assertFalse(sync.isSynchronized)
    }

    @Test
    fun snapshotCacheReconcilesOrphansWhenIndexIsCorruptAndRemoveMachinePurgesUnindexed() {
        val cache = ThreadSnapshotCache(dir, maxEntries = 2)
        cache.save("env-1", "t-1", compactSnapshot("t-1", 1, "one"), etag = "\"e1\"", now = now)
        Thread.sleep(15)
        cache.save("env-1", "t-2", compactSnapshot("t-2", 2, "two"), etag = "\"e2\"", now = now)
        Thread.sleep(15)
        cache.save("env-2", "t-3", compactSnapshot("t-3", 3, "three"), etag = "\"e3\"", now = now)

        // Corrupt index.json; a new cache instance must rebuild from disk and respect maxEntries=2.
        File(dir, "index.json").writeText("{broken-json")
        val recovered = ThreadSnapshotCache(dir, maxEntries = 2)
        assertNotNull(recovered.read("env-2", "t-3"))
        assertNotNull(recovered.read("env-1", "t-2"))
        assertNull(recovered.read("env-1", "t-1"))
        val remainingFiles = File(dir, "snapshots").listFiles()?.filter { it.isFile } ?: emptyList()
        assertEquals(2, remainingFiles.size)

        // Delete index.json and call removeMachine("env-1"): env-1's file must still be deleted.
        File(dir, "index.json").delete()
        val unindexed = ThreadSnapshotCache(dir, maxEntries = 4)
        unindexed.removeMachine("env-1")
        assertNull(unindexed.read("env-1", "t-2"))
        assertNotNull(unindexed.read("env-2", "t-3"))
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

    @Test
    fun staleHttpSeedCannotRollBackNewerStreamSequence() {
        val sync = ThreadSync()
        sync.begin("t-1", awaitsMarker = false)
        val liveSeq11 = ThreadSnapshot(
            snapshotSequence = 11,
            projection = ThreadProjection(
                thread = appThread("t-1", "Live"),
                visibleTurnItems = listOf(
                    ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", "live-11", assistantItem("live-11", "t-1", ordinal = 2, text = "fresh from WS")),
                ),
            ),
        )
        assertNotNull(sync.seed(liveSeq11, synchronized = true))
        assertEquals(11, sync.resumeSequence)

        // Delayed HTTP response from seq 10 arrives after WS seq 11: must be rejected.
        val delayedSeq10 = ThreadSnapshot(
            snapshotSequence = 10,
            projection = ThreadProjection(
                thread = appThread("t-1", "Stale"),
                visibleTurnItems = listOf(
                    ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", "old-10", assistantItem("old-10", "t-1", ordinal = 1, text = "stale from HTTP")),
                ),
            ),
        )
        assertNull(sync.seed(delayedSeq10, synchronized = true))
        assertEquals(11, sync.resumeSequence)
        assertEquals(listOf("live-11"), sync.projection?.visibleTurnItems?.map { it.item.id })

        // Unsynchronized (cached) same-sequence snapshot must also be ignored once state is held.
        assertNull(sync.seed(liveSeq11, synchronized = false))
    }

    @Test
    fun sameSequenceRevalidationBetweenTwoHistoryPageLoadsPreservesPinOrder() {
        val promptV1 = userItem("prompt-0", "t-1", ordinal = 1, text = "Giant turn prompt v1")
        val promptV2 = userItem("prompt-0", "t-1", ordinal = 1, text = "Giant turn prompt v2")
        val promptV3 = userItem("prompt-0", "t-1", ordinal = 1, text = "Giant turn prompt v3")
        val prevTurn = userItem("prev-0", "t-1", ordinal = 0, text = "Previous turn")
        val midItem = assistantItem("mid-1", "t-1", ordinal = 2, text = "Middle tool step")
        val tailV1 = assistantItem("tail-1", "t-1", ordinal = 3, text = "Tail v1")
        val tailV2 = assistantItem("tail-1", "t-1", ordinal = 3, text = "Tail v2")
        val tailV3 = assistantItem("tail-1", "t-1", ordinal = 3, text = "Tail v3")

        val sync = ThreadSync()
        sync.begin("t-1", awaitsMarker = false)
        // Cached bounded snapshot with a pinned giant-turn prompt.
        val cached = ThreadSnapshot(
            snapshotSequence = 50,
            projection = ThreadProjection(
                thread = appThread("t-1"),
                visibleTurnItems = listOf(
                    ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", tailV1.id, tailV1),
                ),
            ),
            historyCursor = "cursor-1",
            hasMoreHistory = true,
            windowTurnStart = ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", promptV1.id, promptV1),
        )
        assertNotNull(sync.seed(cached, synchronized = false))
        assertEquals(listOf("prompt-0", "tail-1"), sync.projection?.visibleTurnItems?.map { it.item.id })

        // Page 1 inserts mid-1 BELOW the pinned prompt: [prompt-0, mid-1, tail-1].
        val req1 = assertNotNull(sync.beginHistoryPage("t-1", "cursor-1"))
        assertTrue(
            sync.applyHistoryPage(
                "t-1",
                req1,
                ThreadHistoryPage(
                    snapshotSequence = 50,
                    items = listOf(ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", midItem.id, midItem)),
                    nextCursor = "cursor-2",
                    hasMoreHistory = true,
                ),
            ),
        )
        assertEquals(listOf("prompt-0", "mid-1", "tail-1"), sync.projection?.visibleTurnItems?.map { it.item.id })

        // Same-sequence authoritative HTTP 200 revalidation arrives: pin stays FIRST, mid-1 stays between pin and tail!
        val auth1 = ThreadSnapshot(
            snapshotSequence = 50,
            projection = ThreadProjection(
                thread = appThread("t-1"),
                visibleTurnItems = listOf(
                    ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", tailV2.id, tailV2),
                ),
            ),
            historyCursor = "cursor-1",
            hasMoreHistory = true,
            windowTurnStart = ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", promptV2.id, promptV2),
        )
        assertNotNull(sync.seed(auth1, synchronized = true))
        assertEquals(listOf("prompt-0", "mid-1", "tail-1"), sync.projection?.visibleTurnItems?.map { it.item.id })
        assertEquals("Giant turn prompt v2", (sync.projection?.visibleTurnItems?.first()?.item?.content as? TurnItem.Content.UserMessageContent)?.value?.text)
        assertEquals("Tail v2", (sync.projection?.visibleTurnItems?.last()?.item?.content as? TurnItem.Content.AssistantMessageContent)?.value?.text)
        assertEquals("cursor-2", sync.history.historyCursor)

        // Page 2 closes the gap with [prev-0, prompt-0]: [prev-0, prompt-0, mid-1, tail-1].
        val req2 = assertNotNull(sync.beginHistoryPage("t-1", "cursor-2"))
        assertTrue(
            sync.applyHistoryPage(
                "t-1",
                req2,
                ThreadHistoryPage(
                    snapshotSequence = 50,
                    items = listOf(
                        ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", prevTurn.id, prevTurn),
                        ProjectedTurnItem(1, TurnItemVisibility.Local, "t-1", promptV2.id, promptV2),
                    ),
                    nextCursor = null,
                    hasMoreHistory = false,
                ),
            ),
        )
        assertEquals(listOf("prev-0", "prompt-0", "mid-1", "tail-1"), sync.projection?.visibleTurnItems?.map { it.item.id })

        // Second same-sequence authoritative revalidation after gap closed: prev-0 stays before prompt-0!
        val auth2 = ThreadSnapshot(
            snapshotSequence = 50,
            projection = ThreadProjection(
                thread = appThread("t-1"),
                visibleTurnItems = listOf(
                    ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", tailV3.id, tailV3),
                ),
            ),
            historyCursor = "cursor-1",
            hasMoreHistory = true,
            windowTurnStart = ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", promptV3.id, promptV3),
        )
        assertNotNull(sync.seed(auth2, synchronized = true))
        assertEquals(listOf("prev-0", "prompt-0", "mid-1", "tail-1"), sync.projection?.visibleTurnItems?.map { it.item.id })
        assertEquals("Giant turn prompt v3", (sync.projection?.visibleTurnItems?.get(1)?.item?.content as? TurnItem.Content.UserMessageContent)?.value?.text)
        assertEquals("Tail v3", (sync.projection?.visibleTurnItems?.last()?.item?.content as? TurnItem.Content.AssistantMessageContent)?.value?.text)

        // Shifted pin topology triggers clean full replacement instead of corrupting order.
        val otherPin = userItem("other-pin", "t-1", ordinal = 2, text = "Different pin")
        val shifted = ThreadSnapshot(
            snapshotSequence = 50,
            projection = ThreadProjection(
                thread = appThread("t-1"),
                visibleTurnItems = listOf(
                    ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", tailV3.id, tailV3),
                ),
            ),
            historyCursor = "cursor-shifted",
            hasMoreHistory = true,
            windowTurnStart = ProjectedTurnItem(0, TurnItemVisibility.Local, "t-1", otherPin.id, otherPin),
        )
        assertNotNull(sync.seed(shifted, synchronized = true))
        assertEquals(listOf("other-pin", "tail-1"), sync.projection?.visibleTurnItems?.map { it.item.id })
        assertEquals("cursor-shifted", sync.history.historyCursor)
    }

    @Test
    fun narrowerSameSequenceRefreshResetsPaginationInsteadOfDroppingMiddleTurns() {
        val sync = ThreadSync()
        sync.begin("t-narrow", awaitsMarker = false)

        val i0 = userItem("i-0", "t-narrow", ordinal = 0, text = "Old paged turn")
        val i1 = userItem("i-1", "t-narrow", ordinal = 1, text = "Middle turn 1")
        val i2 = assistantItem("i-2", "t-narrow", ordinal = 2, text = "Middle turn 2")
        val i3 = userItem("i-3", "t-narrow", ordinal = 3, text = "Recent turn 3")
        val i4 = assistantItem("i-4", "t-narrow", ordinal = 4, text = "Recent turn 4")

        // WS loads wider 4-item window [i-1..i-4] at seq 60.
        val wide = ThreadSnapshot(
            snapshotSequence = 60,
            projection = ThreadProjection(
                thread = appThread("t-narrow"),
                visibleTurnItems = listOf(i1, i2, i3, i4).mapIndexed { idx, item ->
                    ProjectedTurnItem(idx, TurnItemVisibility.Local, "t-narrow", item.id, item)
                },
            ),
            historyCursor = "cur-before-i1",
            hasMoreHistory = true,
        )
        assertNotNull(sync.seed(wide, synchronized = true))

        // User pages in older item i-0 (exhausting history).
        val req = assertNotNull(sync.beginHistoryPage("t-narrow", "cur-before-i1"))
        assertTrue(
            sync.applyHistoryPage(
                "t-narrow",
                req,
                ThreadHistoryPage(
                    snapshotSequence = 60,
                    items = listOf(ProjectedTurnItem(0, TurnItemVisibility.Local, "t-narrow", i0.id, i0)),
                    nextCursor = null,
                    hasMoreHistory = false,
                ),
            ),
        )
        assertEquals(listOf("i-0", "i-1", "i-2", "i-3", "i-4"), sync.projection?.visibleTurnItems?.map { it.item.id })

        // Delayed HTTP /bounded response at the SAME sequence 60 arrives with only [i-3, i-4] and cursor "cur-before-i3".
        // Even though [i-3, i-4] overlaps oldTail [i-1..i-4], merging would drop i-1 and i-2 permanently with no cursor.
        // Instead it must reset pagination to [i-3, i-4] with cursor "cur-before-i3" so i-1..i-2 remain recoverable.
        val narrow = ThreadSnapshot(
            snapshotSequence = 60,
            projection = ThreadProjection(
                thread = appThread("t-narrow"),
                visibleTurnItems = listOf(i3, i4).mapIndexed { idx, item ->
                    ProjectedTurnItem(idx, TurnItemVisibility.Local, "t-narrow", item.id, item)
                },
            ),
            historyCursor = "cur-before-i3",
            hasMoreHistory = true,
        )
        assertNotNull(sync.seed(narrow, synchronized = true))
        assertEquals(listOf("i-3", "i-4"), sync.projection?.visibleTurnItems?.map { it.item.id })
        assertTrue(sync.history.hasMoreHistory)
        assertEquals("cur-before-i3", sync.history.historyCursor)
    }
}
