import SWCFeatures
import SWCSync
import UIKit
import UserNotifications

/// Asks for notification permission after sign-in and hands the APNs token to
/// the engine, which registers it with the relay. Builds signed without
/// Config/Connect.entitlements skip all of it.
@MainActor
enum PushRegistration {
  static var engine: (any AppEngine)?

  static func enable(engine: any AppEngine) async {
    guard ConnectDevice.current().canReceivePushes else { return }
    self.engine = engine
    let center = UNUserNotificationCenter.current()
    let settings = await center.notificationSettings()
    switch settings.authorizationStatus {
    case .notDetermined:
      guard (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) == true else { return }
    case .denied:
      return
    default:
      break
    }
    UIApplication.shared.registerForRemoteNotifications()
  }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
  /// The CarPlay scene gets its own delegate; every other scene stays SwiftUI's.
  func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
    if #available(iOS 26.4, *), connectingSceneSession.role == .carTemplateApplication {
      configuration.delegateClass = CarPlaySceneDelegate.self
    }
    return configuration
  }

  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    MainActor.assumeIsolated { PushRegistration.engine?.connectSetPushToken(deviceToken) }
  }

  func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {}
}
