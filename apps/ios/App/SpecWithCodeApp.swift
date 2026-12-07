import SwiftUI
import SWCFeatures
import SWCSync
import SWCTransport

@main
struct SpecWithCodeApp: App {
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
  @State private var model: AppModel
  @Environment(\.scenePhase) private var scenePhase
  /// When the app last came to the front; notifications are judged only on
  /// thread lists that caught up after it.
  @State private var activeSince = Date()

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
        .task(id: NotificationReconcileKey(active: scenePhase == .active, loading: model.isLoading, unloaded: model.unloadedShells, caughtUp: model.machines.map(\.caughtUpAt))) {
          if scenePhase == .active, !model.isLoading { await AppBootstrap.reconcileNotifications(model: model, activeSince: activeSince) }
        }
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { activeSince = Date() }
      EngineHolds.shared.scene(phase)
    }
  }
}

/// Notifications are reconciled again whenever the app comes to the front or
/// a machine's thread list catches up.
private struct NotificationReconcileKey: Equatable {
  let active: Bool
  let loading: Bool
  let unloaded: Set<String>
  let caughtUp: [Date?]
}
