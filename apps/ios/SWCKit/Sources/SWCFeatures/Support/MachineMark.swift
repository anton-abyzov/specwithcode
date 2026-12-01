import SwiftUI
import SWCSync
import SWCWire
import Weave

/// The small square of a machine's color that leads its name, as on the
/// desktop's rows. The name is always beside it, so the color is never the only
/// thing that tells machines apart, and speech reads the name alone.
enum MachineMark {
  static func color(_ color: MachineColor) -> Color {
    // The desktop's `data-machine-color` hues (apps/web/src/index.css).
    let hex = switch color {
    case .violet: "#7357e6"
    case .teal: "#0e8177"
    case .amber: "#a8650a"
    case .rose: "#cc3a66"
    case .blue: "#2f6fd6"
    case .green: "#2f8040"
    case .orange: "#c2561a"
    case .slate: "#5d6878"
    }
    return Color.weave.tint(hex)
  }

  /// "■ M4"; the plain name without a color.
  static func text(_ name: String, _ color: MachineColor?) -> Text {
    guard let color else { return Text(name) }
    let mark = Text(Image(systemName: "square.fill")).font(.system(size: 8)).foregroundStyle(Self.color(color)).baselineOffset(1)
    return Text("\(mark) \(Text(name))")
  }

  /// `ThreadPlacement.label` with each machine's mark: "■ M4 → ■ Minis".
  static func text(_ placement: ThreadPlacement) -> Text {
    let owner = text(placement.owner, placement.ownerColor)
    guard let runsOn = placement.runsOn else { return owner }
    return Text("\(owner) → \(text(runsOn, placement.runsOnColor))")
  }

  /// `ThreadPlacement.subtitle()` with the marks.
  static func subtitle(_ placement: ThreadPlacement) -> Text {
    guard let unknown = placement.unknownLabel() else { return text(placement) }
    return Text("\(text(placement)) · \(Text(unknown))")
  }

  /// Parts joined as rows join them, skipping what is missing.
  static func joined(_ parts: [Text?], separator: String = " · ") -> Text {
    let parts = parts.compactMap(\.self)
    guard let first = parts.first else { return Text(verbatim: "") }
    return parts.dropFirst().reduce(first) { Text("\($0)\(Text(verbatim: separator))\($1)") }
  }

  /// The mark on its own, for rows that draw the name in a stack.
  struct Swatch: View {
    let color: MachineColor

    var body: some View {
      RoundedRectangle(cornerRadius: 2)
        .fill(MachineMark.color(color))
        .frame(width: 8, height: 8)
        .accessibilityHidden(true)
    }
  }
}
