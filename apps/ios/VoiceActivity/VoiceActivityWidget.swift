import ActivityKit
import SwiftUI
import WidgetKit

@main
struct VoiceActivityBundle: WidgetBundle {
  var body: some Widget { VoiceTurnActivity() }
}

/// Shows that the microphone is open, on the Lock Screen and in the Dynamic Island.
struct VoiceTurnActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: VoiceTurnAttributes.self) { context in
      HStack(spacing: 12) {
        Image(systemName: context.state.listening ? "mic.fill" : "waveform")
          .font(.title2)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(context.attributes.title).font(.headline)
          Text(context.state.phase).font(.subheadline).foregroundStyle(.secondary)
        }
        Spacer()
      }
      .padding()
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          Image(systemName: context.state.listening ? "mic.fill" : "waveform")
        }
        DynamicIslandExpandedRegion(.center) {
          Text("\(context.attributes.title): \(context.state.phase)")
        }
      } compactLeading: {
        Image(systemName: context.state.listening ? "mic.fill" : "waveform")
      } compactTrailing: {
        Text(context.state.phase).font(.caption2)
      } minimal: {
        Image(systemName: context.state.listening ? "mic.fill" : "waveform")
      }
    }
  }
}
