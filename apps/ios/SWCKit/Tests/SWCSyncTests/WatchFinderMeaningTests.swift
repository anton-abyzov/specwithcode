import Foundation
import Testing
import SWCWatchCore
@testable import SWCSync

/// The watch's thread finder searches as the phone's finders do (1702 T-03).
@MainActor @Suite struct WatchFinderMeaningTests {
  func make() async -> (AppModel, WatchBridge) {
    let engine = FixtureEngine(scenario: .default)
    engine.latency = .milliseconds(5)
    let model = AppModel(engine: engine, defaults: UserDefaults(suiteName: "watch-finder-\(UUID().uuidString)")!)
    for _ in 0..<200 where model.isLoading { try? await Task.sleep(for: .milliseconds(5)) }
    return (model, WatchBridge(model: model))
  }

  func ids(_ reply: WatchReply) -> [String] { reply.matches?.map(\.target.itemId) ?? [] }

  @Test func aSpokenSentenceFindsAThreadByWhatWasSaidInIt() async throws {
    let (_, bridge) = await make()
    // "Polish onboarding screens" shares no word with the query; its message
    // on the machine talks about the iPhone push notification prompt.
    let reply = await bridge.handle(.findThreads("the thread where we moved the iPhone push alerts"))
    #expect(reply.ok)
    #expect(ids(reply).first == "t-onboarding")
    // Before this change the watch matched exact title words only.
    #expect(!ids(reply).contains("t-release"))
  }

  @Test func exactTitleMatchesStayFirstAndOpenTheirOwnMachine() async throws {
    let (model, bridge) = await make()
    let reply = await bridge.handle(.findThreads("Release"))
    let release = try #require((model.threadsByProject.values.flatMap(\.self) + model.recentThreads).first { $0.ref.threadId == "t-release" })
    #expect(reply.matches?.first?.target == WatchTarget(kind: .thread, environmentId: release.ref.environmentId, itemId: "t-release"))
  }

  @Test func aMessageMatchNeverAttachesToAnotherMachinesCopy() async throws {
    let (model, bridge) = await make()
    // The phone lists this thread only as a copy on another machine; the
    // machine that found the message is not where the phone would open it.
    for (project, threads) in model.threadsByProject {
      model.threadsByProject[project] = threads.filter { $0.ref.threadId != "t-onboarding" }
    }
    model.recentThreads.removeAll { $0.ref.threadId == "t-onboarding" }
    let copy = ThreadSummary(ref: ThreadRef(environmentId: "elsewhere", threadId: "t-onboarding"), title: "Polish onboarding screens",
                             activity: .idle, updatedAt: .now, machineLabel: "Elsewhere", machineOnline: true)
    model.threadsByProject[ProjectRef(environmentId: "elsewhere", projectId: "p")] = [copy]
    let reply = await bridge.handle(.findThreads("the thread where we moved the iPhone push alerts"))
    #expect(!ids(reply).contains("t-onboarding"))
  }

  @Test func resultsStayWithinTheWatchLimit() async throws {
    let (model, bridge) = await make()
    let many = (0..<(WatchLimits.listRows + 8)).map { i in
      ThreadSummary(ref: ThreadRef(environmentId: "m", threadId: "push-\(i)"), title: "iPhone push alerts round \(i)",
                    activity: .idle, updatedAt: Date().addingTimeInterval(Double(-i)), machineLabel: "M", machineOnline: true)
    }
    model.threadsByProject[ProjectRef(environmentId: "m", projectId: "p")] = many
    let reply = await bridge.handle(.findThreads("iphone notifications"))
    #expect(ids(reply).count == WatchLimits.listRows)
    #expect(ids(reply).allSatisfy { $0.hasPrefix("push-") || $0 == "t-onboarding" })
  }

  @Test func anEmptyQueryListsRecentThreadsAndUnknownWordsFindNothing() async {
    let (_, bridge) = await make()
    #expect(!ids(await bridge.handle(.findThreads("  "))).isEmpty)
    #expect(ids(await bridge.handle(.findThreads("zzqx wwvy"))).isEmpty)
  }
}
