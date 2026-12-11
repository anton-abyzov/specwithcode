import SwiftUI
import WidgetKit

/// The watch-face complication: opens Persi in a new session.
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

/// The Persi mark (the prompt in its orbit, the moon and the planet) as one
/// silhouette in the face's own tint: the watch face tints complications, so it
/// stays one colour. Outlines from Watch/PersiMarkOutlines.swift.
struct TalkGlyph: View {
  var body: some View {
    Canvas { canvas, area in
      let fit = PersiMarkOutlines.transform(fitting: CGRect(origin: .zero, size: area))
      let fill = FillStyle(eoFill: true)
      for rings in [PersiMarkOutlines.orbit, PersiMarkOutlines.moon, PersiMarkOutlines.chevron, PersiMarkOutlines.underscore, PersiMarkOutlines.planet] {
        canvas.fill(PersiMarkOutlines.path(rings).applying(fit), with: .foreground, style: fill)
      }
    }
  }
}

struct TalkComplicationView: View {
  @Environment(\.widgetFamily) private var family

  var body: some View {
    switch family {
    case .accessoryInline:
      Label("Talk to Persi", systemImage: "waveform")
    case .accessoryRectangular:
      HStack(spacing: 8) {
        TalkGlyph().frame(width: 40, height: 30)
        VStack(alignment: .leading, spacing: 1) {
          Text("Persi").font(.headline).widgetAccentable()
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
