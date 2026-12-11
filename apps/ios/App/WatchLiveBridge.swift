#if SWC_WATCH
import Foundation
import SWCFeatures
import SWCSync
import SWCVoice
import SWCWatchCore

/// Watch Live on this iPhone: the full session while unlocked, the voice-only
/// login (Talk while locked) while locked. The rules are in `WatchLiveRelay`.
@MainActor
final class WatchLiveBridge {
  private let relay: WatchLiveRelay

  init(model: AppModel) {
    let talk = VoiceTalk.shared
    relay = WatchLiveRelay(routes: .init(
      isLocked: { talk.isLocked() },
      full: { model.aideEnabled ? talk.liveRoute(model) : nil },
      lockedEnabled: { talk.settings.worksWhenLocked },
      lockedReady: { await talk.lockedRouteWhenReady(model) },
      lockedEnded: { talk.lockedEnded(model, $0) },
      // Persi's own machine may run an app too old for live voice (1719).
      // Asked at most every 5 minutes, in 3 seconds at most, inside the start.
      pickMachine: { await talk.pickVoiceMachine(model, ifOlderThan: 300) }
    ), selectedVoice: { talk.settings.liveVoiceId })
  }

  func handle(_ packet: WatchLivePacket) async -> WatchLiveAnswer {
    await relay.handle(packet)
  }

  func end() { relay.end() }

  /// iOS ended background time: end the session and tell the watch.
  func suspend() { relay.suspend() }
}
#endif
