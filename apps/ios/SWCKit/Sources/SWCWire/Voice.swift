import Foundation

// Voice for Persi on the phone (1690). The computer owns the GPT-Live
// WebSocket and relays audio over the paired connection (D-08). Source of
// truth: `packages/contracts/src/voice.ts` and `voiceMethods.ts`. Both sides
// decode the same fixtures (`Tests/SWCWireTests/Fixtures/voice.*.json`,
// copied from `packages/contracts/src/voice.fixtures/`).
//
// Audio is 24 kHz mono 16-bit little-endian PCM, base64 (standard, padded).
// Uplink frames are 20 ms; downlink pieces vary, up to 100 ms.

/// The voice calls on the machine socket. Ids keep `percy`; people read Persi.
public enum VoiceMethod {
  public static let synthesize = "voice.synthesize"
  /// One finished built-in utterance to ElevenLabs Scribe on the computer (1886).
  public static let transcribe = "voice.transcribe"
  public static let ask = "voice.ask"
  public static let reply = "voice.reply"
  public static let liveStart = "voice.liveStart"
  public static let liveStream = "voice.liveStream"
  public static let liveSend = "voice.liveSend"
  public static let liveEnd = "voice.liveEnd"
  public static let status = "voice.status"
  /// At most this many uplink messages per `voice.liveSend`.
  public static let sendMax = 25
}

/// MP3 bytes decoded directly from the server's base64 reply.
public struct VoiceSynthesizeResult: Decodable, Sendable {
  public let audio: Data
}

/// `voice.transcribe` (1886): one utterance, 16 kHz mono 16-bit
/// little-endian PCM, from 100 ms to 60 s, as standard padded base64.
public struct VoiceTranscribeRequest: Codable, Hashable, Sendable {
  public static let minBytes = 3_200
  public static let maxBytes = 60 * 16_000 * 2
  public var pcm: Data
  /// The recognizer's locale; the computer sends only its language.
  public var language: String?
  public init(pcm: Data, language: String? = nil) {
    self.pcm = pcm
    self.language = language
  }
}

/// What Scribe heard, and the language it heard it in.
public struct VoiceTranscribeResult: Codable, Hashable, Sendable {
  public var text: String
  public var language: String?
  public init(text: String, language: String? = nil) {
    self.text = text
    self.language = language
  }
}

/// Why GPT-Live cannot run a turn now. Each one falls back to built-in voice.
public enum LiveUnavailable: String, Error, Codable, Hashable, Sendable {
  case notSetUp
  case phoneUnreachable
  case phoneIncompatible
  case unreachable
  case spendLimit
  case sessionLimit
  case unsupported
  /// The owner turned locked-phone voice off on the Mac.
  case lockedOff
  /// The phone is locked and has no voice login to use.
  case needsUnlock
  /// The phone is locked and Talk while locked is off on it (1702 T-08).
  case lockedDisabled
  /// iOS ended the iPhone's background time during a Watch live session; a
  /// new one may start at once (1702 T-08).
  case phoneSuspended

  /// The `ended` reason as a cause; nil is a normal end. Tolerates both the
  /// camel-case and the dashed spellings of the limit reasons.
  public static func ended(_ reason: String?) -> LiveUnavailable? {
    guard let reason else { return nil }
    switch reason {
    case "spendLimit", "spend-limit", "monthlyCap", "monthly-cap": return .spendLimit
    case "timeLimit", "time-limit", "sessionLimit", "session-limit": return .sessionLimit
    case "lockedOff", "locked-off", "lockedPhoneOff", "locked-phone-off", "switchedOff", "switched-off": return .lockedOff
    case "phone", "idle", "closed", "normal": return nil
    default: return LiveUnavailable(rawValue: reason) ?? .unreachable
    }
  }

  /// A limit the Mac stopped the session at; the phone says so itself.
  public var isLimit: Bool { self == .spendLimit || self == .sessionLimit }
}

public enum VoiceSurface: String, Codable, Hashable, Sendable {
  case phone, carplay, siri, watch
}

