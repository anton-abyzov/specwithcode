import Foundation
import Synchronization
import SWCWire

extension ThreadSummary {
  /// The same attention rule for lists, counts, toolbar buttons and Watch rows.
  public var needsAttention: Bool {
    !isResolved && !showsMachineOffline && !isUnknown &&
      (activity == .needsYou || (activity != .working && waitsOnUser))
  }

  /// An actionable decision takes precedence over an underlying error in a row.
  public var displayActivity: ThreadActivity {
    if isResolved || showsMachineOffline || isUnknown { return .idle }
    return needsAttention ? .needsYou : activity
  }
}

/// "1 needs you", "2 need you": the one way a count of attention is said.
public func needsYouLabel(_ count: Int) -> String {
  "\(count) \(count == 1 ? "needs" : "need") you"
}

/// The desktop's rules for what a quiet thread is waiting on, from
/// `reportWaitReason` and `threadDependencyWait`, so both apps sort a thread
/// the same way.
enum ThreadAttention {
  // Compiled once: a regex literal inside a function is built again on every
  // call, and these run for every thread on every publish.
  nonisolated(unsafe) private static let fence = /```[\s\S]*?```/
  nonisolated(unsafe) private static let paragraphBreak = /\n\s*\n/
  nonisolated(unsafe) private static let asksThePerson = /(?i)\b(?:you|your|anton|approve|approval|permission|decision|sign[ -]?in|license|credential)\b/
  nonisolated(unsafe) private static let emphasis = /[*_`]/
  nonisolated(unsafe) private static let explicitWait = /(?i)(?:^|[.!]\s+)(?:(?:blockers?|blocked)\s*:\s*)?(?:now\s+)?(?:waiting (?:on|for)|wait for|blocked (?:on|by))\s+(.+)/
  nonisolated(unsafe) private static let ciDependency = /(?i)(?:the\s+)?(?:CI|checks?|builds?|tests?)(?:\b|$)/
  nonisolated(unsafe) private static let reviewDependency = /(?i)(?:a\s+|the\s+|fresh\s+)*(?:review|reviewer)(?:\b|$)/
  nonisolated(unsafe) private static let mergeDependency = /(?i)(?:(?:the|a)\s+)?(?:PRs?|pull requests?)(?:\b|$)|(?:the\s+)?merge\b|#[0-9]+.*\bmerg/
  nonisolated(unsafe) private static let subagentDependency = /(?i)(?:the\s+|my\s+)?(?:subagents?|agents?|workers?)(?:\b|$)/

  // Mirrors `isNoBlockerText` from `@specweave-studio/shared/reportDocument`
  // so a stale negation carried by an older peer build never triggers Needs you.
  private static let noBlockerPatterns: (
    noBlocker: NSRegularExpression,
    explicitNoHumanAction: NSRegularExpression,
    takenBack: NSRegularExpression,
    clauseEnd: NSRegularExpression,
    loneDash: NSRegularExpression,
    sentenceBreak: NSRegularExpression,
    trailingMachineStep: NSRegularExpression,
    trailingHumanActionCue: NSRegularExpression
  ) = {
    let actionNoun = "(?:action|actions|decision|decisions|input|attention|approval|approvals|intervention|reply|response|review|sign[- ]?off|confirmation|help|step|steps)"
    let person = "(?:you|(?:the )?(?:user|owner|human|person))"
    let nonPerson = "(?!my\\b|our\\b|its\\b|me\\b|us\\b|the\\b|agent\\b|worker\\b|coordinator\\b|bot\\b|assistant\\b|model\\b|server\\b|client\\b|system\\b|ci\\b|build\\b|test\\b|app\\b)"
    let personPoss = "(?:your|(?:the )?(?:user|owner|human|person)['’]s|human|user|owner|manual|\(nonPerson)[a-z][a-z0-9-]*['’]s)"
    let fromPerson = "(?:\(person)|a human|human|\(nonPerson)[a-z][a-z0-9-]*)"
    let qualifier = "(?:in this thread|(?:for|on) (?:you|the (?:user|owner)|a human)(?: to (?:decide|act|approve|review|do))?|(?:from|on) (?:you|your side|(?:the )?(?:user|owner)(?:['’]s side)?)|(?:that )?(?:needs?|needing|requires?|requiring|awaits?|awaiting|waiting (?:on|for)|pending) (?:\(person)|a decision|\(personPoss) \(actionNoun)|(?:any )?\(actionNoun) (?:from|by) \(fromPerson)))"
    let when = "(?:for now|for the moment|for the time being|at this time|at this point|at the moment|at present|right now|just now|now|yet|so far|currently|today|\(qualifier))"
    let count = "(?:here|left|remain(?:ing)?|found|known|to report|that I know of)"
    let noAction = "no (?:(?:open|outstanding|further|immediate|additional|pending|remaining|current) )?(?:(?:human|user|owner|manual|your) )?\(actionNoun) (?:(?:is|are) )?(?:needed|required|necessary|pending|outstanding|waiting)(?: (?:from|by) \(fromPerson))?"
    let noBlocker = try! NSRegularExpression(
      pattern: "^(?:no|n/?a|-+|—|(?:none|no(?: (?:open|outstanding|known|remaining|current|new))? blockers?)(?: (?:\(when)|\(count))){0,2}|(?:nothing|not blocked|unblocked|nothing (?:blocking|blocks)(?: (?:it|this|the work))?|\(noAction))(?: \(when)){0,2})$",
      options: [.caseInsensitive]
    )
    let explicitNoHumanAction = try! NSRegularExpression(
      pattern: "^(?:\(noAction)(?:\\s|$)|.*\\s\(qualifier)(?:\\s|$))",
      options: [.caseInsensitive]
    )
    let brk = "[\\s.;:,!?()\\u2014\\u2013-]*"
    let takenBack = try! NSRegularExpression(
      pattern: "^\(brk)(?:(?:\(when)|\(count))\(brk)){0,2}(?:\\([^)]*\\)\(brk))?(?:but|except|however|though|although|unless|until|besides|other than|apart from|aside from|yet|save for|barring|only)\\b",
      options: [.caseInsensitive]
    )
    let clauseEnd = try! NSRegularExpression(pattern: "[.;:,!?()\\u2014\\u2013]|\\s-\\s")
    let loneDash = try! NSRegularExpression(pattern: "^[-—]+$")
    let sentenceBreak = try! NSRegularExpression(pattern: "^\\s*[.!]+(?:\\s+|$)")
    let trailingMachineStep = try! NSRegularExpression(pattern: "\\bOn\\s+[A-Z0-9][\\w-]*\\s*[:,]")
    let trailingHumanActionCue = try! NSRegularExpression(
      pattern: "\\?|\\b(?:you|your|you['’]re|yours|anton|user|owner|human|approve|approval|approved|decide|decision|confirm|confirmation|choose|pick|select|reply|sign[ -]?in|log[ -]?in|password|secret|token|credential|permission|billing|payment|checkout|please|action needed|action required|needs? your|waiting on (?:you|the user|the owner|a human))\\b",
      options: [.caseInsensitive]
    )
    return (
      noBlocker,
      explicitNoHumanAction,
      takenBack,
      clauseEnd,
      loneDash,
      sentenceBreak,
      trailingMachineStep,
      trailingHumanActionCue
    )
  }()

  private static func matches(_ regex: NSRegularExpression, in text: String) -> Bool {
    let range = NSRange(text.startIndex..<text.endIndex, in: text)
    return regex.firstMatch(in: text, range: range) != nil
  }

  /// Whether an already-extracted `reportedBlocker` string states that no human
  /// action is needed (including multi-sentence peer-carried text whose opening
  /// explicitly negates human action and trailing prose asks nothing of the person).
  static func isNoBlockerText(_ text: String) -> Bool {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return true }
    let opening: String
    if matches(noBlockerPatterns.loneDash, in: trimmed) {
      opening = trimmed
    } else if let match = noBlockerPatterns.clauseEnd.firstMatch(
      in: trimmed,
      range: NSRange(trimmed.startIndex..<trimmed.endIndex, in: trimmed)
    ), let range = Range(match.range, in: trimmed) {
      opening = String(trimmed[..<range.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
    } else {
      opening = trimmed
    }
    guard matches(noBlockerPatterns.noBlocker, in: opening) else { return false }
    let remainder = String(trimmed.dropFirst(opening.count))
    if matches(noBlockerPatterns.takenBack, in: remainder) { return false }
    let trailing = remainder
      .replacingOccurrences(of: "^\\s*[.!]+", with: "", options: .regularExpression)
      .trimmingCharacters(in: .whitespacesAndNewlines)
    if trailing.isEmpty { return true }
    guard matches(noBlockerPatterns.sentenceBreak, in: remainder) else { return false }
    guard matches(noBlockerPatterns.explicitNoHumanAction, in: opening) else { return false }
    return !matches(noBlockerPatterns.trailingMachineStep, in: trailing) &&
      !matches(noBlockerPatterns.trailingHumanActionCue, in: trailing)
  }

  /// Counts `reportWaitReason` calls in the current task, for tests.
  @TaskLocal static var evaluations: EvaluationCounter?

  final class EvaluationCounter: Sendable {
    private let storage = Mutex(0)
    var count: Int { storage.withLock { $0 } }
    func increment() { storage.withLock { $0 += 1 } }
  }

  /// An explicit dependency wait in a blocker's final prose paragraph, which is
  /// never a request for the reader; nil when it asks the person anything.
  static func reportWaitReason(_ text: String) -> String? {
    evaluations?.increment()
    let unfenced = text.replacing(fence, with: "")
    let prose = (unfenced.split(separator: paragraphBreak, omittingEmptySubsequences: false).last.map(String.init) ?? "")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    if prose.hasPrefix(">") || prose.contains("?") { return nil }
    if prose.firstMatch(of: asksThePerson) != nil { return nil }
    let plain = prose.replacing(emphasis, with: "")
    guard let wait = plain.firstMatch(of: explicitWait) else { return nil }
    let dependency = String(wait.1)
    if dependency.prefixMatch(of: ciDependency) != nil { return "Waiting for CI" }
    if dependency.prefixMatch(of: reviewDependency) != nil { return "Waiting for review" }
    if dependency.prefixMatch(of: mergeDependency) != nil { return "Waiting for PR merge" }
    if dependency.prefixMatch(of: subagentDependency) != nil { return "Waiting for subagents" }
    return nil
  }

  /// One thread's `reportWaitReason` answers by text, so the attention rules
  /// below read each distinct text once however often they ask.
  struct Reasons {
    private var known: [String: String?] = [:]

    mutating func callAsFunction(_ text: String) -> String? {
      if let reason = known[text] { return reason }
      let reason = reportWaitReason(text)
      known[text] = reason
      return reason
    }
  }

  /// What a thread's row says about attention: whether its last message asks
  /// the person, and what else it waits on.
  struct Attention: Equatable {
    var needsReply: Bool
    var dependencyWait: String?
  }

  /// `needsReply` and `dependencyWait` together, reading each text once.
  static func attention(_ thread: ThreadShell, coordinatorIds: Set<String> = []) -> Attention {
    var reasons = Reasons()
    let reply = needsReply(thread, coordinatorIds: coordinatorIds, &reasons)
    return Attention(
      needsReply: reply,
      dependencyWait: dependencyWait(thread, needsReply: reply, coordinatorIds: coordinatorIds, &reasons)
    )
  }

  private static let personOnlyQuestionPrefixes = [
    "turn-item:secret-request:",
    "project-action:",
    "gmail-send:",
    "slack-send:",
    "payment:",
    "cloud-delete:",
    "project-route:",
  ]

  /// Same person-only question card prefixes as `isPersonOnlyQuestionCard` in contracts.
  static func isPersonOnlyQuestionCard(_ requestId: String) -> Bool {
    var base = requestId
    while base.hasPrefix("update-reopen:") {
      base.removeFirst("update-reopen:".count)
    }
    return personOnlyQuestionPrefixes.contains { base.hasPrefix($0) }
  }

  /// A child's report is read by an agent, not the person: an advisor, a provider's
  /// subagent, or a delegated child of anything but a coordinator.
  static func reportsToParentAgent(_ thread: ThreadShell, coordinatorIds: Set<String> = []) -> Bool {
    if thread.isAdvisorThread { return true }
    guard thread.isSubagent else { return false }
    if thread.creationSource == .provider { return true }
    guard let parent = thread.lineage.parentThreadId else { return false }
    return !parent.hasPrefix("project-coordinator:") && !coordinatorIds.contains(parent)
  }

  private static func isActive(_ thread: ThreadShell) -> Bool {
    thread.status.isWorking || thread.activityRunStatus?.isWorking == true
  }

  /// The same requests the desktop's threadAwaitingPerson leaves to the reader.
  static func personRequest(_ thread: ThreadShell, coordinatorIds: Set<String> = []) -> PendingRuntimeRequestSummary? {
    guard let request = thread.pendingRuntimeRequest else { return nil }
    if thread.isSettled {
      // Restoring a question after an update does not make it a new one.
      let asked = request.id.hasPrefix("update-reopen") ? request.reopenedFromAskedAt : request.createdAt
      guard let settled = thread.settledAt, let asked, asked > settled else { return nil }
    }
    switch request.kind.known {
    case .userInput:
      if reportsToParentAgent(thread, coordinatorIds: coordinatorIds) {
        guard request.unreadablePage != true, (request.secretRequest == true || isPersonOnlyQuestionCard(request.id)) else { return nil }
      }
      return request
    case .command, .fileRead, .fileChange, .permission, .mcpElicitation, .authRefresh:
      return request
    case .dynamicToolCall, nil:
      return nil
    }
  }

  /// Only the executing copy can raise a usage stop. A newer stop can reopen
  /// a resolved thread, just as in the desktop's classifyProjectActions.
  static func usageLimitStop(_ thread: ThreadShell, environmentId: String, coordinatorIds: Set<String> = []) -> Bool {
    guard thread.status == .failed, thread.lastErrorClass == .usageLimit,
          thread.executionState != .fenced,
          thread.executionMachineId == nil || thread.executionMachineId == environmentId,
          !reportsToParentAgent(thread, coordinatorIds: coordinatorIds) else { return false }
    guard thread.isSettled else { return true }
    guard let settled = thread.settledAt, let stopped = thread.latestRunCompletedAt else { return false }
    return stopped > settled
  }

  /// A carried decision counts while the thread is quiet.
  static func needsReply(_ thread: ThreadShell, coordinatorIds: Set<String> = []) -> Bool {
    var reasons = Reasons()
    return needsReply(thread, coordinatorIds: coordinatorIds, &reasons)
  }

  private static func needsReply(_ thread: ThreadShell, coordinatorIds: Set<String>, _ reasons: inout Reasons) -> Bool {
    guard !thread.isSettled, personRequest(thread, coordinatorIds: coordinatorIds) == nil, !isActive(thread),
          let blocker = thread.reportedBlocker?.trimmingCharacters(in: .whitespacesAndNewlines), !blocker.isEmpty,
          !isNoBlockerText(blocker)
    else { return false }
    return !reportsToParentAgent(thread, coordinatorIds: coordinatorIds) && reasons(blocker) == nil
  }

  private static func backgroundWait(_ thread: ThreadShell, needsReply: Bool) -> String? {
    let tasks = thread.pendingBackgroundTasks
    if tasks.isEmpty || thread.status == .failed || (thread.heldQueuedCount ?? 0) > 0 || thread.hasActionableProposedPlan || needsReply {
      return nil
    }
    if isActive(thread) { return nil }
    if tasks.allSatisfy({ $0.kind == .command }) { return "Background command running" }
    return tasks.allSatisfy { $0.kind == .subagent } ? "Waiting for subagents" : "Waiting for background work"
  }

  /// What a thread is waiting on other than the person. Words for its row; the
  /// thread itself counts as working.
  static func dependencyWait(_ thread: ThreadShell, coordinatorIds: Set<String> = []) -> String? {
    var reasons = Reasons()
    return dependencyWait(thread, needsReply: nil, coordinatorIds: coordinatorIds, &reasons)
  }

  /// - Parameter needsReply: `needsReply(thread)` when the caller has it;
  ///   nil reads it here, only when the thread has background work.
  private static func dependencyWait(_ thread: ThreadShell, needsReply known: Bool?, coordinatorIds: Set<String>, _ reasons: inout Reasons) -> String? {
    // A failed run no longer waits on a dependency.
    if thread.isSettled || thread.archivedAt != nil || thread.status == .failed { return nil }
    if !thread.pendingBackgroundTasks.isEmpty, let background = backgroundWait(thread, needsReply: known ?? needsReply(thread, coordinatorIds: coordinatorIds, &reasons)) { return background }
    if thread.isSubagent, [ThreadStatus.completed, .cancelled, .failed, .interrupted].contains(thread.status) { return nil }
    if thread.status == .waiting {
      if thread.activeWork?.waitThreadId != nil { return "Waiting for subagents" }
      return reasons(thread.activeWork?.label ?? "") ?? "Waiting for background work"
    }
    if isActive(thread) || reportsToParentAgent(thread, coordinatorIds: coordinatorIds) { return nil }
    if let blocker = thread.reportedBlocker, !blocker.isEmpty, !isNoBlockerText(blocker), reasons(blocker) == nil { return nil }
    return thread.reportedWait ?? reasons(thread.reportedBlocker ?? "")
  }
}
