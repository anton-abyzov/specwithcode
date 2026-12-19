import Foundation

/// How much of an agent's work a transcript shows: the Show setting, with the
/// same three levels as on the desktop. The phone keeps its own default and a
/// thread can have its own level (`ThreadDetailStore`). It is apart from
/// Replies (`ReplyStyle`), which tells agents how to write.
public enum TimelineDetail: String, CaseIterable, Sendable, Identifiable {
  /// Results only: your messages, replies and adjacent groups of steps.
  case concise
  /// Folded steps: finished turns fold; the running turn folds each run of steps.
  case normal
  /// Everything: every step, thought and message.
  case verbose

  public var id: String { rawValue }
  public static let `default`: TimelineDetail = .normal
  public static let defaultsKey = "timelineDetail"

  public var label: String {
    switch self {
    case .concise: "Results only"
    case .normal: "Folded steps"
    case .verbose: "Everything"
    }
  }

  public var summary: String {
    switch self {
    case .concise: "Show conversation and decisions. Choose Everything for activity."
    case .normal: "Fold finished turns and tool groups"
    case .verbose: "Show every step, thought and message"
    }
  }

  /// The level saved on this device, or the default.
  public static func stored(in defaults: UserDefaults = .standard) -> TimelineDetail {
    defaults.string(forKey: defaultsKey).flatMap(TimelineDetail.init(rawValue:)) ?? .default
  }
}

/// Folds a transcript's steps to the chosen detail level. Pure, so every
/// engine (live, cached and fixture) shows the same thing.
public enum TranscriptFolding {
  /// Count and display the same rows. Full history and the expandable Folded
  /// steps view remain available without reloading or modifying the session.
  public static func conversation(_ source: [TranscriptRow], detail: TimelineDetail, isRunning: Bool, expandedFolds: Set<String> = []) -> [TranscriptRow] {
    guard detail == .concise else {
      return rows(source, detail: detail, isRunning: isRunning, expandedFolds: expandedFolds)
    }
    var result: [TranscriptRow] = []
    var successfulCommands = Set<String>()
    for row in CoordinatorReceipt.visible(source).reversed() {
      switch row.kind {
      case .reasoning, .fold: continue
      case let .subagent(title, child, running):
        guard let status = row.agentAttention else { continue }
        var visible = row
        visible.kind = .subagent(title: "\(status): \(title)", child: child, isRunning: running)
        result.append(visible)
        continue
      case let .error(message, limited, _):
        if !limited && CoordinatorReceipt.clientCancelled(message) { continue }
      case let .tool(title, detail, symbol, status):
        if symbol == "terminal" && status == .completed { successfulCommands.insert(title) }
        if status == .failed {
          if symbol == "terminal" && successfulCommands.contains(title) { continue }
        } else if symbol != "pencil" && !["Tool: apply_patch", "Tool: request_user_input"].contains(detail ?? "") {
          continue
        }
      case .user, .assistant: successfulCommands.removeAll(keepingCapacity: true)
      default: break
      }
      result.append(row)
    }
    return result.reversed()
  }

  /// The rows the chat shows. Turns are the rows after each of your messages.
  /// `isRunning` keeps the last turn open as the running one; a turn waiting on
  /// your approval or answer counts as running too. `expandedFolds` holds the
  /// fold row ids the person opened.
  public static func rows(
    _ rows: [TranscriptRow],
    detail: TimelineDetail,
    isRunning: Bool,
    expandedFolds: Set<String> = [],
    coordinator: Bool = false
  ) -> [TranscriptRow] {
    guard detail != .verbose else { return rows }
    let rows = coordinator && detail == .concise ? CoordinatorReceipt.visible(rows) : rows
    var segments: [[TranscriptRow]] = [[]]
    for row in rows {
      if row.isUser { segments.append([row]) } else { segments[segments.count - 1].append(row) }
    }
    var result: [TranscriptRow] = []
    for (index, segment) in segments.enumerated() {
      // Only the last turn runs; right after you send, the earlier turn is done.
      let running = isRunning && index == segments.count - 1
      let active = running || segment.contains(where: \.awaitsAnswer)
      result += fold(segment, detail: detail, active: active, running: running, expandedFolds: expandedFolds)
    }
    return result
  }

  /// The id of the fold row that stands for the turn starting at `firstRow`,
  /// or, for a turn still in progress, for the steps starting at `firstRow`.
  /// A fold in progress has its own id, so one opened while the turn runs is
  /// not open once the turn settles: the settled fold starts closed.
  public static func foldId(for firstRow: TranscriptRow?, inProgress: Bool = false) -> String {
    (inProgress ? "fold-live:" : "fold:") + (firstRow?.id ?? "head")
  }

