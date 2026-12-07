import Foundation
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
  private let judgedAt = Date(timeIntervalSince1970: 10_000)
  private var old: Date { judgedAt.addingTimeInterval(-600) }

  private func notices() -> [DeliveredNotice] {
    [
      DeliveredNotice(id: "1", thread: a, date: old),
      DeliveredNotice(id: "2", thread: a, date: old),
      DeliveredNotice(id: "3", thread: b, date: old),
      DeliveredNotice(id: "4", thread: otherMachineA, date: old),
      DeliveredNotice(id: "5", thread: nil, date: old),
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
    await DeliveredNotifications.reconcile(notWaiting: [b, otherMachineA], badge: 0, judgedAt: judgedAt, center: center)
    #expect(await center.notices.map(\.id) == ["1", "2", "5"])
    #expect(await center.badge == 0)
  }

  @Test func reconcileLeavesTheBadgeWhenUnknown() async {
    let center = FakeCenter(notices())
    await DeliveredNotifications.reconcile(notWaiting: [], badge: nil, judgedAt: judgedAt, center: center)
    #expect(await center.notices.count == 5)
    #expect(await center.badge == nil)
  }

  @Test func reconcileKeepsARecentNotificationAndTheBadge() async {
    // A request that arrived moments ago may not be in the thread list yet.
    let center = FakeCenter(notices() + [DeliveredNotice(id: "6", thread: b, date: judgedAt.addingTimeInterval(-5))])
    let again = await DeliveredNotifications.reconcile(notWaiting: [b], badge: 0, judgedAt: judgedAt, center: center)
    #expect(again)
    #expect(await center.notices.map(\.id) == ["1", "2", "4", "5", "6"])
    #expect(await center.badge == nil)
    // Judged again once it has settled, it goes and the badge is set.
    let settled = await DeliveredNotifications.reconcile(notWaiting: [b], badge: 0, judgedAt: judgedAt.addingTimeInterval(31), center: center)
    #expect(!settled)
    #expect(await center.notices.map(\.id) == ["1", "2", "4", "5"])
    #expect(await center.badge == 0)
  }
}
