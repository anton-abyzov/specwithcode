import AppKit
import ApplicationServices

/// The element with keyboard focus. A secure field reports no name.
struct AgentFocused: Equatable {
  let role: String
  let name: String
  let isTextField: Bool
  let isSecure: Bool

  var json: AgentJSONObject { ["role": role, "name": name, "isTextField": isTextField, "isSecure": isSecure] }
}

/// One listed element. `frame` is Quartz points, `pixels` frame pixels of its observation.
struct AgentElement {
  let n: Int
  let role: String
  let name: String
  let frame: CGRect
  let pixels: CGRect
  let element: AXUIElement
  let pid: pid_t

  var json: AgentJSONObject {
    ["n": n, "role": role, "name": name, "x": Int(pixels.minX), "y": Int(pixels.minY),
     "w": Int(pixels.width), "h": Int(pixels.height)]
  }
}

struct AgentSnapshot {
  let window: (id: UInt32, title: String)?
  let focused: AgentFocused?
  let elements: [AgentElement]
  /// The focused element itself, so a later key or text can be bound to it.
  var focusElement: AXUIElement? = nil
  /// True only if the bounded walk and the wire list cover the actionable controls.
  var controlsComplete = false
  var windowFrame: CGRect? = nil
  var focusOnOtherDisplay = false
  /// Capability `files`: the file the front window of a code editor shows, when its path passes
  /// `AgentFolderPath`. Read only when asked for, never for another app.
  var document: String? = nil
}

/// The element with keyboard focus as a key or text is about to be posted.
struct AgentFocusFacts: Equatable {
  let pid: pid_t
  let role: String
  let name: String
  let secure: Bool
  let editable: Bool
  /// False when a text field's name could not be read (`name` is then empty). Only a text field
  /// may be used with an unknown name; see `LiveElements.toleratesUnknownName`.
  var nameKnown = true

  /// A one-line field whose name nobody could read: it may be a code or password field, so text
  /// goes in only with approval and never by paste (see `AgentRules.credentialGate`).
  var unknownSingleLine: Bool { !nameKnown && LiveElements.singleLine(role: role) }
}

/// Accessibility reads with one deadline for the whole scan, on top of the per-message timeout
/// Live Control sets for this process.
struct AgentAX {
  let until: TimeInterval

  init(budget: TimeInterval) { until = ProcessInfo.processInfo.systemUptime + budget }

  var expired: Bool { ProcessInfo.processInfo.systemUptime >= until }

  func value(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard !expired, AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
  }

  func string(_ element: AXUIElement, _ key: String) -> String? { value(element, key) as? String }

  /// One attribute as a value, known to have none, or unknown (an error or the deadline).
  func read(_ element: AXUIElement, _ key: String) -> AgentAXRead {
    guard !expired else { return .unknown }
    var value: CFTypeRef?
    switch AXUIElementCopyAttributeValue(element, key as CFString, &value) {
    case .success: return value.map { .value($0) } ?? .absent
    case .noValue, .attributeUnsupported: return .absent
    default: return .unknown
    }
  }

  /// The children, none known, or nil when the list could not be read.
  func childrenIfKnown(_ element: AXUIElement, limit: Int = 12) -> [AXUIElement]? {
    guard !expired else { return nil }
    var values: CFArray?
    switch AXUIElementCopyAttributeValues(element, kAXChildrenAttribute as CFString, 0, limit, &values) {
    case .success: return values as? [AXUIElement] ?? []
    case .noValue, .attributeUnsupported: return []
    default: return nil
    }
  }
  func bool(_ element: AXUIElement, _ key: String) -> Bool? { value(element, key) as? Bool }

  func element(_ element: AXUIElement, _ key: String) -> AXUIElement? {
    guard let value = value(element, key), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
  }

  func frame(_ element: AXUIElement) -> CGRect? {
    guard let position = value(element, kAXPositionAttribute), let size = value(element, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var origin = CGPoint.zero
    var dimensions = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &origin),
          AXValueGetValue(size as! AXValue, .cgSize, &dimensions),
          origin.x.isFinite, origin.y.isFinite, dimensions.width.isFinite, dimensions.height.isFinite,
          dimensions.width >= 0, dimensions.height >= 0 else { return nil }
    return CGRect(origin: origin, size: dimensions)
  }

  func settable(_ element: AXUIElement, _ key: String) -> Bool {
    var settable = DarwinBoolean(false)
    return !expired && AXUIElementIsAttributeSettable(element, key as CFString, &settable) == .success
      && settable.boolValue
  }

  func knownActions(_ element: AXUIElement) -> [String]? {
    var names: CFArray?
    guard !expired else { return nil }
    let result = AXUIElementCopyActionNames(element, &names)
    guard !expired else { return nil }
    return Self.actionList(result, names: names as? [String])
  }

  static func actionList(_ result: AXError, names: [String]?) -> [String]? {
    switch result {
    case .noValue, .actionUnsupported, .attributeUnsupported: return []
    case .success: return names
    default: return nil
    }
  }

  func actions(_ element: AXUIElement) -> [String] { knownActions(element) ?? [] }

  static func pid(_ element: AXUIElement) -> pid_t? {
    var pid: pid_t = 0
    return AXUIElementGetPid(element, &pid) == .success ? pid : nil
  }
}

enum AgentAXRead {
  case value(CFTypeRef)
  case absent
  case unknown
}

/// Round 3, third pass, H12: an element proved open, the only thing a name, label, value or
/// description may be read from. Made only by `LiveElements.open`, which reads its role and
/// subrole and refuses a secure one or one that cannot be read.
struct AgentOpenElement {
  let element: AXUIElement
  let role: String
  let subrole: String?
  fileprivate init(element: AXUIElement, role: String, subrole: String?) {
    self.element = element
    self.role = role
    self.subrole = subrole
  }
}

enum LiveElements {
  static let actionable: Set<String> = [
    "AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXTextField", "AXTextArea",
    "AXComboBox", "AXSearchField", "AXLink", "AXMenuItem", "AXMenuBarItem", "AXSlider", "AXIncrementor",
    "AXDisclosureTriangle", "AXSwitch", "AXTab",
  ]
  static let readable: Set<String> = ["AXStaticText", "AXImage", "AXHeading", "AXRow", "AXCell"]
  static let textRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"]
  /// Controls a Space or Return activates when they have keyboard focus.
  static let controlRoles: Set<String> = [
    "AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXLink", "AXMenuItem",
    "AXMenuBarItem", "AXDisclosureTriangle", "AXSwitch", "AXTab", "AXSlider", "AXIncrementor",
  ]

  /// A field that takes typed text. A button, link or other control never does.
  static func isEditable(role: String, subrole: String?) -> Bool {
    textRoles.contains(role) || subrole == "AXSearchField"
  }

  /// t93: a text field whose name read fails (TextEdit's text area answers AXDescription with
  /// kAXErrorFailure) is still the field: its name decides no click and its identity is the AX
  /// element, its role, process and frame. A control with an unreadable name stays unknown.
  static func toleratesUnknownName(role: String, subrole: String?) -> Bool {
    isEditable(role: role, subrole: subrole) && !isSecure(role: role, subrole: subrole)
  }

  /// Fields that hold one line, where a code or password could go. A text area never does.
  static func singleLine(role: String) -> Bool { textRoles.contains(role) && role != "AXTextArea" }

  static func isSecure(role: String, subrole: String?) -> Bool {
    subrole == kAXSecureTextFieldSubrole || role.range(of: "secure", options: .caseInsensitive) != nil
      || subrole?.range(of: "secure", options: .caseInsensitive) != nil
  }

  /// Whether text may be read from an element with these facts: a readable role, a subrole that
  /// was read or known to be absent, and neither secure. Unreadable counts as secure. Pure.
  static func isOpen(role: String?, subrole: AgentAXRead) -> Bool {
    guard let role else { return false }
    switch subrole {
    case .unknown: return false
    case .absent: return !isSecure(role: role, subrole: nil)
    case .value(let raw): return (raw as? String).map { !isSecure(role: role, subrole: $0) } ?? false
    }
  }

