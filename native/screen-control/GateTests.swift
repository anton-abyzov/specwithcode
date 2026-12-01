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
  sessionReadable: true, screenLocked: false, onConsole: true, loginDone: true, front: "com.apple.finder",
  secureInput: false, promptWindows: [])

func facts(
  readable: Bool = true, locked: Bool? = false, console: Bool = true, loginDone: Bool = true,
  front: String? = "com.apple.finder", secure: Bool = false, prompts: [String] = []
) -> ScreenFacts {
  ScreenFacts(
    sessionReadable: readable, screenLocked: locked, onConsole: console, loginDone: loginDone, front: front,
    secureInput: secure, promptWindows: prompts)
}

/// The session dictionary as macOS 27 gave it on an unlocked Mac (no lock key at all).
let unlockedSession: [String: Any] = [
  "kCGSSessionOnConsoleKey": 1, "kCGSessionLoginDoneKey": 1, "kCGSSessionUserIDKey": 501,
]

func session(_ changes: [String: Any?]) -> [String: Any] {
  var out = unlockedSession
  for (key, value) in changes { out[key] = value }
  return out
}

func read(_ session: [String: Any]?, front: String? = "com.apple.finder", prompts: [String] = []) -> String? {
  screenBlock(screenFactsFrom(session: session, front: front, secureInput: false, promptWindows: prompts))
}

