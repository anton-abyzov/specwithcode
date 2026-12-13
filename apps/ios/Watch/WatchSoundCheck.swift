import AVFoundation
import SwiftUI
import SWCWatchCore
import SWCLiveAudio
import WatchConnectivity

@MainActor
final class WatchTraceRecorder {
  private var trace = WatchLiveTrace()
  private let start = ContinuousClock.now

  init(check: Bool) {
    let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
    add(.build, Int(build ?? "") ?? 0)
    add(.check, check ? 1 : 0)
    add(.reachable, WCSession.default.isReachable ? 1 : 0)
  }

  func add(_ kind: WatchLiveTrace.Kind, _ value: Int) {
    trace.add(kind, value, at: WatchLiveTrace.milliseconds(.now - start))
  }

  func finish() {
    add(.stopped, 1)
    guard let data = try? JSONEncoder().encode(trace) else { return }
    UserDefaults.standard.set(data, forKey: "lastWatchLiveTrace")
    // Coalesced by the OS until the companion can receive the latest trace.
    try? WCSession.default.updateApplicationContext(["watchLiveTrace": data])
  }
}

struct WatchSoundCheck: View {
  @Environment(\.scenePhase) private var phase
  @State private var job: Task<Void, Never>?
  @State private var trace: WatchTraceRecorder?
  @State private var status = "30 seconds of alternating tones through your iPhone. No microphone, Mac or voice charges."
  @State private var channel: WatchLiveChannel?
  @State private var player: EngineLiveAudio?

  private var controls: some View {
    ScrollView {
      Text(status)
      if job == nil {
        Button("Start sound check", action: beginCheck)
      } else {
        Button("Stop", role: .destructive) { finish("Stopped.") }
      }
    }
  }

  private func beginCheck() {
    guard job == nil else { return }
    job = Task { await check() }
  }

  var body: some View {
    controls.navigationTitle("Sound check")
    .onDisappear { finish("Stopped.") }
    .onChange(of: phase) { _, value in
      let code: Int = value == .active ? 1 : (value == .background ? 0 : 2)
      trace?.add(.scene, code)
      channel?.sceneChanged(active: value == .active)
    }
    .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification).receive(on: DispatchQueue.main)) { note in
      guard note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue else { return }
      finish("Audio interrupted.")
    }
  }

  private func finish(_ message: String) {
    guard job != nil else { return }
    job?.cancel()
    job = nil
    channel?.cancel()
    if WatchLiveConnection.active === channel { WatchLiveConnection.active = nil }
    channel = nil
    player?.onStopped = nil
    player?.stop()
    player = nil
    trace?.finish()
    trace = nil
    try? AVAudioSession.sharedInstance().setActive(false)
    status = message
  }

  private func check() async {
    guard !Task.isCancelled else { return }
    let recorder = WatchTraceRecorder(check: true)
    trace = recorder
    let audio = EngineLiveAudio()
    player = audio
    audio.onStopped = { [weak audio] message in
      guard let audio, player === audio else { return }
      finish(message)
    }
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback)
      try session.setActive(true)
      try audio.startPlaybackOnly()
    } catch { return finish("Couldn’t play the test tones.") }
    let echo = SoundEcho()
    let link = WatchLiveChannel(exchangeLimit: .seconds(1), pollInterval: .milliseconds(200)) {
      try await echo.exchange($0)
    }
    channel = link
    WatchLiveConnection.active = link
    link.sceneChanged(active: phase == .active)
    link.record = recorder.add
    var received = 0
    var pauses = 0
    link.onRecoveryChange = { [weak audio] paused in
      if paused {
        audio?.flush()
        pauses += 1
        status = "Paused. Raise your wrist to reconnect."
      } else { status = "Reconnected." }
    }
    do {
      _ = try await link.open(.init(turnId: "check", surface: .watch)) { [weak audio, weak link] event in
        guard let link, channel === link else { return }
        switch event {
        case let .audio(pcm):
          audio?.play(pcm)
          received += 1
          status = "\(received) tones, \(pauses) pauses."
        case let .ended(reason):
          finish(reason == LiveUnavailable.phoneIncompatible.rawValue
                 ? "Update Persi on the iPhone and Watch." : "iPhone link lost after \(received) tones.")
        default: break
        }
      }
      try await Task.sleep(for: .seconds(30))
      guard channel === link else { return }
      finish("Finished. \(received) tones, \(pauses) pauses.")
    } catch {
      if channel === link { finish("Sound check stopped.") }
    }
  }
}

/// Only synthetic tone packets cross the link. Start and end stay local.
private actor SoundEcho {
  private var index: UInt8 = 0

  func exchange(_ request: WatchLivePacket) async throws -> WatchLiveAnswer {
    switch request {
    case .start: return .started(.init(sessionId: "check", secondsLeft: 30))
    case .end: return .messages([])
    case .exchange:
      let packet = WatchSoundPacket.make(index)
      index &+= 1
      try Task.checkCancellation()
      let reply = try await WatchLiveConnection.send(packet)
      guard reply == packet else { throw LiveUnavailable.phoneIncompatible }
      return .messages([.audio(pcm: Data(reply.dropFirst(5)))])
    }
  }
}
