import ActivityKit
import Foundation

/// The Live Activity of a voice turn with Persi (1690). Shared by the app,
/// which starts and updates it, and the widget extension, which draws it.
nonisolated struct VoiceTurnAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// `SessionPhase.label`: "Listening", "Thinking", "Talking", "Needs you".
    var phase: String
    var listening: Bool
  }

  var title: String
}
