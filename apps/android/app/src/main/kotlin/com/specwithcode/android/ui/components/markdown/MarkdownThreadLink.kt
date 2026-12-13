package com.specwithcode.android.ui.components.markdown

/**
 * Links an assistant writes to another conversation: `studio://thread/<thread>` on the machine
 * whose conversation holds the link, or `studio://thread/<environment>/<thread>`. Ported from the
 * iPhone's `MarkdownThreadLink.swift`. Only conversation navigation is allowed from these links;
 * pairing, credentials and other app actions never take this route.
 */
object MarkdownThreadLink {
    data class Route(
        /** Null means the machine whose conversation contains the link. */
        val environmentId: String?,
        val threadId: String,
        /** IDs the link may name, most likely first: decoded once, then as written. */
        val threadIds: List<String>,
        /** What the link says if its target is a thread's title, slash included. */
        val title: String,
    )

    private const val PREFIX = "studio://"

    fun threadId(url: String): String? = route(url)?.threadId

    /** Splits before decoding: an encoded slash belongs to an ID, never a route. */
    fun route(url: String): Route? {
        if (!url.regionMatches(0, PREFIX, 0, PREFIX.length, ignoreCase = true)) return null
        val rest = url.substring(PREFIX.length)
        if (rest.contains('?') || rest.contains('#')) return null
        val slash = rest.indexOf('/')
        if (slash < 0) return null
        val authority = rest.substring(0, slash)
        if (!authority.equals("thread", ignoreCase = true)) return null
        val segments = rest.substring(slash + 1).split('/')
        if (segments.size !in 1..2) return null
        val ids = segments.map { segment ->
            val id = HostFileLink.percentDecode(segment) ?: return null
            // Spaces are allowed: an agent may write a thread's title where its ID belongs.
            if (id.isEmpty() || id == "." || id == ".." || id.any { it.isISOControl() || it == ' ' || it == ' ' }) return null
            id
        }
        val thread = ids.last()
        val written = segments.last()
        return Route(
            environmentId = if (ids.size == 2) ids[0] else null,
            threadId = thread,
            threadIds = if (written == thread) listOf(thread) else listOf(thread, written),
            title = ids.joinToString("/"),
        )
    }

    /** The label of `[label](url)` in [markdown], the last resort when the ID is wrong. */
    fun label(url: String, markdown: String): String? {
        val end = markdown.indexOf("]($url)")
        if (end < 0) return null
        val start = markdown.lastIndexOf('[', end)
        if (start < 0) return null
        val label = markdown.substring(start + 1, end)
        return if (label.isEmpty() || label.contains('\n')) null else label
    }
}
