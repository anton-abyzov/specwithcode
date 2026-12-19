import AppKit
import AVFoundation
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
    // Comments may quote values ("openai-realtime"); only the list's own strings count.
    let body = String(text[open.upperBound..<close.lowerBound])
      .replacingOccurrences(of: #"/\*[\s\S]*?\*/|//[^\n]*"#, with: "", options: .regularExpression)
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
      apps(folder)
      maps()
      windows()
      luma()
      ledgerAndLatch()
      takeover()
      speech()
      listenTurn()
      micNotices()
      capture()
      recordings()
      secureNames()
      typing(folder)
      ink()
      flight()
      markMotion()
      textLayout()
      channel()
      nestedClick()
      rules()
      keys()
      permissions()
      gestures(folder)
      labelsAndChords(folder)
      lostTapReleases()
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
    // protocol.ts chordLeavesSharedApp reads the same rows: both sides keep one app's keys in it.
    let chords = (fixtures["oneAppChords"] as? AgentJSONObject)?["rows"] as? [AgentJSONObject] ?? []
    expect(chords.count >= 30, "fixtures.json has oneAppChords rows")
    for row in chords {
      let keys = row["keys"] as? [String] ?? []
      expect(AgentShare.leavesApp(keys) == (row["leaves"] as? Bool), "one-app chord " + keys.joined(separator: "+"))
      expect(AgentShare.permits(.press(keys, then: nil)) == (row["leaves"] as? Bool == false),
             "a one-app session refuses " + keys.joined(separator: "+"))
      // An allowed chord stays allowed as the stroke it posts on US positions.
      if row["leaves"] as? Bool == false {
        expect(AgentKeys.chord(keys, layout: [:]).map(AgentShare.leaves) == false,
               "the stroke of " + keys.joined(separator: "+") + " stays allowed")
      }
    }
    // The stroke decides whatever the layout: US types # $ % ^ with shift on the 3 to 6 keys, and
    // AZERTY types " on the 3 key and 3 with shift.
    let usShifted: AgentKeys.Layout = ["#": (20, true), "$": (21, true), "%": (23, true), "^": (22, true)]
    for keys in [["cmd", "#"], ["cmd", "$"], ["cmd", "%"], ["cmd", "^"], ["cmd", "shift", "#"], ["cmd", "ctrl", "#"]] {
      expect(AgentKeys.chord(keys, layout: usShifted).map(AgentShare.leaves) == true,
             "the stroke of " + keys.joined(separator: "+") + " is a screenshot shortcut")
    }
    let azerty: AgentKeys.Layout = ["\"": (20, false), "3": (20, true), "&": (18, false), "a": (12, false)]
    expect(AgentKeys.chord(["ctrl", "\""], layout: azerty).map(AgentShare.leaves) == true
      && !AgentShare.leavesApp(["ctrl", "\""]), "AZERTY ctrl+\" is the Desktop 3 shortcut by its stroke alone")
    expect(AgentKeys.chord(["cmd", "3"], layout: azerty).map(AgentShare.leaves) == true,
           "AZERTY cmd+3 posts cmd+shift on the 3 key")
    expect(AgentKeys.chord(["cmd", "a"], layout: azerty).map(AgentShare.leaves) == false
      && AgentKeys.chord(["cmd", "&"], layout: azerty).map(AgentShare.leaves) == false,
           "AZERTY cmd+a and cmd+& stay in the app")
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
    // The rows for the new operations live beside the main lists until both sides read them.
    let nextRequests = fixtures["helperRequestsNext"] as? [AgentJSONObject] ?? []
    let nextMessages = fixtures["helperMessagesNext"] as? [AgentJSONObject] ?? []
    expect(nextRequests.count >= 19 && nextMessages.count >= 17, "next fixture counts")
    // 1953 GPT-Live voice rows, kept in their own lists as protocol.ts keeps its voice ops.
    let voiceRequests = fixtures["helperRequestsVoice"] as? [AgentJSONObject] ?? []
    let voiceMessages = fixtures["helperMessagesVoice"] as? [AgentJSONObject] ?? []
    expect(voiceRequests.count >= 7 && voiceMessages.count >= 10, "voice fixture counts")
    for fixture in requests + nextRequests + voiceRequests {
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
    for fixture in messages + nextMessages + voiceMessages {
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
    // The helper never sends a capability outside the contract; the desktop drops one it does not know.
    expect(AgentWire.encode(["id": 1, "op": "hello", "version": AgentWire.version, "capabilities": ["drive"],
                             "permissions": ["microphone": "granted", "speech": "granted", "screen": "relaunch",
                                             "accessibility": "missing", "inputMonitoring": "notRequired"]]) == nil,
           "unknown capability is never sent")
    expect(AgentWire.encode(["id": 1, "op": "ink", "drawn": true, "url": "a/b"]) == nil, "extra key refused")
    expect(AgentWire.encode(["event": "final", "utterance": 1, "revision": 2, "text": ""]) != nil,
           "an empty final is a cancel")
    expect(AgentWire.parseRequest("{\"id\":1,\"op\":\"hello\",\"version\":1,\"mode\":\"guide\",\"x\":null}") == nil,
           "a null extra key is still a key")
    expect(AgentWire.parseRequest("{\"id\":true,\"op\":\"hello\",\"version\":1,\"mode\":\"guide\"}") == nil,
           "booleans are not ids")
    expect(AgentText.prefix("ab\u{1F600}c", units: 3) == "ab", "UTF-16 prefix keeps whole characters")
    expect(AgentText.line("  a\u{0007}b\u{2028}c  ", max: 10) == "a b c", "control characters fold to spaces")
    // M3-08: one row per measured shape in JarvisTerms; everything else stays byte for byte.
    for (heard, final, meant) in [
      ("Open the hub releases page for Persi", true, "Open the GitHub releases page for Persi"),
      ("Open up releases page for person", true, "Open GitHub releases page for Persi"),
      ("Open GitHub releases pages as for Pessy.", false, "Open GitHub releases pages as for Persi."),
      ("Percy Jarvis, open GitHub", false, "Persi Jarvis, open GitHub"),
      ("Percy Jarvis. Open up releases page for person", true, "Persi Jarvis. Open up releases page for person"),
    ] {
      let fixed = JarvisTerms.correct(heard, final: final)
      expect(fixed == meant, "term fix: \(heard) -> \(fixed)")
    }
    // One row per guard: a plain sentence, then each way a shape must not match.
    for (said, final) in [
      ("Percy Jackson is a book", true),
      ("Press Jarvis button", true),
      ("Open up releases page on GitLab", true),
      ("Open the up releases page for person", true),
      ("Show up releases page for person", true),
      ("Open the hub releases page for Docker", true),
      ("Percy Jarvis: open GitHub", true),
      ("Open GitHub releases page for person...", true),
      ("Jarvis: open up releases page for person", true),
      ("Type open the hub releases page for person", true),
      ("Open up, releases page for person", true),
      ("Open GitHub releases page for person,", true),
      ("Open GitHub releases page for person who filed it", true),
      ("Open GitHub releases page for person\u{2019}s", true),
      ("Open GitHub releases page for person", false),
      ("Open\tGitHub releases page for person", true),
    ] {
      let fixed = JarvisTerms.correct(said, final: final)
      expect(fixed == said, "term fix leaves: \(said) -> \(fixed)")
    }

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
      ("LIVE_AGENT_SPEECH_FALLBACK_REASONS", AgentWire.speechFallbackReasons),
      ("LIVE_AGENT_SPEECH_KEY_LOST_REASONS", AgentWire.speechKeyLostReasons),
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
    // open, visit and openFolder: a development Electron host is refused by location before it runs.
    let devHost = URL(fileURLWithPath: "/tmp/example/node_modules/electron/dist/Electron.app")
    expect(AgentExclusions.isHostApp(bundle: "com.github.Electron", url: devHost, host: devHost),
           "the development Electron host is the host")
    expect(!AgentExclusions.isHostApp(bundle: "com.github.Electron",
                                      url: URL(fileURLWithPath: "/Applications/Other.app"), host: devHost),
           "another Electron app is not the host")
    expect(AgentExclusions.isHostApp(bundle: "com.specweave.studio", url: nil, host: nil), "a Persi bundle is the host")
  }

  // MARK: Apps and folders

  /// `APP_ALIASES` as written in appNames.ts: `  key: ["a", "b"],` rows.
  static func tsAliases(_ text: String) -> [String: [String]] {
    guard let start = text.range(of: "APP_ALIASES"),
          let end = text.range(of: "};", range: start.upperBound..<text.endIndex) else { return [:] }
    var table: [String: [String]] = [:]
    let row = try! NSRegularExpression(pattern: #"^\s*"?([a-z0-9]+)"?: \[([^\]]*)\],?$"#, options: [.anchorsMatchLines])
    let quoted = try! NSRegularExpression(pattern: "\"([^\"]*)\"")
    let body = String(text[start.upperBound..<end.lowerBound])
    for match in row.matches(in: body, range: NSRange(body.startIndex..., in: body)) {
      guard let key = Range(match.range(at: 1), in: body), let list = Range(match.range(at: 2), in: body) else { continue }
      let items = String(body[list])
      table[String(body[key])] = quoted.matches(in: items, range: NSRange(items.startIndex..., in: items)).compactMap {
        Range($0.range(at: 1), in: items).map { String(items[$0]) }
      }
    }
    return table
  }

  static func apps(_ folder: String) {
    let names = source(folder, "appNames.ts")
    let aliases = tsAliases(names)
    expect(aliases.count >= 50 && aliases == AgentAppNames.aliases, "APP_ALIASES mirror")
    expect(tsNumber(names, "LIVE_AGENT_MAX_APP_INDEX") == AgentAppNames.maxIndex, "app index cap")
    expect(tsNumber(names, "LIVE_AGENT_MAX_APP_NAMES") == AgentAppNames.maxNames, "names per app")
    expect(tsNumber(names, "LIVE_AGENT_MAX_CHOICES") == AgentAppNames.maxChoices, "choices")
    let protocolText = source(folder, "protocol.ts")
    expect(tsList(protocolText, "LIVE_AGENT_CHANGE_KINDS") == AgentWire.changeKinds, "change kinds")
    expect(tsList(protocolText, "LIVE_AGENT_UTTERANCE_ENDS") == AgentWire.utteranceEnds, "utterance ends")
    expect(tsNumber(protocolText, "LIVE_AGENT_MAX_FOLDER_RESULTS") == AgentWire.maxFolderResults
      && tsNumber(protocolText, "LIVE_AGENT_MAX_FOLDER_QUERY") == AgentWire.maxFolderQuery
      && tsNumber(protocolText, "LIVE_AGENT_MAX_FOLDER_PATH") == AgentWire.maxFolderPath, "folder limits")

    // The same synthetic Mac as openApps.test.ts: both sides answer the same way.
    let app = { (id: String, names: [String], running: Bool) in
      AgentAppEntry(bundleId: id, names: names, running: running, url: nil)
    }
    let index = [
      app("com.microsoft.VSCode", ["Visual Studio Code", "Code"], true),
      app("com.google.Chrome", ["Google Chrome"], false), app("us.zoom.xos", ["zoom.us"], false),
      app("com.microsoft.Word", ["Microsoft Word"], false), app("com.microsoft.Excel", ["Microsoft Excel"], false),
      app("com.microsoft.teams2", ["Microsoft Teams"], false), app("com.apple.MobileSMS", ["Messages"], false),
      app("com.apple.systempreferences", ["System Settings"], false), app("com.apple.Safari", ["Safari"], false),
      app("com.apple.Notes", ["Notes"], false), app("com.apple.Music", ["Music"], false),
      app("com.apple.QuickTimePlayerX", ["QuickTime Player"], false), app("com.spotify.client", ["Spotify"], false),
      app("com.tinyspeck.slackmacgap", ["Slack"], false), app("com.todesktop.230313mzl4w4u92", ["Cursor"], false),
      app("com.apple.dt.Xcode", ["Xcode"], false), app("com.apple.finder", ["Finder"], false),
      app("com.apple.Terminal", ["Terminal"], false), app("com.figma.Desktop", ["Figma"], false),
      app("com.apple.iWork.Pages", ["Pages"], false), app("com.apple.iWork.Numbers", ["Numbers"], false),
    ]
    func opened(_ query: String, _ list: [AgentAppEntry] = index) -> String {
      switch AgentAppNames.match(query, list) {
      case .one(let entry, _): return entry.bundleId
      case .choose: return "choose"
      case .none: return "none"
      }
    }
    let calendar = app("com.apple.iCal", ["Calendar"], false)
    let windows = app("com.parallels.winapp.calendar", ["Calendar"], true)
    let proxy = AgentAppEntry.place(path: "/Users/test/Applications (Parallels)/Win/Calendar.app", bundleId: "vm.test")
    expect(proxy == .proxy, "a Windows shortcut can also be identified by its folder")
    expect(opened("Calendar", [windows, calendar]) == calendar.bundleId &&
           opened("calendar", [calendar, windows]) == calendar.bundleId &&
           opened("Apple Calendar", [windows, calendar]) == calendar.bundleId,
           "running Windows Calendar never beats Mac Calendar")
    expect(opened("Calendar", [windows]) == windows.bundleId, "a unique Windows app is still selectable")
    expect(opened("Calendar", [app("org.one", ["Calendar"], false), app("org.two", ["Calendar"], false)]) == "choose",
           "a genuine equal-rank tie must still ask")
    expect(opened("Calendar", [app("org.active", ["Calendar"], true), calendar]) == "org.active",
           "a running Mac app wins a name tie")
    expect(AgentMessages.appEntry(windows.json), "place survives app entry validation")
    var invalid = windows.json
    invalid["place"] = "/Applications/example.app"
    expect(!AgentMessages.appEntry(invalid), "a folder path cannot cross as a place")
    for (query, id) in [
      ("Visual Studio Code", "com.microsoft.VSCode"), ("visual studio code", "com.microsoft.VSCode"),
      ("Code", "com.microsoft.VSCode"), ("VS Code", "com.microsoft.VSCode"), ("VSCode", "com.microsoft.VSCode"),
      ("vs code app", "com.microsoft.VSCode"), ("the VS Code application", "com.microsoft.VSCode"),
      ("visual studio", "com.microsoft.VSCode"), ("Visual Studio Code.app", "com.microsoft.VSCode"),
      ("com.microsoft.VSCode", "com.microsoft.VSCode"), ("Chrome", "com.google.Chrome"),
      ("google chrome", "com.google.Chrome"), ("Zoom", "us.zoom.xos"), ("zoom.us", "us.zoom.xos"),
      ("Word", "com.microsoft.Word"), ("Excel", "com.microsoft.Excel"), ("Teams", "com.microsoft.teams2"),
      ("iMessage", "com.apple.MobileSMS"), ("Messages", "com.apple.MobileSMS"),
      ("System Preferences", "com.apple.systempreferences"), ("system settings", "com.apple.systempreferences"),
      ("QuickTime", "com.apple.QuickTimePlayerX"), ("x code", "com.apple.dt.Xcode"), ("safary", "com.apple.Safari"),
      ("spotifi", "com.spotify.client"), ("slak", "com.tinyspeck.slackmacgap"), ("Figmma", "com.figma.Desktop"),
      ("Cursor", "com.todesktop.230313mzl4w4u92"), ("Nots", "com.apple.Notes"), ("Terminal", "com.apple.Terminal"),
    ] {
      expect(opened(query) == id, "\(query) opens \(id), got \(opened(query))")
    }
    let insiders = index + [app("com.microsoft.VSCodeInsiders", ["Visual Studio Code - Insiders", "Code - Insiders"], false)]
    if case .one(_, let tier) = AgentAppNames.match("VS Code", insiders) {
      expect(tier == .alias, "an alias names the preferred app")
    } else { expect(false, "VS Code with Insiders installed is still one app") }
    if case .choose(let entries, _) = AgentAppNames.match("visual studio", insiders) {
      expect(entries.map(\.bundleId) == ["com.microsoft.VSCode", "com.microsoft.VSCodeInsiders"], "a tie lists both")
    } else { expect(false, "two apps that fit as well are a tie") }
    expect(opened("Metter", [app("a.one", ["Matter"], false), app("a.two", ["Mutter"], false)]) == "choose",
           "a spelling tie is never a guess")
    expect(opened("Lotion", [app("a.one", ["Notion"], false), app("a.two", ["Motion"], false)]) == "none",
           "a spelling match keeps the first sound")
    expect(opened("Nte") == "none" && opened("zz") == "none" && opened("Photoshop") == "none", "no confident guess")
    // The helper's own fallback: a spelling match must start with the same sound.
    let noXcode = index.filter { $0.bundleId != "com.apple.dt.Xcode" }
    expect(opened("Xcode", noXcode) == "none" && opened("x code", noXcode) == "none",
           "the shared rule never reads Xcode as Code (t80)")
    let spoken = [app("us.zoom.xos", ["zoom.us"], false), app("com.google.Chrome", ["Google Chrome", "Chrome"], false),
                  app("com.spotify.client", ["Spotify"], false), app("com.spotify.installer", ["Install Spotify"], false),
                  app("org.example.work", ["Work"], false), app("com.apple.Passwords", ["Passwords"], false)]
    expect(opened("zoom dot us", spoken) == "us.zoom.xos" && opened("Chrome browser", spoken) == "com.google.Chrome"
      && opened("spotifi", spoken) == "com.spotify.client" && opened("Word", spoken) == "none"
      && opened("1Password", spoken) == "none" && opened("crome", spoken) == "com.google.Chrome",
           "spoken forms, installers and known names mirror appNames.ts (t80)")
    if case .none = AgentAppNames.match("Xcode", noXcode, strict: true) {} else {
      expect(false, "the helper never opens Code for Xcode")
    }
    for query in ["safary", "spotifi", "slak", "Figmma", "Nots"] {
      if case .one = AgentAppNames.match(query, index, strict: true) {} else {
        expect(false, "\(query) still resolves in the helper")
      }
    }
    expect(AgentAppNames.editDistance("slak", "slack") == 1 && AgentAppNames.editDistance("teh", "the") == 1
      && AgentAppNames.editDistance("abc", "xyz", max: 1) == 2, "edit distance")
    expect(AgentAppNames.words("iTerm2") == ["iterm", "2"] && AgentAppNames.words("Caf\u{e9} & Bar.app") == ["cafe", "and", "bar"],
           "name words")
    expect(AgentAppNames.heard("spotify") == "spotifi" && AgentAppNames.heard("photoshoppe") == "fotoshope", "hearing folds")
    // The folder search's own ranking, with Persi's project rule mirrored.
    if case .one(let i, _) = AgentAppNames.matchFolder("my website repo", ["billing-service", "website"]) {
      expect(i == 1, "a folder name without its noun")
    } else { expect(false, "a folder matches by name") }

    // The helper resolves only one clear winner; a tie or nothing found is refused by reason.
    let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    defer { try? FileManager.default.removeItem(at: temporary) }
    do {
      let apps = temporary.appendingPathComponent("Applications")
      let suite = apps.appendingPathComponent("Sample Suite")
      for (folder, file, id, name) in [(apps, "Sample Editor", "org.example.sample.editor", "Sample Editor"),
                                       (apps, "zoom.us", "org.example.sample.meet", "zoom.us"),
                                       (suite, "Sample Sheets", "org.example.sample.sheets", "Sample Sheets"),
                                       (apps, "Broken", "not a bundle id", "Broken")] {
        let contents = folder.appendingPathComponent(file + ".app/Contents")
        try FileManager.default.createDirectory(at: contents, withIntermediateDirectories: true)
        let plist: NSDictionary = ["CFBundleIdentifier": id, "CFBundleName": name, "CFBundlePackageType": "APPL",
                                   "CFBundleDisplayName": name + "\u{0007}"]
        plist.write(to: contents.appendingPathComponent("Info.plist"), atomically: true)
      }
      try FileManager.default.createDirectory(at: apps.appendingPathComponent(".Hidden.app/Contents"),
                                              withIntermediateDirectories: true)
      let running = [AgentAppIndex.Running(bundleId: "org.example.sample.meet", name: "Meet", url: nil, regular: true),
                     AgentAppIndex.Running(bundleId: "org.example.sample.agent", name: "Agent", url: nil, regular: false),
                     AgentAppIndex.Running(bundleId: "org.example.sample.chat", name: "Sample Chat", url: nil, regular: true)]
      let built = AgentAppIndex.build(folders: [apps.path], spotlight: [], running: running, finder: "/nonexistent")
      let ids = built.map(\.bundleId)
      expect(ids == ["org.example.sample.editor", "org.example.sample.sheets", "org.example.sample.meet",
                     "org.example.sample.chat"] || Set(ids) == ["org.example.sample.editor", "org.example.sample.sheets",
                                                               "org.example.sample.meet", "org.example.sample.chat"],
             "one level deep, no hidden or invalid bundles, running apps added: \(ids)")
      let meet = built.first { $0.bundleId == "org.example.sample.meet" }
      expect(meet?.running == true && meet?.names.contains("Meet") == true, "a running app is marked and named")
      expect(built.allSatisfy { $0.names.allSatisfy { AgentJSON.label($0, 200) != nil } }, "names are clean labels")
      expect(built.allSatisfy { AgentMessages.appEntry($0.json) } && built.allSatisfy { $0.json["path"] == nil },
             "index entries carry no path")
      expect(AgentAppIndex.build(folders: [apps.path], spotlight: [], running: [], finder: "/nonexistent")
        .allSatisfy { !$0.running }, "nothing running")
      let editor = AgentAppIndex.resolve("sample editor", in: built)
      expect(editor.url?.lastPathComponent == "Sample Editor.app" && editor.reason == nil, "an exact name resolves")
      expect(AgentAppIndex.resolve("Zoom", in: built).url?.lastPathComponent == "zoom.us.app",
             "the first word of a name finds the app when the alias's own app is absent")
      expect(AgentAppIndex.resolve("sample", in: built).reason == "app_ambiguous", "a tie is refused, not guessed")
      expect(AgentAppIndex.resolve("nothing like it", in: built).reason == "app_not_found", "nothing found")
    } catch { expect(false, "could not prepare synthetic apps: \(error)") }
    expect(AgentAppIndex.admitsSpotlightPath("/Users/someone/Applications/Sample.app")
      && !AgentAppIndex.admitsSpotlightPath("/Applications/Big.app/Contents/Helpers/Small.app")
      && !AgentAppIndex.admitsSpotlightPath("/Users/someone/Library/Caches/Tool.app")
      && !AgentAppIndex.admitsSpotlightPath("/System/Library/CoreServices/Dock.app")
      && !AgentAppIndex.admitsSpotlightPath("/Users/someone/.Trash/Old.app"), "Spotlight apps outside other apps only")

    // Folders: the path rule mirrors isFolderPath, and the helper checks the disk again.
    for path in ["relative/billing", "/Users/someone/.ssh", "/Applications/Visual Studio Code.app/Contents",
                 "/Users/someone/work/node_modules/x", "/Users/someone/Library/Mail", "/System/Library",
                 "/Users/someone/work/../secrets", "/Users/someone/work/", "/", "/tmp/x", "/Users/a\u{0007}b"] {
      expect(!AgentFolderPath.allowed(path), "not a folder to open: \(path)")
    }
    expect(AgentFolderPath.allowed("/Users/someone/work/billing") && AgentFolderPath.allowed("/Volumes/Disk/Projects"),
           "plain folders")
    expect(LiveInput.folderTarget("/Users/someone/work/billing", isDirectory: true, isPackage: false) == nil,
           "a plain folder opens")
    expect(LiveInput.folderTarget("/Users/someone/work/billing", isDirectory: false, isPackage: false) == "not_folder",
           "a file is never opened")
    expect(LiveInput.folderTarget("/Users/someone/work/billing", isDirectory: true, isPackage: true) == "not_folder",
           "a package is never opened")
    expect(LiveInput.folderTarget("/Users/someone/.secret", isDirectory: true, isPackage: false) == "not_folder",
           "a link to a hidden folder is refused where it leads")
    expect(LiveInput.folderAppRefusal("com.apple.Terminal") == "terminal"
      && LiveInput.folderAppRefusal("com.1password.1password") == "denied_app"
      && LiveInput.folderAppRefusal("com.specweave.studio") == "denied_app"
      && LiveInput.folderAppRefusal("com.microsoft.VSCode") == nil, "folders never open in a terminal or denied app")
    expect(LiveInput.declaresFolders([["LSItemContentTypes": ["public.folder"]]])
      && LiveInput.declaresFolders([["CFBundleTypeOSTypes": ["fold"]]])
      && !LiveInput.declaresFolders([["LSItemContentTypes": ["public.plain-text"]]]), "apps that open folders")
    expect(AgentCommand.read(["verb": "openFolder", "path": "/Users/someone/work/billing", "app": NSNull()])
      == .openFolder(path: "/Users/someone/work/billing", app: nil), "Finder by default")
    expect(AgentCommand.read(["verb": "openFolder", "path": "/Users/someone/work/billing", "app": "Visual Studio Code"])
      == nil, "an app by bundle id only")
    expect(AgentRules.preview(.openFolder(path: "/Users/someone/work/billing", app: nil), target: nil, app: "")
      == "Open the folder billing", "the pill names the folder, never the path")
    // openFile: one source file, in a code editor only, never run. The lists mirror the TypeScript.
    expect(tsList(protocolText, "LIVE_AGENT_FILE_EXTENSIONS") == AgentFilePath.extensions, "file extensions mirror")
    expect(Set(tsList(names, "FOLDER_EDITOR_BUNDLE_IDS")) == AgentFiles.editors, "editors mirror appNames.ts")
    expect(AgentFiles.isEditor("com.microsoft.VSCode") && AgentFiles.isEditor("com.jetbrains.pycharm")
      && !AgentFiles.isEditor("com.apple.Terminal") && !AgentFiles.isEditor("com.apple.Safari"), "code editors")
    for path in ["/Users/someone/work/billing/main.py", "/Users/someone/work/billing/src/Program.cs"] {
      expect(AgentFilePath.allowed(path), "a source file: \(path)")
    }
    for path in ["/Users/someone/work/billing/run.sh", "/Users/someone/work/billing/tool.command",
                 "/Users/someone/work/billing", "/Users/someone/.config/main.py", "/Users/someone/work/../main.py",
                 "/Users/someone/work/Tool.app/main.py", "/tmp/main.py", "/Users/someone/work/.py"] {
      expect(!AgentFilePath.allowed(path), "not a file to open: \(path)")
    }
    expect(LiveInput.fileTarget("/Users/someone/work/billing/main.py", isRegular: true, isPackage: false) == nil,
           "a plain source file opens")
    expect(LiveInput.fileTarget("/Users/someone/work/billing/main.py", isRegular: false, isPackage: false)
      == "not_file", "a folder or a device is never opened as a file")
    expect(LiveInput.fileTarget("/Users/someone/.ssh/config.json", isRegular: true, isPackage: false) == "not_file",
           "a link to a hidden file is refused where it leads")
    expect(LiveInput.fileAppRefusal("com.apple.Terminal") == "terminal"
      && LiveInput.fileAppRefusal("com.googlecode.iterm2") == "terminal"
      && LiveInput.fileAppRefusal("com.1password.1password") == "denied_app"
      && LiveInput.fileAppRefusal("org.python.PythonLauncher") == "no_editor"
      && LiveInput.fileAppRefusal("com.apple.ScriptEditor2") == "no_editor"
      && LiveInput.fileAppRefusal("com.apple.Automator") == "no_editor"
      && LiveInput.fileAppRefusal("com.microsoft.VSCode") == nil
      && LiveInput.fileAppRefusal("com.todesktop.230313mzl4w4u92") == nil,
           "files open only in a code editor, never in a terminal, a launcher or a script runner")
    expect(AgentCommand.read(["verb": "openFile", "path": "/Users/someone/work/billing/main.py",
                              "app": "com.microsoft.VSCode"])
      == .openFile(path: "/Users/someone/work/billing/main.py", app: "com.microsoft.VSCode"), "openFile reads")
    expect(AgentCommand.read(["verb": "openFile", "path": "/Users/someone/work/billing/run.sh", "app": NSNull()])
      == nil, "a script is never a file to open")
    expect(AgentRules.preview(.openFile(path: "/Users/someone/work/billing/main.py", app: nil), target: nil, app: "")
      == "Open the file main.py", "the pill names the file, never the path")
    expect(AgentFiles.documentPath("file:///Users/someone/work/billing/src/main%20app.py")
      == "/Users/someone/work/billing/src/main app.py"
      && AgentFiles.documentPath("/Users/someone/work/billing/main.py") == "/Users/someone/work/billing/main.py"
      && AgentFiles.documentPath("file:///Users/someone/.ssh/config") == nil
      && AgentFiles.documentPath("https://example.com/main.py") == nil
      && AgentFiles.documentPath("") == nil, "an editor's document is a plain path or nothing")
    // An older desktop never asks for the document, so it never receives a key it cannot read.
    expect(AgentFiles.readsDocument(asked: true, bundle: "com.microsoft.VSCode")
      && !AgentFiles.readsDocument(asked: false, bundle: "com.microsoft.VSCode")
      && !AgentFiles.readsDocument(asked: true, bundle: "com.apple.Safari"), "a document only when asked, only an editor's")
    if case .observe(_, _, let document)? = AgentWire.parseRequest(
      #"{"id":4,"op":"observe","elements":false,"yield":"persi","document":true}"#)?.body {
      expect(document, "observe asks for the editor's document")
    } else { expect(false, "observe with document parses") }
    expect(AgentWire.parseRequest(#"{"id":4,"op":"observe","elements":false,"document":false}"#) == nil,
           "document is only ever true")
    expect(AgentMessages.window(["id": 7, "title": "main.py", "document": "/Users/someone/work/billing/main.py"])
      && !AgentMessages.window(["id": 7, "title": "main.py", "document": "/Users/someone/.ssh/config"]),
           "the observe window carries only a plain document path")
    expect(AgentFolders.pattern("bill*ing?") == "*billing*" && AgentFolders.pattern(" * ") == nil,
           "a folder query is a name, never a pattern")
    expect(AgentFolders.order("billing", ["/Users/a/x/billing-old", "/Users/a/billing", "/Users/a/x/y/billing"])
      == ["/Users/a/billing", "/Users/a/x/y/billing", "/Users/a/x/billing-old"], "exact names, then shallower")
    expect(AgentFolders.usable("/Users/a/billing", isDirectory: { _ in true }, isPackage: { _ in false })
      && !AgentFolders.usable("/Users/a/billing", isDirectory: { _ in false }, isPackage: { _ in false })
      && !AgentFolders.usable("/Users/a/Library/billing", isDirectory: { _ in true }, isPackage: { _ in false }),
           "only plain folders are offered")

    // Fix 1: a small change beside the acted element shows on the finer grid only.
    var before = [UInt8](repeating: 200, count: FineGrid.columns * FineGrid.rows)
    let near = FineGrid.cells(covering: CGRect(x: 600, y: 400, width: 20, height: 20), width: 1280, height: 800)
    expect(near.count == 9 && near.allSatisfy { $0 >= 0 && $0 < before.count }, "a small area and its ring")
    let base = FineGrid(cells: before)
    before[near[4]] = 190
    expect(FineGrid(cells: before).changed(from: base, at: near), "a 10-step change in one cell")
    expect(!FineGrid(cells: before).changed(from: base, at: [0, 1, 2]), "elsewhere it is not a change")
    expect(!LumaGrid(cells: [UInt8](repeating: 200, count: 192)).changed(
      from: LumaGrid(cells: [UInt8](repeating: 200, count: 191) + [199])), "the coarse grid misses it")
    var store = FrameStore()
    let image = CGContext(data: nil, width: 64, height: 40, bitsPerComponent: 8, bytesPerRow: 256,
                          space: CGColorSpaceCreateDeviceRGB(),
                          bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue)!.makeImage()!
    let map = AgentDisplayMap(displayID: 1, origin: .zero, size: CGSize(width: 1280, height: 800),
                              frameWidth: 1280, frameHeight: 800)
    let grid = LumaGrid(cells: [UInt8](repeating: 200, count: 192))
    store.add(AgentFrame(image: image, t: 10, map: map), grid: grid, admitted: true, epoch: 0, fine: base)
    store.add(AgentFrame(image: image, t: 20, map: map), grid: grid, admitted: true, epoch: 0,
              fine: FineGrid(cells: before))
    let area = (rect: CGRect(x: 600, y: 400, width: 20, height: 20), width: 1280, height: 800)
    expect(store.change(after: 15, epoch: 0, region: area) == .region(20), "the acted area changed")
    expect(store.change(after: 15, epoch: 0) == .pending, "without the area the change is missed")
    expect(store.change(after: 15, epoch: 0, region: (area.rect, 640, 400)) == .pending,
           "another frame size is never compared")
    expect(AgentRules.waitChangeReply(.region(20), t: 21, targeted: true)["by"] as? String == "region"
      && AgentRules.waitChangeReply(.changed(20), t: 21, targeted: true)["by"] as? String == "frame"
      && AgentRules.waitChangeReply(.changed(20), t: 21)["by"] == nil, "by names what showed the change")
    for body in [AgentRules.waitChangeReply(.region(20), t: 21, targeted: true),
                 AgentRules.waitChangeReply(.atTarget(20), t: 21, targeted: true)] {
      var reply = body
      reply["id"] = 3
      reply["op"] = "waitChange"
      expect(AgentWire.encode(reply) != nil, "a targeted change reply passes the reader")
    }
    let bound = AgentElementValue.Baseline(obs: "o9", n: 2, value: 17, valueOnly: true)
    var changed = bound.reply(obs: "o9", n: 2, value: 18, t: 30) ?? [:]
    changed["id"] = 3
    changed["op"] = "waitChange"
    expect(AgentWire.encode(changed) != nil && changed["by"] as? String == "element"
      && changed["atTarget"] as? Bool == true, "the bound AX change proves the target on the wire")
    expect(bound.reply(obs: "o8", n: 2, value: 18, t: 30) == nil
      && bound.reply(obs: "o9", n: 1, value: 18, t: 30) == nil
      && bound.reply(obs: "o9", n: 2, value: 17, t: 30) == nil
      && bound.reply(obs: "o9", n: 2, value: nil, t: 30) == nil,
           "a different look, another element, or no verified change gives no target proof")
    let typed = AgentElementValue.evidence(role: "AXTextField", value: "s:text", title: "A", valueOnly: true)
    expect(typed != nil && typed == AgentElementValue.evidence(role: "AXTextField", value: "s:text", title: "B", valueOnly: true)
      && AgentElementValue.evidence(role: "AXTextField", value: nil, title: "B", valueOnly: true) == nil,
           "a title change or an unreadable value cannot prove typing")
    expect(AgentElementValue.secure(role: "AXSecureTextField", subrole: nil)
      && AgentElementValue.secure(role: "AXTextField", subrole: "AXSecureTextField")
      && !AgentElementValue.secure(role: "AXCheckBox", subrole: nil), "a secure field is never read")
    expect(AgentElementValue.fingerprint(role: "AXCheckBox", value: "n:0", title: "Wrap")
      != AgentElementValue.fingerprint(role: "AXCheckBox", value: "n:1", title: "Wrap"), "a toggled value differs")
    let facts: AgentJSONObject = ["id": 4, "op": "facts", "obs": "o9", "t": 1, "cursor": NSNull(),
                                  "app": ["name": "Notes", "bundleId": "com.apple.Notes", "pid": 42],
                                  "window": NSNull(), "focused": NSNull()]
    expect(AgentWire.encode(facts) != nil, "a facts reply passes the reader")
    var framed = facts
    framed["elements"] = [Any]()
    expect(AgentWire.encode(framed) == nil, "a facts reply never carries elements")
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
      let proxy = root.appendingPathComponent("Applications (Parallels)")
      let wrapper = proxy.appendingPathComponent("Paper.app/Contents")
      try fm.createDirectory(at: wrapper, withIntermediateDirectories: true)
      try Data().write(to: wrapper.appendingPathComponent("Info.plist"))
      expect(AgentAppIndex.folders.first == "/System/Applications", "lookup starts with system apps")
      expect(LiveInput.installedBundle("Paper", folders: [proxy.path, apps.path])?.path == apps.path + "/Paper.app",
             "a proxy in the first folder never hides a native app in the next")
      expect(LiveInput.installedBundle("Paper", folders: [proxy.path])?.path == proxy.path + "/Paper.app",
             "a unique proxy still resolves before the index is ready")
    } catch { expect(false, "could not prepare temporary app directories: \(error)") }
  }

  // MARK: Window steps (a fake Accessibility window; nothing here touches a real window)

  /// What a fake window reports and what a write does to it. Sizes may round to a grid, stop at
  /// a limit or ignore writes; full screen may take some polls to arrive, as the animation does.
  final class FakeWindow {
    var state: AgentWindowState
    let screen: CGRect
    var grid: CGFloat = 0
    var limit: CGSize?
    var ignoresWrites = false
    var animationPolls = 0
    var fullScreenFrame: CGRect?
    /// Frames an exit still moves through after AXFullScreen already reads false.
    var exitFrames: [CGRect] = []
    /// Frames an entry still moves through after AXFullScreen already reads true.
    var enterFrames: [CGRect] = []
    private var entering = false
    var writes: [AgentWindowWrite] = []
    private var pending: Bool?
    private var countdown = 0
    private var saved: CGRect?

    init(_ frame: CGRect, screen: CGRect, fullScreen: Bool = false, canFullScreen: Bool = true, canResize: Bool = true) {
      state = AgentWindowState(frame: frame, fullScreen: fullScreen, canFullScreen: canFullScreen, canResize: canResize)
      self.screen = screen
    }

    func post(_ list: [AgentWindowWrite]) -> (String, String?) {
      writes += list
      for write in list {
        switch write {
        case .fullScreen(let on):
          pending = on
          countdown = animationPolls
        case .size(let size):
          guard !ignoresWrites else { continue }
          var width = size.width, height = size.height
          if grid > 0 { width = (width / grid).rounded(.down) * grid; height = (height / grid).rounded(.down) * grid }
          if let limit { width = min(width, limit.width); height = min(height, limit.height) }
          state.frame.size = CGSize(width: width, height: height)
        case .position(let point):
          guard !ignoresWrites else { continue }
          state.frame.origin = point
        }
      }
      return ("done", nil)
    }

    func read() -> AgentWindowState? {
      if pending == nil, !state.fullScreen, !exitFrames.isEmpty { state.frame = exitFrames.removeFirst() }
      if pending == nil, state.fullScreen, entering {
        if enterFrames.isEmpty { state.frame = fullScreenFrame ?? screen; entering = false }
        else { state.frame = enterFrames.removeFirst() }
      }
      if let on = pending {
        if countdown > 0 { countdown -= 1 } else {
          pending = nil
          if on {
            saved = state.frame
            if enterFrames.isEmpty { state.frame = fullScreenFrame ?? screen }
            else { state.frame = enterFrames.removeFirst(); entering = true }
          } else if let saved { state.frame = saved }
          state.fullScreen = on
        }
      }
      return state
    }
  }

  /// Runs one window request against a fake on a fake clock: every pause is one 50 ms poll.
  static func drive(_ action: AgentWindowAction, _ window: FakeWindow, display: AgentWindowDisplay,
                    last: AgentWindowChange? = nil, stopAfterPost: Bool = false)
    -> (step: AgentWindowStep, outcome: String, reason: String?, frame: CGRect?, elapsed: TimeInterval,
        memory: AgentWindowChange?) {
    let before = window.state
    let step = AgentWindow.plan(action, before, display: display, last: last)
    var clock: TimeInterval = 100
    var live = true
    let result = AgentWindow.run(step, action: action, before: before, display: display,
                                 post: { writes in
                                   let posted = window.post(writes)
                                   if stopAfterPost { live = false }
                                   return posted
                                 },
                                 read: { window.read() }, live: { live }, now: { clock },
                                 pause: { clock += AgentWindow.poll })
    let memory = AgentWindow.remember(action, step: step, outcome: result.outcome, before: before.frame,
                                      measured: result.frame, last: last)
    return (step, result.outcome, result.reason, result.frame, clock - 100, memory)
  }

  static func windows() {
    // A 1512 x 982 laptop display with a 38 pt menu bar, and a 1920 x 1080 display to its right.
    let laptop = AgentWindowDisplay(frame: CGRect(x: 0, y: 0, width: 1512, height: 982),
                                    visible: CGRect(x: 0, y: 38, width: 1512, height: 944))
    let wide = AgentWindowDisplay(frame: CGRect(x: 1512, y: 0, width: 1920, height: 1080),
                                  visible: CGRect(x: 1512, y: 25, width: 1920, height: 1055))
    let start = CGRect(x: 200, y: 140, width: 900, height: 600)

    // Wire: the verb reads back to itself and anything else is refused.
    for action in AgentWindowAction.allCases {
      let command = AgentCommand.window(action)
      expect(AgentCommand.read(command.json) == command, "window \(action.rawValue) round trip")
    }
    expect(AgentCommand.read(["verb": "window", "action": "maximize"]) == nil, "only the listed window actions")
    expect(AgentCommand.read(["verb": "window", "action": "full", "app": "Safari"]) == nil, "window takes no app")
    expect(AgentCommand.read(["verb": "window"]) == nil, "window needs an action")

    // Display choice: most of the area wins, and a window on no display goes to the nearest.
    let straddling = CGRect(x: 1300, y: 100, width: 800, height: 500)
    expect(AgentWindow.display(for: straddling, among: [laptop, wide]) == wide, "the display that holds most of it")
    expect(AgentWindow.display(for: CGRect(x: -900, y: 100, width: 400, height: 300), among: [laptop, wide]) == laptop,
           "a window off every display goes to the nearest")
    expect(AgentWindow.display(for: start, among: []) == nil, "no display, no target")

    // 1. Settable AXFullScreen: one write, read back within the animation time.
    let plain = FakeWindow(start, screen: laptop.frame)
    plain.animationPolls = 8
    var run = drive(.full, plain, display: laptop)
    expect(run.step == .fullScreen(true) && plain.writes == [.fullScreen(true)], "maximize sets AXFullScreen")
    expect(run.outcome == "done" && run.reason == nil && run.frame == laptop.frame, "full screen is read back")
    expect(run.memory == AgentWindowChange(before: start, set: nil), "full screen is remembered for put it back")
    // Put it back after full screen leaves full screen, and macOS restores the frame.
    run = drive(.restore, plain, display: laptop, last: run.memory)
    expect(run.step == .fullScreen(false) && run.outcome == "done" && plain.state.frame == start && run.memory == nil,
           "put it back leaves full screen")

    // 2. No full screen in this app: fill instead, and say so.
    let noFull = FakeWindow(start, screen: laptop.frame, canFullScreen: false)
    run = drive(.full, noFull, display: laptop)
    expect(run.step == .frame(laptop.visible, note: "filled_instead") && run.outcome == "done" &&
           run.reason == "filled_instead" && noFull.state.frame == laptop.visible, "no full screen fills and says so")
    run = drive(.full, noFull, display: laptop)
    expect(run.step == .finish("already_filled") && run.outcome == "done", "already filled, nothing posted")

    // 3. Nothing can be set: a clear reason, never the protected-app sentence.
    let fixed = FakeWindow(start, screen: laptop.frame, canFullScreen: false, canResize: false)
    for action in [AgentWindowAction.full, .fill, .bigger, .smaller] {
      run = drive(action, fixed, display: laptop)
      expect(run.outcome == "refused" && run.reason == "not_resizable" && fixed.writes.isEmpty,
             "\(action.rawValue) on a fixed window says it cannot change size")
    }

    // 4. Already full screen.
    let full = FakeWindow(laptop.frame, screen: laptop.frame, fullScreen: true)
    run = drive(.full, full, display: laptop)
    expect(run.step == .finish("already_full") && run.outcome == "done" && full.writes.isEmpty, "already full screen")
    for action in [AgentWindowAction.fill, .bigger, .smaller] {
      run = drive(action, full, display: laptop)
      expect(run.reason == "in_full_screen" && full.writes.isEmpty, "\(action.rawValue) asks to leave full screen first")
    }
    run = drive(.exit, full, display: laptop)
    expect(run.step == .fullScreen(false) && run.outcome == "done" && !full.state.fullScreen, "exit full screen")
    // An app that clears AXFullScreen at the start of its exit animation: done waits for the frame.
    let early = FakeWindow(start, screen: laptop.frame)
    _ = drive(.full, early, display: laptop)
    early.exitFrames = [CGRect(x: 100, y: 70, width: 1200, height: 800), CGRect(x: 150, y: 100, width: 1000, height: 700)]
    early.exitFrames.append(start)
    run = drive(.exit, early, display: laptop)
    expect(run.outcome == "done" && run.frame == start && early.exitFrames.isEmpty,
           "exit full screen is done only once the frame holds still")
    run = drive(.exit, FakeWindow(start, screen: laptop.frame), display: laptop)
    expect(run.step == .finish("not_full") && run.outcome == "done", "exit when not in full screen changes nothing")

    // 5. Partly off the display: filled inside it, never refused.
    let off = FakeWindow(CGRect(x: -300, y: 500, width: 900, height: 700), screen: laptop.frame)
    run = drive(.fill, off, display: laptop)
    expect(run.outcome == "done" && off.state.frame == laptop.visible, "a window partly off the display is filled")
    let offBig = FakeWindow(CGRect(x: -300, y: 500, width: 900, height: 700), screen: laptop.frame)
    run = drive(.bigger, offBig, display: laptop)
    expect(run.outcome == "done" && laptop.visible.contains(offBig.state.frame), "bigger stays inside the visible frame")

    // 6. Two displays: fill uses the window's own display.
    let other = FakeWindow(straddling, screen: wide.frame)
    run = drive(.fill, other, display: AgentWindow.display(for: straddling, among: [laptop, wide])!)
    expect(run.outcome == "done" && other.state.frame == wide.visible, "fill uses the display that holds the window")

    // 7. An app that rounds its size to 8 pt: accepted once the frame stops moving.
    let rounded = FakeWindow(start.offsetBy(dx: 1700, dy: 0), screen: wide.frame)
    rounded.grid = 8
    run = drive(.fill, rounded, display: wide)
    expect(!AgentLayout.matches(rounded.state.frame, wide.visible), "the rounded frame misses the 2 pt check")
    expect(run.outcome == "done" && run.frame == rounded.state.frame && run.elapsed <= 0.1,
           "a rounded fill is accepted on the next poll")

    // 8. Writes that do nothing: unverified after one second, never done.
    let stuck = FakeWindow(start, screen: laptop.frame)
    stuck.ignoresWrites = true
    run = drive(.fill, stuck, display: laptop)
    expect(run.outcome == "unknown_effect" && run.reason == "layout_unverified" &&
           abs(run.elapsed - AgentWindow.frameDeadline) < 0.06, "a size the app ignores is unverified")
    expect(run.memory == nil, "an unverified step is not remembered")

    // 9. Stop during the full screen animation: uncertain, and no rollback write.
    let stopped = FakeWindow(start, screen: laptop.frame)
    stopped.animationPolls = 10
    run = drive(.full, stopped, display: laptop, stopAfterPost: true)
    expect(run.outcome == "unknown_effect" && run.reason == "cancelled" && stopped.writes == [.fullScreen(true)],
           "Stop after the write is uncertain and posts nothing more")

    // 10. The animation: 1.4 s is read back, 2 s is not.
    let slow = FakeWindow(start, screen: laptop.frame)
    slow.animationPolls = 28
    run = drive(.full, slow, display: laptop)
    expect(run.outcome == "done" && run.elapsed > 1.35 && run.elapsed < AgentWindow.fullScreenDeadline,
           "a slow full screen animation is still verified")
    let slower = FakeWindow(start, screen: laptop.frame)
    slower.animationPolls = 40
    run = drive(.full, slower, display: laptop)
    expect(run.outcome == "unknown_effect" && run.reason == "layout_unverified", "too slow is unverified")
    // t101: an app that sets AXFullScreen while its entry animation still grows the window, here
    // through a full width frame on the display bottom at 0.6 of its height: done waits for it.
    let growing = FakeWindow(start, screen: laptop.frame)
    growing.enterFrames = [CGRect(x: 0, y: 393, width: 1512, height: 589), CGRect(x: 0, y: 200, width: 1512, height: 782)]
    run = drive(.full, growing, display: laptop)
    expect(run.outcome == "done" && run.frame == laptop.frame && growing.enterFrames.isEmpty,
           "entering full screen is done only once the frame holds still")
    // A notched display keeps its top inset free in full screen.
    let notched = FakeWindow(start, screen: laptop.frame)
    notched.fullScreenFrame = CGRect(x: 0, y: 38, width: 1512, height: 944)
    expect(drive(.full, notched, display: laptop).outcome == "done", "full screen below the notch counts")
    let partial = FakeWindow(start, screen: laptop.frame)
    partial.fullScreenFrame = CGRect(x: 0, y: 38, width: 1200, height: 944)
    expect(drive(.full, partial, display: laptop).outcome == "unknown_effect", "a frame short of the display does not")
    // t93: Chrome reports full screen below its revealed toolbar (t91: y 133 of 993 points).
    let chrome = FakeWindow(start, screen: laptop.frame)
    chrome.fullScreenFrame = CGRect(x: 0, y: 122, width: 1512, height: 860)
    expect(drive(.full, chrome, display: laptop).outcome == "done", "Chrome's full screen frame counts")
    let electron = FakeWindow(start, screen: laptop.frame)
    electron.fullScreenFrame = laptop.frame
    expect(drive(.full, electron, display: laptop).outcome == "done", "a window over the whole display counts")
    for (frame, why) in [(CGRect(x: 0, y: 133, width: 1512, height: 700), "short of the bottom"),
                         (CGRect(x: 0, y: 133, width: 1512, height: 900), "past the bottom"),
                         (CGRect(x: 0, y: 600, width: 1512, height: 382), "under half the display"),
                         (CGRect(x: 1512, y: 0, width: 1920, height: 1080), "on another display")] {
      let odd = FakeWindow(start, screen: laptop.frame)
      odd.fullScreenFrame = frame
      expect(drive(.full, odd, display: laptop).outcome == "unknown_effect", "a full screen frame \(why) does not count")
    }

    // 11. Bigger and smaller: 15 percent, centred, then put back.
    let step = FakeWindow(start, screen: laptop.frame)
    run = drive(.bigger, step, display: laptop)
    expect(step.state.frame == CGRect(x: 133, y: 95, width: 1035, height: 690) && run.outcome == "done",
           "bigger adds 15 percent around the centre")
    let grown = run.memory
    expect(grown == AgentWindowChange(before: start, set: step.state.frame), "bigger is remembered")
    run = drive(.restore, step, display: laptop, last: grown)
    expect(run.outcome == "done" && step.state.frame == start && run.memory == nil, "put it back restores the frame")
    run = drive(.restore, step, display: laptop, last: nil)
    expect(run.reason == "nothing_to_restore" && run.outcome == "refused", "nothing to put back")
    let moved = FakeWindow(start.offsetBy(dx: 40, dy: 0), screen: laptop.frame)
    run = drive(.restore, moved, display: laptop, last: AgentWindowChange(before: CGRect(x: 0, y: 38, width: 500, height: 400), set: start))
    expect(run.reason == "restore_changed" && moved.writes.isEmpty, "a window moved since is left alone")
    let smaller = FakeWindow(start, screen: laptop.frame)
    run = drive(.smaller, smaller, display: laptop)
    expect(run.outcome == "done" && abs(smaller.state.frame.width - 783) <= 1 && abs(smaller.state.frame.midX - start.midX) <= 1,
           "smaller takes 15 percent off around the centre")
    let largest = FakeWindow(laptop.visible, screen: laptop.frame)
    run = drive(.bigger, largest, display: laptop)
    expect(run.reason == "at_largest" && largest.writes.isEmpty, "bigger at the visible frame asks which one")
    run = drive(.fill, largest, display: laptop)
    expect(run.step == .finish("already_filled"), "fill on a filled window says so")
    let smallest = FakeWindow(CGRect(x: 100, y: 100, width: 480, height: 320), screen: laptop.frame)
    expect(drive(.smaller, smallest, display: laptop).reason == "at_smallest", "smaller stops at the minimum")

    // An app's own size limit: half the step or more is the app's answer, less is not proven.
    let limited = FakeWindow(start, screen: laptop.frame)
    limited.limit = CGSize(width: 980, height: 660)
    expect(drive(.bigger, limited, display: laptop).outcome == "done", "an app that stops past half the step")
    let capped = FakeWindow(start, screen: laptop.frame)
    capped.limit = CGSize(width: 920, height: 610)
    expect(drive(.bigger, capped, display: laptop).outcome == "unknown_effect", "less than half the step is unverified")
    expect(!AgentWindow.accepts(CGRect(x: 0, y: 0, width: 980, height: 660), goal: CGRect(x: 0, y: 0, width: 1035, height: 690),
                                before: start, stepped: false), "fill never takes half a step")

    // A write that Stop refused before it went passes through unchanged.
    let refused = AgentWindow.run(.fullScreen(true), action: .full, before: plain.state, display: laptop,
                                  post: { _ in ("stopped", "cancelled") }, read: { nil }, live: { false },
                                  now: { 0 }, pause: {})
    expect(refused.outcome == "stopped" && refused.reason == "cancelled", "nothing posted after a Stop")

    // Memory is per window and forgets on restore.
    let memory = AgentWindowMemory()
    memory.record(7, AgentWindowChange(before: start, set: laptop.visible))
    expect(memory.last(7)?.set == laptop.visible && memory.last(8) == nil, "memory is per window")
    memory.record(7, nil)
    expect(memory.last(7) == nil, "and forgets")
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
    var launch = observation
    launch.frameless = true
    expect(!launch.permitsEffect(.open("com.apple.iCal")), "ordinary facts grant no launch")
    launch.openBundle = "com.apple.iCal"
    expect(launch.permitsEffect(.open("com.apple.iCal")), "an app context authorizes its exact bundle")
    expect(!launch.permitsEffect(nil) && !launch.permitsEffect(.open("com.apple.Notes"))
           && !launch.permitsEffect(.type("text")) && !launch.permitsEffect(.press(["cmd", "t"]))
           && !launch.permitsEffect(.click(x: 20, y: 40, button: .left, count: 1))
           && !launch.permitsEffect(.wait(1)), "a launch context binds no other effect or pointer")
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
    expect(AgentWire.parseRequest(#"{"id":2,"op":"say","text":"Which window?","speak":false,"windowQuestion":true}"#) != nil &&
           AgentWire.parseRequest(#"{"id":2,"op":"say","text":"Which window?","speak":false,"windowQuestion":1}"#) == nil,
           "only the question itself routes explicit reply resizes back to its ticket")
    expect(AgentWire.parseRequest(#"{"id":3,"op":"start","mode":"act","recipients":["Local"],"speak":false,"share":{"kind":"screen"},"talkShortcut":"Control+Alt+H"}"#) != nil,
           "the desktop can supply its canonical talk chord")
    expect(AgentWire.parseRequest(#"{"id":4,"op":"listen","on":true,"shortcut":true}"#) != nil &&
           AgentWire.parseRequest(#"{"id":4,"op":"listen","on":false,"shortcut":true}"#) == nil,
           "only a microphone request can confirm a talk key")
    // M3-07 micStop: the desktop may say why it turns the mic off and forget the speech secret; never with on, never empty.
    expect(AgentWire.parseRequest(#"{"id":5,"op":"listen","on":false,"reason":"OpenAI speech stopped.","forgetKey":true}"#) != nil
           && AgentWire.parseRequest(#"{"id":5,"op":"listen","on":true,"reason":"x"}"#) == nil
           && AgentWire.parseRequest(#"{"id":5,"op":"listen","on":false,"reason":""}"#) == nil
           && AgentWire.parseRequest(#"{"id":5,"op":"listen","on":false,"reason":7}"#) == nil
           && AgentWire.parseRequest(#"{"id":5,"op":"listen","on":true,"forgetKey":true}"#) == nil
           && AgentWire.parseRequest(#"{"id":5,"op":"listen","on":false,"forgetKey":false}"#) == nil,
           "listen off carries a short reason and optional forgetKey:true only")
    expect(AgentWire.capabilities.contains("micStop"), "the contract lists micStop")
    for (chord,code,mods) in [("Control+Alt+H", Int64(4), CGEventFlags([.maskControl, .maskAlternate])),
                               ("Alt+Space", 49, [.maskAlternate]), ("Command+Shift+Space", 49, [.maskCommand, .maskShift])] {
      var answer = TakeoverMachine()
      answer.configureTalk(chord, layout: [:])
      _ = answer.feed(.key(-1), at: 1)
      _ = answer.feed(.key(code), at: 1.01, flags: mods)
      expect(answer.selectionDelay(at: 1.02) == nil, "a matching key alone is no talk callback")
      expect(answer.confirmTalk(at: 1.03) == 1 && answer.confirmTalk(at: 1.04) == nil, "one matching callback for " + chord)
      _ = answer.feed(.key(-1), at: 1.1)
      expect(!answer.quiet(at: 1.5) && abs((answer.selectionDelay(at: 1.5) ?? 0) - 1.1) < 0.001 &&
             answer.selectionDelay(at: 2.61) == 0, "fast speech waits for the ordinary quiet gate")
      expect(answer.outsidePresses == 1 && answer.inputs == 3 && answer.presses == 3,
             "the talk chord never clears the real counters")
      _ = answer.feed(.key(code), at: 3, flags: mods)
      _ = answer.feed(.key(code), at: 3.01, flags: mods, repeated: true)
      expect(answer.confirmTalk(at: 3.02) == nil && answer.outsidePresses == 3 && answer.selectionDelay(at: 3.2) == nil,
             "a second press cannot be excused by one talk callback")
      _ = answer.feed(.key(code), at: 4, flags: mods)
      _ = answer.feed(.click, at: 4.01)
      expect(answer.confirmTalk(at: 4.03) == nil, "a click during the shortcut invalidates the offer")
      _ = answer.feed(.key(code), at: 5, flags: mods)
      _ = answer.gap(at: 5.01)
      expect(answer.confirmTalk(at: 5.04) == nil, "a tap gap is never a talk key")
      _ = answer.feed(.key(code), at: 6, flags: mods.union(.maskSecondaryFn))
      expect(answer.confirmTalk(at: 6.1) == nil, "all modifiers must match")
      _ = answer.feed(.key(13), at: 7, flags: [.maskCommand])
      expect(answer.confirmTalk(at: 7.1) == nil && answer.outsidePresses == 9, "Cmd+W always retires this offer")
      let prior = answer.outsidePresses
      _ = answer.feed(.key(13), at: 7.2, flags: [.maskCommand])
      _ = answer.feed(.key(code), at: 7.3, flags: mods)
      expect(answer.confirmTalk(at: 7.4, since: prior) == nil, "a real talk callback cannot pardon an earlier Cmd+W")
      answer.setWorking(true, pointer: nil)
      expect(answer.feed(.key(code), at: 8, flags: mods) == [.takeover] &&
             answer.confirmTalk(at: 8.1) == nil && answer.selectionDelay(at: 8.1) == nil, "talk never overrides takeover")
    }
    expect(ReplyAdjustment.answerResize("make my text reply bigger") == "make the reply bigger" &&
           ReplyAdjustment.answerResize("Please make the reply smaller.") == "make the reply smaller" &&
           ReplyAdjustment.answerResize("make the bar bigger") == nil &&
           ReplyAdjustment.answerResize("make this window bigger") == nil, "an explicit reply resize uses its original answer only")
    expect(ReplyAdjustment.answerResize("Make the reply smaller, please.") == "make the reply smaller" &&
           ReplyAdjustment.answerResize("make the reply smaller please") == "make the reply smaller" &&
           ReplyAdjustment.answerResize("Make the reply smaller. Please.") == "make the reply smaller" &&
           ReplyAdjustment.answerResize("Make the reply smaller please!") == "make the reply smaller" &&
           ReplyAdjustment.parse("make the reply smaller, please", hasReply: true) == .scale(false),
           "a trailing please keeps the asked direction")
    expect(ReplyAdjustment.answerResize("Make your window bigger") == "make the reply bigger" &&
           ReplyAdjustment.answerResize("make your window smaller.") == "make the reply smaller",
           "Persi's own window during a window question goes to the original answer and closes the question")
    var machine = TakeoverMachine()
    _ = machine.feed(.panelClick, at: 1)
    _ = machine.feed(.key(20), at: 2, panelKey: true)
    _ = machine.feed(.move(.zero), at: 3)
    expect(machine.outsidePresses == 0 && machine.presses == 2, "answering in the bar leaves the offer alive but counts for input")
    _ = machine.feed(.click, at: 4)
    _ = machine.feed(.scroll, at: 5)
    _ = machine.feed(.key(20), at: 6)
    _ = machine.gap(at: 7)
    machine.forgive()
    expect(machine.outsidePresses == 4 && !machine.paused, "outside input and tap gaps revoke an idle offer even after typing")
    machine = TakeoverMachine()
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

  /// The separate text window lives in this helper's process: looks, the window list under a
  /// point and guide clicks leave it out, it follows the recordings setting, and it never takes
  /// the keyboard. Dragging it is neither a guide hit nor the target.
  @MainActor static func textWindow() {
    let parent = NSView(frame: CGRect(x: 0, y: 0, width: 400, height: 120))
    let pill = CompanionPillRoot(frame: CGRect(x: 50, y: 20, width: 280, height: 64))
    parent.addSubview(pill)
    let control = NSView(frame: CGRect(x: 100, y: 20, width: 80, height: 24))
    pill.addSubview(control)
    expect(pill.hitTest(CGPoint(x: 53, y: 23)) == nil, "transparent pill corner takes no click")
    expect(pill.hitTest(CGPoint(x: 190, y: 52)) === control, "pill control still takes a click")

    for speech in [false, true] {
      let offered = AgentController.helloCapabilities(speech: speech)
      expect(offered.contains("textWindow") && offered.contains("recordable"), "hello offers the text window")
      expect(offered.contains("showInput"), "hello offers Show the bar")
      expect(offered.contains("files"), "hello offers opening a file in a code editor")
      expect(offered.allSatisfy { AgentWire.allCapabilities.contains($0) },
             "hello offers only capabilities the contract lists")
    }
    let suite = "dev.persi.tests.agent.textwindow.\(getpid())"
    let window = LiveTextWindow(defaults: UserDefaults(suiteName: suite))
    defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
    window.setReply("Previous answer")
    window.setRequest("make this")
    expect(window.reply == "Previous answer", "partial speech keeps the previous reply")
    window.beginRequest()
    window.setRequest("make this bigger")
    expect(window.reply.isEmpty && window.requestReply == "Previous answer",
           "the displayed reply clears but the window choice can still resize it")
    window.beginRequest()
    expect(window.requestReply.isEmpty, "a later request cannot revive an old reply")
    let panels = NSApplication.shared.windows.filter { $0.title == "\(AgentNames.name) text" }
    expect(panels.count >= 1, "the text window is one of this helper's windows")
    for panel in panels {
      expect(!panel.canBecomeKey && !panel.canBecomeMain && panel.styleMask.contains(.nonactivatingPanel),
             "the text window never takes the keyboard or activates Persi")
      expect(panel.sharingType == OverlaySharing.type(shown: OverlaySharing.shown), "it follows the recordings setting")
      OverlaySharing.set(shown: true)
      expect(panel.sharingType == .readOnly, "it shows in recordings when the setting is on")
      OverlaySharing.set(shown: false)
      expect(panel.sharingType == .none, "and hides again")
    }
    expect(!AgentCaptureRule.admits(pid: getpid(), bundle: Bundle.main.bundleIdentifier ?? "", open: { _ in true }),
           "the text window's process is never in a look")
    let big = CGRect(x: 0, y: 0, width: 1800, height: 1000)
    let rows: [[String: Any]] = [
      [kCGWindowOwnerPID as String: getpid(), kCGWindowLayer as String: 25, kCGWindowNumber as String: UInt32(9),
       kCGWindowBounds as String: big.dictionaryRepresentation],
      [kCGWindowOwnerPID as String: pid_t(40), kCGWindowLayer as String: 0, kCGWindowNumber as String: UInt32(7),
       kCGWindowBounds as String: CGRect(x: 0, y: 0, width: 800, height: 600).dictionaryRepresentation],
    ]
    expect(AgentHitBelow.pick(rows, at: CGPoint(x: 10, y: 10), helper: getpid()).map { $0.pid == 40 } == true,
           "a hit test under a near full-display text window finds the app below")
    var guide = GuideClick()
    guide.textWindow = CGRect(x: 100, y: 100, width: 400, height: 200)
    expect(guide.insidePanel(CGPoint(x: 150, y: 150)) && !guide.insidePanel(CGPoint(x: 50, y: 50)),
           "a drag on the text window is a panel click, not a guide hit")
    window.setPassThrough(true)
    expect(panels.allSatisfy { $0.ignoresMouseEvents }, "posted clicks pass through while an act runs")
    window.setPassThrough(false)
    expect(panels.allSatisfy { !$0.ignoresMouseEvents }, "and the person can drag it again after")
  }

  /// "Show Persi Jarvis in screen recordings": the setting picks the overlays' sharing type, for
  /// open windows and later ones, and the helper's own looks leave its overlays out either way.
  @MainActor static func recordings() {
    expect(OverlaySharing.type(shown: false) == .none, "off hides the overlays from recordings")
    expect(OverlaySharing.type(shown: true) == .readOnly, "on shows them to recordings, read only")
    let panel = { NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered,
                          defer: true) }
    let open = panel()
    OverlaySharing.register(open)
    expect(!OverlaySharing.shown && open.sharingType == .none, "an overlay starts hidden from recordings")
    OverlaySharing.set(shown: true)
    expect(open.sharingType == .readOnly, "turning it on reaches an open overlay without a restart")
    let later = panel()
    OverlaySharing.register(later)
    expect(later.sharingType == .readOnly, "an overlay made after the change follows it")
    OverlaySharing.set(shown: false)
    expect(open.sharingType == .none && later.sharingType == .none, "turning it off hides every overlay again")

    let anyone: (pid_t) -> Bool = { _ in true }
    for shown in [false, true] {
      OverlaySharing.set(shown: shown)
      let state = shown ? "on" : "off"
      expect(!AgentCaptureRule.admits(pid: getpid(), bundle: "", open: anyone),
             "the helper's own overlays are never in a look, setting \(state)")
      expect(!AgentCaptureRule.admits(pid: 7, bundle: "x", own: 7, parent: 8, open: anyone)
        && !AgentCaptureRule.admits(pid: 8, bundle: "x", own: 7, parent: 8, open: anyone),
             "the helper and Persi are left out even when the exclusions miss them, setting \(state)")
      expect(AgentCaptureRule.admits(pid: 40, bundle: "com.apple.Notes", own: 7, parent: 8, open: anyone),
             "another app is still in the look, setting \(state)")
      expect(!AgentCaptureRule.admits(pid: 41, bundle: "com.1password.1password", own: 7, parent: 8, open: anyone)
        && !AgentCaptureRule.admits(pid: 40, bundle: "com.apple.Notes", own: 7, parent: 8, open: { _ in false }),
             "protected and excluded apps stay out, setting \(state)")
    }
    OverlaySharing.set(shown: false)
    textWindow()
    // The one filter every look and wait uses is built from the rule, and nothing that captures,
    // hit-tests or takes over reads a window's sharing type.
    let sources = "native/live-control/"
    let capture = (try? String(contentsOfFile: sources + "LiveCapture.swift", encoding: .utf8)) ?? ""
    expect(capture.contains("AgentCaptureRule.admits(pid: app.processID"), "the capture filter uses the rule")
    expect(capture.components(separatedBy: "SCContentFilter(").count == 2, "there is one capture filter")
    for name in ["LiveCapture.swift", "LiveCaptureStreams.swift", "LiveTakeover.swift", "LiveAccess.swift",
                 "LiveElements.swift", "LiveInput.swift", "LiveAgent.swift"] {
      let text = (try? String(contentsOfFile: sources + name, encoding: .utf8)) ?? "sharingType"
      expect(!text.contains("sharingType") && !text.contains("kCGWindowSharingState"),
             "\(name) never decides by a window's sharing type")
    }
  }

  /// A process with the right id at a different path, a stale filter and the wrong display
  /// would each disclose another app. Exercise the production predicates and the bitmap itself.
  @available(macOS 14, *)
  static func singleApp() {
    let path = "/Applications/Notes.app", id = "com.example.notes"
    let request = AgentShareRequest.app(bundleId: id, name: "Notes", path: path)
    guard let share = AgentShare(request, host: nil, bundleID: { _ in id }) else {
      expect(false, "selected app validates")
      return
    }
    expect(AgentShare(request, host: nil, bundleID: { _ in "com.example.different" }) == nil,
           "selected path changed owner")
    expect(AgentShare(request, host: URL(fileURLWithPath: path), bundleID: { _ in id }) == nil,
           "cannot share the host")
    expect(AgentShare(request, host: nil, bundleID: { _ in nil }) == nil, "missing app cannot widen to screen")
    let apps: [(pid: pid_t, bundle: String, path: String?)] = [
      (10, id.uppercased(), path), (11, id, path), (12, id, "/tmp/Notes.app"), (13, id + ".helper", path)
    ]
    let scoped = AgentExclusions.make(apps: apps, own: [1, 2], root: nil, share: share)
    let away = AgentExclusions.make(apps: [], own: [], root: nil, share: share)
    expect(scoped.shared == [10, 11] && away.shared == [], "application identity includes its bundle path")
    expect(LiveCapture.stillValid(included: [10], under: scoped)
           && !LiveCapture.stillValid(included: [10, 12], under: scoped)
           && !LiveCapture.stillValid(included: [10], under: away)
           && !LiveCapture.stillValid(included: [10], under: scoped.adding(10)), "no reuse after exclusion")
    let c = AgentYieldRules.Candidate(bundle: id, host: false, regular: true)
    expect(AgentYieldRules.target(recent: [12, 10], windowOrder: [12, 10], candidates: [12: c, 10: c],
                                   finder: 99, shared: scoped.shared) == 10, "yield only to the chosen app")
    expect(AgentYieldRules.target(recent: [], windowOrder: [12], candidates: [12: c],
                                   finder: 99, shared: away.shared) == nil, "no Finder fallback")
    let map = AgentDisplayMap(displayID: 2, origin: CGPoint(x: -48, y: 12),
                              size: CGSize(width: 48, height: 24), frameWidth: 24, frameHeight: 12)
    let box = CGRect(x: -43, y: 14, width: 15, height: 8)
    let context = CGContext(data: nil, width: 24, height: 12, bitsPerComponent: 8, bytesPerRow: 96,
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(CGColor(gray: 1, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: 24, height: 12))
    let source = context.makeImage()!
    expect(AgentShare.masked(source, map: map, bounds: []) == nil, "no visible region means no image")
    guard let masked = AgentShare.masked(source, map: map, bounds: [box]),
          let bytes = masked.dataProvider?.data, let pixels = CFDataGetBytePtr(bytes) else {
      expect(false, "read masked pixels")
      return
    }
    var correct = true
    for y in 0..<12 {
      for x in 0..<24 {
        let offset = masked.bytesPerRow * y + 4 * x
        let expected: UInt8 = (3..<10).contains(x) && (1..<5).contains(y) ? 255 : 0
        if !(0..<3).allSatisfy({ pixels[offset + $0] == expected }) { correct = false }
      }
    }
    expect(correct, "black outside the shared window, including its fractional edge and the other display")
    expect(!AgentShare.permits(.open("Finder")) && !AgentShare.permits(.arrange(.pair, ["Notes", "Mail"]))
           && !AgentShare.permits(.visit(url: "https://example.com", app: nil))
           && !AgentShare.permits(.openFile(path: "/tmp/notes", app: nil))
           && AgentShare.permits(.arrange(.left, [])), "no cross-app launch or window manipulation")
    for chord in ["cmd v", "fn a", "cmd space", "space ctrl", "cmd alt space", "tab cmd shift", "ctrl up",
                  "ctrl right", "cmd alt escape", "cmd shift 4", "ctrl cmd q", "cmd alt d", "cmd h", "cmd q"] {
      expect(!AgentShare.permits(.press(chord.components(separatedBy: " "))), "system or paste shortcut " + chord)
    }
    for chord in ["cmd f", "cmd c", "cmd left", "return", "escape", "tab", "alt left"] {
      expect(AgentShare.permits(.press(chord.components(separatedBy: " "))), "in-app shortcut " + chord)
    }
    let pending = "Waiting for second key of chord"
    expect(!AgentShare.permits(.press(["cmd", ";"], then: AgentChord(keys: ["cmd", "tab"], pending: pending))),
           "a chord whose second key switches apps")
    expect(AgentShare.permits(.press(["cmd", ";"], then: AgentChord(keys: ["c"], pending: pending))),
           "an in-app chord")
  }

  static func capture() {
    if #available(macOS 14, *) { singleApp() }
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
    let refresh = LiveCapture.Refresh(epoch: still.epoch, previous: still.newest?.t)
    expect(!refresh.accepts(still.newest!, nowMs: 200, current: { _ in true }),
           "a rejected frame cannot win a refresh just because its window returned")
    still.confirm(t: 900, lastComplete: 7, view: CaptureView(pid: 10, windows: [81]), epoch: 0)
    expect(still.newest?.t == 900, "a static screen keeps a fresh frame without a new stream")
    expect(refresh.accepts(still.newest!, nowMs: 1700, current: { _ in true })
      && !refresh.accepts(still.newest!, nowMs: 1700, current: { _ in false })
      && !refresh.accepts(still.newest!, nowMs: 2400, current: { _ in true }),
      "only a confirmed, current and still fresh frame can cancel the rebuild")
    still.invalidate()
    still.add(AgentFrame(image: lit, t: 1800, map: tiny, view: sampled.view, epoch: still.epoch),
              grid: grid(20), admitted: true, epoch: still.epoch)
    expect(!refresh.accepts(still.newest!, nowMs: 1900, current: { _ in true }),
           "a late frame after withholding cannot settle the earlier refresh")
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
    // t85: a front that no filter includes misses on every rebuild, so it is never retried.
    expect(AgentObserveRetry.permanent(frontExcluded: true, reason: "front_not_included"),
           "an excluded front is a permanent miss")
    expect(!AgentObserveRetry.permanent(frontExcluded: true, reason: "front_changed")
      && !AgentObserveRetry.permanent(frontExcluded: false, reason: "front_not_included"),
           "a changed front or an app started after the filter is tried again")
  }

  /// The owner's first real test: never ask to switch apps or click a window, open pages, and
  /// understand requests about Persi's own words.
  static func handsRequests() {
    // observe "yield": Persi or, with "any", a protected app in front.
    let plain = AgentWire.parseRequest(#"{"id":1,"op":"observe","elements":true}"#)
    let yielding = AgentWire.parseRequest(#"{"id":2,"op":"observe","elements":false,"yield":"persi"}"#)
    if case .observe(let elements, let scope, let document)? = plain?.body {
      expect(elements == .controls && scope == nil && !document, "observe without yield")
    } else { expect(false, "observe without yield parses") }
    if case .observe(_, let scope, _)? = yielding?.body { expect(scope == .persi, "observe with yield") }
    else { expect(false, "observe with yield parses") }
    expect(AgentWire.parseRequest(#"{"id":3,"op":"observe","elements":true,"yield":"never"}"#) == nil,
           "an unknown yield is refused")
    let offers: [pid_t: AgentYieldRules.Candidate] = [
      1: .init(bundle: "dev.persi", host: true, regular: true),
      2: .init(bundle: "com.example.helper", host: false, regular: true, protected: true),
      3: .init(bundle: "com.apple.Terminal", host: false, regular: true),
      4: .init(bundle: "com.apple.Notes", host: false, regular: true),
      5: .init(bundle: "com.apple.iCal", host: false, regular: true),
      6: .init(bundle: "com.example.holder", host: false, regular: true)
    ]
    var namesRead: [pid_t] = []
    let ordinary = AgentYieldRules.choices(front: 1, persi: true, recent: [3, 5],
      rows: [(1, 11), (2, 22), (3, 33), (4, 44), (5, 55), (5, 56), (6, 66)], candidates: offers, excluded: [6],
      name: { namesRead.append($0); return $0 == 4 ? "Notes" : "Calendar" })
    expect(namesRead == [5, 4] && ordinary.map(\.id) == [55, 44] && ordinary[0].more,
           "only eligible names are read, most recent first, one front window per process")
    expect(AgentYieldRules.choices(front: 2, persi: false, recent: [4], rows: [(4, 44)], candidates: offers,
            excluded: [], name: { _ in "Notes" }).isEmpty, "no window behind an unavailable front")
    let pinned = AgentYieldRules.choices(front: 1, persi: true, recent: [3, 5],
      rows: [(1, 11), (2, 22), (3, 33), (4, 44), (5, 55), (5, 56), (6, 66)], candidates: offers, excluded: [6],
      admits: { $0 == 4 }, name: { $0 == 4 ? "Notes" : "Calendar" })
    expect(pinned.map(\.id) == [44], "with one app shared, only its window is offered, never another app's")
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
    // A Tab is never planned as Return (key code 36), and a bare CR breaks the line like LF.
    expect(AgentTyping.plan("user\tname") == [.run("user"), .tabKey, .run("name")], "a Tab is its own segment, not Return")
    expect(AgentTyping.plan("foo\rbar") == [.run("foo"), .returnKey, .run("bar")], "a bare CR is a line break")
    expect(AgentTyping.plan("a\r\nb") == [.run("a"), .returnKey, .run("b")], "CR LF is one line break")
    expect(AgentRules.nextFocus(.type("foo\rbar"), outcome: "done") == .unknown, "a bare CR may move focus")
    expect(AgentRules.typedText("col1\tcol2", events: true) == "focus_key_in_text", "a Tab in typed events is refused")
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
    // The local model decodes the growing clip. These are decodes measured on generated clips.
    let shown = LocalSpeechWords.shown
    expect(shown(nil, "Stop.", false) == "" && shown("Stop.", "Stop why?", false) == ""
      && shown("Stop watch.", "Stop watch stop.", false) == "Stop",
           "one unfinished word is never shown: \"Stopwatch\" first reads \"Stop.\"")
    expect(shown("No but", "Nobody repeats.", false) == "" && shown("Nobody repeats.", "Nobody replied.", false) == "",
           "\"Nobody\" never shows as \"No\"")
    expect(shown("Nobody replied to the", "Nobody replied to the email.", false) == "Nobody replied to",
           "agreed words show, less the last")
    expect(shown(nil, "Stop.", true) == "Stop." && shown("Open.", "Open Safari.", true) == "Open Safari.",
           "quiet after the word: the decode stands, so a spoken Stop shows at once")
    expect(LocalSpeechWords.spoken("M") == "" && LocalSpeechWords.spoken("Mm-hmm.") == "" && LocalSpeechWords.spoken("") == ""
      && LocalSpeechWords.spoken("Mm, stop.") == "Mm, stop." && LocalSpeechWords.spoken("No.") == "No.",
           "a hum is no request, a word is")
    var levels = LocalSpeechLevels()
    levels.add([Float](repeating: 0, count: 4800))
    expect(!levels.tailQuiet() && levels.loudEnd == 0, "silence alone is not quiet after sound")
    levels.add((0..<8000).map { Float(sin(Double($0) * 0.3)) * 0.3 })
    expect(!levels.tailQuiet() && levels.loudEnd >= 12480, "sound is loud to its end")
    levels.add([Float](repeating: 0.0005, count: 2880))
    expect(levels.tailQuiet(), "150 ms of quiet after sound")
    levels.add((0..<8000).map { Float(sin(Double($0) * 0.3)) * 0.3 })
    let pause = levels.pause(from: 4800, to: 23680, force: false)
    expect(pause.map { $0 > 12800 && $0 < 15680 } == true, "a pause between two sounds is found inside it")
    expect(levels.pause(from: 4800, to: 12000, force: false) == nil && levels.pause(from: 4800, to: 12000, force: true) != nil,
           "no pause in steady sound unless one is forced")
    levels.drop(14400)
    expect(levels.loudEnd == 23680 - 14400 - (23680 % 480), "positions follow the committed audio")
    // A 90 ms tap near full scale, then speech about 28 dB under it: the tap is not the speech level.
    var tapped = LocalSpeechLevels()
    tapped.add([Float](repeating: 0.9, count: 1440))
    tapped.add((0..<9600).map { Float(sin(Double($0) * 0.3)) * 0.05 })
    expect(!tapped.tailQuiet(), "after a tap, speech is not a quiet tail: \"Stopwatch\" waits for two decodes")
    tapped.add([Float](repeating: 0.0005, count: 2400))
    expect(tapped.tailQuiet(), "speech then 150 ms of real quiet is a quiet tail")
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
    // 1913: an inline check shows the words it recognized. They cross only as a bounded one-line
    // `said:` signal, and the outcome never depends on what they ask for.
    expect(VoiceCheckHearing.said("Open  Safari\nnow") == "said:Open Safari now", "words become one display line")
    expect(VoiceCheckHearing.said(String(repeating: "a", count: 900)).utf16.count == VoiceCheckHearing.saidMax + 5, "bounded words")
    expect(AgentMessages.event(["event":"practice", "signal":VoiceCheckHearing.said("open Safari")])
      && AgentMessages.event(["event":"practice", "signal":VoiceCheckHearing.said(String(repeating: "a", count: 900))])
      && !AgentMessages.event(["event":"practice", "signal":"said:" + String(repeating: "a", count: 601)])
      && !AgentMessages.event(["event":"practice", "signal":"said:two\nlines"])
      && !AgentMessages.event(["event":"practice", "signal":"heard", "words":"open Safari"]), "words cross only as a bounded said signal")
    expect(VoiceCheckHearing.words("said:open Safari") == "open Safari" && VoiceCheckHearing.words("heard") == nil, "reads said words")
    for request in ["Open Safari", "Click the red button", "Type my password", "Delete everything", "Hey Jarvis open LinkedIn"] {
      expect(AgentVoiceCheck.scene(request) == "heard", "a request in the check is only heard: \(request)")
    }
    var hearing = VoiceCheckHearing()
    expect(hearing.timedOut == "silence", "no sound ends as silence")
    hearing.soundStarted()
    expect(hearing.timedOut == "missed", "sound with no words ends as missed")
    expect(VoiceCheckHearing.failure(LiveAgentSpeech.noAccess) == "noPermission"
      && VoiceCheckHearing.failure("Allow microphone access or type.") == "noPermission"
      && VoiceCheckHearing.failure("Allow Speech Recognition or type.") == "noPermission"
      && VoiceCheckHearing.failure(LiveAgentSpeech.noRecognizer) == "noRecognizer"
      && VoiceCheckHearing.failure("Set up on-device Dictation in Keyboard or type.") == "noRecognizer"
      && VoiceCheckHearing.failure("Speech is unavailable. Try again or type.") == "noRecognizer"
      && VoiceCheckHearing.failure(LiveAgentSpeech.noInput) == "noMicrophone"
      && VoiceCheckHearing.failure(LiveAgentSpeech.noStart) == "noMicrophone"
      && VoiceCheckHearing.failure(MicRoute.bluetooth.failure) == "noMicrophone"
      && VoiceCheckHearing.failure(MicRoute.internalMic.failure) == "noMicrophone"
      && VoiceCheckHearing.failure(MicRoute.other.failure) == "noMicrophone"
      && VoiceCheckHearing.failure("anything else") == "unavailable", "each failure has its own signal")
    expect(LiveAgentSpeech.recognizerUnavailable(domain: "kAFAssistantErrorDomain", code: 1110, available: false)
      && LiveAgentSpeech.recognizerUnavailable(domain: "kLSRErrorDomain", code: 102, available: true)
      && LiveAgentSpeech.recognizerUnavailable(domain: "kLSRErrorDomain", code: 201, available: true)
      && LiveAgentSpeech.recognizerUnavailable(domain: "kLSRErrorDomain", code: 300, available: true)
      && !LiveAgentSpeech.recognizerUnavailable(domain: "kLSRErrorDomain", code: 301, available: true)
      && LiveAgentSpeech.recognizerUnavailable(domain: "kAFAssistantErrorDomain", code: 1101, available: true)
      && LiveAgentSpeech.recognizerUnavailable(domain: "SFSpeechErrorDomain", code: 1, available: true)
      && !LiveAgentSpeech.recognizerUnavailable(domain: "kAFAssistantErrorDomain", code: 1110, available: true)
      && !LiveAgentSpeech.recognizerUnavailable(domain: "kAFAssistantErrorDomain", code: 203, available: true)
      && !LiveAgentSpeech.recognizerUnavailable(domain: "kAFAssistantErrorDomain", code: 216, available: true)
      && !LiveAgentSpeech.recognizerUnavailable(domain: NSCocoaErrorDomain, code: NSUserCancelledError, available: true),
      "recognizer drop and local/service errors stay distinct from ordinary no-speech and cancellation")
    expect(LiveAgentSpeech.immediateRecoveryFailure(reportRecognizerFailure: true, recognition: true, authorized: true) == LiveAgentSpeech.noRecognizer
      && LiveAgentSpeech.immediateRecoveryFailure(reportRecognizerFailure: true, recognition: true, authorized: false) == nil
      && LiveAgentSpeech.immediateRecoveryFailure(reportRecognizerFailure: true, recognition: false, authorized: true) == nil
      && LiveAgentSpeech.immediateRecoveryFailure(reportRecognizerFailure: false, recognition: true, authorized: true) == nil,
      "only authorized inline recognizer startup outage fails immediately as noRecognizer")
    do {
      // Authorized inline startup recognizer outage emits a single noRecognizer before onMic(false).
      let inlineDrop = LiveAgentSpeech()
      inlineDrop.reportRecognizerFailure = true
      var events: [String] = []
      inlineDrop.onMic = { flowing in if !flowing { events.append("noMicrophone") } }
      inlineDrop.onFailure = { reason in events.append(VoiceCheckHearing.failure(reason)) }
      let retried = inlineDrop.recoverAttempt(
        stage: "recognizer",
        recognition: true,
        authorized: true,
        unavailable: "Speech is unavailable. Try again or type.",
        scheduleRetry: false
      )
      expect(!retried && events == ["noRecognizer"], "authorized inline recognizer startup outage gives single noRecognizer without onMic(false)")

      // Unauthorized inline recognizer outage keeps permission-specific noPermission without onMic(false).
      let inlineNoAuth = LiveAgentSpeech()
      inlineNoAuth.reportRecognizerFailure = true
      var noAuthEvents: [String] = []
      inlineNoAuth.onMic = { flowing in if !flowing { noAuthEvents.append("noMicrophone") } }
      inlineNoAuth.onFailure = { reason in noAuthEvents.append(VoiceCheckHearing.failure(reason)) }
      let noAuthRetried = inlineNoAuth.recoverAttempt(
        stage: "recognizer",
        recognition: true,
        authorized: false,
        unavailable: "Allow Speech Recognition or type.",
        scheduleRetry: false
      )
      expect(!noAuthRetried && noAuthEvents == ["noPermission"], "unauthorized inline startup outage preserves noPermission")

      // Real microphone failure in inline mode still signals onMic(false) -> noMicrophone.
      let inlineMic = LiveAgentSpeech()
      inlineMic.reportRecognizerFailure = true
      var micEvents: [String] = []
      inlineMic.onMic = { flowing in if !flowing { micEvents.append("noMicrophone") } }
      inlineMic.onFailure = { reason in micEvents.append(VoiceCheckHearing.failure(reason)) }
      let micRetried = inlineMic.recoverAttempt(
        stage: "format",
        recognition: false,
        authorized: true,
        unavailable: "Speech is unavailable. Try again or type.",
        scheduleRetry: false
      )
      expect(micRetried && micEvents == ["noMicrophone"], "real inline mic failure still ends via onMic(false)")

      // Live session mode preserves retry recovery via onMic(false) before failing after retries exhaust.
      let liveDrop = LiveAgentSpeech()
      var liveEvents: [String] = []
      liveDrop.onMic = { flowing in if !flowing { liveEvents.append("micOff") } }
      liveDrop.onFailure = { reason in liveEvents.append("fail:" + reason) }
      let r1 = liveDrop.recoverAttempt(stage: "recognizer", recognition: true, authorized: true, unavailable: "Set up on-device Dictation in Keyboard or type.", scheduleRetry: false)
      let r2 = liveDrop.recoverAttempt(stage: "recognizer", recognition: true, authorized: true, unavailable: "Set up on-device Dictation in Keyboard or type.", scheduleRetry: false)
      let r3 = liveDrop.recoverAttempt(stage: "recognizer", recognition: true, authorized: true, unavailable: "Set up on-device Dictation in Keyboard or type.", scheduleRetry: false)
      let r4 = liveDrop.recoverAttempt(stage: "recognizer", recognition: true, authorized: true, unavailable: "Set up on-device Dictation in Keyboard or type.", scheduleRetry: false)
      expect(r1 && r2 && r3 && !r4 && liveEvents == ["micOff", "micOff", "micOff", "fail:Set up on-device Dictation in Keyboard or type."],
        "normal live session preserves 3 recovery retries before unavailableReason")
    }
    expect(VoiceCheckHearing.quiet < VoiceCheckHearing.longest, "silence is reported sooner than a long sentence is cut")
    for signal in VoiceCheckHearing.signals { expect(AgentMessages.event(["event":"practice", "signal":signal]), "practice signal \(signal)") }
    expect(AgentVoiceCheck.answer("Find thirty minutes for us").contains("Nothing was scheduled"), "calendar practice is simulated")
    expect(AgentVoiceCheck.answer("Find 30 minutes for us.") == AgentVoiceCheck.answer("Find thirty minutes for us") &&
           !AgentVoiceCheck.answer("Find 90 minutes for us").contains("Everyone is free"), "only the sample duration matches")
    expect(AgentVoiceCheck.answer("Can you hear me?").hasPrefix("Yes"), "a real final gets an audible answer")
    expect(AgentVoiceCheck.answer("").contains("try again"), "no false positive for an empty final")
    expect(AgentVoiceCheck.answer("How do I stop?").contains("Click Stop"), "teaches Stop")
    expect(AgentVoiceCheck.answer("Did you hear LinkedIn?").contains("LinkedIn") &&
           !AgentVoiceCheck.answer("Did you hear Lincoln?").contains("LinkedIn"), "no silent name correction")
    expect(!AgentVoiceCheck.answer("private sample").contains("private"), "never read unknown words out loud")
    var immediate = SpeechEndpoint()
    for i in 0..<14 { _ = immediate.feed(i % 3 == 0 ? -28 : -19, at: Double(i) * 0.02) }
    expect(immediate.speaking && immediate.floor < -50, "speech on the first buffer is not the room noise")
    // Equal 100 ms averages can hide several syllables. A steady signal
    // with the same average must still be classified as background noise.
    for rate in [24_000, 48_000] {
      let format = AVAudioFormat(standardFormatWithSampleRate: Double(rate), channels: 1)!
      let frames = AVAudioFrameCount(rate / 10)
      let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames)!
      pcm.frameLength = frames
      var startup = SpeechEndpoint()
      for changing in [false, true] {
        startup.reset()
        for i in 0..<Int(frames) {
          pcm.floatChannelData![0][i] = changing ? (i < Int(frames) / 2 ? 0.1 : 0.02) : sqrt(0.0052)
        }
        for i in 0..<5 {
          _ = startup.feed(LiveAgentSpeech.level(pcm), at: Double(i) / 10) { LiveAgentSpeech.onsetSlices(pcm) }
        }
        expect(startup.speaking == changing, "recognize the changing sound inside a long audio buffer")
      }
      // The first rise is at 200 ms. The first dip can be in the next
      // callback or in the very last buffer before the noise decision.
      for dip in [3, 5] {
        startup.reset()
        var scans: [Int] = []
        var events: [SpeechEndpoint.Event] = []
        for tick in 0...6 {
          for i in 0..<Int(frames) {
            let early = i < Int(frames) / 2
            let value: Float
            switch tick {
            case 0, 1: value = 0
            case 2: value = early ? 0 : 0.1
            case dip: value = early ? 0.1 : 0.02
            default: value = sqrt(0.0052)
            }
            pcm.floatChannelData![0][i] = value
          }
          let event = startup.feed(LiveAgentSpeech.level(pcm), at: Double(tick) / 10) {
            scans.append(tick)
            return LiveAgentSpeech.onsetSlices(pcm)
          }
          if let event { events.append(event) }
        }
        expect(events == [.start(at: 0.2)] && startup.floor < -50, "keep a delayed first syllable across calibration")
        expect(scans == Array(2...dip), "scan only pending startup buffers, once each")
      }
    }
    for pop in [false, true] {
      var noise = SpeechEndpoint()
      _ = noise.feed(-80, at: 0)
      if pop { _ = noise.feed(-15, at: 0.05) }
      _ = noise.feed(-80, at: 0.1)
      for tick in 2...6 {
        _ = noise.feed(-42, at: Double(tick) / 10) { tick == 2 ? [-140, -42] : [-42, -42] }
      }
      expect(!noise.speaking && noise.floor == -42, "a previous pop cannot turn steady room noise into speech")
    }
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
    expect(endpoint.lastEnd == "silence", "a pause ends it as silence")
    // Fix 6: an utterance is at most 20 s. Talking on starts the next one at once, so the words
    // after the cap are heard and the desktop can join them to the cut-off part.
    let ended = events.count
    feed(-20, 21)
    expect(events.count >= ended + 3, "one start, one end at the cap and the next start")
    if events.count >= ended + 3, case .end = events[ended + 1] {} else {
      expect(false, "speech longer than 20 s ends at the cap")
    }
    expect(endpoint.lastEnd == "cap", "the cap names itself")
    expect(endpoint.speaking, "talking on after the cap is the next utterance, at once")
    feed(-62, 0.6)
    if case .end = events.last {} else { expect(false, "the true endpoint ends it") }
    expect(endpoint.lastEnd == "silence", "the next utterance ends at the pause")

    // Fix 6: a fan that stays steady well under the voice ends the utterance as noise, and a
    // softer voice than the first still starts the next request.
    var fan = SpeechEndpoint()
    var at = 0.0
    var fanEvents: [SpeechEndpoint.Event] = []
    var quiets = 0
    let blow = { (level: Float, seconds: Double) in
      let end = at + seconds
      while at < end - 1e-9 {
        if let event = fan.feed(level, at: at) { fanEvents.append(event) }
        if fan.takeQuiet() { quiets += 1 }
        at += 0.02
      }
    }
    blow(-62, 0.5)
    blow(-20, 1)
    expect(fanEvents.count == 1 && quiets == 0, "speech starts, no quiet yet")
    blow(-38, 0.5)
    expect(fanEvents.count == 1 && fan.speaking, "half a second of fan is not yet an end")
    expect(quiets == 1, "fix 4: the first quiet after speech is signalled once")
    blow(-37, 0.4)
    expect(fanEvents.count == 2 && !fan.speaking && fan.lastEnd == "noise", "a steady fan ends the utterance as noise")
    blow(-38, 1)
    expect(fanEvents.count == 2, "the fan alone never starts a request")
    blow(-24, 0.3)
    expect(fanEvents.count == 3 && fan.speaking, "a softer voice still starts the next request")
    var wobble = SpeechEndpoint()
    var w = 0.0
    var wobbleEnds = 0
    for step in 0..<200 {
      let level: Float = step < 25 ? -62 : step < 75 ? -20 : (step % 4 < 2 ? -30 : -40)
      if case .end = wobble.feed(level, at: w) { wobbleEnds += 1 }
      w += 0.02
    }
    expect(wobbleEnds == 0 && wobble.speaking, "a level that swings 10 dB is speech, not a fan")

    // Fix 11: no buffer for 2 s while listening is reported once, and again when they return.
    expect(MicRecovery.valid(rate: 24000, channels: 1) && MicRecovery.valid(rate: 48000, channels: 2)
      && !MicRecovery.valid(rate: 0, channels: 1) && !MicRecovery.valid(rate: 48000, channels: 0)
      && !MicRecovery.valid(rate: .nan, channels: 1), "native mic format changes and invalid routes")
    let intFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 24_000,
                                  channels: 1, interleaved: false)!
    let integer = AVAudioPCMBuffer(pcmFormat: intFormat, frameCapacity: 8)!
    integer.frameLength = 8
    let stereo = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48_000,
                               channels: 2, interleaved: true)!
    let empty = AVAudioPCMBuffer(pcmFormat: stereo, frameCapacity: 8)!
    for unusable in [integer, empty] {
      expect(LiveAgentSpeech.copy(unusable) == nil && LiveAgentSpeech.level(unusable) == -100 &&
             LiveAgentSpeech.onsetSlices(unusable).isEmpty, "reject invalid PCM before accessing samples")
    }
    empty.frameLength = 8
    for i in 0..<16 { empty.floatChannelData![0][i] = Float(i) / 16 }
    let copied = LiveAgentSpeech.copy(empty)
    withExtendedLifetime(copied) {
      expect(copied?.floatChannelData?[0][15] == Float(15) / 16, "a valid interleaved tap copies both channels")
    }
    expect(LiveAgentSpeech.level(empty, frames: 0..<9) == -100, "a slice cannot read past the last sample")
    var recovery = MicRecovery()
    expect(recovery.retry(authorized: false) == nil, "no retry after permission loss")
    for delay in [0.2, 0.5, 1.0] {
      expect(recovery.retry(authorized: true) == delay, "bounded route backoff")
      expect(recovery.received(at: 0), "first buffer marks listening")
      expect(!recovery.received(at: 1), "one second of audio does not reset a flapping route")
    }
    expect(recovery.retry(authorized: true) == nil, "a fourth route failure stops")
    var stable = MicRecovery()
    _ = stable.retry(authorized: true)
    _ = stable.received(at: 0)
    _ = stable.received(at: 5)
    expect(stable.retry(authorized: true) == 0.2, "sustained audio restores retry budget")
    var mic = MicWatch()
    mic.reset(at: 0)
    expect(!mic.tick(at: 1.9), "under 2 s is not silence")
    expect(mic.tick(at: 2.1) && mic.silent, "2 s without a buffer is silent")
    expect(!mic.tick(at: 3), "silent once")
    expect(mic.buffer(at: 3.2) && !mic.silent, "buffers again are flowing")
    expect(!mic.buffer(at: 3.3), "flowing once")
    mic.reset(at: nil)
    expect(!mic.tick(at: 100), "not listening owes no warning")
    var line = CompanionLine.Inputs()
    line.listening = true
    line.micSilent = true
    expect(CompanionLine.make(line).detail == "The microphone stopped sending sound."
      && CompanionLine.make(line).tone == .warn, "the panel says the microphone stopped")
    line.muted = true
    expect(CompanionLine.make(line).detail != CompanionLine.micSilent, "a muted mic is not a fault")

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

    var ramp = SpeechEndpoint()
    for i in 0..<40 {
      let level = min(Float(-40), -65 + Float(i) * 4)
      expect(ramp.feed(level, at: Double(i) * 0.02) == nil, "a mic warming up into room noise does not start a command")
    }

    var noisy = SpeechEndpoint()
    var time = 0.0
    while time < 2 {
      let hum: Float = Int(time * 50) % 2 == 0 ? -40 : -42
      expect(noisy.feed(hum, at: time) == nil, "ambient noise must never start a command")
      time += 0.02
    }
    expect(noisy.threshold > -30 && !noisy.speaking, "the threshold adapts to a loud room")
    for i in 0..<10 { _ = noisy.feed(-19, at: time + Double(i) * 0.02) }
    expect(noisy.speaking, "the next request still starts above a loud room")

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
    // 1884 input visibility: a click on the mark or status never hides a field that shows but
    // lacks the keyboard; it gives the field the keyboard, so typed words never reach the app in
    // front. Only a click on a focused, empty field closes it, and a draft is never hidden.
    expect(CompanionInputClick.decide(expanded: false, key: false, empty: true) == .open, "a click opens the field")
    expect(CompanionInputClick.decide(expanded: true, key: false, empty: true) == .focus,
           "a field opened by the shortcut takes the keyboard on a click instead of closing")
    expect(CompanionInputClick.decide(expanded: true, key: false, empty: false) == .focus, "a draft is focused")
    expect(CompanionInputClick.decide(expanded: true, key: true, empty: false) == .focus, "a focused draft stays")
    expect(CompanionInputClick.decide(expanded: true, key: true, empty: true) == .close, "a focused empty field closes")
    expect(CompanionInputClick.menuTitle(expanded: true, key: false, empty: true) == "Type a request"
           && CompanionInputClick.menuTitle(expanded: true, key: true, empty: true) == "Hide input",
           "the menu names what a click would do")
    // A reply after "Show the bar" stays until the next request; otherwise 6 to 35 s as before.
    expect(CompanionReply.seconds(characters: 10, held: false) == 6
           && CompanionReply.seconds(characters: 300, held: false) == 20
           && CompanionReply.seconds(characters: 5_000, held: false) == 35, "reading time unchanged")
    expect(CompanionReply.seconds(characters: 10, held: true) == CompanionReply.heldSeconds
           && CompanionReply.heldSeconds >= 60, "a held reply waits for the next request")
    // A held reply stays readable, but after the usual reading time "make it bigger" is about the
    // window in front again, never the reply: the refusal past Persi says to ask again.
    expect(CompanionReply.referable(visible: true, shownAgo: 3, characters: 80), "a fresh reply is “it”")
    expect(!CompanionReply.referable(visible: true, shownAgo: 30, characters: 80),
           "a held reply past its reading time is not “it”")
    expect(!CompanionReply.referable(visible: false, shownAgo: 1, characters: 80), "a hidden reply is not “it”")
    expect(ReplyAdjustment.parse("make it bigger", hasReply: false) == nil
           && ReplyAdjustment.parse("Make this window bigger.", hasReply: false) == nil
           && ReplyAdjustment.parse("Make this window bigger.", hasReply: true) == nil,
           "the tutorial's window step never resizes the reply")
    let monitors = [CGRect(x: 0, y: 0, width: 1440, height: 900), CGRect(x: -1280, y: 100, width: 1280, height: 800)]
    let card = CGRect(x: -900, y: 20, width: 420, height: 390)
    if let (index, box) = CompanionPlacement.tutorial(card, primaryHeight: 900, screens: monitors) {
      expect(index == 1 && box.maxY == 880, "the card stays on the upper left monitor in AppKit coordinates")
      let bar = CompanionPlacement.fit(CGRect(x: -970, y: 770, width: 620, height: 100),
                                       inside: monitors[index], avoiding: [box])
      expect(monitors[index].contains(bar) && !bar.intersects(box), "the input opens clear of the tutorial")
    } else { expect(false, "card has a display") }
    expect(CompanionPlacement.tutorial(card, primaryHeight: 900, screens: [monitors[0]]) == nil,
           "the unplugged monitor gives way to the available one")
    // Show the bar never carries a microphone choice and is never a listen.
    if let request = AgentWire.parseRequest(#"{"id":9,"op":"showInput","hold":true}"#),
       case .showInput(let hold, nil) = request.body {
      expect(hold && request.op == "showInput", "showInput parses")
    } else {
      expect(false, "showInput parses")
    }
    expect(AgentWire.parseRequest(#"{"id":9,"op":"showInput","hold":true,"on":true}"#) == nil,
           "showInput refuses a microphone key")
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
    expect(CompanionFlight.duration(distance: 100) == 0.35, "short flights take 0.35 s, past the 300 ms lead")
    expect(abs(CompanionFlight.duration(distance: 900) - 0.6) < 1e-9, "900 pt takes 0.6 s")
    expect(CompanionFlight.duration(distance: 5000) == 0.75, "long flights take 0.75 s")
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
    var recipients = CompanionRecipients(names: ["Local server", "OpenAI", "OpenRouter"])
    expect(!recipients.label(practicing: false).text.contains("Audio"), "no speech credential, no audio claim")
    recipients.speechKeyAvailable = true
    recipients.setPlanner("Planner")
    let disclosed = recipients.label(practicing: false)
    expect(disclosed.text == "Screen → Planner · Audio → OpenAI · Approved: OpenRouter",
           "the bar shows the separate check alongside the screen and audio destinations")
    expect(disclosed.detail.contains("Planner, OpenAI, OpenRouter"), "changing the screen label preserves safety recipients")
    expect(recipients.label(practicing: true).text == "Voice check", "practice always stays local")
    recipients.speechKeyAvailable = false
    expect(recipients.label(practicing: false).text == "Screen → Planner · Approved: OpenAI, OpenRouter",
           "a rejected key clears the audio claim without hiding other approved recipients")
    recipients.sharedApp = "Inkwell"
    let oneApp = recipients.label(practicing: false)
    expect(oneApp.text == "Inkwell → Planner · Approved: OpenAI, OpenRouter"
             && oneApp.detail.hasPrefix("Only Inkwell and requests go to Planner."),
           "one shared app replaces the screen label and keeps every approved recipient")
    expect(CompanionRecipients(sharedApp: "Inkwell").label(practicing: false)
             == ("Inkwell only", "Only Inkwell is visible to Persi Jarvis on this Mac"),
           "a local one-app share names the app, and Persi Jarvis by its full name")
    func wave(_ input: Bool, _ silent: Bool = false, level: CGFloat = 0, reply: Bool = false,
              stopped: Bool = false, reduced: Bool = false) -> CGFloat? {
      CompanionSpeech.strength(listening: input, silent: silent, level: level, speaking: reply,
                               stopped: stopped, reduced: reduced)
    }
    expect(wave(false) == nil && wave(true, true) == nil, "idle and missing audio restore the resting bars")
    expect(wave(true) == 0.5 && wave(true, level: 1) == 1, "listening follows the local input level")
    expect(wave(false, reply: true) == 1, "spoken reply moves even with the microphone off")
    expect(wave(true, stopped: true) == nil && wave(true, reply: true, reduced: true) == nil,
           "stop and reduced motion suppress animation")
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

  // MARK: Mark motion

  static func markMotion() {
    var gate = VoiceGate()
    var room = 0.0
    for i in 0..<60 { room = gate.level(Float(-55 + 2 * sin(Double(i)))) }
    expect(room < 0.05, "room noise leaves the mark dark")
    expect(gate.level(-30) > 0.5, "the first syllable lights the mark at once")
    // A cafe or a fan: the room at -40 dB for 30 s of 10 Hz samples, then a voice at -30 dB.
    var noisy = VoiceGate(), hum = 0.0
    for i in 0..<300 { hum = noisy.level(Float(-40 + 1.5 * sin(Double(i)))) }
    expect(hum < 0.05, "a loud room leaves the mark dark")
    expect(noisy.level(-30) > 0.35, "a voice 10 dB above a loud room still lights the mark")
    var fresh = VoiceGate(), other = VoiceGate()
    expect(fresh.level(.nan) == 0 && other.level(-.infinity) == 0, "a broken sample is silence")

    var rest = MarkMotion()
    rest.set(.rest, reduceMotion: false)
    rest.step(0.1)
    expect(!rest.moving && rest.look == MarkMotion.Look(angle: rest.look.angle), "at rest nothing moves and frames stop")

    // A scripted session at 60 Hz with the level at 10 Hz: no frame jumps, and it ends idle.
    for reduce in [false, true] {
      var motion = MarkMotion()
      var previous = motion.look
      var firstLit: Double?
      var peak: CGFloat = 0
      var largest: CGFloat = 0
      var worst = -1
      for tick in 0..<360 {
        let t = Double(tick) / 60
        let phase: MarkMotion.Phase = t < 2 ? .listening : t < 3 ? .thinking : t < 3.8 ? .acting : t < 4.2 ? .done : .rest
        motion.set(phase, reduceMotion: reduce)
        if tick % 6 == 0 { motion.hear((18..<96).contains(tick) ? 1 : 0) }
        motion.step(1.0 / 60)
        let look = motion.look
        if firstLit == nil && look.level > (reduce ? 0.1 : 0.25) { firstLit = t }
        peak = max(peak, look.level)
        for (index, pair) in [(look.level, previous.level), (look.glow, previous.glow), (look.arc, previous.arc),
                              (look.warm, previous.warm), (look.lean, previous.lean), (look.flash, previous.flash)].enumerated() {
          if abs(pair.0 - pair.1) > largest { largest = abs(pair.0 - pair.1); worst = index }
        }
        if reduce { expect(look.angle == previous.angle && look.ring == 0 && look.lean == 0, "Reduce Motion: nothing travels") }
        previous = look
      }
      expect(largest < 0.2, "no quality changes by more than a fifth in one frame (\(largest) in \(worst))")
      expect(firstLit.map { $0 - 0.3 < 0.1 } == true, "the voice shows within 0.1 s of its first sample (\(String(describing: firstLit)), reduce \(reduce))")
      expect(reduce ? peak <= 1.0 / 3 + 0.01 : peak > 0.9, "Reduce Motion keeps the voice to a third")
      motion.step(0.1)
      for _ in 0..<120 { motion.step(1.0 / 60) }
      expect(!motion.moving, "after done the mark settles and the display link can stop")
    }
    var done = MarkMotion()
    done.set(.acting, reduceMotion: false)
    for _ in 0..<30 { done.step(1.0 / 60) }
    done.set(.done, reduceMotion: false)
    done.step(1.0 / 60)
    let first = done.look.flash
    for _ in 0..<6 { done.step(1.0 / 60) }
    expect(first < 0.5 && done.look.flash > first && done.look.warm > 0.9, "done flashes by rising, never popping")
    var stalled = MarkMotion()
    stalled.set(.thinking, reduceMotion: false)
    stalled.step(30)
    expect(stalled.look.arc.isFinite && stalled.look.arc < 1, "a stalled frame cannot blow the springs up")
  }

  // MARK: Text layout

  static func textLayout() {
    expect(TextLayout.readableWidth(font: 16, padding: 16, area: 2000) == 400
      && TextLayout.readableWidth(font: 28, padding: 16, area: 500) == 500, "a readable measure, never wider than the display")
    var checked = 0
    for area in [CGRect(x: 0, y: 70, width: 1280, height: 705), CGRect(x: -1600, y: -200, width: 1024, height: 740),
                 CGRect(x: 1512, y: 300, width: 900, height: 1500)] {
      for fx in [0.0, 0.08, 0.5, 0.92, 1.0] as [CGFloat] {
        for fy in [0.0, 0.08, 0.5, 0.92, 1.0] as [CGFloat] {
          for size in [CGSize(width: 140, height: 40), CGSize(width: 400, height: 180), CGSize(width: 680, height: 260)] {
            let anchorSize = CGSize(width: 120, height: 44)
            let anchor = CGRect(x: area.minX + (area.width - anchorSize.width) * fx,
                                y: area.minY + (area.height - anchorSize.height) * fy,
                                width: anchorSize.width, height: anchorSize.height)
            let icon = CGRect(x: anchor.minX - 50, y: anchor.minY, width: 40, height: 40).intersection(area)
            let placed = TextLayout.place(TextLayout.Request(size: size, anchor: anchor, area: area,
                                                             avoid: icon.isNull ? [] : [icon]))
            expect(area.insetBy(dx: -0.5, dy: -0.5).contains(placed.frame), "text stays inside the visible frame")
            expect(!placed.frame.intersects(anchor), "text never covers what it belongs to")
            expect(placed.frame.size == size, "every size here has room somewhere")
            if placed.clear, !icon.isNull { expect(!placed.frame.intersects(icon), "text keeps off the icon") }
            // The text grows a line at a time: same side, and the edge next to the anchor stays put.
            var keep = placed.side
            var edge = TextLayout.place(TextLayout.Request(size: size, anchor: anchor, area: area)).frame
            for extra in stride(from: CGFloat(0), through: 80, by: 20) {
              let grown = TextLayout.place(TextLayout.Request(size: CGSize(width: size.width, height: size.height + extra),
                                                              anchor: anchor, area: area, keep: keep))
              if grown.side == keep && grown.clear {
                switch keep {
                case .below: expect(abs(grown.frame.maxY - edge.maxY) < 0.5 || extra == 0, "growing below keeps the top edge")
                case .above: expect(abs(grown.frame.minY - edge.minY) < 0.5 || extra == 0, "growing above keeps the bottom edge")
                default: break
                }
              }
              keep = grown.side
              edge = grown.frame
            }
            checked += 1
          }
        }
      }
    }
    expect(checked == 225, "every corner, edge and size was placed")
    // A target in the top right corner under the menu bar: the label flips below and to the left.
    let area = CGRect(x: 0, y: 70, width: 1280, height: 705)
    let corner = CGRect(x: 1220, y: 740, width: 52, height: 28)
    let flipped = TextLayout.place(TextLayout.Request(size: CGSize(width: 420, height: 90), anchor: corner, area: area,
                                                      prefer: [.above, .below, .right, .left]))
    expect(flipped.side == .below && flipped.frame.maxX <= corner.maxX + 0.5, "flips below, grows away from the edge")
    // Something already in the way: the label slides past it rather than covering it.
    let blocker = CGRect(x: 500, y: 300, width: 300, height: 100)
    let slid = TextLayout.place(TextLayout.Request(size: CGSize(width: 200, height: 60),
                                                   anchor: CGRect(x: 600, y: 410, width: 80, height: 30), area: area,
                                                   avoid: [blocker], prefer: [.below]))
    expect(slid.clear && !slid.frame.intersects(blocker), "a label moves past what it must not cover")
    let start = TextLayout.place(TextLayout.Request(size: CGSize(width: 400, height: 100),
                                                    anchor: CGRect(x: 440, y: 700, width: 400, height: 50), area: area,
                                                    align: .start))
    expect(start.frame.minX == 440, "the reply lines up with the mark's edge")
    let tall = TextLayout.place(TextLayout.Request(size: CGSize(width: 300, height: 2000),
                                                   anchor: CGRect(x: 600, y: 400, width: 80, height: 30), area: area))
    expect(!tall.clear && area.contains(tall.frame) && !tall.frame.intersects(CGRect(x: 600, y: 400, width: 80, height: 30)),
           "text taller than the display is cut to the largest room, still off its anchor")
    expect(CompanionPlacement.liveWidth(natural: 300, held: nil, comfortable: 440, least: 260, widest: 640) == 440
      && CompanionPlacement.liveWidth(natural: 300, held: 520, comfortable: 440, least: 260, widest: 640) == 520
      && CompanionPlacement.liveWidth(natural: 900, held: 520, comfortable: 440, least: 260, widest: 640) == 640,
           "live words hold the pill at one width and never shrink it word by word")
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

  // MARK: Secure input

  /// Who holds secure keyboard entry decides what may run: t95 refused 21 of 24 requests because a
  /// background app held it while no password field was in front.
  static func secureInputHolder() {
    let app = SecureInputHold.App(regular: true, name: "Persi", partOfFront: false)
    let plain = SecureInputHold.Focus.element(pid: 10, secure: false)
    expect(SecureInputHold.decide(enabled: false, holder: 20, front: 10, app: app, focus: plain) == .off,
           "off allows everything")
    // Holder in front: today's full refusal.
    let front = SecureInputHold.decide(enabled: true, holder: 10, front: 10, app: app, focus: plain)
    expect(front == .blocking && front.blocksLook && front.blocksKeys, "the front app holding it refuses all")
    expect(SecureInputHold.decide(enabled: true, holder: 20, front: 10,
                                  app: .init(regular: true, name: "Chrome Helper", partOfFront: true), focus: plain)
      == .blocking, "a process of the front app counts as the front app")
    // Holder in the background: look and point, never keys.
    let background = SecureInputHold.decide(enabled: true, holder: 20, front: 10, app: app, focus: plain)
    expect(background == .background(pid: 20, name: "Persi"), "a background holder")
    expect(!background.blocksLook && background.blocksKeys, "looks run, keys never")
    expect(background.blocks(20) && !background.blocks(10) && background.blocks(nil), "the holder itself is off limits")
    expect(background.holderName == "Persi" && background.holder == 20, "the holder is named")
    expect(SecureInputHold.decide(enabled: true, holder: 20, front: 10, app: app, focus: .none) == background,
           "no keyboard focus does not block a background holder")
    // A focus read that failed may hide a secure field or the holder's own panel.
    expect(SecureInputHold.decide(enabled: true, holder: 20, front: 10, app: app, focus: .unknown) == .blocking,
           "an unreadable focus refuses all")
    // Holder unknown: full refusal.
    for (holder, front, holderApp) in [(nil, 10, app), (0, 10, app), (20, nil, app), (20, 10, nil),
                                       (20, 10, .init(regular: false, name: "SecurityAgent", partOfFront: false))]
      as [(pid_t?, pid_t?, SecureInputHold.App?)] {
      expect(SecureInputHold.decide(enabled: true, holder: holder, front: front, app: holderApp, focus: plain)
        == .blocking, "an unknown or unusual holder refuses all")
    }
    // A secure field has focus, or the holder has keyboard focus: full refusal.
    expect(SecureInputHold.decide(enabled: true, holder: 20, front: 10, app: app, focus: .element(pid: 10, secure: true)) == .blocking,
           "a focused secure field refuses all")
    expect(SecureInputHold.decide(enabled: true, holder: 20, front: 10, app: app, focus: .element(pid: 20, secure: false)) == .blocking,
           "a holder panel with keyboard focus refuses all")
    expect(!SecureInputHold.off.blocksKeys && !SecureInputHold.off.blocks(20), "off blocks nothing")

    // Every branch is reached once, and decide is exactly decideBranch's answer.
    typealias Inputs = (enabled: Bool, holder: pid_t?, front: pid_t?, app: SecureInputHold.App?, focus: SecureInputHold.Focus)
    let cases: [(Inputs, SecureInputHold.Branch, SecureInputHold)] = [
      ((false, 20, 10, app, plain), .disabled, .off),
      ((true, nil, 10, app, plain), .holderUnknown, .blocking),
      ((true, 0, 10, app, plain), .holderUnknown, .blocking),
      ((true, 20, nil, app, plain), .frontUnknown, .blocking),
      ((true, 20, 0, app, plain), .frontUnknown, .blocking),
      ((true, 10, 10, app, plain), .holderIsFront, .blocking),
      ((true, 20, 10, nil, plain), .holderGone, .blocking),
      ((true, 20, 10, .init(regular: false, name: "x", partOfFront: false), plain), .holderNotRegular, .blocking),
      ((true, 20, 10, .init(regular: true, name: "x", partOfFront: true), plain), .holderPartOfFront, .blocking),
      ((true, 20, 10, app, .unknown), .focusUnknown, .blocking),
      ((true, 20, 10, app, .element(pid: 10, secure: true)), .focusSecure, .blocking),
      ((true, 20, 10, app, .element(pid: 20, secure: true)), .focusSecure, .blocking),
      ((true, 20, 10, app, .element(pid: 20, secure: false)), .focusInHolder, .blocking),
      ((true, 20, 10, app, plain), .background, background),
      ((true, 20, 10, app, .none), .background, background),
    ]
    for (input, branch, hold) in cases {
      let got = SecureInputHold.decideBranch(enabled: input.enabled, holder: input.holder, front: input.front,
                                             app: input.app, focus: input.focus)
      expect(got.0 == hold && got.1 == branch, "decideBranch gives \(branch.rawValue)")
      expect(SecureInputHold.decide(enabled: input.enabled, holder: input.holder, front: input.front, app: input.app,
                                    focus: input.focus) == got.0, "decide equals decideBranch for \(branch.rawValue)")
    }
    expect(Set(cases.map { $0.1 }) == Set(SecureInputHold.Branch.allCases), "every branch is reached")

    // The walk's words and the focus pid's class.
    expect(SecureInputHold.walkWord(role: .failed, roleWhy: "-25204", subrole: .absent, subroleWhy: "-25212")
      == "role_err=-25204", "a failed role read")
    expect(SecureInputHold.walkWord(role: .absent, roleWhy: "-25212", subrole: .absent, subroleWhy: "-25212")
      == "role_err=-25212", "an absent role")
    expect(SecureInputHold.walkWord(role: .failed, roleWhy: "deadline", subrole: .failed, subroleWhy: "deadline")
      == "deadline", "the deadline")
    expect(SecureInputHold.walkWord(role: .value("AXGroup"), roleWhy: "0", subrole: .failed, subroleWhy: "-25205")
      == "subrole_err=-25205", "a failed subrole read")
    expect(SecureInputHold.walkWord(role: .value("AXTextField"), roleWhy: "0", subrole: .value("AXSecureTextField"),
                                    subroleWhy: "0") == "secure", "a secure field names no role")
    expect(SecureInputHold.pidClass(10, front: 10, holder: 20) == "front"
      && SecureInputHold.pidClass(20, front: 10, holder: 20) == "holder"
      && SecureInputHold.pidClass(30, front: 10, holder: 20) == "other"
      && SecureInputHold.pidClass(nil, front: 10, holder: 20) == "none", "focus pid classes")

    // The secure_hold line: pids, bundle ids, codes and fixed words only.
    var trace = SecureInputHold.FocusTrace(src: "system")
    trace.sysErr = -25204
    trace.sysMs = 0.04
    trace.walk = "-"
    var log = SecureInputHold.DecisionLog(
      hold: .blocking, branch: .focusUnknown, holderPid: 677, holderClass: "regular", holderBundle: "com.apple.finder",
      frontPid: 900, frontBundle: "com.google.chrome.for.testing", trace: trace, ms: 43)
    expect(log.line == "secure_hold decision=blocking branch=focus_unknown holder_pid=677 holder_class=regular "
      + "holder_bundle=com.apple.finder front_pid=900 front_bundle=com.google.chrome.for.testing focus_src=system "
      + "sys_err=-25204 sys_ms=0.0 app_err=- walk=- walk_len=0 holder_onscreen=- other_panels=- ms=43",
      "the secure_hold line: \(log.line)")
    let offLine = SecureInputHold.DecisionLog(hold: .off, branch: .disabled).line
    expect(offLine == "secure_hold decision=off branch=disabled holder_pid=- holder_class=unknown holder_bundle=- "
      + "front_pid=- front_bundle=- focus_src=none sys_err=- sys_ms=- app_err=- walk=- walk_len=- holder_onscreen=- "
      + "other_panels=- ms=0", "the off line: \(offLine)")
    log.holderBundle = "My Passwords"
    log.frontBundle = "Bank — Sign in: password reset"
    log.trace?.walk = "role_err=-25204 AXSecureTextField"
    for leak in ["My", "Passwords", "Bank", "Sign", "password", "AXSecure"] {
      expect(!log.line.contains(leak), "the line never carries a name, title or role: \(log.line)")
    }
    expect(log.line.contains("holder_bundle=- ") && log.line.contains("front_bundle=- ") && log.line.contains("walk=- "),
           "names and titles become -")
    log.trace?.walk = "parent_err=-25202"
    expect(log.line.contains("walk=parent_err=-25202 walk_len=0"), "a walk code is kept")

    // Change-only, at most one line a second; a dropped change is written once the second passes.
    let first = log.key
    var changed = log
    changed.branch = .background
    changed.hold = background
    expect(SecureInputHold.DecisionLog.shouldWrite(first, last: nil, lastAt: nil, now: 5), "the first line")
    expect(!SecureInputHold.DecisionLog.shouldWrite(first, last: first, lastAt: 1, now: 50), "an unchanged tuple")
    expect(!SecureInputHold.DecisionLog.shouldWrite(changed.key, last: first, lastAt: 5, now: 5.5), "within a second")
    expect(SecureInputHold.DecisionLog.shouldWrite(changed.key, last: first, lastAt: 5, now: 6), "after a second")
    var slower = log
    slower.ms = 99
    slower.trace?.sysMs = 80
    expect(slower.key == log.key, "timings alone do not change the tuple")

    // The window that takes a pointer event: the holder's at any layer, until another layer 0 window.
    func row(_ pid: pid_t, layer: Int, _ rect: CGRect) -> [String: Any] {
      [kCGWindowOwnerPID as String: NSNumber(value: pid), kCGWindowLayer as String: NSNumber(value: layer),
       kCGWindowBounds as String: rect.dictionaryRepresentation as NSDictionary]
    }
    let whole = CGRect(x: 0, y: 0, width: 100, height: 100)
    let at = CGPoint(x: 50, y: 50)
    expect(SecureInputHold.holderAt([row(20, layer: 0, whole)], point: at, holder: 20, helper: 99),
           "the holder's window under the pointer")
    expect(SecureInputHold.holderAt([row(20, layer: 3, whole), row(10, layer: 0, whole)], point: at, holder: 20, helper: 99),
           "a holder panel above the front window")
    expect(SecureInputHold.holderAt([row(99, layer: 0, whole), row(20, layer: 0, whole)], point: at, holder: 20, helper: 99),
           "the helper's own window is looked through")
    expect(SecureInputHold.holderAt([row(30, layer: 25, whole), row(20, layer: 0, whole)], point: at, holder: 20, helper: 99),
           "another app's overlay is looked through")
    expect(!SecureInputHold.holderAt([row(10, layer: 0, whole), row(20, layer: 0, whole)], point: at, holder: 20, helper: 99),
           "the holder behind the front window")
    expect(!SecureInputHold.holderAt([row(20, layer: 0, CGRect(x: 200, y: 0, width: 10, height: 10)), row(10, layer: 0, whole)],
                                     point: at, holder: 20, helper: 99), "the holder elsewhere on screen")

    // The holder is read from the session, else from its IOConsoleUsers entry.
    let key = SecureInputHold.holderKey
    expect(SecureInputHold.holderPid(session: [key: NSNumber(value: 501)], consoleUsers: nil) == 501, "session pid")
    let session: [String: Any] = ["kCGSSessionAuditIDKey": NSNumber(value: 7), "kCGSSessionUserIDKey": NSNumber(value: 501)]
    let users: [[String: Any]] = [
      ["kCGSSessionAuditIDKey": NSNumber(value: 8), key: NSNumber(value: 99)],
      ["kCGSSessionAuditIDKey": NSNumber(value: 7), key: NSNumber(value: 42)],
    ]
    expect(SecureInputHold.holderPid(session: session, consoleUsers: users) == 42, "the same audit session's entry")
    expect(SecureInputHold.holderPid(session: session, consoleUsers: [users[0]]) == nil, "another session is unknown")
    expect(SecureInputHold.holderPid(session: [key: NSNumber(value: 0)], consoleUsers: nil) == nil, "pid 0 is unknown")
    expect(SecureInputHold.holderPid(session: nil, consoleUsers: nil) == nil, "nothing read is unknown")
    let noAudit: [String: Any] = ["kCGSSessionUserIDKey": NSNumber(value: 501)]
    expect(SecureInputHold.holderPid(session: noAudit, consoleUsers: [
      ["kCGSSessionUserIDKey": NSNumber(value: 501), "kCGSSessionOnConsoleKey": NSNumber(value: true), key: NSNumber(value: 5)],
      ["kCGSSessionUserIDKey": NSNumber(value: 501), "kCGSSessionOnConsoleKey": NSNumber(value: true), key: NSNumber(value: 6)],
    ]) == nil, "two console entries that disagree are unknown")
    expect(SecureInputHold.cleanName("  Pass\u{7}word\n ") == "Password", "a clean name")
    expect(SecureInputHold.inside("/A/B.app/Contents/MacOS/x", bundle: "/A/B.app")
      && !SecureInputHold.inside("/A/B.apps/x", bundle: "/A/B.app"), "inside a bundle")

    // Capture: a background holder's windows are excluded; a filter that opted it in withholds.
    expect(LiveCapture.secureWithholds(.blocking, included: []), "blocking withholds every sample")
    expect(!LiveCapture.secureWithholds(background, included: [10, 30]), "a filter without the holder is fine")
    expect(LiveCapture.secureWithholds(background, included: [10, 20]), "a filter with the holder withholds")
    expect(LiveCapture.secureWithholds(background, included: nil), "no filter yet withholds")
    expect(!LiveCapture.secureWithholds(.off, included: [20]), "off never withholds")
    let excluded = AgentExclusions(pids: [1], hostRoot: nil).adding(20)
    expect(excluded.pids == [1, 20] && !LiveCapture.stillValid(included: [10, 20], under: excluded),
           "a running filter that opted the holder in ends")

    // Which steps a background holder refuses: keys, text and gestures.
    for command: AgentCommand in [.type("x"), .press(["return"]), .typeElement(1, "x")] {
      expect(AgentRules.refusedUnderHeldInput(command), "refused under a held keyboard: " + command.verb)
    }
    for command: AgentCommand in [.click(x: 1, y: 1, button: .left, count: 1), .scroll(x: 1, y: 1, dx: 0, dy: 3),
                                  .move(x: 1, y: 1), .open("Notes"), .window(.full), .pressElement(1), .focusElement(1)] {
      expect(!AgentRules.refusedUnderHeldInput(command), "allowed under a held keyboard: " + command.verb)
    }
    secureInputHolderRound4(background)
    let held = "{\"id\":5,\"op\":\"act\",\"outcome\":\"refused\",\"reason\":\"secure_input_held\",\"holder\":\"Persi\",\"t\":2}"
    let other = "{\"id\":5,\"op\":\"act\",\"outcome\":\"done\",\"holder\":\"Persi\",\"t\":2}"
    expect(object(held).map(AgentMessages.reply) == true, "the held refusal names its app")
    expect(object(other).map(AgentMessages.reply) == false, "a holder only on that refusal")
  }

  /// Review gemini-4-neon-43: H2, H3, H4 and the medium secure-input findings.
  static func secureInputHolderRound4(_ background: SecureInputHold) {
    // H2: an element of the background holder is refused before any Accessibility read, and a
    // point is checked against the window server before any hit test there.
    expect(AgentRules.elementHoldRefusal(background, pid: 20) == AgentRules.heldInput, "the holder's element is refused")
    expect(AgentRules.elementHoldRefusal(background, pid: 10) == nil, "the front app's element is fine")
    expect(AgentRules.elementHoldRefusal(.blocking, pid: 10) == "secure_input", "blocking refuses every element")
    expect(AgentRules.elementHoldRefusal(.off, pid: 20) == nil, "off refuses nothing")
    var asked: [pid_t] = []
    expect(AgentRules.pointHoldRefusal(background) { asked.append($0); return true } == AgentRules.heldInput
      && asked == [20], "a point over the holder's window is refused, asked of the holder")
    expect(AgentRules.pointHoldRefusal(background) { _ in false } == nil, "a point over the front app is fine")
    asked = []
    expect(AgentRules.pointHoldRefusal(.off) { asked.append($0); return true } == nil && asked.isEmpty,
           "off reads no window list")
    expect(AgentRules.pointHoldRefusal(.blocking) { _ in false } == "secure_input", "blocking refuses every point")

    // H3: the focus is secure by role as well as subrole, and an unreadable step counts as secure.
    expect(SecureInputHold.secureStep(role: .value("AXSecureTextField"), subrole: .absent),
           "a secure role without a subrole is secure")
    expect(SecureInputHold.secureStep(role: .value("AXTextField"), subrole: .value(kAXSecureTextFieldSubrole)),
           "the secure subrole is secure")
    expect(!SecureInputHold.secureStep(role: .value("AXTextField"), subrole: .absent), "a plain field is not")
    expect(SecureInputHold.secureStep(role: .failed, subrole: .absent)
      && SecureInputHold.secureStep(role: .absent, subrole: .absent)
      && SecureInputHold.secureStep(role: .value("AXTextField"), subrole: .failed), "an unreadable step is secure")
    for (role, subrole) in [("AXSecureTextField", nil), ("AXTextField", "AXSecureTextField"), ("AXTextField", nil),
                            ("AXGroup", "AXSecureSomething"), ("AXWindow", "AXStandardWindow")] as [(String, String?)] {
      expect(SecureInputHold.secureFacts(role: role, subrole: subrole) == LiveElements.isSecure(role: role, subrole: subrole),
             "focus agrees with LiveElements.isSecure: \(role)")
    }

    // H4: a wheel step carries the point it is meant for, not the cursor's old location.
    let target = CGPoint(x: 1234, y: 567)
    expect(LiveInput.wheel(at: target, dx: 0, dy: 40, source: nil)?.location == target, "a wheel step is at its point")

    // The ledger's comparison: any change of the holder, the switch or the front app refuses.
    let before = SecureInputHold.Holding(enabled: true, holder: 20, front: 10)
    expect(SecureInputHold.pointerCheckStands(before: before, now: before), "nothing changed")
    for now in [SecureInputHold.Holding(enabled: true, holder: 21, front: 10),
                SecureInputHold.Holding(enabled: true, holder: 20, front: 20),
                SecureInputHold.Holding(enabled: false, holder: nil, front: nil),
                SecureInputHold.Holding(enabled: true, holder: nil, front: 10)] {
      expect(!SecureInputHold.pointerCheckStands(before: before, now: now), "a changed holding refuses")
    }

    // M: a fully transparent layer 0 window does not hide the holder below it.
    func row(_ pid: pid_t, alpha: Double) -> [String: Any] {
      [kCGWindowOwnerPID as String: NSNumber(value: pid), kCGWindowLayer as String: NSNumber(value: 0),
       kCGWindowAlpha as String: NSNumber(value: alpha),
       kCGWindowBounds as String: CGRect(x: 0, y: 0, width: 100, height: 100).dictionaryRepresentation as NSDictionary]
    }
    let at = CGPoint(x: 50, y: 50)
    expect(SecureInputHold.holderAt([row(10, alpha: 0), row(20, alpha: 1)], point: at, holder: 20, helper: 99),
           "an invisible window above the holder is looked through")
    expect(!SecureInputHold.holderAt([row(10, alpha: 0.5), row(20, alpha: 1)], point: at, holder: 20, helper: 99),
           "a visible window above the holder still hides it")

    // M: the holder's app, both ways and in any case.
    let holderPaths = ["/Applications/Holder.app", "/Applications/Holder.app/Contents/MacOS/Holder"]
    expect(SecureInputHold.partOfFront(holderBundleID: "com.Example.Holder", holderPaths: holderPaths,
                                       frontBundleID: "com.example.holder", frontPaths: ["/Other.app", nil]),
           "the same bundle id in another case")
    expect(SecureInputHold.partOfFront(holderBundleID: "com.example.holder", holderPaths: holderPaths,
                                       frontBundleID: "com.example.sub",
                                       frontPaths: ["/Applications/Holder.app/Contents/Library/Sub.app", nil]),
           "a front app inside the holder's bundle")
    expect(SecureInputHold.partOfFront(holderBundleID: "com.example.a", holderPaths: [
      "/Applications/Suite.app/Contents/Helpers/A.app", nil,
    ], frontBundleID: "com.example.b", frontPaths: ["/Applications/Suite.app/Contents/Helpers/B.app", nil]),
           "two apps inside one outer app")
    expect(SecureInputHold.partOfFront(holderBundleID: "com.example.helper",
                                       holderPaths: ["/applications/holder.app/Contents/Helper.app", nil],
                                       frontBundleID: "com.example.holder", frontPaths: holderPaths),
           "paths compared in any case")
    expect(!SecureInputHold.partOfFront(holderBundleID: "com.example.holder", holderPaths: holderPaths,
                                        frontBundleID: "com.example.other",
                                        frontPaths: ["/Applications/Other.app", "/Applications/Other.app/Contents/MacOS/Other"]),
           "another app is not part of the front")

    // M: capture excludes every process of the holder's app, and later ones by its bundle.
    let apps: [(pid: pid_t, bundle: String, path: String?)] = [
      (30, "com.example.holder", "/Applications/Holder.app"),
      (31, "com.example.holder.helper", "/Applications/Holder.app/Contents/Frameworks/Helper.app"),
      (32, "COM.EXAMPLE.HOLDER", "/opt/holder/agent"),
      (40, "com.example.other", "/Applications/Other.app"),
    ]
    let base = AgentExclusions(pids: [1], hostRoot: nil)
    let held = base.holding(30, bundle: "com.example.holder", path: "/Applications/Holder.app", apps: apps)
    expect(held.pids == [1, 30, 31, 32] && held.heldPids == [30, 31, 32], "the holder's helpers are excluded with it")
    expect(!LiveCapture.stillValid(included: [10, 31], under: held), "a filter with a holder helper ends")
    expect(held.excludes(pid: 77, bundle: "com.example.xpc",
                         url: URL(fileURLWithPath: "/Applications/Holder.app/Contents/XPCServices/X.xpc")),
           "a holder process that starts later is excluded")
    expect(!held.excludes(pid: 40, bundle: "com.example.other", url: URL(fileURLWithPath: "/Applications/Other.app")),
           "another app stays in")

    // M: a former holder now in front is rebuilt, not called a protected app; a protected app still is.
    expect(LiveCapture.frontWithheld(pid: 30, bundle: "com.example.holder",
                                     url: URL(fileURLWithPath: "/Applications/Holder.app"), wanted: held) == nil,
           "a stale holder exclusion is not a permanent reason")
    let denied = AgentExclusions.make(apps: [(50, "com.1password.1password", "/Applications/1Password.app")],
                                      own: [], root: nil, bundleID: { _ in nil })
      .holding(30, bundle: "com.example.holder", path: "/Applications/Holder.app", apps: apps)
    expect(LiveCapture.frontWithheld(pid: 50, bundle: "com.1password.1password",
                                     url: URL(fileURLWithPath: "/Applications/1Password.app"), wanted: denied)
      == "denied_app", "a protected app stays withheld")
    expect(LiveCapture.frontWithheld(pid: 51, bundle: "com.example.login",
                                     url: URL(fileURLWithPath: "/Applications/1Password.app/Contents/Library/L.app"),
                                     wanted: denied) == "denied_app", "a protected app's helper stays withheld")

    // M: the holder's name passes the wire's label(x, 100) rule.
    for raw in ["Pass\u{2028}word\u{2029}", String(repeating: "\u{1F600}", count: 60), "A\u{200B}B", "\u{1}x\u{85}y"] {
      let name = SecureInputHold.cleanName(raw)
      expect(!name.isEmpty && AgentJSON.label(name, 100) != nil && name.utf16.count <= 60,
             "a holder name the wire accepts: \(name.unicodeScalars.map { String($0.value, radix: 16) })")
    }
    expect(SecureInputHold.cleanName("Pass\u{2028}word") == "Pass word", "a line separator becomes a space")
  }

  // MARK: Rules

  // A modal button whose visible caption sits under six non-interactive wrappers.
  static func nestedClick() {
    let plain = AgentHitFacts(roleControl: false, pressable: false, secure: false, isTarget: false)
    let button = AgentHitFacts(roleControl: true, pressable: true, secure: false, isTarget: true, name: "Continue")
    let path = Array(repeating: plain, count: 7) + [button, plain]
    func reaches(_ click: Bool, _ target: Int, end: Int = 8) -> Bool {
      LiveElements.reachesTarget(0, click: click, matches: { $0 == target }, parent: { $0 < end ? $0 + 1 : nil })
    }
    expect(reaches(true, 7) && !reaches(false, 7), "only click coverage follows the full hit path")
    expect(reaches(true, 6) && reaches(true, 62, end: 63), "first deep hit and last hit with room for a window")
    expect(!reaches(true, 7, end: 5) && !reaches(true, 64, end: 70), "missing and overlong paths fail closed")
    func pixel(_ chain: [AgentHitFacts]) -> String? {
      AgentRules.pointerHit(chain, click: true, scroll: false, listed: true, targetName: "Continue")
    }
    func press(_ chain: [AgentHitFacts]) -> String? {
      AgentRules.elementClickPath(chain, targetName: "Continue", directPress: true)
    }
    expect(pixel(path) == nil && press(path) == nil, "the observed control accepts either click route")
    let frame = CGRect(x: 90, y: 80, width: 110, height: 30)
    let current = LiveElements.Reading(role: "AXButton", name: "Continue", frame: frame, pid: 123, secure: false)
    expect(!LiveElements.matches(current, role: "AXButton", name: "Continue",
                                 frame: frame.offsetBy(dx: 3, dy: 0), pid: 123),
           "even an exact nested hit cannot authorize a moved button")
    var changed = path
    changed[7].name = "Delete"
    expect(pixel(changed) == "stale_target" && press(changed) == "stale_target", "hover changed the control")
    let nested = AgentHitFacts(roleControl: true, pressable: true, secure: false, isTarget: false, name: "Other")
    let hidden = AgentHitFacts(roleControl: false, pressable: false, secure: true, isTarget: false)
    for (node, reason) in [(nested, "unjudged_control"), (hidden, "secure_field")] {
      var blocked = path
      blocked[6] = node
      expect(pixel(blocked) == reason && press(blocked) == reason, "deep path blocked: \(reason)")
    }
  }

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
    expect(AgentRules.withheld(stopped: false, screen: true, secureInput: false, unlocked: true, hostFront: false,
                               deniedFront: true, otherApp: true) == "other_app",
           "with one app shared, a protected app in front is any other app")
    expect(AgentRules.withheld(stopped: false, screen: true, secureInput: false, unlocked: true, hostFront: true,
                               deniedFront: false, otherApp: true) == "persi_front",
           "Persi in front is still Persi with one app shared")
    expect(AgentRules.withheld(stopped: true, screen: false, secureInput: true, unlocked: false, hostFront: true,
                               deniedFront: true) == "stopped", "a stopped session sends nothing")
    secureInputHolder()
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
    // t93: TextEdit's text area answers AXDescription with kAXErrorFailure. The field is still
    // the focus, bound by its AX element; an unknown name only tightens the rules.
    let note = AgentFocusFacts(pid: 7, role: "AXTextArea", name: "", secure: false, editable: true, nameKnown: false)
    let unnamedLine = AgentFocusFacts(pid: 7, role: "AXTextField", name: "", secure: false, editable: true,
                                      nameKnown: false)
    expect(key(["cmd", "f"], note, false, .bound(matches: true)) == nil && text(note, .bound(matches: true)) == nil,
           "a judged text area with an unreadable name takes keys and text")
    expect(key(["return"], note, true, .bound(matches: true)) == "terminal",
           "in an editor host an unreadable name may be a terminal")
    expect(key(["cmd", "f"], note, false, .unknown) == "stale", "still bound only to the judged focus")
    expect(!note.unknownSingleLine && unnamedLine.unknownSingleLine, "only a one-line field may hide a code")
    let gate = { (typing: Bool, keys: [String], approved: Bool, unknown: Bool) in
      AgentRules.credentialGate(typing: typing, keys: keys, names: [""], approved: approved, unknownField: unknown)
    }
    expect(gate(true, [], false, true) == "credential_field" && gate(true, [], true, true) == nil,
           "text into an unnamed one-line field needs approval")
    expect(gate(false, ["cmd", "v"], true, true) == "credential_paste", "and never a paste")
    expect(gate(true, [], false, false) == nil && gate(false, ["cmd", "v"], false, false) == nil,
           "an unnamed text area is a document")
    expect(LiveElements.toleratesUnknownName(role: "AXTextArea", subrole: nil)
           && LiveElements.toleratesUnknownName(role: "AXGroup", subrole: "AXSearchField")
           && !LiveElements.toleratesUnknownName(role: "AXButton", subrole: nil)
           && !LiveElements.toleratesUnknownName(role: "AXTextField", subrole: "AXSecureTextField"),
           "only a field that is not secure may have an unknown name; a control never")
    // t98: a window in full screen whose AX frame leaves out the toolbar strip still has its window id.
    let chromeRow = AgentWindowRow(id: 41, pid: 7, layer: 0, bounds: CGRect(x: 0, y: 45, width: 1512, height: 948))
    let chromeAX = CGRect(x: 0, y: 133, width: 1512, height: 860)
    expect(LiveElements.pickWindow([chromeRow], pid: 7, frame: chromeAX, fullScreen: true) == 41,
           "Chrome in full screen is found by its window that holds the AX frame")
    expect(LiveElements.pickWindow([chromeRow], pid: 7, frame: chromeAX, fullScreen: false) == nil,
           "outside full screen only an equal frame counts")
    expect(LiveElements.pickWindow([chromeRow, AgentWindowRow(id: 42, pid: 7, layer: 0, bounds: chromeRow.bounds)],
                                   pid: 7, frame: chromeAX, fullScreen: true) == nil,
           "two windows that could hold it give no id")
    expect(LiveElements.pickWindow([AgentWindowRow(id: 43, pid: 7, layer: 0, bounds: CGRect(x: 0, y: 0, width: 1512, height: 982))],
                                   pid: 7, frame: CGRect(x: 0, y: 100, width: 1512, height: 400), fullScreen: true) == nil,
           "a frame that stops short of the window's bottom is another element")
    expect(LiveElements.pickWindow([AgentWindowRow(id: 44, pid: 8, layer: 0, bounds: chromeRow.bounds),
                                    AgentWindowRow(id: 45, pid: 7, layer: 3, bounds: chromeRow.bounds)],
                                   pid: 7, frame: chromeAX, fullScreen: true) == nil,
           "another app's window or a panel layer never counts")
    expect(LiveElements.pickWindow([AgentWindowRow(id: 46, pid: 7, layer: 0, bounds: chromeAX)], pid: 7, frame: chromeAX,
                                   fullScreen: false) == 46, "an equal frame matches as before")
    // t93: Chromium browsers need AXEnhancedUserInterface to publish the page; Electron is left alone.
    expect(AgentWebAccess.chromium(executable: "Google Chrome", frameworks: ["Google Chrome Framework.framework"])
           && AgentWebAccess.chromium(executable: "Microsoft Edge", frameworks: ["Microsoft Edge Framework.framework"]),
           "a Chromium browser ships its own framework")
    expect(!AgentWebAccess.chromium(executable: "Code", frameworks: ["Electron Framework.framework", "Code Helper.app"])
           && !AgentWebAccess.chromium(executable: "Electron", frameworks: ["Electron Framework.framework"])
           && !AgentWebAccess.chromium(executable: "TextEdit", frameworks: []),
           "an Electron app or a plain app is not")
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
    expect(AgentRules.renewFocus(elements: .controls, observedActs: 1, posted: 1)
           && AgentRules.renewFocus(elements: .focus, observedActs: 1, posted: 1),
           "an initial observation pins the editor even without a control walk")
    expect(!AgentRules.renewFocus(elements: .recheck, observedActs: 1, posted: 1)
           && !AgentRules.renewFocus(elements: .controls, observedActs: -1, posted: 1)
           && !AgentRules.renewFocus(elements: .focus, observedActs: 1, posted: 2),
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
    expect(!AgentRules.observeEndsApproval(elements: .recheck), "a recheck before input keeps the approval")
    expect(AgentRules.observeEndsApproval(elements: .controls) && AgentRules.observeEndsApproval(elements: .focus),
           "a new look ends the approval")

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

    // t102: a start whose capture ended because the helper is stopping is never a permission
    // refusal and never retried; an ordinary failure retries once, then refuses.
    expect(AgentRules.startStep(ok: false, retries: 1, stopping: true) == .refuse("stopped")
           && AgentRules.startStep(ok: true, retries: 1, stopping: true) == .refuse("stopped"),
           "a start during an exit is answered stopped")
    expect(AgentRules.startStep(ok: false, retries: 1, stopping: false) == .retry
           && AgentRules.startStep(ok: false, retries: 0, stopping: false) == .refuse("no_permission")
           && AgentRules.startStep(ok: true, retries: 0, stopping: false) == .run, "an ordinary start")
    expect(AgentWire.helperErrors.contains("cancelled"), "a cancelled start has its own error")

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
    // A missed sequence cannot be confirmed by changing focus or an unrelated edit.
    do {
      expect(LiveInput.keyTapDeaf(since: 4, keysNow: 4) && !LiveInput.keyTapDeaf(since: 4, keysNow: 5)
        && !LiveInput.keyTapDeaf(since: nil, keysNow: 0),
             "after a key the tap never heard, keys, text and gestures wait until it hears one")
      // The tap counts keyboard events by tag: the helper's stamps, its bare tag, and the person's.
      var keys = AgentTapKeys()
      keys.count(tag: LiveInput.tag(4), type: .keyDown)
      keys.count(tag: LiveInput.tag(0), type: .keyUp)
      keys.count(tag: LiveInput.tag(0), type: .flagsChanged)
      keys.count(tag: 0, type: .keyDown)
      expect(keys.all == 4 && keys.helper == 3
        && keys.log == "keys=4 own=1 unstamped=2 person=1 unstamped_types=keyDown:0,keyUp:1,flagsChanged:1",
             "tap key counts by tag, unstamped ones by type; the person's key never stands in for the helper's")
      let line = AgentTapReport.start(mask: LiveTakeover.mask, accessibility: true, listen: false, secureInput: true,
                                      hold: "blocking")
      expect(line.contains("keyDown=1 keyUp=1 flags=1 scroll=1") && line.contains("ax=1 listen=0 secure=1 hold=blocking"),
             "the tap's start line says what it listens for and what can hide keys")
    }
    expect(!AgentRules.mayContinueTyping(acked: false, sameFocus: true, before: 0, now: 16, typed: 16),
           "events the tap never saw")
    expect(AgentRules.typingStop(ackMissed: true) == "ack_timeout"
      && AgentRules.typingStop(ackMissed: false) == "focus_changed",
           "typing that stops on a missing ack says so, not that focus moved (1884 review)")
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

  /// A node of a fake front window for the labels walk, shaped after VS Code's tree.
  final class LabelNode {
    let role: String
    let id: String?
    let classes: [String]
    let texts: [String: String]
    let frame: CGRect
    let state: String
    let children: [LabelNode]?

    init(_ role: String, id: String? = nil, classes: [String] = [], title: String? = nil, desc: String? = nil,
         value: String? = nil, size: CGFloat = 10, state: String = "open", _ children: [LabelNode]? = []) {
      self.role = role
      self.id = id
      self.classes = classes
      var texts: [String: String] = [:]
      texts[kAXTitleAttribute as String] = title
      texts[kAXDescriptionAttribute as String] = desc
      texts[kAXValueAttribute as String] = value
      self.texts = texts
      frame = CGRect(x: 0, y: 0, width: size, height: size)
      self.state = state
      self.children = children
    }
  }

  static func labelWalk(_ root: LabelNode, skips: [String] = [], maxNodes: Int = AgentLabels.maxNodes,
                        maxItems: Int = AgentWire.maxLabelItems, asked: ((String, String) -> Void)? = nil,
                        opened: ((LabelNode) -> Void)? = nil)
    -> (items: [AgentLabelItem], complete: Bool) {
    AgentLabels.walk(root, marks: testMarks, flags: testFlags, skips: skips, node: { node in
      switch node.state {
      case "secure": return .secure
      case "unreadable": return .unreadable
      default: return .open(role: node.role, id: node.id, classes: node.classes)
      }
    }, text: { node, key in
      asked?(node.role, key)
      return node.texts[key]
    }, frame: { $0.frame }, children: { node in
      opened?(node)
      return node.children
    }, expired: { false }, maxNodes: maxNodes, maxItems: maxItems)
  }

  /// TEST_LABEL_MARKS and TEST_LABEL_FLAGS of testRuns.ts.
  static let testMarks = ["workbench.parts.editor", "tabs-container", "monaco-breadcrumbs", "workbench.panel.testResults",
                          "codicon-test-view-icon", "workbench.view.extension.test", "notifications-toasts"]
  static let testFlags = ["active", "dirty", "monaco-list-row", "codicon-testing-passed-icon",
                          "codicon-testing-failed-icon", "codicon-testing-error-icon", "codicon-testing-skipped-icon",
                          "codicon-testing-queued-icon", "codicon-testing-unset-icon", "codicon-loading"]
  /// TEST_LABEL_SKIPS of testRuns.ts.
  static let testSkips = ["test-explorer-tree", "xterm"]

  /// Capabilities `labels` and `chords`: the wire mirrors, the walk over a window shaped after VS
  /// Code's (a failing test run), and when the second stroke of a chord may post.
  @MainActor static func labelsAndChords(_ folder: String) {
    let protocolText = source(folder, "protocol.ts")
    let numbers: [(String, Int)] = [
      ("LIVE_AGENT_MAX_LABEL_MARKS", AgentWire.maxLabelMarks), ("LIVE_AGENT_MAX_LABEL_FLAGS", AgentWire.maxLabelFlags),
      ("LIVE_AGENT_MAX_LABEL_TOKEN", AgentWire.maxLabelToken), ("LIVE_AGENT_MAX_LABEL_ITEMS", AgentWire.maxLabelItems),
      ("LIVE_AGENT_MAX_LABEL_SKIPS", AgentWire.maxLabelSkips),
      ("LIVE_AGENT_MAX_LABEL_NAME", AgentWire.maxLabelName),
      ("LIVE_AGENT_MAX_LABEL_DOCUMENT", AgentWire.maxLabelDocument),
      ("LIVE_AGENT_MAX_CHORD_PENDING", AgentWire.maxChordPending),
    ]
    for (name, mirror) in numbers { expect(tsNumber(protocolText, name) == mirror, "\(name) mirror") }
    let hosts = (fixtureDenylist(folder)["testHostBundleIds"] as? [String] ?? []).map { $0.lowercased() }
    expect(!hosts.isEmpty && Set(hosts) == AgentPolicy.testHosts, "test host mirror")
    expect(AgentPolicy.testHosts.isSubset(of: AgentPolicy.terminalHosts), "every test host keeps the terminal key rule")
    for speech in [false, true] {
      let offered = AgentController.helloCapabilities(speech: speech)
      expect(offered.contains("labels") && offered.contains("chords"), "hello offers labels and chords")
    }

    // Only VS Code and its builds, never Persi or a protected app, whatever the case of the id.
    for (bundle, host, protected, admitted) in [
      ("com.microsoft.VSCode", false, false, true), ("com.vscodium", false, false, true),
      ("com.todesktop.230313mzl4w4u92", false, false, false), ("com.apple.Safari", false, false, false),
      ("com.microsoft.VSCode", true, false, false), ("com.microsoft.VSCode", false, true, false),
    ] {
      expect(AgentLabels.admitsApp(bundle: bundle, host: host, protected: protected) == admitted,
             "labels admits \(bundle) host \(host) protected \(protected)")
    }
    expect(AgentWire.parseRequest("{\"id\":1,\"op\":\"labels\",\"marks\":[\"tabs-container\\n\"],\"flags\":[]}") == nil,
           "a token with a trailing newline is refused")
    let chord = AgentChord(keys: ["c"], pending: "Waiting for second key of chord")
    if case .act(_, let command, _, _, _)? = AgentWire.parseRequest(
      "{\"id\":1,\"op\":\"act\",\"obs\":\"a\",\"dryRun\":false,\"command\":{\"verb\":\"press\",\"keys\":[\"cmd\",\";\"],"
        + "\"then\":{\"keys\":[\"c\"],\"pending\":\"Waiting for second key of chord\"}}}")?.body {
      expect(command == .press(["cmd", ";"], then: chord), "the second stroke is read")
    } else {
      expect(false, "a press with a second stroke parses")
    }
    expect(AgentRules.nextFocus(.press(["cmd", ";"], then: chord), outcome: "done") == .unknown,
           "a chord runs a command that may move focus")
    expect(AgentRules.preview(.press(["cmd", ";"], then: chord), target: nil, app: "Code") == "Press cmd+; then c in Code",
           "a confirmation names both strokes")

    // Marks and flags match whole class names, not parts of them.
    expect(AgentLabels.mark(id: nil, classes: ["monaco-list-rows"], marks: ["monaco-list-row"]) == nil
      && AgentLabels.flags(classes: ["active-item-indicator", "inactive"], flags: ["active"]).isEmpty,
           "a class that only contains a token is not that token")
    expect(AgentLabels.mark(id: "workbench.panel.testResults", classes: ["tabs-container"], marks: testMarks) == 1,
           "a node that matches two marks takes the first requested")
    expect(AgentLabels.flags(classes: ["tab", "active", "dirty"], flags: ["dirty", "active", "dirty"]) == [0, 1, 2],
           "flag indexes follow the request, repeats included")

    // Names: title, else description, else the value of static text only; one line, clipped.
    let fields: [String: String] = [kAXTitleAttribute as String: "  ", kAXDescriptionAttribute as String: "",
                                     kAXValueAttribute as String: "line one\nline two"]
    expect(AgentLabels.name(role: "AXStaticText", read: { fields[$0] }) == "line one line two",
           "a blank title falls back, and a multi-line value folds into one line")
    expect(AgentLabels.name(role: "AXTextArea", read: { fields[$0] }) == "", "a field's value is never a name")
    let long = String(repeating: "x", count: 400)
    expect(AgentLabels.name(role: "AXGroup", read: { $0 == kAXTitleAttribute as String ? long : nil }).utf16.count
      == AgentWire.maxLabelName, "a long name is clipped to the wire limit")
    expect(AgentLabels.admits(name: "", flags: [3], frame: { CGRect(x: 0, y: 0, width: 16, height: 16) }),
           "an icon with a flag and no name is listed")
    expect(!AgentLabels.admits(name: "No tests found here", flags: [], frame: { CGRect(x: 4, y: 4, width: 0, height: 0) })
      && !AgentLabels.admits(name: "x", flags: [], frame: { nil }), "a node with no size, or no frame, is not")

    // The window after a failing run, as VS Code exposes it: editor tabs and breadcrumbs inside the
    // editor part, the Test Results panel with its terminal, and the hidden live region.
    let failed = "test_calc.TestAdd.test_adds_two_numbers failed: <class 'AssertionError'> 5 != 6 "
    let editor = LabelNode("AXGroup", id: "workbench.parts.editor", classes: ["part", "editor"], [
      LabelNode("AXTabGroup", classes: ["tabs-container", "has-add-tab"], [
        LabelNode("AXRadioButton", classes: ["tab", "active", "selected"], desc: "test_calc.py", [
          LabelNode("AXStaticText", value: "test_calc.py"),
        ]),
        LabelNode("AXGroup", classes: ["active-item-indicator"]),
      ]),
      LabelNode("AXList", classes: ["monaco-breadcrumbs"], [
        LabelNode("AXGroup", classes: ["monaco-icon-label", "nowrap"], desc: "TestAdd (class)"),
      ]),
      LabelNode("AXTextArea", classes: ["native-edit-context"], desc: "The editor is not accessible at this time.",
                value: "def test_adds_two_numbers(self):"),
      LabelNode("AXGroup", desc: "No tests found here", size: 0),
    ])
    let results = LabelNode("AXGroup", id: "workbench.panel.testResults", classes: ["composite", "panel"], [
      LabelNode("AXGroup", id: "list_id_9_0", classes: ["monaco-list-row", "multiCallStackFrameContainer"],
                desc: "Test run at 12/18/2026, 1:39:32 AM", [
        // The terminal output of the run, inside its row as VS Code exposes it.
        LabelNode("AXGroup", classes: ["test-output-peek-message-container"], [
          LabelNode("AXGroup", classes: ["terminal", "xterm", "xterm-dom-renderer-owner-1"], [
            LabelNode("AXGroup", classes: ["xterm-screen"], [LabelNode("AXGroup", classes: ["xterm-helpers"], [
              LabelNode("AXTextField", classes: ["xterm-helper-textarea"], desc: "Terminal input", value: "ls"),
            ])]),
          ]),
        ]),
        LabelNode("AXTextField", title: "Password", state: "secure", [LabelNode("AXStaticText", value: "hunter2")]),
      ]),
      LabelNode("AXGroup", classes: ["monaco-list-rows"]),
      LabelNode("AXRow", classes: ["monaco-list-row"], desc: failed, [
        LabelNode("AXGroup", classes: ["computed-state", "codicon", "codicon-testing-failed-icon"]),
        LabelNode("AXStaticText", value: "test_adds_two_numbers"),
      ]),
    ])
    let window = LabelNode("AXWindow", [LabelNode("AXWebArea", [
      LabelNode("AXGroup", classes: ["activitybar"], desc: "Testing", [
        LabelNode("AXGroup", classes: ["codicon", "codicon-test-view-icon"], desc: "Testing - 1 failed tests"),
      ]),
      editor, results,
      // The Testing view: its summary, then the tree of every test.
      LabelNode("AXGroup", id: "workbench.view.extension.test", [
        LabelNode("AXStaticText", value: "0/1"),
        LabelNode("AXGroup", classes: ["test-explorer-tree"], [
          LabelNode("AXRow", classes: ["monaco-list-row"], desc: "scratch-tests (Failed)"),
        ]),
      ]),
      LabelNode("AXGroup", desc: "Explorer"),
    ])])
    var askedFieldValue = false
    let read = labelWalk(window, asked: { role, key in
      if role != "AXStaticText" && key == kAXValueAttribute as String { askedFieldValue = true }
    })
    let expected = [
      AgentLabelItem(mark: 4, role: "AXGroup", name: "Testing - 1 failed tests", flags: []),
      AgentLabelItem(mark: 1, role: "AXRadioButton", name: "test_calc.py", flags: [0]),
      AgentLabelItem(mark: 1, role: "AXStaticText", name: "test_calc.py", flags: []),
      AgentLabelItem(mark: 2, role: "AXGroup", name: "TestAdd (class)", flags: []),
      AgentLabelItem(mark: 0, role: "AXTextArea", name: "The editor is not accessible at this time.", flags: []),
      AgentLabelItem(mark: 3, role: "AXGroup", name: "Test run at 12/18/2026, 1:39:32 AM", flags: [2]),
      AgentLabelItem(mark: 3, role: "AXTextField", name: "Terminal input", flags: []),
      AgentLabelItem(mark: 3, role: "AXRow", name: AgentText.line(failed, max: 300), flags: [2]),
      AgentLabelItem(mark: 3, role: "AXGroup", name: "", flags: [4]),
      AgentLabelItem(mark: 3, role: "AXStaticText", name: "test_adds_two_numbers", flags: []),
      AgentLabelItem(mark: 5, role: "AXStaticText", name: "0/1", flags: []),
      AgentLabelItem(mark: 5, role: "AXRow", name: "scratch-tests (Failed)", flags: [2]),
    ]
    expect(read.complete && read.items == expected, "labels walk: \(read.items.map { "\($0.mark) \($0.name)" })")
    expect(!askedFieldValue, "a text field's or text area's value is never read")

    // Skips: the test tree and the terminal are left out with all they hold, and never opened.
    var openedRoles: [String] = []
    var openedClasses: [[String]] = []
    let skippedRead = labelWalk(window, skips: testSkips, opened: { node in
      openedRoles.append(node.role)
      openedClasses.append(node.classes)
    })
    expect(skippedRead.complete && skippedRead.items == expected.filter {
      $0.name != "Terminal input" && $0.name != "scratch-tests (Failed)"
    }, "skipped walk: \(skippedRead.items.map { "\($0.mark) \($0.name)" })")
    expect(!openedClasses.contains { $0.contains("xterm") || $0.contains("test-explorer-tree")
      || $0.contains("xterm-screen") || $0.contains("xterm-helpers") }, "a skipped node's subtree is never asked for")
    let skipFirst = LabelNode("AXWindow", [
      LabelNode("AXGroup", id: "workbench.panel.testResults", classes: ["xterm"], desc: "Both", [
        LabelNode("AXStaticText", value: "inside"),
      ]),
      LabelNode("AXGroup", id: "xterm", desc: "By id", [LabelNode("AXStaticText", value: "inside too")]),
      LabelNode("AXGroup", id: "workbench.panel.testResults", desc: "Kept"),
    ])
    expect(labelWalk(skipFirst, skips: ["xterm"]).items == [AgentLabelItem(mark: 3, role: "AXGroup", name: "Kept", flags: [])],
           "a skip beats a mark, by class and by id")
    expect(labelWalk(skipFirst, skips: ["xter"]).items.count == 3, "a skip matches whole names only")
    expect(AgentLabels.skipped(id: nil, classes: ["xterm-helper-textarea"], skips: testSkips) == false
      && AgentLabels.skipped(id: nil, classes: ["terminal", "xterm"], skips: testSkips)
      && AgentLabels.skipped(id: "test-explorer-tree", classes: [], skips: testSkips)
      && !AgentLabels.skipped(id: "xterm", classes: ["xterm"], skips: []), "skip matches whole ids and class names")
    // Text typed into an editable area shows as static text below it: never walked, never read.
    var typedAsked = false
    let editable = LabelNode("AXWindow", [LabelNode("AXGroup", id: "workbench.panel.testResults", [
      LabelNode("AXTextArea", desc: "Filter", [LabelNode("AXStaticText", value: "typed secret")]),
      LabelNode("AXTextField", desc: "Search", [LabelNode("AXStaticText", value: "typed query")]),
    ])])
    openedRoles = []
    let editableRead = labelWalk(editable, asked: { _, key in
      if key == kAXValueAttribute as String { typedAsked = true }
    }, opened: { openedRoles.append($0.role) })
    expect(editableRead.items.map(\.name) == ["Filter", "Search"] && !typedAsked
      && !openedRoles.contains("AXTextArea") && !openedRoles.contains("AXTextField"),
           "a field is listed by its description and nothing inside it is walked")
    let capped = labelWalk(window, maxItems: 3)
    expect(!capped.complete && capped.items == Array(expected.prefix(3)), "the item cap cuts the walk")
    expect(!labelWalk(window, maxNodes: 5).complete, "the node cap cuts the walk")
    let unknown = LabelNode("AXWindow", [LabelNode("AXGroup", id: "workbench.parts.editor", state: "unreadable")])
    expect(!labelWalk(unknown).complete, "a node that cannot be read leaves the walk incomplete")

    // The answer the helper builds passes its own reader, ready or not.
    var answer = AgentLabelRead()
    answer.ready = true
    answer.items = expected
    answer.focusMark = AgentLabels.focusMark(path: [(nil, ["native-edit-context"]), (nil, ["tabs-container"]),
                                                    ("workbench.parts.editor", ["part"])], marks: testMarks)
    expect(answer.focusMark == 1, "the innermost mark around the focus")
    expect(AgentLabels.focusMark(path: [(nil, ["xterm-helper-textarea"])], marks: testMarks) == -1, "no mark around it")
    var body = answer.json
    body.merge(["id": 1, "op": "labels", "t": 5, "app": ["name": "Code", "bundleId": "com.microsoft.VSCode", "pid": 7]]) { $1 }
    expect(AgentWire.encode(body) != nil, "a ready labels answer is valid")
    answer.ready = false
    answer.complete = false
    body.merge(answer.json) { $1 }
    expect(AgentWire.encode(body) != nil && (body["items"] as? [Any])?.isEmpty == true && body["edited"] is NSNull,
           "an answer that is not ready carries no items")

    // The pending label as VS Code shows it: on screen, with its case. VS Code keeps zero-size
    // copies of what it announced; those never count, and a frame that cannot be read is unknown.
    let shown = "(\u{2318};) was pressed. Waiting for second key of chord..."
    let bar = CGRect(x: 0, y: 880, width: 220, height: 22)
    for (title, desc, frame, expected, why) in [
      (String?.none, String?.some(shown), CGRect?.some(bar), AgentFound.found, "a shown label in the description"),
      (shown, nil, bar, .found, "a shown label in the title"),
      (shown.lowercased(), nil, bar, .none, "another case"),
      (nil, "Waiting for second key", bar, .none, "part of the label"),
      (nil, shown, CGRect(x: 0, y: 0, width: 0, height: 0), .none, "a zero-size copy"),
      (nil, shown, CGRect(x: 0, y: 0, width: 220, height: 0), .none, "a copy with no height"),
      (nil, shown, CGRect(x: 0, y: 0, width: 0, height: 22), .none, "a copy with no width"),
      (nil, shown, nil, .unknown, "a frame that cannot be read"),
      (nil, nil, nil, .none, "no text"),
    ] {
      var askedFrame = false
      let found = AgentLabels.showsPending(title: title, description: desc, frame: {
        askedFrame = true
        return frame
      }, pending: chord.pending)
      expect(found == expected, "pending label: \(why): \(found)")
      if expected == .none && frame == bar { expect(!askedFrame, "pending label: \(why): no frame read without the text") }
    }
    // A full search proves no chord waits only when every read answered and the window held
    // published web content; with the switch off VS Code shows a few native nodes and no label.
    for (unsure, content, expected) in [(false, true, AgentFound.none), (true, true, .unknown),
                                        (false, false, .unknown), (true, false, .unknown)] {
      expect(AgentLabels.pendingSearched(unsure: unsure, sawContent: content) == expected,
             "pending search unsure \(unsure) content \(content)")
    }
    func chordFocus(_ pid: pid_t = 7, _ role: String = "AXTextArea", _ name: String = "",
                    secure: Bool = false, known: Bool = true) -> AgentFocusFacts {
      AgentFocusFacts(pid: pid, role: role, name: name, secure: secure, editable: true, nameKnown: known)
    }
    for (found, front, secure, focus, allowed) in [
      (AgentFound.found, pid_t(7), false, pid_t(7), true),
      (.none, pid_t(7), false, pid_t(7), false),
      (.unknown, pid_t(7), false, pid_t(7), false),
      (.found, pid_t(8), false, pid_t(7), false),
      (.found, pid_t(7), true, pid_t(7), false),
      (.found, pid_t(7), false, pid_t(9), false),
    ] {
      expect(AgentRules.secondStroke(pending: found, frontPid: front, observedPid: 7, secureInput: secure,
                                     observedWindow: 41, focusWindow: 41, focus: chordFocus(focus),
                                     classes: ["ime-text-area"]) == allowed,
             "second stroke found \(found) front \(front) secure \(secure) focus \(focus)")
    }
    for (otherWindow, field, why) in [
      (UInt32?(42), chordFocus(), "a second VS Code window"),
      (nil, chordFocus(), "no window id"),
      (41, chordFocus(secure: true), "secure focus"),
      (41, chordFocus(7, "AXTextArea", "Terminal input"), "terminal focus"),
      (41, chordFocus(7, "AXTextField"), "another field"),
      (41, chordFocus(known: false), "unreadable focus"),
    ] {
      expect(!AgentRules.secondStroke(pending: .found, frontPid: 7, observedPid: 7, secureInput: false,
                                      observedWindow: 41, focusWindow: otherWindow, focus: field,
                                      classes: ["ime-text-area"]),
             "the second key must not reach \(why)")
    }

    expect(!AgentRules.secondStroke(pending: .found, frontPid: 7, observedPid: 7, secureInput: false,
                                    observedWindow: 41, focusWindow: 41, focus: chordFocus(),
                                    classes: ["native-edit-context"]),
           "focus returned to the file before the second key")

    // Before the first stroke: only a full search that found no waiting chord lets it post. A chord
    // already waiting, or a search that could not finish, refuses with a reason the reply carries.
    for (found, reason) in [(AgentFound.none, String?.none), (.found, "chord_pending"), (.unknown, "chord_unknown")] {
      let start = AgentRules.chordStart(pending: found)
      expect(start?.1 == reason && (reason == nil ? start == nil : start?.0 == "refused"),
             "chord start \(found): \(String(describing: start))")
      if let reason {
        expect(AgentWire.encode(["id": 3, "op": "act", "outcome": "refused", "reason": reason, "t": 1]) != nil,
               "the \(reason) refusal is a valid reply")
      }
    }

    // The pending label searched only inside the node `within` names (VS Code's status bar),
    // found last children first. A label elsewhere does not count; a container not found is unknown.
    let barID = "workbench.parts.statusbar"
    func pendingTree(_ editorDesc: String?, _ bar: LabelNode?, editorNodes: Int = 1) -> LabelNode {
      var parts = [LabelNode("AXGroup", id: "workbench.parts.editor", desc: editorDesc,
                             (0..<editorNodes).map { _ in LabelNode("AXGroup") })]
      if let bar { parts.append(bar) }
      return LabelNode("AXWindow", [LabelNode("AXWebArea", parts)])
    }
    let barItem = { (size: CGFloat) in LabelNode("AXButton", classes: ["statusbar-item"], desc: shown, size: size) }
    for (tree, within, maxNodes, expected, why) in [
      (pendingTree(nil, LabelNode("AXGroup", id: barID, [barItem(10)])), String?.some(barID), AgentLabels.maxNodes,
       AgentFound.found, "container found and the label inside"),
      (pendingTree(nil, LabelNode("AXGroup", classes: ["part", "statusbar"], [barItem(10)])), "statusbar",
       AgentLabels.maxNodes, .found, "container found by its class"),
      (pendingTree(shown, LabelNode("AXGroup", id: barID, [LabelNode("AXButton", desc: "Ln 4, Col 1")])), barID,
       AgentLabels.maxNodes, .none, "a label outside the container does not count"),
      (pendingTree(shown, nil), barID, AgentLabels.maxNodes, .unknown, "container missing"),
      (pendingTree(nil, LabelNode("AXGroup", id: barID, [barItem(0)])), barID, AgentLabels.maxNodes, .none,
       "a zero-size copy inside"),
      (pendingTree(nil, LabelNode("AXGroup", id: barID, [LabelNode("AXGroup", nil)])), barID, AgentLabels.maxNodes,
       .unknown, "a child list inside that cannot be read"),
      (pendingTree(nil, LabelNode("AXGroup", id: barID, [LabelNode("AXGroup", state: "unreadable")])), barID,
       AgentLabels.maxNodes, .unknown, "a node inside that cannot be read"),
      (pendingTree(nil, LabelNode("AXGroup", id: barID, [barItem(10)]), editorNodes: 50), barID, 8, .found,
       "the status bar at the end is read before the editor"),
      (pendingTree(nil, LabelNode("AXGroup", id: barID, [LabelNode("AXButton"), LabelNode("AXButton")])), barID, 5,
       .unknown, "the node cap inside the container"),
      (pendingTree(shown, LabelNode("AXGroup", id: barID)), nil, AgentLabels.maxNodes, .found,
       "without within the whole window counts"),
      (LabelNode("AXWindow", [LabelNode("AXButton", desc: "Close")]), nil, AgentLabels.maxNodes, .unknown,
       "without within a window with no web content proves nothing"),
    ] {
      let found = AgentLabels.pendingSearch(tree, pending: chord.pending, within: within, maxNodes: maxNodes,
                                            AgentPendingReads<LabelNode>(role: { node, unreadable in
        switch node.state {
        case "secure": return nil
        case "unreadable":
          unreadable()
          return nil
        default: return node.role
        }
      }, dom: { node in
        (node.id.map { .value($0 as CFString) } ?? .absent, .value(node.classes as CFArray))
      }, text: { node, key in node.texts[key].map { .value($0 as CFString) } ?? .absent },
         frame: { $0.frame }, children: { $0.children }, expired: { false }))
      expect(found == expected, "pending within: \(why): \(found)")
    }
    expect(AgentLabels.pendingSearch(LabelNode?.none, pending: chord.pending, within: barID, AgentPendingReads<LabelNode>(
      role: { node, _ in node.role }, dom: { _ in (.absent, .absent) }, text: { _, _ in .absent }, frame: { $0.frame },
      children: { $0.children }, expired: { false })) == .unknown, "no window is unknown")
    expect(!AgentLabels.isContainer(id: .unknown, classes: .unknown, within: barID)
      && !AgentLabels.isContainer(id: .value("workbench.parts.statusbar2" as CFString), classes: .absent, within: barID)
      && AgentLabels.isContainer(id: .unknown, classes: .value([barID] as CFArray), within: barID),
           "a container matches its whole id or a whole class name")

    // The wire: `within` is optional, one token of the mark rule, sent back only when sent.
    let press = "{\"id\":1,\"op\":\"act\",\"obs\":\"a\",\"dryRun\":false,\"command\":{\"verb\":\"press\",\"keys\":[\"cmd\",\";\"],"
      + "\"then\":{\"keys\":[\"c\"],\"pending\":\"Waiting for second key of chord\""
    func pressLine(_ within: String) -> AgentRequest? { AgentWire.parseRequest(press + ",\"within\":" + within + "}}}") }
    if case .act(_, let command, _, _, _)? = pressLine("\"" + barID + "\"")?.body {
      expect(command == .press(["cmd", ";"], then: AgentChord(keys: ["c"], pending: chord.pending, within: barID)),
             "within is read")
      expect(((command.json["then"] as? AgentJSONObject)?["within"] as? String) == barID, "within goes back out")
    } else {
      expect(false, "a press with within parses")
    }
    if case .act(_, let command, _, _, _)? = AgentWire.parseRequest(press + "}}}")?.body {
      expect((command.json["then"] as? AgentJSONObject)?["within"] == nil, "within goes back out only when sent")
    } else {
      expect(false, "a press without within parses")
    }
    for (bad, why) in [("\"status bar\"", "a space"), ("\"\"", "empty"), ("null", "null"), ("7", "a number"),
                       ("\"" + String(repeating: "a", count: AgentWire.maxLabelToken + 1) + "\"", "65 characters"),
                       ("[\"" + barID + "\"]", "a list")] {
      expect(pressLine(bad) == nil, "press refuses within with \(why)")
    }
    expect(pressLine("\"" + String(repeating: "a", count: AgentWire.maxLabelToken) + "\"") != nil, "64 characters are read")

    // Skips on the wire: optional, 1...8 tokens of the mark rule, sent back only when sent.
    let base = "{\"id\":1,\"op\":\"labels\",\"marks\":[\"tabs-container\"],\"flags\":[]"
    func labelsLine(_ skips: String) -> AgentRequest? { AgentWire.parseRequest(base + ",\"skips\":" + skips + "}") }
    if case .labels(_, _, let skips)? = labelsLine("[\"test-explorer-tree\",\"xterm\"]")?.body {
      expect(skips == testSkips, "skips are read")
    } else {
      expect(false, "labels with skips parses")
    }
    if case .labels(_, _, let skips)? = AgentWire.parseRequest(base + "}")?.body {
      expect(skips.isEmpty, "no skips sent reads as none")
    } else {
      expect(false, "labels without skips parses")
    }
    expect(AgentWire.parseRequest(base + "}")?.json["skips"] == nil
      && (labelsLine("[\"xterm\"]")?.json["skips"] as? [String]) == ["xterm"], "skips go back out only when sent")
    let eight = (0..<8).map { "\"s\($0)\"" }.joined(separator: ",")
    expect(labelsLine("[" + eight + "]") != nil, "8 skips are read")
    for (bad, why) in [("[]", "no skips"), ("null", "null skips"), ("[" + eight + ",\"s8\"]", "9 skips"),
                       ("[\"x term\"]", "a skip with a space"), ("[\"xterm\\n\"]", "a skip with a newline"),
                       ("[\"" + String(repeating: "a", count: AgentWire.maxLabelToken + 1) + "\"]", "a long skip"),
                       ("[1]", "a number skip"), ("\"xterm\"", "a string for skips")] {
      expect(labelsLine(bad) == nil, "labels refuses \(why)")
    }
    expect(AgentWire.parseRequest("{\"id\":1,\"op\":\"labels\",\"end\":true,\"skips\":[\"xterm\"]}") == nil,
           "the end of the switch takes no skips")

    // The switch is set and recorded only for an app whose web content a full probe found not
    // published, and not by this helper already. An app someone else made accessible is left as
    // it is and never recorded. When the probe cannot tell, neither switch direction is safe.
    for (mine, accessible, step, asks) in [
      (Bool?.none, AgentFound.none, AgentElectronAccess.Step.set, true),
      (Bool?.none, .found, .leave, true),
      (Bool?.none, .unknown, .leave, true),
      (Bool?.some(true), .none, .leave, false),
      (Bool?.some(true), .found, .leave, false),
      (Bool?.some(true), .unknown, .leave, false),
      (Bool?.some(false), .none, .set, false),
      (Bool?.some(false), .found, .set, false),
      (Bool?.some(false), .unknown, .set, false),
    ] {
      var asked = false
      let found = AgentElectronAccess.step(mine: mine, accessible: {
        asked = true
        return accessible
      })
      expect(found == step && asked == asks,
             "switch step mine \(mine.map(String.init) ?? "none") accessible \(accessible): \(found)")
    }

    // Unsaved changes across every standard window of the app: a floating editor window in front
    // must not hide a dirty file in the main window.
    for (windows, expected, why) in [
      ([Bool?](), Bool?.none, "no window listed"),
      ([false], false, "one clean window"),
      ([false, false], false, "every window clean"),
      ([true], true, "one dirty window"),
      ([false, true], true, "a dirty main window behind a clean floating one"),
      ([nil, true], true, "a dirty window wins over one that cannot be read"),
      ([false, nil], nil, "a clean window and one that cannot be read"),
      ([nil], nil, "the only window cannot be read"),
    ] {
      expect(AgentLabels.edited(windows) == expected, "edited: \(why)")
    }

    // Windows the Accessibility list leaves out (another Space, a full-screen main window) but the
    // window server lists make a clean read unknown. A dirty window read is still unsaved.
    for (windows, listed, expected, why) in [
      ([Bool?](), 0, Bool?.none, "no window listed anywhere"),
      ([false], 0, false, "no window names to compare"),
      ([false], 1, false, "every listed window was read"),
      ([false], 2, nil, "a full-screen main window on another Space"),
      ([false, false], 2, false, "two windows, both read"),
      ([true], 2, true, "a dirty window read wins"),
      ([nil], 1, nil, "the only window cannot be read"),
      ([false, false], 1, false, "fewer listed than read"),
      ([false], Int.max, nil, "a window list that cannot be read"),
    ] {
      expect(AgentLabels.edited(windows, listed: listed) == expected, "edited listed: \(why)")
    }
    func windowRow(pid: Int, layer: Int = 0, name: String? = "test_calc.py", width: CGFloat = 1200,
                   height: CGFloat = 800) -> [String: Any] {
      var row: [String: Any] = [kCGWindowOwnerPID as String: NSNumber(value: pid),
                                kCGWindowLayer as String: NSNumber(value: layer),
                                kCGWindowBounds as String: CGRect(x: 0, y: 0, width: width, height: height)
                                  .dictionaryRepresentation as NSDictionary]
      row[kCGWindowName as String] = name
      return row
    }
    for (row, listed, why) in [
      (windowRow(pid: 7), true, "a document window"),
      (windowRow(pid: 8), false, "another app's window"),
      (windowRow(pid: 7, layer: 3), false, "a floating layer"),
      (windowRow(pid: 7, name: nil), false, "no name"),
      (windowRow(pid: 7, name: ""), false, "an empty name"),
      (windowRow(pid: 7, width: 199), false, "narrower than 200"),
      (windowRow(pid: 7, height: 149), false, "shorter than 150"),
      (windowRow(pid: 7, width: 200, height: 150), true, "exactly 200 by 150"),
    ] {
      expect(AgentLabels.isListedWindow(row, pid: 7) == listed, "listed window: \(why)")
    }

    // One retry per node for a DOM id or class list that failed.
    let group = AgentAXRead.value("AXGroup" as CFString)
    let readFailed = { (read: AgentAXRead) -> Bool in
      if case .unknown = read { return true }
      return false
    }
    let answers = { (list: [AgentAXRead]) -> () -> AgentAXRead in
      var left = list
      return { left.isEmpty ? .unknown : left.removeFirst() }
    }
    var spare = true
    let idRead = answers([.unknown, .value("workbench.parts.editor" as CFString)])
    let classRead = answers([.unknown, .value(["part"] as CFArray)])
    expect(AgentLabels.classify(role: group, subrole: .absent,
                                id: { AgentLabels.retried(idRead, spare: &spare) },
                                classes: { AgentLabels.retried(classRead, spare: &spare) }) == .unreadable && !spare,
           "the retry is spent on the id; a class list that also failed leaves the node out")
    spare = true
    let late = answers([.unknown, .value("workbench.parts.editor" as CFString)])
    expect(AgentLabels.classify(role: group, subrole: .absent,
                                id: { AgentLabels.retried(late, spare: &spare) },
                                classes: { AgentLabels.retried({ .absent }, spare: &spare) })
      == .open(role: "AXGroup", id: "workbench.parts.editor", classes: []), "an id that failed once is read again")
    spare = true
    var calls = 0
    let twice = { () -> AgentAXRead in
      calls += 1
      return .unknown
    }
    expect(readFailed(AgentLabels.retried(twice, spare: &spare)) && calls == 2, "a second failure is unknown")
    expect(readFailed(AgentLabels.retried(twice, spare: &spare)) && calls == 3, "no third read for that node")
    spare = true
    calls = 0
    _ = AgentLabels.retried({ calls += 1; return .absent }, spare: &spare)
    expect(calls == 1 && spare, "a read that answered is not retried")

    // The probe for content someone else published gets one longer retry before the switch is
    // set and left unrecorded.
    for (first, second, expected, budgets) in [
      (AgentFound.found, AgentFound.found, AgentFound.found, [0.5]),
      (.none, .found, .none, [0.5]),
      (.unknown, .found, .found, [0.5, 1.0]),
      (.unknown, .none, .none, [0.5, 1.0]),
      (.unknown, .unknown, .unknown, [0.5, 1.0]),
    ] {
      var asked: [TimeInterval] = []
      let found = AgentElectronAccess.probe { budget in
        asked.append(budget)
        return asked.count == 1 ? first : second
      }
      expect(found == expected && asked == budgets, "probe \(first) then \(second): \(found) \(asked)")
    }

    // The walk's reads of one node. A DOM id or class list that failed leaves the node out and the
    // read incomplete, as a failed role or subrole does; no value is what a native node answers.
    let text = { (value: String) -> AgentAXRead in .value(value as CFString) }
    let list = { (names: [String]) -> AgentAXRead in .value(names as CFArray) }
    for (role, subrole, id, classes, expected, why) in [
      (text("AXGroup"), AgentAXRead.absent, text("workbench.parts.editor"), list(["part"]),
       AgentLabelNode.open(role: "AXGroup", id: "workbench.parts.editor", classes: ["part"]), "every read answered"),
      (text("AXButton"), .absent, .absent, .absent, .open(role: "AXButton", id: nil, classes: []),
       "a native node with no id and no classes"),
      (text("AXGroup"), .absent, .unknown, list(["xterm"]), .unreadable, "an id that failed"),
      (text("AXGroup"), .absent, .absent, .unknown, .unreadable, "a class list that failed"),
      (text("AXGroup"), .absent, .value(7 as CFNumber), .absent, .unreadable, "an id that is not text"),
      (text("AXGroup"), .absent, .absent, text("xterm"), .unreadable, "a class list that is not a list"),
      (.unknown, .absent, .absent, .absent, .unreadable, "a role that failed"),
      (.absent, .absent, .absent, .absent, .unreadable, "no role"),
      (text("AXGroup"), .unknown, .absent, .absent, .unreadable, "a subrole that failed"),
      (text("AXTextField"), text("AXSecureTextField"), .unknown, .unknown, .secure, "a secure field"),
    ] {
      var askedDOM = false
      let found = AgentLabels.classify(role: role, subrole: subrole, id: {
        askedDOM = true
        return id
      }, classes: {
        askedDOM = true
        return classes
      })
      expect(found == expected, "classify: \(why): \(found)")
      if expected == .secure { expect(!askedDOM, "classify: a secure node's DOM attributes are never read") }
    }

    // An end never switches accessibility off under a running read. It is answered at once and
    // owed to the reads that run; the last of them switches back, unless a newer read started.
    var flow = AgentLabelsSwitch()
    expect(flow.end(), "an end with no read running switches back now")
    flow.start(1)
    expect(!flow.end() && flow.endOwed, "an end during a read is owed")
    expect(flow.finish(1, abandoned: false) && !flow.endOwed, "the read that finishes switches back what is owed")
    flow = AgentLabelsSwitch()
    flow.start(1)
    expect(!flow.end(), "an end during a read waits")
    flow.start(2)
    expect(!flow.endOwed, "a newer read takes over the owed end")
    expect(!flow.finish(1, abandoned: false), "the older read leaves the switch on for the newer one")
    expect(!flow.finish(2, abandoned: false), "the newer read waits for its own end")
    expect(flow.end(), "the newer read's end switches back")
    flow = AgentLabelsSwitch()
    flow.start(1)
    flow.start(2)
    expect(!flow.end(), "an end with two reads running waits")
    expect(!flow.finish(1, abandoned: false) && flow.endOwed, "one read still runs: the end stays owed")
    expect(flow.finish(2, abandoned: false) && flow.running.isEmpty, "the last read switches back")
    flow = AgentLabelsSwitch()
    flow.start(1)
    expect(flow.finish(1, abandoned: true), "a cancelled read switches back what it may have switched on")
    flow.start(1)
    flow.start(2)
    expect(!flow.finish(1, abandoned: true), "a cancelled read leaves the switch on for a newer read")
    expect(!flow.finish(2, abandoned: false), "a read with no end owed leaves the switch on")
    flow.start(3)
    _ = flow.end()
    flow.stop()
    expect(!flow.endOwed && !flow.finish(3, abandoned: false), "a stop switches back itself; nothing stays owed")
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
    let start = send(["op": "start", "mode": mode, "speak": false, "recipients": ["Local check"], "share": ["kind":"screen"]])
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
