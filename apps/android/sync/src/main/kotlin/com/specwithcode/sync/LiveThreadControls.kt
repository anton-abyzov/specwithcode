package com.specwithcode.sync

import com.specwithcode.transport.RpcSocket
import com.specwithcode.transport.ConnectAuthorizer
import com.specwithcode.transport.TransportException
import com.specwithcode.transport.call
import com.specwithcode.wire.GetTurnItemInput
import com.specwithcode.wire.GetTurnItemResult
import com.specwithcode.wire.RpcMethod
import com.specwithcode.wire.ServerError
import com.specwithcode.wire.TurnItem
import com.specwithcode.wire.WireJson
import com.specwithcode.wire.get
import com.specwithcode.wire.stringValue
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlin.coroutines.cancellation.CancellationException

// The live engine's thread controls: handoff (port of the iOS `Handoff.swift`), the SpecWeave
// increment read (`IncrementProgress.swift`) and withheld tool output (`orchestration.getTurnItem`).

internal const val HANDED_OFF_REASON = "This copy was handed off. Open the continued thread on its machine to send messages."
internal const val AIDE_STAYS_ON_MACHINE = "Percy's chats stay on their machine. Each machine has its own Percy."

@Serializable
internal data class PhoneHandoffSnapshot(val threads: List<State> = emptyList(), val incoming: List<Incoming> = emptyList()) {
    @Serializable
    data class State(
        val threadId: String,
        val badge: String? = null,
        val continuedOn: PhoneHandoffResult? = null,
        val lastError: String? = null,
        /** The source's hold. A transfer can hold it even when handoff mode is off and there is no badge. */
        val lease: Lease? = null,
    ) {
        val holdsTransfer: Boolean get() = badge == "handing-off" || lease?.state == "handing-off"
    }

    @Serializable
    data class Lease(val state: String? = null)

    @Serializable
    data class Incoming(val sourceEnvironmentId: String, val sourceThreadId: String, val continuedThreadId: String? = null)
}

@Serializable
internal data class PhoneHandoffPreflight(
    val threadId: String,
    val ok: Boolean,
    val failures: List<Failure> = emptyList(),
    val resume: Boolean = false,
) {
    @Serializable
    data class Failure(val message: String)
}

@Serializable
internal data class PhoneHandoffResult(val environmentId: String, val threadId: String)

@Serializable
internal data class IncrementSnapshot(val projectId: String, val threads: List<IncrementProgress> = emptyList())

private val lenientJson = Json(WireJson) { ignoreUnknownKeys = true; explicitNulls = false }

private fun <T> decode(serializer: KSerializer<T>, element: JsonElement): T = try {
    lenientJson.decodeFromJsonElement(serializer, element)
} catch (_: IllegalArgumentException) {
    throw SyncError.UnreadableAnswer
}

internal fun handoffBlock(thread: com.specwithcode.wire.ThreadShell?): String? {
    if (thread?.movedTo?.isHandoff == true) return HANDED_OFF_REASON
    if (thread?.executionState == com.specwithcode.wire.ExecutionState.Fenced) {
        return "This source is fenced. Handoff completion is not confirmed; no turn can start here."
    }
    return null
}

private fun LiveEngine.displayName(entry: LiveEngine.MachineEntry): String =
    model.machine(entry.environmentId)?.displayName ?: MachineNickname.shortName(entry.label)

/** A Percy chat stays on its machine. */
private fun LiveEngine.isAideThread(thread: ThreadRef): Boolean {
    val summary = model.thread(thread)
    val project = summary?.projectRef?.let { model.project(it) }
    if (project?.kind == ProjectKind.Personal) return true
    val aide = model.aide ?: return false
    val shell = machines[thread.environmentId]?.thread(thread.threadId) ?: return false
    return aide.ref.environmentId == thread.environmentId && shell.projectId == aide.ref.projectId
}

/** One call, never retried: handoff calls carry no idempotency id, so a retry could move a thread twice. */
private suspend fun <T> LiveEngine.handoffCall(environmentId: String, tag: String, payload: JsonObject, serializer: KSerializer<T>): T =
    handoffCall(sessions.awaitSocket(environmentId), tag, payload, serializer)

