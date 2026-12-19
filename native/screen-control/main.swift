// studio-screen-control: posts the pointer, scroll and key events of a person
// controlling this Mac's screen from another of their devices (1519).
//
// The app starts it for one live control session and talks to it only over the
// stdin and stdout it inherits: one JSON object per line. It listens on nothing
// else. It runs under the app's Accessibility grant (macOS charges the grant to
// the app that started it), so it must not be started disclaimed.
//
// It exits when stdin closes, on SIGTERM, or after two minutes without a
// command. Before it exits it lets go of every key and button it pressed.
//
// D-19: before each press, check the console session. Only a gate-3 host can
// grant input at its own lock screen. Clicks need a picture too. The password
// record requires the login window in front and the lock key set for every
// character. macOS still authenticates the user. Releases always pass. After
// a remote unlock, an unexpected exit locks the Mac again.
//
// Commands (app to helper):
//   {"t":"config","gate":3,"lockScreen":false,"lockClicks":false,"relockOnExit":false}
//     A gate-2 host keeps the old rule. No input at any lock.
//   {"t":"unlock","h":"…"}  (fixed-width hex, decoded on raw bytes in Unlock.swift)
//   {"t":"relock"} | {"t":"leave_unlocked"} | {"t":"lock_state"}
//   {"t":"input","events":[{"t":"move","x":0,"y":0}, {"t":"button","button":"left","down":true,"x":0,"y":0},
//                          {"t":"scroll","dx":0,"dy":-120,"x":0,"y":0}, {"t":"key","code":"KeyA","down":true}]}
//     (x and y are global display points)
//     A Command key-up may carry "keepPressed":true (`held_keys`): the viewer read its own keyboard and
//     keeps a key still down under Command held, so that key-up lets go of nothing else.
//     A scroll may carry "phase":"begin"|"change"|"end" (a trackpad: posted as one
//     gesture, so apps rubber-band and swipe between pages as with a trackpad here)
//     or "unit":"line" (a notched wheel: dx and dy in steps). Pixels keep their
//     fractions: what is not a whole pixel yet is added to the next event.
//     {"t":"zoom","phase":"begin"|"change"|"end","scale":0.05,"x":0,"y":0}  (a trackpad pinch)
//     {"t":"text","text":"й"}  (1519 `text`: 1 to 20 UTF-16 units, no control character; posted
//     as one key-down and key-up pair with the characters set and no key code, gated like a
//     key press, the lock read for each)
//   {"t":"action","name":"show_dock"|"spotlight"|...,"bundleId":"com.apple.Notes"}  (1519 `actions`,
//     names in Actions.swift; bundleId with "activate" only, and only an app now open)
//     A move may carry "push":true: the pointer went past the bottom edge (posted as a push).
//   {"t":"keep"}   (the viewer is still there: renews the idle deadline, nothing else)
//   {"t":"release","keys":["ShiftLeft"],"buttons":["left"]}   (keys and buttons optional)
//     Lets go of what this helper holds. With "rescue":true (a fresh helper started after
//     another went away) it also lets go of the named keys and buttons.
// Replies (helper to app):
//   {"t":"ready","trusted":true,"gate":3,"actions":true,"text":true}   (gate 3: lock-screen permissions;
//                                       actions: runs named actions; text: posts text;
//                                       ack: answers a line carrying "a":N with "handled")
//   {"t":"handled","a":7}   (line 7 and every line before it are done; not sent while stopping)
//   {"t":"input_source","name":"ABC","keys":["q","w",...]}  (at start and when it changes: the
//     input source's name as macOS shows it, and what the layout types on each sampled key)
//   {"t":"gate","blocked":null|"locked"|"lock_screen"}  (when it changes)
//   {"t":"unlock","ok":true}  (on failure: ok false and a fixed reason)
//   {"t":"relocked","ok":true} | {"t":"left_unlocked"}
//   {"t":"lock_state","screenLocked":true|false|null,"lockScreen":true|false}
//   {"t":"released"}
//   {"t":"action_done","name":"show_dock","ok":true,"bundleId":...}
//   {"t":"apps","apps":[{"bundleId","name","active","hidden","icon"?}]}  (after "apps", on change;
//     each icon, a 32 px PNG in base64, once)

import AppKit
import ApplicationServices
import Carbon
import Foundation
import IOKit.pwr_mgt

let silenceSeconds: Double = 120

// KeyboardEvent.code to macOS virtual key codes. The app checks codes against
// the same list (screenControl.logic.ts); a test compares the two.
let keyCodes: [String: CGKeyCode] = [
  "KeyA": 0x00, "KeyS": 0x01, "KeyD": 0x02, "KeyF": 0x03, "KeyH": 0x04, "KeyG": 0x05,
  "KeyZ": 0x06, "KeyX": 0x07, "KeyC": 0x08, "KeyV": 0x09, "IntlBackslash": 0x0A, "KeyB": 0x0B,
  "KeyQ": 0x0C, "KeyW": 0x0D, "KeyE": 0x0E, "KeyR": 0x0F, "KeyY": 0x10, "KeyT": 0x11,
  "Digit1": 0x12, "Digit2": 0x13, "Digit3": 0x14, "Digit4": 0x15, "Digit6": 0x16,
  "Digit5": 0x17, "Equal": 0x18, "Digit9": 0x19, "Digit7": 0x1A, "Minus": 0x1B,
  "Digit8": 0x1C, "Digit0": 0x1D, "BracketRight": 0x1E, "KeyO": 0x1F, "KeyU": 0x20,
  "BracketLeft": 0x21, "KeyI": 0x22, "KeyP": 0x23, "Enter": 0x24, "KeyL": 0x25, "KeyJ": 0x26,
  "Quote": 0x27, "KeyK": 0x28, "Semicolon": 0x29, "Backslash": 0x2A, "Comma": 0x2B,
  "Slash": 0x2C, "KeyN": 0x2D, "KeyM": 0x2E, "Period": 0x2F, "Tab": 0x30, "Space": 0x31,
  "Backquote": 0x32, "Backspace": 0x33, "Escape": 0x35, "MetaRight": 0x36, "MetaLeft": 0x37,
  "ShiftLeft": 0x38, "CapsLock": 0x39, "AltLeft": 0x3A, "ControlLeft": 0x3B,
  "ShiftRight": 0x3C, "AltRight": 0x3D, "ControlRight": 0x3E, "F17": 0x40,
  "NumpadDecimal": 0x41, "NumpadMultiply": 0x43, "NumpadAdd": 0x45, "NumpadDivide": 0x4B,
  "NumpadEnter": 0x4C, "NumpadSubtract": 0x4E, "F18": 0x4F, "F19": 0x50, "NumpadEqual": 0x51,
  "Numpad0": 0x52, "Numpad1": 0x53, "Numpad2": 0x54, "Numpad3": 0x55, "Numpad4": 0x56,
  "Numpad5": 0x57, "Numpad6": 0x58, "Numpad7": 0x59, "Numpad8": 0x5B, "Numpad9": 0x5C,
  "F5": 0x60, "F6": 0x61, "F7": 0x62, "F3": 0x63, "F8": 0x64, "F9": 0x65, "F11": 0x67,
  "F13": 0x69, "F16": 0x6A, "F14": 0x6B, "F10": 0x6D, "F12": 0x6F, "F15": 0x71,
  "Home": 0x73, "PageUp": 0x74, "Delete": 0x75, "F4": 0x76, "End": 0x77, "F2": 0x78,
  "PageDown": 0x79, "F1": 0x7A, "ArrowLeft": 0x7B, "ArrowRight": 0x7C, "ArrowDown": 0x7D,
  "ArrowUp": 0x7E,
  // keys2 (November 30, 2026): sent only by a viewer that heard this machine announce it.
  "NumpadClear": 0x47, "Help": 0x72, "F20": 0x5A, "IntlYen": 0x5D, "IntlRo": 0x5E,
  "Lang1": 0x68, "Lang2": 0x66, "ContextMenu": 0x6E,
  // fn (December 1, 2026): sent only by a viewer that heard this machine announce it.
  "Fn": 0x3F,
]

