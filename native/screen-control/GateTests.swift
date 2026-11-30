// Tests for the screen control helper's input gate (Gate.swift, 1519 D-04).
// Run: native/screen-control/test.sh (CI runs it on macOS for every change here).

import Foundation

var failures = 0
var checks = 0

func expect(_ condition: Bool, _ label: String, line: Int = #line) {
  checks += 1
  if !condition {
    failures += 1
    FileHandle.standardError.write("FAIL line \(line): \(label)\n".data(using: .utf8)!)
  }
}

/// A block reader that answers `value` and records each read.
final class Reader {
  let value: String?
  var reads: [Bool] = []
  init(_ value: String?) { self.value = value }
  func read(_ fresh: Bool) -> String? {
    reads.append(fresh)
    return value
  }
}

func decide(_ event: GateEvent, stale: Bool = false, block: String?) -> (GateDecision, [Bool]) {
  let reader = Reader(block)
  let decision = gateDecision(event, stale: stale, block: reader.read)
  return (decision, reader.reads)
}

let blocks: [String?] = [nil, "secure_input", "system_prompt", "browser", "locked"]

@main
struct GateTests {
  static func main() {
    // A key press reads the block fresh and needs nothing blocking.
    for block in blocks {
      let (decision, reads) = decide(.keyDown, block: block)
      expect(decision.allowed == (block == nil), "key down with \(block ?? "nothing") blocking")
      expect(reads == [true], "key down reads the block fresh (\(block ?? "nothing"))")
    }

    // A key or button this helper holds is always let go, without reading the block,
    // even when the line waited too long.
    for block in blocks {
      for stale in [false, true] {
        let (key, keyReads) = decide(.keyUp(held: true), stale: stale, block: block)
        expect(key.allowed, "held key let go (\(block ?? "nothing"), stale \(stale))")
        expect(keyReads.isEmpty, "a let-go reads no block")
        let (button, _) = decide(.buttonUp(held: true), stale: stale, block: block)
        expect(button.allowed, "held button let go (\(block ?? "nothing"), stale \(stale))")
        let (end, _) = decide(.gestureEnd, stale: stale, block: block)
        expect(end.allowed, "a gesture always ends (\(block ?? "nothing"), stale \(stale))")
      }
    }

    // A key or button this helper never pressed is not let go: no key-up out of nowhere.
    expect(!decide(.keyUp(held: false), block: nil).0.allowed, "unheld key up dropped")
    expect(!decide(.buttonUp(held: false), block: nil).0.allowed, "unheld button up dropped")

    // Stale presses, steps and moves are dropped without reading the block.
    for event in [GateEvent.keyDown, .buttonDown, .gestureStep, .move(dragging: false), .move(dragging: true)] {
      let (decision, reads) = decide(event, stale: true, block: nil)
      expect(!decision.allowed, "stale \(event) dropped")
      expect(reads.isEmpty, "stale \(event) reads no block")
    }

    // A browser in front or secure input stops keys, not clicks, scrolls or moves (D-04).
    for block in ["browser", "secure_input"] {
      expect(!decide(.keyDown, block: block).0.allowed, "\(block) stops keys")
      expect(decide(.buttonDown, block: block).0.allowed, "\(block) lets clicks through")
      expect(decide(.gestureStep, block: block).0.allowed, "\(block) lets scrolls through")
      expect(decide(.move(dragging: true), block: block).0.allowed, "\(block) lets drags through")
    }

    // A system prompt stops presses, steps and drags; a lock stops every move too.
    for event in [GateEvent.buttonDown, .gestureStep, .move(dragging: true)] {
      let (prompt, reads) = decide(event, block: "system_prompt")
      expect(!prompt.allowed, "system prompt stops \(event)")
      expect(reads == [true], "\(event) reads the block fresh")
      expect(!decide(event, block: "locked").0.allowed, "lock stops \(event)")
    }
    expect(decide(.move(dragging: false), block: "system_prompt").0.allowed, "plain move under a prompt")
    expect(!decide(.move(dragging: false), block: "locked").0.allowed, "lock stops a plain move")
    expect(decide(.move(dragging: false), block: nil).1 == [false], "plain move may use a recent reading")

    // A normal release lets go only of what this helper holds; a rescue line adds what it names.
    let known: (String) -> Bool = { ["KeyA", "ShiftLeft", "MetaLeft"].contains($0) }
    expect(
      releaseTargets(named: ["KeyA", "MetaLeft"], held: ["ShiftLeft"], rescue: false, known: known)
        == ["ShiftLeft"], "normal release ignores names it never pressed")
    expect(
      releaseTargets(named: ["KeyA", "Nope"], held: ["ShiftLeft"], rescue: true, known: known)
        == ["ShiftLeft", "KeyA"], "rescue release adds known names only")
    expect(
      releaseTargets(named: [], held: [], rescue: false, known: known).isEmpty, "nothing held, nothing let go")

    print("gate tests: \(checks - failures) of \(checks) passed")
    exit(failures == 0 ? 0 : 1)
  }
}
