import Foundation

/// What a voice turn is doing with sound, which decides the audio session.
public enum VoiceAudioUse: String, Hashable, Sendable, CaseIterable {
  /// No turn: the session is let go so other audio comes back.
  case idle
  /// The microphone is open for the driver's words.
  case listening
  /// The words are sent and Persi is working. The session stays active so
  /// the reply can play with the phone locked or the app in the background:
  /// iOS may refuse to activate a session from the background.
  case waiting
  /// A reply is read aloud; the microphone stays ready for barge-in.
  case speaking
}

/// The audio session a voice turn asks for, as plain values so the rule is
/// tested without a device. One session serves listening and speaking
/// (`playAndRecord` with `voiceChat`), so a reply never has to reopen the
/// microphone and echo cancellation stays on while it plays.
public struct VoiceAudioSetup: Hashable, Sendable {
  public enum Option: String, Hashable, Sendable, CaseIterable {
    case allowBluetoothHFP, allowBluetoothA2DP, defaultToSpeaker, duckOthers, mixWithOthers
  }

  public var category: String
  public var mode: String
  public var options: Set<Option>
  /// Whether the session is active at all. Only during a turn.
  public var active: Bool

  public static let inactive = VoiceAudioSetup(category: "playAndRecord", mode: "voiceChat", options: [], active: false)
}

public enum VoiceAudioPolicy {
  /// The iPhone relaying an Apple Watch live session (1795 AC-04): playback
  /// only and mixed with other audio, so it never records, never shows the
  /// microphone and never pauses the owner's music. It keeps the app
  /// running while locked; the audio itself is the Watch's, on the Watch.
  public static let relaying = VoiceAudioSetup(category: "playback", mode: "default", options: [.mixWithOthers], active: true)

  /// While a Watch session is relayed, a voice turn on this iPhone that
  /// ends hands the session back to the relay instead of letting it go.
  public static func setup(for use: VoiceAudioUse, relaying: Bool) -> VoiceAudioSetup {
    use == .idle && relaying ? Self.relaying : setup(for: use)
  }

  public static func setup(for use: VoiceAudioUse) -> VoiceAudioSetup {
    switch use {
    case .idle:
      return .inactive
    case .listening, .waiting, .speaking:
      // Car and earbuds over Bluetooth; the loudspeaker rather than the ear
      // piece when nothing is connected; other audio ducks, never stops.
      return VoiceAudioSetup(
        category: "playAndRecord",
        mode: "voiceChat",
        options: [.allowBluetoothHFP, .allowBluetoothA2DP, .defaultToSpeaker, .duckOthers],
        active: true
      )
    }
  }
}

#if os(iOS)
import AVFoundation

extension VoiceAudioPolicy {
  /// Applies the use's setup to the shared session. Deactivating hands audio
  /// back to whatever the voice turn interrupted; while a Watch session is
  /// relayed (`relaying`, read from `PhoneAudioKeepAlive` when not given),
  /// idle goes back to the relay's session instead.
  @MainActor
  public static func apply(_ use: VoiceAudioUse, relaying: Bool? = nil, session: AVAudioSession = .sharedInstance()) throws {
    let keepAlive = PhoneAudioKeepAlive.shared
    // The relay's silence steps aside before a turn changes the session, and
    // comes back once the turn has handed the session back.
    if use != .idle { keepAlive.voiceTurn(true) }
    try apply(setup(for: use, relaying: relaying ?? keepAlive.isHeld), session: session)
    if use == .idle { keepAlive.voiceTurn(false) }
  }

  @MainActor
  public static func apply(_ setup: VoiceAudioSetup, session: AVAudioSession = .sharedInstance()) throws {
    guard setup.active else {
      try session.setActive(false, options: .notifyOthersOnDeactivation)
      return
    }
    var options: AVAudioSession.CategoryOptions = []
    for option in setup.options {
      switch option {
      case .allowBluetoothHFP: options.insert(.allowBluetoothHFP)
      case .allowBluetoothA2DP: options.insert(.allowBluetoothA2DP)
      case .defaultToSpeaker: options.insert(.defaultToSpeaker)
      case .duckOthers: options.insert(.duckOthers)
      case .mixWithOthers: options.insert(.mixWithOthers)
      }
    }
    try session.setCategory(category(setup.category), mode: mode(setup.mode), options: options)
    try session.setActive(true)
  }

  static func category(_ name: String) -> AVAudioSession.Category {
    name == "playback" ? .playback : .playAndRecord
  }

  static func mode(_ name: String) -> AVAudioSession.Mode {
    name == "default" ? .default : .voiceChat
  }
}
#endif
