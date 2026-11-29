package com.specwithcode.android.ui.chat

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.specwithcode.sync.AccessAnswer
import com.specwithcode.sync.AccessRequestRow
import com.specwithcode.sync.AppModel
import com.specwithcode.sync.ApprovalDecision
import com.specwithcode.sync.ChatSession
import com.specwithcode.sync.ChatState
import com.specwithcode.sync.ChatTarget
import com.specwithcode.android.app.InMemorySettingsStore
import com.specwithcode.android.app.TimelineDetailPrefs
import com.specwithcode.android.app.TimelineDetailState
import com.specwithcode.sync.OutgoingImage
import com.specwithcode.sync.ProjectReplyStyle
import com.specwithcode.sync.ReplyStyle
import com.specwithcode.sync.ThreadAction
import com.specwithcode.sync.TimelineDetail
import com.specwithcode.sync.TranscriptFolding
import com.specwithcode.sync.TranscriptAttachment
import com.specwithcode.sync.TranscriptRow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.Job
import kotlin.coroutines.cancellation.CancellationException
import com.specwithcode.android.ui.components.markdown.MarkdownThreadLink
import com.specwithcode.sync.ThreadRef
import com.specwithcode.sync.openThreadLink

/** What the chat screen draws. */
data class ChatUi(
    val chat: ChatState,
    val draft: String = "",
    /** Bumped whenever the draft is set by something other than typing: a send, a failed send, dictation. */
    val draftRevision: Int = 0,
    /** Approval and access requests with an answer on its way. */
    val busyRequests: Set<String> = emptySet(),
    /** The last action that failed, shown above the composer. */
    val error: String? = null,
    val sending: Boolean = false,
    /** The rows drawn: [chat]'s rows folded to [detail]. */
    val rows: List<TranscriptRow> = chat.rows,
    /** The Show level this chat uses: its own, else this phone's default. */
    val detail: TimelineDetail = TimelineDetail.Default,
    /** This chat has its own Show level ("This thread"). */
    val ownDetail: Boolean = false,
    /** The level every other thread shows. */
    val defaultDetail: TimelineDetail = TimelineDetail.Default,
    /** How the project's agents reply; null when the chat has no project or its machine has not said. */
    val replyStyle: ProjectReplyStyle? = null,
    /** A reply style change is on its way. */
    val savingReplyStyle: Boolean = false,
    /** Photos waiting to be sent, above the composer. */
    val photos: List<OutgoingImage> = emptyList(),
    /** Photos still being prepared; Send waits for them. */
    val preparingPhotos: Int = 0,
    val dictation: SpeechDictation.Phase = SpeechDictation.Phase.Idle,
    /** Why dictation stopped or could not start. */
    val dictationError: String? = null,
    /** Dictation is off because the microphone permission was refused: the notice offers Settings. */
    val microphoneDenied: Boolean = false,
) {
    /** Send is on when there is text or a photo, nothing is still being prepared, and the chat takes messages. */
    val canSend: Boolean
        get() = (draft.isNotBlank() || photos.isNotEmpty()) && preparingPhotos == 0 &&
            chat.sendBlockedReason == null && !sending && chat.loadError == null

    /** Attach and the mic are on when the chat takes messages. */
    val canCompose: Boolean get() = chat.sendBlockedReason == null && chat.loadError == null

    val isDictating: Boolean get() = dictation != SpeechDictation.Phase.Idle

    /** Stop shows while a run is active; it is off while the content is stale. */
    val showsStop: Boolean get() = chat.isRunning
    val canStop: Boolean get() = chat.isRunning && !chat.isStale

    /** The line above the composer: an error first, then why sending is blocked. */
    val notice: String? get() = error ?: dictationError ?: chat.lastError ?: chat.sendBlockedReason

    /** The notice is one the person can dismiss. */
    val noticeDismissable: Boolean get() = error != null || dictationError != null

    val composerHint: String
        get() = when {
            chat.queuedCount > 0 -> "${chat.queuedCount} queued · add another message"
            chat.isRunning -> "Message (queues after this run)"
            else -> "Message"
        }
}

/**
 * One open conversation. Opens its [ChatSession] for as long as the screen lives and turns
 * composer and card actions into engine calls.
 */
