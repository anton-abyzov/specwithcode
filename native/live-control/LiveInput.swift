import AppKit
import ApplicationServices
import Carbon.HIToolbox

/// Every key and button this helper holds down. Each exit path releases exactly these and never
/// a key the person is holding. Posting and releasing share one lock, so after a stop no new
/// down can slip in behind the release.
final class AgentInputLedger {
  enum Entry: Hashable {
    case key(CGKeyCode)
    case button(AgentButton)
  }

  static let shared = AgentInputLedger()
  private let lock = NSLock()
  private var held: [Entry] = []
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
    return held
  }

  /// Posts one event while the stop latch is clear and `allowed` holds; records a down, clears an up.
  func post(_ event: CGEvent, down: Entry? = nil, up: Entry? = nil, allowed: () -> Bool = { true }) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard !latch.tripped, allowed() else { return false }
    if let down { held.append(down) }
    poster(event)
    if let up, let index = held.lastIndex(of: up) { held.remove(at: index) }
    return true
  }

  /// Releases every held entry, newest first, even after a stop. True when nothing stays held.
  @discardableResult func releaseAll() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    while let entry = held.popLast() {
      if let event = release(entry) { poster(event) }
    }
    return held.isEmpty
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

  private enum Delivery: String {
    case axPress = "ax_press", axFocus = "ax_focus", axInsert = "ax_insert", events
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

  private var token: Int {
    lock.lock()
    defer { lock.unlock() }
    return generation
  }

  func perform(_ command: AgentCommand, observation: AgentObservation, simulate: Bool,
               completion: @escaping (String, String?) -> Void) {
    let token = self.token
    queue.async { [self] in
      let result = run(command, observation, simulate: simulate, token: token)
      if result.0 != "done" && result.0 != "refused" && result.0 != "stale_target" {
        _ = AgentInputLedger.shared.releaseAll()
      }
      completion(result.0, result.1)
    }
  }

  private func live(_ token: Int) -> Bool { self.token == token && !paused() }

  private func host(_ pid: pid_t) -> Bool {
    let app = NSRunningApplication(processIdentifier: pid)
    return AgentExclusions.isHost(pid: pid, bundle: app?.bundleIdentifier ?? "", url: app?.bundleURL)
  }

  private func stopped(_ token: Int) -> (String, String?) {
    ("stopped", AgentStopLatch.shared.tripped ? nil : (paused() ? "user_input" : "cancelled"))
  }

  private func run(_ command: AgentCommand, _ observation: AgentObservation, simulate: Bool,
                   token: Int) -> (String, String?) {
    guard !AgentStopLatch.shared.tripped, live(token) else { return stopped(token) }
    let ax = AgentAX(budget: 0.6)
    switch command {
    case .pressElement(let n), .focusElement(let n), .typeElement(let n, _):
      guard let element = observation.element(n) else { return ("refused", "no_element") }
      guard let reading = LiveElements.read(element.element, ax) else { return ("stale_target", nil) }
      if reading.secure { return ("refused", "secure_field") }
      if host(reading.pid) { return ("refused", "persi_target") }
      guard LiveElements.matches(reading, role: element.role, name: element.name, frame: element.frame,
                                 pid: element.pid) else { return ("stale_target", nil) }
      let centre = CGPoint(x: element.frame.midX, y: element.frame.midY)
      guard let hit = LiveElements.hit(at: centre, ax), LiveElements.covers(hit, target: element.element, ax) else {
        return ("stale_target", nil)
      }
      let delivery: Delivery
      switch command {
      case .pressElement:
        delivery = ax.actions(element.element).contains(kAXPressAction) ? .axPress : .events
      case .focusElement:
        delivery = ax.settable(element.element, kAXFocusedAttribute) ? .axFocus : .events
      default:
        delivery = ax.settable(element.element, kAXFocusedAttribute)
          && ax.settable(element.element, kAXSelectedTextAttribute) ? .axInsert : .events
      }
      if simulate { return ("done", "would_" + delivery.rawValue) }
      switch (command, delivery) {
      case (.pressElement, .axPress):
        return dispatchAX(token, element.element) {
          AXUIElementPerformAction(element.element, kAXPressAction as CFString)
        }
      case (.focusElement, .axFocus):
        return dispatchAX(token, element.element) {
          AXUIElementSetAttributeValue(element.element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        }
      case (.typeElement(_, let text), .axInsert):
        return dispatchAX(token, element.element) {
          let focus = AXUIElementSetAttributeValue(element.element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
          guard focus == .success else { return focus }
          return AXUIElementSetAttributeValue(element.element, kAXSelectedTextAttribute as CFString, text as CFString)
        }
      case (.typeElement(_, let text), _):
        guard click(centre, .left, 1, token) else { return stopped(token) }
        return type(text, token)
      default:
        return click(centre, .left, 1, token) ? confirmed() : stopped(token)
      }
    case .click(let x, let y, _, _), .move(let x, let y), .scroll(let x, let y, _, _):
      let point = observation.map.quartz(CGPoint(x: CGFloat(x) + 0.5, y: CGFloat(y) + 0.5))
      guard let hit = LiveElements.hit(at: point, ax), let pid = AgentAX.pid(hit) else { return ("stale_target", nil) }
      if host(pid) { return ("refused", "persi_target") }
      if case .click = command, LiveElements.insideSecure(hit, ax) { return ("refused", "secure_field") }
      let under = observation.elements.filter { $0.frame.contains(point) }
        .min { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height }
      if let under {
        guard LiveElements.covers(hit, target: under.element, ax), let reading = LiveElements.read(under.element, ax),
              LiveElements.matches(reading, role: under.role, name: under.name, frame: under.frame, pid: under.pid)
        else { return ("stale_target", nil) }
      } else if pid != observation.pid {
        return ("stale_target", nil)
      }
      if simulate { return ("done", "would_events") }
      switch command {
      case .click(_, _, let button, let count): return click(point, button, count, token) ? confirmed() : stopped(token)
      case .move: return move(point, token) ? confirmed() : stopped(token)
      case .scroll(_, _, let dx, let dy): return scroll(point, dx, dy, token) ? confirmed() : stopped(token)
      default: return ("refused", "bad_request")
      }
    case .type(let text):
      let system = AXUIElementCreateSystemWide()
      guard let focused = ax.element(system, kAXFocusedUIElementAttribute), let pid = AgentAX.pid(focused) else {
        return ("stale_target", nil)
      }
      if host(pid) { return ("refused", "persi_target") }
      if LiveElements.insideSecure(focused, ax) { return ("refused", "secure_field") }
      guard pid == observation.pid else { return ("stale_target", nil) }
      let insert = ax.settable(focused, kAXSelectedTextAttribute)
      if simulate { return ("done", insert ? "would_ax_insert" : "would_events") }
      if insert {
        return dispatchAX(token, focused) {
          AXUIElementSetAttributeValue(focused, kAXSelectedTextAttribute as CFString, text as CFString)
        }
      }
      return type(text, token)
    case .press(let keys):
      lock.lock()
      let current = layout
      lock.unlock()
      guard let stroke = AgentKeys.chord(keys, layout: current) else { return ("refused", "unknown_key") }
      if simulate { return ("done", "would_events") }
      return press(stroke, token) ? confirmed() : stopped(token)
    case .open(let name):
      if AgentPolicy.isDeniedName(name) { return ("refused", "denied_app") }
      guard let url = Self.resolveApp(name), let bundle = Bundle(url: url)?.bundleIdentifier else {
        return ("refused", "app_not_found")
      }
      if AgentPolicy.isDenied(bundle) || AgentPolicy.isTerminal(bundle) { return ("refused", "denied_app") }
      if simulate { return ("done", "would_open_app") }
      guard !AgentStopLatch.shared.tripped, live(token) else { return stopped(token) }
      let done = DispatchSemaphore(value: 0)
      var failed = true
      NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration()) { _, error in
        failed = error != nil
        done.signal()
      }
      guard done.wait(timeout: .now() + 3) == .success, !failed else { return ("unknown_effect", nil) }
      return ("done", nil)
    case .wait:
      return ("done", nil)
    }
  }

  // MARK: Delivery

  /// Reads stay on the short system-wide timeout; an action waits up to 1 s for the app to finish.
  private func dispatchAX(_ token: Int, _ target: AXUIElement, _ work: () -> AXError) -> (String, String?) {
    guard !AgentStopLatch.shared.tripped, live(token) else { return stopped(token) }
    _ = AXUIElementSetMessagingTimeout(target, 1)
    defer { _ = AXUIElementSetMessagingTimeout(target, 0) }
    // After dispatch any error is uncertain: the app may already have acted.
    return work() == .success ? ("done", nil) : ("unknown_effect", nil)
  }

  private func source() -> CGEventSource? {
    let source = CGEventSource(stateID: .privateState)
    source?.userData = Self.tag(0)
    return source
  }

  private func send(_ event: CGEvent?, _ token: Int, down: AgentInputLedger.Entry? = nil,
                    up: AgentInputLedger.Entry? = nil) -> Bool {
    guard let event else { return false }
    sequence &+= 1
    let stamp = sequence
    event.setIntegerValueField(.eventSourceUserData, value: Self.tag(stamp))
    let posted = AgentInputLedger.shared.post(event, down: down, up: up) { live(token) }
    if posted { last = stamp }
    return posted
  }

  /// The takeover tap saw the last tagged event pass, so the system delivered the sequence.
  private func confirmed() -> (String, String?) {
    let deadline = ProcessInfo.processInfo.systemUptime + 0.4
    while ProcessInfo.processInfo.systemUptime < deadline {
      if acknowledged() >= last { return ("done", nil) }
      usleep(4000)
    }
    return ("unknown_effect", nil)
  }

  private func move(_ point: CGPoint, _ token: Int) -> Bool {
    send(CGEvent(mouseEventSource: source(), mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left),
         token)
  }

  private func click(_ point: CGPoint, _ button: AgentButton, _ count: Int, _ token: Int) -> Bool {
    guard move(point, token) else { return false }
    for index in 1...count {
      let down = CGEvent(mouseEventSource: source(), mouseType: Self.downType(button), mouseCursorPosition: point,
                         mouseButton: Self.cgButton(button))
      let up = CGEvent(mouseEventSource: source(), mouseType: Self.upType(button), mouseCursorPosition: point,
                       mouseButton: Self.cgButton(button))
      down?.setIntegerValueField(.mouseEventClickState, value: Int64(index))
      up?.setIntegerValueField(.mouseEventClickState, value: Int64(index))
      guard send(down, token, down: .button(button)) else { return false }
      usleep(25_000)
      guard send(up, token, up: .button(button)) else { return false }
      if index < count { usleep(45_000) }
    }
    return true
  }

  private func scroll(_ point: CGPoint, _ dx: Int, _ dy: Int, _ token: Int) -> Bool {
    guard move(point, token) else { return false }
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

  private func press(_ stroke: AgentKeys.Stroke, _ token: Int) -> Bool {
    var flags: CGEventFlags = []
    // On an abort the caller releases the ledger, which holds every modifier pressed here.
    var down: [CGKeyCode] = []
    for code in stroke.modifiers {
      if let flag = AgentKeys.modifiers.values.first(where: { $0.code == code })?.flag { flags.insert(flag) }
      let event = CGEvent(keyboardEventSource: source(), virtualKey: code, keyDown: true)
      event?.flags = flags
      guard send(event, token, down: .key(code)) else { return false }
      down.append(code)
      usleep(4000)
    }
    let keyDown = CGEvent(keyboardEventSource: source(), virtualKey: stroke.code, keyDown: true)
    let keyUp = CGEvent(keyboardEventSource: source(), virtualKey: stroke.code, keyDown: false)
    keyDown?.flags = stroke.flags
    keyUp?.flags = stroke.flags
    guard send(keyDown, token, down: .key(stroke.code)) else { return false }
    usleep(8000)
    guard send(keyUp, token, up: .key(stroke.code)) else { return false }
    for code in down.reversed() {
      if let flag = AgentKeys.modifiers.values.first(where: { $0.code == code })?.flag { flags.remove(flag) }
      let event = CGEvent(keyboardEventSource: source(), virtualKey: code, keyDown: false)
      event?.flags = flags
      guard send(event, token, up: .key(code)) else { return false }
      down.removeLast()
      usleep(4000)
    }
    return true
  }

  /// Unicode events in short runs; newlines and tabs as their keys.
  private func type(_ text: String, _ token: Int) -> (String, String?) {
    var run = ""
    let flush = { [self] (piece: String) -> Bool in
      let units = Array(piece.utf16)
      guard !units.isEmpty else { return true }
      let down = CGEvent(keyboardEventSource: source(), virtualKey: 0, keyDown: true)
      let up = CGEvent(keyboardEventSource: source(), virtualKey: 0, keyDown: false)
      down?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
      up?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
      guard send(down, token, down: .key(0)) else { return false }
      usleep(3000)
      guard send(up, token, up: .key(0)) else { return false }
      usleep(5000)
      return true
    }
    for character in text {
      if character == "\n" || character == "\r\n" || character == "\t" {
        guard flush(run) else { return stopped(token) }
        run = ""
        let code: CGKeyCode = character == "\t" ? 48 : 36
        guard press(AgentKeys.Stroke(code: code, flags: [], modifiers: []), token) else { return stopped(token) }
        continue
      }
      if run.utf16.count + String(character).utf16.count > 16 {
        guard flush(run) else { return stopped(token) }
        run = ""
      }
      run.append(character)
    }
    guard flush(run) else { return stopped(token) }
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
    if let running = workspace.runningApplications.first(where: { $0.localizedName?.lowercased() == wanted }),
       let url = running.bundleURL { return url }
    let folders = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities",
                   NSHomeDirectory() + "/Applications"]
    for folder in folders {
      guard let items = try? FileManager.default.contentsOfDirectory(atPath: folder),
            let match = items.first(where: { $0.lowercased() == wanted + ".app" }) else { continue }
      return URL(fileURLWithPath: folder, isDirectory: true).appendingPathComponent(match)
    }
    return nil
  }
}
