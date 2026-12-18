import AppKit
import ApplicationServices
import Carbon.HIToolbox
import IOKit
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

/// Secure keyboard entry (`EnableSecureEventInput`) is one switch for the whole login session,
/// whichever app turned it on. Today's reading of it: who holds it, and what that allows.
///
/// The holder is the session's `kCGSSessionSecureInputPID`, read with the public
/// `CGSessionCopyCurrentDictionary` and, when that dictionary leaves it out, from the same session
/// entry under the IORegistry root's `IOConsoleUsers` (public IOKit calls, the source `ioreg`
/// prints). Neither key is documented, so a missing or unreadable one counts as unknown.
enum SecureInputHold: Equatable {
  case off
  /// The front app holds it, a secure field has focus, the holder is part of the front app, or the
  /// holder cannot be read or is not an ordinary app: nothing is read, captured or posted.
  case blocking
  /// A different ordinary app in the background holds it. Looks, window steps, opening apps,
  /// pointer clicks and scrolls in the front app, pointing and highlighting may run. Keys, text
  /// and paste never do: under secure input they can be routed to the holder. The holder's
  /// windows are never captured and its elements are never read.
  case background(pid: pid_t, name: String)

  /// Nothing is read or captured, and no pointer or window step runs.
  var blocksLook: Bool { self == .blocking }
  /// No key, text or paste may post.
  var blocksKeys: Bool { self != .off }
  /// The background holder, whose windows and elements are off limits while it holds.
  var holder: pid_t? {
    if case .background(let pid, _) = self { return pid }
    return nil
  }
  /// The holder's display name, or nil.
  var holderName: String? {
    if case .background(_, let name) = self, !name.isEmpty { return name }
    return nil
  }
  /// Reading or acting on `pid` is refused now.
  func blocks(_ pid: pid_t?) -> Bool {
    switch self {
    case .off: return false
    case .blocking: return true
    case .background(let holder, _): return pid == nil || pid == holder
    }
  }

  /// The holder as an app: an ordinary (Dock) app, its cleaned name, and whether it belongs to
  /// the front app (the same bundle, or a process inside it).
  struct App: Equatable {
    let regular: Bool
    let name: String
    let partOfFront: Bool
  }

  /// The system's keyboard focus as read now.
  enum Focus: Equatable {
    /// Nothing has keyboard focus, or the caller did not need it.
    case none
    case element(pid: pid_t, secure: Bool)
    /// A read that failed or timed out: it may hide a secure field or the holder's panel.
    case unknown
  }

  /// Which test in `decide` settled the answer. Logged, never used to decide.
  enum Branch: String, CaseIterable {
    case disabled
    case holderUnknown = "holder_unknown"
    case frontUnknown = "front_unknown"
    case holderIsFront = "holder_is_front"
    case holderGone = "holder_gone"
    case holderNotRegular = "holder_not_regular"
    case holderPartOfFront = "holder_part_of_front"
    case focusUnknown = "focus_unknown"
    case focusSecure = "focus_secure"
    case focusInHolder = "focus_in_holder"
    case background
  }

  /// The one rule, from facts read now.
  static func decide(enabled: Bool, holder: pid_t?, front: pid_t?, app: App?, focus: Focus) -> SecureInputHold {
    decideBranch(enabled: enabled, holder: holder, front: front, app: app, focus: focus).0
  }

  /// `decide` with the test that settled it. Pure.
  static func decideBranch(enabled: Bool, holder: pid_t?, front: pid_t?, app: App?,
                           focus: Focus) -> (SecureInputHold, Branch) {
    guard enabled else { return (.off, .disabled) }
    guard let holder, holder > 0 else { return (.blocking, .holderUnknown) }
    guard let front, front > 0 else { return (.blocking, .frontUnknown) }
    guard holder != front else { return (.blocking, .holderIsFront) }
    guard let app else { return (.blocking, .holderGone) }
    guard app.regular else { return (.blocking, .holderNotRegular) }
    guard !app.partOfFront else { return (.blocking, .holderPartOfFront) }
    // A secure field has focus, or the holder has keyboard focus (a panel that takes keys
    // without coming forward): this is the case secure input exists for. A focus that could not
    // be read may be either.
    switch focus {
    case .none: break
    case .unknown: return (.blocking, .focusUnknown)
    case .element(let pid, let secure):
      if secure { return (.blocking, .focusSecure) }
      if pid == holder { return (.blocking, .focusInHolder) }
    }
    return (.background(pid: holder, name: app.name), .background)
  }

