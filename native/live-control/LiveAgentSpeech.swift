import AVFoundation
import Speech

/// Where an utterance starts and ends, from audio levels alone. Recognizer callbacks can lag,
/// so they never end speech. Levels are dBFS; the floor adapts to the room.
struct SpeechEndpoint {
  enum Event: Equatable {
    case start(at: Double)
    case end(at: Double)
  }

  static let calibration = 0.3
  static let attack = 0.08
  static let silence = 0.5
  /// A recognition task stays well inside the on-device limit; longer speech rolls over.
  static let longest = 50.0

  private(set) var floor: Float = -60
  private(set) var speaking = false
  private var startedAt: Double?
  private var above: Double?
  private var below: Double?
  private var began: Double = 0

  var threshold: Float { max(floor + 12, -52) }
  var release: Float { max(floor + 7, -58) }

  mutating func reset() {
    speaking = false
    startedAt = nil
    above = nil
    below = nil
  }

  mutating func feed(_ raw: Float, at t: Double) -> Event? {
    let level = raw.isFinite ? max(raw, -100) : -100
    let start = startedAt ?? t
    startedAt = start
    if t - start < Self.calibration {
      floor += (level - floor) * 0.3
      return nil
    }
    guard speaking else {
      floor += (level - floor) * (level < floor ? 0.2 : 0.01)
      guard level > threshold else {
        above = nil
        return nil
      }
      let first = above ?? t
      above = first
      guard t - first >= Self.attack else { return nil }
      speaking = true
      began = first
      above = nil
      below = nil
      return .start(at: first)
    }
    if t - began >= Self.longest {
      speaking = false
      below = nil
      return .end(at: t)
    }
    guard level < release else {
      below = nil
      return nil
    }
    let quiet = below ?? t
    below = quiet
    guard t - quiet >= Self.silence else { return nil }
    speaking = false
    below = nil
    return .end(at: t)
  }
}

/// Rolling on-device recognition: one bounded task per utterance, a unique generation per task
/// and exactly one final (an empty final is a cancel) per utterance. Nothing is written to disk.
@available(macOS 14, *)
final class LiveAgentSpeech {
  private final class Utterance {
    let number: Int
    let generation: Int
    let request: SFSpeechAudioBufferRecognitionRequest
    var task: SFSpeechRecognitionTask?
    var revision = 0
    var text = ""
    var ended = false
    var finished = false

    init(number: Int, generation: Int, request: SFSpeechAudioBufferRecognitionRequest) {
      self.number = number
      self.generation = generation
      self.request = request
    }
  }

  var onPartial: ((Int, Int, String) -> Void)?
  var onFinal: ((Int, Int, String) -> Void)?
  var onListening: ((Bool) -> Void)?

  private let queue = DispatchQueue(label: "persi.agent.speech", qos: .userInitiated)
  private lazy var operations: OperationQueue = {
    let operations = OperationQueue()
    operations.underlyingQueue = queue
    operations.maxConcurrentOperationCount = 1
    return operations
  }()
  // Main thread.
  private var engine: AVAudioEngine?
  private var recognizer: SFSpeechRecognizer?
  private var observer: NSObjectProtocol?
  private var running = false
  private var muted = false
  private var speaking = false
  private var resumeWork: DispatchWorkItem?
  // Speech queue.
  private var endpoint = SpeechEndpoint()
  private var preroll: [AVAudioPCMBuffer] = []
  private var prerollFrames: AVAudioFrameCount = 0
  private var utterances = 0
  private var generation = 0
  private var active: [Int: Utterance] = [:]
  private var current: Utterance?
  private var taskRecognizer: SFSpeechRecognizer?

  static var available: Bool {
    SFSpeechRecognizer.authorizationStatus() == .authorized
      && AVCaptureDevice.authorizationStatus(for: .audio) == .authorized && LiveSpeech.hostDeclaresVoice()
      && makeRecognizer() != nil
  }

  private static func makeRecognizer() -> SFSpeechRecognizer? {
    [SFSpeechRecognizer(locale: .current), SFSpeechRecognizer(locale: Locale(identifier: "en-US"))]
      .compactMap { $0 }.first { $0.supportsOnDeviceRecognition && $0.isAvailable }
  }

  static func level(_ buffer: AVAudioPCMBuffer) -> Float {
    guard let data = buffer.floatChannelData, buffer.frameLength > 0 else { return -100 }
    let count = Int(buffer.frameLength)
    let stride = buffer.format.isInterleaved ? Int(buffer.format.channelCount) : 1
    var sum: Float = 0
    for index in 0..<count {
      let sample = data[0][index * stride]
      sum += sample * sample
    }
    return 20 * log10(max(sqrt(sum / Float(count)), 1e-7))
  }

