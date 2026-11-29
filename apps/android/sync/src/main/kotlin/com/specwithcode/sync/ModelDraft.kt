package com.specwithcode.sync

import com.specwithcode.wire.ModelOption
import com.specwithcode.wire.ModelSelection
import java.time.Instant

/**
 * A model a chat sent, with the thread's selection and latest run start when it did. It counts
 * only while both are unchanged: once a queued run starts, or anyone changes the thread's model,
 * it is spent for good. Port of the iOS `SentModel`.
 */
data class SentModel(
    val id: Long,
    val selection: ModelSelection,
    val threadWas: ModelSelection?,
    val runStartedBefore: Instant?,
)

/** What one chat's composer has chosen and not sent: a model, its options, and a model on its way. */
data class ModelDraft(
    /** Another model, sent with the next message. */
    val pick: ModelSelection? = null,
    /** Options chosen here, laid over the next message's model. */
    val options: List<ModelOption> = emptyList(),
    val sent: SentModel? = null,
    /** Choices picked here, newest first, so a pick the machine stops listing keeps its name. */
    val picked: List<ModelChoice> = emptyList(),
)

/**
 * The composer's model chip and picker for one thread: what the next message runs on and what
 * changing it does. Pure, so the chat keeps a [ModelDraft] and asks this for everything else.
 * Port of the model logic in the iOS `ChatView`.
 */
