import AppKit
import ApplicationServices
import Carbon.HIToolbox
import Security

/// All coordinates are display points from the top left of the primary screen.
struct LiveWindow: Equatable {
  let pid: pid_t
  let id: CGWindowID
  let app: String
  let title: String
  let frame: CGRect
}

struct LiveTarget: Equatable {
  let id: String
  let name: String
  let role: String
  let frame: CGRect
  let canPress: Bool
}

enum LiveAccessError: LocalizedError {
  case permission, unavailable, changed, noControls, guidance, uncertain

  var errorDescription: String? {
    switch self {
    case .permission: return "Allow Persi in System Settings > Privacy & Security > Accessibility, then try again."
    case .unavailable: return "Unlock this Mac and leave secure input before using Live Control."
    case .changed: return "Bring the selected window forward and close any dialog or popover."
    case .noControls: return "No named controls are visible. Move the panel aside or try a different window."
    case .guidance: return "This control is for guidance only. Use it yourself in the app."
    case .uncertain: return "The app may still apply the press. Wait and check before trying again."
    }
  }
}

/// Scheduling only. A priority entry must still pass Focus.inToolbar, the
/// control allowlist and hit testing before it can supply a Chrome label.
struct LiveScanEntry<Element> {
  let element: Element
  private let priority: Bool

  init(_ element: Element, priority: Bool = false) {
    self.element = element
    self.priority = priority
  }

  /// A toolbar often wraps its buttons in groups. Keep the whole branch
  /// ahead of unrelated entries even if those entries filled the queue.
  func enqueue(_ children: @autoclosure () -> [Element], role: String, browser: Bool,
               in pending: inout [Self], next: Int) {
    guard LiveControlPolicy.descend(role, browser: browser) else { return }
    let first = browser && (priority || role == kAXToolbarRole)
    let room = 320 - (first ? next : pending.count)
    guard room > 0 else { return }
    let entries = children().prefix(room).map { Self($0, priority: first) }
    if first {
      pending.insert(contentsOf: entries, at: next)
      if pending.count > 320 { pending.removeLast(pending.count - 320) }
    } else {
      pending.append(contentsOf: entries)
    }
  }
}

/// Match both the bundle id and the executable on the sealed system volume.
/// A third-party app can advertise a familiar bundle id or display name.
enum LiveControlPolicy {
  static let chrome = "com.google.Chrome"
  private static let chromeRequirement: SecRequirement? = {
    // Stable Developer ID app only. A bundle name or path alone is not proof.
    var requirement: SecRequirement?
    let expression = """
      identifier "com.google.Chrome" and anchor apple generic and
      certificate 1[field.1.2.840.113635.100.6.2.6] exists and
      certificate leaf[field.1.2.840.113635.100.6.1.13] exists and
      certificate leaf[subject.OU] = EQHXZ8M8AV
      """
    guard SecRequirementCreateWithString(expression as CFString, [], &requirement) == errSecSuccess else {
      return nil
    }
    return requirement
  }()

  static func verifiedChrome(_ pid: pid_t) -> Bool {
    guard let chromeRequirement else { return false }
    var code: SecCode?
    let attributes = [kSecGuestAttributePid as String: NSNumber(value: pid)] as CFDictionary
    guard SecCodeCopyGuestWithAttributes(nil, attributes, [], &code) == errSecSuccess, let code else {
      return false
    }
    return SecCodeCheckValidity(code, [], chromeRequirement) == errSecSuccess
  }

  static func chromeLabel(_ label: String) -> String? {
    switch label.lowercased() {
    case "back", "go back": return "Back"
    case "forward", "go forward": return "Forward"
    case "refresh", "reload", "reload this page": return "Reload"
    case "home", "open the home page": return "Home"
    case "extensions": return "Extensions"
    case "customize and control google chrome": return "Chrome menu"
    default: return nil
    }
  }

  static func descend(_ role: String, browser: Bool) -> Bool {
    browser ? (role == "AXToolbar" || role == "AXGroup") : containers.contains(role)
  }

