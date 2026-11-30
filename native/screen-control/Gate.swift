// The screen control helper's input gate (1519), kept free of AppKit and event
// posting so `GateTests.swift` can run it with what is on screen stubbed.
//
// Under control every key and click reaches this Mac: a browser in front, a
// password field, macOS secure input and a system prompt stop nothing (the
// owner removed 1490 D-04 on November 30, 2026). Only a locked Mac stops
// input (D-02: the lock screen is never sent, and it is not unlocked remotely).

/// What is on screen, read by `screenFacts()` in main.swift.
struct ScreenFacts: Equatable {
  /// The login session could be read. When it cannot, the Mac counts as locked.
  let sessionReadable: Bool
  /// The session says its screen is locked (`CGSSessionScreenIsLocked`).
  let screenLocked: Bool
  /// The session is the one on the console (false while another user is switched in).
  let onConsole: Bool
  /// The front app's bundle identifier, when one can be read.
  let front: String?
  /// `IsSecureEventInputEnabled()`: a password field or Secure Keyboard Entry has it on.
  let secureInput: Bool
  /// Owner names of system prompt windows on screen (SecurityAgent, coreautha).
  let promptWindows: [String]
}

/// What stops input right now: "locked", or nil when nothing does.
///
/// A browser, secure input and a system prompt are read but block nothing. The login window in
/// front with no system prompt on screen counts as locked even when the session says otherwise,
/// so a lock is never missed; an administrator prompt also puts the login window in front, but
/// with a SecurityAgent window up, and is typed into like any other window.
func screenBlock(_ facts: ScreenFacts) -> String? {
  if !facts.sessionReadable || facts.screenLocked || !facts.onConsole { return "locked" }
  if facts.front == "com.apple.loginwindow" && facts.promptWindows.isEmpty { return "locked" }
  return nil
}

/// One input event, as the gate sees it.
enum GateEvent: Equatable {
  case keyDown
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
  case .keyDown, .buttonDown, .gestureStep:
    return GateDecision(allowed: block(true) != "locked", readFresh: true)
  case .move(let dragging):
    return GateDecision(allowed: block(dragging) != "locked", readFresh: dragging)
  default:
    return GateDecision(allowed: false, readFresh: nil)
  }
}

let modifierCodes: Set<String> = [
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft",
  "MetaRight", "CapsLock",
]

/// What else is let go with a Command key let go: every held key that is not a modifier. macOS
/// sends no key-up for a key pressed with Command held (Cmd+C), so it would stay held here.
func keysLetGoWithCommand(_ code: String, held: Set<String>) -> [String] {
  guard code == "MetaLeft" || code == "MetaRight" else { return [] }
  return held.filter { !modifierCodes.contains($0) }.sorted()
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
