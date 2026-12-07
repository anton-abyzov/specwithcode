import Foundation

/// Reads a finder query the way a person means it, typed or spoken: "the
/// thread where we fixed the iPhone notifications last week" looks for
/// threads about fixing iPhone notifications from last week.
///
/// A Swift mirror of `packages/shared/src/meaningfulSearch.ts`, which the
/// server's thread search and the desktop finders use: the same stop words,
/// synonym groups, stemmer, time phrases and match threshold. Change both.
public nonisolated struct MeaningQuery: Equatable, Sendable {
  /// Stemmed terms, at most eight.
  public var terms: [String]
  /// The span a time phrase names, widened a little, if the query has one.
  public var window: DateInterval?

  public init(_ query: String, now: Date = .now, timeZone: TimeZone = .current) {
    terms = MeaningSearch.terms(query)
    window = MeaningSearch.timeWindow(query, now: now, timeZone: timeZone)
  }

  /// Worth a meaning pass. One or two typed letters only narrow by exact match.
  public var isMeaningful: Bool { window != nil || !terms.isEmpty }

  /// How many terms some word of the texts starts with (stems and synonyms included).
  public func matchedTerms(in texts: [String]) -> Int {
    let words = Set(texts.flatMap { MeaningSearch.words(MeaningSearch.fold($0)) })
    return terms.count { MeaningSearch.matches(term: $0, words: words) }
  }

  /// All of one or two terms, otherwise half rounded up: a spoken sentence
  /// rarely repeats every word it uses.
  public var requiredMatches: Int { terms.count <= 2 ? terms.count : (terms.count + 1) / 2 }
}