  static func copy(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    guard let copy = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength),
          let source = buffer.floatChannelData, let target = copy.floatChannelData else { return nil }
    copy.frameLength = buffer.frameLength
    let channels = Int(buffer.format.channelCount)
    let frames = Int(buffer.frameLength)
    if buffer.format.isInterleaved {
      target[0].update(from: source[0], count: frames * channels)
    } else {
      for channel in 0..<channels { target[channel].update(from: source[channel], count: frames) }
    }
    return copy
  }

  func start() {
    guard !running else { return }
    running = true
    recognizer = Self.makeRecognizer()
    recognizer?.queue = operations
    let recognizer = self.recognizer
    queue.async { [weak self] in self?.taskRecognizer = recognizer }
    listen()
  }

  func stop() {
    running = false
    resumeWork?.cancel()
    resumeWork = nil
    silenceEngine()
    recognizer = nil
    queue.async { [weak self] in self?.taskRecognizer = nil }
  }

  func setMuted(_ on: Bool) {
    muted = on
    if on { silenceEngine() } else { listen() }
  }

  /// Fully off while the voice speaks: the tap is removed and the open utterance cancelled.
  func suspend() {
    speaking = true
    resumeWork?.cancel()
    silenceEngine()
  }

  /// Back on after the voice stops plus a short tail, so its echo is never heard as a request.
  func resume(after tail: TimeInterval) {
    resumeWork?.cancel()
    let work = DispatchWorkItem { [weak self] in
      self?.speaking = false
      self?.listen()
    }
    resumeWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + tail, execute: work)
  }

  private func listen() {
    guard running, !muted, !speaking, engine == nil, recognizer != nil else { return }
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      onListening?(false)
      return
    }
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self, queue] buffer, _ in
      let t = ProcessInfo.processInfo.systemUptime
      let level = Self.level(buffer)
      guard let copy = Self.copy(buffer) else { return }
      queue.async { self?.process(copy, level: level, at: t) }
    }
    do {
      engine.prepare()
      try engine.start()
    } catch {
      input.removeTap(onBus: 0)
      onListening?(false)
      return
    }
    self.engine = engine
    observer = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
    ) { [weak self] _ in
      // A new input device: re-arm with its format.
      self?.silenceEngine()
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self?.listen() }
    }
    onListening?(true)
  }

  private func silenceEngine() {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    if let engine {
      engine.inputNode.removeTap(onBus: 0)
      engine.stop()
      self.engine = nil
      onListening?(false)
    }
    queue.async { [weak self] in self?.cancelAll() }
  }

  // MARK: Speech queue

  private func cancelAll() {
    for utterance in active.values { finish(utterance, text: "") }
    active.removeAll()
    current = nil
    endpoint.reset()
    preroll.removeAll()
    prerollFrames = 0
  }

  private func process(_ buffer: AVAudioPCMBuffer, level: Float, at t: Double) {
    let event = endpoint.feed(level, at: t)
    if case .start = event { begin() }
    if let current, !current.ended {
      current.request.append(buffer)
    } else {
      preroll.append(buffer)
      prerollFrames += buffer.frameLength
      let limit = AVAudioFrameCount(buffer.format.sampleRate * 0.35)
      while prerollFrames > limit, !preroll.isEmpty { prerollFrames -= preroll.removeFirst().frameLength }
    }
    if case .end = event, let current { end(current) }
  }

  private func begin() {
    guard let recognizer = taskRecognizer, recognizer.isAvailable else { return }
    utterances += 1
    generation += 1
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    let utterance = Utterance(number: utterances, generation: generation, request: request)
    for buffer in preroll { request.append(buffer) }
    preroll.removeAll()
    prerollFrames = 0
    let generation = self.generation
    utterance.task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      // The recognizer delivers on the speech queue.
      self?.handle(generation, result, error)
    }
    active[generation] = utterance
    current = utterance
  }

  private func end(_ utterance: Utterance) {
    utterance.ended = true
    utterance.request.endAudio()
    if current === utterance { current = nil }
    let generation = utterance.generation
    queue.asyncAfter(deadline: .now() + 2) { [weak self] in
      guard let self, let open = self.active[generation], !open.finished else { return }
      self.finish(open, text: "")
    }
  }

  private func handle(_ generation: Int, _ result: SFSpeechRecognitionResult?, _ error: Error?) {
    guard let utterance = active[generation], !utterance.finished else { return }
    if let result {
      let text = AgentText.line(result.bestTranscription.formattedString, max: AgentWire.maxText)
      if result.isFinal {
        finish(utterance, text: text)
        return
      }
      if !text.isEmpty, text != utterance.text {
        utterance.revision += 1
        utterance.text = text
        let number = utterance.number
        let revision = utterance.revision
        DispatchQueue.main.async { [weak self] in self?.onPartial?(number, revision, text) }
      }
      return
    }
    if error != nil { finish(utterance, text: "") }
  }

  /// The one final for this utterance. Its revision is at least the last partial's.
  private func finish(_ utterance: Utterance, text: String) {
    guard !utterance.finished else { return }
    utterance.finished = true
    utterance.task?.cancel()
    active[utterance.generation] = nil
    if current === utterance { current = nil }
    let changed = !text.isEmpty && text != utterance.text
    let revision = max(1, utterance.revision + (changed ? 1 : 0))
    let number = utterance.number
    DispatchQueue.main.async { [weak self] in self?.onFinal?(number, revision, text) }
  }
}
