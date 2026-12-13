package com.specwithcode.sync

import com.specwithcode.transport.ConnectAuthorizer
import com.specwithcode.transport.MachineAuth
import com.specwithcode.transport.MachinePairing
import com.specwithcode.transport.MachineRecord
import com.specwithcode.transport.PairingLink
import com.specwithcode.transport.PairingResult
import com.specwithcode.transport.PairingTarget
import com.specwithcode.transport.PhoneRoster
import com.specwithcode.transport.RpcSocket
import com.specwithcode.transport.call
import com.specwithcode.wire.LogicalProjectMember
import com.specwithcode.wire.ProjectLinkMethod
import com.specwithcode.wire.ProjectLinkSyncStatus
import com.specwithcode.wire.ProjectLinkSyncStatusInput
import com.specwithcode.wire.ProjectStandbyDisarmInput
import com.specwithcode.wire.ProjectStandbyDisarmInputSerializer
import com.specwithcode.wire.ProjectTakeoverInput
import com.specwithcode.wire.ProjectTakeoverResult
import com.specwithcode.wire.WireJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.net.URI
import java.time.Instant
import java.util.logging.Level
import kotlin.coroutines.cancellation.CancellationException

// The phone pairs once with one machine and reaches the rest of its fleet, so any one machine
// being off leaves the others usable. Thread lists are kept on the phone, so an unreachable
// machine's threads stay listed. Port of the iOS `LiveEngine+Fleet`. Everything here runs on
// the engine lane; file I/O goes to the IO dispatcher.

/** Saved thread lists, last-seen times, roster labels and home machines, read once at start. */
internal suspend fun LiveEngine.loadFleetCache() {
    val cache = fleetCache ?: return
    // The registry decides what is paired: a dismissal left by a removal whose undo (a pairing by
    // hand, or Connect finding the machine again) saved before the cache could, is stale. Dismissals
    // of machines the registry does not list stay, so they never come back through the fleet.
    val stale = withContext(Dispatchers.IO) { cache.dismissed() } intersect machines.keys
    for (id in stale) undismiss(id)
    val labels = withContext(Dispatchers.IO) { cache.labels() }
    val saved = withContext(Dispatchers.IO) { cache.savedHome() }
    fleetNames = labels
    if (saved != null) {
        fleetHome = saved.toMutableSet()
    } else {
        // An install from before home machines were kept: the first machine paired by hand is
        // the one the person started from.
        LiveEngine.firstPairedByHand(machines.values.map { it.record })?.let { first ->
            fleetHome = mutableSetOf(first)
            withContext(Dispatchers.IO) { cache.setHome(fleetHome.toSet()) }
        }
    }
    for (entry in machines.values.toList()) {
        val cached = withContext(Dispatchers.IO) { cache.cached(entry.environmentId) }
        if (entry.snapshot == null) entry.cachedSnapshot = cached.snapshot
        if (entry.lastSeenAt == null) entry.lastSeenAt = cached.lastSeenAt
        entry.cachedAideEnabled = cached.aideEnabled
    }
}

/** Saves the machine's Persi switch when it changes, for the next cold start. */
internal fun LiveEngine.rememberAide(entry: LiveEngine.MachineEntry) {
    val enabled = entry.settings?.aideEnabled ?: return
    if (entry.cachedAideEnabled == enabled) return
    entry.cachedAideEnabled = enabled
    val cache = fleetCache ?: return
    val id = entry.environmentId
    scope.launch(Dispatchers.IO) { cache.setAideEnabled(enabled, id) }
}

/** The machine was connected until now: remembers when, and its thread list. */
internal fun LiveEngine.markSeen(entry: LiveEngine.MachineEntry) {
    val now = Instant.now()
    entry.lastSeenAt = now
    entry.shellSavedAt = System.currentTimeMillis()
    val cache = fleetCache ?: return
    val id = entry.environmentId
    val snapshot = entry.snapshot
    scope.launch(Dispatchers.IO) {
        cache.setLastSeen(now, id)
        if (snapshot != null) cache.saveSnapshot(snapshot, id)
    }
}

/** Saves a live thread list at most once per [LiveEngine.SHELL_SAVE_INTERVAL_MILLIS]. */
internal fun LiveEngine.saveShellIfDue(entry: LiveEngine.MachineEntry) {
    val saved = entry.shellSavedAt
    if (saved != null && System.currentTimeMillis() - saved < LiveEngine.SHELL_SAVE_INTERVAL_MILLIS) return
    markSeen(entry)
}

