package com.specwithcode.android.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.components.GroupedCard
import com.specwithcode.android.ui.components.SectionLabel
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveCodeStyle
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.ChatTarget
import com.specwithcode.sync.HandoffCheck
import com.specwithcode.sync.HandoffContinuation
import com.specwithcode.sync.HandoffDestination
import com.specwithcode.sync.HandoffOptions
import com.specwithcode.sync.HandoffUncertain
import com.specwithcode.sync.IncrementProgress
import com.specwithcode.sync.IncrementRead
import com.specwithcode.sync.ThreadActivity
import com.specwithcode.sync.ThreadRef
import com.specwithcode.sync.ThreadSummary
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.Duration
import java.time.Instant

// The thread's sheets from its actions menu: handoff, SpecWeave increment and thread info.
// Ports of the iPhone `HandoffSheet`, `IncrementSheet` and `ThreadInfoSheet`.

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Sheet(title: String, tag: String, onDismiss: () -> Unit, canDismiss: Boolean = true, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { canDismiss || it != androidx.compose.material3.SheetValue.Hidden })
    ModalBottomSheet(onDismissRequest = { if (canDismiss) onDismiss() }, sheetState = sheet, containerColor = Weave.colors.canvas, modifier = Modifier.testTag(tag)) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = WeaveSpacing.gutter), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onDismiss, enabled = canDismiss, modifier = Modifier.testTag("$tag.done")) { Text("Done") }
                Text(title, style = MaterialTheme.typography.titleMedium, color = Weave.colors.ink, modifier = Modifier.weight(1f).padding(horizontal = WeaveSpacing.s2))
                action?.invoke()
            }
            Column(
                Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = WeaveSpacing.gutter, vertical = WeaveSpacing.s3),
                verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s4),
                content = content,
            )
            Spacer(Modifier.height(WeaveSpacing.s4))
        }
    }
}

@Composable
private fun Body(text: String, modifier: Modifier = Modifier, muted: Boolean = false) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = if (muted) Weave.colors.muted else Weave.colors.ink, modifier = modifier)
}

@Composable
private fun Progress(text: String, tag: String? = null) {
    Row(
        Modifier.fillMaxWidth().then(if (tag != null) Modifier.testTag(tag) else Modifier),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s3),
    ) {
        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = Weave.colors.iris)
        Body(text, muted = true)
    }
}

@Composable
private fun Block(title: String?, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
        if (title != null) SectionLabel(title)
        content()
    }
}

@Composable
private fun WideButton(label: String, tag: String, enabled: Boolean = true, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = WeaveSize.minTap).testTag(tag)) { Text(label) }
}

// MARK: - Handoff

