import Foundation
import Testing
@testable import SWCFeatures
import SWCSync

@MainActor
@Suite("Notification reconcile")
struct NotificationReconcileTests {
  private func machine(_ id: String, status: MachineStatus = .connected, stale: Bool = false, settling: Bool = false) -> MachineSummary {
    var machine = MachineSummary(id: id, label: id, status: status)
    machine.isStale = stale
    machine.isSettling = settling
    return machine
  }

  private func thread(_ env: String, _ id: String, activity: ThreadActivity = .idle, resolved: Bool = false, waitsOnUser: Bool = false) -> ThreadSummary {
    ThreadSummary(ref: ThreadRef(environmentId: env, threadId: id), title: id, activity: activity, updatedAt: Date(timeIntervalSince1970: 0), isResolved: resolved, machineLabel: env, machineOnline: true, waitsOnUser: waitsOnUser)
  }

  @Test func clearsThreadsThatDoNotNeedThePersonAndCountsTheOnesThatDo() {
    let plan = NotificationReconcile.plan(
      machines: [machine("a")],
      threads: [
        thread("a", "done"),
        thread("a", "working", activity: .working),
        thread("a", "asks", activity: .needsYou),
        thread("a", "signin", waitsOnUser: true),
        thread("a", "resolved-ask", activity: .needsYou, resolved: true),
        thread("a", "asks", activity: .needsYou),
      ],
      unloaded: [],
      isLoading: false
    )
    #expect(plan.badge == 2)
    #expect(plan.notWaiting == Set(["done", "working", "resolved-ask"].map { ThreadRef(environmentId: "a", threadId: $0) }))
  }

  @Test func leavesAnOfflineOrUnloadedMachineAlone() {
    for offline in [machine("b", status: .offline), machine("b", stale: true), machine("b", settling: true)] {
      let plan = NotificationReconcile.plan(machines: [machine("a"), offline], threads: [thread("a", "done"), thread("b", "done")], unloaded: [], isLoading: false)
      #expect(plan.notWaiting == [ThreadRef(environmentId: "a", threadId: "done")])
      #expect(plan.badge == nil)
    }
    let unloaded = NotificationReconcile.plan(machines: [machine("a"), machine("b")], threads: [thread("b", "done")], unloaded: ["b"], isLoading: false)
    #expect(unloaded.notWaiting.isEmpty)
    #expect(unloaded.badge == nil)
  }

  @Test func setsNoBadgeWhileLoading() {
    let plan = NotificationReconcile.plan(machines: [machine("a")], threads: [thread("a", "asks", activity: .needsYou)], unloaded: [], isLoading: true)
    #expect(plan.badge == nil)
  }

  @Test func countsZeroWhenNothingWaits() {
    let plan = NotificationReconcile.plan(machines: [machine("a")], threads: [thread("a", "done")], unloaded: [], isLoading: false)
    #expect(plan.badge == 0)
  }
}
