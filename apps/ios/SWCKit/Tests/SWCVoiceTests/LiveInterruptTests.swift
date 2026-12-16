import Foundation
import Testing
@testable import SWCVoice

/// Plays until flushed, and again when more audio arrives (1886).
@MainActor final class ReplyPlayback: LivePlayback {
  var played: [Data] = []
  var flushes = 0
  var playing = false
  var isPlaying: Bool { playing }
  func play(_ pcm: Data) { played.append(pcm); playing = true }
  func flush() { flushes += 1; playing = false }
  func stop() { playing = false }
}

@MainActor final class TestClock {
  var now = ContinuousClock.now
  func advance(_ by: Duration) { now = now.advanced(by: by) }
}

@Suite struct WindowedBargeInTests {
  @Test func aDipBetweenSyllablesStillCounts() {
    var detector = BargeInDetector()
    let levels: [Float] = [-20, -20, -20, -60, -20, -20, -20]
    let fired = levels.map { detector.feed(frame(dbfs: $0), duration: .milliseconds(20)) }
    #expect(fired.firstIndex(of: true) == 6, "120 ms of speech inside 200 ms")
  }

  @Test func itFiresAgainAfterAQuietWindow() {
    var detector = BargeInDetector()
    var fired = 0
    for _ in 0..<10 where detector.feed(frame(dbfs: -20), duration: .milliseconds(20)) { fired += 1 }
    for _ in 0..<10 where detector.feed(frame(dbfs: -60), duration: .milliseconds(20)) { fired += 1 }
    for _ in 0..<10 where detector.feed(frame(dbfs: -20), duration: .milliseconds(20)) { fired += 1 }
    #expect(fired == 2)
  }
}

@MainActor @Suite struct LiveInterruptTests {
  func parts() -> (FakeChannel, FakeMicrophone, ReplyPlayback, LiveTurn, TestClock) {
    let channel = FakeChannel()
    let mic = FakeMicrophone()
    let playback = ReplyPlayback()
    let clock = TestClock()
    let turn = LiveTurn(transport: RelayLiveTransport(channel: channel), microphone: mic, playback: playback, now: { clock.now })
    return (channel, mic, playback, turn, clock)
  }

  let piece = Data(repeating: 1, count: 960)