  /// How the keyboard focus was read, for the `secure_hold` line: AX error codes, counts and
  /// fixed words only, never a role value, name or title.
  struct FocusTrace: Equatable {
    /// `system`: the system-wide element was read. `app` is not used yet. `none`: not read.
    var src = "none"
    /// The system-wide read's AXError, 0 for success; nil when not read.
    var sysErr: Int32?
    var sysMs: Double?
    /// Not read yet; always nil.
    var appErr: Int32?
    /// Where the walk ended: `window`, `app`, `secure` (a secure role or subrole),
    /// `role_err=<n>`, `subrole_err=<n>`, `parent_err=<n>`, `pid_err=<n>`, `focus_type` (not an
    /// element), `deadline` or `cap`; `-` when no walk ran.
    var walk = "-"
    /// Elements whose role was read.
    var walkLen = 0
    /// `front`, `holder`, `other` or `none`.
    var focusPidClass = "none"
  }

  /// Why one walk step counted as secure, in fixed words and codes. `roleWhy` and `subroleWhy`
  /// are the AXError numbers or `deadline`. Pure.
  static func walkWord(role: Read, roleWhy: String, subrole: Read, subroleWhy: String) -> String {
    guard case .value = role else { return roleWhy == "deadline" ? roleWhy : "role_err=\(roleWhy)" }
    if subrole == .failed { return subroleWhy == "deadline" ? subroleWhy : "subrole_err=\(subroleWhy)" }
    return "secure"
  }

  /// Whose element has keyboard focus, as a class word. Pure.
  static func pidClass(_ pid: pid_t?, front: pid_t?, holder: pid_t?) -> String {
    guard let pid, pid > 0 else { return "none" }
    if pid == front { return "front" }
    if pid == holder { return "holder" }
    return "other"
  }

  /// One `secure_hold` stderr line: pids, bundle ids, AX codes and fixed words, never a name,
  /// title or text.
  struct DecisionLog: Equatable {
    var hold: SecureInputHold
    var branch: Branch
    var holderPid: pid_t?
    /// `regular`, `accessory`, `prohibited`, `gone` or `unknown`.
    var holderClass = "unknown"
    var holderBundle: String?
    var frontPid: pid_t?
    var frontBundle: String?
    var trace: FocusTrace?
    /// No window list is read on this path yet; always nil.
    var holderOnscreen: Int?
    var otherPanels: Int?
    var ms = 0

    struct Key: Equatable {
      let decision: String
      let branch: Branch
      let holderPid: pid_t?
      let frontPid: pid_t?
      let sysErr: Int32?
      let walk: String?
    }

    var decision: String {
      switch hold {
      case .off: return "off"
      case .blocking: return "blocking"
      case .background: return "background"
      }
    }

    var key: Key {
      Key(decision: decision, branch: branch, holderPid: holderPid, frontPid: frontPid, sysErr: trace?.sysErr,
          walk: trace?.walk)
    }

    /// A bundle id as written: only `A-Z a-z 0-9 . - _`, at most 255 characters, else `-`.
    /// The walk's words also allow `=`.
    static func token(_ raw: String?, extra: String = "") -> String {
      guard let raw, !raw.isEmpty, raw.utf8.count <= 255, raw.unicodeScalars.allSatisfy({ scalar in
        (scalar.isASCII && CharacterSet.alphanumerics.contains(scalar)) || ".-_".unicodeScalars.contains(scalar)
          || extra.unicodeScalars.contains(scalar)
      }) else { return "-" }
      return raw
    }

    var line: String {
      func number<T: BinaryInteger>(_ value: T?) -> String { value.map { String($0) } ?? "-" }
      let walk = Self.token(trace?.walk, extra: "=")
      return "secure_hold decision=\(decision) branch=\(branch.rawValue) holder_pid=\(number(holderPid)) "
        + "holder_class=\(Self.token(holderClass)) holder_bundle=\(Self.token(holderBundle)) "
        + "front_pid=\(number(frontPid)) front_bundle=\(Self.token(frontBundle)) "
        + "focus_src=\(Self.token(trace?.src ?? "none")) sys_err=\(number(trace?.sysErr)) "
        + "sys_ms=\(trace?.sysMs.map { String(format: "%.1f", $0) } ?? "-") app_err=\(number(trace?.appErr)) "
        + "walk=\(walk) walk_len=\(trace.map { String($0.walkLen) } ?? "-") "
        + "holder_onscreen=\(number(holderOnscreen)) other_panels=\(number(otherPanels)) ms=\(ms)"
    }

