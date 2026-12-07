import Foundation

/// What the phone sends the computer on a live voice stream (1690 D-08).
/// The computer owns the GPT-Live WebSocket and relays audio both ways.
/// Audio is 24 kHz mono 16-bit little-endian PCM, base64 in JSON.
public enum LiveUplink: Codable, Hashable, Sendable {
  /// One microphone frame, numbered from 0 per session so the computer can
  /// drop a duplicate after a reconnect.
  case audio(seq: Int, pcm: Data)
  /// The driver spoke over the answer: stop the service's current response.
  case interrupt
  /// End the session.
  case close
}

/// What the computer sends back on that stream.
public enum LiveDownlink: Codable, Hashable, Sendable {
  /// A piece of Percy's spoken answer.
  case audio(pcm: Data)
  /// The service heard the driver start speaking.
  case speechStarted
  /// Words the service heard.
  case heard(text: String)
  /// The session ended. `reason` is a `LiveUnavailable` raw value, or nil
  /// for a normal close; an unknown value reads as unreachable.
  case ended(reason: String?)
}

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
    seq = 0
    do {
      let info = try await channel.open(request) { [weak self] message in self?.receive(message) }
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
    case let .heard(text): onEvent?(.heard(text))
    case let .ended(reason):
      open = false
      onEvent?(.ended(reason.map { LiveUnavailable(rawValue: $0) ?? .unreachable }))
    }
  }
}
