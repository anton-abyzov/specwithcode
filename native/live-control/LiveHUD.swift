import AppKit

/// A repeated voice session is local and pinned. It is never a capability to submit
/// a question or press an item. Waiting for the user consumes the same time budget.
struct LiveVoiceSession {
  private(set) var pinned: LiveWindow?
  private(set) var deadline: TimeInterval = 0
  private(set) var awaitingPermission = false

  mutating func start(on window: LiveWindow, now: TimeInterval) {
    pinned = window
    awaitingPermission = true
    deadline = now + 30
  }

  /// Give first-run system prompts their own bound. Only the first successful
  /// start of audio can begin the minute. A follow-up cannot extend it.
  mutating func beganAudio(on window: LiveWindow, now: TimeInterval) -> Bool {
    guard permits(window, now: now) else { return false }
    if awaitingPermission {
      awaitingPermission = false
      deadline = now + 60
    }
    return true
  }

  func permits(_ window: LiveWindow?, now: TimeInterval) -> Bool {
    pinned != nil && window == pinned && now < deadline
  }

  mutating func end() { self = Self() }

  static func stopPhrase(_ text: String) -> Bool {
    let words = text.lowercased().split { !$0.isLetter }.joined(separator: " ")
    return ["stop", "stop listening", "stop live control", "persi stop"].contains(words)
  }
}

struct ProjectCallFrame: Decodable, Equatable {
  enum Phase: String, Decodable {
    case connecting, listening, transcribing, thinking, speaking, muted

    var label: String {
      switch self {
      case .connecting: return "Connecting…"
      case .listening: return "Listening"
      case .transcribing: return "Transcribing…"
      case .thinking: return "Working…"
      case .speaking: return "Speaking"
      case .muted: return "Muted"
      }
    }
  }
  let project: String
  let phase: Phase
  let caption: String

  static func decode(_ data: Data) -> Self? {
    guard data.count <= 2048, let frame = try? JSONDecoder().decode(Self.self, from: data),
          (1...80).contains(frame.project.utf16.count), frame.caption.utf16.count <= 140 else { return nil }
    return frame
  }

  var name: String {
    project.components(separatedBy: .controlCharacters).joined(separator: " ")
  }
}

enum HUDStage: Equatable {
  case project(ProjectCallFrame)
  case ready, starting, hearing, finishing, finding, asking(LiveEngine)

  var label: String {
    switch self {
    case .project(let call): return call.phase.label
    case .ready: return "Control computer"
    case .starting: return "Starting mic…"
    case .hearing: return "Listening"
    case .finishing: return "Finishing…"
    case .finding: return "Finding…"
    case .asking: return "Asking model…"
    }
  }

  func chip(elapsed: TimeInterval, hint: String?, remaining: Int?) -> (String, String)? {
    switch self {
    case .project(let call):
      return ("Persi · " + call.name, call.phase == .muted ? "mic.slash" : "waveform")
    case .hearing:
      if let hint { return (hint, "waveform") }
      if let remaining { return ("On this Mac · \(max(0, remaining))s", "mic.fill") }
    case .asking(let engine):
      if elapsed >= 0.8 {
        return engine == .ollama ? ("Slow response", "clock") : ("Slow response", "wifi.exclamationmark")
      }
      return (engine.title, "sparkles")
    case .finding where elapsed >= 0.8: return ("Still looking", "clock")
    default: break
    }
    return nil
  }
}

enum HUDLayout {
  static func anchor(frame: NSRect, visible: NSRect, safeTop: CGFloat) -> CGPoint {
    let safe = visible.intersection(frame)
    return CGPoint(x: safe.midX.rounded(), y: min(safe.maxY, frame.maxY - safeTop) - 10)
  }

  static func screen(for target: NSRect, displays: [NSRect]) -> Int? {
    let areas = displays.map { target.intersection($0) }.map { $0.isNull ? 0 : $0.width * $0.height }
    return areas.indices.filter { areas[$0] > 0 }.max { areas[$0] < areas[$1] }
  }
}

