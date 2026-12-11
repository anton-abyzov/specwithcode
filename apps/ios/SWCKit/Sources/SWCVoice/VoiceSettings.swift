import Foundation
import Observation
import SWCSync
import SWCWire
import SWCWatchCore

/// Which engine runs a voice turn.
public enum VoiceEngineChoice: String, CaseIterable, Identifiable, Sendable {
  /// Apple speech on this phone; free.
  case builtIn
  /// OpenAI GPT-Live through the computer's voice bridge, on the owner's key.
  case gptLive

  public var id: String { rawValue }

  public var label: String {
    switch self {
    case .builtIn: "Built-in"
    case .gptLive: "GPT-Live"
    }
  }
}

/// Where the phone reads what the computer can do for voice and this
/// month's spend (1690 AC-08). The computer owns both; a computer without
/// the voice RPC reads as `VoiceStatus.unavailable`.
@MainActor
public protocol VoiceStatusSource: AnyObject {
  /// Nil when the computer could not be asked; the last answer then stands.
  func voiceStatus() async -> VoiceStatus?
  /// The same, saying whether the computer itself answered (1795 AC-02).
  func voiceAnswer() async -> VoiceStatusAnswer
}

/// What asking a computer for its voice status gave.
public enum VoiceStatusAnswer: Hashable, Sendable {
  /// The computer's own status.
  case answered(VoiceStatus)
  /// The call failed (no such call, refused, unreadable): it reads as
  /// unavailable, but says nothing about the owner's switches.
  case failed
  /// The computer could not be reached.
  case none
}

extension VoiceStatusSource {
  public func voiceAnswer() async -> VoiceStatusAnswer {
    guard let status = await voiceStatus() else { return .none }
    return .answered(status)
  }
}

/// The phone's voice settings (1690 AC-08). Kept in the App Group's defaults
/// when this build has the group, so the App Shortcuts and the Live Activity
/// read the same values; in this app's own defaults otherwise.
@MainActor
@Observable
public final class VoiceSettings {
  public nonisolated static let appGroup = "group.com.specwithcode.ios"
  nonisolated static let engineKey = "swc.voice.engine"
  nonisolated static let lockedKey = "swc.voice.lockedPhone"
  nonisolated static let liveVoiceKey = "swc.voice.liveVoice"

  public static let consentLine = "GPT-Live sends what you say to OpenAI, on your own OpenAI key saved on your computer. Built-in keeps speech on this iPhone when your language allows."
  public static let lockedSubtitle = "Anyone who can use Persi from your Lock Screen or paired Watch can ask about your work and request actions. Your usual approvals still require a tap."
  /// Under Talk while locked (1795 AC-04): why the app keeps running during a Watch session.
  public static let watchKeepAliveLine = "While you talk on Apple Watch, Persi keeps running on this iPhone, also when it is locked."
  public static let noSpend = "Shown once your computer counts it"
  public static let notYetLine = "GPT-Live and Talk while locked arrive with a Persi update on your computer."

  /// What the computer last reported. GPT-Live and the locked-phone key need
  /// its voice RPCs (1690 T-04 to T-06); until it says they are ready, both
  /// controls stay visible and off. Not saved: read again on each visit.
  public private(set) var status: VoiceStatus = .unavailable

  public var gptLiveReady: Bool { status.gptLiveReady }
  public var lockedPhoneReady: Bool { status.lockedPhoneReady }
  public var spend: VoiceSpend? { status.spend }

  /// The voices the computer offers for live sessions (1705), GPT-Live's first.
  public var voices: [LiveVoice] { status.voices ?? [] }

  /// The chosen voice as the computer listed it; nil while it is not listed.
  public var liveVoice: LiveVoice? {
    let id = liveVoiceId ?? LiveVoice.defaultId
    return voices.first { $0.id == id }
  }

  /// "Marin", or "Default" before the computer has listed its voices.
  public var liveVoiceLabel: String { liveVoice?.name ?? "Default" }

  /// The engine a turn runs on: GPT-Live only while the computer has it ready.
  public var effectiveEngine: VoiceEngineChoice { engine == .gptLive && gptLiveReady ? .gptLive : .builtIn }

  /// Takes the computer's status. Talk while locked turns itself off only
  /// when the computer itself says it no longer mints the voice-only key
  /// (`lockedPhoneVoice: false`); a status read from a failed call
  /// (`explicit: false`) never does (1795 AC-02).
  public func apply(_ status: VoiceStatus, explicit: Bool = true) {
    self.status = status
    if explicit, !status.lockedPhoneVoice, worksWhenLocked { worksWhenLocked = false }
  }

