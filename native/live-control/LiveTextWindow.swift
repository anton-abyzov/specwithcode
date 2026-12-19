import AppKit

// MARK: - Text window: pure rules

/// Where the Persi Jarvis text window may sit. AppKit coordinates (y up), so a frame's top edge is
/// `maxY` and its drag strip runs along the top.
enum TextWindowFrame {
  static let minimum = CGSize(width: 240, height: 120)
  static let standardSize = CGSize(width: 640, height: 220)
  /// The strip along the top that carries the title and the close button.
  static let strip: CGFloat = 30
  /// How much of the strip must be on a visible display area for the person to grab it.
  static let reach = CGSize(width: 80, height: 20)

  static func stripRect(_ frame: CGRect) -> CGRect {
    CGRect(x: frame.minX, y: frame.maxY - min(strip, frame.height), width: frame.width, height: min(strip, frame.height))
  }

  /// Centred, a little below the middle of the visible area, never larger than it.
  static func standard(in visible: CGRect) -> CGRect {
    let size = CGSize(width: min(standardSize.width, visible.width), height: min(standardSize.height, visible.height))
    let y = min(visible.maxY - size.height, (visible.minY + visible.height * 0.18).rounded())
    return CGRect(x: (visible.midX - size.width / 2).rounded(), y: max(visible.minY, y), width: size.width, height: size.height)
  }

  /// The size between the minimum and the visible area, keeping the top-left corner where it is.
  static func size(_ frame: CGRect, within visible: CGRect) -> CGRect {
    let largest = CGSize(width: max(minimum.width, visible.width), height: max(minimum.height, visible.height))
    let width = min(largest.width, max(minimum.width, frame.width))
    let height = min(largest.height, max(minimum.height, frame.height))
    return CGRect(x: frame.minX, y: frame.maxY - height, width: width, height: height)
  }

  /// The frame after a corner drag to `size`: the top-left corner held still, never below the
  /// minimum (a drag past the top or left edge gives a negative size), never above `visible`.
  static func resized(_ current: CGRect, to size: CGSize, within visible: CGRect) -> CGRect {
    let width = size.width.isFinite ? max(minimum.width, size.width) : current.width
    let height = size.height.isFinite ? max(minimum.height, size.height) : current.height
    return self.size(CGRect(x: current.minX, y: current.maxY - height, width: width, height: height), within: visible)
  }

  /// Fully inside `visible`, sized to fit it.
  static func clamp(_ frame: CGRect, to visible: CGRect) -> CGRect {
    let sized = size(frame, within: visible)
    let width = min(sized.width, visible.width), height = min(sized.height, visible.height)
    return CGRect(x: max(visible.minX, min(sized.minX, visible.maxX - width)),
                  y: max(visible.minY, min(sized.minY, visible.maxY - height)), width: width, height: height)
  }

  /// The person can reach the strip on one of these visible areas.
  static func reachable(_ frame: CGRect, visible: [CGRect]) -> Bool {
    let strip = stripRect(frame)
    return visible.contains { area in
      let common = strip.intersection(area)
      return !common.isNull && common.width >= min(reach.width, strip.width) && common.height >= min(reach.height, strip.height)
    }
  }

  /// The visible area holding most of the strip, if any.
  static func home(of frame: CGRect, visible: [CGRect]) -> CGRect? {
    let strip = stripRect(frame)
    return visible.max { a, b in
      let x = strip.intersection(a), y = strip.intersection(b)
      return (x.isNull ? 0 : x.width * x.height) < (y.isNull ? 0 : y.width * y.height)
    }.flatMap { strip.intersects($0) ? $0 : nil }
  }

  /// Where a saved frame goes now. Nothing saved: the default on the main display. A strip the
  /// person can still reach: kept, no larger than its display. Otherwise fully on the main display.
  static func restore(_ saved: CGRect?, visible: [CGRect], main: CGRect) -> CGRect {
    guard let saved else { return standard(in: main) }
    if reachable(saved, visible: visible), let home = home(of: saved, visible: visible) {
      let sized = size(saved, within: home)
      if reachable(sized, visible: visible) { return sized }
    }
    return clamp(saved, to: main)
  }
}

/// The font the person chose: a system design or any installed family, by name.
enum TextWindowFont: Equatable {
  case system, serif, rounded, monospaced
  case family(String)

