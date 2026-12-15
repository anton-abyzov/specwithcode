import AppKit
import Darwin

/// Agent mode, offline: the wire mirror against the shared fixtures, coordinate maps, the luma
/// diff, the release ledger, the stop latch, the takeover and speech machines, the policy mirror
/// and ink geometry. Nothing here posts input, captures the screen or opens the microphone.
/// `--live <helper> <fixture-app>` is the opt-in driver that check.sh runs only for `agent-live`.
@main
struct AgentTests {
  static var checks = 0

  static func expect(_ condition: @autoclosure () -> Bool, _ message: @autoclosure () -> String,
                     file: StaticString = #fileID, line: UInt = #line) {
    checks += 1
    if !condition() {
      FileHandle.standardError.write(Data("FAIL \(file):\(line) \(message())\n".utf8))
      exit(1)
    }
  }

  static func source(_ folder: String, _ name: String) -> String {
    guard let text = try? String(contentsOfFile: folder + "/" + name, encoding: .utf8) else {
      FileHandle.standardError.write(Data("Cannot read \(folder)/\(name)\n".utf8))
      exit(1)
    }
    return text
  }

  /// The quoted strings of one `const NAME = [...]` or `new Set([...])` in a TypeScript file.
  static func tsList(_ text: String, _ name: String) -> [String] {
    guard let declaration = declaration(text, name),
          let equals = text.range(of: "=", range: declaration.upperBound..<text.endIndex),
          let open = text.range(of: "[", range: equals.upperBound..<text.endIndex),
          let close = text.range(of: "]", range: open.upperBound..<text.endIndex) else { return [] }
    let body = String(text[open.upperBound..<close.lowerBound])
    let pattern = try! NSRegularExpression(pattern: "\"([^\"]*)\"")
    return pattern.matches(in: body, range: NSRange(body.startIndex..., in: body)).compactMap {
      Range($0.range(at: 1), in: body).map { String(body[$0]) }
    }
  }

  static func tsString(_ text: String, _ name: String) -> String? {
    guard let declaration = text.range(of: "const \(name) = \""),
          let end = text.range(of: "\"", range: declaration.upperBound..<text.endIndex) else { return nil }
    return String(text[declaration.upperBound..<end.lowerBound])
  }

  static func declaration(_ text: String, _ name: String) -> Range<String.Index>? {
    [" ", ":"].compactMap { text.range(of: "const \(name)\($0)") }.min { $0.lowerBound < $1.lowerBound }
  }