/// The halo and informational chip have their own click-through windows. Only
/// the capsule occupies a hit area. It never makes itself the key window.
private final class HUDSurface: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }

  init(_ view: NSView, interactive: Bool) {
    super.init(contentRect: view.bounds, styleMask: [.borderless, .nonactivatingPanel],
               backing: .buffered, defer: true)
    contentView = view
    isReleasedWhenClosed = false
    isRestorable = false
    isFloatingPanel = true
    isMovable = false
    hidesOnDeactivate = false
    ignoresMouseEvents = !interactive
    backgroundColor = .clear
    isOpaque = false
    hasShadow = true
    level = .statusBar
    OverlaySharing.register(self)
    animationBehavior = .none
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .transient]
    title = "Persi Live Control"
  }
}

private final class HUDGlass: NSVisualEffectView {
  init(_ size: NSSize) {
    super.init(frame: NSRect(origin: .zero, size: size))
    material = .popover
    state = .active
    blendingMode = .behindWindow
    wantsLayer = true
    layer?.cornerRadius = size.height / 2
    layer?.masksToBounds = true
    layer?.borderWidth = 1
    refreshTint()
  }

  required init?(coder: NSCoder) { fatalError("No storyboard") }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    refreshTint()
  }

  private func refreshTint() {
    let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    let solid = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
    layer?.borderColor = NSColor.white.withAlphaComponent(dark ? 0.22 : 0.8).cgColor
    layer?.backgroundColor = NSColor(white: dark ? 0.14 : 0.98, alpha: solid ? 1 : 0.76).cgColor
  }
}

private final class PointerMark: NSView {
  override func draw(_ dirtyRect: NSRect) {
    let b = bounds.insetBy(dx: 2, dy: 2)
    let disk = NSBezierPath(ovalIn: b)
    NSGradient(colors: [
      NSColor(srgbRed: 0.64, green: 0.95, blue: 1, alpha: 0.95),
      NSColor(srgbRed: 0.53, green: 0.56, blue: 1, alpha: 0.90),
      NSColor(srgbRed: 0.36, green: 0.21, blue: 0.88, alpha: 0.96)
    ])?.draw(in: disk, angle: -58)
    NSColor.white.withAlphaComponent(0.8).setStroke()
    disk.lineWidth = 1.25
    disk.stroke()
    let glint = NSBezierPath()
    glint.appendArc(withCenter: CGPoint(x: b.midX, y: b.midY), radius: b.width / 2 - 3,
                    startAngle: 82, endAngle: 160)
    glint.lineCapStyle = .round
    glint.lineWidth = 1.5
    glint.stroke()
    let pointer = NSBezierPath()
    for (i, pt) in [(15, 32), (34, 22), (25, 20), (20, 12)].enumerated() {
      let p = NSPoint(x: pt.0, y: pt.1)
      if i == 0 { pointer.move(to: p) } else { pointer.line(to: p) }
    }
    pointer.close()
    NSColor(white: 0.12, alpha: 0.95).setFill()
    pointer.fill()
    pointer.lineJoinStyle = .round
    pointer.lineWidth = 1.4
    pointer.stroke()
  }
}

/// Stop always wins, including on an inactive display and during an in-flight drag.
/// No action or model-consent gesture is ever routed through this button.
private final class HUDStop: NSButton {
  var stop: (() -> Void)?
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseDown(with event: NSEvent) { stop?() }
  override func accessibilityPerformPress() -> Bool { stop?(); return true }
}

@MainActor
final class LiveHUD: NSObject {
  private let glass = HUDGlass(NSSize(width: 226, height: 36))
  private let notice = HUDGlass(NSSize(width: 150, height: 28))
  private let mark = PointerMark(frame: NSRect(x: 0, y: 0, width: 46, height: 46))
  private let open = NSButton()
  private let microphone = LocalButton()
  private let stop = HUDStop()
  private let text = NSTextField(labelWithString: "")
  private let icon = NSImageView()
  private let words = NSTextField(labelWithString: "")
  private let transcript = HUDGlass(NSSize(width: 260, height: 32))
  private lazy var subtitles = HUDSurface(transcript, interactive: false)
  private lazy var capsule = HUDSurface(glass, interactive: true)
  private lazy var orb = HUDSurface(mark, interactive: false)
  private lazy var chip = HUDSurface(notice, interactive: false)
  private(set) var stage = HUDStage.ready
  private var started: TimeInterval?
  var onOpen: (() -> Void)?
  var onListen: (() -> Void)?
  var onStop: (() -> Void)?
  var onReject: (() -> Void)?

