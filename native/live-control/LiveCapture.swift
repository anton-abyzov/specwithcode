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
    guard CGRect(origin: origin, size: size).contains(q) else { return nil }
    return frame(fromQuartz: q)
  }
}

enum AgentDisplays {
  static var primaryHeight: CGFloat { NSScreen.screens.first?.frame.maxY ?? 0 }

  static func map(screen: NSScreen) -> AgentDisplayMap? {
    guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else {
      return nil
    }
    let id = number.uint32Value
    let bounds = CGDisplayBounds(id)
    guard bounds.width > 0, bounds.height > 0 else { return nil }
    return AgentDisplayMap(displayID: id, origin: bounds.origin, size: bounds.size, backing: screen.backingScaleFactor)
  }

  static func underPointer() -> AgentDisplayMap? {
    let mouse = NSEvent.mouseLocation
    guard let screen = NSScreen.screens.first(where: { NSMouseInRect(mouse, $0.frame, false) }) else { return nil }
    return map(screen: screen)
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

struct AgentFrame {
  let image: CGImage
  let t: Double
  let map: AgentDisplayMap
}

/// The newest frame and recent luma grids, in memory only. A frame that arrives while capture is
/// withheld (secure input, lock, Persi or a protected app in front) is dropped with every frame
/// before it, so a later `observe` never returns the screen as it was then. Pure.
struct FrameStore {
  private(set) var newest: AgentFrame?
  private(set) var recent: [(t: Double, grid: LumaGrid)] = []
  /// Round 2, C3: bumped whenever continuity of what the filter excludes is lost (a protected app
  /// started or quit, secure input, a withheld moment). A sample keeps the epoch it was captured
  /// under and is dropped when that is no longer the current one.
  private(set) var epoch = 0

  /// Ends the epoch: every cached frame goes, and every sample captured before now is refused.
  mutating func invalidate() {
    epoch += 1
    flush()
  }

  /// `epoch` is the one read when the sample was captured, on the capture queue.
  mutating func add(_ frame: AgentFrame, grid: LumaGrid?, admitted: Bool, epoch captured: Int? = nil) {
    guard admitted, captured.map({ $0 == epoch }) ?? true else {
      flush()
      return
    }
    newest = frame
    if let grid {
      recent.append((frame.t, grid))
      if recent.count > 64 { recent.removeFirst(recent.count - 64) }
    }
  }

  mutating func flush() {
    newest = nil
    recent.removeAll()
  }
}

/// Round 3, C3: which processes own windows on screen, read from the window server itself rather
/// than from launch notifications. A sample is used only when every window owner on screen was
/// already on screen when the filter was built, or is excluded by it: a protected app that opened
/// a window since (before its launch notice ran, or while the running list lagged) refuses the
/// sample and ends the stream, so the next look rebuilds the filter and waits for a fresh frame.
enum CaptureOwners {
  static func admit(now: Set<pid_t>?, known: Set<pid_t>?, excluded: Set<pid_t>) -> Bool {
    guard let now, let known else { return false }
    return now.subtracting(excluded).isSubset(of: known)
  }

  /// Owners of on-screen windows, or nil when the window server gives no list.
  static func onScreen() -> Set<pid_t>? {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]
    else { return nil }
    return Set(rows.compactMap { $0[kCGWindowOwnerPID as String] as? pid_t })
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

  func isCurrent(_ value: Int) -> Bool { !stopped && value == generation }
}

/// ScreenCaptureKit stream of one display, at most 4 frames a second. The newest complete frame
/// stays in memory only. Persi, this helper and denylisted apps are excluded before encoding.
@available(macOS 14, *)
final class LiveCapture: NSObject, SCStreamOutput, SCStreamDelegate {
  var exclusions = AgentExclusions(pids: [], hostRoot: nil)
  var onFailure: ((Bool) -> Void)?
  /// Whether a frame arriving now may be kept; false while capture is withheld.
  var admits: () -> Bool = { true }
  private let queue = DispatchQueue(label: "persi.agent.capture", qos: .userInitiated)
  private var stream: SCStream?
  private var streaming: (display: AgentDisplayMap, exclusions: AgentExclusions)?
  private var preparing: [(Bool) -> Void] = []
  /// A stop or a replaced preparation ends every callback of the older generation.
  private var gate = CaptureGate()
  /// The filter the current stream was built with; a frame is used only under the current one.
  var current: AgentExclusions? { streaming?.exclusions }
  private let lock = NSLock()
  private var store = FrameStore()
  /// Round 3, C3: window owners on screen before the filter was listed, and the processes it
  /// excludes; read on the capture queue under `lock`.
  private var knownOwners: Set<pid_t>?
  private var excludedOwners: Set<pid_t> = []
  /// The window owners on screen now; a test replaces it.
  var windowOwnersNow: () -> Set<pid_t>? = CaptureOwners.onScreen
  private var frameWaiters: [(display: UInt32, deadline: TimeInterval, done: (AgentFrame?) -> Void)] = []
  private var changeWaiters: [(after: Double, deadline: TimeInterval, done: (Bool, Double) -> Void)] = []
  private var timer: Timer?

  private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
  private var helperTime: Double { (now * 10_000).rounded() / 10 }

  /// Drops every cached frame and refuses every sample captured before now; the next `latest`
  /// waits for a new one.
  func flush() {
    lock.lock()
    store.invalidate()
    lock.unlock()
  }

  /// The running exclusions now; a test replaces it.
  var exclusionsNow: () -> AgentExclusions = AgentExclusions.current

  /// Round 2, C3: what the filter excludes may have changed and changed back. The stream and every
  /// queued or cached sample end; the next `observe` rebuilds the filter and waits for a fresh
  /// complete frame from the new stream.
  func invalidate() {
    lock.lock()
    store.invalidate()
    lock.unlock()
    stopStream()
  }

  /// A process that starts or quits and that the current filter excludes, or might have to:
  /// a protected app, the host family, or one whose bundle cannot be named.
  func affects(pid: pid_t, bundle: String?, url: URL?) -> Bool {
    guard let current = streaming?.exclusions else { return false }
    return (bundle ?? "").isEmpty || current.excludes(pid: pid, bundle: bundle, url: url)
  }

  func prepare(display: AgentDisplayMap?, completion: @escaping (Bool) -> Void) {
    guard let display, !gate.stopped else { completion(false); return }
    if let streaming, streaming.display == display, streaming.exclusions == exclusions, stream != nil {
      completion(true)
      return
    }
    preparing.append(completion)
    guard preparing.count == 1 else { return }
    stopStream()
    let wanted = exclusions
    let generation = gate.begin()
    // Read before the system lists apps: a window that appears after this is new to the filter.
    let owners = windowOwnersNow()
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { [weak self] content, error in
      DispatchQueue.main.async { self?.build(generation, display, wanted, owners, content, error) }
    }
  }

  private func finish(_ ok: Bool) {
    let callbacks = preparing
    preparing.removeAll()
    callbacks.forEach { $0(ok) }
  }

  private func build(_ generation: Int, _ display: AgentDisplayMap, _ wanted: AgentExclusions,
                     _ owners: Set<pid_t>?, _ content: SCShareableContent?, _ error: Error?) {
    // Stopped or replaced while the system listed windows: nothing starts.
    guard gate.isCurrent(generation) else { return }
    guard let content, let screen = content.displays.first(where: { $0.displayID == display.displayID }) else {
      if let error, (error as NSError).code == SCStreamError.userDeclined.rawValue { onFailure?(true) }
      finish(false)
      return
    }
    let excluded = content.applications.filter { app in
      wanted.excludes(pid: app.processID, bundle: app.bundleIdentifier,
                      url: AgentExclusions.location(
                        bundle: NSRunningApplication(processIdentifier: app.processID)?.bundleURL,
                        executable: AgentExclusions.executablePath(app.processID)))
    }
    let filter = SCContentFilter(display: screen, excludingApplications: excluded, exceptingWindows: [])
    let size = AgentDisplayMap.frameSize(points: filter.contentRect.size, backing: CGFloat(filter.pointPixelScale))
    let configuration = SCStreamConfiguration()
    configuration.width = size.width
    configuration.height = size.height
    configuration.minimumFrameInterval = CMTime(value: 1, timescale: 4)
    configuration.pixelFormat = kCVPixelFormatType_32BGRA
    configuration.showsCursor = false
    configuration.queueDepth = 4
    let stream = SCStream(filter: filter, configuration: configuration, delegate: self)
    do {
      try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
    } catch {
      finish(false)
      return
    }
    self.stream = stream
    streaming = (display, wanted)
    lock.lock()
    knownOwners = owners
    excludedOwners = wanted.pids.union(excluded.map(\.processID))
    lock.unlock()
    flush()
    stream.startCapture { [weak self] error in
      DispatchQueue.main.async {
        guard let self else {
          stream.stopCapture(completionHandler: nil)
          return
        }
        guard self.gate.isCurrent(generation), self.stream === stream else {
          // Stop came while the stream was starting: end it, never report it ready.
          stream.stopCapture(completionHandler: nil)
          return
        }
        if error != nil {
          self.stopStream()
          if let error, (error as NSError).code == SCStreamError.userDeclined.rawValue { self.onFailure?(true) }
        }
        self.finish(error == nil)
      }
    }
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, sampleBuffer.isValid,
          let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
            as? [[SCStreamFrameInfo: Any]],
          let raw = attachments.first?[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete,
          let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    var image: CGImage?
    guard VTCreateCGImageFromCVPixelBuffer(pixels, options: nil, imageOut: &image) == noErr, let image else { return }
    CVPixelBufferLockBaseAddress(pixels, .readOnly)
    let width = CVPixelBufferGetWidth(pixels)
    let height = CVPixelBufferGetHeight(pixels)
    let grid = CVPixelBufferGetBaseAddress(pixels).flatMap {
      LumaGrid(bgra: $0, width: width, height: height, bytesPerRow: CVPixelBufferGetBytesPerRow(pixels))
    }
    CVPixelBufferUnlockBaseAddress(pixels, .readOnly)
    let t = helperTime
    // Read as the sample is captured: a later invalidation refuses it, and secure input on now
    // refuses it whatever the state when it reaches the main queue.
    let ownersNow = windowOwnersNow()
    lock.lock()
    let epoch = store.epoch
    let ownersKnown = CaptureOwners.admit(now: ownersNow, known: knownOwners, excluded: excludedOwners)
    lock.unlock()
    let secureAtCapture = IsSecureEventInputEnabled()
    DispatchQueue.main.async { [weak self] in
      guard let self, let streaming = self.streaming, self.stream === stream else { return }
      // A window owner the filter never saw is on screen: it may be a protected app.
      if !ownersKnown {
        self.invalidate()
        return
      }
      // The running set differs from the one the filter was built with: a protected window may
      // be in this sample. Nothing from this stream is used again.
      if self.exclusionsNow() != streaming.exclusions {
        self.invalidate()
        return
      }
      let base = streaming.display
      let map = AgentDisplayMap(displayID: base.displayID, origin: base.origin, size: base.size,
                                frameWidth: width, frameHeight: height)
      guard width <= AgentWire.maxFrameEdge, height <= AgentWire.maxFrameEdge else { return }
      let admitted = !secureAtCapture && self.admits()
      self.lock.lock()
      if !admitted { self.store.invalidate() } else {
        self.store.add(AgentFrame(image: image, t: t, map: map), grid: grid, admitted: true, epoch: epoch)
      }
      self.lock.unlock()
      self.deliver()
    }
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.stream === stream else { return }
      self.stopStream()
      self.onFailure?((error as NSError).code == SCStreamError.userDeclined.rawValue)
    }
  }

  private func deliver() {
    lock.lock()
    let frame = store.newest
    let frames = store.recent
    lock.unlock()
    let time = now
    frameWaiters = frameWaiters.filter { waiter in
      if let frame, frame.map.displayID == waiter.display { waiter.done(frame); return false }
      if time >= waiter.deadline { waiter.done(nil); return false }
      return true
    }
    changeWaiters = changeWaiters.filter { waiter in
      if let t = LumaGrid.firstChange(in: frames, after: waiter.after) { waiter.done(true, t); return false }
      if time >= waiter.deadline { waiter.done(false, helperTime); return false }
      return true
    }
    if frameWaiters.isEmpty && changeWaiters.isEmpty {
      timer?.invalidate()
      timer = nil
    } else if timer == nil {
      timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in self?.deliver() }
    }
  }

  func latest(for display: UInt32, wait: TimeInterval, completion: @escaping (AgentFrame?) -> Void) {
    frameWaiters.append((display, now + wait, completion))
    deliver()
  }

  func waitChange(after: Double, timeout: TimeInterval, completion: @escaping (Bool, Double) -> Void) {
    changeWaiters.append((after, now + timeout, completion))
    deliver()
  }

  private func stopStream() {
    stream?.stopCapture(completionHandler: nil)
    stream = nil
    streaming = nil
    flush()
  }

  func stop() {
    gate.stop()
    stopStream()
    // Every preparation still waiting fails once.
    finish(false)
    let frames = frameWaiters
    let changes = changeWaiters
    frameWaiters.removeAll()
    changeWaiters.removeAll()
    timer?.invalidate()
    timer = nil
    frames.forEach { $0.done(nil) }
    changes.forEach { $0.done(false, helperTime) }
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