  /// `NAME = 4 * 1024 * 1024;`, `NAME = 1280;` or `NAME = OTHER / 2;`.
  static func tsNumber(_ text: String, _ name: String) -> Int? {
    guard let start = declaration(text, name),
          let equals = text.range(of: "= ", range: start.upperBound..<text.endIndex),
          let end = text.range(of: ";", range: equals.upperBound..<text.endIndex) else { return nil }
    let expression = String(text[equals.upperBound..<end.lowerBound])
    if let slash = expression.range(of: " / ") {
      guard let base = tsNumber(text, String(expression[..<slash.lowerBound])),
            let divisor = Int(expression[slash.upperBound...]) else { return nil }
      return base / divisor
    }
    let factors = expression.split(separator: "*").map {
      Int($0.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "_", with: ""))
    }
    guard !factors.isEmpty, factors.allSatisfy({ $0 != nil }) else { return nil }
    return factors.reduce(1) { $0 * $1! }
  }

  static func object(_ line: String) -> AgentJSONObject? { AgentJSON.parse(line) as? AgentJSONObject }

  static func main() {
    let arguments = CommandLine.arguments
    if arguments.count == 4 && arguments[1] == "--live" {
      LiveDriver.run(helper: arguments[2], fixture: arguments[3])
    }
    let folder = arguments.count > 1 ? arguments[1] : "packages/shared/src/liveAgent"
    MainActor.assumeIsolated {
      wire(folder)
      mirrors(folder)
      maps()
      luma()
      ledgerAndLatch()
      takeover()
      speech()
      ink()
      flight()
      channel()
      rules()
      keys()
      permissions()
    }
    print("Agent mode checks passed (\(checks) checks)")
  }

  // MARK: Wire

  static func wire(_ folder: String) {
    guard let data = FileManager.default.contents(atPath: folder + "/fixtures.json"),
          let fixtures = try? JSONSerialization.jsonObject(with: data) as? AgentJSONObject,
          let requests = fixtures["helperRequests"] as? [AgentJSONObject],
          let messages = fixtures["helperMessages"] as? [AgentJSONObject] else {
      expect(false, "fixtures.json is readable")
      return
    }
    expect(fixtures["protocolVersion"] as? Int == AgentWire.version, "protocol version")
    expect(requests.count >= 40 && messages.count >= 40, "fixture counts")
    for fixture in requests {
      guard let name = fixture["name"] as? String, let line = fixture["line"] as? String,
            let valid = fixture["valid"] as? Bool else {
        expect(false, "request fixture shape")
        continue
      }
      let parsed = AgentWire.parseRequest(line)
      expect((parsed != nil) == valid, "request \"\(name)\" should be \(valid ? "accepted" : "rejected")")
      guard let parsed, let original = object(line) else { continue }
      expect(NSDictionary(dictionary: parsed.json).isEqual(to: original), "request \"\(name)\" round-trips")
      if let encoded = try? JSONSerialization.data(withJSONObject: parsed.json),
         let again = String(data: encoded, encoding: .utf8) {
        expect(AgentWire.parseRequest(again) != nil, "request \"\(name)\" re-reads")
      }
    }
    for fixture in messages {
      guard let name = fixture["name"] as? String, let line = fixture["line"] as? String else {
        expect(false, "message fixture shape")
        continue
      }
      let wanted = (fixture["type"] as? String).flatMap(AgentWire.MessageType.init(rawValue:))
      expect(AgentWire.messageType(line) == wanted, "message \"\(name)\" type \(wanted?.rawValue ?? "null")")
      guard let value = object(line) else { continue }
      let encoded = AgentWire.encode(value)
      expect((encoded != nil) == (wanted != nil), "message \"\(name)\" encodes only when valid")
      if let encoded {
        expect(encoded.last == 10 && encoded.dropLast().firstIndex(of: 10) == nil, "one record per line")
        let text = String(decoding: encoded.dropLast(), as: UTF8.self)
        expect(AgentWire.messageType(text) == wanted, "message \"\(name)\" re-reads")
      }
    }

    // One reply per id, record cap and typed refusals that the fixtures do not spell out.
    expect(AgentWire.recordFits(String(repeating: "a", count: AgentWire.maxRecordBytes - 1)), "cap fits")
    expect(!AgentWire.recordFits(String(repeating: "a", count: AgentWire.maxRecordBytes)), "cap refuses")
    expect(AgentWire.encode(["id": 1, "op": "act", "outcome": "maybe", "t": 1]) == nil, "unknown outcome")
    expect(AgentWire.encode(["event": "stop", "reason": "pipe_closed"]) != nil, "pipe_closed stop")
    expect(AgentWire.encode(["id": 1, "op": "ink", "drawn": true, "url": "a/b"]) == nil, "extra key refused")
    expect(AgentWire.encode(["event": "final", "utterance": 1, "revision": 2, "text": ""]) != nil,
           "an empty final is a cancel")
    expect(AgentWire.parseRequest("{\"id\":1,\"op\":\"hello\",\"version\":1,\"mode\":\"guide\",\"x\":null}") == nil,
           "a null extra key is still a key")
    expect(AgentWire.parseRequest("{\"id\":true,\"op\":\"hello\",\"version\":1,\"mode\":\"guide\"}") == nil,
           "booleans are not ids")
    expect(AgentText.prefix("ab\u{1F600}c", units: 3) == "ab", "UTF-16 prefix keeps whole characters")
    expect(AgentText.line("  a\u{0007}b\u{2028}c  ", max: 10) == "a b c", "control characters fold to spaces")

    var splitter = AgentLineSplitter(cap: 8)
    expect(splitter.push(Data("ab".utf8)).isEmpty, "partial line waits")
    expect(splitter.push(Data("c\nde\n".utf8)) == [Data("abc".utf8), Data("de".utf8)], "lines split")
    expect(splitter.push(Data("0123456789".utf8)).isEmpty && splitter.dropped == 1, "an over-cap line drops")
    expect(splitter.push(Data("tail\nok\n".utf8)) == [Data("ok".utf8)], "the dropped line ends at its newline")
  }

  static func fixtureDenylist(_ folder: String) -> AgentJSONObject {
    guard let data = FileManager.default.contents(atPath: folder + "/fixtures.json"),
          let fixtures = try? JSONSerialization.jsonObject(with: data) as? AgentJSONObject,
          let denylist = fixtures["denylist"] as? AgentJSONObject else {
      expect(false, "fixtures.json has a denylist section")
      return [:]
    }
    return denylist
  }

  static func mirrors(_ folder: String) {
    let names = source(folder, "names.ts")
    let protocolText = source(folder, "protocol.ts")
    let limits = source(folder, "limits.ts")
    expect(tsString(names, "LIVE_AGENT_NAME") == AgentNames.name, "visible name comes from names.ts")
    expect(AgentNames.stop == "Stop \(AgentNames.name)", "stop label")

    // The lists live in fixtures.json; liveAgent.test.ts proves safetyRules.ts equals the same section.
    let lower = { (list: [String]) in Set(list.map { $0.lowercased() }) }
    let denylist = fixtureDenylist(folder)
    let list = { (key: String) -> [String] in
      let value = denylist[key] as? [String] ?? []
      expect(!value.isEmpty, "fixtures.json denylist.\(key) is a list of strings")
      return value
    }
    expect(lower(list("bundleIds")) == AgentPolicy.denylist, "denylist mirror")
    expect(lower(list("terminalBundleIds")) == AgentPolicy.terminals, "terminal mirror")
    expect(list("persiPrefixes") == AgentPolicy.persiPrefixes, "Persi prefixes")
    expect(Set(list("appNames")) == AgentPolicy.deniedNames, "denied app names")
    expect(Set(list("terminalAppNames")) == AgentPolicy.terminalNames, "terminal app names")
    expect(AgentPolicy.denylist.count >= 10 && AgentPolicy.terminals.count >= 8, "mirrors are not empty")
    for (id, denied) in [("com.apple.Passwords", true), ("COM.1PASSWORD.1PASSWORD", true),
                         ("com.specweave.studio", true), ("com.specweave.studio.helper", true),
                         ("com.specweave.studiox", false), ("com.apple.Safari", false)] {
      expect(AgentPolicy.isDenied(id) == denied, "isDenied \(id)")
    }
    expect(AgentPolicy.isTerminal("com.apple.Terminal") && !AgentPolicy.isTerminal("com.apple.Notes"), "terminals")
    expect(lower(list("terminalHostBundleIds")) == AgentPolicy.terminalHosts, "terminal host mirror")
    expect(AgentPolicy.isTerminalHost("com.microsoft.VSCode") && !AgentPolicy.isTerminalHost("com.apple.Safari"),
           "terminal hosts")
    for (role, name, terminal) in [("AXTextArea", "Terminal 1, zsh", true), ("AXTerminal", "", true),
                                   ("AXTextArea", "editor", false), ("AXTextArea", "Terminals list", false)] {
      expect(AgentPolicy.isTerminalElement(role: role, name: name) == terminal, "terminal element \(role) \(name)")
    }
    for (name, denied) in [("1Password.app", true), ("\u{201c}Terminal\u{201d}", true),
                           ("/Applications/iTerm.app/", true), ("System  Settings", true), ("Persi", true),
                           ("persi hands", true), ("Persistence", false), ("com.apple.Terminal", true),
                           ("Safari", false), ("Notes", false)] {
      expect(AgentPolicy.isDeniedName(name) == denied, "isDeniedName \(name)")
    }

    let lists: [(String, [String])] = [
      ("LIVE_AGENT_MODES", AgentWire.modes), ("LIVE_AGENT_PERMISSION_NAMES", AgentWire.permissionNames),
      ("LIVE_AGENT_PERMISSION_STATES", AgentWire.permissionStates),
      ("LIVE_AGENT_PERMISSION_ACTIONS", AgentWire.permissionActions),
      ("LIVE_AGENT_REVEAL_PERMISSIONS", AgentWire.revealPermissions), ("LIVE_AGENT_INK_SHAPES", AgentWire.inkShapes),
      ("LIVE_AGENT_STATES", AgentWire.states), ("LIVE_AGENT_CAPABILITIES", AgentWire.capabilities),
      ("LIVE_AGENT_WITHHELD", AgentWire.withheld), ("ACT_OUTCOMES", AgentWire.actOutcomes),
      ("CONFIRM_ANSWERS", AgentWire.confirmAnswers), ("HANDOFF_ANSWERS", AgentWire.handoffAnswers),
      ("LIVE_AGENT_HELPER_ERRORS", AgentWire.helperErrors), ("LIVE_AGENT_STOP_REASONS", AgentWire.stopReasons),
      ("LIVE_AGENT_HELPER_OPS", AgentWire.ops),
    ]
    for (name, mirror) in lists { expect(tsList(protocolText, name) == mirror, "\(name) mirror") }
    expect(AgentMode.allCases.map(\.rawValue) == AgentWire.modes, "mode order")
    expect(AgentPermission.allCases.map(\.rawValue) == AgentWire.permissionNames, "permission order")
    let numbers: [(String, Int)] = [
      ("LIVE_AGENT_MAX_RECORD_BYTES", AgentWire.maxRecordBytes), ("LIVE_AGENT_MAX_FRAME_EDGE", AgentWire.maxFrameEdge),
      ("LIVE_AGENT_MAX_ELEMENTS", AgentWire.maxElements), ("LIVE_AGENT_MAX_TYPE_TEXT", AgentWire.maxTypeText),
      ("LIVE_AGENT_MAX_SAY_TEXT", AgentWire.maxSayText), ("LIVE_AGENT_MAX_OPEN_NAME", AgentWire.maxOpenName),
      ("LIVE_AGENT_MAX_INK_LABEL", AgentWire.maxInkLabel), ("LIVE_AGENT_MAX_HANDOFF_TEXT", AgentWire.maxHandoffText),
      ("LIVE_AGENT_MAX_WAIT_MS", AgentWire.maxWaitMs), ("LIVE_AGENT_MAX_SCROLL_PX", AgentWire.maxScrollPx),
      ("LIVE_AGENT_MAX_TEXT", AgentWire.maxText), ("LIVE_AGENT_MAX_INK_RADIUS", AgentWire.maxInkRadius),
    ]
    for (name, mirror) in numbers { expect(tsNumber(limits, name) == mirror, "\(name) mirror") }
    expect(tsNumber(protocolText, "LIVE_AGENT_PROTOCOL_VERSION") == AgentWire.version, "version mirror")
    expect(tsNumber(protocolText, "LIVE_AGENT_MAX_ELEMENT_NAME") == AgentWire.maxElementName, "element name")
    expect(tsNumber(protocolText, "LIVE_AGENT_MAX_ROLE") == AgentWire.maxRole, "role")
    expect(tsNumber(protocolText, "LIVE_AGENT_MAX_RECIPIENTS") == AgentWire.maxRecipients, "recipients")

    let host = AgentExclusions.hostAppURL(
      executable: "/Users/example/Applications/Persi.app/Contents/Frameworks/Helper.app/Contents/MacOS/Helper")
    expect(host?.path == "/Users/example/Applications/Persi.app", "the outermost app is the host")
    expect(AgentExclusions.hostAppURL(executable: "/usr/local/bin/tool") == nil, "no host outside an app")
    expect(AgentExclusions.inside("/Users/example/Persi.app/Contents/MacOS/x", "/Users/example/Persi.app"),
           "inside the host")
    expect(!AgentExclusions.inside("/Users/example/Persi.app2/x", "/Users/example/Persi.app"), "not a prefix match")
  }

  // MARK: Geometry

  static func near(_ a: CGPoint, _ b: CGPoint, _ tolerance: CGFloat = 0.01) -> Bool {
    abs(a.x - b.x) <= tolerance && abs(a.y - b.y) <= tolerance
  }

  static func maps() {
    // A 1x primary display, a Retina laptop display and a secondary display above and to the left.
    let flat = AgentDisplayMap(displayID: 1, origin: .zero, size: CGSize(width: 1920, height: 1080), backing: 1)
    expect(flat.frameWidth == 1280 && flat.frameHeight == 720, "1x display fits 1280")
    expect(near(flat.quartz(CGPoint(x: 640, y: 360)), CGPoint(x: 960, y: 540)), "1x centre")
    let retina = AgentDisplayMap(displayID: 2, origin: .zero, size: CGSize(width: 1512, height: 982), backing: 2)
    expect(retina.frameWidth == 1280 && retina.frameHeight == 831, "Retina long edge is 1280")
    expect(near(retina.quartz(CGPoint(x: 1280, y: 831)), CGPoint(x: 1512, y: 982), 1), "Retina far corner")
    let small = AgentDisplayMap(displayID: 3, origin: .zero, size: CGSize(width: 800, height: 600), backing: 1)
    expect(small.frameWidth == 800 && small.frameHeight == 600, "never upscaled")
    let left = AgentDisplayMap(displayID: 4, origin: CGPoint(x: -1920, y: -300),
                               size: CGSize(width: 1920, height: 1080), backing: 1)
    expect(near(left.quartz(.zero), CGPoint(x: -1920, y: -300)), "secondary origin")
    let point = CGPoint(x: 100, y: 50)
    expect(near(left.frame(fromQuartz: left.quartz(point)), point), "round trip on a negative origin")
    let primary: CGFloat = 1080
    expect(near(left.appKit(.zero, primaryHeight: primary), CGPoint(x: -1920, y: 1380)), "AppKit flips y")
    expect(left.appKitDisplay(primaryHeight: primary) == CGRect(x: -1920, y: 300, width: 1920, height: 1080),
           "secondary display in AppKit")
    let rect = left.appKit(CGRect(x: 0, y: 0, width: 128, height: 72), primaryHeight: primary)
    expect(rect == CGRect(x: -1920, y: 1272, width: 192, height: 108), "AppKit rect")
    expect(left.frame(fromAppKit: CGPoint(x: -960, y: 840), primaryHeight: primary).map { near($0, CGPoint(x: 640, y: 360)) }
      == true, "AppKit back to frame pixels")
    expect(left.frame(fromAppKit: CGPoint(x: 10, y: 10), primaryHeight: primary) == nil, "outside the display")
    let observation = AgentObservation(id: "o1", map: retina, t: 1, pid: 1, bundleID: "a", window: nil, elements: [],
                                       focused: nil, created: 0)
    expect(!observation.stale(display: retina, now: 100), "fresh observation")
    expect(observation.stale(display: flat, now: 1), "a changed display is stale")
    expect(observation.stale(display: retina, now: 121), "an old observation is stale")
  }

  static func grid(_ value: UInt8, change: (column: Int, row: Int, value: UInt8)? = nil) -> LumaGrid {
    let width = 64
    let height = 48
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    for y in 0..<height {
      for x in 0..<width {
        var luma = value
        if let change, x / 4 == change.column, y / 4 == change.row { luma = change.value }
        let index = (y * width + x) * 4
        bytes[index] = luma
        bytes[index + 1] = luma
        bytes[index + 2] = luma
        bytes[index + 3] = 255
      }
    }
    return bytes.withUnsafeBytes { LumaGrid(bgra: $0.baseAddress!, width: width, height: height, bytesPerRow: width * 4)! }
  }

  static func luma() {
    let base = grid(100)
    expect(base.cells.count == LumaGrid.columns * LumaGrid.rows && base.cells.allSatisfy { $0 == 99 || $0 == 100 },
           "uniform grid")
    expect(!grid(100).changed(from: base), "same frame is unchanged")
    expect(!grid(101).changed(from: base), "one level of noise is unchanged")
    expect(grid(100, change: (3, 2, 160)).changed(from: base), "one changed cell counts")
    expect(grid(104).changed(from: base), "a global shift counts")
    let frames = [(t: 1.0, grid: base), (t: 2.0, grid: grid(101)), (t: 3.0, grid: grid(100, change: (0, 0, 0)))]
    expect(LumaGrid.firstChange(in: frames, after: 1.5) == 3.0, "first change after the observation")
    expect(LumaGrid.firstChange(in: Array(frames.prefix(2)), after: 1.5) == nil, "no change")
  }

  // MARK: Input safety

  static func ledgerAndLatch() {
    let latch = AgentStopLatch()
    expect(!latch.tripped && latch.trip("escape") && !latch.trip("quit") && latch.reason == "escape",
           "first stop reason wins")

    let open = AgentStopLatch()
    var posted: [String] = []
    let ledger = AgentInputLedger(latch: open, poster: { event in
      posted.append("\(event.type.rawValue):\(event.getIntegerValueField(.keyboardEventKeycode))")
    }, release: { entry in
      guard case .key(let code) = entry else { return CGEvent(source: nil) }
      return CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)
    })
    let down = { (code: CGKeyCode) in CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true)! }
    let up = { (code: CGKeyCode) in CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)! }
    expect(ledger.post(down(55), down: .key(55)) && ledger.post(down(0), down: .key(0)), "downs post")
    expect(ledger.holding == [.key(55), .key(0)], "ledger records downs")
    expect(ledger.post(up(0), up: .key(0)) && ledger.holding == [.key(55)], "an up clears its down")
    expect(!ledger.post(down(1), down: .key(1), allowed: { false }) && ledger.holding == [.key(55)],
           "a refused event is not recorded")
    expect(ledger.post(CGEvent(source: nil)!, down: .button(.left)), "a button down posts")
    open.trip("stop_button")
    expect(!ledger.post(down(2), down: .key(2)), "nothing posts after the stop latch trips")
    posted.removeAll()
    expect(ledger.releaseAll() && ledger.holding.isEmpty, "release empties the ledger after a stop")
    // A modifier's up is a flagsChanged event with no flags.
    expect(posted.count == 2 && posted.last == "\(CGEventType.flagsChanged.rawValue):55", "newest first, then the key")
    expect(ledger.releaseAll() && posted.count == 2, "a second release posts nothing")

    let release = LiveInput.releaseEvent(.key(0))
    expect(release?.type == .keyUp && LiveInput.isTagged(release?.getIntegerValueField(.eventSourceUserData) ?? 0),
           "releases are tagged key ups")
    expect(LiveInput.releaseEvent(.button(.right))?.type == .rightMouseUp, "button release")
    expect(LiveInput.isTagged(LiveInput.tag(7)) && !LiveInput.isTagged(7), "tag")
  }

  static func takeover() {
    var machine = TakeoverMachine()
    let escape = Int64(53)
    expect(machine.feed(.key(escape), at: 10) == [.escape], "first Esc while idle")
    expect(machine.feed(.key(escape), at: 10.9) == [.stop], "second Esc within 1 s stops")
    expect(machine.feed(.key(escape), at: 20) == [.escape], "Esc again")
    expect(machine.feed(.key(escape), at: 21.2) == [.escape], "Esc after more than 1 s is a new first")

    machine = TakeoverMachine()
    machine.setWorking(true, pointer: CGPoint(x: 100, y: 100))
    expect(machine.feed(.tagged(CGPoint(x: 400, y: 400)), at: 1).isEmpty, "own events never take over")
    expect(machine.feed(.move(CGPoint(x: 408, y: 405)), at: 1.1).isEmpty, "a move within 12 pt is ignored")
    expect(machine.feed(.move(CGPoint(x: 420, y: 400)), at: 1.2) == [.takeover], "a move over 12 pt takes over")
    expect(machine.paused && machine.feed(.click, at: 1.3).isEmpty, "takeover is reported once")
    expect(machine.tick(at: 2.7) == nil, "not idle yet")
    expect(machine.tick(at: 2.81) == .idle && !machine.paused, "1.5 s without input is idle")
    expect(machine.feed(.key(0), at: 3) == [.takeover], "a key while working takes over")
    expect(machine.feed(.move(CGPoint(x: 0, y: 0)), at: 4).isEmpty && machine.tick(at: 5) == nil,
           "moving while paused keeps it paused")
    expect(machine.tick(at: 5.6) == .idle, "then idle")
    machine.setWorking(false, pointer: nil)
    expect(machine.feed(.click, at: 6).isEmpty, "not working: no takeover")
  }

  static func speech() {
    var endpoint = SpeechEndpoint()
    var t = 0.0
    var events: [SpeechEndpoint.Event] = []
    let feed = { (level: Float, seconds: Double) in
      let end = t + seconds
      while t < end - 1e-9 {
        if let event = endpoint.feed(level, at: t) { events.append(event) }
        t += 0.02
      }
    }
    feed(-62, 0.6)
    expect(events.isEmpty && endpoint.floor < -58, "calibrates to a quiet room")
    feed(-20, 0.04)
    feed(-62, 0.3)
    expect(events.isEmpty, "a 40 ms click is not speech")
    let loud = t
    feed(-20, 0.4)
    expect(events.count == 1, "speech starts after the attack")
    if case .start(let at) = events.first { expect(abs(at - loud) < 1e-9, "start is the first loud frame") }
    feed(-30, 0.6)
    expect(events.count == 1, "a soft continuation is still speech")
    feed(-62, 0.4)
    expect(events.count == 1, "0.4 s of silence does not end")
    feed(-62, 0.2)
    expect(events.count == 2 && !endpoint.speaking, "about 0.5 s of silence ends the utterance")
    feed(-20, 51)
    expect(events.contains { if case .end = $0 { return true } else { return false } } && events.count >= 4,
           "speech longer than 50 s rolls over")

    var noisy = SpeechEndpoint()
    var time = 0.0
    while time < 2 {
      _ = noisy.feed(-40, at: time)
      time += 0.02
    }
    expect(noisy.threshold > -30 && !noisy.speaking, "the threshold adapts to a loud room")
  }

  static func ink() {
    let retina = AgentDisplayMap(displayID: 2, origin: .zero, size: CGSize(width: 1512, height: 982), backing: 2)
    let sx = retina.sx
    let sy = retina.sy
    let mark = InkGeometry.mark(.highlight(x: 100, y: 200, w: 300, h: 100, label: "Search"), map: retina)
    expect(mark?.kind == .highlight && mark?.label == "Search", "highlight")
    if let rect = mark?.rect {
      expect(abs(rect.minX - 100 / sx) < 0.01 && abs(rect.width - 300 / sx) < 0.01, "highlight x in points")
      expect(abs(rect.maxY - (982 - 200 / sy)) < 0.01 && abs(rect.height - 100 / sy) < 0.01, "highlight flips y")
    }
    let left = AgentDisplayMap(displayID: 4, origin: CGPoint(x: -1920, y: -300),
                               size: CGSize(width: 1920, height: 1080), backing: 1)
    let point = InkGeometry.mark(.point(x: 0, y: 0, label: nil), map: left)
    expect(point.map { near($0.from, CGPoint(x: 0.75, y: 1080 - 0.75)) } == true, "point centre on its pixel")
    let circle = InkGeometry.mark(.circle(x: 640, y: 360, r: 64), map: left)
    expect(circle?.rect == CGRect(x: 864, y: 444, width: 192, height: 192), "circle on a secondary display")
    let arrow = InkGeometry.mark(.arrow(x1: 0, y1: 0, x2: 128, y2: 72), map: left)
    expect(arrow.map { near($0.from, CGPoint(x: 0, y: 1080)) && near($0.to, CGPoint(x: 192, y: 972)) } == true,
           "arrow ends")
    expect(InkGeometry.mark(.clear, map: left) == nil, "clear draws nothing")
    expect(InkGeometry.replaces(previous: nil, now: 1) && !InkGeometry.replaces(previous: 1, now: 1.4)
      && InkGeometry.replaces(previous: 1, now: 1.6), "the next step replaces the last")
    expect(AgentInk.highlight(x: 1180, y: 0, w: 100, h: 40, label: nil).fits(width: 1280, height: 800)
      && !AgentInk.highlight(x: 1180, y: 0, w: 101, h: 40, label: nil).fits(width: 1280, height: 800),
           "ink must fit the observed frame")
  }

  static func flight() {
    expect(CompanionFlight.duration(distance: 100) == 0.55, "short flights take 0.55 s")
    expect(abs(CompanionFlight.duration(distance: 900) - 1) < 1e-9, "900 pt takes 1 s")
    expect(CompanionFlight.duration(distance: 5000) == 1.2, "long flights take 1.2 s")
    let from = CGPoint(x: 0, y: 0)
    let to = CGPoint(x: 400, y: 0)
    expect(CompanionFlight.position(from: from, to: to, progress: 0) == from, "starts at the origin")
    expect(near(CompanionFlight.position(from: from, to: to, progress: 1), to), "lands on the target")
    let middle = CompanionFlight.position(from: from, to: to, progress: 0.5)
    expect(middle.y > 49 && abs(middle.x - 200) < 0.01, "the path arcs upward")
    let frame = CompanionFlight.markFrame(tip: CGPoint(x: 10, y: 10), size: CGSize(width: 30, height: 30))
    expect(!frame.contains(CGPoint(x: 10, y: 10)), "the mark never covers the point it names")
  }

  // MARK: Channel

  static func channel() {
    var pair: [Int32] = [0, 0]
    expect(socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) == 0, "socketpair")
    var small: Int32 = 2048
    _ = setsockopt(pair[0], SOL_SOCKET, SO_SNDBUF, &small, socklen_t(MemoryLayout<Int32>.size))
    _ = setsockopt(pair[1], SOL_SOCKET, SO_RCVBUF, &small, socklen_t(MemoryLayout<Int32>.size))
    _ = fcntl(pair[0], F_SETFL, fcntl(pair[0], F_GETFL) | O_NONBLOCK)
    var yes: Int32 = 1
    _ = setsockopt(pair[0], SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
    // Fill the socket first so the writer meets EAGAIN before any byte of the record moves.
    var filler = [UInt8](repeating: 120, count: 512)
    var prefilled = 0
    while true {
      let written = write(pair[0], &filler, filler.count)
      if written <= 0 { break }
      prefilled += written
    }
    expect(errno == EAGAIN && prefilled > 0, "socket is full")
    var record = Data((0..<300_000).map { UInt8(truncatingIfNeeded: $0 * 7) })
    record.append(10)
    let writer = DispatchSemaphore(value: 0)
    var ok = false
    let payload = record
    let descriptor = pair[0]
    Thread {
      ok = AgentChannel.writeAll(descriptor, payload, giveUp: { false })
      writer.signal()
    }.start()
    var received = Data()
    var buffer = [UInt8](repeating: 0, count: 777)
    while received.count < prefilled + record.count {
      let count = read(pair[1], &buffer, buffer.count)
      if count <= 0 { break }
      received.append(contentsOf: buffer[0..<count])
    }
    writer.wait()
    expect(ok && received.count == prefilled + record.count, "every byte survives short writes and EAGAIN")
    expect(received.suffix(record.count) == record, "bytes arrive in order")
    close(pair[1])
    expect(!AgentChannel.writeAll(pair[0], Data("x\n".utf8), giveUp: { false }), "a closed reader fails the write")
    close(pair[0])
  }

  // MARK: Rules

  static func rules() {
    expect(AgentRules.admitAct(mode: .guide, dryRun: false) == (false, true), "Guide refuses")
    expect(AgentRules.admitAct(mode: .dryRun, dryRun: false) == (true, true), "Dry run simulates")
    expect(AgentRules.admitAct(mode: .act, dryRun: true) == (true, true), "a dry-run request simulates")
    expect(AgentRules.admitAct(mode: .act, dryRun: false) == (true, false), "Act acts")
    let none = AgentRules.withheld(stopped: false, screen: true, secureInput: false, unlocked: true, hostFront: false,
                                   deniedFront: false)
    expect(none == nil, "nothing withheld")
    expect(AgentRules.withheld(stopped: false, screen: true, secureInput: true, unlocked: false, hostFront: true,
                               deniedFront: true) == "locked", "lock comes first")
    expect(AgentRules.withheld(stopped: false, screen: true, secureInput: true, unlocked: true, hostFront: true,
                               deniedFront: true) == "secure_input", "then secure input")
    expect(AgentRules.withheld(stopped: false, screen: true, secureInput: false, unlocked: true, hostFront: true,
                               deniedFront: true) == "persi_front", "then Persi in front")
    expect(AgentRules.withheld(stopped: false, screen: true, secureInput: false, unlocked: true, hostFront: false,
                               deniedFront: true) == "denied_app", "then a denylisted app")
    expect(AgentRules.withheld(stopped: true, screen: false, secureInput: true, unlocked: false, hostFront: true,
                               deniedFront: true) == "stopped", "a stopped session sends nothing")
    expect(AgentMode.effective(current: .act, chosen: .guide) == .guide, "a narrower choice applies at once")
    expect(AgentMode.effective(current: .guide, chosen: .act) == .guide, "a wider choice waits for the desktop")
    expect(AgentMode.effective(current: .act, chosen: .dryRun) == .dryRun, "Dry run is narrower than Act")
    // A start from the checklist: the desktop asked for Act, but the person picked Guide meanwhile.
    expect(AgentMode.effective(current: .act, chosen: .guide) == .guide, "start keeps the checklist choice")

    // A key press goes to the focus as it is when posted, not as the frame showed it.
    let field = AgentFocused(role: "AXTextField", name: "Search", isTextField: true, isSecure: false)
    let secret = AgentFocused(role: "AXTextField", name: "", isTextField: true, isSecure: true)
    let shell = AgentFocused(role: "AXTextArea", name: "Terminal 1, zsh", isTextField: true, isSecure: false)
    expect(AgentRules.pressFocus((pid: 7, focused: field), pid: 7, terminalHost: false) == nil, "press in place")
    expect(AgentRules.pressFocus((pid: 8, focused: field), pid: 7, terminalHost: false) == "stale",
           "press after focus left the app")
    expect(AgentRules.pressFocus((pid: 7, focused: secret), pid: 7, terminalHost: false) == "secure_field",
           "press into a secure field")
    expect(AgentRules.pressFocus((pid: 7, focused: shell), pid: 7, terminalHost: true) == "terminal",
           "press into an integrated terminal")
    expect(AgentRules.pressFocus((pid: 7, focused: shell), pid: 7, terminalHost: false) == nil,
           "a terminal name outside an editor is only text")
    expect(AgentRules.pressFocus(nil, pid: 7, terminalHost: true) == "terminal", "unknown focus in an editor")
    expect(AgentRules.pressFocus(nil, pid: 7, terminalHost: false) == nil, "unknown focus elsewhere")
  }

  static func keys() {
    let layout: AgentKeys.Layout = ["a": (12, false), "+": (24, true), "z": (6, false)]
    expect(AgentKeys.chord(["cmd", "a"], layout: layout)
      == AgentKeys.Stroke(code: 12, flags: .maskCommand, modifiers: [55]), "layout-aware letter")
    expect(AgentKeys.chord(["cmd", "+"], layout: layout)
      == AgentKeys.Stroke(code: 24, flags: [.maskCommand, .maskShift], modifiers: [55, 56]), "shifted character")
    expect(AgentKeys.chord(["return"], layout: [:]) == AgentKeys.Stroke(code: 36, flags: [], modifiers: []), "named key")
    expect(AgentKeys.chord(["cmd", "shift", "f5"], layout: [:])
      == AgentKeys.Stroke(code: 96, flags: [.maskCommand, .maskShift], modifiers: [55, 56]), "function key")
    expect(AgentKeys.chord(["b"], layout: [:])?.code == 11, "ANSI fallback")
    expect(AgentKeys.chord(["shift"], layout: [:]) == AgentKeys.Stroke(code: 56, flags: [], modifiers: []),
           "a lone modifier")
    expect(AgentKeys.chord(["a", "z"], layout: layout) == nil, "two main keys are refused")
    expect(AgentKeys.chord(["\u{00e9}"], layout: [:]) == nil, "an unknown key is refused")
  }

  static func permissions() {
    expect(LivePermissions.trust(granted: false, requested: false) == .missing, "never asked")
    expect(LivePermissions.trust(granted: false, requested: true) == .denied, "declined this session")
    expect(LivePermissions.trust(granted: true, requested: true, relaunch: true) == .relaunch, "needs a relaunch")
    expect(LivePermissions.inputMonitoring(accessibility: false, listen: false, tap: false, requested: false)
      == .notRequired, "Input Monitoring waits for Accessibility")
    expect(LivePermissions.inputMonitoring(accessibility: true, listen: false, tap: true, requested: false)
      == .notRequired, "a working tap needs nothing more")
    expect(LivePermissions.inputMonitoring(accessibility: true, listen: false, tap: false, requested: true)
      == .denied, "a failing tap after a request")
    expect(LivePermissions.inputMonitoring(accessibility: true, listen: true, tap: false, requested: false)
      == .relaunch, "granted but the tap still fails")
    expect(LivePermissions.state(av: .authorized) == .granted && LivePermissions.state(av: .notDetermined) == .missing,
           "microphone states")
    expect(LivePermissions.state(speech: .denied) == .denied && LivePermissions.state(speech: .restricted) == .restricted,
           "speech states")
    for (name, anchor) in [(AgentPermission.microphone, "Privacy_Microphone"), (.speech, "Privacy_SpeechRecognition"),
                           (.screen, "Privacy_ScreenCapture"), (.accessibility, "Privacy_Accessibility"),
                           (.inputMonitoring, "Privacy_ListenEvent")] {
      expect(LivePermissions.paneURL(name).absoluteString
        == "x-apple.systempreferences:com.apple.preference.security?\(anchor)", "pane for \(name.rawValue)")
    }
    var map: AgentPermissionMap = [.microphone: .granted, .speech: .granted, .screen: .granted,
                                   .accessibility: .missing, .inputMonitoring: .notRequired]
    expect(AgentPermissionReport.possibleModes(map) == [.guide], "Guide needs no Accessibility")
    map[.accessibility] = .granted
    expect(AgentPermissionReport.possibleModes(map) == [.guide, .act, .dryRun], "every mode")
    map[.screen] = .relaunch
    expect(AgentPermissionReport.possibleModes(map).isEmpty, "a relaunch blocks capture")
    expect(AgentMessages.permissions(AgentPermissionReport.json(map)), "the report is a valid permissions map")
  }
}

