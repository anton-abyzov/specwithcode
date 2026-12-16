import AppKit
import ApplicationServices
import Carbon.HIToolbox
import Darwin

// Agent mode of the helper (`--agent`). The wire mirrors protocol version 1 in
// packages/shared/src/liveAgent/protocol.ts: newline JSON on fd 3, one reply per
// request except `state`, events without an id. AgentTests replays fixtures.json.

typealias AgentJSONObject = [String: Any]

/// The visible name. Mirrors packages/shared/src/liveAgent/names.ts; AgentTests pins the copy.
enum AgentNames {
  static let name = "Ask Persi"
  static let stop = "Stop \(name)"
}

// MARK: - Contract mirror

enum AgentWire {
  static let version = 5
  static let maxRecordBytes = 4 * 1024 * 1024
  static let maxFrameEdge = 1280
  static let maxFrameBase64 = maxRecordBytes - 64 * 1024
  static let maxElements = 150
  static let maxElementName = 200
  static let maxRole = 64
  static let maxTypeText = 2000
  static let maxSayText = 500
  static let maxOpenName = 200
  static let maxInkLabel = 60
  static let maxHandoffText = 2000
  static let maxText = 2000
  static let maxWaitMs = 5000
  static let maxScrollPx = 6000
  static let maxInkRadius = maxFrameEdge / 2
  static let maxRecipients = 8
  static let maxID = 2_147_483_647
  static let maxCoord = maxFrameEdge - 1
  static let maxT = 9_007_199_254_740_991.0

  static let modes = ["guide", "act", "dry-run"]
  static let permissionNames = ["microphone", "speech", "screen", "accessibility", "inputMonitoring"]
  static let permissionStates = ["missing", "denied", "granted", "restricted", "relaunch", "notRequired"]
  static let permissionActions = ["check", "request", "openPane", "reveal", "voiceCheck"]
  static let revealPermissions = ["screen", "accessibility", "inputMonitoring"]
  static let inkShapes = ["point", "highlight", "circle", "arrow", "clear"]
  static let states = ["idle", "listening", "thinking", "working", "waiting", "paused", "error", "done"]
  static let capabilities = ["capture", "elements", "ink", "input", "speech", "voice", "takeover", "companion",
                             "handoff"]
  static let withheld = ["secure_input", "locked", "persi_front", "denied_app", "no_permission", "no_display",
                         "no_frame", "stopped"]
  static let actOutcomes = ["done", "refused", "stale_target", "unknown_effect", "stopped"]
  static let confirmAnswers = ["approve", "cancel", "timeout"]
  static let handoffAnswers = ["send", "cancel"]
  static let helperErrors = ["bad_request", "version_mismatch", "not_started", "already_started", "no_permission",
                             "unknown_observation", "stale_observation", "guide_mode", "busy", "stopped",
                             "too_large", "unsupported", "internal"]
  static let stopReasons = ["escape", "stop_button", "lock", "sleep", "user_switch", "quit", "tap_lost",
                            "pipe_closed", "permission_revoked", "idle_timeout", "error"]
  static let ops = ["hello", "permissions", "start", "observe", "act", "waitChange", "fly", "ink", "confirm",
                    "handoff", "say", "state", "cancel"]

  // Canonical key names from commandLines.ts.
  static let modifierKeys = ["cmd", "ctrl", "alt", "shift", "fn"]
  static let namedKeys = ["return", "enter", "tab", "space", "escape", "delete", "backspace", "up", "down",
                          "left", "right", "home", "end", "pageup", "pagedown"] + (1...12).map { "f\($0)" }
  private static let canonical = Set(modifierKeys + namedKeys)

  static func isCanonicalKey(_ key: String) -> Bool {
    if canonical.contains(key) { return true }
    let units = Array(key.utf16)
    guard units.count == 1, (0x21...0x7e).contains(units[0]) else { return false }
    return key == key.lowercased()
  }

  /// The record, without its newline, fits the cap once the newline is added.
  static func recordFits(_ line: String) -> Bool { line.utf8.count <= maxRecordBytes - 1 }

  /// One request line as the desktop wrote it, without its newline.
  static func parseRequest(_ line: String) -> AgentRequest? {
    guard recordFits(line), let value = AgentJSON.parse(line) as? AgentJSONObject else { return nil }
    return AgentRequest.read(value)
  }

  enum MessageType: String { case reply, event }

  /// Mirror of `parseHelperMessage`: the type of a reply or event line, or nil when rejected.
  static func messageType(_ line: String) -> MessageType? {
    guard recordFits(line), let value = AgentJSON.parse(line) as? AgentJSONObject else { return nil }
    return messageType(value)
  }

  static func messageType(_ value: AgentJSONObject) -> MessageType? {
    if value["event"] != nil { return value["id"] == nil && AgentMessages.event(value) ? .event : nil }
    return AgentMessages.reply(value) ? .reply : nil
  }

  /// A newline-terminated record, or nil when the message fails its own reader or the cap.
  static func encode(_ message: AgentJSONObject) -> Data? {
    guard messageType(message) != nil,
          var data = try? JSONSerialization.data(withJSONObject: message, options: [.withoutEscapingSlashes]),
          data.count <= maxRecordBytes - 1 else { return nil }
    data.append(10)
    return data
  }
}

enum AgentJSON {
  static func parse(_ line: String) -> Any? {
    guard let data = line.data(using: .utf8) else { return nil }
    return try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
  }

  static func isBool(_ value: Any?) -> Bool {
    guard let number = value as? NSNumber else { return false }
    return CFGetTypeID(number) == CFBooleanGetTypeID()
  }

  static func bool(_ value: Any?) -> Bool? { isBool(value) ? (value as? NSNumber)?.boolValue : nil }

  static func double(_ value: Any?) -> Double? {
    guard let number = value as? NSNumber, !isBool(number) else { return nil }
    let result = number.doubleValue
    return result.isFinite ? result : nil
  }

  static func num(_ value: Any?, _ low: Double, _ high: Double) -> Double? {
    guard let result = double(value), result >= low, result <= high else { return nil }
    return result
  }

  static func int(_ value: Any?, _ low: Int, _ high: Int) -> Int? {
    guard let result = double(value), result.rounded() == result, result >= Double(low),
          result <= Double(high) else { return nil }
    return Int(result)
  }

  static func object(_ value: Any?) -> AgentJSONObject? { value as? AgentJSONObject }

  /// Every required key present, nothing outside required and optional. A JSON null is present.
  static func keys(_ value: AgentJSONObject, _ required: [String], _ optional: [String] = []) -> Bool {
    for key in required where value[key] == nil { return false }
    for key in value.keys where !required.contains(key) && !optional.contains(key) { return false }
    return true
  }

  static func oneOf(_ list: [String], _ value: Any?) -> String? {
    guard let text = value as? String, list.contains(text) else { return nil }
    return text
  }

  static func controlled(_ text: String, allowBreaks: Bool) -> Bool {
    text.unicodeScalars.contains { scalar in
      if allowBreaks && (scalar == "\t" || scalar == "\n" || scalar == "\r") { return false }
      switch scalar.properties.generalCategory {
      case .control, .format, .lineSeparator, .paragraphSeparator: return true
      default: return false
      }
    }
  }

  /// A single-line label: no control or format characters. Lengths are UTF-16 units, as in JS.
  static func label(_ value: Any?, _ max: Int, allowEmpty: Bool = false) -> String? {
    guard let text = value as? String, text.utf16.count <= max, allowEmpty || !text.isEmpty,
          !controlled(text, allowBreaks: false) else { return nil }
    return text
  }

  /// Free text: newlines and tabs allowed, other control and format characters not.
  static func text(_ value: Any?, _ max: Int, allowEmpty: Bool = false) -> String? {
    guard let text = value as? String, text.utf16.count <= max, allowEmpty || !text.isEmpty,
          !controlled(text, allowBreaks: true) else { return nil }
    return text
  }

  static func prose(_ value: Any?, _ max: Int) -> String? {
    guard let text = text(value, max), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else { return nil }
    return text
  }

  /// Absent passes; a present value (including null) must pass the check.
  static func optional(_ value: Any?, _ check: (Any?) -> Bool) -> Bool { value == nil || check(value) }
}

/// Text the helper writes: clean before it reaches a reader that fails closed.
enum AgentText {
  static func prefix(_ text: String, units: Int) -> String {
    guard text.utf16.count > units else { return text }
    var count = 0
    var result = ""
    for character in text {
      let size = String(character).utf16.count
      if count + size > units { break }
      count += size
      result.append(character)
    }
    return result
  }

  /// One line: control, format and break characters become spaces, runs of spaces collapse.
  static func line(_ raw: String?, max: Int) -> String {
    guard let raw else { return "" }
    var scalars = String.UnicodeScalarView()
    var space = true
    for scalar in raw.unicodeScalars {
      let bad: Bool
      switch scalar.properties.generalCategory {
      case .control, .format, .lineSeparator, .paragraphSeparator, .surrogate, .privateUse, .unassigned: bad = true
      default: bad = false
      }
      if bad || scalar.properties.isWhitespace {
        if !space { scalars.append(" ") }
        space = true
        continue
      }
      scalars.append(scalar)
      space = false
    }
    return prefix(String(scalars).trimmingCharacters(in: .whitespaces), units: max)
      .trimmingCharacters(in: .whitespaces)
  }

  /// A typed request: control, format and break characters become one space each, the person's
  /// own spaces stay (`type "a  b"` keeps both), and the ends are trimmed.
  static func typed(_ raw: String?, max: Int) -> String {
    guard let raw else { return "" }
    var scalars = String.UnicodeScalarView()
    for scalar in raw.unicodeScalars {
      switch scalar.properties.generalCategory {
      case .control, .format, .lineSeparator, .paragraphSeparator, .surrogate, .privateUse, .unassigned:
        scalars.append(" ")
      default:
        scalars.append(scalar.properties.isWhitespace ? " " : scalar)
      }
    }
    return prefix(String(scalars).trimmingCharacters(in: .whitespaces), units: max)
      .trimmingCharacters(in: .whitespaces)
  }

  /// Free text: keeps newlines and tabs, drops other control and format characters.
  static func text(_ raw: String, max: Int) -> String {
    var scalars = String.UnicodeScalarView()
    for scalar in raw.unicodeScalars {
      if scalar == "\n" || scalar == "\t" { scalars.append(scalar); continue }
      if scalar == "\r" { continue }
      switch scalar.properties.generalCategory {
      case .control, .format, .lineSeparator, .paragraphSeparator, .surrogate: continue
      default: scalars.append(scalar)
      }
    }
    return prefix(String(scalars), units: max)
  }
}

// MARK: - Typed requests

enum AgentMode: String, CaseIterable {
  case guide, act, dryRun = "dry-run"

  /// Guide is the most restrictive, Act the least.
  var rank: Int {
    switch self {
    case .guide: return 0
    case .dryRun: return 1
    case .act: return 2
    }
  }

  var title: String {
    switch self {
    case .guide: return "Guide"
    case .act: return "Act"
    case .dryRun: return "Dry run"
    }
  }

  /// Every mode needs the takeover tap, so Guide lists Input Monitoring too: it is `notRequired`
  /// once Accessibility runs the tap, and `missing` when neither grant can run it.
  var required: [AgentPermission] {
    self == .guide ? [.screen, .inputMonitoring] : [.accessibility, .screen, .inputMonitoring]
  }

  func canRequest(_ permission: AgentPermission) -> Bool {
    permission == .microphone || permission == .speech || required.contains(permission)
  }

  /// A mode the person chose in the panel applies at once only when it acts less.
  static func effective(current: AgentMode, chosen: AgentMode) -> AgentMode {
    chosen.rank < current.rank ? chosen : current
  }
}

enum AgentPermission: String, CaseIterable {
  case microphone, speech, screen, accessibility, inputMonitoring

  var title: String {
    switch self {
    case .microphone: return "Microphone"
    case .speech: return "Speech Recognition"
    case .screen: return "Screen Recording"
    case .accessibility:
      if #available(macOS 27, *) { return "Device Control and Data Access" }
      return "Accessibility"
    case .inputMonitoring: return "Input Monitoring"
    }
  }

  var purpose: String {
    switch self {
    case .accessibility: return "Click and type when you ask."
    case .screen: return "See your screen during a session."
    case .microphone: return "Hear your voice commands."
    case .speech: return "Recognize speech on this Mac."
    case .inputMonitoring: return "Pause on input and stop on double Esc."
    }
  }

  var canReveal: Bool { AgentWire.revealPermissions.contains(rawValue) }
}

enum AgentPermissionState: String {
  case missing, denied, granted, restricted, relaunch, notRequired
  var met: Bool { self == .granted || self == .notRequired }
}

typealias AgentPermissionMap = [AgentPermission: AgentPermissionState]

enum AgentPermissionReport {
  static func json(_ map: AgentPermissionMap) -> AgentJSONObject {
    var result = AgentJSONObject()
    for name in AgentPermission.allCases { result[name.rawValue] = (map[name] ?? .missing).rawValue }
    return result
  }

  static func ready(_ mode: AgentMode, _ map: AgentPermissionMap) -> Bool {
    mode.required.allSatisfy { name in
      switch name {
      case .inputMonitoring: return map[name]?.met == true
      default: return map[name] == .granted
      }
    }
  }

  /// In Act, try the control grant before offering another permission for the stop tap.
  static func checklist(_ mode: AgentMode, _ map: AgentPermissionMap) -> [AgentPermission] {
    if ready(mode, map) { return [.microphone, .speech] }
    return mode.required.filter { name in
      guard name == .inputMonitoring else { return true }
      if map[name] == .notRequired { return false }
      return mode == .guide || map[.accessibility] == .granted
    }
  }

  enum Update { case keep, stopSession, disableVoice, finishVoiceSetup }

  /// Losing voice retires any unfinished utterance. Losing control, capture or the stop
  /// tap ends the entire session. Reauthorization alone never starts a new microphone.
  static func update(_ mode: AgentMode, _ map: AgentPermissionMap, listening: Bool,
                     settingUp: Bool) -> Update {
    guard ready(mode, map) else { return .stopSession }
    let granted = map[.microphone] == .granted && map[.speech] == .granted
    if listening && !granted { return .disableVoice }
    if !listening && settingUp && granted { return .finishVoiceSetup }
    return .keep
  }

  static func possibleModes(_ map: AgentPermissionMap) -> [AgentMode] {
    [AgentMode.guide, .act, .dryRun].filter { ready($0, map) }
  }
}

enum AgentButton: String { case left, right, middle }

enum AgentCommand: Equatable {
  case move(x: Int, y: Int)
  case click(x: Int, y: Int, button: AgentButton, count: Int)
  case scroll(x: Int, y: Int, dx: Int, dy: Int)
  case type(String)
  case press([String])
  case wait(Int)
  case open(String)
  /// A public https page (`AgentVisit.isURL`) in the default browser, or in the named app.
  case visit(url: String, app: String?)
  case arrange(AgentLayout, [String])
  case pressElement(Int)
  case typeElement(Int, String)
  case focusElement(Int)

  var verb: String {
    switch self {
    case .move: return "move"
    case .click: return "click"
    case .scroll: return "scroll"
    case .type: return "type"
    case .press: return "press"
    case .wait: return "wait"
    case .open: return "open"
    case .visit: return "visit"
    case .arrange: return "arrange"
    case .pressElement: return "pressElement"
    case .typeElement: return "typeElement"
    case .focusElement: return "focusElement"
    }
  }

  var element: Int? {
    switch self {
    case .pressElement(let n), .typeElement(let n, _), .focusElement(let n): return n
    default: return nil
    }
  }

  var point: (x: Int, y: Int)? {
    switch self {
    case .move(let x, let y), .click(let x, let y, _, _), .scroll(let x, let y, _, _): return (x, y)
    default: return nil
    }
  }

  var json: AgentJSONObject {
    switch self {
    case .move(let x, let y): return ["verb": verb, "x": x, "y": y]
    case .click(let x, let y, let button, let count):
      return ["verb": verb, "x": x, "y": y, "button": button.rawValue, "count": count]
    case .scroll(let x, let y, let dx, let dy): return ["verb": verb, "x": x, "y": y, "dx": dx, "dy": dy]
    case .type(let text): return ["verb": verb, "text": text]
    case .press(let keys): return ["verb": verb, "keys": keys]
    case .wait(let ms): return ["verb": verb, "ms": ms]
    case .open(let name): return ["verb": verb, "name": name]
    case .visit(let url, let app): return ["verb": verb, "url": url, "app": app ?? NSNull()]
    case .arrange(let layout, let apps): return ["verb": verb, "layout": layout.rawValue, "apps": apps]
    case .pressElement(let n), .focusElement(let n): return ["verb": verb, "n": n]
    case .typeElement(let n, let text): return ["verb": verb, "n": n, "text": text]
    }
  }