// Each modifier's flag plus its left or right device bit, and Fn's flag (`modifierBits` in
// Gate.swift), as a real keyboard sets them.
let modifierFlags: [String: CGEventFlags] = modifierBits.mapValues { CGEventFlags(rawValue: $0) }


var heldKeys: Set<String> = []
/// Keys first pressed while a Command key was held: the last Command's key-up lets go of these.
var underCommandKeys: Set<String> = []
/// Caps Lock at the viewer, as its last key said (keys2); letters follow it.
var capsOn = false
var heldButtons: Set<String> = []
var lastGate: String? = "unset"
var lastCommand = Date()
var lastPoint = CGPoint.zero
var clickCount: Int64 = 1
var lastClickAt = Date.distantPast
var lastClickPoint = CGPoint.zero
var cachedBlock: (command: Int, value: String?)? = nil
/// Counts commands: a reading is reused only within the command it was read for.
var commandNumber = 0
var config = LockConfig()
var configLine = 0
var buttonsRefused = true
var exitRelock = ExitRelock()
var unlockRun: UnlockRun?

func lockAccess() -> (screen: Bool, clicks: Bool) {
  queueLock.lock()
  defer { queueLock.unlock() }
  return lockCutoff.permits(config, line: configLine)
}

func say(_ object: [String: Any]) {
  guard !stopping.value, var data = try? JSONSerialization.data(withJSONObject: object) else { return }
  data.append(0x0A)
  // A broken pipe during a host crash must not crash us before the exit re-lock.
  do { try FileHandle.standardOutput.write(contentsOf: data) }
  catch { finish() }
}

/// What is on screen right now, for the gate (Gate.swift decides what it means).
///
/// Only what the gate reads is looked up (secure input and prompt windows block nothing since
/// D-17), and the session last: a lock that lands while the front app is read is still seen.
func screenFacts() -> ScreenFacts {
  let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
  let saver = !NSRunningApplication.runningApplications(withBundleIdentifier: screenSaverEngine).isEmpty
  let session = CGSessionCopyCurrentDictionary() as? [String: Any]
  return screenFactsFrom(
    session: session, front: front, secureInput: false, promptWindows: [], saverRunning: saver)
}

func currentBlock() -> String? { gateReading(hostGate: config.gate, facts: screenFacts) }

/// What the gate reads, fresh (every pointer move too, since the v1.1.12 security review), or
/// for a caller that asks for less the reading taken for the same command.
/// Until the host says it runs D-17 (`config` with `gate` 2), every press and move is refused: an
/// older host would offer control under consent words that no longer say what passes.
func block(fresh: Bool) -> String? {
  if !fresh, let cached = cachedBlock, cached.command == commandNumber {
    return cached.value
  }
  let facts = screenFacts()
  let value = gateReading(hostGate: config.gate) { facts }
  let access = lockAccess()
  exitRelock.observe(facts, allowed: access.screen)
  cachedBlock = (commandNumber, value)
  // 1519 `text`: a lock seen takes back every "Type text…" command waiting here.
  if refusesTypedCommands(value) && config.gate >= 2 {
    queueLock.lock()
    typedCutoff.lockSeen()
    queueLock.unlock()
  }
  // Turning locked lets go of held buttons where the pointer already is: a drag never ends at a
  // position chosen after the lock (the cleanup path; the viewer's own up then finds nothing held).
  let refuse = refusesButtons(value, lockScreen: access.screen, lockClicks: access.clicks)
  for button in buttonsToReleaseOnLock(wasLocked: buttonsRefused, nowLocked: refuse, held: heldButtons) {
    postButton(button, down: false, at: lastPoint)
  }
  buttonsRefused = refuse
  if value != lastGate {
    lastGate = value
    say(["t": "gate", "blocked": value.map { $0 as Any } ?? NSNull()])
  }
  return value
}

func flags() -> CGEventFlags {
  CGEventFlags(rawValue: heldFlagBits(held: heldKeys, capsOn: capsOn))
}

func mouseType(_ button: String, down: Bool) -> (CGEventType, CGMouseButton) {
  switch button {
  case "right": return (down ? .rightMouseDown : .rightMouseUp, .right)
  case "middle": return (down ? .otherMouseDown : .otherMouseUp, .center)
  default: return (down ? .leftMouseDown : .leftMouseUp, .left)
  }
}

func postMove(_ point: CGPoint, delta: CGPoint? = nil) {
  // How far it moved, as a real mouse says: apps and the Dock read it at a screen edge.
  let moved = delta ?? CGPoint(x: point.x - lastPoint.x, y: point.y - lastPoint.y)
  lastPoint = point
  var type = CGEventType.mouseMoved
  var button = CGMouseButton.left
  if heldButtons.contains("left") {
    type = .leftMouseDragged
  } else if heldButtons.contains("right") {
    type = .rightMouseDragged
    button = .right
  } else if heldButtons.contains("middle") {
    type = .otherMouseDragged
    button = .center
  }
  guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button)
  else { return }
  event.setIntegerValueField(.mouseEventDeltaX, value: Int64(moved.x.rounded()))
  event.setIntegerValueField(.mouseEventDeltaY, value: Int64(moved.y.rounded()))
  event.flags = flags()
  event.post(tap: .cghidEventTap)
}

