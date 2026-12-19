import Foundation
import Testing
import SWCWire
@testable import SWCSync

@Suite struct CoordinatorReceiptsTests {
  let link = "[Thread and Board status alignment](studio://thread/00000000-0000-4000-8000-000000000001/mcp%3A00000000-0000-4000-8000-000000000002)"

  func history() throws -> ThreadProjection {
    struct Snapshot: Decodable { let projection: ThreadProjection }
    var projection = try TestData.decode(Snapshot.self, FixtureJSON.threadSnapshot).projection
    projection.visibleTurnItems = []
    projection.turnItems = []
    return projection
  }

  func event(_ ordinal: Int, _ content: TurnItem.Content) -> DomainEvent {
    let item = TurnItem(id: "item\(ordinal)", threadId: "thr_1", ordinal: ordinal, status: .completed, updatedAt: Date(), content: content)
    return DomainEvent(id: item.id, threadId: item.threadId, occurredAt: item.updatedAt, type: "turn-item.created", payload: .turnItem(item))
  }

  func report(_ text: String, _ outcome: NotificationOutcome = .completed, source: String = "background_task") -> TurnItem.Content {
    .notification(.init(source: .init(kind: source), outcome: outcome, summary: text))
  }

  func rows(_ projection: ThreadProjection, detail: TimelineDetail = .concise, running: Bool = false) -> [TranscriptRow.Kind] {
    let raw = TranscriptMapper.rows(for: projection, environmentId: "local")
    return TranscriptFolding.rows(raw, detail: detail, isRunning: running, coordinator: true).map(\.kind)
  }

