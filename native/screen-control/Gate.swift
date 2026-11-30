// The screen control helper's input gate (1519, D-04), kept free of AppKit and
// event posting so `GateTests.swift` can run it with the blocks stubbed.
//
// What blocks input is one of "secure_input", "system_prompt", "browser" or
// "locked", or nil when nothing does. It is read by `currentBlock()` in
// main.swift; here it comes in as a closure, read only when the event needs it.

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
/// - A key press needs nothing blocking, read fresh: secure input, a system prompt, a browser
///   in front and a locked machine all stop it.
/// - A button press, a drag and a gesture step need no system prompt and no lock, read fresh.
/// - A plain move needs no lock; a recent reading is enough.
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
  case .keyDown:
    return GateDecision(allowed: block(true) == nil, readFresh: true)
  case .buttonDown, .gestureStep:
    let now = block(true)
    return GateDecision(allowed: now != "system_prompt" && now != "locked", readFresh: true)
  case .move(let dragging):
    let now = block(dragging)
    let allowed = now != "locked" && !(dragging && now == "system_prompt")
    return GateDecision(allowed: allowed, readFresh: dragging)
  default:
    return GateDecision(allowed: false, readFresh: nil)
  }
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
