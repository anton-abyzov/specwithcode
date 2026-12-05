import Foundation
import Testing
import SWCWire
@testable import SWCSync

@Suite struct ThreadIdentityTests {
  @Test func catalogNamesAndCrossVendorModel() {
    let provider = ServerProviderSummary(instanceId: "copilot", driver: "githubCopilot", displayName: "GitHub Copilot", models: [.init(slug: "claude-opus-5-5", name: "Opus 5.5")])
    let identity = ThreadIdentity(selection: .init(instanceId: "copilot", model: "claude-opus-5-5"), providers: [provider])
    #expect(identity.label == "GitHub Copilot · Opus 5.5")
    #expect(identity.providerBrand == "copilot")
    #expect(identity.modelBrand == "claude")
  }
  @Test func uncataloguedAndCustomIdsRemainVisible() {
    #expect(ThreadIdentity(selection: .init(instanceId: "claudeAgent", model: "claude-opus-5-5"), providers: []).label == "Claude Code · Opus 5.5")
    let custom = ThreadIdentity(selection: .init(instanceId: "private-lab", model: "team/model-v2"), providers: [])
    #expect(custom.label == "private-lab · team/model-v2")
    #expect(custom.providerBrand == nil)
    #expect(custom.modelBrand == nil)
  }
  @Test func namesTheHarnessAndDropsTheRepeatedMaker() {
    // What a fresh desktop publishes: the provider as "Claude", the model as "Claude Opus 5.5".
    let claude = ServerProviderSummary(instanceId: "claudeAgent", driver: "claudeAgent", displayName: "Claude", models: [.init(slug: "claude-opus-5-5", name: "Claude Opus 5.5")])
    #expect(ThreadIdentity(selection: .init(instanceId: "claudeAgent", model: "claude-opus-5-5"), providers: [claude]).label == "Claude Code · Opus 5.5")
    // The driver names the harness, as on the desktop: an instance someone named is still Claude Code.
    var work = claude
    work.displayName = "Claude (work)"
    #expect(ThreadIdentity(selection: .init(instanceId: "claudeAgent", model: "claude-opus-5-5"), providers: [work]).label == "Claude Code · Opus 5.5")
    // Through another harness the maker is the point.
    let copilot = ServerProviderSummary(instanceId: "copilot", driver: "githubCopilot", displayName: "GitHub Copilot", models: [.init(slug: "claude-opus-5-5", name: "Claude Opus 5.5")])
    #expect(ThreadIdentity(selection: .init(instanceId: "copilot", model: "claude-opus-5-5"), providers: [copilot]).label == "GitHub Copilot · Claude Opus 5.5")
    let codex = ServerProviderSummary(instanceId: "codex", driver: "codex", displayName: "Codex", models: [.init(slug: "gpt-6.1-sol", name: "GPT-6.1-Sol")])
    #expect(ThreadIdentity(selection: .init(instanceId: "codex", model: "gpt-6.1-sol"), providers: [codex]).label == "Codex · GPT-6.1-Sol")
    // Uncatalogued through another harness: the short name gets its maker back.
    var bare = copilot
    bare.models = []
    #expect(ThreadIdentity(selection: .init(instanceId: "copilot", model: "claude-opus-5-5"), providers: [bare]).label == "GitHub Copilot · Claude Opus 5.5")
    // A bare version is not a model name.
    #expect(ThreadIdentity.withoutMaker("Grok 5", harness: "Grok") == "Grok 5")
    #expect(ThreadIdentity.withoutMaker("Grok Build", harness: "Grok") == "Build")
    // Cursor became Grok Build: the harness and its built-in model share a name.
    #expect(ThreadIdentity.withoutMaker("Grok Build", harness: "Grok Build") == "Default")
    #expect(ThreadIdentity.withoutMaker("grok build", harness: "Grok Build") == "Default")
    #expect(ThreadIdentity.withoutMaker("Grok 4.7", harness: "Grok Build") == "Grok 4.7")
    #expect(ThreadIdentity.withoutMaker("Default", harness: "Grok Build") == "Default")
    #expect(ThreadIdentity.harnessNames["cursor"] == "Grok Build")
    #expect(ThreadIdentity.harnessNames["grok"] == "Grok Build")
    #expect(ThreadIdentity.withoutMaker("Claudette 2", harness: "Claude Code") == "Claudette 2")
  }
  @Test func readsAnUncataloguedModelAsTheDesktopDoes() {
    #expect(ThreadIdentity.modelName("claude-opus-5-5[1m]") == "Opus 5.5")
    #expect(ThreadIdentity.modelName("claude-sonnet-4-5-20250929") == "Sonnet 4.5")
    #expect(ThreadIdentity.modelName("claude-3-5-sonnet-latest") == "Sonnet 3.5")
    #expect(ThreadIdentity.modelName("anthropic/claude-haiku-5-5") == "Haiku 5.5")
    #expect(ThreadIdentity.modelName("claude-fable-5-2") == "Fable 5.2")
    #expect(ThreadIdentity.modelName("claude-opus") == "Opus")
    #expect(ThreadIdentity.modelName("gpt-5.5") == "GPT-5.5")
    #expect(ThreadIdentity.modelName("gpt-6.1-sol") == "GPT-6.1 Sol")
    #expect(ThreadIdentity.modelName("gpt-5-5-preview") == "GPT-5.5")
    #expect(ThreadIdentity.modelName("auto") == "Auto")
    #expect(ThreadIdentity.modelName("") == "Unknown model")
    // Not a family this reads: the identifier stays exact.
    #expect(ThreadIdentity.modelName("team/model-v2") == "team/model-v2")
    #expect(ThreadIdentity.modelName("o4-mini") == "o4-mini")
    #expect(ThreadIdentity.modelName("gemini-3-pro") == "gemini-3-pro")
  }
  @Test func registryMarksRequireOfficialIdentity() {
    let official = ServerProviderSummary(instanceId: "custom-instance", driver: "acpRegistry", displayName: "My Copilot", iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg")
    let identity = ThreadIdentity(selection: .init(instanceId: "custom-instance", model: "claude-opus-5-5"), providers: [official])
    #expect(identity.providerBrand == "copilot")
    var droid = official
    droid.iconUrl = "https://cdn.agentclientprotocol.com/registry/v1/latest/factory-droid.svg"
    #expect(ThreadIdentity(selection: .init(instanceId: "custom-instance", model: "auto"), providers: [droid]).providerBrand == "factory")
    var forged = official
    forged.iconUrl = "https://example.com/registry/v1/latest/github-copilot-cli.svg"
    #expect(ThreadIdentity(selection: .init(instanceId: "custom-instance", model: "auto"), providers: [forged]).providerBrand == nil)
    forged.iconUrl = nil
    #expect(ThreadIdentity(selection: .init(instanceId: "custom-instance", model: "auto"), providers: [forged]).providerBrand == nil)
    let deepseek = ServerProviderSummary(instanceId: "acpRegistry_deepseek_harness", driver: "acpRegistry", displayName: "DeepSeek Harness")
    #expect(ThreadIdentity(selection: .init(instanceId: "acpRegistry_deepseek_harness", model: "auto"), providers: [deepseek]).providerBrand == "deepseek")
    let localCopilot = ServerProviderSummary(instanceId: "acpRegistry_github-copilot", driver: "acpRegistry", displayName: "Copilot")
    #expect(ThreadIdentity(selection: .init(instanceId: "acpRegistry_github-copilot", model: "auto"), providers: [localCopilot]).providerBrand == nil)
  }
  @Test func authoritativeCurrentSelectionWins() throws {
    var thread = try TestData.thread()
    thread.modelIdentity = try WireCoding.decoder.decode(ThreadModelIdentity.self, from: Data(#"{"current":{"instanceId":"codex","model":"gpt-6.1-sol"},"preferred":null,"kind":"running"}"#.utf8))
    let summary = ShellSummaries.threadSummary(thread, environmentId: "m", projectTitle: nil, machineLabel: "M", machineOnline: true)
    #expect(summary.identity.label == "Codex · GPT-6.1 Sol")
    thread.latestUserMessageAt = thread.createdAt.addingTimeInterval(100)
    thread.updatedAt = thread.createdAt.addingTimeInterval(1000)
    let active = ShellSummaries.threadSummary(thread, environmentId: "m", projectTitle: nil, machineLabel: "M", machineOnline: true)
    #expect(active.activityAt == [thread.createdAt, thread.latestUserMessageAt!, thread.latestRunRequestedAt ?? .distantPast].max())
  }
}
