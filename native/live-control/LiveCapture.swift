import AppKit
import Carbon.HIToolbox
import CoreMedia
import Darwin
import ImageIO
import ScreenCaptureKit
import VideoToolbox

/// Bundle ids the agent never captures or acts in. Mirrors the denylist section of
/// packages/shared/src/liveAgent/fixtures.json, which safetyRules.ts also equals; AgentTests compares.
enum AgentPolicy {
  static let denylist: Set<String> = [
    "com.1password.1password", "com.agilebits.onepassword7", "com.agilebits.onepassword-osx",
    "com.bitwarden.desktop", "com.lastpass.lastpass", "com.dashlane.dashlane", "com.dashlane.dashlanephonefinal",
    "org.keepassxc.keepassxc", "com.apple.keychainaccess", "com.apple.passwords", "com.apple.systempreferences",
    "com.apple.settings", "com.apple.securityagent",
  ]
  static let terminals: Set<String> = [
    "com.apple.terminal", "com.googlecode.iterm2", "dev.warp.warp-stable", "dev.warp.warp",
    "dev.warp.warp-preview", "net.kovidgoyal.kitty", "org.alacritty", "io.alacritty", "com.mitchellh.ghostty",
    "com.github.wez.wezterm", "co.zeit.hyper",
  ]
  static let persiPrefixes = ["com.specweave.studio", "com.specweave.SpecWeaveStudio"]
  /// App names `open` never launches (DENYLIST_APP_NAMES and TERMINAL_APP_NAMES), lower case.
  static let deniedNames: Set<String> = [
    "1password", "1password 7", "bitwarden", "lastpass", "dashlane", "keepassxc", "keychain access", "passwords",
    "system settings", "system preferences",
  ]
  static let terminalNames: Set<String> = [
    "terminal", "iterm", "iterm2", "warp", "kitty", "alacritty", "ghostty", "wezterm", "hyper",
  ]

  /// An app name as `open` wrote it: no quotes, folder path, `.app` or extra spaces; lower case.
  static func appName(_ raw: String) -> String {
    let opening = CharacterSet(charactersIn: "\"'\u{201c}\u{2018}")
    let closing = CharacterSet(charactersIn: "\"'\u{201d}\u{2019}")
    var name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    while let first = name.unicodeScalars.first, opening.contains(first) { name.removeFirst() }
    while let last = name.unicodeScalars.last, closing.contains(last) { name.removeLast() }
    while name.hasSuffix("/") { name.removeLast() }
    name = name.split(separator: "/", omittingEmptySubsequences: false).last.map(String.init) ?? name
    if name.lowercased().hasSuffix(".app") { name.removeLast(4) }
    return name.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
  }

  static func isDeniedName(_ raw: String) -> Bool {
    let name = appName(raw)
    // As /^persi\b/: "persi" then the end or a character outside [A-Za-z0-9_].
    let persiName = name.hasPrefix("persi") && name.unicodeScalars.dropFirst(5).first.map { next in
      !(next.isASCII && (CharacterSet.alphanumerics.contains(next) || next == "_"))
    } ?? true
    return deniedNames.contains(name) || terminalNames.contains(name) || denylist.contains(name)
      || terminals.contains(name) || persiName || persiPrefixes.contains { name.hasPrefix($0.lowercased()) }
  }

  static func isPersi(_ id: String) -> Bool {
    let lower = id.lowercased()
    return persiPrefixes.contains { prefix in
      let p = prefix.lowercased()
      return lower == p || lower.hasPrefix(p + ".")
    }
  }

  static func isDenied(_ id: String) -> Bool { denylist.contains(id.lowercased()) || isPersi(id) }
  static func isTerminal(_ id: String) -> Bool { terminals.contains(id.lowercased()) }

  /// Editors with an integrated terminal (TERMINAL_HOST_BUNDLE_IDS), lower case.
  static let terminalHosts: Set<String> = [
    "com.microsoft.vscode", "com.microsoft.vscodeinsiders", "com.vscodium", "com.todesktop.230313mzl4w4u92",
    "com.exafunction.windsurf",
  ]

  static func isTerminalHost(_ id: String) -> Bool { terminalHosts.contains(id.lowercased()) }

  /// VS Code and its builds where `labels` may read test runs (TEST_HOST_BUNDLE_IDS), lower case.
  static let testHosts: Set<String> = ["com.microsoft.vscode", "com.microsoft.vscodeinsiders", "com.vscodium"]

  static func isTestHost(_ id: String) -> Bool { testHosts.contains(id.lowercased()) }

  /// An integrated terminal by role or by name, as safetyRules.ts `isTerminalFocus` reads it.
  static func isTerminalElement(role: String, name: String) -> Bool {
    role.range(of: "terminal", options: .caseInsensitive) != nil
      || name.range(of: #"\bterminal\b"#, options: [.regularExpression, .caseInsensitive]) != nil
  }
}

/// This value comes from a grant. It never falls back to a wider share on a parse or lookup error.
enum AgentShareRequest: Equatable {
  case screen
  case app(bundleId: String, name: String, path: String)

  static func read(_ value: Any?) -> Self? {
    guard let row = value as? AgentJSONObject, let kind = row["kind"] as? String else { return nil }
    if kind == "screen" { return AgentJSON.keys(row, ["kind"]) ? .screen : nil }
    guard kind == "app", AgentJSON.keys(row, ["kind", "bundleId", "name", "path"]),
          let id = AgentJSON.label(row["bundleId"], 255),
          id.range(of: #"^[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9][A-Za-z0-9-]*)+$"#, options: .regularExpression) != nil,
          !AgentPolicy.isDenied(id),
          let name = AgentJSON.label(row["name"], 200),
          let path = AgentJSON.label(row["path"], 1024), path.utf8.count <= 1024,
          path.hasPrefix("/"), path.hasSuffix(".app"),
          !["//", "/./", "/../", "/AppTranslocation/"].contains(where: path.contains) else { return nil }
    return .app(bundleId: id, name: name, path: path)
  }

  var json: AgentJSONObject {
    switch self {
    case .screen: return ["kind": "screen"]
    case .app(let id, let name, let path): return ["kind": "app", "bundleId": id, "name": name, "path": path]
    }
  }
}

/// The bundle name is display text, never proof of identity. Pin both the on-disk bundle and id.
struct AgentShare: Equatable {
  let bundleID: String
  let url: URL
  let name: String

  init?(_ request: AgentShareRequest, host: URL? = AgentExclusions.host,
        bundleID read: (URL) -> String? = AgentExclusions.defaultBundleID) {
    guard case .app(let id, let name, let path) = request, AgentShareRequest.read(request.json) != nil else { return nil }
    let url = URL(fileURLWithPath: path, isDirectory: true).resolvingSymlinksInPath()
    guard url.path.hasSuffix(".app"), !url.path.contains("/AppTranslocation/"),
          read(url)?.lowercased() == id.lowercased(),
          !AgentExclusions.isHostApp(bundle: id, url: url, host: host?.resolvingSymlinksInPath()),
          !AgentExclusions.isProtected(bundle: id, url: url, bundleID: read) else { return nil }
    self.bundleID = id.lowercased()
    self.name = name
    self.url = url
  }

  func matches(id: String?, url: URL?) -> Bool {
    id?.lowercased() == bundleID && url?.resolvingSymlinksInPath().path == self.url.path
  }

  func admits(_ app: NSRunningApplication?) -> Bool {
    guard let app, !app.isTerminated, app.activationPolicy == .regular,
          matches(id: app.bundleIdentifier, url: app.bundleURL) else { return false }
    return !AgentExclusions.isProtected(app)
  }

  func admits(pid: pid_t) -> Bool { admits(NSRunningApplication(processIdentifier: pid)) }

  func visibleOwner() -> pid_t? { AgentYieldRules.windowOrder().first(where: admits(pid:)) }

  /// Local picker only. This invocation never creates a stream, walks Accessibility or returns window titles.
  static func shareableApps() -> [AgentJSONObject] {
    var result = [AgentJSONObject]()
    var seen = Set<String>()
    let exclusions = AgentExclusions.current()
    for pid in AgentYieldRules.windowOrder() {
      guard let app = NSRunningApplication(processIdentifier: pid), !exclusions.pids.contains(pid),
            let id = app.bundleIdentifier, let path = app.bundleURL?.path, let name = app.localizedName,
            let share = AgentShare(.app(bundleId: id, name: name, path: path)), share.admits(app),
            seen.insert(share.url.path).inserted else { continue }
      result.append(["bundleId": id, "name": name, "path": path])
      if result.count == 30 { break }
    }
    return result
  }

  /// A chord that leaves the shared app or reaches system UI: another app, Spotlight, Paste, hide
  /// or quit, another Space, the Dock, the menu bar or status menus, another app's window, Show
  /// Desktop, VoiceOver or a screenshot. The `oneAppChords` rows in fixtures.json hold both sides.
  static func leavesApp(_ keys: [String]) -> Bool {
    let set = Set(keys)
    if set.contains("fn") || set.contains("f11") { return true }
    if set.contains("ctrl") && !set.isDisjoint(with: ["left", "right", "up", "down", "space", "f2", "f3", "f4", "f8",
                                                      "1", "2", "3", "4", "5", "6", "7", "8", "9"]) { return true }
    guard set.contains("cmd") else { return false }
    if !set.isDisjoint(with: ["v", "tab", "space", "q", "h", "f3", "f5"]) { return true }
    if set.contains("alt") && !set.isDisjoint(with: ["escape", "d"]) { return true }
    // A US layout types these with shift: cmd+shift+3, 4, 5 or 6.
    if !set.isDisjoint(with: ["#", "$", "%", "^"]) { return true }
    return set.contains("shift") && !set.isDisjoint(with: ["3", "4", "5", "6"])
  }

  /// The same rule on the stroke a chord resolves to on the current layout. System shortcuts sit
  /// on key positions, so this holds on any layout: a shifted symbol on the digit row with cmd and
  /// shift is a screenshot, a digit position with ctrl a Space switch. Letter shortcuts (paste,
  /// hide, quit) follow the typed character, which `leavesApp` checks by name.
  static func leaves(_ stroke: AgentKeys.Stroke) -> Bool {
    let flags = stroke.flags, code = stroke.code
    if flags.contains(.maskSecondaryFn) || code == 103 { return true }
    // Arrows, space, f2, f3, f4, f8, and the digit row 1 to 9.
    let ctrlCodes: Set<CGKeyCode> = [123, 124, 125, 126, 49, 120, 99, 118, 100, 18, 19, 20, 21, 23, 22, 26, 28, 25]
    if flags.contains(.maskControl) && ctrlCodes.contains(code) { return true }
    guard flags.contains(.maskCommand) else { return false }
    // Tab, space, f3, f5; with alt Esc (Force Quit) and d (Dock); with shift 3, 4, 5, 6.
    if [48, 49, 99, 96].contains(code) { return true }
    if flags.contains(.maskAlternate) && [53, 2].contains(code) { return true }
    return flags.contains(.maskShift) && [20, 21, 23, 22].contains(code)
  }