    /// Whether a line with `key` is written now: only when it differs from the last line written,
    /// and at most one line a second. Pure.
    static func shouldWrite(_ key: Key, last: Key?, lastAt: TimeInterval?, now: TimeInterval) -> Bool {
      guard key != last else { return false }
      guard let lastAt else { return true }
      return now - lastAt >= 1
    }
  }

  private static let logLock = NSLock()
  private static var logged: DecisionLog.Key?
  private static var loggedAt: TimeInterval?

  private static func write(_ log: DecisionLog) {
    let now = ProcessInfo.processInfo.systemUptime
    logLock.lock()
    let write = DecisionLog.shouldWrite(log.key, last: logged, lastAt: loggedAt, now: now)
    if write {
      logged = log.key
      loggedAt = now
    }
    logLock.unlock()
    if write { fputs(log.line + "\n", stderr) }
  }

  /// Whether `holder` owns the window that takes a pointer event at `point`. Front to back,
  /// skipping `helper`'s own windows: a holder window at any layer counts, and the first other
  /// layer 0 window holding the point ends the search unless it is fully transparent (an
  /// invisible window may let the event through to the holder below). Rows without a readable
  /// owner or bounds are skipped. Pure.
  static func holderAt(_ rows: [[String: Any]], point: CGPoint, holder: pid_t, helper: pid_t) -> Bool {
    for row in rows {
      guard let pid = (row[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value, pid != helper,
            let bounds = row[kCGWindowBounds as String] as? NSDictionary,
            let rect = CGRect(dictionaryRepresentation: bounds), rect.contains(point) else { continue }
      if pid == holder { return true }
      let alpha = (row[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1
      if (row[kCGWindowLayer as String] as? NSNumber)?.intValue == 0, alpha > 0 { return false }
    }
    return false
  }

  /// `holderAt` on the window server's list now; an unreadable list counts as the holder.
  static func holderOwns(_ point: CGPoint, holder: pid_t) -> Bool {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
      as? [[String: Any]] else { return true }
    return holderAt(rows, point: point, holder: holder, helper: getpid())
  }

  /// Who holds secure input and which app is in front, read cheaply: one call while secure input
  /// is off, the session dictionary and the front pid while it is on. No window list.
  struct Holding: Equatable {
    let enabled: Bool
    let holder: pid_t?
    let front: pid_t?

    static func now() -> Holding {
      guard IsSecureEventInputEnabled() else { return Holding(enabled: false, holder: nil, front: nil) }
      return Holding(enabled: true, holder: holderNow(),
                     front: NSWorkspace.shared.frontmostApplication?.processIdentifier)
    }
  }

  /// Read just before a pointer button goes down or a wheel step posts, outside the input
  /// ledger's lock, so it makes no Accessibility read and never holds up a stop: the holder and
  /// the front app are read again and the window at `point` must not be the holder's. The
  /// keyboard focus was read just before. The answer holds only while `Holding.now()` still
  /// equals the returned `holding`; the ledger compares that under its lock before posting.
  static func pointerCheck(at point: CGPoint) -> (blocked: Bool, holding: Holding) {
    let holding = Holding.now()
    guard holding.enabled else { return (false, holding) }
    let hold = read(focus: false)
    switch hold {
    // Switched off while it was read: the comparison under the lock decides.
    case .off: return (false, holding)
    case .blocking: return (true, holding)
    case .background(let holder, _):
      // The holder read with the window list must be the one compared later.
      return (holder != holding.holder || holderOwns(point, holder: holder), holding)
    }
  }

  /// Whether a pointer check read with `before` still stands now. Pure.
  static func pointerCheckStands(before: Holding, now: Holding) -> Bool { before == now }

  static let holderKey = "kCGSSessionSecureInputPID"

  /// The holder from the current session dictionary, else from the `IOConsoleUsers` entry of the
  /// same session (same audit session, or same user on the console when no audit id is given).
  static func holderPid(session: [String: Any]?, consoleUsers: [[String: Any]]?) -> pid_t? {
    func pid(_ entry: [String: Any]) -> pid_t? {
      guard let number = entry[holderKey] as? NSNumber, number.int64Value > 0,
            number.int64Value <= Int64(Int32.max) else { return nil }
      return pid_t(number.int64Value)
    }
    if let session, let found = pid(session) { return found }
    let audit = (session?["kCGSSessionAuditIDKey"] as? NSNumber)?.int64Value
    let user = (session?["kCGSSessionUserIDKey"] as? NSNumber)?.int64Value ?? Int64(getuid())
    let entries = (consoleUsers ?? []).filter { entry in
      if let audit, let id = (entry["kCGSSessionAuditIDKey"] as? NSNumber)?.int64Value { return id == audit }
      return (entry["kCGSSessionUserIDKey"] as? NSNumber)?.int64Value == user
        && (entry["kCGSSessionOnConsoleKey"] as? NSNumber)?.boolValue == true
    }
    // Two matching sessions that disagree are unknown.
    let pids = Set(entries.compactMap(pid))
    return pids.count == 1 ? pids.first : nil
  }

  /// A name for one spoken line that passes the wire's `label(x, 100)`: control and format
  /// characters dropped, line and paragraph separators and other breaks become one space, runs of
  /// spaces collapse, and at most 60 UTF-16 units, cut between whole characters.
  static func cleanName(_ raw: String?) -> String {
    var scalars = String.UnicodeScalarView()
    var space = true
    for scalar in (raw ?? "").unicodeScalars {
      switch scalar.properties.generalCategory {
      case .control, .format, .surrogate, .privateUse, .unassigned: continue
      case .lineSeparator, .paragraphSeparator:
        if !space { scalars.append(" ") }
        space = true
        continue
      default: break
      }
      if scalar.properties.isWhitespace {
        if !space { scalars.append(" ") }
        space = true
        continue
      }
      scalars.append(scalar)
      space = false
    }
    let text = String(scalars).trimmingCharacters(in: .whitespaces)
    var count = 0
    var result = ""
    for character in text {
      let size = String(character).utf16.count
      if count + size > 60 { break }
      count += size
      result.append(character)
    }
    return result.trimmingCharacters(in: .whitespaces)
  }

  /// Whether `path` (an executable or bundle) is the front app's bundle or inside it.
  static func inside(_ path: String?, bundle: String?) -> Bool {
    guard let path, let bundle, !bundle.isEmpty else { return false }
    let root = bundle.hasSuffix("/") ? bundle : bundle + "/"
    return path == bundle || path.hasPrefix(root)
  }

  /// The outermost `.app` around `path`, lower case, or nil.
  static func outerApp(_ path: String?) -> String? {
    guard let path else { return nil }
    let parts = URL(fileURLWithPath: path).standardizedFileURL.pathComponents
    guard let index = parts.firstIndex(where: { $0.lowercased().hasSuffix(".app") }) else { return nil }
    return NSString.path(withComponents: Array(parts[...index])).lowercased()
  }

  /// Whether the holder belongs to the front app, read both ways so the answer only ever refuses
  /// more: the same bundle id in any case, either one inside the other's bundle, or both inside
  /// the same outermost app. Paths are a bundle then an executable. Pure.
  static func partOfFront(holderBundleID: String?, holderPaths: [String?], frontBundleID: String?,
                          frontPaths: [String?]) -> Bool {
    if let holderID = holderBundleID?.lowercased(), let frontID = frontBundleID?.lowercased(), !holderID.isEmpty,
       holderID == frontID { return true }
    let holder = holderPaths.compactMap { $0?.lowercased() }
    let front = frontPaths.compactMap { $0?.lowercased() }
    let holderBundle = holderPaths.first.flatMap { $0?.lowercased() }
    let frontBundle = frontPaths.first.flatMap { $0?.lowercased() }
    if holder.contains(where: { inside($0, bundle: frontBundle) }) { return true }
    if front.contains(where: { inside($0, bundle: holderBundle) }) { return true }
    let holderOuter = Set(holder.compactMap(outerApp))
    return front.contains { outerApp($0).map(holderOuter.contains) ?? false }
  }

  /// Whether one element's facts name a secure field, as `LiveElements.isSecure` reads them. Pure.
  static func secureFacts(role: String, subrole: String?) -> Bool {
    subrole == kAXSecureTextFieldSubrole || role.range(of: "secure", options: .caseInsensitive) != nil
      || subrole?.range(of: "secure", options: .caseInsensitive) != nil
  }

  /// One attribute as read: a string, known absent, or unreadable.
  enum Read: Equatable {
    case value(String)
    case absent
    case failed
  }

  /// Whether one element on the focus path counts as secure: a secure role or subrole, or a role
  /// or subrole that could not be read. Pure.
  static func secureStep(role: Read, subrole: Read) -> Bool {
    guard case .value(let role) = role else { return true }
    switch subrole {
    case .failed: return true
    case .absent: return secureFacts(role: role, subrole: nil)
    case .value(let value): return secureFacts(role: role, subrole: value)
    }
  }

  /// The holder's pid while secure input is on, or nil when it is off or unknown.
  static func holderNow() -> pid_t? {
    guard IsSecureEventInputEnabled() else { return nil }
    let session = CGSessionCopyCurrentDictionary() as? [String: Any]
    var users: [[String: Any]]?
    if session?[holderKey] == nil {
      let root = IORegistryGetRootEntry(kIOMainPortDefault)
      if root != 0 {
        users = IORegistryEntryCreateCFProperty(root, "IOConsoleUsers" as CFString, kCFAllocatorDefault, 0)?
          .takeRetainedValue() as? [[String: Any]]
        IOObjectRelease(root)
      }
    }
    return holderPid(session: session, consoleUsers: users)
  }

  /// Read now. Off costs one call; the rest is read only while secure input is on.
  static func now() -> SecureInputHold { read(focus: true) }

  private static func read(focus readFocus: Bool) -> SecureInputHold {
    guard IsSecureEventInputEnabled() else {
      write(DecisionLog(hold: .off, branch: .disabled))
      return .off
    }
    let started = ProcessInfo.processInfo.systemUptime
    let holder = holderNow()
    let front = NSWorkspace.shared.frontmostApplication
    let running = holder.flatMap { NSRunningApplication(processIdentifier: $0) }
    let app = running.flatMap { running -> App? in
      guard !running.isTerminated else { return nil }
      let part = partOfFront(
        holderBundleID: running.bundleIdentifier,
        holderPaths: [running.bundleURL?.standardizedFileURL.path, running.executableURL?.standardizedFileURL.path],
        frontBundleID: front?.bundleIdentifier,
        frontPaths: [front?.bundleURL?.standardizedFileURL.path, front?.executableURL?.standardizedFileURL.path])
      return App(regular: running.activationPolicy == .regular, name: cleanName(running.localizedName),
                 partOfFront: part)
    }
    // Only needed when everything else allows the background case.
    var focus = Focus.none
    var trace: FocusTrace?
    if readFocus, let holder, let pid = front?.processIdentifier, holder != pid, app?.regular == true,
       app?.partOfFront == false {
      (focus, trace) = focusNow(front: pid, holder: holder)
    }
    // Read once more: it may have switched off while the rest was read.
    let decided = IsSecureEventInputEnabled()
      ? decideBranch(enabled: true, holder: holder, front: front?.processIdentifier, app: app, focus: focus)
      : (SecureInputHold.off, Branch.disabled)
    let holderClass: String
    if holder == nil {
      holderClass = "unknown"
    } else if let running, !running.isTerminated {
      switch running.activationPolicy {
      case .regular: holderClass = "regular"
      case .accessory: holderClass = "accessory"
      case .prohibited: holderClass = "prohibited"
      @unknown default: holderClass = "unknown"
      }
    } else {
      holderClass = "gone"
    }
    write(DecisionLog(
      hold: decided.0, branch: decided.1, holderPid: holder, holderClass: holderClass,
      holderBundle: running?.bundleIdentifier, frontPid: front?.processIdentifier, frontBundle: front?.bundleIdentifier,
      trace: trace, ms: Int(((ProcessInfo.processInfo.systemUptime - started) * 1000).rounded())))
    return decided.0
  }

  /// The system's keyboard focus: its process and whether it is a secure field or inside one.
  /// Only "no value" counts as no focus; any other failed read is unknown. The focused element and
  /// every ancestor to its window are read (role and subrole, as `LiveElements.isSecure` and
  /// `insideSecure` read them), within 0.3 s in all; a path that cannot be read to the end counts
  /// as secure. The trace records how, in codes only; `front` and `holder` only class its pid.
  private static func focusNow(front: pid_t, holder: pid_t) -> (Focus, FocusTrace) {
    var trace = FocusTrace(src: "system")
    let until = ProcessInfo.processInfo.systemUptime + 0.3
    let system = AXUIElementCreateSystemWide()
    _ = AXUIElementSetMessagingTimeout(system, 0.1)
    var value: CFTypeRef?
    let asked = ProcessInfo.processInfo.systemUptime
    let found = AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &value)
    trace.sysMs = (ProcessInfo.processInfo.systemUptime - asked) * 1000
    trace.sysErr = found.rawValue
    if found == .noValue { return (.none, trace) }
    guard found == .success, let value, CFGetTypeID(value) == AXUIElementGetTypeID() else {
      if found == .success { trace.walk = "focus_type" }
      return (.unknown, trace)
    }
    let element = value as! AXUIElement
    _ = AXUIElementSetMessagingTimeout(element, 0.1)
    var pid: pid_t = 0
    let pidError = AXUIElementGetPid(element, &pid)
    guard pidError == .success, pid > 0 else {
      trace.walk = "pid_err=\(pidError.rawValue)"
      return (.unknown, trace)
    }
    trace.focusPidClass = pidClass(pid, front: front, holder: holder)
    func string(_ item: AXUIElement, _ key: String) -> (Read, String) {
      guard ProcessInfo.processInfo.systemUptime < until else { return (.failed, "deadline") }
      var raw: CFTypeRef?
      let error = AXUIElementCopyAttributeValue(item, key as CFString, &raw)
      if error == .noValue || error == .attributeUnsupported { return (.absent, String(error.rawValue)) }
      guard error == .success, let text = raw as? String else { return (.failed, String(error.rawValue)) }
      return (.value(text), "0")
    }
    var item = element
    for _ in 0..<64 {
      _ = AXUIElementSetMessagingTimeout(item, 0.1)
      let (role, roleWhy) = string(item, kAXRoleAttribute)
      let (subrole, subroleWhy) = string(item, kAXSubroleAttribute)
      trace.walkLen += 1
      if secureStep(role: role, subrole: subrole) {
        trace.walk = walkWord(role: role, roleWhy: roleWhy, subrole: subrole, subroleWhy: subroleWhy)
        return (.element(pid: pid, secure: true), trace)
      }
      if role == .value(kAXWindowRole as String) || role == .value(kAXApplicationRole as String) {
        trace.walk = role == .value(kAXWindowRole as String) ? "window" : "app"
        return (.element(pid: pid, secure: false), trace)
      }
      guard ProcessInfo.processInfo.systemUptime < until else {
        trace.walk = "deadline"
        break
      }
      var parent: CFTypeRef?
      let parentError = AXUIElementCopyAttributeValue(item, kAXParentAttribute as CFString, &parent)
      guard parentError == .success, let parent, CFGetTypeID(parent) == AXUIElementGetTypeID() else {
        trace.walk = "parent_err=\(parentError.rawValue)"
        break
      }
      item = parent as! AXUIElement
    }
    if trace.walk == "-" { trace.walk = "cap" }
    // The path to the window could not be read to the end: it may hide a secure field.
    return (.element(pid: pid, secure: true), trace)
  }
}

/// `pid`: the app about to be read or acted on; nil for the whole desktop. With a background
/// holder the desktop stays readable, but the holder itself never is.
private func readableDesktop(_ pid: pid_t? = nil) -> Bool {
  let hold = SecureInputHold.now()
  guard !hold.blocksLook, pid.map({ !hold.blocks($0) }) ?? true,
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
    guard readableDesktop(pid) else { throw LiveAccessError.unavailable }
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
    let hold = SecureInputHold.now()
    return LiveSurface.visible().compactMap { surface in
      guard surface.layer == 0, !hold.blocks(surface.pid), let app = trustedApp(surface.pid),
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
    guard bounded, AXIsProcessTrusted(), readableDesktop(window.pid), trustedApp(window.pid) != nil else { return }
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
      readableDesktop(selected.window.pid), NSWorkspace.shared.frontmostApplication?.processIdentifier == selected.window.pid,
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
