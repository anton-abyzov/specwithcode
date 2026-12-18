import AppKit
import Carbon.HIToolbox

/// Input the person makes while the agent works. Pure; the tap feeds it with its own clock.
struct TakeoverMachine {
  enum Input: Equatable {
    case key(Int64)
    case click
    case panelClick
    case panelDrag(CGPoint)
    case scroll
    case move(CGPoint)
    /// One of this helper's own events; it never counts as the person's input.
    case tagged(CGPoint)
  }

  enum Output: Equatable { case escape, stop, takeover, idle, tapLost }

  static let tolerance: CGFloat = 12
  /// The window for a second Esc to stop. The pill's hint shows for exactly this long.
  static let doubleEscape: Double = 1.5
  static let idleAfter: Double = 1.5

  private(set) var working = false
  /// A drag or draw holds a button now. The desktop may send `thinking` while it runs; the
  /// person's input must still take over and release it (t83, 5.2).
  private(set) var gesture = false
  private(set) var paused = false
  private var escapeAt: Double?
  private var anchor: CGPoint?
  private var lastInput: Double = -.infinity
  private var panelClickInput: UInt64?
  // The configured stroke and an occurrence count only. No other key codes are retained.
  private var talk: AgentKeys.Stroke?
  private var talkDown: (at: Double, outside: UInt64)?
  private var lastOutside: Double = -.infinity

  mutating func configureTalk(_ canonical: String?, layout: AgentKeys.Layout) {
    talk = nil
    talkDown = nil
    guard let canonical else { return }
    let parts = canonical.lowercased().split(separator: "+").map(String.init)
    let modifiers = ["command": "cmd", "control": "ctrl", "alt": "alt", "shift": "shift"]
    let keys = parts.dropLast().compactMap { modifiers[$0] }
    guard let key = parts.last, keys.count + 1 == parts.count, !keys.isEmpty,
          AgentKeys.modifiers[key] == nil, keys.contains(where: { $0 != "shift" }) else { return }
    talk = AgentKeys.chord(keys + [key == "enter" ? "return" : key], layout: layout)
  }

  /// Only the desktop's registered shortcut callback confirms a chord. A later external
  /// press, including a repeat, invalidates it even if the modifiers are still held.
  mutating func confirmTalk(at t: Double, since prior: UInt64? = nil) -> UInt64? {
    defer { talkDown = nil }
    guard let down = talkDown, down.outside == outsidePresses,
          prior.map({ $0 &+ 1 == down.outside }) ?? true,
          t >= down.at, t - down.at < 1, !paused else { return nil }
    return down.outside
  }

  /// A fast answer may arrive before the talk modifiers have gone quiet. Never forgive
  /// an input or resume a paused machine. All input counters remain bound while waiting.
  func selectionDelay(at t: Double) -> Double? {
    guard !paused else { return nil }
    if quiet(at: t) { return 0 }
    guard t - lastOutside >= Self.idleAfter, talkDown == nil else { return nil }
    return max(0, Self.idleAfter - (t - lastInput))
  }
  /// Every input the person made, working or not, plus every gap in what the tap saw. An act is
  /// refused when this moved since the frame it was planned on.
  private(set) var inputs: UInt64 = 0
  /// The same without pointer moves: keys, clicks, scrolls and gaps. An approved step compares
  /// this, since the person moves the pointer to the pill and away again.
  private(set) var presses: UInt64 = 0
  /// During a question the person may move to the bar and type, or use the talk shortcut.
  /// An outside click, scroll, ordinary keystroke or tap gap retires the window proposal
  /// even while idle. This counter never weakens the input and quiet gates for an act.
  private(set) var outsidePresses: UInt64 = 0

  mutating func setWorking(_ on: Bool, pointer: CGPoint?) {
    working = on
    anchor = pointer
  }

  mutating func setGesture(_ on: Bool) { gesture = on }

  /// The tap missed events (a timeout): whatever happened then counts as the person's input, and
  /// it pauses work in flight at once, like a key would (round 2, H2).
  mutating func gap(at t: Double) -> [Output] {
    outsidePresses &+= 1
    lastOutside = t
    talkDown = nil
    return person(at: t)
  }

  /// Round 2, H2: 1.5 s without the person's input, working or not, before a new act may post.
  func quiet(at t: Double) -> Bool { !paused && t - lastInput >= Self.idleAfter }