  /// Mirror of `readAgentCommand`: structural, x and y within the largest frame.
  static func read(_ raw: Any?) -> AgentCommand? {
    typealias J = AgentJSON
    guard let c = raw as? AgentJSONObject, let verb = c["verb"] as? String else { return nil }
    let coord = { (value: Any?) in J.int(value, 0, AgentWire.maxCoord) }
    let n = { (value: Any?) in J.int(value, 1, AgentWire.maxElements) }
    switch verb {
    case "move":
      guard J.keys(c, ["verb", "x", "y"]), let x = coord(c["x"]), let y = coord(c["y"]) else { return nil }
      return .move(x: x, y: y)
    case "click":
      guard J.keys(c, ["verb", "x", "y", "button", "count"]), let x = coord(c["x"]), let y = coord(c["y"]),
            let button = J.oneOf(["left", "right", "middle"], c["button"]).flatMap(AgentButton.init(rawValue:)),
            let count = J.int(c["count"], 1, 3) else { return nil }
      return .click(x: x, y: y, button: button, count: count)
    case "scroll":
      let limit = AgentWire.maxScrollPx
      guard J.keys(c, ["verb", "x", "y", "dx", "dy"]), let x = coord(c["x"]), let y = coord(c["y"]),
            let dx = J.int(c["dx"], -limit, limit), let dy = J.int(c["dy"], -limit, limit) else { return nil }
      return .scroll(x: x, y: y, dx: dx, dy: dy)
    case "type":
      guard J.keys(c, ["verb", "text"]), let text = J.text(c["text"], AgentWire.maxTypeText) else { return nil }
      return .type(text)
    case "press":
      guard J.keys(c, ["verb", "keys"]), let keys = c["keys"] as? [Any], (1...5).contains(keys.count) else {
        return nil
      }
      let names = keys.compactMap { $0 as? String }
      guard names.count == keys.count, names.allSatisfy(AgentWire.isCanonicalKey) else { return nil }
      return .press(names)
    case "wait":
      guard J.keys(c, ["verb", "ms"]), let ms = J.int(c["ms"], 0, AgentWire.maxWaitMs) else { return nil }
      return .wait(ms)
    case "arrange":
      guard J.keys(c, ["verb", "layout", "apps"]), let raw = c["layout"] as? String,
            let layout = AgentLayout(rawValue: raw), let apps = c["apps"] as? [String],
            apps.count == (layout == .pair ? 2 : 0),
            apps.allSatisfy({ J.label($0, AgentWire.maxOpenName) != nil }) else { return nil }
      return .arrange(layout, apps)
    case "open":
      guard J.keys(c, ["verb", "name"]), let name = J.label(c["name"], AgentWire.maxOpenName) else { return nil }
      return .open(name)
    case "visit":
      guard J.keys(c, ["verb", "url", "app"]), let url = c["url"] as? String, AgentVisit.isURL(url) else { return nil }
      if c["app"] is NSNull { return .visit(url: url, app: nil) }
      guard let app = J.label(c["app"], AgentWire.maxOpenName) else { return nil }
      return .visit(url: url, app: app)
    case "pressElement", "focusElement":
      guard J.keys(c, ["verb", "n"]), let index = n(c["n"]) else { return nil }
      return verb == "pressElement" ? .pressElement(index) : .focusElement(index)
    case "typeElement":
      guard J.keys(c, ["verb", "n", "text"]), let index = n(c["n"]),
            let text = J.text(c["text"], AgentWire.maxTypeText) else { return nil }
      return .typeElement(index, text)
    default:
      return nil
    }
  }
}

/// Mirror of `isVisitUrl` in protocol.ts: `https` to a public dotted host name, at most 200
/// characters, with no user name, password, port, query or fragment. Never an IP address,
/// `localhost`, a `.local` or `.internal` name or a cloud metadata host. Pure.
enum AgentVisit {
  static let maxURL = 200
  static let metadataHosts: Set<String> = ["metadata.google.internal", "metadata", "instance-data"]

  /// The lower-case host of an address `isURL` accepts.
  static func host(_ url: String) -> String? {
    guard isURL(url) else { return nil }
    let rest = url.dropFirst("https://".count)
    let host = rest.prefix { $0 != "/" }.lowercased()
    return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
  }

  static func isURL(_ value: String) -> Bool {
    let units = Array(value.utf8)
    guard (1...maxURL).contains(units.count), units.allSatisfy({ (0x21...0x7e).contains($0) }),
          !value.contains("\\") else { return false }
    guard value.range(of: #"^https://[^/?#@:]+(?:/[^?#]*)?$"#, options: [.regularExpression, .caseInsensitive])
      != nil else { return false }
    let rest = value.dropFirst("https://".count)
    let host = rest.prefix { $0 != "/" }.lowercased()
    // A percent sign or any other character outside a name is refused; URL parsing on the other
    // side may decode it, so this side is never the looser one.
    guard host.range(of: #"^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$"#,
                     options: .regularExpression) != nil else { return false }
    guard URLComponents(string: value)?.host != nil else { return false }
    return !host.hasSuffix(".local") && !host.hasSuffix(".internal") && host != "localhost"
      && !host.hasSuffix(".localhost")
      && !metadataHosts.contains(host)
  }
}

enum AgentInk: Equatable {
  case point(x: Int, y: Int, label: String?)
  case highlight(x: Int, y: Int, w: Int, h: Int, label: String?)
  case circle(x: Int, y: Int, r: Int)
  case arrow(x1: Int, y1: Int, x2: Int, y2: Int)
  case clear

  /// The same frame-pixel targets as the desktop lesson, including an arrow's tip.
  var guideArea: CGRect? {
    switch self {
    case .point(let x, let y, _), .arrow(_, _, let x, let y):
      return CGRect(x: x - 24, y: y - 24, width: 48, height: 48)
    case .highlight(let x, let y, let w, let h, _): return CGRect(x: x, y: y, width: w, height: h)
    case .circle(let x, let y, let r): return CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)
    case .clear: return nil
    }
  }

  var shape: String {
    switch self {
    case .point: return "point"
    case .highlight: return "highlight"
    case .circle: return "circle"
    case .arrow: return "arrow"
    case .clear: return "clear"
    }
  }

  var label: String? {
    switch self {
    case .point(_, _, let label), .highlight(_, _, _, _, let label): return label
    default: return nil
    }
  }

  var geometry: AgentJSONObject {
    switch self {
    case .point(let x, let y, _): return ["x": x, "y": y]
    case .highlight(let x, let y, let w, let h, _): return ["x": x, "y": y, "w": w, "h": h]
    case .circle(let x, let y, let r): return ["x": x, "y": y, "r": r]
    case .arrow(let x1, let y1, let x2, let y2): return ["x1": x1, "y1": y1, "x2": x2, "y2": y2]
    case .clear: return [:]
    }
  }

  /// Geometry inside a frame of this size. The wire reader already checked the largest frame.
  func fits(width: Int, height: Int) -> Bool {
    switch self {
    case .point(let x, let y, _): return x < width && y < height
    case .highlight(let x, let y, let w, let h, _): return x + w <= width && y + h <= height
    case .circle(let x, let y, let r): return x + r <= width - 1 && y + r <= height - 1
    case .arrow(let x1, let y1, let x2, let y2): return max(x1, x2) < width && max(y1, y2) < height
    case .clear: return true
    }
  }

  /// Mirror of `readInkWire`, with the request keys that may sit beside it.
  static func read(_ v: AgentJSONObject, extra: [String]) -> AgentInk? {
    typealias J = AgentJSON
    guard let g = v["geometry"] as? AgentJSONObject else { return nil }
    let coord = { (value: Any?) in J.int(value, 0, AgentWire.maxCoord) }
    let base = extra + ["shape", "geometry"]
    let label = { () -> (ok: Bool, value: String?) in
      guard let raw = v["label"] else { return (true, nil) }
      let value = J.label(raw, AgentWire.maxInkLabel)
      return (value != nil, value)
    }
    switch v["shape"] as? String {
    case "point":
      let named = label()
      guard J.keys(v, base, ["label"]), J.keys(g, ["x", "y"]), let x = coord(g["x"]), let y = coord(g["y"]),
            named.ok else { return nil }
      return .point(x: x, y: y, label: named.value)
    case "highlight":
      let named = label()
      let edge = AgentWire.maxFrameEdge
      guard J.keys(v, base, ["label"]), J.keys(g, ["x", "y", "w", "h"]), let x = coord(g["x"]),
            let y = coord(g["y"]), let w = J.int(g["w"], 1, edge), let h = J.int(g["h"], 1, edge),
            x + w <= edge, y + h <= edge, named.ok else { return nil }
      return .highlight(x: x, y: y, w: w, h: h, label: named.value)
    case "circle":
      guard J.keys(v, base), J.keys(g, ["x", "y", "r"]), let x = coord(g["x"]), let y = coord(g["y"]),
            let r = J.int(g["r"], 1, AgentWire.maxInkRadius), x - r >= 0, y - r >= 0,
            x + r <= AgentWire.maxCoord, y + r <= AgentWire.maxCoord else { return nil }
      return .circle(x: x, y: y, r: r)
    case "arrow":
      guard J.keys(v, base), J.keys(g, ["x1", "y1", "x2", "y2"]), let x1 = coord(g["x1"]),
            let y1 = coord(g["y1"]), let x2 = coord(g["x2"]), let y2 = coord(g["y2"]),
            x1 != x2 || y1 != y2 else { return nil }
      return .arrow(x1: x1, y1: y1, x2: x2, y2: y2)
    case "clear":
      guard J.keys(v, base), J.keys(g, []) else { return nil }
      return .clear
    default:
      return nil
    }
  }
}

struct AgentRequest {
  enum Body {
    case hello(version: Int, mode: AgentMode)
    case permissions(action: String, name: AgentPermission?, sample: Data? = nil, inline: String? = nil)
    case start(mode: AgentMode, speak: Bool, recipients: [String])
    /// `yield`: when Persi (or with `any` a protected app) is in front, bring the app used last forward.
    case observe(elements: Bool, yield: AgentYield? = nil)
    /// `focusObs`: a newer look (often a focus recheck) whose focus keys and text must go to.
    case act(obs: String, command: AgentCommand, dryRun: Bool, actId: String?, focusObs: String? = nil)
    case waitChange(after: Double, timeoutMs: Int)
    case fly(obs: String, x: Int, y: Int, label: String?)
    case ink(obs: String, ink: AgentInk, target: Int?)
    case confirm(obs: String, text: String, seconds: Int, x: Int?, y: Int?, action: AgentCommand?)
    case handoff(text: String, destination: String)
    case say(text: String, speak: Bool)
    case state(state: String, label: String?, transcript: String?, recipient: String?)
    case cancel(generation: Int)
  }

  let id: Int
  let body: Body

  var op: String {
    switch body {
    case .hello: return "hello"
    case .permissions: return "permissions"
    case .start: return "start"
    case .observe: return "observe"
    case .act: return "act"
    case .waitChange: return "waitChange"
    case .fly: return "fly"
    case .ink: return "ink"
    case .confirm: return "confirm"
    case .handoff: return "handoff"
    case .say: return "say"
    case .state: return "state"
    case .cancel: return "cancel"
    }
  }

  /// The request as JSON again; AgentTests checks it round-trips every valid fixture.
  var json: AgentJSONObject {
    var result: AgentJSONObject = ["id": id, "op": op]
    switch body {
    case .hello(let version, let mode):
      result["version"] = version
      result["mode"] = mode.rawValue
    case .permissions(let action, let name, let sample, let inline):
      if let inline { result["inline"] = inline }
      if let sample { result["sample"] = sample.base64EncodedString() }
      result["action"] = action
      if let name { result["name"] = name.rawValue }
    case .start(let mode, let speak, let recipients):
      result["mode"] = mode.rawValue
      result["speak"] = speak
      result["recipients"] = recipients
    case .observe(let elements, let scope):
      result["elements"] = elements
      if let scope { result["yield"] = scope.rawValue }
    case .act(let obs, let command, let dryRun, let actId, let focusObs):
      result["obs"] = obs
      result["command"] = command.json
      result["dryRun"] = dryRun
      if let actId { result["actId"] = actId }
      if let focusObs { result["focusObs"] = focusObs }
    case .waitChange(let after, let timeoutMs):
      result["after"] = after
      result["timeoutMs"] = timeoutMs
    case .fly(let obs, let x, let y, let label):
      result["obs"] = obs
      result["x"] = x
      result["y"] = y
      if let label { result["label"] = label }
    case .ink(let obs, let ink, let target):
      result["obs"] = obs
      if let target { result["target"] = target }
      result["shape"] = ink.shape
      result["geometry"] = ink.geometry
      if let label = ink.label { result["label"] = label }
    case .confirm(let obs, let text, let seconds, let x, let y, let action):
      result["obs"] = obs
      result["text"] = text
      result["seconds"] = seconds
      if let x, let y {
        result["x"] = x
        result["y"] = y
      }
      if let action { result["action"] = action.json }
    case .handoff(let text, let destination):
      result["text"] = text
      result["destination"] = destination
    case .say(let text, let speak):
      result["text"] = text
      result["speak"] = speak
    case .state(let state, let label, let transcript, let recipient):
      result["state"] = state
      if let label { result["label"] = label }
      if let transcript { result["transcript"] = transcript }
      if let recipient { result["recipient"] = recipient }
    case .cancel(let generation): result["generation"] = generation
    }
    return result
  }

  static func obsID(_ value: Any?) -> String? {
    guard let text = value as? String, (1...64).contains(text.utf8.count),
          text.unicodeScalars.allSatisfy({ scalar in
            scalar.isASCII && (CharacterSet.alphanumerics.contains(scalar) || scalar == "_" || scalar == "-")
          }) else { return nil }
    return text
  }

  static func recipients(_ value: Any?) -> [String]? {
    guard let list = value as? [Any], list.count <= AgentWire.maxRecipients else { return nil }
    let names = list.compactMap { AgentJSON.label($0, 100) }
    guard names.count == list.count, Set(names).count == names.count else { return nil }
    return names
  }

  /// Mirror of `readRequest`.
  static func read(_ v: AgentJSONObject) -> AgentRequest? {
    typealias J = AgentJSON
    guard let id = J.int(v["id"], 1, AgentWire.maxID) else { return nil }
    let coord = { (value: Any?) in J.int(value, 0, AgentWire.maxCoord) }
    let make = { (body: Body) in AgentRequest(id: id, body: body) }
    switch v["op"] as? String {
    case "hello":
      guard J.keys(v, ["id", "op", "version", "mode"]), let version = J.int(v["version"], 1, AgentWire.maxID),
            let mode = J.oneOf(AgentWire.modes, v["mode"]).flatMap(AgentMode.init(rawValue:)) else { return nil }
      return make(.hello(version: version, mode: mode))
    case "permissions":
      guard J.keys(v, ["id", "op", "action"], ["name", "sample", "inline"]),
            let action = J.oneOf(AgentWire.permissionActions, v["action"]) else { return nil }
      let inline = J.oneOf(["silent", "reply"], v["inline"])
      if v["inline"] != nil && (action != "voiceCheck" || inline == nil) { return nil }
      var sample: Data?
      if v["sample"] != nil {
        guard inline != "silent" else { return nil }
        guard action == "voiceCheck", let encoded = v["sample"] as? String,
              encoded.utf8.count <= 256 * 1024, !encoded.isEmpty,
              let decoded = Data(base64Encoded: encoded), !decoded.isEmpty else { return nil }
        sample = decoded
      }
      if action == "check" { return v["name"] == nil ? make(.permissions(action: action, name: nil)) : nil }
      guard let name = J.oneOf(AgentWire.permissionNames, v["name"]).flatMap(AgentPermission.init(rawValue:)),
            action != "voiceCheck" || name == .microphone,
            action != "reveal" || name.canReveal else { return nil }
      return make(.permissions(action: action, name: name, sample: sample, inline: inline))
    case "start":
      guard J.keys(v, ["id", "op", "mode", "speak", "recipients"]),
            let mode = J.oneOf(AgentWire.modes, v["mode"]).flatMap(AgentMode.init(rawValue:)),
            let speak = J.bool(v["speak"]), let recipients = recipients(v["recipients"]), !recipients.isEmpty
      else { return nil }
      return make(.start(mode: mode, speak: speak, recipients: recipients))
    case "observe":
      guard J.keys(v, ["id", "op", "elements"], ["yield"]), let elements = J.bool(v["elements"]),
            J.optional(v["yield"], { J.oneOf(AgentYield.allCases.map(\.rawValue), $0) != nil }) else { return nil }
      return make(.observe(elements: elements, yield: (v["yield"] as? String).flatMap(AgentYield.init(rawValue:))))
    case "act":
      guard J.keys(v, ["id", "op", "obs", "command", "dryRun"], ["actId", "focusObs"]), let obs = obsID(v["obs"]),
            let command = AgentCommand.read(v["command"]), let dryRun = J.bool(v["dryRun"]),
            J.optional(v["actId"], { obsID($0) != nil }), J.optional(v["focusObs"], { obsID($0) != nil })
      else { return nil }
      return make(.act(obs: obs, command: command, dryRun: dryRun, actId: obsID(v["actId"]),
                       focusObs: obsID(v["focusObs"])))
    case "waitChange":
      guard J.keys(v, ["id", "op", "after", "timeoutMs"]), let after = J.num(v["after"], 0, AgentWire.maxT),
            let timeout = J.int(v["timeoutMs"], 0, 10_000) else { return nil }
      return make(.waitChange(after: after, timeoutMs: timeout))
    case "fly":
      guard J.keys(v, ["id", "op", "obs", "x", "y"], ["label"]), let obs = obsID(v["obs"]),
            let x = coord(v["x"]), let y = coord(v["y"]),
            J.optional(v["label"], { J.label($0, AgentWire.maxInkLabel) != nil }) else { return nil }
      return make(.fly(obs: obs, x: x, y: y, label: v["label"] as? String))
    case "ink":
      let target = J.int(v["target"], 1, AgentWire.maxElements)
      guard let obs = obsID(v["obs"]), v["target"] == nil || (target != nil && v["shape"] as? String == "point"),
            let ink = AgentInk.read(v, extra: ["id", "op", "obs"] + (target == nil ? [] : ["target"])) else { return nil }
      return make(.ink(obs: obs, ink: ink, target: target))
    case "confirm":
      guard J.keys(v, ["id", "op", "obs", "text", "seconds"], ["x", "y", "action"]), let obs = obsID(v["obs"]),
            let text = J.label(v["text"], 200), let seconds = J.int(v["seconds"], 3, 30),
            J.optional(v["x"], { coord($0) != nil }), J.optional(v["y"], { coord($0) != nil }),
            (v["x"] == nil) == (v["y"] == nil), J.optional(v["action"], { AgentCommand.read($0) != nil })
      else { return nil }
      return make(.confirm(obs: obs, text: text, seconds: seconds, x: coord(v["x"]), y: coord(v["y"]),
                           action: AgentCommand.read(v["action"])))
    case "handoff":
      guard J.keys(v, ["id", "op", "text", "destination"]),
            let text = J.prose(v["text"], AgentWire.maxHandoffText),
            let destination = J.label(v["destination"], 100) else { return nil }
      return make(.handoff(text: text, destination: destination))
    case "say":
      guard J.keys(v, ["id", "op", "text", "speak"]), let text = J.label(v["text"], AgentWire.maxSayText),
            let speak = J.bool(v["speak"]) else { return nil }
      return make(.say(text: text, speak: speak))
    case "state":
      guard J.keys(v, ["id", "op", "state"], ["label", "transcript", "recipient"]),
            let state = J.oneOf(AgentWire.states, v["state"]),
            J.optional(v["label"], { J.label($0, 120) != nil }),
            J.optional(v["transcript"], { J.label($0, AgentWire.maxText, allowEmpty: true) != nil }),
            J.optional(v["recipient"], { J.label($0, 100) != nil }) else { return nil }
      return make(.state(state: state, label: v["label"] as? String, transcript: v["transcript"] as? String,
                         recipient: v["recipient"] as? String))
    case "cancel":
      guard J.keys(v, ["id", "op", "generation"]), let generation = J.int(v["generation"], 0, AgentWire.maxID)
      else { return nil }
      return make(.cancel(generation: generation))
    default:
      return nil
    }
  }
}

