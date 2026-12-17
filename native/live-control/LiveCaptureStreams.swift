import Darwin
import Foundation
import ScreenCaptureKit

/// One capture stream as `CaptureStreamOwner` drives it: ScreenCaptureKit in the helper, a fake in
/// the tests. Each call answers once, on any thread.
protocol CaptureStreamControl: AnyObject {
  /// The key the owner files the stream under; the capture code looks streams up by it.
  var identity: ObjectIdentifier { get }
  func start(_ done: @escaping (Error?) -> Void)
  func stop(_ done: @escaping (Error?) -> Void)
}

extension CaptureStreamControl {
  var identity: ObjectIdentifier { ObjectIdentifier(self) }
}

/// Time and timers for the owner. The tests replace it with a clock they move by hand.
protocol CaptureStreamClock: AnyObject {
  var now: TimeInterval { get }
  func schedule(after seconds: TimeInterval, _ work: @escaping () -> Void)
}

final class SystemCaptureStreamClock: CaptureStreamClock {
  private let queue = DispatchQueue(label: "persi.agent.capture.streams", qos: .userInitiated)
  var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
  func schedule(after seconds: TimeInterval, _ work: @escaping () -> Void) {
    queue.asyncAfter(deadline: .now() + seconds, execute: work)
  }
}

/// ScreenCaptureKit stop errors the owner reads. Equal to `SCStreamError.Code`; the tests compare.
enum CaptureStopCode {
  /// `attemptToStopStreamState`: the stream was not in a state that can stop, for example still
  /// starting, or already stopped.
  static let notRunning = -3808
  static let internalError = -3811
  /// Only these can change on a later try. A lost connection or a bad parameter cannot.
  static let retryable: Set<Int> = [notRunning, internalError]
}

/// How one stream ended, as the owner saw it.
enum CaptureStreamOutcome: Equatable {
  /// Ended while it waited for an earlier stream; it never started.
  case neverStarted
  /// A stop was accepted, or answered "not running" after the start failed or the system ended it.
  case stopped
  /// No stop was accepted before its bounded wait, or the stop failed for good. `code` is the last
  /// stop error, nil when nothing answered.
  case notConfirmed(code: Int?)
}

struct CaptureStreamReport: Equatable {
  let id: Int
  var outcome: CaptureStreamOutcome
  /// Every stop error code, in order.
  var stopErrors: [Int]
  var stopCalls: Int
  /// The stop was accepted only after the bounded wait had passed.
  var late = false
  /// "Not running" answers to a stop sent before the start answered, on a stream that then ended
  /// `.stopped`. The start's answer sends the stop again, so these are resolved, not lost stops.
  var earlyNotRunning = 0
}

/// How long one stream waited and took to start, for the opt-in diagnostics. Seconds.
struct CaptureStreamTiming: Equatable {
  /// Filed until its start call, or until now while it still waits.
  var queued: TimeInterval
  /// Start call until its answer; nil until it answers or when it never started.
  var start: TimeInterval?
  /// `queued`, `starting`, `running`, `stopping`, `abandoned` or `ended`.
  var stage: String
}

enum CaptureStreamOwnerError: Error {
  /// The stream was ended before its start finished; it is never reported ready.
  case ended
  /// An exit has begun; no stream starts again.
  case closed
  /// Too many earlier streams were never confirmed stopped; no new one starts beside them.
  case wedged
}

