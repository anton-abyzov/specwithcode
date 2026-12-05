package com.specwithcode.sync

import com.specwithcode.transport.ConnectAuthorizer
import com.specwithcode.transport.ConnectError
import com.specwithcode.transport.CredentialStore
import com.specwithcode.transport.MachineConnection
import com.specwithcode.transport.MachineHttp
import com.specwithcode.transport.MachinePairing
import com.specwithcode.transport.MachineRecord
import com.specwithcode.transport.MachineRegistry
import com.specwithcode.transport.OkHttpWebSocketConnector
import com.specwithcode.transport.RpcSocket
import com.specwithcode.transport.TransportException
import com.specwithcode.transport.WebSocketConnector
import com.specwithcode.transport.call
import com.specwithcode.wire.EmptyInput
import com.specwithcode.wire.EnvironmentPlatform
import com.specwithcode.wire.ModelSelection
import com.specwithcode.wire.Nullable
import com.specwithcode.wire.ProjectSettingsOverrideChange
import com.specwithcode.wire.ProjectSettingsOverrides
import com.specwithcode.wire.ProjectShell
import com.specwithcode.wire.RpcMethod
import com.specwithcode.wire.RuntimeMode
import com.specwithcode.wire.ServerConfig
import com.specwithcode.wire.ServerConfigStreamItem
import com.specwithcode.wire.ServerConfigStreamItemSerializer
import com.specwithcode.wire.ServerError
import com.specwithcode.wire.ServerSettings
import com.specwithcode.wire.ServerSettingsPatch
import com.specwithcode.wire.ShellSnapshot
import com.specwithcode.wire.SubscribeShellInput
import com.specwithcode.wire.SubscribeShellInputSerializer
import com.specwithcode.wire.ThreadShell
import com.specwithcode.wire.UpdateServerSettingsInput
import com.specwithcode.wire.WireJson
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.util.UUID
import java.util.logging.Level
import kotlin.coroutines.cancellation.CancellationException

