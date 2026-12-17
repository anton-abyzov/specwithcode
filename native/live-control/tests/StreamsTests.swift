import Foundation
import ScreenCaptureKit

// Capture stream lifecycle tests (`check.sh streams`). Fake streams and a fake clock only: nothing
// creates an SCStream, nothing reads the screen or the microphone, and nothing sleeps except one
// bounded 50 ms check that the exit drain blocks. Every scenario also runs against a model of the
// code before the owner, which must fail it.

/// What the tests drive. The owner conforms, and so does the model of the old code.
protocol StreamOwning: AnyObject {
  @discardableResult func begin(_ handle: CaptureStreamControl, started: @escaping (Error?) -> Void) -> Int
  func end(_ key: ObjectIdentifier)
  func endAll(wait: TimeInterval?)
  func close(wait: TimeInterval)
  func systemStopped(_ key: ObjectIdentifier, error: Error?) -> Bool
  func isLive(_ key: ObjectIdentifier) -> Bool
  var busy: Int { get }
  var reports: [CaptureStreamReport] { get }
  func waitIdle(until: Date) -> [CaptureStreamReport]
}

extension CaptureStreamOwner: StreamOwning {}

/// LiveCapture before the owner: start at once, `stopCapture(completionHandler: nil)` and drop the
/// stream, also during the start; a start that answers after the drop is stopped the same way. No
/// stop error is seen, nothing is waited for and nothing is reported.
final class LegacyOwner: StreamOwning {
  private var live: [ObjectIdentifier: CaptureStreamControl] = [:]
  private var dropped: Set<ObjectIdentifier> = []
  private var count = 0

  func begin(_ handle: CaptureStreamControl, started: @escaping (Error?) -> Void) -> Int {
    count += 1
    let key = handle.identity
    live[key] = handle
    handle.start { [self] error in
      if dropped.contains(key) {
        handle.stop { _ in }
        return
      }
      if error != nil { end(key) }
      started(error)
    }
    return count
  }

  func end(_ key: ObjectIdentifier) {
    guard let handle = live.removeValue(forKey: key) else { return }
    dropped.insert(key)
    handle.stop { _ in }
  }

  func endAll(wait: TimeInterval?) { for key in Array(live.keys) { end(key) } }
  func close(wait: TimeInterval) { endAll(wait: wait) }
  func systemStopped(_ key: ObjectIdentifier, error: Error?) -> Bool { live[key] != nil }
  func isLive(_ key: ObjectIdentifier) -> Bool { live[key] != nil }
  var busy: Int { 0 }
  var reports: [CaptureStreamReport] { [] }
  func waitIdle(until: Date) -> [CaptureStreamReport] { [] }
}

final class FakeClock: CaptureStreamClock {
  var now: TimeInterval = 0
  private var timers: [(at: TimeInterval, order: Int, work: () -> Void)] = []
  private var order = 0

  func schedule(after seconds: TimeInterval, _ work: @escaping () -> Void) {
    order += 1
    timers.append((now + seconds, order, work))
  }

  /// Runs every timer due by `now + seconds`, in time order, then sets the time.
  func advance(_ seconds: TimeInterval) {
    let target = now + seconds + 1e-9
    while let index = timers.indices.filter({ timers[$0].at <= target })
      .min(by: { (timers[$0].at, timers[$0].order) < (timers[$1].at, timers[$1].order) }) {
      let timer = timers.remove(at: index)
      now = max(now, timer.at)
      timer.work()
    }
    now = target
  }
}

func stopError(_ code: Int) -> NSError { NSError(domain: "fake.stream", code: code) }

final class FakeStream: CaptureStreamControl {
  let n: Int
  var id = 0
  var startCalls = 0
  var stopCalls = 0
  var pendingStart: ((Error?) -> Void)?
  var pendingStops: [(Error?) -> Void] = []
  var mostOpenStops = 0
  var startAnswered = false
  var startFailed = false
  var systemStopped = false
  var stopsDuringStart = 0
  /// What the system holds, kept apart from the owner's rules: open from a start that succeeded
  /// until a stop answers nil after it, or the system ends the stream. A stop that succeeds while
  /// the start is in flight does not prevent the session the start then opens.
  var sessionOpen = false
  var startedCalls = 0
  var startedErrors: [Int?] = []
  var systemReports = 0
  var endedByCaller = false
  /// Set at the start call beside a start in flight, beside an open session not yet sent a stop,
  /// or beside two sessions not yet ended. One ending stream whose stop was sent may overlap.
  var overlapped = false
  /// Earlier streams not yet ended at this stream's start call.
  var openAtStart = 0
  /// Called at the start call; the harness checks earlier streams.
  var onStart: ((FakeStream) -> Void)?

  init(_ n: Int) { self.n = n }

  var key: ObjectIdentifier { ObjectIdentifier(self) }

  func start(_ done: @escaping (Error?) -> Void) {
    startCalls += 1
    pendingStart = done
    onStart?(self)
  }

  func stop(_ done: @escaping (Error?) -> Void) {
    stopCalls += 1
    if startCalls > 0 && !startAnswered { stopsDuringStart += 1 }
    pendingStops.append(done)
    mostOpenStops = max(mostOpenStops, pendingStops.count)
  }

  func answerStart(_ code: Int?) {
    guard let done = pendingStart else { return }
    pendingStart = nil
    startAnswered = true
    startFailed = code != nil
    if code == nil && !systemStopped { sessionOpen = true }
    done(code.map(stopError))
  }

  func answerStop(_ code: Int?) {
    guard !pendingStops.isEmpty else { return }
    let done = pendingStops.removeFirst()
    if code == nil && startAnswered { sessionOpen = false }
    done(code.map(stopError))
  }
}

struct Failure: Error, CustomStringConvertible {
  let description: String
}

func check(_ condition: Bool, _ message: @autoclosure () -> String) throws {
  if !condition { throw Failure(description: message()) }
}

final class Harness {
  let clock = FakeClock()
  let owner: StreamOwning
  var fakes: [FakeStream] = []

  init(legacy: Bool, limits: CaptureStreamOwner.Limits = CaptureStreamOwner.Limits()) {
    owner = legacy ? LegacyOwner() : CaptureStreamOwner(clock: clock, limits: limits)
  }

  var streamOwner: CaptureStreamOwner? { owner as? CaptureStreamOwner }
  /// How long before an exit deadline a start still in flight gets its one direct stop.
  var lastStop: TimeInterval { streamOwner?.limits.exitLastStop ?? 0.3 }

  func make() -> FakeStream {
    let fake = FakeStream(fakes.count)
    fakes.append(fake)
    return fake
  }

