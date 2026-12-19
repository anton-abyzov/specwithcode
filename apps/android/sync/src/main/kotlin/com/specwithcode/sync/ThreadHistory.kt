package com.specwithcode.sync

import com.specwithcode.wire.ConversationMessage
import com.specwithcode.wire.ProjectedTurnItem
import com.specwithcode.wire.ThreadHistoryPage
import com.specwithcode.wire.ThreadProjection
import com.specwithcode.wire.TurnItem
import com.specwithcode.wire.TurnItemVisibility

/**
 * Older history of a bounded thread snapshot, paged from the machine. Port of client-runtime's
 * `threadHistoryMerge.ts`; pure, so it is unit tested.
 */
data class ThreadHistoryMeta(
    val historyCursor: String? = null,
    val hasMoreHistory: Boolean = false,
    val loading: Boolean = false,
    val error: String? = null,
    /** At least one older page was merged. */
    val expanded: Boolean = false,
    val generation: Int = 0,
    /**
     * The turn start the server sent beside a window that opens inside one long turn. That row
     * leads the timeline; older pages go below it until a page brings it again.
     */
    val windowTurnStartKey: String? = null,
) {
    /** The chat offers "Show earlier messages" for the machine's older pages. */
    val canLoadEarlier: Boolean get() = hasMoreHistory || error != null

    companion object {
        val EMPTY = ThreadHistoryMeta()
    }
}

/** One older-page request: the cursor it asked for and the snapshot it was asked against. */
data class HistoryRequest(val cursor: String, val generation: Int)

object ThreadHistory {
    fun key(row: ProjectedTurnItem): String = "${row.sourceThreadId}:${row.sourceItemId}"

    private fun isLocal(projection: ThreadProjection, row: ProjectedTurnItem): Boolean =
        row.visibility == TurnItemVisibility.Local || row.sourceThreadId == projection.thread.id

    private fun renumber(rows: List<ProjectedTurnItem>) = ThreadReducer.renumber(rows)

    /**
     * Places a bounded snapshot's window turn start at the head of the timeline. Returns the
     * projection and the key older pages go below, or null when there is none or the window
     * already holds it.
     */
    fun withWindowTurnStart(projection: ThreadProjection, turnStart: ProjectedTurnItem?): Pair<ThreadProjection, String?> {
        turnStart ?: return projection to null
        val key = key(turnStart)
        if (projection.visibleTurnItems.any { key(it) == key }) return projection to null
        val local = isLocal(projection, turnStart)
        val hasItem = projection.turnItems.any { it.id == turnStart.sourceItemId }
        return projection.copy(
            turnItems = if (local && !hasItem) listOf(turnStart.item) + projection.turnItems else projection.turnItems,
            visibleTurnItems = renumber(listOf(turnStart) + projection.visibleTurnItems),
        ) to key
    }

    /** Item types a bounded window keeps in `turnItems` without showing them until their page loads. */
    private val RETAINED_OUTSIDE_WINDOW = setOf("run_interrupt_request", "user_input_request", "approval_request")

    /**
     * Merges an older page into the live projection: deduplicated by source thread and item,
     * older first, newer live rows kept. A live item hidden while the page was on its way is not
     * brought back, except a retained interrupt request that is visible again, and a row of a run
     * rolled back meanwhile stays hidden.
     */
    fun mergeOlder(projection: ThreadProjection, older: List<ProjectedTurnItem>, windowTurnStartKey: String? = null): ThreadProjection {
        if (older.isEmpty()) return projection
        val pinIndex = windowTurnStartKey?.let { pin -> projection.visibleTurnItems.indexOfFirst { key(it) == pin } } ?: -1
        var beforePin = pinIndex < 0 || older.any { key(it) == windowTurnStartKey }
        val existing = projection.visibleTurnItems.mapTo(HashSet()) { key(it) }
        val items = LinkedHashMap<String, TurnItem>()
        projection.turnItems.forEach { items[it.id] = it }
        val prepended = mutableListOf<ProjectedTurnItem>()
        val belowPin = mutableListOf<ProjectedTurnItem>()
        for (pageRow in older) {
            var row = pageRow
            val key = key(row)
            if (key == windowTurnStartKey && pinIndex >= 0) {
                beforePin = false
                continue
            }
            if (key in existing) continue
            if (isLocal(projection, row)) {
                val current = items[row.sourceItemId]
                if (current != null) {
                    // Retained outside the window on purpose: interrupt requests and open cards.
                    if (current.type !in RETAINED_OUTSIDE_WINDOW) continue
                    if (!ThreadReducer.isVisible(current, projection.runs)) continue
                    row = row.copy(item = current)
                } else if (!ThreadReducer.isVisible(row.item, projection.runs)) {
                    // A rollback that reached the stream after the page was read hides the page's
                    // copy too; client-runtime checks only items it already holds.
                    continue
                }
            }
            existing += key
            (if (beforePin) prepended else belowPin) += row
        }
        if (prepended.isEmpty() && belowPin.isEmpty()) return projection
        val visible = if (pinIndex < 0) {
            prepended + projection.visibleTurnItems
        } else {
            prepended + projection.visibleTurnItems.subList(0, pinIndex + 1) + belowPin +
                projection.visibleTurnItems.subList(pinIndex + 1, projection.visibleTurnItems.size)
        }
        for (row in prepended + belowPin) {
            if (isLocal(projection, row) && row.sourceItemId !in items) items[row.sourceItemId] = row.item
        }
        return projection.copy(turnItems = items.values.toList(), visibleTurnItems = renumber(visible))
    }

