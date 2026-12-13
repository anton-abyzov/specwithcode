package com.specwithcode.android.ui.chat

import com.specwithcode.sync.TranscriptRow

/**
 * How much of a long transcript is laid out: the newest rows, with earlier ones one tap away
 * ("Show earlier messages"). Ported from the iPhone's `TranscriptWindow.swift`; a coordinator's
 * transcript runs to thousands of rows.
 */
object TranscriptWindow {
    const val STEP = 150

    data class Shown(val rows: List<TranscriptRow>, val hidden: Int)

    /** The rows shown with [limit], and how many earlier rows stay hidden. */
    fun shown(rows: List<TranscriptRow>, limit: Int): Shown {
        val hidden = (rows.size - limit).coerceAtLeast(0)
        return Shown(if (hidden == 0) rows else rows.subList(hidden, rows.size), hidden)
    }

    /** A limit that includes the row with [id], so scrolling to it can land. */
    fun limitRevealing(id: String, rows: List<TranscriptRow>, current: Int): Int {
        val index = rows.indexOfFirst { it.id == id }
        return if (index < 0) current else maxOf(current, rows.size - index)
    }
}
