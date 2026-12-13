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
    let end = ContinuousClock.now + .seconds(30)
    var received = 0
    var missed = 0
    var index: UInt8 = 0
    var reachable: Bool?
    while !Task.isCancelled, ContinuousClock.now < end {
      let begin = ContinuousClock.now
      let packet = WatchSoundPacket.make(index)
      index &+= 1
      let current = WCSession.default.isReachable
      if reachable != current {
        recorder.add(.reachable, current ? 1 : 0)
        reachable = current
      }
      do {
        let reply = try await WatchLiveLimit.run(.seconds(1)) {
          try await WatchLiveConnection.send(packet)
        }
        guard !Task.isCancelled else { return }
        guard reply == packet else { return finish("Update Persi on the iPhone and Watch.") }
        recorder.add(.exchangeMS, WatchLiveTrace.milliseconds(.now - begin))
        audio.play(Data(reply.dropFirst(5)))
        received += 1
      } catch {
        guard !Task.isCancelled else { return }
        if case let WatchLiveStall.link(_, code) = error { recorder.add(.lost, code) }
        else { recorder.add(.lost, -1) }
        missed += 1
      }
      status = "\(received) received, \(missed) missed."
      try? await Task.sleep(until: begin + .milliseconds(200), clock: .continuous)
    }
    guard !Task.isCancelled else { return }
    try? await Task.sleep(for: .milliseconds(220))
    if !Task.isCancelled { finish("Finished. \(received) received, \(missed) missed.") }
  }
}