    /**
     * Puts an older page's messages ahead of the ones held. A bounded snapshot carries only its
     * window's messages, so a coordinator chat built from messages needs these to grow.
     */
    fun mergeOlderMessages(projection: ThreadProjection, older: List<ConversationMessage>?): ThreadProjection {
        if (older.isNullOrEmpty()) return projection
        if (older.indices.all { projection.messages.getOrNull(it)?.id == older[it].id }) return projection
        val held = projection.messages.associateBy { it.id }
        val moved = older.mapTo(HashSet()) { it.id }
        return projection.copy(messages = older.map { held[it.id] ?: it } + projection.messages.filter { it.id !in moved })
    }

    /** The history state after [page] merged. */
    fun afterPage(current: ThreadHistoryMeta, page: ThreadHistoryPage): ThreadHistoryMeta {
        val key = current.windowTurnStartKey
        val gapClosed = key == null || !page.hasMoreHistory || page.items.any { key(it) == key }
        return ThreadHistoryMeta(
            generation = current.generation,
            historyCursor = if (page.hasMoreHistory) page.nextCursor else null,
            hasMoreHistory = page.hasMoreHistory,
            loading = false,
            error = null,
            expanded = true,
            windowTurnStartKey = if (gapClosed) null else key,
        )
    }
}

/** One automatic fill or explicit reveal. Only rows older than the original
 * window count; live replies cannot satisfy a request for earlier messages. */
class HistoryReveal(
    rows: List<TranscriptRow> = emptyList(),
    private val hidden: Int = 0,
    private val target: Int = 24,
    pin: String? = null,
) {
    companion object {
        // Staleness pauses the batch. Only a new mode or snapshot may renew its budget.
        fun scope(chat: ChatState, detail: TimelineDetail) = chat.historyGeneration to detail
    }

    // A pinned turn start stays above the gap. Count additions before
    // the next held row, even when the pin remains at position zero.
    private val boundary = rows.drop(hidden).firstOrNull { it.id != pin }?.id
    private val previous = rows.mapTo(HashSet()) { it.id }
    private val cursors = HashSet<String>()
    val anchor = boundary ?: rows.getOrNull(hidden)?.id
    private var restoredIndex = if (hidden > 0) -1 else rows.indexOfFirst { it.id == anchor }
    private var readerMoved = false

    fun onReaderDrag() { readerMoved = true }

    fun shouldRestore(rows: List<TranscriptRow>): Boolean {
        if (readerMoved || anchor == null) return false
        val index = rows.indexOfFirst { it.id == anchor }
        if (index < 0 || index == restoredIndex) return false
        restoredIndex = index
        return true
    }

    fun more(rows: List<TranscriptRow>, cursor: String?, error: String?): Boolean {
        if (cursor == null || cursors.size >= 32 || (error != null && cursors.isNotEmpty())) return false
        if (hidden >= target) return false
        var count = hidden
        for (row in rows) {
            if (row.id == boundary) break
            if (row.id !in previous && ++count >= target) return false
        }
        return cursors.add(cursor)
    }
}
