import Foundation

/// The input lifetime belongs to the audio callbacks, never a planner state or a re-focus.
struct ListenTurn {
  enum Mode { case once, continuous }
  private(set) var mode: Mode?
  private(set) var status: MicStatus = .off
  private(set) var started: Double = 0
  private(set) var firstSound: Double?
  private(set) var deadline: Double?
  /// Since when the running engine has sent only digital silence. Nil once it sent real sound.
  private(set) var deadSince: Double?
  private var sounded = false
  /// Since when an input that had sounded has sent only digital silence, and whether that was
  /// reported. It is a warning, never an end: a gated mic is silent like this between sentences.
  private var zeroSince: Double?
  private(set) var wentSilent = false
  /// No working microphone is this quiet: its own noise sits far above it. An input that another
  /// device holds can still start and deliver only zeros.
  static let deadLevel: Float = -120
  /// What the level reader gives a buffer it cannot read: not a reading at all.
  static let unreadable: Float = -100
  static let deadAfter = 6.0
  var clickMode: Mode { status.warning ? .once : .continuous }

  @discardableResult
  mutating func begin(_ requested: Mode, at now: Double, access: AgentPermissionMap) -> Bool {
    guard mode == nil else { return false }
    if let missing = MicStatus.missing(access) { end(missing); return false }
    mode = requested
    started = now
    status = .starting
    deadline = now + 8
    quiet()
    return true
  }

  mutating func engine(_ running: Bool, at now: Double) {
    guard let mode else { return }
    quiet()
    if running {
      status = mode == .once ? .listening : .continuous
      deadline = mode == .once ? now + 8 : nil
    } else {
      // The engine also stops during a spoken reply or an input device change.
      status = .paused
      firstSound = nil
      deadline = mode == .once ? now + 8 : nil
    }
  }

  mutating func heard(at now: Double, words: Bool = false) {
    guard status.live else { return }
    if firstSound == nil {
      firstSound = now
      // The endpoint normally settles much sooner. Bound a stuck recognizer too.
      if mode == .once { deadline = now + SpeechEndpoint.cap + 8 }
    }
    status = words ? .words : .hearing
  }

  /// A meter reading from the running engine. Only an input that has sent no real sound since
  /// the engine started can be dead: a gated or virtual mic sends zeros between sentences. A
  /// stream with no buffers at all is the recovery's to report.
  /// Returns true when an input that had sounded has just been silent for `deadAfter`, false
  /// when its sound came back, and nil when nothing changed.
  @discardableResult
  mutating func level(_ db: Float, at now: Double) -> Bool? {
    guard status.live, db != Self.unreadable else { return nil }
    if db > Self.deadLevel {
      sounded = true
      deadSince = nil
      zeroSince = nil
      guard wentSilent else { return nil }
      wentSilent = false
      return false
    }
    guard sounded else {
      if deadSince == nil { deadSince = now }
      return nil
    }
    let since = zeroSince ?? now
    zeroSince = since
    guard !wentSilent, now - since >= Self.deadAfter else { return nil }
    wentSilent = true
    return true
  }

  /// The input has run and sent nothing but digital silence for `deadAfter`.
  func dead(at now: Double) -> Bool {
    guard status.live, let deadSince else { return false }
    return now - deadSince >= Self.deadAfter
  }

  /// The turn has something to end: its deadline passed, or the input is dead. A mic that stays
  /// on has no deadline, so a dead input is the one thing that closes it.
  func due(at now: Double) -> Bool {
    if let deadline, now >= deadline { return true }
    return dead(at: now)
  }

  mutating func final(empty: Bool) {
    guard let mode else { return }
    if mode == .once {
      // Stopping an engine retires its unfinished utterance with an empty final.
      // After a route change or a spoken reply it belongs to the previous engine.
      if empty && firstSound == nil { return }
      end(empty ? .recognition : .off)
    } else if status.live {
      firstSound = nil
      status = .continuous
    }
  }

  mutating func typed() {
    if mode == .once { end() }
  }

  mutating func expire(at now: Double) {
    // "No speech heard" would blame the person for a microphone that sent nothing.
    if dead(at: now) { end(.noSound); return }
    guard let deadline, now >= deadline else { return }
    end(status == .listening ? .timeout : status.live ? .recognition : .failed)
  }

  mutating func end(_ reason: MicStatus = .off) {
    mode = nil
    status = reason
    deadline = nil
    firstSound = nil
    quiet()
  }

  /// The engine starts, stops or ends: what the last one sent is forgotten.
  private mutating func quiet() {
    deadSince = nil
    sounded = false
    zeroSince = nil
    wentSilent = false
  }
}

enum MicStatus: Equatable {
  case off, starting, listening, continuous, hearing, words, paused
  case timeout, microphone, speech, noInput, noSound, failed, recognition
  case diagnostic(String)

  static func missing(_ access: AgentPermissionMap) -> Self? {
    if access[.microphone] != .granted { return .microphone }
    if access[.speech] != .granted { return .speech }
    return nil
  }

  static func failure(_ reason: String, access: AgentPermissionMap) -> Self {
    if let missing = missing(access) { return missing }
    switch reason {
    case "No microphone input": return .noInput
    case "Speech unavailable": return .recognition
    case "Mic could not start": return .failed
    default: return .diagnostic(reason)
    }
  }

  var live: Bool { self == .listening || self == .continuous || self == .hearing || self == .words }
  var warning: Bool {
    switch self {
    case .timeout, .microphone, .speech, .noInput, .noSound, .failed, .recognition, .diagnostic: return true
    default: return false
    }
  }

  var title: String {
    switch self {
    case .off: return "Mic off"
    case .starting: return "Starting mic"
    case .listening: return "Listening"
    case .continuous: return "Mic stays on"
    case .hearing: return "Hearing you"
    case .words: return "Your words"
    case .paused: return "Mic paused"
    case .timeout: return "No speech heard"
    case .microphone: return "Microphone not allowed"
    case .speech: return "Speech Recognition not allowed"
    case .noInput: return "No mic found"
    case .noSound: return "No sound from the mic"
    case .failed: return "Mic failed"
    case .recognition: return "Speech recognition failed"
    case .diagnostic: return "Mic off"
    }
  }

  var detail: String {
    switch self {
    case .off: return "Type or press your shortcut to speak"
    case .starting: return "One moment, or type a request"
    case .listening: return "Say or type one request"
    case .continuous: return "Click the mic to turn it off"
    case .hearing, .words: return "Listening for your words"
    case .paused: return "You can still type"
    case .timeout: return "Mic off. Retry with the mic or your shortcut, or type."
    case .failed, .recognition: return "Mic off. Click the mic to retry or type."
    case .microphone: return "Allow Microphone in System Settings or type."
    case .speech: return "Allow Speech Recognition in System Settings or type."
    case .noInput: return "Check Sound → Input in System Settings or type."
    case .noSound: return "Another device may be using it. Check Sound → Input or type."
    case .diagnostic(let reason):
      if reason.localizedCaseInsensitiveContains("type") { return reason }
      let cause = reason.trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
      return cause.isEmpty ? Self.failed.detail : cause + ". Retry or type."
    }
  }
}