/// A pointer pushed past the bottom edge: a few moves on the last row, each pushing down, as a
/// mouse that keeps going does (an auto-hidden Dock shows).
///
/// The later moves are dropped when anything newer came (input, a release) and are gated like
/// the first: each reads the lock fresh, so none reaches a Mac locked meanwhile.
func postPush(_ point: CGPoint) {
  pushGeneration += 1
  let mine = pushGeneration
  let moves = pushMoves(x: point.x, y: point.y)
  let post = { (move: PushMove) in
    postMove(
      CGPoint(x: move.x, y: move.y), delta: CGPoint(x: Double(move.deltaX), y: Double(move.deltaY)))
  }
  guard let first = moves.first else { return }
  post(first)
  for move in moves.dropFirst() {
    DispatchQueue.main.asyncAfter(deadline: .now() + move.after) {
      if stopping.value || !heldButtons.isEmpty || pushGeneration != mine { return }
      guard block(fresh: true) == nil else { return }
      post(move)
    }
  }
}

/// Bumped by every command and every input event: a push's later moves belong to the event that
/// made them, and anything newer (a move, a release, a display change) drops them.
var pushGeneration = 0

func postButton(_ name: String, down: Bool, at point: CGPoint) {
  let (type, button) = mouseType(name, down: down)
  if down {
    let near = abs(point.x - lastClickPoint.x) < 4 && abs(point.y - lastClickPoint.y) < 4
    clickCount = near && Date().timeIntervalSince(lastClickAt) < NSEvent.doubleClickInterval ? min(clickCount + 1, 3) : 1
    lastClickAt = Date()
    lastClickPoint = point
    heldButtons.insert(name)
  } else {
    heldButtons.remove(name)
  }
  guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button)
  else { return }
  event.setIntegerValueField(.mouseEventClickState, value: clickCount)
  event.flags = flags()
  event.post(tap: .cghidEventTap)
  lastPoint = point
}

// Scroll and gesture phases as CGScrollPhase numbers them (AppKit reads 1, 2, 4 as
// NSEvent.Phase began, changed, ended).
let phaseBegan: Int64 = 1
let phaseChanged: Int64 = 2
let phaseEnded: Int64 = 4

/// The trackpad scroll and pinch under way, so each is ended once and only once.
var scrollOpen = false
var zoomOpen = false
var lastScrollAt = Date.distantPast
var lastZoomAt = Date.distantPast
/// The parts of a pixel not posted yet, on the wheel's axes (down and right are negative).
var carry = (y: 0.0, x: 0.0)
/// A gesture with no word for this long is ended here, so no app is left mid-scroll.
let gestureQuietSeconds = 0.5

func wheelEvent(units: CGScrollEventUnit, y: Int32, x: Int32) -> CGEvent? {
  CGEvent(scrollWheelEvent2Source: nil, units: units, wheelCount: 2, wheel1: y, wheel2: x, wheel3: 0)
}

func clampWheel(_ value: Double, _ limit: Double) -> Int32 {
  Int32(max(-limit, min(limit, value)))
}

/// Whole pixels to post now; the rest waits for the next event.
func takePixels(dx: Double, dy: Double) -> (y: Int32, x: Int32) {
  let y = carry.y - dy
  let x = carry.x - dx
  let wholeY = y.rounded(.towardZero)
  let wholeX = x.rounded(.towardZero)
  carry = (y - wholeY, x - wholeX)
  return (clampWheel(wholeY, 10_000), clampWheel(wholeX, 10_000))
}

func postPhased(y: Int32, x: Int32, phase: Int64) {
  guard let event = wheelEvent(units: .pixel, y: y, x: x) else { return }
  event.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
  event.setIntegerValueField(.scrollWheelEventScrollPhase, value: phase)
  event.setIntegerValueField(.scrollWheelEventMomentumPhase, value: 0)
  event.flags = flags()
  event.post(tap: .cghidEventTap)
}

func postScroll(dx: Double, dy: Double, unit: String?, phase: String?) {
  if unit == "line" {
    // A notched wheel: whole steps, as a wheel here sends them.
    guard let event = wheelEvent(units: .line, y: clampWheel(-dy, 100), x: clampWheel(-dx, 100)) else { return }
    event.flags = flags()
    event.post(tap: .cghidEventTap)
    return
  }
  guard let phase else {
    // An older viewer: pixels with no phase, as before.
    let (y, x) = takePixels(dx: dx, dy: dy)
    if y == 0 && x == 0 { return }
    guard let event = wheelEvent(units: .pixel, y: y, x: x) else { return }
    event.flags = flags()
    event.post(tap: .cghidEventTap)
    return
  }
  lastScrollAt = Date()
  if phase == "end" {
    endScroll()
    return
  }
  if phase == "begin" && !scrollOpen { carry = (0, 0) }
  let (y, x) = takePixels(dx: dx, dy: dy)
  // A gesture that begins with nothing to move does nothing in some apps: it begins
  // with its first whole pixel, and a change that comes first begins it too.
  if y == 0 && x == 0 { return }
  postPhased(y: y, x: x, phase: scrollOpen ? phaseChanged : phaseBegan)
  scrollOpen = true
}

func endScroll() {
  carry = (0, 0)
  if !scrollOpen { return }
  scrollOpen = false
  postPhased(y: 0, x: 0, phase: phaseEnded)
}

// A pinch is posted as the system's magnify gesture. There is no public way to
// make one: these are the numbers AppKit reads (NSEventTypeGesture, the zoom
// subtype, its amount and phase). An app that ignores them just does not zoom.
let gestureEventType = CGEventType(rawValue: 29)
let gestureSubtypeField = CGEventField(rawValue: 110)
let gestureZoomField = CGEventField(rawValue: 113)
let gesturePhaseField = CGEventField(rawValue: 132)
let gestureZoomSubtype: Int64 = 8

func postZoomEvent(scale: Double, phase: Int64) {
  guard let type = gestureEventType, let subtype = gestureSubtypeField, let amount = gestureZoomField,
    let phaseField = gesturePhaseField, let event = CGEvent(source: nil)
  else { return }
  event.type = type
  event.location = lastPoint
  event.setIntegerValueField(subtype, value: gestureZoomSubtype)
  event.setDoubleValueField(amount, value: max(-1, min(1, scale)))
  event.setIntegerValueField(phaseField, value: phase)
  event.flags = flags()
  event.post(tap: .cghidEventTap)
}

