package com.specwithcode.sync

import java.util.UUID

/**
 * What a `studio://thread/` link names, with the rules of the desktop chip and the iPhone's
 * `ThreadLinkResolver.swift`. It reads each machine's whole thread list: a coordinator's workers
 * are subagents, and the drawer's lists leave them out.
 */
object ThreadLinkResolver {
    data class Thread(val id: String, val title: String, val isDeleted: Boolean)

    data class Machine(
        val environmentId: String,
        /** Null until the machine has answered: nothing can say a thread is missing yet. */
        val threads: List<Thread>?,
    )

    sealed interface Resolution {
        data class Found(val ref: ThreadRef) : Resolution
        data object Deleted : Resolution
        data object UnpairedMachine : Resolution
        data object StillLoading : Resolution
        data object Missing : Resolution
    }

    /**
     * @param candidates IDs the link may name, most likely first.
     * @param environmentId The machine the link names; a named machine is never left for another.
     * @param titles A thread's title where the ID belongs; only a title one thread has counts.
     * @param origin The machine whose conversation holds the link.
     */
    fun resolve(
        candidates: List<String>,
        environmentId: String?,
        titles: List<String>,
        origin: String,
        machines: List<Machine>,
        openUnloadedOrigin: Boolean = true,
    ): Resolution {
        if (environmentId != null) {
            val machine = machines.firstOrNull { it.environmentId == environmentId }
                ?: return if (looksLikeEnvironmentId(environmentId)) {
                    Resolution.UnpairedMachine
                } else {
                    // A first segment that is not a machine ID is a title with a slash in it.
                    resolve(emptyList(), null, titles.filter { it !in candidates }, origin, machines, openUnloadedOrigin)
                }
            return exact(candidates, machine) ?: titled(titles, listOf(machine))
                ?: if (machine.threads == null) open(candidates, machine) else Resolution.Missing
        }
        val local = machines.firstOrNull { it.environmentId == origin }
        if (local != null) exact(candidates, local)?.let { return it }
        // A coordinator names workers it started on another machine with a bare link.
        var remoteTombstone = false
        for (machine in machines) {
            if (machine.environmentId == origin) continue
            when (val found = exact(candidates, machine)) {
                is Resolution.Found -> return found
                Resolution.Deleted -> remoteTombstone = true
                else -> Unit
            }
        }
        if (remoteTombstone) return Resolution.Deleted
        if (local != null) titled(titles, listOf(local))?.let { return it }
        titled(titles, machines)?.let { return it }
        if (openUnloadedOrigin && local != null && local.threads == null) return open(candidates, local)
        // Nothing can say the thread is missing until every machine has answered.
        return if (machines.any { it.threads == null }) Resolution.StillLoading else Resolution.Missing
    }

    private fun exact(candidates: List<String>, machine: Machine): Resolution? {
        val threads = machine.threads ?: return null
        for (candidate in candidates) {
            if (threads.any { it.id == candidate && !it.isDeleted }) return Resolution.Found(ThreadRef(machine.environmentId, candidate))
        }
        return if (threads.any { it.id in candidates }) Resolution.Deleted else null
    }

    private fun titled(titles: List<String>, machines: List<Machine>): Resolution? {
        for (title in titles) {
            val wanted = title.trim()
            if (wanted.isEmpty()) continue
            val matches = machines.flatMap { machine ->
                machine.threads.orEmpty().filter { !it.isDeleted && it.title.trim() == wanted }.map { ThreadRef(machine.environmentId, it.id) }
            }
            if (matches.size == 1) return Resolution.Found(matches[0])
        }
        return null
    }

    /** The chat itself shows the machine's connection state. */
    private fun open(candidates: List<String>, machine: Machine): Resolution =
        candidates.firstOrNull()?.let { Resolution.Found(ThreadRef(machine.environmentId, it)) } ?: Resolution.Missing

    /** [machines] with each machine's archived threads added. */
    fun merging(archived: List<Machine>, machines: List<Machine>): List<Machine> = machines.map { machine ->
        val extra = archived.firstOrNull { it.environmentId == machine.environmentId }?.threads
        if (extra.isNullOrEmpty()) machine else machine.copy(threads = machine.threads.orEmpty() + extra)
    }

    private fun looksLikeEnvironmentId(value: String): Boolean = runCatching { UUID.fromString(value) }.isSuccess && value.length == 36

    /** The sentence the chat shows when a link cannot open. */
    fun message(resolution: Resolution): String? = when (resolution) {
        is Resolution.Found -> null
        Resolution.Deleted -> "This thread was deleted."
        Resolution.UnpairedMachine -> "This thread belongs to a machine that is not paired with this phone."
        Resolution.StillLoading -> "This thread may be on a machine that has not loaded yet. Try again once that machine connects."
        Resolution.Missing ->
            "This thread is not available on this machine. It may have been deleted. Otherwise open its project and refresh the connection, or open the link on its original machine."
    }
}

/**
 * Opens a `studio://thread/` link from a conversation on [origin]: by ID on the machines' whole
 * thread lists first, then by title and the link's label. Returns the thread or throws a
 * [SyncError.SendBlocked] with the sentence to show.
 */
suspend fun AppModel.openThreadLink(
    threadId: String,
    environmentId: String?,
    threadIds: List<String> = emptyList(),
    title: String? = null,
    label: String? = null,
    origin: String,
): ThreadRef {
    val machines = engine.threadLinkMachines() ?: value.machines.map { machine ->
        val listed = (value.threadsByProject.values.flatten() + value.recentThreads).filter { it.ref.environmentId == machine.id }
        ThreadLinkResolver.Machine(machine.id, listed.distinctBy { it.ref }.map { ThreadLinkResolver.Thread(it.ref.threadId, it.title, isDeleted = false) })
    }
    val candidates = threadIds.ifEmpty { listOf(threadId) }
    // The live lists by ID first; only a link they say is missing asks each machine for its
    // archived threads, then titles count too.
    val live = ThreadLinkResolver.resolve(candidates, environmentId, emptyList(), origin, machines, openUnloadedOrigin = false)
    // Still loading elsewhere: the machines that have loaded may hold it archived, so they are
    // asked; one that has not loaded is never asked for its archive.
    if (live !is ThreadLinkResolver.Resolution.Missing && live !is ThreadLinkResolver.Resolution.StillLoading) {
        if (live is ThreadLinkResolver.Resolution.Found) return live.ref
        throw SyncError.SendBlocked(ThreadLinkResolver.message(live) ?: "This thread link is invalid.")
    }
    val archived = runCatching { engine.archivedThreadLinkMachines() }.getOrDefault(emptyList())
    val titles = listOfNotNull(title) + candidates + listOfNotNull(label)
    val resolution = ThreadLinkResolver.resolve(candidates, environmentId, titles, origin, ThreadLinkResolver.merging(archived, machines))
    if (resolution is ThreadLinkResolver.Resolution.Found) return resolution.ref
    throw SyncError.SendBlocked(ThreadLinkResolver.message(resolution) ?: "This thread link is invalid.")
}
