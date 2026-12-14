import Foundation
import SWCLiveAudio
import SWCWatchCore
import WatchConnectivity

@MainActor
final class WatchLiveConnection {
  static var afterCall: (() -> Void)?
  static weak var active: WatchLiveChannel? {
    didSet {
      guard active == nil else { return }
      let resume = afterCall
      afterCall = nil
      resume?()
    }
  }
  private var next: Int?
  /// Throws `WatchLiveStall` for a WatchConnectivity failure, with its code,
  /// so the Watch can say what failed instead of "iPhone unreachable" (1742).
  func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
    let session = WCSession.default
    if case .start = packet, !(await LivePhoneLink.awaitActivation(session)) {
      throw WatchLiveStall.notActivated
    }
    let number: Int?
    if case .exchange = packet { number = next } else { number = nil }
    let data = try WatchLiveWire.request(packet, number: number)
    try Task.checkCancellation()
    let response = try await Self.send(data)
    // A timed-out callback must never acknowledge an unheard reply.
    try Task.checkCancellation()
    guard let answer = try? WatchLiveWire.answer(response, number: number) else {
      throw LiveUnavailable.phoneIncompatible
    }
    if case .started = answer, WatchLiveWire.offered(response) { next = 0 }
    if let number, case .messages = answer { next = number + 1 }
    return answer
  }

  nonisolated static func send(_ data: Data) async throws -> Data {
    let session = WCSession.default
    // WatchConnectivity calls these handlers on its own queue.
    let response: Data = try await withCheckedThrowingContinuation { continuation in
      session.sendMessageData(data, replyHandler: { continuation.resume(returning: $0) },
                              errorHandler: { error in
                                let failure = error as NSError
                                continuation.resume(throwing: WatchLiveStall.link(domain: failure.domain, code: failure.code))
                              })
    }
    return response
  }
}
