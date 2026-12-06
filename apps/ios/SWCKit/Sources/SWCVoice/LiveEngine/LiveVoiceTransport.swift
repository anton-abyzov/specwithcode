import Foundation

/// What a live session tells the phone.
public enum LiveEvent: Hashable, Sendable {
  /// A piece of Persi's spoken answer, ready to play.
  case outputAudio(Data)
  /// The service heard the driver start speaking.
  case inputSpeechStarted
  /// Words the service heard, for the record.
  case heard(String)
  /// The session ended; nil is a normal close.
  case ended(LiveUnavailable?)
}

/// One live session, whatever carries it: WebRTC on the phone or audio
/// relayed by the computer (see the increment's device-spike report). The
/// voice core only depends on this.
@MainActor
public protocol LiveVoiceTransport: AnyObject {
  var onEvent: ((LiveEvent) -> Void)? { get set }
  /// Opens the session through the computer. Throws `LiveUnavailable`.
  func start(_ request: LiveSessionRequest) async throws -> LiveSessionInfo
  /// Microphone audio, 24 kHz mono 16-bit PCM.
  func send(_ audio: Data)
  /// Stops what the service is saying now: the driver spoke over it.
  func interruptOutput()
  func stop()
}

/// The transport until the computer's voice RPC lands (1690 T-05): every
/// live turn falls back to the built-in engine.
@MainActor
public final class UnavailableLiveTransport: LiveVoiceTransport {
  public var onEvent: ((LiveEvent) -> Void)?
  public init() {}
  public func start(_ request: LiveSessionRequest) async throws -> LiveSessionInfo { throw LiveUnavailable.unsupported }
  public func send(_ audio: Data) {}
  public func interruptOutput() {}
  public func stop() {}
}
