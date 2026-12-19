import AppKit
import ApplicationServices
import Carbon.HIToolbox

/// Every key and button this helper holds down. Each exit path releases exactly these and never
/// a key the person is holding. Posting and releasing share one lock, so after a stop no new
/// down can slip in behind the release.
/// Round 3, R3-3: event typing as runs of at most 16 UTF-16 units and line breaks, costed before
/// anything posts with the same worst-case formula the desktop uses for the act's reply deadline
/// (`typingBudgetMs` in packages/shared/src/liveAgent/limits.ts; AgentTests compares the
/// constants). The helper stops typing when that budget is spent, so its reply always comes
/// before the desktop gives up on it. Pure; AgentTests covers it.
enum AgentTyping {
  enum Segment: Equatable {
    case run(String)
    case returnKey
    /// A Tab. Costed like a line break, as `typingBudgetMs` counts it, and never posted as Return:
    /// typed text with a Tab is refused before the plan runs (`AgentRules.typedText`).
    case tabKey
  }

  /// LIVE_AGENT_TYPING_RUN_UNITS.
  static let runUnits = 16
  /// LIVE_AGENT_TYPING_RUN_MS: one run after the first, at worst (tap wait, settle, events).
  static let runMs = 400 + 60 + 200 + 300 + 8
  /// Baseline length, initial focus and the first run.
  static let firstRunMs = 508
  /// LIVE_AGENT_TYPING_BREAK_MS: a line break's key press and the tap wait after it.
  static let breakMs = 400 + 60 + 200 + 300 + 20 + 400 + 300
  /// LIVE_AGENT_TYPING_TAIL_MS: the final tap wait after the last run.
  static let tailMs = 400
  /// LIVE_AGENT_MAX_TYPING_MS: longer text is refused before any of it posts.
  static let maxTypingMs = 60_000
  static let deadlineReason = "typing_deadline"
  static let tooLongReason = "text_too_long"

  /// A line break: LF, CR LF or a bare CR. Each is a Return and moves focus like one.
  static func isLineBreak(_ character: Character) -> Bool {
    character == "\n" || character == "\r\n" || character == "\r"
  }

  /// The runs, line breaks and Tabs `type` posts, in order. Each ends the run before it.
  static func plan(_ text: String) -> [Segment] {
    var segments: [Segment] = []
    var run = ""
    for character in text {
      if isLineBreak(character) || character == "\t" {
        if !run.isEmpty { segments.append(.run(run)) }
        run = ""
        segments.append(character == "\t" ? .tabKey : .returnKey)
        continue
      }
      if !run.isEmpty, run.utf16.count + String(character).utf16.count > runUnits {
        segments.append(.run(run))
        run = ""
      }
      run.append(character)
    }
    if !run.isEmpty { segments.append(.run(run)) }
    return segments
  }

  /// The worst-case time of the plan, as `typingBudgetMs` computes it for the same text.
  static func budgetMs(_ plan: [Segment]) -> Int {
    var total = 0
    var sent = false
    for segment in plan {
      switch segment {
      case .run: total += sent ? runMs : firstRunMs
      case .returnKey, .tabKey: total += breakMs
      }
      sent = true
    }
    return total + tailMs
  }

  /// Refused before any event when the plan's worst case passes the shared bound.
  static func admit(_ plan: [Segment]) -> String? {
    budgetMs(plan) > maxTypingMs ? tooLongReason : nil
  }

  /// The typing loop's deadline: the budget less the final tap wait that follows it. Past it,
  /// the next run or line break is not posted.
  static func overdue(elapsed seconds: TimeInterval, plan: [Segment]) -> Bool {
    seconds * 1000 > Double(budgetMs(plan) - tailMs)
  }
}

/// The event plan of a `drag` or `draw`, the Swift twin of `dragPlan`, `drawPlan` and
/// `stopRelease` in packages/shared/src/liveAgent/strokes.ts (t83 contract, sections 3.1, 3.2 and
/// 5.1). Points are frame pixels; times are ms from the first event. AgentTests checks the plan's
/// time, event count and downs against the shared `gesturePlans` rows. Pure.
enum AgentGesture {
  enum Kind: String { case move, down, drag, up }

  struct Event: Equatable {
    let t: Double
    let kind: Kind
    let x: Double
    let y: Double
  }

  struct Plan: Equatable {
    let events: [Event]
    /// The whole plan, rounded up to a millisecond.
    let ms: Int
    var downs: Int { events.filter { $0.kind == .down }.count }
  }

  /// Where the button goes up when a gesture stops after `posted` events: Esc first for a drag,
  /// then its start; the last posted point for a draw. Nil when no button is down then.
  struct Release: Equatable {
    let escape: Bool
    let x: Double
    let y: Double
  }

  static let stepMs = 1000 / Double(AgentWire.gestureHz)

  private static func dist(_ a: CGPoint, _ b: CGPoint) -> Double {
    let dx = Double(b.x - a.x), dy = Double(b.y - a.y)
    return (dx * dx + dy * dy).squareRoot()
  }

  /// JavaScript's `Math.round` (half up), so both sides round a point the same way.
  private static func jsRound(_ value: Double) -> Double { (value + 0.5).rounded(.down) }
  private static func round1(_ value: Double) -> Double { jsRound(value * 10) / 10 }
  private static func clamp(_ value: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, value)) }

  static func length(_ poly: [CGPoint]) -> Double {
    var total = 0.0
    for index in poly.indices.dropFirst() { total += dist(poly[index - 1], poly[index]) }
    return total
  }

  static func extent(_ poly: [CGPoint]) -> Double {
    guard let first = poly.first else { return 0 }
    var x0 = first.x, y0 = first.y, x1 = first.x, y1 = first.y
    for p in poly {
      if p.x < x0 { x0 = p.x }
      if p.y < y0 { y0 = p.y }
      if p.x > x1 { x1 = p.x }
      if p.y > y1 { y1 = p.y }
    }
    return Double(max(x1 - x0, y1 - y0))
  }

  /// `checkStrokes`: 1 to 64 strokes, at most 4000 points, each at least 8 px long and wide/tall.
  static func strokesRefusal(_ strokes: [[AgentPoint]]) -> String? {
    guard (1...AgentWire.maxStrokes).contains(strokes.count) else { return "bad_request" }
    var points = 0
    for stroke in strokes {
      points += stroke.count
      let poly = stroke.map { CGPoint(x: $0.x, y: $0.y) }
      if stroke.count < 2 || length(poly) < Double(AgentWire.minStrokePx)
          || extent(poly) < Double(AgentWire.minStrokePx) {
        return "use_click"
      }
    }
    return points > AgentWire.maxStrokePoints ? "bad_request" : nil
  }

  /// One event's point along `poly` per step: eased over `easeMs` at both ends, even between.
  static func timedPath(_ poly: [CGPoint], speed: Double, easeMs: Double) -> [CGPoint] {
    guard let first = poly.first else { return [] }
    let full = speed / Double(AgentWire.gestureHz)
    let total = length(poly)
    let ramp = max(1, jsRound(easeMs / stepMs))
    var steps: [Double] = []
    var done = 0.0
    for k in 0..<100_000 {
      let up = min(1, Double(k + 1) / ramp)
      let left = total - done
      let down = min(1, (left / full).rounded(.up) / ramp)
      let step = min(left, full * max(0.25, min(up, down)))
      if step <= 1e-6 { break }
      steps.append(step)
      done += step
    }
    var out: [CGPoint] = []
    var segment = 1
    var pos = first
    for step in steps {
      var need = step
      while segment < poly.count {
        let b = poly[segment]
        let d = dist(pos, b)
        if d >= need {
          pos = CGPoint(x: Double(pos.x) + Double(b.x - pos.x) * need / d, y: Double(pos.y) + Double(b.y - pos.y) * need / d)
          break
        }
        need -= d
        pos = b
        segment += 1
      }
      out.append(CGPoint(x: round1(Double(pos.x)), y: round1(Double(pos.y))))
    }
    return out
  }

  private static func finish(_ events: [Event], _ t: Double) -> Plan {
    Plan(events: events, ms: Int((t - 1e-9).rounded(.up)))
  }

  /// `drawPlan`: per stroke a move with the button up (2400 px/s from the last stroke), 30 ms
  /// still, the down, dragged events at `speed`, 20 ms still, the up.
  static func drawPlan(_ strokes: [[AgentPoint]], speed: Int) -> Plan {
    let pace = clamp(Double(speed), Double(AgentWire.minDrawSpeed), Double(AgentWire.maxDrawSpeed))
    var events: [Event] = []
    var t = 0.0
    var pen: CGPoint?
    for stroke in strokes {
      guard let first = stroke.first.map({ CGPoint(x: $0.x, y: $0.y) }) else { continue }
      if let from = pen {
        for p in timedPath([from, first], speed: Double(AgentWire.travelSpeed), easeMs: 0) {
          t += stepMs
          events.append(Event(t: t, kind: .move, x: p.x, y: p.y))
        }
      } else {
        events.append(Event(t: t, kind: .move, x: first.x, y: first.y))
      }
      t += Double(AgentWire.strokeDownMs)
      events.append(Event(t: t, kind: .down, x: first.x, y: first.y))
      for p in timedPath(stroke.map { CGPoint(x: $0.x, y: $0.y) }, speed: pace, easeMs: Double(AgentWire.gestureEaseMs)) {
        t += stepMs
        events.append(Event(t: t, kind: .drag, x: p.x, y: p.y))
      }
      t += Double(AgentWire.strokeUpMs)
      let last = events[events.count - 1]
      events.append(Event(t: t, kind: .up, x: last.x, y: last.y))
      pen = CGPoint(x: last.x, y: last.y)
    }
    return finish(events, t)
  }

  /// `dragPlan`: a move to the start, 30 ms still, the down, `holdMs` still, a 6 px nudge, even
  /// dragged events through `via` to the end, 120 ms still over the target, the up there.
  static func dragPlan(_ drag: AgentDrag) -> Plan {
    let a = CGPoint(x: drag.x1, y: drag.y1)
    let b = CGPoint(x: drag.x2, y: drag.y2)
    var events = [Event(t: 0, kind: .move, x: a.x, y: a.y)]
    var t = Double(AgentWire.strokeDownMs)
    events.append(Event(t: t, kind: .down, x: a.x, y: a.y))
    t += clamp(Double(drag.holdMs), 0, Double(AgentWire.maxDragHoldMs))
    let next = drag.via.first.map { CGPoint(x: $0.x, y: $0.y) } ?? b
    let gap = dist(a, next)
    let d = gap == 0 ? 1 : gap
    let nudge = CGPoint(x: round1(Double(a.x) + Double(next.x - a.x) / d * Double(AgentWire.dragNudgePx)),
                        y: round1(Double(a.y) + Double(next.y - a.y) / d * Double(AgentWire.dragNudgePx)))
    events.append(Event(t: t, kind: .drag, x: nudge.x, y: nudge.y))
    let path = [nudge] + drag.via.map { CGPoint(x: $0.x, y: $0.y) } + [b]
    let total = length(path)
    let speed = drag.ms.map { clamp(total / (Double($0) / 1000), Double(AgentWire.minDrawSpeed), Double(AgentWire.maxDrawSpeed)) }
      ?? Double(AgentWire.dragSpeed)
    for p in timedPath(path, speed: speed, easeMs: Double(AgentWire.gestureEaseMs)) {
      t += stepMs
      events.append(Event(t: t, kind: .drag, x: p.x, y: p.y))
    }
    let still = max(2, Int(jsRound(Double(AgentWire.dragEndMs) / stepMs)))
    for _ in 0..<still {
      t += stepMs
      events.append(Event(t: t, kind: .drag, x: b.x, y: b.y))
    }
    events.append(Event(t: t, kind: .up, x: b.x, y: b.y))
    return finish(events, t)
  }

  /// `stopRelease`: where the button goes up after `posted` events, or nil when none is down.
  static func stopRelease(drag: Bool, _ plan: Plan, posted: Int) -> Release? {
    let sent = plan.events.prefix(max(0, min(posted, plan.events.count)))
    var down: Event?
    for event in sent {
      if event.kind == .down { down = event } else if event.kind == .up { down = nil }
    }
    guard let down, let last = sent.last else { return nil }
    return drag ? Release(escape: true, x: down.x, y: down.y) : Release(escape: false, x: last.x, y: last.y)
  }

  /// The box around every frame point of a gesture, in frame pixels.
  static func box(_ points: [AgentPoint]) -> CGRect {
    guard let first = points.first else { return .null }
    var x0 = first.x, y0 = first.y, x1 = first.x, y1 = first.y
    for p in points {
      x0 = min(x0, p.x); y0 = min(y0, p.y); x1 = max(x1, p.x); y1 = max(y1, p.y)
    }
    return CGRect(x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1)
  }
}

/// Window places for `place`, the twin of windowSlots.ts: slot fractions, the goal frame in global
/// points of a visible area, and the whole-set check. Pure; AgentTests covers it.
enum AgentWindowSlots {
  static let fractions: [String: (Double, Double, Double, Double)] = [
    "fill": (0, 0, 1, 1), "left": (0, 0, 1 / 2, 1), "right": (1 / 2, 0, 1 / 2, 1), "top": (0, 0, 1, 1 / 2),
    "bottom": (0, 1 / 2, 1, 1 / 2), "top-left": (0, 0, 1 / 2, 1 / 2), "top-right": (1 / 2, 0, 1 / 2, 1 / 2),
    "bottom-left": (0, 1 / 2, 1 / 2, 1 / 2), "bottom-right": (1 / 2, 1 / 2, 1 / 2, 1 / 2),
    "left-third": (0, 0, 1 / 3, 1), "middle-third": (1 / 3, 0, 1 / 3, 1), "right-third": (2 / 3, 0, 1 / 3, 1),
    "left-two-thirds": (0, 0, 2 / 3, 1), "right-two-thirds": (1 / 3, 0, 2 / 3, 1), "top-third": (0, 0, 1, 1 / 3),
    "bottom-third": (0, 2 / 3, 1, 1 / 3), "center": (1 / 8, 1 / 8, 3 / 4, 3 / 4),
  ]
  /// In the order of `WINDOW_SLOTS`.
  static let names = ["fill", "left", "right", "top", "bottom", "top-left", "top-right", "bottom-left",
                      "bottom-right", "left-third", "middle-third", "right-third", "left-two-thirds",
                      "right-two-thirds", "top-third", "bottom-third", "center"]

  static func isPercent(x: Int, y: Int, w: Int, h: Int) -> Bool {
    let whole = { (n: Int) in (0...100).contains(n) }
    return whole(x) && whole(y) && whole(w) && whole(h) && w >= AgentWire.minPlacePercent
      && h >= AgentWire.minPlacePercent && x + w <= 100 && y + h <= 100
  }

  static func fractions(_ slot: AgentWindowSlot) -> (Double, Double, Double, Double)? {
    switch slot {
    case .same: return nil
    case .named(let name): return fractions[name]
    case .percent(let x, let y, let w, let h): return (Double(x) / 100, Double(y) / 100, Double(w) / 100, Double(h) / 100)
    }
  }

  /// `slotRect`: edges floored from the same fractions, so neighbours meet exactly.
  static func rect(_ f: (Double, Double, Double, Double), in area: CGRect) -> CGRect {
    let edge = { (start: CGFloat, size: CGFloat, a: Double) in Double(start) + (Double(size) * a + 1e-9).rounded(.down) }
    let x0 = edge(area.minX, area.width, f.0)
    let y0 = edge(area.minY, area.height, f.1)
    let x1 = f.0 + f.2 >= 1 - 1e-9 ? Double(area.maxX) : edge(area.minX, area.width, f.0 + f.2)
    let y1 = f.1 + f.3 >= 1 - 1e-9 ? Double(area.maxY) : edge(area.minY, area.height, f.1 + f.3)
    return CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0)
  }

  /// A window's place as fractions of one visible area, for `same` on another display.
  static func keep(_ frame: CGRect, from area: CGRect) -> (Double, Double, Double, Double) {
    let w = Double(max(1, area.width)), h = Double(max(1, area.height))
    let fx = min(1, max(0, Double(frame.minX - area.minX) / w))
    let fy = min(1, max(0, Double(frame.minY - area.minY) / h))
    let fw = min(1 - fx, max(0.1, Double(frame.width) / w))
    let fh = min(1 - fy, max(0.1, Double(frame.height) / h))
    return (fx, fy, fw, fh)
  }

  /// `checkPlacement`: 1 to 4 windows, no window twice, `same` only with another display, and no
  /// two windows on one display overlapping. A machine reason, or nil.
  static func checkPlacement(_ targets: [AgentPlaceTarget]) -> String? {
    guard (1...AgentWire.maxPlace).contains(targets.count) else { return "layout_windows" }
    var seen: [String: [String?]] = [:]
    for target in targets {
      if target.slot == .same && target.display == .same { return "layout_windows" }
      let app = target.bundleId.lowercased()
      let title = target.title?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      let titles = seen[app] ?? []
      if titles.contains(where: { $0 == nil || title == nil || $0 == title }) { return "layout_windows" }
      seen[app] = titles + [title]
    }
    for i in targets.indices {
      for j in targets.indices where j > i {
        let a = targets[i], b = targets[j]
        guard a.display == b.display, let fa = fractions(a.slot), let fb = fractions(b.slot) else { continue }
        let e = 1e-9
        if fa.0 < fb.0 + fb.2 - e && fb.0 < fa.0 + fa.2 - e && fa.1 < fb.1 + fb.3 - e && fb.1 < fa.1 + fa.3 - e {
          return "layout_overlap"
        }
      }
    }
    return nil
  }

  /// Displays in `display N` order: left to right by the left edge, then top to bottom.
  static func ordered(_ displays: [CGRect]) -> [Int] {
    displays.indices.sorted { a, b in
      displays[a].minX != displays[b].minX ? displays[a].minX < displays[b].minX : displays[a].minY < displays[b].minY
    }
  }

  /// The index into `displays` a target goes to: its own (`current`), the main one (index 0), the
  /// next in `display N` order, or the Nth. Nil for a display that is not there.
  static func display(_ choice: AgentPlaceDisplay, current: Int, displays: [CGRect]) -> Int? {
    guard displays.indices.contains(current) else { return nil }
    let order = ordered(displays)
    switch choice {
    case .same: return current
    case .main: return 0
    case .other:
      guard displays.count > 1, let at = order.firstIndex(of: current) else { return nil }
      return order[(at + 1) % order.count]
    case .index(let n): return order.indices.contains(n - 1) ? order[n - 1] : nil
    }
  }

  enum Write: Equatable { case size, position }

  /// Size, position, size on one display. To another display position, size, position, so the
  /// size is never clamped by the display the window leaves.
  static func writes(movesDisplay: Bool) -> [Write] {
    movesDisplay ? [.position, .size, .position] : [.size, .position, .size]
  }

  /// A clamped window still counts when it lies inside its slot and covers at least 90 % of it.
  static func clampedFits(_ frame: CGRect, goal: CGRect) -> Bool {
    let inside = goal.insetBy(dx: -2, dy: -2).contains(frame)
    let cover = frame.intersection(goal)
    guard inside, !cover.isNull, goal.width > 0, goal.height > 0 else { return false }
    return cover.width * cover.height >= 0.9 * goal.width * goal.height
  }
}

