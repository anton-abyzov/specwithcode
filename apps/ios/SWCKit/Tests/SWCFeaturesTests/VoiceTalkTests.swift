import Foundation
import Testing
import SWCVoice
import SWCWatchCore
@testable import SWCFeatures
@testable import SWCSync

/// The phone's voice turns (1690 T-03): the hooks that drive the Live Activity
/// and the engine hold run once per turn, around it.
@MainActor @Suite struct VoiceTalkTests {
  func model() async -> AppModel {
    let engine = FixtureEngine(scenario: .default)
    engine.latency = .milliseconds(5)
    engine.streamDelay = .zero
    let model = AppModel(engine: engine, defaults: UserDefaults(suiteName: "voice-talk-\(UUID().uuidString)")!)
    for _ in 0..<200 where model.isLoading { try? await Task.sleep(for: .milliseconds(5)) }
    return model
  }

  @Test func aTurnBeginsAndEndsOnceAndHearsTheSampleWords() async {
    let talk = VoiceTalk()
    var events: [String] = []
    var hooks = VoiceTalk.Hooks()
    hooks.began = { events.append("began") }
    hooks.ended = { events.append("ended") }
    hooks.phase = { phase, _ in events.append(phase.label) }
    talk.hooks = hooks
    let words = await talk.talk(model: await model())
    #expect(words == VoiceTalk.fixtureWords)
    #expect(talk.isRunning)
    await talk.waitUntilDone()
    #expect(!talk.isRunning)
    #expect(events.first == "began")
    #expect(events.last == "ended")
    #expect(events.filter { $0 == "began" }.count == 1)
    #expect(events.filter { $0 == "ended" }.count == 1)
    #expect(events.contains(SessionPhase.listening.label))
    #expect(events.contains(SessionPhase.thinking.label))
  }

  @Test func askingNeedsNoMicrophone() async {
    let talk = VoiceTalk()
    var began = 0
    var hooks = VoiceTalk.Hooks()
    hooks.began = { began += 1 }
    hooks.phase = { phase, _ in #expect(phase != .listening) }
    talk.hooks = hooks
    await talk.ask(VoiceTalk.whatNeedsMe, model: await model())
    #expect(began == 1)
    for _ in 0..<1000 where talk.isRunning { try? await Task.sleep(for: .milliseconds(10)) }
    #expect(!talk.isRunning)
  }

  @Test func gptLiveFallsBackToBuiltInWithANotice() async {
    let talk = VoiceTalk()
    let store = UserDefaults(suiteName: "voice-talk-live-\(UUID().uuidString)")!
    talk.settings = VoiceSettings(defaults: store)
    talk.settings.engine = .gptLive
    let words = await talk.talk(model: await model())
    #expect(words == VoiceTalk.fixtureWords)
    await talk.waitUntilDone()
  }
}