  static let sizes: ClosedRange<CGFloat> = 12...160
  static let standardSize: CGFloat = 22
  static let longestName = 64

  /// A family name is one printable line. Anything else is the system font.
  static func valid(_ name: String) -> Bool {
    let trimmed = name.trimmingCharacters(in: .whitespaces)
    return !trimmed.isEmpty && name.count <= longestName && trimmed == name
      && !name.unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) || CharacterSet.newlines.contains($0) }
  }

  init(_ name: String) {
    switch name {
    case "system": self = .system
    case "serif": self = .serif
    case "rounded": self = .rounded
    case "monospaced": self = .monospaced
    default: self = Self.valid(name) ? .family(name) : .system
    }
  }

  var name: String {
    switch self {
    case .system: return "system"
    case .serif: return "serif"
    case .rounded: return "rounded"
    case .monospaced: return "monospaced"
    case .family(let name): return name
    }
  }

  static func size(_ value: Double) -> CGFloat {
    value.isFinite ? min(sizes.upperBound, max(sizes.lowerBound, CGFloat(value))) : standardSize
  }

  /// An installed family that is missing falls back to the system font, never to nothing.
  func font(size: CGFloat, weight: NSFont.Weight = .regular) -> NSFont {
    let base = NSFont.systemFont(ofSize: size, weight: weight)
    func design(_ design: NSFontDescriptor.SystemDesign) -> NSFont {
      base.fontDescriptor.withDesign(design).flatMap { NSFont(descriptor: $0, size: size) } ?? base
    }
    switch self {
    case .system: return base
    case .serif: return design(.serif)
    case .rounded: return design(.rounded)
    case .monospaced: return design(.monospaced)
    case .family(let name):
      let heavy = weight.rawValue >= NSFont.Weight.semibold.rawValue
      return NSFontManager.shared.font(withFamily: name, traits: heavy ? .boldFontMask : [], weight: heavy ? 9 : 5, size: size)
        ?? NSFont(name: name, size: size) ?? base
    }
  }

  /// True when the name is a family installed on this Mac or a system design.
  var installed: Bool {
    guard case .family(let name) = self else { return true }
    return NSFontManager.shared.availableFontFamilies.contains(name) || NSFont(name: name, size: 12) != nil
  }
}

/// What the Mac remembers about the window. Only geometry and the reset counter; no words, grants
/// or modes are stored. Values are checked on read so a damaged entry cannot place it off screen.
struct TextWindowSaved: Equatable {
  var frame: CGRect?
  var reset = 0

  init(frame: CGRect? = nil, reset: Int = 0) {
    self.frame = frame
    self.reset = reset
  }

  init(_ saved: [String: Double]) {
    let limit = 100_000.0
    if let x = saved["x"], let y = saved["y"], let w = saved["w"], let h = saved["h"],
       [x, y, w, h].allSatisfy({ $0.isFinite && abs($0) <= limit }), w > 0, h > 0 {
      frame = CGRect(x: x, y: y, width: w, height: h)
    }
    if let value = saved["reset"], value.isFinite, value >= 0, value <= Double(Int32.max) { reset = Int(value) }
  }

  var values: [String: Double] {
    var out: [String: Double] = ["reset": Double(reset)]
    if let frame {
      out["x"] = frame.minX
      out["y"] = frame.minY
      out["w"] = frame.width
      out["h"] = frame.height
    }
    return out
  }
}

/// What Settings decides: shown or not, the font and its size, and the reset counter.
struct TextWindowSettings: Equatable {
  var visible = false
  var font = TextWindowFont.system
  var size = TextWindowFont.standardSize
  var reset = 0
}

// MARK: - Text window: the panel

/// Never key, never main and never activates the helper, so the app in front keeps the keyboard.
private final class TextWindowPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }

  init() {
    super.init(contentRect: CGRect(origin: .zero, size: TextWindowFrame.standardSize),
               styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
    isFloatingPanel = true
    becomesKeyOnlyIfNeeded = true
    hidesOnDeactivate = false
    isReleasedWhenClosed = false
    isRestorable = false
    isMovable = false
    level = .statusBar
    isOpaque = false
    backgroundColor = .clear
    hasShadow = true
    // Same screen-recording rule as every other overlay; looks never include this process.
    OverlaySharing.register(self)
    animationBehavior = .none
    collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .transient]
    title = "\(AgentNames.name) text"
  }
}

