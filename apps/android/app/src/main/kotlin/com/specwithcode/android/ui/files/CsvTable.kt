package com.specwithcode.android.ui.files

/**
 * A comma- or tab-separated file as rows of cells, ported from the iPhone's `CSVTable.swift`.
 * Quoted fields may hold separators, doubled quotes and line breaks (RFC 4180). The first row is
 * the header. At most [MAX_ROWS] rows are kept so a huge export cannot stall the phone;
 * [truncated] says when rows were left out.
 */
data class CsvTable(val header: List<String>, val rows: List<List<String>>, val truncated: Boolean) {
    /** True when every non-empty cell in the column reads as a number, so it aligns right. */
    fun isNumeric(column: Int): Boolean {
        val values = rows.mapNotNull { it.getOrNull(column) }.filter { it.isNotEmpty() }
        return values.isNotEmpty() && values.all { isNumber(it.replace(",", "").replace("%", "")) }
    }

    companion object {
        const val MAX_ROWS = 2_000

        /** At most this many columns are kept, so one ragged row cannot make every row huge. */
        const val MAX_COLUMNS = 200

        // What Swift's `Double(_:)` accepts: no padding, no `d`/`f` suffix, no hex.
        private val number = Regex("^[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?$|^[+-]?(?:inf|infinity|nan)$", RegexOption.IGNORE_CASE)

        internal fun isNumber(text: String): Boolean = number.matches(text)

        fun parse(text: String, separator: Char = ',', maxRows: Int = MAX_ROWS): CsvTable {
            val records = mutableListOf<List<String>>()
            var record = mutableListOf<String>()
            val field = StringBuilder()
            var quoted = false
            var truncated = false
            var stopped = false
            val source = if (text.startsWith("\uFEFF")) text.substring(1) else text

            fun endField() {
                // Cells past the column limit are dropped as they are read.
                if (record.size > MAX_COLUMNS) truncated = true else record.add(field.toString())
                field.setLength(0)
            }
            fun endRecord() {
                endField()
                // A blank line is not a row.
                if (!(record.size == 1 && record[0].isEmpty())) records.add(record)
                record = mutableListOf()
            }

            var i = 0
            while (i < source.length) {
                if (records.size > maxRows) {
                    truncated = true
                    stopped = true
                    break
                }
                val character = source[i]
                if (quoted) {
                    if (character == '"') {
                        if (i + 1 < source.length && source[i + 1] == '"') {
                            field.append('"')
                            i += 2
                            continue
                        }
                        quoted = false
                    } else {
                        field.append(character)
                    }
                    i += 1
                    continue
                }
                when {
                    character == '"' && field.isEmpty() -> quoted = true
                    character == separator -> endField()
                    character == '\r' -> {
                        endRecord()
                        if (i + 1 < source.length && source[i + 1] == '\n') i += 1
                    }
                    character == '\n' -> endRecord()
                    else -> field.append(character)
                }
                i += 1
            }
            if (!stopped && (field.isNotEmpty() || record.isNotEmpty())) endRecord()
            var kept: List<List<String>> = records
            if (kept.size > maxRows + 1) {
                kept = kept.take(maxRows + 1)
                truncated = true
            }
            val widest = kept.maxOfOrNull { it.size } ?: 0
            if (widest > MAX_COLUMNS) truncated = true
            val width = minOf(widest, MAX_COLUMNS)
            fun padded(row: List<String>) = row.take(width) + List(maxOf(0, width - row.size)) { "" }
            return CsvTable(padded(kept.firstOrNull() ?: emptyList()), kept.drop(1).map(::padded), truncated)
        }
    }
}
