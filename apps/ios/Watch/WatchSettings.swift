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
  var rate: SpeechRate { didSet { defaults.set(rate.rawValue, forKey: "speechRate") } }

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
    coordinatorId = defaults.string(forKey: "coordinatorId")
    speaksReplies = defaults.object(forKey: "speaksReplies") as? Bool ?? true
    handsFree = defaults.object(forKey: "handsFree") as? Bool ?? true
    rate = defaults.string(forKey: "speechRate").flatMap(SpeechRate.init) ?? .normal
  }
}
