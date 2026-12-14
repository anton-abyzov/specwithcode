package com.specwithcode.android

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.specwithcode.android.ui.components.markdown.MarkdownChart
import com.specwithcode.android.ui.components.markdown.MarkdownChartView
import com.specwithcode.android.ui.theme.WeaveTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MarkdownChartLayoutTest {
    @get:Rule val compose = createComposeRule()

    @Test fun longUnitsWrapBelowReadableLabelsAtDoubleFontScale() {
        val chart = checkNotNull(
            MarkdownChart.parse(
                "stack | Peak load | requests per second (US)\nProduction gateway | 999999999.999\nStaging gateway | 123456789.123",
            ),
        )
        compose.setContent {
            val density = Density(LocalDensity.current.density, fontScale = 2f)
            CompositionLocalProvider(LocalDensity provides density) {
                WeaveTheme {
                    Column(Modifier.width(320.dp).verticalScroll(rememberScrollState())) {
                        MarkdownChartView(chart)
                    }
                }
            }
        }

        // The chart combines each row for accessibility. Inspect individual Text
        // bounds before clipping, including the row below the scroll viewport.
        fun bounds(text: String) = compose.onNodeWithText(text, useUnmergedTree = true).getUnclippedBoundsInRoot()
        fun assertWrapped(label: String, value: String) {
            val name = bounds(label)
            val amount = bounds(value)
            assertTrue("$label was crushed by its value: $name", name.right - name.left >= 100.dp)
            assertTrue("$value must wrap below $label: $name, $amount", amount.top >= name.bottom)
        }
        assertWrapped(chart.title, checkNotNull(chart.total))
        for (row in chart.rows) assertWrapped(row.label, row.amount)
    }
}