func postZoom(scale: Double, phase: String) {
  lastZoomAt = Date()
  if phase == "end" {
    endZoom()
    return
  }
  postZoomEvent(scale: scale, phase: zoomOpen ? phaseChanged : phaseBegan)
  zoomOpen = true
}

func endZoom() {
  if !zoomOpen { return }
  zoomOpen = false
  postZoomEvent(scale: 0, phase: phaseEnded)
}

/// Ends a gesture the viewer stopped telling about.
func endQuietGestures() {
  if scrollOpen && Date().timeIntervalSince(lastScrollAt) > gestureQuietSeconds { endScroll() }
  if zoomOpen && Date().timeIntervalSince(lastZoomAt) > gestureQuietSeconds { endZoom() }
}

func postKey(_ code: String, down: Bool, repeating: Bool = false, keepPressed: Bool = false) {
  guard let virtual = keyCodes[code] else { return }
  if down {
    if !heldKeys.contains(code) && (heldKeys.contains("MetaLeft") || heldKeys.contains("MetaRight")) {
      underCommandKeys.insert(code)
    }
    heldKeys.insert(code)
  } else {
    heldKeys.remove(code)
    underCommandKeys.remove(code)
  }
  guard let event = CGEvent(keyboardEventSource: nil, virtualKey: virtual, keyDown: down) else { return }
  // Only the key's own bits stay (numeric pad on arrows, Fn on F keys, non-coalesced); nothing
  // else a fresh event may carry, so no state on this Mac leaks in. The held modifiers are added
  // (Gate.swift `postedKeyFlags`).
  event.flags = CGEventFlags(
    rawValue: postedKeyFlags(code: code, fresh: event.flags.rawValue, held: heldKeys, capsOn: capsOn))
  let autorepeat = keyAutorepeat(down: down, repeating: repeating)
  if autorepeat != 0 { event.setIntegerValueField(.keyboardEventAutorepeat, value: autorepeat) }
  event.post(tap: .cghidEventTap)
  // macOS sends no key-up for a key pressed with Command held: letting go of Command lets go of it,
  // unless the viewer read its keyboard and keeps what is still down there (`keepPressed`).
  if !down {
    for key in keysLetGoWithCommand(code, held: heldKeys, underCommand: underCommandKeys, keepPressed: keepPressed) {
      postKey(key, down: false)
    }
  }
}

/// Characters as typed text: one key-down and key-up pair with the characters set and no key code
/// (as Chrome Remote Desktop posts text), so this Mac's keyboard layout does not change them. No
/// modifier flags: the viewer's Shift or Option already made the characters.
func postText(_ units: [UInt16]) {
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down) else { return }
    units.withUnsafeBufferPointer {
      event.keyboardSetUnicodeString(stringLength: $0.count, unicodeString: $0.baseAddress)
    }
    event.flags = []
    event.post(tap: .cghidEventTap)
  }
}

/// The input source this Mac types with, as macOS names it in its own language.
func inputSourceName() -> String? {
  guard let source = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
    let raw = TISGetInputSourceProperty(source, kTISPropertyLocalizedName)
  else { return nil }
  return Unmanaged<CFString>.fromOpaque(raw).takeUnretainedValue() as String
}

/// What the keyboard layout in use types on each sampled key with no modifier (a dead key gives
/// its own mark); nil for a key it could not read. An input method (Japanese, Pinyin) types with
/// the layout under it.
func layoutCharacters() -> [String?] {
  guard let source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(),
    let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData)
  else { return [] }
  let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
  return data.withUnsafeBytes { buffer -> [String?] in
    guard let layout = buffer.baseAddress?.assumingMemoryBound(to: UCKeyboardLayout.self) else { return [] }
    return layoutSampleCodes.map { code -> String? in
      guard let virtual = keyCodes[code] else { return nil }
      var dead: UInt32 = 0
      var length = 0
      var chars = [UniChar](repeating: 0, count: 4)
      let status = UCKeyTranslate(
        layout, virtual, UInt16(kUCKeyActionDisplay), 0, UInt32(LMGetKbdType()),
        OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, chars.count, &length, &chars)
      return status == noErr ? String(utf16CodeUnits: chars, count: length) : nil
    }
  }
}

var lastInputSource: String? = nil

/// Tells the input source when it changed since last told (looked at every second).
func tellInputSource() {
  guard let report = inputSourceReport(name: inputSourceName(), keys: layoutCharacters()),
    let data = try? JSONSerialization.data(withJSONObject: report, options: [.sortedKeys]),
    let line = String(data: data, encoding: .utf8), line != lastInputSource
  else { return }
  lastInputSource = line
  say(report)
}

func releaseAll() {
  endScroll()
  endZoom()
  for key in heldKeys where modifierFlags[key] == nil { postKey(key, down: false) }
  for key in heldKeys { postKey(key, down: false) }
  for button in heldButtons { postButton(button, down: false, at: lastPoint) }
  heldKeys.removeAll()
  heldButtons.removeAll()
}

func number(_ value: Any?) -> Double? {
  guard let value = value as? NSNumber, value.doubleValue.isFinite else { return nil }
  return value.doubleValue
}

/// Input that waited too long is not acted on: only what lets go of a key or button runs.
let staleSeconds = 1.0

/// The numbered command being handled ("Type text…"), if it is one.
var typedCommand: TypedCommand? = nil

