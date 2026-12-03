package com.specwithcode.sync

import com.specwithcode.wire.DomainEvent
import com.specwithcode.wire.ProjectedTurnItem
import com.specwithcode.wire.Run
import com.specwithcode.wire.RunStatus
import com.specwithcode.wire.ThreadProjection
import com.specwithcode.wire.ThreadHistoryPage
import com.specwithcode.wire.ThreadSnapshot
import com.specwithcode.wire.ThreadStreamItem
import com.specwithcode.wire.TurnItem
import com.specwithcode.wire.TurnItemVisibility
import com.specwithcode.wire.UserMessageInputIntent

// Port of the event handling in packages/client-runtime/src/state/orchestrationV2Projection.ts,
// limited to the parts of the projection the app decodes.

object ThreadReducer {
    /**
     * Applies one committed event to the projection of the same thread. [partialTimeline] is set
     * for bounded snapshots, which hold only recent history.
     */
    fun apply(
        event: DomainEvent,
        projection: ThreadProjection,
        partialTimeline: Boolean = false,
        latestLocalTurnOrdinal: Int? = null,
    ): ThreadProjection {
        if (event.threadId != projection.thread.id) return projection
        return when (val payload = event.payload) {
            is DomainEvent.Payload.Thread -> projection.copy(
                thread = payload.thread,
                // Visited tracking is read state, not activity.
                updatedAt = if (event.type != "thread.visited" && event.type != "thread.marked-unread") event.occurredAt else projection.updatedAt,
            )

            is DomainEvent.Payload.RunPayload -> {
                // Only run.prompt-suggested sets the suggestion; a run snapshot keeps it.
                val run = if (payload.run.promptSuggestion == null) {
                    payload.run.copy(promptSuggestion = projection.runs.firstOrNull { it.id == payload.run.id }?.promptSuggestion)
                } else {
                    payload.run
                }
                val next = projection.copy(updatedAt = event.occurredAt, runs = upsert(projection.runs, run) { it.id })
                next.copy(visibleTurnItems = activeVisibleTurnItems(next))
            }

            is DomainEvent.Payload.PromptSuggestionPayload -> {
                val suggested = payload.value
                val index = projection.runs.indexOfFirst { it.id == suggested.runId }
                if (index < 0) return projection
                val runs = projection.runs.toMutableList()
                runs[index] = runs[index].copy(promptSuggestion = suggested.promptSuggestion)
                projection.copy(updatedAt = event.occurredAt, runs = runs)
            }

            is DomainEvent.Payload.Message ->
                projection.copy(updatedAt = event.occurredAt, messages = upsert(projection.messages, payload.message) { it.id })

            is DomainEvent.Payload.Plan ->
                projection.copy(updatedAt = event.occurredAt, plans = upsert(projection.plans, payload.plan) { it.id })

            is DomainEvent.Payload.RuntimeRequestPayload ->
                projection.copy(updatedAt = event.occurredAt, runtimeRequests = upsert(projection.runtimeRequests, payload.request) { it.id })

            is DomainEvent.Payload.TurnItemPayload -> {
                val item = payload.item
                if (partialTimeline && projection.turnItems.none { it.id == item.id } &&
                    shouldDropMissingPartialItem(projection, item, latestLocalTurnOrdinal)
                ) {
                    return projection
                }
                val next = projection.copy(updatedAt = event.occurredAt, turnItems = upsert(projection.turnItems, item) { it.id })
                val visible = if (isVisible(item, next.runs)) {
                    upsertVisible(next, item, partialTimeline, latestLocalTurnOrdinal)
                } else {
                    removeVisible(next.visibleTurnItems, item.id)
                }
                next.copy(visibleTurnItems = visible)
            }

            is DomainEvent.Payload.Unknown -> projection.copy(updatedAt = event.occurredAt)
        }
    }

    /** Rolled-back runs leave no rows, and a queued message whose run was cancelled never reached the provider. */
    fun isVisible(item: TurnItem, runs: List<Run>): Boolean {
        val runId = item.runId ?: return true
        val run = runs.firstOrNull { it.id == runId } ?: return true
        if (run.status == RunStatus.RolledBack) return false
        val content = item.content
        if (run.status == RunStatus.Cancelled && content is TurnItem.Content.UserMessageContent &&
            content.value.inputIntent == UserMessageInputIntent.QueuedTurn
        ) {
            return false
        }
        return true
    }