/// The one owner of capture stream lifecycles in this process.
///
/// - Start and stop are serialized per stream: a stop is never sent while the start is in flight.
///   A stop asked for during the start is remembered and sent once the start answers. A start
///   that never answers gets one direct stop after `startGrace`, or on an exit `exitLastStop`
///   before the exit deadline: a stop sent mid-start is refused (-3808), and only the stop that
///   follows the start's answer can end the session the start opens (t102).
/// - A failed start is stopped too: it may still hold a session in the system.
/// - Every stop error is recorded. Only `CaptureStopCode.retryable` errors are tried again, at
///   most `attempts` stops in all, or until the exit deadline once an exit began. A "not running"
///   answer to a stop sent before the start answered does not count: the start's answer sends
///   the stop again.
/// - `systemStopped` (the delegate's `didStopWithError`) and `end` never both handle one stream.
/// - A new stream starts only once every earlier one has ended or its bounded wait has passed. With
///   `overlapStopping` one exception: beside exactly one earlier stream whose start answered OK and
///   whose stop was already sent. Never beside a start in flight, never beside a running stream and
///   never beside two ending streams, so at most two sessions are open at once.
/// - `isLive` is false from the moment a stream is asked to end, so its frames are dropped at once.
/// - The owner holds the stream object (and through it the output) until a stop is accepted. A
///   stream whose stop was never confirmed stays held, so a late answer still lands, and it is
///   stopped again every `abandonedRetryDelay`, up to `attempts + abandonedAttempts` stops in all.
///   A stop answered "not running" before a late start answered is sent again once it answers.
/// - At most `abandonedCap` unconfirmed streams are held. Past that, new streams are refused.
/// - After `close` (an exit has begun) no stream starts again and `begin` answers at once. Every
///   ending stream then shares the exit deadline, even when it was ended just before with a
///   longer wait, and the drain also waits for a stop in flight to an unconfirmed stream.
///
/// State changes run under one lock; calls into streams and callers run after it is released, so a
/// stream may answer on the calling thread.
final class CaptureStreamOwner {
  static let shared: CaptureStreamOwner = {
    let owner = CaptureStreamOwner(clock: SystemCaptureStreamClock())
    owner.onReport = { CaptureExit.log($0) }
    return owner
  }()

  struct Limits {
    /// How long an ending stream may hold back the next one, from the stop request.
    var stopWait: TimeInterval = 2
    /// How long a stop waits for a start in flight before it is sent anyway.
    var startGrace: TimeInterval = 1
    var retryDelay: TimeInterval = 0.15
    /// Stops sent to one stream at most while it holds back the next one.
    var attempts = 3
    /// Once a stream is not confirmed: the pause between its later stops, and how many more it gets.
    var abandonedRetryDelay: TimeInterval = 2
    var abandonedAttempts = 5
    /// Unconfirmed streams that may stay held before new streams are refused.
    var abandonedCap = 2
    /// A stream whose stop is already sent, after a start that answered OK, does not hold back the
    /// next start. Off, the next start also waits for that stop's answer (t85, rank 2).
    var overlapStopping = true
    /// On an exit, how long before its deadline a start still in flight gets its one direct stop.
    var exitLastStop: TimeInterval = 0.3
  }

  private enum Phase { case queued, starting, running, stopping, abandoned }

  private final class Record {
    let id: Int
    let key: ObjectIdentifier
    let handle: CaptureStreamControl
    var phase = Phase.queued
    var started: ((Error?) -> Void)?
    var stopWanted = false
    var startDone = false
    var startFailed = false
    var systemStopped = false
    var stopInFlight = false
    /// A stop was accepted while the start had not answered yet.
    var stopAccepted = false
    var stopCalls = 0
    var errors: [Int] = []
    var deadlineArmed = false
    var graceArmed = false
    /// The armed deadline and grace stop came from an exit wait, and when they fall due.
    var exitDeadline = false
    var exitGrace = false
    var deadlineAt: TimeInterval = 0
    var graceAt: TimeInterval = 0
    /// Only the newest armed timer of each kind acts; a replaced one does nothing.
    var deadlineToken = 0
    var graceToken = 0
    /// The stop in flight was sent before the start had answered.
    var stopBeforeStart = false
    /// Unconfirmed and out of stops: it may still be running until the process exits.
    var gaveUp = false
    /// "Not running" answers to stops sent before the start answered.
    var earlyNotRunning = 0
    var filedAt: TimeInterval = 0
    var startCalledAt: TimeInterval?
    var startAnsweredAt: TimeInterval?

    init(id: Int, handle: CaptureStreamControl) {
      self.id = id
      self.key = handle.identity
      self.handle = handle
    }
  }

  let limits: Limits
  private let clock: CaptureStreamClock
  private let condition = NSCondition()
  private var records: [Record] = []
  private var finished: [CaptureStreamReport] = []
  private var nextID = 0
  private var closed = false
  /// Timings of streams that ended, by id, at most the newest 64.
  private var endedTimings: [(id: Int, timing: CaptureStreamTiming)] = []
  /// Called off the lock after each stream ends, after a late stop is accepted, and when an
  /// unconfirmed stream runs out of stops. Set it before the first stream. The shared owner logs
  /// stops that were not confirmed.
  var onReport: ((CaptureStreamReport) -> Void)?

