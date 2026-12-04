package com.specwithcode.sync

import com.specwithcode.wire.ModelOption
import com.specwithcode.wire.ModelSelection
import com.specwithcode.wire.ProviderOptionDescriptor
import com.specwithcode.wire.ServerProviderModel
import com.specwithcode.wire.ServerProviderSummary
import com.specwithcode.wire.WireJson
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Ported from the iOS `ModelPickerTests` and `ModelTraitsTests`: the same inputs give the same layout, search and summary. */
class ModelPickerTest {
    private fun choice(instance: String, provider: String, slug: String, name: String, descriptors: List<ProviderOptionDescriptor> = emptyList()) =
        ModelChoice(instance, provider, slug, name, descriptors = descriptors)

    private val catalog = listOf(
        choice("codex", "Codex", "gpt-6.2-sol", "GPT-6.2 Sol"),
        choice("codex", "Codex", "gpt-6-astra", "GPT-6 Astra"),
        choice("claudeAgent", "Claude Code", "claude-opus-5-5", "Opus 5.5", listOf(ProviderOptionDescriptor("fastMode", "Fast Mode", kind = ProviderOptionDescriptor.Kind.Toggle))),
        choice("claudeAgent", "Claude Code", "claude-haiku-5-5", "Haiku 5.5"),
        choice("cursor", "Cursor", "claude-opus-5-5", "Claude Opus 5.5"),
        choice("copilot", "Copilot Enterprise (abycrash)", "claude-opus-5", "Claude Opus 5"),
        choice("copilot", "Copilot Enterprise (abycrash)", "gpt-6.2-sol", "GPT-6.2 Sol"),
        choice("muse", "Muse Code", "muse-wonder-full-1.0", "Wonder Full 1.0"),
        choice("muse", "Muse Code", "muse-wonder-1.0", "Wonder 1.0"),
        choice("grok", "Grok", "grok-4.7-fast", "Grok 4.7 Fast"),
    )

    private fun found(query: String) = ModelPicker.search(query, catalog).matches.map { it.id }

    @Test
    fun aModelsFamilyIgnoresVendorVersionAndVariantWords() {
        val family = { name: String -> ModelPicker.identity(choice("x", "X", "slug", name)).family }
        assertEquals("opus", family("Claude Opus 5.5"))
        assertEquals("opus", family("Opus 5.5"))
        assertEquals("wonder", family("Wonder Full 1.0"))
        assertEquals("wonder", family("Wonder 1.0"))
        assertEquals("gpt sol", family("GPT-6.2 Sol"))
        assertEquals("gpt astra", family("GPT-6 Astra"))
        assertEquals("claude", family("Claude"))
        assertEquals(listOf(6, 2), ModelPicker.identity(choice("x", "X", "slug", "GPT-6.2 Sol")).version)
    }

    @Test
    fun thePickedModelsFamilyComesFirstThenItsProvider() {
        val layout = ModelPicker.layout(catalog, "muse/muse-wonder-1.0")
        assertEquals("Wonder", layout.familyTitle)
        assertEquals(listOf("Wonder 1.0", "Wonder Full 1.0"), layout.family.map { it.name })
        assertEquals("Muse Code", layout.providers.first().provider)
        assertEquals(listOf("Codex", "Claude Code", "Cursor", "Copilot Enterprise (abycrash)", "Grok"), layout.providers.drop(1).map { it.provider })
    }

    @Test
    fun aFamilySpansProvidersNewestFirst() {
        val layout = ModelPicker.layout(catalog, "claudeAgent/claude-opus-5-5")
        assertEquals("Opus", layout.familyTitle)
        assertEquals(listOf("claudeAgent/claude-opus-5-5", "cursor/claude-opus-5-5", "copilot/claude-opus-5"), layout.family.map { it.id })
    }

    @Test
    fun aLargeFamilyLeadsWithAFewAndKeepsTheRestUnderProviders() {
        val many = (1..8).map { choice("p$it", "Provider $it", "claude-opus-5-5", "Claude Opus 5.5") }
        val layout = ModelPicker.layout(many, "p3/claude-opus-5-5")
        assertEquals(ModelPicker.FAMILY_LIMIT, layout.family.size)
        assertEquals("p3/claude-opus-5-5", layout.family.first().id)
        assertEquals(8, layout.providers.size)
    }

