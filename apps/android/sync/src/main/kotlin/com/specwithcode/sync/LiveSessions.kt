package com.specwithcode.sync

import com.specwithcode.transport.MachineConnection
import com.specwithcode.transport.MachineHttp
import com.specwithcode.transport.RpcSocket
import com.specwithcode.transport.TransportException
import com.specwithcode.transport.call
import com.specwithcode.wire.AccessAnswerRequestInput
import com.specwithcode.wire.AccessRequestAnswer
import com.specwithcode.wire.AccessRequestScope
import com.specwithcode.wire.ChatAttachment
import com.specwithcode.wire.CoordinatorResult
import com.specwithcode.wire.CoordinatorSendInput
import com.specwithcode.wire.CoordinatorStartInput
import com.specwithcode.wire.DeliveryIntent
import com.specwithcode.wire.DispatchMode
import com.specwithcode.wire.InitialMessage
import com.specwithcode.wire.MessageDispatchCommand
import com.specwithcode.wire.ModelSelection
import com.specwithcode.wire.OrchestrationCommand
import com.specwithcode.wire.OrchestrationCommandSerializer
import com.specwithcode.wire.ProviderApprovalDecision
import com.specwithcode.wire.RpcMethod
import com.specwithcode.wire.RunInterruptCommand
import com.specwithcode.wire.RuntimeMode
import com.specwithcode.wire.RuntimeRequestRespondCommand
import com.specwithcode.wire.ServerError
import com.specwithcode.wire.SubscribeThreadInput
import com.specwithcode.wire.SubscribeThreadInputSerializer
import com.specwithcode.wire.ThreadLaunchInput
import com.specwithcode.wire.ThreadLaunchResult
import com.specwithcode.wire.ThreadProjection
import com.specwithcode.wire.ThreadShell
import com.specwithcode.wire.ThreadMetadataUpdateCommand
import com.specwithcode.wire.WireJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.util.logging.Level
import kotlin.coroutines.cancellation.CancellationException

/** Open conversations: one live thread stream each, plus every command a chat sends. */
internal class SessionHub(private val engine: LiveEngine) {
    /** What [send] reads from engine state before it dispatches. */
    private data class Prepared(
        val controller: Controller?,
        val running: Boolean,
        val threadId: String?,
        val serverResolves: Boolean,
    )

    /** A message on its way, shown until the machine echoes it. */
    private class PendingMessage(
        val messageId: String,
        val text: String,
        /** For a coordinator send, which has no message id: the user messages already held at send time. */
        val knownAtSend: Set<String>?,
        /** The photos' local previews, shown until the machine's copy arrives. */
        val attachments: List<TranscriptAttachment> = emptyList(),
    )

    private inner class Controller(
        val session: ChatSession,
        val sync: ThreadSync = ThreadSync(),
        restoredThreadId: String? = null,
        restoredDerived: Derived? = null,
        restoredEtag: String? = null,
    ) {
        val target: ChatTarget = session.id
        val environmentId: String = target.environmentId
        var threadId: String? = restoredThreadId ?: (target as? ChatTarget.Thread)?.thread?.threadId
        val restart = MutableStateFlow(0)
        var job: Job? = null
        var seedJob: Job? = null
        var seedThreadId: String? = null
        var followGeneration = 0
        var seedGeneration = -1
        var seedSettledGeneration = -1
        var missingThreadId: String? = null
        val pending = mutableListOf<PendingMessage>()
        var loadError: String? = null

        /** The coordinator does not exist yet and opening the chat must not create it. */
        var waitingForFirstSend = false

        /** The `coordinatorStart` id, reused when the call is retried. */
        val startCommandId: String = engine.newId()

        /** The shell `updatedAt` last reported as seen. */
        var visited: Instant? = null

        /** The shell row last rendered, so a shell change elsewhere on the machine skips this chat. */
        var renderedShellThread: ThreadShell? = null
        var renderedShellKnown = false

        /** The coordinator model a coordinator or Percy chat last showed, from its project's settings. */
        var renderedCoordinatorSelection: ModelSelection? = null

        /** What [render] derived from the projection last time, reused while it is the same object. */
        var derived: Derived? = restoredDerived

        /** Server ETag of the held bounded snapshot, sent as `If-None-Match` on revalidation. */
        var etag: String? = restoredEtag
    }

    /** Retained in-memory state of recently closed threads for instant warm reopen. */
    private class RetainedThread(
        val threadId: String,
        val sync: ThreadSync,
        val derived: Derived?,
        val etag: String?,
    )

    /** Projection-derived chat state; rebuilding it maps the whole transcript. */
    private class Derived(
        val projection: ThreadProjection,
        val environmentId: String,
        val mode: String,
        val rows: List<TranscriptRow>,
        val isRunning: Boolean,
        val queuedCount: Int,
        val promptSuggestion: String?,
        val plan: PlanProgress?,
    )

    private val controllers = HashMap<ChatTarget, Controller>()
    private val retained = LinkedHashMap<ChatTarget, RetainedThread>()

    private companion object {
        const val MAX_RETAINED_THREADS = 24
        const val SEED_WAIT_MILLIS = 800L
    }

    private fun retain(target: ChatTarget, entry: RetainedThread) {
        retained.remove(target)
        retained[target] = entry
        while (retained.size > MAX_RETAINED_THREADS) {
            val eldest = retained.entries.iterator().next().key
            retained.remove(eldest)
        }
    }

    // Following

