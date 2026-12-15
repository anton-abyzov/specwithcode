import AVFoundation
import Speech

/// One explicit listen at a time. All state and callbacks belong to the main queue.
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

  init(
    authorizeSpeech: @escaping Authorization = { done in
      SFSpeechRecognizer.requestAuthorization { done($0 == .authorized) }
    },
    authorizeMic: @escaping Authorization = { done in
      AVCaptureDevice.requestAccess(for: .audio, completionHandler: done)
    }
  ) {
    self.authorizeSpeech = authorizeSpeech
    self.authorizeMic = authorizeMic
  }

  func start(
    canListen: @escaping () -> Bool = { true },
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
            self.listen(token, partial, final, failure)
          }
        }
      }
    }
  }

  private func listen(
    _ token: Int, _ partial: @escaping (String) -> Void, _ final: @escaping (String) -> Void,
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
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    request.taskHint = .search
    self.request = request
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
          }
          self.silence = pause
          DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: pause)
          partial(text)
        }
      }
    }
  }

  private func finishAudio() {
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
