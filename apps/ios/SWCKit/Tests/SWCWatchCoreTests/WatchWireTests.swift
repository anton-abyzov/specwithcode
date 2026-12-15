import Foundation
import Testing
@testable import SWCWatchCore

@Suite struct WatchWireTests {
  let thread = WatchTarget(kind: .thread, environmentId: "env-1", itemId: "t-1")

  @Test func questionChoicesUseWireValuesAndRequireAllAnswers() throws {
    let single = WatchQuestion(id: "mode", header: "Export", question: "Which format?", options: [
      .init(label: "Portable document", description: "Share a PDF.", value: "pdf")
    ], allowCustomAnswer: false)
    let multi = WatchQuestion(id: "pages", header: "Pages", question: "Which pages?", multiSelect: true, required: false)
    let card = WatchApproval(requestId: "request", title: "Question", summary: "", details: "", choices: [], questions: [single, multi])
    let answers: [String: WatchAnswer] = ["mode": .text("pdf"), "pages": .choices([])]
    #expect(card.accepts(answers))
    #expect(!card.accepts(["mode": .text("Portable document"), "pages": .choices([])]))
    #expect(!card.accepts(["mode": .text("pdf")]))
    let target = WatchTarget(kind: .thread, environmentId: "m1", itemId: "thread")
    let command = WatchCommand.answerQuestions(requestId: card.requestId, answers: answers, in: target)
    #expect(WatchCoding.decode(WatchCommand.self, from: WatchCoding.encode(command)) == command)
  }

  @Test func onlyAnOptionalMultiSelectOpensWithItsRecommendedOptionsTicked() {
    let options: [WatchQuestion.Option] = [
      .init(label: "Alpha", description: "Reachable.", value: "a", recommended: true),
      .init(label: "Beta", description: "Reachable.", recommended: true),
      .init(label: "Gamma", description: "Stays off."),
    ]
    let optional = WatchQuestion(id: "q", header: "", question: "Which?", options: options, multiSelect: true, required: false)
    #expect(optional.openingChoices == ["a", "Beta"])
    // Recommended is only a label on every other card: a first tap ticks what was tapped.
    #expect(WatchQuestion(id: "q", header: "", question: "Which?", options: options, multiSelect: true).openingChoices.isEmpty)
    #expect(WatchQuestion(id: "q", header: "", question: "Which?", options: options, multiSelect: true, required: true).openingChoices.isEmpty)
    #expect(WatchQuestion(id: "q", header: "", question: "Which?", options: options, required: false).openingChoices.isEmpty)
  }

  @Test func commandsSurviveCoding() {
    let commands: [WatchCommand] = [
      .snapshot, .open(thread), .close(thread), .say(text: "Ship it", to: thread, spoken: true),
      .answer(requestId: "req-1", decision: "approve", in: thread),
    ]
    for command in commands {
      #expect(WatchCoding.decode(WatchCommand.self, from: WatchCoding.encode(command)) == command)
    }
  }

  @Test func snapshotKeepsDatesToTheSecond() {
    let row = WatchThread(target: thread, title: "Release", subtitle: "App · M5", needsYou: true, working: false, updatedAt: Date(timeIntervalSince1970: 1_800_000_000))
    let snapshot = WatchSnapshot(machinesOnline: 1, machinesTotal: 2, needsYou: [row], recent: [row])
    let back = WatchCoding.decode(WatchPush.self, from: WatchCoding.encode(WatchPush.snapshot(snapshot)))
    #expect(back == .snapshot(snapshot))
  }

  @Test func garbageDecodesToNil() {
    #expect(WatchCoding.decode(WatchCommand.self, from: Data("nope".utf8)) == nil)
  }

  @Test func emptyReasonSaysWhy() {
    #expect(WatchSnapshot().emptyReason == "Add a computer in Persi on your iPhone.")
    #expect(WatchSnapshot(signedOut: true).emptyReason == "Sign in to Persi on your iPhone.")
    #expect(WatchSnapshot(machinesTotal: 1, signedOut: true).emptyReason == "Your computer is offline.", "Paired by link, no Connect")
    #expect(WatchSnapshot(machinesTotal: 1).emptyReason == "Your computer is offline.")
    #expect(WatchSnapshot(machinesTotal: 2).emptyReason == "Your computers are offline.")
    #expect(WatchSnapshot(machinesOnline: 1, machinesTotal: 1).emptyReason == "No project to talk to yet.")
    #expect(WatchSnapshot(isLoading: true).emptyReason == "Loading from iPhone…")
    let percy = WatchCoordinator(target: WatchTarget(kind: .aide, environmentId: "e", itemId: "p"), title: "Persi", machine: "M5", online: true)
    #expect(WatchSnapshot(machinesOnline: 1, machinesTotal: 1, coordinators: [percy]).emptyReason == nil)
  }

  @Test func capMarksTheCut() {
    #expect(WatchText.cap("  short  ", 10) == "short")
    #expect(WatchText.cap("abcdefghij", 5) == "abcd…")
    #expect(WatchText.cap(String(repeating: "a", count: 5_000), WatchLimits.reply).count == WatchLimits.reply)
  }

  @Test func plainTextDropsMarkdown() {
    let markdown = """
    ## Done

    The **build** passed, see [the run](https://example.com/run/1) and `make test`.

    ```sh
    make test
    ```

    - one
    - two
    """
    #expect(WatchText.plain(markdown: markdown) == "Done\n\nThe build passed, see the run and make test.\n\n(code block)\n\n• one\n• two")
  }

  @Test func plainTextKeepsBracketsThatAreNotLinks() {
    #expect(WatchText.plain(markdown: "array[0] is [x] done") == "array[0] is [x] done")
    #expect(WatchText.plain(markdown: "![shot](a.png) after") == "shot after")
  }

  @Test func firstLineSkipsBlankLines() {
    #expect(WatchText.firstLine("\n\n  git push origin HEAD \nmore") == "git push origin HEAD")
    #expect(WatchText.firstLine("") == "")
  }

  @Test func aSayFromAnOlderWatchWithoutAnIdStillDecodes() throws {
    let thread = WatchTarget(kind: .thread, environmentId: "e", itemId: "t")
    let old = Data(#"{"say":{"text":"hi","to":\#(String(data: WatchCoding.encode(thread), encoding: .utf8)!),"spoken":false}}"#.utf8)
    #expect(WatchCoding.decode(WatchCommand.self, from: old) == .say(text: "hi", to: thread, spoken: false))
    let push = WatchPush.closed(thread)
    #expect(WatchCoding.decode(WatchPush.self, from: WatchCoding.encode(push)) == push)
  }

  @Test func bracketsThatAreNotLinksDoNotStopLinkFlattening() {
    #expect(WatchText.plain(markdown: "Use [] or array[0], then see [the docs](https://example.com/d).") == "Use [] or array[0], then see the docs.")
  }
}