  /// The element as open, or nil when it is secure or cannot be read.
  static func open(_ ax: AgentAX, _ element: AXUIElement, unreadable: () -> Void = {}) -> AgentOpenElement? {
    guard let role = ax.string(element, kAXRoleAttribute) else { unreadable(); return nil }
    let subrole = ax.read(element, kAXSubroleAttribute)
    guard isOpen(role: role, subrole: subrole) else {
      // A known secure subtree is deliberately excluded. An unknown one may
      // hide another match and cannot be counted as a complete enumeration.
      switch subrole {
      case .unknown: unreadable()
      case .value(let value) where !(value is String): unreadable()
      default: break
      }
      return nil
    }
    if case .value(let raw) = subrole { return AgentOpenElement(element: element, role: role, subrole: raw as? String) }
    return AgentOpenElement(element: element, role: role, subrole: nil)
  }

  /// A missing attribute permits fallback. An AX read error means another
  /// control may have the very name we are trying to match.
  static func labelText(_ answer: AgentAXRead, unreadable: () -> Void) -> String? {
    switch answer {
    case .absent: return nil
    case .value(let value):
      if let text = value as? String { return text }
      unreadable()
    case .unknown: unreadable()
    }
    return nil
  }

  /// Read only from an open element. Never promote a fallback label over
  /// a primary label we could not read.
  static func name(_ ax: AgentAX, _ open: AgentOpenElement, unreadable: () -> Void = {},
                   admit: (AXUIElement) -> Bool = { _ in true },
                   components: ([String]) -> Void = { _ in }) -> String {
    let element = open.element
    let role = open.role
    var known = true
    func failed() { known = false }
    func text(_ key: String) -> String {
      labelText(ax.read(element, key), unreadable: failed) ?? ""
    }
    var raw = text(kAXTitleAttribute)
    if known && raw.isEmpty { raw = text(kAXDescriptionAttribute) }
    if known && raw.isEmpty && textRoles.contains(role) { raw = text(kAXPlaceholderValueAttribute) }
    if known && raw.isEmpty && role == "AXStaticText" { raw = text(kAXValueAttribute) }
    if known && raw.isEmpty && namedByChildren(role: role) { raw = childLabel(ax, element, unreadable: failed, admit: admit, components: components) }
    guard known else { unreadable(); return "" }
    return AgentText.line(raw, max: AgentWire.maxElementName)
  }

  /// A control that reads its name from its labels: anything a click acts on, never a field.
  static func namedByChildren(role: String) -> Bool {
    (actionable.contains(role) || controlRoles.contains(role)) && !textRoles.contains(role)
  }

  /// The labels a few levels below a control, in scan order: static text by its value, an image
  /// by its description. Bounded so a large container never stalls a read.
  static func childLabel(_ ax: AgentAX, _ element: AXUIElement, unreadable: () -> Void,
                         admit: (AXUIElement) -> Bool,
                         components: ([String]) -> Void) -> String {
    labelWalk(element, children: { ax.childrenIfKnown($0, limit: 25) },
              open: { item in
                guard admit(item) else { unreadable(); return nil }
                return open(ax, item, unreadable: unreadable)?.role
              }, text: { item, role in
      let key = role == "AXStaticText" ? kAXValueAttribute : kAXDescriptionAttribute
      return labelText(ax.read(item, key), unreadable: unreadable)
        ?? labelText(ax.read(item, kAXTitleAttribute), unreadable: unreadable)
    }, expired: { ax.expired }, unreadable: unreadable, components: components)
  }

  /// Round 3, third pass, H12: the one walk that takes a control's name from inside it. Breadth
  /// first, so every element is checked before anything below it is read. Any element on the walk
  /// that is secure or cannot be read (`open` nil), a child list that cannot be read, or the AX
  /// deadline withholds the whole label: no text is ever taken from beside, above or below a
  /// secure field. Text is read only from open static text and images. Pure over its closures.
  static func labelWalk<Node>(_ root: Node, children: (Node) -> [Node]?, open: (Node) -> String?,
                              text: (Node, String) -> String?, expired: () -> Bool = { false },
                              unreadable: () -> Void = {}, components: ([String]) -> Void = { _ in }) -> String {
    guard let first = children(root), first.count <= 24 else { unreadable(); return "" }
    var labels: [String] = []
    var queue: [(Node, Int)] = first.map { ($0, 1) }
    var index = 0
    while index < queue.count, index < 48 {
      if expired() { unreadable(); return "" }
      let (item, depth) = queue[index]
      index += 1
      guard let role = open(item) else { return "" }
      if role == "AXStaticText" || role == "AXImage",
         let label = text(item, role)?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty {
        labels.append(label)
      }
      guard let below = children(item), below.count <= 24, depth < 6 || below.isEmpty,
            queue.count + below.count <= 48 else {
        unreadable(); return ""
      }
      queue.append(contentsOf: below.map { ($0, depth + 1) })
    }
    let joined = joinLabels(labels)
    guard index == queue.count, !expired(), joined.count <= AgentWire.maxElementName else {
      unreadable(); return ""
    }
    components(labels)
    return joined
  }

