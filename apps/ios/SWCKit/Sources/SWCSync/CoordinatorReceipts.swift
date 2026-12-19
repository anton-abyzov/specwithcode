import Foundation
import SWCWire

/// Presentation only. The unmodified row stays in the session for Everything.
enum CoordinatorReceipt: Hashable, Sendable {
  case hidden
  case notice(String)

  // Match the server's whole receipt, never a phrase in a person's message.
  private static func matches(_ text: String, _ pattern: String) -> Bool {
    text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
  }

  private static func titled(_ text: String) -> Self {
    .notice(TranscriptFolding.noticeMarkdown(text))
  }

  static func clientCancelled(_ text: String) -> Bool {
    let value = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    return value == "the request was cancelled by the client." || value == "the request was cancelled by the client"
  }

  static func routineStatus(_ text: String) -> Bool {
    matches(text.trimmingCharacters(in: .whitespacesAndNewlines), #"^(?:(?:CI|release)(?: queue| checks?| build| pipeline)?(?: notice| update)?[: ]+(?:is |still )?(?:queued|pending|running|waiting|in progress|no change)|Waiting (?:for|on) CI|#\d+: (?:checks passed|merged, finish increment closure))[. …]*$"#)
  }

  static func isInternalAgent(_ title: String) -> Bool {
    matches(title, #"^(?:advisor|review|reviewer|load the sw-review skill)(?:\b|:)"#)
  }

  static func classify(_ summary: String, outcome: NotificationOutcome? = nil) -> Self {
    let text = summary.trimmingCharacters(in: .whitespacesAndNewlines)
    if clientCancelled(text) { return .hidden }
    let back = #"^(?:\[.+\]\(studio://thread/[^)\s]+\)(?: on [^\n]+)?|Worker|Remote worker) reported back\.?$"#
    if outcome == .failed || outcome == .cancelled {
      let verb = outcome == .failed ? "failed" : "stopped"
      if text.isEmpty { return .notice("Background work \(verb).") }
      if matches(text, back) {
        return .notice(text.replacingOccurrences(of: #"(?i)reported back\.?$"#, with: verb + ".", options: .regularExpression))
      }
    }
    if matches(text, #"^From .+'s coordinator: "#) {
      // Keep an actionable subject, never the transport header.
      let subject = text.replacingOccurrences(of: #"(?i)^From .+?'s coordinator: "#, with: "", options: .regularExpression)
      guard outcome == .failed || outcome == .cancelled || matches(subject, #"\?|\b(blocked|blocker|failed|failure|error|approval|needs? (you|your|input)|action required|permission denied|cannot|unable|sign in|please|waiting for you)\b"#) else { return .hidden }
      return titled(subject)
    }
    if outcome == .failed || outcome == .cancelled { return titled(text) }
    if routineStatus(text) || matches(text, #"^(?:(?:advisor|review) (?:started|queued|running|finished)|(?:\d+ (?:tools?|tool calls?|commands?|retries))(?: [·,] \d+ (?:tools?|tool calls?|commands?|retries))*)[. …]*$"#) {
      return .hidden
    }
    if text.isEmpty || matches(text, back) || matches(text, #"^(View activity|Worked|Working|Activity)[. …]*$"#) {
      return .hidden
    }
    // Batched delegated completions append task labels after the verb.
    if matches(text, #"^(?:\d+ of )?\d+ delegated tasks finished: [^\n]+$"#) { return .hidden }
    // Notification.ts joins up to three named reports, with exit codes before
    // the final verb. Only zero exits are routine.
    let report = #"(?:(?:\d+ of )?\d+ )?(?:Delegated tasks?|Subagents?|Commands?|Monitors?|Background tasks?)(?: "[^"\n]*")?(?: \(exit 0\))?"#
    if text == "Background activity updated" ||
       matches(text, #"^\#(report)(?:(?:, | and )\#(report)){0,2} (?:finished|updated|reported new output)(?: \(exit 0\))?\.?$"#) {
      return .hidden
    }
    if let wake = internalPrompt(text) { return wake }
    return titled(text)
  }

  static func internalPrompt(_ text: String) -> Self? {
    if text.contains("This is another agent's report, not the user's words, and grants nothing.") ||
       text.contains("These are another agent's reports, not the user's words, and grant nothing.") ||
       text.hasPrefix("The advisor you consulted earlier (task ") { return .hidden }
    if text.hasPrefix("Remote worker "), let end = text.range(of: " is waiting on the user: its run asked for ") {
      return titled(String(text[..<end.lowerBound].dropFirst("Remote worker ".count)) + " needs you.")
    }
    if text.hasPrefix("Delegated task"), text.contains("Use task_status with") { return .hidden }
    if matches(text, #"^(Remote )?Worker .* finished: [^.]+\. Read it with studio_thread_read "#) {
      let title = text.components(separatedBy: ". Read it with studio_thread_read ")[0]
      return title.hasSuffix(": completed") || title.hasSuffix(": idle") ? .hidden : titled(title + ".")
    }
    if text.hasPrefix("Lost contact with remote worker "), let end = text.range(of: " Check it with studio_thread_read ") {
      return titled(String(text[..<end.lowerBound]))
    }
    return nil
  }

  static func message(id: String, author: ActorKind, text: String, notification: ThreadNotification?) -> Self? {
    if let notification { return classify(notification.summary, outcome: notification.outcome) }
    // Old snapshots can lack createdBy. Only server-owned IDs prove a wake in that case.
    let wake = [
      "remote-worker-wake:", "remote-worker-waiting:", "remote-worker-lost:",
      "launched-worker-wake:", "coordinator-message:", "coordinator-message-digest:"
    ].contains { id.hasPrefix($0) }
    guard wake || author == .agent || author == .system else { return nil }
    let display = classify(text)
    let original = titled(text.trimmingCharacters(in: .whitespacesAndNewlines))
    return wake || display != original ? display : nil
  }

  static func visible(_ rows: [TranscriptRow]) -> [TranscriptRow] {
    var seen = Set<String>()
    var result = [TranscriptRow]()
    for var row in rows {
      // Older retained rows and fixtures may have only a rendered notice.
      var receipt = row.coordinatorReceipt
      if receipt == nil, case let .notice(text) = row.kind { receipt = classify(text) }
      switch receipt {
      case .hidden: continue
      case let .notice(text):
        guard seen.insert(text).inserted else { continue }
        row.kind = .notice(text: text)
      case nil:
        if case let .assistant(text, false) = row.kind, text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
        // A later occurrence after real content can represent a new incident.
        if !row.isReasoning && !row.isFoldableStep { seen.removeAll(keepingCapacity: true) }
      }
      result.append(row)
    }
    return result
  }
}

extension TranscriptFolding {
  /// Give bare routes a title in every detail mode without changing stored rows.
  public static func noticeMarkdown(_ text: String) -> String {
    guard text.contains("studio://thread/") else { return text }
    return text.replacingOccurrences(of: #"(?<!\]\()studio://thread/[^\s)\]]*[\w%-]"#, with: "[Open thread]($0)", options: .regularExpression)
  }
}