/** Viewing a thread is separate from explicitly checking and continuing it. */
@Composable
fun HandoffSheet(engine: AppEngine, thread: ThreadRef, isSample: Boolean, onContinue: (ThreadRef) -> Unit, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var options by remember { mutableStateOf<HandoffOptions?>(null) }
    var selection by remember { mutableStateOf<HandoffDestination?>(null) }
    var check by remember { mutableStateOf<HandoffCheck?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var progress by remember { mutableStateOf("Checking machines") }
    var continued by remember { mutableStateOf<HandoffContinuation?>(null) }
    var uncertain by remember { mutableStateOf(false) }
    // A continuation the destination returned that the source has not confirmed.
    var unconfirmed by remember { mutableStateOf<HandoffContinuation?>(null) }
    var forgetting by remember { mutableStateOf(false) }
    // Forget is offered only for a handoff this phone holds in doubt.
    var heldByPhone by remember { mutableStateOf(false) }

    // The engine keeps a returned thread with its note, so a reopened or rotated sheet shows it
    // again, and a refresh the source answers settles the doubt either way.
    fun show(read: HandoffOptions) {
        options = read
        check = null
        heldByPhone = read.heldByPhone
        val returned = read.continuation
        when {
            read.badge == "continued" && returned != null -> {
                continued = returned
                uncertain = false
                unconfirmed = null
                error = null
            }
            // In doubt, with or without a returned thread: the status and Refresh stay on screen.
            read.badge == "handing-off" -> {
                uncertain = true
                unconfirmed = returned
                error = read.notices.joinToString("\n\n").ifEmpty { "A handoff of this thread is in progress or unconfirmed." }
            }
            else -> {
                uncertain = false
                unconfirmed = null
                error = null
            }
        }
    }

    fun run(message: String = "Checking machines", action: suspend () -> Unit) {
        if (busy) return
        busy = true
        if (!uncertain) error = null
        progress = message
        scope.launch {
            try {
                action()
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                if (failure is HandoffUncertain) {
                    uncertain = true
                    heldByPhone = true
                    check = null
                    failure.continuation?.let { unconfirmed = HandoffContinuation(it, selection?.name ?: "the destination") }
                }
                error = failure.readable()
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(thread) { run { show(engine.handoffOptions(thread)) } }

    Sheet("Hand off thread", "handoff", onDismiss, canDismiss = !busy) {
        Body("Hand off this conversation and its files to another machine. It becomes read-only here. Opening these options moves nothing.")
        val done = continued
        val chosen = selection
        val shown = options
        if (done != null) {
            Block("Handoff completed") {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
                    Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = Weave.colors.pass, modifier = Modifier.size(18.dp))
                    Body("Continued on ${done.machineName}")
                }
                Body(
                    if (isSample) "Sample continuation created. No real machine or provider ran."
                    else "The server returned the continuation. Open it to see its current activity and send your next message.",
                    muted = true,
                )
                WideButton("Open thread on ${done.machineName}", "handoff.open") {
                    onDismiss()
                    onContinue(done.thread)
                }
            }
        } else if (!uncertain && shown != null) {
            Block(null) {
                shown.badge?.let { Text(handoffBadgeTitle(it), style = MaterialTheme.typography.titleSmall, color = Weave.colors.ink) }
                if (shown.destinations.isEmpty()) Text("No eligible destination is available.", style = MaterialTheme.typography.titleSmall, color = Weave.colors.ink)
                for (destination in shown.destinations) {
                    WideButton("Check ${destination.name}", "handoff.check.${destination.id}", enabled = !busy && !uncertain) {
                        selection = destination
                        check = null
                        run("Checking ${destination.name}…") { check = engine.checkHandoff(thread, destination) }
                    }
                }
                for (notice in shown.notices) Body(notice, muted = true)
            }
        } else if (error == null && !busy) {
            Progress("Checking machines")
        }
        val checked = check
        if (!uncertain && done == null && checked != null && chosen != null) {
            Block("Before continuing") {
                for (message in checked.messages) Body(message)
                if (checked.allowed) {
                    WideButton("Hand off to ${chosen.name}", "handoff.continue", enabled = !busy) {
                        run("Handing off to ${chosen.name}…") { continued = HandoffContinuation(engine.continueThread(thread, chosen), chosen.name) }
                    }
                }
            }
        }
        if (busy) Progress(progress, "handoff.progress")
        error?.let { message ->
            Block(if (uncertain) "Handoff in doubt" else "Couldn't continue") {
                if (uncertain) {
                    Row(horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2)) {
                        Icon(Icons.Filled.Warning, contentDescription = null, tint = Weave.colors.warn, modifier = Modifier.size(18.dp))
                        Body("The transfer may have started. Do not retry it or start duplicate work. The source remains protected; opening a destination thread does not prove completion.")
                    }
                }
                Body(message, Modifier.testTag("handoff.error"))
                unconfirmed?.let { returned ->
                    val name = returned.machineName
                    Body("${name.replaceFirstChar { it.uppercase() }} returned a continued thread. You can open it; the source has not confirmed the move yet.", muted = true)
                    WideButton("Open thread on $name", "handoff.open-unconfirmed") {
                        onDismiss()
                        onContinue(returned.thread)
                    }
                }
                WideButton("Refresh status", "handoff.refresh", enabled = !busy) {
                    run { show(engine.handoffOptions(thread)) }
                }
                if (heldByPhone) WideButton("Forget this handoff", "handoff.forget", enabled = !busy) { forgetting = true }
            }
        }
        if (forgetting) {
            AlertDialog(
                onDismissRequest = { forgetting = false },
                title = { Text("Forget this handoff?") },
                text = {
                    Text(
                        "Do this only after checking on your machines that the thread did not move. The phone stops treating it as in progress and lets you check again. Nothing is sent; the source still guards the thread.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                },
                confirmButton = {
                    TextButton(
                        onClick = {
                            forgetting = false
                            run {
                                engine.forgetHandoff(thread)
                                uncertain = false
                                unconfirmed = null
                                error = null
                                show(engine.handoffOptions(thread))
                            }
                        },
                        modifier = Modifier.testTag("handoff.forget.confirm"),
                    ) { Text("Forget") }
                },
                dismissButton = { TextButton(onClick = { forgetting = false }) { Text("Cancel") } },
            )
        }
    }
}

internal fun handoffBadgeTitle(badge: String): String = when (badge) {
    "ready" -> "Standby copy ready"
    "behind" -> "Standby copy catching up"
    "handing-off" -> "Handing off"
    "continued" -> "Continued on another machine"
    "source-unreachable" -> "Source unreachable"
    "paused" -> "Hand off paused"
    else -> "Handoff status unavailable"
}

// MARK: - Increment

@Composable
fun IncrementSheet(engine: AppEngine, target: ChatTarget, machine: String?, onDismiss: () -> Unit) {
    val scope = rememberCoroutineScope()
    var result by remember { mutableStateOf<IncrementRead?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }

    fun refresh() {
        if (loading) return
        loading = true
        error = null
        result = null
        scope.launch {
            try {
                result = engine.incrementProgress(target)
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                error = failure.readable()
            } finally {
                loading = false
            }
        }
    }

    LaunchedEffect(target) { refresh() }
    val where = machine ?: "this machine"
    Sheet("SpecWeave increment", "increment", onDismiss, action = {
        TextButton(onClick = ::refresh, enabled = !loading, modifier = Modifier.testTag("increment.refresh")) { Text("Refresh") }
    }) {
        Body("SpecWeave reads the project's spec and task ledger on $where. Provider checklists and proposed plans are separate conversation content.", muted = true)
        if (loading) Progress("Reading increment…")
        error?.let { Block("Couldn't read increment") { SelectionContainer { Body(it) } } }
        when (val read = result) {
            IncrementRead.Unbound -> Block("No linked increment") {
                Body("The server found no SpecWeave increment bound to this thread. A provider checklist does not create that binding. Link the thread in the desktop app or have the agent record work with SpecWeave.")
            }
            is IncrementRead.Unavailable -> Block("Increment unavailable") { Body(read.reason) }
            is IncrementRead.Bound -> IncrementDetail(read.progress, machine)
            null -> Unit
        }
    }
}

@Composable
private fun ColumnScope.IncrementDetail(p: IncrementProgress, machine: String?) {
    val uri = LocalUriHandler.current
    Block(p.incrementId) {
        p.title?.let { Text(it, style = MaterialTheme.typography.titleSmall, color = Weave.colors.ink) }
        GroupedCard {
            InfoRow("Status", p.status)
            InfoRow("Binding", p.binding)
            p.boundTaskId?.let { InfoRow("This thread's task", it) }
        }
        if (!p.readable) {
            Text(
                "The increment is linked, but its tasks or ledger could not be read. Empty rows do not mean the work is complete.",
                style = MaterialTheme.typography.bodyMedium,
                color = Weave.colors.warn,
            )
        }
    }
    Block("Tasks · ${p.settledCount}/${p.tasks.size} settled") {
        for (task in p.tasks) {
            Row(Modifier.fillMaxWidth().testTag("increment.task.${task.id}"), horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s3)) {
                TaskStatusMark(task.status)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1)) {
                    Text("${task.id} · ${task.status}", style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted)
                    Body(task.line ?: task.title)
                    task.note?.let { Body(it, muted = true) }
                    if (task.criteria.isNotEmpty()) Text(task.criteria.joinToString(", "), style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted)
                    task.link?.let(::evidenceLink)?.let { link ->
                        TextButton(onClick = { uri.openUri(link) }, modifier = Modifier.heightIn(min = WeaveSize.minTap)) { Text("Evidence") }
                    }
                    task.commit?.let { SelectionContainer { Text(it, style = WeaveCodeStyle, color = Weave.colors.muted) } }
                }
            }
        }
    }
    Block("Acceptance criteria") {
        for (criterion in p.criteria) {
            Column(verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s1)) {
                Text("${criterion.id} · ${if (criterion.met) "Ledger satisfied" else "Pending"}", style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted)
                Body(criterion.text)
            }
        }
    }
    Block("Verification") {
        val verify = p.verify
        if (verify != null) {
            Body(if (verify.ok) "Last verification passed" else "Last verification failed")
            SelectionContainer { Text(verify.ranAt, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted) }
        } else {
            Body("No verification result recorded.")
        }
        Text("Task and criterion states come from the ledger. They do not prove a release or a physical-device check.", style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted)
    }
    Block("Source on ${machine ?: "machine"}") {
        SelectionContainer { Text(p.specPath ?: p.incrementPath, style = WeaveCodeStyle, color = Weave.colors.ink) }
        Text("Remote source path; open it on this machine in the desktop app.", style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted)
    }
}

