import Foundation
import OSLog

/// What happened to the keep-alive's audio, as the system reported it.
public enum KeepAliveAudioEvent: Hashable, Sendable {
  /// A call, Siri or an alarm took the audio session; the engine is paused.
  case interruptionBegan
  case interruptionEnded
  /// The route changed and the engine stopped itself.
  case configurationChanged
  /// The system restarted its audio services; the engine is gone.
  case mediaServicesReset
}

/// The sound the keep-alive plays: silence on the device, a fake in tests.
@MainActor
public protocol KeepAliveAudio: AnyObject {
  /// Applies `VoiceAudioPolicy.relaying` and starts looping silence. Throws
  /// when iOS refuses the session or the engine.
  func start() throws
  /// Stops the silence and lets the audio session go.
  func stop()
  /// Stops the silence and leaves the audio session as it is, for a voice
  /// turn that has just taken it.
  func pause()
  var onEvent: (@MainActor (KeepAliveAudioEvent) -> Void)? { get set }
}

/// Keeps the iPhone app running while it relays an Apple Watch live session
/// (1795 AC-04, D-01): from the Watch's start to that session's end, locked
/// or in the background, iOS keeps an app playing audio running. It plays
/// only silence, on a playback-only session that mixes with other audio, so
/// it never records, never shows a microphone, never pauses the owner's
/// music and claims no Now Playing. It runs for nothing else.
///
/// Reason-counted, like `EngineHolds`: the first hold starts it and the last
/// release stops it. A start iOS refuses leaves `isRunning` false, and the
/// iPhone falls back to its short background time.
@MainActor
public final class PhoneAudioKeepAlive {
  public static let shared = PhoneAudioKeepAlive(audio: PhoneAudioKeepAlive.deviceAudio())

  private static let log = Logger(subsystem: "com.specwithcode.live", category: "watch-relay")
  private let audio: any KeepAliveAudio
  public private(set) var reasons: Set<String> = []
  /// The silence is playing now.
  public private(set) var isRunning = false

  /// Something holds the keep-alive, whether or not iOS let it play.
  public var isHeld: Bool { !reasons.isEmpty }
  /// A voice turn on this iPhone (Talk, Siri, CarPlay) has the audio session.
  public private(set) var turnActive = false

  /// iOS keeps the app running: the silence plays, or a voice turn holds
  /// the audio session in its place.
  public var keepsAppRunning: Bool { isRunning || (isHeld && turnActive) }

  public init(audio: any KeepAliveAudio) {
    self.audio = audio
    audio.onEvent = { [weak self] in self?.handle($0) }
  }

  public func hold(_ reason: String) {
    guard reasons.insert(reason).inserted, reasons.count == 1, !turnActive else { return }
    start(reason)
  }

  public func release(_ reason: String) {
    guard reasons.remove(reason) != nil, reasons.isEmpty else { return }
    // Under a voice turn the silence is already paused and the audio
    // session is the turn's: letting the session go would cut the turn off.
    if !turnActive { audio.stop() }
    isRunning = false
    Self.log.info("keep-alive stopped: \(reason, privacy: .public) released")
  }

  /// A voice turn on this iPhone takes the audio session (`true`) or lets
  /// it go (`false`). The silence steps aside for the turn's microphone and
  /// comes back after it, so it never sets a playback session under an
  /// open microphone (`VoiceAudioPolicy.apply`).
  public func voiceTurn(_ active: Bool) {
    guard active != turnActive else { return }
    turnActive = active
    guard isHeld else { return }
    if active {
      audio.pause()
      isRunning = false
      Self.log.info("keep-alive paused for a voice turn")
    } else {
      start("after a voice turn")
    }
  }

  /// A voice turn's audio use around `apply`, which sets the session: the
  /// silence steps aside before a turn takes the session, comes back when
  /// the turn hands it back, and comes back too when the turn could not
  /// take it (`apply` threw), so a failed turn never leaves it paused.
  public func turnUse(_ use: VoiceAudioUse, _ apply: () throws -> Void) rethrows {
    guard use != .idle else {
      defer { voiceTurn(false) }
      return try apply()
    }
    let wasActive = turnActive
    voiceTurn(true)
    do { try apply() } catch {
      if !wasActive { voiceTurn(false) }
      throw error
    }
  }