@main
struct GateTests {
  static func main() {
    expect(captureAllowed(front: 42, parent: 42, secure: false, now: 99, until: 100), "live capture lease")
    expect(!captureAllowed(front: 43, parent: 42, secure: false, now: 99, until: 100), "another app")
    expect(!captureAllowed(front: nil, parent: 42, secure: false, now: 99, until: 100), "unknown front app")
    expect(!captureAllowed(front: 42, parent: 42, secure: true, now: 99, until: 100), "local secure input")
    expect(!captureAllowed(front: 42, parent: 42, secure: false, now: 100, until: 100), "lease expired")
    expect(!captureAllowed(front: 1, parent: 1, secure: false, now: 99, until: 100), "orphan helper")
    expect(heldModifierCodes(0x20000 | 0x04) == ["ShiftRight"], "right Shift held after a reset")
    expect(heldModifierCodes(0x100000 | 0x08 | 0x10) == ["MetaLeft", "MetaRight"], "both Commands held")
    expect(heldModifierCodes(0x80000 | 0x40 | 0x40000 | 0x2000) == ["ControlRight", "AltRight"], "right Control and Option")
    expect(heldModifierCodes(0x80000) == ["AltLeft"], "a family flag with no side bit goes as left")
    expect(heldModifierCodes(0x04) == [], "a side bit without its family flag is not held")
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
    // A prompt never stands in for an unlocked desktop: the login window in front is the lock
    // screen, with or without a prompt over it (measured locked on macOS 27: loginwindow in front,
    // SecurityAgent up). On an unlocked desktop the prompt puts SecurityAgent in front instead.
    expect(
      screenBlock(facts(front: "com.apple.loginwindow", secure: true, prompts: ["SecurityAgent"])) == "locked",
      "the login window in front with a prompt over it counts as locked")
    expect(screenBlock(facts(front: nil)) == "locked", "an unreadable front app counts as locked")
    expect(screenBlock(facts(locked: nil)) == "locked", "a lock value that cannot be read counts as locked")
    expect(screenBlock(facts(loginDone: false)) == "locked", "a session still logging in counts as locked")
    expect(
      screenBlock(facts(front: "com.apple.ScreenSaver.Engine")) == "locked",
      "a screen saver in front counts as locked, as the picture side counts it")
    // A lock stops input (D-02), and what cannot be read counts as locked.
    expect(screenBlock(facts(locked: true)) == "locked", "a locked session")
    expect(screenBlock(facts(locked: true, front: "com.google.Chrome")) == "locked", "locked with a browser")
    expect(screenBlock(facts(readable: false)) == "locked", "an unreadable session counts as locked")
    expect(screenBlock(facts(console: false)) == "locked", "another user switched in counts as locked")
    expect(
      screenBlock(facts(front: "com.apple.loginwindow")) == "locked",
      "the login window in front with no prompt counts as locked")

    // The fact reader, from the session dictionary itself.
    expect(read(unlockedSession) == nil, "the unlocked session as macOS 27 gives it (no lock key)")
    expect(
      read(unlockedSession, front: "com.apple.SecurityAgent", prompts: ["SecurityAgent"]) == nil,
      "an administrator prompt on an unlocked desktop (SecurityAgent in front, measured)")
    expect(read(nil) == "locked", "no session dictionary")
    expect(read(session(["CGSSessionScreenIsLocked": 1])) == "locked", "the lock key set")
    expect(read(session(["CGSSessionScreenIsLocked": true])) == "locked", "the lock key set as a Boolean")
    expect(read(session(["CGSSessionScreenIsLocked": 0])) == nil, "the lock key cleared")
    expect(read(session(["CGSSessionScreenIsLocked": "yes"])) == "locked", "a lock key that is not a number")
    expect(read(session(["kCGSSessionOnConsoleKey": nil])) == "locked", "no console key")
    expect(read(session(["kCGSSessionOnConsoleKey": 0])) == "locked", "fast user switching: another user on the console")
    expect(read(session(["kCGSessionLoginDoneKey": nil])) == "locked", "no login-done key")
    expect(read(unlockedSession, front: nil) == "locked", "the session unlocked but the front app unreadable")
    expect(
      read(session(["CGSSessionScreenIsLocked": 1]), front: "com.apple.ScreenSaver.Engine") == "locked",
      "a password-protected screen saver")
    expect(
      read(session(["CGSSessionScreenIsLocked": 1]), front: "com.apple.loginwindow", prompts: ["SecurityAgent"])
        == "locked",
      "locking with a prompt already up")
    expect(
      read(unlockedSession, front: "com.apple.loginwindow", prompts: ["SecurityAgent", "coreautha"]) == "locked",
      "a lock in transition: no lock key yet, the login window in front with a prompt")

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

    // Letting go of the last Command lets go of the keys pressed with it, and of nothing else.
    expect(
      keysLetGoWithCommand(
        "MetaLeft", held: ["KeyC", "ShiftLeft", "KeyV"], underCommand: ["KeyC", "KeyV"])
        == ["KeyC", "KeyV"],
      "Command up lets go of C and V, not Shift")
    expect(
      keysLetGoWithCommand("MetaRight", held: ["KeyA"], underCommand: ["KeyA"]) == ["KeyA"],
      "right Command too")
    expect(
      keysLetGoWithCommand("MetaLeft", held: ["KeyA"], underCommand: []).isEmpty,
      "a key held from before Command stays")
    expect(
      keysLetGoWithCommand("MetaLeft", held: ["KeyC", "MetaRight"], underCommand: ["KeyC"]).isEmpty,
      "the other Command is still down: nothing goes yet")
    expect(
      keysLetGoWithCommand("ShiftLeft", held: ["KeyA"], underCommand: ["KeyA"]).isEmpty,
      "Shift up lets go of nothing else")
    expect(
      keysLetGoWithCommand("MetaLeft", held: ["CapsLock", "AltLeft"], underCommand: ["AltLeft"])
        .isEmpty, "modifiers stay")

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

    // 1519 `text`: refused on a locked Mac like a key press, the lock read fresh for each post;
    // dropped when it waited too long; never a way to let go of anything.
    for block in blocks {
      let (decision, reads) = decide(.text, block: block)
      expect(decision.allowed == (block != "locked"), "text with \(block ?? "nothing") in the way")
      expect(reads == [true], "text reads the lock fresh")
    }
    let (staleText, staleReads) = decide(.text, stale: true, block: nil)
    expect(!staleText.allowed && staleReads.isEmpty, "stale text is dropped without a read")

    // Text events: 1 to 20 UTF-16 code units, no control character; emoji count as their units.
    expect(textUnits("Привет") == Array("Привет".utf16), "Cyrillic goes as text")
    expect(textUnits("ü") == Array("ü".utf16), "an accented letter goes as text")
    expect(textUnits(String(repeating: "a", count: 20))?.count == 20, "20 units fit")
    expect(textUnits(String(repeating: "a", count: 21)) == nil, "21 units are refused")
    expect(textUnits(String(repeating: "😀", count: 10))?.count == 20, "10 emoji are 20 units")
    expect(textUnits(String(repeating: "😀", count: 11)) == nil, "11 emoji are 22 units: refused")
    expect(textUnits("") == nil, "empty text is refused")
    expect(textUnits("a\nb") == nil && textUnits("\t") == nil && textUnits("\r") == nil, "Return and Tab go as keys")
    expect(textUnits("\u{7F}") == nil && textUnits("\u{85}") == nil, "DEL and C1 controls are refused")
    expect(textUnits(42) == nil && textUnits(nil) == nil, "only a string is text")

    // A "Type text…" command goes whole or stops at its first refused press; a held key still
    // goes up after it, and the app hears it was not typed whole.
    var whole = TypedCommand()
    expect(whole.take(.text, allowed: true) && whole.take(.keyDown, allowed: true), "allowed events go")
    expect(whole.take(.keyUp(held: true), allowed: true) && whole.ok, "a whole command is ok")
    var cut = TypedCommand()
    expect(cut.take(.keyDown, allowed: true), "Return goes down")
    expect(!cut.take(.text, allowed: false) && !cut.ok, "locked text stops the command")
    expect(cut.take(.keyUp(held: true), allowed: true), "the held Return still goes up")
    expect(!cut.take(.text, allowed: true), "no text goes after the hole")
    expect(!cut.take(.keyDown, allowed: true) && !cut.ok, "no key goes after the hole either")
    var stale = TypedCommand()
    let (staleDecision, _) = decide(.text, stale: true, block: nil)
    expect(!stale.take(.text, allowed: staleDecision.allowed) && !stale.ok, "stale text is a refusal the app hears")
    var counted = TypedCommand()
    expect(counted.take(.text, allowed: true) && counted.take(.keyDown, allowed: true), "two go")
    expect(counted.take(.keyUp(held: true), allowed: true), "the Return goes up")
    expect(!counted.take(.text, allowed: false) && !counted.take(.text, allowed: true), "then a hole")
    expect(counted.posted == 3 && !counted.ok, "three events went before the hole")
    var none = TypedCommand()
    expect(!none.take(.text, allowed: false) && none.posted == 0, "nothing went")

    // A lock seen takes back every numbered command that arrived before it, handled later or not.
    var cutoff = TypedCutoff()
    let first = cutoff.arrived()
    let second = cutoff.arrived()
    expect(!cutoff.refused(first) && !cutoff.refused(second), "nothing taken back before a lock")
    cutoff.lockSeen()
    let third = cutoff.arrived()
    expect(cutoff.refused(first) && cutoff.refused(second), "queued before the lock: refused after an unlock too")
    expect(!cutoff.refused(third), "arrived after the lock was seen: the app sent it knowing")
    cutoff.lockSeen()
    expect(cutoff.refused(third), "a second lock takes that one back too")

    // A lock seen while a command is already running stops the rest of it, even unlocked again.
    var running = TypedCutoff()
    let runningLine = running.arrived()
    var midway = TypedCommand()
    expect(midway.take(.keyDown, allowed: true, takenBack: running.refused(runningLine)), "the first press goes")
    _ = running.arrived()
    running.lockSeen()
    expect(!midway.take(.text, allowed: true, takenBack: running.refused(runningLine)), "text after the stop does not go, though unlocked")
    expect(midway.take(.keyUp(held: true), allowed: true, takenBack: running.refused(runningLine)), "the pressed key still goes up")
    expect(!midway.ok && midway.posted == 1, "the app hears the prefix that went, not the whole")

    var unread = TypedCommand()
    unread.refuse()
    expect(!unread.ok && !unread.take(.text, allowed: true), "an event that cannot be read stops the command")

    // The input source: a name, and the sampled keys only when all of them were read.
    let keys16: [String?] = layoutSampleCodes.map { _ in "q" }
    expect(inputSourceReport(name: "ABC", keys: keys16)?["keys"] as? [String] == keys16.compactMap { $0 }, "all keys read")
    var missing = keys16
    missing[3] = nil
    expect(inputSourceReport(name: "Russian", keys: missing)?["keys"] == nil, "a key not read: no keys")
    expect(inputSourceReport(name: "  ", keys: keys16) == nil, "no name: nothing to tell")
    expect((inputSourceReport(name: String(repeating: "x", count: 99), keys: [])?["name"] as? String)?.count == 64, "a long name is cut")

    // Physical key state on the viewing Mac (1519 follow-up).
    var keys = PhysicalKeys()
    keys.pressed("KeyA")
    expect(keys.sample { _ in true }.isEmpty, "a key still down stays held")
    expect(keys.sample { _ in false }.isEmpty, "one look up is not enough")
    expect(keys.sample { _ in true }.isEmpty && keys.held["KeyA"] == 0, "down again: held, count reset")
    expect(keys.sample { _ in false }.isEmpty, "up once more")
    expect(keys.sample { _ in false } == ["KeyA"], "a missed key-up: two looks up in a row, let go")
    expect(keys.isEmpty, "a key let go by sampling is forgotten")
    expect(keys.sample { _ in false }.isEmpty, "let go once only")
    // A quick tap whose key-up was missed before any look saw it down: the press is the evidence.
    keys.pressed("KeyT")
    _ = keys.sample { _ in false }
    expect(keys.sample { _ in false } == ["KeyT"], "a quick tap's missed key-up is caught")
    keys.pressed("KeyB")
    keys.released("KeyB")
    _ = keys.sample { _ in false }
    expect(keys.sample { _ in false }.isEmpty, "a key-up that came is not sent again")
    keys.pressed("KeyC")
    _ = keys.sample { _ in false }
    keys.pressed("KeyC")
    expect(keys.held["KeyC"] == 0, "a repeat is a press: the count starts again")
    // Order: a look that finds Command up only marks it; a key-down the tap had queued is handled
    // before the next look, so it still goes under Command.
    keys.reset()
    keys.pressed("MetaLeft")
    expect(keys.sample { _ in false }.isEmpty, "Command found up once: nothing sent yet")
    keys.pressed("KeyV")
    keys.released("MetaLeft")
    expect(keys.sample { $0 == "KeyV" }.isEmpty && keys.held["MetaLeft"] == nil, "the tap's own Command key-up came")
    keys.reset()
    // AC-41: a modifier held 10 s with no other input stays held (40 samples, 250 ms apart).
    keys.pressed("ShiftLeft")
    var letGo: [String] = []
    for _ in 0..<40 { letGo += keys.sample { $0 == "ShiftLeft" } }
    expect(letGo.isEmpty && keys.held["ShiftLeft"] == 0, "AC-41: a modifier held 10 s stays held")
    expect(physicalSampleTicks * 25 == 250, "samples every 250 ms")
    expect(Set(heldModifierKeys + ["CapsLock"]) == modifierCodes, "the capture's modifiers are the helper's")
    // Command let go before C: C is still down here, so the viewer keeps it.
    keys.reset()
    for code in ["MetaLeft", "KeyC", "KeyV"] { keys.pressed(code) }
    keys.released("MetaLeft")
    expect(keys.stillDown(except: modifierCodes) { $0 == "KeyC" || $0 == "ShiftLeft" } == ["KeyC"],
           "at Command's key-up only keys still down here, never modifiers")
    expect(keys.held["KeyC"] == 0, "a key seen down at Command's key-up starts its count again")
    expect(keys.stillDown(except: modifierCodes) { _ in false }.isEmpty, "C let go first: nothing kept")
    // A Command key-up a sample found (before the tap's own) carries `held` too, so a C still
    // down is kept either way; other key-ups carry nothing more.
    keys.reset()
    for code in ["MetaLeft", "KeyC"] { keys.pressed(code) }
    _ = keys.sample { $0 == "KeyC" }
    let sampled = keys.sample { $0 == "KeyC" }.map { code in
      captureKeyMessage(code, down: false, caps: false) {
        keys.stillDown(except: Set(heldModifierKeys + ["CapsLock"])) { $0 == "KeyC" }
      }
    }
    expect(sampled.count == 1 && sampled[0]["code"] as? String == "MetaLeft"
             && sampled[0]["held"] as? [String] == ["KeyC"], "a sampled Command key-up keeps C")
    expect(captureKeyMessage("KeyC", down: false, caps: false) { ["KeyV"] }["held"] == nil,
           "only a Command key-up says what is held")
    expect(captureKeyMessage("MetaRight", down: true, caps: false) { ["KeyV"] }["held"] == nil,
           "a Command press says nothing")
    // The machine's side: a Command key-up with keepPressed lets go of nothing else.
    expect(
      keysLetGoWithCommand("MetaLeft", held: ["KeyC"], underCommand: ["KeyC"], keepPressed: true).isEmpty,
      "keepPressed: a key still held under Command stays held")
    expect(
      keysLetGoWithCommand("MetaLeft", held: ["KeyC"], underCommand: ["KeyC"]) == ["KeyC"],
      "no keepPressed (an older viewer): Command lets go of C as before")

    print("gate tests: \(checks - failures) of \(checks) passed")
    exit(failures == 0 ? 0 : 1)
  }
}
