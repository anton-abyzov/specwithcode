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
  static let name = "Persi Hands"
  static let stop = "Stop \(name)"
}

// MARK: - Contract mirror

enum AgentWire {
  static let version = 1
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
  static let permissionActions = ["check", "request", "openPane", "reveal"]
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

  var required: [AgentPermission] {
    self == .guide ? [.microphone, .speech, .screen] : AgentPermission.allCases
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
    case .accessibility: return "Accessibility"
    case .inputMonitoring: return "Input Monitoring"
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
    mode.required.allSatisfy { map[$0]?.met == true }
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
    case "open":
      guard J.keys(c, ["verb", "name"]), let name = J.label(c["name"], AgentWire.maxOpenName) else { return nil }
      return .open(name)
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

enum AgentInk: Equatable {
  case point(x: Int, y: Int, label: String?)
  case highlight(x: Int, y: Int, w: Int, h: Int, label: String?)
  case circle(x: Int, y: Int, r: Int)
  case arrow(x1: Int, y1: Int, x2: Int, y2: Int)
  case clear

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
    case permissions(action: String, name: AgentPermission?)
    case start(mode: AgentMode, speak: Bool, recipients: [String])
    case observe(elements: Bool)
    case act(obs: String, command: AgentCommand, dryRun: Bool)
    case waitChange(after: Double, timeoutMs: Int)
    case fly(obs: String, x: Int, y: Int, label: String?)
    case ink(obs: String, ink: AgentInk)
    case confirm(obs: String, text: String, seconds: Int, x: Int?, y: Int?)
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
    case .permissions(let action, let name):
      result["action"] = action
      if let name { result["name"] = name.rawValue }
    case .start(let mode, let speak, let recipients):
      result["mode"] = mode.rawValue
      result["speak"] = speak
      result["recipients"] = recipients
    case .observe(let elements): result["elements"] = elements
    case .act(let obs, let command, let dryRun):
      result["obs"] = obs
      result["command"] = command.json
      result["dryRun"] = dryRun
    case .waitChange(let after, let timeoutMs):
      result["after"] = after
      result["timeoutMs"] = timeoutMs
    case .fly(let obs, let x, let y, let label):
      result["obs"] = obs
      result["x"] = x
      result["y"] = y
      if let label { result["label"] = label }
    case .ink(let obs, let ink):
      result["obs"] = obs
      result["shape"] = ink.shape
      result["geometry"] = ink.geometry
      if let label = ink.label { result["label"] = label }
    case .confirm(let obs, let text, let seconds, let x, let y):
      result["obs"] = obs
      result["text"] = text
      result["seconds"] = seconds
      if let x, let y {
        result["x"] = x
        result["y"] = y
      }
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
      guard J.keys(v, ["id", "op", "action"], ["name"]),
            let action = J.oneOf(AgentWire.permissionActions, v["action"]) else { return nil }
      if action == "check" { return v["name"] == nil ? make(.permissions(action: action, name: nil)) : nil }
      guard let name = J.oneOf(AgentWire.permissionNames, v["name"]).flatMap(AgentPermission.init(rawValue:)),
            action != "reveal" || name.canReveal else { return nil }
      return make(.permissions(action: action, name: name))
    case "start":
      guard J.keys(v, ["id", "op", "mode", "speak", "recipients"]),
            let mode = J.oneOf(AgentWire.modes, v["mode"]).flatMap(AgentMode.init(rawValue:)),
            let speak = J.bool(v["speak"]), let recipients = recipients(v["recipients"]), !recipients.isEmpty
      else { return nil }
      return make(.start(mode: mode, speak: speak, recipients: recipients))
    case "observe":
      guard J.keys(v, ["id", "op", "elements"]), let elements = J.bool(v["elements"]) else { return nil }
      return make(.observe(elements: elements))
    case "act":
      guard J.keys(v, ["id", "op", "obs", "command", "dryRun"]), let obs = obsID(v["obs"]),
            let command = AgentCommand.read(v["command"]), let dryRun = J.bool(v["dryRun"]) else { return nil }
      return make(.act(obs: obs, command: command, dryRun: dryRun))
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
      guard let obs = obsID(v["obs"]), let ink = AgentInk.read(v, extra: ["id", "op", "obs"]) else { return nil }
      return make(.ink(obs: obs, ink: ink))
    case "confirm":
      guard J.keys(v, ["id", "op", "obs", "text", "seconds"], ["x", "y"]), let obs = obsID(v["obs"]),
            let text = J.label(v["text"], 200), let seconds = J.int(v["seconds"], 3, 30),
            J.optional(v["x"], { coord($0) != nil }), J.optional(v["y"], { coord($0) != nil }),
            (v["x"] == nil) == (v["y"] == nil) else { return nil }
      return make(.confirm(obs: obs, text: text, seconds: seconds, x: coord(v["x"]), y: coord(v["y"])))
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
    guard J.keys(v, ["id", "op", "obs", "frame", "t", "cursor", "app", "window", "focused", "elements"]),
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
      return J.keys(v, ["id", "op", "outcome", "t"], ["reason"]) && J.oneOf(AgentWire.actOutcomes, v["outcome"]) != nil
        && J.num(v["t"], 0, AgentWire.maxT) != nil && J.optional(v["reason"], { reason($0) })
    case "waitChange":
      return J.keys(v, ["id", "op", "changed", "t"]) && J.bool(v["changed"]) != nil
        && J.num(v["t"], 0, AgentWire.maxT) != nil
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
      return J.keys(v, ["id", "op", "stopped", "released"]) && J.bool(v["stopped"]) != nil
        && J.bool(v["released"]) != nil
    default: return false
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
    case "partial", "final":
      return J.keys(v, ["event", "utterance", "revision", "text"]) && J.int(v["utterance"], 1, AgentWire.maxID) != nil
        && J.int(v["revision"], 1, AgentWire.maxID) != nil
        && J.label(v["text"], AgentWire.maxText, allowEmpty: true) != nil
    case "typed":
      guard J.keys(v, ["event", "text"]), let text = J.label(v["text"], AgentWire.maxText) else { return false }
      return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    case "mute": return J.keys(v, ["event", "on"]) && J.bool(v["on"]) != nil
    case "mode": return J.keys(v, ["event", "mode"]) && J.oneOf(AgentWire.modes, v["mode"]) != nil
    case "permissions": return J.keys(v, ["event", "permissions"]) && permissions(v["permissions"])
    case "takeover", "idle": return J.keys(v, ["event"])
    case "stop": return J.keys(v, ["event", "reason"]) && J.oneOf(AgentWire.stopReasons, v["reason"]) != nil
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

enum LiveAgentEntry {
  private static var keep: [AnyObject] = []

  /// Stop locally, release every key and button this helper pressed, try to say why, then exit.
  static func emergencyExit(_ reason: String, channel: AgentChannel?) -> Never {
    let first = AgentStopLatch.shared.trip(reason)
    _ = AgentInputLedger.shared.releaseAll()
    if first, let channel, let record = AgentWire.encode(["event": "stop", "reason": reason]) {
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

/// Pure rules the controller applies before any effect; AgentTests covers them.
enum AgentRules {
  /// Whether a key press may go to the focus as it is now: nil to post, "stale" when focus left the
  /// observed app, or a refusal. The desktop judged the frame's focus, which an earlier line may
  /// have moved.
  static func pressFocus(_ focus: (pid: pid_t, focused: AgentFocused)?, pid: pid_t, terminalHost: Bool) -> String? {
    guard let focus else { return terminalHost ? "terminal" : nil }
    if focus.pid != pid { return "stale" }
    if focus.focused.isSecure { return "secure_field" }
    if terminalHost && AgentPolicy.isTerminalElement(role: focus.focused.role, name: focus.focused.name) {
      return "terminal"
    }
    return nil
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
  private var speak = true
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
  private var escapeAt: TimeInterval = -10
  private var localKeys: Any?
  private let access = LiveAccess()
  private let permissions = LivePermissions()
  private let capture = LiveCapture()
  private let input = LiveInput()
  private let takeover = LiveTakeover()
  private let speech = LiveAgentSpeech()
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
      self?.speechEvent("partial", utterance, revision, text)
    }
    speech.onFinal = { [weak self] utterance, revision, text in
      self?.speechEvent("final", utterance, revision, text)
    }
    speech.onListening = { [weak self] listening in self?.companion.setListening(listening) }
    companion.onStop = { [weak self] in self?.stop("stop_button") }
    companion.onMute = { [weak self] on in self?.mute(on) }
    companion.onTyped = { [weak self] text in self?.typed(text) }
    companion.onMode = { [weak self] chosen in self?.choose(chosen) }
    companion.onSpeaking = { [weak self] speaking in
      if speaking { self?.speech.suspend() } else { self?.speech.resume(after: 0.3) }
    }
    permissions.onStop = { [weak self] in self?.stop("stop_button") }
    permissions.onMode = { [weak self] chosen in self?.choose(chosen) }
    permissions.onChange = { [weak self] in self?.checkPermissions() }
    permissions.tapProbe = { LiveTakeover.probe() }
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
    case .permissions(let action, let name): permissionsRequest(id, action: action, name: name)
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
    switch request.body {
    case .observe(let elements): observe(id, elements: elements)
    case .act(let obs, let command, let dryRun): act(id, obs: obs, command: command, dryRun: dryRun)
    case .waitChange(let after, let timeout):
      pending[id] = Pending(op: "waitChange") { [weak self] in self?.fail(id, "waitChange", "stopped") }
      capture.waitChange(after: after, timeout: Double(timeout) / 1000) { [weak self] changed, t in
        self?.reply(id, "waitChange", ["changed": changed, "t": t])
      }
    case .fly(let obs, let x, let y, let label):
      guard let observation = current(id, "fly", obs) else { return }
      guard x < observation.map.frameWidth, y < observation.map.frameHeight else {
        fail(id, "fly", "bad_request")
        return
      }
      pending[id] = Pending(op: "fly") { [weak self] in self?.companion.abortFlight() }
      let target = observation.map.appKit(CGPoint(x: x, y: y), primaryHeight: AgentDisplays.primaryHeight)
      companion.fly(to: target, label: label) { [weak self] landed in
        self?.reply(id, "fly", ["landed": landed])
      }
    case .ink(let obs, let shape):
      guard let observation = current(id, "ink", obs) else { return }
      guard shape.fits(width: observation.map.frameWidth, height: observation.map.frameHeight) else {
        fail(id, "ink", "bad_request")
        return
      }
      reply(id, "ink", ["drawn": ink.draw(shape, map: observation.map, now: now), "t": helperTime])
    case .confirm(let obs, let text, let seconds, let x, let y):
      guard let observation = current(id, "confirm", obs) else { return }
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
      pending[id] = Pending(op: "confirm") { [weak self] in self?.companion.dismissConfirm() }
      companion.confirm(text: text, seconds: seconds, near: near) { [weak self] answer in
        self?.reply(id, "confirm", ["answer": answer])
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
    if permissions.checklistVisible || phase == .running { checkPermissions() }
    if phase == .running && now - lastRequest > 120 { stop("idle_timeout") }
  }

  private func checkPermissions() {
    guard phase != .stopped else { return }
    let map = permissions.snapshot()
    if map != lastPermissions {
      lastPermissions = map
      emit(["event": "permissions", "permissions": AgentPermissionReport.json(map)])
    }
    permissions.updateChecklist(mode: mode, map: map)
    if phase == .running && !AgentPermissionReport.ready(mode, map) { stop("permission_revoked") }
  }

  private func permissionsRequest(_ id: Int, action: String, name: AgentPermission?) {
    let report = { [weak self] in
      guard let self else { return }
      let map = self.permissions.snapshot()
      self.reply(id, "permissions", ["permissions": AgentPermissionReport.json(map)])
      self.checkPermissions()
    }
    switch action {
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
      guard let name, mode.required.contains(name) else {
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
      guard AgentPermissionReport.ready(next, lastPermissions), next == .guide || takeover.running else {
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
    // Act and Dry run need the takeover tap; Guide keeps Esc in its own panels without it.
    let tapped = takeover.start()
    if !tapped && mode != .guide {
      phase = .ready
      fail(id, "start", "no_permission")
      return
    }
    capture.exclusions = AgentExclusions.current()
    capture.prepare(display: AgentDisplays.underPointer()) { [weak self] ok in
      guard let self else { return }
      guard self.phase == .starting else { return }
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
                          recipients: recipients, speechAvailable: LiveAgentSpeech.available)
      if LiveAgentSpeech.available { self.speech.start() }
      self.reply(id, "start", ["started": true])
    }
  }

  // MARK: Observe and act

  private func withheldReason() -> String? {
    let front = NSWorkspace.shared.frontmostApplication
    let bundle = front?.bundleIdentifier ?? ""
    let host = front.map { AgentExclusions.isHost(pid: $0.processIdentifier, bundle: bundle, url: $0.bundleURL) }
    let screensaver = !NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.ScreenSaver.Engine")
      .isEmpty
    let unlocked = LiveController.unlocked(CGSessionCopyCurrentDictionary() as? [String: Any]) && !screensaver
      && bundle != "com.apple.loginwindow"
    return AgentRules.withheld(stopped: phase == .stopped || AgentStopLatch.shared.tripped,
                               screen: permissions.snapshot()[.screen] == .granted,
                               secureInput: IsSecureEventInputEnabled(), unlocked: unlocked,
                               hostFront: host ?? false, deniedFront: AgentPolicy.isDenied(bundle))
  }

  private func observe(_ id: Int, elements: Bool) {
    guard pending.values.contains(where: { $0.op == "observe" }) == false else {
      fail(id, "observe", "busy")
      return
    }
    if let reason = withheldReason() {
      reply(id, "observe", ["withheld": reason])
      return
    }
    guard let display = AgentDisplays.underPointer() else {
      reply(id, "observe", ["withheld": "no_display"])
      return
    }
    pending[id] = Pending(op: "observe") { [weak self] in self?.fail(id, "observe", "stopped") }
    capture.exclusions = AgentExclusions.current()
    capture.prepare(display: display) { [weak self] _ in
      guard let self else { return }
      self.capture.latest(for: display.displayID, wait: 0.8) { frame in
        self.observed(id, elements: elements, frame: frame)
      }
    }
  }

  private func observed(_ id: Int, elements: Bool, frame: AgentFrame?) {
    guard pending[id] != nil else { return }
    if let reason = withheldReason() {
      reply(id, "observe", ["withheld": reason])
      return
    }
    guard let frame, let front = NSWorkspace.shared.frontmostApplication else {
      reply(id, "observe", ["withheld": "no_frame"])
      return
    }
    let pid = front.processIdentifier
    let bundle = front.bundleIdentifier ?? ""
    let name = AgentText.line(front.localizedName, max: 200)
    let map = frame.map
    let read = elements && AXIsProcessTrusted()
    let mouse = NSEvent.mouseLocation
    let cursor = map.frame(fromAppKit: mouse, primaryHeight: AgentDisplays.primaryHeight)
    observationCount += 1
    let obs = "o\(observationCount)"
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let snapshot = LiveElements.snapshot(pid: pid, map: map, elements: read, budget: 0.45)
      let jpeg = LiveCapture.encode(frame.image, budget: AgentWire.maxFrameBase64 - 16 * 1024)
      DispatchQueue.main.async {
        guard let self, self.pending[id] != nil else { return }
        guard let jpeg else {
          self.fail(id, "observe", "too_large")
          return
        }
        let observation = AgentObservation(id: obs, map: map, t: frame.t, pid: pid, bundleID: bundle,
                                           window: snapshot.window?.id, elements: snapshot.elements,
                                           focused: snapshot.focused, created: self.now)
        self.remember(observation)
        var body: AgentJSONObject = [
          "obs": obs, "frame": ["jpeg": jpeg, "width": map.frameWidth, "height": map.frameHeight],
          "t": frame.t, "app": ["name": name, "bundleId": AgentText.line(bundle, max: 255), "pid": Int(pid)],
          "elements": snapshot.elements.map(\.json),
        ]
        if let cursor, cursor.x >= 0, cursor.y >= 0, cursor.x < CGFloat(map.frameWidth),
           cursor.y < CGFloat(map.frameHeight) {
          body["cursor"] = ["x": Int(cursor.x.rounded(.down)), "y": Int(cursor.y.rounded(.down))]
        } else {
          body["cursor"] = NSNull()
        }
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

  private func act(_ id: Int, obs: String, command: AgentCommand, dryRun: Bool) {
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
    guard !pending.values.contains(where: { $0.op == "act" }) else {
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
    if !admission.simulate && !takeover.running { return refuse("no_tap") }
    if takeover.paused { return refuse("paused") }
    if IsSecureEventInputEnabled() { return refuse("secure_input") }
    guard let front = NSWorkspace.shared.frontmostApplication else { return refuse("no_front_app") }
    let bundle = front.bundleIdentifier ?? ""
    if AgentExclusions.isHost(pid: front.processIdentifier, bundle: bundle, url: front.bundleURL) {
      return refuse("persi_front")
    }
    if AgentPolicy.isDenied(bundle) { return refuse("denied_app") }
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
    // Keys go where focus is now, which may not be where the desktop judged it: read it again.
    if case .press = command, !admission.simulate {
      switch AgentRules.pressFocus(LiveElements.systemFocus(), pid: observation.pid,
                                   terminalHost: AgentPolicy.isTerminalHost(bundle)) {
      case "stale": return reply(id, "act", ["outcome": "stale_target", "t": t()])
      case let reason?: return refuse(reason)
      case nil: break
      }
    }
    pending[id] = Pending(op: "act") { [weak self] in self?.reply(id, "act", ["outcome": "stopped", "t": t()]) }
    takeover.setWorking(true)
    input.perform(command, observation: observation, simulate: admission.simulate) { [weak self] outcome, reason in
      DispatchQueue.main.async {
        var body: AgentJSONObject = ["outcome": outcome, "t": t()]
        if let reason { body["reason"] = reason }
        self?.reply(id, "act", body)
      }
    }
  }

  // MARK: Cancel and stop

  private func abortPending(before id: Int) {
    for key in pending.keys.sorted() where key < id {
      pending[key]?.abort()
      if let entry = pending[key] {
        // An abort that did not answer still ends its request.
        reply(key, entry.op, entry.op == "act" ? ["outcome": "stopped", "t": helperTime] : ["error": "stopped"])
      }
    }
  }

  private func cancel(_ id: Int) {
    abortPending(before: id)
    input.cancelAll()
    companion.cancelAll()
    ink.clear()
    takeover.setWorking(false)
    input.afterCurrent { [weak self] in
      let released = AgentInputLedger.shared.releaseAll()
      DispatchQueue.main.async { self?.reply(id, "cancel", ["stopped": true, "released": released]) }
    }
  }

  func stop(_ reason: String) {
    guard phase != .stopped else { return }
    AgentStopLatch.shared.trip(reason)
    input.afterCurrent { _ = AgentInputLedger.shared.releaseAll() }
    DispatchQueue.global(qos: .userInteractive).async { _ = AgentInputLedger.shared.releaseAll() }
    phase = .stopped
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
    send(["event": "stop", "reason": reason])
    // The desktop terminates the helper; never outlive it for long.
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
      companion.setPaused(true)
      emit(["event": "takeover"])
    case .idle:
      guard phase == .running else { return }
      companion.setPaused(false)
      emit(["event": "idle"])
    }
  }

  private func escapeOnce() {
    ink.clear()
    companion.escape()
  }

  /// Without a tap, Esc works while a panel of this helper has the keyboard.
  private func localEscape() {
    if now - escapeAt <= 1 { stop("escape") } else {
      escapeAt = now
      escapeOnce()
    }
  }

  private func speechEvent(_ kind: String, _ utterance: Int, _ revision: Int, _ text: String) {
    guard phase == .running else { return }
    let clean = AgentText.line(text, max: AgentWire.maxText)
    if kind == "partial" { companion.setPartial(clean) } else {
      companion.setPartial("")
      if !clean.isEmpty { lastRequest = now }
    }
    emit(["event": kind, "utterance": utterance, "revision": revision, "text": clean])
  }

  private func typed(_ raw: String) {
    guard phase == .running else { return }
    let text = AgentText.line(raw, max: AgentWire.maxText)
    guard !text.isEmpty else { return }
    lastRequest = now
    emit(["event": "typed", "text": text])
  }

  private func mute(_ on: Bool) {
    guard phase == .running else { return }
    speech.setMuted(on)
    companion.setMuted(on)
    emit(["event": "mute", "on": on])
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
