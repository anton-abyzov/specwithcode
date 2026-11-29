package com.specwithcode.android.app

import com.specwithcode.sync.HandoffJournal
import com.specwithcode.sync.HandoffReservation
import com.specwithcode.sync.ModelPicker
import com.specwithcode.sync.ThreadRef
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json

/** The models picked on this phone, newest first, which the model picker lists as Recent. */
class RecentModels(private val store: SettingsStore) {
    private val mutableIds = MutableStateFlow(store.recentModelIds)
    val ids: StateFlow<List<String>> = mutableIds.asStateFlow()

    fun remember(id: String) {
        val next = ModelPicker.remembering(id, mutableIds.value)
        store.recentModelIds = next
        mutableIds.value = next
    }
}

/**
 * Handoffs sent and not confirmed, kept in the app's settings so a restart cannot turn an
 * uncertain move into a second request.
 */
class SettingsHandoffJournal(private val store: SettingsStore) : HandoffJournal {
    @Synchronized override fun get(thread: ThreadRef): String? = store.handoffNotes[HandoffJournal.key(thread)]

    // A failed write leaves the saved notes as they were, in memory and on disk, so a note that
    // could not be cleared stays and keeps the thread protected.
    @Synchronized override fun set(thread: ThreadRef, note: String?) {
        val key = HandoffJournal.key(thread)
        val notes = store.handoffNotes.toMutableMap()
        if (note == null) {
            notes.remove(key)
            notes.remove(continuationKey(key))
        } else {
            notes[key] = note
        }
        store.saveHandoffNotes(notes)
    }

    @Synchronized override fun reserve(thread: ThreadRef, note: String): HandoffReservation {
        val key = HandoffJournal.key(thread)
        val notes = store.handoffNotes
        if (key in notes) return HandoffReservation.AlreadyNoted
        return if (store.saveHandoffNotes(notes + (key to note))) HandoffReservation.Taken else HandoffReservation.NotSaved
    }

    @Synchronized override fun continuation(thread: ThreadRef): ThreadRef? =
        store.handoffNotes[continuationKey(HandoffJournal.key(thread))]?.split('\n')?.takeIf { it.size == 2 }?.let { ThreadRef(it[0], it[1]) }

    @Synchronized override fun noteContinuation(thread: ThreadRef, continuation: ThreadRef) {
        val key = HandoffJournal.key(thread)
        val notes = store.handoffNotes
        if (key !in notes) return
        store.saveHandoffNotes(notes + (continuationKey(key) to "${continuation.environmentId}\n${continuation.threadId}"))
    }

    companion object {
        private fun continuationKey(key: String) = "$key\ncontinuation"

        private val serializer = MapSerializer(String.serializer(), String.serializer())

        /**
         * Writes [encoded] with [write]. A failed SharedPreferences commit has already changed the
         * in-memory copy, so [before], what is still on disk, is written back.
         */
        fun saveOrRestore(before: String?, encoded: String, write: (String?) -> Boolean): Boolean {
            if (write(encoded)) return true
            write(before)
            return false
        }

        fun encode(notes: Map<String, String>): String = Json.encodeToString(serializer, notes)

        fun decode(raw: String?): Map<String, String> =
            raw?.let { runCatching { Json.decodeFromString(serializer, it) }.getOrNull() } ?: emptyMap()
    }
}
