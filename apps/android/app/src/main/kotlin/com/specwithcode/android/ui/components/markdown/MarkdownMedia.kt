package com.specwithcode.android.ui.components.markdown

import com.specwithcode.android.ui.components.MarkdownParser
import com.specwithcode.android.ui.components.MarkdownParser.Block

/** Where a Markdown image's bytes come from. */
sealed interface MarkdownImageSource {
    /** A picture on the web, loaded directly. */
    data class Web(val url: String) : MarkdownImageSource

    /** A picture on the conversation's machine, by absolute path. The machine signs a URL for it. */
    data class Host(val path: String) : MarkdownImageSource
}

/**
 * Pictures in a reply, ported from the iPhone's `MarkdownMedia.swift`: `![caption](/absolute/path)`
 * and `![caption](https://...)` as blocks of their own, and the one picture a reply names only by
 * path.
 */
object MarkdownMedia {
    /** A piece of a paragraph once its images are lifted out. */
    sealed interface Piece {
        data class Text(val text: String) : Piece
        data class Image(val alt: String, val source: MarkdownImageSource) : Piece
    }

    /** Formats the image view draws. SVG waits for the file viewer. */
    private val drawable = setOf("png", "jpg", "jpeg", "gif", "webp", "avif", "heic")

    private val audio = setOf("aac", "aiff", "flac", "m4a", "mp3", "oga", "ogg", "opus", "wav")

    /** Inspect just the path, retaining the query and playback fragment in the link. */
    private fun audioLink(written: String): String? {
        val target = written.removeSurrounding("<", ">")
        val url = if (target.startsWith("//")) "https:$target" else target
        if (!url.startsWith("https://", true) && !url.startsWith("http://", true)) return null
        val host = url.substringAfter("://").substringBefore('/')
        if (host.isEmpty() || host.any { it.isWhitespace() || it in "?#" } || url.any { it.isISOControl() }) return null
        val address = url.replace(" ", "%20")
        // URI.host rejects underscores, and query syntax is independent of the file type.
        val prefix = address.substringBefore('?').substringBefore('#')
        val uri = runCatching { java.net.URI(prefix) }.getOrNull() ?: return null
        if (uri.rawAuthority.isNullOrEmpty()) return null
        val name = uri.path.orEmpty().substringAfterLast('/')
        if (name.lastIndexOf('.') <= 0 || name.substringAfterLast('.').lowercase() !in audio) return null
        return if ('(' in address || ')' in address) "<$address>" else address
    }

    private val imagePattern = Regex("""!\[([^\]\n]*)]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)""")
    private val codePattern = Regex("""(`+)[^\n]*?[^`\n]\1(?!`)""")
    private val linkPattern = Regex("""\[(?:[^\]\\\n]|\\.)*]\(\s*(<[^>\n]+>|[^)\s]+)[^)\n]*\)""")
    private val linkClosePattern = Regex("""\]\([^)\n]*\)""")
    private val htmlMediaPattern = Regex("""<(?:img|video|picture)\b""", RegexOption.IGNORE_CASE)

    /** The source an image target names, or null when the app cannot show it: a relative path, another scheme, or a format it does not draw. */
    fun source(written: String): MarkdownImageSource? {
        var target = written.trim()
        if (target.startsWith("<") && target.endsWith(">")) target = target.substring(1, target.length - 1)
        val lower = target.lowercase()
        if (lower.startsWith("http://") || lower.startsWith("https://")) {
            return if (target.any { it.isWhitespace() || it.isISOControl() }) null else MarkdownImageSource.Web(target)
        }
        return hostImagePath(target, decode = true)?.let(MarkdownImageSource::Host)
    }

    /** An absolute path on the machine to a picture the image view can draw. */
    fun hostImagePath(written: String, decode: Boolean): String? {
        val path = HostFileLink.hostPath(written, decode) ?: return null
        if (HostFileLink.kind(path) != HostFileLink.Kind.Image) return null
        if (path.substringAfterLast('.').lowercase() !in drawable) return null
        return path
    }