  /// No Launch Services, cross-app placement, paste or system switching in a restricted session.
  static func permits(_ command: AgentCommand) -> Bool {
    switch command {
    case .open, .visit, .openFile, .openFolder, .place: return false
    case .arrange(let layout, let names): return layout != .pair && names.isEmpty
    // A chord's second key can leave the app too.
    case .press(let keys, let then): return !leavesApp(keys) && !(then.map { leavesApp($0.keys) } ?? false)
    case .click, .move, .type, .scroll, .wait, .draw, .drag, .window, .pressElement, .typeElement, .focusElement:
      return true
    }
  }

  /// Quartz points are top-left relative. Clip in whole pixels *inside* the window, also on Retina.
  static func masked(_ image: CGImage, map: AgentDisplayMap, bounds: [CGRect]) -> CGImage? {
    let width = image.width, height = image.height
    let area = CGRect(x: 0, y: 0, width: width, height: height)
    let clips = bounds.compactMap { box -> CGRect? in
      let r = map.frame(fromQuartz: box).intersection(area)
      guard !r.isEmpty, floor(r.maxX) > ceil(r.minX), floor(r.maxY) > ceil(r.minY) else { return nil }
      return CGRect(x: ceil(r.minX), y: CGFloat(height) - floor(r.maxY),
                    width: floor(r.maxX) - ceil(r.minX), height: floor(r.maxY) - ceil(r.minY))
    }
    guard !clips.isEmpty, let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
      bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { return nil }
    context.setFillColor(CGColor(gray: 0, alpha: 1))
    context.fill(area)
    context.setShouldAntialias(false)
    context.clip(to: clips)
    context.draw(image, in: area)
    return context.makeImage()
  }
}

/// The host app family (this helper, its parent and every process inside the parent's app
/// bundle) and every running protected app. The capture filter opts in only processes that were
/// none of these when it was built, so a process that starts later is absent from every picture.
/// The filter is rebuilt only when a process it included is excluded now (a reused pid).
struct AgentExclusions: Equatable {
  var pids: Set<pid_t>
  let hostRoot: String?
  /// Bundles of running protected apps: any process inside one (a login item, a browser helper)
  /// is excluded with it, whatever its own bundle id.
  var deniedRoots: Set<String> = []
  /// A background secure-input holder and every process of its app (a helper, a login item, a
  /// process with its bundle id in any case), excluded only while it holds. Also in `pids`.
  var heldPids: Set<pid_t> = []
  /// The holder's outermost app bundle: a process of it that starts later is excluded too.
  var heldRoots: Set<String> = []
  var share: AgentShare?
  var shared: Set<pid_t>?

  static let host: URL? = hostAppURL(executable: executablePath(getppid()))

  static func executablePath(_ pid: pid_t) -> String? {
    var buffer = [CChar](repeating: 0, count: 4096)
    guard proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 else { return nil }
    return String(cString: buffer)
  }

  /// The outermost `.app` that contains the executable, so a helper app inside it maps to its host.
  static func hostAppURL(executable: String?) -> URL? {
    guard let executable else { return nil }
    let parts = URL(fileURLWithPath: executable).standardizedFileURL.pathComponents
    guard let index = parts.firstIndex(where: { $0.hasSuffix(".app") }) else { return nil }
    return URL(fileURLWithPath: NSString.path(withComponents: Array(parts[...index])), isDirectory: true)
  }

  static func current(share: AgentShare? = nil) -> AgentExclusions {
    let apps = NSWorkspace.shared.runningApplications.map { app in
      (pid: app.processIdentifier, bundle: app.bundleIdentifier ?? "",
       path: app.bundleURL?.standardizedFileURL.path ?? app.executableURL?.standardizedFileURL.path)
    }
    var exclusions = make(apps: apps, own: [getpid(), getppid()], root: host?.standardizedFileURL.path, share: share)
    // An app in the background holding secure input is excluded like a protected app while it
    // holds it. The front app holding it withholds every frame instead.
    if let holder = SecureInputHold.holderNow(),
       holder != NSWorkspace.shared.frontmostApplication?.processIdentifier {
      let running = NSRunningApplication(processIdentifier: holder)
      exclusions = exclusions.holding(holder, bundle: running?.bundleIdentifier,
                                      path: running?.bundleURL?.standardizedFileURL.path ?? executablePath(holder),
                                      apps: apps)
    }
    return exclusions
  }

  func adding(_ pid: pid_t) -> AgentExclusions {
    var next = self
    next.pids.insert(pid)
    if !pids.contains(pid) { next.heldPids.insert(pid) }
    return next
  }

  /// A background holder excluded with its whole app: every running process inside its
  /// outermost app bundle or with its bundle id (any case), and later ones by that bundle. Pure.
  func holding(_ holder: pid_t, bundle: String?, path: String?,
               apps: [(pid: pid_t, bundle: String, path: String?)]) -> AgentExclusions {
    var next = adding(holder)
    let root = Self.hostAppURL(executable: path)?.standardizedFileURL.path
    if let root { next.heldRoots.insert(root) }
    let id = bundle?.lowercased() ?? ""
    for app in apps where (!id.isEmpty && app.bundle.lowercased() == id)
      || Self.insideAnyCase(app.path, root) {
      next = next.adding(app.pid)
    }
    return next
  }

  /// The permanent exclusions only: what stays excluded after a holder lets go.
  var withoutHeld: AgentExclusions {
    AgentExclusions(pids: pids.subtracting(heldPids), hostRoot: hostRoot, deniedRoots: deniedRoots, share: share, shared: shared)
  }

  static func insideAnyCase(_ path: String?, _ root: String?) -> Bool {
    inside(path?.lowercased(), root?.lowercased())
  }

  static func make(apps: [(pid: pid_t, bundle: String, path: String?)], own: Set<pid_t>, root: String?, share: AgentShare? = nil,
                   bundleID: (URL) -> String? = defaultBundleID) -> AgentExclusions {
    // A helper inside a protected bundle (a login item with its own id) is protected even while
    // the main app is not running; its outer bundle is a denied root too.
    let denied = Set(apps.compactMap { app -> String? in
      if AgentPolicy.isDenied(app.bundle) { return app.path }
      guard insideProtectedBundle(app.path, bundleID: bundleID) else { return nil }
      return hostAppURL(executable: app.path)?.standardizedFileURL.path
    })
    var pids = own
    for app in apps where inside(app.path, root) || AgentPolicy.isDenied(app.bundle)
      || denied.contains(where: { inside(app.path, $0) }) {
      pids.insert(app.pid)
    }
    let shared = share.map { selected in
      Set(apps.compactMap { app -> pid_t? in
        guard !pids.contains(app.pid), app.bundle.lowercased() == selected.bundleID, let path = app.path,
              selected.matches(id: app.bundle, url: URL(fileURLWithPath: path)) else { return nil }
        return app.pid
      })
    }
    return AgentExclusions(pids: pids, hostRoot: root, deniedRoots: denied, share: share, shared: shared)
  }

  static let defaultBundleID: (URL) -> String? = { Bundle(url: $0)?.bundleIdentifier }

  /// The one protected-app test for a running process: its own bundle id is denied or it lives
  /// inside a protected app's bundle.
  static func isProtected(bundle: String?, url: URL?, bundleID: (URL) -> String? = defaultBundleID) -> Bool {
    AgentPolicy.isDenied(bundle ?? "") || insideProtectedBundle(url?.standardizedFileURL.path, bundleID: bundleID)
  }

  static func isProtected(_ app: NSRunningApplication) -> Bool {
    isProtected(bundle: app.bundleIdentifier,
                url: location(bundle: app.bundleURL, executable: app.executableURL?.path))
  }

  /// Where a process lives: its bundle, or for a process without one its executable.
  static func location(bundle: URL?, executable: String?) -> URL? {
    bundle ?? executable.map { URL(fileURLWithPath: $0) }
  }

  static func inside(_ path: String?, _ root: String?) -> Bool {
    guard let path, let root else { return false }
    return path == root || path.hasPrefix(root + "/")
  }

  func excludes(pid: pid_t, bundle: String?, url: URL?) -> Bool {
    let path = url?.standardizedFileURL.path
    return pids.contains(pid) || AgentPolicy.isDenied(bundle ?? "") || Self.inside(path, hostRoot)
      || deniedRoots.contains { Self.inside(path, $0) } || Self.insideProtectedBundle(path)
      || heldRoots.contains { Self.insideAnyCase(path, $0) }
  }

  /// Whether the outermost app bundle around `path` is protected, read from the bundle itself, so
  /// a helper of a protected app that started a moment ago is excluded before the running list
  /// shows the app.
  static func insideProtectedBundle(_ path: String?, bundleID: (URL) -> String? = defaultBundleID)
    -> Bool {
    guard let path, let outer = hostAppURL(executable: path) else { return false }
    return bundleID(outer).map(AgentPolicy.isDenied) ?? false
  }

  static func isHost(pid: pid_t, bundle: String, url: URL?) -> Bool {
    pid == getpid() || pid == getppid() || isHostApp(bundle: bundle, url: url)
  }

  /// The host app by bundle id or location alone, for an app not running yet (`open`, `visit`,
  /// `openFolder`): a Persi bundle, or anything inside the parent's app bundle, as a development
  /// Electron is.
  static func isHostApp(bundle: String, url: URL?, host: URL? = AgentExclusions.host) -> Bool {
    AgentPolicy.isPersi(bundle) || inside(url?.standardizedFileURL.path, host?.standardizedFileURL.path)
  }
}

/// Which processes a look's filter may opt in. Never this helper, so none of its overlay windows
/// (the pill, labels, ink, the request text) is ever in a picture the model gets, whatever their
/// sharing type (`OverlaySharing`). Never its parent, a protected app, or a process `open` refuses
/// (excluded now or not placed). Pure.
enum AgentCaptureRule {
  static func admits(pid: pid_t, bundle: String?, own: pid_t = getpid(), parent: pid_t = getppid(),
                     open: (pid_t) -> Bool) -> Bool {
    pid != own && pid != parent && !AgentPolicy.isDenied(bundle ?? "") && open(pid)
  }
}

/// One display as captured. `origin` and `size` are Quartz global points (top-left origin);
/// frame pixels map to points with one scale per axis. Never upscaled.
struct AgentDisplayMap: Equatable {
  let displayID: UInt32
  let origin: CGPoint
  let size: CGSize
  let frameWidth: Int
  let frameHeight: Int

  static func frameSize(points: CGSize, backing: CGFloat, maxEdge: Int = AgentWire.maxFrameEdge)
    -> (width: Int, height: Int) {
    let width = points.width * backing
    let height = points.height * backing
    guard width > 0, height > 0 else { return (1, 1) }
    let scale = min(1, CGFloat(maxEdge) / max(width, height))
    let fit = { (value: CGFloat) in max(1, min(maxEdge, Int((value * scale).rounded()))) }
    return (fit(width), fit(height))
  }

