import Foundation

/// Why GPT-Live cannot run a turn now. Each one falls back to the built-in engine.
public enum LiveUnavailable: String, Error, Hashable, Sendable {
  /// No OpenAI voice key saved on the computer.
  case notSetUp
  /// The computer or its voice bridge cannot be reached.
  case unreachable
  /// This month's spend limit is reached (1690 AC-04).
  case spendLimit
  /// The session's time limit is reached.
  case sessionLimit
  /// This phone does not have the live transport yet.
  case unsupported
}

/// What the phone asks the computer for when a live turn starts. The
/// computer owns the key, the session and the spend (1690 D-06, AC-04).
public struct LiveSessionRequest: Codable, Hashable, Sendable {
  /// Same id as the voice turn, so a retried request opens one session.
  public var turnId: String
  public var locale: String
  public init(turnId: String, locale: String) {
    self.turnId = turnId
    self.locale = locale
  }
}

/// What the computer answers.
public struct LiveSessionInfo: Codable, Hashable, Sendable {
  public var sessionId: String
  /// Seconds left before the session's time limit.
  public var secondsLeft: Int
  public init(sessionId: String, secondsLeft: Int) {
    self.sessionId = sessionId
    self.secondsLeft = secondsLeft
  }
}

/// What a live session tells the phone.
public enum LiveEvent: Hashable, Sendable {
  /// A piece of Percy's spoken answer, ready to play.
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
