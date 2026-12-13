package com.specwithcode.sync

import com.specwithcode.wire.ModelSelection
import com.specwithcode.wire.ProviderOptionDescriptor
import com.specwithcode.wire.ServerProviderSummary

/**
 * A model a thread can switch to, from its machine's provider catalog. Picking one sends it
 * with the next message, which the machine runs on that model. Port of the iOS `ModelChoice`.
 */
data class ModelChoice(
    val instanceId: String,
    /** The provider's name as the thread header shows it ("Claude Code"). */
    val provider: String,
    val slug: String,
    /** The model's short name ("Opus 5.5"). */
    val name: String,
    /** The provider's logo ("claude"), when it has one. */
    val brand: String? = null,
    val aliases: List<String> = emptyList(),
    val descriptors: List<ProviderOptionDescriptor> = emptyList(),
) {
    val id: String get() = "$instanceId/$slug"

    /** The slug, as the new thread request names it. */
    val model: String get() = slug

    /** "Opus 5.5 · Claude Code", for one-line lists. */
    val label: String get() = "$name · $provider"

    /** The selection to send for this model. Options never carry over from another model. */
    val selection: ModelSelection get() = ModelSelection(instanceId, slug)

    /** This model's options for the menu, or null when it takes none. */
    fun traits(selection: ModelSelection): ModelTraits? = if (descriptors.isEmpty()) null else ModelTraits(selection, descriptors)

    /** Whether this is the model a selection names (by slug or alias). */
    fun matches(selection: ModelSelection): Boolean {
        val model = baseSlug(selection.model)
        return instanceId == selection.instanceId && (baseSlug(slug) == model || aliases.map(::baseSlug).contains(model))
    }

    companion object {
        /** Whether two selections name the same model, options aside. */
        fun sameModel(a: ModelSelection, b: ModelSelection): Boolean =
            a.instanceId == b.instanceId && baseSlug(a.model) == baseSlug(b.model)

        /** Whether two selections are the same model with the same options, in any order. */
        fun sameSelection(a: ModelSelection?, b: ModelSelection?): Boolean {
            if (a == null || b == null) return a == null && b == null
            val sorted = { s: ModelSelection -> (s.options ?: emptyList()).sortedBy { it.id } }
            return a.instanceId == b.instanceId && a.model == b.model && sorted(a) == sorted(b)
        }

        /** A slug without a variant suffix such as "[1m]" (the context window). */
        internal fun baseSlug(slug: String): String {
            if (!slug.endsWith("]")) return slug
            val open = slug.lastIndexOf('[')
            return if (open < 0) slug else slug.substring(0, open)
        }

        /**
         * The harness that runs a thread, by its driver, as the desktop names it. Cursor became
         * Grok Build; its Cursor-account connection keeps a qualifier so the list tells the two apart.
         */
        private val harnessNames = mapOf(
            "claudeAgent" to "Claude Code", "codex" to "Codex", "cursor" to "Grok Build (Cursor account)", "grok" to "Grok Build", "muse" to "Muse Code",
            "pi" to "Pi", "opencode" to "OpenCode", "antigravity" to "Antigravity",
        )
        private val otherNames = mapOf("githubCopilot" to "GitHub Copilot", "copilot" to "GitHub Copilot", "gemini" to "Gemini CLI")

        /** The provider's name: the harness by driver, else the name the person gave it, else a known name or its id. */
        fun providerName(provider: ServerProviderSummary): String =
            harnessNames[provider.driver] ?: provider.displayName?.trim()?.ifEmpty { null } ?: otherNames[provider.driver] ?: provider.instanceId

        /** The provider's logo, by driver or registry icon; display names never decide it. */
        fun providerBrand(provider: ServerProviderSummary): String? =
            ThreadIdentity.from(ModelSelection(provider.instanceId, ""), listOf(provider)).providerBrand

        /** "Claude Code" is made by Claude, "Gemini CLI" by Gemini. */
        internal fun maker(harness: String): String {
            for (suffix in listOf(" Code", " CLI")) {
                if (harness.endsWith(suffix) && harness.length > suffix.length) return harness.dropLast(suffix.length)
            }
            return harness
        }

        /** "Claude Code · Claude Opus 5.5" says Claude twice: the model drops the maker its harness names. */
        internal fun withoutMaker(model: String, harness: String): String {
            val maker = maker(harness)
            // A model named exactly like its harness ("Grok Build" on Grok Build) reads "Default".
            val bare = model.trim()
            if (bare.isNotEmpty() && (bare.equals(maker, ignoreCase = true) || bare.equals(harness, ignoreCase = true))) return "Default"
            if (maker.isEmpty() || model.length <= maker.length + 1) return model
            if (!model.substring(0, maker.length).equals(maker, ignoreCase = true) || model[maker.length] != ' ') return model
            val rest = model.substring(maker.length + 1).trim()
            return if (rest.any { it.isLetter() }) rest else model
        }

        /**
         * The models a thread may switch to: every model of each provider on its machine that is
         * enabled, installed and ready, plus the thread's own model even when its provider is not
         * ready, so the menu can show it.
         */
        fun available(providers: List<ServerProviderSummary>, current: ModelSelection? = null): List<ModelChoice> {
            val harness = providers.associate { it.instanceId to providerName(it) }
            val choices = mutableListOf<ModelChoice>()
            for (provider in providers) {
                val ready = provider.enabled && provider.installed && provider.status == "ready"
                // Two instances of one harness are told apart by the name the person gave each, else by their id.
                var name = harness[provider.instanceId] ?: provider.instanceId
                if (harness.values.count { it == name } > 1) {
                    val given = provider.displayName?.trim().orEmpty()
                    name = if (given.isEmpty() || given == name) "$name (${provider.instanceId})" else given
                }
                val brand = providerBrand(provider)
                for (model in provider.models) {
                    val choice = ModelChoice(
                        instanceId = provider.instanceId,
                        provider = name,
                        slug = model.slug,
                        name = withoutMaker(model.name, harness[provider.instanceId] ?: name),
                        brand = brand,
                        aliases = model.aliases ?: emptyList(),
                        descriptors = model.optionDescriptors,
                    )
                    if (!ready && current?.let(choice::matches) != true) continue
                    choices += choice
                }
            }
            return choices
        }

        /** The choices grouped by provider, in catalog order. */
        fun grouped(choices: List<ModelChoice>): List<ModelPicker.ProviderGroup> {
            val groups = LinkedHashMap<String, MutableList<ModelChoice>>()
            for (choice in choices) groups.getOrPut(choice.instanceId) { mutableListOf() } += choice
            return groups.map { (instanceId, models) -> ModelPicker.ProviderGroup(instanceId, models.first().provider, models.first().brand, models) }
        }
    }
}
