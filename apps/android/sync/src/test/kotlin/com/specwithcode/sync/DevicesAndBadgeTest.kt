package com.specwithcode.sync

import com.specwithcode.wire.CoordinatorBinding
import com.specwithcode.wire.CoordinatorBindingState
import com.specwithcode.wire.DeviceHostSummary
import com.specwithcode.wire.DevicePlatform
import com.specwithcode.wire.DeviceServiceState
import com.specwithcode.wire.DeviceSession
import com.specwithcode.wire.DeviceSummary
import com.specwithcode.wire.LogicalProject
import com.specwithcode.wire.LogicalProjectMember
import com.specwithcode.wire.ProjectWorkspaceSettings
import com.specwithcode.wire.WireJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DevicesAndBadgeTest {
    @Test
    fun deviceStateGroupsSessionsByDeviceInOpenOrder() {
        val state = DeviceServiceState(
            hosts = listOf(DeviceHostSummary("local", "local", "M4")),
            devices = listOf(DeviceSummary("local", "emulator-5554", DevicePlatform.Android, "Pixel 9", "Android 16")),
            sessions = listOf(
                DeviceSession("thr_a", "local", "emulator-5554", DevicePlatform.Android),
                DeviceSession("thr_b", "local", "SIM-1", DevicePlatform.Ios),
                DeviceSession("thr_c", "local", "emulator-5554", DevicePlatform.Android),
                DeviceSession("thr_a", "local", "emulator-5554", DevicePlatform.Android),
            ),
            hubBasePath = "/hub",
        )
        val devices = MachineDevices.of("env-1", state)
        assertEquals(DeviceSupport.Available, devices.support)
        assertEquals("/hub", devices.hubPath)
        assertEquals(listOf("Pixel 9", "iOS Simulator"), devices.sessions.map { it.name })
        assertEquals(listOf("thr_a", "thr_c"), devices.sessions[0].threadIds)
        assertEquals("Android 16 · M4", devices.sessions[0].detail)
        assertEquals("M4", devices.sessions[1].detail)
        assertEquals("""["local","emulator-5554"]""", devices.sessions[0].id)
        assertEquals(listOf("SIM-1"), devices.sessions("thr_b").map { it.deviceId })
    }

    @Test
    fun disabledHostWithNoDevicesIsUnavailableAndBadHubPathFallsBack() {
        val devices = MachineDevices.of("env-1", DeviceServiceState(hostStatus = "disabled", hubBasePath = "relative"))
        assertEquals(MachineDevices.DISABLED_MESSAGE, devices.support.message)
        assertEquals("/api/device-hub", devices.hubPath)
    }

    @Test
    fun malformedListsDecodeAsEmpty() {
        val state = WireJson.decodeFromString(DeviceServiceState.serializer(), """{"hosts":"x","devices":[{"bad":1}],"sessions":[{"threadId":"t","hostId":"h","deviceId":"d","platform":"tvos"}],"hostStatus":3}""")
        val devices = MachineDevices.of("env-1", state)
        assertEquals(1, devices.sessions.size)
        assertEquals("iOS Simulator", devices.sessions[0].name)
    }

    @Test
    fun hubAccessUsesRouteOriginAndScheme() {
        val access = DeviceHubAccess.of("https://relay.example/m/abc/", "/api/device-hub", "tk", "local")!!
        assertEquals("https://relay.example/m/abc/api/device-hub", access.httpBase)
        assertEquals("wss://relay.example/m/abc/api/device-hub", access.wsBase)
        assertEquals(mapOf("wsTicket" to "tk", "hostId" to "local"), access.query)
        assertEquals("ws://10.0.2.2:3773/api/device-hub", DeviceHubAccess.of("http://10.0.2.2:3773", "/api/device-hub", "t", "h")!!.wsBase)
        assertNull(DeviceHubAccess.of("ftp://x", "/api/device-hub", "t", "h"))
        assertNull(DeviceHubAccess.of("http://x", "api/device-hub", "t", "h"))
        // The ticket never shows in logs.
        assertEquals(false, "tk" in access.toString())
    }

    private fun project(
        linked: List<String> = emptyList(),
        members: List<ProjectMember> = emptyList(),
        elsewhere: String? = null,
        kind: ProjectKind = ProjectKind.Code,
    ) = ProjectSummary(
        ref = ProjectRef("m4", "p"), title = "App", kind = kind, machineLabel = "M4", machineOnline = true,
        members = members, linkedMachineIds = linked, coordinatorElsewhereId = elsewhere,
    )

    private val names = mapOf("m4" to "M4", "mini" to "Mini", "air" to "Air")

    @Test
    fun badgeNamesSharedAndHandedOffProjects() {
        assertNull(SharedProjectBadge.of(project()) { names.getValue(it) })
        assertNull(SharedProjectBadge.of(project(linked = listOf("mini"), kind = ProjectKind.Personal)) { names.getValue(it) })
        val shared = SharedProjectBadge.of(project(linked = listOf("mini", "air"))) { names.getValue(it) }!!
        assertEquals(SharedProjectBadge.Role.Coordinator, shared.role)
        assertEquals("Shared from M4 with Mini, Air", shared.label)
        val handed = SharedProjectBadge.of(project(linked = listOf("mini"), elsewhere = "mini")) { names.getValue(it) }!!
        assertEquals(SharedProjectBadge.Role.Workers, handed.role)
        assertEquals("Handed off: coordinator on Mini, M4 runs workers", handed.label)
    }

    @Test
    fun unlinkedSameFolderCopyHasNoBadge() {
        val unlinked = ProjectMember(ProjectRef("mini", "p"), "Mini", machineOnline = true, isLinked = false)
        assertNull(SharedProjectBadge.of(project(members = listOf(unlinked))) { names.getValue(it) })
        val linked = unlinked.copy(isLinked = true)
        assertEquals("Shared from M4 with Mini", SharedProjectBadge.of(project(members = listOf(linked))) { names.getValue(it) }!!.label)
    }

    @Test
    fun appStateNamesUnknownMachinesByCopyLabelElseAnotherMachine() {
        val state = AppState(machines = listOf(MachineSummary("m4", "M4", MachineStatus.Connected)))
        val p = project(linked = listOf("mini", "gone"), members = listOf(ProjectMember(ProjectRef("mini", "p"), "Mini", machineOnline = false)))
        assertEquals("Shared from M4 with Mini, another machine", state.sharedProjectBadge(p)!!.label)
    }

    private fun copy(env: String, binding: CoordinatorBinding?, logical: LogicalProject? = null) = ShellSummaries.LinkedCopy(
        project = TestData.project("p").copy(workspaceSettings = ProjectWorkspaceSettings(logicalProject = logical, coordinatorBinding = binding)),
        summary = ProjectSummary(ProjectRef(env, "p"), "App", machineLabel = env, machineOnline = true),
        threads = emptyList(),
        lastSeenAt = null,
    )

    @Test
    fun coordinatorElsewhereFollowsLaterMovesAndStopsOnLoops() {
        fun moved(to: String) = CoordinatorBinding(1, CoordinatorBindingState.Transferred, successor = LogicalProjectMember(to, "p", "c"))
        val active = CoordinatorBinding(2, CoordinatorBindingState.Active)
        val a = copy("m4", moved("mini"))
        val b = copy("mini", moved("air"))
        val c = copy("air", active)
        assertEquals("air", ShellSummaries.coordinatorElsewhere(a, listOf(a, b, c)))
        assertNull(ShellSummaries.coordinatorElsewhere(c, listOf(a, b, c)))
        val loopA = copy("m4", moved("mini"))
        val loopB = copy("mini", moved("m4"))
        assertNull(ShellSummaries.coordinatorElsewhere(loopA, listOf(loopA, loopB)))
    }

    @Test
    fun mergeCarriesLinkedMachineIdsFromThePrimaryCopy() {
        val logical = LogicalProject("lp", "App", "c", listOf(LogicalProjectMember("m4", "p", "c"), LogicalProjectMember("mini", "p", "c"), LogicalProjectMember("air", "p", "c")))
        val primary = copy("m4", CoordinatorBinding(1, CoordinatorBindingState.Active), logical)
        val (summary, _) = ShellSummaries.merge(listOf(primary))
        assertEquals(listOf("mini", "air"), summary.linkedMachineIds)
        assertNull(summary.coordinatorElsewhereId)
    }
}
