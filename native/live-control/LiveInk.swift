import AppKit

/// Ink geometry in the local coordinates of an overlay that covers one display exactly
/// (AppKit, origin at its bottom left). Pure; AgentTests checks Retina and secondary displays.
enum InkGeometry {
  enum Kind: Equatable { case point, highlight, circle, arrow }

  struct Mark: Equatable {
    let kind: Kind
    let rect: CGRect
    let from: CGPoint
    let to: CGPoint
    let label: String?
  }

  static let pointRadius: CGFloat = 9

  static func local(_ point: CGPoint, _ map: AgentDisplayMap) -> CGPoint {
    CGPoint(x: point.x / map.sx, y: map.size.height - point.y / map.sy)
  }

  static func mark(_ ink: AgentInk, map: AgentDisplayMap) -> Mark? {
    switch ink {
    case .point(let x, let y, let label):
      let centre = local(CGPoint(x: CGFloat(x) + 0.5, y: CGFloat(y) + 0.5), map)
      let rect = CGRect(x: centre.x - pointRadius, y: centre.y - pointRadius, width: pointRadius * 2,
                        height: pointRadius * 2)
      return Mark(kind: .point, rect: rect, from: centre, to: centre, label: label)
    case .highlight(let x, let y, let w, let h, let label):
      let top = local(CGPoint(x: x, y: y), map)
      let bottom = local(CGPoint(x: x + w, y: y + h), map)
      let rect = CGRect(x: top.x, y: bottom.y, width: bottom.x - top.x, height: top.y - bottom.y)
      return Mark(kind: .highlight, rect: rect, from: top, to: bottom, label: label)
    case .circle(let x, let y, let r):
      let centre = local(CGPoint(x: x, y: y), map)
      let rx = CGFloat(r) / map.sx
      let ry = CGFloat(r) / map.sy
      return Mark(kind: .circle, rect: CGRect(x: centre.x - rx, y: centre.y - ry, width: rx * 2, height: ry * 2),
                  from: centre, to: centre, label: nil)
    case .arrow(let x1, let y1, let x2, let y2):
      let from = local(CGPoint(x: x1, y: y1), map)
      let to = local(CGPoint(x: x2, y: y2), map)
      let rect = CGRect(x: min(from.x, to.x), y: min(from.y, to.y), width: abs(to.x - from.x),
                        height: abs(to.y - from.y))
      return Mark(kind: .arrow, rect: rect, from: from, to: to, label: nil)
    case .clear:
      return nil
    }
  }

  /// The fade-out after 6 s; none with Reduce Motion.
  static func fadeDuration(reduceMotion: Bool) -> TimeInterval { reduceMotion ? 0 : 0.4 }

  /// A step groups marks drawn within half a second; a later one replaces them.
  static func replaces(previous: TimeInterval?, now: TimeInterval) -> Bool {
    guard let previous else { return true }
    return now - previous > 0.5
  }
}

/// Which fade is current. A fade that started before the newest mark or a clear never clears. Pure.
struct InkFade {
  private var generation = 0
  private var active: Int?

  mutating func begin() -> Int {
    generation += 1
    active = generation
    return generation
  }

  mutating func cancel() { active = nil }

  func isCurrent(_ token: Int) -> Bool { active == token }
}

private final class InkView: NSView {
  var marks: [InkGeometry.Mark] = [] { didSet { needsDisplay = true } }
  override var isFlipped: Bool { false }

  private func stroke(_ path: NSBezierPath, width: CGFloat) {
    NSColor.white.withAlphaComponent(0.85).setStroke()
    path.lineWidth = width + 3
    path.stroke()
    NSColor.systemIndigo.setStroke()
    path.lineWidth = width
    path.stroke()
  }

  private func label(_ text: String, at point: CGPoint) {
    let attributes: [NSAttributedString.Key: Any] = [
      .font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: NSColor.white,
    ]
    let string = NSAttributedString(string: text, attributes: attributes)
    let size = string.size()
    var box = CGRect(x: point.x, y: point.y, width: size.width + 16, height: size.height + 8)
    box.origin.x = min(max(4, box.minX), bounds.maxX - box.width - 4)
    box.origin.y = min(max(4, box.minY), bounds.maxY - box.height - 4)
    let pill = NSBezierPath(roundedRect: box, xRadius: box.height / 2, yRadius: box.height / 2)
    NSColor.systemIndigo.withAlphaComponent(0.94).setFill()
    pill.fill()
    string.draw(at: CGPoint(x: box.minX + 8, y: box.minY + 4))
  }

