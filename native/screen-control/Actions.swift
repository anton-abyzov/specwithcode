// Named actions a controlling viewer may ask for (1519 `actions`), kept free of AppKit so
// `GateTests.swift` can check the table. Each is a fixed shortcut or a fixed system app; a
// viewer never sends text or a path. Actions are gated like a key press (only a lock stops them),
// and none but `release_keys` runs at the lock screen (D-19), whatever the host allows there.

/// The keys of the shortcut an action presses, modifiers first and the key last; nil when the
/// action is not a shortcut.
func actionChord(_ name: String) -> [String]? {
  switch name {
  case "show_dock": return ["ControlLeft", "F3"]  // Move focus to the Dock; never Opt-Cmd-D, which changes a setting
  case "spotlight": return ["MetaLeft", "Space"]
  case "show_desktop": return ["F11"]
  case "previous_app": return ["MetaLeft", "Tab"]
  case "force_quit": return ["MetaLeft", "AltLeft", "Escape"]
  case "lock": return ["ControlLeft", "MetaLeft", "KeyQ"]
  case "screenshot": return ["MetaLeft", "ShiftLeft", "Digit5"]
  case "menu_bar": return ["ControlLeft", "F2"]
  case "send_escape_combo": return ["ControlLeft", "AltLeft", "Escape"]
  default: return nil
  }
}

/// The system apps an action opens, first one found wins; nil when the action opens no app.
func actionApps(_ name: String) -> [String]? {
  switch name {
  case "mission_control": return ["/System/Applications/Mission Control.app"]
  case "app_grid": return ["/System/Applications/Apps.app", "/System/Applications/Launchpad.app"]
  default: return nil
  }
}

/// Every action name the helper knows, as the app's list (`SCREEN_SHARE_ACTION_NAMES`).
let actionNames: Set<String> = [
  "show_dock", "mission_control", "app_grid", "spotlight", "show_desktop", "previous_app",
  "force_quit", "lock", "screenshot", "menu_bar", "send_escape_combo", "release_keys", "apps",
  "activate",
]

/// The pointer moves posted for one push past the bottom edge: the same point, pushing down.
let pushSteps = 3
let pushDelta: Int64 = 8

/// One move of an edge push (AC-48): where, how far down it pushes, and how long after the first.
struct PushMove: Equatable {
  let x: Double
  let y: Double
  let deltaX: Int64
  let deltaY: Int64
  let after: Double
}

/// A push past the bottom edge at a point on the last row: `pushSteps` moves on that same point,
/// each with a positive (downward) deltaY, as a mouse that keeps going gives.
func pushMoves(x: Double, y: Double) -> [PushMove] {
  (0..<pushSteps).map { PushMove(x: x, y: y, deltaX: 0, deltaY: pushDelta, after: 0.05 * Double($0)) }
}

/// One key of a named shortcut (AC-50): whether the helper presses it (`own`: not a key the viewer
/// already holds), and the flags on its key-down and on its key-up.
struct ChordStep: Equatable {
  let code: String
  let own: Bool
  let downFlags: UInt64
  let upFlags: UInt64
}

/// How a shortcut is pressed: in order, each key-down with the flags of every modifier pressed so
/// far; a key the viewer holds is not pressed again and its flag stays on every event. Its
/// key-up carries the flags of what is still down after it.
func chordPlan(_ keys: [String], held: Set<String>) -> [ChordStep] {
  var flags: UInt64 = 0
  var kept: UInt64 = 0
  var downs: [(code: String, own: Bool, flags: UInt64)] = []
  for key in keys {
    let own = !held.contains(key)
    if let bits = modifierBits[key] {
      flags |= bits
      if !own { kept |= bits }
    }
    downs.append((key, own, flags))
  }
  return downs.enumerated().map { index, entry in
    ChordStep(
      code: entry.code, own: entry.own, downFlags: entry.flags,
      upFlags: (index > 0 ? downs[index - 1].flags : 0) | kept)
  }
}

/// What goes up after `pressed` keys of a plan went down (a lock can stop it midway): every one of
/// them the helper pressed, in reverse order. A key the viewer holds stays down.
func chordReleases(_ plan: [ChordStep], pressed: Int) -> [ChordStep] {
  plan.prefix(pressed).reversed().filter { $0.own }
}

/// Whether a named action may run (AC-36): `release_keys` always (it only lets go); any other is
/// gated like a key press, refused when it waited too long or the Mac reads locked. D-19: refused
/// at the lock screen too, said here as well as by the gate's default, so a later default never
/// lets a shortcut or an app launch reach the lock screen (AC-60).
func actionAllowed(_ name: String, stale: Bool, block: (_ fresh: Bool) -> String?) -> Bool {
  if name == "release_keys" { return true }
  guard !stale else { return false }
  let reading = block(true)
  return reading != "locked" && reading != "lock_screen"
}
