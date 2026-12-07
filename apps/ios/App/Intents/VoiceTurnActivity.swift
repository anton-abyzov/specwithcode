import ActivityKit
import Foundation
import SWCFeatures
import SWCWatchCore

/// Around each voice turn: the Live Activity while the turn runs, and the
/// engine hold that keeps machine connections up in the background.
@MainActor
enum VoiceTurnActivity {
  private static var activity: Activity<VoiceTurnAttributes>?

  static func install() {
    var hooks = VoiceTalk.Hooks()
    hooks.began = { began() }
    hooks.phase = { phase, _ in update(phase) }
    hooks.ended = { ended() }
    VoiceTalk.shared.hooks = hooks
  }

  private static func began() {
    // Locked, the full session's logins are unreadable: waking its machine
    // connections only stalls them. The turn opens its own voice-only one.
    if VoiceTalk.shared.holdsEngine { EngineHolds.shared.hold("voice") }
    guard activity == nil, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    let state = VoiceTurnAttributes.ContentState(phase: SessionPhase.listening.label, listening: true)
    activity = try? Activity.request(attributes: VoiceTurnAttributes(title: "Persi"), content: .init(state: state, staleDate: nil))
  }

  private static func update(_ phase: SessionPhase) {
    // ActivityKit's handle is safe to use from any thread.
    guard let current = activity else { return }
    nonisolated(unsafe) let activity = current
    let state = VoiceTurnAttributes.ContentState(phase: phase.label, listening: phase == .listening)
    Task { await activity.update(.init(state: state, staleDate: nil)) }
  }

  private static func ended() {
    // A no-op when the turn began locked and took no hold.
    EngineHolds.shared.release("voice")
    guard let current = activity else { return }
    self.activity = nil
    nonisolated(unsafe) let activity = current
    Task { await activity.end(nil, dismissalPolicy: .immediate) }
  }
}
