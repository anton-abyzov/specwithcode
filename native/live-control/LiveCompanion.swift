import AppKit
import AVFoundation

/// The companion's flight to a target: an arc on a spring, then it parks. Pure.
enum CompanionFlight {
  /// The time the flight reply waits, unchanged by the look: the flight plays alongside the act
  /// and the checks before it. Short, but never under about 300 ms of visible lead before input.
  static func duration(distance: CGFloat) -> TimeInterval { min(max(Double(distance) / 1500, 0.35), 0.75) }

  /// A damped spring with mass 1, as a closed form, so a flight is a pure function of time.
  struct Spring: Equatable {
    let stiffness: Double
    let damping: Double

    /// From 0 toward 1 after `t` seconds, overshooting once when underdamped.
    func value(_ t: Double) -> Double {
      guard t > 0 else { return 0 }
      let omega = stiffness.squareRoot()
      let zeta = damping / (2 * omega)
      guard zeta < 1 else { return 1 - exp(-omega * t) * (1 + omega * t) }
      let wd = omega * (1 - zeta * zeta).squareRoot()
      return 1 - exp(-zeta * omega * t) * (cos(wd * t) + zeta * omega / wd * sin(wd * t))
    }
  }

  /// From the design handoff: parking at a target, the flight home and the change of size.
  static let park = Spring(stiffness: 130, damping: 15)
  static let home = Spring(stiffness: 150, damping: 17)
  static let grow = Spring(stiffness: 200, damping: 20)
  /// Spring seconds one whole flight covers, whatever its duration; it has settled by then.
  static let span = 0.7

  /// Progress through a flight on a spring. Exactly 0 at the start and 1 at the end.
  static func ease(_ progress: CGFloat, _ spring: Spring = park) -> CGFloat {
    if progress <= 0 { return 0 }
    if progress >= 1 { return 1 }
    return CGFloat(spring.value(Double(progress) * span))
  }

  /// A point on a quadratic arc lifted above the straight line, moved by the parking spring.
  static func position(from: CGPoint, to: CGPoint, progress: CGFloat, spring: Spring = park) -> CGPoint {
    let e = ease(progress, spring)
    let dx = to.x - from.x
    let dy = to.y - from.y
    let distance = hypot(dx, dy)
    guard distance > 0 else { return to }
    var normal = CGPoint(x: -dy / distance, y: dx / distance)
    if normal.y < 0 { normal = CGPoint(x: -normal.x, y: -normal.y) }
    let lift = min(distance * 0.25, 140)
    let control = CGPoint(x: (from.x + to.x) / 2 + normal.x * lift, y: (from.y + to.y) / 2 + normal.y * lift)
    let a = (1 - e) * (1 - e)
    let b = 2 * (1 - e) * e
    let c = e * e
    return CGPoint(x: a * from.x + b * control.x + c * to.x, y: a * from.y + b * control.y + c * to.y)
  }

  /// The pointer's scale beside a target; the chevron in the pill is smaller.
  static let parkedScale: CGFloat = 1.1
  /// Space kept between the pointer and its target, outside the highlight ring and its glow.
  static let gap: CGFloat = 10

  /// The pointer's visible footprint around its centre at `scale`: chevron, voice ring and its light.
  static func footprint(scale: CGFloat) -> CGSize {
    let side = ceil((2 * PersiArt.voiceRing + 14) * PersiArt.unit * scale)
    return CGSize(width: side, height: side)
  }

  /// Where the pointer parks: upright on the target's left, pointing at it. When the left has no
  /// room it parks on the right, mirrored. It never covers the target. AppKit coordinates.
  static func park(target: CGRect, scale: CGFloat = parkedScale, in bounds: CGRect) -> (centre: CGPoint, mirrored: Bool) {
    let size = footprint(scale: scale)
    let y = min(max(target.midY, bounds.minY + size.height / 2), bounds.maxY - size.height / 2)
    let left = target.minX - gap - size.width / 2
    if left - size.width / 2 >= bounds.minX { return (CGPoint(x: left, y: y), false) }
    let right = target.maxX + gap + size.width / 2
    if right + size.width / 2 <= bounds.maxX { return (CGPoint(x: right, y: y), true) }
    // A target wider than the display: sit inside its left edge rather than off screen.
    return (CGPoint(x: bounds.minX + size.width / 2, y: y), false)
  }

  /// The parked footprint as a rectangle, for captions and the pill to avoid.
  static func footprintFrame(centre: CGPoint, scale: CGFloat = parkedScale) -> CGRect {
    let size = footprint(scale: scale)
    return CGRect(x: centre.x - size.width / 2, y: centre.y - size.height / 2, width: size.width, height: size.height)
  }

  /// Weight from velocity: stretch along the flight, up to 30 percent, and a lift up to 26 pt.
  static func stretch(speed: CGFloat) -> CGFloat { min(0.3, max(0, speed) / 3200) }
  static func lift(speed: CGFloat) -> CGFloat { min(26, max(0, speed) / 60) }
}

/// One window for a second Esc, used by the stop logic and the hint that teaches it.
enum CompanionEscape {
  static var window: TimeInterval { TakeoverMachine.doubleEscape }
}

/// The confirmation countdown on the monotonic clock. A late timer never extends it. Pure.
enum CompanionConfirm {
  static func remaining(now: TimeInterval, deadline: TimeInterval) -> Int {
    max(0, Int((deadline - now).rounded(.up)))
  }

  static func countdown(_ seconds: Int) -> String {
    "Cancels in \(seconds) s · Esc cancels"
  }

  /// A click that lands after the deadline is a timeout, not an approval.
  static func answer(clickedAt now: TimeInterval, deadline: TimeInterval) -> String {
    now < deadline ? "approve" : "timeout"
  }

  /// A safe floor for 13 pt text in the pill's 428 pt column, so the estimate never runs short.
  static let charactersPerLine = 50
  static let maxDetailLines = 10
  static let lineHeight: CGFloat = 17

  static let noteGap: CGFloat = 4

  /// Lines the step needs, from 2 up to the most a pill shows.
  static func detailLines(_ detail: String) -> Int {
    let needed = Int((Double(detail.count) / Double(charactersPerLine)).rounded(.up))
    return min(maxDetailLines, max(2, needed))
  }
}

/// Which spoken line is current. Each line has its own token; a callback for a line that was
/// replaced is ignored, and the replaced line is answered once, at once. Pure.
struct VoiceTurns {
  private(set) var current: Int?
  private var next = 0

  /// A new line. Returns its token and the line it displaced, if one was still speaking.
  mutating func begin() -> (token: Int, displaced: Int?) {
    next += 1
    let displaced = current
    current = next
    return (next, displaced)
  }

  /// The synthesizer finished or cancelled this line. True only for the current line, which
  /// ends speaking; a stale callback changes nothing.
  mutating func finish(_ token: Int) -> Bool {
    guard current == token else { return false }
    current = nil
    return true
  }
}

/// The microphone level as a share of the voice above the room. The floor follows the quietest
/// recent sound and the span the loudest recent voice, so the first syllable lights the mark at
/// once in a quiet room and in a noisy one, and room noise stays dark. Pure.
struct VoiceGate: Equatable {
  private(set) var floor = -58.0
  /// The loudest recent sound; it sets the span, so a voice only a little above a loud room still moves the mark.
  private(set) var peak = -30.0

  mutating func level(_ db: Float) -> Double {
    let d = db.isFinite ? max(-100, Double(db)) : -100
    // Falls fast to a quieter room, rises slowly so a long sentence is not mistaken for the room.
    floor += (d - floor) * (d < floor ? 0.5 : 0.015)
    floor = min(max(floor, -80), -38)
    // Jumps to a louder voice, eases back over a few seconds.
    peak = d > peak ? d : peak + (d - peak) * 0.02
    let span = min(28, max(12, peak - floor))
    return min(1, max(0, (d - floor - 3) / span))
  }
}

/// The mark in the pill, alive. Each quality is a spring toward a target the state and the voice
/// set, stepped per frame, so a change of state changes shape smoothly and never jumps. Pure.
struct MarkMotion: Equatable {
  enum Phase: Equatable { case rest, listening, thinking, acting, done }

  /// What the mark draws, read from the springs.
  struct Look: Equatable {
    var level: CGFloat = 0
    var glow: CGFloat = 0
    var arc: CGFloat = 0
    var angle: CGFloat = 0
    var warm: CGFloat = 0
    var lean: CGFloat = 0
    var flash: CGFloat = 0
    /// The ring that leaves the bubble when done; none with Reduce Motion, which only glows.
    var ring: CGFloat = 0
    var pulse: CGFloat = 0
    static let rest = Look()
  }

  /// Mass 1, semi-implicit Euler.
  struct Spring: Equatable {
    var value = 0.0, velocity = 0.0, target = 0.0
    var stiffness: Double, damping: Double
    init(_ stiffness: Double, _ damping: Double) { self.stiffness = stiffness; self.damping = damping }
    var settled: Bool { abs(value - target) < 0.002 && abs(velocity) < 0.004 }
    mutating func step(_ dt: Double, stiffness k: Double, damping c: Double) {
      velocity += (k * (target - value) - c * velocity) * dt
      value += velocity * dt
    }
  }

  private(set) var phase = Phase.rest
  private(set) var reduceMotion = false
  private(set) var heard = 0.0
  private(set) var angle = -0.9
  // Values from the design handoff: chevron scale 200/20, orbit 140/16, a quick voice 320/26.
  private(set) var level = Spring(320, 26)
  private(set) var glow = Spring(200, 22)
  private(set) var arc = Spring(140, 16)
  private(set) var speed = Spring(120, 18)
  private(set) var warm = Spring(160, 24)
  private(set) var lean = Spring(200, 20)
  private(set) var pulse = Spring(120, 22)
  private(set) var flash = Spring(90, 19)
  private var flashRising = false

  init(reduceMotion: Bool = false) { self.reduceMotion = reduceMotion }

  mutating func set(_ next: Phase, reduceMotion: Bool) {
    let entering = next != phase
    self.reduceMotion = reduceMotion
    phase = next
    // Done flashes once, from wherever the mark is; with Reduce Motion only a short glow.
    // The flash springs up, then back down, so it rises over a few frames instead of popping.
    if entering && next == .done { flashRising = true }
    retarget()
  }

  /// A microphone sample, already gated to 0...1. Zero when the microphone stops.
  mutating func hear(_ share: Double) {
    heard = min(1, max(0, share))
    retarget()
  }

  private mutating func retarget() {
    // Reduce Motion keeps the voice to a third and nothing travels.
    let v = reduceMotion ? min(heard, 1.0 / 3) : heard
    let base: (glow: Double, arc: Double, speed: Double) = {
      switch phase {
      case .rest, .done: return (0, 0, 0)
      case .listening: return (0.2, 0.1, 0)
      case .thinking: return (0.34, 0.3, 3.2)
      case .acting: return (0.4, 0.42, 5.4)
      }
    }()
    // The voice lights the mark in any state, so the first syllable shows before recognition does.
    level.target = v
    glow.target = min(1, base.glow + 0.6 * v)
    arc.target = min(0.9, base.arc + 0.32 * v)
    speed.target = reduceMotion ? 0 : base.speed
    warm.target = phase == .thinking || phase == .acting || phase == .done ? 1 : 0
    lean.target = phase == .acting && !reduceMotion ? 1 : 0
    pulse.target = phase == .thinking && !reduceMotion ? 0.35 : 0
    flash.target = flashRising ? (reduceMotion ? 0.5 : 1) : 0
  }

  /// False once every spring rests and nothing travels: the display link can stop.
  var moving: Bool {
    let springs = [level, glow, arc, speed, warm, lean, pulse, flash]
    return springs.contains { !$0.settled } || speed.target > 0 || (!reduceMotion && level.value > 0.01)
  }

  /// Advance by `seconds` in 4 ms substeps. A stalled frame is capped so the springs stay stable.
  mutating func step(_ seconds: Double) {
    var left = min(max(0, seconds), 0.1)
    while left > 1e-9 {
      let dt = min(0.004, left)
      left -= dt
      for path in [\MarkMotion.level, \.glow, \.arc, \.speed, \.warm, \.lean, \.pulse, \.flash] as [WritableKeyPath<MarkMotion, Spring>] {
        // Reduce Motion: critically damped and quick, a fade of about 0.15 s with no overshoot.
        let k = reduceMotion ? 400 : self[keyPath: path].stiffness
        let c = reduceMotion ? 40 : self[keyPath: path].damping
        self[keyPath: path].step(dt, stiffness: k, damping: c)
      }
      // The voice pushes the light round the bubble; thinking and acting move it by themselves.
      if !reduceMotion { angle += (max(0, speed.value) + 2.6 * max(0, level.value)) * dt }
      if flashRising && flash.value >= flash.target * 0.85 { flashRising = false; flash.target = 0 }
    }
    for path in [\MarkMotion.level, \.glow, \.arc, \.speed, \.warm, \.lean, \.pulse, \.flash] as [WritableKeyPath<MarkMotion, Spring>]
      where self[keyPath: path].settled {
      self[keyPath: path].value = self[keyPath: path].target
      self[keyPath: path].velocity = 0
    }
    if angle > 40 * .pi { angle -= 40 * .pi }
  }

  var look: Look {
    func clamp(_ s: Spring, _ top: Double = 1.2) -> CGFloat { CGFloat(min(top, max(0, s.value))) }
    return Look(level: clamp(level), glow: clamp(glow), arc: clamp(arc), angle: CGFloat(angle), warm: clamp(warm, 1),
                lean: CGFloat(min(1.2, max(-0.2, lean.value))), flash: clamp(flash, 1),
                ring: reduceMotion ? 0 : clamp(flash, 1),
                // The bubble breathes in step with the light going round, so it needs no clock of its own.
                pulse: clamp(pulse) * CGFloat(0.55 + 0.45 * sin(angle * 2)))
  }
}

enum CompanionState: String, CaseIterable {
  case idle, listening, thinking, working, waiting, paused, error, done

  var title: String {
    switch self {
    case .idle: return "Ready"
    case .listening: return "Listening"
    case .thinking: return "Thinking"
    case .working: return "Working"
    case .waiting: return "Needs your click"
    case .paused: return "Paused"
    case .error: return "Something went wrong"
    case .done: return "Done"
    }
  }

  /// The bubble pulses while Persi works out what to do.
  var busy: Bool { self == .thinking || self == .working }
}

/// What the pill says, from the session's state. Pure, so every line is checked without a window.
struct CompanionLine: Equatable {
  enum Tone: Equatable { case calm, warn, stopped }

  var title: String
  var detail: String
  var tone: Tone = .calm
  var keys = 0
  // The expanded bar normally hides the second line in favor of its input field.
  // Keep the next action visible when the mic is off.
  var showsMicAction = false
  /// The way to speak again, on its own line under a reply or question, so a long line never
  /// pushes it out of view (M3-07). Nil when there is no next voice step to name.
  var next: String?

  struct Inputs {
    var state = CompanionState.idle
    var paused = false
    var notice: String?
    var override: String?
    var voiceNotice: String?
    var mic: MicStatus?
    /// Fix 11: no microphone buffer for 2 s while listening.
    var micSilent = false
    var muted = false
    var listening = false
    var speechAvailable = false
    var transcript = ""
    var pointing: String?
    var escapeHint = false
    var stopped = false
    var practicing = false
    /// Microphone, speech access and the chosen recognizer allow a voice turn now. Without it the
    /// bar never says to press the shortcut or click the mic: that press would fail.
    var voiceReady = true
    /// Persi's own line plays: a paused mic waits for it, and the shortcut cuts it.
    var speaking = false
    /// The talk shortcut this session holds, as the pill names it (\u{2303}\u{2325}H), or nil when
    /// none is registered: then only the mic and typing are offered.
    var talk: String?
  }

  /// The one-line next step with the mic off: it names the shortcut that works now, or only the
  /// mic and typing when none is held.
  static func nextStep(talk: String?) -> String {
    guard let talk else { return "Click the mic to turn it on, or type." }
    return "Press \(talk) or click the mic to turn it on, or type."
  }

  /// The mic line with the real shortcut: how to stop a mic that stays on, how to cut Persi's line
  /// while the mic waits on it, and why a mic went off after 2 minutes of quiet.
  static func micDetail(_ mic: MicStatus, talk: String?, speaking: Bool) -> String {
    switch mic {
    case .continuous:
      return talk.map { "Listening. Press \($0), click the mic or press Esc to stop." } ?? mic.detail
    case .paused where speaking:
      return "Back on when Persi finishes." + (talk.map { " Press \($0) to interrupt." } ?? "")
    case .quiet:
      // One line at 175% with a three-symbol chord.
      return ListenTurn.quietStopDetail + (talk.map { " Press \($0) or click the mic." }
        ?? " Click the mic to turn it on.")
    case .timeout:
      return talk.map { "Mic off. Retry with the mic or \($0), or type." } ?? "Mic off. Retry with the mic, or type."
    case .off: return nextStep(talk: talk)
    default: return mic.detail
    }
  }

  /// What VoiceOver hears when the mic changes: the same words the pill shows, with the real chord.
  static func micAnnouncement(_ mic: MicStatus, talk: String?, voiceReady: Bool) -> String {
    let detail: String
    switch mic {
    case .off: detail = voiceReady ? nextStep(talk: talk) : "Type a request."
    case .quiet: detail = voiceReady ? micDetail(mic, talk: talk, speaking: false) : ListenTurn.quietStopDetail + " Type a request."
    default: detail = micDetail(mic, talk: talk, speaking: false)
    }
    return mic.title + ". " + detail
  }

  /// The mic's next step with the mic off: the quiet reason stays in view even when only typing
  /// works now.
  static func offStep(_ mic: MicStatus, talk: String?, ready: Bool) -> String {
    if mic == .quiet {
      return ready ? micDetail(mic, talk: talk, speaking: false) : ListenTurn.quietStopDetail + " Type a request."
    }
    return ready ? nextStep(talk: talk) : "Type a request"
  }

  /// A canonical accelerator from the desktop ("Control+Alt+H") as macOS writes it ("\u{2303}\u{2325}H").
  static func shortcutLabel(_ canonical: String?) -> String? {
    guard let canonical, !canonical.isEmpty else { return nil }
    let symbols = ["control": "\u{2303}", "ctrl": "\u{2303}", "alt": "\u{2325}", "option": "\u{2325}",
                   "shift": "\u{21E7}", "command": "\u{2318}", "cmd": "\u{2318}", "super": "\u{2318}", "meta": "\u{2318}"]
    let parts = canonical.split(separator: "+").map(String.init)
    guard let key = parts.last, parts.count > 1 else { return nil }
    let modifiers = parts.dropLast().map { symbols[$0.lowercased()] }
    guard !modifiers.contains(where: { $0 == nil }) else { return nil }
    return modifiers.compactMap { $0 }.joined() + key.uppercased()
  }

  /// What VoiceOver reads for the pill: each line a sentence, once.
  var spoken: String {
    [title, detail, next ?? ""].map { $0.replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty }
      .map { $0.last.map { ".!?".contains($0) } == true ? $0 : $0 + "." }
      .joined(separator: " ")
  }

  static let micSilent = "The microphone stopped sending sound."

  /// What may end a mic notice before its few seconds are up.
  enum NoticeChange: Equatable {
    /// The desktop set the state and its label. A state it re-sends is not news.
    case state(CompanionState, label: String?, was: CompanionState, wasLabel: String?)
    /// The person's dictated words arrived.
    case words
    /// The mic was asked to listen.
    case micOn
    /// The typed words in the bar were cleared or sent.
    case draftGone
    /// A mic warning arrived: no audio, or a mic that could not start.
    case warning
  }

  /// A mic notice gives way to anything newer the line must show: words, a new reply or
  /// question, a click Persi needs, an error, a mic warning, or the mic it asked for. Other flashes
  /// keep their time.
  static func ends(_ notice: String, on change: NoticeChange) -> Bool {
    guard ListenTurn.isKeepOnNotice(notice) || notice == ListenTurn.draftNotice else { return false }
    switch change {
    case let .state(state, label, was, wasLabel):
      return (label != nil && label != wasLabel) || (state != was && (state == .waiting || state == .error))
    case .words, .micOn, .warning: return true
    case .draftGone: return notice == ListenTurn.draftNotice
    }
  }

  /// The mic control's short name, also its menu item, and its longer help.
  static func micControl(practicing: Bool, on: Bool, retry: Bool) -> (label: String, help: String) {
    if practicing { return on ? ("Turn microphone off", "Turn microphone off") : ("Start microphone", "Start microphone") }
    if on { return ("Turn microphone off", "Turn the microphone off. Persi Jarvis stays open and you can type.") }
    if retry { return ("Try listening again", "Try listening again or type your request.") }
    return ("Turn microphone on", "Turn the microphone on. It stays on until you turn it off.")
  }

  static func make(_ input: Inputs) -> CompanionLine {
    var line = content(input)
    guard let mic = input.mic, !input.stopped, !input.practicing else { return line }
    // Keep questions, approvals and the first Esc hint readable alongside the real input state.
    if input.escapeHint || input.paused || input.notice != nil || input.override != nil ||
        [.thinking, .working, .waiting, .paused].contains(input.state) ||
        ([.done, .error].contains(input.state) && (mic == .off || mic == .quiet)) {
      line.title += " · " + mic.title
      if mic == .paused && input.speaking && input.notice == nil && !input.escapeHint && !input.paused {
        // Persi's reply plays while the mic waits: the reply stays, and the next line says the
        // mic comes back and how to cut in.
        line.next = micDetail(mic, talk: input.talk, speaking: true)
      }
      let off = mic == .off || mic == .quiet
      let step = offStep(mic, talk: input.talk, ready: input.voiceReady)
      let settled = off && input.notice == nil && input.voiceNotice == nil && !input.escapeHint
        && !input.paused && !input.muted
      if settled && input.override == nil && [.done, .error].contains(input.state) {
        // After a request the mic is off: say how to speak again, never "Talk", and never a
        // press that would fail.
        line.detail = step
        line.showsMicAction = input.voiceReady
      } else if settled && input.override != nil
        && ((input.voiceReady && [.idle, .done].contains(input.state))
          || (mic == .quiet && [.idle, .done, .error].contains(input.state))) {
        // A reply or a question with the mic off: the line stays as it is and the next step gets
        // its own line, so the stop reads as finished, never as a disabled mic (M3-07). An error
        // keeps its own fix in view, except the quiet stop, which always says why the mic is off.
        line.next = step
        line.showsMicAction = input.voiceReady
      }
      if mic.warning && !input.escapeHint && input.notice == nil && input.state != .waiting {
        // Keep a question or action label above recovery instructions, even while paused.
        let fix = micDetail(mic, talk: input.talk, speaking: false)
        line.detail = input.override.map { $0 + "\n" + fix } ?? fix
        line.tone = .warn
      }
      return line
    }
    if input.micSilent && mic.live { return CompanionLine(title: "No audio", detail: micSilent, tone: .warn) }
    if let notice = input.voiceNotice, [.listening, .continuous, .paused].contains(mic) {
      return CompanionLine(title: mic.title, detail: notice)
    }
    if mic == .off || mic == .quiet {
      // Ready with the mic off: name the press that works now, or only typing when none does.
      let ready = input.voiceReady && !input.muted
      return CompanionLine(title: mic.title, detail: offStep(mic, talk: input.talk, ready: ready),
                           showsMicAction: ready)
    }
    return CompanionLine(title: mic.title, detail: mic == .words && !input.transcript.isEmpty
      ? input.transcript : micDetail(mic, talk: input.talk, speaking: input.speaking), tone: mic.warning ? .warn : .calm)
  }