  private static let applications = [
    "com.apple.calculator": "Calculator", "com.apple.Preview": "Preview",
    "com.apple.TextEdit": "TextEdit", "com.apple.Maps": "Maps",
    "com.apple.iCal": "Calendar", "com.apple.Music": "Music",
    "com.apple.clock": "Clock", "com.apple.Dictionary": "Dictionary",
    "com.apple.Photos": "Photos", "com.apple.weather": "Weather",
    "com.apple.FontBook": "Font Book", "com.apple.Notes": "Notes",
  ]

  static func trusted(_ bundle: String, executable: String, signedChrome: Bool = false) -> Bool {
    if bundle == chrome {
      return signedChrome && executable == "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    }
    guard let name = applications[bundle] else { return false }
    return executable == "/System/Applications/\(name).app/Contents/MacOS/\(name)"
  }

  static let controls: Set<String> = [
    "AXButton", "AXRadioButton", "AXCheckBox", "AXPopUpButton", "AXMenuButton",
    "AXDisclosureTriangle", "AXIncrementor", "AXSlider", "AXSwitch",
  ]
  // Do not descend into documents, web views, text fields, lists of personal
  // data, open/save sheets or dialogs. Never read AXValue, selected text or help.
  static let containers: Set<String> = [
    "AXGroup", "AXToolbar", "AXSplitGroup", "AXTabGroup", "AXScrollArea",
    "AXLayoutArea", "AXGrid", "AXRow", "AXCell",
  ]

  static func label(_ value: String?) -> String? {
    guard let value, value.utf8.count <= 128,
      !value.unicodeScalars.contains(where: {
        $0.properties.generalCategory == .control || $0.properties.generalCategory == .format
      })
    else { return nil }
    let name = value.trimmingCharacters(in: .whitespaces)
    return name.isEmpty ? nil : name
  }

  static func freshID() -> String {
    String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12))
  }

  static func blocksWindow(_ role: String) -> Bool {
    role == kAXSheetRole || role == kAXPopoverRole
  }

  static func sheetFree(count: Int, roles: [String?], expired: Bool) -> Bool {
    !expired && (1...64).contains(count) && roles.count == count &&
      roles.allSatisfy { $0.map(blocksWindow) == false }
  }

  private static let arithmetic: Set<String> = [
    "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "zero", "one", "two", "three",
    "four", "five", "six", "seven", "eight", "nine", ".", "decimal", "decimal point",
    "+", "plus", "add", "-", "−", "minus", "subtract", "*", "×", "multiply", "times",
    "/", "÷", "divide", "=", "equal", "equals", "%", "percent",
  ]

  static func permitsPress(bundle: String, role: String, name: String, subrole: String?, inToolbar: Bool) -> Bool {
    guard role == "AXButton", subrole == nil || subrole == "AXUnknown" else { return false }
    switch bundle {
    case "com.apple.calculator": return arithmetic.contains(name.lowercased())
    case "com.apple.Preview": return inToolbar && ["zoom in", "zoom out"].contains(name.lowercased())
    case "com.apple.iCal": return inToolbar && name.lowercased() == "today"
    default: return false
    }
  }
}

/// WindowServer order is front to back. Keep all occluders, including windows
/// in other apps, even though only supported apps appear in the picker.
struct LiveSurface {
  let pid: pid_t
  let id: CGWindowID
  let layer: Int
  let frame: CGRect
  let title: String

  // On macOS 27 both agents own a transparent surface as large as the display.
  // Their actual menus and tiles still block access through the global AX hit test.
  static func displayBackdrop(layer: Int, executable: String?, frame: CGRect, displays: [CGRect]) -> Bool {
    guard displays.contains(frame) else { return false }
    switch layer {
    case 26: return executable == "/System/Library/CoreServices/MenuBarAgent.app/Contents/MacOS/MenuBarAgent"
    case 20: return executable == "/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock"
    default: return false
    }
  }