  init(clock: CaptureStreamClock, limits: Limits = Limits()) {
    self.clock = clock
    self.limits = limits
  }

  // MARK: Calls

  /// Files `handle` and starts it once every earlier stream has ended. `started` answers once: nil
  /// when running, the start error, or `CaptureStreamOwnerError.ended` when ended first.
  @discardableResult
  func begin(_ handle: CaptureStreamControl, started: @escaping (Error?) -> Void) -> Int {
    var id = 0
    run { actions in
      nextID += 1
      id = nextID
      if closed {
        actions.append { started(CaptureStreamOwnerError.closed) }
        appendReportLocked(CaptureStreamReport(id: id, outcome: .neverStarted, stopErrors: [], stopCalls: 0))
        return
      }
      for other in records { endLocked(other, wait: limits.stopWait, &actions) }
      let record = Record(id: id, handle: handle)
      record.filedAt = clock.now
      record.started = started
      records.append(record)
      pumpLocked(&actions)
    }
    return id
  }

  /// Asks one stream to end. Its frames are refused from now on.
  func end(_ key: ObjectIdentifier) {
    run { actions in
      guard let record = records.first(where: { $0.key == key }) else { return }
      endLocked(record, wait: limits.stopWait, &actions)
    }
  }

  /// Ends every stream. `wait` caps how long each may still hold back a new one.
  func endAll(wait: TimeInterval? = nil) {
    run { actions in
      for record in records { endLocked(record, wait: wait ?? limits.stopWait, &actions) }
    }
  }

  /// An exit has begun: no stream starts from now on, and `begin` answers `closed` at once. Every
  /// stream is ended with `wait`, and an unconfirmed one gets one more stop.
  func close(wait: TimeInterval) {
    run { actions in
      closed = true
      for record in records {
        if record.phase == .abandoned {
          if record.startDone && !record.gaveUp && record.stopCalls < stopCap { sendStopLocked(record, &actions) }
        } else {
          endLocked(record, wait: wait, &actions)
        }
      }
    }
  }

  /// The system ended the stream (`didStopWithError`). True only the first time, and only when
  /// the caller had not ended it and its start had answered: the caller handles it then. A stream
  /// still starting reports the error through its `started` callback instead.
  func systemStopped(_ key: ObjectIdentifier, error: Error?) -> Bool {
    var report = false
    run { actions in
      guard let record = records.first(where: { $0.key == key }), !record.systemStopped else { return }
      record.systemStopped = true
      switch record.phase {
      case .starting:
        guard !record.stopWanted else { return }
        record.stopWanted = true
        graceLocked(record, wait: limits.stopWait)
        armLocked(record, wait: limits.stopWait)
        deliverLocked(record, error ?? CaptureStreamOwnerError.ended, &actions)
      case .running:
        report = true
        record.phase = .stopping
        record.stopWanted = true
        armLocked(record, wait: limits.stopWait)
        sendStopLocked(record, &actions)
      case .queued, .stopping, .abandoned:
        return
      }
    }
    return report
  }

  /// Whether a frame of this stream may still be used. Cheap; called for every sample.
  func isLive(_ key: ObjectIdentifier) -> Bool {
    condition.lock()
    defer { condition.unlock() }
    guard let record = records.first(where: { $0.key == key }) else { return false }
    return (record.phase == .starting || record.phase == .running) && !record.stopWanted
  }

  /// Streams started, running or ending, not yet past their bounded wait.
  var busy: Int {
    condition.lock()
    defer { condition.unlock() }
    return records.filter { Self.busy($0.phase) }.count
  }

  /// Every stream that ended, oldest first, at most the newest 64.
  var reports: [CaptureStreamReport] {
    condition.lock()
    defer { condition.unlock() }
    return finished
  }

  /// How long stream `id` waited and took to start. Nil for an unknown id.
  func timing(_ id: Int) -> CaptureStreamTiming? {
    condition.lock()
    defer { condition.unlock() }
    if let record = records.first(where: { $0.id == id }) { return timingLocked(record) }
    return endedTimings.last { $0.id == id }?.timing
  }