// MARK: - Live driver

/// Drives the real helper over a socketpair against the fixture app only. It sends input only
/// when the observation names the fixture's pid, and prints a JSON summary with timings.
enum LiveDriver {
  final class Inbox {
    let lock = NSCondition()
    var replies: [Int: AgentJSONObject] = [:]
    var events: [AgentJSONObject] = []
    var closed = false
  }

  static var summary: AgentJSONObject = [:]
  static var steps: [AgentJSONObject] = []
  static var failures: [String] = []
  static let clock = ProcessInfo.processInfo

  static func spawn(_ path: String, _ arguments: [String], stdin: Int32, fd3: Int32?, environment: [String: String])
    -> pid_t? {
    var actions: posix_spawn_file_actions_t?
    posix_spawn_file_actions_init(&actions)
    defer { posix_spawn_file_actions_destroy(&actions) }
    posix_spawn_file_actions_adddup2(&actions, stdin, 0)
    if let fd3 { posix_spawn_file_actions_adddup2(&actions, fd3, 3) }
    let argv = ([path] + arguments).map { strdup($0) } + [nil]
    let envp = environment.map { strdup("\($0.key)=\($0.value)") } + [nil]
    defer {
      argv.forEach { free($0) }
      envp.forEach { free($0) }
    }
    var pid: pid_t = 0
    let status = posix_spawn(&pid, path, &actions, nil, argv, envp)
    return status == 0 ? pid : nil
  }