    fun open(session: ChatSession) {
        engine.scope.launch {
            if (controllers[session.id] != null) return@launch
            val cached = retained.remove(session.id)
            val controller = if (cached != null) {
                Controller(
                    session = session,
                    sync = cached.sync,
                    restoredThreadId = cached.threadId,
                    restoredDerived = cached.derived,
                    restoredEtag = cached.etag,
                )
            } else {
                Controller(session)
            }
            controllers[session.id] = controller
            controller.job = launch { follow(controller) }
        }
    }

    fun close(session: ChatSession) {
        engine.scope.launch {
            val controller = controllers[session.id] ?: return@launch
            if (controller.session !== session) return@launch
            controllers.remove(session.id)
            controller.job?.cancel()
            controller.seedJob?.cancel()
            val threadId = controller.threadId
            if (threadId != null && controller.sync.hasProjection && controller.missingThreadId != threadId) {
                retain(controller.target, RetainedThread(threadId, controller.sync, controller.derived, controller.etag))
            }
        }
    }

    private suspend fun follow(controller: Controller) {
        val entry = engine.machines[controller.environmentId]
        if (entry == null) {
            controller.loadError = SyncError.UnknownMachine.message
            render(controller)
            return
        }
        val knownThreadId = controller.threadId ?: knownCoordinatorId(controller, entry)
        if (knownThreadId != null) {
            controller.threadId = knownThreadId
            if (!controller.sync.hasProjection) {
                hydrateFromCache(controller, entry, knownThreadId)
            }
            // Kick off bounded HTTP seeding immediately using cached/known credentials without
            // waiting for WebSocket `CONNECTED`.
            startSeed(controller, entry, knownThreadId, generation = controller.followGeneration)
        }
        render(controller)
        combine(entry.connection.socket, controller.restart) { socket, _ -> socket }.collectLatest { socket ->
            if (socket == null) {
                render(controller)
                return@collectLatest
            }
            val threadId = controller.threadId ?: resolveCoordinator(controller, entry, socket)
            if (threadId == null) {
                render(controller)
                return@collectLatest
            }
            controller.threadId = threadId
            followThread(controller, entry, socket, threadId)
        }
    }

    private fun startSeed(controller: Controller, entry: LiveEngine.MachineEntry, threadId: String, generation: Int) {
        val existing = controller.seedJob
        if (existing != null && existing.isActive && controller.seedThreadId == threadId && controller.seedGeneration == generation) return
        existing?.cancel()
        controller.seedThreadId = threadId
        controller.seedGeneration = generation
        controller.seedJob = engine.scope.launch {
            seedThread(controller, entry, threadId, generation)
        }
    }

    /** Pure in-memory coordinator lookup from the cached/live shell snapshot, without network calls. */
    private fun knownCoordinatorId(controller: Controller, entry: LiveEngine.MachineEntry): String? {
        val ref = when (val target = controller.target) {
            is ChatTarget.Aide -> target.project
            is ChatTarget.Project -> target.project
            is ChatTarget.Thread -> return target.thread.threadId
        }
        val project = entry.project(ref.projectId) ?: return null
        return (CoordinatorRouting.resolve(project) as? CoordinatorRouting.Resolution.Known)?.threadId
    }

    /** Loads a persisted snapshot + ETag from disk before any network call so the UI paints immediately. */
    private suspend fun hydrateFromCache(controller: Controller, entry: LiveEngine.MachineEntry, threadId: String) {
        val cache = engine.threadSnapshotCache ?: return
        val cached = withContext(Dispatchers.IO) { cache.read(controller.environmentId, threadId) } ?: return
        if (controller.sync.hasProjection) return
        val marker = entry.config?.threadResumeCompletionMarker == true
        controller.sync.begin(threadId, awaitsMarker = marker)
        if (controller.sync.seed(cached.snapshot, synchronized = false) != null) {
            controller.etag = cached.etag
        }
    }

    /** The coordinator thread of a project or Percy chat; null until it is known or a send creates it. */
    private suspend fun resolveCoordinator(controller: Controller, entry: LiveEngine.MachineEntry, socket: RpcSocket): String? {
        val ref = when (val target = controller.target) {
            is ChatTarget.Aide -> target.project
            is ChatTarget.Project -> target.project
            is ChatTarget.Thread -> return target.thread.threadId
        }
        // The shell names the coordinator; wait for it (shellChanged restarts this).
        val project = entry.project(ref.projectId)
        if (project == null) {
            if (entry.snapshot != null) controller.loadError = SyncError.ProjectNotFound.message
            return null
        }
        controller.loadError = null
        return when (val resolution = CoordinatorRouting.resolve(project)) {
            is CoordinatorRouting.Resolution.Known -> resolution.threadId
            is CoordinatorRouting.Resolution.NeedsStart -> {
                if (!controller.session.startsCoordinator) {
                    controller.waitingForFirstSend = true
                    return null
                }
                try {
                    socket.call(
                        RpcMethod.CoordinatorStart,
                        CoordinatorStartInput(ref.projectId, controller.startCommandId),
                        CoordinatorStartInput.serializer(),
                        CoordinatorResult.serializer(),
                    ).threadId
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    controller.loadError = SyncError.wrap(e).message
                    null
                }
            }
        }
    }