  /// Blocks until no stream is busy or `until` passes. Returns the streams still busy then, each
  /// as not confirmed. A test passes a moment already gone and never blocks.
  func waitIdle(until: Date) -> [CaptureStreamReport] {
    condition.lock()
    defer { condition.unlock() }
    while records.contains(where: drainingLocked) {
      if !condition.wait(until: until) { break }
    }
    return records.filter { Self.busy($0.phase) }.map {
      CaptureStreamReport(id: $0.id, outcome: .notConfirmed(code: $0.errors.last), stopErrors: $0.errors,
                          stopCalls: $0.stopCalls)
    }
  }

  // MARK: Answers

  private func startAnswered(_ id: Int, _ error: Error?) {
    run { actions in
      guard let record = records.first(where: { $0.id == id }) else { return }
      record.startDone = true
      if record.startAnsweredAt == nil { record.startAnsweredAt = clock.now }
      if error != nil { record.startFailed = true }
      switch record.phase {
      case .starting:
        if error == nil && !record.stopWanted {
          record.phase = .running
          deliverLocked(record, nil, &actions)
          return
        }
        deliverLocked(record, error ?? CaptureStreamOwnerError.ended, &actions)
        record.phase = .stopping
        if !record.stopWanted {
          record.stopWanted = true
          armLocked(record, wait: limits.stopWait)
        }
        sendStopLocked(record, &actions)
      case .stopping:
        // A direct stop went out while the start was in flight.
        if record.stopAccepted && error != nil {
          finishLocked(record, .stopped, &actions)
        } else if !record.stopInFlight {
          record.stopAccepted = false
          sendStopLocked(record, &actions)
        } else {
          record.stopAccepted = false
        }
      case .abandoned:
        // Answered after its wait passed: it may hold a session now, so stop it. A stop still in
        // flight was sent before this answer; when it answers "not running" it is sent again.
        if !record.gaveUp && record.stopCalls < stopCap { sendStopLocked(record, &actions) }
      case .queued, .running:
        return
      }
    }
  }

  private func stopAnswered(_ id: Int, _ error: Error?) {
    run { actions in
      guard let record = records.first(where: { $0.id == id }) else { return }
      record.stopInFlight = false
      let sentBeforeStart = record.stopBeforeStart
      let code = error.map { ($0 as NSError).code }
      if let code { record.errors.append(code) }
      let notRunning = code == CaptureStopCode.notRunning
      if notRunning && sentBeforeStart { record.earlyNotRunning += 1 }
      let accepted = code == nil || (notRunning && (record.startFailed || record.systemStopped))
      if record.phase == .abandoned {
        abandonedAnswerLocked(record, code: code, accepted: accepted, stale: notRunning && sentBeforeStart, &actions)
        return
      }
      guard record.phase == .stopping else { return }
      if accepted {
        // A stop accepted before the start answered is final only once the start answers.
        if record.startDone { finishLocked(record, .stopped, &actions) } else { record.stopAccepted = true }
        return
      }
      // Not running while the start is in flight: the start's answer sends the stop again.
      if notRunning && !record.startDone { return }
      if let code, CaptureStopCode.retryable.contains(code), quickStopsLeft(record) {
        clock.schedule(after: limits.retryDelay) { [self] in retry(id) }
        return
      }
      finishLocked(record, .notConfirmed(code: code), &actions)
      // Out of quick stops: it may still run, so it is stopped again later.
      abandonedAnswerLocked(record, code: code, accepted: false, stale: false, reported: true, &actions)
    }
  }

  private func retry(_ id: Int) {
    run { actions in
      guard let record = records.first(where: { $0.id == id }), record.phase == .stopping else { return }
      sendStopLocked(record, &actions)
    }
  }

  private func abandonedRetry(_ id: Int) {
    run { actions in
      guard let record = records.first(where: { $0.id == id }), record.phase == .abandoned, !record.gaveUp,
            record.stopCalls < stopCap else { return }
      sendStopLocked(record, &actions)
    }
  }

  private func graceEnded(_ id: Int, _ token: Int) {
    run { actions in
      guard let record = records.first(where: { $0.id == id }), record.graceToken == token,
            record.phase == .starting, record.stopWanted else { return }
      record.phase = .stopping
      sendStopLocked(record, &actions)
    }
  }

