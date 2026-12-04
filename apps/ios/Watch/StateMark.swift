import SwiftUI
import SWCWatchCore

/// The SpecWithCode tile (a prompt chevron beside two lines) as the session's
/// state: still when ready, its lines sweeping while thinking, and level bars
/// while talking.
struct StateMark: View {
  let phase: SessionPhase
  var size: CGFloat = 76
  /// A fixed moment, so screenshots of a moving mark are repeatable.
  var frozenAt: Double?
  /// How loud the voice is while listening, 0 to 1.
  var level: Double = 0.5
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    TimelineView(.animation(minimumInterval: 1 / 30, paused: phase == .needsYou || reduceMotion || frozenAt != nil)) { context in
      let time = frozenAt ?? (reduceMotion ? 0.6 : context.date.timeIntervalSinceReferenceDate)
      ZStack {
        // A halo that breathes slowly at rest and faster while working.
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
    default: Color(red: 0.36, green: 0.42, blue: 0.96)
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
      Gradient(colors: [Color(red: 0.43137, green: 0.49020, blue: 1), Color(red: 0.29020, green: 0.34510, blue: 0.90980)]),
      startPoint: .zero, endPoint: CGPoint(x: 0, y: side)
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
      var chevron = Path()
      chevron.move(to: CGPoint(x: side * 0.24, y: side * 0.34))
      chevron.addLine(to: CGPoint(x: side * 0.42, y: side * 0.5))
      chevron.addLine(to: CGPoint(x: side * 0.24, y: side * 0.66))
      canvas.stroke(chevron, with: white, style: stroke)
      // Two text lines; while thinking each grows and shrinks in turn.
      let rows: [(y: CGFloat, full: CGFloat, shift: Double)] = [(0.42, 0.24, 0), (0.6, 0.16, 1.6)]
      for row in rows {
        let grow = phase == .thinking ? CGFloat(sin(time * 3.2 + row.shift) * 0.5 + 0.5) : 1
        let length = side * (0.05 + (row.full - 0.05) * grow)
        var line = Path()
        line.move(to: CGPoint(x: side * 0.54, y: side * row.y))
        line.addLine(to: CGPoint(x: side * 0.54 + length, y: side * row.y))
        canvas.stroke(line, with: .color(.white.opacity(0.92)), style: stroke)
      }
    }
  }
}
