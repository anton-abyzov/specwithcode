import AppKit
import Carbon.HIToolbox
import Darwin

/// Opt-in capture soak (`check.sh capture-soak [looks]`). It takes looks the way `observe` does,
/// with the same exclusions, admission and checks, on the Mac as it is now. It shows no window,
/// never activates, posts no input and keeps frames in memory only. It prints counts, reasons and
/// timings: never a title, an app name or a pixel.
///
/// It runs only with PERSI_CAPTURE_SOAK=1, takes at most `maxLooks` looks and `maxSeconds`, and
/// streams go through `CaptureStreamOwner` as in the helper. Before it exits it waits for every
/// stop; a stop error or a stop that was not confirmed fails the run. A "not running" answer to a
/// stop sent during the start, on a stream that then stopped, is resolved and counted apart.
///
/// A look with Persi or a protected app in front opens no stream: the helper withholds there and
/// yields. It is recorded as `persi_front` or `denied_front`, and the rate counts only looks with
/// an ordinary app in front. PERSI_CAPTURE_SERIAL=1 makes a new stream also wait for the old
/// stream's stop answer, as before t85, to compare both.
@main
struct CaptureSoak {
  static let maxLooks = 600
  static let maxSeconds: TimeInterval = 300

  static func main() {
    guard ProcessInfo.processInfo.environment["PERSI_CAPTURE_SOAK"] == "1" else {
      print("capture-soak reads this Mac's screen. Set PERSI_CAPTURE_SOAK=1 to run it. Nothing was captured.")
      exit(2)
    }
    let arguments = CommandLine.arguments.dropFirst()
    let looks = min(max(arguments.first.flatMap { Int($0) } ?? 60, 1), maxLooks)
    let churn = arguments.contains("--churn")
    guard CGPreflightScreenCaptureAccess() else {
      // Never ask: a request would show a system prompt.
      print("capture-soak: this process has no Screen Recording permission. Nothing was captured.")
      exit(3)
    }
    guard #available(macOS 14, *) else { exit(2) }
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    MainActor.assumeIsolated {
      let soak = Soak(looks: looks, churn: churn)
      soak.start()
      withExtendedLifetime(soak) { app.run() }
    }
  }
}

@available(macOS 14, *)
@MainActor
final class Soak {
  let looks: Int
  let capture = LiveCapture()
  let owner: CaptureStreamOwner
  var done = 0
  var reasons: [String: Int] = [:]
  var fronts: [String: Int] = [:]
  var latencies: [Double] = []
  var attempts: [Int] = []
  var launchInvalidations = 0
  var gaps: [Double] = [0.3, 1, 2.5, 4]
  /// `--churn`: every 0.4 s a made-up Persi helper "starts" or "quits", as on a Mac running two
  /// Persi apps. Only the events and the running-set reading are simulated; no process starts.
  let churn: Bool
  var helperRunning = false
  static let helperPid: pid_t = 999_983

  init(looks: Int, churn: Bool) {
    self.looks = looks
    self.churn = churn
    if ProcessInfo.processInfo.environment["PERSI_CAPTURE_SERIAL"] == "1" {
      var limits = CaptureStreamOwner.Limits()
      limits.overlapStopping = false
      owner = CaptureStreamOwner(clock: SystemCaptureStreamClock(), limits: limits)
      capture.streams = owner
    } else {
      owner = CaptureStreamOwner.shared
    }
  }

  var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
  var signals: [DispatchSourceSignal] = []
  var finished = false
  /// Every stream's last report by id; the owner keeps only its newest 64. Filled off the main queue.
  let tallyLock = NSLock()
  nonisolated(unsafe) var tally: [Int: CaptureStreamReport] = [:]

