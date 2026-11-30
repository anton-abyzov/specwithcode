package com.specwithcode.sync

import com.specwithcode.wire.ProjectedTurnItem
import com.specwithcode.wire.ThreadHistoryPage
import com.specwithcode.wire.ThreadProjection
import com.specwithcode.wire.ThreadSnapshot
import com.specwithcode.wire.ThreadStreamItem
import com.specwithcode.wire.ThreadStreamItemSerializer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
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
        assertTrue(state.beginHistoryPage("c1"))
        // One request at a time.
        assertFalse(state.beginHistoryPage("c1"))
        val sequence = state.sequence
        // A reconnect brings a fresh window with its own cursor while the page is out.
        state.seed(snapshot.copy(projection = window(row("d", 4)), historyCursor = "c2", hasMoreHistory = true))
        assertFalse(state.applyHistoryPage("c1", ThreadHistoryPage(1, listOf(row("a", 1)), null, false)))
        assertFalse(state.failHistoryPage("c1", "late"))
        assertEquals(listOf("d"), ids(state.projection!!))
        assertEquals("c2", state.history.historyCursor)
        assertFalse(state.history.loading)
        // A page never moves the event sequence.
        assertTrue(state.beginHistoryPage("c2"))
        assertTrue(state.applyHistoryPage("c2", ThreadHistoryPage(1, listOf(row("a", 1)), null, false)))
        assertEquals(sequence, state.sequence)
        assertEquals(listOf("a", "d"), ids(state.projection!!))
        assertFalse(state.history.canLoadEarlier)
    }

    @Test
    fun aFullSnapshotOffersNoOlderPages() {
        val state = ThreadState()
        state.seed(snapshot)
        assertFalse(state.history.canLoadEarlier)
        assertFalse(state.beginHistoryPage("anything"))
    }
}