  init(displayID: UInt32, origin: CGPoint, size: CGSize, frameWidth: Int, frameHeight: Int) {
    self.displayID = displayID
    self.origin = origin
    self.size = size
    self.frameWidth = frameWidth
    self.frameHeight = frameHeight
  }

  init(displayID: UInt32, origin: CGPoint, size: CGSize, backing: CGFloat) {
    let frame = Self.frameSize(points: size, backing: backing)
    self.init(displayID: displayID, origin: origin, size: size, frameWidth: frame.width, frameHeight: frame.height)
  }

  var sx: CGFloat { CGFloat(frameWidth) / size.width }
  var sy: CGFloat { CGFloat(frameHeight) / size.height }

  func quartz(_ point: CGPoint) -> CGPoint { CGPoint(x: origin.x + point.x / sx, y: origin.y + point.y / sy) }

  func quartz(_ rect: CGRect) -> CGRect {
    CGRect(origin: quartz(rect.origin), size: CGSize(width: rect.width / sx, height: rect.height / sy))
  }

  func frame(fromQuartz point: CGPoint) -> CGPoint {
    CGPoint(x: (point.x - origin.x) * sx, y: (point.y - origin.y) * sy)
  }

  func frame(fromQuartz rect: CGRect) -> CGRect {
    CGRect(origin: frame(fromQuartz: rect.origin), size: CGSize(width: rect.width * sx, height: rect.height * sy))
  }

  /// AppKit global coordinates have their origin at the bottom left of the primary display.
  func appKit(_ point: CGPoint, primaryHeight: CGFloat) -> CGPoint {
    let q = quartz(point)
    return CGPoint(x: q.x, y: primaryHeight - q.y)
  }

  func appKit(_ rect: CGRect, primaryHeight: CGFloat) -> CGRect {
    let q = quartz(rect)
    return CGRect(x: q.minX, y: primaryHeight - q.maxY, width: q.width, height: q.height)
  }

  func appKitDisplay(primaryHeight: CGFloat) -> CGRect {
    CGRect(x: origin.x, y: primaryHeight - origin.y - size.height, width: size.width, height: size.height)
  }

  func frame(fromAppKit point: CGPoint, primaryHeight: CGFloat) -> CGPoint? {
    let q = CGPoint(x: point.x, y: primaryHeight - point.y)
    guard AgentDisplays.touches(q, CGRect(origin: origin, size: size)) else { return nil }
    let pixel = frame(fromQuartz: q)
    return CGPoint(x: min(pixel.x, CGFloat(frameWidth).nextDown),
                   y: min(pixel.y, CGFloat(frameHeight).nextDown))
  }
}

enum AgentDisplays {
  static var primaryHeight: CGFloat { NSScreen.screens.first?.frame.maxY ?? 0 }

  static func id(_ screen: NSScreen) -> UInt32? {
    (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value
  }

  static func map(screen: NSScreen) -> AgentDisplayMap? {
    guard let id = id(screen) else { return nil }
    let bounds = CGDisplayBounds(id)
    guard bounds.width > 0, bounds.height > 0 else { return nil }
    return AgentDisplayMap(displayID: id, origin: bounds.origin, size: bounds.size, backing: screen.backingScaleFactor)
  }

  static func touches(_ p: CGPoint, _ rect: CGRect) -> Bool {
    p.x >= rect.minX && p.x <= rect.maxX && p.y >= rect.minY && p.y <= rect.maxY
  }

  static func screenIndex(_ point: CGPoint, frames: [CGRect]) -> Int? {
    // Let AppKit resolve shared edges before accepting an outermost border.
    frames.firstIndex { NSMouseInRect(point, $0, false) } ?? frames.firstIndex { touches(point, $0) }
  }

  static func pointerScreen(at point: CGPoint = NSEvent.mouseLocation) -> NSScreen? {
    let screens = NSScreen.screens
    return screenIndex(point, frames: screens.map(\.frame)).map { screens[$0] }
  }

  static func underPointer() -> AgentDisplayMap? { pointerScreen().flatMap(map(screen:)) }

  /// The display an `observe` looks at. The pointer's display, unless the front app's window is
  /// on another one: then that display, so nobody is asked to move the pointer or click a window.
  static func choose(pointer: AgentDisplayMap?, displays: [AgentDisplayMap], window: CGRect?) -> AgentDisplayMap? {
    guard let window, !window.isEmpty else { return pointer }
    let area = { (map: AgentDisplayMap) -> CGFloat in
      let part = window.intersection(CGRect(origin: map.origin, size: map.size))
      return part.isNull ? 0 : part.width * part.height
    }
    guard let best = displays.max(by: { area($0) < area($1) }), area(best) > 0 else { return pointer }
    if let pointer, area(pointer) >= area(best) { return pointer }
    return best
  }

  /// The frontmost normal window of `pid` in Quartz points, from the window server (no AX call).
  static func frontWindow(pid: pid_t) -> CGRect? {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
      as? [[String: Any]] else { return nil }
    for row in rows where row[kCGWindowOwnerPID as String] as? pid_t == pid && row[kCGWindowLayer as String] as? Int == 0 {
      guard let bounds = row[kCGWindowBounds as String] as? NSDictionary,
            let rect = CGRect(dictionaryRepresentation: bounds), rect.width >= 64, rect.height >= 64 else { continue }
      return rect
    }
    return nil
  }

  static func map(for id: UInt32) -> AgentDisplayMap? {
    NSScreen.screens.lazy.compactMap(map(screen:)).first { $0.displayID == id }
  }
}

/// A coarse luma grid; a change in it is a change on screen.
struct LumaGrid: Equatable {
  static let columns = 16
  static let rows = 12
  let cells: [UInt8]

  init(cells: [UInt8]) { self.cells = cells }

  /// Samples a BGRA buffer, 3 by 3 points per cell.
  init?(bgra base: UnsafeRawPointer, width: Int, height: Int, bytesPerRow: Int) {
    guard width >= Self.columns, height >= Self.rows else { return nil }
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    var cells: [UInt8] = []
    cells.reserveCapacity(Self.columns * Self.rows)
    for row in 0..<Self.rows {
      for column in 0..<Self.columns {
        var sum = 0
        for sy in 0..<3 {
          for sx in 0..<3 {
            let x = column * width / Self.columns + (sx * 2 + 1) * width / (Self.columns * 6)
            let y = row * height / Self.rows + (sy * 2 + 1) * height / (Self.rows * 6)
            let pixel = bytes + min(y, height - 1) * bytesPerRow + min(x, width - 1) * 4
            sum += (Int(pixel[2]) * 54 + Int(pixel[1]) * 183 + Int(pixel[0]) * 19) >> 8
          }
        }
        cells.append(UInt8(sum / 9))
      }
    }
    self.cells = cells
  }

  func changed(from other: LumaGrid, mean: Double = 2.5, cell: Int = 24) -> Bool {
    guard cells.count == other.cells.count, !cells.isEmpty else { return true }
    var total = 0
    for (a, b) in zip(cells, other.cells) {
      let difference = abs(Int(a) - Int(b))
      if difference >= cell { return true }
      total += difference
    }
    return Double(total) / Double(cells.count) >= mean
  }

  /// The first frame after `after` that differs from the frame the observation saw.
  static func firstChange(in frames: [(t: Double, grid: LumaGrid)], after: Double) -> Double? {
    guard let base = frames.last(where: { $0.t <= after }) ?? frames.first(where: { $0.t > after }) else {
      return nil
    }
    return frames.first { $0.t > after && $0.grid.changed(from: base.grid) }?.t
  }
}

/// Fix 1: area means on a finer grid, so a small change near the acted element (a check box, a
/// counter, a short line of text) is seen even when the coarse grid misses it. Means only, never
/// pixels; at most a few kilobytes a frame.
struct FineGrid: Equatable {
  static let columns = 64
  static let rows = 40
  let cells: [UInt8]

  init(cells: [UInt8]) { self.cells = cells }

  /// Samples a BGRA buffer, 4 by 4 points per cell.
  init?(bgra base: UnsafeRawPointer, width: Int, height: Int, bytesPerRow: Int) {
    guard width >= Self.columns, height >= Self.rows else { return nil }
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    var cells: [UInt8] = []
    cells.reserveCapacity(Self.columns * Self.rows)
    for row in 0..<Self.rows {
      for column in 0..<Self.columns {
        var sum = 0
        for sy in 0..<4 {
          for sx in 0..<4 {
            let x = column * width / Self.columns + (sx * 2 + 1) * width / (Self.columns * 8)
            let y = row * height / Self.rows + (sy * 2 + 1) * height / (Self.rows * 8)
            let pixel = bytes + min(y, height - 1) * bytesPerRow + min(x, width - 1) * 4
            sum += (Int(pixel[2]) * 54 + Int(pixel[1]) * 183 + Int(pixel[0]) * 19) >> 8
          }
        }
        cells.append(UInt8(sum / 16))
      }
    }
    self.cells = cells
  }

  /// The cells that cover `region` (frame pixels of a `width` by `height` frame) and one cell
  /// around it, so a change just beside the element counts.
  static func cells(covering region: CGRect, width: Int, height: Int) -> [Int] {
    guard width > 0, height > 0 else { return [] }
    let x0 = max(0, Int(region.minX) * columns / width - 1)
    let x1 = min(columns - 1, (Int(region.maxX.rounded(.up)) - 1) * columns / width + 1)
    let y0 = max(0, Int(region.minY) * rows / height - 1)
    let y1 = min(rows - 1, (Int(region.maxY.rounded(.up)) - 1) * rows / height + 1)
    guard x0 <= x1, y0 <= y1 else { return [] }
    return (y0...y1).flatMap { y in (x0...x1).map { y * columns + $0 } }
  }

  /// One cell that moved by `cell` or more, or a mean move of `mean` over the area.
  func changed(from other: FineGrid, at indices: [Int], mean: Double = 2, cell: Int = 8) -> Bool {
    guard cells.count == other.cells.count, !indices.isEmpty else { return false }
    var total = 0
    for index in indices where index < cells.count {
      let difference = abs(Int(cells[index]) - Int(other.cells[index]))
      if difference >= cell { return true }
      total += difference
    }
    return Double(total) / Double(indices.count) >= mean
  }
}

/// The front process and its first visible normal window at sampling time.
struct CaptureView: Equatable {
  let pid: pid_t
  /// Front to back on the display being sampled. Keeping the order means
  /// swapping two documents invalidates the image even with the same PID.
  let windows: [UInt32]
  /// Each listed window's bounds in the same read, for a gesture's window check. Not part of
  /// equality: the image stays usable while a window only moves.
  let bounds: [UInt32: CGRect]
  // Compared across the sample and again after encoding, only for a restricted share.
  var regions: [CGRect] = []

  init(pid: pid_t, windows: [UInt32], bounds: [UInt32: CGRect] = [:]) {
    self.pid = pid
    self.windows = windows
    self.bounds = bounds
  }