/// Mirror of the reply and event readers in protocol.ts. The helper checks its own output with it.
enum AgentMessages {
  typealias J = AgentJSON

  static func permissions(_ value: Any?) -> Bool {
    guard let map = value as? AgentJSONObject, J.keys(map, AgentWire.permissionNames) else { return false }
    return AgentWire.permissionNames.allSatisfy { J.oneOf(AgentWire.permissionStates, map[$0]) != nil }
  }

  static func point(_ value: Any?) -> Bool {
    guard let p = value as? AgentJSONObject else { return false }
    return J.keys(p, ["x", "y"]) && J.int(p["x"], -100_000, 100_000) != nil
      && J.int(p["y"], -100_000, 100_000) != nil
  }

  static func element(_ value: Any?) -> Int? {
    guard let e = value as? AgentJSONObject, J.keys(e, ["n", "role", "name", "x", "y", "w", "h"]),
          let n = J.int(e["n"], 1, AgentWire.maxElements), J.label(e["role"], AgentWire.maxRole) != nil,
          J.label(e["name"], AgentWire.maxElementName, allowEmpty: true) != nil,
          J.int(e["x"], -100_000, 100_000) != nil, J.int(e["y"], -100_000, 100_000) != nil,
          J.int(e["w"], 0, 100_000) != nil, J.int(e["h"], 0, 100_000) != nil else { return nil }
    return n
  }

  static func elements(_ value: Any?) -> Bool {
    guard let list = value as? [Any], list.count <= AgentWire.maxElements else { return false }
    var seen = Set<Int>()
    for item in list {
      guard let n = element(item), seen.insert(n).inserted else { return false }
    }
    return true
  }

  static func base64(_ value: Any?) -> Bool {
    guard let text = value as? String, text.utf16.count <= AgentWire.maxFrameBase64 else { return false }
    var bytes = Array(text.utf8)
    guard !bytes.isEmpty else { return false }
    var pad = 0
    while bytes.last == UInt8(ascii: "="), pad < 2 {
      bytes.removeLast()
      pad += 1
    }
    guard !bytes.isEmpty else { return false }
    return bytes.allSatisfy { byte in
      (65...90).contains(byte) || (97...122).contains(byte) || (48...57).contains(byte) || byte == 43 || byte == 47
    }
  }

  static func observe(_ v: AgentJSONObject) -> Bool {
    if v["withheld"] != nil {
      return J.keys(v, ["id", "op", "withheld"]) && J.oneOf(AgentWire.withheld, v["withheld"]) != nil
    }
    guard J.keys(v, ["id", "op", "obs", "frame", "t", "cursor", "app", "window", "focused", "elements"],
                 ["controlsComplete", "ageMs", "visibleWindows", "focusOnOtherDisplay", "yieldedFrom"]),
          J.optional(v["yieldedFrom"], { J.label($0, 200) != nil }),
          J.optional(v["visibleWindows"], { value in
            guard let ids = value as? [Any], ids.count <= 64 else { return false }
            return ids.allSatisfy { J.int($0, 0, 4_294_967_295) != nil }
          }),
          J.optional(v["ageMs"], { J.int($0, 0, 600_000) != nil }),
          v["focusOnOtherDisplay"] == nil || J.bool(v["focusOnOtherDisplay"]) != nil,
          v["controlsComplete"] == nil || J.bool(v["controlsComplete"]) != nil,
          AgentRequest.obsID(v["obs"]) != nil, let frame = v["frame"] as? AgentJSONObject,
          J.keys(frame, ["jpeg", "width", "height"]), base64(frame["jpeg"]),
          J.int(frame["width"], 1, AgentWire.maxFrameEdge) != nil,
          J.int(frame["height"], 1, AgentWire.maxFrameEdge) != nil,
          J.num(v["t"], 0, AgentWire.maxT) != nil,
          v["cursor"] is NSNull || point(v["cursor"]),
          let app = v["app"] as? AgentJSONObject, J.keys(app, ["name", "bundleId", "pid"]),
          J.label(app["name"], 200, allowEmpty: true) != nil, J.label(app["bundleId"], 255, allowEmpty: true) != nil,
          J.int(app["pid"], 0, AgentWire.maxID) != nil else { return false }
    if !(v["window"] is NSNull) {
      guard let window = v["window"] as? AgentJSONObject, J.keys(window, ["id", "title"]),
            J.int(window["id"], 0, 4_294_967_295) != nil, J.label(window["title"], 200, allowEmpty: true) != nil
      else { return false }
    }
    if !(v["focused"] is NSNull) {
      guard let focused = v["focused"] as? AgentJSONObject,
            J.keys(focused, ["role", "name", "isTextField", "isSecure"]),
            J.label(focused["role"], AgentWire.maxRole) != nil,
            let name = J.label(focused["name"], AgentWire.maxElementName, allowEmpty: true),
            J.bool(focused["isTextField"]) != nil, let secure = J.bool(focused["isSecure"]),
            !secure || name.isEmpty else { return false }
    }
    return elements(v["elements"])
  }

  static func reply(_ v: AgentJSONObject) -> Bool {
    guard J.int(v["id"], 1, AgentWire.maxID) != nil else { return false }
    if v["error"] != nil {
      return J.keys(v, ["id", "op", "error"]) && J.oneOf(AgentWire.ops, v["op"]) != nil
        && v["op"] as? String != "state" && J.oneOf(AgentWire.helperErrors, v["error"]) != nil
    }
    switch v["op"] as? String {
    case "hello":
      guard J.keys(v, ["id", "op", "version", "capabilities", "permissions"]),
            J.int(v["version"], 1, AgentWire.maxID) != nil, let list = v["capabilities"] as? [Any] else { return false }
      let names = list.compactMap { J.oneOf(AgentWire.capabilities, $0) }
      return names.count == list.count && Set(names).count == names.count && permissions(v["permissions"])
    case "permissions": return J.keys(v, ["id", "op", "permissions"]) && permissions(v["permissions"])
    case "start": return J.keys(v, ["id", "op", "started"]) && J.bool(v["started"]) != nil
    case "observe": return observe(v)
    case "act":
      // `postT` and `ackT`: when the first event posted and when the tap saw the last one pass.
      return J.keys(v, ["id", "op", "outcome", "t"], ["reason", "postT", "ackT", "effectT", "focusedTarget", "opened"])
        && J.oneOf(AgentWire.actOutcomes, v["outcome"]) != nil
        && J.num(v["t"], 0, AgentWire.maxT) != nil && J.optional(v["reason"], { reason($0) })
        && J.optional(v["effectT"], { J.num($0, 0, AgentWire.maxT) != nil })
        && J.optional(v["focusedTarget"], { J.bool($0) == true && v["outcome"] as? String == "done" })
        && J.optional(v["opened"], { raw in
          guard let app = raw as? AgentJSONObject else { return false }
          return v["outcome"] as? String == "done" && J.keys(app, ["bundleId", "pid"])
            && J.label(app["bundleId"], 255) != nil && J.int(app["pid"], 1, AgentWire.maxID) != nil
        })
        && J.optional(v["postT"], { J.num($0, 0, AgentWire.maxT) != nil })
        && J.optional(v["ackT"], { J.num($0, 0, AgentWire.maxT) != nil })
    case "waitChange":
      // `lost`: the frames the wait compared with were dropped, so `changed` false proves nothing.
      return J.keys(v, ["id", "op", "changed", "t"], ["lost", "atTarget", "clickedTarget"])
        && J.bool(v["changed"]) != nil && J.optional(v["clickedTarget"], { J.bool($0) != nil })
        && J.num(v["t"], 0, AgentWire.maxT) != nil && J.optional(v["lost"], { J.bool($0) == true })
        && !(v["lost"] != nil && J.bool(v["changed"]) == true)
        && J.optional(v["atTarget"], { J.bool($0) == true && J.bool(v["changed"]) == true })
    case "fly": return J.keys(v, ["id", "op", "landed"]) && J.bool(v["landed"]) != nil
    case "ink": return J.keys(v, ["id", "op", "drawn", "t"]) && J.bool(v["drawn"]) != nil && J.num(v["t"], 0, AgentWire.maxT) != nil
    case "confirm": return J.keys(v, ["id", "op", "answer"]) && J.oneOf(AgentWire.confirmAnswers, v["answer"]) != nil
    case "handoff":
      guard J.keys(v, ["id", "op", "answer", "text"]), let answer = J.oneOf(AgentWire.handoffAnswers, v["answer"])
      else { return false }
      return answer == "send" ? J.prose(v["text"], AgentWire.maxHandoffText) != nil
        : J.text(v["text"], AgentWire.maxHandoffText, allowEmpty: true) != nil
    case "say": return J.keys(v, ["id", "op", "spoken", "t"]) && J.bool(v["spoken"]) != nil && J.num(v["t"], 0, AgentWire.maxT) != nil
    case "cancel":
      // `held`: what may still be down when `released` is false, as a stop event names it.
      return J.keys(v, ["id", "op", "stopped", "released"], ["held"]) && J.bool(v["stopped"]) != nil
        && J.bool(v["released"]) != nil && J.optional(v["held"], { heldList($0) })
        && !(v["held"] != nil && J.bool(v["released"]) == true)
    default: return false
    }
  }

  /// Held input as a stop names it: at most 16 of `key:<code>` or `button:left|right|middle`.
  static func heldList(_ value: Any?) -> Bool {
    guard let list = value as? [Any], list.count <= 16 else { return false }
    return list.allSatisfy { item in
      guard let text = item as? String else { return false }
      if text.hasPrefix("key:"), let code = Int(text.dropFirst(4)), (0...255).contains(code),
         String(code) == text.dropFirst(4) { return true }
      return ["button:left", "button:right", "button:middle"].contains(text)
    }
  }

  /// A machine reason: lower snake case, never free text.
  static func reason(_ value: Any?) -> Bool {
    guard let text = value as? String, let first = text.unicodeScalars.first, (1...40).contains(text.utf8.count),
          ("a"..."z").contains(first) else { return false }
    return text.unicodeScalars.allSatisfy { ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "_" }
  }

  static func event(_ v: AgentJSONObject) -> Bool {
    switch v["event"] as? String {
    case "practice":
      return J.keys(v, ["event", "signal"]) &&
        (J.int(v["signal"], 0, 100) != nil ||
          J.oneOf(["listening", "recognizing", "heard", "day", "sunset", "night", "missed", "unavailable", "playbackFailed"], v["signal"]) != nil)
    case "finishDictation":
      return J.keys(v, ["event", "utterance"]) && J.int(v["utterance"], 1, AgentWire.maxID) != nil
    case "partial", "final":
      // Only a final says how long ago speech ended, on the helper's monotonic clock.
      let optional = v["event"] as? String == "final" ? ["audioEndMsAgo"] : []
      return J.keys(v, ["event", "utterance", "revision", "text"], optional)
        && (v["audioEndMsAgo"] == nil || J.int(v["audioEndMsAgo"], 0, 60_000) != nil)
        && J.int(v["utterance"], 1, AgentWire.maxID) != nil
        && J.int(v["revision"], 1, AgentWire.maxID) != nil
        && J.label(v["text"], AgentWire.maxText, allowEmpty: true) != nil
    case "typed":
      guard J.keys(v, ["event", "text"]), let text = J.label(v["text"], AgentWire.maxText) else { return false }
      return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    case "speaking", "mute": return J.keys(v, ["event", "on"]) && J.bool(v["on"]) != nil
    case "mode": return J.keys(v, ["event", "mode"]) && J.oneOf(AgentWire.modes, v["mode"]) != nil
    case "permissions": return J.keys(v, ["event", "permissions"]) && permissions(v["permissions"])
    case "takeover", "idle": return J.keys(v, ["event"])
    case "stop":
      // `held`: what may still be down when `released` is false, so the desktop keeps control blocked.
      return J.keys(v, ["event", "reason"], ["released", "held"]) && J.oneOf(AgentWire.stopReasons, v["reason"]) != nil
        && J.optional(v["released"], { J.bool($0) != nil }) && J.optional(v["held"], { heldList($0) })
    default: return false
    }
  }
}

// MARK: - Stop latch and channel

/// Checked before every posted event. Tripping only sets the flag; the ledger releases separately.
final class AgentStopLatch {
  static let shared = AgentStopLatch()
  private let lock = NSLock()
  private var value: String?

  var reason: String? {
    lock.lock()
    defer { lock.unlock() }
    return value
  }

  var tripped: Bool { reason != nil }

  /// True only for the first trip; later reasons are ignored.
  @discardableResult func trip(_ reason: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard value == nil else { return false }
    value = reason
    return true
  }
}

/// Splits a byte stream into newline-terminated records. A record over the cap is dropped whole.
struct AgentLineSplitter {
  let cap: Int
  private var pending = Data()
  private var discarding = false
  private(set) var dropped = 0

  init(cap: Int = AgentWire.maxRecordBytes) { self.cap = cap }

  mutating func push(_ bytes: Data) -> [Data] {
    var lines: [Data] = []
    var start = bytes.startIndex
    while let end = bytes[start...].firstIndex(of: 10) {
      let piece = bytes[start..<end]
      if discarding {
        discarding = false
      } else if pending.count + piece.count + 1 <= cap {
        pending.append(piece)
        lines.append(pending)
      } else {
        dropped += 1
      }
      pending = Data()
      start = bytes.index(after: end)
    }
    let rest = bytes[start...]
    if !discarding {
      if pending.count + rest.count + 1 > cap {
        pending = Data()
        discarding = true
        dropped += 1
      } else {
        pending.append(rest)
      }
    }
    return lines
  }
}

/// fd 3: a reader thread and a serial writer that survives short writes and EAGAIN.
final class AgentChannel {
  let descriptor: Int32
  private let writes = DispatchQueue(label: "persi.agent.pipe.write", qos: .userInitiated)
  private var broken = false
  var onLine: ((String) -> Void)?
  var onClosed: (() -> Void)?
  var giveUp: () -> Bool = { AgentStopLatch.shared.tripped }

  init(descriptor: Int32) {
    self.descriptor = descriptor
    var yes: Int32 = 1
    _ = setsockopt(descriptor, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
  }

  func startReading() {
    let thread = Thread { [self] in
      var splitter = AgentLineSplitter()
      var buffer = [UInt8](repeating: 0, count: 64 * 1024)
      while true {
        let count = Darwin.read(descriptor, &buffer, buffer.count)
        if count > 0 {
          for line in splitter.push(Data(buffer[0..<count])) {
            if let text = String(data: line, encoding: .utf8) { onLine?(text) }
          }
          continue
        }
        if count < 0 && errno == EINTR { continue }
        if count < 0 && (errno == EAGAIN || errno == EWOULDBLOCK) {
          var wait = pollfd(fd: descriptor, events: Int16(POLLIN), revents: 0)
          _ = poll(&wait, 1, -1)
          continue
        }
        onClosed?()
        return
      }
    }
    thread.name = "persi.agent.pipe.read"
    thread.qualityOfService = .userInitiated
    thread.start()
  }

  func send(_ record: Data) {
    writes.async { [self] in
      guard !broken else { return }
      if !Self.writeAll(descriptor, record, giveUp: giveUp) {
        broken = true
        DispatchQueue.global().async { [weak self] in self?.onClosed?() }
      }
    }
  }

  /// Waits for every queued record to be written or abandoned.
  @discardableResult func flush(timeout: TimeInterval) -> Bool {
    let done = DispatchSemaphore(value: 0)
    writes.async { done.signal() }
    return done.wait(timeout: .now() + timeout) == .success
  }

  static func writeAll(_ descriptor: Int32, _ data: Data, giveUp: () -> Bool) -> Bool {
    data.withUnsafeBytes { raw -> Bool in
      guard let base = raw.baseAddress else { return true }
      var offset = 0
      var stalled = 0
      while offset < raw.count {
        let written = Darwin.write(descriptor, base + offset, raw.count - offset)
        if written > 0 {
          offset += written
          stalled = 0
          continue
        }
        if written < 0 && errno == EINTR { continue }
        guard written < 0 && (errno == EAGAIN || errno == EWOULDBLOCK) else { return false }
        var wait = pollfd(fd: descriptor, events: Int16(POLLOUT), revents: 0)
        let ready = poll(&wait, 1, 1000)
        if ready < 0 && errno != EINTR { return false }
        if wait.revents & Int16(POLLERR | POLLNVAL) != 0 { return false }
        if ready == 0 {
          stalled += 1
          // A stopped session stops waiting for a reader that no longer drains.
          if giveUp() && stalled >= 2 { return false }
        }
      }
      return true
    }
  }
}

// MARK: - Entry

enum AgentStopReport {
  /// What may still be down, for the stop event, at most 16 entries.
  static func held(_ entries: [AgentInputLedger.Entry]) -> [String] { Array(entries.map(\.label).prefix(16)) }

