import SwiftUI
import WidgetKit

/// The watch-face complication: opens SpecWithCode in a new session.
struct TalkEntry: TimelineEntry {
  let date: Date
}

struct TalkProvider: TimelineProvider {
  func placeholder(in context: Context) -> TalkEntry { TalkEntry(date: .now) }
  func getSnapshot(in context: Context, completion: @escaping @Sendable (TalkEntry) -> Void) { completion(TalkEntry(date: .now)) }
  func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<TalkEntry>) -> Void) {
    completion(Timeline(entries: [TalkEntry(date: .now)], policy: .never))
  }
}

/// The SpecWithCode chevron and lines, in the face's own tint.
struct TalkGlyph: View {
  var body: some View {
    Canvas { canvas, area in
      let side = min(area.width, area.height)
      let origin = CGPoint(x: (area.width - side) / 2, y: (area.height - side) / 2)
      func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: origin.x + side * x, y: origin.y + side * y) }
      let style = StrokeStyle(lineWidth: side * 0.11, lineCap: .round, lineJoin: .round)
      var chevron = Path()
      chevron.move(to: point(0.2, 0.3))
      chevron.addLine(to: point(0.42, 0.5))
      chevron.addLine(to: point(0.2, 0.7))
      canvas.stroke(chevron, with: .foreground, style: style)
      for (y, end) in [(CGFloat(0.4), CGFloat(0.84)), (0.62, 0.72)] {
        var line = Path()
        line.move(to: point(0.56, y))
        line.addLine(to: point(end, y))
        canvas.stroke(line, with: .foreground, style: style)
      }
    }
  }
}

struct TalkComplicationView: View {
  @Environment(\.widgetFamily) private var family

  var body: some View {
    switch family {
    case .accessoryInline:
      Label("Talk to SpecWithCode", systemImage: "waveform")
    case .accessoryRectangular:
      HStack(spacing: 8) {
        TalkGlyph().frame(width: 30, height: 30)
        VStack(alignment: .leading, spacing: 1) {
          Text("SpecWithCode").font(.headline).widgetAccentable()
          Text("Talk to your coordinator").font(.caption).foregroundStyle(.secondary)
        }
        Spacer(minLength: 0)
      }
    case .accessoryCorner:
      TalkGlyph()
        .padding(6)
        .widgetLabel("Talk")
    default:
      ZStack {
        AccessoryWidgetBackground()
        TalkGlyph().padding(9)
      }
    }
  }
}

struct TalkComplication: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "TalkComplication", provider: TalkProvider()) { _ in
      TalkComplicationView()
        .widgetURL(URL(string: "specwithcode-watch://talk"))
        .containerBackground(.clear, for: .widget)
    }
    .configurationDisplayName("Talk")
    .description("Start talking to your coordinator.")
    .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline, .accessoryRectangular])
  }
}

@main
struct SpecWithCodeWatchWidgets: WidgetBundle {
  var body: some Widget {
    TalkComplication()
  }
}