/** Only an https link to GitHub or Claude opens; anything else stays text. */
internal fun evidenceLink(raw: String): String? {
    val url = runCatching { java.net.URI(raw) }.getOrNull() ?: return null
    return raw.takeIf { url.scheme == "https" && url.host in setOf("github.com", "claude.ai") }
}

/** A task's ledger state at a glance: done, skipped, blocked, in progress or not started. */
@Composable
private fun TaskStatusMark(status: String) {
    val colors = Weave.colors
    val (glyph, color) = when (status) {
        "done" -> "✓" to colors.pass
        "skipped" -> "⊘" to colors.muted
        "blocked" -> "!" to colors.warn
        "in_progress", "active", "claimed" -> "◔" to colors.iris
        else -> "○" to colors.muted
    }
    Text(glyph, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = color, modifier = Modifier.width(20.dp))
}

// MARK: - Thread info

/** Details of one thread, opened from its actions menu. */
@Composable
fun ThreadInfoSheet(thread: ThreadRef, summary: ThreadSummary?, machine: String?, now: Instant = Instant.now(), onCopyId: (String) -> Unit, onDismiss: () -> Unit) {
    var copied by remember { mutableStateOf(false) }
    Sheet("Thread", "thread-info", onDismiss) {
        Text(summary?.title ?: "Thread", style = MaterialTheme.typography.titleLarge, color = Weave.colors.ink)
        GroupedCard {
            summary?.projectTitle?.let { InfoRow("Project", it) }
            InfoRow("Machine", machine ?: summary?.machineLabel ?: "Unknown")
            if (summary != null) {
                InfoRow("Provider", summary.identity.provider, brand = summary.identity.providerBrand, showsMark = true)
                InfoRow("Model", summary.identity.model)
                InfoRow("Status", if (summary.isResolved) "Resolved" else activityLabel(summary.activity))
                summary.planProgress?.let { InfoRow("Tasks", "${it.completed} of ${it.total} done") }
                InfoRow("Updated", relativeTime(summary.updatedAt, now))
            }
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = WeaveSize.minTap)
                    .padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s2),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Body("ID")
                    SelectionContainer { Text(thread.threadId, style = WeaveCodeStyle, color = Weave.colors.muted) }
                }
                TextButton(onClick = { onCopyId(thread.threadId); copied = true }, modifier = Modifier.testTag("thread-info.copy")) {
                    Text(if (copied) "Copied" else "Copy")
                }
            }
        }
        summary?.preview?.let { preview ->
            Block("Latest") {
                GroupedCard { SelectionContainer { Body(preview, Modifier.padding(WeaveSpacing.s4)) } }
            }
        }
    }
}

