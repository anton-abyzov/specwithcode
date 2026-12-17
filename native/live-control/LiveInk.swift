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
    case .clear, .text, .path:
      // Text and path ink are drawn by `InkRender`.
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

  /// Prefer open space above a box or beside a point. At the edges, flip the caption instead of
  /// clamping it back across the control. `bounds` is the safe part of the display: no menu bar,
  /// notch or Dock. The rules are TextLayout's, shared with the reply and the approval.
  static func caption(_ size: CGSize, mark: Mark, bounds: CGRect, occupied: [CGRect],
                      control: CGRect? = nil) -> CGRect {
    let target = mark.rect.union(control ?? .null)
    // A trailing menu button often has its row label immediately to the left, so a point
    // labels to its right first and otherwise keeps the whole row legible from above.
    let prefer: [TextLayout.Side] = mark.kind == .point ? [.right, .above, .below, .left] : [.above, .below, .right, .left]
    return TextLayout.place(TextLayout.Request(size: size, anchor: target, area: bounds.insetBy(dx: 5, dy: 5),
                                               avoid: occupied, prefer: prefer, gap: 10)).frame
  }

  /// The fade-out after 6 s; none with Reduce Motion.
  static func fadeDuration(reduceMotion: Bool) -> TimeInterval { reduceMotion ? 0 : 0.4 }

  /// Speech or streaming can separate two marks in the same step by
  /// seconds. A new observation, not a delay, starts a new group.
  static func replaces(previous: String?, observation: String) -> Bool {
    previous != observation
  }
}

/// The ink set (t83, 3.5): ten colours, each with a thin contrasting halo so it reads on light
/// and dark screens. Pure; AgentTests pins the names to `INK_COLOURS`.
enum InkPalette {
  static let hex: [String: UInt32] = [
    "red": 0xFF3B30, "orange": 0xFF9500, "yellow": 0xFFCC00, "green": 0x34C759, "blue": 0x0A84FF,
    "purple": 0xAF52DE, "pink": 0xFF2D55, "white": 0xFFFFFF, "black": 0x000000, "gray": 0x8E8E93,
  ]

  static func rgb(_ value: UInt32) -> (r: CGFloat, g: CGFloat, b: CGFloat) {
    (CGFloat((value >> 16) & 0xff) / 255, CGFloat((value >> 8) & 0xff) / 255, CGFloat(value & 0xff) / 255)
  }

  /// Relative luminance in sRGB, 0 to 1.
  static func luminance(_ value: UInt32) -> CGFloat {
    let c = rgb(value)
    func lin(_ v: CGFloat) -> CGFloat { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
  }

  /// Light inks get a dark halo, dark inks a light one.
  static func haloIsDark(_ name: String) -> Bool { luminance(hex[name] ?? 0) > 0.45 }

  static func colour(_ name: String) -> NSColor? {
    guard let value = hex[name] else { return nil }
    let c = rgb(value)
    return NSColor(srgbRed: c.r, green: c.g, blue: c.b, alpha: 1)
  }

  static func halo(_ name: String) -> NSColor {
    haloIsDark(name) ? NSColor.black.withAlphaComponent(0.55) : NSColor.white.withAlphaComponent(0.85)
  }
}

/// Geometry of text and path ink in overlay coordinates (t83, 5.3). Pure.
enum InkStrokes {
  /// The write-on speed in frame pixels a second; none with Reduce Motion.
  static let writeOnSpeed: Double = 700
  static let maxWriteOn: TimeInterval = 20

  static func local(_ strokes: [[AgentPoint]], _ map: AgentDisplayMap) -> [[CGPoint]] {
    strokes.map { $0.map { InkGeometry.local(CGPoint(x: CGFloat($0.x) + 0.5, y: CGFloat($0.y) + 0.5), map) } }
  }

  /// One open polyline per stroke, round caps and joins come from the layer.
  static func path(_ strokes: [[CGPoint]]) -> CGPath {
    let path = CGMutablePath()
    for stroke in strokes {
      guard let first = stroke.first else { continue }
      path.move(to: first)
      for point in stroke.dropFirst() { path.addLine(to: point) }
      if stroke.count == 1 { path.addLine(to: first) }
    }
    return path
  }

