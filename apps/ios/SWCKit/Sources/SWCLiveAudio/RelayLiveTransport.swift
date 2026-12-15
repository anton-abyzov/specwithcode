import Foundation

/// The paired-connection stream the computer exposes (M5 server lane, 1690
/// T-05). The phone's sync layer implements it once the RPC lands; tests use
/// a fake.
@MainActor
public protocol LiveRelayChannel: AnyObject {
  /// Opens the session. Throws `LiveUnavailable`; any other error reads as unreachable.
  func open(_ request: LiveSessionRequest, onMessage: @escaping @MainActor (LiveDownlink) -> Void) async throws -> LiveSessionInfo
  func send(_ message: LiveUplink)
  /// Drops the stream without a close message, for a lost connection.
  func cancel()
}

/// GPT-Live through the computer: no key and no third-party package on the
/// phone (1690 D-08).
@MainActor
public final class RelayLiveTransport: LiveVoiceTransport {
  public var onEvent: ((LiveEvent) -> Void)?
  private let channel: any LiveRelayChannel
  private var seq = 0
  private var open = false

  public init(channel: any LiveRelayChannel) {
    self.channel = channel
  }

  public func start(_ request: LiveSessionRequest) async throws -> LiveSessionInfo {
    do {
      let info = try await channel.open(request) { [weak self] message in self?.receive(message) }
      seq = info.nextSeq
      open = true
      return info
    } catch let problem as LiveUnavailable {
      throw problem
    } catch {
      throw LiveUnavailable.unreachable
    }
  }

  public func send(_ audio: Data) {
    guard open, !audio.isEmpty else { return }
    channel.send(.audio(seq: seq, pcm: audio))
    seq += 1
  }

  public func interruptOutput() {
    guard open else { return }
    channel.send(.interrupt)
  }

  public func stop() {
    guard open else { return }
    open = false
    channel.send(.close)
  }

  private func receive(_ message: LiveDownlink) {
    switch message {
    case let .audio(pcm): onEvent?(.outputAudio(pcm))
    case .speechStarted: onEvent?(.inputSpeechStarted)
    case .interrupted: onEvent?(.outputInterrupted)
    case let .heard(text): onEvent?(.heard(text))
    case let .ended(reason):
      open = false
      onEvent?(.ended(LiveUnavailable.ended(reason)))
    }
  }
}
