package com.specwithcode.android.ui.components.markdown

import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** One frontmatter key as a document viewer shows it: a label and either Markdown or chips. */
data class MarkdownProperty(val label: String, val value: Value) {
    sealed interface Value {
        data class Text(val markdown: String) : Value
        data class Chips(val items: List<String>) : Value
    }
}

/**
 * A Markdown file laid out as a page: its title, its frontmatter as properties, then the body as
 * written. A port of the iPhone's `MarkdownDocument.swift`, itself a port of `markdownDocument` in
 * `packages/shared/src/reportDocument.ts`, so a report reads the same on every screen.
 *
 * @property title Plain text; null when the file names itself nowhere.
 * @property body Markdown: everything after the frontmatter and the opening `# title`.
 */
data class MarkdownDocument(val title: String?, val properties: List<MarkdownProperty>, val body: String) {
    /** True when the file opened with frontmatter this view understood. */
    val hasFrontmatter: Boolean get() = title != null || properties.isNotEmpty()

    companion object {
        /** Longer than any heading; a line past this is not one a reader takes as a title. */
        const val OPENING_LINE_LIMIT = 400

        private val frontmatter = Regex("^---[ \\t]*\\n([\\s\\S]*?)\\n---[ \\t]*(?:\\n|$)")
        private val keyLine = Regex("^[A-Za-z_][\\w -]{0,40}:(?:[ \\t]|$)")
        private val fieldKey = Regex("^([A-Za-z][\\w -]{0,40}):(?:[ \\t]+(.*))?$")
        private val listItem = Regex("^\\s*-\\s+(.+)$")
        private val openingTitle = Regex("^#[ \\t]+(.+?)(?:[ \\t]+#+)?[ \\t]*(?:\\n|$)")
        private val leadingBlankLines = Regex("^(?:[ \\t]*\\n)+")
        private val whitespace = Regex("\\s+")

        /**
         * A file as its own page: frontmatter files as [parse] reads them, and a file with none
         * takes its opening `# heading` as the title, so plain notes get the same title.
         */
        fun page(text: String, locale: Locale = Locale.getDefault(), zone: ZoneId = ZoneId.systemDefault()): MarkdownDocument {
            val document = parse(text, locale, zone)
            if (document.hasFrontmatter || document.body != text) return document
            val body = withoutLeadingBlankLines(normalized(text))
            val opening = openingHeading(body) ?: return document
            val title = headingText(opening.first)
            if (title.isEmpty()) return document
            return MarkdownDocument(title, emptyList(), withoutLeadingBlankLines(body.substring(opening.second)))
        }

        /**
         * Splits [text] the way the desktop's document view does. Flat frontmatter becomes
         * properties and the title, the opening `# heading` becomes the title rather than a second
         * one, and the body is never restructured. Frontmatter too rich for a table stays visible as
         * a YAML block. A file with no frontmatter, or one that opens with a `---` rule around
         * prose, comes back as written.
         */
        fun parse(text: String, locale: Locale = Locale.getDefault(), zone: ZoneId = ZoneId.systemDefault()): MarkdownDocument {
            val source = normalized(text)
            val match = frontmatter.find(source) ?: return MarkdownDocument(null, emptyList(), text)
            val inner = match.groupValues[1]
            // Frontmatter starts with a key on the line after `---`; anything else is a rule.
            if (!keyLine.containsMatchIn(inner.substringBefore('\n'))) return MarkdownDocument(null, emptyList(), text)
            val rest = withoutLeadingBlankLines(source.substring(match.range.last + 1))
            val fields = fields(inner)
            if (fields.isNullOrEmpty()) return MarkdownDocument(null, emptyList(), "~~~~yaml\n$inner\n~~~~\n\n$rest")
            var body = rest
            var title: String? = null
            val named = fields.firstOrNull { it.label == "Title" }?.value
            if (named is MarkdownProperty.Value.Text) {
                val plain = headingText(named.markdown)
                if (plain.isNotEmpty()) title = plain
            }
            openingHeading(body)?.let { opening ->
                val heading = headingText(opening.first)
                if (title == null || heading.lowercase() == title!!.lowercase()) {
                    title = heading
                    body = withoutLeadingBlankLines(body.substring(opening.second))
                }
            }
            val properties = shaped(fields.filter { !(it.label == "Title" && it.value is MarkdownProperty.Value.Text) }, locale, zone)
            return MarkdownDocument(title, properties, body)
        }

        /**
         * Flat `key: value` lines, `key: [a, b]` and `key:` followed by `- item` lines. Null when
         * any line is something else (nested maps, block scalars), so rich frontmatter shows as written.
         */
        internal fun fields(inner: String): List<MarkdownProperty>? {
            data class Keyed(val key: String, val text: String?, val list: MutableList<String>?)
            val keyed = mutableListOf<Keyed>()
            for (line in inner.split('\n')) {
                if (line.isBlank()) continue
                val item = listItem.find(line)?.groupValues?.get(1)
                val last = keyed.lastOrNull()
                if (item != null && last?.list != null) {
                    last.list.add(unquoted(item))
                    continue
                }
                val field = fieldKey.find(line) ?: return null
                val key = field.groupValues[1].trim()
                val raw = field.groupValues[2].trim()
                if (raw.startsWith("|") || raw.startsWith(">")) return null
                when {
                    raw.isEmpty() -> keyed += Keyed(key, null, mutableListOf())
                    raw.startsWith("[") && raw.endsWith("]") && raw.length >= 2 -> {
                        val items = raw.substring(1, raw.length - 1).split(',').map(::unquoted).filter { it.isNotEmpty() }
                        keyed += Keyed(key, null, items.toMutableList())
                    }
                    else -> keyed += Keyed(key, unquoted(raw), null)
                }
            }
            return keyed.mapNotNull { entry ->
                val label = humanized(entry.key)
                when {
                    !entry.text.isNullOrEmpty() -> MarkdownProperty(label, MarkdownProperty.Value.Text(entry.text))
                    !entry.list.isNullOrEmpty() -> MarkdownProperty(label, MarkdownProperty.Value.Chips(entry.list.toList()))
                    else -> null
                }
            }
        }

        /** A heading's text as written, minus the Markdown around it: links, code spans, emphasis and escapes. */
        fun headingText(markdown: String): String {
            if (markdown.length > OPENING_LINE_LIMIT) return markdown.replace(whitespace, " ").trim()
            return markdown
                .replace(Regex("!?\\[([^\\]]*)\\]\\([^)]*\\)"), "$1")
                .replace(Regex("`([^`]+)`"), "$1")
                .replace(Regex("(^|[\\s(])(\\*\\*|__)(?=\\S)(.+?)(?<=\\S)\\2(?=$|[\\s).,:;!?])"), "$1$3")
                .replace(Regex("(^|[\\s(])([*_])(?=\\S)(.+?)(?<=\\S)\\2(?=$|[\\s).,:;!?])"), "$1$3")
                .replace(Regex("\\\\([\\\\`*_{}\\[\\]()#+\\-.!<>])"), "$1")
                .replace(whitespace, " ")
                .trim()
        }

        // Property values

        /**
         * The property table as the desktop shows it (`frontmatterProperties`): ISO dates in words,
         * and a thread ID with its title as one link to the thread instead of an ID row and a title row.
         */
        internal fun shaped(fields: List<MarkdownProperty>, locale: Locale = Locale.getDefault(), zone: ZoneId = ZoneId.systemDefault()): List<MarkdownProperty> {
            val threadIndex = fields.indexOfFirst { field ->
                val value = field.value
                field.label == "Thread" && value is MarkdownProperty.Value.Text && isThreadId(value.markdown)
            }.takeIf { it >= 0 }
            val titleIndex = if (threadIndex == null) null else fields.indexOfFirst {
                it.label == "Thread title" && it.value is MarkdownProperty.Value.Text
            }.takeIf { it >= 0 }
            val out = mutableListOf<MarkdownProperty>()
            fields.forEachIndexed { index, field ->
                if (index == titleIndex) return@forEachIndexed
                val value = field.value
                if (index == threadIndex && value is MarkdownProperty.Value.Text) {
                    val title = (titleIndex?.let { fields[it].value } as? MarkdownProperty.Value.Text)?.markdown.orEmpty()
                    out += MarkdownProperty(field.label, MarkdownProperty.Value.Text(threadLink(value.markdown.trim(), title)))
                } else if (value is MarkdownProperty.Value.Text) {
                    out += MarkdownProperty(field.label, MarkdownProperty.Value.Text(readableDate(value.markdown, locale, zone)))
                } else {
                    out += field
                }
            }
            return out
        }

        private val threadToken = Regex("^[^\\s\\[\\]()<>`*/]{6,}$")
        private val threadShape = Regex("^(?:thread|handoff):.|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", RegexOption.IGNORE_CASE)

        /**
         * An ID this app mints: `thread:…` (delegated and fleet threads), `handoff:…` (a thread
         * continued on another machine) or one holding a UUID. A slug, a URL, a forum thread's name
         * and a bare `thread:` stay text.
         */
        fun isThreadId(text: String): Boolean {
            val trimmed = text.trim()
            return threadToken.matches(trimmed) && threadShape.containsMatchIn(trimmed)
        }

        /**
         * `[title](studio://thread/<id>)` with the ID percent-encoded as the iPhone does, so
         * [MarkdownThreadLink.route] reads it back and no parenthesis ends the link early.
         */
        fun threadLink(id: String, title: String): String {
            val label = title.replace(Regex("[\\[\\]\\\\\\r\\n\\t]"), " ").replace(whitespace, " ").trim()
            return "[${label.ifEmpty { "Open thread" }}](studio://thread/${encodeComponent(id)})"
        }

        /** Everything but ASCII letters, digits and `-_.~` percent-encoded as UTF-8. */
        internal fun encodeComponent(text: String): String {
            val out = StringBuilder()
            for (byte in text.toByteArray(Charsets.UTF_8)) {
                val c = (byte.toInt() and 0xFF).toChar()
                if (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c in "-_.~") out.append(c) else out.append("%%%02X".format(byte.toInt() and 0xFF))
            }
            return out.toString()
        }

        private val isoDay = Regex("^(\\d{4})-(\\d{2})-(\\d{2})$")
        private val isoTimestamp = Regex("^\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d{1,9})?)?(?:Z|[+-]\\d{2}:?\\d{2})$", RegexOption.IGNORE_CASE)

        /**
         * An ISO date or timestamp in words, `November 24, 2026` or `November 24, 2026 at 4:16 PM`;
         * anything else, including an impossible day, comes back unchanged. A bare date names a
         * day, so no zone moves it.
         */
        fun readableDate(value: String, locale: Locale = Locale.getDefault(), zone: ZoneId = ZoneId.systemDefault()): String {
            val trimmed = value.trim()
            isoDay.matchEntire(trimmed)?.let { day ->
                val (year, month, dayOfMonth) = day.destructured
                val date = runCatching { LocalDate.of(year.toInt(), month.toInt(), dayOfMonth.toInt()) }.getOrNull() ?: return value
                return spaced(DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withLocale(locale).format(date))
            }
            if (!isoTimestamp.matches(trimmed)) return value
            var iso = trimmed.replace(' ', 'T').uppercase()
            // `+0200` reads as `+02:00`.
            iso = iso.replace(Regex("([+-]\\d{2})(\\d{2})$"), "$1:$2")
            val instant = runCatching { OffsetDateTime.parse(iso, DateTimeFormatter.ISO_OFFSET_DATE_TIME) }.getOrNull() ?: return value
            val local = instant.atZoneSameInstant(zone)
            // Date and time apart, so every platform's formatter reads the same: the JVM writes
            // "November 24, 2026, 4:16 PM" where Android's ICU and the desktop say "at".
            val date = DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withLocale(locale).format(local)
            val time = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).format(local)
            return spaced(if (locale.language == "en") "$date at $time" else "$date, $time")
        }

