import Foundation

/// The input lifetime belongs to the audio callbacks, never a planner state or a re-focus.
struct ListenTurn {
  enum Mode { case once, continuous }
  private(set) var mode: Mode?
  private(set) var status: MicStatus = .off
  private(set) var started: Double = 0
  private(set) var firstSound: Double?
  private(set) var deadline: Double?
  var clickMode: Mode { status.warning ? .once : .continuous }

  @discardableResult
  mutating func begin(_ requested: Mode, at now: Double, access: AgentPermissionMap) -> Bool {
    guard mode == nil else { return false }
    if let missing = MicStatus.missing(access) { end(missing); return false }
    mode = requested
    started = now
    status = .starting
    deadline = now + 8
    return true
  }

  mutating func engine(_ running: Bool, at now: Double) {
    guard let mode else { return }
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
    guard let deadline, now >= deadline else { return }
    end(status == .listening ? .timeout : status.live ? .recognition : .failed)
  }

  mutating func end(_ reason: MicStatus = .off) {
    mode = nil
    status = reason
    deadline = nil
    firstSound = nil
  }
}

enum MicStatus: Equatable {
  case off, starting, listening, continuous, hearing, words, paused
  case timeout, microphone, speech, noInput, failed, recognition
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
    case .timeout, .microphone, .speech, .noInput, .failed, .recognition, .diagnostic: return true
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
    case .diagnostic(let reason):
      if reason.localizedCaseInsensitiveContains("type") { return reason }
      let cause = reason.trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
      return cause.isEmpty ? Self.failed.detail : cause + ". Retry or type."
    }
  }
}