/// Posts one drag or draw plan through a ledger (t83 contract, 5.1). Every down is recorded with
/// the ups a stop must post: for a drag Esc, a move back and the up at its start, so a stopped
/// drag never drops at its target; for a draw the up follows each posted point, so a stopped
/// stroke ends where it was, never at the live pointer. Nothing here reads the screen or AX: the
/// hooks do, and AgentTests drives it with a fake ledger and clock.
struct AgentGestureRun {
  struct Hooks {
    /// The stop latch, the act's generation, takeover and secure input; read before every event.
    var live: () -> Bool = { true }
    /// The front app and window are still the observed ones; read every few events.
    var steady: () -> Bool = { true }
    /// Why the button may not go down at this stroke's start (frame pixels), or nil.
    var beforeDown: (_ stroke: Int, _ x: Double, _ y: Double) -> String? = { _, _, _ in nil }
    /// Read before every up at its point (frame pixels): a drag's drop, or the end of a draw's
    /// stroke. Nil lets go there; a reason backs out to the stroke's start and lets go there,
    /// so nothing is dropped where the check failed.
    var beforeUp: (_ stroke: Int, _ x: Double, _ y: Double) -> String? = { _, _, _ in nil }
    /// One-app sharing: true once the shared app is no longer in front or has quit. Stored with
    /// each down and read under the ledger's lock, so it never reads the screen or Accessibility.
    /// Then a stop releases only what is held, where the pointer is: no Esc and no move back, which
    /// would land in the app now in front. Nil without one-app sharing.
    var outside: (() -> Bool)? = nil
    /// One-app sharing: the shared app owns this point (frame pixels). A refused up backs out to
    /// the stroke's start only when it does; else it releases only what is held.
    var owns: (_ x: Double, _ y: Double) -> Bool = { _, _ in true }
    /// Frame pixels to global points.
    var point: (_ x: Double, _ y: Double) -> CGPoint = { CGPoint(x: $0, y: $1) }
    /// Builds one mouse event at a global point; nil is an error that lets go.
    var make: (CGEventType, CGPoint, CGMouseButton) -> CGEvent? = { type, point, button in
      CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button)
    }
    /// Tags an event for the takeover tap; called before it posts.
    var tag: (CGEvent) -> Bool = { _ in true }
    /// After each posted event.
    var posted: (CGEvent, AgentGesture.Kind) -> Void = { _, _ in }
    var now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    var sleep: (TimeInterval) -> Void = { if $0 > 0 { usleep(useconds_t(min($0, 1) * 1_000_000)) } }
  }

  let drag: Bool
  let plan: AgentGesture.Plan
  let button: AgentButton
  /// Modifier keys held for a drag only: shift and alt.
  let mods: [String]
  let ledger: AgentInputLedger
  var hooks = Hooks()
  /// How many events of the plan posted, for the stop rule and tests.
  private(set) var count = 0
  /// Whether the button is down, and where the current stroke went down (frame pixels).
  private var down = false
  private var strokeStart: (x: Double, y: Double)?

  static let steadyEvery = 6
  /// The longest single sleep between two events. A hold of up to 3 s waits in slices this long
  /// and reads `live` after each, so Stop, a cancel or secure input lets go within one slice.
  static let sleepSlice: TimeInterval = 0.02
  static let midDrag = "released_mid_drag"
  static let dropChanged = "drop_target_changed"

  init(drag: Bool, plan: AgentGesture.Plan, button: AgentButton, mods: [String], ledger: AgentInputLedger,
       hooks: Hooks = Hooks()) {
    self.drag = drag
    self.plan = plan
    self.button = button
    self.mods = mods
    self.ledger = ledger
    self.hooks = hooks
  }

  private var flags: CGEventFlags {
    var flags: CGEventFlags = []
    if mods.contains("shift") { flags.insert(.maskShift) }
    if mods.contains("alt") { flags.insert(.maskAlternate) }
    return flags
  }

  private static func dragType(_ button: AgentButton) -> CGEventType {
    switch button {
    case .left: return .leftMouseDragged
    case .right: return .rightMouseDragged
    case .middle: return .otherMouseDragged
    }
  }

  func mouse(_ type: CGEventType, _ x: Double, _ y: Double) -> CGEvent? {
    let event = hooks.make(type, hooks.point(x, y), LiveInput.cgButton(button))
    if type != .mouseMoved { event?.setIntegerValueField(.mouseEventClickState, value: 1) }
    if !flags.isEmpty { event?.flags = flags }
    // No tag here: `hooks.tag` stamps an event before it posts, and the field keeps only its first
    // value. A stored up the ledger posts on a stop gets the bare tag there.
    return event
  }

  /// The ups a stop posts for a down at this point: see the type's comment.
  func stopUps(_ x: Double, _ y: Double) -> [CGEvent]? {
    guard let up = mouse(LiveInput.upType(button), x, y) else { return nil }
    guard drag else { return [up] }
    guard let back = mouse(Self.dragType(button), x, y),
          let escDown = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(kVK_Escape), keyDown: true),
          let escUp = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(kVK_Escape), keyDown: false)
    else { return nil }
    for event in [escDown, escUp] { event.setIntegerValueField(.eventSourceUserData, value: LiveInput.tag(0)) }
    return [escDown, escUp, back, up]
  }

  private func modifierEvents() -> [(code: CGKeyCode, down: CGEvent, up: CGEvent)]? {
    var out: [(CGKeyCode, CGEvent, CGEvent)] = []
    var held: CGEventFlags = []
    for name in ["shift", "alt"] where mods.contains(name) {
      guard let modifier = AgentKeys.modifiers[name],
            let down = CGEvent(keyboardEventSource: nil, virtualKey: modifier.code, keyDown: true),
            let up = CGEvent(keyboardEventSource: nil, virtualKey: modifier.code, keyDown: false) else { return nil }
      held.insert(modifier.flag)
      down.flags = held
      up.flags = []
      out.append((modifier.code, down, up))
    }
    return out
  }

  /// Lets go now, through the ledger's stored ups, and reports the act as uncertain. With one app
  /// shared and in front but no longer owning the stroke's start, the stored Esc still goes to
  /// that app, then only the button's up where the pointer is: no move back to the start.
  private func abort() -> (String, String?) {
    if hooks.outside != nil, down, let start = strokeStart, hooks.outside?() != true, !hooks.owns(start.x, start.y) {
      _ = ledger.releaseAll(tries: 3, pause: 0.02, own: true, escape: true)
    } else {
      _ = ledger.releaseAll(tries: 3, pause: 0.02)
    }
    return ("unknown_effect", Self.midDrag)
  }

  private mutating func send(_ event: CGEvent, _ kind: AgentGesture.Kind, down: AgentInputLedger.Entry? = nil,
                             ups: [CGEvent]? = nil, up: AgentInputLedger.Entry? = nil,
                             follow: AgentInputLedger.Entry? = nil, outside: (() -> Bool)? = nil) -> Bool {
    guard ledger.post(event, down: down, ups: ups, up: up, follow: follow, outside: outside, stamp: hooks.tag,
                      allowed: hooks.live) else {
      return false
    }
    hooks.posted(event, kind)
    return true
  }

  /// Waits until `target` on the hooks' clock in slices of at most `sleepSlice`. False as soon as
  /// `live` turns false, so the caller lets go at once.
  private func wait(until target: TimeInterval) -> Bool {
    while true {
      let left = target - hooks.now()
      if left <= 0 { return true }
      hooks.sleep(min(left, Self.sleepSlice))
      if !hooks.live() { return false }
    }
  }

  /// Posts the plan. Outcomes: done; refused before any button went down; stopped with nothing
  /// held; or unknown_effect `released_mid_drag` / `drop_target_changed` after letting go.
  mutating func run() -> (String, String?) {
    let entry = AgentInputLedger.Entry.button(button)
    guard let modifiers = modifierEvents() else { return ("refused", "event_failed") }
    down = false
    strokeStart = nil
    var stroke = 0
    var anyDown = false
    var began = hooks.now()
    for (index, event) in plan.events.enumerated() {
      guard wait(until: began + event.t / 1000), hooks.live() else { return down ? abort() : ("stopped", nil) }
      if down, index % Self.steadyEvery == 0, !hooks.steady() { return abort() }
      switch event.kind {
      case .move:
        guard let move = mouse(.mouseMoved, event.x, event.y) else { return down ? abort() : ("refused", "event_failed") }
        // A moved event carries no button; the flags of a held modifier still go with it.
        guard send(move, .move) else { return down ? abort() : ("stopped", nil) }
      case .down:
        let checkStart = hooks.now()
        if let reason = hooks.beforeDown(stroke, event.x, event.y) {
          // A later stroke of a drawing: the earlier strokes landed, so the effect is uncertain.
          return anyDown ? ("unknown_effect", reason) : (reason == "stale_target" ? ("stale_target", nil) : ("refused", reason))
        }
        let checkElapsed = hooks.now() - checkStart
        if checkElapsed > 0 { began += checkElapsed }
        guard let press = mouse(LiveInput.downType(button), event.x, event.y),
              let ups = stopUps(event.x, event.y) else { return ("refused", "event_failed") }
        if !anyDown {
          for item in modifiers {
            guard ledger.post(item.down, down: .key(item.code), ups: [item.up], outside: hooks.outside, stamp: hooks.tag,
                              allowed: hooks.live) else {
              return ledger.holding.isEmpty ? ("stopped", nil) : abort()
            }
          }
        }
        guard send(press, .down, down: entry, ups: ups, outside: hooks.outside) else {
          return ledger.holding.isEmpty ? ("stopped", nil) : abort()
        }
        strokeStart = (event.x, event.y)
        down = true
        anyDown = true
      case .drag:
        guard let moved = mouse(Self.dragType(button), event.x, event.y) else { return abort() }
        guard send(moved, .drag, follow: drag ? nil : entry) else { return abort() }
      case .up:
        let upCheckStart = hooks.now()
        let upRefusal = hooks.beforeUp(stroke, event.x, event.y)
        // As before a down: the check's own time does not make the next events catch up in a burst.
        let upCheckElapsed = hooks.now() - upCheckStart
        if upCheckElapsed > 0 { began += upCheckElapsed }
        if let reason = upRefusal {
          // The drop or the stroke's end changed under the pointer: go back to where this
          // stroke went down, wait, let go there. A draw's stored up follows the pen back.
          // With one app shared, only while that app is in front and still owns the start.
          // In front without the start: the stored Esc still goes to that app, then only the
          // button's up where the pointer is. Away: only what is held, with no Esc.
          guard let first = strokeStart, hooks.outside?() != true, hooks.owns(first.x, first.y) else {
            _ = ledger.releaseAll(tries: 3, pause: 0.02, own: true, escape: hooks.outside?() == false)
            return ("unknown_effect", reason)
          }
          if let back = mouse(Self.dragType(button), first.x, first.y),
             send(back, .drag, follow: drag ? nil : entry) {
            hooks.sleep(Double(AgentWire.dragEndMs) / 1000)
            if let up = mouse(LiveInput.upType(button), first.x, first.y) {
              _ = send(up, .up, up: entry)
            }
          }
          _ = ledger.releaseAll(tries: 3, pause: 0.02)
          return ("unknown_effect", reason)
        }
        guard let release = mouse(LiveInput.upType(button), event.x, event.y),
              send(release, .up, up: entry) else { return abort() }
        down = false
        stroke += 1
      }
      count = index + 1
    }
    for item in modifiers.reversed() {
      guard send(item.up, .up, up: .key(item.code)) else { return abort() }
    }
    return ("done", nil)
  }
}

final class AgentInputLedger {
  enum Entry: Hashable {
    case key(CGKeyCode)
    case button(AgentButton)

    /// As a stop event names it: `key:55`, `button:left`.
    var label: String {
      switch self {
      case .key(let code): return "key:\(code)"
      case .button(let button): return "button:\(button.rawValue)"
      }
    }
  }

  static let shared = AgentInputLedger()
  private let lock = NSLock()
  /// Each down with the ups built for it before the down posted (round 2, H3). A click has one
  /// up at its point; a drag has Esc, a move back and the up at its start (t83, 5.1). `outside`:
  /// with one app shared, true once that app left the front; a release then posts only the
  /// entry's own up.
  private var held: [(entry: Entry, ups: [CGEvent], outside: (() -> Bool)?)] = []
  /// Where the last mouse event this ledger posted went: where the pointer is held.
  private var pointer: CGPoint?
  let latch: AgentStopLatch
  var poster: (CGEvent) -> Void
  var release: (Entry) -> CGEvent?

  init(latch: AgentStopLatch = .shared, poster: @escaping (CGEvent) -> Void = { $0.post(tap: .cghidEventTap) },
       release: @escaping (Entry) -> CGEvent? = LiveInput.releaseEvent) {
    self.latch = latch
    self.poster = poster
    self.release = release
  }

  var holding: [Entry] {
    lock.lock()
    defer { lock.unlock() }
    return held.map(\.entry)
  }

  /// Posts one event while the stop latch is clear and `allowed` holds; records a down with its
  /// prebuilt ups, clears an up. `follow`: a drawn stroke's dragged event moves the stored up of
  /// that entry to its own point, under the same lock, so a stop ends the stroke where it was
  /// (t83, 5.1). A stored up is shared with the takeover thread. Only its winning release can
  /// stamp or post it, under this lock. A failed stamp leaves the fallback release in the ledger.
  func post(_ event: CGEvent, down: Entry? = nil, releasing upEvent: CGEvent? = nil, ups: [CGEvent]? = nil,
            up: Entry? = nil, follow: Entry? = nil, outside: (() -> Bool)? = nil,
            stamp: (CGEvent) -> Bool = { _ in true }, allowed: () -> Bool = { true }) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if let up, !held.contains(where: { $0.entry == up }) { return false }
    guard !latch.tripped, allowed(), stamp(event) else { return false }
    if let down { held.append((down, ups ?? upEvent.map { [$0] } ?? [], outside)) }
    poster(event)
    if Self.mouseTypes.contains(event.type) { pointer = event.location }
    if let follow, let index = held.lastIndex(where: { $0.entry == follow }) {
      for item in held[index].ups { item.location = event.location }
    }
    if let up, let index = held.lastIndex(where: { $0.entry == up }) { held.remove(at: index) }
    return true
  }

  /// The ups stored for an entry now, for tests and the stop report.
  func storedUps(_ entry: Entry) -> [CGEvent] {
    lock.lock()
    defer { lock.unlock() }
    return held.last(where: { $0.entry == entry })?.ups ?? []
  }

  /// Releases every held entry, newest first, even after a stop: the up built before its down,
  /// or a new one. An entry leaves the ledger only once an up was posted; one that could not be
  /// made stays for the next try. True when nothing stays held.
  @discardableResult func releaseAll(own: Bool = false, escape: Bool = false) -> Bool {
    releaseAllReport(own: own, escape: escape).isEmpty
  }

  static let mouseTypes: Set<CGEventType> = [.mouseMoved, .leftMouseDown, .leftMouseUp, .leftMouseDragged,
                                             .rightMouseDown, .rightMouseUp, .rightMouseDragged,
                                             .otherMouseDown, .otherMouseUp, .otherMouseDragged]

  /// The stored events that only release this entry: a key's own up, or a button's up. Never the
  /// Esc or the move back a drag stores.
  static func ownUps(_ entry: Entry, _ ups: [CGEvent]) -> [CGEvent] {
    ups.filter { event in
      switch entry {
      case .key(let code):
        // A modifier's up can read back as a flags change.
        return [.keyUp, .flagsChanged].contains(event.type)
          && CGKeyCode(event.getIntegerValueField(.keyboardEventKeycode)) == code
      case .button(let button): return event.type == LiveInput.upType(button)
      }
    }
  }

  /// One release pass, as `releaseAll`, returning what stays held from inside the same lock, so a
  /// report of what is down can never describe a different pass. `own`, or an entry whose shared
  /// app left the front: only that entry's own up, a button's where the pointer is now. `escape`
  /// with `own`: a button whose shared app is still in front gets its stored Esc first.
  func releaseAllReport(own: Bool = false, escape: Bool = false) -> [Entry] {
    lock.lock()
    defer { lock.unlock() }
    var kept: [(entry: Entry, ups: [CGEvent], outside: (() -> Bool)?)] = []
    for item in held.reversed() {
      if own || item.outside?() == true {
        if escape, case .button = item.entry, item.outside?() != true {
          for event in item.ups where [.keyDown, .keyUp].contains(event.type)
            && CGKeyCode(event.getIntegerValueField(.keyboardEventKeycode)) == CGKeyCode(kVK_Escape) {
            LiveInput.tagIfUntagged(event)
            poster(event)
          }
        }
        let ups = Self.ownUps(item.entry, item.ups)
        if let event = ups.last {
          if case .button = item.entry, let pointer { event.location = pointer }
          LiveInput.tagIfUntagged(event)
          poster(event)
        } else if let event = release(item.entry) { poster(event) } else { kept.append(item) }
        continue
      }
      if !item.ups.isEmpty {
        // A stored up may have been built untagged, to be stamped at its turn: tag it now, so the
        // tap never takes this helper's release for the person's input. A stamp it has stays.
        for up in item.ups {
          LiveInput.tagIfUntagged(up)
          poster(up)
        }
      } else if let event = release(item.entry) { poster(event) } else { kept.append(item) }
    }
    held = kept.reversed()
    return held.map(\.entry)
  }

  /// `releaseAll` up to `tries` times, `pause` seconds apart, for an exit that gets one chance.
  @discardableResult func releaseAll(tries: Int, pause: TimeInterval, own: Bool = false, escape: Bool = false) -> Bool {
    for attempt in 0..<max(1, tries) {
      // Esc goes with the first pass only: a retry releases what is still held.
      if releaseAll(own: own, escape: escape && attempt == 0) { return true }
      if attempt + 1 < tries, pause > 0 { Thread.sleep(forTimeInterval: pause) }
    }
    return false
  }
}