  private static func content(_ input: Inputs) -> CompanionLine {
    if input.stopped { return CompanionLine(title: "Stopped", detail: "Nothing else will happen", tone: .stopped, keys: 0) }
    if input.escapeHint { return CompanionLine(title: "Press Esc again to stop", detail: "once more", tone: .calm, keys: 2) }
    if input.paused { return CompanionLine(title: "Paused", detail: "Paused while you work") }
    if let notice = input.notice { return CompanionLine(title: input.state.title, detail: notice) }
    if let notice = input.voiceNotice, input.state == .idle || input.state == .listening || input.state == .done {
      return CompanionLine(title: "Ready", detail: notice)
    }
    let heard = input.transcript.isEmpty ? nil : "\u{201c}" + input.transcript + "\u{201d}"
    switch input.state {
    case .idle, .listening:
      if let override = input.override { return CompanionLine(title: input.state.title, detail: override) }
      if input.micSilent && input.listening && !input.muted {
        return CompanionLine(title: "Ready", detail: CompanionLine.micSilent, tone: .warn)
      }
      if input.state == .listening || (input.listening && heard != nil) {
        return CompanionLine(title: "Listening", detail: heard ?? "Go ahead")
      }
      let detail = input.muted ? "Mic muted. Type a request"
          : input.listening ? (input.practicing ? "Say \u{201c}Can you hear me?\u{201d}" : "Talk or type a request")
          : "Mic off. Type a request"
      return CompanionLine(title: "Ready", detail: detail)
    case .thinking:
      return CompanionLine(title: "Thinking", detail: input.override ?? heard ?? "Looking at your screen")
    case .working:
      if let pointing = input.pointing {
        return CompanionLine(title: "Pointing", detail: input.override ?? pointing)
      }
      return CompanionLine(title: "Working", detail: input.override ?? "Press Esc twice to stop")
    case .waiting:
      return CompanionLine(title: "Needs your click", detail: input.override ?? "Only your own click goes ahead", tone: .warn)
    case .paused:
      return CompanionLine(title: "Paused", detail: input.override ?? "Paused while you work")
    case .error:
      return CompanionLine(title: input.state.title, detail: input.override ?? "Nothing else will happen", tone: .warn)
    case .done:
      return CompanionLine(title: "Done", detail: input.override ?? "Talk or type a request")
    }
  }
}

/// The brand colours from the design handoff, light and dark. Only these, no system red.
enum PersiPalette {
  static func rgb(_ hex: UInt32, _ alpha: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
            blue: CGFloat(hex & 0xff) / 255, alpha: alpha)
  }

  static func pair(_ light: NSColor, _ dark: NSColor) -> NSColor {
    NSColor(name: nil) { appearance in
      appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
    }
  }

  static func isDark(_ appearance: NSAppearance) -> Bool {
    appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
  }

  static let iris = pair(rgb(0x5B3CC4), rgb(0xA88CF6))
  static let onIris = pair(rgb(0xFFFFFF), rgb(0x160B33))
  static let stroke = pair(rgb(0x5B3CC4), rgb(0xB9A2FA))
  static let character = pair(rgb(0x2C1170), rgb(0xF4F0FF))
  /// Behind the character, so it reads over any window.
  static let keyline = pair(rgb(0xFFFFFF, 0.92), rgb(0x160B33, 0.85))
  static let echo = pair(rgb(0x6D4FB5), rgb(0xA88CF6))
  static let orbit = echo
  static let speechCapsule = rgb(0x17122E)
  static let speechIris = rgb(JarvisMarkOutlines.darkBubble)
  static let gold = rgb(0xFFC24D)
  static let planetEdge = rgb(0x9A6200)
  /// The Persi Jarvis bubble and the pointer on it, at rest and acting, from the mark's masters.
  static let bubble = pair(rgb(JarvisMarkOutlines.lightBubble), rgb(JarvisMarkOutlines.darkBubble))
  static let onBubble = pair(rgb(JarvisMarkOutlines.lightCursor), rgb(JarvisMarkOutlines.darkCursor))
  static let activeBubble = pair(rgb(JarvisMarkOutlines.lightActiveBubble), rgb(JarvisMarkOutlines.darkActiveBubble))
  static let onActive = rgb(JarvisMarkOutlines.activeCursor)
  static let ringGold = pair(rgb(0x8F5B00), rgb(0xFFC24D))
  static let halo = pair(rgb(0xFFC24D, 0.42), rgb(0xFFC24D, 0.22))
  static let hud = pair(rgb(0xFAFAFC, 0.96), rgb(0x1C1B22, 0.95))
  static let hudLine = pair(NSColor.black.withAlphaComponent(0.10), NSColor.white.withAlphaComponent(0.12))
  static let hudInk = pair(rgb(0x1F1D27), rgb(0xF1F0F6))
  static let hudSub = pair(rgb(0x55525F), rgb(0xB9B6C6))
  static let card = pair(rgb(0xFFFFFF), rgb(0x18171D))
  static let cardInk = pair(rgb(0x24222D), rgb(0xECEBF3))
  static let cardMuted = pair(rgb(0x55525F), rgb(0xB9B6C6))
  static let ok = pair(rgb(0x23804F), rgb(0x5FD08F))
  /// The light that runs round the bubble while Persi listens.
  static let glint = pair(rgb(0xFFFFFF), rgb(0xFFFFFF))
}

/// The Persi Jarvis mark and its pointer, the character that leaves the mark and points. Drawn
/// with Core Graphics in flipped coordinates (y down), as the mark's outlines are. The code keeps
/// the older name "chevron" for the pointer.
enum PersiArt {
  /// Points per character unit at scale 1: the design draws 120 units in 80 pt.
  static let unit: CGFloat = 80.0 / 120.0
  /// The pointer's centre in mark units, and the factor from mark to character units: the
  /// pointer is 39.2 character units tall, as the chevron before it was.
  static let chevronCentre = JarvisMarkOutlines.cursorCentre
  static let chevronFactor: CGFloat = 39.2 / JarvisMarkOutlines.cursorHeight
  /// The turn that points the pointer's tip along +x, at what it points to. It turns into it as
  /// it leaves the mark and back as it folds home, with the orbit's opacity.
  static let aim: CGFloat = {
    let tip = JarvisMarkOutlines.cursorTip, centre = JarvisMarkOutlines.cursorCentre
    return -atan2(tip.y - centre.y, tip.x - centre.x)
  }()

  private static func cg(_ rings: [[CGFloat]], closed: Bool = true) -> CGPath {
    let path = CGMutablePath()
    for ring in rings where ring.count >= 4 {
      path.move(to: CGPoint(x: ring[0], y: ring[1]))
      var index = 2
      while index + 1 < ring.count {
        path.addLine(to: CGPoint(x: ring[index], y: ring[index + 1]))
        index += 2
      }
      if closed { path.closeSubpath() }
    }
    return path
  }

  static let bubble = cg(JarvisMarkOutlines.bubble)
  static let chevron = cg(JarvisMarkOutlines.cursor)
  static let voice = cg(JarvisMarkOutlines.voice)
  static let circleCentre = JarvisMarkOutlines.circleCentre
  static let circleRadius = JarvisMarkOutlines.circleRadius
  /// The voice bars, each with its centre line, so they can grow with the voice.
  static let bars: [CGRect] = JarvisMarkOutlines.voice.map { ring in
    let xs = stride(from: 0, to: ring.count, by: 2).map { ring[$0] }
    let ys = stride(from: 1, to: ring.count, by: 2).map { ring[$0] }
    return CGRect(x: xs.min()!, y: ys.min()!, width: xs.max()! - xs.min()!, height: ys.max()! - ys.min()!)
  }

  /// A point on the ring just outside the bubble's round, where the listening light runs.
  static func onRing(_ angle: CGFloat, out: CGFloat = 1.7) -> CGPoint {
    let r = circleRadius + out
    return CGPoint(x: circleCentre.x + r * cos(angle), y: circleCentre.y + r * sin(angle))
  }

  /// The whole mark fitted into `rect`. `chevron` is false while the pointer is out on screen.
  /// `look` is the mark's life: the voice turns the pointer into voice bars that follow it and runs a
  /// light round the bubble, thinking warms the bubble to gold and lets the light run by itself, done
  /// sends one ring out from the bubble.
  static func mark(_ ctx: CGContext, in rect: CGRect, chevron showChevron: Bool, look: MarkMotion.Look = .rest,
                   appearance: NSAppearance) {
    var colours: (bubble: NSColor, active: NSColor, ink: NSColor, cool: NSColor, aura: NSColor) =
      (.clear, .clear, .clear, .clear, .clear)
    appearance.performAsCurrentDrawingAppearance {
      colours = (NSColor(cgColor: PersiPalette.bubble.cgColor) ?? .purple,
                 NSColor(cgColor: PersiPalette.activeBubble.cgColor) ?? .orange,
                 NSColor(cgColor: PersiPalette.onBubble.cgColor) ?? .white,
                 NSColor(cgColor: PersiPalette.glint.cgColor) ?? .white,
                 NSColor(cgColor: PersiPalette.iris.cgColor) ?? .purple)
    }
    let dark = PersiPalette.isDark(appearance)
    let warm = min(1, max(0, look.warm))
    ctx.saveGState()
    defer { ctx.restoreGState() }
    // A soft aura behind the mark that breathes with the voice; drawn before the mark's transform.
    let glow = max(look.glow, look.flash * 0.6)
    if glow > 0.01 {
      let radius = min(rect.width, rect.height * 1.5) * (0.42 + 0.14 * min(1, glow))
      let centre = CGPoint(x: rect.midX, y: rect.midY)
      let tint = colours.aura.blended(withFraction: warm, of: PersiPalette.gold) ?? colours.aura
      let inner = tint.withAlphaComponent(min(0.34, 0.3 * glow)).cgColor
      if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [inner, tint.withAlphaComponent(0).cgColor] as CFArray,
                                   locations: [0, 1]) {
        ctx.drawRadialGradient(gradient, startCenter: centre, startRadius: 0, endCenter: centre, endRadius: radius, options: [])
      }
    }
    ctx.concatenate(JarvisMarkOutlines.transform(fitting: rect))
    // The light round the bubble: a short comet on a ring just outside its round.
    if look.arc > 0.005 {
      let light = colours.cool.blended(withFraction: warm, of: PersiPalette.gold) ?? colours.cool
      // White vanishes on a light pill: there the light takes the bubble's own colour.
      let head = dark ? light : (colours.bubble.blended(withFraction: warm, of: PersiPalette.planetEdge) ?? colours.bubble)
      let length = min(0.9, look.arc) * 2 * .pi
      let pieces = 14
      ctx.saveGState()
      ctx.setLineCap(.round)
      ctx.setLineWidth(1.3)
      for i in 0..<pieces {
        let from = look.angle - length * CGFloat(pieces - i) / CGFloat(pieces)
        let to = look.angle - length * CGFloat(pieces - i - 1) / CGFloat(pieces)
        let segment = CGMutablePath()
        for step in 0...6 {
          let p = onRing(from + (to - from) * CGFloat(step) / 6)
          if step == 0 { segment.move(to: p) } else { segment.addLine(to: p) }
        }
        // The head is brightest; the tail fades out.
        let t = CGFloat(i + 1) / CGFloat(pieces)
        ctx.addPath(segment)
        ctx.setStrokeColor(head.withAlphaComponent(min(1, 0.45 + look.glow) * t * t).cgColor)
        ctx.strokePath()
      }
      ctx.restoreGState()
    }
    let flash = min(1, max(0, look.ring))
    if flash > 0.01 {
      // Done: one ring leaves the bubble and fades as it grows.
      let r = circleRadius + 1 + (1 - flash) * 7
      ctx.setStrokeColor(PersiPalette.gold.withAlphaComponent(0.85 * flash).cgColor)
      ctx.setLineWidth(1.4 * flash + 0.3)
      ctx.strokeEllipse(in: CGRect(x: circleCentre.x - r, y: circleCentre.y - r, width: 2 * r, height: 2 * r))
    }
    // The bubble grows a little with a pulse or the done flash.
    let grow = 1 + min(1, max(0, look.pulse)) * 0.12 + flash * 0.1
    ctx.translateBy(x: circleCentre.x, y: circleCentre.y)
    ctx.scaleBy(x: grow, y: grow)
    ctx.translateBy(x: -circleCentre.x, y: -circleCentre.y)
    let ground = colours.bubble.blended(withFraction: warm, of: colours.active) ?? colours.bubble
    let ink = colours.ink.blended(withFraction: warm, of: PersiPalette.onActive) ?? colours.ink
    ctx.addPath(bubble)
    ctx.setFillColor(ground.cgColor)
    ctx.fillPath()
    // The voice: the pointer gives way to bars that follow the level. Out on screen, the bubble
    // shows the bars while Persi hears you and waits empty otherwise.
    let lv = min(1, max(0, look.level))
    let voice = showChevron ? min(1, max(0, (lv - 0.04) / 0.2)) : (lv > 0.02 ? 1 : 0)
    if voice > 0.01 {
      ctx.saveGState()
      ctx.setAlpha(voice)
      ctx.setFillColor(ink.cgColor)
      for (i, bar) in bars.enumerated() {
        // Each bar moves on its own beat, from a third of its height to its full height and a little more.
        let beat = 0.5 + 0.5 * sin(look.angle * 3 + CGFloat(i) * 1.9)
        let k = 0.35 + lv * (0.55 + 0.35 * beat)
        let h = max(bar.width, bar.height * k)
        let r = CGRect(x: bar.minX, y: bar.midY - h / 2, width: bar.width, height: h)
        ctx.addPath(CGPath(roundedRect: r, cornerWidth: bar.width / 2, cornerHeight: bar.width / 2, transform: nil))
      }
      ctx.fillPath()
      ctx.restoreGState()
    }
    if showChevron && voice < 0.99 {
      ctx.saveGState()
      ctx.setAlpha(1 - voice)
      // The pointer leans in its bubble; its centre stays inside the round.
      ctx.translateBy(x: chevronCentre.x + look.lean * 1.1, y: chevronCentre.y)
      ctx.scaleBy(x: 1 - voice * 0.3, y: 1 - voice * 0.3)
      ctx.translateBy(x: -chevronCentre.x, y: -chevronCentre.y)
      ctx.addPath(chevron)
      ctx.setFillColor(ink.cgColor)
      ctx.fillPath()
      ctx.restoreGState()
    }
  }

  /// The pointer's centre and size in a mark fitted into `rect` (flipped), for the fold back.
  static func chevronInMark(_ rect: CGRect) -> (centre: CGPoint, scale: CGFloat) {
    let t = JarvisMarkOutlines.transform(fitting: rect)
    let centre = chevronCentre.applying(t)
    // Character scale at which its chevron matches the mark's.
    return (centre, t.a / (chevronFactor * unit))
  }

  struct Pose: Equatable {
    var scale: CGFloat = PersiArt.chevronScaleHome
    var rotation: CGFloat = 0
    var mirrored = false
    var level: CGFloat = 0
    var orbit: CGFloat = 0.62
    var orbitOpacity: CGFloat = 1
    var planetAngle: CGFloat = -0.25
    var stretch: CGFloat = 0
    var direction: CGFloat = 0
    var lift: CGFloat = 0
    var opacity: CGFloat = 1
  }

  static let chevronScaleHome: CGFloat = 0.58
  /// The flying pointer's voice ring, in character units: the round of the mark's bubble.
  static let voiceRing: CGFloat = 28

  /// The character at `centre` (flipped view coordinates): its voice ring, echoes and chevron.
  static func character(_ ctx: CGContext, centre: CGPoint, pose: Pose, appearance: NSAppearance) {
    var c: (orbit: CGColor, ink: CGColor, echo: CGColor, keyline: CGColor, shadow: CGColor) =
      (NSColor.clear.cgColor, NSColor.clear.cgColor, NSColor.clear.cgColor, NSColor.clear.cgColor, NSColor.clear.cgColor)
    let dark = PersiPalette.isDark(appearance)
    appearance.performAsCurrentDrawingAppearance {
      c = (PersiPalette.orbit.cgColor, PersiPalette.character.cgColor, PersiPalette.echo.cgColor,
           PersiPalette.keyline.cgColor, NSColor(srgbRed: dark ? 0 : 0.08, green: dark ? 0 : 0.05, blue: dark ? 0 : 0.19,
                                                 alpha: dark ? 0.55 : 0.32).cgColor)
    }
    guard pose.opacity > 0.01 else { return }
    ctx.saveGState()
    defer { ctx.restoreGState() }
    ctx.setAlpha(pose.opacity)
    let u = unit * pose.scale
    // A soft shadow that drops away as the character lifts.
    if pose.lift < 25 {
      ctx.saveGState()
      let w = 36 * unit * pose.scale * 0.75 * (1 - pose.lift / 70), h = w / 2
      let at = CGPoint(x: centre.x + pose.lift * 0.5, y: centre.y + 8 * pose.scale + pose.lift * 0.6)
      ctx.setAlpha(pose.opacity * max(0, 0.9 - pose.lift / 40))
      let space = CGColorSpaceCreateDeviceRGB()
      if let gradient = CGGradient(colorsSpace: space, colors: [c.shadow, c.shadow.copy(alpha: 0)!] as CFArray,
                                   locations: [0, 1]) {
        ctx.translateBy(x: at.x, y: at.y)
        ctx.scaleBy(x: 1, y: h / max(1, w))
        ctx.drawRadialGradient(gradient, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: w,
                               options: [])
      }
      ctx.restoreGState()
    }
    ctx.translateBy(x: centre.x, y: centre.y - pose.lift * 0.35)
    if pose.stretch > 0.001 {
      ctx.rotate(by: pose.direction)
      ctx.scaleBy(x: 1 + pose.stretch, y: 1 - pose.stretch * 0.55)
      ctx.rotate(by: -pose.direction)
    }
    ctx.scaleBy(x: u, y: u)
    if pose.mirrored { ctx.scaleBy(x: -1, y: 1) }
    // The voice ring, the round of the mark's bubble: a stroke whose length follows the voice,
    // with a keyline for busy screens.
    let ring = voiceRing
    let length = min(1, max(0, pose.orbit))
    if pose.orbitOpacity > 0.01 && length > 0.01 {
      let ellipse = CGMutablePath()
      let steps = 72
      let start = pose.planetAngle - length * 2 * .pi
      for i in 0...steps {
        let a = start + CGFloat(i) / CGFloat(steps) * length * 2 * .pi
        let p = CGPoint(x: ring * cos(a), y: ring * sin(a))
        if i == 0 { ellipse.move(to: p) } else { ellipse.addLine(to: p) }
      }
      ctx.saveGState()
      ctx.setAlpha(pose.opacity * pose.orbitOpacity)
      ctx.setLineCap(.round)
      ctx.addPath(ellipse)
      ctx.setStrokeColor(c.keyline)
      ctx.setLineWidth(4.6)
      ctx.strokePath()
      ctx.addPath(ellipse)
      ctx.setStrokeColor(c.orbit)
      ctx.setLineWidth(2.4)
      ctx.strokePath()
      // The bubble's tail, as in the mark, while the ring is whole.
      let whole = min(1, max(0, (length - 0.88) / 0.12))
      if whole > 0.01 {
        let tail = CGMutablePath()
        tail.move(to: CGPoint(x: ring * cos(117 * .pi / 180), y: ring * sin(117 * .pi / 180)))
        tail.addLine(to: CGPoint(x: -1.1 * ring, y: 1.15 * ring))
        tail.addLine(to: CGPoint(x: ring * cos(151 * .pi / 180), y: ring * sin(151 * .pi / 180)))
        ctx.setAlpha(pose.opacity * pose.orbitOpacity * whole)
        ctx.setLineJoin(.round)
        ctx.addPath(tail)
        ctx.setStrokeColor(c.keyline)
        ctx.setLineWidth(4.6)
        ctx.strokePath()
        ctx.addPath(tail)
        ctx.setStrokeColor(c.orbit)
        ctx.setLineWidth(2.4)
        ctx.strokePath()
      }
      ctx.restoreGState()
    }
    ctx.saveGState()
    ctx.rotate(by: pose.rotation)
    let lv = min(1, max(0, pose.level))
    func body(_ dx: CGFloat, _ colour: CGColor, _ alpha: CGFloat, keyline: Bool) {
      ctx.saveGState()
      ctx.setAlpha(pose.opacity * alpha)
      ctx.translateBy(x: dx, y: 0)
      if dx == 0 { ctx.scaleBy(x: 1 + lv * 0.16, y: 1 - lv * 0.1) }
      // Upright as in the mark while it leaves or folds home, tip first once it is out.
      ctx.rotate(by: aim * min(1, max(0, pose.orbitOpacity)))
      ctx.scaleBy(x: chevronFactor, y: chevronFactor)
      ctx.translateBy(x: -chevronCentre.x, y: -chevronCentre.y)
      if keyline {
        ctx.addPath(chevron)
        ctx.setStrokeColor(c.keyline)
        ctx.setLineJoin(.round)
        // 2.9 character units, whatever the pointer's size in mark units.
        ctx.setLineWidth(2.88 / chevronFactor)
        ctx.strokePath()
      }
      ctx.addPath(chevron)
      ctx.setFillColor(colour)
      ctx.fillPath(using: .evenOdd)
      ctx.restoreGState()
    }
    if lv > 0.02 {
      body(-8 - lv * 18, c.echo, 0.04 + lv * 0.22, keyline: false)
      body(-4 - lv * 9, c.echo, 0.1 + lv * 0.35, keyline: false)
    }
    body(0, c.ink, 1, keyline: true)
    ctx.restoreGState()
    if pose.orbitOpacity > 0.01 {
      // The light at the ring's head, in the ring's own colour, over a keyline.
      let a = pose.planetAngle
      let p = CGPoint(x: ring * cos(a), y: ring * sin(a))
      ctx.setAlpha(pose.opacity * pose.orbitOpacity)
      ctx.setFillColor(c.keyline)
      ctx.fillEllipse(in: CGRect(x: p.x - 6, y: p.y - 6, width: 12, height: 12))
      ctx.setFillColor(c.orbit)
      ctx.fillEllipse(in: CGRect(x: p.x - 4.5, y: p.y - 4.5, width: 9, height: 9))
    }
  }
}

