import Foundation

/// The Watch's daily questions (1702 AC-07): one tap asks the chosen
/// coordinator, and the answer comes back short whether or not the watch
/// reads it aloud. Detail is one more question away.
public enum WatchQuickQuestions {
  public struct Question: Hashable, Sendable, Identifiable {
    public var label: String
    public var words: String
    public var symbol: String
    public var id: String { words }
  }

  public static let all: [Question] = [
    Question(label: "What needs me?", words: "What needs me right now?", symbol: "bell"),
    Question(label: "What's running?", words: "What is running right now?", symbol: "play.circle"),
    Question(label: "What finished today?", words: "What finished today?", symbol: "checkmark.circle"),
  ]

  /// Whether a message asks for an answer short enough to listen to or
  /// glance at. Follows the Short answers setting, not reading aloud: a muted
  /// watch shows the answer instead, and it stays as short. A message that
  /// asks for more ("tell me more") gets the whole answer (1702 AC-07).
  public static func asksShortAnswer(shortAnswers: Bool, speaksReplies: Bool, words: String = "") -> Bool {
    shortAnswers && !SpokenText.asksForDetail(words)
  }
}
