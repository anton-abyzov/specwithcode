package com.specwithcode.sync

import com.specwithcode.wire.CoordinatorBinding
import com.specwithcode.wire.CoordinatorBindingState
import com.specwithcode.wire.LogicalProjectMember
import com.specwithcode.wire.ProjectLinkSyncStatus
import com.specwithcode.wire.ProjectStandbyRearmStatus
import com.specwithcode.wire.ProjectTakeoverResult
import com.specwithcode.wire.WireDates
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** A copy of a linked project as the coordinator decisions see it. */
interface CoordinatorCandidate {
    /** `environmentId:projectId`. */
    val candidateKey: String
    val candidateBinding: CoordinatorBinding?
}

/**
 * The decisions behind a project linked across machines, as the desktop app makes them
 * (`logicalCoordinators`, `takeoverAvailability`, `remoteOrchestratorOfflineLabel`,
 * `rearmStatusText`). Pure, so every rule is tested without a machine. Port of the iOS
 * `LinkedProjectResolver`.
 */
object LinkedProjectResolver {
    /** One machine's copy of a linked project, with what the phone knows of it. */
    data class Copy(
        val ref: ProjectRef,
        val machineLabel: String,
        /** Connected from this phone right now. */
        val machineOnline: Boolean,
        /** The phone has this machine's connection turned off. */
        val machineSwitchedOff: Boolean = false,
        /** The phone's connection connected, or failed, at least once since launch. */
        val machineSettled: Boolean = true,
        val lastSeenAt: Instant? = null,
        val logicalProjectId: String? = null,
        val listedMembers: List<LogicalProjectMember> = emptyList(),
        val coordinatorThreadId: String? = null,
        val binding: CoordinatorBinding? = null,
        /** The machine is new enough to take over and the phone may change its settings. */
        val canTakeOver: Boolean = true,
        /** The machine keeps a standby re-arm list (`coordinatorRearm`). */
        val canRearm: Boolean = false,
    ) : CoordinatorCandidate {
        override val candidateKey: String get() = "${ref.environmentId}:${ref.projectId}"
        override val candidateBinding: CoordinatorBinding? get() = binding

        /** The member entry this copy is listed under (`linkMemberOf`). */
        val member: LogicalProjectMember
            get() = listedMembers.firstOrNull { it.environmentId == ref.environmentId && it.projectId == ref.projectId }
                ?: LogicalProjectMember(ref.environmentId, ref.projectId, coordinatorThreadId ?: "project-coordinator:${ref.projectId}")
    }

    data class Coordinators<T>(
        /** Every copy that coordinates now: newest epoch first, then by machine. */
        val coordinators: List<T>,
        /** Copies mid-handoff that nothing has superseded yet. */
        val pending: List<T>,
        /** Active copies a newer coordinator took over from. */
        val superseded: List<T>,
        /** A coordinator and the successor that took over from it at the same epoch. */
        val contested: List<T>,
    )

    const val PENDING_PROBLEM = "Coordinator handoff is pending. Reconnect the source and destination to confirm the transfer."
    const val CONTESTED_PROBLEM = "Two coordinators claim the same epoch, one as the other's successor."
    const val UNAVAILABLE_PROBLEM = "The active coordinator is unavailable. Reconnect its machine; the project will not switch automatically."

    /**
     * The coordinators of a linked project, as the desktop's `logicalCoordinators`: several
     * active copies are not a conflict; only a copy whose own successor took over at a newer
     * epoch is superseded.
     */
    fun <T : CoordinatorCandidate> coordinators(copies: List<T>): Coordinators<T> {
        val byKey = LinkedHashMap<String, T>()
        for (copy in copies) byKey.putIfAbsent(copy.candidateKey, copy)
        fun epoch(copy: T): Int = copy.candidateBinding?.epoch ?: 0
        val superseded = mutableSetOf<String>()
        val contested = mutableSetOf<String>()
        for (copy in copies) {
            if (copy.candidateBinding?.state != CoordinatorBindingState.Active) continue
            val seen = mutableSetOf(copy.candidateKey)
            var predecessor = copy.candidateBinding?.predecessor
            while (predecessor != null) {
                val link = predecessor
                val key = "${link.environmentId}:${link.projectId}"
                if (!seen.add(key)) break
                val ancestor = byKey[key] ?: break
                if (epoch(ancestor) < epoch(copy)) {
                    superseded += key
                } else if (epoch(ancestor) == epoch(copy) && ancestor.candidateBinding?.state == CoordinatorBindingState.Active &&
                    copy.candidateBinding?.predecessor == link
                ) {
                    contested += key
                    contested += copy.candidateKey
                }
                predecessor = ancestor.candidateBinding?.predecessor
            }
        }
        val order = compareByDescending<T> { epoch(it) }.thenBy { it.candidateKey }
        fun live(copy: T) = copy.candidateKey !in superseded
        return Coordinators(
            coordinators = copies.filter { it.candidateBinding?.state == CoordinatorBindingState.Active && live(it) }.sortedWith(order),
            pending = copies.filter { it.candidateBinding?.state == CoordinatorBindingState.Transferring && live(it) }.sortedWith(order),
            superseded = copies.filter { it.candidateBinding?.state == CoordinatorBindingState.Active && !live(it) }.sortedWith(order),
            contested = copies.filter { it.candidateKey in contested }.sortedWith(order),
        )
    }

