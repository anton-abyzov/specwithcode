package com.specwithcode.android.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing

/**
 * One row of a [GroupedCard]: an optional icon, a title with an optional subtitle, and trailing
 * text or content. Tappable when [onClick] is set; a chevron marks rows that open a screen.
 */
@Composable
fun DetailRow(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: ImageVector? = null,
    iconTint: Color? = null,
    trailingText: String? = null,
    destructive: Boolean = false,
    showsChevron: Boolean = false,
    enabled: Boolean = true,
    tag: String? = null,
    trailing: (@Composable () -> Unit)? = null,
    /** Last, so `DetailRow(...) { action }` is a tap action, never composable content. */
    onClick: (() -> Unit)? = null,
) {
    val colors = Weave.colors
    val clickable = if (onClick != null && enabled) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = WeaveSize.minTap)
            .then(clickable)
            .padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s2)
            .then(if (tag != null) Modifier.testTag(tag) else Modifier)
            .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s3),
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, tint = iconTint ?: if (destructive) colors.fail else colors.muted, modifier = Modifier.size(22.dp))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            val ink = when {
                !enabled -> colors.muted
                destructive -> colors.fail
                else -> colors.ink
            }
            Text(title, style = MaterialTheme.typography.bodyLarge, color = ink)
            if (!subtitle.isNullOrEmpty()) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.muted)
        }
        if (trailingText != null) {
            Text(trailingText, style = MaterialTheme.typography.bodyMedium, color = colors.muted, textAlign = TextAlign.End)
        }
        trailing?.invoke()
        if (showsChevron) Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = colors.muted)
    }
}

/** The hairline between rows of a card, inset from the leading edge. */
@Composable
fun RowDivider(inset: Boolean = true) =
    HorizontalDivider(color = Weave.colors.line, modifier = if (inset) Modifier.padding(start = WeaveSpacing.s4) else Modifier)