  private func start(_ why: String) {
    do {
      try audio.start()
      isRunning = true
      Self.log.info("keep-alive started: \(why, privacy: .public)")
    } catch {
      audio.stop()
      isRunning = false
      Self.log.error("keep-alive did not start (\(why, privacy: .public)): \(error.localizedDescription, privacy: .public)")
    }
  }

  private func handle(_ event: KeepAliveAudioEvent) {
    switch event {
    case .interruptionBegan:
      isRunning = false
      Self.log.info("keep-alive interrupted")
    case .interruptionEnded, .configurationChanged, .mediaServicesReset:
      // Started again only while a session still holds it and no voice
      // turn has the audio session.
      guard isHeld, !turnActive else { return }
      audio.stop()
      start("restart after \(event)")
    }
  }

  static func deviceAudio() -> any KeepAliveAudio {
    #if os(iOS)
    SilenceAudio()
    #else
    NoAudio()
    #endif
  }
}

/// Where there is no iPhone audio session (the Mac running the tests).
@MainActor
final class NoAudio: KeepAliveAudio {
  var onEvent: (@MainActor (KeepAliveAudioEvent) -> Void)?
  func start() throws { throw LiveUnavailable.unsupported }
  func stop() {}
  func pause() {}
}

#if os(iOS)
import AVFoundation

/// One `AVAudioEngine` looping a second of zeros through a player node.
/// Notification closures are built in `nonisolated` functions and hop to the
/// main actor in a `Task`, as in `EngineLiveAudio` (1742).
@MainActor
final class SilenceAudio: KeepAliveAudio {
  var onEvent: (@MainActor (KeepAliveAudioEvent) -> Void)?
  private var engine: AVAudioEngine?
  private var engineWatch: (any NSObjectProtocol)?
  private var watching: [any NSObjectProtocol] = []

  init() {
    watching = [
      Self.observeInterruptions { [weak self] began in self?.onEvent?(began ? .interruptionBegan : .interruptionEnded) },
      Self.observe(AVAudioSession.mediaServicesWereResetNotification, object: nil) { [weak self] in self?.onEvent?(.mediaServicesReset) },
    ]
  }

  func start() throws {
    try VoiceAudioPolicy.apply(VoiceAudioPolicy.relaying)
    // A fresh engine each time, so a media-services reset is rebuilt too.
    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    guard let format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1),
          let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 44_100),
          let samples = silence.floatChannelData else { throw LiveUnavailable.unsupported }
    silence.frameLength = silence.frameCapacity
    samples[0].update(repeating: 0, count: Int(silence.frameLength))
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
    engine.prepare()
    try engine.start()
    player.scheduleBuffer(silence, at: nil, options: .loops)
    player.play()
    self.engine = engine
    engineWatch = Self.observe(.AVAudioEngineConfigurationChange, object: engine) { [weak self] in
      guard let self, let engine = self.engine, !engine.isRunning else { return }
      self.onEvent?(.configurationChanged)
    }
  }

  func stop() {
    pause()
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  func pause() {
    if let engineWatch { NotificationCenter.default.removeObserver(engineWatch) }
    engineWatch = nil
    engine?.stop()
    engine = nil
  }

  private nonisolated static func observe(_ name: Notification.Name, object: AnyObject?, _ then: @escaping @MainActor () -> Void) -> any NSObjectProtocol {
    NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { _ in
      Task { @MainActor in then() }
    }
  }

  private nonisolated static func observeInterruptions(_ then: @escaping @MainActor (Bool) -> Void) -> any NSObjectProtocol {
    NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { note in
      let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      let began = raw.flatMap(AVAudioSession.InterruptionType.init(rawValue:)) != .ended
      Task { @MainActor in then(began) }
    }
  }
}
#endif