  static func == (lhs: CaptureView, rhs: CaptureView) -> Bool {
    lhs.pid == rhs.pid && lhs.windows == rhs.windows && lhs.regions == rhs.regions
  }

  func matches(pid: pid_t, window: UInt32?) -> Bool {
    self.pid == pid && (window.map { windows.contains($0) } ?? true)
  }
}

struct AgentFrame {
  let image: CGImage
  var t: Double
  let map: AgentDisplayMap
  var view: CaptureView? = nil
  var epoch: Int = 0
  /// The host-clock display time of the sample this image came from.
  var displayed: UInt64 = 0

  /// Background windows that open or close do not matter here: the filter opts in known
  /// processes, so a window of any other process is never in the image. The front app and its
  /// windows on this display must be the ones the sample was read with.
  func usable(in current: CaptureView?, epoch: Int, nowMs: Double) -> Bool {
    view != nil && current == view && epoch == self.epoch && nowMs >= t && nowMs - t <= 2500
  }
}

/// Only the last Guide mark gets a detailed comparison. Keep a small
/// grayscale patch, never a second full-resolution screen or a disk image.
struct GuidePatch {
  let pixels: [UInt8]

  init?(_ image: CGImage, _ rect: CGRect) {
    let clip = rect.intersection(CGRect(x: 0, y: 0, width: image.width, height: image.height)).integral
    guard !clip.isNull, !clip.isEmpty, let part = image.cropping(to: clip) else { return nil }
    let width = min(part.width, 128), height = min(part.height, 128)
    guard let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                              bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
                              bitmapInfo: CGImageAlphaInfo.none.rawValue), let data = ctx.data else { return nil }
    ctx.draw(part, in: CGRect(x: 0, y: 0, width: width, height: height))
    pixels = Array(UnsafeBufferPointer(start: data.assumingMemoryBound(to: UInt8.self), count: width * height))
  }

  func changed(from before: GuidePatch) -> Bool {
    guard pixels.count == before.pixels.count else { return false }
    var count = 0
    for (a, b) in zip(pixels, before.pixels) where abs(Int(a) - Int(b)) >= 32 {
      count += 1
      if count >= 4 { return true }
    }
    return false
  }
}

/// The newest frame and recent luma grids, in memory only. A frame that arrives while capture is
/// withheld (secure input, lock, Persi or a protected app in front) is dropped with every frame
/// before it, so a later `observe` never returns the screen as it was then. Pure.
///
/// Round 3, third pass: `epoch` is the one continuity counter. Every drop of cached frames ends the
/// epoch, a sample is kept only under the epoch it was read in, and a change wait started in one
/// epoch can only be answered from frames of that same epoch: when the epoch ends first, the wait
/// is answered "lost", never "no change".
struct FrameStore {
  private(set) var newest: AgentFrame?
  private(set) var recent: [(t: Double, grid: LumaGrid)] = []
  /// Fix 1: the finer grids of the same frames, for a change wait aimed at one area.
  private(set) var fine: [(t: Double, grid: FineGrid, width: Int, height: Int)] = []
  private(set) var epoch = 0
  private var guideArea: CGRect?
  private var localOnly = false
  private var patches: [(t: Double, patch: GuidePatch)] = []

  mutating func watch(_ area: CGRect?, localOnly: Bool = false) {
    self.localOnly = localOnly
    guideArea = area
    patches.removeAll()
    if let newest { sample(newest) }
  }

  private mutating func sample(_ frame: AgentFrame) {
    guard let guideArea, let patch = GuidePatch(frame.image, guideArea) else { return }
    patches.append((frame.t, patch))
    if patches.count > 600 { patches.removeFirst() }
  }

  /// What a change wait may say. `lost`: the frames it compares with were dropped, so it knows
  /// nothing and the desktop must look again.
  enum Change: Equatable {
    case changed(Double)
    case atTarget(Double)
    /// The acted area changed on the finer grid (fix 1).
    case region(Double)
    case lost
    case pending
  }

  /// Ends the epoch: every cached frame goes, and every sample read before now is refused.
  mutating func invalidate() {
    epoch += 1
    newest = nil
    recent.removeAll()
    fine.removeAll()
    watch(nil)
  }

  /// Same as `invalidate`: no drop of cached frames keeps the epoch.
  mutating func flush() { invalidate() }

  /// `epoch` is the one read with the sample's facts on the capture queue; nil is never admitted.
  mutating func add(_ frame: AgentFrame, grid: LumaGrid?, admitted: Bool, epoch captured: Int?, fine detail: FineGrid? = nil) {
    guard admitted, let captured, captured == epoch else {
      invalidate()
      return
    }
    newest = frame
    sample(frame)
    if let grid {
      recent.append((frame.t, grid))
      // At eight frames/s, retain a full bounded typing action and its change wait.
      if recent.count > 600 { recent.removeFirst(recent.count - 600) }
    }
    if let detail {
      fine.append((frame.t, detail, frame.map.frameWidth, frame.map.frameHeight))
      if fine.count > 240 { fine.removeFirst(fine.count - 240) }
    }
  }

  /// An idle sample says nothing changed since the last complete sample. When that sample is the
  /// newest kept frame and the view is the same, the frame is confirmed as of `t`: a static screen
  /// keeps a fresh frame without a new stream.
  mutating func confirm(t: Double, lastComplete: UInt64?, view: CaptureView?, epoch captured: Int) {
    guard captured == epoch, let newest, let lastComplete, newest.displayed == lastComplete,
          newest.view == view, view != nil, t > newest.t else { return }
    self.newest?.t = t
  }

  /// A change wait registered in `epoch` for a change after `after`. It needs a frame at or before
  /// `after` in this epoch to compare with; without one it cannot prove anything.
  /// `region`: the acted area in the frame pixels of a look of that size (fix 1). It is compared
  /// only on frames of the same size; the earliest change wins and a tie counts as the region.
  func change(after: Double, epoch started: Int, region: (rect: CGRect, width: Int, height: Int)? = nil) -> Change {
    guard started == epoch, let base = recent.last(where: { $0.t <= after }) else { return .lost }
    if let prior = patches.last(where: { $0.t <= after }),
       let t = patches.first(where: { $0.t > after && $0.patch.changed(from: prior.patch) })?.t {
      return .atTarget(t)
    }
    // An insertion needs evidence inside the field. Another window repainting
    // cannot prove a key landed, even if the field was too small to sample.
    if localOnly { return .pending }
    var near: Double?
    if let region {
      let sized = fine.filter { $0.width == region.width && $0.height == region.height }
      let indices = FineGrid.cells(covering: region.rect, width: region.width, height: region.height)
      if let prior = sized.last(where: { $0.t <= after }) {
        near = sized.first(where: { $0.t > after && $0.grid.changed(from: prior.grid, at: indices) })?.t
      }
    }
    let whole = recent.first(where: { $0.t > after && $0.grid.changed(from: base.grid) })?.t
    if let near, whole.map({ near <= $0 }) ?? true { return .region(near) }
    if let whole { return .changed(whole) }
    return .pending
  }
}

/// Round 3, third pass, C3: one read of everything a sample depends on, taken on the capture
/// queue. `start` and `end` bracket the read on the host clock (mach absolute time), the same clock
/// ScreenCaptureKit stamps a frame's display time with.
struct CaptureFacts: Equatable {
  let start: UInt64
  let end: UInt64
  let secure: Bool
  let epoch: Int
  /// The front app and its windows on the display, or nil when the window server gave no list.
  var view: CaptureView? = nil
}

/// The one rule that decides whether a captured sample may be used (C3). A sample is admitted
/// only when facts were read completely before it was displayed and again after, both reads know
/// the front view and agree on it, secure input was off at both, and no epoch ended between them.
/// Anything else withholds: unknown is never treated as fine.
///
/// Which processes are in the image is not a fact read here. The filter opts in the processes it
/// checked when it was built; a window of any other process, a protected app that starts later
/// included, is never composited into the sample. So background windows that come and go are
/// harmless and never cost a frame.
enum CaptureAdmission {
  enum Verdict: Equatable {
    case admit
    /// Drop this sample only: its timing is unproved.
    case skip
    /// Drop this sample and every cached frame on a withheld, unknown or changed view.
    case withhold
    /// Drop everything and end the stream: the filter must be rebuilt before another frame.
    case end
  }

  static func decide(before: CaptureFacts?, after: CaptureFacts, displayed: UInt64?) -> Verdict {
    guard let before else { return .end }
    // Invalidate even if this particular sample also has bad timing. Otherwise
    // a waiting observe can reuse the previous front window.
    guard before.view != nil, after.view != nil, !before.secure, !after.secure, before.view == after.view else {
      return .withhold
    }
    guard let displayed, before.end < displayed, displayed < after.start else { return .skip }
    guard before.epoch == after.epoch else { return .skip }
    return .admit
  }

  /// The read a sample is judged from: the newest one that ended before it was displayed. Every
  /// read kept since the last withhold agrees with the newest, so any of them bounds the sample
  /// as well as the one just before it. A slow main queue then never costs a frame.
  static func before(_ reads: [CaptureFacts], displayed: UInt64?) -> CaptureFacts? {
    guard let displayed else { return reads.last }
    return reads.last { $0.end < displayed } ?? reads.first
  }
}

enum CaptureOwners {
  /// Both identities come from one ordered list. A change of foreground
  /// process during the read makes it indeterminate.
  static func view(pid: pid_t, rows: [[String: Any]], display: CGRect) -> CaptureView {
    var bounds: [UInt32: CGRect] = [:]
    let windows: [UInt32] = rows.compactMap { row in
      guard row[kCGWindowOwnerPID as String] as? pid_t == pid,
            row[kCGWindowLayer as String] as? Int == 0,
            (row[kCGWindowAlpha as String] as? Double ?? 1) > 0,
            let frame = row[kCGWindowBounds as String] as? NSDictionary,
            let rect = CGRect(dictionaryRepresentation: frame), rect.width >= 8, rect.height >= 8,
            rect.intersects(display), let id = row[kCGWindowNumber as String] as? UInt32 else { return nil }
      bounds[id] = rect
      return id
    }
    return CaptureView(pid: pid, windows: windows, bounds: bounds)
  }

  static func regions(pid: pid_t, rows: [[String: Any]], display: CGRect) -> [CGRect] {
    rows.compactMap { row in
      guard row[kCGWindowOwnerPID as String] as? pid_t == pid,
            (row[kCGWindowAlpha as String] as? Double ?? 1) > 0,
            let box = row[kCGWindowBounds as String] as? NSDictionary,
            let rect = CGRect(dictionaryRepresentation: box), !rect.isEmpty,
            !rect.isInfinite, rect.intersects(display) else { return nil }
      return rect
    }
  }

  static func read(_ map: AgentDisplayMap) -> CaptureView? { read(map, share: nil) }

