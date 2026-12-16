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

  /// An integrated terminal by role or by name, as safetyRules.ts `isTerminalFocus` reads it.
  static func isTerminalElement(role: String, name: String) -> Bool {
    role.range(of: "terminal", options: .caseInsensitive) != nil
      || name.range(of: #"\bterminal\b"#, options: [.regularExpression, .caseInsensitive]) != nil
  }
}

/// The host app family (this helper, its parent and every process inside the parent's app
/// bundle) and every running protected app. A protected app that starts or quits changes the
/// value, so the capture filter is rebuilt before the next frame is used.
struct AgentExclusions: Equatable {
  let pids: Set<pid_t>
  let hostRoot: String?
  /// Bundles of running protected apps: any process inside one (a login item, a browser helper)
  /// is excluded with it, whatever its own bundle id.
  var deniedRoots: Set<String> = []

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

  static func current() -> AgentExclusions {
    let apps = NSWorkspace.shared.runningApplications.map { app in
      (pid: app.processIdentifier, bundle: app.bundleIdentifier ?? "",
       path: app.bundleURL?.standardizedFileURL.path ?? app.executableURL?.standardizedFileURL.path)
    }
    return make(apps: apps, own: [getpid(), getppid()], root: host?.standardizedFileURL.path)
  }

  static func make(apps: [(pid: pid_t, bundle: String, path: String?)], own: Set<pid_t>, root: String?)
    -> AgentExclusions {
    let denied = Set(apps.compactMap { app in AgentPolicy.isDenied(app.bundle) ? app.path : nil })
    var pids = own
    for app in apps where inside(app.path, root) || AgentPolicy.isDenied(app.bundle)
      || denied.contains(where: { inside(app.path, $0) }) {
      pids.insert(app.pid)
    }
    return AgentExclusions(pids: pids, hostRoot: root, deniedRoots: denied)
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
      || deniedRoots.contains { Self.inside(path, $0) }
  }

