import Foundation

/// The input lifetime belongs to the audio callbacks, never a planner state or a re-focus.
struct ListenTurn {
  enum Mode { case once, continuous }
  private(set) var mode: Mode?
  private(set) var status: MicStatus = .off
  /// The mic turns off with this once the open utterance's final arrives: the owner's shortcut
  /// stop, or a speech refusal, never drops words already spoken.
  private(set) var owed: MicStatus?
  private(set) var started: Double = 0
  private(set) var firstSound: Double?
  private(set) var deadline: Double?
  /// Since when the running engine has sent only digital silence. Nil once it sent real sound.
  private(set) var deadSince: Double?
  /// The input has sent real sound since the turn began or its route last changed. A spoken
  /// reply stops and restarts the engine on the same input, so it keeps this.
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
  /// A gated or virtual mic that has sounded sends zeros through every pause, so a pause alone
  /// never warns. Only silence far longer than a pause between sentences says it stopped.
  static let stoppedAfter = 30.0
  /// How long a turn may wait for its engine, or listen without hearing speech.
  static let startLimit = 8.0
  /// Persi's own spoken line holds the engine off. A turn waiting on it is not failing to start,
  /// but a line that never reports its end must not hold a turn in "Starting mic" for good.
  static let heldLimit = 60.0
  /// Playback holds the engine off. It belongs to Persi's voice, not to a turn: ending or
  /// beginning a turn leaves it as it is.
  private(set) var held = false
  /// The engine of this turn has run once. A kept-on mic owes its consent line at that moment,
  /// however many failed starts or route changes it took to get there.
  private var ranOnce = false
  /// The mic the owner turns on stays on until he turns it off (M3-07). A warning does not make
  /// the next click a one-shot turn.
  var clickMode: Mode { .continuous }

  /// What a `listen` request from the desktop does. The talk shortcut toggles the mic: it turns
  /// a mic that is off on, a listening mic off, cuts Persi's line while the mic waits on it, and
  /// cancels a mic that was asked for but has not started. Typed words in the bar win over a
  /// press that would turn the mic on. The setup action only ever turns it on.
  enum Request: Equatable { case keep, enable, missing(MicStatus), draft, off, stop, interrupt, cancel }

  static func request(on: Bool, shortcut: Bool = false, listening: Bool, requested: Bool = false,
                      status: MicStatus = .off, speaking: Bool = false, resuming: Bool = false,
                      missing: MicStatus?, draft: Bool, hasReason: Bool = false) -> Request {
    // A desktop refusal reason stands even when a local grant is missing (PR 1859).
    if !on && hasReason { return .off }
    // A missing grant is named first, even for a mic that seems to listen.
    if let missing { return .missing(missing) }
    if !on { return .off }
    if shortcut {
      // Persi's line plays, or it just ended and the engine waits out its tail: either way the
      // pill said the mic comes back, so the press means "listen now", never "stop".
      if status == .paused && (speaking || resuming) && listening { return .interrupt }
      if status == .starting || (requested && !listening) { return .cancel }
      if listening { return .stop }
    } else if listening {
      return .keep
    }
    return draft ? .draft : .enable
  }

  /// Said when a shortcut press finds unsent words in the bar.
  static let draftNotice = "Send or clear your typed words to speak."
  /// Said once, as a mic kept on starts listening: what was just turned on, and until when.
  static func keepOnNotice(talk: String?) -> String {
    talk.map { "The mic stays on until you press \($0), click the mic or press Esc." }
      ?? "The mic stays on until you click the mic or press Esc."
  }
  static func isKeepOnNotice(_ notice: String) -> Bool { notice.hasPrefix("The mic stays on until you ") }
  /// 120 s of quiet with the mic on: the mic turns off, and the session stays open.
  static let quietStopDetail = "Off after 2 minutes of quiet."

  /// What one Esc does to the mic: a mic that listens turns off, and a click still waiting on a
  /// permission grant is cancelled, so the grant never turns the mic on after Esc.
  enum Escape: Equatable { case end, cancel, none }

  static func escape(listening: Bool, requested: Bool) -> Escape {
    listening ? .end : requested ? .cancel : .none
  }

  @discardableResult
  mutating func begin(_ requested: Mode, at now: Double, access: AgentPermissionMap) -> Bool {
    guard mode == nil else { return false }
    if let missing = MicStatus.missing(access) { end(missing); return false }
    mode = requested
    owed = nil
    started = now
    status = .starting
    deadline = now + (held ? Self.heldLimit : Self.startLimit)
    ranOnce = false
    quiet()
    return true
  }