  static func fold(
    _ segment: [TranscriptRow],
    detail: TimelineDetail,
    active: Bool,
    running: Bool,
    expandedFolds: Set<String>
  ) -> [TranscriptRow] {
    if active || detail == .concise {
      return foldStepRuns(segment, running: running, expandedFolds: expandedFolds,
                          concise: detail == .concise, active: active)
    }
    let rows = segment
    let lastReply = rows.lastIndex { row in
      if case let .assistant(markdown, _) = row.kind { !markdown.isEmpty } else { false }
    }
    func isStep(_ row: TranscriptRow, at index: Int) -> Bool {
      switch row.kind {
      case .reasoning, .tool: true
      // An agent still at work stays visible: its row links to the worker.
      case let .subagent(_, _, isRunning): !isRunning
      case .assistant: index != lastReply
      default: false
      }
    }
    let steps = rows.enumerated().filter { isStep($0.element, at: $0.offset) }.map(\.element)
    let stepIds = Set(steps.map(\.id))
    guard !steps.isEmpty, let firstStep = rows.firstIndex(where: { stepIds.contains($0.id) }) else {
      return rows
    }
    let id = foldId(for: segment.first, inProgress: active)
    let expanded = expandedFolds.contains(id)
    let foldRow = TranscriptRow(id: id, kind: .fold(
      label: running ? "Working" : "Worked",
      summary: summary(of: steps),
      failures: steps.count(where: \.isFailedTool),
      expanded: expanded,
      running: running
    ))
    if expanded {
      var opened = rows
      opened.insert(foldRow, at: firstStep)
      return opened
    }
    var folded = rows.filter { !stepIds.contains($0.id) }
    let at = rows[..<firstStep].count { !stepIds.contains($0.id) }
    folded.insert(foldRow, at: at)
    return folded
  }

  /// Folded steps on a turn still in progress (running, or waiting on you):
  /// notes and requests stay; each run of two or more steps folds into one
  /// row, and the run the turn is still working on is the live row. A failed
  /// step stays on its own only while it is the turn's latest row: once the
  /// agent has moved on, it folds with the steps around it and the fold
  /// counts it. The rule is docs/transcript-detail.md.
  static func foldStepRuns(_ segment: [TranscriptRow], running: Bool, expandedFolds: Set<String>, concise: Bool, active: Bool) -> [TranscriptRow] {
    var result: [TranscriptRow] = []
    var run: [TranscriptRow] = []
    func flush(trailing: Bool) {
      defer { run = [] }
      guard let first = run.first else { return }
      let live = running && trailing
      if !concise, run.count == 1, !live {
        result.append(first)
        return
      }
      let anchor = concise && result.count == 1 && result.first?.isUser == true ? result.first : first
      let id = foldId(for: anchor, inProgress: active)
      let expanded = expandedFolds.contains(id)
      result.append(TranscriptRow(id: id, kind: .fold(
        label: live ? "Working" : "Worked",
        summary: summary(of: run),
        failures: run.count(where: \.isFailedTool),
        expanded: expanded,
        running: live
      )))
      if expanded { result += run }
    }
    for (index, row) in segment.enumerated() {
      if concise {
        if row.isReasoning { continue }
        if case let .assistant(text, false) = row.kind, text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
        if row.isConciseBoundary {
          flush(trailing: false)
          result.append(row)
          continue
        }
      }
      let latest = index == segment.count - 1
      if row.isFoldableStep || (!concise && row.isFailedTool && !latest) {
        run.append(row)
      } else {
        flush(trailing: false)
        result.append(row)
      }
    }
    flush(trailing: true)
    return result
  }

  /// "Ran 3 commands · Edited 1 file · 2 searches · 1 agent", or nil for thoughts and notes alone.
  static func summary(of steps: [TranscriptRow]) -> String? {
    var commands = 0, edits = 0, searches = 0, tools = 0, agents = 0
    for step in steps {
      switch step.kind {
      case let .tool(_, _, symbol, _):
        switch symbol {
        case "terminal": commands += 1
        case "pencil": edits += 1
        case "magnifyingglass", "globe": searches += 1
        default: tools += 1
        }
      case .subagent: agents += 1
      default: break
      }
    }
    func plural(_ count: Int, _ one: String, _ many: String) -> String { count == 1 ? "1 \(one)" : "\(count) \(many)" }
    var parts: [String] = []
    if commands > 0 { parts.append("Ran " + plural(commands, "command", "commands")) }
    if edits > 0 { parts.append("Edited " + plural(edits, "file", "files")) }
    if searches > 0 { parts.append(plural(searches, "search", "searches")) }
    if tools > 0 { parts.append(plural(tools, "tool call", "tool calls")) }
    if agents > 0 { parts.append(plural(agents, "agent", "agents")) }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }
}

extension TranscriptRow {
  var isUser: Bool { if case .user = kind { true } else { false } }
  var isAssistant: Bool { if case .assistant = kind { true } else { false } }
  var isConciseBoundary: Bool {
    switch kind {
    case .subagent, .tool(_, _, "pencil", _): return true
    case let .tool(_, detail?, "wrench.and.screwdriver", _):
      guard detail.hasPrefix(ToolPresentation.toolLinePrefix) else { return false }
      let name = String(detail.dropFirst(ToolPresentation.toolLinePrefix.count))
      return ["studio_thread_send", "studio_thread_launch", "studio_thread_create", "delegate_task", "request_user_input", "apply_patch"].contains(name)
    default: return false
    }
  }
  var isReasoning: Bool { if case .reasoning = kind { true } else { false } }
  /// Thinking, a tool call, a command or a finished agent that did not fail.
  /// An agent still at work stays visible: its row links to the worker.
  var isFoldableStep: Bool {
    switch kind {
    case .reasoning: true
    case let .subagent(_, _, isRunning): !isRunning
    case let .tool(_, _, _, status): status != .failed
    default: false
    }
  }
  var isFailedTool: Bool { if case .tool(_, _, _, .failed) = kind { true } else { false } }
  /// An approval, question or access request still waiting for the person.
  var awaitsAnswer: Bool {
    switch kind {
    case .approval(_, _, resolved: false, _, _), .question(_, _, resolved: false): true
    case let .access(request): request.awaitsAnswerHere
    default: false
    }
  }
}
