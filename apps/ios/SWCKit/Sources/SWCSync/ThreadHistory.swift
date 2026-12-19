import Foundation
import SWCWire

/// A replacement snapshot invalidates requests even when its cursor is identical.
struct HistoryPosition: Hashable, Sendable {
  let generation = UUID()
  var cursor: String?
  private(set) var turnStart: String?

  mutating func seed(_ snapshot: ThreadSnapshot) -> ThreadProjection {
    var projection = snapshot.projection
    cursor = snapshot.hasMoreHistory == false ? nil : snapshot.historyCursor
    if let pin = snapshot.windowTurnStart, !projection.visibleTurnItems.contains(where: { $0.id == pin.id }) {
      turnStart = pin.id
      projection.visibleTurnItems = ThreadReducer.renumber([pin] + projection.visibleTurnItems)
      if pin.visibility == .local, !projection.turnItems.contains(where: { $0.id == pin.item.id }) {
        projection.turnItems.insert(pin.item, at: 0)
      }
    }
    return projection
  }

  mutating func merge(_ page: ThreadHistoryPage, into current: ThreadProjection) -> ThreadProjection {
    var projection = current
    var seen = Set(current.visibleTurnItems.map(\.id))
    let local = Dictionary(current.turnItems.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
    let pinIndex = turnStart.flatMap { pin in current.visibleTurnItems.firstIndex { $0.id == pin } }
    let crossesPin = pinIndex != nil && page.items.contains { $0.id == turnStart }
    var belowPin = pinIndex != nil && !crossesPin
    var older: [ProjectedTurnItem] = []
    var inside: [ProjectedTurnItem] = []
    var localItems: [TurnItem] = []
    for var row in page.items {
      if crossesPin && row.id == turnStart { belowPin = true }
      guard seen.insert(row.id).inserted else { continue }
      if row.visibility == .local || row.sourceThreadId == current.thread.id {
        if let existing = local[row.sourceItemId] {
          // Hidden live rows stay hidden. A bounded window may retain open
          // approval and input cards outside the visible range.
          switch existing.content {
          case .approvalRequest, .userInputRequest: row.item = existing
          default: continue
          }
        }
        guard ThreadReducer.isVisible(row.item, runs: current.runs) else { continue }
        if local[row.sourceItemId] == nil { localItems.append(row.item) }
      }
      if belowPin { inside.append(row) } else { older.append(row) }
    }
    // A pinned turn start precedes the gap until the page reaches it.
    if crossesPin || !page.hasMoreHistory { turnStart = nil }
    if let pinIndex { projection.visibleTurnItems.insert(contentsOf: inside, at: pinIndex + 1) }
    projection.visibleTurnItems.insert(contentsOf: older, at: 0)
    projection.visibleTurnItems = ThreadReducer.renumber(projection.visibleTurnItems)
    projection.turnItems.insert(contentsOf: localItems, at: 0)
    if let messages = page.messages {
      var held = Set(current.messages.map(\.id))
      projection.messages.insert(contentsOf: messages.filter { held.insert($0.id).inserted }, at: 0)
    }
    cursor = page.hasMoreHistory ? page.nextCursor : nil
    return projection
  }
}
