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
}

/// The element with keyboard focus as a key or text is about to be posted.
struct AgentFocusFacts: Equatable {
  let pid: pid_t
  let role: String
  let name: String
  let secure: Bool
  let editable: Bool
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
  func bool(_ element: AXUIElement, _ key: String) -> Bool? { value(element, key) as? Bool }

  func element(_ element: AXUIElement, _ key: String) -> AXUIElement? {
    guard let value = value(element, key), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
  }

  func children(_ element: AXUIElement, limit: Int = 200) -> [AXUIElement] {
    var values: CFArray?
    guard !expired,
          AXUIElementCopyAttributeValues(element, kAXChildrenAttribute as CFString, 0, limit, &values) == .success,
          let list = values as? [AXUIElement] else { return [] }
    return list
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

  func actions(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    guard !expired, AXUIElementCopyActionNames(element, &names) == .success else { return [] }
    return names as? [String] ?? []
  }

  static func pid(_ element: AXUIElement) -> pid_t? {
    var pid: pid_t = 0
    return AXUIElementGetPid(element, &pid) == .success ? pid : nil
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

  static func isSecure(role: String, subrole: String?) -> Bool {
    subrole == kAXSecureTextFieldSubrole || role.range(of: "secure", options: .caseInsensitive) != nil
      || subrole?.range(of: "secure", options: .caseInsensitive) != nil
  }

  /// Actionable entries first, each group in scan order, at most `limit`.
  static func prioritise<T>(_ items: [T], limit: Int, actionable: (T) -> Bool) -> [T] {
    Array((items.filter(actionable) + items.filter { !actionable($0) }).prefix(limit))
  }

  /// A visible name only: title, description or placeholder; static text shows its value.
  static func name(_ ax: AgentAX, _ element: AXUIElement, role: String) -> String {
    var raw = ax.string(element, kAXTitleAttribute) ?? ""
    if raw.isEmpty { raw = ax.string(element, kAXDescriptionAttribute) ?? "" }
    if raw.isEmpty && textRoles.contains(role) { raw = ax.string(element, kAXPlaceholderValueAttribute) ?? "" }
    if raw.isEmpty && role == "AXStaticText" { raw = ax.string(element, kAXValueAttribute) ?? "" }
    return AgentText.line(raw, max: AgentWire.maxElementName)
  }

  static func pixels(_ frame: CGRect, map: AgentDisplayMap) -> CGRect {
    let rect = map.frame(fromQuartz: frame)
    let clamp = { (value: CGFloat) in min(100_000, max(-100_000, value)) }
    return CGRect(x: clamp(rect.minX.rounded(.down)), y: clamp(rect.minY.rounded(.down)),
                  width: clamp(max(0, rect.width.rounded())), height: clamp(max(0, rect.height.rounded())))
  }

  static func focused(_ ax: AgentAX, _ application: AXUIElement) -> AgentFocused? {
    guard let element = ax.element(application, kAXFocusedUIElementAttribute),
          let role = ax.string(element, kAXRoleAttribute) else { return nil }
    let subrole = ax.string(element, kAXSubroleAttribute)
    // A focus nested inside a secure field is secure too, as `systemFocus` reads it.
    return focusReport(role: role, subrole: subrole, nestedSecure: insideSecure(element, ax)) {
      name(ax, element, role: role)
    }
  }

  /// The focus as `observe` reports it. A secure focus, or one inside a secure field, has no name.
  static func focusReport(role: String, subrole: String?, nestedSecure: Bool, name: () -> String) -> AgentFocused {
    let secure = isSecure(role: role, subrole: subrole) || nestedSecure
    let text = textRoles.contains(role) || subrole == "AXSearchField" || secure
    let shown = AgentText.line(role, max: AgentWire.maxRole)
    return AgentFocused(role: shown.isEmpty ? "AXUnknown" : shown, name: secure ? "" : name(), isTextField: text,
                        isSecure: secure)
  }

  static func windowID(pid: pid_t, frame: CGRect) -> UInt32? {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
      as? [[String: Any]] else { return nil }
    let matches = rows.filter { row in
      guard row[kCGWindowOwnerPID as String] as? pid_t == pid, row[kCGWindowLayer as String] as? Int == 0,
            let bounds = row[kCGWindowBounds as String] as? NSDictionary,
            let rect = CGRect(dictionaryRepresentation: bounds) else { return false }
      return abs(rect.minX - frame.minX) <= 1 && abs(rect.minY - frame.minY) <= 1
        && abs(rect.width - frame.width) <= 1 && abs(rect.height - frame.height) <= 1
    }
    return matches.count == 1 ? matches[0][kCGWindowNumber as String] as? UInt32 : nil
  }

  /// The front app's focused window and up to 150 elements on the observed display. Secure fields
  /// and everything inside them are skipped. Bounded by `budget` seconds of AX traffic.
  static func snapshot(pid: pid_t, map: AgentDisplayMap, elements wanted: Bool, budget: TimeInterval) -> AgentSnapshot {
    let ax = AgentAX(budget: budget)
    let application = AXUIElementCreateApplication(pid)
    let focus = focused(ax, application)
    let focusElement = focus == nil ? nil : ax.element(application, kAXFocusedUIElementAttribute)
    guard let window = ax.element(application, kAXFocusedWindowAttribute) ?? ax.element(application, kAXMainWindowAttribute)
    else { return AgentSnapshot(window: nil, focused: focus, elements: [], focusElement: focusElement) }
    let windowFrame = ax.frame(window)
    let title = AgentText.line(ax.string(window, kAXTitleAttribute), max: 200)
    let id = windowFrame.flatMap { windowID(pid: pid, frame: $0) }
    guard wanted else {
      return AgentSnapshot(window: id.map { ($0, title) }, focused: focus, elements: [], focusElement: focusElement)
    }
    let display = CGRect(origin: map.origin, size: map.size)
    var found: [(role: String, name: String, frame: CGRect, element: AXUIElement, actionable: Bool)] = []
    var queue: [AXUIElement] = [window]
    var index = 0
    var visited = 0
    while index < queue.count, visited < 2500, found.count < 400, !ax.expired {
      let element = queue[index]
      index += 1
      visited += 1
      guard let role = ax.string(element, kAXRoleAttribute) else { continue }
      if isSecure(role: role, subrole: ax.string(element, kAXSubroleAttribute)) { continue }
      let act = actionable.contains(role)
      if act || readable.contains(role), let frame = ax.frame(element), frame.width >= 1, frame.height >= 1,
         frame.intersects(display) {
        let label = name(ax, element, role: role)
        if act || !label.isEmpty {
          found.append((AgentText.line(role, max: AgentWire.maxRole), label, frame, element, act))
        }
      }
      if queue.count < 4000 { queue.append(contentsOf: ax.children(element)) }
    }
    let chosen = prioritise(found, limit: AgentWire.maxElements) { $0.actionable }
    let list = chosen.enumerated().map { offset, item in
      AgentElement(n: offset + 1, role: item.role, name: item.name, frame: item.frame,
                   pixels: pixels(item.frame, map: map), element: item.element, pid: pid)
    }
    return AgentSnapshot(window: id.map { ($0, title) }, focused: focus, elements: list, focusElement: focusElement)
  }

  // MARK: Re-reading a target before an action

  struct Reading: Equatable {
    let role: String
    let name: String
    let frame: CGRect
    let pid: pid_t
    let secure: Bool
  }

  static func read(_ element: AXUIElement, _ ax: AgentAX) -> Reading? {
    guard let role = ax.string(element, kAXRoleAttribute), let frame = ax.frame(element),
          let pid = AgentAX.pid(element) else { return nil }
    let secure = isSecure(role: role, subrole: ax.string(element, kAXSubroleAttribute))
    return Reading(role: AgentText.line(role, max: AgentWire.maxRole), name: secure ? "" : name(ax, element, role: role),
                   frame: frame, pid: pid, secure: secure)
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

  /// The hit is the target or sits inside it, a few levels down at most.
  static func covers(_ hit: AXUIElement, target: AXUIElement, _ ax: AgentAX, levels: Int = 6) -> Bool {
    var item: AXUIElement? = hit
    for _ in 0..<levels {
      guard let current = item else { return false }
      if CFEqual(current, target) { return true }
      item = ax.element(current, kAXParentAttribute)
    }
    return false
  }

  /// The element with keyboard focus anywhere on the system right now, read again for each key.
  static func systemFocus(_ ax: AgentAX = AgentAX(budget: 0.3)) -> (facts: AgentFocusFacts, element: AXUIElement)? {
    let system = AXUIElementCreateSystemWide()
    guard let element = ax.element(system, kAXFocusedUIElementAttribute), let pid = AgentAX.pid(element),
          let role = ax.string(element, kAXRoleAttribute) else { return nil }
    let subrole = ax.string(element, kAXSubroleAttribute)
    let secure = isSecure(role: role, subrole: subrole) || insideSecure(element, ax)
    let facts = AgentFocusFacts(pid: pid, role: AgentText.line(role, max: AgentWire.maxRole),
                                name: secure ? "" : name(ax, element, role: role), secure: secure,
                                editable: !secure && isEditable(role: role, subrole: subrole))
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
    return windowID(pid: pid, frame: frame)
  }

  /// A control by its role, or anything that offers a press: web content makes a clickable
  /// group, image, cell or text run out of a plain element with a press action.
  static func isControl(role: String?, actions: [String]) -> Bool {
    if let role, controlRoles.contains(role) { return true }
    return actions.contains(kAXPressAction as String)
  }

  /// The hit or one of its ancestors is a button, link, other control or pressable element.
  static func insideControl(_ hit: AXUIElement, _ ax: AgentAX, levels: Int = 4) -> Bool {
    var item: AXUIElement? = hit
    for _ in 0..<levels {
      guard let current = item else { return false }
      if isControl(role: ax.string(current, kAXRoleAttribute), actions: ax.actions(current)) { return true }
      item = ax.element(current, kAXParentAttribute)
    }
    return false
  }

  /// The hit or one of its ancestors is a secure field.
  static func insideSecure(_ hit: AXUIElement, _ ax: AgentAX, levels: Int = 6) -> Bool {
    var item: AXUIElement? = hit
    for _ in 0..<levels {
      guard let current = item else { return false }
      if let role = ax.string(current, kAXRoleAttribute),
         isSecure(role: role, subrole: ax.string(current, kAXSubroleAttribute)) { return true }
      item = ax.element(current, kAXParentAttribute)
    }
    return false
  }
}