/// The card: an opaque-enough backing in light and dark, solid under Reduce Transparency. A drag
/// anywhere on it moves the window; the grip in the corner resizes it.
private final class TextWindowCard: NSView {
  var moved: ((CGPoint, Bool) -> Void)?
  private var start: (pointer: CGPoint, origin: CGPoint)?
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func resetCursorRects() { addCursorRect(bounds, cursor: .openHand) }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.cornerRadius = 12
    layer?.masksToBounds = true
    layer?.borderWidth = 1
    tint()
  }

  required init?(coder: NSCoder) { fatalError("No storyboard") }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    tint()
  }

  func tint() {
    let dark = PersiPalette.isDark(effectiveAppearance)
    let solid = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
    layer?.backgroundColor = NSColor(white: dark ? 0.11 : 0.985, alpha: solid ? 1 : 0.95).cgColor
    layer?.borderColor = NSColor(white: dark ? 1 : 0, alpha: dark ? 0.2 : 0.14).cgColor
  }

  override func mouseDown(with event: NSEvent) {
    guard let window else { return }
    start = (NSEvent.mouseLocation, window.frame.origin)
    NSCursor.closedHand.push()
  }

  override func mouseDragged(with event: NSEvent) {
    guard let start else { return }
    let p = NSEvent.mouseLocation
    moved?(CGPoint(x: start.origin.x + p.x - start.pointer.x, y: start.origin.y + p.y - start.pointer.y), false)
  }

  override func mouseUp(with event: NSEvent) {
    guard let start else { return }
    self.start = nil
    NSCursor.pop()
    let p = NSEvent.mouseLocation
    moved?(CGPoint(x: start.origin.x + p.x - start.pointer.x, y: start.origin.y + p.y - start.pointer.y), true)
  }
}

/// The bottom-right corner: drag to resize, with the top-left corner held still.
private final class TextWindowGrip: NSView {
  var resized: ((CGSize, Bool) -> Void)?
  private var start: (pointer: CGPoint, size: CGSize)?
  override var isFlipped: Bool { true }
  override var mouseDownCanMoveWindow: Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func resetCursorRects() { addCursorRect(bounds, cursor: .crosshair) }

  override func mouseDown(with event: NSEvent) {
    guard let window else { return }
    start = (NSEvent.mouseLocation, window.frame.size)
  }

  override func mouseDragged(with event: NSEvent) { send(false) }
  override func mouseUp(with event: NSEvent) {
    send(true)
    start = nil
  }

  private func send(_ finished: Bool) {
    guard let start else { return }
    let p = NSEvent.mouseLocation
    // Screen y runs up: dragging down makes the window taller.
    resized?(CGSize(width: start.size.width + p.x - start.pointer.x, height: start.size.height - (p.y - start.pointer.y)), finished)
  }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    needsDisplay = true
  }

  override func draw(_ dirtyRect: NSRect) {
    effectiveAppearance.performAsCurrentDrawingAppearance {
      NSColor.tertiaryLabelColor.setStroke()
      let path = NSBezierPath()
      path.lineWidth = 1.5
      path.lineCapStyle = .round
      for inset in [4.0, 8.0, 12.0] as [CGFloat] {
        path.move(to: CGPoint(x: bounds.maxX - 4, y: bounds.maxY - inset))
        path.line(to: CGPoint(x: bounds.maxX - inset, y: bounds.maxY - 4))
      }
      path.stroke()
    }
  }
}

/// A non-key panel delivers a click only to a view that accepts the first mouse; the clip and
/// scroll views pass it on to the card, so the window drags from its words too.
private final class TextWindowClip: NSClipView {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

private final class TextWindowScroll: NSScrollView {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// Clicks on the words fall through to the card, so the window drags from anywhere; the wheel
/// still scrolls a long reply.
private final class TextWindowWords: NSTextView {
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// The separate Persi Jarvis text window: the latest reply and the request being made, in the
/// person's font and size, wherever they put it. Owned by the agent controller, never by a pill,
/// so the voice check's own pill never drives it.
@MainActor
final class LiveTextWindow {
  /// The person showed or hid the window from its close button or the pill.
  var onVisible: ((Bool) -> Void)?
  /// The frame while shown, nil when hidden (AppKit coordinates), on every change.
  var onFrame: ((CGRect?) -> Void)?