/// The pointer: the chevron out of the mark, with its own voice ring. Click-through.
private final class CharacterView: NSView {
  var pose = PersiArt.Pose() { didSet { if pose != oldValue { needsDisplay = true } } }
  override var isFlipped: Bool { true }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    guard let ctx = NSGraphicsContext.current?.cgContext else { return }
    PersiArt.character(ctx, centre: CGPoint(x: bounds.midX, y: bounds.midY), pose: pose, appearance: effectiveAppearance)
  }
}

/// The caption can time out before recognition finishes or Return is pressed.
/// Track only the reference to a reply, never the partial words. Overlapping
/// recognition segments and the typed draft must not borrow each other's target.
struct ReplyContext {
  private var spoken = Set<Int>()
  private var draft = false

  mutating func speech(_ words: String, number: Int, visible: Bool, final: Bool)
      -> (text: String, change: ReplyAdjustment?) {
    if visible { spoken.insert(number) }
    if !final {
      let local = ReplyAdjustment.mayAdjust(words, hasReply: spoken.contains(number))
      return (local ? "" : words, nil)
    }
    let change = ReplyAdjustment.parse(words, hasReply: spoken.remove(number) != nil)
    return (change == nil ? words : "", change)
  }

  mutating func edit(empty: Bool, visible: Bool) {
    draft = !empty && (draft || visible)
  }

  mutating func submit(visible: Bool) -> Bool {
    defer { draft = false }
    return draft || visible
  }

  mutating func cancelSpeech() { spoken.removeAll() }
}

/// Only whole requests about the companion belong here. Instructions naming
/// an app, a document or a second action must still use the regular planner.
enum ReplyAdjustment: Equatable {
  /// `text`: the size of Persi's own words, by `steps` sizes ("much bigger" is two).
  case scale(Bool), text(Bool, steps: Int = 1), move(CGFloat, CGFloat), reset

  var scales: Bool {
    if case .scale = self { return true }
    return false
  }

  static let sizes = [85, 100, 115, 130, 150]
  /// The largest sizes read from a normal distance; the reply widens with them.
  static let fonts = [90, 100, 115, 130, 150, 175]
  private static let resets = ["reset appearance", "reset the reply window"]

  private static func normalized(_ words: String) -> String {
    var phrase = words.lowercased().trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
    // Recognition can insert a comma after “please”. Accept it on either
    // side of “can you” without stripping words from the instruction itself.
    let prefixes = ["can you ", "could you ", "please ", "please, "]
    for _ in 0..<2 {
      guard let prefix = prefixes.first(where: { phrase.hasPrefix($0) }) else { break }
      phrase.removeFirst(prefix.count)
    }
    // A trailing “please” keeps the instruction, as in “make the reply smaller, please”.
    for suffix in [", please", " please"] where phrase.hasSuffix(suffix) {
      phrase.removeLast(suffix.count)
      phrase = phrase.trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
      break
    }
    return phrase
  }

  private static func subjects(_ hasReply: Bool) -> [String] {
    ["the reply", "the response", "the reply window", "the response window",
     "your window", "your reply", "your response", "the persi bar", "the bar", "the input bar", "the command bar",
     "the text window", "the answer", "the answer window", "the jarvis reply", "the jarvis bar"]
      + (hasReply ? ["it", "this"] : [])
  }

  /// Avoid starting a speculative plan while the rest of a local request
  /// is still arriving. Only parse a whole instruction on the final.
  static func mayAdjust(_ words: String, hasReply: Bool) -> Bool {
    let phrase = normalized(words)
    if phrase == "can you" || phrase == "could you" || phrase == "please" || mayBeText(words) { return true }
    if phrase.hasPrefix("reset") { return resets.contains { $0.hasPrefix(phrase) } }
    guard phrase.hasPrefix("move ") || phrase.hasPrefix("make ") else {
      return phrase == "move" || phrase == "make"
    }
    let subject = String(phrase.dropFirst(5))
    let candidates = subjects(hasReply) + ["your text"] + (hasReply ? ["the text", "the font"] : [])
    return candidates.contains { $0.hasPrefix(subject) || subject.hasPrefix($0 + " ") }
  }

  // MARK: Persi's own words

  /// Words a request about the size of Persi's text is made of. Any other word (a document, an
  /// app, "in", "and", "type") leaves the request to the planner.
  private static let textVocabulary: Set<String> = [
    "make", "the", "your", "text", "font", "size", "letters", "letter", "words", "writing", "reply", "answer",
    "bigger", "larger", "smaller", "increase", "decrease", "reduce", "enlarge", "shrink", "grow", "raise", "lower",
    "much", "a", "lot", "way", "far", "little", "bit", "slightly", "more", "very", "really", "so", "please", "thanks",
    "that", "you", "produce", "write", "show", "is", "are", "too", "small", "tiny", "big", "large", "i", "can't",
    "cant", "cannot", "can", "not", "read", "this", "it", "hard", "to", "could", "would", "will", "me", "for", "up",
    "down", "bump", "turn",
  ]
  private static let textSubjects: Set<String> = ["text", "font", "letters", "letter", "words", "writing"]
  private static let upWords: Set<String> = ["bigger", "larger", "increase", "enlarge", "grow", "raise"]
  private static let downWords: Set<String> = ["smaller", "decrease", "reduce", "shrink", "lower"]

  private static func tokens(_ words: String) -> [String] {
    words.lowercased().replacingOccurrences(of: "\u{2019}", with: "'")
      .split { !($0.isLetter || $0 == "'") }.map(String.init)
  }

  /// "Make the text bigger that you produce", "increase the font size", "text is too small",
  /// "I can't read this, make it bigger", "make the letters much smaller". Nil when a word points
  /// anywhere else, or the direction is missing or contradictory.
  static func textChange(_ words: String, hasReply: Bool) -> Self? {
    let list = tokens(words)
    guard !list.isEmpty, list.allSatisfy(textVocabulary.contains) else { return nil }
    let set = Set(list)
    let complaint = set.contains("read")
    // "It" or "this" is Persi's text only when the person says they cannot read it.
    guard !set.isDisjoint(with: textSubjects) || (complaint && !set.isDisjoint(with: ["it", "this"])) else {
      return nil
    }
    var up = !set.isDisjoint(with: upWords)
    var down = !set.isDisjoint(with: downWords)
    for (index, word) in list.enumerated() where word == "too" && index + 1 < list.count {
      if ["small", "tiny"].contains(list[index + 1]) { up = true }
      if ["big", "large"].contains(list[index + 1]) { down = true }
    }
    if list.contains("up") && (set.contains("turn") || set.contains("bump")) { up = true }
    if list.contains("down") && set.contains("turn") { down = true }
    guard up != down else { return nil }
    let much = !set.isDisjoint(with: ["much", "lot", "way", "far"])
    return .text(up, steps: much ? 2 : 1)
  }

  /// A partial that could still become a request about Persi's text.
  private static func mayBeText(_ words: String) -> Bool {
    let list = tokens(words)
    guard !list.isEmpty, list.allSatisfy(textVocabulary.contains) else { return false }
    // A size word alone ("make it bigger") may still be about the reply window or the screen.
    return !Set(list).isDisjoint(with: textSubjects.union(["read"]))
  }

  /// A window question replaced the displayed answer. Route an explicit resize to
  /// its ticket, where the original answer is held. The bar has its own controls.
  static func answerResize(_ words: String) -> String? {
    let phrase = normalized(words)
    guard let size = phrase.split(separator: " ").last, ["larger", "bigger", "smaller"].contains(size),
          phrase.hasPrefix("make "), phrase.count > 6 + size.count else { return nil }
    let subject = String(phrase.dropFirst(5).dropLast(size.count + 1))
    guard ["the reply", "my reply", "your reply", "the text reply", "my text reply", "your text reply",
           "the response", "your response", "the answer", "your answer", "the jarvis reply",
           "the reply window", "the response window", "the answer window", "the text window",
           "your window"].contains(subject)
    else { return nil }
    return "make the reply " + (size == "smaller" ? "smaller" : "bigger")
  }

  static func parse(_ words: String, hasReply: Bool) -> Self? {
    let phrase = normalized(words)
    if resets.contains(phrase) { return .reset }
    if let change = textChange(words, hasReply: hasReply) { return change }
    let targets = subjects(hasReply)
    if phrase.hasPrefix("make "), let size = phrase.split(separator: " ").last,
       ["larger", "bigger", "smaller"].contains(size) {
      let subject = String(phrase.dropFirst(5).dropLast(size.count + 1))
      if targets.contains(subject) { return .scale(size != "smaller") }
      if ["the reply text", "your text", "the response text"].contains(subject)
          || (hasReply && ["the text", "the font"].contains(subject)) { return .text(size != "smaller") }
    }
    for target in targets where phrase.hasPrefix("move " + target + " ") {
      var destination = String(phrase.dropFirst(6 + target.count))
      if destination.hasPrefix("to ") { destination.removeFirst(3) }
      if destination.hasPrefix("the ") { destination.removeFirst(4) }
      if destination.hasSuffix(" corner") { destination.removeLast(7) }
      switch destination {
      case "top", "up": return .move(0.5, 1)
      case "left", "top left": return .move(0, 1)
      case "right", "top right": return .move(1, 1)
      case "bottom", "down": return .move(0.5, 0)
      case "bottom left": return .move(0, 0)
      case "bottom right": return .move(1, 0)
      default: continue // "the reply" may be followed by "window".
      }
    }
    return nil
  }

  func apply(to placement: inout CompanionPlacement) -> String {
    func step(_ value: CGFloat, _ choices: [Int], _ larger: Bool) -> CGFloat {
      let current = Int((value * 100).rounded())
      let next = larger ? choices.first { $0 > current } : choices.last { $0 < current }
      return CGFloat(next ?? current) / 100
    }
    switch self {
    case .scale(let up):
      placement.scale = step(placement.scale, Self.sizes, up)
      return "Overlay size is now \(Int((placement.scale * 100).rounded())) percent."
    case .text(let up, let steps):
      for _ in 0..<max(1, steps) { placement.font = step(placement.font, Self.fonts, up) }
      return "Text size is now \(Int((placement.font * 100).rounded())) percent."
    case .move(let x, let y):
      placement.x = x
      placement.y = y
      return "I've moved the reply."
    case .reset:
      placement = CompanionPlacement()
      return "I've reset the bar and reply."
    }
  }
}

/// The anchor is the centre of the mark relative to the usable display. A
/// temporary move around a target never overwrites the person's placement.
struct CompanionPlacement {
  var x: CGFloat = 0.5
  var y: CGFloat = 1
  var scale: CGFloat = 1
  var font: CGFloat = 1
  var followPointer = true

  init(_ saved: [String: Double] = [:]) {
    func value(_ name: String, _ fallback: Double, _ limits: ClosedRange<Double>) -> CGFloat {
      guard let value = saved[name], value.isFinite else { return fallback }
      return min(limits.upperBound, max(limits.lowerBound, value))
    }
    x = value("x", 0.5, 0...1)
    y = value("y", 1, 0...1)
    scale = value("scale", 1, 0.85...1.5)
    font = value("font", 1, 0.9...1.75)
    followPointer = saved["followPointer"] != 0
  }

  var values: [String: Double] {
    ["x": x, "y": y, "scale": scale, "font": font, "followPointer": followPointer ? 1 : 0]
  }

  func destination<Screen>(current: Screen?, pointer: Screen?, fallback: Screen?, busy: Bool) -> Screen? {
    if let current, busy || !followPointer { return current }
    return pointer ?? current ?? fallback
  }

  /// The renderer sends desktop points measured down from the primary display's top left.
  /// Choose the display with most of the card, even if the pointer moved during startup.
  static func tutorial(_ card: CGRect, primaryHeight: CGFloat, screens: [CGRect]) -> (Int, CGRect)? {
    let box = CGRect(x: card.minX, y: primaryHeight - card.maxY, width: card.width, height: card.height)
    let areas = screens.map { screen -> CGFloat in
      let hit = screen.intersection(box)
      return hit.isNull ? 0 : hit.width * hit.height
    }
    guard let i = areas.indices.max(by: { areas[$0] < areas[$1] }), areas[i] > 0 else { return nil }
    return (i, box)
  }

  /// The pill's width while words arrive: it grows to a comfortable width once and holds there,
  /// so it never resizes word by word; it returns to its natural width when the words end.
  static func liveWidth(natural: CGFloat, held: CGFloat?, comfortable: CGFloat, least: CGFloat, widest: CGFloat) -> CGFloat {
    min(widest, max(least, natural, held ?? 0, comfortable))
  }

  static func fit(_ rect: CGRect, inside area: CGRect, avoiding obstacles: [CGRect]) -> CGRect {
    func clamped(_ x: CGFloat, _ y: CGFloat) -> CGRect {
      CGRect(x: max(area.minX, min(x, area.maxX - rect.width)),
             y: max(area.minY, min(y, area.maxY - rect.height)), width: rect.width, height: rect.height)
    }
    let origin = clamped(rect.minX, rect.minY)
    guard obstacles.contains(where: { $0.intersects(origin) }) else { return origin }
    let options = obstacles.flatMap { box in
      [clamped(origin.minX, box.minY - rect.height - 10), clamped(origin.minX, box.maxY + 10),
       clamped(box.minX - rect.width - 10, origin.minY), clamped(box.maxX + 10, origin.minY)]
    }
    func score(_ box: CGRect) -> CGFloat {
      let overlap = obstacles.reduce(CGFloat.zero) { prior, other in
        let common = box.intersection(other)
        return prior + (common.isNull ? 0 : common.width * common.height)
      }
      return overlap * 10_000 + hypot(box.minX - origin.minX, box.minY - origin.minY)
    }
    return ([origin] + options).min { score($0) < score($1) } ?? origin
  }
}

/// What a click on the pill's mark, status or the menu's typing item does to the text field. A
/// field that shows but does not have the keyboard takes it: keys typed after such a click must
/// reach the pill, never the app in front. Only a click on a focused, empty field closes it, and a
/// draft is never hidden by a click.
enum CompanionInputClick: Equatable {
  case open, focus, close

  static func decide(expanded: Bool, key: Bool, empty: Bool) -> CompanionInputClick {
    if !expanded { return .open }
    return key && empty ? .close : .focus
  }

  /// The menu item names what a click would do.
  static func menuTitle(expanded: Bool, key: Bool, empty: Bool) -> String {
    decide(expanded: expanded, key: key, empty: empty) == .close ? "Hide input" : "Type a request"
  }
}

/// How long a reply stays beside the pill. A reply after "Show the bar" stays until the next
/// request, up to two minutes, so someone following the steps in Persi can still read it.
enum CompanionReply {
  static let heldSeconds: TimeInterval = 120

  static func seconds(characters: Int, held: Bool) -> TimeInterval {
    held ? heldSeconds : min(35, max(6, Double(characters) / 15))
  }

  /// A caption that fades during typing or speech can remain a candidate. A held caption is
  /// also considered while it is visible, without being mistaken for the foreground app.
  static func referable(visible: Bool, shownAgo: TimeInterval, characters: Int) -> Bool {
    visible && shownAgo >= 0 && shownAgo < seconds(characters: characters, held: false)
  }
}

/// Drag the official Persi mark. A click opens the single input, a secondary
/// click opens local controls. The rest of the desktop keeps its focus.
private final class CompanionBadge: NSView {
  var toggle: (() -> Void)?
  var drag: ((CGPoint, Bool) -> Void)?
  var options: (() -> NSMenu)?
  var hasWave = false { didSet { if hasWave != oldValue { needsDisplay = true } } }
  /// False while the chevron is out on screen as the pointer.
  var chevron = true { didSet { if chevron != oldValue { needsDisplay = true } } }
  var look = MarkMotion.Look.rest { didSet { if look != oldValue { needsDisplay = true } } }
  /// Room around the mark for its aura.
  var aura: CGFloat = 0 { didSet { if aura != oldValue { needsDisplay = true } } }
  /// The mark's own rectangle inside the badge, which is larger so it is easy to click and drag.
  var markRect: CGRect { bounds.insetBy(dx: 1 + aura, dy: 1 + aura) }
  private var start: CGPoint?
  private var moved = false
  override var isFlipped: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func menu(for event: NSEvent) -> NSMenu? { options?() }
  override func accessibilityPerformPress() -> Bool { toggle?(); return true }
  override func accessibilityPerformShowMenu() -> Bool {
    options?().popUp(positioning: nil, at: CGPoint(x: 0, y: bounds.maxY), in: self)
    return true
  }
  override func mouseDown(with event: NSEvent) { start = NSEvent.mouseLocation; moved = false }
  override func mouseDragged(with event: NSEvent) {
    let p = NSEvent.mouseLocation
    guard let start, moved || hypot(p.x - start.x, p.y - start.y) > 3 else { return }
    moved = true
    drag?(p, false)
  }
  override func mouseUp(with event: NSEvent) {
    guard start != nil else { return }
    start = nil
    if moved { drag?(NSEvent.mouseLocation, true) } else { toggle?() }
  }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    guard let ctx = NSGraphicsContext.current?.cgContext else { return }
    // Keep the pointer visible beside the waveform. The compact layout folds voice back into the mark.
    var pose = look
    if hasWave { pose.level = 0 }
    PersiArt.mark(ctx, in: markRect, chevron: chevron, look: pose, appearance: effectiveAppearance)
  }
}

private final class CompanionStatus: NSTextField {
  var toggle: (() -> Void)?
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseDown(with event: NSEvent) { toggle?() }
  override func accessibilityPerformPress() -> Bool { toggle?(); return true }
}

/// The pill's words: a click opens the input, a drag up or down changes the text size a step at a
/// time, using the same Text size setting as the menu.
private final class CompanionTextDrag: NSView {
  var toggle: (() -> Void)?
  var resize: ((Bool) -> Void)?
  static let step: CGFloat = 22
  private var start: CGPoint?
  private var used: CGFloat = 0
  private var moved = false
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func resetCursorRects() { addCursorRect(bounds, cursor: .resizeUpDown) }
  override func mouseDown(with event: NSEvent) { start = NSEvent.mouseLocation; used = 0; moved = false }
  override func mouseDragged(with event: NSEvent) {
    guard let start else { return }
    let rise = NSEvent.mouseLocation.y - start.y
    if abs(rise) > 3 { moved = true }
    // Screen y runs up: dragging up makes the text bigger.
    while rise - used >= Self.step { used += Self.step; resize?(true) }
    while rise - used <= -Self.step { used -= Self.step; resize?(false) }
  }
  override func mouseUp(with event: NSEvent) {
    guard start != nil else { return }
    start = nil
    if !moved { toggle?() }
  }
}

/// Stop always wins and fires on mouse-down, even on an inactive panel.
private final class CompanionStop: NSButton {
  var stop: (() -> Void)?
  var size: CGFloat = 13 { didSet { needsDisplay = true } }
  /// A gold ring while the voice check teaches where Stop is.
  var ring = false { didSet { needsDisplay = true } }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseDown(with event: NSEvent) { stop?() }
  override func accessibilityPerformPress() -> Bool {
    stop?()
    return true
  }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  static func width(_ size: CGFloat) -> CGFloat {
    let text = ("Stop" as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: size, weight: .semibold)])
    return ceil(text.width + size * 0.77 + size * 0.54 + size * 0.85 + size * 1.0)
  }

  override func draw(_ dirtyRect: NSRect) {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      let capsule = NSBezierPath(roundedRect: bounds, xRadius: bounds.height / 2, yRadius: bounds.height / 2)
      PersiPalette.hudInk.withAlphaComponent(isHighlighted ? 0.16 : 0.1).setFill()
      capsule.fill()
      if ring {
        let edge = NSBezierPath(roundedRect: bounds.insetBy(dx: 1.5, dy: 1.5), xRadius: bounds.height / 2 - 1.5,
                                yRadius: bounds.height / 2 - 1.5)
        edge.lineWidth = 3
        PersiPalette.ringGold.setStroke()
        edge.stroke()
      }
      let font = NSFont.systemFont(ofSize: size, weight: .semibold)
      let square = size * 0.77
      let left = size * 0.85
      let box = CGRect(x: left, y: bounds.midY - square / 2, width: square, height: square)
      PersiPalette.hudInk.setFill()
      NSBezierPath(roundedRect: box, xRadius: square * 0.2, yRadius: square * 0.2).fill()
      let text = NSAttributedString(string: "Stop", attributes: [.font: font, .foregroundColor: PersiPalette.hudInk])
      let measured = text.size()
      text.draw(at: CGPoint(x: box.maxX + size * 0.54, y: bounds.midY - measured.height / 2))
    }
  }
}

/// A floating panel that never activates this helper; standard editing keys work in its fields.
private final class CompanionSurface: NSPanel {
  private let keyable: Bool
  override var canBecomeKey: Bool { keyable }
  override var canBecomeMain: Bool { false }

  init(size: CGSize, keyable: Bool, clickThrough: Bool = false) {
    self.keyable = keyable
    super.init(contentRect: CGRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel],
               backing: .buffered, defer: true)
    isFloatingPanel = true
    becomesKeyOnlyIfNeeded = true
    hidesOnDeactivate = false
    isReleasedWhenClosed = false
    isRestorable = false
    isMovable = false
    ignoresMouseEvents = clickThrough
    level = .statusBar
    isOpaque = false
    backgroundColor = .clear
    hasShadow = !clickThrough
    OverlaySharing.register(self)
    animationBehavior = .none
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .transient]
    title = AgentNames.name
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if event.modifierFlags.intersection(.deviceIndependentFlagsMask).subtracting(.capsLock) == .command,
       let text = firstResponder as? NSText {
      switch event.charactersIgnoringModifiers?.lowercased() {
      case "v": text.paste(nil)
      case "x": text.cut(nil)
      case "a": text.selectAll(nil)
      case "c": text.copy(nil)
      default: return super.performKeyEquivalent(with: event)
      }
      return true
    }
    return super.performKeyEquivalent(with: event)
  }
}

/// The padding for the halo and the transparent corners are outside the controls.
/// The separate approval and handoff panels keep their own hit testing.
final class CompanionPillRoot: NSView {
  override func hitTest(_ point: NSPoint) -> NSView? {
    let local = convert(point, from: superview)
    let pill = bounds.insetBy(dx: CompanionLayout.halo, dy: CompanionLayout.halo)
    let radius = pill.height / 2
    guard NSBezierPath(roundedRect: pill, xRadius: radius, yRadius: radius).contains(local) else { return nil }
    return super.hitTest(point)
  }
}