  @discardableResult func begin(_ fake: FakeStream) -> FakeStream {
    fake.onStart = { [unowned self] started in
      let open = fakes.filter { $0 !== started && $0.startCalls > 0 && !closed($0) }
      started.openAtStart = open.count
      if open.count > 1 || open.contains(where: { !$0.startAnswered || $0.startFailed || $0.stopCalls == 0 }) {
        started.overlapped = true
      }
    }
    fake.id = owner.begin(fake) { error in
      fake.startedCalls += 1
      fake.startedErrors.append(error.map { ($0 as NSError).code })
    }
    return fake
  }

  @discardableResult func started() -> FakeStream { begin(make()) }

  func running() -> FakeStream {
    let fake = started()
    fake.answerStart(nil)
    return fake
  }

  func end(_ fake: FakeStream) {
    fake.endedByCaller = true
    owner.end(fake.key)
  }

  @discardableResult func systemStop(_ fake: FakeStream) -> Bool {
    fake.systemStopped = true
    fake.sessionOpen = false
    let report = owner.systemStopped(fake.key, error: stopError(-3821))
    if report { fake.systemReports += 1 }
    return report
  }

  func report(_ fake: FakeStream) -> CaptureStreamReport? { owner.reports.last { $0.id == fake.id } }
  func outcome(_ fake: FakeStream) -> CaptureStreamOutcome? { report(fake)?.outcome }

  /// Ended for good: the system holds nothing for it, or the owner reported it not confirmed.
  func closed(_ fake: FakeStream) -> Bool {
    if fake.startAnswered && !fake.sessionOpen { return true }
    if case .notConfirmed = outcome(fake) { return true }
    return false
  }

  func notConfirmed(_ fake: FakeStream) -> Bool {
    if case .notConfirmed = outcome(fake) { return true }
    return false
  }
}

// MARK: Scenarios

typealias Scenario = (name: String, body: (Harness) throws -> Void)

let notRunning = CaptureStopCode.notRunning

