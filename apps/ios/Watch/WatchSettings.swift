import Foundation
import Observation

/// Choices kept on the watch.
@MainActor @Observable
final class WatchSettings {
  @ObservationIgnored private let defaults: UserDefaults

  /// Who "Talk to" reaches; nil follows the iPhone's first coordinator.
  var coordinatorId: String? { didSet { defaults.set(coordinatorId, forKey: "coordinatorId") } }
  var speaksReplies: Bool { didSet { defaults.set(speaksReplies, forKey: "speaksReplies") } }
  /// Listen again after a spoken reply, without a tap.
  var handsFree: Bool { didSet { defaults.set(handsFree, forKey: "handsFree") } }
  /// What was heard is sent after a short pause; off waits for a tap.
  var sendsAfterPause: Bool { didSet { defaults.set(sendsAfterPause, forKey: "sendsAfterPause") } }
  /// Ask the assistant for answers short enough to listen to.
  var shortAnswers: Bool { didSet { defaults.set(shortAnswers, forKey: "shortAnswers") } }
  /// Record on the watch and let the iPhone recognize the words; off uses the watch's own dictation.
  var listensThroughPhone: Bool { didSet { defaults.set(listensThroughPhone, forKey: "listensThroughPhone") } }
  /// The language spoken: a locale such as "ru-RU", or nil for the iPhone's own.
  var language: String? { didSet { defaults.set(language, forKey: "listenLanguage") } }
  var rate: SpeechRate { didSet { defaults.set(rate.rawValue, forKey: "speechRate") } }

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
    coordinatorId = defaults.string(forKey: "coordinatorId")
    speaksReplies = defaults.object(forKey: "speaksReplies") as? Bool ?? true
    handsFree = defaults.object(forKey: "handsFree") as? Bool ?? true
    sendsAfterPause = defaults.object(forKey: "sendsAfterPause") as? Bool ?? false
    shortAnswers = defaults.object(forKey: "shortAnswers") as? Bool ?? true
    listensThroughPhone = defaults.object(forKey: "listensThroughPhone") as? Bool ?? true
    language = defaults.string(forKey: "listenLanguage")
    rate = defaults.string(forKey: "speechRate").flatMap(SpeechRate.init) ?? .normal
  }
}