/// A high-contrast writing surface, including over moving or brightly coloured windows. The pill
/// is a capsule; the reply is a dark card. `warn` rings the pill in gold while it needs a click.
private final class CompanionCard: NSView {
  var reply = false
  /// The reply's corners: half its height for one line of text, 18 pt for more.
  var radius: CGFloat = 18 { didSet { if radius != oldValue { needsDisplay = true } } }
  var capsule = false
  var warn = false { didSet { if warn != oldValue { needsDisplay = true } } }
  var appearanceChanged: (() -> Void)?
  override var isFlipped: Bool { true }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
    appearanceChanged?()
  }

  override func draw(_ dirtyRect: NSRect) {
    guard capsule else {
      let path = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: radius, yRadius: radius)
      (reply ? NSColor(white: 0.035, alpha: 0.97) : NSColor.textBackgroundColor).setFill()
      path.fill()
      NSColor.separatorColor.setStroke()
      path.stroke()
      return
    }
    effectiveAppearance.performAsCurrentDrawingAppearance {
      // Keep the margin clear even during a warning. The glow and border are clipped
      // to the interactive shape so they cannot enlarge the panel's opaque area.
      let margin = CompanionLayout.halo
      let shape = bounds.insetBy(dx: margin, dy: margin)
      let radius = shape.height / 2
      let path = NSBezierPath(roundedRect: shape, xRadius: radius, yRadius: radius)
      NSGraphicsContext.saveGraphicsState()
      defer { NSGraphicsContext.restoreGraphicsState() }
      path.addClip()
      PersiPalette.hud.setFill()
      path.fill()
      if warn {
        PersiPalette.halo.setStroke()
        path.lineWidth = 2 * margin
        path.stroke()
        PersiPalette.ringGold.setStroke()
        path.lineWidth = 3
      } else {
        PersiPalette.hudLine.setStroke()
        path.lineWidth = 2
      }
      path.stroke()
    }
  }
}

/// The two Esc keys of the hint, the first one already pressed.
private final class CompanionKeys: NSView {
  var lit = 1 { didSet { needsDisplay = true } }
  var size: CGFloat = 13 { didSet { needsDisplay = true } }
  var trailing = "" { didSet { needsDisplay = true } }
  override var isFlipped: Bool { true }

  static func width(_ size: CGFloat, trailing: String) -> CGFloat {
    let font = NSFont.systemFont(ofSize: size, weight: .semibold)
    let cap = ceil(("esc" as NSString).size(withAttributes: [.font: font]).width + size * 0.8)
    let tail = ("  " + trailing as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: size)]).width
    return ceil(cap * 2 + size * 0.4 + tail)
  }

  override func draw(_ dirtyRect: NSRect) {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      let font = NSFont.systemFont(ofSize: size, weight: .semibold)
      let label = ("esc" as NSString).size(withAttributes: [.font: font])
      let cap = CGSize(width: ceil(label.width + size * 0.8), height: min(bounds.height, ceil(label.height + 2)))
      var x: CGFloat = 0
      for index in 0..<2 {
        let on = index < lit
        let rect = CGRect(x: x, y: (bounds.height - cap.height) / 2, width: cap.width, height: cap.height)
        let shape = NSBezierPath(roundedRect: rect, xRadius: 4, yRadius: 4)
        (on ? PersiPalette.hudInk : PersiPalette.hudInk.withAlphaComponent(0.1)).setFill()
        shape.fill()
        if !on {
          PersiPalette.hudInk.withAlphaComponent(0.22).setFill()
          CGRect(x: rect.minX + 3, y: rect.maxY - 1.5, width: rect.width - 6, height: 1.5).fill()
        }
        let text = NSAttributedString(string: "esc", attributes: [
          .font: font, .foregroundColor: on ? PersiPalette.hud.withAlphaComponent(1) : PersiPalette.hudSub,
        ])
        text.draw(at: CGPoint(x: rect.midX - label.width / 2, y: rect.midY - label.height / 2))
        x = rect.maxX + size * 0.4
      }
      let tail = NSAttributedString(string: " " + trailing, attributes: [
        .font: NSFont.systemFont(ofSize: size), .foregroundColor: PersiPalette.hudSub,
      ])
      tail.draw(at: CGPoint(x: x, y: (bounds.height - tail.size().height) / 2))
    }
  }
}

/// The grant names the screen planner first. A later state update can rename only that entry.
struct CompanionRecipients {
  var names: [String] = []
  var speechKeyAvailable = false
  /// Set only while one app is shared. The pill then names that app instead of the screen.
  var sharedApp: String?

  mutating func setPlanner(_ name: String) {
    if names.isEmpty { names = [name] } else { names[0] = name }
  }

  func label(practicing: Bool) -> (text: String, detail: String) {
    if practicing { return ("Voice check", "Local voice practice") }
    guard let planner = names.first else {
      if let app = sharedApp { return ("\(app) only", "Only \(app) is visible to Persi Jarvis on this Mac") }
      return ("Local only", "Nothing leaves this Mac")
    }
    let audio = speechKeyAvailable ? " · Audio → OpenAI" : ""
    // The grant deduplicates recipients. OpenAI may be approved for speech, checks or both.
    let others = names.dropFirst().filter { $0 != planner && !(speechKeyAvailable && $0 == "OpenAI") }
    let approved = others.isEmpty ? "" : " · Approved: " + others.joined(separator: ", ")
    let shared = sharedApp.map { "Only \($0) and requests go to \(planner)." } ?? "Screen and requests go to \(planner)."
    let detail = shared +
      (speechKeyAvailable ? " OpenAI receives speech audio." : "") +
      (names.count > 1 ? " Approved recipients: " + names.joined(separator: ", ") : "")
    return ("\(sharedApp ?? "Screen") → \(planner)" + audio + approved, detail)
  }
}

/// A silent microphone warning means there are no input buffers. Pointer takeover
/// pauses actions only, so it must not hide a microphone that is still listening.
enum CompanionSpeech {
  static func strength(listening: Bool, silent: Bool, level: CGFloat, speaking: Bool,
                       stopped: Bool, reduced: Bool) -> CGFloat? {
    guard !stopped, !reduced else { return nil }
    if speaking { return 1 }
    guard listening, !silent else { return nil }
    return 0.5 + 0.5 * min(1, max(0, level))
  }
}

/// The homepage speech wave. The mic button and its ring still show input level and mute.
private final class SpeechWave: NSView {
  private static let rest: [CGFloat] = [0.45, 0.78, 1, 0.62, 0.40]
  private var time: Double?
  private var strength: CGFloat = 1
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  func show(at seconds: Double?, strength: CGFloat = 1) {
    guard seconds != time || self.strength != strength else { return }
    time = seconds
    self.strength = strength
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    let radius = bounds.height / 2
    PersiPalette.speechCapsule.setFill()
    NSBezierPath(roundedRect: bounds, xRadius: radius, yRadius: radius).fill()
    let unit = bounds.width / 42
    for (index, rest) in Self.rest.enumerated() {
      let fraction = time.map { seconds in
        let cycle = (seconds + Double(index) * 0.15) / 0.9
        return 0.35 + strength * 0.65 * CGFloat((1 - cos(cycle * 2 * .pi)) / 2)
      } ?? rest
      let height = bounds.height * 0.68 * fraction
      let bar = CGRect(x: bounds.midX + (CGFloat(index - 2) * 5.5 - 1.5) * unit,
                       y: bounds.midY - height / 2, width: 3 * unit, height: height)
      (index == 2 ? PersiPalette.gold : PersiPalette.speechIris).setFill()
      NSBezierPath(roundedRect: bar, xRadius: bar.width / 2, yRadius: bar.width / 2).fill()
    }
  }
}

/// The round or capsule backing of a pill control, with the microphone's level bar.
private final class CompanionDisc: NSView {
  var fill = NSColor.clear { didSet { needsDisplay = true } }
  var microphone = false
  var live = false
  var hearing = false
  var pinned = false
  /// The mic is off after a turn or a warning: the control that speaks again stands out.
  var inviting = false { didSet { if inviting != oldValue { needsDisplay = true } } }
  var reduced = false
  var level: CGFloat = 0
  private var energy: CGFloat = 0
  private var elapsed = 0.0

  func advance(_ dt: Double) {
    guard live && !reduced else { return }
    elapsed += dt
    energy += (level - energy) * CGFloat(1 - exp(-dt / (level > energy ? 0.055 : 0.11)))
    needsDisplay = true
  }

  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      guard microphone else {
        fill.setFill()
        NSBezierPath(roundedRect: bounds, xRadius: bounds.height / 2, yRadius: bounds.height / 2).fill()
        return
      }
      let disc = bounds.insetBy(dx: 5, dy: 5)
      guard live else {
        if inviting {
          // A still ring, so Reduce Motion sees the same: a tint and a full iris edge.
          fill.withAlphaComponent(0.14).setFill()
          NSBezierPath(ovalIn: disc).fill()
          let ring = NSBezierPath(ovalIn: disc.insetBy(dx: -2, dy: -2))
          ring.lineWidth = 2
          fill.withAlphaComponent(0.9).setStroke()
          ring.stroke()
          return
        }
        let outline = NSBezierPath(ovalIn: disc.insetBy(dx: 0.75, dy: 0.75))
        outline.lineWidth = 1.5
        fill.withAlphaComponent(0.48).setStroke()
        outline.stroke()
        return
      }
      let breath = CGFloat((1 - cos(elapsed * .pi * 2 / 1.6)) / 2)
      let amount = reduced ? 0.75 : hearing ? energy : breath
      let radius = 1 + (hearing ? 3 : 2.5) * amount
      let ring = NSBezierPath(ovalIn: disc.insetBy(dx: -radius, dy: -radius))
      ring.lineWidth = hearing ? 2 : 1.5
      fill.withAlphaComponent(reduced ? 0.75 : hearing ? 0.4 + 0.4 * amount : 0.6 - 0.35 * amount).setStroke()
      ring.stroke()
      fill.setFill()
      NSBezierPath(ovalIn: disc).fill()
      PersiPalette.onIris.setFill()
      if pinned {
        let dot = CGRect(x: disc.maxX - 9, y: disc.minY + 1, width: 6, height: 6)
        NSBezierPath(ovalIn: dot.insetBy(dx: -1.5, dy: -1.5)).fill()
        fill.setFill()
        NSBezierPath(ovalIn: dot).fill()
      }
    }
  }
}

/// Sizes of the pill, from the design: a 48 pt capsule at 100 percent that grows with the text.
enum CompanionLayout {
  /// Transparent padding around the capsule. The warning glow stays inside the edge.
  static let halo: CGFloat = 5
  static let minimumText: CGFloat = 13
  /// The narrowest reply: room for a word between its two 16 pt insets.
  static let replyMinimum: CGFloat = 72
}

/// Glass in the Live Control HUD style.
private final class CompanionGlass: NSVisualEffectView {
  init(size: CGSize, radius: CGFloat) {
    super.init(frame: CGRect(origin: .zero, size: size))
    material = .popover
    state = .active
    blendingMode = .behindWindow
    wantsLayer = true
    layer?.cornerRadius = radius
    layer?.masksToBounds = true
    layer?.borderWidth = 1
    tint()
  }

  required init?(coder: NSCoder) { fatalError("No storyboard") }
  override var isFlipped: Bool { true }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    tint()
  }

  private func tint() {
    let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    let solid = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
    layer?.borderColor = NSColor.white.withAlphaComponent(dark ? 0.22 : 0.8).cgColor
    layer?.backgroundColor = NSColor(white: dark ? 0.14 : 0.98, alpha: solid ? 1 : 0.82).cgColor
  }
}

// MARK: GPT-Live reply audio (1953)

/// Which GPT-Live reply chunks play and when the reply counts as over. Chunks come in `seq` order
/// (a lower or repeated one is late and dropped). Playing starts with the first scheduled chunk
/// and ends only after the queue stayed empty for `hold`, since OpenAI sends no audio-done event
/// and chunks arrive about 100 ms apart. Pure; VoicePlayer and LiveVoiceTests drive it.
struct VoicePlayQueue {
  enum Change: Equatable { case on, off }
  static let hold = Double(AgentWire.voicePlayHoldMs) / 1000

  let hold: Double
  private(set) var lastSeq = 0
  private(set) var queued = 0
  private(set) var playing = false
  private var emptySince: Double?

  init(hold: Double = Self.hold) { self.hold = hold }

  /// A chunk to schedule: true unless it is late.
  mutating func accept(_ seq: Int) -> Bool {
    guard seq > lastSeq else { return false }
    lastSeq = seq
    return true
  }

  mutating func scheduled() -> Change? {
    queued += 1
    emptySince = nil
    guard !playing else { return nil }
    playing = true
    return .on
  }

  mutating func finished(at t: Double) {
    guard queued > 0 else { return }
    queued -= 1
    if queued == 0 { emptySince = t }
  }

  /// When `tick` can next end playing, nil when nothing is owed.
  var wake: Double? {
    guard playing, queued == 0, let emptySince else { return nil }
    return emptySince + hold
  }

  mutating func tick(at t: Double) -> Change? {
    guard let wake, t >= wake - 0.000_5 else { return nil }
    playing = false
    emptySince = nil
    return .off
  }

  /// Stop, a talk press or a fallback: everything queued is dropped now. Later `seq`s still play.
  mutating func stop() -> Change? {
    queued = 0
    emptySince = nil
    guard playing else { return nil }
    playing = false
    return .off
  }
}

/// Where reply samples sound. The helper uses `EngineVoiceOutput`; checks use a silent fake.
/// Main thread; `done` may come on any thread and is hopped back by the player.
protocol VoiceOutput: AnyObject {
  /// 24 kHz mono PCM16 samples, played after what is already scheduled.
  func schedule(_ samples: [Int16], done: @escaping () -> Void)
  /// Silence now; every scheduled `done` that still comes is ignored by the player.
  func stop()
}

/// The Mac's default output through AVAudioEngine, opened at the first chunk and closed when the
/// reply ends, so no output device stays open between replies. It never touches the microphone.
final class EngineVoiceOutput: VoiceOutput {
  private var engine: AVAudioEngine?
  private var node: AVAudioPlayerNode?
  private let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(AgentWire.voiceSampleRate),
                                     channels: 1, interleaved: false)!

  func schedule(_ samples: [Int16], done: @escaping () -> Void) {
    guard !samples.isEmpty, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
          let channel = buffer.floatChannelData?[0] else { done(); return }
    buffer.frameLength = AVAudioFrameCount(samples.count)
    for (index, sample) in samples.enumerated() { channel[index] = Float(sample) / 32_768 }
    guard let node = open() else { done(); return }
    node.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { _ in done() }
    if !node.isPlaying { node.play() }
  }

  func stop() {
    node?.stop()
    engine?.stop()
    if let node { engine?.detach(node) }
    node = nil
    engine = nil
  }

  private func open() -> AVAudioPlayerNode? {
    if let node, engine?.isRunning == true { return node }
    stop()
    let engine = AVAudioEngine()
    let node = AVAudioPlayerNode()
    engine.attach(node)
    engine.connect(node, to: engine.mainMixerNode, format: format)
    do { try engine.start() } catch { return nil }
    self.engine = engine
    self.node = node
    return node
  }
}

/// Plays GPT-Live reply chunks in order and says when the reply starts and ends, so listening is
/// off for its whole length (half duplex). Main thread.
final class VoicePlayer {
  /// True at the first chunk, false once the queue stayed empty for the hold, or on `stop`.
  var onPlaying: ((Bool) -> Void)?
  private let output: VoiceOutput
  private var queue: VoicePlayQueue
  /// Moves on every stop, so a late `done` of a dropped chunk changes nothing.
  private var generation = 0
  private var wakeWork: DispatchWorkItem?
  private var now: Double { ProcessInfo.processInfo.systemUptime }

  init(output: VoiceOutput, hold: Double = VoicePlayQueue.hold) {
    self.output = output
    queue = VoicePlayQueue(hold: hold)
  }

  var playing: Bool { queue.playing }

  /// One chunk: base64 already checked by the wire, so `pcm` is whole samples.
  func play(seq: Int, pcm: Data) {
    guard queue.accept(seq) else { return }
    let samples = pcm.withUnsafeBytes { raw in
      raw.bindMemory(to: Int16.self).map { Int16(littleEndian: $0) }
    }
    guard !samples.isEmpty else { return }
    let change = queue.scheduled()
    wakeWork?.cancel()
    wakeWork = nil
    let token = generation
    output.schedule(samples) { [weak self] in
      DispatchQueue.main.async {
        guard let self, self.generation == token else { return }
        self.queue.finished(at: self.now)
        self.arm()
      }
    }
    if change == .on { onPlaying?(true) }
  }

  func stop() {
    generation += 1
    wakeWork?.cancel()
    wakeWork = nil
    output.stop()
    if queue.stop() == .off { onPlaying?(false) }
  }

  private func arm() {
    wakeWork?.cancel()
    wakeWork = nil
    guard let at = queue.wake else { return }
    let token = generation
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.generation == token else { return }
      self.wakeWork = nil
      if self.queue.tick(at: self.now) == .off {
        self.output.stop()
        self.onPlaying?(false)
      } else { self.arm() }
    }
    wakeWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + max(0, at - now), execute: work)
  }
}

/// Used on the main thread only; delegate callbacks hop back to main with their line's token.
private final class Voice: NSObject, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate, @unchecked Sendable {
  private let synthesizer = AVSpeechSynthesizer()
  private var tokens: [ObjectIdentifier: Int] = [:]
  var finished: ((Int, Bool) -> Void)?

  override init() {
    super.init()
    synthesizer.delegate = self
  }

  private var playing: (player: AVAudioPlayer, token: Int)?
  var speaking: Bool { synthesizer.isSpeaking || playing != nil }

  func play(_ data: Data, token: Int) {
    guard let player = try? AVAudioPlayer(data: data, fileTypeHint: AVFileType.mp3.rawValue),
          player.duration > 0, player.duration <= 12 else { finished?(token, false); return }
    player.delegate = self
    playing = (player, token)
    if !player.play() { playing = nil; finished?(token, false) }
  }

  private func settle(_ player: AVAudioPlayer, _ success: Bool) {
    let id = ObjectIdentifier(player)
    DispatchQueue.main.async { [weak self] in
      guard let self, let clip = self.playing, ObjectIdentifier(clip.player) == id else { return }
      self.playing = nil
      self.finished?(clip.token, success)
    }
  }

  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    settle(player, flag)
  }

  func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    settle(player, false)
  }

  func speak(_ text: String, token: Int) {
    let utterance = AVSpeechUtterance(string: text)
    utterance.rate = AVSpeechUtteranceDefaultSpeechRate
    tokens[ObjectIdentifier(utterance)] = token
    synthesizer.speak(utterance)
  }

  func stop() {
    if let clip = playing {
      playing = nil
      clip.player.stop()
      finished?(clip.token, false)
    }
    synthesizer.stopSpeaking(at: .immediate)
  }

  private func done(_ utterance: AVSpeechUtterance, _ spoken: Bool) {
    let key = ObjectIdentifier(utterance)
    DispatchQueue.main.async { [weak self] in
      guard let self, let token = self.tokens.removeValue(forKey: key) else { return }
      self.finished?(token, spoken)
    }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    done(utterance, true)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    done(utterance, false)
  }
}

/// The top-centre panel, the companion mark, the reply bubble, and the confirmation and hand-off
/// pills. Only a physical click on an armed LocalButton approves or sends; Return never does.
@MainActor
final class LiveCompanion: NSObject, NSTextFieldDelegate, NSWindowDelegate {
  var onStop: (() -> Void)?
  var onPanelFrame: ((CGRect, CGRect) -> Void)?
  var onPanelKey: ((Bool) -> Void)?
  var onMute: ((Bool) -> Void)?
  var onFinishDictation: ((Int) -> Void)?
  var onEnableVoice: (() -> Void)?
  var onTyped: ((String, Bool) -> Void)?
  var onTyping: (() -> Void)?
  var onMode: ((AgentMode) -> Void)?
  var onSpeaking: ((Bool) -> Void)?
  /// The separate text window, owned by the agent controller: its state and its menu toggle.
  var textWindowShown: (() -> Bool)?
  var onTextWindow: ((Bool) -> Void)?

  private static let width: CGFloat = 532
  private static let height: CGFloat = 64
  private let glass = CompanionCard(frame: CGRect(x: 0, y: 0, width: width, height: height))
  private lazy var panel = CompanionSurface(size: CGSize(width: Self.width, height: Self.height), keyable: true)
  private let badge = CompanionBadge()
  private let status = CompanionStatus(labelWithString: "")
  private let detail = NSTextField(labelWithString: "")
  /// The next voice step under a reply or question: its own line, so the reply cannot push it out.
  private let nextLine = NSTextField(labelWithString: "")
  private let keys = CompanionKeys()
  private let textDrag = CompanionTextDrag()
  private let root = CompanionPillRoot()
  private var mode: AgentMode = .guide
  private var possible: [AgentMode] = []
  private var expanded = false
  private var target: CGRect?
  private var display: NSScreen?
  private var displayTimer: Timer?
  private var candidate: UInt32?
  private var lastVisibleFrame: CGRect?
  private var heldWidth: CGFloat?
  // Keep presentation preferences local. No grants, content or mode are stored here.
  private static let defaults = UserDefaults(suiteName: (Bundle.main.bundleIdentifier ?? "dev.persi") + ".hands.overlay") ?? .standard
  private var placement = CompanionPlacement(defaults.dictionary(forKey: "appearance") as? [String: Double] ?? [:])
  var calloutScale: CGFloat { placement.scale * placement.font }
  /// What a caption must not cover: the pill, the reply and where the pointer rests.
  var occupied: [CGRect] {
    [panel.frame] + (bubble.isVisible ? [bubble.frame] : []) + (mark.isVisible ? parked.map { [$0] } ?? [] : [])
  }
  private let mute = AgentPanelButton()
  private let finish = AgentPanelButton()
  private let micDisc = CompanionDisc()
  private let speechWave = SpeechWave()
  private var waveTime = 0.0
  private var destinations = CompanionRecipients()
  private var waveStrength: CGFloat? {
    CompanionSpeech.strength(listening: speechAvailable && listening && !muted,
                             silent: micSilent, level: micDisc.level, speaking: voice.speaking,
                             stopped: stopped, reduced: reduceMotion)
  }
  private var waveActive: Bool { waveStrength != nil }
  private let finishDisc = CompanionDisc()
  private var practicing = false
  private var dictation: Int?
  private var finishing: Int?
  private let stop = CompanionStop()
  // Speech is only a visual hint. It never enters the field editor or a typed submission.
  private var transcript = ""
  private let field = NSTextField()
  private let recipient = NSTextField(labelWithString: "")
  private var actions: [AgentClosure] = []
  private(set) var line = CompanionLine(title: "Ready", detail: "")

