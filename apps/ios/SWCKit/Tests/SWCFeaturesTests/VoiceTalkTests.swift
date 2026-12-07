import Foundation
import Testing
import SWCVoice
import SWCWatchCore
@testable import SWCFeatures
@testable import SWCSync
import SWCWire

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

  @Test func aTurnStartedBeforeTheModelLoadsWaitsForIt() async {
    // Siri or CarPlay launched the app: no window, machines still loading.
    let model = await model()
    model.isLoading = true
    let talk = VoiceTalk()
    var began: ContinuousClock.Instant?
    var hooks = VoiceTalk.Hooks()
    hooks.phase = { phase, _ in if phase == .listening, began == nil { began = .now } }
    talk.hooks = hooks
    let start = ContinuousClock.now
    Task { try? await Task.sleep(for: .milliseconds(300)); model.isLoading = false }
    let words = await talk.talk(model: model)
    #expect(words == VoiceTalk.fixtureWords)
    #expect(began.map { start.duration(to: $0) >= .milliseconds(250) } == true, "Listening began before the model loaded")
    await talk.waitUntilDone()
  }

  @Test func aModelThatNeverLoadsIsWaitedForOnlySoLong() async {
    let model = await model()
    model.isLoading = true
    let talk = VoiceTalk()
    talk.loadWait = .milliseconds(200)
    let start = ContinuousClock.now
    _ = await talk.talk(model: model)
    #expect(start.duration(to: .now) < .seconds(5))
    talk.stop()
  }
}

/// A GPT-Live turn through Persi's machine (1690 AC-03, D-08).
@MainActor final class ScriptedVoiceRpc: VoiceRpc {
  var methods: [String] = []
  var live = true
  var streams: [AsyncThrowingStream<JSONValue, Error>.Continuation] = []

  func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue {
    methods.append(method)
    switch method {
    case VoiceMethod.status:
      return try .from(VoiceStatus(liveKeySaved: true, liveAvailable: live, monthlySpentUsd: 1, monthlyCapUsd: 10, sessionLimitMinutes: 20, lockedPhoneVoice: true))
    case VoiceMethod.liveStart: return try .from(LiveSessionInfo(sessionId: "live-1", secondsLeft: 1200))
    case VoiceMethod.liveSend: return .object(["nextSeq": .number(0)])
    default: return .object([:])
    }
  }

  func stream(_ method: String, _ payload: JSONValue) async throws -> AsyncThrowingStream<JSONValue, Error> {
    methods.append(method)
    let (stream, continuation) = AsyncThrowingStream.makeStream(of: JSONValue.self)
    streams.append(continuation)
    return stream
  }
}

@MainActor final class SilentLiveAudio: LiveMicrophone, LivePlayback {
  var isPlaying: Bool { false }
  var listening = false
  func start(_ onSamples: @escaping @MainActor ([Int16]) -> Void) throws { listening = true }
  func stop() { listening = false }
  func play(_ pcm: Data) {}
  func flush() {}
}

@MainActor @Suite struct VoiceTalkLiveTests {
  func model() async -> AppModel {
    let engine = FixtureEngine(scenario: .default)
    engine.latency = .milliseconds(5)
    engine.streamDelay = .zero
    let model = AppModel(engine: engine, defaults: UserDefaults(suiteName: "voice-live-\(UUID().uuidString)")!)
    for _ in 0..<200 where model.isLoading { try? await Task.sleep(for: .milliseconds(5)) }
    return model
  }

  func talk(_ rpc: ScriptedVoiceRpc, audio: SilentLiveAudio) -> VoiceTalk {
    let talk = VoiceTalk()
    talk.settings = VoiceSettings(defaults: UserDefaults(suiteName: "voice-live-settings-\(UUID().uuidString)")!)
    talk.settings.engine = .gptLive
    talk.liveRoute = { _ in rpc }
    talk.liveAudio = { audio }
    return talk
  }

  @Test func aReadyMachineRunsTheTurnLiveUntilItEnds() async throws {
    let rpc = ScriptedVoiceRpc()
    let audio = SilentLiveAudio()
    let talk = talk(rpc, audio: audio)
    var ended = 0
    talk.hooks.ended = { ended += 1 }
    let words = await talk.talk(model: await model())
    #expect(words.isEmpty, "Live turns are heard on the machine")
    #expect(Array(rpc.methods.prefix(2)) == [VoiceMethod.status, VoiceMethod.liveStart])
    #expect(talk.isRunning && talk.phase == .listening && audio.listening)
    for _ in 0..<1000 where rpc.streams.isEmpty { await Task.yield() }
    rpc.streams[0].yield(try .from(LiveDownlink.ended(reason: nil)))
    for _ in 0..<1000 where talk.isRunning { await Task.yield() }
    #expect(!talk.isRunning && !audio.listening && ended == 1)
  }