    /** The copy a linked project opens on: the active coordinator with the highest epoch, else a copy mid-handoff. */
    fun <T : CoordinatorCandidate> coordinator(copies: List<T>): T? {
        val found = coordinators(copies)
        return found.coordinators.firstOrNull() ?: found.pending.firstOrNull()
    }

    /** Why no single coordinator can be named, or null. */
    fun <T : CoordinatorCandidate> coordinatorProblem(copies: List<T>): String? {
        val found = coordinators(copies)
        val first = found.coordinators.firstOrNull()
        if (first != null) return if (found.contested.any { it.candidateKey == first.candidateKey }) CONTESTED_PROBLEM else null
        return if (found.pending.isEmpty()) UNAVAILABLE_PROBLEM else PENDING_PROBLEM
    }

    /** The highest coordinator epoch among the copies; a takeover goes above it. */
    fun highestEpoch(copies: List<Copy>): Int = copies.maxOfOrNull { it.binding?.epoch ?: 0 } ?: 0

    // Reach

    /** What the phone can tell about the coordinator's machine. */
    enum class Reach { Reachable, SwitchedOff, Checking, Unreachable }

    fun reach(copy: Copy): Reach = when {
        copy.machineOnline -> Reach.Reachable
        copy.machineSwitchedOff -> Reach.SwitchedOff
        copy.machineSettled -> Reach.Unreachable
        else -> Reach.Checking
    }

    /**
     * Which copy's settings open for a linked project opened as [opened]: that copy while its
     * machine is connected, else a connected copy, one that can take over first.
     */
    fun settingsCopy(opened: ProjectRef, copies: List<Copy>): ProjectRef {
        val current = copies.firstOrNull { it.ref == opened } ?: return opened
        if (current.machineOnline) return opened
        val reachable = copies.filter { it.machineOnline && it.ref != opened }
        return (reachable.firstOrNull { it.canTakeOver } ?: reachable.firstOrNull())?.ref ?: opened
    }

    fun switchedOffCoordinatorLabel(machine: String): String =
        "$machine is switched off on this phone. Turn it on to check its coordinator."

    // Takeover

    /** How long the coordinator's machine must be unreachable before a member may take over. */
    val TAKEOVER_WAIT: Duration = Duration.ofMinutes(10)

    data class TakeoverAvailability(val available: Boolean, val wait: Duration)

    fun takeoverAvailability(coordinatorConnected: Boolean, unreachableSince: Instant?, now: Instant): TakeoverAvailability {
        if (coordinatorConnected || unreachableSince == null) return TakeoverAvailability(false, TAKEOVER_WAIT)
        val left = Duration.between(now, unreachableSince.plus(TAKEOVER_WAIT)).let { if (it.isNegative) Duration.ZERO else it }
        return TakeoverAvailability(left.isZero, left)
    }

    /**
     * Since when the machine has been unreachable from this phone: when it was last seen
     * connected, else when the phone first found it gone. A connected machine clears it.
     */
    fun unreachableSince(environmentId: String, connected: Boolean, lastSeenAt: Instant?, firstSeenGone: MutableMap<String, Instant>, now: Instant): Instant? {
        if (connected) {
            firstSeenGone.remove(environmentId)
            return null
        }
        if (lastSeenAt != null) return lastSeenAt
        return firstSeenGone.getOrPut(environmentId) { now }
    }