/// `voice.liveStart`. Same `turnId` (8 to 64 of `A-Za-z0-9_-`) on a retry
/// returns the session already open.
public struct LiveSessionRequest: Codable, Hashable, Sendable {
  public var turnId: String
  public var locale: String?
  public var surface: VoiceSurface?
  /// A `LiveVoice.id` (1705); nil, unknown or not usable now is the computer's default.
  public var voice: String?
  public init(turnId: String, locale: String? = nil, surface: VoiceSurface? = nil, voice: String? = nil) {
    self.turnId = turnId
    self.locale = locale
    self.surface = surface
    self.voice = voice
  }
}

/// A voice a live session can speak in (1705): `gpt:<name>` for GPT-Live's
/// own voices, `elevenlabs:<id>` for a voice in the owner's ElevenLabs
/// account, which the computer speaks GPT-Live's answers in.
public struct LiveVoice: Codable, Hashable, Sendable, Identifiable {
  public enum Provider: String, Codable, Hashable, Sendable {
    case gptLive, elevenLabs
  }

  public var id: String
  public var name: String
  public var provider: Provider
  public var description: String?

  public init(id: String, name: String, provider: Provider, description: String? = nil) {
    self.id = id
    self.name = name
    self.provider = provider
    self.description = description
  }

  enum CodingKeys: String, CodingKey { case id, name, provider, description }

  /// A provider this phone does not know yet reads as GPT-Live, never as a failure.
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    id = try c.decode(String.self, forKey: .id)
    name = try c.decode(String.self, forKey: .name)
    provider = (try? c.decode(Provider.self, forKey: .provider)) ?? .gptLive
    description = try c.decodeIfPresent(String.self, forKey: .description)
  }

  /// The computer's default when nothing is chosen.
  public static let defaultId = "gpt:marin"
}

/// `voice.liveStart`'s answer.
public struct LiveSessionInfo: Codable, Hashable, Sendable {
  public var sessionId: String
  public var secondsLeft: Int
  /// The next uplink seq the computer expects: 0 for a new session.
  public var nextSeq: Int
  public var endsAt: String?
  public var monthlySpentUsd: Double?
  public var monthlyCapUsd: Double?
  /// The voice the session speaks in (1705); nil from an older computer.
  public var voice: String?

  public init(sessionId: String, secondsLeft: Int, nextSeq: Int = 0, endsAt: String? = nil, monthlySpentUsd: Double? = nil, monthlyCapUsd: Double? = nil, voice: String? = nil) {
    self.sessionId = sessionId
    self.secondsLeft = secondsLeft
    self.nextSeq = nextSeq
    self.endsAt = endsAt
    self.monthlySpentUsd = monthlySpentUsd
    self.monthlyCapUsd = monthlyCapUsd
    self.voice = voice
  }

  enum CodingKeys: String, CodingKey { case sessionId, secondsLeft, nextSeq, endsAt, monthlySpentUsd, monthlyCapUsd, voice }

  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    sessionId = try c.decode(String.self, forKey: .sessionId)
    secondsLeft = try c.decode(Int.self, forKey: .secondsLeft)
    nextSeq = try c.decodeIfPresent(Int.self, forKey: .nextSeq) ?? 0
    endsAt = try c.decodeIfPresent(String.self, forKey: .endsAt)
    monthlySpentUsd = try c.decodeIfPresent(Double.self, forKey: .monthlySpentUsd)
    monthlyCapUsd = try c.decodeIfPresent(Double.self, forKey: .monthlyCapUsd)
    voice = try c.decodeIfPresent(String.self, forKey: .voice)
  }
}

/// Phone to computer, inside `voice.liveSend`.
public enum LiveUplink: Hashable, Sendable {
  /// One 20 ms microphone frame. Seqs count from 0 per session; the computer
  /// drops any below the next it expects, so a resent batch is harmless.
  case audio(seq: Int, pcm: Data)
  /// The driver spoke over the answer.
  case interrupt
  case close
}

