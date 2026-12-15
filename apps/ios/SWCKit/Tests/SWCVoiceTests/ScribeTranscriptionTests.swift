import Foundation
import Testing
import SWCWire
@testable import SWCVoice

/// "Transcribe with ElevenLabs" on a built-in turn (1886): which words go to
/// Persi, and that the audio is sent at most once.
@MainActor @Suite struct ScribeTranscriptionTests {
  func defaults() -> UserDefaults { UserDefaults(suiteName: "voice-scribe-\(UUID().uuidString)")! }

  @Test func theSwitchIsOffByDefaultAndKept() {
    let store = defaults()
    let settings = VoiceSettings(defaults: store)
    #expect(settings.transcribeWithElevenLabs == false)
    #expect(!settings.scribeReady)
    settings.transcribeWithElevenLabs = true
    #expect(VoiceSettings(defaults: store).transcribeWithElevenLabs)
    // On, but the computer has not said it can.
    #expect(!settings.scribeReady)
    settings.apply(VoiceStatus(liveKeySaved: false, liveAvailable: false, lockedPhoneVoice: false, transcribeAvailable: true))
    #expect(settings.scribeReady)
    // An older computer leaves the flag out: no Scribe.
    settings.apply(VoiceStatus(liveKeySaved: false, liveAvailable: false, lockedPhoneVoice: false))
    #expect(!settings.scribeReady)
  }

  @Test func scribeWinsOnlyWithWordsInTime() {
    #expect(ScribeChoice.words(apple: "ship the bill", scribe: "Ship the build.") == "Ship the build.")
    #expect(ScribeChoice.words(apple: "ship the bill", scribe: nil) == "ship the bill")
    #expect(ScribeChoice.words(apple: "ship the bill", scribe: "  \n") == "ship the bill")
  }

  @Test func onlyHeardWordsOfASendableLengthAreSent() {
    let second = 32_000
    #expect(ScribeChoice.sends(enabled: true, available: true, appleText: "hi", audioBytes: second))
    #expect(!ScribeChoice.sends(enabled: false, available: true, appleText: "hi", audioBytes: second))
    #expect(!ScribeChoice.sends(enabled: true, available: false, appleText: "hi", audioBytes: second))
    #expect(!ScribeChoice.sends(enabled: true, available: true, appleText: " ", audioBytes: second))
    #expect(!ScribeChoice.sends(enabled: true, available: true, appleText: "hi", audioBytes: 100))
    #expect(!ScribeChoice.sends(enabled: true, available: true, appleText: "hi", audioBytes: VoiceTranscribeRequest.maxBytes + 2))
  }

  @Test func theDeadlineKeepsAppleWordsAndCancelsTheSend() async {
    let late = await ScribeChoice.race(send: {
      try await Task.sleep(for: .seconds(600))
      return "too late"
    }, deadline: {})
    #expect(late == nil)
    #expect(await ScribeChoice.race(send: { "in time" }, deadline: { try? await Task.sleep(for: .seconds(600)) }) == "in time")
    #expect(await ScribeChoice.race(send: { throw CancellationError() }, deadline: { try? await Task.sleep(for: .seconds(600)) }) == nil)
  }

  @Test func theRecorderKeeps16kHzPcmOnlyWhileCapturing() {
    let recorder = UtteranceRecorder()
    let input = [Float](repeating: 0.5, count: 48_000)
    recorder.begin(capturing: false)
    input.withUnsafeBufferPointer { recorder.append($0, sampleRate: 48_000) }
    #expect(recorder.take().isEmpty)
    recorder.begin(capturing: true)
    input.withUnsafeBufferPointer { recorder.append($0, sampleRate: 48_000) }
    let pcm = recorder.take()
    // One second at 48 kHz is one second at 16 kHz, two bytes a sample.
    #expect(pcm.count == 32_000)
    let first = pcm.withUnsafeBytes { Int16(littleEndian: $0.loadUnaligned(as: Int16.self)) }
    #expect(first == Int16(0.5 * Float(Int16.max)))
    #expect(recorder.take().isEmpty)
  }

  @Test func listenerSendsOnceAndUsesScribeWords() async throws {
    let apple = FakeListener()
    apple.phrases = ["ship the bill"]
    let recorder = UtteranceRecorder()
    var sent: [VoiceTranscribeRequest] = []
    let listener = ScribeVoiceListener(inner: FeedingListener(apple, recorder: recorder), recorder: recorder, capture: { true }, ready: { true }, deadline: {
      try? await Task.sleep(for: .seconds(600))
    }) { request in
      sent.append(request)
      return "Ship the build."
    }
    let words = try await listener.listen(locale: Locale(identifier: "en_US"), hints: [])
    #expect(words == "Ship the build.")
    #expect(sent.count == 1)
    #expect(sent.first?.pcm.count == 32_000)
    #expect(sent.first?.language == "en_US")
  }

  @Test func listenerKeepsAppleWordsWhenNotReadyOrSilent() async throws {
    let apple = FakeListener()
    apple.phrases = ["ship the bill", ""]
    let recorder = UtteranceRecorder()
    var sends = 0
    let notReady = ScribeVoiceListener(inner: FeedingListener(apple, recorder: recorder), recorder: recorder, capture: { true }, ready: { false }) { _ in
      sends += 1
      return "x"
    }
    #expect(try await notReady.listen(locale: Locale(identifier: "en_US"), hints: []) == "ship the bill")
    let ready = ScribeVoiceListener(inner: FeedingListener(apple, recorder: recorder), recorder: recorder, capture: { true }, ready: { true }) { _ in
      sends += 1
      return "x"
    }
    #expect(try await ready.listen(locale: Locale(identifier: "en_US"), hints: []) == "")
    #expect(sends == 0)
  }
}

/// Apple's listener as the tap feeds it: one second of audio, then the words.
@MainActor final class FeedingListener: VoiceListening {
  let inner: FakeListener
  let recorder: UtteranceRecorder
  init(_ inner: FakeListener, recorder: UtteranceRecorder) {
    self.inner = inner
    self.recorder = recorder
  }
  func listen(locale: Locale, hints: [String]) async throws -> String {
    [Float](repeating: 0.1, count: 16_000).withUnsafeBufferPointer { recorder.append($0, sampleRate: 16_000) }
    return try await inner.listen(locale: locale, hints: hints)
  }
  func cancel() { inner.cancel() }
}
