package com.specwithcode.sync

import com.specwithcode.wire.ModelSelection
import com.specwithcode.wire.ProviderOptionDescriptor
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * How the model picker lays a thread's models out and what a search finds. Pure data and string
 * functions, ported from the iOS `ModelPicker` (itself the desktop picker's `modelSearchIntents`
 * and `modelSearchGroups`): the model the thread runs on and its family come first, then recent
 * picks, then every provider.
 */
object ModelPicker {
    /** A model apart from who serves it: "Claude Opus 5.5" and "Opus 5.5" are one family. */
    data class Identity(
        /** The name without version, vendor or variant words ("opus", "gpt sol"). */
        val family: String,
        /** Who makes it ("gemini"), so another maker's "Flash" is not this one. */
        val maker: String?,
        val version: List<Int>,
    ) {
        /** The family and its maker, versions aside. */
        internal val line: String get() = "${maker.orEmpty()}/$family"
    }

    /** One provider's models, as a section of the list. */
    data class ProviderGroup(val instanceId: String, val provider: String, val brand: String?, val models: List<ModelChoice>) {
        val id: String get() = instanceId
    }

    data class Layout(
        /** "Opus", or null when the picked model is the only one of its family. */
        val familyTitle: String?,
        /** The picked model first, then its family: this provider's, then others'. */
        val family: List<ModelChoice>,
        val recent: List<ModelChoice>,
        /** The picked model's provider first, the rest in catalog order. */
        val providers: List<ProviderGroup>,
    )

    data class SearchResult(
        val matches: List<ModelChoice>,
        /** Nothing matched as typed; these are within a typo of it. */
        val isClosest: Boolean,
        /** The words matched against names and providers, for highlighting. */
        val words: List<String>,
        /** Capability filters the query named ("Fast", "1M context"). */
        val filters: List<String>,
    )

    /** How many recent picks the list offers. */
    const val RECENT_LIMIT = 3

    /** How many rows lead the list, the picked model included. */
    const val FAMILY_LIMIT = 4

    // Identity

    private val vendorWords = setOf("anthropic", "claude", "openai", "google", "gemini", "xai", "x-ai", "grok", "meta", "muse")
    private val variantWords = setOf("full", "max", "pro")
    private val makerWords = mapOf(
        "anthropic" to "claude", "claude" to "claude", "openai" to "openai", "gpt" to "openai", "google" to "gemini", "gemini" to "gemini",
        "xai" to "grok", "grok" to "grok", "meta" to "meta", "muse" to "meta",
    )

    private fun isVersion(word: String): Boolean = word.isNotEmpty() && word.first().isDigit() && word.all { it.isDigit() || it == '.' }

    /** Lowercased name words: runs of letters and digits, versions kept whole ("5.5"). */
    internal fun nameWords(name: String): List<String> =
        name.lowercase().split(Regex("[^\\p{L}\\p{N}.]+")).map { it.trim('.') }.filter { it.isNotEmpty() }

    private fun familyWords(words: List<String>): List<String> {
        val named = words.filter { !isVersion(it) }
        // "Claude" alone stays a name; only a vendor in front of another name is dropped.
        val withoutVendor = named.filter { it !in vendorWords }
        val base = withoutVendor.ifEmpty { named }
        val withoutVariant = base.filter { it !in variantWords }
        return withoutVariant.ifEmpty { base }
    }

    fun identity(choice: ModelChoice): Identity {
        val words = nameWords(choice.name)
        val family = familyWords(words).joinToString(" ")
        val version = (words.firstOrNull(::isVersion)?.split('.')?.mapNotNull { it.toIntOrNull() } ?: emptyList()).toMutableList()
        // "5" and "5.0" are one release.
        while (version.lastOrNull() == 0) version.removeAt(version.lastIndex)
        val maker = ThreadIdentity.modelBrand(choice.slug) ?: nameWords("${choice.slug} ${choice.name}").firstNotNullOfOrNull { makerWords[it] }
        return Identity(family.ifEmpty { choice.slug.lowercase() }, maker, version)
    }