/// Computer to phone, on `voice.liveStream`. `ended` is always last.
public enum LiveDownlink: Hashable, Sendable {
  case audio(pcm: Data)
  case speechStarted
  case heard(text: String)
  /// The computer dropped the reply it was sending: audio after this is a new
  /// reply (1886 AC-04). Older computers never send it.
  case interrupted
  /// The audio after this is in this voice (`gpt:<name>` or
  /// `elevenlabs:<id>`), sent when it changes: a reply ElevenLabs could not
  /// speak plays in GPT-Live's voice (1886). Older computers never send it.
  case voice(id: String)
  /// nil is a normal end; otherwise a `LiveUnavailable` raw value.
  case ended(reason: String?)
}

public struct LiveSessionRef: Codable, Hashable, Sendable {
  public var sessionId: String
  public init(sessionId: String) { self.sessionId = sessionId }
}

public struct LiveSendInput: Codable, Hashable, Sendable {
  public var sessionId: String
  public var messages: [LiveUplink]
  public init(sessionId: String, messages: [LiveUplink]) {
    self.sessionId = sessionId
    self.messages = messages
  }
}

public struct LiveSendResult: Codable, Hashable, Sendable {
  public var nextSeq: Int
  public init(nextSeq: Int) { self.nextSeq = nextSeq }
}

public struct LiveEndResult: Codable, Hashable, Sendable {
  public var spentUsd: Double
  /// phone, idle, session-limit, monthly-cap, openai or error.
  public var endedBy: String
}

/// Spend on GPT-Live this month, as the computer counts it.
public struct VoiceSpend: Codable, Hashable, Sendable {
  public var usedCents: Int
  public var limitCents: Int

  public init(usedCents: Int, limitCents: Int) {
    self.usedCents = usedCents
    self.limitCents = limitCents
  }

  public init(usedUsd: Double, limitUsd: Double) {
    self.init(usedCents: Int((usedUsd * 100).rounded()), limitCents: Int((limitUsd * 100).rounded()))
  }

  public var label: String { "\(Self.dollars(usedCents)) of \(Self.dollars(limitCents)) this month" }

  static func dollars(_ cents: Int) -> String {
    String(format: "$%d.%02d", cents / 100, cents % 100)
  }
}

/// `voice.status`: what the computer can do for the phone's voice now
/// (1690 AC-08). The phone's settings follow it.
public struct VoiceStatus: Codable, Hashable, Sendable {
  public var liveKeySaved: Bool
  public var liveAvailable: Bool
  /// Why live is not available, in words, when it is not.
  public var unavailable: String?
  public var monthlySpentUsd: Double
  public var monthlyCapUsd: Double
  public var sessionLimitMinutes: Double
  /// The computer mints voice-only logins for a locked phone (owner's switch, default off).
  public var lockedPhoneVoice: Bool
  /// ready, off, missing or not-started.
  public var percy: String
  /// Voices a live session can use, GPT-Live's first (1705); nil from an older computer.
  public var voices: [LiveVoice]?
  /// The computer can run `voice.transcribe` (1886); nil from an older one.
  public var transcribeAvailable: Bool?

  public init(liveKeySaved: Bool, liveAvailable: Bool, unavailable: String? = nil, monthlySpentUsd: Double = 0, monthlyCapUsd: Double = 0, sessionLimitMinutes: Double = 0, lockedPhoneVoice: Bool, percy: String = "ready", voices: [LiveVoice]? = nil, transcribeAvailable: Bool? = nil) {
    self.liveKeySaved = liveKeySaved
    self.liveAvailable = liveAvailable
    self.unavailable = unavailable
    self.monthlySpentUsd = monthlySpentUsd
    self.monthlyCapUsd = monthlyCapUsd
    self.sessionLimitMinutes = sessionLimitMinutes
    self.lockedPhoneVoice = lockedPhoneVoice
    self.percy = percy
    self.voices = voices
    self.transcribeAvailable = transcribeAvailable
  }

  /// A computer without the voice calls.
  public static let unavailable = VoiceStatus(liveKeySaved: false, liveAvailable: false, lockedPhoneVoice: false, percy: "missing")

  public var gptLiveReady: Bool { liveAvailable }
  public var lockedPhoneReady: Bool { lockedPhoneVoice }
  public var spend: VoiceSpend? { monthlyCapUsd > 0 ? VoiceSpend(usedUsd: monthlySpentUsd, limitUsd: monthlyCapUsd) : nil }

