import Foundation
import Testing
@testable import SWCFeatures
import SWCSync

@MainActor
@Suite("Notification reconcile")
struct NotificationReconcileTests {
  private let since = Date(timeIntervalSince1970: 1_000)

  private func machine(_ id: String, status: MachineStatus = .connected, stale: Bool = false, settling: Bool = false, disconnected: Bool = false, caughtUpAt: Date? = Date(timeIntervalSince1970: 1_010)) -> MachineSummary {
    var machine = MachineSummary(id: id, label: id, status: status)
    machine.isStale = stale
    machine.isSettling = settling
    machine.isDisconnected = disconnected
    machine.caughtUpAt = caughtUpAt
    return machine
  }

  private func thread(_ env: String, _ id: String, activity: ThreadActivity = .idle, resolved: Bool = false, waitsOnUser: Bool = false) -> ThreadSummary {
    ThreadSummary(ref: ThreadRef(environmentId: env, threadId: id), title: id, activity: activity, updatedAt: Date(timeIntervalSince1970: 0), isResolved: resolved, machineLabel: env, machineOnline: true, waitsOnUser: waitsOnUser)
  }

  private func plan(_ machines: [MachineSummary], _ threads: [ThreadSummary], unloaded: Set<String> = [], loading: Bool = false) -> NotificationReconcile {
    NotificationReconcile.plan(machines: machines, threads: threads, unloaded: unloaded, isLoading: loading, since: since)
  }

  @Test func clearsThreadsThatDoNotNeedThePersonAndCountsTheOnesThatDo() {
    let result = plan([machine("a")], [
      thread("a", "done"),
      thread("a", "working", activity: .working),
      thread("a", "asks", activity: .needsYou),
      thread("a", "signin", waitsOnUser: true),
      thread("a", "resolved-ask", activity: .needsYou, resolved: true),
      thread("a", "asks", activity: .needsYou),
    ])
    #expect(result.badge == 2)
    #expect(result.notWaiting == Set(["done", "working", "resolved-ask"].map { ThreadRef(environmentId: "a", threadId: $0) }))
  }

  @Test func leavesAMachineThatHasNotCaughtUpSinceForegroundAlone() {
    let untrusted = [
      machine("b", status: .offline),
      machine("b", stale: true),
      machine("b", settling: true),
      machine("b", disconnected: true),
      machine("b", caughtUpAt: nil),
      // Caught up before the app came back: the list may predate new requests.
      machine("b", caughtUpAt: Date(timeIntervalSince1970: 990)),
    ]
    for other in untrusted {
      let result = plan([machine("a"), other], [thread("a", "done"), thread("b", "done")])
      #expect(result.notWaiting == [ThreadRef(environmentId: "a", threadId: "done")])
      #expect(result.badge == nil)
    }
    let unloaded = plan([machine("a"), machine("b")], [thread("b", "done")], unloaded: ["b"])
    #expect(unloaded.notWaiting.isEmpty)
    #expect(unloaded.badge == nil)
  }

  @Test func setsNoBadgeWhileLoading() {
    #expect(plan([machine("a")], [thread("a", "asks", activity: .needsYou)], loading: true).badge == nil)
  }

  @Test func countsZeroWhenNothingWaits() {
    #expect(plan([machine("a")], [thread("a", "done")]).badge == 0)
  }
}