    /** A paragraph split around the images it embeds. An image the app cannot show, or one quoted as code, stays in the text. */
    fun pieces(paragraph: String): List<Piece> {
        if (!paragraph.contains("![")) return listOf(Piece.Text(paragraph))
        val code = codePattern.findAll(paragraph).map { it.range }.toList()
        val pieces = mutableListOf<Piece>()
        var cursor = 0
        val pending = StringBuilder()
        fun appendText(end: Int) {
            val chunk = pending.append(paragraph, cursor, maxOf(cursor, end)).toString().trim()
            pending.clear()
            if (chunk.isNotEmpty()) pieces += Piece.Text(chunk)
        }
        for (match in imagePattern.findAll(paragraph)) {
            if (match.range.first < cursor) continue
            if (code.any { it.first <= match.range.last && match.range.first <= it.last }) continue
            val target = match.groupValues[2]
            var start = match.range.first
            var end = match.range.last + 1
            // `[![alt](image)](link)`: the picture shows; its wrapper is not text.
            if (start > 0 && paragraph[start - 1] == '[') {
                val close = linkClosePattern.matchAt(paragraph, end)
                if (close != null) {
                    start -= 1
                    end = close.range.last + 1
                }
            }
            val audioUrl = audioLink(target)
            if (audioUrl != null) {
                val label = match.groupValues[1].ifEmpty { "Audio" }
                // An outer link already supplies the destination.
                pending.append(paragraph, cursor, match.range.first)
                pending.append(if (start == match.range.first) "[$label]($audioUrl)" else label)
                cursor = match.range.last + 1
                continue
            }
            val source = source(target) ?: continue
            appendText(start)
            pieces += Piece.Image(match.groupValues[1], source)
            cursor = end
        }
        appendText(paragraph.length)
        return pieces
    }

    /**
     * The first picture a reply names by absolute path, in a code span or a link, when the reply
     * embeds no media of its own. Null when it already embeds an image or video, and when it names
     * none. Fenced code is skipped: a path in a log is not a result.
     */
    fun firstUnembeddedImage(blocks: List<Block>): String? {
        val texts = mutableListOf<String>()
        if (!collect(blocks, texts)) return null
        var first: String? = null
        for (text in texts) {
            if (!text.contains('/') && !text.contains('<') && !text.contains("![")) continue
            val code = codePattern.findAll(text).map { it.range }.toList()
            fun inCode(range: IntRange) = code.any { it.first <= range.last && range.first <= it.last }
            if (imagePattern.findAll(text).any { !inCode(it.range) }) return null
            if (htmlMediaPattern.findAll(text).any { !inCode(it.range) }) return null
            if (first != null) continue
            val found = mutableListOf<Pair<Int, String>>()
            for (match in codePattern.findAll(text)) {
                val span = match.value.trim('`')
                hostImagePath(span, decode = false)?.let { found += match.range.first to it }
            }
            for (match in linkPattern.findAll(text)) {
                if (inCode(match.range)) continue
                var target = match.groupValues[1]
                if (target.startsWith("<") && target.endsWith(">")) target = target.substring(1, target.length - 1)
                hostImagePath(target, decode = true)?.let { found += match.range.first to it }
            }
            first = found.minByOrNull { it.first }?.second
        }
        return first
    }

    private const val FALLBACK_CACHE_LIMIT = 400
    private val fallbackCache = object : LinkedHashMap<String, String>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?) = size > FALLBACK_CACHE_LIMIT
    }

    /** [firstUnembeddedImage] for a finished reply, remembered per source text. */
    fun fallbackImage(markdown: String): String? {
        if (!markdown.contains('/')) return null
        synchronized(fallbackCache) { fallbackCache[markdown]?.let { return it.ifEmpty { null } } }
        val path = firstUnembeddedImage(MarkdownParser.cachedParse(markdown))
        synchronized(fallbackCache) { fallbackCache[markdown] = path ?: "" }
        return path
    }

    /** Gathers the prose of [blocks] in order. False when a block is an embedded image. */
    private fun collect(blocks: List<Block>, texts: MutableList<String>): Boolean {
        for (block in blocks) {
            when (block) {
                is Block.Image -> return false
                is Block.Heading -> texts += block.text
                is Block.Paragraph -> texts += block.text
                is Block.ListBlock -> texts += block.items.map { it.text }
                is Block.Quote -> if (!collect(block.blocks, texts)) return false
                is Block.Table -> texts += block.header + block.rows.flatten()
                is Block.Code, is Block.Diagram, is Block.Chart, Block.Rule -> Unit
            }
        }
        return true
    }
}