  /// Non-empty labels joined by a space, as one name.
  static func joinLabels(_ labels: [String]) -> String {
    labels.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: " ")
  }

  static func pixels(_ frame: CGRect, map: AgentDisplayMap) -> CGRect {
    let rect = map.frame(fromQuartz: frame)
    let clamp = { (value: CGFloat) in min(100_000, max(-100_000, value)) }
    return CGRect(x: clamp(rect.minX.rounded(.down)), y: clamp(rect.minY.rounded(.down)),
                  width: clamp(max(0, rect.width.rounded())), height: clamp(max(0, rect.height.rounded())))
  }

  /// The focus as one AX object: the element and the facts read from that same element, so a
  /// second read can never describe one control while binding another (round 2, C2).
  static func focused(_ ax: AgentAX, _ application: AXUIElement,
                      admit: (AXUIElement) -> Bool = { _ in true }) -> (report: AgentFocused, element: AXUIElement)? {
    guard let element = ax.element(application, kAXFocusedUIElementAttribute), admit(element),
          let role = ax.string(element, kAXRoleAttribute) else { return nil }
    let readable = open(ax, element)
    // A focus nested inside a secure field is secure too, as `systemFocus` reads it; a focus
    // whose subrole cannot be read counts as secure.
    var known = true
    var report = focusReport(role: role, subrole: readable?.subrole ?? ax.string(element, kAXSubroleAttribute),
                             nestedSecure: readable == nil || insideSecure(element, ax)) {
      readable.map { name(ax, $0, unreadable: { known = false }, admit: admit) } ?? ""
    }
    guard !ax.expired, known || readable.map({ toleratesUnknownName(role: $0.role, subrole: $0.subrole) }) == true
    else { return nil }
    if !known { report = AgentFocused(role: report.role, name: "", isTextField: report.isTextField, isSecure: report.isSecure) }
    return (report, element)
  }

  /// The focus as `observe` reports it. A secure focus, or one inside a secure field, has no name.
  static func focusReport(role: String, subrole: String?, nestedSecure: Bool, name: () -> String) -> AgentFocused {
    let secure = isSecure(role: role, subrole: subrole) || nestedSecure
    let text = textRoles.contains(role) || subrole == "AXSearchField" || secure
    let shown = AgentText.line(role, max: AgentWire.maxRole)
    return AgentFocused(role: shown.isEmpty ? "AXUnknown" : shown, name: secure ? "" : name(), isTextField: text,
                        isSecure: secure)
  }

  /// The window with this id exists, is a normal window and belongs to this process, wherever it is.
  static func windowOwned(_ id: UInt32, pid: pid_t) -> Bool {
    guard let rows = CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(id)) as? [[String: Any]],
          let row = rows.first(where: { $0[kCGWindowNumber as String] as? UInt32 == id }) else { return false }
    return row[kCGWindowOwnerPID as String] as? pid_t == pid && row[kCGWindowLayer as String] as? Int == 0
  }

  /// The on-screen window id for an AX window frame. `fullScreen`: the AX window reports
  /// `AXFullScreen`, so a browser that leaves its toolbar strip out of the AX frame still matches.
  static func windowID(pid: pid_t, frame: CGRect, fullScreen: Bool = false) -> UInt32? {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
      as? [[String: Any]] else { return nil }
    let listed = rows.compactMap { row -> AgentWindowRow? in
      guard let id = row[kCGWindowNumber as String] as? UInt32, let owner = row[kCGWindowOwnerPID as String] as? pid_t,
            let layer = row[kCGWindowLayer as String] as? Int, let bounds = row[kCGWindowBounds as String] as? NSDictionary,
            let rect = CGRect(dictionaryRepresentation: bounds) else { return nil }
      return AgentWindowRow(id: id, pid: owner, layer: layer, bounds: rect)
    }
    return pickWindow(listed, pid: pid, frame: frame, fullScreen: fullScreen)
  }

  /// One normal window of `pid` whose bounds equal the AX frame within 1 point. In full screen only,
  /// when no row is equal (t91: Chrome's AX frame 1512 x 860 at y 133, its window 948 tall from
  /// y 45), the one window with the same left edge, width and bottom whose bounds hold the AX frame
  /// and are at most 200 points taller. Two candidates, or none, give no id.
  static func pickWindow(_ rows: [AgentWindowRow], pid: pid_t, frame: CGRect, fullScreen: Bool) -> UInt32? {
    let mine = rows.filter { $0.pid == pid && $0.layer == 0 }
    let exact = mine.filter {
      abs($0.bounds.minX - frame.minX) <= 1 && abs($0.bounds.minY - frame.minY) <= 1
        && abs($0.bounds.width - frame.width) <= 1 && abs($0.bounds.height - frame.height) <= 1
    }
    if exact.count == 1 { return exact[0].id }
    guard exact.isEmpty, fullScreen, frame.height > 0 else { return nil }
    let holding = mine.filter {
      abs($0.bounds.minX - frame.minX) <= 1 && abs($0.bounds.width - frame.width) <= 1
        && abs($0.bounds.maxY - frame.maxY) <= 2 && $0.bounds.minY <= frame.minY + 1
        && $0.bounds.height - frame.height <= 200
    }
    return holding.count == 1 ? holding[0].id : nil
  }

  /// Static labels may be dropped after prioritization. A missing action or
  /// unfinished subtree prevents a unique name claim, even on a short wire list.
  static func coversControls(finished: Bool, readable: Bool, actions: Int) -> Bool {
    finished && readable && actions <= AgentWire.maxElements
  }

  /// The front app's focused window and up to 150 elements on the observed display. Secure fields
  /// and everything inside them are skipped. Bounded by `budget` seconds of AX traffic.
  static func snapshot(pid: pid_t, map: AgentDisplayMap, elements wanted: Bool, budget: TimeInterval,
                       keepWindowFrame: Bool = false, document wantsDocument: Bool = false,
                       regions: [CGRect]? = nil) -> AgentSnapshot {
    let ax = AgentAX(budget: budget)
    let application = AXUIElementCreateApplication(pid)
    let window = ax.element(application, kAXFocusedWindowAttribute) ?? ax.element(application, kAXMainWindowAttribute)
    func admitted(_ item: AXUIElement) -> Bool {
      guard let regions else { return true }
      guard AgentAX.pid(item) == pid, let rect = ax.frame(item), !rect.isEmpty else { return false }
      return regions.contains { $0.contains(rect) }
    }
    if regions != nil, window.map(admitted) != true {
      return AgentSnapshot(window: nil, focused: nil, elements: [], controlsComplete: false)
    }
    let windowFrame = window.flatMap { ax.frame($0) }
    let display = CGRect(origin: map.origin, size: map.size)
    if let windowFrame, !windowFrame.isEmpty, windowFrame.intersection(display).isEmpty {
      return AgentSnapshot(window: nil, focused: nil, elements: [], focusOnOtherDisplay: true)
    }
    let read = focused(ax, application, admit: admitted)
    let focus = read?.report
    let focusElement = read?.element
    guard let window else { return AgentSnapshot(window: nil, focused: focus, elements: [], focusElement: focusElement) }
    let title = AgentText.line(ax.string(window, kAXTitleAttribute), max: 200)
    let document = wantsDocument ? AgentFiles.documentPath(ax.string(window, kAXDocumentAttribute)) : nil
    let id = windowFrame.flatMap { windowID(pid: pid, frame: $0, fullScreen: ax.bool(window, "AXFullScreen") == true) }
    guard wanted else {
      return AgentSnapshot(window: id.map { ($0, title) }, focused: focus, elements: [], focusElement: focusElement,
                           windowFrame: keepWindowFrame ? windowFrame : nil, document: document)
    }
    typealias Found = (role: String, name: String, frame: CGRect, element: AXUIElement)
    var controls: [Found] = []
    var labels: [Found] = []
    // Each queued element carries whether a listed control sits above it.
    var queue: [(element: AXUIElement, inControl: Bool)] = [(window, false)]
    var index = 0
    var complete = true
    while index < queue.count, index < 2500, controls.count <= AgentWire.maxElements, !ax.expired {
      let (element, inControl) = queue[index]
      index += 1
      // No descent through a foreign subtree, even if embedded in the front window.
      guard regions == nil || AgentAX.pid(element) == pid else { complete = false; continue }
      // Keep traversing after filling the label budget. A row can contain a button.
      guard let readable = open(ax, element, unreadable: { complete = false }) else { continue }
      let role = readable.role
      let act = actionable.contains(role)
      var listed = false
      // A label or image inside a control is never listed on its own: a pixel on it picks the
      // control that handles the click, so the desktop judges that control (round 2, C1).
      let wanted = act || labels.count + controls.count < AgentWire.maxElements
      let bounds = wanted && listsElement(role: role, insideControl: inControl) ? ax.frame(element) : nil
      if act && bounds == nil { complete = false }
      if let frame = bounds, frame.width >= 1,
         frame.height >= 1, frame.intersects(display),
         regions?.contains(where: { $0.contains(frame) }) != false {
        let label = name(ax, readable, unreadable: { if act { complete = false } }, admit: admitted)
        if act || !label.isEmpty {
          let item: Found = (AgentText.line(role, max: AgentWire.maxRole), label, frame, element)
          listed = act
          if act { controls.append(item) } else { labels.append(item) }
        }
      }
      let room = min(200, 4000 - queue.count)
      // Read one extra child to distinguish a complete list from a bounded prefix.
      if let children = ax.childrenIfKnown(element, limit: room + 1) {
        if children.count > room { complete = false }
        let below = inControl || listed
        queue.append(contentsOf: children.prefix(room).map { ($0, below) })
      } else { complete = false }
    }
    let chosen = (controls + labels).prefix(AgentWire.maxElements)
    let list = chosen.enumerated().map { offset, item in
      AgentElement(n: offset + 1, role: item.role, name: item.name, frame: item.frame,
                   pixels: pixels(item.frame, map: map), element: item.element, pid: pid)
    }
    let covered = coversControls(finished: index == queue.count && !ax.expired, readable: complete, actions: controls.count)
    return AgentSnapshot(window: id.map { ($0, title) }, focused: focus, elements: list, focusElement: focusElement,
                          controlsComplete: covered, windowFrame: windowFrame, document: document)
  }

  // MARK: Re-reading a target before an action

  struct Reading: Equatable {
    let role: String
    let name: String
    let frame: CGRect
    let pid: pid_t
    let secure: Bool
    var nameKnown = true
  }

  /// The target read again. Secure when it, its subrole or any ancestor is secure or unreadable;
  /// a secure reading carries no name.
  static func read(_ element: AXUIElement, _ ax: AgentAX, restrictedTo pidLimit: pid_t? = nil) -> Reading? {
    guard let role = ax.string(element, kAXRoleAttribute), let frame = ax.frame(element),
          let pid = AgentAX.pid(element) else { return nil }
    let readable = insideSecure(element, ax) ? nil : open(ax, element)
    var known = true
    let label = readable.map { name(ax, $0, unreadable: { known = false },
                                    admit: { pidLimit == nil || AgentAX.pid($0) == pidLimit }) } ?? ""
    guard !ax.expired, known || readable.map({ toleratesUnknownName(role: $0.role, subrole: $0.subrole) }) == true
    else { return nil }
    return Reading(role: AgentText.line(role, max: AgentWire.maxRole), name: known ? label : "",
                   frame: frame, pid: pid, secure: readable == nil, nameKnown: known)
  }

  /// Same role, name and process, and a frame within 2 points of the observed one.
  static func matches(_ reading: Reading, role: String, name: String, frame: CGRect, pid: pid_t) -> Bool {
    reading.role == role && reading.name == name && reading.pid == pid && !reading.secure
      && abs(reading.frame.minX - frame.minX) <= 2 && abs(reading.frame.minY - frame.minY) <= 2
      && abs(reading.frame.width - frame.width) <= 2 && abs(reading.frame.height - frame.height) <= 2
  }

  static func hit(at point: CGPoint, _ ax: AgentAX) -> AXUIElement? {
    var hit: AXUIElement?
    guard !ax.expired,
          AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit)
            == .success else { return nil }
    return hit
  }

  /// Whether the snapshot lists an element: a control always, a readable label or image only when
  /// no listed control sits above it.
  static func listsElement(role: String, insideControl: Bool) -> Bool {
    actionable.contains(role) || (readable.contains(role) && !insideControl)
  }

  /// The hit and every ancestor up to its window, nearest first. Nil when the walk cannot prove
  /// the whole path: a parent that cannot be read, too many levels or the AX deadline. Callers
  /// treat nil as unknown and withhold input and names (round 2, H12).
  static func chain(from hit: AXUIElement, _ ax: AgentAX, levels: Int = pathLimit) -> [AXUIElement]? {
    var path: [AXUIElement] = []
    var item = hit
    for _ in 0..<levels {
      guard !ax.expired, let role = ax.string(item, kAXRoleAttribute) else { return nil }
      path.append(item)
      if role == kAXWindowRole as String || role == kAXApplicationRole as String { return path }
      guard let parent = ax.element(item, kAXParentAttribute) else { return nil }
      item = parent
    }
    return nil
  }

  /// Role and visible label (title, else description) of the hit and every ancestor to its
  /// window, nearest first. `hitChain` names pressable elements only, so a plain group named
  /// "Sign here" or an editor's "Terminal 1, zsh" area is read here. A value is never read. Nil
  /// when the walk cannot finish: callers refuse then.
  static func pathLabels(_ hit: AXUIElement, _ ax: AgentAX) -> [AgentPathLabel]? {
    chain(from: hit, ax).flatMap { pathLabels(path: $0, ax) }
  }

  /// The same for a path already walked, nearest first. Title and description both count.
  static func pathLabels(path: [AXUIElement], _ ax: AgentAX) -> [AgentPathLabel]? {
    var labels: [AgentPathLabel] = []
    for element in path {
      guard !ax.expired, let role = ax.string(element, kAXRoleAttribute) else { return nil }
      let label = [ax.string(element, kAXTitleAttribute), ax.string(element, kAXDescriptionAttribute)]
        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
      labels.append(AgentPathLabel(role: role, name: AgentText.line(label, max: AgentWire.maxElementName)))
    }
    return ax.expired ? nil : labels
  }

  /// Why `hitFacts` counts elements of the hit's chain as secure, for one stderr line after a
  /// `secure_field` pointer refusal: position (0 is the hit), role, then `no_role`, the secure
  /// subrole, `subrole_unknown` or `actions=<AXError>`. Roles and subroles are system constants;
  /// no name, title or value is read. t95 run 2, preview_markup_line: a click in Preview's
  /// toolbar was refused `secure_field` with no secure focus and no way to tell which element.
  static func secureCauses(_ hit: AXUIElement, _ ax: AgentAX) -> String {
    guard let path = chain(from: hit, ax) else { return "chain_unreadable" }
    var causes: [String] = []
    for (index, element) in path.enumerated() {
      guard let role = ax.string(element, kAXRoleAttribute) else {
        causes.append("\(index):no_role")
        continue
      }
      let subrole = ax.read(element, kAXSubroleAttribute)
      if !isOpen(role: role, subrole: subrole) {
        let detail: String
        if case .value(let raw) = subrole, let text = raw as? String { detail = text } else { detail = "subrole_unknown" }
        causes.append("\(index):\(role):\(detail)")
        continue
      }
      guard !controlRoles.contains(role) else { continue }
      var names: CFArray?
      let result = AXUIElementCopyActionNames(element, &names)
      if AgentAX.actionList(result, names: names as? [String]) == nil {
        causes.append("\(index):\(role):actions=\(result.rawValue)")
      }
    }
    return causes.isEmpty ? "none depth=\(path.count)" : causes.joined(separator: " ")
  }

  /// The facts the pointer rules need about one element of a chain. A missing role or an
  /// unreadable subrole is secure; no name is read here (see `hitChain`).
  static func hitFacts(_ element: AXUIElement, target: AXUIElement?, _ ax: AgentAX)
    -> (facts: AgentHitFacts, open: AgentOpenElement?) {
    let role = ax.string(element, kAXRoleAttribute)
    let readable = open(ax, element)
    let byRole = role.map { controlRoles.contains($0) } ?? false
    let actions = byRole ? [] : ax.knownActions(element)
    let pressable = byRole || actions?.contains(kAXPressAction as String) == true
    return (AgentHitFacts(roleControl: byRole, pressable: pressable, secure: readable == nil || actions == nil,
                          isTarget: target.map { CFEqual(element, $0) } ?? false,
                          staticLabel: role == "AXStaticText", icon: role == "AXImage", tab: role == "AXTab"), readable)
  }

  /// The hit's chain as facts, or nil when it cannot be read to the window. Names are read only
  /// when no element of the chain is secure or unreadable (H12).
  static func hitChain(_ hit: AXUIElement, target: AXUIElement?, _ ax: AgentAX) -> [AgentHitFacts]? {
    guard let read = chain(from: hit, ax)?.map({ hitFacts($0, target: target, ax) }) else { return nil }
    var known = true
    var parts: [Int: [String]] = [:]
    var facts = namedChain(read.map(\.facts)) { index in
      read[index].open.map { name(ax, $0, unreadable: { known = false }, components: { parts[index] = $0 }) } ?? ""
    }
    for (index, labels) in parts { facts[index].components = labels }
    return ax.expired || !known ? nil : facts
  }

  /// Fills in the names of pressable elements, only when the whole chain is open. Pure.
  static func namedChain(_ facts: [AgentHitFacts], name: (Int) -> String) -> [AgentHitFacts] {
    guard !facts.contains(where: \.secure) else { return facts }
    return facts.enumerated().map { index, item in
      var named = item
      if item.pressable { named.name = name(index) }
      return named
    }
  }

  static let pathLimit = 64

  // Only clicks get the full depth. Their mandatory hitChain check still verifies the
  // entire path to the window, including any intervening control or secure element.
  static func covers(_ hit: AXUIElement, target: AXUIElement, _ ax: AgentAX, click: Bool = false) -> Bool {
    reachesTarget(hit, click: click, matches: { CFEqual($0, target) },
                  parent: { ax.element($0, kAXParentAttribute) })
  }

  static func reachesTarget<Node>(_ hit: Node, click: Bool, matches: (Node) -> Bool,
                                  parent: (Node) -> Node?) -> Bool {
    var item: Node? = hit
    for _ in 0..<(click ? pathLimit : 6) {
      guard let current = item else { return false }
      if matches(current) { return true }
      item = parent(current)
    }
    return false
  }

  /// The element with keyboard focus anywhere on the system right now, read again for each key.
  static func systemFocus(_ ax: AgentAX = AgentAX(budget: 0.3)) -> (facts: AgentFocusFacts, element: AXUIElement)? {
    let system = AXUIElementCreateSystemWide()
    guard let element = ax.element(system, kAXFocusedUIElementAttribute), let pid = AgentAX.pid(element),
          let role = ax.string(element, kAXRoleAttribute) else { return nil }
    let readable = insideSecure(element, ax) ? nil : open(ax, element)
    let secure = readable == nil
    var known = true
    let label = readable.map { name(ax, $0, unreadable: { known = false }) } ?? ""
    guard !ax.expired, known || readable.map({ toleratesUnknownName(role: $0.role, subrole: $0.subrole) }) == true
    else { return nil }
    let facts = AgentFocusFacts(pid: pid, role: AgentText.line(role, max: AgentWire.maxRole),
                                name: known ? label : "", secure: secure,
                                editable: readable.map { isEditable(role: role, subrole: $0.subrole) } ?? false,
                                nameKnown: known)
    return (facts, element)
  }

  /// The same element, or one nested in the other a few levels at most (a field inside its combo box).
  static func same(_ a: AXUIElement, _ b: AXUIElement, _ ax: AgentAX) -> Bool {
    covers(a, target: b, ax) || covers(b, target: a, ax)
  }

  /// The on-screen window id of the window a hit sits in, as CGWindowList names it.
  static func windowID(of hit: AXUIElement, _ ax: AgentAX) -> UInt32? {
    guard let pid = AgentAX.pid(hit), let window = ax.element(hit, kAXWindowAttribute),
          let frame = ax.frame(window) else { return nil }
    return windowID(pid: pid, frame: frame, fullScreen: ax.bool(window, "AXFullScreen") == true)
  }

  /// A control by its role, or anything that offers a press: web content makes a clickable
  /// group, image, cell or text run out of a plain element with a press action.
  static func isControl(role: String?, actions: [String]) -> Bool {
    if let role, controlRoles.contains(role) { return true }
    return actions.contains(kAXPressAction as String)
  }

  /// The hit or one of its ancestors is a secure field, or the path to its window cannot be read.
  /// Unknown counts as secure: a name is withheld and input refused (round 2, H12).
  static func insideSecure(_ hit: AXUIElement, _ ax: AgentAX) -> Bool {
    guard let path = chain(from: hit, ax) else { return true }
    return path.contains { open(ax, $0) == nil }
  }
}

