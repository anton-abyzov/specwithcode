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
      locked: { model.aideEnabled ? talk.lockedRoute(model) : nil },
      lockedEnded: { talk.lockedEnded(model, $0) }
    ))
  }

  func handle(_ packet: WatchLivePacket) async -> WatchLiveAnswer { await relay.handle(packet) }

  func end() { relay.end() }
}
#endif
