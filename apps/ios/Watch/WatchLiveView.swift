import AVFoundation
import OSLog
import SwiftUI
import SWCLiveAudio
import SWCWatchCore

struct WatchLiveView: View {
  /// Starts the conversation as the view opens: one tap from Home (1719).
  var startsAtOnce = false
  @Environment(\.scenePhase) private var phase
  @Environment(\.isLuminanceReduced) private var dimmed
  @State private var run = WatchLiveRun()
  @State private var started = false

  var body: some View {
    ScrollView {
      VStack(spacing: 10) {
        Image(systemName: run.listening ? "waveform" : "waveform.circle")
          .font(.largeTitle).foregroundStyle(WatchTheme.iris)
        Text(run.status).font(.body).multilineTextAlignment(.center)
        if run.busy {
          // Stops Persi's answer and keeps listening (1886 AC-03).
          if run.listening {
            Button("Interrupt") { run.interrupt() }.buttonStyle(.borderedProminent)
          }
          Button("End conversation", role: .destructive) { run.end(.user) }
        } else {
          Button("Start live voice") {
            run.sceneChanged(phase, dimmed: dimmed)
            started = true
            _ = run.start(explicit: true)
          }.buttonStyle(.borderedProminent)
        }
      }
    }
    .navigationTitle("Live with Persi")
    .task {
      run.sceneChanged(phase, dimmed: dimmed)
      guard startsAtOnce, !started else { return }
      if run.start() { started = true }
    }
    .onDisappear { run.end(.leftScreen) }
    // Audio can keep running after the companion stops accepting messages.
    .onChange(of: phase, initial: true) { _, value in
      run.sceneChanged(value, dimmed: dimmed)
      if startsAtOnce, !started, value == .active, run.start() { started = true }
    }
    .onChange(of: dimmed) { _, value in run.sceneChanged(phase, dimmed: value) }
    // The system posts this on its own thread; the closure runs on the main actor.
    .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification).receive(on: DispatchQueue.main)) { note in
      // Only an interruption that begins ends it, not the note that one is over.
      let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      guard raw == AVAudioSession.InterruptionType.began.rawValue, run.busy else { return }
      run.end(.audioInterrupted)
    }
  }
}

@MainActor @Observable
private final class WatchLiveRun {
  private static let log = Logger(subsystem: "com.specwithcode.live", category: "watch")
  var status = "Talk through OpenAI using your Mac’s voice budget."
  var busy = false
  var listening = false
  var trace: WatchTraceRecorder?
  private var attempt = UUID()
  private var turn: LiveTurn?
  private var channel: WatchLiveChannel?
  private var began: ContinuousClock.Instant?
  /// The screen is off now, with the conversation still running.
  private var wentDark = false

  private var active = true
  private var dimmed = false
  private var lastScene: (ScenePhase, Bool)?
  private var pausedInBackground = false

