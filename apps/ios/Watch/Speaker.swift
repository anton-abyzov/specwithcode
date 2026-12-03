import AVFoundation
import Foundation
import NaturalLanguage

/// Reads a reply aloud.
@MainActor
protocol Speaking: AnyObject {
  var onFinish: (() -> Void)? { get set }
  func speak(_ text: String, rate: SpeechRate)
  func stop()
}

enum SpeechRate: String, CaseIterable, Identifiable {
  case slower, normal, faster
  var id: String { rawValue }

  var label: String {
    switch self {
    case .slower: "Slower"
    case .normal: "Normal"
    case .faster: "Faster"
    }
  }

  var value: Float {
    switch self {
    case .slower: AVSpeechUtteranceDefaultSpeechRate * 0.85
    case .normal: AVSpeechUtteranceDefaultSpeechRate
    case .faster: AVSpeechUtteranceDefaultSpeechRate * 1.15
    }
  }
}

/// The system voice, in the watch's language.
final class SystemSpeaker: NSObject, Speaking, AVSpeechSynthesizerDelegate {
  var onFinish: (() -> Void)?
  private let synthesizer = AVSpeechSynthesizer()

  override init() {
    super.init()
    synthesizer.delegate = self
  }

  func speak(_ text: String, rate: SpeechRate) {
    synthesizer.stopSpeaking(at: .immediate)
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .voicePrompt, options: [.duckOthers])
    try? AVAudioSession.sharedInstance().setActive(true)
    let utterance = AVSpeechUtterance(string: text)
    utterance.rate = rate.value
    // A Russian reply in a Russian voice, whatever the watch's own language.
    if let language = NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue, let voice = AVSpeechSynthesisVoice(language: language) {
      utterance.voice = voice
    }
    synthesizer.speak(utterance)
  }

  func stop() {
    synthesizer.stopSpeaking(at: .immediate)
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    Task { @MainActor in self.finished() }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    Task { @MainActor in self.finished() }
  }

  private func finished() {
    guard !synthesizer.isSpeaking else { return }
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    onFinish?()
  }
}

/// Sample data's speaker: says nothing and, when `holds`, never finishes, so
/// the Talking screen can be captured.
final class SilentSpeaker: Speaking {
  var onFinish: (() -> Void)?
  let holds: Bool
  private var pending: Task<Void, Never>?

  init(holds: Bool) { self.holds = holds }

  func speak(_ text: String, rate: SpeechRate) {
    pending?.cancel()
    guard !holds else { return }
    pending = Task { [weak self] in
      try? await Task.sleep(for: .seconds(2))
      guard !Task.isCancelled else { return }
      self?.onFinish?()
    }
  }

  func stop() {
    pending?.cancel()
    pending = nil
  }
}