    /** HTTP snapshot, then `subscribeThread` from its sequence; resubscribes with backoff on the same socket. */
    private suspend fun followThread(controller: Controller, entry: LiveEngine.MachineEntry, socket: RpcSocket, threadId: String) {
        controller.waitingForFirstSend = false
        if (controller.missingThreadId == threadId) {
            render(controller)
            return
        }
        if (!controller.sync.hasProjection) {
            hydrateFromCache(controller, entry, threadId)
        }
        // Without the server's completion marker a resumed stream never says `synchronized`.
        val generation = controller.followGeneration
        controller.followGeneration = generation + 1
        val marker = entry.config?.threadResumeCompletionMarker == true
        controller.sync.begin(threadId, awaitsMarker = marker)
        render(controller)
        val alreadySeededForGeneration =
            controller.seedThreadId == threadId &&
                controller.seedGeneration == generation &&
                (controller.seedJob?.isActive == true || controller.seedSettledGeneration == generation)
        val hasStaleActiveSeed =
            controller.seedJob?.isActive == true &&
                (controller.seedThreadId != threadId || controller.seedGeneration != generation)
        val seedNeverSettled = controller.seedThreadId != threadId || controller.seedSettledGeneration < 0
        if (!alreadySeededForGeneration && (!controller.sync.isSynchronized || hasStaleActiveSeed || seedNeverSettled)) {
            startSeed(controller, entry, threadId, generation)
        }
        val activeSeed = controller.seedJob
        if (activeSeed != null && activeSeed.isActive) {
            withTimeoutOrNull(SEED_WAIT_MILLIS) { activeSeed.join() }
        }
        if (controller.missingThreadId == threadId) {
            render(controller)
            return
        }
        var failures = 0
        while (true) {
            try {
                // A bounded snapshot is fine: older history is paged with loadEarlier.
                val input = SubscribeThreadInput(
                    threadId,
                    afterSequence = controller.sync.resumeSequence,
                    requestCompletionMarker = marker.takeIf { it },
                    acceptBoundedSnapshot = true,
                    // One long turn is windowed too, as on the web; older rows page in below its start.
                    boundLongTurns = true,
                )
                socket.stream(RpcMethod.SubscribeThread.tag, WireJson.encodeToJsonElement(SubscribeThreadInputSerializer, input)).collect { values ->
                    if (controller.sync.apply(values) != null) {
                        failures = 0
                        controller.loadError = null
                        render(controller)
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                syncLog.log(Level.INFO, "Thread stream ended for $threadId: ${e.message}")
                // A revoked pairing leaves the socket open: check the token before resubscribing.
                engine.verifyAfterFailure(entry, e)
                if (e is ServerError && !controller.sync.hasProjection) {
                    controller.loadError = e.message
                    render(controller)
                }
            }
            if (entry.connection.socket.value !== socket) return
            failures += 1
            delay(minOf(30_000L, 1_000L shl minOf(failures, 5)))
            if (entry.connection.socket.value !== socket) return
            controller.sync.begin(threadId, awaitsMarker = marker)
        }
    }

    private suspend fun seedThread(
        controller: Controller,
        entry: LiveEngine.MachineEntry,
        threadId: String,
        generation: Int,
    ) {
        try {
            val (route, auth) = entry.connection.bestHttpAuth() ?: run {
                if (entry.connection.status.value.state != MachineConnection.State.CONNECTED) {
                    withTimeoutOrNull(5_000) { entry.connection.status.first { it.state == MachineConnection.State.CONNECTED } } ?: return
                }
                entry.connection.currentAuth()
            }
            val ifNoneMatch = if (controller.sync.hasProjection) controller.etag else null
            // The recent window first, with a cursor for older pages; an older machine without
            // the route sends the whole thread.
            when (val bounded = engine.http.threadBoundedSnapshot(auth, route.httpBase, threadId, ifNoneMatch = ifNoneMatch)) {
                MachineHttp.BoundedThread.NotModified -> {
                    if (controllers[controller.target] !== controller || controller.threadId != threadId || controller.seedGeneration != generation) return
                    if (ifNoneMatch != null && controller.etag != ifNoneMatch) return
                    controller.seedSettledGeneration = generation
                    controller.missingThreadId = null
                    val hadError = controller.loadError != null
                    controller.loadError = null
                    val becameSync = controller.sync.confirmSynchronized()
                    if (hadError || becameSync) render(controller)
                    return
                }
                is MachineHttp.BoundedThread.Present -> {
                    if (controllers[controller.target] !== controller || controller.threadId != threadId || controller.seedGeneration != generation) return
                    controller.seedSettledGeneration = generation
                    if (controller.sync.threadId != threadId) {
                        controller.sync.begin(threadId, awaitsMarker = entry.config?.threadResumeCompletionMarker == true)
                    }
                    if (controller.sync.seed(bounded.snapshot) == null) return
                    controller.missingThreadId = null
                    controller.etag = bounded.etag
                    controller.loadError = null
                    engine.threadSnapshotCache?.let { cache ->
                        val envId = controller.environmentId
                        engine.scope.launch(Dispatchers.IO) {
                            cache.save(envId, threadId, bounded.snapshot, bounded.etag)
                        }
                    }
                }
                MachineHttp.BoundedThread.Missing -> {
                    if (controllers[controller.target] !== controller || controller.threadId != threadId || controller.seedGeneration != generation) return
                    controller.seedSettledGeneration = generation
                    controller.sync.clear()
                    controller.etag = null
                    controller.derived = null
                    controller.missingThreadId = threadId
                    retained.remove(controller.target)
                    engine.threadSnapshotCache?.let { cache ->
                        val envId = controller.environmentId
                        engine.scope.launch(Dispatchers.IO) { cache.remove(envId, threadId) }
                    }
                    controller.loadError = "This conversation is no longer on ${entry.label}."
                }
                MachineHttp.BoundedThread.Unsupported -> {
                    when (val legacy = engine.http.threadSnapshot(auth, route.httpBase, threadId)) {
                        is MachineHttp.LegacyThread.Present -> {
                            if (controllers[controller.target] !== controller || controller.threadId != threadId || controller.seedGeneration != generation) return
                            controller.seedSettledGeneration = generation
                            if (controller.sync.threadId != threadId) {
                                controller.sync.begin(threadId, awaitsMarker = entry.config?.threadResumeCompletionMarker == true)
                            }
                            if (controller.sync.seed(legacy.snapshot) == null) return
                            controller.missingThreadId = null
                            controller.etag = null
                            controller.loadError = null
                            engine.threadSnapshotCache?.let { cache ->
                                val envId = controller.environmentId
                                engine.scope.launch(Dispatchers.IO) { cache.save(envId, threadId, legacy.snapshot, null) }
                            }
                        }
                        MachineHttp.LegacyThread.Missing -> {
                            if (controllers[controller.target] !== controller || controller.threadId != threadId || controller.seedGeneration != generation) return
                            controller.seedSettledGeneration = generation
                            controller.sync.clear()
                            controller.etag = null
                            controller.derived = null
                            controller.missingThreadId = threadId
                            retained.remove(controller.target)
                            engine.threadSnapshotCache?.let { cache ->
                                val envId = controller.environmentId
                                engine.scope.launch(Dispatchers.IO) { cache.remove(envId, threadId) }
                            }
                            controller.loadError = "This conversation is no longer on ${entry.label}."
                        }
                        MachineHttp.LegacyThread.Unsupported -> {
                            // Older machine or proxy without HTTP thread snapshot route: leave any
                            // live/cached state intact and let the WebSocket stream deliver it.
                            if (controllers[controller.target] === controller && controller.threadId == threadId && controller.seedGeneration == generation) {
                                controller.seedSettledGeneration = generation
                            }
                            return
                        }
                    }
                }
            }
            render(controller)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The stream sends its own snapshot.
            syncLog.log(Level.INFO, "Thread snapshot failed for $threadId: ${e.message}")
        }
    }

    /** Fetches the open chat's next older page, once at a time, and merges it into what is held. */
    fun loadEarlier(session: ChatSession) {
        engine.scope.launch {
            val controller = controllers[session.id]?.takeIf { it.session === session } ?: return@launch
            val threadId = controller.threadId ?: return@launch
            val entry = engine.machines[controller.environmentId] ?: return@launch
            val cursor = controller.sync.history.historyCursor ?: return@launch
            val request = controller.sync.beginHistoryPage(threadId, cursor) ?: return@launch
            render(controller)
            try {
                val (route, auth) = entry.connection.currentAuth()
                val page = engine.http.threadHistoryPage(auth, route.httpBase, threadId, cursor)
                controller.sync.applyHistoryPage(threadId, request, page)
            } catch (e: CancellationException) {
                controller.sync.failHistoryPage(threadId, request, "Earlier messages did not load.")
                throw e
            } catch (e: Exception) {
                syncLog.log(Level.INFO, "History page failed for $threadId: ${e.message}")
                controller.sync.failHistoryPage(threadId, request, "Earlier messages did not load. ${SyncError.wrap(e).message}".trim())
            }
            render(controller)
        }
    }

    /** Each online machine's archived threads, for links the live lists do not hold. */
    suspend fun archivedThreadLinkMachines(): List<ThreadLinkResolver.Machine> {
        val online = withContext(engine.engineDispatcher) { engine.machines.values.filter { it.online }.map { it.environmentId } }
        val result = mutableListOf<ThreadLinkResolver.Machine>()
        for (environmentId in online) {
            val archived = try {
                withRetry(environmentId) { socket ->
                    socket.call(
                        RpcMethod.OrchestrationGetArchivedShellSnapshot,
                        com.specwithcode.wire.EmptyInput(),
                        com.specwithcode.wire.EmptyInput.serializer(),
                        com.specwithcode.wire.ArchivedShellSnapshot.serializer(),
                    )
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                syncLog.log(Level.INFO, "Archived threads unavailable on $environmentId: ${e.message}")
                continue
            }
            result += ThreadLinkResolver.Machine(
                environmentId,
                archived.threads.map { ThreadLinkResolver.Thread(it.id, it.title, isDeleted = it.deletedAt != null) },
            )
        }
        return result
    }

    fun shellChanged(environmentId: String) {
        val entry = engine.machines[environmentId]
        for (controller in controllers.values) {
            if (controller.environmentId != environmentId) continue
            if (controller.threadId == null && !controller.waitingForFirstSend) controller.restart.value += 1
            // A chat reads only its own thread's shell row; other threads' changes leave it as is.
            val threadId = controller.threadId
            if (threadId != null && controller.renderedShellKnown && entry?.thread(threadId) === controller.renderedShellThread &&
                coordinatorSelection(controller, entry) == controller.renderedCoordinatorSelection
            ) {
                continue
            }
            render(controller)
        }
    }

    fun machineChanged(environmentId: String) {
        controllers.values.filter { it.environmentId == environmentId }.forEach(::render)
    }

    fun machineRemoved(environmentId: String) {
        retained.keys.removeAll { it.environmentId == environmentId }
        engine.threadSnapshotCache?.let { cache ->
            engine.scope.launch(Dispatchers.IO) { cache.removeMachine(environmentId) }
        }
        for (controller in controllers.values.filter { it.environmentId == environmentId }) {
            controller.job?.cancel()
            controller.seedJob?.cancel()
            controller.loadError = SyncError.UnknownMachine.message
            render(controller)
        }
    }

    // Rendering

    /** A coordinator or Percy chat's saved coordinator model, from its project's settings. */
    private fun coordinatorSelection(controller: Controller, entry: LiveEngine.MachineEntry?): ModelSelection? {
        if (entry == null) return null
        val projectId = (controller.target as? ChatTarget.Aide)?.project?.projectId
            ?: (controller.target as? ChatTarget.Project)?.project?.projectId
            ?: return null
        return entry.project(projectId)?.workspaceSettings?.coordinatorModelSelection
    }

    private fun render(controller: Controller) {
        val entry = engine.machines[controller.environmentId]
        val projection = controller.sync.projection
        if (projection != null) reconcilePending(controller)
        val online = entry?.online == true
        val mode = entry?.settings?.promptSuggestions ?: "all"
        val derived = projection?.let { derive(controller, it, mode) }
        val rows = (derived?.rows ?: emptyList()) +
            controller.pending.map { TranscriptRow("pending:${it.messageId}", TranscriptRow.Kind.User(it.text, UserMessageState.Sending, it.attachments)) }
        val shellThread = controller.threadId?.let { entry?.thread(it) }
        controller.renderedShellThread = shellThread
        controller.renderedShellKnown = controller.threadId != null
        val loaded = projection != null || controller.waitingForFirstSend || controller.loadError != null
        val history = controller.sync.history
        // A coordinator's model: the project's saved choice, else the model its thread runs.
        val projectSelection = coordinatorSelection(controller, entry)
        controller.renderedCoordinatorSelection = projectSelection
        val coordinatorModel = if (controller.target is ChatTarget.Thread || entry == null) {
            null
        } else {
            (projectSelection ?: shellThread?.modelSelection)?.let { engine.modelName(it, entry) }
        }
        controller.session.update { state ->
            state.copy(
                title = if (controller.target is ChatTarget.Thread) {
                    (projection?.thread?.title ?: shellThread?.title)?.trim()?.ifEmpty { null } ?: state.title
                } else {
                    state.title
                },
                rows = rows,
                isLoaded = state.isLoaded || loaded,
                isStale = !online || (projection != null && !controller.sync.isSynchronized),
                isRunning = derived?.isRunning ?: false,
                queuedCount = derived?.queuedCount ?: 0,
                promptSuggestion = derived?.promptSuggestion,
                plan = derived?.plan,
                machineLabel = entry?.let { MachineNickname.shortName(it.label) } ?: state.machineLabel,
                machineOnline = online,
                sendBlockedReason = blockedReason(controller.target),
                loadError = if (projection != null) null else controller.loadError,
                hasMoreHistory = projection != null && history.canLoadEarlier,
                loadingEarlier = history.loading,
                earlierError = history.error,
                coordinatorModel = coordinatorModel,
                canEditCoordinatorModel = controller.target !is ChatTarget.Thread && entry != null && online && engine.canOperate(entry),
            )
        }
        markVisited(controller, entry)
    }

    private fun derive(controller: Controller, projection: ThreadProjection, mode: String): Derived {
        controller.derived?.let {
            if (it.projection === projection && it.environmentId == controller.environmentId && it.mode == mode) return it
        }
        return Derived(
            projection = projection,
            environmentId = controller.environmentId,
            mode = mode,
            rows = TranscriptMapper.rows(projection, controller.environmentId),
            isRunning = TranscriptMapper.isRunning(projection),
            queuedCount = TranscriptMapper.queuedCount(projection),
            promptSuggestion = TranscriptMapper.promptSuggestion(projection, mode),
            plan = TranscriptMapper.planProgress(projection),
        ).also { controller.derived = it }
    }

    /** Tells the machine the open thread was seen, once per shell update. */
    private fun markVisited(controller: Controller, entry: LiveEngine.MachineEntry?) {
        val threadId = controller.threadId ?: return
        val thread = entry?.thread(threadId) ?: return
        if (!entry.online || !thread.isUnread || controller.visited == thread.updatedAt) return
        controller.visited = thread.updatedAt
        engine.scope.launch {
            runCatching { dispatch(OrchestrationCommand.visit(engine.newId(), threadId, thread.updatedAt), controller.environmentId) }
        }
    }

    private fun reconcilePending(controller: Controller) {
        val projection = controller.sync.projection ?: return
        if (controller.pending.isEmpty()) return
        val received = TranscriptMapper.receivedUserMessages(projection)
        val ids = received.map { it.messageId }.toSet()
        controller.pending.removeAll { pending ->
            val known = pending.knownAtSend
            if (known == null) {
                pending.messageId in ids
            } else {
                // No message id comes back from a coordinator send, so the text and the photos'
                // names (unique per send) must both match: another device's photo-only message
                // has the same empty text but not these names.
                received.any {
                    it.messageId !in known && it.text.trim() == pending.text &&
                        it.attachmentNames == pending.attachments.map { a -> a.name }
                }
            }
        }
    }

    /** Why the composer is off, when it is. */
    private fun blockedReason(target: ChatTarget): String? {
        val entry = engine.machines[target.environmentId] ?: return SyncError.UnknownMachine.message
        if (!entry.record.enabled) return "Turn on the connection to ${MachineNickname.shortName(entry.label)} to send messages."
        return when (entry.status.state) {
            MachineConnection.State.NEEDS_REPAIR -> "Pair ${MachineNickname.shortName(entry.label)} again to send messages."
            MachineConnection.State.UNSUPPORTED -> "Update SpecWithCode to send messages to ${MachineNickname.shortName(entry.label)}."
            else -> null
        }
    }

    // Commands

    suspend fun send(text: String, images: List<OutgoingImage>, target: ChatTarget, modelSelection: ModelSelection? = null) {
        val clean = text.trim()
        if (clean.isEmpty() && images.isEmpty()) throw SyncError.EmptyMessage
        PhotoLimits.check(images)
        val messageId = engine.newId()
        val commandId = engine.newId()
        val prepared = withContext(engine.engineDispatcher) {
            blockedReason(target)?.let { throw SyncError.SendBlocked(it) }
            val controller = controllers[target]
            val projection = controller?.sync?.projection
            val known = if (target is ChatTarget.Thread) null else {
                projection?.let { TranscriptMapper.receivedUserMessages(it).map { m -> m.messageId }.toSet() } ?: emptySet()
            }
            controller?.let {
                it.pending += PendingMessage(messageId, clean, known, images.map { image -> image.transcriptAttachment })
                it.session.update { state -> state.copy(lastError = null) }
                render(it)
            }
            val entry = engine.machines[target.environmentId]
            val descriptor = entry?.status?.descriptor ?: entry?.config?.environment
            Prepared(
                controller,
                projection?.activeRun != null,
                (target as? ChatTarget.Thread)?.thread?.threadId,
                descriptor?.capabilities?.serverResolvedCommandContext == true,
            )
        }
        val (controller, running, threadId, serverResolves) = prepared
        try {
            // Staged once, before the send's own retries, so a retried send reuses the same ids.
            val attachments = upload(images, target.environmentId)
            if (threadId != null) {
                val command = MessageDispatchCommand(
                    commandId = commandId,
                    threadId = threadId,
                    messageId = messageId,
                    text = clean,
                    // A server that resolves command context picks the mode from its own state
                    // (client-runtime commands.ts); older servers get the local guess.
                    dispatchMode = if (running && !serverResolves) DispatchMode.QueueAfterActive else DispatchMode.StartImmediately,
                    deliveryIntent = if (serverResolves) DeliveryIntent.Auto else null,
                    modelSelection = modelSelection,
                    attachments = attachments,
                )
                dispatch(OrchestrationCommand.MessageDispatch(command), target.environmentId)
            } else {
                val projectId = (target as? ChatTarget.Aide)?.project?.projectId ?: (target as ChatTarget.Project).project.projectId
                val result = withRetry(target.environmentId) { socket ->
                    socket.call(
                        RpcMethod.CoordinatorSend,
                        CoordinatorSendInput(projectId, commandId, clean, attachments = attachments.ifEmpty { null }),
                        CoordinatorSendInput.serializer(),
                        CoordinatorResult.serializer(),
                    )
                }
                withContext(engine.engineDispatcher) {
                    if (controller != null && controller.threadId == null) {
                        controller.threadId = result.threadId
                        controller.restart.value += 1
                    }
                }
            }
        } catch (e: Exception) {
            val error = SyncError.wrap(e)
            withContext(engine.engineDispatcher) {
                controller?.let {
                    it.pending.removeAll { p -> p.messageId == messageId }
                    it.session.update { state -> state.copy(lastError = error.message) }
                    render(it)
                }
            }
            throw error
        }
    }

    /**
     * Stages each photo on the machine: `attachments.createUploadUrl` names it, then its bytes go
     * to the signed URL on the route in use. A send claims the pending ids into its thread;
     * abandoned uploads expire on the machine.
     */
    private suspend fun upload(images: List<OutgoingImage>, environmentId: String): List<ChatAttachment> {
        if (images.isEmpty()) return emptyList()
        val entry = withContext(engine.engineDispatcher) { engine.machines[environmentId] } ?: throw SyncError.UnknownMachine
        return images.map { image ->
            val payload = JsonObject(
                mapOf(
                    "type" to JsonPrimitive("image"),
                    "name" to JsonPrimitive(image.name),
                    "mimeType" to JsonPrimitive(image.mimeType),
                    "sizeBytes" to JsonPrimitive(image.data.size),
                ),
            )
            // The ticket and its upload go together on the route that issued it: if the phone moves
            // from the local network to the relay in between, the retry asks for a fresh ticket.
            val attachmentId = withRetry(environmentId) { socket ->
                val fields = socket.call(RpcMethod.AttachmentsCreateUploadUrl.tag, payload) as? JsonObject
                val attachmentId = fields?.string("attachmentId")
                val relativeUrl = fields?.string("relativeUrl")
                if (attachmentId == null || relativeUrl == null) throw TransportException.InvalidResponse("upload ticket")
                val route = entry.connection.routeOf(socket) ?: throw TransportException.Closed()
                entry.connection.uploadSigned(image.data, image.mimeType, relativeUrl, route)
                attachmentId
            }
            ChatAttachment(type = "image", id = attachmentId, name = image.name, mimeType = image.mimeType, sizeBytes = image.data.size)
        }
    }

    /**
     * A signed, absolute URL for a message's attachment. The route comes from the socket that
     * answered, not the published status, which can lag behind during a reconnect.
     */
    suspend fun attachmentURL(attachment: TranscriptAttachment, environmentId: String): String? {
        val entry = withContext(engine.engineDispatcher) { engine.machines[environmentId] } ?: return null
        if (entry.connection.socket.value == null) return null
        val payload = JsonObject(
            mapOf(
                "resource" to JsonObject(
                    mapOf(
                        "_tag" to JsonPrimitive("attachment"),
                        "attachmentId" to JsonPrimitive(attachment.id),
                        "fileName" to JsonPrimitive(attachment.name),
                        "mimeType" to JsonPrimitive(attachment.mimeType),
                        "disposition" to JsonPrimitive("inline"),
                    ),
                ),
            ),
        )
        return withRetry(environmentId) { socket ->
            val relative = (socket.call(RpcMethod.AssetsCreateUrl.tag, payload) as? JsonObject)?.string("relativeUrl")
                ?: throw TransportException.InvalidResponse("asset url")
            val route = entry.connection.routeOf(socket) ?: throw TransportException.Closed()
            resolveRelative(route.httpBase, relative) ?: throw TransportException.InvalidAddress(relative)
        }
    }

    suspend fun stop(target: ChatTarget) {
        val (threadId, runId) = withContext(engine.engineDispatcher) {
            val entry = engine.machines[target.environmentId] ?: throw SyncError.UnknownMachine
            val threadId = threadIdFor(target) ?: throw SyncError.NothingRunning
            val runId = controllers[target]?.sync?.projection?.activeRun?.id ?: entry.thread(threadId)?.activeRunId
            threadId to (runId ?: throw SyncError.NothingRunning)
        }
        dispatch(OrchestrationCommand.RunInterrupt(RunInterruptCommand(engine.newId(), threadId, runId, holdQueue = true)), target.environmentId)
    }

    suspend fun respond(requestId: String, target: ChatTarget, decision: ApprovalDecision) {
        val threadId = withContext(engine.engineDispatcher) { threadIdFor(target) } ?: throw SyncError.RequestGone
        val wire = when (decision) {
            ApprovalDecision.Approve -> ProviderApprovalDecision.Accept
            ApprovalDecision.ApproveForSession -> ProviderApprovalDecision.AcceptForSession
            ApprovalDecision.ApproveAlways -> ProviderApprovalDecision.AcceptAlways
            ApprovalDecision.Deny -> ProviderApprovalDecision.Decline
            ApprovalDecision.Cancel -> ProviderApprovalDecision.Cancel
        }
        val command = RuntimeRequestRespondCommand(engine.newId(), threadId, requestId, decision = wire)
        dispatch(OrchestrationCommand.RuntimeRequestRespond(command), target.environmentId)
    }

    suspend fun answerAccess(request: AccessRequestRow, target: ChatTarget, answer: AccessAnswer) {
        val wire = when (answer) {
            is AccessAnswer.Allow -> AccessRequestAnswer.Allow(
                if (answer.scope == AccessScope.Machine) AccessRequestScope.Machine else AccessRequestScope.Thread,
            )
            AccessAnswer.Deny -> AccessRequestAnswer.Deny
        }
        val payload = WireJson.encodeToJsonElement(AccessAnswerRequestInput.serializer(), AccessAnswerRequestInput(request.threadId, request.itemId, wire))
        withRetry(target.environmentId) { it.call(RpcMethod.AccessAnswerRequest.tag, payload) }
    }

    suspend fun perform(action: ThreadAction, thread: ThreadRef) {
        val commandId = engine.newId()
        val id = thread.threadId
        val command: OrchestrationCommand = when (action) {
            ThreadAction.Pin -> OrchestrationCommand.ThreadPin(commandId, id)
            ThreadAction.Unpin -> OrchestrationCommand.ThreadUnpin(commandId, id)
            ThreadAction.Resolve -> OrchestrationCommand.ThreadSettle(commandId, id)
            ThreadAction.Unresolve -> OrchestrationCommand.ThreadUnsettle(commandId, id)
            ThreadAction.Archive -> OrchestrationCommand.ThreadArchive(commandId, id)
            ThreadAction.Delete -> OrchestrationCommand.ThreadDelete(commandId, id)
            ThreadAction.MarkUnread -> {
                // An open chat would otherwise mark it read again right away.
                withContext(engine.engineDispatcher) {
                    val controller = controllers[ChatTarget.Thread(thread)]
                    controller?.visited = engine.machines[thread.environmentId]?.thread(id)?.updatedAt?.plusSeconds(1)
                }
                OrchestrationCommand.ThreadMarkUnread(commandId, id)
            }
            is ThreadAction.Rename -> {
                val clean = action.title.trim()
                if (clean.isEmpty()) throw SyncError.EmptyTitle
                OrchestrationCommand.ThreadMetadataUpdate(ThreadMetadataUpdateCommand(commandId, id, title = clean))
            }
            is ThreadAction.SetRuntimeMode -> OrchestrationCommand.Other(
                JsonObject(
                    mapOf(
                        "type" to JsonPrimitive("thread.runtime-mode.set"),
                        "commandId" to JsonPrimitive(commandId),
                        "threadId" to JsonPrimitive(id),
                        "runtimeMode" to JsonPrimitive(action.mode.rawValue),
                        "applyOnNextTurn" to JsonPrimitive(true),
                    ),
                ),
            )
        }
        withContext(engine.engineDispatcher) {
            blockedReason(ChatTarget.Thread(thread))?.let { throw SyncError.SendBlocked(it) }
        }
        dispatch(command, thread.environmentId)
    }

    suspend fun startThread(request: NewThreadRequest): ThreadRef {
        val text = request.text.trim()
        if (text.isEmpty()) throw SyncError.EmptyMessage
        val env = request.project.environmentId
        val selection = withContext(engine.engineDispatcher) {
            val entry = engine.machines[env] ?: throw SyncError.UnknownMachine
            blockedReason(ChatTarget.Project(request.project))?.let { throw SyncError.SendBlocked(it) }
            val project = entry.project(request.project.projectId) ?: throw SyncError.ProjectNotFound
            request.model?.let { ModelSelection(it.instanceId, it.model, request.options.ifEmpty { null }) }
                ?: project.defaultModelSelection
                ?: entry.settings?.defaultModelSelection
                ?: throw SyncError.SendBlocked("Choose a model for the new thread.")
        }
        val title = text.lineSequence().first().trim().let { if (it.length > 60) it.take(60).trim() + "…" else it }
        val input = ThreadLaunchInput(
            commandId = engine.newId(),
            projectId = request.project.projectId,
            title = title,
            modelSelection = selection,
            runtimeMode = RuntimeMode(request.runtimeMode.rawValue),
            initialMessage = InitialMessage(messageId = engine.newId(), text = text),
            generateTitle = true,
        )
        val result = withRetry(env) { socket ->
            socket.call(RpcMethod.LaunchThread, input, ThreadLaunchInput.serializer(), ThreadLaunchResult.serializer())
        }
        return ThreadRef(env, result.threadId)
    }

    /**
     * An absolute `media-file` URL for a file a reply names. The machine checks the path
     * (protected files, allowed types) and signs the URL; the thread only labels the request.
     */
    suspend fun hostFileURL(path: String, thumbnail: Boolean, target: ChatTarget): String? {
        val (entry, threadId) = withContext(engine.engineDispatcher) {
            val entry = engine.machines[target.environmentId]?.takeIf { it.online } ?: return@withContext null
            entry to (threadIdFor(target) ?: "artifact")
        } ?: return null
        val input = buildMap {
            put("resource", JsonObject(mapOf("_tag" to JsonPrimitive("media-file"), "threadId" to JsonPrimitive(threadId), "path" to JsonPrimitive(path))))
            if (thumbnail) put("variant", JsonPrimitive("thumb"))
        }
        return withRetry(target.environmentId) { socket ->
            val result = socket.call(RpcMethod.AssetsCreateUrl.tag, JsonObject(input))
            val relative = ((result as? JsonObject)?.get("relativeUrl") as? JsonPrimitive)?.takeIf { it.isString }?.content
                ?: throw SyncError.SendBlocked("The machine could not share that file.")
            val base = entry.connection.routeOf(socket)?.httpBase ?: throw TransportException.Closed()
            if (!relative.startsWith("/") || relative.startsWith("//")) throw SyncError.SendBlocked("The machine could not share that file.")
            // Root-relative, as the iPhone resolves it against the route's base.
            java.net.URI(base).resolve(relative).toString()
        }
    }

    // Calls

    /** The thread a target's commands address, when it is known. */
    private fun threadIdFor(target: ChatTarget): String? {
        controllers[target]?.threadId?.let { return it }
        return when (target) {
            is ChatTarget.Thread -> target.thread.threadId
            is ChatTarget.Aide -> engine.machines[target.environmentId]?.project(target.project.projectId)?.coordinatorThreadId
            is ChatTarget.Project -> engine.machines[target.environmentId]?.project(target.project.projectId)?.coordinatorThreadId
        }
    }

    private suspend fun dispatch(command: OrchestrationCommand, environmentId: String) {
        val payload = WireJson.encodeToJsonElement(OrchestrationCommandSerializer, command)
        withRetry(environmentId) { it.call(RpcMethod.DispatchCommand.tag, payload) }
    }

    /**
     * Runs a call on the machine's socket, waiting briefly for one, and retries transient
     * failures. The body must reuse its ids so a retry is idempotent.
     */
    suspend fun <T> withRetry(environmentId: String, body: suspend (RpcSocket) -> T): T {
        var attempt = 0
        while (true) {
            val socket = awaitSocket(environmentId)
            try {
                return body(socket)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (LiveEngine.isAuthFailure(e)) {
                    // A revoked pairing leaves the socket open; checking moves it to "Pair again".
                    engine.scope.launch { engine.machines[environmentId]?.let { entry -> engine.verifyAfterFailure(entry, e) } }
                }
                val transient = e is TransportException.Closed || e is TransportException.TimedOut ||
                    e is TransportException.Unreachable || (e is ServerError && e.kind == ServerError.Kind.Interrupted)
                if (!transient || attempt >= 2) throw SyncError.wrap(e)
                attempt += 1
                delay(500L * attempt)
            }
        }
    }

    internal suspend fun awaitSocket(environmentId: String): RpcSocket {
        val entry = withContext(engine.engineDispatcher) { engine.machines[environmentId] } ?: throw SyncError.UnknownMachine
        entry.connection.socket.value?.let { return it }
        if (!entry.record.enabled) throw SyncError.MachineOffline(MachineNickname.shortName(entry.label))
        entry.connection.networkChanged()
        return withTimeoutOrNull(15_000) { entry.connection.socket.filterNotNull().first() }
            ?: throw SyncError.MachineOffline(MachineNickname.shortName(entry.label))
    }
}

private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

/** [relative] (a path such as `/api/assets/tok`) on [httpBase]'s origin; null for anything that leaves it. */
internal fun resolveRelative(httpBase: String, relative: String): String? {
    if (!relative.startsWith("/") || relative.startsWith("//")) return null
    return runCatching {
        val base = java.net.URI(httpBase)
        val resolved = base.resolve(relative)
        val sameOrigin = resolved.scheme.equals(base.scheme, ignoreCase = true) &&
            resolved.host.equals(base.host, ignoreCase = true) && resolved.port == base.port
        if (sameOrigin) resolved.toString() else null
    }.getOrNull()
}