  static func isHost(pid: pid_t, bundle: String, url: URL?) -> Bool {
    pid == getpid() || pid == getppid() || AgentPolicy.isPersi(bundle)
      || inside(url?.standardizedFileURL.path, host?.standardizedFileURL.path)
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

/// The front process and its first visible normal window at sampling time.
struct CaptureView: Equatable {
  let pid: pid_t
  /// Front to back on the display being sampled. Keeping the order means
  /// swapping two documents invalidates the image even with the same PID.
  let windows: [UInt32]

  init(pid: pid_t, windows: [UInt32]) {
    self.pid = pid
    self.windows = windows
  }

  func matches(pid: pid_t, window: UInt32?) -> Bool {
    self.pid == pid && (window.map { windows.contains($0) } ?? true)
  }
}

struct AgentFrame {
  let image: CGImage
  let t: Double
  let map: AgentDisplayMap
  var view: CaptureView? = nil
  var owners: Set<pid_t>? = nil
  var epoch: Int = 0

  func usable(in current: CaptureView?, owners currentOwners: Set<pid_t>?, epoch: Int, nowMs: Double) -> Bool {
    owners != nil && owners == currentOwners && view != nil && current == view
      && epoch == self.epoch && nowMs >= t && nowMs - t <= 2500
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
    case lost
    case pending
  }

  /// Ends the epoch: every cached frame goes, and every sample read before now is refused.
  mutating func invalidate() {
    epoch += 1
    newest = nil
    recent.removeAll()
    watch(nil)
  }

  /// Same as `invalidate`: no drop of cached frames keeps the epoch.
  mutating func flush() { invalidate() }

  /// `epoch` is the one read with the sample's facts on the capture queue; nil is never admitted.
  mutating func add(_ frame: AgentFrame, grid: LumaGrid?, admitted: Bool, epoch captured: Int?) {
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
  }

  /// A change wait registered in `epoch` for a change after `after`. It needs a frame at or before
  /// `after` in this epoch to compare with; without one it cannot prove anything.
  func change(after: Double, epoch started: Int) -> Change {
    guard started == epoch, let base = recent.last(where: { $0.t <= after }) else { return .lost }
    if let prior = patches.last(where: { $0.t <= after }),
       let t = patches.first(where: { $0.t > after && $0.patch.changed(from: prior.patch) })?.t {
      return .atTarget(t)
    }
    // An insertion needs evidence inside the field. Another window repainting
    // cannot prove a key landed, even if the field was too small to sample.
    if localOnly { return .pending }
    if let t = recent.first(where: { $0.t > after && $0.grid.changed(from: base.grid) })?.t { return .changed(t) }
    return .pending
  }
}

/// Round 3, third pass, C3: one read of everything a sample depends on, taken on the capture
/// queue. `start` and `end` bracket the read on the host clock (mach absolute time), the same clock
/// ScreenCaptureKit stamps a frame's display time with.
struct CaptureFacts: Equatable {
  let start: UInt64
  let end: UInt64
  /// Owners of on-screen windows, or nil when the window server gave no list.
  let owners: Set<pid_t>?
  let secure: Bool
  let epoch: Int
  var view: CaptureView? = nil
}

/// The one rule that decides whether a captured sample may be used (C3). A sample is admitted
/// only when facts were read completely before it was displayed and again after, both owner sets
/// are known, equal and made only of allowed processes (excluded by the filter that was actually
/// built, or checked as unprotected when it was built), secure input was off at both reads, and no
/// epoch ended between them. Anything else withholds: unknown is never treated as fine.
enum CaptureAdmission {
  enum Verdict: Equatable {
    case admit
    /// Drop this sample only: its timing is unproved or something changed around it.
    case skip
    /// Drop this sample and every cached frame on a withheld or changed view.
    case withhold
    /// Drop everything and end the stream: the filter must be rebuilt before another frame.
    case end
  }

  static func decide(before: CaptureFacts?, after: CaptureFacts, displayed: UInt64?, allowed: Set<pid_t>)
    -> Verdict {
    guard let before, let known = before.owners, let now = after.owners else { return .end }
    // An owner the built filter neither excludes nor checked may be a protected app.
    guard known.isSubset(of: allowed), now.isSubset(of: allowed) else { return .end }
    // Invalidate even if this particular sample also has bad timing. Otherwise
    // a waiting observe can reuse the previous front window.
    guard !before.secure, !after.secure, known == now, before.view == after.view else { return .withhold }
    guard let displayed, before.end < displayed, displayed < after.start else { return .skip }
    guard before.epoch == after.epoch else { return .skip }
    return .admit
  }

  /// Which window owners a filter built now makes safe. Every process the system listed for the
  /// filter is either excluded by it or was checked and found unprotected (one that cannot be
  /// placed is excluded). `others` are on-screen owners the list lacked, each with whether it was
  /// read and found unprotected; the filter cannot exclude them, so a protected or unreadable one
  /// is not allowed. A requested exclusion the list lacked counts for nothing.
  static func allowed(listed: Set<pid_t>, others: [(pid: pid_t, open: Bool)]) -> Set<pid_t> {
    listed.union(others.filter { $0.open && !listed.contains($0.pid) }.map(\.pid))
  }
}

enum CaptureOwners {
  /// Both identities come from one ordered list. A change of foreground
  /// process during the read makes it indeterminate.
  static func view(pid: pid_t, rows: [[String: Any]], display: CGRect) -> CaptureView {
    let windows: [UInt32] = rows.compactMap { row in
      guard row[kCGWindowOwnerPID as String] as? pid_t == pid,
            row[kCGWindowLayer as String] as? Int == 0,
            (row[kCGWindowAlpha as String] as? Double ?? 1) > 0,
            let bounds = row[kCGWindowBounds as String] as? NSDictionary,
            let rect = CGRect(dictionaryRepresentation: bounds), rect.width >= 8, rect.height >= 8,
            rect.intersects(display) else { return nil }
      return row[kCGWindowNumber as String] as? UInt32
    }
    return CaptureView(pid: pid, windows: windows)
  }

  static func read(_ map: AgentDisplayMap) -> (owners: Set<pid_t>?, view: CaptureView?) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier,
          let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]],
          NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { return (nil, nil) }
    let owners = Set(rows.compactMap { $0[kCGWindowOwnerPID as String] as? pid_t })
    // Keep the full owner set for protected-app admission, even for helper
    // windows that cannot be the focused document on this display.
    return (owners, view(pid: pid, rows: rows, display: CGRect(origin: map.origin, size: map.size)))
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
  var focusOnOtherDisplay = false

