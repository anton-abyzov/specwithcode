package com.specwithcode.sync

import com.specwithcode.wire.ModelOption
import com.specwithcode.wire.ModelSelection
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The composer's model draft, as the iPhone's ChatView keeps it. */
class ModelDraftTest {
    private val opus = FixtureModels.choices.first { it.instanceId == "claudeAgent" && it.slug == "claude-opus-5-5" }
    private val sonnet = FixtureModels.choices.first { it.instanceId == "claudeAgent" && it.slug == "claude-sonnet-5-5" }
    private val sol = FixtureModels.choices.first { it.instanceId == "codex" && it.slug == "gpt-6.2-sol" }
    private val started = Instant.parse("2026-11-20T10:00:00Z")
    private val threadSelection = ModelSelection("claudeAgent", "claude-opus-5-5", listOf(ModelOption("effort", ModelOption.Value.Text("high"))))

    private fun thread(selection: ModelSelection? = threadSelection, runStarted: Instant? = started) = ThreadSummary(
        ref = ThreadRef("env", "t"),
        title = "T",
        activity = ThreadActivity.Idle,
        updatedAt = started,
        machineLabel = "Office Mac",
        machineOnline = true,
        modelSelection = selection,
        runtimeMode = RuntimeModeChoice.ApprovalRequired,
        latestRunStartedAt = runStarted,
    )

    private fun composer(draft: ModelDraft = ModelDraft(), thread: ThreadSummary = thread()) = ComposerModel(thread, FixtureModels.choices, draft)

    @Test
    fun theChipShowsTheThreadsModelAndOptions() {
        val c = composer()
        assertEquals(opus.id, c.chosenId)
        assertEquals("Opus 5.5", c.chosenName)
        assertEquals("claude", c.chosenBrand)
        assertTrue("High" in c.chosenTraits!!.summary.split(" · "), c.chosenTraits!!.summary)
        assertTrue(c.canChooseModel)
        assertTrue(c.showsOptions(sendBlocked = false))
        assertTrue(!c.showsOptions(sendBlocked = true))
    }

    @Test
    fun anOptionBackToTheModelsValueLeavesNothingToSend() {
        val c = composer()
        val draft = c.settingOption("effort", ModelOption.Value.Text("max"))
        assertEquals(listOf(ModelOption("effort", ModelOption.Value.Text("max"))), draft.options)
        val back = composer(draft).settingOption("effort", ModelOption.Value.Text("high"))
        assertTrue(back.options.isEmpty())
        assertNull(composer(back).sending(1).selection, "Nothing changed: the message goes without a selection")
    }

    @Test
    fun changedOptionsGoOnTheThreadsOwnSelection() {
        val draft = composer().settingOption("fastMode", ModelOption.Value.Flag(true))
        val send = composer(draft).sending(1)
        val selection = assertNotNull(send.selection)
        assertEquals("claude-opus-5-5", selection.model)
        assertEquals(ModelOption.Value.Text("high"), selection.option("effort"))
        assertEquals(ModelOption.Value.Flag(true), selection.option("fastMode"))
        assertNull(send.sent, "Only a model pick is remembered as on its way")
    }

    @Test
    fun anotherModelStartsFromItsOwnOptionsAndIsRememberedAsSent() {
        val withOption = composer().settingOption("effort", ModelOption.Value.Text("max"))
        val picked = composer(withOption).settingModel(sol)
        assertEquals(sol.selection, picked.pick)
        assertTrue(picked.options.isEmpty())
        assertEquals(listOf(sol), picked.picked)
        val c = composer(picked)
        assertEquals("GPT-6.2 Sol", c.chosenName)
        assertTrue(c.hasPendingChanges)
        val send = c.sending(7)
        assertEquals(sol.selection, send.selection)
        assertEquals(7L, send.sent?.id)
        // Until the thread catches up, the next message keeps naming the sent model.
        val after = composer(send.draft)
        assertEquals(sol.selection, after.sentModel)
        assertEquals(sol.id, after.chosenId)
        assertEquals(sol.selection, after.sending(8).selection)
    }

    @Test
    fun aSentModelIsSpentOnceARunStartsOrTheThreadChanges() {
        val send = composer(composer().settingModel(sonnet)).sending(1)
        assertNotNull(composer(send.draft).sentModel)
        // A queued run starting spends it.
        assertNull(composer(send.draft, thread(runStarted = started.plusSeconds(5))).sentModel)
        // So does anyone changing the thread's model.
        assertNull(composer(send.draft, thread(selection = sol.selection)).sentModel)
        assertTrue(ComposerModel.runStarted(started, null))
        assertTrue(!ComposerModel.runStarted(null, started))
    }

    @Test
    fun pickingTheThreadsModelAgainDropsThePick() {
        val picked = composer().settingModel(sol)
        val back = composer(picked).settingModel(opus)
        assertNull(back.pick)
        assertEquals(opus.id, composer(back).chosenId)
        assertEquals(picked, composer(picked).settingModel(sol), "Picking the chosen model changes nothing")
    }

    @Test
    fun aFailedSendPutsThePickAndOptionsBack() {
        val draft = composer().settingModel(sonnet).let { composer(it).settingOption("effort", ModelOption.Value.Text("low")) }
        val send = composer(draft).sending(3)
        assertNull(send.draft.pick)
        val restored = ComposerModel.restoring(send.draft, send, isLatestSend = true)
        assertEquals(sonnet.selection, restored.pick)
        assertEquals(draft.options, restored.options)
        assertNull(restored.sent, "The failed send's own record goes")
        // A pick made while the send ran wins.
        val meanwhile = send.draft.copy(pick = sol.selection)
        assertEquals(sol.selection, ComposerModel.restoring(meanwhile, send, isLatestSend = true).pick)
    }

    @Test
    fun aModelTheMachineStoppedListingStaysNamed() {
        val gone = ModelSelection("codex", "gpt-6.1-sol")
        val c = composer(thread = thread(selection = gone))
        assertNull(c.chosenId)
        assertEquals(listOf(ModelPicker.Unlisted.Role.Base), c.unlisted.map { it.role })
        assertTrue(c.canChooseModel)
    }

    @Test
    fun aValueTheRefreshedCatalogDroppedIsNotSent() {
        val draft = composer().settingOption("effort", ModelOption.Value.Text("max"))
        // The machine narrows the effort menu and makes fast mode a menu too.
        val narrowed = FixtureModels.choices.map { choice ->
            if (choice.id != opus.id) choice else choice.copy(descriptors = choice.descriptors.map { d ->
                when (val kind = d.kind) {
                    is com.specwithcode.wire.ProviderOptionDescriptor.Kind.Select -> d.copy(kind = kind.copy(choices = kind.choices.filter { it.id != "max" }))
                    else -> d
                }
            })
        }
        assertNull(ComposerModel(thread(), narrowed, draft).sending(1).selection, "a value no longer offered is dropped")
        val descriptors = narrowed.first { it.id == opus.id }.descriptors
        assertTrue(!ModelTraits.fits(ModelOption("effort", ModelOption.Value.Text("max")), descriptors))
        assertTrue(ModelTraits.fits(ModelOption("effort", ModelOption.Value.Text("high")), descriptors))
        assertTrue(!ModelTraits.fits(ModelOption("effort", ModelOption.Value.Flag(true)), descriptors), "the wrong type is dropped")
        assertTrue(!ModelTraits.fits(ModelOption("gone", ModelOption.Value.Flag(true)), descriptors))
    }
}