let scenarios: [Scenario] = [
  ("stop before start completes", { h in
    let a = h.started()
    try check(a.startCalls == 1 && h.owner.isLive(a.key), "the stream did not start")
    h.end(a)
    try check(!h.owner.isLive(a.key), "frames still live after the stop")
    try check(a.stopCalls == 0, "a stop was sent while the start was in flight")
    try check(a.startedCalls == 1 && a.startedErrors.first != nil, "the caller was not told the start ended")
    a.answerStart(nil)
    try check(a.stopCalls == 1, "the remembered stop was not sent after the start")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped, "no stopped report")
    try check(h.owner.busy == 0, "still busy")
  }),
  ("stop after start completes", { h in
    let a = h.running()
    try check(a.startedErrors == [nil] && h.owner.isLive(a.key), "not running")
    h.end(a)
    try check(!h.owner.isLive(a.key) && a.stopCalls == 1, "no stop sent at once")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && a.startedCalls == 1, "no stopped report")
  }),
  ("start fails", { h in
    let a = h.started()
    a.answerStart(-3802)
    try check(a.startedErrors == [-3802], "the start error did not reach the caller once")
    try check(a.stopCalls == 1, "a failed start was not stopped")
    a.answerStop(notRunning)
    try check(h.outcome(a) == .stopped, "not running after a failed start was not accepted")
    try check(h.owner.busy == 0, "still busy")
  }),
  ("start never completes", { h in
    let a = h.started()
    h.end(a)
    h.clock.advance(0.99)
    try check(a.stopCalls == 0, "stopped before the start grace")
    h.clock.advance(0.02)
    try check(a.stopCalls == 1, "no direct stop after the start grace")
    a.answerStop(notRunning)
    let b = h.started()
    try check(b.startCalls == 0, "a new stream started while the old one was still ending")
    h.clock.advance(1)
    try check(h.notConfirmed(a), "the stream was not reported as not confirmed at its deadline")
    try check(b.startCalls == 1, "the new stream did not start after the bounded wait")
    a.answerStart(nil)
    try check(a.stopCalls == 2, "a late start was not stopped")
    a.answerStop(nil)
    try check(h.report(a)?.late == true && h.outcome(a) == .stopped, "a late accepted stop was not recorded")
  }),
  ("stop fails once", { h in
    let a = h.running()
    h.end(a)
    a.answerStop(notRunning)
    try check(a.stopCalls == 1, "retried at once")
    h.clock.advance(0.15)
    try check(a.stopCalls == 2, "a failed stop was not retried")
    a.answerStop(nil)
    let report = h.report(a)
    try check(report?.outcome == .stopped && report?.stopErrors == [notRunning], "the stop error was not recorded")
  }),
  ("stop fails always", { h in
    let a = h.running()
    h.end(a)
    for _ in 0..<3 {
      a.answerStop(notRunning)
      h.clock.advance(0.15)
    }
    h.clock.advance(1.5)
    try check(a.stopCalls == 3, "\(a.stopCalls) quick stops, not the bounded 3")
    try check(h.outcome(a) == .notConfirmed(code: notRunning), "not reported as not confirmed")
    let b = h.running()
    try check(b.startCalls == 1, "a reported stream still held back the next one")
    h.end(b)
    b.answerStop(-3804)
    h.clock.advance(5)
    try check(b.stopCalls == 1, "a lost connection was retried")
    try check(h.outcome(b) == .notConfirmed(code: -3804), "a lost connection was not reported")
  }),
  ("error callback before stop", { h in
    let a = h.running()
    try check(h.systemStop(a), "the first system stop was not handed to the caller")
    try check(!h.systemStop(a), "a second system stop was handed to the caller")
    try check(!h.owner.isLive(a.key) && a.stopCalls == 1, "the stream was not stopped once")
    h.end(a)
    try check(a.stopCalls == 1, "the caller's stop was sent again")
    a.answerStop(notRunning)
    try check(h.outcome(a) == .stopped, "not running after a system stop was not accepted")
  }),
  ("error callback during start", { h in
    let a = h.started()
    try check(!h.systemStop(a), "handled twice: by the start answer and by the system stop")
    try check(a.startedCalls == 1 && a.startedErrors == [-3821], "the start did not end with the system error")
    try check(!h.owner.isLive(a.key) && a.stopCalls == 0, "not ended, or a stop sent during the start")
    a.answerStart(nil)
    try check(a.stopCalls == 1, "not stopped after the start answered")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && a.startedCalls == 1, "no single stopped report")
  }),
  ("error callback during stop", { h in
    let a = h.running()
    h.end(a)
    try check(!h.systemStop(a), "a stream being stopped was handed to the caller again")
    try check(a.stopCalls == 1, "a second stop was sent")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped, "no stopped report")
  }),
  ("error callback after stop", { h in
    let a = h.running()
    h.end(a)
    a.answerStop(nil)
    try check(!h.systemStop(a), "an ended stream was handed to the caller")
    try check(a.stopCalls == 1, "an ended stream was stopped again")
    try check(h.outcome(a) == .stopped, "no stopped report")
  }),
  ("quick start stop start", { h in
    let a = h.started()
    h.end(a)
    let b = h.started()
    try check(b.startCalls == 0, "the second start overlapped the first")
    a.answerStart(nil)
    try check(a.stopCalls == 1 && a.stopsDuringStart == 0, "the first was not stopped after its start")
    try check(b.startCalls == 1 && h.owner.isLive(b.key), "the second did not start once the first stop was sent")
    a.answerStop(nil)
    b.answerStart(nil)
    let c = h.started()
    try check(b.stopCalls == 1 && b.stopCalls <= c.startCalls, "a new stream did not end the running one first")
    b.answerStop(nil)
    try check(c.startCalls == 1 && !b.overlapped && !c.overlapped, "streams overlapped")
  }),
  ("disconnect while queued", { h in
    // Queued behind a start in flight: a stream whose stop was sent would not hold it.
    let a = h.started()
    h.end(a)
    let b = h.started()
    h.owner.endAll(wait: CaptureExit.budget)
    try check(!h.owner.isLive(b.key), "a queued stream is live")
    a.answerStart(nil)
    try check(b.startCalls == 0, "a stream started after the disconnect")
    a.answerStop(nil)
    try check(b.startCalls == 0, "a stream started after the disconnect")
    try check(h.outcome(b) == .neverStarted, "the queued stream was not reported")
    try check(h.owner.waitIdle(until: .distantPast).isEmpty, "the drain waits for nothing")
  }),
  ("disconnect while starting", { h in
    let a = h.started()
    h.owner.endAll(wait: CaptureExit.budget)
    try check(!h.owner.isLive(a.key) && a.stopCalls == 0, "not ended, or stopped during its start")
    try check(h.owner.waitIdle(until: .distantPast).count == 1, "the drain does not wait for the start")
    a.answerStart(nil)
    try check(a.stopCalls == 1, "not stopped after its start")
    a.answerStop(nil)
    try check(h.owner.waitIdle(until: .distantPast).isEmpty && h.outcome(a) == .stopped, "the drain did not end")
  }),
  ("disconnect while starting, start silent", { h in
    let a = h.started()
    h.owner.endAll(wait: CaptureExit.budget)
    h.clock.advance(CaptureExit.budget - h.lastStop)
    try check(a.stopCalls == 1, "no direct stop within the exit budget")
    h.clock.advance(h.lastStop)
    try check(h.notConfirmed(a) && h.owner.waitIdle(until: .distantPast).isEmpty, "the exit deadline did not pass")
  }),
  ("disconnect while running", { h in
    let a = h.running()
    h.owner.endAll(wait: CaptureExit.budget)
    try check(!h.owner.isLive(a.key) && a.stopCalls == 1, "not stopped at once")
    try check(h.owner.waitIdle(until: .distantPast).count == 1, "the drain does not wait for the stop")
    a.answerStop(nil)
    try check(h.owner.waitIdle(until: .distantPast).isEmpty && h.outcome(a) == .stopped, "the drain did not end")
  }),
  ("disconnect while stopping", { h in
    let a = h.running()
    h.end(a)
    h.owner.endAll(wait: CaptureExit.budget)
    try check(a.stopCalls == 1, "a second stop was sent")
    h.clock.advance(CaptureExit.budget)
    try check(h.notConfirmed(a), "the shorter exit deadline did not apply")
  }),
  ("disconnect while a retry waits", { h in
    let a = h.running()
    h.end(a)
    a.answerStop(notRunning)
    h.owner.endAll(wait: CaptureExit.budget)
    try check(h.owner.waitIdle(until: .distantPast).count == 1, "the drain does not wait for the retry")
    h.clock.advance(0.15)
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && a.stopCalls == 2, "the retry did not finish the stream")
  }),
  ("disconnect after the end", { h in
    let a = h.running()
    h.end(a)
    a.answerStop(nil)
    h.owner.endAll(wait: CaptureExit.budget)
    try check(a.stopCalls == 1 && h.owner.waitIdle(until: .distantPast).isEmpty, "an ended stream was stopped again")
    try check(h.outcome(a) == .stopped, "no stopped report")
  }),
  ("deadline passed", { h in
    let a = h.running()
    h.owner.endAll(wait: CaptureExit.budget)
    let pending = h.owner.waitIdle(until: .distantPast)
    try check(pending.count == 1 && pending.first?.outcome == .notConfirmed(code: nil),
              "a silent stop was not reported at the deadline")
    h.clock.advance(CaptureExit.budget)
    try check(h.outcome(a) == .notConfirmed(code: nil) && h.owner.busy == 0, "the bounded wait did not end")
    let b = h.started()
    try check(b.startCalls == 1, "the next stream is held back past the deadline")
  }),
  ("stream held until the end", { h in
    weak var weakStream: FakeStream?
    do {
      let fake = FakeStream(0)
      weakStream = fake
      fake.id = h.owner.begin(fake) { _ in }
      fake.answerStart(nil)
      h.owner.end(fake.key)
    }
    try check(weakStream != nil, "the stream was released before its stop was answered")
    weakStream?.answerStop(nil)
    try check(weakStream == nil, "the stream was not released after its stop was accepted")
  }),
  ("begin after exit", { h in
    let a = h.running()
    h.owner.close(wait: CaptureExit.budget)
    let b = h.started()
    try check(b.startCalls == 0 && b.startedCalls == 1 && b.startedErrors.first != nil,
              "a stream filed after the exit began was not refused at once")
    a.answerStop(nil)
    try check(b.startCalls == 0, "a stream filed after the exit started once the old stop was accepted")
    try check(h.outcome(b) == .neverStarted && h.owner.busy == 0, "the refused stream was not reported")
  }),
  ("begin after exit, start in flight", { h in
    let a = h.started()
    h.owner.close(wait: CaptureExit.budget)
    let b = h.started()
    a.answerStart(nil)
    a.answerStop(nil)
    h.clock.advance(5)
    try check(b.startCalls == 0 && b.stopCalls == 0, "a stream filed after the exit was started")
    try check(h.outcome(a) == .stopped && !a.sessionOpen, "the stream in flight was not stopped")
  }),
  ("late start after a refused grace stop", { h in
    let a = h.started()
    h.end(a)
    h.clock.advance(1)
    try check(a.stopCalls == 1, "no direct stop after the start grace")
    h.clock.advance(1)
    try check(h.notConfirmed(a), "not reported at its deadline")
    a.answerStart(nil)
    try check(a.stopCalls == 1, "a second stop was sent while one was in flight")
    a.answerStop(notRunning)
    try check(a.stopCalls == 2, "the stop refused before the late start was not sent again")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && h.report(a)?.late == true && !a.sessionOpen, "the late stream kept running")
  }),
  ("stop keeps failing after the deadline", { h in
    let a = h.running()
    h.end(a)
    for _ in 0..<3 {
      a.answerStop(CaptureStopCode.internalError)
      h.clock.advance(0.15)
    }
    h.clock.advance(2)
    try check(h.notConfirmed(a), "not reported at its deadline")
    try check(a.stopCalls == 4, "an unconfirmed stream was not stopped again later (\(a.stopCalls) stops)")
    a.answerStop(CaptureStopCode.internalError)
    h.clock.advance(1.99)
    try check(a.stopCalls == 4, "stopped again before the slow retry delay")
    h.clock.advance(0.02)
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && h.report(a)?.late == true && !a.sessionOpen, "the stream kept running")
    try check(h.report(a)?.stopErrors.count == 4, "the stop errors were not all recorded")
  }),
  ("unconfirmed stream runs out of stops", { h in
    let a = h.running()
    h.end(a)
    for _ in 0..<20 {
      a.answerStop(CaptureStopCode.internalError)
      h.clock.advance(2)
    }
    h.clock.advance(600)
    try check(a.stopCalls == 8, "\(a.stopCalls) stops, not the bounded 8")
    try check(h.outcome(a) == .notConfirmed(code: CaptureStopCode.internalError), "the last error was not reported")
  }),
  ("too many unconfirmed streams", { h in
    for _ in 0..<2 {
      let a = h.running()
      h.end(a)
      a.answerStop(-3804)
      try check(h.notConfirmed(a), "a lost connection was not reported")
    }
    let c = h.started()
    try check(c.startCalls == 0 && c.startedCalls == 1 && c.startedErrors.first != nil,
              "a new stream started beside two unconfirmed ones")
    try check(h.outcome(c) == .neverStarted, "the refused stream was not reported")
  }),
  ("system stop during start, start silent", { h in
    let a = h.started()
    // The caller may never end it: the delegate's owner can be gone.
    _ = h.systemStop(a)
    h.clock.advance(0.5)
    try check(a.stopCalls == 0, "a stop was sent while the start was in flight")
    h.clock.advance(0.51)
    try check(a.stopCalls == 1, "no direct stop after the start grace")
  }),
  ("late error updates the report", { h in
    let a = h.running()
    h.end(a)
    h.clock.advance(2)
    try check(h.outcome(a) == .notConfirmed(code: nil), "a silent stop was not reported")
    a.answerStop(-3804)
    try check(h.outcome(a) == .notConfirmed(code: -3804), "the late stop error did not reach the outcome")
  }),
  ("a sent stop does not hold the next start", { h in
    let a = h.running()
    let b = h.started()
    try check(a.stopCalls == 1 && b.startCalls == 1, "the next start waited for the old stop's answer")
    try check(!b.overlapped && b.openAtStart == 1, "the start overlapped more than one ending stream")
    try check(!h.owner.isLive(a.key) && h.owner.isLive(b.key), "frames of the ending stream are still live")
    a.answerStop(nil)
    b.answerStart(nil)
    try check(h.outcome(a) == .stopped && h.owner.isLive(b.key), "the overlap did not end cleanly")
  }),
  ("serial mode still waits for the stop", { h in
    var limits = CaptureStreamOwner.Limits()
    limits.overlapStopping = false
    let serial = Harness(legacy: false, limits: limits)
    // The old code must fail this scenario too: it never waits.
    if h.streamOwner == nil { _ = h.started(); throw Failure(description: "the old code does not queue") }
    let a = serial.running()
    let b = serial.started()
    try check(b.startCalls == 0, "serial mode started beside an ending stream")
    a.answerStop(nil)
    try check(b.startCalls == 1, "serial mode did not start after the stop was accepted")
  }),
  ("a start in flight still holds the next start", { h in
    let a = h.started()
    let b = h.started()
    try check(b.startCalls == 0, "a start went out beside a start in flight")
    h.clock.advance(0.5)
    try check(b.startCalls == 0, "a start went out beside a start in flight")
    a.answerStart(nil)
    try check(a.stopCalls == 1 && b.startCalls == 1 && !b.overlapped,
              "the next start did not follow the sent stop of the answered start")
  }),
  ("a start in flight holds the next start until the wait", { h in
    let a = h.started()
    let b = h.started()
    h.clock.advance(1.99)
    try check(b.startCalls == 0, "a start went out beside a start in flight")
    h.clock.advance(0.02)
    try check(h.notConfirmed(a) && b.startCalls == 1, "the bounded wait did not free the next start")
  }),
  ("a failed start still holds the next start", { h in
    let a = h.started()
    let b = h.started()
    a.answerStart(-3802)
    try check(a.stopCalls == 1 && b.startCalls == 0, "a failed start did not hold the next one until its stop answered")
    a.answerStop(notRunning)
    try check(b.startCalls == 1, "the next start did not follow the accepted stop")
  }),
  ("two stopping streams hold the third", { h in
    let a = h.running()
    let b = h.started()
    b.answerStart(nil)
    let c = h.started()
    try check(a.stopCalls == 1 && b.stopCalls == 1, "the earlier streams were not both stopped")
    try check(c.startCalls == 0, "a third session started beside two ending ones")
    b.answerStop(nil)
    try check(c.startCalls == 1 && !c.overlapped, "the third did not start once one ending stream was left")
  }),
  ("late stop of an overlapped stream", { h in
    let a = h.running()
    let b = h.running()
    for _ in 0..<3 {
      a.answerStop(notRunning)
      h.clock.advance(0.15)
    }
    try check(h.notConfirmed(a), "the overlapped stream was not reported as not confirmed")
    try check(h.owner.isLive(b.key) && !h.owner.isLive(a.key), "the next stream lost its frames")
    h.clock.advance(2)
    try check(a.stopCalls == 4, "the unconfirmed stream was not stopped again on its schedule")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && h.report(a)?.late == true && h.owner.isLive(b.key),
              "the late stop did not end the overlapped stream")
  }),
  ("resolved early not running is counted apart", { h in
    let a = h.started()
    h.end(a)
    h.clock.advance(1)
    try check(a.stopCalls == 1 && a.stopsDuringStart == 1, "no grace stop during the start")
    a.answerStop(notRunning)
    a.answerStart(nil)
    try check(a.stopCalls == 2, "the start's answer did not send the stop again")
    a.answerStop(nil)
    let report = h.report(a)
    try check(report?.outcome == .stopped && report?.stopErrors == [notRunning] && report?.earlyNotRunning == 1,
              "the resolved early stop was not counted apart (\(String(describing: report)))")
    let b = h.running()
    h.end(b)
    for _ in 0..<3 {
      b.answerStop(notRunning)
      h.clock.advance(0.15)
    }
    try check(h.notConfirmed(b) && h.report(b)?.earlyNotRunning == 0, "a running stream's refusals were counted as early")
  }),
  // t102: a live pilot cancelled during a slow start, then the helper exited 13 ms later. The stop
  // went out mid-start (-3808), the drain gave up before the start answered, and the session the
  // start then opened outlived the helper.
  ("exit during a slow start stops it once it starts", { h in
    let a = h.started()
    h.clock.advance(0.3)
    h.owner.close(wait: CaptureExit.budget)
    h.clock.advance(1.0)
    try check(a.stopsDuringStart == 0, "a stop was spent while the start was still in flight")
    try check(h.owner.waitIdle(until: .distantPast).count == 1, "the exit drain gave up before the start settled")
    a.answerStart(nil)
    try check(a.stopCalls == 1, "the started stream was not stopped at once")
    a.answerStop(notRunning)
    h.clock.advance(0.15)
    try check(a.stopCalls == 2, "a retryable stop error was not retried within the drain")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && h.report(a)?.late == false && !a.sessionOpen,
              "the stream was not stopped inside the drain")
    try check(h.owner.waitIdle(until: .distantPast).isEmpty, "the drain still waits")
  }),
  ("cancel then exit during a slow start", { h in
    let a = h.started()
    h.end(a)
    try check(a.startedErrors.count == 1 && a.startedErrors.first != nil, "the cancelled start was not answered")
    h.clock.advance(0.013)
    h.owner.close(wait: CaptureExit.budget)
    h.clock.advance(0.9)
    try check(a.stopCalls == 0, "a stop was sent while the start was in flight")
    try check(h.owner.waitIdle(until: .distantPast).count == 1, "the exit drain gave up before the start settled")
    a.answerStart(nil)
    try check(a.stopCalls == 1 && a.stopsDuringStart == 0, "the started stream was not stopped after its start")
    for _ in 0..<3 {
      a.answerStop(notRunning)
      h.clock.advance(0.15)
    }
    try check(a.stopCalls == 4, "the drain stopped retrying a retryable error early (\(a.stopCalls) stops)")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && !a.sessionOpen && h.owner.waitIdle(until: .distantPast).isEmpty,
              "the stream outlived the drain")
  }),
  ("an exit replaces the sooner grace of a cancel", { h in
    let a = h.started()
    h.end(a)
    h.clock.advance(0.013)
    h.owner.close(wait: CaptureExit.budget)
    h.clock.advance(1.1 - 0.013)
    try check(a.stopCalls == 0, "the cancel's grace stop went out mid-start during the exit")
    a.answerStart(nil)
    try check(a.stopCalls == 1 && a.stopsDuringStart == 0, "the started stream was not stopped after its start")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && !a.sessionOpen, "the stream outlived the drain")
  }),
  ("exit during a start that never answers", { h in
    let a = h.started()
    h.owner.close(wait: CaptureExit.budget)
    h.clock.advance(CaptureExit.budget - h.lastStop - 0.01)
    try check(a.stopCalls == 0, "the last-resort stop went out while the start could still answer")
    h.clock.advance(0.02)
    try check(a.stopCalls == 1, "no last-resort stop before the exit deadline")
    try check(h.owner.waitIdle(until: .distantPast).count == 1, "the drain does not wait for the stop")
    a.answerStop(notRunning)
    h.clock.advance(h.lastStop)
    try check(h.notConfirmed(a) && h.owner.waitIdle(until: .distantPast).isEmpty, "the exit deadline did not pass")
  }),
  ("exit waits for the late start of an unconfirmed stream", { h in
    let a = h.started()
    h.end(a)
    h.clock.advance(1)
    a.answerStop(notRunning)
    h.clock.advance(1)
    try check(h.notConfirmed(a), "not reported at its deadline")
    h.owner.close(wait: CaptureExit.budget)
    try check(h.owner.waitIdle(until: .distantPast).isEmpty, "an unconfirmed stream was reported busy again")
    try check(h.streamOwner.map { owner in
      // The drain blocks until the late start answers and its stop lands, or the deadline.
      let waiting = DispatchSemaphore(value: 0)
      var left: [CaptureStreamReport]?
      DispatchQueue.global().async {
        left = owner.waitIdle(until: Date().addingTimeInterval(5))
        waiting.signal()
      }
      if waiting.wait(timeout: .now() + 0.05) == .success { return false }
      a.answerStart(nil)
      a.answerStop(nil)
      return waiting.wait(timeout: .now() + 5) == .success && left?.isEmpty == true
    } ?? false, "the drain did not wait for the late start of an unconfirmed stream")
    try check(h.outcome(a) == .stopped && h.report(a)?.late == true && !a.sessionOpen, "the late session outlived the drain")
  }),
  ("an early not running does not use up the quick stops", { h in
    let a = h.started()
    h.end(a)
    h.clock.advance(1)
    try check(a.stopsDuringStart == 1, "no grace stop during the start")
    a.answerStop(notRunning)
    h.clock.advance(0.05)
    a.answerStart(nil)
    for _ in 0..<2 {
      a.answerStop(notRunning)
      h.clock.advance(0.15)
    }
    try check(a.stopCalls == 4, "the quick stops after the start were cut short (\(a.stopCalls) stops)")
    a.answerStop(nil)
    try check(h.outcome(a) == .stopped && h.report(a)?.late == false && !a.sessionOpen,
              "the stream was not stopped inside its wait")
  }),
  ("stage timings", { h in
    guard let owner = h.streamOwner else { throw Failure(description: "the old code has no timings") }
    let a = h.running()
    let b = h.started()
    h.end(b)
    let c = h.started()
    try check(owner.timing(c.id)?.stage == "queued", "the new stream is not queued behind a start in flight")
    h.clock.advance(0.4)
    try check(abs((owner.timing(c.id)?.queued ?? 0) - 0.4) < 1e-6, "the queued time is not measured while queued")
    a.answerStop(nil)
    b.answerStart(nil)
    try check(c.startCalls == 1, "the queued stream did not start")
    h.clock.advance(0.25)
    c.answerStart(nil)
    let timing = owner.timing(c.id)
    try check(abs((timing?.queued ?? 0) - 0.4) < 1e-6 && abs((timing?.start ?? 0) - 0.25) < 1e-6
              && timing?.stage == "running", "the timings are wrong (\(String(describing: timing)))")
  }),
]