    internal fun activeVisibleTurnItems(projection: ThreadProjection): List<ProjectedTurnItem> {
        val rows = projection.visibleTurnItems
        val kept = rows.filter { it.visibility != TurnItemVisibility.Local || isVisible(it.item, projection.runs) }
        return if (kept.size == rows.size) rows else renumber(kept)
    }

    internal fun removeVisible(rows: List<ProjectedTurnItem>, itemId: String): List<ProjectedTurnItem> {
        val index = rows.indexOfFirst { it.sourceItemId == itemId }
        if (index < 0) return rows
        return renumber(rows.toMutableList().also { it.removeAt(index) })
    }

    internal fun renumber(rows: List<ProjectedTurnItem>): List<ProjectedTurnItem> =
        rows.mapIndexed { index, row -> if (row.position == index) row else row.copy(position = index) }

    /**
     * Rebuilds `projection.turnItems` when a `compact=1` snapshot omitted the duplicate array or
     * carried only out-of-window dependency items. Unions existing `turnItems` with all local rows
     * in `visibleTurnItems`, deduplicating by `TurnItem.id`.
     */
    fun expandCompactTurnItems(projection: ThreadProjection): ThreadProjection {
        if (projection.visibleTurnItems.isEmpty()) return projection
        val threadId = projection.thread.id
        val existingIds = HashSet<String>(projection.turnItems.size + projection.visibleTurnItems.size)
        for (item in projection.turnItems) existingIds.add(item.id)
        var missing: ArrayList<TurnItem>? = null
        for (row in projection.visibleTurnItems) {
            if ((row.visibility == TurnItemVisibility.Local || row.sourceThreadId == threadId) && existingIds.add(row.item.id)) {
                if (missing == null) missing = ArrayList(projection.visibleTurnItems.size)
                missing.add(row.item)
            }
        }
        return if (missing == null) projection else projection.copy(turnItems = projection.turnItems + missing)
    }

    internal fun oldestLocalOrdinal(rows: List<ProjectedTurnItem>): Int? =
        rows.filter { it.visibility == TurnItemVisibility.Local }.minOfOrNull { it.item.ordinal }

    internal fun shouldDropMissingPartialItem(projection: ThreadProjection, item: TurnItem, latestLocalTurnOrdinal: Int?): Boolean {
        if (projection.visibleTurnItems.any { it.sourceItemId == item.id }) return false
        if (latestLocalTurnOrdinal != null && item.ordinal <= latestLocalTurnOrdinal) return true
        val oldest = oldestLocalOrdinal(projection.visibleTurnItems)
        return oldest != null && item.ordinal < oldest
    }

    internal fun upsertVisible(
        projection: ThreadProjection,
        item: TurnItem,
        partialTimeline: Boolean,
        latestLocalTurnOrdinal: Int?,
    ): List<ProjectedTurnItem> {
        val rows = projection.visibleTurnItems
        val index = rows.indexOfFirst { it.sourceItemId == item.id }
        val row = ProjectedTurnItem(position = 0, visibility = TurnItemVisibility.Local, sourceThreadId = item.threadId, sourceItemId = item.id, item = item)
        if (index >= 0) {
            val previous = rows[index]
            if (previous.visibility == TurnItemVisibility.Local && previous.sourceThreadId == row.sourceThreadId && previous.item == item) {
                return rows
            }
        } else if (partialTimeline && shouldDropMissingPartialItem(projection, item, latestLocalTurnOrdinal)) {
            return rows
        }
        val updated = rows.toMutableList()
        if (index >= 0) updated.removeAt(index)
        val insertion = updated.indexOfFirst { candidate ->
            candidate.visibility == TurnItemVisibility.Local &&
                (candidate.item.ordinal > item.ordinal || (candidate.item.ordinal == item.ordinal && candidate.item.id > item.id))
        }
        if (insertion < 0) updated.add(row) else updated.add(insertion, row)
        return renumber(updated)
    }
}

/** One open thread as its subscription builds it. */
class ThreadState {
    var projection: ThreadProjection? = null
        private set