func handleInput(_ events: [[String: Any]], stale: Bool, line: Int = 0) {
  // The gate decides (Gate.swift); what is read and posted stays here.
  func allows(_ event: GateEvent) -> Bool {
    let access = lockAccess()
    let decision = gateDecision(
      event, stale: stale || unlockRun != nil, lockScreen: access.screen && typedCommand == nil,
      lockClicks: access.clicks, block: { fresh in block(fresh: fresh) })
    var allowed = decision.allowed
    if allowed, decision.readFresh == true, lastGate == "lock_screen" {
      wakeForLockScreen()
      // Waking can dismiss a saver. Do not deliver the triggering press to a different target.
      let live = lockAccess()
      allowed = !stopping.value && currentBlock() == "lock_screen" && live.screen
        && (live.clicks || (event != .buttonDown && event != .move(dragging: true)))
    }
    guard typedCommand != nil else { return allowed }
    // 1519 `text`: the cutoff is read again for each event; a `typing_stop` read while this
    // command runs stops the rest of it.
    queueLock.lock()
    let takenBack = typedCutoff.refused(line)
    queueLock.unlock()
    return typedCommand!.take(event, allowed: allowed, takenBack: takenBack)
  }
  for event in events {
    if stopping.value { return }
    // Anything newer, even later in the same command, drops a push's remaining moves.
    pushGeneration += 1
    switch event["t"] as? String {
    case "move":
      guard let x = number(event["x"]), let y = number(event["y"]) else { continue }
      // A move with a button held is a drag: it gets the same fresh check as a press.
      guard allows(.move(dragging: !heldButtons.isEmpty)) else { continue }
      if event["push"] as? Bool == true && heldButtons.isEmpty { postPush(CGPoint(x: x, y: y)) }
      else { postMove(CGPoint(x: x, y: y)) }
    case "button":
      guard let x = number(event["x"]), let y = number(event["y"]),
        let name = event["button"] as? String, ["left", "right", "middle"].contains(name),
        let down = event["down"] as? Bool
      else { continue }
      // A release reads the lock first: a lock seen now lets go of held buttons in place (above),
      // and this up then finds nothing held. Its position is the viewer's only while unlocked.
      if !down { _ = block(fresh: true) }
      let locked = buttonsRefused
      guard allows(down ? .buttonDown : .buttonUp(held: heldButtons.contains(name))) else { continue }
      let point = buttonReleasePoint(
        requested: (Double(x), Double(y)), last: (Double(lastPoint.x), Double(lastPoint.y)),
        locked: locked)
      postButton(name, down: down, at: CGPoint(x: point.x, y: point.y))
    case "scroll":
      let phase = event["phase"] as? String
      // The end of a gesture is always posted, like a key let go: no app stays mid-scroll.
      if phase == "end" {
        if allows(.gestureEnd) { endScroll() }
        continue
      }
      guard let dx = number(event["dx"]), let dy = number(event["dy"]),
        let x = number(event["x"]), let y = number(event["y"])
      else { continue }
      if stale { continue }
      guard allows(.gestureStep) else {
        endScroll()
        continue
      }
      // The pointer moves only when it is somewhere new: a move in the middle of a
      // trackpad scroll would end it in some apps.
      let point = CGPoint(x: x, y: y)
      if point != lastPoint { postMove(point) }
      postScroll(dx: dx, dy: dy, unit: event["unit"] as? String, phase: phase)
    case "zoom":
      guard let phase = event["phase"] as? String else { continue }
      if phase == "end" {
        if allows(.gestureEnd) { endZoom() }
        continue
      }
      guard let scale = number(event["scale"]), let x = number(event["x"]),
        let y = number(event["y"])
      else { continue }
      if stale { continue }
      guard allows(.gestureStep) else {
        endZoom()
        continue
      }
      let point = CGPoint(x: x, y: y)
      if point != lastPoint { postMove(point) }
      postZoom(scale: scale, phase: phase)
    case "key":
      guard let code = event["code"] as? String, keyCodes[code] != nil,
        let down = event["down"] as? Bool
      else {
        typedCommand?.refuse()
        continue
      }
      guard allows(down ? .keyDown : .keyUp(held: heldKeys.contains(code))) else { continue }
      if let caps = event["caps"] as? Bool { capsOn = caps }
      if down && lastGate == "lock_screen" && (code == "Enter" || code == "NumpadEnter") {
        exitRelock.submittedReturn(now: ProcessInfo.processInfo.systemUptime)
      }
      postKey(code, down: down, repeating: down && event["repeat"] as? Bool == true,
              keepPressed: !down && event["keepPressed"] as? Bool == true)
    case "text":
      // Gated like a key press: the lock is read fresh for each text event, and stale text is dropped.
      guard let units = textUnits(event["text"]) else {
        typedCommand?.refuse()
        continue
      }
      guard allows(.text) else { continue }
      postText(units)
    default:
      continue
    }
  }
}

func handle(_ data: Data, stale: Bool, line: Int = 0) {
  guard let command = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  else { return }
  // 1519 security review: a numbered line ("a") is acknowledged once handled, so the app keeps
  // what it could have pressed as a rescue target until then. Not while stopping: `finish()` lets go.
  let ack = command["a"] as? Int
  defer { if let ack, !stopping.value { say(["t": "handled", "a": ack]) } }
  lastCommand = Date()
  commandNumber += 1
  switch command["t"] as? String {
  case "config":
    config = LockConfig(command)
    configLine = line
    if !lockAccess().screen { cancelUnlock() }
    _ = block(fresh: true)
  case "relock" where config.gate == 3:
    cancelUnlock()
    releaseAll()
    let ok = relock()
    if ok { exitRelock.clear() }
    say(["t": "relocked", "ok": ok])
  case "leave_unlocked" where config.gate == 3:
    cancelUnlock()
    exitRelock.clear()
    config = LockConfig(["gate": 3])
    say(["t": "left_unlocked"])
  case "lock_state" where config.gate == 3:
    say(lockStateReply(screenFacts()))
  case "input":
    pushGeneration += 1
    // 1519 `text`: a numbered command is answered, typed whole or not; one that waited too long
    // is refused like any other text, and the app hears so instead of nothing.
    let number = command["k"] as? Int
    typedCommand = number == nil ? nil : TypedCommand()
    // Taken back by a lock seen since it arrived: refused whole, even on an unlocked Mac now.
    queueLock.lock()
    let takenBack = typedCutoff.refused(line)
    queueLock.unlock()
    if takenBack { typedCommand?.refuse() }
    if let events = command["events"] as? [[String: Any]] {
      if number != nil && events.count > 64 { typedCommand?.refuse() }
      handleInput(Array(events.prefix(64)), stale: stale, line: line)
    } else {
      typedCommand?.refuse()
    }
    if let number = number {
      say([
        "t": "input_done", "k": number, "ok": typedCommand?.ok == true,
        "posted": typedCommand?.posted ?? 0,
      ])
    }
    typedCommand = nil
  case "action":
    pushGeneration += 1
    guard let name = command["name"] as? String, actionNames.contains(name) else { return }
    runAction(name, bundleId: command["bundleId"] as? String, stale: stale || unlockRun != nil)
  case "keep":
    // Any line renews the idle deadline (above); a keep line does nothing else.
    return
  case "release":
    pushGeneration += 1
    // Normally only what this helper pressed is let go of. A rescue line, to a fresh helper,
    // names keys and buttons another helper pressed before it went away: those too.
    let rescue = command["rescue"] as? Bool == true
    heldKeys = releaseTargets(
      named: Array((command["keys"] as? [String] ?? []).prefix(64)), held: heldKeys, rescue: rescue,
      known: { keyCodes[$0] != nil })
    heldButtons = releaseTargets(
      named: Array((command["buttons"] as? [String] ?? []).prefix(3)), held: heldButtons,
      rescue: rescue, known: { ["left", "right", "middle"].contains($0) })
    releaseAll()
    say(["t": "released"])
  default:
    return
  }
}