  static func visible() -> [LiveSurface] {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], .zero)
      as? [[String: Any]] else { return [] }
    let overlays = Set(NSApplication.shared.windows.filter { $0.ignoresMouseEvents }.map { $0.windowNumber })
    let screens = NSScreen.screens
    let primaryTop = screens.first?.frame.maxY ?? 0
    let displays = screens.map { screen in
      CGRect(x: screen.frame.minX, y: primaryTop - screen.frame.maxY,
             width: screen.frame.width, height: screen.frame.height)
    }
    return rows.compactMap { row in
      guard let pid = row[kCGWindowOwnerPID as String] as? pid_t,
        let id = row[kCGWindowNumber as String] as? CGWindowID,
        let layer = row[kCGWindowLayer as String] as? Int,
        let alpha = row[kCGWindowAlpha as String] as? Double, alpha > 0,
        let bounds = row[kCGWindowBounds as String] as? NSDictionary,
        let frame = CGRect(dictionaryRepresentation: bounds), !frame.isEmpty,
        !(pid == getpid() && overlays.contains(Int(id)))
      else { return nil }
      if (layer == 20 || layer == 26),
         displayBackdrop(layer: layer, executable: NSRunningApplication(processIdentifier: pid)?.executableURL?.path,
                         frame: frame, displays: displays) { return nil }
      return LiveSurface(
        pid: pid, id: id, layer: layer, frame: frame,
        title: row[kCGWindowName as String] as? String ?? "")
    }
  }

  func matches(_ window: LiveWindow) -> Bool {
    pid == window.pid && id == window.id && layer == 0 && frame == window.frame && title == window.title
  }

  // AX does not publicly expose a CGWindowID. Require one unambiguous
  // WindowServer match for the focused AX window, including on Retina screens.
  static func focused(_ window: LiveWindow, frame: CGRect, in surfaces: [LiveSurface]) -> Bool {
    focusedWindow(pid: window.pid, frame: frame, in: surfaces, candidates: [window]) != nil
  }

  static func focusedWindow(pid: pid_t, frame: CGRect, in surfaces: [LiveSurface],
                            candidates: [LiveWindow]) -> LiveWindow? {
    let matches = surfaces.filter {
      $0.pid == pid && $0.layer == 0 &&
        abs($0.frame.minX - frame.minX) <= 1 && abs($0.frame.minY - frame.minY) <= 1 &&
        abs($0.frame.width - frame.width) <= 1 && abs($0.frame.height - frame.height) <= 1
    }
    guard matches.count == 1, let focused = matches.first else { return nil }
    return candidates.first(where: focused.matches)
  }

  static func visible(_ rect: CGRect, in window: LiveWindow, surfaces: [LiveSurface]) -> Bool {
    guard !rect.isEmpty, window.frame.contains(rect) else { return false }
    return surfaces.first { $0.frame.intersects(rect) }?.matches(window) == true
  }
}

private func readableDesktop() -> Bool {
  guard !IsSecureEventInputEnabled(),
    NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.ScreenSaver.Engine").isEmpty,
    let session = CGSessionCopyCurrentDictionary() as? [String: Any],
    session["kCGSSessionOnConsoleKey"] as? Bool == true,
    session["kCGSessionLoginDoneKey"] as? Bool == true,
    session["CGSSessionScreenIsLocked"] == nil || session["CGSSessionScreenIsLocked"] as? Bool == false
  else { return false }
  return true
}

private func trustedApp(_ pid: pid_t) -> NSRunningApplication? {
  guard pid != getpid(), pid != getppid(), let app = NSRunningApplication(processIdentifier: pid),
    !app.isTerminated, !app.isHidden, let bundle = app.bundleIdentifier,
    let executable = app.executableURL?.path,
    LiveControlPolicy.trusted(bundle, executable: executable,
      signedChrome: bundle == LiveControlPolicy.chrome && LiveControlPolicy.verifiedChrome(pid))
  else { return nil }
  return app
}

