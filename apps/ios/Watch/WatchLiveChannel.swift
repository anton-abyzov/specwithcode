import Foundation
import SWCLiveAudio
import SWCWatchCore
import WatchConnectivity

enum WatchLiveConnection {
  nonisolated static func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
    let session = WCSession.default
    if case .start = packet, !(await LivePhoneLink.awaitActivation(session)) {
      throw LiveUnavailable.phoneUnreachable
    }
    let data = try PropertyListEncoder().encode(packet)
    let response: Data = try await withCheckedThrowingContinuation { continuation in
      session.sendMessageData(data, replyHandler: { continuation.resume(returning: $0) },
                                        errorHandler: { _ in continuation.resume(throwing: LiveUnavailable.phoneUnreachable) })
    }
    guard let answer = try? PropertyListDecoder().decode(WatchLiveAnswer.self, from: response) else {
      throw LiveUnavailable.phoneIncompatible
    }
    return answer
  }
}
