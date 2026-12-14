#if SWC_WATCH
import Foundation
import SWCFeatures
import SWCSync
import SWCVoice
import SWCWatchCore

/// Watch Live on this iPhone: the full session while unlocked, the voice-only
/// login (Talk while locked) while locked. The rules are in `WatchLiveRelay`.
///
/// The Watch owns audio. The phone holds only the unlocked engine connections
/// while UIKit permits the relay to finish outstanding work.
@MainActor
final class WatchLiveBridge {
  var onIdle: (() -> Void)?
  private let relay: WatchLiveRelay
  private static let engineHold = "watch-live"

  init(model: AppModel) {
    let talk = VoiceTalk.shared
    relay = WatchLiveRelay(routes: .init(
      // Locking counts as locked, before protected data is actually gone.
      isLocked: { EngineHolds.shared.locking || talk.isLocked() },
      full: { model.aideEnabled ? talk.liveRoute(model) : nil },
      lockedEnabled: { talk.settings.worksWhenLocked },
      lockedReady: { await talk.lockedRouteWhenReady(model) },
      lockedEnded: { talk.lockedEnded(model, $0) },
      // Persi's own machine may run an app too old for live voice (1719).
      // Asked at most every 5 minutes, in 3 seconds at most, inside the start.
      pickMachine: { await talk.pickVoiceMachine(model, ifOlderThan: 300) },
      machine: { VoiceTalk.voiceMachine(model, locked: $0) }
    ), selectedVoice: { talk.settings.liveVoiceId })
    relay.onActivity = { [weak self] active in
      self?.holdEngine()
      if !active { self?.onIdle?() }
    }
  }

  var isActive: Bool { relay.isActive }

  func handle(_ packet: WatchLivePacket, canRun: Bool, number: Int?) async -> WatchLiveAnswer {
    let answer = await relay.handle(packet, canRun: canRun, number: number)
    holdEngine()
    return answer
  }

  func end() { relay.end() }

  /// iOS ended background time: end the session and tell the watch.
  func suspend() { relay.suspend() }

  /// The engine stays up only while a session (or its start) uses the full
  /// session's logins with the iPhone unlocked; `EngineHolds` lets it go
  /// the moment the iPhone starts locking. A running session then moves to
  /// the voice-only login on its next exchange.
  private func holdEngine() {
    if relay.usesFullSession {
      EngineHolds.shared.holdUnlocked(Self.engineHold, locked: VoiceTalk.shared.isLocked())
    } else {
      EngineHolds.shared.release(Self.engineHold)
    }
  }
}
#endif