@Composable
private fun InfoRow(label: String, value: String, brand: String? = null, showsMark: Boolean = false) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = WeaveSize.minTap).padding(horizontal = WeaveSpacing.s4, vertical = WeaveSpacing.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s3),
    ) {
        Body(label)
        if (showsMark) {
            Spacer(Modifier.weight(1f))
            com.specwithcode.android.ui.components.ProviderMark(brand, size = 18.dp)
        }
        Text(value, style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted, modifier = if (showsMark) Modifier else Modifier.weight(1f), textAlign = androidx.compose.ui.text.style.TextAlign.End)
    }
}

internal fun activityLabel(activity: ThreadActivity): String = when (activity) {
    ThreadActivity.NeedsYou -> "Needs you"
    ThreadActivity.Working -> "Working"
    ThreadActivity.Failed -> "Failed"
    ThreadActivity.Idle -> "Idle"
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
internal fun relativeTime(then: Instant, now: Instant): String {
    val seconds = Duration.between(then, now).seconds.coerceAtLeast(0)
    fun unit(value: Long, name: String) = if (value == 1L) "1 $name ago" else "$value ${name}s ago"
    return when {
        seconds < 60 -> "just now"
        seconds < 3600 -> unit(seconds / 60, "minute")
        seconds < 86_400 -> unit(seconds / 3600, "hour")
        else -> unit(seconds / 86_400, "day")
    }
}
