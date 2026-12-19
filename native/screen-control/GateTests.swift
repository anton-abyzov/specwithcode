// Tests for the screen control helper's input gate (Gate.swift, 1519).
// Run: native/screen-control/test.sh (CI runs it on macOS for every change here).

import CoreGraphics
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
    expect(heldModifierCodes(0x800000) == ["Fn"], "Fn held after a reset")
    // A modifier's flagsChanged on this Mac (AC-44, PR 1186 review): side bits decide; the shared
    // family flag alone counts as the left key, down once and up once.
    func run(_ steps: [(String, UInt64)], from start: Set<String> = []) -> (edges: [String], held: Set<String>) {
      var held = start
      var out: [String] = []
      for (code, flags) in steps {
        for edge in modifierEdges(code, flags: flags, held: held) ?? [] {
          if edge.down { held.insert(edge.code) } else { held.remove(edge.code) }
          out.append("\(edge.code)\(edge.down ? "+" : "-")")
        }
      }
      return (out, held)
    }
    let sidelessSteps: [(String, UInt64)] = [
      ("ShiftLeft", 0x20000), ("ShiftRight", 0x20000), ("ShiftLeft", 0x20000), ("ShiftRight", 0),
    ]
    let sideless = run(sidelessSteps)
    expect(sideless.edges == ["ShiftLeft+", "ShiftLeft-"], "side-less overlap: Shift down once, up once")
    expect(sideless.held.isEmpty, "side-less overlap: nothing left held")
    let sidedSteps: [(String, UInt64)] = [
      ("ShiftLeft", 0x20000 | 0x02), ("ShiftRight", 0x20000 | 0x06), ("ShiftLeft", 0x20000 | 0x04),
      ("ShiftRight", 0),
    ]
    let sided = run(sidedSteps)
    expect(
      sided.edges == ["ShiftLeft+", "ShiftRight+", "ShiftLeft-", "ShiftRight-"], "with side bits each key is its own")
    expect(sided.held.isEmpty, "with side bits nothing left held")
    let resetSteps: [(String, UInt64)] = [("ShiftRight", 0)]
    let afterReset = run(resetSteps, from: Set(heldModifierCodes(0x20000)))
    expect(afterReset.edges == ["ShiftLeft-"] && afterReset.held.isEmpty, "a reset's left Shift goes up with a right-hand release")
    let mixedSteps: [(String, UInt64)] = [("ShiftLeft", 0x20000), ("ShiftRight", 0x20000 | 0x04)]
    let mixed = run(mixedSteps)
    expect(mixed.edges == ["ShiftLeft+", "ShiftRight+", "ShiftLeft-"], "a side-less left let go once sides show it up")
    let fnSteps: [(String, UInt64)] = [("Fn", 0x800000), ("Fn", 0)]
    expect(run(fnSteps).edges == ["Fn+", "Fn-"], "Fn by its own flag")
    expect(modifierEdges("KeyA", flags: 0x20000, held: []) == nil, "not a modifier")
    // Posted flags (AC-44): each held modifier with its own side bit; Fn's flag while Fn is held.
    expect(
      heldFlagBits(held: ["ShiftLeft", "ShiftRight"], capsOn: false) == 0x20000 | 0x02 | 0x04,
      "both Shifts held carry both side bits")
    expect(
      heldFlagBits(held: ["ShiftRight"], capsOn: false) == 0x20000 | 0x04,
      "left Shift let go with right held: Shift stays with the right bit only")
    expect(heldFlagBits(held: ["Fn"], capsOn: false) == 0x800000, "Fn held")
    expect(heldFlagBits(held: [], capsOn: true) == 0x10000, "Caps Lock on")
    let freshArrow: UInt64 = 0x200000 | 0x800000 | 0x100
    expect(
      postedKeyFlags(code: "ArrowLeft", fresh: freshArrow | 0x20000, held: [], capsOn: false) == freshArrow,
      "an arrow keeps its own numeric pad and Fn bits; a stray Shift from this Mac does not leak")
    expect(
      postedKeyFlags(code: "KeyE", fresh: 0x100, held: ["Fn"], capsOn: false) == 0x100 | 0x800000,
      "a key pressed with Fn held carries Fn")
    expect(
      postedKeyFlags(code: "KeyE", fresh: 0x100, held: [], capsOn: false) == 0x100,
      "no Fn once Fn is let go")
    expect(
      postedKeyFlags(code: "Fn", fresh: 0x800000 | 0x100, held: [], capsOn: false) == 0x100,
      "Fn's own key-up carries no Fn")
    expect(
      postedKeyFlags(code: "Fn", fresh: 0x100, held: ["Fn"], capsOn: false) == 0x100 | 0x800000,
      "Fn's own key-down carries Fn")
    expect(modifierCodes.contains("Fn"), "Fn is not let go with Command")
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
    // D-02 (December 1, 2026): a running saver blocks whatever app reads as front; with no saver
    // running nothing changes.
    expect(
      screenBlock(screenFactsFrom(
        session: unlockedSession, front: "com.apple.finder", secureInput: false, promptWindows: [],
        saverRunning: true)) == "locked",
      "a screen saver running behind another front app counts as locked")
    expect(
      screenBlock(screenFactsFrom(
        session: session(["CGSSessionScreenIsLocked": 1]), front: "com.apple.finder", secureInput: false,
        promptWindows: [], saverRunning: true)) == "locked",
      "a password screen saver (session locked) counts as locked")
    expect(
      screenBlock(screenFactsFrom(
        session: unlockedSession, front: "com.apple.finder", secureInput: false, promptWindows: [],
        saverRunning: false)) == nil,
      "no saver running blocks nothing")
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
    // Presses, drags, steps and plain moves read the block fresh (v1.1.12 security review).
    for event in presses + [.move(dragging: false)] {
      expect(decide(event, block: nil).1 == [true], "\(event) reads the block fresh")
    }
    // A lock seen while a button is held lets go of it in place, once.
    expect(
      buttonsToReleaseOnLock(wasLocked: false, nowLocked: true, held: ["right", "left"]) == ["left", "right"],
      "turning locked lets go of every held button")
    expect(
      buttonsToReleaseOnLock(wasLocked: true, nowLocked: true, held: ["left"]).isEmpty,
      "already locked: nothing again")
    expect(
      buttonsToReleaseOnLock(wasLocked: false, nowLocked: false, held: ["left"]).isEmpty,
      "unlocked: a drag stays held")
    let lockedUp = buttonReleasePoint(requested: (10, 20), last: (300, 400), locked: true)
    expect(lockedUp.x == 300 && lockedUp.y == 400, "a release after a lock goes up where the pointer was")
    let unlockedUp = buttonReleasePoint(requested: (10, 20), last: (300, 400), locked: false)
    expect(unlockedUp.x == 10 && unlockedUp.y == 20, "an unlocked release goes where the viewer dropped")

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
    // Pressing a shortcut (AC-50): flags build up on the way down; every modifier pressed is let
    // go in reverse, each up carrying only what is still down.
    let lock = chordPlan(["ControlLeft", "MetaLeft", "KeyQ"], held: [])
    let ctrl = modifierBits["ControlLeft"]!
    let cmd = modifierBits["MetaLeft"]!
    expect(lock.map(\.downFlags) == [ctrl, ctrl | cmd, ctrl | cmd], "lock: flags build up")
    expect(
      chordReleases(lock, pressed: 3).map(\.code) == ["KeyQ", "MetaLeft", "ControlLeft"],
      "lock: everything let go, in reverse")
    expect(
      chordReleases(lock, pressed: 3).map(\.upFlags) == [ctrl | cmd, ctrl, 0],
      "lock: each up carries only what is still down")
    for pressed in 0...3 {
      let ups = chordReleases(lock, pressed: pressed)
      expect(
        ups.map(\.code) == Array(lock.prefix(pressed).map(\.code).reversed()),
        "lock stopped after \(pressed) presses lets go of exactly those, in reverse")
    }
    for name in actionNames {
      guard let chord = actionChord(name) else { continue }
      let plan = chordPlan(chord, held: [])
      let ups = chordReleases(plan, pressed: plan.count)
      expect(ups.map(\.code) == Array(chord.reversed()), "\(name): every key let go in reverse")
      expect(ups.last?.upFlags == 0, "\(name): no modifier flag left after the last up")
    }
    // A Command the viewer holds (Spotlight while Command is down): not pressed, not let go,
    // and its flag stays on every event.
    let spotlight = chordPlan(["MetaLeft", "Space"], held: ["MetaLeft"])
    expect(spotlight.map(\.own) == [false, true], "a held Command is not pressed again")
    expect(chordReleases(spotlight, pressed: 2).map(\.code) == ["Space"], "a held Command stays down")
    expect(spotlight[1].upFlags == cmd, "the held Command's flag stays on the Space up")

    // A viewer can send a new edge position every 33 ms. Keep one series of follow-ups,
    // always at the latest point. An older series must not run after cancellation and re-entry.
    var scheduled: [(Double, () -> Void)] = []
    var pushed: [CGPoint] = []
    var hostCursor: CGPoint?
    let dock = DockPush(
      schedule: { delay, run in scheduled.append((delay, run)) },
      permittedCursor: { hostCursor },
      post: { point, delta in
        expect(delta.x == 0 && delta.y > 0, "the edge pushes down")
        pushed.append(point)
        hostCursor = point
      })
    let edge = CGPoint(x: 640, y: 899)
    let nextEdge = CGPoint(x: 660, y: 899)
    dock.push(edge)
    let count = scheduled.count
    expect(pushed == [edge], "the initial push posts immediately")
    expect(count > 0 && scheduled.last!.0 == 0.4, "the push lasts 400 ms")
    dock.push(nextEdge)
    expect(scheduled.count == count && pushed.last == nextEdge, "motion does not restart the timer")
    scheduled.removeFirst().1()
    expect(pushed.count == 3 && pushed.last == nextEdge, "the pending step follows horizontal movement")
    dock.cancel()
    let old = scheduled
    scheduled.removeAll()
    dock.push(edge)
    for step in old { step.1() }
    expect(pushed.count == 4, "a cancelled push cannot pull the pointer back")
    hostCursor = nil
    scheduled.removeFirst().1()
    hostCursor = edge
    for step in scheduled { step.1() }
    expect(pushed.count == 4, "a lock cancels the entire series even after unlock")
    scheduled.removeAll()
    dock.push(nextEdge)
    for step in scheduled { step.1() }
    expect(pushed.count == 5 + count && pushed.last == nextEdge, "a stationary hover finishes")
    scheduled.removeAll()
    dock.push(edge)
    expect(scheduled.count == count, "another hover starts after the last step")

    // The next 50 ms tick may read a horizontal move from the preceding 33 ms sample.
    dock.push(nextEdge)
    let sent = pushed.count
    hostCursor = edge
    scheduled.removeFirst().1()
    expect(pushed.count == sent, "do not move a cursor whose update has not landed yet")
    hostCursor = nextEdge
    scheduled.removeFirst().1()
    expect(pushed.count == sent + 1 && pushed.last == nextEdge, "resume at the new sample")
    hostCursor = CGPoint(x: 660, y: 860)
    scheduled.removeFirst().1()
    hostCursor = nextEdge
    for step in scheduled { step.1() }
    expect(pushed.count == sent + 1, "moving off the edge cancels even after returning")
    scheduled.removeAll()
    dock.push(edge)
    dock.push(nextEdge)
    hostCursor = CGPoint(x: 680, y: 899)
    scheduled.removeFirst().1()
    hostCursor = nextEdge
    for step in scheduled { step.1() }
    expect(pushed.count == sent + 3, "an unrelated horizontal position also cancels")

    scheduled.removeAll()
    dock.push(edge)
    dock.push(nextEdge)
    hostCursor = edge
    scheduled.removeFirst().1()
    scheduled.removeFirst().1()
    hostCursor = nextEdge
    for step in scheduled { step.1() }
    expect(pushed.count == sent + 5, "the prior location is tolerated only once")

    // Autorepeat (AC-43): set on a held key's repeat only.
    expect(keyAutorepeat(down: true, repeating: true) == 1, "a repeat says so")
    expect(keyAutorepeat(down: true, repeating: false) == 0, "a first press is not a repeat")
    expect(keyAutorepeat(down: false, repeating: true) == 0, "a key-up is never a repeat")
    // Caps Lock (AC-42) is AlphaShift on every posted key.
    expect(
      postedKeyFlags(code: "KeyA", fresh: 0, held: [], capsOn: true) == alphaShiftFlag,
      "Caps Lock on: AlphaShift on a letter")

    // Actions on a locked Mac (AC-36): all refused but letting go; a stale one too.
    for name in actionNames {
      for block in blocks {
        let reader = Reader(block)
        let allowed = actionAllowed(name, stale: false, block: reader.read)
        expect(
          allowed == (name == "release_keys" || block != "locked"),
          "\(name) with \(block ?? "nothing") in the way")
      }
      expect(
        actionAllowed(name, stale: true, block: { _ in nil }) == (name == "release_keys"),
        "\(name) that waited too long")
    }

    expect(actionChord("show_dock") == ["ControlLeft", "F3"], "the Dock by Ctrl-F3, never a setting")
    // 1975: the front app's windows, by the keys macOS listens on by default.
    expect(actionChord("next_window") == ["MetaLeft", "Backquote"], "next window by Cmd-`")
    expect(
      actionChord("previous_window") == ["MetaLeft", "ShiftLeft", "Backquote"],
      "previous window by Cmd-Shift-`")
    expect(actionChord("app_windows") == ["ControlLeft", "ArrowDown"], "the app's windows by Ctrl-Down")
    let windowPlan = chordPlan(["MetaLeft", "ShiftLeft", "Backquote"], held: [])
    expect(
      windowPlan.last?.downFlags == modifierBits["MetaLeft"]! | modifierBits["ShiftLeft"]!,
      "previous window: the grave key goes down under Command and Shift")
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

    testLockPermissions()
    testUnlockReader()
    testUnlockRun()
    testExitRelock()
    print("gate tests: \(checks - failures) of \(checks) passed")
    exit(failures == 0 ? 0 : 1)
  }
}