// MARK: Named actions and open apps (1519 `actions`)

/// Presses a fixed shortcut with its own flags. A key of it the viewer already holds (Command for
/// Spotlight while Command is down) stays as it is: no second down and no up here, and its flag
/// stays on every event. Each press reads the lock fresh: a Mac locked midway gets no more
/// presses, and only the keys that went down are let go. Whether every key went down.
func postChord(_ keys: [String], mayPress: () -> Bool = { block(fresh: true) == nil }) -> Bool {
  guard keys.allSatisfy({ keyCodes[$0] != nil }) else { return false }
  let plan = chordPlan(keys, held: heldKeys)
  let post = { (code: String, down: Bool, flags: UInt64) -> Bool in
    guard let event = CGEvent(keyboardEventSource: nil, virtualKey: keyCodes[code]!, keyDown: down)
    else { return false }
    event.flags = CGEventFlags(rawValue: (event.flags.rawValue & ownKeyBits) | flags)
    event.post(tap: .cghidEventTap)
    return true
  }
  var down = 0
  for step in plan {
    guard mayPress() else { break }
    if step.own && !post(step.code, true, step.downFlags) { break }
    down += 1
  }
  // Let go in reverse, each modifier's flag gone as it goes up; a held key's flag stays.
  for step in chordReleases(plan, pressed: down) { _ = post(step.code, false, step.upFlags) }
  return down == plan.count
}

func actionDone(_ name: String, ok: Bool, bundleId: String? = nil) {
  var reply: [String: Any] = ["t": "action_done", "name": name, "ok": ok]
  if let bundleId { reply["bundleId"] = bundleId }
  say(reply)
}

func runAction(_ name: String, bundleId: String?, stale: Bool) {
  // An action is gated like a key press: dropped when it waited too long or the Mac is locked.
  // Only letting go goes whatever the lock says (Actions.swift `actionAllowed`).
  guard actionAllowed(name, stale: stale, block: { fresh in block(fresh: fresh) }) else {
    return actionDone(name, ok: false, bundleId: bundleId)
  }
  if name == "release_keys" {
    releaseAll()
    return actionDone(name, ok: true)
  }
  if name == "apps" {
    appsWanted = true
    sentIcons.removeAll()
    lastApps = nil
    return tellApps()
  }
  if let chord = actionChord(name) {
    return actionDone(name, ok: postChord(chord))
  }
  if let paths = actionApps(name) {
    guard let path = paths.first(where: { FileManager.default.fileExists(atPath: $0) }) else {
      return actionDone(name, ok: false)
    }
    // The lock is read again right before the launch, as a key press does.
    guard block(fresh: true) == nil else { return actionDone(name, ok: false) }
    // Done when macOS says the app opened, not when it was asked to.
    NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: path), configuration: NSWorkspace.OpenConfiguration()) {
      _, error in
      DispatchQueue.main.async { actionDone(name, ok: error == nil) }
    }
    return
  }
  if name == "activate", let bundleId {
    // Only an app that is open and has a window in the Dock: the list the viewer was sent.
    guard let app = regularApps().first(where: { $0.bundleIdentifier == bundleId }) else {
      return actionDone(name, ok: false, bundleId: bundleId)
    }
    // That running app itself, never a launch: an app that quit meanwhile is not opened again.
    // Each request reads the lock fresh, as a key press does.
    guard block(fresh: true) == nil else { return actionDone(name, ok: false, bundleId: bundleId) }
    app.unhide()
    guard block(fresh: true) == nil else { return actionDone(name, ok: false, bundleId: bundleId) }
    app.activate()
    // Bringing an app forward is not guaranteed on recent macOS: say whether that same process came.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
      let front = NSWorkspace.shared.frontmostApplication
      let came = !app.isTerminated && front?.processIdentifier == app.processIdentifier
      actionDone(name, ok: came, bundleId: bundleId)
      tellApps()
    }
    return
  }
  actionDone(name, ok: false, bundleId: bundleId)
}

var appsWanted = false
var sentIcons: Set<String> = []
var lastApps: String? = nil

func regularApps() -> [NSRunningApplication] {
  NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && $0.bundleIdentifier != nil }
}

func pngIcon(_ image: NSImage) -> String? {
  guard
    let rep = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: 32, pixelsHigh: 32, bitsPerSample: 8, samplesPerPixel: 4,
      hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
  else { return nil }
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  image.draw(in: NSRect(x: 0, y: 0, width: 32, height: 32))
  NSGraphicsContext.restoreGraphicsState()
  return rep.representation(using: .png, properties: [:])?.base64EncodedString()
}

/// Tells the open apps when they changed since last told: one row per bundle id, and each icon
/// once while its app stays in the list (an app that quits and comes back sends it again).
func tellApps() {
  guard appsWanted, unlockRun == nil, appsMayBeTold(currentBlock()) else { return }
  var seen: Set<String> = []
  let apps = Array(regularApps().filter { seen.insert($0.bundleIdentifier!).inserted }.prefix(40))
  sentIcons.formIntersection(apps.map { $0.bundleIdentifier! })
  let summary = apps.map { "\($0.bundleIdentifier!)|\($0.localizedName ?? "")|\($0.isActive)|\($0.isHidden)" }
    .joined(separator: "\n")
  if summary == lastApps { return }
  lastApps = summary
  let list: [[String: Any]] = apps.map { app in
    let id = app.bundleIdentifier!
    var item: [String: Any] = [
      "bundleId": id, "name": String((app.localizedName ?? id).prefix(80)), "active": app.isActive,
      "hidden": app.isHidden,
    ]
    if !sentIcons.contains(id), let icon = app.icon, let png = pngIcon(icon) {
      item["icon"] = png
      sentIcons.insert(id)
    }
    return item
  }
  guard appsMayBeTold(currentBlock()) else {
    lastApps = nil
    sentIcons.removeAll()
    return
  }
  say(["t": "apps", "apps": list])
}

