import AppKit

/// Whether the helper's overlay windows show in screen recordings and screen sharing. Off (the
/// default, and the only state outside Persi Jarvis) is `.none`. On, after the person turns on
/// "Show Persi Jarvis in screen recordings", is `.readOnly`. Every overlay registers here when it
/// is made, so a change reaches open windows at once and windows made later. The helper's own
/// looks never depend on it: `AgentCaptureRule` never opts this process in.
@MainActor
enum OverlaySharing {
  private(set) static var shown = false
  private static let windows = NSHashTable<NSWindow>.weakObjects()

  static func type(shown: Bool) -> NSWindow.SharingType { shown ? .readOnly : .none }

  static func register(_ window: NSWindow) {
    windows.add(window)
    window.sharingType = type(shown: shown)
  }

  static func set(shown: Bool) {
    self.shown = shown
    for window in windows.allObjects { window.sharingType = type(shown: shown) }
  }
}

/// AX and AppKit both use points. The primary screen is the origin even when
/// the current key window is on a different display.
enum LiveLayout {
  static func appKit(_ frame: CGRect, primaryTop: CGFloat) -> CGRect {
    CGRect(x: frame.minX, y: primaryTop - frame.maxY, width: frame.width, height: frame.height)
  }

  static func beside(_ target: CGRect, panel: CGSize, in screen: CGRect) -> CGRect? {
    let area = screen.insetBy(dx: 12, dy: 12)
    for y in [area.maxY - panel.height, area.minY] {
      for x in [area.maxX - panel.width, area.minX] {
        let rect = CGRect(origin: CGPoint(x: x, y: y), size: panel)
        if area.contains(rect), !rect.intersects(target.insetBy(dx: -10, dy: -10)) { return rect }
      }
    }
    return nil
  }
}

/// Where a box of text goes beside the thing it belongs to: the reply under the pill, a callout
/// beside its target, an approval beside the step. One rule for all of them. Pure, AppKit
/// coordinates (y up), so every size and corner is checked without a window.
enum TextLayout {
  enum Side: Equatable, CaseIterable { case below, above, right, left }
  enum Align: Equatable { case auto, start }

  struct Request {
    var size: CGSize
    /// What the text belongs to. Never covered.
    var anchor: CGRect
    /// The display's visible frame, already inset: no menu bar, notch or Dock.
    var area: CGRect
    /// The target, the icon, the pointer and other text. Covered only when nothing else fits.
    var avoid: [CGRect] = []
    var prefer: [Side] = [.below, .above, .right, .left]
    /// The side used last. Kept while it still fits, so text that grows does not jump sides.
    var keep: Side?
    var gap: CGFloat = 8
    /// `start` lines the box up with the anchor's leading edge, the side the icon is on.
    var align: Align = .auto
  }

  struct Placement: Equatable {
    var frame: CGRect
    var side: Side
    /// False when the box had to overlap something it should avoid, or was cut to fit.
    var clear: Bool
  }

  /// A readable measure: about 46 characters at `font` points, never wider than the area.
  static func readableWidth(font: CGFloat, padding: CGFloat, area: CGFloat) -> CGFloat {
    max(1, min(area, ceil(font * 23 + 2 * padding)))
  }