  // The pointer: the chevron out of the mark. Click-through, never captured.
  private let character = CharacterView(frame: CGRect(x: 0, y: 0, width: 160, height: 140))
  private lazy var mark: CompanionSurface = {
    let surface = CompanionSurface(size: character.bounds.size, keyable: false, clickThrough: true)
    surface.contentView = character
    surface.setAccessibilityElement(false)
    return surface
  }()
  /// The pointer's centre on screen, and the footprint where it rests beside its target.
  private var spot: CGPoint?
  private var parked: CGRect?
  private var pointing: String?
  private var flight: (timer: Timer, done: (Bool) -> Void)?
  private var homing: Timer?
  private var motion = MarkMotion()
  private var voiceGate = VoiceGate()
  private var ticker: AnyObject?
  private var lastTick: CFTimeInterval?
  private var hinting: DispatchWorkItem?
  private var flash: (text: String, work: DispatchWorkItem)?
  private var stopped = false
  private var exit: DispatchWorkItem?
  private var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

  private let bubbleText = NSTextField(wrappingLabelWithString: "")
  private lazy var bubble: CompanionSurface = {
    let surface = CompanionSurface(size: CGSize(width: Self.width, height: 60), keyable: false, clickThrough: true)
    let view = CompanionCard(frame: CGRect(x: 0, y: 0, width: Self.width, height: 60))
    bubbleText.textColor = .white
    view.reply = true
    bubbleText.font = .systemFont(ofSize: 16)
    bubbleText.maximumNumberOfLines = 0
    bubbleText.cell?.truncatesLastVisibleLine = true
    bubbleText.lineBreakMode = .byWordWrapping
    bubbleText.frame = CGRect(x: 16, y: 10, width: Self.width - 32, height: 40)
    view.addSubview(bubbleText)
    surface.contentView = view
    return surface
  }()
  private var bubbleHide: DispatchWorkItem?
  /// Set by "Show the bar" for the rest of the session: replies stay until the next request.
  private var holdReplies = false
  private var tutorialCard: CGRect?
  private var answerScale: CGFloat = 1
  private(set) var requestReply: String?
  private var pinnedForTutorial: Bool {
    tutorialCard != nil && (expanded || bubble.isVisible || state == .thinking || state == .working)
  }
  /// When the reply showed, on the uptime clock, and how long it was.
  private var replyShown: (at: TimeInterval, characters: Int)?
  private var replyReferable: Bool {
    guard let shown = replyShown else { return false }
    return CompanionReply.referable(visible: bubble.isVisible,
                                    shownAgo: ProcessInfo.processInfo.systemUptime - shown.at,
                                    characters: shown.characters)
  }
  /// The gold ring after "Show the bar", so the person sees where to type.
  private var ringing: DispatchWorkItem?
  private var replySide: TextLayout.Side?
  private var replyContext = ReplyContext()
  private var replyNotice: DispatchWorkItem?
  private let voice = Voice()
  private var turns = VoiceTurns()
  private var saying: [Int: (Bool) -> Void] = [:]

  private var confirmSurface: CompanionSurface?
  private var confirmDone: ((String) -> Void)?
  private var confirmTimer: Timer?
  private var handoffSurface: CompanionSurface?
  private var handoffDone: ((String, String) -> Void)?

  private var state = CompanionState.idle
  /// A task runs: Persi thinks, acts or waits on the owner's answer.
  var busy: Bool { [.thinking, .working, .waiting].contains(state) }
  private var micStatus = MicStatus.off
  private var continuous = false
  private var listening = false
  private var muted = false
  private var paused = false
  private var speechAvailable = false
  private var voiceNotice: String?
  /// A voice turn can start now (grants and recognizer). Set by the agent from its permission check.
  var voiceReady = false {
    didSet { if voiceReady != oldValue { render() } }
  }
  /// The talk shortcut this session holds, as the pill writes it, or nil when none is registered.
  var talk: String? {
    didSet { if talk != oldValue { render() } }
  }
  private var micSilent = false
  private var override: String?

  var confirming: Bool { confirmDone != nil }
  var handingOff: Bool { handoffDone != nil }

  private func closure(_ run: @escaping () -> Void) -> AgentClosure {
    let action = AgentClosure(run)
    actions.append(action)
    return action
  }

  private func place(_ view: NSView, in parent: NSView, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat,
                     _ height: CGFloat) {
    view.frame = CGRect(x: x, y: y, width: width, height: height)
    parent.addSubview(view)
  }

  override init() {
    super.init()
    panel.delegate = self
    panel.contentView = root
    glass.capsule = true
    glass.appearanceChanged = { [weak self] in self?.updateInput() }
    root.addSubview(glass)
    root.addSubview(badge)
    badge.setAccessibilityElement(true)
    badge.setAccessibilityRole(.button)
    badge.setAccessibilityLabel("Ask \(AgentNames.name) or show overlay settings")
    badge.toggle = { [weak self] in self?.toggleInput() }
    badge.options = { [weak self] in self?.menu() ?? NSMenu() }
    badge.drag = { [weak self] p, done in self?.drag(to: p, finished: done) }
    status.toggle = badge.toggle
    status.setAccessibilityRole(.button)
    mute.isBordered = false
    mute.imagePosition = .imageOnly
    glass.addSubview(speechWave)
    glass.addSubview(micDisc)
    glass.addSubview(finishDisc)
    let muteAction = closure { [weak self] in self?.toggleMicrophone() }
    mute.target = muteAction
    mute.action = #selector(AgentClosure.fire(_:))
    place(mute, in: glass, Self.width - 92, 14, 34, 34)
    finish.title = "Finish"
    finish.toolTip = "Finish dictating this request"
    finish.setAccessibilityLabel("Finish dictation")
    finish.isBordered = false
    finish.target = closure { [weak self] in
      guard let self, let number = self.dictation, self.finishing != number,
            !self.confirming, !self.handingOff, !self.finish.isHidden,
            self.field.stringValue.isEmpty else { return }
      self.finishing = number
      self.releaseInput()
      self.render()
      self.onFinishDictation?(number)
    }
    finish.action = #selector(AgentClosure.fire(_:))
    glass.addSubview(finish)
    stop.isBordered = false
    stop.title = ""
    stop.toolTip = "Stop Persi Jarvis. End the current action and session, or press Esc twice."
    stop.setAccessibilityLabel(AgentNames.stop)
    stop.setAccessibilityHelp(stop.toolTip)
    stop.stop = { [weak self] in self?.onStop?() }
    place(stop, in: glass, Self.width - 48, 14, 80, 34)
    field.setAccessibilityLabel("Ask \(AgentNames.name)")
    field.isBordered = false
    field.drawsBackground = false
    field.focusRingType = .none
    field.usesSingleLineMode = true
    field.lineBreakMode = .byTruncatingTail
    field.font = .systemFont(ofSize: 17)
    field.textColor = PersiPalette.hudInk
    field.isAutomaticTextCompletionEnabled = false
    field.delegate = self
    field.cell?.sendsActionOnEndEditing = false
    let typed = closure { [weak self] in self?.submitTyped() }
    field.target = typed
    field.action = #selector(AgentClosure.fire(_:))
    place(field, in: glass, 112, 11, Self.width - 214, 25)
    for label in [status, detail, recipient, nextLine] {
      label.font = .systemFont(ofSize: CompanionLayout.minimumText)
      label.textColor = PersiPalette.hudSub
      label.lineBreakMode = .byTruncatingTail
      label.cell?.truncatesLastVisibleLine = true
      place(label, in: glass, 112, 37, 150, 17)
    }
    status.textColor = PersiPalette.hudInk
    recipient.alignment = .right
    keys.isHidden = true
    keys.setAccessibilityElement(false)
    // The status label reads the whole line once; the lines under it would repeat it.
    detail.setAccessibilityElement(false)
    nextLine.setAccessibilityElement(false)
    nextLine.isHidden = true
    glass.addSubview(keys)
    textDrag.toggle = badge.toggle
    textDrag.resize = { [weak self] up in self?.dragTextSize(up) }
    textDrag.setAccessibilityElement(false)
    textDrag.toolTip = "Click to type or dictate. Drag up or down to change the text size."
    glass.addSubview(textDrag)
    updateRecipient([])
    render()
    voice.finished = { [weak self] token, spoken in self?.voiceFinished(token, spoken) }
  }

  // MARK: Panel

  func show(mode: AgentMode, possible: [AgentMode], recipients: [String], practice: Bool = false) {
    practicing = practice
    if practice {
      stop.toolTip = "End voice check"
      stop.setAccessibilityLabel(stop.toolTip)
      badge.setAccessibilityLabel("Voice check")
      badge.options = { NSMenu() }
    }
    speechAvailable = false
    update(mode: mode, possible: possible, recipients: recipients)
    let saved = Self.defaults.integer(forKey: "display")
    let pinned = NSScreen.screens.first { AgentDisplays.map(screen: $0).map { Int($0.displayID) == saved } == true }
    display = placement.destination(current: pinned, pointer: AgentDisplays.pointerScreen(),
                                    fallback: NSScreen.main, busy: false)
    expanded = practice
    field.isEditable = !practice
    exit?.cancel()
    exit = nil
    stopped = false
    panel.ignoresMouseEvents = false
    panel.alphaValue = 1
    render()
    panel.orderFrontRegardless()
    animateMark()
    // Read the same point as capture, without installing another global input monitor.
    // Default run-loop mode also leaves an open menu or a drag alone.
    displayTimer?.invalidate()
    displayTimer = Timer.scheduledTimer(withTimeInterval: 0.125, repeats: true) { [weak self] timer in
      MainActor.assumeIsolated {
        guard let self else { timer.invalidate(); return }
        self.followDisplay()
      }
    }
    displayTimer?.tolerance = 0.02
  }

  private func followDisplay(pointer: NSScreen? = AgentDisplays.pointerScreen()) {
    let id = display.flatMap(AgentDisplays.id)
    let current = connectedDisplay
    let busy = pinnedForTutorial || confirming || handingOff || NSEvent.pressedMouseButtons != 0 || flight != nil
      || (expanded && panel.isKeyWindow && !field.stringValue.isEmpty)
    guard let next = placement.destination(current: current, pointer: pointer,
                                            fallback: NSScreen.main, busy: busy),
          let nextID = AgentDisplays.id(next) else { candidate = nil; return }
    if nextID == id {
      candidate = nil
      display = next
      if !busy && lastVisibleFrame != next.visibleFrame { layoutStatus() }
      return
    }
    // Ignore a brief pass over a display seam. Do not delay unplug recovery.
    if current != nil && candidate != nextID { candidate = nextID; return }
    candidate = nil
    display = next
    layoutStatus()
    // A visible flight and any ink stay at their real, observed target. A resting pointer
    // leaves from the mark in the pill, wherever the pill now is.
  }

  func update(mode: AgentMode, possible: [AgentMode], recipients: [String]) {
    self.mode = mode
    self.possible = possible
    updateRecipient(recipients)
    render()
  }

  var sharedAppName: String? {
    get { destinations.sharedApp }
    set {
      guard destinations.sharedApp != newValue else { return }
      destinations.sharedApp = newValue
      refreshRecipient()
    }
  }

  func setSpeechKeyAvailable(_ available: Bool) {
    guard destinations.speechKeyAvailable != available else { return }
    destinations.speechKeyAvailable = available
    refreshRecipient()
    if panel.isVisible { layoutStatus() }
  }

  private func updateRecipient(_ recipients: [String]) {
    destinations.names = recipients
    refreshRecipient()
  }

  private func refreshRecipient() {
    let label = destinations.label(practicing: practicing)
    recipient.stringValue = label.text
    recipient.toolTip = label.detail
    recipient.setAccessibilityLabel(label.detail)
  }

  func windowDidBecomeKey(_ notification: Notification) { onPanelKey?(true) }
  func windowDidResignKey(_ notification: Notification) { onPanelKey?(false) }