// MARK: Gate-3 input at this session's lock screen

var wakeId: IOPMAssertionID = 0
var lastWake = -Double.infinity

func releaseWake() {
  if wakeId != 0 { _ = IOPMAssertionRelease(wakeId); wakeId = 0 }
}

func wakeForLockScreen() {
  let now = ProcessInfo.processInfo.systemUptime
  guard now - lastWake >= 1 else { return }
  lastWake = now
  _ = IOPMAssertionDeclareUserActivity("Persi remote input" as CFString, kIOPMUserActiveRemote, &wakeId)
  DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
    if unlockRun == nil && lastWake == now { releaseWake() }
  }
}

/// Secure input uses an ASCII-capable layout, which can differ from the desktop's. Never use a
/// dead key by itself. An unmapped scalar goes by Unicode instead of guessing a key combination.
func asciiLayoutMap() -> [UInt32: UnlockKey] {
  guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
    let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData)
  else { return [:] }
  let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
  return data.withUnsafeBytes { buffer in
    guard let layout = buffer.baseAddress?.assumingMemoryBound(to: UCKeyboardLayout.self) else { return [:] }
    let keyboard = UInt32(LMGetKbdType())
    return buildUnlockMap { code, state in
      var dead: UInt32 = 0
      var length = 0
      var chars = [UniChar](repeating: 0, count: 4)
      let status = UCKeyTranslate(
        layout, code, UInt16(kUCKeyActionDown), state, keyboard, 0, &dead, chars.count, &length, &chars)
      guard status == noErr, dead == 0, length == 1 else { return nil }
      return UInt32(chars[0])
    }
  }
}

func postUnlockStroke(_ stroke: UnlockStroke) -> Bool {
  let key: UnlockKey
  switch stroke {
  case .key(let mapped): key = mapped
  case .unicode: key = UnlockKey(code: 0, flags: 0)
  }
  guard let down = CGEvent(keyboardEventSource: nil, virtualKey: key.code, keyDown: true),
    let up = CGEvent(keyboardEventSource: nil, virtualKey: key.code, keyDown: false)
  else { return false }
  down.flags = CGEventFlags(rawValue: key.flags)
  up.flags = down.flags
  if case .unicode(let value) = stroke {
    guard let scalar = Unicode.Scalar(value) else { return false }
    withUnsafeTemporaryAllocation(of: UInt16.self, capacity: 2) { units in
      defer { wipeBytes(UnsafeMutableRawBufferPointer(units)) }
      var length = 0
      UTF16.encode(scalar) { unit in
        units[length] = unit
        length += 1
      }
      down.keyboardSetUnicodeString(stringLength: length, unicodeString: units.baseAddress)
      up.keyboardSetUnicodeString(stringLength: length, unicodeString: units.baseAddress)
    }
  }
  // Check after creating both events, immediately before the key-down. Always pair it with an up.
  guard !stopping.value, unlockGateOpen(screenFacts()), lockAccess().screen else { return false }
  if stroke == .enter { exitRelock.submittedReturn(now: ProcessInfo.processInfo.systemUptime) }
  down.post(tap: .cghidEventTap)
  up.post(tap: .cghidEventTap)
  return true
}

func completeUnlock(_ run: UnlockRun, result: UnlockProgress) {
  guard run === unlockRun else { return }
  switch result {
  case .wait(let delay):
    DispatchQueue.main.asyncAfter(deadline: .now() + delay) { advanceUnlock(run) }
    return
  case .success:
    exitRelock.unlocked()
    say(unlockReply(ok: true))
  case .failure(let reason):
    say(unlockReply(ok: false, reason: reason))
  }
  unlockRun = nil
  releaseWake()
  _ = block(fresh: true)
}

func advanceUnlock(_ run: UnlockRun) {
  guard run === unlockRun else { return }
  if stopping.value { finish() }
  let result = run.advance(
    now: ProcessInfo.processInfo.systemUptime, allowed: lockAccess().screen,
    capsLock: CGEventSource.flagsState(.hidSystemState).contains(.maskAlphaShift), facts: screenFacts(),
    readLayout: asciiLayoutMap, post: postUnlockStroke)
  completeUnlock(run, result: result)
}

func cancelUnlock() {
  if let run = unlockRun { completeUnlock(run, result: run.abort("changed")) }
}

func startUnlock(_ secret: UnlockSecret, at: Double, stale: Bool) {
  func refuse(_ reason: String) {
    secret.wipe()
    say(unlockReply(ok: false, reason: reason))
  }
  guard unlockRun == nil else { return refuse("busy") }
  guard !stale else { return refuse("timeout") }
  guard lockAccess().screen && currentBlock() == "lock_screen" else { return refuse("not_lock_screen") }
  lastCommand = Date()
  pushGeneration += 1
  releaseAll()
  let run = UnlockRun(secret, at: at)
  unlockRun = run
  wakeForLockScreen()
  DispatchQueue.main.asyncAfter(deadline: .now() + max(0, at + 10 - ProcessInfo.processInfo.systemUptime)) {
    [weak run] in
    if let run, run === unlockRun { completeUnlock(run, result: run.abort("timeout")) }
  }
  advanceUnlock(run)
}

/// Used even after the output pipe is gone. Keep this path independent of block() and say().
func relock() -> Bool {
  let facts = screenFacts()
  guard lockState(facts) != "locked", let keys = actionChord("lock") else { return false }
  if facts.screenLocked == true { return true }
  return postChord(keys) {
    let live = screenFacts()
    return unlockedNow(live) && lockState(live) != "locked"
  }
}

/// Set off the main queue when the pipe closes or SIGTERM arrives, so an input
/// backlog stops at once instead of running out first.
final class Flag: @unchecked Sendable {
  private let lock = NSLock()
  private var on = false
  var value: Bool { lock.lock(); defer { lock.unlock() }; return on }
  func set() { lock.lock(); on = true; lock.unlock() }
}
let stopping = Flag()

func finish() -> Never {
  stopping.set()
  unlockRun?.abort("stopping")
  queueLock.lock()
  for item in queued { item.secret?.wipe() }
  queueLock.unlock()
  releaseWake()
  releaseAll()
  // The pipe can close right after Return, before loginwindow publishes the result. Give the
  // session key a short chance to settle, inside the host's one-second shutdown deadline.
  let deadline = ProcessInfo.processInfo.systemUptime + 0.6
  var facts = screenFacts()
  while ProcessInfo.processInfo.systemUptime < deadline,
    exitRelock.waitingForResult(now: ProcessInfo.processInfo.systemUptime, facts: facts) {
    usleep(25_000)
    facts = screenFacts()
  }
  if exitRelock.needed(config: config, now: ProcessInfo.processInfo.systemUptime, facts: facts) { _ = relock() }
  exit(0)
}

