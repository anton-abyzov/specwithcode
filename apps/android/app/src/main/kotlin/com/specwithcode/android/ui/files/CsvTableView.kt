package com.specwithcode.android.ui.files

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing

/** Column widths: about 8.2 dp per character of the column's longest cell (first 200 rows), 72 to 240 dp. */
internal fun csvColumnWidths(table: CsvTable): List<Dp> {
    val sample = listOf(table.header) + table.rows.take(200)
    return table.header.indices.map { column ->
        val longest = sample.maxOf { it.getOrNull(column)?.length ?: 0 }
        (longest * 8.2f).coerceIn(72f, 240f).dp
    }
}

/**
 * A sheet on the phone, as the iPhone's `CSVTableView`: a pinned header row, zebra rows, columns
 * sized to their content, numeric columns aligned right, scrolling both ways.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CsvTableView(table: CsvTable, contentPadding: PaddingValues, modifier: Modifier = Modifier) {
    val colors = Weave.colors
    val widths = remember(table) { csvColumnWidths(table) }
    val numeric = remember(table) { table.header.indices.filter { table.isNumeric(it) }.toSet() }
    // Each cell carries its own horizontal padding.
    val totalWidth = widths.fold(0.dp) { sum, w -> sum + w + WeaveSpacing.s3 * 2 }
    Column(modifier.horizontalScroll(rememberScrollState()).testTag("hostFile.sheet")) {
        LazyColumn(Modifier.width(totalWidth).fillMaxHeight(), contentPadding = contentPadding) {
            stickyHeader {
                Column(Modifier.background(colors.panel)) {
                    CsvRow(table.header, widths, emptySet(), header = true)
                    HorizontalDivider(color = colors.line)
                }
            }
            itemsIndexed(table.rows) { index, row ->
                CsvRow(row, widths, numeric, header = false, Modifier.background(if (index % 2 == 0) Color.Transparent else colors.sunken.copy(alpha = 0.6f)))
            }
            if (table.truncated) {
                item {
                    Text(
                        "Showing the first ${CsvTable.MAX_ROWS} rows",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.muted,
                        modifier = Modifier.padding(WeaveSpacing.s3),
                    )
                }
            }
        }
    }
}

@Composable
private fun CsvRow(cells: List<String>, widths: List<Dp>, numeric: Set<Int>, header: Boolean, modifier: Modifier = Modifier) {
    val colors = Weave.colors
    SelectionContainer(modifier) {
        Row {
            cells.forEachIndexed { column, cell ->
                val right = column in numeric
                Text(
                    cell,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = if (header) FontWeight.SemiBold else null,
                    color = colors.ink,
                    maxLines = if (header) 2 else 4,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = if (right) TextAlign.End else TextAlign.Start,
                    modifier = Modifier
                        .padding(horizontal = WeaveSpacing.s3, vertical = WeaveSpacing.s2)
                        .width(widths.getOrElse(column) { 72.dp }),
                )
            }
        }
    }
}