  /// Why GPT-Live would fall back, for the spoken notice.
  public var gptLiveProblem: LiveUnavailable? {
    if liveAvailable { return nil }
    if !liveKeySaved { return .notSetUp }
    if monthlyCapUsd > 0, monthlySpentUsd >= monthlyCapUsd { return .spendLimit }
    return .unsupported
  }
}

/// A refusal from the voice calls. `fallback == "builtin"` means carry on
/// with `voice.ask` and `voice.reply`.
public struct VoiceConverseError: Error, Codable, Hashable, Sendable {
  public var reason: String
  public var message: String
  public var fallback: String?

  public init(reason: String, message: String, fallback: String? = nil) {
    self.reason = reason
    self.message = message
    self.fallback = fallback
  }

  /// The refusal inside a failed call, if it is one.
  public init?(_ error: ServerError) {
    guard case .other(tag: "VoiceConverseError") = error.kind,
          let reason = error.raw["reason"]?.stringValue else { return nil }
    self.init(reason: reason, message: error.raw["message"]?.stringValue ?? error.message, fallback: error.raw["fallback"]?.stringValue)
  }

  /// The reason as the phone's fallback cause.
  public var unavailable: LiveUnavailable {
    switch reason {
    case "no-live-key": .notSetUp
    case "monthly-cap": .spendLimit
    case "upstream", "busy", "not-found", "update-hold": .unreachable
    default: .unsupported
    }
  }
}

/// The text a locked-phone voice login gets while the owner's switch is off.
public enum VoiceLockedPhone {
  public static let switchedOff = "Locked-phone voice is turned off on this machine."
  /// Names the Mac's switch and where it is (1795 AC-05).
  public static let switchedOffNotice = "Locked-phone voice is turned off on this machine. Unlock your phone to talk to Persi, or turn on Talk while your iPhone is locked in Persi's voice settings on your Mac."
  public static let unlockNotice = "Unlock your phone to talk to Persi."
  /// Talk while locked is off on this phone (1702 AC-06): how to turn it on.
  public static let offNotice = "Talk while locked is off. Unlock your phone to talk to Persi, or turn on Talk while locked in Persi on your iPhone."
  /// No voice login saved, or it expired or was refused: how to renew it.
  public static let renewNotice = "Talk while locked needs renewing. Unlock your phone and open Persi once, then ask again."
  /// The computer did not answer: nothing was lost, ask again.
  public static let retryNotice = "Could not reach your computer with Persi. Check that it is awake and online, then ask again."

  /// True when a voice-only login was refused because the switch is off: stop
  /// retrying it until the phone is unlocked, then use the full session.
  public static func isSwitchedOff(_ error: ServerError) -> Bool {
    if case .authorization = error.kind { return error.message.hasPrefix(switchedOff) }
    return false
  }
}

// MARK: - Built-in engine over the socket

public struct VoiceAskInput: Codable, Hashable, Sendable {
  public var utteranceId: String
  public var text: String
  public var surface: VoiceSurface
  public var language: String?
  public init(utteranceId: String, text: String, surface: VoiceSurface, language: String? = nil) {
    self.utteranceId = utteranceId
    self.text = text
    self.surface = surface
    self.language = language
  }
}

public struct VoiceAskResult: Codable, Hashable, Sendable {
  public var requestId: String
  /// started or queued.
  public var delivery: String
}

public struct VoiceReplyInput: Codable, Hashable, Sendable {
  public var requestId: String
  public var waitMs: Int
  public init(requestId: String, waitMs: Int) {
    self.requestId = requestId
    self.waitMs = waitMs
  }
}

public struct VoiceReplyResult: Codable, Hashable, Sendable {
  /// working, done, needs-you or failed.
  public var state: String
  public var spoken: String?
  public var more: Bool
}

// MARK: - Coding: `{"audio": {...}}`, `{"interrupt": {}}`, PCM as base64

private enum CaseKey: String, CodingKey { case audio, interrupt, close, speechStarted, heard, interrupted, voice, ended }
private enum FieldKey: String, CodingKey { case seq, pcm, text, reason, id }
private struct Empty: Codable {}

