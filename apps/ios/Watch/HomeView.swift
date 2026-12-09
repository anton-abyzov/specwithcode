import SwiftUI
import SWCWatchCore

struct HomeView: View {
  @State private var finding = false
  let store: WatchStore

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        // Two equal buttons first (1742 AC-06): spoken turns, and live voice.
        talkButton
        liveButton
        quickQuestions
        if !store.isReachable {
          Label(PhoneLinkCopy.looking, systemImage: "iphone.slash")
            .font(.footnote)
            .foregroundStyle(WatchTheme.warn)
            .padding(.horizontal, 4)
            .accessibilityIdentifier("looking-for-iphone")
        }
        if let reason = store.snapshot.emptyReason {
          Text(reason)
            .font(.footnote)
            .foregroundStyle(WatchTheme.muted)
            .padding(.horizontal, 4)
            .accessibilityIdentifier("home-empty-reason")
        }
        Button { finding = true } label: { Label("Find a thread", systemImage: "magnifyingglass") }
        list("Needs you", rows: store.snapshot.needsYou)
        list("Recent", rows: store.snapshot.recent)
      }
      .padding(.horizontal, 2)
    }
    .sheet(isPresented: $finding) {
      WatchThreadFinder(store: store) { row in
        finding = false
        store.open(row)
      }
    }
    .toolbar {
      ToolbarItem(placement: .topBarLeading) {
        StateMark(phase: .ready, size: 26)
          .accessibilityLabel("SpecWithCode")
          .accessibilityHidden(false)
      }
      ToolbarItem(placement: .topBarTrailing) {
        Button { store.showsSettings = true } label: { Image(systemName: "gearshape").foregroundStyle(WatchTheme.ink) }
          .tint(WatchTheme.control)
          .accessibilityLabel("Settings")
          .accessibilityIdentifier("open-settings")
      }
    }
  }

  /// One tap: the conversation starts as the screen opens (1719).
  private var liveButton: some View {
    NavigationLink { WatchLiveView(startsAtOnce: true) } label: {
      capsule("Live with Persi", symbol: "waveform.circle")
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("watch-live")
  }

  private func capsule(_ title: String, symbol: String) -> some View {
    HStack(spacing: 6) {
      Image(systemName: symbol)
      Text(title)
        .lineLimit(1)
        .minimumScaleFactor(0.75)
    }
    .font(.headline)
    .foregroundStyle(.white)
    .frame(maxWidth: .infinity, minHeight: 46)
    .background(WatchTheme.tile, in: Capsule())
  }

  private var talkButton: some View {
    let needsChoice = store.coordinator == nil && !store.snapshot.coordinators.isEmpty
    return Button {
      if needsChoice { store.showsSettings = true } else { store.talk() }
    } label: {
      capsule(store.coordinator.map { "Talk to \($0.title)" } ?? (needsChoice ? "Choose who to talk to" : "Talk to Persi"), symbol: "waveform")
    }
    .buttonStyle(.plain)
    .disabled(store.coordinator == nil && !needsChoice)
    .opacity(store.coordinator == nil && !needsChoice ? 0.45 : 1)
    .accessibilityIdentifier("talk")
  }

  /// One tap asks; the answer is short whether or not it is read aloud.
  @ViewBuilder
  private var quickQuestions: some View {
    if store.coordinator != nil {
      ForEach(WatchQuickQuestions.all) { question in
        Button { store.ask(question) } label: {
          Label(question.label, systemImage: question.symbol)
            .font(.footnote)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
        }
        .accessibilityIdentifier("quick-\(question.symbol)")
      }
    }
  }

  @ViewBuilder
  private func list(_ title: String, rows: [WatchThread]) -> some View {
    if !rows.isEmpty {
      Text(title)
        .font(.footnote.weight(.semibold))
        .foregroundStyle(WatchTheme.ink)
        .padding(.top, 6)
        .padding(.horizontal, 4)
      ForEach(rows) { row in
        Button { store.open(row) } label: { ThreadRow(row: row) }
          .buttonStyle(.plain)
      }
    }
  }
}

struct ThreadRow: View {
  let row: WatchThread

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 5) {
        if row.needsYou {
          Circle().fill(WatchTheme.warn).frame(width: 7, height: 7)
        } else if row.working {
          Circle().fill(WatchTheme.iris).frame(width: 7, height: 7)
        }
        Text(row.title)
          .font(.body)
          .foregroundStyle(WatchTheme.ink)
          .lineLimit(2)
      }
      Text(detail)
        .font(.caption2)
        .foregroundStyle(WatchTheme.muted)
        .lineLimit(2)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 10)
    .padding(.vertical, 8)
    .background(WatchTheme.panel, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    .accessibilityElement(children: .combine)
  }

  private var detail: String {
    let when = row.updatedAt.formatted(.relative(presentation: .named))
    return row.subtitle.isEmpty ? when : "\(when) · \(row.subtitle)"
  }
}
