package com.specwithcode.sync

import com.specwithcode.wire.ProjectedTurnItem
import com.specwithcode.wire.RunStatus
import com.specwithcode.wire.ThreadHistoryPage
import com.specwithcode.wire.ThreadProjection
import com.specwithcode.wire.ThreadSnapshot
import com.specwithcode.wire.ThreadStreamItem
import com.specwithcode.wire.ThreadStreamItemSerializer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

/** The merge rules of client-runtime's `threadHistoryMerge.ts`, on the recorded thread fixture. */
class ThreadHistoryTest {
    private val snapshot: ThreadSnapshot =
        (TestData.decode(ThreadStreamItemSerializer, "threadStreamItem.snapshot.json") as ThreadStreamItem.Snapshot).snapshot
    private val base: ThreadProjection = snapshot.projection
    private val template: ProjectedTurnItem = base.visibleTurnItems.single()

    private fun row(id: String, ordinal: Int): ProjectedTurnItem =
        template.copy(sourceItemId = id, item = template.item.copy(id = id, ordinal = ordinal))

    private fun window(vararg rows: ProjectedTurnItem): ThreadProjection =
        base.copy(visibleTurnItems = ThreadReducer.renumber(rows.toList()), turnItems = rows.map { it.item })

    private fun ids(projection: ThreadProjection) = projection.visibleTurnItems.map { it.sourceItemId }

    @Test
    fun anOlderPageGoesFirstWithoutRepeatsAndRenumbered() {
        val merged = ThreadHistory.mergeOlder(window(row("c", 3), row("d", 4)), listOf(row("a", 1), row("b", 2), row("c", 3)))
        assertEquals(listOf("a", "b", "c", "d"), ids(merged))
        assertEquals(listOf(0, 1, 2, 3), merged.visibleTurnItems.map { it.position })
        assertEquals(setOf("a", "b", "c", "d"), merged.turnItems.map { it.id }.toSet())
    }

    @Test
    fun anItemTheLiveStreamAlreadyHoldsIsNotBroughtBack() {
        // "b" is held (a live event hid its row while the page was on its way).
        val live = window(row("c", 3)).let { it.copy(turnItems = it.turnItems + row("b", 2).item) }
        val merged = ThreadHistory.mergeOlder(live, listOf(row("a", 1), row("b", 2)))
        assertEquals(listOf("a", "c"), ids(merged))
    }

    @Test
    fun aRowOfARunRolledBackWhileThePageWasOutStaysHidden() {
        val run = base.runs.first()
        val live = window(row("c", 3)).let { it.copy(runs = it.runs.map { r -> if (r.id == run.id) r.copy(status = RunStatus.RolledBack) else r }) }
        val rolledBack = row("b", 2).let { it.copy(item = it.item.copy(runId = run.id)) }
        val merged = ThreadHistory.mergeOlder(live, listOf(row("a", 1).let { it.copy(item = it.item.copy(runId = null)) }, rolledBack))
        assertEquals(listOf("a", "c"), ids(merged))
    }

    @Test
    fun aWindowTurnStartLeadsAndOlderPagesGoBelowItUntilAPageBringsIt() {
        val start = row("t", 1)
        val (seeded, key) = ThreadHistory.withWindowTurnStart(window(row("x", 9)), start)
        assertEquals(listOf("t", "x"), ids(seeded))
        val pinned = ThreadHistory.mergeOlder(seeded, listOf(row("u", 5)), key)
        assertEquals(listOf("t", "u", "x"), ids(pinned))
        // The page that reaches the turn start puts what is older above it.
        val closed = ThreadHistory.mergeOlder(pinned, listOf(row("s", 0), row("t", 1), row("v", 2)), key)
        assertEquals(listOf("s", "t", "v", "u", "x"), ids(closed))
        val meta = ThreadHistory.afterPage(ThreadHistoryMeta(historyCursor = "c", hasMoreHistory = true, windowTurnStartKey = key), ThreadHistoryPage(1, listOf(row("t", 1)), "d", true))
        assertNull(meta.windowTurnStartKey)
        assertTrue(meta.expanded)
    }

