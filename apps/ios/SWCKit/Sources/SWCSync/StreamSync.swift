import Foundation
import os
import SWCTransport
import SWCWire

/// Decodes and reduces one machine's shell stream off the main actor. The
/// state outlives sockets so a reconnect resumes with `afterSequence`.
actor ShellSync {
  struct Update: Sendable {
    var snapshot: ShellSnapshot?
    var isSynchronized: Bool
  }

  private var state = ShellState()
  static let log = Logger(subsystem: "com.specwithcode.ios", category: "sync")

  var resumeSequence: Int? { state.resumeSequence }

  func beginSubscription() {
    state.beginSubscription()
  }

  /// Applies a chunk directly from raw UTF-8 slices when available, avoiding a
  /// `JSONValue` round-trip.
  func apply(_ chunk: RpcChunk) -> Update? {
    guard let rawValues = chunk.rawValues else {
      return apply(chunk.values)
    }
    let decoder = WireCoding.decoder
    var changed = false
    for raw in rawValues {
      do {
        changed = state.apply(try decoder.decode(ShellStreamItem.self, from: raw)) || changed
      } catch {
        Self.log.error("Skipping unreadable shell item: \(String(describing: error), privacy: .public)")
      }
    }
    return changed ? Update(snapshot: state.snapshot, isSynchronized: state.isSynchronized) : nil
  }

  /// Applies a chunk's values. Returns the new state when anything changed.
  func apply(_ values: [JSONValue]) -> Update? {
    var changed = false
    for value in values {
      do {
        changed = state.apply(try value.decode(ShellStreamItem.self)) || changed
      } catch {
        Self.log.error("Skipping unreadable shell item: \(String(describing: error), privacy: .public)")
      }
    }
    return changed ? Update(snapshot: state.snapshot, isSynchronized: state.isSynchronized) : nil
  }
}

/// Decodes and reduces one open thread's stream off the main actor.
actor ThreadSync {
  struct Update: Sendable {
    var projection: ThreadProjection?
    var isSynchronized: Bool
    var hasMoreHistory: Bool
  }

  private(set) var threadId: String?
  private var state = ThreadState()

  var hasMoreHistory: Bool { state.hasMoreHistory }
  var historyCursor: String? { state.historyCursor }
  var resumeSequence: Int? { state.resumeSequence }

  func currentHistoryRequest() -> (cursor: String, generation: Int)? {
    state.currentHistoryRequest()
  }

  func isCurrentHistoryRequest(threadId: String, cursor: String, generation: Int) -> Bool {
    self.threadId == threadId
      && state.hasMoreHistory
      && state.historyCursor == cursor
      && state.historyGeneration == generation
  }

  /// Clears any held projection and resets history state (e.g. when the thread is deleted).
  func clear() {
    state = ThreadState()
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

  /// Seeds from disk cache or HTTP bounded snapshot without clobbering newer WS state.
  func seed(threadId: String, snapshot: ThreadSnapshot, authoritative: Bool = false) -> Update? {
    if self.threadId != threadId {
      self.threadId = threadId
      state = ThreadState()
    }
    guard state.seed(snapshot, authoritative: authoritative) else { return nil }
    return Update(projection: state.projection, isSynchronized: state.isSynchronized, hasMoreHistory: state.hasMoreHistory)
  }

  /// Prepends an older page fetched from `GET /history` if cursor and snapshot generation still match.
  func applyHistoryPage(
    threadId: String,
    page: ThreadHistoryPage,
    expectedCursor: String,
    expectedGeneration: Int
  ) -> Update? {
    guard self.threadId == threadId else { return nil }
    guard state.applyHistoryPage(page, expectedCursor: expectedCursor, expectedGeneration: expectedGeneration) else {
      return nil
    }
    return Update(projection: state.projection, isSynchronized: state.isSynchronized, hasMoreHistory: state.hasMoreHistory)
  }

  /// Applies a chunk directly from raw UTF-8 slices when available, avoiding a
  /// `JSONValue` round-trip.
  func apply(_ chunk: RpcChunk) -> Update? {
    guard let rawValues = chunk.rawValues else {
      return apply(chunk.values)
    }
    let decoder = WireCoding.decoder
    var changed = false
    for raw in rawValues {
      do {
        changed = state.apply(try decoder.decode(ThreadStreamItem.self, from: raw)) || changed
      } catch {
        ShellSync.log.error("Skipping unreadable thread item: \(String(describing: error), privacy: .public)")
      }
    }
    return changed ? Update(projection: state.projection, isSynchronized: state.isSynchronized, hasMoreHistory: state.hasMoreHistory) : nil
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
    return changed ? Update(projection: state.projection, isSynchronized: state.isSynchronized, hasMoreHistory: state.hasMoreHistory) : nil
  }
}
