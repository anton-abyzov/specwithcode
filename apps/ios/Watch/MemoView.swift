import AVFoundation
import SwiftUI
import WatchConnectivity

struct MemoView: View {
  @State private var mic: AVAudioRecorder?
  @State private var recording = false
  @State private var status = ""
  @State private var starting = false

  var body: some View {
    ScrollView {
      if recording {
        Button("Stop") { stop() }
          .task {
            while mic?.isRecording == true { try? await Task.sleep(for: .milliseconds(500)); if Task.isCancelled { return } }
            if !Task.isCancelled { stop() }
          }
      } else if let mic {
        Text("Send audio to your iPhone? Choose a chat there before sharing with OpenAI.")
        Button("Send to iPhone") {
          let session = WCSession.default
          guard session.activationState == .activated else { status = "Connect your iPhone first."; return }
          session.transferFile(mic.url, metadata: ["persiMemo": true])
          self.mic = nil
          status = "Queued. Open Attach → Voice or Video Memo on iPhone now. Closing the app or waiting 10 minutes can lose the memo."
        }
        Button("Discard", role: .destructive) { discard() }
      } else {
        Button("Record up to 6 min") { Task { await start() } }.disabled(starting)
      }
      Text(status).font(.footnote)
    }
    .navigationTitle("Memo")
    .onDisappear { starting = false; discard() }
  }

  private func start() async {
    starting = true
    defer { starting = false }
    guard await AVAudioApplication.requestRecordPermission(), starting else {
      status = "Allow microphone access."
      return
    }
    let url = FileManager.default.temporaryDirectory.appending(path: "memo-\(UUID()).m4a")
    do {
      let audio = AVAudioSession.sharedInstance()
      try audio.setCategory(.record)
      try audio.setActive(true)
      let recorder = try AVAudioRecorder(url: url, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32000])
      guard recorder.record(forDuration: 360) else { throw CocoaError(.fileWriteUnknown) }
      mic = recorder
      recording = true
      status = "Recording…"
    } catch {
      try? FileManager.default.removeItem(at: url)
      try? AVAudioSession.sharedInstance().setActive(false)
      status = "Could not start recording."
    }
  }

  private func stop() {
    guard recording else { return }
    mic?.stop()
    try? AVAudioSession.sharedInstance().setActive(false)
    recording = false
    status = ""
  }

  private func discard() {
    stop()
    mic?.deleteRecording()
    mic = nil
  }
}