    @Test
    fun aModelAloneInItsFamilyIsJustTheCurrentModel() {
        val layout = ModelPicker.layout(catalog, "codex/gpt-6-astra")
        assertNull(layout.familyTitle)
        assertEquals(listOf("GPT-6 Astra"), layout.family.map { it.name })
        val none = ModelPicker.layout(catalog, null)
        assertTrue(none.family.isEmpty())
        assertEquals("Codex", none.providers.first().provider)
    }

    @Test
    fun recentPicksSkipTheFamilyAndUnknownModels() {
        val recents = listOf("muse/muse-wonder-full-1.0", "gone/model", "grok/grok-4.7-fast", "codex/gpt-6-astra", "cursor/claude-opus-5-5", "codex/gpt-6.2-sol")
        val layout = ModelPicker.layout(catalog, "muse/muse-wonder-1.0", recents)
        assertEquals(listOf("grok/grok-4.7-fast", "codex/gpt-6-astra", "cursor/claude-opus-5-5"), layout.recent.map { it.id })
        assertEquals(listOf("b", "a", "c"), ModelPicker.remembering("b", listOf("a", "b", "c")))
        assertEquals(6, ModelPicker.remembering("z", listOf("a", "b", "c", "d", "e", "f")).size)
    }

    @Test
    fun searchFindsNamesSlugsProvidersAndVendors() {
        assertEquals(listOf("claudeAgent/claude-opus-5-5", "cursor/claude-opus-5-5", "copilot/claude-opus-5"), found("opus"))
        assertEquals(listOf("copilot/gpt-6.2-sol"), found("sol copilot"))
        assertEquals(listOf("muse/muse-wonder-full-1.0", "muse/muse-wonder-1.0"), found("wonder"))
        assertEquals(4, found("anthropic").size)
        assertEquals(listOf("copilot/claude-opus-5", "copilot/gpt-6.2-sol"), found("github"))
        assertEquals(listOf("cursor/claude-opus-5-5"), found("cur"))
        assertTrue(ModelPicker.search("ursor", catalog).isClosest)
        assertTrue(found("rso").isEmpty())
        assertTrue(found("").isEmpty())
    }

    @Test
    fun searchPutsThePickedModelsProviderFirstAmongEquals() {
        val result = ModelPicker.search("opus", catalog, "cursor/claude-opus-5-5")
        assertEquals("cursor/claude-opus-5-5", result.matches.first().id)
        assertFalse(result.isClosest)
    }

    @Test
    fun capabilityWordsFilterInsteadOfMatchingText() {
        val fast = ModelPicker.search("fast", catalog)
        assertEquals(listOf("Fast"), fast.filters)
        assertTrue(fast.words.isEmpty())
        assertEquals(listOf("claudeAgent/claude-opus-5-5", "claudeAgent/claude-haiku-5-5", "grok/grok-4.7-fast"), fast.matches.map { it.id })
        assertEquals(listOf("Haiku 5.5"), ModelPicker.search("cheap", catalog).matches.map { it.name })
        assertEquals(listOf("claudeAgent/claude-opus-5-5", "cursor/claude-opus-5-5"), ModelPicker.search("smart opus", catalog).matches.map { it.id })
        assertEquals(2, ModelPicker.search("latest sol", catalog).matches.size)
    }

    @Test
    fun aTypoFallsBackToLabelledClosestMatches() {
        val result = ModelPicker.search("wnder", catalog)
        assertTrue(result.isClosest)
        assertEquals(listOf("Wonder Full 1.0", "Wonder 1.0"), result.matches.map { it.name })
        val nothing = ModelPicker.search("zzzzzz", catalog)
        assertTrue(nothing.matches.isEmpty())
        assertFalse(nothing.isClosest)
        assertTrue(ModelPicker.search("9.9", catalog).matches.isEmpty())
    }

    @Test
    fun highlightsCoverEveryMatchedPart() {
        val text = "Claude Opus 5.5"
        assertEquals(listOf("Opus", "5.5"), ModelPicker.highlights(text, listOf("opus", "5.5")).map { text.substring(it) })
        assertTrue(ModelPicker.highlights(text, emptyList()).isEmpty())
    }

