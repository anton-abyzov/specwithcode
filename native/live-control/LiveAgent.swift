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
  static let name = "Persi Jarvis"
  static let stop = "Stop \(name)"
}

// MARK: - Contract mirror

enum AgentWire {
  static let version = 7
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
  /// The text window's font: a system design or an installed family name, and its size in points.
  static let maxTextFont = 64
  static let textSizes = 12...160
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
                             "handoff", "apps", "folders", "openContext", "focusFrame", "facts", "waitTarget",
                             "micWatch", "quiet", "recordable", "listen", "textWindow", "cloudSpeech",
                             "localSpeech", "speechBackup", "labels", "chords", "files", "showInput", "windowTargets",
                             "talkShortcut", "confirmNote", "micStop"]
  static let withheld = ["secure_input", "locked", "persi_front", "denied_app", "no_permission", "no_display",
                         "no_frame", "stopped", "other_app", "shared_app_away"]
  static let actOutcomes = ["done", "refused", "stale_target", "unknown_effect", "stopped"]
  static let confirmAnswers = ["approve", "cancel", "timeout"]
  static let handoffAnswers = ["send", "cancel"]
  static let helperErrors = ["bad_request", "version_mismatch", "not_started", "already_started", "no_permission",
                             "unknown_observation", "stale_observation", "guide_mode", "busy", "stopped",
                             "too_large", "unsupported", "internal", "cancelled"]
  static let stopReasons = ["escape", "stop_button", "lock", "sleep", "user_switch", "quit", "tap_lost",
                            "pipe_closed", "permission_revoked", "idle_timeout", "error"]
  static let ops = ["hello", "permissions", "start", "observe", "act", "waitChange", "fly", "ink", "confirm",
                    "handoff", "say", "state", "cancel", "apps", "folders", "facts", "recordable", "listen", "textWindow", "speechKey",
                    "labels", "showInput", "windowTargets", "selectWindow"]
  // t83 gestures: kept in their own lists, as protocol.ts keeps them, and joined where read.
  static let gestureCapabilities = ["drag", "draw", "inkText", "inkPath", "inkStay", "place", "hitTest", "windowFrame"]
  static let gestureOps = ["hitTest"]
  static let gestureInkShapes = ["text", "path"]
  static let gestureReasons = ["draw_on_control", "draw_off_window", "drag_other_app", "drop_target_changed",
                               "released_mid_drag", "gesture_too_long", "gesture_blocked_by_companion", "use_click",
                               "human_check", "signature_field", "layout_windows", "layout_not_running",
                               "layout_overlap", "layout_clamped", "draw_moves_files"]
  static let inkColours = ["red", "orange", "yellow", "green", "blue", "purple", "pink", "white", "black", "gray"]
  static let dragModifiers = ["shift", "alt"]
  // 1953 GPT-Live voice: kept in their own lists, as protocol.ts keeps them, and joined where read.
  static let voiceCapabilities = ["liveVoice", "heard"]
  static let voiceOps = ["voicePlay", "voiceStop", "heard"]
  static var allOps: [String] { ops + gestureOps + voiceOps }
  static var allCapabilities: [String] { capabilities + gestureCapabilities + voiceCapabilities }
  /// GPT-Live audio on both wires: 24 kHz mono PCM16 little endian, 20 ms microphone frames, at
  /// most 200 ms in one chunk, and the reply counts as over after 300 ms with nothing queued.
  static let liveVoiceBackend = "openai-live"
  static let voiceSampleRate = 24_000
  static let voiceFrameMs = 20
  static let maxVoiceChunkBytes = 9_600
  static let voicePlayHoldMs = 300

  /// The PCM of a voice chunk, as protocol.ts `isVoicePcm` reads it: padded base64 of a non-empty
  /// whole number of samples within the cap.
  static func voicePCM(_ value: Any?) -> Data? {
    guard let text = value as? String, !text.isEmpty, text.utf8.count <= (maxVoiceChunkBytes + 2) / 3 * 4,
          text.utf8.count % 4 == 0,
          text.range(of: #"^[A-Za-z0-9+/]*={0,2}\z"#, options: .regularExpression) != nil,
          let data = Data(base64Encoded: text), !data.isEmpty, data.count % 2 == 0,
          data.count <= maxVoiceChunkBytes else { return nil }
    return data
  }

  // Gesture limits from limits.ts; AgentTests compares each.
  static let maxStrokes = 64
  static let maxStrokePoints = 4000
  static let maxGestureMs = 20_000
  static let gestureHz = 125
  static let drawSpeed = 700
  static let minDrawSpeed = 100
  static let maxDrawSpeed = 3000
  static let travelSpeed = 2400
  static let dragSpeed = 1200
  static let maxDragVia = 16
  static let maxDragHoldMs = 3000
  static let minDragMs = 100
  static let maxDragMs = 10_000
  static let strokeDownMs = 30
  static let strokeUpMs = 20
  static let dragEndMs = 120
  static let dragNudgePx = 6
  static let gestureEaseMs = 40
  static let minStrokePx = 8
  static let maxHandwriteText = 80
  static let maxInkText = 200
  static let maxInkTextLines = 3
  static let minInkTextSize = 8
  static let maxInkTextSize = 200
  static let maxInkWidth = 24
  static let maxInkStay = 32
  static let inkStayMs = 300_000
  static let maxPlace = 4
  static let minPlacePercent = 10
  static let changeKinds = ["frame", "region", "element"]
  static let utteranceEnds = ["silence", "noise", "cap", "finish"]
  /// Why one utterance used the recognizer on this Mac in place of the chosen backend.
  static let speechFallbackReasons = ["no_key", "connect_failed", "timeout", "provider_error", "expired", "lost",
                                      "model_missing", "model_failed", "not_built"]
  /// Why the OpenAI speech secret needs renewing.
  static let speechKeyLostReasons = ["expired", "no_key"]

  /// A speech backend id, as protocol.ts `SPEECH_BACKEND` reads it.
  static func speechBackend(_ value: Any?) -> String? {
    guard let text = value as? String,
          text.range(of: #"^[a-z0-9][a-z0-9-]{0,39}\z"#, options: .regularExpression) != nil else { return nil }
    return text
  }

  /// An absolute folder with no control characters, as protocol.ts `speechModelFolder` reads it.
  static func speechModel(_ value: Any?) -> String? {
    guard let text = value as? String, text.utf16.count <= 1024,
          text.range(of: #"^/[^\x00-\x1f\x7f]+\z"#, options: .regularExpression) != nil else { return nil }
    return text
  }
  static let maxFolderResults = 20
  // Capability `labels` and `chords`; AgentTests compares each with protocol.ts.
  static let maxLabelMarks = 12
  static let maxLabelFlags = 16
  static let maxLabelToken = 64
  static let maxLabelSkips = 8
  static let maxLabelItems = 400
  static let maxLabelName = 300
  static let maxLabelDocument = 2048
  static let maxChordPending = 80
  static let maxFolderQuery = 100
  static let maxFolderPath = 1024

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

extension Dictionary where Key == AgentPermission, Value == AgentPermissionState {
  /// Voice can use Speech Recognition as it stands: granted, not needed, or only Apple's backup
  /// under another backend, which then hears alone.
  func speechMet(_ role: AppleSpeechRole = .current) -> Bool {
    role == .backup || self[.speech]?.met == true
  }
}

/// OpenAI speech keys in a session: which loss still counts, and when a press waits for the first.
enum AgentSpeechKeys {
  /// After hello the first key normally comes within a few seconds; a press later than this is
  /// not held, because a refused or failed first key would never come.
  static let firstKeyWindow: TimeInterval = 10

  /// A loss reported for key `lost` (the link's count of keys set) still counts unless a newer key
  /// was accepted since. Pure.
  static func lossIsCurrent(lost: Int, accepted: Int) -> Bool { lost >= accepted }

  /// A mic press waits for the first key only when it alone could hear: Apple is the backup but not
  /// allowed, the microphone works, no key came yet, and it is still early in the session. Pure.
  static func holdsForFirstKey(role: AppleSpeechRole, micReady: Bool, appleAllowed: Bool, cloudKey: Bool,
                               accepted: Int, sinceHello: TimeInterval, unavailable: Bool = false) -> Bool {
    !unavailable && role == .backup && micReady && !appleAllowed && !cloudKey && accepted == 0
      && sinceHello >= 0 && sinceHello < firstKeyWindow
  }
}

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
    if ready(mode, map) { return [.microphone, .speech].filter { map[$0] != .notRequired } }
    return mode.required.filter { name in
      guard name == .inputMonitoring else { return true }
      if map[name] == .notRequired { return false }
      return mode == .guide || map[.accessibility] == .granted
    }
  }

  enum Update { case keep, stopSession, disableVoice, nothingToHear, finishVoiceSetup }

  /// Losing voice retires any unfinished utterance. Losing control, capture or the stop
  /// tap ends the entire session. Reauthorization alone never starts a new microphone.
  /// `hears` is false when nothing could hear the next turn (`LiveAgentSpeech.backupHears`):
  /// OpenAI has no key and Speech Recognition, its backup, was turned off.
  static func update(_ mode: AgentMode, _ map: AgentPermissionMap, listening: Bool,
                     settingUp: Bool, role: AppleSpeechRole = .current, hears: Bool = true) -> Update {
    guard ready(mode, map) else { return .stopSession }
    let granted = map[.microphone] == .granted && map.speechMet(role)
    if listening && !granted { return .disableVoice }
    if listening && !hears { return .nothingToHear }
    if !listening && settingUp && granted { return .finishVoiceSetup }
    return .keep
  }

  static func possibleModes(_ map: AgentPermissionMap) -> [AgentMode] {
    [AgentMode.guide, .act, .dryRun].filter { ready($0, map) }
  }
}

enum AgentButton: String { case left, right, middle }

/// A whole frame pixel of one look.
struct AgentPoint: Equatable {
  let x: Int
  let y: Int

  var json: AgentJSONObject { ["x": x, "y": y] }

  static func read(_ raw: Any?) -> AgentPoint? {
    guard let p = raw as? AgentJSONObject, AgentJSON.keys(p, ["x", "y"]),
          let x = AgentJSON.int(p["x"], 0, AgentWire.maxCoord), let y = AgentJSON.int(p["y"], 0, AgentWire.maxCoord)
    else { return nil }
    return AgentPoint(x: x, y: y)
  }

  /// Strokes as `strokeList` in protocol.ts reads them: 1 to `max` strokes of frame points, at
  /// most 4000 points in all.
  static func strokes(_ raw: Any?, max: Int) -> [[AgentPoint]]? {
    guard let list = raw as? [Any], (1...max).contains(list.count) else { return nil }
    var out: [[AgentPoint]] = []
    var points = 0
    for item in list {
      guard let stroke = item as? [Any] else { return nil }
      let read = stroke.compactMap(AgentPoint.read)
      guard read.count == stroke.count else { return nil }
      points += read.count
      guard points <= AgentWire.maxStrokePoints else { return nil }
      out.append(read)
    }
    return out
  }

  static func json(_ strokes: [[AgentPoint]]) -> [[AgentJSONObject]] { strokes.map { $0.map(\.json) } }
}

/// What a `hitTest` showed at a drag's drop before the act (protocol.ts `DropExpect`).
struct AgentDropExpect: Equatable {
  let bundleId: String
  let role: String
  let name: String
}

/// Capability `drag`: press, hold, move through `via`, stay still over the target, release.
struct AgentDrag: Equatable {
  let x1: Int, y1: Int, x2: Int, y2: Int
  let via: [AgentPoint]
  let button: AgentButton
  let holdMs: Int
  let ms: Int?
  let mods: [String]
  let expect: AgentDropExpect?

  var start: AgentPoint { AgentPoint(x: x1, y: y1) }
  var end: AgentPoint { AgentPoint(x: x2, y: y2) }
  var points: [AgentPoint] { [start] + via + [end] }
}

/// Capability `draw`: left-button strokes in frame pixels; `chars` only for handwriting.
struct AgentDraw: Equatable {
  let strokes: [[AgentPoint]]
  let speed: Int
  let source: String
  let chars: Int?
}

/// A `place` slot: a named part of the visible area, whole percentages, or the window's own place.
enum AgentWindowSlot: Equatable {
  case named(String)
  case percent(x: Int, y: Int, w: Int, h: Int)
  case same
}

enum AgentPlaceDisplay: Equatable {
  case same, main, other
  case index(Int)
}

/// Capability `labels`: the reads whose walk still runs off the main queue, answered or not, and
/// whether an end that came during one of them is owed when the last of them finishes. An end
/// never switches accessibility off under a running read. Main queue only.
struct AgentLabelsSwitch: Equatable {
  private(set) var running = Set<Int>()
  private(set) var endOwed = false

  /// A read starts. It takes over an end owed to an older read: its own end switches back.
  mutating func start(_ id: Int) {
    running.insert(id)
    endOwed = false
  }

  /// An end came: true when it switches back now. Otherwise it is owed to the running reads.
  mutating func end() -> Bool {
    guard running.isEmpty else {
      endOwed = true
      return false
    }
    return true
  }

  /// A read's walk ended: true when the switch goes back now. That is when no other read still
  /// runs and either an end is owed or this read was cancelled or stopped while it ran (its
  /// cancel may have switched back before this read switched on).
  mutating func finish(_ id: Int, abandoned: Bool) -> Bool {
    running.remove(id)
    guard running.isEmpty, endOwed || abandoned else { return false }
    endOwed = false
    return true
  }

  /// A stop switches back itself; nothing stays owed.
  mutating func stop() { endOwed = false }
}

/// The second stroke of a two-stroke shortcut and the label that shows the app waits for it.
/// `within`: the DOM id or class of the node the label is searched in (VS Code's status bar);
/// nil searches the whole front window.
struct AgentChord: Equatable {
  let keys: [String]
  let pending: String
  var within: String? = nil
}

struct AgentPlaceTarget: Equatable {
  let bundleId: String
  let title: String?
  let slot: AgentWindowSlot
  let display: AgentPlaceDisplay
}

enum AgentCommand: Equatable {
  case move(x: Int, y: Int)
  case click(x: Int, y: Int, button: AgentButton, count: Int)
  case scroll(x: Int, y: Int, dx: Int, dy: Int)
  case type(String)
  /// `then`, capability `chords`: a second stroke posted only after its pending state shows.
  case press([String], then: AgentChord? = nil)
  case wait(Int)
  case open(String)
  /// A plain folder (`AgentFolderPath.allowed`) in the app with this bundle id, or Finder when nil.
  /// Only the desktop writes the path; this helper checks the disk again before opening it.
  case openFolder(path: String, app: String?)
  /// One source file (`AgentFilePath.allowed`) in the code editor with this bundle id, or in the
  /// file's default app when nil and that app is a code editor. Only the desktop writes the path;
  /// this helper checks the disk and the app again and never runs the file.
  case openFile(path: String, app: String?)
  /// A public https page (`AgentVisit.isURL`) in the default browser, or in the named app.
  case visit(url: String, app: String?)
  case arrange(AgentLayout, [String])
  /// The front window only; see `AgentWindow`.
  case window(AgentWindowAction)
  case pressElement(Int)
  case typeElement(Int, String)
  case focusElement(Int)
  case drag(AgentDrag)
  case draw(AgentDraw)
  /// Built only by the desktop, with bundle ids it resolved; checked whole before any window moves.
  case place([AgentPlaceTarget])

  var verb: String {
    switch self {
    case .move: return "move"
    case .click: return "click"
    case .scroll: return "scroll"
    case .type: return "type"
    case .press: return "press"
    case .wait: return "wait"
    case .open: return "open"
    case .openFolder: return "openFolder"
    case .openFile: return "openFile"
    case .visit: return "visit"
    case .arrange: return "arrange"
    case .window: return "window"
    case .pressElement: return "pressElement"
    case .typeElement: return "typeElement"
    case .focusElement: return "focusElement"
    case .drag: return "drag"
    case .draw: return "draw"
    case .place: return "place"
    }
  }

  /// Every frame point a drag or draw touches, for the frame bound check.
  var gesturePoints: [AgentPoint]? {
    switch self {
    case .drag(let drag): return drag.points
    case .draw(let draw): return draw.strokes.flatMap { $0 }
    default: return nil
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
    case .press(let keys, let then):
      guard let then else { return ["verb": verb, "keys": keys] }
      var second: AgentJSONObject = ["keys": then.keys, "pending": then.pending]
      if let within = then.within { second["within"] = within }
      return ["verb": verb, "keys": keys, "then": second]
    case .wait(let ms): return ["verb": verb, "ms": ms]
    case .open(let name): return ["verb": verb, "name": name]
    case .openFolder(let path, let app): return ["verb": verb, "path": path, "app": app ?? NSNull()]
    case .openFile(let path, let app): return ["verb": verb, "path": path, "app": app ?? NSNull()]
    case .visit(let url, let app): return ["verb": verb, "url": url, "app": app ?? NSNull()]
    case .arrange(let layout, let apps): return ["verb": verb, "layout": layout.rawValue, "apps": apps]
    case .window(let action): return ["verb": verb, "action": action.rawValue]
    case .pressElement(let n), .focusElement(let n): return ["verb": verb, "n": n]
    case .typeElement(let n, let text): return ["verb": verb, "n": n, "text": text]
    case .drag(let d):
      var body: AgentJSONObject = ["verb": verb, "x1": d.x1, "y1": d.y1, "x2": d.x2, "y2": d.y2,
                                   "via": d.via.map(\.json), "button": d.button.rawValue, "holdMs": d.holdMs,
                                   "ms": d.ms.map { $0 as Any } ?? NSNull(), "mods": d.mods]
      if let e = d.expect { body["expect"] = ["bundleId": e.bundleId, "role": e.role, "name": e.name] }
      return body
    case .draw(let d):
      var body: AgentJSONObject = ["verb": verb, "strokes": AgentPoint.json(d.strokes), "speed": d.speed,
                                   "source": d.source]
      if let chars = d.chars { body["chars"] = chars }
      return body
    case .place(let targets):
      return ["verb": verb, "targets": targets.map { target -> AgentJSONObject in
        let slot: Any
        switch target.slot {
        case .named(let name): slot = name
        case .same: slot = "same"
        case .percent(let x, let y, let w, let h): slot = ["x": x, "y": y, "w": w, "h": h]
        }
        let display: Any
        switch target.display {
        case .same: display = "same"
        case .main: display = "main"
        case .other: display = "other"
        case .index(let n): display = n
        }
        return ["bundleId": target.bundleId, "title": target.title.map { $0 as Any } ?? NSNull(), "slot": slot,
                "display": display]
      }]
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
      guard J.keys(c, ["verb", "keys"], ["then"]), let names = keyList(c["keys"], max: 5) else { return nil }
      guard c["then"] != nil else { return .press(names) }
      guard let t = c["then"] as? AgentJSONObject, J.keys(t, ["keys", "pending"], ["within"]),
            let second = keyList(t["keys"], max: 3),
            let pending = J.label(t["pending"], AgentWire.maxChordPending) else { return nil }
      // Sent means one token of the label mark rule: empty, null or a bad token is refused.
      guard t["within"] != nil else { return .press(names, then: AgentChord(keys: second, pending: pending)) }
      guard let within = AgentLabels.token(t["within"]) else { return nil }
      return .press(names, then: AgentChord(keys: second, pending: pending, within: within))
    case "wait":
      guard J.keys(c, ["verb", "ms"]), let ms = J.int(c["ms"], 0, AgentWire.maxWaitMs) else { return nil }
      return .wait(ms)
    case "arrange":
      guard J.keys(c, ["verb", "layout", "apps"]), let raw = c["layout"] as? String,
            let layout = AgentLayout(rawValue: raw), let apps = c["apps"] as? [String],
            apps.count == (layout == .pair ? 2 : 0),
            apps.allSatisfy({ J.label($0, AgentWire.maxOpenName) != nil }) else { return nil }
      return .arrange(layout, apps)
    case "window":
      guard J.keys(c, ["verb", "action"]), let raw = c["action"] as? String,
            let action = AgentWindowAction(rawValue: raw) else { return nil }
      return .window(action)
    case "open":
      guard J.keys(c, ["verb", "name"]), let name = J.label(c["name"], AgentWire.maxOpenName) else { return nil }
      return .open(name)
    case "openFolder":
      guard J.keys(c, ["verb", "path", "app"]), let path = c["path"] as? String, AgentFolderPath.allowed(path)
      else { return nil }
      if c["app"] is NSNull { return .openFolder(path: path, app: nil) }
      guard let app = J.label(c["app"], 255), AgentAppIndex.validBundleID(app) else { return nil }
      return .openFolder(path: path, app: app)
    case "openFile":
      guard J.keys(c, ["verb", "path", "app"]), let path = c["path"] as? String, AgentFilePath.allowed(path)
      else { return nil }
      if c["app"] is NSNull { return .openFile(path: path, app: nil) }
      guard let app = J.label(c["app"], 255), AgentAppIndex.validBundleID(app) else { return nil }
      return .openFile(path: path, app: app)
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
    case "drag": return readDrag(c).map(AgentCommand.drag)
    case "draw": return readDraw(c).map(AgentCommand.draw)
    case "place": return readPlace(c).map(AgentCommand.place)
    default:
      return nil
    }
  }

  /// 1...max canonical key names.
  static func keyList(_ raw: Any?, max: Int) -> [String]? {
    guard let keys = raw as? [Any], (1...max).contains(keys.count) else { return nil }
    let names = keys.compactMap { $0 as? String }
    guard names.count == keys.count, names.allSatisfy(AgentWire.isCanonicalKey) else { return nil }
    return names
  }

  /// Mirror of `readDrag`: every limit of a `drag` line again, the plan's time included.
  static func readDrag(_ c: AgentJSONObject) -> AgentDrag? {
    typealias J = AgentJSON
    let coord = { (value: Any?) in J.int(value, 0, AgentWire.maxCoord) }
    guard J.keys(c, ["verb", "x1", "y1", "x2", "y2", "via", "button", "holdMs", "ms", "mods"], ["expect"]),
          let x1 = coord(c["x1"]), let y1 = coord(c["y1"]), let x2 = coord(c["x2"]), let y2 = coord(c["y2"]),
          x1 != x2 || y1 != y2, let rawVia = c["via"] as? [Any], rawVia.count <= AgentWire.maxDragVia,
          let button = J.oneOf(["left", "right", "middle"], c["button"]).flatMap(AgentButton.init(rawValue:)),
          let hold = J.int(c["holdMs"], 0, AgentWire.maxDragHoldMs),
          c["ms"] is NSNull || J.int(c["ms"], AgentWire.minDragMs, AgentWire.maxDragMs) != nil,
          let rawMods = c["mods"] as? [Any] else { return nil }
    let via = rawVia.compactMap(AgentPoint.read)
    let mods = rawMods.compactMap { J.oneOf(AgentWire.dragModifiers, $0) }
    guard via.count == rawVia.count, mods.count == rawMods.count, Set(mods).count == mods.count else { return nil }
    var expect: AgentDropExpect?
    if c["expect"] != nil {
      guard let e = c["expect"] as? AgentJSONObject, J.keys(e, ["bundleId", "role", "name"]),
            let bundle = J.label(e["bundleId"], 255), AgentAppIndex.validBundleID(bundle),
            let role = J.label(e["role"], AgentWire.maxRole),
            let name = J.label(e["name"], AgentWire.maxElementName, allowEmpty: true) else { return nil }
      expect = AgentDropExpect(bundleId: bundle, role: role, name: name)
    }
    let drag = AgentDrag(x1: x1, y1: y1, x2: x2, y2: y2, via: via, button: button, holdMs: hold,
                         ms: J.int(c["ms"], AgentWire.minDragMs, AgentWire.maxDragMs), mods: mods, expect: expect)
    return AgentGesture.dragPlan(drag).ms <= AgentWire.maxGestureMs ? drag : nil
  }

  /// Mirror of `readDraw`: strokes, points, short strokes, speed and the plan's time.
  static func readDraw(_ c: AgentJSONObject) -> AgentDraw? {
    typealias J = AgentJSON
    guard J.keys(c, ["verb", "strokes", "speed", "source"], ["chars"]),
          let strokes = AgentPoint.strokes(c["strokes"], max: AgentWire.maxStrokes),
          let speed = J.int(c["speed"], AgentWire.minDrawSpeed, AgentWire.maxDrawSpeed),
          let source = J.oneOf(["path", "handwrite"], c["source"]) else { return nil }
    let chars = J.int(c["chars"], 1, AgentWire.maxHandwriteText)
    guard source == "handwrite" ? chars != nil : c["chars"] == nil else { return nil }
    guard AgentGesture.strokesRefusal(strokes) == nil else { return nil }
    let draw = AgentDraw(strokes: strokes, speed: speed, source: source, chars: chars)
    return AgentGesture.drawPlan(draw.strokes, speed: speed).ms <= AgentWire.maxGestureMs ? draw : nil
  }

  /// Mirror of `readPlace`: 1 to 4 resolved windows, each slot and display valid, checked whole.
  static func readPlace(_ c: AgentJSONObject) -> [AgentPlaceTarget]? {
    typealias J = AgentJSON
    guard J.keys(c, ["verb", "targets"]), let list = c["targets"] as? [Any],
          (1...AgentWire.maxPlace).contains(list.count) else { return nil }
    var targets: [AgentPlaceTarget] = []
    for item in list {
      guard let t = item as? AgentJSONObject, J.keys(t, ["bundleId", "title", "slot", "display"]),
            let bundle = J.label(t["bundleId"], 255), AgentAppIndex.validBundleID(bundle) else { return nil }
      var title: String?
      if !(t["title"] is NSNull) {
        guard let text = J.label(t["title"], AgentWire.maxOpenName) else { return nil }
        title = text
      }
      let slot: AgentWindowSlot
      if let name = t["slot"] as? String {
        if name == "same" { slot = .same } else if AgentWindowSlots.names.contains(name) { slot = .named(name) } else {
          return nil
        }
      } else if let p = t["slot"] as? AgentJSONObject, J.keys(p, ["x", "y", "w", "h"]),
                let x = J.int(p["x"], 0, 100), let y = J.int(p["y"], 0, 100), let w = J.int(p["w"], 0, 100),
                let h = J.int(p["h"], 0, 100), AgentWindowSlots.isPercent(x: x, y: y, w: w, h: h) {
        slot = .percent(x: x, y: y, w: w, h: h)
      } else { return nil }
      let display: AgentPlaceDisplay
      switch t["display"] {
      case let text as String where text == "same": display = .same
      case let text as String where text == "main": display = .main
      case let text as String where text == "other": display = .other
      default:
        guard let n = J.int(t["display"], 1, 16) else { return nil }
        display = .index(n)
      }
      targets.append(AgentPlaceTarget(bundleId: bundle, title: title, slot: slot, display: display))
    }
    return AgentWindowSlots.checkPlacement(targets) == nil ? targets : nil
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
  /// Capability `inkText`: words with their top left at x y and a cap height of `size` frame
  /// pixels; with `hand`, the desktop's handwriting strokes, drawn with a write-on.
  case text(x: Int, y: Int, size: Int, text: String, colour: String, hand: Bool, stay: Bool, strokes: [[AgentPoint]]?)
  /// Capability `inkPath`: strokes in frame pixels, `width` 1 to 24 px.
  case path(strokes: [[AgentPoint]], colour: String, width: Int, stay: Bool)
  case clear

  /// The same frame-pixel targets as the desktop lesson, including an arrow's tip.
  var guideArea: CGRect? {
    switch self {
    case .point(let x, let y, _), .arrow(_, _, let x, let y):
      return CGRect(x: x - 24, y: y - 24, width: 48, height: 48)
    case .highlight(let x, let y, let w, let h, _): return CGRect(x: x, y: y, width: w, height: h)
    case .circle(let x, let y, let r): return CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)
    case .text(let x, let y, let size, let text, _, _, _, let strokes):
      if let strokes { return AgentGesture.box(strokes.flatMap { $0 }) }
      let lines = text.split(separator: "\n", omittingEmptySubsequences: false)
      let widest = lines.map(\.count).max() ?? 0
      return CGRect(x: x, y: y, width: max(1, widest * size * 7 / 10), height: max(1, lines.count * size * 3 / 2))
    case .path(let strokes, _, _, _): return AgentGesture.box(strokes.flatMap { $0 })
    case .clear: return nil
    }
  }

  /// A mark that lasts until `clear`, Esc, Stop, the session's end or 5 minutes.
  var stays: Bool {
    switch self {
    case .text(_, _, _, _, _, _, let stay, _), .path(_, _, _, let stay): return stay
    default: return false
    }
  }

  /// The colour a text or path mark carries itself.
  var ownColour: String? {
    switch self {
    case .text(_, _, _, _, let colour, _, _, _), .path(_, let colour, _, _): return colour
    default: return nil
    }
  }

  var shape: String {
    switch self {
    case .point: return "point"
    case .highlight: return "highlight"
    case .circle: return "circle"
    case .arrow: return "arrow"
    case .text: return "text"
    case .path: return "path"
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
    case .text(let x, let y, let size, _, _, _, _, _): return ["x": x, "y": y, "size": size]
    case .path(let strokes, _, _, _): return ["strokes": AgentPoint.json(strokes)]
    case .clear: return [:]
    }
  }

  /// The keys beside `shape` and `geometry` a text or path mark carries on the wire.
  var extra: AgentJSONObject {
    switch self {
    case .text(_, _, _, let text, let colour, let hand, let stay, let strokes):
      var body: AgentJSONObject = ["text": text, "colour": colour, "hand": hand, "stay": stay]
      if let strokes { body["strokes"] = AgentPoint.json(strokes) }
      return body
    case .path(_, let colour, let width, let stay): return ["colour": colour, "width": width, "stay": stay]
    default: return [:]
    }
  }

  /// Geometry inside a frame of this size. The wire reader already checked the largest frame.
  func fits(width: Int, height: Int) -> Bool {
    switch self {
    case .point(let x, let y, _): return x < width && y < height
    case .highlight(let x, let y, let w, let h, _): return x + w <= width && y + h <= height
    case .circle(let x, let y, let r): return x + r <= width - 1 && y + r <= height - 1
    case .arrow(let x1, let y1, let x2, let y2): return max(x1, x2) < width && max(y1, y2) < height
    case .text(let x, let y, _, _, _, _, _, let strokes):
      return x < width && y < height && (strokes ?? []).allSatisfy { $0.allSatisfy { $0.x < width && $0.y < height } }
    case .path(let strokes, _, _, _): return strokes.allSatisfy { $0.allSatisfy { $0.x < width && $0.y < height } }
    case .clear: return true
    }
  }

  /// Ink text: at most 200 characters on at most 3 lines, no tab or carriage return, not blank.
  static func inkText(_ value: Any?) -> String? {
    guard let text = AgentJSON.text(value, AgentWire.maxInkText),
          !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !text.contains("\t"), !text.contains("\r"),
          text.split(separator: "\n", omittingEmptySubsequences: false).count <= AgentWire.maxInkTextLines
    else { return nil }
    return text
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
    // The four first shapes take an optional colour from the ink set.
    let colour = J.optional(v["colour"], { J.oneOf(AgentWire.inkColours, $0) != nil })
    switch v["shape"] as? String {
    case "point":
      let named = label()
      guard J.keys(v, base, ["label", "colour"]), J.keys(g, ["x", "y"]), let x = coord(g["x"]), let y = coord(g["y"]),
            named.ok, colour else { return nil }
      return .point(x: x, y: y, label: named.value)
    case "highlight":
      let named = label()
      let edge = AgentWire.maxFrameEdge
      guard J.keys(v, base, ["label", "colour"]), J.keys(g, ["x", "y", "w", "h"]), let x = coord(g["x"]),
            let y = coord(g["y"]), let w = J.int(g["w"], 1, edge), let h = J.int(g["h"], 1, edge),
            x + w <= edge, y + h <= edge, named.ok, colour else { return nil }
      return .highlight(x: x, y: y, w: w, h: h, label: named.value)
    case "circle":
      guard J.keys(v, base, ["colour"]), J.keys(g, ["x", "y", "r"]), let x = coord(g["x"]), let y = coord(g["y"]),
            let r = J.int(g["r"], 1, AgentWire.maxInkRadius), x - r >= 0, y - r >= 0,
            x + r <= AgentWire.maxCoord, y + r <= AgentWire.maxCoord, colour else { return nil }
      return .circle(x: x, y: y, r: r)
    case "arrow":
      guard J.keys(v, base, ["colour"]), J.keys(g, ["x1", "y1", "x2", "y2"]), let x1 = coord(g["x1"]),
            let y1 = coord(g["y1"]), let x2 = coord(g["x2"]), let y2 = coord(g["y2"]),
            x1 != x2 || y1 != y2, colour else { return nil }
      return .arrow(x1: x1, y1: y1, x2: x2, y2: y2)
    case "text":
      guard J.keys(v, base + ["text", "colour", "hand", "stay"], ["strokes"]), J.keys(g, ["x", "y", "size"]),
            let x = coord(g["x"]), let y = coord(g["y"]),
            let size = J.int(g["size"], AgentWire.minInkTextSize, AgentWire.maxInkTextSize),
            let text = inkText(v["text"]), let paint = J.oneOf(AgentWire.inkColours, v["colour"]),
            let hand = J.bool(v["hand"]), let stay = J.bool(v["stay"]) else { return nil }
      // Hand-drawn text carries its strokes; system-font text carries none.
      if hand {
        guard let strokes = AgentPoint.strokes(v["strokes"], max: AgentWire.maxStrokes * 4) else { return nil }
        return .text(x: x, y: y, size: size, text: text, colour: paint, hand: true, stay: stay, strokes: strokes)
      }
      guard v["strokes"] == nil else { return nil }
      return .text(x: x, y: y, size: size, text: text, colour: paint, hand: false, stay: stay, strokes: nil)
    case "path":
      guard J.keys(v, base + ["colour", "width", "stay"]), J.keys(g, ["strokes"]),
            let strokes = AgentPoint.strokes(g["strokes"], max: AgentWire.maxStrokes),
            let paint = J.oneOf(AgentWire.inkColours, v["colour"]),
            let width = J.int(v["width"], 1, AgentWire.maxInkWidth), let stay = J.bool(v["stay"]) else { return nil }
      return .path(strokes: strokes, colour: paint, width: width, stay: stay)
    case "clear":
      guard J.keys(v, base), J.keys(g, []) else { return nil }
      return .clear
    default:
      return nil
    }
  }
}

/// An initial focus read still pins the actual AX object and clears prior approvals.
/// Only a recheck is allowed to keep the previous binding.
enum AgentLookDetail {
  case controls, focus, recheck

  init?(_ value: Any?) {
    if let flag = AgentJSON.bool(value) { self = flag ? .controls : .recheck }
    else if value as? String == "focus" { self = .focus }
    else { return nil }
  }

  var json: Any {
    if self == .focus { return "focus" }
    return self == .controls
  }
}

struct AgentRequest {
  enum Body {
    /// `speechBackend`: the speech to text the desktop chose. `speechModel`: the folder of the
    /// local model, for `parakeet-v3` only.
    case hello(version: Int, mode: AgentMode, speechBackend: String? = nil, speechModel: String? = nil)
    case permissions(action: String, name: AgentPermission?, sample: Data? = nil, inline: String? = nil)
    case start(mode: AgentMode, speak: Bool, recipients: [String], share: AgentShareRequest, talkShortcut: String? = nil)
    /// `yield`: when Persi (or with `any` a protected app) is in front, bring the app used last forward.
    /// `document`: capability `files`, the desktop asks for a code editor's document. A desktop
    /// that never asks never receives one.
    case observe(elements: AgentLookDetail, yield: AgentYield? = nil, document: Bool = false)
    /// `focusObs`: a newer look (often a focus recheck) whose focus keys and text must go to.
    case act(obs: String, command: AgentCommand, dryRun: Bool, actId: String?, focusObs: String? = nil)
    /// `obs` with `region` (frame pixels of that look) or `element`: the acted place (fix 1).
    case waitChange(after: Double, timeoutMs: Int, obs: String? = nil, region: CGRect? = nil, element: Int? = nil)
    case fly(obs: String, x: Int, y: Int, label: String?)
    /// `colour`: the ink set colour of a point, highlight, circle or arrow; text and path carry their own.
    case ink(obs: String, ink: AgentInk, target: Int?, colour: String? = nil)
    case confirm(obs: String, text: String, seconds: Int, x: Int?, y: Int?, action: AgentCommand?, note: String? = nil)
    case handoff(text: String, destination: String)
    case say(text: String, speak: Bool, windowQuestion: Bool = false)
    case state(state: String, label: String?, transcript: String?, recipient: String?)
    case cancel(generation: Int)
    case apps(since: Int?)
    case folders(query: String, limit: Int)
    case facts(openBundle: String?, frontOnly: Bool)
    case hitTest(obs: String, x: Int, y: Int)
    /// Show the overlay windows to screen recordings and sharing (`true`) or hide them (`false`).
    case recordable(on: Bool)
    case listen(on: Bool, shortcut: Bool = false, reason: String? = nil, forgetKey: Bool = false)
    /// The separate text window: shown or not, font, size and the reset counter (display only).
    case textWindow(visible: Bool, font: String, size: Int, reset: Int)
    /// Capability `cloudSpeech`: a short-lived secret for a cloud speech backend. Never logged.
    case speechKey(secret: String, model: String)
    /// Capability `liveVoice`: one GPT-Live reply chunk to queue, in `seq` order.
    case voicePlay(seq: Int, pcm: Data)
    /// Capability `liveVoice`: drop queued reply audio now; with `fallback` this Mac's recognizer
    /// and system voice serve until the next hello.
    case voiceStop(fallback: Bool)
    /// Capability `heard`: show the person's own words in the bar, the bubble and the text window,
    /// or only Persi's replies. Display only.
    case heard(visible: Bool)
    /// Capability `speechBackup`: desktop tells the helper no OpenAI key is coming right now.
    case speechKeyUnavailable
    /// A "Show the bar" click in Persi: the field takes the keyboard; `hold` keeps replies up.
    case showInput(hold: Bool, card: CGRect? = nil)
    case windowTargets
    case selectWindow(ticket: Int, target: UInt32?, larger: Bool)
    /// Capability `labels`: the named nodes under `marks` in a test host's front window. A node
    /// that matches one of `skips` is left out with its subtree; empty when none was sent.
    case labels(marks: [String], flags: [String], skips: [String])
    /// Puts back the accessibility switch of every process `labels` switched on.
    case labelsEnd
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
    case .apps: return "apps"
    case .folders: return "folders"
    case .facts: return "facts"
    case .hitTest: return "hitTest"
    case .recordable: return "recordable"
    case .listen: return "listen"
    case .textWindow: return "textWindow"
    case .speechKey, .speechKeyUnavailable: return "speechKey"
    case .voicePlay: return "voicePlay"
    case .voiceStop: return "voiceStop"
    case .heard: return "heard"
    case .labels, .labelsEnd: return "labels"
    case .showInput: return "showInput"
    case .windowTargets: return "windowTargets"
    case .selectWindow: return "selectWindow"
    }
  }

  /// The request as JSON again; AgentTests checks it round-trips every valid fixture.
  var json: AgentJSONObject {
    var result: AgentJSONObject = ["id": id, "op": op]
    switch body {
    case .hello(let version, let mode, let speechBackend, let speechModel):
      result["version"] = version
      result["mode"] = mode.rawValue
      if let speechBackend { result["speechBackend"] = speechBackend }
      if let speechModel { result["speechModel"] = speechModel }
    case .permissions(let action, let name, let sample, let inline):
      if let inline { result["inline"] = inline }
      if let sample { result["sample"] = sample.base64EncodedString() }
      result["action"] = action
      if let name { result["name"] = name.rawValue }
    case .start(let mode, let speak, let recipients, let share, let talkShortcut):
      if let talkShortcut { result["talkShortcut"] = talkShortcut }
      result["mode"] = mode.rawValue
      result["speak"] = speak
      result["recipients"] = recipients
      result["share"] = share.json
    case .observe(let elements, let scope, let document):
      result["elements"] = elements.json
      if let scope { result["yield"] = scope.rawValue }
      if document { result["document"] = true }
    case .act(let obs, let command, let dryRun, let actId, let focusObs):
      result["obs"] = obs
      result["command"] = command.json
      result["dryRun"] = dryRun
      if let actId { result["actId"] = actId }
      if let focusObs { result["focusObs"] = focusObs }
    case .waitChange(let after, let timeoutMs, let obs, let region, let element):
      result["after"] = after
      result["timeoutMs"] = timeoutMs
      if let obs { result["obs"] = obs }
      if let region {
        result["region"] = ["x": Int(region.minX), "y": Int(region.minY), "w": Int(region.width), "h": Int(region.height)]
      }
      if let element { result["element"] = element }
    case .fly(let obs, let x, let y, let label):
      result["obs"] = obs
      result["x"] = x
      result["y"] = y
      if let label { result["label"] = label }
    case .ink(let obs, let ink, let target, let colour):
      result["obs"] = obs
      if let target { result["target"] = target }
      result["shape"] = ink.shape
      result["geometry"] = ink.geometry
      if let label = ink.label { result["label"] = label }
      if let colour { result["colour"] = colour }
      result.merge(ink.extra) { $1 }
    case .confirm(let obs, let text, let seconds, let x, let y, let action, let note):
      result["obs"] = obs
      result["text"] = text
      result["seconds"] = seconds
      if let x, let y {
        result["x"] = x
        result["y"] = y
      }
      if let action { result["action"] = action.json }
      if let note { result["note"] = note }
    case .handoff(let text, let destination):
      result["text"] = text
      result["destination"] = destination
    case .say(let text, let speak, let question):
      if question { result["windowQuestion"] = true }
      result["text"] = text
      result["speak"] = speak
    case .state(let state, let label, let transcript, let recipient):
      result["state"] = state
      if let label { result["label"] = label }
      if let transcript { result["transcript"] = transcript }
      if let recipient { result["recipient"] = recipient }
    case .cancel(let generation): result["generation"] = generation
    case .apps(let since): if let since { result["since"] = since }
    case .folders(let query, let limit):
      result["query"] = query
      result["limit"] = limit
    case .facts(let bundle, let frontOnly):
      if let bundle { result["openBundle"] = bundle }
      if frontOnly { result["frontOnly"] = true }
    case .hitTest(let obs, let x, let y):
      result["obs"] = obs
      result["x"] = x
      result["y"] = y
    case .recordable(let on): result["on"] = on
    case .listen(let on, let shortcut, let reason, let forgetKey):
      result["on"] = on
      if shortcut { result["shortcut"] = true }
      if let reason { result["reason"] = reason }
      if forgetKey { result["forgetKey"] = true }
    case .textWindow(let visible, let font, let size, let reset):
      result["visible"] = visible
      result["font"] = font
      result["size"] = size
      result["reset"] = reset
    case .speechKey(let secret, let model):
      result["secret"] = secret
      result["model"] = model
    case .voicePlay(let seq, let pcm):
      result["seq"] = seq
      result["pcm"] = pcm.base64EncodedString()
    case .voiceStop(let fallback):
      if fallback { result["fallback"] = true }
    case .heard(let visible): result["visible"] = visible
    case .speechKeyUnavailable:
      result["unavailable"] = true
    case .labels(let marks, let flags, let skips):
      result["marks"] = marks
      result["flags"] = flags
      if !skips.isEmpty { result["skips"] = skips }
    case .labelsEnd: result["end"] = true
    case .showInput(let hold, let card):
      result["hold"] = hold
      if let card { result["card"] = ["x": Int(card.minX), "y": Int(card.minY), "w": Int(card.width), "h": Int(card.height)] }
    case .windowTargets: break
    case .selectWindow(let ticket, let target, let larger):
      result["ticket"] = ticket
      if let target { result["target"] = Int(target) } else { result["target"] = larger ? "bigger" : "smaller" }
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
      guard J.keys(v, ["id", "op", "version", "mode"], ["speechBackend", "speechModel"]),
            let version = J.int(v["version"], 1, AgentWire.maxID),
            let mode = J.oneOf(AgentWire.modes, v["mode"]).flatMap(AgentMode.init(rawValue:)),
            v["speechBackend"] == nil || AgentWire.speechBackend(v["speechBackend"]) != nil,
            v["speechModel"] == nil || AgentWire.speechModel(v["speechModel"]) != nil else { return nil }
      return make(.hello(version: version, mode: mode, speechBackend: AgentWire.speechBackend(v["speechBackend"]),
                         speechModel: AgentWire.speechModel(v["speechModel"])))
    case "speechKey":
      if J.keys(v, ["id", "op", "unavailable"]), J.bool(v["unavailable"]) == true {
        return make(.speechKeyUnavailable)
      }
      // Printable ASCII without spaces, as protocol.ts `SPEECH_SECRET` and `SPEECH_MODEL` read them.
      guard J.keys(v, ["id", "op", "secret", "model"]), let secret = v["secret"] as? String,
            secret.range(of: #"^[\x21-\x7e]{1,512}\z"#, options: .regularExpression) != nil,
            let model = v["model"] as? String,
            model.range(of: #"^[a-z0-9][a-z0-9.-]{0,63}\z"#, options: .regularExpression) != nil else { return nil }
      return make(.speechKey(secret: secret, model: model))
    case "voicePlay":
      guard J.keys(v, ["id", "op", "seq", "pcm"]), let seq = J.int(v["seq"], 1, AgentWire.maxID),
            let pcm = AgentWire.voicePCM(v["pcm"]) else { return nil }
      return make(.voicePlay(seq: seq, pcm: pcm))
    case "voiceStop":
      guard J.keys(v, ["id", "op"], ["fallback"]), v["fallback"] == nil || J.bool(v["fallback"]) == true else { return nil }
      return make(.voiceStop(fallback: v["fallback"] != nil))
    case "heard":
      guard J.keys(v, ["id", "op", "visible"]), let visible = J.bool(v["visible"]) else { return nil }
      return make(.heard(visible: visible))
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
      guard J.keys(v, ["id", "op", "mode", "speak", "recipients", "share"], ["talkShortcut"]),
            let share = AgentShareRequest.read(v["share"]),
            J.optional(v["talkShortcut"], { J.label($0, 64)?.range(of: #"^(?:[A-Za-z0-9]+\+)+[A-Za-z0-9]+$"#, options: .regularExpression) != nil }),
            let mode = J.oneOf(AgentWire.modes, v["mode"]).flatMap(AgentMode.init(rawValue:)),
            let speak = J.bool(v["speak"]), let recipients = recipients(v["recipients"]), !recipients.isEmpty
      else { return nil }
      return make(.start(mode: mode, speak: speak, recipients: recipients, share: share, talkShortcut: v["talkShortcut"] as? String))
    case "observe":
      guard J.keys(v, ["id", "op", "elements"], ["yield", "document"]), let elements = AgentLookDetail(v["elements"]),
            J.optional(v["yield"], { J.oneOf(AgentYield.allCases.map(\.rawValue), $0) != nil }),
            J.optional(v["document"], { J.bool($0) == true }) else { return nil }
      return make(.observe(elements: elements, yield: (v["yield"] as? String).flatMap(AgentYield.init(rawValue:)),
                           document: v["document"] != nil))
    case "act":
      guard J.keys(v, ["id", "op", "obs", "command", "dryRun"], ["actId", "focusObs"]), let obs = obsID(v["obs"]),
            let command = AgentCommand.read(v["command"]), let dryRun = J.bool(v["dryRun"]),
            J.optional(v["actId"], { obsID($0) != nil }), J.optional(v["focusObs"], { obsID($0) != nil })
      else { return nil }
      return make(.act(obs: obs, command: command, dryRun: dryRun, actId: obsID(v["actId"]),
                       focusObs: obsID(v["focusObs"])))
    case "waitChange":
      guard J.keys(v, ["id", "op", "after", "timeoutMs"], ["obs", "region", "element"]),
            let after = J.num(v["after"], 0, AgentWire.maxT),
            let timeout = J.int(v["timeoutMs"], 0, 10_000),
            J.optional(v["obs"], { obsID($0) != nil }),
            // A region or an element names a place in one look: it needs that look.
            v["obs"] != nil || (v["region"] == nil && v["element"] == nil),
            J.optional(v["element"], { J.int($0, 1, AgentWire.maxElements) != nil }) else { return nil }
      var region: CGRect?
      if v["region"] != nil {
        let edge = AgentWire.maxFrameEdge
        guard let g = v["region"] as? AgentJSONObject, J.keys(g, ["x", "y", "w", "h"]),
              let x = coord(g["x"]), let y = coord(g["y"]), let w = J.int(g["w"], 1, edge), let h = J.int(g["h"], 1, edge),
              x + w <= edge, y + h <= edge else { return nil }
        region = CGRect(x: x, y: y, width: w, height: h)
      }
      return make(.waitChange(after: after, timeoutMs: timeout, obs: obsID(v["obs"]), region: region,
                              element: J.int(v["element"], 1, AgentWire.maxElements)))
    case "fly":
      guard J.keys(v, ["id", "op", "obs", "x", "y"], ["label"]), let obs = obsID(v["obs"]),
            let x = coord(v["x"]), let y = coord(v["y"]),
            J.optional(v["label"], { J.label($0, AgentWire.maxInkLabel) != nil }) else { return nil }
      return make(.fly(obs: obs, x: x, y: y, label: v["label"] as? String))
    case "ink":
      let target = J.int(v["target"], 1, AgentWire.maxElements)
      guard let obs = obsID(v["obs"]), v["target"] == nil || (target != nil && v["shape"] as? String == "point"),
            let ink = AgentInk.read(v, extra: ["id", "op", "obs"] + (target == nil ? [] : ["target"])) else { return nil }
      let colour = ink.ownColour == nil ? J.oneOf(AgentWire.inkColours, v["colour"]) : nil
      return make(.ink(obs: obs, ink: ink, target: target, colour: colour))
    case "confirm":
      guard J.keys(v, ["id", "op", "obs", "text", "seconds"], ["x", "y", "action", "note"]), let obs = obsID(v["obs"]),
            let text = J.label(v["text"], 200), let seconds = J.int(v["seconds"], 3, 30),
            J.optional(v["note"], { J.label($0, 120) != nil }),
            J.optional(v["x"], { coord($0) != nil }), J.optional(v["y"], { coord($0) != nil }),
            (v["x"] == nil) == (v["y"] == nil), J.optional(v["action"], { AgentCommand.read($0) != nil })
      else { return nil }
      return make(.confirm(obs: obs, text: text, seconds: seconds, x: coord(v["x"]), y: coord(v["y"]),
                           action: AgentCommand.read(v["action"]), note: v["note"] as? String))
    case "handoff":
      guard J.keys(v, ["id", "op", "text", "destination"]),
            let text = J.prose(v["text"], AgentWire.maxHandoffText),
            let destination = J.label(v["destination"], 100) else { return nil }
      return make(.handoff(text: text, destination: destination))
    case "say":
      guard J.keys(v, ["id", "op", "text", "speak"], ["windowQuestion"]),
            v["windowQuestion"] == nil || J.bool(v["windowQuestion"]) == true,
            let text = J.label(v["text"], AgentWire.maxSayText),
            let speak = J.bool(v["speak"]) else { return nil }
      return make(.say(text: text, speak: speak, windowQuestion: v["windowQuestion"] != nil))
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
    case "apps":
      guard J.keys(v, ["id", "op"], ["since"]), J.optional(v["since"], { J.int($0, 0, AgentWire.maxID) != nil })
      else { return nil }
      return make(.apps(since: J.int(v["since"], 0, AgentWire.maxID)))
    case "folders":
      guard J.keys(v, ["id", "op", "query", "limit"]), let query = J.label(v["query"], AgentWire.maxFolderQuery),
            !query.trimmingCharacters(in: .whitespaces).isEmpty,
            let limit = J.int(v["limit"], 1, AgentWire.maxFolderResults) else { return nil }
      return make(.folders(query: query, limit: limit))
    case "facts":
      guard J.keys(v, ["id", "op"], ["openBundle", "frontOnly"]) else { return nil }
      if v["openBundle"] != nil {
        guard v["frontOnly"] == nil, let bundle = J.label(v["openBundle"], 255),
              bundle.range(of: #"^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$"#, options: .regularExpression) != nil else { return nil }
        return make(.facts(openBundle: bundle, frontOnly: false))
      }
      guard v["frontOnly"] == nil || J.bool(v["frontOnly"]) == true else { return nil }
      return make(.facts(openBundle: nil, frontOnly: v["frontOnly"] != nil))
    case "recordable":
      guard J.keys(v, ["id", "op", "on"]), let on = J.bool(v["on"]) else { return nil }
      return make(.recordable(on: on))
    case "listen":
      // `reason` and `forgetKey` (capability `micStop`): why the desktop turns the mic off, shown
      // on the pill, and that the OpenAI speech secret is no longer to be used.
      guard J.keys(v, ["id", "op", "on"], ["shortcut", "reason", "forgetKey"]), let on = J.bool(v["on"]),
            v["shortcut"] == nil || (on && J.bool(v["shortcut"]) == true),
            v["reason"] == nil || (!on && J.label(v["reason"], 160) != nil),
            v["forgetKey"] == nil || (!on && J.bool(v["forgetKey"]) == true) else { return nil }
      return make(.listen(on: on, shortcut: v["shortcut"] != nil, reason: v["reason"] as? String,
                          forgetKey: v["forgetKey"] != nil))
    case "showInput":
      guard J.keys(v, ["id", "op", "hold"], ["card"]), let hold = J.bool(v["hold"]) else { return nil }
      guard let card = v["card"] else { return make(.showInput(hold: hold)) }
      guard let box = J.object(card), J.keys(box, ["x", "y", "w", "h"]),
            let x = J.int(box["x"], -100_000, 100_000), let y = J.int(box["y"], -100_000, 100_000),
            let w = J.int(box["w"], 1, 100_000), let h = J.int(box["h"], 1, 100_000) else { return nil }
      return make(.showInput(hold: hold, card: CGRect(x: x, y: y, width: w, height: h)))
    case "windowTargets": return J.keys(v, ["id", "op"]) ? make(.windowTargets) : nil
    case "selectWindow":
      guard J.keys(v, ["id", "op", "ticket", "target"]), let ticket = J.int(v["ticket"], 1, AgentWire.maxID)
      else { return nil }
      if let id = J.int(v["target"], 1, Int(UInt32.max)) {
        return make(.selectWindow(ticket: ticket, target: UInt32(id), larger: false))
      }
      guard let change = J.oneOf(["bigger", "smaller"], v["target"]) else { return nil }
      return make(.selectWindow(ticket: ticket, target: nil, larger: change == "bigger"))
    case "textWindow":
      guard J.keys(v, ["id", "op", "visible", "font", "size", "reset"]), let visible = J.bool(v["visible"]),
            let font = J.label(v["font"], AgentWire.maxTextFont), TextWindowFont.valid(font),
            let size = J.int(v["size"], AgentWire.textSizes.lowerBound, AgentWire.textSizes.upperBound),
            let reset = J.int(v["reset"], 0, AgentWire.maxID) else { return nil }
      return make(.textWindow(visible: visible, font: font, size: size, reset: reset))
    case "hitTest":
      guard J.keys(v, ["id", "op", "obs", "x", "y"]), let obs = obsID(v["obs"]), let x = coord(v["x"]),
            let y = coord(v["y"]) else { return nil }
      return make(.hitTest(obs: obs, x: x, y: y))
    case "labels":
      if v["end"] != nil { return J.keys(v, ["id", "op", "end"]) && J.bool(v["end"]) == true ? make(.labelsEnd) : nil }
      guard J.keys(v, ["id", "op", "marks", "flags"], ["skips"]),
            let marks = AgentLabels.tokens(v["marks"], 1...AgentWire.maxLabelMarks),
            let flags = AgentLabels.tokens(v["flags"], 0...AgentWire.maxLabelFlags) else { return nil }
      // Sent means 1...8 tokens: an empty list, null or a bad token is refused.
      guard v["skips"] == nil else {
        guard let skips = AgentLabels.tokens(v["skips"], 1...AgentWire.maxLabelSkips) else { return nil }
        return make(.labels(marks: marks, flags: flags, skips: skips))
      }
      return make(.labels(marks: marks, flags: flags, skips: []))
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
    guard window(v["window"]) else { return false }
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
      return J.keys(v, ["id", "op", "error"]) && J.oneOf(AgentWire.allOps, v["op"]) != nil
        && v["op"] as? String != "state" && J.oneOf(AgentWire.helperErrors, v["error"]) != nil
    }
    switch v["op"] as? String {
    case "hello":
      guard J.keys(v, ["id", "op", "version", "capabilities", "permissions"]),
            J.int(v["version"], 1, AgentWire.maxID) != nil, let list = v["capabilities"] as? [Any] else { return false }
      let names = list.compactMap { J.oneOf(AgentWire.allCapabilities, $0) }
      return names.count == list.count && Set(names).count == names.count && permissions(v["permissions"])
    case "permissions": return J.keys(v, ["id", "op", "permissions"]) && permissions(v["permissions"])
    case "start": return J.keys(v, ["id", "op", "started"]) && J.bool(v["started"]) != nil
    case "observe": return observe(v)
    case "act":
      // `postT` and `ackT`: when the first event posted and when the tap saw the last one pass.
      return J.keys(v, ["id", "op", "outcome", "t"],
                    ["reason", "postT", "ackT", "effectT", "focusedTarget", "opened", "holder"])
        && J.oneOf(AgentWire.actOutcomes, v["outcome"]) != nil
        // `holder`: the app holding secure input, named only on that refusal.
        && J.optional(v["holder"], {
          J.label($0, 100) != nil && v["outcome"] as? String == "refused"
            && v["reason"] as? String == AgentRules.heldInput
        })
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
      return J.keys(v, ["id", "op", "changed", "t"], ["lost", "atTarget", "clickedTarget", "by"])
        && J.optional(v["by"], { J.oneOf(AgentWire.changeKinds, $0) != nil && J.bool(v["changed"]) == true })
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
    case "listen": return J.keys(v, ["id", "op", "listening"]) && J.bool(v["listening"]) != nil
    case "selectWindow": return J.keys(v, ["id", "op", "selected"]) && J.bool(v["selected"]) != nil
    case "windowTargets":
      if v["withheld"] != nil {
        return J.keys(v, ["id", "op", "withheld"]) && J.oneOf(AgentWire.withheld, v["withheld"]) != nil
      }
      guard J.keys(v, ["id", "op", "windows", "persi", "reply"]), J.bool(v["persi"]) != nil,
            J.bool(v["reply"]) != nil, let windows = v["windows"] as? [AgentJSONObject], windows.count <= 12
      else { return false }
      return windows.allSatisfy { item in
        J.keys(item, ["app", "windowId", "more"]) && frontApp(item["app"]) && J.bool(item["more"]) != nil
          && J.int(item["windowId"], 1, Int(UInt32.max)) != nil
      }
    case "showInput": return J.keys(v, ["id", "op", "shown"]) && J.bool(v["shown"]) != nil
    case "recordable": return J.keys(v, ["id", "op", "on"]) && J.bool(v["on"]) != nil
    case "textWindow", "heard": return J.keys(v, ["id", "op", "visible"]) && J.bool(v["visible"]) != nil
    case "speechKey", "voicePlay", "voiceStop": return J.keys(v, ["id", "op", "ok"]) && J.bool(v["ok"]) == true
    case "cancel":
      // `held`: what may still be down when `released` is false, as a stop event names it.
      return J.keys(v, ["id", "op", "stopped", "released"], ["held"]) && J.bool(v["stopped"]) != nil
        && J.bool(v["released"]) != nil && J.optional(v["held"], { heldList($0) })
        && !(v["held"] != nil && J.bool(v["released"]) == true)
    case "facts": return facts(v)
    case "labels": return labels(v)
    case "hitTest":
      if v["withheld"] != nil {
        return J.keys(v, ["id", "op", "withheld"]) && J.oneOf(AgentWire.withheld, v["withheld"]) != nil
      }
      return J.keys(v, ["id", "op", "bundleId", "role", "name", "inWindow"])
        && J.label(v["bundleId"], 255, allowEmpty: true) != nil
        && J.label(v["role"], AgentWire.maxRole, allowEmpty: true) != nil
        && J.label(v["name"], AgentWire.maxElementName, allowEmpty: true) != nil && J.bool(v["inWindow"]) != nil
    case "apps":
      guard J.int(v["generation"], 0, AgentWire.maxID) != nil else { return false }
      if v["unchanged"] != nil { return J.keys(v, ["id", "op", "generation", "unchanged"]) && J.bool(v["unchanged"]) == true }
      guard J.keys(v, ["id", "op", "generation", "apps"]), let list = v["apps"] as? [Any],
            list.count <= AgentAppNames.maxIndex else { return false }
      return list.allSatisfy(appEntry)
    case "folders":
      guard J.keys(v, ["id", "op", "folders", "complete"]), J.bool(v["complete"]) != nil,
            let list = v["folders"] as? [Any], list.count <= AgentWire.maxFolderResults else { return false }
      return list.allSatisfy { raw in
        guard let folder = raw as? AgentJSONObject, J.keys(folder, ["name", "path"]),
              J.label(folder["name"], 255) != nil, let path = folder["path"] as? String else { return false }
        return AgentFolderPath.allowed(path)
      }
    default: return false
    }
  }

  static func appEntry(_ raw: Any) -> Bool {
    guard let app = raw as? AgentJSONObject, J.keys(app, ["bundleId", "names", "running"], ["place"]),
          app["place"] == nil || J.oneOf(AgentAppEntry.Place.allCases.map(\.rawValue), app["place"]) != nil,
          let id = J.label(app["bundleId"], 255), AgentAppIndex.validBundleID(id),
          let names = app["names"] as? [Any], (1...AgentAppNames.maxNames).contains(names.count),
          J.bool(app["running"]) != nil else { return false }
    return names.allSatisfy { J.label($0, 200) != nil }
  }

  static func frontApp(_ value: Any?) -> Bool {
    guard let app = value as? AgentJSONObject, J.keys(app, ["name", "bundleId", "pid"]) else { return false }
    return J.label(app["name"], 200, allowEmpty: true) != nil && J.label(app["bundleId"], 255, allowEmpty: true) != nil
      && J.int(app["pid"], 0, AgentWire.maxID) != nil
  }

  static func window(_ value: Any?) -> Bool {
    if value is NSNull { return true }
    guard let window = value as? AgentJSONObject, J.keys(window, ["id", "title"], ["frame", "document"]) else {
      return false
    }
    return J.int(window["id"], 0, 4_294_967_295) != nil && J.label(window["title"], 200, allowEmpty: true) != nil
      && J.optional(window["frame"], { windowFrame($0) })
      && J.optional(window["document"], { ($0 as? String).map(AgentFolderPath.allowed) ?? false })
  }

  /// Capability `windowFrame`: the window in frame pixels, wholly inside the largest frame.
  static func windowFrame(_ value: Any?) -> Bool {
    let edge = AgentWire.maxFrameEdge
    guard let f = value as? AgentJSONObject, J.keys(f, ["x", "y", "w", "h"]),
          let x = J.int(f["x"], 0, AgentWire.maxCoord), let y = J.int(f["y"], 0, AgentWire.maxCoord),
          let w = J.int(f["w"], 1, edge), let h = J.int(f["h"], 1, edge) else { return false }
    return x + w <= edge && y + h <= edge
  }

  static func focused(_ value: Any?) -> Bool {
    if value is NSNull { return true }
    guard let focused = value as? AgentJSONObject, J.keys(focused, ["role", "name", "isTextField", "isSecure"]),
          J.label(focused["role"], AgentWire.maxRole) != nil,
          let name = J.label(focused["name"], AgentWire.maxElementName, allowEmpty: true),
          J.bool(focused["isTextField"]) != nil, let secure = J.bool(focused["isSecure"]) else { return false }
    return !secure || name.isEmpty
  }

  /// A `facts` answer: what an observe reads, with no frame and no elements.
  static func facts(_ v: AgentJSONObject) -> Bool {
    if v["withheld"] != nil {
      return J.keys(v, ["id", "op", "withheld"]) && J.oneOf(AgentWire.withheld, v["withheld"]) != nil
    }
    return J.keys(v, ["id", "op", "obs", "t", "cursor", "app", "window", "focused"], ["focusOnOtherDisplay"])
      && AgentRequest.obsID(v["obs"]) != nil && J.num(v["t"], 0, AgentWire.maxT) != nil
      && (v["cursor"] is NSNull || point(v["cursor"])) && frontApp(v["app"]) && window(v["window"])
      && focused(v["focused"]) && J.optional(v["focusOnOtherDisplay"], { J.bool($0) != nil })
  }

  /// A `labels` answer: ready labels, withheld, or the end of the switch. Not ready has no items.
  static func labels(_ v: AgentJSONObject) -> Bool {
    if v["withheld"] != nil {
      return J.keys(v, ["id", "op", "withheld"]) && J.oneOf(AgentWire.withheld, v["withheld"]) != nil
    }
    if v["ended"] != nil { return J.keys(v, ["id", "op", "ended"]) && J.bool(v["ended"]) == true }
    guard J.keys(v, ["id", "op", "t", "app", "window", "windows", "document", "edited", "focused", "focusMark",
                     "ready", "complete", "items"]),
          J.num(v["t"], 0, AgentWire.maxT) != nil, frontApp(v["app"]), window(v["window"]),
          J.int(v["windows"], 0, 1000) != nil,
          J.label(v["document"], AgentWire.maxLabelDocument, allowEmpty: true) != nil,
          v["edited"] is NSNull || J.bool(v["edited"]) != nil, focused(v["focused"]),
          J.int(v["focusMark"], -1, AgentWire.maxLabelMarks - 1) != nil, let ready = J.bool(v["ready"]),
          J.bool(v["complete"]) != nil, let items = v["items"] as? [Any], items.count <= AgentWire.maxLabelItems,
          ready || items.isEmpty else { return false }
    return items.allSatisfy { raw in
      guard let item = raw as? AgentJSONObject, J.keys(item, ["mark", "role", "name", "flags"]),
            J.int(item["mark"], 0, AgentWire.maxLabelMarks - 1) != nil, J.label(item["role"], AgentWire.maxRole) != nil,
            J.label(item["name"], AgentWire.maxLabelName, allowEmpty: true) != nil,
            let flags = item["flags"] as? [Any], flags.count <= AgentWire.maxLabelFlags else { return false }
      return flags.allSatisfy { J.int($0, 0, AgentWire.maxLabelFlags - 1) != nil }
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
        (J.int(v["signal"], 0, 100) != nil || J.oneOf(VoiceCheckHearing.signals, v["signal"]) != nil ||
          VoiceCheckHearing.words(v["signal"]) != nil)
    case "finishDictation":
      return J.keys(v, ["event", "utterance"]) && J.int(v["utterance"], 1, AgentWire.maxID) != nil
    case "partial", "final":
      // Only a final says how long ago speech ended, on the helper's monotonic clock, and why.
      let optional = v["event"] as? String == "final"
        ? ["audioEndMsAgo", "end", "turnStartMsAgo", "firstSoundMsAgo", "firstSentMsAgo", "firstPartialMsAgo", "speech"] : []
      return J.keys(v, ["event", "utterance", "revision", "text"], optional)
        && J.optional(v["firstSentMsAgo"], { J.int($0, 0, 120_000) != nil })
        && J.optional(v["firstPartialMsAgo"], { J.int($0, 0, 120_000) != nil })
        && J.optional(v["speech"], { AgentWire.speechBackend($0) != nil })
        && J.optional(v["turnStartMsAgo"], { J.int($0, 0, 120_000) != nil })
        && J.optional(v["firstSoundMsAgo"], { J.int($0, 0, 120_000) != nil })
        && (v["audioEndMsAgo"] == nil || J.int(v["audioEndMsAgo"], 0, 60_000) != nil)
        && J.optional(v["end"], { J.oneOf(AgentWire.utteranceEnds, $0) != nil })
        && J.int(v["utterance"], 1, AgentWire.maxID) != nil
        && J.int(v["revision"], 1, AgentWire.maxID) != nil
        && J.label(v["text"], AgentWire.maxText, allowEmpty: true) != nil
    case "speechFallback":
      return J.keys(v, ["event", "from", "reason"]) && AgentWire.speechBackend(v["from"]) != nil
        && J.oneOf(AgentWire.speechFallbackReasons, v["reason"]) != nil
    case "speechKeyLost":
      return J.keys(v, ["event", "reason"]) && J.oneOf(AgentWire.speechKeyLostReasons, v["reason"]) != nil
    case "voiceIn":
      return J.keys(v, ["event", "seq", "pcm"]) && J.int(v["seq"], 1, AgentWire.maxID) != nil
        && AgentWire.voicePCM(v["pcm"]) != nil
    case "voicePlaying": return J.keys(v, ["event", "on"]) && J.bool(v["on"]) != nil
    case "quiet":
      return J.keys(v, ["event", "utterance", "revision"]) && J.int(v["utterance"], 1, AgentWire.maxID) != nil
        && J.int(v["revision"], 1, AgentWire.maxID) != nil
    case "mic": return J.keys(v, ["event", "state"]) && J.oneOf(["silent", "flowing"], v["state"]) != nil
    case "typed":
      guard J.keys(v, ["event", "text"]), let text = J.label(v["text"], AgentWire.maxText) else { return false }
      return !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    case "speaking", "mute": return J.keys(v, ["event", "on"]) && J.bool(v["on"]) != nil
    case "textWindow": return J.keys(v, ["event", "visible"]) && J.bool(v["visible"]) != nil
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

  /// The stop an exit sends after letting go: the latch first, then up to three release passes.
  /// A drag in flight gets Esc and its up at the start, a stroke its up where it was (t83, 5.1).
  static func exitRelease(_ reason: String, ledger: AgentInputLedger, latch: AgentStopLatch,
                          pause: TimeInterval = 0.02) -> (first: Bool, stop: AgentJSONObject) {
    let first = latch.trip(reason)
    // One chance: try a few times, and tell the desktop when a key or button may still be down.
    let released = ledger.releaseAll(tries: 3, pause: pause)
    var stop: AgentJSONObject = ["event": "stop", "reason": reason, "released": released]
    if !released { stop["held"] = AgentStopReport.held(ledger.holding) }
    return (first, stop)
  }

  /// Stop locally, release every key and button this helper pressed, try to say why, then exit.
  static func emergencyExit(_ reason: String, channel: AgentChannel?) -> Never {
    // The capture budget counts from here, so release and the stop event stay inside it.
    let asked = Date()
    let (first, stop) = exitRelease(reason, ledger: .shared, latch: .shared)
    let record = first && channel != nil ? AgentWire.encode(stop) : nil
    // Queued first, so the stop event never waits on capture; capture stops during the flush.
    if let channel, let record { channel.send(record) }
    let until = CaptureExit.begin(now: asked)
    // A browser this helper switched to full accessibility is switched back while the pipe
    // flushes and capture stops, each bounded so a hung browser cannot hold the exit.
    let restored = DispatchSemaphore(value: 0)
    DispatchQueue.global(qos: .userInteractive).async {
      AgentWebAccess.restoreSwitched()
      AgentElectronAccess.restoreSwitched()
      restored.signal()
    }
    if let channel, record != nil { channel.flush(timeout: 0.3) }
    _ = restored.wait(timeout: .now() + max(0, min(0.6, until.timeIntervalSinceNow - 0.2)))
    CaptureExit.exit(0, now: asked)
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
    // Drain off the main queue: a stream may answer there.
    DispatchQueue.global(qos: .userInteractive).async {
      AgentWebAccess.restoreSwitched()
      AgentElectronAccess.restoreSwitched()
      CaptureExit.exit(0)
    }
    dispatchMain()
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

/// What a hit test read at one point.
struct AgentHit: Equatable {
  let bundleId: String
  let role: String
  let name: String
  let pid: pid_t
  let window: UInt32?
  let secure: Bool
}

/// The topmost ordinary window under a point that is not this helper's, from the window list:
/// no AX, so a click-through ink or stage panel never hides the app below it.
enum AgentHitBelow {
  static func owner(at point: CGPoint) -> AgentHit? {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
      as? [[String: Any]] else { return nil }
    return pick(rows, at: point, helper: getpid()).map { row in
      let bundle = NSRunningApplication(processIdentifier: row.pid)?.bundleIdentifier ?? ""
      return AgentHit(bundleId: bundle, role: "AXWindow", name: "", pid: row.pid, window: row.window, secure: false)
    }
  }

  /// Front to back: the first layer 0 window holding the point whose owner is not `helper`. Pure.
  static func pick(_ rows: [[String: Any]], at point: CGPoint, helper: pid_t) -> (pid: pid_t, window: UInt32)? {
    for row in rows {
      guard let pid = row[kCGWindowOwnerPID as String] as? pid_t, pid != helper,
            row[kCGWindowLayer as String] as? Int == 0, let bounds = row[kCGWindowBounds as String] as? NSDictionary,
            let rect = CGRect(dictionaryRepresentation: bounds), rect.contains(point),
            let number = row[kCGWindowNumber as String] as? UInt32 else { continue }
      return (pid, number)
    }
    return nil
  }
}

/// Pure rules the controller applies before any effect; AgentTests covers them.
enum AgentStartStep: Equatable {
  case run
  case retry
  case refuse(String)
}

/// GPT-Live microphone audio as whole 20 ms frames (960 bytes at 24 kHz PCM16), carrying any
/// remainder to the next buffer. Speech queue only.
final class VoiceFramer {
  static let frameBytes = AgentWire.voiceSampleRate * AgentWire.voiceFrameMs / 1000 * 2
  private var pending = Data()

  func push(_ pcm: Data) -> [Data] {
    pending.append(pcm)
    var frames: [Data] = []
    while pending.count >= Self.frameBytes {
      frames.append(Data(pending.prefix(Self.frameBytes)))
      pending.removeFirst(Self.frameBytes)
    }
    return frames
  }
}

enum AgentRules {
  // MARK: GPT-Live voice (1953)

  /// After a reply ends, listening stays off this long, as after a spoken line (VOICE_SPEAKING_TAIL_MS).
  static let voiceTail = 0.6

  /// Whether one microphone frame may go to GPT-Live: only while listening in a running session,
  /// never while its reply plays or in the quiet tail after (half duplex), and never after a fallback.
  static func sendsVoice(running: Bool, listening: Bool, fellBack: Bool, playing: Bool,
                         tailUntil: Double, now: Double) -> Bool {
    running && listening && !fellBack && !playing && now >= tailUntil
  }

  // MARK: Gestures (t83)

  /// `HUMAN_CHECK` in safetyRules.ts, byte for byte; AgentTests compares the source.
  static let humanCheckPattern =
    #"\b(?:re ?captcha|h ?captcha|captcha|turnstile|i'?m not a robot|i am not a robot|verify (?:that )?you(?:'re| are) (?:a )?human|are you (?:a )?human|slide to verify|swipe to verify|select all (?:the )?images)\b|\bpress and hold\b.*\bverify|\bverify\b.*\bpress and hold\b"#
  /// `SIGNATURE` in safetyRules.ts.
  static let signaturePattern =
    #"\b(?:signatures?|sign here|draw your signature|adopt and sign|initial here|initials|e-?sign(?:ature)?|docusign|acrobat sign|dropbox sign|fill (?:&|and) sign)\b"#

  private static func matches(_ pattern: String, _ names: [String]) -> Bool {
    guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return true }
    return names.contains { raw in
      let name = raw.precomposedStringWithCompatibilityMapping
        .replacingOccurrences(of: "\u{2018}", with: "'").replacingOccurrences(of: "\u{2019}", with: "'")
      return regex.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)) != nil
    }
  }

  /// A captcha, "slide to verify" or another check that a person is there: never ours to pass.
  static func humanCheck(_ names: [String]) -> Bool { matches(humanCheckPattern, names) }

  /// A signature or initials: a legal act, so drawing there is the person's.
  static func signature(_ names: [String]) -> Bool { matches(signaturePattern, names) }

  /// A pointer act into a terminal app: a click of any button can paste (middle click, the
  /// context menu's Paste) or press a text UI's control, so clicks, element presses and focus,
  /// scrolls and gestures are refused there like typing. In an editor with an integrated
  /// terminal, an element act aimed at that terminal is refused the same way; pointer acts there
  /// are checked along the hit's path on the input queue.
  static func terminalRefusal(_ command: AgentCommand, bundle: String, element: AgentPathLabel?) -> String? {
    switch command {
    case .click, .scroll, .pressElement, .focusElement, .typeElement, .drag, .draw:
      if AgentPolicy.isTerminal(bundle) { return "terminal" }
    default: return nil
    }
    switch command {
    case .pressElement, .focusElement, .typeElement:
      if AgentPolicy.isTerminalHost(bundle), let element,
         AgentPolicy.isTerminalElement(role: element.role, name: element.name) { return "terminal" }
    case .draw:
      if AgentPolicy.isTerminalHost(bundle) { return "terminal" }
    case .click(_, _, let button, _):
      // A middle or right click can paste into the integrated terminal wherever its label is hidden.
      if button != .left && AgentPolicy.isTerminalHost(bundle) { return "terminal" }
    default: break
    }
    return nil
  }

  /// Why the next step of a multi-step scroll may not post, or nil: the pointer is still over the
  /// observed app's window, that app is still in front, nothing of Persi is under it and secure
  /// input is off. The element is not compared: scrolling moves content under the pointer.
  static func scrollStepRefusal(hitPid: pid_t?, hitWindow: UInt32?, host: Bool, frontPid: pid_t?,
                                observedPid: pid_t, observedWindow: UInt32?, secure: Bool) -> String? {
    if secure { return "secure_input" }
    guard let hitPid else { return "stale_target" }
    if host { return "persi_target" }
    guard hitPid == observedPid, frontPid == observedPid else { return "stale_target" }
    if let observedWindow, hitWindow != observedWindow { return "stale_target" }
    return nil
  }

  /// File managers, as FILE_MANAGER_BUNDLE_IDS in safetyRules.ts: a drag there moves files.
  static let fileManagers: Set<String> = [
    "com.apple.finder", "com.cocoatech.pathfinder", "com.binarynights.forklift", "com.binarynights.forklift-site",
  ]

  /// Why a draw may not run in the front app, or nil. A stroke is a press, a drag and a release:
  /// in a terminal it is a chain of clicks and a paste, and in a file manager it moves files.
  /// `drawDeny` in safetyRules.ts refuses both the same way, before any pill is asked for.
  static func drawAppRefusal(bundle: String) -> String? {
    if AgentPolicy.isTerminal(bundle) || AgentPolicy.isTerminalHost(bundle) { return "terminal" }
    if fileManagers.contains(bundle.lowercased()) { return "draw_moves_files" }
    return nil
  }

  /// An editor's integrated terminal on the path from a hit to its window. In an editor that has
  /// one, a path that cannot be read counts as a terminal, as `dragDeny` treats an unknown drop.
  static func terminalPath(host: Bool, _ path: [AgentPathLabel]?) -> Bool {
    guard host else { return false }
    guard let path else { return true }
    return path.contains { AgentPolicy.isTerminalElement(role: $0.role, name: $0.name) }
  }

  /// The checks of the whole path under a gesture's point or a drop, nearest first: nothing
  /// unreadable, no secure field, no human check, no signature and no integrated terminal.
  /// `chain` names pressable elements; `labels` names every element, pressable or not.
  static func gesturePathRefusal(_ chain: [AgentHitFacts]?, labels: [AgentPathLabel]?, terminalHost: Bool) -> String? {
    guard let chain, let labels else { return "unknown_target" }
    if chain.contains(where: \.secure) { return "secure_field" }
    let names = chain.map(\.name) + labels.map(\.name)
    if humanCheck(names) { return "human_check" }
    if signature(names) { return "signature_field" }
    if terminalPath(host: terminalHost, labels) { return "terminal" }
    return nil
  }

  /// A stroke may not start on a control, a field or a pressable element, nor inside one: a link's
  /// text or a clickable div sits in a pressable ancestor, so the whole path to the window counts.
  static func drawOnControl(_ roles: [String], pressable: [Bool] = []) -> Bool {
    pressable.contains(true)
      || roles.contains { LiveElements.controlRoles.contains($0) || LiveElements.textRoles.contains($0) }
  }

  /// A control that a mouse up inside presses, as `pressable` in safetyRules.ts. A slider, a
  /// switch, a group, a canvas or a cell is not: a drag along one slider is an ordinary drag.
  static func pressesOnUp(role: String) -> Bool {
    role.range(of: "button|link|menuitem|checkbox|radio|popup|disclosure|tab$", options: [.regularExpression, .caseInsensitive]) != nil
  }

  /// A drag that starts and ends on one control is a click on it: mouse up inside presses it.
  static func sameControl(_ start: AXUIElement?, _ end: AXUIElement?) -> Bool {
    guard let start, let end else { return false }
    return CFEqual(start, end)
  }

  /// The drop shows what the desktop's `hitTest` saw: the same app, role and name.
  static func dropMatches(_ expect: AgentDropExpect, bundleId: String, role: String, name: String) -> Bool {
    expect.bundleId.lowercased() == bundleId.lowercased() && expect.role == role && expect.name == name
  }

  /// Capability `windowFrame`: the window in whole frame pixels, only when it lies wholly on the
  /// observed display. A window that straddles two displays has no frame here.
  static func windowPixels(_ window: CGRect, map: AgentDisplayMap) -> (x: Int, y: Int, w: Int, h: Int)? {
    let display = CGRect(origin: map.origin, size: map.size)
    guard !window.isEmpty, display.insetBy(dx: -1, dy: -1).contains(window) else { return nil }
    let pixels = map.frame(fromQuartz: window)
    let x = max(0, Int(pixels.minX.rounded())), y = max(0, Int(pixels.minY.rounded()))
    let right = min(map.frameWidth, Int(pixels.maxX.rounded())), bottom = min(map.frameHeight, Int(pixels.maxY.rounded()))
    guard right > x, bottom > y, x <= AgentWire.maxCoord, y <= AgentWire.maxCoord else { return nil }
    return (x, y, right - x, bottom - y)
  }

  /// The `hitTest` answer. A denied, protected or Persi app is withheld; a secure element keeps
  /// no name; a hit on this helper's panels answers for the window below; nothing readable is an
  /// empty answer the desktop treats as unknown.
  static func hitTestReply(_ hit: AgentHit?, below: AgentHit?, blocked: Bool, observedPid: pid_t,
                           observedWindow: UInt32?, helper: pid_t) -> AgentJSONObject {
    let target = hit.flatMap { $0.pid == helper ? nil : $0 } ?? below
    guard let target else { return ["bundleId": "", "role": "", "name": "", "inWindow": false] }
    if blocked || AgentPolicy.isDenied(target.bundleId) { return ["withheld": "denied_app"] }
    let inWindow = target.pid == observedPid && target.window != nil && target.window == observedWindow
    return ["bundleId": AgentText.line(target.bundleId, max: 255), "role": AgentText.line(target.role, max: AgentWire.maxRole),
            "name": target.secure ? "" : AgentText.line(target.name, max: AgentWire.maxElementName), "inWindow": inWindow]
  }

  /// The companion takes clicks: any of its clickable surfaces inside the gesture's box plus
  /// 48 pt would receive the gesture's events.
  static let companionMargin: CGFloat = 48
  static func companionBlocks(box: CGRect, clickable: [CGRect]) -> Bool {
    let guarded = box.insetBy(dx: -companionMargin, dy: -companionMargin)
    return clickable.contains { !$0.isNull && !$0.isEmpty && $0.intersects(guarded) }
  }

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
    if terminalHost && (!focus.nameKnown || AgentPolicy.isTerminalElement(role: focus.role, name: focus.name)) {
      return "terminal"
    }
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

  /// Only a completed initial observation with no intervening input starts a
  /// new plan. A short recheck must not replace the plan's focus identity.
  static func renewFocus(elements: AgentLookDetail, observedActs: Int, posted: Int) -> Bool {
    elements != .recheck && observedActs >= 0 && observedActs == posted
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

  /// t101: the same field kinds in other languages, as safetyRules.ts `CREDENTIAL_FIELD_WORDS`,
  /// `CREDENTIAL_FIELD_PARTS` and `CREDENTIAL_FIELD_WHOLE` list them, so the last gate before a
  /// post covers what the desktop rule covers. The label is lower case with dashes folded.
  static let credentialWordsOtherLanguages = [
    // German
    "pin nummer|geheimzahl|geheimnummer|karten ?nummer|kreditkarten ?nummer|sicherheitscode|prüfnummer|prüfziffer|kartenprüfnummer|einmal ?code|einmal ?passwort|bestätigungs ?code|verifizierungs ?code|tan nummer",
    // French
    "mot de passe|mots de passe|code secret|code pin|code confidentiel|numéro de (?:la )?carte|numéro de carte bancaire|cryptogramme(?: visuel)?|code de sécurité|code à usage unique|code de vérification|code de confirmation",
    // Spanish
    "contraseña|contrasena|clave de acceso|clave secreta|clave pin|número de (?:la )?tarjeta|numero de (?:la )?tarjeta|código de seguridad|codigo de seguridad|código de un solo uso|código de verificación|codigo de verificacion|código de confirmación|código pin",
    // Italian
    "parola d'ordine|codice pin|numero (?:di|della) carta|codice di sicurezza|codice monouso|codice usa e getta|codice di verifica|codice di conferma|codice otp",
    // Portuguese
    "senhas?|palavra passe|palavra chave de acesso|número do cartão|numero do cartao|código de segurança|codigo de seguranca|código de verificação|codigo de verificacao|código de confirmação|código único|código de uso único",
    // Dutch
    "wachtwoord(?:en)?|pincode|toegangscode|kaartnummer|beveiligingscode|verificatiecode|bevestigingscode|eenmalige code",
    // Polish
    "hasł[oaeu]|hasłem|kod pin|numer karty|kod bezpieczeństwa|kod jednorazowy|kod weryfikacyjny|kod potwierdzający|kod cvv|kod sms",
    // Russian
    "парол[ьяюеи]|паролем|пин код|пин|номер карты|код безопасности|одноразовый код|одноразовый пароль|код подтверждения|код из смс|cvv код",
    // Ukrainian
    "пін код|пін|номер картки|код безпеки|одноразовий код|одноразовий пароль|код підтвердження",
    // Turkish
    "şifre(?:si|niz|nizi|yi)?|sifre|pin kodu|kart numarası|kart numarasi|güvenlik kodu|guvenlik kodu|tek kullanımlık (?:kod|şifre)|doğrulama kodu|onay kodu",
  ]
  private static let credentialOtherPattern = try! NSRegularExpression(
    pattern: "(?<![\\p{L}\\p{N}])(?:" + credentialWordsOtherLanguages.joined(separator: "|") + ")(?![\\p{L}\\p{N}])")
  private static let credentialParts = try! NSRegularExpression(
    pattern: "passwort|kennwort|wachtwoord|kartennummer|sicherheitscode|einmalcode|bestätigungscode|パスワード|パスコード|暗証番号|カード番号|セキュリティコード|確認コード|認証コード|ワンタイム|密码|密碼|口令|卡号|卡號|安全码|安全碼|验证码|驗證碼|校验码|動態碼|动态码|비밀번호|패스워드|암호|카드 ?번호|보안 ?코드|인증 ?번호|인증 ?코드|일회용")
  private static let credentialWhole = try! NSRegularExpression(pattern: "^(?:parola|parolanız|clave|tan|nip)[\\s:*]*$")

  static func isCredentialName(_ name: String) -> Bool {
    // Turkish capital İ lowers to i and a combining dot ("ŞİFRE"): the dot is dropped.
    let label = name.precomposedStringWithCompatibilityMapping.lowercased()
      .replacingOccurrences(of: "\u{0307}", with: "")
      .replacingOccurrences(of: #"[\p{Pd}\s−]+"#, with: " ", options: .regularExpression)
    func found(_ pattern: NSRegularExpression, _ text: String) -> Bool {
      pattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }
    return found(credentialPattern, label) || found(credentialOtherPattern, label) ||
      found(credentialParts, label) || found(credentialWhole, label.trimmingCharacters(in: .whitespaces))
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
  /// t93: a one-line field whose name could not be read counts as a credential field here.
  static func credentialGate(typing: Bool, keys: [String], names: [String], approved: Bool,
                             unknownField: Bool = false) -> String? {
    guard unknownField || names.contains(where: isCredentialName) else { return nil }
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
  /// Why typing stopped part way, for the reply: the tap never saw the text already sent
  /// (`ack_timeout`), or focus left the field (`focus_changed`). The outcome is the same.
  static func typingStop(ackMissed: Bool) -> String {
    ackMissed ? "ack_timeout" : "focus_changed"
  }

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
  /// `targeted`: the desktop named the acted place (capability `waitTarget`), so `by` says what
  /// showed the change.
  static func waitChangeReply(_ change: FrameStore.Change, t: Double, targeted: Bool = false) -> AgentJSONObject {
    switch change {
    case .changed(let at): return targeted ? ["changed": true, "t": at, "by": "frame"] : ["changed": true, "t": at]
    case .atTarget(let at):
      return targeted ? ["changed": true, "t": at, "atTarget": true, "by": "region"]
        : ["changed": true, "t": at, "atTarget": true]
    case .region(let at): return targeted ? ["changed": true, "t": at, "by": "region"] : ["changed": true, "t": at]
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
    case .click, .pressElement, .open, .openFolder, .openFile, .visit, .arrange, .window, .drag, .draw, .place:
      return .unknown
    case .press(let keys, let then):
      // The second stroke of a chord runs a command nobody named here.
      guard outcome == "done", then == nil else { return .unknown }
      // A caret move or Select All still targets the same editor. For Find,
      // Open Location and other shortcuts, bind the next input to a new look.
      if caretChords.contains(keys.joined(separator: "+")) { return .keep }
      return keys.contains(where: focusKeys.contains) ? .unknown : .keep
    case .type(let text): return outcome == "done" && !text.contains(where: { AgentTyping.isLineBreak($0) || $0 == "\t" })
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
  /// A cloud session's final keys: when audio first went out, when words first showed and whose
  /// text it is. Clamped like `turnStartMsAgo`, so a final is never refused for its trace.
  static func speechTrace(_ trace: SpeechTrace, now: Double) -> AgentJSONObject {
    let ago = { (t: Double) in Int(min(120_000, max(0, (now - t) * 1000)).rounded()) }
    var keys: AgentJSONObject = [:]
    if let first = trace.firstSent { keys["firstSentMsAgo"] = ago(first) }
    if let first = trace.firstPartial { keys["firstPartialMsAgo"] = ago(first) }
    if let speech = trace.speech { keys["speech"] = speech }
    return keys
  }

  /// A final and what goes out with it, in order. In a cloud session the one fallback note comes
  /// first, so the desktop attaches it to the state change the final starts; a final without
  /// words gets no note, since no text came from the recognizer here, unless words were lost.
  static func speechFinal(_ event: AgentJSONObject, words: String, clean: String, trace: SpeechTrace?,
                          cloud: String?, now: Double) -> [AgentJSONObject] {
    guard let cloud, let trace else { return [event] }
    var final = event
    if !clean.isEmpty { final.merge(speechTrace(trace, now: now)) { $1 } }
    guard let reason = trace.fallback, !words.isEmpty || reason == "lost" else { return [final] }
    return [["event": "speechFallback", "from": cloud, "reason": reason], final]
  }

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

  /// A new plan ends an approval, even if it only needs focus. A recheck keeps it.
  static func observeEndsApproval(elements: AgentLookDetail) -> Bool { elements != .recheck }

  /// Every mode needs the global tap: it is the only Esc that works while another app has the keys.
  static func admitStart(mode: AgentMode, tapped: Bool) -> Bool { tapped }

  /// What a capture preparation's answer does to the start waiting on it (t102). Once the helper
  /// is stopping (an exit, Esc or a lost tap tripped the latch), the capture failed because of
  /// that: the start is answered `stopped`, never retried and never read as a missing permission.
  static func startStep(ok: Bool, retries: Int, stopping: Bool) -> AgentStartStep {
    if stopping { return .refuse("stopped") }
    if ok { return .run }
    return retries > 0 ? .retry : .refuse("no_permission")
  }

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

  /// A spoken final with words is a new request, except while an approval card waits on a click.
  static func speechStartsRequest(clean: String, confirming: Bool) -> Bool { !clean.isEmpty && !confirming }

  /// A press or click could start voice now: every grant is there and the recognizer is ready.
  static func voiceReady(missing: MicStatus?, available: Bool) -> Bool { missing == nil && available }

  /// Typing while a mic click waits on a permission grant drops that click, whatever mode the mic
  /// would open in: a grant that lands later never turns the mic on under a typed draft.
  static func typingDropsPendingMic(requested: Bool, listening: Bool, checklistVisible: Bool) -> Bool {
    requested && !listening && checklistVisible
  }

  /// What an idle limit with no request ends. A mic that stays on turns off and the session stays;
  /// otherwise the session stops. Speech start, words, a desktop request, typing and turning the
  /// mic on reset the clock (`lastRequest`); a `state` update does not. A task that runs (thinking,
  /// working or waiting on the owner) never loses its mic to the quiet stop.
  enum IdleAction: Equatable { case endMic, stop }
  static func idleAction(micOn: Bool, busy: Bool = false) -> IdleAction? {
    micOn ? (busy ? nil : .endMic) : .stop
  }

  /// One idle check: what to end now, and the clock after it. While a task runs with the mic on,
  /// the quiet clock stays fresh so the owner gets a full idle limit after it finishes. Ending only
  /// the mic starts the clock again, so the session waits another full limit.
  static func idle(now: Double, lastRequest: Double, limit: Double, micOn: Bool,
                   busy: Bool) -> (action: IdleAction?, lastRequest: Double) {
    if busy && micOn { return (nil, now) }
    guard now - lastRequest > limit else { return (nil, lastRequest) }
    let action = idleAction(micOn: micOn, busy: busy)
    return (action, action == .endMic ? now : lastRequest)
  }

  /// After an approval the step goes only to the app it was approved in.
  static func approvedFront(approved: Bool, frontPid: pid_t, observedPid: pid_t) -> String? {
    approved && frontPid != observedPid ? "stale_target" : nil
  }

  /// VS Code moves focus to its chord text area. Allow that change only in the original window,
  /// subject to the same secure-field and terminal checks as the first key.
  static func secondStroke(pending: AgentFound, frontPid: pid_t?, observedPid: pid_t, secureInput: Bool,
                           observedWindow: UInt32, focusWindow: UInt32?, focus: AgentFocusFacts,
                           classes: [String]) -> Bool {
    guard pending == .found, frontPid == observedPid, !secureInput else { return false }
    let matches = focusWindow == observedWindow && focus.role == "AXTextArea" && classes.contains("ime-text-area")
    return keyFocus(typing: false, keys: [], focus: focus, pid: observedPid, terminalHost: true,
                    binding: .bound(matches: matches)) == nil
  }

  /// Capability `chords`: a two-stroke press starts only when a full search found its pending label
  /// not shown. When it is shown, someone's half-typed chord waits and the first stroke would finish
  /// it; when the search could not finish, that cannot be ruled out.
  static func chordStart(pending: AgentFound) -> (String, String?)? {
    switch pending {
    case .none: return nil
    case .found: return ("refused", "chord_pending")
    case .unknown: return ("refused", "chord_unknown")
    }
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
    case .press(let keys, let then):
      step = "Press \(keys.joined(separator: "+"))" + (then.map { " then \($0.keys.joined(separator: "+"))" } ?? "")
        + (named.map { " on \($0)" } ?? "")
    case .click(let x, let y, let button, let count):
      step = "\(clickVerb(button, count)) at \(x), \(y)" + (named.map { " on \($0)" } ?? "")
    case .scroll(let x, let y, let dx, let dy): step = "Scroll \(dx), \(dy) at \(x), \(y)"
    case .move(let x, let y): step = "Move the pointer to \(x), \(y)"
    case .arrange(let layout, let apps):
      if layout == .pair { return "Place " + apps.joined(separator: " and ") + " side by side" }
      return layout == .fill ? "Fill the screen" : "Move the window to the " + layout.rawValue + " half"
    case .window(let action):
      switch action {
      case .full: return "Make this window full screen"
      case .fill: return "Fill the screen with this window"
      case .bigger: return "Make this window bigger"
      case .smaller: return "Make this window smaller"
      case .restore: return "Put this window back"
      case .exit: return "Leave full screen"
      }
    case .open(let name): return "Open \(AgentText.line(name, max: 60))"
    case .openFolder(let path, _):
      // Only the folder's own name: never the rest of the path.
      return "Open the folder \(AgentText.line((path as NSString).lastPathComponent, max: 60))"
    case .openFile(let path, _):
      // Only the file's own name: never the rest of the path.
      return "Open the file \(AgentText.line((path as NSString).lastPathComponent, max: 60))"
    case .visit(let url, let app):
      let host = AgentVisit.host(url) ?? url
      return "Open \(AgentText.line(host, max: 60))" + (app.map { " in \(AgentText.line($0, max: 40))" } ?? "")
    case .wait(let ms): return "Wait \(ms) ms"
    case .drag(let d):
      let verb = d.button == .left ? "Drag" : "\(d.button.rawValue.capitalized)-drag"
      step = "\(verb) from \(d.x1), \(d.y1) to \(d.x2), \(d.y2)" + (named.map { " on \($0)" } ?? "")
    case .draw(let d):
      let strokes = d.strokes.count == 1 ? "1 stroke" : "\(d.strokes.count) strokes"
      step = d.source == "handwrite" ? "Write \(d.chars ?? 0) characters by hand" : "Draw \(strokes)"
    case .place(let targets):
      return targets.count == 1 ? "Place 1 window" : "Place \(targets.count) windows"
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

  /// The refusal reason for a step that needs the keyboard while another app holds secure input.
  static let heldInput = "secure_input_held"

  /// Why an observed element of `pid`, or a window of it, may not be read or acted on under
  /// secure input now, or nil. Checked before any Accessibility read of it: a background
  /// holder's elements and windows are never read, pressed, focused, moved or resized.
  static func elementHoldRefusal(_ hold: SecureInputHold, pid: pid_t) -> String? {
    if hold.blocksLook { return "secure_input" }
    if hold.holder != nil && hold.blocks(pid) { return heldInput }
    return nil
  }

  /// Why a point may not be hit-tested or acted on under secure input now, or nil. `holderOwns`
  /// reads the window server only (no Accessibility) and runs only for a background holder, so
  /// it comes before any hit test at the point.
  static func pointHoldRefusal(_ hold: SecureInputHold, holderOwns: (pid_t) -> Bool) -> String? {
    if hold.blocksLook { return "secure_input" }
    if let holder = hold.holder, holderOwns(holder) { return heldInput }
    return nil
  }

  /// Steps refused while a background app holds secure input: keys and text can be routed to the
  /// holder, and a drag or a stroke may carry modifier keys. Looks, window steps, opening apps,
  /// clicks, scrolls and pointing may run.
  static func refusedUnderHeldInput(_ command: AgentCommand) -> Bool {
    switch command {
    case .type, .press, .typeElement, .drag, .draw: return true
    default: return false
    }
  }

  /// The withheld reason for a frame, checked in this order.
  static func withheld(stopped: Bool, screen: Bool, secureInput: Bool, unlocked: Bool, hostFront: Bool,
                       deniedFront: Bool, otherApp: Bool = false, sharedAway: Bool = false) -> String? {
    if stopped { return "stopped" }
    if !screen { return "no_permission" }
    if !unlocked { return "locked" }
    if secureInput { return "secure_input" }
    if sharedAway { return "shared_app_away" }
    if hostFront { return "persi_front" }
    // With one app shared, any other app in front is just that, a protected one too: which apps are
    // protected is not told apart there.
    if otherApp { return "other_app" }
    if deniedFront { return "denied_app" }
    return nil
  }
}

/// What one inline voice check heard, and the signal each ending gives. Pure.
struct VoiceCheckHearing {
  static let signals = ["listening", "recognizing", "heard", "day", "sunset", "night", "missed", "silence", "unavailable",
                        "noPermission", "noRecognizer", "noMicrophone", "playbackFailed"]
  static let saidPrefix = "said:"
  static let saidMax = 600
  /// With no sound at all the check ends after `quiet` seconds; once sound starts it has `longest`.
  static let quiet: TimeInterval = 8
  static let longest: TimeInterval = 18

  /// Sound above the room's background started at least once.
  private(set) var sound = false

  mutating func soundStarted() { sound = true }

  /// Listening ran out with no final: sound that gave no words, or no sound at all.
  var timedOut: String { sound ? "missed" : "silence" }

  /// The words so far as one bounded display line. Shown by the window that asked, never run.
  static func said(_ words: String) -> String { saidPrefix + AgentText.line(words, max: saidMax) }

  /// The words of a `said:` signal, or nil for anything else.
  static func words(_ signal: Any?) -> String? {
    guard let signal = signal as? String, signal.hasPrefix(saidPrefix) else { return nil }
    return AgentJSON.label(String(signal.dropFirst(saidPrefix.count)), saidMax, allowEmpty: true)
  }

  /// Why listening could not start or went on, as a signal.
  @available(macOS 14, *)
  static func failure(_ reason: String) -> String {
    switch reason {
    case LiveAgentSpeech.noAccess,
         "Allow microphone access or type.",
         "Allow Speech Recognition or type.",
         LiveAgentSpeech.noFallback,
         "Voice is unavailable in this build. Type instead.":
      return "noPermission"
    case LiveAgentSpeech.noRecognizer,
         LiveAgentSpeech.localNotReady,
         "Speech is unavailable for this language. Type instead.",
         "Set up on-device Dictation in Keyboard or type.",
         "Speech is unavailable. Try again or type.":
      return "noRecognizer"
    case LiveAgentSpeech.noInput, LiveAgentSpeech.noStart,
         MicRoute.bluetooth.failure, MicRoute.internalMic.failure, MicRoute.other.failure:
      return "noMicrophone"
    default: return "unavailable"
    }
  }
}

/// Standalone voice practice has no channel, grant, screen, planner or input driver.
/// Each explicit mic click starts one utterance. The reply never reads private words aloud.
/// An inline check tells the window that asked which words it recognized; they go nowhere else.
@available(macOS 14, *)
@MainActor
final class AgentVoiceCheck {
  /// The check listens with Apple's recognizer here, also when OpenAI hears the session with it as
  /// the backup, so it needs Speech Recognition even then.
  private static var allowed: Bool {
    LiveAgentSpeech.authorized && (LiveAgentSpeech.appleRole != .backup || LiveAgentSpeech.speechStatus() == .authorized)
  }
  private static var canHear: Bool {
    LiveAgentSpeech.available && (LiveAgentSpeech.appleRole != .backup || LiveAgentSpeech.appleReady)
  }
  /// Made when first shown: a silent inline check never builds the floating bar.
  private var companion: LiveCompanion?
  private var panel: LiveCompanion {
    if let companion { return companion }
    let made = LiveCompanion()
    companion = made
    return made
  }
  private var hearing = VoiceCheckHearing()
  private let sample: Data?
  private let inline: String?
  var onSignal: ((Any) -> Void)?
  init(sample: Data? = nil, inline: String? = nil) {
    self.sample = sample
    self.inline = inline
  }

  // Only a final can change the scene. The words never choose anything else.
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
    guard Self.canHear else {
      onSignal?(Self.allowed ? "noRecognizer" : "noPermission")
      finish()
      return
    }
    let input = LiveAgentSpeech()
    input.reportRecognizerFailure = true
    mic = input
    hearing = VoiceCheckHearing()
    let began = now
    listenUntil = began + VoiceCheckHearing.quiet
    input.onListening = { [weak self, weak input] on in
      guard on, let self, let input, self.mic === input else { return }
      self.onSignal?("listening")
    }
    input.onLevel = { [weak self, weak input] db in
      guard let self, let input, self.mic === input else { return }
      self.onSignal?(Self.meter(db))
    }
    input.onSpeechStart = { [weak self, weak input] in
      guard let self, let input, self.mic === input else { return }
      self.hearing.soundStarted()
      self.listenUntil = began + VoiceCheckHearing.longest
    }
    input.onPartial = { [weak self, weak input] _, _, words in
      guard let self, let input, self.mic === input, !words.isEmpty else { return }
      self.onSignal?("recognizing")
      self.onSignal?(VoiceCheckHearing.said(words))
    }
    // Every ending releases the microphone before it reports, so the window can say it is off.
    input.onMic = { [weak self, weak input] flowing in
      guard !flowing, let self, let input, self.mic === input else { return }
      self.endMic()
      self.onSignal?("noMicrophone")
      self.finish()
    }
    input.onFailure = { [weak self, weak input] reason in
      guard let self, let input, self.mic === input else { return }
      self.endMic()
      self.onSignal?(VoiceCheckHearing.failure(reason))
      self.finish()
    }
    input.onFinal = { [weak self, weak input] _, _, words, _ in
      guard let self, let input, self.mic === input else { return }
      self.endMic()
      let result = Self.scene(words)
      if result != "missed" { self.onSignal?(VoiceCheckHearing.said(words)) }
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

  nonisolated static let heardReply = "Yes, I can hear you. Click Stop to finish."
  private var mic: LiveAgentSpeech?
  private var promptID = 0
  private var done: (() -> Void)?
  private var speaking = false
  private var until: TimeInterval = 0
  private var listenUntil: TimeInterval = 0
  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  nonisolated static let stopTip = "Click Stop. During a session you can also press Escape twice."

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
    guard Self.canHear else {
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
    if mic != nil && !Self.allowed {
      if inline != nil {
        endMic()
        onSignal?("noPermission")
      }
      finish()
      return
    }
    if now >= until { finish(); return }
    if mic != nil && now >= listenUntil {
      if inline != nil {
        endMic()
        onSignal?(hearing.timedOut)
        finish()
        return
      }
      endMic()
      panel.say("I didn’t hear a question. Check Sound → Input, then click the mic to retry.", speak: false) { _ in }
    }
  }

  func finish() {
    guard let done else { return }
    self.done = nil
    endMic()
    companion?.hide()
    done()
  }
}

@available(macOS 14, *)
@MainActor
final class AgentController {
  private enum Phase { case hello, ready, starting, running, stopped }
  private struct Pending {
    let op: String
    /// A `labels` end: answered at a stop like any request, never a read that makes another busy.
    var end = false
    let abort: () -> Void
  }

  private let channel: AgentChannel
  private var phase = Phase.hello
  /// The start request waiting on its capture preparation. Answered once: by the preparation, a
  /// cancel or a stop, whichever comes first.
  private var startingID: Int?
  private var mode = AgentMode.guide
  private var chosenMode = AgentMode.guide
  /// Replies are shown, not spoken, unless the desktop's start asks for speech.
  private var speak = false
  private var recipients: [String] = []
  private var seen = Set<Int>()
  private var answered = Set<Int>()
  private var pending: [Int: Pending] = [:]
  private var labelSwitch = AgentLabelsSwitch()
  /// Every switch back of `labels` in flight. A read starts after them, so its probe never finds a
  /// switch that is about to go off and leaves it unrecorded.
  private let labelRestores = DispatchGroup()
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
  /// The last act's element and a hash of its value and title just before it (fix 1).
  private var actBaseline: AgentElementValue.Baseline?
  /// Why each ended utterance ended, until its final goes out.
  private var utteranceEnds: [Int: String] = [:]
  /// Apps the person brought forward, newest first: where `observe` yields to when Persi is in front.
  private var recentApps = AgentRecentApps()
  /// One question, local to this helper. A change of foreground process invalidates it,
  /// even if the person later returns to that process. No screen text leaves with the ticket.
  private struct WindowOffer {
    let ticket: Int
    let expires: TimeInterval
    let epoch: Int
    let front: pid_t
    var outsidePresses: UInt64
    let window: UInt32?
    let choices: [AgentYieldRules.Window]
    let answer: String?
    let separate: Bool
  }
  private var windowOffer: WindowOffer?
  // A listing is not a question. Keep the distinction even after the ticket
  // expires, so a late explicit answer cannot resize the question itself.
  private var answeringWindow = false
  private let access = LiveAccess()
  private let permissions = LivePermissions()
  private let capture = LiveCapture()
  private var share: AgentShare?
  private var grantScope: AgentShareRequest?
  private let webAccess = AgentWebAccess()
  private let input = LiveInput()
  private let takeover = LiveTakeover()
  private let speech = LiveAgentSpeech()
  /// Set at hello when the desktop chose OpenAI; nil keeps the recognizer here alone.
  private var cloudSpeech: OpenAISpeechBackend?
  /// Each utterance's trace until its final event.
  private var speechTraces: [Int: SpeechTrace] = [:]
  /// CloudSpeechTests points the link at a local server and supplies permission snapshots.
  var makeSpeechLink: (DispatchQueue) -> OpenAISpeechLink = { OpenAISpeechLink(queue: $0) }
  /// GPT-Live voice (1953): set at hello when the desktop chose it. Its player sounds the reply
  /// chunks; LiveVoiceTests hands in a silent output.
  private var voicePlayer: VoicePlayer?
  var makeVoiceOutput: () -> VoiceOutput = { EngineVoiceOutput() }
  /// After `voiceStop` with `fallback`: no more microphone audio leaves, until the next hello.
  private var voiceFellBack = false
  private var voiceSeq = 0
  /// Listening stays deaf this long after a reply ends, as after a spoken line.
  private var voiceTailUntil = 0.0
  var permissionSnapshot: (() -> AgentPermissionMap)?
  var listeningForTest: Bool { listeningEnabled }
  var awaitingKeyForTest: Bool { voiceAwaitingKey }
  var micStatusForTest: MicStatus { turn.status }
  func simulateRunningForTest(listening: Bool) {
    phase = .running
    listeningEnabled = listening
    voiceRequested = listening
  }
  func triggerEnableVoiceForTest() { companion.onEnableVoice?() }
  func triggerEscapeOnceForTest() { escapeOnce() }
  var companionAwaitingListenForTest: Bool { companion.awaitingListen }
  var companionOverrideForTest: String? { companion.overrideForTest }
  private var turn = ListenTurn()
  /// The mic-silent warning the desktop was last told about.
  private var micSilentSent = false
  /// Ends the mic if the owed final never arrives.
  private var owedStop: DispatchWorkItem?
  private var voiceRequested = false
  /// A mic press waiting for OpenAI's first key; "Starting mic" shows meanwhile.
  private var voiceAwaitingKey = false
  /// Desktop told this helper no OpenAI key is coming right now, so presses do not wait for one.
  private var speechKeyUnavailable = false
  /// Keys taken by `speechKey` this session, and when hello chose OpenAI speech.
  private var speechKeys = 0
  private var helloAt: TimeInterval = 0
  private var listeningEnabled = false
  private let companion = LiveCompanion()
  /// The separate text window. Owned here, so the voice check's own pill never drives it.
  private let textWindow = LiveTextWindow()
  private let ink = LiveInk()
  /// Tests override the monotonic clock without sleeping.
  var testClock: (() -> TimeInterval)?
  private var now: TimeInterval { testClock?() ?? ProcessInfo.processInfo.systemUptime }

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
    input.keyEvents = { [takeover] in takeover.keyEvents }
    input.ownerInputs = { [takeover] in takeover.inputs.all }
    input.paused = { [takeover] in takeover.paused }
    input.gestureOpen = { [takeover] open in takeover.setGesture(open) }
    takeover.onOutput = { [weak self] output in
      DispatchQueue.main.async { self?.takeover(output) }
    }
    speech.onPartial = { [weak self] utterance, revision, text in
      self?.speechEvent("partial", utterance, revision, text, spokeUntil: nil)
    }
    speech.onFinal = { [weak self] utterance, revision, text, until in
      self?.speechEvent("final", utterance, revision, text, spokeUntil: until)
    }
    speech.onListening = { [weak self] listening in
      guard let self else { return }
      // Said once, when a mic kept on first listens, a retried start included; never for a mic
      // that never started.
      if self.turn.engine(listening, at: self.now) {
        self.companion.notice(ListenTurn.keepOnNotice(talk: self.companion.talk))
      }
      self.companion.showMic(self.turn)
      self.companion.setListening(listening)
      if !listening { self.micSilent(false) }
      // Listening clears the pill's note, so the fallback is said once it has started.
      if listening, self.fallbackNoteOwed {
        self.fallbackNoteOwed = false
        self.companion.voiceUnavailable(LiveAgentSpeech.fallbackNote)
      }
    }
    LiveAgentSpeech.onFallback = { [weak self] from, reason in
      guard let self else { return }
      self.fallbackNoteOwed = true
      // During hello the reply goes first; `hello` sends this after it. Apple's recognizer now
      // needs Speech Recognition, so the desktop hears that first and words its note by it.
      guard self.phase != .hello else { return }
      if self.phase != .stopped { self.reportPermissions() }
      self.emit(["event": "speechFallback", "from": from, "reason": reason])
    }
    speech.onSpeechStart = { [weak self] in
      guard let self, self.phase == .running, self.listeningEnabled else { return }
      self.lastRequest = self.now
      if self.turn.heard(at: self.lastRequest) { self.micSilent(false) }
      self.companion.showMic(self.turn)
      self.warmCapture()
    }
    speech.onQuiet = { [weak self] utterance, revision in
      guard let self, self.phase == .running, self.listeningEnabled else { return }
      self.emit(["event": "quiet", "utterance": utterance, "revision": revision])
    }
    speech.onEnd = { [weak self] utterance, reason in self?.utteranceEnds[utterance] = reason }
    // The words spoken before a stop ran: the owed stop comes now.
    speech.onDrained = { [weak self] in
      guard let self, let owed = self.turn.owed else { return }
      self.endVoice(owed)
    }
    speech.onTrace = { [weak self] utterance, trace in self?.speechTraces[utterance] = trace }
    speech.onMic = { [weak self] flowing in
      guard let self else { return }
      // Only a recovery reports a stopped stream: the input that comes back may be another device.
      if !flowing { self.turn.rerouted() }
      guard self.phase == .running, self.listeningEnabled else { return }
      self.micSilent(!flowing)
    }
    speech.onNoSpeech = { [weak self] in
      // An input that has sent only zeros is about to be named as silent: do not ask to speak.
      guard let self, self.turn.deadSince == nil else { return }
      self.companion.noSpeechYet()
    }
    speech.onLevel = { [weak self] db in
      guard let self else { return }
      self.companion.setInputLevel(db)
      // An input that goes silent mid-session keeps running: warn, and keep typing open.
      guard let silent = self.turn.level(db, at: self.now), self.phase == .running, self.listeningEnabled else { return }
      self.micSilent(silent)
    }
    speech.onFailure = { [weak self] reason in
      guard let self, self.phase == .running else { return }
      self.endVoice(.failure(reason, access: self.permissions.snapshot()))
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
    textWindow.onFrame = { [weak self] frame in
      let height = AgentDisplays.primaryHeight
      self?.takeover.excludeTextWindow(frame.map { CGRect(x: $0.minX, y: height - $0.maxY, width: $0.width, height: $0.height) })
    }
    // The close button or the pill's menu: Settings saves it as a display-only change.
    textWindow.onVisible = { [weak self] visible in self?.emit(["event": "textWindow", "visible": visible]) }
    companion.textWindowShown = { [weak self] in self?.textWindow.settings.visible ?? false }
    companion.onTextWindow = { [weak self] visible in self?.textWindow.setVisibleByPerson(visible) }
    companion.onMute = { [weak self] _ in self?.endVoice() }
    companion.onTyping = { [weak self] in self?.typing() }
    companion.onFinishDictation = { [weak self] number in
      guard let self, self.phase == .running, self.listeningEnabled else { return }
      self.takeover.finishDictation()
      // Retire any plan made before the pointer moved to Finish. Only the recognizer can finalize.
      self.emit(["event": "finishDictation", "utterance": number])
      self.speech.finishDictation(number)
    }
    companion.onEnableVoice = { [weak self] in
      guard let self, self.phase == .running else { return }
      // A second press while the first waits for OpenAI's key cancels it.
      if self.voiceAwaitingKey { self.endVoice(); return }
      self.lastRequest = self.now
      self.checkPermissions()
      guard self.phase == .running, !self.listeningEnabled else { return }
      self.voiceRequested = true
      if self.lastPermissions[.microphone] != .granted || !self.lastPermissions.speechMet() {
        self.permissions.showChecklist(mode: self.mode, map: self.lastPermissions)
      } else {
        // Only the activating panel click may be cleared. A newer input always wins.
        // enableVoice either opens the mic, holds during the first-key window, or ends with the reason.
        self.takeover.finishDictation()
        self.enableVoice(self.turn.clickMode)
      }
    }
    companion.onTyped = { [weak self] text, hasReply in self?.typed(text, hasReply: hasReply) }
    companion.onMode = { [weak self] chosen in self?.choose(chosen) }
    companion.onSpeaking = { [weak self] speaking in
      guard let self else { return }
      // Display-only captions leave listening alone. Match VOICE_SPEAKING_TAIL_MS.
      self.emit(["event": "speaking", "on": speaking])
      // A turn that waits for the engine during the line is not failing to start.
      if speaking {
        self.turn.hold(true, at: self.now)
        self.speech.suspend()
      } else if !self.anyVoiceSpeaking {
        self.turn.hold(false, at: self.now)
        self.speech.resume(after: 0.6)
      }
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
        self?.warmWebAccess()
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
    #if PERSI_HARNESS_TYPED
    harnessTyped()
    #endif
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

  /// Apple's recognizer took over from the chosen backend and the person has not been told yet.
  private var fallbackNoteOwed = false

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
         let op = AgentJSON.oneOf(AgentWire.allOps, value["op"]), op != "state", seen.insert(id).inserted {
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
    // Display only, so it also applies during a voice check and before start: every overlay
    // window, open or made later, follows it. Capture never depends on it (`AgentCaptureRule`).
    if case .recordable(let on) = request.body, phase != .hello {
      OverlaySharing.set(shown: on)
      reply(id, op, ["on": on])
      return
    }
    // Any time after hello, before start included: the next connection uses it. Never echoed.
    if case .speechKey(let secret, let model) = request.body, phase != .hello {
      // Before the reply: once the desktop reads ok, voice can start on OpenAI alone. A loss
      // reported for an earlier key after this one is ignored (`AgentSpeechKeys.lossIsCurrent`).
      if cloudSpeech != nil {
        speechKeys += 1
        speechKeyUnavailable = false
        LiveAgentSpeech.cloudKey = true
        companion.setSpeechKeyAvailable(true)
      }
      cloudSpeech?.link.setKey(secret: secret, model: model, generation: speechKeys)
      reply(id, op, ["ok": true])
      if cloudSpeech != nil { openVoiceAwaitingKey() }
      return
    }
    if case .speechKeyUnavailable = request.body, phase != .hello {
      if cloudSpeech != nil { speechKeyUnavailable = true }
      reply(id, op, ["ok": true])
      if voiceAwaitingKey { endVoice(.failure(LiveAgentSpeech.noBackup, access: lastPermissions)) }
      return
    }
    // GPT-Live reply audio is queued at once, never behind a say, a confirmation or a hand-off.
    // Without the choice, after a fallback or outside a session it is dropped.
    if case .voicePlay(let seq, let pcm) = request.body, phase != .hello {
      if phase == .running, !voiceFellBack { voicePlayer?.play(seq: seq, pcm: pcm) }
      reply(id, op, ["ok": true])
      return
    }
    if case .voiceStop(let fallback) = request.body, phase != .hello {
      voicePlayer?.stop()
      if fallback, voicePlayer != nil {
        // This Mac hears and speaks for the rest of the session: no audio leaves it any more.
        voiceFellBack = true
        speech.setVoiceTap(nil)
      }
      reply(id, op, ["ok": true])
      return
    }
    // Display only: "Show what Persi Jarvis heard" may change at any time, in a session or not.
    if case .heard(let visible) = request.body, phase != .hello {
      companion.setShowsHeard(visible)
      textWindow.setShowsRequest(visible)
      reply(id, op, ["visible": visible])
      return
    }
    // Display only too: Settings may change the text window at any time; it shows in a session.
    if case .textWindow(let visible, let font, let size, let reset) = request.body, phase != .hello {
      textWindow.apply(TextWindowSettings(visible: visible, font: TextWindowFont(font), size: CGFloat(size), reset: reset))
      reply(id, op, ["visible": textWindow.settings.visible])
      return
    }
    // A voice check is mutually exclusive with all session operations, including start.
    if practice != nil && op != "cancel" {
      if op != "state" { fail(id, op, "busy") }
      return
    }
    if phase == .hello {
      guard case .hello(let version, let mode, let speechBackend, let speechModel) = request.body else {
        if case .state = request.body { return }
        fail(id, op, "not_started")
        return
      }
      hello(id, version: version, mode: mode, speechBackend: speechBackend, speechModel: speechModel)
      return
    }
    switch request.body {
    case .hello: fail(id, op, "bad_request")
    case .permissions(let action, let name, let sample, let inline): permissionsRequest(id, action: action, name: name, sample: sample, inline: inline)
    case .start(let mode, let speak, let recipients, let share, let shortcut):
      takeover.configureTalk(shortcut)
      companion.talk = CompanionLine.shortcutLabel(shortcut)
      start(id, mode: mode, speak: speak, recipients: recipients, scope: share)
    case .state(let state, let label, let transcript, let recipient):
      guard phase == .running else { return }
      if let transcript { textWindow.setRequest(transcript) }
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
    case .listen(let on, let shortcut, let reason, let forgetKey):
      // Before anything else, even a phase change or missing grant: a refused secret is never used again.
      if forgetKey {
        cloudSpeech?.link.forget()
        companion.setSpeechKeyAvailable(false)
      }
      // An OS callback can account for exactly one matching talk key, never a second
      // shortcut, a missed event or another input. The actual quiet and press gates stand.
      if shortcut, let stamp = takeover.confirmTalk(since: windowOffer?.outsidePresses) {
        windowOffer?.outsidePresses = stamp
      }
      // Opening the typing bar must never request a permission or activate another app.
      checkPermissions()
      guard phase == .running else { fail(id, "listen", "stopped"); return }
      companion.openInput()
      if voiceAwaitingKey {
        // A second talk-shortcut press or turning the mic off cancels the held start.
        endVoice()
        reply(id, "listen", ["listening": turn.status.live])
        return
      }
      switch ListenTurn.request(on: on, shortcut: shortcut, listening: listeningEnabled, requested: voiceRequested,
                                status: turn.status, speaking: anyVoiceSpeaking,
                                resuming: speech.tailPending, missing: MicStatus.missing(lastPermissions),
                                draft: companion.hasDraft, hasReason: reason != nil) {
      case .keep:
        // The setup action while the mic is on: Persi's line ends, and listening resumes after its tail.
        companion.yieldVoice()
        voicePlayer?.stop()
      case .interrupt:
        // "I want to talk now": a line still playing ends and listens after its tail; a press in
        // the tail itself listens at once.
        let wasVoicePlaying = voicePlayer?.playing ?? false
        voicePlayer?.stop()
        if companion.speakingLine {
          companion.yieldVoice()
        } else if !wasVoicePlaying {
          voiceTailUntil = 0
          speech.resume(after: 0)
        }
      case .missing(let missing): endVoice(missing)
      case .enable:
        voiceRequested = true
        enableVoice(.continuous)
      case .draft:
        // The press is not lost silently: the words stay, and the pill says what to do.
        endVoice()
        companion.notice(ListenTurn.draftNotice)
      case .stop:
        // The shortcut is the owner's own stop for a mic that stays on. Words already spoken
        // still run first; a second press while they finish stops at once.
        if turn.owed != nil { endVoice() } else { finishThenEnd(.off) }
      case .cancel:
        // A mic asked for and not started yet: the same as Esc, so a grant cannot turn it on later.
        if permissions.checklistVisible { permissions.hideChecklist() }
        endVoice()
      case .off:
        // A refusal is named as it is: a missing grant never stands in for it.
        let status = reason.map { MicStatus.diagnostic($0) } ?? .off
        if reason != nil && listeningEnabled { finishThenEnd(status) } else { endVoice(status) }
      }
      reply(id, "listen", ["listening": turn.status.live && turn.owed == nil])
    case .windowTargets: windowTargets(id)
    case .selectWindow(let ticket, let target, let larger):
      selectWindow(id, ticket: ticket, target: target, larger: larger)
    case .showInput(let hold, let card):
      // Only after an explicit request. The panel takes the keyboard without
      // activating this helper, so the front app and its focused field stay as they were.
      guard phase == .running else { fail(id, "showInput", "stopped"); return }
      reply(id, "showInput", ["shown": companion.showInput(hold: hold, card: card)])
    case .observe(let elements, let scope, let document): observe(id, elements: elements, yield: scope, document: document)
    case .act(let obs, let command, let dryRun, let actId, let focusObs):
      act(id, obs: obs, command: command, dryRun: dryRun, actId: actId, focusObs: focusObs)
    case .waitChange(let after, let timeout, let obs, let region, let element):
      pending[id] = Pending(op: "waitChange") { [weak self] in self?.fail(id, "waitChange", "stopped") }
      let actionTime: (() -> Double?)? = mode == .guide && takeover.watchingGuide
        ? { [weak self] in self?.takeover.guideActionTime } : nil
      // Fix 1: the acted place, in a look that had a frame and is still on this display.
      let look = obs.flatMap { observations[$0] }.flatMap { $0.frameless ? nil : $0 }
      let targeted = obs != nil
      let area = look.flatMap { look in region.map { (rect: $0, width: look.map.frameWidth, height: look.map.frameHeight) } }
      let wait = capture.waitChange(after: after, timeout: Double(timeout) / 1000, actionTime: actionTime, region: area) {
        [weak self] change, t in
        guard let self else { return }
        var body = AgentRules.waitChangeReply(change, t: t, targeted: targeted)
        if self.mode == .guide, let at = body["t"] as? Double, let clicked = self.takeover.guideHit(through: at) {
          body["clickedTarget"] = clicked
        }
        self.reply(id, "waitChange", body)
      }
      if let look, let element, let baseline = actBaseline, baseline.obs == look.id, baseline.n == element,
         let target = look.element(element) {
        watchElement(id, target, obs: look.id, baseline: baseline, wait: wait, until: now + Double(timeout) / 1000)
      }
    case .apps(let since):
      if share != nil { reply(id, "apps", ["generation": 0, "apps": []]); return }
      AgentAppIndex.shared.whenReady(timeout: 3) { [weak self] in
        guard let self, self.phase == .running else { return }
        let index = AgentAppIndex.shared.snapshot()
        if let since, since == index.generation, index.built {
          self.reply(id, "apps", ["generation": index.generation, "unchanged": true])
          return
        }
        self.reply(id, "apps", ["generation": index.generation,
                                "apps": index.entries.prefix(AgentAppNames.maxIndex).map(\.json)])
      }
    case .folders(let query, let limit):
      if share != nil { reply(id, "folders", ["folders": [], "complete": false]); return }
      pending[id] = Pending(op: "folders") { [weak self] in self?.fail(id, "folders", "stopped") }
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        let found = AgentFolders.search(query, limit: limit)
        DispatchQueue.main.async {
          guard let self, self.pending[id] != nil else { return }
          self.reply(id, "folders", ["folders": found.folders.map { ["name": $0.name, "path": $0.path] },
                                     "complete": found.complete])
        }
      }
    case .facts(let bundle, let frontOnly):
      if share != nil && bundle != nil { reply(id, "facts", ["withheld": "other_app"]); return }
      if bundle != nil || frontOnly { appIdentity(id, opening: bundle) }
      else { facts(id) }
    case .labels(let marks, let flags, let skips): labels(id, marks: marks, flags: flags, skips: skips)
    case .labelsEnd:
      // Never switched off under a running read: the end is answered now and owed to it.
      guard labelSwitch.end() else {
        reply(id, "labels", ["ended": true])
        return
      }
      pending[id] = Pending(op: "labels", end: true) { [weak self] in self?.fail(id, "labels", "stopped") }
      restoreLabelSwitch { [weak self] in self?.reply(id, "labels", ["ended": true]) }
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
    case .hitTest(let obs, let x, let y):
      hitTest(id, obs: obs, x: x, y: y)
    case .ink(let obs, let shape, let target, let colour):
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
                           textScale: companion.calloutScale, avoiding: companion.occupied,
                           colour: shape.ownColour ?? colour)
      if mode == .guide {
        let screen = CGRect(x: 0, y: 0, width: observation.map.frameWidth, height: observation.map.frameHeight)
        let visible = drawn ? area?.intersection(screen) : nil
        capture.watchGuide(visible)
        takeover.watchGuide(visible.map { observation.map.quartz($0) })
      }
      reply(id, "ink", ["drawn": drawn, "t": helperTime])
    case .confirm(let obs, let text, let seconds, let x, let y, let action, let note):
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
      var around: CGRect?
      if let x, let y {
        guard x < observation.map.frameWidth, y < observation.map.frameHeight else {
          fail(id, "confirm", "bad_request")
          return
        }
        near = observation.map.appKit(CGPoint(x: x, y: y), primaryHeight: AgentDisplays.primaryHeight)
        // The control under the step, so its approval sits beside it rather than over it.
        around = AgentRules.elementAt(observation.elements.map(\.pixels), x: x, y: y)
          .map { observation.elements[$0].pixels }
          .flatMap { $0.width <= CGFloat(observation.map.frameWidth) * 0.4
            && $0.height <= CGFloat(observation.map.frameHeight) * 0.4 ? $0 : nil }
          .map { observation.map.appKit($0, primaryHeight: AgentDisplays.primaryHeight) }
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
      companion.confirm(text: text, note: note, detail: preview, seconds: seconds, near: near, around: around) { [weak self] answer in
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
    case .say(let text, let voice, let question):
      answeringWindow = question
      if !question { windowOffer = nil }
      pending[id] = Pending(op: "say") { [weak self] in self?.companion.silence() }
      textWindow.setReply(text)
      companion.say(text, speak: voice && speak) { [weak self] spoken in
        self?.reply(id, "say", ["spoken": spoken, "t": self?.helperTime ?? 0])
      }
    default:
      fail(id, request.op, "bad_request")
    }
  }

  /// The observation an effect was planned on, or a typed error.
  /// Capability `hitTest`: the app, role and untrusted name at one point of a look, and whether it
  /// is in the observed window. Posts nothing. Withheld for secure input and denied apps; a hit on
  /// this helper's own click-through panels reads the window below it instead.
  private func hitTest(_ id: Int, obs: String, x: Int, y: Int) {
    guard let observation = current(id, "hitTest", obs) else { return }
    guard x < observation.map.frameWidth, y < observation.map.frameHeight else {
      fail(id, "hitTest", "bad_request")
      return
    }
    let hold = SecureInputHold.now()
    if hold.blocksLook {
      reply(id, "hitTest", ["withheld": "secure_input"])
      return
    }
    pending[id] = Pending(op: "hitTest") { [weak self] in self?.fail(id, "hitTest", "stopped") }
    let selected = share
    let point = observation.map.quartz(CGPoint(x: CGFloat(x) + 0.5, y: CGFloat(y) + 0.5))
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      // A background app holding secure input: its window at the point is never read.
      let holderOnTop = hold.holder.map { SecureInputHold.holderOwns(point, holder: $0) } ?? false
      let reading = holderOnTop ? nil : LiveInput.hitReading(at: point, AgentAX(budget: 0.5), share: selected)
      // Nothing readable through this helper's own panels: name the window below.
      let below = reading == nil ? AgentHitBelow.owner(at: point) : nil
      let pid = reading.flatMap { $0.pid == getpid() ? nil : $0.pid } ?? below?.pid
      let blocked = holderOnTop || pid.map { hold.holder != nil && hold.blocks($0) } == true
        || pid.flatMap { NSRunningApplication(processIdentifier: $0) }.map {
          AgentExclusions.isProtected($0) || AgentExclusions.isHost(pid: $0.processIdentifier,
                                                                    bundle: $0.bundleIdentifier ?? "", url: $0.bundleURL)
        } ?? false
      DispatchQueue.main.async {
        guard let self, self.pending[id] != nil else { return }
        if let selected, reading?.pid != observation.pid || !selected.admits(pid: observation.pid)
            || self.withheldReason() != nil {
          self.reply(id, "hitTest", ["withheld": "other_app"])
          return
        }
        let hit = reading.map {
          AgentHit(bundleId: $0.bundleId, role: $0.role, name: $0.name, pid: $0.pid, window: $0.window, secure: $0.secure)
        }
        self.reply(id, "hitTest", AgentRules.hitTestReply(hit, below: below, blocked: blocked,
                                                          observedPid: observation.pid, observedWindow: observation.window,
                                                          helper: getpid()))
      }
    }
  }

  private func current(_ id: Int, _ op: String, _ obs: String, for command: AgentCommand? = nil) -> AgentObservation? {
    guard let observation = observations[obs] else {
      fail(id, op, "unknown_observation")
      return nil
    }
    guard !observation.stale(display: AgentDisplays.map(for: observation.map.displayID), now: now) else {
      fail(id, op, "stale_observation")
      return nil
    }
    // Plain facts and proof reads never authorize an effect. No launch look can point or type.
    guard observation.permitsEffect(command) else {
      fail(id, op, "unknown_observation")
      return nil
    }
    if observation.openBundle != nil { observations[obs] = nil }
    return observation
  }

  /// An explicit, local app launch needs no read of the front window. In particular, never
  /// switch away from Persi to capture another app, and never read AX, title or cursor here.
  private func appIdentity(_ id: Int, opening bundle: String?) {
    let front = NSWorkspace.shared.frontmostApplication
    let reason = withheldReason(front: front)
    if let reason, !(reason == "persi_front" && bundle != nil) {
      reply(id, "facts", ["withheld": reason])
      return
    }
    guard let front, let map = NSScreen.main.flatMap(AgentDisplays.map(screen:)) else {
      reply(id, "facts", ["withheld": "no_display"])
      return
    }
    let pid = front.processIdentifier
    let identifier = front.bundleIdentifier ?? ""
    let started = helperTime
    observationCount += 1
    let obs = "o\(observationCount)"
    if let bundle {
      guard mode == .act, !takeover.paused else { fail(id, "facts", "busy"); return }
      approval = nil
      forgetLaunch()
      var look = AgentObservation(id: obs, map: map, t: started, pid: pid, bundleID: identifier,
                                  window: nil, elements: [], focused: nil, created: now,
                                  inputs: takeover.inputs.all, acts: actsPosted)
      look.frameless = true
      look.openBundle = bundle
      remember(look)
    }
    // The desktop only needs an identity for proof. The native guard keeps the real preflight
    // identity and count locally, including when the companion has keyboard focus.
    let app: AgentJSONObject = ["name": "", "bundleId": bundle == nil ? AgentText.line(identifier, max: 255) : "",
                                "pid": bundle == nil ? Int(pid) : 0]
    reply(id, "facts", ["obs": obs, "t": started, "app": app, "cursor": NSNull(),
                         "window": NSNull(), "focused": NSNull()])
  }

  /// Fix 8: front app, window, focus and pointer read now, with no frame, no JPEG and no element
  /// walk. Withheld as `observe` is; it never yields to another app.
  private func facts(_ id: Int) {
    if let reason = withheldReason() {
      reply(id, "facts", ["withheld": reason])
      return
    }
    guard let front = NSWorkspace.shared.frontmostApplication, let map = observeDisplay() else {
      reply(id, "facts", ["withheld": "no_display"])
      return
    }
    _ = webAccess.prepare(front, now: now)
    pending[id] = Pending(op: "facts") { [weak self] in self?.fail(id, "facts", "stopped") }
    let inputs = takeover.inputs.all
    let acts = input.inFlight > 0 || pending.values.contains(where: { $0.op == "act" }) ? -1 : actsPosted
    let pid = front.processIdentifier
    let bundle = front.bundleIdentifier ?? ""
    let name = AgentText.line(front.localizedName, max: 200)
    let cursor = map.frame(fromAppKit: NSEvent.mouseLocation, primaryHeight: AgentDisplays.primaryHeight)
    let started = helperTime
    let regions = share.map { CaptureOwners.read(map, share: $0)?.regions ?? [] }
    if regions?.isEmpty == true {
      reply(id, "facts", ["withheld": "shared_app_away"])
      return
    }
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let snapshot = LiveElements.snapshot(pid: pid, map: map, elements: false, budget: 0.3, regions: regions)
      DispatchQueue.main.async {
        guard let self, self.pending[id] != nil else { return }
        if let reason = self.withheldReason() {
          self.reply(id, "facts", ["withheld": reason])
          return
        }
        // The front app changed during the read: these facts would name the wrong app.
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              self.observeDisplay()?.displayID == map.displayID else {
          self.fail(id, "facts", "stale_observation")
          return
        }
        self.observationCount += 1
        let obs = "o\(self.observationCount)"
        var observation = AgentObservation(id: obs, map: map, t: started, pid: pid, bundleID: bundle,
                                           window: snapshot.window?.id, elements: [], focused: snapshot.focused,
                                           created: self.now, focusElement: snapshot.focusElement, appName: name,
                                           inputs: inputs, acts: acts, windowFrame: snapshot.windowFrame,
                                           focusOnOtherDisplay: snapshot.focusOnOtherDisplay)
        observation.frameless = true
        self.remember(observation)
        var body: AgentJSONObject = [
          "obs": obs, "t": started, "app": ["name": name, "bundleId": AgentText.line(bundle, max: 255), "pid": Int(pid)],
        ]
        if snapshot.focusOnOtherDisplay { body["focusOnOtherDisplay"] = true }
        if let cursor, cursor.x >= 0, cursor.y >= 0, cursor.x < CGFloat(map.frameWidth), cursor.y < CGFloat(map.frameHeight) {
          body["cursor"] = ["x": Int(cursor.x.rounded(.down)), "y": Int(cursor.y.rounded(.down))]
        } else {
          body["cursor"] = NSNull()
        }
        body["window"] = snapshot.window.map { ["id": Int($0.id), "title": $0.title] as AgentJSONObject } ?? NSNull()
        body["focused"] = snapshot.focused?.json ?? NSNull()
        self.reply(id, "facts", body)
      }
    }
  }

  /// Capability `labels`: VS Code's front window made readable and read for one local routine.
  /// Withheld as `observe` is; an app outside the test host list is unsupported. It never brings
  /// an app forward, and the labels go only to the desktop.
  private func labels(_ id: Int, marks: [String], flags: [String], skips: [String]) {
    guard !pending.values.contains(where: { $0.op == "labels" && !$0.end }) else {
      fail(id, "labels", "busy")
      return
    }
    if let reason = withheldReason() {
      reply(id, "labels", ["withheld": reason])
      return
    }
    guard let front = NSWorkspace.shared.frontmostApplication, !front.isTerminated,
          AgentLabels.admitsApp(bundle: front.bundleIdentifier ?? "",
                                host: AgentExclusions.isHost(pid: front.processIdentifier,
                                                             bundle: front.bundleIdentifier ?? "", url: front.bundleURL),
                                protected: AgentExclusions.isProtected(front)) else {
      fail(id, "labels", "unsupported")
      return
    }
    pending[id] = Pending(op: "labels") { [weak self] in self?.fail(id, "labels", "stopped") }
    let pid = front.processIdentifier
    let app: AgentJSONObject = ["name": AgentText.line(front.localizedName, max: 200),
                                "bundleId": AgentText.line(front.bundleIdentifier, max: 255), "pid": Int(pid)]
    let started = helperTime
    labelSwitch.start(id)
    labelRestores.notify(queue: .global(qos: .userInitiated)) { [weak self] in
      let read = AgentLabels.read(front, marks: marks, flags: flags, skips: skips)
      DispatchQueue.main.async {
        guard let self else { AgentElectronAccess.restoreSwitched(); return }
        // Settled here for every answer below. A stop or cancel that ran during the read may have
        // restored the switch before this read set it, and an end may be owed to it: switch back,
        // unless another read still runs and needs it.
        let abandoned = self.pending[id] == nil
        if self.labelSwitch.finish(id, abandoned: abandoned) { self.restoreLabelSwitch() }
        guard !abandoned else { return }
        if let reason = self.withheldReason() {
          self.reply(id, "labels", ["withheld": reason])
          return
        }
        // The front app changed during the read: these labels would name the wrong app.
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
          self.fail(id, "labels", "stale_observation")
          return
        }
        var body = read.json
        body["t"] = started
        body["app"] = app
        self.reply(id, "labels", body)
      }
    }
  }

  /// Switches back every process `labels` switched on, off the main queue, then runs `done` on it.
  private func restoreLabelSwitch(then done: (() -> Void)? = nil) {
    labelRestores.enter()
    DispatchQueue.global(qos: .userInitiated).async { [labelRestores] in
      AgentElectronAccess.restoreSwitched()
      labelRestores.leave()
      if let done { DispatchQueue.main.async(execute: done) }
    }
  }

  /// Fix 1: the acted element's value or title changed since just before the act. Polled while
  /// the change wait runs; the values stay in memory as hashes and never cross the pipe.
  /// An AX element handed to a background read. AX calls are thread safe; the element is only
  /// read there, never changed.
  private struct AgentAXHandle: @unchecked Sendable { let element: AXUIElement }

  /// The AX read runs off the main thread, so a slow app never holds up Stop or a takeover; the
  /// answer comes back to main, where the wait is checked again before any reply.
  private func watchElement(_ id: Int, _ target: AgentElement, obs: String,
                            baseline: AgentElementValue.Baseline, wait: (after: Double, epoch: Int), until: TimeInterval) {
    guard pending[id] != nil, phase == .running, actBaseline === baseline else { return }
    let element = AgentAXHandle(element: target.element)
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let value = AgentElementValue.read(element.element, valueOnly: baseline.valueOnly)
      DispatchQueue.main.async {
        guard let self, self.pending[id] != nil, self.phase == .running, self.actBaseline === baseline,
              self.now < until else { return }
        if let body = baseline.reply(obs: obs, n: target.n, value: value, t: self.helperTime) {
          // The comparison may have been lost while AX was reading, before the next capture tick.
          guard self.capture.canCompare(wait) else { return }
          self.reply(id, "waitChange", body)
          return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { [weak self] in
          self?.watchElement(id, target, obs: obs, baseline: baseline, wait: wait, until: until)
        }
      }
    }
  }

  // MARK: Hello, permissions, start

  /// What `hello` offers. AgentTests pins it, so a capability the desktop needs is never left out.
  static var localSpeechBuilt: Bool {
    #if LIVE_LOCAL_SPEECH
    return true
    #else
    return false
    #endif
  }

  /// The desktop's choice of speech backend, before anything listens. A choice this helper cannot
  /// run falls back to Apple's recognizer and says so; it never becomes a cloud service.
  @discardableResult
  func chooseSpeech(_ backend: String?, model: String?) -> String? {
    guard let backend, backend != "apple" else {
      LiveAgentSpeech.choose(nil)
      return nil
    }
    #if LIVE_LOCAL_SPEECH
    if backend == LocalSpeechBackend.name, let model, model.hasPrefix("/"), LocalSpeechBackend.installed(model) {
      let local = LocalSpeechBackend(directory: model)
      // Apple's recognizer takes over at once, also in a session already listening for this model.
      local.onFailed = { [weak self, weak local] in
        guard let local, LiveAgentSpeech.chosen === local else { return }
        LiveAgentSpeech.fallBack("model_failed")
        self?.speech.chosenFailed()
      }
      LiveAgentSpeech.choose(local)
      local.prepare()
      return nil
    }
    #endif
    let reason = backend == "parakeet-v3" && Self.localSpeechBuilt ? "model_missing" : "not_built"
    LiveAgentSpeech.choose(MissingSpeechBackend(id: backend))
    LiveAgentSpeech.fallBack(reason)
    return reason
  }

  static func helloCapabilities(speech: Bool) -> [String] {
    var capabilities = ["capture", "elements", "ink", "input"]
    if speech { capabilities.append("speech") }
    capabilities += ["voice", "takeover", "companion", "handoff", "apps", "folders", "openContext", "focusFrame", "facts", "waitTarget"]
    if speech { capabilities += ["micWatch", "quiet"] }
    // cloudSpeech: the desktop may choose OpenAI; every turn still has the recognizer here to fall back on.
    capabilities += ["recordable", "listen", "textWindow", "cloudSpeech"]
    // The local speech model is in this build. Without it the desktop never offers the choice.
    if AgentController.localSpeechBuilt { capabilities.append("localSpeech") }
    // With OpenAI speech, Speech Recognition is only the backup and never holds voice back.
    capabilities.append("speechBackup")
    // VS Code's own test commands: its labels, read only for that routine, and two-stroke shortcuts.
    capabilities += ["labels", "chords"]
    // files: `openFile` in a code editor, and a code editor's document in the observe window.
    capabilities.append("files")
    // confirmNote: the approval card shows what the step does, or why it asks, under its title.
    capabilities += ["showInput", "windowTargets", "talkShortcut", "confirmNote"]
    // micStop: the talk shortcut toggles a mic that stays on, and `listen` off may say why.
    capabilities.append("micStop")
    // t83: drag, draw, text and path ink that can stay, window places, the drop hit test and the
    // window frame. Held keys, insert and zoom are not in this helper.
    // 1953 liveVoice: GPT-Live microphone frames, its reply player and half duplex. heard: the
    // person's own words show, or only Persi's replies.
    return capabilities + AgentWire.gestureCapabilities + AgentWire.voiceCapabilities
  }

  /// GPT-Live voice was chosen: microphone frames go to the desktop while listening, and reply
  /// chunks play here with listening off for their whole length (half duplex).
  private func startLiveVoice() {
    voiceFellBack = false
    voiceSeq = 0
    let player = VoicePlayer(output: makeVoiceOutput())
    player.onPlaying = { [weak self] on in self?.voicePlaying(on) }
    voicePlayer = player
    let framer = VoiceFramer()
    speech.setVoiceTap { [weak self] pcm in
      // Speech queue: whole 20 ms frames, then main sends what the gate lets through.
      let frames = framer.push(pcm)
      guard !frames.isEmpty else { return }
      DispatchQueue.main.async { for frame in frames { self?.voiceFrame(frame) } }
    }
  }

  private func voiceFrame(_ frame: Data) {
    guard AgentRules.sendsVoice(running: phase == .running, listening: listeningEnabled, fellBack: voiceFellBack,
                                playing: voicePlayer?.playing ?? true, tailUntil: voiceTailUntil, now: now)
    else { return }
    voiceSeq += 1
    emit(["event": "voiceIn", "seq": voiceSeq, "pcm": frame.base64EncodedString()])
  }

  private var anyVoiceSpeaking: Bool {
    companion.speakingLine || (voicePlayer?.playing ?? false)
  }

  /// The reply started or ended: the desktop mutes GPT-Live, and listening here is off until
  /// the quiet tail after it, as for a spoken line, so the reply is never heard as a request.
  private func voicePlaying(_ on: Bool) {
    emit(["event": "voicePlaying", "on": on])
    if on {
      turn.hold(true, at: now)
      speech.suspend()
    } else {
      voiceTailUntil = now + AgentRules.voiceTail
      if !anyVoiceSpeaking {
        turn.hold(false, at: now)
        speech.resume(after: AgentRules.voiceTail)
      }
    }
  }

  private func hello(_ id: Int, version: Int, mode: AgentMode, speechBackend: String?, speechModel: String?) {
    guard version == AgentWire.version else {
      fail(id, "hello", "version_mismatch")
      return
    }
    // Before anything listens and before the permission snapshot: a local model needs no Speech
    // Recognition grant, so the report below already says so. OpenAI keeps the recognizer here
    // under it, so it is not a choice that replaces Apple's.
    var fellBack: String?
    if speechBackend == OpenAISpeechBackend.id {
      LiveAgentSpeech.choose(nil, cloud: OpenAISpeechBackend.id)
      let backend = OpenAISpeechBackend(apple: speech.apple, link: makeSpeechLink(speech.queue))
      // A preference alone cannot send audio. Show the destination while the link has
      // a credential, including when an individual transcript falls back after sending.
      backend.link.onKeyReady = { [weak self] key in
        DispatchQueue.main.async {
          guard let self, AgentSpeechKeys.lossIsCurrent(lost: key, accepted: self.speechKeys) else { return }
          LiveAgentSpeech.cloudKey = true
          self.companion.setSpeechKeyAvailable(true)
        }
      }
      backend.link.onKeyLost = { [weak self] reason, key in
        DispatchQueue.main.async { self?.keyLost(reason, key: key) }
      }
      speechKeys = 0
      speechKeyUnavailable = false
      helloAt = now
      cloudSpeech = backend
      speech.backend = backend
    } else if speechBackend == AgentWire.liveVoiceBackend {
      // GPT-Live hears through the desktop. The recognizer here still ends each utterance and
      // gives its words whenever GPT-Live cannot, so it stays the chosen one.
      LiveAgentSpeech.choose(nil)
      startLiveVoice()
    } else {
      fellBack = chooseSpeech(speechBackend, model: speechModel)
    }
    self.mode = mode
    chosenMode = mode
    phase = .ready
    let map = permissions.snapshot()
    lastPermissions = map
    // The OpenAI key comes after hello: with Apple as the backup, the microphone is enough to offer voice.
    let capabilities = Self.helloCapabilities(speech: LiveAgentSpeech.available
      || (LiveAgentSpeech.appleRole == .backup && LiveAgentSpeech.authorized))
    reply(id, "hello", ["version": AgentWire.version, "capabilities": capabilities,
                        "permissions": AgentPermissionReport.json(map)])
    // After the reply, so the desktop knows the helper before it hears why its choice is not in use.
    if let fellBack, let speechBackend { emit(["event": "speechFallback", "from": speechBackend, "reason": fellBack]) }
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
    if phase == .running, turn.due(at: now) {
      // No key came for a held press: nothing could hear it, and the reason says so.
      if voiceAwaitingKey {
        endVoice(.failure(LiveAgentSpeech.noBackup, access: lastPermissions))
      } else {
        turn.expire(at: now)
        endVoice(turn.status)
      }
    }
    checkIdle()
  }

  private func checkIdle() {
    guard phase == .running else { return }
    let handoffOpen = pending.values.contains { $0.op == "handoff" }
    let idleLimit = AgentRules.idleLimit(handoffOpen: handoffOpen, voiceSetup: permissions.checklistVisible)
    let idle = AgentRules.idle(now: now, lastRequest: lastRequest, limit: idleLimit,
                               micOn: listeningEnabled && turn.mode == .continuous, busy: companion.busy)
    lastRequest = idle.lastRequest
    switch idle.action {
    case .endMic:
      // The mic that stays on turns off and says why. The session waits another idle limit.
      endVoice(.quiet)
    case .stop: stop("idle_timeout")
    case nil: break
    }
  }

  /// Controller-level test seam: runs the real idle check with a continuous mic on or off.
  func testCheckIdle(startAt: TimeInterval, now current: TimeInterval, micOn: Bool, busy: Bool,
                     reuseState: Bool = false) -> (status: MicStatus, listening: Bool, lastRequest: TimeInterval, stopped: Bool) {
    if !reuseState {
      phase = .running
      lastRequest = startAt
      if micOn {
        let access: AgentPermissionMap = [.microphone: .granted, .speech: .granted]
        _ = turn.begin(.continuous, at: startAt, access: access)
        _ = turn.engine(true, at: startAt)
        listeningEnabled = true
        voiceRequested = true
      } else {
        turn.end(.off)
        listeningEnabled = false
        voiceRequested = false
      }
    }
    companion.setState(busy ? "working" : "done", label: nil, transcript: nil, recipient: nil)
    testClock = { current }
    checkIdle()
    return (turn.status, listeningEnabled, lastRequest, phase == .stopped)
  }

  /// Controller-level test seam: runs the real `typing()` handler while a mic click awaits a grant.
  func testTypingCancelsPendingMic() -> (wasVisible: Bool, requested: Bool, checklistVisible: Bool, status: MicStatus) {
    phase = .running
    turn.end(.off)
    voiceRequested = true
    listeningEnabled = false
    permissions.showChecklist(mode: .guide, map: [.microphone: .denied])
    let wasVisible = permissions.checklistVisible
    typing()
    return (wasVisible, voiceRequested, permissions.checklistVisible, turn.status)
  }

  /// Sends the permission report when it changed. Nothing else follows from it here.
  @discardableResult
  private func reportPermissions() -> AgentPermissionMap {
    let map = permissionSnapshot?() ?? permissions.snapshot()
    if map != lastPermissions {
      lastPermissions = map
      emit(["event": "permissions", "permissions": AgentPermissionReport.json(map)])
    }
    return map
  }

  /// OpenAI's key `key` was refused or expired. A loss for a key older than the latest accepted one
  /// arrives late and changes nothing. Otherwise voice ends when nothing else can hear.
  func keyLost(_ reason: String, key: Int) {
    guard AgentSpeechKeys.lossIsCurrent(lost: key, accepted: speechKeys) else { return }
    LiveAgentSpeech.cloudKey = false
    companion.setSpeechKeyAvailable(false)
    emit(["event": "speechKeyLost", "reason": reason])
    checkPermissions()
  }

  func checkPermissions() {
    guard phase != .stopped else { return }
    let map = reportPermissions()
    permissions.updateChecklist(mode: mode, map: map)
    // The pill names a voice step only while a press could start one (M3-07): the same test
    // `enableVoice` makes.
    companion.voiceReady = AgentRules.voiceReady(missing: MicStatus.missing(map), available: LiveAgentSpeech.available)
    guard phase == .running else { return }
    let hears = LiveAgentSpeech.appleRole != .backup
      || LiveAgentSpeech.canHear(.backup, recognizer: map[.speech] == .granted, cloudKey: LiveAgentSpeech.cloudKey)
    switch AgentPermissionReport.update(mode, map, listening: listeningEnabled, settingUp: voiceRequested && permissions.checklistVisible,
                                        hears: hears) {
    case .keep:
      if voiceAwaitingKey {
        if map[.microphone] != .granted {
          endVoice(MicStatus.missing(map) ?? .failed)
        } else if LiveAgentSpeech.available {
          openVoiceAwaitingKey()
        }
      }
    case .stopSession: stop("permission_revoked")
    case .nothingToHear:
      // OpenAI has no key and Speech Recognition was turned off: the mic ends with the reason.
      endVoice(.failure(LiveAgentSpeech.noBackup, access: map))
    case .disableVoice:
      endVoice(MicStatus.missing(map) ?? .failed)
    case .finishVoiceSetup:
      lastRequest = now
      permissions.hideChecklist()
      enableVoice(turn.clickMode)
    }
  }

  private func enableVoice(_ mode: ListenTurn.Mode) {
    guard phase == .running, voiceRequested, !listeningEnabled, !voiceAwaitingKey else { return }
    guard turn.begin(mode, at: now, access: lastPermissions) else { endVoice(turn.status); return }
    guard LiveAgentSpeech.available else {
      // Right after start OpenAI's first key may still be on its way, and nothing else can hear:
      // the pill shows "Starting mic" until it comes, instead of failing a press that will work.
      if AgentSpeechKeys.holdsForFirstKey(role: LiveAgentSpeech.appleRole, micReady: LiveAgentSpeech.authorized,
                                          appleAllowed: LiveAgentSpeech.speechStatus() == .authorized,
                                          cloudKey: LiveAgentSpeech.cloudKey, accepted: speechKeys,
                                          sinceHello: now - helloAt, unavailable: speechKeyUnavailable) {
        voiceAwaitingKey = true
        companion.showMic(turn)
        return
      }
      endVoice(.failure(LiveAgentSpeech.unavailableReason, access: lastPermissions))
      return
    }
    openVoice()
  }

  /// A press held for OpenAI's first key: the key came, so the mic opens now.
  private func openVoiceAwaitingKey() {
    guard voiceAwaitingKey, phase == .running else { return }
    voiceAwaitingKey = false
    guard LiveAgentSpeech.available else {
      endVoice(.failure(LiveAgentSpeech.unavailableReason, access: lastPermissions))
      return
    }
    openVoice()
  }

  private func openVoice() {
    // The person asked to speak: Persi's line ends now, and the engine opens after its quiet
    // tail, so it never hears Persi's own voice. A GPT-Live reply stops too.
    companion.yieldVoice()
    voicePlayer?.stop()
    // A refused press's line is answered now; showMic renders the change.
    companion.endNotice(on: .micOn)
    companion.showMic(turn)
    listeningEnabled = true
    lastRequest = now
    companion.voiceEnabled()
    speech.setMuted(false)
    emit(["event": "mute", "on": false])
    speech.start(playing: anyVoiceSpeaking)
    cloudSpeech?.link.warm()
  }

  /// The open utterance's audio ends now; every open utterance's final runs, then the mic turns
  /// off with `reason`. A drain that never comes still turns it off, after the 2 s expiry.
  private func finishThenEnd(_ reason: MicStatus) {
    turn.owe(reason)
    speech.finishOpen()
    companion.showMic(turn)
    owedStop?.cancel()
    let work = DispatchWorkItem { [weak self] in
      MainActor.assumeIsolated {
        guard let self, let owed = self.turn.owed else { return }
        self.endVoice(owed)
      }
    }
    owedStop = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: work)
  }

  private func endVoice(_ reason: MicStatus = .off) {
    owedStop?.cancel()
    owedStop = nil
    let active = listeningEnabled
    let awaiting = voiceAwaitingKey
    if active { companion.clearNotice() }
    voiceAwaitingKey = false
    voiceAwaitingKey = false
    voiceRequested = false
    listeningEnabled = false
    turn.end(reason)
    if active {
      speech.stop()
      cloudSpeech?.link.close()
      companion.voiceDisabled()
      emit(["event": "mute", "on": true])
    } else if awaiting {
      emit(["event": "mute", "on": true])
    }
    micSilent(false)
    companion.showMic(turn)
  }

  /// The pill and the desktop hold one mic-silent warning: set or clear both together.
  private func micSilent(_ on: Bool) {
    companion.setMicSilent(on)
    guard micSilentSent != on else { return }
    micSilentSent = on
    emit(["event": "mic", "state": on ? "silent" : "flowing"])
  }

  private func typing() {
    guard phase == .running else { return }
    if AgentRules.typingDropsPendingMic(requested: voiceRequested, listening: listeningEnabled,
                                        checklistVisible: permissions.checklistVisible) {
      // A typed draft also wins over a retry that is waiting for a permission grant.
      voiceRequested = false
      permissions.hideChecklist()
    }
    guard turn.mode == .once else { return }
    turn.typed()
    endVoice()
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

  private func start(_ id: Int, mode requested: AgentMode, speak: Bool, recipients: [String],
                     scope: AgentShareRequest) {
    let selected = AgentShare(scope)
    guard (scope == .screen || selected != nil), grantScope == nil || grantScope == scope else {
      fail(id, "start", "bad_request")
      return
    }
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
    startingID = id
    // Every mode needs the takeover tap: without it double Esc does not reach this helper while
    // another app has the keyboard, so the session is withheld.
    // Never a tap attempt macOS would answer with an Input Monitoring prompt; the desktop says why.
    let tapped = AgentRules.mayTap(accessibility: AXIsProcessTrusted(), listen: CGPreflightListenEventAccess())
      && takeover.start()
    if !AgentRules.admitStart(mode: mode, tapped: tapped) {
      phase = .ready
      startingID = nil
      fail(id, "start", "no_permission")
      return
    }
    grantScope = scope
    share = selected
    companion.sharedAppName = selected?.name
    capture.pin(selected)
    if selected == nil { AgentAppIndex.shared.start() }
    prepareStart(id, recipients: recipients, retries: 1)
  }

  /// R3-2: a preparation that failed, for example because a protected app started during it, is
  /// tried once more with a fresh filter while the start is still waiting, then refused.
  private func prepareStart(_ id: Int, recipients: [String], retries: Int) {
    capture.exclusions = capture.exclusionsNow()
    capture.prepareStart(share: share) { [weak self] ok in
      guard let self else { return }
      // A cancel or stop already answered this start; a later start has its own preparation.
      guard self.phase == .starting, self.startingID == id else { return }
      switch AgentRules.startStep(ok: ok, retries: retries, stopping: AgentStopLatch.shared.tripped) {
      case .run: break
      case .retry:
        self.prepareStart(id, recipients: recipients, retries: retries - 1)
        return
      case .refuse(let reason):
        self.phase = .ready
        self.startingID = nil
        // Stopping already: the stop ends the tap itself. Disabling the tap here can come back as
        // a lost tap, a second stop event with the wrong reason (t102, inferred from the pilot).
        if reason == "no_permission" {
          self.takeover.stop()
          self.checkPermissions()
        }
        self.fail(id, "start", reason)
        return
      }
      self.startingID = nil
      self.phase = .running
      self.lastRequest = self.now
      self.warmWebAccess()
      self.permissions.hideChecklist()
      self.input.refreshKeyboardLayout()
      // Before the pill first shows, so it never offers a press that would fail.
      self.companion.voiceReady = AgentRules.voiceReady(missing: MicStatus.missing(self.lastPermissions),
                                                        available: LiveAgentSpeech.available)
      self.companion.show(mode: self.mode, possible: AgentPermissionReport.possibleModes(self.lastPermissions),
                          recipients: recipients)
      self.textWindow.start()
      self.reply(id, "start", ["started": true])
    }
  }

  // MARK: Observe and act

  /// `checkScreen` false skips the permission read, for the per-frame check on every capture.
  private func withheldReason(checkScreen: Bool = true,
                              front: NSRunningApplication? = NSWorkspace.shared.frontmostApplication) -> String? {
    let bundle = front?.bundleIdentifier ?? ""
    let host = front.map { AgentExclusions.isHost(pid: $0.processIdentifier, bundle: bundle, url: $0.bundleURL) }
    let screensaver = !NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.ScreenSaver.Engine")
      .isEmpty
    let unlocked = LiveController.unlocked(CGSessionCopyCurrentDictionary() as? [String: Any]) && !screensaver
      && bundle != "com.apple.loginwindow"
    return AgentRules.withheld(stopped: phase == .stopped || AgentStopLatch.shared.tripped,
                               screen: !checkScreen || permissions.snapshot()[.screen] == .granted,
                               secureInput: SecureInputHold.now().blocksLook, unlocked: unlocked,
                               hostFront: host ?? false,
                               deniedFront: front.map(AgentExclusions.isProtected) ?? AgentPolicy.isDenied(bundle),
                               otherApp: share?.admits(front) == false,
                               sharedAway: checkScreen && share != nil && share?.visibleOwner() == nil)
  }

  /// No screenshot, app launch or switch while considering a window. A protected foreground
  /// withholds the entire list. Filter background secure-input holders before reading any names.
  private func windowTargets(_ id: Int) {
    windowOffer = nil
    guard mode == .act else { fail(id, "windowTargets", "guide_mode"); return }
    guard takeover.running, AgentPermissionReport.ready(.act, permissions.snapshot()) else {
      reply(id, "windowTargets", ["withheld": "no_permission"])
      return
    }
    let withheld = withheldReason()
    if let reason = withheld, reason != "persi_front" {
      reply(id, "windowTargets", ["withheld": reason])
      return
    }
    guard let front = NSWorkspace.shared.frontmostApplication, !front.isTerminated,
          !AgentPolicy.isTerminal(front.bundleIdentifier ?? "") else {
      reply(id, "windowTargets", ["withheld": "denied_app"])
      return
    }
    let pid = front.processIdentifier
    let outsidePresses = takeover.outsidePresses
    let rows = AgentYieldRules.ordinaryWindows()
    let persi = withheld == "persi_front"
    let choices = AgentYieldRules.choices(front: pid, persi: persi, recent: recentApps.pids, rows: rows,
      candidates: AgentYieldRules.candidates(), excluded: AgentExclusions.current().pids,
      admits: { [share] in share?.admits(pid: $0) != false },
      name: { NSRunningApplication(processIdentifier: $0)?.localizedName })
    guard takeover.running, AgentPermissionReport.ready(.act, permissions.snapshot()),
          NSWorkspace.shared.frontmostApplication?.processIdentifier == pid, withheldReason() == withheld,
          takeover.outsidePresses == outsidePresses
    else { reply(id, "windowTargets", ["withheld": "no_frame"]); return }
    let separate = textWindow.isShown
    let answer = separate ? textWindow.requestReply : companion.requestReply
    let offer = WindowOffer(ticket: id, expires: now + 60, epoch: requestEpoch, front: pid,
                            outsidePresses: outsidePresses, window: rows.first { $0.0 == pid }?.1, choices: choices,
                            answer: answer?.isEmpty == false ? answer : nil, separate: separate)
    windowOffer = offer
    DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in
      if self?.windowOffer?.ticket == id { self?.windowOffer = nil }
    }
    reply(id, "windowTargets", ["persi": persi, "windows": choices.map(\.json), "reply": offer.answer != nil])
  }

  /// A pick can only move an already visible app to the front. It never reopens an app or
  /// sends an input event. The desktop takes another bound look before the usual act gate.
  private func selectWindow(_ id: Int, ticket: Int, target: UInt32?, larger: Bool) {
    func finish(_ selected: Bool) { reply(id, "selectWindow", ["selected": selected]) }
    guard !pending.values.contains(where: { $0.op == "selectWindow" }),
          let offer = windowOffer, offer.ticket == ticket else { finish(false); return }
    windowOffer = nil
    let baseline = takeover.inputs.all
    guard phase == .running, now < offer.expires, mode == .act,
          takeover.running, AgentPermissionReport.ready(.act, permissions.snapshot()),
          takeover.outsidePresses == offer.outsidePresses,
          requestEpoch == offer.epoch || requestEpoch == offer.epoch + 1,
          !uncertain, input.inFlight == 0, !takeover.paused, !companion.confirming, !companion.handingOff,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == offer.front else { finish(false); return }
    let hold = withheldReason()
    guard hold == nil || hold == "persi_front" else { finish(false); return }
    let rows = AgentYieldRules.ordinaryWindows()
    guard takeover.inputs.all == baseline, takeover.outsidePresses == offer.outsidePresses,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == offer.front,
          rows.first(where: { $0.0 == offer.front })?.1 == offer.window else { finish(false); return }
    if target == nil {
      guard let answer = offer.answer, textWindow.isShown == offer.separate else { finish(false); return }
      if offer.separate { textWindow.resizeAnswer(larger, answer: answer) }
      else { companion.resizeAnswer(larger, answer: answer) }
      companion.notice("Text reply size")
      finish(true)
      return
    }
    // For a short spoken answer the talk modifiers can still be in the quiet interval.
    // Wait once, without blocking the main thread. A focus change cancels windowOffer,
    // and any input, new request or tap gap invalidates the captured state. Re-run the
    // complete gate on wake. No retry on another window or bypass of takeover.quiet.
    guard let delay = takeover.selectionDelay, now + delay < offer.expires else { finish(false); return }
    if delay > 0 {
      let epoch = requestEpoch
      windowOffer = offer
      pending[id] = Pending(op: "selectWindow") { [weak self] in self?.fail(id, "selectWindow", "cancelled") }
      DispatchQueue.main.asyncAfter(deadline: .now() + delay + 0.01) { [weak self] in
        guard let self, self.pending.removeValue(forKey: id) != nil else { return }
        guard self.windowOffer?.ticket == ticket else { self.reply(id, "selectWindow", ["selected": false]); return }
        guard self.requestEpoch == epoch, self.takeover.inputs.all == baseline, self.takeover.quiet else {
          self.windowOffer = nil
          self.reply(id, "selectWindow", ["selected": false])
          return
        }
        self.selectWindow(id, ticket: ticket, target: target, larger: larger)
      }
      return
    }
    guard let chosen = offer.choices.first(where: { $0.id == target }),
          rows.first(where: { $0.0 == chosen.pid })?.1 == chosen.id,
          let app = NSRunningApplication(processIdentifier: chosen.pid), !app.isTerminated,
          app.bundleIdentifier == chosen.bundle, app.activationPolicy == .regular, share?.admits(app) != false,
          !AgentExclusions.current().pids.contains(chosen.pid), !AgentExclusions.isProtected(app),
          !AgentPolicy.isTerminal(chosen.bundle), !AgentExclusions.isHost(pid: chosen.pid, bundle: chosen.bundle, url: app.bundleURL),
          takeover.running, AgentPermissionReport.ready(.act, permissions.snapshot()), withheldReason() == hold,
          now < offer.expires, takeover.inputs.all == baseline, takeover.outsidePresses == offer.outsidePresses,
          takeover.quiet,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == offer.front else { finish(false); return }
    if chosen.pid == offer.front { finish(true); return }
    pending[id] = Pending(op: "selectWindow") { [weak self] in self?.fail(id, "selectWindow", "cancelled") }
    if NSApp.isActive { NSApp.yieldActivation(to: app) }
    app.activate()
    let until = now + 1.2
    func check() {
      guard pending[id] != nil else { return }
      let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
      let reason = withheldReason()
      guard phase == .running, mode == .act, !app.isTerminated, takeover.running,
            AgentPermissionReport.ready(.act, permissions.snapshot()), takeover.inputs.all == baseline,
            takeover.quiet, now < until, now < offer.expires,
            front == chosen.pid || front == offer.front, reason == nil || reason == "persi_front"
      else { finish(false); return }
      if front == chosen.pid {
        finish(reason == nil && AgentYieldRules.ordinaryWindows().first { $0.0 == chosen.pid }?.1 == chosen.id)
      } else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) { check() }
      }
    }
    check()
  }

  private func observe(_ id: Int, elements: AgentLookDetail, yield scope: AgentYield? = nil, document: Bool = false) {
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
      guard (share == nil || reason == "persi_front"), AgentYieldRules.yields(reason: reason, scope: scope) else {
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
        self.look(id, elements: elements, yieldedFrom: from, document: document,
                  deadline: AgentObserveRetry.deadline(started: started, now: self.now))
      }
      return
    }
    pending[id] = Pending(op: "observe") { [weak self] in self?.fail(id, "observe", "stopped") }
    look(id, elements: elements, yieldedFrom: nil, document: document,
         deadline: AgentObserveRetry.deadline(started: started, now: now))
  }

  /// The name sent as `yieldedFrom`: the app that was in front, or Persi for this helper's own panel.
  private func yieldName(_ front: NSRunningApplication?) -> String {
    if share != nil { return "Persi" }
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
                                                withBundleIdentifier: "com.apple.finder").first?.processIdentifier,
                                              shared: capture.exclusionsNow().shared),
          let app = NSRunningApplication(processIdentifier: target), !app.isTerminated,
          share?.admits(app) != false else {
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
        if self.share == nil, let url = app.bundleURL {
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
  private func look(_ id: Int, elements: AgentLookDetail, yieldedFrom: String?, document: Bool, deadline: TimeInterval,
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
    // t93: a browser in front gets its page published to accessibility first, once per session.
    let liveFront = NSWorkspace.shared.frontmostApplication
    let warm = share?.admits(liveFront) == false ? 0 : webAccess.prepare(liveFront, now: now)
    if warm > 0, deadline - now - warm >= AgentObserveRetry.minimumTry {
      DispatchQueue.main.asyncAfter(deadline: .now() + warm) { [weak self] in
        self?.look(id, elements: elements, yieldedFrom: yieldedFrom, document: document, deadline: deadline,
                   baseline: baseline, acts: known)
      }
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
        self.look(id, elements: elements, yieldedFrom: yieldedFrom, document: document, deadline: deadline,
                  baseline: baseline, acts: acts)
      }
    }
    capture.exclusions = capture.exclusionsNow()
    capture.prepare(display: display, within: AgentObserveRetry.prepareWithin(now: now, deadline: deadline)) {
      [weak self] ok in
      guard let self, self.phase == .running, self.pending[id] != nil else { return }
      // A preparation that failed or was invalidated never waits for a frame (R3-2).
      guard ok else { return retry("preparation") }
      self.capture.latest(for: display.displayID, wait: AgentObserveRetry.frameWait(now: self.now, deadline: deadline)) {
        frame in
        self.observed(id, elements: elements, frame: frame, inputs: baseline, acts: acts, yieldedFrom: yieldedFrom,
                      document: document, retry: retry)
      }
    }
  }

  private func observed(_ id: Int, elements: AgentLookDetail, frame: AgentFrame?, inputs: UInt64, acts: Int,
                        yieldedFrom: String?, document: Bool, retry: @escaping (String) -> Void) {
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
    // An app that started after the filter was built is not in its samples: rebuild to see it. An
    // app no filter includes (Persi, a protected app) misses on every rebuild: answer at once,
    // with its reason, and let the stream go as every other withheld answer does.
    guard capture.includes(front.processIdentifier) else {
      let excluded = LiveCapture.frontWithheld(front, wanted: capture.exclusions)
      if AgentObserveRetry.permanent(frontExcluded: excluded != nil, reason: "front_not_included") {
        reply(id, "observe", ["withheld": excluded ?? "no_frame"])
        capture.flush()
        return
      }
      return retry("front app started after the filter")
    }
    let pid = front.processIdentifier
    let bundle = front.bundleIdentifier ?? ""
    let name = AgentText.line(front.localizedName, max: 200)
    let map = frame.map
    let read = elements == .controls && AXIsProcessTrusted()
    let mouse = NSEvent.mouseLocation
    // Null when the pointer is on another display than the one observed.
    let cursor = map.frame(fromAppKit: mouse, primaryHeight: AgentDisplays.primaryHeight)
    let regions = share == nil ? nil : (frame.view?.regions ?? [])
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let snapshot = LiveElements.snapshot(pid: pid, map: map, elements: read, budget: 0.45,
                                           keepWindowFrame: elements == .focus,
                                           document: AgentFiles.readsDocument(asked: document, bundle: bundle), regions: regions)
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
        var observation = AgentObservation(id: obs, map: map, t: frame.t, pid: pid, bundleID: bundle,
                                           window: snapshot.window?.id, elements: snapshot.elements,
                                           focused: snapshot.focused, created: frame.t / 1000,
                                           focusElement: snapshot.focusElement, appName: name, inputs: inputs,
                                           acts: acts, windowFrame: snapshot.windowFrame, workArea: workArea,
                                           focusOnOtherDisplay: snapshot.focusOnOtherDisplay)
        observation.windowTitle = snapshot.window?.title ?? ""
        if let view = frame.view, let id = snapshot.window?.id, let at = view.windows.firstIndex(of: id) {
          // A window whose bounds were not read is not ahead: the check then counts it as a change.
          for ahead in view.windows[..<at] { if let rect = view.bounds[ahead] { observation.ahead[ahead] = rect } }
        }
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
        body["window"] = snapshot.window.map { window -> AgentJSONObject in
          var item: AgentJSONObject = ["id": Int(window.id), "title": window.title]
          // Only a code editor's document, only on this pipe: the desktop never sends it to a model.
          if let document = snapshot.document { item["document"] = document }
          if let pixels = snapshot.windowFrame.flatMap({ AgentRules.windowPixels($0, map: map) }) {
            item["frame"] = ["x": pixels.x, "y": pixels.y, "w": pixels.w, "h": pixels.h]
          }
          return item
        } ?? NSNull()
        body["focused"] = snapshot.focused?.json ?? NSNull()
        self.reply(id, "observe", body)
      }
    }
  }

  private func forgetLaunch() {
    observations = observations.filter { $0.value.openBundle == nil }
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
    guard let observation = current(id, "act", obs, for: command) else { return }
    if observation.openBundle != nil {
      guard !admission.simulate, focusObs == nil, approval == nil, observation.acts == actsPosted,
            now - observation.created <= 2 else { fail(id, "act", "stale_observation"); return }
      if let reason = withheldReason(), reason != "persi_front" {
        reply(id, "act", ["outcome": "refused", "reason": reason, "t": helperTime])
        return
      }
    }
    if let n = command.element, observation.element(n) == nil {
      fail(id, "act", "bad_request")
      return
    }
    if let point = command.point, point.x >= observation.map.frameWidth || point.y >= observation.map.frameHeight {
      fail(id, "act", "bad_request")
      return
    }
    if let points = command.gesturePoints,
       !points.allSatisfy({ $0.x < observation.map.frameWidth && $0.y < observation.map.frameHeight }) {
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
    // Secure input held by the front app, a secure field or an unknown holder refuses every step.
    // Held by another app in the background, only keys, text and gestures are refused.
    let hold = SecureInputHold.now()
    if hold.blocksLook { return refuse("secure_input") }
    if hold != .off && AgentRules.refusedUnderHeldInput(command) {
      var body: AgentJSONObject = ["outcome": "refused", "reason": AgentRules.heldInput, "t": t()]
      if share == nil, let name = hold.holderName { body["holder"] = name }
      reply(id, "act", body)
      return
    }
    guard let front = NSWorkspace.shared.frontmostApplication else { return refuse("no_front_app") }
    if let share {
      guard front.processIdentifier == observation.pid, share.admits(front),
            AgentDisplays.frontWindow(pid: observation.pid) != nil, AgentShare.permits(command) else {
        return refuse("other_app")
      }
    }
    let bundle = front.bundleIdentifier ?? ""
    if observation.openBundle != nil && (front.processIdentifier != observation.pid || bundle != observation.bundleID) {
      reply(id, "act", ["outcome": "stale_target", "reason": "front_changed", "t": t()])
      return
    }
    if AgentExclusions.isHost(pid: front.processIdentifier, bundle: bundle, url: front.bundleURL) {
      // Only a bound external app launch is independent of the window in front.
      if observation.openBundle == nil { return refuse("persi_front") }
    } else if AgentExclusions.isProtected(front) { return refuse("denied_app") }
    if let outcome = AgentRules.approvedFront(approved: held != nil, frontPid: front.processIdentifier,
                                              observedPid: observation.pid) {
      reply(id, "act", ["outcome": outcome, "reason": "front_changed", "t": t()])
      return
    }
    switch command {
    case .type, .press, .typeElement, .drag, .draw:
      // A drop of text into a terminal types it, and a stroke there is a chain of clicks.
      if AgentPolicy.isTerminal(bundle) { return refuse("terminal") }
      if front.processIdentifier != observation.pid {
        reply(id, "act", ["outcome": "stale_target", "reason": "front_changed", "t": t()])
        return
      }
    default: break
    }
    if let reason = AgentRules.terminalRefusal(command, bundle: bundle,
                                               element: command.element.flatMap { observation.element($0) }
                                                 .map { AgentPathLabel(role: $0.role, name: $0.name) }) {
      return refuse(reason)
    }
    // Keys and text go where focus is now; the input queue reads it again and binds it to what
    // the desktop judged: a newer look's focus, the observed focus, or the element this helper
    // focused since.
    let focus: AgentExpectedFocus?
    let focusLook = focusObs.flatMap { observations[$0] }.flatMap { $0.openBundle == nil ? $0 : nil }
    switch AgentRules.focusSource(obs: obs, focusObs: focusObs, focusLook: focusLook
                                    .map { (pid: $0.pid, created: $0.created, acts: $0.acts,
                                            stale: $0.stale(display: AgentDisplays.map(for: $0.map.displayID), now: now)) },
                                  observed: (pid: observation.pid, created: observation.created), actsPosted: actsPosted,
                                  tracked: expectedFocus?.obs == obs, observedActs: observation.acts) {
    case .refuse:
      reply(id, "act", ["outcome": "stale_target", "reason": "focus_look", "t": t()])
      return
    case .look:
      focus = focusLook.flatMap { AgentExpectedFocus.observed(in: $0) }
    case .tracked:
      focus = expectedFocus?.focus
    case .unnamed:
      focus = nil
    case .observation:
      focus = AgentExpectedFocus.observed(in: observation)
    }
    // The companion takes clicks: it moves out of a gesture's path before the first down and
    // stays out until the last up, or the gesture is refused.
    var gestureBox: CGRect?
    if let points = command.gesturePoints {
      let box = observation.map.appKit(AgentGesture.box(points), primaryHeight: AgentDisplays.primaryHeight)
      companion.keepClear(box.insetBy(dx: -AgentRules.companionMargin, dy: -AgentRules.companionMargin))
      if AgentRules.companionBlocks(box: box, clickable: companion.clickable) {
        companion.keepClear(nil)
        return refuse("gesture_blocked_by_companion")
      }
      gestureBox = box
    }
    // Rechecks have a new observation ID. Verify both the latest read and
    // the plan's original binding on the input queue, against the same object.
    pending[id] = Pending(op: "act") { [weak self] in self?.reply(id, "act", ["outcome": "stopped", "t": t()]) }
    takeover.setWorking(true)
    // Fix 1: the acted element's value just before the act, for the change wait that follows.
    actBaseline = nil
    let acted = command.element ?? command.point.flatMap { point in
      AgentRules.elementAt(observation.elements.map(\.pixels), x: point.x, y: point.y).map { observation.elements[$0].n }
    }
    let valueOnly = command.verb == "typeElement"
    if !admission.simulate, let acted, let target = observation.element(acted),
       let value = AgentElementValue.read(target.element, valueOnly: valueOnly) {
      actBaseline = AgentElementValue.Baseline(obs: obs, n: acted, value: value, valueOnly: valueOnly)
    }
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
    // Posted clicks pass through the text window until the input queue is done with this act.
    textWindow.setPassThrough(true)
    input.perform(command, observation: observation, simulate: admission.simulate, share: share, focus: focus,
                  pinned: admission.simulate ? nil : expectedFocus?.focus,
                  terminalHost: AgentPolicy.isTerminalHost(bundle), approved: held != nil) {
      [weak self] outcome, reason, times in
      DispatchQueue.main.async {
        guard let self else { return }
        if gestureBox != nil { self.companion.keepClear(nil) }
        if self.input.inFlight == 0 { self.textWindow.setPassThrough(false) }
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
        if self.share == nil, outcome == "refused", reason == AgentRules.heldInput, let name = SecureInputHold.now().holderName {
          body["holder"] = name
        }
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
    windowOffer = nil
    approval = nil
    forgetLaunch()
    // Stop the queue first, so an act read as not yet posting cannot post after the answer.
    input.cancelAll()
    // Practice is exclusive. Cancel it even if the caller used a lower request ID.
    abortPending(before: practice == nil ? id : Int.max)
    cancelStart(before: id)
    // A cancel ends the request that read labels: VS Code's switch goes back now, not at stop.
    restoreLabelSwitch()
    companion.cancelAll()
    ink.clear()
    takeover.setWorking(false)
    input.afterCurrent { [weak self] in
      // Round 3, H3: what stays down comes from the same locked pass that tried to release it.
      let kept = AgentInputLedger.shared.releaseAllReport()
      DispatchQueue.main.async {
        guard let self else { return }
        // Released and nothing more will post: the text window takes clicks again.
        if self.input.inFlight == 0 { self.textWindow.setPassThrough(false) }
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

  /// t102: a cancel during the start ends it, as it ends every earlier request. The capture owner
  /// waits for a stream still starting and stops it once the start answers, within its bounded
  /// wait. The start is answered `cancelled`, never as a missing permission.
  private func cancelStart(before id: Int) {
    guard phase == .starting, let start = startingID, start < id else { return }
    startingID = nil
    phase = .ready
    // The takeover tap stays on: disabling it can come back as a lost tap, which trips the stop
    // latch and ends the helper (inferred from the pilot). The next start reuses it.
    capture.invalidate()
    fail(start, "start", "cancelled")
  }

  func stop(_ reason: String) {
    guard phase != .stopped else { return }
    AgentStopLatch.shared.trip(reason)
    // A start still preparing is answered now: its preparation's answer finds the phase stopped.
    if let start = startingID {
      startingID = nil
      fail(start, "start", "stopped")
    }
    // Released now, under the ledger lock, so the stop can say whether anything stays down; the
    // latch keeps any new down out. The later passes catch a step that was mid-post.
    let released = AgentInputLedger.shared.releaseAll(tries: 3, pause: 0.02)
    input.afterCurrent { _ = AgentInputLedger.shared.releaseAll() }
    DispatchQueue.global(qos: .userInteractive).async { _ = AgentInputLedger.shared.releaseAll() }
    phase = .stopped
    turn.end()
    micSilentSent = false
    voiceRequested = false
    listeningEnabled = false
    abortPending(before: Int.max)
    poll?.invalidate()
    takeover.stop()
    speech.setVoiceTap(nil)
    voicePlayer?.stop()
    speech.stop()
    cloudSpeech?.link.close()
    capture.stop()
    webAccess.restore()
    labelSwitch.stop()
    restoreLabelSwitch()
    ink.clearAll()
    companion.hide()
    textWindow.stop()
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
    DispatchQueue.global(qos: .userInteractive).asyncAfter(deadline: .now() + 10) { CaptureExit.exit(0) }
  }

  // MARK: Local events

  private func takeover(_ output: TakeoverMachine.Output) {
    switch output {
    case .stop: stop("escape")
    case .tapLost: stop("tap_lost")
    case .escape: escapeOnce()
    case .takeover:
      guard phase == .running else { return }
      windowOffer = nil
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

  /// t93: a browser in front when the session starts, or that comes forward during it, starts its
  /// warm-up before the next look.
  private func warmWebAccess() {
    guard phase == .running, withheldReason(checkScreen: false) == nil else { return }
    let front = NSWorkspace.shared.frontmostApplication
    if share?.admits(front) != false { _ = webAccess.prepare(front, now: now) }
  }

  /// Another app came forward while a confirmation pill was up: the step it shows may now land
  /// in a different window, so the pill is cancelled.
  private func activated(_ pid: pid_t?) {
    if pid != windowOffer?.front { windowOffer = nil }
    guard let observed = confirmPid, companion.confirming else { return }
    if let pid, AgentRules.confirmSurvives(activated: pid, observed: observed) { return }
    approval = nil
    companion.dismissConfirm()
  }

  private func escapeOnce() {
    windowOffer = nil
    // Esc ends listening at once, a mic kept on included, and cancels a click still waiting on a
    // permission grant. A second Esc still stops the session.
    if phase == .running, practice == nil {
      let pending = companion.awaitingListen
      switch ListenTurn.escape(listening: listeningEnabled, requested: voiceRequested) {
      case .end: endVoice()
      case .cancel:
        if voiceAwaitingKey { endVoice() } else {
          voiceRequested = false
          if pending { emit(["event": "mute", "on": true]) }
        }
      case .none:
        if pending { emit(["event": "mute", "on": true]) }
      }
    }
    ink.clearAll()
    voicePlayer?.stop()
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

  private func adjustReply(_ change: ReplyAdjustment, words: String) {
    windowOffer = nil
    if case .scale(let larger) = change, !words.lowercased().contains("bar"),
       !companion.confirming, !companion.handingOff {
      if textWindow.isShown { textWindow.resizeAnswer(larger, answer: textWindow.reply); return }
      if let answer = companion.requestReply, !answer.isEmpty { companion.resizeAnswer(larger, answer: answer) }
      else { companion.notice("There’s no reply to resize yet.") }
      return
    }
    companion.adjustReply(change)
  }

  private func speechEvent(_ kind: String, _ utterance: Int, _ revision: Int, _ text: String,
                           spokeUntil: Double?) {
    guard phase == .running, listeningEnabled else { return }
    guard LiveAgentSpeech.authorized else { checkPermissions(); return }
    let words = AgentText.line(JarvisTerms.correct(text, final: kind == "final"), max: AgentWire.maxText)
    let stamp = now
    if kind == "partial", !words.isEmpty {
      lastRequest = stamp
      if turn.heard(at: stamp, words: true) { micSilent(false) }
      companion.showMic(turn)
    }
    // An empty transcript retires any speculation for this utterance without
    // authorizing a new desktop request. Never adjust the UI on a partial.
    let routed = companion.routeSpeech(words, utterance: utterance, final: kind == "final")
    let answer = answeringWindow && kind == "final" ? ReplyAdjustment.answerResize(words) : nil
    let clean = answer ?? routed.text
    let change = answer == nil ? routed.change : nil
    // While an approval card is open, speech starts nothing (M3-07): a voice in the room never
    // closes the card or clears what an approval would run. The desktop still hears it, for the
    // stop phrase.
    let held = companion.confirming || approval != nil
    let starts = AgentRules.speechStartsRequest(clean: clean, confirming: held)
    // "Bigger" and the like change the reply's look, partial or final: `clean` is empty for them,
    // and an empty request keeps the last one shown.
    if !held { textWindow.setRequest(clean) }
    if kind == "partial" { companion.setPartial(words, utterance: utterance) } else {
      companion.endDictation(utterance, empty: words.isEmpty)
      if !words.isEmpty { lastRequest = now }
      if let change { adjustReply(change, words: words) }
      if starts { newRequest() }
    }
    var event: AgentJSONObject = ["event": kind, "utterance": utterance, "revision": revision, "text": clean]
    if kind == "final", !clean.isEmpty,
       let ago = AgentRules.audioEndMsAgo(spokeUntil: spokeUntil, now: stamp) {
      event["audioEndMsAgo"] = ago
    }
    if kind == "final" {
      if let end = utteranceEnds.removeValue(forKey: utterance), !clean.isEmpty { event["end"] = end }
      utteranceEnds = utteranceEnds.filter { $0.key > utterance }
    }
    if kind == "final", turn.mode == .once, !clean.isEmpty {
      event["turnStartMsAgo"] = Int(min(120_000, max(0, (stamp - turn.started) * 1000)).rounded())
      if let first = turn.firstSound {
        event["firstSoundMsAgo"] = Int(min(120_000, max(0, (stamp - first) * 1000)).rounded())
      }
    }
    var events = [event]
    if kind == "final" {
      let trace = speechTraces.removeValue(forKey: utterance)
      speechTraces = speechTraces.filter { $0.key > utterance }
      events = AgentRules.speechFinal(event, words: words, clean: clean, trace: trace, cloud: cloudSpeech?.id, now: stamp)
    }
    // The desktop must see the final (including cancellation) before mute retires speculation.
    for line in events { emit(line) }
    if kind == "final" {
      let once = turn.mode == .once
      turn.final(empty: words.isEmpty)
      if once && turn.mode == nil { endVoice(turn.status) } else { companion.showMic(turn) }
    }
  }

  /// Speech started: warm the screen stream now, so the look after the final finds a fresh frame
  /// instead of building the stream then. Nothing is captured while capture is withheld.
  private func warmCapture() {
    // Never while a step, a look or a change wait runs: a rebuilt stream would drop their frames.
    guard phase == .running, listeningEnabled, pending.isEmpty, input.inFlight == 0,
          withheldReason() == nil else { return }
    capture.exclusions = capture.exclusionsNow()
    capture.prepare(display: observeDisplay()) { _ in }
  }

  #if PERSI_HARNESS_TYPED
  /// Live harnesses only, never in a shipped build: each line on fd 4 is a request typed into the
  /// panel, through the panel's own callback, so it starts a new request exactly as typing does.
  /// Build with `-D PERSI_HARNESS_TYPED`; the desktop never opens fd 4.
  private func harnessTyped() {
    Thread.detachNewThread { [weak self] in
      let input = FileHandle(fileDescriptor: 4, closeOnDealloc: false)
      var pending = Data()
      while true {
        let chunk = input.availableData
        if chunk.isEmpty { return }
        pending.append(chunk)
        while let end = pending.firstIndex(of: 10) {
          let line = String(decoding: pending[pending.startIndex..<end], as: UTF8.self)
          pending.removeSubrange(pending.startIndex...end)
          DispatchQueue.main.async {
            MainActor.assumeIsolated {
              // "\u{1}approve" or "\u{1}cancel" answers an open pill; anything else is typed.
              if line.hasPrefix("\u{1}") { self?.companion.harnessAnswer(String(line.dropFirst())) }
              else { self?.companion.onTyped?(line, false) }
            }
          }
        }
      }
    }
  }
  #endif

  private func typed(_ raw: String, hasReply: Bool) {
    guard phase == .running else { return }
    let text = AgentText.typed(raw, max: AgentWire.maxText)
    guard !text.isEmpty else { return }
    typing()
    lastRequest = now
    let answer = answeringWindow ? ReplyAdjustment.answerResize(text) : nil
    if answer == nil, let change = ReplyAdjustment.parse(text, hasReply: hasReply),
       mode != .act || ReplyAdjustment.parse(text, hasReply: false) != nil || !change.scales {
      adjustReply(change, words: text)
      return
    }
    newRequest()
    textWindow.setRequest(text)
    // The keys that typed this request went to this helper's panel: no quiet interval.
    takeover.forgive()
    emit(["event": "typed", "text": answer ?? text])
  }

  /// A new request from the person: input may follow an uncertain effect again.
  private func newRequest() {
    requestEpoch += 1
    textWindow.beginRequest()
    answeringWindow = false
    if let offer = windowOffer, requestEpoch > offer.epoch + 1 { windowOffer = nil }
    forgetLaunch()
    expectedFocus = nil
    if input.inFlight == 0 {
      uncertain = false
      input.clearUncertain()
    }
    approval = nil
  }

  private func choose(_ chosen: AgentMode) {
    windowOffer = nil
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
