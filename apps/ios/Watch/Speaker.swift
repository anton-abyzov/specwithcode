import AVFoundation
import Foundation
import NaturalLanguage

/// Reads a reply aloud.
@MainActor
protocol Speaking: AnyObject {
  /// The reply was read to its end.
  var onFinish: (() -> Void)? { get set }
  /// Reading was cut short. Never a reason to listen again by itself.
  var onStop: (() -> Void)? { get set }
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
  var onStop: (() -> Void)?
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
    if let language = Self.language(of: text), let voice = AVSpeechSynthesisVoice(language: language) {
      utterance.voice = voice
    }
    synthesizer.speak(utterance)
  }

  func stop() {
    synthesizer.stopSpeaking(at: .immediate)
  }

  /// The reply's language among the watch's own languages, English and
  /// Russian. Unconstrained, one short Russian word reads as Bulgarian.
  static func language(of text: String) -> String? {
    let recognizer = NLLanguageRecognizer()
    let own = Locale.preferredLanguages.compactMap { Locale(identifier: $0).language.languageCode?.identifier }.map(NLLanguage.init(rawValue:))
    recognizer.languageConstraints = Array(Set(own + [.english, .russian]))
    recognizer.processString(text)
    return recognizer.dominantLanguage?.rawValue
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    Task { @MainActor in self.finished() }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    Task { @MainActor in self.finished(toTheEnd: false) }
  }

  private func finished(toTheEnd: Bool = true) {
    guard !synthesizer.isSpeaking else { return }
    // A recording that began meanwhile owns the audio now: leave it open.
    if AVAudioSession.sharedInstance().category != .record {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
    if toTheEnd { onFinish?() } else { onStop?() }
  }
}

/// Sample data's speaker: says nothing and, when `holds`, never finishes, so
/// the Talking screen can be captured.
final class SilentSpeaker: Speaking {
  var onFinish: (() -> Void)?
  var onStop: (() -> Void)?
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
