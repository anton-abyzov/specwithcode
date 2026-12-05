package com.specwithcode.sync

import com.specwithcode.wire.ThreadSnapshot
import com.specwithcode.wire.WireJson
import com.specwithcode.wire.decodeFromUtf8Bytes
import kotlinx.serialization.Serializable
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.time.Instant
import java.util.logging.Level

/**
 * Persistent bounded-LRU cache of recent thread snapshots and their ETags, kept beside
 * [FleetCache]. Allows instant warm/relaunch thread display and conditional `If-None-Match`
 * (`304 Not Modified`) revalidation.
 *
 * Files live in [directory]: `index.json` (ordered newest-first) and `snapshots/<hash>.json`,
 * each written atomically via temp file + rename. Thread-safe; callers keep disk I/O off the
 * main thread.
 */
class ThreadSnapshotCache(
    val directory: File,
    val maxEntries: Int = DEFAULT_MAX_ENTRIES,
) {
    data class Entry(
        val snapshot: ThreadSnapshot,
        val etag: String?,
        val savedAt: Instant,
    )

    @Serializable
    private data class StoredEntry(
        val snapshot: ThreadSnapshot,
        val etag: String? = null,
        val savedAtMillis: Long,
        val environmentId: String = "",
        val threadId: String = "",
    )

    @Serializable
    private data class IndexRecord(
        val key: String,
        val environmentId: String,
        val fileName: String,
    )

    @Serializable
    private data class Index(
        val entries: List<IndexRecord> = emptyList(),
    )

    private val lock = Any()
    private val memory = HashMap<String, Entry>()
    private val memoryOrder = ArrayDeque<String>()
    private var diskIndex: MutableList<IndexRecord>? = null

    private val indexFile: File get() = File(directory, "index.json")
    private val snapshotsDir: File get() = File(directory, "snapshots")

    fun read(environmentId: String, threadId: String): Entry? = synchronized(lock) {
        val key = cacheKey(environmentId, threadId)
        memory[key]?.let { hit ->
            promoteMemoryLocked(key)
            promoteDiskLocked(key)
            return hit
        }
        val index = loadIndexLocked()
        val idx = index.indexOfFirst { it.key == key }
        if (idx < 0) return null
        val record = index[idx]
        val file = File(snapshotsDir, record.fileName)
        if (!file.exists()) {
            index.removeAt(idx)
            saveIndexLocked(index)
            return null
        }
        val stored = runCatching {
            WireJson.decodeFromUtf8Bytes(StoredEntry.serializer(), file.readBytes())
        }.getOrNull()
        if (stored == null) {
            file.delete()
            index.removeAt(idx)
            saveIndexLocked(index)
            return null
        }
        val entry = Entry(stored.snapshot, stored.etag, Instant.ofEpochMilli(stored.savedAtMillis))
        putMemoryLocked(key, entry)
        if (idx > 0) {
            index.removeAt(idx)
            index.add(0, record)
            saveIndexLocked(index)
        }
        entry
    }

    fun save(
        environmentId: String,
        threadId: String,
        snapshot: ThreadSnapshot,
        etag: String? = null,
        now: Instant = Instant.now(),
    ) = synchronized(lock) {
        val key = cacheKey(environmentId, threadId)
        val entry = Entry(snapshot, etag, now)
        putMemoryLocked(key, entry)

        val fileName = snapshotFileName(environmentId, key)
        val file = File(snapshotsDir, fileName)
        val stored = StoredEntry(snapshot, etag, now.toEpochMilli(), environmentId, threadId)
        try {
            writeAtomically(WireJson.encodeToString(StoredEntry.serializer(), stored).toByteArray(Charsets.UTF_8), file)
        } catch (e: IOException) {
            syncLog.log(Level.WARNING, "Could not cache thread snapshot $threadId: ${e.message}")
            return
        }

        val index = loadIndexLocked()
        val replaced = index.filter { it.key == key && it.fileName != fileName }
        for (old in replaced) File(snapshotsDir, old.fileName).delete()
        index.removeAll { it.key == key }
        index.add(0, IndexRecord(key, environmentId, fileName))
        while (index.size > maxEntries) {
            val evicted = index.removeAt(index.lastIndex)
            File(snapshotsDir, evicted.fileName).delete()
        }
        saveIndexLocked(index)
    }

    fun remove(environmentId: String, threadId: String) = synchronized(lock) {
        val key = cacheKey(environmentId, threadId)
        memory.remove(key)
        memoryOrder.remove(key)
        val index = loadIndexLocked()
        val idx = index.indexOfFirst { it.key == key }
        if (idx >= 0) {
            val removed = index.removeAt(idx)
            File(snapshotsDir, removed.fileName).delete()
            saveIndexLocked(index)
        }
        // Also remove any unindexed file at the deterministic path (prefixed or legacy hash).
        File(snapshotsDir, snapshotFileName(environmentId, key)).delete()
        File(snapshotsDir, "${sha256Hex(key)}.json").delete()
    }

    fun removeMachine(environmentId: String) = synchronized(lock) {
        val prefix = "$environmentId\u0000"
        val memKeys = memory.keys.filter { it.startsWith(prefix) }
        for (k in memKeys) {
            memory.remove(k)
            memoryOrder.remove(k)
        }
        val index = loadIndexLocked()
        var changed = false
        val iterator = index.iterator()
        while (iterator.hasNext()) {
            val record = iterator.next()
            if (record.environmentId == environmentId) {
                File(snapshotsDir, record.fileName).delete()
                iterator.remove()
                changed = true
            }
        }
        if (changed) saveIndexLocked(index)
        // Purge any orphaned files on disk belonging to this machine even if missing from index.json.
        val filePrefix = "${safeEnvPrefix(environmentId)}__"
        snapshotsDir.listFiles()?.forEach { file ->
            if (!file.isFile) return@forEach
            if (file.name.startsWith(filePrefix)) {
                file.delete()
            } else if (file.name.endsWith(".json")) {
                val decoded = runCatching { WireJson.decodeFromUtf8Bytes(StoredEntry.serializer(), file.readBytes()) }.getOrNull()
                if (decoded != null && decoded.environmentId == environmentId) {
                    file.delete()
                }
            }
        }
    }

    private fun putMemoryLocked(key: String, entry: Entry) {
        memory[key] = entry
        promoteMemoryLocked(key)
        while (memoryOrder.size > maxEntries) {
            val oldest = memoryOrder.removeLast()
            memory.remove(oldest)
        }
    }

    private fun promoteMemoryLocked(key: String) {
        memoryOrder.remove(key)
        memoryOrder.addFirst(key)
    }

    private fun promoteDiskLocked(key: String) {
        val index = loadIndexLocked()
        val idx = index.indexOfFirst { it.key == key }
        if (idx > 0) {
            val record = index.removeAt(idx)
            index.add(0, record)
            saveIndexLocked(index)
        }
    }

    private fun loadIndexLocked(): MutableList<IndexRecord> {
        diskIndex?.let { return it }
        val parsed = if (indexFile.exists()) {
            runCatching {
                WireJson.decodeFromUtf8Bytes(Index.serializer(), indexFile.readBytes()).entries.toMutableList()
            }.getOrNull()
        } else {
            null
        }
        if (parsed != null) {
            diskIndex = parsed
            return parsed
        }
        val rebuilt = reconcileOrphansLocked()
        diskIndex = rebuilt
        return rebuilt
    }

    /**
     * Reconstructs the index from snapshot files on disk when `index.json` is missing or corrupt,
     * deleting unreadable files and capping the retained set to [maxEntries] newest files.
     */
    private fun reconcileOrphansLocked(): MutableList<IndexRecord> {
        val files = snapshotsDir.listFiles()?.filter { it.isFile && it.name.endsWith(".json") }
            ?.sortedByDescending { it.lastModified() }
            ?: return mutableListOf()
        if (files.isEmpty()) return mutableListOf()
        val rebuilt = mutableListOf<IndexRecord>()
        val seenKeys = HashSet<String>()
        for (file in files) {
            val stored = runCatching {
                WireJson.decodeFromUtf8Bytes(StoredEntry.serializer(), file.readBytes())
            }.getOrNull()
            if (stored == null || stored.environmentId.isEmpty() || stored.threadId.isEmpty()) {
                file.delete()
                continue
            }
            val key = cacheKey(stored.environmentId, stored.threadId)
            if (!seenKeys.add(key) || rebuilt.size >= maxEntries) {
                file.delete()
                continue
            }
            rebuilt.add(IndexRecord(key, stored.environmentId, file.name))
        }
        saveIndexLocked(rebuilt)
        return rebuilt
    }

    private fun saveIndexLocked(index: List<IndexRecord>) {
        try {
            writeAtomically(
                WireJson.encodeToString(Index.serializer(), Index(index)).toByteArray(Charsets.UTF_8),
                indexFile,
            )
        } catch (e: IOException) {
            syncLog.log(Level.WARNING, "Could not save thread snapshot cache index: ${e.message}")
        }
    }

    private fun writeAtomically(bytes: ByteArray, file: File) {
        file.parentFile?.mkdirs()
        val temp = File(file.parentFile, ".${file.name}.tmp")
        temp.writeBytes(bytes)
        try {
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } catch (_: IOException) {
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }

    companion object {
        const val DEFAULT_MAX_ENTRIES = 24

        private fun cacheKey(environmentId: String, threadId: String): String = "$environmentId\u0000$threadId"

        private fun safeEnvPrefix(environmentId: String): String = buildString(environmentId.length) {
            for (ch in environmentId) {
                if (ch in 'a'..'z' || ch in 'A'..'Z' || ch in '0'..'9' || ch == '_') {
                    append(ch)
                } else {
                    append(String.format("%%%02X", ch.code and 0xff))
                }
            }
        }

        private fun snapshotFileName(environmentId: String, key: String): String =
            "${safeEnvPrefix(environmentId)}__${sha256Hex(key)}.json"

        private fun sha256Hex(input: String): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
            val chars = CharArray(digest.size * 2)
            val hex = "0123456789abcdef"
            for (i in digest.indices) {
                val b = digest[i].toInt() and 0xff
                chars[i * 2] = hex[b ushr 4]
                chars[i * 2 + 1] = hex[b and 0x0f]
            }
            return String(chars)
        }
    }
}