let login = "com.apple.loginwindow"
let passwordScreen = facts(locked: true, front: login)
let fullLockConfig = LockConfig(["gate": 3, "lockScreen": true, "lockClicks": true])
let hardLocks = [
  facts(readable: false, locked: true, front: login),
  facts(locked: true, console: false, front: login),
  facts(locked: true, loginDone: false, front: login),
  facts(locked: nil, front: login),
  facts(front: nil),
]

func testLockPermissions() {
  // A button-down can be the first event to refresh the gate. An old refusal must
  // never send a newly permitted press to the last point, even without a prior move.
  for refused in [true, false] {
    let point = buttonReleasePoint(requested: (12, 45), last: (80, 90), locked: refused, down: true)
    expect(point.x == 12 && point.y == 45, "a permitted press always lands at its requested point")
    let up = buttonReleasePoint(requested: (12, 45), last: (80, 90), locked: refused, down: false)
    expect(up.x == (refused ? 80 : 12) && up.y == (refused ? 90 : 45),
           "only a cleanup release stays at the old point")
  }
  let keys: [GateEvent] = [.keyDown, .text, .move(dragging: false), .gestureStep]
  let buttons: [GateEvent] = [.move(dragging: true), .buttonDown]
  func permits(_ event: GateEvent, _ reading: String?, _ config: LockConfig) -> Bool {
    let reader = Reader(reading)
    let result = gateDecision(event, stale: false, lockScreen: config.lockScreen,
                              lockClicks: config.lockClicks, block: reader.read)
    expect(reader.reads == [true], "gate 3 reads every press fresh")
    return result.allowed
  }
  for hard in hardLocks {
    let reading = gateReading(hostGate: 3) { hard }
    expect(reading == "locked" && !unlockGateOpen(hard), "a hard block refuses the panel")
    for event in keys + buttons {
      expect(!permits(event, reading, fullLockConfig), "a hard block refuses all presses")
    }
  }
  var saver = unlocked
  saver.saverRunning = true
  for locked in [passwordScreen, saver, facts(front: screenSaverEngine), facts(front: login),
                 facts(locked: true, front: nil)] {
    expect(gateReading(hostGate: 2) { locked } == "locked", "gate 2 always blocks at a lock")
    expect(gateReading(hostGate: 3) { locked } == "lock_screen", "gate 3 names the user's lock screen")
    expect(unlockGateOpen(locked) == (locked == passwordScreen), "only the locked login window accepts a record")
  }
  expect(gateReading(hostGate: 1) { unlocked } == "locked", "a missing config never enables input")
  expect(gateReading(hostGate: 3) { unlocked } == nil, "a live desktop remains available")
  let noPicture = LockConfig(["gate": 3, "lockScreen": true])
  let denied = [
    LockConfig(), LockConfig(["gate": 2, "lockScreen": true, "lockClicks": true]),
    LockConfig(["gate": 3, "lockClicks": true]), LockConfig(["gate": 3, "lockScreen": 1]),
  ]
  for event in keys + buttons {
    for old in denied {
      expect(!permits(event, "lock_screen", old), "missing, old or incomplete permission refuses lock input")
    }
    expect(permits(event, "lock_screen", noPicture) == keys.contains(event), "no picture refuses buttons only")
    expect(permits(event, "lock_screen", fullLockConfig), "an allowed picture permits all ordinary input")
    let stale = gateDecision(event, stale: true, lockScreen: true, lockClicks: true) { _ in "lock_screen" }
    expect(!stale.allowed, "busy or stale input never presses")
  }
  for event in [GateEvent.keyUp(held: true), .buttonUp(held: true), .gestureEnd] {
    expect(gateDecision(event, stale: true) { _ in "locked" }.allowed, "releases pass even when busy")
  }
  for name in actionNames {
    expect(actionAllowed(name, stale: false) { _ in "lock_screen" } == (name == "release_keys"),
           "only release runs at the lock screen")
  }
  expect(!appsMayBeTold("lock_screen") && !appsMayBeTold("locked") && appsMayBeTold(nil), "open app list")
  expect(refusesTypedCommands("lock_screen") && refusesTypedCommands("locked"), "no numbered text")
  var cutoff = LockCutoff()
  cutoff.received(fullLockConfig, line: 1)
  expect(cutoff.permits(fullLockConfig, line: 1) == (true, true), "first grant")
  cutoff.received(noPicture, line: 3)
  let live = cutoff.permits(fullLockConfig, line: 1)
  expect(live == (true, false), "the reader revokes clicks ahead of waiting input")
  let refused = refusesButtons("lock_screen", lockScreen: live.screen, lockClicks: live.clicks)
  expect(buttonsToReleaseOnLock(wasLocked: false, nowLocked: refused, held: ["left"]) == ["left"],
         "withdrawing a picture releases a held drag even when the raw gate is unchanged")
  cutoff.received(LockConfig(["gate": 3]), line: 4)
  cutoff.received(fullLockConfig, line: 5)
  expect(cutoff.permits(fullLockConfig, line: 1) == (false, false), "a revoke cannot be undone by a queued grant")
  expect(cutoff.permits(fullLockConfig, line: 5) == (true, true), "the later grant starts at its own line")
}

