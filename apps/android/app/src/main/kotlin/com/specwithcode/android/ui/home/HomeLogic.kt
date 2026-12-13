package com.specwithcode.android.ui.home

import com.specwithcode.sync.AppState
import com.specwithcode.sync.MachineNickname
import com.specwithcode.sync.ProjectKind
import com.specwithcode.sync.ProjectRef
import com.specwithcode.sync.ProjectSummary
import com.specwithcode.sync.ThreadActivity
import com.specwithcode.sync.ThreadSummary
import java.time.Duration
import java.time.Instant

/** A case-insensitive match on a thread's title, agent, preview or project. */
fun ThreadSummary.matches(needle: String): Boolean =
    title.contains(needle, ignoreCase = true) ||
        identity.label.contains(needle, ignoreCase = true) ||
        preview?.contains(needle, ignoreCase = true) == true ||
        projectTitle?.contains(needle, ignoreCase = true) == true

/**
 * Drawer search, as the iPhone's `SearchResults`: every project before anything is typed (Persi
 * and pinned first, then the most recently active), and typing narrows projects and threads.
 */
data class SearchResults(val projects: List<ProjectSummary>, val threads: List<ThreadSummary>) {
    val isEmpty: Boolean get() = projects.isEmpty() && threads.isEmpty()

    companion object {
        fun of(query: String, projects: List<ProjectSummary>, threads: List<ThreadSummary>, threadLimit: Int = 30): SearchResults {
            val needle = query.trim()
            val listed = recentFirst(projects.filter { !it.archived && !it.isAutomated }, threads)
            if (needle.isEmpty()) return SearchResults(listed, emptyList())
            return SearchResults(
                listed.filter { it.title.contains(needle, ignoreCase = true) },
                threads.filter { it.matches(needle) }.take(threadLimit),
            )
        }

        /** Searchable projects and threads in [state]: Persi, then projects; every thread once, most recent first across projects. */
        fun of(query: String, state: AppState): SearchResults =
            of(
                query,
                listOfNotNull(state.aide) + state.projects,
                state.threadsByProject.values.flatten().distinctBy { it.ref }.sortedByDescending { it.activityAt },
            )

        private fun recentFirst(projects: List<ProjectSummary>, threads: List<ThreadSummary>): List<ProjectSummary> {
            val latest = HashMap<ProjectRef, Instant>()
            for (thread in threads) {
                val ref = thread.projectRef ?: continue
                latest[ref] = maxOf(latest[ref] ?: Instant.MIN, thread.activityAt)
            }
            fun rank(p: ProjectSummary) = if (p.kind == ProjectKind.Personal) 0 else if (p.isPinned) 1 else 2
            // Only unpinned projects move by activity; a project linked across machines counts its newest copy.
            fun active(p: ProjectSummary) = if (rank(p) < 2) Instant.MIN else (listOf(p.ref) + p.members.map { it.ref }).mapNotNull { latest[it] }.maxOrNull() ?: Instant.MIN
            return projects.withIndex().sortedWith(
                compareBy<IndexedValue<ProjectSummary>> { rank(it.value) }.thenByDescending { active(it.value) }.thenBy { it.index },
            ).map { it.value }
        }
    }
}