  /// The cancel reply from one release pass: released only when nothing stayed down, and then the
  /// known keys and buttons that did, so the desktop can name them (round 3, H3).
  static func cancelReply(kept: [AgentInputLedger.Entry]) -> AgentJSONObject {
    var body: AgentJSONObject = ["stopped": true, "released": kept.isEmpty]
    if !kept.isEmpty { body["held"] = held(kept) }
    return body
  }
}

enum LiveAgentEntry {
  private static var keep: [AnyObject] = []

  /// Stop locally, release every key and button this helper pressed, try to say why, then exit.
  static func emergencyExit(_ reason: String, channel: AgentChannel?) -> Never {
    let first = AgentStopLatch.shared.trip(reason)
    // One chance: try a few times, and tell the desktop when a key or button may still be down.
    let released = AgentInputLedger.shared.releaseAll(tries: 3, pause: 0.02)
    var stop: AgentJSONObject = ["event": "stop", "reason": reason, "released": released]
    if !released { stop["held"] = AgentStopReport.held(AgentInputLedger.shared.holding) }
    if first, let channel, let record = AgentWire.encode(stop) {
      channel.send(record)
      channel.flush(timeout: 0.3)
    }
    _exit(0)
  }

  static func run() -> Never {
    guard ProcessInfo.processInfo.environment["PERSI_AGENT_PIPE"] == "3", fcntl(3, F_GETFD) != -1 else { _exit(2) }
    guard #available(macOS 14, *) else { _exit(3) }
    signal(SIGPIPE, SIG_IGN)
    let channel = AgentChannel(descriptor: 3)
    // stdin is the liveness pipe, as in Live Control. EOF releases input before exiting.
    let liveness = Thread {
      var byte: UInt8 = 0
      while read(STDIN_FILENO, &byte, 1) < 0 && errno == EINTR {}
      emergencyExit("pipe_closed", channel: channel)
    }
    liveness.start()
    for number in [SIGTERM, SIGINT, SIGHUP] {
      signal(number, SIG_IGN)
      let source = DispatchSource.makeSignalSource(signal: number, queue: .global(qos: .userInteractive))
      source.setEventHandler { emergencyExit("quit", channel: channel) }
      source.resume()
      keep.append(source as AnyObject)
    }
    MainActor.assumeIsolated {
      let app = NSApplication.shared
      app.setActivationPolicy(.accessory)
      let controller = AgentController(channel: channel)
      controller.begin()
      withExtendedLifetime(controller) { app.run() }
    }
    _exit(0)
  }
}

// MARK: - Controller

/// What the helper knows about the element that should have keyboard focus.
enum AgentFocusBinding: Equatable {
  /// The exact element: the observed focus, or one this helper focused itself since.
  case bound(matches: Bool)
  /// An earlier step may have moved focus somewhere the helper cannot name.
  case unknown
}

/// How focus may have moved after an act on an observation.
enum AgentFocusUpdate: Equatable {
  case keep
  case unknown
  case element(Int)
}

/// Pure rules the controller applies before any effect; AgentTests covers them.
enum AgentRules {
  static func canResumeInput(requestEpoch: Int, inputEpoch: Int, idle: Bool, released: Bool) -> Bool {
    requestEpoch > inputEpoch && idle && released
  }

  /// Match the desktop's focus keys and shortcut modifiers. Shift alone types a letter.
  static let focusKeys: Set<String> = ["tab", "return", "enter", "space", "escape", "cmd", "ctrl", "alt", "fn"]

  /// Whether a key press or typed text may go to the focus as it is now: nil to post, "stale"
  /// when it is not the element the desktop judged, or a refusal. Read on the input queue.
  static func keyFocus(typing: Bool, keys: [String], focus: AgentFocusFacts?, pid: pid_t, terminalHost: Bool,
                       binding: AgentFocusBinding) -> String? {
    guard let focus else { return terminalHost ? "terminal" : "stale" }
    if focus.pid != pid { return "stale" }
    if focus.secure { return "secure_field" }
    if terminalHost && AgentPolicy.isTerminalElement(role: focus.role, name: focus.name) { return "terminal" }
    // Round 2, C2: keys and text go only to the focus the desktop judged. When an earlier step may
    // have moved focus somewhere unnamed, nothing is posted until a new look names it.
    guard binding == .bound(matches: true) else { return "stale" }
    if typing { return focus.editable ? nil : "not_editable" }
    return nil
  }

  /// An editable combo can focus its own named text subfield for insertion. A key
  /// or a different editor cannot inherit the combo's assessment.
  static func sameFacts(now: AgentFocusFacts, assessed: (role: String, name: String)?, exact: Bool) -> Bool {
    guard let assessed, now.name == assessed.name else { return false }
    if exact { return now.role == assessed.role }
    return assessed.role == "AXComboBox" && now.role == "AXTextField" && now.editable && !now.name.isEmpty
  }

  /// Only a completed full observation with no intervening input starts a
  /// new plan. A short recheck must not replace the plan's focus identity.
  static func renewFocus(elements: Bool, observedActs: Int, posted: Int) -> Bool {
    elements && observedActs >= 0 && observedActs == posted
  }

  static func matchesFocus(now: AgentFocusFacts, role: String, name: String, exact: Bool,
                           nested: Bool, window: UInt32?, actualWindow: UInt32?) -> Bool {
    guard !now.secure, sameFocus(exact: exact, nested: nested, role: now.role),
          sameFacts(now: now, assessed: (role, name), exact: exact) else { return false }
    return exact || (window != nil && actualWindow == window)
  }

  /// Words that name a credential field, as safetyRules.ts `CREDENTIAL_FIELD` lists them.
  static let credentialWords = ["password", "passcode", "passphrase", "pin", "card number", "credit card",
                                "debit card", "cvv", "cvc", "security code",
    "one-time code", "one time code", "one-time password", "one time password",
    "one-time passcode", "one time passcode", "verification code", "otp",
    "2fa", "mfa", "authenticator code", "authentication code", "auth code",
    "two factor code", "2 factor code", "sms code", "text message code", "sign in code",
    "signin code", "login code", "log in code", "confirmation code"]
  private static let credentialPattern = try! NSRegularExpression(
    pattern: "\\b(?:" + credentialWords.map { NSRegularExpression.escapedPattern(for: $0) }.joined(separator: "|")
      + ")\\b", options: [.caseInsensitive])

  static func isCredentialName(_ name: String) -> Bool {
    let label = name.precomposedStringWithCompatibilityMapping
      .replacingOccurrences(of: #"[\p{Pd}\s−]+"#, with: " ", options: .regularExpression)
    return credentialPattern.firstMatch(in: label, range: NSRange(label.startIndex..., in: label)) != nil
  }

  static func isPaste(_ keys: [String]) -> Bool { keys.contains("cmd") && keys.contains("v") }

  /// Cmd or Ctrl chords that only select or move the caret, as safetyRules.ts `CARET_CHORDS`.
  static let caretChords: Set<String> = ["cmd+a", "ctrl+a", "ctrl+e", "ctrl+b", "ctrl+f", "ctrl+n", "ctrl+p"]

  /// Round 3, C5: a chord whose text nobody can review: a paste, or any Cmd or Ctrl chord on a
  /// character key outside the caret moves (a yank with Ctrl+Y, an undo, a redo).
  static func insertsUnseen(_ keys: [String]) -> Bool {
    if isPaste(keys) { return true }
    guard let modifier = keys.contains("cmd") ? "cmd" : keys.contains("ctrl") ? "ctrl" : nil else { return false }
    let main = keys.filter { AgentKeys.modifiers[$0] == nil }
    guard main.count == 1, let key = main.first, key.count == 1 else { return false }
    return keys.count != 2 || !caretChords.contains(modifier + "+" + key)
  }

  /// Round 3, C5: a click on a Paste control while a credential field has focus puts in text
  /// nobody can review, as a Cmd+V would.
  static func isPasteControl(_ names: [String]) -> Bool {
    names.contains { $0.range(of: "\\bpaste\\b", options: [.regularExpression, .caseInsensitive]) != nil }
  }

  static func pasteClickRefusal(focusName: String?, focusSecure: Bool, controlNames: [String]) -> String? {
    guard isPasteControl(controlNames) else { return nil }
    if focusSecure { return "credential_paste" }
    guard let focusName else { return "unknown_target" }
    return isCredentialName(focusName) ? "credential_paste" : nil
  }

  /// Whether a gesture puts characters into a field: typed text, a paste, or a lone key that types
  /// a character (a digit, a letter, Space), with or without Shift or Option.
  static func producesText(typing: Bool, keys: [String]) -> Bool {
    if typing || isPaste(keys) { return true }
    if keys.contains("cmd") || keys.contains("ctrl") { return false }
    let main = keys.filter { AgentKeys.modifiers[$0] == nil }
    guard main.count == 1, let key = main.first else { return false }
    return key == "space" || key.count == 1
  }

  /// Round 2, C5: every gesture that puts characters into a credential field needs the person's
  /// approval for that exact step, and a paste there is refused outright: nobody can review it.
  static func credentialGate(typing: Bool, keys: [String], names: [String], approved: Bool) -> String? {
    guard names.contains(where: isCredentialName) else { return nil }
    if !typing && insertsUnseen(keys) { return "credential_paste" }
    guard producesText(typing: typing, keys: keys) || keys.contains("return") || keys.contains("enter") else { return nil }
    return approved ? nil : "credential_field"
  }

  /// Round 2, C1 and H12: a pointer act at a pixel. The path from the hit to its window must be
  /// readable (unknown refuses a click or scroll) and free of secure fields. With a judged element,
  /// the control that would handle the click must be that element: never a control inside it, and
  /// never a control above it, except an unnamed pressable container (or one named as the label)
  /// whose click the judged label describes. With none, a click never lands on anything pressable.
  /// Check the whole path even when the leaf inherits a press from its parent.
  static func pointerHit(_ chain: [AgentHitFacts]?, click: Bool, scroll: Bool, listed: Bool,
                         targetName: String) -> String? {
    guard let chain else { return click || scroll ? "unknown_target" : nil }
    if (click || scroll) && chain.contains(where: \.secure) { return "secure_field" }
    guard listed else { return click && chain.contains(where: \.pressable) ? "stale_target" : nil }
    guard let target = chain.firstIndex(where: \.isTarget) else { return "stale_target" }
    guard click else { return nil }
    if chain[target].pressable && chain[target].name != targetName { return "stale_target" }
    return unjudgedPath(chain, target: target, targetName: targetName) ? "unjudged_control" : nil
  }

  /// Web controls can expose AXPress on their own text label. Admit that label only
  /// when it identifies the same control and every enclosing press is accounted for.
  static func unjudgedPath(_ chain: [AgentHitFacts], target: Int, targetName: String,
                           directPress: Bool = false) -> Bool {
    let directControl = directPress && chain[target].roleControl && !targetName.isEmpty
    for child in chain[..<target] where child.pressable {
      // AXPress goes to the parent itself. Pixel delivery still checks the
      // actual hit, and a distinct child control is never decorative.
      let decoration = directControl && !child.roleControl && (child.icon || child.staticLabel)
      // A direct AXPress on a verified parent can land over a glyph or
      // one part of that same label. A different handler is still refused.
      let closeGlyph = ["×", "✕", "✖"].contains(child.name) && ["close", "close window", "dismiss"].contains(targetName.lowercased())
      let settingsGlyph = child.name.lowercased() == "gear" && targetName.lowercased() == "settings"
      let component = chain[target].components.contains(child.name) ||
        targetName.split(whereSeparator: { $0.isWhitespace }).contains(Substring(child.name))
      let inherited = decoration && (child.name.isEmpty || closeGlyph || settingsGlyph || component)
      guard (child.staticLabel || decoration), chain[target].roleControl, !targetName.isEmpty,
            child.name == targetName || inherited else { return true }
    }
    return chain[(target + 1)...].contains { above in
      if directControl && above.tab { return false }
      return above.pressable && (above.roleControl || !(above.name.isEmpty || above.name == targetName))
    }
  }

  /// Round 3, H1: whether event typing may send its next run. The runs before passed the tap,
  /// focus is still the bound field, and the field grew by every unit typed (a field that moved
  /// focus after four digits holds four, not sixteen). Only plain text can continue if the
  /// same editor reports no length at either end.
  static func mayContinueTyping(acked: Bool, sameFocus: Bool, before: Int?, now: Int?, typed: Int,
                                plain: Bool = false) -> Bool {
    guard acked, sameFocus else { return false }
    guard let before, let now else { return plain && before == nil && now == nil }
    // Some event-only editors expose a permanently empty AXValue. A
    // confirmed plain run can continue in that exact editor. A Return or
    // any nonzero short update still needs complete, measured growth.
    return (plain && before == 0 && now == 0) || now - before >= typed
  }

  /// Round 2, C1: a click that an element act falls back to lands on the judged element itself,
  /// never on a control nested inside it (a Send button inside a message field), and never into
  /// a secure field or along a path that cannot be read.
  /// Round 3, C1: and never on a label whose click a pressable ancestor nobody judged handles.
  static func elementClickPath(_ chain: [AgentHitFacts]?, targetName: String = "",
                               directPress: Bool = false) -> String? {
    guard let chain else { return "unknown_target" }
    if chain.contains(where: \.secure) { return "secure_field" }
    guard let target = chain.firstIndex(where: \.isTarget) else { return "stale_target" }
    if chain[target].pressable && chain[target].name != targetName { return "stale_target" }
    return unjudgedPath(chain, target: target, targetName: targetName, directPress: directPress)
      ? "unjudged_control" : nil
  }

  /// Whether the focus now is the element bound before. Nesting counts only for fields (a field
  /// inside its combo box); a control inside a focused container is never the container.
  static func sameFocus(exact: Bool, nested: Bool, role: String) -> Bool {
    exact || (nested && LiveElements.textRoles.contains(role))
  }

  /// How an element act may be delivered, or why it is refused. A non-editable target never
  /// takes text, and focusing a control never degrades into clicking it.
  static func elementDelivery(_ command: AgentCommand, role: String, subrole: String?, canPress: Bool,
                              canFocus: Bool, canInsert: Bool) -> (delivery: String?, refusal: String?) {
    let editable = LiveElements.isEditable(role: role, subrole: subrole)
    switch command {
    case .pressElement: return (canPress ? "ax_press" : "events", nil)
    case .focusElement:
      if canFocus { return ("ax_focus", nil) }
      return editable ? ("events", nil) : (nil, "not_focusable")
    case .typeElement(_, let text):
      guard editable else { return (nil, "not_editable") }
      if canFocus && canInsert { return ("ax_insert", nil) }
      return typedText(text, events: true).map { (nil, $0) } ?? ("events", nil)
    default: return (nil, "bad_request")
    }
  }

  /// The waitChange reply. A lost comparison is never reported as "no change": it says `lost`, so
  /// the desktop looks again instead of treating the step as without effect (R3-1).
  static func waitChangeReply(_ change: FrameStore.Change, t: Double) -> AgentJSONObject {
    switch change {
    case .changed(let at): return ["changed": true, "t": at]
    case .atTarget(let at): return ["changed": true, "t": at, "atTarget": true]
    case .pending: return ["changed": false, "t": t]
    case .lost: return ["changed": false, "t": t, "lost": true]
    }
  }

  /// Text posted as key events: a Tab moves focus to a field nobody judged, so it is refused.
  static func typedText(_ text: String, events: Bool) -> String? {
    events && text.contains("\t") ? "focus_key_in_text" : nil
  }

  /// How focus may have moved after an act with this outcome.
  static func nextFocus(_ command: AgentCommand, outcome: String) -> AgentFocusUpdate {
    if outcome == "refused" || outcome == "stale_target" { return .keep }
    switch command {
    case .typeElement(let n, _), .focusElement(let n): return outcome == "done" ? .element(n) : .unknown
    case .click, .pressElement, .open, .visit, .arrange: return .unknown
    case .press(let keys):
      guard outcome == "done" else { return .unknown }
      // A caret move or Select All still targets the same editor. For Find,
      // Open Location and other shortcuts, bind the next input to a new look.
      if caretChords.contains(keys.joined(separator: "+")) { return .keep }
      return keys.contains(where: focusKeys.contains) ? .unknown : .keep
    case .type(let text): return outcome == "done" && !text.contains(where: { $0 == "\n" || $0 == "\r\n" || $0 == "\t" })
      ? .keep : .unknown
    default: return .keep
    }
  }

  /// The listed element under frame pixel (x, y), as the desktop picks it: half-open rectangles
  /// of whole pixels, the smallest one wins.
  static func elementAt(_ rects: [CGRect], x: Int, y: Int) -> Int? {
    var best: Int?
    for (index, rect) in rects.enumerated() {
      let px = Int(rect.minX)
      let py = Int(rect.minY)
      guard x >= px, y >= py, x < px + Int(rect.width), y < py + Int(rect.height) else { continue }
      if let current = best, rects[current].width * rects[current].height <= rect.width * rect.height { continue }
      best = index
    }
    return best
  }

  /// Where an element act lands: the centre of the part of it on the observed display.
  static func pressPoint(frame: CGRect, display: CGRect) -> CGPoint? {
    let visible = frame.intersection(display)
    guard !visible.isNull, visible.width >= 1, visible.height >= 1 else { return nil }
    return CGPoint(x: visible.midX, y: visible.midY)
  }

  /// How long ago speech ended, in whole ms on the uptime clock; nil when unknown or over a minute.
  static func audioEndMsAgo(spokeUntil: Double?, now: Double) -> Int? {
    guard let spokeUntil, spokeUntil.isFinite, now.isFinite else { return nil }
    let ms = max(0, ((now - spokeUntil) * 1000).rounded())
    return ms <= 60_000 ? Int(ms) : nil
  }

  /// A hand-off text exactly as the person left it, or nil when it is empty, longer than the wire
  /// allows or holds a character the wire would drop. Never cut or rewritten: a change could drop
  /// the restriction at its end or join two words the person kept apart (round 2, M1).
  static func handoffText(_ raw: String) -> String? { handoffProblem(raw) == nil ? raw : nil }

  /// Why a hand-off text cannot be sent as shown: "empty", "too_long" or "unsupported".
  static func handoffProblem(_ raw: String) -> String? {
    if raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "empty" }
    if AgentText.text(raw, max: Int.max) != raw { return "unsupported" }
    return raw.utf16.count <= AgentWire.maxHandoffText ? nil : "too_long"
  }