  public func refresh(from source: (any VoiceStatusSource)?) async {
    guard let source else { return apply(.unavailable, explicit: false) }
    switch await source.voiceAnswer() {
    case let .answered(status): apply(status)
    // A failed call is not a "no" from the owner: keep the switch.
    case .failed: apply(.unavailable, explicit: false)
    // Offline for a moment is not a "no": keep the owner's settings.
    case .none: return
    }
  }

  @ObservationIgnored private let defaults: UserDefaults

  public var engine: VoiceEngineChoice {
    didSet { defaults.set(engine.rawValue, forKey: Self.engineKey) }
  }

  /// Off by default (1690 D-02).
  public var worksWhenLocked: Bool {
    didSet { defaults.set(worksWhenLocked, forKey: Self.lockedKey) }
  }

  /// The live voice for Persi from this iPhone and its Watch (1705); nil is the computer's default.
  public var liveVoiceId: String? {
    didSet { defaults.set(liveVoiceId, forKey: Self.liveVoiceKey) }
  }

  public init(defaults: UserDefaults = VoiceSettings.sharedDefaults()) {
    self.defaults = defaults
    engine = defaults.string(forKey: Self.engineKey).flatMap(VoiceEngineChoice.init(rawValue:)) ?? .builtIn
    worksWhenLocked = defaults.bool(forKey: Self.lockedKey)
    liveVoiceId = defaults.string(forKey: Self.liveVoiceKey)
  }

  public static let shared = VoiceSettings()

  /// The App Group's defaults when this build carries the group.
  public nonisolated static func sharedDefaults() -> UserDefaults {
    if FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) != nil,
       let group = UserDefaults(suiteName: appGroup) {
      return group
    }
    return .standard
  }
}

extension WatchVoice {
  /// The watch's row for a live voice (1705 AC-05).
  public init(_ voice: LiveVoice) {
    self.init(id: voice.id, name: voice.name, provider: voice.provider == .elevenLabs ? "ElevenLabs" : "GPT-Live", detail: voice.description)
  }
}

extension VoiceSettings {
  /// The voices and the choice as the watch shows them, ElevenLabs first, within
  /// `WatchLimits.voices`: every GPT-Live voice and the chosen one always fit,
  /// ElevenLabs voices fill the rest.
  public var watchVoices: (choices: [WatchVoice], chosen: String?) {
    let chosen = liveVoiceId ?? (voices.isEmpty ? nil : LiveVoice.defaultId)
    let gpt = Array(voices.filter { $0.provider != .elevenLabs }.prefix(WatchLimits.voices))
    let room = WatchLimits.voices - gpt.count
    var eleven = voices.filter { $0.provider == .elevenLabs }
    if eleven.count > room {
      let picked = eleven.first { $0.id == chosen }
      eleven = Array(eleven.prefix(room))
      if let picked, room > 0, !eleven.contains(where: { $0.id == picked.id }) { eleven[room - 1] = picked }
    }
    return ((eleven + gpt).map(WatchVoice.init), chosen)
  }
}

/// Edits only one field on the machine bound to this RPC. In particular,
/// changing voice or provider must never send a previously entered key.
public enum ReplyVoiceEdit {
  case provider(String), key(String), voice(String)

  var fields: [String: JSONValue] {
    switch self {
    case let .provider(value): ["provider": .string(value)]
    case let .key(value): ["elevenLabsApiKey": .string(value)]
    case let .voice(value): ["elevenLabsVoiceId": .string(value)]
    }
  }
}

@MainActor
public enum ReplyVoicePreferences {
  public static func load(_ rpc: any VoiceRpc) async throws -> ReplyVoiceSettings {
    try await read(rpc, method: .serverGetSettings, payload: .object([:]))
  }

  public static func save(_ edit: ReplyVoiceEdit, on rpc: any VoiceRpc) async throws -> ReplyVoiceSettings {
    try await read(rpc, method: .serverUpdateSettings, payload: .object(["patch": .object(["voice": .object(edit.fields)])]))
  }

  private static func read(_ rpc: any VoiceRpc, method: RpcMethod, payload: JSONValue) async throws -> ReplyVoiceSettings {
    let result = try await rpc.call(method.rawValue, payload)
    guard let voice = try result.decode(ServerSettings.self).voice else { throw CocoaError(.featureUnsupported) }
    return voice
  }

  public static func accountVoiceId(_ voice: LiveVoice) -> String? {
    let prefix = "elevenlabs:"
    guard voice.provider == .elevenLabs, voice.id.hasPrefix(prefix), voice.id.count > prefix.count else { return nil }
    return String(voice.id.dropFirst(prefix.count))
  }
}
