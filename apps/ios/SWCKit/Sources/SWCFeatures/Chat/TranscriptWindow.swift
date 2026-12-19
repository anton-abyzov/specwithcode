import SwiftUI
import SWCSync
import Weave

/// How much of a long transcript is on screen: the newest rows, with earlier
/// ones one tap away. A coordinator's transcript runs to thousands of rows,
/// and laying all of them out against the bottom edge outlasted the 10 s
/// watchdog when the phone took its snapshot for the app switcher.
nonisolated enum TranscriptWindow {
  static let step = 150

  /// The rows shown with `limit`, and how many earlier rows stay hidden.
  static func shown(_ rows: [TranscriptRow], limit: Int) -> (rows: ArraySlice<TranscriptRow>, hidden: Int) {
    let hidden = max(0, rows.count - limit)
    return (rows[hidden...], hidden)
  }

  /// A limit that includes the row with `id`, so scrolling to it can land.
  static func limit(revealing id: TranscriptRow.ID, in rows: [TranscriptRow], current: Int) -> Int {
    guard let index = rows.firstIndex(where: { $0.id == id }) else { return current }
    return max(current, rows.count - index)
  }
}

/// What the transcript follows while a reply arrives.
nonisolated enum TranscriptTail {
  /// A focused send while reading earlier rows must not pin the viewport
  /// to the new row as the editor resizes.
  static func followsSend(nearBottom: Bool, composerFocused: Bool) -> Bool {
    nearBottom || !composerFocused
  }

  /// Changes whenever the bottom of the transcript changes: a new last row, or
  /// the last reply, reasoning or checklist growing.
  static func signature(_ rows: some BidirectionalCollection<TranscriptRow>, showsTyping: Bool) -> String {
    var length = 0
    if let last = rows.last {
      switch last.kind {
      case let .assistant(markdown, _): length = markdown.count
      case let .reasoning(text, _, _): length = text.count
      case let .plan(steps): length = steps.filter { $0.status == .completed }.count
      default: length = 0
      }
    }
    return "\(rows.count)-\(rows.last?.id ?? "")-\(length)-\(showsTyping)"
  }

  /// Following the newest line never animates. Deltas land every 50 ms, so a
  /// 0.2 s scroll animation per delta was cut off by the next one and fought
  /// the bottom anchor, and the lines above the composer jumped up and down
  /// (worst under the open drawer). The bottom anchor pins growth; this only
  /// catches row changes the anchor does not see.
  static var follow: Transaction {
    var change = Transaction()
    change.disablesAnimations = true
    return change
  }
}

struct EarlierRequest: Equatable {
  let id = UUID()
  let generation: UUID
  let detail: TimelineDetail
  let hidden: Int
}

/// The turn start may be pinned above a gap. Follow the first held line
/// below it through each prepend, ignoring live appends and hidden pages.
nonisolated struct EarlierAnchor {
  let id: String?
  private var index: Int

  init(rows: [TranscriptRow], hidden: Int, pin: String?) {
    let first = rows.dropFirst(hidden)
    id = first.first { $0.id != pin }?.id ?? first.first?.id
    let held = id
    index = hidden > 0 ? -1 : rows.firstIndex { $0.id == held } ?? 0
  }

  mutating func moved(in rows: [TranscriptRow]) -> String? {
    guard let id, let next = rows.firstIndex(where: { $0.id == id }), next != index else { return nil }
    index = next
    return id
  }
}

/// The task key excludes the cursor: receiving a page never launches another
/// independent scan. A replacement snapshot or a mode switch cancels this one.
@MainActor
struct EarlierLoad: Equatable {
  let generation: UUID
  let request: EarlierRequest?
  let detail: TimelineDetail
  let ready: Bool

  init(session: ChatSession, request: EarlierRequest?, detail: TimelineDetail) {
    generation = session.historyGeneration
    self.request = request?.generation == generation && request?.detail == detail ? request : nil
    self.detail = detail
    ready = session.isLoaded && !session.isStale
  }

  // A stale connection can delay the first scan but never renew its budget.
  func shouldStart(after previous: EarlierLoad?) -> Bool {
    ready && previous != self
  }

  func run(session: ChatSession, engine: AppEngine, rows: () -> [TranscriptRow], restore: (String) -> Void) async {
    guard ready else { return }
    let initial = rows()
    var anchor = request.map { EarlierAnchor(rows: initial, hidden: $0.hidden, pin: session.historyPin) }
    if let id = anchor?.moved(in: initial) { restore(id) }
    guard session.historyCursor != nil, request != nil || detail == .concise else { return }
    let target = detail == .concise ? 24 : 1
    let held = request == nil ? initial.count : request?.hidden ?? 0
    guard held < target else { return }
    // A pinned turn start is before the history gap, so it cannot be
    // used as the boundary for counting prepended conversation.
    let boundary = request.flatMap { request in
      initial.dropFirst(request.hidden).first { $0.id != session.historyPin }?.id
    }
    let original = Set(initial.map(\.id))
    var cursors = Set<String>()
    for _ in 0..<32 {
      guard !Task.isCancelled, generation == session.historyGeneration, !session.isStale,
            let cursor = session.historyCursor, cursors.insert(cursor).inserted else { return }
      await engine.loadEarlier(session)
      guard !Task.isCancelled, generation == session.historyGeneration, session.earlierError == nil,
            session.historyCursor != cursor else { return }
      let current = rows()
      let end = boundary.flatMap { anchor in current.firstIndex { $0.id == anchor } } ?? current.endIndex
      let added = current[..<end].count { !original.contains($0.id) }
      if let id = anchor?.moved(in: current) { restore(id) }
      if held + added >= target { return }
      await Task.yield()
    }
  }
}

struct EarlierMessagesButton: View {
  let session: ChatSession
  let hidden: Int
  let load: () -> Void
  var body: some View {
    Button(session.loadingEarlier ? "Loading earlier messages…" :
             session.earlierError == nil ? "Show earlier messages" : "Retry earlier messages", action: load)
      .disabled(session.loadingEarlier || (hidden == 0 && session.isStale))
      .font(.weave(.callout))
      .foregroundStyle(Color.weave.muted)
      .buttonStyle(.plain)
      .frame(maxWidth: .infinity, minHeight: WeaveSize.minTap)
      .contentShape(Rectangle())
      .accessibilityHint(hidden > 0 ? "\(hidden) earlier messages" : "Load from the machine")
      .accessibilityIdentifier("chat.showEarlier")
  }
}
