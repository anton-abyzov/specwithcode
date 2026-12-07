import Foundation
import SWCLiveAudio

@MainActor
public final class WatchLiveChannel: LiveRelayChannel {
  private let exchange: @Sendable (WatchLivePacket) async throws -> WatchLiveAnswer
  public init(exchange: @escaping @Sendable (WatchLivePacket) async throws -> WatchLiveAnswer) {
    self.exchange = exchange
  }
  private let id = UUID()
  private var queue: [LiveUplink] = []
  private var loop: Task<Void, Never>?
  private var closed = false
  private var generation = 0

  public func open(_ request: LiveSessionRequest, onMessage: @escaping @MainActor (LiveDownlink) -> Void) async throws -> LiveSessionInfo {
    let answer = try await exchange(.start(id, locale: request.locale ?? Locale.current.identifier))
    if case let .failed(problem) = answer { throw problem }
    guard case let .started(info) = answer, !closed, !Task.isCancelled else {
      hangUp()
      throw LiveUnavailable.unreachable
    }
    loop = Task {
      do {
        while !Task.isCancelled {
          try await Task.sleep(for: .milliseconds(60))
          let batch = Array(queue.prefix(VoiceMethod.sendMax))
          queue.removeFirst(batch.count)
          let sent = generation
          let result = try await exchange(.exchange(id, batch))
          guard !closed else { return }
          if case let .failed(problem) = result { throw problem }
          guard case let .messages(messages) = result else { throw LiveUnavailable.unreachable }
          for event in messages {
            if case .audio = event, generation != sent { continue }
            onMessage(event)
            if case .ended = event { closed = true; loop = nil; return }
          }
        }
      } catch {
        if !closed {
          hangUp()
          onMessage(.ended(reason: (error as? LiveUnavailable ?? .unreachable).rawValue))
        }
      }
    }
    return info
  }

  public func send(_ message: LiveUplink) {
    guard !closed else { return }
    switch message {
    case .close: hangUp()
    case .interrupt:
      generation += 1
      queue.removeAll { if case .interrupt = $0 { true } else { false } }
      queue.insert(.interrupt, at: 0)
    case .audio:
      if queue.count >= 50, let first = queue.firstIndex(where: { if case .audio = $0 { true } else { false } }) {
        queue.remove(at: first)
      }
      queue.append(message)
    }
  }

  public func cancel() { hangUp() }

  private func hangUp() {
    closed = true
    loop?.cancel()
    loop = nil
    queue.removeAll()
    let id = id
    Task { [exchange] in _ = try? await exchange(.end(id)) }
  }

}
