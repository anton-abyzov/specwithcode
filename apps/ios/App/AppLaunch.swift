import Foundation
import Observation
import SWCFeatures
import SWCSync

/// Work that starts with the process, not with a window: CarPlay and Siri can
/// launch the app with no phone window, so the watch link, push registration
/// and the engine holds are set up here rather than in the WindowGroup.
@MainActor
enum AppLaunch {
  private static var started = false
  /// The model the App Shortcuts talk through.
  private(set) static var model: AppModel?

  static func start(model: AppModel) {
    guard !started else { return }
    started = true
    self.model = model
    VoiceTurnActivity.install()
    let engine = model.engine
    EngineHolds.shared.setActive = { engine.setActive($0) }
    #if SWC_WATCH
    WatchLink.shared.start(model: model)
    #endif
    followSignIn(model)
  }

  /// Registers for pushes each time Connect becomes signed in.
  private static func followSignIn(_ model: AppModel) {
    let signedIn = withObservationTracking {
      model.connect?.isSignedIn == true
    } onChange: {
      Task { @MainActor in followSignIn(model) }
    }
    if signedIn, !pushRequested {
      pushRequested = true
      Task { await PushRegistration.enable(engine: model.engine) }
    } else if !signedIn {
      pushRequested = false
    }
  }

  private static var pushRequested = false
}
