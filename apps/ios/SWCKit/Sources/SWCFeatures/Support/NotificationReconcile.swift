import Foundation
import SWCSync

/// What to clear from Notification Center and what the app badge should read,
/// from the threads the app has loaded. A machine is trusted only once its
/// thread list finished catching up after `since` (when the app last came
/// back from the background): until then the list may predate requests that
/// came in while the app was away. A trusted machine's listed threads that do not need the
/// person lose their notifications. The badge is the Needs-you count the
/// Threads list shows, set only when every paired machine is trusted;
/// otherwise the relay's count stays.
struct NotificationReconcile: Equatable {
  var notWaiting: Set<ThreadRef>
  var badge: Int?

  static func plan(machines: [MachineSummary], threads: [ThreadSummary], unloaded: Set<String>, isLoading: Bool, since: Date) -> NotificationReconcile {
    let trusted = Set(machines.filter { machine in
      guard let caughtUpAt = machine.caughtUpAt, caughtUpAt >= since else { return false }
      return machine.status.isOnline && !machine.isStale && !machine.isSettling && !machine.isDisconnected && !unloaded.contains(machine.id)
    }.map(\.id))
    var seen = Set<ThreadRef>()
    let known = threads.filter { thread in
      trusted.contains(thread.ref.environmentId) && !thread.isUnknown && seen.insert(thread.ref).inserted
    }
    let waiting = Set(ThreadGroups(known.filter { !$0.isResolved }).needsYou.map(\.ref))
    let notWaiting = Set(known.map(\.ref)).subtracting(waiting)
    // A machine paused on this phone may still have requests waiting, so its
    // share is unknown and the badge is left to the relay.
    let everyMachineLoaded = !isLoading && machines.allSatisfy { trusted.contains($0.id) }
    return NotificationReconcile(notWaiting: notWaiting, badge: everyMachineLoaded ? waiting.count : nil)
  }

  /// The plan for the model's current state.
  @MainActor static func plan(_ model: AppModel, since: Date) -> NotificationReconcile {
    plan(
      machines: model.machines,
      threads: model.threadsByProject.values.flatMap { $0 } + model.recentThreads,
      unloaded: model.unloadedShells,
      isLoading: model.isLoading,
      since: since
    )
  }

  /// Applies the plan for the model's state now; true when a notification was
  /// too recent to judge and a later pass is due.
  @MainActor static func run(_ model: AppModel, since: Date) async -> Bool {
    let judgedAt = Date()
    let plan = plan(model, since: since)
    return await DeliveredNotifications.reconcile(notWaiting: plan.notWaiting, badge: plan.badge, judgedAt: judgedAt)
  }
}
