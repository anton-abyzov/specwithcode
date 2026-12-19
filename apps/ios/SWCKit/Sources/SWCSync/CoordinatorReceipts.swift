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
    // Keep the internal route, including its original percent encoding.
    let links = text.replacingOccurrences(of: #"(?<!\]\()studio://thread/[^\s)\]]*[\w%-]"#, with: "[Open thread]($0)", options: .regularExpression)
    return .notice(links)
  }

  static func classify(_ summary: String, outcome: NotificationOutcome? = nil) -> Self {
    let text = summary.trimmingCharacters(in: .whitespacesAndNewlines)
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
      let subject = text.replacingOccurrences(of: #"^From .+?'s coordinator: "#, with: "", options: .regularExpression)
      guard outcome == .failed || outcome == .cancelled || matches(subject, #"\?|\b(blocked|blocker|failed|failure|error|approval|needs? (you|your|input)|action required|permission denied|cannot|unable|sign in|please|waiting for you)\b"#) else { return .hidden }
      return titled(subject)
    }
    if text.isEmpty || matches(text, back) || matches(text, #"^(View activity|Worked|Working|Activity)[. …]*$"#) {
      return .hidden
    }
    if matches(text, #"^(?:(?:\d+ of )?\d+ )?(?:Delegated tasks?|Subagents?|Commands?|Monitors?|Background tasks?)(?: ".+")? finished(?: \(exit 0\)|: .+)?\.?$"#) {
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
      if title.hasSuffix(": failed") || title.hasSuffix(": cancelled") { return .notice(title + ".") }
      return .hidden
    }
    if text.hasPrefix("Lost contact with remote worker "), let end = text.range(of: " Check it with studio_thread_read ") {
      return .notice(String(text[..<end.lowerBound]))
    }
    return nil
  }

  static func message(id: String, author: ActorKind, text: String, notification: ThreadNotification?) -> Self? {
    if let notification { return classify(notification.summary, outcome: notification.outcome) }
    // Old snapshots can lack createdBy. Only server-owned IDs prove a wake in that case.
    let wake = ["remote-worker-wake:", "launched-worker-wake:", "message:delegated-completion:"].contains { id.hasPrefix($0) }
    guard wake || author == .agent || author == .system else { return nil }
    let display = classify(text)
    return wake || display != .notice(text) ? display : nil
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
        // A later occurrence after real content can represent a new incident.
        if !row.isReasoning && !row.isFoldableStep { seen.removeAll(keepingCapacity: true) }
      }
      result.append(row)
    }
    return result
  }
}
