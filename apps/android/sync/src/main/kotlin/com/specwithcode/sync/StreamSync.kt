package com.specwithcode.sync

import com.specwithcode.wire.ShellSnapshot
import com.specwithcode.wire.ShellStreamItem
import com.specwithcode.wire.ShellStreamItemSerializer
import com.specwithcode.wire.ThreadHistoryPage
import com.specwithcode.wire.ThreadProjection
import com.specwithcode.wire.ThreadSnapshot
import com.specwithcode.wire.ThreadStreamItem
import com.specwithcode.wire.ThreadStreamItemSerializer
import com.specwithcode.wire.WireJson
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.util.logging.Level
import java.util.logging.Logger

internal val syncLog: Logger = Logger.getLogger("com.specwithcode.sync")

/**
 * A stream item of a known kind could not be read. Its change is lost, so the held cursor is
 * dropped and the caller resubscribes for a fresh snapshot instead of skipping past it.
 */
class StreamDivergedException(stream: String, detail: String?) :
    Exception("Unreadable $stream item; taking a fresh snapshot ($detail)")

/**
 * Whether [value] names its kind. Kinds this build does not know decode as `Unknown`, so a
 * decode failure on a value with a kind means a known item was lost.
 */
private fun hasKind(value: JsonElement): Boolean =
    ((value as? JsonObject)?.get("kind") as? JsonPrimitive)?.isString == true

/**
 * Decodes and reduces one machine's shell stream. The state outlives sockets so a reconnect
 * resumes with `afterSequence`. Safe to call from any thread.
 */
class ShellSync {
    data class Update(val snapshot: ShellSnapshot?, val isSynchronized: Boolean)

    private val state = ShellState()

    val resumeSequence: Int? @Synchronized get() = state.resumeSequence

    val snapshot: ShellSnapshot? @Synchronized get() = state.snapshot

    val isSynchronized: Boolean @Synchronized get() = state.isSynchronized

    @Synchronized
    fun beginSubscription(awaitsMarker: Boolean = true) = state.beginSubscription(awaitsMarker)

    /** Applies the HTTP snapshot fetched before subscribing. */
    @Synchronized
    fun seed(snapshot: ShellSnapshot): Update? =
        if (state.seed(snapshot)) Update(state.snapshot, state.isSynchronized) else null

    /**
     * Applies a chunk's values. Returns the new state when anything changed. Throws
     * [StreamDivergedException] when a known item could not be read.
     */
    @Synchronized
    fun apply(values: List<JsonElement>): Update? {
        var changed = false
        for (value in values) {
            val item = try {
                WireJson.decodeFromJsonElement(ShellStreamItemSerializer, value)
            } catch (e: Exception) {
                if (hasKind(value)) {
                    state.invalidateCursor()
                    throw StreamDivergedException("shell", e.message)
                }
                syncLog.log(Level.WARNING, "Skipping unreadable shell item: ${e.message}")
                continue
            }
            changed = state.apply(item) || changed
        }
        return if (changed) Update(state.snapshot, state.isSynchronized) else null
    }

    @Synchronized
    fun apply(item: ShellStreamItem): Update? = if (state.apply(item)) Update(state.snapshot, state.isSynchronized) else null
}

/** Decodes and reduces one open thread's stream. Safe to call from any thread. */
class ThreadSync {
    data class Update(val projection: ThreadProjection?, val isSynchronized: Boolean)

    var threadId: String? = null
        @Synchronized get
        private set

    private var state = ThreadState()

    /** Starts over when the session moves to another thread. Returns the sequence to resume from. */
    @Synchronized
    fun begin(threadId: String, awaitsMarker: Boolean = true): Int? {
        if (this.threadId != threadId) {
            this.threadId = threadId
            state = ThreadState()
        }
        state.beginSubscription(awaitsMarker)
        return state.resumeSequence
    }

    /** Whether a projection is held for the current thread. */
    val hasProjection: Boolean @Synchronized get() = state.projection != null

    /** The sequence to resume from, when a projection is held. */
    val resumeSequence: Int? @Synchronized get() = state.resumeSequence

    val projection: ThreadProjection? @Synchronized get() = state.projection

    val isSynchronized: Boolean @Synchronized get() = state.isSynchronized

    /** Applies the HTTP or cached snapshot fetched before subscribing. Returns null when stale/ignored. */
    @Synchronized
    fun seed(snapshot: ThreadSnapshot, synchronized: Boolean = true): Update? {
        if (!state.seed(snapshot, synchronized)) return null
        return Update(state.projection, state.isSynchronized)
    }

    /** Marks a cached projection as synchronized without rebuilding it (after `304 Not Modified`). */
    @Synchronized
    fun confirmSynchronized(): Boolean = state.confirmSynchronized()

    /** Clears held projection, cursor, and history state (e.g. when the thread is deleted on the server). */
    @Synchronized
    fun clear() {
        state.clear()
    }

    /** Older history paged from the machine for the current thread. */
    val history: ThreadHistoryMeta @Synchronized get() = state.history

    /** Marks a page request for [cursor] on [threadId]; false when none is due. */
    @Synchronized
    fun beginHistoryPage(threadId: String, cursor: String): HistoryRequest? = if (this.threadId == threadId) state.beginHistoryPage(cursor) else null

    @Synchronized
    fun applyHistoryPage(threadId: String, request: HistoryRequest, page: ThreadHistoryPage): Boolean =
        this.threadId == threadId && state.applyHistoryPage(request, page)

    @Synchronized
    fun failHistoryPage(threadId: String, request: HistoryRequest, message: String): Boolean =
        this.threadId == threadId && state.failHistoryPage(request, message)

    /** Throws [StreamDivergedException] when a known item could not be read. */
    @Synchronized
    fun apply(values: List<JsonElement>): Update? {
        var changed = false
        for (value in values) {
            val item = try {
                WireJson.decodeFromJsonElement(ThreadStreamItemSerializer, value)
            } catch (e: Exception) {
                if (hasKind(value)) {
                    state.invalidateCursor()
                    throw StreamDivergedException("thread", e.message)
                }
                syncLog.log(Level.WARNING, "Skipping unreadable thread item: ${e.message}")
                continue
            }
            changed = state.apply(item) || changed
        }
        return if (changed) Update(state.projection, state.isSynchronized) else null
    }

    @Synchronized
    fun apply(item: ThreadStreamItem): Update? = if (state.apply(item)) Update(state.projection, state.isSynchronized) else null
}
