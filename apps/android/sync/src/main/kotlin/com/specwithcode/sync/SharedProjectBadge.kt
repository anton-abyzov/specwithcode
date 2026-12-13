package com.specwithcode.sync

/**
 * How a project linked across machines reads in the drawer, as the desktop's
 * `sharedProjectBadge`: shared from the copy the row opens, or handed off when that copy's
 * coordinator runs on another machine. Port of the iPhone's `SharedProjectBadge`.
 */
data class SharedProjectBadge(val role: Role, val label: String) {
    enum class Role {
        /** The row's copy runs the coordinator. */
        Coordinator,

        /** Its coordinator is on another machine; this copy runs workers. */
        Workers,
    }

    companion object {
        /**
         * The badge for a project row, named by machine; null for a personal project or one linked
         * to no other machine. Reads the linked project's own member list and the row's linked
         * copies, never how many machines are paired, so it shows with one paired machine and not
         * for an unlinked same-folder copy.
         */
        fun of(project: ProjectSummary, nameOf: (String) -> String): SharedProjectBadge? {
            if (project.kind == ProjectKind.Personal) return null
            val here = project.ref.environmentId
            val others = (project.linkedMachineIds + project.members.filter { it.isLinked }.map { it.ref.environmentId })
                .filter { it != here }.distinct()
            if (others.isEmpty()) return null
            project.coordinatorElsewhereId?.let { coordinator ->
                return SharedProjectBadge(Role.Workers, "Handed off: coordinator on ${nameOf(coordinator)}, ${nameOf(here)} runs workers")
            }
            return SharedProjectBadge(Role.Coordinator, "Shared from ${nameOf(here)} with ${others.joinToString(", ") { nameOf(it) }}")
        }
    }
}

/**
 * A machine's name for a shared project's badge: its nickname here, else the name a copy of the
 * project carries, else "another machine".
 */
fun AppState.sharedProjectBadge(project: ProjectSummary): SharedProjectBadge? = SharedProjectBadge.of(project) { id ->
    machine(id)?.displayName
        ?: project.members.firstOrNull { it.ref.environmentId == id }?.machineLabel?.takeIf { it.isNotEmpty() }
        ?: project.machineLabel.takeIf { id == project.ref.environmentId && it.isNotEmpty() }
        ?: "another machine"
}
