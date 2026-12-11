#if SWC_WATCH
import Foundation
import SWCFeatures
import SWCSync
import SWCVoice
import SWCWatchCore

/// Watch Live on this iPhone: the full session while unlocked, the voice-only
/// login (Talk while locked) while locked. The rules are in `WatchLiveRelay`.
///
/// While a session runs, the iPhone keeps itself running with
/// `PhoneAudioKeepAlive` (1795 AC-04), and, while the session uses the full
/// session's logins with the iPhone unlocked, keeps the engine's machine
/// connections up past the watch's 25 second window.
@MainActor
final class WatchLiveBridge {
  private let relay: WatchLiveRelay
  private let lock: LockState
  private static let keepAlive = "watch-live"

  /// iOS said the iPhone is locking: from then on it counts as locked,
  /// before its protected data is actually gone.
  private final class LockState { var going = false }

  init(model: AppModel) {
    let talk = VoiceTalk.shared
    let lock = LockState()
    self.lock = lock
    relay = WatchLiveRelay(routes: .init(
      isLocked: { lock.going || talk.isLocked() },
      full: { model.aideEnabled ? talk.liveRoute(model) : nil },
      lockedEnabled: { talk.settings.worksWhenLocked },
      lockedReady: { await talk.lockedRouteWhenReady(model) },
      lockedEnded: { talk.lockedEnded(model, $0) },
      // Persi's own machine may run an app too old for live voice (1719).
      // Asked at most every 5 minutes, in 3 seconds at most, inside the start.
      pickMachine: { await talk.pickVoiceMachine(model, ifOlderThan: 300) },
      machine: { VoiceTalk.voiceMachine(model, locked: $0) }
    ), selectedVoice: { talk.settings.liveVoiceId })
    relay.onActivity = { [weak self] running in
      if running { PhoneAudioKeepAlive.shared.hold(Self.keepAlive) } else { PhoneAudioKeepAlive.shared.release(Self.keepAlive) }
      self?.holdEngine()
    }
  }

  func handle(_ packet: WatchLivePacket) async -> WatchLiveAnswer {
    let answer = await relay.handle(packet)
    holdEngine()
    return answer
  }

  func end() { relay.end() }

  /// iOS ended background time: end the session and tell the watch.
  func suspend() { relay.suspend() }

  /// The keep-alive (or a voice turn in its place) keeps the app running
  /// past its background time.
  var keptAlive: Bool { PhoneAudioKeepAlive.shared.keepsAppRunning }

  /// The iPhone is locking: the full session's logins become unreadable,
  /// so its connections are let go now rather than kept up under the lock.
  /// A running session moves to the voice-only login on its next exchange.
  func protectedDataGoing() {
    lock.going = true
    EngineHolds.shared.release(Self.keepAlive)
  }

  func protectedDataBack() { lock.going = false }

  /// The engine stays up only while a session (or its start) uses the full
  /// session's logins with the iPhone unlocked.
  private func holdEngine() {
    if relay.usesFullSession, !lock.going, !VoiceTalk.shared.isLocked() {
      EngineHolds.shared.hold(Self.keepAlive)
    } else {
      EngineHolds.shared.release(Self.keepAlive)
    }
  }
}
#endif