  override func draw(_ dirtyRect: NSRect) {
    for mark in marks {
      switch mark.kind {
      case .point:
        let dot = NSBezierPath(ovalIn: mark.rect)
        NSColor.systemIndigo.withAlphaComponent(0.35).setFill()
        dot.fill()
        stroke(dot, width: 3)
        let core = NSBezierPath(ovalIn: mark.rect.insetBy(dx: 6, dy: 6))
        NSColor.systemIndigo.setFill()
        core.fill()
        if let text = mark.label { label(text, at: CGPoint(x: mark.rect.maxX + 6, y: mark.rect.minY - 6)) }
      case .highlight:
        let box = NSBezierPath(roundedRect: mark.rect.insetBy(dx: -3, dy: -3), xRadius: 8, yRadius: 8)
        NSColor.systemIndigo.withAlphaComponent(0.12).setFill()
        box.fill()
        stroke(box, width: 3)
        if let text = mark.label { label(text, at: CGPoint(x: mark.rect.minX, y: mark.rect.maxY + 8)) }
      case .circle:
        stroke(NSBezierPath(ovalIn: mark.rect), width: 3)
      case .arrow:
        let line = NSBezierPath()
        line.move(to: mark.from)
        line.line(to: mark.to)
        line.lineCapStyle = .round
        let angle = atan2(mark.to.y - mark.from.y, mark.to.x - mark.from.x)
        for side in [CGFloat.pi * 0.82, -CGFloat.pi * 0.82] {
          line.move(to: mark.to)
          line.line(to: CGPoint(x: mark.to.x + 16 * cos(angle + side), y: mark.to.y + 16 * sin(angle + side)))
        }
        stroke(line, width: 3)
      }
    }
  }
}

/// Click-through marks over the observed display. They fade after 6 s, give way to the next
/// step and clear on Esc or `clear`. Never captured, never in the way of a click.
@MainActor
final class LiveInk {
  private let view = InkView()
  private lazy var panel: NSPanel = {
    let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered,
                        defer: true)
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = false
    panel.ignoresMouseEvents = true
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.animationBehavior = .none
    panel.level = .statusBar
    panel.sharingType = .none
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .stationary]
    panel.contentView = view
    panel.setAccessibilityElement(false)
    view.setAccessibilityElement(false)
    return panel
  }()
  private var drawnAt: TimeInterval?
  private var display: UInt32?
  private var fade: DispatchWorkItem?
  private var fades = InkFade()

  func draw(_ ink: AgentInk, map: AgentDisplayMap, now: TimeInterval) -> Bool {
    guard let mark = InkGeometry.mark(ink, map: map) else {
      clear()
      return true
    }
    let frame = map.appKitDisplay(primaryHeight: AgentDisplays.primaryHeight)
    guard NSScreen.screens.contains(where: { $0.frame.intersects(frame) }) else { return false }
    if display != map.displayID || InkGeometry.replaces(previous: drawnAt, now: now) { view.marks = [] }
    display = map.displayID
    drawnAt = now
    panel.setFrame(frame, display: false)
    view.frame = CGRect(origin: .zero, size: frame.size)
    view.marks.append(mark)
    fade?.cancel()
    fades.cancel()
    // A zero-length animation replaces a fade still in flight, so it cannot finish at 0 later.
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0
      self.panel.animator().alphaValue = 1
    }
    panel.alphaValue = 1
    panel.orderFrontRegardless()
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      let token = self.fades.begin()
      let duration = InkGeometry.fadeDuration(
        reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
      guard duration > 0 else {
        self.clear()
        return
      }
      NSAnimationContext.runAnimationGroup({ context in
        context.duration = duration
        self.panel.animator().alphaValue = 0
      }, completionHandler: { [weak self] in
        MainActor.assumeIsolated {
          guard let self, self.fades.isCurrent(token) else { return }
          self.clear()
        }
      })
    }
    fade = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 6, execute: work)
    return true
  }

  func clear() {
    fade?.cancel()
    fade = nil
    fades.cancel()
    drawnAt = nil
    view.marks = []
    panel.orderOut(nil)
  }
}
