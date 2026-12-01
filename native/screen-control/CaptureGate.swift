import Foundation

/// The main process issues a short lease only to the focused picture in a live view.
func captureAllowed(front: pid_t?, parent: pid_t, secure: Bool, now: UInt64, until: UInt64) -> Bool {
  parent > 1 && front == parent && !secure && now < until
}

/// Whether a modifier's flagsChanged event on this Mac says it went down (AC-44). With a side
/// bit for either key of the family the side decides; a keyboard (or a remote tool) that sets only
/// the family flag, shared by left and right, counts as its left key. Fn reads its own flag.
func modifierDown(_ code: String, flags: UInt64) -> Bool? {
  let sides: [String: (family: UInt64, own: UInt64, other: UInt64, left: Bool)] = [
    "ShiftLeft": (0x20000, 0x02, 0x04, true), "ShiftRight": (0x20000, 0x04, 0x02, false),
    "ControlLeft": (0x40000, 0x01, 0x2000, true), "ControlRight": (0x40000, 0x2000, 0x01, false),
    "AltLeft": (0x80000, 0x20, 0x40, true), "AltRight": (0x80000, 0x40, 0x20, false),
    "MetaLeft": (0x100000, 0x08, 0x10, true), "MetaRight": (0x100000, 0x10, 0x08, false),
  ]
  if code == "Fn" { return flags & 0x800000 != 0 }
  guard let side = sides[code] else { return nil }
  guard flags & side.family != 0 else { return false }
  if flags & (side.own | side.other) == 0 { return side.left }
  return flags & side.own != 0
}

/// The modifiers still held after a tap reset, by side (the device bits of the event flags).
/// A family whose flag is set without a side bit goes as its left key; Fn by its own flag.
func heldModifierCodes(_ flags: UInt64) -> [String] {
  let families: [(family: UInt64, left: (UInt64, String), right: (UInt64, String))] = [
    (0x20000, (0x02, "ShiftLeft"), (0x04, "ShiftRight")),
    (0x40000, (0x01, "ControlLeft"), (0x2000, "ControlRight")),
    (0x80000, (0x20, "AltLeft"), (0x40, "AltRight")),
    (0x100000, (0x08, "MetaLeft"), (0x10, "MetaRight")),
  ]
  var codes: [String] = []
  for entry in families where flags & entry.family != 0 {
    let left = flags & entry.left.0 != 0
    let right = flags & entry.right.0 != 0
    if left || !right { codes.append(entry.left.1) }
    if right { codes.append(entry.right.1) }
  }
  if flags & 0x800000 != 0 { codes.append("Fn") }
  return codes
}