  private func deadlinePassed(_ id: Int, _ token: Int) {
    run { actions in
      guard let record = records.first(where: { $0.id == id }), record.deadlineToken == token,
            record.phase == .starting || record.phase == .stopping else { return }
      finishLocked(record, .notConfirmed(code: record.errors.last), &actions)
      // A quick retry was still waiting: the later stops take over. An answer in flight, or a
      // start still to answer, sends the next stop itself.
      if !record.stopInFlight && record.startDone {
        clock.schedule(after: limits.abandonedRetryDelay) { [self] in abandonedRetry(id) }
      }
    }
  }

  // MARK: Under the lock

  private func run(_ body: (inout [() -> Void]) -> Void) {
    condition.lock()
    var actions: [() -> Void] = []
    body(&actions)
    // Any change may free the next start: a start answering OK whose stop is then sent, too.
    pumpLocked(&actions)
    condition.broadcast()
    condition.unlock()
    for action in actions { action() }
  }

  private static func busy(_ phase: Phase) -> Bool {
    phase == .starting || phase == .running || phase == .stopping
  }

  /// What the exit drain waits for: busy streams and, once an exit began, an unconfirmed stream
  /// with a stop in flight or a start still to answer. Either answer may still lead to a stop that
  /// ends its session; the drain's deadline bounds the wait.
  private func drainingLocked(_ record: Record) -> Bool {
    if Self.busy(record.phase) { return true }
    return closed && record.phase == .abandoned && (record.stopInFlight || (!record.startDone && !record.gaveUp))
  }

  /// Whether a retryable stop error may be tried again now. Early "not running" answers are not
  /// counted; once an exit began, the exit deadline bounds the tries instead of `attempts`.
  private func quickStopsLeft(_ record: Record) -> Bool {
    let counted = record.stopCalls - record.earlyNotRunning
    return counted < (closed ? stopCap : limits.attempts)
  }

  /// Stops one stream may get in all, before and after it was not confirmed.
  private var stopCap: Int { limits.attempts + limits.abandonedAttempts }

  /// A stop answered after the stream was not confirmed. Accepted: the stream is done. Otherwise
  /// it is tried again: at once when the answer predates a late start, later when the error may
  /// change, never when it cannot. Out of stops, it is reported as still possibly running.
  private func abandonedAnswerLocked(_ record: Record, code: Int?, accepted: Bool, stale: Bool,
                                     reported: Bool = false, _ actions: inout [() -> Void]) {
    if accepted && record.startDone {
      lateLocked(record, &actions)
      return
    }
    if let index = finished.lastIndex(where: { $0.id == record.id }) {
      finished[index].stopErrors = record.errors
      finished[index].stopCalls = record.stopCalls
      if let code { finished[index].outcome = .notConfirmed(code: code) }
    }
    // Not running while the start is still in flight: its answer sends the next stop.
    if !record.startDone { return }
    guard !record.gaveUp else { return }
    if record.stopCalls < stopCap, let code, CaptureStopCode.retryable.contains(code) {
      if stale {
        sendStopLocked(record, &actions)
      } else {
        // Once an exit began, the next try must land before the process exits.
        let id = record.id
        clock.schedule(after: closed ? limits.retryDelay : limits.abandonedRetryDelay) { [self] in abandonedRetry(id) }
      }
      return
    }
    record.gaveUp = true
    if !reported, let onReport, let index = finished.lastIndex(where: { $0.id == record.id }) {
      let report = finished[index]
      actions.append { onReport(report) }
    }
  }

  private func appendReportLocked(_ report: CaptureStreamReport) {
    finished.append(report)
    if finished.count > 64 { finished.removeFirst(finished.count - 64) }
  }

  /// Sends a stop for a start in flight after `startGrace`. With a shorter exit wait, as late as
  /// the wait allows: `exitLastStop` before its end, never before its middle. Until then the start
  /// may answer, and the stop that follows its answer can end the session for real.
  private func graceLocked(_ record: Record, wait: TimeInterval) {
    let exit = wait < limits.stopWait
    let after = exit ? max(wait / 2, wait - limits.exitLastStop) : min(limits.startGrace, wait / 2)
    let at = clock.now + after
    if record.graceArmed {
      // An exit replaces an ordinary grace, even a sooner one; a later exit call only brings it forward.
      guard exit, !record.exitGrace || at < record.graceAt else { return }
    }
    record.graceArmed = true
    record.exitGrace = record.exitGrace || exit
    record.graceAt = at
    record.graceToken += 1
    let id = record.id
    let token = record.graceToken
    clock.schedule(after: after) { [self] in graceEnded(id, token) }
  }