/** Saves every connected machine's thread list, when the app leaves the foreground. */
internal fun LiveEngine.saveFleetCache() {
    for (entry in machines.values) if (entry.online && entry.snapshot != null) markSeen(entry)
}

/** Lists the machine's projects, as the desktop app lists its own machine's. */
internal suspend fun LiveEngine.markHome(environmentId: String) {
    // A machine being removed keeps its live entry until its cache cleanup ends; never list it again.
    if (environmentId in fleetHome || environmentId in fleetRemoved || machines[environmentId] == null) return
    fleetHome += environmentId
    fleetCache?.let { cache -> withContext(Dispatchers.IO) { cache.addHome(environmentId) } }
    publish()
}

/**
 * Forgets a removed machine's cached state. The removal itself is the registry's mark, so a
 * failed cache write here only leaves stale cache, never brings the machine back.
 */
internal suspend fun LiveEngine.dismissFromFleet(environmentId: String) {
    fleetRemoved += environmentId
    fleetHome -= environmentId
    fleetLinkedAt.remove(environmentId)
    val cache = fleetCache ?: return
    runCatching { withContext(Dispatchers.IO) { cache.dismiss(environmentId) } }
}

/** Clears a removal's cached state, after a pairing by hand saved (which cleared the registry's mark). */
internal suspend fun LiveEngine.undismiss(environmentId: String) {
    fleetRemoved -= environmentId
    fleetCache?.let { cache -> runCatching { withContext(Dispatchers.IO) { cache.undismiss(environmentId) } } }
}

/** A new machine paired by hand lists its projects. */
internal suspend fun LiveEngine.pairedByHand(environmentId: String, isNew: Boolean) {
    if (isNew) markHome(environmentId)
}

/**
 * Asks a connected machine which other machines share its fleet, and pairs with the ones this
 * phone cannot reach yet using codes that machine mints. A machine the person removed is never
 * paired again this way. Only direct pairings ask: a Connect token never leaves its tunnel.
 */
internal suspend fun LiveEngine.linkFleet(entry: LiveEngine.MachineEntry, socket: RpcSocket) {
    val cache = fleetCache ?: return
    if (fleetLinking || !entry.record.enabled) return
    val id = entry.environmentId
    val last = fleetLinkedAt[id]
    if (last != null && System.currentTimeMillis() - last < LiveEngine.FLEET_LINK_INTERVAL_MILLIS) return
    val route = entry.connection.routeOf(socket) ?: return
    if (route.issuer == ConnectAuthorizer.ISSUER || machines[id] !== entry) return
    val credential = runCatching { credentials.credential(route, id) }.getOrNull()?.takeIf { !it.isExpired() } ?: return
    fleetLinking = true
    fleetLinkedAt[id] = System.currentTimeMillis()
    try {
        val auth = MachineAuth.Bearer(credential.token)
        val roster = try {
            http.phoneRoster(auth, route.httpBase)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            syncLog.log(Level.INFO, "No fleet roster from ${entry.label}: ${e.message}")
            return
        }
        rememberRoster(roster)
        val dismissed = withContext(Dispatchers.IO) { cache.dismissed() } + fleetRemoved + registry.removedIds()
        val wanted = roster.machines.filter { needsLink(it, roster.hub.environmentId, dismissed) }.map { it.environmentId }
        if (wanted.isEmpty()) return
        // What each machine's pairing looked like when it was picked; any change refuses the commit.
        val generations = wanted.associateWith { pairingGeneration[it] ?: 0 }
        val minted = try {
            http.phoneRoster(auth, route.httpBase, mint = wanted)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            syncLog.log(Level.WARNING, "Fleet codes failed on ${entry.label}: ${e.message}")
            return
        }
        var linked = false
        for (machine in minted.machines) {
            if (machine.environmentId !in wanted) continue
            val pairing = machine.pairing
            if (pairing == null) {
                syncLog.log(Level.INFO, "${machine.label} not linked: ${machine.problem ?: "no code"}")
                continue
            }
            if (redeem(machine, pairing.code, generations.getValue(machine.environmentId))) linked = true
        }
        if (linked) {
            // Machines just linked are known now, so a Tailscale one becomes home at once.
            for (home in LiveEngine.homeFromRoster(roster, fleetHome)) markHome(home)
            publish()
        }
    } finally {
        fleetLinking = false
    }
}

