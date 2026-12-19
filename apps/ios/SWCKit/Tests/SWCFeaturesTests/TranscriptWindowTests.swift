import Testing
@testable import SWCFeatures
@testable import Weave
@testable import SWCSync

@Suite("Transcript window")
struct TranscriptWindowTests {
  private func rows(_ count: Int) -> [TranscriptRow] {
    (0..<count).map { TranscriptRow(id: "r\($0)", kind: .assistant(markdown: "Reply \($0)", streaming: false)) }
  }

  @Test func aLongTranscriptShowsOnlyItsNewestRows() {
    let all = rows(3_000)
    let window = TranscriptWindow.shown(all, limit: TranscriptWindow.step)
    #expect(window.rows.count == TranscriptWindow.step)
    #expect(window.hidden == 3_000 - TranscriptWindow.step)
    #expect(window.rows.last?.id == "r2999")
  }

  @Test func aShortTranscriptShowsEverything() {
    let window = TranscriptWindow.shown(rows(40), limit: TranscriptWindow.step)
    #expect(window.rows.count == 40)
    #expect(window.hidden == 0)
  }

  @Test func scrollingToAnEarlierRowWidensTheWindow() {
    let all = rows(1_000)
    #expect(TranscriptWindow.limit(revealing: "r100", in: all, current: 150) == 900)
    #expect(TranscriptWindow.limit(revealing: "r990", in: all, current: 150) == 150)
    #expect(TranscriptWindow.limit(revealing: "missing", in: all, current: 150) == 150)
  }

  @Test func aCollapsedReplyKeepsOnlyItsOpening() {
    let blocks = (0..<60).map { MarkdownBlock.paragraph(String(repeating: "word ", count: 40) + "\($0)") }
    let opening = MarkdownCollapse.opening(blocks, budget: MarkdownCollapse.budget)
    #expect(opening.cut)
    #expect(opening.blocks.count < 10)
    #expect(opening.blocks.reduce(0) { $0 + MarkdownCollapse.length($1) } <= MarkdownCollapse.budget)
  }

  @Test func oneHugeBlockIsShortenedAtAWordBreak() {
    let huge = MarkdownBlock.code(language: "swift", text: (0..<2_000).map { "line \($0)" }.joined(separator: "\n"))
    let opening = MarkdownCollapse.opening([huge], budget: MarkdownCollapse.budget)
    #expect(opening.cut)
    guard case let .code(_, text) = opening.blocks.first else { Issue.record("expected code"); return }
    #expect(text.count <= MarkdownCollapse.budget)
    #expect(text.hasSuffix("line \(text.split(separator: "\n").count - 1)"))
  }

  @Test func aReplyWithinTheBudgetIsWhole() {
    let blocks: [MarkdownBlock] = [.heading(level: 2, text: "Done"), .paragraph("Short."), .rule]
    let opening = MarkdownCollapse.opening(blocks, budget: MarkdownCollapse.budget)
    #expect(!opening.cut)
    #expect(opening.blocks == blocks)
  }

  // A streamed delta lands every 50 ms. Following it with a 0.2 s animation
  // restarted the animation before it ended and fought the bottom anchor.
  @Test func followingTheNewestLineNeverAnimates() {
    let follow = TranscriptTail.follow
    #expect(follow.disablesAnimations)
    #expect(follow.animation == nil)
  }

  @Test func theTailChangesWhenTheReplyGrowsOrANewRowArrives() {
    var rows = [TranscriptRow(id: "a", kind: .assistant(markdown: "Hel", streaming: true))]
    let start = TranscriptTail.signature(rows, showsTyping: false)
    #expect(TranscriptTail.signature(rows, showsTyping: false) == start)
    rows[0].kind = .assistant(markdown: "Hello", streaming: true)
    let grown = TranscriptTail.signature(rows, showsTyping: false)
    #expect(grown != start)
    rows.append(TranscriptRow(id: "t", kind: .tool(title: "Ran tests", detail: nil, symbol: "terminal", status: .running)))
    #expect(TranscriptTail.signature(rows, showsTyping: false) != grown)
    #expect(TranscriptTail.signature(rows, showsTyping: true) != TranscriptTail.signature(rows, showsTyping: false))
  }

  @MainActor @Test func modeSwitchAndReplacementSnapshotInvalidateReveal() {
    let session = ChatSession(id: .thread(.init(environmentId: "a", threadId: "t")), title: "", subtitle: "", machineLabel: "", machineOnline: true)
    session.isLoaded = true
    session.history.cursor = "held"
    let request = EarlierRequest(generation: session.historyGeneration, detail: .concise, anchor: "r1", hidden: 0)
    let initial = EarlierLoad(session: session, request: request, detail: .concise)
    #expect(initial.request == request)
    #expect(EarlierLoad(session: session, request: request, detail: .verbose).request == nil)
    session.history = HistoryPosition()
    session.history.cursor = "held"
    let reconnected = EarlierLoad(session: session, request: request, detail: .concise)
    #expect(reconnected != initial)
    #expect(reconnected.request == nil)
  }

}