  /// The person's input so far was on a pill or panel of this helper (a typed request, an
  /// Approve): it starts no quiet interval. Counts are kept; a pause is never lifted here.
  mutating func forgive() {
    guard !paused else { return }
    lastInput = -.infinity
  }

  /// AppKit sends Finish on mouse-up. A newer key, outside click, move or
  /// tap gap between down and up still belongs to the person.
  mutating func finishDictation() {
    guard panelClickInput == inputs else { return }
    panelClickInput = nil
    forgive()
  }

  private mutating func person(at t: Double, press: Bool = true) -> [Output] {
    lastInput = t
    inputs &+= 1
    if press { presses &+= 1 }
    guard working || gesture, !paused else { return [] }
    paused = true
    return [.takeover]
  }

  mutating func feed(_ input: Input, at t: Double, panelKey: Bool = false,
                     flags: CGEventFlags = [], repeated: Bool = false) -> [Output] {
    switch input {
    case .tagged(let point):
      anchor = point
      return []
    case .key(let code):
      if !panelKey && code >= 0 {
        outsidePresses &+= 1
        let modifiers: CGEventFlags = [.maskCommand, .maskControl, .maskShift, .maskAlternate, .maskSecondaryFn]
        if !repeated, let talk, code == Int64(talk.code), flags.intersection(modifiers) == talk.flags {
          talkDown = (t, outsidePresses)
        } else {
          talkDown = nil
          lastOutside = t
        }
      }
      if !repeated && code == Int64(kVK_Escape) {
        if let escapeAt, t - escapeAt <= Self.doubleEscape {
          self.escapeAt = nil
          return [.stop]
        }
        escapeAt = t
        return [.escape] + person(at: t)
      }
      return person(at: t)
    case .panelClick:
      let output = person(at: t)
      panelClickInput = inputs
      return output
    case .panelDrag(let point):
      // A small drag inside the companion may cross the motion threshold before mouse-up.
      // Preserve a continuous panel gesture only, never a key, gap or outside movement.
      let continuous = panelClickInput == inputs
      let output = feed(.move(point), at: t)
      if continuous { panelClickInput = inputs }
      return output
    case .click, .scroll:
      outsidePresses &+= 1
      lastOutside = t
      talkDown = nil
      return person(at: t)
    case .move(let point):
      guard let anchor else {
        self.anchor = point
        if paused { lastInput = t }
        return []
      }
      if hypot(point.x - anchor.x, point.y - anchor.y) > Self.tolerance {
        self.anchor = point
        lastOutside = t
        return person(at: t, press: false)
      }
      if paused { lastInput = t }
      return []
    }
  }

  /// Resumes after 1.5 s without input; the desktop observes again before acting.
  mutating func tick(at t: Double) -> Output? {
    guard paused, t - lastInput >= Self.idleAfter else { return nil }
    paused = false
    anchor = nil
    return .idle
  }
}

private func takeoverCallback(proxy: CGEventTapProxy, type: CGEventType, event: CGEvent,
                              refcon: UnsafeMutableRawPointer?) -> Unmanaged<CGEvent>? {
  if let refcon { Unmanaged<LiveTakeover>.fromOpaque(refcon).takeUnretainedValue().handle(type, event) }
  return Unmanaged.passUnretained(event)
}

/// Keep only timing and target membership for a lesson. Never retain
/// keystrokes, pointer locations or the input events themselves.
struct GuideClick {
  private var area: CGRect?
  private var result: (hit: Bool?, at: Double)?
  var panel: CGRect = .null
  var badge: CGRect = .null
  var textWindow: CGRect = .null
  func insidePanel(_ point: CGPoint) -> Bool {
    panel.contains(point) || badge.contains(point) || textWindow.contains(point)
  }
  var panelIsKey = false

  mutating func watch(_ rect: CGRect?) {
    area = rect
    result = nil
  }

  mutating func down(_ point: CGPoint, at: Double, primary: Bool) {
    guard let area, !insidePanel(point) else { return }
    result = (primary && area.contains(point), at)
  }

  mutating func key(at: Double) {
    // A key can follow a miss, but typing between capture frames must
    // preserve an on-target click or the first keyboard action.
    guard watching, !panelIsKey, actionTime == nil else { return }
    result = (nil, at)
  }

  // A miss is not a completion. Keep the target armed for the next
  // click or keyboard navigation, even when the screen is animating.
  var actionTime: Double? { result?.hit == false ? nil : result?.at }
  var watching: Bool { area != nil }

  func hit(through time: Double) -> Bool? {
    guard let result, result.at <= time else { return nil }
    return result.hit
  }
}

