import Foundation

/// The main process issues a short lease only to the focused picture in a live view.
func captureAllowed(front: pid_t?, parent: pid_t, secure: Bool, now: UInt64, until: UInt64) -> Bool {
  parent > 1 && front == parent && !secure && now < until
}

/// The key edges a modifier's flagsChanged event on this Mac reports (PR 1186 review): with side
/// bits, the key's own; with only the shared family flag, the family counts as its left key, so a
/// left-and-right overlap reported without sides goes down once and up once. `held` is what this
/// capture already reported down. nil: not a modifier.
func modifierEdges(_ code: String, flags: UInt64, held: Set<String>) -> [(code: String, down: Bool)]? {
  let families: [(family: UInt64, left: (UInt64, String), right: (UInt64, String))] = [
    (0x20000, (0x02, "ShiftLeft"), (0x04, "ShiftRight")),
    (0x40000, (0x01, "ControlLeft"), (0x2000, "ControlRight")),
    (0x80000, (0x20, "AltLeft"), (0x40, "AltRight")),
    (0x100000, (0x08, "MetaLeft"), (0x10, "MetaRight")),
  ]
  if code == "Fn" { return [(code, flags & 0x800000 != 0)] }
  guard let entry = families.first(where: { $0.left.1 == code || $0.right.1 == code }) else { return nil }
  let keys = [entry.left.1, entry.right.1]
  let heldHere = keys.filter { held.contains($0) }
  if flags & entry.family == 0 {
    // The family is up: every key of it this capture holds goes up.
    return heldHere.isEmpty ? [(code, false)] : heldHere.map { ($0, false) }
  }
  if flags & (entry.left.0 | entry.right.0) == 0 {
    // Only the shared flag: down once, as the left key.
    return heldHere.isEmpty ? [(entry.left.1, true)] : []
  }
  let own = code == entry.left.1 ? entry.left.0 : entry.right.0
  var edges: [(code: String, down: Bool)] = [(code, flags & own != 0)]
  // A left key held from a side-less report, now reported by side: let go of it if its bit is off.
  for key in heldHere where key != code {
    let bit = key == entry.left.1 ? entry.left.0 : entry.right.0
    if flags & bit == 0 { edges.append((key, false)) }
  }
  return edges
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