    /** The last sequence applied: the snapshot's, then each event's. */
    var sequence: Int? = null
        private set

    /** The projection is current on this subscription: a snapshot arrived or the replay finished. */
    var isSynchronized: Boolean = false
        private set

    /** The snapshot was a bounded window of recent history. */
    var partialTimeline: Boolean = false
        private set

    var latestLocalTurnOrdinal: Int? = null
        private set

    /** False after a known item could not be read: the next subscription takes a fresh snapshot. */
    private var cursorValid = true

    /** The sequence to resume from, when a projection is held and nothing was lost since. */
    val resumeSequence: Int? get() = if (projection == null || !cursorValid) null else sequence

    /**
     * Call before subscribing. Without the completion marker ([awaitsMarker] false) a resumed
     * subscription counts as live at once, as client-runtime threads.ts does; a fresh one is
     * live once its snapshot lands.
     */
    fun beginSubscription(awaitsMarker: Boolean = true) {
        isSynchronized = !awaitsMarker && resumeSequence != null
    }

    /** Forgets the cursor so the next subscription starts from a full snapshot. */
    fun invalidateCursor() {
        cursorValid = false
    }

    /** Clears every held projection, cursor, and history state (e.g. after server 404 thread_not_found). */
    fun clear() {
        projection = null
        sequence = null
        isSynchronized = false
        partialTimeline = false
        latestLocalTurnOrdinal = null
        cursorValid = true
        historyGeneration += 1
        history = ThreadHistoryMeta.EMPTY
        initialWindowPinKey = null
        pagedHistoryKeys.clear()
        pagedMessageIds.clear()
    }

    /** Applies one stream item. Returns true when anything visible changed. */
    fun apply(item: ThreadStreamItem): Boolean = when (item) {
        ThreadStreamItem.Synchronized -> {
            val changed = !isSynchronized
            isSynchronized = true
            changed
        }
        is ThreadStreamItem.Snapshot -> seed(item.snapshot, synchronized = true)
        is ThreadStreamItem.Event -> applyEvent(item.sequence, item.event)
        is ThreadStreamItem.Unknown -> false
    }

    /**
     * Takes a snapshot, from the stream or from `GET /api/orchestration/threads/{id}`. A snapshot
     * from the machine is current so it counts as synchronized at once; a cached snapshot starts
     * unsynchronized until `304 Not Modified`, a fresh snapshot, or the stream confirms it.
     *
     * Never rolls back to an older sequence (`snapshot.snapshotSequence < sequence`), and ignores
     * non-authoritative same-sequence snapshots when state is already held. Returns `true` when
     * the snapshot was accepted and applied, or `false` when it was stale/ignored.
     *
     * When an authoritative same-sequence refresh arrives after older history has already been
     * paged in (`history.expanded`), refreshes the current window in place while preserving the
     * expanded older history, pin ordering, and cursor (falling back to full replacement when
     * window topology changed).
     */
    fun seed(snapshot: ThreadSnapshot, synchronized: Boolean = true): Boolean {
        val existing = projection
        val currentSeq = sequence
        if (existing != null && currentSeq != null) {
            if (snapshot.snapshotSequence < currentSeq) return false
            if (snapshot.snapshotSequence == currentSeq && !synchronized) return false
        }
        val expanded = ThreadReducer.expandCompactTurnItems(snapshot.projection)
        val (windowed, turnStartKey) = ThreadHistory.withWindowTurnStart(expanded, snapshot.windowTurnStart)
        if (synchronized && history.expanded && existing != null && currentSeq == snapshot.snapshotSequence) {
            val merged = ThreadHistory.mergeAuthoritativeWindow(
                existing = existing,
                incoming = windowed,
                existingInitialPinKey = initialWindowPinKey,
                incomingPinKey = turnStartKey,
                pagedHistoryKeys = pagedHistoryKeys,
                pagedMessageIds = pagedMessageIds,
            )
            if (merged != null) {
                projection = merged
                cursorValid = true
                isSynchronized = true
                latestLocalTurnOrdinal = snapshot.latestLocalTurnOrdinal ?: latestLocalTurnOrdinal
                return true
            }
        }
        projection = windowed
        sequence = snapshot.snapshotSequence
        cursorValid = true
        isSynchronized = synchronized
        // A bounded snapshot is partial only while older history remains (client-runtime
        // threads.ts); a complete window applies every item.
        partialTimeline = snapshot.hasMoreHistory == true || snapshot.historyCursor != null
        latestLocalTurnOrdinal = snapshot.latestLocalTurnOrdinal
        // A new snapshot replaces any older pages, so its cursor starts over with it, and a page
        // asked for before it is dropped even when the machine hands back the same cursor.
        historyGeneration += 1
        initialWindowPinKey = turnStartKey
        pagedHistoryKeys.clear()
        pagedMessageIds.clear()
        history = ThreadHistoryMeta(
            historyCursor = snapshot.historyCursor,
            hasMoreHistory = snapshot.hasMoreHistory == true && snapshot.historyCursor != null,
            windowTurnStartKey = turnStartKey,
        )
        return true
    }