/// Keyboard events a listen-only tap received, split by tag. `own` carries one of this helper's
/// stamps, `unstamped` this helper's tag with sequence 0 (the source's own user data, as if the
/// stamp set on the event was lost on the way), `person` no tag. The unstamped ones are also
/// counted by event type, so a live run shows which of this helper's events lose their stamp.
/// Counts only, never a key.
struct AgentTapKeys: Equatable {
  private(set) var own: UInt64 = 0
  private(set) var unstamped: UInt64 = 0
  private(set) var person: UInt64 = 0
  private(set) var unstampedDown: UInt64 = 0
  private(set) var unstampedUp: UInt64 = 0
  private(set) var unstampedFlags: UInt64 = 0

  var all: UInt64 { own &+ unstamped &+ person }
  /// This helper's own keyboard events only. The person's keys also count as their input, so they
  /// never prove one of this helper's keys arrived.
  var helper: UInt64 { own &+ unstamped }

  mutating func count(tag: Int64, type: CGEventType) {
    if !LiveInput.isTagged(tag) {
      person &+= 1
    } else if UInt32(truncatingIfNeeded: tag) == 0 {
      unstamped &+= 1
      switch type {
      case .keyDown: unstampedDown &+= 1
      case .keyUp: unstampedUp &+= 1
      case .flagsChanged: unstampedFlags &+= 1
      default: break
      }
    } else {
      own &+= 1
    }
  }

  /// One stderr field set: `keys=<all> own=<n> unstamped=<n> person=<n>
  /// unstamped_types=keyDown:<n>,keyUp:<n>,flagsChanged:<n>`.
  var log: String {
    "keys=\(all) own=\(own) unstamped=\(unstamped) person=\(person) "
      + "unstamped_types=keyDown:\(unstampedDown),keyUp:\(unstampedUp),flagsChanged:\(unstampedFlags)"
  }
}

/// One stderr line when the tap starts, so a live run shows what the tap can hear. Codes only.
enum AgentTapReport {
  static func start(mask: CGEventMask, accessibility: Bool, listen: Bool, secureInput: Bool, hold: String) -> String {
    let bit = { (type: CGEventType) in mask & (CGEventMask(1) << CGEventMask(type.rawValue)) != 0 ? 1 : 0 }
    return "tap_start location=session place=head options=listen_only mask=0x" + String(mask, radix: 16)
      + " keyDown=\(bit(.keyDown)) keyUp=\(bit(.keyUp)) flags=\(bit(.flagsChanged)) scroll=\(bit(.scrollWheel))"
      + " ax=\(accessibility ? 1 : 0) listen=\(listen ? 1 : 0) secure=\(secureInput ? 1 : 0) hold=\(hold)"
  }
}

/// A listen-only session tap on its own thread. Callbacks only update the machine and hand
/// outputs on; Esc twice trips the local stop latch before anything else runs.
final class LiveTakeover {
  var onOutput: ((TakeoverMachine.Output) -> Void)?
  /// Lets go of every key and button this helper holds. Called on the tap's own thread, before
  /// the callback returns, for a takeover, an Esc, a stop or a lost tap: at most the one event
  /// that triggered it reaches the app with our button still down (t83, 5.2). Tests replace it.
  var releaseHeld: () -> Void = { _ = AgentInputLedger.shared.releaseAll() }
  private let lock = NSLock()
  private var machine = TakeoverMachine()
  private var guide = GuideClick()

  func watchGuide(_ rect: CGRect?) { locked { guide.watch(rect) } }
  var watchingGuide: Bool { locked { guide.watching } }
  func excludePanel(_ frame: CGRect, badge: CGRect) {
    locked { guide.panel = frame; guide.badge = badge }
  }
  /// The text window while shown: dragging or resizing it is neither a guide hit nor the target.
  func excludeTextWindow(_ frame: CGRect?) {
    locked { guide.textWindow = frame ?? .null }
  }
  func setPanelKey(_ key: Bool) { locked { guide.panelIsKey = key } }
  var guideActionTime: Double? { locked { guide.actionTime } }
  func guideHit(through time: Double) -> Bool? { locked { guide.hit(through: time) } }
  private var tap: CFMachPort?
  private var loop: CFRunLoop?
  private var seen: UInt32 = 0
  /// Keyboard events (down, up, modifier change) the tap received, the helper's own and the
  /// person's. Pointer events never count: in t95 run 2 the tap acknowledged every scroll and no
  /// key, so a tap that sees the pointer proves nothing about double Esc.
  private var keys = AgentTapKeys()
  private var timeouts: [TimeInterval] = []
  private var lost = false