// MARK: Random interleavings

struct SplitMix {
  var state: UInt64
  mutating func next() -> UInt64 {
    state &+= 0x9E37_79B9_7F4A_7C15
    var z = state
    z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
    z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
    return z ^ (z >> 31)
  }
  mutating func below(_ n: Int) -> Int { Int(next() % UInt64(n)) }
  mutating func pick<T>(_ items: [T]) -> T? { items.isEmpty ? nil : items[below(items.count)] }
}

/// One random interleaving, then a disconnect, then answers that may never come. Every started
/// stream must receive a stop that is accepted, or be reported as not confirmed.
func interleaving(seed: UInt64, legacy: Bool) throws {
  let h = Harness(legacy: legacy)
  var rng = SplitMix(state: seed)
  let startAnswers: [Int?] = [nil, nil, -3802, -3805]
  let stopAnswers: [Int?] = [nil, nil, notRunning, -3811, -3804]
  func step(allowBegin: Bool, silent: Set<Int>) throws {
    let started = h.fakes.filter { $0.startCalls > 0 }
    switch rng.below(10) {
    case 0, 1:
      if allowBegin && h.fakes.count < 6 { h.started() }
    case 2:
      if let fake = rng.pick(h.fakes) {
        h.end(fake)
        try check(!h.owner.isLive(fake.key), "seed \(seed): stream \(fake.n) live after its end")
      }
    case 3:
      if let fake = rng.pick(started) {
        let before = fake.endedByCaller
        if h.systemStop(fake) { try check(!before, "seed \(seed): an ended stream was handed back") }
      }
    case 4, 5:
      if let fake = rng.pick(h.fakes.filter { $0.pendingStart != nil && !silent.contains($0.n) }) {
        fake.answerStart(rng.pick(startAnswers)!)
      }
    case 6, 7:
      if let fake = rng.pick(h.fakes.filter { !$0.pendingStops.isEmpty && !silent.contains($0.n) }) {
        fake.answerStop(rng.pick(stopAnswers)!)
      }
    case 8:
      h.clock.advance(Double(rng.below(31)) * 0.05)
    default:
      if allowBegin && rng.below(4) == 0 { h.owner.endAll(wait: CaptureExit.budget) }
    }
  }
  for _ in 0..<40 { try step(allowBegin: true, silent: []) }
  // The pipe closes: every stream ends with the exit budget. Some never answer again. Looks
  // already in flight may still file streams; none may start.
  h.owner.close(wait: CaptureExit.budget)
  for fake in h.fakes { try check(!h.owner.isLive(fake.key), "seed \(seed): stream \(fake.n) live after the exit") }
  let startedBefore = Set(h.fakes.filter { $0.startCalls > 0 }.map(\.n))
  let silent = Set(h.fakes.filter { _ in rng.below(5) == 0 }.map(\.n))
  for _ in 0..<40 { try step(allowBegin: true, silent: silent) }
  // Everything that is not silent now answers as a healthy system would.
  for _ in 0..<80 {
    for fake in h.fakes where !silent.contains(fake.n) {
      if fake.pendingStart != nil { fake.answerStart(nil) }
      while !fake.pendingStops.isEmpty { fake.answerStop(nil) }
    }
    h.clock.advance(0.5)
  }
  for fake in h.fakes where fake.startCalls > 0 {
    let name = "seed \(seed): stream \(fake.n)"
    try check(startedBefore.contains(fake.n), "\(name) started after the exit began")
    try check(fake.startCalls == 1, "\(name) started \(fake.startCalls) times")
    try check(fake.mostOpenStops <= 1, "\(name) had \(fake.mostOpenStops) stops in flight")
    try check(fake.startedCalls <= 1 && fake.systemReports <= 1, "\(name) answered its caller twice")
    try check(!fake.overlapped, "\(name) started before an earlier stream ended")
    try check(fake.stopCalls >= 1, "\(name) never received a stop")
    let errors = h.report(fake)?.stopErrors ?? []
    let hopeless = errors.contains { !CaptureStopCode.retryable.contains($0) } || fake.stopCalls >= 8
    switch h.outcome(fake) {
    case .stopped?: try check(!fake.sessionOpen, "\(name) reported stopped while the system still holds it")
    case .notConfirmed?:
      try check(silent.contains(fake.n) || hopeless, "\(name) gave up although every later stop would succeed "
        + "(errors \(errors), stops \(fake.stopCalls), start \(fake.startAnswered) failed \(fake.startFailed), "
        + "system \(fake.systemStopped), open \(fake.sessionOpen), pending stops \(fake.pendingStops.count))")
    default: throw Failure(description: "\(name) has no accepted stop and no report")
    }
  }
  try check(h.owner.busy == 0, "seed \(seed): still busy after every deadline")
}

