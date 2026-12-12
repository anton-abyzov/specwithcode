#if os(iOS)
import AVFoundation
import PhotosUI
import Speech
import SwiftUI
import SWCSync
import UniformTypeIdentifiers

struct RecordedMemo: View {
  let engine: LiveEngine
  let target: ChatTarget
  let append: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var recorder: AVAudioRecorder?
  @State private var library: PhotosPickerItem?
  @State private var camera = false
  @State private var consent = false
  @State private var media: Data?
  @State private var mime = "audio/mp4"
  @State private var work: Task<Void, Never>?
  @State private var status = ""
  @State private var words = ""
  @State private var reply = ""
  @State private var speaker = AVSpeechSynthesizer()

  var body: some View {
    NavigationStack {
      Form {
        if work != nil {
          ProgressView(status)
        } else if !words.isEmpty {
          if !reply.isEmpty { Section("Astra") { Text(reply).textSelection(.enabled) } }
          Section(status) {
            TextEditor(text: $words).frame(minHeight: 160)
            Button("Read aloud") {
              speaker.stopSpeaking(at: .immediate)
              speaker.speak(AVSpeechUtterance(string: reply.isEmpty ? words : reply))
            }
            Button("Send request to chat") {
              status = "Sending request…"
              work = Task {
                defer { work = nil }
                do { try await engine.send(words, to: target); dismiss() }
                catch { status = "Check your chat before retrying." }
              }
            }
            .disabled(words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button("Add to draft") { append(words); dismiss() }
              .disabled(words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        } else if media != nil {
          Section {
            Toggle("Send this recording to Astra", isOn: $consent)
            Button("Analyze recording") { analyze() }.disabled(!consent)
            Button("Transcribe on this iPhone") { analyze(local: true) }
            Button("Discard", role: .destructive) { media = nil; consent = false; status = "" }
          } footer: {
            Text("Your Mac sends audio and video frames to OpenAI using its ChatGPT sign-in. Persi removes temporary media after analysis. If Astra is unavailable, this iPhone tries on-device transcription. Review the text before sending it to your chat.")
          }
          Text(status)
        } else if recorder != nil {
          Button("Stop recording", role: .destructive) { finish() }
        } else {
          Section {
            Button("Record voice memo") { work = Task { await record() } }
            Button("Record video") { camera = true }
              .disabled(!UIImagePickerController.isSourceTypeAvailable(.camera))
            PhotosPicker("Choose video", selection: $library, matching: .videos, preferredItemEncoding: .current)
            if let pending = WatchMemo.shared.data {
              Button("Use Watch memo") { select(pending, "audio/mp4"); WatchMemo.shared.replace(nil) }
              Button("Discard Watch memo", role: .destructive) { WatchMemo.shared.replace(nil) }
            }
          } footer: { Text("Up to 6 minutes. Videos need sound and must be under 50 MB.") }
          if !status.isEmpty { Text(status) }
        }
      }
      .navigationTitle("Recorded memo")
      .toolbar { Button("Cancel") { dismiss() } }
      .fullScreenCover(isPresented: $camera) {
        VideoCapture { url in
          defer { try? FileManager.default.removeItem(at: url) }
          select(try? Data(contentsOf: url, options: .mappedIfSafe), "video/quicktime")
        }
      }
      .onChange(of: library) { _, item in
        guard let item else { return }
        status = "Loading video…"
        work = Task {
          defer { work = nil; library = nil }
          let data = try? await item.loadTransferable(type: Data.self)
          select(data, item.supportedContentTypes.contains(.mpeg4Movie) ? "video/mp4" : "video/quicktime")
        }
      }
      .onDisappear {
        if camera { return }
        work?.cancel()
        speaker.stopSpeaking(at: .immediate)
        finish(discard: true)
        media = nil
      }
    }
  }

  private func select(_ data: Data?, _ type: String) {
    guard let data, !data.isEmpty, data.count <= (type == "audio/mp4" ? 10 : 50) * 1024 * 1024 else {
      status = "Choose a smaller recording or try again."
      return
    }
    media = data
    mime = type
    status = ByteCountFormatter.string(fromByteCount: Int64(data.count), countStyle: .file)
    consent = false
  }

  private func record() async {
    defer { work = nil }
    guard await AVAudioApplication.requestRecordPermission(), !Task.isCancelled else {
      status = "Allow microphone access in Settings."
      return
    }
    let url = FileManager.default.temporaryDirectory.appending(path: "\(UUID()).m4a")
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.record)
      try session.setActive(true)
      let mic = try AVAudioRecorder(url: url, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 24000, AVNumberOfChannelsKey: 1])
      guard mic.record(forDuration: 360) else { throw CocoaError(.fileWriteUnknown) }
      recorder = mic
    } catch {
      try? FileManager.default.removeItem(at: url)
      try? AVAudioSession.sharedInstance().setActive(false)
      status = "Could not start the microphone."
    }
  }

