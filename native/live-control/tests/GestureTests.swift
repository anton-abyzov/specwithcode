import AppKit
import Carbon.HIToolbox

/// t83 lanes H1 and H2, offline: the gesture wire against the shared fixtures, the event plan
/// against `gesturePlans`, every way a held button is let go (Stop, takeover, pipe closed or a
/// signal, an error, an app or window change, a lost tap, a drop that changed), window places,
/// the human check and signature rules, the companion's path rule and text and path ink.
/// Every ledger here has a fake poster: nothing posts input, captures the screen or opens a window.
extension AgentTests {
  static func gestures(_ folder: String) {
    gestureWire(folder)
    gestureMirrors(folder)
    gesturePlans(folder)
    gestureReleases()
    gestureTakeover()
    windowPlaces()
    gestureRules()
    gestureInk()
    ownStamps()
  }

  // MARK: Own stamps

  /// t95 run 4: the tap heard every key, but each up arrived with the bare tag. A CGEvent keeps the
  /// first value set on `eventSourceUserData`, and every up was given the bare tag when it was
  /// built, so its stamp at posting was lost and no press, click or gesture was acknowledged by
  /// its last event. Each event below is stamped in posting order, as `send` and the gesture's
  /// `tag` hook do, and fed to the takeover tap's own path.
  static func ownStamps() {
    let source = { () -> CGEventSource? in
      let source = CGEventSource(stateID: .privateState)
      source?.userData = LiveInput.tag(0)
      return source
    }
    func heard(_ events: [CGEvent], from first: UInt32) -> (tap: LiveTakeover, stamps: [UInt32], took: Bool) {
      let tap = LiveTakeover()
      var released = false
      tap.releaseHeld = { released = true }
      var took = true
      var stamps: [UInt32] = []
      for (offset, event) in events.enumerated() {
        took = LiveInput.stamp(event, first + UInt32(offset)) && took
        stamps.append(UInt32(truncatingIfNeeded: event.getIntegerValueField(.eventSourceUserData)))
        tap.handleForTest(event.type, event)
      }
      return (tap, stamps, took && !released && !tap.paused)
    }

    // cmd+down and Return, the two presses of t95 run 4 (key_ack seen=2 last=4, seen=5 last=6).
    let layout: AgentKeys.Layout = [:]
    guard let chord = AgentKeys.chord(["cmd", "down"], layout: layout),
          let press = LiveInput.pressEvents(chord, source: source),
          let returnPress = LiveInput.pressEvents(AgentKeys.Stroke(code: 36, flags: [], modifiers: []), source: source)
    else { return expect(false, "press events build") }
    expect(press.posting.count == 4 && press.posting.first?.type == .flagsChanged && press.posting[2].type == .keyUp,
           "cmd+down posts the modifier, the key's down and up, then lets the modifier go")
    let chordHeard = heard(press.posting, from: 1)
    expect(chordHeard.took && chordHeard.stamps == [1, 2, 3, 4], "every event of a chord carries its own stamp")
    expect(chordHeard.tap.acknowledged == 4 && chordHeard.tap.keyEvents.own == 4
      && chordHeard.tap.keyEvents.unstamped == 0, "the tap acknowledges a chord by its last up")
    let returnHeard = heard(returnPress.posting, from: 5)
    expect(returnHeard.took && returnHeard.tap.acknowledged == 6 && returnHeard.tap.keyEvents.unstamped == 0,
           "the tap acknowledges a key by its up")
    let shifted = AgentKeys.Stroke(code: 0, flags: [.maskShift, .maskAlternate], modifiers: [56, 58])
    guard let both = LiveInput.pressEvents(shifted, source: source) else { return expect(false, "two modifiers build") }
    expect(both.modifiers[0].down.flags.contains(.maskShift) && both.modifiers[1].up.flags.contains(.maskShift)
      && !both.modifiers[1].up.flags.contains(.maskAlternate) && both.modifiers[0].up.flags.isEmpty,
           "each modifier's up keeps the flags still held after it")
    expect(heard(both.posting, from: 1).tap.acknowledged == 6, "a two modifier press is acknowledged by its last up")

    // A typed run and a click end with an up as well.
    guard let typed = LiveInput.typedRunEvents(Array("hi".utf16), source: source),
          let click = LiveInput.clickEvents(CGPoint(x: 10, y: 10), .left, index: 2, source: source)
    else { return expect(false, "typed run and click build") }
    let typedHeard = heard([typed.down, typed.up], from: 7)
    expect(typedHeard.took && typedHeard.tap.acknowledged == 8 && typedHeard.tap.keyEvents.own == 2,
           "the tap acknowledges a typed run by its up")
    let clickHeard = heard([click.down, click.up], from: 9)
    expect(clickHeard.took && clickHeard.tap.acknowledged == 10
      && click.up.getIntegerValueField(.mouseEventClickState) == 2, "the tap acknowledges a click by its up")

    // A gesture's events, its held modifier's down and up included, each carry their own stamp.
    var tags: [Int64] = []
    let ledger = AgentInputLedger(latch: AgentStopLatch(), poster: { tags.append($0.getIntegerValueField(.eventSourceUserData)) },
                                  release: { _ in nil })
    var next: UInt32 = 0
    var recorded: [UInt32] = []
    let plan = AgentGesture.dragPlan(stopDrag)
    let drag = run(true, plan, ledger, mods: ["shift"], configure: { hooks in
      hooks.tag = { event in
        next += 1
        return LiveInput.stamp(event, next)
      }
      hooks.posted = { event, _ in recorded.append(UInt32(truncatingIfNeeded: event.getIntegerValueField(.eventSourceUserData))) }
    })
    let stamps = tags.map { UInt32(truncatingIfNeeded: $0) }
    expect(drag.result.0 == "done" && tags.count == plan.events.count + 2 && tags.allSatisfy(LiveInput.isTagged)
      && stamps == Array(1...UInt32(tags.count)) && recorded.last == UInt32(tags.count),
           "a drag waits for the final modifier release stamp, beyond the mouse up")

    tags = []
    let failed = run(true, plan, ledger, mods: ["shift"], configure: { hooks in
      hooks.tag = { _ in false }
    })
    expect(failed.result.0 != "done" && tags.isEmpty && ledger.holding.isEmpty,
           "a failed stamp cannot post new input")
    let missed = run(true, plan, ledger, mods: ["shift"], configure: { hooks in
      hooks.tag = { event in
        next += 1
        // Shift can be a flagsChanged event. Fail the last stamp, after the mouse up.
        return tags.count < plan.events.count + 1 && LiveInput.stamp(event, next)
      }
    })
    expect(missed.result.0 == "unknown_effect" && tags.last == LiveInput.tag(0) && ledger.holding.isEmpty,
           "a failed modifier release stamp forces a fallback release and stays uncertain")

    // A stop lets go through the stored ups, built untagged so each can take its stamp: the ledger
    // tags each with the bare tag, so the tap never takes the release for the person's input.
    var released: [CGEvent] = []
    let latch = AgentStopLatch()
    let stopLedger = AgentInputLedger(latch: latch, poster: { released.append($0) }, release: { _ in nil })
    let stopped = run(true, plan, stopLedger, mods: ["shift"], live: { !latch.tripped }, at: { index in
      if index == 10 {
        latch.trip("stop_button")
        released = []
        _ = stopLedger.releaseAll()
      }
    }, configure: { hooks in
      hooks.tag = { event in
        next += 1
        return LiveInput.stamp(event, next)
      }
    })
    let tap = LiveTakeover()
    var tookOver = false
    tap.releaseHeld = { tookOver = true }
    tap.setWorking(true)
    for event in released { tap.handleForTest(event.type, event) }
    expect(stopped.result.1 == "released_mid_drag" && released.count == 5
      && released.allSatisfy { LiveInput.isTagged($0.getIntegerValueField(.eventSourceUserData)) }
      && !tookOver && tap.inputs.all == 0, "a stop's releases carry this helper's tag and are never the person's")
    // A stored up that already carries its stamp keeps it when released.
    let stamped = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false)!
    LiveInput.stamp(stamped, 42)
    LiveInput.tagIfUntagged(stamped)
    expect(stamped.getIntegerValueField(.eventSourceUserData) == LiveInput.tag(42), "a release keeps its stamp")
    // The person's key is still the person's: untagged, it counts as their input.
    let person = LiveTakeover()
    person.releaseHeld = {}
    person.setWorking(true)
    person.handleForTest(.keyDown, CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true)!)
    expect(person.keyEvents.person == 1 && person.keyEvents.helper == 0 && person.inputs.all == 1,
           "an untagged key is the person's input")
  }

  // MARK: Wire

  static func gestureWire(_ folder: String) {
    guard let data = FileManager.default.contents(atPath: folder + "/fixtures.json"),
          let fixtures = try? JSONSerialization.jsonObject(with: data) as? AgentJSONObject,
          let requests = fixtures["helperRequestsGestures"] as? [AgentJSONObject],
          let messages = fixtures["helperMessagesGestures"] as? [AgentJSONObject] else {
      expect(false, "fixtures.json has the gesture rows")
      return
    }
    expect(requests.count >= 41 && messages.count >= 10, "gesture fixture counts")
    for fixture in requests {
      guard let name = fixture["name"] as? String, let line = fixture["line"] as? String,
            let valid = fixture["valid"] as? Bool else {
        expect(false, "gesture request fixture shape")
        continue
      }
      let parsed = AgentWire.parseRequest(line)
      expect((parsed != nil) == valid, "gesture request \"\(name)\" should be \(valid ? "accepted" : "rejected")")
      guard let parsed, let original = object(line) else { continue }
      expect(NSDictionary(dictionary: parsed.json).isEqual(to: original), "gesture request \"\(name)\" round-trips")
    }
    for fixture in messages {
      guard let name = fixture["name"] as? String, let line = fixture["line"] as? String else {
        expect(false, "gesture message fixture shape")
        continue
      }
      let wanted = (fixture["type"] as? String).flatMap(AgentWire.MessageType.init(rawValue:))
      expect(AgentWire.messageType(line) == wanted, "gesture message \"\(name)\" type \(wanted?.rawValue ?? "null")")
      guard let value = object(line) else { continue }
      expect((AgentWire.encode(value) != nil) == (wanted != nil), "gesture message \"\(name)\" encodes only when valid")
    }
    // The helper's own refusals are machine reasons the reply reader takes.
    for reason in AgentWire.gestureReasons {
      expect(AgentMessages.reply(["id": 9, "op": "act", "outcome": "refused", "reason": reason, "t": 1]),
             "reason \(reason) is a valid refusal")
    }
    expect(AgentMessages.reply(["id": 9, "op": "act", "outcome": "done", "reason": "layout_clamped", "t": 1]),
           "a clamped place is done with its note")
    // A draw's colour on an old shape and a text mark both survive the request round trip.
    let circle = "{\"id\":5,\"op\":\"ink\",\"obs\":\"o1\",\"shape\":\"circle\",\"geometry\":{\"x\":100,\"y\":100,\"r\":20},\"colour\":\"yellow\"}"
    if case .ink(_, _, _, let colour)? = AgentWire.parseRequest(circle)?.body {
      expect(colour == "yellow", "an old shape keeps its colour")
    } else { expect(false, "a coloured circle reads") }
    expect(AgentWire.parseRequest("{\"id\":5,\"op\":\"ink\",\"obs\":\"o1\",\"shape\":\"point\",\"geometry\":{\"x\":1,\"y\":1},\"colour\":\"red\",\"target\":3}") != nil,
           "a coloured point on an element")
  }

  /// The quoted keys of `export const WINDOW_SLOTS = { ... }` in order.
  static func slotNames(_ text: String) -> [String] {
    guard let start = text.range(of: "export const WINDOW_SLOTS = {"),
          let end = text.range(of: "} as const", range: start.upperBound..<text.endIndex) else { return [] }
    let body = String(text[start.upperBound..<end.lowerBound])
    let pattern = try! NSRegularExpression(pattern: "^\\s+\"?([a-z-]+)\"?:", options: [.anchorsMatchLines])
    return pattern.matches(in: body, range: NSRange(body.startIndex..., in: body)).compactMap {
      Range($0.range(at: 1), in: body).map { String(body[$0]) }
    }
  }

  /// The source of `const NAME =\n  /.../i;` in a TypeScript file.
  static func tsRegex(_ text: String, _ name: String) -> String? {
    guard let start = text.range(of: "const \(name) =\n  /"),
          let end = text.range(of: "/i;", range: start.upperBound..<text.endIndex) else { return nil }
    return String(text[start.upperBound..<end.lowerBound])
  }

  static func gestureMirrors(_ folder: String) {
    let protocolText = source(folder, "protocol.ts")
    let limits = source(folder, "limits.ts")
    let rules = source(folder, "safetyRules.ts")
    let lists: [(String, [String])] = [
      ("LIVE_AGENT_GESTURE_CAPABILITIES", AgentWire.gestureCapabilities), ("LIVE_AGENT_GESTURE_OPS", AgentWire.gestureOps),
      ("LIVE_AGENT_GESTURE_INK_SHAPES", AgentWire.gestureInkShapes),
      ("LIVE_AGENT_GESTURE_REASONS", AgentWire.gestureReasons), ("INK_COLOURS", AgentWire.inkColours),
      ("DRAG_MODIFIERS", AgentWire.dragModifiers),
    ]
    for (name, mirror) in lists { expect(tsList(protocolText, name) == mirror, "\(name) mirror") }
    expect(Set(InkPalette.hex.keys) == Set(AgentWire.inkColours), "every ink colour has a value")
    expect(slotNames(source(folder, "windowSlots.ts")) == AgentWindowSlots.names, "WINDOW_SLOTS names mirror")
    expect(Set(AgentWindowSlots.fractions.keys) == Set(AgentWindowSlots.names), "every slot has fractions")
    let numbers: [(String, Int)] = [
      ("LIVE_AGENT_MAX_STROKES", AgentWire.maxStrokes), ("LIVE_AGENT_MAX_STROKE_POINTS", AgentWire.maxStrokePoints),
      ("LIVE_AGENT_MAX_GESTURE_MS", AgentWire.maxGestureMs), ("LIVE_AGENT_GESTURE_HZ", AgentWire.gestureHz),
      ("LIVE_AGENT_DRAW_SPEED", AgentWire.drawSpeed), ("LIVE_AGENT_MIN_DRAW_SPEED", AgentWire.minDrawSpeed),
      ("LIVE_AGENT_MAX_DRAW_SPEED", AgentWire.maxDrawSpeed), ("LIVE_AGENT_TRAVEL_SPEED", AgentWire.travelSpeed),
      ("LIVE_AGENT_DRAG_SPEED", AgentWire.dragSpeed), ("LIVE_AGENT_MAX_DRAG_VIA", AgentWire.maxDragVia),
      ("LIVE_AGENT_MAX_DRAG_HOLD_MS", AgentWire.maxDragHoldMs), ("LIVE_AGENT_MIN_DRAG_MS", AgentWire.minDragMs),
      ("LIVE_AGENT_MAX_DRAG_MS", AgentWire.maxDragMs), ("LIVE_AGENT_STROKE_DOWN_MS", AgentWire.strokeDownMs),
      ("LIVE_AGENT_STROKE_UP_MS", AgentWire.strokeUpMs), ("LIVE_AGENT_DRAG_END_MS", AgentWire.dragEndMs),
      ("LIVE_AGENT_DRAG_NUDGE_PX", AgentWire.dragNudgePx), ("LIVE_AGENT_GESTURE_EASE_MS", AgentWire.gestureEaseMs),
      ("LIVE_AGENT_MIN_STROKE_PX", AgentWire.minStrokePx), ("LIVE_AGENT_MAX_HANDWRITE_TEXT", AgentWire.maxHandwriteText),
      ("LIVE_AGENT_MAX_INK_TEXT", AgentWire.maxInkText), ("LIVE_AGENT_MAX_INK_TEXT_LINES", AgentWire.maxInkTextLines),
      ("LIVE_AGENT_MIN_INK_TEXT_SIZE", AgentWire.minInkTextSize), ("LIVE_AGENT_MAX_INK_TEXT_SIZE", AgentWire.maxInkTextSize),
      ("LIVE_AGENT_MAX_INK_WIDTH", AgentWire.maxInkWidth), ("LIVE_AGENT_MAX_INK_STAY", AgentWire.maxInkStay),
      ("LIVE_AGENT_INK_STAY_MS", AgentWire.inkStayMs), ("LIVE_AGENT_MAX_PLACE", AgentWire.maxPlace),
      ("LIVE_AGENT_MIN_PLACE_PERCENT", AgentWire.minPlacePercent),
    ]
    for (name, mirror) in numbers { expect(tsNumber(limits, name) == mirror, "\(name) mirror") }
    expect(tsRegex(rules, "HUMAN_CHECK") == AgentRules.humanCheckPattern, "HUMAN_CHECK mirrors safetyRules.ts")
    expect(tsRegex(rules, "SIGNATURE") == AgentRules.signaturePattern, "SIGNATURE mirrors safetyRules.ts")
    if let start = rules.range(of: "const FILE_MANAGER_BUNDLE_IDS"),
       let end = rules.range(of: "]);", range: start.upperBound..<rules.endIndex) {
      let body = String(rules[start.upperBound..<end.lowerBound])
      let quoted = try! NSRegularExpression(pattern: "\"([^\"]+)\"")
      let ids = quoted.matches(in: body, range: NSRange(body.startIndex..., in: body)).compactMap {
        Range($0.range(at: 1), in: body).map { String(body[$0]).lowercased() }
      }
      expect(Set(ids) == AgentRules.fileManagers, "FILE_MANAGER_BUNDLE_IDS mirrors safetyRules.ts")
    } else { expect(false, "safetyRules.ts has FILE_MANAGER_BUNDLE_IDS") }
  }

  // MARK: Plans

  static func gesturePlans(_ folder: String) {
    guard let data = FileManager.default.contents(atPath: folder + "/fixtures.json"),
          let fixtures = try? JSONSerialization.jsonObject(with: data) as? AgentJSONObject,
          let rows = (fixtures["gesturePlans"] as? AgentJSONObject)?["rows"] as? [AgentJSONObject] else {
      expect(false, "fixtures.json has gesturePlans rows")
      return
    }
    expect(rows.count >= 6, "gesture plan rows")
    for row in rows {
      let name = row["name"] as? String ?? "?"
      guard let command = AgentCommand.read(row["command"]), let ms = row["ms"] as? Int,
            let events = row["events"] as? Int, let downs = row["downs"] as? Int else {
        expect(false, "gesture plan \"\(name)\" reads")
        continue
      }
      let plan: AgentGesture.Plan
      switch command {
      case .drag(let drag): plan = AgentGesture.dragPlan(drag)
      case .draw(let draw): plan = AgentGesture.drawPlan(draw.strokes, speed: draw.speed)
      default:
        expect(false, "gesture plan \"\(name)\" is a drag or draw")
        continue
      }
      expect(plan.ms == ms, "gesture plan \"\(name)\" takes \(ms) ms as strokes.ts plans it, not \(plan.ms)")
      expect(plan.events.count == events, "gesture plan \"\(name)\" has \(events) events, not \(plan.events.count)")
      expect(plan.downs == downs, "gesture plan \"\(name)\" has \(downs) downs")
    }
    let drag = AgentDrag(x1: 100, y1: 100, x2: 600, y2: 400, via: [], button: .left, holdMs: 120, ms: nil, mods: [],
                         expect: nil)
    let plan = AgentGesture.dragPlan(drag)
    expect(plan.events.first?.kind == .move && plan.events[1].kind == .down && plan.events.last?.kind == .up,
           "a drag moves, presses and lets go last")
    let nudge = plan.events[2]
    expect(nudge.kind == .drag && abs(hypot(nudge.x - 100, nudge.y - 100) - 6) < 0.1, "the first move is a 6 px nudge")
    let tail = plan.events.suffix(16)
    expect(tail.dropLast().allSatisfy { $0.kind == .drag && $0.x == 600 && $0.y == 400 }
      && tail.last.map { $0.x == 600 && $0.y == 400 } == true, "120 ms still over the target, then the up there")
    // Cruise steps are even: 1200 px/s is 9.6 px an event.
    let moves = plan.events.filter { $0.kind == .drag }
    let middle = Array(moves[10..<40])
    let steps = zip(middle, middle.dropFirst()).map { hypot($1.x - $0.x, $1.y - $0.y) }
    expect(steps.allSatisfy { abs($0 - 9.6) < 0.25 }, "even cruise steps")
    expect(AgentGesture.stopRelease(drag: true, plan, posted: 1) == nil, "nothing to release before the down")
    expect(AgentGesture.stopRelease(drag: true, plan, posted: 10) == AgentGesture.Release(escape: true, x: 100, y: 100),
           "a stopped drag lets go at its start after Esc")
    let line = AgentGesture.drawPlan([[AgentPoint(x: 100, y: 100), AgentPoint(x: 300, y: 100)]], speed: 700)
    let stopped = AgentGesture.stopRelease(drag: false, line, posted: 12)
    expect(stopped?.escape == false && stopped?.x == line.events[11].x, "a stopped stroke ends at its last point")
    expect(AgentGesture.stopRelease(drag: false, line, posted: line.events.count) == nil, "after the up nothing is held")
    expect(AgentGesture.strokesRefusal([[AgentPoint(x: 1, y: 1), AgentPoint(x: 5, y: 1)]]) == "use_click",
           "a stroke under 8 px is a click")
    let long = AgentDrag(x1: 5, y1: 5, x2: 1270, y2: 795, via: Array(repeating: AgentPoint(x: 1270, y: 795), count: 16),
                         button: .left, holdMs: 3000, ms: 10_000, mods: [], expect: nil)
    expect(AgentGesture.dragPlan(long).ms > 10_000, "a long drag is planned whole before anything posts")
  }

  // MARK: Releases

  /// A fake ledger that records each posted event as `type@x,y`.
  final class Recorder {
    var events: [(type: CGEventType, at: CGPoint, key: Int64)] = []
    var text: [String] {
      events.map { item in
        switch item.type {
        case .keyDown, .keyUp, .flagsChanged: return "\(item.type == .keyDown ? "keyDown" : "keyUp"):\(item.key)"
        default: return "\(name(item.type))@\(Int(item.at.x)),\(Int(item.at.y))"
        }
      }
    }

    func name(_ type: CGEventType) -> String {
      switch type {
      case .mouseMoved: return "move"
      case .leftMouseDown, .rightMouseDown, .otherMouseDown: return "down"
      case .leftMouseDragged, .rightMouseDragged, .otherMouseDragged: return "drag"
      case .leftMouseUp, .rightMouseUp, .otherMouseUp: return "up"
      default: return "other"
      }
    }

    func ledger(_ latch: AgentStopLatch = AgentStopLatch()) -> AgentInputLedger {
      AgentInputLedger(latch: latch, poster: { [self] event in
        events.append((event.type, event.location, event.getIntegerValueField(.keyboardEventKeycode)))
      }, release: { _ in nil })
    }

    var ups: [CGPoint] { events.filter { [.leftMouseUp, .rightMouseUp, .otherMouseUp].contains($0.type) }.map(\.at) }
  }

  static let stopDrag = AgentDrag(x1: 100, y1: 100, x2: 600, y2: 400, via: [], button: .left, holdMs: 0, ms: nil,
                                  mods: [], expect: nil)

  /// A run whose clock jumps straight to each event, with `at(index)` called before event `index`.
  /// `live` is read inside the ledger's lock, so it never posts or releases itself.
  static func run(_ drag: Bool, _ plan: AgentGesture.Plan, _ ledger: AgentInputLedger, mods: [String] = [],
                  live: @escaping () -> Bool = { true }, at: @escaping (Int) -> Void = { _ in },
                  configure: (inout AgentGestureRun.Hooks) -> Void = { _ in }) -> (result: (String, String?), count: Int) {
    var clock: TimeInterval = 0
    var posted = 0
    var called = -1
    var hooks = AgentGestureRun.Hooks()
    hooks.now = { clock }
    hooks.posted = { _, _ in posted += 1 }
    // `at` runs where the run waits before each event, outside the ledger's lock, as a stop,
    // a takeover or an exit on another thread would. A long wait is several slices; `at` runs
    // once per event, at its first slice.
    hooks.sleep = { seconds in
      if seconds > 0 { clock += seconds }
      guard called < posted else { return }
      called = posted
      at(posted)
    }
    hooks.live = live
    configure(&hooks)
    var gesture = AgentGestureRun(drag: drag, plan: plan, button: .left, mods: mods, ledger: ledger, hooks: hooks)
    let result = gesture.run()
    return (result, gesture.count)
  }

  static func gestureReleases() {
    let plan = AgentGesture.dragPlan(stopDrag)
    let start = CGPoint(x: 100, y: 100)
    let target = CGPoint(x: 600, y: 400)

    // A drag that runs to its end drops at its target once, and holds nothing after.
    let done = Recorder()
    let doneLedger = done.ledger()
    let finished = run(true, plan, doneLedger)
    expect(finished.result.0 == "done" && doneLedger.holding.isEmpty, "a whole drag is done and holds nothing")
    expect(done.events.count == plan.events.count && done.ups == [target], "one up, at the target")
    expect(done.text.first == "move@100,100" && done.text[1] == "down@100,100", "the drag starts at its start")
    expect(done.events.filter { $0.type == .leftMouseDragged }.count == plan.events.filter { $0.kind == .drag }.count,
           "moves with the button down are dragged events")

    // Stop during a drag: Esc, a move back and the up at the start. The drop never finishes.
    let stopped = Recorder()
    let latch = AgentStopLatch()
    let stopLedger = stopped.ledger(latch)
    var stopAt = 0
    let stop = run(true, plan, stopLedger, live: { !latch.tripped }, at: { index in
      if index == 10 {
        stopAt = stopped.events.count
        latch.trip("stop_button")
        // The controller's stop releases at once, under the ledger lock.
        _ = stopLedger.releaseAll()
      }
    })
    expect(stop.result == ("unknown_effect", "released_mid_drag"), "a stopped drag is uncertain, released mid drag")
    expect(stopped.text[stopAt...] == ["keyDown:53", "keyUp:53", "drag@100,100", "up@100,100"],
           "Stop sends Esc, goes back and lets go at the start")
    expect(stopped.ups == [start] && !stopped.ups.contains(target), "a stopped drag never drops at its target")
    expect(stopLedger.holding.isEmpty, "nothing stays held after the stop")

    // A cancel (a new request) ends the act the same way, by its generation.
    let cancelled = Recorder()
    let cancelLedger = cancelled.ledger()
    var generation = 1
    let cancel = run(true, plan, cancelLedger, live: { generation == 1 }, at: { if $0 == 30 { generation = 2 } })
    expect(cancel.result.1 == "released_mid_drag" && cancelled.ups == [start] && cancelLedger.holding.isEmpty,
           "a cancel mid drag lets go at the start")

    // One shared app: it leaves the front mid drag, so the drag ends there on the app check alone.
    // The app now in front gets no Esc, no move back and no up at the start: only the held
    // button and modifier are let go, where the pointer is.
    let away = Recorder()
    let awayLedger = away.ledger()
    var front = true
    var awayWhy: String?
    var awayAt = 0
    var awayPointer: CGPoint?
    let left = run(true, plan, awayLedger, mods: ["shift"], live: {
      awayWhy = LiveInput.gestureStop(current: true, paused: false, latched: false, secure: false, inSharedApp: front)
      return awayWhy == nil
    }, at: { index in
      if index == 30 {
        front = false
        awayAt = away.events.count
        awayPointer = away.events.last?.at
      }
    }, configure: { hooks in hooks.outside = { !front } })
    expect(left.result.1 == "released_mid_drag" && awayLedger.holding.isEmpty && awayWhy == "other_app",
           "the shared app leaving the front ends the drag as other_app")
    expect(away.text[awayAt...] == ["up@\(Int(awayPointer!.x)),\(Int(awayPointer!.y))", "keyUp:56"],
           "outside the shared app only the held button and shift are let go, where the pointer is")
    expect(!away.text.contains("keyDown:53") && !away.text.contains("keyUp:53") && !away.ups.contains(start),
           "no Esc and no up at the start lands in the app now in front")

    // The same when the takeover lets go first, from its own thread: the stored Esc stays unsent.
    let taken = Recorder()
    let takenLedger = taken.ledger()
    var takenFront = true
    var takenAt = 0
    _ = run(true, plan, takenLedger, live: { takenFront }, at: { index in
      if index == 20 {
        takenFront = false
        takenAt = taken.events.count
        _ = takenLedger.releaseAll()
      }
    }, configure: { hooks in hooks.outside = { !takenFront } })
    expect(taken.text[takenAt...].count == 1 && taken.ups.count == 1 && !taken.ups.contains(start)
      && !taken.text.contains("keyDown:53") && takenLedger.holding.isEmpty,
           "a takeover release outside the shared app sends only the button's up")

    // A stop inside the shared app keeps the usual end: Esc, back to the start, let go there.
    let inside = Recorder()
    let insideLatch = AgentStopLatch()
    let insideLedger = inside.ledger(insideLatch)
    _ = run(true, plan, insideLedger, live: { !insideLatch.tripped }, at: { index in
      if index == 10 { insideLatch.trip("stop_button") }
    }, configure: { hooks in hooks.outside = { false } })
    expect(inside.text.contains("keyDown:53") && inside.ups == [start] && insideLedger.holding.isEmpty,
           "a stop while the shared app is in front still backs out to the start")

    // A refused drop whose start another app now covers, with the shared app still in front: Esc
    // goes to that app first, then only the release where the pointer is, no move back.
    let covered = Recorder()
    let coveredLedger = covered.ledger()
    let refusedUp = run(true, plan, coveredLedger, configure: { hooks in
      hooks.beforeUp = { _, _, _ in AgentGestureRun.dropChanged }
      hooks.outside = { false }
      hooks.owns = { x, y in !(x == 100 && y == 100) }
    })
    let coveredEsc = covered.text.firstIndex(of: "keyDown:53") ?? Int.max
    let coveredUp = covered.text.lastIndex(where: { $0.hasPrefix("up@") }) ?? -1
    expect(refusedUp.result == ("unknown_effect", "drop_target_changed") && covered.ups.count == 1
      && !covered.ups.contains(start) && covered.text.contains("keyUp:53") && coveredEsc < coveredUp
      && coveredLedger.holding.isEmpty,
           "a refused drop over a covered start sends Esc, then lets go where the pointer is")

    // Any other stop in front of the shared app whose start another app now covers ends the same way.
    let coveredStop = Recorder()
    let coveredStopLedger = coveredStop.ledger()
    var coveredChecks = 0
    let coveredAbort = run(true, plan, coveredStopLedger, configure: { hooks in
      hooks.steady = {
        coveredChecks += 1
        return coveredChecks < 3
      }
      hooks.outside = { false }
      hooks.owns = { x, y in !(x == 100 && y == 100) }
    })
    let stopEsc = coveredStop.text.firstIndex(of: "keyDown:53") ?? Int.max
    let stopUp = coveredStop.text.lastIndex(where: { $0.hasPrefix("up@") }) ?? -1
    expect(coveredAbort.result == ("unknown_effect", "released_mid_drag") && coveredStop.ups.count == 1
      && !coveredStop.ups.contains(start) && coveredStop.text.contains("keyUp:53") && stopEsc < stopUp
      && coveredStopLedger.holding.isEmpty,
           "a stop over a covered start sends Esc, then lets go where the pointer is")
    expect(LiveInput.stopReason(tripped: false, paused: false, current: true, inSharedApp: false) == "other_app"
      && LiveInput.stopReason(tripped: false, paused: false, current: false, inSharedApp: false) == "cancelled"
      && LiveInput.stopReason(tripped: false, paused: false, current: true, inSharedApp: true) == "cancelled"
      && LiveInput.stopReason(tripped: false, paused: true, current: true, inSharedApp: false) == "user_input"
      && LiveInput.stopReason(tripped: true, paused: true, current: true, inSharedApp: false) == nil,
           "an act stopped because the shared app left the front says other_app")
    expect(LiveInput.gestureStop(current: false, paused: true, latched: true, secure: true, inSharedApp: false) == "cancelled"
      && LiveInput.gestureStop(current: true, paused: false, latched: false, secure: false, inSharedApp: true) == nil,
           "a new request is named first, and nothing stops a gesture in the shared app")

    // Pipe closed or a signal: the exit trips the latch, then lets go of what the drag holds.
    let exiting = Recorder()
    let exitLatch = AgentStopLatch()
    let exitLedger = exiting.ledger(exitLatch)
    var exitStop: AgentJSONObject = [:]
    let exit = run(true, plan, exitLedger, live: { !exitLatch.tripped }, at: { index in
      if index == 20 { exitStop = LiveAgentEntry.exitRelease("pipe_closed", ledger: exitLedger, latch: exitLatch, pause: 0).stop }
    })
    expect(exit.result.1 == "released_mid_drag" && exiting.ups == [start], "pipe closed lets go at the start")
    expect(exitStop["released"] as? Bool == true && exitStop["held"] == nil
      && AgentWire.encode(exitStop) != nil, "the exit's stop says everything was released")
    let signal = Recorder()
    let signalLatch = AgentStopLatch()
    let signalLedger = signal.ledger(signalLatch)
    _ = run(true, plan, signalLedger, live: { !signalLatch.tripped }, at: { index in
      if index == 5 { _ = LiveAgentEntry.exitRelease("quit", ledger: signalLedger, latch: signalLatch, pause: 0) }
    })
    expect(signal.text.contains("keyDown:53") && signal.ups == [start] && signalLedger.holding.isEmpty,
           "a signal lets go at the start after Esc")

    // An error mid drag: an event that cannot be made lets go at once.
    let failing = Recorder()
    let failLedger = failing.ledger()
    var made = 0
    let failed = run(true, plan, failLedger, configure: { hooks in
      hooks.make = { type, point, button in
        made += 1
        // The down and its stop ups are made first; the 20th event fails.
        return made == 20 ? nil : CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point,
                                          mouseButton: button)
      }
    })
    expect(failed.result == ("unknown_effect", "released_mid_drag") && failing.ups == [start]
      && failLedger.holding.isEmpty, "an error mid drag lets go at the start")

    // The app or window changed: the steady check ends the drag at its start.
    let moved = Recorder()
    let movedLedger = moved.ledger()
    var checks = 0
    let changed = run(true, plan, movedLedger, configure: { hooks in
      hooks.steady = {
        checks += 1
        return checks < 3
      }
    })
    expect(changed.result.1 == "released_mid_drag" && moved.ups == [start] && movedLedger.holding.isEmpty,
           "an app or window change lets go at the start")

    // t95 run 2, B1: Chrome lists small and transparent layer 0 windows above its browser window.
    // They are not a window change; a visible window of the app that came forward is.
    func row(_ id: UInt32, pid: pid_t = 7, layer: Int = 0, alpha: Double = 1, _ rect: CGRect) -> [String: Any] {
      [kCGWindowNumber as String: NSNumber(value: id), kCGWindowOwnerPID as String: NSNumber(value: pid),
       kCGWindowLayer as String: NSNumber(value: layer), kCGWindowAlpha as String: NSNumber(value: alpha),
       kCGWindowBounds as String: rect.dictionaryRepresentation as NSDictionary]
    }
    let browser = CGRect(x: 180, y: 90, width: 1150, height: 760)
    let bubble = row(90, CGRect(x: 180, y: 826, width: 320, height: 24))
    let clear = row(91, alpha: 0, browser)
    let other = row(92, pid: 8, CGRect(x: 0, y: 0, width: 800, height: 600))
    let panel = row(93, layer: 3, browser)
    expect(LiveInput.frontWindowChange([other, panel, bubble, clear, row(3157, browser)], pid: 7, window: 3157) == nil,
           "small and transparent windows of the app above the observed one keep a gesture going")
    expect(LiveInput.frontWindowChange([row(94, CGRect(x: 300, y: 200, width: 500, height: 400)), row(3157, browser)],
                                       pid: 7, window: 3157) == "window_covered id=94 alpha=1.0 w=500 h=400",
           "a visible window of the app in front of the observed one is a change")
    expect(LiveInput.frontWindowChange([bubble, other], pid: 7, window: 3157) == "window_gone",
           "the observed window off screen is a change")
    // The run's looks listed window 3179 in front of 3157 every time; its size was not logged.
    let listedRect = CGRect(x: 180, y: 90, width: 400, height: 300)
    let listed = row(3179, listedRect)
    let seen: [UInt32: CGRect] = [3179: listedRect]
    expect(LiveInput.frontWindowChange([listed, row(3157, browser)], pid: 7, window: 3157, ahead: seen) == nil,
           "a window already in front in the look's image, where it was, is no change")
    expect(LiveInput.frontWindowChange([row(95, CGRect(x: 300, y: 200, width: 500, height: 400)), listed,
                                        row(3157, browser)], pid: 7, window: 3157, ahead: seen)
             == "window_covered id=95 alpha=1.0 w=500 h=400",
           "a visible window that was not in the look still stops the gesture")
    expect(LiveInput.frontWindowChange([listed], pid: 7, window: 3157, ahead: seen) == "window_gone",
           "the observed window off screen is a change even behind a window of the look")
    // Review neon-45, M4: a window of the look that moved or grew over the path, or any visible
    // row whose bounds cannot be read, stops the gesture.
    let grown = row(3179, CGRect(x: 180, y: 90, width: 900, height: 600))
    expect(LiveInput.frontWindowChange([grown, row(3157, browser)], pid: 7, window: 3157, ahead: seen)
             == "window_covered id=3179 alpha=1.0 w=900 h=600", "a window of the look that grew")
    let displaced = row(3179, CGRect(x: 600, y: 400, width: 400, height: 300))
    expect(LiveInput.frontWindowChange([displaced, row(3157, browser)], pid: 7, window: 3157, ahead: seen)
             == "window_covered id=3179 alpha=1.0 w=400 h=300", "a window of the look that moved")
    let shrunk = row(3179, CGRect(x: 200, y: 100, width: 100, height: 100))
    expect(LiveInput.frontWindowChange([shrunk, row(3157, browser)], pid: 7, window: 3157, ahead: seen) == nil,
           "a window of the look that only shrank where it was")
    var unbounded = row(96, browser)
    unbounded[kCGWindowBounds as String] = nil
    var unboundedAhead = listed
    unboundedAhead[kCGWindowBounds as String] = nil
    expect(LiveInput.frontWindowChange([unbounded, row(3157, browser)], pid: 7, window: 3157)
             == "window_covered id=96 alpha=1.0 bounds=unknown"
      && LiveInput.frontWindowChange([unboundedAhead, row(3157, browser)], pid: 7, window: 3157, ahead: seen)
             == "window_covered id=3179 alpha=1.0 bounds=unknown",
           "a visible window whose bounds cannot be read covers")
    expect(CaptureOwners.view(pid: 7, rows: [listed, row(3157, browser)], display: CGRect(x: 0, y: 0, width: 1440, height: 900))
             .bounds == [3179: listedRect, 3157: browser], "the look keeps each window's bounds")

    // The drop changed under the pointer before the up: back to the start, still, let go there.
    let dropped = Recorder()
    let dropLedger = dropped.ledger()
    let drop = run(true, plan, dropLedger, configure: { hooks in hooks.beforeUp = { _, _, _ in AgentGestureRun.dropChanged } })
    expect(drop.result == ("unknown_effect", "drop_target_changed") && dropped.ups == [start]
      && dropLedger.holding.isEmpty, "a changed drop backs out to the start")

    // Refused before the down: nothing is pressed.
    let refused = Recorder()
    let refusedLedger = refused.ledger()
    let refusal = run(true, plan, refusedLedger, configure: { hooks in hooks.beforeDown = { _, _, _ in "human_check" } })
    expect(refusal.result == ("refused", "human_check") && refused.ups.isEmpty
      && !refused.events.contains { $0.type == .leftMouseDown }, "a refusal before the down presses nothing")

    // Stop during a draw: the up goes where the stroke was, never back to its start.
    let strokes = [[AgentPoint(x: 100, y: 100), AgentPoint(x: 500, y: 100)],
                   [AgentPoint(x: 100, y: 300), AgentPoint(x: 500, y: 300)]]
    let drawing = AgentGesture.drawPlan(strokes, speed: 700)
    let pen = Recorder()
    let penLatch = AgentStopLatch()
    let penLedger = pen.ledger(penLatch)
    var lastDrag: CGPoint?
    let drawStop = run(false, drawing, penLedger, live: { !penLatch.tripped }, at: { index in
      if index == 25 {
        lastDrag = pen.events.last?.at
        penLatch.trip("stop_button")
        _ = penLedger.releaseAll()
      }
    })
    expect(drawStop.result.1 == "released_mid_drag" && penLedger.holding.isEmpty, "a stopped stroke is released")
    expect(pen.ups.count == 1 && pen.ups.first == lastDrag && lastDrag.map { $0.x > 100 && $0.x < 500 } == true,
           "a stopped stroke lets go at its last posted point")
    expect(!pen.text.contains("keyDown:53"), "a draw sends no Esc")
    // The follow rule itself: after the 10th posted event the stored up sits at the 10th point.
    let follow = Recorder()
    let followLedger = follow.ledger()
    _ = run(false, drawing, followLedger, at: { index in
      if index == 10 {
        let tenth = follow.events.last?.at
        expect(followLedger.storedUps(.button(.left)).first?.location == tenth, "the stored up follows the pen")
      }
    })
    // A 2 s hold waits in short slices and reads `live` after each: a stop 0.5 s into the hold
    // lets go within one slice, with nothing held, and no single sleep is longer than a slice.
    let holding = AgentDrag(x1: 100, y1: 100, x2: 600, y2: 400, via: [], button: .left, holdMs: 2000, ms: nil,
                            mods: [], expect: nil)
    let held = Recorder()
    let heldLedger = held.ledger()
    var holdClock: TimeInterval = 0
    var longest: TimeInterval = 0
    var downAt: TimeInterval?
    var stoppedAt: TimeInterval?
    let holdRun = run(true, AgentGesture.dragPlan(holding), heldLedger, live: {
      if let downAt, holdClock >= downAt + 0.5 { return false }
      return true
    }, configure: { hooks in
      hooks.now = { holdClock }
      hooks.sleep = { seconds in
        longest = max(longest, seconds)
        if seconds > 0 { holdClock += seconds }
      }
      hooks.posted = { _, kind in if kind == .down { downAt = holdClock } }
    })
    stoppedAt = holdClock
    expect(holdRun.result == ("unknown_effect", "released_mid_drag") && heldLedger.holding.isEmpty
      && held.ups == [CGPoint(x: 100, y: 100)], "a stop during a long hold lets go at the start")
    expect(longest <= AgentGestureRun.sleepSlice + 1e-9, "no sleep is longer than one slice")
    expect(downAt.flatMap { down in stoppedAt.map { $0 - down < 0.5 + AgentGestureRun.sleepSlice + 1e-6 } } == true,
           "the hold reacts to the stop within one slice")

    // A draw's stroke end is read at its up as a drag's drop is: a failed check backs out to that
    // stroke's start and lets go there, never at the end it refused. The first stroke landed.
    let ended = Recorder()
    let endLedger = ended.ledger()
    var upChecks: [(Int, Double, Double)] = []
    let endRun = run(false, drawing, endLedger, configure: { hooks in
      hooks.beforeUp = { stroke, x, y in
        upChecks.append((stroke, x, y))
        return stroke == 1 ? AgentGestureRun.dropChanged : nil
      }
    })
    expect(endRun.result == ("unknown_effect", "drop_target_changed") && endLedger.holding.isEmpty,
           "a draw whose stroke end changed is uncertain and holds nothing")
    expect(ended.ups == [CGPoint(x: 500, y: 100), CGPoint(x: 100, y: 300)],
           "the first stroke ends at its end, the refused one lets go at its own start")
    expect(upChecks.map(\.0) == [0, 1] && upChecks.first.map { $0.1 == 500 && $0.2 == 100 } == true,
           "each stroke's end is read at its up")

    // A whole drawing presses and lets go once per stroke.
    let whole = Recorder()
    let wholeLedger = whole.ledger()
    let drawn = run(false, drawing, wholeLedger)
    expect(drawn.result.0 == "done" && whole.ups.count == 2 && wholeLedger.holding.isEmpty, "two strokes, two ups")
    // A later stroke refused at its start leaves the first stroke drawn: uncertain, nothing held.
    let partial = Recorder()
    let partialLedger = partial.ledger()
    let second = run(false, drawing, partialLedger, configure: { hooks in
      hooks.beforeDown = { stroke, _, _ in stroke == 1 ? "draw_on_control" : nil }
    })
    expect(second.result == ("unknown_effect", "draw_on_control") && partial.ups.count == 1
      && partialLedger.holding.isEmpty, "a refused later stroke stops with nothing held")

    // Modifiers are held for the drag only and go up after the button.
    let shifted = Recorder()
    let shiftLatch = AgentStopLatch()
    let shiftLedger = shifted.ledger(shiftLatch)
    _ = run(true, plan, shiftLedger, mods: ["shift"], live: { !shiftLatch.tripped }, at: { index in
      if index == 15 {
        shiftLatch.trip("stop_button")
        _ = shiftLedger.releaseAll()
      }
    })
    let tail = Array(shifted.text.suffix(5))
    expect(tail == ["keyDown:53", "keyUp:53", "drag@100,100", "up@100,100", "keyUp:56"],
           "Stop lets go of the button first, then Shift: \(tail)")
    expect(shiftLedger.holding.isEmpty, "Shift is not left down")
    let clean = Recorder()
    let cleanLedger = clean.ledger()
    _ = run(true, plan, cleanLedger, mods: ["shift", "alt"])
    expect(clean.text.suffix(2) == ["keyUp:58", "keyUp:56"] && cleanLedger.holding.isEmpty, "modifiers up after the drop, newest first")

    // The final up posts only while its down is recorded: after a release it never lands.
    let guarded = Recorder()
    let guardLedger = guarded.ledger()
    let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: start, mouseButton: .left)!
    let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: start, mouseButton: .left)!
    let late = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: target, mouseButton: .left)!
    expect(guardLedger.post(down, down: .button(.left), ups: [up]), "a gesture down is recorded")
    _ = guardLedger.releaseAll()
    var stamped = false
    expect(!guardLedger.post(late, up: .button(.left), stamp: { _ in stamped = true; return true })
      && !stamped && guarded.ups == [start], "an up after takeover is neither stamped nor reposted")
  }

  // MARK: Takeover

  static func gestureTakeover() {
    // Pure: a gesture counts as working while the desktop says thinking.
    var machine = TakeoverMachine()
    machine.setWorking(false, pointer: .zero)
    expect(machine.feed(.key(0), at: 10).isEmpty, "no takeover while nothing runs")
    machine.setGesture(true)
    expect(machine.feed(.key(0), at: 11) == [.takeover], "a key during a gesture is a takeover, whatever the state")
    expect(LiveTakeover.releases(.takeover) && LiveTakeover.releases(.escape) && LiveTakeover.releases(.stop)
      && LiveTakeover.releases(.tapLost) && !LiveTakeover.releases(.idle), "the outputs that let go")

    // Through the tap's own path: the person's key during a drag lets go before the callback returns.
    let plan = AgentGesture.dragPlan(stopDrag)
    let recorder = Recorder()
    let ledger = recorder.ledger()
    let takeover = LiveTakeover()
    var released = false
    takeover.releaseHeld = {
      released = true
      _ = ledger.releaseAll()
    }
    takeover.setWorking(false)
    takeover.setGesture(true)
    var seen = 0
    var before = 0
    let result = run(true, plan, ledger, live: { !takeover.paused }, at: { index in
      guard index == 12 else { return }
      before = recorder.events.count
      let key = CGEvent(keyboardEventSource: nil, virtualKey: 13, keyDown: true)!
      takeover.handleForTest(.keyDown, key)
      seen = recorder.events.count
      expect(released && takeover.paused, "the key paused work and let go inside the tap callback")
    })
    expect(seen - before == 4 && Array(recorder.text[before..<seen]) == ["keyDown:53", "keyUp:53", "drag@100,100", "up@100,100"],
           "the takeover's ups are posted before the callback returns")
    expect(result.result.1 == "released_mid_drag" && recorder.events.count == seen && recorder.ups == [CGPoint(x: 100, y: 100)],
           "nothing posts after the takeover, and the drop never lands")

    // A tap timeout means missed events: it lets go too.
    let gap = Recorder()
    let gapLedger = gap.ledger()
    let timed = LiveTakeover()
    timed.releaseHeld = { _ = gapLedger.releaseAll() }
    timed.setGesture(true)
    let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: .zero, mouseButton: .left)!
    let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: .zero, mouseButton: .left)!
    _ = gapLedger.post(down, down: .button(.left), ups: [up])
    timed.handleForTest(.tapDisabledByTimeout, CGEvent(source: nil)!)
    expect(gapLedger.holding.isEmpty && gap.ups.count == 1 && timed.paused, "a tap timeout lets go and pauses")

    // Our own tagged events never count as the person's.
    let own = LiveTakeover()
    var ownReleased = false
    own.releaseHeld = { ownReleased = true }
    own.setGesture(true)
    let tagged = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: CGPoint(x: 500, y: 500),
                         mouseButton: .left)!
    tagged.setIntegerValueField(.eventSourceUserData, value: LiveInput.tag(3))
    own.handleForTest(.leftMouseDragged, tagged)
    expect(!ownReleased && !own.paused, "a gesture's own dragged events are not a takeover")
    // Review neon-45, C1: pointer events never prove the tap hears keys; any keyboard event does.
    expect(!own.seesKeys && own.keyEvents.all == 0, "a tap that only saw the pointer does not hear keys")
    let ownKey = CGEvent(keyboardEventSource: nil, virtualKey: 36, keyDown: true)!
    ownKey.setIntegerValueField(.eventSourceUserData, value: LiveInput.tag(5))
    own.handleForTest(.keyDown, ownKey)
    let flags = CGEvent(keyboardEventSource: nil, virtualKey: 56, keyDown: false)!
    flags.setIntegerValueField(.eventSourceUserData, value: LiveInput.tag(0))
    own.handleForTest(.flagsChanged, flags)
    expect(own.seesKeys && own.keyEvents.own == 1 && own.keyEvents.unstamped == 1 && own.acknowledged == 5
      && !ownReleased, "the helper's own keys show the tap hears the keyboard, and are not a takeover")
  }

  // MARK: Window places

  static func windowPlaces() {
    let area = CGRect(x: 0, y: 25, width: 1441, height: 875)
    let left = AgentWindowSlots.rect(AgentWindowSlots.fractions[ "left"]!, in: area)
    let right = AgentWindowSlots.rect(AgentWindowSlots.fractions["right"]!, in: area)
    expect(left.maxX == right.minX && left.width == 720 && right.width == 721 && right.maxX == area.maxX,
           "halves meet exactly and the odd point goes right")
    let thirds = ["left-third", "middle-third", "right-third"].map { AgentWindowSlots.rect(AgentWindowSlots.fractions[$0]!, in: area) }
    expect(thirds[0].maxX == thirds[1].minX && thirds[1].maxX == thirds[2].minX && thirds[2].maxX == area.maxX,
           "thirds tile the area")
    expect(thirds.allSatisfy { $0.minY == 25 && $0.height == 875 }, "thirds keep the visible height")
    let percent = AgentWindowSlots.rect(AgentWindowSlots.fractions(.percent(x: 25, y: 0, w: 50, h: 100))!, in: area)
    expect(percent == CGRect(x: 360, y: 25, width: 720, height: 875), "percentages of the visible area")
    let other = CGRect(x: 1441, y: -200, width: 1920, height: 1080)
    let below = CGRect(x: 1441, y: 880, width: 1920, height: 1080)
    let farLeft = CGRect(x: -1280, y: 0, width: 1280, height: 800)
    let displays = [area, other, below, farLeft]
    expect(AgentWindowSlots.ordered(displays) == [3, 0, 1, 2], "displays count left to right, then top to bottom")
    expect(AgentWindowSlots.display(.main, current: 1, displays: displays) == 0, "main is the menu bar display")
    expect(AgentWindowSlots.display(.other, current: 0, displays: displays) == 1, "other is the next display")
    expect(AgentWindowSlots.display(.other, current: 2, displays: displays) == 3, "other wraps around")
    expect(AgentWindowSlots.display(.index(1), current: 0, displays: displays) == 3, "display 1 is the leftmost")
    expect(AgentWindowSlots.display(.index(5), current: 0, displays: displays) == nil, "no fifth display")
    expect(AgentWindowSlots.display(.other, current: 0, displays: [area]) == nil, "no other display on one screen")
    expect(AgentWindowSlots.writes(movesDisplay: false) == [.size, .position, .size]
      && AgentWindowSlots.writes(movesDisplay: true) == [.position, .size, .position],
           "a move to another display writes the position first")
    let keep = AgentWindowSlots.keep(CGRect(x: 360, y: 25, width: 720, height: 437), from: area)
    let moved = AgentWindowSlots.rect(keep, in: other)
    expect(abs(moved.minX - (1441 + 480)) <= 1 && abs(moved.width - 960) <= 1, "same keeps its place on the other display")
    let goal = CGRect(x: 0, y: 25, width: 480, height: 875)
    expect(AgentWindowSlots.clampedFits(CGRect(x: 0, y: 25, width: 470, height: 875), goal: goal),
           "a window clamped a little still fits its slot")
    expect(!AgentWindowSlots.clampedFits(CGRect(x: 0, y: 25, width: 600, height: 875), goal: goal),
           "a window wider than its slot does not")
    let chrome = { (slot: AgentWindowSlot, title: String?) in
      AgentPlaceTarget(bundleId: "com.google.Chrome", title: title, slot: slot, display: .same)
    }
    let notes = { (slot: AgentWindowSlot) in AgentPlaceTarget(bundleId: "com.apple.Notes", title: nil, slot: slot, display: .same) }
    expect(AgentWindowSlots.checkPlacement([chrome(.named("left"), nil), notes(.named("top-left"))]) == "layout_overlap",
           "overlapping slots are refused whole")
    expect(AgentWindowSlots.checkPlacement([chrome(.named("left"), nil), chrome(.named("right"), nil)]) == "layout_windows",
           "one window twice is refused")
    expect(AgentWindowSlots.checkPlacement([chrome(.named("top-left"), "Chess"), chrome(.named("bottom-left"), "Runner"),
                                            notes(.named("right"))]) == nil, "two windows of one app by title")
    expect(AgentWindowSlots.checkPlacement([AgentPlaceTarget(bundleId: "com.apple.Notes", title: nil, slot: .same,
                                                             display: .same)]) == "layout_windows",
           "same needs another display")
    expect(AgentWindowSlots.checkPlacement([notes(.percent(x: 0, y: 0, w: 25, h: 100)), chrome(.percent(x: 25, y: 0, w: 25, h: 100), nil)])
      == nil, "25 and 25 side by side")
  }

  // MARK: Rules

  static func gestureRules() {
    for (name, check) in [("I'm not a robot", true), ("I\u{2019}m not a robot", true), ("reCAPTCHA", true),
                          ("Slide to verify", true), ("Press and hold to verify", true), ("Verify", false),
                          ("Robot arm", false), ("Captain", false)] {
      expect(AgentRules.humanCheck([name]) == check, "human check \(name)")
    }
    for (name, check) in [("Sign here", true), ("Draw your signature", true), ("Initials", true), ("DocuSign", true),
                          ("Design", false), ("Signal", false), ("Sketch", false)] {
      expect(AgentRules.signature([name]) == check, "signature \(name)")
    }
    expect(AgentRules.drawOnControl(["AXStaticText", "AXLink", "AXWebArea", "AXWindow"]), "a link's text is a control")
    expect(AgentRules.drawOnControl(["AXTextArea", "AXScrollArea", "AXWindow"]), "a text area is a field")
    expect(!AgentRules.drawOnControl(["AXGroup", "AXWebArea", "AXScrollArea", "AXWindow"]), "a canvas takes strokes")
    expect(AgentRules.drawOnControl(["AXGroup", "AXWebArea", "AXWindow"], pressable: [true, false, false]),
           "a clickable div with AXPress is a control")
    expect(!AgentRules.drawOnControl(["AXGroup", "AXWebArea", "AXWindow"], pressable: [false, false, false]),
           "a non-pressable group takes strokes")
    let zigzag = [AgentPoint(x: 100, y: 100), AgentPoint(x: 104, y: 100),
                  AgentPoint(x: 100, y: 100), AgentPoint(x: 104, y: 100)]
    expect(AgentGesture.strokesRefusal([zigzag]) == "use_click", "a 4 px zigzag is refused as a click")
    // A drag that ends where it started presses a button, never a slider or a canvas.
    for (role, presses) in [("AXButton", true), ("AXMenuButton", true), ("AXLink", true), ("AXCheckBox", true),
                            ("AXRadioButton", true), ("AXPopUpButton", true), ("AXTab", true), ("AXMenuItem", true),
                            ("AXDisclosureTriangle", true), ("AXSlider", false), ("AXSwitch", false),
                            ("AXIncrementor", false), ("AXGroup", false), ("AXTabGroup", false), ("AXCell", false)] {
      expect(AgentRules.pressesOnUp(role: role) == presses, "a mouse up presses \(role): \(presses)")
    }
    // Draws never run in a terminal, an editor with an integrated terminal or a file manager.
    expect(AgentRules.drawAppRefusal(bundle: "com.apple.Terminal") == "terminal", "no draw in a terminal")
    expect(AgentRules.drawAppRefusal(bundle: "com.microsoft.VSCode") == "terminal", "no draw in an editor with a terminal")
    expect(AgentRules.drawAppRefusal(bundle: "com.apple.finder") == "draw_moves_files", "no draw in Finder")
    expect(AgentRules.drawAppRefusal(bundle: "com.apple.Preview") == nil, "a draw in Preview")
    expect(AgentMessages.reply(["id": 9, "op": "act", "outcome": "refused", "reason": "draw_moves_files", "t": 1]),
           "a draw refused in a file manager is a valid reply")
    // The whole path under a drop or a gesture point, named or not.
    let plain = AgentHitFacts(roleControl: false, pressable: false, secure: false, isTarget: false)
    let canvas = [AgentPathLabel(role: "AXGroup", name: ""), AgentPathLabel(role: "AXWindow", name: "Contract")]
    expect(AgentRules.gesturePathRefusal([plain, plain], labels: canvas, terminalHost: false) == nil, "a plain canvas")
    expect(AgentRules.gesturePathRefusal([plain, plain],
                                         labels: [AgentPathLabel(role: "AXGroup", name: ""), AgentPathLabel(role: "AXGroup", name: "Sign here")],
                                         terminalHost: false) == "signature_field",
           "an unnamed child inside a Sign here group is a signature")
    expect(AgentRules.gesturePathRefusal([plain, plain],
                                         labels: [AgentPathLabel(role: "AXImage", name: ""), AgentPathLabel(role: "AXGroup", name: "Slide to verify")],
                                         terminalHost: false) == "human_check", "a slider inside a human check")
    expect(AgentRules.gesturePathRefusal(nil, labels: canvas, terminalHost: false) == "unknown_target"
      && AgentRules.gesturePathRefusal([plain], labels: nil, terminalHost: false) == "unknown_target",
           "a path that cannot be read is refused")
    let terminalArea = [AgentPathLabel(role: "AXTextArea", name: "Terminal 1, zsh"), AgentPathLabel(role: "AXWindow", name: "")]
    expect(AgentRules.gesturePathRefusal([plain, plain], labels: terminalArea, terminalHost: true) == "terminal",
           "a drop into an editor's integrated terminal")
    expect(AgentRules.gesturePathRefusal([plain, plain], labels: terminalArea, terminalHost: false) == nil,
           "a terminal name outside a terminal host is only a name")
    expect(AgentRules.terminalPath(host: true, nil) && !AgentRules.terminalPath(host: false, nil),
           "an unreadable path in an editor with a terminal counts as the terminal")
    // Pointer acts into a terminal app: every click button, element presses and focus, scrolls.
    let click = { (button: AgentButton) in AgentCommand.click(x: 1, y: 1, button: button, count: 1) }
    for command in [click(.left), click(.middle), click(.right), .scroll(x: 1, y: 1, dx: 0, dy: 100),
                    .pressElement(2), .focusElement(2)] {
      expect(AgentRules.terminalRefusal(command, bundle: "com.googlecode.iterm2", element: nil) == "terminal",
             "\(command.verb) is refused in a terminal")
      expect(AgentRules.terminalRefusal(command, bundle: "com.apple.TextEdit", element: nil) == nil,
             "\(command.verb) runs in TextEdit")
    }
    expect(AgentRules.terminalRefusal(click(.middle), bundle: "com.microsoft.VSCode", element: nil) == "terminal"
      && AgentRules.terminalRefusal(click(.right), bundle: "com.todesktop.230313mzl4w4u92", element: nil) == "terminal"
      && AgentRules.terminalRefusal(click(.left), bundle: "com.microsoft.VSCode", element: nil) == nil,
           "a middle or right click in an editor with a terminal, a left click checked on its path")
    let integrated = AgentPathLabel(role: "AXTextArea", name: "Terminal 1, zsh")
    expect(AgentRules.terminalRefusal(.pressElement(2), bundle: "com.microsoft.VSCode", element: integrated) == "terminal"
      && AgentRules.terminalRefusal(.focusElement(2), bundle: "com.microsoft.VSCode", element: integrated) == "terminal",
           "an element act aimed at an integrated terminal")
    expect(AgentRules.terminalRefusal(.pressElement(2), bundle: "com.microsoft.VSCode",
                                      element: AgentPathLabel(role: "AXButton", name: "Run")) == nil,
           "an editor's own button")
    // A multi-step scroll reads the app, window and secure input again before each later step.
    let step = { (hitPid: pid_t?, window: UInt32?, front: pid_t?, secure: Bool, host: Bool) in
      AgentRules.scrollStepRefusal(hitPid: hitPid, hitWindow: window, host: host, frontPid: front, observedPid: 40,
                                   observedWindow: 7, secure: secure)
    }
    expect(step(40, 7, 40, false, false) == nil, "the same window keeps scrolling")
    expect(step(40, 7, 40, true, false) == "secure_input", "a password prompt mid-scroll stops it")
    expect(step(41, 9, 40, false, false) == "stale_target", "another app's window under the pointer stops it")
    expect(step(40, 8, 40, false, false) == "stale_target", "another window of the app stops it")
    expect(step(40, 7, 41, false, false) == "stale_target", "another app in front stops it")
    expect(step(nil, nil, 40, false, false) == "stale_target", "nothing readable under the pointer stops it")
    expect(step(40, 7, 40, false, true) == "persi_target", "Persi under the pointer stops it")
    expect(AgentRules.dropMatches(AgentDropExpect(bundleId: "com.apple.finder", role: "AXImage", name: "Archive"),
                                  bundleId: "com.apple.Finder", role: "AXImage", name: "Archive"), "the same drop")
    expect(!AgentRules.dropMatches(AgentDropExpect(bundleId: "com.apple.finder", role: "AXImage", name: "Archive"),
                                   bundleId: "com.apple.finder", role: "AXImage", name: "Trash"), "a changed drop")
    // The companion: a clickable pill beside the path blocks; one far away or click-through does not.
    let box = CGRect(x: 100, y: 100, width: 400, height: 200)
    expect(AgentRules.companionBlocks(box: box, clickable: [CGRect(x: 530, y: 120, width: 300, height: 60)]),
           "a pill within 48 pt of the path blocks it")
    expect(!AgentRules.companionBlocks(box: box, clickable: [CGRect(x: 600, y: 120, width: 300, height: 60)]),
           "a pill clear of the path does not")
    expect(!AgentRules.companionBlocks(box: box, clickable: []), "a hidden pill does not")
    // hitTest answers.
    let finder = AgentHit(bundleId: "com.apple.finder", role: "AXImage", name: "Archive", pid: 40, window: 7, secure: false)
    let reply = AgentRules.hitTestReply(finder, below: nil, blocked: false, observedPid: 40, observedWindow: 7, helper: 1)
    expect(reply["inWindow"] as? Bool == true && reply["name"] as? String == "Archive"
      && AgentMessages.reply(reply.merging(["id": 3, "op": "hitTest"]) { $1 }), "a hit in the window")
    let secret = AgentHit(bundleId: "com.apple.Safari", role: "AXTextField", name: "hunter2", pid: 41, window: 8, secure: true)
    expect(AgentRules.hitTestReply(secret, below: nil, blocked: false, observedPid: 40, observedWindow: 7,
                                   helper: 1)["name"] as? String == "", "a secure hit keeps no name")
    let vault = AgentHit(bundleId: "com.1password.1password", role: "AXRow", name: "Bank", pid: 42, window: 9, secure: false)
    expect(AgentRules.hitTestReply(vault, below: nil, blocked: false, observedPid: 40, observedWindow: 7,
                                   helper: 1)["withheld"] as? String == "denied_app", "a denied app is withheld")
    let ours = AgentHit(bundleId: "dev.persi.helper", role: "AXWindow", name: "", pid: 1, window: 2, secure: false)
    let under = AgentHit(bundleId: "com.apple.Notes", role: "AXWindow", name: "", pid: 40, window: 7, secure: false)
    let through = AgentRules.hitTestReply(ours, below: under, blocked: false, observedPid: 40, observedWindow: 7, helper: 1)
    expect(through["bundleId"] as? String == "com.apple.Notes" && through["inWindow"] as? Bool == true,
           "a hit on this helper's stage panel answers for the window below")
    let none = AgentRules.hitTestReply(nil, below: nil, blocked: false, observedPid: 40, observedWindow: 7, helper: 1)
    expect(AgentMessages.reply(none.merging(["id": 3, "op": "hitTest"]) { $1 }) && none["inWindow"] as? Bool == false,
           "nothing readable is an empty answer")
    let rows: [[String: Any]] = [
      [kCGWindowOwnerPID as String: pid_t(1), kCGWindowLayer as String: 0, kCGWindowNumber as String: UInt32(2),
       kCGWindowBounds as String: CGRect(x: 0, y: 0, width: 2000, height: 2000).dictionaryRepresentation],
      [kCGWindowOwnerPID as String: pid_t(40), kCGWindowLayer as String: 0, kCGWindowNumber as String: UInt32(7),
       kCGWindowBounds as String: CGRect(x: 0, y: 0, width: 800, height: 600).dictionaryRepresentation],
    ]
    expect(AgentHitBelow.pick(rows, at: CGPoint(x: 10, y: 10), helper: 1).map { $0.pid == 40 && $0.window == 7 } == true,
           "the window list skips this helper's panels")
    // The window frame in frame pixels, only when the window is wholly on the display.
    let retina = AgentDisplayMap(displayID: 2, origin: .zero, size: CGSize(width: 1512, height: 982), backing: 2)
    let pixels = AgentRules.windowPixels(CGRect(x: 0, y: 25, width: 756, height: 957), map: retina)
    expect(pixels.map { $0.x == 0 && $0.w == 640 && $0.y + $0.h <= retina.frameHeight } == true, "a window in frame pixels")
    expect(AgentRules.windowPixels(CGRect(x: 1000, y: 25, width: 756, height: 500), map: retina) == nil,
           "a window across two displays has no frame")
    if let pixels {
      expect(AgentMessages.windowFrame(["x": pixels.x, "y": pixels.y, "w": pixels.w, "h": pixels.h]), "the frame reads")
    }
    // Pills say what the step does.
    let drag = AgentDrag(x1: 10, y1: 20, x2: 300, y2: 400, via: [], button: .left, holdMs: 120, ms: nil, mods: [], expect: nil)
    expect(AgentRules.preview(.drag(drag), target: nil, app: "Finder") == "Drag from 10, 20 to 300, 400 in Finder",
           "drag pill")
    expect(AgentRules.nextFocus(.drag(drag), outcome: "done") == .unknown, "a drag may move focus")
  }

  // MARK: Ink

  static func gestureInk() {
    let retina = AgentDisplayMap(displayID: 2, origin: .zero, size: CGSize(width: 1512, height: 982), backing: 2)
    let left = AgentDisplayMap(displayID: 4, origin: CGPoint(x: -1920, y: -300), size: CGSize(width: 1920, height: 1080),
                               backing: 1)
    let stroke = [[AgentPoint(x: 0, y: 0), AgentPoint(x: 128, y: 72)]]
    let onRetina = InkStrokes.local(stroke, retina)[0]
    expect(abs(onRetina[1].x - 128.5 / retina.sx) < 0.01 && abs(onRetina[1].y - (982 - 72.5 / retina.sy)) < 0.01,
           "path ink in points on Retina, y flipped")
    let onLeft = InkStrokes.local(stroke, left)[0]
    expect(abs(onLeft[1].x - 128.5 * 1920 / 1280) < 0.01, "path ink on a secondary display at its own scale")
    expect(abs(InkStrokes.width(4, retina) - 4 / retina.sx) < 0.001, "a width in frame pixels as points")
    expect(abs(InkStrokes.fontSize(capPixels: 24, retina, capRatio: 0.7) - 24 / retina.sy / 0.7) < 0.001,
           "the cap height sets the font size")
    expect(InkStrokes.writeOn(stroke, reduceMotion: true) == 0, "no write-on with Reduce Motion")
    expect(abs(InkStrokes.writeOn(stroke, reduceMotion: false) - hypot(128, 72) / 700) < 0.001, "write-on at 700 px/s")
    for name in ["yellow", "white"] { expect(InkPalette.haloIsDark(name), "\(name) gets a dark halo") }
    for name in ["red", "blue", "black", "purple"] { expect(!InkPalette.haloIsDark(name), "\(name) gets a light halo") }

    var stage = StageMarks()
    for index in 0..<StageMarks.limit { _ = stage.add(display: 1, at: Double(index)) }
    let over = stage.add(display: 1, at: 100)
    expect(stage.marks.count == 32 && over.dropped.map(\.id) == [1], "at most 32 marks; the oldest goes first")
    expect(stage.expire(at: 300 + 31.5).map(\.id) == Array(2...32), "marks last 5 minutes")
    expect(stage.marks.map(\.id) == [over.mark.id] && stage.clear().count == 1 && stage.marks.isEmpty, "clear empties")

    let text = AgentInk.text(x: 1270, y: 10, size: 24, text: "Click Submit", colour: "red", hand: false, stay: true, strokes: nil)
    expect(text.stays && text.ownColour == "red" && text.fits(width: 1280, height: 800), "a text mark that stays")
    expect(!AgentInk.path(strokes: [[AgentPoint(x: 1, y: 1), AgentPoint(x: 1300, y: 1)]], colour: "green", width: 4,
                          stay: false).fits(width: 1280, height: 800), "a path off the frame does not fit")
    expect(AgentInk.path(strokes: stroke, colour: "green", width: 4, stay: false).guideArea
      == CGRect(x: 0, y: 0, width: 129, height: 73), "a path's area is its box")
    expect(InkGeometry.mark(text, map: retina) == nil, "text is not a fading shape")
    expect(AgentInk.inkText("a\nb\nc") != nil && AgentInk.inkText("a\nb\nc\nd") == nil && AgentInk.inkText("a\tb") == nil
      && AgentInk.inkText("   ") == nil, "ink text lines and characters")
  }

  /// Last: a lost tap trips the shared stop latch, so nothing runs after it.
  static func lostTapReleases() {
    let recorder = Recorder()
    let ledger = recorder.ledger()
    let takeover = LiveTakeover()
    takeover.releaseHeld = { _ = ledger.releaseAll() }
    let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: .zero, mouseButton: .left)!
    let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: .zero, mouseButton: .left)!
    _ = ledger.post(down, down: .button(.left), ups: [up])
    takeover.handleForTest(.tapDisabledByUserInput, CGEvent(source: nil)!)
    expect(ledger.holding.isEmpty && recorder.ups.count == 1, "a lost tap lets go of a held button")
  }
}
