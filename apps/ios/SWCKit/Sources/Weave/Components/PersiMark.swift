import SwiftUI

/// Persi's mark: the prompt, a sweep of the rising ring and the body, in the
/// brand colours. The same drawing as the web's `PersiGlyph`; its geometry is
/// written by `scripts/brand/persi-glyph.mjs`.
public struct PersiMark: View {
  /// The colour of the body.
  public enum Tone: String, Hashable, Sendable, CaseIterable {
    case gold, lavender
  }

  let tone: Tone
  @Environment(\.colorScheme) private var scheme

  public init(_ tone: Tone = .lavender) {
    self.tone = tone
  }

  /// The mark a personal assistant's stored Lucide icon draws as, or nil for
  /// the icon's own glyph: the bell is the lavender mark and the sparkles the
  /// gold one, as `assistantMarkBody` decides for the web.
  public static func tone(forAssistantIcon lucideName: String) -> Tone? {
    switch lucideName.lowercased() {
    case "concierge-bell": .lavender
    case "sparkles": .gold
    default: nil
    }
  }

  public var body: some View {
    let dark = scheme == .dark
    Canvas { context, size in
      let geometry = PersiMarkGeometry.self
      let side = min(size.width, size.height)
      let scale = side / geometry.grid
      var context = context
      context.translateBy(x: (size.width - side) / 2, y: (size.height - side) / 2)
      context.scaleBy(x: scale, y: scale)

      let ink = Self.color(geometry.ink, dark: dark)
      var chevron = Path()
      chevron.addLines(geometry.chevron)
      var ring = Path()
      ring.addLines(geometry.ring)
      ring.closeSubpath()
      let center = geometry.body
      func disc(_ radius: CGFloat) -> Path {
        Path(ellipseIn: CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
      }
      func pill(_ rect: CGRect) -> Path {
        Path(roundedRect: rect, cornerRadius: rect.height / 2)
      }
      func round(_ width: CGFloat) -> StrokeStyle {
        StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round)
      }

      // The ring keeps a gap where it passes under the prompt and the body.
      context.drawLayer { layer in
        layer.fill(ring, with: .color(Self.color(geometry.ringColor, dark: dark)))
        layer.blendMode = .destinationOut
        layer.fill(disc(geometry.bodyCutRadius), with: .color(.black))
        layer.stroke(chevron, with: .color(.black), style: round(geometry.cut))
        layer.fill(pill(geometry.barCut), with: .color(.black))
      }
      context.stroke(chevron, with: .color(ink), style: round(geometry.stroke))
      context.fill(pill(geometry.bar), with: .color(ink))
      let body = disc(geometry.bodyRadius)
      context.fill(body, with: .color(Self.color(tone == .gold ? geometry.gold : geometry.lavender, dark: dark)))
      if tone == .gold, !dark {
        context.stroke(body, with: .color(Self.color(geometry.goldEdge)), lineWidth: geometry.bodyEdge)
      }
    }
    .accessibilityHidden(true)
  }

  private static func color(_ pair: (light: UInt32, dark: UInt32), dark: Bool) -> Color {
    color(dark ? pair.dark : pair.light)
  }

  private static func color(_ hex: UInt32) -> Color {
    Color(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
  }
}

#Preview("Light") {
  PersiMarkPreview().weavePreview(.light)
}

#Preview("Dark") {
  PersiMarkPreview().weavePreview(.dark)
}

private struct PersiMarkPreview: View {
  var body: some View {
    HStack(spacing: WeaveSpacing.s4) {
      PersiMark(.lavender).frame(width: 24, height: 24)
      PersiMark(.gold).frame(width: 24, height: 24)
      PersiMark(.lavender).frame(width: 72, height: 72)
    }
  }
}
