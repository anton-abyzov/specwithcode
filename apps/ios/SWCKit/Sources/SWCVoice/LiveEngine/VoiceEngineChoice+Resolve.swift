import Foundation

/// Which engine a turn runs on, and what is said when GPT-Live cannot run it.
public struct ResolvedVoiceEngine: Hashable, Sendable {
  public var engine: VoiceEngineChoice
  /// Spoken before the turn when it falls back to built-in.
  public var notice: String?
}

public enum VoiceEngineResolver {
  public static func notice(for reason: LiveUnavailable) -> String {
    switch reason {
    case .notSetUp: "GPT-Live is not set up on your computer. Using built-in voice."
    case .unreachable: "Your computer is not reachable for GPT-Live. Using built-in voice."
    case .spendLimit: "You reached this month's GPT-Live limit. Using built-in voice."
    case .sessionLimit: "This GPT-Live session reached its time limit. Using built-in voice."
    case .unsupported: "GPT-Live is not available on this iPhone yet. Using built-in voice."
    }
  }

  /// `liveProblem` is why the last attempt to open GPT-Live failed, if it did.
  public static func resolve(chosen: VoiceEngineChoice, liveProblem: LiveUnavailable?) -> ResolvedVoiceEngine {
    guard chosen == .gptLive else { return ResolvedVoiceEngine(engine: .builtIn, notice: nil) }
    if let liveProblem { return ResolvedVoiceEngine(engine: .builtIn, notice: notice(for: liveProblem)) }
    return ResolvedVoiceEngine(engine: .gptLive, notice: nil)
  }
}
