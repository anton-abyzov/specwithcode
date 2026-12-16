import SwiftUI
import SWCFeatures
import SWCSync
import SWCTransport

@main
struct SpecWithCodeApp: App {
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
  @State private var model: AppModel
  @Environment(\.scenePhase) private var scenePhase
  /// When the app last came back to the front from the background (or
  /// launched). Notifications are judged only on thread lists that caught up
  /// after it: a list from before, even one that caught up while the app was
  /// in the background, may predate requests that came in since. A trip to
  /// Control Center keeps the app inactive, not in the background, so it
  /// moves nothing and live lists stay trusted.
  @State private var backSince = Date()
  @State private var wasInBackground = false

  init() {
    // The device name is read at each pairing, so a rename needs no relaunch.
    // Only tests that pair with a disposable server leave Connect out.
    AppBootstrap.liveEngineFactory = {
      let account = ProcessInfo.processInfo.arguments.contains("-SWCDirectOnly") ? nil : ClerkConnectAccount(config: ConnectConfig.main())
      return LiveEngine(clientLabel: { DeviceLabel.current() }, account: account)
    }
    let model = AppBootstrap.makeModel()
    _model = State(initialValue: model)
    AppLaunch.start(model: model)
  }

  var body: some Scene {
    WindowGroup {
      RootView(model: model)
        .onOpenURL { AppBootstrap.handle(url: $0, model: model) }
        .task(id: NotificationReconcileKey(active: scenePhase == .active, since: backSince, loading: model.isLoading, unloaded: model.unloadedShells, caughtUp: model.machines.map(\.caughtUpAt))) {
          if scenePhase == .active, !model.isLoading { await AppBootstrap.reconcileNotifications(model: model, since: backSince) }
        }
    }
    .onChange(of: scenePhase) { _, phase in
      // Inactive comes first, also before a force-quit from the foreground.
      if phase == .inactive { AppBootstrap.enteredBackground(model: model) }
      if phase == .background {
        wasInBackground = true
        AppBootstrap.enteredBackground(model: model)
      }
      if phase == .active, wasInBackground {
        wasInBackground = false
        backSince = Date()
      }
      EngineHolds.shared.scene(phase)
      // Unlocked and in front: renew the locked-phone voice login a day ahead.
      if phase == .active { VoiceTalk.shared.prepareLocked(model) }
    }
  }
}

/// Notifications are reconciled again whenever the app comes to the front or
/// a machine's thread list catches up.
private struct NotificationReconcileKey: Equatable {
  let active: Bool
  /// Restarts the pass when the trust boundary moves, so it never judges with
  /// the boundary from before the latest return.
  let since: Date
  let loading: Bool
  let unloaded: Set<String>
  let caughtUp: [Date?]
}
