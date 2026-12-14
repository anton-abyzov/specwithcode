import Testing
@testable import SWCWatchCore

@MainActor @Suite struct WatchDeadlineTests {
  @Test func extensionsShareOneTaskAndEarlierDeadlineWins() async throws {
    let timer = WatchDeadline()
    var calls = 0
    for _ in 0..<1000 { timer.arm(after: .seconds(25)) { calls += 100 } }
    #expect(timer.starts == 1)
    timer.arm(after: .zero) { calls += 1 }
    #expect(timer.starts == 2)
    for _ in 0..<100 where calls == 0 { try await Task.sleep(for: .milliseconds(5)) }
    #expect(calls == 1)
    timer.arm(after: .zero) { calls += 100 }
    timer.cancel()
    try await Task.sleep(for: .milliseconds(10))
    #expect(calls == 1)
  }

  @Test func originalWakeCannotFireExtendedActionEarly() async throws {
    let timer = WatchDeadline()
    var fired: ContinuousClock.Instant?
    timer.arm(after: .milliseconds(10)) { Issue.record("stale deadline") }
    await Task.yield()
    let earliest = ContinuousClock.now + .milliseconds(50)
    timer.arm(after: .milliseconds(50)) { fired = .now }
    for _ in 0..<100 where fired == nil { try await Task.sleep(for: .milliseconds(5)) }
    #expect(try #require(fired) >= earliest)
    #expect(timer.starts == 1)
  }
}