/// One element on the path from a pointer hit to its window: its role and visible label.
struct AgentPathLabel: Equatable {
  let role: String
  let name: String
}

/// One element on the path from a pointer hit to its window, as the pointer rules read it.
struct AgentHitFacts: Equatable {
  /// A button, link or other control by its role.
  let roleControl: Bool
  /// A control by role, or anything that offers a press.
  let pressable: Bool
  let secure: Bool
  /// The element the desktop judged.
  let isTarget: Bool
  /// The visible name, read only for pressable elements.
  var name: String = ""
  var staticLabel: Bool = false
  var icon: Bool = false
  var tab: Bool = false
  var components: [String] = []
}

/// t93: a Chromium browser (Chrome, Edge, Brave and the like) publishes its page to accessibility
/// only after a client sets `AXEnhancedUserInterface`, as VoiceOver does. Until then the focused
/// element reads as no value, even with a field focused, and the page's controls are missing from
/// the element walk. The helper turns it on for a browser in front, gives the browser its warm-up
/// (about 2 s) before the first look, and turns it off again at stop when it was the one that
/// turned it on. A value someone else set is left alone. Electron apps use another switch and
/// are not touched. Main thread only.
final class AgentWebAccess {
  static let attribute = "AXEnhancedUserInterface"
  /// Measured on Chrome for Testing: the focused field appears 2.04 s after the switch.
  static let warmUp: TimeInterval = 2.3
  private var turnedOn: [pid_t: TimeInterval] = [:]

