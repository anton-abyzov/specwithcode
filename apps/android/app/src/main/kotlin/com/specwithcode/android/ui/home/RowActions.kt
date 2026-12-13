package com.specwithcode.android.ui.home

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.AppEngine
import com.specwithcode.sync.ProjectSummary
import com.specwithcode.sync.ThreadAction
import com.specwithcode.sync.ThreadSummary
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * What a row action needs: the engine it acts through and a scope that outlives the row, so an
 * action waiting on a reconnect survives the drawer closing or the row scrolling away. Null leaves
 * rows without actions (previews).
 */
class RowActionHost(val engine: AppEngine, val scope: CoroutineScope)

/** Runs [action] on [thread] and says how it went, as the iPhone's toasts do. */
internal fun CoroutineScope.performThreadAction(context: Context, engine: AppEngine, thread: ThreadSummary, action: ThreadAction) {
    launch {
        runCatching { engine.perform(action, thread.ref) }
            .onSuccess {
                val done = when (action) {
                    ThreadAction.MarkUnread -> "Marked unread"
                    ThreadAction.Resolve -> "Resolved"
                    else -> null
                }
                done?.let { Toast.makeText(context, it, Toast.LENGTH_SHORT).show() }
            }
            .onFailure { Toast.makeText(context, it.message ?: "That didn't work. Try again.", Toast.LENGTH_LONG).show() }
    }
}

/**
 * A thread row with the iPhone's actions: swipe right to pin, swipe left to resolve, press and hold
 * for Open, Pin, Mark unread, Resolve and Copy ID. Destructive actions stay in the thread's own
 * menu. Screen readers get the same actions as custom actions.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ThreadRowActions(
    thread: ThreadSummary,
    host: RowActionHost?,
    onOpen: () -> Unit,
    tag: String,
    content: @Composable (Modifier) -> Unit,
) {
    if (host == null) {
        content(Modifier)
        return
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var menu by remember { mutableStateOf(false) }
    val appContext = context.applicationContext
    val pin = if (thread.isPinned) ThreadAction.Unpin else ThreadAction.Pin
    val resolve = if (thread.isResolved) ThreadAction.Unresolve else ThreadAction.Resolve
    fun act(action: ThreadAction) = host.scope.performThreadAction(appContext, host.engine, thread, action)
    fun copyId() {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("Thread ID", thread.ref.threadId))
        Toast.makeText(context, "Copied", Toast.LENGTH_SHORT).show()
    }
    val state = rememberSwipeToDismissBoxState()
    val colors = Weave.colors
    Box {
        SwipeToDismissBox(
            state = state,
            backgroundContent = {
                val toEnd = state.dismissDirection == SwipeToDismissBoxValue.StartToEnd
                Box(
                    Modifier.fillMaxSize().background(if (toEnd) colors.iris else colors.pass).padding(horizontal = WeaveSpacing.s6),
                    contentAlignment = if (toEnd) Alignment.CenterStart else Alignment.CenterEnd,
                ) {
                    Icon(
                        if (toEnd) Icons.Filled.Star else if (thread.isResolved) Icons.Filled.Refresh else Icons.Filled.CheckCircle,
                        contentDescription = null,
                        tint = colors.onIris,
                    )
                }
            },
            onDismiss = { value ->
                when (value) {
                    SwipeToDismissBoxValue.StartToEnd -> act(pin)
                    SwipeToDismissBoxValue.EndToStart -> act(resolve)
                    SwipeToDismissBoxValue.Settled -> Unit
                }
                scope.launch { state.reset() }
            },
        ) {
            content(
                Modifier
                    .background(colors.canvas)
                    .combinedClickable(
                        role = Role.Button,
                        onClickLabel = "Open",
                        onLongClickLabel = "More actions",
                        onClick = onOpen,
                        onLongClick = { menu = true },
                    )
                    .semantics {
                        customActions = listOf(
                            CustomAccessibilityAction(if (thread.isPinned) "Unpin" else "Pin") { act(pin); true },
                            CustomAccessibilityAction("Mark unread") { act(ThreadAction.MarkUnread); true },
                            CustomAccessibilityAction(if (thread.isResolved) "Reopen" else "Resolve") { act(resolve); true },
                            CustomAccessibilityAction("Copy ID") { copyId(); true },
                        )
                    },
            )
        }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, modifier = Modifier.testTag("$tag.menu")) {
            DropdownMenuItem(text = { Text("Open") }, onClick = { menu = false; onOpen() })
            DropdownMenuItem(text = { Text(if (thread.isPinned) "Unpin" else "Pin") }, onClick = { menu = false; act(pin) }, modifier = Modifier.testTag("rowAction.pin"))
            DropdownMenuItem(text = { Text("Mark unread") }, onClick = { menu = false; act(ThreadAction.MarkUnread) }, modifier = Modifier.testTag("rowAction.unread"))
            DropdownMenuItem(text = { Text(if (thread.isResolved) "Reopen" else "Resolve") }, onClick = { menu = false; act(resolve) }, modifier = Modifier.testTag("rowAction.resolve"))
            HorizontalDivider()
            DropdownMenuItem(text = { Text("Copy ID") }, onClick = { menu = false; copyId() }, modifier = Modifier.testTag("rowAction.copyId"))
        }
    }
}

/** A project row's press-and-hold menu: open the coordinator, see its threads, or rename it and change its icon. */
@Composable
fun ProjectRowMenu(
    project: ProjectSummary,
    expanded: Boolean,
    onDismiss: () -> Unit,
    onOpen: () -> Unit,
    onThreads: () -> Unit,
    onEdit: (() -> Unit)?,
) {
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss, modifier = Modifier.testTag("project.menu.${project.ref.projectId}")) {
        DropdownMenuItem(text = { Text("Open coordinator") }, onClick = { onDismiss(); onOpen() })
        DropdownMenuItem(text = { Text("Threads") }, onClick = { onDismiss(); onThreads() }, modifier = Modifier.testTag("projectAction.threads"))
        if (onEdit != null) {
            HorizontalDivider()
            DropdownMenuItem(text = { Text("Rename or change icon…") }, onClick = { onDismiss(); onEdit() }, modifier = Modifier.testTag("projectAction.edit"))
        }
    }
}
