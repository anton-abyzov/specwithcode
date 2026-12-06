import Foundation

/// Hears one phrase and returns its words; empty when nothing was said.
@MainActor
public protocol VoiceListening: AnyObject {
  func listen(locale: Locale, hints: [String]) async throws -> String
  /// Stops listening; a pending `listen` returns nothing, so nothing is sent.
  func cancel()
}

public enum VoiceListenError: Error, Equatable, LocalizedError {
  case notAllowed
  case unavailable

  public var errorDescription: String? {
    switch self {
    case .notAllowed: "Allow the microphone and speech recognition for SpecWithCode in Settings."
    case .unavailable: "Speech recognition is not available right now."
    }
  }
}

#if os(iOS)
import AVFoundation
import Speech

/// Apple's recognizer, on the phone when the language allows. A phrase ends
/// after `silence` without new words, or at `limit`. Before the first word
/// it waits `firstWords`, so a slow start is not taken for silence.
@MainActor
public final class AppleVoiceListener: VoiceListening {
  public var silence: Duration = .milliseconds(1500)
  public var firstWords: Duration = .seconds(6)
  public var limit: Duration = .seconds(30)
  private let audio = AVAudioEngine()
  private var finish: CheckedContinuation<String, Never>?
  private var heard = ""
  private var task: SFSpeechRecognitionTask?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var quiet: Task<Void, Never>?

  public init() {}

  public func listen(locale: Locale, hints: [String]) async throws -> String {
    guard await Self.allowed() else { throw VoiceListenError.notAllowed }
    guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.isAvailable else { throw VoiceListenError.unavailable }
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.addsPunctuation = true
    request.contextualStrings = Array(hints.prefix(80))
    if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
    self.request = request
    heard = ""
    let input = audio.inputNode
    Self.installTap(on: input, format: input.outputFormat(forBus: 0), feeding: request)
    audio.prepare()
    try audio.start()
    task = Self.recognize(recognizer, request: request) { [weak self] text, ended in
      guard let self else { return }
      if let text { self.heard = text; self.restartQuiet() }
      if ended { self.done() }
    }
    restartQuiet()
    let limitTask = Task { [weak self, limit] in
      try? await Task.sleep(for: limit)
      if !Task.isCancelled { self?.done() }
    }
    defer { limitTask.cancel() }
    return await withCheckedContinuation { finish = $0 }
  }

  public func cancel() {
    heard = ""
    done()
  }

  private func restartQuiet() {
    quiet?.cancel()
    let wait = heard.isEmpty ? firstWords : silence
    quiet = Task { [weak self] in
      try? await Task.sleep(for: wait)
      if !Task.isCancelled { self?.done() }
    }
  }

  private func done() {
    quiet?.cancel()
    quiet = nil
    if audio.isRunning { audio.stop() }
    audio.inputNode.removeTap(onBus: 0)
    request?.endAudio()
    request = nil
    task?.finish()
    task = nil
    let words = heard.trimmingCharacters(in: .whitespacesAndNewlines)
    finish?.resume(returning: words)
    finish = nil
  }

  private nonisolated static func installTap(on input: AVAudioInputNode, format: AVAudioFormat, feeding request: SFSpeechAudioBufferRecognitionRequest) {
    nonisolated(unsafe) let request = request
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }
  }

  private nonisolated static func recognize(
    _ recognizer: SFSpeechRecognizer,
    request: SFSpeechAudioBufferRecognitionRequest,
    onResult: @escaping @MainActor (String?, Bool) -> Void
  ) -> SFSpeechRecognitionTask {
    recognizer.recognitionTask(with: request) { result, error in
      let text = result?.bestTranscription.formattedString
      let ended = (result?.isFinal ?? false) || error != nil
      Task { @MainActor in onResult(text, ended) }
    }
  }

  private nonisolated static func allowed() async -> Bool {
    let speech: Bool
    switch SFSpeechRecognizer.authorizationStatus() {
    case .authorized: speech = true
    case .notDetermined:
      speech = await withCheckedContinuation { done in SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0 == .authorized) } }
    default: speech = false
    }
    guard speech else { return false }
    return await AVAudioApplication.requestRecordPermission()
  }
}
#endif
