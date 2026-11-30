package com.specwithcode.android.ui.components.markdown

import java.io.ByteArrayOutputStream

/**
 * A file on the conversation's machine that a reply links to, such as
 * `[cue-sheet.html](/Users/me/cue-sheet.html)` or a backticked absolute path. Ported from the
 * iPhone's `HostFileLink.swift`. The app fetches such files from that machine through a URL the
 * machine signs, and never hands the path to the system.
 */
object HostFileLink {
    enum class Kind { Page, Markdown, Text, Image, Pdf, Sheet, Whiteboard }

    private val kinds = mapOf(
        "html" to Kind.Page, "htm" to Kind.Page, "svg" to Kind.Image,
        "md" to Kind.Markdown, "markdown" to Kind.Markdown,
        "txt" to Kind.Text, "log" to Kind.Text, "json" to Kind.Text, "jsonl" to Kind.Text, "csv" to Kind.Sheet, "tsv" to Kind.Sheet,
        "excalidraw" to Kind.Whiteboard,
        "yaml" to Kind.Text, "yml" to Kind.Text, "xml" to Kind.Text, "toml" to Kind.Text,
        "png" to Kind.Image, "jpg" to Kind.Image, "jpeg" to Kind.Image, "gif" to Kind.Image, "webp" to Kind.Image, "avif" to Kind.Image,
        "pdf" to Kind.Pdf,
    )

    /** What a viewer does with a path, or null when it cannot show it. */
    fun kind(path: String): Kind? {
        val name = path.substringAfterLast('/')
        val dot = name.lastIndexOf('.')
        if (dot <= 0 || dot == name.lastIndex) return null
        return kinds[name.substring(dot + 1).lowercase()]
    }

    /**
     * An absolute host path a viewer can show, from a written path or a `file://` URL. [decode] is
     * for link targets, which arrive percent-encoded; a backticked path is taken literally.
     */
    fun hostPath(written: String, decode: Boolean = true): String? {
        val trimmed = written.trim()
        var path: String
        if (trimmed.lowercase().startsWith("file://")) {
            val rest = trimmed.substring("file://".length)
            val slash = rest.indexOf('/')
            if (slash < 0) return null
            val host = rest.substring(0, slash)
            if (host.isNotEmpty() && !host.equals("localhost", ignoreCase = true)) return null
            path = percentDecode(rest.substring(slash).substringBefore('?')) ?: return null
        } else {
            path = if (decode) percentDecode(trimmed) ?: trimmed else trimmed
        }
        // A trailing `:12` or `#L12` names a line; the file is what opens.
        path = path.substringBefore('#')
        path = path.replace(Regex(":\\d+(:\\d+)?$"), "")
        if (!path.startsWith("/") || path.startsWith("//") || path.length <= 1) return null
        if (path.any { it.isISOControl() || it == ' ' || it == ' ' }) return null
        if (path.split('/').contains("..")) return null
        if (kind(path) == null) return null
        return path
    }

    /** `%XX` sequences decoded as UTF-8, or null when one is malformed. `+` stays a plus. */
    fun percentDecode(text: String): String? {
        if (!text.contains('%')) return text
        val out = ByteArrayOutputStream()
        var i = 0
        while (i < text.length) {
            val c = text[i]
            if (c == '%') {
                if (i + 2 >= text.length) return null
                val byte = text.substring(i + 1, i + 3).toIntOrNull(16) ?: return null
                out.write(byte)
                i += 3
            } else {
                // Whole code points, so a literal emoji (a surrogate pair) survives.
                val end = i + Character.charCount(text.codePointAt(i))
                out.write(text.substring(i, end).toByteArray(Charsets.UTF_8))
                i = end
            }
        }
        return out.toString(Charsets.UTF_8.name())
    }

    /** The host path a Markdown link target names, when it is a file the app can show. Null for web links and other schemes. */
    fun pathForTarget(target: String): String? {
        val trimmed = target.trim()
        val scheme = Regex("^([A-Za-z][A-Za-z0-9+.-]*):").find(trimmed)?.groupValues?.get(1)?.lowercase()
        if (scheme != null && scheme != "file") return null
        return hostPath(trimmed)
    }

    private val inlineLink = Regex("(\\]\\()([^)\\s]+)((?:\\s+\"[^\"]*\")?\\))")
    private val fence = Regex("^[ \\t]{0,3}(`{3,}|~{3,})")
    private val schemePrefix = Regex("^[A-Za-z][A-Za-z0-9+.-]*:")

    /**
     * A file's Markdown with its relative links (`../spec.md`, `notes.md`) made absolute against
     * the file's own folder, the way a document viewer follows them, so a report's links open the
     * file they name. Links with a scheme, absolute paths, anchors and anything in a code fence
     * stay as written; so does a target that climbs above the root. Ported from the iPhone.
     */
    fun resolvingRelativeLinks(markdown: String, documentPath: String): String {
        if (!documentPath.startsWith("/") || !markdown.contains("](")) return markdown
        val folder = documentPath.substringBeforeLast('/', "")
        var fenceMarker: String? = null
        val lines = markdown.split('\n').map { line ->
            val opening = fence.find(line)
            if (opening != null) {
                val marker = opening.groupValues[1]
                val open = fenceMarker
                if (open == null) {
                    fenceMarker = marker
                } else if (marker.first() == open.first() && marker.length >= open.length) {
                    fenceMarker = null
                }
                return@map line
            }
            if (fenceMarker != null || !line.contains("](")) return@map line
            inlineLink.replace(line) { match ->
                val absolute = absoluteTarget(match.groupValues[2], folder) ?: return@replace match.value
                match.groupValues[1] + absolute + match.groupValues[3]
            }
        }
        return lines.joinToString("\n")
    }

    private fun absoluteTarget(target: String, folder: String): String? {
        if (target.startsWith("/") || target.startsWith("#") || target.startsWith("<")) return null
        if (schemePrefix.containsMatchIn(target)) return null
        var path = target
        var suffix = ""
        val hash = path.indexOf('#')
        if (hash >= 0) {
            suffix = path.substring(hash)
            path = path.substring(0, hash)
        }
        if (path.isEmpty() || kind(percentDecode(path) ?: path) == null) return null
        // Folder names arrive literal and target names percent-encoded; encode the folder's own
        // names, only as far as a link needs, before the target's names join them.
        val parts = folder.split('/').filter { it.isNotEmpty() }
            .map { it.replace("%", "%25").replace(" ", "%20").replace("(", "%28").replace(")", "%29") }
            .toMutableList()
        for (component in path.split('/').filter { it.isNotEmpty() }) {
            when (component) {
                "." -> continue
                ".." -> {
                    if (parts.isEmpty()) return null
                    parts.removeAt(parts.lastIndex)
                }
                else -> parts += component
            }
        }
        return "/" + parts.joinToString("/") + suffix
    }
}