  private func endLocked(_ record: Record, wait: TimeInterval, _ actions: inout [() -> Void]) {
    switch record.phase {
    case .queued:
      finishLocked(record, .neverStarted, &actions)
    case .starting:
      // An exit asks for a shorter wait: the direct stop goes out near its end (`graceLocked`).
      graceLocked(record, wait: wait)
      if !record.stopWanted {
        record.stopWanted = true
        deliverLocked(record, CaptureStreamOwnerError.ended, &actions)
      }
      armLocked(record, wait: wait)
    case .running:
      record.phase = .stopping
      record.stopWanted = true
      armLocked(record, wait: wait)
      sendStopLocked(record, &actions)
    case .stopping:
      armLocked(record, wait: wait)
    case .abandoned:
      return
    }
  }

  /// Arms the bounded wait. An exit wait replaces an ordinary one, so every ending stream shares
  /// the exit deadline; a later exit call only brings it forward.
  private func armLocked(_ record: Record, wait: TimeInterval) {
    let exit = wait < limits.stopWait
    let at = clock.now + wait
    if record.deadlineArmed {
      guard exit, !record.exitDeadline || at < record.deadlineAt else { return }
    }
    record.deadlineArmed = true
    record.exitDeadline = record.exitDeadline || exit
    record.deadlineAt = at
    record.deadlineToken += 1
    let id = record.id
    let token = record.deadlineToken
    clock.schedule(after: wait) { [self] in deadlinePassed(id, token) }
  }

  private func deliverLocked(_ record: Record, _ error: Error?, _ actions: inout [() -> Void]) {
    guard let started = record.started else { return }
    record.started = nil
    actions.append { started(error) }
  }

  private func sendStopLocked(_ record: Record, _ actions: inout [() -> Void]) {
    guard !record.stopInFlight else { return }
    record.stopInFlight = true
    record.stopBeforeStart = !record.startDone
    record.stopCalls += 1
    let id = record.id
    let handle = record.handle
    actions.append { [self] in handle.stop { error in self.stopAnswered(id, error) } }
  }

  /// Whether the streams still busy let the next one start now. Pure.
  static func mayStart(busy: [(phase: String, startOK: Bool, stopSent: Bool)], overlapStopping: Bool) -> Bool {
    if busy.isEmpty { return true }
    guard overlapStopping, busy.count == 1, let only = busy.first else { return false }
    return only.phase == "stopping" && only.startOK && only.stopSent
  }

  private func pumpLocked(_ actions: inout [() -> Void]) {
    guard !closed, let next = records.first(where: { $0.phase == .queued }) else { return }
    let busy = records.filter { Self.busy($0.phase) }.map {
      (phase: Self.name($0.phase), startOK: $0.startDone && !$0.startFailed, stopSent: $0.stopCalls > 0)
    }
    // An unconfirmed stream may still run, so it blocks the overlap: at most two streams are open.
    let abandoned = records.filter { $0.phase == .abandoned }.count
    guard Self.mayStart(busy: busy, overlapStopping: limits.overlapStopping && abandoned == 0) else { return }
    if abandoned >= limits.abandonedCap {
      deliverLocked(next, CaptureStreamOwnerError.wedged, &actions)
      finishLocked(next, .neverStarted, &actions)
      return
    }
    next.phase = .starting
    next.startCalledAt = clock.now
    let id = next.id
    let handle = next.handle
    actions.append { [self] in handle.start { error in self.startAnswered(id, error) } }
  }

  private static func name(_ phase: Phase) -> String {
    switch phase {
    case .queued: "queued"
    case .starting: "starting"
    case .running: "running"
    case .stopping: "stopping"
    case .abandoned: "abandoned"
    }
  }

  private func timingLocked(_ record: Record, ended: Bool = false) -> CaptureStreamTiming {
    let queued = (record.startCalledAt ?? clock.now) - record.filedAt
    let start = record.startAnsweredAt.flatMap { answered in record.startCalledAt.map { answered - $0 } }
    return CaptureStreamTiming(queued: queued, start: start, stage: ended ? "ended" : Self.name(record.phase))
  }