/** A project's threads grouped by what they need, as the iPhone's `ThreadGroups`. */
data class ThreadGroups(
    /** Waiting for an answer, or failed. */
    val needsYou: List<ThreadSummary> = emptyList(),
    /** Running, or waiting on subagents, CI, a review or a merge. */
    val working: List<ThreadSummary> = emptyList(),
    val offline: List<ThreadSummary> = emptyList(),
    val idle: List<ThreadSummary> = emptyList(),
    val resolved: List<ThreadSummary> = emptyList(),
) {
    val isEmpty: Boolean get() = needsYou.isEmpty() && working.isEmpty() && offline.isEmpty() && idle.isEmpty() && resolved.isEmpty()

    companion object {
        fun of(threads: List<ThreadSummary>, query: String = ""): ThreadGroups {
            val needle = query.trim()
            val needsYou = mutableListOf<ThreadSummary>()
            val working = mutableListOf<ThreadSummary>()
            val offline = mutableListOf<ThreadSummary>()
            val idle = mutableListOf<ThreadSummary>()
            val resolved = mutableListOf<ThreadSummary>()
            val order = compareBy<ThreadSummary> { !it.isPinned }.thenByDescending { it.activityAt }
                .thenBy { it.ref.environmentId }.thenBy { it.ref.threadId }
            for (thread in threads.sortedWith(order)) {
                if (needle.isNotEmpty() && !thread.matches(needle)) continue
                when {
                    !thread.machineOnline -> (if (thread.isResolved) resolved else offline) += thread
                    thread.isUnknown -> (if (thread.isResolved) resolved else idle) += thread
                    thread.activity == ThreadActivity.NeedsYou -> needsYou += thread
                    thread.activity == ThreadActivity.Working -> working += thread
                    thread.waitsOnUser -> needsYou += thread
                    thread.isResolved -> resolved += thread
                    thread.waitReason != null -> working += thread
                    thread.activity == ThreadActivity.Failed -> needsYou += thread
                    else -> idle += thread
                }
            }
            return ThreadGroups(needsYou, working, offline, idle, resolved)
        }
    }
}

/** One machine a project's threads can be narrowed to. */
data class ProjectMachine(val id: String, val name: String, val online: Boolean)

/** The machine a thread runs on: where it lives unless it runs elsewhere. */
val ThreadSummary.runsOnMachine: String get() = placement.runsOn ?: placement.owner

/** "Anton's M4" and "m4" name the same machine. */
fun sameMachine(a: String, b: String): Boolean = MachineNickname.shortName(a).equals(MachineNickname.shortName(b), ignoreCase = true)

fun ThreadSummary.runsOn(machine: String): Boolean = sameMachine(runsOnMachine, machine)

/** The machines a project's threads can be narrowed to, by name: the project's own, then any other one a thread runs on. */
fun AppState.threadMachines(project: ProjectSummary, threads: List<ThreadSummary>): List<ProjectMachine> {
    val copies = if (project.members.isEmpty()) listOf(Triple(project.ref.environmentId, project.machineLabel, project.machineOnline))
    else project.members.map { Triple(it.ref.environmentId, it.machineLabel, it.machineOnline) }
    val list = mutableListOf<ProjectMachine>()
    for ((id, label, online) in copies.distinctBy { it.first }) {
        val known = machine(id)
        val name = known?.displayName ?: label
        if (list.none { sameMachine(it.id, name) }) list += ProjectMachine(name, name, known?.status?.isOnline ?: online)
    }
    for (thread in threads) {
        if (list.any { thread.runsOn(it.id) }) continue
        val name = thread.runsOnMachine
        val known = machines.firstOrNull { sameMachine(it.displayName, name) }
        list += ProjectMachine(name, known?.displayName ?: name, known?.status?.isOnline ?: (thread.placement.runsOn == null && thread.machineOnline))
    }
    return list
}

/** "28m" at a row's edge: how long it has worked, else how long since it last changed. Null while its machine is unreachable. */
fun ThreadSummary.age(now: Instant = Instant.now()): String? {
    if (isUnknown) return null
    val since = if (activity == ThreadActivity.Working && !isResolved) workStartedAt ?: updatedAt else updatedAt
    val seconds = Duration.between(since, now).seconds.coerceAtLeast(0)
    return when {
        seconds < 60 -> "now"
        seconds < 3600 -> "${seconds / 60}m"
        seconds < 86_400 -> "${seconds / 3600}h"
        seconds < 7 * 86_400 -> "${seconds / 86_400}d"
        else -> "${seconds / (7 * 86_400)}w"
    }
}

/** The line under a thread in the overview: where it runs when that tells threads apart, then its plan, failure or preview. */
fun ThreadSummary.overviewNote(showsMachine: Boolean): String? {
    val machine = if (showsMachine || placement.runsOn != null || isUnknown) placement.label else null
    val status = when {
        isUnknown -> null
        activity == ThreadActivity.Working && !isResolved -> planProgress?.let { "${it.completed}/${it.total} tasks" }
        activity == ThreadActivity.Failed && !isResolved -> "Failed" + (preview?.let { " · $it" } ?: "")
        else -> preview
    }
    return listOfNotNull(machine, status).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { null }
}