class ChatViewModel(
    private val model: AppModel,
    val target: ChatTarget,
    /** The Show levels; tests pass their own, the app passes the one Settings uses. */
    private val detailPrefs: TimelineDetailPrefs = TimelineDetailPrefs(InMemorySettingsStore()),
    /** The recognizer behind the mic; the app passes Android's, tests a fake. */
    speech: () -> SpeechEngine = { UnavailableSpeechEngine },
) : ViewModel() {
    private val session: ChatSession = model.session(target)
    private val local = MutableStateFlow(Local())

    /** Where this chat's own Show level is saved. */
    val detailKey: String = TimelineDetailPrefs.key(target)

    private data class Local(
        val draft: String = "",
        val draftRevision: Int = 0,
        val busy: Set<String> = emptySet(),
        val error: String? = null,
        val sending: Boolean = false,
        /** Fold rows the person opened. View state only. */
        val expandedFolds: Set<String> = emptySet(),
        val savingReplyStyle: Boolean = false,
        val photos: List<OutgoingImage> = emptyList(),
        val preparingPhotos: Int = 0,
    )

    private val dictation = SpeechDictation(viewModelScope, makeEngine = speech)
    private val draftForDictation = DictationDraft({ local.value.draft }, { text -> local.update { it.copy(draft = text, draftRevision = it.draftRevision + 1) } })
    private val dictationState = combine(dictation.phase, dictation.error) { phase, error -> phase to error }

    private val replyStyle = model.state.map { it.projectOf(target)?.let(it::replyStyle) }.distinctUntilChanged()

    val ui: StateFlow<ChatUi> = combine(session.state, local, detailPrefs.state, replyStyle, dictationState, ::build)
        .stateIn(viewModelScope, SharingStarted.Eagerly, current())

    private fun build(
        chat: ChatState,
        l: Local,
        details: TimelineDetailState,
        style: ProjectReplyStyle?,
        speech: Pair<SpeechDictation.Phase, String?> = dictation.phase.value to dictation.error.value,
    ): ChatUi {
        val detail = details.level(detailKey)
        // Content from the cache is not running, whatever its last run said.
        val running = chat.isRunning && !chat.isStale
        return ChatUi(
            chat = chat,
            draft = l.draft,
            draftRevision = l.draftRevision,
            busyRequests = l.busy,
            error = l.error,
            sending = l.sending,
            rows = TranscriptFolding.rows(chat.rows, detail, running, l.expandedFolds),
            detail = detail,
            ownDetail = details.hasOwn(detailKey),
            defaultDetail = details.default,
            replyStyle = style,
            savingReplyStyle = l.savingReplyStyle,
            photos = l.photos,
            preparingPhotos = l.preparingPhotos,
            dictation = speech.first,
            dictationError = speech.second,
            microphoneDenied = speech.second != null && dictation.deniedMicrophone,
        )
    }

    /** The state right now, without waiting for [ui] to catch up. */
    private fun current(): ChatUi = build(session.value, local.value, detailPrefs.value, model.value.projectOf(target)?.let(model.value::replyStyle))

    /** Signs a URL for one of this chat's attachments on its machine; null when it can't be reached. */
    val attachmentSource: suspend (TranscriptAttachment) -> String? = { model.engine.attachmentURL(it, target.environmentId) }

    /** Opens a fold row, or closes it when open. */
    fun toggleFold(id: String) = local.update {
        it.copy(expandedFolds = if (id in it.expandedFolds) it.expandedFolds - id else it.expandedFolds + id)
    }

    /**
     * Picks a Show level. With "This thread" chosen it becomes this chat's own level; with
     * "Every thread" it becomes the default and this chat follows it.
     */
    fun setDetail(detail: TimelineDetail) {
        if (detailPrefs.value.hasOwn(detailKey)) detailPrefs.setThread(detailKey, detail) else detailPrefs.setDefault(detail)
    }

    /** "This thread" pins the level shown now to this chat; "Every thread" drops its own level. */
    fun setDetailForThisThread(thisThread: Boolean) {
        if (thisThread) detailPrefs.setThread(detailKey, detailPrefs.value.level(detailKey)) else detailPrefs.setThread(detailKey, null)
    }

    /** Changes how the project's agents reply, on its machine. A refusal shows above the composer. */
    fun setReplyStyle(style: ReplyStyle) {
        val shown = current().replyStyle ?: return
        if (shown.style == style && shown.isProjectOwn) return
        if (local.value.savingReplyStyle) return
        if (!shown.canChange) {
            local.update { it.copy(error = shown.readOnlyReason ?: "How agents reply can't be changed from this phone.") }
            return
        }
        local.update { it.copy(savingReplyStyle = true, error = null) }
        viewModelScope.launch {
            try {
                model.engine.setReplyStyle(style, shown.project)
                local.update { it.copy(savingReplyStyle = false) }
            } catch (error: Exception) {
                local.update { it.copy(savingReplyStyle = false, error = error.readable()) }
            }
        }
    }

    init {
        model.openSession(session)
        addCloseable { model.closeSession(session) }
        addCloseable { dictation.stop() }
    }

    fun setDraft(text: String) = local.update { it.copy(draft = text, error = null) }

    fun dismissError() {
        local.update { it.copy(error = null) }
        dictation.clearError()
    }

    /** Shows [message] above the composer, as a failed action does. */
    fun showError(message: String) = local.update { it.copy(error = message) }

    /**
     * Prepares picked or captured photos, each with its 1-based position among the photos
     * waiting, and adds them in order. [failed] counts photos that could not even be opened.
     */
    fun addPhotos(loaders: List<suspend (index: Int) -> OutgoingImage>, failed: Int = 0) {
        if (failed > 0) {
            local.update { it.copy(error = if (failed == 1) "A photo could not be loaded. Try again." else "$failed photos could not be loaded. Try again.") }
        }
        if (loaders.isEmpty()) return
        val first = local.value.photos.size + local.value.preparingPhotos
        local.update { it.copy(preparingPhotos = it.preparingPhotos + loaders.size) }
        viewModelScope.launch {
            for ((offset, load) in loaders.withIndex()) {
                val result = runCatching { load(first + offset + 1) }
                local.update { state ->
                    val photo = result.getOrNull()
                    state.copy(
                        preparingPhotos = (state.preparingPhotos - 1).coerceAtLeast(0),
                        photos = if (photo != null) state.photos + photo else state.photos,
                        error = result.exceptionOrNull()?.let { e -> if (e is kotlinx.coroutines.CancellationException) state.error else e.readable() } ?: state.error,
                    )
                }
                result.exceptionOrNull()?.let { if (it is kotlinx.coroutines.CancellationException) throw it }
            }
        }
    }

    fun removePhoto(id: String) = local.update { state -> state.copy(photos = state.photos.filterNot { it.id == id }) }

    /** Starts or stops the mic. [cursor] is where the words go, in UTF-16 offsets; null puts them at the end. */
    fun toggleDictation(cursor: Int?) {
        local.update { it.copy(error = null) }
        dictation.toggle(language = "", draft = draftForDictation, cursor = cursor)
    }

    /** The microphone permission was refused. */
    fun dictationDenied() = dictation.denied()

    /** Sends the draft and the photos. On failure both come back so nothing is lost. */
    fun send() {
        val current = current()
        if (!current.canSend) return
        dictation.stop()
        val text = current().draft.trim()
        val images = local.value.photos
        local.update { it.copy(draft = "", draftRevision = it.draftRevision + 1, photos = emptyList(), sending = true, error = null) }
        viewModelScope.launch {
            try {
                model.engine.send(text, images, target)
                local.update { it.copy(sending = false) }
            } catch (error: Exception) {
                local.update {
                    it.copy(
                        sending = false,
                        error = error.readable(),
                        draftRevision = it.draftRevision + 1,
                        draft = when {
                            it.draft.isEmpty() -> text
                            text.isEmpty() -> it.draft
                            else -> "$text\n${it.draft}"
                        },
                        // Photos added while the upload ran stay, after the ones that failed to send.
                        photos = images + it.photos,
                    )
                }
            }
        }
    }

    fun stop() = run { model.engine.stop(target) }

    fun respond(requestId: String, decision: ApprovalDecision) = busy(requestId) {
        model.engine.respond(requestId, target, decision)
    }

    fun answerAccess(request: AccessRequestRow, answer: AccessAnswer) = busy(request.itemId) {
        model.engine.answerAccess(request, target, answer)
    }

    /** Pin, resolve, rename, archive or change the runtime mode of this thread. */
    fun perform(action: ThreadAction) {
        val thread = (target as? ChatTarget.Thread)?.thread ?: return
        run { model.engine.perform(action, thread) }
    }

    fun reload() = model.engine.reload(session)

    /** A URL this chat's machine signs for a picture a reply names by absolute path. */
    suspend fun hostFileURL(path: String, thumbnail: Boolean): String? = model.engine.hostFileURL(path, thumbnail, target)

    private var openingLink: Job? = null

    /**
     * Opens a `studio://thread/...` link from a reply: the thread it names on its machine, then by
     * title or the link's label in [markdown]. A link that cannot open shows why above the composer.
     * A new tap replaces one still resolving.
     */
    fun openThreadLink(url: String, markdown: String?, onOpen: (ThreadRef) -> Unit) {
        val route = MarkdownThreadLink.route(url)
        if (route == null) {
            local.update { it.copy(error = "This thread link is invalid.") }
            return
        }
        val label = markdown?.let { MarkdownThreadLink.label(url, it) }
        openingLink?.cancel()
        openingLink = viewModelScope.launch {
            try {
                val ref = model.openThreadLink(route.threadId, route.environmentId, route.threadIds, route.title, label, origin = target.environmentId)
                onOpen(ref)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                local.update { it.copy(error = error.readable()) }
            }
        }
    }

    private fun run(block: suspend () -> Unit) {
        viewModelScope.launch {
            try {
                block()
            } catch (error: Exception) {
                local.update { it.copy(error = error.readable()) }
            }
        }
    }

    private fun busy(id: String, block: suspend () -> Unit) {
        if (id in local.value.busy) return
        local.update { it.copy(busy = it.busy + id, error = null) }
        viewModelScope.launch {
            try {
                block()
                local.update { it.copy(busy = it.busy - id) }
            } catch (error: Exception) {
                local.update { it.copy(busy = it.busy - id, error = error.readable()) }
            }
        }
    }
}

internal fun Throwable.readable(): String = message?.takeIf { it.isNotBlank() } ?: "Something went wrong. Try again."