  /// Every browser this helper switched on, by pid and bundle path, for the exit paths that run
  /// off the main thread (a signal, the liveness pipe closing). Under `lock`.
  private static let lock = NSLock()
  private static var switched: [pid_t: String] = [:]
  /// How long one browser may take to answer the switch back on an exit; a hung browser must not
  /// push the exit past its capture budget.
  static let exitTimeout: Float = 0.2

  static func record(_ pid: pid_t, bundle: URL?) {
    lock.lock()
    switched[pid] = bundle?.standardizedFileURL.path ?? ""
    lock.unlock()
  }

  /// Takes the recorded browsers; each is restored at most once, by whichever path runs first.
  static func take() -> [pid_t: String] {
    lock.lock()
    defer { lock.unlock() }
    let all = switched
    switched = [:]
    return all
  }

  /// The exit paths' restore: any thread, each browser bounded by `exitTimeout`. A pid now owned
  /// by another app is left alone.
  static func restoreSwitched() {
    for (pid, path) in take() {
      guard let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated,
            (app.bundleURL?.standardizedFileURL.path ?? "") == path else { continue }
      let element = AXUIElementCreateApplication(pid)
      AXUIElementSetMessagingTimeout(element, exitTimeout)
      if value(element) == true {
        _ = AXUIElementSetAttributeValue(element, attribute as CFString, kCFBooleanFalse)
      }
    }
  }

  /// Seconds to wait before the browser's page can be read; 0 when it is ready or not a browser.
  func prepare(_ app: NSRunningApplication?, now: TimeInterval) -> TimeInterval {
    guard let app, !app.isTerminated, Self.isChromium(bundle: app.bundleURL, executable: app.executableURL)
    else { return 0 }
    let pid = app.processIdentifier
    if let at = turnedOn[pid] { return max(0, at + Self.warmUp - now) }
    let element = AXUIElementCreateApplication(pid)
    guard Self.value(element) == false else { return 0 }
    // Chrome answers the set with kAXErrorNotImplemented yet applies it, so read it back.
    _ = AXUIElementSetAttributeValue(element, Self.attribute as CFString, kCFBooleanTrue)
    guard Self.value(element) == true else { return 0 }
    turnedOn[pid] = now
    Self.record(pid, bundle: app.bundleURL)
    return Self.warmUp
  }

  /// Puts back what this helper changed, for browsers that still run.
  func restore() {
    Self.restoreSwitched()
    turnedOn = [:]
  }

  static func value(_ element: AXUIElement) -> Bool? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else { return nil }
    return value as? Bool
  }

  static func isChromium(bundle: URL?, executable: URL?) -> Bool {
    guard let bundle, let name = executable?.lastPathComponent else { return false }
    let frameworks = bundle.appendingPathComponent("Contents/Frameworks").path
    let entries = (try? FileManager.default.contentsOfDirectory(atPath: frameworks)) ?? []
    return chromium(executable: name, frameworks: entries)
  }

  /// A Chromium browser ships `<executable> Framework.framework`; Electron apps ship
  /// `Electron Framework.framework` under any executable name. Pure.
  static func chromium(executable: String, frameworks: [String]) -> Bool {
    !executable.isEmpty && executable != "Electron" && frameworks.contains("\(executable) Framework.framework")
  }
}

/// What a bounded search of a window learned. `none` only when the search finished with every
/// read answered; a deadline, a node cap, a read error or no window is `unknown`.
enum AgentFound: Equatable {
  case found
  case none
  case unknown
}

/// Electron apps (VS Code) publish their web content to accessibility only after a client sets
/// `AXManualAccessibility` on the app. Reading it back gives 0 even when it took, so the helper
/// remembers every process it switched on and switches each off again at `labels` end, at a
/// cancel, at stop and at exit. An app whose web content is already published had the switch set
/// by someone else (a screen reader): it is not set and not recorded, so it is never switched off.
/// If both probes are inconclusive, leave the switch alone and let the next read try again.
/// Any thread.
enum AgentElectronAccess {
  static let attribute = "AXManualAccessibility"
  /// How long one app may take to answer the switch back on an exit.
  static let exitTimeout: Float = 0.2
  /// How long the probe for content someone else already published may take, and how long its
  /// one retry may take when the first could not tell.
  static let probeBudget: TimeInterval = 0.5
  static let probeRetryBudget: TimeInterval = 1.0
  private static let lock = NSLock()
  /// Every process a set was sent to, with its app path and whether the set answered success.
  private static var switched: [pid_t: (path: String, on: Bool)] = [:]

  /// What `switchOn` does for one process.
  enum Step: Equatable {
    /// Nothing is set and nothing new is recorded.
    case leave
    /// Recorded first, then set.
    case set
  }

  /// `mine`: nil when this helper has no record for the process and app, else whether its set
  /// answered success. `accessible`: whether the front window already holds a web area with
  /// content; it is asked only when there is no record. Pure.
  static func step(mine: Bool?, accessible: () -> AgentFound) -> Step {
    switch mine {
    case true?: return .leave
    // A set of this helper's own that did not answer success is sent again; it stays recorded.
    case false?: return .set
    case nil:
      switch accessible() {
      case .found, .unknown: return .leave
      case .none: return .set
      }
    }
  }

