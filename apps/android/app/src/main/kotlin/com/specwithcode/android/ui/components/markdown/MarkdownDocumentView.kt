package com.specwithcode.android.ui.components.markdown

import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.components.MarkdownBlocks
import com.specwithcode.android.ui.components.MarkdownLinks
import com.specwithcode.android.ui.components.MarkdownParser
import com.specwithcode.android.ui.components.inlineString
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveCodeStyle
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing

/**
 * A Markdown file as a page, as the iPhone's `MarkdownDocumentView`: a large serif title, its
 * properties, then the body. Laid out lazily, one block per row, so a long report composes only
 * what is on screen. Thread links in the properties go where the body's links go.
 */
@Composable
fun MarkdownDocumentView(
    text: String,
    links: MarkdownLinks,
    contentPadding: PaddingValues,
    modifier: Modifier = Modifier,
    state: LazyListState = rememberLazyListState(),
) {
    val document = remember(text) { MarkdownDocument.page(text) }
    val blocks = remember(document.body) { MarkdownParser.cachedParse(document.body) }
    val colors = Weave.colors
    LazyColumn(
        modifier,
        state = state,
        contentPadding = contentPadding,
        verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s3),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        val column = Modifier.widthIn(max = WeaveSize.readableColumn).fillMaxWidth()
        document.title?.let { title ->
            item(key = "title") {
                SelectionContainer(column) {
                    Text(
                        title,
                        style = MaterialTheme.typography.headlineSmall.copy(fontFamily = FontFamily.Serif, fontWeight = FontWeight.SemiBold),
                        color = colors.ink,
                        modifier = Modifier.semantics { heading() }.testTag("markdown.document.title"),
                    )
                }
            }
        }
        if (document.properties.isNotEmpty()) {
            item(key = "properties") { MarkdownPropertiesView(document.properties, links, column.padding(bottom = WeaveSpacing.s1)) }
        }
        items(blocks.size) { index ->
            SelectionContainer(column) { MarkdownBlocks(listOf(blocks[index]), links = links) }
        }
    }
}

/**
 * Frontmatter as a document viewer shows it: one row per key, the muted label beside its value,
 * list values as chips. Identifiers (a thread ID, a commit) stay on one line, cut in the middle.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MarkdownPropertiesView(properties: List<MarkdownProperty>, links: MarkdownLinks, modifier: Modifier = Modifier) {
    val colors = Weave.colors
    val shape = RoundedCornerShape(WeaveRadius.md)
    Column(
        modifier
            .background(colors.panel, shape)
            .border(WeaveSize.hairline, colors.line, shape)
            .padding(horizontal = WeaveSpacing.s3, vertical = WeaveSpacing.s1)
            .testTag("markdown.properties"),
    ) {
        properties.forEachIndexed { index, property ->
            if (index > 0) HorizontalDivider(color = colors.line, thickness = WeaveSize.hairline)
            Row(Modifier.fillMaxWidth().padding(vertical = WeaveSpacing.s2), horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s3)) {
                Text(
                    property.label,
                    style = MaterialTheme.typography.labelMedium,
                    color = colors.muted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.width(96.dp).padding(top = 2.dp),
                )
                Box(Modifier.weight(1f)) {
                    when (val value = property.value) {
                        is MarkdownProperty.Value.Text -> if (isIdentifier(value.markdown)) {
                            Text(value.markdown, style = WeaveCodeStyle, color = colors.ink, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                        } else {
                            Text(inlineString(value.markdown, colors, links), style = MaterialTheme.typography.bodyMedium, color = colors.ink)
                        }
                        is MarkdownProperty.Value.Chips -> FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
                            verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
                        ) {
                            val chip = RoundedCornerShape(WeaveRadius.xs)
                            value.items.forEach { item ->
                                Text(
                                    item,
                                    style = MaterialTheme.typography.labelMedium,
                                    color = colors.ink,
                                    maxLines = 1,
                                    modifier = Modifier
                                        .background(colors.ink.copy(alpha = 0.05f), chip)
                                        .border(WeaveSize.hairline, colors.ink.copy(alpha = 0.1f), chip)
                                        .padding(horizontal = 6.dp, vertical = 2.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** One long token with no spaces, such as `thread:delegated-task:…` or a SHA. */
internal fun isIdentifier(text: String): Boolean = text.length >= 20 && !text.contains(' ') && !text.contains("](")
