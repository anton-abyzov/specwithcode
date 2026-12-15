import Foundation
import Testing
@testable import SWCVoice

@MainActor final class FakeChannel: LiveRelayChannel {
  var sent: [LiveUplink] = []
  var requests: [LiveSessionRequest] = []
  var failure: Error?
  var deliver: (@MainActor (LiveDownlink) -> Void)?
  var nextSeq = 0
  var cancels = 0
  /// Holds `open` until `releaseOpen()`, like a computer still connecting.
  var holdOpen = false
  private var waiting: CheckedContinuation<Void, Never>?
  func releaseOpen() { holdOpen = false; waiting?.resume(); waiting = nil }

  func open(_ request: LiveSessionRequest, onMessage: @escaping @MainActor (LiveDownlink) -> Void) async throws -> LiveSessionInfo {
    requests.append(request)
    if holdOpen { await withCheckedContinuation { waiting = $0 } }
    if let failure { throw failure }
    deliver = onMessage
    return LiveSessionInfo(sessionId: "live-1", secondsLeft: 900, nextSeq: nextSeq)
  }

  func send(_ message: LiveUplink) { sent.append(message) }
  func cancel() { cancels += 1 }
}

@MainActor final class FakeMicrophone: LiveMicrophone {
  var feed: (@MainActor ([Int16]) -> Void)?
  var fails = false
  var stops = 0
  func start(_ onSamples: @escaping @MainActor ([Int16]) -> Void) throws {
    if fails { throw LiveUnavailable.unsupported }
    feed = onSamples
  }
  func stop() { stops += 1 }
}

@MainActor final class FakePlayback: LivePlayback {
  var played: [Data] = []
  var flushes = 0
  var stops = 0
  var isPlaying: Bool { !played.isEmpty && flushes == 0 && stops == 0 }
  func play(_ pcm: Data) { played.append(pcm) }
  func flush() { flushes += 1 }
  func stop() { stops += 1 }
}

struct NetworkDown: Error {}

@Suite struct LiveWireTests {
  @Test func messagesRoundTripAsJSON() throws {
    let up: [LiveUplink] = [.audio(seq: 3, pcm: Data([1, 2, 3, 4])), .interrupt, .close]
    let down: [LiveDownlink] = [.audio(pcm: Data([9, 8])), .speechStarted, .heard(text: "what needs me"), .ended(reason: "spendLimit"), .ended(reason: nil)]
    #expect(try JSONDecoder().decode([LiveUplink].self, from: JSONEncoder().encode(up)) == up)
    #expect(try JSONDecoder().decode([LiveDownlink].self, from: JSONEncoder().encode(down)) == down)
  }

  @Test func framesAre20msAt24kHz() {
    var framer = PCMFramer()
    #expect(PCMFramer.samplesPerFrame == 480)
    #expect(framer.push(Array(repeating: 1, count: 300)).isEmpty)
    let frames = framer.push(Array(repeating: 2, count: 700))
    #expect(frames.count == 2)
    #expect(frames.allSatisfy { $0.count == 480 })
    #expect(frames[0].prefix(300).allSatisfy { $0 == 1 })
    framer.reset()
    #expect(framer.push(Array(repeating: 3, count: 479)).isEmpty)
  }

  @Test func pcmIsLittleEndian16Bit() {
    let samples: [Int16] = [0, 1, -1, .max, .min, 0x1234]
    let data = PCMFramer.data(samples)
    #expect(data.count == 12)
    #expect(Array(data.suffix(2)) == [0x34, 0x12])
    #expect(PCMFramer.samples(data) == samples)
    #expect(PCMFramer.int16([0, 1, -1, 2]) == [0, .max, -.max, .max])
  }
}

@MainActor @Suite struct RelayLiveTransportTests {
  @Test func audioIsNumberedAndTheSessionClosesOnce() async throws {
    let channel = FakeChannel()
    let transport = RelayLiveTransport(channel: channel)
    let info = try await transport.start(LiveSessionRequest(turnId: "t1", locale: "en-US"))
    #expect(info.sessionId == "live-1")
    transport.send(Data([1, 0]))
    transport.send(Data())
    transport.send(Data([2, 0]))
    transport.interruptOutput()
    transport.stop()
    transport.stop()
    transport.send(Data([3, 0]))
    #expect(channel.sent == [.audio(seq: 0, pcm: Data([1, 0])), .audio(seq: 1, pcm: Data([2, 0])), .interrupt, .close])
  }

  @Test func resumedSessionStartsAtTheNextSequenceTheMacExpects() async throws {
    let channel = FakeChannel()
    channel.nextSeq = 12
    let transport = RelayLiveTransport(channel: channel)
    _ = try await transport.start(LiveSessionRequest(turnId: "resumed-turn", locale: "en-US"))
    transport.send(Data([1, 0]))
    #expect(channel.sent == [.audio(seq: 12, pcm: Data([1, 0]))])
  }

  @Test func nothingIsSentBeforeTheSessionOpens() {
    let channel = FakeChannel()
    let transport = RelayLiveTransport(channel: channel)
    transport.send(Data([1, 0]))
    transport.interruptOutput()
    transport.stop()
    #expect(channel.sent.isEmpty)
  }

  @Test func aRefusalKeepsItsReasonAndOtherErrorsAreUnreachable() async {
    let channel = FakeChannel()
    let transport = RelayLiveTransport(channel: channel)
    channel.failure = LiveUnavailable.spendLimit
    await #expect(throws: LiveUnavailable.spendLimit) { try await transport.start(LiveSessionRequest(turnId: "t", locale: "en-US")) }
    channel.failure = NetworkDown()
    await #expect(throws: LiveUnavailable.unreachable) { try await transport.start(LiveSessionRequest(turnId: "t", locale: "en-US")) }
  }