  static var mask: CGEventMask {
    let types: [CGEventType] = [.keyDown, .keyUp, .flagsChanged, .leftMouseDown, .leftMouseUp, .rightMouseDown,
                                .rightMouseUp, .otherMouseDown, .otherMouseUp, .mouseMoved, .leftMouseDragged,
                                .rightMouseDragged, .otherMouseDragged, .scrollWheel]
    return types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << CGEventMask($1.rawValue)) }
  }

  private func locked<T>(_ work: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return work()
  }

  func configureTalk(_ shortcut: String?) {
    let layout = shortcut == nil ? [:] : AgentKeys.layout()
    locked { machine.configureTalk(shortcut, layout: layout) }
  }
  func confirmTalk(since prior: UInt64?) -> UInt64? {
    locked { machine.confirmTalk(at: ProcessInfo.processInfo.systemUptime, since: prior) }
  }
  var selectionDelay: Double? { locked { machine.selectionDelay(at: ProcessInfo.processInfo.systemUptime) } }
  var running: Bool { locked { tap != nil } }
  var paused: Bool { locked { machine.paused } }
  var outsidePresses: UInt64 { locked { machine.outsidePresses } }
  /// 1.5 s since the person's last input, and not paused.
  var quiet: Bool { locked { machine.quiet(at: ProcessInfo.processInfo.systemUptime) } }
  func forgive() { locked { machine.forgive() } }
  func finishDictation() { locked { machine.finishDictation() } }
  /// The person's input count and press count, for binding an act to the frame it was planned on.
  var inputs: (all: UInt64, presses: UInt64) { locked { (machine.inputs, machine.presses) } }
  /// The newest tagged sequence the tap saw pass.
  var acknowledged: UInt32 { locked { seen } }
  /// What the tap received from the keyboard so far, for the key acknowledgement and its log.
  var keyEvents: AgentTapKeys { locked { keys } }
  /// The tap received at least one keyboard event this session.
  var seesKeys: Bool { keyEvents.all > 0 }

  /// Whether a listen-only tap can be created now. Only called once Accessibility is granted.
  static func probe() -> Bool {
    guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
                                      eventsOfInterest: mask, callback: { _, _, event, _ in
                                        Unmanaged.passUnretained(event)
                                      }, userInfo: nil) else { return false }
    CFMachPortInvalidate(tap)
    return true
  }

  func start() -> Bool {
    if running { return true }
    let refcon = Unmanaged.passUnretained(self).toOpaque()
    guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
                                      eventsOfInterest: Self.mask, callback: takeoverCallback, userInfo: refcon),
          let source = CFMachPortCreateRunLoopSource(nil, tap, 0) else { return false }
    let ready = DispatchSemaphore(value: 0)
    let thread = Thread { [weak self] in
      let loop = CFRunLoopGetCurrent()
      CFRunLoopAddSource(loop, source, .commonModes)
      let timer = CFRunLoopTimerCreateWithHandler(nil, CFAbsoluteTimeGetCurrent() + 0.1, 0.1, 0, 0) { _ in
        self?.tick()
      }
      CFRunLoopAddTimer(loop, timer, .commonModes)
      self?.locked { self?.loop = loop }
      CGEvent.tapEnable(tap: tap, enable: true)
      ready.signal()
      CFRunLoopRun()
    }
    thread.name = "persi.agent.takeover"
    thread.qualityOfService = .userInteractive
    locked {
      self.tap = tap
      lost = false
    }
    thread.start()
    ready.wait()
    // t95 run 2: the tap heard every scroll and no key. Say what it listens for and what can
    // hide keys from it (secure input), so the next live run shows which one it was.
    let hold: String
    switch SecureInputHold.now() {
    case .off: hold = "off"
    case .blocking: hold = "blocking"
    case .background: hold = "background"
    }
    fputs(AgentTapReport.start(mask: Self.mask, accessibility: AXIsProcessTrusted(),
                               listen: CGPreflightListenEventAccess(), secureInput: IsSecureEventInputEnabled(),
                               hold: hold) + "\n", stderr)
    return true
  }

  func stop() {
    let (tap, loop) = locked { () -> (CFMachPort?, CFRunLoop?) in
      defer {
        self.tap = nil
        self.loop = nil
      }
      return (self.tap, self.loop)
    }
    if let tap {
      CGEvent.tapEnable(tap: tap, enable: false)
      CFMachPortInvalidate(tap)
    }
    if let loop { CFRunLoopStop(loop) }
  }

  func setWorking(_ on: Bool) {
    let pointer = CGEvent(source: nil)?.location
    locked { machine.setWorking(on, pointer: pointer) }
  }

  func setGesture(_ on: Bool) { locked { machine.setGesture(on) } }

  /// Outputs that end what this helper holds down, released before anything else sees them.
  static func releases(_ output: TakeoverMachine.Output) -> Bool {
    output == .takeover || output == .escape || output == .stop || output == .tapLost
  }

  private func emit(_ outputs: [TakeoverMachine.Output]) {
    // The stop latch first, so no new down slips in behind the release; then let go.
    for output in outputs {
      if output == .stop { AgentStopLatch.shared.trip("escape") }
      if output == .tapLost { AgentStopLatch.shared.trip("tap_lost") }
    }
    if outputs.contains(where: Self.releases) { releaseHeld() }
    for output in outputs { onOutput?(output) }
  }

  private func loseTap() {
    let first = locked { () -> Bool in
      defer { lost = true }
      return !lost
    }
    if first { emit([.tapLost]) }
  }

  private func tick() {
    let now = ProcessInfo.processInfo.systemUptime
    // A silent disable can lose the user's stop gesture. Pause before any idle transition.
    let (outputs, disabled) = locked { () -> ([TakeoverMachine.Output], Bool) in
      if let tap, !CGEvent.tapIsEnabled(tap: tap) {
        guide.watch(nil)
        return (machine.gap(at: now), true)
      }
      return (machine.tick(at: now).map { [$0] } ?? [], false)
    }
    emit(outputs)
    if disabled { loseTap() }
  }

  /// For AgentTests: one event through the same path the tap callback takes.
  func handleForTest(_ type: CGEventType, _ event: CGEvent) { handle(type, event) }

  fileprivate func handle(_ type: CGEventType, _ event: CGEvent) {
    let now = ProcessInfo.processInfo.systemUptime
    switch type {
    case .tapDisabledByUserInput:
      loseTap()
      return
    case .tapDisabledByTimeout:
      let (again, outputs) = locked { () -> (Bool, [TakeoverMachine.Output]) in
        timeouts = timeouts.filter { now - $0 < 10 } + [now]
        // Events were missed: any step planned before this is refused, and a step in flight
        // pauses before its next event (the input queue reads `paused`).
        guide.watch(nil)
        let outputs = machine.gap(at: now)
        if let tap { CGEvent.tapEnable(tap: tap, enable: true) }
        return (timeouts.count >= 3, outputs)
      }
      // Missed events may have been the person's: let go of a gesture now, not after a hop.
      releaseHeld()
      emit(outputs)
      if again { loseTap() }
      return
    default: break
    }
    let tag = event.getIntegerValueField(.eventSourceUserData)
    if type == .keyDown || type == .keyUp || type == .flagsChanged {
      locked { keys.count(tag: tag, type: type) }
    }
    if LiveInput.isTagged(tag) {
      let location = event.location
      locked {
        seen = max(seen, UInt32(truncatingIfNeeded: tag))
        _ = machine.feed(.tagged(location), at: now)
      }
      return
    }
    let input: TakeoverMachine.Input
    switch type {
    case .keyDown: input = .key(event.getIntegerValueField(.keyboardEventKeycode))
    case .flagsChanged: input = .key(-1)
    case .leftMouseDown, .rightMouseDown, .otherMouseDown: input = .click
    case .scrollWheel: input = .scroll
    case .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged: input = .move(event.location)
    default: return
    }
    emit(locked {
      let stamp = (now * 10_000).rounded() / 10
      let repeated = type == .keyDown && event.getIntegerValueField(.keyboardEventAutorepeat) != 0
      if case .click = input {
        if type == .leftMouseDown && guide.insidePanel(event.location) {
          return machine.feed(.panelClick, at: now)
        }
        guide.down(event.location, at: stamp, primary: type == .leftMouseDown)
      } else if type == .leftMouseDragged && guide.insidePanel(event.location) {
        return machine.feed(.panelDrag(event.location), at: now)
      } else if case .key(let code) = input, !repeated, code >= 0, code != 53 {
        guide.key(at: stamp)
      }
      return machine.feed(input, at: now, panelKey: guide.panelIsKey, flags: event.flags, repeated: repeated)
    })
  }
}