  private func finish(discard: Bool = false) {
    guard let mic = recorder else { return }
    mic.stop()
    recorder = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    if !discard { select(try? Data(contentsOf: mic.url), "audio/mp4") }
    mic.deleteRecording()
  }

  private func analyze(local: Bool = false) {
    guard let data = media, local || consent else { return }
    status = local ? "Transcribing…" : "Sending to your Mac…"
    work = Task {
      defer { work = nil; media = nil; consent = false }
      if !local, let answer = try? await engine.analyzeRecording(data, mime: mime, on: target, consent: consent) {
        words = answer.request
        reply = answer.answer
        status = "Review request for chat and files"
        return
      }
      guard !Task.isCancelled else { return }
      status = "Transcribing on this iPhone…"
      let url = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString + (mime == "audio/mp4" ? ".m4a" : ".mov"))
      defer { try? FileManager.default.removeItem(at: url) }
      do {
        try data.write(to: url, options: .completeFileProtection)
        words = try await Self.transcribe(url)
        status = local ? "On-device transcript" : "Astra unavailable · On-device transcript"
      } catch {
        status = "No on-device transcript available. Check Speech Recognition permission and language support."
      }
    }
  }

  private nonisolated static func transcribe(_ url: URL) async throws -> String {
    let auth = await withCheckedContinuation { continuation in
      SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
    }
    guard auth == .authorized, let recognizer = SFSpeechRecognizer(), recognizer.supportsOnDeviceRecognition else { throw CancellationError() }
    let request = SFSpeechURLRecognitionRequest(url: url)
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = false
    let (stream, sink) = AsyncStream<String>.makeStream()
    let task = recognizer.recognitionTask(with: request) { result, error in
      if let result, result.isFinal { sink.yield(result.bestTranscription.formattedString); sink.finish() }
      else if error != nil { sink.finish() }
    }
    let timeout = Task { try await Task.sleep(for: .seconds(90)); sink.finish() }
    defer { timeout.cancel(); task.cancel() }
    for await value in stream where !value.isEmpty { return value }
    throw CancellationError()
  }
}

private struct VideoCapture: UIViewControllerRepresentable {
  let picked: (URL) -> Void
  @Environment(\.dismiss) var dismiss
  func makeUIViewController(context: Context) -> UIImagePickerController {
    let picker = UIImagePickerController()
    picker.sourceType = .camera
    picker.mediaTypes = [UTType.movie.identifier]
    picker.videoMaximumDuration = 360
    picker.videoQuality = .typeMedium
    picker.delegate = context.coordinator
    return picker
  }
  func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}
  func makeCoordinator() -> Coordinator { Coordinator(self) }
  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let parent: VideoCapture
    init(_ parent: VideoCapture) { self.parent = parent }
    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
      if let url = info[.mediaURL] as? URL { parent.picked(url) }
      parent.dismiss()
    }
    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.dismiss() }
  }
}
#endif