  @Test func tappingAgainHangsUp() async throws {
    let rpc = ScriptedVoiceRpc()
    let audio = SilentLiveAudio()
    let talk = talk(rpc, audio: audio)
    let model = await model()
    _ = await talk.talk(model: model)
    #expect(talk.isRunning)
    _ = await talk.talk(model: model)
    #expect(!talk.isRunning && !audio.listening)
    for _ in 0..<1000 where !rpc.methods.contains(VoiceMethod.liveSend) { await Task.yield() }
    #expect(rpc.methods.contains(VoiceMethod.liveSend), "close goes up on the uplink")
  }

  @Test func aMachineWithoutLiveFallsBackToBuiltIn() async {
    let rpc = ScriptedVoiceRpc()
    rpc.live = false
    let talk = talk(rpc, audio: SilentLiveAudio())
    let words = await talk.talk(model: await model())
    #expect(words == VoiceTalk.fixtureWords)
    #expect(!rpc.methods.contains(VoiceMethod.liveStart))
    await talk.waitUntilDone()
  }

  func spoken(_ talk: VoiceTalk) -> () -> [String] {
    var said: [String] = []
    talk.hooks.phase = { _, words in if let words, said.last != words { said.append(words) } }
    return { said }
  }

  @Test func atATimeLimitThePhoneSaysSoItself() async throws {
    let rpc = ScriptedVoiceRpc()
    let talk = talk(rpc, audio: SilentLiveAudio())
    let said = spoken(talk)
    _ = await talk.talk(model: await model())
    for _ in 0..<1000 where rpc.streams.isEmpty { await Task.yield() }
    rpc.streams[0].yield(try .from(LiveDownlink.ended(reason: "timeLimit")))
    await talk.waitUntilDone()
    #expect(said().contains("This GPT-Live session reached its time limit."))
  }

  @Test func lockedWithoutTalkWhileLockedSaysToUnlock() async {
    let rpc = ScriptedVoiceRpc()
    let talk = talk(rpc, audio: SilentLiveAudio())
    talk.isLocked = { true }
    var routed = false
    talk.lockedRoute = { _ in routed = true; return rpc }
    let said = spoken(talk)
    _ = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(!routed && rpc.methods.isEmpty)
    #expect(said().contains(VoiceLockedPhone.unlockNotice))
  }

  @Test func lockedTurnsUseTheVoiceLoginWithoutReadingStatus() async throws {
    let full = ScriptedVoiceRpc()
    let voice = ScriptedVoiceRpc()
    let talk = talk(full, audio: SilentLiveAudio())
    talk.settings.worksWhenLocked = true
    talk.isLocked = { true }
    talk.lockedRoute = { _ in voice }
    var ended: [LiveUnavailable?] = []
    talk.lockedEnded = { _, problem in ended.append(problem) }
    var prepared = 0
    talk.lockedPrepare = { _, _ in prepared += 1 }
    let said = spoken(talk)
    _ = await talk.talk(model: await model())
    #expect(full.methods.isEmpty, "The full session is unreadable while locked")
    #expect(voice.methods.first == VoiceMethod.liveStart)
    #expect(prepared == 0, "No mint while locked")
    for _ in 0..<1000 where voice.streams.isEmpty { await Task.yield() }
    voice.streams[0].yield(try .from(LiveDownlink.ended(reason: "lockedOff")))
    await talk.waitUntilDone()
    #expect(ended == [.lockedOff])
    #expect(said().contains(VoiceLockedPhone.switchedOffNotice))
  }

  @Test func unlockedTurnsKeepTheVoiceLoginReady() async {
    let talk = talk(ScriptedVoiceRpc(), audio: SilentLiveAudio())
    talk.settings.worksWhenLocked = true
    var wanted: [Bool] = []
    talk.lockedPrepare = { _, value in wanted.append(value) }
    _ = await talk.talk(model: await model())
    for _ in 0..<1000 where wanted.isEmpty { await Task.yield() }
    #expect(wanted == [true])
    talk.stop()
  }

  @Test func askingWhileLockedSaysToUnlock() async {
    let talk = talk(ScriptedVoiceRpc(), audio: SilentLiveAudio())
    talk.isLocked = { true }
    let said = spoken(talk)
    await talk.ask(VoiceTalk.whatNeedsMe, model: await model())
    #expect(said().contains(VoiceLockedPhone.unlockNotice))
    #expect(!talk.isRunning)
  }

  /// The switch off ends a voice-only session with `notSetUp`: say it is off, not "not set up".
  @Test func aLockedSessionEndedAsNotSetUpSaysTheSwitchIsOff() async throws {
    let voice = ScriptedVoiceRpc()
    let talk = talk(ScriptedVoiceRpc(), audio: SilentLiveAudio())
    talk.settings.worksWhenLocked = true
    talk.isLocked = { true }
    talk.lockedRoute = { _ in voice }
    var ended: [LiveUnavailable?] = []
    talk.lockedEnded = { _, problem in ended.append(problem) }
    let said = spoken(talk)
    _ = await talk.talk(model: await model())
    for _ in 0..<1000 where voice.streams.isEmpty { await Task.yield() }
    voice.streams[0].yield(try .from(LiveDownlink.ended(reason: "notSetUp")))
    await talk.waitUntilDone()
    #expect(ended == [.lockedOff])
    #expect(said().contains(VoiceLockedPhone.switchedOffNotice))
  }
}