  private(set) var settings = TextWindowSettings()
  private(set) var reply = ""
  private(set) var requestReply = ""
  private(set) var request = ""
  private var running = false
  private var saved: TextWindowSaved
  private let defaults: UserDefaults
  private let panel = TextWindowPanel()
  private let card = TextWindowCard(frame: CGRect(origin: .zero, size: TextWindowFrame.standardSize))
  private let title = NSTextField(labelWithString: AgentNames.name)
  private let close = NSButton()
  private let grip = TextWindowGrip()
  private let scroll = TextWindowScroll()
  private let words = TextWindowWords()
  private var observer: NSObjectProtocol?

  static let defaultsKey = "textWindow"

  /// Same local suite as the pill's placement. Tests pass their own.
  init(defaults: UserDefaults? = nil) {
    self.defaults = defaults ?? UserDefaults(suiteName: (Bundle.main.bundleIdentifier ?? "dev.persi") + ".hands.overlay") ?? .standard
    saved = TextWindowSaved(self.defaults.dictionary(forKey: Self.defaultsKey) as? [String: Double] ?? [:])
    build()
  }

  private func build() {
    panel.contentView = card
    card.autoresizingMask = [.width, .height]
    card.moved = { [weak self] origin, finished in self?.move(to: origin, finished: finished) }
    card.setAccessibilityElement(true)
    card.setAccessibilityRole(.group)
    card.setAccessibilityLabel("\(AgentNames.name) text window")

    title.font = .systemFont(ofSize: 12, weight: .semibold)
    title.textColor = .secondaryLabelColor
    title.setAccessibilityElement(false)
    card.addSubview(title)

    close.bezelStyle = .regularSquare
    close.isBordered = false
    close.image = NSImage(systemSymbolName: "xmark.circle.fill", accessibilityDescription: "Hide text window")
    close.contentTintColor = .secondaryLabelColor
    close.imageScaling = .scaleProportionallyUpOrDown
    close.target = self
    close.action = #selector(hideByPerson)
    close.setAccessibilityLabel("Hide text window")
    close.toolTip = "Hide text window. Show it again from the Persi mark's menu or in Settings."
    card.addSubview(close)

    words.isEditable = false
    words.isSelectable = false
    words.drawsBackground = false
    words.textContainerInset = CGSize(width: 0, height: 2)
    words.textContainer?.widthTracksTextView = true
    words.isVerticallyResizable = true
    words.isHorizontallyResizable = false
    words.autoresizingMask = [.width]
    words.setAccessibilityLabel("\(AgentNames.name) reply")
    scroll.contentView = TextWindowClip()
    scroll.documentView = words
    scroll.drawsBackground = false
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true
    scroll.scrollerStyle = .overlay
    card.addSubview(scroll)

    grip.resized = { [weak self] size, finished in self?.resize(to: size, finished: finished) }
    grip.setAccessibilityElement(false)
    card.addSubview(grip)
    render()
  }

  // MARK: Settings and text

  /// Applies Settings. A new reset counter puts the frame back to the default and remembers it.
  func apply(_ next: TextWindowSettings) {
    var next = next
    next.size = TextWindowFont.size(Double(next.size))
    if next.reset != saved.reset {
      saved = TextWindowSaved(frame: nil, reset: next.reset)
      save()
      if panel.isVisible {
        panel.setFrame(placed(), display: true)
        layout()
        report()
      }
    }
    let changed = next != settings
    settings = next
    guard changed else { return }
    render()
    sync()
  }

  /// The close button and the pill's menu: change and tell Settings.
  func setVisibleByPerson(_ on: Bool) {
    guard on != settings.visible else { return }
    settings.visible = on
    sync()
    onVisible?(on)
  }

  @objc private func hideByPerson() { setVisibleByPerson(false) }

  /// Only a submitted request retires the displayed answer. Keep it available for
  /// "make this bigger" even if a partial or several planning turns change the status.
  func beginRequest() {
    requestReply = reply
    setReply("")
  }

  func setReply(_ text: String) {
    reply = String(text.prefix(2_000))
    render()
  }