  /// A full look starts a new plan and ends an approval; a recheck without elements does not.
  static func observeEndsApproval(elements: Bool) -> Bool { elements }

  /// Every mode needs the global tap: it is the only Esc that works while another app has the keys.
  static func admitStart(mode: AgentMode, tapped: Bool) -> Bool { tapped }

  /// Whether the listen-only tap may be created now. Without Accessibility or Input Monitoring
  /// the attempt itself prompts for Input Monitoring, which Guide never asks for unprompted.
  static func mayTap(accessibility: Bool, listen: Bool) -> Bool { accessibility || listen }

  /// Requests the person answers on a pill: moving to the pill and clicking it is not a takeover.
  static func answeredByPerson(_ op: String) -> Bool { op == "confirm" || op == "handoff" }

  /// Seconds without a request before the helper stops. An open hand-off pill waits for the
  /// desktop's 300 s edit budget, plus a short margin for its reply.
  static func idleLimit(handoffOpen: Bool, voiceSetup: Bool = false) -> TimeInterval {
    handoffOpen || voiceSetup ? 330 : 120
  }

  /// After an approval the step goes only to the app it was approved in.
  static func approvedFront(approved: Bool, frontPid: pid_t, observedPid: pid_t) -> String? {
    approved && frontPid != observedPid ? "stale_target" : nil
  }

  /// A confirmation pill stays up only while the app it was asked for stays in front.
  static func confirmSurvives(activated: pid_t, observed: pid_t) -> Bool { activated == observed }

  /// A pointer act at a pixel where no element was listed: only inside the observed app and
  /// window, and a click never onto a control or pressable element nobody judged.
  static func unlistedHit(samePid: Bool, sameWindow: Bool, insideControl: Bool, click: Bool) -> String? {
    guard samePid, sameWindow else { return "stale_target" }
    if click && insideControl { return "stale_target" }
    return nil
  }

  enum FocusSource: Equatable {
    /// The focus this helper tracked on the act's observation since its own last act there.
    case tracked
    /// The act's observation's own focus.
    case observation
    /// The focus of the newer look the act named.
    case look
    /// Nothing names the focus now: keys and text are refused as stale.
    case unnamed
    case refuse
  }

  /// Round 2, C2: which look names the focus keys and text go to. A look's focus binds only
  /// while no act of this helper was in flight or posted since that look. A newer look of the
  /// same app named by the act binds its own focus; any other named look refuses the act.
  /// Without one: the focus tracked on the act's observation, else that observation's own focus.
  static func focusSource(obs: String, focusObs: String?,
                          focusLook: (pid: pid_t, created: TimeInterval, acts: Int, stale: Bool)?,
                          observed: (pid: pid_t, created: TimeInterval), actsPosted: Int,
                          tracked: Bool = false, observedActs: Int? = nil) -> FocusSource {
    guard let focusObs, focusObs != obs else {
      if tracked { return .tracked }
      let acts = observedActs ?? actsPosted
      return acts >= 0 && acts == actsPosted ? .observation : .unnamed
    }
    guard let look = focusLook, !look.stale, look.pid == observed.pid, look.created >= observed.created,
          look.acts >= 0, look.acts == actsPosted else { return .refuse }
    return .look
  }

  /// Whether an act may post input at all, checked before its target.
  static func admitInput(_ command: AgentCommand, obs: String, actId: String?, uncertain: Bool, posted: Set<String>,
                         approval: (obs: String, command: AgentCommand, until: TimeInterval)?,
                         now: TimeInterval, baseline: UInt64 = 0, inputs: UInt64 = 0) -> String? {
    if uncertain { return "uncertain_effect" }
    // Keys, clicks, scrolls or moves of the person since the frame: the screen may differ.
    if inputs != baseline { return "person_input" }
    if let actId, posted.contains(actId) { return "repeat_act" }
    if let approval, approval.obs != obs || approval.command != command || now > approval.until {
      return "not_approved"
    }
    return nil
  }

  /// The step the confirmation pill shows, in the words a person reads.
  static func preview(_ command: AgentCommand, target: (role: String, name: String)?, app: String) -> String {
    let named = target.map { item -> String in
      let kind = item.role.hasPrefix("AX") ? String(item.role.dropFirst(2)).lowercased() : item.role.lowercased()
      return item.name.isEmpty ? "the \(kind)" : "\(kind) \u{201c}\(AgentText.line(item.name, max: 60))\u{201d}"
    }
    let place = app.isEmpty ? "" : " in \(AgentText.line(app, max: 60))"
    let step: String
    switch command {
    case .pressElement: step = "Press \(named ?? "the control")"
    case .focusElement: step = "Focus \(named ?? "the field")"
    case .typeElement(_, let text): step = "Type \(quoted(text)) into \(named ?? "the field")"
    case .type(let text): step = "Type \(quoted(text)) into \(named ?? "the focused field")"
    case .press(let keys): step = "Press \(keys.joined(separator: "+"))" + (named.map { " on \($0)" } ?? "")
    case .click(let x, let y, let button, let count):
      step = "\(clickVerb(button, count)) at \(x), \(y)" + (named.map { " on \($0)" } ?? "")
    case .scroll(let x, let y, let dx, let dy): step = "Scroll \(dx), \(dy) at \(x), \(y)"
    case .move(let x, let y): step = "Move the pointer to \(x), \(y)"
    case .arrange(let layout, let apps):
      if layout == .pair { return "Place " + apps.joined(separator: " and ") + " side by side" }
      return layout == .fill ? "Fill the screen" : "Move the window to the " + layout.rawValue + " half"
    case .open(let name): return "Open \(AgentText.line(name, max: 60))"
    case .visit(let url, let app):
      let host = AgentVisit.host(url) ?? url
      return "Open \(AgentText.line(host, max: 60))" + (app.map { " in \(AgentText.line($0, max: 40))" } ?? "")
    case .wait(let ms): return "Wait \(ms) ms"
    }
    return AgentText.prefix(step + place, units: 600)
  }

  /// Button and count each shown, so two different gestures never share one pill (round 2, M3).
  static func clickVerb(_ button: AgentButton, _ count: Int) -> String {
    let base = button == .left ? "Click" : "\(button.rawValue.capitalized)-click"
    switch count {
    case 1: return base
    case 2: return button == .left ? "Double-click" : "\(base) twice"
    default: return button == .left && count == 3 ? "Triple-click" : "\(base) \(count) times"
    }
  }

  /// The most text a confirmation pill shows, and so the most a step that needs approval types.
  static let confirmTextLimit = 240

  /// Whether a person can see every character the step would type. A longer text is never put
  /// on a pill: approving it would approve text nobody could read.
  static func reviewable(_ command: AgentCommand) -> Bool {
    switch command {
    case .type(let text), .typeElement(_, let text): return text.count <= confirmTextLimit
    default: return true
    }
  }

  /// The exact text, breaks shown as symbols; past the pill's limit, cut with its length named.
  static func quoted(_ text: String) -> String {
    var shown = ""
    for character in text {
      switch character {
      case "\n", "\r\n", "\r": shown += "\u{23ce}"
      case "\t": shown += "\u{21e5}"
      default: shown.append(character)
      }
    }
    // The wire reader already refused other control characters; spaces stay exactly as typed.
    let line = shown
    guard line.count > confirmTextLimit else { return "\u{201c}\(line)\u{201d}" }
    return "\u{201c}\(String(line.prefix(confirmTextLimit)))\u{2026}\u{201d} (\(text.count) characters)"
  }

  /// Guide never acts; Dry run and a dry-run request simulate.
  static func admitAct(mode: AgentMode, dryRun: Bool) -> (allowed: Bool, simulate: Bool) {
    switch mode {
    case .guide: return (false, true)
    case .dryRun: return (true, true)
    case .act: return (true, dryRun)
    }
  }

  /// The withheld reason for a frame, checked in this order.
  static func withheld(stopped: Bool, screen: Bool, secureInput: Bool, unlocked: Bool, hostFront: Bool,
                       deniedFront: Bool) -> String? {
    if stopped { return "stopped" }
    if !screen { return "no_permission" }
    if !unlocked { return "locked" }
    if secureInput { return "secure_input" }
    if hostFront { return "persi_front" }
    if deniedFront { return "denied_app" }
    return nil
  }
}

/// Standalone voice practice has no channel, grant, screen, planner or input driver.
/// Each explicit mic click starts one utterance. The reply never reads private words aloud.
@available(macOS 14, *)
@MainActor
final class AgentVoiceCheck {
  private let panel = LiveCompanion()
  private let sample: Data?
  private let inline: String?
  var onSignal: ((Any) -> Void)?
  init(sample: Data? = nil, inline: String? = nil) {
    self.sample = sample
    self.inline = inline
  }

  // Only a final can change the scene. Keep words in the recognizer process.
  nonisolated static func scene(_ words: String) -> String {
    let parts = words.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber })
    if parts.isEmpty { return "missed" }
    let phrase = parts.joined(separator: " ")
    for (scene, names) in [("sunset", ["sunset", "sun set", "dusk"]), ("night", ["night", "nighttime", "night time", "midnight"]), ("day", ["day", "daytime", "day time", "morning", "sunrise"])] {
      for name in names where ["", "make it ", "make it a ", "show ", "show me ", "change it to ", "switch to ", "turn it to ", "turn it into "].contains(where: {
        let command = $0 + name
        return phrase == command || phrase == "please " + command || phrase == command + " please" || phrase == "can you " + command
      }) { return scene }
    }
    return "heard"
  }

  nonisolated static func meter(_ db: Float) -> Int {
    db.isFinite ? Int(min(100, max(0, (db + 56) * 2.3)).rounded()) : 0
  }

  private func listenInline() {
    guard LiveAgentSpeech.available else { onSignal?("unavailable"); finish(); return }
    let input = LiveAgentSpeech()
    mic = input
    listenUntil = now + 18
    input.onListening = { [weak self, weak input] on in
      guard on, let self, let input, self.mic === input else { return }
      self.onSignal?("listening")
    }
    input.onLevel = { [weak self, weak input] db in
      guard let self, let input, self.mic === input else { return }
      self.onSignal?(Self.meter(db))
    }
    input.onPartial = { [weak self, weak input] _, _, words in
      guard let self, let input, self.mic === input, !words.isEmpty else { return }
      self.onSignal?("recognizing")
    }
    input.onFailure = { [weak self, weak input] _ in
      guard let self, let input, self.mic === input else { return }
      self.onSignal?("unavailable")
      self.finish()
    }
    input.onFinal = { [weak self, weak input] _, _, words, _ in
      guard let self, let input, self.mic === input else { return }
      self.endMic()
      let result = Self.scene(words)
      self.onSignal?(result)
      guard result != "missed", self.inline == "reply" else { self.finish(); return }
      self.panel.say("Yes, I can hear you.", speak: true, sample: self.sample, showBubble: false) { [weak self] played in
        guard let self, self.done != nil else { return }
        if !played { self.onSignal?("playbackFailed") }
        self.finish()
      }
    }
    input.start()
  }

  nonisolated static let heardReply = "Yes, I can hear you. Click the square to finish."
  private var mic: LiveAgentSpeech?
  private var promptID = 0
  private var done: (() -> Void)?
  private var speaking = false
  private var until: TimeInterval = 0
  private var listenUntil: TimeInterval = 0
  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  nonisolated static let stopTip = "Click the square. During a session you can also press Escape twice."

  nonisolated static func answer(_ words: String) -> String {
    let heard = words.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).joined(separator: " ")
    switch heard {
    case "": return "I didn’t catch that. Click the mic and try again."
    case "how do i stop", "how do i stop you", "show me stop": return stopTip
    case "what can you do", "what can you do for me":
      return "I can see your screen, point at things and click and type for you."
    case "can you hear me", "can you hear me now":
      return heardReply
    case "find thirty minutes", "find thirty minutes for us", "find 30 minutes", "find 30 minutes for us":
      return "Everyone is free at eleven. This is a sample. Nothing was scheduled."
    default:
      if heard.split(separator: " ").contains("linkedin") {
        return "I heard LinkedIn. This voice check doesn’t open websites."
      }
      return "I heard you. Check the words in the bar. Nothing was run."
    }
  }

  func show(done: @escaping () -> Void) {
    self.done = done
    until = now + 55
    if inline != nil { listenInline(); return }
    panel.onStop = { [weak self] in self?.finish() }
    panel.onEnableVoice = { [weak self] in self?.listen() }
    panel.onMute = { [weak self] _ in self?.endMic() }
    panel.onFinishDictation = { [weak self] number in self?.mic?.finishDictation(number) }
    panel.onSpeaking = { [weak self] on in
      self?.speaking = on
      if on { self?.mic?.suspend() } else { self?.mic?.resume(after: 0.6) }
    }
    panel.show(mode: .guide, possible: [.guide], recipients: [], practice: true)
    say("Click the mic and ask, “Can you hear me?”")
  }

  private func say(_ text: String) {
    promptID += 1
    let id = promptID
    // A paid check has one server-authored answer. Keep the instructions and all
    // other answers visual. A failure must never masquerade as the selected voice.
    if sample != nil && text != Self.heardReply {
      panel.say(text, speak: false) { _ in }
      return
    }
    panel.say(text, speak: true, sample: sample) { [weak self] spoken in
      guard !spoken, let self, self.promptID == id, self.done != nil, self.mic == nil else { return }
      self.panel.voiceUnavailable("Check sound output")
    }
  }

  private func listen() {
    guard done != nil, mic == nil, now < until else { return }
    guard until - now >= 5 else { finish(); return }
    // Both the mic and the permission hint interrupt the prompt. Its didCancel
    // may arrive after the mic has already gone off again.
    promptID += 1
    guard LiveAgentSpeech.available else {
      panel.voiceUnavailable("Speech unavailable")
      panel.say("Check microphone and speech permissions and on-device dictation.", speak: false) { _ in }
      return
    }
    let input = LiveAgentSpeech()
    mic = input
    listenUntil = now + 18
    input.onFailure = { [weak self, weak input] reason in
      guard let self, let input, self.mic === input else { return }
      self.endMic()
      self.panel.voiceUnavailable(reason)
    }
    input.onListening = { [weak self] on in self?.panel.setListening(on) }
    input.onLevel = { [weak self] db in self?.panel.setInputLevel(db) }
    input.onPartial = { [weak self, weak input] number, _, words in
      guard let self, let input, self.mic === input else { return }
      self.panel.setPartial(words, utterance: number)
    }
    input.onFinal = { [weak self, weak input] number, _, words, _ in
      guard let self, let input, self.mic === input else { return }
      self.panel.endDictation(number, empty: words.isEmpty)
      self.endMic()
      self.panel.setPartial(AgentText.line(words, max: 180))
      let answer = ReplyAdjustment.parse(words, hasReply: true).map { self.panel.adjustReply($0) } ?? Self.answer(words)
      self.panel.showPracticeStop(answer == Self.stopTip)
      self.say(answer)
    }
    panel.showPracticeStop(false)
    panel.setPartial("")
    panel.voiceEnabled()
    if speaking {
      input.suspend()
      panel.silence()
    }
    input.start()
  }

  private func endMic() {
    let input = mic
    mic = nil
    input?.stop()
    if inline == nil { panel.voiceDisabled() }
  }

  func tick() {
    if mic != nil && !LiveAgentSpeech.authorized {
      if inline != nil { onSignal?("unavailable") }
      finish()
      return
    }
    if now >= until { finish(); return }
    if mic != nil && now >= listenUntil {
      if inline != nil { onSignal?("missed"); finish(); return }
      endMic()
      panel.say("I didn’t hear a question. Check Sound → Input, then click the mic to retry.", speak: false) { _ in }
    }
  }

  func finish() {
    guard let done else { return }
    self.done = nil
    endMic()
    panel.hide()
    done()
  }
}

@available(macOS 14, *)
@MainActor
final class AgentController {
  private enum Phase { case hello, ready, starting, running, stopped }
  private struct Pending {
    let op: String
    let abort: () -> Void
  }