/// Each IPC has its own timeout. Also cap the total time spent on one scan or
/// recheck, so several unresponsive elements cannot stall Stop indefinitely.
private struct AXRead {
  let until: TimeInterval

  var expired: Bool { ProcessInfo.processInfo.systemUptime >= until }

  func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard !expired, AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
  }

  func related(_ element: AXUIElement, _ key: String) -> AXUIElement? {
    guard let value = attribute(element, key), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
  }

  // Require an entire list for decisions about sheets or ambiguous windows.
  // The bounded content traversal below is allowed to be partial.
  func complete(_ element: AXUIElement, _ key: String) -> [AXUIElement]? {
    var count = 0
    var values: CFArray?
    guard !expired, AXUIElementGetAttributeValueCount(element, key as CFString, &count) == .success,
      (1...64).contains(count), !expired,
      AXUIElementCopyAttributeValues(element, key as CFString, 0, 65, &values) == .success,
      let elements = values as? [AXUIElement], elements.count == count, !expired
    else { return nil }
    return elements
  }

  func clearWindow(_ window: AXUIElement) -> [AXUIElement]? {
    guard let direct = complete(window, kAXChildrenAttribute) else { return nil }
    let roles = direct.map { attribute($0, kAXRoleAttribute) as? String }
    return LiveControlPolicy.sheetFree(count: direct.count, roles: roles, expired: expired) ? direct : nil
  }

  func children(_ element: AXUIElement) -> [AXUIElement] {
    for key in [kAXVisibleChildrenAttribute, kAXChildrenAttribute] {
      guard !expired else { break }
      var values: CFArray?
      let result = AXUIElementCopyAttributeValues(element, key as CFString, 0, 64, &values)
      // Calculator's SwiftUI keypad returns illegalArgument for AXVisibleChildren.
      // Its ordinary AXChildren still require visibility and a system hit below.
      if result == .attributeUnsupported || result == .noValue || result == .illegalArgument { continue }
      guard result == .success, let array = values as? [AXUIElement] else { return [] }
      return array
    }
    return []
  }
}

private func rectangle(_ position: CFTypeRef?, _ size: CFTypeRef?) -> CGRect? {
  var origin = CGPoint.zero
  var dimensions = CGSize.zero
  guard let position, let size, CFGetTypeID(position) == AXValueGetTypeID(),
    CFGetTypeID(size) == AXValueGetTypeID(),
    AXValueGetValue(position as! AXValue, .cgPoint, &origin),
    AXValueGetValue(size as! AXValue, .cgSize, &dimensions),
    origin.x.isFinite, origin.y.isFinite, dimensions.width.isFinite, dimensions.height.isFinite,
    dimensions.width > 0, dimensions.height > 0 else { return nil }
  return CGRect(origin: origin, size: dimensions)
}

private struct Focus {
  let matched: LiveWindow
  let read: AXRead
  let application: AXUIElement
  let window: AXUIElement
  let title: String
  let bundle: String
  let surfaces: [LiveSurface]
  let direct: [AXUIElement]

  init(_ selected: LiveWindow, budget: TimeInterval) throws {
    try self.init(pid: selected.pid, candidates: [selected], budget: budget)
  }