  @discardableResult
  func start(explicit: Bool = false) -> Bool {
    guard (active || explicit), !busy else { return false }
    let id = UUID()
    attempt = id
    let trace = WatchTraceRecorder(check: false)
    self.trace = trace
    busy = true
    wentDark = false
    pausedInBackground = false
    began = .now
    status = "Connecting…"
    Self.log.info("live start")
    Task { [self] in
      let allowed = await AVAudioApplication.requestRecordPermission()
      guard attempt == id else { return }
      guard allowed else { return finish(.unsupported, "Allow microphone access for Persi on your Watch.") }
      do {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat)
        try session.setActive(true)
        let audio = EngineLiveAudio()
        audio.onStopped = { [weak self] what in
          guard let self, self.attempt == id else { return }
          self.finish(.audioInterrupted, "\(what) Start again to continue.")
        }
        let connection = WatchLiveConnection()
        let channel = WatchLiveChannel { try await connection.exchange($0) }
        WatchLiveConnection.active = channel
        channel.record = trace.add
        channel.sceneChanged(active: active, dimmed: dimmed)
        channel.onRecoveryChange = { [weak self, weak audio] recovering in
          guard let self, self.attempt == id, self.busy else { return }
          if recovering {
            self.listening = false
            self.turn?.pauseForLink()
            self.showPause()
          } else {
            do { try self.turn?.resumeAfterLink() } catch { return }
            guard self.attempt == id else { return }
            self.turn?.allowLevelInterrupt = Self.levelInterrupt(echoCancelled: audio?.echoCancelled == true)
            self.pausedInBackground = false
            self.listening = true
            self.status = "Listening again. Repeat anything missed."
          }
          Self.log.notice("live reconnecting: \(recovering, privacy: .public) after \(self.seconds, privacy: .public) s")
        }
        let playback = WatchBufferedPlayback(audio)
        playback.record = trace.add
        let turn = LiveTurn(transport: RelayLiveTransport(channel: channel), microphone: audio, playback: playback)
        turn.onInterrupt = { local in trace.add(local ? .localInterrupt : .serviceInterrupt, 1) }
        self.turn = turn
        self.channel = channel
        turn.onEnd = { [weak self] problem in
          guard let self, self.attempt == id else { return }
          self.finish(self.channel?.endedWristDown == true ? .wristDownQuiet : LiveEndCause(ended: problem), self.ended(problem))
        }
        // A start answered after the person left must not open the microphone:
        // the engine would activate the audio session again with nobody to end it.
        _ = try await turn.start(.init(turnId: id.uuidString, locale: Locale.current.identifier, surface: .watch), canCapture: { self.attempt == id })
        guard attempt == id else { turn.stop(); return }
        // The Watch speaker sits beside its microphone: even with echo
        // cancellation its own answer reads as speech and cut itself off on a
        // real wrist (1886). Level interrupts need headphones; the Interrupt
        // button and the computer hearing speech stay available.
        turn.allowLevelInterrupt = Self.levelInterrupt(echoCancelled: audio.echoCancelled)
        trace.add(.processing, audio.echoCancelled ? 1 : 0)
        trace.add(.route, session.currentRoute.outputs.first?.portType == .builtInSpeaker ? 1 : 0)
        listening = true
        status = "Listening. Speak anytime, even while Persi answers."
        Self.log.info("live listening after \(self.seconds, privacy: .public) s")
      } catch {
        guard attempt == id else { return }
        if let problem = error as? LiveUnavailable {
          if problem == .unsupported, let system = turn?.microphoneError {
            // The Watch's own microphone or audio engine refused, not the Mac.
            // Our own refusal (no input route, no converter) has no system text worth showing.
            let detail = system is LiveUnavailable ? ". Start again." : ": \(system.localizedDescription)"
            finish(.unsupported, "The Watch’s microphone could not start\(detail)")
          } else {
            finish(LiveEndCause(ended: problem), WatchLiveCopy.message(problem, stall: channel?.stall))
          }
        } else {
          // The audio session or engine refused: say what the system said.
          finish(.unsupported, "Live audio could not start: \(error.localizedDescription)")
        }
      }
    }
    return true
  }

  /// The person tapped to stop Persi's answer; the conversation goes on.
  func interrupt() {
    guard busy, listening else { return }
    turn?.interrupt()
    Haptics.play(.heard)
    status = "Listening. Go ahead."
  }

  /// The person, the screen or the system ended it.
  func end(_ cause: LiveEndCause = .user) {
    switch cause {
    case .audioInterrupted: finish(cause, "Another sound or a call interrupted the conversation. Start again to continue.")
    default: finish(cause, "Conversation ended.")
    }
  }

  private func showPause() {
    if !active, !pausedInBackground {
      pausedInBackground = true
      Haptics.play(.needsYou)
    }
    status = active ? "Reconnecting. Microphone paused." : "Raise your wrist to continue. Microphone paused."
  }

  private static func levelInterrupt(echoCancelled: Bool) -> Bool {
    echoCancelled && AVAudioSession.sharedInstance().currentRoute.outputs.first?.portType != .builtInSpeaker
  }

  func sceneChanged(_ phase: ScenePhase, dimmed: Bool) {
    // A dimmed screen is not a lowered wrist for link recovery: talking into
    // the Watch tilts it and dims the display, so only scenePhase pauses
    // recovery probes. Dimming still starts quiet-call battery conservation
    // (3-minute quiet cutoff and slower idle polling) in WatchLiveChannel (1907).
    let changed = lastScene?.0 != phase || lastScene?.1 != dimmed
    lastScene = (phase, dimmed)
    active = phase == .active
    self.dimmed = dimmed
    if changed { trace?.add(.scene, active ? 1 : phase == .background ? 0 : 2) }
    channel?.sceneChanged(active: active, dimmed: dimmed)
    guard busy else { return }
    if phase == .background, turn?.isRunning != true {
      finish(.leftScreen, "The Watch screen turned off before live voice connected. Start again.")
      return
    }
    if turn?.isRunning == true, !listening { showPause() }
    if active { wentDark = false } else if phase == .background { wentDark = true }
  }

  private var seconds: Int { began.map { Int((ContinuousClock.now - $0).components.seconds) } ?? 0 }

  /// What to say when a running session's last message arrived (`WatchLiveCopy`).
  private func ended(_ problem: LiveUnavailable?) -> String {
    if channel?.endedWristDown == true {
      return "Nothing was said for 3 minutes with your wrist down, so Persi closed the conversation to save battery. Start again to continue."
    }
    if pausedInBackground, problem == .phoneUnreachable {
      return "The iPhone link dropped while the Watch was inactive. Start again with the screen awake."
    }
    return WatchLiveCopy.ended(problem, stall: channel?.stall, wentDark: wentDark)
  }

  private func finish(_ cause: LiveEndCause, _ message: String) {
    guard busy else { return }
    let stall = channel?.stall.map { String(describing: $0) } ?? "none"
    Self.log.info("live ended: \(cause.rawValue, privacy: .public) after \(self.seconds, privacy: .public) s, screen off \(self.wentDark, privacy: .public), link \(stall, privacy: .public)")
    attempt = UUID()
    turn?.onEnd = nil
    if turn?.isRunning == true { turn?.stop() } else { channel?.cancel() }
    turn = nil
    if WatchLiveConnection.active === channel { WatchLiveConnection.active = nil }
    channel = nil
    trace?.finish()
    trace = nil
    try? AVAudioSession.sharedInstance().setActive(false)
    listening = false
    busy = false
    began = nil
    status = message
  }
}
