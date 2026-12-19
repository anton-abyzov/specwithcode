package com.specwithcode.android.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlin.coroutines.cancellation.CancellationException
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.specwithcode.android.ui.components.Banner
import com.specwithcode.android.ui.components.StatusChip
import com.specwithcode.android.ui.components.Tone
import com.specwithcode.android.ui.components.markdown.LocalMarkdownImageLoader
import com.specwithcode.android.ui.components.markdown.MarkdownImageLoader
import com.specwithcode.android.ui.theme.Weave
import com.specwithcode.android.ui.theme.WeaveRadius
import com.specwithcode.android.ui.theme.WeaveSize
import com.specwithcode.android.ui.theme.WeaveSpacing
import com.specwithcode.sync.ChatTarget
import com.specwithcode.sync.HistoryReveal
import com.specwithcode.sync.TimelineDetail
import com.specwithcode.sync.RuntimeModeChoice
import com.specwithcode.sync.ThreadAction
import com.specwithcode.sync.ThreadRef
import com.specwithcode.sync.ThreadSummary
import com.specwithcode.sync.TranscriptRow

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    viewModel: ChatViewModel,
    thread: ThreadSummary?,
    onBack: () -> Unit,
    onOpenThread: (ThreadRef) -> Unit,
    /** Extra top bar actions, e.g. a project's coordinator switcher and settings. */
    extraActions: @Composable () -> Unit = {},
    /** Shown above the transcript, e.g. a linked project's unreachable coordinator. */
    header: @Composable () -> Unit = {},
) {
    val ui by viewModel.ui.collectAsStateWithLifecycle()
    val chat = ui.chat
    val listState = rememberLazyListState()
    // Files a reply linked to, open in the viewer: the top one shows, the ones below keep their place.
    var hostFiles by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val actions = remember(viewModel) {
        RowActions(
            onDecision = viewModel::respond,
            onAccess = viewModel::answerAccess,
            onOpenThread = onOpenThread,
            onToggleFold = viewModel::toggleFold,
            onLoadWithheld = viewModel::loadWithheld,
            onOpenLink = { url, label -> viewModel.openThreadLink(url, label, onOpenThread) },
            onOpenFile = { path -> hostFiles = hostFiles + path },
        )
    }
    // The open sheet: the model picker, its options, handoff, the increment or thread info.
    var sheet by rememberSaveable { mutableStateOf<ChatSheet?>(null) }
    val context = LocalContext.current
    // Pictures in replies load through URLs this chat's machine signs; a reconnect retries them.
    val imageLoader = remember(viewModel, chat.machineOnline) {
        MarkdownImageLoader("${viewModel.target.environmentId}-${chat.machineOnline}") { path, thumbnail -> viewModel.hostFileURL(path, thumbnail) }
    }
    var rowLimit by rememberSaveable(viewModel.target, ui.detail.rawValue) { mutableIntStateOf(TranscriptWindow.STEP) }
    val concise = ui.detail == TimelineDetail.Concise
    var reveal by remember(viewModel, HistoryReveal.scope(chat, ui.detail)) {
        mutableStateOf(if (concise) HistoryReveal() else null)
    }
    // Follow the newest row as the reply streams in and the live fold counts steps. Keyed on the
    // tail, not the row count, so opening a fold further up does not jump to the end.
    val rows = ui.rows
    val window = TranscriptWindow.shown(rows, rowLimit)
    // "Show earlier messages" sits above the rows while any are hidden.
    val leading = if (window.hidden > 0 || chat.hasMoreHistory) 1 else 0
    val lastRow = rows.lastOrNull()
    // Follow the tail only while the reader is at it (as on iPhone). Any scroll the screen did
    // not make itself (a drag, a fling, TalkBack, "Show earlier") stops following once it leaves
    // the end; reaching the very end resumes it; the reader's own message always does. Following
    // pins the end of the last row, so a reply taller than the screen stays on its newest line,
    // and a smaller viewport (the keyboard opening) pins it again.
    var following by remember { mutableStateOf(true) }
    val pinning = remember { intArrayOf(0) }
    val tailIndex by rememberUpdatedState(window.rows.lastIndex + leading)
    suspend fun pin() {
        if (tailIndex < 0) return
        pinning[0]++
        try {
            listState.scrollToItem(tailIndex, scrollOffset = Int.MAX_VALUE / 4)
        } catch (lost: CancellationException) {
            // A held drag outranks this scroll and rejects it; only our own cancellation ends
            // the caller, so the observers stay alive for the next resize or token.
            currentCoroutineContext().ensureActive()
        } finally {
            pinning[0]--
        }
    }
    LaunchedEffect(listState) {
        // Keyed on position only: a growing row changes how far is left, not where the reader is.
        snapshotFlow { listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset }.collect {
            if (!listState.canScrollForward) following = true else if (pinning[0] == 0) following = false
        }
    }
    LaunchedEffect(listState) {
        snapshotFlow { listState.layoutInfo.viewportSize }.collect { if (following) pin() }
    }
    LaunchedEffect(lastRow?.id, lastRow?.tailSignature()) {
        if (rows.isEmpty()) return@LaunchedEffect
        if (lastRow?.kind is TranscriptRow.Kind.User) following = true
        if (following) pin()
    }
    LaunchedEffect(listState, reveal) {
        listState.interactionSource.interactions.collect {
            if (it is DragInteraction.Start) reveal?.onReaderDrag()
        }
    }
    // Loading is serialized by the session. Only a completed page changes
    // the cursor; a new snapshot resets the reveal even with an identical cursor.
    LaunchedEffect(reveal, chat.historyCursor, chat.loadingEarlier, chat.isLoaded, chat.earlierError, chat.isStale) {
        val batch = reveal ?: return@LaunchedEffect
        if (!chat.isLoaded || chat.loadingEarlier || chat.isStale) return@LaunchedEffect
        val anchor = batch.anchor
        if (anchor != null && !listState.isScrollInProgress && batch.shouldRestore(rows)) {
            val index = window.rows.indexOfFirst { it.id == anchor }
            if (index >= 0) try {
                listState.scrollToItem(index + leading)
            } catch (lost: CancellationException) {
                currentCoroutineContext().ensureActive()
                batch.onReaderDrag()
            }
        }
        if (chat.hasMoreHistory && batch.more(rows, chat.historyCursor, chat.earlierError)) {
            viewModel.loadEarlier()
        } else {
            reveal = null
        }
    }
    Scaffold(
        containerColor = Weave.colors.canvas,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Weave.colors.canvas),
                navigationIcon = {
                    IconButton(onClick = onBack, modifier = Modifier.testTag("chat.back")) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                },
                title = {
                    Column(Modifier.semantics(mergeDescendants = true) {}) {
                        Text(chat.title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag("chat.title"))
                        Text(chat.subtitle, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                },
                actions = {
                    extraActions()
                    ShowMenu(ui, viewModel::setDetail, viewModel::setDetailForThisThread, viewModel::setReplyStyle)
                    if (viewModel.target is ChatTarget.Thread && thread != null) {
                        ThreadMenu(thread, viewModel::perform, showsHandoff = !viewModel.isPersonal(), onSheet = { sheet = it })
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).imePadding()) {
            header()
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                when {
                    chat.loadError != null -> Column(Modifier.padding(WeaveSpacing.gutter)) {
                        Banner(chat.loadError!!, Tone.Fail, title = "Couldn't load this chat", actionLabel = "Try again", onAction = viewModel::reload)
                    }
                    !chat.isLoaded -> Text("Loading…", color = Weave.colors.muted, modifier = Modifier.padding(WeaveSpacing.s8))
                    else -> CompositionLocalProvider(LocalMarkdownImageLoader provides imageLoader) {
                        LazyColumn(
                            state = listState,
                            modifier = Modifier.fillMaxSize().widthIn(max = WeaveSize.readableColumn).testTag("chat.transcript"),
                            contentPadding = PaddingValues(horizontal = WeaveSpacing.gutter, vertical = WeaveSpacing.s4),
                            verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s3),
                        ) {
                            if (window.hidden > 0 || chat.hasMoreHistory) {
                                item(key = "chat.showEarlier") {
                                    // Rows held on the phone first, then older pages from the machine.
                                    ShowEarlierButton(window.hidden, loading = chat.loadingEarlier, error = chat.earlierError) {
                                        following = false
                                        reveal = HistoryReveal(rows, window.hidden, if (concise) 24 else 1, chat.historyPin)
                                        rowLimit += TranscriptWindow.STEP
                                    }
                                }
                            }
                            items(window.rows, key = { it.id }) { row ->
                                ProvideAttachmentSource(viewModel.attachmentSource, chat.machineOnline) { TranscriptRowView(row, ui.busyRequests, actions, withheld = ui.withheld[row.id]) }
                            }
                        }
                    }
                }
            }
            Composer(
                ui = ui,
                onDraft = { text, edit -> viewModel.setDraft(text, edit) },
                onSend = viewModel::send,
                onStop = viewModel::stop,
                onDismissError = viewModel::dismissError,
                controls = { ComposerControls(ui, onSheet = { sheet = it }) },
                input = remember(viewModel) {
                    ComposerInputActions(
                        onAddPhotos = viewModel::addPhotos,
                        onRemovePhoto = viewModel::removePhoto,
                        onToggleDictation = viewModel::toggleDictation,
                        onDictationDenied = viewModel::dictationDenied,
                        onError = viewModel::showError,
                    )
                },
            )
        }
    }
    ChatSheets(sheet, ui, viewModel, thread, onOpenThread, context) { sheet = null }
    ChatHostFiles(viewModel, hostFiles, imageLoader, onChange = { hostFiles = it }) { url, label -> viewModel.openThreadLink(url, label, onOpenThread) }
}

