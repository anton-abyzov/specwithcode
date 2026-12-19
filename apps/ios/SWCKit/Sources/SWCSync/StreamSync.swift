import Foundation
import os
import SWCWire

/// Decodes and reduces one machine's shell stream off the main actor. The
/// state outlives sockets so a reconnect resumes with `afterSequence`.
actor ShellSync {
  struct Update: Sendable {
    var snapshot: ShellSnapshot?
    var isSynchronized: Bool
    /// This chunk finished a subscription's catch-up: the list is now current.
    var caughtUp = false
  }

  private var state = ShellState()
  static let log = Logger(subsystem: "com.specwithcode.ios", category: "sync")

  var resumeSequence: Int? { state.resumeSequence }

  func beginSubscription() {
    state.beginSubscription()
  }

  /// Applies a chunk's values. Returns the new state when anything changed.
  func apply(_ values: [JSONValue]) -> Update? {
    let wasSynchronized = state.isSynchronized
    var changed = false
    for value in values {
      do {
        changed = state.apply(try value.decode(ShellStreamItem.self)) || changed
      } catch {
        Self.log.error("Skipping unreadable shell item: \(String(describing: error), privacy: .public)")
      }
    }
    return changed ? Update(snapshot: state.snapshot, isSynchronized: state.isSynchronized, caughtUp: !wasSynchronized && state.isSynchronized) : nil
  }
}

/// Decodes and reduces one open thread's stream off the main actor.
actor ThreadSync {
  struct Update: Sendable {
    var projection: ThreadProjection?
    var history: HistoryPosition
    var revision: Int
    var isSynchronized: Bool
  }

  private(set) var threadId: String?
  private var state = ThreadState()
  private var revision = 0

  private func update() -> Update {
    revision += 1
    return Update(projection: state.projection, history: state.history, revision: revision, isSynchronized: state.isSynchronized)
  }

  func prepend(_ page: ThreadHistoryPage, for requested: HistoryPosition, threadId: String) -> Update? {
    guard self.threadId == threadId, state.prepend(page, for: requested) else { return nil }
    return update()
  }

  /// Starts over when the session moves to another thread.
  func begin(threadId: String) -> Int? {
    if self.threadId != threadId {
      self.threadId = threadId
      state = ThreadState()
    }
    state.beginSubscription()
    return state.resumeSequence
  }

  func apply(_ values: [JSONValue]) -> Update? {
    var changed = false
    for value in values {
      do {
        changed = state.apply(try value.decode(ThreadStreamItem.self)) || changed
      } catch {
        ShellSync.log.error("Skipping unreadable thread item: \(String(describing: error), privacy: .public)")
      }
    }
    return changed ? update() : nil
  }
}
