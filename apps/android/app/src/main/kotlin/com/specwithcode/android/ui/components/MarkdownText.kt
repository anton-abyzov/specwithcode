package com.specwithcode.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.components.MarkdownParser.Block
import com.specwithcode.android.ui.components.MarkdownParser.ListItem
import com.specwithcode.android.ui.components.markdown.HostFileLink
import com.specwithcode.android.ui.components.markdown.MarkdownChartView
import com.specwithcode.android.ui.components.markdown.MarkdownImageSource
import com.specwithcode.android.ui.components.markdown.MarkdownImageView
import com.specwithcode.android.ui.components.markdown.MarkdownMedia
import com.specwithcode.android.ui.components.markdown.MarkdownTableView
import com.specwithcode.android.ui.components.markdown.MarkdownThreadLink
import com.specwithcode.android.ui.components.markdown.MermaidDiagramView
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveCodeStyle
import com.specwithcode.android.ui.theme.WeaveColors
import com.specwithcode.android.ui.theme.WeaveMono
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing

/** Replies longer than this collapse behind "Show more". */
const val COLLAPSE_THRESHOLD = 1_200

/**
 * Where taps on links go. Web, mail and phone links open in the system; everything else needs a
 * handler here, or it stays plain text. Nothing in a reply can reach the app's pairing links.
 *
 * @param onOpenThread A `studio://thread/...` link, as written, with the label the reader tapped.
 * @param onOpenFile An absolute path on the conversation's machine a reply links to. Null leaves
 *   such links as text, never handing the path to the system.
 */
class MarkdownLinks(
    val onOpenThread: ((url: String, label: String?) -> Unit)? = null,
    val onOpenFile: ((String) -> Unit)? = null,
) {
    companion object {
        val None = MarkdownLinks()
    }
}

/**
 * Renders Markdown with selectable text, tappable links, scrollable code blocks, tables,
 * pictures and Mermaid diagrams. Reusable anywhere Markdown is shown (replies, plans, documents).
 *
 * @param collapsible Clips long text behind "Show more".
 * @param streaming The text is still arriving: it is parsed fresh each time and not cached.
 * @param mediaFallback A finished reply that names a picture only by path shows it as a thumbnail.
 */
@Composable
fun MarkdownText(
    markdown: String,
    modifier: Modifier = Modifier,
    collapsible: Boolean = false,
    streaming: Boolean = false,
    mediaFallback: Boolean = false,
    links: MarkdownLinks = MarkdownLinks.None,
) {
    val blocks = remember(markdown, streaming) { if (streaming) MarkdownParser.parse(markdown) else MarkdownParser.cachedParse(markdown) }
    var expanded by rememberSaveable(markdown.length > COLLAPSE_THRESHOLD) { mutableStateOf(false) }
    val collapsed = collapsible && !expanded
    val fallback = remember(markdown, mediaFallback, streaming) { if (mediaFallback && !streaming) MarkdownMedia.fallbackImage(markdown) else null }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s3)) {
        SelectionContainer {
            Column(Modifier.then(if (collapsed) Modifier.heightIn(max = 280.dp).clip(RoundedCornerShape(0.dp)) else Modifier)) {
                MarkdownBlocks(blocks, links = links)
            }
        }
        if (collapsible) {
            TextButton(onClick = { expanded = !expanded }) { Text(if (expanded) "Show less" else "Show more") }
        }
        if (fallback != null) {
            MarkdownImageView(fallback.substringAfterLast('/'), MarkdownImageSource.Host(fallback), isFallback = true)
        }
    }
}

/** Parsed blocks, one after another. Reusable by viewers that parse once and render in pieces. */
@Composable
fun MarkdownBlocks(blocks: List<Block>, modifier: Modifier = Modifier, links: MarkdownLinks = MarkdownLinks.None) {
    val colors = Weave.colors
    Column(modifier, verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s3)) {
        blocks.forEachIndexed { index, block -> MarkdownBlock(block, colors, links, isFirst = index == 0) }
    }
}

@Composable
private fun MarkdownBlock(block: Block, colors: WeaveColors, links: MarkdownLinks, isFirst: Boolean) {
    val type = MaterialTheme.typography
    when (block) {
        is Block.Heading -> Text(
            inlineString(block.text, colors, links),
            style = when (block.level) {
                1 -> type.titleLarge
                2 -> type.titleMedium
                else -> type.labelLarge
            },
            color = colors.ink,
            modifier = Modifier.padding(top = if (isFirst) 0.dp else WeaveSpacing.s1).semantics { heading() },
        )
        is Block.Paragraph -> Text(inlineString(block.text, colors, links), style = type.bodyLarge, color = colors.ink)
        is Block.Image -> MarkdownImageView(block.alt, block.source)
        is Block.ListBlock -> MarkdownList(block.items, colors, links)
        is Block.Quote -> Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(3.dp).fillMaxHeight().clip(RoundedCornerShape(1.5.dp)).background(colors.line))
            Column(Modifier.padding(start = WeaveSpacing.s3), verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s3)) {
                block.blocks.forEachIndexed { index, inner -> MarkdownBlock(inner, colors.copy(ink = colors.muted), links, isFirst = index == 0) }
            }
        }
        is Block.Code -> CodeBlock(block.code, language = block.language)
        is Block.Table -> MarkdownTableView(block.header, block.rows, cell = { inlineString(it, colors, links) })
        is Block.Chart -> MarkdownChartView(block.chart)
        is Block.Diagram -> MermaidDiagramView(block.source)
        Block.Rule -> HorizontalDivider(color = colors.line, modifier = Modifier.padding(vertical = WeaveSpacing.s1))
    }
}

