// The screen control helper's input gate (1519), kept free of AppKit and event
// posting so `GateTests.swift` can run it with what is on screen stubbed.
//
// Under control every key and click reaches this Mac: a browser in front, a
// password field, macOS secure input and a system prompt stop nothing (the
// owner removed 1490 D-04 on November 30, 2026). Lock-screen rules follow below.
//
// D-19 (1958, December 18, 2026, superseding D-02 for a gate-3 host): a lock is either hard
// ("locked": the session unreadable, another user on the console, a login not done) or the
// session's own lock screen ("lock_screen"). A hard lock stops every press. At the lock screen a
// host that allows it (`config` `lockScreen`) gets keys, text, plain moves and gesture steps
// through, and button presses and drags only with `lockClicks` too (the viewer sees a picture of
// the lock screen). Named actions, numbered "Type text…" commands and the app list stay refused
// there. A gate-2 host keeps D-02: every lock blocks.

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
  /// The screen saver runs (`com.apple.ScreenSaver.Engine` is open), whatever app reads as front.
  /// A saver whose wake needs the password is a lock (D-02); a saver of either kind blocks, as on
  /// the picture side. It only adds blocking: the engine quits when the saver ends.
  var saverRunning: Bool = false
}

/// The screen saver's own app. It runs only while a saver shows, also when the front app read is
/// still the one under it (a saver starting, or one drawn for the desktop on newer macOS).
let screenSaverEngine = "com.apple.ScreenSaver.Engine"

/// The session's facts from `CGSessionCopyCurrentDictionary()` and what else is on screen.
/// A missing console or login-done key reads as false; a lock key that is not a number, as unknown.
func screenFactsFrom(
  session: [String: Any]?, front: String?, secureInput: Bool, promptWindows: [String],
  saverRunning: Bool = false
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
    promptWindows: promptWindows,
    saverRunning: saverRunning)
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
/// lock screen, also with a prompt over it) or a screen saver, and no screen saver running behind
/// it (D-02, December 1, 2026). Anything else counts as locked, so
/// a lock in transition is never missed. A browser, secure input and a system prompt block
/// nothing (the helper does not even look them up): on an unlocked desktop
/// an administrator prompt puts SecurityAgent in front (measured on macOS 27), and is typed into
/// like any other window. A prompt never stands in for an unlocked session.
func screenBlock(_ facts: ScreenFacts) -> String? {
  guard facts.sessionReadable, facts.screenLocked == false, facts.onConsole, facts.loginDone,
    !facts.saverRunning, let front = facts.front, !lockScreenApp(front)
  else { return "locked" }
  return nil
}

/// D-19: what stops input for a gate-3 host. "locked" is a hard block: the session unreadable, not
/// on the console, not logged in, a lock key that is not a number, or no front app read while the
/// lock key reads false. "lock_screen" is the session's own lock: the lock key set, the login
/// window or a screen saver in front, or a saver running. nil only where `screenBlock` gives nil,
/// so a gate-3 host never gets more through on an unlocked desktop than a gate-2 host.
func lockState(_ facts: ScreenFacts) -> String? {
  guard facts.sessionReadable, facts.onConsole, facts.loginDone, let lockKey = facts.screenLocked
  else { return "locked" }
  if lockKey { return "lock_screen" }
  guard let front = facts.front else { return "locked" }
  if facts.saverRunning || lockScreenApp(front) { return "lock_screen" }
  return nil
}

/// What the gate reads for the host's generation: everything is locked until the host says it
/// runs D-17 (gate 2); a gate-2 host keeps D-02 (`screenBlock`, every lock is "locked"), and only
/// a gate-3 host can see "lock_screen" (AC-63).
func gateReading(hostGate: Int, facts: () -> ScreenFacts) -> String? {
  if hostGate < 2 { return "locked" }
  return hostGate >= 3 ? lockState(facts()) : screenBlock(facts())
}

/// Whether a reading refuses button presses and drags: a hard lock always, the lock screen unless
/// the host allows clicks there (AC-72). Held buttons are let go in place on turning refused.
func refusesButtons(_ reading: String?, lockScreen: Bool, lockClicks: Bool) -> Bool {
  reading == "locked" || (reading == "lock_screen" && !(lockScreen && lockClicks))
}

/// Whether a reading takes back numbered "Type text…" commands: any lock, also the lock screen,
/// so queued text never lands in the password field.
func refusesTypedCommands(_ reading: String?) -> Bool {
  reading == "locked" || reading == "lock_screen"
}

/// Whether the open apps may be told: only on an unlocked desktop, never at the lock screen.
func appsMayBeTold(_ reading: String?) -> Bool { reading == nil }

/// Each config replaces the previous one. Only a literal true enables a gate-3 permission.
struct LockConfig {
  let gate: Int
  let lockScreen: Bool
  let lockClicks: Bool
  let relockOnExit: Bool

  init(_ command: [String: Any] = [:]) {
    func enabled(_ name: String) -> Bool {
      guard let value = command[name] as? NSNumber else { return false }
      return CFGetTypeID(value) == CFBooleanGetTypeID() && value.boolValue
    }
    gate = command["gate"] as? Int ?? 1
    lockScreen = gate == 3 && enabled("lockScreen")
    lockClicks = lockScreen && enabled("lockClicks")
    relockOnExit = gate == 3 && enabled("relockOnExit")
  }
}