  @Test func aTapStopsTheReplyAndKeepsListening() async throws {
    let (channel, mic, playback, turn, _) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "tap", locale: "en-US"))
    channel.deliver?(.audio(pcm: piece))
    #expect(turn.isSpeaking)
    turn.interrupt()
    #expect(!turn.isSpeaking && playback.flushes == 1)
    #expect(channel.sent.contains(.interrupt))
    #expect(turn.isRunning && mic.stops == 0, "the conversation goes on")
  }

  @Test func audioOnItsWayAfterAFlushIsNotPlayedUntilTheComputerConfirms() async throws {
    let (channel, _, playback, turn, _) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "hold", locale: "en-US"))
    channel.deliver?(.audio(pcm: piece))
    turn.interrupt()
    channel.deliver?(.audio(pcm: piece))
    channel.deliver?(.audio(pcm: piece))
    #expect(playback.played.count == 1, "the old reply stays silent")
    channel.deliver?(.interrupted)
    channel.deliver?(.audio(pcm: piece))
    #expect(playback.played.count == 2 && turn.isSpeaking, "the next reply plays")
  }

  @Test func aComputerThatNeverConfirmsOnlyHoldsForAMoment() async throws {
    let (channel, _, playback, turn, clock) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "old-mac", locale: "en-US"))
    channel.deliver?(.audio(pcm: piece))
    turn.interrupt()
    clock.advance(.milliseconds(1100))
    channel.deliver?(.audio(pcm: piece))
    #expect(playback.played.count == 1)
    clock.advance(.milliseconds(200))
    channel.deliver?(.audio(pcm: piece))
    #expect(playback.played.count == 2)
  }

  @Test func speakingOverTheReplyTwiceStopsItTwice() async throws {
    let (channel, mic, playback, turn, _) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "twice", locale: "en-US"))
    channel.deliver?(.audio(pcm: piece))
    let loud = frame(dbfs: -18)
    for _ in 0..<8 { mic.feed?(loud) }
    #expect(playback.flushes == 1)
    // The computer confirmed, a new reply began, and the person speaks over it too.
    channel.deliver?(.interrupted)
    channel.deliver?(.audio(pcm: piece))
    for _ in 0..<8 { mic.feed?(loud) }
    #expect(playback.flushes == 2)
    #expect(channel.sent.filter { $0 == .interrupt }.count == 2)
    channel.deliver?(.audio(pcm: piece))
    #expect(playback.played.count == 2, "held after the second stop too, on the same clock tick")
  }

  @Test func wordsHeardJustAfterAReplyEndedAreANormalTurn() async throws {
    let (channel, _, playback, turn, clock) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "turn-taking", locale: "en-US"))
    channel.deliver?(.audio(pcm: piece))
    playback.playing = false
    clock.advance(.milliseconds(300))
    channel.deliver?(.speechStarted)
    #expect(!channel.sent.contains(.interrupt), "nothing was playing: no interrupt goes up")
    channel.deliver?(.audio(pcm: piece))
    #expect(playback.played.count == 2, "the answer to them plays from its first piece")
  }

  @Test func theComputerHearingWhatThePhoneAlreadyStoppedSendsNoSecondInterrupt() async throws {
    let (channel, mic, playback, turn, _) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "both", locale: "en-US"))
    channel.deliver?(.audio(pcm: piece))
    for _ in 0..<8 { mic.feed?(frame(dbfs: -18)) }
    // Late audio starts the player again inside the hold on some routes.
    playback.playing = true
    channel.deliver?(.speechStarted)
    #expect(channel.sent.filter { $0 == .interrupt }.count == 1)
    #expect(playback.flushes == 1)
  }

  @Test func theComputerHearingSpeechOverAPlayingReplyStopsItOnce() async throws {
    let (channel, _, playback, turn, _) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "service", locale: "en-US"))
    channel.deliver?(.audio(pcm: piece))
    channel.deliver?(.speechStarted)
    #expect(playback.flushes == 1 && channel.sent.filter { $0 == .interrupt }.count == 1)
    channel.deliver?(.audio(pcm: piece))
    #expect(playback.played.count == 1, "held until the computer confirms")
    channel.deliver?(.interrupted)
    channel.deliver?(.audio(pcm: piece))
    #expect(playback.played.count == 2)
  }

  @Test func theComputerHearingSpeechWithNothingPlayedChangesNothing() async throws {
    let (channel, _, playback, turn, _) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "idle", locale: "en-US"))
    channel.deliver?(.speechStarted)
    #expect(!channel.sent.contains(.interrupt) && playback.flushes == 0)
    channel.deliver?(.audio(pcm: piece))
    #expect(playback.played.count == 1)
  }

  @Test func wordsSaidWhileTheSessionOpensAreSentOnceItIsOpen() async throws {
    let (channel, mic, _, turn, _) = parts()
    turn.captureEarly = true
    channel.holdOpen = true
    let start = Task { try await turn.start(LiveSessionRequest(turnId: "early", locale: "en-US")) }
    for _ in 0..<1000 where mic.feed == nil { await Task.yield() }
    #expect(mic.feed != nil, "the microphone opens before the session does")
    for _ in 0..<3 { mic.feed?(frame(dbfs: -18)) }
    #expect(channel.sent.isEmpty)
    channel.releaseOpen()
    _ = try await start.value
    let seqs = channel.sent.compactMap { if case let .audio(seq, _) = $0 { seq } else { nil } }
    #expect(seqs == [0, 1, 2], "in order, from the first frame")
  }

  @Test func aStopWhileTheSessionOpensClosesTheMicrophoneAtOnceAndSendsNothingSaid() async throws {
    let (channel, mic, _, turn, _) = parts()
    turn.captureEarly = true
    channel.holdOpen = true
    let start = Task { try await turn.start(LiveSessionRequest(turnId: "stopped", locale: "en-US")) }
    for _ in 0..<1000 where mic.feed == nil { await Task.yield() }
    for _ in 0..<3 { mic.feed?(frame(dbfs: -18)) }
    turn.stop()
    #expect(mic.stops == 1, "before the session answers, so the audio session can be given back")
    channel.releaseOpen()
    await #expect(throws: CancellationError.self) { try await start.value }
    #expect(channel.sent == [.close], "nothing said before the stop is sent")
    #expect(mic.stops == 1 && !turn.isRunning)
  }

  @Test func aSessionThatFailsToOpenClosesTheEarlyMicrophone() async throws {
    let (channel, mic, _, turn, _) = parts()
    turn.captureEarly = true
    channel.failure = LiveUnavailable.unreachable
    await #expect(throws: LiveUnavailable.self) { try await turn.start(LiveSessionRequest(turnId: "fail", locale: "en-US")) }
    #expect(mic.stops == 1 && !turn.isRunning)
  }

  @Test func theInterruptedMessageRoundTripsAndOlderMessagesStillRead() throws {
    let data = try WireCoding.encoder.encode(LiveDownlink.interrupted)
    #expect(String(decoding: data, as: UTF8.self) == #"{"interrupted":{}}"#)
    #expect(try WireCoding.decoder.decode(LiveDownlink.self, from: data) == .interrupted)
    #expect(try WireCoding.decoder.decode(LiveDownlink.self, from: Data(#"{"speechStarted":{}}"#.utf8)) == .speechStarted)
  }
}
