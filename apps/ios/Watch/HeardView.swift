import SwiftUI
import SWCWatchCore

/// What was heard, before it is sent: read it, send it now, or say it again.
struct HeardView: View {
  let store: WatchStore
  let session: WatchSessionModel
  let words: String

  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    // One scrolling column, so large text never hides the words or the buttons.
    ScrollView {
      VStack(spacing: 6) {
        Text("Heard")
          .font(.caption2.weight(.semibold))
          .foregroundStyle(WatchTheme.iris)
        Text("“\(words)”")
          .font(.body)
          .foregroundStyle(WatchTheme.ink)
          .multilineTextAlignment(.center)
          .frame(maxWidth: .infinity)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityIdentifier("heard-words")
        Button {
          Task { await store.sendHeard() }
        } label: {
          Text("Send")
            .font(.headline)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .foregroundStyle(.white)
            .padding(.horizontal, 18)
            .frame(maxWidth: .infinity, minHeight: 36)
            .background { SendFill(sendsAt: session.sendsAt) }
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 20)
        .disabled(session.isSending)
        .accessibilityLabel(session.sendsAt == nil ? "Send" : "Send now")
        .accessibilityIdentifier("send-heard")
        if session.sendsAt != nil, reduceMotion {
          // The moving fill is off: say in words that it will send.
          Text("Sends in 3 seconds").font(.caption2).foregroundStyle(WatchTheme.muted)
        }
        HStack(spacing: 14) {
          Button("Say again") { store.sayAgain() }
            .accessibilityIdentifier("say-again")
          Button("Discard") { store.dropHeard() }
            .accessibilityIdentifier("discard-heard")
        }
        .buttonStyle(.plain)
        .font(.footnote.weight(.medium))
        .foregroundStyle(WatchTheme.iris)
        .padding(.top, 2)
        Spacer(minLength: 50)
      }
      .padding(.horizontal, 6)
    }
  }
}

/// The Send button's fill. With a pause running, a lighter band grows across
/// it until the words send themselves.
private struct SendFill: View {
  @Environment(\.isLuminanceReduced) private var dimmed
  @Environment(\.scenePhase) private var scene
  let sendsAt: Date?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ZStack(alignment: .leading) {
      WatchTheme.tile
      if let sendsAt, !reduceMotion, !dimmed, scene == .active {
        TimelineView(.animation(minimumInterval: 1 / 10)) { context in
          GeometryReader { area in
            let left = max(0, sendsAt.timeIntervalSince(context.date))
            Color.white.opacity(0.22)
              .frame(width: area.size.width * (1 - left / 3))
          }
        }
      }
    }
  }
}
