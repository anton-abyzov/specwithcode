package com.specwithcode.sync

import com.specwithcode.wire.CoordinatorBinding
import com.specwithcode.wire.CoordinatorBindingState
import com.specwithcode.wire.LinkedServerSyncPair
import com.specwithcode.wire.LogicalProject
import com.specwithcode.wire.LogicalProjectMember
import com.specwithcode.wire.ProjectLinkSyncStatus
import com.specwithcode.wire.ProjectStandbyRearmStatus
import com.specwithcode.wire.ProjectWorkspaceSettings
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LinkedProjectResolverTest {
    private val m4 = ProjectRef("env-m4", "p")
    private val minis = ProjectRef("env-minis", "p")
    private fun member(ref: ProjectRef) = LogicalProjectMember(ref.environmentId, ref.projectId, "project-coordinator:${ref.projectId}")
    private fun copy(ref: ProjectRef, label: String, binding: CoordinatorBinding?, online: Boolean = true, off: Boolean = false, settled: Boolean = true, seen: Instant? = null) =
        LinkedProjectResolver.Copy(ref, label, online, off, settled, seen, "logical-1", listOf(member(m4), member(minis)), binding = binding)

    @Test fun theHighestActiveEpochCoordinatesAndItsPredecessorIsSuperseded() {
        val old = copy(m4, "M4", CoordinatorBinding(3, CoordinatorBindingState.Active))
        val new = copy(minis, "Minis", CoordinatorBinding(4, CoordinatorBindingState.Active, predecessor = member(m4)))
        val found = LinkedProjectResolver.coordinators(listOf(old, new))
        assertEquals(listOf(minis), found.coordinators.map { it.ref })
        assertEquals(listOf(m4), found.superseded.map { it.ref })
        assertEquals(minis, LinkedProjectResolver.coordinator(listOf(old, new))?.ref)
        assertNull(LinkedProjectResolver.coordinatorProblem(listOf(old, new)))
        assertEquals(4, LinkedProjectResolver.highestEpoch(listOf(old, new)))
    }

    @Test fun aSuccessorAtTheSameEpochIsContested() {
        val a = copy(m4, "M4", CoordinatorBinding(3, CoordinatorBindingState.Active))
        val b = copy(minis, "Minis", CoordinatorBinding(3, CoordinatorBindingState.Active, predecessor = member(m4)))
        assertEquals(LinkedProjectResolver.CONTESTED_PROBLEM, LinkedProjectResolver.coordinatorProblem(listOf(a, b)))
    }

    @Test fun withoutAnActiveCopyTheProblemIsPendingOrUnavailable() {
        val moving = copy(m4, "M4", CoordinatorBinding(3, CoordinatorBindingState.Transferring))
        assertEquals(LinkedProjectResolver.PENDING_PROBLEM, LinkedProjectResolver.coordinatorProblem(listOf(moving)))
        assertEquals(m4, LinkedProjectResolver.coordinator(listOf(moving))?.ref)
        assertEquals(LinkedProjectResolver.UNAVAILABLE_PROBLEM, LinkedProjectResolver.coordinatorProblem(listOf(copy(m4, "M4", null))))
    }

    @Test fun reachTellsCheckingFromUnreachableAndSwitchedOff() {
        assertEquals(LinkedProjectResolver.Reach.Reachable, LinkedProjectResolver.reach(copy(m4, "M4", null)))
        assertEquals(LinkedProjectResolver.Reach.SwitchedOff, LinkedProjectResolver.reach(copy(m4, "M4", null, online = false, off = true)))
        assertEquals(LinkedProjectResolver.Reach.Checking, LinkedProjectResolver.reach(copy(m4, "M4", null, online = false, settled = false)))
        assertEquals(LinkedProjectResolver.Reach.Unreachable, LinkedProjectResolver.reach(copy(m4, "M4", null, online = false)))
    }

    @Test fun settingsOpenOnAConnectedCopyWhenTheOpenedOneIsAway() {
        val away = copy(m4, "M4", null, online = false)
        val here = copy(minis, "Minis", null)
        assertEquals(minis, LinkedProjectResolver.settingsCopy(m4, listOf(away, here)))
        assertEquals(minis, LinkedProjectResolver.settingsCopy(minis, listOf(away, here)))
        assertEquals(m4, LinkedProjectResolver.settingsCopy(m4, listOf(away)))
    }

    @Test fun takeoverWaitsTenMinutesAfterTheCoordinatorWentAway() {
        val now = Instant.parse("2026-11-28T12:00:00Z")
        assertFalse(LinkedProjectResolver.takeoverAvailability(true, now.minusSeconds(3600), now).available)
        val early = LinkedProjectResolver.takeoverAvailability(false, now.minusSeconds(4 * 60), now)
        assertFalse(early.available)
        assertEquals(Duration.ofMinutes(6), early.wait)
        assertTrue(LinkedProjectResolver.takeoverAvailability(false, now.minusSeconds(11 * 60), now).available)
        val gone = mutableMapOf<String, Instant>()
        assertEquals(now, LinkedProjectResolver.unreachableSince("e", false, null, gone, now))
        assertEquals(now, LinkedProjectResolver.unreachableSince("e", false, null, gone, now.plusSeconds(60)))
        assertNull(LinkedProjectResolver.unreachableSince("e", true, null, gone, now))
        assertTrue(gone.isEmpty())
    }

    @Test fun lastSyncedPrefersAnotherCopysReplicaReport() {
        val coordinator = copy(m4, "M4", CoordinatorBinding(3, CoordinatorBindingState.Active), seen = Instant.parse("2026-11-28T09:00:00Z"))
        assertEquals(Instant.parse("2026-11-28T09:00:00Z"), LinkedProjectResolver.lastSynced(coordinator, emptyMap()))
        val statuses = mapOf(
            minis to ProjectLinkSyncStatus(
                listOf(
                    LinkedServerSyncPair("env-m4", "p", "replica", "2026-11-28T10:00:00.000Z"),
                    LinkedServerSyncPair("env-m4", "p", "memory", "2026-11-28T11:00:00.000Z"),
                ),
            ),
        )
        assertEquals(Instant.parse("2026-11-28T10:00:00Z"), LinkedProjectResolver.lastSynced(coordinator, statuses))
    }

    @Test fun theUnreachableLineNamesTheMachineAndTheTime() {
        val now = Instant.parse("2026-11-28T14:30:00Z")
        val line = LinkedProjectResolver.unreachableLabel("M4", Instant.parse("2026-11-28T14:05:00Z"), now, ZoneOffset.UTC, Locale.US)
        // The JDK puts a narrow no-break space before the day period.
        assertEquals("M4 unreachable · last synced 2:05 PM", line.replace('\u202F', ' '))
        assertEquals("M4 unreachable · last synced: Unknown", LinkedProjectResolver.unreachableLabel("M4", null, now))
        val yesterday = LinkedProjectResolver.seenTime(Instant.parse("2026-11-27T14:05:00Z"), now, ZoneOffset.UTC, Locale.US)
        assertEquals("Nov 27, 2:05 PM", yesterday.replace('\u202F', ' '))
    }

    @Test fun rowsAreByNameAndOfferNoTakeover() {
        val rows = LinkedProjectResolver.rows(
            listOf(copy(minis, "minis", CoordinatorBinding(3, CoordinatorBindingState.Transferred)), copy(m4, "M4", CoordinatorBinding(3, CoordinatorBindingState.Active))),
            Instant.now(), null,
        )
        assertEquals(listOf("M4", "minis"), rows.map { it.copy.machineLabel })
        assertEquals(listOf(LinkedProjectResolver.Role.Coordinator, LinkedProjectResolver.Role.Workers), rows.map { it.role })
        assertTrue(rows.all { it.takeover == LinkedProjectResolver.TakeoverButton.Hidden })
    }

    @Test fun switchedOffMachinesArePromptedOncePerProject() {
        val copies = listOf(copy(m4, "M4", null), copy(minis, "Minis", null, online = false, off = true))
        assertEquals(listOf(minis), LinkedProjectResolver.switchedOffMachines(copies).map { it.ref })
        val key = LinkedProjectResolver.projectKey(copies, m4)
        assertEquals("logical-1", key)
        assertTrue(LinkedProjectResolver.shouldPromptSwitchedOff(key, copies, emptySet()))
        assertFalse(LinkedProjectResolver.shouldPromptSwitchedOff(key, copies, setOf(key)))
        assertEquals("Turn on Minis?", LinkedProjectResolver.switchedOffPromptTitle(LinkedProjectResolver.switchedOffMachines(copies)))
        val three = listOf(copy(m4, "M4", null), copy(minis, "Minis", null), copy(ProjectRef("env-b", "p"), "Build", null))
        assertEquals("Turn on M4, Minis and Build?", LinkedProjectResolver.switchedOffPromptTitle(three))
        assertEquals(
            "Minis has SpecWeave and is switched off on this phone. Turn it on to see its threads and coordinator.",
            LinkedProjectResolver.switchedOffPromptMessage(listOf(copies[1]), "SpecWeave"),
        )
    }

    @Test fun rearmStatusExplainsWhyNoStandbyIsArmed() {
        val label = { id: String -> if (id == "env-minis") "Minis" else "M4" }
        assertEquals(
            "No standby armed yet: M4 did not answer. Trying again.",
            LinkedProjectResolver.rearmStatusText(ProjectStandbyRearmStatus.Run("pending", reason = "unreachable", detail = "M4"), label),
        )
        assertEquals(
            "No standby armed yet: This machine needs access to M4. Prepare machines again. Waiting for you.",
            LinkedProjectResolver.rearmStatusText(ProjectStandbyRearmStatus.Run("pending", reason = "needs_grant", detail = "M4"), label),
        )
        assertEquals(
            "Armed Minis automatically after taking over.",
            LinkedProjectResolver.rearmStatusText(ProjectStandbyRearmStatus.Run("armed", standby = member(minis)), label),
        )
        assertNull(LinkedProjectResolver.rearmStatusText(null, label))
    }

    @Test fun theFixtureShowsEachLinkedState() {
        val summary = FixtureSample.projects.first { it.members.size > 1 }
        val now = Instant.parse("2026-11-28T12:00:00Z")
        val machines = FixtureSample.machines.associateBy { it.id }
        val away = FixtureLinked.copies(summary, { machines[it]?.copy(status = MachineStatus.Connected) }, FixtureLinkedState.CoordinatorAway, now)
        val coordinator = LinkedProjectResolver.coordinator(away)!!
        assertEquals(LinkedProjectResolver.Reach.Unreachable, LinkedProjectResolver.reach(coordinator))
        val takeover = FixtureLinked.copies(summary, { machines[it]?.copy(status = MachineStatus.Connected) }, FixtureLinkedState.AutoTakeover, now)
        assertEquals(FixtureSample.BUILD_BOX, LinkedProjectResolver.coordinator(takeover)?.ref?.environmentId)
        val off = FixtureLinked.copies(summary, { machines[it]?.copy(status = MachineStatus.Connected) }, FixtureLinkedState.SwitchedOff, now)
        assertEquals(1, LinkedProjectResolver.switchedOffMachines(off).size)
    }

    @Test fun homeMachinesListOnlyTheirOwnAndLinkedMachinesProjects() {
        val linked = TestData.project("shared").copy(
            workspaceSettings = ProjectWorkspaceSettings(logicalProject = LogicalProject("l", "Shared", "shared", listOf(member(m4), member(minis)))),
        )
        fun machine(id: String, vararg projects: com.specwithcode.wire.ProjectShell) =
            ShellSummaries.Machine(id, id, true, TestData.shell(threads = emptyList(), projects = projects.toList()))
        val machines = listOf(
            machine("env-m4", linked),
            machine("env-minis", linked.copy(id = "shared")),
            machine("env-other", TestData.project("private")),
        )
        assertEquals(setOf("env-m4", "env-minis", "env-other"), ShellSummaries.listedMachines(machines, emptySet()))
        assertEquals(setOf("env-m4", "env-minis"), ShellSummaries.listedMachines(machines, setOf("env-m4")))
        val output = ShellSummaries.build(machines, home = setOf("env-m4"))
        assertTrue(output.projects.none { it.ref.environmentId == "env-other" })
    }
}
