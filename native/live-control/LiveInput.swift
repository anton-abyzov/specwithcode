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

  /// The runs and line breaks `type` posts, in order. A line break or Tab ends the run before it.
  static func plan(_ text: String) -> [Segment] {
    var segments: [Segment] = []
    var run = ""
    for character in text {
      if character == "\n" || character == "\r\n" || character == "\t" {
        if !run.isEmpty { segments.append(.run(run)) }
        run = ""
        segments.append(.returnKey)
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
      case .returnKey: total += breakMs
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
  /// Each down with the up built for it before the down posted (round 2, H3).
  private var held: [(entry: Entry, up: CGEvent?)] = []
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
  /// prebuilt up, clears an up.
  func post(_ event: CGEvent, down: Entry? = nil, releasing upEvent: CGEvent? = nil, up: Entry? = nil,
            allowed: () -> Bool = { true }) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard !latch.tripped, allowed() else { return false }
    if let down { held.append((down, upEvent)) }
    poster(event)
    if let up, let index = held.lastIndex(where: { $0.entry == up }) { held.remove(at: index) }
    return true
  }

  /// Releases every held entry, newest first, even after a stop: the up built before its down,
  /// or a new one. An entry leaves the ledger only once an up was posted; one that could not be
  /// made stays for the next try. True when nothing stays held.
  @discardableResult func releaseAll() -> Bool { releaseAllReport().isEmpty }

  /// One release pass, as `releaseAll`, returning what stays held from inside the same lock, so a
  /// report of what is down can never describe a different pass.
  func releaseAllReport() -> [Entry] {
    lock.lock()
    defer { lock.unlock() }
    var kept: [(entry: Entry, up: CGEvent?)] = []
    for item in held.reversed() {
      if let event = item.up ?? release(item.entry) { poster(event) } else { kept.append(item) }
    }
    held = kept.reversed()
    return held.map(\.entry)
  }

  /// `releaseAll` up to `tries` times, `pause` seconds apart, for an exit that gets one chance.
  @discardableResult func releaseAll(tries: Int, pause: TimeInterval) -> Bool {
    for attempt in 0..<max(1, tries) {
      if releaseAll() { return true }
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

  let queue = DispatchQueue(label: "persi.agent.input", qos: .userInteractive)
  var acknowledged: () -> UInt32 = { 0 }
  var paused: () -> Bool = { false }
  private let lock = NSLock()
  private var generation = 0
  private var layout: AgentKeys.Layout = [:]
  private var sequence: UInt32 = 0
  private var last: UInt32 = 0
  /// Round 2, C4: whether the act now running tried to post anything (an event or an AX write).
  private var touched = false
  /// Round 2, C4: set after an act whose effect is uncertain; nothing posts until a new request.
  private var latched = false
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
  func perform(_ command: AgentCommand, observation: AgentObservation, simulate: Bool, focus: AgentExpectedFocus?,
               pinned: AgentExpectedFocus?, terminalHost: Bool, approved: Bool,
               completion: @escaping (String, String?, AgentInputTimes) -> Void) {
    let token = self.token
    // The controller hands over one act at a time, so nothing else is running now.
    locked {
      running += 1
      touched = false
    }
    queue.async { [self] in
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
            if !IsSecureEventInputEnabled(), let current = LiveElements.systemFocus(ax),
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

  private func live(_ token: Int) -> Bool { self.token == token && !paused() && !AgentStopLatch.shared.tripped }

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
    if IsSecureEventInputEnabled() { return (("refused", "secure_input"), nil, nil) }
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
    if let reason = AgentRules.credentialGate(typing: typing, keys: keys, names: names, approved: approved) {
      return (("refused", reason), nil, nil)
    }
    return (nil, actual?.element, actual?.facts)
  }

  /// The focused element, the app and secure input are still as they were before this segment.
  private func stillFocused(_ element: AXUIElement?, pid: pid_t, role: String, name: String) -> Bool {
    guard let element, !IsSecureEventInputEnabled() else { return false }
    let ax = AgentAX(budget: 0.3)
    guard let now = LiveElements.systemFocus(ax), now.facts.pid == pid, !now.facts.secure else { return false }
    return !ax.expired && CFEqual(now.element, element) && now.facts.role == role && now.facts.name == name
  }

  private func host(_ pid: pid_t) -> Bool {
    let app = NSRunningApplication(processIdentifier: pid)
    return AgentExclusions.isHost(pid: pid, bundle: app?.bundleIdentifier ?? "", url: app?.bundleURL)
  }

  private func stopped(_ token: Int) -> (String, String?) {
    ("stopped", AgentStopLatch.shared.tripped ? nil : (paused() ? "user_input" : "cancelled"))
  }

  /// A rule's answer as an outcome: `stale_target` stays stale, anything else is a refusal.
  private static func refusal(_ reason: String) -> (String, String?) {
    reason == "stale_target" ? ("stale_target", nil) : ("refused", reason)
  }

  private func outcome(_ posted: Posted, _ token: Int, changed: String) -> (String, String?) {
    switch posted {
    case .ok: return confirmed()
    case .stopped: return stopped(token)
    case .changed: return ("unknown_effect", changed)
    case .late: return attempted ? ("unknown_effect", AgentTyping.deadlineReason) : ("refused", AgentTyping.deadlineReason)
    case .failed: return attempted ? ("unknown_effect", "event_failed") : ("refused", "event_failed")
    }
  }

  /// Why a pointer act may not post at this pixel now, or nil. Read before the first event and
  /// again before every further button down.
  private func pointerRefusal(_ command: AgentCommand, point: CGPoint, x: Int, y: Int,
                              _ observation: AgentObservation, _ ax: AgentAX) -> (String, String?)? {
    guard let hit = LiveElements.hit(at: point, ax), let pid = AgentAX.pid(hit) else { return ("stale_target", nil) }
    if host(pid) { return ("refused", "persi_target") }
    var isClick = false
    var isScroll = false
    if case .click = command { isClick = true }
    if case .scroll = command { isScroll = true }
    // The element the desktop judged at this pixel, picked the way it picks it.
    let under = AgentRules.elementAt(observation.elements.map(\.pixels), x: x, y: y).map { observation.elements[$0] }
    if let under {
      guard LiveElements.covers(hit, target: under.element, ax), let reading = LiveElements.read(under.element, ax),
            LiveElements.matches(reading, role: under.role, name: under.name, frame: under.frame, pid: under.pid)
      else { return ("stale_target", nil) }
    } else {
      // No listed element: bound to the observed window.
      let sameWindow = observation.window.map { LiveElements.windowID(of: hit, ax) == $0 } ?? false
      if let refusal = AgentRules.unlistedHit(samePid: pid == observation.pid, sameWindow: sameWindow,
                                              insideControl: false, click: isClick) {
        return (refusal, nil)
      }
    }
    // The whole path to the window: the control that handles the click, and no secure field.
    let chain = LiveElements.hitChain(hit, target: under?.element, AgentAX(budget: 0.5))
    if let reason = AgentRules.pointerHit(chain, click: isClick, scroll: isScroll, listed: under != nil,
                                          targetName: under?.name ?? "") {
      return Self.refusal(reason)
    }
    if isClick, let reason = pasteRefusal(names: (chain ?? []).map(\.name) + [under?.name ?? ""]) {
      return ("refused", reason)
    }
    return nil
  }

  /// Round 3, C5: never a click on a Paste control while a credential or secure field has focus.
  private func pasteRefusal(names: [String]) -> String? {
    guard AgentRules.isPasteControl(names) else { return nil }
    if IsSecureEventInputEnabled() { return "credential_paste" }
    let focus = LiveElements.systemFocus(AgentAX(budget: 0.3))?.facts
    return AgentRules.pasteClickRefusal(focusName: focus?.name, focusSecure: focus?.secure ?? false,
                                        controlNames: names)
  }

  private func run(_ command: AgentCommand, _ observation: AgentObservation, simulate: Bool,
                   token: Int, focus: AgentExpectedFocus?, pinned: AgentExpectedFocus?, terminalHost: Bool,
                   approved: Bool) -> (String, String?) {
    guard !AgentStopLatch.shared.tripped, live(token) else { return stopped(token) }
    let ax = AgentAX(budget: 0.6)
    switch command {
    case .pressElement(let n), .focusElement(let n), .typeElement(let n, _):
      guard let element = observation.element(n) else { return ("refused", "no_element") }
      guard let reading = LiveElements.read(element.element, ax) else { return ("stale_target", nil) }
      // Round 2, H12: the element and every ancestor to its window, read to the end.
      if reading.secure || LiveElements.insideSecure(element.element, AgentAX(budget: 0.4)) {
        return ("refused", "secure_field")
      }
      if host(reading.pid) { return ("refused", "persi_target") }
      guard LiveElements.matches(reading, role: element.role, name: element.name, frame: element.frame,
                                 pid: element.pid) else { return ("stale_target", nil) }
      // The middle of the part on the observed display, the point the desktop flew to.
      guard let centre = AgentRules.pressPoint(frame: reading.frame,
                                               display: CGRect(origin: observation.map.origin,
                                                               size: observation.map.size)),
            let hit = LiveElements.hit(at: centre, ax), LiveElements.covers(hit, target: element.element, ax) else {
        return ("stale_target", nil)
      }
      if case .typeElement = command,
         let reason = AgentRules.credentialGate(typing: true, keys: [], names: [element.name], approved: approved) {
        return ("refused", reason)
      }
      let choice = AgentRules.elementDelivery(
        command, role: reading.role, subrole: ax.string(element.element, kAXSubroleAttribute),
        canPress: ax.actions(element.element).contains(kAXPressAction),
        canFocus: ax.settable(element.element, kAXFocusedAttribute),
        canInsert: ax.settable(element.element, kAXSelectedTextAttribute))
      guard let raw = choice.delivery, let delivery = Delivery(rawValue: raw) else {
        return ("refused", choice.refusal ?? "bad_request")
      }
      // Round 2, C1: a click lands on the element itself, never on a control nested inside it.
      let sameTarget = { () -> Bool in
        let check = AgentAX(budget: 0.4)
        guard let latest = LiveElements.read(element.element, check), !check.expired else { return false }
        return LiveElements.matches(latest, role: element.role, name: element.name,
                                    frame: element.frame, pid: element.pid)
      }
      let clickCheck = { () -> (String, String?)? in
        let check = AgentAX(budget: 0.4)
        guard let now = LiveElements.hit(at: centre, check) else { return ("stale_target", nil) }
        let chain = LiveElements.hitChain(now, target: element.element, check)
        if let reason = AgentRules.elementClickPath(chain, targetName: element.name, directPress: delivery == .axPress) {
          return Self.refusal(reason)
        }
        // A reused AX object may have changed label or bounds on hover.
        guard sameTarget(), !IsSecureEventInputEnabled() else { return ("stale_target", nil) }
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
        guard live(token), !IsSecureEventInputEnabled() else { return false }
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
        guard clicked == .ok else { return outcome(clicked, token, changed: "target_changed") }
        guard confirmed().0 == "done" else { return ("unknown_effect", nil) }
        let after = AgentAX(budget: 0.3)
        let expected = AgentExpectedFocus(element: element.element, role: reading.role, name: element.name,
                                          window: observation.window)
        guard let now = LiveElements.systemFocus(after), now.facts.pid == reading.pid, now.facts.editable,
              LiveElements.textRoles.contains(now.facts.role), expected.matches(now, after, allowEditor: true)
        else { return ("unknown_effect", "focus_not_target") }
        if let reason = AgentRules.credentialGate(typing: true, keys: [], names: [now.facts.name], approved: approved) {
          return ("unknown_effect", reason)
        }
        // The click just focused the editor. Verify the insertion separately.
        locked { times.effect = nil }
        return type(text, token, focused: now.element, pid: reading.pid, role: now.facts.role, name: now.facts.name)
      default:
        return outcome(click(centre, .left, 1, token) { clickCheck() == nil }, token, changed: "target_changed")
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
        return outcome(click(point, button, count, token, recheck: recheck), token, changed: "target_changed")
      case .move: return move(point, token) ? confirmed() : stopped(token)
      case .scroll(_, _, let dx, let dy): return scroll(point, dx, dy, token) ? confirmed() : stopped(token)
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
    case .press(let keys):
      lock.lock()
      let current = layout
      lock.unlock()
      guard let stroke = AgentKeys.chord(keys, layout: current) else { return ("refused", "unknown_key") }
      let gate = keyGate(typing: false, keys: keys, observation, focus: focus, pinned: pinned, terminalHost: terminalHost,
                         approved: approved, ax)
      if let refusal = gate.refusal { return refusal }
      if simulate { return ("done", "would_events") }
      guard let element = gate.element, let current = gate.facts else { return ("stale_target", nil) }
      let pid = observation.pid
      let still = { [self] in stillFocused(element, pid: pid, role: current.role, name: current.name) }
      return outcome(press(stroke, token, before: still), token, changed: "focus_changed")
    case .arrange(let layout, let names):
      return arrange(layout, names, observation, token, simulate)
    case .open(let name):
      if AgentPolicy.isDeniedName(name) { return ("refused", "denied_app") }
      guard let url = Self.resolveApp(name), let bundle = Bundle(url: url)?.bundleIdentifier else {
        return ("refused", "app_not_found")
      }
      if AgentExclusions.isProtected(bundle: bundle, url: url) || AgentPolicy.isTerminal(bundle) {
        return ("refused", "denied_app")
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
      guard let browser = name.map({ Self.resolveApp($0) }) ?? NSWorkspace.shared.urlForApplication(toOpen: page),
            let bundle = Bundle(url: browser)?.bundleIdentifier else { return ("refused", "app_not_found") }
      guard NSWorkspace.shared.urlsForApplications(toOpen: page).contains(where: {
        $0.standardizedFileURL == browser.standardizedFileURL
      }) else { return ("refused", "not_browser") }
      if AgentExclusions.isProtected(bundle: bundle, url: browser) || AgentPolicy.isTerminal(bundle) {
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
    case .wait:
      return ("done", nil)
    }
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
    for (app, goal) in zip(apps, layout.frames(area)) {
      let pid = app.processIdentifier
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
    func inControl() -> Bool {
      live(token) && !IsSecureEventInputEnabled() &&
        NSWorkspace.shared.frontmostApplication?.processIdentifier == observation.pid
    }
    func current(_ target: WindowTarget, settling: Bool = false) -> CGRect? {
      guard inControl() else { return nil }
      let ax = AgentAX(budget: 0.22)
      let pid = target.app.processIdentifier
      guard !target.app.isTerminated, AgentAX.pid(target.window) == pid else { return nil }
      var frame: CGRect?
      let lookup = { () -> UInt32? in
        frame = ax.frame(target.window)
        return frame.flatMap { LiveElements.windowID(pid: pid, frame: $0) }
      }
      let matches = settling ? AgentLayout.sameWindow(target.id, live: inControl, lookup: lookup)
                             : lookup() == target.id
      guard matches, ax.bool(target.window, kAXMinimizedAttribute) == false,
            ax.bool(target.window, "AXFullScreen") == false, ax.bool(target.window, kAXModalAttribute) == false,
            inControl() else { return nil }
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
    event.setIntegerValueField(.eventSourceUserData, value: Self.tag(stamp))
    let keyboard = event.type == .keyDown || event.type == .keyUp || event.type == .flagsChanged
    touch()
    let posted: Bool
    if up != nil {
      posted = AgentInputLedger.shared.post(event, up: up)
    } else {
      // Secure input can switch on between two keys; nothing more is typed once it does.
      posted = AgentInputLedger.shared.post(event, down: down, releasing: upEvent) {
        guard live(token), !(keyboard && IsSecureEventInputEnabled()) else { return false }
        locked {
          let time = now
          if times.posted == nil { times.posted = time }
          if times.effect == nil && Self.beginsEffect(event.type, positioning: positioning) { times.effect = time }
        }
        return true
      }
    }
    if posted { last = stamp }
    return posted
  }

  /// The takeover tap saw the last tagged event pass, so the system delivered the sequence.
  private func confirmed() -> (String, String?) {
    let deadline = ProcessInfo.processInfo.systemUptime + 0.4
    while ProcessInfo.processInfo.systemUptime < deadline {
      if acknowledged() >= last {
        locked { times.acked = now }
        return ("done", nil)
      }
      usleep(4000)
    }
    return ("unknown_effect", nil)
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
      let down = CGEvent(mouseEventSource: source(), mouseType: Self.downType(button), mouseCursorPosition: point,
                         mouseButton: Self.cgButton(button))
      let up = CGEvent(mouseEventSource: source(), mouseType: Self.upType(button), mouseCursorPosition: point,
                       mouseButton: Self.cgButton(button))
      guard let down, let up else { return .failed }
      down.setIntegerValueField(.mouseEventClickState, value: Int64(index))
      up.setIntegerValueField(.mouseEventClickState, value: Int64(index))
      up.setIntegerValueField(.eventSourceUserData, value: Self.tag(0))
      guard send(down, token, down: .button(button), releasing: up) else { return .stopped }
      usleep(25_000)
      guard send(up, token, up: .button(button)) else { return .stopped }
      if index < count { usleep(45_000) }
    }
    return .ok
  }

  private func scroll(_ point: CGPoint, _ dx: Int, _ dy: Int, _ token: Int) -> Bool {
    guard move(point, token, positioning: true) else { return false }
    let steps = max(1, min(25, Int((Double(max(abs(dx), abs(dy))) / 240).rounded(.up))))
    var sentX = 0
    var sentY = 0
    for step in 1...steps {
      let x = dx * step / steps - sentX
      let y = dy * step / steps - sentY
      sentX += x
      sentY += y
      let event = CGEvent(scrollWheelEvent2Source: source(), units: .pixel, wheelCount: 2, wheel1: Int32(-y),
                          wheel2: Int32(-x), wheel3: 0)
      guard send(event, token) else { return false }
      usleep(12_000)
    }
    return true
  }

  /// Every up is built before the first down posts; `before` runs just before the main key.
  private func press(_ stroke: AgentKeys.Stroke, _ token: Int, before: () -> Bool = { true }) -> Posted {
    var flags: CGEventFlags = []
    var downs: [(code: CGKeyCode, down: CGEvent, up: CGEvent)] = []
    for code in stroke.modifiers {
      if let flag = AgentKeys.modifiers.values.first(where: { $0.code == code })?.flag { flags.insert(flag) }
      guard let down = CGEvent(keyboardEventSource: source(), virtualKey: code, keyDown: true),
            let up = CGEvent(keyboardEventSource: source(), virtualKey: code, keyDown: false) else { return .failed }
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
      downs[index].up.setIntegerValueField(.eventSourceUserData, value: Self.tag(0))
    }
    guard let keyDown = CGEvent(keyboardEventSource: source(), virtualKey: stroke.code, keyDown: true),
          let keyUp = CGEvent(keyboardEventSource: source(), virtualKey: stroke.code, keyDown: false) else {
      return .failed
    }
    keyDown.flags = stroke.flags
    keyUp.flags = stroke.flags
    keyUp.setIntegerValueField(.eventSourceUserData, value: Self.tag(0))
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
    let overdue = { AgentTyping.overdue(elapsed: ProcessInfo.processInfo.systemUptime - began, plan: plan) }
    // A control key can submit a form. Require proof that the preceding text landed.
    let plainText = !text.contains("\n") && !text.contains("\r") && !text.contains("\t")
    let ready = { [self] () -> Bool in
      guard live(token) else { return false }
      if !sent { return stillFocused(focused, pid: pid, role: role, name: name) }
      guard confirmed().0 == "done" else { return false }
      usleep(Self.typingSettleMicros)
      let length = fieldLength(focused)
      return AgentRules.mayContinueTyping(acked: true, sameFocus: stillFocused(focused, pid: pid, role: role, name: name),
        before: baseline, now: length, typed: typedUnits, plain: plainText)
    }
    let flush = { [self] (piece: String) -> Posted in
      let units = Array(piece.utf16)
      guard !units.isEmpty else { return .ok }
      guard ready() else { return .changed }
      guard let down = CGEvent(keyboardEventSource: source(), virtualKey: 0, keyDown: true),
            let up = CGEvent(keyboardEventSource: source(), virtualKey: 0, keyDown: false) else { return .failed }
      down.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
      up.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
      up.setIntegerValueField(.eventSourceUserData, value: Self.tag(0))
      // The deadline is read last, right before the run posts: past it, nothing more is typed.
      if overdue() { return .late }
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
        guard flushed == .ok else { return outcome(flushed, token, changed: "focus_changed") }
      case .returnKey:
        guard ready() else { return (sent ? "unknown_effect" : "stale_target", "focus_changed") }
        if overdue() { return late() }
        let pressed = press(AgentKeys.Stroke(code: 36, flags: [], modifiers: []), token)
        guard pressed == .ok else { return outcome(pressed, token, changed: "focus_changed") }
        sent = true
        typedUnits += 1
        guard confirmed().0 == "done", stillFocused(focused, pid: pid, role: role, name: name) else { return ("unknown_effect", "focus_changed") }
      }
    }
    return confirmed()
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
    if let running = workspace.runningApplications.first(where: { $0.localizedName?.lowercased() == wanted }),
       let url = running.bundleURL { return url }
    let folders = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities",
                   NSHomeDirectory() + "/Applications"]
    return installedBundle(base, folders: folders)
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
    for folder in folders {
      if let exact = bundle(folder, base + ".app") { return exact }
      guard let items = try? fm.contentsOfDirectory(atPath: folder),
            let match = items.first(where: { $0.lowercased() == wanted }),
            let url = bundle(folder, match) else { continue }
      return url
    }
    return nil
  }
}
