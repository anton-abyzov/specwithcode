package com.specwithcode.sync

import com.specwithcode.wire.MachineNicknameEntry
import com.specwithcode.wire.WireDates

/**
 * The short name a machine goes by on thread rows, the coordinator switcher and notices ("M4",
 * "Minis"). Mirrors the web's `resolveMachineNickname`: the user's nickname for the machine's
 * environment id when one is set, else its short name. Never shorten a resolved name again.
 */
object MachineNickname {
    /** Longest nickname the user can set, in UTF-16 units. */
    const val MAXIMUM_LENGTH = 16

    private val possessive = Regex("^[^\\s'’]+['’]s\\s+")
    private val whitespace = Regex("\\s+")

    /**
     * Every machine's nickname, from the settings of all the machines the phone knows. Mirrors
     * the shared `mergeMachineNicknames`: the newest stamp wins, and equal stamps keep the
     * greater name so every device agrees.
     */
    fun merge(maps: List<Map<String, MachineNicknameEntry>>): Map<String, String> {
        val merged = LinkedHashMap<String, MachineNicknameEntry>()
        for (map in maps) {
            for ((environmentId, entry) in map) merged[environmentId] = newer(merged[environmentId], entry)
        }
        return merged.mapValues { it.value.name }
    }

    internal fun newer(current: MachineNicknameEntry?, incoming: MachineNicknameEntry): MachineNicknameEntry {
        current ?: return incoming
        val difference = stamp(incoming) - stamp(current)
        if (difference != 0L) return if (difference > 0) incoming else current
        // Kotlin compares strings by UTF-16 code unit, as JavaScript does.
        return if (current.name < incoming.name) incoming else current
    }

    /** Milliseconds, as `Date.parse`; an unreadable stamp loses to any real one. */
    private fun stamp(entry: MachineNicknameEntry): Long = WireDates.parse(entry.updatedAt)?.toEpochMilli() ?: 0L

    /** The machine's nickname, else its label without the owner, else its id. */
    fun resolve(environmentId: String, label: String, nicknames: Map<String, String> = emptyMap()): String =
        known(environmentId, label, nicknames) ?: environmentId

    /** The nickname or the label without the owner; null when neither names it. */
    fun known(environmentId: String, label: String, nicknames: Map<String, String> = emptyMap()): String? {
        val nickname = normalize(nicknames[environmentId].orEmpty())
        if (nickname.isNotEmpty()) return nickname
        return shortName(label).ifEmpty { null }
    }

    /**
     * Mirrors the shared `normalizeMachineNickname`: trims, collapses inner whitespace and keeps
     * the first 16 UTF-16 units, never splitting a character.
     */
    fun normalize(name: String): String {
        val collapsed = name.trim().replace(whitespace, " ")
        val kept = StringBuilder()
        var index = 0
        while (index < collapsed.length) {
            val codePoint = collapsed.codePointAt(index)
            val units = Character.charCount(codePoint)
            if (kept.length + units > MAXIMUM_LENGTH) break
            kept.appendCodePoint(codePoint)
            index += units
        }
        return kept.toString().trim()
    }

    /**
     * Drops a possessive owner prefix: "Sam's MacBook M4MAX" reads "MacBook M4MAX". Every
     * machine is the user's own, so the owner adds nothing.
     */
    fun shortName(label: String): String {
        val trimmed = label.trim()
        val match = possessive.find(trimmed) ?: return trimmed
        val rest = trimmed.substring(match.range.last + 1)
        return rest.ifEmpty { trimmed }
    }
}
