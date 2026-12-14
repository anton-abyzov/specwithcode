package com.specwithcode.android.ui.components.markdown

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import java.text.NumberFormat
import kotlin.math.roundToLong

/** Plain data only. Shared examples live in packages/shared/test-fixtures/markdown-charts.json. */
data class MarkdownChart(val title: String, val total: String?, val rows: List<Entry>) {
    data class Entry(val label: String, val amount: String, val share: String?, val fraction: Double)

    companion object {
        private val decimal = Regex("""[0-9]{1,9}(\.[0-9]{1,3})?""")

        fun parse(source: String): MarkdownChart? {
            if (source.length > 4096) return null
            val lines = source.trim().lines()
            if (lines.size !in 3..9) return null
            val fields = lines.first().split('|').map { it.trim() }
            if (fields.size != 3 || fields[0] !in listOf("stack", "bars") ||
                fields[1].length !in 1..120 || fields[2].length !in 1..24) return null
            val stack = fields[0] == "stack"
            val unit = fields[2]
            val percent = unit == "%"
            val items = lines.drop(1).map { line ->
                val parts = line.split('|').map { it.trim() }
                if (parts.size != 2 || parts[0].length !in 1..120 || !decimal.matches(parts[1])) return null
                parts[0] to (parts[1].toDouble() * 1000).roundToLong()
            }
            val values = items.map { it.second }
            val sum = values.sum()
            val max = values.max()
            if (sum == 0L || (percent && (max > 100000L || (stack && sum != 100000L)))) return null
            val scale = if (stack) sum else if (percent) 100000L else max
            val format = NumberFormat.getNumberInstance().apply { maximumFractionDigits = 3 }
            fun amount(value: Long) = format.format(value / 1000.0) + (if (percent) "%" else " $unit")
            val shares = if (stack && !percent) percentages(values, sum, format) else null
            val rows = items.mapIndexed { index, (label, value) ->
                Entry(label, amount(value), shares?.get(index), value.toDouble() / scale)
            }
            return MarkdownChart(fields[1], if (stack) amount(sum) else null, rows)
        }

        private fun percentages(values: List<Long>, sum: Long, format: NumberFormat): List<String> {
            val tenths = values.map { (it * 1000 / sum).toInt() }.toMutableList()
            val order = values.indices.sortedByDescending { values[it] * 1000 % sum }
            for (index in order.take(1000 - tenths.sum())) tenths[index]++
            return tenths.mapIndexed { i, n ->
                when {
                    n == 0 && values[i] > 0 -> "<${format.format(0.1)}%"
                    n == 1000 && values[i] < sum -> ">${format.format(99.9)}%"
                    else -> format.format(n / 10.0) + "%"
                }
            }
        }
    }
}

private val series = listOf("indigo", "teal", "amber", "sky", "rose", "gray", "violet", "lime")

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun MarkdownChartView(chart: MarkdownChart) {
    val colors = Weave.colors
    val type = MaterialTheme.typography
    val numericStyle = type.bodyMedium.copy(fontFeatureSettings = "tnum")
    val shareWidth = with(LocalDensity.current) { 58.sp.toDp() }
    val shape = RoundedCornerShape(WeaveRadius.md)
    val palette = series.map { colors.tint(it) }
    val stacked = chart.total != null
    Column(
        Modifier.fillMaxWidth().background(colors.panel, shape).border(WeaveSize.hairline, colors.line, shape).padding(WeaveSpacing.s3),
        verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
    ) {
        FlowRow(
            Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(chart.title, Modifier.padding(end = WeaveSpacing.s2), style = type.titleMedium, color = colors.ink)
            chart.total?.let { Text(it, style = numericStyle, color = colors.muted) }
        }
        if (stacked) {
            Canvas(Modifier.fillMaxWidth().height(20.dp).clip(RoundedCornerShape(WeaveRadius.sm)).background(colors.sunken)) {
                var left = 0f
                chart.rows.forEachIndexed { i, row ->
                    val width = size.width * row.fraction.toFloat()
                    drawRect(palette[i], Offset(left, 0f), Size(width, size.height))
                    left += width
                }
            }
        }
        chart.rows.forEachIndexed { i, row ->
            // Keep the marker with its label and wrap the values as a group before
            // breaking up the amount and its share at larger font scales.
            FlowRow(
                Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
            ) {
                Row(
                    Modifier.padding(end = WeaveSpacing.s2),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
                ) {
                    if (stacked) Box(Modifier.size(10.dp).background(palette[i], CircleShape))
                    Text(row.label, style = type.bodyMedium, color = colors.ink)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
                    Text(row.amount, style = numericStyle, color = colors.ink)
                    row.share?.let {
                        Text(it, Modifier.widthIn(min = shareWidth), style = numericStyle, color = colors.muted, textAlign = TextAlign.End)
                    }
                }
            }
            if (!stacked) {
                Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(WeaveRadius.sm)).background(colors.sunken)) {
                    Box(Modifier.fillMaxWidth(row.fraction.toFloat()).height(8.dp).background(palette.first()))
                }
            }
        }
    }
}