  private let channel: AgentChannel
  private var phase = Phase.hello
  private var mode = AgentMode.guide
  private var chosenMode = AgentMode.guide
  /// Replies are shown, not spoken, unless the desktop's start asks for speech.
  private var speak = false
  private var recipients: [String] = []
  private var seen = Set<Int>()
  private var answered = Set<Int>()
  private var pending: [Int: Pending] = [:]
  private var observations: [String: AgentObservation] = [:]
  private var observationOrder: [String] = []
  private var observationCount = 0
  private var lastPermissions: AgentPermissionMap = [:]
  private var lastRequest = ProcessInfo.processInfo.systemUptime
  private var poll: Timer?
  private var permissionsBusy = false
  private var practice: AgentVoiceCheck?
  private var escapeAt: TimeInterval = -10
  private var localKeys: Any?
  /// Where keys and text must still go: per observation, the element focused since, or nil when
  /// an earlier step may have moved focus somewhere unnamed.
  private var expectedFocus: (obs: String, focus: AgentExpectedFocus?)?
  /// Set by an uncertain effect; no more input until the person makes a new request.
  private var uncertain = false
  private var requestEpoch = 0
  private var inputEpoch = 0
  /// Step ids already posted. The same step is never posted twice.
  private var postedActs = Set<String>()
  private var postedOrder: [String] = []
  /// Acts that may have posted anything, counted; a look records the count it began at.
  private var actsPosted = 0
  /// The one step a physical Approve allows next.
  private var approval: (obs: String, command: AgentCommand, until: TimeInterval)?
  /// The person's press count when the approval came; a key, click or scroll since refuses the step.
  private var approvalPresses: UInt64 = 0
  /// The app a confirmation pill was asked for; another app coming forward cancels the pill.
  private var confirmPid: pid_t?
  /// Apps the person brought forward, newest first: where `observe` yields to when Persi is in front.
  private var recentApps = AgentRecentApps()
  private let access = LiveAccess()
  private let permissions = LivePermissions()
  private let capture = LiveCapture()
  private let input = LiveInput()
  private let takeover = LiveTakeover()
  private let speech = LiveAgentSpeech()
  private var voiceRequested = false
  private var listeningEnabled = false
  private let companion = LiveCompanion()
  private let ink = LiveInk()
  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  init(channel: AgentChannel) {
    self.channel = channel
    _ = access
  }