    @Test
    fun oddNamesNeverCrashAndAVersionWithATrailingZeroIsTheSameRelease() {
        val odd = listOf(
            choice("a", "A", "five", "5.5"),
            choice("a", "A", "empty", ""),
            choice("a", "A", "modèle", "Modèle Été 2"),
            choice("a", "A", "opus-5", "Opus 5"),
            choice("b", "B", "opus-5.0", "Opus 5.0"),
            choice("c", "C", "opus-4.8", "Opus 4.8"),
        )
        assertEquals("five", ModelPicker.identity(odd[0]).family)
        assertEquals("empty", ModelPicker.identity(odd[1]).family)
        assertEquals(ModelPicker.identity(odd[3]).version, ModelPicker.identity(odd[4]).version)
        assertEquals(listOf("a/opus-5", "b/opus-5.0"), ModelPicker.search("latest opus", odd).matches.map { it.id })
        assertEquals(listOf("modèle"), ModelPicker.search("été", odd).matches.map { it.slug })
        assertEquals(listOf("c/opus-4.8", "a/opus-5", "b/opus-5.0"), ModelPicker.layout(odd, "c/opus-4.8").family.map { it.id })
        assertEquals(1, ModelPicker.layout(odd, "a/empty").family.size)
        assertEquals(1, ModelPicker.highlights("Modèle Été 2", listOf("été")).size)
    }

    @Test
    fun editDistanceCountsATranspositionOnce() {
        assertEquals(0, ModelPicker.boundedEditDistance("", "", 1))
        assertNull(ModelPicker.boundedEditDistance("", "ab", 1))
        assertEquals(1, ModelPicker.boundedEditDistance("sonnte", "sonnet", 2))
        assertEquals(2, ModelPicker.boundedEditDistance("sonet", "sonnets", 2))
        assertNull(ModelPicker.boundedEditDistance("abcdef", "uvwxyz", 2))
        assertEquals(1, ModelPicker.boundedEditDistance("opsu", "opus", 1))
        assertEquals(0, ModelPicker.boundedEditDistance("opus", "opus", 1))
        assertNull(ModelPicker.boundedEditDistance("opus", "sonnet", 2))
    }

    @Test
    fun familyHoldsAcrossHowProvidersNameAModel() {
        val providers = listOf(
            ServerProviderSummary("gemini", "gemini", models = listOf(ServerProviderModel("gemini-4-carbon", "Gemini 4 Carbon"))),
            ServerProviderSummary(
                "copilot", "copilot",
                models = listOf(
                    ServerProviderModel("gemini-3-carbon", "Gemini 3 Carbon"),
                    ServerProviderModel("gemini-4-carbon", "Gemini 4 Carbon"),
                    ServerProviderModel("grok-4.7-fast", "Grok 4.7 Fast"),
                ),
            ),
            ServerProviderSummary("grok", "grok", models = listOf(ServerProviderModel("grok-4.7-fast", "Grok 4.7 Fast"))),
        )
        val choices = ModelChoice.available(providers, ModelSelection("gemini", "gemini-4-carbon"))
        assertEquals(listOf("4 Carbon", "Gemini 3 Carbon", "Gemini 4 Carbon", "Grok 4.7 Fast", "Grok 4.7 Fast"), choices.map { it.name })
        val layout = ModelPicker.layout(choices, "gemini/gemini-4-carbon")
        assertEquals(listOf("gemini/gemini-4-carbon", "copilot/gemini-4-carbon", "copilot/gemini-3-carbon"), layout.family.map { it.id })
        assertEquals("Carbon", layout.familyTitle)
        assertEquals(listOf("gemini/gemini-4-carbon", "copilot/gemini-4-carbon"), ModelPicker.search("latest carbon", choices).matches.map { it.id })
        assertEquals(ModelPicker.identity(choices[3]), ModelPicker.identity(choices[4]))
        // Logos come from the driver, never the display name.
        assertEquals(listOf("gemini", "copilot", "copilot", "copilot", "grok"), choices.map { it.brand })
    }