  /// The probe for published content, given `budget` seconds. A first probe that could not tell
  /// gets one more with a longer budget; only a second unknown is unknown. Pure over `read`.
  static func probe(_ read: (TimeInterval) -> AgentFound) -> AgentFound {
    let first = read(probeBudget)
    return first == .unknown ? read(probeRetryBudget) : first
  }

  /// Turns the switch on unless this helper already did, or someone else did, for this process.
  /// Recorded before the set and kept whatever it answers: a set that timed out may still take,
  /// and an exit during it must still switch it back. Recorded again after the set, so a restore
  /// that ran during it cannot leave the switch on with no record.
  static func switchOn(_ app: NSRunningApplication, accessible: () -> AgentFound) {
    let pid = app.processIdentifier
    let path = app.bundleURL?.standardizedFileURL.path ?? ""
    lock.lock()
    let mine = switched[pid].flatMap { $0.path == path ? $0.on : nil }
    lock.unlock()
    // Read outside the lock: it asks the app.
    switch step(mine: mine, accessible: accessible) {
    case .leave: return
    case .set: break
    }
    lock.lock()
    switched[pid] = (path, false)
    lock.unlock()
    let element = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(element, 0.5)
    let on = AXUIElementSetAttributeValue(element, attribute as CFString, kCFBooleanTrue) == .success
    lock.lock()
    switched[pid] = (path, on)
    lock.unlock()
  }

  /// Takes the recorded processes; each is switched back at most once, by whichever path runs first.
  static func take() -> [pid_t: String] {
    lock.lock()
    defer { lock.unlock() }
    let all = switched.mapValues(\.path)
    switched = [:]
    return all
  }

  /// Switches back every recorded process that still runs the same app; a reused pid is left alone.
  static func restoreSwitched() {
    for (pid, path) in take() {
      guard let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated,
            (app.bundleURL?.standardizedFileURL.path ?? "") == path else { continue }
      let element = AXUIElementCreateApplication(pid)
      AXUIElementSetMessagingTimeout(element, exitTimeout)
      _ = AXUIElementSetAttributeValue(element, attribute as CFString, kCFBooleanFalse)
    }
  }
}

/// One node of a `labels` answer: the innermost mark it sits under, its role, its visible name and
/// the indexes of the requested flags its own class list holds.
struct AgentLabelItem: Equatable {
  let mark: Int
  let role: String
  let name: String
  let flags: [Int]

  var json: AgentJSONObject { ["mark": mark, "role": role, "name": name, "flags": flags] }
}

/// What the labels walk learns about one node before it reads any name.
enum AgentLabelNode: Equatable {
  /// A secure field: skipped with everything inside it.
  case secure
  /// Its role or subrole could not be read: skipped, and the walk is not complete.
  case unreadable
  case open(role: String, id: String?, classes: [String])
}

/// A `labels` answer without its time and app.
struct AgentLabelRead {
  var window: (id: UInt32, title: String)?
  var windows = 0
  var document = ""
  var edited: Bool?
  var focused: AgentFocused?
  var focusMark = -1
  var ready = false
  var complete = true
  var items: [AgentLabelItem] = []

  var json: AgentJSONObject {
    ["window": window.map { ["id": Int($0.id), "title": $0.title] as AgentJSONObject } ?? NSNull(),
     "windows": windows, "document": document, "edited": edited.map { $0 as Any } ?? NSNull(),
     "focused": focused?.json ?? NSNull(), "focusMark": focusMark, "ready": ready,
     "complete": complete, "items": ready ? items.map(\.json) : []]
  }
}

/// Capability `labels`: the named, visible nodes of a test host's front window that sit under a
/// node whose DOM id or class is one of the requested marks. Text of fields is never read.
enum AgentLabels {
  static let waitLimit: TimeInterval = 2.0
  static let waitStep: useconds_t = 80_000
  static let walkBudget: TimeInterval = 1.0
  static let maxNodes = 8000
  /// The whole read stays under the desktop's 4 s reply timeout.
  static let readLimit: TimeInterval = 3.3

