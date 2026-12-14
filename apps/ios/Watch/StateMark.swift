import SwiftUI
import SWCWatchCore

/// The Persi tile as the session's state: the Persi mark (the prompt in its
/// orbit, with the moon and the gold planet) when ready, its underscore
/// sweeping like a cursor while thinking, and level bars while talking.
struct StateMark: View {
  private static let orbitPath = PersiMarkOutlines.path(PersiMarkOutlines.orbit)
  private static let moonPath = PersiMarkOutlines.path(PersiMarkOutlines.moon)
  private static let chevronPath = PersiMarkOutlines.path(PersiMarkOutlines.chevron)
  private static let underscorePath = PersiMarkOutlines.path(PersiMarkOutlines.underscore)
  private static let planetPath = PersiMarkOutlines.path(PersiMarkOutlines.planet)

  let phase: SessionPhase
  var size: CGFloat = 76
  /// A fixed moment, so screenshots of a moving mark are repeatable.
  var frozenAt: Double?
  /// How loud the voice is while listening, 0 to 1.
  var level: Double = 0.5
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  @Environment(\.scenePhase) private var scene
  @Environment(\.isLuminanceReduced) private var dimmed

  private var paused: Bool {
    guard scene == .active, !dimmed, !reduceMotion, frozenAt == nil else { return true }
    // Home has no visible halo. Only speech and the thinking cursor move.
    return phase == .ready || phase == .heard || phase == .needsYou
  }

  var body: some View {
    TimelineView(.animation(minimumInterval: 1 / 15, paused: paused)) { context in
      let time = frozenAt ?? (paused ? 0.6 : context.date.timeIntervalSinceReferenceDate)
      ZStack {
        // The halo moves only during speech and processing.
        Circle()
          .fill(RadialGradient(colors: [haloColor.opacity(0.55), .clear], center: .center, startRadius: size * 0.2, endRadius: size * 0.82))
          .frame(width: size * 1.7, height: size * 1.7)
          .scaleEffect(0.86 + 0.14 * (sin(time * haloSpeed) * 0.5 + 0.5))
          .opacity(showsHalo ? 1 : 0)
        Canvas { canvas, area in
          draw(in: &canvas, area: area, time: time)
        }
        .frame(width: size, height: size)
        .scaleEffect(phase == .talking ? 1 + 0.03 * sin(time * 7) : 1)
      }
    }
    .frame(width: size, height: size)
    .animation(reduceMotion ? nil : .spring(duration: 0.4, bounce: 0.3), value: phase)
    .accessibilityHidden(true)
  }

  /// Small marks, such as Home's corner logo, have no halo.
  private var showsHalo: Bool { size >= 44 }

  private var haloColor: Color {
    switch phase {
    case .needsYou: WatchTheme.warn
    case .talking, .listening: WatchTheme.iris
    default: Color(red: 0x5e / 255, green: 0x3f / 255, blue: 0xb6 / 255)
    }
  }

  private var haloSpeed: Double {
    switch phase {
    case .thinking: 3.2
    case .talking: 5
    case .listening: 2.2
    default: 1.1
    }
  }

  private func draw(in canvas: inout GraphicsContext, area: CGSize, time: Double) {
    let side = min(area.width, area.height)
    let tile = Path(roundedRect: CGRect(x: 0, y: 0, width: side, height: side), cornerRadius: side * 0.26, style: .continuous)
    canvas.fill(tile, with: .linearGradient(
      Gradient(colors: WatchTheme.tileColors),
      startPoint: .zero, endPoint: CGPoint(x: side, y: side)
    ))
    let white = GraphicsContext.Shading.color(.white)
    let stroke = StrokeStyle(lineWidth: side * 0.085, lineCap: .round, lineJoin: .round)

    switch phase {
    case .talking, .listening:
      // Five level bars across the tile. Listening, they follow the voice:
      // low and slow in silence, tall while the person speaks.
      let count = 5
      let gap = side * 0.6 / CGFloat(count - 1)
      for index in 0..<count {
        let wave = sin(time * (phase == .listening ? 4.5 : 7) + Double(index) * 1.3) * 0.5 + 0.5
        let reach = phase == .listening ? 0.06 + 0.4 * level : 0.34
        let height = side * ((phase == .listening ? 0.1 : 0.16) + reach * wave)
        let x = side * 0.2 + gap * CGFloat(index)
        var bar = Path()
        bar.move(to: CGPoint(x: x, y: side / 2 - height / 2))
        bar.addLine(to: CGPoint(x: x, y: side / 2 + height / 2))
        canvas.stroke(bar, with: white, style: stroke)
      }

    case .needsYou:
      // A raised mark: the chevron stands as an exclamation.
      var line = Path()
      line.move(to: CGPoint(x: side / 2, y: side * 0.26))
      line.addLine(to: CGPoint(x: side / 2, y: side * 0.56))
      canvas.stroke(line, with: white, style: stroke)
      let dot = side * 0.1
      canvas.fill(Path(ellipseIn: CGRect(x: side / 2 - dot / 2, y: side * 0.69, width: dot, height: dot)), with: white)

    case .ready, .heard, .thinking:
      // The Persi mark, from assets/brand/persi-mark-dark.svg. Small marks fill
      // more of the tile so the orbit and the planet stay legible.
      let inset = side * (side < 44 ? 0.07 : 0.11)
      let fit = PersiMarkOutlines.transform(fitting: CGRect(x: inset, y: inset, width: side - inset * 2, height: side - inset * 2))
      let fill = FillStyle(eoFill: true)
      // A near-white lavender orbit, as on the app icon: the master's #A88CF6 would vanish on this tile.
      let orbit = GraphicsContext.Shading.color(Color(red: 0xe6 / 255, green: 0xdc / 255, blue: 0xff / 255))
      canvas.fill(Self.orbitPath.applying(fit), with: orbit, style: fill)
      canvas.fill(Self.moonPath.applying(fit), with: orbit, style: fill)
      canvas.fill(Self.chevronPath.applying(fit), with: white, style: fill)
      // The underscore; while thinking it grows and shrinks from its left end like a cursor.
      let grow = phase == .thinking ? CGFloat(sin(time * 3.2) * 0.5 + 0.5) : 1
      let underscore = Self.underscorePath
      let left = underscore.boundingRect.minX
      let cursor = CGAffineTransform(translationX: left, y: 0).scaledBy(x: 0.3 + 0.7 * grow, y: 1).translatedBy(x: -left, y: 0)
      canvas.fill(underscore.applying(cursor).applying(fit), with: .color(.white.opacity(0.92)), style: fill)
      canvas.fill(Self.planetPath.applying(fit), with: .color(PersiMarkColors.planet), style: fill)
    }
  }
}

/// The mark's own colours that do not come from the watch theme.
enum PersiMarkColors {
  /// The gold planet, #FFC24D.
  static let planet = Color(red: 0xff / 255, green: 0xc2 / 255, blue: 0x4d / 255)
}