// MARK: Threads

/// A stream that answers on another queue after a short delay, or inside the call. Its state is
/// behind its own lock, so the owner's lock is the only thing under test. Run under TSan.
final class ThreadedStream: CaptureStreamControl {
  static let lock = NSLock()
  nonisolated(unsafe) static var all: [ThreadedStream] = []
  /// Report ids, filled from `onReport`; an id is known only once `begin` returns.
  nonisolated(unsafe) static var unconfirmed: Set<Int> = []
  nonisolated(unsafe) static var stopped: Set<Int> = []
  /// At each start call: the other streams whose session was open, and whether each had been sent
  /// a stop after a start that answered OK.
  nonisolated(unsafe) static var openAtStart: [[(stream: ThreadedStream, stopping: Bool)]] = []
  let n: Int
  var id = 0
  var startCalls = 0
  var stopCalls = 0
  var startAnswered = false
  var sessionOpen = false
  private var seed: UInt64

  init(_ n: Int) {
    self.n = n
    seed = UInt64(n) &* 0x9E37_79B9 &+ 7
  }

  private func roll(_ below: Int) -> Int {
    var rng = SplitMix(state: seed)
    let value = rng.below(below)
    seed = rng.state
    return value
  }

  private func answer(_ work: @escaping () -> Void) {
    Self.lock.lock()
    let mode = roll(4)
    let delay = roll(3)
    Self.lock.unlock()
    if mode == 0 { work() } else {
      DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(delay), execute: work)
    }
  }

  func start(_ done: @escaping (Error?) -> Void) {
    Self.lock.lock()
    startCalls += 1
    let open = Self.all.filter { $0 !== self && $0.sessionOpen }.map { ($0, $0.stopCalls > 0) }
    if !open.isEmpty { Self.openAtStart.append(open) }
    Self.lock.unlock()
    answer { [self] in
      Self.lock.lock()
      let fails = roll(6) == 0
      startAnswered = true
      if !fails { sessionOpen = true }
      Self.lock.unlock()
      done(fails ? stopError(-3802) : nil)
    }
  }

  func stop(_ done: @escaping (Error?) -> Void) {
    Self.lock.lock()
    stopCalls += 1
    Self.lock.unlock()
    answer { [self] in
      Self.lock.lock()
      let code: Int?
      if !startAnswered { code = CaptureStopCode.notRunning }
      else if roll(5) == 0 { code = CaptureStopCode.internalError }
      else { code = nil; sessionOpen = false }
      Self.lock.unlock()
      done(code.map(stopError))
    }
  }
}

