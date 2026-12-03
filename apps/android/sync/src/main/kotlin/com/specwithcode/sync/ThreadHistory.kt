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
                    if (current.type != "run_interrupt_request") continue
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

    /**
     * Refreshes an already-expanded projection with an authoritative same-sequence bounded
     * snapshot from HTTP 200 without discarding older paged history or disturbing a pinned
     * giant-turn prompt.
     *
     * Returns `null` when the incoming snapshot's window topology no longer matches the expanded
     * timeline (e.g. different pin key or disjoint tail) so the caller falls back to full
     * replacement and resets history pagination cleanly.
     */
    fun mergeAuthoritativeWindow(
        existing: ThreadProjection,
        incoming: ThreadProjection,
        existingInitialPinKey: String?,
        incomingPinKey: String?,
        pagedHistoryKeys: Set<String>,
        pagedMessageIds: Set<String>,
    ): ThreadProjection? {
        if (existingInitialPinKey != incomingPinKey) return null

        val freshPin: ProjectedTurnItem?
        val freshTail: List<ProjectedTurnItem>
        if (incomingPinKey != null) {
            val first = incoming.visibleTurnItems.firstOrNull()
            if (first == null || key(first) != incomingPinKey) return null
            freshPin = first
            freshTail = incoming.visibleTurnItems.drop(1)
        } else {
            freshPin = null
            freshTail = incoming.visibleTurnItems
        }

        val freshTailKeys = freshTail.mapTo(HashSet()) { key(it) }
        if (incomingPinKey != null && existing.visibleTurnItems.none { key(it) == incomingPinKey }) {
            return null
        }

        val oldTailKeys = HashSet<String>()
        for (row in existing.visibleTurnItems) {
            val k = key(row)
            if (k == incomingPinKey || k in pagedHistoryKeys) continue
            oldTailKeys += k
        }
        if (oldTailKeys.isNotEmpty() && freshTailKeys.isNotEmpty() && oldTailKeys.none { it in freshTailKeys }) {
            return null
        }

        val mergedVisible = ArrayList<ProjectedTurnItem>(existing.visibleTurnItems.size + freshTail.size)
        for (row in existing.visibleTurnItems) {
            val k = key(row)
            if (incomingPinKey != null && k == incomingPinKey) {
                if (k !in freshTailKeys && freshPin != null) {
                    mergedVisible += freshPin
                }
            } else if (k in pagedHistoryKeys && k !in freshTailKeys) {
                mergedVisible += row
            }
        }
        mergedVisible.addAll(freshTail)

        val keptVisibleItemIds = mergedVisible.mapTo(HashSet()) { it.sourceItemId }
        val incomingItemIds = incoming.turnItems.mapTo(HashSet()) { it.id }
        val olderItems = existing.turnItems.filter { it.id in keptVisibleItemIds && it.id !in incomingItemIds }
        val mergedItems = olderItems + incoming.turnItems

        val incomingMsgIds = incoming.messages.mapTo(HashSet()) { it.id }
        val olderMsgs = existing.messages.filter { it.id in pagedMessageIds && it.id !in incomingMsgIds }
        val mergedMsgs = olderMsgs + incoming.messages

        return incoming.copy(
            messages = mergedMsgs,
            turnItems = mergedItems,
            visibleTurnItems = renumber(mergedVisible),
        )
    }

    /** The history state after [page] merged. */
    fun afterPage(current: ThreadHistoryMeta, page: ThreadHistoryPage): ThreadHistoryMeta {
        val key = current.windowTurnStartKey
        val gapClosed = key == null || !page.hasMoreHistory || page.items.any { key(it) == key }
        return ThreadHistoryMeta(
            historyCursor = page.nextCursor,
            hasMoreHistory = page.hasMoreHistory,
            loading = false,
            error = null,
            expanded = true,
            windowTurnStartKey = if (gapClosed) null else key,
        )
    }
}