@Composable
private fun MarkdownList(items: List<ListItem>, colors: WeaveColors, links: MarkdownLinks) {
    val type = MaterialTheme.typography
    val largest = items.maxOfOrNull { (it.marker as? ListItem.Marker.Number)?.value ?: 0 } ?: 0
    val markerWidth = if (largest >= 100) 34.dp else if (largest >= 10) 26.dp else 18.dp
    Column(verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1)) {
        for (item in items) {
            Row(Modifier.padding(start = (item.level * 20).dp), horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
                Box(Modifier.widthIn(min = markerWidth), contentAlignment = Alignment.TopEnd) {
                    when (val marker = item.marker) {
                        ListItem.Marker.Bullet -> Text(if (item.level == 0) "•" else "◦", style = type.bodyLarge, color = colors.muted)
                        is ListItem.Marker.Number -> Text("${marker.value}.", style = type.bodyLarge, color = colors.muted)
                        is ListItem.Marker.Task -> TaskBox(marker.done, colors)
                    }
                }
                val done = (item.marker as? ListItem.Marker.Task)?.done == true
                Text(
                    inlineString(item.text, colors, links),
                    style = type.bodyLarge.copy(textDecoration = if (done) TextDecoration.LineThrough else null),
                    color = colors.ink,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
private fun TaskBox(done: Boolean, colors: WeaveColors) {
    val shape = RoundedCornerShape(WeaveRadius.xs)
    Box(
        Modifier
            .padding(top = 4.dp)
            .size(15.dp)
            .clip(shape)
            .then(if (done) Modifier.background(colors.iris) else Modifier.border(1.5.dp, colors.control, shape))
            .semantics { contentDescription = if (done) "Done" else "Not done" },
        contentAlignment = Alignment.Center,
    ) {
        if (done) Icon(Icons.Filled.Check, contentDescription = null, tint = colors.onIris, modifier = Modifier.size(12.dp))
    }
}

/** A fenced code block: monospace, scrolls sideways instead of wrapping. */
@Composable
fun CodeBlock(code: String, modifier: Modifier = Modifier, language: String? = null) {
    val colors = Weave.colors
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(WeaveRadius.lg))
            .background(colors.sunken)
            .padding(WeaveSpacing.s3),
    ) {
        if (!language.isNullOrBlank()) {
            Text(language, style = MaterialTheme.typography.labelSmall, color = colors.muted)
        }
        Text(
            code,
            style = WeaveCodeStyle,
            color = colors.ink,
            softWrap = false,
            modifier = Modifier.horizontalScroll(rememberScrollState()),
        )
    }
}

/**
 * Inline Markdown as styled text. Web, mail and phone links open in the system; thread links and
 * host files (linked, or a backticked absolute path) go to [links]; any other target, including the app's own `studio://`, `studio-dev://`
 * and `specwithcode://` links, renders as plain text.
 */
fun inlineString(text: String, colors: WeaveColors, links: MarkdownLinks = MarkdownLinks.None): AnnotatedString = buildAnnotatedString {
    val linkStyle = TextLinkStyles(SpanStyle(color = colors.iris, textDecoration = TextDecoration.Underline))
    for (span in MarkdownParser.inline(text)) {
        val style = SpanStyle(
            fontWeight = if (span.bold) FontWeight.SemiBold else null,
            fontStyle = if (span.italic) FontStyle.Italic else null,
            fontFamily = if (span.code) WeaveMono else null,
            background = if (span.code) colors.sunken else androidx.compose.ui.graphics.Color.Unspecified,
        )
        val url = span.url
        val annotation = when {
            // A backticked absolute path to a viewable file is tappable too.
            url == null && span.code -> links.onOpenFile?.let { open ->
                HostFileLink.hostPath(span.text, decode = false)?.let { path -> LinkAnnotation.Clickable(path, linkStyle) { open(path) } }
            }
            url == null -> null
            isSafeLink(url) -> LinkAnnotation.Url(url, linkStyle)
            else -> when (val target = linkTarget(url)) {
                is LinkTarget.Thread -> links.onOpenThread?.let { open ->
                    // The tapped link's own label is the last resort for a stale ID.
                    val label = span.text.trim().takeIf { it.isNotEmpty() && it != url }
                    LinkAnnotation.Clickable(url, linkStyle) { open(target.url, label) }
                }
                is LinkTarget.File -> links.onOpenFile?.let { open -> LinkAnnotation.Clickable(url, linkStyle) { open(target.path) } }
                null -> null
            }
        }
        if (annotation != null) {
            withLink(annotation) { withStyle(style) { append(span.text) } }
        } else {
            withStyle(style) { append(span.text) }
        }
    }
}

/** Only web, mail and phone links open in the system; anything else stays inside the app or plain text. */
internal fun isSafeLink(url: String): Boolean {
    val lower = url.trim().lowercase()
    return lower.startsWith("https://") || lower.startsWith("http://") || lower.startsWith("mailto:") || lower.startsWith("tel:")
}

/** An in-app link target a reply may carry. */
sealed interface LinkTarget {
    data class Thread(val url: String) : LinkTarget
    data class File(val path: String) : LinkTarget
}

/** What a non-web link names inside the app, or null when it must stay plain text. */
fun linkTarget(url: String): LinkTarget? {
    if (MarkdownThreadLink.route(url) != null) return LinkTarget.Thread(url)
    return HostFileLink.pathForTarget(url)?.let(LinkTarget::File)
}