  static func read(_ map: AgentDisplayMap, share: AgentShare?) -> CaptureView? {
    dispatchPrecondition(condition: .onQueue(.main))
    guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier,
          let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]],
          NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { return nil }
    let display = CGRect(origin: map.origin, size: map.size)
    var result = view(pid: pid, rows: rows, display: display)
    if let share {
      guard share.admits(pid: pid), !result.windows.isEmpty else { return nil }
      result.regions = regions(pid: pid, rows: rows, display: display)
      guard !result.regions.isEmpty else { return nil }
    }
    return result
  }
}

/// What one `observe` saw. Effects name it; nothing in it is ever written to disk.
struct AgentObservation {
  let id: String
  let map: AgentDisplayMap
  let t: Double
  let pid: pid_t
  let bundleID: String
  let window: UInt32?
  let elements: [AgentElement]
  let focused: AgentFocused?
  let created: TimeInterval
  /// The focused element itself; keys and text are bound to it.
  var focusElement: AXUIElement? = nil
  var appName: String = ""
  /// The person's input count when the look began; any input since refuses an act on it.
  var inputs: UInt64 = 0
  /// How many acts this helper had posted when the look began, or -1 when one was in flight.
  /// A focus named by this look binds keys only while no act posted since (round 2, C2).
  var acts: Int = -1
  var windowFrame: CGRect? = nil
  var workArea: CGRect? = nil
  /// The front window's title, read for the signature rule of `draw`; never sent again.
  var windowTitle: String = ""
  var focusOnOtherDisplay = false
  /// A `facts` look (fix 8): no frame, so no effect is planned or pointed on it.
  var frameless = false
  /// The app's windows listed in front of `window` in this look's image, with their bounds then,
  /// from the same window list the capture checked. They were on screen when a gesture was
  /// planned on this look, so its window check counts them as no change while they have not moved
  /// or grown (t95 run 2, B1; review neon-45, M4).
  var ahead: [UInt32: CGRect] = [:]
  /// Only an explicit launch look may authorize an effect without a frame.
  var openBundle: String? = nil

  func permitsEffect(_ command: AgentCommand?) -> Bool {
    if !frameless { return true }
    guard let openBundle, case .open(let name)? = command else { return false }
    return name == openBundle
  }

  func permitsOnDisplay(_ command: AgentCommand) -> Bool {
    guard focusOnOtherDisplay else { return true }
    // App launch is independent of keyboard focus. Never route an input
    // event to a window that was absent from this display's image.
    switch command {
    case .open, .openFolder, .openFile, .visit, .wait: return true
    default: return false
    }
  }

  func element(_ n: Int) -> AgentElement? { elements.first { $0.n == n } }

  /// A changed display, scale or origin, or an old observation, makes every effect on it stale.
  func stale(display current: AgentDisplayMap?, now: TimeInterval) -> Bool {
    current != map || now - created > 120
  }
}

/// How long one `observe` keeps trying for a frame. A miss on a busy Mac is usually transient (a
/// window that changed during the read, a slow first frame), so `observe` tries again with a fresh
/// stream before it answers `no_frame`, well inside the desktop's 5 s deadline. Pure.
enum AgentObserveRetry {
  static let budget: TimeInterval = 3.5
  /// Less than this left is too little for another stream to start and deliver.
  static let minimumTry: TimeInterval = 0.5

  static func again(now: TimeInterval, deadline: TimeInterval) -> Bool { deadline - now >= minimumTry }

  /// The wait for a frame on a ready stream: long enough for a few samples, never past the deadline.
  static func frameWait(now: TimeInterval, deadline: TimeInterval) -> TimeInterval {
    max(0.2, min(1.2, deadline - now))
  }

  /// The end of the tries for a look that began at `started`: the full budget from now, but never
  /// past 4 s after the request, so the AX read and the encode still finish before the desktop's 5 s.
  static func deadline(started: TimeInterval, now: TimeInterval) -> TimeInterval {
    min(now + budget, started + 4)
  }

  /// Seconds one preparation may take (`LiveCapture.prepareDeadline`).
  static let prepareCap: TimeInterval = 3

  /// A preparation may use what is left, at most `prepareCap`.
  static func prepareWithin(now: TimeInterval, deadline: TimeInterval) -> TimeInterval {
    max(minimumTry, min(prepareCap, deadline - now))
  }

  /// Whether a miss can never change on a rebuild: the front app is one no filter includes (Persi
  /// or a protected app), so a fresh stream misses it the same way (t85, rank 1).
  static func permanent(frontExcluded: Bool, reason: String) -> Bool {
    frontExcluded && reason == "front_not_included"
  }
}

/// What `observe` may yield from (wire `yield`).
enum AgentYield: String, CaseIterable {
  /// Only when Persi itself is in front.
  case persi
  /// Also when a protected app is in front.
  case any
}

/// Apps the person brought forward, newest first, by pid. Pure.
struct AgentRecentApps {
  private(set) var pids: [pid_t] = []

  mutating func activated(_ pid: pid_t) {
    pids.removeAll { $0 == pid }
    pids.insert(pid, at: 0)
    if pids.count > 32 { pids.removeLast(pids.count - 32) }
  }
}

/// Which app `observe` brings forward when Persi or a protected app is in front. Pure except the
/// two readers of the running system.
enum AgentYieldRules {
  struct Candidate: Equatable {
    let bundle: String
    let host: Bool
    let regular: Bool
    /// Inside a protected app's bundle, whatever its own bundle id.
    var protected = false
  }

  enum Step: Equatable {
    case finish(Bool)
    case reopen
    case wait
  }

  /// One 50 ms check while bringing an app forward for 1.5 s (`until`). A request that is no
  /// longer live (Stop, a cancel, a takeover) finishes at once and activates nothing.
  static func step(alive: Bool, inFront: Bool, now: Double, until: Double, terminated: Bool, reopened: Bool) -> Step {
    guard alive else { return .finish(false) }
    if inFront { return .finish(true) }
    guard now < until, !terminated else { return .finish(false) }
    return !reopened && now >= until - 1.2 ? .reopen : .wait
  }

  static func yields(reason: String, scope: AgentYield?) -> Bool {
    switch reason {
    case "persi_front": return scope != nil
    case "denied_app": return scope == .any
    default: return false
    }
  }

  /// The most recently used ordinary app with a window on screen: not Persi, not protected and a
  /// regular app. Then the on-screen window order, front to back. Else Finder.
  static func target(recent: [pid_t], windowOrder: [pid_t], candidates: [pid_t: Candidate], finder: pid_t?, shared: Set<pid_t>? = nil)
    -> pid_t? {
    let onScreen = Set(windowOrder)
    let eligible = { (pid: pid_t) -> Bool in
      guard shared?.contains(pid) != false, let c = candidates[pid], onScreen.contains(pid) else { return false }
      return !c.host && c.regular && !c.protected && !AgentPolicy.isDenied(c.bundle)
    }
    return recent.first(where: eligible) ?? windowOrder.first(where: eligible) ?? (shared == nil ? finder : nil)
  }

  /// The foremost ordinary window of each app. Titles and document paths never enter a proposal.
  struct Window: Equatable {
    let pid: pid_t
    let id: UInt32
    let bundle: String
    let name: String
    let more: Bool

    var json: AgentJSONObject {
      ["app": ["name": name, "bundleId": bundle, "pid": Int(pid)] as AgentJSONObject,
       "windowId": Int(id), "more": more]
    }
  }

  /// Do not offer a second window of the same process. Activating a running app can only
  /// reliably bring its foremost window forward. The question labels this distinction.
  /// `admits`: with one app shared, only that app's window is ever offered or brought forward.
  static func choices(front: pid_t, persi: Bool, recent: [pid_t], rows: [(pid_t, UInt32)],
                      candidates: [pid_t: Candidate], excluded: Set<pid_t>,
                      admits: (pid_t) -> Bool = { _ in true },
                      name: (pid_t) -> String?) -> [Window] {
    let grouped = Dictionary(grouping: rows, by: { $0.0 })
    var seen = Set<pid_t>()
    let order = [front] + recent + rows.map { $0.0 }
    let picks = order.compactMap { pid -> Window? in
      guard seen.insert(pid).inserted, !excluded.contains(pid), admits(pid), let list = grouped[pid],
            let id = list.first?.1, id != 0, let app = candidates[pid], app.regular,
            !app.host, !app.protected, !AgentPolicy.isDenied(app.bundle), !AgentPolicy.isTerminal(app.bundle),
            !app.bundle.isEmpty, app.bundle.utf16.count <= 255, let raw = name(pid) else { return nil }
      let label = AgentText.line(raw, max: 60)
      guard !label.isEmpty, !AgentPolicy.isDeniedName(label) else { return nil }
      return Window(pid: pid, id: id, bundle: app.bundle, name: label, more: list.count > 1)
    }
    // No focus information on a non-host app means no suggestion, never an app behind it.
    return persi || picks.first?.pid == front ? Array(picks.prefix(12)) : []
  }

  /// CG supplies the z-order across displays. Read only the number and owner of a normal window.
  static func ordinaryWindows() -> [(pid_t, UInt32)] {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
      as? [[String: Any]] else { return [] }
    return rows.compactMap { row -> (pid_t, UInt32)? in
      guard row[kCGWindowLayer as String] as? Int == 0, (row[kCGWindowAlpha as String] as? Double ?? 1) > 0,
            let bounds = row[kCGWindowBounds as String] as? NSDictionary,
            let rect = CGRect(dictionaryRepresentation: bounds), rect.width >= 64, rect.height >= 64,
            let pid = row[kCGWindowOwnerPID as String] as? pid_t,
            let id = row[kCGWindowNumber as String] as? UInt32, id != 0 else { return nil }
      return (pid, id)
    }
  }

  /// Owners of normal on-screen windows, front to back, each once.
  static func windowOrder() -> [pid_t] {
    var seen = Set<pid_t>()
    return ordinaryWindows().compactMap { seen.insert($0.0).inserted ? $0.0 : nil }
  }

  static func candidates() -> [pid_t: Candidate] {
    var result: [pid_t: Candidate] = [:]
    for app in NSWorkspace.shared.runningApplications where !app.isTerminated {
      let bundle = app.bundleIdentifier ?? ""
      result[app.processIdentifier] = Candidate(
        bundle: bundle, host: AgentExclusions.isHost(pid: app.processIdentifier, bundle: bundle, url: app.bundleURL),
        regular: app.activationPolicy == .regular && !bundle.isEmpty, protected: AgentExclusions.isProtected(app))
    }
    return result
  }
}

/// Generations for capture setup. Pure; AgentTests covers it.
struct CaptureGate {
  private(set) var generation = 0
  private(set) var stopped = false

  mutating func begin() -> Int {
    generation += 1
    return generation
  }

  mutating func stop() {
    stopped = true
    generation += 1
  }

  /// Ends the current generation without stopping: its late callbacks are no longer current.
  mutating func supersede() { generation += 1 }

  func isCurrent(_ value: Int) -> Bool { !stopped && value == generation }
}

