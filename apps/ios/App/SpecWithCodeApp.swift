import SwiftUI
import SWCFeatures
import SWCSync
import SWCTransport

@main
struct SpecWithCodeApp: App {
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
  @State private var model: AppModel
  @Environment(\.scenePhase) private var scenePhase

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
        .task(id: NotificationReconcileKey(active: scenePhase == .active, loading: model.isLoading, unloaded: model.unloadedShells)) {
          if scenePhase == .active, !model.isLoading { await AppBootstrap.reconcileNotifications(model: model) }
        }
    }
    .onChange(of: scenePhase) { _, phase in
      EngineHolds.shared.scene(phase)
    }
  }
}

/// Notifications are reconciled again whenever the app comes to the front or
/// a machine's threads finish loading.
private struct NotificationReconcileKey: Equatable {
  let active: Bool
  let loading: Bool
  let unloaded: Set<String>
}
