// The screen control helper's input gate (1519), kept free of AppKit and event
// posting so `GateTests.swift` can run it with what is on screen stubbed.
//
// Under control every key and click reaches this Mac: a browser in front, a
// password field, macOS secure input and a system prompt stop nothing (the
// owner removed 1490 D-04 on November 30, 2026). Only a locked Mac stops
// input (D-02: the lock screen is never sent, and it is not unlocked remotely).

import Foundation

/// What is on screen, read by `screenFacts()` in main.swift through `screenFactsFrom`.
struct ScreenFacts: Equatable {
  /// The login session could be read. When it cannot, the Mac counts as locked.
  let sessionReadable: Bool
  /// The session's `CGSSessionScreenIsLocked`: false when the key is absent (macOS leaves it out
  /// while unlocked, measured on macOS 27), nil when it is there but not a number.
  let screenLocked: Bool?
  /// The session is the one on the console (false while another user is switched in).
  let onConsole: Bool
  /// The session finished logging in (`kCGSessionLoginDoneKey`).
  let loginDone: Bool
  /// The front app's bundle identifier, when one can be read.
  let front: String?
  /// Whether macOS secure input is on. Not looked up by the helper: it blocks nothing (D-17).
  let secureInput: Bool
  /// Owner names of system prompt windows on screen. Not looked up by the helper: they block nothing.
  let promptWindows: [String]
}

/// The session's facts from `CGSessionCopyCurrentDictionary()` and what else is on screen.
/// A missing console or login-done key reads as false; a lock key that is not a number, as unknown.
func screenFactsFrom(
  session: [String: Any]?, front: String?, secureInput: Bool, promptWindows: [String]
) -> ScreenFacts {
  let flag = { (key: String) -> Bool in (session?[key] as? NSNumber)?.boolValue ?? false }
  let lockValue = session?["CGSSessionScreenIsLocked"]
  return ScreenFacts(
    sessionReadable: session != nil,
    screenLocked: lockValue == nil ? false : (lockValue as? NSNumber)?.boolValue,
    onConsole: flag("kCGSSessionOnConsoleKey"),
    loginDone: flag("kCGSessionLoginDoneKey"),
    front: front,
    secureInput: secureInput,
    promptWindows: promptWindows)
}


/// Front apps that mean the user's desktop is not what is shown: the login window (the lock
/// screen, also with a prompt over it) and any screen saver. The picture side counts a running
/// screen saver as locked too (Electron's idle state), so a saver is woken at the machine.
func lockScreenApp(_ front: String) -> Bool {
  front == "com.apple.loginwindow" || front.hasPrefix("com.apple.ScreenSaver.")
}

/// What stops input right now: "locked", or nil when nothing does.
///
/// Input needs positive evidence of an unlocked desktop: the session read, its lock key absent or
/// false, on the console, logged in, and a front app that is read and is not the login window (the
/// lock screen, also with a prompt over it) or a screen saver. Anything else counts as locked, so
/// a lock in transition is never missed. A browser, secure input and a system prompt block
/// nothing (the helper does not even look them up): on an unlocked desktop
/// an administrator prompt puts SecurityAgent in front (measured on macOS 27), and is typed into
/// like any other window. A prompt never stands in for an unlocked session.
func screenBlock(_ facts: ScreenFacts) -> String? {
  guard facts.sessionReadable, facts.screenLocked == false, facts.onConsole, facts.loginDone,
    let front = facts.front, !lockScreenApp(front)
  else { return "locked" }
  return nil
}

/// One input event, as the gate sees it.
enum GateEvent: Equatable {
  case keyDown
  /// 1519 `text`: characters posted as one key-down and key-up pair; gated like a key press.
  case text
  /// `held`: this helper pressed the key and has not let go of it yet.
  case keyUp(held: Bool)
  case buttonDown
  case buttonUp(held: Bool)
  /// `dragging`: a button is held, so the move is a drag.
  case move(dragging: Bool)
  /// A scroll or pinch step that is not the end of the gesture.
  case gestureStep
  /// The end of a scroll or pinch.
  case gestureEnd
}

/// What the gate decided, and whether it read the block fresh to decide.
struct GateDecision: Equatable {
  let allowed: Bool
  /// nil when the block was not read: a stale event, or one that only lets go.
  let readFresh: Bool?
}

/// Whether one event may be posted.
///
/// - A key or button the helper pressed can always be let go, and a gesture can always end,
///   whatever blocks input and however long the event waited.
/// - Anything else that waited too long (`stale`) is dropped without reading the block.
/// - A key press, a button press, a drag and a gesture step need the Mac unlocked, read fresh.
/// - A plain move needs it unlocked too; a recent reading is enough.
func gateDecision(_ event: GateEvent, stale: Bool, block: (_ fresh: Bool) -> String?) -> GateDecision {
  switch event {
  case .keyUp(let held), .buttonUp(let held):
    return GateDecision(allowed: held, readFresh: nil)
  case .gestureEnd:
    return GateDecision(allowed: true, readFresh: nil)
  default:
    break
  }
  if stale { return GateDecision(allowed: false, readFresh: nil) }
  switch event {
  case .keyDown, .text, .buttonDown, .gestureStep:
    return GateDecision(allowed: block(true) != "locked", readFresh: true)
  case .move(let dragging):
    return GateDecision(allowed: block(dragging) != "locked", readFresh: dragging)
  default:
    return GateDecision(allowed: false, readFresh: nil)
  }
}

