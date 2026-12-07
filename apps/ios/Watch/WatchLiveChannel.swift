import Foundation
import SWCWatchCore
import WatchConnectivity

enum WatchLiveConnection {
  nonisolated static func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
    let data = try PropertyListEncoder().encode(packet)
    let response: Data = try await withCheckedThrowingContinuation { continuation in
      WCSession.default.sendMessageData(data, replyHandler: { continuation.resume(returning: $0) },
                                        errorHandler: { continuation.resume(throwing: $0) })
    }
    return try PropertyListDecoder().decode(WatchLiveAnswer.self, from: response)
  }
}
