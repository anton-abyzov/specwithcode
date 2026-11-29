package com.specwithcode.android.ui.components.markdown

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing

/** Column sizing for Markdown tables, as the iPhone's `MarkdownTableView`. Pure, so it is unit tested. */
object MarkdownTableLayout {
    const val MIN_COLUMN = 72f
    const val MAX_COLUMN = 240f

    /** About how wide one character of body-medium text sets, in dp at font scale 1. */
    const val CHARACTER_WIDTH = 7.6f

    /**
     * Each column as wide as its longest cell's visible text, between [MIN_COLUMN] and
     * [MAX_COLUMN] (both scaled with the font): short tables fit the phone, long cells wrap
     * instead of pushing every column off screen.
     */
    fun columnWidths(header: List<String>, rows: List<List<String>>, fontScale: Float = 1f): List<Float> =
        header.indices.map { column ->
            val cells = listOf(header[column]) + rows.map { it.getOrElse(column) { "" } }
            val longest = cells.maxOfOrNull { visibleLength(it) } ?: 0
            (longest * CHARACTER_WIDTH + 4f).coerceIn(MIN_COLUMN, MAX_COLUMN) * fontScale
        }

    /** Characters a reader sees: link targets, backticks and emphasis marks drop out. */
    fun visibleLength(markdown: String): Int =
        markdown.replace(Regex("""\]\([^)]*\)"""), "]").count { it !in "[]`*_" }
}

/**
 * A Markdown table that fits phone width: columns sized from their text, cells wrap, and a table
 * wider than the screen scrolls sideways. [cell] renders a cell's inline Markdown.
 */
@Composable
fun MarkdownTableView(
    header: List<String>,
    rows: List<List<String>>,
    cell: (String) -> AnnotatedString,
    modifier: Modifier = Modifier,
) {
    val colors = Weave.colors
    val fontScale = LocalDensity.current.fontScale
    val widths = remember(header, rows, fontScale) { MarkdownTableLayout.columnWidths(header, rows, fontScale).map { it.dp } }
    val shape = RoundedCornerShape(WeaveRadius.md)
    val type = MaterialTheme.typography
    Box(
        modifier
            .clip(shape)
            .background(colors.panel)
            .border(WeaveSize.hairline, colors.line, shape)
            .testTag("markdown.table"),
    ) {
        Column(
            Modifier.horizontalScroll(rememberScrollState()).padding(WeaveSpacing.s3),
            verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
        ) {
            TableRow(header, widths) { Text(cell(it), style = type.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.ink) }
            Box(Modifier.width(totalWidth(widths)).height(WeaveSize.hairline).background(colors.line))
            rows.forEachIndexed { index, row ->
                if (index > 0) Box(Modifier.width(totalWidth(widths)).height(WeaveSize.hairline).background(colors.line.copy(alpha = 0.5f)))
                TableRow(row, widths) { Text(cell(it), style = type.bodyMedium, color = colors.ink) }
            }
        }
    }
}

private fun totalWidth(widths: List<Dp>): Dp = widths.fold(0.dp) { sum, w -> sum + w } + WeaveSpacing.s4 * (widths.size - 1).coerceAtLeast(0)

@Composable
private fun TableRow(cells: List<String>, widths: List<Dp>, content: @Composable (String) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s4)) {
        widths.forEachIndexed { column, width ->
            Box(Modifier.width(width)) { content(cells.getOrElse(column) { "" }) }
        }
    }
}