enum AgentKeys {
  static let named: [String: CGKeyCode] = [
    "return": 36, "enter": 76, "tab": 48, "space": 49, "escape": 53, "delete": 51, "backspace": 51,
    "up": 126, "down": 125, "left": 123, "right": 124, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109,
    "f11": 103, "f12": 111,
  ]
  static let modifiers: [String: (code: CGKeyCode, flag: CGEventFlags)] = [
    "cmd": (55, .maskCommand), "ctrl": (59, .maskControl), "alt": (58, .maskAlternate), "shift": (56, .maskShift),
    "fn": (63, .maskSecondaryFn),
  ]
  /// US positions, used only when the current layout cannot produce a character.
  static let ansi: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13,
    "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25,
    "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38,
    "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "`": 50,
  ]

  typealias Layout = [String: (code: CGKeyCode, shift: Bool)]

  struct Stroke: Equatable {
    let code: CGKeyCode
    let flags: CGEventFlags
    let modifiers: [CGKeyCode]
  }

  /// The characters the current keyboard layout types, without dead keys. Main thread only.
  static func layout() -> Layout {
    guard let source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
          let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return [:] }
    let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
    var result = Layout()
    data.withUnsafeBytes { bytes in
      guard let keyboard = bytes.baseAddress?.assumingMemoryBound(to: UCKeyboardLayout.self) else { return }
      for shift in [false, true] {
        for code in 0..<128 {
          var dead: UInt32 = 0
          var length = 0
          var characters = [UniChar](repeating: 0, count: 4)
          let state = shift ? UInt32((shiftKey >> 8) & 0xff) : 0
          let status = UCKeyTranslate(keyboard, UInt16(code), UInt16(kUCKeyActionDown), state, UInt32(LMGetKbdType()),
                                      OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, characters.count, &length,
                                      &characters)
          guard status == noErr, length == 1 else { continue }
          let text = String(utf16CodeUnits: characters, count: length)
          if result[text] == nil { result[text] = (CGKeyCode(code), shift) }
        }
      }
    }
    return result
  }

  /// Canonical keys (modifiers first) to one stroke with layout-aware virtual keys.
  static func chord(_ keys: [String], layout: Layout) -> Stroke? {
    var flags: CGEventFlags = []
    var held: [CGKeyCode] = []
    var main: String?
    for key in keys {
      if let modifier = modifiers[key] {
        flags.insert(modifier.flag)
        held.append(modifier.code)
      } else {
        guard main == nil else { return nil }
        main = key
      }
    }
    guard let main else {
      // A lone modifier: press and release it.
      guard let last = held.popLast(), let key = keys.last, let modifier = modifiers[key] else { return nil }
      flags.remove(modifier.flag)
      return Stroke(code: last, flags: flags, modifiers: held)
    }
    if let code = named[main] { return Stroke(code: code, flags: flags, modifiers: held) }
    if let typed = layout[main] {
      if typed.shift && !flags.contains(.maskShift) {
        flags.insert(.maskShift)
        held.append(56)
      }
      return Stroke(code: typed.code, flags: flags, modifiers: held)
    }
    if let code = ansi[main] { return Stroke(code: code, flags: flags, modifiers: held) }
    return nil
  }
}

/// What the desktop judged about the element keys and text must go to: the element itself, its
/// facts, and the window it was seen in.
struct AgentExpectedFocus {
  let element: AXUIElement
  let role: String
  let name: String
  let window: UInt32?

  static func observed(in observation: AgentObservation) -> AgentExpectedFocus? {
    guard let element = observation.focusElement, let facts = observation.focused else { return nil }
    return AgentExpectedFocus(element: element, role: facts.role, name: facts.name, window: observation.window)
  }

  func matches(_ current: (facts: AgentFocusFacts, element: AXUIElement), _ ax: AgentAX,
               allowEditor: Bool) -> Bool {
    let exact = CFEqual(current.element, element)
    guard exact || (allowEditor && role == "AXComboBox" && current.facts.role == "AXTextField") else { return false }
    let nested = !exact && LiveElements.covers(current.element, target: element, ax)
    let actualWindow = nested ? LiveElements.windowID(of: current.element, ax) : nil
    return !ax.expired && AgentRules.matchesFocus(now: current.facts, role: role, name: name, exact: exact,
                                                 nested: nested, window: window, actualWindow: actualWindow)
  }
}

/// When an act's first event was posted and when the tap saw its last one pass, on the uptime clock.
struct AgentInputTimes {
  var posted: TimeInterval?
  /// Click down, first wheel event or first insertion, excluding setup.
  var effect: TimeInterval?
  var focusedTarget = false
  var opened: (bundleID: String, pid: pid_t)?
  var acked: TimeInterval?
}

/// Screen coordinates are in points. macOS limits the visible area for the
/// menu bar, Dock and notch. The right half gets an odd remaining point.
enum AgentLayout: String {
  case left, right, fill, pair

  static func quartz(_ frame: CGRect, primaryHeight: CGFloat) -> CGRect {
    CGRect(x: frame.minX, y: primaryHeight - frame.maxY, width: frame.width, height: frame.height)
  }

  func frames(_ area: CGRect) -> [CGRect] {
    let half = area.divided(atDistance: floor(area.width / 2), from: .minXEdge)
    switch self {
    case .left: return [half.slice]
    case .right: return [half.remainder]
    case .fill: return [area]
    case .pair: return [half.slice, half.remainder]
    }
  }

  /// AX can report a new frame a beat before WindowServer. Only a missing
  /// match may settle. A different ID, focus change or Stop ends the wait.
  static func sameWindow(_ expected: UInt32, live: () -> Bool, lookup: () -> UInt32?,
                         pause: () -> Void = { usleep(8_000) }) -> Bool {
    for attempt in 0...12 {
      guard live() else { return false }
      if let id = lookup() { return id == expected && live() }
      if attempt == 12 { break }
      pause()
    }
    return false
  }

  static func matches(_ actual: CGRect, _ target: CGRect) -> Bool {
    abs(actual.minX - target.minX) <= 2 && abs(actual.minY - target.minY) <= 2 &&
      abs(actual.maxX - target.maxX) <= 2 && abs(actual.maxY - target.maxY) <= 2
  }
}

/// Act only: the desktop and the controller already refused Guide. Dry run reports what it
/// would post. One delivery is chosen before the attempt and nothing is retried.
final class LiveInput {
  static let magic: Int64 = 0x5045_5253
  static func isTagged(_ value: Int64) -> Bool { value >> 32 == magic }
  static func tag(_ sequence: UInt32) -> Int64 { magic << 32 | Int64(sequence) }

  /// Sets an event's stamp; true when the event now carries it. A CGEvent keeps the first value
  /// set on `eventSourceUserData`: a later set is ignored (macOS 27.3; t95 run 4). An up built
  /// with the bare tag before its down posted therefore went out unstamped however it was stamped
  /// at posting, so no key press, click or gesture was ever acknowledged by its last event. Only
  /// `stamp` and `tagIfUntagged` set the field on an event this helper posts in order.
  @discardableResult static func stamp(_ event: CGEvent, _ sequence: UInt32) -> Bool {
    event.setIntegerValueField(.eventSourceUserData, value: tag(sequence))
    return event.getIntegerValueField(.eventSourceUserData) == tag(sequence)
  }

  /// The bare tag on an event that carries no tag yet (one built without a tagged source), so a
  /// release the ledger posts is never taken for the person's input. A stamp stays.
  static func tagIfUntagged(_ event: CGEvent) {
    if !isTagged(event.getIntegerValueField(.eventSourceUserData)) { stamp(event, 0) }
  }

  /// A key press's events in posting order: each modifier's down, the key's down and up, then each
  /// modifier's up, the last held lifted first. None carries a stamp yet: `send` sets each as it
  /// posts. Every up is built before the first down posts; a release before its turn carries the
  /// source's bare tag.
  struct PressEvents {
    let modifiers: [(code: CGKeyCode, down: CGEvent, up: CGEvent)]
    let keyDown: CGEvent
    let keyUp: CGEvent

    var posting: [CGEvent] { modifiers.map(\.down) + [keyDown, keyUp] + modifiers.reversed().map(\.up) }
  }

  static func pressEvents(_ stroke: AgentKeys.Stroke, source: () -> CGEventSource?) -> PressEvents? {
    var flags: CGEventFlags = []
    var downs: [(code: CGKeyCode, down: CGEvent, up: CGEvent)] = []
    for code in stroke.modifiers {
      if let flag = AgentKeys.modifiers.values.first(where: { $0.code == code })?.flag { flags.insert(flag) }
      guard let down = CGEvent(keyboardEventSource: source(), virtualKey: code, keyDown: true),
            let up = CGEvent(keyboardEventSource: source(), virtualKey: code, keyDown: false) else { return nil }
      down.flags = flags
      downs.append((code, down, up))
    }
    // Each modifier's up carries the flags still held after it lifts.
    var lifting = flags
    for index in downs.indices.reversed() {
      if let flag = AgentKeys.modifiers.values.first(where: { $0.code == downs[index].code })?.flag {
        lifting.remove(flag)
      }
      downs[index].up.flags = lifting
    }
    guard let keyDown = CGEvent(keyboardEventSource: source(), virtualKey: stroke.code, keyDown: true),
          let keyUp = CGEvent(keyboardEventSource: source(), virtualKey: stroke.code, keyDown: false) else {
      return nil
    }
    keyDown.flags = stroke.flags
    keyUp.flags = stroke.flags
    return PressEvents(modifiers: downs, keyDown: keyDown, keyUp: keyUp)
  }

  /// One run of typed text as a down and an up, neither stamped yet.
  static func typedRunEvents(_ units: [UniChar], source: () -> CGEventSource?) -> (down: CGEvent, up: CGEvent)? {
    guard let down = CGEvent(keyboardEventSource: source(), virtualKey: 0, keyDown: true),
          let up = CGEvent(keyboardEventSource: source(), virtualKey: 0, keyDown: false) else { return nil }
    down.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
    up.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
    return (down, up)
  }

  /// One click's down and up at `point`, neither stamped yet.
  static func clickEvents(_ point: CGPoint, _ button: AgentButton, index: Int,
                          source: () -> CGEventSource?) -> (down: CGEvent, up: CGEvent)? {
    guard let down = CGEvent(mouseEventSource: source(), mouseType: downType(button), mouseCursorPosition: point,
                             mouseButton: cgButton(button)),
          let up = CGEvent(mouseEventSource: source(), mouseType: upType(button), mouseCursorPosition: point,
                           mouseButton: cgButton(button)) else { return nil }
    down.setIntegerValueField(.mouseEventClickState, value: Int64(index))
    up.setIntegerValueField(.mouseEventClickState, value: Int64(index))
    return (down, up)
  }

  let queue = DispatchQueue(label: "persi.agent.input", qos: .userInteractive)
  var acknowledged: () -> UInt32 = { 0 }
  /// Keyboard events the takeover tap received so far. A tap that never hears a key cannot hear
  /// double Esc either. Block all real actions until it hears a key again.
  var keyEvents: () -> AgentTapKeys = { AgentTapKeys() }
  /// The person's input count from the takeover tap (`TakeoverMachine.inputs`).
  var ownerInputs: () -> UInt64 = { 0 }
  var paused: () -> Bool = { false }
  /// A drag or draw holds a button from its first down to its last up: the takeover counts the
  /// person's input as a takeover then, whatever state the desktop sent (t83, 5.2).
  var gestureOpen: (Bool) -> Void = { _ in }
  private let lock = NSLock()
  private var generation = 0
  private var layout: AgentKeys.Layout = [:]
  private var sequence: UInt32 = 0
  private var last: UInt32 = 0
  /// Round 2, C4: whether the act now running tried to post anything (an event or an AX write).
  private var touched = false
  /// Round 2, C4: set after an act whose effect is uncertain; nothing posts until a new request.
  private var latched = false
  /// The tap keyboard count when it failed to hear a posted key.
  private var keyTapBlindAt: UInt64?
  private var running = 0
  private var times = AgentInputTimes()

  private enum Delivery: String {
    case axPress = "ax_press", axFocus = "ax_focus", axInsert = "ax_insert", events
  }

  /// How a run of events ended.
  /// `late`: the typing budget ran out before the next run, so it was not posted.
  private enum Posted { case ok, stopped, changed, failed, late }

  private func locked<T>(_ work: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }

  /// The act now running has tried to post something; read after a cancel.
  var attempted: Bool { locked { touched } }
  /// No input until the person makes a new request.
  var uncertain: Bool { locked { latched } }
  /// Acts handed to the queue and not yet answered.
  var inFlight: Int { locked { running } }
  func clearUncertain() { locked { latched = false } }
  private func touch() { locked { touched = true } }

  /// Round 3: the live check and the "tried to post" mark in one critical section, so a cancel
  /// either sees the mark (and answers uncertain) or this step sees the cancel and never runs.
  private func claim(_ token: Int) -> Bool {
    locked {
      guard generation == token, !paused(), !AgentStopLatch.shared.tripped else { return false }
      touched = true
      let time = now
      if times.posted == nil { times.posted = time }
      times.effect = time
      return true
    }
  }

  static func releaseEvent(_ entry: AgentInputLedger.Entry) -> CGEvent? {
    let source = CGEventSource(stateID: .privateState)
    let event: CGEvent?
    switch entry {
    case .key(let code): event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
    case .button(let button):
      let location = CGEvent(source: nil)?.location ?? .zero
      event = CGEvent(mouseEventSource: source, mouseType: upType(button), mouseCursorPosition: location,
                      mouseButton: cgButton(button))
    }
    event?.setIntegerValueField(.eventSourceUserData, value: tag(0))
    return event
  }

  static func cgButton(_ button: AgentButton) -> CGMouseButton {
    switch button {
    case .left: return .left
    case .right: return .right
    case .middle: return .center
    }
  }

  static func downType(_ button: AgentButton) -> CGEventType {
    switch button {
    case .left: return .leftMouseDown
    case .right: return .rightMouseDown
    case .middle: return .otherMouseDown
    }
  }

  static func upType(_ button: AgentButton) -> CGEventType {
    switch button {
    case .left: return .leftMouseUp
    case .right: return .rightMouseUp
    case .middle: return .otherMouseUp
    }
  }

  func refreshKeyboardLayout() {
    let current = AgentKeys.layout()
    lock.lock()
    layout = current
    lock.unlock()
  }

  /// Every in-flight command stops before its next event.
  func cancelAll() {
    lock.lock()
    generation += 1
    lock.unlock()
  }

  func afterCurrent(_ work: @escaping () -> Void) { queue.async(execute: work) }

  private var token: Int { locked { generation } }

  /// The outcome an act reports, from what its run returned and whether it tried to post. A stop
  /// after anything was tried is uncertain: a click may complete when its button is released.
  static func settle(_ result: (String, String?), attempted: Bool, simulate: Bool) -> (String, String?) {
    guard !simulate, attempted, result.0 == "stopped" else { return result }
    return ("unknown_effect", result.1 ?? "cancelled")
  }

  /// `focus` is what keys and text must still go to, or nil when an earlier step may have moved
  /// focus somewhere this helper cannot name. `approved` is true for the one step a physical
  /// Approve allowed.
  // The serial input queue holds the binding for the whole operation, including rechecks.
  private var restriction: (share: AgentShare, pid: pid_t, app: NSRunningApplication?)?

  private func permitsHit(_ pid: pid_t?) -> Bool {
    guard let restriction else { return true }
    return pid == restriction.pid && restriction.share.admits(pid: restriction.pid)
  }

  func perform(_ command: AgentCommand, observation: AgentObservation, simulate: Bool, share: AgentShare? = nil,
               focus: AgentExpectedFocus?,
               pinned: AgentExpectedFocus?, terminalHost: Bool, approved: Bool,
               completion: @escaping (String, String?, AgentInputTimes) -> Void) {
    let token = self.token
    // The controller hands over one act at a time, so nothing else is running now.
    locked {
      running += 1
      touched = false
    }
    queue.async { [self] in
      restriction = share.map { ($0, observation.pid, NSRunningApplication(processIdentifier: observation.pid)) }
      defer { restriction = nil }
      let blocked = locked { () -> Bool in
        touched = false
        times = AgentInputTimes()
        return latched
      }
      var result = blocked && !simulate ? ("refused", "uncertain_effect")
        : run(command, observation, simulate: simulate, token: token, focus: focus, pinned: pinned, terminalHost: terminalHost,
              approved: approved)
      if !simulate, result.0 == "done", case .focusElement(let n) = command {
        let until = now + 0.16
        if let target = observation.element(n) {
          let expected = AgentExpectedFocus(element: target.element, role: target.role, name: target.name,
                                            window: observation.window)
          while live(token) {
            let ax = AgentAX(budget: 0.3)
            if !SecureInputHold.now().blocksLook, let current = LiveElements.systemFocus(ax),
               current.facts.pid == target.pid, expected.matches(current, ax, allowEditor: true) {
              locked { times.focusedTarget = true }
              break
            }
            if now >= until { break }
            usleep(12_000)
          }
        }
        if !locked({ times.focusedTarget }) { result = ("unknown_effect", "focus_unverified") }
      }
      result = Self.settle(result, attempted: attempted, simulate: simulate)
      if result.0 != "done" && result.0 != "refused" && result.0 != "stale_target",
         !AgentInputLedger.shared.releaseAll(tries: 3, pause: 0.02) {
        // A key or button may still be down: the effect is uncertain and the reason says why.
        result = ("unknown_effect", "release_failed")
      }
      let final = locked { () -> AgentInputTimes in
        if !simulate && result.0 == "unknown_effect" { latched = true }
        running -= 1
        return times
      }
      completion(result.0, result.1, final)
    }
  }

  private func live(_ token: Int) -> Bool {
    guard self.token == token, !paused(), !AgentStopLatch.shared.tripped else { return false }
    return restrictionHolds()
  }

  /// Which check ends a held gesture, or nil while it may go on. Checks run in order and stop at
  /// the first that fails. A one-app share also ends when the chosen app leaves the front or quits.
  static func gestureStop(current: Bool, paused: @autoclosure () -> Bool, latched: @autoclosure () -> Bool,
                          secure: @autoclosure () -> Bool, inSharedApp: @autoclosure () -> Bool) -> String? {
    if !current { return "cancelled" }
    if paused() { return "takeover" }
    if latched() { return "stop_latch" }
    if secure() { return "secure_input" }
    if !inSharedApp() { return "other_app" }
    return nil
  }

  /// True without a one-app share. No file resolution or AX calls: this runs under the input
  /// ledger lock. The running application object pins this process instance, including across PID reuse.
  private func restrictionHolds() -> Bool {
    guard let restriction else { return true }
    return restriction.app?.isTerminated == false
      && NSWorkspace.shared.frontmostApplication?.processIdentifier == restriction.pid
  }

  /// Steps that each block on another app, with `live` checked before every one (it reads the
  /// stop latch, takeover and secure input again). After the first step was dispatched any error
  /// is uncertain: the app may already have acted.
  /// `claim` marks the step as tried only if the act is still live, atomically with a cancel.
  static func steps(_ work: [() -> AXError], live: (Int) -> Bool, claim: () -> Bool = { true })
    -> (outcome: String, posted: Bool) {
    for (index, step) in work.enumerated() {
      guard live(index), claim() else { return ("stopped", index > 0) }
      if step() != .success { return ("unknown_effect", true) }
    }
    return ("done", !work.isEmpty)
  }

  /// Key and text facts the input queue reads again just before posting, from one AX object.
  private func keyGate(typing: Bool, keys: [String], _ observation: AgentObservation, focus: AgentExpectedFocus?,
                       pinned: AgentExpectedFocus?, terminalHost: Bool, approved: Bool, _ ax: AgentAX)
    -> (refusal: (String, String?)?, element: AXUIElement?, facts: AgentFocusFacts?) {
    // Keys under secure input can be routed to its holder: refused whoever holds it.
    switch SecureInputHold.now() {
    case .off: break
    case .blocking: return (("refused", "secure_input"), nil, nil)
    case .background: return (("refused", AgentRules.heldInput), nil, nil)
    }
    let actual = LiveElements.systemFocus(ax)
    if let actual, host(actual.facts.pid) { return (("refused", "persi_target"), nil, nil) }
    let binding: AgentFocusBinding = focus.map { expected in
      .bound(matches: actual.map { now in
        guard expected.matches(now, ax, allowEditor: typing) else { return false }
        // A key must be assessed against the editor itself. Its plan can
        // still be pinned to the combo that hosts that exact editor.
        guard let pinned else { return true }
        return pinned.window == expected.window && pinned.matches(now, ax, allowEditor: true)
      } ?? false)
    } ?? .unknown
    switch AgentRules.keyFocus(typing: typing, keys: keys, focus: actual?.facts, pid: observation.pid,
                               terminalHost: terminalHost, binding: binding) {
    case "stale": return (("stale_target", nil), nil, nil)
    case let reason?: return (("refused", reason), nil, nil)
    case nil: break
    }
    let names = [actual?.facts.name, focus?.name].compactMap { $0 }
    let unknownField = actual?.facts.unknownSingleLine == true
    if let reason = AgentRules.credentialGate(typing: typing, keys: keys, names: names, approved: approved,
                                              unknownField: unknownField) {
      return (("refused", reason), nil, nil)
    }
    return (nil, actual?.element, actual?.facts)
  }

  /// How long the app gets to show that it waits for the second key, and how often it is read.
  static let chordWait: TimeInterval = 1.2
  static let chordStep: useconds_t = 60_000
  /// How long the search for a chord already waiting may take before the first stroke. A search
  /// that does not finish refuses the press, so it gets more time than one read while waiting.
  static let chordCheckBudget: TimeInterval = 1.0

  /// Capability `chords`: the second stroke, only once the app in front shows `pending` and the
  /// checks of `AgentRules.secondStroke` hold. Otherwise nothing more is posted and the effect of
  /// the first stroke is unknown. Focus is not bound to the first stroke's element: the app moves
  /// it while it waits.
  private func secondStroke(_ stroke: AgentKeys.Stroke, pending: String, within: String?, pid: pid_t,
                            window: UInt32, token: Int) -> (String, String?) {
    let until = now + Self.chordWait
    var found = AgentFound.none
    while live(token), NSWorkspace.shared.frontmostApplication?.processIdentifier == pid {
      guard SecureInputHold.now() == .off else { break }
      found = AgentLabels.pendingShown(pid: pid, expectedWindow: window, pending: pending, within: within,
                                       AgentAX(budget: 0.4))
      // Only a confirmed absence is transient. A lost window or an incomplete search stops here.
      if found != .none { break }
      if now >= until { break }
      usleep(Self.chordStep)
    }
    guard live(token) else { return stopped(token) }
    let check = { () -> Bool in
      let ax = AgentAX(budget: 0.3)
      guard found == .found, let focus = LiveElements.systemFocus(ax), !focus.facts.secure else { return false }
      let focusedWindow = LiveElements.windowID(of: focus.element, ax)
      let classes = AgentLabels.classes(focus.element, ax)
      return !ax.expired && AgentRules.secondStroke(
        pending: found, frontPid: NSWorkspace.shared.frontmostApplication?.processIdentifier,
        observedPid: pid, secureInput: SecureInputHold.now() != .off,
        observedWindow: window, focusWindow: focusedWindow, focus: focus.facts, classes: classes)
    }
    guard check() else { return ("unknown_effect", "chord_not_pending") }
    let baseline = inputBaseline(token, keyboard: true)
    return outcome(press(stroke, token, before: check), baseline, changed: "chord_not_pending")
  }

  /// The focused element, the app and secure input are still as they were before this segment.
  private func stillFocused(_ element: AXUIElement?, pid: pid_t, role: String, name: String,
                            chordWindow: UInt32? = nil) -> Bool {
    guard let element, !IsSecureEventInputEnabled() else { return false }
    let ax = AgentAX(budget: 0.3)
    guard let now = LiveElements.systemFocus(ax), now.facts.pid == pid, !now.facts.secure else { return false }
    if let chordWindow {
      guard LiveElements.windowID(of: now.element, ax) == chordWindow,
            NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
            SecureInputHold.now() == .off else { return false }
    }
    return !ax.expired && CFEqual(now.element, element) && now.facts.role == role && now.facts.name == name
  }

  /// Whether secure input stops `command` now: any holder for keys, text and gestures, and for
  /// the rest only a holder in front, a secure focus or an unknown holder.
  private func secureStops(_ command: AgentCommand) -> Bool {
    AgentRules.refusedUnderHeldInput(command) ? IsSecureEventInputEnabled() : SecureInputHold.now().blocksLook
  }

  private func host(_ pid: pid_t) -> Bool {
    let app = NSRunningApplication(processIdentifier: pid)
    return AgentExclusions.isHost(pid: pid, bundle: app?.bundleIdentifier ?? "", url: app?.bundleURL)
  }

  private func stopped(_ token: Int) -> (String, String?) {
    ("stopped", Self.stopReason(tripped: AgentStopLatch.shared.tripped, paused: paused(), current: self.token == token,
                                inSharedApp: restrictionHolds()))
  }

  /// Why an act stopped: nil for the stop latch, the person's input, a new request, or with one
  /// app shared that app leaving the front or quitting.
  static func stopReason(tripped: Bool, paused: Bool, current: Bool, inSharedApp: Bool) -> String? {
    if tripped { return nil }
    if paused { return "user_input" }
    return current && !inSharedApp ? "other_app" : "cancelled"
  }

  /// A rule's answer as an outcome: `stale_target` stays stale, anything else is a refusal.
  private static func refusal(_ reason: String) -> (String, String?) {
    reason == "stale_target" ? ("stale_target", nil) : ("refused", reason)
  }

  private func outcome(_ posted: Posted, _ baseline: InputBaseline, changed: String) -> (String, String?) {
    switch posted {
    case .ok: return confirmed(baseline)
    case .stopped: return stopped(baseline.token)
    case .changed: return ("unknown_effect", changed)
    case .late: return attempted ? ("unknown_effect", AgentTyping.deadlineReason) : ("refused", AgentTyping.deadlineReason)
    case .failed: return attempted ? ("unknown_effect", "event_failed") : ("refused", "event_failed")
    }
  }

  /// Why a pointer act may not post at this pixel now, or nil. Read before the first event and
  /// again before every further button down.
  private func pointerRefusal(_ command: AgentCommand, point: CGPoint, x: Int, y: Int,
                              _ observation: AgentObservation, _ ax: AgentAX) -> (String, String?)? {
    let hold = SecureInputHold.now()
    if hold.blocksLook { return ("refused", "secure_input") }
    // A background app holding secure input: never a pointer step on its window, and its
    // elements are never read. The window server names the owner without Accessibility.
    if let holder = hold.holder, SecureInputHold.holderOwns(point, holder: holder) {
      return ("refused", AgentRules.heldInput)
    }
    guard let hit = LiveElements.hit(at: point, ax), let pid = AgentAX.pid(hit) else { return ("stale_target", "no_hit") }
    if !permitsHit(pid) { return ("refused", "other_app") }
    if host(pid) { return ("refused", "persi_target") }
    if hold.holder != nil && hold.blocks(pid) { return ("refused", AgentRules.heldInput) }
    var isClick = false
    var isScroll = false
    if case .click = command { isClick = true }
    if case .scroll = command { isScroll = true }
    // A terminal app, or an editor's integrated terminal along the hit's path: a click pastes or
    // presses, a scroll can reach a text UI. Read from the app under the pixel, not the front one.
    if isClick || isScroll {
      let bundle = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? ""
      if AgentPolicy.isTerminal(bundle) { return ("refused", "terminal") }
      // A middle or right click in an editor with a terminal can paste into it even where the
      // terminal's label is not exposed under the pointer.
      if case .click(_, _, let button, _) = command, button != .left, AgentPolicy.isTerminalHost(bundle) {
        return ("refused", "terminal")
      }
      if AgentRules.terminalPath(host: AgentPolicy.isTerminalHost(bundle), AgentPolicy.isTerminalHost(bundle)
        ? LiveElements.pathLabels(hit, AgentAX(budget: 0.3)) : []) {
        return ("refused", "terminal")
      }
    }
    // The element the desktop judged at this pixel, picked the way it picks it.
    let under = AgentRules.elementAt(observation.elements.map(\.pixels), x: x, y: y).map { observation.elements[$0] }
    if let under {
      guard LiveElements.covers(hit, target: under.element, ax, click: isClick) else {
        if isClick && ax.expired { return ("refused", "unknown_target") }
        return ("stale_target", "target_not_hit")
      }
      guard let reading = LiveElements.read(under.element, ax),
            LiveElements.matches(reading, role: under.role, name: under.name, frame: under.frame, pid: under.pid)
      else { return ("stale_target", "element_changed") }
    } else {
      // No listed element: bound to the observed window.
      let sameWindow = observation.window.map { LiveElements.windowID(of: hit, ax) == $0 } ?? false
      if let refusal = AgentRules.unlistedHit(samePid: pid == observation.pid, sameWindow: sameWindow,
                                              insideControl: false, click: isClick) {
        return (refusal, refusal == "stale_target" ? "outside_window" : nil)
      }
    }
    // The whole path to the window: the control that handles the click, and no secure field.
    let chain = LiveElements.hitChain(hit, target: under?.element, AgentAX(budget: 0.5))
    if let reason = AgentRules.pointerHit(chain, click: isClick, scroll: isScroll, listed: under != nil,
                                          targetName: under?.name ?? "") {
      if reason == "secure_field" {
        fputs("pointer secure_field causes=\(LiveElements.secureCauses(hit, AgentAX(budget: 0.3)))\n", stderr)
      }
      // Which of the rule's stale cases fired, for the timing log only; the rule is unchanged.
      guard reason == "stale_target" else { return Self.refusal(reason) }
      let which = under == nil ? "unlisted_control"
        : (chain ?? []).contains(where: \.isTarget) ? "target_renamed" : "target_not_hit"
      return ("stale_target", which)
    }
    if isClick, let reason = pasteRefusal(names: (chain ?? []).map(\.name) + [under?.name ?? ""]) {
      return ("refused", reason)
    }
    return nil
  }

  /// Round 3, C5: never a click on a Paste control while a credential or secure field has focus.
  private func pasteRefusal(names: [String]) -> String? {
    guard AgentRules.isPasteControl(names) else { return nil }
    if restriction != nil { return "other_app" }
    if IsSecureEventInputEnabled() { return "credential_paste" }
    let focus = LiveElements.systemFocus(AgentAX(budget: 0.3))?.facts
    return AgentRules.pasteClickRefusal(focusName: focus.flatMap { $0.unknownSingleLine ? nil : $0.name },
                                        focusSecure: focus?.secure ?? false,
                                        controlNames: names)
  }

  private func run(_ command: AgentCommand, _ observation: AgentObservation, simulate: Bool,
                   token: Int, focus: AgentExpectedFocus?, pinned: AgentExpectedFocus?, terminalHost: Bool,
                   approved: Bool) -> (String, String?) {
    guard !AgentStopLatch.shared.tripped, live(token) else { return stopped(token) }
    if let restriction, !restriction.share.admits(restriction.app) || !AgentShare.permits(command) {
      return ("refused", "other_app")
    }
    // Until the tap hears another key it cannot be trusted to hear double Escape, even
    // during pointer or window actions. A fresh request alone must not reopen input.
    if !simulate, Self.keyTapDeaf(since: locked({ keyTapBlindAt }), keysNow: keyEvents().all) {
      return ("refused", "key_tap_blind")
    }
    let pointer = inputBaseline(token, keyboard: false)
    let ax = AgentAX(budget: 0.6)
    switch command {
    case .pressElement(let n), .focusElement(let n), .typeElement(let n, _):
      guard let element = observation.element(n) else { return ("refused", "no_element") }
      // A background secure-input holder's elements are never read or acted on: checked before
      // the first Accessibility read, whichever app is in front.
      if let reason = AgentRules.elementHoldRefusal(SecureInputHold.now(), pid: element.pid) {
        return ("refused", reason)
      }
      guard permitsHit(AgentAX.pid(element.element)) else { return ("refused", "other_app") }
      guard let reading = LiveElements.read(element.element, ax) else { return ("stale_target", "element_changed") }
      if let reason = AgentRules.elementHoldRefusal(SecureInputHold.now(), pid: reading.pid) {
        return ("refused", reason)
      }
      // Round 2, H12: the element and every ancestor to its window, read to the end.
      if reading.secure || LiveElements.insideSecure(element.element, AgentAX(budget: 0.4)) {
        return ("refused", "secure_field")
      }
      if host(reading.pid) { return ("refused", "persi_target") }
      guard LiveElements.matches(reading, role: element.role, name: element.name, frame: element.frame,
                                 pid: element.pid) else {
        return ("stale_target", reading.name == element.name ? "element_changed" : "target_renamed")
      }
      // An editor's integrated terminal: the element or any ancestor to its window.
      if AgentRules.terminalPath(host: terminalHost, terminalHost ? LiveElements.pathLabels(element.element, AgentAX(budget: 0.3)) : []) {
        return ("refused", "terminal")
      }
      // The middle of the part on the observed display, the point the desktop flew to.
      guard let centre = AgentRules.pressPoint(frame: reading.frame,
                                               display: CGRect(origin: observation.map.origin,
                                                               size: observation.map.size)) else {
        return ("stale_target", "outside_window")
      }
      // The holder's window at the point is named by the window server before any hit test there.
      let pointHold = { () -> String? in
        let hold = SecureInputHold.now()
        return AgentRules.elementHoldRefusal(hold, pid: element.pid)
          ?? AgentRules.pointHoldRefusal(hold) { SecureInputHold.holderOwns(centre, holder: $0) }
      }
      if let reason = pointHold() { return ("refused", reason) }
      guard let hit = LiveElements.hit(at: centre, ax) else { return ("stale_target", "no_hit") }
      let pressing: Bool
      if case .pressElement = command { pressing = true } else { pressing = false }
      guard LiveElements.covers(hit, target: element.element, ax, click: pressing) else {
        if pressing && ax.expired { return ("refused", "unknown_target") }
        return ("stale_target", "target_not_hit")
      }
      if case .typeElement = command,
         let reason = AgentRules.credentialGate(typing: true, keys: [], names: [element.name], approved: approved,
                                                unknownField: !reading.nameKnown && LiveElements.singleLine(role: reading.role)) {
        return ("refused", reason)
      }
      // A slow ancestry walk must never turn an unreadable AXPress into a pixel click.
      let actions = ax.knownActions(element.element)
      if pressing && (actions == nil || ax.expired) { return ("refused", "unknown_target") }
      let choice = AgentRules.elementDelivery(
        command, role: reading.role, subrole: ax.string(element.element, kAXSubroleAttribute),
        canPress: actions?.contains(kAXPressAction) == true,
        canFocus: ax.settable(element.element, kAXFocusedAttribute),
        canInsert: ax.settable(element.element, kAXSelectedTextAttribute))
      guard let raw = choice.delivery, let delivery = Delivery(rawValue: raw) else {
        return ("refused", choice.refusal ?? "bad_request")
      }
      // Round 2, C1: a click lands on the element itself, never on a control nested inside it.
      let sameTarget = { () -> Bool in
        guard AgentRules.elementHoldRefusal(SecureInputHold.now(), pid: element.pid) == nil else { return false }
        let check = AgentAX(budget: 0.4)
        guard let latest = LiveElements.read(element.element, check), !check.expired else { return false }
        return LiveElements.matches(latest, role: element.role, name: element.name,
                                    frame: element.frame, pid: element.pid)
      }
      let clickCheck = { () -> (String, String?)? in
        if let reason = pointHold() { return ("refused", reason) }
        let check = AgentAX(budget: 0.4)
        guard let now = LiveElements.hit(at: centre, check) else { return ("stale_target", "no_hit") }
        guard self.permitsHit(AgentAX.pid(now)) else { return ("refused", "other_app") }
        let chain = LiveElements.hitChain(now, target: element.element, check)
        if let reason = AgentRules.elementClickPath(chain, targetName: element.name, directPress: delivery == .axPress) {
          if reason == "stale_target" {
            return (reason, chain?.contains(where: \.isTarget) == true ? "target_renamed" : "target_not_hit")
          }
          return Self.refusal(reason)
        }
        // A reused AX object may have changed label or bounds on hover.
        guard sameTarget(), !self.secureStops(command) else { return ("stale_target", "element_changed") }
        if let reason = self.pasteRefusal(names: (chain ?? []).map(\.name) + [element.name]) {
          return ("refused", reason)
        }
        return nil
      }
      if delivery == .events || delivery == .axPress, let refusal = clickCheck() { return refusal }
      if delivery == .axFocus, let reason = pasteRefusal(names: [element.name]) { return ("refused", reason) }
      if simulate { return ("done", "would_" + delivery.rawValue) }
      // Round 2, H1: secure input and the app are read again before every blocking AX step.
      let pid = reading.pid
      let axLive = { [self] (index: Int) -> Bool in
        guard live(token), !secureStops(command),
              AgentRules.elementHoldRefusal(SecureInputHold.now(), pid: pid) == nil else { return false }
        if index > 0 { return stillFocused(element.element, pid: pid, role: element.role, name: element.name) }
        return delivery == .axPress ? clickCheck() == nil : sameTarget()
      }
      switch (command, delivery) {
      case (.pressElement, .axPress):
        return dispatchAX(token, element.element, axLive, [{
          AXUIElementPerformAction(element.element, kAXPressAction as CFString)
        }])
      case (.focusElement, .axFocus):
        return dispatchAX(token, element.element, axLive, [{
          AXUIElementSetAttributeValue(element.element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        }])
      case (.typeElement(_, let text), .axInsert):
        return dispatchAX(token, element.element, axLive, [
          { AXUIElementSetAttributeValue(element.element, kAXFocusedAttribute as CFString, kCFBooleanTrue) },
          { AXUIElementSetAttributeValue(element.element, kAXSelectedTextAttribute as CFString, text as CFString) },
        ])
      case (.typeElement(_, let text), _):
        // Only an editable field gets here: the click focuses it, then the text goes only if it did.
        let clicked = click(centre, .left, 1, token) { clickCheck() == nil }
        let ack = outcome(clicked, pointer, changed: "target_changed")
        guard ack.0 == "done" else { return ack }
        let after = AgentAX(budget: 0.3)
        let expected = AgentExpectedFocus(element: element.element, role: reading.role, name: element.name,
                                          window: observation.window)
        guard let now = LiveElements.systemFocus(after), now.facts.pid == reading.pid, now.facts.editable,
              LiveElements.textRoles.contains(now.facts.role), expected.matches(now, after, allowEditor: true)
        else { return ("unknown_effect", "focus_not_target") }
        if let reason = AgentRules.credentialGate(typing: true, keys: [], names: [now.facts.name], approved: approved,
                                                  unknownField: now.facts.unknownSingleLine) {
          return ("unknown_effect", reason)
        }
        // The click just focused the editor. Verify the insertion separately.
        locked { times.effect = nil }
        return type(text, token, focused: now.element, pid: reading.pid, role: now.facts.role, name: now.facts.name)
      default:
        return outcome(click(centre, .left, 1, token) { clickCheck() == nil }, pointer, changed: "target_changed")
      }
    case .click(let x, let y, _, _), .move(let x, let y), .scroll(let x, let y, _, _):
      let point = observation.map.quartz(CGPoint(x: CGFloat(x) + 0.5, y: CGFloat(y) + 0.5))
      if let refusal = pointerRefusal(command, point: point, x: x, y: y, observation, ax) { return refusal }
      if simulate { return ("done", "would_events") }
      // Round 2, H1: every further button down reads the pixel again; a sheet the first click
      // dismissed may have put another control there.
      let recheck = { [self] in pointerRefusal(command, point: point, x: x, y: y, observation, AgentAX(budget: 0.6)) == nil }
      switch command {
      case .click(_, _, let button, let count):
        return outcome(click(point, button, count, token, recheck: recheck), pointer, changed: "target_changed")
      case .move: return move(point, token) ? confirmed(pointer) : stopped(token)
      case .scroll(_, _, let dx, let dy):
        // Steps after the first read the app and window under the pointer again, not the element:
        // scrolling moves content under it by design.
        let step = { [self] () -> String? in
          // The holder's window at the point is named by the window server before any hit test.
          if let reason = AgentRules.pointHoldRefusal(SecureInputHold.now(), holderOwns: {
            SecureInputHold.holderOwns(point, holder: $0)
          }) { return reason }
          let ax = AgentAX(budget: 0.1)
          let hit = LiveElements.hit(at: point, ax)
          let pid = hit.flatMap { AgentAX.pid($0) }
          return AgentRules.scrollStepRefusal(hitPid: pid, hitWindow: hit.flatMap { LiveElements.windowID(of: $0, ax) },
                                              host: pid.map { host($0) } ?? false,
                                              frontPid: NSWorkspace.shared.frontmostApplication?.processIdentifier,
                                              observedPid: observation.pid, observedWindow: observation.window,
                                              secure: SecureInputHold.now().blocksLook)
        }
        return outcome(scroll(point, dx, dy, token, step: step), pointer, changed: "target_changed")
      default: return ("refused", "bad_request")
      }
    case .type(let text):
      let gate = keyGate(typing: true, keys: [], observation, focus: focus, pinned: pinned, terminalHost: terminalHost,
                         approved: approved, ax)
      if let refusal = gate.refusal { return refusal }
      guard let focused = gate.element, let current = gate.facts else { return ("stale_target", nil) }
      let insert = ax.settable(focused, kAXSelectedTextAttribute)
      if let reason = AgentRules.typedText(text, events: !insert) { return ("refused", reason) }
      if simulate { return ("done", insert ? "would_ax_insert" : "would_events") }
      if insert {
        return dispatchAX(token, focused, { [self] _ in
          live(token) && stillFocused(focused, pid: observation.pid, role: current.role, name: current.name)
        }, [{
          AXUIElementSetAttributeValue(focused, kAXSelectedTextAttribute as CFString, text as CFString)
        }])
      }
      return type(text, token, focused: focused, pid: observation.pid, role: current.role, name: current.name)
    case .press(let keys, let then):
      lock.lock()
      let current = layout
      lock.unlock()
      guard let stroke = AgentKeys.chord(keys, layout: current) else { return ("refused", "unknown_key") }
      // Both strokes are known before the first posts, so an unknown second key never leaves the
      // app waiting for it.
      let second = then.map { AgentKeys.chord($0.keys, layout: current) }
      if case .some(.none) = second { return ("refused", "unknown_key") }
      // With one app shared, the stroke this layout posts decides, so a shifted symbol or another
      // layout's digit row never reaches a screenshot, Space or app switcher shortcut.
      if restriction != nil, AgentShare.leaves(stroke) || (second ?? nil).map(AgentShare.leaves) == true {
        return ("refused", "other_app")
      }
      let gate = keyGate(typing: false, keys: keys, observation, focus: focus, pinned: pinned, terminalHost: terminalHost,
                         approved: approved, ax)
      if let refusal = gate.refusal { return refusal }
      // A chord someone half typed is already waiting, or a search that did not finish cannot rule
      // it out: the first stroke would be read as its second key. Refused before anything posts,
      // a dry run too.
      if let then, let refusal = AgentRules.chordStart(pending: AgentLabels.pendingShown(
        pid: observation.pid, expectedWindow: observation.window, pending: then.pending, within: then.within,
        AgentAX(budget: Self.chordCheckBudget))) {
        return refusal
      }
      if simulate { return ("done", "would_events") }
      guard let element = gate.element, let current = gate.facts else { return ("stale_target", nil) }
      let pid = observation.pid
      let still = { [self] in
        stillFocused(element, pid: pid, role: current.role, name: current.name,
                     chordWindow: then == nil ? nil : observation.window)
      }
      let baseline = inputBaseline(token, keyboard: true)
      let first = outcome(press(stroke, token, before: still), baseline, changed: "focus_changed")
      guard first.0 == "done", let then, let next = second ?? nil else { return first }
      guard let window = observation.window else { return ("unknown_effect", "chord_not_pending") }
      return secondStroke(next, pending: then.pending, within: then.within, pid: pid, window: window, token: token)
    case .arrange(let layout, let names):
      return arrange(layout, names, observation, token, simulate)
    case .window(let action):
      return window(action, observation, token, simulate)
    case .open(let name):
      if AgentPolicy.isDeniedName(name) { return ("refused", "denied_app") }
      let found = Self.resolveSpoken(name)
      guard let url = found.url, let bundle = Bundle(url: url)?.bundleIdentifier else {
        return ("refused", found.reason ?? "app_not_found")
      }
      if AgentExclusions.isProtected(bundle: bundle, url: url) || AgentPolicy.isTerminal(bundle)
        || AgentExclusions.isHostApp(bundle: bundle, url: url) {
        return ("refused", "denied_app")
      }
      if let requested = observation.openBundle {
        guard bundle == requested else { return ("refused", "app_not_found") }
        guard SecureInputHold.now() == .off else { return ("refused", "secure_input") }
      }
      if simulate { return ("done", "would_open_app") }
      guard claim(token) else { return stopped(token) }
      let done = DispatchSemaphore(value: 0)
      var opened: pid_t?
      NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration()) { app, error in
        if error == nil, let app, !app.isTerminated, app.bundleIdentifier == bundle {
          opened = app.processIdentifier
        }
        done.signal()
      }
      guard done.wait(timeout: .now() + 3) == .success, let pid = opened, pid > 0,
            AgentJSON.label(bundle, 255) != nil else { return ("unknown_effect", nil) }
      // An application name can be localized or differ from the .app filename.
      // The desktop still has to observe this exact process in front.
      locked { times.opened = (bundle, pid) }
      return ("done", nil)
    case .visit(let address, let name):
      guard AgentVisit.isURL(address), let page = URL(string: address) else { return ("refused", "bad_request") }
      if let name, AgentPolicy.isDeniedName(name) { return ("refused", "denied_app") }
      // A named app must be installed and handle https; without one, the default browser.
      guard let browser = name.map({ Self.resolveSpoken($0).url }) ?? NSWorkspace.shared.urlForApplication(toOpen: page),
            let bundle = Bundle(url: browser)?.bundleIdentifier else { return ("refused", "app_not_found") }
      guard NSWorkspace.shared.urlsForApplications(toOpen: page).contains(where: {
        $0.standardizedFileURL == browser.standardizedFileURL
      }) else { return ("refused", "not_browser") }
      if AgentExclusions.isProtected(bundle: bundle, url: browser) || AgentPolicy.isTerminal(bundle)
        || AgentExclusions.isHostApp(bundle: bundle, url: browser) {
        return ("refused", "denied_app")
      }
      if simulate { return ("done", "would_open_url") }
      guard claim(token) else { return stopped(token) }
      let done = DispatchSemaphore(value: 0)
      var opened: pid_t?
      let configuration = NSWorkspace.OpenConfiguration()
      configuration.activates = true
      // An open browser adds a tab; one that is not running starts with the page.
      NSWorkspace.shared.open([page], withApplicationAt: browser, configuration: configuration) { app, error in
        if error == nil, let app, !app.isTerminated, app.bundleIdentifier == bundle { opened = app.processIdentifier }
        done.signal()
      }
      guard done.wait(timeout: .now() + 3) == .success, let pid = opened, pid > 0,
            AgentJSON.label(bundle, 255) != nil else { return ("unknown_effect", nil) }
      // Done only once that browser is in front: the next look then sees the page.
      let until = Date().addingTimeInterval(1.5)
      while NSWorkspace.shared.frontmostApplication?.processIdentifier != pid {
        guard Date() < until, live(token) else { return ("unknown_effect", "not_front") }
        usleep(50_000)
      }
      locked { times.opened = (bundle, pid) }
      return ("done", nil)
    case .openFolder(let path, let app):
      return openFolder(path, app: app, token: token, simulate: simulate)
    case .openFile(let path, let app):
      return openFile(path, app: app, token: token, simulate: simulate)
    case .wait:
      return ("done", nil)
    case .drag(let drag):
      return gesture(.drag(drag), observation, token, simulate)
    case .draw(let draw):
      return gesture(.draw(draw), observation, token, simulate)
    case .place(let targets):
      return place(targets, observation, token, simulate)
    }
  }

  // MARK: Drag and draw (t83, 5.1)

  /// What the hit at one global point is, as `hitTest` names it. Nil when it cannot be read.
  struct HitReading {
    let element: AXUIElement
    let pid: pid_t
    let bundleId: String
    let role: String
    let name: String
    let window: UInt32?
    let secure: Bool
  }

  /// The element at a point, looking through this helper's own click-through panels: when the
  /// system-wide hit is one of ours, the app whose window is on top there is asked directly.
  static func hit(at point: CGPoint, _ ax: AgentAX) -> AXUIElement? {
    guard let hit = LiveElements.hit(at: point, ax) else { return nil }
    guard AgentAX.pid(hit) == getpid() else { return hit }
    guard let below = AgentHitBelow.owner(at: point), !ax.expired else { return nil }
    var found: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateApplication(below.pid), Float(point.x), Float(point.y),
                                           &found) == .success, let found, AgentAX.pid(found) == below.pid
    else { return nil }
    return found
  }

  static func hitReading(at point: CGPoint, _ ax: AgentAX, share: AgentShare? = nil) -> HitReading? {
    guard let hit = hit(at: point, ax), let pid = AgentAX.pid(hit),
          share?.admits(pid: pid) != false,
          let reading = LiveElements.read(hit, ax, restrictedTo: share == nil ? nil : pid) else { return nil }
    let bundle = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? ""
    return HitReading(element: hit, pid: pid, bundleId: AgentText.line(bundle, max: 255), role: reading.role,
                      name: reading.secure ? "" : AgentText.line(reading.name, max: AgentWire.maxElementName),
                      window: LiveElements.windowID(of: hit, ax), secure: reading.secure)
  }

  /// The checks of one gesture's point: the observed app and window, no helper, and along the
  /// whole path no secure field, human check, signature or integrated terminal. A draw's stroke
  /// never starts or ends on a control or a field (`draw_on_control`).
  private func gestureHit(_ point: CGPoint, draw: Bool, _ observation: AgentObservation)
    -> (refusal: String?, control: AXUIElement?) {
    let ax = AgentAX(budget: 0.35)
    guard let hit = Self.hit(at: point, ax), let pid = AgentAX.pid(hit) else { return ("stale_target", nil) }
    if !permitsHit(pid) { return ("other_app", nil) }
    if host(pid) { return ("persi_target", nil) }
    let elsewhere = draw ? "draw_off_window" : "stale_target"
    guard pid == observation.pid else { return (elsewhere, nil) }
    guard let window = observation.window, LiveElements.windowID(of: hit, ax) == window else { return (elsewhere, nil) }
    // One walk gives the path's roles and labels; the chain adds what a press would hit.
    let pathAX = AgentAX(budget: 0.35)
    guard let path = LiveElements.chain(from: hit, pathAX), let labels = LiveElements.pathLabels(path: path, pathAX)
    else { return ("unknown_target", nil) }
    let roles = labels.map(\.role)
    let chain = LiveElements.hitChain(hit, target: nil, AgentAX(budget: 0.4))
    let terminalHost = AgentPolicy.isTerminalHost(NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? "")
    if let reason = AgentRules.gesturePathRefusal(chain, labels: labels, terminalHost: terminalHost) {
      return (reason, nil)
    }
    if draw, AgentRules.drawOnControl(roles, pressable: (chain ?? []).map(\.pressable)) { return ("draw_on_control", nil) }
    // The control the drag starts or ends on, for `use_click`.
    let control = zip(roles, path).first(where: { AgentRules.pressesOnUp(role: $0.0) })?.1
    return (nil, control)
  }

  /// A drop outside the observed window, or one the desktop tagged with what its hitTest saw:
  /// that must still be there, and the whole path under it passes the same checks as a drop
  /// inside the window (human check, signature, secure field, integrated terminal).
  private func dropRefusal(_ point: CGPoint, expect: AgentDropExpect?, _ observation: AgentObservation) -> String? {
    let ax = AgentAX(budget: 0.35)
    guard let hit = Self.hitReading(at: point, ax, share: restriction?.share) else { return "drop_target_changed" }
    guard permitsHit(hit.pid) else { return "other_app" }
    if host(hit.pid) { return "persi_target" }
    if AgentPolicy.isDenied(hit.bundleId) || AgentPolicy.isTerminal(hit.bundleId) {
      return AgentPolicy.isTerminal(hit.bundleId) ? "terminal" : "denied_app"
    }
    if let app = NSRunningApplication(processIdentifier: hit.pid), AgentExclusions.isProtected(app) { return "denied_app" }
    if hit.secure { return "secure_field" }
    if AgentRules.signature([hit.name]) { return "signature_field" }
    let chain = LiveElements.hitChain(hit.element, target: nil, AgentAX(budget: 0.4))
    if let reason = AgentRules.gesturePathRefusal(chain, labels: LiveElements.pathLabels(hit.element, AgentAX(budget: 0.3)),
                                                  terminalHost: AgentPolicy.isTerminalHost(hit.bundleId)) {
      return reason
    }
    let inWindow = hit.pid == observation.pid && hit.window != nil && hit.window == observation.window
    if let expect {
      return AgentRules.dropMatches(expect, bundleId: hit.bundleId, role: hit.role, name: hit.name)
        ? nil : "drop_target_changed"
    }
    return inWindow ? nil : "drag_other_app"
  }

  /// Why the observed window is no longer in front of its app, or the app no longer in front, or
  /// nil. No AX: an app busy with the drag must not stall the check.
  private static func unsteady(_ observation: AgentObservation, windows: Bool) -> String? {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == observation.pid else { return "front_app" }
    guard windows, let window = observation.window else { return nil }
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
      as? [[String: Any]] else { return "window_list" }
    return frontWindowChange(rows, pid: observation.pid, window: window, ahead: observation.ahead)
  }

  /// Why `window` is not the app's front normal window in these rows (front to back), or nil.
  /// Only a layer 0 window that can be seen and holds a pointer counts: alpha above 0 and at least
  /// 64 x 64 points, as `windowOrder` reads them. Chrome keeps small and transparent layer 0
  /// windows above its browser window; counting them stopped every drag and draw after its 12th
  /// event (t95 run 2, B1). `ahead`: windows already in front in the look's image, with their
  /// bounds then. One is no change while it stays inside those bounds; once it moved or grew it
  /// counts like any other window (review neon-45, M4). A visible row whose bounds cannot be read
  /// counts as covering. The reason names the row that came first: id, alpha and size only. Pure.
  static func frontWindowChange(_ rows: [[String: Any]], pid: pid_t, window: UInt32,
                                ahead: [UInt32: CGRect] = [:]) -> String? {
    for row in rows {
      guard (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid,
            (row[kCGWindowLayer as String] as? NSNumber)?.intValue == 0 else { continue }
      let id = (row[kCGWindowNumber as String] as? NSNumber)?.uint32Value
      if id == window { return nil }
      let alpha = (row[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1
      let rect = (row[kCGWindowBounds as String] as? NSDictionary).flatMap { CGRect(dictionaryRepresentation: $0) }
      if let id, let was = ahead[id], let rect, was.insetBy(dx: -1, dy: -1).contains(rect) { continue }
      guard alpha > 0 else { continue }
      guard let rect else { return "window_covered id=\(id.map(String.init) ?? "none") alpha=\(alpha) bounds=unknown" }
      guard rect.width >= 64, rect.height >= 64 else { continue }
      return "window_covered id=\(id.map(String.init) ?? "none") alpha=\(alpha) w=\(Int(rect.width)) h=\(Int(rect.height))"
    }
    return "window_gone"
  }

  private enum GestureCommand {
    case drag(AgentDrag)
    case draw(AgentDraw)
  }

  private func gesture(_ command: GestureCommand, _ observation: AgentObservation, _ token: Int,
                       _ simulate: Bool) -> (String, String?) {
    let plan: AgentGesture.Plan
    let points: [AgentPoint]
    var button = AgentButton.left
    var mods: [String] = []
    var drag: AgentDrag?
    switch command {
    case .drag(let d):
      plan = AgentGesture.dragPlan(d)
      points = d.points
      button = d.button
      mods = d.mods
      drag = d
    case .draw(let d):
      if let reason = AgentGesture.strokesRefusal(d.strokes) { return ("refused", reason) }
      plan = AgentGesture.drawPlan(d.strokes, speed: d.speed)
      points = d.strokes.flatMap { $0 }
    }
    // Planned whole, costed, then posted: nothing over 20 s starts (as `AgentTyping.admit`).
    guard plan.ms <= AgentWire.maxGestureMs else { return ("refused", "gesture_too_long") }
    guard let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier == observation.pid,
          observation.window != nil else { return ("stale_target", nil) }
    if IsSecureEventInputEnabled() || observation.focused?.isSecure == true { return ("refused", "secure_field") }
    let map = observation.map
    let global = { (p: AgentPoint) in map.quartz(CGPoint(x: CGFloat(p.x) + 0.5, y: CGFloat(p.y) + 0.5)) }
    let box = AgentGesture.box(points)
    let near = observation.elements.filter { $0.pixels.intersects(box.insetBy(dx: -24, dy: -24)) }.map(\.name)
    if AgentRules.humanCheck(near) { return ("refused", "human_check") }
    if AgentRules.signature(near + [observation.windowTitle, observation.appName]) {
      return ("refused", "signature_field")
    }
    guard let frame = observation.windowFrame else { return ("refused", drag == nil ? "draw_off_window" : "stale_target") }
    if drag == nil, !points.allSatisfy({ frame.insetBy(dx: -0.5, dy: -0.5).contains(global($0)) }) {
      return ("refused", "draw_off_window")
    }
    if let drag {
      guard frame.contains(global(drag.start)) else { return ("refused", "drag_other_app") }
      let start = gestureHit(global(drag.start), draw: false, observation)
      if let reason = start.refusal { return Self.refusal(reason) }
      let endPoint = global(drag.end)
      let endInside = frame.contains(endPoint) && drag.expect == nil
      if endInside {
        let end = gestureHit(endPoint, draw: false, observation)
        if let reason = end.refusal { return Self.refusal(reason == "stale_target" ? "drop_target_changed" : reason) }
        if AgentRules.sameControl(start.control, end.control) { return ("refused", "use_click") }
      } else if let reason = dropRefusal(endPoint, expect: drag.expect, observation) {
        return ("refused", reason)
      }
    } else if case .draw(let d) = command {
      if let reason = AgentRules.drawAppRefusal(bundle: front.bundleIdentifier ?? "") { return ("refused", reason) }
      // Every stroke's start and end, read now: the start again just before each down, the end
      // just before each up. A stroke that ends on a control, a field or a drop target is a drop.
      for stroke in d.strokes {
        for point in [stroke.first, stroke.last].compactMap({ $0 }) {
          if let reason = gestureHit(global(point), draw: true, observation).refusal { return Self.refusal(reason) }
        }
      }
    }
    if simulate { return ("done", drag == nil ? "would_draw" : "would_drag") }
    guard claim(token) else { return stopped(token) }
    var hooks = AgentGestureRun.Hooks()
    // Which check ended a held gesture, for one stderr line (codes only): the run itself reports
    // every such end as `released_mid_drag`.
    var why = "none"
    hooks.live = { [self] in
      guard let reason = Self.gestureStop(current: self.token == token, paused: paused(),
                                          latched: AgentStopLatch.shared.tripped,
                                          secure: IsSecureEventInputEnabled(), inSharedApp: restrictionHolds())
      else { return true }
      why = reason
      return false
    }
    var checks = 0
    hooks.steady = {
      checks += 1
      guard let reason = Self.unsteady(observation, windows: checks % 2 == 0) else { return true }
      why = reason
      return false
    }
    hooks.point = { x, y in map.quartz(CGPoint(x: x + 0.5, y: y + 0.5)) }
    if let restriction {
      // By value: the binding ends with this operation, and a takeover may release later.
      let pid = restriction.pid, app = restriction.app
      hooks.outside = { app?.isTerminated != false || NSWorkspace.shared.frontmostApplication?.processIdentifier != pid }
      hooks.owns = { [self] x, y in
        let ax = AgentAX(budget: 0.2)
        guard let hit = Self.hit(at: map.quartz(CGPoint(x: x + 0.5, y: y + 0.5)), ax), !ax.expired else { return false }
        return restrictionHolds() && permitsHit(AgentAX.pid(hit))
      }
    }
    hooks.beforeDown = { [self] index, x, y in
      // Stroke 0 was checked above right before run(); every later stroke reads its pixel again.
      guard index > 0 else { return nil }
      let point = map.quartz(CGPoint(x: x + 0.5, y: y + 0.5))
      return gestureHit(point, draw: drag == nil, observation).refusal
    }
    if let drag {
      let endPoint = global(drag.end)
      let inside = frame.contains(endPoint) && drag.expect == nil
      hooks.beforeUp = { [self] _, _, _ in
        if inside {
          return gestureHit(endPoint, draw: false, observation).refusal == nil ? nil : AgentGestureRun.dropChanged
        }
        return dropRefusal(endPoint, expect: drag.expect, observation) == nil ? nil : AgentGestureRun.dropChanged
      }
    } else {
      // Each stroke's end, read again at the moment of its up, as a drag's drop is.
      hooks.beforeUp = { [self] _, x, y in
        let point = map.quartz(CGPoint(x: x + 0.5, y: y + 0.5))
        return gestureHit(point, draw: true, observation).refusal == nil ? nil : AgentGestureRun.dropChanged
      }
    }
    // `posted` follows the `tag` of the same event. The stamp it records is the one meant, never
    // what the event reads back: a bare tag reads as 0 and would make any `seen` acknowledge.
    var meant: UInt32 = 0
    hooks.tag = { [self] event in
      let stamp = locked { () -> UInt32 in
        sequence &+= 1
        return sequence
      }
      meant = stamp
      return Self.stamp(event, stamp)
    }
    hooks.posted = { [self] _, kind in
      let stamp = meant
      locked {
        let time = now
        if times.posted == nil { times.posted = time }
        if kind == .down && times.effect == nil { times.effect = time }
        last = stamp
      }
    }
    gestureOpen(true)
    defer { gestureOpen(false) }
    var run = AgentGestureRun(drag: drag != nil, plan: plan, button: button, mods: mods,
                              ledger: AgentInputLedger.shared, hooks: hooks)
    let baseline = inputBaseline(token, keyboard: !mods.isEmpty)
    let result = run.run()
    if result.0 == "unknown_effect" {
      fputs("gesture \(result.1 ?? "unknown") posted=\(run.count)/\(plan.events.count) why=\(why)\n", stderr)
    }
    if result.0 == "stopped" { return stopped(token) }
    guard result.0 == "done" else { return result }
    return confirmed(baseline)
  }

  /// A plain folder in an app that opens folders, or in Finder. Never a file, a package, a hidden
  /// or system folder, and never in a denied, protected or terminal app.
  private func openFolder(_ path: String, app: String?, token: Int, simulate: Bool) -> (String, String?) {
    let fm = FileManager.default
    guard AgentFolderPath.allowed(path) else { return ("refused", "not_folder") }
    let resolved = URL(fileURLWithPath: path).resolvingSymlinksInPath()
    var directory: ObjCBool = false
    guard fm.fileExists(atPath: resolved.path, isDirectory: &directory) else { return ("refused", "folder_not_found") }
    switch Self.folderTarget(resolved.path, isDirectory: directory.boolValue,
                             isPackage: NSWorkspace.shared.isFilePackage(atPath: resolved.path)) {
    case let reason?: return ("refused", reason)
    case nil: break
    }
    let bundle = app ?? "com.apple.finder"
    if let reason = Self.folderAppRefusal(bundle) { return ("refused", reason) }
    guard let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle),
          Bundle(url: appURL)?.bundleIdentifier?.lowercased() == bundle.lowercased() else {
      return ("refused", "app_not_found")
    }
    if AgentExclusions.isProtected(bundle: bundle, url: appURL) || AgentExclusions.isHostApp(bundle: bundle, url: appURL) {
      return ("refused", "denied_app")
    }
    let folder = URL(fileURLWithPath: resolved.path, isDirectory: true)
    guard app == nil || Self.opensFolders(appURL, folder: folder) else { return ("refused", "not_folder_app") }
    if simulate { return ("done", "would_open_folder") }
    guard claim(token) else { return stopped(token) }
    let done = DispatchSemaphore(value: 0)
    var opened: pid_t?
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = true
    NSWorkspace.shared.open([folder], withApplicationAt: appURL, configuration: configuration) { running, error in
      if error == nil, let running, !running.isTerminated,
         running.bundleIdentifier?.lowercased() == bundle.lowercased() { opened = running.processIdentifier }
      done.signal()
    }
    guard done.wait(timeout: .now() + 3) == .success, let pid = opened, pid > 0,
          let id = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier,
          AgentJSON.label(id, 255) != nil else { return ("unknown_effect", nil) }
    // Done only once that app is in front: the next look then sees the folder.
    let until = Date().addingTimeInterval(1.5)
    while NSWorkspace.shared.frontmostApplication?.processIdentifier != pid {
      guard Date() < until, live(token) else { return ("unknown_effect", "not_front") }
      usleep(50_000)
    }
    locked { times.opened = (id, pid) }
    return ("done", nil)
  }

  /// One source file in a code editor, never in a terminal, a launcher or a script runner. The
  /// file is handed to the editor with `NSWorkspace.open(_:withApplicationAt:)` and never run.
  private func openFile(_ path: String, app: String?, token: Int, simulate: Bool) -> (String, String?) {
    guard AgentFilePath.allowed(path) else { return ("refused", "not_file") }
    let resolved = URL(fileURLWithPath: path).resolvingSymlinksInPath()
    guard let attributes = try? FileManager.default.attributesOfItem(atPath: resolved.path),
          let type = attributes[.type] as? FileAttributeType else { return ("refused", "file_not_found") }
    if let reason = Self.fileTarget(resolved.path, isRegular: type == .typeRegular,
                                    isPackage: NSWorkspace.shared.isFilePackage(atPath: resolved.path)) {
      return ("refused", reason)
    }
    let file = URL(fileURLWithPath: resolved.path, isDirectory: false)
    // With no editor named, the file's own default app opens it only when that app is an editor.
    let bundle = app ?? NSWorkspace.shared.urlForApplication(toOpen: file).flatMap { Bundle(url: $0)?.bundleIdentifier }
    guard let bundle else { return ("refused", "no_editor") }
    if let reason = Self.fileAppRefusal(bundle) { return ("refused", reason) }
    guard let appURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle),
          Bundle(url: appURL)?.bundleIdentifier?.lowercased() == bundle.lowercased() else {
      return ("refused", "app_not_found")
    }
    if AgentExclusions.isProtected(bundle: bundle, url: appURL) || AgentExclusions.isHostApp(bundle: bundle, url: appURL) {
      return ("refused", "denied_app")
    }
    if simulate { return ("done", "would_open_file") }
    guard claim(token) else { return stopped(token) }
    let done = DispatchSemaphore(value: 0)
    var opened: pid_t?
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = true
    NSWorkspace.shared.open([file], withApplicationAt: appURL, configuration: configuration) { running, error in
      if error == nil, let running, !running.isTerminated,
         running.bundleIdentifier?.lowercased() == bundle.lowercased() { opened = running.processIdentifier }
      done.signal()
    }
    guard done.wait(timeout: .now() + 3) == .success, let pid = opened, pid > 0,
          let id = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier,
          AgentJSON.label(id, 255) != nil else { return ("unknown_effect", nil) }
    // Done only once that editor is in front: the next look then sees the file.
    let until = Date().addingTimeInterval(1.5)
    while NSWorkspace.shared.frontmostApplication?.processIdentifier != pid {
      guard Date() < until, live(token) else { return ("unknown_effect", "not_front") }
      usleep(50_000)
    }
    locked { times.opened = (id, pid) }
    return ("done", nil)
  }

  /// Why a resolved path is not a file to open, or nil. Pure.
  static func fileTarget(_ resolved: String, isRegular: Bool, isPackage: Bool) -> String? {
    // A link may point anywhere: the place it leads to is checked like the path itself.
    guard AgentFilePath.allowed(resolved) else { return "not_file" }
    guard isRegular, !isPackage else { return "not_file" }
    return nil
  }

  /// Why this app may not open a file, or nil: only a code editor (`AgentFiles.isEditor`) may. Pure.
  static func fileAppRefusal(_ bundle: String) -> String? {
    if AgentPolicy.isDenied(bundle) { return "denied_app" }
    if AgentPolicy.isTerminal(bundle) { return "terminal" }
    if !AgentFiles.isEditor(bundle) { return "no_editor" }
    return nil
  }

  /// Why a resolved path is not a folder to open, or nil. Pure.
  static func folderTarget(_ resolved: String, isDirectory: Bool, isPackage: Bool) -> String? {
    // A link may point anywhere: the place it leads to is checked like the path itself.
    guard AgentFolderPath.allowed(resolved) else { return "not_folder" }
    guard isDirectory, !isPackage else { return "not_folder" }
    return nil
  }

  /// Why this app may not open a folder, or nil. Pure.
  static func folderAppRefusal(_ bundle: String) -> String? {
    if AgentPolicy.isDenied(bundle) { return "denied_app" }
    if AgentPolicy.isTerminal(bundle) { return "terminal" }
    return nil
  }

  /// Launch Services lists the app for folders, or its own document types name folders.
  static func opensFolders(_ app: URL, folder: URL) -> Bool {
    let standard = app.standardizedFileURL
    if NSWorkspace.shared.urlsForApplications(toOpen: folder).contains(where: { $0.standardizedFileURL == standard }) {
      return true
    }
    let types = Bundle(url: app)?.infoDictionary?["CFBundleDocumentTypes"] as? [[String: Any]] ?? []
    return declaresFolders(types)
  }

  static func declaresFolders(_ types: [[String: Any]]) -> Bool {
    types.contains { type in
      let content = type["LSItemContentTypes"] as? [String] ?? []
      let os = type["CFBundleTypeOSTypes"] as? [String] ?? []
      return content.contains { ["public.folder", "public.directory"].contains($0.lowercased()) }
        || os.contains("fold")
    }
  }

  /// An app by exact name first, then by the name a person says, from the app index. Only one
  /// clear winner opens; a tie answers `app_ambiguous`, nothing found `app_not_found`.
  static func resolveSpoken(_ raw: String) -> (url: URL?, reason: String?) {
    let index = AgentAppIndex.shared.snapshot()
    // A spoken name uses the same exact-name tie rules as the desktop.
    if index.built && !raw.contains("/") && !raw.contains(".") {
      switch AgentAppNames.match(raw, index.entries) {
      case .one(let entry, .exact): return AgentAppIndex.resolve(raw, in: [entry])
      case .choose(_, .exact): return (nil, "app_ambiguous")
      default: break
      }
    }
    if let url = resolveApp(raw) { return (url, nil) }
    guard index.built else { return (nil, "app_not_found") }
    return AgentAppIndex.resolve(raw, in: index.entries)
  }

  private struct WindowTarget {
    let app: NSRunningApplication
    let window: AXUIElement
    let id: UInt32
    let frame: CGRect
    let goal: CGRect
  }

  // A pair needs two unambiguous running applications, one of them
  // frontmost. Never pick a background window based on its title or z-order.
  private func arrange(_ layout: AgentLayout, _ names: [String], _ observation: AgentObservation,
                       _ token: Int, _ simulate: Bool) -> (String, String?) {
    guard let area = observation.workArea, !area.isEmpty, let frontID = observation.window,
          let original = observation.windowFrame, observation.focused?.isSecure != true,
          let front = NSWorkspace.shared.frontmostApplication,
          front.processIdentifier == observation.pid, front.bundleIdentifier == observation.bundleID
    else { return ("stale_target", nil) }
    var apps: [NSRunningApplication] = []
    for name in names {
      guard !AgentPolicy.isDeniedName(name) else { return ("refused", "denied_app") }
      let matches = NSWorkspace.shared.runningApplications.filter {
        $0.activationPolicy == .regular && $0.localizedName?.lowercased() == name.lowercased()
      }
      guard matches.count == 1 else { return ("refused", "layout_windows") }
      apps.append(matches[0])
    }
    if layout != .pair { apps = [front] }
    let pids = Set(apps.map(\.processIdentifier))
    guard pids.contains(observation.pid), pids.count == apps.count else { return ("refused", "layout_windows") }
    let display = CGRect(origin: observation.map.origin, size: observation.map.size)
    var targets: [WindowTarget] = []
    let hold = SecureInputHold.now()
    for (app, goal) in zip(apps, layout.frames(area)) {
      let pid = app.processIdentifier
      // The app holding secure input: its windows are never read or moved while it holds it.
      if hold.holder != nil && hold.blocks(pid) { return ("refused", AgentRules.heldInput) }
      guard let bundle = app.bundleIdentifier, !bundle.isEmpty, !host(pid),
            !AgentExclusions.isProtected(app), !AgentPolicy.isTerminal(bundle),
            !AgentExclusions.isHost(pid: pid, bundle: bundle, url: app.bundleURL)
      else { return ("refused", "denied_app") }
      let ax = AgentAX(budget: 0.35)
      let owner = AXUIElementCreateApplication(pid)
      guard let window = ax.element(owner, kAXFocusedWindowAttribute) ?? ax.element(owner, kAXMainWindowAttribute),
            AgentAX.pid(window) == pid, let frame = ax.frame(window), !frame.isEmpty,
            display.contains(frame), let id = LiveElements.windowID(pid: pid, frame: frame),
            ax.string(window, kAXSubroleAttribute) == kAXStandardWindowSubrole,
            ax.bool(window, kAXMinimizedAttribute) == false, ax.bool(window, "AXFullScreen") == false,
            ax.bool(window, kAXModalAttribute) == false,
            ax.settable(window, kAXSizeAttribute), ax.settable(window, kAXPositionAttribute)
      else { return ("refused", "layout_windows") }
      if layout == .pair {
        guard let windows = ax.value(owner, kAXWindowsAttribute) as? [AXUIElement],
              windows.count == 1, CFEqual(windows[0], window) else { return ("refused", "layout_windows") }
      }
      if pid == observation.pid && (id != frontID || !AgentLayout.matches(frame, original)) {
        return ("stale_target", nil)
      }
      targets.append(WindowTarget(app: app, window: window, id: id, frame: frame, goal: goal))
    }
    guard !simulate else { return ("done", "would_arrange") }
    // Recheck target identity and Stop before each write. A stop after a
    // partial resize is uncertain, never an invitation to post a rollback.
    // The target app is checked as well: one that turned on secure input since is never read or moved.
    func inControl(_ pid: pid_t) -> Bool {
      live(token) && AgentRules.elementHoldRefusal(SecureInputHold.now(), pid: pid) == nil &&
        NSWorkspace.shared.frontmostApplication?.processIdentifier == observation.pid
    }
    func current(_ target: WindowTarget, settling: Bool = false) -> CGRect? {
      let pid = target.app.processIdentifier
      let control = { inControl(pid) }
      guard control() else { return nil }
      let ax = AgentAX(budget: 0.22)
      guard !target.app.isTerminated, AgentAX.pid(target.window) == pid else { return nil }
      var frame: CGRect?
      let lookup = { () -> UInt32? in
        frame = ax.frame(target.window)
        return frame.flatMap { LiveElements.windowID(pid: pid, frame: $0) }
      }
      let matches = settling ? AgentLayout.sameWindow(target.id, live: control, lookup: lookup)
                             : lookup() == target.id
      guard matches, ax.bool(target.window, kAXMinimizedAttribute) == false,
            ax.bool(target.window, "AXFullScreen") == false, ax.bool(target.window, kAXModalAttribute) == false,
            control() else { return nil }
      return frame
    }
    for target in targets {
      guard let frame = current(target), AgentLayout.matches(frame, target.frame) else {
        return attempted ? ("unknown_effect", "layout_changed") : ("stale_target", nil)
      }
      if AgentLayout.matches(frame, target.goal) { continue }
      var size = target.goal.size, point = target.goal.origin
      guard let dimensions = AXValueCreate(.cgSize, &size), let position = AXValueCreate(.cgPoint, &point)
      else { return ("unknown_effect", nil) }
      let resize = { AXUIElementSetAttributeValue(target.window, kAXSizeAttribute as CFString, dimensions) }
      let move = { AXUIElementSetAttributeValue(target.window, kAXPositionAttribute as CFString, position) }
      let result = dispatchAX(token, target.window, { index in
        guard let frame = current(target, settling: index > 0) else { return false }
        return index > 0 || AgentLayout.matches(frame, target.frame)
      }, [resize, move, resize])
      guard result.0 == "done" else { return result }
    }
    let deadline = now + 0.32
    repeat {
      if targets.allSatisfy({ target in current(target).map { AgentLayout.matches($0, target.goal) } == true }) {
        locked { times.effect = now }
        return ("done", nil)
      }
      if !live(token) { break }
      usleep(12_000)
    } while now < deadline
    return ("unknown_effect", "layout_unverified")
  }

  // MARK: Place (t83, 5.4)

  private struct PlaceWindow {
    let app: NSRunningApplication
    let window: AXUIElement
    let id: UInt32
    let frame: CGRect
    let goal: CGRect
    let moves: Bool
  }

  /// The standard windows of an app that can be moved: not minimized, full screen or modal.
  private static func movableWindows(_ owner: AXUIElement, pid: pid_t, _ ax: AgentAX) -> [AXUIElement] {
    let windows = ax.value(owner, kAXWindowsAttribute) as? [AXUIElement] ?? []
    return windows.filter { window in
      AgentAX.pid(window) == pid && ax.string(window, kAXSubroleAttribute) == kAXStandardWindowSubrole
        && ax.bool(window, kAXMinimizedAttribute) != true && ax.bool(window, "AXFullScreen") != true
        && ax.bool(window, kAXModalAttribute) != true
    }
  }

  /// Up to 4 windows of running apps to slots, checked whole before any moves. Each target passes
  /// the denied, protected, terminal and Persi checks; a title picks one window of an app, and a
  /// tie or no match moves nothing. Writes are size, position, size, or position first when the
  /// window changes display, with the identity checks of `arrange` before each.
  private func place(_ targets: [AgentPlaceTarget], _ observation: AgentObservation, _ token: Int,
                     _ simulate: Bool) -> (String, String?) {
    if let reason = AgentWindowSlots.checkPlacement(targets) { return ("refused", reason) }
    guard let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier == observation.pid,
          front.bundleIdentifier == observation.bundleID else { return ("stale_target", nil) }
    let hold = SecureInputHold.now()
    if observation.focused?.isSecure == true || hold.blocksLook { return ("refused", "secure_field") }
    let primary = AgentDisplays.primaryHeight
    let screens = NSScreen.screens
    let frames = screens.map { AgentLayout.quartz($0.frame, primaryHeight: primary) }
    let visible = screens.map { AgentLayout.quartz($0.visibleFrame, primaryHeight: primary) }
    let observed = CGRect(origin: observation.map.origin, size: observation.map.size)
    var windows: [PlaceWindow] = []
    var used = Set<UInt32>()
    for target in targets {
      if AgentPolicy.isDenied(target.bundleId) { return ("refused", "denied_app") }
      if AgentPolicy.isTerminal(target.bundleId) { return ("refused", "terminal") }
      let running = NSWorkspace.shared.runningApplications.filter {
        $0.activationPolicy == .regular && $0.bundleIdentifier?.lowercased() == target.bundleId.lowercased()
      }
      guard let app = running.first else { return ("refused", "layout_not_running") }
      guard running.count == 1 else { return ("refused", "layout_windows") }
      let pid = app.processIdentifier
      if hold.holder != nil && hold.blocks(pid) { return ("refused", AgentRules.heldInput) }
      guard let bundle = app.bundleIdentifier, !host(pid), !AgentExclusions.isProtected(app),
            !AgentExclusions.isHost(pid: pid, bundle: bundle, url: app.bundleURL) else { return ("refused", "denied_app") }
      let ax = AgentAX(budget: 0.35)
      let owner = AXUIElementCreateApplication(pid)
      let window: AXUIElement
      if let title = target.title {
        let wanted = title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let named = Self.movableWindows(owner, pid: pid, ax).filter {
          (ax.string($0, kAXTitleAttribute) ?? "").lowercased().contains(wanted)
        }
        guard named.count == 1 else { return ("refused", "layout_windows") }
        window = named[0]
      } else {
        guard let main = ax.element(owner, kAXFocusedWindowAttribute) ?? ax.element(owner, kAXMainWindowAttribute)
        else { return ("refused", "layout_windows") }
        window = main
      }
      guard AgentAX.pid(window) == pid, ax.string(window, kAXSubroleAttribute) == kAXStandardWindowSubrole,
            ax.bool(window, kAXMinimizedAttribute) != true, ax.bool(window, "AXFullScreen") != true,
            ax.bool(window, kAXModalAttribute) != true, ax.settable(window, kAXSizeAttribute),
            ax.settable(window, kAXPositionAttribute), let frame = ax.frame(window), !frame.isEmpty,
            // The source window is on the observed display, as `arrange` requires.
            observed.contains(frame), let id = LiveElements.windowID(pid: pid, frame: frame),
            used.insert(id).inserted else { return ("refused", "layout_windows") }
      guard let current = AgentWindowSlots.display(.same, current: frames.firstIndex { $0.contains(frame) } ?? -1,
                                                   displays: frames),
            let goalDisplay = AgentWindowSlots.display(target.display, current: current, displays: frames)
      else { return ("refused", "layout_windows") }
      let fractions = AgentWindowSlots.fractions(target.slot) ?? AgentWindowSlots.keep(frame, from: visible[current])
      let goal = AgentWindowSlots.rect(fractions, in: visible[goalDisplay])
      windows.append(PlaceWindow(app: app, window: window, id: id, frame: frame, goal: goal,
                                 moves: goalDisplay != current))
    }
    // Goal frames that overlap on one display are refused whole, `same` slots included.
    for i in windows.indices {
      for j in windows.indices where j > i && windows[i].goal.insetBy(dx: 1, dy: 1).intersects(windows[j].goal) {
        return ("refused", "layout_overlap")
      }
    }
    if simulate { return ("done", "would_place") }
    // The target app is checked as well: one that turned on secure input since is never read or moved.
    func inControl(_ pid: pid_t) -> Bool {
      live(token) && AgentRules.elementHoldRefusal(SecureInputHold.now(), pid: pid) == nil
        && NSWorkspace.shared.frontmostApplication?.processIdentifier == observation.pid
    }
    // Why the last identity read failed, for one stderr line (codes and sizes only; t95 run 2,
    // place_halves ended `changed_between_steps` after the first write with no way to tell which).
    var why = "none"
    func current(_ target: PlaceWindow, settling: Bool = false) -> CGRect? {
      let pid = target.app.processIdentifier
      let control = { inControl(pid) }
      guard control() else { why = "control"; return nil }
      guard !target.app.isTerminated, AgentAX.pid(target.window) == pid else { why = "app"; return nil }
      let ax = AgentAX(budget: 0.22)
      var frame: CGRect?
      var seen: UInt32?
      let lookup = { () -> UInt32? in
        frame = ax.frame(target.window)
        seen = frame.flatMap { LiveElements.windowID(pid: pid, frame: $0) }
        return seen
      }
      let matches = settling ? AgentLayout.sameWindow(target.id, live: control, lookup: lookup) : lookup() == target.id
      guard matches else {
        let size = frame.map { "\(Int($0.width))x\(Int($0.height))" } ?? "none"
        why = seen == nil ? "window_unlisted ax=\(size) settling=\(settling)" : "window_other ax=\(size)"
        return nil
      }
      guard ax.bool(target.window, kAXMinimizedAttribute) != true,
            ax.bool(target.window, "AXFullScreen") != true else { why = "window_state"; return nil }
      guard control() else { why = "control"; return nil }
      return frame
    }
    for target in windows {
      guard let frame = current(target), AgentLayout.matches(frame, target.frame) else {
        return attempted ? ("unknown_effect", "layout_changed") : ("stale_target", nil)
      }
      if AgentLayout.matches(frame, target.goal) { continue }
      var size = target.goal.size, point = target.goal.origin
      guard let dimensions = AXValueCreate(.cgSize, &size), let position = AXValueCreate(.cgPoint, &point)
      else { return ("unknown_effect", nil) }
      let resize = { AXUIElementSetAttributeValue(target.window, kAXSizeAttribute as CFString, dimensions) }
      let move = { AXUIElementSetAttributeValue(target.window, kAXPositionAttribute as CFString, position) }
      // To another display: move first, so the old display never clamps the size.
      let writes = AgentWindowSlots.writes(movesDisplay: target.moves).map { $0 == .size ? resize : move }
      var step = 0
      let result = dispatchAX(token, target.window, { index in
        step = index
        guard let frame = current(target, settling: index > 0) else { return false }
        if index == 0, !AgentLayout.matches(frame, target.frame) { why = "frame_moved" }
        return index > 0 || AgentLayout.matches(frame, target.frame)
      }, writes)
      guard result.0 == "done" else {
        fputs("place \(result.0) \(result.1 ?? "none") step=\(step)/\(writes.count) why=\(why)\n", stderr)
        return result
      }
    }
    let deadline = now + 0.32
    var clamped = false
    repeat {
      let frames = windows.map { current($0) }
      if zip(windows, frames).allSatisfy({ target, frame in
        guard let frame else { return false }
        return AgentLayout.matches(frame, target.goal) || AgentWindowSlots.clampedFits(frame, goal: target.goal)
      }) {
        clamped = zip(windows, frames).contains { !AgentLayout.matches($1 ?? .null, $0.goal) }
        locked { times.effect = now }
        return ("done", clamped ? "layout_clamped" : nil)
      }
      if !live(token) { break }
      usleep(12_000)
    } while now < deadline
    return ("unknown_effect", "layout_unverified")
  }

  /// `window`: the focused standard window of the front app, on the display that holds most of
  /// it. Denied apps, terminals and secure focus refuse; Stop and the front app are checked before
  /// every write. Never a background window, and never one picked by its title.
  private func window(_ action: AgentWindowAction, _ observation: AgentObservation, _ token: Int,
                      _ simulate: Bool) -> (String, String?) {
    guard let frontID = observation.window, let original = observation.windowFrame,
          let front = NSWorkspace.shared.frontmostApplication,
          front.processIdentifier == observation.pid, front.bundleIdentifier == observation.bundleID
    else { return ("stale_target", nil) }
    if observation.focused?.isSecure == true || SecureInputHold.now().blocksLook { return ("refused", "secure_field") }
    let pid = front.processIdentifier
    guard let bundle = front.bundleIdentifier, !bundle.isEmpty, !host(pid),
          !AgentExclusions.isProtected(front), !AgentPolicy.isTerminal(bundle),
          !AgentExclusions.isHost(pid: pid, bundle: bundle, url: front.bundleURL)
    else { return ("refused", "denied_app") }
    let owner = AXUIElementCreateApplication(pid)
    let ax = AgentAX(budget: 0.35)
    // Electron apps often leave out the minimized and modal flags: only a true one refuses.
    guard let window = ax.element(owner, kAXFocusedWindowAttribute) ?? ax.element(owner, kAXMainWindowAttribute),
          AgentAX.pid(window) == pid, ax.string(window, kAXSubroleAttribute) == kAXStandardWindowSubrole,
          ax.bool(window, kAXMinimizedAttribute) != true, ax.bool(window, kAXModalAttribute) != true
    else { return ("refused", "no_window") }
    func state(_ ax: AgentAX) -> AgentWindowState? {
      guard let frame = ax.frame(window), !frame.isEmpty else { return nil }
      return AgentWindowState(frame: frame, fullScreen: ax.bool(window, "AXFullScreen") == true,
                              canFullScreen: ax.settable(window, "AXFullScreen"),
                              canResize: ax.settable(window, kAXSizeAttribute) && ax.settable(window, kAXPositionAttribute))
    }
    guard let before = state(ax),
          let id = LiveElements.windowID(pid: pid, frame: before.frame, fullScreen: before.fullScreen)
    else { return ("refused", "no_window") }
    guard id == frontID, AgentLayout.matches(before.frame, original) else { return ("stale_target", nil) }
    let primary = AgentDisplays.primaryHeight
    let displays = NSScreen.screens.map {
      AgentWindowDisplay(frame: AgentLayout.quartz($0.frame, primaryHeight: primary),
                         visible: AgentLayout.quartz($0.visibleFrame, primaryHeight: primary))
    }
    guard let display = AgentWindow.display(for: before.frame, among: displays) else { return ("stale_target", nil) }
    let last = AgentWindowMemory.shared.last(id)
    let step = AgentWindow.plan(action, before, display: display, last: last)
    switch step {
    case .fullScreen, .frame: if simulate { return ("done", "would_window") }
    case .finish, .refuse: break
    }
    func inControl() -> Bool {
      live(token) && !SecureInputHold.now().blocksLook && !front.isTerminated &&
        NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
    }
    func read() -> AgentWindowState? {
      guard inControl(), AgentAX.pid(window) == pid, let now = state(AgentAX(budget: 0.22)) else { return nil }
      // t93: in full screen Chrome's AX frame leaves out its toolbar strip, so no window list row
      // matches that frame (t91: AX 860 tall, captured window 948). The same AX window is then
      // known by its window id, still this app's own.
      let same = LiveElements.windowID(pid: pid, frame: now.frame, fullScreen: now.fullScreen) == id
        || (now.fullScreen && LiveElements.windowOwned(id, pid: pid))
      guard same, inControl() else { return nil }
      return now
    }
    func post(_ writes: [AgentWindowWrite]) -> (String, String?) {
      var work: [() -> AXError] = []
      for write in writes {
        switch write {
        case .fullScreen(let on):
          let value: CFBoolean = on ? kCFBooleanTrue : kCFBooleanFalse
          work.append { AXUIElementSetAttributeValue(window, "AXFullScreen" as CFString, value) }
        case .size(var size):
          guard let value = AXValueCreate(.cgSize, &size) else { return ("unknown_effect", nil) }
          work.append { AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, value) }
        case .position(var point):
          guard let value = AXValueCreate(.cgPoint, &point) else { return ("unknown_effect", nil) }
          work.append { AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, value) }
        }
      }
      return dispatchAX(token, window, { index in
        guard inControl() else { return false }
        if index == 0 { return read().map { AgentLayout.matches($0.frame, before.frame) } ?? false }
        // AX can report the new frame a beat before WindowServer does.
        let settle = AgentAX(budget: 0.22)
        return AgentLayout.sameWindow(id, live: inControl, lookup: {
          settle.frame(window).flatMap {
            LiveElements.windowID(pid: pid, frame: $0, fullScreen: settle.bool(window, "AXFullScreen") == true)
          }
        })
      }, work)
    }
    let result = AgentWindow.run(step, action: action, before: before, display: display, post: post, read: read,
                                 live: { [self] in live(token) }, now: { ProcessInfo.processInfo.systemUptime },
                                 pause: { usleep(UInt32(AgentWindow.poll * 1_000_000)) })
    if result.outcome == "done", result.frame != nil { locked { times.effect = now } }
    AgentWindowMemory.shared.record(id, AgentWindow.remember(action, step: step, outcome: result.outcome,
                                                             before: before.frame, measured: result.frame,
                                                             last: last))
    return (result.outcome, result.reason)
  }

  // MARK: Delivery

  /// Reads stay on the short system-wide timeout; an action waits up to 1 s for the app to finish.
  private func dispatchAX(_ token: Int, _ target: AXUIElement, _ live: (Int) -> Bool,
                          _ work: [() -> AXError]) -> (String, String?) {
    _ = AXUIElementSetMessagingTimeout(target, 1)
    defer { _ = AXUIElementSetMessagingTimeout(target, 0) }
    let result = Self.steps(work, live: live, claim: { claim(token) })
    if result.outcome == "stopped" {
      // Stopped after a step went: the app may have acted (focus moved, secure input started).
      return result.posted ? ("unknown_effect", "changed_between_steps") : stopped(token)
    }
    return (result.outcome, nil)
  }

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  private func source() -> CGEventSource? {
    let source = CGEventSource(stateID: .privateState)
    source?.userData = Self.tag(0)
    return source
  }

  /// One event. A down or any other new input posts only while the act is live; an up that
  /// releases what this act pressed always goes (round 2, H1), and the ledger keeps it out only
  /// after a stop, when `releaseAll` posts it instead. A down never posts without its up built.
  /// A positioning move or a chord's modifier may change the picture on its own.
  /// Track it for release, but start proof only at the intended event.
  static func beginsEffect(_ event: CGEventType, positioning: Bool) -> Bool {
    !positioning && event != .flagsChanged
  }

  private func send(_ event: CGEvent?, _ token: Int, down: AgentInputLedger.Entry? = nil,
                    releasing upEvent: CGEvent? = nil, up: AgentInputLedger.Entry? = nil, positioning: Bool = false) -> Bool {
    guard let event else { return false }
    if down != nil && upEvent == nil { return false }
    sequence &+= 1
    let stamp = sequence
    // An up is already in the ledger. Do not even read its fields outside the lock:
    // the takeover thread may be tagging and posting it right now.
    if let up {
      guard AgentInputLedger.shared.post(event, up: up, stamp: { Self.stamp($0, stamp) },
                                         allowed: { live(token) }) else { return false }
      last = stamp
      return true
    }
    guard Self.stamp(event, stamp) else { return false }
    // Keys under any secure input. A button down or a wheel step once the holder is unknown or in
    // front, or owns the window at the pointer: read at the moment of posting, so a password
    // prompt or holder window that came forward after the last check gets nothing.
    let keyboard = event.type == .keyDown || event.type == .keyUp || event.type == .flagsChanged
    let pointer = event.type == .scrollWheel || event.type == .leftMouseDown || event.type == .rightMouseDown
      || event.type == .otherMouseDown
    touch()
    // The window list is read before the ledger's lock, which the takeover tap takes on Esc or
    // a takeover, so a stop never waits for it. Under the lock only the holder and the front app
    // are read again (no window list, no Accessibility): if either changed, nothing posts.
    var holding: SecureInputHold.Holding?
    if pointer {
      if let restriction {
        let ax = AgentAX(budget: 0.2)
        guard let hit = Self.hit(at: event.location, ax), AgentAX.pid(hit) == restriction.pid, !ax.expired else {
          return false
        }
      }
      let check = SecureInputHold.pointerCheck(at: event.location)
      if check.blocked { return false }
      holding = check.holding
    }
    // Secure input can switch on between two keys; nothing more is typed once it does.
    let posted = AgentInputLedger.shared.post(event, down: down, releasing: upEvent, allowed: {
      guard live(token), !(keyboard && IsSecureEventInputEnabled()),
            !(pointer && !(holding.map { SecureInputHold.pointerCheckStands(before: $0, now: .now()) } ?? false))
      else { return false }
      locked {
        let time = now
        if times.posted == nil { times.posted = time }
        if times.effect == nil && Self.beginsEffect(event.type, positioning: positioning) { times.effect = time }
      }
      return true
    })
    if posted { last = stamp }
    return posted
  }

  /// Every posted sequence must finish in the same request without physical takeover.
  /// For a sequence that includes keys, also track the tap's own keyboard acknowledgements.
  private struct InputBaseline {
    let token: Int
    let inputs: UInt64
    let keys: UInt64?
  }

  private func inputBaseline(_ token: Int, keyboard: Bool) -> InputBaseline {
    InputBaseline(token: token, inputs: ownerInputs(), keys: keyboard ? keyEvents().helper : nil)
  }

  /// A tap that missed a whole run cannot be trusted to hear double Escape until it hears a key.
  static func keyTapDeaf(since: UInt64?, keysNow: UInt64) -> Bool { since.map { keysNow == $0 } ?? false }

  /// Only the tap's acknowledgement of the last stamped event proves delivery. An unrelated
  /// update to a window, focus or text field must never let an unacknowledged sequence continue.
  private func confirmed(_ baseline: InputBaseline) -> (String, String?) {
    let deadline = now + 0.4
    while now < deadline {
      let seen = acknowledged()
      guard live(baseline.token) else { return stopped(baseline.token) }
      guard ownerInputs() == baseline.inputs else { return ("unknown_effect", "user_input") }
      if seen >= last {
        locked { times.acked = now }
        return ("done", nil)
      }
      usleep(4000)
    }
    if let keys = baseline.keys {
      let heard = keyEvents()
      if heard.helper == keys { locked { keyTapBlindAt = heard.all } }
      fputs("key_ack tap=missed seen=\(acknowledged()) last=\(last) \(heard.log) since=\(heard.helper &- keys)\n", stderr)
    }
    return ("unknown_effect", "ack_timeout")
  }

  /// How long the app gets to handle one run of typed text before focus and the field are read.
  static let typingSettleMicros: useconds_t = 60_000

  private func move(_ point: CGPoint, _ token: Int, positioning: Bool = false) -> Bool {
    send(CGEvent(mouseEventSource: source(), mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left),
         token, positioning: positioning)
  }

  /// `recheck` runs after hover and before every button down.
  private func click(_ point: CGPoint, _ button: AgentButton, _ count: Int, _ token: Int,
                     recheck: () -> Bool) -> Posted {
    guard move(point, token, positioning: true) else { return .stopped }
    for index in 1...count {
      guard live(token) else { return .stopped }
      guard recheck() else { return .changed }
      guard let pair = Self.clickEvents(point, button, index: index, source: source) else { return .failed }
      let (down, up) = pair
      guard send(down, token, down: .button(button), releasing: up) else { return .stopped }
      usleep(25_000)
      guard send(up, token, up: .button(button)) else { return .stopped }
      if index < count { usleep(45_000) }
    }
    return .ok
  }

  /// One wheel step at `point`. A new wheel event takes the cursor's current location, which may
  /// still be the old one while the move to `point` is queued: the location is set, so the
  /// secure-input check before posting reads the point the step is meant for.
  static func wheel(at point: CGPoint, dx: Int, dy: Int, source: CGEventSource?) -> CGEvent? {
    let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: Int32(-dy),
                        wheel2: Int32(-dx), wheel3: 0)
    event?.location = point
    return event
  }

  /// `step` runs before every step after the first; a reason stops the scroll there.
  private func scroll(_ point: CGPoint, _ dx: Int, _ dy: Int, _ token: Int, step check: () -> String?) -> Posted {
    guard move(point, token, positioning: true) else { return .stopped }
    let steps = max(1, min(25, Int((Double(max(abs(dx), abs(dy))) / 240).rounded(.up))))
    var sentX = 0
    var sentY = 0
    for step in 1...steps {
      let x = dx * step / steps - sentX
      let y = dy * step / steps - sentY
      sentX += x
      sentY += y
      if step > 1 {
        guard live(token) else { return .stopped }
        if check() != nil { return .changed }
      }
      guard send(Self.wheel(at: point, dx: x, dy: y, source: source()), token) else { return .stopped }
      usleep(12_000)
    }
    return .ok
  }

  /// Every up is built before the first down posts; `before` runs just before the main key.
  private func press(_ stroke: AgentKeys.Stroke, _ token: Int, before: () -> Bool = { true }) -> Posted {
    guard let events = Self.pressEvents(stroke, source: source) else { return .failed }
    let downs = events.modifiers
    let keyDown = events.keyDown
    let keyUp = events.keyUp
    // On an abort the caller releases the ledger, which holds every modifier pressed here.
    var pressed = 0
    for item in downs {
      guard send(item.down, token, down: .key(item.code), releasing: item.up, positioning: true) else { return .stopped }
      pressed += 1
      usleep(4000)
    }
    guard live(token) else { return .stopped }
    guard before() else { return .changed }
    guard send(keyDown, token, down: .key(stroke.code), releasing: keyUp) else { return .stopped }
    usleep(8000)
    guard send(keyUp, token, up: .key(stroke.code)) else { return .stopped }
    for item in downs.prefix(pressed).reversed() {
      guard send(item.up, token, up: .key(item.code)) else { return .stopped }
      usleep(4000)
    }
    return .ok
  }

  /// Unicode events in short runs; newlines as Return. A Tab was refused before anything posted.
  /// Before every run after the first, and after each Return, the same field must still have
  /// focus in the same app with secure input off, or typing stops (round 2, H1).
  /// The focused field's text length minus its selection (what typing replaces), or nil when
  /// the field does not say.
  private func fieldLength(_ element: AXUIElement?) -> Int? {
    guard let element else { return nil }
    let ax = AgentAX(budget: 0.2)
    guard let length = (ax.value(element, kAXNumberOfCharactersAttribute) as? NSNumber)?.intValue
      ?? ax.string(element, kAXValueAttribute)?.utf16.count else { return nil }
    var selected = 0
    if let raw = ax.value(element, kAXSelectedTextRangeAttribute), CFGetTypeID(raw) == AXValueGetTypeID() {
      var range = CFRange()
      if AXValueGetValue(raw as! AXValue, .cfRange, &range) { selected = max(0, range.length) }
    }
    return max(0, length - selected)
  }

  private func type(_ text: String, _ token: Int, focused: AXUIElement?, pid: pid_t,
                    role: String, name: String) -> (String, String?) {
    if let reason = AgentRules.typedText(text, events: true) { return ("refused", reason) }
    // Round 3, R3-3: the same plan is costed and then typed. Text over the shared bound is refused
    // before any event, and typing stops when the plan's worst-case time is spent, which is the
    // time the desktop added to this act's reply deadline.
    let plan = AgentTyping.plan(text)
    if let reason = AgentTyping.admit(plan) { return ("refused", reason) }
    let began = ProcessInfo.processInfo.systemUptime
    var sent = false
    var typedUnits = 0
    let baseline = fieldLength(focused)
    // Count each run separately. Seeing an earlier key does not prove a later run reached the tap.
    var key = inputBaseline(token, keyboard: true)
    let overdue = { AgentTyping.overdue(elapsed: ProcessInfo.processInfo.systemUptime - began, plan: plan) }
    // A control key can submit a form. Require proof that the preceding text landed.
    let plainText = !text.contains("\n") && !text.contains("\r") && !text.contains("\t")
    // Why the last `ready` said no: the tap never saw the text already sent, or focus moved.
    var ackMissed = false
    var interrupted: (String, String?)?
    let ready = { [self] () -> Bool in
      guard live(token) else { return false }
      if !sent { return stillFocused(focused, pid: pid, role: role, name: name) }
      let ack = confirmed(key)
      guard ack.0 == "done" else {
        if ack.1 == "ack_timeout" { ackMissed = true } else { interrupted = ack }
        return false
      }
      usleep(Self.typingSettleMicros)
      guard live(token), stillFocused(focused, pid: pid, role: role, name: name) else { return false }
      return AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: baseline, now: fieldLength(focused),
                                          typed: typedUnits, plain: plainText)
    }
    let flush = { [self] (piece: String) -> Posted in
      let units = Array(piece.utf16)
      guard !units.isEmpty else { return .ok }
      guard ready() else { return .changed }
      guard let pair = Self.typedRunEvents(units, source: source) else { return .failed }
      let (down, up) = pair
      // The deadline is read last, right before the run posts: past it, nothing more is typed.
      if overdue() { return .late }
      key = inputBaseline(token, keyboard: true)
      guard send(down, token, down: .key(0), releasing: up) else { return .stopped }
      usleep(3000)
      guard send(up, token, up: .key(0)) else { return .stopped }
      sent = true
      typedUnits += units.count
      usleep(5000)
      return .ok
    }
    let late = { sent ? ("unknown_effect", AgentTyping.deadlineReason) : ("refused", AgentTyping.deadlineReason) }
    for segment in plan {
      switch segment {
      case .run(let piece):
        let flushed = flush(piece)
        if flushed == .late { return late() }
        guard flushed == .ok else {
          return interrupted ?? outcome(flushed, key, changed: AgentRules.typingStop(ackMissed: ackMissed))
        }
      case .returnKey:
        guard ready() else {
          return interrupted ?? (sent ? "unknown_effect" : "stale_target", AgentRules.typingStop(ackMissed: ackMissed))
        }
        if overdue() { return late() }
        key = inputBaseline(token, keyboard: true)
        let pressed = press(AgentKeys.Stroke(code: 36, flags: [], modifiers: []), token)
        guard pressed == .ok else { return outcome(pressed, key, changed: "focus_changed") }
        sent = true
        typedUnits += 1
        let ack = confirmed(key)
        guard ack.0 == "done" else { return ack }
        guard stillFocused(focused, pid: pid, role: role, name: name) else { return ("unknown_effect", "focus_changed") }
      case .tabKey:
        // A Tab moves focus to a field nobody judged; `typedText` refuses it before this loop.
        return sent ? ("unknown_effect", "focus_key_in_text") : ("refused", "focus_key_in_text")
      }
    }
    return confirmed(key)
  }

  /// An app by bundle id, name, `.app` name or path. Only installed or running apps resolve.
  static func resolveApp(_ raw: String) -> URL? {
    let quotes = CharacterSet(charactersIn: "\"'\u{201c}\u{201d}\u{2018}\u{2019}")
    let name = raw.trimmingCharacters(in: .whitespaces).trimmingCharacters(in: quotes)
    guard !name.isEmpty else { return nil }
    let workspace = NSWorkspace.shared
    if name.contains("."), !name.contains(" "), !name.contains("/"), !name.lowercased().hasSuffix(".app"),
       let url = workspace.urlForApplication(withBundleIdentifier: name) { return url }
    var base = (name as NSString).lastPathComponent
    if base.lowercased().hasSuffix(".app") { base = String(base.dropLast(4)) }
    let wanted = base.lowercased()
    if wanted == "finder" { return installedBundle(base, folders: []) }
    // Before the index is ready, a running Windows launcher is a last resort.
    let running = workspace.runningApplications.filter { $0.localizedName?.lowercased() == wanted }
    for app in running {
      if let url = app.bundleURL, AgentAppEntry.place(path: url.path, bundleId: app.bundleIdentifier ?? "") != .proxy {
        return url
      }
    }
    return installedBundle(base, folders: AgentAppIndex.folders) ?? running.compactMap(\.bundleURL).first
  }

  static func installedBundle(_ base: String, folders: [String],
                              coreServices: String = "/System/Library/CoreServices") -> URL? {
    guard !base.isEmpty, !base.contains("/"), !base.contains("\0") else { return nil }
    let fm = FileManager.default
    func bundle(_ folder: String, _ entry: String) -> URL? {
      let url = URL(fileURLWithPath: folder, isDirectory: true).appendingPathComponent(entry)
      var directory: ObjCBool = false
      guard fm.fileExists(atPath: url.appendingPathComponent("Contents/Info.plist").path,
                          isDirectory: &directory), !directory.boolValue else { return nil }
      return url
    }
    let wanted = base.lowercased() + ".app"
    // Finder is the only exception. Don't scan the other CoreServices agents.
    if wanted == "finder.app" { return bundle(coreServices, "Finder.app") }
    var proxy: URL?
    for folder in folders {
      let candidate: URL
      if let direct = bundle(folder, base + ".app") {
        candidate = direct
      } else {
        guard let items = try? fm.contentsOfDirectory(atPath: folder),
              let match = items.first(where: { $0.lowercased() == wanted }),
              let url = bundle(folder, match) else { continue }
        candidate = url
      }
      let id = Bundle(url: candidate)?.bundleIdentifier ?? ""
      if AgentAppEntry.place(path: candidate.resolvingSymlinksInPath().path, bundleId: id) != .proxy {
        return candidate
      }
      if proxy == nil { proxy = candidate }
    }
    return proxy
  }
}

// MARK: - Apps and folders by name

// Finding an app or a folder by the name a person says. The helper builds the app index and runs
// the folder search; `AgentAppNames` is the native mirror of `appNames.ts`, so an `open` with a
// spoken name (an older desktop, or a planner line) resolves the same way on both sides. Every name
// is untrusted text: it is compared, never followed, and no path crosses the pipe for an app.

/// One app of the index. `url` stays in this process; only the bundle id and names are sent.
struct AgentAppEntry: Equatable {
  let bundleId: String
  var names: [String]
  var running: Bool
  var url: URL?
  /// Where the bundle lives, as a class; the path never crosses the pipe. Mirror of `AppPlace`.
  var place: Place = .other

  enum Place: String, CaseIterable {
    case system, applications, home, other, proxy
  }

  var json: AgentJSONObject {
    ["bundleId": bundleId, "names": names, "running": running, "place": place.rawValue]
  }

  /// Lower case bundle id prefixes of virtual-machine and Windows-layer shims. Mirror of appNames.ts.
  static let proxyPrefixes = ["com.parallels.winapp.", "com.parallels.vm.", "com.vmware.proxyapp.",
                              "com.codeweavers.crossoverhelper."]

  /// The class of an app at `path`. A shim opens an app inside a virtual machine or a Windows
  /// layer: Parallels and VMware put them in a folder named like "Applications (Parallels)", and
  /// each tool gives them its own bundle id prefix. Pure.
  static func place(path: String?, bundleId: String, home: String = NSHomeDirectory()) -> Place {
    let id = bundleId.lowercased()
    if proxyPrefixes.contains(where: { id.hasPrefix($0) }) { return .proxy }
    guard let path else { return .other }
    let parts = path.split(separator: "/").map(String.init)
    let proxyFolder = parts.dropLast().contains { part in
      let lower = part.lowercased()
      return ["applications (parallels)", "applications (vmware fusion)", "applications (crossover)"].contains(lower)
    }
    if proxyFolder { return .proxy }
    let folder = (path as NSString).deletingLastPathComponent
    if folder == "/System/Applications" || folder == "/System/Applications/Utilities"
      || folder.hasPrefix("/System/Applications/") { return .system }
    if folder == "/Applications" || folder.hasPrefix("/Applications/") {
      return .applications
    }
    if folder.hasPrefix("/System/Library/CoreServices") { return .system }
    let homeApps = (home as NSString).appendingPathComponent("Applications")
    if folder == homeApps || folder.hasPrefix(homeApps + "/") { return .home }
    return .other
  }
}

/// Mirror of `appNames.ts`: tiers exact, alias, initials, all words, spelling. Pure.
enum AgentAppNames {
  static let maxIndex = 4000
  static let maxNames = 6
  static let maxChoices = 4
  static let minSpelling = 4

  enum Tier: String { case exact, alias, initials, words, spelling }

  enum Match<T> {
    case one(T, Tier)
    case choose([T], Tier)
    case none([T])
  }

  /// `APP_ALIASES`, compact form to bundle ids in order of preference. AgentTests checks it
  /// against appNames.ts.
  static let aliases: [String: [String]] = [
    "vscode": ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders", "com.vscodium"],
    "vscodium": ["com.vscodium"],
    "vsc": ["com.microsoft.VSCode"],
    "code": ["com.microsoft.VSCode", "com.vscodium"],
    "vscodeinsiders": ["com.microsoft.VSCodeInsiders"],
    "chrome": ["com.google.Chrome"],
    "googlechrome": ["com.google.Chrome"],
    "canary": ["com.google.Chrome.canary"],
    "word": ["com.microsoft.Word"],
    "msword": ["com.microsoft.Word"],
    "excel": ["com.microsoft.Excel"],
    "msexcel": ["com.microsoft.Excel"],
    "powerpoint": ["com.microsoft.Powerpoint"],
    "ppt": ["com.microsoft.Powerpoint"],
    "outlook": ["com.microsoft.Outlook"],
    "onenote": ["com.microsoft.onenote.mac"],
    "teams": ["com.microsoft.teams2", "com.microsoft.teams"],
    "msteams": ["com.microsoft.teams2", "com.microsoft.teams"],
    "microsoftteams": ["com.microsoft.teams2", "com.microsoft.teams"],
    "zoom": ["us.zoom.xos"],
    "zoomus": ["us.zoom.xos"],
    "imessage": ["com.apple.MobileSMS"],
    "messages": ["com.apple.MobileSMS"],
    "texts": ["com.apple.MobileSMS"],
    "sms": ["com.apple.MobileSMS"],
    "systempreferences": ["com.apple.systempreferences"],
    "systemsettings": ["com.apple.systempreferences"],
    "appstore": ["com.apple.AppStore"],
    "ical": ["com.apple.iCal"],
    "calendar": ["com.apple.iCal"],
    "applecalendar": ["com.apple.iCal"],
    "addressbook": ["com.apple.AddressBook"],
    "contacts": ["com.apple.AddressBook"],
    "mail": ["com.apple.mail"],
    "applemail": ["com.apple.mail"],
    "email": ["com.apple.mail"],
    "itunes": ["com.apple.Music"],
    "applemusic": ["com.apple.Music"],
    "appletv": ["com.apple.TV"],
    "quicktime": ["com.apple.QuickTimePlayerX"],
    "quicktimeplayer": ["com.apple.QuickTimePlayerX"],
    "activitymonitor": ["com.apple.ActivityMonitor"],
    "taskmanager": ["com.apple.ActivityMonitor"],
    "textedit": ["com.apple.TextEdit"],
    "firefox": ["org.mozilla.firefox"],
    "edge": ["com.microsoft.edgemac"],
    "microsoftedge": ["com.microsoft.edgemac"],
    "brave": ["com.brave.Browser"],
    "arc": ["company.thebrowser.Browser"],
    "iterm": ["com.googlecode.iterm2"],
    "sublime": ["com.sublimetext.4", "com.sublimetext.3"],
    "sublimetext": ["com.sublimetext.4", "com.sublimetext.3"],
    "intellij": ["com.jetbrains.intellij", "com.jetbrains.intellij.ce"],
    "pycharm": ["com.jetbrains.pycharm", "com.jetbrains.pycharm.ce"],
    "webstorm": ["com.jetbrains.WebStorm"],
    "androidstudio": ["com.google.android.studio"],
    "whatsapp": ["net.whatsapp.WhatsApp"],
    "telegram": ["ru.keepcoder.Telegram", "org.telegram.desktop"],
    "discord": ["com.hnc.Discord"],
    "notion": ["notion.id"],
    "chatgpt": ["com.openai.chat"],
    "claude": ["com.anthropic.claudefordesktop"],
    "cloud": ["com.anthropic.claudefordesktop"],
    "clawed": ["com.anthropic.claudefordesktop"],
    "courser": ["com.todesktop.230313mzl4w4u92"],
    "vs": ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders", "com.vscodium"],
    "maps": ["com.apple.Maps"],
    "applemaps": ["com.apple.Maps"],
    "applepages": ["com.apple.iWork.Pages"],
    "photoboost": ["com.apple.PhotoBooth"],
    "photoboot": ["com.apple.PhotoBooth"],
    "applephotobooth": ["com.apple.PhotoBooth"],
    "applechess": ["com.apple.Chess"],
    "chessgame": ["com.apple.Chess"],
    "applenotes": ["com.apple.Notes"],
    "applekeynote": ["com.apple.iWork.Keynote"],
    "microsoftpowerpoint": ["com.microsoft.Powerpoint"],
    "textmessages": ["com.apple.MobileSMS"],
    "findmy": ["com.apple.findmy"],
    "photoshop": ["com.adobe.Photoshop"],
    "1password": ["com.1password.1password", "com.agilebits.onepassword7"],
    "onepassword": ["com.1password.1password", "com.agilebits.onepassword7"],
  ]

  private static func isLetter(_ s: Unicode.Scalar) -> Bool {
    switch s.properties.generalCategory {
    case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter: return true
    default: return false
    }
  }

  private static func isNumber(_ s: Unicode.Scalar) -> Bool {
    switch s.properties.generalCategory {
    case .decimalNumber, .letterNumber, .otherNumber: return true
    default: return false
    }
  }

  private static func isMark(_ s: Unicode.Scalar) -> Bool {
    switch s.properties.generalCategory {
    case .nonspacingMark, .spacingMark, .enclosingMark: return true
    default: return false
    }
  }

  /// `nameWords`: accents off, lower case, `.app` off, `&` as "and", a digit after a lower-case
  /// letter starts a word, anything that is not a letter or digit separates words.
  static func words(_ raw: String) -> [String] {
    var scalars = String.UnicodeScalarView()
    for scalar in raw.decomposedStringWithCompatibilityMapping.unicodeScalars where !isMark(scalar) {
      scalars.append(scalar)
    }
    var text = String(scalars).lowercased()
    if text.hasSuffix(".app") { text.removeLast(4) }
    text = text.replacingOccurrences(of: "&", with: " and ")
    var out = String.UnicodeScalarView()
    var previous: Unicode.Scalar?
    for scalar in text.unicodeScalars {
      if let previous, previous.properties.generalCategory == .lowercaseLetter, isNumber(scalar) {
        out.append(" ")
      }
      out.append(isLetter(scalar) || isNumber(scalar) ? scalar : " ")
      previous = scalar
    }
    return String(out).split(separator: " ").map(String.init)
  }

  static func compact(_ raw: String) -> String { words(raw).joined() }

  private static let edges: Set<String> = ["the", "my", "a", "an", "app", "application", "program", "browser"]
  private static let folderNouns: Set<String> = ["project", "projects", "repo", "repos", "repository", "folder",
                                                 "directory", "workspace", "codebase"]

  /// `spokenWords`: the words as said, "dot" joining a name ("zoom dot us" is "zoom.us").
  static func spokenWords(_ raw: String) -> [String] {
    let all = words(raw)
    return all.enumerated().filter { $0.element != "dot" || $0.offset == 0 || $0.offset == all.count - 1 }
      .map(\.element)
  }

  /// `GENERIC_KINDS`: a kind of app said alone never picks an app by a shared word or a slip.
  static let genericKinds: Set<String> = ["browser", "webbrowser", "internetbrowser", "editor", "codeeditor", "ide"]

  static func isGeneric(_ raw: String) -> Bool {
    genericKinds.contains(spokenWords(raw).filter { !["the", "my", "a", "an"].contains($0) }.joined())
  }

  /// `editDistance` past this is not measured.
  static let distanceCap = 4

  static func queryWords(_ raw: String, folder: Bool) -> [String] {
    var list = spokenWords(raw)
    while list.count > 1, edges.contains(list[0]) { list.removeFirst() }
    while list.count > 1, edges.contains(list[list.count - 1]) { list.removeLast() }
    if folder {
      while list.count > 1, folderNouns.contains(list[list.count - 1]) { list.removeLast() }
    }
    return list
  }

  /// Restricted Damerau-Levenshtein on UTF-16 units, as in JS, stopping early past `max`.
  static func editDistance(_ a: String, _ b: String, max limit: Int = Int.max / 2) -> Int {
    let a = Array(a.utf16), b = Array(b.utf16)
    if abs(a.count - b.count) > limit { return limit + 1 }
    var rows = [[Int]](repeating: [], count: a.count + 1)
    for i in 0...a.count { rows[i] = [Int](repeating: 0, count: b.count + 1); rows[i][0] = i }
    if b.count > 0 { for j in 1...b.count { rows[0][j] = j } }
    if a.isEmpty { return b.count }
    for i in 1...a.count {
      var best = Int.max
      if !b.isEmpty {
        for j in 1...b.count {
          let cost = a[i - 1] == b[j - 1] ? 0 : 1
          var value = min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost)
          if i > 1, j > 1, a[i - 1] == b[j - 2], a[i - 2] == b[j - 1] { value = min(value, rows[i - 2][j - 2] + 1) }
          rows[i][j] = value
          best = min(best, value)
        }
      }
      if best > limit { return limit + 1 }
    }
    return rows[a.count][b.count]
  }

  /// `heard`: the hearing errors speech recognition makes on names, folded before spelling.
  static func heard(_ compact: String) -> String {
    var text = compact.replacingOccurrences(of: "ph", with: "f").replacingOccurrences(of: "ck", with: "k")
    let units = text.utf16.count
    if units > 2, text.hasSuffix("ey") { text = String(text.dropLast(2)) + "i" }
    else if units > 2, text.hasSuffix("ie") { text = String(text.dropLast(2)) + "i" }
    else if units > 1, text.hasSuffix("y") { text = String(text.dropLast()) + "i" }
    var out = ""
    let characters = Array(text)
    var i = 0
    while i < characters.count {
      let c = characters[i]
      if i + 1 < characters.count, characters[i + 1] == c, c.isASCII, c.isLowercase {
        out.append(c)
        i += 2
      } else {
        out.append(c)
        i += 1
      }
    }
    return out
  }

  static func allowedErrors(_ length: Int) -> Int { length < minSpelling ? 0 : length < 8 ? 1 : 2 }

  /// The first sound of a compact, hearing-folded form: "c", "k" and "q" sound alike.
  static func firstSound(_ folded: String) -> String {
    guard let first = folded.first else { return "" }
    return first == "c" || first == "q" ? "k" : String(first)
  }

  /// An installer or uninstaller is never the app a person means when the app itself is there.
  static let installerWords: Set<String> = ["install", "installer", "uninstall", "uninstaller"]

  struct Candidate<T> {
    let entry: T
    let key: String
    let names: [String]
    let bundleId: String?
    let order: Int
    /// `rank(of:)`; nil for folders.
    var rank: Int? = nil
  }

  static let proxyRank = 5

  /// Mirror of `appRank` in appNames.ts: a running Mac app, an Apple system app, /Applications,
  /// ~/Applications, anywhere else, and a virtual-machine shim last, running or not.
  static func rank(of entry: AgentAppEntry) -> Int {
    if entry.place == .proxy || AgentAppEntry.place(path: nil, bundleId: entry.bundleId) == .proxy { return proxyRank }
    if entry.running { return 0 }
    switch entry.place {
    case .system: return 1
    case .applications: return 2
    case .home: return 3
    case .other: return entry.url == nil && entry.bundleId.lowercased().hasPrefix("com.apple.") ? 1 : 4
    case .proxy: return proxyRank
    }
  }

  /// Mirror of `byRank`: an exact name or an alias keeps only the best rank; every tier drops a
  /// shim while a real Mac app is left.
  static func byRank<T>(_ tier: Tier, _ distinct: [Candidate<T>]) -> [Candidate<T>] {
    guard distinct.count > 1, distinct.contains(where: { $0.rank != nil }) else { return distinct }
    let real = distinct.filter { $0.rank != proxyRank }
    let pool = real.isEmpty ? distinct : real
    guard tier == .exact || tier == .alias else { return pool }
    let best = pool.map { $0.rank ?? proxyRank }.min() ?? proxyRank
    return pool.filter { ($0.rank ?? proxyRank) == best }
  }

  static func allWords(_ query: [String], _ name: [String]) -> Bool {
    guard !query.isEmpty, !name.isEmpty else { return false }
    var used = Set<Int>()
    for word in query {
      var hit = name.indices.first { !used.contains($0) && name[$0] == word }
      if hit == nil, word.utf16.count >= 3 {
        hit = name.indices.first { !used.contains($0) && name[$0].hasPrefix(word) }
      }
      guard let found = hit else { return false }
      used.insert(found)
    }
    return true
  }

  /// A spelling match must start with the same sound, so "Xcode" never opens an app named "Code"
  /// on a Mac without Xcode. `strict` (the helper's own fallback) is kept for callers; both agree.
  static func rank<T>(_ raw: String, _ candidates: [Candidate<T>], folder: Bool,
                      aliases: [String: [String]], strict: Bool = false) -> Match<T> {
    let query = queryWords(raw, folder: folder)
    let compactQuery = query.joined()
    guard !compactQuery.isEmpty else { return .none([]) }
    func pick(_ tier: Tier, _ hits: [Candidate<T>]) -> Match<T>? {
      var seen = Set<String>()
      let all = hits.sorted { $0.order < $1.order }.filter { seen.insert($0.key).inserted }
      let plain = all.filter { !installerWords.contains(words($0.names.first ?? "").first ?? "") }
      let distinct = byRank(tier, plain.isEmpty ? all : plain)
      guard let first = distinct.first else { return nil }
      if distinct.count == 1 { return .one(first.entry, tier) }
      return .choose(distinct.prefix(maxChoices).map(\.entry), tier)
    }
    let forms = candidates.map { $0.names.map(words) }
    // The words as said, edge words kept: "Find My" is FindMy, "what's app" is WhatsApp.
    let full = spokenWords(raw)
    let fullCompact = full.joined()
    if fullCompact != compactQuery {
      let fullSpaced = full.joined(separator: " ")
      var asSaid: [Candidate<T>] = []
      for (index, c) in candidates.enumerated()
        where forms[index].contains(where: { $0.joined(separator: " ") == fullSpaced || $0.joined() == fullCompact }) {
        asSaid.append(c)
      }
      if let found = pick(.exact, asSaid) { return found }
      for id in aliases[fullCompact] ?? [] {
        if let found = pick(.alias, candidates.filter { $0.bundleId?.lowercased() == id.lowercased() }) { return found }
      }
    }
    let spaced = query.joined(separator: " ")
    let trimmed = raw.trimmingCharacters(in: .whitespaces).lowercased()
    var exact: [Candidate<T>] = []
    for (index, c) in candidates.enumerated()
      where forms[index].contains(where: { $0.joined(separator: " ") == spaced || $0.joined() == compactQuery })
      || (c.bundleId.map { $0.lowercased() == trimmed } ?? false) { exact.append(c) }
    if let found = pick(.exact, exact) { return found }
    let aliased = aliases[compactQuery] != nil
    if let ids = aliases[compactQuery] {
      for id in ids {
        if let found = pick(.alias, candidates.filter { $0.bundleId?.lowercased() == id.lowercased() }) { return found }
      }
    }
    let length = compactQuery.utf16.count
    if length >= 2, length <= 4, query.count == 1 {
      var hits: [Candidate<T>] = []
      for (index, c) in candidates.enumerated()
        where forms[index].contains(where: { $0.count >= 2 && $0.compactMap(\.first).map(String.init).joined() == compactQuery }) {
        hits.append(c)
      }
      if let found = pick(.initials, hits) { return found }
    }
    // One generic noun ("the editor", "my browser") never opens an app by a shared word or a slip.
    if !folder, isGeneric(raw) { return .none([]) }
    var byWords: [Candidate<T>] = []
    for (index, c) in candidates.enumerated() where forms[index].contains(where: { allWords(query, $0) }) {
      byWords.append(c)
    }
    if let found = pick(.words, byWords) { return found }
    let folded = heard(compactQuery)
    // A name people use for one app that is not installed is never respelled into another app.
    let allowed = aliased ? 0 : allowedErrors(length)
    let scored = candidates.enumerated().map { index, c -> (c: Candidate<T>, distance: Int) in
      let distance = forms[index].map { name -> Int in
        let whole = heard(name.joined())
        let head = heard(name.prefix(Swift.max(1, query.count)).joined())
        return Swift.min(editDistance(folded, whole, max: distanceCap), editDistance(folded, head, max: distanceCap))
      }.min() ?? Int.max
      return (c, distance)
    }.sorted { $0.distance != $1.distance ? $0.distance < $1.distance : $0.c.order < $1.c.order }
    // A spelling match starts with the same sound, so "Xcode" never opens "Code". The helper's own
    // fallback (`strict`) and the shared rule now agree.
    let sameStart = { (c: Candidate<T>) -> Bool in
      c.names.contains { firstSound(heard(words($0).joined())) == firstSound(folded) }
    }
    if allowed > 0, let best = scored.first(where: { sameStart($0.c) }), best.distance <= allowed {
      if let found = pick(.spelling, scored.filter { $0.distance == best.distance && sameStart($0.c) }.map(\.c)) {
        return found
      }
    }
    // Only real neighbours: one slip more than a match, never at the cap, with the same first sound.
    // A name people use for one app that is not installed ("Word") has no neighbours to offer.
    let nearLimit = aliased ? -1 : Swift.min(distanceCap, allowedErrors(length) + 1)
    var seen = Set<String>()
    let nearest = scored.filter {
      $0.distance <= nearLimit && $0.distance <= distanceCap && sameStart($0.c) && seen.insert($0.c.key).inserted
    }.prefix(3).map(\.c.entry)
    if nearest.isEmpty, query.count > 1 {
      // "zoom meeting": nothing has that name, but its first word is one app's own name or alias.
      if case .one(let entry, let tier) = rank(query[0], candidates, folder: folder, aliases: aliases),
         tier == .exact || tier == .alias { return .none([entry]) }
    }
    return .none(Array(nearest))
  }

  /// `matchApp`: the best rank among equals (a shim never ties with a Mac app), then index order.
  static func match(_ raw: String, _ index: [AgentAppEntry], strict: Bool = false) -> Match<AgentAppEntry> {
    let candidates = index.enumerated().compactMap { i, entry -> Candidate<AgentAppEntry>? in
      let rank = Self.rank(of: entry)
      return entry.names.isEmpty ? nil : Candidate(entry: entry, key: entry.bundleId.lowercased(), names: entry.names,
                                                   bundleId: entry.bundleId, order: rank * 1_000_000 + i, rank: rank)
    }
    return rank(raw, candidates, folder: false, aliases: aliases, strict: strict)
  }

  /// A folder by its name, for the folder search's own ranking. Pure.
  static func matchFolder(_ raw: String, _ names: [String]) -> Match<Int> {
    let candidates = names.enumerated().map { i, name in
      Candidate(entry: i, key: String(i), names: [name], bundleId: nil, order: i)
    }
    return rank(raw, candidates, folder: true, aliases: [:])
  }
}

// MARK: - Folder paths

/// Mirror of `isFolderPath` in protocol.ts: absolute, normalised, no hidden part, no package,
/// cache, dependency or Library part, not under a system root. Pure.
enum AgentFolderPath {
  static let maxPath = 1024
  static let packages = ["app", "bundle", "framework", "plugin", "kext", "appex", "xpc", "pkg", "mpkg",
                         "photoslibrary", "musiclibrary", "xcarchive", "lproj"]
  /// Lower case, compared without regard to case: macOS folders are case-insensitive, so `library`
  /// is `Library`. Mirror of `FOLDER_SKIPPED` and `FOLDER_ROOTS` in protocol.ts.
  static let skipped: Set<String> = ["node_modules", "library", "caches", "deriveddata", "pods", ".trash"]
  static let roots = ["system", "private", "dev", "bin", "sbin", "usr", "etc", "var", "tmp", "cores", "opt", "library"]

  static func isPackage(_ part: String) -> Bool {
    guard let dot = part.lastIndex(of: "."), dot != part.startIndex else { return false }
    let suffix = part[part.index(after: dot)...].lowercased()
    return packages.contains(suffix)
  }

  static func allowed(_ path: String) -> Bool {
    let units = path.utf16.count
    guard units >= 2, units <= maxPath, path.hasPrefix("/"), !path.hasSuffix("/"),
          !AgentJSON.controlled(path, allowBreaks: false) else { return false }
    let parts = path.dropFirst().split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    if let first = parts.first, roots.contains(first.lowercased()) { return false }
    return parts.allSatisfy { part in
      !part.isEmpty && part != "." && part != ".." && !part.hasPrefix(".") && !isPackage(part)
        && !skipped.contains(part.lowercased())
    }
  }
}

// MARK: - Files

/// Mirror of `isFilePath` in protocol.ts: the folder rules for every part, and a last part whose
/// extension is on `LIVE_AGENT_FILE_EXTENSIONS`. Pure.
enum AgentFilePath {
  static let extensions = ["py", "ts", "tsx", "js", "jsx", "mjs", "cjs", "go", "rs", "cs", "java", "kt", "swift",
                           "rb", "php", "c", "cpp", "h", "json", "toml", "md", "yaml", "yml",
                           "html", "htm", "css", "scss", "vue", "svelte"]

  static func allowed(_ path: String) -> Bool {
    guard AgentFolderPath.allowed(path) else { return false }
    let name = (path as NSString).lastPathComponent
    guard let dot = name.lastIndex(of: "."), dot != name.startIndex else { return false }
    let ext = name[name.index(after: dot)...].lowercased()
    return !ext.isEmpty && extensions.contains(ext)
  }
}

/// Code editors: the only apps a file opens in, and the only apps whose window's document is read.
enum AgentFiles {
  /// Mirror of `FOLDER_EDITOR_BUNDLE_IDS` in appNames.ts, lower case; JetBrains IDEs by prefix.
  static let editors: Set<String> = [
    "com.microsoft.vscode", "com.microsoft.vscodeinsiders", "com.vscodium", "com.todesktop.230313mzl4w4u92",
    "com.exafunction.windsurf", "dev.zed.zed", "dev.zed.zed-preview", "com.sublimetext.4", "com.sublimetext.3",
    "com.apple.dt.xcode", "com.panic.nova", "com.barebones.bbedit", "com.macromates.textmate",
    "com.google.android.studio",
  ]

  static func isEditor(_ bundle: String) -> Bool {
    let id = bundle.lowercased()
    return editors.contains(id) || id.hasPrefix("com.jetbrains.")
  }

  /// Whether a look reads the front window's document: only when the desktop asked for it
  /// (`observe.document`) and only for a code editor. A desktop that never asks never gets one.
  static func readsDocument(asked: Bool, bundle: String) -> Bool {
    asked && isEditor(bundle)
  }

  /// The path an editor window's `AXDocument` names (a file URL, or a path), when it passes
  /// `AgentFolderPath`; nil for anything else. Pure.
  static func documentPath(_ raw: String?) -> String? {
    guard let raw, !raw.isEmpty, raw.utf16.count <= 4096 else { return nil }
    let path: String
    if raw.hasPrefix("/") {
      path = raw
    } else if let url = URL(string: raw), url.isFileURL {
      path = url.standardizedFileURL.path
    } else {
      return nil
    }
    return AgentFolderPath.allowed(path) ? path : nil
  }
}

// MARK: - Spotlight

/// One bounded Spotlight metadata query, run on the calling thread's run loop. The predicate is
/// built by the caller with its arguments; no caller text is ever a format string.
enum AgentSpotlight {
  static func paths(_ predicate: NSPredicate, scopes: [Any], within seconds: TimeInterval, cap: Int)
    -> (paths: [String], complete: Bool) {
    let query = NSMetadataQuery()
    query.predicate = predicate
    query.searchScopes = scopes
    query.notificationBatchingInterval = 0.05
    guard query.start() else { return ([], false) }
    let until = Date().addingTimeInterval(seconds)
    var timedOut = false
    while query.isGathering && query.resultCount < cap {
      if Date() >= until { timedOut = true; break }
      _ = RunLoop.current.run(mode: .default, before: min(until, Date().addingTimeInterval(0.02)))
    }
    query.disableUpdates()
    let count = min(query.resultCount, cap)
    var paths: [String] = []
    paths.reserveCapacity(count)
    for index in 0..<count {
      if let item = query.result(at: index) as? NSMetadataItem,
         let path = item.value(forAttribute: NSMetadataItemPathKey) as? String { paths.append(path) }
    }
    let complete = !timedOut && !query.isGathering && query.resultCount <= cap
    query.stop()
    return (paths, complete)
  }
}

// MARK: - Folder search

enum AgentFolders {
  static let maxResults = 20
  static let maxQuery = 100

  /// Spotlight wildcards and escapes are removed: the query is a name, never a pattern.
  static func pattern(_ query: String) -> String? {
    let clean = AgentText.line(query, max: maxQuery).filter { $0 != "*" && $0 != "?" && $0 != "\\" }
    let trimmed = clean.trimmingCharacters(in: .whitespaces)
    return trimmed.isEmpty ? nil : "*" + trimmed + "*"
  }

  /// A folder path may be offered: its own parts pass `AgentFolderPath`, it is a directory and not
  /// a package. `isPackage` is NSWorkspace's file package test.
  static func usable(_ path: String, isDirectory: (String) -> Bool, isPackage: (String) -> Bool) -> Bool {
    AgentFolderPath.allowed(path) && isDirectory(path) && !isPackage(path)
  }

  /// Best first: the folder search's own ranking of the name, then shallower paths.
  static func order(_ query: String, _ paths: [String]) -> [String] {
    let names = paths.map { ($0 as NSString).lastPathComponent }
    let wanted = AgentAppNames.queryWords(query, folder: true).joined(separator: " ")
    func score(_ index: Int) -> Int {
      let name = AgentAppNames.words(names[index]).joined(separator: " ")
      if name == wanted { return 0 }
      if name.hasPrefix(wanted) { return 1 }
      return 2
    }
    return paths.indices.sorted { a, b in
      let sa = score(a), sb = score(b)
      if sa != sb { return sa < sb }
      let da = paths[a].split(separator: "/").count, db = paths[b].split(separator: "/").count
      if da != db { return da < db }
      return paths[a] < paths[b]
    }.map { paths[$0] }
  }

  /// Runs on a background thread. Stops after `within` seconds; `complete` false when cut short.
  static func search(_ query: String, limit: Int, within: TimeInterval = 0.3) -> (folders: [(name: String, path: String)], complete: Bool) {
    guard let pattern = Self.pattern(query) else { return ([], true) }
    let predicate = NSPredicate(format: "kMDItemContentType == %@ && kMDItemFSName LIKE[cd] %@",
                                "public.folder", pattern)
    let found = AgentSpotlight.paths(predicate, scopes: [NSMetadataQueryUserHomeScope], within: within, cap: 200)
    let fm = FileManager.default
    let kept = found.paths.filter { path in
      Self.usable(path, isDirectory: { candidate in
        var directory: ObjCBool = false
        return fm.fileExists(atPath: candidate, isDirectory: &directory) && directory.boolValue
      }, isPackage: { NSWorkspace.shared.isFilePackage(atPath: $0) })
    }
    let ordered = order(query, kept)
    let folders = ordered.prefix(limit).compactMap { path -> (name: String, path: String)? in
      let name = AgentText.line((path as NSString).lastPathComponent, max: 255)
      return name.isEmpty ? nil : (name, path)
    }
    return (Array(folders), found.complete && ordered.count <= limit)
  }
}

// MARK: - App index

/// The installed and running apps, built in the background at `start` and kept fresh. Paths stay
/// here; the desktop gets bundle ids and names.
final class AgentAppIndex {
  static let shared = AgentAppIndex()

  static var folders: [String] {
    ["/System/Applications", "/System/Applications/Utilities", "/Applications", "/Applications/Utilities",
     NSHomeDirectory() + "/Applications"]
  }

  private let lock = NSLock()
  private let queue = DispatchQueue(label: "persi.agent.apps", qos: .utility)
  private var entries: [AgentAppEntry] = []
  private var built = false
  private var building = false
  private var waiters: [() -> Void] = []
  private var generationValue = 0
  private var sources: [DispatchSourceFileSystemObject] = []
  private var observers: [NSObjectProtocol] = []
  private var rescan: DispatchWorkItem?

  var generation: Int { lock.lock(); defer { lock.unlock() }; return generationValue }

  func snapshot() -> (generation: Int, entries: [AgentAppEntry], built: Bool) {
    lock.lock()
    defer { lock.unlock() }
    return (generationValue, entries, built)
  }

  /// Starts the first build and the refresh sources. Main thread.
  func start() {
    lock.lock()
    let first = observers.isEmpty
    lock.unlock()
    guard first else { return }
    let center = NSWorkspace.shared.notificationCenter
    var added: [NSObjectProtocol] = []
    for name in [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didTerminateApplicationNotification] {
      added.append(center.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
        self?.refreshRunning()
      })
    }
    var watched: [DispatchSourceFileSystemObject] = []
    for folder in Self.folders {
      let fd = open(folder, O_EVTONLY)
      guard fd >= 0 else { continue }
      let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .delete],
                                                             queue: queue)
      source.setEventHandler { [weak self] in self?.scheduleRescan() }
      source.setCancelHandler { close(fd) }
      source.resume()
      watched.append(source)
    }
    lock.lock()
    observers = added
    sources = watched
    lock.unlock()
    rebuild()
  }

  /// Waits for the first build, at most `timeout`, then calls back on the main queue.
  func whenReady(timeout: TimeInterval, _ done: @escaping () -> Void) {
    lock.lock()
    if built {
      lock.unlock()
      DispatchQueue.main.async(execute: done)
      return
    }
    var called = false
    let once = { [lock] in
      lock.lock()
      let first = !called
      called = true
      lock.unlock()
      if first { DispatchQueue.main.async(execute: done) }
    }
    waiters.append(once)
    let needsBuild = !building
    lock.unlock()
    if needsBuild { rebuild() }
    DispatchQueue.main.asyncAfter(deadline: .now() + timeout) { once() }
  }

  private func scheduleRescan() {
    rescan?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.rebuild() }
    rescan = work
    queue.asyncAfter(deadline: .now() + 1, execute: work)
  }

  func rebuild() {
    lock.lock()
    building = true
    lock.unlock()
    queue.async { [weak self] in
      let running = NSWorkspace.shared.runningApplications
      let list = Self.build(folders: Self.folders, spotlight: Self.spotlightApps(), running: running.map(Self.runningFacts))
      self?.install(list)
    }
  }

  private func install(_ list: [AgentAppEntry]) {
    lock.lock()
    let changed = list != entries
    entries = list
    if changed || !built { generationValue += 1 }
    built = true
    building = false
    let ready = waiters
    waiters.removeAll()
    lock.unlock()
    ready.forEach { $0() }
  }

  private func refreshRunning() {
    queue.async { [weak self] in
      guard let self else { return }
      let running = NSWorkspace.shared.runningApplications.map(Self.runningFacts)
      self.lock.lock()
      guard self.built else { self.lock.unlock(); return }
      let next = Self.merge(running: running, into: self.entries.map { entry -> AgentAppEntry in
        var copy = entry
        copy.running = false
        return copy
      })
      if next != self.entries {
        self.entries = next
        self.generationValue += 1
      }
      self.lock.unlock()
    }
  }

  struct Running: Equatable {
    let bundleId: String
    let name: String?
    let url: URL?
    let regular: Bool
  }

  static func runningFacts(_ app: NSRunningApplication) -> Running {
    Running(bundleId: app.bundleIdentifier ?? "", name: app.localizedName, url: app.bundleURL,
            regular: app.activationPolicy == .regular)
  }

  static func validBundleID(_ id: String) -> Bool {
    let units = Array(id.utf8)
    guard (1...255).contains(units.count), let first = units.first, isAlnum(first) else { return false }
    return units.allSatisfy { isAlnum($0) || $0 == UInt8(ascii: ".") || $0 == UInt8(ascii: "-") }
  }

  private static func isAlnum(_ byte: UInt8) -> Bool {
    (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte)
  }

  /// Up to six clean, distinct names, primary first.
  static func names(_ raw: [String?]) -> [String] {
    var seen = Set<String>()
    var out: [String] = []
    for value in raw {
      var name = AgentText.line(value, max: 200)
      if name.lowercased().hasSuffix(".app") { name = String(name.dropLast(4)).trimmingCharacters(in: .whitespaces) }
      guard !name.isEmpty, seen.insert(name.lowercased()).inserted else { continue }
      out.append(name)
      if out.count == AgentAppNames.maxNames { break }
    }
    return out
  }

  /// The names an app gives itself: file name, display name, bundle name, localized name.
  static func entry(at url: URL) -> AgentAppEntry? {
    guard let bundle = Bundle(url: url), let id = bundle.bundleIdentifier, validBundleID(id) else { return nil }
    let info = bundle.infoDictionary ?? [:]
    let localized = bundle.localizedInfoDictionary ?? [:]
    let file = url.deletingPathExtension().lastPathComponent
    let list = names([file, localized["CFBundleDisplayName"] as? String, info["CFBundleDisplayName"] as? String,
                      localized["CFBundleName"] as? String, info["CFBundleName"] as? String,
                      FileManager.default.displayName(atPath: url.path)])
    return list.isEmpty ? nil : AgentAppEntry(bundleId: id, names: list, running: false, url: url,
                                              place: AgentAppEntry.place(path: url.path, bundleId: id))
  }

  /// App bundles directly in `folder` and one level below in plain folders (a suite folder).
  static func bundles(in folder: String) -> [URL] {
    let fm = FileManager.default
    guard let items = try? fm.contentsOfDirectory(atPath: folder) else { return [] }
    var found: [URL] = []
    for item in items.sorted() where !item.hasPrefix(".") {
      let url = URL(fileURLWithPath: folder, isDirectory: true).appendingPathComponent(item)
      if item.lowercased().hasSuffix(".app") {
        found.append(url)
        continue
      }
      var directory: ObjCBool = false
      guard fm.fileExists(atPath: url.path, isDirectory: &directory), directory.boolValue,
            !NSWorkspace.shared.isFilePackage(atPath: url.path),
            let inner = try? fm.contentsOfDirectory(atPath: url.path) else { continue }
      for name in inner.sorted() where !name.hasPrefix(".") && name.lowercased().hasSuffix(".app") {
        found.append(url.appendingPathComponent(name))
      }
    }
    return found
  }

  /// Spotlight finds apps outside the usual folders. Never inside another app, a Library, a
  /// hidden folder or a system root.
  static func spotlightApps() -> [URL] {
    let predicate = NSPredicate(format: "kMDItemContentType == %@", "com.apple.application-bundle")
    let found = AgentSpotlight.paths(predicate, scopes: [NSMetadataQueryLocalComputerScope], within: 2, cap: 3000)
    return found.paths.filter(admitsSpotlightPath).map { URL(fileURLWithPath: $0) }
  }

  static func admitsSpotlightPath(_ path: String) -> Bool {
    guard path.hasPrefix("/"), path.lowercased().hasSuffix(".app") else { return false }
    let parts = path.dropFirst().split(separator: "/").map(String.init)
    guard let first = parts.first, !["System", "Library", "private", "usr", "bin", "sbin", "opt", "dev", "cores"]
      .contains(first) else { return false }
    return parts.dropLast().allSatisfy { part in
      !part.hasPrefix(".") && !part.lowercased().hasSuffix(".app") && part != "Library" && part != "node_modules"
        && part != "DerivedData"
    } && !parts.last!.hasPrefix(".")
  }

  static func build(folders: [String], spotlight: [URL], running: [Running],
                    finder: String = "/System/Library/CoreServices/Finder.app") -> [AgentAppEntry] {
    var urls = folders.flatMap(bundles(in:))
    urls.append(URL(fileURLWithPath: finder))
    urls += spotlight
    var list: [AgentAppEntry] = []
    var position: [String: Int] = [:]
    for url in urls {
      guard let entry = entry(at: url) else { continue }
      let key = entry.bundleId.lowercased()
      if let index = position[key] {
        list[index].names = names(list[index].names + entry.names)
        continue
      }
      guard list.count < AgentAppNames.maxIndex else { break }
      position[key] = list.count
      list.append(entry)
    }
    return merge(running: running, into: list)
  }

  /// Running regular apps are marked and named; one missing from the index is added.
  static func merge(running: [Running], into base: [AgentAppEntry]) -> [AgentAppEntry] {
    var list = base
    var position: [String: Int] = [:]
    for (index, entry) in list.enumerated() { position[entry.bundleId.lowercased()] = index }
    for app in running where app.regular && validBundleID(app.bundleId) {
      let key = app.bundleId.lowercased()
      if let index = position[key] {
        list[index].running = true
        list[index].names = names(list[index].names + [app.name])
      } else if list.count < AgentAppNames.maxIndex {
        let named = names([app.url?.deletingPathExtension().lastPathComponent, app.name])
        guard !named.isEmpty else { continue }
        position[key] = list.count
        list.append(AgentAppEntry(bundleId: app.bundleId, names: named, running: true, url: app.url,
                                  place: AgentAppEntry.place(path: app.url?.path, bundleId: app.bundleId)))
      }
    }
    return list
  }

  /// The URL of the one app a spoken name means, or why not: `app_not_found` or `app_ambiguous`.
  static func resolve(_ raw: String, in index: [AgentAppEntry]) -> (url: URL?, reason: String?) {
    switch AgentAppNames.match(raw, index, strict: true) {
    case .one(let entry, _):
      guard let url = entry.url ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: entry.bundleId),
            Bundle(url: url)?.bundleIdentifier == entry.bundleId else { return (nil, "app_not_found") }
      return (url, nil)
    case .choose: return (nil, "app_ambiguous")
    case .none: return (nil, "app_not_found")
    }
  }
}

/// Fix 1: what the acted element shows, as an in-memory hash of its value and title. Never read
/// from a secure field, never stored as text and never sent.
enum AgentElementValue {
  final class Baseline: Sendable {
    let obs: String
    let n: Int
    let value: Int
    let valueOnly: Bool

    init(obs: String, n: Int, value: Int, valueOnly: Bool) {
      self.obs = obs
      self.n = n
      self.value = value
      self.valueOnly = valueOnly
    }

    func reply(obs: String, n: Int, value: Int?, t: Double) -> AgentJSONObject? {
      guard self.obs == obs, self.n == n, let value, self.value != value else { return nil }
      return ["changed": true, "t": t, "by": "element", "atTarget": true]
    }
  }

  static func read(_ element: AXUIElement, valueOnly: Bool, budget: TimeInterval = 0.05) -> Int? {
    let ax = AgentAX(budget: budget)
    guard let role = ax.string(element, kAXRoleAttribute) else { return nil }
    let subrole = ax.string(element, kAXSubroleAttribute)
    if secure(role: role, subrole: subrole) { return nil }
    let value = ax.value(element, kAXValueAttribute)
    let title = valueOnly ? nil : ax.string(element, kAXTitleAttribute)
    guard !ax.expired else { return nil }
    return evidence(role: role, value: value.map(describe), title: title, valueOnly: valueOnly)
  }

  static func evidence(role: String, value: String?, title: String?, valueOnly: Bool) -> Int? {
    // Losing access to a value, or just changing a title, cannot prove a text insertion.
    if valueOnly {
      guard let value, value.hasPrefix("s:") || value.hasPrefix("n:") else { return nil }
      return value.hashValue
    }
    return fingerprint(role: role, value: value, title: title)
  }

  static func secure(role: String, subrole: String?) -> Bool {
    role == "AXSecureTextField" || subrole == "AXSecureTextField"
  }

  static func describe(_ value: CFTypeRef) -> String {
    if let text = value as? String { return "s:" + text }
    if let number = value as? NSNumber { return "n:" + number.stringValue }
    if let text = value as? NSAttributedString { return "s:" + text.string }
    return "t:\(CFGetTypeID(value))"
  }

  static func fingerprint(role: String, value: String?, title: String?) -> Int {
    var hasher = Hasher()
    hasher.combine(role)
    hasher.combine(value)
    hasher.combine(title)
    return hasher.finalize()
  }
}