  func permitsOnDisplay(_ command: AgentCommand) -> Bool {
    guard focusOnOtherDisplay else { return true }
    // App launch is independent of keyboard focus. Never route an input
    // event to a window that was absent from this display's image.
    switch command {
    case .open, .wait: return true
    default: return false
    }
  }

  func element(_ n: Int) -> AgentElement? { elements.first { $0.n == n } }

  /// A changed display, scale or origin, or an old observation, makes every effect on it stale.
  func stale(display current: AgentDisplayMap?, now: TimeInterval) -> Bool {
    current != map || now - created > 120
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
  var exclusions = AgentExclusions(pids: [], hostRoot: nil)
  var onFailure: ((Bool) -> Void)?
  /// Whether a frame arriving now may be kept; false while capture is withheld.
  var admits: () -> Bool = { true }
  private let queue = DispatchQueue(label: "persi.agent.capture", qos: .userInitiated)
  private var stream: SCStream?
  private var streaming: (display: AgentDisplayMap, exclusions: AgentExclusions)?
  /// The preparation in flight: its generation and everyone waiting on it.
  private var preparing: (generation: Int, callbacks: [(Bool) -> Void])?
  /// A stop or an invalidation ends every callback of the older generation.
  private var gate = CaptureGate()
  /// The filter the current stream was built with; a frame is used only under the current one.
  var current: AgentExclusions? { streaming?.exclusions }
  private let lock = NSLock()
  private var store = FrameStore()
  /// Under `lock`, for the capture queue: the stream the facts belong to, the owners its filter
  /// makes safe, and the last facts read for it (the "before" of the next sample).
  private var trail: (stream: ObjectIdentifier, allowed: Set<pid_t>, last: CaptureFacts)?
  /// The window owners on screen now; a test replaces it.
  var windowStateNow = CaptureOwners.read
  private var frameWaiters: [(display: UInt32, deadline: TimeInterval, done: (AgentFrame?) -> Void)] = []
  private var changeWaiters: [(after: Double, epoch: Int, deadline: TimeInterval,
                               actionTime: (() -> Double?)?, done: (FrameStore.Change, Double) -> Void)] = []
  private var timer: Timer?
  private var leaseUntil: TimeInterval = 0

  #if PERSI_FIXTURE_DIAGNOSTICS
  // Main queue only. Count sample decisions per stream in the opt-in test.
  // Never log pixels, labels, window identifiers or application names.
  private var preparationStarted: TimeInterval = 0
  private var preparationMs = 0
  private var idleSamples = 0
  private var decisions: [CaptureAdmission.Verdict: Int] = [:]
  private func reportSamples(_ result: String) {
    let counts = "complete=\(decisions.values.reduce(0, +)) idle=\(idleSamples) "
      + "admit=\(decisions[.admit, default: 0]) skip=\(decisions[.skip, default: 0]) "
      + "withhold=\(decisions[.withhold, default: 0]) end=\(decisions[.end, default: 0])"
    fputs("capture \(result) prepareMs=\(preparationMs) \(counts)\n", stderr)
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
    let state = windowStateNow(frame.map)
    lock.lock()
    defer { lock.unlock() }
    return frame.usable(in: state.view, owners: state.owners, epoch: store.epoch, nowMs: helperTime)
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
  var exclusionsNow: () -> AgentExclusions = AgentExclusions.current

  /// Reads the facts a sample depends on, bracketed on the host clock.
  private func readFacts(_ display: AgentDisplayMap) -> CaptureFacts {
    let start = mach_absolute_time()
    let state = windowStateNow(display)
    let secure = IsSecureEventInputEnabled()
    return CaptureFacts(start: start, end: mach_absolute_time(), owners: state.owners,
                        secure: secure, epoch: 0, view: state.view)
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

  /// A process that starts or quits and that the current filter excludes, or might have to:
  /// a protected app, the host family, or one whose bundle cannot be named.
  func affects(pid: pid_t, bundle: String?, url: URL?) -> Bool {
    // While a preparation lists apps there is no stream yet: judge by the filter it will build.
    guard let current = streaming?.exclusions ?? (preparing != nil ? exclusions : nil) else { return false }
    return (bundle ?? "").isEmpty || current.excludes(pid: pid, bundle: bundle, url: url)
  }

  /// A running stream without an admitted image can emit only idle samples
  /// indefinitely. A stream still starting is coalesced separately below.
  static func reusable(_ frame: AgentFrame?, nowMs: Double, current: (AgentFrame) -> Bool) -> Bool {
    guard let frame, nowMs >= frame.t, nowMs - frame.t < 1500 else { return false }
    return current(frame)
  }

  func prepare(display: AgentDisplayMap?, completion: @escaping (Bool) -> Void) {
    guard let display, !gate.stopped else { completion(false); return }
    leaseUntil = now + 12
    if var pending = preparing {
      pending.callbacks.append(completion)
      preparing = pending
      return
    }
    if let streaming, streaming.display == display, streaming.exclusions == exclusions, stream != nil {
      lock.lock()
      let cached = store.newest
      lock.unlock()
      // A static desktop can stop producing complete samples. Rebuild once
      // for a fresh first frame rather than relabelling an old frame.
      if Self.reusable(cached, nowMs: helperTime, current: currentFrame) {
        completion(true)
        return
      }
    }
    stopStream()
    #if PERSI_FIXTURE_DIAGNOSTICS
    preparationStarted = now
    preparationMs = 0
    decisions.removeAll()
    idleSamples = 0
    #endif
    let wanted = exclusions
    let generation = gate.begin()
    preparing = (generation, [completion])
    // A preparation that has not settled by its deadline fails, never hangs its callers.
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.prepareDeadline) { [weak self] in
      guard let self, self.preparing?.generation == generation else { return }
      self.invalidate()
    }
    // Read before the system lists apps: the "before" facts of the first sample.
    let facts = readFacts(display)
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { [weak self] content, error in
      DispatchQueue.main.async { self?.build(generation, display, wanted, facts, content, error) }
    }
  }

  /// Seconds a preparation may take; under the desktop's 5 s observe deadline.
  static let prepareDeadline: TimeInterval = 3

  /// Whether a process may stay in frames: placed (bundle or executable) and not protected.
  static func open(pid: pid_t, wanted: AgentExclusions) -> Bool {
    let running = NSRunningApplication(processIdentifier: pid)
    guard let url = AgentExclusions.location(bundle: running?.bundleURL,
                                             executable: AgentExclusions.executablePath(pid)) else { return false }
    return !wanted.excludes(pid: pid, bundle: running?.bundleIdentifier, url: url)
  }

  private func build(_ generation: Int, _ display: AgentDisplayMap, _ wanted: AgentExclusions,
                     _ facts: CaptureFacts,
                     _ content: SCShareableContent?, _ error: Error?) {
    // Stopped or invalidated while the system listed windows: that already settled the waiters.
    guard gate.isCurrent(generation) else { return }
    guard let content, let screen = content.displays.first(where: { $0.displayID == display.displayID }) else {
      if let error, (error as NSError).code == SCStreamError.userDeclined.rawValue { onFailure?(true) }
      settle(generation, false)
      return
    }
    // Opt in known processes only. A protected app that appears and disappears between
    // the two owner reads must also be absent from the compositor's output.
    let included = content.applications.filter { app in
      !AgentPolicy.isDenied(app.bundleIdentifier) && Self.open(pid: app.processID, wanted: wanted)
    }
    guard !included.isEmpty else { settle(generation, false); return }
    let listed = Set(content.applications.map(\.processID))
    let others = (facts.owners ?? []).subtracting(listed).map { ($0, Self.open(pid: $0, wanted: wanted)) }
    let allowed = CaptureAdmission.allowed(listed: listed, others: others.map { (pid: $0.0, open: $0.1) })
    let filter = SCContentFilter(display: screen, including: included, exceptingWindows: [])
    let size = AgentDisplayMap.frameSize(points: filter.contentRect.size, backing: CGFloat(filter.pointPixelScale))
    let configuration = SCStreamConfiguration()
    configuration.width = size.width
    configuration.height = size.height
    configuration.minimumFrameInterval = CMTime(value: 1, timescale: 8)
    configuration.pixelFormat = kCVPixelFormatType_32BGRA
    configuration.showsCursor = false
    configuration.queueDepth = 4
    let stream = SCStream(filter: filter, configuration: configuration, delegate: self)
    do {
      try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
    } catch {
      settle(generation, false)
      return
    }
    self.stream = stream
    streaming = (display, wanted)
    lock.lock()
    store.invalidate()
    trail = (ObjectIdentifier(stream), allowed,
             CaptureFacts(start: facts.start, end: facts.end, owners: facts.owners, secure: facts.secure,
                          epoch: store.epoch, view: facts.view))
    lock.unlock()
    stream.startCapture { [weak self] error in
      DispatchQueue.main.async {
        guard let self else {
          stream.stopCapture(completionHandler: nil)
          return
        }
        guard self.gate.isCurrent(generation), self.stream === stream else {
          // Stopped or invalidated while the stream was starting: end it, never report it ready.
          // The generation's waiters were settled when it ended; this call is a no-op then.
          stream.stopCapture(completionHandler: nil)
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
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, sampleBuffer.isValid,
          let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
            as? [[SCStreamFrameInfo: Any]],
          let raw = attachments.first?[.status] as? Int else { return }
    #if PERSI_FIXTURE_DIAGNOSTICS
    if SCFrameStatus(rawValue: raw) == .idle {
      DispatchQueue.main.async { [weak self] in
        guard let self, self.stream === stream else { return }
        self.idleSamples += 1
      }
    }
    #endif
    guard SCFrameStatus(rawValue: raw) == .complete,
          let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    // Keep NSWorkspace reads on the main queue. The display stamp still
    // has to fall strictly between the preceding and following fact reads.
    let displayed = (attachments.first?[.displayTime] as? NSNumber)?.uint64Value
    DispatchQueue.main.async { [weak self] in
      guard let self, self.stream === stream, let display = self.streaming?.display else { return }
      self.admit(stream, pixels: pixels, displayed: displayed, display: display)
    }
  }

  private func admit(_ stream: SCStream, pixels: CVPixelBuffer, displayed: UInt64?, display: AgentDisplayMap) {
    let read = readFacts(display)
    lock.lock()
    guard let held = trail, held.stream == ObjectIdentifier(stream) else {
      lock.unlock()
      return
    }
    let after = CaptureFacts(start: read.start, end: read.end, owners: read.owners, secure: read.secure,
                             epoch: store.epoch, view: read.view)
    let verdict = CaptureAdmission.decide(before: held.last, after: after, displayed: displayed, allowed: held.allowed)
    #if PERSI_FIXTURE_DIAGNOSTICS
    decisions[verdict, default: 0] += 1
    if verdict == .end {
      let prior = held.last.owners?.subtracting(held.allowed).count ?? -1
      let current = after.owners?.subtracting(held.allowed).count ?? -1
      fputs("outsideFilter before=\(prior) after=\(current)\n", stderr)
    }
    #endif
    if verdict == .withhold || verdict == .end { store.invalidate() }
    // The next sample may use this read as its starting point. The rejected
    // sample itself is never retained in the new epoch.
    trail = (held.stream, held.allowed, CaptureFacts(start: after.start, end: after.end, owners: after.owners,
             secure: after.secure, epoch: store.epoch, view: after.view))
    lock.unlock()
    guard verdict == .admit else {
      if verdict == .end { invalidate() } else if verdict == .withhold { deliver() }
      return
    }
    guard let displayed else { return }
    queue.async { [weak self] in
      self?.convert(stream, pixels: pixels, displayed: displayed, after: after)
    }
  }

  private func convert(_ stream: SCStream, pixels: CVPixelBuffer, displayed: UInt64, after: CaptureFacts) {
    var image: CGImage?
    guard VTCreateCGImageFromCVPixelBuffer(pixels, options: nil, imageOut: &image) == noErr, let image else { return }
    CVPixelBufferLockBaseAddress(pixels, .readOnly)
    let width = CVPixelBufferGetWidth(pixels)
    let height = CVPixelBufferGetHeight(pixels)
    let grid = CVPixelBufferGetBaseAddress(pixels).flatMap {
      LumaGrid(bgra: $0, width: width, height: height, bytesPerRow: CVPixelBufferGetBytesPerRow(pixels))
    }
    CVPixelBufferUnlockBaseAddress(pixels, .readOnly)
    // The compositor and mach_absolute_time use host ticks. Account for time
    // spent queued and converting the sample before the main thread sees it.
    let seconds = CMTimeGetSeconds(CMClockMakeHostTimeFromSystemUnits(displayed))
    guard seconds.isFinite else { return }
    let t = (seconds * 10_000).rounded() / 10
    DispatchQueue.main.async { [weak self] in
      guard let self, let streaming = self.streaming, self.stream === stream else { return }
      // The running set differs from the one the filter was built with: a protected window may
      // be in this sample. Nothing from this stream is used again.
      if self.exclusionsNow() != streaming.exclusions {
        self.invalidate()
        return
      }
      let base = streaming.display
      let map = AgentDisplayMap(displayID: base.displayID, origin: base.origin, size: base.size,
                                frameWidth: width, frameHeight: height)
      let admitted = self.admits() && width <= AgentWire.maxFrameEdge && height <= AgentWire.maxFrameEdge
      self.lock.lock()
      // A conversion may finish after a drop and a new admission. An older
      // callback must neither repopulate nor empty the replacement cache.
      guard self.store.epoch == after.epoch else { self.lock.unlock(); return }
      let frame = AgentFrame(image: image, t: t, map: map, view: after.view, owners: after.owners, epoch: after.epoch)
      self.store.add(frame, grid: grid, admitted: admitted, epoch: after.epoch)
      self.lock.unlock()
      self.deliver()
    }
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.stream === stream else { return }
      self.invalidate()
      self.onFailure?((error as NSError).code == SCStreamError.userDeclined.rawValue)
    }
  }

  private func deliver() {
    lock.lock()
    let frame = store.newest
    let snapshot = store
    lock.unlock()
    let time = now
    frameWaiters = frameWaiters.filter { waiter in
      #if PERSI_FIXTURE_DIAGNOSTICS
      if frame?.map.displayID == waiter.display { reportSamples("available") }
      else if time >= waiter.deadline { reportSamples("deadline") }
      #endif
      if let frame, frame.map.displayID == waiter.display { waiter.done(frame); return false }
      if time >= waiter.deadline { waiter.done(nil); return false }
      return true
    }
    changeWaiters = changeWaiters.filter { waiter in
      // During a pointed lesson hover and unrelated repainting must not use
      // up the learner's wait. Compare from the click or key, never before it.
      let action = waiter.actionTime?()
      let change = snapshot.change(after: max(waiter.after, action ?? waiter.after), epoch: waiter.epoch)
      if waiter.actionTime != nil && action == nil && change != .lost {
        if time >= waiter.deadline { waiter.done(.pending, helperTime); return false }
        return true
      }
      if change != .pending { waiter.done(change, helperTime); return false }
      if time >= waiter.deadline { waiter.done(.pending, helperTime); return false }
      return true
    }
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

  func latest(for display: UInt32, wait: TimeInterval, completion: @escaping (AgentFrame?) -> Void) {
    frameWaiters.append((display, now + wait, completion))
    deliver()
  }

  /// `.changed` with the change time, `.lost` when the frames it compares with were dropped (an
  /// invalidation, a withheld moment), or `.pending` when the timeout passed with no change.
  func waitChange(after: Double, timeout: TimeInterval, actionTime: (() -> Double?)? = nil,
                  completion: @escaping (FrameStore.Change, Double) -> Void) {
    lock.lock()
    let epoch = store.epoch
    lock.unlock()
    // A freshly authorized wait lasts for its own bounded deadline even
    // when planning or typing already used up most of the idle lease.
    leaseUntil = max(leaseUntil, now + timeout + 0.25)
    changeWaiters.append((after, epoch, now + timeout, actionTime, completion))
    deliver()
  }

  private func stopStream() {
    stream?.stopCapture(completionHandler: nil)
    stream = nil
    streaming = nil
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
