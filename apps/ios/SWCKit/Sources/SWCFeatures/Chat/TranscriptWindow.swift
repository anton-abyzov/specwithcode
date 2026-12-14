import SwiftUI
import SWCSync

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