/** A roster machine this phone should pair with: not the hub, reachable, not removed, and without a working pairing. */
internal fun LiveEngine.needsLink(machine: PhoneRoster.Machine, hub: String, dismissed: Set<String>): Boolean {
    val id = machine.environmentId
    if (id == hub || machine.problem != null || machine.routes.isEmpty() || id in dismissed) return false
    val entry = machines[id] ?: return true
    if (!entry.record.enabled) return false
    if (entry.status.state == com.specwithcode.transport.MachineConnection.State.NEEDS_REPAIR) return true
    return runCatching { credentials.bestCredential(entry.record) }.getOrNull() == null && entry.record.connectRoute == null
}

/** A roster pairing refused at commit: its machine was removed or paired by hand meanwhile. */
private class RosterLinkRefused(environmentId: String) : Exception("Removed while linking: $environmentId")

/**
 * Spends a code on the first route that answers as that machine; the descriptor is checked
 * first, so an unreachable route leaves the code usable.
 */
internal suspend fun LiveEngine.redeem(machine: PhoneRoster.Machine, code: String, generation: Int): Boolean {
    val pairing = MachinePairing(http, credentials, registry)
    for (route in machine.routes) {
        val (httpBase, wsBase) = runCatching { PairingLink.origin(route.httpBaseUrl) }.getOrNull() ?: continue
        val answers = runCatching { http.descriptor(httpBase, machine.environmentId) }.isSuccess
        if (!answers) continue
        if (machine.environmentId in fleetRemoved) return false
        return try {
            pairing.pair(PairingTarget(code, httpBase, wsBase), clientLabel, machine.environmentId, resumeConnection = false) { id, write ->
                // Checked again under the machine's lock, before anything is saved: a machine
                // removed while the code was being spent stays removed.
                machineLock(id).withLock {
                    val changed = (pairingGeneration[id] ?: 0) != generation
                    val dismissed = id in fleetRemoved || id in registry.removedIds()
                    if (changed || dismissed) throw RosterLinkRefused(id)
                    write().also { adopt(it, resumeConnection = false) }
                }
            }
            true
        } catch (e: RosterLinkRefused) {
            syncLog.log(Level.INFO, "${machine.label} was removed or paired again while linking; not saved")
            false
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            syncLog.log(Level.WARNING, "Linking ${machine.label} failed: ${e.message}")
            false
        }
    }
    syncLog.log(Level.INFO, "No route answered for ${machine.label}")
    return false
}

/** Takes a new or renewed pairing into the machine list. */
internal fun LiveEngine.adopt(result: PairingResult, resumeConnection: Boolean) {
    val existing = machines[result.record.environmentId]
    if (existing == null) {
        addMachine(result.record)
        return
    }
    val record = if (resumeConnection) result.record else result.record.copy(enabled = existing.record.enabled)
    existing.record = record
    existing.connection.update(record)
    existing.connection.reconnect()
    existing.connection.setActive(isActive && record.enabled)
}

private suspend fun LiveEngine.rememberRoster(roster: PhoneRoster) {
    for (home in LiveEngine.homeFromRoster(roster, fleetHome)) markHome(home)
    val names = mutableMapOf(roster.hub.environmentId to roster.hub.label)
    for (machine in roster.machines) names[machine.environmentId] = machine.label
    if (names.none { (id, label) -> fleetNames[id] != label }) return
    fleetNames = fleetNames + names
    fleetCache?.let { cache -> withContext(Dispatchers.IO) { cache.setLabels(names) } }
    publish()
}

/** Every machine's nickname, merged from all the machines' settings. */
internal val LiveEngine.fleetNicknames: Map<String, String>
    get() = MachineNickname.merge(machines.values.mapNotNull { it.settings?.machineNicknames })

/** The name the person knows a machine by. */
internal fun LiveEngine.displayName(entry: LiveEngine.MachineEntry, nicknames: Map<String, String> = fleetNicknames): String =
    MachineNickname.resolve(entry.environmentId, entry.label, nicknames)

/** The first saved machine with a route the person paired, not one learned or reached only through Connect. */
internal fun firstPairedByHandOf(records: List<MachineRecord>): String? =
    records.firstOrNull { record -> record.routes.any { !it.learned && it.issuer != ConnectAuthorizer.ISSUER } }?.environmentId

/**
 * Machines a roster makes home. Every machine answers a roster naming itself as hub, so the hub
 * counts only while the phone has no home yet or it already is one. A home hub's machines with
 * a Tailscale address count too: the desktop pairs those by itself and lists their projects.
 */
internal fun homeFromRosterOf(roster: PhoneRoster, home: Set<String>): List<String> {
    val hub = roster.hub.environmentId
    if (home.isNotEmpty() && hub !in home) return emptyList()
    val tailnet = roster.machines.filter { machine ->
        machine.problem == null && machine.routes.any { route ->
            runCatching { URI(route.httpBaseUrl).host?.lowercase()?.endsWith(".ts.net") == true }.getOrDefault(false)
        }
    }
    return listOf(hub) + tailnet.map { it.environmentId }
}