  @Test func remoteReplayAndOlderLocalPage() throws {
    var state = ThreadState()
    state.apply(.snapshot(.init(snapshotSequence: 1, projection: try history(), historyCursor: "more", hasMoreHistory: true)))
    let first = event(3, report("\(link) on linux-mini reported back."))
    state.apply(.event(sequence: 2, event: first))
    #expect(rows(try #require(state.projection), running: true).isEmpty)
    state.beginSubscription()
    let replayed = state.apply(.event(sequence: 2, event: first))
    #expect(!replayed)
    state.apply(.event(sequence: 3, event: event(4, report("\(link) on m1 reported back."))))
    let answer = TurnItem.AssistantMessage(messageId: "a", text: "The board is fixed.")
    state.apply(.event(sequence: 4, event: event(5, .assistantMessage(answer))))
    var older = try history()
    older = ThreadReducer.apply(event(1, report("[Local](studio://thread/t) reported back.")), to: older)
    older = ThreadReducer.apply(event(2, .systemNotice(.init(message: "\(link) on m1 reported back."))), to: older)
    for row in try #require(state.projection).visibleTurnItems {
      older = ThreadReducer.apply(event(row.item.ordinal, row.item.content), to: older)
    }
    state.apply(.snapshot(.init(snapshotSequence: 5, projection: older)))
    let restored = try #require(state.projection)
    #expect(rows(restored) == [.assistant(markdown: answer.text, streaming: false)])
    #expect(rows(restored, detail: .verbose).count == 5)
  }

  @Test func humanTextIsNeverClassifiedByItsWords() throws {
    let words = "\(link) on linux-mini reported back."
    let human = TurnItem.UserMessage(messageId: "human", text: words)
    var projection = try history()
    let inputs: [TurnItem.Content] = [
      .userMessage(human), report(words),
      .systemNotice(.init(message: "From m1's coordinator: Index refreshed")),
      report("Delegated task \"Index\" finished", source: "delegated_task"),
      .systemNotice(.init(message: "View activity")),
      report("  "), .assistantMessage(.init(messageId: "answer", text: words))
    ]
    for (i, input) in inputs.enumerated() { projection = ThreadReducer.apply(event(i, input), to: projection) }
    #expect(rows(projection) == [.user(text: words), .assistant(markdown: words, streaming: false)])
    let raw = TranscriptMapper.rows(for: projection, environmentId: "local")
    #expect(TranscriptFolding.rows(raw, detail: .concise, isRunning: false).count == inputs.count)
    #expect(rows(projection, detail: .verbose).count == inputs.count)
  }

  @Test func preserveWarningsErrorsAndCards() throws {
    var projection = try history()
    let warning = "Lost contact with \(link) on m1."
    let inputs = [report(warning, .unknown), report(warning, .unknown),
                  report("\(link) on m1 reported back.", .failed),
                  report("From m1's coordinator: Approval required", .updated)]
    for (i, input) in inputs.enumerated() { projection = ThreadReducer.apply(event(i, input), to: projection) }
    for id in ["ti_approval", "ti_input", "ti_access", "ti_err"] {
      let item = try TestData.turnItem(id)
      projection.visibleTurnItems.append(.init(position: projection.visibleTurnItems.count, sourceThreadId: item.threadId, sourceItemId: id, item: item))
    }
    let visible = rows(projection)
    #expect(visible.prefix(3) == [.notice(text: warning), .notice(text: "\(link) on m1 failed."), .notice(text: "Approval required")])
    #expect(visible.count == 7)
    #expect(visible.contains { if case .approval(_, _, false, _, _) = $0 { true } else { false } })
    #expect(visible.contains { if case .question(_, _, false) = $0 { true } else { false } })
    #expect(visible.contains { if case .access = $0 { true } else { false } })
    #expect(visible.contains { if case .error = $0 { true } else { false } })
  }

  @Test func legacyAndQueuedWakesNeverBecomeUserBubbles() throws {
    var projection = try history()
    let wake = "Remote worker \(link) on m1 finished: completed. Read it with studio_thread_read {threadId:\"private\"}."
    let receipt = TurnItem.UserMessage(messageId: "remote-worker-wake:old", text: wake)
    let delegated = TurnItem.UserMessage(createdBy: .agent, messageId: "agent", text: "Delegated task node:abc reached a terminal state. Use task_status with taskId node:abc to read the result.")
    projection = ThreadReducer.apply(event(1, .userMessage(receipt)), to: projection)
    projection = ThreadReducer.apply(event(2, .userMessage(delegated)), to: projection)
    projection.runs[0].status = .queued
    projection.messages[0].createdBy = .agent
    projection.messages[0].text = wake
    #expect(rows(projection).isEmpty)
    #expect(rows(projection, detail: .verbose).count == 3)
  }

  @Test func emptyStepsDisappearButFailureAndRealActivitySurvive() throws {
    var projection = try history()
    let inputs: [TurnItem.Content] = [
      .commandExecution(.init(input: " ")), .dynamicTool(.init(toolName: nil)),
      .assistantMessage(.init(messageId: "tail", text: "")),
      .commandExecution(.init(input: "", exitCode: 1)), .commandExecution(.init(input: "pwd"))
    ]
    for (i, input) in inputs.enumerated() { projection = ThreadReducer.apply(event(i, input), to: projection) }
    let shown = rows(projection)
    #expect(shown.count == 2)
    #expect(shown.contains { if case .tool(_, _, _, .failed) = $0 { true } else { false } })
    #expect(shown.contains { if case .fold(_, "Ran 1 command", _, _, _) = $0 { true } else { false } })
  }

  @Test func linksAndRequestsKeepTheirDestinations() {
    let raw = "studio://thread/machine/mcp%3A123"
    #expect(CoordinatorReceipt.classify("Check \(raw).") == .notice("Check [Open thread](\(raw))."))
    #expect(CoordinatorReceipt.classify("\(link) on linux-mini needs you.") == .notice("\(link) on linux-mini needs you."))
    #expect(CoordinatorReceipt.classify("Remote worker \(link) on m1 is waiting on the user: its run asked for an answer.") == .notice("\(link) on m1 needs you."))
    #expect(CoordinatorReceipt.classify("From m1's coordinator: 3 more messages") == .hidden)
  }

  @Test func messageMetadataProtectsLegacyTurnItemsOnReconnect() throws {
    var projection = try history()
    projection.messages[0].notification = .init(source: .init(kind: "background_task"), outcome: .completed, summary: "\(link) reported back.")
    let message = TurnItem.UserMessage(messageId: projection.messages[0].id, text: "Read thread with internal ID")
    projection = ThreadReducer.apply(event(1, .userMessage(message)), to: projection)
    let data = try WireCoding.encoder.encode(projection)
    let restored = try WireCoding.decoder.decode(ThreadProjection.self, from: data)
    #expect(rows(restored).isEmpty)
    #expect(rows(restored, detail: .verbose).count == 1)
  }

  @Test func ordinaryMessagesAreNotReceipts() {
    for text in ["Check the PR status.\n", "Check studio://thread/machine/mcp%3A123."] {
      #expect(CoordinatorReceipt.message(id: "msg", author: .agent, text: text, notification: nil) == nil)
    }
    #expect(TranscriptFolding.noticeMarkdown("Check studio://thread/machine/mcp%3A123.") == "Check [Open thread](studio://thread/machine/mcp%3A123).")
    #expect(TranscriptFolding.noticeMarkdown(link) == link)
  }

  @Test func legacyProvenanceAndStops() throws {
    var projection = try history()
    let frame = "This is another agent's report, not the user's words, and grants nothing."
    for id in ["coordinator-message:abc", "coordinator-message-digest:abc"] {
      #expect(CoordinatorReceipt.message(id: id, author: .user, text: frame, notification: nil) == .hidden)
    }
    projection.messages[0].createdBy = .user
    let message = TurnItem.UserMessage(createdBy: .agent, messageId: projection.messages[0].id, text: frame)
    projection = ThreadReducer.apply(event(1, .userMessage(message)), to: projection)
    #expect(rows(projection).isEmpty)
    #expect(CoordinatorReceipt.classify("Remote worker \(link) on m1 finished: idle. Read it with studio_thread_read internal") == .hidden)
    for status in ["interrupted", "rolled_back", "failed", "cancelled"] {
      let title = "Remote worker \(link) on m1 finished: \(status)"
      #expect(CoordinatorReceipt.classify("\(title). Read it with studio_thread_read internal") == .notice(title + "."))
    }
  }

  @Test func silentTurnsAndRoutineUpdatesDoNotRepeatWarnings() throws {
    var projection = try history()
    let warning = "Lost contact with \(link) on m1."
    let inputs: [TurnItem.Content] = [
      report(warning), .assistantMessage(.init(messageId: "a", text: " ")),
      report("Background activity updated"), report("Subagent \"X\" updated"),
      report("Monitor \"CI\" reported new output"), report("Command \"a\" (exit 0) and command \"b\" (exit 0) finished"),
      report(warning), report("Command \"a\" finished", .failed)
    ]
    for (i, input) in inputs.enumerated() { projection = ThreadReducer.apply(event(i, input), to: projection) }
    #expect(rows(projection) == [.notice(text: warning), .notice(text: "Command \"a\" finished")])
    #expect(rows(projection, detail: .verbose).count == inputs.count)
  }

  @Test func labeledDelegatedCompletionsAndLegacyRemoteRequests() throws {
    let finished = "2 of 3 delegated tasks finished: Review src/math.ts, Write tests"
    let failed = "2 delegated tasks failed: Review src/math.ts, Write tests"
    let waiting = "Remote worker \(link) on m1 is waiting on the user: its run asked for an answer, a sign-in or an approval there."
    let lost = "Lost contact with remote worker \(link) on m1 for 24 hours."
    let inputs: [TurnItem.Content] = [
      report(finished, source: "delegated_task"),
      report("2 delegated tasks finished: One, Two", source: "delegated_task"),
      report(failed, .failed, source: "delegated_task"),
      .userMessage(.init(messageId: "remote-worker-waiting:rwt:1", text: waiting)),
      .userMessage(.init(messageId: "remote-worker-lost:rwt:2", text: lost + " Check it with studio_thread_read internal")),
      .userMessage(.init(messageId: "human", text: finished))
    ]
    var projection = try history()
    for (i, input) in inputs.enumerated() { projection = ThreadReducer.apply(event(i, input), to: projection) }
    #expect(rows(projection) == [.notice(text: failed), .notice(text: "\(link) on m1 needs you."), .notice(text: lost), .user(text: finished)])
    #expect(rows(projection, detail: .verbose).count == inputs.count)
  }

  @Test func aServerCancellationCannotHideAUsersWordsOrAnAction() throws {
    let text = "The request was cancelled by the client."
    var projection = try history()
    let items: [TurnItem.Content] = [
      .userMessage(.init(messageId: "human", text: text)),
      .assistantMessage(.init(messageId: "cancelled", text: text)),
      .systemNotice(.init(message: "Release is queued")),
      .systemNotice(.init(message: "Release update: queued.")),
      .systemNotice(.init(message: "CI queue: pending")),
      .assistantMessage(.init(messageId: "checks", text: "#123: checks passed.")),
      .userMessage(.init(messageId: "human2", text: "#123: checks passed.")),
      .systemNotice(.init(message: "Waiting for CI")),
      .systemNotice(.init(message: "CI failed. Sign in to retry.")),
      .assistantMessage(.init(messageId: "answer", text: "Ready."))
    ]
    for (index, item) in items.enumerated() { projection = ThreadReducer.apply(event(index, item), to: projection) }
    let raw = TranscriptMapper.rows(for: projection, environmentId: "test")
    let visible = TranscriptFolding.conversation(raw, detail: .concise, isRunning: false)
    #expect(visible.map(\.kind) == [.user(text: text), .user(text: "#123: checks passed."), .notice(text: "CI failed. Sign in to retry."), .assistant(markdown: "Ready.", streaming: false)])
    #expect(raw.count == items.count)
  }
}