  /// A DOM id or class name to look for, as protocol.ts `LABEL_TOKEN` reads it.
  static func token(_ value: Any?) -> String? {
    guard let text = value as? String, text.utf16.count <= AgentWire.maxLabelToken,
          text.range(of: #"^[A-Za-z0-9._-]+\z"#, options: .regularExpression) != nil else { return nil }
    return text
  }

  static func tokens(_ value: Any?, _ count: ClosedRange<Int>) -> [String]? {
    guard let list = value as? [Any], count.contains(list.count) else { return nil }
    let found = list.compactMap(token)
    return found.count == list.count ? found : nil
  }

  /// Only an app of the test host list, never Persi, never a protected app.
  static func admitsApp(bundle: String, host: Bool, protected: Bool) -> Bool {
    AgentPolicy.isTestHost(bundle) && !AgentPolicy.isPersi(bundle) && !host && !protected
  }

  /// The node's DOM id equals one of `skips` or its class list holds one: it and its subtree are
  /// left out. Whole names only.
  static func skipped(id: String?, classes: [String], skips: [String]) -> Bool {
    skips.contains { $0 == id || classes.contains($0) }
  }

  /// Roles whose content is typed text. The field itself may be listed by its title or
  /// description; nothing below it is walked, so its text never is read.
  static let textEntryRoles = LiveElements.textRoles

  /// The first requested mark this node's DOM id equals or its class list holds, or nil.
  static func mark(id: String?, classes: [String], marks: [String]) -> Int? {
    marks.firstIndex { $0 == id || classes.contains($0) }
  }

  /// The indexes of the requested flags the node's own class list holds; whole names only.
  static func flags(classes: [String], flags: [String]) -> [Int] {
    flags.indices.filter { classes.contains(flags[$0]) }
  }

  /// Title, else description, else the value of static text: one line, trimmed, 300 units at most.
  /// A field's value is never asked for.
  static func name(role: String, read: (String) -> String?) -> String {
    var keys = [kAXTitleAttribute as String, kAXDescriptionAttribute as String]
    if role == "AXStaticText" { keys.append(kAXValueAttribute as String) }
    for key in keys {
      let text = AgentText.line(read(key), max: AgentWire.maxLabelName)
      if !text.isEmpty { return text }
    }
    return ""
  }

  /// A node is listed when it has a name or a flag and takes up space on screen.
  static func admits(name: String, flags: [Int], frame: () -> CGRect?) -> Bool {
    guard !name.isEmpty || !flags.isEmpty, let frame = frame() else { return false }
    return frame.width > 0 && frame.height > 0
  }

  /// The innermost mark around the focused element, from its path nearest first, or -1.
  static func focusMark(path: [(id: String?, classes: [String])], marks: [String]) -> Int {
    for node in path {
      if let index = mark(id: node.id, classes: node.classes, marks: marks) { return index }
    }
    return -1
  }

  /// Depth first, in document order. A node that matches a mark opens it for itself and its
  /// subtree; the innermost open mark wins, and a node that matches two takes the first requested.
  /// Secure nodes and nodes that match a skip are left out with their subtree, the skip checked
  /// before any mark; a text field's or area's children are not walked. Pure over its closures.
  static func walk<Node>(_ root: Node, marks: [String], flags wanted: [String], skips: [String] = [],
                         node: (Node) -> AgentLabelNode,
                         text: (Node, String) -> String?, frame: (Node) -> CGRect?, children: (Node) -> [Node]?,
                         expired: () -> Bool, maxNodes: Int = maxNodes, maxItems: Int = AgentWire.maxLabelItems)
    -> (items: [AgentLabelItem], complete: Bool) {
    var stack: [(node: Node, mark: Int?)] = [(root, nil)]
    var items: [AgentLabelItem] = []
    var visited = 0
    var complete = true
    nodes: while let entry = stack.popLast() {
      let item = entry.node
      guard visited < maxNodes, !expired() else { complete = false; break }
      visited += 1
      let role: String
      let open: Int?
      switch node(item) {
      case .secure: continue
      case .unreadable:
        complete = false
        continue
      case .open(let found, let id, let classes):
        if skipped(id: id, classes: classes, skips: skips) { continue }
        role = found
        open = mark(id: id, classes: classes, marks: marks) ?? entry.mark
        if let open {
          let flagged = flags(classes: classes, flags: wanted)
          let label = name(role: role, read: { text(item, $0) })
          let shown = AgentText.line(role, max: AgentWire.maxRole)
          if !shown.isEmpty, admits(name: label, flags: flagged, frame: { frame(item) }) {
            guard items.count < maxItems else { complete = false; break nodes }
            items.append(AgentLabelItem(mark: open, role: shown, name: label, flags: flagged))
          }
        }
      }
      if textEntryRoles.contains(role) { continue }
      guard let below = children(item) else { complete = false; continue }
      stack.append(contentsOf: below.reversed().map { ($0, open) })
    }
    return (items, complete)
  }

  /// The labels of `app`'s focused (else main) window. Switches the app's accessibility on first,
  /// then waits for its web content. Off the main thread; bounded by `readLimit`.
  static func read(_ app: NSRunningApplication, marks: [String], flags: [String], skips: [String] = [])
    -> AgentLabelRead {
    let started = ProcessInfo.processInfo.systemUptime
    let pid = app.processIdentifier
    let element = AXUIElementCreateApplication(pid)
    AgentElectronAccess.switchOn(app) {
      AgentElectronAccess.probe { budget in
        let ax = AgentAX(budget: budget)
        return frontWindow(element, ax).map { webContent($0, ax) } ?? .unknown
      }
    }
    var result = AgentLabelRead()
    while !app.isTerminated {
      let ax = AgentAX(budget: 0.2)
      if let window = frontWindow(element, ax), webContent(window, ax) == .found {
        result.ready = true
        break
      }
      if ProcessInfo.processInfo.systemUptime - started >= waitLimit { break }
      usleep(waitStep)
    }
    let ax = AgentAX(budget: 0.4)
    let window = frontWindow(element, ax)
    if let window {
      let title = AgentText.line(ax.string(window, kAXTitleAttribute), max: 200)
      if let frame = ax.frame(window),
         let id = LiveElements.windowID(pid: pid, frame: frame, fullScreen: ax.bool(window, "AXFullScreen") == true) {
        result.window = (id, title)
      }
      result.document = AgentJSON.label(ax.string(window, kAXDocumentAttribute), AgentWire.maxLabelDocument,
                                        allowEmpty: true) ?? ""
    }
    // Every standard window of the app, not only the front one: a test run saves every dirty
    // editor of the instance, and a floating editor window in front shows only its own tabs.
    // Read before the focus, so a short budget leaves `edited` unknown, never false.
    var states: [Bool?] = []
    var standard = 0
    if case .value(let raw) = ax.read(element, kAXWindowsAttribute), let windows = raw as? [AXUIElement] {
      for window in windows.prefix(1000) {
        switch ax.read(window, kAXSubroleAttribute) {
        case .value(let subrole) where (subrole as? String) == kAXStandardWindowSubrole:
          standard += 1
          states.append(windowEdited(window, ax))
        case .value(let subrole) where subrole is String: continue
        case .absent: continue
        default: states.append(nil)
        }
      }
    }
    // macOS leaves windows on another Space out of that list, a full-screen main window too.
    // A window list that cannot be read counts as more windows than were read.
    result.edited = edited(states, listed: listedWindows(pid: pid) ?? Int.max)
    result.windows = min(1000, standard)
    let focus = LiveElements.focused(ax, element)
    result.focused = focus?.report
    if let focus, let path = LiveElements.chain(from: focus.element, ax) {
      result.focusMark = focusMark(path: path.map { item -> (id: String?, classes: [String]) in
        (ax.string(item, "AXDOMIdentifier"), classes(item, ax))
      }, marks: marks)
    }
    guard result.ready, let window else {
      result.complete = false
      return result
    }
    let walkAX = AgentAX(budget: max(0, min(walkBudget, started + readLimit - ProcessInfo.processInfo.systemUptime)))
    var cut = false
    let found = walk(window, marks: marks, flags: flags, skips: skips, node: { item in
      // A DOM id or class list that failed is read once more per node before the node is left out.
      var spare = true
      return classify(role: walkAX.read(item, kAXRoleAttribute), subrole: walkAX.read(item, kAXSubroleAttribute),
                      id: { retried({ walkAX.read(item, "AXDOMIdentifier") }, spare: &spare) },
                      classes: { retried({ walkAX.read(item, "AXDOMClassList") }, spare: &spare) })
    }, text: { walkAX.string($0, $1) }, frame: { walkAX.frame($0) }, children: { item in
      guard let list = walkAX.childrenIfKnown(item, limit: 1001) else { return nil }
      if list.count > 1000 { cut = true }
      return Array(list.prefix(1000))
    }, expired: { walkAX.expired })
    result.items = found.items
    result.complete = found.complete && !cut
    return result
  }

  /// `read` once, and once more when it failed and `spare` still allows one retry, which it uses.
  /// Pure over `read`.
  static func retried(_ read: () -> AgentAXRead, spare: inout Bool) -> AgentAXRead {
    let first = read()
    guard case .unknown = first, spare else { return first }
    spare = false
    return read()
  }

  /// What the walk learns about one node from its reads. A role, subrole, DOM id or class list
  /// that failed (a timeout, an app that cannot answer) leaves the node and its subtree out and the
  /// read incomplete: a node whose id or classes are unknown may be one to skip. No value, or an
  /// attribute the node does not have, is what a native node answers: no id, no classes. Pure.
  static func classify(role: AgentAXRead, subrole: AgentAXRead, id: () -> AgentAXRead,
                   classes: () -> AgentAXRead) -> AgentLabelNode {
    guard case .value(let rawRole) = role, let role = rawRole as? String else { return .unreadable }
    guard LiveElements.isOpen(role: role, subrole: subrole) else {
      switch subrole {
      case .unknown: return .unreadable
      case .value(let raw) where !(raw is String): return .unreadable
      default: return .secure
      }
    }
    let domID: String?
    switch id() {
    case .value(let raw):
      guard let text = raw as? String else { return .unreadable }
      domID = text
    case .absent: domID = nil
    case .unknown: return .unreadable
    }
    let list: [String]
    switch classes() {
    case .value(let raw):
      guard let names = raw as? [String] else { return .unreadable }
      list = names
    case .absent: list = []
    case .unknown: return .unreadable
    }
    return .open(role: role, id: domID, classes: list)
  }

  /// Whether the app holds unsaved changes, from the close button of each of its standard windows:
  /// true when any says so, else nil when any could not be read or none was listed, else false.
  /// Pure.
  static func edited(_ windows: [Bool?]) -> Bool? {
    if windows.contains(true) { return true }
    if windows.isEmpty || windows.contains(where: { $0 == nil }) { return nil }
    return false
  }

  /// `edited` checked against the app's windows the window server lists on every Space. When it
  /// lists more than the standard windows read, one may be dirty and unread: unknown, unless a
  /// window read says unsaved. Pure.
  static func edited(_ windows: [Bool?], listed: Int) -> Bool? {
    let read = edited(windows)
    return read != true && listed > windows.count ? nil : read
  }

  /// A window of `pid` that looks like a document window: layer 0, a name, at least 200 by 150
  /// points. Pure over one window list row.
  static func isListedWindow(_ row: [String: Any], pid: pid_t) -> Bool {
    guard row[kCGWindowOwnerPID as String] as? pid_t == pid, row[kCGWindowLayer as String] as? Int == 0,
          let name = row[kCGWindowName as String] as? String, !name.isEmpty,
          let bounds = row[kCGWindowBounds as String] as? NSDictionary,
          let rect = CGRect(dictionaryRepresentation: bounds) else { return false }
    return rect.width >= 200 && rect.height >= 150
  }

  /// How many such windows `pid` has, on this Space or another, on screen or not; nil when the
  /// window list cannot be read. Window names need screen recording, which `labels` requires.
  static func listedWindows(pid: pid_t) -> Int? {
    guard let rows = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] else { return nil }
    return rows.filter { isListedWindow($0, pid: pid) }.count
  }

