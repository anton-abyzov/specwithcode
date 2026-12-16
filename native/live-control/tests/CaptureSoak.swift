import AppKit
import Carbon.HIToolbox
import Darwin

/// Opt-in capture soak (`check.sh capture-soak [looks]`). It takes looks the way `observe` does,
/// with the same exclusions, admission and checks, on the Mac as it is now. It shows no window,
/// never activates, posts no input and keeps frames in memory only. It prints counts, reasons and
/// timings: never a title, an app name or a pixel.
@main
struct CaptureSoak {
  static func main() {
    let arguments = CommandLine.arguments.dropFirst()
    let looks = arguments.first.flatMap { Int($0) } ?? 60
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
  }

  var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

  func start() {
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
        guard self.capture.includes(front.processIdentifier) else { return retry("front_not_included") }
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

  /// The display `observe` picks: the front window's, else the pointer's.
  static func display() -> AgentDisplayMap? {
    let pointer = AgentDisplays.underPointer()
    guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier else { return pointer }
    return AgentDisplays.choose(pointer: pointer, displays: NSScreen.screens.compactMap(AgentDisplays.map(screen:)),
                                window: AgentDisplays.frontWindow(pid: pid))
  }

  func finish() {
    capture.stop()
    let sorted = latencies.sorted()
    let median = sorted.isEmpty ? 0 : sorted[sorted.count / 2]
    let worst = sorted.last ?? 0
    let ok = reasons["ok", default: 0]
    print("looks=\(done) ok=\(ok) rate=\(String(format: "%.1f", Double(ok) * 100 / Double(max(done, 1))))%")
    print("reasons " + reasons.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " "))
    print("front " + fronts.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " "))
    print("latencyMs median=\(Int(median)) worst=\(Int(worst))")
    let multi = attempts.filter { $0 > 1 }.count
    print("tries max=\(attempts.max() ?? 0) looksWithRetry=\(multi) launchInvalidations=\(launchInvalidations) "
      + "doubleAnswers=\(doubled)")
    exit(ok == done ? 0 : 1)
  }
}
