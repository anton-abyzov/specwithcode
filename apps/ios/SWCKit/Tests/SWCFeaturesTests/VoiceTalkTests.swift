import Foundation
import Testing
import SWCVoice
import SWCTransport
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
  var startedSurface: String?
  var duringStart: (() throws -> Void)?
  /// While set, `voice.status` waits until `releaseStatus()`.
  var statusNeverAnswers = false
  private var waitingStatus: [CheckedContinuation<Void, Never>] = []
  func releaseStatus() {
    statusNeverAnswers = false
    let waiting = waitingStatus
    waitingStatus = []
    for continuation in waiting { continuation.resume() }
  }

  func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue {
    methods.append(method)
    switch method {
    case VoiceMethod.status:
      if statusNeverAnswers { await withCheckedContinuation { waitingStatus.append($0) } }
      return try .from(VoiceStatus(liveKeySaved: true, liveAvailable: live, monthlySpentUsd: 1, monthlyCapUsd: 10, sessionLimitMinutes: 20, lockedPhoneVoice: true))
    case VoiceMethod.liveStart:
      try duringStart?()
      startedSurface = payload["surface"]?.stringValue
      return try .from(LiveSessionInfo(sessionId: "live-1", secondsLeft: 1200))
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
  /// Set by a test to stand for Persi's reply playing.
  var speaking = false
  var flushes = 0
  var isPlaying: Bool { speaking }
  var listening = false
  var starts = 0
  func start(_ onSamples: @escaping @MainActor ([Int16]) -> Void) throws { starts += 1; listening = true }
  func stop() { listening = false }
  func play(_ pcm: Data) {}
  func flush() { flushes += 1; speaking = false }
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

  @Test func stopDuringOpenCannotStartTheMicrophone() async {
    let rpc = ScriptedVoiceRpc()
    let audio = SilentLiveAudio()
    let talk = talk(rpc, audio: audio)
    rpc.duringStart = { [weak talk] in talk?.stop() }
    _ = await talk.talk(model: await model())
    // The microphone opens at the tap (1886 AC-11); a stop while the session
    // opens closes it again and it is never opened a second time.
    #expect(!talk.isRunning && !audio.listening)
    #expect(audio.starts <= 1)
    for _ in 0..<1000 where !rpc.methods.contains(VoiceMethod.liveSend) { await Task.yield() }
    #expect(rpc.methods.contains(VoiceMethod.liveSend))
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

  @Test func liveTurnsNameTheirEntrySurface() async {
    for surface in [VoiceSurface.siri, .carplay, .phone] {
      let rpc = ScriptedVoiceRpc()
      let talk = talk(rpc, audio: SilentLiveAudio())
      _ = await talk.talk(model: await model(), surface: surface)
      #expect(rpc.startedSurface == surface.rawValue)
      talk.stop()
    }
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

  @Test func aTapDuringALiveReplyStopsTheReplyAndKeepsTheSession() async throws {
    let rpc = ScriptedVoiceRpc()
    let audio = SilentLiveAudio()
    let talk = talk(rpc, audio: audio)
    let model = await model()
    _ = await talk.talk(model: model)
    audio.speaking = true
    _ = await talk.talk(model: model)
    #expect(audio.flushes == 1 && !audio.speaking, "the reply stops")
    #expect(talk.isRunning && audio.listening, "the conversation stays open")
    for _ in 0..<1000 where !rpc.methods.contains(VoiceMethod.liveSend) { await Task.yield() }
    #expect(rpc.methods.contains(VoiceMethod.liveSend), "the interrupt goes up")
    // Nothing plays now: the next tap hangs up, as before.
    _ = await talk.talk(model: model)
    #expect(!talk.isRunning && !audio.listening)
  }

  @Test func anEngineNeverChosenRunsLiveWhenTheMachineHasIt() async {
    let rpc = ScriptedVoiceRpc()
    let audio = SilentLiveAudio()
    let talk = talk(rpc, audio: audio)
    talk.settings = VoiceSettings(defaults: UserDefaults(suiteName: "voice-live-unset-\(UUID().uuidString)")!)
    #expect(!talk.settings.engineChosen)
    _ = await talk.talk(model: await model())
    #expect(talk.lastPath == "live" && rpc.methods.contains(VoiceMethod.liveStart))
    #expect(talk.settings.engine == .gptLive && talk.settings.engineChosen, "saved, so Settings shows it")
    talk.stop()
  }

  @Test func anEngineNeverChosenStaysBuiltInWithoutAWordWhenTheMachineLacksLive() async {
    let rpc = ScriptedVoiceRpc()
    rpc.live = false
    let talk = talk(rpc, audio: SilentLiveAudio())
    talk.settings = VoiceSettings(defaults: UserDefaults(suiteName: "voice-live-unset-\(UUID().uuidString)")!)
    let said = spoken(talk)
    _ = await talk.talk(model: await model())
    #expect(talk.lastPath.hasPrefix("built-in") && !rpc.methods.contains(VoiceMethod.liveStart))
    #expect(!said().contains { $0.contains("GPT-Live") }, "no notice for a choice nobody made")
    #expect(!talk.settings.engineChosen)
    await talk.waitUntilDone()
  }

  @Test func aChosenBuiltInNeverAsksTheMachineForLive() async {
    let rpc = ScriptedVoiceRpc()
    let talk = talk(rpc, audio: SilentLiveAudio())
    talk.settings.engine = .builtIn
    _ = await talk.talk(model: await model())
    #expect(talk.lastPath == "built-in: chosen")
    #expect(!rpc.methods.contains(VoiceMethod.status) && !rpc.methods.contains(VoiceMethod.liveStart))
    await talk.waitUntilDone()
  }

  /// With "Transcribe with ElevenLabs" on, a chosen Built-in reads whether
  /// the computer can transcribe beside the turn, never before it (1886).
  @Test func aChosenBuiltInWithScribeReadsStatusWithoutWaiting() async {
    let rpc = ScriptedVoiceRpc()
    rpc.statusNeverAnswers = true
    let talk = talk(rpc, audio: SilentLiveAudio())
    talk.settings.engine = .builtIn
    talk.settings.transcribeWithElevenLabs = true
    _ = await talk.talk(model: await model())
    #expect(talk.lastPath == "built-in: chosen")
    for _ in 0..<1000 where !rpc.methods.contains(VoiceMethod.status) { await Task.yield() }
    #expect(rpc.methods.contains(VoiceMethod.status) && !rpc.methods.contains(VoiceMethod.liveStart))
    rpc.releaseStatus()
    await talk.waitUntilDone()
  }

  @Test func aStatusReadWithNoAnswerInTimeStillStartsLive() async {
    let rpc = ScriptedVoiceRpc()
    rpc.statusNeverAnswers = true
    let audio = SilentLiveAudio()
    let talk = talk(rpc, audio: audio)
    talk.statusWait = .milliseconds(30)
    _ = await talk.talk(model: await model())
    #expect(talk.lastPath == "live" && audio.listening, "the start went out without the status")
    #expect(rpc.methods.filter { $0 == VoiceMethod.status }.count == 1, "one wait, not a second read of the same computer")
    talk.stop()
    rpc.releaseStatus()
  }

  @Test func aSecondTurnSoonAfterSkipsTheStatusWait() async throws {
    let rpc = ScriptedVoiceRpc()
    let talk = talk(rpc, audio: SilentLiveAudio())
    let model = await model()
    _ = await talk.talk(model: model)
    talk.stop()
    rpc.methods = []
    rpc.statusNeverAnswers = true
    _ = await talk.talk(model: model)
    #expect(talk.lastPath == "live" && rpc.methods.contains(VoiceMethod.liveStart), "started on the status read a moment ago")
    talk.stop()
    rpc.releaseStatus()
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
    #expect(said().contains(VoiceLockedPhone.offNotice))
  }

  @Test func stopDuringLockedOpenCancelsTransientRetries() async {
    let voice = ScriptedVoiceRpc()
    let talk = talk(voice, audio: SilentLiveAudio())
    talk.settings.worksWhenLocked = true
    talk.isLocked = { true }
    talk.lockedRoute = { _ in voice }
    var releases = 0
    talk.lockedEnded = { _, _ in releases += 1 }
    voice.duringStart = { [weak talk] in
      talk?.stop()
      #expect(Task.isCancelled)
      throw TransportError.closed
    }
    _ = await talk.talk(model: await model())
    #expect(voice.methods == [VoiceMethod.liveStart])
    #expect(releases == 1 && !talk.isRunning)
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
    #expect(said().contains(VoiceLockedPhone.offNotice))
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

/// `voice.ask` and `voice.reply` as the machine answers them over the voice-only login.
@MainActor final class AskReplyRpc: VoiceRpc {
  var methods: [String] = []
  var asked: [VoiceAskInput] = []
  /// Answers to `voice.reply`, in order; the last one repeats.
  var replies: [Result<JSONValue, Error>] = [.success(AskReplyRpc.done("Best match: Fix iPhone notification badges, from last Tuesday."))]
  var askError: Error?
  var liveError: Error?

  static func done(_ spoken: String, more: Bool = false) -> JSONValue {
    .object(["state": .string("done"), "spoken": .string(spoken), "more": .bool(more)])
  }
  static let working: JSONValue = .object(["state": .string("working"), "spoken": .null, "more": .bool(false)])

  func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue {
    methods.append(method)
    switch method {
    case VoiceMethod.ask:
      if let askError { throw askError }
      let input = try payload.decode(VoiceAskInput.self)
      asked.append(input)
      return .object(["requestId": .string("voice:phone:\(input.utteranceId)"), "delivery": .string("started")])
    case VoiceMethod.reply:
      let next = replies.count > 1 ? replies.removeFirst() : replies[0]
      return try next.get()
    case VoiceMethod.liveStart:
      throw liveError ?? ServerError(kind: .other(tag: "RpcMethodNotFound"), message: "No.")
    default: return .object([:])
    }
  }

  func stream(_ method: String, _ payload: JSONValue) async throws -> AsyncThrowingStream<JSONValue, Error> {
    methods.append(method)
    return AsyncThrowingStream { $0.finish() }
  }
}

@MainActor final class HeardWords: VoiceListening {
  let words: String
  init(_ words: String) { self.words = words }
  func listen(locale: Locale, hints: [String]) async throws -> String { words }
  func cancel() {}
}

/// A daily question or a find request through Siri on a locked phone, on the
/// built-in engine over the voice-only login (1702 AC-06).
@MainActor @Suite struct VoiceTalkLockedTests {
  static let findWords = "Find the thread where we fixed iPhone notifications last week"

  func model() async -> AppModel {
    let engine = FixtureEngine(scenario: .default)
    engine.latency = .milliseconds(5)
    engine.streamDelay = .zero
    let model = AppModel(engine: engine, defaults: UserDefaults(suiteName: "voice-locked-\(UUID().uuidString)")!)
    for _ in 0..<200 where model.isLoading { try? await Task.sleep(for: .milliseconds(5)) }
    return model
  }

  /// A locked phone with Talk while locked on and the given login.
  func talk(_ voice: AskReplyRpc?, engine: VoiceEngineChoice = .builtIn, words: String = findWords) -> (VoiceTalk, () -> [String], () -> [LiveUnavailable?]) {
    let talk = VoiceTalk()
    talk.settings = VoiceSettings(defaults: UserDefaults(suiteName: "voice-locked-settings-\(UUID().uuidString)")!)
    talk.settings.engine = engine
    talk.settings.worksWhenLocked = true
    talk.isLocked = { true }
    talk.liveRoute = { _ in Issue.record("The full session is unreadable while locked"); return nil }
    talk.liveAudio = { SilentLiveAudio() }
    talk.lockedRoute = { _ in voice }
    talk.lockedPrepare = { _, _ in Issue.record("No mint while locked") }
    talk.listener = { HeardWords(words) }
    var ended: [LiveUnavailable?] = []
    talk.lockedEnded = { _, problem in ended.append(problem) }
    var said: [String] = []
    talk.hooks.phase = { _, words in if let words, said.last != words { said.append(words) } }
    return (talk, { said }, { ended })
  }

  @Test func aFindRequestGoesOverTheVoiceLoginAndTheBestMatchIsSpoken() async {
    let voice = AskReplyRpc()
    voice.replies = [.success(AskReplyRpc.working), .success(AskReplyRpc.done("Best match: Fix iPhone notification badges, from last Tuesday."))]
    let (talk, said, ended) = talk(voice)
    let words = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(words == Self.findWords)
    #expect(voice.methods == [VoiceMethod.ask, VoiceMethod.reply, VoiceMethod.reply])
    #expect(voice.asked.first?.text == Self.findWords, "The machine adds its own note; the words go as heard")
    #expect(voice.asked.first?.surface == .phone, "Called with no entry named: the Talk button")
    #expect(said().contains("Best match: Fix iPhone notification badges, from last Tuesday."))
    #expect(ended() == [nil], "The voice connection is let go once")
    #expect(!talk.isRunning)
  }

  @Test func aClarifyingQuestionIsSpokenAsTheAnswer() async {
    let voice = AskReplyRpc()
    voice.replies = [.success(AskReplyRpc.done("Two threads fit: badges or the lock screen sound. Which one?"))]
    let (talk, said, _) = talk(voice)
    _ = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(said().contains("Two threads fit: badges or the lock screen sound. Which one?"))
  }

  @Test func aLongAnswerSaysTheRestWaitsForTheAsking() async {
    let voice = AskReplyRpc()
    voice.replies = [.success(AskReplyRpc.done("Best match: Fix iPhone notification badges. The rest is on your phone.", more: true))]
    let (talk, said, _) = talk(voice)
    _ = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(said().last?.hasSuffix("The rest is on your phone.") == true)
  }

  @Test func whatNeedsMeRunsLockedWithoutAMicrophone() async {
    let voice = AskReplyRpc()
    voice.replies = [.success(AskReplyRpc.done("Two threads need you."))]
    let (talk, said, ended) = talk(voice)
    talk.hooks.phase = { phase, words in #expect(phase != .listening) ; _ = words }
    await talk.ask(VoiceTalk.whatNeedsMe, model: await model())
    await talk.waitUntilDone()
    #expect(voice.asked.map(\.text) == [VoiceTalk.whatNeedsMe])
    #expect(ended() == [nil])
    _ = said
  }

  @Test func noSavedLoginSaysHowToRenewIt() async {
    let (talk, said, _) = talk(nil)
    _ = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(said().contains(VoiceLockedPhone.renewNotice))
    #expect(!talk.isRunning)
  }

  @Test func aRefusedLoginSaysHowToRenewAndIsDropped() async {
    let voice = AskReplyRpc()
    voice.askError = ServerError(kind: .authorization(requiredScope: "voice:converse"), message: "No.")
    let (talk, said, ended) = talk(voice)
    _ = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(said().contains(VoiceLockedPhone.renewNotice))
    #expect(ended() == [.needsUnlock])
  }

  @Test func theSwitchOffOnTheMachineSaysSo() async {
    let voice = AskReplyRpc()
    voice.replies = [.failure(ServerError(kind: .authorization(requiredScope: nil), message: VoiceLockedPhone.switchedOffNotice))]
    let (talk, said, ended) = talk(voice)
    _ = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(said().contains(VoiceLockedPhone.switchedOffNotice))
    #expect(ended() == [.lockedOff])
  }

  @Test func aLostConnectionSaysToAskAgainAndKeepsTheLogin() async {
    let voice = AskReplyRpc()
    voice.askError = TransportError.unreachable("No voice connection")
    let (talk, said, ended) = talk(voice)
    _ = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(said().contains(VoiceLockedPhone.retryNotice))
    #expect(ended() == [.unreachable], "Only a refused login is dropped")
  }

  @Test func persiOffOnTheMachineSaysTheMachinesOwnWords() async {
    let voice = AskReplyRpc()
    let message = "Persi is turned off on this machine. Turn it on in Settings."
    voice.askError = ServerError(kind: .other(tag: "VoiceConverseError"), message: message, raw: .object(["reason": .string("percy-off"), "message": .string(message)]))
    let (talk, said, _) = talk(voice)
    _ = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(said().contains(message))
  }

  @Test func gptLiveWithoutAKeyCarriesOnBuiltInOverTheSameLogin() async {
    let voice = AskReplyRpc()
    voice.liveError = ServerError(kind: .other(tag: "VoiceConverseError"), message: "Live voice needs an OpenAI key saved on this machine.", raw: .object(["reason": .string("no-live-key"), "message": .string("Live voice needs an OpenAI key saved on this machine."), "fallback": .string("builtin")]))
    let (talk, said, _) = talk(voice, engine: .gptLive)
    _ = await talk.talk(model: await model())
    await talk.waitUntilDone()
    #expect(voice.methods.first == VoiceMethod.liveStart)
    #expect(voice.methods.contains(VoiceMethod.ask))
    #expect(said().contains("Best match: Fix iPhone notification badges, from last Tuesday."))
  }

  @Test func aSiriQuestionIsAskedOnceWithoutTheMicrophone() async {
    let voice = AskReplyRpc()
    let (talk, said, ended) = talk(voice)
    var listened = false
    talk.hooks.phase = { phase, _ in if phase == .listening { listened = true } }
    await talk.ask(Self.findWords, model: await model())
    await talk.waitUntilDone()
    #expect(!listened)
    #expect(voice.asked.map(\.text) == [Self.findWords])
    #expect(ended() == [nil])
    _ = said
  }

  @Test func aLockedTurnDoesNotWakeTheFullSession() {
    let talk = VoiceTalk()
    talk.isLocked = { true }
    #expect(!talk.holdsEngine)
    talk.isLocked = { false }
    #expect(talk.holdsEngine)
  }

  @Test func eachEntryNamesItsOwnSurface() async {
    for surface in [VoiceSurface.siri, .carplay, .phone] {
      let voice = AskReplyRpc()
      let (talk, _, _) = talk(voice)
      _ = await talk.talk(model: await model(), surface: surface)
      await talk.waitUntilDone()
      #expect(voice.asked.first?.surface == surface)
    }
  }

  /// Siri started the app cold: machines still loading. With the voice login
  /// ready the turn does not wait for the rest of the model.
  @Test func aColdLockedStartDoesNotWaitForTheWholeModel() async {
    let model = await model()
    model.isLoading = true
    let voice = AskReplyRpc()
    let (talk, said, _) = talk(voice)
    talk.loadWait = .seconds(5)
    let start = ContinuousClock.now
    var asked: ContinuousClock.Instant?
    talk.hooks.phase = { phase, _ in if phase == .thinking, asked == nil { asked = .now } }
    _ = await talk.talk(model: model)
    await talk.waitUntilDone()
    let toAsk = asked.map { start.duration(to: $0) }
    print("1702 cold locked start: words sent after \(toAsk.map { "\($0)" } ?? "never")")
    #expect(toAsk.map { $0 < .seconds(1) } == true)
    _ = said
  }

  /// 1719: Persi's own machine wins when ready; a slow machine is waited for
  /// only while the pick is unclear, and passed over once time is up.
  @Test func theVoiceMachinePickPrefersPersisOwnAndPassesOverSilentOnes() {
    let answers = VoiceMachineAnswers()
    let ids = ["own", "m4", "m3"]
    #expect(answers.decide(ids, waiting: true) == nil)
    answers.ready["m4"] = true
    #expect(answers.decide(ids, waiting: true) == nil)
    #expect(answers.decide(ids, waiting: false) == .machine("m4"))
    answers.ready["own"] = false
    #expect(answers.decide(ids, waiting: true) == .machine("m4"))
    answers.ready["own"] = true
    #expect(answers.decide(ids, waiting: true) == .machine("own"))
    // A chosen voice: a ready machine without it waits for one that has it.
    let voiced = VoiceMachineAnswers()
    voiced.ready["own"] = true; voiced.voiced["own"] = false
    #expect(voiced.decide(ids, waiting: true) == nil, "the others may have the voice")
    #expect(voiced.decide(ids, waiting: false) == .machine("own"), "out of time: ready beats nothing")
    voiced.ready["m4"] = true; voiced.voiced["m4"] = true
    #expect(voiced.decide(ids, waiting: true) == .machine("m4"), "the one with the voice wins over the first ready")
    // A faster peer never takes Persi's own place before it has answered.
    let fast = VoiceMachineAnswers()
    fast.ready["m4"] = true; fast.voiced["m4"] = true
    #expect(fast.decide(ids, waiting: true) == nil, "Persi's own machine has not answered yet")
    fast.ready["own"] = true; fast.voiced["own"] = true
    #expect(fast.decide(ids, waiting: true) == .machine("own"))
    let none = VoiceMachineAnswers()
    none.ready = ["own": false, "m4": false, "m3": false]
    #expect(none.decide(ids, waiting: true) == .noneReady)
    #expect(none.decide(ids, waiting: false) == nil)
  }
}
