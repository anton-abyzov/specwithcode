// Compiled only into the build that carries the watch app (project-watch.yml).
#if SWC_WATCH
import Foundation
import Speech
import UIKit
import SWCSync
import SWCWatchCore

/// Turns a recording from the watch into words with Apple's speech
/// recognition on this iPhone, on the device only. The
/// recognizer is told the product's words and the person's project names.
enum WatchTranscriber {
  static let allowMessage = "Allow Speech Recognition for SpecWithCode on your iPhone, then try again."

  static func transcribe(_ audio: Data, language: String?, hints: [String]) async -> WatchReply {
    var status = SFSpeechRecognizer.authorizationStatus()
    if status == .notDetermined {
      // A Watch request can wake a locked phone. A permission sheet there
      // cannot be answered; let the Watch offer system dictation immediately.
      guard await MainActor.run(body: { UIApplication.shared.applicationState == .active }) else {
        return .refused(allowMessage)
      }
      status = await requestAuthorization()
    }
    guard status == .authorized else { return .refused(allowMessage) }
    let file = FileManager.default.temporaryDirectory.appending(path: "watch-\(UUID().uuidString).m4a")
    do { try audio.write(to: file) } catch { return .refused("Your iPhone could not read the recording.") }
    defer { try? FileManager.default.removeItem(at: file) }
    return await recognize(file, language: language, hints: hints)
  }

  /// Not isolated: Speech calls the handler on its own queue, and a handler
  /// that inherited the main actor stops the app there (1742).
  private nonisolated static func requestAuthorization() async -> SFSpeechRecognizerAuthorizationStatus {
    await withCheckedContinuation { continuation in
      SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
    }
  }

  /// Off the main actor: the recognizer and its task live and die in here.
  private nonisolated static func recognize(_ file: URL, language: String?, hints: [String]) async -> WatchReply {
    let locale = language.map(Locale.init(identifier:)) ?? Locale.current
    guard let recognizer = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(), recognizer.isAvailable else {
      // The watch dictates by itself instead.
      return .refused(WatchBridge.noListeningMessage)
    }
    // The recording never leaves the iPhone. A language this iPhone cannot
    // recognize by itself is dictated on the watch instead.
    guard recognizer.supportsOnDeviceRecognition else { return .refused(WatchBridge.noListeningMessage) }
    let request = SFSpeechURLRecognitionRequest(url: file)
    request.shouldReportPartialResults = false
    request.addsPunctuation = true
    request.contextualStrings = hints
    request.requiresOnDeviceRecognition = true
    let once = Once()
    return await withCheckedContinuation { (continuation: CheckedContinuation<WatchReply, Never>) in
      let running = Running(recognizer.recognitionTask(with: request) { result, error in
        if let result, result.isFinal {
          let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
          if once.take() { continuation.resume(returning: text.isEmpty ? .refused("No words were heard. Try again.") : WatchReply(ok: true, heard: text)) }
        } else if let error {
          // This iPhone's own recognizer is missing or not ready (1101, 1107):
          // the watch dictates by itself instead of asking again in vain.
          let failure = error as NSError
          let unavailable = failure.domain == "kAFAssistantErrorDomain" && [1101, 1107].contains(failure.code)
          if once.take() { continuation.resume(returning: .refused(unavailable ? WatchBridge.noListeningMessage : "No words were heard. Try again.")) }
        }
      })
      Task.detached {
        try? await Task.sleep(for: .seconds(20))
        if once.take() {
          running.task.cancel()
          continuation.resume(returning: .refused("Your iPhone took too long to recognize that. Try again."))
        }
      }
    }
  }
}

/// Carries the recognition task to the timeout that may cancel it.
private nonisolated final class Running: @unchecked Sendable {
  let task: SFSpeechRecognitionTask
  init(_ task: SFSpeechRecognitionTask) { self.task = task }
}

/// Lets exactly one of several callbacks answer.
private nonisolated final class Once: @unchecked Sendable {
  private let lock = NSLock()
  private var taken = false
  func take() -> Bool {
    lock.lock(); defer { lock.unlock() }
    if taken { return false }
    taken = true
    return true
  }
}
#endif