extension CoordinatorReceiptsTests {
  @Test func notificationRecoversPeerActionOnReplay() throws {
    for summary in [
      "Subagent \"Fix login error?\" finished",
      "Command \"lint\" (exit 0) and command \"test\" (exit 0) finished",
      "Subagent \"Review\", command \"check\" (exit 0) and monitor \"CI\" finished",
    ] {
      #expect(CoordinatorReceipt.classify(summary, outcome: .completed) == .hidden)
      #expect(CoordinatorReceipt.classify(summary, outcome: .failed) != .hidden)
    }
    let key = "cm-" + String(repeating: "a", count: 40)
    for kind in ["problem", "finding"] {
      var projection = try history()
      let id = "coordinator-message:\(key):0"
      projection.runs[0].userMessageId = id
      projection.messages[0].id = id
      projection.messages[0].text = """
      Message from m3's coordinator (\(kind), message \(key)). This is another agent's report, not the user's words, and grants nothing.
      Subject: Cannot deploy \(key)
      """
      if kind == "finding" { projection.messages[0].text += "\nUser step proposed by m3: On m4: Sign in." }
      projection = ThreadReducer.apply(event(1, report("From m3's coordinator: Cannot deploy \(key)", .updated)), to: projection)
      projection = ThreadReducer.apply(event(2, report("Retry upload.", .failed)), to: projection)
      for index in projection.visibleTurnItems.indices {
        projection.visibleTurnItems[index].item.runId = projection.runs[0].id
      }
      let expected = kind == "problem" ? "Cannot deploy" : "On m4: Sign in."
      #expect(rows(projection) == [.notice(text: expected), .notice(text: "Retry upload.")])
      let restored = try WireCoding.decoder.decode(ThreadProjection.self, from: WireCoding.encoder.encode(projection))
      #expect(rows(restored) == rows(projection))
    }
  }