/** The sheets a thread opens over its chat. */
enum class ChatSheet { ModelPicker, ModelOptions, Handoff, Increment, Info, CoordinatorModel }

/** The increment pill and the model chip, above the message box. */
@Composable
private fun RowScope.ComposerControls(ui: ChatUi, onSheet: (ChatSheet) -> Unit) {
    ui.increment?.let { progress ->
        IncrementPill(progress.settledCount, progress.tasks.size, onClick = { onSheet(ChatSheet.Increment) })
    }
    // A coordinator or Persi chat shows its model; changing it saves the project's coordinator model.
    ui.chat.coordinatorModel?.takeIf { ui.composer == null }?.let { name ->
        CoordinatorModelChip(name, canChoose = ui.chat.canEditCoordinatorModel && ui.chat.machineOnline) { onSheet(ChatSheet.CoordinatorModel) }
    }
    val composer = ui.composer
    if (composer != null && ui.showsModelOptions) {
        ModelOptionsChip(
            model = composer.chosenName ?: "Model",
            brand = composer.chosenBrand,
            traits = composer.chosenTraits,
            runtimeMode = composer.thread?.runtimeMode,
            canChooseModel = composer.canChooseModel,
            hasPendingChanges = composer.hasPendingChanges,
            hasPendingModel = composer.draft.pick != null,
            onChooseModel = { onSheet(ChatSheet.ModelPicker) },
            onOptions = { onSheet(ChatSheet.ModelOptions) },
        )
    }
}