    @Test
    fun onlyReadyProvidersAreOfferedExceptTheThreadsOwnModel() {
        val providers = listOf(
            ServerProviderSummary("claudeAgent", "claudeAgent", status = "error", models = listOf(ServerProviderModel("claude-opus-5-5", "Claude Opus 5.5"), ServerProviderModel("claude-haiku-5-5", "Haiku 5.5"))),
            ServerProviderSummary("codex", "codex", models = listOf(ServerProviderModel("gpt-6.2-sol", "GPT-6.2 Sol"))),
            ServerProviderSummary("claudeMax", "claudeAgent", displayName = "Claude Max", models = listOf(ServerProviderModel("claude-opus-5-5", "Claude Opus 5.5"))),
        )
        val choices = ModelChoice.available(providers, ModelSelection("claudeAgent", "claude-opus-5-5[1m]"))
        assertEquals(listOf("claudeAgent/claude-opus-5-5", "codex/gpt-6.2-sol", "claudeMax/claude-opus-5-5"), choices.map { it.id })
        // Two Claude Code instances are told apart by the name each was given, else by id.
        assertEquals(listOf("Claude Code (claudeAgent)", "Codex", "Claude Max"), choices.map { it.provider })
        assertEquals("Opus 5.5", choices.first().name)
    }

    @Test
    fun aTypoInTheStartOfANameStillFindsIt() {
        assertEquals(1, ModelPicker.closestWordDistance("wnd", listOf("wonder")))
        assertEquals(1, ModelPicker.closestWordDistance("woxn", listOf("wonder")))
        assertEquals(1, ModelPicker.closestWordDistance("snnet", listOf("sonnet")))
        assertNull(ModelPicker.closestWordDistance("xyz", listOf("wonder")))
    }

    @Test
    fun anotherMakersModelOfTheSameNameIsAnotherFamily() {
        val choices = listOf(
            choice("gemini", "Gemini CLI", "gemini-3-flash", "3 Flash"),
            choice("copilot", "GitHub Copilot", "gemini-3-flash", "Gemini 3 Flash"),
            choice("opencode", "OpenCode", "flash-9", "Flash 9"),
        )
        assertEquals(listOf("gemini/gemini-3-flash", "copilot/gemini-3-flash"), ModelPicker.layout(choices, "gemini/gemini-3-flash").family.map { it.id })
        assertEquals(listOf("gemini/gemini-3-flash", "copilot/gemini-3-flash"), ModelPicker.search("latest gemini flash", choices).matches.map { it.id })
        assertEquals(listOf("opencode/flash-9"), ModelPicker.layout(choices, "opencode/flash-9").family.map { it.id })
    }

    @Test
    fun unlistedRowsNameWhatSendUsesAndWhatDroppingThePickGoesBackTo() {
        val opus = ModelSelection("claudeAgent", "claude-opus-5-5")
        val codex = ModelSelection("work-codex", "gpt-5.5")
        val gemini = choice("gemini", "Gemini CLI", "gemini-3-flash", "3 Flash")
        val thread = ThreadIdentity("Claude Code", "Opus 5.5", "claude")
        val picked = ModelChoice("work-codex", "Work Codex", "gpt-5.5", "GPT-5.5", brand = "openai")
        fun rows(pick: ModelSelection?, base: ModelSelection?, sent: Boolean, choices: List<ModelChoice>) =
            ModelPicker.unlisted(pick, base, !sent, thread, listOf(gemini, picked), choices)
        val claude = choice("claudeAgent", "Claude Code", "claude-opus-5-5", "Opus 5.5")
        assertTrue(rows(gemini.selection, opus, false, listOf(claude, gemini)).isEmpty())
        assertEquals(listOf("Opus 5.5"), rows(null, opus, false, listOf(gemini)).map { it.name })
        assertTrue(rows(null, opus, false, listOf(gemini)).first().isPicked)
        val underPick = rows(gemini.selection, codex, true, listOf(claude, gemini))
        assertEquals(listOf("GPT-5.5"), underPick.map { it.name })
        assertEquals(listOf("Work Codex"), underPick.map { it.provider })
        assertEquals(listOf<String?>("openai"), underPick.map { it.brand })
        assertEquals(listOf(false), underPick.map { it.isPicked })
        val both = rows(codex, opus, false, listOf(gemini))
        assertEquals(listOf(ModelPicker.Unlisted.Role.Pick, ModelPicker.Unlisted.Role.Base), both.map { it.id })
        assertEquals(listOf("GPT-5.5", "Opus 5.5"), both.map { it.name })
        assertEquals(listOf(true, false), both.map { it.isPicked })
        assertEquals("Work Codex", rows(codex, opus, false, emptyList()).first().provider)
    }

    // Traits