/// Only negotiated Watch property lists opt in. RPC and older peers use base64.
public let watchBinaryPCM = CodingUserInfoKey(rawValue: "watchBinaryPCM")!

private func pcm(_ decoder: any Decoder, _ c: KeyedDecodingContainer<FieldKey>) throws -> Data {
  if decoder.userInfo[watchBinaryPCM] as? Bool == true { return try c.decode(Data.self, forKey: .pcm) }
  let text = try c.decode(String.self, forKey: .pcm)
  guard let data = Data(base64Encoded: text) else {
    throw DecodingError.dataCorruptedError(forKey: .pcm, in: c, debugDescription: "pcm is not base64")
  }
  return data
}

private func onlyCase(_ c: KeyedDecodingContainer<CaseKey>) throws -> CaseKey {
  guard c.allKeys.count == 1, let key = c.allKeys.first else {
    throw DecodingError.dataCorrupted(.init(codingPath: c.codingPath, debugDescription: "expected one voice message key, got \(c.allKeys.map(\.stringValue))"))
  }
  return key
}

extension LiveUplink: Codable {
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CaseKey.self)
    switch try onlyCase(c) {
    case .audio:
      let f = try c.nestedContainer(keyedBy: FieldKey.self, forKey: .audio)
      self = .audio(seq: try f.decode(Int.self, forKey: .seq), pcm: try pcm(decoder, f))
    case .interrupt: self = .interrupt
    case .close: self = .close
    default: throw DecodingError.dataCorrupted(.init(codingPath: c.codingPath, debugDescription: "not an uplink message"))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CaseKey.self)
    switch self {
    case let .audio(seq, data):
      var f = c.nestedContainer(keyedBy: FieldKey.self, forKey: .audio)
      try f.encode(seq, forKey: .seq)
      if encoder.userInfo[watchBinaryPCM] as? Bool == true { try f.encode(data, forKey: .pcm) }
      else { try f.encode(data.base64EncodedString(), forKey: .pcm) }
    case .interrupt: try c.encode(Empty(), forKey: .interrupt)
    case .close: try c.encode(Empty(), forKey: .close)
    }
  }
}

extension LiveDownlink: Codable {
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: CaseKey.self)
    switch try onlyCase(c) {
    case .audio: self = .audio(pcm: try pcm(decoder, try c.nestedContainer(keyedBy: FieldKey.self, forKey: .audio)))
    case .speechStarted: self = .speechStarted
    case .interrupted: self = .interrupted
    case .heard: self = .heard(text: try c.nestedContainer(keyedBy: FieldKey.self, forKey: .heard).decode(String.self, forKey: .text))
    case .voice: self = .voice(id: try c.nestedContainer(keyedBy: FieldKey.self, forKey: .voice).decode(String.self, forKey: .id))
    case .ended: self = .ended(reason: try c.nestedContainer(keyedBy: FieldKey.self, forKey: .ended).decodeIfPresent(String.self, forKey: .reason))
    default: throw DecodingError.dataCorrupted(.init(codingPath: c.codingPath, debugDescription: "not a downlink message"))
    }
  }

  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: CaseKey.self)
    switch self {
    case let .audio(data):
      var f = c.nestedContainer(keyedBy: FieldKey.self, forKey: .audio)
      if encoder.userInfo[watchBinaryPCM] as? Bool == true { try f.encode(data, forKey: .pcm) }
      else { try f.encode(data.base64EncodedString(), forKey: .pcm) }
    case .speechStarted: try c.encode(Empty(), forKey: .speechStarted)
    case .interrupted: try c.encode(Empty(), forKey: .interrupted)
    case let .heard(text):
      var f = c.nestedContainer(keyedBy: FieldKey.self, forKey: .heard)
      try f.encode(text, forKey: .text)
    case let .voice(id):
      var f = c.nestedContainer(keyedBy: FieldKey.self, forKey: .voice)
      try f.encode(id, forKey: .id)
    case let .ended(reason):
      var f = c.nestedContainer(keyedBy: FieldKey.self, forKey: .ended)
      try f.encodeIfPresent(reason, forKey: .reason)
    }
  }
}
