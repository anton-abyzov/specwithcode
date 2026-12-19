import Foundation
import SWCWire

/// Maps a thread projection to the rows and composer state a `ChatSession` shows.
public enum TranscriptMapper {
  /// Rows in timeline order, then messages waiting in the queue. Item types
  /// this build does not know are skipped. `machineLabel` names a machine by
  /// its environment id, for routed messages that carry one.
  public static func rows(for projection: ThreadProjection, environmentId: String, machineLabel: ((String) -> String)? = nil) -> [TranscriptRow] {
    let requests = Dictionary(projection.runtimeRequests.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    let messages = Dictionary(projection.messages.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    let byRun = Dictionary(projection.runs.map { ($0.id, $0.userMessageId) }, uniquingKeysWith: { _, last in last })
    let timeline = projection.visibleTurnItems
      .sorted { $0.position < $1.position }
      .compactMap { row in
        var item = row.item
        if case var .userMessage(input) = item.content, input.senderThreadId == nil {
          input.senderThreadId = messages[input.messageId]?.senderThreadId
          item.content = .userMessage(input)
        }
        return kind(for: item, requests: requests, environmentId: environmentId, machineLabel: machineLabel).map { kind in
          var result = TranscriptRow(id: row.id, kind: placed(kind, visibility: row.visibility))
          switch row.item.content {
          case let .userInputRequest(request): result.questions = request.questions
          case let .assistantMessage(reply) where !reply.streaming && reply.attachments?.isEmpty != false &&
            (CoordinatorReceipt.clientCancelled(reply.text) || CoordinatorReceipt.routineStatus(reply.text)):
            result.coordinatorReceipt = .hidden
          case .subagent:
            if row.item.status == .failed { result.agentAttention = "Failed" }
            if row.item.status == .waiting { result.agentAttention = "Waiting" }
          case let .notification(note):
            // A run can also emit unrelated failures. Only recover the receiver's own frame.
            if note.outcome == .updated, note.summary.hasPrefix("From "), note.summary.contains("'s coordinator: "),
               let run = row.item.runId, let id = byRun[run], id.hasPrefix("coordinator-message:"),
               let record = messages[id], record.notification?.summary == nil || record.notification?.summary == note.summary,
               record.text.hasPrefix("Message from ") {
              result.coordinatorReceipt = CoordinatorReceipt.message(id: id, author: record.createdBy, text: record.text, notification: note)
            } else {
              result.coordinatorReceipt = CoordinatorReceipt.classify(note.summary, outcome: note.outcome)
            }
          case let .systemNotice(note):
            result.coordinatorReceipt = CoordinatorReceipt.classify(note.message)
          case let .userMessage(message):
            let record = messages[message.messageId]
            let author = message.createdBy == .user ? record?.createdBy ?? .user : message.createdBy
            result.coordinatorReceipt = CoordinatorReceipt.input(
              id: message.messageId, author: author, text: message.text, notification: record?.notification)
          case let .commandExecution(command) where row.item.status == .completed && !result.isFailedTool:
            if command.input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
               (command.output ?? "").isEmpty, command.outputOmitted != true {
              result.coordinatorReceipt = .hidden
            }
          case let .dynamicTool(tool) where row.item.status == .completed && !result.isFailedTool:
            let name = tool.toolName ?? row.item.title ?? row.item.toolSource?.name ?? ""
            if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
               tool.input == .null, tool.output == nil, tool.outputOmitted != true, tool.viewedImagePath == nil {
              result.coordinatorReceipt = .hidden
            }
          default: break
          }
          return result
        }
      }
    return timeline + queuedRows(projection, messages: messages, machineLabel: machineLabel)
  }

  /// Messages you queued behind the active run. They have no turn item until
  /// their run starts, so they come from the runs and messages, in queue order,
  /// as the web client lists them. Automatic notification runs are left out.
  static func queuedRows(_ projection: ThreadProjection, messages: [String: ConversationMessage], machineLabel: ((String) -> String)? = nil) -> [TranscriptRow] {
    let inTimeline = Set(userMessages(projection).map(\.messageId))
    return projection.runs
      .filter { $0.status == .queued && !inTimeline.contains($0.userMessageId) }
      .sorted { ($0.queuePosition ?? $0.ordinal, $0.ordinal) < ($1.queuePosition ?? $1.ordinal, $1.ordinal) }
      .compactMap { run -> TranscriptRow? in
        let message = messages[run.userMessageId]
        if message?.notification != nil { return nil }
        let text = message.map { RoutedMessageDisplay.text($0.text, messageId: $0.id, createdBy: $0.createdBy, senderThreadId: $0.senderThreadId, machineLabel: machineLabel) } ?? "Queued message"
        var row = TranscriptRow(id: "queued:\(run.id)", kind: .user(text: text, state: run.queueHeld == true ? .held : .queued, attachments: (message?.attachments ?? []).map(TranscriptAttachment.init)))
        if let message {
          row.coordinatorReceipt = CoordinatorReceipt.input(id: message.id, author: message.createdBy, text: message.text, notification: nil)
        }
        return row
      }
  }

  /// Marks an access request that came from another thread (inherited from a
  /// fork, or synthetic) so it is not answered here, as the web client does.
  static func placed(_ kind: TranscriptRow.Kind, visibility: TurnItemVisibility) -> TranscriptRow.Kind {
    guard case var .access(request) = kind, visibility != .local else { return kind }
    request.isInherited = true
    return .access(request)
  }

  /// Whole seconds a settled thought took; nil while streaming or unmeasured (replayed items).
  static func thoughtSeconds(_ item: TurnItem) -> Int? {
    guard let startedAt = item.startedAt, let completedAt = item.completedAt else { return nil }
    let seconds = Int(completedAt.timeIntervalSince(startedAt).rounded())
    return seconds >= 1 ? seconds : nil
  }

  public static func kind(for item: TurnItem, requests: [String: RuntimeRequest] = [:], environmentId: String, machineLabel: ((String) -> String)? = nil) -> TranscriptRow.Kind? {
    switch item.content {
    case let .userMessage(message):
      let text = RoutedMessageDisplay.text(message.text, messageId: message.messageId, createdBy: message.createdBy, senderThreadId: message.senderThreadId, machineLabel: machineLabel)
      return .user(text: text, attachments: message.attachments.map(TranscriptAttachment.init))

    case let .assistantMessage(message):
      return .assistant(markdown: message.text, streaming: message.streaming)

    case let .reasoning(reasoning):
      if reasoning.text.isEmpty, !reasoning.streaming { return nil }
      return .reasoning(text: reasoning.text, streaming: reasoning.streaming, seconds: thoughtSeconds(item))

    case let .commandExecution(command):
      let failed = command.outputIndicatesFailure == true || (command.exitCode.map { $0 != 0 } ?? false)
      return .tool(title: "Ran \(firstLine(command.input))", detail: detail(command.output), symbol: "terminal", status: toolStatus(item.status, failed: failed))

    case let .fileChange(change):
      let count = change.changes?.count ?? 0
      let title = count > 1 ? "Edited \(count) files" : "Edited \(fileName(change.fileName))"
      return .tool(title: title, detail: lineCounts(additions: change.additions, deletions: change.deletions), symbol: "pencil", status: toolStatus(item.status))

    case let .fileSearch(search):
      let title = search.pattern.map { "Searched for \(firstLine($0))" } ?? "Searched files"
      let detail = search.results.map { $0.count == 1 ? "1 result" : "\($0.count) results" }
      return .tool(title: title, detail: detail, symbol: "magnifyingglass", status: toolStatus(item.status))

    case let .webSearch(search):
      let title = search.patterns?.first.map { "Searched the web for \(firstLine($0))" } ?? "Searched the web"
      let detail = search.results.map { $0.count == 1 ? "1 result" : "\($0.count) results" }
      return .tool(title: title, detail: detail, symbol: "globe", status: toolStatus(item.status))

    case let .dynamicTool(tool):
      let name = tool.toolName ?? item.title ?? item.toolSource?.name ?? "Tool"
      let presentation = ToolPresentation(name: name, output: tool.output, failed: toolStatus(item.status) == .failed)
      return .tool(title: presentation.title, detail: presentation.detail, symbol: "wrench.and.screwdriver", status: toolStatus(item.status, failed: presentation.failed))

    case let .todoList(list):
      return .plan(steps: list.steps.map(todoStep))

    case let .proposedPlan(plan):
      return .proposedPlan(markdown: plan.markdown)

    case let .approvalRequest(request):
      let resolved = requests[request.requestId].map { !$0.isPending } ?? !item.isInFlight
      return .approval(requestId: request.requestId, prompt: request.prompt ?? approvalPrompt(request.requestKind, appName: request.appName), resolved: resolved, kind: request.requestKind.rawValue, options: (request.options ?? []).compactMap(approvalChoice))

    case let .userInputRequest(request):
      let resolved = requests[request.requestId].map { !$0.isPending } ?? (request.isAnswered || !item.isInFlight)
      let prompt = request.questions.map(\.question).filter { !$0.isEmpty }.joined(separator: "\n")
      return .question(requestId: request.requestId, prompt: prompt.isEmpty ? "A question is waiting for your answer." : prompt, resolved: resolved)

    case let .accessRequest(request):
      return .access(accessRow(request, item: item))

    case let .subagent(subagent):
      let title = item.title ?? firstLine(subagent.prompt)
      return .subagent(title: title.isEmpty ? "Subagent" : title, child: subagent.childThreadId.map { ThreadRef(environmentId: environmentId, threadId: $0) }, isRunning: item.isInFlight)

    case let .error(report):
      let failure = report.failure
      return .error(message: failure.message.isEmpty ? "Something went wrong." : failure.message,
                    isUsageLimit: failure.failureClass == .usageLimit || failure.code == "usage_limit",
                    resetAt: failure.resetAt)

    case let .systemNotice(notice):
      return .notice(text: notice.message)

    case let .notification(notification):
      return .notice(text: notification.summary)

    case let .secretRequest(request):
      return .notice(text: secretNotice(request))

    case .unknown:
      return nil
    }
  }

  /// The phone cannot take a secret, so a request shows as a notice: where to
  /// answer it while it waits, otherwise how it was answered.
  static func secretNotice(_ request: TurnItem.SecretRequest) -> String {
    let trimmed = request.label.trimmingCharacters(in: .whitespacesAndNewlines)
    let label = trimmed.isEmpty ? "a secret" : trimmed
    let outcome: String
    switch request.secretStatus.known {
    case .pending: return "Waiting for \(label). Enter it on your computer or the desktop app."
    case .saved: outcome = "Saved securely and kept private"
    case .declined: outcome = "Declined"
    // Cancelled, or a status this build does not know: nothing left to answer.
    case .cancelled, nil: outcome = "Request ended"
    }
    return "\(trimmed.isEmpty ? "Secret" : trimmed): \(outcome)"
  }

  /// A run holds the thread now.
  public static func isRunning(_ projection: ThreadProjection) -> Bool {
    projection.activeRun != nil
  }

  /// The latest run's predicted next prompt, once that run has completed,
  /// as the machine's Suggested prompts setting allows.
  public static func promptSuggestion(_ projection: ThreadProjection, mode: String = "all") -> String? {
    promptSuggestion(for: projection.latestRun, mode: mode)
  }

  static func promptSuggestion(for run: Run?, mode: String) -> String? {
    guard mode != "off", let run, run.status == .completed else { return nil }
    if mode == "native", run.promptSuggestion?.source == "generated" { return nil }
    let text = run.promptSuggestion?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return text.isEmpty ? nil : text
  }

  public static func queuedCount(_ projection: ThreadProjection) -> Int {
    projection.runs.filter { $0.status == .queued }.count
  }

  /// Progress of the current todo list: the newest one not superseded.
  public static func planProgress(_ projection: ThreadProjection) -> PlanProgress? {
    for plan in projection.plans.reversed() where plan.status != .superseded {
      if case let .todoList(steps, _) = plan.content, !steps.isEmpty {
        return PlanProgress(completed: steps.filter { $0.status == .completed }.count, total: steps.count)
      }
    }
    return nil
  }

  /// User message item ids, for matching optimistic rows to their echo.
  static func userMessages(_ projection: ThreadProjection) -> [(id: String, messageId: String, text: String)] {
    projection.turnItems.compactMap { item in
      guard case let .userMessage(message) = item.content else { return nil }
      return (item.id, message.messageId, message.text)
    }
  }

  /// Every user message the machine holds: timeline items, then messages that
  /// have none yet (queued ones). Ids of the latter are prefixed so the two
  /// kinds never collide.
  static func receivedUserMessages(_ projection: ThreadProjection) -> [(id: String, messageId: String, text: String)] {
    let items = userMessages(projection)
    let inTimeline = Set(items.map(\.messageId))
    let waiting = projection.messages
      .filter { $0.role == .user && !inTimeline.contains($0.id) }
      .map { (id: "message:\($0.id)", messageId: $0.id, text: $0.text) }
    return items + waiting
  }

  // MARK: - Helpers

  static func todoStep(_ step: PlanStep) -> TodoStep {
    let status: TodoStep.Status = switch step.status.known {
    case .completed: .completed
    case .running: .running
    default: .pending
    }
    return TodoStep(id: step.id, text: step.text, status: status)
  }

  static func toolStatus(_ status: TurnItemStatus, failed: Bool = false) -> ToolStatus {
    switch status.known {
    case .pending, .running, .waiting: .running
    case .failed, .cancelled, .interrupted: .failed
    default: failed ? .failed : .completed
    }
  }

  static func approvalChoice(_ option: ApprovalOption) -> ApprovalChoice? {
    let decision: ApprovalDecision? = switch option.decision {
    case .accept: .approve
    case .acceptForSession: .approveForSession
    case .acceptAlways: .approveAlways
    case .decline: .deny
    case .cancel: .cancel
    // A choice this version does not know is left out rather than sent as another.
    default: nil
    }
    return decision.map { ApprovalChoice(decision: $0, label: option.label, warning: option.warning) }
  }

  static func accessRow(_ request: TurnItem.AccessRequest, item: TurnItem) -> AccessRequestRow {
    let subjects = request.subjects.map { subject in
      AccessRequestRow.Subject(
        kind: subject.kind.rawValue,
        key: subject.key,
        label: subject.label,
        detail: subject.detail,
        hostLabel: subject.hostLabel,
        platform: subject.platform,
        iconPNG: subject.icon.flatMap { $0.mimeType == "image/png" ? $0.pngData : nil }
      )
    }
    return AccessRequestRow(threadId: item.threadId, itemId: item.id, title: request.accessTitle, reason: request.reason, subjects: subjects, state: accessState(request))
  }

  static func accessState(_ request: TurnItem.AccessRequest) -> AccessRequestRow.State {
    switch request.accessStatus.known {
    case .pending: .pending
    case .allowed: request.accessScope == .machine ? .allowedOnMachine : .allowedInThread
    case .denied: .denied
    // Cancelled, or a status this build does not know: nothing left to answer.
    case .cancelled, nil: .ended
    }
  }

  static func approvalPrompt(_ kind: RuntimeRequestKind, appName: String?) -> String {
    switch kind.known {
    case .command: "Allow this command?"
    case .fileRead: "Allow reading these files?"
    case .fileChange: "Allow these file changes?"
    case .mcpElicitation: appName.map { "\($0) is asking for input." } ?? "A tool is asking for input."
    case .dynamicToolCall: "Allow this tool call?"
    default: "Allow this action?"
    }
  }

  static func lineCounts(additions: Int?, deletions: Int?) -> String? {
    switch (additions, deletions) {
    case (nil, nil): nil
    case let (a, d): "+\(a ?? 0) −\(d ?? 0)"
    }
  }

  static func fileName(_ path: String) -> String {
    let name = (path as NSString).lastPathComponent
    return name.isEmpty ? path : name
  }

  static func firstLine(_ text: String) -> String {
    let line = text.split(whereSeparator: \.isNewline).first.map(String.init) ?? text
    let trimmed = line.trimmingCharacters(in: .whitespaces)
    return trimmed.count > 200 ? String(trimmed.prefix(200)) + "…" : trimmed
  }

  static func detail(_ output: String?) -> String? {
    guard let output else { return nil }
    let trimmed = output.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let limit = 2_000
    return trimmed.count > limit ? "…" + String(trimmed.suffix(limit)) : trimmed
  }
}