  /// Partial speech, the final transcript or a typed request. Empty keeps the last request shown.
  /// "Show what Persi Jarvis heard": off, the request line stays empty and only the reply shows.
  private(set) var showsRequest = true

  func setShowsRequest(_ on: Bool) {
    guard on != showsRequest else { return }
    showsRequest = on
    if !on && !request.isEmpty {
      request = ""
      render()
    }
  }

  func setRequest(_ text: String) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard showsRequest, !trimmed.isEmpty, trimmed != request else { return }
    request = String(trimmed.prefix(2_000))
    render()
  }

  /// While Persi posts a click or a drag, clicks pass through so none lands on this window, and
  /// its frame is no longer the person's own panel to the takeover.
  func setPassThrough(_ on: Bool) {
    guard panel.ignoresMouseEvents != on else { return }
    panel.ignoresMouseEvents = on
    report()
  }

  /// Shown only while a session runs.
  func start() {
    running = true
    setPassThrough(false)
    sync()
  }

  func stop() {
    running = false
    setPassThrough(false)
    reply = ""
    requestReply = ""
    request = ""
    render()
    sync()
  }

  var isShown: Bool { panel.isVisible }
  /// The frame while shown, for the takeover's own-window exclusion (AppKit coordinates).
  var shownFrame: CGRect? { panel.isVisible ? panel.frame : nil }

  // MARK: Showing, moving and sizing

  private var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

  private func sync() {
    let show = running && settings.visible
    if show && !panel.isVisible {
      panel.setFrame(placed(), display: false)
      layout()
      watchDisplays(true)
      if reduceMotion {
        panel.alphaValue = 1
        panel.orderFrontRegardless()
      } else {
        panel.alphaValue = 0
        panel.orderFrontRegardless()
        NSAnimationContext.runAnimationGroup { context in
          context.duration = 0.18
          panel.animator().alphaValue = 1
        }
      }
      report()
    } else if !show && panel.isVisible {
      watchDisplays(false)
      panel.orderOut(nil)
      panel.alphaValue = 1
      report()
    }
  }