  func begin() {
    channel.onLine = { [weak self] line in
      DispatchQueue.main.async { self?.receive(line) }
    }
    channel.onClosed = { LiveAgentEntry.emergencyExit("pipe_closed", channel: nil) }
    input.acknowledged = { [takeover] in takeover.acknowledged }
    input.paused = { [takeover] in takeover.paused }
    takeover.onOutput = { [weak self] output in
      DispatchQueue.main.async { self?.takeover(output) }
    }
    speech.onPartial = { [weak self] utterance, revision, text in
      self?.speechEvent("partial", utterance, revision, text, spokeUntil: nil)
    }
    speech.onFinal = { [weak self] utterance, revision, text, until in
      self?.speechEvent("final", utterance, revision, text, spokeUntil: until)
    }
    speech.onListening = { [weak self] listening in self?.companion.setListening(listening) }
    speech.onLevel = { [weak self] db in self?.companion.setInputLevel(db) }
    speech.onFailure = { [weak self] reason in
      guard let self, self.phase == .running else { return }
      self.listeningEnabled = false
      self.voiceRequested = false
      self.speech.stop()
      self.companion.voiceDisabled()
      self.companion.voiceUnavailable(reason)
      self.emit(["event": "mute", "on": true])
    }
    companion.onStop = { [weak self] in self?.stop("stop_button") }
    companion.onPanelKey = { [weak self] key in self?.takeover.setPanelKey(key) }
    companion.onPanelFrame = { [weak self] panel, badge in
      // AppKit runs on main. Only Quartz rectangles cross to the tap.
      let height = AgentDisplays.primaryHeight
      func quartz(_ rect: CGRect) -> CGRect {
        CGRect(x: rect.minX, y: height - rect.maxY, width: rect.width, height: rect.height)
      }
      self?.takeover.excludePanel(quartz(panel), badge: quartz(badge))
    }
    companion.onMute = { [weak self] on in self?.mute(on) }
    companion.onFinishDictation = { [weak self] number in
      guard let self, self.phase == .running, self.listeningEnabled else { return }
      self.takeover.finishDictation()
      // Retire any plan made before the pointer moved to Finish. Only the recognizer can finalize.
      self.emit(["event": "finishDictation", "utterance": number])
      self.speech.finishDictation(number)
    }
    companion.onEnableVoice = { [weak self] in
      guard let self, self.phase == .running else { return }
      self.lastRequest = self.now
      self.checkPermissions()
      guard self.phase == .running, !self.listeningEnabled else { return }
      self.voiceRequested = true
      if LiveAgentSpeech.available {
        self.enableVoice()
      } else if self.lastPermissions[.microphone] != .granted || self.lastPermissions[.speech] != .granted {
        self.permissions.showChecklist(mode: self.mode, map: self.lastPermissions)
      } else {
        self.voiceRequested = false
        self.companion.voiceUnavailable()
      }
    }
    companion.onTyped = { [weak self] text, hasReply in self?.typed(text, hasReply: hasReply) }
    companion.onMode = { [weak self] chosen in self?.choose(chosen) }
    companion.onSpeaking = { [weak self] speaking in
      // Display-only captions leave listening alone. Match VOICE_SPEAKING_TAIL_MS.
      self?.emit(["event": "speaking", "on": speaking])
      if speaking { self?.speech.suspend() } else { self?.speech.resume(after: 0.6) }
    }
    permissions.onStop = { [weak self] in self?.stop("stop_button") }
    permissions.onMode = { [weak self] chosen in self?.choose(chosen) }
    permissions.onChange = { [weak self] in self?.checkPermissions() }
    permissions.onKeepTyping = { [weak self] in
      guard let self else { return }
      self.voiceRequested = false
      self.lastRequest = self.now
    }
    permissions.tapProbe = { LiveTakeover.probe() }
    capture.admits = { [weak self] in
      MainActor.assumeIsolated { self?.withheldReason(checkScreen: false) == nil }
    }
    capture.onFailure = { [weak self] declined in
      guard let self, self.phase == .running else { return }
      if declined { self.permissions.screenNeedsRelaunch = true }
      self.checkPermissions()
    }
    let center = NSWorkspace.shared.notificationCenter
    let reasons: [(Notification.Name, String)] = [
      (NSWorkspace.willSleepNotification, "sleep"), (NSWorkspace.screensDidSleepNotification, "sleep"),
      (NSWorkspace.sessionDidResignActiveNotification, "user_switch"), (NSWorkspace.willPowerOffNotification, "quit"),
    ]
    for (name, reason) in reasons {
      center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.stop(reason) }
      }
    }
    // Round 2, C3, with an opt-in filter: a process that starts later is never in a sample, so
    // only a launch under a pid the running filter included (a reused pid) rebuilds it.
    for name in [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didTerminateApplicationNotification] {
      let launched = name == NSWorkspace.didLaunchApplicationNotification
      center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
        let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
        MainActor.assumeIsolated {
          guard let self, let app else { return }
          if self.capture.affects(pid: app.processIdentifier, bundle: app.bundleIdentifier,
                                  url: AgentExclusions.location(bundle: app.bundleURL,
                                                                executable: app.executableURL?.path),
                                  launched: launched) {
            self.capture.invalidate()
          }
        }
      }
    }
    center.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) {
      [weak self] note in
      let pid = (note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier
      MainActor.assumeIsolated {
        if let pid { self?.recentApps.activated(pid) }
        self?.activated(pid)
      }
    }
    for name in ["com.apple.screenIsLocked", "com.apple.screensaver.didstart"] {
      DistributedNotificationCenter.default().addObserver(
        forName: Notification.Name(name), object: nil, queue: .main
      ) { [weak self] _ in MainActor.assumeIsolated { self?.stop("lock") } }
    }
    localKeys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
      guard let self, event.keyCode == UInt16(kVK_Escape) else { return event }
      // The tap already sees this key when it runs.
      if !self.takeover.running { self.localEscape() }
      return nil
    }
    channel.startReading()
  }

  // MARK: Wire

  private func send(_ message: AgentJSONObject) {
    guard let record = AgentWire.encode(message) else { return }
    channel.send(record)
  }

  private func reply(_ id: Int, _ op: String, _ body: AgentJSONObject) {
    guard answered.insert(id).inserted else { return }
    pending[id] = nil
    var message = body
    message["id"] = id
    message["op"] = op
    if let record = AgentWire.encode(message) {
      channel.send(record)
    } else if let record = AgentWire.encode(["id": id, "op": op, "error": op == "observe" ? "too_large" : "internal"]) {
      channel.send(record)
    }
  }

  private func fail(_ id: Int, _ op: String, _ error: String) { reply(id, op, ["error": error]) }

  private func emit(_ event: AgentJSONObject) {
    guard phase != .stopped || event["event"] as? String == "stop" else { return }
    send(event)
  }

  private var helperTime: Double { (now * 10_000).rounded() / 10 }

  private func receive(_ line: String) {
    guard let request = AgentWire.parseRequest(line) else {
      // Answer what can be answered: a readable id and op with a bad body.
      if let value = AgentJSON.parse(line) as? AgentJSONObject,
         let id = AgentJSON.int(value["id"], 1, AgentWire.maxID),
         let op = AgentJSON.oneOf(AgentWire.ops, value["op"]), op != "state", seen.insert(id).inserted {
        fail(id, op, phase == .stopped ? "stopped" : "bad_request")
      }
      return
    }
    guard seen.insert(request.id).inserted else { return }
    if case .state = request.body {} else if phase == .stopped {
      fail(request.id, request.op, "stopped")
      return
    }
    handle(request)
  }

  private func handle(_ request: AgentRequest) {
    let id = request.id
    let op = request.op
    // A voice check is mutually exclusive with all session operations, including start.
    if practice != nil && op != "cancel" {
      if op != "state" { fail(id, op, "busy") }
      return
    }
    if phase == .hello {
      guard case .hello(let version, let mode) = request.body else {
        if case .state = request.body { return }
        fail(id, op, "not_started")
        return
      }
      hello(id, version: version, mode: mode)
      return
    }
    switch request.body {
    case .hello: fail(id, op, "bad_request")
    case .permissions(let action, let name, let sample, let inline): permissionsRequest(id, action: action, name: name, sample: sample, inline: inline)
    case .start(let mode, let speak, let recipients): start(id, mode: mode, speak: speak, recipients: recipients)
    case .state(let state, let label, let transcript, let recipient):
      guard phase == .running else { return }
      companion.setState(state, label: label, transcript: transcript, recipient: recipient)
      takeover.setWorking(state == "working")
    case .cancel: cancel(id)
    default:
      guard phase == .running else {
        fail(id, op, phase == .starting ? "busy" : "not_started")
        return
      }
      lastRequest = now
      running(request)
    }
  }

  private func running(_ request: AgentRequest) {
    let id = request.id
    // Whatever state the desktop sent last, the person now moves to the pill to answer it.
    if AgentRules.answeredByPerson(request.op) { takeover.setWorking(false) }
    switch request.body {
    case .observe(let elements, let scope): observe(id, elements: elements, yield: scope)
    case .act(let obs, let command, let dryRun, let actId, let focusObs):
      act(id, obs: obs, command: command, dryRun: dryRun, actId: actId, focusObs: focusObs)
    case .waitChange(let after, let timeout):
      pending[id] = Pending(op: "waitChange") { [weak self] in self?.fail(id, "waitChange", "stopped") }
      let actionTime: (() -> Double?)? = mode == .guide && takeover.watchingGuide
        ? { [weak self] in self?.takeover.guideActionTime } : nil
      capture.waitChange(after: after, timeout: Double(timeout) / 1000, actionTime: actionTime) { [weak self] change, t in
        guard let self else { return }
        var body = AgentRules.waitChangeReply(change, t: t)
        if self.mode == .guide, let at = body["t"] as? Double, let clicked = self.takeover.guideHit(through: at) {
          body["clickedTarget"] = clicked
        }
        self.reply(id, "waitChange", body)
      }
    case .fly(let obs, let x, let y, let label):
      guard let observation = current(id, "fly", obs) else { return }
      guard x < observation.map.frameWidth, y < observation.map.frameHeight else {
        fail(id, "fly", "bad_request")
        return
      }
      pending[id] = Pending(op: "fly") { [weak self] in self?.companion.abortFlight() }
      let target = observation.map.appKit(CGPoint(x: x, y: y), primaryHeight: AgentDisplays.primaryHeight)
      // The control under the point, so the pointer parks beside it rather than on it.
      let under = AgentRules.elementAt(observation.elements.map(\.pixels), x: x, y: y)
        .map { observation.elements[$0].pixels }
        .flatMap { $0.width <= CGFloat(observation.map.frameWidth) * 0.4
          && $0.height <= CGFloat(observation.map.frameHeight) * 0.4 ? $0 : nil }
      let around = under.map { observation.map.appKit($0, primaryHeight: AgentDisplays.primaryHeight) }
      companion.fly(to: target, around: around, label: label) { [weak self] landed in
        self?.reply(id, "fly", ["landed": landed])
      }
    case .ink(let obs, let shape, let target):
      guard let observation = current(id, "ink", obs) else { return }
      guard shape.fits(width: observation.map.frameWidth, height: observation.map.frameHeight) else {
        fail(id, "ink", "bad_request")
        return
      }
      var area = shape.guideArea
      if let target {
        guard let element = observation.element(target), case .point(let x, let y, _) = shape,
              element.pixels.insetBy(dx: -1, dy: -1).contains(CGPoint(x: x, y: y)) else {
          fail(id, "ink", "bad_request")
          return
        }
        area = element.pixels
      }
      companion.avoid(area.map { observation.map.appKit($0, primaryHeight: AgentDisplays.primaryHeight) })
      let drawn = ink.draw(shape, map: observation.map, observation: obs, target: target == nil ? nil : area,
                           textScale: companion.calloutScale, avoiding: companion.occupied)
      if mode == .guide {
        let screen = CGRect(x: 0, y: 0, width: observation.map.frameWidth, height: observation.map.frameHeight)
        let visible = drawn ? area?.intersection(screen) : nil
        capture.watchGuide(visible)
        takeover.watchGuide(visible.map { observation.map.quartz($0) })
      }
      reply(id, "ink", ["drawn": drawn, "t": helperTime])
    case .confirm(let obs, let text, let seconds, let x, let y, let action):
      guard let observation = current(id, "confirm", obs) else { return }
      // Never a pill without the exact step it approves.
      guard let action, action.element.map({ observation.element($0) != nil }) ?? true else {
        fail(id, "confirm", "bad_request")
        return
      }
      guard observation.permitsOnDisplay(action) else {
        fail(id, "confirm", "stale_observation")
        return
      }
      // Never a pill for text too long to show whole.
      guard AgentRules.reviewable(action) else {
        fail(id, "confirm", "too_large")
        return
      }
      // Round 2, M3: a key or text step names the focus it goes to.
      let keyed: Bool
      switch action {
      case .press, .type: keyed = true
      default: keyed = false
      }
      let target = action.element.flatMap { observation.element($0) }.map { (role: $0.role, name: $0.name) }
        ?? action.point.flatMap { point in
          AgentRules.elementAt(observation.elements.map(\.pixels), x: point.x, y: point.y)
            .map { (role: observation.elements[$0].role, name: observation.elements[$0].name) }
        }
        ?? (keyed ? observation.focused.map { (role: $0.role, name: $0.name) } : nil)
      let preview = AgentRules.preview(action, target: target, app: observation.appName)
      var near: CGPoint?
      if let x, let y {
        guard x < observation.map.frameWidth, y < observation.map.frameHeight else {
          fail(id, "confirm", "bad_request")
          return
        }
        near = observation.map.appKit(CGPoint(x: x, y: y), primaryHeight: AgentDisplays.primaryHeight)
      }
      guard !companion.confirming else {
        fail(id, "confirm", "busy")
        return
      }
      approval = nil
      // The person acted since the frame: the pill would show a step planned on an old screen.
      guard takeover.inputs.all == observation.inputs else {
        fail(id, "confirm", "stale_observation")
        return
      }
      pending[id] = Pending(op: "confirm") { [weak self] in self?.companion.dismissConfirm() }
      confirmPid = observation.pid
      companion.confirm(text: text, detail: preview, seconds: seconds, near: near) { [weak self] answer in
        guard let self else { return }
        self.confirmPid = nil
        if answer == "approve" {
          self.approval = (obs, action, self.now + 15)
          self.approvalPresses = self.takeover.inputs.presses
          // The click on Approve was on this helper's pill: it starts no quiet interval.
          self.takeover.forgive()
        }
        self.reply(id, "confirm", ["answer": answer])
      }
    case .handoff(let text, let destination):
      guard !companion.handingOff else {
        fail(id, "handoff", "busy")
        return
      }
      pending[id] = Pending(op: "handoff") { [weak self] in self?.companion.dismissHandoff() }
      companion.handoff(text: text, destination: destination) { [weak self] answer, edited in
        self?.reply(id, "handoff", ["answer": answer, "text": edited])
      }
    case .say(let text, let voice):
      pending[id] = Pending(op: "say") { [weak self] in self?.companion.silence() }
      companion.say(text, speak: voice && speak) { [weak self] spoken in
        self?.reply(id, "say", ["spoken": spoken, "t": self?.helperTime ?? 0])
      }
    default:
      fail(id, request.op, "bad_request")
    }
  }

  /// The observation an effect was planned on, or a typed error.
  private func current(_ id: Int, _ op: String, _ obs: String) -> AgentObservation? {
    guard let observation = observations[obs] else {
      fail(id, op, "unknown_observation")
      return nil
    }
    guard !observation.stale(display: AgentDisplays.map(for: observation.map.displayID), now: now) else {
      fail(id, op, "stale_observation")
      return nil
    }
    return observation
  }

  // MARK: Hello, permissions, start

  private func hello(_ id: Int, version: Int, mode: AgentMode) {
    guard version == AgentWire.version else {
      fail(id, "hello", "version_mismatch")
      return
    }
    self.mode = mode
    chosenMode = mode
    phase = .ready
    let map = permissions.snapshot()
    lastPermissions = map
    var capabilities = ["capture", "elements", "ink", "input"]
    if LiveAgentSpeech.available { capabilities.append("speech") }
    capabilities += ["voice", "takeover", "companion", "handoff"]
    reply(id, "hello", ["version": AgentWire.version, "capabilities": capabilities,
                        "permissions": AgentPermissionReport.json(map)])
    // Nothing listens, captures or shows before the desktop asks: a settings probe sends only
    // hello. A session asks for the checklist with `permissions check`.
    poll = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.tick() }
    }
  }

  private func tick() {
    guard phase != .stopped else { return }
    if let practice { practice.tick(); return }
    capture.expireIfIdle(busy: input.inFlight > 0 || pending.values.contains(where: { $0.op == "act" }))
    if permissions.checklistVisible || phase == .running { checkPermissions() }
    let handoffOpen = pending.values.contains { $0.op == "handoff" }
    let idleLimit = AgentRules.idleLimit(handoffOpen: handoffOpen, voiceSetup: permissions.checklistVisible)
    if phase == .running && now - lastRequest > idleLimit {
      stop("idle_timeout")
    }
  }

  private func checkPermissions() {
    guard phase != .stopped else { return }
    let map = permissions.snapshot()
    if map != lastPermissions {
      lastPermissions = map
      emit(["event": "permissions", "permissions": AgentPermissionReport.json(map)])
    }
    permissions.updateChecklist(mode: mode, map: map)
    guard phase == .running else { return }
    switch AgentPermissionReport.update(mode, map, listening: listeningEnabled, settingUp: voiceRequested && permissions.checklistVisible) {
    case .keep: break
    case .stopSession: stop("permission_revoked")
    case .disableVoice:
      voiceRequested = false
      listeningEnabled = false
      speech.stop()
      companion.voiceDisabled()
      // Retire speculative work immediately. Queued recognition callbacks cannot act.
      emit(["event": "mute", "on": true])
    case .finishVoiceSetup:
      lastRequest = now
      permissions.hideChecklist()
      if LiveAgentSpeech.available { enableVoice() } else {
        voiceRequested = false
        companion.voiceUnavailable()
      }
    }
  }

  private func enableVoice() {
    guard phase == .running, voiceRequested, !listeningEnabled, LiveAgentSpeech.available else { return }
    listeningEnabled = true
    lastRequest = now
    companion.voiceEnabled()
    speech.setMuted(false)
    emit(["event": "mute", "on": false])
    speech.start()
  }

  private func permissionsRequest(_ id: Int, action: String, name: AgentPermission?, sample: Data?, inline: String?) {
    let report = { [weak self] in
      guard let self else { return }
      let map = self.permissions.snapshot()
      self.reply(id, "permissions", ["permissions": AgentPermissionReport.json(map)])
      self.checkPermissions()
    }
    switch action {
    case "voiceCheck":
      guard phase == .ready, !permissionsBusy, !permissions.checklistVisible, name == .microphone else {
        fail(id, "permissions", "busy")
        return
      }
      let check = AgentVoiceCheck(sample: sample, inline: inline)
      practice = check
      check.onSignal = { [weak self, weak check] signal in
        guard let self, let check, self.practice === check, self.phase == .ready else { return }
        self.emit(["event": "practice", "signal": signal])
      }
      // Stop and cancel settle this request through abortPending. Detach first so
      // the panel's synchronous completion cannot report an interrupted check as successful.
      pending[id] = Pending(op: "permissions") { [weak self] in
        self?.practice = nil
        check.finish()
      }
      check.show { [weak self, weak check] in
        guard let self, let check, self.practice === check, self.phase == .ready else { return }
        self.practice = nil
        report()
      }
    case "check":
      // Before start, a check is the session asking for the first-run checklist (AC-14).
      let map = permissions.snapshot()
      if phase == .ready && !AgentPermissionReport.ready(mode, map) && !permissions.checklistVisible {
        permissions.showChecklist(mode: mode, map: map)
      }
      report()
    case "openPane":
      if let name { permissions.openPane(name) }
      report()
    case "reveal":
      guard permissions.revealHost() else {
        fail(id, "permissions", "unsupported")
        return
      }
      report()
    default:
      guard let name, mode.canRequest(name) else {
        fail(id, "permissions", "unsupported")
        return
      }
      guard !permissionsBusy else {
        fail(id, "permissions", "busy")
        return
      }
      permissionsBusy = true
      let asked = permissions.request(name) { [weak self] in
        self?.permissionsBusy = false
        report()
      }
      if !asked {
        permissionsBusy = false
        fail(id, "permissions", "unsupported")
      }
    }
  }

  private func start(_ id: Int, mode requested: AgentMode, speak: Bool, recipients: [String]) {
    switch phase {
    case .starting:
      fail(id, "start", "already_started")
      return
    case .running:
      // A new grant after a mode change in the panel. It never widens past what the person chose.
      let next = AgentMode.effective(current: requested, chosen: chosenMode)
      // A grant may have arrived since the last tick: read the permissions now.
      checkPermissions()
      guard phase == .running else {
        fail(id, "start", "stopped")
        return
      }
      guard AgentPermissionReport.ready(next, lastPermissions), takeover.running else {
        fail(id, "start", "no_permission")
        return
      }
      mode = next
      self.speak = speak
      self.recipients = recipients
      companion.update(mode: mode, possible: AgentPermissionReport.possibleModes(lastPermissions),
                       recipients: recipients)
      reply(id, "start", ["started": true])
      return
    default: break
    }
    let map = permissions.snapshot()
    lastPermissions = map
    // The person may have picked a mode on the checklist while the grant was on its way: never
    // start wider than that choice. The desktop asks again for a narrower grant.
    let next = AgentMode.effective(current: requested, chosen: chosenMode)
    guard AgentPermissionReport.ready(next, map) else {
      fail(id, "start", "no_permission")
      return
    }
    mode = next
    self.speak = speak
    self.recipients = recipients
    phase = .starting
    // Every mode needs the takeover tap: without it double Esc does not reach this helper while
    // another app has the keyboard, so the session is withheld.
    // Never a tap attempt macOS would answer with an Input Monitoring prompt; the desktop says why.
    let tapped = AgentRules.mayTap(accessibility: AXIsProcessTrusted(), listen: CGPreflightListenEventAccess())
      && takeover.start()
    if !AgentRules.admitStart(mode: mode, tapped: tapped) {
      phase = .ready
      fail(id, "start", "no_permission")
      return
    }
    prepareStart(id, recipients: recipients, retries: 1)
  }

  /// R3-2: a preparation that failed, for example because a protected app started during it, is
  /// tried once more with a fresh filter while the start is still waiting, then refused.
  private func prepareStart(_ id: Int, recipients: [String], retries: Int) {
    capture.exclusions = AgentExclusions.current()
    capture.prepare(display: AgentDisplays.underPointer()) { [weak self] ok in
      guard let self else { return }
      guard self.phase == .starting else { return }
      if !ok, retries > 0 {
        self.prepareStart(id, recipients: recipients, retries: retries - 1)
        return
      }
      guard ok else {
        self.phase = .ready
        self.takeover.stop()
        self.checkPermissions()
        self.fail(id, "start", "no_permission")
        return
      }
      self.phase = .running
      self.lastRequest = self.now
      self.permissions.hideChecklist()
      self.input.refreshKeyboardLayout()
      self.companion.show(mode: self.mode, possible: AgentPermissionReport.possibleModes(self.lastPermissions),
                          recipients: recipients)
      self.reply(id, "start", ["started": true])
    }
  }

  // MARK: Observe and act

  /// `checkScreen` false skips the permission read, for the per-frame check on every capture.
  private func withheldReason(checkScreen: Bool = true) -> String? {
    let front = NSWorkspace.shared.frontmostApplication
    let bundle = front?.bundleIdentifier ?? ""
    let host = front.map { AgentExclusions.isHost(pid: $0.processIdentifier, bundle: bundle, url: $0.bundleURL) }
    let screensaver = !NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.ScreenSaver.Engine")
      .isEmpty
    let unlocked = LiveController.unlocked(CGSessionCopyCurrentDictionary() as? [String: Any]) && !screensaver
      && bundle != "com.apple.loginwindow"
    return AgentRules.withheld(stopped: phase == .stopped || AgentStopLatch.shared.tripped,
                               screen: !checkScreen || permissions.snapshot()[.screen] == .granted,
                               secureInput: IsSecureEventInputEnabled(), unlocked: unlocked,
                               hostFront: host ?? false,
                               deniedFront: front.map(AgentExclusions.isProtected) ?? AgentPolicy.isDenied(bundle))
  }

  private func observe(_ id: Int, elements: Bool, yield scope: AgentYield? = nil) {
    // An approval is for the step on the frame it was shown on; a new look ends it. The desktop's
    // recheck just before input (no elements) is not a new look, so the approved step survives it.
    if AgentRules.observeEndsApproval(elements: elements) {
      approval = nil
      capture.watchGuide(nil)
      takeover.watchGuide(nil)
    }
    guard pending.values.contains(where: { $0.op == "observe" }) == false else {
      fail(id, "observe", "busy")
      return
    }
    let started = now
    let front = NSWorkspace.shared.frontmostApplication
    if let reason = withheldReason() {
      guard AgentYieldRules.yields(reason: reason, scope: scope) else {
        // A frame cached before the withheld moment never goes out later.
        reply(id, "observe", ["withheld": reason])
        capture.flush()
        return
      }
      // Persi (or with "any" a protected app) is in front: bring the app the person used last
      // forward and look at it. Persi itself stays off limits for input.
      pending[id] = Pending(op: "observe") { [weak self] in self?.fail(id, "observe", "stopped") }
      capture.flush()
      let from = yieldName(front)
      yieldFront(alive: { [weak self] in self.map { $0.phase == .running && $0.pending[id] != nil } ?? false }) {
        [weak self] ok in
        guard let self, self.phase == .running, self.pending[id] != nil else { return }
        if !ok || self.withheldReason() != nil {
          // Answer first: the flush may settle waiters that call back into this request.
          self.reply(id, "observe", ["withheld": self.withheldReason() ?? reason])
          self.capture.flush()
          return
        }
        self.look(id, elements: elements, yieldedFrom: from, deadline: AgentObserveRetry.deadline(started: started, now: self.now))
      }
      return
    }
    pending[id] = Pending(op: "observe") { [weak self] in self?.fail(id, "observe", "stopped") }
    look(id, elements: elements, yieldedFrom: nil, deadline: AgentObserveRetry.deadline(started: started, now: now))
  }

  /// The name sent as `yieldedFrom`: the app that was in front, or Persi for this helper's own panel.
  private func yieldName(_ front: NSRunningApplication?) -> String {
    let own = front?.processIdentifier == getpid()
    let name = own ? NSRunningApplication(processIdentifier: getppid())?.localizedName : front?.localizedName
    let line = AgentText.line(name ?? "", max: 200)
    return line.isEmpty ? "Persi" : line
  }

  /// Brings the most recently used ordinary app forward and waits up to 1.5 s for it to be in front.
  /// `alive` false (Stop, a cancel, a takeover) ends it at once, so nothing is activated late.
  private func yieldFront(alive: @escaping () -> Bool, _ completion: @escaping (Bool) -> Void) {
    guard let target = AgentYieldRules.target(recent: recentApps.pids, windowOrder: AgentYieldRules.windowOrder(),
                                              candidates: AgentYieldRules.candidates(),
                                              finder: NSRunningApplication.runningApplications(
                                                withBundleIdentifier: "com.apple.finder").first?.processIdentifier),
          let app = NSRunningApplication(processIdentifier: target), !app.isTerminated else {
      completion(false)
      return
    }
    // This helper's own panel may hold activation: hand it over first.
    if NSApp.isActive { NSApp.yieldActivation(to: app) }
    app.activate()
    let until = now + 1.5
    var reopened = false
    func check() {
      switch AgentYieldRules.step(alive: alive(), inFront: NSWorkspace.shared.frontmostApplication?.processIdentifier
                                    == target, now: now, until: until, terminated: app.isTerminated,
                                  reopened: reopened) {
      case .finish(let ok): return completion(ok)
      case .reopen:
        // A background helper may not be allowed to activate another app: ask Launch Services,
        // which brings a running app forward the way the Dock does.
        reopened = true
        if let url = app.bundleURL {
          let configuration = NSWorkspace.OpenConfiguration()
          configuration.activates = true
          NSWorkspace.shared.openApplication(at: url, configuration: configuration) { _, _ in }
        }
      case .wait: break
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { check() }
    }
    check()
  }

  /// The display to look at: the one with the front app's frontmost window, or the pointer's
  /// display when that window is on it too or cannot be placed.
  private func observeDisplay() -> AgentDisplayMap? {
    let pointer = AgentDisplays.underPointer()
    guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier else { return pointer }
    let displays = NSScreen.screens.compactMap(AgentDisplays.map(screen:))
    return AgentDisplays.choose(pointer: pointer, displays: displays, window: AgentDisplays.frontWindow(pid: pid))
  }

  /// One try for a frame. A transient miss tries again with a fresh stream until `deadline`, and
  /// only then answers `no_frame`.
  private func look(_ id: Int, elements: Bool, yieldedFrom: String?, deadline: TimeInterval,
                    baseline: UInt64? = nil, acts known: Int? = nil) {
    guard phase == .running, pending[id] != nil else { return }
    if let reason = withheldReason() {
      reply(id, "observe", ["withheld": reason])
      capture.flush()
      return
    }
    guard let display = observeDisplay() else {
      reply(id, "observe", ["withheld": "no_display"])
      return
    }
    // Counted before the capture: input during it also makes the frame old.
    let baseline = baseline ?? takeover.inputs.all
    // A look taken while an act may still post names no focus keys can bind to.
    let acts = known ?? (input.inFlight > 0 || pending.values.contains(where: { $0.op == "act" }) ? -1 : actsPosted)
    let retry: (String) -> Void = { [weak self] why in
      guard let self, self.pending[id] != nil else { return }
      guard AgentObserveRetry.again(now: self.now, deadline: deadline) else {
        #if PERSI_FIXTURE_DIAGNOSTICS
        fputs("No frame: \(why).\n", stderr)
        #endif
        self.reply(id, "observe", ["withheld": "no_frame"])
        return
      }
      // Out of the capture callbacks first: a fresh stream settles every older waiter.
      DispatchQueue.main.async {
        guard self.pending[id] != nil else { return }
        self.capture.invalidate()
        self.look(id, elements: elements, yieldedFrom: yieldedFrom, deadline: deadline, baseline: baseline, acts: acts)
      }
    }
    capture.exclusions = AgentExclusions.current()
    capture.prepare(display: display, within: AgentObserveRetry.prepareWithin(now: now, deadline: deadline)) {
      [weak self] ok in
      guard let self, self.phase == .running, self.pending[id] != nil else { return }
      // A preparation that failed or was invalidated never waits for a frame (R3-2).
      guard ok else { return retry("preparation") }
      self.capture.latest(for: display.displayID, wait: AgentObserveRetry.frameWait(now: self.now, deadline: deadline)) {
        frame in
        self.observed(id, elements: elements, frame: frame, inputs: baseline, acts: acts, yieldedFrom: yieldedFrom,
                      retry: retry)
      }
    }
  }

  private func observed(_ id: Int, elements: Bool, frame: AgentFrame?, inputs: UInt64, acts: Int,
                        yieldedFrom: String?, retry: @escaping (String) -> Void) {
    guard pending[id] != nil else { return }
    if let reason = withheldReason() {
      reply(id, "observe", ["withheld": reason])
      capture.flush()
      return
    }
    // A process the filter opted in that is excluded now may be in this frame: never encode it.
    guard let frame else { return retry("no admitted frame before the deadline or invalidation") }
    guard let front = NSWorkspace.shared.frontmostApplication,
          frame.view?.pid == front.processIdentifier, capture.currentFrame(frame),
          capture.filterStillValid() else { return retry("capture context changed before encoding") }
    // An app that started after the filter was built is not in its samples: rebuild to see it.
    guard capture.includes(front.processIdentifier) else { return retry("front app started after the filter") }
    let pid = front.processIdentifier
    let bundle = front.bundleIdentifier ?? ""
    let name = AgentText.line(front.localizedName, max: 200)
    let map = frame.map
    let read = elements && AXIsProcessTrusted()
    let mouse = NSEvent.mouseLocation
    // Null when the pointer is on another display than the one observed.
    let cursor = map.frame(fromAppKit: mouse, primaryHeight: AgentDisplays.primaryHeight)
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let snapshot = LiveElements.snapshot(pid: pid, map: map, elements: read, budget: 0.45)
      let jpeg = LiveCapture.encode(frame.image, budget: AgentWire.maxFrameBase64 - 16 * 1024)
      DispatchQueue.main.async {
        guard let self, self.pending[id] != nil else { return }
        // Secure input, a lock or a protected app may have started during the read and encode.
        if let reason = self.withheldReason() {
          self.reply(id, "observe", ["withheld": reason])
          self.capture.flush()
          return
        }
        guard self.capture.filterStillValid(), self.capture.currentFrame(frame),
              frame.view?.matches(pid: pid, window: snapshot.window?.id) == true,
              self.observeDisplay()?.displayID == map.displayID else {
          return retry("capture context changed during encoding")
        }
        guard let jpeg else {
          self.fail(id, "observe", "too_large")
          return
        }
        self.observationCount += 1
        let obs = "o\(self.observationCount)"
        let workArea = NSScreen.screens.first { AgentDisplays.id($0) == map.displayID }
          .map { AgentLayout.quartz($0.visibleFrame, primaryHeight: AgentDisplays.primaryHeight) }
        let observation = AgentObservation(id: obs, map: map, t: frame.t, pid: pid, bundleID: bundle,
                                           window: snapshot.window?.id, elements: snapshot.elements,
                                           focused: snapshot.focused, created: frame.t / 1000,
                                           focusElement: snapshot.focusElement, appName: name, inputs: inputs,
                                           acts: acts, windowFrame: snapshot.windowFrame, workArea: workArea,
                                           focusOnOtherDisplay: snapshot.focusOnOtherDisplay)
        self.remember(observation)
        if AgentRules.renewFocus(elements: elements, observedActs: acts, posted: self.actsPosted) {
          self.expectedFocus = (obs, AgentExpectedFocus.observed(in: observation))
        }
        var body: AgentJSONObject = [
          "obs": obs, "frame": ["jpeg": jpeg, "width": map.frameWidth, "height": map.frameHeight],
          "t": frame.t, "app": ["name": name, "bundleId": AgentText.line(bundle, max: 255), "pid": Int(pid)],
          "elements": snapshot.elements.map(\.json), "controlsComplete": snapshot.controlsComplete,
          "ageMs": max(0, Int((self.helperTime - frame.t).rounded())),
        ]
        if snapshot.focusOnOtherDisplay { body["focusOnOtherDisplay"] = true }
        if let yieldedFrom { body["yieldedFrom"] = yieldedFrom }
        if let cursor, cursor.x >= 0, cursor.y >= 0, cursor.x < CGFloat(map.frameWidth),
           cursor.y < CGFloat(map.frameHeight) {
          body["cursor"] = ["x": Int(cursor.x.rounded(.down)), "y": Int(cursor.y.rounded(.down))]
        } else {
          body["cursor"] = NSNull()
        }
        // Only for local proof of window creation and closure, never sent to a planner.
        if let ids = frame.view?.windows, ids.count <= 64 { body["visibleWindows"] = ids.map(Int.init) }
        body["window"] = snapshot.window.map { ["id": Int($0.id), "title": $0.title] as AgentJSONObject } ?? NSNull()
        body["focused"] = snapshot.focused?.json ?? NSNull()
        self.reply(id, "observe", body)
      }
    }
  }

  private func remember(_ observation: AgentObservation) {
    observations[observation.id] = observation
    observationOrder.append(observation.id)
    while observationOrder.count > 8 { observations[observationOrder.removeFirst()] = nil }
  }

  private func act(_ id: Int, obs: String, command: AgentCommand, dryRun: Bool, actId: String?,
                   focusObs: String? = nil) {
    let admission = AgentRules.admitAct(mode: mode, dryRun: dryRun)
    guard admission.allowed else {
      fail(id, "act", "guide_mode")
      return
    }
    guard let observation = current(id, "act", obs) else { return }
    if let n = command.element, observation.element(n) == nil {
      fail(id, "act", "bad_request")
      return
    }
    if let point = command.point, point.x >= observation.map.frameWidth || point.y >= observation.map.frameHeight {
      fail(id, "act", "bad_request")
      return
    }
    // Round 2, C4: an act cancelled before its result is still on the input queue until it ends.
    guard !pending.values.contains(where: { $0.op == "act" }), input.inFlight == 0 else {
      fail(id, "act", "busy")
      return
    }
    let t = { [weak self] in self?.helperTime ?? 0 }
    let refuse: (String) -> Void = { [weak self] reason in
      self?.reply(id, "act", ["outcome": "refused", "reason": reason, "t": t()])
    }
    if case .wait(let ms) = command {
      pending[id] = Pending(op: "act") { [weak self] in self?.reply(id, "act", ["outcome": "stopped", "t": t()]) }
      DispatchQueue.main.asyncAfter(deadline: .now() + Double(ms) / 1000) { [weak self] in
        self?.reply(id, "act", ["outcome": "done", "t": t()])
      }
      return
    }
    var held: (obs: String, command: AgentCommand, until: TimeInterval)?
    if !admission.simulate {
      held = approval
      approval = nil
      // Bound to the frame, or after an approval to the approval (the pointer went to the pill).
      let counts = takeover.inputs
      if let reason = AgentRules.admitInput(command, obs: obs, actId: actId, uncertain: uncertain || input.uncertain,
                                            posted: postedActs, approval: held, now: now,
                                            baseline: held == nil ? observation.inputs : approvalPresses,
                                            inputs: held == nil ? counts.all : counts.presses) {
        return refuse(reason)
      }
      // Round 2, H2: 1.5 s without the person's input first. An approved step was answered on
      // the pill and is bound to no press since, which is stricter.
      if held == nil && !takeover.quiet { return refuse("person_input") }
    }
    if !admission.simulate && !takeover.running { return refuse("no_tap") }
    if !observation.permitsOnDisplay(command) { return refuse("unknown_target") }
    if takeover.paused { return refuse("paused") }
    if IsSecureEventInputEnabled() { return refuse("secure_input") }
    guard let front = NSWorkspace.shared.frontmostApplication else { return refuse("no_front_app") }
    let bundle = front.bundleIdentifier ?? ""
    if AgentExclusions.isHost(pid: front.processIdentifier, bundle: bundle, url: front.bundleURL) {
      return refuse("persi_front")
    }
    if AgentExclusions.isProtected(front) { return refuse("denied_app") }
    if let outcome = AgentRules.approvedFront(approved: held != nil, frontPid: front.processIdentifier,
                                              observedPid: observation.pid) {
      reply(id, "act", ["outcome": outcome, "t": t()])
      return
    }
    switch command {
    case .type, .press, .typeElement:
      if AgentPolicy.isTerminal(bundle) { return refuse("terminal") }
      if front.processIdentifier != observation.pid {
        reply(id, "act", ["outcome": "stale_target", "t": t()])
        return
      }
    default: break
    }
    // An editor's integrated terminal: `type #N` aimed at it is refused like a terminal app.
    if case .typeElement(let n, _) = command, AgentPolicy.isTerminalHost(bundle),
       let element = observation.element(n), AgentPolicy.isTerminalElement(role: element.role, name: element.name) {
      return refuse("terminal")
    }
    // Keys and text go where focus is now; the input queue reads it again and binds it to what
    // the desktop judged: a newer look's focus, the observed focus, or the element this helper
    // focused since.
    let focus: AgentExpectedFocus?
    switch AgentRules.focusSource(obs: obs, focusObs: focusObs, focusLook: focusObs.flatMap { observations[$0] }
                                    .map { (pid: $0.pid, created: $0.created, acts: $0.acts,
                                            stale: $0.stale(display: AgentDisplays.map(for: $0.map.displayID), now: now)) },
                                  observed: (pid: observation.pid, created: observation.created), actsPosted: actsPosted,
                                  tracked: expectedFocus?.obs == obs, observedActs: observation.acts) {
    case .refuse:
      reply(id, "act", ["outcome": "stale_target", "t": t()])
      return
    case .look:
      focus = focusObs.flatMap { observations[$0] }.flatMap { AgentExpectedFocus.observed(in: $0) }
    case .tracked:
      focus = expectedFocus?.focus
    case .unnamed:
      focus = nil
    case .observation:
      focus = AgentExpectedFocus.observed(in: observation)
    }
    // Rechecks have a new observation ID. Verify both the latest read and
    // the plan's original binding on the input queue, against the same object.
    pending[id] = Pending(op: "act") { [weak self] in self?.reply(id, "act", ["outcome": "stopped", "t": t()]) }
    takeover.setWorking(true)
    if !admission.simulate {
      inputEpoch = requestEpoch
      capture.beginInput()
      // A short insertion can miss the global grid. Compare only the
      // bounded field region, and never retain a crop from the prior step.
      let textArea: CGRect?
      switch command {
      case .typeElement(let n, _): textArea = observation.element(n)?.pixels
      case .type:
        // Short focus observations deliberately have no element list.
        textArea = focus.flatMap { AgentAX(budget: 0.1).frame($0.element) }
          .map { LiveElements.pixels($0, map: observation.map) }
      default: textArea = nil
      }
      capture.watchGuide(textArea, localOnly: command.verb == "type" || command.verb == "typeElement")
    }
    input.perform(command, observation: observation, simulate: admission.simulate, focus: focus,
                  pinned: admission.simulate ? nil : expectedFocus?.focus,
                  terminalHost: AgentPolicy.isTerminalHost(bundle), approved: held != nil) {
      [weak self] outcome, reason, times in
      DispatchQueue.main.async {
        guard let self else { return }
        if !admission.simulate {
          self.capture.endInput()
          if outcome == "unknown_effect" || reason == "release_failed" { self.uncertain = true }
          // A step refused before anything posted may be tried again on a fresh frame.
          if outcome != "refused" && outcome != "stale_target" {
            self.actsPosted += 1
            if let actId {
              self.postedActs.insert(actId)
              self.postedOrder.append(actId)
              while self.postedOrder.count > 512 { self.postedActs.remove(self.postedOrder.removeFirst()) }
            }
            // A rejected recheck must not replace the pin with the field it rejected.
            self.moveFocus(obs: obs, observation: observation, command: command, outcome: outcome, from: focus)
          }
        }
        var body: AgentJSONObject = ["outcome": outcome, "t": t()]
        if let reason { body["reason"] = reason }
        if let posted = times.posted { body["postT"] = (posted * 10_000).rounded() / 10 }
        if let effect = times.effect { body["effectT"] = (effect * 10_000).rounded() / 10 }
        if times.focusedTarget && outcome == "done" { body["focusedTarget"] = true }
        if let app = times.opened, outcome == "done" {
          body["opened"] = ["bundleId": app.bundleID, "pid": Int(app.pid)]
        }
        if let acked = times.acked { body["ackT"] = (acked * 10_000).rounded() / 10 }
        self.reply(id, "act", body)
        // Round 2, H3: a key or button that could not be released ends the session, and the stop
        // names what may still be down so the desktop keeps control blocked.
        if reason == "release_failed" { self.stop("error") }
      }
    }
  }

  private func moveFocus(obs: String, observation: AgentObservation, command: AgentCommand, outcome: String,
                         from focus: AgentExpectedFocus?) {
    switch AgentRules.nextFocus(command, outcome: outcome) {
    case .keep: expectedFocus = (obs, focus)
    case .unknown: expectedFocus = (obs, nil)
    case .element(let n):
      expectedFocus = (obs, observation.element(n).map {
        AgentExpectedFocus(element: $0.element, role: $0.role, name: $0.name, window: observation.window)
      })
    }
  }

  // MARK: Cancel and stop

  private func abortPending(before id: Int) {
    for key in pending.keys.sorted() where key < id {
      // Round 2, C4: an act that already tried to post may complete when its release goes out;
      // it is answered as uncertain and no input follows until a new request.
      if pending[key]?.op == "act", input.inFlight > 0, input.attempted {
        uncertain = true
        reply(key, "act", ["outcome": "unknown_effect", "reason": "cancelled", "t": helperTime])
        continue
      }
      pending[key]?.abort()
      if let entry = pending[key] {
        // An abort that did not answer still ends its request.
        reply(key, entry.op, entry.op == "act" ? ["outcome": "stopped", "t": helperTime] : ["error": "stopped"])
      }
    }
  }

  private func cancel(_ id: Int) {
    approval = nil
    // Stop the queue first, so an act read as not yet posting cannot post after the answer.
    input.cancelAll()
    // Practice is exclusive. Cancel it even if the caller used a lower request ID.
    abortPending(before: practice == nil ? id : Int.max)
    companion.cancelAll()
    ink.clear()
    takeover.setWorking(false)
    input.afterCurrent { [weak self] in
      // Round 3, H3: what stays down comes from the same locked pass that tried to release it.
      let kept = AgentInputLedger.shared.releaseAllReport()
      DispatchQueue.main.async {
        guard let self else { return }
        // A final or typed request can arrive before the old act finishes.
        // A takeover or cancellation alone cannot clear an uncertain effect.
        if self.phase == .running && AgentRules.canResumeInput(requestEpoch: self.requestEpoch,
            inputEpoch: self.inputEpoch, idle: self.input.inFlight == 0, released: kept.isEmpty) {
          self.uncertain = false
          self.input.clearUncertain()
          self.expectedFocus = nil
        }
        self.reply(id, "cancel", AgentStopReport.cancelReply(kept: kept))
        if !kept.isEmpty { self.stop("error") }
      }
    }
  }

  func stop(_ reason: String) {
    guard phase != .stopped else { return }
    AgentStopLatch.shared.trip(reason)
    // Released now, under the ledger lock, so the stop can say whether anything stays down; the
    // latch keeps any new down out. The later passes catch a step that was mid-post.
    let released = AgentInputLedger.shared.releaseAll(tries: 3, pause: 0.02)
    input.afterCurrent { _ = AgentInputLedger.shared.releaseAll() }
    DispatchQueue.global(qos: .userInteractive).async { _ = AgentInputLedger.shared.releaseAll() }
    phase = .stopped
    voiceRequested = false
    listeningEnabled = false
    abortPending(before: Int.max)
    poll?.invalidate()
    takeover.stop()
    speech.stop()
    capture.stop()
    ink.clear()
    companion.hide()
    permissions.hideChecklist()
    if let localKeys { NSEvent.removeMonitor(localKeys) }
    localKeys = nil
    var event: AgentJSONObject = ["event": "stop", "reason": reason, "released": released]
    if !released { event["held"] = AgentStopReport.held(AgentInputLedger.shared.holding) }
    send(event)
    // The desktop terminates the helper; never outlive it for long. Until then a key that could
    // not be released is tried again (round 2, H3).
    if !released {
      for step in 1...39 {
        DispatchQueue.global(qos: .userInteractive).asyncAfter(deadline: .now() + Double(step) * 0.25) {
          _ = AgentInputLedger.shared.releaseAll()
        }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 10) { _exit(0) }
  }

  // MARK: Local events

  private func takeover(_ output: TakeoverMachine.Output) {
    switch output {
    case .stop: stop("escape")
    case .tapLost: stop("tap_lost")
    case .escape: escapeOnce()
    case .takeover:
      guard phase == .running else { return }
      input.cancelAll()
      // Round 2, C4: the act in flight settles as uncertain on the input queue when it had
      // posted anything; this holds input meanwhile.
      if input.inFlight > 0 && input.attempted { uncertain = true }
      companion.setPaused(true)
      emit(["event": "takeover"])
    case .idle:
      guard phase == .running else { return }
      companion.setPaused(false)
      emit(["event": "idle"])
    }
  }

  /// Another app came forward while a confirmation pill was up: the step it shows may now land
  /// in a different window, so the pill is cancelled.
  private func activated(_ pid: pid_t?) {
    guard let observed = confirmPid, companion.confirming else { return }
    if let pid, AgentRules.confirmSurvives(activated: pid, observed: observed) { return }
    approval = nil
    companion.dismissConfirm()
  }

  private func escapeOnce() {
    ink.clear()
    companion.escape()
    companion.showEscapeHint()
  }

  /// Without a tap, Esc works while a panel of this helper has the keyboard.
  private func localEscape() {
    if now - escapeAt <= TakeoverMachine.doubleEscape { stop("escape") } else {
      escapeAt = now
      escapeOnce()
    }
  }

  private func speechEvent(_ kind: String, _ utterance: Int, _ revision: Int, _ text: String,
                           spokeUntil: Double?) {
    guard phase == .running, listeningEnabled else { return }
    guard LiveAgentSpeech.authorized else { checkPermissions(); return }
    let words = AgentText.line(text, max: AgentWire.maxText)
    // An empty transcript retires any speculation for this utterance without
    // authorizing a new desktop request. Never adjust the UI on a partial.
    let (clean, change) = companion.routeSpeech(words, utterance: utterance, final: kind == "final")
    if kind == "partial" { companion.setPartial(words, utterance: utterance) } else {
      companion.endDictation(utterance, empty: words.isEmpty)
      if !words.isEmpty { lastRequest = now }
      if let change { companion.adjustReply(change) }
      if !clean.isEmpty { newRequest() }
    }
    var event: AgentJSONObject = ["event": kind, "utterance": utterance, "revision": revision, "text": clean]
    if kind == "final", !clean.isEmpty,
       let ago = AgentRules.audioEndMsAgo(spokeUntil: spokeUntil, now: ProcessInfo.processInfo.systemUptime) {
      event["audioEndMsAgo"] = ago
    }
    emit(event)
  }

  private func typed(_ raw: String, hasReply: Bool) {
    guard phase == .running else { return }
    let text = AgentText.typed(raw, max: AgentWire.maxText)
    guard !text.isEmpty else { return }
    lastRequest = now
    if let change = ReplyAdjustment.parse(text, hasReply: hasReply) {
      companion.adjustReply(change)
      return
    }
    newRequest()
    // The keys that typed this request went to this helper's panel: no quiet interval.
    takeover.forgive()
    emit(["event": "typed", "text": text])
  }

  /// A new request from the person: input may follow an uncertain effect again.
  private func newRequest() {
    requestEpoch += 1
    expectedFocus = nil
    if input.inFlight == 0 {
      uncertain = false
      input.clearUncertain()
    }
    approval = nil
  }

  private func mute(_ on: Bool) {
    guard phase == .running else { return }
    companion.setMuted(on)
    emit(["event": "mute", "on": on])
    speech.setMuted(on)
  }

  private func choose(_ chosen: AgentMode) {
    guard phase != .stopped, chosen != chosenMode else { return }
    chosenMode = chosen
    // Less acting applies now; more acting waits for the desktop's new start.
    mode = AgentMode.effective(current: mode, chosen: chosen)
    if phase == .ready { mode = chosen }
    permissions.updateChecklist(mode: mode, map: lastPermissions)
    companion.update(mode: chosen, possible: AgentPermissionReport.possibleModes(lastPermissions),
                     recipients: recipients)
    emit(["event": "mode", "mode": chosen.rawValue])
  }
}
