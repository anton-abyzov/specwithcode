#if SWC_WATCH
import Foundation
import UIKit
import SWCSync
import SWCVoice
import SWCWatchCore

/// The phone owns the machine connection. It never captures or plays Watch audio.
@MainActor
final class WatchLiveBridge {
  private let model: AppModel
  private var active: UUID?
  private var channel: RpcLiveRelayChannel?
  private var pending: [LiveDownlink] = []
  private var expiry: Task<Void, Never>?
  private var quietUntil = ContinuousClock.now

  init(model: AppModel) { self.model = model }

  func handle(_ packet: WatchLivePacket) async -> WatchLiveAnswer {
    switch packet {
    case let .start(id, locale):
      guard UIApplication.shared.isProtectedDataAvailable else { return .failed(.needsUnlock) }
      guard active == nil, model.aideEnabled, let seat = model.aide,
            let engine = model.engine as? LiveEngine else { return .failed(.unreachable) }
      let relay = RpcLiveRelayChannel(rpc: engine.voiceRpc(seat.ref.environmentId))
      active = id
      channel = relay
      armExpiry(.seconds(30))
      do {
        let info = try await relay.open(.init(turnId: id.uuidString, locale: locale, surface: .watch, voice: VoiceSettings.shared.liveVoiceId)) { [weak self] event in
          guard self?.active == id else { return }
          self?.receive(event)
        }
        guard active == id else { relay.send(.close); return .failed(.unreachable) }
        armExpiry(.seconds(8))
        return .started(info)
      } catch {
        if active == id { end() }
        return .failed(error as? LiveUnavailable ?? .unreachable)
      }
    case let .exchange(id, messages):
      guard active == id, messages.count <= VoiceMethod.sendMax else { return .failed(.unreachable) }
      guard UIApplication.shared.isProtectedDataAvailable else { end(); return .failed(.needsUnlock) }
      armExpiry(.seconds(8))
      for message in messages {
        if case .interrupt = message {
          pending.removeAll { if case .audio = $0 { true } else { false } }
          quietUntil = .now + .milliseconds(300)
        }
        channel?.send(message)
      }
      let batch = Array(pending.prefix(6))
      pending.removeFirst(batch.count)
      if batch.contains(where: { if case .ended = $0 { true } else { false } }) { end() }
      return .messages(batch)
    case let .end(id):
      if active == id { end() }
      return .messages([])
    }
  }

  private func receive(_ event: LiveDownlink) {
    if case .audio = event, ContinuousClock.now < quietUntil { return }
    if pending.count >= 32 {
      if let index = pending.firstIndex(where: { if case .audio = $0 { true } else { false } }) {
        pending.remove(at: index)
      } else { pending.removeFirst() }
    }
    pending.append(event)
  }

  private func armExpiry(_ duration: Duration) {
    expiry?.cancel()
    expiry = Task {
      do { try await Task.sleep(for: duration) } catch { return }
      end()
    }
  }

  func end() {
    expiry?.cancel()
    expiry = nil
    channel?.send(.close)
    channel = nil
    active = nil
    pending.removeAll()
    quietUntil = .now
  }
}
#endif
