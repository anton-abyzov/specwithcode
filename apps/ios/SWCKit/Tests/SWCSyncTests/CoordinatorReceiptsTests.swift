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