/// A revoke applies as soon as the pipe reader sees it. A later grant only applies when its
/// config reaches the front of the queue. In particular, off followed by on cannot reauthorize
/// the commands that were in flight at off. Accessed under queueLock.
struct LockCutoff {
  private var screen = 0
  private var clicks = 0

  mutating func received(_ config: LockConfig, line: Int) {
    if !config.lockScreen { screen = line }
    if !config.lockClicks { clicks = line }
  }

  func permits(_ config: LockConfig, line: Int) -> (screen: Bool, clicks: Bool) {
    (config.lockScreen && line > screen, config.lockClicks && line > clicks)
  }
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
/// - A key press, a button press, a move (plain or a drag) and a gesture step need the Mac
///   unlocked, read fresh (v1.1.12 security review: a plain move no longer reuses an earlier
///   unlocked reading).
/// - D-19: at "lock_screen" a key press, text, a plain move and a gesture step pass only with
///   `lockScreen`; a button press and a drag need `lockClicks` too. Both default to false, so a
///   caller that does not pass them refuses the lock screen like any lock.
func gateDecision(
  _ event: GateEvent, stale: Bool, lockScreen: Bool = false, lockClicks: Bool = false,
  block: (_ fresh: Bool) -> String?
) -> GateDecision {
  switch event {
  case .keyUp(let held), .buttonUp(let held):
    return GateDecision(allowed: held, readFresh: nil)
  case .gestureEnd:
    return GateDecision(allowed: true, readFresh: nil)
  default:
    break
  }
  if stale { return GateDecision(allowed: false, readFresh: nil) }
  let clicks: Bool
  switch event {
  case .keyDown, .text, .gestureStep, .move(dragging: false):
    clicks = false
  case .buttonDown, .move(dragging: true):
    clicks = true
  default:
    return GateDecision(allowed: false, readFresh: nil)
  }
  let reading = block(true)
  if reading == "locked" { return GateDecision(allowed: false, readFresh: true) }
  if reading == "lock_screen" {
    return GateDecision(allowed: lockScreen && (!clicks || lockClicks), readFresh: true)
  }
  return GateDecision(allowed: true, readFresh: true)
}

/// The held buttons to let go of when the gate turns to locked (v1.1.12 security review): all of
/// them, at once, in place. Nothing when it was locked already or is not locked now.
func buttonsToReleaseOnLock(wasLocked: Bool, nowLocked: Bool, held: Set<String>) -> [String] {
  nowLocked && !wasLocked ? held.sorted() : []
}

/// Where a held button goes up: where the viewer says while the Mac reads unlocked; at the
/// helper's last posted position once it reads locked, so a release allowed as cleanup never
/// carries a position the viewer chose.
func buttonReleasePoint(
  requested: (x: Double, y: Double), last: (x: Double, y: Double), locked: Bool
) -> (x: Double, y: Double) {
  locked ? last : requested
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
  "MetaRight", "CapsLock", "Fn",
]

/// Event flag bits (CGEventFlags raw values) the helper sets.
let shiftFlag: UInt64 = 0x20000
let controlFlag: UInt64 = 0x40000
let optionFlag: UInt64 = 0x80000
let commandFlag: UInt64 = 0x100000
let alphaShiftFlag: UInt64 = 0x10000
let numericPadFlag: UInt64 = 0x200000
let secondaryFnFlag: UInt64 = 0x800000
let nonCoalescedFlag: UInt64 = 0x100

/// Each modifier's family flag plus its left or right device bit (IOLLEvent.h
/// NX_DEVICE*KEYMASK), as a real keyboard sets them, so apps that tell Left from Right Shift or
/// Option read it right; and Fn's flag, which has no side (AC-44).
let modifierBits: [String: UInt64] = [
  "ShiftLeft": shiftFlag | 0x02, "ShiftRight": shiftFlag | 0x04,
  "ControlLeft": controlFlag | 0x01, "ControlRight": controlFlag | 0x2000,
  "AltLeft": optionFlag | 0x20, "AltRight": optionFlag | 0x40,
  "MetaLeft": commandFlag | 0x08, "MetaRight": commandFlag | 0x10,
  "Fn": secondaryFnFlag,
]

/// The bits a fresh event keeps as its own: numeric pad on arrows, Fn on F keys and the
/// navigation keys, non-coalesced. Nothing else of the Mac's state leaks in.
let ownKeyBits: UInt64 = numericPadFlag | secondaryFnFlag | nonCoalescedFlag

/// The flags of what is held: each held modifier with its own side bit (so both Shifts held,
/// one let go, still says Shift with the other side's bit), Fn while Fn is held, Caps Lock.
func heldFlagBits(held: Set<String>, capsOn: Bool) -> UInt64 {
  var out: UInt64 = 0
  for key in held { if let bits = modifierBits[key] { out |= bits } }
  if capsOn { out |= alphaShiftFlag }
  return out
}

/// The autorepeat field of a posted key event (AC-43): 1 on a held key's repeat, else 0.
func keyAutorepeat(down: Bool, repeating: Bool) -> Int64 { down && repeating ? 1 : 0 }

/// The flags a posted key event carries (AC-44): the key's own bits from the fresh event and what
/// is held. Fn's own key-up and key-down carry Fn only while Fn is held, as on a real keyboard.
func postedKeyFlags(code: String, fresh: UInt64, held: Set<String>, capsOn: Bool) -> UInt64 {
  var own = fresh & ownKeyBits
  if code == "Fn" { own &= ~secondaryFnFlag }
  return own | heldFlagBits(held: held, capsOn: capsOn)
}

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
