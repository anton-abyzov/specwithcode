// Named actions a controlling viewer may ask for (1519 `actions`), kept free of AppKit so
// `GateTests.swift` can check the table. Each is a fixed shortcut or a fixed system app; a
// viewer never sends text or a path. Actions are gated like a key press (only a lock stops them).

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
