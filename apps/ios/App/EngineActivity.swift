import SwiftUI

/// Maps scene phases onto `AppEngine.setActive`.
enum EngineActivity {
  /// `true` when the app comes to the foreground and `false` when it goes to the
  /// background. `nil` means leave the engine as it is: `.inactive` is transient
  /// (Control Center, the notification shade, the app switcher, call banners,
  /// Face ID and permission alerts), and closing every machine socket for it
  /// would drop subscriptions and fail commands that are in flight.
  static func isActive(in phase: ScenePhase) -> Bool? {
    switch phase {
    case .active: true
    case .background: false
    case .inactive: nil
    @unknown default: nil
    }
  }

  /// Whether the engine keeps its machine connections: in the foreground, or
  /// while anything holds it (a voice turn, the CarPlay scene, a watch command).
  static func wantsActive(foreground: Bool, holds: Set<String>) -> Bool {
    foreground || !holds.isEmpty
  }
}

/// Keeps the engine up in the background while something needs it. A voice
/// turn, the CarPlay scene and the watch each hold it under their own reason;
/// when the last one lets go in the background, the sockets close as before.
@MainActor
final class EngineHolds {
  static let shared = EngineHolds()

  /// Hands the decision to the engine; set once at launch.
  var setActive: ((Bool) -> Void)?
  private(set) var foreground = false
  private(set) var holds: Set<String> = []
  /// What the engine was last told.
  private(set) var applied: Bool?

  var isActive: Bool { EngineActivity.wantsActive(foreground: foreground, holds: holds) }

  /// The window's scene moved to `phase`.
  func scene(_ phase: ScenePhase) {
    guard let active = EngineActivity.isActive(in: phase) else { return }
    foreground = active
    // Back in front always reaches the engine: it refreshes stale sign-ins
    // and restarts connections even when a hold kept it up.
    if active { tell(true) } else if !isActive { tell(false) }
  }

  func hold(_ reason: String) {
    holds.insert(reason)
    if applied != true { tell(true) }
  }

  /// Tells the engine to keep its sockets closed now, as at a cold launch
  /// with the phone locked. A hold or the foreground opens them again.
  func park() {
    guard !isActive else { return }
    tell(false)
  }

  func release(_ reason: String) {
    guard holds.remove(reason) != nil else { return }
    if !isActive, applied != false { tell(false) }
  }

  private func tell(_ value: Bool) {
    applied = value
    setActive?(value)
  }
}
