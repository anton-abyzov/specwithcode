import AVFoundation
import OSLog
import SwiftUI
import SWCLiveAudio
import SWCWatchCore

struct WatchLiveView: View {
  /// Starts the conversation as the view opens: one tap from Home (1719).
  var startsAtOnce = false
  @Environment(\.scenePhase) private var phase
  @State private var run = WatchLiveRun()
  @State private var started = false

  var body: some View {
    ScrollView {
      VStack(spacing: 10) {
        Image(systemName: run.listening ? "waveform" : "waveform.circle")
          .font(.largeTitle).foregroundStyle(WatchTheme.iris)
        Text(run.status).font(.body).multilineTextAlignment(.center)
        if run.busy {
          Button("End conversation", role: .destructive) { run.end(.user) }
        } else {
          Button("Start live voice") { run.start() }.buttonStyle(.borderedProminent)
        }
      }
    }
    .navigationTitle("Live with Persi")
    .task {
      guard startsAtOnce, !started else { return }
      started = true
      run.start()
    }
    .onDisappear { run.end(.leftScreen) }
    // A lowered wrist no longer ends a running conversation (1742 AC-05):
    // background audio keeps the app going. Only a start still waiting ends.
    // `.inactive` is a permission sheet, a notification or a glance away,
    // and ends nothing.
    .onChange(of: phase) { _, value in
      if value == .background { run.wentToBackground() } else if value == .active { run.cameBack() }
    }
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
  private var attempt = UUID()
  private var turn: LiveTurn?
  private var channel: WatchLiveChannel?
  private var began: ContinuousClock.Instant?
  /// The screen is off now, with the conversation still running.
  private var wentDark = false

  func start() {
    guard !busy else { return }
    let id = UUID()
    attempt = id
    busy = true
    wentDark = false
    began = .now
    status = "Connecting…"
    Self.log.info("live start")
    Task {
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
        let channel = WatchLiveChannel(exchange: WatchLiveConnection.exchange)
        let turn = LiveTurn(transport: RelayLiveTransport(channel: channel), microphone: audio, playback: audio)
        self.turn = turn
        self.channel = channel
        turn.onEnd = { [weak self] problem in
          guard let self, self.attempt == id else { return }
          self.finish(LiveEndCause(ended: problem), self.ended(problem))
        }
        _ = try await turn.start(.init(turnId: id.uuidString, locale: Locale.current.identifier, surface: .watch))
        guard attempt == id else { turn.stop(); return }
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
            finish(LiveEndCause(ended: problem), Self.message(problem, stall: channel?.stall))
          }
        } else {
          // The audio session or engine refused: say what the system said.
          finish(.unsupported, "Live audio could not start: \(error.localizedDescription)")
        }
      }
    }
  }

  /// The person, the screen or the system ended it.
  func end(_ cause: LiveEndCause = .user) {
    switch cause {
    case .audioInterrupted: finish(cause, "Another sound or a call interrupted the conversation. Start again to continue.")
    default: finish(cause, "Conversation ended.")
    }
  }

  func wentToBackground() {
    guard busy else { return }
    // Still connecting with the screen off: nothing is running to keep.
    if listening { wentDark = true } else { finish(.leftScreen, "The Watch screen turned off before live voice connected. Start again.") }
  }

  func cameBack() { wentDark = false }

  private var seconds: Int { began.map { Int((ContinuousClock.now - $0).components.seconds) } ?? 0 }

  /// What to say when a running session's last message arrived. A session
  /// that was running did reach the Mac, so these do not reuse the start's
  /// "the Mac did not answer".
  private func ended(_ problem: LiveUnavailable?) -> String {
    let stall = channel?.stall
    switch problem {
    case nil:
      // The Mac gives no reason for its 2 minute quiet window, nor for a
      // session another start replaced; this does not claim which.
      return "Persi’s Mac closed the conversation. That is usually its 2 minute quiet pause. Start again to continue."
    case .phoneUnreachable, .unreachable:
      if wentDark { return "The conversation stopped while the Watch screen was off\(Self.code(stall)). Start again to continue." }
      if stall != nil { return Self.message(.phoneUnreachable, stall: stall) }
      return problem == .unreachable
        ? "Persi’s Mac ended the conversation or went offline. Start again to continue."
        : "The Watch and your iPhone lost touch for a few seconds, so the conversation ended. Start again to continue."
    case .needsUnlock:
      return "Your iPhone locked, so the conversation ended. Unlock it, or start again to talk with it locked."
    case let problem?:
      return Self.message(problem, stall: stall)
    }
  }

  private func finish(_ cause: LiveEndCause, _ message: String) {
    guard busy else { return }
    let stall = channel?.stall.map { String(describing: $0) } ?? "none"
    Self.log.info("live ended: \(cause.rawValue, privacy: .public) after \(self.seconds, privacy: .public) s, screen off \(self.wentDark, privacy: .public), link \(stall, privacy: .public)")
    attempt = UUID()
    turn?.onEnd = nil
    if turn?.isRunning == true { turn?.stop() } else { channel?.cancel() }
    turn = nil
    channel = nil
    try? AVAudioSession.sharedInstance().setActive(false)
    listening = false
    busy = false
    began = nil
    status = message
  }

  private static func code(_ stall: WatchLiveStall?) -> String {
    if case let .link(_, code) = stall { " (WatchConnectivity error \(code))" } else { "" }
  }

  private static func message(_ problem: LiveUnavailable, stall: WatchLiveStall? = nil) -> String {
    // The Watch's own link failed: name the step, with the system's code (1742 AC-02).
    switch stall {
    case let .noReply(seconds): return "Your iPhone did not answer in \(seconds) seconds. Open Persi on it and try again."
    case .notActivated: return "The Watch’s link to your iPhone has not started. Open Persi on your iPhone and try again."
    case let .link(_, code):
      // 7007: the companion app is not reachable.
      return code == 7007
        ? "Your iPhone is out of reach (WatchConnectivity error 7007). Bring it near and open Persi."
        : "The Watch could not reach your iPhone (WatchConnectivity error \(code)). Open Persi on it and try again."
    case nil: break
    }
    return switch problem {
    case .notSetUp: "No live voice key on Persi’s Mac. Add one in Voice settings."
    case .phoneUnreachable: "Your iPhone didn’t answer. Bring it nearby and open Persi."
    case .phoneIncompatible: "Update Persi on your iPhone and Watch."
    case .spendLimit: "Your Mac’s monthly voice budget is used up."
    case .sessionLimit: "The session reached its time limit."
    // Each says what to do; built-in Talk on Home still works (1702 T-08).
    case .lockedDisabled: "Talk while locked is off on your iPhone. Unlock it, or turn it on in Persi’s voice settings."
    case .lockedOff: "Locked-phone voice is off on the Mac. Unlock your iPhone, or turn it on in Persi on the Mac."
    case .needsUnlock: "Locked voice needs renewing. Unlock your iPhone and open Persi once."
    case .phoneSuspended: "Your iPhone paused live voice in the background. Start again to continue."
    case .unreachable: "Your iPhone answered, but Persi’s Mac did not. It may be offline or out of date."
    case .unsupported: "Live audio is unavailable. Check your audio route and your Mac’s app version."
    }
  }
}