    /** The family as the name writes it: "Opus", "GPT Sol". */
    internal fun familyTitle(choice: ModelChoice): String {
        val keep = familyWords(nameWords(choice.name)).toSet()
        val written = choice.name.split(Regex("[^\\p{L}\\p{N}.]+")).filter { it.isNotEmpty() }
        val title = written.filter { it.lowercase() in keep }.joinToString(" ")
        return title.ifEmpty { choice.name }
    }

    private fun newer(a: List<Int>, b: List<Int>): Boolean {
        for (index in 0 until max(a.size, b.size)) {
            val left = a.getOrElse(index) { 0 }
            val right = b.getOrElse(index) { 0 }
            if (left != right) return left > right
        }
        return false
    }

    // Layout

    fun layout(choices: List<ModelChoice>, selectedId: String?, recentIds: List<String> = emptyList()): Layout {
        val selected = choices.firstOrNull { it.id == selectedId }
        var family = emptyList<ModelChoice>()
        var title: String? = null
        if (selected != null) {
            val own = identity(selected)
            val relatives = choices.withIndex().filter { it.value.id != selected.id && identity(it.value).line == own.line }
            // This provider's own first, then newer versions first, then catalog order.
            val ordered = relatives.sortedWith { a, b ->
                val aHere = a.value.instanceId == selected.instanceId
                val bHere = b.value.instanceId == selected.instanceId
                if (aHere != bHere) return@sortedWith if (aHere) -1 else 1
                val av = identity(a.value).version
                val bv = identity(b.value).version
                if (av != bv) return@sortedWith if (newer(av, bv)) -1 else 1
                a.index.compareTo(b.index)
            }
            family = (listOf(selected) + ordered.map { it.value }).take(FAMILY_LIMIT)
            if (family.size > 1) title = familyTitle(selected)
        }
        val shown = family.map { it.id }.toSet()
        val recent = mutableListOf<ModelChoice>()
        for (id in recentIds) {
            if (id in shown || recent.size >= RECENT_LIMIT || recent.any { it.id == id }) continue
            recent += choices.firstOrNull { it.id == id } ?: continue
        }
        val groups = ModelChoice.grouped(choices).toMutableList()
        if (selected != null) {
            val index = groups.indexOfFirst { it.instanceId == selected.instanceId }
            if (index > 0) groups.add(0, groups.removeAt(index))
        }
        return Layout(title, family, recent, groups)
    }

    /** A pick put at the front of the recent list, which keeps a few more than it shows. */
    fun remembering(id: String, recentIds: List<String>): List<String> = (listOf(id) + recentIds.filter { it != id }).take(RECENT_LIMIT * 2)

    // Unlisted models

    /** A model the machine no longer lists that the picker still has to show. */
    data class Unlisted(val role: Role, val name: String, val provider: String, val brand: String?, val isPicked: Boolean) {
        enum class Role { Pick, Base }

        val id: Role get() = role
    }

    /**
     * The unlisted models behind a composer: the unsent pick, and under it the model that
     * dropping the pick goes back to (`base`: a sent model still on its way, else the thread's
     * own, which [thread] names when [baseIsThreads]). [remembered] are choices picked earlier.
     */
    fun unlisted(
        pick: ModelSelection?,
        base: ModelSelection?,
        baseIsThreads: Boolean,
        thread: ThreadIdentity?,
        remembered: List<ModelChoice>,
        choices: List<ModelChoice>,
    ): List<Unlisted> {
        fun listed(selection: ModelSelection) = choices.any { it.matches(selection) }
        fun row(role: Unlisted.Role, selection: ModelSelection, isPicked: Boolean): Unlisted {
            remembered.firstOrNull { it.matches(selection) }?.let { return Unlisted(role, it.name, it.provider, it.brand, isPicked) }
            val read = ThreadIdentity.from(selection, emptyList())
            return Unlisted(role, read.model, read.provider, read.providerBrand, isPicked)
        }
        val rows = mutableListOf<Unlisted>()
        if (pick != null && !listed(pick)) rows += row(Unlisted.Role.Pick, pick, true)
        if (base != null && !listed(base)) {
            rows += if (baseIsThreads && thread != null) {
                Unlisted(Unlisted.Role.Base, thread.model, thread.provider, thread.providerBrand, pick == null)
            } else {
                row(Unlisted.Role.Base, base, pick == null)
            }
        }
        return rows
    }