public nonisolated enum MeaningSearch {
  static let maxTerms = 8

  /// Words that describe the request rather than its subject.
  static let stopWords: Set<String> = [
    "a", "about", "after", "again", "all", "also", "am", "an", "and", "any", "are", "around", "as", "at",
    "be", "been", "before", "being", "but", "by", "can", "chat", "chats", "could", "conversation",
    "conversations", "did", "discuss", "discussed", "discussing", "discussion", "do", "does", "doing",
    "done", "for", "from", "get", "go", "got", "had", "has", "have", "he", "her", "here", "him", "his",
    "how", "i", "if", "in", "into", "is", "it", "its", "just", "like", "look", "looking", "me",
    "mentioned", "my", "of", "on", "one", "ones", "open", "or", "our", "out", "please", "project",
    "projects", "remember", "she", "show", "so", "some", "something", "stuff", "talk", "talked",
    "talking", "that", "the", "their", "them", "then", "there", "these", "they", "thing", "things",
    "this", "thread", "threads", "those", "to", "up", "us", "was", "we", "were", "what", "when", "where",
    "which", "while", "who", "why", "with", "work", "worked", "working", "would", "you", "your", "find",
    "session", "sessions", "said", "asked", "ask", "tell", "told", "want", "wanted", "need", "needed",
    "let", "lets", "let's", "we're", "we've", "i'm", "i've", "it's", "that's", "there's", "where's",
    "what's", "um", "uh", "okay", "ok", "hey",
  ]

  /// Word roots matched as word prefixes; roots under three characters and
  /// `wholeWordRoots` must match a whole word.
  static let synonymGroups: [[String]] = [
    ["fix", "bug", "repair", "resolv", "patch", "broke", "issue"],
    ["notif", "alert", "toast", "popup", "banner"],
    ["iphone", "ios", "mobile", "phone"],
    ["error", "crash", "fail", "exception"],
    ["deploy", "release", "ship", "rollout", "publish"],
    ["test", "vitest", "e2e"],
    ["docs", "documentation", "readme"],
    ["login", "signin", "auth", "credential", "password"],
    ["search", "lookup", "quer", "finder"],
    ["voice", "speech", "dictat", "microphone", "mic", "transcri"],
    ["slow", "perf", "latency", "lag", "speed"],
    ["delet", "remov"],
    ["updat", "upgrad", "bump"],
    ["database", "db", "sqlite", "sql", "postgres"],
    ["payment", "billing", "invoice", "stripe", "subscription"],
    ["video", "reel", "clip"],
    ["build", "compil"],
    ["merg", "pr", "pull"],
    ["screenshot", "capture"],
    ["mac", "macos", "desktop"],
  ]

  /// Roots matched only as whole words (a plural "s" allowed).
  static let wholeWordRoots: Set<String> = ["mac", "mic", "clip", "pull", "lag", "ship"]
  static let shortRoots: Set<String> = Set(synonymGroups.joined().filter { $0.count < 3 })

  // MARK: Words and terms

  /// Lowercased, compatibility-normalized, curly apostrophes made straight, spaces collapsed.
  static func fold(_ text: String) -> String {
    text.precomposedStringWithCompatibilityMapping.lowercased()
      .replacingOccurrences(of: "\u{2018}", with: "'")
      .replacingOccurrences(of: "\u{2019}", with: "'")
      .split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }

  /// Runs of letters and digits.
  static func words(_ text: String) -> [String] {
    text.split { !($0.isLetter || $0.isNumber) }.map(String.init)
  }

  /// A light English stem: "notifications" → "notification", "fixed" → "fix".
  /// A consonant + "y" ending is dropped so "query", "queries" and "querying"
  /// all become "quer", a prefix of every form in message text.
  static func stem(_ word: String) -> String {
    if word.count <= 3 || word.contains(where: \.isNumber) { return word }
    return dropFinalY(stripSuffix(word))
  }

  private static func dropFinalY(_ stem: String) -> String {
    guard stem.count > 4, stem.hasSuffix("y"), let before = stem.dropLast().last, !"aeiouy".contains(before) else { return stem }
    return String(stem.dropLast())
  }

  private static func stripSuffix(_ word: String) -> String {
    if word.hasSuffix("ies") || word.hasSuffix("ied"), word.count > 5 { return String(word.dropLast(3)) }
    if word.hasSuffix("ing"), word.count >= 6 { return undouble(String(word.dropLast(3))) }
    if word.hasSuffix("ed"), word.count >= 5 { return undouble(String(word.dropLast(2))) }
    if ["xes", "ches", "shes", "sses"].contains(where: word.hasSuffix) { return String(word.dropLast(2)) }
    if word.hasSuffix("s"), !["ss", "us", "is", "os"].contains(where: word.hasSuffix) { return String(word.dropLast()) }
    return word
  }

  /// "stopped" → "stopp" → "stop"; "installed" and "passed" keep theirs.
  private static func undouble(_ stem: String) -> String {
    guard stem.count >= 2, let last = stem.last, stem.dropLast().last == last,
      !"aeioulsz".contains(last), last.isLetter || last.isNumber else { return stem }
    return String(stem.dropLast())
  }

  /// The meaningful terms of a query: without filler words or time phrases,
  /// stemmed, at most eight. Words under three characters stay only when they
  /// are digits or a known short root (db, pr). Filler alone ("the one where
  /// we") has no terms; exact matching still covers a typed "thread".
  public static func terms(_ query: String) -> [String] {
    let folded = fold(query)
    let all = words(stripTimePhrases(folded.replacingOccurrences(of: "'", with: "")))
    let keep: (String) -> Bool = { $0.count >= 3 || $0.allSatisfy(\.isNumber) || shortRoots.contains($0) }
    let candidates = all.filter { keep($0) && !stopWords.contains($0) }
    var terms: [String] = []
    for word in candidates {
      let term = stem(word)
      if !terms.contains(term) { terms.append(term) }
      if terms.count == maxTerms { break }
    }
    return terms
  }

  /// The term and every root of each synonym group it belongs to.
  static func variants(of term: String) -> [String] {
    var result = [term]
    for group in synonymGroups where group.contains(where: { $0.count < 3 ? term == $0 : term.hasPrefix($0) }) {
      for root in group where !result.contains(root) { result.append(root) }
    }
    return result
  }

  static func matches(term: String, words: Set<String>) -> Bool {
    variants(of: term).contains { variant in
      if variant.count < 3 || (variant != term && wholeWordRoots.contains(variant)) {
        return words.contains(variant) || words.contains(variant + "s")
      }
      return words.contains { $0.hasPrefix(variant) }
    }
  }

  // MARK: Time

  nonisolated private struct TimeRule: @unchecked Sendable {
    let regex: NSRegularExpression
    let window: @Sendable ([String?], Clock) -> DateInterval
    init(_ pattern: String, _ window: @escaping @Sendable ([String?], Clock) -> DateInterval) {
      regex = try! NSRegularExpression(pattern: pattern)
      self.window = window
    }
  }

  /// Wall-clock arithmetic in the person's time zone, weeks from Monday.
  nonisolated private struct Clock: Sendable {
    let now: Date
    let calendar: Calendar
    func dayStart(_ days: Int = 0) -> Date { calendar.date(byAdding: .day, value: days, to: calendar.startOfDay(for: now))! }
    func weekStart(_ weeks: Int = 0) -> Date {
      let sinceMonday = (calendar.component(.weekday, from: now) + 5) % 7
      return dayStart(-sinceMonday + weeks * 7)
    }
    func monthStart(_ year: Int, _ month: Int) -> Date {
      calendar.date(from: DateComponents(year: year, month: 1))!.addingMonths(month, calendar)
    }
    var year: Int { calendar.component(.year, from: now) }
    /// Zero-based, as in JavaScript.
    var month: Int { calendar.component(.month, from: now) - 1 }
    /// Zero is Sunday, as in JavaScript.
    var weekday: Int { calendar.component(.weekday, from: now) - 1 }
  }

  private static let hour: TimeInterval = 3_600
  private static let day: TimeInterval = 86_400
  private static let weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
  private static let months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
  private static let amount = #"(\d{1,3}|a couple of|a couple|a few|couple|few|several|an?|one|two|three|four|five|six|seven|eight|nine|ten)"#
  private static let unit = #"(hours?|days?|weeks?|months?|years?)"#
  private static let numberWords: [String: Int] = [
    "a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
    "nine": 9, "ten": 10, "couple": 2, "a couple of": 2, "a couple": 2, "few": 3, "a few": 3, "several": 4,
  ]

  private static func amountValue(_ raw: String?) -> Double {
    guard let raw else { return 1 }
    return Double(Int(raw) ?? numberWords[raw] ?? 1)
  }

  private static func unitSeconds(_ unit: String?) -> TimeInterval {
    let unit = unit ?? "day"
    if unit.hasPrefix("hour") { return hour }
    if unit.hasPrefix("day") { return day }
    if unit.hasPrefix("week") { return 7 * day }
    if unit.hasPrefix("month") { return 30 * day }
    return 365 * day
  }

  private static func span(_ from: Date, _ to: Date) -> DateInterval { DateInterval(start: from, end: max(from, to)) }

  /// The first rule that matches wins.
  private static let timeRules: [TimeRule] = [
    TimeRule(#"\b\#(amount)\s+\#(unit)\s+ago\b"#) { m, c in
      let length = amountValue(m[1]) * unitSeconds(m[2])
      let center = c.now.addingTimeInterval(-length)
      let slack = max(m[2]?.hasPrefix("hour") == true ? hour : day, length * 0.25)
      return span(center.addingTimeInterval(-slack), min(c.now, center.addingTimeInterval(slack)))
    },
    TimeRule(#"\b(?:in the |over the |during the )?(?:last|past)\s+\#(amount)\s+\#(unit)\b"#) { m, c in
      span(c.now.addingTimeInterval(-amountValue(m[1]) * unitSeconds(m[2]) - hour), c.now)
    },
    TimeRule(#"\b(?:earlier today|this morning|this afternoon|this evening|tonight|today)\b"#) { _, c in
      span(c.dayStart().addingTimeInterval(-3 * hour), c.now)
    },
    TimeRule(#"\blast night\b"#) { _, c in span(c.dayStart().addingTimeInterval(-8 * hour), c.dayStart().addingTimeInterval(6 * hour)) },
    TimeRule(#"\b(?:the day before yesterday)\b"#) { _, c in
      span(c.dayStart(-2).addingTimeInterval(-3 * hour), c.dayStart(-1).addingTimeInterval(3 * hour))
    },
    TimeRule(#"\byesterday\b"#) { _, c in span(c.dayStart(-1).addingTimeInterval(-3 * hour), c.dayStart().addingTimeInterval(3 * hour)) },
    TimeRule(#"\b(?:the )?other day\b"#) { _, c in span(c.dayStart(-6), c.dayStart().addingTimeInterval(3 * hour)) },
    TimeRule(#"\b(?:recently|lately|(?:in )?the past (?:few|couple of) days)\b"#) { _, c in span(c.now.addingTimeInterval(-7 * day), c.now) },
    TimeRule(#"\b(?:earlier )?this week\b"#) { _, c in span(c.weekStart().addingTimeInterval(-3 * hour), c.now) },
    TimeRule(#"\b(?:last|previous|past) week\b"#) { m, c in
      m[0]?.hasPrefix("past") == true
        ? span(c.now.addingTimeInterval(-8 * day), c.now)
        : span(c.weekStart(-1).addingTimeInterval(-day), c.weekStart().addingTimeInterval(day))
    },
    TimeRule(#"\bthis month\b"#) { _, c in span(c.monthStart(c.year, c.month).addingTimeInterval(-day), c.now) },
    TimeRule(#"\b(?:last|previous|past) month\b"#) { m, c in
      m[0]?.hasPrefix("past") == true
        ? span(c.now.addingTimeInterval(-31 * day), c.now)
        : span(c.monthStart(c.year, c.month - 1).addingTimeInterval(-2 * day), c.monthStart(c.year, c.month).addingTimeInterval(2 * day))
    },
    TimeRule(#"\bthis year\b"#) { _, c in span(c.monthStart(c.year, 0), c.now) },
    TimeRule(#"\b(?:last|previous|past) year\b"#) { _, c in span(c.monthStart(c.year - 1, 0), c.monthStart(c.year, 0)) },
    TimeRule(#"\b(?:(last|on|this|past)\s+)?(\#(weekdays.joined(separator: "|")))\b"#) { m, c in
      let target = weekdays.firstIndex(of: m[2] ?? "") ?? 0
      var back = (c.weekday - target + 7) % 7
      if back == 0, m[1] == "last" { back = 7 }
      return span(c.dayStart(-back).addingTimeInterval(-3 * hour), min(c.now, c.dayStart(-back + 1).addingTimeInterval(3 * hour)))
    },
    // Month names need a lead word: "may" and "march" are also verbs.
    TimeRule(#"\b(in|during|from|last|this|back in|since)\s+(\#(months.joined(separator: "|")))\b"#) { m, c in
      let target = months.firstIndex(of: m[2] ?? "") ?? 0
      var year = c.year
      if target > c.month || (target == c.month && m[1] == "last") { year -= 1 }
      let from = c.monthStart(year, target)
      if m[1] == "since" { return span(from.addingTimeInterval(-day), c.now) }
      return span(from.addingTimeInterval(-day), min(c.now, c.monthStart(year, target + 1).addingTimeInterval(day)))
    },
  ]

  /// The time window a query names ("last week", "yesterday", "3 days ago",
  /// "on Monday", "in November"), widened by a little slack, or nil.
  static func timeWindow(_ query: String, now: Date, timeZone: TimeZone = .current) -> DateInterval? {
    let text = fold(query)
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    let clock = Clock(now: now, calendar: calendar)
    for rule in timeRules {
      guard let match = rule.regex.firstMatch(in: text, range: text.nsRange) else { continue }
      let groups: [String?] = (0..<match.numberOfRanges).map { index in
        Range(match.range(at: index), in: text).map { String(text[$0]) }
      }
      return rule.window(groups, clock)
    }
    return nil
  }

  private static func stripTimePhrases(_ text: String) -> String {
    var result = text
    for rule in timeRules {
      result = rule.regex.stringByReplacingMatches(in: result, range: result.nsRange, withTemplate: " ")
    }
    return result.replacingOccurrences(of: #"\bago\b"#, with: " ", options: .regularExpression)
  }
}

/// Threads ordered by how well they match a query's meaning, scored as the
/// server scores its matches: covered terms, then words in the title, then the
/// time window (inside +150, outside -50), then a message a machine found.
public nonisolated enum ThreadMeaningRank {
  /// A thread a machine found by its messages always qualifies; others need
  /// `requiredMatches` terms. A time clue alone lists only that span.
  public static func rank(_ threads: [ThreadSummary], query: MeaningQuery, content: [ThreadContentMatch], excluding: Set<ThreadRef> = []) -> [ThreadSummary] {
    guard query.isMeaningful else { return [] }
    let found = Dictionary(grouping: content, by: \.ref)
    var scored: [(thread: ThreadSummary, score: Int)] = []
    for thread in threads where !excluding.contains(thread.ref) {
      let messages = found[thread.ref] ?? []
      let texts = [thread.title, thread.preview, thread.projectTitle, thread.identity.label].compactMap { $0 } + messages.map(\.snippet)
      let matched = query.matchedTerms(in: texts)
      let dates = [thread.activityAt, thread.updatedAt] + messages.compactMap(\.messageCreatedAt)
      let inWindow = query.window.map { window in dates.contains { window.contains($0) } }
      if query.terms.isEmpty {
        guard inWindow == true else { continue }
      } else {
        guard !messages.isEmpty || matched >= max(1, query.requiredMatches) else { continue }
      }
      let windowScore = inWindow.map { $0 ? 150 : -50 } ?? 0
      let score = matched * 100 + query.matchedTerms(in: [thread.title]) * 20 + windowScore + (messages.isEmpty ? 0 : 5)
      scored.append((thread, score))
    }
    return scored.sorted { a, b in
      if a.score != b.score { return a.score > b.score }
      if a.thread.activityAt != b.thread.activityAt { return a.thread.activityAt > b.thread.activityAt }
      return (a.thread.ref.environmentId, a.thread.ref.threadId) < (b.thread.ref.environmentId, b.thread.ref.threadId)
    }.map(\.thread)
  }
}

private extension String {
  nonisolated var nsRange: NSRange { NSRange(startIndex..., in: self) }
}

private extension Date {
  nonisolated func addingMonths(_ months: Int, _ calendar: Calendar) -> Date {
    calendar.date(byAdding: .month, value: months, to: self)!
  }
}
