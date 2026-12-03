import Foundation

/// Fixes what dictation commonly gets wrong before the person sees it: the
/// product's own words and the names of their projects. The same terms as the
/// desktop's product vocabulary (`apps/desktop/src/voice/productVocabulary.ts`).
public enum HeardText {
  /// Spoken forms and how they are written. Only forms that are not ordinary
  /// English by themselves, so nothing a person meant is rewritten.
  static let vocabulary: [(heard: String, written: String)] = [
    ("spec with code", "SpecWithCode"), ("specwithcode", "SpecWithCode"),
    ("spec weave", "SpecWeave"), ("spec wave", "SpecWeave"), ("specweave", "SpecWeave"),
    ("work trees", "worktrees"), ("work tree", "worktree"),
    ("v skill", "vskill"), ("ultra code", "Ultracode"),
    ("claude code", "Claude Code"), ("codex", "Codex"), ("github", "GitHub"), ("git hub", "GitHub"),
    ("mcp", "MCP"), ("percy", "Percy"),
  ]

  /// `names` are the person's own coordinators and projects, spelled as the app spells them.
  public static func corrected(_ text: String, names: [String] = []) -> String {
    var out = text.trimmingCharacters(in: .whitespacesAndNewlines)
    // Longer phrases first, so "work trees" is not caught by "work tree".
    let own = names.map { $0.trimmingCharacters(in: .whitespaces) }.filter { $0.count >= 3 }.map { (heard: $0.lowercased(), written: $0) }
    for term in (own + vocabulary).sorted(by: { $0.heard.count > $1.heard.count }) {
      out = replacingWholeWords(term.heard, with: term.written, in: out)
    }
    return out
  }

  private static func replacingWholeWords(_ heard: String, with written: String, in text: String) -> String {
    let words = heard.split(separator: " ").map { NSRegularExpression.escapedPattern(for: String($0)) }
    // Spaces only between the words, and no hyphen, dot, slash or underscore
    // beside them: "work-tree" or "git-hub.key" is something the person spelled.
    let pattern = "(?<![\\p{L}\\p{N}._/-])" + words.joined(separator: "\\s+") + "(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}])"
    guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return text }
    let range = NSRange(text.startIndex..., in: text)
    return regex.stringByReplacingMatches(in: text, range: range, withTemplate: NSRegularExpression.escapedTemplate(for: written))
  }
}

/// A reply as it is read aloud: the opening sentences, without what does not
/// work by ear.
public enum SpokenText {
  public static let limit = 320
  public static let more = "The rest is on your iPhone."

  /// Whole sentences up to `limit` characters. Code blocks and link addresses
  /// are left out; when something was cut, the last sentence says where it is.
  public static func forListening(_ reply: String, limit: Int = limit) -> String {
    var cut = false
    var lines: [String] = []
    for raw in reply.split(whereSeparator: \.isNewline) {
      var line = raw.trimmingCharacters(in: .whitespaces)
      if line == "(code block)" { cut = true; continue }
      if line.hasPrefix("• ") { line = String(line.dropFirst(2)) }
      line = line.replacing(/https?:\/\/\S+/, with: "a link")
      guard !line.isEmpty else { continue }
      if let last = line.last, !".!?:;…".contains(last) { line += "." }
      lines.append(line)
    }
    let whole = lines.joined(separator: " ")
    guard whole.count > limit else { return cut && !whole.isEmpty ? "\(whole) \(more)" : whole }
    var spoken = ""
    for sentence in sentences(whole) {
      if spoken.count + sentence.count + 1 > limit { break }
      spoken += spoken.isEmpty ? sentence : " " + sentence
    }
    // One sentence longer than the limit is cut at a word.
    if spoken.isEmpty {
      let head = whole.prefix(limit)
      spoken = String(head[..<(head.lastIndex(of: " ") ?? head.endIndex)]) + "…"
    }
    return "\(spoken) \(more)"
  }

  static func sentences(_ text: String) -> [String] {
    var out: [String] = []
    var current = ""
    let characters = Array(text)
    for (index, character) in characters.enumerated() {
      current.append(character)
      let next = index + 1 < characters.count ? characters[index + 1] : " "
      if ".!?…".contains(character), next == " " {
        out.append(current.trimmingCharacters(in: .whitespaces))
        current = ""
      }
    }
    let rest = current.trimmingCharacters(in: .whitespaces)
    if !rest.isEmpty { out.append(rest) }
    return out
  }

  /// A note for the assistant, added to a message sent by voice, so the answer
  /// itself is short enough to listen to.
  public static let listeningNote = "(Sent by voice from Apple Watch. Answer in two or three short sentences that work read aloud.)"
}