data class ComposerModel(
    val thread: ThreadSummary?,
    /** The models the thread's machine offers. */
    val choices: List<ModelChoice>,
    val draft: ModelDraft,
) {
    /**
     * A model sent from here that the thread does not run on yet: a queued message switches the
     * thread only when its run starts. Later messages keep naming it until the thread catches up.
     */
    val sentModel: ModelSelection?
        get() {
            val sent = draft.sent ?: return null
            if (!ModelChoice.sameSelection(thread?.modelSelection, sent.threadWas)) return null
            if (runStarted(thread?.latestRunStartedAt, sent.runStartedBefore)) return null
            return sent.selection
        }

    /** The selection the next message builds on, without the unsent pick: a sent model on its way, else the thread's own. */
    val base: ModelSelection? get() = sentModel ?: thread?.modelSelection

    /** The model the next message runs on: the unsent pick, else the base. */
    val next: ModelSelection? get() = draft.pick ?: base

    fun choice(selection: ModelSelection?): ModelChoice? = selection?.let { s -> choices.firstOrNull { it.matches(s) } }

    /** The thread's own options, with its values. */
    private val threadTraits: ModelTraits?
        get() = thread?.modelSelection?.let { selection -> choice(selection)?.traits(selection) }

    /** The options of the next message's model: a picked or sent model shows its own defaults, the thread's model the thread's values. */
    val baseTraits: ModelTraits?
        get() {
            if (draft.pick == null && sentModel == null) return threadTraits
            val selection = next ?: return null
            return choice(selection)?.traits(selection)
        }

    /** Those options with the ones chosen here laid over them. */
    val chosenTraits: ModelTraits?
        get() = baseTraits?.let { traits -> draft.options.fold(traits) { acc, option -> acc.setting(option.id, option.value) } }

    /** Models the machine no longer lists that Send still uses or goes back to. */
    val unlisted: List<ModelPicker.Unlisted>
        get() = ModelPicker.unlisted(draft.pick, base, sentModel == null, thread?.identity, draft.picked, choices)

    /** The model the chip names: the one the next message runs on. */
    val chosenName: String?
        get() = choice(next)?.name ?: unlisted.firstOrNull { it.isPicked }?.name ?: thread?.identity?.model?.takeIf { it.isNotEmpty() }

    /** The choice the picker checks. */
    val chosenId: String? get() = choice(next)?.id

    /** The chip's logo: the next model's provider's. */
    val chosenBrand: String?
        get() = choice(next)?.brand ?: unlisted.firstOrNull { it.isPicked }?.brand ?: thread?.identity?.providerBrand

    /** Whether there is another model to switch to, or a pick to take back. */
    val canChooseModel: Boolean
        get() = choices.size > 1 || draft.pick != null || (choices.size == 1 && chosenId == null)

    /** A model or options chosen here and not sent yet. */
    val hasPendingChanges: Boolean get() = draft.options.isNotEmpty() || draft.pick != null

    /** Whether the composer shows the chip at all. */
    fun showsOptions(sendBlocked: Boolean): Boolean {
        val thread = thread ?: return false
        if (sendBlocked) return false
        return threadTraits?.isEmpty == false || thread.runtimeMode != null || canChooseModel
    }

    /** Sets one option for the next message; its model's own value leaves nothing to send. */
    fun settingOption(id: String, value: ModelOption.Value): ModelDraft {
        val chosen = draft.options.filter { it.id != id }.toMutableList()
        if (baseTraits?.selection?.option(id) != value) chosen += ModelOption(id, value)
        return draft.copy(options = chosen)
    }

    /** Picks a model for the next message. Options belong to a model, so a different one starts from its own. */
    fun settingModel(choice: ModelChoice): ModelDraft {
        if (choice.id == chosenId) return draft
        val base = base
        val own = thread?.modelSelection
        return when {
            base != null && choice.matches(base) -> draft.copy(pick = null, options = emptyList())
            // Back to the thread's own model while a sent one is on its way: keep its options.
            own != null && choice.matches(own) -> draft.copy(pick = own, options = emptyList())
            else -> draft.copy(
                pick = choice.selection,
                options = emptyList(),
                picked = (listOf(choice) + draft.picked.filter { it.id != choice.id }).take(4),
            )
        }
    }

    /** The unsent pick and its options go; the next message runs on the base. */
    fun droppingPick(): ModelDraft = draft.copy(pick = null, options = emptyList())

    /** What a send carries and the draft after it. */
    data class Send(
        val selection: ModelSelection?,
        val draft: ModelDraft,
        val sent: SentModel?,
        /** The sent model still on its way before this send, which a failure goes back to. */
        val previousSent: SentModel?,
        /** The draft before this send. */
        val before: ModelDraft,
    )

    /**
     * The selection to send: a pick or a sent model on its way goes whole, whether or not the
     * catalog lists it; otherwise only changed options go, on the thread's own selection.
     */
    fun sending(sendId: Long): Send {
        val modelBase = draft.pick ?: sentModel
        // Only values the model still offers: the catalog may have changed since they were chosen.
        val options = baseTraits?.let { traits -> draft.options.filter { ModelTraits.fits(it, traits.descriptors) } } ?: draft.options
        val selection = if (modelBase != null) {
            ModelTraits.merging(modelBase, options)
        } else if (options.isEmpty()) {
            null
        } else {
            threadTraits?.let { ModelTraits.merging(it.selection, options) }
        }
        val kept = if (sentModel == null) null else draft.sent
        val sent = if (modelBase != null && selection != null) {
            SentModel(sendId, selection, thread?.modelSelection, thread?.latestRunStartedAt)
        } else {
            null
        }
        return Send(selection, draft.copy(pick = null, options = emptyList(), sent = sent ?: kept), sent, kept, draft)
    }

    companion object {
        /** A run started after the send. A queued run has no start time yet, so only a later start spends it. */
        fun runStarted(latest: Instant?, before: Instant?): Boolean {
            latest ?: return false
            before ?: return true
            return latest > before
        }

        /**
         * A failed send puts back what it took: its own sent record (not a later one), and the
         * pick and options unless the person chose others meanwhile.
         */
        fun restoring(current: ModelDraft, failed: Send, isLatestSend: Boolean): ModelDraft {
            val before = failed.before
            var draft = current
            if (failed.sent != null && draft.sent?.id == failed.sent.id) draft = draft.copy(sent = failed.previousSent)
            if (isLatestSend) {
                if (draft.pick == null) draft = draft.copy(pick = before.pick)
                if (draft.options.isEmpty() && before.options.isNotEmpty() && draft.pick == before.pick) draft = draft.copy(options = before.options)
            }
            return draft
        }
    }
}