  override init() {
    super.init()
    for button in [open, microphone, stop] {
      button.isBordered = false
      button.title = ""
      button.setButtonType(.momentaryPushIn)
      glass.addSubview(button)
    }
    open.target = self
    open.action = #selector(expand)
    open.font = .systemFont(ofSize: 14, weight: .semibold)
    open.toolTip = "Type a request or choose a window"
    microphone.image = NSImage(systemSymbolName: "mic", accessibilityDescription: nil)
    microphone.contentTintColor = .labelColor
    microphone.imagePosition = .imageOnly
    microphone.toolTip = "Start local voice control for up to one minute. Click Stop or press Escape to end."
    microphone.setAccessibilityLabel(microphone.toolTip)
    microphone.clicked = { [weak self] in self?.onListen?() }
    microphone.rejected = { [weak self] in self?.onReject?() }
    stop.imagePosition = .imageOnly
    stop.toolTip = "Stop Live Control (Escape)"
    stop.setAccessibilityLabel(stop.toolTip)
    stop.stop = { [weak self] in self?.onStop?() }
    text.font = .systemFont(ofSize: 12, weight: .medium)
    text.lineBreakMode = .byTruncatingTail
    words.font = .systemFont(ofSize: 13, weight: .medium)
    words.alignment = .center
    words.lineBreakMode = .byTruncatingTail
    transcript.addSubview(words)
    notice.addSubview(text)
    notice.addSubview(icon)
    icon.imageScaling = .scaleProportionallyDown
    mark.setAccessibilityElement(false)
  }

  @objc private func expand() { onOpen?() }

  // The timer refreshes a visible stage. Hiding it ends the request even
  // when the next request uses the very same provider.
  func elapsed(in value: HUDStage, now: TimeInterval) -> TimeInterval {
    if stage == value, let started { return now - started }
    started = now
    stage = value
    return 0
  }

  func show(_ value: HUDStage, window: LiveWindow? = nil, hint: String? = nil,
            remaining: Int? = nil, now: TimeInterval = ProcessInfo.processInfo.systemUptime) {
    let duration = elapsed(in: value, now: now)
    let screens = NSScreen.screens
    guard let primary = screens.first else { onStop?(); return }
    let target = window.map { LiveLayout.appKit($0.frame, primaryTop: primary.frame.maxY) }
    let index = target.flatMap { HUDLayout.screen(for: $0, displays: screens.map(\.frame)) }
    let screen = index.map { screens[$0] } ?? screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? primary
    let point = HUDLayout.anchor(frame: screen.frame, visible: screen.visibleFrame, safeTop: screen.safeAreaInsets.top)
    let active = value != .ready
    let badge = value.chip(elapsed: duration, hint: hint, remaining: remaining)
    configure(value, badge: badge)
    if active { position(orb, at: point) } else { orb.orderOut(nil) }
    let top = CGPoint(x: point.x, y: point.y - (active ? 48 : 0))
    position(capsule, at: top)
    if badge != nil { position(chip, at: CGPoint(x: top.x, y: top.y - 42)) }
    else { chip.orderOut(nil) }
    if case .project(let call) = value, !call.caption.isEmpty {
      position(subtitles, at: CGPoint(x: top.x, y: top.y - 76))
    } else { subtitles.orderOut(nil) }
  }

  private func position(_ window: NSPanel, at point: CGPoint) {
    guard let size = window.contentView?.bounds.size else { return }
    let rect = NSRect(x: point.x - floor(size.width / 2), y: point.y - size.height,
                      width: size.width, height: size.height)
    if window.frame != rect {
      if window === capsule { microphone.arm() }
      window.setFrame(rect, display: true)
    }
    if !window.isVisible { window.orderFrontRegardless() }
  }

