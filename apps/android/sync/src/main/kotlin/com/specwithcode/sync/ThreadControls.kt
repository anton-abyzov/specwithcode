package com.specwithcode.sync

import com.specwithcode.wire.ProjectedTurnItem
import com.specwithcode.wire.TurnItem
import kotlinx.serialization.Serializable

// What a thread's controls read beyond its transcript: handoff to another machine, the
// SpecWeave increment bound to it, and tool output the machine withheld. Ports of the iOS
// `Handoff.swift` and `IncrementProgress.swift`.

/** Where a withheld tool output lives: the row's source thread and item, as the desktop asks for it. */
data class WithheldOutput(
    val threadId: String,
    val itemId: String,
    /** The item `updatedAt` last seen; it only keys the machine's cache. */
    val revision: String? = null,
)

/**
 * A tool row whose output the machine left out points at where to fetch it: the row's source
 * thread and item, which differ from the open chat's for an inherited (forked) item.
 */
internal fun withheld(kind: TranscriptRow.Kind, row: ProjectedTurnItem): TranscriptRow.Kind {
    if (kind !is TranscriptRow.Kind.Tool) return kind
    val omitted = when (val content = row.item.content) {
        is TurnItem.Content.CommandExecutionContent -> content.value.outputOmitted == true
        is TurnItem.Content.DynamicToolContent -> content.value.outputOmitted == true
        else -> false
    }
    if (!omitted) return kind
    return kind.copy(withheld = WithheldOutput(row.sourceThreadId, row.sourceItemId, row.item.updatedAt.toString()))
}

// MARK: - Handoff

data class HandoffDestination(
    /** The destination machine's environment id. */
    val id: String,
    val name: String,
    /** A saved checkpoint on the destination can continue without the source. */
    val usesReplica: Boolean,
)

data class HandoffOptions(
    /** The thread's handoff state on its machine, such as `ready` or `handing-off`. */
    val badge: String?,
    val destinations: List<HandoffDestination>,
    /** Why other machines are not offered, and anything else worth knowing first. */
    val notices: List<String> = emptyList(),
    /**
     * The thread a destination returned for this handoff, with its machine's name. Confirmed when
     * [badge] is `continued`; otherwise the source has not confirmed it yet.
     */
    val continuation: HandoffContinuation? = null,
    /** This phone holds a handoff of the thread in doubt, which the person may forget. */
    val heldByPhone: Boolean = false,
)

data class HandoffContinuation(val thread: ThreadRef, val machineName: String)

data class HandoffCheck(val allowed: Boolean, val messages: List<String>)

/**
 * A handoff may have started and nothing confirms it. The app never retries it on its own and
 * the source stays protected; only the source's own word clears it.
 */
class HandoffUncertain(
    val detail: String,
    /** The continued thread the destination returned, when it did; openable though unconfirmed. */
    val continuation: ThreadRef? = null,
) : Exception(detail)

/**
 * Handoffs that were dispatched and not confirmed, by thread. Written before the call goes out,
 * so closing the sheet or restarting the app cannot turn an uncertain move into a fresh request.
 */
interface HandoffJournal {
    operator fun get(thread: ThreadRef): String?
    operator fun set(thread: ThreadRef, note: String?)

    /**
     * Saves [note] only if the thread has none, atomically and durably. Anything but
     * [HandoffReservation.Taken] means nothing may be sent.
     */
    fun reserve(thread: ThreadRef, note: String): HandoffReservation

    /** The thread a destination returned for the noted handoff; cleared with the note. */
    fun continuation(thread: ThreadRef): ThreadRef?
    fun noteContinuation(thread: ThreadRef, continuation: ThreadRef)

    companion object {
        fun key(thread: ThreadRef): String = "${thread.environmentId}\n${thread.threadId}"
    }
}

/** A journal kept for the session only; the app passes one backed by its settings. */
enum class HandoffReservation {
    Taken,

    /** Another handoff of this thread is noted. */
    AlreadyNoted,

    /** The note could not be saved; nothing was noted. */
    NotSaved,
}

class InMemoryHandoffJournal : HandoffJournal {
    private val entries = HashMap<String, String>()
    private val continuations = HashMap<String, ThreadRef>()

    @Synchronized override fun get(thread: ThreadRef): String? = entries[HandoffJournal.key(thread)]

    @Synchronized override fun set(thread: ThreadRef, note: String?) {
        val key = HandoffJournal.key(thread)
        if (note == null) {
            entries.remove(key)
            continuations.remove(key)
        } else {
            entries[key] = note
        }
    }

    @Synchronized override fun reserve(thread: ThreadRef, note: String): HandoffReservation =
        if (entries.putIfAbsent(HandoffJournal.key(thread), note) == null) HandoffReservation.Taken else HandoffReservation.AlreadyNoted

    @Synchronized override fun continuation(thread: ThreadRef): ThreadRef? = continuations[HandoffJournal.key(thread)]

    @Synchronized override fun noteContinuation(thread: ThreadRef, continuation: ThreadRef) {
        val key = HandoffJournal.key(thread)
        if (key in entries) continuations[key] = continuation
    }
}

// MARK: - SpecWeave increment

/** SpecWeave's read-only ledger projection for one thread, separate from a provider's checklist. */
@Serializable
data class IncrementProgress(
    val threadId: String,
    val incrementId: String,
    /** How the thread is bound: `manual`, `claim`, `branch`, `checkpoint` or `name`. */
    val binding: String,
    val boundTaskId: String? = null,
    val title: String? = null,
    val status: String,
    val incrementPath: String,
    val specPath: String? = null,
    val readable: Boolean,
    val tasks: List<TaskRow> = emptyList(),
    val criteria: List<Criterion> = emptyList(),
    val verify: Verification? = null,
) {
    @Serializable
    data class TaskRow(
        val id: String,
        val title: String,
        val status: String,
        val criteria: List<String> = emptyList(),
        val note: String? = null,
        val line: String? = null,
        val link: String? = null,
        val commit: String? = null,
    )

    @Serializable
    data class Criterion(val id: String, val text: String, val met: Boolean)

    @Serializable
    data class Verification(val ok: Boolean, val ranAt: String)

    /** Tasks the ledger shows as done or skipped. */
    val settledCount: Int get() = tasks.count { it.status == "done" || it.status == "skipped" }
}

/** What reading a chat's increment found. */
sealed interface IncrementRead {
    data class Bound(val progress: IncrementProgress) : IncrementRead
    data object Unbound : IncrementRead
    data class Unavailable(val reason: String) : IncrementRead
}

object IncrementRules {
    /** Only a worker thread shows an increment; a coordinator or Persi chat never does. */
    fun showsIncrement(target: ChatTarget): Boolean =
        target is ChatTarget.Thread && !target.thread.threadId.startsWith("project-coordinator:")
}