    @Test
    fun aWindowThatHoldsItsTurnStartNeedsNoPin() {
        val held = window(row("t", 1), row("x", 9))
        val (same, key) = ThreadHistory.withWindowTurnStart(held, row("t", 1))
        assertSame(held, same)
        assertNull(key)
    }

    @Test
    fun olderMessagesGoAheadAndAHeldCopyKeepsItsNewerText() {
        val message = base.messages.first()
        val older = message.copy(id = "m_old", text = "older")
        val stale = message.copy(text = "stale page copy")
        val merged = ThreadHistory.mergeOlderMessages(base, listOf(older, stale))
        assertEquals(listOf("m_old", message.id), merged.messages.map { it.id })
        assertEquals(message.text, merged.messages.last().text)
        assertSame(base, ThreadHistory.mergeOlderMessages(base, null))
    }

    @Test
    fun aPageForACursorANewerSnapshotReplacedIsDropped() {
        val state = ThreadState()
        state.seed(snapshot.copy(projection = window(row("c", 3)), historyCursor = "c1", hasMoreHistory = true))
        val first = assertNotNull(state.beginHistoryPage("c1"))
        // One request at a time.
        assertNull(state.beginHistoryPage("c1"))
        val sequence = state.sequence
        // A reconnect brings a fresh window with its own cursor while the page is out.
        state.seed(snapshot.copy(projection = window(row("d", 4)), historyCursor = "c2", hasMoreHistory = true))
        assertFalse(state.applyHistoryPage(first, ThreadHistoryPage(1, listOf(row("a", 1)), null, false)))
        assertFalse(state.failHistoryPage(first, "late"))
        assertEquals(listOf("d"), ids(state.projection!!))
        assertEquals("c2", state.history.historyCursor)
        assertFalse(state.history.loading)
        // A page never moves the event sequence.
        val second = assertNotNull(state.beginHistoryPage("c2"))
        assertTrue(state.applyHistoryPage(second, ThreadHistoryPage(1, listOf(row("a", 1)), null, false)))
        assertEquals(sequence, state.sequence)
        assertEquals(listOf("a", "d"), ids(state.projection!!))
        assertFalse(state.history.canLoadEarlier)
    }

    @Test
    fun aReconnectThatKeepsTheCursorStillDropsTheEarlierRequest() {
        val state = ThreadState()
        val bounded = snapshot.copy(projection = window(row("c", 3)), historyCursor = "c1", hasMoreHistory = true)
        state.seed(bounded)
        val before = assertNotNull(state.beginHistoryPage("c1"))
        // The same window and cursor again, then a new request for it.
        state.seed(bounded)
        val after = assertNotNull(state.beginHistoryPage("c1"))
        // The first answer lands neither its rows nor its failure on the new request.
        assertFalse(state.applyHistoryPage(before, ThreadHistoryPage(1, listOf(row("a", 1)), null, false)))
        assertFalse(state.failHistoryPage(before, "late"))
        assertTrue(state.history.loading)
        assertEquals(listOf("c"), ids(state.projection!!))
        assertTrue(state.applyHistoryPage(after, ThreadHistoryPage(1, listOf(row("b", 2)), null, false)))
        assertEquals(listOf("b", "c"), ids(state.projection!!))
    }

    @Test
    fun aFullSnapshotOffersNoOlderPages() {
        val state = ThreadState()
        state.seed(snapshot)
        assertFalse(state.history.canLoadEarlier)
        assertNull(state.beginHistoryPage("anything"))
    }

