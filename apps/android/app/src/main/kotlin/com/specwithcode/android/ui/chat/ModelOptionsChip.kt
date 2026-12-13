package com.specwithcode.android.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.ProviderMark
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.ModelTraits
import com.specwithcode.sync.RuntimeModeChoice
import com.specwithcode.wire.ModelOption

/**
 * The composer's model chip, in two parts inside one capsule. The model's name opens the model
 * picker; the options beside it ("High · Ultracode") open the model's options and access. Both
 * apply from the next message. Port of the iPhone `ModelOptionsMenu`.
 */
@Composable
fun ModelOptionsChip(
    model: String,
    brand: String?,
    traits: ModelTraits?,
    runtimeMode: RuntimeModeChoice?,
    canChooseModel: Boolean,
    hasPendingChanges: Boolean,
    hasPendingModel: Boolean,
    onChooseModel: () -> Unit,
    onOptions: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Weave.colors
    val hasOptions = traits?.isEmpty == false || runtimeMode != null
    val summary = traits?.summary.orEmpty()
    val label = if (summary.isEmpty()) model else "$model · $summary"
    Row(
        modifier.height(WeaveSize.minTap).capsule(colors.panel, colors.line),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (canChooseModel) {
            Row(
                Modifier
                    .widthIn(min = WeaveSize.minTap, max = 220.dp)
                    .fillMaxHeight()
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onChooseModel)
                    .semantics(mergeDescendants = true) { contentDescription = "Model, $model" }
                    .testTag("chat.model-picker")
                    .padding(start = WeaveSpacing.s3, end = if (hasOptions) WeaveSpacing.s2 else WeaveSpacing.s3),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
            ) {
                ProviderMark(brand, size = 14.dp)
                Text(model, style = MaterialTheme.typography.labelMedium, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if ((hasPendingModel || !hasOptions) && hasPendingChanges) PendingDot()
                Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null, tint = colors.muted, modifier = Modifier.size(14.dp))
            }
            if (hasOptions) Box(Modifier.width(0.5.dp).height(16.dp).background(colors.line))
        } else if (!hasOptions) {
            // Nothing to open: the model's name alone, so the capsule is never empty.
            Row(
                Modifier
                    .widthIn(max = 260.dp)
                    .semantics(mergeDescendants = true) { contentDescription = "Model, $model" }
                    .testTag("chat.model-readonly")
                    .padding(horizontal = WeaveSpacing.s3),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
            ) {
                ProviderMark(brand, size = 14.dp)
                Text(model, style = MaterialTheme.typography.labelMedium, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (hasOptions) {
            Row(
                Modifier
                    .widthIn(min = WeaveSize.minTap, max = 220.dp)
                    .fillMaxHeight()
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onOptions)
                    .semantics(mergeDescendants = true) { contentDescription = "Model options, $label" }
                    .testTag("chat.model-options")
                    .padding(start = if (canChooseModel) WeaveSpacing.s2 else WeaveSpacing.s3, end = WeaveSpacing.s3),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s1),
            ) {
                Icon(Icons.Filled.Settings, contentDescription = null, tint = colors.muted, modifier = Modifier.size(14.dp))
                if (!canChooseModel || summary.isNotEmpty()) {
                    Text(if (canChooseModel) summary else label, style = MaterialTheme.typography.labelMedium, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                }
                if (!(canChooseModel && hasPendingModel) && hasPendingChanges) PendingDot()
            }
        }
    }
}

@Composable
private fun PendingDot() {
    Box(Modifier.size(6.dp).clip(CircleShape).background(Weave.colors.gold).testTag("chat.model-pending"))
}

/** The model's options and the thread's access, as the desktop's options menu lists them. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelOptionsSheet(
    model: String,
    traits: ModelTraits?,
    runtimeMode: RuntimeModeChoice?,
    onSet: (String, ModelOption.Value) -> Unit,
    onAccess: (RuntimeModeChoice) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = Weave.colors.canvas, modifier = Modifier.testTag("model-options")) {
        Column(
            Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = WeaveSpacing.gutter),
            verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s4),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Model options", style = MaterialTheme.typography.titleMedium, color = Weave.colors.ink, modifier = Modifier.weight(1f))
                TextButton(onClick = onDismiss, modifier = Modifier.testTag("model-options.done")) { Text("Done") }
            }
            for (control in traits?.controls.orEmpty()) {
                when (val kind = control.kind) {
                    is ModelTraits.Control.Kind.Select -> GroupedCard(title = control.label) {
                        for (choice in kind.choices) {
                            ChoiceLine(
                                label = choice.label,
                                detail = choice.detail,
                                selected = choice.id == kind.current,
                                tag = "model-options.${control.id}.${choice.id}",
                            ) { onSet(control.id, ModelOption.Value.Text(choice.id)) }
                        }
                    }
                    is ModelTraits.Control.Kind.Toggle -> GroupedCard {
                        val on = kind.current == true
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = WeaveSize.minTap)
                                .toggleable(on, role = Role.Switch) { onSet(control.id, ModelOption.Value.Flag(it)) }
                                .padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s2)
                                .testTag("model-options.${control.id}"),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(control.label, style = MaterialTheme.typography.bodyLarge, color = Weave.colors.ink)
                                control.detail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted) }
                            }
                            Switch(checked = on, onCheckedChange = null)
                        }
                    }
                }
            }
            if (runtimeMode != null) {
                GroupedCard(title = "Access") {
                    for (mode in RuntimeModeChoice.entries) {
                        ChoiceLine(mode.label, null, mode == runtimeMode, "model-options.access.${mode.name}") { onAccess(mode) }
                    }
                }
            }
            if (traits?.isEmpty == false) {
                Text("Model options apply from your next message.", style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted)
            }
            Spacer(Modifier.height(WeaveSpacing.s4))
        }
    }
}

@Composable
private fun ChoiceLine(label: String, detail: String?, selected: Boolean, tag: String, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = WeaveSize.minTap)
            .selectable(selected, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s1)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge, fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal, color = Weave.colors.ink)
            detail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted) }
        }
        RadioButton(selected = selected, onClick = null)
    }
}

/** The SpecWeave increment's progress beside the composer: "4/7 tasks". */
@Composable
fun IncrementPill(settled: Int, total: Int, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Weave.colors
    val complete = total > 0 && settled >= total
    Row(
        modifier
            .height(WeaveSize.minTap)
            .capsule(colors.panel, colors.line)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) {
                contentDescription = if (total > 0) "SpecWeave increment, $settled of $total tasks settled" else "SpecWeave increment"
            }
            .testTag("chat.increment")
            .padding(horizontal = WeaveSpacing.s3),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
    ) {
        androidx.compose.material3.CircularProgressIndicator(
            progress = { if (total > 0) settled.coerceAtMost(total).toFloat() / total else 0f },
            modifier = Modifier.size(14.dp),
            strokeWidth = 2.dp,
            color = if (complete) colors.pass else colors.iris,
            trackColor = colors.line,
        )
        Text(if (total > 0) "$settled/$total tasks" else "Increment", style = MaterialTheme.typography.labelLarge, color = colors.ink, maxLines = 1)
    }
}

/** A 36 dp capsule drawn inside a 48 dp tap target, as the iPhone chip draws its glass. */
private fun Modifier.capsule(fill: Color, line: Color): Modifier = drawBehind {
    val inset = (size.height - 36.dp.toPx()).coerceAtLeast(0f) / 2
    val box = Size(size.width, size.height - inset * 2)
    val radius = CornerRadius(box.height / 2)
    drawRoundRect(fill, topLeft = Offset(0f, inset), size = box, cornerRadius = radius)
    drawRoundRect(line, topLeft = Offset(0f, inset), size = box, cornerRadius = radius, style = Stroke(0.5.dp.toPx()))
}