  private func configure(_ value: HUDStage, badge: (String, String)?) {
    let ready = value == .ready
    let width: CGFloat = ready ? 244 : 168
    if case .project(let call) = value {
      open.toolTip = "Project call · Approval required in Persi"
      stop.toolTip = "End project call (Escape in Persi)"
      stop.setAccessibilityLabel(stop.toolTip)
      words.stringValue = call.caption.components(separatedBy: .newlines).joined(separator: " ")
      let width = max(104, min(360, ceil(words.intrinsicContentSize.width) + 38))
      transcript.setFrameSize(NSSize(width: width, height: 32))
      words.frame = NSRect(x: 16, y: 6, width: width - 32, height: 20)
    }
    glass.setFrameSize(NSSize(width: width, height: 36))
    open.alignment = ready ? .left : .center
    let paragraph = NSMutableParagraphStyle()
    paragraph.alignment = open.alignment
    open.attributedTitle = NSAttributedString(string: value.label, attributes: [
      .font: NSFont.systemFont(ofSize: 14, weight: .medium),
      .foregroundColor: NSColor.labelColor, .paragraphStyle: paragraph])
    if case .project = value {
      open.setAccessibilityLabel(value.label)
      open.action = nil
    } else {
      open.setAccessibilityLabel(value.label + ". Open controls")
      open.action = #selector(expand)
    }
    open.frame = NSRect(x: ready ? 36 : 5, y: 2, width: ready ? width - 74 : width - 43, height: 32)
    microphone.isHidden = !ready
    microphone.frame = NSRect(x: width - 34, y: 2, width: 30, height: 32)
    stop.frame = NSRect(x: ready ? 3 : width - 35, y: 2, width: 32, height: 32)
    stop.image = NSImage(systemSymbolName: ready ? "xmark.circle" : "stop.circle.fill", accessibilityDescription: nil)?
      .withSymbolConfiguration(.init(pointSize: ready ? 14 : 21, weight: .semibold))
    stop.contentTintColor = ready ? .secondaryLabelColor : .labelColor
    if let (label, symbol) = badge {
      text.stringValue = label
      let w = min(248, ceil(text.intrinsicContentSize.width) + 46)
      notice.setFrameSize(NSSize(width: w, height: 28))
      text.frame = NSRect(x: 29, y: 5, width: w - 37, height: 18)
      icon.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
      icon.contentTintColor = symbol == "wifi.exclamationmark" ? .systemOrange : .secondaryLabelColor
      icon.frame = NSRect(x: 10, y: 6, width: 15, height: 16)
    }
  }

  func hide() {
    started = nil
    microphone.arm()
    capsule.orderOut(nil)
    orb.orderOut(nil)
    chip.orderOut(nil)
    subtitles.orderOut(nil)
  }

  #if HUD_TESTS
  /// Exercise production views without ever ordering a panel or starting a mic.
  func fixture(_ stage: HUDStage, elapsed: Double, dark: Bool) -> [(NSView, CGFloat)] {
    for window in [capsule, orb, chip, subtitles] {
      window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      precondition(!window.isVisible && !window.canBecomeKey && window.level == .statusBar)
      precondition(window.styleMask.contains(.nonactivatingPanel))
    }
    precondition(orb.ignoresMouseEvents && chip.ignoresMouseEvents && !capsule.ignoresMouseEvents)
    let badge = stage.chip(elapsed: elapsed, hint: nil, remaining: 54)
    configure(stage, badge: badge)
    precondition(glass.bounds.contains(stop.frame) && glass.bounds.contains(open.frame))
    precondition(microphone.isHidden == (stage != .ready))
    precondition(!microphone.accessibilityPerformPress())
    var views: [(NSView, CGFloat)] = [(glass, stage == .ready ? 0 : 48)]
    if stage != .ready { views.append((mark, 0)) }
    if badge != nil { views.append((notice, 90)) }
    if case .project(let call) = stage, !call.caption.isEmpty {
      precondition(subtitles.ignoresMouseEvents && open.action == nil)
      views.append((transcript, 124))
    }
    return views
  }

  func testStop(_ event: NSEvent) { stop.mouseDown(with: event) }
  #endif
}
