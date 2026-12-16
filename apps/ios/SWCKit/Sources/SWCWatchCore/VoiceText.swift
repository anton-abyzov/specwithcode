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
    ("mcp", "MCP"), ("percy", "Persi"),
    // The same names as Russian dictation writes them.
    ("перси", "Persi"), ("спеквив", "SpecWeave"), ("спек вив", "SpecWeave"), ("спек уив", "SpecWeave"),
    ("спеквизкод", "SpecWithCode"), ("спек виз код", "SpecWithCode"), ("спек визкод", "SpecWithCode"),
    ("клод код", "Claude Code"), ("кодекс", "Codex"), ("гитхаб", "GitHub"), ("гит хаб", "GitHub"),
  ]

  /// The product's words as a recognizer should hear them.
  public static let hints = ["SpecWithCode", "SpecWeave", "Persi", "coordinator", "increment", "worktree", "vskill", "Claude Code", "Codex", "Ultracode", "MCP", "GitHub", "pull request", "handoff", "TestFlight"]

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
  public static let moreInRussian = "Остальное на iPhone."

  /// The closing sentence in the reply's own script, so one voice reads it all.
  static func more(for text: String) -> String {
    // Link addresses, code and table rows are not words: they never decide
    // the language. Product and project names stay Latin in a Russian sentence.
    let prose = text.split(whereSeparator: \.isNewline)
      .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("|") }
      .joined(separator: "\n")
      .replacing("(code block)", with: "")
      .replacing(/https?:\/\/\S+/, with: "")
    let letters = prose.unicodeScalars.filter { CharacterSet.letters.contains($0) }
    let cyrillic = letters.filter { (0x0400...0x04FF).contains($0.value) }.count
    // Mostly Cyrillic, or opening in Cyrillic with a quarter of it: an English
    // reply that quotes a Russian label stays English.
    let opensInCyrillic = letters.first.map { (0x0400...0x04FF).contains($0.value) } ?? false
    return cyrillic * 2 > letters.count || (opensInCyrillic && cyrillic * 4 >= letters.count) ? moreInRussian : more
  }

  /// A voice message as the person said it: without the note for the agent
  /// that it carries at its end, from any surface, in English or Russian.
  public static func withoutListeningNote(_ text: String) -> String {
    // Found from the end and matched once there: a long message costs no scan.
    guard let open = text.range(of: "(Sent by voice from ", options: .backwards) ?? text.range(of: "(Сказано голосом с ", options: .backwards),
          text[open.lowerBound...].wholeMatch(of: /\((Sent by voice from [^.()]+|Сказано голосом с [^.()]+)\. [^()]*\)\s*/) != nil
    else { return text }
    var words = text[..<open.lowerBound]
    while words.last?.isWhitespace == true { words.removeLast() }
    return String(words)
  }

  /// What a spoken message carries so the answer suits the ear, in the language of the message.
  public static func listeningNote(for text: String) -> String {
    more(for: text) == moreInRussian
      ? "(Сказано голосом с Apple Watch. Сначала ответь двумя-тремя короткими фразами, которые удобно слушать; подробности давай, только когда попросят. Если просят найти тред или проект, найди его и назови лучшее совпадение или задай один уточняющий вопрос.)"
      : listeningNote
  }

  /// A line without the marks a voice would read out as symbols: headings,
  /// list bullets, quotes, emphasis, code ticks and link syntax (1886 AC-14).
  static func withoutMarks(_ raw: String) -> String {
    var line = raw
    // A rule or a code fence carries no words.
    if line.wholeMatch(of: /[-*_=`~\s]{3,}/) != nil || line.hasPrefix("```") { return "" }
    line = line.replacing(/^(#{1,6}|>+|[-*+]|\d{1,2}[.)])\s+/, with: "")
    line = line.replacing(/^\[[ xX]\]\s+/, with: "")
    line = line.replacing(/!?\[([^\]]*)\]\([^)]*\)/) { String($0.1) }
    line = line.replacing(/(\*\*|__|~~|`)/, with: "")
    // A lone * or _ around a word is emphasis; inside a word (snake_case) it stays.
    line = line.replacing(/(^|\s)[*_]([^*_\s][^*_]*)[*_](?=\s|[.,!?:;]|$)/) { String($0.1) + String($0.2) }
    return line.trimmingCharacters(in: .whitespaces)
  }

  /// Whole sentences up to `limit` characters. Code blocks and link addresses
  /// are left out; when something was cut, the last sentence says where it is.
  public static func forListening(_ reply: String, limit briefLimit: Int = limit, answering question: String? = nil) -> String {
    let limit = question.map(asksForDetail) == true ? WatchLimits.reply : briefLimit
    var cut = false
    var lines: [String] = []
    // Words this adds are in the reply's language, so one voice reads it all.
    let russian = more(for: reply) == moreInRussian
    for raw in reply.split(whereSeparator: \.isNewline) {
      var line = raw.trimmingCharacters(in: .whitespaces)
      if line == "(code block)" { cut = true; continue }
      // A table row does not work by ear.
      if line.hasPrefix("|") { cut = true; continue }
      if line.hasPrefix("• ") { line = String(line.dropFirst(2)) }
      line = withoutMarks(line)
      line = line.replacing(/https?:\/\/\S+/, with: russian ? "ссылка" : "a link")
      guard !line.isEmpty else { continue }
      if let last = line.last, !".!?:;…".contains(last) { line += "." }
      lines.append(line)
    }
    let whole = lines.joined(separator: " ")
    let more = more(for: whole)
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

  /// Words that ask for the full answer: such a message goes without the
  /// listening note, so the detail is not cut short again (1702 AC-07). The
  /// same phrases as `asksForDetail` in the server's `spokenTurnNote.ts`.
  public static let detailPhrases = [
    "tell me more", "more detail", "in detail", "full answer", "whole answer", "explain", "elaborate",
    "подробнее", "подробно", "расскажи больше", "объясни", "полный ответ",
  ]

  public static func asksForDetail(_ text: String) -> Bool {
    let lowered = text.lowercased()
    return detailPhrases.contains { lowered.contains($0) }
  }

  /// A note for the assistant, added to a message sent by voice, so the answer
  /// itself is short enough to listen to or glance at, with detail on request
  /// (1702 AC-07). Since 1886 only an older machine or a thread gets it; the
  /// server's `spokenTurnNote.ts` strips this exact text and adds a short instruction.
  public static let listeningNote = "(Sent by voice from Apple Watch. Answer first in two or three short sentences that work read aloud; give detail only when asked. To find a thread or project, search for it, then name the best match or ask one clarifying question.)"
}

/// A note for Persi, added to words said by voice on the phone or in the car,
/// so the answer is short enough to listen to. Since 1886 only a machine that
/// does not report `spokenCoordinatorSend`, or a thread, gets it in the text.
public enum PhoneVoiceNote {
  public static let english = "(Sent by voice from iPhone. Answer first in two or three short sentences that work read aloud; give detail only when asked. To find a thread or project, search for it, then name the best match or ask one clarifying question.)"
  public static let russian = "(Сказано голосом с iPhone. Сначала ответь двумя-тремя короткими фразами, которые удобно слушать; подробности давай, только когда попросят. Если просят найти тред или проект, найди его и назови лучшее совпадение или задай один уточняющий вопрос.)"

  public static func note(for words: String) -> String {
    isRussian(words) ? russian : english
  }

  /// Mostly Cyrillic letters.
  public static func isRussian(_ words: String) -> Bool {
    let letters = words.unicodeScalars.filter { CharacterSet.letters.contains($0) }
    let cyrillic = letters.filter { (0x0400...0x04FF).contains($0.value) }.count
    return cyrillic * 2 > letters.count
  }
}