  func start() {
    owner.onReport = { [weak self] report in
      guard let self else { return }
      self.tallyLock.lock()
      self.tally[report.id] = report
      self.tallyLock.unlock()
    }
    // Interrupted or out of time: stop and wait for the streams all the same, and fail.
    for number in [SIGINT, SIGTERM, SIGHUP] {
      signal(number, SIG_IGN)
      let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
      source.setEventHandler { [weak self] in MainActor.assumeIsolated { self?.finish(cut: "interrupted") } }
      source.resume()
      signals.append(source)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + CaptureSoak.maxSeconds) { [weak self] in
      MainActor.assumeIsolated { self?.finish(cut: "time_cap") }
    }
    // As the agent: a frame is kept only while capture is not withheld. Persi in front is
    // counted but not withheld here, so the soak measures capture itself.
    capture.admits = {
      let bundle = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
      return !IsSecureEventInputEnabled() && !(AgentPolicy.isDenied(bundle) && !AgentPolicy.isPersi(bundle))
    }
    let center = NSWorkspace.shared.notificationCenter
    for name in [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didTerminateApplicationNotification] {
      center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
        let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
        let launched = name == NSWorkspace.didLaunchApplicationNotification
        MainActor.assumeIsolated {
          guard let self, let app else { return }
          if self.capture.affects(pid: app.processIdentifier, bundle: app.bundleIdentifier,
                                  url: AgentExclusions.location(bundle: app.bundleURL,
                                                                executable: app.executableURL?.path),
                                  launched: launched) {
            self.launchInvalidations += 1
            self.capture.invalidate()
          }
        }
      }
    }
    if churn {
      capture.exclusionsNow = { [weak self] in
        let base = AgentExclusions.current()
        guard let self, self.helperRunning else { return base }
        return AgentExclusions(pids: base.pids.union([Self.helperPid]), hostRoot: base.hostRoot,
                               deniedRoots: base.deniedRoots)
      }
      Timer.scheduledTimer(withTimeInterval: 0.4, repeats: true) { [weak self] _ in
        MainActor.assumeIsolated { self?.toggleHelper() }
      }
    }
    next()
  }

  func toggleHelper() {
    helperRunning.toggle()
    let url = URL(fileURLWithPath: "/Applications/Persi.app/Contents/Frameworks/Persi Helper (Renderer).app")
    if capture.affects(pid: Self.helperPid, bundle: "com.specweave.studio.helper.renderer", url: url,
                       launched: helperRunning) {
      launchInvalidations += 1
      capture.invalidate()
    }
  }

  func next() {
    guard done < looks else { return finish() }
    let gap = gaps[done % gaps.count]
    DispatchQueue.main.asyncAfter(deadline: .now() + gap) { [weak self] in self?.look() }
  }

  /// A look answered twice would mean a capture callback ran twice; count it, never record it.
  var answered = Set<TimeInterval>()
  var doubled = 0

  func record(_ reason: String, started: TimeInterval, tries: Int) {
    guard answered.insert(started).inserted else {
      doubled += 1
      return
    }
    reasons[reason, default: 0] += 1
    latencies.append((now - started) * 1000)
    attempts.append(tries)
    done += 1
    next()
  }

  func look() {
    let started = now
    let bundle = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? ""
    let kind = AgentPolicy.isPersi(bundle) ? "persi" : AgentPolicy.isDenied(bundle) ? "denied" : "other"
    fronts[kind, default: 0] += 1
    // As the helper: never a stream with Persi or a protected app in front.
    if kind == "persi" { return record("persi_front", started: started, tries: 0) }
    if kind == "denied" { return record("denied_front", started: started, tries: 0) }
    if IsSecureEventInputEnabled() { return record("secure_input", started: started, tries: 0) }
    let deadline = AgentObserveRetry.deadline(started: started, now: now)
    attempt(started: started, deadline: deadline, tries: 1)
  }

  /// One try as `observe` takes it: a frame, then the same checks before and after the AX read
  /// and the encode. A transient miss tries again with a fresh stream while time remains.
  func attempt(started: TimeInterval, deadline: TimeInterval, tries: Int) {
    let retry: (String) -> Void = { [weak self] reason in
      guard let self else { return }
      if AgentObserveRetry.again(now: self.now, deadline: deadline) {
        // As `observe`: out of the capture callbacks first.
        DispatchQueue.main.async {
          self.capture.invalidate()
          self.attempt(started: started, deadline: deadline, tries: tries + 1)
        }
      } else {
        self.record(reason, started: started, tries: tries)
      }
    }
    guard let display = Self.display() else { return record("no_display", started: started, tries: tries) }
    capture.exclusions = AgentExclusions.current()
    capture.prepare(display: display, within: AgentObserveRetry.prepareWithin(now: now, deadline: deadline)) {
      [weak self] ok in
      guard let self else { return }
      guard ok else { return retry("prepare_failed") }
      self.capture.latest(for: display.displayID, wait: AgentObserveRetry.frameWait(now: self.now, deadline: deadline)) {
        frame in
        guard let frame else { return retry("no_admitted_frame") }
        guard let front = NSWorkspace.shared.frontmostApplication, frame.view?.pid == front.processIdentifier else {
          return retry("front_changed")
        }
        guard self.capture.currentFrame(frame) else { return retry("frame_not_current") }
        guard self.capture.filterStillValid() else { return retry("filter_changed") }
        guard self.capture.includes(front.processIdentifier) else {
          // Persi or a protected app came forward during the look: a rebuild misses it again.
          if AgentObserveRetry.permanent(frontExcluded: LiveCapture.frontExcluded(front, wanted: self.capture.exclusions),
                                         reason: "front_not_included") {
            return self.record("front_excluded", started: started, tries: tries)
          }
          return retry("front_not_included")
        }
        let pid = front.processIdentifier
        let map = frame.map
        DispatchQueue.global(qos: .userInitiated).async {
          let snapshot = LiveElements.snapshot(pid: pid, map: map, elements: false, budget: 0.45)
          let jpeg = LiveCapture.encode(frame.image, budget: AgentWire.maxFrameBase64 - 16 * 1024)
          DispatchQueue.main.async {
            guard self.capture.filterStillValid(), self.capture.currentFrame(frame) else {
              return retry("late_not_current")
            }
            guard frame.view?.matches(pid: pid, window: snapshot.window?.id) == true else {
              return retry("late_window_mismatch")
            }
            guard Self.display()?.displayID == map.displayID else {
              return retry("late_display_changed")
            }
            guard jpeg != nil else { return self.record("too_large", started: started, tries: tries) }
            self.record("ok", started: started, tries: tries)
          }
        }
      }
    }
  }

  /// The stop verdict: every stop error fails the run except a resolved early "not running"; so
  /// does any stream not confirmed or still ending. Pure.
  nonisolated static func verdict(reports: [CaptureStreamReport], pending: [CaptureStreamReport])
    -> (ok: Bool, failingErrors: Int) {
    let failing = reports.reduce(0) { $0 + max(0, $1.stopErrors.count - $1.earlyNotRunning) }
      + pending.reduce(0) { $0 + $1.stopErrors.count }
    let unconfirmed = pending.count + reports.filter {
      if case .notConfirmed = $0.outcome { return !$0.late }
      return false
    }.count
    return (failing == 0 && unconfirmed == 0, failing)
  }

  /// The display `observe` picks: the front window's, else the pointer's.
  static func display() -> AgentDisplayMap? {
    let pointer = AgentDisplays.underPointer()
    guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier else { return pointer }
    return AgentDisplays.choose(pointer: pointer, displays: NSScreen.screens.compactMap(AgentDisplays.map(screen:)),
                                window: AgentDisplays.frontWindow(pid: pid))
  }

  func finish(cut: String? = nil) {
    guard !finished else { return }
    finished = true
    capture.stop()
    let owner = self.owner
    // No look started from here on can open a stream.
    owner.close(wait: owner.limits.stopWait)
    let sorted = latencies.sorted()
    let median = sorted.isEmpty ? 0 : sorted[sorted.count / 2]
    let worst = sorted.last ?? 0
    let ok = reasons["ok", default: 0]
    let skipped = reasons["persi_front", default: 0] + reasons["denied_front", default: 0]
    let ordinary = done - skipped
    let multi = attempts.filter { $0 > 1 }.count
    var lines = [
      "looks=\(done) ordinary=\(ordinary) ok=\(ok) "
        + "rate=\(String(format: "%.1f", Double(ok) * 100 / Double(max(ordinary, 1))))% of ordinary looks "
        + "skipped persi_front=\(reasons["persi_front", default: 0]) denied_front=\(reasons["denied_front", default: 0])",
      "reasons " + reasons.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " "),
      "front " + fronts.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " "),
      "latencyMs median=\(Int(median)) worst=\(Int(worst))",
      "tries max=\(attempts.max() ?? 0) looksWithRetry=\(multi) launchInvalidations=\(launchInvalidations) "
        + "doubleAnswers=\(doubled)",
    ]
    if let cut { lines.append("capture-soak FAILED: \(cut) after \(done) of \(looks) looks") }
    let looksOK = ok == ordinary && cut == nil
    // Wait off the main queue: a stream may answer there. A drain that fails here while the
    // helper's passes would show it.
    DispatchQueue.global(qos: .userInitiated).async { [tallyLock] in
      let pending = owner.waitIdle(until: Date().addingTimeInterval(owner.limits.stopWait + 1))
      tallyLock.lock()
      let reports = Array(self.tally.values)
      tallyLock.unlock()
      let errors = reports.flatMap(\.stopErrors) + pending.flatMap(\.stopErrors)
      let early = reports.reduce(0) { $0 + $1.earlyNotRunning }
      let verdict = Soak.verdict(reports: reports, pending: pending)
      let unconfirmed = pending.count + reports.filter {
        if case .notConfirmed = $0.outcome { return !$0.late }
        return false
      }.count
      for line in lines { print(line) }
      let codes = errors.isEmpty ? "none" : errors.map(String.init).joined(separator: ",")
      print("streams ended=\(reports.count) stillEnding=\(pending.count) notConfirmed=\(unconfirmed) "
        + "stopErrors=\(codes) earlyNotRunning=\(early) failingStopErrors=\(verdict.failingErrors)")
      for report in pending { CaptureExit.log(report) }
      if !verdict.ok { print("capture-soak FAILED: a capture stop failed or was not confirmed") }
      exit(looksOK && verdict.ok ? 0 : 1)
    }
  }
}