/// ScreenCaptureKit stream of one display, at most 8 frames a second. The newest complete frame
/// stays in memory only. Persi, this helper and denylisted apps are excluded before encoding.
///
/// Round 3, third pass. Two invariants, each enforced in one place:
/// - A sample is used only when `CaptureAdmission.decide` admits it (see `stream(_:didOutputSampleBuffer:of:)`).
/// - Every waiter of a capture generation (a preparation, a frame wait, a change wait) is settled
///   exactly once, and an invalidation or stop settles them all at that moment with a failure:
///   `endGeneration` is the only place that does it.
@available(macOS 14, *)
final class LiveCapture: NSObject, SCStreamOutput, SCStreamDelegate {
  // SCStreamConfiguration's background color is unretained.
  private static let black = CGColor(gray: 0, alpha: 1)
  var exclusions = AgentExclusions(pids: [], hostRoot: nil)
  var onFailure: ((Bool) -> Void)?
  /// Whether a frame arriving now may be kept; false while capture is withheld.
  var admits: () -> Bool = { true }
  private let queue = DispatchQueue(label: "persi.agent.capture", qos: .userInitiated)
  /// Starts, stops and holds every stream until it has really ended (LiveCaptureStreams.swift).
  var streams = CaptureStreamOwner.shared
  private var stream: SCStream?
  /// The display, the exclusions the filter was built under and the processes it opted in.
  private var streaming: (display: AgentDisplayMap, exclusions: AgentExclusions, included: Set<pid_t>)?
  /// The preparation in flight: its generation, its display and everyone waiting on it.
  private var preparing: (generation: Int, display: UInt32, refresh: Refresh?, callbacks: [(Bool) -> Void])?
  /// A stop or an invalidation ends every callback of the older generation.
  private var gate = CaptureGate()
  /// The filter the current stream was built with; a frame is used only under the current one.
  var current: AgentExclusions? { streaming?.exclusions }
  private let lock = NSLock()
  private var store = FrameStore()
  /// Under `lock`: the stream the facts belong to and the reads taken for it since the view last
  /// changed, oldest first. Every one agrees with the newest; a sample is judged from the newest
  /// read that ended before it was displayed.
  private var trail: (stream: ObjectIdentifier, reads: [CaptureFacts])?
  /// Capture queue only: the display time of the stream's last complete sample. An idle sample
  /// confirms the frame only when that sample is the one kept.
  private var lastComplete: (stream: ObjectIdentifier, displayed: UInt64)?
  /// Main queue only: the newest complete sample whose timing could not be proved. A later idle
  /// sample that is admitted shows the screen still had exactly these pixels, so they are kept
  /// then. Otherwise a static screen that skipped its one complete sample never gives a frame.
  private var skipped: (stream: ObjectIdentifier, displayed: UInt64, pixels: CVPixelBuffer)?
  /// The front view on screen now; a test replaces it.
  var windowStateNow: (AgentDisplayMap) -> CaptureView? = CaptureOwners.read
  private var frameWaiters: [(display: UInt32, deadline: TimeInterval, done: (AgentFrame?) -> Void)] = []
  private var changeWaiters: [(after: Double, epoch: Int, deadline: TimeInterval,
                               actionTime: (() -> Double?)?, region: (rect: CGRect, width: Int, height: Int)?,
                               done: (FrameStore.Change, Double) -> Void)] = []
  private var timer: Timer?
  private var leaseUntil: TimeInterval = 0

  #if PERSI_FIXTURE_DIAGNOSTICS
  // Main queue only. Count sample decisions per stream in the opt-in test.
  // Never log pixels, labels, window identifiers or application names.
  private var preparationStarted: TimeInterval = 0
  private var preparationMs = 0
  private var idleSamples = 0
  /// Stage timings of the current preparation (t85, F2): when the window list answered, the
  /// owner's id for its stream, when its first sample arrived, and the stage it ended in.
  private var listedAt: TimeInterval?
  private var diagnosticStream: Int?
  private var firstSampleAt: TimeInterval?
  private var endedStage: String?

  /// The stage a preparation is in: `listing`, `queued`, `starting`, `no_sample` or `sampled`.
  private func diagnosticStage() -> String {
    guard listedAt != nil, let id = diagnosticStream, let timing = streams.timing(id) else { return "listing" }
    if timing.stage == "queued" || timing.stage == "starting" { return timing.stage }
    return firstSampleAt == nil ? "no_sample" : "sampled"
  }
  private var decisions: [CaptureAdmission.Verdict: Int] = [:]
  private func reportSamples(_ result: String) {
    let counts = "complete=\(decisions.values.reduce(0, +)) idle=\(idleSamples) "
      + "admit=\(decisions[.admit, default: 0]) skip=\(decisions[.skip, default: 0]) "
      + "withhold=\(decisions[.withhold, default: 0]) end=\(decisions[.end, default: 0])"
    let ms = { (seconds: TimeInterval?) in seconds.map { String(Int(($0 * 1000).rounded())) } ?? "none" }
    let timing = diagnosticStream.flatMap { streams.timing($0) }
    let stages = "listMs=\(ms(listedAt.map { $0 - preparationStarted })) queuedMs=\(ms(timing?.queued)) "
      + "startMs=\(ms(timing?.start)) firstSampleMs=\(ms(firstSampleAt.map { $0 - preparationStarted })) "
      + "stage=\(endedStage ?? diagnosticStage())"
    fputs("capture \(result) prepareMs=\(preparationMs) \(counts) \(stages)\n", stderr)
  }
  #endif

  /// The desktop rechecks the grant before each act and change wait. A long
  /// insertion keeps its baseline only while input is actually in flight.
  private var inputDeadline: TimeInterval = 0
  func beginInput() {
    leaseUntil = now + 12
    inputDeadline = now + Double(AgentTyping.maxTypingMs) / 1000 + 2
  }

  func endInput() {
    // Keep the baseline across the short hop back to the desktop for a
    // fresh grant check. Do not leave the typing deadline active on idle.
    inputDeadline = 0
    leaseUntil = max(leaseUntil, now + 2)
  }

  static func expired(now: Double, lease: Double, inputUntil: Double, busy: Bool) -> Bool {
    now >= lease && (!busy || now >= inputUntil)
  }

  func expireIfIdle(busy: Bool) {
    if stream != nil && Self.expired(now: now, lease: leaseUntil, inputUntil: inputDeadline, busy: busy) {
      invalidate()
    }
  }

  /// Recheck after AX and JPEG work, including drops caused by secure input
  /// or a front window that switched away and back during encoding.
  func currentFrame(_ frame: AgentFrame) -> Bool {
    let view = windowStateNow(frame.map)
    lock.lock()
    defer { lock.unlock() }
    return frame.usable(in: view, epoch: store.epoch, nowMs: helperTime)
  }

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
  private var helperTime: Double { (now * 10_000).rounded() / 10 }

  /// Drops every cached frame and refuses every sample read before now. A change wait that
  /// depended on those frames is answered "lost".
  func flush() {
    lock.lock()
    store.invalidate()
    lock.unlock()
    deliver()
  }

  /// The running exclusions now; a test replaces it.
  var exclusionsNow: () -> AgentExclusions = { AgentExclusions.current() }

  /// Pin every refresh, background sample and cache validation to the same session scope.
  func pin(_ share: AgentShare?) {
    if exclusions.share != share { invalidate() }
    exclusionsNow = { AgentExclusions.current(share: share) }
    windowStateNow = { CaptureOwners.read($0, share: share) }
    exclusions = exclusionsNow()
  }

  /// Whether secure input withholds samples of a filter that opted in `included`: always when it
  /// blocks looking, and while a background holder's windows could be in the image.
  static func secureWithholds(_ hold: SecureInputHold, included: Set<pid_t>?) -> Bool {
    if hold.blocksLook { return true }
    guard let holder = hold.holder else { return false }
    return included?.contains(holder) ?? true
  }

  /// Reads the facts a sample depends on, bracketed on the host clock.
  private func readFacts(_ display: AgentDisplayMap) -> CaptureFacts {
    let start = mach_absolute_time()
    let view = windowStateNow(display)
    let secure = Self.secureWithholds(SecureInputHold.now(), included: streaming?.included)
    return CaptureFacts(start: start, end: mach_absolute_time(), secure: secure, epoch: 0, view: view)
  }

  /// Round 2, C3: what the filter excludes may have changed and changed back. The stream and every
  /// queued or cached sample end; the next `observe` rebuilds the filter and waits for a fresh
  /// complete frame from the new stream. Everyone waiting is answered now (R3-1, R3-2).
  func invalidate() {
    gate.supersede()
    endGeneration()
  }

  /// The only place a generation's waiters are settled when it ends: the stream stops, cached
  /// frames go, a preparation fails, a frame wait gets nothing and a change wait is "lost". Each
  /// waiter is removed before it is called, so it runs exactly once.
  private func endGeneration() {
    #if PERSI_FIXTURE_DIAGNOSTICS
    // Read before the stop: a queued stream ends at once and its stage with it.
    endedStage = diagnosticStage()
    defer { endedStage = nil }
    #endif
    stopStream()
    let pending = preparing
    preparing = nil
    let frames = frameWaiters
    #if PERSI_FIXTURE_DIAGNOSTICS
    if !frames.isEmpty || pending != nil { reportSamples("invalidated") }
    #endif
    let changes = changeWaiters
    frameWaiters.removeAll()
    changeWaiters.removeAll()
    timer?.invalidate()
    timer = nil
    pending?.callbacks.forEach { $0(false) }
    frames.forEach { $0.done(nil) }
    changes.forEach { $0.done(.lost, helperTime) }
  }

  /// Settles the preparation of `generation` once; any other generation's call does nothing.
  private func settle(_ generation: Int, _ ok: Bool) {
    guard let pending = preparing, pending.generation == generation else { return }
    preparing = nil
    #if PERSI_FIXTURE_DIAGNOSTICS
    preparationMs = Int(((now - preparationStarted) * 1000).rounded())
    if !ok { reportSamples("preparation-failed") }
    #endif
    pending.callbacks.forEach { $0(ok) }
  }

  /// Whether a process that starts or quits makes the running filter unsafe. The filter opts in
  /// the processes it checked, so a new process, protected or not, is never in a sample, and a
  /// process that quits leaves nothing behind. Only a launch under a pid the filter included (a
  /// reused pid) could put a new process in the image. A preparation in flight checks every
  /// process it opts in when it builds, so a launch during it needs nothing either.
  func affects(pid: pid_t, bundle: String?, url: URL?, launched: Bool) -> Bool {
    Self.affects(pid: pid, launched: launched, included: streaming?.included)
  }

  static func affects(pid: pid_t, launched: Bool, included: Set<pid_t>?) -> Bool {
    launched && included?.contains(pid) == true
  }

  /// Whether the running filter is still safe under `exclusions`: none of the processes it opted
  /// in is excluded now.
  func filterStillValid(_ current: AgentExclusions? = nil) -> Bool {
    let exclusions = current ?? exclusionsNow()
    guard let streaming, streaming.exclusions.share == exclusions.share,
          streaming.exclusions.shared == exclusions.shared else { return false }
    return Self.stillValid(included: streaming.included, under: exclusions)
  }

