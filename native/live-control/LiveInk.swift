import AppKit
import QuartzCore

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

  static func localTarget(_ pixels: CGRect, _ map: AgentDisplayMap) -> CGRect {
    CGRect(origin: local(CGPoint(x: pixels.minX, y: pixels.maxY), map),
           size: CGSize(width: pixels.width / map.sx, height: pixels.height / map.sy))
      .intersection(CGRect(origin: .zero, size: map.size))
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

  /// Only presentation is animated. Never hold up Guide, Act or the next utterance.
  static func duration(_ mark: Mark, reduceMotion: Bool) -> TimeInterval {
    if reduceMotion { return 0 }
    switch mark.kind {
    case .point: return 0.14
    case .highlight, .circle: return 0.28
    case .arrow: return 0.22
    }
  }

  /// Prefer open space above a box or beside a point. At the edges, flip
  /// the caption instead of clamping it back across the control.
  static func caption(_ size: CGSize, mark: Mark, bounds: CGRect, occupied: [CGRect],
                      control: CGRect? = nil) -> CGRect {
    let safe = bounds.insetBy(dx: 5, dy: 5)
    let w = min(size.width, safe.width), h = min(size.height, safe.height)
    let target = mark.rect.union(control ?? .null)
    let anchor = target.midX - w / 2
    let above = CGPoint(x: anchor, y: target.maxY + 10)
    let below = CGPoint(x: anchor, y: target.minY - h - 10)
    let right = CGPoint(x: target.maxX + 10, y: target.midY - h / 2)
    let left = CGPoint(x: target.minX - w - 10, y: target.midY - h / 2)
    // A trailing menu button often has its row label immediately to the
    // left. When there is no room to its right, keep the whole row legible.
    var origins = mark.kind == .point ? [right, above, below, left] : [above, below, right, left]
    // When two marks share a corner, the first label may have been
    // pushed inward. Also try stacking against its actual edge.
    for box in occupied.suffix(8) {
      origins.append(CGPoint(x: target.minX, y: box.maxY + 6))
      origins.append(CGPoint(x: target.minX, y: box.minY - h - 6))
    }
    var best = CGRect.zero
    var cost = CGFloat.infinity
    for origin in origins {
      let box = CGRect(x: min(max(safe.minX, origin.x), safe.maxX - w),
                       y: min(max(safe.minY, origin.y), safe.maxY - h), width: w, height: h)
      func overlap(_ other: CGRect) -> CGFloat {
        let shared = box.intersection(other.insetBy(dx: -4, dy: -4))
        return shared.isNull ? 0 : shared.width * shared.height
      }
      // Prefer an unobscured target, then avoid captions already in use.
      let score = (overlap(target) > 0 ? w * h : 0) + overlap(target) +
        occupied.reduce(0) { $0 + overlap($1) }
      if score < cost { best = box; cost = score }
      if score == 0 { break }
    }
    return best
  }

  /// The fade-out after 6 s; none with Reduce Motion.
  static func fadeDuration(reduceMotion: Bool) -> TimeInterval { reduceMotion ? 0 : 0.4 }

  /// Speech or streaming can separate two marks in the same step by
  /// seconds. A new observation, not a delay, starts a new group.
  static func replaces(previous: String?, observation: String) -> Bool {
    previous != observation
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

/// One Core Animation stroke per mark. Paths stay in display points.
@MainActor
final class InkView: NSView {
  private var occupied: [CGRect] = []
  private var captions: [(layer: CALayer, mark: InkGeometry.Mark, target: CGRect, index: Int)] = []
  private let drawing = CALayer()
  override var isFlipped: Bool { false }

  func reset() {
    drawing.sublayers = nil
    occupied = []
    captions = []
  }

  func append(_ mark: InkGeometry.Mark, scale: CGFloat, reduceMotion: Bool, control: CGRect? = nil,
              textScale: CGFloat = 1, avoiding: [CGRect] = []) {
    guard bounds.width > 32, bounds.height > 32 else { return }
    // A clipped control can have no visible area. Fall back to the point
    // for both the stroke and its caption instead of expanding a null rect.
    let control = control.flatMap { $0.isNull || $0.isEmpty || $0.isInfinite ? nil : $0 }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    if drawing.superlayer == nil {
      wantsLayer = true
      layer?.addSublayer(drawing)
    }
    drawing.frame = bounds
    // The planner can circle a point after its label is already on screen.
    // Move just that label outside the larger target, keeping the other labels still.
    if mark.kind == .circle {
      for caption in captions where mark.rect.intersects(caption.target)
        && mark.rect.insetBy(dx: -3, dy: -3).intersects(caption.layer.frame) {
        let target = mark.rect.union(caption.target)
        var others = occupied
        others.remove(at: caption.index)
        others += avoiding
        let box = InkGeometry.caption(caption.layer.frame.size, mark: caption.mark, bounds: bounds,
                                      occupied: others, control: target)
        guard !box.intersects(target), !others.contains(where: { $0.intersects(box) }) else { continue }
        caption.layer.frame = box
        occupied[caption.index] = box
      }
    }
    let duration = InkGeometry.duration(mark, reduceMotion: reduceMotion)
    func reveal(_ layer: CALayer) {
      let appear = CABasicAnimation(keyPath: "opacity")
      appear.fromValue = 0
      appear.toValue = 1
      appear.duration = reduceMotion ? 0.15 : min(0.12, max(duration, 0.12))
      layer.add(appear, forKey: "reveal")
    }
    var colours: (stroke: CGColor, keyline: CGColor, gold: CGColor, halo: CGColor, card: CGColor, ink: NSColor,
                  muted: NSColor, edge: CGColor) =
      (NSColor.clear.cgColor, NSColor.clear.cgColor, NSColor.clear.cgColor, NSColor.clear.cgColor,
       NSColor.clear.cgColor, .labelColor, .secondaryLabelColor, NSColor.clear.cgColor)
    let dark = PersiPalette.isDark(effectiveAppearance)
    effectiveAppearance.performAsCurrentDrawingAppearance {
      colours = (PersiPalette.stroke.cgColor, NSColor.white.withAlphaComponent(dark ? 0.55 : 0.92).cgColor,
                 PersiPalette.ringGold.cgColor, PersiPalette.halo.cgColor, PersiPalette.card.cgColor,
                 // A text layer has no appearance of its own: resolve the colours now.
                 NSColor(cgColor: PersiPalette.cardInk.cgColor) ?? .labelColor,
                 NSColor(cgColor: PersiPalette.cardMuted.cgColor) ?? .secondaryLabelColor,
                 (dark ? NSColor.white.withAlphaComponent(0.14) : NSColor.black.withAlphaComponent(0.14)).cgColor)
    }
    // A control or a highlighted box gets a gold ring 5 pt outside it, glowing outward, so the
    // target's own label keeps its contrast. It pops in from 1.22 on a spring.
    let ringed: CGRect? = {
      switch mark.kind {
      case .point: return control
      case .highlight: return mark.rect
      default: return nil
      }
    }()
    if let box = ringed {
      let ring = box.insetBy(dx: -5, dy: -5)
      let radius = min(10, min(box.width, box.height) / 2) + 5
      let group = CALayer()
      group.frame = bounds
      let centre = CGPoint(x: ring.midX, y: ring.midY)
      group.anchorPoint = CGPoint(x: centre.x / max(1, bounds.width), y: centre.y / max(1, bounds.height))
      group.position = centre
      for (inset, width, colour) in [(CGFloat(-4), CGFloat(6), colours.halo), (0, 2, colours.gold)] {
        let line = CAShapeLayer()
        line.frame = bounds
        line.contentsScale = scale
        let shape = ring.insetBy(dx: inset, dy: inset)
        line.path = CGPath(roundedRect: shape, cornerWidth: radius - inset, cornerHeight: radius - inset, transform: nil)
        line.lineWidth = width
        line.strokeColor = colour
        line.fillColor = nil
        group.addSublayer(line)
      }
      drawing.addSublayer(group)
      reveal(group)
      if !reduceMotion {
        let pop = CASpringAnimation(keyPath: "transform.scale")
        pop.mass = 1
        pop.stiffness = 230
        pop.damping = 18
        pop.fromValue = 1.22
        pop.toValue = 1
        pop.duration = pop.settlingDuration
        group.add(pop, forKey: "pop")
      }
    } else {
      let path = CGMutablePath()
      switch mark.kind {
      case .point, .circle:
        path.addEllipse(in: mark.rect)
      case .highlight:
        break
      case .arrow:
        let dx = mark.to.x - mark.from.x, dy = mark.to.y - mark.from.y
        let length = max(1, hypot(dx, dy))
        let bend = min(18, length * 0.085)
        let middle = CGPoint(x: mark.rect.midX - dy * bend / length,
                             y: mark.rect.midY + dx * bend / length)
        path.move(to: mark.from)
        path.addQuadCurve(to: mark.to, control: middle)
        let angle = atan2(mark.to.y - middle.y, mark.to.x - middle.x)
        let head = min(16, length * 0.36)
        for offset in [CGFloat.pi * 0.83, -CGFloat.pi * 0.83] {
          path.move(to: mark.to)
          path.addLine(to: CGPoint(x: mark.to.x + head * cos(angle + offset),
                                   y: mark.to.y + head * sin(angle + offset)))
        }
      }
      // A light keyline keeps the ink legible on dark and busy screens.
      for outline in [true, false] {
        let line = CAShapeLayer()
        line.frame = bounds
        line.contentsScale = scale
        line.path = path
        line.lineCap = .round
        line.lineJoin = .round
        line.lineWidth = outline ? 5.5 : 2.75
        line.strokeColor = outline ? colours.keyline : colours.stroke
        line.fillColor = nil
        drawing.addSublayer(line)
        if duration > 0 {
          let draw = CABasicAnimation(keyPath: "strokeEnd")
          draw.fromValue = 0
          draw.toValue = 1
          draw.duration = duration
          draw.timingFunction = CAMediaTimingFunction(controlPoints: 0.25, 0.1, 0.22, 1)
          line.add(draw, forKey: "draw")
        }
      }
      if mark.kind == .point {
        let core = CAShapeLayer()
        core.frame = bounds
        core.contentsScale = scale
        core.path = CGPath(ellipseIn: mark.rect.insetBy(dx: 5, dy: 5), transform: nil)
        core.strokeColor = NSColor.white.cgColor
        core.fillColor = colours.stroke
        drawing.addSublayer(core)
        reveal(core)
      }
    }
    if let text = mark.label {
      let paragraph = NSMutableParagraphStyle()
      paragraph.lineBreakMode = .byWordWrapping
      paragraph.paragraphSpacing = 2
      let fontSize = min(25, max(13, 16 * textScale))
      // "Search is here. Click it when you are ready." reads as a title and a line under it.
      let split = text.range(of: ". ").map { (String(text[..<$0.lowerBound]) + ".", String(text[$0.upperBound...])) }
      let parts = split.flatMap { $0.0.count > 1 && !$0.1.isEmpty ? $0 : nil }
      let caption = NSMutableAttributedString(string: parts.map { String($0.0.dropLast()) } ?? text, attributes: [
        .font: NSFont.systemFont(ofSize: fontSize, weight: .semibold),
        .paragraphStyle: paragraph, .foregroundColor: colours.ink,
      ])
      if let parts {
        caption.append(NSAttributedString(string: "\n" + parts.1, attributes: [
          .font: NSFont.systemFont(ofSize: max(13, fontSize - 1)), .paragraphStyle: paragraph,
          .foregroundColor: colours.muted,
        ]))
      }
      let pad = ceil(fontSize * 0.8)
      let limit = max(1, min(bounds.width - 2 * pad - 24, 300 * max(1, textScale)))
      let measured = caption.boundingRect(with: CGSize(width: limit, height: .greatestFiniteMagnitude),
                                          options: [.usesLineFragmentOrigin, .usesFontLeading])
      let size = CGSize(width: ceil(measured.width) + 2 * pad + 2, height: ceil(measured.height) + 1.5 * pad + 2)
      // Place the callout clear of the ring and its glow, never over the target.
      let clear = ringed.map { $0.insetBy(dx: -11, dy: -11) } ?? control
      let box = InkGeometry.caption(size, mark: mark, bounds: bounds, occupied: occupied + avoiding, control: clear)
      guard !box.intersects(control ?? mark.rect) else { return }
      let card = CALayer()
      card.frame = box
      // Later strokes must never paint over text, even when the label cannot move.
      card.zPosition = 1
      card.backgroundColor = colours.card
      card.cornerRadius = min(14, max(11, pad))
      card.borderColor = colours.edge
      card.borderWidth = 0.5
      card.shadowOffset = CGSize(width: 0, height: -8)
      card.shadowRadius = 14
      card.shadowOpacity = dark ? 0.6 : 0.22
      let label = CATextLayer()
      label.contentsScale = scale
      label.frame = card.bounds.insetBy(dx: pad, dy: pad * 0.75)
      label.isWrapped = true
      label.alignmentMode = .left
      label.truncationMode = .end
      label.string = caption
      card.addSublayer(label)
      drawing.addSublayer(card)
      // A hairline joins the callout to its ring.
      if let ring = ringed?.insetBy(dx: -5, dy: -5) {
        let join = CGMutablePath()
        if box.minY >= ring.maxY {
          let x = min(max(ring.midX, box.minX + 14), box.maxX - 14)
          join.move(to: CGPoint(x: x, y: box.minY))
          join.addLine(to: CGPoint(x: x, y: ring.maxY + 3))
        } else if box.maxY <= ring.minY {
          let x = min(max(ring.midX, box.minX + 14), box.maxX - 14)
          join.move(to: CGPoint(x: x, y: box.maxY))
          join.addLine(to: CGPoint(x: x, y: ring.minY - 3))
        } else if box.minX >= ring.maxX {
          let y = min(max(ring.midY, box.minY + 10), box.maxY - 10)
          join.move(to: CGPoint(x: box.minX, y: y))
          join.addLine(to: CGPoint(x: ring.maxX + 3, y: y))
        } else if box.maxX <= ring.minX {
          let y = min(max(ring.midY, box.minY + 10), box.maxY - 10)
          join.move(to: CGPoint(x: box.maxX, y: y))
          join.addLine(to: CGPoint(x: ring.minX - 3, y: y))
        }
        if !join.isEmpty {
          let hair = CAShapeLayer()
          hair.frame = bounds
          hair.contentsScale = scale
          hair.path = join
          hair.lineWidth = 1
          hair.strokeColor = colours.gold
          hair.opacity = 0.9
          drawing.addSublayer(hair)
          reveal(hair)
        }
      }
      reveal(card)
      if !reduceMotion {
        let slide = CASpringAnimation(keyPath: "position.y")
        slide.mass = 1
        slide.stiffness = 170
        slide.damping = 22
        slide.fromValue = card.position.y + (box.midY > (ringed ?? mark.rect).midY ? -8 : 8)
        slide.toValue = card.position.y
        slide.duration = slide.settlingDuration
        card.add(slide, forKey: "slide")
      }
      captions.append((card, mark, mark.rect.union(control ?? .null), occupied.count))
      occupied.append(box)
    }
    // A point can label a control inside a highlighted row. The rest
    // of the row is usable space, unlike the caption and point itself.
    if mark.kind == .point || mark.kind == .circle { occupied.append(mark.rect.union(control ?? .null)) }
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
  private var drawnFor: String?
  private var display: UInt32?
  private var fade: DispatchWorkItem?
  private var fades = InkFade()

  func draw(_ ink: AgentInk, map: AgentDisplayMap, observation: String, target: CGRect? = nil,
            textScale: CGFloat = 1, avoiding: [CGRect] = []) -> Bool {
    guard let mark = InkGeometry.mark(ink, map: map) else {
      clear()
      return true
    }
    guard let screen = NSScreen.screens.first(where: { AgentDisplays.map(screen: $0) == map }) else { return false }
    if display != map.displayID || InkGeometry.replaces(previous: drawnFor, observation: observation) {
      view.reset()
    }
    display = map.displayID
    drawnFor = observation
    panel.setFrame(screen.frame, display: false)
    view.frame = CGRect(origin: .zero, size: screen.frame.size)
    fade?.cancel()
    fades.cancel()
    // A zero-length animation replaces a fade still in flight, so it cannot finish at 0 later.
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0
      self.panel.animator().alphaValue = 1
    }
    panel.alphaValue = 1
    panel.orderFrontRegardless()
    // The panel may still report the scale of its previous display.
    view.append(mark, scale: screen.backingScaleFactor,
                reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
                control: target.map { InkGeometry.localTarget($0, map) }, textScale: textScale,
                avoiding: avoiding.map { $0.offsetBy(dx: -screen.frame.minX, dy: -screen.frame.minY) })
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
    drawnFor = nil
    view.reset()
    panel.orderOut(nil)
  }
}