    // Search

    private enum class Capability(val label: String) {
        Cheap("Cheap"), Fast("Fast"), Smart("Smartest"), Long("1M context"), Latest("Latest"),
    }

    private val capabilityWords = mapOf(
        "cheap" to Capability.Cheap, "fast" to Capability.Fast, "smart" to Capability.Smart, "best" to Capability.Smart,
        "1m" to Capability.Long, "long" to Capability.Long, "latest" to Capability.Latest,
    )
    private val smallWords = setOf("haiku", "mini", "nano", "flash", "lite", "small", "tiny", "spark")
    private val largeWords = setOf("opus", "fable", "sol", "max", "ultra", "carbon", "pro", "heavy")
    private val vendorFamilies = mapOf(
        "anthropic" to listOf("claude", "opus", "sonnet", "haiku", "fable"),
        "openai" to listOf("gpt", "codex", "sol", "o3", "o4"),
        "google" to listOf("gemini", "carbon", "gemma"),
        "xai" to listOf("grok"),
        "meta" to listOf("llama", "wonder"),
        "deepseek" to listOf("deepseek"),
        "mistral" to listOf("mistral", "codestral", "devstral"),
    )
    private val vendorProviders = mapOf(
        "github" to listOf("copilot"), "microsoft" to listOf("copilot"), "anthropic" to listOf("claude"), "openai" to listOf("codex"),
        "google" to listOf("gemini", "antigravity"), "xai" to listOf("grok"), "meta" to listOf("muse"),
    )

    private class Entry(
        val choice: ModelChoice,
        val index: Int,
        val words: List<String>,
        val providerWords: List<String>,
        val haystacks: List<String>,
        val isLatest: Boolean,
    )

    private fun entries(choices: List<ModelChoice>): List<Entry> {
        val identities = choices.map(::identity)
        val newest = HashMap<String, List<Int>>()
        for (id in identities) {
            val known = newest[id.line]
            if (known != null && !newer(id.version, known)) continue
            newest[id.line] = id.version
        }
        return choices.mapIndexed { index, choice ->
            Entry(
                choice = choice,
                index = index,
                words = nameWords("${choice.name} ${choice.slug}"),
                providerWords = nameWords("${choice.provider} ${choice.instanceId}"),
                haystacks = (listOf(choice.name, choice.slug) + choice.aliases).map { it.lowercase() },
                isLatest = newest[identities[index].line] == identities[index].version,
            )
        }
    }

    private fun has(capability: Capability, entry: Entry): Boolean {
        val small = entry.words.any { it in smallWords }
        val large = !small && entry.words.any { it in largeWords }
        return when (capability) {
            Capability.Cheap -> small
            Capability.Fast -> small || entry.choice.descriptors.any { it.id.lowercase().contains("fast") }
            Capability.Smart -> large && entry.isLatest
            Capability.Latest -> entry.isLatest
            Capability.Long -> entry.words.contains("1m") || entry.choice.descriptors.any { descriptor ->
                val select = descriptor.kind as? ProviderOptionDescriptor.Kind.Select ?: return@any false
                select.choices.any { nameWords("${it.id} ${it.label}").contains("1m") }
            }
        }
    }

    /** Whether one typed word finds a model: inside its name, slug or an alias, at the start of a provider word, or as the vendor of either. */
    private fun matches(word: String, entry: Entry): Boolean {
        if (entry.haystacks.any { it.contains(word) }) return true
        if (entry.providerWords.any { it.startsWith(word) }) return true
        if (word.length < 3) return false
        for ((vendor, families) in vendorFamilies) {
            if (vendor.startsWith(word) && families.any { it in entry.words }) return true
        }
        for ((vendor, names) in vendorProviders) {
            if (vendor.startsWith(word) && names.any { name -> entry.providerWords.any { it.contains(name) } }) return true
        }
        return false
    }