// Linked projects

/** One machine as linked-project screens need it: immutable, so screens read it off the engine lane. */
internal data class LinkedMachineView(
    val label: String,
    val online: Boolean,
    val switchedOff: Boolean,
    val settled: Boolean,
    val lastSeenAt: Instant?,
    val projects: List<com.specwithcode.wire.ProjectShell>,
    val canTakeOver: Boolean,
    val canRearm: Boolean,
)

/** Built on the engine lane by publish. */
internal fun LiveEngine.linkedView(entry: LiveEngine.MachineEntry, nicknames: Map<String, String>): LinkedMachineView {
    val capabilities = entry.config?.environment?.capabilities
    return LinkedMachineView(
        label = displayName(entry, nicknames),
        online = entry.online,
        switchedOff = !entry.record.enabled,
        // Unreachable only once this launch's attempt failed; until then "checking".
        settled = entry.online || entry.answered,
        lastSeenAt = entry.lastSeenAt,
        projects = (entry.snapshot ?: entry.cachedSnapshot)?.projects ?: emptyList(),
        canTakeOver = entry.settingsWritable && capabilities?.has("coordinatorTakeover") == true,
        canRearm = capabilities?.has("coordinatorRearm") == true,
    )
}

/** Reads only [LiveEngine.linkedMachines], so Compose may call it on any thread. */
internal fun LiveEngine.linkedCopiesOf(project: ProjectRef, state: AppState): List<LinkedProjectResolver.Copy> {
    val summary = state.project(project)
    val refs = summary?.let { listOf(it.ref) + it.members.map { member -> member.ref } } ?: listOf(project)
    val views = linkedMachines
    val seen = mutableSetOf<ProjectRef>()
    return refs.mapNotNull { ref ->
        if (!seen.add(ref)) return@mapNotNull null
        val view = views[ref.environmentId] ?: return@mapNotNull null
        val shell = view.projects.firstOrNull { it.id == ref.projectId } ?: return@mapNotNull null
        val settings = shell.workspaceSettings ?: return@mapNotNull null
        val logical = settings.logicalProject ?: return@mapNotNull null
        LinkedProjectResolver.Copy(
            ref = ref,
            machineLabel = view.label,
            machineOnline = view.online,
            machineSwitchedOff = view.switchedOff,
            machineSettled = view.settled,
            lastSeenAt = view.lastSeenAt,
            logicalProjectId = logical.id,
            listedMembers = logical.members,
            coordinatorThreadId = settings.coordinatorThreadId,
            binding = settings.coordinatorBinding,
            canTakeOver = view.canTakeOver,
            canRearm = view.canRearm,
        )
    }
}

internal suspend fun LiveEngine.syncStatusOf(copy: ProjectRef): ProjectLinkSyncStatus {
    val payload = WireJson.encodeToJsonElement(ProjectLinkSyncStatusInput.serializer(), ProjectLinkSyncStatusInput(copy.projectId))
    val result = sessions.withRetry(copy.environmentId) { socket -> socket.call(ProjectLinkMethod.SyncStatus.tag, payload) }
    return WireJson.decodeFromJsonElement(ProjectLinkSyncStatus.serializer(), result)
}

internal suspend fun LiveEngine.takeOverAt(copy: ProjectRef, knownEpoch: Int, predecessor: LogicalProjectMember): ProjectTakeoverResult {
    // One operation id for every retry, so a repeat is replayed, not run twice.
    val input = ProjectTakeoverInput(newId(), copy.projectId, knownEpoch, predecessor)
    val payload = WireJson.encodeToJsonElement(ProjectTakeoverInput.serializer(), input)
    val result = sessions.withRetry(copy.environmentId) { socket -> socket.call(ProjectLinkMethod.Takeover.tag, payload) }
    return WireJson.decodeFromJsonElement(ProjectTakeoverResult.serializer(), result)
}

internal suspend fun LiveEngine.disarmAt(copy: ProjectRef, logicalProjectId: String, belowEpoch: Int) {
    val payload = WireJson.encodeToJsonElement(ProjectStandbyDisarmInputSerializer, ProjectStandbyDisarmInput(copy.projectId, logicalProjectId, belowEpoch))
    runCatching { sessions.withRetry(copy.environmentId) { socket -> socket.call(ProjectLinkMethod.AcceptStandby.tag, payload) } }
}