@Composable
private fun ChatSheets(
    sheet: ChatSheet?,
    ui: ChatUi,
    viewModel: ChatViewModel,
    thread: ThreadSummary?,
    onOpenThread: (ThreadRef) -> Unit,
    context: android.content.Context,
    onDismiss: () -> Unit,
) {
    val ref = (viewModel.target as? ChatTarget.Thread)?.thread
    val composer = ui.composer
    when (sheet) {
        ChatSheet.ModelPicker -> if (composer != null) ModelPickerSheet(
            models = composer.choices,
            selectedId = composer.chosenId,
            recentIds = ui.recentModelIds,
            onPick = viewModel::setModel,
            onDismiss = onDismiss,
            unlisted = composer.unlisted,
            onDropPick = viewModel::dropModelPick,
            machine = ui.chat.machineLabel.ifEmpty { null },
        ) else onDismiss()
        ChatSheet.ModelOptions -> if (composer != null) ModelOptionsSheet(
            model = composer.chosenName ?: "Model",
            traits = composer.chosenTraits,
            runtimeMode = composer.thread?.runtimeMode,
            onSet = viewModel::setOption,
            onAccess = viewModel::setAccess,
            onDismiss = onDismiss,
        ) else onDismiss()
        ChatSheet.CoordinatorModel -> CoordinatorModelSheet(viewModel, ui.chat.machineLabel.ifEmpty { null }, onDismiss)
        ChatSheet.Handoff -> if (ref != null) HandoffSheet(viewModel.engine, ref, viewModel.isSample, onOpenThread, onDismiss) else onDismiss()
        ChatSheet.Increment -> IncrementSheet(viewModel.engine, viewModel.target, ui.chat.machineLabel.ifEmpty { null }, onDismiss)
        ChatSheet.Info -> if (ref != null) ThreadInfoSheet(
            thread = ref,
            summary = thread,
            machine = ui.chat.machineLabel.ifEmpty { null },
            onCopyId = { id ->
                context.getSystemService(android.content.ClipboardManager::class.java)
                    ?.setPrimaryClip(android.content.ClipData.newPlainText("Thread ID", id))
            },
            onDismiss = onDismiss,
        ) else onDismiss()
        null -> Unit
    }
}