  func hide() {
    holdReplies = false
    tutorialCard = nil
    requestReply = nil
    answerScale = 1
    ringing?.cancel()
    ringing = nil
    replyContext = ReplyContext()
    replyNotice?.cancel()
    replyNotice = nil
    displayTimer?.invalidate()
    displayTimer = nil
    candidate = nil
    dictation = nil
    finishing = nil
    onPanelKey?(false)
    cancelAll()
    field.abortEditing()
    field.stringValue = ""
    transcript = ""
    field.placeholderAttributedString = nil
    bubbleText.stringValue = ""
    target = nil
    bubble.orderOut(nil)
    hinting?.cancel()
    hinting = nil
    flash?.work.cancel()
    flash = nil
    motion.hear(0)
    pointing = nil
    guard panel.isVisible else {
      endPointer()
      panel.orderOut(nil)
      return
    }
    // Everything has already stopped. The pill says so, takes no more clicks, folds the
    // chevron back into its mark and leaves.
    stopped = true
    panel.ignoresMouseEvents = true
    if panel.isKeyWindow { panel.resignKey() }
    render()
    foldHome()
    let leave = DispatchWorkItem { [weak self] in
      guard let self, self.stopped else { return }
      NSAnimationContext.runAnimationGroup({ context in
        context.duration = self.reduceMotion ? 0.15 : 0.28
        self.panel.animator().alphaValue = 0
      }, completionHandler: { [weak self] in
        MainActor.assumeIsolated {
          guard let self, self.stopped else { return }
          self.endPointer()
          self.panel.orderOut(nil)
          self.panel.alphaValue = 1
        }
      })
    }
    exit = leave
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.6, execute: leave)
  }

  /// A first keystroke can reach the panel before the desktop's queued listen request.
  var hasDraft: Bool { !field.stringValue.isEmpty }

  /// Expose typing without making the panel key or stealing focus from the current app.
  func openInput() {
    guard !practicing, !confirming, !handingOff else { return }
    expanded = true
    render()
  }

  func showMic(_ turn: ListenTurn) {
    let changed = micStatus != turn.status
    micStatus = turn.status
    continuous = turn.mode == .continuous
    if micStatus.warning && !confirming && !handingOff { expanded = true }
    if micStatus.warning { endNotice(on: .warning) }
    render()
    if changed && panel.isVisible && (micStatus.warning || [.listening, .continuous, .off, .quiet].contains(micStatus)) {
      NSAccessibility.post(element: panel, notification: .announcementRequested, userInfo: [
        .announcement: CompanionLine.micAnnouncement(micStatus, talk: talk, voiceReady: voiceReady),
        .priority: NSAccessibilityPriorityLevel.medium.rawValue,
      ])
    }
  }

  /// A click on the mark, the status or the menu's typing item (`CompanionInputClick`).
  private func toggleInput() {
    guard !practicing, !confirming, !handingOff else { return }
    switch CompanionInputClick.decide(expanded: expanded, key: panel.isKeyWindow, empty: field.stringValue.isEmpty) {
    case .close: closeInput()
    case .open, .focus: focusInput()
    }
  }

  private func closeInput() {
    expanded = false
    panel.makeFirstResponder(nil)
    panel.resignKey()
    render()
  }

  /// The panel is non-activating: it takes the keyboard without activating this helper, so the
  /// front app stays the app in front and keeps its own focused field for the step.
  private func focusInput() {
    expanded = true
    render()
    panel.makeKeyAndOrderFront(nil)
    panel.makeFirstResponder(field)
  }

  /// Explicit "Show the bar". The pill comes to the card's display (otherwise the pointer),
  /// for this session only (nothing is saved),
  /// takes the keyboard and rings gold for four seconds with a line saying what to do. The microphone is left as it is.
  func showInput(hold: Bool, card: CGRect? = nil) -> Bool {
    guard panel.isVisible, !stopped, !practicing, !confirming, !handingOff else { return false }
    if hold { holdReplies = true }
    let screens = NSScreen.screens
    let location = card.flatMap { CompanionPlacement.tutorial($0, primaryHeight: AgentDisplays.primaryHeight,
                                                            screens: screens.map(\.frame)) }
    let keep = card == nil && tutorialCard != nil && screens.contains(where: { $0 == display })
    if !keep { tutorialCard = location?.1 }
    if let here = location.map({ screens[$0.0] }) ?? (keep ? display : AgentDisplays.pointerScreen()) {
      display = here
      candidate = nil
    }
    focusInput()
    ringing?.cancel()
    let quiet = DispatchWorkItem { [weak self] in
      self?.ringing = nil
      self?.render()
    }
    ringing = quiet
    showFlash("Type your request, then press Return.", seconds: 4)
    DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: quiet)
    return panel.isKeyWindow
  }

  private func menu() -> NSMenu {
    let menu = NSMenu()
    menu.autoenablesItems = false
    func add(_ to: NSMenu, _ title: String, _ value: String, checked: Bool = false) -> NSMenuItem {
      let item = to.addItem(withTitle: title, action: #selector(choose(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = value
      item.state = checked ? .on : .off
      return item
    }
    func group(_ title: String) -> NSMenu {
      let item = menu.addItem(withTitle: title, action: nil, keyEquivalent: "")
      let submenu = NSMenu(title: title)
      submenu.autoenablesItems = false
      item.submenu = submenu
      return submenu
    }
    _ = add(menu, CompanionInputClick.menuTitle(expanded: expanded, key: panel.isKeyWindow,
                                                empty: field.stringValue.isEmpty), "input")
    _ = add(menu, mute.accessibilityLabel() ?? "Microphone", "microphone")
    if let textWindowShown {
      _ = add(menu, "Show text window", "textWindow", checked: textWindowShown())
    }
    // No mode choice: Persi always acts, and a request to show or point at something points.
    menu.addItem(.separator())
    let position = group("Position")
    _ = add(position, "Follow pointer across displays", "follow", checked: placement.followPointer)
    position.addItem(.separator())
    for (name, id) in [("Top centre", "top"), ("Top left", "left"), ("Top right", "right"), ("Bottom centre", "bottom")] {
      _ = add(position, name, id)
    }
    let size = group("Overlay size")
    for value in ReplyAdjustment.sizes {
      _ = add(size, "\(value)%", "scale:\(value)", checked: Int((placement.scale * 100).rounded()) == value)
    }
    let font = group("Text size")
    for value in ReplyAdjustment.fonts {
      _ = add(font, "\(value)%", "font:\(value)", checked: Int((placement.font * 100).rounded()) == value)
    }
    _ = add(menu, "Reset appearance", "reset")
    return menu
  }

  private func toggleMicrophone() {
    if speechAvailable { onMute?(!muted) } else { onEnableVoice?() }
  }

  @objc private func choose(_ sender: NSMenuItem) {
    guard let pick = sender.representedObject as? String else { return }
    if let choice = AgentMode(rawValue: pick) {
      if possible.contains(choice), !confirming, !handingOff { onMode?(choice) }
      return
    }
    switch pick {
    case "input": toggleInput(); return
    case "microphone": toggleMicrophone(); return
    case "textWindow": onTextWindow?(!(textWindowShown?() ?? false)); return
    case "follow": tutorialCard = nil; placement.followPointer.toggle()
    case "reset": tutorialCard = nil; placement = CompanionPlacement(); answerScale = 1
    case "left", "right", "top", "bottom":
      placement.x = pick == "left" ? 0 : (pick == "right" ? 1 : 0.5)
      placement.y = pick == "bottom" ? 0 : 1
    default:
      let parts = pick.split(separator: ":")
      guard parts.count == 2, let percent = Double(parts[1]) else { return }
      var values = placement.values
      values[String(parts[0])] = percent / 100
      placement = CompanionPlacement(values)
    }
    savePosition()
    render()
  }

  func routeSpeech(_ words: String, utterance: Int, final: Bool) -> (text: String, change: ReplyAdjustment?) {
    let routed = replyContext.speech(words, number: utterance, visible: replyReferable, final: final)
    if final {
      requestReply = bubble.isVisible ? bubbleText.stringValue : nil
      if holdReplies && !words.isEmpty && routed.change == nil { bubbleHide?.cancel(); bubble.orderOut(nil) }
      if mode == .act, case .scale = routed.change, ReplyAdjustment.parse(words, hasReply: false) == nil {
        // "Make it bigger" can also mean the app window. Preserve the answer that was
        // visible when the utterance began, even when recognition finishes after the fade.
        requestReply = bubbleText.stringValue
        return (words, nil)
      }
    }
    return routed
  }

  @discardableResult
  func adjustReply(_ change: ReplyAdjustment) -> String {
    guard !confirming, !handingOff, flight == nil else {
      // Keep the approval and the pointer target in place. Only the bar's
      // status changes, then it returns to the current state.
      replyNotice?.cancel()
      let clear = DispatchWorkItem { [weak self] in
        self?.replyNotice = nil
        self?.render()
      }
      replyNotice = clear
      render()
      DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: clear)
      return "Finish the current step first."
    }
    if change == .reset { answerScale = 1; tutorialCard = nil }
    let feedback = change.apply(to: &placement)
    if !practicing { savePosition() }
    render()
    // Keep the existing answer and extend its reading time. Practice speaks
    // the result separately and never changes the saved appearance.
    if !practicing {
      showReply(bubble.isVisible ? bubbleText.stringValue : feedback)
    }
    return feedback
  }

  private func dragTextSize(_ up: Bool) {
    guard !practicing, !confirming, !handingOff, flight == nil else { return }
    let before = placement.font
    _ = ReplyAdjustment.text(up).apply(to: &placement)
    guard placement.font != before else { return }
    savePosition()
    showFlash("Text size \(Int((placement.font * 100).rounded())) percent")
  }

  private func savePosition() {
    Self.defaults.set(placement.values, forKey: "appearance")
    if let display, let id = AgentDisplays.map(screen: display)?.displayID {
      Self.defaults.set(Int(id), forKey: "display")
    }
  }

  private func drag(to point: CGPoint, finished: Bool) {
    guard let screen = AgentDisplays.pointerScreen(at: point) else { return }
    tutorialCard = nil
    display = screen
    let area = screen.visibleFrame.insetBy(dx: 8, dy: 8)
    placement.x = min(1, max(0, (point.x - area.minX) / max(1, area.width)))
    placement.y = min(1, max(0, (point.y - area.minY) / max(1, area.height)))
    layoutStatus()
    if finished { savePosition() }
  }

  func avoid(_ rect: CGRect?) {
    target = rect?.insetBy(dx: -10, dy: -10)
    layoutStatus()
  }

  /// A drag or draw runs through this box (AppKit points): the pill stays out of it until the
  /// gesture ends, since it takes clicks (t83, 5.1).
  private var gestureBox: CGRect?
  func keepClear(_ rect: CGRect?) {
    gestureBox = rect
    layoutStatus()
  }

  /// The surfaces that take clicks now: the pill and an open approval or handoff card.
  var clickable: [CGRect] {
    [panel.isVisible && !panel.ignoresMouseEvents ? panel.frame : nil, confirmSurface?.frame, handoffSurface?.frame]
      .compactMap { $0 }
  }

  // A display can be unplugged between the last pointer sample and laying out a prompt.
  private var connectedDisplay: NSScreen? {
    guard let id = display.flatMap(AgentDisplays.id) else { return nil }
    return NSScreen.screens.first { AgentDisplays.id($0) == id }
  }

  private var usable: CGRect {
    return (connectedDisplay ?? NSScreen.main)?.visibleFrame.insetBy(dx: 8, dy: 8) ?? CGRect(x: 0, y: 0, width: 1024, height: 768)
  }

  func controlTextDidBeginEditing(_ notification: Notification) {
    guard let editor = field.currentEditor() as? NSTextView else { return }
    editor.isAutomaticQuoteSubstitutionEnabled = false
    editor.isAutomaticDashSubstitutionEnabled = false
    editor.isAutomaticSpellingCorrectionEnabled = false
  }

  func controlTextDidChange(_ notification: Notification) {
    if !field.stringValue.isEmpty { onTyping?() }
    if field.stringValue.isEmpty && endNotice(on: .draftGone) { render() }
    replyContext.edit(empty: field.stringValue.isEmpty, visible: replyReferable)
    if dictation != nil { layoutStatus() }
  }

  private func releaseInput() {
    panel.makeFirstResponder(nil)
    panel.resignKey()
  }

  private func submitTyped() {
    let text = field.stringValue
    let hasReply = replyContext.submit(visible: replyReferable)
    requestReply = hasReply || bubble.isVisible ? bubbleText.stringValue : nil
    field.stringValue = ""
    let ended = endNotice(on: .draftGone)
    guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      if ended { render() }
      return
    }
    // A held reply belongs to the last request; the next one starts clean.
    if holdReplies { bubbleHide?.cancel(); bubble.orderOut(nil) }
    if dictation == nil { transcript = "" }
    voiceNotice = nil
    // Keep the tutorial field visible, but give the foreground app back the keyboard before
    // any action. The next typed answer only needs a click in this field.
    expanded = holdReplies
    releaseInput()
    render()
    onTyped?(text, hasReply)
  }

  private func render() {
    let shown: CompanionState = confirming ? .waiting : (paused ? .paused : state)
    var input = CompanionLine.Inputs()
    input.state = shown
    input.paused = paused
    input.notice = replyNotice != nil ? "Finish the current step first." : flash?.text
    input.override = override
    input.voiceNotice = voiceNotice
    input.micSilent = micSilent
    input.muted = muted
    input.listening = speechAvailable && listening && !muted
    input.transcript = transcript
    input.pointing = mark.isVisible || flight != nil ? pointing ?? "Over here" : nil
    input.escapeHint = hinting != nil
    input.stopped = stopped
    input.practicing = practicing
    input.mic = practicing ? nil : micStatus
    input.voiceReady = voiceReady
    input.talk = talk
    input.speaking = speakingLine
    line = CompanionLine.make(input)
    status.stringValue = line.title
    detail.stringValue = line.detail
    detail.toolTip = line.detail
    nextLine.stringValue = line.next ?? ""
    nextLine.toolTip = line.next
    keys.trailing = line.detail
    keys.lit = line.keys > 0 ? 1 : 0
    glass.warn = line.tone == .warn || ringing != nil
    status.setAccessibilityLabel(line.spoken)
    if !stopped && (shown == .idle || shown == .listening || shown == .done || shown == .error) { foldHome() }
    updatePulse(shown)
    layoutStatus()
    updateInput()
  }

  /// For tests: whether the primary detail line shows in full inside the pill.
  var detailFits: Bool {
    !detail.isHidden && !detail.stringValue.isEmpty
      && ceil(detail.intrinsicContentSize.width) <= detail.frame.width + 0.5
      && detail.frame.maxY <= glass.frame.maxY
  }

  /// For tests: whether the next-step line shows in full, under the reply and inside the pill.
  var nextStepLayout: (shown: Bool, fits: Bool, below: Bool) {
    let fits = ceil(nextLine.intrinsicContentSize.width) <= nextLine.frame.width + 0.5
      && nextLine.frame.maxY <= glass.frame.maxY
    let above = detail.isHidden ? status.frame : detail.frame
    return (!nextLine.isHidden && !nextLine.stringValue.isEmpty, fits, nextLine.frame.minY >= above.maxY)
  }

  private static func lineHeight(_ font: NSFont) -> CGFloat { ceil(font.ascender - font.descender + font.leading) + 1 }

  private func layoutStatus() {
    lastVisibleFrame = display?.visibleFrame
    let area = usable
    let ui = min(placement.scale, max(0.8, area.width / 420))
    let type = ui * placement.font
    badge.toolTip = "Click to type or dictate. Drag to move. Right-click for appearance settings."
    status.toolTip = status.stringValue + " · Click to type or dictate"
    if practicing {
      badge.toolTip = "Voice check only. No screen sharing or actions."
      status.toolTip = badge.toolTip
    }
    // Every word in the pill is at least 13 pt, and grows with the text size setting.
    let text = max(CompanionLayout.minimumText, 13 * type)
    let titleFont = NSFont.systemFont(ofSize: text, weight: .semibold)
    let subFont = NSFont.systemFont(ofSize: text)
    status.font = expanded ? NSFont.systemFont(ofSize: text, weight: .medium) : titleFont
    status.textColor = expanded ? PersiPalette.hudSub : PersiPalette.hudInk
    detail.font = subFont
    nextLine.font = subFont
    recipient.font = subFont
    keys.size = text
    field.font = .systemFont(ofSize: max(16, 16 * type))
    let m = CompanionLayout.halo
    let first = expanded ? Self.lineHeight(field.font ?? subFont) + 2 : Self.lineHeight(titleFont)
    let second = Self.lineHeight(subFont)
    // A little air between the title and the line under it, so neither reads as one block.
    let lead = expanded ? 0 : round(2 * ui * max(1, type * 0.85))
    let guidance = expanded && !stopped && (line.showsMicAction || line.keys > 0 || line.tone == .warn || override != nil || micSilent || flash != nil
      || ringing != nil
      || (voiceNotice != nil && (practicing || micStatus.live || micStatus == .paused))
      || (!practicing && (micStatus.warning || state == .error)))
    let twoLines = guidance && line.detail.contains("\n")
    detail.maximumNumberOfLines = twoLines ? 2 : 1
    let detailHeight = twoLines ? 2 * second + 2 : second
    let extra = guidance ? detailHeight + 2 : 0
    // The next voice step takes a line of its own, collapsed or expanded (M3-07).
    let hasNext = line.next != nil && !stopped
    let nextHeight = hasNext ? second + 2 : 0
    let h = ceil(max((expanded ? 56 : 48) * ui, first + lead + second + extra + nextHeight + 12 * ui))
    let markSide = ceil(min(h - 10 * ui, 30 * ui * max(1, type * 0.85)))
    let controlHeight = ceil(min(h - 14 * ui, max(34 * ui, text * 2.3)))
    let showControls = !stopped
    stop.isHidden = !showControls
    mute.isHidden = !showControls
    stop.size = text
    let stopWidth = showControls ? CompanionStop.width(text) : 0
    let mic = showControls ? controlHeight : 0
    let pad = 12 * ui, gap = 8 * ui, inner = 10 * ui, right = 7 * ui
    // Labels need a few points beyond their text so they never truncate at their natural width.
    let recipientWidth = ceil(recipient.intrinsicContentSize.width) + 4
    let lineWidth = line.keys > 0 ? CompanionKeys.width(text, trailing: line.detail) : ceil(detail.intrinsicContentSize.width) + 4
    let titleWidth = ceil(status.intrinsicContentSize.width) + 4 + gap * 2 + recipientWidth
    let nextWidth = hasNext ? ceil(nextLine.intrinsicContentSize.width) + 4 : 0
    let textNeed = max(titleWidth, expanded && !guidance ? 0 : lineWidth, nextWidth) + 4
    let separation = 14 * ui
    let controls = showControls ? mic + separation + stopWidth : 0
    // Leave the full text and controls available on a small display.
    let waveWidth = ceil(42 * ui)
    let fixedWidth = pad + markSide + inner * 2 + controls + right
    let baseWidth = fixedWidth + textNeed
    let natural = baseWidth + waveWidth + gap
    // Let the recipient row exceed the usual cap, but keep long transcripts bounded.
    let disclosureWidth = !stopped && !destinations.names.isEmpty ? fixedWidth + waveWidth + gap + titleWidth + 4 : 0
    let widest = min(area.width - 2 * m, ceil(max(640 * ui * max(1, type * 0.8), disclosureWidth)))
    let least = expanded ? ceil(470 * ui * max(1, type * 0.8)) : ceil(260 * ui)
    // Live words hold the pill at one width, so the mark does not slide with every word.
    let live = !expanded && !transcript.isEmpty && line.keys == 0 && line.detail.contains(transcript)
    let capsule = live
      ? CompanionPlacement.liveWidth(natural: ceil(natural), held: heldWidth, comfortable: ceil(440 * ui * max(1, type * 0.8)),
                                     least: least, widest: widest)
      : min(widest, max(least, ceil(natural)))
    heldWidth = live ? capsule : nil
    // The newest words stay in view; older ones give way at the start of the line.
    detail.lineBreakMode = live ? .byTruncatingHead : .byTruncatingTail
    let width = capsule + 2 * m
    let height = h + 2 * m
    let requested = CGRect(x: area.minX + area.width * placement.x - width / 2,
                           y: area.minY + area.height * placement.y - height / 2,
                           width: width, height: height)
    let obstacles = [target, gestureBox, confirmSurface?.frame, handoffSurface?.frame, tutorialCard].compactMap { $0 }
    let frame = CompanionPlacement.fit(requested, inside: area, avoiding: obstacles)
    if panel.frame != frame { panel.setFrame(frame, display: true) }
    root.frame = CGRect(origin: .zero, size: frame.size)
    glass.frame = CGRect(x: 0, y: 0, width: width, height: height)
    // The badge reaches a little past the mark, for the aura; it stays inside the capsule's padding.
    let aura = floor(min(pad, inner) * 0.6)
    badge.aura = aura
    badge.frame = CGRect(x: m + pad - 1 - aura, y: m + (h - markSide) / 2 - 1 - aura,
                         width: markSide + 2 + 2 * aura, height: markSide + 2 + 2 * aura)
    // The empty space beside the badge belongs to the app behind us.
    onPanelFrame?(panel.convertToScreen(glass.frame), panel.convertToScreen(badge.frame))
    // The glass is flipped: y runs down from the top of the window.
    stop.frame = CGRect(x: m + capsule - right - stopWidth, y: m + (h - controlHeight) / 2,
                        width: stopWidth, height: controlHeight)
    mute.frame = CGRect(x: stop.frame.minX - separation - mic, y: m + (h - mic) / 2, width: mic, height: mic)
    micDisc.frame = mute.frame.insetBy(dx: -5, dy: -5)
    micDisc.isHidden = mute.isHidden
    let leading = m + pad + markSide + inner
    let showWave = showControls && capsule >= min(baseWidth, 420 * ui) + waveWidth + gap
    speechWave.isHidden = !showWave
    badge.hasWave = showWave
    let waveHeight = ceil(28 * ui)
    speechWave.frame = CGRect(x: leading, y: m + (h - waveHeight) / 2, width: waveWidth, height: waveHeight)
    let x0 = leading + (showWave ? waveWidth + gap : 0)
    let available = max(0, (showControls ? mute.frame.minX : m + capsule - right) - inner - x0)
    let top = m + floor((h - first - lead - second - extra - nextHeight) / 2)
    finish.isHidden = !expanded || dictation == nil || finishing == dictation || !listening || muted || !field.stringValue.isEmpty
      || confirming || handingOff || available < 160 * ui || stopped
    finish.font = .systemFont(ofSize: text, weight: .medium)
    let button = max(62 * ui, ceil(finish.intrinsicContentSize.width) + 16 * ui)
    let buttonHeight = min(first + 6 * ui, h - 12 * ui)
    finish.frame = CGRect(x: x0 + available - button, y: top + (first - buttonHeight) / 2, width: button, height: buttonHeight)
    finishDisc.frame = finish.frame
    finishDisc.isHidden = finish.isHidden
    let inputWidth = finish.isHidden ? available : available - button - gap
    field.isHidden = !expanded || stopped
    if expanded {
      field.frame = CGRect(x: x0, y: top, width: max(0, inputWidth), height: first)
      let statusWidth = min(available * 0.75, ceil(status.intrinsicContentSize.width) + 4)
      status.frame = CGRect(x: x0, y: top + first, width: statusWidth, height: second)
      recipient.alignment = .left
      recipient.frame = CGRect(x: status.frame.maxX + gap, y: top + first,
                               width: max(0, x0 + available - status.frame.maxX - gap), height: second)
      detail.frame = CGRect(x: x0, y: top + first + second + 2, width: available, height: detailHeight)
      keys.frame = detail.frame
      detail.isHidden = !guidance || line.keys > 0
      keys.isHidden = !guidance || line.keys == 0
    } else {
      let recipientSlot = min(recipientWidth, max(0, available - ceil(status.intrinsicContentSize.width) - 4 - gap))
      recipient.alignment = .right
      recipient.frame = CGRect(x: x0 + available - recipientSlot, y: top, width: recipientSlot, height: first)
      status.frame = CGRect(x: x0, y: top, width: max(0, available - recipientSlot - gap), height: first)
      detail.frame = CGRect(x: x0, y: top + first + lead, width: available, height: second)
      keys.frame = detail.frame
      detail.isHidden = line.keys > 0
      keys.isHidden = line.keys == 0
    }
    let nextTop = expanded ? top + first + second + extra + 2 : top + first + lead + second + 2
    nextLine.frame = CGRect(x: x0, y: nextTop, width: available, height: second)
    nextLine.isHidden = !hasNext
    recipient.isHidden = stopped
    textDrag.frame = CGRect(x: x0, y: m, width: available, height: h)
    textDrag.isHidden = expanded || stopped || practicing
    textDrag.window?.invalidateCursorRects(for: textDrag)
    if bubble.isVisible { layoutReply(bubbleText.stringValue) }
  }

  private func updateInput() {
    let live = speechAvailable && listening && !muted
    let symbol: String
    switch micStatus {
    case .starting: symbol = "ellipsis.circle"
    case .paused: symbol = "pause.circle"
    case .timeout: symbol = "arrow.clockwise"
    case .off: symbol = "mic"
    default: symbol = micStatus.warning ? "exclamationmark.circle" : "mic.slash.fill"
    }
    let size = max(15, mute.frame.height * 0.44)
    mute.image = NSImage(systemSymbolName: live ? "mic.fill" : symbol, accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: size, weight: .medium))
    micDisc.microphone = true
    micDisc.live = live
    micDisc.hearing = micStatus == .hearing || micStatus == .words
    micDisc.pinned = continuous
    let shown: CompanionState = confirming ? .waiting : (paused ? .paused : state)
    micDisc.inviting = !live && !stopped && !practicing && micStatus.invites(shown)
    micDisc.reduced = reduceMotion
    micDisc.fill = PersiPalette.iris
    finishDisc.fill = PersiPalette.iris.withAlphaComponent(0.14)
    mute.contentTintColor = live ? PersiPalette.onIris : PersiPalette.iris
    finish.contentTintColor = PersiPalette.iris
    let off = speechAvailable && !muted
    let retry = micStatus.warning
    let control = CompanionLine.micControl(practicing: practicing, on: off, retry: retry)
    mute.toolTip = control.help
    mute.setAccessibilityLabel(control.label)
    mute.setAccessibilityHelp(mute.toolTip)
    if !live { micDisc.level = 0 }
    let prompt = practicing ? (live ? "Say “Can you hear me?”" : "Click the mic to try your voice")
                            : (micStatus.warning || line.showsMicAction ? "Type a request" : micStatus == .off || micStatus == .quiet ? MicStatus.offPrompt
                               : micStatus == .continuous ? "Talk or type a request" : micStatus.detail)
    field.placeholderAttributedString = NSAttributedString(
      string: transcript.isEmpty ? prompt : transcript,
      attributes: [.font: field.font ?? NSFont.systemFont(ofSize: 17),
                   .foregroundColor: transcript.isEmpty ? PersiPalette.hudSub : PersiPalette.hudInk])
  }

  func setState(_ raw: String, label: String?, transcript text: String?, recipient name: String?) {
    let was = (state, override)
    state = CompanionState(rawValue: raw) ?? .idle
    if text != nil && state == .thinking {
      target = nil
      bubbleHide?.cancel()
      bubble.orderOut(nil)
    }
    override = label
    endNotice(on: .state(state, label: label, was: was.0, wasLabel: was.1))
    if state == .thinking || label != nil { voiceNotice = nil }
    if dictation == nil {
      if let text { transcript = showsHeard ? text : "" }
      else if state == .idle || state == .listening { transcript = "" }
    }
    if let name {
      destinations.setPlanner(name)
      refreshRecipient()
    }
    render()
    // The desktop re-sends the last state to focus a running session; the panel never activates.
    if panel.isVisible && !confirming && !handingOff { panel.orderFrontRegardless() }
  }

  /// "Show what Persi Jarvis heard": off, the person's words never show here, only Persi's replies.
  /// Display only: routing and what the desktop gets are unchanged.
  private(set) var showsHeard = true

  func setShowsHeard(_ on: Bool) {
    guard on != showsHeard else { return }
    showsHeard = on
    if !on && !transcript.isEmpty {
      transcript = ""
      render()
    }
  }

  func setPartial(_ text: String, utterance: Int? = nil) {
    if let current = dictation, let utterance, utterance < current { return }
    if state == .idle || state == .listening { override = nil }
    dictation = text.isEmpty ? nil : utterance
    if dictation != finishing { finishing = nil }
    voiceNotice = nil
    transcript = showsHeard ? text : ""
    if !text.isEmpty { endNotice(on: .words) }
    render()
  }

  func endDictation(_ number: Int, empty: Bool) {
    guard dictation == number || (dictation == nil && empty && listening && !muted) else { return }
    dictation = nil
    finishing = nil
    if !empty && field.stringValue.isEmpty && panel.isKeyWindow { releaseInput() }
    transcript = ""
    if empty && listening && !muted { voiceNotice = "I didn’t catch that. Try again or type." }
    render()
  }

  /// A short, local meter. No sample or level is stored or sent to the desktop.
  func setInputLevel(_ db: Float) {
    guard listening, !muted else { return }
    let level = voiceGate.level(db)
    guard !reduceMotion else { return }
    micDisc.level = CGFloat(level)
    motion.hear(level)
    animateMark()
  }

  /// Teach the real Stop control without sending a click or moving the pointer.
  func showPracticeStop(_ on: Bool) {
    guard practicing else { return }
    stop.ring = on
  }

  func setListening(_ on: Bool) {
    listening = on
    if on { voiceNotice = nil }
    if !on { motion.hear(0) }
    if !on { replyContext.cancelSpeech() }
    if !on { dictation = nil; finishing = nil; transcript = ""; voiceNotice = nil }
    render()
  }

  func voiceEnabled() {
    speechAvailable = true
    muted = false
    voiceNotice = "Starting microphone…"
    render()
  }

  func voiceDisabled() {
    replyContext.cancelSpeech()
    speechAvailable = false
    listening = false
    micSilent = false
    dictation = nil
    finishing = nil
    muted = false
    transcript = ""
    voiceNotice = practicing ? "Voice off" : nil
    render()
  }

  func voiceUnavailable(_ reason: String = "Speech unavailable") {
    voiceNotice = reason
    render()
    if panel.isVisible { showReply(reason) }
  }

  func noSpeechYet() {
    guard listening, !muted, dictation == nil, field.stringValue.isEmpty,
          override == nil, state == .listening || state == .idle else { return }
    voiceNotice = "I haven’t heard anything. Try speaking or type."
    render()
  }

  func setMuted(_ on: Bool) {
    muted = on
    voiceNotice = on ? nil : "Starting microphone…"
    if on { motion.hear(0) }
    render()
  }

  /// Fix 11: shown while listening until buffers arrive again.
  func setMicSilent(_ on: Bool) {
    guard micSilent != on else { return }
    micSilent = on
    if on && !listening { voiceNotice = "Reconnecting microphone…" }
    if on { endNotice(on: .warning) }
    render()
  }

  func setPaused(_ on: Bool) {
    paused = on
    render()
  }

  // MARK: Mark and flight

  /// The chevron's place in the pill's mark, on screen, and its scale there.
  private var home: (centre: CGPoint, scale: CGFloat) {
    let inMark = PersiArt.chevronInMark(badge.markRect)
    let box = panel.convertToScreen(root.convert(badge.frame, to: nil))
    return (CGPoint(x: box.minX + inMark.centre.x, y: box.maxY - inMark.centre.y), inMark.scale)
  }

  private var pointerScale: CGFloat { CompanionFlight.parkedScale * placement.scale }

  /// The pointer's window is sized for its largest pose, stretched in flight.
  private func moveCharacter(to point: CGPoint) {
    spot = point
    let side = ceil(150 * max(pointerScale, pose.scale) / CompanionFlight.parkedScale)
    let size = CGSize(width: side, height: ceil(side * 0.9))
    mark.setFrame(CGRect(x: round(point.x - size.width / 2), y: round(point.y - size.height / 2),
                         width: size.width, height: size.height), display: false)
    character.frame = CGRect(origin: .zero, size: size)
    character.pose = pose
    character.displayIfNeeded()
  }

  private var pose = PersiArt.Pose()

  /// Fly to a target and park beside it, upright on its left, or mirrored on its right when the
  /// left has no room. The flight is presentation only: it never delays the act it shows, and
  /// the reply arrives after the same time as before the look changed.
  func fly(to target: CGPoint, around box: CGRect? = nil, label: String?, completion: @escaping (Bool) -> Void) {
    abortFlight()
    stopHoming()
    let area = box.flatMap { $0.isNull || $0.isEmpty ? nil : $0 }
      ?? CGRect(x: target.x - 12, y: target.y - 12, width: 24, height: 24)
    let bounds = (AgentDisplays.pointerScreen(at: target) ?? connectedDisplay ?? NSScreen.main)?.frame.insetBy(dx: 4, dy: 4)
      ?? usable
    let scale = pointerScale
    let rest = CompanionFlight.park(target: area, scale: scale, in: bounds)
    parked = CompanionFlight.footprintFrame(centre: rest.centre, scale: scale)
    pointing = label.map { AgentText.line($0, max: 80) } ?? "Over here"
    let leaving = !mark.isVisible
    let start = leaving ? home : (spot ?? rest.centre, pose.scale)
    badge.chevron = false
    avoid(area.union(parked ?? area).insetBy(dx: -4, dy: -4))
    if leaving {
      pose = PersiArt.Pose(scale: start.scale, mirrored: false, orbitOpacity: 0)
      moveCharacter(to: start.centre)
      mark.alphaValue = 1
      mark.orderFrontRegardless()
    }
    render()
    let settled = PersiArt.Pose(scale: scale, mirrored: rest.mirrored, orbitOpacity: 1,
                                planetAngle: pose.planetAngle)
    if reduceMotion || start.centre == rest.centre {
      pose = settled
      moveCharacter(to: rest.centre)
      if leaving && reduceMotion { fadeIn() }
      completion(true)
      return
    }
    let from = start.centre, to = rest.centre, fromScale = start.scale
    let duration = CompanionFlight.duration(distance: hypot(to.x - from.x, to.y - from.y))
    let started = ProcessInfo.processInfo.systemUptime
    var last = from, lastTime = started, lift: CGFloat = 0
    let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        let now = ProcessInfo.processInfo.systemUptime
        let progress = CGFloat((now - started) / duration)
        guard progress < 1 else {
          self.pose = settled
          self.moveCharacter(to: to)
          self.land(true)
          return
        }
        let point = CompanionFlight.position(from: from, to: to, progress: progress)
        let dt = max(1.0 / 240, now - lastTime)
        // View coordinates run down, the screen's up.
        let vx = (point.x - last.x) / dt, vy = -(point.y - last.y) / dt
        let speed = hypot(vx, vy)
        last = point
        lastTime = now
        lift += (CompanionFlight.lift(speed: speed) - lift) * min(1, dt * 8)
        var next = settled
        next.scale = fromScale + (scale - fromScale) * CompanionFlight.ease(progress, CompanionFlight.grow)
        next.orbitOpacity = leaving ? min(1, progress * 2.2) : 1
        next.stretch = CompanionFlight.stretch(speed: speed)
        next.direction = atan2(vy, vx)
        next.lift = lift
        next.mirrored = progress > 0.5 ? rest.mirrored : self.pose.mirrored
        // Lean into the climb or the drop, never more than 25 degrees, upright as it parks.
        let lean = max(-0.44, min(0.44, atan2(vy, max(1, abs(vx)))))
        next.rotation = lean * min(1, speed / 900) * (next.mirrored ? -1 : 1)
        self.pose = next
        self.moveCharacter(to: point)
      }
    }
    flight = (timer, completion)
    RunLoop.main.add(timer, forMode: .common)
  }

  private func fadeIn() {
    mark.alphaValue = 0
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0.15
      self.mark.animator().alphaValue = 1
    }
  }

  private func land(_ landed: Bool) {
    guard let current = flight else { return }
    current.timer.invalidate()
    flight = nil
    current.done(landed)
    // The session may have moved on while the pointer was in the air.
    if landed && (stopped || wantsHome) { foldHome() }
  }

  /// States in which the chevron belongs back in the mark.
  private var wantsHome: Bool {
    let shown: CompanionState = confirming ? .waiting : (paused ? .paused : state)
    return shown == .idle || shown == .listening || shown == .done || shown == .error
  }

  func abortFlight() { land(false) }

  private func stopHoming() {
    homing?.invalidate()
    homing = nil
  }

  /// The chevron flies back and folds into the mark in the pill, then the pointer is gone.
  private func foldHome() {
    guard mark.isVisible, homing == nil, flight == nil else {
      if !mark.isVisible { badge.chevron = true; parked = nil; pointing = nil }
      return
    }
    parked = nil
    pointing = nil
    let target = home
    guard !reduceMotion, let from = spot else {
      NSAnimationContext.runAnimationGroup({ context in
        context.duration = reduceMotion ? 0.15 : 0
        self.mark.animator().alphaValue = 0
      }, completionHandler: { [weak self] in
        MainActor.assumeIsolated { self?.endPointer() }
      })
      return
    }
    let startPose = pose
    let duration = CompanionFlight.duration(distance: hypot(target.centre.x - from.x, target.centre.y - from.y)) * 0.8
    let started = ProcessInfo.processInfo.systemUptime
    let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        let progress = CGFloat((ProcessInfo.processInfo.systemUptime - started) / duration)
        // The pill may have moved; aim at the mark where it is now.
        let goal = self.home
        guard progress < 1 else { self.endPointer(); return }
        let e = CompanionFlight.ease(progress, CompanionFlight.home)
        var next = startPose
        next.scale = startPose.scale + (goal.scale - startPose.scale) * CompanionFlight.ease(progress, CompanionFlight.grow)
        next.orbitOpacity = max(0, 1 - progress * 2.5)
        next.mirrored = progress > 0.3 ? false : startPose.mirrored
        next.rotation = 0
        next.stretch = 0
        self.pose = next
        self.moveCharacter(to: CGPoint(x: from.x + (goal.centre.x - from.x) * e, y: from.y + (goal.centre.y - from.y) * e))
      }
    }
    homing = timer
    RunLoop.main.add(timer, forMode: .common)
  }

  /// The pointer is back in the mark.
  private func endPointer() {
    stopHoming()
    abortFlight()
    mark.orderOut(nil)
    mark.alphaValue = 1
    spot = nil
    parked = nil
    badge.chevron = true
  }

  /// The mark's phase from the shown state. Frames run only while something moves, on the display's
  /// own clock, and stop the moment every spring rests.
  private func updatePulse(_ shown: CompanionState) {
    let phase: MarkMotion.Phase = stopped ? .rest : {
      switch shown {
      case .listening: return listening ? .listening : .rest
      case .thinking: return .thinking
      case .working: return .acting
      case .done: return .done
      default: return listening ? .listening : .rest
      }
    }()
    motion.set(phase, reduceMotion: reduceMotion)
    animateMark()
  }

  private func animateMark() {
    badge.look = motion.look
    if !waveActive { waveTime = 0; speechWave.show(at: nil) }
    guard motion.moving || waveActive || (speakingLine && !reduceMotion), panel.isVisible else { stopTicker(); return }
    guard ticker == nil else { return }
    lastTick = nil
    if #available(macOS 14, *) {
      let link = badge.displayLink(target: self, selector: #selector(tick(_:)))
      link.add(to: .main, forMode: .common)
      ticker = link
    } else {
      let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated { self?.advance(ProcessInfo.processInfo.systemUptime) }
      }
      RunLoop.main.add(timer, forMode: .common)
      ticker = timer
    }
  }

  @available(macOS 14, *)
  @objc private func tick(_ link: CADisplayLink) { advance(link.timestamp) }

  private func advance(_ now: CFTimeInterval) {
    let dt = lastTick.map { now - $0 } ?? 1.0 / 60
    lastTick = now
    motion.step(dt)
    micDisc.advance(dt)
    if let strength = waveStrength {
      waveTime += dt
      speechWave.show(at: waveTime, strength: strength)
    } else {
      waveTime = 0
      speechWave.show(at: nil)
    }
    badge.look = motion.look
    // The light on the pointer's voice ring runs round while Persi works out what to do.
    if state.busy && !reduceMotion && mark.isVisible && flight == nil && homing == nil {
      pose.planetAngle += CGFloat(dt) * 1.8
      character.pose = pose
    }
    if (!motion.moving && !waveActive && !(speakingLine && !reduceMotion)) || !panel.isVisible { stopTicker() }
  }

  private func stopTicker() {
    if #available(macOS 14, *), let link = ticker as? CADisplayLink { link.invalidate() }
    (ticker as? Timer)?.invalidate()
    ticker = nil
  }

  /// The first Esc: the pill teaches the second for exactly the window the stop logic uses.
  func showEscapeHint() {
    guard !stopped else { return }
    hinting?.cancel()
    let clear = DispatchWorkItem { [weak self] in
      self?.hinting = nil
      self?.render()
    }
    hinting = clear
    render()
    DispatchQueue.main.asyncAfter(deadline: .now() + CompanionEscape.window, execute: clear)
  }

  /// A short line after the person's own click, then the pill returns to its state.
  private func showFlash(_ text: String, seconds: TimeInterval = 1.1) {
    flash?.work.cancel()
    let work = DispatchWorkItem { [weak self] in
      self?.flash = nil
      self?.render()
    }
    flash = (text, work)
    render()
    DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
  }

  // MARK: Bubble and voice

  private func layoutReply(_ text: String) {
    let pill = panel.convertToScreen(glass.frame).insetBy(dx: CompanionLayout.halo, dy: CompanionLayout.halo)
    let placed = replyPlacement(text, pill: pill, area: usable,
                                avoid: [target, parked, confirmSurface?.frame, handoffSurface?.frame, tutorialCard].compactMap { $0 },
                                keep: bubble.isVisible ? replySide : nil)
    replySide = placed.side
    bubble.setFrame(placed.frame, display: false)
    bubble.contentView?.frame = CGRect(origin: .zero, size: placed.frame.size)
    bubbleText.frame = CGRect(x: 16, y: 12, width: placed.frame.width - 32, height: placed.frame.height - 24)
  }

  /// The reply beside the pill: under it when the pill sits high, above it when low, lined up
  /// with the mark's edge, at a readable measure that widens with the text size.
  private func replyPlacement(_ text: String, pill: CGRect, area: CGRect, avoid: [CGRect],
                              keep: TextLayout.Side?) -> TextLayout.Placement {
    bubbleText.stringValue = text
    let font = min(30, 16 * calloutScale * answerScale)
    bubbleText.font = .systemFont(ofSize: font, weight: .medium)
    let widest = min(TextLayout.readableWidth(font: font, padding: 16, area: area.width),
                     max(pill.width + 48, ceil(font * 18 + 32)))
    // A short reply gets a bubble as wide as its text. The text sits 16 pt in from each side.
    let natural = bubbleText.sizeThatFits(CGSize(width: widest - 32, height: area.height))
    let width = min(widest, max(CompanionLayout.replyMinimum, ceil(natural.width) + 32))
    let measured = bubbleText.sizeThatFits(CGSize(width: width - 32, height: area.height))
    let height = max(44, ceil(measured.height) + 24)
    let oneLine = measured.height < NSLayoutManager().defaultLineHeight(for: bubbleText.font!) * 1.5
    (bubble.contentView as? CompanionCard)?.radius = oneLine ? height / 2 : 18
    let high = pill.midY >= area.midY
    return TextLayout.place(TextLayout.Request(
      size: CGSize(width: width, height: height), anchor: pill, area: area, avoid: avoid,
      prefer: high ? [.below, .above, .right, .left] : [.above, .below, .right, .left], keep: keep, gap: 8, align: .start))
  }

  /// A reply choice preserves the original answer, not the intervening question.
  /// Only this answer changes size. The bar and the saved appearance stay where they were.
  func resizeAnswer(_ larger: Bool, answer: String) {
    answerScale = min(1.75, max(0.85, answerScale * (larger ? 1.15 : 0.85)))
    showReply(answer)
  }

  private func showReply(_ text: String) {
    layoutReply(text)
    if !confirming && !handingOff { bubble.orderFrontRegardless() }
    bubbleHide?.cancel()
    let hide = DispatchWorkItem { [weak self] in self?.bubble.orderOut(nil) }
    bubbleHide = hide
    let readingTime = CompanionReply.seconds(characters: text.count, held: holdReplies)
    replyShown = (ProcessInfo.processInfo.systemUptime, text.count)
    DispatchQueue.main.asyncAfter(deadline: .now() + readingTime, execute: hide)
  }

  func say(_ text: String, speak: Bool, sample: Data? = nil, showBubble: Bool = true, completion: @escaping (Bool) -> Void) {
    silence()
    if showBubble { showReply(text) }
    guard speak else {
      completion(false)
      return
    }
    let turn = turns.begin()
    // The line this one replaced is answered now; its late callback is ignored. Listening
    // stays off: the new line is about to play.
    if let displaced = turn.displaced, let done = saying.removeValue(forKey: displaced) { done(false) }
    saying[turn.token] = completion
    onSpeaking?(true)
    if let sample { voice.play(sample, token: turn.token) }
    else { voice.speak(text, token: turn.token) }
    animateMark()
  }

  private func voiceFinished(_ token: Int, _ spoken: Bool) {
    let done = saying.removeValue(forKey: token)
    // Only the current line ending turns listening back on, after its quiet tail.
    // The pill stops offering "Press ⌃⌥H to interrupt" the moment the voice stops.
    if turns.finish(token) { onSpeaking?(false); animateMark(); render() }
    done?(spoken)
  }

  func silence() {
    if turns.current != nil { voice.stop() }
  }

  /// A spoken line is current: listening waits for it and its quiet tail.
  var speakingLine: Bool { turns.current != nil }

  /// The person asked to speak: Persi's line ends now. It is answered at once, so a line whose
  /// end is never reported cannot hold the microphone off; its late callback changes nothing.
  func yieldVoice() {
    guard let current = turns.current else { return }
    voice.stop()
    voiceFinished(current, false)
  }

  /// A short line in the pill that a change to the mic or a refused press owes the person.
  func notice(_ text: String) {
    showFlash(text, seconds: 5)
  }

  /// Ends a mic notice early when something newer needs the line. The caller renders.
  @discardableResult
  func endNotice(on change: CompanionLine.NoticeChange) -> Bool {
    guard let current = flash, CompanionLine.ends(current.text, on: change) else { return false }
    current.work.cancel()
    flash = nil
    return true
  }

  /// The mic changed again: a line about its earlier state must not stay up.
  func clearNotice() {
    guard let current = flash else { return }
    current.work.cancel()
    flash = nil
    render()
  }

  // MARK: Confirmation

  private func position(_ surface: NSPanel, near point: CGPoint?, around box: CGRect? = nil) {
    bubble.orderOut(nil)
    let size = surface.frame.size
    let pill = panel.frame.insetBy(dx: CompanionLayout.halo, dy: CompanionLayout.halo)
    guard let point, let screen = AgentDisplays.pointerScreen(at: point) else {
      let placed = TextLayout.place(TextLayout.Request(
        size: size, anchor: pill, area: usable, prefer: pill.midY >= usable.midY ? [.below, .above] : [.above, .below],
        gap: 12, align: .start))
      surface.setFrame(placed.frame, display: false)
      return
    }
    // The step's own control stays visible beside its approval, and so does the pill with Stop.
    let area = screen.visibleFrame.insetBy(dx: 8, dy: 8)
    let anchor = box.flatMap { $0.isNull || $0.isEmpty ? nil : $0.insetBy(dx: -6, dy: -6) }
      ?? CGRect(x: point.x - 14, y: point.y - 14, width: 28, height: 28)
    let placed = TextLayout.place(TextLayout.Request(
      size: size, anchor: anchor, area: area, avoid: [pill, parked].compactMap { $0 },
      prefer: [.below, .above, .right, .left], gap: 14))
    surface.setFrame(placed.frame, display: false)
  }

  /// The approval card's views, laid out and shown by no window: `confirm` orders it, and the
  /// offscreen render draws it. `note` is one sentence under the title: what the step does, or
  /// why the app asks. It wraps, so no word of it is cut.
  private func confirmCard(text: String, note: String?, detail: String)
    -> (view: CompanionGlass, countdown: NSTextField, approve: LocalButton, cancel: NSButton) {
    // The pill grows so every character of the step shows (finding 24).
    let lines = CompanionConfirm.detailLines(detail)
    let width: CGFloat = 460
    let effect = note.flatMap { text -> NSTextField? in
      guard !text.isEmpty else { return nil }
      let label = NSTextField(wrappingLabelWithString: text)
      label.font = .systemFont(ofSize: CompanionLayout.minimumText)
      label.maximumNumberOfLines = 0
      label.lineBreakMode = .byWordWrapping
      label.setAccessibilityLabel(text)
      return label
    }
    let noted = effect.map { label in
      let bounds = CGSize(width: width - 32, height: CGFloat.greatestFiniteMagnitude)
      return ceil(label.sizeThatFits(bounds).height) + CompanionConfirm.noteGap
    } ?? 0
    let extra = CGFloat(lines - 2) * CompanionConfirm.lineHeight + noted
    let size = CGSize(width: width, height: 112 + extra)
    let view = CompanionGlass(size: size, radius: 16)
    let label = NSTextField(labelWithString: text)
    label.font = .systemFont(ofSize: 14, weight: .semibold)
    label.lineBreakMode = .byTruncatingTail
    label.toolTip = text
    place(label, in: view, 16, 12, size.width - 32, 20)
    if let effect {
      place(effect, in: view, 16, 34, size.width - 32, noted - CompanionConfirm.noteGap)
    }
    let step = NSTextField(wrappingLabelWithString: detail)
    step.font = .systemFont(ofSize: CompanionLayout.minimumText, weight: .medium)
    step.maximumNumberOfLines = lines
    step.lineBreakMode = .byCharWrapping
    step.toolTip = detail
    step.setAccessibilityLabel("Step to approve: \(detail)")
    place(step, in: view, 16, 34 + noted, size.width - 32, 34 + extra - noted)
    let hint = NSTextField(labelWithString: "Click Approve on this Mac.")
    hint.font = .systemFont(ofSize: CompanionLayout.minimumText)
    place(hint, in: view, 16, 71 + extra, 240, 18)
    let countdown = NSTextField(labelWithString: "")
    countdown.font = hint.font
    countdown.textColor = .secondaryLabelColor
    place(countdown, in: view, 16, 89 + extra, 240, 18)
    let approve = LocalButton()
    approve.title = "Approve"
    approve.bezelStyle = .rounded
    approve.bezelColor = .controlAccentColor
    approve.font = .systemFont(ofSize: 13, weight: .semibold)
    approve.confirmation = true
    approve.toolTip = "Click once on this Mac to approve this one step"
    approve.setAccessibilityLabel(approve.toolTip)
    place(approve, in: view, size.width - 196, 74 + extra, 96, 30)
    let cancel = NSButton(title: "Cancel", target: closure { [weak self] in self?.answerConfirm("cancel") },
                          action: #selector(AgentClosure.fire(_:)))
    cancel.bezelStyle = .rounded
    place(cancel, in: view, size.width - 96, 74 + extra, 80, 30)
    approve.rejected = { hint.stringValue = "Click Approve again on this Mac." }
    return (view, countdown, approve, cancel)
  }

  /// `detail` is the exact step, from the helper's own reading of the command and its target.
  func confirm(text: String, note: String? = nil, detail: String, seconds: Int, near: CGPoint?, around: CGRect? = nil,
               completion: @escaping (String) -> Void) {
    dismissConfirm()
    let (view, countdown, approve, _) = confirmCard(text: text, note: note, detail: detail)
    let surface = CompanionSurface(size: view.frame.size, keyable: false)
    surface.contentView = view
    let deadline = ProcessInfo.processInfo.systemUptime + Double(seconds)
    approve.clicked = { [weak self] in
      self?.answerConfirm(CompanionConfirm.answer(clickedAt: ProcessInfo.processInfo.systemUptime, deadline: deadline))
    }
    confirmSurface = surface
    confirmDone = completion
    // "Needs your click" and its warning are newer than a mic notice.
    endNotice(on: .state(.waiting, label: text, was: state, wasLabel: override))
    position(surface, near: near, around: around)
    render()
    surface.orderFrontRegardless()
    approve.arm()
    countdown.stringValue = CompanionConfirm.countdown(seconds)
    let timer = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated {
        let left = CompanionConfirm.remaining(now: ProcessInfo.processInfo.systemUptime, deadline: deadline)
        if left <= 0 { self?.answerConfirm("timeout") } else { countdown.stringValue = CompanionConfirm.countdown(left) }
      }
    }
    confirmTimer = timer
    RunLoop.main.add(timer, forMode: .common)
  }

  private func answerConfirm(_ answer: String) {
    guard let done = confirmDone else { return }
    confirmDone = nil
    confirmTimer?.invalidate()
    confirmTimer = nil
    confirmSurface?.orderOut(nil)
    confirmSurface = nil
    switch answer {
    case "approve": showFlash("Approved by you")
    case "timeout": showFlash("Approval expired. No action taken.")
    default: render()
    }
    done(answer)
  }

  func dismissConfirm() { answerConfirm("cancel") }

  #if PERSI_HARNESS_TYPED
  /// Live harnesses only, never in a shipped build: answers an open pill as its buttons would.
  func harnessAnswer(_ answer: String) { answerConfirm(answer) }
  #endif

  // MARK: Hand-off

  func handoff(text: String, destination: String, completion: @escaping (String, String) -> Void) {
    dismissHandoff()
    let size = CGSize(width: 460, height: 216)
    let surface = CompanionSurface(size: size, keyable: true)
    let view = CompanionGlass(size: size, radius: 16)
    surface.contentView = view
    let title = NSTextField(labelWithString: "Send to \(destination)?")
    title.font = .systemFont(ofSize: 14, weight: .semibold)
    title.lineBreakMode = .byTruncatingTail
    place(title, in: view, 16, 12, size.width - 32, 20)
    let scroll = NSScrollView(frame: CGRect(x: 16, y: 38, width: size.width - 32, height: 100))
    scroll.hasVerticalScroller = true
    scroll.borderType = .bezelBorder
    let editor = NSTextView(frame: scroll.contentView.bounds)
    editor.isRichText = false
    editor.font = .systemFont(ofSize: 13)
    editor.string = text
    editor.autoresizingMask = [.width]
    editor.isAutomaticQuoteSubstitutionEnabled = false
    editor.setAccessibilityLabel("Message to send")
    scroll.documentView = editor
    view.addSubview(scroll)
    let note = NSTextField(wrappingLabelWithString:
      "Only this text is sent. No screenshot, history or screen text is included.")
    note.font = .systemFont(ofSize: CompanionLayout.minimumText)
    note.textColor = .secondaryLabelColor
    place(note, in: view, 16, 142, size.width - 32, 32)
    let send = LocalButton()
    send.title = "Send"
    send.bezelStyle = .rounded
    send.bezelColor = .controlAccentColor
    send.confirmation = true
    send.toolTip = "Click once on this Mac to send this message"
    send.setAccessibilityLabel(send.toolTip)
    place(send, in: view, size.width - 196, 178, 96, 30)
    let cancel = NSButton(title: "Cancel", target: closure { [weak self] in self?.answerHandoff("cancel", "") },
                          action: #selector(AgentClosure.fire(_:)))
    cancel.bezelStyle = .rounded
    place(cancel, in: view, size.width - 96, 178, 80, 30)
    send.clicked = { [weak self] in
      guard !editor.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
      // Sent exactly as shown, or not at all: a cut could drop a restriction at its end.
      // Never rewritten either: a character the wire would drop is named, not removed (round 2, M1).
      guard let edited = AgentRules.handoffText(editor.string) else {
        note.stringValue = AgentRules.handoffProblem(editor.string) == "unsupported"
          ? "This message has a character that cannot be sent, such as a line separator. Remove it, then Send."
          : "This message is too long. Shorten it to 2,000 characters, then Send."
        return
      }
      self?.answerHandoff("send", edited)
    }
    send.rejected = { note.stringValue = "Click Send directly on this Mac." }
    handoffSurface = surface
    handoffDone = completion
    position(surface, near: nil)
    layoutStatus()
    surface.orderFrontRegardless()
    send.arm()
  }

  private func answerHandoff(_ answer: String, _ text: String) {
    guard let done = handoffDone else { return }
    handoffDone = nil
    handoffSurface?.orderOut(nil)
    handoffSurface = nil
    layoutStatus()
    done(answer, text)
  }

  func dismissHandoff() { answerHandoff("cancel", "") }

  // MARK: Cancel

  /// Desktop put the pill in `.listening` (for example "Starting microphone…") before the mic opened.
  var awaitingListen: Bool { state == .listening && !listening }
  var overrideForTest: String? { override }

  /// Esc once: cancel the open pill and stop the voice.
  func escape() {
    if expanded && !confirming && !handingOff { closeInput() }
    if state == .listening {
      state = .idle
      override = nil
      render()
    }
    bubble.orderOut(nil)
    dismissConfirm()
    dismissHandoff()
    silence()
  }

  func cancelAll() {
    escape()
    abortFlight()
    bubbleHide?.cancel()
  }

}