  /// Persi starts or stops speaking. A turn that waits for its engine waits for the line, then
  /// gets the usual start-up bound once the line ends. A mic kept on gets both bounds too, so a
  /// line that never reports its end, or an engine that never comes back, cannot leave it paused.
  mutating func hold(_ on: Bool, at now: Double) {
    held = on
    guard mode != nil, status == .starting || status == .paused else { return }
    deadline = now + (on ? Self.heldLimit : Self.startLimit)
  }

  /// Returns true only the first time a kept-on turn's engine runs: the moment to say it stays on.
  @discardableResult
  mutating func engine(_ running: Bool, at now: Double) -> Bool {
    guard let mode else { return false }
    rest()
    if running {
      status = mode == .once ? .listening : .continuous
      deadline = mode == .once ? now + Self.startLimit : nil
      let first = !ranOnce
      ranOnce = true
      return first && mode == .continuous
    } else {
      // The engine also stops during a spoken reply or an input device change.
      status = .paused
      firstSound = nil
      // A mic kept on has no deadline of its own, but one held off by Persi's line does.
      deadline = held ? now + Self.heldLimit : mode == .once ? now + Self.startLimit : nil
      return false
    }
  }

  /// Speech start and words are sound too: the endpoint reads every buffer, the meter only some.
  /// Returns true when it cleared a silence warning.
  @discardableResult
  mutating func heard(at now: Double, words: Bool = false) -> Bool {
    guard status.live else { return false }
    if firstSound == nil {
      firstSound = now
      // The endpoint normally settles much sooner. Bound a stuck recognizer too.
      if mode == .once { deadline = now + SpeechEndpoint.cap + 8 }
    }
    status = words ? .words : .hearing
    sounded = true
    let warned = wentSilent
    rest()
    return warned
  }

  /// The route changed or the engine is recovering: the next input may be another device.
  mutating func rerouted() {
    quiet()
  }

  /// A meter reading from the running engine. Only an input that has sent no real sound since
  /// the engine started can be dead: a gated or virtual mic sends zeros between sentences. A
  /// stream with no buffers at all is the recovery's to report.
  /// Returns true when an input that had sounded has just been silent for `stoppedAfter`, false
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
    guard !wentSilent, now - since >= Self.stoppedAfter else { return nil }
    wentSilent = true
    return true
  }

  /// The input has run and sent nothing but digital silence for `deadAfter`. Once anything was
  /// heard in the turn, the mic is not dead.
  func dead(at now: Double) -> Bool {
    guard firstSound == nil, status == .listening || status == .continuous, let deadSince else { return false }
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

  /// Owes a stop after the open utterance. The first reason stands.
  mutating func owe(_ reason: MicStatus) {
    guard mode != nil, owed == nil else { return }
    owed = reason
  }

  mutating func end(_ reason: MicStatus = .off) {
    owed = nil
    mode = nil
    status = reason
    deadline = nil
    firstSound = nil
    quiet()
  }

  /// The turn begins or ends, or the route changes: whether the input ever sounded is forgotten.
  private mutating func quiet() {
    sounded = false
    rest()
  }

  /// The silence counts start again. A pause the engine took is not a silence.
  private mutating func rest() {
    deadSince = nil
    zeroSince = nil
    wentSilent = false
  }
}

enum MicStatus: Equatable {
  case off, starting, listening, continuous, hearing, words, paused
  /// Turned off after 2 minutes of quiet while it stayed on. Not a failure: no warning tone.
  case quiet
  case timeout, microphone, speech, noInput, noSound, failed, recognition
  case diagnostic(String)

  static func missing(_ access: AgentPermissionMap, role: AppleSpeechRole = .current) -> Self? {
    if access[.microphone] != .granted { return .microphone }
    if !access.speechMet(role) { return .speech }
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

  /// The open bar's prompt with the mic off. A click there keeps the mic on, so it says so first.
  static let offPrompt = "Type, or click the mic to turn it on"

  /// The mic control asks for the next turn: the mic is off, or failed, while nothing runs.
  func invites(_ state: CompanionState) -> Bool {
    (self == .off || self == .quiet || warning) && [.idle, .listening, .done, .error].contains(state)
  }
  var warning: Bool {
    switch self {
    case .timeout, .microphone, .speech, .noInput, .noSound, .failed, .recognition, .diagnostic: return true
    default: return false
    }
  }

  var title: String {
    switch self {
    case .off, .quiet: return "Mic off"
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
    case .off: return "Click the mic to turn it on, or type."
    case .quiet: return ListenTurn.quietStopDetail + " Click the mic to turn it on."
    case .starting: return "One moment, or type a request"
    case .listening: return "Say or type one request"
    case .continuous: return "Listening. Click the mic or press Esc to stop."
    case .hearing, .words: return "Listening for your words"
    case .paused: return "You can still type"
    case .timeout: return "Mic off. Retry with the mic, or type."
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
