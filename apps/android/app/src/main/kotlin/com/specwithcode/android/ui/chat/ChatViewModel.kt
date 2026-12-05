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
import com.specwithcode.android.app.RecentModels
import com.specwithcode.sync.ComposerModel
import com.specwithcode.sync.IncrementRead
import com.specwithcode.sync.IncrementProgress
import com.specwithcode.sync.IncrementRules
import com.specwithcode.sync.ModelChoice
import com.specwithcode.sync.ModelDraft
import com.specwithcode.sync.RuntimeModeChoice
import com.specwithcode.sync.ThreadSummary
import com.specwithcode.sync.WithheldOutput
import com.specwithcode.wire.ModelOption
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
import kotlinx.coroutines.flow.collectLatest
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
    /** The last field edit [draft] includes, so the field can tell a stale draft from a newer one. */
    val draftEdit: Long = 0,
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
    /** The model chip and picker; null for a coordinator or Percy chat. */
    val composer: ComposerModel? = null,
    /** Models picked on this phone, newest first. */
    val recentModelIds: List<String> = emptyList(),
    /** The bound SpecWeave increment, for the pill; null until read or when none is bound. */
    val increment: IncrementProgress? = null,
    /** Withheld tool output asked for, by row id. */
    val withheld: Map<String, WithheldView> = emptyMap(),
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
    /** Whether the model chip shows above the composer. */
    val showsModelOptions: Boolean get() = composer?.showsOptions(chat.sendBlockedReason != null) == true && chat.machineOnline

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