/// Several threads begin and end streams against one owner on real queues, then an exit closes it.
func threaded() throws {
  var limits = CaptureStreamOwner.Limits()
  limits.stopWait = 0.05
  limits.startGrace = 0.02
  limits.retryDelay = 0.002
  limits.abandonedRetryDelay = 0.01
  let owner = CaptureStreamOwner(clock: SystemCaptureStreamClock(), limits: limits)
  owner.onReport = { report in
    ThreadedStream.lock.lock()
    if case .notConfirmed = report.outcome { ThreadedStream.unconfirmed.insert(report.id) }
    if report.outcome == .stopped { ThreadedStream.stopped.insert(report.id) }
    ThreadedStream.lock.unlock()
  }
  let group = DispatchGroup()
  for thread in 0..<4 {
    DispatchQueue.global().async(group: group) {
      for step in 0..<60 {
        let fake = ThreadedStream(thread * 1000 + step)
        ThreadedStream.lock.lock()
        ThreadedStream.all.append(fake)
        ThreadedStream.lock.unlock()
        // The owner may answer inside begin, before the id is known.
        let id = owner.begin(fake) { _ in }
        ThreadedStream.lock.lock()
        fake.id = id
        ThreadedStream.lock.unlock()
        if step % 3 == 0 { _ = owner.systemStopped(fake.identity, error: stopError(-3821)) }
        if step % 2 == 0 { owner.end(fake.identity) }
        _ = owner.isLive(fake.identity)
      }
    }
  }
  group.wait()
  owner.close(wait: 0.2)
  _ = owner.waitIdle(until: Date().addingTimeInterval(2))
  // Late stops of unconfirmed streams run on their own schedule; give them a bounded moment.
  let until = Date().addingTimeInterval(3)
  while Date() < until {
    ThreadedStream.lock.lock()
    let open = ThreadedStream.all.contains { $0.sessionOpen && $0.stopCalls < 8 }
    ThreadedStream.lock.unlock()
    if !open { break }
    Thread.sleep(forTimeInterval: 0.005)
  }
  ThreadedStream.lock.lock()
  defer { ThreadedStream.lock.unlock() }
  // Beside streams the owner gave up waiting for, a start may go out. Otherwise only beside one
  // session that was already sent its stop.
  let overlaps = ThreadedStream.openAtStart.filter { open in
    let held = open.filter { !ThreadedStream.unconfirmed.contains($0.stream.id) }
    return open.count > 2 || held.count > 1 || held.contains { !$0.stopping }
  }
  try check(overlaps.isEmpty, "\(overlaps.count) starts overlapped a running stream, two ending ones or two open ones")
  for fake in ThreadedStream.all {
    try check(fake.startCalls <= 1, "stream \(fake.n) started \(fake.startCalls) times")
    if ThreadedStream.stopped.contains(fake.id) {
      try check(!fake.sessionOpen, "stream \(fake.n) reported stopped while running")
    }
    try check(!fake.sessionOpen || fake.stopCalls >= 8, "stream \(fake.n) left running after \(fake.stopCalls) stops")
  }
  try check(owner.busy == 0, "still busy after the exit")
}

