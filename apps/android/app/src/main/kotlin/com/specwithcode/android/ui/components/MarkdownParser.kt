package com.specwithcode.android.ui.components

import com.specwithcode.android.ui.components.markdown.MarkdownChart
import com.specwithcode.android.ui.components.markdown.MarkdownImageSource
import com.specwithcode.android.ui.components.markdown.MarkdownMedia

/**
 * The block-level Markdown reader for replies, ported from the iPhone's `MarkdownParser.swift`:
 * headings (ATX and setext), paragraphs, pictures lifted out of paragraphs, nested lists with task
 * markers, nested quotes, fenced code, tables, rules and closed ```` ```mermaid ```` fences as
 * diagrams. Inline syntax inside each block is read by [inline]. Pure Kotlin, so it is unit tested
 * on the JVM. An unclosed fence (a reply still streaming) runs to the end as code.
 */
object MarkdownParser {
    sealed interface Block {
        data class Heading(val level: Int, val text: String) : Block
        data class Paragraph(val text: String) : Block

        /** A picture a paragraph embeds, lifted out to stand on its own. */
        data class Image(val alt: String, val source: MarkdownImageSource) : Block
        data class ListBlock(val items: List<ListItem>) : Block
        data class Quote(val blocks: List<Block>) : Block
        data class Code(val language: String?, val code: String) : Block
        data class Table(val header: List<String>, val rows: List<List<String>>) : Block

        /** A closed ```` ```mermaid ```` fence. One still streaming stays [Code]. */
        data class Diagram(val source: String) : Block
        data class Chart(val chart: MarkdownChart) : Block
        data object Rule : Block
    }

    data class ListItem(
        /** Inline Markdown. Continuation lines are joined with newlines. */
        val text: String,
        /** Nesting depth, 0 for top-level items. */
        val level: Int,
        val marker: Marker,
    ) {
        sealed interface Marker {
            data object Bullet : Marker
            data class Number(val value: Int) : Marker
            data class Task(val done: Boolean) : Marker
        }
    }

    data class Span(
        val text: String,
        val bold: Boolean = false,
        val italic: Boolean = false,
        val code: Boolean = false,
        val url: String? = null,
    )

    /** How many quotes deep the parser goes; deeper quotes stay text, so a line of ">" cannot exhaust the stack. */
    const val MAX_QUOTE_DEPTH = 8