    /** What a query finds, the picked model's provider first among equals. An empty query finds nothing. */
    fun search(query: String, choices: List<ModelChoice>, selectedId: String? = null): SearchResult {
        val tokens = query.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (tokens.isEmpty()) return SearchResult(emptyList(), false, emptyList(), emptyList())
        val all = entries(choices)
        val words = mutableListOf<String>()
        val capabilities = mutableListOf<Pair<String, Capability>>()
        for (token in tokens) {
            val capability = capabilityWords[token]
            if (capability != null) {
                if (capabilities.none { it.second == capability }) capabilities += token to capability
            } else if (token !in words) {
                words += token
            }
        }
        val home = choices.firstOrNull { it.id == selectedId }?.instanceId
        // A capability word also finds a model that carries the word in its name ("Grok 4.7 Fast").
        val capable = all.filter { entry -> capabilities.all { has(it.second, entry) || entry.words.contains(it.first) } }
        fun ranked(found: List<Pair<Entry, Int>>): List<ModelChoice> = found.sortedWith { a, b ->
            if (a.second != b.second) return@sortedWith a.second.compareTo(b.second)
            val aHome = a.first.choice.instanceId == home
            val bHome = b.first.choice.instanceId == home
            if (aHome != bHome) return@sortedWith if (aHome) -1 else 1
            a.first.index.compareTo(b.first.index)
        }.map { it.first.choice }
        val filters = capabilities.map { it.second.label }
        val exact = capable.filter { entry -> words.all { matches(it, entry) } }.map { entry ->
            // A word that starts a name word outranks one found inside it.
            entry to if (words.all { word -> entry.words.any { it.startsWith(word) } }) 0 else 1
        }
        if (exact.isNotEmpty() || words.isEmpty()) return SearchResult(ranked(exact), false, words, filters)
        val close = mutableListOf<Pair<Entry, Int>>()
        for (entry in capable) {
            var total = 0
            var near = true
            for (word in words) {
                if (matches(word, entry)) continue
                val distance = closestWordDistance(word, entry.words + entry.providerWords)
                if (distance == null) {
                    near = false
                    break
                }
                total += distance
            }
            if (near) close += entry to total
        }
        return SearchResult(ranked(close), close.isNotEmpty(), words, filters)
    }

    /** The parts of a name or provider a search matched, for highlighting. */
    fun highlights(text: String, words: List<String>): List<IntRange> {
        val ranges = mutableListOf<IntRange>()
        for (word in words) {
            if (word.isEmpty()) continue
            var start = 0
            while (start < text.length) {
                val index = text.indexOf(word, start, ignoreCase = true)
                if (index < 0) break
                ranges += index until index + word.length
                start = index + word.length
            }
        }
        return ranges
    }

    // Typos

    /** Damerau-Levenshtein distance (adjacent transpositions count once), or null once it exceeds [max]. */
    internal fun boundedEditDistance(a: String, b: String, max: Int): Int? {
        if (abs(a.length - b.length) > max) return null
        var twoBack = IntArray(0)
        var previous = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            val current = IntArray(b.length + 1)
            current[0] = i
            var rowMin = i
            for (j in 1..b.length) {
                val cost = if (a[i - 1] == b[j - 1]) 0 else 1
                var value = min(min(previous[j] + 1, current[j - 1] + 1), previous[j - 1] + cost)
                if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) value = min(value, twoBack[j - 2] + 1)
                current[j] = value
                rowMin = min(rowMin, value)
            }
            if (rowMin > max) return null
            twoBack = previous
            previous = current
        }
        return previous[b.length].takeIf { it <= max }
    }

    /**
     * The distance from a typed word to the closest of a model's words, within one edit, or two
     * for seven or more characters. Words under three characters and versions are never guessed at.
     */
    internal fun closestWordDistance(word: String, candidates: List<String>): Int? {
        if (word.length < 3 || isVersion(word)) return null
        val budget = if (word.length >= 7) 2 else 1
        var best: Int? = null
        for (candidate in candidates) {
            if (candidate.length < 3) continue
            // A typed start of a longer word may be missing letters, so it is compared with each start it could be.
            var targets = listOf(candidate)
            val shortest = max(3, word.length - budget)
            if (candidate.length > shortest) {
                targets = (shortest..min(candidate.length, word.length + budget)).map { candidate.take(it) }
            }
            for (target in targets) {
                val distance = boundedEditDistance(word, target, budget) ?: continue
                if (best == null || distance < best) best = distance
            }
        }
        return best
    }
}