// MARK: Wiring

/// The helper's use of the owner, read from its source: reverting any of these leaves the fakes green.
func wiring(_ dir: String) throws {
  func read(_ name: String) throws -> String {
    guard let text = try? String(contentsOfFile: "\(dir)/\(name)", encoding: .utf8) else {
      throw Failure(description: "cannot read \(name)")
    }
    return text
  }
  func body(_ text: String, _ signature: String) throws -> String {
    guard let start = text.range(of: signature) else { throw Failure(description: "missing \(signature)") }
    let rest = text[start.upperBound...]
    let end = rest.range(of: "\n  }\n") ?? rest.range(of: "\n  }")!
    return String(rest[..<end.lowerBound])
  }
  let capture = try read("LiveCapture.swift")
  let agent = try read("LiveAgent.swift")
  let elements = try read("LiveElements.swift")
  let streams = try read("LiveCaptureStreams.swift")
  for (name, text) in [("LiveCapture.swift", capture), ("LiveAgent.swift", agent)] {
    try check(!text.contains(".stopCapture(") && !text.contains(".startCapture("),
              "\(name) starts or stops a stream past the owner")
  }
  try check(!streams.contains("completionHandler: nil"), "a stop or start drops its answer")
  try check(try body(capture, "private func stopStream() {").contains("streams.end("), "stopStream does not end through the owner")
  try check(try body(capture, "didStopWithError error: Error) {").contains("streams.systemStopped("),
            "the delegate stop does not go through the owner")
  try check(try body(capture, "didOutputSampleBuffer sampleBuffer").contains("streams.isLive("),
            "frames of an ending stream are not dropped")
  try check(capture.contains("streams.begin("), "streams do not start through the owner")
  let exits = agent.components(separatedBy: "_exit(").count - 1
  try check(exits == 2 && agent.contains("_exit(2)") && agent.contains("_exit(3)"),
            "LiveAgent.swift exits without the capture drain (\(exits) _exit calls)")
  let emergency = try body(agent, "static func emergencyExit(")
  guard let send = emergency.range(of: "channel.send("), let begin = emergency.range(of: "CaptureExit.begin("),
        emergency.contains("CaptureExit.exit(") else {
    throw Failure(description: "emergencyExit does not drain capture")
  }
  try check(send.lowerBound < begin.lowerBound, "the stop event waits on capture")
  // A browser switched to full accessibility is switched back on a signal or a closed pipe too,
  // after input is released and while capture stops, bounded inside the capture budget.
  guard let restore = emergency.range(of: "AgentWebAccess.restoreSwitched()"),
        let exit = emergency.range(of: "CaptureExit.exit(") else {
    throw Failure(description: "emergencyExit leaves a browser's accessibility switch on")
  }
  try check(begin.lowerBound < restore.lowerBound && restore.lowerBound < exit.lowerBound
              && emergency.contains("restored.wait(timeout:"),
            "the browser restore runs before capture stops or is not bounded")
  let webAccess = try body(elements, "static func restoreSwitched() {")
  try check(webAccess.contains("AXUIElementSetMessagingTimeout("), "a hung browser can hold the exit")
  for line in agent.split(separator: "\n") where line.contains("CaptureExit.exit(") {
    try check(!line.contains("DispatchQueue.main"), "the capture drain runs on the main queue")
  }
  // t102: a cancel during the start ends it through the capture, answers it cancelled and keeps
  // the permission refusal for real permission failures only.
  let cancel = try body(agent, "private func cancel(_ id: Int) {")
  try check(cancel.contains("cancelStart(before: id)"), "a cancel leaves a start in flight running")
  let cancelStart = try body(agent, "private func cancelStart(before id: Int) {")
  try check(!cancelStart.contains("takeover.stop()"), "a cancelled start disables the tap and can end the helper as tap_lost")
  try check(cancelStart.contains("capture.invalidate()") && !cancelStart.contains("capture.stop()")
            && cancelStart.contains("fail(start, \"start\", \"cancelled\")"),
            "a cancelled start does not end its capture, stops capture for good, or is not answered cancelled")
  let prepare = try body(agent, "private func prepareStart(")
  try check(prepare.contains("AgentRules.startStep(") && prepare.contains("self.startingID == id"),
            "a start's preparation ignores the stop latch or answers a start that was already answered")
  // t85: the soak opens no stream with Persi or a protected app in front, and its verdict counts a
  // resolved early "not running" apart from a failed stop.
  let soak = try read("tests/CaptureSoak.swift")
  let look = try body(soak, "  func look() {")
  guard let persi = look.range(of: "record(\"persi_front\""), let denied = look.range(of: "record(\"denied_front\""),
        let attempt = look.range(of: "attempt(") else {
    throw Failure(description: "the soak's look does not skip Persi or a protected app in front")
  }
  try check(persi.lowerBound < attempt.lowerBound && denied.lowerBound < attempt.lowerBound,
            "the soak opens a stream before it checks the front app")
  let verdict = try body(soak, "static func verdict(")
  try check(verdict.contains("earlyNotRunning") && soak.contains("exit(looksOK && verdict.ok"),
            "the soak's verdict does not count a resolved early not running apart")
  let observed = try body(agent, "private func observed(")
  try check(observed.contains("AgentObserveRetry.permanent("),
            "the helper retries a front that no filter includes")
  try check(observed.contains("[\"withheld\": excluded ?? \"no_frame\"]"),
            "the helper answers a front no filter includes without its reason")
}