  private func finishLocked(_ record: Record, _ outcome: CaptureStreamOutcome, _ actions: inout [() -> Void]) {
    deliverLocked(record, CaptureStreamOwnerError.ended, &actions)
    var report = CaptureStreamReport(id: record.id, outcome: outcome, stopErrors: record.errors,
                                     stopCalls: record.stopCalls)
    if outcome == .stopped { report.earlyNotRunning = record.earlyNotRunning }
    appendReportLocked(report)
    endedTimings.append((record.id, timingLocked(record, ended: true)))
    if endedTimings.count > 64 { endedTimings.removeFirst(endedTimings.count - 64) }
    if case .notConfirmed = outcome {
      // Still held: a late answer may land, and a late start is stopped.
      record.phase = .abandoned
    } else {
      records.removeAll { $0 === record }
    }
    if let onReport { actions.append { onReport(report) } }
    pumpLocked(&actions)
  }

  private func lateLocked(_ record: Record, _ actions: inout [() -> Void]) {
    records.removeAll { $0 === record }
    guard let index = finished.lastIndex(where: { $0.id == record.id }) else { return }
    finished[index].outcome = .stopped
    finished[index].late = true
    finished[index].earlyNotRunning = record.earlyNotRunning
    finished[index].stopErrors = record.errors
    finished[index].stopCalls = record.stopCalls
    if let onReport { let report = finished[index]; actions.append { onReport(report) } }
  }
}

/// Every way the helper ends goes through here: the streams are told to stop and given until one
/// shared deadline, then the process exits. Input release and the stop event come first at each
/// caller, so neither waits on capture.
enum CaptureExit {
  /// Under the desktop's 2 s between SIGTERM and SIGKILL in agent mode (`AGENT_EXIT_DRAIN_MS`),
  /// with room for the release, the stop event and the exit itself. A start that answers inside it
  /// is stopped and its retryable stop errors are retried; 0.6 s was shorter than a slow start
  /// under load, and the session that start opened outlived the helper (t102).
  static let budget: TimeInterval = 1.5
  private static let lock = NSLock()
  private static var deadline: Date?

  /// The first caller fixes the deadline; a second exit path waits for the same one. Pass the
  /// moment the exit was asked for, so release and the stop event count against the budget. From
  /// here on no stream starts.
  @discardableResult
  static func begin(owner: CaptureStreamOwner = .shared, now: Date = Date()) -> Date {
    lock.lock()
    let until = deadline ?? now.addingTimeInterval(budget)
    deadline = until
    lock.unlock()
    owner.close(wait: max(0.05, until.timeIntervalSince(Date())))
    return until
  }

  /// Ends every stream and waits for them until the shared deadline. Returns what was not confirmed.
  static func drain(owner: CaptureStreamOwner = .shared, now: Date = Date()) -> [CaptureStreamReport] {
    let pending = owner.waitIdle(until: begin(owner: owner, now: now))
    for report in pending { log(report) }
    return pending
  }

  /// Call it off the main queue: a stream may answer there, and the drain blocks its thread.
  static func exit(_ code: Int32, now: Date = Date()) -> Never {
    _ = drain(now: now)
    _exit(code)
  }

  /// One line on stderr for a stop that was not confirmed. Codes and counts only.
  static func log(_ report: CaptureStreamReport) {
    guard case .notConfirmed(let code) = report.outcome else { return }
    let codes = report.stopErrors.map(String.init).joined(separator: ",")
    fputs("capture stop not confirmed stream=\(report.id) code=\(code.map(String.init) ?? "none") "
      + "stops=\(report.stopCalls) errors=\(codes.isEmpty ? "none" : codes)\n", stderr)
  }
}

/// ScreenCaptureKit behind `CaptureStreamControl`. Holds the stream and its output strongly; the
/// owner holds this until the stream has ended.
@available(macOS 14, *)
final class SCStreamControl: CaptureStreamControl {
  let stream: SCStream
  let output: AnyObject

  init(_ stream: SCStream, output: AnyObject) {
    self.stream = stream
    self.output = output
  }

  var identity: ObjectIdentifier { ObjectIdentifier(stream) }
  func start(_ done: @escaping (Error?) -> Void) { stream.startCapture(completionHandler: done) }
  func stop(_ done: @escaping (Error?) -> Void) { stream.stopCapture(completionHandler: done) }
}