  private var visibleAreas: [CGRect] { NSScreen.screens.map(\.visibleFrame) }
  private var mainArea: CGRect {
    (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame ?? CGRect(x: 0, y: 0, width: 1280, height: 800)
  }

  private func placed() -> CGRect {
    TextWindowFrame.restore(saved.frame, visible: visibleAreas, main: mainArea)
  }

  private func watchDisplays(_ on: Bool) {
    if on, observer == nil {
      observer = NotificationCenter.default.addObserver(
        forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main
      ) { [weak self] _ in
        MainActor.assumeIsolated { self?.displaysChanged() }
      }
    } else if !on, let observer {
      NotificationCenter.default.removeObserver(observer)
      self.observer = nil
    }
  }

  /// A display was unplugged or changed resolution: keep the window where the person can reach it.
  private func displaysChanged() {
    guard panel.isVisible else { return }
    let frame = TextWindowFrame.restore(panel.frame, visible: visibleAreas, main: mainArea)
    if frame != panel.frame {
      panel.setFrame(frame, display: true)
      layout()
      report()
    }
  }

  private func move(to origin: CGPoint, finished: Bool) {
    var frame = panel.frame
    frame.origin = origin
    if finished {
      // A drop may also shrink the window to fit a smaller display: keep that size too.
      frame = TextWindowFrame.restore(frame, visible: visibleAreas, main: pointerArea)
      panel.setFrame(frame, display: true)
      layout()
    } else {
      panel.setFrameOrigin(frame.origin)
    }
    report()
    if finished { remember() }
  }

  /// An explicit answer to a window question changes the reply alone, never the input bar.
  func resizeAnswer(_ larger: Bool, answer: String) {
    guard panel.isVisible else { return }
    setReply(answer)
    let factor: CGFloat = larger ? 1.15 : 0.85
    resize(to: CGSize(width: panel.frame.width * factor, height: panel.frame.height * factor), finished: false)
  }

  private func resize(to size: CGSize, finished: Bool) {
    let current = panel.frame
    let area = TextWindowFrame.home(of: current, visible: visibleAreas) ?? pointerArea
    let frame = TextWindowFrame.resized(current, to: size, within: area)
    panel.setFrame(frame, display: true)
    layout()
    report()
    if finished { remember() }
  }

  /// The takeover's own-window rect: only while shown and taking clicks.
  private func report() { onFrame?(panel.isVisible && !panel.ignoresMouseEvents ? panel.frame : nil) }

  private var pointerArea: CGRect { AgentDisplays.pointerScreen()?.visibleFrame ?? mainArea }

  private func remember() {
    saved.frame = panel.frame
    save()
  }

  private func save() { defaults.set(saved.values, forKey: Self.defaultsKey) }

  // MARK: Drawing

  private func layout() {
    let bounds = CGRect(origin: .zero, size: panel.frame.size)
    card.frame = bounds
    let pad: CGFloat = 16
    title.frame = CGRect(x: pad, y: 8, width: max(0, bounds.width - pad * 2 - 28), height: 16)
    close.frame = CGRect(x: bounds.width - 8 - 22, y: 5, width: 22, height: 22)
    let top = TextWindowFrame.strip
    scroll.frame = CGRect(x: pad, y: top, width: max(0, bounds.width - pad * 2), height: max(0, bounds.height - top - 14))
    words.frame = CGRect(x: 0, y: 0, width: scroll.contentSize.width, height: max(words.frame.height, scroll.contentSize.height))
    words.textContainer?.containerSize = CGSize(width: scroll.contentSize.width, height: .greatestFiniteMagnitude)
    grip.frame = CGRect(x: bounds.width - 18, y: bounds.height - 18, width: 18, height: 18)
    fit()
  }

  private func fit() {
    words.layoutManager?.ensureLayout(for: words.textContainer!)
    let used = words.layoutManager?.usedRect(for: words.textContainer!).height ?? 0
    words.setFrameSize(CGSize(width: scroll.contentSize.width, height: max(scroll.contentSize.height, ceil(used) + 6)))
  }

  /// The request in a smaller, secondary line above the reply, both in the chosen font.
  static func text(reply: String, request: String, settings: TextWindowSettings) -> NSAttributedString {
    let out = NSMutableAttributedString()
    let size = settings.size
    let small = max(TextWindowFont.sizes.lowerBound, (size * 0.62).rounded())
    let spacing = NSMutableParagraphStyle()
    spacing.lineSpacing = max(2, size * 0.18)
    spacing.paragraphSpacing = max(4, size * 0.4)
    if !request.isEmpty {
      out.append(NSAttributedString(string: request + (reply.isEmpty ? "" : "\n"), attributes: [
        .font: settings.font.font(size: small), .foregroundColor: NSColor.secondaryLabelColor, .paragraphStyle: spacing,
      ]))
    }
    if !reply.isEmpty {
      out.append(NSAttributedString(string: reply, attributes: [
        .font: settings.font.font(size: size, weight: .medium), .foregroundColor: NSColor.labelColor, .paragraphStyle: spacing,
      ]))
    }
    if out.length == 0 {
      out.append(NSAttributedString(string: "Replies from \(AgentNames.name) appear here.", attributes: [
        .font: settings.font.font(size: small), .foregroundColor: NSColor.tertiaryLabelColor,
      ]))
    }
    return out
  }

  private func render() {
    words.textStorage?.setAttributedString(Self.text(reply: reply, request: request, settings: settings))
    words.setAccessibilityValue(words.string)
    card.setAccessibilityValue(words.string)
    layout()
    words.scroll(.zero)
  }

  #if TEXT_WINDOW_RENDER
  /// Draws the card offscreen at a size, light or dark. Never orders the window.
  func renderImage(size: CGSize, dark: Bool, reply: String, request: String, settings: TextWindowSettings) -> NSBitmapImageRep {
    self.settings = settings
    self.reply = reply
    self.request = request
    panel.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    card.appearance = panel.appearance
    panel.setFrame(CGRect(origin: CGPoint(x: -20_000, y: -20_000), size: size), display: false)
    render()
    card.tint()
    let rep = card.bitmapImageRepForCachingDisplay(in: card.bounds)!
    card.cacheDisplay(in: card.bounds, to: rep)
    precondition(!panel.isVisible && !panel.canBecomeKey && !panel.canBecomeMain, "Rendering never shows the window")
    precondition(panel.styleMask.contains(.nonactivatingPanel) && panel.level == .statusBar
                 && panel.sharingType == OverlaySharing.type(shown: OverlaySharing.shown))
    return rep
  }
  #endif
}