private suspend fun <T> LiveEngine.handoffCall(socket: RpcSocket, tag: String, payload: JsonObject, serializer: KSerializer<T>): T {
    val result = try {
        socket.call(tag, payload)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        throw SyncError.wrap(e)
    }
    return decode(serializer, result)
}

private suspend fun LiveEngine.handoffSnapshot(environmentId: String): PhoneHandoffSnapshot =
    handoffCall(environmentId, "handoffMode.snapshot", JsonObject(emptyMap()), PhoneHandoffSnapshot.serializer())

/** Snapshot reads never checkpoint, move or start a provider turn. */
internal suspend fun LiveEngine.liveHandoffOptions(thread: ThreadRef): HandoffOptions {
    if (withContext(engineDispatcher) { isAideThread(thread) }) return HandoffOptions(null, emptyList(), listOf(AIDE_STAYS_ON_MACHINE))
    data class Peer(val id: String, val name: String, val online: Boolean, val operate: Boolean)
    data class Read(val sourceOnline: Boolean, val sourceOperate: Boolean, val running: Boolean?, val movedAway: Boolean, val movedTo: ThreadRef?, val fenced: Boolean, val members: Set<String>, val peers: List<Peer>)
    val read = withContext(engineDispatcher) {
        val source = machines[thread.environmentId] ?: throw SyncError.UnknownMachine
        val shell = source.thread(thread.threadId)
        val project = model.thread(thread)?.projectRef?.let { model.project(it) }
        // Only explicitly linked project members are offered for a live move.
        val members = project?.members?.filter { it.isLinked }?.map { it.ref.environmentId }?.toSet() ?: emptySet()
        Read(
            sourceOnline = source.online,
            sourceOperate = canOperate(source),
            running = shell?.let { it.activeRunId != null },
            movedAway = shell?.movedTo?.isHandoff == true,
            movedTo = shell?.movedTo?.takeIf { it.isHandoff }?.let { link -> link.environmentId?.let { ThreadRef(it, link.threadId) } },
            fenced = shell?.executionState == com.specwithcode.wire.ExecutionState.Fenced,
            members = members,
            peers = machines.values.filter { it.environmentId != thread.environmentId }.sortedBy { it.environmentId }
                .map { Peer(it.environmentId, displayName(it), it.online, canOperate(it)) },
        )
    }
    var badge: String? = null
    val destinations = mutableListOf<HandoffDestination>()
    val notices = mutableListOf<String>()
    settleRefusal(thread)
    if (read.sourceOnline) {
        val snapshot = try {
            handoffSnapshot(thread.environmentId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // A saved handoff stays visible, and openable, though its status could not be read.
            val pending = handoffNote(thread) ?: throw e
            return HandoffOptions(
                "handing-off",
                emptyList(),
                listOf("Handoff completion is unconfirmed. The source's status could not be read: ${SyncError.wrap(e).message}", pending),
                handoffJournal.continuation(thread)?.let { continuationOn(it) },
            )
        }
        val state = snapshot.threads.firstOrNull { it.threadId == thread.threadId }
        badge = state?.badge
        val confirmed = state?.continuedOn?.let { ThreadRef(it.environmentId, it.threadId) } ?: read.movedTo
        if (confirmed != null || read.movedAway) {
            handoffJournal[thread] = null
            return HandoffOptions("continued", emptyList(), listOf(HANDED_OFF_REASON), confirmed?.let { continuationOn(it) })
        }
        if (state?.holdsTransfer == true || read.fenced) {
            return HandoffOptions(
                "handing-off",
                emptyList(),
                listOf("Handoff is in doubt. The source cannot start a turn. Refresh only checks status; it does not retry or recover the transfer.") +
                    listOfNotNull(state?.lastError),
                handoffJournal.continuation(thread)?.let { continuationOn(it) },
            )
        }
        // A request the machine answered with a refusal has finished. Once the source holds no
        // transfer, nothing is in flight and nothing moved, so the note can go.
        if (handoffJournal[thread]?.startsWith(ANSWERED_NOTE) == true) clearRefused(thread)
    }
    handoffNote(thread)?.let { pending ->
        return HandoffOptions(
            "handing-off",
            emptyList(),
            listOf("Handoff completion is unconfirmed. No automatic retry is safe. Refresh only reads status.", pending),
            handoffJournal.continuation(thread)?.let { continuationOn(it) },
        )
    }
    if (read.sourceOnline && read.running == false) {
        notices += "No turn is running on the source. A handoff can move this conversation; the server checks whether it should resume or wait for your next message."
    }
    if (read.sourceOnline && !read.sourceOperate) notices += "This phone has read-only access to the source machine."
    if (read.sourceOnline && (read.members - thread.environmentId).isEmpty()) {
        notices += "This project is on no other machine yet. Add it to one from the desktop app, then hand off."
    }
    for (peer in read.peers) {
        if (!peer.online) {
            notices += "${peer.name}: offline or unreachable from this phone."
            continue
        }
        if (!peer.operate) {
            notices += "${peer.name}: this phone has read-only access."
            continue
        }
        if (read.sourceOnline) {
            if (read.sourceOperate && peer.id in read.members) {
                destinations += HandoffDestination(peer.id, peer.name, usesReplica = false)
            } else if (peer.id !in read.members) {
                notices += "${peer.name}: this project is not linked here."
            }
        } else {
            try {
                val snapshot = handoffSnapshot(peer.id)
                if (snapshot.incoming.any { it.sourceEnvironmentId == thread.environmentId && it.sourceThreadId == thread.threadId }) {
                    destinations += HandoffDestination(peer.id, peer.name, usesReplica = true)
                } else {
                    notices += "${peer.name}: no saved checkpoint of this thread."
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                notices += "${peer.name}: ${SyncError.wrap(e).message}"
            }
        }
    }
    return HandoffOptions(badge, destinations, notices)
}

private suspend fun LiveEngine.continuationOn(thread: ThreadRef): HandoffContinuation =
    HandoffContinuation(thread, withContext(engineDispatcher) { machines[thread.environmentId]?.let { displayName(it) } } ?: "the destination")

/**
 * Why a failed handoff provably moved nothing, or null when it may have. The request never left
 * the phone; the machine refused it before running it; or the source answered with a failure and
 * now holds no transfer for the thread (an answer in doubt keeps the thread held there).
 */
private suspend fun LiveEngine.provenRefusal(thread: ThreadRef, destination: HandoffDestination, error: Exception): String? {
    if (error is TransportException.Closed && !error.sent) return "The connection closed before the handoff was sent. Nothing moved; check again to retry."
    val server = (error as? SyncError)?.serverError ?: return null
    if (server.kind is ServerError.Kind.Authorization) return server.message
    if (destination.usesReplica) {
        // Only "no checkpoint here" is known to come before the source is asked. A source can pass
        // an unresolved transfer back under other codes, so those stay in doubt.
        val handoffCode = (server.kind as? ServerError.Kind.Other)?.takeIf { it.tag == "HandoffModeError" }?.let { server.raw["code"].stringValue }
        return server.message.takeIf { handoffCode == "not_found" }
    }
    val state = try {
        handoffSnapshot(thread.environmentId).threads.firstOrNull { it.threadId == thread.threadId }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        return null
    }
    val held = withContext(engineDispatcher) {
        machines[thread.environmentId]?.thread(thread.threadId)?.let { it.executionState == com.specwithcode.wire.ExecutionState.Fenced || it.movedTo?.isHandoff == true } ?: false
    }
    if (state == null || state.holdsTransfer || state.continuedOn != null || held) return null
    return server.message
}

/**
 * Marks a note whose request the machine answered with a failure. Such a request is over, so a
 * later source read that shows no hold, continuation or fence proves it moved nothing.
 */
internal const val ANSWERED_NOTE = "answered\u0000"

/** The journal's note for [thread] as a person reads it. */
private fun LiveEngine.handoffNote(thread: ThreadRef): String? = handoffJournal[thread]?.removePrefix(ANSWERED_NOTE)

/** Clears the note of a handoff proven refused; false while it still cannot be cleared. */
private fun LiveEngine.clearRefused(thread: ThreadRef): Boolean {
    val key = HandoffJournal.key(thread)
    handoffJournal[thread] = null
    if (handoffJournal[thread] == null) {
        refusedHandoffs.remove(key)
        return true
    }
    refusedHandoffs.add(key)
    return false
}

/** Retries clearing a refused handoff's note that an earlier write failed to clear. */
private fun LiveEngine.settleRefusal(thread: ThreadRef) {
    if (HandoffJournal.key(thread) in refusedHandoffs) clearRefused(thread)
}

internal suspend fun LiveEngine.liveCheckHandoff(thread: ThreadRef, destination: HandoffDestination): HandoffCheck {
    settleRefusal(thread)
    if (handoffJournal[thread]?.startsWith(ANSWERED_NOTE) == true) {
        // Reconcile against the source first; reading moves nothing.
        runCatching { liveHandoffOptions(thread) }.exceptionOrNull()?.let { if (it is CancellationException) throw it }
    }
    handoffNote(thread)?.let { throw HandoffUncertain(it, handoffJournal.continuation(thread)) }
    if (withContext(engineDispatcher) { isAideThread(thread) }) return HandoffCheck(false, listOf(AIDE_STAYS_ON_MACHINE))
    withContext(engineDispatcher) {
        val entry = machines[destination.id]
        if (entry == null || !entry.online || !canOperate(entry)) throw SyncError.UnknownMachine
    }
    if (destination.usesReplica) {
        val snapshot = handoffSnapshot(destination.id)
        if (snapshot.incoming.none { it.sourceEnvironmentId == thread.environmentId && it.sourceThreadId == thread.threadId }) {
            return HandoffCheck(false, listOf("This machine has no saved checkpoint of this thread."))
        }
        return HandoffCheck(
            true,
            listOf("Continue from the saved checkpoint. This machine checks the source lease, project access, files and provider before continuing; it refuses if the source may still be running."),
        )
    }
    withContext(engineDispatcher) {
        val source = machines[thread.environmentId]
        if (source == null || !source.online || !canOperate(source)) throw SyncError.UnknownMachine
        handoffBlock(source.thread(thread.threadId))?.let { throw SyncError.SendBlocked(it) }
    }
    // Preflight may prepare a checkpoint. Never retry a mutating call blindly.
    val payload = buildJsonObject {
        putJsonArray("threadIds") { add(JsonPrimitive(thread.threadId)) }
        put("destinationEnvironmentId", destination.id)
    }
    val results = handoffCall(thread.environmentId, "handoffMode.preflight", payload, kotlinx.serialization.builtins.ListSerializer(PhoneHandoffPreflight.serializer()))
    val result = results.firstOrNull { it.threadId == thread.threadId } ?: throw SyncError.UnreadableAnswer
    val allowed = result.ok && result.failures.isEmpty()
    val messages = if (result.failures.isEmpty()) {
        listOf(
            if (result.resume) "Checks passed. The thread will resume on ${destination.name}."
            else "Checks passed. The thread will move to ${destination.name} without starting a new turn.",
        )
    } else {
        result.failures.map { it.message }
    }
    return HandoffCheck(allowed, messages)
}

internal suspend fun LiveEngine.liveContinueThread(thread: ThreadRef, destination: HandoffDestination): ThreadRef {
    // Recheck after the confirmation; the server also checks at execution.
    val check = liveCheckHandoff(thread, destination)
    if (!check.allowed) throw SyncError.SendBlocked(check.messages.joinToString("\n"))
    val payload = if (destination.usesReplica) {
        buildJsonObject {
            put("sourceEnvironmentId", thread.environmentId)
            put("sourceThreadId", thread.threadId)
        }
    } else {
        buildJsonObject {
            put("threadId", thread.threadId)
            put("destinationEnvironmentId", destination.id)
        }
    }
    val socketMachine = if (destination.usesReplica) destination.id else thread.environmentId
    // The socket comes first: failing to reach the machine sends nothing, so it is a plain error.
    val socket = sessions.awaitSocket(socketMachine)
    // Reserved and saved before the call goes out: an answer that never arrives is not a refusal,
    // and a second confirmation for this thread (from any sheet) finds the reservation and stops.
    when (handoffJournal.reserve(thread, "A handoff request was dispatched. Source confirmation is pending.")) {
        HandoffReservation.Taken -> Unit
        HandoffReservation.AlreadyNoted ->
            throw HandoffUncertain(handoffNote(thread) ?: "A handoff for this thread is already on its way.", handoffJournal.continuation(thread))
        HandoffReservation.NotSaved ->
            throw SyncError.SendBlocked("The phone could not save the handoff before sending it, so nothing was sent. Free some storage and try again.")
    }
    var continuation: ThreadRef? = null
    try {
        val result = handoffCall(
            socket,
            if (destination.usesReplica) "handoffMode.continueHere" else "handoffMode.handOff",
            payload,
            PhoneHandoffResult.serializer(),
        )
        if (result.environmentId != destination.id) throw SyncError.UnreadableAnswer
        continuation = ThreadRef(result.environmentId, result.threadId)
        // Kept with the note, so a reopened sheet can still open it while the source is unconfirmed.
        handoffJournal.noteContinuation(thread, continuation)
        val (moved, sourceOnline) = withContext(engineDispatcher) {
            val source = machines[thread.environmentId]
            source?.thread(thread.threadId)?.movedTo to (source?.online == true)
        }
        if (moved?.isHandoff == true && moved.environmentId == result.environmentId && moved.threadId == result.threadId) {
            handoffJournal[thread] = null
            return ThreadRef(result.environmentId, result.threadId)
        }
        if (!sourceOnline) {
            throw HandoffUncertain("The destination returned a continuation, but the source is unreachable. Completion is not confirmed by the source.")
        }
        val confirmed = handoffSnapshot(thread.environmentId).threads.firstOrNull { it.threadId == thread.threadId }?.continuedOn
        if (confirmed?.environmentId != result.environmentId || confirmed.threadId != result.threadId) {
            throw HandoffUncertain("The destination returned a continuation, but the source has not confirmed this transfer.")
        }
        handoffJournal[thread] = null
        return ThreadRef(result.environmentId, result.threadId)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        // An RPC failure after dispatch is not proof that the move was refused, unless the request
        // never left or the machine says it moved nothing.
        if (continuation == null) {
            provenRefusal(thread, destination, e)?.let { reason ->
                // A note that cannot be cleared now is retried on the next status read or check.
                clearRefused(thread)
                throw SyncError.SendBlocked(reason)
            }
        }
        // Keep the exact message and never retry a mutating request automatically.
        val detail = e.message?.takeIf { it.isNotBlank() } ?: "The handoff did not answer."
        // A typed answer means the whole request finished; a later read of the source can settle it.
        val answered = (e as? SyncError)?.serverError != null
        handoffJournal[thread] = if (answered) ANSWERED_NOTE + detail else detail
        // A continuation the destination returned stays openable, though the source has not confirmed it.
        throw HandoffUncertain(detail, continuation)
    }
}

/** Reads the chat's SpecWeave increment. Never starts a coordinator just to discover its plan. */
internal suspend fun LiveEngine.liveIncrementProgress(target: ChatTarget): IncrementRead {
    class Located(val projectId: String = "", val threadId: String = "", val unavailable: String? = null)
    val located = withContext(engineDispatcher) {
        val entry = machines[target.environmentId] ?: throw SyncError.UnknownMachine
        if (!entry.online) return@withContext Located(unavailable = "Connect to this machine to read its SpecWeave increment.")
        val threadId = when (target) {
            is ChatTarget.Thread -> target.thread.threadId
            is ChatTarget.Aide -> entry.project(target.project.projectId)?.coordinatorThreadId
            is ChatTarget.Project -> entry.project(target.project.projectId)?.coordinatorThreadId
        } ?: return@withContext Located(unavailable = "The coordinator thread has not loaded yet. Try again after its messages load.")
        val projectId = when (target) {
            is ChatTarget.Thread -> entry.thread(threadId)?.projectId ?: model.thread(target.thread)?.projectRef?.projectId
            is ChatTarget.Aide -> target.project.projectId
            is ChatTarget.Project -> target.project.projectId
        } ?: return@withContext Located(unavailable = "This thread has no project. A SpecWeave increment requires a project workspace.")
        Located(projectId, threadId)
    }
    located.unavailable?.let { return IncrementRead.Unavailable(it) }
    val projectId = located.projectId
    val threadId = located.threadId
    val payload = buildJsonObject {
        put("projectId", projectId)
        putJsonArray("threadIds") { add(JsonPrimitive(threadId)) }
    }
    val result = sessions.withRetry(target.environmentId) { it.call("projects.threadIncrementProgressRead", payload) }
    val snapshot = decode(IncrementSnapshot.serializer(), result)
    if (snapshot.projectId != projectId) throw SyncError.UnreadableAnswer
    return snapshot.threads.firstOrNull { it.threadId == threadId }?.let { IncrementRead.Bound(it) } ?: IncrementRead.Unbound
}

/** The output the machine left out of a tool row, read with `orchestration.getTurnItem`. */
internal suspend fun LiveEngine.liveWithheldOutput(target: ChatTarget, output: WithheldOutput): String {
    val result = sessions.withRetry(target.environmentId) { socket ->
        socket.call(RpcMethod.GetTurnItem, GetTurnItemInput(output.threadId, output.itemId, output.revision), GetTurnItemInput.serializer(), GetTurnItemResult.serializer())
    }
    val item = result.item ?: throw SyncError.SendBlocked("This step is no longer on the machine.")
    val cut = result.truncated?.firstOrNull { it.field == "output" }
        ?: return outputText(item) ?: "The machine has no output for this step."
    // The detail read cut the output to its first page: read the whole stored text page by page.
    val text = StringBuilder()
    var offset: Int? = 0
    var structured = cut.structured == true
    fun capped(): String =
        text.append("\n\n… Showing the first ${text.length} of ${cut.totalLength} characters. The rest is on the machine; open it in the desktop app.").toString()
    while (offset != null) {
        if (text.length >= WITHHELD_OUTPUT_LIMIT) return capped()
        val input = GetTurnItemInput(output.threadId, output.itemId, output.revision, field = "output", offset = offset)
        val read = sessions.withRetry(target.environmentId) { socket ->
            socket.call(RpcMethod.GetTurnItem, input, GetTurnItemInput.serializer(), GetTurnItemResult.serializer())
        }
        // An older machine ignores the field: it has only the bounded item.
        val page = read.page ?: return outputText(item) ?: "The machine has no output for this step."
        if (page.revision != cut.revision) throw SyncError.SendBlocked("This output changed while it loaded. Try again.")
        structured = structured || page.structured == true
        val pageText = page.text.orEmpty()
        val room = WITHHELD_OUTPUT_LIMIT - text.length
        if (pageText.length > room) {
            text.append(pageText, 0, room)
            return capped()
        }
        text.append(pageText)
        offset = page.nextOffset?.takeIf { it > (offset ?: 0) }
    }
    if (!structured) return text.toString()
    return runCatching { readable(Json.parseToJsonElement(text.toString())) }.getOrDefault(text.toString())
}

/** How much withheld output the phone reads before pointing at the desktop app. */
internal const val WITHHELD_OUTPUT_LIMIT = 4_000_000

/** A tool item's output as text: a command's output, or a tool's result pretty-printed. */
internal fun outputText(item: TurnItem): String? = when (val content = item.content) {
    is TurnItem.Content.CommandExecutionContent -> content.value.output?.takeIf { it.isNotEmpty() }
    is TurnItem.Content.DynamicToolContent -> content.value.output?.let(::readable)?.takeIf { it.isNotEmpty() }
    else -> null
}

private val pretty = Json { prettyPrint = true }

private fun readable(element: JsonElement): String = when (element) {
    is JsonNull -> ""
    is JsonPrimitive -> element.content
    is JsonArray -> element.joinToString("\n") { part ->
        // MCP content blocks: text parts read as text.
        ((part as? JsonObject)?.get("text") as? JsonPrimitive)?.content ?: pretty.encodeToString(JsonElement.serializer(), part)
    }
    is JsonObject -> ((element["content"] as? JsonArray)?.let(::readable)) ?: pretty.encodeToString(JsonElement.serializer(), element)
}
