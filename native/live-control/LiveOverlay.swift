import AppKit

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
    sharingType = .none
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
