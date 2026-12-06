import Foundation
import Observation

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

/// Spend on GPT-Live this month, as the computer counts it.
public struct VoiceSpend: Hashable, Sendable {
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

/// Where the phone reads this month's spend. The computer owns the count
/// (1690 T-06); until its voice RPC is reachable, there is none to show.
@MainActor
public protocol VoiceSpendSource: AnyObject {
  func monthSpend() async -> VoiceSpend?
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

  public static let consentLine = "GPT-Live sends what you say to OpenAI, on your own OpenAI key saved on your computer. Built-in keeps speech on this iPhone when your language allows."
  public static let lockedSubtitle = "Ask SpecWithCode from the Lock Screen. A voice-only key can talk to Percy and nothing else: no cards, threads or settings."
  public static let noSpend = "Shown once your computer counts it"
  public static let notYetLine = "GPT-Live and Talk while locked arrive with a SpecWithCode update on your computer."

  /// GPT-Live and the locked-phone key need the computer's voice RPCs
  /// (1690 T-04 to T-06). Until they ship, both controls stay visible and off.
  public static let gptLiveReady = false
  public static let lockedPhoneReady = false

  @ObservationIgnored private let defaults: UserDefaults

  public var engine: VoiceEngineChoice {
    didSet { defaults.set(engine.rawValue, forKey: Self.engineKey) }
  }

  /// Off by default (1690 D-02).
  public var worksWhenLocked: Bool {
    didSet { defaults.set(worksWhenLocked, forKey: Self.lockedKey) }
  }

  public init(defaults: UserDefaults = VoiceSettings.sharedDefaults()) {
    self.defaults = defaults
    engine = defaults.string(forKey: Self.engineKey).flatMap(VoiceEngineChoice.init(rawValue:)) ?? .builtIn
    worksWhenLocked = defaults.bool(forKey: Self.lockedKey)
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
