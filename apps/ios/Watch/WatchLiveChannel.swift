import Foundation
import SWCLiveAudio
import SWCWatchCore
import WatchConnectivity

enum WatchLiveConnection {
  /// Throws `WatchLiveStall` for a WatchConnectivity failure, with its code,
  /// so the Watch can say what failed instead of "iPhone unreachable" (1742).
  nonisolated static func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
    let session = WCSession.default
    if case .start = packet, !(await LivePhoneLink.awaitActivation(session)) {
      throw WatchLiveStall.notActivated
    }
    let data = try PropertyListEncoder().encode(packet)
    // WatchConnectivity calls these handlers on its own queue.
    let response: Data = try await withCheckedThrowingContinuation { continuation in
      session.sendMessageData(data, replyHandler: { continuation.resume(returning: $0) },
                              errorHandler: { error in
                                let failure = error as NSError
                                continuation.resume(throwing: WatchLiveStall.link(domain: failure.domain, code: failure.code))
                              })
    }
    guard let answer = try? PropertyListDecoder().decode(WatchLiveAnswer.self, from: response) else {
      throw LiveUnavailable.phoneIncompatible
    }
    return answer
  }
}