  // One AX query budget for the foreground app, independent of how many
  // inspectors or secondary windows are ordered above its focused window.
  init(pid: pid_t, candidates: [LiveWindow], budget: TimeInterval) throws {
    let read = AXRead(until: ProcessInfo.processInfo.systemUptime + budget)
    guard AXIsProcessTrusted() else { throw LiveAccessError.permission }
    guard readableDesktop() else { throw LiveAccessError.unavailable }
    guard let running = trustedApp(pid), let bundle = running.bundleIdentifier,
      NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
    else { throw LiveAccessError.changed }
    let app = AXUIElementCreateApplication(pid)
    let surfaces = LiveSurface.visible()
    guard read.attribute(app, kAXFrontmostAttribute) as? Bool == true,
      let window = read.related(app, kAXFocusedWindowAttribute),
      read.attribute(window, kAXRoleAttribute) as? String == kAXWindowRole,
      read.attribute(window, kAXSubroleAttribute) as? String == kAXStandardWindowSubrole,
      read.attribute(window, kAXModalAttribute) as? Bool == false,
      let frame = rectangle(read.attribute(window, kAXPositionAttribute), read.attribute(window, kAXSizeAttribute)),
      let matched = LiveSurface.focusedWindow(pid: pid, frame: frame, in: surfaces, candidates: candidates),
      let direct = read.clearWindow(window)
    else { throw LiveAccessError.changed }
    self.matched = matched
    self.read = read
    self.application = app
    self.window = window
    self.title = bundle == LiveControlPolicy.chrome ? "" : read.attribute(window, kAXTitleAttribute) as? String ?? ""
    self.bundle = bundle
    self.surfaces = surfaces
    self.direct = direct
  }

  /// Verify the system-wide hit after the window check. The hit can be
  /// the button's label or icon. Never dispatch to the hit or to coordinates.
  func hits(_ element: AXUIElement, at rect: CGRect) -> Bool {
    var hit: AXUIElement?
    guard !read.expired,
      AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(rect.midX),
                                       Float(rect.midY), &hit) == .success,
      let first = hit, belongsToApplication(first)
    else { return false }
    for _ in 0..<4 {
      guard let item = hit else { return false }
      if CFEqual(item, element) { return true }
      hit = read.related(item, kAXParentAttribute)
    }
    return false
  }

  private func belongsToApplication(_ element: AXUIElement) -> Bool {
    var expected: pid_t = 0
    var actual: pid_t = 0
    return AXUIElementGetPid(application, &expected) == .success
      && AXUIElementGetPid(element, &actual) == .success && actual == expected
  }

  // A document, sidebar or calendar entry may itself have a name like “Today”.
  func inToolbar(_ element: AXUIElement) -> Bool {
    var parent = element
    for _ in 0..<6 {
      guard let next = read.related(parent, kAXParentAttribute),
        let role = read.attribute(next, kAXRoleAttribute) as? String else { return false }
      if role == kAXToolbarRole { return true }
      guard role == kAXGroupRole else { return false }
      parent = next
    }
    return false
  }
}

/// A named control and the facts that may invalidate an outstanding suggestion.
/// Retain the original AX object. A second button with the same name and
/// position must not inherit its approval.
private struct Control {
  let element: AXUIElement
  let target: LiveTarget
  let identifier: String?
  let subrole: String?

  init?(_ element: AXUIElement, role: String, window: LiveWindow, focus: Focus,
        id: String = LiveControlPolicy.freshID()) {
    let read = focus.read
    let browser = focus.bundle == LiveControlPolicy.chrome
    if browser && (!(role == "AXButton" || role == "AXMenuButton") || !focus.inToolbar(element)) {
      return nil
    }
    guard LiveControlPolicy.controls.contains(role),
      let owner = read.related(element, kAXWindowAttribute), CFEqual(owner, focus.window),
      let top = read.related(element, kAXTopLevelUIElementAttribute), CFEqual(top, focus.window),
      let frame = rectangle(read.attribute(element, kAXPositionAttribute), read.attribute(element, kAXSizeAttribute)),
      LiveSurface.visible(frame, in: window, surfaces: focus.surfaces),
      focus.hits(element, at: frame)
    else { return nil }
    let subrole = read.attribute(element, kAXSubroleAttribute) as? String
    guard subrole != kAXSecureTextFieldSubrole,
      let label = LiveControlPolicy.label(
        (read.attribute(element, kAXTitleAttribute) as? String).flatMap { $0.isEmpty ? nil : $0 }
          ?? read.attribute(element, kAXDescriptionAttribute) as? String),
      let name = browser ? LiveControlPolicy.chromeLabel(label) : label
    else { return nil }
    let allowed = LiveControlPolicy.permitsPress(
      bundle: focus.bundle, role: role, name: name, subrole: subrole,
      inToolbar: (focus.bundle == "com.apple.Preview" || focus.bundle == "com.apple.iCal") && focus.inToolbar(element))
    let enabled = read.attribute(element, kAXEnabledAttribute) as? Bool
    guard enabled != false else { return nil }
    var actions: CFArray?
    let canPress = allowed && enabled == true && !read.expired
      && AXUIElementCopyActionNames(element, &actions) == .success
      && (actions as? [String])?.contains(kAXPressAction) == true
    self.element = element
    self.identifier = read.attribute(element, kAXIdentifierAttribute) as? String
    guard !read.expired else { return nil }
    self.subrole = subrole
    self.target = LiveTarget(id: id, name: name, role: role, frame: frame, canPress: canPress)
  }
}