/**
 * Talks to real machines: one [MachineConnection] per paired machine, the shell stream per
 * machine, and a live thread stream per open conversation. Port of the iOS `LiveEngine`.
 *
 * Engine state is touched only on [engineDispatcher], a single lane, so it needs no locks.
 * [AppModel] and [ChatSession] are state flows and can be written from it.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class LiveEngine(
    internal val registry: MachineRegistry,
    internal val credentials: CredentialStore,
    /** How this phone names itself to a machine, e.g. "Pixel 9". */
    internal val clientLabel: String,
    internal val http: MachineHttp = MachineHttp(),
    private val connector: WebSocketConnector = OkHttpWebSocketConnector(),
    internal val configuration: MachineConnection.Configuration = MachineConnection.Configuration(),
    /** SpecWithCode Connect; null when the build has no Connect configuration. */
    val connect: ConnectRuntime? = null,
    /** Handoffs dispatched and not confirmed; the app keeps them across restarts. */
    internal val handoffJournal: HandoffJournal = InMemoryHandoffJournal(),
    internal val engineDispatcher: kotlinx.coroutines.CoroutineDispatcher = Dispatchers.Default.limitedParallelism(1),
    /** Machines and thread lists kept between launches; null keeps nothing (tests). */
    internal val fleetCache: FleetCache? = null,
    /** Recent thread snapshots + ETags kept between opens and launches; null keeps nothing (tests). */
    internal val threadSnapshotCache: ThreadSnapshotCache? = null,
) : AppEngine, LinkedProjectEngine {
    internal val scope = CoroutineScope(SupervisorJob() + engineDispatcher)
    internal lateinit var model: AppModel
    internal val machines = LinkedHashMap<String, MachineEntry>()
    internal val sessions = SessionHub(this)

    /**
     * Handoffs proven refused whose note could not be cleared yet, by [HandoffJournal.key]. Kept in
     * memory only: storage that cannot clear the note cannot record this either, so after a restart
     * the thread stays in doubt, the safe side.
     */
    internal val refusedHandoffs: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()
    internal var isActive = false
    private var started = false
    private var lastConnectRefresh = 0L

    /** This phone's short ID, shown next to approval codes; read once from the Connect key. */
    internal var thisPhoneShortId: String? = null

    /** Thread rows of machines whose shell did not change since the last [publish]. */
    private val summaryCache = ShellSummaries.Cache()

    /** Labels from fleet rosters, for machines the phone never connected to. */
    internal var fleetNames: Map<String, String> = emptyMap()

    /** Machines whose projects the phone lists, as the desktop lists its own machine's. */
    internal var fleetHome: MutableSet<String> = mutableSetOf()
    internal var fleetLinking = false
    internal val fleetLinkedAt = mutableMapOf<String, Long>()

    /** Machines removed this run; a roster link in flight for one of them is dropped. */
    internal val fleetRemoved = mutableSetOf<String>()

    /**
     * Bumped per machine by Remove and by pairing by hand. A roster pairing remembers the value
     * from when it picked the machine and is refused if it changed, so it never overwrites a
     * newer choice.
     */
    internal val pairingGeneration = mutableMapOf<String, Int>()

    internal fun bumpPairingGeneration(environmentId: String) {
        pairingGeneration[environmentId] = (pairingGeneration[environmentId] ?: 0) + 1
    }

    /** Serializes Remove and the writes of every pairing (by hand or from a roster), per machine. */
    private val machineLocks = java.util.concurrent.ConcurrentHashMap<String, kotlinx.coroutines.sync.Mutex>()

    internal fun machineLock(environmentId: String): kotlinx.coroutines.sync.Mutex =
        machineLocks.getOrPut(environmentId) { kotlinx.coroutines.sync.Mutex() }

    /** Each machine as linked-project screens read it, rebuilt on the engine lane at every publish. */
    @Volatile internal var linkedMachines: Map<String, LinkedMachineView> = emptyMap()

    /** One paired machine. */
    internal inner class MachineEntry(var record: MachineRecord) {
        val connection = MachineConnection(
            record, credentials, http, connector, configuration, connect?.authorizer,
            CoroutineScope(SupervisorJob() + Dispatchers.Default),
        )
        val shell = ShellSync()
        var snapshot: ShellSnapshot? = null

        /** The last thread list saved on the phone, shown until the machine answers. */
        var cachedSnapshot: ShellSnapshot? = null

        /** When the live thread list was last saved, in epoch milliseconds. */
        var shellSavedAt: Long? = null

        /** The machine's `aideEnabled` as saved on the phone. */
        var cachedAideEnabled: Boolean? = null
        var config: ServerConfig? = null

        /** The machine's Team rules, from its config and provider updates. */
        var teamRules: com.specwithcode.wire.TeamRulesSummary? = null
        var status: MachineConnection.Status = connection.status.value

        /** Answered once (shell arrived) or failed once, for [AppState.isLoading]. */
        var answered = false
        var lastSeenAt: Instant? = null

        /** The code the owner types on this machine to let this phone in, while it waits. */
        var approvalCode: String? = null

        /** The token of the socket in use may change settings and operate the machine; read when its config loads. */
        var settingsWritable = false

        /** The machine's open devices, from `subscribeDeviceState`; null until the first socket asks. */
        var devices: MachineDevices? = null
        val jobs = mutableListOf<Job>()

        val environmentId: String get() = record.environmentId
        val label: String get() = config?.environment?.label?.ifEmpty { null } ?: record.label
        val online: Boolean get() = status.state == MachineConnection.State.CONNECTED
        val viaConnect: Boolean get() = record.routes.isEmpty() && record.connectRoute != null
        val settings: ServerSettings? get() = config?.settings

        fun project(id: String): ProjectShell? = snapshot?.projects?.firstOrNull { it.id == id }
        fun thread(id: String): ThreadShell? = snapshot?.threads?.firstOrNull { it.id == id }

        fun startWatching() {
            jobs += scope.launch {
                connection.status.collect { next ->
                    val wasOnline = online
                    status = next
                    approvalCode = noteApproval(approvalCode, next)
                    if (next.state == MachineConnection.State.CONNECTED) lastSeenAt = Instant.now()
                    // Connected until now: keep when, and its thread list, for the next launch.
                    if (wasOnline && !online) markSeen(this@MachineEntry)
                    if (next.state in FAILED_STATES || (next.lastError != null && next.state != MachineConnection.State.CONNECTED)) {
                        answered = true
                    }
                    // The relay said the Clerk session is gone: the account screen and this
                    // machine should ask to sign in, not to pair again.
                    if (isSignedOut(next.lastError)) connect?.refreshSignedIn()
                    publish()
                    sessions.machineChanged(environmentId)
                }
            }
            jobs += scope.launch {
                connection.socket.collectLatest { socket ->
                    if (socket == null || !loadConfig(this@MachineEntry, socket)) return@collectLatest
                    coroutineScope {
                        val settings = launch { followSettings(this@MachineEntry, socket) }
                        val devices = launch { followDevices(this@MachineEntry, socket) }
                        try {
                            followShell(this@MachineEntry, socket)
                        } finally {
                            settings.cancel()
                            devices.cancel()
                        }
                    }
                }
            }
        }

        fun close() {
            jobs.forEach { it.cancel() }
            jobs.clear()
            connection.close()
        }
    }

    // AppEngine

    override fun start(model: AppModel) {
        val first = !::model.isInitialized
        this.model = model
        // The app may build a new model around the same engine (after showing sample data).
        if (!first) {
            scope.launch { publish() }
            return
        }
        scope.launch {
            connect?.refreshSignedIn()
            val records = runCatching { registry.all() }.getOrElse {
                syncLog.log(Level.WARNING, "Could not read paired machines: ${it.message}")
                emptyList()
            }
            for (record in records) addMachine(record)
            runCatching { loadFleetCache() }.onFailure { syncLog.log(Level.WARNING, "Could not read the fleet cache: ${it.message}") }
            started = true
            publish()
            if (connect != null) {
                thisPhoneShortId = loadThisPhoneShortId()
                publish()
            }
            if (connect != null) {
                lastConnectRefresh = System.currentTimeMillis()
                refreshConnect()
            }
        }
    }

    override fun setActive(active: Boolean) {
        scope.launch {
            isActive = active
            if (!active) saveFleetCache()
            for (entry in machines.values) entry.connection.setActive(active && entry.record.enabled)
            // Coming back to the foreground also picks up machines added to the Connect account.
            val now = System.currentTimeMillis()
            if (active && started && connect?.isSignedIn() == true && now - lastConnectRefresh > CONNECT_REFRESH_MILLIS) {
                lastConnectRefresh = now
                refreshConnect()
            }
        }
    }

    /** The network path changed: skip the rest of every backoff. */
    override fun networkChanged() {
        scope.launch { machines.values.forEach { it.connection.networkChanged() } }
    }

    override suspend fun pair(link: String, expectedEnvironmentId: String?): MachineSummary = withContext(engineDispatcher) {
        val result = try {
            MachinePairing(http, credentials, registry).pair(link, clientLabel, expectedEnvironmentId) { id, write ->
                // Pairing by hand undoes a removal, saved together with the pairing itself.
                machineLock(id).withLock {
                    bumpPairingGeneration(id)
                    // The registry write that saves the pairing also clears a removal mark.
                    write().also {
                        undismiss(id)
                        adopt(it, resumeConnection = true)
                    }
                }
            }
        } catch (e: Exception) {
            throw SyncError.wrap(e)
        }
        // A new machine paired by hand lists its projects; pairing a known one again keeps its place.
        pairedByHand(result.record.environmentId, isNew = expectedEnvironmentId == null)
        publish()
        summary(machines.getValue(result.record.environmentId))
    }

    override fun removeMachine(id: String) {
        scope.launch {
            // At once, so a roster pairing already in flight is refused at its commit.
            bumpPairingGeneration(id)
            machineLock(id).withLock {
                // One registry write drops the pairing and leaves the removal mark; if it fails,
                // nothing was removed and the machine stays listed.
                try {
                    registry.markRemoved(id, machines[id]?.label.orEmpty())
                } catch (e: Exception) {
                    syncLog.log(Level.WARNING, "Could not remove $id: ${e.message}")
                    return@withLock
                }
                dismissFromFleet(id)
                machines.remove(id)?.close()
                runCatching { credentials.remove(id) }
                sessions.machineRemoved(id)
            }
            publish()
        }
    }

    override fun reconnect(machineId: String) {
        scope.launch { machines[machineId]?.connection?.reconnect() }
    }

    override fun wake(machineId: String) {
        scope.launch { machines[machineId]?.connection?.networkChanged() }
    }

    override suspend fun setConnectionEnabled(enabled: Boolean, machineId: String) = withContext(engineDispatcher) {
        // Under the machine's lock, like pairing and Remove, so neither can adopt a record from
        // before this change; the entry is read once the lock is held.
        machineLock(machineId).withLock {
            val entry = machines[machineId] ?: throw SyncError.UnknownMachine
            val record = registry.update(machineId) { it.copy(enabled = enabled) } ?: throw SyncError.UnknownMachine
            if (!enabled && entry.online) markSeen(entry)
            entry.record = record
            entry.connection.update(record)
            entry.connection.setActive(isActive && enabled)
        }
        publish()
    }

    override fun open(session: ChatSession) = sessions.open(session)

    override fun close(session: ChatSession) = sessions.close(session)

    override suspend fun send(text: String, images: List<OutgoingImage>, target: ChatTarget) = sessions.send(text, images, target)

    override suspend fun send(text: String, images: List<OutgoingImage>, target: ChatTarget, modelSelection: ModelSelection?) =
        sessions.send(text, images, target, modelSelection)

    override suspend fun handoffOptions(thread: ThreadRef): HandoffOptions = liveHandoffOptions(thread)

    override suspend fun checkHandoff(thread: ThreadRef, destination: HandoffDestination): HandoffCheck = liveCheckHandoff(thread, destination)

    override suspend fun continueThread(thread: ThreadRef, destination: HandoffDestination): ThreadRef = liveContinueThread(thread, destination)

    override suspend fun forgetHandoff(thread: ThreadRef) = withContext(engineDispatcher) { liveForgetHandoff(thread) }

    override suspend fun incrementProgress(target: ChatTarget): IncrementRead = liveIncrementProgress(target)

    override suspend fun withheldOutput(target: ChatTarget, output: WithheldOutput): String = liveWithheldOutput(target, output)

    override suspend fun attachmentURL(attachment: TranscriptAttachment, environmentId: String): String? =
        sessions.attachmentURL(attachment, environmentId)

    override suspend fun stop(target: ChatTarget) = sessions.stop(target)

    override suspend fun respond(requestId: String, target: ChatTarget, decision: ApprovalDecision) =
        sessions.respond(requestId, target, decision)

    override suspend fun answerAccess(request: AccessRequestRow, target: ChatTarget, answer: AccessAnswer) =
        sessions.answerAccess(request, target, answer)

    override suspend fun perform(action: ThreadAction, thread: ThreadRef) = sessions.perform(action, thread)

    override suspend fun startThread(request: NewThreadRequest): ThreadRef = sessions.startThread(request)

    override suspend fun hostFileURL(path: String, thumbnail: Boolean, target: ChatTarget): String? =
        sessions.hostFileURL(path, thumbnail, target)

    override suspend fun threadLinkMachines(): List<ThreadLinkResolver.Machine> = withContext(engineDispatcher) {
        machines.values.map { entry ->
            ThreadLinkResolver.Machine(
                entry.environmentId,
                (entry.snapshot ?: entry.cachedSnapshot)?.threads?.map { ThreadLinkResolver.Thread(it.id, it.title, isDeleted = it.deletedAt != null) },
            )
        }
    }

    override suspend fun archivedThreadLinkMachines(): List<ThreadLinkResolver.Machine> = sessions.archivedThreadLinkMachines()

    override fun loadEarlier(session: ChatSession) = sessions.loadEarlier(session)

    override suspend fun connectPhones(): List<ConnectPhone> = connectPhonesOnAccount()

    override suspend fun connectRemovePhone(phoneId: String) = connectRemovePhoneFromAccount(phoneId)

    override suspend fun connectDeleteAccount() = connectDeleteThisAccount()

    override suspend fun allowDeviceListing(machineId: String): AllowDeviceListing = allowDeviceListingOn(machineId)

    override suspend fun deviceHubAccess(machineId: String, hostId: String): DeviceHubAccess = deviceHubAccessOn(machineId, hostId)

    override suspend fun allowDevice(code: String, machineId: String): AllowDeviceOutcome = allowDeviceOn(code, machineId)

    override fun setPushToken(token: String?) = connectSetPushToken(token)

    override suspend fun setupAide(): ProjectRef = createAide()

    override suspend fun loadProjectSettings(project: ProjectRef): ProjectSettingsDraft = readProjectSettings(project)

    override suspend fun saveProjectSettings(draft: ProjectSettingsDraft, project: ProjectRef) = writeProjectSettings(draft, project)

    override suspend fun loadMachineSettings(machineId: String): MachineSettings = readMachineSettings(machineId)

    // LinkedProjectEngine

    override fun linkedCopies(project: ProjectRef, state: AppState): List<LinkedProjectResolver.Copy> = linkedCopiesOf(project, state)

    override suspend fun linkSyncStatus(copy: ProjectRef): com.specwithcode.wire.ProjectLinkSyncStatus = syncStatusOf(copy)

    override suspend fun takeOverCoordinator(
        copy: ProjectRef,
        knownEpoch: Int,
        predecessor: com.specwithcode.wire.LogicalProjectMember,
    ): com.specwithcode.wire.ProjectTakeoverResult = takeOverAt(copy, knownEpoch, predecessor)

    override suspend fun disarmStaleStandby(copy: ProjectRef, logicalProjectId: String, belowEpoch: Int) = disarmAt(copy, logicalProjectId, belowEpoch)

    override suspend fun saveMachineSettings(settings: MachineSettings, machineId: String) {
        val entry = withContext(engineDispatcher) { machines[machineId] } ?: throw SyncError.UnknownMachine
        if (!withContext(engineDispatcher) { canOperate(entry) }) throw SyncError.SendBlocked(READ_ONLY_REASON)
        val current = withContext(engineDispatcher) { entry.settings }
        val model = settings.defaultModel?.let { slug ->
            val instance = current?.defaultModelSelection?.instanceId?.takeIf { current.defaultModelSelection?.model == slug }
                ?: entry.config?.providers?.firstOrNull { p -> p.models.any { it.slug == slug } }?.instanceId
                ?: throw SyncError.SendBlocked("That model is not available on ${entry.label}.")
            ModelSelection(instance, slug)
        }
        val patch = ServerSettingsPatch(
            defaultRuntimeMode = settings.defaultRuntimeMode?.let { RuntimeMode(it.rawValue) },
            defaultModelSelection = if (settings.defaultModel == null) null else Nullable.of(model),
        )
        if (patch.isEmpty) return
        val updated = sessions.withRetry(machineId) { socket ->
            socket.call(RpcMethod.ServerUpdateSettings, UpdateServerSettingsInput(patch), UpdateServerSettingsInput.serializer(), ServerSettings.serializer())
        }
        withContext(engineDispatcher) {
            entry.config = entry.config?.copy(settings = updated)
            publish()
        }
    }

    override suspend fun setReplyStyle(style: ReplyStyle, project: ProjectRef) {
        val entry = withContext(engineDispatcher) { machines[project.environmentId] } ?: throw SyncError.UnknownMachine
        val styles = withContext(engineDispatcher) { replyStyles(entry) }
            ?: throw SyncError.MachineOffline(entry.label)
        if (!styles.canChange) throw SyncError.SendBlocked(styles.readOnlyReason ?: "Change how agents reply on ${entry.label}.")
        val patch = ServerSettingsPatch(
            projectSettingsOverrideChanges = mapOf(
                project.projectId to ProjectSettingsOverrideChange(set = ProjectSettingsOverrides(responseStyle = style.rawValue)),
            ),
        )
        val updated = sessions.withRetry(project.environmentId) { socket ->
            socket.call(RpcMethod.ServerUpdateSettings, UpdateServerSettingsInput(patch), UpdateServerSettingsInput.serializer(), ServerSettings.serializer())
        }
        withContext(engineDispatcher) {
            entry.config = entry.config?.copy(settings = updated)
            publish()
        }
    }

    /**
     * Whether the token a route uses may change settings: `settings:write` and
     * `orchestration:operate`, as on iOS. A token that lists no permissions predates them and
     * may; a Connect route is the account's own machine.
     */
    private fun settingsWritable(entry: MachineEntry, route: com.specwithcode.transport.MachineRoute?): Boolean {
        route ?: return false
        if (route.issuer == ConnectAuthorizer.ISSUER) return true
        val permissions = runCatching { credentials.credential(route, entry.environmentId) }.getOrNull()?.permissions ?: return true
        return permissions.isEmpty() || (SETTINGS_WRITE in permissions && OPERATE in permissions)
    }

    /** One machine's reply styles, or null before its settings arrive or on a server without them. */
    internal fun replyStyles(entry: MachineEntry): MachineReplyStyles? {
        val settings = entry.settings ?: return null
        val default = ReplyStyle.fromRaw(settings.responseStyle) ?: return null
        val capable = entry.config?.environment?.capabilities?.projectSettingsOverrideChanges == true
        val reason = when {
            !capable -> "Update SpecWithCode on ${entry.label} to change this from the phone."
            !entry.online -> "${entry.label} is offline."
            !entry.settingsWritable -> "This phone's pairing with ${entry.label} can't change settings."
            else -> null
        }
        return MachineReplyStyles(
            machineDefault = default,
            projectOverrides = settings.projectSettingsOverrides.mapNotNull { (id, value) -> ReplyStyle.fromRaw(value.responseStyle)?.let { id to it } }.toMap(),
            canChange = reason == null,
            readOnlyReason = reason,
        )
    }

    // Machines

    /**
     * Adds a connection for a machine not yet held. A machine already held keeps its entry
     * (and its newer record): a second connection would leak its socket, scope and jobs.
     */
    internal fun addMachine(record: MachineRecord) {
        if (machines.containsKey(record.environmentId)) return
        val entry = MachineEntry(record)
        machines[record.environmentId] = entry
        entry.startWatching()
        entry.connection.setActive(isActive && record.enabled)
    }

    /** Config, then the shell: HTTP snapshot first, then `subscribeShell` from its sequence. Runs per socket. */
    private suspend fun followShell(entry: MachineEntry, socket: RpcSocket) {
        var failures = 0
        var first = true
        while (true) {
            // Without the server's completion marker the stream never says `synchronized`.
            val marker = entry.config?.shellResumeCompletionMarker == true
            entry.shell.beginSubscription(awaitsMarker = marker)
            // A new socket (a reconnect) takes a fresh snapshot, so nothing missed while away is lost.
            if (first) seedShell(entry)
            first = false
            try {
                val input = WireJson.encodeToJsonElement(
                    SubscribeShellInputSerializer,
                    SubscribeShellInput(afterSequence = entry.shell.resumeSequence, requestCompletionMarker = marker.takeIf { it }),
                )
                socket.stream(RpcMethod.SubscribeShell.tag, input).collect { values ->
                    val update = entry.shell.apply(values) ?: return@collect
                    failures = 0
                    entry.snapshot = update.snapshot
                    if (update.snapshot != null) entry.cachedSnapshot = null
                    if (update.isSynchronized) {
                        entry.answered = true
                        saveShellIfDue(entry)
                    }
                    publish()
                    sessions.shellChanged(entry.environmentId)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                syncLog.log(Level.INFO, "Shell stream ended on ${entry.label}: ${e.message}")
                // A revoked pairing leaves the socket open: check the token before resubscribing.
                verifyAfterFailure(entry, e)
            }
            // A closed socket brings a new one through the socket flow, which cancels this loop.
            if (entry.connection.socket.value !== socket) return
            failures += 1
            delay(configuration.retry.delayMillis(failures - 1, configuration.random()))
            if (entry.connection.socket.value !== socket) return
        }
    }

    /** Follows reply settings set on other clients for the lifetime of this socket. */
    private suspend fun followSettings(entry: MachineEntry, socket: RpcSocket) {
        var failures = 0
        while (entry.connection.socket.value === socket) {
            try {
                socket.stream(RpcMethod.SubscribeServerConfig.tag).collect { values ->
                    failures = 0
                    for (value in values) {
                        val item = runCatching {
                            WireJson.decodeFromJsonElement(ServerConfigStreamItemSerializer, value)
                        }.getOrNull()
                        when (item) {
                            is ServerConfigStreamItem.Snapshot -> {
                                if (item.config.environment.environmentId != entry.environmentId) continue
                                entry.config = item.config
                                entry.teamRules = item.config.teamRules
                                entry.settingsWritable = settingsWritable(entry, entry.connection.routeOf(socket))
                            }
                            is ServerConfigStreamItem.SettingsUpdated -> {
                                entry.config = entry.config?.copy(settings = item.settings)
                            }
                            is ServerConfigStreamItem.ProviderStatuses -> {
                                // Rules decide what the machine offers, so the list changes with them.
                                if (entry.teamRules != item.teamRules) entry.config = entry.config?.copy(providers = item.providers)
                                entry.teamRules = item.teamRules
                            }
                            else -> continue
                        }
                        rememberAide(entry)
                        publish()
                    }
                }
                return
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (isAuthFailure(e)) return
                syncLog.log(Level.INFO, "Settings stream ended on ${entry.label}: ${e.message}")
            }
            delay(configuration.retry.delayMillis(failures++, configuration.random()))
        }
    }

    private suspend fun seedShell(entry: MachineEntry) {
        try {
            withTimeoutOrNull(5_000) { entry.connection.status.first { it.state == MachineConnection.State.CONNECTED } } ?: return
            val (route, auth) = entry.connection.currentAuth()
            val snapshot = http.shellSnapshot(auth, route.httpBase)
            entry.shell.seed(snapshot)?.let { update ->
                entry.snapshot = update.snapshot
                entry.cachedSnapshot = null
                entry.answered = true
                publish()
                sessions.shellChanged(entry.environmentId)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The stream sends its own snapshot when there is no sequence to resume from.
            syncLog.log(Level.INFO, "Shell snapshot failed on ${entry.label}: ${e.message}")
        }
    }

    /** Loads the machine's config. False when the socket belongs to another environment. */
    private suspend fun loadConfig(entry: MachineEntry, socket: RpcSocket): Boolean {
        val config = try {
            socket.call(RpcMethod.ServerGetConfig, EmptyInput(), EmptyInput.serializer(), ServerConfig.serializer())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            syncLog.log(Level.INFO, "Config failed on ${entry.label}: ${e.message}")
            return true
        }
        // The socket must belong to the paired machine (PROTOCOL.md step 7): a reused hostname
        // could answer as another one after the descriptor probe.
        val actual = config.environment.environmentId
        if (actual != entry.environmentId) {
            syncLog.log(Level.WARNING, "Config on ${entry.label} named another environment; dropping the socket")
            entry.connection.reject(socket, TransportException.EnvironmentMismatch(entry.environmentId, actual))
            return false
        }
        entry.config = config
        entry.teamRules = config.teamRules
        entry.settingsWritable = settingsWritable(entry, entry.connection.routeOf(socket))
        rememberAide(entry)
        // Learn the machine's other addresses, bound to the issuer of the token in use.
        val route = entry.connection.routeOf(socket)
        // Under the machine's lock, so a Disconnect, pairing or Remove meanwhile is never undone by
        // the record read here; a machine removed meanwhile is left alone.
        machineLock(entry.environmentId).withLock {
            if (machines[entry.environmentId] !== entry) return@withLock
            if (route != null && route.issuer != ConnectAuthorizer.ISSUER && config.directEndpoints.isNotEmpty()) {
                runCatching {
                    registry.mergeLearnedRoutes(config.directEndpoints.map { it.httpBaseUrl }, route.issuer, entry.environmentId)
                }.getOrNull()?.let {
                    entry.record = it
                    entry.connection.update(it)
                }
            }
            if (config.environment.label.isNotEmpty() && config.environment.label != entry.record.label) {
                runCatching { registry.update(entry.environmentId) { it.copy(label = config.environment.label) } }.getOrNull()?.let { entry.record = it }
            }
        }
        publish()
        // Ask this machine for the rest of its fleet, off the socket's own work.
        scope.launch { linkFleet(entry, socket) }
        return true
    }

    /**
     * After a stream or call failed on a live socket: checks the session when the failure was
     * an authorization error, and on direct routes after any failure, so a revoke moves the
     * machine to "Pair again" instead of resubscribing forever. A Connect route is checked only
     * on authorization errors, because checking it means reconnecting.
     */
    internal suspend fun verifyAfterFailure(entry: MachineEntry, error: Throwable) {
        val route = entry.connection.status.value.route ?: return
        if (!isAuthFailure(error) && route.issuer == ConnectAuthorizer.ISSUER) return
        try {
            entry.connection.verifySession()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            syncLog.log(Level.INFO, "Session check failed on ${entry.label}: ${e.message}")
        }
    }

    // Publishing

    internal fun summary(entry: MachineEntry, nicknames: Map<String, String> = fleetNicknames): MachineSummary {
        val status = entry.status
        val overConnect = status.state == MachineConnection.State.CONNECTED && status.route?.issuer == ConnectAuthorizer.ISSUER
        val descriptor = status.descriptor ?: entry.config?.environment
        val signedOut = entry.viaConnect && connect?.isSignedIn() == false
        // Waiting for the owner to type the code: each retry or a Reconnect would otherwise
        // flash "Connecting" over the code.
        val waiting = entry.approvalCode != null && status.state != MachineConnection.State.CONNECTED
        return MachineSummary(
            id = entry.environmentId,
            label = entry.label,
            status = if (waiting) MachineStatus.Offline else when (status.state) {
                MachineConnection.State.OFFLINE -> MachineStatus.Offline
                MachineConnection.State.CONNECTING -> MachineStatus.Connecting
                MachineConnection.State.CONNECTED -> MachineStatus.Connected
                MachineConnection.State.RECONNECTING -> MachineStatus.Reconnecting
                MachineConnection.State.NEEDS_REPAIR -> MachineStatus.NeedsRepair
                MachineConnection.State.UNSUPPORTED -> MachineStatus.Unsupported
            },
            platform = descriptor?.platform?.let(::platformLabel),
            serverVersion = descriptor?.serverVersion,
            address = (status.route ?: entry.record.rankedRoutes.firstOrNull())?.address,
            tokenDaysLeft = when {
                entry.viaConnect -> null
                // The live Connect token is not a pairing; show the direct pairing's own expiry, if any.
                overConnect -> entry.connection.tokenDaysLeft()
                else -> status.tokenDaysLeft
            },
            isStale = entry.online && !entry.shell.isSynchronized,
            viaConnect = entry.viaConnect,
            connectedViaConnect = overConnect,
            needsSignIn = signedOut,
            hasDirectPairing = entry.record.routes.isNotEmpty(),
            isDisconnected = !entry.record.enabled,
            isRefusingSignIns = (status.lastError as? TransportException.Http)?.status == 429,
            teamRulesRefusal = (status.lastError as? TransportException.TeamRules)?.message,
            reapprovalNotice = (status.lastError as? TransportException.NeedsRepair)?.takeIf { it.reapprovalRequired }?.message,
            lastErrorMessage = connectionErrorText(status.lastError, status.state, entry.viaConnect),
            displayName = displayName(entry, nicknames),
            teamRules = entry.teamRules?.let(TeamRulesInfo::from),
            canOperate = canOperate(entry),
            deviceApprovalCode = entry.approvalCode,
            // A remembered code with a different last error: the machine did not answer.
            approvalReachable = entry.approvalCode == null || status.lastError == null ||
                status.lastError is TransportException.AwaitingApproval,
        )
    }

    /** Rebuilds [AppState] from every machine. */
    internal fun publish() {
        if (!::model.isInitialized) return
        val entries = machines.values.toList()
        val aideEnabled = entries.any { (it.settings?.aideEnabled ?: it.cachedAideEnabled) == true }
        val nicknames = fleetNicknames
        val output = ShellSummaries.build(
            entries.map {
                ShellSummaries.Machine(
                    environmentId = it.environmentId,
                    label = it.label,
                    online = it.online,
                    snapshot = it.snapshot ?: it.cachedSnapshot,
                    projectOrder = it.settings?.sidebarProjectOrder,
                    scratchWorkspaceRoot = it.config?.scratchWorkspaceRoot,
                    lastSeenAt = it.lastSeenAt,
                    providers = it.config?.providers ?: emptyList(),
                )
            },
            includeAide = aideEnabled,
            cache = summaryCache,
            names = fleetNames,
            nicknames = nicknames,
            home = fleetHome,
        )
        val enabled = entries.filter { it.record.enabled }
        val choices = entries.associate { it.environmentId to modelChoices(it.config) }.filterValues { it.isNotEmpty() }
        val summaries = entries.map { summary(it, nicknames) }
        linkedMachines = entries.associate { it.environmentId to linkedView(it, nicknames) }
        val loading = !started || enabled.any { !it.answered && it.snapshot == null && it.cachedSnapshot == null }
        model.update {
            it.copy(
                machines = summaries,
                aide = output.aide,
                aideEnabled = aideEnabled,
                projects = output.projects,
                threadsByProject = output.threadsByProject,
                recentThreads = output.recentThreads,
                isLoading = loading,
                allShellsLoaded = enabled.all { entry -> entry.snapshot != null || entry.cachedSnapshot != null },
                modelChoices = choices,
                replyStyles = entries.mapNotNull { entry -> replyStyles(entry)?.let { entry.environmentId to it } }.toMap(),
                thisPhoneName = clientLabel,
                thisPhoneShortId = thisPhoneShortId,
                devices = entries.mapNotNull { entry -> entry.devices?.let { entry.environmentId to it } }.toMap(),
            )
        }
    }

    internal fun newId(): String = UUID.randomUUID().toString()

    /** Stops everything. The engine cannot be started again. */
    fun shutdown() {
        machines.values.forEach { it.close() }
        machines.clear()
        scope.cancel()
    }

    companion object {
        private const val CONNECT_REFRESH_MILLIS = 5 * 60_000L

        /** A live thread list is saved on the phone at most this often. */
        internal const val SHELL_SAVE_INTERVAL_MILLIS = 60_000L

        /** A machine is asked for its fleet roster at most this often. */
        internal const val FLEET_LINK_INTERVAL_MILLIS = 10 * 60_000L

        internal fun firstPairedByHand(records: List<MachineRecord>): String? = firstPairedByHandOf(records)

        internal fun homeFromRoster(roster: com.specwithcode.transport.PhoneRoster, home: Set<String>): List<String> = homeFromRosterOf(roster, home)
        private const val SETTINGS_WRITE = "settings:write"
        private const val OPERATE = "orchestration:operate"
        private val FAILED_STATES = setOf(MachineConnection.State.NEEDS_REPAIR, MachineConnection.State.UNSUPPORTED)

        /** A failure that means the token or session is no longer accepted. */
        internal fun isAuthFailure(error: Throwable?): Boolean = when (error) {
            is ServerError -> error.kind is ServerError.Kind.Authorization ||
                (error.kind as? ServerError.Kind.Other)?.tag == "EnvironmentAuthInvalidError"
            is TransportException.NeedsRepair -> true
            is TransportException.Http -> error.status == 401
            is SyncError.Server -> isAuthFailure(error.error)
            else -> false
        }

        /** The relay refused because the Clerk session ended. */
        internal fun isSignedOut(error: Throwable?): Boolean =
            error is ConnectError.SignedOut || (error is TransportException.Connect && error.error is ConnectError.SignedOut)

        fun platformLabel(platform: EnvironmentPlatform): String {
            val os = when (platform.os) {
                "darwin" -> "macOS"
                "linux" -> "Linux"
                "windows" -> "Windows"
                else -> platform.os
            }
            return if (platform.arch.isEmpty() || platform.arch == "other") os else "$os · ${platform.arch}"
        }

        /** Ready providers' models, as the new thread screen offers them. */
        fun modelChoices(config: ServerConfig?): List<ModelChoice> = ModelChoice.available(config?.providers ?: emptyList())
    }
}

/**
 * Why an offline machine could not connect, or null. Errors the card already shows on its own
 * (team rules, re-pairing) and stale errors from a retry that is still running are left out.
 */
internal fun connectionErrorText(error: TransportException?, state: MachineConnection.State, viaConnect: Boolean): String? {
    if (error == null || state != MachineConnection.State.OFFLINE) return null
    return when (error) {
        is TransportException.TeamRules, is TransportException.NeedsRepair, is TransportException.AwaitingApproval -> null
        is TransportException.Unreachable ->
            if (viaConnect) "The computer could not be reached through SpecWithCode Connect. Check that it is awake and online." else error.message
        else -> error.message
    }
}