/// 1519 `text`: how one numbered input command (a "Type text…" record) goes. It is typed whole or
/// stops at its first refused press or text, so nothing lands after a hole; what lets go of a held
/// key still goes. The app is told whether the whole command went (`input_done`).
struct TypedCommand {
  private(set) var ok = true
  /// How many events, from the first, went before the first refused one: the app counts the
  /// characters of those as typed (`posted` in `input_done`).
  private(set) var posted = 0

  /// Whether this event goes, given what the gate decided for it.
  mutating func take(_ event: GateEvent, allowed: Bool) -> Bool {
    switch event {
    case .keyUp, .buttonUp, .gestureEnd:
      if ok && allowed { posted += 1 }
      return allowed
    default:
      break
    }
    if !ok { return false }
    if !allowed { ok = false }
    if ok { posted += 1 }
    return ok
  }

  /// The same, read again before each event: a lock seen since the command arrived (`takenBack`,
  /// the helper's own or the app's `typing_stop`) stops it there, even mid-command and even when
  /// the Mac is unlocked again by the next event. A key it pressed still goes up.
  mutating func take(_ event: GateEvent, allowed: Bool, takenBack: Bool) -> Bool {
    if takenBack { ok = false }
    return take(event, allowed: allowed)
  }

  /// An event the helper could not read at all: the command is not typed whole.
  mutating func refuse() { ok = false }
}

/// 1519 `text`: which numbered commands ("Type text…") a lock took back. Each line read gets a
/// number as it arrives; a lock the helper sees, or the app's `typing_stop`, refuses every
/// numbered command that arrived before it, even when it is handled after an unlock.
struct TypedCutoff {
  private(set) var lines = 0
  private var cutoff = 0

  /// A line arrived: its number.
  mutating func arrived() -> Int {
    lines += 1
    return lines
  }

  /// A lock was seen (or the app said so): everything that arrived until now is refused.
  mutating func lockSeen() { cutoff = lines }

  /// Whether the numbered command that arrived as line `line` was taken back.
  func refused(_ line: Int) -> Bool { line <= cutoff }
}

let modifierCodes: Set<String> = [
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft",
  "MetaRight", "CapsLock",
]

/// What else is let go with a Command key let go: the keys first pressed while Command was held
/// (`underCommand`) and still held, once no Command is left (`held` is after this key-up). macOS
/// sends no key-up for a key pressed with Command held (Cmd+C), so it would stay held here; a key
/// held from before Command is not touched.
///
/// `keepPressed` (`held_keys`, 1519 follow-up): the viewer read its own keyboard at this key-up, let go of
/// what was up and keeps what is still down (Command let go before C), so nothing more goes here.
func keysLetGoWithCommand(_ code: String, held: Set<String>, underCommand: Set<String>, keepPressed: Bool = false)
  -> [String]
{
  guard !keepPressed, code == "MetaLeft" || code == "MetaRight" else { return [] }
  guard !held.contains("MetaLeft") && !held.contains("MetaRight") else { return [] }
  return held.intersection(underCommand).filter { !modifierCodes.contains($0) }.sorted()
}

/// What a release line lets go of. Normally only what this helper holds. A rescue line, sent to
/// a fresh helper after another one went away, also names what that one pressed: those are let
/// go of too, when they are known keys or buttons.
func releaseTargets(named: [String], held: Set<String>, rescue: Bool, known: (String) -> Bool)
  -> Set<String>
{
  guard rescue else { return held }
  return held.union(named.filter(known))
}

/// The most UTF-16 code units one `text` event carries: macOS takes at most 20 in one key event
/// (`CGEventKeyboardSetUnicodeString`). The app checks the same limit (`SCREEN_SHARE_TEXT_MAX`).
let textMaxUnits = 20

/// A `text` event's characters as UTF-16, or nil when it is not one the app sends: empty, longer
/// than `textMaxUnits`, or with a control character (Return, Tab and the rest go as keys). A Swift
/// String is always well formed, so a lone surrogate never reaches here as one.
func textUnits(_ value: Any?) -> [UInt16]? {
  guard let text = value as? String else { return nil }
  let units = Array(text.utf16)
  guard !units.isEmpty, units.count <= textMaxUnits else { return nil }
  for unit in units where unit < 0x20 || (unit >= 0x7F && unit <= 0x9F) { return nil }
  return units
}

/// The physical keys whose characters the helper tells the app, in the app's order
/// (`SCREEN_SHARE_LAYOUT_SAMPLE_CODES`): the viewer compares them with its own layout.
let layoutSampleCodes = [
  "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyA", "KeyS", "KeyZ", "KeyM", "Semicolon",
  "Quote", "BracketLeft", "Comma", "Period", "Slash",
]

/// What the helper tells about the input source, or nil when there is no name: the name cut to
/// 64 characters, and the sampled keys only when every one was read (each at most 4 characters).
func inputSourceReport(name: String?, keys: [String?]) -> [String: Any]? {
  guard let name = name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
  var report: [String: Any] = ["t": "input_source", "name": String(name.prefix(64))]
  let read = keys.compactMap { $0 }.filter { $0.utf16.count <= 4 }
  if keys.count == layoutSampleCodes.count && read.count == keys.count { report["keys"] = read }
  return report
}
