package com.specwithcode.android.ui.linked

import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.specwithcode.android.ui.chat.readable
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.AppState
import com.specwithcode.sync.LinkedProjectEngine
import com.specwithcode.sync.LinkedProjectResolver
import com.specwithcode.wire.ProjectLinkSyncStatus
import com.specwithcode.sync.ProjectRef
import java.time.Instant

/**
 * The phone's view of one linked project: its copies and what each reachable copy reports about
 * keeping them in step. Decisions come from [LinkedProjectResolver]; this gathers the inputs.
 */
class LinkedProjectState(val project: ProjectRef, private val engine: AppEngine) {
    private val linked: LinkedProjectEngine? get() = engine as? LinkedProjectEngine

    /** `projectLink.syncStatus` from each reachable copy. */
    var statuses by mutableStateOf<Map<ProjectRef, ProjectLinkSyncStatus>>(emptyMap())
        private set

    /** Moves "last synced" along while the screen is open. */
    var now by mutableStateOf(Instant.now())
        private set

    var message by mutableStateOf<Pair<String, Boolean>?>(null)

    fun copies(state: AppState): List<LinkedProjectResolver.Copy> = linked?.linkedCopies(project, state) ?: emptyList()

    /** Since when the coordinator's machine has been unreachable; null while reachable, switched off or connecting. */
    fun unreachableSince(coordinator: LinkedProjectResolver.Copy): Instant? {
        val reach = LinkedProjectResolver.reach(coordinator)
        if (reach == LinkedProjectResolver.Reach.Checking || coordinator.machineSwitchedOff) return null
        return LinkedProjectResolver.unreachableSince(coordinator.ref.environmentId, coordinator.machineOnline, coordinator.lastSeenAt, firstSeenGone, now)
    }

    /** "M4 unreachable · last synced 2:05 PM" while the coordinator's machine is unreachable, or that it is switched off. */
    fun unreachableLine(copies: List<LinkedProjectResolver.Copy>, coveredMachine: String? = null): String? {
        val coordinator = LinkedProjectResolver.coordinator(copies) ?: return null
        return when (LinkedProjectResolver.reach(coordinator)) {
            LinkedProjectResolver.Reach.Reachable, LinkedProjectResolver.Reach.Checking -> null
            LinkedProjectResolver.Reach.SwitchedOff -> LinkedProjectResolver.switchedOffCoordinatorLabel(coordinator.machineLabel)
            LinkedProjectResolver.Reach.Unreachable ->
                if (coordinator.ref.environmentId == coveredMachine) null
                else LinkedProjectResolver.unreachableLabel(coordinator.machineLabel, LinkedProjectResolver.lastSynced(coordinator, statuses), now)
        }
    }

    fun rows(copies: List<LinkedProjectResolver.Copy>): List<LinkedProjectResolver.Row> {
        val since = LinkedProjectResolver.coordinator(copies)?.let { unreachableSince(it) }
        return LinkedProjectResolver.rows(copies, now, since)
    }

    /** Reads each reachable copy's sync status once. */
    suspend fun refresh(state: AppState) {
        now = Instant.now()
        val engine = linked ?: return
        val next = statuses.toMutableMap()
        for (copy in copies(state).filter { it.machineOnline }) {
            runCatching { engine.linkSyncStatus(copy.ref) }.getOrNull()?.let { next[copy.ref] = it }
        }
        statuses = next
    }

    companion object {
        /** How often an open screen reads the copies' sync status again. */
        const val REFRESH_MILLIS = 30_000L

        /** When the phone first found a machine gone that it never saw connected, for this app run. */
        private val firstSeenGone = mutableMapOf<String, Instant>()

        /** The copy whose settings a linked project's gear or banner opens: a connected copy when the opened one is unreachable. */
        fun settingsTarget(opened: ProjectRef, engine: AppEngine, state: AppState): ProjectRef {
            val linked = engine as? LinkedProjectEngine ?: return opened
            return LinkedProjectResolver.settingsCopy(opened, linked.linkedCopies(opened, state))
        }

        /** Turns each machine's connection back on, through the same switch as Machines. Returns what went wrong, or null. */
        suspend fun turnOn(machines: List<LinkedProjectResolver.Copy>, engine: AppEngine): String? {
            val failed = mutableListOf<String>()
            var reason: String? = null
            for (machine in machines) {
                try {
                    engine.setConnectionEnabled(true, machine.ref.environmentId)
                } catch (e: Exception) {
                    failed += machine.machineLabel
                    if (reason == null) reason = e.readable()
                }
            }
            if (failed.isEmpty()) return null
            return "Could not turn on ${failed.joinToString(", ")}." + (reason?.let { " $it" } ?: "")
        }
    }
}

/** Which linked projects already asked to turn on their switched-off machines. Asked once per project, remembered on this phone. */
class LinkedMachinesPromptMemory(private val prefs: SharedPreferences) {
    fun asked(): Set<String> = prefs.getStringSet(KEY, emptySet()) ?: emptySet()

    fun remember(projectKey: String) {
        val asked = asked()
        if (projectKey in asked) return
        prefs.edit().putStringSet(KEY, asked + projectKey).apply()
    }

    companion object {
        const val KEY = "swc.linkedMachinesPrompted"
    }
}
