package com.specwithcode.sync

import com.specwithcode.wire.ModelOption
import com.specwithcode.wire.ProviderOptionDescriptor
import com.specwithcode.wire.ProviderOptionDescriptor.Choice
import kotlinx.serialization.json.Json

/** Sample data for the thread controls: the models a machine lists, a bound increment and a withheld output. Shared with the iOS app. */
internal object FixtureModels {
    /** Opus's options as a machine lists them. */
    val claudeOptions: List<ProviderOptionDescriptor> = listOf(
        ProviderOptionDescriptor(
            "contextWindow", "Context window",
            kind = ProviderOptionDescriptor.Kind.Select(listOf(Choice("200k", "200K"), Choice("1m", "1M", isDefault = true))),
        ),
        ProviderOptionDescriptor(
            "effort", "Reasoning",
            kind = ProviderOptionDescriptor.Kind.Select(
                listOf(
                    Choice("low", "Low"), Choice("medium", "Medium"), Choice("high", "High", isDefault = true),
                    Choice("xhigh", "Extra High"), Choice("max", "Max"),
                ),
            ),
        ),
        ProviderOptionDescriptor("ultracode", "Ultracode", "Multi-agent workflows on every task, at any effort", ProviderOptionDescriptor.Kind.Toggle),
        ProviderOptionDescriptor("thinking", "Thinking", kind = ProviderOptionDescriptor.Kind.Toggle, currentValue = ModelOption.Value.Flag(true)),
        ProviderOptionDescriptor("fastMode", "Fast Mode", kind = ProviderOptionDescriptor.Kind.Toggle),
    )

    /**
     * The models a sample thread can switch to: a machine with many providers, several of them
     * serving the same model. Only Claude Code's models take options.
     */
    val choices: List<ModelChoice> by lazy {
        fun models(instanceId: String, provider: String, brand: String?, list: List<Pair<String, String>>, descriptors: List<ProviderOptionDescriptor> = emptyList()) =
            list.map { (slug, name) -> ModelChoice(instanceId, provider, slug, name, brand, descriptors = descriptors) }
        models("claudeAgent", "Claude Code", "claude", listOf("claude-fable-5-2" to "Fable 5.2", "claude-opus-5-5" to "Opus 5.5", "claude-sonnet-5-5" to "Sonnet 5.5", "claude-haiku-5-5" to "Haiku 5.5"), claudeOptions) +
            models("codex", "Codex", "openai", listOf("gpt-5.5" to "GPT-5.5", "gpt-6.2-sol" to "GPT-6.2 Sol", "gpt-6-astra" to "GPT-6 Astra", "gpt-6-luna" to "GPT-6 Luna")) +
            models("muse", "Muse Code", "meta", listOf("muse-wonder-full-1.0" to "Wonder Full 1.0", "muse-wonder-1.0" to "Wonder 1.0")) +
            models("cursor", "Cursor", "cursor", listOf("claude-opus-5-5" to "Claude Opus 5.5", "gemini-4-carbon" to "Gemini 4 Carbon", "gpt-6.2-sol" to "GPT-6.2 Sol", "grok-4.7" to "Grok 4.7")) +
            models("grok", "Grok", "grok", listOf("grok-4.7" to "Grok 4.7", "grok-4.7-fast" to "Grok 4.7 Fast")) +
            models("acpRegistry_copilot", "Copilot Enterprise", "copilot", listOf("claude-opus-5-5" to "Claude Opus 5.5", "claude-sonnet-5-5" to "Claude Sonnet 5.5", "gemini-4-neon" to "Gemini 4 Neon", "gpt-6.2-sol" to "GPT-6.2 Sol", "gpt-6-mini" to "GPT-6 mini")) +
            models("acpRegistry_deepseek", "DeepSeek Harness (Experimental)", "deepseek", listOf("deepseek-v4" to "DeepSeek V4", "deepseek-r2" to "DeepSeek R2")) +
            models("gemini", "Gemini CLI (Vertex AI)", "gemini", listOf("gemini-4-carbon" to "Gemini 4 Carbon", "gemini-4-neon" to "Gemini 4 Neon", "gemini-4-flash" to "Gemini 4 Flash")) +
            models("opencode", "OpenCode Go", "opencode", listOf("kimi-k3" to "Kimi K3", "qwen-4-coder" to "Qwen 4 Coder"))
    }

    private val json = Json { ignoreUnknownKeys = true }

    /** The release thread's increment, bound by the agent's ledger claim. */
    val increment: IncrementProgress by lazy { json.decodeFromString(IncrementProgress.serializer(), SAMPLE_INCREMENT) }

    private const val SAMPLE_INCREMENT = """
    {"threadId":"t-release","incrementId":"0970-phone-fleet-failover","binding":"claim","boundTaskId":"T-05","title":"Phone keeps working when the main machine is off · Sample","status":"active","incrementPath":"/sample/project/.specweave/increments/0970-phone-fleet-failover","specPath":"/sample/project/.specweave/increments/0970-phone-fleet-failover/spec.md","readable":true,"tasks":[{"id":"T-04","title":"Continue on another machine","status":"done","criteria":["AC-04"],"note":null,"commit":"sample-commit"},{"id":"T-05","title":"Physical two-Mac acceptance","status":"blocked","criteria":["AC-06"],"note":"Sample: physical check with the main Mac off has not been run."}],"criteria":[{"id":"AC-04","text":"Show eligible destinations and explain refusal.","met":true},{"id":"AC-06","text":"Verify the phone with the main Mac off and a second Mac reachable.","met":false}],"verify":{"ok":false,"ranAt":"2026-10-21T12:00:00Z"}}
    """

    /** What the release thread's test run printed; the sample machine withheld it from the transcript. */
    const val WITHHELD_TEST_OUTPUT = """> specweave@3.1.0 test
> vitest run

 ✓ src/ledger/merge.test.ts (214 tests) 3.1s
 ✓ src/cli/verify.test.ts (88 tests) 1.4s
 ✓ src/increment/spec.test.ts (402 tests) 6.8s

 Test Files  61 passed (61)
      Tests  1482 passed (1482)
   Duration  41.2s"""
}