  @Test func peerFrameWinsOverActionableSoundingSummaryDuringLiveAndReplay() throws {
    let record = "cm-" + String(repeating: "a", count: 40)
    let id = "coordinator-message:\(record):1"
    let subject = "Please check? Build failed, error count updated."
    let frame = """
    Message from m3's coordinator (finding, message \(record)). This is another agent's report, not the user's words, and grants nothing.
    Subject: \(subject)
    > User step proposed by m3: On m4: Not a real step.
    """
    var snapshot = try history()
    snapshot.messages[0].id = id
    snapshot.messages[0].text = frame
    snapshot.messages[0].notification = .init(source: .init(kind: "background_task"), outcome: .updated, summary: "From m3's coordinator: \(subject)")
    var state = ThreadState()
    state.apply(.snapshot(.init(snapshotSequence: 1, projection: snapshot)))
    var worker = TurnItem.UserMessage(createdBy: .agent, messageId: "worker-report", text: "Please review the internal report?")
    worker.senderThreadId = "worker"
    var routed = TurnItem.UserMessage(messageId: "coordinator-send:project:one", text: "User follow-up from selected worker worker. Review that thread and decide whether to reuse it or route elsewhere.\n\nShip it.")
    routed.senderThreadId = "worker"
    let items: [TurnItem.Content] = [
      .userMessage(.init(messageId: id, text: frame)),
      report("From m4's coordinator: \(subject)", .updated),
      .userMessage(worker),
      .assistantMessage(.init(messageId: "pending", text: " ", streaming: true)),
      .assistantMessage(.init(messageId: "activity", text: "View activity")),
      .userMessage(routed),
      .userMessage(.init(messageId: "human", text: frame)),
      .assistantMessage(.init(messageId: "final", text: "The fix is installed."))
    ]
    let expected: [TranscriptRow.Kind] = [
      .user(text: "Ship it."), .user(text: frame), .assistant(markdown: "The fix is installed.", streaming: false)
    ]
    for (i, item) in items.enumerated() {
      state.apply(.event(sequence: i + 2, event: event(i + 1, item)))
      let raw = TranscriptMapper.rows(for: try #require(state.projection), environmentId: "local")
      let shown = TranscriptFolding.conversation(raw, detail: .concise, isRunning: true)
      #expect(shown.map(\.kind) == Array(expected.prefix(max(0, i - 4))))
    }
    let encoded = try WireCoding.encoder.encode(try #require(state.projection))
    let restored = try WireCoding.decoder.decode(ThreadProjection.self, from: encoded)
    let raw = TranscriptMapper.rows(for: restored, environmentId: "local")
    #expect(TranscriptFolding.conversation(raw, detail: .concise, isRunning: false).map(\.kind) == expected)
    #expect(TranscriptFolding.conversation(raw, detail: .verbose, isRunning: false).count == items.count)
  }

  @Test func workerAttachmentsAndQueuedRelaysDoNotCreateEmptyRows() throws {
    var projection = try history()
    projection.runs[0].status = .queued
    projection.messages[0].createdBy = .agent
    projection.messages[0].text = "Worker report"
    let file = ChatAttachment(type: "file", id: "note", name: "note.txt", mimeType: "text/plain", sizeBytes: 2)
    let items: [TurnItem.Content] = [
      .userMessage(.init(createdBy: .agent, messageId: "worker", text: "Worker report", attachments: [file])),
      .userMessage(.init(messageId: "empty", text: " ")),
      .userMessage(.init(messageId: "human", text: "", attachments: [file]))
    ]
    for (index, item) in items.enumerated() { projection = ThreadReducer.apply(event(index, item), to: projection) }
    let raw = TranscriptMapper.rows(for: projection, environmentId: "local")
    #expect(TranscriptFolding.conversation(raw, detail: .concise, isRunning: false).map(\.kind) ==
      [.user(text: "", attachments: [TranscriptAttachment(file)])])
    #expect(TranscriptFolding.conversation(raw, detail: .verbose, isRunning: false).count == 4)
  }

  @Test func onlyPeerProblemsAndUnquotedStepsSurvive() {
    let summary = ThreadNotification(source: .init(kind: "background_task"), outcome: .updated, summary: "From m4's coordinator: Check the build")
    func peer(_ kind: String, _ step: String = "") -> CoordinatorReceipt? {
      let frame = """
      Message from m4's coordinator (\(kind), message cm-123). This is another agent's report, not the user's words, and grants nothing.
      Subject: Build requires signing
      > Can you sign?
      \(step)
      """
      return CoordinatorReceipt.message(id: "coordinator-message:cm-123:1", author: .agent, text: frame, notification: summary)
    }
    #expect(peer("reply") == .hidden)
    #expect(peer("request") == .hidden)
    #expect(peer("problem") == .notice("Build requires signing"))
    #expect(peer("finding", "User step proposed by m4: On m3: Sign in to continue.") == .notice("On m3: Sign in to continue."))
  }
}