/** A withheld tool output the person asked to see. */
sealed interface WithheldView {
    data object Loading : WithheldView
    data class Loaded(val text: String) : WithheldView
    data class Failed(val message: String) : WithheldView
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
    /** Models picked on this phone; the app passes the one it saves. */
    private val recentModels: RecentModels = RecentModels(InMemorySettingsStore()),
    /** The recognizer behind the mic; the app passes Android's, tests a fake. */
    speech: () -> SpeechEngine = { UnavailableSpeechEngine },
    /** The mic's language from Settings, read at each start; "" follows the phone. */
    private val dictationLanguage: () -> String = { "" },
) : ViewModel() {
    private val session: ChatSession = model.session(target)
    private val local = MutableStateFlow(Local())

    /** Where this chat's own Show level is saved. */
    val detailKey: String = TimelineDetailPrefs.key(target)

    private data class Local(
        val draft: String = "",
        val draftEdit: Long = 0,
        val busy: Set<String> = emptySet(),
        val error: String? = null,
        val sending: Boolean = false,
        /** Fold rows the person opened. View state only. */
        val expandedFolds: Set<String> = emptySet(),
        val savingReplyStyle: Boolean = false,
        val modelDraft: ModelDraft = ModelDraft(),
        val increment: IncrementProgress? = null,
        val withheld: Map<String, WithheldView> = emptyMap(),
        val photos: List<OutgoingImage> = emptyList(),
        val preparingPhotos: Int = 0,
    )

    private val dictation = SpeechDictation(viewModelScope, makeEngine = speech)
    private val draftForDictation = DictationDraft({ local.value.draft }, { text -> local.update { it.copy(draft = text) } })
    private val dictationState = combine(dictation.phase, dictation.error) { phase, error -> phase to error }

    /** The thread this chat shows and its machine's models; null for a coordinator or Percy chat. */
    private data class ThreadModels(val thread: ThreadSummary?, val choices: List<ModelChoice>)

    private val threadRef = (target as? ChatTarget.Thread)?.thread

    private fun threadModels(state: com.specwithcode.sync.AppState): ThreadModels? =
        threadRef?.let { ThreadModels(state.thread(it), state.modelChoices[it.environmentId].orEmpty()) }

    private data class Extras(val style: ProjectReplyStyle?, val models: ThreadModels?, val recent: List<String>)

    private val replyStyle = model.state.map { it.projectOf(target)?.let(it::replyStyle) }.distinctUntilChanged()

    private val extras = combine(replyStyle, model.state.map(::threadModels).distinctUntilChanged(), recentModels.ids, ::Extras)

    private class FoldMemo(
        val source: List<TranscriptRow>,
        val detail: TimelineDetail,
        val running: Boolean,
        val expanded: Set<String>,
        val folded: List<TranscriptRow>,
    )

    @Volatile
    private var foldMemo: FoldMemo? = null

    private fun foldedRows(
        source: List<TranscriptRow>,
        detail: TimelineDetail,
        running: Boolean,
        expanded: Set<String>,
    ): List<TranscriptRow> {
        val cached = foldMemo
        if (cached != null &&
            cached.source === source &&
            cached.detail == detail &&
            cached.running == running &&
            cached.expanded == expanded
        ) {
            return cached.folded
        }
        val folded = TranscriptFolding.rows(source, detail, running, expanded)
        foldMemo = FoldMemo(source, detail, running, expanded, folded)
        return folded
    }

    val ui: StateFlow<ChatUi> = combine(session.state, local, detailPrefs.state, extras, dictationState, ::build)
        .stateIn(viewModelScope, SharingStarted.Eagerly, current())

    private fun build(
        chat: ChatState,
        l: Local,
        details: TimelineDetailState,
        extras: Extras,
        speech: Pair<SpeechDictation.Phase, String?> = dictation.phase.value to dictation.error.value,
    ): ChatUi {
        val style = extras.style
        val detail = details.level(detailKey)
        // Content from the cache is not running, whatever its last run said.
        val running = chat.isRunning && !chat.isStale
        return ChatUi(
            chat = chat,
            draft = l.draft,
            draftEdit = l.draftEdit,
            busyRequests = l.busy,
            error = l.error,
            sending = l.sending,
            rows = foldedRows(chat.rows, detail, running, l.expandedFolds),
            detail = detail,
            ownDetail = details.hasOwn(detailKey),
            defaultDetail = details.default,
            replyStyle = style,
            savingReplyStyle = l.savingReplyStyle,
            composer = extras.models?.let { ComposerModel(it.thread, it.choices, l.modelDraft) },
            recentModelIds = extras.recent,
            increment = l.increment,
            withheld = l.withheld,
            photos = l.photos,
            preparingPhotos = l.preparingPhotos,
            dictation = speech.first,
            dictationError = speech.second,
            microphoneDenied = speech.second != null && dictation.deniedMicrophone,
        )
    }

    /** The state right now, without waiting for [ui] to catch up. */
    private fun current(): ChatUi = build(
        session.value,
        local.value,
        detailPrefs.value,
        Extras(model.value.projectOf(target)?.let(model.value::replyStyle), threadModels(model.value), recentModels.ids.value),
    )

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
        // The pill rereads as runs start and stop and as the machine comes and goes.
        if (IncrementRules.showsIncrement(target)) {
            viewModelScope.launch {
                session.state.map { it.isRunning to it.machineOnline }.distinctUntilChanged().collectLatest { (_, online) ->
                    if (online) refreshIncrement()
                }
            }
        }
    }

    /** Reads the bound increment for the pill. A failure leaves the last one shown; the sheet says why. */
    private suspend fun refreshIncrement() {
        val read = try {
            model.engine.incrementProgress(target)
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            return
        }
        local.update { it.copy(increment = (read as? IncrementRead.Bound)?.progress) }
    }

    /** The engine, for sheets that read and act on their own (handoff, increment). */
    val engine get() = model.engine

    /** Sample data: a handoff only simulates its continuation. */
    val isSample: Boolean get() = model.engine is com.specwithcode.sync.FixtureEngine

    /** A Percy thread stays on its machine, so it offers no handoff. */
    fun isPersonal(): Boolean {
        val ref = threadRef ?: return false
        val state = model.value
        return state.thread(ref)?.projectRef?.let(state::project)?.kind == com.specwithcode.sync.ProjectKind.Personal
    }

    // Model and options

    private fun composer(): ComposerModel? = current().composer

    /** Picks the model the next message runs on. */
    fun setModel(choice: ModelChoice) {
        val composer = composer() ?: return
        recentModels.remember(choice.id)
        local.update { it.copy(modelDraft = ComposerModel(composer.thread, composer.choices, it.modelDraft).settingModel(choice)) }
    }

    /** Sets one of the next model's options, sent with the next message. */
    fun setOption(id: String, value: ModelOption.Value) {
        val composer = composer() ?: return
        local.update { it.copy(modelDraft = ComposerModel(composer.thread, composer.choices, it.modelDraft).settingOption(id, value)) }
    }

    /** Drops the unsent pick; the next message runs on the model under it. */
    fun dropModelPick() = local.update { it.copy(modelDraft = it.modelDraft.copy(pick = null, options = emptyList())) }

    /** Changes the thread's access (runtime mode) on its machine. */
    fun setAccess(mode: RuntimeModeChoice) {
        val composer = composer() ?: return
        if (composer.thread?.runtimeMode == mode) return
        perform(ThreadAction.SetRuntimeMode(mode))
    }

    // Withheld output

    /** Fetches a tool output the machine left out of the transcript. */
    fun loadWithheld(rowId: String, output: WithheldOutput) {
        if (local.value.withheld[rowId] == WithheldView.Loading) return
        local.update { it.copy(withheld = it.withheld + (rowId to WithheldView.Loading)) }
        viewModelScope.launch {
            val view = try {
                WithheldView.Loaded(model.engine.withheldOutput(target, output))
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                WithheldView.Failed(error.readable())
            }
            local.update { it.copy(withheld = it.withheld + (rowId to view)) }
        }
    }

    /** The person typed [text]; [edit] numbers the field's edits so the field can skip drafts older than its own. */
    fun setDraft(text: String, edit: Long = -1) = local.update {
        it.copy(draft = text, error = null, draftEdit = if (edit >= 0) edit else it.draftEdit)
    }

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
        dictation.toggle(language = dictationLanguage(), draft = draftForDictation, cursor = cursor)
    }

    /** The microphone permission was refused. */
    fun dictationDenied() = dictation.denied()

    private var sendCount = 0L

    /**
     * Sends the draft, the photos, and the model and options picked here. On failure all of them
     * come back so nothing chosen is lost.
     */
    fun send() {
        val current = current()
        if (!current.canSend) return
        dictation.stop()
        val text = current.draft.trim()
        val images = local.value.photos
        val sendId = ++sendCount
        val outgoing = current.composer?.sending(sendId)
        local.update {
            it.copy(draft = "", photos = emptyList(), sending = true, error = null, modelDraft = outgoing?.draft ?: it.modelDraft)
        }
        viewModelScope.launch {
            try {
                if (outgoing?.selection != null) {
                    model.engine.send(text, images, target, outgoing.selection)
                } else {
                    model.engine.send(text, images, target)
                }
                local.update { it.copy(sending = false) }
            } catch (error: Exception) {
                local.update {
                    it.copy(
                        sending = false,
                        error = error.readable(),
                        draft = when {
                            it.draft.isEmpty() -> text
                            text.isEmpty() -> it.draft
                            else -> "$text\n${it.draft}"
                        },
                        // Photos added while the upload ran stay, after the ones that failed to send.
                        photos = images + it.photos,
                        modelDraft = outgoing?.let { sent -> ComposerModel.restoring(it.modelDraft, sent, sendCount == sendId) } ?: it.modelDraft,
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

    /** Asks the machine for the next older page once every held row is shown. */
    fun loadEarlier() = model.engine.loadEarlier(session)

    /** The project a coordinator or Percy chat talks to; null for a thread. */
    val coordinatorProject: com.specwithcode.sync.ProjectRef? get() = when (val t = target) {
        is ChatTarget.Aide -> t.project
        is ChatTarget.Project -> t.project
        is ChatTarget.Thread -> null
    }

    /** The coordinator's saved model and the models it may switch to, read fresh from its machine. */
    suspend fun coordinatorSettings(): com.specwithcode.sync.ProjectSettingsDraft? =
        coordinatorProject?.let { model.engine.loadProjectSettings(it) }

    /** Saves another coordinator model through the project's settings; a failure shows above the composer. */
    fun setCoordinatorModel(settings: com.specwithcode.sync.ProjectSettingsDraft, choice: ModelChoice) {
        val project = coordinatorProject ?: return
        if (settings.selectedCoordinator == choice) return
        run { model.engine.saveProjectSettings(settings.copy(pickedCoordinator = choice), project) }
    }

    /** A URL this chat's machine signs for a picture a reply names by absolute path. */
    suspend fun hostFileURL(path: String, thumbnail: Boolean): String? = model.engine.hostFileURL(path, thumbnail, target)

    private var openingLink: Job? = null

    /**
     * Opens a `studio://thread/...` link from a reply: the thread it names on its machine, then by
     * title or the tapped link's [label]. A link that cannot open shows why above the composer.
     * A new tap replaces one still resolving.
     */
    fun openThreadLink(url: String, label: String?, onOpen: (ThreadRef) -> Unit) {
        val route = MarkdownThreadLink.route(url)
        if (route == null) {
            local.update { it.copy(error = "This thread link is invalid.") }
            return
        }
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
