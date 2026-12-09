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
  private weak var model: AppModel?

  init(model: AppModel) {
    self.model = model
    let talk = VoiceTalk.shared
    relay = WatchLiveRelay(routes: .init(
      isLocked: { talk.isLocked() },
      full: { model.aideEnabled ? talk.liveRoute(model) : nil },
      lockedEnabled: { talk.settings.worksWhenLocked },
      lockedReady: { await talk.lockedRouteWhenReady(model) },
      lockedEnded: { talk.lockedEnded(model, $0) }
    ), selectedVoice: { talk.settings.liveVoiceId })
  }

  func handle(_ packet: WatchLivePacket) async -> WatchLiveAnswer {
    // Which of Persi's machines serves live voice: Persi's own may run an app
    // too old for it (1719). Asked at most every 5 minutes, in 3 seconds at most.
    // The start's one deadline counts from here, before the machine is chosen.
    let arrived = ContinuousClock.now
    if case .start = packet, let model, !VoiceTalk.shared.isLocked() {
      await VoiceTalk.shared.pickVoiceMachine(model, ifOlderThan: 300)
    }
    return await relay.handle(packet, arrived: arrived)
  }

  func end() { relay.end() }

  /// iOS ended background time: end the session and tell the watch.
  func suspend() { relay.suspend() }
}
#endif
