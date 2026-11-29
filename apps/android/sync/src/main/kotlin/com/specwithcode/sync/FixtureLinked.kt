package com.specwithcode.sync

import com.specwithcode.wire.CoordinatorBinding
import com.specwithcode.wire.CoordinatorBindingState
import com.specwithcode.wire.CoordinatorStandby
import com.specwithcode.wire.LinkedServerSyncPair
import com.specwithcode.wire.LogicalProjectMember
import com.specwithcode.wire.ProjectLinkSyncStatus
import com.specwithcode.wire.ProjectStandbyRearmStatus
import com.specwithcode.wire.RuntimeMode
import com.specwithcode.wire.TeamRulesSummary
import com.specwithcode.wire.WireDates
import java.time.Instant

/**
 * What the sample linked project shows, picked with the `linked` launch extra:
 * `coordinator-away` (its coordinator's machine unreachable for 25 minutes),
 * `auto-takeover` (another copy took over and has no standby yet) or `switched-off`
 * (another copy's machine is switched off on this phone). Nothing reaches a machine.
 */
enum class FixtureLinkedState(val rawValue: String) {
    Live("live"),
    CoordinatorAway("coordinator-away"),
    AutoTakeover("auto-takeover"),
    SwitchedOff("switched-off"),
    ;

    companion object {
        fun fromRaw(raw: String?): FixtureLinkedState = entries.firstOrNull { it.rawValue == raw } ?: Live
    }
}

/** Sample linked copies for previews, UI tests and screenshots, built from the fixture's own rows. Port of the iOS `FixtureLinkedProjects`. */
internal object FixtureLinked {
    /**
     * What each sample copy reports. The copy each machine first listed as coordinator holds
     * epoch 3; [state] decides who is away and who took over.
     */
    fun copies(summary: ProjectSummary, machine: (String) -> MachineSummary?, state: FixtureLinkedState, now: Instant): List<LinkedProjectResolver.Copy> {
        if (summary.members.size < 2) return emptyList()
        val logical = summary.members.map { LogicalProjectMember(it.ref.environmentId, it.ref.projectId, "project-coordinator:${it.ref.projectId}") }
        val coordinator = summary.members.firstOrNull { it.isCoordinator } ?: summary.members[0]
        val others = summary.members.filter { it.ref != coordinator.ref }.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.machineLabel })
        fun member(ref: ProjectRef) = logical.first { it.environmentId == ref.environmentId && it.projectId == ref.projectId }
        return summary.members.map { copy ->
            val found = machine(copy.ref.environmentId)
            var online = found?.status?.isOnline ?: copy.machineOnline
            var switchedOff = found?.isDisconnected ?: false
            var lastSeen = copy.lastSeenAt
            val isCoordinator = copy.ref == coordinator.ref
            val binding: CoordinatorBinding? = when (state) {
                FixtureLinkedState.AutoTakeover -> when {
                    copy.ref == others.firstOrNull()?.ref -> CoordinatorBinding(
                        4, CoordinatorBindingState.Active, predecessor = member(coordinator.ref),
                        takenOverAt = WireDates.format(now.minusSeconds(40 * 60)), takenOverBy = "auto",
                    )
                    isCoordinator -> {
                        online = false
                        lastSeen = now.minusSeconds(55 * 60)
                        CoordinatorBinding(3, CoordinatorBindingState.Active)
                    }
                    else -> CoordinatorBinding(3, CoordinatorBindingState.Transferred, successor = member(coordinator.ref))
                }
                else -> if (isCoordinator) {
                    if (state == FixtureLinkedState.CoordinatorAway) {
                        online = false
                        lastSeen = now.minusSeconds(25 * 60)
                    }
                    CoordinatorBinding(3, CoordinatorBindingState.Active, standby = others.firstOrNull()?.let { CoordinatorStandby(member(it.ref), 15) })
                } else {
                    if (state == FixtureLinkedState.SwitchedOff && copy.ref == others.firstOrNull()?.ref) {
                        online = false
                        switchedOff = true
                    }
                    // Every machine runs its own coordinator; only the listed one holds the epoch.
                    null
                }
            }
            LinkedProjectResolver.Copy(
                ref = copy.ref, machineLabel = copy.machineLabel, machineOnline = online, machineSwitchedOff = switchedOff,
                lastSeenAt = lastSeen, logicalProjectId = "fixture-${coordinator.ref.projectId}", listedMembers = logical,
                binding = binding, canTakeOver = true, canRearm = true,
            )
        }
    }

    fun syncStatus(copy: ProjectRef, state: FixtureLinkedState, now: Instant): ProjectLinkSyncStatus = when {
        state == FixtureLinkedState.AutoTakeover && copy.environmentId == FixtureSample.BUILD_BOX ->
            ProjectLinkSyncStatus(standbyRearm = ProjectStandbyRearmStatus(run = ProjectStandbyRearmStatus.Run("pending", reason = "unreachable", detail = "Office Mac", epoch = 4)))
        state == FixtureLinkedState.CoordinatorAway && copy.environmentId != FixtureSample.STUDIO -> {
            val synced = WireDates.format(now.minusSeconds(27 * 60))
            ProjectLinkSyncStatus(pairs = listOf(LinkedServerSyncPair(FixtureSample.STUDIO, FixtureSample.verified.projectId, "replica", synced, synced)))
        }
        else -> ProjectLinkSyncStatus()
    }

    /** Team rules for the `team-rules` scenario: limits on the build box, a broken file on the travel laptop. Port of `FixtureTeamRules`. */
    fun teamRules(machines: List<MachineSummary>): List<MachineSummary> = machines.map { machine ->
        when (machine.id) {
            FixtureSample.BUILD_BOX -> machine.copy(
                teamRules = TeamRulesInfo.from(
                    TeamRulesSummary(
                        owner = "Acme IT",
                        contact = "https://acme.example/ai-policy",
                        ceiling = RuntimeMode.AutoAcceptEdits,
                        providers = listOf("claudeAgent", "codex"),
                        ownsProviderLaunch = true,
                        reach = TeamRulesSummary.Reach(connect = false, machines = "same-rules"),
                        tools = TeamRulesSummary.Tools(chrome = false, computerUse = false),
                    ),
                ),
            )
            FixtureSample.TRAVEL -> machine.copy(
                teamRules = TeamRulesInfo.from(
                    TeamRulesSummary(
                        status = "hold",
                        owner = "Acme IT",
                        contact = "https://acme.example/ai-policy",
                        issues = listOf("agents.ceiling must be one of approval-required, auto-accept-edits, auto, full-access."),
                    ),
                ),
            )
            else -> machine
        }
    }
}
