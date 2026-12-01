import Foundation

/// The main process issues a short lease only to the focused picture in a live view.
func captureAllowed(front: pid_t?, parent: pid_t, secure: Bool, now: UInt64, until: UInt64) -> Bool {
  parent > 1 && front == parent && !secure && now < until
}

/// The modifiers still held after a tap reset, by side (the device bits of the event flags).
/// A family whose flag is set without a side bit goes as its left key.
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
  return codes
}

/// The keys this capture told the viewer were pressed, checked against the viewing Mac's own
/// keyboard (1519 follow-up). It acts only on positive evidence: a key goes up here only after a
/// sample has seen it down since its press and a later sample sees it up. A key no sample ever
/// saw down (no reading at all, a remapper, a posted key) is never let go by sampling; its own
/// key-up, a blur or a release still lets go of it.
struct PhysicalKeys {
  /// Each key reported down, and whether a sample has seen it down since that press.
  private(set) var held: [String: Bool] = [:]

  var isEmpty: Bool { held.isEmpty }

  /// A press reported to the viewer. A repeat keeps what the samples saw.
  mutating func pressed(_ code: String) {
    if held[code] == nil { held[code] = false }
  }

  /// A key-up reported to the viewer.
  mutating func released(_ code: String) {
    held[code] = nil
  }

  mutating func reset() {
    held.removeAll()
  }

  /// One sample of the keyboard. What it returns has been let go since a sample saw it down:
  /// those key-ups go to the viewer, in a stable order.
  mutating func sample(_ isDown: (String) -> Bool) -> [String] {
    var up: [String] = []
    for code in held.keys.sorted() {
      if isDown(code) { held[code] = true }
      else if held[code] == true {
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
      held[code] = true
      down.append(code)
    }
    return down
  }
}

/// The modifier keys, as KeyboardEvent codes: what goes down again as capture starts, and what is
/// never kept at a Command key-up. Caps Lock is a lock, never held.
let heldModifierKeys: [String] = [
  "AltLeft", "AltRight", "ControlLeft", "ControlRight", "MetaLeft", "MetaRight", "ShiftLeft", "ShiftRight",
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
