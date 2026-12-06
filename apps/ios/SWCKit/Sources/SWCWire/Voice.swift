import Foundation

// Voice for Percy on the phone (1690). The computer owns the GPT-Live
// WebSocket and relays audio over the paired connection (D-08); these are
// the messages on that stream and the voice status the phone reads. The same
// shapes live in `packages/contracts/src/voice.ts`, and both sides decode the
// shared fixtures in `Tests/SWCWireTests/Fixtures/voice.json`.
//
// Audio is 24 kHz mono 16-bit little-endian PCM, base64 in JSON, in 20 ms
// frames (480 samples).

/// Why GPT-Live cannot run a turn now. Each one falls back to built-in voice.
public enum LiveUnavailable: String, Error, Codable, Hashable, Sendable {
  /// No OpenAI voice key saved on the computer.
  case notSetUp
  /// The computer or its voice bridge cannot be reached.
  case unreachable
  /// This month's spend limit is reached (1690 AC-04).
  case spendLimit
  /// The session's time limit is reached.
  case sessionLimit
  /// This phone or computer does not have the live transport yet.
  case unsupported
}

/// Opens a live session. Same `turnId` on a retry opens one session.
public struct LiveSessionRequest: Codable, Hashable, Sendable {
  public var turnId: String
  public var locale: String
  public init(turnId: String, locale: String) {
    self.turnId = turnId
    self.locale = locale
  }
}

/// The computer's answer to `LiveSessionRequest`.
public struct LiveSessionInfo: Codable, Hashable, Sendable {
  public var sessionId: String
  /// Seconds left before the session's time limit.
  public var secondsLeft: Int
  public init(sessionId: String, secondsLeft: Int) {
    self.sessionId = sessionId
    self.secondsLeft = secondsLeft
  }
}

/// Phone to computer on the live stream.
public enum LiveUplink: Hashable, Sendable {
  /// One microphone frame, numbered from 0 per session so the computer can
  /// drop a duplicate after a reconnect.
  case audio(seq: Int, pcm: Data)
  /// The driver spoke over the answer: stop the service's current response.
  case interrupt
  /// End the session.
  case close
}

/// Computer to phone on the live stream.
public enum LiveDownlink: Hashable, Sendable {
  /// A piece of Percy's spoken answer.
  case audio(pcm: Data)
  /// The service heard the driver start speaking.
  case speechStarted
  /// Words the service heard.
  case heard(text: String)
  /// The session ended. `reason` is a `LiveUnavailable` raw value, or nil
  /// for a normal end; an unknown value reads as unreachable.
  case ended(reason: String?)
}

/// Spend on GPT-Live this month, as the computer counts it.
public struct VoiceSpend: Codable, Hashable, Sendable {
  public var usedCents: Int
  public var limitCents: Int

  public init(usedCents: Int, limitCents: Int) {
    self.usedCents = usedCents
    self.limitCents = limitCents
  }

  public var label: String { "\(Self.dollars(usedCents)) of \(Self.dollars(limitCents)) this month" }

  static func dollars(_ cents: Int) -> String {
    String(format: "$%d.%02d", cents / 100, cents % 100)
  }
}

/// What the computer can do for the phone's voice now (1690 AC-08). The
/// phone's settings follow it: GPT-Live and Talk while locked stay off until
/// the computer says they are ready.
public struct VoiceStatus: Codable, Hashable, Sendable {
  public var gptLiveReady: Bool
  /// Why GPT-Live is not ready, when it is not.
  public var gptLiveProblem: LiveUnavailable?
  /// The computer can mint the voice-only key for the locked phone.
  public var lockedPhoneReady: Bool
  public var spend: VoiceSpend?

  public init(gptLiveReady: Bool, gptLiveProblem: LiveUnavailable? = nil, lockedPhoneReady: Bool, spend: VoiceSpend? = nil) {
    self.gptLiveReady = gptLiveReady
    self.gptLiveProblem = gptLiveProblem
    self.lockedPhoneReady = lockedPhoneReady
    self.spend = spend
  }

  /// A computer that does not know about voice yet.
  public static let unavailable = VoiceStatus(gptLiveReady: false, gptLiveProblem: .unsupported, lockedPhoneReady: false)

  enum CodingKeys: String, CodingKey { case gptLiveReady, gptLiveProblem, lockedPhoneReady, spend }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    gptLiveReady = try c.decodeIfPresent(Bool.self, forKey: .gptLiveReady) ?? false
    // A problem this build does not know reads as unsupported, never as a failure.
    gptLiveProblem = try c.decodeIfPresent(String.self, forKey: .gptLiveProblem).map { LiveUnavailable(rawValue: $0) ?? .unsupported }
    lockedPhoneReady = try c.decodeIfPresent(Bool.self, forKey: .lockedPhoneReady) ?? false
    spend = try c.decodeIfPresent(VoiceSpend.self, forKey: .spend)
  }
}

// MARK: - Coding: `{"type": ...}` objects, PCM as base64 strings

private enum VoiceKeys: String, CodingKey { case type, seq, pcm, text, reason }

private func decodePCM(_ c: KeyedDecodingContainer<VoiceKeys>) throws -> Data {
  let text = try c.decode(String.self, forKey: .pcm)
  guard let data = Data(base64Encoded: text) else {
    throw DecodingError.dataCorruptedError(forKey: .pcm, in: c, debugDescription: "pcm is not base64")
  }
  return data
}

extension LiveUplink: Codable {
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: VoiceKeys.self)
    switch try c.decode(String.self, forKey: .type) {
    case "audio": self = .audio(seq: try c.decode(Int.self, forKey: .seq), pcm: try decodePCM(c))
    case "interrupt": self = .interrupt
    case "close": self = .close
    case let other: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "unknown uplink \(other)")
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: VoiceKeys.self)
    switch self {
    case let .audio(seq, pcm):
      try c.encode("audio", forKey: .type)
      try c.encode(seq, forKey: .seq)
      try c.encode(pcm.base64EncodedString(), forKey: .pcm)
    case .interrupt: try c.encode("interrupt", forKey: .type)
    case .close: try c.encode("close", forKey: .type)
    }
  }
}

extension LiveDownlink: Codable {
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: VoiceKeys.self)
    switch try c.decode(String.self, forKey: .type) {
    case "audio": self = .audio(pcm: try decodePCM(c))
    case "speechStarted": self = .speechStarted
    case "heard": self = .heard(text: try c.decode(String.self, forKey: .text))
    case "ended": self = .ended(reason: try c.decodeIfPresent(String.self, forKey: .reason))
    case let other: throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "unknown downlink \(other)")
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: VoiceKeys.self)
    switch self {
    case let .audio(pcm):
      try c.encode("audio", forKey: .type)
      try c.encode(pcm.base64EncodedString(), forKey: .pcm)
    case .speechStarted: try c.encode("speechStarted", forKey: .type)
    case let .heard(text):
      try c.encode("heard", forKey: .type)
      try c.encode(text, forKey: .text)
    case let .ended(reason):
      try c.encode("ended", forKey: .type)
      try c.encode(reason, forKey: .reason)
    }
  }
}
