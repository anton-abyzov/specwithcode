import AVFoundation
import AppKit
import Speech

/// One utterance at a time. The controller owns consent and the follow-up deadline.
/// The audio tap only feeds an on-device request. Never forward a recognition error,
/// which can include private data, to the panel or a log.
final class LiveSpeech {
  typealias Authorization = (@escaping (Bool) -> Void) -> Void
  private let authorizeSpeech: Authorization
  private let authorizeMic: Authorization
  private var generation = 0
  private(set) var authorizing = false
  private var recognizer: SFSpeechRecognizer?
  private var engine: AVAudioEngine?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var timeout: DispatchWorkItem?
  private var silence: DispatchWorkItem?
  private var routeChange: NSObjectProtocol?

  /// TCC can attribute a child process's request to the parent app. Stock
  /// Electron development bundles do not always carry both privacy strings.
  /// Never risk terminating the helper by asking from an undeclared host.
  static func declaresVoice(_ info: [String: Any]?) -> Bool {
    ["NSMicrophoneUsageDescription", "NSSpeechRecognitionUsageDescription"].allSatisfy { key in
      guard let value = info?[key] as? String else { return false }
      return !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
  }

  static func hostDeclaresVoice() -> Bool {
    guard let url = NSRunningApplication(processIdentifier: getppid())?.bundleURL else { return false }
    return declaresVoice(Bundle(url: url)?.infoDictionary)
  }

  init(
    authorizeSpeech: @escaping Authorization = { done in
      let status = SFSpeechRecognizer.authorizationStatus()
      if status == .notDetermined { SFSpeechRecognizer.requestAuthorization { done($0 == .authorized) } }
      else { done(status == .authorized) }
    },
    authorizeMic: @escaping Authorization = { done in
      let status = AVCaptureDevice.authorizationStatus(for: .audio)
      if status == .notDetermined { AVCaptureDevice.requestAccess(for: .audio, completionHandler: done) }
      else { done(status == .authorized) }
    }
  ) {
    self.authorizeSpeech = authorizeSpeech
    self.authorizeMic = authorizeMic
  }

  func start(
    canListen: @escaping () -> Bool = { true },
    recording: @escaping (Bool) -> Void = { _ in },
    partial: @escaping (String) -> Void, final: @escaping (String) -> Void,
    failure: @escaping (String) -> Void
  ) {
    stop()
    let token = generation
    authorizing = true
    authorizeSpeech { [weak self] authorized in
      DispatchQueue.main.async {
        guard let self, self.generation == token else { return }
        guard authorized else {
          self.stop()
          failure("Allow Speech Recognition in System Settings or type your request.")
          return
        }
        guard let recognizer = [SFSpeechRecognizer(locale: .current), SFSpeechRecognizer()]
          .compactMap({ $0 }).first(where: { $0.supportsOnDeviceRecognition && $0.isAvailable })
        else {
          self.stop()
          failure("On-device recognition is unavailable for this language. Type your request.")
          return
        }
        self.recognizer = recognizer
        self.authorizeMic { [weak self] authorized in
          DispatchQueue.main.async {
            guard let self, self.generation == token else { return }
            guard authorized else {
              self.stop()
              failure("Allow Microphone in System Settings or type your request.")
              return
            }
            self.authorizing = false
            guard canListen(), self.generation == token else {
              if self.generation == token {
                self.stop()
                failure("Bring the selected window forward and click the microphone again.")
              }
              return
            }
            self.listen(token, recording, partial, final, failure)
          }
        }
      }
    }
  }

  private func listen(
    _ token: Int, _ recording: @escaping (Bool) -> Void,
    _ partial: @escaping (String) -> Void, _ final: @escaping (String) -> Void,
    _ failure: @escaping (String) -> Void
  ) {
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0,
      let recognizer, recognizer.isAvailable, recognizer.supportsOnDeviceRecognition
    else {
      stop()
      failure("Local voice input is unavailable. Type your request.")
      return
    }
    let request = newRequest()
    self.engine = engine
    input.installTap(onBus: 0, bufferSize: 1024, format: nil) { buffer, _ in request.append(buffer) }
    do {
      engine.prepare()
      try engine.start()
    } catch {
      stop()
      failure("Couldn’t start the microphone. Check your input device or type your request.")
      return
    }

    routeChange = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
    ) { [weak self] _ in
      guard let self, self.generation == token, self.engine != nil else { return }
      self.stop()
      failure("The audio input changed. Check the microphone and start again.")
    }
    recording(true)
    guard generation == token else { return }
    recognize(token, recognizer, request, recording, partial, final, failure)
  }

  private func newRequest() -> SFSpeechAudioBufferRecognitionRequest {
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    request.taskHint = .search
    self.request = request
    return request
  }

  #if LIVE_SPEECH_FIXTURE
  /// Compile only into the offline fixture. No permissions prompt or audio tap.
  func recognizeFixture(_ buffer: AVAudioPCMBuffer, completion: @escaping (String?) -> Void) {
    stop()
    guard SFSpeechRecognizer.authorizationStatus() == .authorized,
          let local = SFSpeechRecognizer(locale: Locale(identifier: "en-US")),
          local.isAvailable, local.supportsOnDeviceRecognition else { completion(nil); return }
    recognizer = local
    let request = newRequest()
    recognize(generation, local, request, { _ in }, { _ in }, completion, { _ in completion(nil) })
    request.append(buffer)
    request.endAudio()
  }
  #endif

  private func recognize(
    _ token: Int, _ recognizer: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest,
    _ recording: @escaping (Bool) -> Void, _ partial: @escaping (String) -> Void,
    _ final: @escaping (String) -> Void, _ failure: @escaping (String) -> Void
  ) {
    let expired = DispatchWorkItem { [weak self] in
      guard let self, self.generation == token else { return }
      self.stop()
      failure("No complete request heard. Try again or type your request.")
    }
    timeout = expired
    DispatchQueue.main.asyncAfter(deadline: .now() + 15, execute: expired)
    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      DispatchQueue.main.async {
        guard let self, self.generation == token else { return }
        guard error == nil, let result else {
          self.stop()
          failure("Couldn’t recognize speech on this Mac. Try again or type your request.")
          return
        }
        let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespacesAndNewlines)
        if result.isFinal {
          self.stop()
          if text.isEmpty { failure("No request heard. Try again or type your request.") }
          else { final(text) }
        } else if !text.isEmpty, self.engine != nil {
          self.silence?.cancel()
          // Ask Speech to finalize after a pause. Never promote an interim transcript.
          let pause = DispatchWorkItem { [weak self] in
            guard let self, self.generation == token else { return }
            self.finishAudio()
            recording(false)
          }
          self.silence = pause
          // Finish early for a complete local alias. A silence timer never
          // selects a control, only a final recognition result can do that.
          let delay = LiveResolver.hint(text) == nil ? 1.2 : 0.65
          DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: pause)
          partial(text)
        }
      }
    }
  }

  private func finishAudio() {
    if let routeChange { NotificationCenter.default.removeObserver(routeChange) }
    routeChange = nil
    if let engine {
      engine.stop()
      engine.inputNode.removeTap(onBus: 0)
      self.engine = nil
    }
    request?.endAudio()
    request = nil
  }

  func stop() {
    generation &+= 1
    authorizing = false
    timeout?.cancel()
    timeout = nil
    silence?.cancel()
    silence = nil
    finishAudio()
    task?.cancel()
    task = nil
    recognizer = nil
  }

  deinit { stop() }
}