#if COMPANION_RENDER
/// Offscreen only: lays out the real pill, pointer and ink for one state and draws them into an
/// image over a plain stand-in desktop. Never orders a window, speaks, listens or posts input.
extension LiveCompanion {
  enum Look: String, CaseIterable {
    case replySpeaking, startMic, firstTurn, reduced, hearing, words, persistent, timeout, denied, speechDenied, noMic, micFailed, recognitionFailed
    case pausedMic, timeoutWithQuestion, nextTurnReply, longQuestion, longQuestionTyping, replyPaused, quietStop, quietStopReply, keepOn, nextTurnTyping, keepOnTyping, draftNotice
    case ready, listeningQuiet, listening, listeningLoud, thinking, acting, done, pointing, pointingRight, needsClick,
         escape, stopped, typing, choosing, micError, answerTopLeft, answerTopRight, answerBottomLeft, answerBottomRight, calloutCorner
    // A reply as wide as its words, a short question, and the approval card with its effect line.
    case replyShort, replyQuestion, confirmNote

    var answer: (x: Double, y: Double)? {
      switch self {
      case .answerTopLeft: return (0, 1)
      case .answerTopRight: return (1, 1)
      case .answerBottomLeft: return (0, 0)
      case .answerBottomRight: return (1, 0)
      case .replyShort, .replyQuestion, .confirmNote: return (0.5, 1)
      default: return nil
      }
    }

