import Foundation
#if os(iOS)
import UserNotifications
#endif

/// One notification in Notification Center, with the thread its push named
/// (`environmentId` and `threadId` in the push's user info), if any.
public struct DeliveredNotice: Sendable, Equatable {
  public let id: String
  public let thread: ThreadRef?
  /// When it was delivered.
  public let date: Date
  public init(id: String, thread: ThreadRef?, date: Date) {
    self.id = id
    self.thread = thread
    self.date = date
  }
}

/// What the app needs from the system's notification center; tests pass a fake.
public protocol NotificationCenterClient: Sendable {
  func delivered() async -> [DeliveredNotice]
  func remove(ids: [String]) async
  func setBadge(_ count: Int) async
}

/// Keeps Notification Center and the app badge in step with what needs the
/// person: a thread's notifications go once it is opened, answered or
/// resolved, and the badge is the Needs-you count when every machine is loaded.
@MainActor
public enum DeliveredNotifications {
  /// The system center on a phone; nil (nothing to clear) in previews and tests.
  public static var center: (any NotificationCenterClient)? = {
    #if os(iOS)
    UserNotificationCenterClient()
    #else
    nil
    #endif
  }()

  /// The notifications that belong to one of `threads`.
  public nonisolated static func ids(for threads: Set<ThreadRef>, in delivered: [DeliveredNotice]) -> [String] {
    delivered.compactMap { notice in notice.thread.map { threads.contains($0) } == true ? notice.id : nil }
  }

  /// Removes a thread's delivered notifications.
  public static func clear(_ thread: ThreadRef, center: (any NotificationCenterClient)? = nil) async {
    guard let center = center ?? Self.center else { return }
    let ids = ids(for: [thread], in: await center.delivered())
    if !ids.isEmpty { await center.remove(ids: ids) }
  }

  /// A notification this recent may belong to a request the thread list has
  /// not shown yet (the push and the stream race), so reconcile leaves it.
  public nonisolated static let settleTime: TimeInterval = 30

  /// Removes the notifications of threads known not to need the person and,
  /// when `badge` is known, sets the app badge. Only notifications delivered
  /// at least `settleTime` before `judgedAt`, the moment the plan read the
  /// thread list, are removed. Notifications of threads missing from
  /// `notWaiting` (an offline or unloaded machine, a thread not listed) stay.
  /// While a notification that recent exists the badge is left alone too: the
  /// count may not include its request yet.
  /// Returns true when a notification was too recent to judge, so the caller
  /// should run it again once `settleTime` has passed.
  @discardableResult
  public static func reconcile(notWaiting: Set<ThreadRef>, badge: Int?, judgedAt: Date, center: (any NotificationCenterClient)? = nil) async -> Bool {
    guard let center = center ?? Self.center else { return false }
    let delivered = await center.delivered()
    let settled = delivered.filter { judgedAt.timeIntervalSince($0.date) >= settleTime }
    let ids = ids(for: notWaiting, in: settled)
    if !ids.isEmpty { await center.remove(ids: ids) }
    if let badge, settled.count == delivered.count { await center.setBadge(badge) }
    return settled.count != delivered.count
  }
}

#if os(iOS)
/// The system notification center.
struct UserNotificationCenterClient: NotificationCenterClient {
  func delivered() async -> [DeliveredNotice] {
    await UNUserNotificationCenter.current().deliveredNotifications().map { notification in
      let info = notification.request.content.userInfo
      let thread: ThreadRef? = {
        guard let environmentId = info["environmentId"] as? String, !environmentId.isEmpty,
              let threadId = info["threadId"] as? String, !threadId.isEmpty else { return nil }
        return ThreadRef(environmentId: environmentId, threadId: threadId)
      }()
      return DeliveredNotice(id: notification.request.identifier, thread: thread, date: notification.date)
    }
  }

  func remove(ids: [String]) async {
    UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ids)
  }

  func setBadge(_ count: Int) async {
    try? await UNUserNotificationCenter.current().setBadgeCount(count)
  }
}
#endif
