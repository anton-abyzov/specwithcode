package com.specwithcode.android.ui.connect

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveCodeStyle
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.ApprovalBlock
import com.specwithcode.sync.MachineSummary
import com.specwithcode.sync.approvalUnreachableNote

/**
 * "Allow this phone": while machines wait to let this phone in, the home screen shows each
 * one's current code (tap copies it), this phone's name and short ID, and Stop asking, which
 * pauses this phone on every machine listed.
 */
@Composable
fun ApprovalCodesBlock(
    waiting: List<MachineSummary>,
    thisPhoneLine: String?,
    onStopAsking: (List<String>) -> Unit,
    /** The machines still waiting when Stop asking is confirmed; only these are paused. */
    stillWaiting: () -> Set<String> = { waiting.map { it.id }.toSet() },
) {
    if (waiting.isEmpty()) return
    var stopIds by remember { mutableStateOf<List<String>?>(null) }
    @Suppress("DEPRECATION") val clipboard = LocalClipboardManager.current
    val colors = Weave.colors
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(WeaveRadius.card))
            .background(colors.irisTint)
            .padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s3)
            .testTag("approval-block"),
        verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1)) {
            Text(
                ApprovalBlock.title(waiting),
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                color = colors.ink,
                modifier = Modifier.semantics { heading() },
            )
            Text(ApprovalBlock.SUBTITLE, style = MaterialTheme.typography.bodySmall, color = colors.muted)
        }
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(WeaveRadius.lg)).background(colors.panel)) {
            waiting.forEachIndexed { index, machine ->
                val code = machine.deviceApprovalCode ?: return@forEachIndexed
                if (index > 0) HorizontalDivider(color = colors.line, modifier = Modifier.padding(start = WeaveSpacing.s3))
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = WeaveSize.minTap)
                        .clickable(role = Role.Button) { clipboard.setText(AnnotatedString(code)) }
                        .padding(horizontal = WeaveSpacing.s3, vertical = WeaveSpacing.s2)
                        .semantics(mergeDescendants = true) {
                            contentDescription = "${machine.displayName} code ${code.toList().joinToString(" ")}. Copy" +
                                if (machine.approvalReachable) "" else ". ${machine.approvalUnreachableNote}"
                        }
                        .testTag("approval-block.code.${machine.id}"),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(machine.displayName, style = MaterialTheme.typography.bodyLarge, color = colors.ink, maxLines = 2)
                        if (!machine.approvalReachable) {
                            Text(machine.approvalUnreachableNote, style = MaterialTheme.typography.bodySmall, color = colors.muted)
                        }
                    }
                    Text(
                        code,
                        style = WeaveCodeStyle.copy(fontSize = MaterialTheme.typography.titleMedium.fontSize, letterSpacing = 2.sp),
                        color = if (machine.approvalReachable) colors.ink else colors.muted,
                    )
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                thisPhoneLine.orEmpty(),
                style = MaterialTheme.typography.bodySmall,
                color = colors.muted,
                modifier = Modifier.weight(1f).testTag("approval-block.this-phone"),
            )
            TextButton(
                onClick = { stopIds = waiting.map { it.id } },
                modifier = Modifier.heightIn(min = WeaveSize.minTap).testTag("approval-block.stop"),
            ) { Text(ApprovalBlock.STOP_ASKING_TITLE, color = colors.muted) }
        }
    }
    stopIds?.let { ids ->
        AlertDialog(
            onDismissRequest = { stopIds = null },
            title = { Text(ApprovalBlock.STOP_ASKING_QUESTION) },
            text = { Text(ApprovalBlock.STOP_ASKING_MESSAGE) },
            confirmButton = {
                TextButton(
                    onClick = {
                        stopIds = null
                        // A machine that let the phone in while the question was up stays connected.
                        val still = stillWaiting()
                        ids.filter { it in still }.takeIf { it.isNotEmpty() }?.let(onStopAsking)
                    },
                    modifier = Modifier.testTag("approval-block.stop.confirm"),
                ) { Text(ApprovalBlock.STOP_ASKING_TITLE, color = colors.fail) }
            },
            dismissButton = { TextButton(onClick = { stopIds = null }) { Text("Cancel") } },
        )
    }
}