    /** "M4 unreachable · last synced 2:05 PM", or "· last synced: Unknown". */
    fun unreachableLabel(machine: String, lastSyncedAt: Instant?, now: Instant, zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String {
        lastSyncedAt ?: return "$machine unreachable · last synced: Unknown"
        return "$machine unreachable · last synced ${seenTime(lastSyncedAt, now, zone, locale)}"
    }

    /**
     * When the coordinator's notes, goal and instructions last reached another copy: the newest
     * successful `replica` pass a reachable copy's server reports. Without any replica report,
     * when the phone last had the coordinator's machine connected.
     */
    fun lastSynced(coordinator: Copy, statuses: Map<ProjectRef, ProjectLinkSyncStatus>): Instant? {
        val replicas = statuses.filterKeys { it != coordinator.ref }.values.flatMap { it.pairs }.filter {
            it.kind == "replica" && it.peerEnvironmentId == coordinator.ref.environmentId && it.peerProjectId == coordinator.ref.projectId
        }
        if (replicas.isEmpty()) return coordinator.lastSeenAt
        return replicas.mapNotNull { pair -> pair.lastSuccessAt?.let(WireDates::parse) }.maxOrNull()
    }

    // Rows

    enum class Role { Coordinator, Workers, Pending }

    fun roleText(role: Role): String = when (role) {
        Role.Coordinator -> "Runs its own coordinator for this project."
        Role.Workers, Role.Pending -> "Needs an update before its coordinator can take messages. Update SpecWithCode there."
    }

    /** What "Continue the coordinator here" shows on one copy's row. */
    sealed interface TakeoverButton {
        data object Hidden : TakeoverButton
        data class Waiting(val minutes: Int) : TakeoverButton
        data object Ready : TakeoverButton
        data class Unavailable(val reason: String) : TakeoverButton
    }

    data class Row(val copy: Copy, val role: Role, val isStandby: Boolean, val note: String?, val takeover: TakeoverButton)

    /**
     * One row per machine, by name. Every machine runs its own coordinator, so no row offers to
     * continue, take over or stand by for another machine's; a machine on a version from before
     * that reads as needing an update.
     */
    @Suppress("UNUSED_PARAMETER")
    fun rows(copies: List<Copy>, now: Instant, unreachableSince: Instant?): List<Row> =
        copies.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.machineLabel }).map { copy ->
            val role = when (copy.binding?.state) {
                CoordinatorBindingState.Transferred -> Role.Workers
                CoordinatorBindingState.Transferring -> Role.Pending
                else -> Role.Coordinator
            }
            Row(copy, role, isStandby = false, note = null, takeover = TakeoverButton.Hidden)
        }

    /** The confirmation before a takeover, in the desktop's words. */
    fun takeoverConfirmation(coordinator: String): String =
        "$coordinator has been unreachable for at least 10 minutes. This machine becomes the coordinator, starting from the notes, goal and instructions last copied from $coordinator. When $coordinator is back it stops coordinating and lists any coordinator turns it ran meanwhile for you to review. Nothing is merged on its own; code stays in git on each machine."

    fun takeoverDoneText(machine: String, previous: String, replicaFrom: Instant?, now: Instant): String {
        val start = replicaFrom?.let { "It starts from $previous's notes, goal and instructions as copied ${seenTime(it, now)}." }
            ?: "No copy of $previous's notes reached it, so it starts from its own."
        return "$machine now coordinates this project. $start When $previous is back, it gives way and lists any coordinator turns it ran meanwhile."
    }

    // Standby and re-arm

    /** What the phone shows of automatic takeover. Arming it stays on the desktop. */
    data class Standby(
        val title: String,
        val standbyMachine: String?,
        val after: String?,
        val armNext: String?,
        val rearmStatus: String?,
        val tookOver: String?,
    )

    fun standby(coordinator: Copy, copies: List<Copy>, rearm: ProjectStandbyRearmStatus?, now: Instant): Standby {
        fun label(environmentId: String) = copies.firstOrNull { it.ref.environmentId == environmentId }?.machineLabel ?: "Another machine"
        val binding = coordinator.binding?.takeIf { it.state == CoordinatorBindingState.Active }
        val armed = binding?.standby
        val listed = rearm?.consent?.members?.map { it.environmentId } ?: emptyList()
        val order = listed.filter { it != armed?.member?.environmentId }
        var tookOver: String? = null
        val predecessor = binding?.predecessor
        val at = binding?.takenOverAt?.let(WireDates::parse)
        if (binding?.takenOverBy == "auto" && predecessor != null && at != null) {
            tookOver = "${coordinator.machineLabel} took over from ${label(predecessor.environmentId)} at ${seenTime(at, now)}. ${label(predecessor.environmentId)} went quiet."
        }
        return Standby(
            title = "If ${coordinator.machineLabel} goes quiet",
            standbyMachine = armed?.let { label(it.member.environmentId) },
            after = armed?.let { "${it.afterMinutes} minutes" },
            armNext = if (armed == null || order.isEmpty()) null else "If it takes over, arm next: " + order.joinToString(", ") { label(it) },
            rearmStatus = rearmStatusText(rearm?.run, ::label),
            tookOver = tookOver,
        )
    }

    fun rearmReasonText(reason: String, machine: String): String = when (reason) {
        "unreachable" -> "$machine did not answer."
        "needs_grant" -> "This machine needs access to $machine. Prepare machines again."
        "needs_update" -> "$machine needs an update."
        "not_member" -> "$machine still runs its own coordinator."
        "no_consent" -> "$machine is not on your current list. Save the list again."
        "team_rules" -> "Team rules stop machines working together."
        "lease_failed" -> "$machine did not answer its first check."
        "standby_missing" -> "$machine stopped standing by."
        "no_candidates" -> "No other machine on your list."
        else -> "$machine did not take the standby role."
    }

    fun rearmStatusText(run: ProjectStandbyRearmStatus.Run?, label: (String) -> String): String? {
        run ?: return null
        val machine = run.standby?.let { label(it.environmentId) } ?: run.detail?.ifEmpty { null } ?: "The next machine"
        return when (run.state) {
            "pending" -> {
                if (run.standby != null) {
                    "$machine is still named as the standby: ${rearmReasonText(run.reason ?: "lease_failed", machine)} Trying again later."
                } else {
                    val waitsForOwner = run.reason == "needs_grant" || run.reason == "no_consent"
                    "No standby armed yet: ${rearmReasonText(run.reason ?: "no_candidates", machine)} ${if (waitsForOwner) "Waiting for you." else "Trying again."}"
                }
            }
            "verifying" -> "Checking $machine."
            "armed" -> "Armed $machine automatically after taking over."
            else -> null
        }
    }

    // Switched-off machines

    /** Linked copies on machines the phone has switched off, once per machine. */
    fun switchedOffMachines(copies: List<Copy>): List<Copy> {
        val seen = mutableSetOf<String>()
        return copies.filter { it.machineSwitchedOff && seen.add(it.ref.environmentId) }
    }

    /** The prompt to turn them on shows once per linked project. */
    fun shouldPromptSwitchedOff(projectKey: String, copies: List<Copy>, asked: Set<String>): Boolean =
        projectKey !in asked && switchedOffMachines(copies).isNotEmpty()

    /** "Turn on M4 and Minis?" */
    fun switchedOffPromptTitle(machines: List<Copy>): String {
        val names = machines.map { it.machineLabel }
        val list = if (names.size <= 1) names.joinToString("") else names.dropLast(1).joinToString(", ") + " and " + names.last()
        return "Turn on $list?"
    }

    fun switchedOffPromptMessage(machines: List<Copy>, project: String): String =
        if (machines.size == 1) {
            "${machines[0].machineLabel} has $project and is switched off on this phone. Turn it on to see its threads and coordinator."
        } else {
            "${machines.size} machines with $project are switched off on this phone. Turn them on to see their threads and coordinators."
        }

    /** The linked project's identity, so every copy's row shares one answer. */
    fun projectKey(copies: List<Copy>, fallback: ProjectRef): String =
        copies.firstNotNullOfOrNull { it.logicalProjectId } ?: "${fallback.environmentId}:${fallback.projectId}"

    /** Whether project settings show the Machines card: the project has copies on more than one machine. */
    fun showsMachinesCard(copies: List<Copy>, summary: ProjectSummary?): Boolean {
        if (copies.size > 1) return true
        val machines = copies.map { it.ref.environmentId }.toMutableSet()
        copies.forEach { copy -> copy.listedMembers.forEach { machines += it.environmentId } }
        if (summary != null) {
            machines += summary.ref.environmentId
            summary.members.filter { it.isLinked }.forEach { machines += it.ref.environmentId }
        }
        return machines.size > 1
    }

    /** A clock time today, else the date and time. */
    fun seenTime(date: Instant, now: Instant, zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String {
        val day = date.atZone(zone).toLocalDate()
        val formatter = if (day == now.atZone(zone).toLocalDate()) {
            DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)
        } else {
            DateTimeFormatter.ofPattern("MMM d, " + timePattern(locale), locale)
        }
        return formatter.withLocale(locale).withZone(zone).format(date)
    }

    private fun timePattern(locale: Locale): String =
        if (DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).format(java.time.LocalTime.of(13, 0)).contains("13")) "HH:mm" else "h:mm a"
}

/**
 * What the phone reads and does for a project linked across machines. Engines implement it
 * beside [AppEngine]; screens ask `engine as? LinkedProjectEngine`. Every call reuses an RPC
 * the desktop app already makes.
 */
interface LinkedProjectEngine {
    /** Each linked copy in the project's row, from the machines' project lists (live or saved). Empty for one machine. */
    fun linkedCopies(project: ProjectRef, state: AppState): List<LinkedProjectResolver.Copy>

    /** `projectLink.syncStatus` on the copy's machine. */
    suspend fun linkSyncStatus(copy: ProjectRef): ProjectLinkSyncStatus

    /** `projectLink.takeover` on the copy's machine, above every known epoch, with the unreachable one as predecessor. */
    suspend fun takeOverCoordinator(copy: ProjectRef, knownEpoch: Int, predecessor: LogicalProjectMember): ProjectTakeoverResult

    /** `projectLink.acceptStandby` with no standby below [belowEpoch]. */
    suspend fun disarmStaleStandby(copy: ProjectRef, logicalProjectId: String, belowEpoch: Int)
}