    private val modelJson = """
        {"slug":"claude-opus-5-5","name":"Claude Opus 5.5","isCustom":false,"capabilities":{"optionDescriptors":[
          {"id":"contextWindow","label":"Context window","type":"select","options":[{"id":"200k","label":"200K"},{"id":"1m","label":"1M","isDefault":true}]},
          {"id":"effort","label":"Reasoning","type":"select","options":[{"id":"low","label":"Low"},{"id":"high","label":"High","isDefault":true},{"id":"xhigh","label":"xhigh"}]},
          {"id":"ultracode","label":"Ultracode","description":"Multi-agent workflows on every task, at any effort","type":"boolean"},
          {"id":"thinking","label":"Thinking","type":"boolean","currentValue":true},
          {"id":"fastMode","label":"Fast Mode","type":"boolean"},
          {"id":"future","label":"Future","type":"slider"}
        ]}}
    """.trimIndent()

    private fun descriptors() = WireJson.decodeFromString(ServerProviderModel.serializer(), modelJson).optionDescriptors
    private fun text(value: String) = ModelOption.Value.Text(value)
    private fun flag(value: Boolean) = ModelOption.Value.Flag(value)

    @Test
    fun summaryReadsAsTheDesktopChip() {
        val selection = ModelSelection(
            "claudeAgent", "claude-opus-5-5",
            listOf(ModelOption("effort", text("xhigh")), ModelOption("ultracode", flag(true)), ModelOption("fastMode", flag(true))),
        )
        assertEquals("1M · Extra High Fast · Ultracode · Thinking On", ModelTraits(selection, descriptors()).summary)
    }

    @Test
    fun unsetOptionsFallBackToTheDefaults() {
        val traits = ModelTraits(ModelSelection("claudeAgent", "claude-opus-5-5"), descriptors())
        assertEquals("1M · High · Thinking On", traits.summary)
        assertEquals(ModelTraits.Control.Kind.Toggle(null), traits.controls.first { it.id == "ultracode" }.kind)
        val effort = traits.controls.first { it.id == "effort" }.kind as ModelTraits.Control.Kind.Select
        assertEquals("Extended reasoning for complex work", effort.choices.last().detail)
    }

    @Test
    fun choosingAnOptionKeepsTheOthers() {
        val base = ModelSelection("claudeAgent", "claude-opus-5-5", listOf(ModelOption("effort", text("low"))))
        val traits = ModelTraits(base, descriptors()).setting("ultracode", flag(true))
        assertEquals(text("low"), traits.selection.option("effort"))
        assertEquals(flag(true), traits.selection.option("ultracode"))
        val merged = ModelTraits.merging(base, listOf(ModelOption("effort", text("high")), ModelOption("fastMode", flag(true))))
        assertEquals(listOf(ModelOption("effort", text("high")), ModelOption("fastMode", flag(true))), merged.options)
        assertEquals("claude-opus-5-5", merged.model)
        assertNull(ModelTraits.merging(ModelSelection("c", "m"), emptyList()).options)
    }

    @Test
    fun choosingOneOptionKeepsTheMachinesValuesForTheRest() {
        val traits = ModelTraits(ModelSelection("claudeAgent", "claude-opus-5-5"), descriptors()).setting("ultracode", flag(true))
        assertEquals("1M · High · Ultracode · Thinking On", traits.summary)
        assertEquals(ModelTraits.Control.Kind.Toggle(true), traits.controls.first { it.id == "thinking" }.kind)
    }

    @Test
    fun fastAloneReadsFastOrNormal() {
        val fast = listOf(ProviderOptionDescriptor("fastMode", "Fast Mode", kind = ProviderOptionDescriptor.Kind.Toggle))
        assertEquals("Normal", ModelTraits(ModelSelection("c", "m"), fast).summary)
        assertEquals("Fast", ModelTraits(ModelSelection("c", "m"), fast).setting("fastMode", flag(true)).summary)
    }

    @Test
    fun selectionsCompareByModelAndOptionsInAnyOrder() {
        val a = ModelSelection("c", "m", listOf(ModelOption("x", flag(true)), ModelOption("y", text("1"))))
        val b = ModelSelection("c", "m", listOf(ModelOption("y", text("1")), ModelOption("x", flag(true))))
        assertTrue(ModelChoice.sameSelection(a, b))
        assertTrue(ModelChoice.sameModel(ModelSelection("c", "m[1m]"), ModelSelection("c", "m")))
        assertFalse(ModelChoice.sameSelection(a, null))
        assertTrue(ModelChoice.sameSelection(null, null))
    }
}
