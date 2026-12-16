import Foundation
import SWCSync

/// Builds the app model and routes incoming links.
///
/// Launch arguments: `-SWCFixture [default|empty|running|fleet|m4-blip|minis-blip|long]` serves sample data,
/// `-SWCAppearance light|dark` forces an appearance, `-SWCAide off` hides Persi
/// in that sample data, and
/// `-SWCRoute overview|settings|projectSettings|machines|pair|thread|drawer|search`
/// opens a screen once data is in, for screenshots, and
/// `-SWCApprovalBlock hidden|confirm` hides the "Allow this phone" block or
/// asks to stop asking, with sample data only.
public enum AppBootstrap {
  /// Makes the engine for real machines. Set by the app target.
  public static var liveEngineFactory: (@MainActor () -> any AppEngine)?

  // Holds the model too, so its identifier is never reused by another model.
  private static var routers: [ObjectIdentifier: (model: AppModel, router: AppRouter)] = [:]

  public static func makeModel() -> AppModel {
    makeModel(arguments: ProcessInfo.processInfo.arguments)
  }

  static func makeModel(arguments: [String]) -> AppModel {
    let options = LaunchOptions.parse(arguments)
    let engine: any AppEngine
    if let scenario = options.fixture {
      engine = FixtureEngine(scenario: scenario, aideEnabled: options.aide ?? true)
    } else if let liveEngineFactory {
      engine = liveEngineFactory()
    } else {
      engine = FixtureEngine(scenario: .empty)
    }
    let model = AppModel(engine: engine)
    // Only real machines reopen the last chat; sample data starts fresh.
    let store = options.fixture == nil && liveEngineFactory != nil ? LastOpenedStore() : nil
    let router = router(for: model, lastOpenedStore: store, coordinatorPicks: store == nil ? nil : CoordinatorPickStore())
    router.appearanceOverride = options.appearance
    router.pendingLaunchRoute = options.route
    if store != nil {
      router.approvalHides = ApprovalBlockHideStore()
      // Drafts left when the system ended the app come back; the store is set after
      // loading, so restoring them writes nothing.
      let drafts = ComposerDraftStore()
      router.drafts = drafts.load()
      router.draftStore = drafts
    }
    if options.fixture != nil { router.approvalLaunchState = options.approvalBlock }
    if options.route == nil { router.pendingRestore = store?.load() }
    return model
  }

  /// Sample data for someone who has not paired a machine yet. It keeps the
  /// forced appearance of `model`, if any.
  static func makeSampleModel(beside model: AppModel) -> AppModel {
    let sample = AppModel(engine: FixtureEngine(scenario: .default))
    router(for: sample).appearanceOverride = router(for: model).appearanceOverride
    return sample
  }

  /// Forgets the navigation state of a model that is no longer shown.
  static func release(_ model: AppModel) {
    routers[ObjectIdentifier(model)] = nil
  }

  /// Handles `specwithcode://pair?link=<encoded link>` (opens pairing with the
  /// link filled in) and `specwithcode://thread/<environmentId>/<threadId>`.
  public static func handle(url: URL, model: AppModel) {
    guard let link = DeepLink(url: url) else { return }
    if link == .talk {
      Task { await VoiceTalk.shared.talk(model: model) }
      return
    }
    router(for: model).handle(link)
  }

  /// Clears notifications of threads that no longer need the person and sets
  /// the app badge to the Needs-you count. The app calls it whenever it comes
  /// to the front and again each time a machine's thread list catches up;
  /// only machines caught up since `since` (when the app last came back from
  /// the background) are judged. A notification too recent to judge gets another
  /// pass once it has settled, a few times at most.
  /// The app is leaving the foreground: write what must survive the system ending it.
  public static func enteredBackground(model: AppModel) {
    router(for: model).saveDrafts()
  }

  public static func reconcileNotifications(model: AppModel, since: Date) async {
    // A short pause lets a burst of catch-ups settle into one pass.
    try? await Task.sleep(for: .seconds(1))
    for _ in 0..<4 {
      guard !Task.isCancelled else { return }
      guard await NotificationReconcile.run(model, since: since) else { return }
      try? await Task.sleep(for: .seconds(DeliveredNotifications.settleTime + 1))
    }
  }

  /// The navigation state that belongs to a model.
  static func router(for model: AppModel, lastOpenedStore: LastOpenedStore? = nil, coordinatorPicks: CoordinatorPickStore? = nil) -> AppRouter {
    let key = ObjectIdentifier(model)
    if let entry = routers[key] { return entry.router }
    let router = AppRouter(lastOpenedStore: lastOpenedStore, coordinatorPicks: coordinatorPicks, model: model)
    routers[key] = (model, router)
    return router
  }
}