  static func length(_ strokes: [[AgentPoint]]) -> Double {
    strokes.reduce(0) { $0 + AgentGesture.length($1.map { CGPoint(x: $0.x, y: $0.y) }) }
  }

  static func writeOn(_ strokes: [[AgentPoint]], reduceMotion: Bool) -> TimeInterval {
    reduceMotion ? 0 : min(maxWriteOn, length(strokes) / writeOnSpeed)
  }

  /// A width in frame pixels as display points.
  static func width(_ pixels: Int, _ map: AgentDisplayMap) -> CGFloat { max(0.5, CGFloat(pixels) / map.sx) }

  /// The system font size whose cap height is `size` frame pixels on this display.
  static func fontSize(capPixels size: Int, _ map: AgentDisplayMap, capRatio: CGFloat) -> CGFloat {
    max(4, CGFloat(size) / map.sy / max(0.4, capRatio))
  }

  /// The text's top left in overlay coordinates (AppKit, origin bottom left).
  static func textOrigin(x: Int, y: Int, _ map: AgentDisplayMap) -> CGPoint {
    InkGeometry.local(CGPoint(x: x, y: y), map)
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

  /// A text or path layer made by `InkRender`.
  func append(layer mark: CALayer) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    if drawing.superlayer == nil {
      wantsLayer = true
      layer?.addSublayer(drawing)
    }
    drawing.frame = bounds
    drawing.addSublayer(mark)
  }