  static func pipePair() -> (read: Int32, write: Int32) {
    var fds: [Int32] = [0, 0]
    _ = pipe(&fds)
    _ = fcntl(fds[1], F_SETFD, FD_CLOEXEC)
    return (fds[0], fds[1])
  }

  static func step(_ name: String, started: TimeInterval, _ detail: AgentJSONObject = [:]) {
    var entry = detail
    entry["step"] = name
    entry["ms"] = Int(((clock.systemUptime - started) * 1000).rounded())
    steps.append(entry)
  }

  static func fail(_ message: String) { failures.append(message) }

  static func finish(_ helper: pid_t?, _ fixture: pid_t?, _ pipes: [Int32]) -> Never {
    for descriptor in pipes { close(descriptor) }
    var status: Int32 = 0
    if let helper {
      let deadline = clock.systemUptime + 5
      while waitpid(helper, &status, WNOHANG) == 0 && clock.systemUptime < deadline {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
      }
      if waitpid(helper, &status, WNOHANG) == 0 {
        kill(helper, SIGTERM)
        fail("helper did not exit after its liveness pipe closed")
      }
      summary["helperExit"] = Int((status >> 8) & 0xff)
    }
    if let fixture { kill(fixture, SIGTERM) }
    summary["steps"] = steps
    summary["failures"] = failures
    summary["ok"] = failures.isEmpty
    if let data = try? JSONSerialization.data(withJSONObject: summary, options: [.prettyPrinted, .sortedKeys]) {
      print(String(decoding: data, as: UTF8.self))
    }
    exit(failures.isEmpty ? 0 : 1)
  }

