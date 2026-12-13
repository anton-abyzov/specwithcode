import Foundation
import Testing
@testable import SWCSync
import SWCWire

@MainActor
@Suite("Thread content search")
struct ThreadContentSearchTests {
  @Test func eachMachineIsAskedOnceAndItsMatchesNameItsOwnThreads() async throws {
    let tests = LiveEngineTests()
    let harness = try await tests.harness()
    defer { harness.engine.setActive(false) }
    #expect(await tests.loaded(harness))
    harness.machine.answer("orchestration.searchThreads", with: """
      {"matches":[{"threadId":"thr_9","projectId":"p1","source":"user","snippet":"Fixed the iPhone push alerts","messageCreatedAt":"2026-12-02T10:00:00.000Z"},{"threadId":"thr_8","source":"assistant"}]}
      """)
    let matches = await harness.engine.searchThreadContent("  the thread where we fixed the iPhone notifications last week.  ")
    // A malformed match is dropped; the good one keeps the answering machine.
    #expect(matches == [ThreadContentMatch(ref: ThreadRef(environmentId: tests.env, threadId: "thr_9"), snippet: "Fixed the iPhone push alerts", messageCreatedAt: ISO8601DateFormatter().date(from: "2026-12-02T10:00:00Z"))])
    let payloads = harness.machine.payloads("orchestration.searchThreads")
    #expect(payloads.count == 1)
    #expect(payloads.first?["query"]?.stringValue == "the thread where we fixed the iPhone notifications last week.")
  }

  @Test func shortOrOversizedQueriesKeepTheServerBounds() {
    #expect(ThreadContentMatch.query(" a ") == nil)
    #expect(ThreadContentMatch.query("ci") == "ci")
    #expect(ThreadContentMatch.query(String(repeating: "x", count: 250))?.count == 200)
  }

  @Test func aMachineWithoutTheMethodAddsNothing() async throws {
    let tests = LiveEngineTests()
    let harness = try await tests.harness()
    defer { harness.engine.setActive(false) }
    #expect(await tests.loaded(harness))
    harness.machine.fail("orchestration.searchThreads", with: #"{"_tag":"RpcUnknownMethod","message":"Unknown method"}"#)
    #expect(await harness.engine.searchThreadContent("iphone notifications").isEmpty)
  }

  @Test func theMethodTagMatchesTheServer() {
    #expect(RpcMethod.orchestrationSearchThreads.rawValue == "orchestration.searchThreads")
    #expect(!RpcMethod.orchestrationSearchThreads.isStream)
  }
}
