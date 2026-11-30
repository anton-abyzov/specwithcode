package com.specwithcode.android.ui.home

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.specwithcode.android.ui.components.CountBadge
import com.specwithcode.android.ui.components.ProjectAvatar
import com.specwithcode.android.ui.components.SectionLabel
import com.specwithcode.android.ui.components.StatusChip
import com.specwithcode.android.ui.components.StatusDot
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.components.statusLabel
import com.specwithcode.android.ui.components.statusTone
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.SharedProjectBadge
import com.specwithcode.sync.ThreadSummary

/** Leading inset of a thread row under its project in the drawer. */
internal val ThreadIndent = 36.dp

internal fun LazyListScope.header(title: String, count: Int? = null) {
    item("header/$title") {
        SectionLabel(
            if (count != null) "$title · $count" else title,
            Modifier.padding(top = WeaveSpacing.s4, bottom = WeaveSpacing.s1).semantics {
                heading()
                if (count != null) contentDescription = "$title, $count"
            },
        )
    }
}

/** The small mark a project linked across machines wears; its words are part of the row's description. */
@Composable
internal fun SharedProjectGlyph(badge: SharedProjectBadge, modifier: Modifier = Modifier) {
    Icon(
        if (badge.role == SharedProjectBadge.Role.Coordinator) Icons.Filled.Share else Icons.AutoMirrored.Filled.ArrowForward,
        contentDescription = null,
        tint = Weave.colors.iris,
        modifier = modifier.size(14.dp),
    )
}

/**
 * A project row: avatar, name, machine and counts. Tap opens the coordinator; press and hold
 * offers its threads and settings ([onThreads], [onEdit]).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun ProjectRow(
    section: ProjectSection,
    expanded: Boolean?,
    onToggle: () -> Unit,
    onOpen: () -> Unit,
    tagPrefix: String = "project.row",
    badge: SharedProjectBadge? = null,
    onThreads: (() -> Unit)? = null,
    onEdit: (() -> Unit)? = null,
) {
    val project = section.project
    val colors = Weave.colors
    var menu by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .combinedClickable(
                    role = Role.Button,
                    onClickLabel = "Open the coordinator",
                    onLongClickLabel = if (onThreads != null) "More actions" else null,
                    onLongClick = if (onThreads != null) ({ menu = true }) else null,
                    onClick = onOpen,
                )
                .padding(horizontal = WeaveSpacing.s2)
                .testTag("$tagPrefix.${project.ref.projectId}"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ProjectAvatar(project.icon, project.title)
            Column(
                Modifier
                    .weight(1f)
                    .padding(start = WeaveSpacing.s3)
                    .semantics(mergeDescendants = true) {
                        contentDescription = buildString {
                            append(project.title)
                            append(", ")
                            append(project.machineLabel)
                            if (!project.machineOnline) append(", offline")
                            if (section.pendingCount > 0) append(", ${section.pendingCount} need you")
                            if (section.workingCount > 0) append(", ${section.workingCount} working")
                            badge?.let { append(", ${it.label}") }
                        }
                    },
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        project.title,
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = if (project.hasUnread) FontWeight.SemiBold else FontWeight.Medium,
                        color = colors.ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    badge?.let { SharedProjectGlyph(it, Modifier.padding(start = WeaveSpacing.s1).testTag("$tagPrefix.shared.${project.ref.projectId}")) }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StatusDot(if (project.machineOnline) Tone.Pass else Tone.Neutral, size = 6.dp)
                    Spacer(Modifier.width(6.dp))
                    val detail = buildList {
                        add(if (project.members.size > 1) "${project.members.size} computers" else project.machineLabel)
                        if (section.workingCount > 0) add("${section.workingCount} working")
                        if (project.paused) add("Paused")
                    }.joinToString(" · ")
                    Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.muted, maxLines = 1)
                }
            }
            CountBadge(section.pendingCount, Tone.Warn, "${section.pendingCount} need you", Modifier.testTag("$tagPrefix.pending.${project.ref.projectId}"))
            if (expanded != null) {
                IconButton(
                    onClick = onToggle,
                    modifier = Modifier.semantics { stateDescription = if (expanded) "Expanded" else "Collapsed" }.testTag("$tagPrefix.toggle.${project.ref.projectId}"),
                ) {
                    Icon(
                        if (expanded) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown,
                        contentDescription = if (expanded) "Hide threads of ${project.title}" else "Show threads of ${project.title}",
                    )
                }
            }
        }
        if (onThreads != null) {
            ProjectRowMenu(project, menu, onDismiss = { menu = false }, onOpen = onOpen, onThreads = onThreads, onEdit = onEdit)
        }
    }
}

/** A thread row: status, title, project or preview, and its status chip. [modifier] carries the click and row actions. */
@Composable
internal fun ThreadRow(
    thread: ThreadSummary,
    showProject: Boolean,
    modifier: Modifier,
    indent: Boolean = false,
    tagPrefix: String = "thread.row",
) {
    val colors = Weave.colors
    val status = thread.statusLabel()
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .padding(start = if (indent) ThreadIndent else WeaveSpacing.s2, end = WeaveSpacing.s2, top = WeaveSpacing.s2, bottom = WeaveSpacing.s2)
            .semantics(mergeDescendants = true) {
                contentDescription = listOfNotNull(
                    thread.title,
                    status,
                    if (showProject) thread.projectTitle else null,
                    if (thread.isUnread) "unread" else null,
                    if (thread.isPinned) "pinned" else null,
                ).joinToString(", ")
            }
            .testTag("$tagPrefix.${thread.ref.threadId}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        StatusDot(thread.statusTone())
        Column(Modifier.weight(1f).padding(start = WeaveSpacing.s3)) {
            Text(
                thread.title,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (thread.isUnread) FontWeight.SemiBold else null,
                color = colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val second = listOfNotNull(if (showProject) thread.projectTitle else null, thread.preview).joinToString(" · ")
            if (second.isNotEmpty()) {
                Text(second, style = MaterialTheme.typography.bodySmall, color = colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (thread.statusTone() != Tone.Neutral || thread.isUnknown) {
            StatusChip(status, thread.statusTone(), Modifier.padding(start = WeaveSpacing.s2))
        }
        thread.planProgress?.let {
            Text("${it.completed}/${it.total}", style = MaterialTheme.typography.labelSmall, color = colors.muted, modifier = Modifier.padding(start = WeaveSpacing.s2))
        }
    }
}

/** A thread row with its actions; without a [host] it is a plain button. */
@Composable
internal fun ActionThreadRow(
    thread: ThreadSummary,
    host: RowActionHost?,
    showProject: Boolean,
    indent: Boolean = false,
    tagPrefix: String = "thread.row",
    onOpen: () -> Unit,
) {
    if (host == null) {
        ThreadRow(thread, showProject, Modifier.combinedClickableButton(onOpen), indent, tagPrefix)
    } else {
        ThreadRowActions(thread, host, onOpen, "$tagPrefix.${thread.ref.threadId}") { modifier ->
            ThreadRow(thread, showProject, modifier, indent, tagPrefix)
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
private fun Modifier.combinedClickableButton(onClick: () -> Unit): Modifier = combinedClickable(role = Role.Button, onClick = onClick)