  static func place(_ r: Request) -> Placement {
    let area = r.area
    let w = min(r.size.width, area.width), h = min(r.size.height, area.height)
    let whole = w >= r.size.width && h >= r.size.height
    let anchor = r.anchor.isNull || r.anchor.isInfinite ? CGRect(x: area.midX, y: area.midY, width: 0, height: 0) : r.anchor
    let blocked = [anchor] + r.avoid.filter { !$0.isNull && !$0.isEmpty }
    var order = r.keep.map { [$0] } ?? []
    for side in r.prefer + Side.allCases where !order.contains(side) { order.append(side) }

    func clampX(_ x: CGFloat) -> CGFloat { min(max(area.minX, x), area.maxX - w) }
    func clampY(_ y: CGFloat) -> CGFloat { min(max(area.minY, y), area.maxY - h) }
    /// The box's first position on a side: it grows away from the anchor and keeps its anchored edge.
    func base(_ side: Side) -> CGRect? {
      switch side {
      case .below, .above:
        let y = side == .below ? anchor.minY - r.gap - h : anchor.maxY + r.gap
        guard y >= area.minY - 0.5, y + h <= area.maxY + 0.5 else { return nil }
        let third = (anchor.midX - area.minX) / max(1, area.width)
        let x: CGFloat
        if r.align == .start {
          x = anchor.minX + w <= area.maxX || anchor.maxX - w < area.minX ? anchor.minX : anchor.maxX - w
        } else {
          x = third < 1.0 / 3 ? anchor.minX : third > 2.0 / 3 ? anchor.maxX - w : anchor.midX - w / 2
        }
        return CGRect(x: clampX(x), y: clampY(y), width: w, height: h)
      case .right, .left:
        let x = side == .right ? anchor.maxX + r.gap : anchor.minX - r.gap - w
        guard x >= area.minX - 0.5, x + w <= area.maxX + 0.5 else { return nil }
        // Top edges line up; in the lower half the bottoms do, so the text grows into open space.
        let y = anchor.midY >= area.midY ? anchor.maxY - h : anchor.minY
        return CGRect(x: clampX(x), y: clampY(y), width: w, height: h)
      }
    }
    func overlap(_ box: CGRect) -> CGFloat {
      blocked.reduce(0) { total, other in
        let shared = box.intersection(other.insetBy(dx: -4, dy: -4))
        return total + (shared.isNull ? 0 : shared.width * shared.height)
      }
    }
    func covers(_ box: CGRect) -> Bool { box.intersects(anchor) }
    /// Slides along the side past each obstacle, nearest first, keeping the main axis.
    func slides(_ side: Side, _ start: CGRect) -> [CGRect] {
      var boxes = [start]
      for other in r.avoid where !other.isNull && !other.isEmpty {
        switch side {
        case .below, .above:
          boxes.append(CGRect(x: clampX(other.maxX + r.gap), y: start.minY, width: w, height: h))
          boxes.append(CGRect(x: clampX(other.minX - r.gap - w), y: start.minY, width: w, height: h))
        case .right, .left:
          boxes.append(CGRect(x: start.minX, y: clampY(other.maxY + r.gap), width: w, height: h))
          boxes.append(CGRect(x: start.minX, y: clampY(other.minY - r.gap - h), width: w, height: h))
        }
      }
      return boxes.sorted { hypot($0.minX - start.minX, $0.minY - start.minY) < hypot($1.minX - start.minX, $1.minY - start.minY) }
    }
    let starts = order.compactMap { side in base(side).map { (side, $0) } }
    // 1. The first side, in order, where the box touches nothing.
    for (side, box) in starts where overlap(box) == 0 { return Placement(frame: box, side: side, clear: whole) }
    // 2. The same sides, slid along past what is in the way.
    for (side, box) in starts {
      if let free = slides(side, box).first(where: { overlap($0) == 0 }) { return Placement(frame: free, side: side, clear: whole) }
    }
    // 3. The least overlap that still leaves the anchor uncovered.
    let options = starts.flatMap { side, box in slides(side, box).map { (side, $0) } }.filter { !covers($0.1) }
    if let best = options.min(by: { overlap($0.1) < overlap($1.1) }) {
      return Placement(frame: best.1, side: best.0, clear: false)
    }
    // 4. Too tall for every side: the side with the most room, cut to that room.
    let rooms: [(Side, CGFloat)] = [(.below, anchor.minY - r.gap - area.minY), (.above, area.maxY - anchor.maxY - r.gap),
                                    (.right, area.maxX - anchor.maxX - r.gap), (.left, anchor.minX - r.gap - area.minX)]
    let side = rooms.filter { $0.1 > 0 }.max { a, b in
      let fa = a.0 == .below || a.0 == .above ? a.1 * w : a.1 * h
      let fb = b.0 == .below || b.0 == .above ? b.1 * w : b.1 * h
      return fa < fb
    }?.0 ?? .below
    var box: CGRect
    switch side {
    case .below:
      let room = max(1, anchor.minY - r.gap - area.minY)
      box = CGRect(x: clampX(anchor.midX - w / 2), y: anchor.minY - r.gap - min(h, room), width: w, height: min(h, room))
    case .above:
      let room = max(1, area.maxY - anchor.maxY - r.gap)
      box = CGRect(x: clampX(anchor.midX - w / 2), y: anchor.maxY + r.gap, width: w, height: min(h, room))
    case .right:
      let room = max(1, area.maxX - anchor.maxX - r.gap)
      box = CGRect(x: anchor.maxX + r.gap, y: clampY(anchor.midY - h / 2), width: min(w, room), height: h)
    case .left:
      let room = max(1, anchor.minX - r.gap - area.minX)
      box = CGRect(x: anchor.minX - r.gap - min(w, room), y: clampY(anchor.midY - h / 2), width: min(w, room), height: h)
    }
    box = box.intersection(area)
    return Placement(frame: box, side: side, clear: false)
  }
}

private final class LiveRing: NSView {
  override func draw(_ dirtyRect: NSRect) {
    let path = NSBezierPath(roundedRect: bounds.insetBy(dx: 4, dy: 4), xRadius: 9, yRadius: 9)
    NSColor.black.withAlphaComponent(0.72).setStroke()
    path.lineWidth = 6
    path.stroke()
    NSColor.systemYellow.setStroke()
    path.lineWidth = 3
    path.stroke()
  }
}