  static func run(helper path: String, fixture fixturePath: String) -> Never {
    let started = clock.systemUptime
    let fixtureLife = pipePair()
    guard let fixture = spawn(fixturePath, [], stdin: fixtureLife.read, fd3: nil,
                              environment: ["PATH": "/usr/bin:/bin"]) else {
      fail("fixture app did not start")
      finish(nil, nil, [fixtureLife.write])
    }
    close(fixtureLife.read)
    summary["fixturePid"] = Int(fixture)
    let frontDeadline = clock.systemUptime + 8
    while NSWorkspace.shared.frontmostApplication?.processIdentifier != fixture && clock.systemUptime < frontDeadline {
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
    }
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier == fixture
    step("fixture", started: started, ["frontmost": front])

    var pair: [Int32] = [0, 0]
    _ = socketpair(AF_UNIX, SOCK_STREAM, 0, &pair)
    _ = fcntl(pair[0], F_SETFD, FD_CLOEXEC)
    let helperLife = pipePair()
    guard let helper = spawn(path, ["--agent"], stdin: helperLife.read, fd3: pair[1],
                             environment: ["PERSI_AGENT_PIPE": "3", "PATH": "/usr/bin:/bin"]) else {
      fail("helper did not start")
      finish(nil, fixture, [fixtureLife.write])
    }
    close(helperLife.read)
    close(pair[1])
    let socket = pair[0]
    let inbox = Inbox()
    Thread {
      var splitter = AgentLineSplitter()
      var buffer = [UInt8](repeating: 0, count: 64 * 1024)
      while true {
        let count = read(socket, &buffer, buffer.count)
        if count < 0 && errno == EINTR { continue }
        if count <= 0 { break }
        for line in splitter.push(Data(buffer[0..<count])) {
          let text = String(decoding: line, as: UTF8.self)
          guard let value = AgentJSON.parse(text) as? AgentJSONObject else { continue }
          inbox.lock.lock()
          if AgentWire.messageType(value) == nil {
            inbox.events.append(["invalid": text.prefix(200)])
          } else if let id = value["id"] as? Int {
            inbox.replies[id] = value
          } else {
            inbox.events.append(value)
          }
          inbox.lock.broadcast()
          inbox.lock.unlock()
        }
      }
      inbox.lock.lock()
      inbox.closed = true
      inbox.lock.broadcast()
      inbox.lock.unlock()
    }.start()

    var next = 0
    func send(_ request: AgentJSONObject, timeout: TimeInterval = 15) -> AgentJSONObject? {
      next += 1
      var body = request
      body["id"] = next
      guard var data = try? JSONSerialization.data(withJSONObject: body) else { return nil }
      data.append(10)
      _ = AgentChannel.writeAll(socket, data, giveUp: { false })
      let deadline = Date(timeIntervalSinceNow: timeout)
      inbox.lock.lock()
      defer { inbox.lock.unlock() }
      while inbox.replies[next] == nil && !inbox.closed {
        if !inbox.lock.wait(until: deadline) { break }
      }
      return inbox.replies[next]
    }
    let close = { finish(helper, fixture, [helperLife.write, fixtureLife.write, socket]) }

    var t = clock.systemUptime
    let hello = send(["op": "hello", "version": 1, "mode": "act"])
    step("hello", started: t, ["reply": hello ?? NSNull()])
    guard let hello, hello["error"] == nil else {
      fail("hello failed")
      close()
    }
    t = clock.systemUptime
    let check = send(["op": "permissions", "action": "check"])
    step("permissions", started: t, ["reply": check ?? NSNull()])
    t = clock.systemUptime
    let start = send(["op": "start", "mode": "act", "speak": false, "recipients": ["Local check"]])
    step("start", started: t, ["reply": start ?? NSNull()])
    guard start?["started"] as? Bool == true else {
      fail("start refused: \(start?["error"] ?? "no reply")")
      close()
    }
    if !front {
      // Make the fixture frontmost again; the helper's panel may have taken focus on show.
      NSRunningApplication(processIdentifier: fixture)?.activate()
      let deadline = clock.systemUptime + 3
      while NSWorkspace.shared.frontmostApplication?.processIdentifier != fixture && clock.systemUptime < deadline {
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
      }
    }

    t = clock.systemUptime
    let observe = send(["op": "observe", "elements": true])
    let elements = observe?["elements"] as? [AgentJSONObject] ?? []
    let names = elements.compactMap { $0["name"] as? String }
    let app = observe?["app"] as? AgentJSONObject
    step("observe", started: t, ["withheld": observe?["withheld"] ?? NSNull(), "error": observe?["error"] ?? NSNull(),
                                 "app": app ?? NSNull(), "elements": elements.count,
                                 "frame": (observe?["frame"] as? AgentJSONObject).map {
                                   ["width": $0["width"] ?? 0, "height": $0["height"] ?? 0,
                                    "jpegBytes": (($0["jpeg"] as? String)?.count ?? 0) * 3 / 4]
                                 } ?? NSNull(), "names": Array(names.prefix(20))])
    guard let obs = observe?["obs"] as? String else {
      fail("observe returned no frame: \(observe?["withheld"] ?? observe?["error"] ?? "no reply")")
      close()
    }
    guard app?["pid"] as? Int == Int(fixture) else {
      fail("the observed app is not the fixture; no input sent")
      close()
    }
    let number = { (name: String, role: String?) -> Int? in
      elements.first { ($0["name"] as? String) == name && (role == nil || ($0["role"] as? String) == role) }?["n"]
        as? Int
    }
    guard let field = elements.first(where: { ($0["role"] as? String) == "AXTextField" })?["n"] as? Int
      ?? number("Search fixture", nil), let button = number("Search", "AXButton") else {
      fail("the fixture's search field and Search button are not listed")
      close()
    }
    if number("Send", "AXButton") == nil { fail("the fixture's Send button is not listed") }

    t = clock.systemUptime
    let typed = send(["op": "act", "obs": obs, "dryRun": false,
                      "command": ["verb": "typeElement", "n": field, "text": "Jev"]])
    step("typeElement", started: t, ["reply": typed ?? NSNull()])
    if typed?["outcome"] as? String != "done" { fail("typeElement: \(typed?["outcome"] ?? typed?["error"] ?? "none")") }
    t = clock.systemUptime
    let pressed = send(["op": "act", "obs": obs, "dryRun": false, "command": ["verb": "pressElement", "n": button]])
    step("pressElement", started: t, ["reply": pressed ?? NSNull()])
    if pressed?["outcome"] as? String != "done" {
      fail("pressElement: \(pressed?["outcome"] ?? pressed?["error"] ?? "none")")
    }

    t = clock.systemUptime
    let after = send(["op": "observe", "elements": true])
    let result = (after?["elements"] as? [AgentJSONObject] ?? []).compactMap { $0["name"] as? String }
      .first { $0.hasPrefix("Results for") || $0 == "No results" }
    step("result", started: t, ["label": result ?? NSNull()])
    if result != "Results for Jev" { fail("result label reads \(result ?? "nothing")") }

    if let target = elements.first(where: { $0["n"] as? Int == button }),
       let x = target["x"] as? Int, let y = target["y"] as? Int, let w = target["w"] as? Int, let h = target["h"] as? Int {
      t = clock.systemUptime
      let inked = send(["op": "ink", "obs": obs, "shape": "highlight",
                        "geometry": ["x": max(0, x), "y": max(0, y), "w": max(1, w), "h": max(1, h)], "label": "Search"])
      step("ink", started: t, ["reply": inked ?? NSNull()])
      if inked?["drawn"] as? Bool != true { fail("ink: \(inked?["error"] ?? "not drawn")") }
    }
    t = clock.systemUptime
    let cancelled = send(["op": "cancel", "generation": 1])
    step("cancel", started: t, ["reply": cancelled ?? NSNull()])
    if cancelled?["stopped"] as? Bool != true { fail("cancel: \(cancelled?["error"] ?? "no reply")") }
    inbox.lock.lock()
    summary["events"] = inbox.events.map { $0["event"] ?? "invalid" }
    inbox.lock.unlock()
    summary["totalMs"] = Int(((clock.systemUptime - started) * 1000).rounded())
    close()
  }
}
