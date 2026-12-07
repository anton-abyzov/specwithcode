import SWCSync

/// What to clear from Notification Center and what the app badge should read,
/// from the threads the app has loaded. Only a machine that is online, live and
/// past its first connecting attempt is trusted: its listed threads that do not
/// need the person lose their notifications. The badge is the Needs-you count
/// the Threads list shows, and is set only when every connected machine has
/// loaded; otherwise the relay's count stays.
struct NotificationReconcile: Equatable {
  var notWaiting: Set<ThreadRef>
  var badge: Int?

  static func plan(machines: [MachineSummary], threads: [ThreadSummary], unloaded: Set<String>, isLoading: Bool) -> NotificationReconcile {
    let trusted = Set(machines.filter { machine in
      machine.status.isOnline && !machine.isStale && !machine.isSettling && !machine.isDisconnected && !unloaded.contains(machine.id)
    }.map(\.id))
    var seen = Set<ThreadRef>()
    let known = threads.filter { thread in
      trusted.contains(thread.ref.environmentId) && !thread.isUnknown && seen.insert(thread.ref).inserted
    }
    let waiting = Set(ThreadGroups(known.filter { !$0.isResolved }).needsYou.map(\.ref))
    let notWaiting = Set(known.map(\.ref)).subtracting(waiting)
    let everyMachineLoaded = !isLoading && machines.allSatisfy { $0.isDisconnected || trusted.contains($0.id) }
    return NotificationReconcile(notWaiting: notWaiting, badge: everyMachineLoaded ? waiting.count : nil)
  }

  /// The plan for the model's current state.
  @MainActor static func plan(_ model: AppModel) -> NotificationReconcile {
    plan(
      machines: model.machines,
      threads: model.threadsByProject.values.flatMap { $0 } + model.recentThreads,
      unloaded: model.unloadedShells,
      isLoading: model.isLoading
    )
  }

  /// Applies the plan for the model's state now.
  @MainActor static func run(_ model: AppModel) async {
    let plan = plan(model)
    await DeliveredNotifications.reconcile(notWaiting: plan.notWaiting, badge: plan.badge)
  }
}
