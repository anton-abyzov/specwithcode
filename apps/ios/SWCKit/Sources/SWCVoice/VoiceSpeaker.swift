import AVFoundation
import Foundation
import NaturalLanguage

/// Reads a reply aloud.
@MainActor
public protocol VoiceSpeaking: AnyObject {
  /// The reply was read to its end.
  var onFinish: (() -> Void)? { get set }
  /// Reading was cut short.
  var onStop: (() -> Void)? { get set }
  func speak(_ text: String)
  func stop()
}

/// The system voice, in the reply's language. The audio session belongs to
/// the voice controller; the speaker only plays.
@MainActor
public final class SystemVoiceSpeaker: NSObject, VoiceSpeaking, AVSpeechSynthesizerDelegate {
  public var onFinish: (() -> Void)?
  public var onStop: (() -> Void)?
  public var rate: Float = AVSpeechUtteranceDefaultSpeechRate
  private let synthesizer = AVSpeechSynthesizer()
  private var activeUtterance: AVSpeechUtterance?

  public override init() {
    super.init()
    synthesizer.delegate = self
  }

  public func speak(_ text: String) {
    synthesizer.stopSpeaking(at: .immediate)
    let utterance = AVSpeechUtterance(string: text)
    utterance.rate = rate
    if let language = Self.language(of: text), let voice = AVSpeechSynthesisVoice(language: language) {
      utterance.voice = voice
    }
    activeUtterance = utterance
    synthesizer.speak(utterance)
  }

  public func stop() {
    synthesizer.stopSpeaking(at: .immediate)
  }

  /// The reply's language among the person's own languages, English and Russian.
  public nonisolated static func language(of text: String) -> String? {
    let recognizer = NLLanguageRecognizer()
    let own = Locale.preferredLanguages.compactMap { Locale(identifier: $0).language.languageCode?.identifier }.map(NLLanguage.init(rawValue:))
    recognizer.languageConstraints = Array(Set(own + [.english, .russian]))
    recognizer.processString(text)
    return recognizer.dominantLanguage?.rawValue
  }

  public nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    let id = ObjectIdentifier(utterance)
    Task { @MainActor in self.finished(id, toTheEnd: true) }
  }

  public nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    let id = ObjectIdentifier(utterance)
    Task { @MainActor in self.finished(id, toTheEnd: false) }
  }

  private func finished(_ id: ObjectIdentifier, toTheEnd: Bool) {
    // The delegate can fire before isSpeaking changes to false.
    guard let current = activeUtterance, ObjectIdentifier(current) == id else { return }
    activeUtterance = nil
    if toTheEnd { onFinish?() } else { onStop?() }
  }
}