    @Test fun revealSkipsFilteredPagesAndCountsOnlyEarlierRows() {
        fun message(id: String) = TranscriptRow(id, TranscriptRow.Kind.Assistant(id, false))
        val held = listOf(message("oldest"), message("latest"))
        val live = held + (1..30).map { message("new$it") }
        val batch = HistoryReveal(held)
        for (page in 1..12) assertTrue(batch.more(live, "cursor$page", null))
        val added = (1..24).map { message("old$it") }
        assertTrue(batch.more(added.drop(1) + live, "partial", null))
        assertFalse(batch.more(added + live, "done", null))
        assertTrue(batch.shouldRestore(added + live))
        assertFalse(batch.shouldRestore(added + live))
        val pinned = HistoryReveal(held, pin = "oldest")
        assertFalse(pinned.more(listOf(held.first()) + added + held.last(), "atTarget", null))
        val auto = HistoryReveal()
        assertTrue(auto.more(emptyList(), "c", null))
        assertFalse(auto.more(emptyList(), "c", null))
        assertFalse(HistoryReveal().more(added, "atTarget", null))
        assertFalse(HistoryReveal().more(emptyList(), null, null))
        val limited = HistoryReveal()
        for (n in 0..31) assertTrue(limited.more(emptyList(), "c$n", null))
        assertFalse(limited.more(emptyList(), "c32", null))
    }

    @Test fun anchorFollowsEachPrependBelowPinAndAfterLocalRevealUntilDrag() {
        val rows = (0..180).map { TranscriptRow("r$it", TranscriptRow.Kind.Assistant("line", false)) }
        for (hidden in listOf(0, 10)) {
            val held = rows.drop(24)
            val batch = HistoryReveal(held, hidden)
            assertEquals(held[hidden].id, batch.anchor)
            assertEquals(hidden > 0, batch.shouldRestore(held))
            assertTrue(batch.shouldRestore(rows.drop(19)))
            assertFalse(batch.shouldRestore(rows.drop(19)))
            assertTrue(batch.shouldRestore(rows.drop(2)))
            batch.onReaderDrag()
            assertFalse(batch.shouldRestore(rows))
        }
        val held = listOf(rows[2], rows[26])
        val batch = HistoryReveal(held, pin = "r2")
        assertEquals("r26", batch.anchor)
        assertFalse(batch.shouldRestore(held + rows.drop(27)))
        assertTrue(batch.shouldRestore(listOf(rows[2]) + rows.drop(21)))
        assertTrue(batch.shouldRestore(rows))
        assertEquals("r2", HistoryReveal(held.take(1), pin = "r2").anchor)
    }

    @Test fun transientStalenessKeepsTheExhaustedRevealUntilSnapshotOrModeChanges() {
        val live = ChatState("", "", machineLabel = "", machineOnline = true, isLoaded = true, historyGeneration = 7)
        val batches = mutableMapOf<Pair<Int, TimelineDetail>, HistoryReveal>()
        fun batch(chat: ChatState, detail: TimelineDetail = TimelineDetail.Concise) =
            batches.getOrPut(HistoryReveal.scope(chat, detail)) { HistoryReveal() }
        for (page in 1..32) assertTrue(batch(live).more(emptyList(), "c$page", null))
        val stale = live.copy(isStale = true)
        assertTrue(batch(stale) === batch(live))
        assertFalse(batch(stale.copy(isStale = false)).more(emptyList(), "c33", null))
        assertTrue(batch(live.copy(historyGeneration = 8)).more(emptyList(), "c33", null))
        assertTrue(batch(live, TimelineDetail.Verbose) !== batch(live))
    }

    @Test fun stalledPageStopsAndCanBeRetried() {
        val state = ThreadState()
        state.seed(snapshot.copy(projection = window(row("d", 4)), historyCursor = "c", hasMoreHistory = true))
        val request = assertNotNull(state.beginHistoryPage("c"))
        assertFalse(state.applyHistoryPage(request, ThreadHistoryPage(1, emptyList(), "c", true)))
        assertFalse(state.history.loading)
        assertNotNull(state.history.error)
        assertNotNull(state.beginHistoryPage("c"))
    }
}
