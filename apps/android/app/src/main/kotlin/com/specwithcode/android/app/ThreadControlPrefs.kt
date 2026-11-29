package com.specwithcode.android.app

import com.specwithcode.sync.HandoffJournal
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

    @Synchronized override fun set(thread: ThreadRef, note: String?) {
        val key = HandoffJournal.key(thread)
        val notes = store.handoffNotes.toMutableMap()
        if (note == null) notes.remove(key) else notes[key] = note
        store.saveHandoffNotes(notes)
    }

    @Synchronized override fun reserve(thread: ThreadRef, note: String): Boolean {
        val key = HandoffJournal.key(thread)
        val notes = store.handoffNotes
        if (key in notes) return false
        return store.saveHandoffNotes(notes + (key to note))
    }

    companion object {
        private val serializer = MapSerializer(String.serializer(), String.serializer())

        fun encode(notes: Map<String, String>): String = Json.encodeToString(serializer, notes)

        fun decode(raw: String?): Map<String, String> =
            raw?.let { runCatching { Json.decodeFromString(serializer, it) }.getOrNull() } ?: emptyMap()
    }
}