func testRecord(_ bytes: [UInt8]) -> [UInt8] {
  let digits = Array("0123456789abcdef".utf8)
  let payload = [UInt8(bytes.count)] + bytes + [UInt8](repeating: 0, count: unlockRecordBytes - 1 - bytes.count)
  return unlockLinePrefix + payload.flatMap { [digits[Int($0 >> 4)], digits[Int($0 & 15)]] } + unlockLineSuffix
}

func testUnlockReader() {
  let good = testRecord([0x61, 0x62, 0x63])
  expect(good.count == 533 && unlockLineBytes == 534, "fixed bridge line length including newline")
  let secret = UnlockSecret()
  func decode(_ bytes: [UInt8]) -> Int? {
    bytes.withUnsafeBytes { decodeUnlockLine($0, into: secret.bytes) }
  }
  expect(decode(testRecord(Array(repeating: 0x61, count: 200))) == 200, "maximum record")
  var padding = good
  padding[padding.count - 3] = 0x31
  var nonHex = good
  nonHex[unlockLinePrefix.count + 4] = 0x41
  let malformed = [
    padding, nonHex, testRecord([]), testRecord(Array(repeating: 0x61, count: 201)),
    testRecord([0xC0, 0x80]), testRecord([0xC2]), testRecord([0x0D]), testRecord([0x09]),
    Array(good.dropLast()), good + [0x20], Array(#"{"t": "unlock","h":"bogus"}"#.utf8),
  ]
  for invalid in malformed {
    expect(decode(good) == 3, "set the record before testing a rejected line")
    expect(decode(invalid) == nil && secret.view.allSatisfy { $0 == 0 }, "rejection wipes the whole record")
  }
  let ordinary = Array(#"{"t":"input","events":[{"t":"text","text":"unlock"}]}"#.utf8)
  let reader = ControlLineReader(limit: good.count)
  var seen: [String] = []
  func feed(_ bytes: [UInt8]) {
    var chunk = bytes
    chunk.withUnsafeMutableBytes { buffer in
      reader.consume(buffer) { message in
        switch message {
        case .command(let data):
          expect(data == Data(ordinary), "only ordinary lines become Data")
          seen.append("command")
        case .unlock(let value):
          expect(value.view.prefix(4).elementsEqual([3, 0x61, 0x62, 0x63]), "fragmented line decoded")
          value.wipe()
          seen.append("record")
        case .malformed: seen.append("malformed")
        }
      }
    }
    expect(chunk.allSatisfy { $0 == 0 }, "every input chunk is wiped")
  }
  feed(Array(good.prefix(5)))
  feed(Array(good.dropFirst(5)) + [10] + ordinary + [10])
  for invalid in malformed { feed(invalid + [10]) }
  feed(good + [10])
  expect(seen == ["record", "command"] + Array(repeating: "malformed", count: malformed.count) + ["record"],
         "invalid, excessive and partial lines cannot spill into the next record")
  let failure = unlockReply(ok: false, reason: "malformed")
  expect(Set(failure.keys) == ["ok", "reason", "t"] && failure["reason"] as? String == "malformed",
         "reply carries no data from an invalid line")
  expect(lockStateReply(passwordScreen)["lockScreen"] as? Bool == true, "the state line names the lock screen")
  expect(lockStateReply(facts(console: false))["screenLocked"] is NSNull, "no claim about another session")
}

/// The production state machine with fake screen readings, a synthetic layout and no posting.
final class SimulatedRun {
  let secret = UnlockSecret()
  let run: UnlockRun
  var now = 0.0
  var posted: [UnlockStroke] = []
  var wiped: Bool { secret.view.allSatisfy { $0 == 0 } }

  init(_ bytes: [UInt8] = [0x61, 0x62]) {
    run = UnlockRun(secret, at: 0)
    let count = testRecord(bytes).withUnsafeBytes { decodeUnlockLine($0, into: secret.bytes) }
    expect(count == bytes.count, "well-formed synthetic record")
  }

  @discardableResult
  func advance(_ reading: ScreenFacts = passwordScreen, allowed: Bool = true, caps: Bool = false) -> UnlockProgress {
    let result = run.advance(now: now, allowed: allowed, capsLock: caps, facts: reading, readLayout: {
      buildUnlockMap { code, state in
        guard code == 0 || code == 1 else { return nil }
        switch state {
        case 0: return 0x61
        case 2: return 0x41
        case 8: return 0xE5
        default: return nil
        }
      }
    }, post: { stroke in self.posted.append(stroke); return true })
    if case .wait(let delay) = result { now += delay }
    return result
  }

  func focus() {
    expect(advance() == .wait(0.3) && posted == [.backspace], "focus before clearing, no Escape")
    for _ in 0..<32 { advance() }
    expect(posted == Array(repeating: .backspace, count: 33), "clear leftovers with Backspace")
  }
}

func testUnlockRun() {
  let a = UnlockStroke.key(UnlockKey(code: 0, flags: 0))
  for change in hardLocks + [unlocked, facts(front: login), facts(locked: true), facts(locked: true, front: nil)] {
    let sample = SimulatedRun()
    sample.focus()
    sample.advance()
    expect(sample.posted.last == a, "first character uses the layout's first match")
    let before = sample.posted
    expect(sample.advance(change) == .failure("changed"), "a mid-record change aborts")
    expect(sample.wiped, "abort wipes the record immediately")
    expect(sample.advance() == .failure("changed") && sample.posted == before,
           "neither another character nor Return is posted when focus comes back")
  }
  let beforeReturn = SimulatedRun([0x61])
  beforeReturn.focus()
  beforeReturn.advance()
  expect(beforeReturn.advance(facts(front: login)) == .failure("changed") && beforeReturn.wiped &&
           !beforeReturn.posted.contains(.enter), "re-read the lock key even for Return")
  let revoke = SimulatedRun()
  revoke.focus()
  revoke.advance()
  expect(revoke.advance(allowed: false) == .failure("changed") && revoke.wiped && revoke.posted.last == a,
         "revoke while the next character is waiting")
  let stopped = SimulatedRun()
  stopped.advance()
  stopped.run.abort("stopping")
  expect(stopped.advance() == .failure("stopping") && stopped.wiped && stopped.posted == [.backspace],
         "stop during the focus delay")
  let off = SimulatedRun()
  expect(off.advance(allowed: false) == .failure("not_lock_screen") && off.wiped && off.posted.isEmpty,
         "a missing permission sends nothing")
  let caps = SimulatedRun()
  expect(caps.advance(caps: true) == .failure("caps_lock") && caps.wiped && caps.posted.isEmpty, "Caps Lock")
  let wait = SimulatedRun()
  let saver = facts(locked: true, front: screenSaverEngine)
  expect(wait.advance(saver) == .wait(0.05), "wake waits for loginwindow")
  wait.now = 2.01
  expect(wait.advance(saver) == .failure("not_lock_screen") && wait.posted.isEmpty && wait.wiped, "wake deadline")
  let dismissed = SimulatedRun()
  dismissed.advance(saver)
  expect(dismissed.advance(unlocked) == .failure("changed") && dismissed.posted.isEmpty && dismissed.wiped,
         "a wake that dismissed the saver never types into the desktop")
  let timeout = SimulatedRun()
  timeout.focus()
  timeout.now = 10
  expect(timeout.advance() == .failure("timeout") && timeout.wiped, "hard deadline wipes the record")
  let success = SimulatedRun(Array("aAå🌕".utf8))
  success.focus()
  for _ in 0..<5 { success.advance() }
  expect(success.posted.suffix(5).elementsEqual([
    a, .key(UnlockKey(code: 0, flags: shiftFlag | 2)), .key(UnlockKey(code: 0, flags: optionFlag | 0x20)),
    .unicode(0x1F315), .enter,
  ]), "Shift, Option and an unmapped supplementary scalar")
  expect(success.wiped, "wipe at Return before waiting for the result")
  expect(success.advance() == .wait(0.1), "poll the lock key after Return")
  expect(success.advance(unlocked) == .success, "false lock key after Return")
  for delay in [4.999, 5.0, 5.003] {
    let finalPoll = SimulatedRun([0x61])
    finalPoll.focus()
    finalPoll.advance()
    let sentAt = finalPoll.now
    finalPoll.advance()
    expect(finalPoll.posted.last == .enter && finalPoll.wiped, "Return starts the five-second wait")
    finalPoll.now = sentAt + delay
    let result = finalPoll.advance(unlocked)
    expect(result == (delay <= 5 ? .success : .failure("not_lock_screen")),
           "a late unlocked reading cannot prove success in time or count as still locked")
  }
  let failed = SimulatedRun(Array(repeating: 0x61, count: 200))
  failed.now = 1.95
  failed.focus()
  for _ in 0...200 { failed.advance() }
  expect(failed.posted.last == .enter && failed.wiped && failed.now < 5, "maximum length reserves the result window")
  failed.now += 4.91
  expect(failed.advance() == .failure("still_locked"), "a lock after five seconds is a failure")
  let switched = SimulatedRun([0x61])
  switched.focus()
  switched.advance()
  switched.advance()
  expect(switched.advance(facts(console: false)) == .failure("changed"), "a user switch is not success")
}

func testExitRelock() {
  let off = LockConfig(["gate": 3])
  var state = ExitRelock()
  expect(!state.needed(config: off, now: 0, facts: unlocked), "untouched session stays as it was")
  state.observe(passwordScreen, allowed: true)
  expect(!state.needed(config: fullLockConfig, now: 0, facts: passwordScreen), "never press a lock chord while locked")
  expect(state.needed(config: fullLockConfig, now: 0, facts: unlocked), "EOF just after a plain-key unlock")
  state.observe(unlocked, allowed: true)
  expect(state.armed && state.needed(config: off, now: 1, facts: unlocked), "an observed unlock arms even after revocation")
  for hard in hardLocks {
    expect(!state.needed(config: fullLockConfig, now: 1, facts: hard), "never re-lock another session")
  }
  state.clear()
  expect(!state.needed(config: off, now: 1, facts: unlocked), "explicit leave unlocked clears the fallback")
  state.submittedReturn(now: 1)
  expect(state.waitingForResult(now: 1.1, facts: passwordScreen), "on exit give the lock key time to change")
  expect(state.needed(config: off, now: 1.1, facts: unlocked), "EOF after Return before the poll")
  expect(!state.needed(config: off, now: 7, facts: unlocked), "a failed Return cannot arm forever")
  state.unlocked()
  expect(state.needed(config: off, now: 90, facts: unlocked), "the helper independently remembers a successful run")
  state.clear()
  let reconnect = LockConfig(["gate": 3, "relockOnExit": true])
  expect(state.needed(config: reconnect, now: 90, facts: unlocked), "a reconnected helper inherits the re-lock")
  state.observe(passwordScreen, allowed: false)
  state.observe(unlocked, allowed: false)
  expect(!state.needed(config: off, now: 90, facts: unlocked), "an unrelated local unlock never arms the helper")
}
