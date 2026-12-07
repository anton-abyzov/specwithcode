import Testing
@testable import SWCSync

private actor FakeCenter: NotificationCenterClient {
  var notices: [DeliveredNotice]
  var badge: Int?
  init(_ notices: [DeliveredNotice]) { self.notices = notices }
  func delivered() async -> [DeliveredNotice] { notices }
  func remove(ids: [String]) async { notices.removeAll { ids.contains($0.id) } }
  func setBadge(_ count: Int) async { badge = count }
}

@MainActor
@Suite("Delivered notifications")
struct DeliveredNotificationsTests {
  private let a = ThreadRef(environmentId: "env", threadId: "a")
  private let b = ThreadRef(environmentId: "env", threadId: "b")
  private let otherMachineA = ThreadRef(environmentId: "env-2", threadId: "a")

  private func notices() -> [DeliveredNotice] {
    [
      DeliveredNotice(id: "1", thread: a),
      DeliveredNotice(id: "2", thread: a),
      DeliveredNotice(id: "3", thread: b),
      DeliveredNotice(id: "4", thread: otherMachineA),
      DeliveredNotice(id: "5", thread: nil),
    ]
  }

  @Test func clearingAThreadRemovesOnlyItsNotifications() async {
    let center = FakeCenter(notices())
    await DeliveredNotifications.clear(a, center: center)
    #expect(await center.notices.map(\.id) == ["3", "4", "5"])
    #expect(await center.badge == nil)
  }

  @Test func reconcileRemovesThreadsNotWaitingAndSetsTheBadge() async {
    let center = FakeCenter(notices())
    await DeliveredNotifications.reconcile(notWaiting: [b, otherMachineA], badge: 0, center: center)
    #expect(await center.notices.map(\.id) == ["1", "2", "5"])
    #expect(await center.badge == 0)
  }

  @Test func reconcileLeavesTheBadgeWhenUnknown() async {
    let center = FakeCenter(notices())
    await DeliveredNotifications.reconcile(notWaiting: [], badge: nil, center: center)
    #expect(await center.notices.count == 5)
    #expect(await center.badge == nil)
  }
}
