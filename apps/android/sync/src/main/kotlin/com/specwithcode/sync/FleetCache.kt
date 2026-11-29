package com.specwithcode.sync

import com.specwithcode.wire.ShellSnapshot
import com.specwithcode.wire.WireJson
import kotlinx.serialization.Serializable
import java.io.File
import java.io.IOException
import java.net.URLEncoder
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant
import java.util.logging.Level

/**
 * What the phone keeps about its machines between launches, beside the machine registry: the
 * machines the user removed (so fleet linking never adds them back), when each machine was last
 * connected, and its last thread list, so an unreachable machine's threads stay listed as
 * unknown instead of disappearing. Port of the iOS `FleetCache`.
 *
 * Files live in [directory]: `fleet.json` and `shells/<environment id>.json`, each written to
 * a temporary file and moved into place. Thread-safe; calls do file I/O, so keep them off the
 * main thread.
 */
class FleetCache(val directory: File) {
    data class Cached(
        val snapshot: ShellSnapshot?,
        val lastSeenAt: Instant?,
        /** The machine's `aideEnabled` the last time its settings arrived. */
        val aideEnabled: Boolean?,
    )

    @Serializable
    internal data class State(
        val dismissed: Set<String> = emptySet(),
        /** Epoch milliseconds by environment id. */
        val lastSeen: Map<String, Long> = emptyMap(),
        /** Labels the main machine's roster reported, for machines never connected. */
        val labels: Map<String, String> = emptyMap(),
        /** Machines whose projects the phone lists; null until the phone first chose. */
        val home: Set<String>? = null,
        /** Each machine's last known `aideEnabled`. */
        val aide: Map<String, Boolean> = emptyMap(),
        /** Removed machines being paired again by hand right now; a pairing found at start for one of them was completed. */
        val repairing: Set<String> = emptySet(),
    )

    private val lock = Any()
    private var state: State? = null

    private val stateFile: File get() = File(directory, "fleet.json")

    private fun shellFile(environmentId: String): File =
        File(File(directory, "shells"), URLEncoder.encode(environmentId, Charsets.UTF_8.name()) + ".json")

    private fun load(): State {
        state?.let { return it }
        val loaded = runCatching { WireJson.decodeFromString(State.serializer(), stateFile.readText()) }.getOrNull() ?: State()
        state = loaded
        return loaded
    }

    private fun change(body: (State) -> State) {
        val current = load()
        val next = body(current)
        if (next == current) return
        state = next
        try {
            write(WireJson.encodeToString(State.serializer(), next), stateFile)
        } catch (e: IOException) {
            syncLog.log(Level.WARNING, "Could not save fleet.json: ${e.message}")
        }
    }

    // Dismissed machines

    fun dismissed(): Set<String> = synchronized(lock) { load().dismissed }

    /** Forgets everything about a machine the person removed, and keeps it from coming back. */
    fun dismiss(environmentId: String) = synchronized(lock) {
        shellFile(environmentId).delete()
        change {
            it.copy(
                dismissed = it.dismissed + environmentId,
                lastSeen = it.lastSeen - environmentId,
                labels = it.labels - environmentId,
                home = it.home?.minus(environmentId),
                aide = it.aide - environmentId,
            )
        }
    }

    /** Pairing a machine by hand undoes its removal. */
    fun undismiss(environmentId: String) = synchronized(lock) {
        change { it.copy(dismissed = it.dismissed - environmentId, repairing = it.repairing - environmentId) }
    }

    /** Marks a pairing by hand in progress, before its writes; cleared by [undismiss] or [endRepairing]. */
    fun beginRepairing(environmentId: String) = synchronized(lock) { change { it.copy(repairing = it.repairing + environmentId) } }

    fun endRepairing(environmentId: String) = synchronized(lock) { change { it.copy(repairing = it.repairing - environmentId) } }

    fun repairing(): Set<String> = synchronized(lock) { load().repairing }

    // Last seen and thread lists

    fun cached(environmentId: String): Cached = synchronized(lock) {
        val file = shellFile(environmentId)
        val snapshot = if (file.exists()) runCatching { WireJson.decodeFromString(ShellSnapshot.serializer(), file.readText()) }.getOrNull() else null
        val current = load()
        Cached(snapshot, current.lastSeen[environmentId]?.let(Instant::ofEpochMilli), current.aide[environmentId])
    }

    fun lastSeen(): Map<String, Instant> = synchronized(lock) { load().lastSeen.mapValues { Instant.ofEpochMilli(it.value) } }

    fun setLastSeen(date: Instant, environmentId: String) = synchronized(lock) {
        change { it.copy(lastSeen = it.lastSeen + (environmentId to date.toEpochMilli())) }
    }

    fun saveSnapshot(snapshot: ShellSnapshot, environmentId: String) = synchronized(lock) {
        // A machine removed meanwhile keeps nothing on the phone.
        if (environmentId in load().dismissed) return@synchronized
        try {
            write(WireJson.encodeToString(ShellSnapshot.serializer(), snapshot), shellFile(environmentId))
        } catch (e: IOException) {
            syncLog.log(Level.WARNING, "Could not cache the thread list of $environmentId: ${e.message}")
        }
    }

    fun setAideEnabled(enabled: Boolean, environmentId: String) = synchronized(lock) {
        change { it.copy(aide = it.aide + (environmentId to enabled)) }
    }

    fun labels(): Map<String, String> = synchronized(lock) { load().labels }

    fun setLabels(labels: Map<String, String>) = synchronized(lock) { change { it.copy(labels = it.labels + labels) } }

    // Home machines

    fun home(): Set<String> = synchronized(lock) { load().home ?: emptySet() }

    /** Null until the phone first chose its home machines. */
    fun savedHome(): Set<String>? = synchronized(lock) { load().home }

    fun setHome(home: Set<String>) = synchronized(lock) { change { it.copy(home = home) } }

    fun addHome(environmentId: String) = synchronized(lock) { change { it.copy(home = (it.home ?: emptySet()) + environmentId) } }

    private fun write(text: String, file: File) {
        val parent = file.parentFile
        if (!parent.exists() && !parent.mkdirs()) throw IOException("Could not create ${parent.name}")
        val temporary = File(parent, "${file.name}.tmp")
        temporary.writeText(text)
        Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }
}