  static func stillValid(included: Set<pid_t>, under exclusions: AgentExclusions) -> Bool {
    included.isDisjoint(with: exclusions.pids)
      && (exclusions.shared.map { included.isSubset(of: $0) } ?? (exclusions.share == nil))
  }

  /// Whether the running filter opted `pid` in. An app that started after the filter was built
  /// (one `open` or `visit` just launched) is absent from every sample of it, so a picture with
  /// that app in front would show what is behind its windows.
  func includes(_ pid: pid_t?) -> Bool {
    guard let pid, let streaming else { return false }
    return streaming.included.contains(pid)
  }

  /// A running stream without an admitted image can emit only idle samples
  /// indefinitely. A stream still starting is coalesced separately below.
  static func reusable(_ frame: AgentFrame?, nowMs: Double, current: (AgentFrame) -> Bool) -> Bool {
    guard let frame, nowMs >= frame.t, nowMs - frame.t < 1500 else { return false }
    return current(frame)
  }

  /// While listing windows for a replacement, the same stream can still deliver a late frame.
  /// Only a newer sample or a matching idle confirmation in the original epoch can win.
  struct Refresh {
    let epoch: Int
    let previous: Double?

    func accepts(_ frame: AgentFrame, nowMs: Double, current: (AgentFrame) -> Bool) -> Bool {
      frame.epoch == epoch && (previous.map { frame.t > $0 } ?? true)
        && LiveCapture.reusable(frame, nowMs: nowMs, current: current)
    }
  }

  func prepareStart(share: AgentShare?, completion: @escaping (Bool) -> Void) {
    guard let share else { return prepare(display: AgentDisplays.underPointer(), completion: completion) }
    guard let pid = share.visibleOwner(), let window = AgentDisplays.frontWindow(pid: pid) else {
      // Verify permission without creating a stream of a different app while the chosen one is away.
      SCShareableContent.getExcludingDesktopWindows(true, onScreenWindowsOnly: true) { content, error in
        let ok = content != nil && error == nil
        DispatchQueue.main.async { completion(ok) }
      }
      return
    }
    let map = AgentDisplays.choose(pointer: AgentDisplays.underPointer(),
      displays: NSScreen.screens.compactMap(AgentDisplays.map(screen:)), window: window)
    prepare(display: map, completion: completion)
  }

  func prepare(display: AgentDisplayMap?, within: TimeInterval = LiveCapture.prepareDeadline,
               completion: @escaping (Bool) -> Void) {
    guard let display, !gate.stopped else { completion(false); return }
    leaseUntil = now + 12
    if let pending = preparing, pending.display != display.displayID {
      // Another display: the older preparation's callers get false and look again, and this one
      // starts fresh. Joining it would answer true for a stream of the wrong display.
      invalidate()
      // A caller answered just now may have asked again at once; never overwrite its preparation.
      if let nested = preparing, nested.display != display.displayID {
        completion(false)
        return
      }
    }
    if var pending = preparing {
      pending.callbacks.append(completion)
      preparing = pending
      return
    }
    var refresh: Refresh?
    if let streaming, streaming.display == display, filterStillValid(exclusions), stream != nil,
       includes(NSWorkspace.shared.frontmostApplication?.processIdentifier) {
      lock.lock()
      let cached = store.newest
      refresh = Refresh(epoch: store.epoch, previous: cached?.t)
      lock.unlock()
      if Self.reusable(cached, nowMs: helperTime, current: currentFrame) {
        completion(true)
        return
      }
    }
    // Start listing immediately, without a grace period. Never keep a stream across a
    // display change, a new exclusion or a front app missing from the filter.
    if refresh == nil { stopStream() }
    #if PERSI_FIXTURE_DIAGNOSTICS
    preparationStarted = now
    preparationMs = 0
    decisions.removeAll()
    idleSamples = 0
    listedAt = nil
    diagnosticStream = nil
    firstSampleAt = nil
    #endif
    let wanted = exclusions
    let generation = gate.begin()
    preparing = (generation, display.displayID, refresh, [completion])
    // A preparation that has not settled by its deadline fails, never hangs its callers.
    DispatchQueue.main.asyncAfter(deadline: .now() + min(within, Self.prepareDeadline)) { [weak self] in
      guard let self, self.preparing?.generation == generation else { return }
      self.invalidate()
    }
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { [weak self] content, error in
      DispatchQueue.main.async { self?.build(generation, display, wanted, content, error) }
    }
  }

  /// Seconds a preparation may take; under the desktop's 5 s observe deadline.
  static let prepareDeadline = AgentObserveRetry.prepareCap

  /// Whether no filter built under `wanted` can include the front app: Persi, a protected app, or
  /// a process that is excluded or cannot be placed.
  static func frontExcluded(_ front: NSRunningApplication, wanted: AgentExclusions) -> Bool {
    frontWithheld(front, wanted: wanted) != nil
  }

  /// Why no filter can ever include the front app, as a wire `withheld` reason: Persi or a
  /// protected app. Nil when a rebuild may include it, as for an app still starting that has no
  /// bundle or executable to place yet.
  static func frontWithheld(_ front: NSRunningApplication, wanted: AgentExclusions) -> String? {
    let pid = front.processIdentifier
    return frontWithheld(pid: pid, bundle: front.bundleIdentifier,
                         url: AgentExclusions.location(bundle: front.bundleURL,
                                                       executable: AgentExclusions.executablePath(pid)),
                         wanted: wanted)
  }

  /// The same from facts. A background secure-input holder's exclusion lasts only while it holds,
  /// and `wanted` may predate its letting go: it is never a permanent reason, so a former holder
  /// now in front is rebuilt (and refused then if it holds in front) rather than called protected.
  static func frontWithheld(pid: pid_t, bundle: String?, url: URL?, wanted: AgentExclusions) -> String? {
    let id = bundle ?? ""
    if AgentExclusions.isHost(pid: pid, bundle: id, url: url) { return "persi_front" }
    if AgentPolicy.isDenied(id) { return "denied_app" }
    guard let url else { return nil }
    return wanted.withoutHeld.excludes(pid: pid, bundle: bundle, url: url) ? "denied_app" : nil
  }

  /// Whether a process may stay in frames: placed (bundle or executable) and not protected.
  static func open(pid: pid_t, wanted: AgentExclusions) -> Bool {
    let running = NSRunningApplication(processIdentifier: pid)
    guard let url = AgentExclusions.location(bundle: running?.bundleURL,
                                             executable: AgentExclusions.executablePath(pid)) else { return false }
    if let share = wanted.share {
      guard wanted.shared?.contains(pid) == true, share.admits(running) else { return false }
    }
    return !wanted.excludes(pid: pid, bundle: running?.bundleIdentifier, url: url)
  }

