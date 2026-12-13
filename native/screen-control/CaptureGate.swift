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

/// The keys this capture told the viewer were pressed, checked against the viewing Mac's own
/// keyboard (1519 follow-up). The tap's key-down is the evidence of a press, so a quick tap whose
/// key-up the tap missed is caught too. A key goes up by sampling only after two looks in a row,
/// 250 ms apart, find it up: a key held stays held however long, and any key event the tap had
/// queued before the first look has been handled by the second, so a sampled key-up never
/// overtakes an earlier edge (Command let go while V's key-down still waited).
struct PhysicalKeys {
  /// Each key reported down, with how many looks in a row have found it up (0 or 1).
  private(set) var held: [String: Int] = [:]

  var isEmpty: Bool { held.isEmpty }

  /// A press or a repeat reported to the viewer, or a key found held as capture starts.
  mutating func pressed(_ code: String) {
    held[code] = 0
  }

  /// A key-up reported to the viewer.
  mutating func released(_ code: String) {
    held[code] = nil
  }

  mutating func reset() {
    held.removeAll()
  }

  /// One look at the keyboard. What it returns was found up on this look and the one before: those
  /// key-ups go to the viewer, in a stable order.
  mutating func sample(_ isDown: (String) -> Bool) -> [String] {
    var up: [String] = []
    for code in held.keys.sorted() {
      if isDown(code) { held[code] = 0 }
      else if held[code] == 0 { held[code] = 1 }
      else {
        up.append(code)
        held[code] = nil
      }
    }
    return up
  }

  /// At the last Command's key-up: the keys reported down, other than `modifiers`, that the
  /// keyboard says are down now. The viewer keeps those held on the machine and lets go of the
  /// rest it pressed under Command, as before.
  mutating func stillDown(except modifiers: Set<String>, _ isDown: (String) -> Bool) -> [String] {
    var down: [String] = []
    for code in held.keys.sorted() where !modifiers.contains(code) && isDown(code) {
      held[code] = 0
      down.append(code)
    }
    return down
  }
}

/// The modifier keys, as KeyboardEvent codes: what goes down again as capture starts, and what is
/// never kept at a Command key-up. Caps Lock is a lock, never held.
let heldModifierKeys: [String] = [
  "AltLeft", "AltRight", "ControlLeft", "ControlRight", "Fn", "MetaLeft", "MetaRight", "ShiftLeft",
  "ShiftRight",
]

/// One key line for the viewer. A Command key-up, from the tap or from a sample, says which other
/// keys are still down (`held`), so the viewer never mistakes it for an older helper's.
func captureKeyMessage(_ code: String, down: Bool, caps: Bool, repeating: Bool = false,
                       held: () -> [String]) -> [String: Any] {
  var message: [String: Any] = ["t": "key", "code": code, "down": down, "caps": caps, "repeat": repeating]
  if !down && (code == "MetaLeft" || code == "MetaRight") { message["held"] = held() }
  return message
}

/// How often the capture samples the keyboard while it reported something held: every tenth
/// tick of its 25 ms timer.
let physicalSampleTicks = 10