  func append(_ mark: InkGeometry.Mark, scale: CGFloat, reduceMotion: Bool, control: CGRect? = nil,
              textScale: CGFloat = 1, avoiding: [CGRect] = [], safe: CGRect? = nil, paint: String? = nil) {
    // Text stays out of the menu bar, the notch and the Dock; strokes may still reach them.
    let room = safe.map { $0.intersection(bounds) }.flatMap { $0.isNull || $0.width < 64 || $0.height < 64 ? nil : $0 } ?? bounds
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
        let box = InkGeometry.caption(caption.layer.frame.size, mark: caption.mark, bounds: room,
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
    // A colour from the ink set replaces the stroke and its keyline; captions keep the card.
    if let paint, let ink = InkPalette.colour(paint) {
      colours.stroke = ink.cgColor
      colours.keyline = InkPalette.halo(paint).cgColor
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
      let limit = max(1, min(room.width - 2 * pad - 24, 300 * max(1, textScale)))
      let measured = caption.boundingRect(with: CGSize(width: limit, height: .greatestFiniteMagnitude),
                                          options: [.usesLineFragmentOrigin, .usesFontLeading])
      let size = CGSize(width: ceil(measured.width) + 2 * pad + 2, height: ceil(measured.height) + 1.5 * pad + 2)
      // Place the callout clear of the ring and its glow, never over the target.
      let clear = ringed.map { $0.insetBy(dx: -11, dy: -11) } ?? control
      let box = InkGeometry.caption(size, mark: mark, bounds: room, occupied: occupied + avoiding, control: clear)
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

/// Core Animation layers for text and path ink, in overlay coordinates. Paths keep round caps and
/// joins with a halo below; text uses the system font, or the desktop's handwriting strokes.
@MainActor
enum InkRender {
  static func layer(_ ink: AgentInk, map: AgentDisplayMap, bounds: CGRect, scale: CGFloat,
                    reduceMotion: Bool) -> CALayer? {
    switch ink {
    case .path(let strokes, let colour, let width, _):
      return strokesLayer(strokes, colour: colour, width: InkStrokes.width(width, map), map: map, bounds: bounds,
                          scale: scale, reduceMotion: reduceMotion)
    case .text(let x, let y, let size, let text, let colour, _, _, let strokes):
      if let strokes {
        // Hand-drawn words: a pen about a tenth of the cap height, at least 2 pt.
        let pen = max(2, CGFloat(size) / map.sy / 9)
        return strokesLayer(strokes, colour: colour, width: pen, map: map, bounds: bounds, scale: scale,
                            reduceMotion: reduceMotion)
      }
      return textLayer(text, x: x, y: y, size: size, colour: colour, map: map, bounds: bounds, scale: scale,
                       reduceMotion: reduceMotion)
    default:
      return nil
    }
  }

  private static func strokesLayer(_ strokes: [[AgentPoint]], colour: String, width: CGFloat, map: AgentDisplayMap,
                                   bounds: CGRect, scale: CGFloat, reduceMotion: Bool) -> CALayer {
    let group = CALayer()
    group.frame = bounds
    let path = InkStrokes.path(InkStrokes.local(strokes, map))
    let duration = InkStrokes.writeOn(strokes, reduceMotion: reduceMotion)
    for halo in [true, false] {
      let line = CAShapeLayer()
      line.frame = bounds
      line.contentsScale = scale
      line.path = path
      line.lineCap = .round
      line.lineJoin = .round
      line.lineWidth = halo ? width + 2.5 : width
      line.strokeColor = (halo ? InkPalette.halo(colour) : InkPalette.colour(colour) ?? .systemRed).cgColor
      line.fillColor = nil
      group.addSublayer(line)
      if duration > 0 {
        let draw = CABasicAnimation(keyPath: "strokeEnd")
        draw.fromValue = 0
        draw.toValue = 1
        draw.duration = duration
        draw.timingFunction = CAMediaTimingFunction(name: .linear)
        line.add(draw, forKey: "draw")
      }
    }
    return group
  }

  private static func textLayer(_ text: String, x: Int, y: Int, size: Int, colour: String, map: AgentDisplayMap,
                                bounds: CGRect, scale: CGFloat, reduceMotion: Bool) -> CALayer {
    let probe = NSFont.systemFont(ofSize: 100, weight: .semibold)
    let font = NSFont.systemFont(ofSize: InkStrokes.fontSize(capPixels: size, map, capRatio: probe.capHeight / 100),
                                 weight: .semibold)
    let ink = InkPalette.colour(colour) ?? .systemRed
    let words = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: ink])
    let measured = words.boundingRect(with: CGSize(width: bounds.width, height: bounds.height),
                                      options: [.usesLineFragmentOrigin, .usesFontLeading])
    let top = InkStrokes.textOrigin(x: x, y: y, map)
    // The cap line sits at y: the layer starts one ascender less cap height above it.
    let lift = font.ascender - font.capHeight
    let box = CGRect(x: top.x, y: top.y + lift - ceil(measured.height), width: ceil(measured.width) + 2,
                     height: ceil(measured.height) + 1)
    let label = CATextLayer()
    label.contentsScale = scale
    label.frame = box
    label.string = words
    label.isWrapped = false
    label.alignmentMode = .left
    // The halo: a tight shadow in the contrasting colour.
    label.shadowColor = InkPalette.halo(colour).cgColor
    label.shadowOpacity = 1
    label.shadowRadius = 1.5
    label.shadowOffset = .zero
    if !reduceMotion {
      let appear = CABasicAnimation(keyPath: "opacity")
      appear.fromValue = 0
      appear.toValue = 1
      appear.duration = 0.15
      label.add(appear, forKey: "reveal")
    }
    return label
  }
}

/// The `stay` marks (t83, 5.3): their own click-through panel per display, apart from the marks
/// that fade. At most 32 at once, the oldest going first; each lasts 5 minutes at most, and all
/// clear on `clear`, Esc, Stop and the end of the session. Never in the helper's own looks; in
/// screen recordings only when the person allows it (`OverlaySharing`).
struct StageMarks {
  struct Mark: Equatable {
    let id: Int
    let display: UInt32
    let added: TimeInterval
  }

  static let limit = AgentWire.maxInkStay
  static let lifetime = TimeInterval(AgentWire.inkStayMs) / 1000
  private(set) var marks: [Mark] = []
  private var next = 0

  /// Adds a mark and returns it with any marks it pushed out, oldest first.
  mutating func add(display: UInt32, at now: TimeInterval) -> (mark: Mark, dropped: [Mark]) {
    next += 1
    let mark = Mark(id: next, display: display, added: now)
    marks.append(mark)
    var dropped: [Mark] = []
    while marks.count > Self.limit { dropped.append(marks.removeFirst()) }
    return (mark, dropped)
  }

  /// Marks older than 5 minutes, removed.
  mutating func expire(at now: TimeInterval) -> [Mark] {
    let old = marks.filter { now - $0.added >= Self.lifetime }
    marks.removeAll { now - $0.added >= Self.lifetime }
    return old
  }

  mutating func clear() -> [Mark] {
    defer { marks = [] }
    return marks
  }
}

@MainActor
final class LiveStageInk {
  private var panels: [UInt32: (panel: NSPanel, view: NSView)] = [:]
  private var layers: [Int: CALayer] = [:]
  private var state = StageMarks()
  private var timer: Timer?

  var count: Int { state.marks.count }

  private func panel(for screen: NSScreen, display: UInt32) -> (panel: NSPanel, view: NSView) {
    if let existing = panels[display] { return existing }
    let view = NSView()
    view.wantsLayer = true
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
    OverlaySharing.register(panel)
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .stationary]
    panel.contentView = view
    panel.setAccessibilityElement(false)
    view.setAccessibilityElement(false)
    panels[display] = (panel, view)
    return (panel, view)
  }

  func add(_ ink: AgentInk, map: AgentDisplayMap) -> Bool {
    guard let screen = NSScreen.screens.first(where: { AgentDisplays.map(screen: $0) == map }) else { return false }
    let surface = panel(for: screen, display: map.displayID)
    surface.panel.setFrame(screen.frame, display: false)
    surface.view.frame = CGRect(origin: .zero, size: screen.frame.size)
    guard let layer = InkRender.layer(ink, map: map, bounds: surface.view.bounds, scale: screen.backingScaleFactor,
                                      reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    else { return false }
    let added = state.add(display: map.displayID, at: ProcessInfo.processInfo.systemUptime)
    for old in added.dropped { layers.removeValue(forKey: old.id)?.removeFromSuperlayer() }
    surface.view.layer?.addSublayer(layer)
    layers[added.mark.id] = layer
    surface.panel.orderFrontRegardless()
    if timer == nil {
      timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated { self?.expire() }
      }
    }
    return true
  }

  private func expire() {
    for old in state.expire(at: ProcessInfo.processInfo.systemUptime) {
      layers.removeValue(forKey: old.id)?.removeFromSuperlayer()
    }
    if state.marks.isEmpty { clear() }
  }

  func clear() {
    _ = state.clear()
    for layer in layers.values { layer.removeFromSuperlayer() }
    layers = [:]
    for surface in panels.values { surface.panel.orderOut(nil) }
    timer?.invalidate()
    timer = nil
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
    OverlaySharing.register(panel)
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
  let stage = LiveStageInk()

  func draw(_ ink: AgentInk, map: AgentDisplayMap, observation: String, target: CGRect? = nil,
            textScale: CGFloat = 1, avoiding: [CGRect] = [], colour: String? = nil) -> Bool {
    if case .clear = ink {
      clearAll()
      return true
    }
    if ink.stays { return stage.add(ink, map: map) }
    let mark = InkGeometry.mark(ink, map: map)
    guard mark != nil || ink.ownColour != nil else {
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
    let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    if let mark {
      view.append(mark, scale: screen.backingScaleFactor, reduceMotion: reduceMotion,
                  control: target.map { InkGeometry.localTarget($0, map) }, textScale: textScale,
                  avoiding: avoiding.map { $0.offsetBy(dx: -screen.frame.minX, dy: -screen.frame.minY) },
                  safe: screen.visibleFrame.offsetBy(dx: -screen.frame.minX, dy: -screen.frame.minY), paint: colour)
    } else if let layer = InkRender.layer(ink, map: map, bounds: view.bounds, scale: screen.backingScaleFactor,
                                          reduceMotion: reduceMotion) {
      view.append(layer: layer)
    }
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

  /// The marks that fade; `stay` marks remain.
  func clear() {
    fade?.cancel()
    fade = nil
    fades.cancel()
    drawnFor = nil
    view.reset()
    panel.orderOut(nil)
  }

  /// Every mark, `stay` ones included: `clear`, Esc, Stop and the session's end.
  func clearAll() {
    clear()
    stage.clear()
  }
}
