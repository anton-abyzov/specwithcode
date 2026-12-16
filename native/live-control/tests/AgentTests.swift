import AppKit
import Darwin

/// Agent mode, offline: the wire mirror against the shared fixtures, coordinate maps, the luma
/// diff, the release ledger, the stop latch, the takeover and speech machines, the policy mirror
/// and ink geometry. Nothing here posts input, captures the screen or opens the microphone.
/// `--live <helper> <fixture-A> <fixture-B> <mode>` is the opt-in driver that check.sh runs only for `agent-live`.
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
    if arguments.count == 6 && arguments[1] == "--live" {
      guard ["guide", "act"].contains(arguments[5]) else { exit(64) }
      guard ProcessInfo.processInfo.environment["PERSI_AGENT_LIVE"] == "1",
            ProcessInfo.processInfo.environment["PERSI_FIXTURE_OWNER"] == String(getppid()) else { exit(64) }
      let owner = getppid()
      DispatchQueue.global(qos: .userInitiated).async {
        while getppid() == owner { usleep(200_000) }
        _exit(1) // closes both liveness pipes if the shell was interrupted
      }
      LiveDriver.run(helper: arguments[2], fixture: arguments[3], companion: arguments[4], mode: arguments[5])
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
      capture()
      secureNames()
      typing(folder)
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
    let labels = fixtures["credentialLabels"] as? [String: [String]] ?? [:]
    expect(labels.count == 2, "shared credential fixtures")
    for (group, names) in labels {
      for name in names {
        expect(AgentRules.isCredentialName(name) == (group == "confirm"), "shared field classification " + name)
        if group == "confirm" {
          for keys in [["return"], ["enter"], ["cmd", "return"], ["shift", "enter"]] {
            expect(AgentRules.credentialGate(typing: false, keys: keys, names: [name], approved: false)
              == "credential_field", "submission needs its own approval in " + name)
            expect(AgentRules.credentialGate(typing: false, keys: keys, names: [name], approved: true)
              == nil, "the approved submission in " + name)
          }
        }
      }
    }
    // protocol.ts possibleModes reads the same rows: both sides allow the same modes.
    let readiness = (fixtures["modeReadiness"] as? AgentJSONObject)?["rows"] as? [AgentJSONObject] ?? []
    expect(readiness.count >= 5, "fixtures.json has modeReadiness rows")
    for row in readiness {
      let name = row["name"] as? String ?? "?"
      guard let raw = row["permissions"] as? [String: String], let modes = row["modes"] as? [String] else {
        expect(false, "modeReadiness \"\(name)\" shape")
        continue
      }
      var map = AgentPermissionMap()
      for (key, value) in raw {
        guard let permission = AgentPermission(rawValue: key), let state = AgentPermissionState(rawValue: value) else {
          expect(false, "modeReadiness \"\(name)\" names a known permission and state")
          continue
        }
        map[permission] = state
      }
      expect(AgentPermissionReport.possibleModes(map).map(\.rawValue) == modes, "modeReadiness \"\(name)\"")
    }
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
    expect(AgentRules.canResumeInput(requestEpoch: 2, inputEpoch: 1, idle: true, released: true),
           "a replacement command may start after older input drains")
    expect(!AgentRules.canResumeInput(requestEpoch: 1, inputEpoch: 1, idle: true, released: true),
           "cancelling a turn is not a new request")
    expect(!AgentRules.canResumeInput(requestEpoch: 2, inputEpoch: 1, idle: false, released: true)
      && !AgentRules.canResumeInput(requestEpoch: 2, inputEpoch: 1, idle: true, released: false),
           "no replacement until the release is proven")
    expect(LiveElements.coversControls(finished: true, readable: true, actions: 150), "a full scan can fit at the cap")
    expect(!LiveElements.coversControls(finished: true, readable: true, actions: 151), "the last control was cropped")
    expect(!LiveElements.coversControls(finished: false, readable: true, actions: 1), "an expired scan is incomplete")
    expect(!LiveElements.coversControls(finished: true, readable: false, actions: 1), "a missing subtree is incomplete")
    let firstRun = AgentPermissionReport.checklist(.act, [:])
    expect(firstRun == [.accessibility, .screen],
           "Act asks for control and screen before voice, with no premature Input Monitoring prompt")
    expect(AgentPermissionReport.checklist(.act, [.accessibility: .granted, .inputMonitoring: .missing]).last == .inputMonitoring,
           "Input Monitoring is offered when the control grant cannot run the stop tap")
    expect(AgentPermissionReport.checklist(.act, [.accessibility: .granted, .inputMonitoring: .notRequired]) == firstRun,
           "a working tap hides the optional grant")
    let typedOnly: AgentPermissionMap = [.accessibility: .granted, .screen: .granted, .inputMonitoring: .notRequired]
    expect(AgentPermissionReport.ready(.act, typedOnly)
      && AgentPermissionReport.checklist(.act, typedOnly) == [.microphone, .speech],
           "typing is available before optional voice setup")
    expect(!AgentPermissionReport.ready(.act, [.accessibility: .notRequired, .screen: .granted, .inputMonitoring: .granted]),
           "Act needs a real control grant")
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

    // Round 2, C5: the helper's credential words are the desktop's, so the native gate holds the
    // same line when the desktop rule is bypassed.
    let rules = source(folder, "safetyRules.ts")
    if let start = rules.range(of: "const CREDENTIAL_FIELD"),
       let open = rules.range(of: "(?:", range: start.upperBound..<rules.endIndex),
       let close = rules.range(of: ")", range: open.upperBound..<rules.endIndex) {
      let words = rules[open.upperBound..<close.lowerBound].split(separator: "|").map(String.init)
      expect(words == AgentRules.credentialWords, "credential words mirror safetyRules.ts CREDENTIAL_FIELD")
    } else {
      expect(false, "safetyRules.ts declares CREDENTIAL_FIELD")
    }
    expect(AgentRules.isCredentialName("Card number") && AgentRules.isCredentialName("Enter PIN")
      && !AgentRules.isCredentialName("Spin") && !AgentRules.isCredentialName("Search"), "credential names")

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

  static func installedApplications() {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    let apps = root.appendingPathComponent("Applications")
    let core = root.appendingPathComponent("CoreServices")
    defer { try? fm.removeItem(at: root) }
    do {
      for (folder, name) in [(core, "Finder"), (core, "Dock"), (apps, "Paper")] {
        let contents = folder.appendingPathComponent(name + ".app/Contents")
        try fm.createDirectory(at: contents, withIntermediateDirectories: true)
        try Data().write(to: contents.appendingPathComponent("Info.plist"))
      }
      try fm.createSymbolicLink(at: apps.appendingPathComponent("Sketch.app"),
                                withDestinationURL: apps.appendingPathComponent("Paper.app"))
      try fm.createDirectory(at: apps.appendingPathComponent("Incomplete.app"), withIntermediateDirectories: true)
      func resolve(_ base: String) -> URL? {
        LiveInput.installedBundle(base, folders: [apps.path], coreServices: core.path)
      }
      expect(resolve("finder")?.lastPathComponent == "Finder.app", "Finder is a scoped system exception")
      expect(resolve("Dock") == nil && resolve("../CoreServices/Dock") == nil, "other system agents are not scanned")
      expect(resolve("paper") != nil && resolve("Sketch") != nil, "user apps accept mixed case and links")
      expect(resolve("Pap") == nil && resolve("Incomplete") == nil, "no prefixes or incomplete bundles")
    } catch { expect(false, "could not prepare temporary app directories: \(error)") }
  }

  static func maps() {
    installedApplications()
    // A 1x primary display, a Retina laptop display and a secondary display above and to the left.
    let area = AgentLayout.quartz(CGRect(x: -1001, y: 36, width: 1001, height: 800), primaryHeight: 980)
    var sequence: [UInt32?] = [nil, nil, 41]
    expect(AgentLayout.sameWindow(41, live: { true }, lookup: { sequence.removeFirst() }, pause: {}),
           "a delayed WindowServer update does not abort the next step")
    sequence = [42, 41]
    expect(!AgentLayout.sameWindow(41, live: { true }, lookup: { sequence.removeFirst() }, pause: {}),
           "a replaced window cannot match on a later poll")
    var live = true
    var checks = 0
    expect(!AgentLayout.sameWindow(41, live: { live }, lookup: { checks += 1; return nil },
                                   pause: { live = false }) && checks == 1, "Stop interrupts layout settling")
    expect(!AgentLayout.sameWindow(41, live: { true }, lookup: { nil }, pause: {}),
           "a disappearing window times out")
    let halves = AgentLayout.pair.frames(area)
    expect(area.minY == 144 && halves[0].width == 500 && halves[1].width == 501 &&
           halves[0].maxX == halves[1].minX && halves[0].union(halves[1]) == area,
           "odd half on a left display uses visible points without a gap")
    expect(AgentLayout.fill.frames(area) == [area] && !AgentLayout.matches(area, halves[0]),
           "a minimum size cannot pass half-screen proof")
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
    let screens = [left.appKitDisplay(primaryHeight: primary), flat.appKitDisplay(primaryHeight: primary)]
    expect(AgentDisplays.screenIndex(CGPoint(x: 0, y: 700), frames: screens) == 1,
           "the display starting at the seam owns it")
    expect(AgentDisplays.screenIndex(CGPoint(x: -1, y: 1380), frames: screens) == 0,
           "AppKit includes the menu bar edge")
    expect(AgentDisplays.screenIndex(CGPoint(x: 0, y: 1300), frames: screens) == 0,
           "a right edge without an adjacent screen still belongs to its display")
    expect(AgentDisplays.screenIndex(CGPoint(x: 2, y: 1300), frames: screens) == nil,
           "a gap between displays is not a target")
    let corner = left.frame(fromAppKit: CGPoint(x: 0, y: 300), primaryHeight: primary)
    expect(corner.map { Int($0.x) == 1279 && Int($0.y) == 719 } == true,
           "the outer corner maps inside the last pixel")
    var observation = AgentObservation(id: "o1", map: retina, t: 1, pid: 1, bundleID: "a", window: nil, elements: [],
                                       focused: nil, created: 0)
    expect(!observation.stale(display: retina, now: 100), "fresh observation")
    expect(observation.stale(display: flat, now: 1), "a changed display is stale")
    expect(observation.stale(display: retina, now: 121), "an old observation is stale")
    observation.focusOnOtherDisplay = true
    expect(observation.permitsOnDisplay(.open("TextEdit")) && !observation.permitsOnDisplay(.press(["cmd", "t"]))
           && !observation.permitsOnDisplay(.type("wrong display"))
           && !observation.permitsOnDisplay(.click(x: 20, y: 40, button: .left, count: 1)),
           "with another display focused only an app launch or wait can run")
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

    // Finding 8: a down leaves the ledger only once its up was made and posted.
    var failing = true
    var ups = 0
    let fragile = AgentInputLedger(latch: AgentStopLatch(), poster: { _ in ups += 1 }, release: { entry in
      if failing, entry == .button(.left) { return nil }
      return CGEvent(source: nil)
    })
    expect(fragile.post(down(55), down: .key(55)) && fragile.post(CGEvent(source: nil)!, down: .button(.left)),
           "a key and a button are down")
    ups = 0
    expect(!fragile.releaseAll() && fragile.holding == [.button(.left)] && ups == 1,
           "an up that cannot be made keeps its down and reports failure")
    // Round 3, H3: the cancel reply names what stayed down, from the same pass that tried.
    let kept = fragile.releaseAllReport()
    let cancel = AgentStopReport.cancelReply(kept: kept)
    expect(kept == [.button(.left)] && cancel["released"] as? Bool == false
      && cancel["held"] as? [String] == ["button:left"], "the cancel reply names the button still down")
    expect(AgentMessages.reply(["id": 3, "op": "cancel"].merging(cancel) { $1 }), "the held cancel reply is valid")
    expect(!AgentMessages.reply(["id": 3, "op": "cancel", "stopped": true, "released": true, "held": ["key:55"]]),
           "released never comes with something held")
    failing = false
    expect(fragile.releaseAll() && fragile.holding.isEmpty && ups >= 2, "the next release frees it")
    let clean = AgentStopReport.cancelReply(kept: [])
    expect(clean["released"] as? Bool == true && clean["held"] == nil, "nothing held: released, no list")

    // Finding 8, exit half: an exit tries again before it gives up, and says whether it freed all.
    var tries = 0
    let stubborn = AgentInputLedger(latch: AgentStopLatch(), poster: { _ in }, release: { _ in
      tries += 1
      return tries >= 3 ? CGEvent(source: nil) : nil
    })
    _ = stubborn.post(CGEvent(source: nil)!, down: .key(55))
    expect(stubborn.releaseAll(tries: 3, pause: 0) && tries == 3, "the third try frees the key")
    tries = -100
    _ = stubborn.post(CGEvent(source: nil)!, down: .key(55))
    expect(!stubborn.releaseAll(tries: 3, pause: 0) && stubborn.holding == [.key(55)],
           "a key still held after every try is reported")
    expect(AgentWire.messageType("{\"event\":\"stop\",\"reason\":\"escape\",\"released\":false}") == .event,
           "a stop says when a key may still be held")

    let release = LiveInput.releaseEvent(.key(0))
    expect(release?.type == .keyUp && LiveInput.isTagged(release?.getIntegerValueField(.eventSourceUserData) ?? 0),
           "releases are tagged key ups")
    expect(LiveInput.releaseEvent(.button(.right))?.type == .rightMouseUp, "button release")
    expect(LiveInput.isTagged(LiveInput.tag(7)) && !LiveInput.isTagged(7), "tag")
  }

  static func takeover() {
    var guide = GuideClick()
    let row = CGRect(x: 50, y: 100, width: 600, height: 30)
    guide.watch(row)
    guide.down(CGPoint(x: 56, y: 110), at: 300, primary: true)
    expect(guide.hit(through: 299) == nil && guide.hit(through: 300) == true,
           "the edge of a wide marked row counts only after the click")
    guide.key(at: 380)
    expect(guide.actionTime == 300 && guide.hit(through: 350) == true && guide.hit(through: 425) == true,
           "typing before the next frame preserves a target hit and its time")
    guide.watch(row)
    expect(guide.actionTime == nil && guide.hit(through: 425) == nil, "a new guide mark resets the hit")
    guide.down(CGPoint(x: 55, y: 99), at: 501, primary: true)
    expect(guide.hit(through: 501) == false && guide.actionTime == nil,
           "a miss cannot credit the step or finish the wait")
    guide.down(CGPoint(x: 55, y: 110), at: 502, primary: true)
    expect(guide.hit(through: 501) == nil && guide.hit(through: 503) == true,
           "the next on-target click can still complete the step")
    guide.watch(row)
    guide.panel = CGRect(x: 50, y: 90, width: 70, height: 60)
    guide.down(CGPoint(x: 55, y: 110), at: 504, primary: true)
    expect(guide.actionTime == nil && guide.hit(through: 504) == nil, "moving the pill is not a lesson click")
    guide.badge = CGRect(x: 75, y: 50, width: 25, height: 40)
    expect(guide.insidePanel(CGPoint(x: 85, y: 65)) && !guide.insidePanel(CGPoint(x: 55, y: 65)),
           "the badge excludes only its own area, not the transparent space beside it")
    guide.down(CGPoint(x: 160, y: 110), at: 505, primary: false)
    expect(guide.actionTime == nil && guide.hit(through: 505) == false, "a context click is not a hit")
    guide.panelIsKey = true
    guide.key(at: 505.5)
    expect(guide.actionTime == nil && guide.hit(through: 506) == false,
           "typing in the companion cannot wake verification or erase a miss")
    guide.watch(row)
    guide.key(at: 505.6)
    expect(guide.actionTime == nil, "a new mark does not turn companion text into lesson input")
    guide.panelIsKey = false
    guide.down(CGPoint(x: 160, y: 110), at: 505.7, primary: false)
    guide.key(at: 506)
    expect(guide.actionTime == 506 && guide.hit(through: 507) == nil,
           "a key after a miss wakes verification without claiming a click")
    guide.key(at: 507)
    expect(guide.actionTime == 506, "typing more keys cannot postpone the first keyboard check")
    guide.watch(nil)
    guide.key(at: 508)
    expect(guide.hit(through: 509) == nil && guide.actionTime == nil, "only an armed lesson watches actions")
    var machine = TakeoverMachine()
    let escape = Int64(53)
    expect(machine.feed(.key(escape), at: 10) == [.escape], "first Esc while idle")
    expect(TakeoverMachine.doubleEscape == 1.5 && CompanionEscape.window == TakeoverMachine.doubleEscape,
           "one 1.5 s window for the stop and its hint")
    expect(machine.feed(.key(escape), at: 11.45) == [.stop], "second Esc within 1.5 s stops")
    expect(machine.feed(.key(escape), at: 20) == [.escape], "Esc again")
    expect(machine.feed(.key(escape), at: 21.6) == [.escape], "Esc after more than 1.5 s is a new first")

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

    // Finding 7: while the model plans (not working), every input the person makes still counts,
    // and so does a gap in what the tap saw. Presses leave out pointer moves.
    machine = TakeoverMachine()
    machine.setWorking(false, pointer: CGPoint(x: 100, y: 100))
    let before = (machine.inputs, machine.presses)
    _ = machine.feed(.tagged(CGPoint(x: 300, y: 300)), at: 1)
    expect(machine.inputs == before.0 && machine.presses == before.1, "own events never count")
    _ = machine.feed(.move(CGPoint(x: 305, y: 303)), at: 1.1)
    expect(machine.inputs == before.0, "a move within 12 pt does not count")
    _ = machine.feed(.key(125), at: 1.2)
    expect(machine.inputs == before.0 + 1 && machine.presses == before.1 + 1, "Down while planning counts")
    _ = machine.feed(.click, at: 1.3)
    _ = machine.feed(.scroll, at: 1.4)
    expect(machine.presses == before.1 + 3, "a click without a move and a wheel scroll count")
    _ = machine.feed(.move(CGPoint(x: 400, y: 400)), at: 1.5)
    expect(machine.inputs == before.0 + 4 && machine.presses == before.1 + 3, "a move counts, not as a press")
    _ = machine.gap(at: 1.6)
    expect(machine.inputs == before.0 + 5 && machine.presses == before.1 + 4, "a tap timeout counts as both")

    // Round 2, H2 "a tap gap pauses work in flight": the first timeout pauses like a key does,
    // and a running act reads `paused` before its next event.
    machine = TakeoverMachine()
    machine.setWorking(true, pointer: CGPoint(x: 100, y: 100))
    expect(machine.gap(at: 5) == [.takeover] && machine.paused, "the first tap gap pauses a working session")
    expect(machine.tick(at: 6) == nil && machine.tick(at: 6.6) == .idle, "and resumes only after 1.5 s quiet")
    // Round 2, H2 "quiet after input while thinking": input while not working starts the quiet interval.
    machine = TakeoverMachine()
    machine.setWorking(false, pointer: CGPoint(x: 100, y: 100))
    expect(machine.quiet(at: 1), "quiet with no input")
    _ = machine.feed(.key(0), at: 2)
    expect(!machine.quiet(at: 3) && machine.quiet(at: 3.6), "a key while thinking needs 1.5 s quiet before an act")
    _ = machine.gap(at: 4)
    expect(!machine.quiet(at: 5), "a tap gap while thinking too")
    machine.forgive()
    expect(machine.quiet(at: 4.1), "a typed request or Approve on the panel starts no quiet interval")
    _ = machine.feed(.panelClick, at: 5)
    let presses = machine.presses, inputs = machine.inputs
    machine.finishDictation()
    expect(machine.quiet(at: 5.3) && machine.presses == presses && machine.inputs == inputs,
           "Finish permits a fast final but keeps all observation and approval counters")
    _ = machine.feed(.panelClick, at: 5.5)
    _ = machine.feed(.panelDrag(CGPoint(x: 125, y: 100)), at: 5.6)
    machine.finishDictation()
    expect(machine.quiet(at: 5.7) && machine.inputs == inputs + 2, "motion inside Finish counts but does not delay a final")
    _ = machine.feed(.panelClick, at: 5.8)
    _ = machine.feed(.move(CGPoint(x: 300, y: 300)), at: 5.81)
    _ = machine.feed(.panelDrag(CGPoint(x: 125, y: 100)), at: 5.82)
    machine.finishDictation()
    expect(!machine.quiet(at: 5.9), "returning to Finish cannot forgive motion outside the companion")
    _ = machine.feed(.panelClick, at: 6)
    _ = machine.feed(.key(0), at: 6.01)
    machine.finishDictation()
    expect(!machine.quiet(at: 6.5), "Finish never forgives a newer key")
    _ = machine.feed(.click, at: 8)
    machine.finishDictation()
    expect(!machine.quiet(at: 8.5), "only a panel click qualifies as Finish")
    machine.setWorking(true, pointer: CGPoint(x: 100, y: 100))
    _ = machine.feed(.panelClick, at: 10)
    machine.finishDictation()
    expect(machine.paused && !machine.quiet(at: 10.5), "Finish cannot release takeover")
    machine.forgive()
    expect(machine.paused && !machine.quiet(at: 30), "forgiving never lifts a pause")
  }

  /// Review neon-39 finding 1: a waiter's callback may flush, wait again or stop; every waiter
  /// answers exactly once and a waiter added from a callback is kept.
  @available(macOS 14, *)
  static func captureReentry() {
    let capture = LiveCapture()
    var flushed = 0
    capture.latest(for: 1, wait: 0) { frame in
      flushed += 1
      expect(frame == nil, "an expired frame wait gets nothing")
      if flushed == 1 { capture.flush() }
    }
    expect(flushed == 1, "a frame wait whose callback flushes answers once")
    var outer = 0
    var inner = 0
    capture.latest(for: 1, wait: 0) { _ in
      outer += 1
      capture.latest(for: 1, wait: 60) { _ in inner += 1 }
    }
    expect(outer == 1 && inner == 0, "the added wait is still waiting")
    var change = 0
    capture.waitChange(after: 0, timeout: 0) { _, _ in
      change += 1
      if change == 1 { capture.flush() }
    }
    expect(change == 1, "a change wait whose callback flushes answers once")
    // With no frame a change wait is answered at once, so only the added frame wait is left.
    var stopping = 0
    capture.latest(for: 1, wait: 0) { _ in
      stopping += 1
      capture.stop()
    }
    expect(stopping == 1 && inner == 1, "a stop from a callback answers every other waiter once")
    capture.flush()
    expect(outer == 1 && inner == 1 && stopping == 1 && flushed == 1 && change == 1, "nothing answers twice")
  }

  static func capture() {
    if #available(macOS 14, *) { captureReentry() }
    // Finding 9: Stop between window listing and its callback starts nothing.
    var gate = CaptureGate()
    let first = gate.begin()
    expect(gate.isCurrent(first), "a fresh preparation is current")
    let second = gate.begin()
    expect(!gate.isCurrent(first) && gate.isCurrent(second), "a replaced preparation is not")
    gate.stop()
    expect(!gate.isCurrent(second) && gate.stopped, "after Stop no callback is current")
    expect(!gate.isCurrent(gate.begin()), "and nothing new prepares")

    // Finding 3: a protected app that starts mid-session changes the filter fingerprint.
    let safe: [(pid: pid_t, bundle: String, path: String?)] = [(40, "com.apple.Notes", "/System/Applications/Notes.app")]
    let before = AgentExclusions.make(apps: safe, own: [1, 2], root: "/Applications/Persi.app")
    let after = AgentExclusions.make(apps: safe + [(41, "com.1password.1password", "/Applications/1Password.app")],
                                     own: [1, 2], root: "/Applications/Persi.app")
    expect(before.pids == [1, 2] && after.pids == [1, 2, 41], "running protected apps are excluded by pid")
    expect(before != after, "a launch changes the exclusions")
    // The filter opts in the processes it checked, so a protected app that starts later is never in
    // a sample: only a process the filter included that is excluded now (a reused pid) ends it.
    expect(LiveCapture.stillValid(included: [40], under: after), "a protected launch outside the filter is harmless")
    expect(!LiveCapture.stillValid(included: [40, 41], under: after), "an included pid that is protected now is not")
    expect(!LiveCapture.affects(pid: 41, launched: true, included: [40])
      && LiveCapture.affects(pid: 40, launched: true, included: [40])
      && !LiveCapture.affects(pid: 40, launched: false, included: [40])
      && !LiveCapture.affects(pid: 40, launched: true, included: nil),
      "only a launch under a pid the running filter included rebuilds it")
    expect(AgentExclusions.insideProtectedBundle("/Applications/1Password.app/Contents/Library/LoginItems/H.app",
                                                 bundleID: { $0.lastPathComponent == "1Password.app" ? "com.1password.1password" : nil }),
           "a helper of a protected app that just started is excluded by its outer bundle")
    expect(!AgentExclusions.insideProtectedBundle("/Applications/Notes.app/Contents/MacOS/Notes",
                                                  bundleID: { _ in "com.apple.Notes" })
      && !AgentExclusions.insideProtectedBundle("/usr/bin/tool", bundleID: { _ in "com.1password.1password" }),
      "an ordinary bundle or a process outside any app is not")
    // Review neon-39 finding 7: a helper inside a protected bundle, with its own bundle id and the
    // main app not running, is protected wherever a protected app is.
    let reader: (URL) -> String? = { $0.lastPathComponent == "1Password.app" ? "com.1password.1password" : nil }
    let helperPath = "/Applications/1Password.app/Contents/Library/LoginItems/Quick.app"
    let withHelper = AgentExclusions.make(apps: safe + [(43, "com.example.quick-access", helperPath)],
                                          own: [1, 2], root: "/Applications/Persi.app", bundleID: reader)
    expect(withHelper.pids.contains(43) && withHelper.deniedRoots.contains("/Applications/1Password.app"),
           "a protected bundle's helper is excluded by pid and its outer bundle is a denied root")
    expect(!LiveCapture.stillValid(included: [40, 43], under: withHelper),
           "a filter that included a pid now used by a protected helper is no longer valid")
    expect(AgentExclusions.isProtected(bundle: "com.example.quick-access", url: URL(fileURLWithPath: helperPath),
                                       bundleID: reader)
      && !AgentExclusions.isProtected(bundle: "com.apple.Notes",
                                      url: URL(fileURLWithPath: "/System/Applications/Notes.app"), bundleID: reader),
      "the shared protected test reads the outer bundle")
    let host = AgentExclusions.make(apps: [(42, "x.helper", "/Applications/Persi.app/Contents/Helpers/H.app")],
                                    own: [1], root: "/Applications/Persi.app")
    expect(host.pids.contains(42), "the host family is excluded")

    // Second review C-01: a helper process inside a protected app's bundle goes with it, and a
    // process without a bundle URL is placed by its executable.
    let helper = AgentExclusions.make(
      apps: [(41, "com.1password.1password", "/Applications/1Password.app"),
             (43, "com.1password.browser-helper", "/Applications/1Password.app/Contents/Library/LoginItems/H.app")],
      own: [1], root: "/Applications/Persi.app")
    expect(helper.pids.contains(43), "a protected app's own helper is excluded")
    expect(helper.excludes(pid: 99, bundle: "x.unknown",
                           url: URL(fileURLWithPath: "/Applications/1Password.app/Contents/MacOS/agent")),
           "any process inside a protected bundle is excluded by path")
    expect(!helper.excludes(pid: 99, bundle: "x.unknown", url: URL(fileURLWithPath: "/Applications/1Password.app2/x")),
           "not a prefix match")
    expect(helper != AgentExclusions.make(apps: [(41, "com.1password.1password", "/Applications/1Password.app")],
                                          own: [1], root: "/Applications/Persi.app"),
           "a protected helper that starts rebuilds the filter")
    expect(AgentExclusions.location(bundle: nil, executable: "/Applications/Persi.app/Contents/MacOS/cli")?.path
      == "/Applications/Persi.app/Contents/MacOS/cli", "no bundle URL falls back to the executable path")
    expect(AgentExclusions.location(bundle: URL(fileURLWithPath: "/Applications/Notes.app"), executable: "/x")?.path
      == "/Applications/Notes.app", "a bundle URL wins")

    // Second review H-01: a frame that arrives while capture is withheld empties the cache, so an
    // `observe` right after never returns the screen as it was then.
    let image = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                          space: CGColorSpaceCreateDeviceRGB(),
                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!.makeImage()!
    let tiny = AgentDisplayMap(displayID: 1, origin: .zero, size: CGSize(width: 10, height: 10), frameWidth: 10,
                               frameHeight: 10)
    let context = CGContext(data: nil, width: 1280, height: 800, bitsPerComponent: 8, bytesPerRow: 1280,
                            space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
    context.setFillColor(gray: 0, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: 1280, height: 800))
    let dark = context.makeImage()!
    context.setFillColor(gray: 1, alpha: 1)
    context.fill(CGRect(x: 300, y: 800-216, width: 16, height: 16))
    let lit = context.makeImage()!
    let sampled = AgentFrame(image: dark, t: 100, map: tiny, view: CaptureView(pid: 10, windows: [81]), epoch: 5)
    expect(sampled.usable(in: sampled.view, epoch: 5, nowMs: 200)
      && !sampled.usable(in: sampled.view, epoch: 5, nowMs: 3000)
      && !sampled.usable(in: sampled.view, epoch: 6, nowMs: 200)
      && !sampled.usable(in: CaptureView(pid: 10, windows: [83]), epoch: 5, nowMs: 200)
      && !sampled.usable(in: nil, epoch: 5, nowMs: 200),
      "reject old, invalidated, mismatched and unknown views even after warm reads")
    var detail = FrameStore()
    // An idle sample confirms the kept frame only when it follows that very sample.
    var still = FrameStore()
    still.add(AgentFrame(image: dark, t: 100, map: tiny, view: CaptureView(pid: 10, windows: [81]), epoch: 0,
                         displayed: 7), grid: grid(10), admitted: true, epoch: 0)
    still.confirm(t: 900, lastComplete: 6, view: CaptureView(pid: 10, windows: [81]), epoch: 0)
    expect(still.newest?.t == 100, "an idle sample after a newer, unkept sample confirms nothing")
    still.confirm(t: 900, lastComplete: 7, view: CaptureView(pid: 10, windows: [82]), epoch: 0)
    expect(still.newest?.t == 100, "nor under another front view")
    still.confirm(t: 900, lastComplete: 7, view: CaptureView(pid: 10, windows: [81]), epoch: 1)
    expect(still.newest?.t == 100, "nor from another epoch")
    still.confirm(t: 900, lastComplete: 7, view: CaptureView(pid: 10, windows: [81]), epoch: 0)
    expect(still.newest?.t == 900, "a static screen keeps a fresh frame without a new stream")
    expect(!LiveCapture.reusable(nil, nowMs: 300, current: { _ in true })
      && !LiveCapture.reusable(sampled, nowMs: 1600, current: { _ in true })
      && !LiveCapture.reusable(sampled, nowMs: 300, current: { _ in false })
      && LiveCapture.reusable(sampled, nowMs: 300, current: { _ in true }),
      "a static screen with an empty, expired or invalid cache needs a fresh stream")
    expect(!LiveInput.beginsEffect(.keyDown, positioning: true)
      && !LiveInput.beginsEffect(.flagsChanged, positioning: false)
      && LiveInput.beginsEffect(.keyDown, positioning: false), "a chord starts proof at the main key")
    expect(!LiveInput.beginsEffect(.mouseMoved, positioning: true)
      && LiveInput.beginsEffect(.mouseMoved, positioning: false)
      && LiveInput.beginsEffect(.leftMouseDown, positioning: false)
      && LiveInput.beginsEffect(.scrollWheel, positioning: false),
      "click and scroll verification start after the positioning event")
    detail.add(AgentFrame(image: dark, t: 300, map: tiny), grid: grid(10), admitted: true, epoch: 0)
    detail.watch(AgentInk.point(x: 308, y: 208, label: nil).guideArea)
    detail.add(AgentFrame(image: lit, t: 400, map: tiny), grid: grid(10), admitted: true, epoch: 0)
    expect(detail.change(after: 310, epoch: 0) == .atTarget(400), "a 16px Guide target changes inside a quiet global cell")
    detail.watch(AgentInk.arrow(x1: 308, y1: 208, x2: 100, y2: 100).guideArea)
    detail.add(AgentFrame(image: dark, t: 500, map: tiny), grid: grid(10), admitted: true, epoch: 0)
    expect(detail.change(after: 410, epoch: 0) == .pending, "a change away from the arrow tip is not target evidence")
    detail.watch(nil, localOnly: true)
    detail.add(AgentFrame(image: lit, t: 600, map: tiny), grid: grid(200), admitted: true, epoch: 0)
    expect(detail.change(after: 550, epoch: 0) == .pending, "a global repaint never proves typing")
    expect(AgentMessages.reply(["id": 1, "op": "waitChange", "changed": true, "atTarget": true, "t": 400])
      && !AgentMessages.reply(["id": 1, "op": "waitChange", "changed": false, "atTarget": true, "t": 400]),
      "a target flag requires a changed sample")
    var store = FrameStore()
    store.add(AgentFrame(image: image, t: 1, map: tiny), grid: grid(10), admitted: true, epoch: store.epoch)
    expect(store.newest?.t == 1 && store.recent.count == 1, "an admitted frame is kept")
    store.add(AgentFrame(image: image, t: 2, map: tiny), grid: grid(10), admitted: false, epoch: store.epoch)
    expect(store.newest == nil && store.recent.isEmpty, "a withheld frame drops every cached frame")
    store.add(AgentFrame(image: image, t: 3, map: tiny), grid: grid(10), admitted: true, epoch: store.epoch)
    store.flush()
    expect(store.newest == nil && store.recent.isEmpty, "a withheld observe flushes the cache")
    store.add(AgentFrame(image: image, t: 3.5, map: tiny), grid: grid(10), admitted: true, epoch: nil)
    expect(store.newest == nil, "a sample with no epoch read is never kept")

    // Round 2, C3 "a transient protected app never survives in a cached frame": a password manager
    // opens and quits between looks. The running set is the same again, but the sample captured
    // while it was open carries the old epoch and is refused once continuity was lost.
    store = FrameStore()
    let captured = store.epoch
    store.add(AgentFrame(image: image, t: 4, map: tiny), grid: grid(10), admitted: true, epoch: captured)
    expect(store.newest?.t == 4, "a sample of the current epoch is kept")
    let lateSample = store.epoch
    store.invalidate()
    store.add(AgentFrame(image: image, t: 5, map: tiny), grid: grid(10), admitted: true, epoch: lateSample)
    expect(store.newest == nil && store.recent.isEmpty, "a sample captured before the change is never kept")
    store.add(AgentFrame(image: image, t: 6, map: tiny), grid: grid(10), admitted: true, epoch: store.epoch)
    expect(store.newest?.t == 6, "a fresh sample after the rebuild is")
    let opened = AgentExclusions.make(apps: safe + [(41, "com.1password.1password", "/Applications/1Password.app")],
                                      own: [1, 2], root: "/Applications/Persi.app")
    expect(before != opened && before == AgentExclusions.make(apps: safe, own: [1, 2], root: "/Applications/Persi.app"),
           "the set changes and changes back: equality alone cannot prove continuity")
    captureAdmission()
    changeWait()
    handsRequests()
  }

  /// Round 3, third pass, C3: `CaptureAdmission.decide` is the only rule that admits a sample.
  static func captureAdmission() {
    let front = CaptureView(pid: 10, windows: [81])
    func facts(_ start: UInt64, _ view: CaptureView? = CaptureView(pid: 10, windows: [81]), secure: Bool = false,
               epoch: Int = 3) -> CaptureFacts {
      CaptureFacts(start: start, end: start + 1, secure: secure, epoch: epoch, view: view)
    }
    let before = facts(100)
    let after = facts(300)
    expect(CaptureAdmission.decide(before: before, after: after, displayed: 200) == .admit,
           "the front view read before and after the sample, equal, with secure input off")
    expect(CaptureAdmission.decide(before: nil, after: after, displayed: 200) == .end,
           "no read before the sample: unknown")
    expect(CaptureAdmission.decide(before: facts(100, nil), after: after, displayed: 200) == .withhold,
           "no window list before: drop the cache")
    expect(CaptureAdmission.decide(before: before, after: facts(300, nil), displayed: 200) == .withhold,
           "no window list after: drop the cache")
    expect(CaptureAdmission.decide(before: before, after: after, displayed: nil) == .skip,
           "no display time: the sample cannot be placed between the reads")
    expect(CaptureAdmission.decide(before: before, after: after, displayed: 100) == .skip,
           "a sample shown while the 'before' read ran is not after it")
    expect(CaptureAdmission.decide(before: before, after: after, displayed: 300) == .skip,
           "a sample shown once the 'after' read began is not before it")
    expect(CaptureAdmission.decide(before: before, after: facts(300, epoch: 4), displayed: 200) == .skip,
           "an epoch ended between the reads")
    // The reads are judged in a run: the newest that ended before the sample was shown, so a main
    // queue that is late by more than one frame interval no longer skips every other sample.
    let run = [facts(100), facts(150), facts(250)]
    expect(CaptureAdmission.before(run, displayed: 200) == facts(150), "the newest read before the sample")
    expect(CaptureAdmission.before(run, displayed: 90) == facts(100), "the oldest when none ended before it")
    expect(CaptureAdmission.decide(before: CaptureAdmission.before(run, displayed: 90), after: after, displayed: 90)
      == .skip, "which still cannot place the sample")
    expect(CaptureAdmission.before(run, displayed: nil) == facts(250), "no display time: the newest read")
    let second = CaptureView(pid: 10, windows: [83])
    func row(_ id: UInt32, x: Int = 30, size: Int = 150, alpha: Double = 1) -> [String: Any] {
      [kCGWindowNumber as String: id, kCGWindowLayer as String: 0, kCGWindowAlpha as String: alpha,
       kCGWindowOwnerPID as String: pid_t(10),
       kCGWindowBounds as String: CGRect(x: x, y: 30, width: size, height: size).dictionaryRepresentation]
    }
    let display = CGRect(x: 0, y: 0, width: 1200, height: 900)
    let windows = CaptureOwners.view(pid: 10, rows: [row(90, size: 2), row(89, x: -400), row(88, alpha: 0),
      row(82), row(81)], display: display)
    expect(windows.windows == [82,81] && windows.matches(pid: 10, window: 81)
      && !windows.matches(pid: 10, window: 89) && !windows.matches(pid: 11, window: 81),
      "bind AX to an on-display window of this owner without guessing the first CG row")
    expect(windows != CaptureOwners.view(pid: 10, rows: [row(81),row(82)], display: display),
      "a reordered pair invalidates the old view")
    expect(CaptureAdmission.decide(before: facts(100, front), after: facts(300, second), displayed: 200) == .withhold,
           "invalidate when two windows of the same owner swap")
    expect(CaptureAdmission.decide(before: facts(100, front), after: facts(300, CaptureView(pid: 11, windows: [81])),
                                   displayed: 200) == .withhold, "invalidate when the front app changes")
    expect(!front.matches(pid: 10, window: 83) && !front.matches(pid: 11, window: nil),
           "reject a window or owner swap during encoding")
    expect(!LiveCapture.expired(now: 14, lease: 12, inputUntil: 62, busy: true)
      && LiveCapture.expired(now: 14, lease: 12, inputUntil: 62, busy: false)
      && LiveCapture.expired(now: 63, lease: 12, inputUntil: 62, busy: true),
      "only bounded in-flight input may outlive the idle lease")
    expect(CaptureAdmission.decide(before: facts(100, secure: true), after: after, displayed: 200) == .withhold,
           "secure input on before the sample")
    expect(CaptureAdmission.decide(before: before, after: facts(300, secure: true), displayed: 200) == .withhold,
           "secure input on after the sample")

    // observe tries again with a fresh stream while the miss may be transient, inside 5 s.
    expect(AgentObserveRetry.deadline(started: 10, now: 10) == 13.5
      && AgentObserveRetry.deadline(started: 10, now: 11.5) == 14, "3.5 s of tries, never past 4 s from the request")
    expect(AgentObserveRetry.again(now: 12, deadline: 13.5) && !AgentObserveRetry.again(now: 13.2, deadline: 13.5),
           "no try with too little time left for a stream to deliver")
    expect(AgentObserveRetry.frameWait(now: 10, deadline: 13.5) == 1.2
      && AgentObserveRetry.frameWait(now: 13.4, deadline: 13.5) == 0.2, "a frame wait bounded by the deadline")
    expect(AgentObserveRetry.prepareWithin(now: 10, deadline: 13.5) == LiveCapture.prepareDeadline
      && AgentObserveRetry.prepareWithin(now: 12.5, deadline: 13.5) == 1, "a preparation bounded by the deadline")
  }

  /// The owner's first real test: never ask to switch apps or click a window, open pages, and
  /// understand requests about Persi's own words.
  static func handsRequests() {
    // observe "yield": Persi or, with "any", a protected app in front.
    let plain = AgentWire.parseRequest(#"{"id":1,"op":"observe","elements":true}"#)
    let yielding = AgentWire.parseRequest(#"{"id":2,"op":"observe","elements":false,"yield":"persi"}"#)
    if case .observe(let elements, let scope)? = plain?.body { expect(elements && scope == nil, "observe without yield") }
    else { expect(false, "observe without yield parses") }
    if case .observe(_, let scope)? = yielding?.body { expect(scope == .persi, "observe with yield") }
    else { expect(false, "observe with yield parses") }
    expect(AgentWire.parseRequest(#"{"id":3,"op":"observe","elements":true,"yield":"never"}"#) == nil,
           "an unknown yield is refused")
    expect(AgentYieldRules.yields(reason: "persi_front", scope: .persi)
      && !AgentYieldRules.yields(reason: "persi_front", scope: nil)
      && !AgentYieldRules.yields(reason: "denied_app", scope: .persi)
      && AgentYieldRules.yields(reason: "denied_app", scope: .any)
      && !AgentYieldRules.yields(reason: "secure_input", scope: .any)
      && !AgentYieldRules.yields(reason: "locked", scope: .any), "yield only from Persi or a protected app")
    typealias C = AgentYieldRules.Candidate
    let apps: [pid_t: C] = [
      1: C(bundle: "com.specweave.studio", host: true, regular: true),
      2: C(bundle: "com.1password.1password", host: false, regular: true),
      3: C(bundle: "com.google.Chrome", host: false, regular: true),
      4: C(bundle: "com.apple.Notes", host: false, regular: true),
      5: C(bundle: "com.example.agent", host: false, regular: false),
    ]
    expect(AgentYieldRules.target(recent: [1, 2, 4, 3], windowOrder: [1, 3, 4, 2, 5], candidates: apps, finder: 9) == 4,
           "the most recently used ordinary app, skipping Persi and protected apps")
    expect(AgentYieldRules.target(recent: [1, 5, 7], windowOrder: [2, 3, 4], candidates: apps, finder: 9) == 3,
           "else the front window of an ordinary app")
    expect(AgentYieldRules.target(recent: [4], windowOrder: [3], candidates: apps, finder: 9) == 3,
           "a recent app needs a window on screen")
    var withQuick = apps
    withQuick[6] = C(bundle: "com.example.quick-access", host: false, regular: true, protected: true)
    expect(AgentYieldRules.target(recent: [6, 4], windowOrder: [6, 4], candidates: withQuick, finder: 9) == 4,
           "a regular helper inside a protected bundle is never brought forward")
    expect(AgentYieldRules.target(recent: [1, 2], windowOrder: [1, 2, 5], candidates: apps, finder: 9) == 9
      && AgentYieldRules.target(recent: [], windowOrder: [], candidates: apps, finder: nil) == nil, "else Finder")
    // Review neon-39 finding 6: Stop, a cancel or a takeover during the wait ends it at once; the
    // Launch Services reopen at 300 ms never runs after that.
    expect(AgentYieldRules.step(alive: true, inFront: false, now: 10.3, until: 11.5, terminated: false, reopened: false)
      == .reopen && AgentYieldRules.step(alive: true, inFront: true, now: 10.1, until: 11.5, terminated: false,
                                         reopened: false) == .finish(true),
      "a live yield reopens at 300 ms and finishes once the app is in front")
    expect(AgentYieldRules.step(alive: false, inFront: false, now: 10.3, until: 11.5, terminated: false,
                                reopened: false) == .finish(false)
      && AgentYieldRules.step(alive: false, inFront: true, now: 10.1, until: 11.5, terminated: false,
                              reopened: false) == .finish(false),
      "a yield that is no longer pending activates nothing and never reports success")
    var recent = AgentRecentApps()
    for pid: pid_t in [3, 4, 3, 7] { recent.activated(pid) }
    expect(recent.pids == [7, 3, 4], "newest first, each once")
    for pid in 100..<140 { recent.activated(pid_t(pid)) }
    expect(recent.pids.count == 32 && recent.pids.first == 139, "bounded")
    let frame: AgentJSONObject = ["id": 1, "op": "observe", "obs": "o1", "frame": ["jpeg": "AAAA", "width": 1, "height": 1],
                                  "t": 1, "cursor": NSNull(), "app": ["name": "Notes", "bundleId": "com.apple.Notes", "pid": 5],
                                  "window": NSNull(), "focused": NSNull(), "elements": [] as [Any]]
    expect(AgentMessages.reply(frame), "a frame without yieldedFrom")
    expect(AgentMessages.reply(frame.merging(["yieldedFrom": "Persi"]) { $1 }), "a frame after yielding")
    expect(!AgentMessages.reply(frame.merging(["yieldedFrom": String(repeating: "x", count: 201)]) { $1 })
      && !AgentMessages.reply(frame.merging(["yieldedFrom": 3]) { $1 }), "yieldedFrom is a short name")

    // The display of the front window, not the pointer's, when they differ.
    let left = AgentDisplayMap(displayID: 1, origin: .zero, size: CGSize(width: 1440, height: 900), backing: 2)
    let right = AgentDisplayMap(displayID: 2, origin: CGPoint(x: 1440, y: 0), size: CGSize(width: 1920, height: 1080),
                                backing: 1)
    let displays = [left, right]
    expect(AgentDisplays.choose(pointer: left, displays: displays, window: CGRect(x: 1600, y: 100, width: 800, height: 600))
      == right, "a window on the other display is observed there")
    expect(AgentDisplays.choose(pointer: left, displays: displays, window: CGRect(x: 100, y: 100, width: 800, height: 600))
      == left, "a window on the pointer's display stays there")
    expect(AgentDisplays.choose(pointer: left, displays: displays, window: CGRect(x: 1000, y: 100, width: 800, height: 600))
      == left, "a window across both goes where more of it is, the pointer's display on a tie or more")
    expect(AgentDisplays.choose(pointer: left, displays: displays, window: nil) == left
      && AgentDisplays.choose(pointer: left, displays: displays, window: CGRect(x: 9000, y: 0, width: 100, height: 100))
      == left, "no window or one off every display: the pointer's display")
    expect(right.frame(fromAppKit: CGPoint(x: 100, y: 100), primaryHeight: 900) == nil,
           "a pointer on another display maps to no cursor")

    // visit: the same rule as isVisitUrl.
    for url in ["https://www.linkedin.com/", "https://example.com", "https://docs.example.co.uk/guide/start",
                "HTTPS://Example.COM/a-b_c~d", "https://xn--bcher-kva.example/"] {
      expect(AgentVisit.isURL(url), "visit accepts \(url)")
    }
    for url in ["http://example.com/", "https://localhost/", "https://printer.local/", "https://10.0.0.1/",
                "https://8.8.8.8/", "https://[::1]/", "https://user:pw@example.com/", "https://user@example.com/",
                "https://example.com:8443/", "https://example.com/?q=1", "https://example.com/#top", "https://example/",
                "https://example.com./", "https://exa%6dple.com/", "https://metadata.google.internal/",
                "https://a.localhost/", "https://example.com/a b", "https://bücher.example/", "file:///etc/passwd",
                "javascript:alert(1)", "https://example.com\\@evil.com/", "",
                "https://example.com/" + String(repeating: "a", count: 181)] {
      expect(!AgentVisit.isURL(url), "visit refuses \(url)")
    }
    expect(AgentVisit.isURL("https://example.com/" + String(repeating: "a", count: 180)), "200 characters is the limit")
    expect(AgentCommand.read(["verb": "visit", "url": "https://www.linkedin.com/", "app": "Google Chrome"])
      == .visit(url: "https://www.linkedin.com/", app: "Google Chrome")
      && AgentCommand.read(["verb": "visit", "url": "https://www.linkedin.com/", "app": NSNull()])
      == .visit(url: "https://www.linkedin.com/", app: nil), "visit with a browser or the default one")
    expect(AgentCommand.read(["verb": "visit", "url": "https://www.linkedin.com/"]) == nil
      && AgentCommand.read(["verb": "visit", "url": "http://www.linkedin.com/", "app": NSNull()]) == nil
      && AgentCommand.read(["verb": "visit", "url": "https://www.linkedin.com/", "app": ""]) == nil
      && AgentCommand.read(["verb": "visit", "url": "https://www.linkedin.com/", "app": NSNull(), "x": 1]) == nil,
      "visit needs an allowed address and an app or null, nothing else")
    let visit = AgentCommand.visit(url: "https://www.linkedin.com/", app: nil)
    expect(AgentCommand.read(visit.json) == visit, "visit round trips")
    expect(AgentVisit.host("https://www.LinkedIn.com/feed") == "linkedin.com", "the step names the site")
    expect(AgentRules.nextFocus(visit, outcome: "done") == .unknown, "a new tab moves focus")

    // Requests about Persi's own words.
    let bigger: [(String, ReplyAdjustment)] = [
      ("make the text bigger that you produce", .text(true)), ("Make your text larger.", .text(true)),
      ("Increase the font size", .text(true)), ("I can't read this, make it bigger", .text(true)),
      ("I can\u{2019}t read this. Make it bigger!", .text(true)), ("Text is too small", .text(true)),
      ("the text is too small", .text(true)), ("Bigger text please", .text(true)),
      ("make the letters smaller", .text(false)), ("decrease the font size", .text(false)),
      ("make the text much bigger", .text(true, steps: 2)), ("make your text a lot smaller", .text(false, steps: 2)),
      ("Could you make the text bigger?", .text(true)), ("make the reply text bigger", .text(true)),
    ]
    for (words, change) in bigger {
      for reply in [true, false] {
        expect(ReplyAdjustment.parse(words, hasReply: reply) == change, "Persi's text: \(words)")
        expect(ReplyAdjustment.mayAdjust(words, hasReply: reply), "a partial of it waits: \(words)")
      }
    }
    for words in ["make the text in this document bigger", "type make it bigger", "make the text on this page bigger",
                  "increase the font size in Word", "make the text bigger and click send", "make the text",
                  "make the text bigger smaller", "make the Safari text bigger", "select the text and make it bigger",
                  "make it bigger", "I can't read this"] {
      expect(ReplyAdjustment.textChange(words, hasReply: true) == nil, "left to the planner: \(words)")
    }
    expect(ReplyAdjustment.parse("make it bigger", hasReply: true) == .scale(true), "a short resize still scales the reply")
    var placement = CompanionPlacement()
    _ = ReplyAdjustment.text(true, steps: 2).apply(to: &placement)
    expect(placement.font == 1.3, "much bigger is two sizes")
    for _ in 0..<5 { _ = ReplyAdjustment.text(true).apply(to: &placement) }
    expect(placement.font == 1.75 && CompanionPlacement(placement.values).font == 1.75,
           "the largest text size is kept and saved")
  }

  /// R3-1 and R3-2 as `FrameStore` decides them: an ended epoch answers a change wait "lost".
  static func changeWait() {
    let image = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                          space: CGColorSpaceCreateDeviceRGB(),
                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!.makeImage()!
    let tiny = AgentDisplayMap(displayID: 1, origin: .zero, size: CGSize(width: 10, height: 10), frameWidth: 10,
                               frameHeight: 10)
    var store = FrameStore()
    store.add(AgentFrame(image: image, t: 1, map: tiny), grid: grid(10), admitted: true, epoch: store.epoch)
    let started = store.epoch
    expect(store.change(after: 1, epoch: started) == .pending, "no change yet")
    store.add(AgentFrame(image: image, t: 2, map: tiny), grid: grid(200), admitted: true, epoch: store.epoch)
    expect(store.change(after: 1, epoch: started) == .changed(2), "a change after the base frame")
    // A new app's first window ends the epoch before its frame is compared.
    store.invalidate()
    store.add(AgentFrame(image: image, t: 3, map: tiny), grid: grid(200), admitted: true, epoch: store.epoch)
    expect(store.change(after: 1, epoch: started) == .lost, "an invalidation is never 'no change'")
    expect(store.change(after: 2.5, epoch: store.epoch) == .lost,
           "no base frame at or before the wait in this epoch: lost, never compared with a later frame")
    expect(AgentRules.waitChangeReply(.lost, t: 5)["lost"] as? Bool == true
      && AgentRules.waitChangeReply(.lost, t: 5)["changed"] as? Bool == false, "lost goes on the wire")
    expect(AgentRules.waitChangeReply(.pending, t: 5)["lost"] == nil, "a plain timeout has no lost flag")
    expect(AgentMessages.reply(["id": 1, "op": "waitChange", "changed": false, "t": 5, "lost": true]),
           "the lost reply is valid")
    expect(!AgentMessages.reply(["id": 1, "op": "waitChange", "changed": true, "t": 5, "lost": true]),
           "a change is never also lost")
    // R3-2: a generation that ends during startup is never current again.
    var gate = CaptureGate()
    let generation = gate.begin()
    gate.supersede()
    expect(!gate.isCurrent(generation) && !gate.stopped, "an invalidation supersedes the starting stream")
    let fresh = gate.begin()
    expect(gate.isCurrent(fresh), "and a fresh preparation may follow")
  }

  /// Round 3, third pass, H12: no text is read from a secure or unreadable element, or from any
  /// element on a walk that meets one.
  static func secureNames() {
    expect(LiveElements.isOpen(role: "AXStaticText", subrole: .absent), "plain text is open")
    expect(!LiveElements.isOpen(role: nil, subrole: .absent), "a missing role is secure")
    expect(!LiveElements.isOpen(role: "AXStaticText", subrole: .unknown), "an unreadable subrole is secure")
    expect(!LiveElements.isOpen(role: "AXTextField", subrole: .value(kAXSecureTextFieldSubrole as CFString)),
           "a secure field")
    expect(!LiveElements.isOpen(role: "AXTextField", subrole: .value(NSNumber(value: 1))), "a subrole of the wrong type")

    // A tree of (role or nil for unreadable, text, children or nil for an unreadable list).
    final class Node {
      let role: String?
      let text: String
      let kids: [Node]?
      init(_ role: String?, _ text: String = "", _ kids: [Node]? = []) {
        self.role = role
        self.text = text
        self.kids = kids
      }
    }
    var reads: [String] = []
    func label(_ root: Node) -> String {
      reads = []
      return LiveElements.labelWalk(root, children: { $0.kids }, open: { node in
        node.role.flatMap { $0 == "AXSecure" ? nil : $0 }
      }, text: { node, _ in
        reads.append(node.text)
        return node.text
      })
    }
    let icons = Array(repeating: Node("AXImage", " "), count: 4)
    let nested = Node("AXGroup", "", [Node("AXGroup", "", [Node("AXGroup", "", [Node("AXStaticText", "Save as")])])])
    expect(label(Node("AXButton", "", icons + [nested])) == "Save as", "decorative images cannot hide a deep label")
    let plain = Node("AXButton", "", [Node("AXStaticText", "Delete"), Node("AXGroup", "", [Node("AXStaticText", "account")])])
    expect(label(plain) == "Delete account", "a control takes the labels inside it")
    // The reviewer's case: an unnamed button holds a secure field with a static text inside it.
    let secret = Node("AXButton", "", [Node("AXSecure", "", [Node("AXStaticText", "hunter2")])])
    expect(label(secret) == "" && reads.isEmpty, "nothing below a secure field is read")
    let beside = Node("AXButton", "", [Node("AXStaticText", "Show"), Node("AXSecure", "", [Node("AXStaticText", "hunter2")])])
    expect(label(beside) == "", "a label beside a secure field is withheld with it")
    let unreadable = Node("AXButton", "", [Node(nil, "", [Node("AXStaticText", "hunter2")])])
    expect(label(unreadable) == "" && reads.isEmpty, "an unreadable element counts as secure")
    let hiddenList = Node("AXButton", "", [Node("AXGroup", "", nil)])
    expect(label(hiddenList) == "", "a child list that cannot be read withholds the label")
    expect(label(Node("AXButton", "", nil)) == "", "so does an unreadable list at the top")
    expect(LiveElements.labelWalk(plain, children: { $0.kids }, open: { $0.role }, text: { node, _ in node.text },
                                  expired: { true }) == "", "the AX deadline withholds the label")

    // Hit facts: a chain with any secure or unreadable element reads no names at all.
    let open = AgentHitFacts(roleControl: true, pressable: true, secure: false, isTarget: true)
    let hidden = AgentHitFacts(roleControl: false, pressable: false, secure: true, isTarget: false)
    var named = 0
    let withSecure = LiveElements.namedChain([open, hidden]) { _ in named += 1; return "Send" }
    expect(named == 0 && withSecure.allSatisfy { $0.name.isEmpty }, "no name read on a chain with a secure element")
    let clear = LiveElements.namedChain([open]) { _ in "Send" }
    expect(clear.first?.name == "Send", "an open chain is named")
    expect(AgentRules.elementClickPath([open, hidden]) == "secure_field", "and the click is refused")
  }

  /// Round 3, R3-3: typing is costed as the desktop costs it and bounded before anything posts.
  static func typing(_ folder: String) {
    let limits = source(folder, "limits.ts")
    func sum(_ name: String) -> Int? {
      guard let start = declaration(limits, name),
            let equals = limits.range(of: "= ", range: start.upperBound..<limits.endIndex),
            let end = limits.range(of: ";", range: equals.upperBound..<limits.endIndex) else { return nil }
      let parts = limits[equals.upperBound..<end.lowerBound].replacingOccurrences(of: "_", with: "")
        .split(separator: "+").map { Int($0.trimmingCharacters(in: .whitespaces)) }
      return parts.contains(where: { $0 == nil }) ? nil : parts.compactMap { $0 }.reduce(0, +)
    }
    expect(sum("LIVE_AGENT_TYPING_RUN_UNITS") == AgentTyping.runUnits, "run units mirror")
    expect(sum("LIVE_AGENT_TYPING_RUN_MS") == AgentTyping.runMs, "run time mirror")
    expect(sum("LIVE_AGENT_TYPING_BREAK_MS") == AgentTyping.breakMs, "line break time mirror")
    expect(sum("LIVE_AGENT_TYPING_TAIL_MS") == AgentTyping.tailMs, "tail mirror")
    expect(sum("LIVE_AGENT_MAX_TYPING_MS") == AgentTyping.maxTypingMs, "typing bound mirror")
    expect(limits.contains("ms += sent ? LIVE_AGENT_TYPING_RUN_MS : \(AgentTyping.firstRunMs);"),
           "the first run costs the same on both sides")

    expect(AgentTyping.plan("hello") == [.run("hello")], "one short run")
    expect(AgentTyping.plan(String(repeating: "a", count: 20)) == [.run(String(repeating: "a", count: 16)), .run("aaaa")],
           "runs of 16 units")
    expect(AgentTyping.plan("hi\nthere") == [.run("hi"), .returnKey, .run("there")], "a line break is its own key")
    expect(AgentTyping.budgetMs(AgentTyping.plan("hello")) == 508 + 400, "one run: its events and the tail")
    expect(AgentTyping.budgetMs(AgentTyping.plan("hi\nthere")) == 508 + 1680 + 968 + 400, "as typingBudgetMs counts it")
    // The reviewer's input: 200 graphemes of "a" with eight combining accents, 9 units each.
    let heavy = String(repeating: "a" + String(repeating: "\u{301}", count: 8), count: 200)
    let heavyPlan = AgentTyping.plan(heavy)
    expect(heavyPlan.count == 200, "two such graphemes never share a run")
    expect(AgentTyping.admit(heavyPlan) == AgentTyping.tooLongReason, "refused before any event")
    expect(AgentTyping.admit(AgentTyping.plan(String(repeating: "a", count: 900))) == nil,
           "ordinary text within the bound types")
    expect(AgentTyping.admit(AgentTyping.plan(String(repeating: "a", count: 2000))) == AgentTyping.tooLongReason,
           "2000 plain characters pass the 60 s worst case")
    // fixtures.json rows: the same text costs the same on both sides (limits.ts typingBudgetMs).
    if let data = FileManager.default.contents(atPath: folder + "/fixtures.json"),
       let fixtures = try? JSONSerialization.jsonObject(with: data) as? AgentJSONObject,
       let rows = (fixtures["typingBudget"] as? AgentJSONObject)?["rows"] as? [AgentJSONObject] {
      expect(rows.count >= 8, "fixtures.json has typingBudget rows")
      for row in rows {
        let name = row["name"] as? String ?? "?"
        let text = row["text"] as? String
          ?? String(repeating: row["repeat"] as? String ?? "", count: row["times"] as? Int ?? 0)
        let rowPlan = AgentTyping.plan(text)
        expect(AgentTyping.budgetMs(rowPlan) == row["ms"] as? Int, "typing budget: \(name)")
        expect((AgentTyping.admit(rowPlan) != nil) == (row["refused"] as? Bool), "typing bound: \(name)")
      }
    } else {
      expect(false, "fixtures.json typingBudget is readable")
    }
    let plan = AgentTyping.plan(String(repeating: "a", count: 40))
    let loopMs = Double(AgentTyping.budgetMs(plan) - AgentTyping.tailMs)
    expect(!AgentTyping.overdue(elapsed: loopMs / 1000, plan: plan)
      && AgentTyping.overdue(elapsed: loopMs / 1000 + 0.001, plan: plan),
           "the loop stops once the plan's worst case is spent, before the tail")
  }

  static func speech() {
    expect(AgentWire.parseRequest(#"{"id":7,"op":"permissions","action":"voiceCheck","name":"microphone"}"#) != nil,
           "only an explicit mic check can request voice practice")
    expect(AgentWire.parseRequest(#"{"id":7,"op":"permissions","action":"voiceCheck","name":"screen"}"#) == nil,
           "screen permission cannot request voice practice")
    expect(AgentWire.parseRequest(#"{"id":7,"op":"permissions","action":"voiceCheck","name":"microphone","sample":"SUQz"}"#) != nil, "bounded practice sample")
    expect(AgentWire.parseRequest(#"{"id":7,"op":"permissions","action":"request","name":"microphone","sample":"SUQz"}"#) == nil, "no audio for permissions")
    expect(AgentWire.parseRequest(#"{"id":7,"op":"permissions","action":"voiceCheck","name":"microphone","sample":"!"}"#) == nil, "invalid practice audio")
    expect(AgentWire.parseRequest(#"{"id":7,"op":"permissions","action":"voiceCheck","name":"microphone","inline":"silent"}"#) != nil, "explicit inline mic")
    expect(AgentWire.parseRequest(#"{"id":7,"op":"permissions","action":"check","inline":"silent"}"#) == nil, "no listening on passive reads")
    expect(AgentWire.parseRequest(#"{"id":7,"op":"permissions","action":"voiceCheck","name":"microphone","inline":"silent","sample":"SUQz"}"#) == nil, "quiet practice cannot play a sample")
    expect(AgentVoiceCheck.scene("Make it sunset!") == "sunset" && AgentVoiceCheck.scene("Please make it night") == "night" && AgentVoiceCheck.scene("Daytime") == "day", "spoken scenes")
    expect(AgentVoiceCheck.scene("Don't make it sunset") == "heard" && AgentVoiceCheck.scene("...") == "missed", "no command on negation or silence")
    expect(AgentVoiceCheck.meter(-82) == 0 && AgentVoiceCheck.meter(-5) == 100 && AgentVoiceCheck.meter(.nan) == 0, "finite bounded meter")
    expect(AgentMessages.event(["event":"practice", "signal":"sunset"]) && !AgentMessages.event(["event":"practice", "signal":"private words"]), "closed practice vocabulary")
    expect(AgentVoiceCheck.answer("Find thirty minutes for us").contains("Nothing was scheduled"), "calendar practice is simulated")
    expect(AgentVoiceCheck.answer("Find 30 minutes for us.") == AgentVoiceCheck.answer("Find thirty minutes for us") &&
           !AgentVoiceCheck.answer("Find 90 minutes for us").contains("Everyone is free"), "only the sample duration matches")
    expect(AgentVoiceCheck.answer("Can you hear me?").hasPrefix("Yes"), "a real final gets an audible answer")
    expect(AgentVoiceCheck.answer("").contains("try again"), "no false positive for an empty final")
    expect(AgentVoiceCheck.answer("How do I stop?").contains("square"), "teaches Stop")
    expect(AgentVoiceCheck.answer("Did you hear LinkedIn?").contains("LinkedIn") &&
           !AgentVoiceCheck.answer("Did you hear Lincoln?").contains("LinkedIn"), "no silent name correction")
    expect(!AgentVoiceCheck.answer("private sample").contains("private"), "never read unknown words out loud")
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
    let quietFrom = t - 0.4
    feed(-62, 0.2)
    expect(events.count == 2 && !endpoint.speaking, "about 0.5 s of silence ends the utterance")
    if case .end(let at) = events.last, let until = endpoint.spokeUntil {
      expect(abs(until - quietFrom) < 0.03 && at - until >= SpeechEndpoint.silence - 1e-9,
             "the end of speech is where the sound stopped, before the silence wait")
    } else { expect(false, "the end of speech is recorded") }
    // Finding 18: 50 s of speech replaces the recognition task but never ends the utterance.
    let ended = events.count
    feed(-20, 51)
    expect(events.count == ended + 2, "one start and one rollover")
    if case .rollover = events.last {} else { expect(false, "speech longer than 50 s rolls over") }
    expect(endpoint.speaking, "still speaking after a rollover")
    feed(-62, 0.6)
    if case .end = events.last {} else { expect(false, "the true endpoint ends it") }

    // Order A: the first segment's final arrives before the second segment's first partial.
    var log = SpeechUtterances()
    expect(log.speechStarted() == [.startSegment(1)], "speech starts segment 1")
    expect(log.result(1, text: "open the", isFinal: false) == [.partial(utterance: 1, revision: 1, text: "open the")],
           "a partial")
    expect(log.rollover() == [.endSegment(1), .startSegment(2)], "a rollover swaps segments in one utterance")
    expect(log.result(1, text: "open the report", isFinal: true)
      == [.partial(utterance: 1, revision: 2, text: "open the report")], "a segment final is not the final")
    expect(log.result(2, text: "and print it", isFinal: false)
      == [.partial(utterance: 1, revision: 3, text: "open the report and print it")], "partials stitch")
    expect(log.speechEnded() == [.endSegment(2)], "nothing final until every segment ends")
    expect(log.result(2, text: "and print it", isFinal: true)
      == [.final(utterance: 1, revision: 3, text: "open the report and print it")], "one final at the endpoint")
    expect(log.isEmpty, "the utterance is closed")

    // Order B: the second segment's partial arrives before the first segment's final.
    log = SpeechUtterances()
    _ = log.speechStarted()
    _ = log.result(1, text: "delete the", isFinal: false)
    _ = log.rollover()
    expect(log.result(2, text: "draft", isFinal: false)
      == [.partial(utterance: 1, revision: 2, text: "delete the draft")], "the earlier words stay")
    expect(log.result(1, text: "delete the old", isFinal: true)
      == [.partial(utterance: 1, revision: 3, text: "delete the old draft")], "a late segment final revises")
    _ = log.speechEnded()
    expect(log.result(2, text: "draft", isFinal: true) == [.final(utterance: 1, revision: 3, text: "delete the old draft")],
           "one final with every word")

    // An early recognizer final while still speaking keeps listening under the same utterance.
    log = SpeechUtterances()
    _ = log.speechStarted()
    expect(log.result(1, text: "send", isFinal: true) == [.partial(utterance: 1, revision: 1, text: "send"),
                                                          .startSegment(2)], "early final restarts")
    expect(log.liveSegment == 2, "audio goes to the new segment")
    _ = log.result(2, text: "it tomorrow", isFinal: false)
    _ = log.speechEnded()
    expect(log.result(2, text: "it tomorrow", isFinal: true)
      == [.final(utterance: 1, revision: 2, text: "send it tomorrow")], "no mid-sentence final")

    // A segment that fails after it heard words makes the utterance a cancel.
    log = SpeechUtterances()
    _ = log.speechStarted()
    _ = log.result(1, text: "pay the", isFinal: false)
    expect(log.failed(1).isEmpty, "a failure after words starts nothing")
    expect(log.speechEnded() == [.final(utterance: 1, revision: 1, text: "")], "and ends as a cancel")
    // A segment that never answers expires to a cancel.
    log = SpeechUtterances()
    _ = log.speechStarted()
    _ = log.result(1, text: "hello", isFinal: false)
    _ = log.speechEnded()
    expect(log.expire(1) == [.cancelSegment(1), .final(utterance: 1, revision: 1, text: "")], "a silent segment expires")
    expect(log.expire(1).isEmpty, "only once")

    // Round 2, H9 "an empty final never authorizes a partial": a partial then an empty final.
    log = SpeechUtterances()
    _ = log.speechStarted()
    _ = log.result(1, text: "scroll down", isFinal: false)
    _ = log.speechEnded()
    expect(log.result(1, text: "", isFinal: true) == [.final(utterance: 1, revision: 1, text: "")],
           "an empty final after words is a cancel")
    // A later segment that fails before words still cancels the words before it.
    log = SpeechUtterances()
    _ = log.speechStarted()
    _ = log.result(1, text: "press space", isFinal: false)
    _ = log.rollover()
    _ = log.result(1, text: "press space", isFinal: true)
    expect(log.failed(2).isEmpty, "a failed second segment starts nothing")
    expect(log.speechEnded() == [.final(utterance: 1, revision: 1, text: "")],
           "and the utterance ends as a cancel, never as the first segment's words")
    // A recognizer revision to nothing drops the words it had.
    log = SpeechUtterances()
    _ = log.speechStarted()
    _ = log.result(1, text: "send", isFinal: false)
    _ = log.result(1, text: "", isFinal: false)
    _ = log.speechEnded()
    expect(log.result(1, text: "", isFinal: true).last == .final(utterance: 1, revision: 1, text: ""),
           "a partial revised to nothing is not acted on")
    // Round 3, H9: an empty partial in a later segment never hides the words it heard.
    log = SpeechUtterances()
    _ = log.speechStarted()
    _ = log.result(1, text: "click Archive", isFinal: false)
    _ = log.rollover()
    _ = log.result(1, text: "click Archive", isFinal: true)
    _ = log.result(2, text: "no the second one", isFinal: false)
    _ = log.result(2, text: "", isFinal: false)
    _ = log.speechEnded()
    let lost = log.result(2, text: "", isFinal: true).last
    if case let .final(utterance, _, text)? = lost {
      expect(utterance == 1 && text.isEmpty, "words heard in a later segment and then lost make the utterance a cancel")
    } else {
      expect(false, "the utterance ends with one final")
    }

    // Finding 19: a replaced line's late callback never resumes listening during the new one.
    var turns = VoiceTurns()
    let a = turns.begin()
    let b = turns.begin()
    expect(a.displaced == nil && b.displaced == a.token, "the second line displaces the first")
    expect(!turns.finish(a.token), "the first line's cancel is ignored")
    expect(turns.current == b.token, "the second line is still speaking")
    expect(turns.finish(b.token) && turns.current == nil, "its own finish ends speaking")
    expect(!turns.finish(b.token), "once")

    var noisy = SpeechEndpoint()
    var time = 0.0
    while time < 2 {
      _ = noisy.feed(-40, at: time)
      time += 0.02
    }
    expect(noisy.threshold > -30 && !noisy.speaking, "the threshold adapts to a loud room")

    // A mic gate can close during calibration, then leave a fan above the old
    // absolute threshold after the speaker stops. Do not join two requests.
    var room = SpeechEndpoint()
    var audio = 0.0
    var starts = 0, ends = 0
    func frames(_ level: Float, _ count: Int) {
      for _ in 0..<count {
        switch room.feed(level, at: audio) {
        case .start: starts += 1
        case .end: ends += 1
        default: break
        }
        audio += 0.02
      }
    }
    frames(-100, 25)
    frames(-19, 20)
    frames(-37, 35)
    frames(-49, 20)
    expect(starts == 1 && ends == 0, "a quieter word and a short pause keep the same utterance")
    frames(-43, 1)
    frames(-49, 7)
    expect(ends == 1, "a single near-threshold noise frame does not restart the pause")
    frames(-49, 37)
    expect(starts == 1 && ends == 1, "a sustained drop to new room noise ends speech exactly once")
    frames(-21, 18)
    frames(-49, 40)
    expect(starts == 2 && ends == 2, "the next command stands on its own after a change in noise")
    room.reset()
    frames(-80, 30)
    frames(-40, 20)
    frames(-48, 35)
    expect(starts == 3 && ends == 2, "a previous loud speaker never cuts off quiet dictation")

    var coarse = SpeechEndpoint()
    for (i, level) in [Float]([-65, -65, -65, -65, -19, -19, -19, -49, -49, -43, -49, -49, -49, -49]).enumerated() {
      _ = coarse.feed(level, at: Double(i) / 10)
    }
    expect(!coarse.speaking && coarse.spokeUntil == 0.7,
           "one near-threshold 100 ms mic buffer does not swallow the speech endpoint")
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
    for item in [point, mark, circle, arrow].compactMap({ $0 }) {
      let duration = InkGeometry.duration(item, reduceMotion: false)
      expect(duration > 0 && duration <= 0.3, "a short stroke for each mark")
      expect(InkGeometry.duration(item, reduceMotion: true) == 0, "Reduce Motion shows the final mark immediately")
    }
    expect(ReplyAdjustment.parse("Could you make it bigger?", hasReply: true) == .scale(true),
           "a visible answer gives a short resize command its context")
    expect(ReplyAdjustment.parse("Make it bigger", hasReply: false) == nil,
           "an ambiguous request away from a reply is not a bar adjustment")
    var context = ReplyContext()
    let partial = context.speech("make it bigger", number: 1, visible: true, final: false)
    expect(partial.text.isEmpty && partial.change == nil, "no planner or adjustment for a local partial")
    context.edit(empty: false, visible: true)
    expect(context.speech("make it bigger", number: 2, visible: false, final: false).text == "make it bigger",
           "overlapping requests have separate targets")
    let spoken = context.speech("make it bigger", number: 1, visible: false, final: true)
    expect(spoken.text.isEmpty && spoken.change == .scale(true),
           "a final after caption expiry still adjusts the answer locally")
    expect(context.speech("make it bigger", number: 2, visible: false, final: true).change == nil,
           "another final never inherits the reply")
    for phrase in ["Move the reply", "move the response window to", "please make your text", "reset the reply"] {
      let pending = context.speech(phrase, number: 3, visible: false, final: false)
      expect(pending.text.isEmpty && pending.change == nil, "do not speculate on an unfinished reply command")
    }
    let moved = context.speech("Move the reply window to the bottom left", number: 3, visible: false, final: true)
    expect(moved.text.isEmpty && moved.change == .move(0, 0), "recognize the full reply window target")
    expect(ReplyAdjustment.parse("Move the response window to the top right.", hasReply: false) == .move(1, 1),
           "recognize the full response window target")
    let other = "move the response window to the bottom left and click"
    expect(context.speech(other, number: 4, visible: false, final: true).text == other,
           "a compound command still needs the regular policy checks")
    for prefix in ["Please can you", "Can you please", "Please, could you", "Could you please"] {
      let command = prefix + " move the reply window to the left"
      let partial = context.speech(command, number: 5, visible: false, final: false)
      let final = context.speech(command, number: 5, visible: false, final: true)
      expect(partial.text.isEmpty && partial.change == nil && final.text.isEmpty && final.change == .move(0, 1),
             "both orders of a polite window request stay local")
      let compound = command + " and click"
      expect(ReplyAdjustment.parse(compound, hasReply: false) == nil, "no second action in a reply adjustment")
    }
    expect(ReplyAdjustment.mayAdjust("Please can you", hasReply: false), "wait for an instruction")
    expect(!ReplyAdjustment.mayAdjust("Reset the document formatting", hasReply: true),
           "unrelated reset requests still allow speculative planning")
    context.edit(empty: false, visible: false)
    expect(ReplyAdjustment.parse("move it left", hasReply: context.submit(visible: false)) == .move(0, 1),
           "typing retains its own reply after expiry")
    expect(!context.submit(visible: false), "submitting consumes the typed reference")
    context.edit(empty: false, visible: true)
    context.edit(empty: true, visible: false)
    expect(!context.submit(visible: false), "clearing a draft clears its reference")
    expect(ReplyAdjustment.parse("Make the response window bigger.", hasReply: false) == .scale(true),
           "explicit reply commands also work when the caption just closed")
    expect(ReplyAdjustment.parse("Move your reply to the bottom right corner.", hasReply: true) == .move(1, 0),
           "reply anchors use AppKit coordinates")
    for words in ["make the Safari window bigger", "type make it bigger", "move it to the left and click",
                  "stop", "make the reply smaller then send", "make the reply", "move the document up"] {
      expect(ReplyAdjustment.parse(words, hasReply: true) == nil, "whole reply instructions only")
    }
    var adjusted = CompanionPlacement(["followPointer": 0])
    for _ in 0..<10 {
      _ = ReplyAdjustment.scale(true).apply(to: &adjusted)
      _ = ReplyAdjustment.text(false).apply(to: &adjusted)
    }
    _ = ReplyAdjustment.move(1, 0).apply(to: &adjusted)
    expect(adjusted.scale == 1.5 && adjusted.font == 0.9 && !adjusted.followPointer
           && adjusted.x == 1 && adjusted.y == 0, "appearance stays bounded and preserves display preference")
    _ = ReplyAdjustment.reset.apply(to: &adjusted)
    expect(adjusted.values == CompanionPlacement().values, "reset matches the appearance menu")
    let saved = CompanionPlacement(["x": 0.7, "y": 0.4, "font": 1.25, "scale": 1.15])
    expect(saved.destination(current: 1, pointer: 2, fallback: 1, busy: false) == 2,
           "the display under the pointer wins over the saved display")
    expect(saved.destination(current: 1, pointer: 2, fallback: 1, busy: true) == 1,
           "an active press, approval or handoff stays put")
    expect(saved.destination(current: 2, pointer: nil, fallback: 1, busy: false) == 2,
           "a pointer between displays does not jump to the main screen")
    var fixed = saved
    fixed.followPointer = false
    let pinned = CompanionPlacement(fixed.values)
    expect(pinned.destination(current: 1, pointer: 2, fallback: 2, busy: false) == 1,
           "pinning the display survives a restart")
    expect(pinned.destination(current: nil, pointer: 2, fallback: 1, busy: true) == 2,
           "an unplugged screen cannot strand Stop")
    expect(CompanionPlacement(saved.values).values == saved.values, "drag, font and size preferences survive restart")
    let bad = CompanionPlacement(["scale": 0, "font": .nan, "x": 5, "y": -1])
    expect(bad.scale == 0.85 && bad.font == 1 && bad.x == 1 && bad.y == 0, "bounded display preferences")
    for offset: CGFloat in [-1600, 0, 1512] {
      let screen = CGRect(x: offset, y: -200, width: 1024, height: 768)
      for x in [screen.minX, screen.midX, screen.maxX] {
        for y in [screen.minY, screen.maxY] {
          let desired = CGRect(x: x - 80, y: y - 50, width: 160, height: 96)
          let obstacle = desired.intersection(screen)
          let placed = CompanionPlacement.fit(desired, inside: screen, avoiding: [obstacle])
          expect(screen.contains(placed) && !placed.intersects(obstacle), "companion clears the targeted corner")
          let reply = CompanionPlacement.fit(desired, inside: screen, avoiding: [placed, obstacle])
          expect(screen.contains(reply) && !reply.intersects(placed) && !reply.intersects(obstacle),
                 "reply avoids the target and Stop on each display")
        }
      }
    }
    let canvas = CGRect(x: 0, y: 0, width: 600, height: 400)
    let button = CGRect(x: 180, y: 182, width: 240, height: 36)
    let pixels = CGRect(x: button.minX * sx, y: (982 - button.maxY) * sy,
                        width: button.width * sx, height: button.height * sy)
    let control = InkGeometry.localTarget(pixels, retina)
    expect(near(control.origin, button.origin) && abs(control.width - button.width) < 0.01, "full control in points")
    for x: CGFloat in [1, 300, 599] {
      for y: CGFloat in [1, 200, 399] {
        let p = CGPoint(x: x, y: y)
        let item = InkGeometry.Mark(kind: .point, rect: CGRect(x: x - 9, y: y - 9, width: 18, height: 18),
                                    from: p, to: p, label: "Search")
        let size = CGSize(width: 132, height: 28)
        if x == 300 && y == 200 {
          let box = InkGeometry.caption(size, mark: item, bounds: canvas, occupied: [], control: control)
          expect(!box.intersects(control) && canvas.contains(box), "named point label avoids the whole button")
        }
        if x == 599 && y == 200 {
          let trailing = CGRect(x: 568, y: 186, width: 32, height: 28)
          let box = InkGeometry.caption(CGSize(width: 429, height: 72), mark: item, bounds: canvas,
                                        occupied: [], control: trailing)
          expect(box.minY >= trailing.maxY + 10 && canvas.contains(box),
                 "a large label for a trailing menu leaves its row visible")
        }
        let first = InkGeometry.caption(size, mark: item, bounds: canvas, occupied: [])
        let next = InkGeometry.caption(size, mark: item, bounds: canvas, occupied: [first])
        expect(canvas.contains(first) && !first.intersects(item.rect), "edge caption stays readable and off the target")
        expect(canvas.contains(next) && !next.intersects(first), "a second mark uses open space")
      }
    }
    expect(InkGeometry.replaces(previous: nil, observation: "a"), "first mark after expiry")
    expect(!InkGeometry.replaces(previous: "a", observation: "a"), "speech between marks cannot split one step")
    expect(InkGeometry.replaces(previous: "a", observation: "b"), "a new step replaces the previous mark immediately")
    // Second review L-01: Reduce Motion skips the fade, and a new mark outlives an older fade.
    expect(InkGeometry.fadeDuration(reduceMotion: true) == 0 && InkGeometry.fadeDuration(reduceMotion: false) == 0.4,
           "Reduce Motion removes the fade")
    var fades = InkFade()
    let oldFade = fades.begin()
    let newFade = fades.begin()
    expect(!fades.isCurrent(oldFade) && fades.isCurrent(newFade), "an older fade never clears a newer mark")
    fades.cancel()
    expect(!fades.isCurrent(newFade), "a clear ends every fade")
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
    let path = stride(from: 0.0, through: 1.0, by: 0.01).map { CompanionFlight.position(from: from, to: to, progress: CGFloat($0)) }
    expect(path.contains { $0.y > 40 }, "the path arcs upward")
    let eased = stride(from: 0.0, through: 1.0, by: 0.005).map { CompanionFlight.ease(CGFloat($0)) }
    expect(eased.max()! > 1.01 && eased.max()! < 1.08, "the parking spring overshoots once, a little")
    expect(abs(CompanionFlight.ease(0.97) - 1) < 0.01, "the flight has settled before its reply")
    let spring = CompanionFlight.Spring(stiffness: 130, damping: 15)
    expect(spring.value(0) == 0 && abs(spring.value(3) - 1) < 1e-6, "a spring starts at 0 and settles at 1")
    let screen = CGRect(x: 0, y: 0, width: 1440, height: 900)
    let search = CGRect(x: 700, y: 600, width: 70, height: 28)
    let parked = CompanionFlight.park(target: search, in: screen)
    let body = CompanionFlight.footprintFrame(centre: parked.centre)
    expect(!parked.mirrored && body.maxX <= search.minX - CompanionFlight.gap + 0.5
      && abs(parked.centre.y - search.midY) < 0.5, "the pointer parks upright on the target's left")
    let edge = CGRect(x: 4, y: 600, width: 60, height: 28)
    let right = CompanionFlight.park(target: edge, in: screen)
    let rightBody = CompanionFlight.footprintFrame(centre: right.centre)
    expect(right.mirrored && rightBody.minX >= edge.maxX + CompanionFlight.gap - 0.5 && screen.contains(rightBody),
           "with no room on the left it parks on the right, mirrored")
    for target in [search, edge, CGRect(x: 1380, y: 880, width: 60, height: 20), CGRect(x: 0, y: 0, width: 30, height: 30)] {
      let spot = CompanionFlight.park(target: target, in: screen)
      let foot = CompanionFlight.footprintFrame(centre: spot.centre)
      expect(!foot.intersects(target) && screen.contains(foot), "the pointer never covers its target")
    }
    expect(CompanionFlight.stretch(speed: 1e6) == 0.3 && CompanionFlight.lift(speed: 1e6) == 26,
           "stretch and lift are capped")
    var pill = CompanionLine.Inputs()
    expect(CompanionLine.make(pill).title == "Ready", "Ready")
    pill.state = .listening
    pill.transcript = "Find the Search"
    expect(CompanionLine.make(pill) == CompanionLine(title: "Listening", detail: "\u{201c}Find the Search\u{201d}"),
           "Listening shows the words heard")
    pill.state = .thinking
    expect(CompanionLine.make(pill).title == "Thinking", "Thinking")
    pill.state = .working
    pill.pointing = "Search is here"
    expect(CompanionLine.make(pill) == CompanionLine(title: "Pointing", detail: "Search is here"), "Pointing")
    pill.state = .waiting
    expect(CompanionLine.make(pill).title == "Needs your click" && CompanionLine.make(pill).tone == .warn,
           "Needs your click is ringed in gold")
    pill.escapeHint = true
    expect(CompanionLine.make(pill).title == "Press Esc again to stop" && CompanionLine.make(pill).keys == 2, "Esc hint")
    pill.stopped = true
    expect(CompanionLine.make(pill) == CompanionLine(title: "Stopped", detail: "Nothing else will happen", tone: .stopped),
           "Stopped wins over every other line")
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

    // Keys and text go to the focus as it is when posted, bound to the element the desktop judged.
    let field = AgentFocusFacts(pid: 7, role: "AXTextField", name: "Search", secure: false, editable: true)
    let secret = AgentFocusFacts(pid: 7, role: "AXTextField", name: "", secure: true, editable: false)
    let shell = AgentFocusFacts(pid: 7, role: "AXTextArea", name: "Terminal 1, zsh", secure: false, editable: true)
    let send = AgentFocusFacts(pid: 7, role: "AXButton", name: "Send", secure: false, editable: false)
    let key = { (keys: [String], focus: AgentFocusFacts?, host: Bool, binding: AgentFocusBinding) in
      AgentRules.keyFocus(typing: false, keys: keys, focus: focus, pid: 7, terminalHost: host, binding: binding)
    }
    let text = { (focus: AgentFocusFacts?, binding: AgentFocusBinding) in
      AgentRules.keyFocus(typing: true, keys: [], focus: focus, pid: 7, terminalHost: false, binding: binding)
    }
    expect(key(["space"], field, false, .bound(matches: true)) == nil, "press in place")
    expect(key(["space"], AgentFocusFacts(pid: 8, role: "AXTextField", name: "Search", secure: false, editable: true),
               false, .unknown) == "stale", "press after focus left the app")
    expect(key(["a"], secret, false, .unknown) == "secure_field", "press into a secure field")
    expect(key(["return"], shell, true, .bound(matches: true)) == "terminal", "press into an integrated terminal")
    expect(key(["return"], shell, false, .bound(matches: true)) == nil, "a terminal name outside an editor is only text")
    expect(key(["return"], nil, true, .unknown) == "terminal", "unknown focus in an editor")
    // Finding 2: missing focus no longer passes, and a sheet that moved focus to Send is stale.
    expect(key(["space"], nil, false, .unknown) == "stale", "unknown focus elsewhere is stale")
    expect(key(["space"], send, false, .bound(matches: false)) == "stale", "focus moved off the judged field")
    // Round 2, C2 "keys never go to an unnamed focus": after a step that may have moved focus,
    // nothing is posted until a look names the focus.
    expect(key(["space"], send, false, .unknown) == "stale", "Space never presses an unjudged button")
    expect(key(["return"], send, false, .unknown) == "stale", "nor does Return")
    expect(key(["space"], send, false, .bound(matches: true)) == nil, "the judged button itself may be pressed")
    expect(key(["cmd", "a"], send, false, .unknown) == "stale", "not even a shortcut")
    let card = AgentFocusFacts(pid: 7, role: "AXTextField", name: "Card number", secure: false, editable: true)
    expect(text(card, .unknown) == "stale", "typing after a click is never bound to whatever has focus now")
    // The facts must be the judged ones too, read from the same AX object as the identity.
    expect(AgentRules.sameFacts(now: field, assessed: ("AXTextField", "Search"), exact: true), "same field, same facts")
    expect(!AgentRules.sameFacts(now: send, assessed: ("AXTextField", "Search"), exact: true),
           "the judged Search field is not the Send button that has focus now")
    expect(!AgentRules.sameFacts(now: field, assessed: nil, exact: true), "no judged facts: never bound")
    expect(!AgentRules.sameFacts(now: field, assessed: ("AXComboBox", "To"), exact: false),
           "a different nested editor is never the assessed combo")
    expect(AgentRules.sameFacts(now: field, assessed: ("AXComboBox", "Search"), exact: false),
           "the same named field inside its combo box can receive text")
    let composer = AgentFocusFacts(pid: 7, role: "AXTextField", name: "Send message", secure: false, editable: true)
    expect(!AgentRules.sameFacts(now: composer, assessed: ("AXComboBox", "Search"), exact: false),
           "a nested composer does not inherit a Search assessment")
    expect(!AgentRules.sameFacts(now: field, assessed: ("AXTextField", "PIN"), exact: true), "a renamed field is not")
    expect(AgentRules.renewFocus(elements: true, observedActs: 1, posted: 1),
           "a full turn can pin the newly focused editor after an act")
    expect(!AgentRules.renewFocus(elements: false, observedActs: 1, posted: 1)
           && !AgentRules.renewFocus(elements: true, observedActs: -1, posted: 1)
           && !AgentRules.renewFocus(elements: true, observedActs: 1, posted: 2),
           "neither a short recheck nor a concurrent act can replace the pin")
    let editor = { (nested: Bool, window: UInt32?, actual: UInt32?) in
      AgentRules.matchesFocus(now: field, role: "AXComboBox", name: "Search", exact: false,
                              nested: nested, window: window, actualWindow: actual)
    }
    expect(editor(true, 3, 3) && !editor(false, 3, 3) && !editor(true, 3, 4) && !editor(true, nil, nil),
           "only a nested editor in the same known window may stand for the combo")
    expect(!AgentRules.matchesFocus(now: field, role: "AXTextField", name: "Search", exact: false,
                                    nested: false, window: 3, actualWindow: 3),
           "the same name in a sibling field is insufficient")
    // Round 2, C2 "the newly assessed focus is passed to the act": a newer look binds its focus
    // only while nothing posted since and the app is the same.
    let look = { (pid: pid_t, created: TimeInterval, acts: Int, stale: Bool) in
      AgentRules.focusSource(obs: "o1", focusObs: "o2", focusLook: (pid, created, acts, stale),
                             observed: (pid: 7, created: 10), actsPosted: 3)
    }
    expect(look(7, 11, 3, false) == .look, "a newer look of the same app names the focus")
    expect(look(7, 11, 2, false) == .refuse, "an act posted since that look")
    expect(look(7, 11, -1, false) == .refuse, "a look taken while an act was in flight")
    expect(look(8, 11, 3, false) == .refuse, "another app")
    expect(look(7, 9, 3, false) == .refuse, "an older look")
    expect(look(7, 11, 3, true) == .refuse, "a stale look")
    expect(AgentRules.focusSource(obs: "o1", focusObs: "o9", focusLook: nil, observed: (7, 10), actsPosted: 3) == .refuse,
           "an unknown look")
    expect(AgentRules.focusSource(obs: "o1", focusObs: nil, focusLook: nil, observed: (7, 10), actsPosted: 3,
                                  observedActs: 3) == .observation, "no look named: the act's own observation")
    expect(AgentRules.focusSource(obs: "o1", focusObs: nil, focusLook: nil, observed: (7, 10), actsPosted: 4,
                                  observedActs: 3) == .unnamed, "an act posted since that look leaves focus unnamed")
    expect(AgentRules.focusSource(obs: "o1", focusObs: nil, focusLook: nil, observed: (7, 10), actsPosted: 4,
                                  tracked: true, observedActs: 3) == .tracked,
           "unless this helper tracked the focus on that look itself")
    expect(AgentRules.focusSource(obs: "o1", focusObs: nil, focusLook: nil, observed: (7, 10), actsPosted: 0,
                                  observedActs: -1) == .unnamed, "a look taken while an act was in flight")

    // Round 2, C5 "every text-producing gesture into a credential field needs approval".
    let pin = ["PIN"]
    expect(AgentRules.credentialGate(typing: false, keys: ["4"], names: pin, approved: false) == "credential_field",
           "a digit key into a PIN field")
    expect(AgentRules.credentialGate(typing: false, keys: ["cmd", "v"], names: ["Card number"], approved: true)
      == "credential_paste", "a paste into a card field, even approved")
    expect(AgentRules.credentialGate(typing: true, keys: [], names: ["Card number"], approved: false)
      == "credential_field", "typing into a card field")
    expect(AgentRules.credentialGate(typing: true, keys: [], names: ["Card number"], approved: true) == nil,
           "the approved step itself")
    expect(AgentRules.credentialGate(typing: false, keys: ["shift", "a"], names: ["Password hint"], approved: false)
      == "credential_field", "a shifted letter types too")
    expect(AgentRules.credentialGate(typing: false, keys: ["tab"], names: pin, approved: false) == nil,
           "Tab types nothing")
    expect(AgentRules.credentialGate(typing: false, keys: ["cmd", "a"], names: pin, approved: false) == nil,
           "select-all types nothing")
    // Round 3, C5 "a yank, an undo or a Paste button into a credential field".
    for keys in [["ctrl", "y"], ["cmd", "z"], ["cmd", "shift", "z"], ["ctrl", "t"]] {
      expect(AgentRules.credentialGate(typing: false, keys: keys, names: ["Card number"], approved: true)
        == "credential_paste", "\(keys.joined(separator: "+")) puts unseen text into a card field")
    }
    expect(AgentRules.credentialGate(typing: false, keys: ["ctrl", "y"], names: ["Notes"], approved: false) == nil,
           "a yank into an ordinary field")
    expect(AgentRules.credentialGate(typing: false, keys: ["ctrl", "e"], names: ["Card number"], approved: false) == nil,
           "a caret move")
    expect(AgentRules.pasteClickRefusal(focusName: "Card number", focusSecure: false, controlNames: ["", "Paste"])
      == "credential_paste", "a Paste button while a card field has focus")
    expect(AgentRules.pasteClickRefusal(focusName: "", focusSecure: true, controlNames: ["Paste"]) == "credential_paste",
           "a Paste button while a secure field has focus")
    expect(AgentRules.pasteClickRefusal(focusName: nil, focusSecure: false, controlNames: ["Paste"])
      == "unknown_target", "a Paste button cannot deliver the clipboard into an unreadable field")
    expect(AgentRules.pasteClickRefusal(focusName: nil, focusSecure: false, controlNames: ["Copy"]) == nil,
           "only a Paste control needs a readable destination")
    expect(AgentRules.pasteClickRefusal(focusName: "Notes", focusSecure: false, controlNames: ["Paste"]) == nil,
           "a Paste button into notes")
    expect(AgentRules.pasteClickRefusal(focusName: "PIN", focusSecure: false, controlNames: ["Toothpaste"]) == nil,
           "whole words only")
    expect(AgentRules.credentialGate(typing: true, keys: [], names: ["Spinner"], approved: false) == nil,
           "whole words only")
    expect(AgentRules.credentialGate(typing: false, keys: ["space"], names: ["Search", "One-time code"],
                                     approved: false) == "credential_field", "any judged name counts")
    expect(text(field, .bound(matches: false)) == "stale", "text after focus moved to another field")
    expect(!AgentRules.sameFocus(exact: false, nested: true, role: "AXButton"),
           "a button inside a focused web area is not that web area")
    expect(AgentRules.sameFocus(exact: false, nested: true, role: "AXTextField"), "a field inside its combo box")
    expect(AgentRules.sameFocus(exact: true, nested: false, role: "AXButton"), "the same button")
    // Finding 1: text never goes to a button, whatever focus it has.
    expect(text(send, .bound(matches: true)) == "not_editable", "typing at a button is refused")
    expect(text(field, .bound(matches: true)) == nil, "typing into the judged editable field")
    // Second review H-02: `type` reads the live focus like `press`, so an integrated terminal is refused.
    expect(AgentRules.keyFocus(typing: true, keys: [], focus: shell, pid: 7, terminalHost: true,
                               binding: .bound(matches: true)) == "terminal", "typing into an integrated terminal")
    // Second review M-08: the observed focus inside a secure field is secure and nameless.
    let nested = LiveElements.focusReport(role: "AXStaticText", subrole: nil, nestedSecure: true) { "hunter2" }
    expect(nested.isSecure && nested.name.isEmpty, "a focus nested in a secure field reports no name")
    let plain = LiveElements.focusReport(role: "AXTextField", subrole: nil, nestedSecure: false) { "Search" }
    expect(!plain.isSecure && plain.name == "Search" && plain.isTextField, "a plain field keeps its name")

    // Second review H-09: the tap is created only when macOS allows it without a prompt, and every
    // mode still needs it.
    expect(!AgentRules.mayTap(accessibility: false, listen: false), "no tap attempt without either grant")
    expect(AgentRules.mayTap(accessibility: true, listen: false) && AgentRules.mayTap(accessibility: false, listen: true),
           "either grant allows the tap")
    // Second review H-08: a pill the person answers pauses the watch, and an open hand-off pill
    // keeps the helper up for the desktop's 300 s edit budget.
    expect(AgentRules.answeredByPerson("handoff") && AgentRules.answeredByPerson("confirm")
      && !AgentRules.answeredByPerson("act") && !AgentRules.answeredByPerson("observe"), "only pills")
    expect(AgentRules.idleLimit(handoffOpen: false, voiceSetup: true) == 330, "voice setup has a bounded grace period")
    expect(AgentRules.idleLimit(handoffOpen: false) == 120, "120 s idle without a pill")
    expect(AgentRules.idleLimit(handoffOpen: true) >= 300 && AgentRules.idleLimit(handoffOpen: true) <= 360,
           "an open hand-off pill waits its 300 s, bounded")
    // Second review H-13: after an approval, the observed app must still be in front, and a pill
    // ends when another app comes forward.
    expect(AgentRules.approvedFront(approved: true, frontPid: 8, observedPid: 7) == "stale_target",
           "an approved step refuses when another app came forward")
    expect(AgentRules.approvedFront(approved: true, frontPid: 7, observedPid: 7) == nil, "the same app")
    expect(AgentRules.approvedFront(approved: false, frontPid: 8, observedPid: 7) == nil, "only approved steps")
    expect(!AgentRules.confirmSurvives(activated: 8, observed: 7) && AgentRules.confirmSurvives(activated: 7, observed: 7),
           "an app switch cancels the pill")

    // Finding 1: delivery of element acts never degrades into a click on a control.
    let deliver = { (command: AgentCommand, role: String, focus: Bool, insert: Bool) in
      AgentRules.elementDelivery(command, role: role, subrole: nil, canPress: true, canFocus: focus, canInsert: insert)
    }
    expect(deliver(.typeElement(1, "x"), "AXButton", true, false) == (nil, "not_editable"), "type #N at a button")
    expect(deliver(.typeElement(1, "x"), "AXButton", true, true) == (nil, "not_editable"),
           "even when the button reports settable text")
    expect(deliver(.focusElement(1), "AXButton", false, false) == (nil, "not_focusable"), "focus never clicks a button")
    expect(deliver(.focusElement(1), "AXTextField", false, false) == ("events", nil), "a field may be clicked to focus")
    expect(deliver(.typeElement(1, "x"), "AXTextField", true, true) == ("ax_insert", nil), "AX insert")
    expect(deliver(.typeElement(1, "x"), "AXTextField", false, false) == ("events", nil), "events into a field")
    expect(AgentRules.elementDelivery(.typeElement(1, "x"), role: "AXGroup", subrole: "AXSearchField", canPress: false,
                                      canFocus: true, canInsert: true) == ("ax_insert", nil), "a search subrole")
    expect(deliver(.pressElement(1), "AXButton", false, false) == ("ax_press", nil), "press uses AX press")

    // Finding 6: a Tab typed as keys would move to a field nobody judged.
    expect(deliver(.typeElement(1, "a\tb"), "AXTextField", false, false) == (nil, "focus_key_in_text"),
           "Tab in typed events is refused")
    expect(AgentRules.typedText("a\tb", events: false) == nil, "an AX insert keeps the Tab as text")
    expect(AgentRules.typedText("a\nb", events: true) == nil, "a newline is checked after its Return instead")

    expect(AgentRules.nextFocus(.focusElement(3), outcome: "done") == .element(3), "focusing binds the element")
    expect(AgentRules.nextFocus(.typeElement(3, "x"), outcome: "unknown_effect") == .unknown, "uncertain focus")
    expect(AgentRules.nextFocus(.click(x: 1, y: 1, button: .left, count: 1), outcome: "done") == .unknown,
           "a click may move focus")
    expect(AgentRules.nextFocus(.press(["tab"]), outcome: "done") == .unknown, "Tab moves focus")
    expect(AgentRules.nextFocus(.press(["cmd", "a"]), outcome: "done") == .keep,
           "Select All cannot redirect the next input to a sibling editor")
    for chord in [["cmd", "f"], ["cmd", "l"], ["ctrl", "j"], ["alt", "s"], ["fn", "e"]] {
      expect(AgentRules.nextFocus(.press(chord), outcome: "done") == .unknown,
             "the next key must bind to a fresh observation after \(chord)")
    }
    expect(AgentRules.nextFocus(.press(["shift", "a"]), outcome: "done") == .keep,
           "typing a capital letter preserves the field pin")
    expect(AgentRules.nextFocus(.press(["cmd", "f"]), outcome: "refused") == .keep,
           "a refused shortcut did not move focus")
    expect(AgentRules.nextFocus(.type("a\nb"), outcome: "done") == .unknown, "a typed Return may submit")
    expect(AgentRules.nextFocus(.click(x: 1, y: 1, button: .left, count: 1), outcome: "stale_target") == .keep,
           "nothing posted keeps focus")

    // Finding 5: the helper picks the element under a pixel exactly as the desktop does.
    let rects = [CGRect(x: 10, y: 10, width: 100, height: 40), CGRect(x: 90, y: 20, width: 20, height: 10)]
    expect(AgentRules.elementAt(rects, x: 95, y: 25) == 1, "the smallest element wins")
    expect(AgentRules.elementAt(rects, x: 110, y: 25) == nil, "the right edge is outside")
    expect(AgentRules.elementAt(rects, x: 109, y: 29) == 1, "the last pixel is inside")
    expect(AgentRules.elementAt(rects, x: 10, y: 10) == 0, "the corner pixel is inside")
    let display = CGRect(x: 0, y: 0, width: 1920, height: 1080)
    expect(AgentRules.pressPoint(frame: CGRect(x: 1900, y: 100, width: 100, height: 40), display: display)
      == CGPoint(x: 1910, y: 120), "an element across displays is pressed on the observed one")
    expect(AgentRules.pressPoint(frame: CGRect(x: 2000, y: 100, width: 100, height: 40), display: display) == nil,
           "an element off the observed display is not pressed")

    // Finding 5: a pixel with no listed element posts only inside the observed window, and a click
    // never lands on anything pressable nobody judged, whatever its role.
    expect(LiveElements.isControl(role: "AXGroup", actions: ["AXPress"]), "a pressable group is a control")
    expect(LiveElements.isControl(role: "AXStaticText", actions: ["AXShowMenu", "AXPress"]),
           "a pressable text run is a control")
    expect(LiveElements.isControl(role: "AXButton", actions: []), "a button is a control")
    expect(!LiveElements.isControl(role: "AXGroup", actions: ["AXScrollToVisible"]), "a plain group is not")
    expect(!LiveElements.isControl(role: nil, actions: []), "nothing known is not")
    let unlisted = { (pid: Bool, window: Bool, control: Bool, click: Bool) in
      AgentRules.unlistedHit(samePid: pid, sameWindow: window, insideControl: control, click: click)
    }
    expect(unlisted(true, true, false, true) == nil, "an empty spot in the observed window")
    expect(unlisted(false, true, false, true) == "stale_target", "another app")
    expect(unlisted(true, false, false, false) == "stale_target", "another window, even to scroll")
    expect(unlisted(true, true, true, true) == "stale_target", "an unjudged control under a click")
    expect(unlisted(true, true, true, false) == nil, "a scroll over a control in the observed window")

    // Finding 4: the helper stops input after an uncertain effect and never repeats a step id.
    let click = AgentCommand.click(x: 5, y: 6, button: .left, count: 1)
    let admit = { (command: AgentCommand, actId: String?, uncertain: Bool,
                   approval: (obs: String, command: AgentCommand, until: TimeInterval)?) in
      AgentRules.admitInput(command, obs: "o1", actId: actId, uncertain: uncertain, posted: ["t1-s1"],
                            approval: approval, now: 10)
    }
    expect(admit(click, nil, false, nil) == nil, "a first step posts")
    expect(admit(click, nil, true, nil) == "uncertain_effect", "no input after an uncertain effect")
    expect(admit(click, "t1-s1", false, nil) == "repeat_act", "a step id already posted is refused")
    expect(admit(click, "t1-s2", false, nil) == nil, "a new step id posts")
    // Finding 24: an approval allows only the step it showed, on its frame, before it expires.
    expect(admit(click, nil, false, ("o1", click, 20)) == nil, "the approved step")
    expect(admit(.pressElement(2), nil, false, ("o1", click, 20)) == "not_approved", "another step")
    expect(admit(click, nil, false, ("o2", click, 20)) == "not_approved", "another frame")
    expect(admit(click, nil, false, ("o1", click, 5)) == "not_approved", "an expired approval")
    // Finding 7: any input of the person since the frame (or since the approval) refuses the step.
    expect(AgentRules.admitInput(click, obs: "o1", actId: nil, uncertain: false, posted: [], approval: nil, now: 10,
                                 baseline: 4, inputs: 5) == "person_input", "the person acted since the frame")
    expect(AgentRules.admitInput(click, obs: "o1", actId: nil, uncertain: false, posted: [], approval: nil, now: 10,
                                 baseline: 5, inputs: 5) == nil, "nothing since the frame")
    // Integration: the desktop rechecks focus (no elements) after the pill; that keeps the approval.
    expect(!AgentRules.observeEndsApproval(elements: false), "a recheck before input keeps the approval")
    expect(AgentRules.observeEndsApproval(elements: true), "a new look ends the approval")

    // Finding 26: a final says when speech ended, on the uptime clock, never a made-up zero.
    expect(AgentRules.audioEndMsAgo(spokeUntil: 100, now: 100.52) == 520, "end of speech in ms")
    expect(AgentRules.audioEndMsAgo(spokeUntil: nil, now: 100) == nil, "an unknown end is left out")
    expect(AgentRules.audioEndMsAgo(spokeUntil: 100, now: 99) == 0, "a clock step never goes negative")
    expect(AgentRules.audioEndMsAgo(spokeUntil: 100, now: 161) == nil, "over a minute is left out")
    expect(AgentWire.encode(["event": "final", "utterance": 1, "revision": 2, "text": "a", "audioEndMsAgo": 520]) != nil,
           "a final carries its end of speech")
    expect(AgentWire.encode(["event": "partial", "utterance": 1, "revision": 2, "text": "a", "audioEndMsAgo": 5]) == nil,
           "a partial never does")

    // Finding 30: the panel keeps the person's own spacing; breaks and controls become one space.
    expect(AgentText.typed("type \"a  b\"\n", max: 100) == "type \"a  b\"", "a double space survives the panel")
    expect(AgentText.typed("a\u{0007}b\tc", max: 100) == "a b c", "control characters become spaces")

    // Finding 20: a hand-off is sent exactly as shown or not at all.
    expect(AgentRules.handoffText(String(repeating: "a", count: AgentWire.maxHandoffText)) != nil, "2,000 fits")
    expect(AgentRules.handoffText(String(repeating: "a", count: AgentWire.maxHandoffText) + " but not X") == nil,
           "a longer hand-off is refused, never cut")
    expect(AgentRules.handoffText("Do this\nbut not that") == "Do this\nbut not that", "breaks stay")
    expect(AgentRules.handoffText("  \n") == nil, "an empty hand-off is refused")
    // Round 2, M1 "a hand-off is never rewritten": a character the wire drops refuses Send instead.
    expect(AgentRules.handoffText("12\u{2028}34") == nil && AgentRules.handoffProblem("12\u{2028}34") == "unsupported",
           "a line separator is never joined away")
    expect(AgentRules.handoffText("family \u{1F468}\u{200D}\u{1F469}") == nil, "a zero-width joiner is never removed")
    expect(AgentRules.handoffText("a\r\nb") == nil, "a CR is never dropped")
    expect(AgentRules.handoffProblem(String(repeating: "a", count: AgentWire.maxHandoffText + 1)) == "too_long", "too long")

    let preview = AgentRules.preview(.pressElement(3), target: (role: "AXButton", name: "Send"), app: "Mail")
    expect(preview == "Press button \u{201c}Send\u{201d} in Mail", "the pill names the action, target and app")
    let typed = AgentRules.preview(.typeElement(2, "Hi  Sam\nThanks"), target: (role: "AXTextArea", name: "Body"),
                                   app: "Mail")
    expect(typed.contains("\u{201c}Hi  Sam\u{23ce}Thanks\u{201d}"), "the exact text, spacing and break shown")
    // Finding 24: every character a pill approves is shown; text too long to show is never asked.
    let reply = String(repeating: "Thanks for the update, see you then. ", count: 5)
    let benign = AgentRules.preview(.type(reply + "Best, Sam"), target: nil, app: "Mail")
    let payment = AgentRules.preview(.type(reply + "Pay 9,000"), target: nil, app: "Mail")
    expect(benign.contains(reply + "Best, Sam") && benign != payment, "same head and length, different tail, shown")
    let limit = String(repeating: "x", count: AgentRules.confirmTextLimit)
    expect(AgentRules.preview(.type(limit), target: nil, app: "").contains("\u{201c}\(limit)\u{201d}"),
           "text at the limit is shown whole")
    expect(AgentRules.reviewable(.type(limit)) && AgentRules.reviewable(.typeElement(2, limit)),
           "text at the limit can be approved")
    expect(!AgentRules.reviewable(.type(limit + "y")) && !AgentRules.reviewable(.typeElement(2, limit + "y")),
           "longer text is never put on a pill")
    expect(AgentRules.reviewable(.pressElement(1)), "steps without text can be approved")
    let lines = CompanionConfirm.detailLines(AgentRules.preview(.typeElement(2, limit + ""),
                                                                target: (role: "AXTextArea", name: "Body"), app: "Mail"))
    expect(lines >= 2 && lines <= CompanionConfirm.maxDetailLines
      && lines * CompanionConfirm.charactersPerLine
      >= AgentRules.preview(.typeElement(2, limit), target: (role: "AXTextArea", name: "Body"), app: "Mail").count,
      "the pill grows to show the whole step")
    expect(AgentRules.preview(.press(["cmd", "return"]), target: nil, app: "Mail") == "Press cmd+return in Mail",
           "keys")
    expect(AgentRules.preview(.pressElement(1), target: nil, app: "Mail")
      != AgentRules.preview(.press(["return"]), target: nil, app: "Mail"), "two actions never share one prompt")
    // Round 2, M3 "button and count are shown independently".
    let sendTarget = (role: "AXButton", name: "Send")
    let double = AgentRules.preview(.click(x: 0, y: 0, button: .left, count: 2), target: sendTarget, app: "Mail")
    let rightTwice = AgentRules.preview(.click(x: 0, y: 0, button: .right, count: 2), target: sendTarget, app: "Mail")
    expect(double != rightTwice && rightTwice.hasPrefix("Right-click twice") && rightTwice.contains("Send"),
           "a left double-click and a right click twice never share a pill")
    expect(AgentRules.clickVerb(.middle, 3) == "Middle-click 3 times" && AgentRules.clickVerb(.left, 3) == "Triple-click",
           "three clicks")
    expect(AgentRules.preview(.press(["space"]), target: sendTarget, app: "Mail") == "Press space on button \u{201c}Send\u{201d} in Mail",
           "a key names the focus it goes to")
    expect(AgentRules.preview(.type("1234"), target: (role: "AXTextField", name: "PIN"), app: "Bank")
      .contains("into textfield \u{201c}PIN\u{201d}"), "text names its field")

    // Round 2, H3 "a failed release is terminal and names what is held": the up is built before
    // its down and used when a new one cannot be made; the stop names what stays down.
    var posts = 0
    let prebuilt = AgentInputLedger(latch: AgentStopLatch(), poster: { _ in posts += 1 }, release: { _ in nil })
    expect(prebuilt.post(CGEvent(source: nil)!, down: .key(55), releasing: CGEvent(source: nil)!),
           "a down with its prebuilt up")
    expect(prebuilt.post(CGEvent(source: nil)!, down: .button(.left)), "a down without one (ledger tests only)")
    posts = 0
    expect(!prebuilt.releaseAll() && prebuilt.holding == [.button(.left)] && posts == 1,
           "the prebuilt up releases even when no new up can be made")
    expect(AgentStopReport.held(prebuilt.holding) == ["button:left"], "the stop names the held button")
    expect(AgentWire.encode(["event": "stop", "reason": "error", "released": false, "held": ["key:55", "button:left"]])
      != nil, "a stop with what is held")
    expect(AgentWire.encode(["event": "stop", "reason": "error", "released": false, "held": ["key:999"]]) == nil,
           "never a code outside a key")
    // Round 2, M4: an act reply carries its own post and acknowledgement times.
    expect(AgentWire.encode(["id": 1, "op": "act", "outcome": "done", "t": 9.5, "postT": 8.1, "ackT": 9.0]) != nil,
           "per-act post and acknowledgement times")
    expect(CompanionConfirm.answer(clickedAt: 9.9, deadline: 10) == "approve", "a click in time approves")
    expect(CompanionConfirm.answer(clickedAt: 10, deadline: 10) == "timeout", "a click past the countdown times out")
    expect(CompanionConfirm.remaining(now: 7.2, deadline: 10) == 3 && CompanionConfirm.remaining(now: 11, deadline: 10) == 0,
           "the countdown follows the monotonic clock")

    // Finding 32: no session starts without the global stop.
    expect(!AgentRules.admitStart(mode: .guide, tapped: false), "Guide needs the tap for double Esc")
    expect(AgentRules.admitStart(mode: .guide, tapped: true) && !AgentRules.admitStart(mode: .act, tapped: false),
           "every mode")

    // Finding 6: the stop latch is checked before each AX step.
    let latch = AgentStopLatch()
    var ran: [Int] = []
    let stepped = LiveInput.steps([{ ran.append(1); latch.trip("escape"); return .success },
                                   { ran.append(2); return .success }], live: { _ in !latch.tripped })
    expect(stepped == ("stopped", true) && ran == [1], "a stop during focus skips the text write")
    expect(LiveInput.steps([{ .success }, { .failure }], live: { _ in true }) == ("unknown_effect", true),
           "a failed later step is uncertain")
    expect(LiveInput.steps([{ .success }, { .success }], live: { _ in true }) == ("done", true), "both steps")
    // Round 2, H1 "secure input between AX steps": the focus setter turns secure input on; the
    // text write never runs, and the act is uncertain because focus already moved.
    var secure = false
    ran = []
    let guarded = LiveInput.steps([{ ran.append(1); secure = true; return .success },
                                   { ran.append(2); return .success }], live: { _ in !secure })
    expect(guarded == ("stopped", true) && ran == [1], "secure input after the focus step stops the write")
    // Round 3, H1 "a field that moves focus on its own gets nothing more": the next run of typed
    // text waits for proof that the last one all landed in the bound field.
    expect(AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: nil, now: nil, typed: 16, plain: true)
      && !AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: nil, now: nil, typed: 16),
           "an opaque editor can continue plain text but never submit without proof")
    expect(AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: 0, now: 0, typed: 16, plain: true)
      && !AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: 0, now: 0, typed: 16)
      && !AgentRules.mayContinueTyping(acked: true, sameFocus: false, before: 0, now: 0, typed: 16, plain: true),
      "a constant empty editor value never authorizes Return or a focus switch")
    expect(AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: 0, now: 16, typed: 16),
           "every unit is in the field")
    expect(!AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: 0, now: 4, typed: 16),
           "a four-digit box that moved focus after four, while AX still names it")
    expect(AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: 3, now: 23, typed: 16),
           "a field that formats what it holds (spaces in a card number) still grew enough")
    expect(!AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: nil, now: 16, typed: 16)
      && !AgentRules.mayContinueTyping(acked: true, sameFocus: true, before: 0, now: nil, typed: 16),
           "a field that does not show its text cannot prove it")
    expect(!AgentRules.mayContinueTyping(acked: false, sameFocus: true, before: 0, now: 16, typed: 16),
           "events the tap never saw")
    expect(!AgentRules.mayContinueTyping(acked: true, sameFocus: false, before: 0, now: 16, typed: 16),
           "focus moved")
    // Round 3 "the live check and the mark are one step": a cancel that wins the claim stops the
    // press before it runs; one that loses it finds the mark set.
    ran = []
    var claims = 0
    let lostClaim = LiveInput.steps([{ ran.append(1); return .success }], live: { _ in true },
                                    claim: { claims += 1; return false })
    expect(lostClaim == ("stopped", false) && ran.isEmpty && claims == 1, "a cancel before the claim posts nothing")
    let wonClaim = LiveInput.steps([{ ran.append(1); return .success }], live: { _ in true },
                                   claim: { claims += 1; return true })
    expect(wonClaim == ("done", true) && ran == [1] && claims == 2, "every step is claimed before it runs")

    // Round 2, C4 "takeover never lets a dispatched act repeat": a stop after anything was tried
    // is uncertain; a stop before anything posted stays a stop.
    expect(LiveInput.settle(("stopped", "user_input"), attempted: true, simulate: false) == ("unknown_effect", "user_input"),
           "a takeover after mouse-down is an uncertain effect")
    expect(LiveInput.settle(("stopped", nil), attempted: true, simulate: false) == ("unknown_effect", "cancelled"),
           "so is a cancel")
    expect(LiveInput.settle(("stopped", "user_input"), attempted: false, simulate: false) == ("stopped", "user_input"),
           "nothing tried: a plain stop")
    expect(LiveInput.settle(("stopped", nil), attempted: true, simulate: true) == ("stopped", nil), "a dry run never is")
    expect(LiveInput.settle(("done", nil), attempted: true, simulate: false) == ("done", nil), "done stays done")

    // Round 2, C1 "a child never hides the control that handles the click".
    let image = AgentHitFacts(roleControl: false, pressable: false, secure: false, isTarget: false)
    let sendButton = AgentHitFacts(roleControl: true, pressable: true, secure: false, isTarget: false, name: "Send")
    let window = AgentHitFacts(roleControl: false, pressable: false, secure: false, isTarget: false)
    let judged = { (facts: AgentHitFacts) in
      AgentHitFacts(roleControl: facts.roleControl, pressable: facts.pressable, secure: facts.secure, isTarget: true,
                    name: facts.name)
    }
    let hitRule = { (chain: [AgentHitFacts]?, click: Bool, name: String) in
      AgentRules.pointerHit(chain, click: click, scroll: false, listed: true, targetName: name)
    }
    expect(hitRule([judged(image), sendButton, window], true, "Paper airplane") == "unjudged_control",
           "a click on an image inside Send is a click on Send, which nobody judged")
    expect(hitRule([image, judged(sendButton), window], true, "Send") == nil, "Send judged, hit on its image")
    let row = AgentHitFacts(roleControl: false, pressable: false, secure: false, isTarget: true)
    expect(hitRule([sendButton, row, window], true, "") == "unjudged_control", "a control inside the judged row")
    let tile = AgentHitFacts(roleControl: false, pressable: true, secure: false, isTarget: false)
    expect(hitRule([judged(image), tile, window], true, "Inbox") == nil,
           "an unnamed pressable container whose click the judged label describes")
    let namedCard = AgentHitFacts(roleControl: false, pressable: true, secure: false, isTarget: false, name: "Delete")
    expect(hitRule([judged(image), namedCard, window], true, "Inbox") == "unjudged_control",
           "a container named differently from the judged label")
    // Round 3, C1 "every pressable ancestor passes, not only the nearest".
    let sendGroup = AgentHitFacts(roleControl: false, pressable: true, secure: false, isTarget: false, name: "Send")
    expect(hitRule([judged(image), tile, sendGroup, window], true, "Paper airplane") == "unjudged_control",
           "an unnamed wrapper never hides a Send group above it")
    expect(hitRule([judged(image), tile, sendButton, window], true, "Paper airplane") == "unjudged_control",
           "nor a Send button above it")
    expect(hitRule([judged(image), tile, tile, window], true, "Inbox") == nil, "two unnamed wrappers pass")
    expect(AgentRules.elementClickPath([judged(image), tile, sendGroup, window], targetName: "Paper airplane")
      == "unjudged_control", "press #N on a label inside a Send group never clicks Send")
    expect(AgentRules.elementClickPath([judged(sendButton), sendGroup, window], targetName: "Send") == nil,
           "a judged control takes its own press")
    let search = AgentHitFacts(roleControl: true, pressable: true, secure: false, isTarget: true, name: "Search")
    expect(AgentRules.elementClickPath([judged(sendButton), window], targetName: "Search", directPress: true)
      == "stale_target", "the judged Search button was relabeled Send before AXPress")
    expect(hitRule([judged(sendButton), window], true, "Search") == "stale_target", "hover changed the hit label")
    let icon = AgentHitFacts(roleControl: false, pressable: true, secure: false, isTarget: false,
                             name: "Search", icon: true)
    let tab = AgentHitFacts(roleControl: true, pressable: true, secure: false, isTarget: false,
                            name: "Browser tab", tab: true)
    expect(AgentRules.elementClickPath([icon, search, tab, window], targetName: "Search", directPress: true) == nil,
           "an explicitly pressed button may sit inside a tab with an inherited icon")
    expect(AgentRules.elementClickPath([icon, search, sendGroup, window], targetName: "Search", directPress: true)
      == "unjudged_control", "a differently named handler above a button still blocks it")
    expect(AgentRules.elementClickPath([icon, judged(sendButton), window], targetName: "Send", directPress: true)
      == "unjudged_control", "an unrelated icon is not decorative")
    expect(hitRule([icon, search, tab, window], true, "Search") == "unjudged_control", "pixel clicks stay strict")
    for code: AXError in [.noValue, .actionUnsupported, .attributeUnsupported] {
      expect(AgentAX.actionList(code, names: nil) == [], "no supported actions on this node")
    }
    for code: AXError in [.cannotComplete, .invalidUIElement, .notImplemented] {
      expect(AgentAX.actionList(code, names: nil) == nil, "unknown actions still withhold input")
    }
    var compound = search
    compound.name = "Open project Settings"
    compound.components = ["Open project", "Settings"]
    var caption = icon
    caption.icon = false
    caption.staticLabel = true
    caption.name = "Open project"
    expect(AgentRules.elementClickPath([caption, compound, window], targetName: compound.name, directPress: true) == nil,
           "a complete label stays intact for direct AXPress")
    expect(AgentRules.elementClickPath([caption, compound, window], targetName: compound.name) == "unjudged_control",
           "component labels cannot authorize pixel input")
    caption.name = "project Settings"
    expect(AgentRules.elementClickPath([caption, compound, window], targetName: compound.name, directPress: true)
      == "unjudged_control", "overlapping words from separate children are not a label")
    var close = search
    close.name = "Close"
    var glyph = icon
    glyph.name = "×"
    expect(AgentRules.elementClickPath([glyph, close, window], targetName: "Close", directPress: true) == nil,
           "the verified Close button can be pressed over its glyph")
    expect(AgentRules.elementClickPath([glyph, close, window], targetName: "Close") == "unjudged_control",
           "the same glyph cannot authorize a pixel click")
    expect(AgentRules.elementClickPath([glyph, close, sendGroup, window], targetName: "Close", directPress: true)
      == "unjudged_control", "the glyph cannot hide a Send handler")
    var missing = false
    expect(LiveElements.labelText(.absent, unreadable: { missing = true }) == nil && !missing,
           "a known absent name allows fallback")
    expect(LiveElements.labelText(.unknown, unreadable: { missing = true }) == nil && missing,
           "an AX name error prevents a local unique match")
    for count in [1, 25] {
      missing = false
      let result = LiveElements.labelWalk(0, children: { node -> [Int]? in
        node == 0 ? Array(1...count) : nil
      }, open: { _ in "AXStaticText" }, text: { _,_ in "Send" }, unreadable: { missing = true })
      expect(missing && result.isEmpty, "a failed or truncated label walk cannot name a control")
    }
    let label = AgentHitFacts(roleControl: false, pressable: true, secure: false, isTarget: false,
                              name: "Search", staticLabel: true)
    expect(hitRule([label, search, window], true, "Search") == nil, "a link can share AXPress with its label")
    expect(hitRule([label, search, sendGroup, window], true, "Search") == "unjudged_control",
           "a pressable target cannot hide a differently named enclosing group")
    expect(hitRule([label, judged(sendButton), window], true, "Send") == "unjudged_control",
           "mismatched pressable label is not inherited")
    expect(!AgentRules.sameFocus(exact: false, nested: true, role: "AXGroup"), "nested groups are distinct")
    for name in ["OTP", "One time code", "Verification code", "Authenticator code", "2FA"] {
      expect(AgentRules.credentialGate(typing: false, keys: ["cmd", "v"], names: [name], approved: true)
        == "credential_paste", "unreviewable paste into " + name)
    }
    // Round 3 "a control named only by its label keeps that name".
    expect(LiveElements.namedByChildren(role: "AXButton") && !LiveElements.namedByChildren(role: "AXTextField")
      && !LiveElements.namedByChildren(role: "AXStaticText"), "only controls read a name from their labels")
    expect(LiveElements.joinLabels(["", " Delete account ", "\n"]) == "Delete account",
           "a button's only label becomes its name")
    expect(hitRule([judged(image), sendButton, window], false, "Paper airplane") == nil, "a move clicks nothing")
    expect(hitRule([image, window], true, "x") == "stale_target", "the judged element is not under the pixel")
    expect(AgentRules.pointerHit([image, sendButton, window], click: true, scroll: false, listed: false, targetName: "")
      == "stale_target", "an unlisted pixel inside Send")
    expect(AgentRules.elementClickPath([sendButton, judged(AgentHitFacts(roleControl: false, pressable: false,
                                                                          secure: false, isTarget: false)), window])
      == "unjudged_control", "type #N into a field never clicks the Send button at its centre")
    expect(AgentRules.elementClickPath([image, judged(sendButton), window], targetName: "Send") == nil, "press #N on Send, hit on its image")
    expect(LiveElements.listsElement(role: "AXImage", insideControl: true) == false
      && LiveElements.listsElement(role: "AXImage", insideControl: false)
      && LiveElements.listsElement(role: "AXButton", insideControl: true),
      "a label inside a control is not listed, so the pixel picks the control")

    // Round 2, H12 "unknown ancestry withholds input": a path that cannot be read to the window,
    // and a secure field anywhere on it, refuse.
    expect(hitRule(nil, true, "x") == "unknown_target", "a click on a path that cannot be read")
    expect(AgentRules.pointerHit(nil, click: false, scroll: true, listed: true, targetName: "") == "unknown_target",
           "a scroll too")
    expect(AgentRules.pointerHit(nil, click: false, scroll: false, listed: true, targetName: "") == nil,
           "a pointer move posts nothing that acts")
    let secureAncestor = AgentHitFacts(roleControl: false, pressable: false, secure: true, isTarget: false)
    expect(hitRule([judged(image), secureAncestor, window], true, "x") == "secure_field", "a secure field seven levels up")
    expect(AgentRules.elementClickPath(nil) == "unknown_target", "an element click on an unknown path")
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
      == .missing, "without Accessibility the tap needs Input Monitoring")
    expect(LivePermissions.inputMonitoring(accessibility: false, listen: false, tap: false, requested: true)
      == .denied, "a declined Input Monitoring request without Accessibility")
    expect(LivePermissions.inputMonitoring(accessibility: false, listen: true, tap: false, requested: false)
      == .granted, "Input Monitoring alone runs the tap")
    expect(AgentMode.guide.required == [.screen, .inputMonitoring] && AgentMode.guide.canRequest(.speech)
      && !AgentMode.guide.canRequest(.accessibility), "typed start and optional permission requests differ")
    let typed: AgentPermissionMap = [.screen: .granted, .accessibility: .granted, .inputMonitoring: .notRequired,
                                      .speech: .granted, .microphone: .denied]
    var spoken = typed
    spoken[.microphone] = .granted
    expect(AgentPermissionReport.update(.act, typed, listening: true, settingUp: false) == .disableVoice,
           "revoked microphone ends only voice")
    expect(AgentPermissionReport.update(.act, spoken, listening: false, settingUp: false) == .keep,
           "a grant in Settings does not silently enable the microphone")
    expect(AgentPermissionReport.update(.act, spoken, listening: false, settingUp: true) == .finishVoiceSetup,
           "a new permission finishes a selected setup")
    spoken[.screen] = .denied
    expect(AgentPermissionReport.update(.act, spoken, listening: true, settingUp: true) == .stopSession,
           "screen revocation during setup takes precedence")
    expect(AgentMode.guide.required.contains(.inputMonitoring), "Guide lists the tap's grant")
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
                                   .accessibility: .missing, .inputMonitoring: .granted]
    expect(AgentPermissionReport.possibleModes(map) == [.guide], "Guide needs no Accessibility")
    map[.inputMonitoring] = .notRequired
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
    guard posix_spawn_file_actions_init(&actions) == 0 else { return nil }
    defer { posix_spawn_file_actions_destroy(&actions) }
    guard posix_spawn_file_actions_adddup2(&actions, stdin, STDIN_FILENO) == 0 else { return nil }
    if let fd3, posix_spawn_file_actions_adddup2(&actions, fd3, 3) != 0 { return nil }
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

  // Close both originals on exec. Only the explicit stdin and fd 3
  // duplicates may survive in the spawned process.
  static func descriptors(socket: Bool = false) -> (local: Int32, remote: Int32)? {
    var fds: [Int32] = [-1, -1]
    let result = socket ? socketpair(AF_UNIX, SOCK_STREAM, 0, &fds) : pipe(&fds)
    guard result == 0 else { return nil }
    for fd in fds where fcntl(fd, F_SETFD, FD_CLOEXEC) == -1 {
      close(fds[0])
      close(fds[1])
      return nil
    }
    return socket ? (fds[0], fds[1]) : (fds[1], fds[0])
  }

  static func step(_ name: String, started: TimeInterval, _ detail: AgentJSONObject = [:]) {
    var entry = detail
    entry["step"] = name
    entry["ms"] = Int(((clock.systemUptime - started) * 1000).rounded())
    steps.append(entry)
  }

  static func fail(_ message: String) { failures.append(message) }

  static var fixtures: [(pid: pid_t, life: Int32, label: String)] = []

  static func finish(_ helper: pid_t?, _ pipes: [Int32]) -> Never {
    for fixture in fixtures { close(fixture.life) }
    for descriptor in pipes { close(descriptor) }
    // Only signal a still-owned child. waitpid returns ECHILD for a
    // reaped process, so a recycled PID can never be a cleanup target.
    func reap(_ pid: pid_t, _ label: String) {
      var status: Int32 = 0
      for signal in [0, SIGTERM, SIGKILL] {
        let deadline = clock.systemUptime + (signal == 0 ? 5 : 1)
        while true {
          let result = waitpid(pid, &status, WNOHANG)
          if result == pid {
            // waitpid without WUNTRACED reports termination. A child killed
            // by a signal has no exit code, so report the shell convention.
            let termination = Int(status & 0x7f)
            let code = termination == 0 ? Int((status >> 8) & 0xff) : 128 + termination
            if termination != 0 { summary[label + "Signal"] = termination }
            if code != 0 { fail("\(label) exited with status \(code)") }
            summary[label + "Exit"] = code
            summary[label + "Reaped"] = true
            return
          }
          if result < 0 {
            if errno == EINTR { continue }
            fail("\(label) was not an owned child")
            return
          }
          if clock.systemUptime >= deadline { break }
          RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
        }
        if signal == SIGKILL { fail("\(label) did not exit"); return }
        if signal == 0 { fail("\(label) did not exit after its liveness pipe closed") }
        kill(pid, signal == 0 ? SIGTERM : SIGKILL)
      }
    }
    for fixture in fixtures { reap(fixture.pid, fixture.label) }
    if let helper { reap(helper, "helper") }
    summary["steps"] = steps
    summary["failures"] = failures
    summary["ok"] = failures.isEmpty
    if let data = try? JSONSerialization.data(withJSONObject: summary, options: [.prettyPrinted, .sortedKeys]) {
      print(String(decoding: data, as: UTF8.self))
    }
    exit(failures.isEmpty ? 0 : 1)
  }

  static func launch(_ fixturePath: String, label: String) -> pid_t {
    let started = clock.systemUptime
    guard let fixtureLife = descriptors() else {
      fail("could not create the test window liveness pipe")
      finish(nil, [])
    }
    guard let fixture = spawn(fixturePath, ["--show-fixture", String(getpid())], stdin: fixtureLife.remote, fd3: nil,
                              environment: ["PATH": "/usr/bin:/bin", "PERSI_AGENT_LIVE": "1"]) else {
      fail("fixture app did not start")
      finish(nil, [fixtureLife.remote, fixtureLife.local])
    }
    close(fixtureLife.remote)
    fixtures.append((fixture, fixtureLife.local, label))
    summary[label + "Pid"] = Int(fixture)
    let frontDeadline = clock.systemUptime + 8
    while NSWorkspace.shared.frontmostApplication?.processIdentifier != fixture && clock.systemUptime < frontDeadline {
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
    }
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier == fixture
    step(label, started: started, ["frontmost": front])
    guard front else {
      fail("the test window never gained focus")
      finish(nil, [])
    }
    return fixture
  }

  static func run(helper path: String, fixture fixturePath: String, companion: String, mode: String) -> Never {
    summary["mode"] = mode
    let started = clock.systemUptime
    let second = launch(companion, label: "secondFixture")
    let fixture = launch(fixturePath, label: "fixture")
    guard let pair = descriptors(socket: true) else {
      fail("could not create the helper socket")
      finish(nil, [])
    }
    guard let helperLife = descriptors() else {
      fail("could not create the helper liveness pipe")
      finish(nil, [pair.local, pair.remote])
    }
    guard let helper = spawn(path, ["--agent"], stdin: helperLife.remote, fd3: pair.remote,
                             environment: ["PERSI_AGENT_PIPE": "3", "PATH": "/usr/bin:/bin"]) else {
      fail("helper did not start")
      finish(nil, [helperLife.remote, helperLife.local, pair.local, pair.remote])
    }
    close(helperLife.remote)
    close(pair.remote)
    let socket = pair.local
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
    let close = { finish(helper, [helperLife.local, socket]) }

    var t = clock.systemUptime
    let hello = send(["op": "hello", "version": AgentWire.version, "mode": mode])
    step("hello", started: t, ["reply": hello ?? NSNull()])
    guard let hello, hello["error"] == nil else {
      fail("hello failed")
      close()
    }
    t = clock.systemUptime
    let check = send(["op": "permissions", "action": "check"])
    step("permissions", started: t, ["reply": check ?? NSNull()])
    t = clock.systemUptime
    let start = send(["op": "start", "mode": mode, "speak": false, "recipients": ["Local check"]])
    step("start", started: t, ["reply": start ?? NSNull()])
    guard start?["started"] as? Bool == true else {
      fail("start refused: \(start?["error"] ?? "no reply")")
      close()
    }
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == fixture else {
      fail("the test window lost focus")
      close()
    }

    t = clock.systemUptime
    let observe = send(["op": "observe", "elements": true])
    let elements = observe?["elements"] as? [AgentJSONObject] ?? []
    let app = observe?["app"] as? AgentJSONObject
    let ours = app?["pid"] as? Int == Int(fixture)
    let names = ours ? elements.compactMap { $0["name"] as? String } : []
    step("observe", started: t, ["withheld": observe?["withheld"] ?? NSNull(), "error": observe?["error"] ?? NSNull(),
                                 "app": (ours ? app : nil) ?? NSNull(), "elements": elements.count,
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

    func stopAndClose() -> Never {
      let requested = clock.systemUptime
      let cancelled = send(["op": "cancel", "generation": 1])
      step("cancel", started: requested, ["reply": cancelled ?? NSNull()])
      if cancelled?["stopped"] as? Bool != true || cancelled?["released"] as? Bool != true {
        fail("cancel: \(cancelled?["error"] ?? "stop or release not confirmed")")
      }
      inbox.lock.lock()
      summary["events"] = inbox.events.map { $0["event"] ?? "invalid" }
      inbox.lock.unlock()
      summary["totalMs"] = Int(((clock.systemUptime - started) * 1000).rounded())
      close()
    }
    if mode == "act" {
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
      guard (after?["app"] as? AgentJSONObject)?["pid"] as? Int == Int(fixture) else {
        fail("the test window lost focus before verification")
        close()
      }
      let result = (after?["elements"] as? [AgentJSONObject] ?? []).compactMap { $0["name"] as? String }
        .first { $0.hasPrefix("Results for") || $0 == "No results" }
      step("result", started: t, ["label": result ?? NSNull()])
      if result != "Results for Jev" { fail("result label reads \(result ?? "nothing")") }
      if !failures.isEmpty { stopAndClose() }
    }
    if let target = elements.first(where: { $0["n"] as? Int == button }),
       let x = target["x"] as? Int, let y = target["y"] as? Int, let w = target["w"] as? Int, let h = target["h"] as? Int {
      t = clock.systemUptime
      let inked = send(["op": "ink", "obs": obs, "shape": "highlight",
                        "geometry": ["x": max(0, x), "y": max(0, y), "w": max(1, w), "h": max(1, h)], "label": "Search"])
      step("ink", started: t, ["reply": inked ?? NSNull()])
      if inked?["drawn"] as? Bool != true { fail("ink: \(inked?["error"] ?? "not drawn")") }
    } else { fail("missing Search highlight target") }

    if mode == "guide" {
      // Guide can point to Search but must refuse even a valid Act request.
      t = clock.systemUptime
      let refusal = send(["op": "act", "obs": obs, "dryRun": false,
                          "command": ["verb": "arrange", "layout": "left", "apps": [] as [String]]])
      step("guide refusal", started: t, ["reply": refusal ?? NSNull()])
      if refusal?["error"] as? String != "guide_mode" { fail("Guide did not refuse window layout") }
      stopAndClose()
    }

    // Require both unique, freshly generated bundle names to still
    // identify our own children. Never choose a user's app by name.
    func fixtureName(_ pid: pid_t, _ path: String) -> String? {
      let url = URL(fileURLWithPath: path).resolvingSymlinksInPath()
      let name = url.deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingPathExtension().lastPathComponent
      let matches = NSWorkspace.shared.runningApplications.filter {
        $0.activationPolicy == .regular && $0.localizedName?.lowercased() == name.lowercased()
      }
      guard matches.count == 1, let app = matches.first, app.processIdentifier == pid,
            app.executableURL?.resolvingSymlinksInPath().path == url.path else { return nil }
      return name
    }
    func frame(_ pid: pid_t) -> CGRect? {
      let ax = AgentAX(budget: 0.35)
      let owner = AXUIElementCreateApplication(pid)
      guard let window = ax.element(owner, kAXMainWindowAttribute) ?? ax.element(owner, kAXFocusedWindowAttribute),
            AgentAX.pid(window) == pid, let bounds = ax.frame(window),
            LiveElements.windowID(pid: pid, frame: bounds) != nil else { return nil }
      return bounds
    }
    // Fill between the two layouts so a split actually moves both windows.
    for layout in [AgentLayout.left, .fill, .pair] {
      let fresh = send(["op": "observe", "elements": true])
      guard (fresh?["app"] as? AgentJSONObject)?["pid"] as? Int == Int(fixture),
            let windowObs = fresh?["obs"] as? String,
            let firstName = fixtureName(fixture, fixturePath), let secondName = fixtureName(second, companion),
            NSWorkspace.shared.frontmostApplication?.processIdentifier == fixture else {
        fail("lost fixture identity or focus before " + layout.rawValue)
        break
      }
      let names = layout == .pair ? [firstName, secondName] : []
      t = clock.systemUptime
      let reply = send(["op": "act", "obs": windowObs, "dryRun": false,
                        "command": ["verb": "arrange", "layout": layout.rawValue, "apps": names]])
      step(layout.rawValue, started: t, ["reply": reply ?? NSNull()])
      guard reply?["outcome"] as? String == "done" else {
        fail("\(layout.rawValue): \(reply?["reason"] ?? reply?["error"] ?? reply?["outcome"] ?? "no reply")")
        break
      }
      guard let left = frame(fixture) else {
        fail("could not verify the first fixture frame after " + layout.rawValue)
        break
      }
      var frames = [left]
      if layout == .pair {
        guard let right = frame(second) else {
          fail("could not verify the second fixture frame after the split")
          break
        }
        frames.append(right)
        if abs(left.maxX - right.minX) > 1 || abs(left.width - right.width) > 1
          || abs(left.minY - right.minY) > 1 || abs(left.height - right.height) > 1 {
          fail("fixture windows do not form a 50/50 split")
        }
      }
      summary[layout.rawValue + "Frames"] = frames.map { [$0.minX, $0.minY, $0.width, $0.height] }
    }
    guard failures.isEmpty else { stopAndClose() }
    // Switch only to our already running second copy. Verify focus separately.
    let final = send(["op": "observe", "elements": true])
    guard (final?["app"] as? AgentJSONObject)?["pid"] as? Int == Int(fixture),
          let current = final?["obs"] as? String, let name = fixtureName(second, companion),
          NSWorkspace.shared.frontmostApplication?.processIdentifier == fixture else {
      fail("lost the test windows before activation")
      stopAndClose()
    }
    t = clock.systemUptime
    let switched = send(["op": "act", "obs": current, "dryRun": false,
                         "command": ["verb": "open", "name": name]])
    while NSWorkspace.shared.frontmostApplication?.processIdentifier == fixture && clock.systemUptime - t < 2 {
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.01))
    }
    let active = NSWorkspace.shared.frontmostApplication?.processIdentifier == second
    step("activate", started: t, ["reply": switched ?? NSNull(), "frontmost": active])
    let opened = switched?["opened"] as? AgentJSONObject
    if switched?["outcome"] as? String != "done" || !active || opened?["pid"] as? Int != Int(second)
      || opened?["bundleId"] as? String != NSRunningApplication(processIdentifier: second)?.bundleIdentifier {
      fail("did not activate the second fixture")
    }
    stopAndClose()
  }
}