@Composable
private fun ShowEarlierButton(hidden: Int, loading: Boolean = false, error: String? = null, onClick: () -> Unit) {
    androidx.compose.foundation.layout.Column(Modifier.fillMaxWidth()) {
        error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted, modifier = Modifier.testTag("chat.earlierError")) }
        TextButton(
            onClick = onClick,
            enabled = !loading,
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = WeaveSize.minTap)
                .semantics { stateDescription = if (hidden > 0) "$hidden earlier messages" else "Older messages on the machine" }
                .testTag("chat.showEarlier"),
        ) {
            Text(if (loading) "Loading earlier messages…" else "Show earlier messages", style = MaterialTheme.typography.bodyMedium, color = Weave.colors.muted)
        }
    }
}

/** What changes at the tail as it grows in place: a streaming reply's length, a fold's count and state. */
internal fun TranscriptRow.tailSignature(): Int = when (val kind = kind) {
    is TranscriptRow.Kind.Assistant -> kind.markdown.length
    is TranscriptRow.Kind.Fold -> listOf(kind.summary, kind.expanded, kind.running, kind.failures).hashCode()
    is TranscriptRow.Kind.Tool -> kind.status.ordinal
    else -> 0
}

@Composable
private fun ThreadMenu(thread: ThreadSummary, onAction: (ThreadAction) -> Unit, showsHandoff: Boolean, onSheet: (ChatSheet) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var renaming by rememberSaveable { mutableStateOf(false) }
    var archiving by remember { mutableStateOf(false) }
    var modes by remember { mutableStateOf(false) }
    IconButton(onClick = { open = true }, modifier = Modifier.testTag("chat.menu")) {
        Icon(Icons.Filled.MoreVert, contentDescription = "Thread actions")
    }
    DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
        MenuItem(if (thread.isPinned) "Unpin" else "Pin", "chat.menu.pin") {
            open = false
            onAction(if (thread.isPinned) ThreadAction.Unpin else ThreadAction.Pin)
        }
        MenuItem(if (thread.isResolved) "Mark unresolved" else "Mark resolved", "chat.menu.resolve") {
            open = false
            onAction(if (thread.isResolved) ThreadAction.Unresolve else ThreadAction.Resolve)
        }
        MenuItem("Rename", "chat.menu.rename") { open = false; renaming = true }
        MenuItem("Change runtime mode", "chat.menu.mode") { open = false; modes = true }
        MenuItem("Mark unread", "chat.menu.unread") { open = false; onAction(ThreadAction.MarkUnread) }
        HorizontalDivider()
        if (showsHandoff) MenuItem("Check handoff options…", "chat.menu.handoff") { open = false; onSheet(ChatSheet.Handoff) }
        MenuItem("SpecWeave increment", "chat.menu.increment") { open = false; onSheet(ChatSheet.Increment) }
        MenuItem("Thread info", "chat.menu.info") { open = false; onSheet(ChatSheet.Info) }
        HorizontalDivider()
        MenuItem("Archive", "chat.menu.archive") { open = false; archiving = true }
    }
    if (renaming) {
        var title by rememberSaveable { mutableStateOf(thread.title) }
        AlertDialog(
            onDismissRequest = { renaming = false },
            title = { Text("Rename thread") },
            text = { OutlinedTextField(title, { title = it }, singleLine = true, label = { Text("Name") }, modifier = Modifier.testTag("rename.input")) },
            confirmButton = {
                TextButton(onClick = { renaming = false; onAction(ThreadAction.Rename(title)) }, enabled = title.isNotBlank()) { Text("Save") }
            },
            dismissButton = { TextButton(onClick = { renaming = false }) { Text("Cancel") } },
        )
    }
    if (modes) {
        AlertDialog(
            onDismissRequest = { modes = false },
            title = { Text("Runtime mode") },
            text = {
                Column {
                    Text("Takes effect on the next turn.", style = MaterialTheme.typography.bodySmall, color = Weave.colors.muted)
                    for (mode in RuntimeModeChoice.entries) {
                        TextButton(onClick = { modes = false; onAction(ThreadAction.SetRuntimeMode(mode)) }, modifier = Modifier.fillMaxWidth()) {
                            Text(mode.label, modifier = Modifier.fillMaxWidth())
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { modes = false }) { Text("Cancel") } },
        )
    }
    if (archiving) {
        AlertDialog(
            onDismissRequest = { archiving = false },
            title = { Text("Archive this thread?") },
            text = { Text("It leaves your lists. You can find it again on your computer.") },
            confirmButton = { TextButton(onClick = { archiving = false; onAction(ThreadAction.Archive) }) { Text("Archive") } },
            dismissButton = { TextButton(onClick = { archiving = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun MenuItem(label: String, tag: String, onClick: () -> Unit) {
    DropdownMenuItem(text = { Text(label) }, onClick = onClick, modifier = Modifier.testTag(tag))
}

/**
 * Keeps the composer field and the view model's draft in step. The field numbers its edits; a
 * draft is shown only when it includes the latest one, so a late snapshot (a typing echo, or a
 * dictation write collected before newer typing) never overwrites what the person typed since.
 */
internal class FieldDraftSync(private var edits: Long) {
    /** The text the field should now show for this draft, or null to leave the field as it is. */
    fun reconcile(fieldText: String, draft: String, draftEdit: Long): String? {
        if (draftEdit < edits || draft == fieldText) return null
        edits = draftEdit
        return draft
    }

    /** Numbers a new edit of the field. */
    fun nextEdit(): Long = ++edits
}

/** The message box with Attach, the mic, send and stop. */
@Composable
fun Composer(
    ui: ChatUi,
    onDraft: (String, Long) -> Unit,
    onSend: () -> Unit,
    onStop: () -> Unit,
    onDismissError: () -> Unit,
    /** The increment pill and model chip, beside the plan chip. */
    controls: @Composable RowScope.() -> Unit = {},
    input: ComposerInputActions = ComposerInputActions(),
) {
    val colors = Weave.colors
    val chat = ui.chat
    val context = androidx.compose.ui.platform.LocalContext.current
    // The field's own value, for the cursor dictation writes at. Replaced only when the draft
    // changes from elsewhere (dictation, a failed send), so typing keeps its IME composition. The
    // cursor stays where it was, as on the iPhone, so dictating in parts continues in place.
    var field by remember { mutableStateOf(TextFieldValue(ui.draft, TextRange(ui.draft.length))) }
    // Every edit is numbered and the view model reports the last one its draft includes, so a
    // draft that predates newer typing is skipped and nothing typed is lost.
    val sync = remember { FieldDraftSync(ui.draftEdit) }
    sync.reconcile(field.text, ui.draft, ui.draftEdit)?.let { text ->
        field = TextFieldValue(text, TextRange(field.selection.max.coerceAtMost(text.length)))
    }
    Column(
        Modifier
            .fillMaxWidth()
            .background(colors.canvas)
            .navigationBarsPadding()
            .padding(horizontal = WeaveSpacing.gutter, vertical = WeaveSpacing.s2),
        verticalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
    ) {
        ui.notice?.let { notice ->
            val denied = ui.error == null && ui.microphoneDenied
            Banner(
                notice,
                if (ui.noticeDismissable || chat.lastError != null) Tone.Fail else Tone.Warn,
                Modifier.testTag("composer.notice"),
                actionLabel = when {
                    denied -> "Open settings"
                    ui.noticeDismissable -> "Dismiss"
                    else -> null
                },
                onAction = when {
                    denied -> { { onDismissError(); openAppSettings(context) } }
                    ui.noticeDismissable -> onDismissError
                    else -> null
                },
            )
        }
        if (ui.photos.isNotEmpty() || ui.preparingPhotos > 0) {
            ComposerPhotoStrip(ui.photos, ui.preparingPhotos, input.onRemovePhoto)
        }
        // Scrolls sideways when the pill, the model chip and the plan chip do not fit.
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(WeaveSpacing.s2),
        ) {
            controls()
            chat.plan?.let { plan ->
                StatusChip("Plan ${plan.completed} of ${plan.total}", if (plan.completed == plan.total) Tone.Pass else Tone.Accent)
            }
        }
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(26.dp))
                .background(colors.panel)
                .border(0.5.dp, colors.line, RoundedCornerShape(26.dp))
                .padding(start = WeaveSpacing.s1, end = WeaveSpacing.s1),
            verticalAlignment = Alignment.Bottom,
        ) {
            AttachButton(enabled = ui.canCompose && !ui.sending, actions = input)
            TextField(
                value = field,
                onValueChange = {
                    if (it.text != field.text) onDraft(it.text, sync.nextEdit())
                    field = it
                },
                modifier = Modifier.weight(1f).heightIn(min = 52.dp).testTag("composer.input"),
                placeholder = { Text(chat.sendBlockedReason?.let { "Sending is paused" } ?: if (ui.isDictating) "Listening…" else ui.composerHint) },
                enabled = chat.sendBlockedReason == null && chat.loadError == null,
                maxLines = 6,
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = colors.panel,
                    unfocusedContainerColor = colors.panel,
                    disabledContainerColor = colors.panel,
                    focusedIndicatorColor = androidx.compose.ui.graphics.Color.Transparent,
                    unfocusedIndicatorColor = androidx.compose.ui.graphics.Color.Transparent,
                    disabledIndicatorColor = androidx.compose.ui.graphics.Color.Transparent,
                ),
            )
            MicButton(enabled = ui.canCompose, dictating = ui.isDictating, cursor = { field.selection.max }, actions = input)
            if (ui.showsStop) {
                FilledIconButton(
                    onClick = onStop,
                    enabled = ui.canStop,
                    modifier = Modifier.padding(bottom = 4.dp).size(WeaveSize.minTap).testTag("composer.stop"),
                    colors = IconButtonDefaults.filledIconButtonColors(containerColor = colors.ink, contentColor = colors.panel),
                ) {
                    Box(Modifier.size(14.dp).clip(RoundedCornerShape(3.dp)).background(colors.panel).semantics { contentDescription = "Stop" })
                }
            }
            FilledIconButton(
                onClick = {
                    // Empty the field with the send, so a keystroke landing before the view
                    // model's clear starts a new draft instead of extending the sent one.
                    if (ui.canSend) field = TextFieldValue("")
                    onSend()
                },
                enabled = ui.canSend,
                modifier = Modifier.padding(bottom = 4.dp).size(WeaveSize.minTap).testTag("composer.send"),
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = if (chat.isRunning) "Queue message" else "Send")
            }
        }
    }
}

@Composable
internal fun PrimaryWideButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Button(onClick = onClick, enabled = enabled, modifier = modifier.fillMaxWidth().heightIn(min = WeaveSize.minTap), shape = RoundedCornerShape(WeaveRadius.lg)) {
        Text(label)
    }
}