        /** Formatters put narrow and no-break spaces before "PM"; a reader sees a space. */
        private fun spaced(text: String): String = text.replace('\u202F', ' ').replace('\u00A0', ' ')

        // Helpers

        /**
         * `threadTitle`, `saved_at` and `head-sha` read as "Thread title", "Saved at" and "Head
         * sha". An all-caps word such as `URL` or `SHA` stays as written.
         */
        fun humanized(key: String): String {
            val words = mutableListOf<String>()
            var current = StringBuilder()
            key.forEachIndexed { index, character ->
                if (character == '-' || character == '_' || character == ' ') {
                    if (current.isNotEmpty()) words += current.toString()
                    current = StringBuilder()
                    return@forEachIndexed
                }
                val previous = if (index > 0) key[index - 1] else null
                if (character.isUpperCase() && previous != null && (previous.isLowerCase() || previous.isDigit()) && current.isNotEmpty()) {
                    words += current.toString()
                    current = StringBuilder()
                }
                current.append(character)
            }
            if (current.isNotEmpty()) words += current.toString()
            return words.mapIndexed { index, word ->
                if (word.length > 1 && word.all { it.isUpperCase() || it.isDigit() }) {
                    word
                } else if (index == 0) {
                    word.take(1).uppercase() + word.drop(1).lowercase()
                } else {
                    word.lowercase()
                }
            }.joinToString(" ")
        }

        private fun normalized(text: String): String {
            var source = text
            if (source.contains('\r')) source = source.replace("\r\n", "\n").replace('\r', '\n')
            if (source.startsWith("\uFEFF")) source = source.substring(1)
            return source.trim()
        }

        private fun withoutLeadingBlankLines(markdown: String): String = markdown.replaceFirst(leadingBlankLines, "")

        /** The heading on a body's first line, as its text and the length of the matched line. */
        private fun openingHeading(body: String): Pair<String, Int>? {
            val firstLine = body.substringBefore('\n')
            if (firstLine.length > OPENING_LINE_LIMIT) return null
            val end = if (body.length > firstLine.length) firstLine.length + 1 else firstLine.length
            val match = openingTitle.find(body.substring(0, end)) ?: return null
            return match.groupValues[1] to match.value.length
        }

        private fun unquoted(value: String): String {
            val trimmed = value.trim()
            if (trimmed.length < 2) return trimmed
            val first = trimmed.first()
            return if ((first == '"' || first == '\'') && trimmed.last() == first) trimmed.substring(1, trimmed.length - 1) else trimmed
        }
    }
}