    private const val CACHE_LIMIT = 400
    private val cache = object : LinkedHashMap<String, List<Block>>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<Block>>?) = size > CACHE_LIMIT
    }

    /** [parse], remembered per source text, so a long transcript does not re-parse every reply on each pass. */
    fun cachedParse(markdown: String): List<Block> = synchronized(cache) {
        cache[markdown] ?: parse(markdown).also { cache[markdown] = it }
    }

    fun parse(markdown: String): List<Block> {
        val text = if (markdown.contains('\r')) markdown.replace("\r\n", "\n").replace('\r', '\n') else markdown
        return Parser(text.split('\n'), depth = 0).parseBlocks()
    }

    private class Parser(val lines: List<String>, val depth: Int) {
        var i = 0

        fun parseBlocks(): List<Block> {
            val blocks = mutableListOf<Block>()
            val paragraph = mutableListOf<String>()
            fun flush() {
                if (paragraph.isEmpty()) return
                for (piece in MarkdownMedia.pieces(paragraph.joinToString("\n"))) {
                    blocks += when (piece) {
                        is MarkdownMedia.Piece.Text -> Block.Paragraph(piece.text)
                        is MarkdownMedia.Piece.Image -> Block.Image(piece.alt, piece.source)
                    }
                }
                paragraph.clear()
            }
            while (i < lines.size) {
                val line = lines[i]
                val trimmed = line.trim(' ', '\t')
                if (trimmed.isEmpty()) {
                    flush()
                    i++
                    continue
                }
                // Setext headings underline a paragraph line.
                if (paragraph.isNotEmpty() && leadingSpaces(line) < 4 && isSetextUnderline(trimmed)) {
                    blocks += Block.Heading(if (trimmed.startsWith("=")) 1 else 2, paragraph.joinToString(" "))
                    paragraph.clear()
                    i++
                    continue
                }
                val fence = fenceOpening(line)
                if (fence != null) {
                    flush()
                    blocks += parseFence(fence)
                    continue
                }
                val heading = atxHeading(trimmed, leadingSpaces(line))
                if (heading != null) {
                    flush()
                    blocks += heading
                    i++
                    continue
                }
                if (isRule(trimmed, leadingSpaces(line))) {
                    flush()
                    blocks += Block.Rule
                    i++
                    continue
                }
                if (trimmed.startsWith(">")) {
                    flush()
                    blocks += parseQuote()
                    continue
                }
                if (listItem(line) != null) {
                    flush()
                    blocks += parseList()
                    continue
                }
                val table = parseTable()
                if (table != null) {
                    flush()
                    blocks += table
                    continue
                }
                paragraph += trimmed
                i++
            }
            flush()
            return blocks
        }

        // Fenced code

        class Fence(val char: Char, val length: Int, val indent: Int, val language: String?)

        fun fenceOpening(line: String): Fence? {
            // Fences may be indented when they sit inside a list item.
            val indent = leadingSpaces(line)
            if (indent >= 12) return null
            val rest = line.trimStart(' ', '\t')
            val first = rest.firstOrNull() ?: return null
            if (first != '`' && first != '~') return null
            val run = rest.takeWhile { it == first }.length
            if (run < 3) return null
            val info = rest.drop(run).trim(' ', '\t')
            if (first == '`' && info.contains('`')) return null
            val language = info.split(' ').firstOrNull()?.takeIf { it.isNotEmpty() }
            return Fence(first, run, indent, language)
        }

        fun parseFence(fence: Fence): Block {
            i++
            val body = mutableListOf<String>()
            var closed = false
            while (i < lines.size) {
                val line = lines[i]
                val rest = line.trimStart(' ', '\t')
                val run = rest.takeWhile { it == fence.char }.length
                if (run >= fence.length && rest.drop(run).all { it == ' ' || it == '\t' }) {
                    i++
                    closed = true
                    break
                }
                body += removeIndent(line, fence.indent)
                i++
            }
            val text = body.joinToString("\n")
            if (closed && fence.language.equals("chart", ignoreCase = true)) {
                MarkdownChart.parse(text)?.let { return Block.Chart(it) }
            }
            if (closed && fence.language?.lowercase() == "mermaid" && text.isNotBlank()) return Block.Diagram(text.trim())
            return Block.Code(fence.language, text)
        }

        // Headings and rules

        fun atxHeading(trimmed: String, indent: Int): Block? {
            if (indent >= 4 || !trimmed.startsWith("#")) return null
            val level = trimmed.takeWhile { it == '#' }.length
            if (level !in 1..6) return null
            val after = trimmed.drop(level)
            if (after.isNotEmpty() && after[0] != ' ' && after[0] != '\t') return null
            var text = after.trim(' ', '\t')
            text = if (text.all { it == '#' }) "" else text.replace(Regex("\\s+#+$"), "")
            return Block.Heading(level, text)
        }

        fun isRule(trimmed: String, indent: Int): Boolean {
            val first = trimmed.firstOrNull() ?: return false
            if (indent >= 4 || (first != '-' && first != '*' && first != '_')) return false
            var count = 0
            for (c in trimmed) {
                if (c == first) count++ else if (c != ' ' && c != '\t') return false
            }
            return count >= 3
        }

        fun isSetextUnderline(trimmed: String): Boolean {
            val first = trimmed.firstOrNull() ?: return false
            if (first != '=' && first != '-') return false
            return trimmed.all { it == first } && (first == '=' || trimmed.length >= 2)
        }

        // Quotes

        fun parseQuote(): Block {
            val inner = mutableListOf<String>()
            while (i < lines.size) {
                val trimmed = lines[i].trim(' ', '\t')
                if (!trimmed.startsWith(">")) break
                var rest = trimmed.drop(1)
                if (rest.startsWith(" ")) rest = rest.drop(1)
                inner += rest
                i++
            }
            if (depth >= MAX_QUOTE_DEPTH) return Block.Paragraph(inner.joinToString("\n"))
            return Block.Quote(Parser(inner, depth + 1).parseBlocks())
        }

        // Lists

        class ListLine(val indent: Int, val marker: ListItem.Marker, val text: String)

        fun listItem(line: String): ListLine? {
            val indent = leadingSpaces(line)
            val rest = line.trimStart(' ', '\t')
            val first = rest.firstOrNull() ?: return null
            var marker: ListItem.Marker
            val after: String
            if (first == '-' || first == '*' || first == '+') {
                after = rest.drop(1)
                marker = ListItem.Marker.Bullet
            } else if (first.isDigit()) {
                val digits = rest.takeWhile { it.isDigit() }
                val n = if (digits.length <= 9) digits.toIntOrNull() else null
                n ?: return null
                val tail = rest.drop(digits.length)
                val delimiter = tail.firstOrNull()
                if (delimiter != '.' && delimiter != ')') return null
                after = tail.drop(1)
                marker = ListItem.Marker.Number(n)
            } else {
                return null
            }
            if (after.isNotEmpty() && after[0] != ' ' && after[0] != '\t') return null
            // "---" and "***" are rules, not items.
            if (marker == ListItem.Marker.Bullet && isRule(rest, indent)) return null
            var text = after.trim(' ', '\t')
            if (text.startsWith("[ ] ") || text == "[ ]") {
                marker = ListItem.Marker.Task(done = false)
                text = text.drop(3).trim(' ', '\t')
            } else if (text.startsWith("[x] ") || text.startsWith("[X] ") || text == "[x]" || text == "[X]") {
                marker = ListItem.Marker.Task(done = true)
                text = text.drop(3).trim(' ', '\t')
            }
            return ListLine(indent, marker, text)
        }

        fun parseList(): Block {
            val items = mutableListOf<ListItem>()
            // Indents of open nesting levels, outermost first.
            val levels = mutableListOf<Int>()
            var afterBlank = false
            while (i < lines.size) {
                val line = lines[i]
                val trimmed = line.trim(' ', '\t')
                val item = listItem(line)
                if (item != null) {
                    while (levels.isNotEmpty() && item.indent < levels.last()) levels.removeAt(levels.lastIndex)
                    // Two or more extra spaces open a nested level.
                    if (levels.isEmpty() || item.indent >= levels.last() + 2) levels += item.indent
                    items += ListItem(item.text, minOf(levels.size - 1, 6), item.marker)
                    afterBlank = false
                    i++
                    continue
                }
                if (trimmed.isEmpty()) {
                    // A blank line ends the list unless an item or an indented continuation follows.
                    var j = i + 1
                    while (j < lines.size && lines[j].isBlank()) j++
                    if (j >= lines.size) {
                        i = j
                        break
                    }
                    if (listItem(lines[j]) != null || (leadingSpaces(lines[j]) >= 2 && items.isNotEmpty() && fenceOpening(lines[j]) == null)) {
                        afterBlank = true
                        i = j
                        continue
                    }
                    break
                }
                // A new block ends the list; any other line continues the last item.
                if (fenceOpening(line) != null || trimmed.startsWith(">") || atxHeading(trimmed, leadingSpaces(line)) != null ||
                    isRule(trimmed, leadingSpaces(line)) || items.isEmpty() ||
                    (i + 1 < lines.size && line.contains('|') && isTableSeparator(lines[i + 1]))
                ) {
                    break
                }
                val last = items.last()
                items[items.lastIndex] = last.copy(text = last.text + (if (afterBlank) "\n\n" else "\n") + trimmed)
                afterBlank = false
                i++
            }
            return Block.ListBlock(items)
        }

        // Tables

        fun parseTable(): Block? {
            if (i + 1 >= lines.size || !lines[i].contains('|') || !isTableSeparator(lines[i + 1])) return null
            val header = cells(lines[i])
            if (header.isEmpty()) return null
            i += 2
            val rows = mutableListOf<List<String>>()
            while (i < lines.size) {
                val line = lines[i]
                if (!line.contains('|') || line.isBlank()) break
                var row = cells(line)
                if (row.size < header.size) row = row + List(header.size - row.size) { "" }
                rows += row.take(header.size)
                i++
            }
            return Block.Table(header, rows)
        }

        fun isTableSeparator(line: String): Boolean {
            val parts = cells(line)
            if (parts.isEmpty() || !line.contains('-')) return false
            return parts.all { cell ->
                val c = cell.trim(' ', '\t')
                c.isNotEmpty() && c.all { it == '-' || it == ':' } && c.contains('-')
            }
        }

        fun cells(line: String): List<String> {
            var s = line.trim(' ', '\t')
            if (s.startsWith("|")) s = s.drop(1)
            if (s.endsWith("|") && !s.endsWith("\\|")) s = s.dropLast(1)
            val out = mutableListOf<String>()
            val current = StringBuilder()
            var escaped = false
            for (c in s) {
                if (escaped) {
                    current.append(c)
                    escaped = false
                    continue
                }
                if (c == '\\') {
                    escaped = true
                    current.append(c)
                    continue
                }
                if (c == '|') {
                    out += current.toString().trim(' ', '\t')
                    current.clear()
                } else {
                    current.append(c)
                }
            }
            out += current.toString().trim(' ', '\t')
            return out
        }

        // Helpers

        fun leadingSpaces(line: String): Int {
            var n = 0
            for (c in line) {
                if (c == ' ') n += 1 else if (c == '\t') n += 4 else break
            }
            return n
        }

        fun removeIndent(line: String, count: Int): String {
            if (count <= 0) return line
            var removed = 0
            var index = 0
            while (index < line.length && removed < count && line[index] == ' ') {
                removed++
                index++
            }
            return line.substring(index)
        }
    }

    /** Splits inline Markdown into styled spans. Unmatched markers stay as text. */
    fun inline(text: String): List<Span> {
        val out = mutableListOf<Span>()
        val plain = StringBuilder()
        fun emit(span: Span) {
            if (plain.isNotEmpty()) {
                out += Span(plain.toString())
                plain.clear()
            }
            out += span
        }
        var i = 0
        while (i < text.length) {
            val c = text[i]
            when {
                c == '\\' && i + 1 < text.length && text[i + 1] in ESCAPABLE -> {
                    plain.append(text[i + 1])
                    i += 2
                    continue
                }
                c == '`' -> {
                    val end = text.indexOf('`', i + 1)
                    if (end > i) {
                        emit(Span(text.substring(i + 1, end), code = true))
                        i = end + 1
                        continue
                    }
                }
                c == '[' -> {
                    val close = text.indexOf("](", i + 1)
                    // Parentheses belong to the URL inside an angle-bracketed target.
                    val angle = if (close > i && text.getOrNull(close + 2) == '<') text.indexOf('>', close + 3) else -1
                    val end = when {
                        close <= i -> -1
                        angle >= 0 && text.getOrNull(angle + 1) == ')' -> angle + 1
                        else -> text.indexOf(')', close + 2)
                    }
                    if (close > i && end > close) {
                        val label = text.substring(i + 1, close)
                        var url = text.substring(close + 2, end).trim()
                        // `[label](<target with spaces>)` and `[label](target "title")`.
                        if (url.startsWith("<") && url.endsWith(">")) url = url.substring(1, url.length - 1)
                        else url = url.substringBefore(" \"").substringBefore(" '")
                        for (span in inline(label)) emit(span.copy(url = url))
                        i = end + 1
                        continue
                    }
                }
                text.startsWith("**", i) || text.startsWith("__", i) -> {
                    val marker = text.substring(i, i + 2)
                    val end = text.indexOf(marker, i + 2)
                    if (end > i + 2) {
                        for (span in inline(text.substring(i + 2, end))) emit(span.copy(bold = true))
                        i = end + 2
                        continue
                    }
                }
                c == '*' || (c == '_' && (i == 0 || !text[i - 1].isLetterOrDigit())) -> {
                    val end = text.indexOf(c, i + 1)
                    val valid = end > i + 1 && !text[i + 1].isWhitespace() &&
                        (c == '*' || end + 1 >= text.length || !text[end + 1].isLetterOrDigit())
                    if (valid) {
                        for (span in inline(text.substring(i + 1, end))) emit(span.copy(italic = true))
                        i = end + 1
                        continue
                    }
                }
            }
            plain.append(c)
            i++
        }
        if (plain.isNotEmpty()) out += Span(plain.toString())
        return out
    }

    /** Characters a backslash may escape in a table cell or a paragraph (`\|` in a cell is common). */
    private const val ESCAPABLE = "\\`*_{}[]()#+-.!|<>"
}
