import Foundation
import Testing
import SWCWatchCore
import SWCWire
@testable import SWCSync
@testable import SWCVoice

/// The phone's link against the fixture engine: Persi's chat, a said phrase and its reply.
@MainActor @Suite struct BridgePercyLinkTests {
  func make(_ scenario: FixtureScenario = .default) async -> (AppModel, BridgePercyLink) {
    let engine = FixtureEngine(scenario: scenario)
    engine.latency = .milliseconds(5)
    let model = AppModel(engine: engine, defaults: UserDefaults(suiteName: "voice-link-\(UUID().uuidString)")!)
    for _ in 0..<200 where model.isLoading { try? await Task.sleep(for: .milliseconds(5)) }
    return (model, BridgePercyLink(model: model))
  }

  @Test func opensPercyAndSendsTheWordsAloneSaidOnThePhone() async {
    let (model, link) = await make()
    var pushed: [WatchConversation] = []
    link.onConversation = { pushed.append($0) }
    let chat = await link.open()
    #expect(chat?.target.kind == .aide)
    let reply = await link.say("  What is running?  ", utterance: "voice-1")
    #expect(reply.ok)
    let target = chat!.target
    let sent = model.session(for: .aide(ProjectRef(environmentId: target.environmentId, projectId: target.itemId))).rows.compactMap { row -> String? in
      if case let .user(text, _, _) = row.kind { return text } else { return nil }
    }.last
    // The fixture is a machine that knows spoken sends: the words alone (1886).
    #expect(sent == "What is running?")
    #expect((model.engine as? FixtureEngine)?.spokenSends.last == SpokenOrigin(surface: "phone", locale: "en", reply: .short))
    for _ in 0..<400 where !(pushed.last.map { !$0.isRunning && $0.replyId != chat?.replyId } ?? false) { try? await Task.sleep(for: .milliseconds(5)) }
    #expect(pushed.last?.reply?.isEmpty == false)
  }

  @Test func replyVoiceStaysOnTheSeatThatReceivedTheQuestion() async throws {
    let (model, link) = await make(.onePercy)
    let target = try #require(await link.open()?.target)
    #expect(await link.say("What is running?", utterance: "voice-seat").ok)
    let alternate = try #require(model.aideSeats.first { $0.ref.environmentId != target.environmentId })
    model.aide = alternate
    #expect(link.replyEnvironmentId == target.environmentId)
    #expect(link.replyEnvironmentId != model.aide?.ref.environmentId)
    link.close()
    #expect(link.replyEnvironmentId == nil)
  }

  @Test func emptyWordsAreRefused() async {
    let (_, link) = await make()
    _ = await link.open()
    #expect(await link.say("   ", utterance: "v").ok == false)
  }

  @Test func sayingBeforeOpeningIsRefused() async {
    let (_, link) = await make()
    #expect(await link.say("hi", utterance: "v").ok == false)
  }
}
