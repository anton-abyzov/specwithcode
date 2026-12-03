import SwiftUI
import SWCWatchCore

/// What was heard, before it is sent: read it, send it now, or say it again.
struct HeardView: View {
  let store: WatchStore
  let session: WatchSessionModel
  let words: String

  var body: some View {
    VStack(spacing: 6) {
      Text("Heard")
        .font(.caption2.weight(.semibold))
        .foregroundStyle(WatchTheme.iris)
      ScrollView {
        Text("“\(words)”")
          .font(.body)
          .foregroundStyle(WatchTheme.ink)
          .multilineTextAlignment(.center)
          .frame(maxWidth: .infinity)
          .accessibilityIdentifier("heard-words")
      }
      .frame(maxHeight: 92)
      Button {
        Task { await store.sendHeard() }
      } label: {
        Text("Send")
          .font(.headline)
          .foregroundStyle(.white)
          .frame(maxWidth: .infinity, minHeight: 36)
          .background { SendFill(sendsAt: session.sendsAt) }
          .clipShape(Capsule())
      }
      .buttonStyle(.plain)
      .padding(.horizontal, 54)
      .accessibilityLabel(session.sendsAt == nil ? "Send" : "Send now")
      .accessibilityIdentifier("send-heard")
      Spacer(minLength: 44)
    }
    .padding(.horizontal, 6)
  }
}

/// The Send button's fill. With a pause running, a lighter band grows across
/// it until the words send themselves.
private struct SendFill: View {
  let sendsAt: Date?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    ZStack(alignment: .leading) {
      WatchTheme.tile
      if let sendsAt, !reduceMotion {
        TimelineView(.animation(minimumInterval: 1 / 30)) { context in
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
