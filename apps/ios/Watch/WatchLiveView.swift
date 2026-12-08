import AVFoundation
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
          Button("End conversation", role: .destructive) { run.end() }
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
    .onDisappear { run.end() }
    .onChange(of: phase) { _, value in if value == .background { run.end() } }
    .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in
      if run.busy { run.end("Audio was interrupted.") }
    }
  }
}

@MainActor @Observable
private final class WatchLiveRun {
  var status = "Talk through OpenAI using your Mac’s voice budget."
  var busy = false
  var listening = false
  private var attempt = UUID()
  private var turn: LiveTurn?
  private var channel: WatchLiveChannel?

  func start() {
    guard !busy else { return }
    let id = UUID()
    attempt = id
    busy = true
    status = "Connecting…"
    Task {
      let allowed = await AVAudioApplication.requestRecordPermission()
      guard attempt == id else { return }
      guard allowed else { return end("Allow microphone access for SpecWithCode on your Watch.") }
      do {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat)
        try session.setActive(true)
        let audio = EngineLiveAudio()
        let channel = WatchLiveChannel(exchange: WatchLiveConnection.exchange)
        let turn = LiveTurn(transport: RelayLiveTransport(channel: channel), microphone: audio, playback: audio)
        self.turn = turn
        self.channel = channel
        turn.onEnd = { [weak self] problem in
          guard self?.attempt == id else { return }
          self?.end(problem.map(Self.message) ?? "Conversation ended.")
        }
        _ = try await turn.start(.init(turnId: id.uuidString, locale: Locale.current.identifier, surface: .watch))
        guard attempt == id else { turn.stop(); return }
        listening = true
        status = "Listening. Speak anytime, even while Persi answers."
      } catch {
        guard attempt == id else { return }
        end((error as? LiveUnavailable).map(Self.message) ?? error.localizedDescription)
      }
    }
  }

  func end(_ message: String = "Conversation ended.") {
    guard busy else { return }
    attempt = UUID()
    turn?.onEnd = nil
    if turn?.isRunning == true { turn?.stop() } else { channel?.cancel() }
    turn = nil
    channel = nil
    try? AVAudioSession.sharedInstance().setActive(false)
    listening = false
    busy = false
    status = message
  }

  private static func message(_ problem: LiveUnavailable) -> String {
    switch problem {
    case .notSetUp: "No live voice key on Persi’s Mac. Add one in Voice settings."
    case .phoneUnreachable: "Your iPhone didn’t answer. Bring it nearby and open SpecWithCode."
    case .phoneIncompatible: "Update SpecWithCode on your iPhone and Watch."
    case .spendLimit: "Your Mac’s monthly voice budget is used up."
    case .sessionLimit: "The session reached its time limit."
    // Each says what to do; built-in Talk on Home still works (1702 T-08).
    case .lockedDisabled: "Talk while locked is off on your iPhone. Unlock it, or turn it on in SpecWithCode’s voice settings."
    case .lockedOff: "Locked-phone voice is off on Persi’s Mac. Unlock your iPhone, or turn it on in SpecWithCode on the Mac."
    case .needsUnlock: "Locked voice needs renewing. Unlock your iPhone and open SpecWithCode once."
    case .phoneSuspended: "Your iPhone paused live voice in the background. Start again to continue."
    case .unreachable: "Your iPhone answered. Persi’s Mac may be offline or out of date."
    case .unsupported: "Live audio is unavailable. Check your audio route and your Mac’s app version."
    }
  }
}
