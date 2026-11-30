// Tests for the screen control helper's input gate (Gate.swift, 1519).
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

// Every value the gate has ever seen. Only "locked" may stop anything now; the rest are what
// hosts before November 30, 2026 reported, kept here so a block brought back fails these tests.
let blocks: [String?] = [nil, "secure_input", "system_prompt", "browser", "locked"]

let unlocked = ScreenFacts(
  sessionReadable: true, screenLocked: false, onConsole: true, front: "com.apple.finder",
  secureInput: false, promptWindows: [])

func facts(
  readable: Bool = true, locked: Bool = false, console: Bool = true, front: String? = "com.apple.finder",
  secure: Bool = false, prompts: [String] = []
) -> ScreenFacts {
  ScreenFacts(
    sessionReadable: readable, screenLocked: locked, onConsole: console, front: front, secureInput: secure,
    promptWindows: prompts)
}

@main
struct GateTests {
  static func main() {
    // What is on screen: only a lock blocks. A browser in front, secure input on and a
    // system prompt up block nothing (1490 D-04 removed, November 30, 2026).
    expect(screenBlock(unlocked) == nil, "an unlocked Mac blocks nothing")
    for browser in ["com.google.Chrome", "com.apple.Safari", "org.mozilla.firefox", "company.thebrowser.Browser"] {
      expect(screenBlock(facts(front: browser)) == nil, "\(browser) in front blocks nothing")
      expect(
        screenBlock(facts(front: browser, secure: true)) == nil,
        "\(browser) with a password field focused blocks nothing")
    }
    expect(screenBlock(facts(secure: true)) == nil, "macOS secure input blocks nothing")
    expect(
      screenBlock(facts(front: "com.apple.SecurityAgent", prompts: ["SecurityAgent"])) == nil,
      "a SecurityAgent prompt in front blocks nothing")
    expect(screenBlock(facts(prompts: ["coreautha"])) == nil, "a Touch ID prompt on screen blocks nothing")
    expect(
      screenBlock(facts(front: "com.apple.loginwindow", secure: true, prompts: ["SecurityAgent"])) == nil,
      "an administrator prompt (login window in front, SecurityAgent up) blocks nothing")
    expect(screenBlock(facts(front: nil)) == nil, "an unreadable front app alone blocks nothing")
    // A lock stops input (D-02), and what cannot be read counts as locked.
    expect(screenBlock(facts(locked: true)) == "locked", "a locked session")
    expect(screenBlock(facts(locked: true, front: "com.google.Chrome")) == "locked", "locked with a browser")
    expect(screenBlock(facts(readable: false)) == "locked", "an unreadable session counts as locked")
    expect(screenBlock(facts(console: false)) == "locked", "another user switched in counts as locked")
    expect(
      screenBlock(facts(front: "com.apple.loginwindow")) == "locked",
      "the login window in front with no prompt counts as locked")

    // Keys, clicks, drags, scrolls and moves pass whatever is reported, except a lock.
    let presses: [GateEvent] = [.keyDown, .buttonDown, .gestureStep, .move(dragging: true)]
    for block in blocks {
      for event in presses + [.move(dragging: false)] {
        let (decision, _) = decide(event, block: block)
        expect(decision.allowed == (block != "locked"), "\(event) with \(block ?? "nothing") reported")
      }
    }
    // Presses, drags and steps read the block fresh; a plain move may use a recent reading.
    for event in presses { expect(decide(event, block: nil).1 == [true], "\(event) reads the block fresh") }
    expect(decide(.move(dragging: false), block: nil).1 == [false], "plain move may use a recent reading")

    // The browser and secure-input end to end: what is on screen, through the gate, to a key.
    for screen in [facts(front: "com.google.Chrome"), facts(front: "com.google.Chrome", secure: true), facts(secure: true)] {
      let decision = gateDecision(.keyDown, stale: false, block: { _ in screenBlock(screen) })
      expect(decision.allowed, "a key reaches \(screen.front ?? "?") (secure input \(screen.secureInput))")
    }
    let lockedKey = gateDecision(.keyDown, stale: false, block: { _ in screenBlock(facts(locked: true)) })
    expect(!lockedKey.allowed, "a key does not reach a locked Mac")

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

    // Letting go of Command lets go of the keys pressed with it, not of other modifiers.
    expect(
      keysLetGoWithCommand("MetaLeft", held: ["KeyC", "ShiftLeft", "KeyV"]) == ["KeyC", "KeyV"],
      "Command up lets go of C and V, not Shift")
    expect(keysLetGoWithCommand("MetaRight", held: ["KeyA"]) == ["KeyA"], "right Command too")
    expect(keysLetGoWithCommand("ShiftLeft", held: ["KeyA"]).isEmpty, "Shift up lets go of nothing else")
    expect(keysLetGoWithCommand("MetaLeft", held: ["CapsLock", "AltLeft"]).isEmpty, "modifiers stay")

    // Named actions: each shortcut ends on a key the helper knows, and opens nothing else.
    for name in actionNames {
      if let chord = actionChord(name) {
        expect(!chord.isEmpty && actionApps(name) == nil, "\(name) is a shortcut only")
        for key in chord.dropLast() { expect(modifierCodes.contains(key), "\(name): \(key) is a modifier") }
        expect(!modifierCodes.contains(chord.last!), "\(name) ends on a key")
      }
    }
    expect(actionChord("show_dock") == ["ControlLeft", "F3"], "the Dock by Ctrl-F3, never a setting")
    expect(actionChord("run") == nil && actionApps("run") == nil, "an unknown name does nothing")
    expect(!actionNames.contains("run"), "an unknown name is not an action")
    for name in ["mission_control", "app_grid"] {
      expect(actionApps(name)?.allSatisfy { $0.hasPrefix("/System/Applications/") } == true, "\(name) opens a system app")
    }

    print("gate tests: \(checks - failures) of \(checks) passed")
    exit(failures == 0 ? 0 : 1)
  }
}
