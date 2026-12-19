// Named actions a controlling viewer may ask for (1519 `actions`), kept free of AppKit so
// `GateTests.swift` can check the table. Each is a fixed shortcut or a fixed system app; a
// viewer never sends text or a path. Actions are gated like a key press (only a lock stops them),
// and none but `release_keys` runs at the lock screen (D-19), whatever the host allows there.

import CoreGraphics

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
  // 1975: the front app's windows. Backquote is virtual key 0x32 whatever the layout, the key
  // macOS's "Move focus to next window" listens on by default.
  case "next_window": return ["MetaLeft", "Backquote"]
  case "previous_window": return ["MetaLeft", "ShiftLeft", "Backquote"]
  case "app_windows": return ["ControlLeft", "ArrowDown"]  // Mission Control's "Application windows"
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
  "activate", "next_window", "previous_window", "app_windows",
]

/// A mouse pressed against the bottom edge keeps reporting downward motion. Maintain one
/// bounded series per hover, even when the viewer sends new positions faster than the timer.
final class DockPush {
  private let schedule: (Double, @escaping () -> Void) -> Void
  private let permittedCursor: () -> CGPoint?
  private let post: (CGPoint, CGPoint) -> Void
  private let delta = CGPoint(x: 0, y: 8)
  private var target: CGPoint?
  private var previous: CGPoint?
  private var generation = 0

  init(schedule: @escaping (Double, @escaping () -> Void) -> Void,
       permittedCursor: @escaping () -> CGPoint?, post: @escaping (CGPoint, CGPoint) -> Void) {
    self.schedule = schedule
    self.permittedCursor = permittedCursor
    self.post = post
  }

  /// The caller already gated this move. Subsequent steps must check again.
  func push(_ point: CGPoint) {
    post(point, delta)
    previous = target
    target = point
    guard previous == nil else { return }
    let mine = generation
    let repeats = 8
    for step in 1...repeats {
      schedule(0.05 * Double(step)) { [weak self] in
        guard let self, self.generation == mine, let latest = self.target else { return }
        guard let cursor = self.permittedCursor() else { return self.cancel() }
        func matches(_ point: CGPoint) -> Bool {
          abs(cursor.x - point.x) < 1 && abs(cursor.y - point.y) < 1
        }
        // WindowServer may still show the previous position just after a horizontal
        // update. Skip one tick without pulling the cursor back. A lock, a move away
        // or a second miss stops this series outright.
        let prior = self.previous
        self.previous = nil
        guard matches(latest) else {
          if step < repeats, let prior, prior.y == latest.y, matches(prior) { return }
          return self.cancel()
        }
        self.post(latest, self.delta)
        if step == repeats { self.cancel() }
      }
    }
  }

  func cancel() {
    previous = nil
    target = nil
    generation += 1
  }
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