  @Test func downlinkBecomesEvents() async throws {
    let channel = FakeChannel()
    let transport = RelayLiveTransport(channel: channel)
    var events: [LiveEvent] = []
    transport.onEvent = { events.append($0) }
    _ = try await transport.start(LiveSessionRequest(turnId: "t", locale: "en-US"))
    channel.deliver?(.audio(pcm: Data([5, 0])))
    channel.deliver?(.speechStarted)
    channel.deliver?(.heard(text: "hi"))
    channel.deliver?(.ended(reason: "nonsense"))
    #expect(events == [.outputAudio(Data([5, 0])), .inputSpeechStarted, .heard("hi"), .ended(.unreachable)])
    transport.stop()
    #expect(channel.sent.isEmpty, "A session the computer ended is not closed again")
  }
}

@MainActor @Suite struct LiveTurnTests {
  func parts() -> (FakeChannel, RelayLiveTransport, FakeMicrophone, FakePlayback, LiveTurn) {
    let channel = FakeChannel()
    let transport = RelayLiveTransport(channel: channel)
    let mic = FakeMicrophone()
    let playback = FakePlayback()
    return (channel, transport, mic, playback, LiveTurn(transport: transport, microphone: mic, playback: playback))
  }

  @Test func quietMinutePreservesOnsetHangoverAndDropsPreGapSamples() async throws {
    let (channel, _, mic, _, turn) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "quiet", locale: "en-US"))
    let quiet = Array(repeating: Int16(0), count: 480)
    let voice = Array(repeating: Int16(500), count: 480)
    for _ in 0..<3000 { mic.feed?(quiet) }
    #expect(channel.sent.count == 75)
    mic.feed?(voice)
    #expect(channel.sent.count == 91)
    #expect(channel.sent.last == .audio(seq: 90, pcm: PCMFramer.data(voice)))
    for _ in 0..<100 { mic.feed?(quiet) }
    #expect(channel.sent.count == 166)
    turn.pauseForLink()
    try turn.resumeAfterLink()
    mic.feed?(voice)
    #expect(channel.sent.count == 167)
    #expect(channel.sent.last == .audio(seq: 166, pcm: PCMFramer.data(voice)))
    turn.stop()
  }

  @Test func microphoneFramesReachTheComputerAndTheAnswerPlays() async throws {
    let (channel, _, mic, playback, turn) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "t", locale: "en-US"))
    mic.feed?(Array(repeating: 0, count: 1000))
    let audio = channel.sent.filter { if case .audio = $0 { true } else { false } }
    #expect(audio.count == 2, "1000 samples are two whole 20 ms frames")
    channel.deliver?(.audio(pcm: Data([1, 0, 2, 0])))
    #expect(playback.played == [Data([1, 0, 2, 0])])
  }

  @Test func speakingOverTheAnswerDropsItAndInterruptsTheService() async throws {
    let (channel, _, mic, playback, turn) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "t", locale: "en-US"))
    channel.deliver?(.audio(pcm: Data([1, 0])))
    #expect(playback.isPlaying)
    let loud = frame(dbfs: -20)
    for _ in 0..<10 { mic.feed?(Array(loud.prefix(480))) }
    #expect(playback.flushes == 1)
    #expect(channel.sent.contains(.interrupt))
  }

  @Test func theServiceHearingSpeechAlsoDropsTheAnswer() async throws {
    let (channel, _, _, playback, turn) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "t", locale: "en-US"))
    channel.deliver?(.audio(pcm: Data([1, 0])))
    channel.deliver?(.speechStarted)
    #expect(playback.flushes == 1)
    #expect(channel.sent.contains(.interrupt))
  }

  @Test func theComputerEndingTheSessionEndsTheTurnWithItsReason() async throws {
    let (channel, _, mic, playback, turn) = parts()
    var ended: [LiveUnavailable?] = []
    turn.onEnd = { ended.append($0) }
    _ = try await turn.start(LiveSessionRequest(turnId: "t", locale: "en-US"))
    channel.deliver?(.heard(text: "what needs me"))
    channel.deliver?(.ended(reason: "sessionLimit"))
    #expect(ended == [.sessionLimit])
    #expect(turn.heard == ["what needs me"])
    #expect(mic.stops == 1 && playback.stops == 1)
    #expect(!turn.isRunning)
    turn.stop()
    #expect(ended.count == 1)
    #expect(!channel.sent.contains(.close))
  }

  @Test func stoppingClosesTheSession() async throws {
    let (channel, _, mic, _, turn) = parts()
    _ = try await turn.start(LiveSessionRequest(turnId: "t", locale: "en-US"))
    turn.stop()
    #expect(channel.sent.last == .close)
    mic.feed?(Array(repeating: 0, count: 960))
    #expect(channel.sent.last == .close, "Audio after the end is not sent")
  }

  @Test func noMicrophoneClosesTheSessionAndFallsBack() async {
    let (channel, _, mic, _, turn) = parts()
    mic.fails = true
    await #expect(throws: LiveUnavailable.unsupported) { try await turn.start(LiveSessionRequest(turnId: "t", locale: "en-US")) }
    #expect(channel.sent == [.close])
    #expect(!turn.isRunning)
  }

  @Test func aRefusedSessionNeverOpensTheMicrophone() async {
    let (channel, _, mic, _, turn) = parts()
    channel.failure = LiveUnavailable.notSetUp
    await #expect(throws: LiveUnavailable.notSetUp) { try await turn.start(LiveSessionRequest(turnId: "t", locale: "en-US")) }
    #expect(mic.feed == nil)
  }
}