/// No AX reference leaves the driver. An attempted press consumes the entire
/// offer, including on timeout (the target app might already have acted).
struct LiveOffer<Handle> {
  private var entries: [String: (target: LiveTarget, handle: Handle)] = [:]

  mutating func insert(_ target: LiveTarget, _ handle: Handle) throws {
    guard entries[target.id] == nil else { throw LiveAccessError.changed }
    entries[target.id] = (target, handle)
  }

  func lookup(_ target: LiveTarget) -> Handle? {
    guard let entry = entries[target.id], entry.target == target else { return nil }
    return entry.handle
  }

  mutating func consume(_ target: LiveTarget) throws -> Handle {
    defer { entries.removeAll() }
    guard let handle = lookup(target) else { throw LiveAccessError.changed }
    guard target.canPress else { throw LiveAccessError.guidance }
    return handle
  }
}

final class LiveAccess {
  private var selected: (window: LiveWindow, focus: Focus)?
  private var offer = LiveOffer<Control>()
  private let bounded: Bool

  init() {
    // AX defaults to seconds per message. This limit applies only inside the
    // dedicated helper. Keep a slow target from holding the panel hostage.
    bounded = AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.06) == .success
  }

  static func windows() -> [LiveWindow] {
    guard readableDesktop() else { return [] }
    return LiveSurface.visible().compactMap { surface in
      guard surface.layer == 0, let app = trustedApp(surface.pid),
        let name = app.localizedName else { return nil }
      return LiveWindow(pid: surface.pid, id: surface.id, app: name, title: surface.title, frame: surface.frame)
    }
  }

  func clear() {
    selected = nil
    offer = LiveOffer()
  }

  func isFocused(_ window: LiveWindow) -> Bool {
    bounded && (try? Focus(window, budget: 0.20)) != nil
  }

  func focusedWindow(pid: pid_t, candidates: [LiveWindow]) -> LiveWindow? {
    guard bounded, candidates.contains(where: { $0.pid == pid }) else { return nil }
    return try? Focus(pid: pid, candidates: candidates, budget: 0.20).matched
  }

  // Only the user-facing window picker and Show action call this. Raising a
  // matching window is a request. The caller must verify the resulting focus.
  func raiseWindow(_ window: LiveWindow) {
    guard bounded, AXIsProcessTrusted(), readableDesktop(), trustedApp(window.pid) != nil else { return }
    let read = AXRead(until: ProcessInfo.processInfo.systemUptime + 0.20)
    let app = AXUIElementCreateApplication(window.pid)
    let surfaces = LiveSurface.visible()
    guard let windows = read.complete(app, kAXWindowsAttribute) else { return }
    let matches = windows.filter { candidate in
      guard let rect = rectangle(read.attribute(candidate, kAXPositionAttribute),
                                 read.attribute(candidate, kAXSizeAttribute)) else { return false }
      return LiveSurface.focused(window, frame: rect, in: surfaces)
    }
    guard matches.count == 1, let match = matches.first,
          read.attribute(match, kAXSubroleAttribute) as? String == kAXStandardWindowSubrole,
          read.attribute(match, kAXModalAttribute) as? Bool == false,
          read.clearWindow(match) != nil, !read.expired else { return }
    _ = AXUIElementPerformAction(match, kAXRaiseAction as CFString)
  }

  // An outline may go stale while an app is rendering. Keep interprocess AX
  // reads off the main run loop. This observation can only withdraw a mark.
  func checkOutline(_ target: LiveTarget, completion: @escaping (Bool) -> Void) {
    guard let selected, let control = offer.lookup(target),
          NSWorkspace.shared.frontmostApplication?.processIdentifier == selected.window.pid,
          LiveSurface.visible(target.frame, in: selected.window, surfaces: LiveSurface.visible())
    else { completion(false); return }
    let focus = selected.focus
    DispatchQueue.global(qos: .utility).async {
      let read = AXRead(until: ProcessInfo.processInfo.systemUptime + 0.15)
      let valid = read.related(focus.application, kAXFocusedWindowAttribute).map { CFEqual($0, focus.window) } == true
        && read.clearWindow(focus.window) != nil
        && rectangle(read.attribute(control.element, kAXPositionAttribute),
                     read.attribute(control.element, kAXSizeAttribute)) == target.frame
        && !read.expired
      DispatchQueue.main.async { completion(valid) }
    }
  }

  func scan(_ window: LiveWindow) throws -> [LiveTarget] {
    clear()
    guard bounded else { throw LiveAccessError.unavailable }
    let focus = try Focus(window, budget: 0.40)
    var next = LiveOffer<Control>()
    var targets: [LiveTarget] = []
    var pending = focus.direct.map { LiveScanEntry($0) }
    var visited = Set<AXUIElement>()
    var index = 0
    while index < pending.count, targets.count < 64, !focus.read.expired {
      let entry = pending[index]
      let element = entry.element
      index += 1
      guard visited.insert(element).inserted,
        let role = focus.read.attribute(element, kAXRoleAttribute) as? String else { continue }
      if LiveControlPolicy.blocksWindow(role) { throw LiveAccessError.changed }
      let browser = focus.bundle == LiveControlPolicy.chrome
      if LiveControlPolicy.descend(role, browser: browser) {
        entry.enqueue(focus.read.children(element), role: role, browser: browser, in: &pending, next: index)
      } else if let control = Control(element, role: role, window: window, focus: focus) {
        try next.insert(control.target, control)
        targets.append(control.target)
      }
    }
    guard !targets.isEmpty else { throw LiveAccessError.noControls }
    selected = (window, focus)
    offer = next
    return targets
  }

  private func current(_ control: Control) -> Bool {
    guard let selected, let fresh = try? Focus(selected.window, budget: 0.20),
      CFEqual(fresh.window, selected.focus.window), fresh.title == selected.focus.title,
      fresh.bundle == selected.focus.bundle,
      let role = fresh.read.attribute(control.element, kAXRoleAttribute) as? String,
      let live = Control(control.element, role: role, window: selected.window, focus: fresh, id: control.target.id),
      live.target == control.target, live.identifier == control.identifier, live.subrole == control.subrole,
      readableDesktop(), NSWorkspace.shared.frontmostApplication?.processIdentifier == selected.window.pid,
      fresh.read.attribute(fresh.application, kAXFrontmostAttribute) as? Bool == true,
      let currentWindow = fresh.read.related(fresh.application, kAXFocusedWindowAttribute),
      CFEqual(currentWindow, fresh.window), fresh.read.clearWindow(currentWindow) != nil,
      !fresh.read.expired
    else { return false }
    return true
  }

  func valid(_ target: LiveTarget) -> Bool {
    guard let control = offer.lookup(target), current(control) else {
      clear()
      return false
    }
    return true
  }

  func press(_ target: LiveTarget) throws {
    defer { clear() }
    let control = try offer.consume(target)
    guard current(control) else { throw LiveAccessError.changed }
    guard AXUIElementPerformAction(control.element, kAXPressAction as CFString) == .success
    else { throw LiveAccessError.uncertain }
  }
}