    /** Marks the currently held projection as synchronized (e.g. after `304 Not Modified`). */
    fun confirmSynchronized(): Boolean {
        if (projection == null || isSynchronized) return false
        isSynchronized = true
        return true
    }

    /** Older history paged from the machine: its cursor, and whether a page is on its way. */
    var history: ThreadHistoryMeta = ThreadHistoryMeta.EMPTY
        private set

    /** Bumped by every snapshot, so a page asked for before it never lands on it. */
    private var historyGeneration = 0

    /** Pin key of the initial bounded window, retained after the gap closes for same-seq revalidation. */
    private var initialWindowPinKey: String? = null

    /** Keys of visible rows brought in by older-history pages on the current window. */
    private val pagedHistoryKeys = HashSet<String>()

    /** Message IDs brought in by older-history pages on the current window. */
    private val pagedMessageIds = HashSet<String>()

    /**
     * Marks a page request for [cursor]. Null when no page is due or one is already on its way;
     * otherwise the request to hand back with its result.
     */
    fun beginHistoryPage(cursor: String): HistoryRequest? {
        if (projection == null || history.loading || history.historyCursor != cursor) return null
        history = history.copy(loading = true, error = null)
        return HistoryRequest(cursor, historyGeneration)
    }

    private fun isCurrent(request: HistoryRequest): Boolean =
        request.generation == historyGeneration && history.loading && history.historyCursor == request.cursor

    /**
     * Merges an older page asked for with [request]. A page a newer snapshot replaced meanwhile is
     * dropped. The event sequence never moves: pages are older history.
     */
    fun applyHistoryPage(request: HistoryRequest, page: ThreadHistoryPage): Boolean {
        if (!isCurrent(request)) return false
        val current = projection ?: run {
            history = ThreadHistoryMeta.EMPTY
            return false
        }
        val beforeVisibleKeys = current.visibleTurnItems.mapTo(HashSet()) { ThreadHistory.key(it) }
        val beforeMessageIds = current.messages.mapTo(HashSet()) { it.id }
        val withOlder = ThreadHistory.mergeOlder(current, page.items, history.windowTurnStartKey)
        val merged = ThreadHistory.mergeOlderMessages(withOlder, page.messages)
        for (row in merged.visibleTurnItems) {
            val k = ThreadHistory.key(row)
            if (k !in beforeVisibleKeys) pagedHistoryKeys += k
        }
        for (msg in merged.messages) {
            if (msg.id !in beforeMessageIds) pagedMessageIds += msg.id
        }
        projection = merged
        history = ThreadHistory.afterPage(history, page)
        // Every older row is held now, so live events apply in full again.
        if (!history.hasMoreHistory) partialTimeline = false
        return true
    }

    /** [request] failed; kept only while it is still the one on its way. */
    fun failHistoryPage(request: HistoryRequest, message: String): Boolean {
        if (!isCurrent(request)) return false
        history = history.copy(loading = false, error = message)
        return true
    }

    private fun applyEvent(eventSequence: Int, event: DomainEvent): Boolean {
        val current = projection ?: return false
        val last = sequence
        if (last != null && eventSequence <= last) return false
        sequence = eventSequence
        val next = ThreadReducer.apply(event, current, partialTimeline, latestLocalTurnOrdinal)
        if (next == current) return false
        projection = next
        return true
    }
}