// MARK: Run

@main
struct StreamsTests {
  static func main() {
    if CommandLine.arguments.contains("--threads") {
      do { try threaded() } catch {
        print("FAIL threads: \(error)")
        exit(1)
      }
      print("threads: \(ThreadedStream.all.count) streams on 4 threads, answers on other queues, pass")
      return
    }
    let evidence = CommandLine.arguments.contains("--evidence")
    var failed = false
    precondition(SCStreamError.Code.attemptToStopStreamState.rawValue == CaptureStopCode.notRunning)
    precondition(SCStreamError.Code.internalError.rawValue == CaptureStopCode.internalError)
    precondition(SCStreamError.Code.failedApplicationConnectionInvalid.rawValue == -3804)
    // Every exit path shares the first deadline.
    let exitOwner = CaptureStreamOwner(clock: FakeClock())
    let first = CaptureExit.begin(owner: exitOwner, now: Date(timeIntervalSince1970: 100))
    let second = CaptureExit.begin(owner: exitOwner, now: Date(timeIntervalSince1970: 200))
    precondition(first == second && first == Date(timeIntervalSince1970: 100 + CaptureExit.budget))

    var legacyFailed = 0
    for scenario in scenarios {
      var results: [String] = []
      for legacy in [false, true] {
        do {
          try scenario.body(Harness(legacy: legacy))
          results.append("pass")
          if legacy { print("old code passes: \(scenario.name)") }
        } catch {
          results.append("FAIL (\(error))")
          if legacy { legacyFailed += 1 } else { failed = true; print("FAIL \(scenario.name): \(error)") }
        }
      }
      if evidence { print("\(scenario.name) | owner \(results[0]) | old code \(results[1])") }
    }

    var ownerRandom = 0
    var legacyRandom = 0
    var firstLegacy: String?
    for seed in UInt64(1)...1000 {
      do { try interleaving(seed: seed, legacy: false) } catch {
        ownerRandom += 1
        if ownerRandom <= 5 { print("FAIL random: \(error)") }
      }
      do { try interleaving(seed: seed, legacy: true) } catch {
        legacyRandom += 1
        if firstLegacy == nil { firstLegacy = "\(error)" }
      }
    }
    print("random interleavings: owner \(1000 - ownerRandom) of 1000 pass; old code \(1000 - legacyRandom) of 1000 pass")
    if evidence, let firstLegacy { print("first old code failure: \(firstLegacy)") }
    print("scenarios: owner \(failed ? "FAILED" : "all \(scenarios.count) pass"); "
      + "old code fails \(legacyFailed) of \(scenarios.count)")
    precondition(CaptureStreamOwner.shared.onReport != nil, "the shared owner does not log its reports")
    do {
      try threaded()
      print("threads: \(ThreadedStream.all.count) streams on 4 threads, answers on other queues, pass")
    } catch {
      failed = true
      print("FAIL threads: \(error)")
    }
    if let index = CommandLine.arguments.firstIndex(of: "--sources"), index + 1 < CommandLine.arguments.count {
      do {
        try wiring(CommandLine.arguments[index + 1])
        print("wiring: pass")
      } catch {
        failed = true
        print("FAIL wiring: \(error)")
      }
    }
    if failed || ownerRandom > 0 || legacyRandom == 0 || legacyFailed == 0 { exit(1) }
  }
}