  /// One window's close button `AXEdited`, or nil when it could not be read.
  static func windowEdited(_ window: AXUIElement, _ ax: AgentAX) -> Bool? {
    guard case .value(let button) = ax.read(window, kAXCloseButtonAttribute),
          CFGetTypeID(button) == AXUIElementGetTypeID(),
          case .value(let raw) = ax.read(button as! AXUIElement, "AXEdited") else { return nil }
    return raw as? Bool
  }

  static func frontWindow(_ application: AXUIElement, _ ax: AgentAX) -> AXUIElement? {
    ax.element(application, kAXFocusedWindowAttribute) ?? ax.element(application, kAXMainWindowAttribute)
  }

  static func classes(_ element: AXUIElement, _ ax: AgentAX) -> [String] {
    ax.value(element, "AXDOMClassList") as? [String] ?? []
  }

  static let webContentNodes = 400

  /// Whether the window holds a web area with content (the switch took and the page is
  /// published): `found`; `none` only after every node up to the cap was read and none had it;
  /// `unknown` on a read error, the deadline or the node cap.
  static func webContent(_ window: AXUIElement, _ ax: AgentAX) -> AgentFound {
    var queue = [window]
    var index = 0
    while index < queue.count {
      guard index < webContentNodes, !ax.expired else { return .unknown }
      let element = queue[index]
      index += 1
      switch ax.read(element, kAXRoleAttribute) {
      case .unknown: return .unknown
      case .value(let role) where (role as? String) == "AXWebArea":
        guard let inside = ax.childrenIfKnown(element, limit: 1) else { return .unknown }
        if !inside.isEmpty { return .found }
        continue
      default: break
      }
      // A list as long as the cap runs the queue past it, which reads as unknown above.
      guard let below = ax.childrenIfKnown(element, limit: webContentNodes) else { return .unknown }
      queue.append(contentsOf: below)
    }
    return .none
  }

  /// Capability `chords`: whether one node shows the label that the app waits for the second key.
  /// `found` when its title or description holds `pending` and its frame has a width and a height
  /// above 0; `none` when the text is not there or the node takes no space (VS Code keeps zero-size
  /// copies of what it announced); `unknown` when the text is there and the frame cannot be read.
  /// Pure.
  static func showsPending(title: String?, description: String?, frame: () -> CGRect?, pending: String) -> AgentFound {
    guard title?.contains(pending) == true || description?.contains(pending) == true else { return .none }
    guard let frame = frame() else { return .unknown }
    return frame.width > 0 && frame.height > 0 ? .found : .none
  }

  /// The end of a full pending search: `none` only when every read answered and the window held
  /// published web content. A window whose content is not published shows a few native nodes and
  /// never the label, so finding none there proves nothing. Pure.
  static func pendingSearched(unsure: Bool, sawContent: Bool) -> AgentFound {
    unsure || !sawContent ? .unknown : .none
  }

  /// Whether a node is the one `within` names: its DOM id equals it or its class list holds it.
  /// A read that failed is no match. Pure.
  static func isContainer(id: AgentAXRead, classes: AgentAXRead, within: String) -> Bool {
    if case .value(let raw) = id, (raw as? String) == within { return true }
    if case .value(let raw) = classes, let names = raw as? [String], names.contains(within) { return true }
    return false
  }

  /// Only the observed window may supply the pending label. Resolve the window itself by frame:
  /// the AXWindow attribute used for a focused child need not exist on the window.
  static func pendingShown(pid: pid_t, expectedWindow: UInt32?, pending: String, within: String?,
                           _ ax: AgentAX) -> AgentFound {
    guard let expectedWindow,
          let window = ax.element(AXUIElementCreateApplication(pid), kAXFocusedWindowAttribute),
          let frame = ax.frame(window),
          LiveElements.windowID(pid: pid, frame: frame, fullScreen: ax.bool(window, "AXFullScreen") == true)
            == expectedWindow else { return .unknown }
    return pendingSearch(window, pending: pending, within: within, AgentPendingReads<AXUIElement>(
      role: { element, unreadable in LiveElements.open(ax, element, unreadable: unreadable)?.role },
      dom: { (ax.read($0, "AXDOMIdentifier"), ax.read($0, "AXDOMClassList")) },
      text: { ax.read($0, $1) }, frame: { ax.frame($0) },
      children: { ax.childrenIfKnown($0, limit: 1001) }, expired: { ax.expired }))
  }

  /// The pending search, pure over its reads. Read only from open elements; last children first,
  /// as a status bar sits at the end of the page.
  /// - Without `within`: the whole window. `none` only when the whole window was read and held
  ///   web content.
  /// - With `within`: first the node whose DOM id equals it or whose class list holds it, then
  ///   only that node and its subtree. `none` only when the container was found and its whole
  ///   subtree was read. A container not found is `unknown`.
  /// Any read error, the deadline, the node cap or no window is `unknown`, unless a shown label
  /// was found first.
  static func pendingSearch<Node>(_ window: Node?, pending: String, within: String?, maxNodes: Int = maxNodes,
                                  _ reads: AgentPendingReads<Node>) -> AgentFound {
    guard let window else { return .unknown }
    var visited = 0
    guard let within else { return pendingIn(window, pending: pending, scoped: false, maxNodes, &visited, reads) }
    var stack = [window]
    while let node = stack.popLast() {
      guard visited < maxNodes, !reads.expired() else { return .unknown }
      visited += 1
      // A secure or unreadable node is not the container and is not walked into.
      guard reads.role(node, {}) != nil else { continue }
      let dom = reads.dom(node)
      if isContainer(id: dom.id, classes: dom.classes, within: within) {
        return pendingIn(node, pending: pending, scoped: true, maxNodes, &visited, reads)
      }
      guard let below = reads.children(node) else { continue }
      stack.append(contentsOf: below.prefix(1000))
    }
    return .unknown
  }

  /// The label search from `root`. `scoped`: the root is the named container, which is web content
  /// itself; otherwise a web area with children must be passed.
  private static func pendingIn<Node>(_ root: Node, pending: String, scoped: Bool, _ maxNodes: Int,
                                      _ visited: inout Int, _ reads: AgentPendingReads<Node>) -> AgentFound {
    var stack = [root]
    var unsure = false
    var sawContent = scoped
    while let element = stack.popLast() {
      guard visited < maxNodes, !reads.expired() else { return .unknown }
      visited += 1
      guard let role = reads.role(element, { unsure = true }) else { continue }
      var texts: [String?] = []
      for key in [kAXTitleAttribute, kAXDescriptionAttribute] {
        switch reads.text(element, key) {
        case .value(let raw): texts.append(raw as? String)
        case .absent: texts.append(nil)
        case .unknown:
          unsure = true
          texts.append(nil)
        }
      }
      switch showsPending(title: texts[0], description: texts[1], frame: { reads.frame(element) }, pending: pending) {
      case .found: return .found
      case .unknown: unsure = true
      case .none: break
      }
      guard let below = reads.children(element) else {
        unsure = true
        continue
      }
      if below.count > 1000 { unsure = true }
      if role == "AXWebArea", !below.isEmpty { sawContent = true }
      stack.append(contentsOf: below.prefix(1000))
    }
    return pendingSearched(unsure: unsure, sawContent: sawContent)
  }
}

/// What the pending search reads of one node.
struct AgentPendingReads<Node> {
  /// The role of an open node; nil for a secure node or one whose role or subrole could not be
  /// read, which also calls `unreadable`.
  let role: (Node, _ unreadable: () -> Void) -> String?
  let dom: (Node) -> (id: AgentAXRead, classes: AgentAXRead)
  let text: (Node, String) -> AgentAXRead
  let frame: (Node) -> CGRect?
  /// Up to 1001 children, so a cut list shows; nil when the list could not be read.
  let children: (Node) -> [Node]?
  let expired: () -> Bool
}

/// One row of the on-screen window list, as `LiveElements.pickWindow` reads it.
struct AgentWindowRow: Equatable {
  let id: UInt32
  let pid: pid_t
  let layer: Int
  let bounds: CGRect
}
