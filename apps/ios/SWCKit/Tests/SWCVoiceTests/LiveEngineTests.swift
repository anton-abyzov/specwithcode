import Foundation
import Testing
@testable import SWCVoice

@MainActor final class FakeOutput: LiveAudioOutput {
  var isPlaying = true
  var flushes = 0
  func flush() { flushes += 1; isPlaying = false }
}

@MainActor final class FakeTransport: LiveVoiceTransport {
  var onEvent: ((LiveEvent) -> Void)?
  var interrupts = 0
  func start(_ request: LiveSessionRequest) async throws -> LiveSessionInfo { LiveSessionInfo(sessionId: "s", secondsLeft: 1200) }
  func send(_ audio: Data) {}
  func interruptOutput() { interrupts += 1 }
  func stop() {}
}

/// A steady tone at `dbfs`, 20 ms at 24 kHz.
func frame(dbfs: Float) -> [Int16] {
  let amplitude = Double(Int16.max) * pow(10, Double(dbfs) / 20) * 2.0.squareRoot()
  return (0..<480).map { Int16(clamping: Int((amplitude * sin(Double($0) * 0.2)).rounded())) }
}

@Suite struct BargeInDetectorTests {
  @Test func levelsAreInDecibels() {
    #expect(BargeInDetector.level([]) == -160)
    #expect(BargeInDetector.level([Int16](repeating: 0, count: 10)) == -160)
    #expect(abs(BargeInDetector.level(frame(dbfs: -20)) - -20) < 1)
  }

  @Test func echoUnderTheThresholdNeverFires() {
    var detector = BargeInDetector()
    for _ in 0..<200 { #expect(detector.feed(frame(dbfs: -50), duration: .milliseconds(20)) == false) }
  }

  @Test func speechFiresOnceAfterTheOnset() {
    var detector = BargeInDetector(onset: .milliseconds(120))
    let fired = (0..<20).map { _ in detector.feed(frame(dbfs: -20), duration: .milliseconds(20)) }
    #expect(fired.firstIndex(of: true) == 5)
    #expect(fired.filter { $0 }.count == 1)
  }

  @Test func aClickDoesNotFire() {
    var detector = BargeInDetector(onset: .milliseconds(120))
    #expect(detector.feed(frame(dbfs: -10), duration: .milliseconds(20)) == false)
    #expect(detector.feed(frame(dbfs: -60), duration: .milliseconds(20)) == false)
    #expect(detector.feed(frame(dbfs: -10), duration: .milliseconds(20)) == false)
  }
}

@MainActor @Suite struct BargeInFlushTests {
  @Test func speakingOverTheAnswerStopsItWithin300ms() {
    let output = FakeOutput()
    let transport = FakeTransport()
    var clock = ContinuousClock.now
    let flush = BargeInFlush(output: output, transport: transport, now: { clock })
    for _ in 0..<10 {
      flush.microphone(frame(dbfs: -55), duration: .milliseconds(20))
      clock = clock.advanced(by: .milliseconds(20))
    }
    for _ in 0..<20 where output.isPlaying {
      flush.microphone(frame(dbfs: -18), duration: .milliseconds(20))
      clock = clock.advanced(by: .milliseconds(20))
    }
    #expect(output.flushes == 1)
    #expect(transport.interrupts == 1)
    let onset = try! #require(flush.lastOnset)
    let stopped = try! #require(flush.lastFlush)
    #expect(onset.duration(to: stopped) <= .milliseconds(300))
  }

  @Test func nothingIsFlushedWhenNothingPlays() {
    let output = FakeOutput()
    output.isPlaying = false
    let transport = FakeTransport()
    let flush = BargeInFlush(output: output, transport: transport)
    for _ in 0..<20 { flush.microphone(frame(dbfs: -18), duration: .milliseconds(20)) }
    #expect(output.flushes == 0)
    #expect(transport.interrupts == 0)
  }

  @Test func theServiceHearingSpeechAlsoStopsTheAnswer() {
    let output = FakeOutput()
    let transport = FakeTransport()
    BargeInFlush(output: output, transport: transport).serviceHeardSpeech()
    #expect(output.flushes == 1)
    #expect(transport.interrupts == 1)
  }
}

@Suite struct VoiceEngineResolverTests {
  @Test func builtInIsBuiltIn() {
    #expect(VoiceEngineResolver.resolve(chosen: .builtIn, liveProblem: .spendLimit) == ResolvedVoiceEngine(engine: .builtIn, notice: nil))
  }

  @Test func gptLiveRunsWhenItCan() {
    #expect(VoiceEngineResolver.resolve(chosen: .gptLive, liveProblem: nil).engine == .gptLive)
  }

  @Test(arguments: [LiveUnavailable.notSetUp, .unreachable, .spendLimit, .sessionLimit, .unsupported])
  func everyLiveProblemFallsBackWithASpokenNotice(problem: LiveUnavailable) {
    let resolved = VoiceEngineResolver.resolve(chosen: .gptLive, liveProblem: problem)
    #expect(resolved.engine == .builtIn)
    #expect(resolved.notice?.hasSuffix("Using built-in voice.") == true)
  }

  @MainActor @Test func theStubTransportIsUnavailable() async {
    await #expect(throws: LiveUnavailable.unsupported) {
      _ = try await UnavailableLiveTransport().start(LiveSessionRequest(turnId: "t", locale: "en-US"))
    }
  }
}