final class LiveOverlay: NSPanel {
  init() {
    super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel],
               backing: .buffered, defer: true)
    isOpaque = false
    backgroundColor = .clear
    hasShadow = false
    ignoresMouseEvents = true
    hidesOnDeactivate = false
    isReleasedWhenClosed = false
    animationBehavior = .none
    level = .floating
    OverlaySharing.register(self)
    collectionBehavior = [.fullScreenAuxiliary, .transient, .ignoresCycle]
    let ring = LiveRing()
    ring.setAccessibilityElement(false)
    contentView = ring
    setAccessibilityElement(false)
  }

  func mark(_ target: LiveTarget, avoiding panel: NSPanel) -> Bool {
    guard let primary = NSScreen.screens.first else { return false }
    let box = LiveLayout.appKit(target.frame, primaryTop: primary.frame.maxY)
    let ring = box.insetBy(dx: -8, dy: -8)
    guard NSScreen.screens.contains(where: { $0.frame.contains(box) }),
          !panel.frame.intersects(ring) else { return false }
    setFrame(ring, display: true)
    orderFrontRegardless()
    return isVisible
  }
}

/// A click must begin *after* the current offer appears. Reject events queued
/// behind a slow AX call, drag-ins, double clicks, and stale or unmatched ups.
struct LocalClick {
  struct Sample {
    let number: Int
    let time: TimeInterval
    let point: CGPoint
    let clicks: Int
    let hardware: Bool
  }

  // The HID transition must coincide with this event, not just some
  // physical click in the recent past. Require both halves independently.
  static func local(pid: Int64, tag: Int64, eventAge: TimeInterval, hidAge: TimeInterval) -> Bool {
    // Current button state can already be up when a queued down arrives.
    pid == 0 && tag == 0 && (0...0.20).contains(hidAge)
      && (0...0.20).contains(eventAge) && abs(hidAge - eventAge) <= 0.035
  }

  private var down: Sample?
  private var armedAt: TimeInterval = .infinity

  var tracking: Bool { down != nil }

  mutating func arm(now: TimeInterval, delay: TimeInterval = 0.50) {
    down = nil
    armedAt = now + delay
  }

  private func fresh(_ sample: Sample, now: TimeInterval) -> Bool {
    sample.hardware && sample.clicks == 1 && sample.time >= armedAt
      && (0...0.20).contains(now - sample.time)
  }

  mutating func begin(_ sample: Sample, now: TimeInterval) -> Bool {
    down = fresh(sample, now: now) ? sample : nil
    return down != nil
  }

  mutating func end(_ sample: Sample, now: TimeInterval) -> Bool {
    defer { down = nil }
    guard let down, fresh(sample, now: now), sample.number == down.number,
          (0...1.25).contains(sample.time - down.time) else { return false }
    return hypot(sample.point.x - down.point.x, sample.point.y - down.point.y) <= 8
  }
}

/// No target/action, keyboard equivalent, AXPress, or synthesized performClick
/// path reaches the handler. Fail closed on a remapper or unknown event source.
final class LocalButton: NSButton {
  var clicked: (() -> Void)?
  var rejected: (() -> Void)?
  var stopOnDown: (() -> Bool)?
  var confirmation = false
  private var click = LocalClick()

  override func performClick(_ sender: Any?) {}
  override func accessibilityPerformPress() -> Bool { false }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override var acceptsFirstResponder: Bool { false }

  func arm() {
    highlight(false)
    click.arm(now: ProcessInfo.processInfo.systemUptime, delay: confirmation ? 0.50 : 0)
  }

  private func sample(_ event: NSEvent) -> LocalClick.Sample? {
    guard isEnabled, !isHiddenOrHasHiddenAncestor, let window, window.isVisible,
          window === event.window, bounds.contains(convert(event.locationInWindow, from: nil)),
          event.buttonNumber == 0, let cg = event.cgEvent,
          cg.type == .leftMouseDown || cg.type == .leftMouseUp else { return nil }
    let hardware = LocalClick.local(
      pid: cg.getIntegerValueField(.eventSourceUnixProcessID), tag: cg.getIntegerValueField(.eventSourceUserData),
      eventAge: ProcessInfo.processInfo.systemUptime - event.timestamp,
      hidAge: CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: cg.type))
    return LocalClick.Sample(number: event.eventNumber, time: event.timestamp,
                             point: event.locationInWindow, clicks: event.clickCount, hardware: hardware)
  }

  override func mouseDown(with event: NSEvent) {
    guard isEnabled else { return }
    if stopOnDown?() == true { arm(); return }
    guard event.type == .leftMouseDown, let down = sample(event),
          click.begin(down, now: ProcessInfo.processInfo.systemUptime)
    else { arm(); rejected?(); return }
    highlight(true)
  }

  override func mouseDragged(with event: NSEvent) {
    if !bounds.contains(convert(event.locationInWindow, from: nil)) { arm() }
  }

  override func mouseUp(with event: NSEvent) {
    highlight(false)
    guard isEnabled, !isHiddenOrHasHiddenAncestor else { arm(); return }
    // An already refused down, drag off, or re-layout cancelled this pair.
    guard click.tracking else { return }
    guard bounds.contains(convert(event.locationInWindow, from: nil)) else { arm(); return }
    guard event.type == .leftMouseUp, let up = sample(event),
          click.end(up, now: ProcessInfo.processInfo.systemUptime)
    else { arm(); rejected?(); return }
    arm()
    clicked?()
  }
}