/// Lines waiting for the main queue. Past `queueLimit` new input is dropped.
/// Input lines that let go of a key or button, or end a gesture, have room up to `letGoLimit`,
/// so what was pressed is let go; release and config lines are never dropped, and at most one keep
/// line waits. Each line keeps when it arrived.
let queueLimit = 256
let letGoLimit = 1_024
let queueLock = NSLock()
var queued: [(at: Double, data: Data, secret: UnlockSecret?, action: Bool, keep: Bool, line: Int)] = []
var lockCutoff = LockCutoff()
/// 1519 `text`: numbered commands a lock took back (under `queueLock`).
var typedCutoff = TypedCutoff()
var draining = false

/// Named actions waiting at once, at most; a second request for the open apps is not queued.
let actionLimit = 8

func enqueue(_ message: ControlLine) {
  let data: Data
  var secret: UnlockSecret?
  switch message {
  case .command(let command): data = command
  case .unlock(let record):
    data = Data()
    secret = record
  case .malformed:
    DispatchQueue.main.async { say(unlockReply(ok: false, reason: "malformed")) }
    return
  }
  let input = data.range(of: Data("\"t\":\"input\"".utf8)) != nil
  let action = data.range(of: Data("\"t\":\"action\"".utf8)) != nil
  let keep = data.range(of: Data("\"t\":\"keep\"".utf8)) != nil
  let settings = data.range(of: Data("\"config\"".utf8)) != nil
    ? (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] : nil
  queueLock.lock()
  let line = typedCutoff.arrived()
  if let settings, settings["t"] as? String == "config" {
    lockCutoff.received(LockConfig(settings), line: line)
  }
  if let secret, queued.contains(where: { $0.secret != nil }) {
    queueLock.unlock()
    secret.wipe()
    DispatchQueue.main.async { say(unlockReply(ok: false, reason: "busy")) }
    return
  }
  // 1519 `text`: the app saw the Mac lock; everything that arrived before this line is taken
  // back. Read here, as it arrives, so it is not queued behind the commands it takes back.
  if data.range(of: Data("\"t\":\"typing_stop\"".utf8)) != nil {
    typedCutoff.lockSeen()
    queueLock.unlock()
    return
  }
  // One keep line waiting is enough: more would only take room a release needs.
  if keep && queued.contains(where: { $0.keep }) {
    queueLock.unlock()
    return
  }
  if action {
    let actions = queued.filter { $0.action }
    let apps = data.range(of: Data("\"name\":\"apps\"".utf8)) != nil
    if actions.count >= actionLimit
      || (apps && actions.contains { $0.data.range(of: Data("\"name\":\"apps\"".utf8)) != nil })
    {
      queueLock.unlock()
      return
    }
  }
  // The end of a scroll or pinch has the same room: a gesture is never left open.
  let letsGo =
    input
    && (data.range(of: Data("\"down\":false".utf8)) != nil
      || data.range(of: Data("\"phase\":\"end\"".utf8)) != nil)
  // A waiting keep line takes no room from input.
  let room = queued.count - (queued.contains(where: { $0.keep }) ? 1 : 0)
  if input && room >= (letsGo ? letGoLimit : queueLimit) {
    queueLock.unlock()
    return
  }
  queued.append((ProcessInfo.processInfo.systemUptime, data, secret, action, keep, line))
  let start = !draining
  draining = true
  queueLock.unlock()
  if start { DispatchQueue.main.async { drain() } }
}

/// A few lines per turn of the main queue, so the timers and the signal source get turns between.
func drain() {
  for _ in 0..<8 {
    if stopping.value { finish() }
    queueLock.lock()
    if queued.isEmpty {
      draining = false
      queueLock.unlock()
      return
    }
    let next = queued.removeFirst()
    queueLock.unlock()
    let stale = ProcessInfo.processInfo.systemUptime - next.at > staleSeconds
    if let secret = next.secret {
      startUnlock(secret, at: next.at, stale: stale)
    } else {
      handle(next.data, stale: stale, line: next.line)
    }
  }
  DispatchQueue.main.async { drain() }
}

if CommandLine.arguments.dropFirst().first == "--capture" { ViewerCapture().run() }

signal(SIGTERM, SIG_IGN)
let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
term.setEventHandler {
  stopping.set()
  DispatchQueue.main.async { finish() }
}
term.resume()
signal(SIGPIPE, SIG_IGN)

let silence = DispatchSource.makeTimerSource(queue: .main)
silence.schedule(deadline: .now() + 1, repeating: 1)
silence.setEventHandler {
  if Date().timeIntervalSince(lastCommand) > silenceSeconds { finish() }
  // The viewer learns of a lock, the one thing that stops input (D-17), within a second.
  _ = block(fresh: true)
  tellInputSource()
}
silence.resume()

let quiet = DispatchSource.makeTimerSource(queue: .main)
quiet.schedule(deadline: .now() + gestureQuietSeconds, repeating: 0.25)
quiet.setEventHandler { endQuietGestures() }
quiet.resume()

// The open apps, once a viewer asked for them: looked at every second, told when they change.
let appsTimer = DispatchSource.makeTimerSource(queue: .main)
appsTimer.schedule(deadline: .now() + 1, repeating: 1)
appsTimer.setEventHandler { tellApps() }
appsTimer.resume()

// One reader owns the only raw copy of a line. Its fixed buffers are wiped on use and on EOF.
Thread.detachNewThread {
  let reader = ControlLineReader()
  let chunk = UnsafeMutableRawBufferPointer.allocate(byteCount: 16 * 1024, alignment: 1)
  defer { wipeBytes(chunk); chunk.deallocate() }
  while !stopping.value {
    let count = read(0, chunk.baseAddress, chunk.count)
    if count < 0 && errno == EINTR { continue }
    if count <= 0 { break }
    reader.consume(UnsafeMutableRawBufferPointer(rebasing: chunk[..<count]), receive: enqueue)
  }
  stopping.set()
  DispatchQueue.main.async { finish() }
}

// Gate 3 speaks both protocols. The lock stays closed until the host opts in for this session.
say([
  "t": "ready", "trusted": AXIsProcessTrusted(), "gate": 3, "actions": true, "text": true, "ack": true,
])
tellInputSource()
RunLoop.main.run()
