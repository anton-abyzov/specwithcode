import Foundation

/// What a live session tells the phone.
public enum LiveEvent: Hashable, Sendable {
  /// A piece of Persi's spoken answer, ready to play.
  case outputAudio(Data)
  /// The service heard the driver start speaking.
  case inputSpeechStarted
  /// The computer acted on an interrupt: audio after this belongs to a new reply.
  case outputInterrupted
  /// Words the service heard, for the record.
  case heard(String)
  /// The session ended; nil is a normal close.
  case ended(LiveUnavailable?)
}

/// Why a live session ended, for the person and for the log (1742 AC-03).
public enum LiveEndCause: String, Hashable, Sendable {
  /// The person ended it.
  case user
  /// The Mac closed it without a reason. Its quiet window ends this way, and
  /// so does a session another start from the same iPhone replaced: the wire
  /// gives both no reason, so this does not claim which.
  case macClosed
  case timeLimit
  case budget
  /// iOS took the iPhone's background time back.
  case phonePaused
  /// The iPhone is locked and may not carry this session.
  case phoneLocked
  /// The iPhone ended it for another reason (another watch took over).
  case phoneEnded
  /// The iPhone stopped answering the Watch.
  case phoneSilent
  /// The Watch stopped asking the iPhone.
  case watchSilent
  /// Persi's Mac ended it or could not be reached.
  case macEnded
  case audioInterrupted
  /// The Watch app left the screen it runs on.
  case leftScreen
  /// No words for minutes with the wrist down: the Watch closed it to save battery.
  case wristDownQuiet
  case unsupported

  /// What the session's last message says.
  public init(ended problem: LiveUnavailable?) {
    switch problem {
    case nil: self = .macClosed
    case .sessionLimit: self = .timeLimit
    case .spendLimit: self = .budget
    case .phoneSuspended: self = .phonePaused
    case .needsUnlock, .lockedDisabled, .lockedOff: self = .phoneLocked
    case .phoneUnreachable, .phoneIncompatible: self = .phoneSilent
    case .unreachable, .notSetUp: self = .macEnded
    case .unsupported: self = .unsupported
    }
  }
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