  private func build(_ generation: Int, _ display: AgentDisplayMap, _ wanted: AgentExclusions,
                     _ content: SCShareableContent?, _ error: Error?) {
    // Stop, invalidation or a fresh sample may already have settled this preparation.
    guard gate.isCurrent(generation), preparing?.generation == generation else { return }
    if preparing?.refresh != nil {
      preparing?.refresh = nil
      stopStream()
    }
    #if PERSI_FIXTURE_DIAGNOSTICS
    listedAt = now
    #endif
    guard let content, let screen = content.displays.first(where: { $0.displayID == display.displayID }) else {
      if let error, (error as NSError).code == SCStreamError.userDeclined.rawValue { onFailure?(true) }
      settle(generation, false)
      return
    }
    // Opt in known processes only, each checked now: a process that starts later, a protected
    // app among them, is never composited into a sample of this filter.
    let included = content.applications.filter { app in
      AgentCaptureRule.admits(pid: app.processID, bundle: app.bundleIdentifier) {
        Self.open(pid: $0, wanted: wanted)
      }
    }
    guard !included.isEmpty else { settle(generation, false); return }
    let filter = SCContentFilter(display: screen, including: included, exceptingWindows: [])
    let size = AgentDisplayMap.frameSize(points: filter.contentRect.size, backing: CGFloat(filter.pointPixelScale))
    let configuration = SCStreamConfiguration()
    configuration.width = size.width
    configuration.height = size.height
    configuration.minimumFrameInterval = CMTime(value: 1, timescale: 8)
    configuration.pixelFormat = kCVPixelFormatType_32BGRA
    configuration.showsCursor = false
    if wanted.share != nil { configuration.backgroundColor = Self.black }
    configuration.queueDepth = 4
    let stream = SCStream(filter: filter, configuration: configuration, delegate: self)
    do {
      try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
    } catch {
      settle(generation, false)
      return
    }
    self.stream = stream
    streaming = (display, wanted, Set(included.map(\.processID)))
    // Read before the stream starts: the "before" facts of the first sample.
    let facts = readFacts(display)
    lock.lock()
    store.invalidate()
    trail = (ObjectIdentifier(stream), [CaptureFacts(start: facts.start, end: facts.end, secure: facts.secure,
                                                     epoch: store.epoch, view: facts.view)])
    lock.unlock()
    // The owner sends a stop asked for during the start once the start answers.
    let streamID = streams.begin(SCStreamControl(stream, output: self)) { [weak self] error in
      DispatchQueue.main.async {
        guard let self else { return }
        guard self.gate.isCurrent(generation), self.stream === stream else {
          // Stopped or invalidated while the stream was starting: never report it ready.
          // The generation's waiters were settled when it ended; this call is a no-op then.
          self.settle(generation, false)
          return
        }
        if error != nil {
          self.stopStream()
          if let error, (error as NSError).code == SCStreamError.userDeclined.rawValue { self.onFailure?(true) }
        }
        self.settle(generation, error == nil)
      }
    }
    #if PERSI_FIXTURE_DIAGNOSTICS
    diagnosticStream = streamID
    #else
    _ = streamID
    #endif
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, sampleBuffer.isValid,
          let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
            as? [[SCStreamFrameInfo: Any]],
          let raw = attachments.first?[.status] as? Int,
          streams.isLive(ObjectIdentifier(stream)) else { return }
    let status = SCFrameStatus(rawValue: raw)
    let displayed = (attachments.first?[.displayTime] as? NSNumber)?.uint64Value
    let id = ObjectIdentifier(stream)
    if status == .idle {
      // Read on this serial queue, in sample order: the complete sample this idle one follows.
      let confirms = lastComplete?.stream == id ? lastComplete?.displayed : nil
      DispatchQueue.main.async { [weak self] in
        guard let self, self.stream === stream, let display = self.streaming?.display else { return }
        #if PERSI_FIXTURE_DIAGNOSTICS
        self.idleSamples += 1
        #endif
        self.admit(stream, pixels: nil, displayed: displayed, confirms: confirms, display: display)
      }
      return
    }
    guard status == .complete, let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    lastComplete = displayed.map { (id, $0) }
    // Keep NSWorkspace reads on the main queue. The display stamp still
    // has to fall strictly between the preceding and following fact reads.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.stream === stream, let display = self.streaming?.display else { return }
      self.admit(stream, pixels: pixels, displayed: displayed, confirms: nil, display: display)
    }
  }

  /// One sample on the main queue: complete with `pixels`, or idle (nothing changed since the
  /// complete sample displayed at `confirms`).
  private func admit(_ stream: SCStream, pixels: CVPixelBuffer?, displayed: UInt64?, confirms: UInt64?,
                     display: AgentDisplayMap) {
    #if PERSI_FIXTURE_DIAGNOSTICS
    if firstSampleAt == nil { firstSampleAt = now }
    #endif
    let read = readFacts(display)
    lock.lock()
    guard let held = trail, held.stream == ObjectIdentifier(stream) else {
      lock.unlock()
      return
    }
    let after = CaptureFacts(start: read.start, end: read.end, secure: read.secure, epoch: store.epoch,
                             view: read.view)
    // The newest read agrees with every one kept; a change against it ends the run.
    let verdict = CaptureAdmission.decide(before: CaptureAdmission.before(held.reads, displayed: displayed),
                                          after: after, displayed: displayed)
    let changed = held.reads.last.map { CaptureAdmission.decide(before: $0, after: after, displayed: nil) }
    #if PERSI_FIXTURE_DIAGNOSTICS
    if pixels != nil { decisions[verdict, default: 0] += 1 }
    #endif
    if verdict == .withhold || verdict == .end || changed == .withhold { store.invalidate() }
    // The next sample may use this read as its starting point. The rejected
    // sample itself is never retained in the new epoch.
    let kept = CaptureFacts(start: after.start, end: after.end, secure: after.secure, epoch: store.epoch,
                            view: after.view)
    let reads = verdict == .admit || verdict == .skip ? held.reads + [kept] : [kept]
    trail = (held.stream, Array(reads.suffix(32)))
    var late: CVPixelBuffer?
    if verdict == .admit, pixels == nil, let displayed {
      let seconds = CMTimeGetSeconds(CMClockMakeHostTimeFromSystemUnits(displayed))
      if store.newest?.displayed == confirms, seconds.isFinite {
        store.confirm(t: (seconds * 10_000).rounded() / 10, lastComplete: confirms, view: after.view,
                      epoch: after.epoch)
      } else if let held = skipped, held.stream == ObjectIdentifier(stream), held.displayed == confirms {
        late = held.pixels
      }
    }
    lock.unlock()
    let id = ObjectIdentifier(stream)
    if pixels != nil || verdict == .withhold || verdict == .end || late != nil { skipped = nil }
    if verdict == .skip, let pixels, let displayed { skipped = (id, displayed, pixels) }
    guard verdict == .admit else {
      if verdict == .end { invalidate() } else if verdict == .withhold { deliver() }
      return
    }
    guard let displayed else { return }
    guard let image = pixels ?? late else {
      deliver()
      return
    }
    // A late sample is the skipped one, shown unchanged at the idle sample's time.
    let source = pixels == nil ? confirms ?? displayed : displayed
    queue.async { [weak self] in
      self?.convert(stream, pixels: image, displayed: source, shown: displayed, after: after)
    }
  }

  /// `displayed`: the sample the pixels came from; `shown`: when they were proved on screen.
  private func convert(_ stream: SCStream, pixels: CVPixelBuffer, displayed: UInt64, shown: UInt64,
                       after: CaptureFacts) {
    var image: CGImage?
    guard VTCreateCGImageFromCVPixelBuffer(pixels, options: nil, imageOut: &image) == noErr, let image else { return }
    CVPixelBufferLockBaseAddress(pixels, .readOnly)
    let width = CVPixelBufferGetWidth(pixels)
    let height = CVPixelBufferGetHeight(pixels)
    let grid = CVPixelBufferGetBaseAddress(pixels).flatMap {
      LumaGrid(bgra: $0, width: width, height: height, bytesPerRow: CVPixelBufferGetBytesPerRow(pixels))
    }
    let detail = CVPixelBufferGetBaseAddress(pixels).flatMap {
      FineGrid(bgra: $0, width: width, height: height, bytesPerRow: CVPixelBufferGetBytesPerRow(pixels))
    }
    CVPixelBufferUnlockBaseAddress(pixels, .readOnly)
    // The compositor and mach_absolute_time use host ticks. Account for time
    // spent queued and converting the sample before the main thread sees it.
    let seconds = CMTimeGetSeconds(CMClockMakeHostTimeFromSystemUnits(shown))
    guard seconds.isFinite else { return }
    let t = (seconds * 10_000).rounded() / 10
    DispatchQueue.main.async { [weak self] in
      guard let self, let streaming = self.streaming, self.stream === stream else { return }
      // A process the filter opted in is excluded now (a reused pid): it may be in this sample.
      // Nothing from this stream is used again.
      if !self.filterStillValid() {
        self.invalidate()
        return
      }
      let base = streaming.display
      let map = AgentDisplayMap(displayID: base.displayID, origin: base.origin, size: base.size,
                                frameWidth: width, frameHeight: height)
      let visible: CGImage
      if streaming.exclusions.share != nil {
        guard let view = after.view, streaming.included.contains(view.pid),
              let masked = AgentShare.masked(image, map: map, bounds: view.regions) else {
          self.flush()
          return
        }
        visible = masked
      } else { visible = image }
      let admitted = self.admits() && width <= AgentWire.maxFrameEdge && height <= AgentWire.maxFrameEdge
      self.lock.lock()
      // A conversion may finish after a drop and a new admission. An older
      // callback must neither repopulate nor empty the replacement cache.
      guard self.store.epoch == after.epoch else { self.lock.unlock(); return }
      let frame = AgentFrame(image: visible, t: t, map: map, view: after.view, epoch: after.epoch, displayed: displayed)
      self.store.add(frame, grid: grid, admitted: admitted, epoch: after.epoch, fine: detail)
      self.lock.unlock()
      self.deliver()
    }
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    // Once per stream, and never for one this helper is already ending.
    guard streams.systemStopped(ObjectIdentifier(stream), error: error) else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self, self.stream === stream else { return }
      self.invalidate()
      self.onFailure?((error as NSError).code == SCStreamError.userDeclined.rawValue)
    }
  }

  /// Answers every waiter that is due. The waiter lists are reassigned before any callback runs,
  /// so a callback may flush, wait again or stop: a nested call sees only the waiters still
  /// waiting and every waiter answers exactly once.
  private func deliver() {
    if let pending = preparing, let refresh = pending.refresh, let stream,
       let frame = lock.withLock({ store.newest }), frame.map.displayID == pending.display,
       refresh.accepts(frame, nowMs: helperTime, current: currentFrame),
       streams.isLive(ObjectIdentifier(stream)), includes(frame.view?.pid),
       filterStillValid(exclusionsNow()), admits() {
      #if PERSI_FIXTURE_DIAGNOSTICS
      preparationMs = Int(((now - preparationStarted) * 1000).rounded())
      reportSamples("late-frame")
      #endif
      // Settle before taking the waiter snapshot: a callback can request a frame or stop.
      settle(pending.generation, true)
    }
    lock.lock()
    let frame = store.newest
    let snapshot = store
    lock.unlock()
    let time = now
    var answers: [() -> Void] = []
    frameWaiters = frameWaiters.filter { waiter in
      #if PERSI_FIXTURE_DIAGNOSTICS
      if frame?.map.displayID == waiter.display { reportSamples("available") }
      else if time >= waiter.deadline { reportSamples("deadline") }
      #endif
      if let frame, frame.map.displayID == waiter.display { answers.append { waiter.done(frame) }; return false }
      if time >= waiter.deadline { answers.append { waiter.done(nil) }; return false }
      return true
    }
    let stamp = helperTime
    changeWaiters = changeWaiters.filter { waiter in
      // During a pointed lesson hover and unrelated repainting must not use
      // up the learner's wait. Compare from the click or key, never before it.
      let action = waiter.actionTime?()
      let change = snapshot.change(after: max(waiter.after, action ?? waiter.after), epoch: waiter.epoch,
                                   region: waiter.region)
      let answer = { (value: FrameStore.Change) in answers.append { waiter.done(value, stamp) } }
      if waiter.actionTime != nil && action == nil && change != .lost {
        if time >= waiter.deadline { answer(.pending); return false }
        return true
      }
      if change != .pending { answer(change); return false }
      if time >= waiter.deadline { answer(.pending); return false }
      return true
    }
    answers.forEach { $0() }
    // After the callbacks: one of them may have added or settled waiters.
    if frameWaiters.isEmpty && changeWaiters.isEmpty {
      timer?.invalidate()
      timer = nil
    } else if timer == nil {
      timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in self?.deliver() }
    }
  }

  func watchGuide(_ area: CGRect?, localOnly: Bool = false) {
    lock.lock()
    store.watch(area, localOnly: localOnly)
    lock.unlock()
  }

  /// An AX change and the frame waiter need the same surviving comparison frame.
  func canCompare(_ wait: (after: Double, epoch: Int)) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return store.epoch == wait.epoch && store.recent.contains { $0.t <= wait.after }
  }

  func latest(for display: UInt32, wait: TimeInterval, completion: @escaping (AgentFrame?) -> Void) {
    frameWaiters.append((display, now + wait, completion))
    deliver()
  }

  /// `.changed` with the change time, `.lost` when the frames it compares with were dropped (an
  /// invalidation, a withheld moment), or `.pending` when the timeout passed with no change.
  @discardableResult func waitChange(after: Double, timeout: TimeInterval, actionTime: (() -> Double?)? = nil,
                  region: (rect: CGRect, width: Int, height: Int)? = nil,
                  completion: @escaping (FrameStore.Change, Double) -> Void) -> (after: Double, epoch: Int) {
    lock.lock()
    let epoch = store.epoch
    lock.unlock()
    // A freshly authorized wait lasts for its own bounded deadline even
    // when planning or typing already used up most of the idle lease.
    leaseUntil = max(leaseUntil, now + timeout + 0.25)
    changeWaiters.append((after, epoch, now + timeout, actionTime, region, completion))
    deliver()
    return (after, epoch)
  }

  private func stopStream() {
    if let stream { streams.end(ObjectIdentifier(stream)) }
    stream = nil
    streaming = nil
    skipped = nil
    lock.lock()
    trail = nil
    store.invalidate()
    lock.unlock()
  }

  func stop() {
    gate.stop()
    endGeneration()
  }

  /// JPEG around quality 0.7, lower only when the record would not fit. Never resized here, so the
  /// frame size stays the one the observation maps with.
  static func encode(_ image: CGImage, budget: Int) -> String? {
    for quality in [0.7, 0.5, 0.3, 0.15] {
      let data = NSMutableData()
      guard let destination = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil) else {
        return nil
      }
      CGImageDestinationAddImage(destination, image,
                                 [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
      guard CGImageDestinationFinalize(destination) else { return nil }
      let text = (data as Data).base64EncodedString()
      if text.utf8.count <= budget { return text }
    }
    return nil
  }
}