    /// The reply under the bar; nil for the long answer the corner looks place.
    var reply: String? {
      switch self {
      case .replyShort: return "Yes, I can hear you."
      case .replyQuestion: return "In Safari or in Chrome?"
      default: return nil
      }
    }
  }

  /// The mark's springs after a scripted moment in each state, as the live pill would show them.
  static func renderMotion(_ look: Look) -> MarkMotion.Look {
    var motion = MarkMotion()
    switch look {
    case .listeningQuiet, .listening, .listeningLoud:
      motion.set(.listening, reduceMotion: false)
      motion.hear(look == .listeningQuiet ? 0.15 : look == .listening ? 0.55 : 1)
      for _ in 0..<15 { motion.step(1.0 / 60) }
    case .thinking:
      motion.set(.thinking, reduceMotion: false)
      for _ in 0..<45 { motion.step(1.0 / 60) }
    case .acting:
      motion.set(.acting, reduceMotion: false)
      for _ in 0..<45 { motion.step(1.0 / 60) }
    case .done:
      motion.set(.acting, reduceMotion: false)
      for _ in 0..<45 { motion.step(1.0 / 60) }
      motion.set(.done, reduceMotion: false)
      for _ in 0..<8 { motion.step(1.0 / 60) }
    default: break
    }
    return motion.look
  }

  /// One mark drawn at a size, for the motion strip.
  static func drawMark(_ look: MarkMotion.Look, in rect: CGRect, dark: Bool) -> NSBitmapImageRep {
    let appearance = NSAppearance(named: dark ? .darkAqua : .aqua)!
    let badge = CompanionBadge(frame: rect)
    badge.appearance = appearance
    badge.aura = floor(rect.width * 0.12)
    badge.look = look
    let rep = badge.bitmapImageRepForCachingDisplay(in: badge.bounds)!
    badge.cacheDisplay(in: badge.bounds, to: rep)
    return rep
  }

  func renderLook(_ look: Look, dark: Bool, font: CGFloat, time: Double = 0) -> NSBitmapImageRep {
    let appearance = NSAppearance(named: dark ? .darkAqua : .aqua)!
    panel.appearance = appearance
    mark.appearance = appearance
    placement = CompanionPlacement(["font": Double(font), "scale": 1, "x": 0.5, "y": 1])
    practicing = false
    flash = nil
    expanded = [.typing, .choosing, .micError, .nextTurnTyping, .keepOnTyping, .draftNotice, .longQuestionTyping].contains(look)
    talk = "\u{2303}\u{2325}H"
    voiceReady = true
    stopped = look == .stopped
    let inputs: [Look: MicStatus] = [
      .startMic: .starting, .firstTurn: .listening, .reduced: .listening, .hearing: .hearing,
      .words: .words, .persistent: .continuous, .timeout: .timeout, .denied: .microphone,
      .pausedMic: .paused, .timeoutWithQuestion: .timeout, .replyPaused: .paused,
      .speechDenied: .speech, .noMic: .noInput, .micFailed: .failed, .recognitionFailed: .recognition,
    ]
    if inputs[look] != nil { expanded = true }
    micStatus = inputs[look] ?? ([.listeningQuiet, .listening, .listeningLoud].contains(look) ? .words : .off)
    continuous = look == .persistent
    speechAvailable = micStatus.live || micStatus == .starting || micStatus == .paused
    listening = micStatus.live
    muted = false
    voiceNotice = nil
    override = nil
    transcript = ""
    hinting = nil
    pointing = nil
    destinations.speechKeyAvailable = [.words, .needsClick, .listeningLoud].contains(look)
    switch look {
    case .words, .needsClick: updateRecipient(["Local server", "OpenAI", "OpenRouter"])
    case .listeningLoud: updateRecipient(["OpenAI"])
    default: updateRecipient([])
    }
    switch look {
    case .replySpeaking:
      state = .done
      override = "The latest release is here."
    case .ready, .typing, .stopped, .startMic, .firstTurn, .reduced, .hearing, .persistent,
         .timeout, .denied, .speechDenied, .noMic, .micFailed, .recognitionFailed: state = .idle
    case .pausedMic: state = .idle
    case .timeoutWithQuestion:
      state = .idle
      override = "I found two apps called Reader. Which one?"
    case .words:
      state = .listening
      transcript = time > 0 && time < 2.9 ? "Open" : "Open Persi releases on GitHub"
      dictation = 1
    case .choosing:
      state = .idle
      override = "I found two apps called Reader. Which one, first or second?"
    case .micError:
      state = .idle
      speechAvailable = false
      listening = false
      micStatus = .diagnostic(MicRoute.bluetooth.failure)
    case .listeningQuiet, .listening, .listeningLoud:
      state = .listening
      transcript = look == .listeningLoud ? "Open Chrome and find the latest release notes for the Search button on the guides page"
        : "Find the Search button"
    case .acting:
      state = .working
    case .done:
      state = .done
    case .replyPaused:
      // M3-07: Persi's reply plays while the mic that stays on waits for it.
      state = .done
      override = "The latest release is here."
    case .quietStop:
      state = .done
      micStatus = .quiet
    case .quietStopReply:
      state = .done
      override = "Calendar is open."
      micStatus = .quiet
    case .longQuestion, .longQuestionTyping:
      // The longest line the desktop sends (110), then the next step on its own line (M3-07).
      state = .idle
      override = "I found two windows called Release notes, one in Safari and one in Chrome. Which window do you mean?"
    case .nextTurnReply:
      state = .done
      override = "Calendar is open."
    case .keepOn, .keepOnTyping:
      state = .done
      micStatus = .continuous
      continuous = true
      speechAvailable = true
      listening = true
      flash = (ListenTurn.keepOnNotice(talk: talk), DispatchWorkItem {})
    case .nextTurnTyping:
      state = .done
    case .draftNotice:
      state = .idle
      field.stringValue = "open the cal"
      flash = (ListenTurn.draftNotice, DispatchWorkItem {})
    case .answerTopLeft, .answerTopRight, .answerBottomLeft, .answerBottomRight, .calloutCorner, .replyShort:
      state = .done
    case .replyQuestion:
      state = .idle
      override = "In Safari or in Chrome?"
    case .confirmNote:
      state = .waiting
      override = "Press \u{201c}Send\u{201d} in Mail"
    case .thinking:
      state = .thinking
      transcript = "Open Calendar"
      expanded = true
    case .pointing, .pointingRight:
      state = .working
      pointing = "Search is here"
    case .needsClick:
      state = .waiting
      override = "Approve sending to Sam on this Mac"
    case .escape:
      state = .working
      hinting = DispatchWorkItem {}
    }
    badge.chevron = !(look == .pointing || look == .pointingRight)
    // Draw what render() shows, without the timers or windows it would start.
    let flying = look == .pointing || look == .pointingRight
    if flying { pointing = "Search is here" }
    var input = CompanionLine.Inputs()
    input.state = state
    input.notice = flash?.text
    input.override = override
    input.voiceNotice = voiceNotice
    input.listening = listening
    input.mic = micStatus
    input.transcript = transcript
    input.pointing = flying ? pointing : nil
    input.escapeHint = hinting != nil
    input.stopped = stopped
    input.voiceReady = voiceReady
    input.talk = talk
    input.speaking = speakingLine || look == .replyPaused
    line = CompanionLine.make(input)
    status.stringValue = line.title
    detail.stringValue = line.detail
    nextLine.stringValue = line.next ?? ""
    keys.trailing = line.detail
    keys.lit = line.keys > 0 ? 1 : 0
    glass.warn = line.tone == .warn
    layoutStatus()
    updateInput()
    badge.look = Self.renderMotion(look)
    speechWave.show(at: (listening || look == .replySpeaking) && look != .reduced ? time : nil)
    if inputs[look] != nil {
      micDisc.reduced = look == .reduced
      micDisc.level = 0.62 + 0.36 * sin(time * 18)
      micDisc.advance(time > 0 ? time : 0.7)
      var pulse = MarkMotion(reduceMotion: look == .reduced)
      pulse.set(listening ? .listening : .rest, reduceMotion: look == .reduced)
      pulse.hear(micDisc.hearing ? Double(micDisc.level) : 0)
      for _ in 0..<30 { pulse.step(1.0 / 60) }
      badge.look = pulse.look
    }
    if [.listeningQuiet, .listening, .listeningLoud].contains(look) {
      micDisc.level = look == .listeningQuiet ? 0.2 : look == .listening ? 0.6 : 1
    }
    if look == .confirmNote { return renderConfirm(dark: dark, appearance: appearance) }
    if let corner = look.answer {
      return renderAnswer(at: corner, dark: dark, appearance: appearance, text: look.reply)
    }
    if look == .calloutCorner { return renderCalloutCorner(dark: dark, appearance: appearance, font: font) }

    let canvas = CGSize(width: max(860, panel.frame.width + 80), height: 440)
    let scale: CGFloat = 2
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(canvas.width * scale),
                               pixelsHigh: Int(canvas.height * scale), bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0,
                               bitsPerPixel: 0)!
    rep.size = canvas
    let context = NSGraphicsContext(bitmapImageRep: rep)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    let ctx = context.cgContext
    let bounds = CGRect(origin: .zero, size: canvas)
    appearance.performAsCurrentDrawingAppearance {
      // A stand-in desktop and one window with a Search button.
      NSGradient(colors: dark ? [PersiPalette.rgb(0x1B2233), PersiPalette.rgb(0x3A3550)]
                              : [PersiPalette.rgb(0x9DB0C8), PersiPalette.rgb(0xE9D9C6)])?.draw(in: bounds, angle: 90)
      let window = CGRect(x: look == .pointingRight ? 20 : 150, y: 40, width: 600, height: 280)
      let frame = NSBezierPath(roundedRect: window, xRadius: 12, yRadius: 12)
      (dark ? PersiPalette.rgb(0x1D1C23) : PersiPalette.rgb(0xFBFBFD)).setFill()
      frame.fill()
      (dark ? PersiPalette.rgb(0x2F2D37) : PersiPalette.rgb(0xE2E0E8)).setStroke()
      frame.stroke()
      let ink = dark ? PersiPalette.rgb(0xECEBF3) : PersiPalette.rgb(0x24222D)
      NSAttributedString(string: "Guides", attributes: [.font: NSFont.systemFont(ofSize: 15, weight: .semibold),
                                                      .foregroundColor: ink])
        .draw(at: CGPoint(x: window.minX + 24, y: window.maxY - 46))
      for row in 0..<3 {
        (dark ? PersiPalette.rgb(0x2A2931) : PersiPalette.rgb(0xEDECF1)).setFill()
        NSBezierPath(roundedRect: CGRect(x: window.minX + 24, y: window.maxY - 100 - CGFloat(row) * 22,
                                         width: 420 - CGFloat(row) * 60, height: 9), xRadius: 4, yRadius: 4).fill()
      }
    }
    let search = CGRect(x: look == .pointingRight ? 26 : 600, y: 262, width: 72, height: 28)
    appearance.performAsCurrentDrawingAppearance {
      if look == .pointingRight {
        // A target at the window's left edge, so the pointer has no room on its left.
      }
      PersiPalette.rgb(0x3D6F9D).setFill()
      NSBezierPath(roundedRect: search, xRadius: 7, yRadius: 7).fill()
      let label = NSAttributedString(string: "Search", attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .medium),
                                                                   .foregroundColor: NSColor.white])
      let size = label.size()
      label.draw(at: CGPoint(x: search.midX - size.width / 2, y: search.midY - size.height / 2))
    }
    // The pill, as laid out for this state, at the top centre.
    let pillOrigin = CGPoint(x: round((canvas.width - panel.frame.width) / 2), y: canvas.height - panel.frame.height - 10)
    root.appearance = appearance
    let pill = root.bitmapImageRepForCachingDisplay(in: root.bounds)!
    root.cacheDisplay(in: root.bounds, to: pill)
    pill.draw(in: CGRect(origin: pillOrigin, size: root.bounds.size), from: .zero, operation: .sourceOver,
              fraction: 1, respectFlipped: true, hints: nil)
    // The pointer parks beside the target and the ink rings it, with its callout.
    if flying {
      let pointerScale = CompanionFlight.parkedScale
      let rest = CompanionFlight.park(target: search, scale: pointerScale, in: bounds.insetBy(dx: 4, dy: 4))
      let pose = PersiArt.Pose(scale: pointerScale, mirrored: rest.mirrored, orbitOpacity: 1, planetAngle: -0.25)
      let view = InkView(frame: bounds)
      view.appearance = appearance
      let item = InkGeometry.Mark(kind: .point, rect: CGRect(x: search.midX - 9, y: search.midY - 9, width: 18, height: 18),
                                  from: CGPoint(x: search.midX, y: search.midY), to: CGPoint(x: search.midX, y: search.midY),
                                  label: "Search is here. Click it when you are ready.")
      view.append(item, scale: scale, reduceMotion: true, control: search, textScale: font,
                  avoiding: [CompanionFlight.footprintFrame(centre: rest.centre, scale: pointerScale),
                             CGRect(origin: pillOrigin, size: panel.frame.size)])
      view.layer?.render(in: ctx)
      ctx.saveGState()
      ctx.translateBy(x: 0, y: canvas.height)
      ctx.scaleBy(x: 1, y: -1)
      PersiArt.character(ctx, centre: CGPoint(x: rest.centre.x, y: canvas.height - rest.centre.y), pose: pose,
                         appearance: appearance)
      ctx.restoreGState()
    }
    NSGraphicsContext.restoreGraphicsState()
    precondition(!panel.isVisible && !mark.isVisible && !bubble.isVisible, "Rendering never shows a window")
    return rep
  }

  /// A stand-in display 1280 by 800 with a menu bar and a Dock, the visible frame between them.
  private static let screen = CGRect(x: 0, y: 0, width: 1280, height: 800)
  private static let visible = CGRect(x: 0, y: 70, width: 1280, height: 800 - 70 - 25)

  private func canvas(_ dark: Bool, _ appearance: NSAppearance, draw: (CGContext) -> Void) -> NSBitmapImageRep {
    let size = Self.screen.size
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2),
                               bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    rep.size = size
    let context = NSGraphicsContext(bitmapImageRep: rep)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    appearance.performAsCurrentDrawingAppearance {
      NSGradient(colors: dark ? [PersiPalette.rgb(0x1B2233), PersiPalette.rgb(0x3A3550)]
                              : [PersiPalette.rgb(0x9DB0C8), PersiPalette.rgb(0xE9D9C6)])?.draw(in: Self.screen, angle: 90)
      // Menu bar with a notch, and a Dock: text must keep out of both.
      (dark ? NSColor(white: 0.1, alpha: 0.9) : NSColor(white: 0.97, alpha: 0.85)).setFill()
      CGRect(x: 0, y: Self.screen.maxY - 25, width: Self.screen.width, height: 25).fill()
      NSColor.black.setFill()
      NSBezierPath(roundedRect: CGRect(x: Self.screen.midX - 100, y: Self.screen.maxY - 32, width: 200, height: 40),
                   xRadius: 10, yRadius: 10).fill()
      (dark ? NSColor(white: 0.2, alpha: 0.8) : NSColor(white: 1, alpha: 0.55)).setFill()
      NSBezierPath(roundedRect: CGRect(x: Self.screen.midX - 300, y: 6, width: 600, height: 58), xRadius: 16, yRadius: 16).fill()
    }
    draw(context.cgContext)
    NSGraphicsContext.restoreGraphicsState()
    return rep
  }

  private func drawPill(at frame: CGRect) {
    let pill = root.bitmapImageRepForCachingDisplay(in: root.bounds)!
    root.cacheDisplay(in: root.bounds, to: pill)
    pill.draw(in: frame, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
  }

  /// The pill at a corner of the visible frame with a long answer placed by `replyPlacement`.
  private func renderAnswer(at corner: (x: Double, y: Double), dark: Bool, appearance: NSAppearance,
                            text short: String? = nil) -> NSBitmapImageRep {
    root.appearance = appearance
    bubble.contentView?.appearance = appearance
    let area = Self.visible.insetBy(dx: 8, dy: 8)
    let size = panel.frame.size
    let requested = CGRect(x: area.minX + area.width * corner.x - size.width / 2,
                           y: area.minY + area.height * corner.y - size.height / 2, width: size.width, height: size.height)
    let frame = CompanionPlacement.fit(requested, inside: area, avoiding: [])
    let pill = frame.insetBy(dx: CompanionLayout.halo, dy: CompanionLayout.halo)
    let text = short ?? "Chrome is open on the release notes. The newest entry is from today: search now finds guides by title "
      + "and by the words inside them, results load faster on large projects, and the filter keeps your last choice. "
      + "Say \u{201c}read the next one\u{201d} to hear the entry below it."
    let placed = replyPlacement(text, pill: pill, area: area, avoid: [], keep: nil)
    let view = bubble.contentView!
    view.frame = CGRect(origin: .zero, size: placed.frame.size)
    bubbleText.frame = CGRect(x: 16, y: 12, width: placed.frame.width - 32, height: placed.frame.height - 24)
    let rep = canvas(dark, appearance) { _ in
      drawPill(at: frame)
      let image = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
      view.cacheDisplay(in: view.bounds, to: image)
      image.draw(in: placed.frame, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }
    precondition(area.contains(placed.frame) && !placed.frame.intersects(pill), "the answer stays visible and off the pill")
    precondition(!panel.isVisible && !bubble.isVisible, "Rendering never shows a window")
    return rep
  }

  /// The approval card under the bar, with the line that says what the step does. No window is
  /// ordered, no timer starts and Approve is never armed.
  private func renderConfirm(dark: Bool, appearance: NSAppearance) -> NSBitmapImageRep {
    root.appearance = appearance
    let area = Self.visible.insetBy(dx: 8, dy: 8)
    let size = panel.frame.size
    let frame = CompanionPlacement.fit(
      CGRect(x: area.midX - size.width / 2, y: area.maxY - size.height / 2, width: size.width, height: size.height),
      inside: area, avoiding: [])
    let pill = frame.insetBy(dx: CompanionLayout.halo, dy: CompanionLayout.halo)
    let card = confirmCard(text: "Press \u{201c}Send\u{201d} in Mail", note: "This sends it now.",
                           detail: "Press button \u{201c}Send\u{201d} in Mail")
    card.view.appearance = appearance
    card.countdown.stringValue = CompanionConfirm.countdown(8)
    card.approve.rejected?()
    card.countdown.stringValue = CompanionConfirm.countdown(7)
    let feedback = card.view.subviews.compactMap { $0 as? NSTextField }.first {
      $0.stringValue == "Click Approve again on this Mac."
    }
    precondition(feedback.map { $0.intrinsicContentSize.width <= $0.bounds.width } == true,
                 "A countdown tick must leave the local retry instruction visible")
    let placed = TextLayout.place(TextLayout.Request(
      size: card.view.frame.size, anchor: pill, area: area, prefer: [.below, .above], gap: 12, align: .start)).frame
    let rep = canvas(dark, appearance) { _ in
      drawPill(at: frame)
      // The glass itself needs a window; its tint stands in for it here.
      NSColor(white: dark ? 0.14 : 0.98, alpha: 1).setFill()
      NSBezierPath(roundedRect: placed, xRadius: 16, yRadius: 16).fill()
      for view in card.view.subviews {
        let image = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
        view.cacheDisplay(in: view.bounds, to: image)
        image.draw(in: CGRect(x: placed.minX + view.frame.minX, y: placed.maxY - view.frame.maxY,
                              width: view.frame.width, height: view.frame.height),
                   from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
      }
    }
    precondition(area.contains(placed) && !placed.intersects(pill), "the card stays visible and off the pill")
    precondition(!panel.isVisible && !bubble.isVisible && confirmSurface == nil, "Rendering never shows a window")
    return rep
  }

  /// A callout for a control just under the menu bar at the right edge: it must flip below.
  private func renderCalloutCorner(dark: Bool, appearance: NSAppearance, font: CGFloat) -> NSBitmapImageRep {
    let control = CGRect(x: Self.screen.maxX - 64, y: Self.visible.maxY - 36, width: 52, height: 28)
    return canvas(dark, appearance) { ctx in
      PersiPalette.rgb(0x3D6F9D).setFill()
      NSBezierPath(roundedRect: control, xRadius: 7, yRadius: 7).fill()
      NSAttributedString(string: "Share", attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium),
                                                      .foregroundColor: NSColor.white])
        .draw(at: CGPoint(x: control.minX + 9, y: control.minY + 6))
      let view = InkView(frame: Self.screen)
      view.appearance = appearance
      let item = InkGeometry.Mark(kind: .point, rect: CGRect(x: control.midX - 9, y: control.midY - 9, width: 18, height: 18),
                                  from: CGPoint(x: control.midX, y: control.midY), to: CGPoint(x: control.midX, y: control.midY),
                                  label: "Share is here. It sends this page to the people you pick, and nothing is sent until you choose them.")
      view.append(item, scale: 2, reduceMotion: true, control: control, textScale: font, safe: Self.visible)
      view.layer?.render(in: ctx)
    }
  }
}
#endif
