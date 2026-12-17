import AVFoundation
import Speech

/// Where an utterance starts and ends, from audio levels alone. Recognizer callbacks can lag,
/// so they never end speech. Levels are dBFS; the floor adapts to the room.
struct SpeechEndpoint {
  enum Event: Equatable {
    case start(at: Double)
    /// Still speaking: only the recognition task is replaced, the utterance goes on.
    case rollover(at: Double)
    case end(at: Double)
  }

  static let calibration = 0.3
  static let attack = 0.08
  static let silence = 0.5
  /// A recognition task stays well inside the on-device limit; longer speech rolls over.
  static let longest = 50.0
  /// Fix 6: one utterance is at most this long. A person who keeps talking starts the next one at
  /// once, so no words are lost; the final says `cap` and the desktop joins the two and never
  /// runs the cut-off part alone.
  static let cap = 20.0
  /// Fix 6: a level that stays within `steadySpread` dB for `steady` seconds, at least
  /// `steadyBelow` dB under the speech peak, is a fan or a hum, not speech: it ends the utterance.
  static let steady = 0.75
  static let steadySpread: Float = 6
  static let steadyBelow: Float = 10
  /// After a steady noise ends speech, the next start needs this much above that noise.
  static let overNoise: Float = 8

  private(set) var floor: Float = -60
  private(set) var speaking = false
  /// When the last utterance's sound fell below the release level, before the silence wait.
  private(set) var spokeUntil: Double?
  private var startedAt: Double?
  private var above: Double?
  private var below: Double?
  private var spike = false
  private var previous: Float = -100
  private var voice: Float = -100
  private var quietFloor: Float = -100
  private var began: Double = 0
  /// The steady stretch now running: when it began and its lowest and highest level.
  private var steadyFrom: Double?
  private var steadyLow: Float = 0
  private var steadyHigh: Float = 0
  /// Fix 4: the first quiet after speech in this utterance, until `takeQuiet` reads it.
  private var quietPending = false
  private var quietSent = false
  /// Why the last utterance ended: `silence`, `noise` or `cap`.
  private(set) var lastEnd = "silence"

  var threshold: Float { max(floor + 12, -52) }
  // A mic can start digitally silent, then leave room noise above -58 dBFS.
  // A sustained 24 dB drop can count as quiet, but never raise the threshold
  // above -44 dBFS on the strength of speech alone. Ignore isolated peaks.
  var release: Float { max(floor + 7, -58, min(-44, voice - 24)) }

  mutating func reset() {
    self = SpeechEndpoint()
  }

  mutating func feed(_ raw: Float, at t: Double) -> Event? {
    let level = raw.isFinite ? max(raw, -100) : -100
    let start = startedAt ?? t
    startedAt = start
    defer { previous = level }
    if t - start < Self.calibration {
      if level > -90 { floor += (level - floor) * 0.3 }
      return nil
    }
    guard speaking else {
      guard level > threshold else {
        if level > -90 { floor += (level - floor) * 0.1 }
        above = nil
        return nil
      }
      let first = above ?? t
      above = first
      guard t - first >= Self.attack else { return nil }
      speaking = true
      began = first
      voice = min(previous, level)
      spike = false
      above = nil
      below = nil
      steadyFrom = nil
      quietPending = false
      quietSent = false
      return .start(at: first)
    }
    voice = max(voice, min(previous, level))
    if t - began >= Self.cap {
      return finish(t, reason: "cap", until: t)
    }
    if let ended = steadyNoise(level, t) { return ended }
    guard level < release else {
      if below != nil {
        // The input device chooses the tap buffer length. Tolerate one
        // near-threshold buffer even when callbacks are 100 ms apart.
        if spike || level >= release + 6 { below = nil }
        spike = true
      }
      return rollover(t)
    }
    spike = false
    quietFloor = below == nil ? level : quietFloor + (level - quietFloor) * 0.2
    let quiet = below ?? t
    below = quiet
    signalQuiet()
    guard t - quiet >= Self.silence else { return rollover(t) }
    speaking = false
    below = nil
    spokeUntil = quiet
    lastEnd = "silence"
    if quietFloor > -90 { floor = max(floor, quietFloor) }
    voice = -100
    return .end(at: t)
  }

  /// Fix 4: true once per utterance, at the first quiet after speech.
  mutating func takeQuiet() -> Bool {
    guard quietPending else { return false }
    quietPending = false
    return true
  }

  private mutating func signalQuiet() {
    guard !quietSent else { return }
    quietSent = true
    quietPending = true
  }

  /// Fix 6: a steady level well under the peak, held long enough, ends the utterance.
  private mutating func steadyNoise(_ level: Float, _ t: Double) -> Event? {
    guard level <= voice - Self.steadyBelow else {
      steadyFrom = nil
      return nil
    }
    guard let from = steadyFrom else {
      steadyFrom = t
      steadyLow = level
      steadyHigh = level
      return nil
    }
    steadyLow = min(steadyLow, level)
    steadyHigh = max(steadyHigh, level)
    guard steadyHigh - steadyLow <= Self.steadySpread else {
      steadyFrom = t
      steadyLow = level
      steadyHigh = level
      return nil
    }
    if t - from >= 0.25 { signalQuiet() }
    guard t - from >= Self.steady else { return nil }
    let noise = steadyHigh
    let event = finish(t, reason: "noise", until: from)
    // The noise goes on: the next start needs a voice clearly above it, a soft one included.
    floor = max(floor, noise - (12 - Self.overNoise))
    return event
  }

  private mutating func finish(_ t: Double, reason: String, until: Double) -> Event {
    speaking = false
    below = nil
    above = nil
    steadyFrom = nil
    spokeUntil = until
    lastEnd = reason
    voice = -100
    return .end(at: t)
  }

  private mutating func rollover(_ t: Double) -> Event? {
    guard t - began >= Self.longest else { return nil }
    began = t
    return .rollover(at: t)
  }
}

/// One logical utterance across recognition segments. A rollover or an early recognizer end
/// starts a new segment under the same utterance number; partials carry the stitched text, and
/// exactly one final comes at the true endpoint, once every segment has ended. A segment that
/// fails, or ends empty after words, makes that final a cancel. Pure; AgentTests drives both
/// callback orders.
struct SpeechUtterances {
  enum Action: Equatable {
    case startSegment(Int)
    case endSegment(Int)
    case cancelSegment(Int)
    case partial(utterance: Int, revision: Int, text: String)
    case final(utterance: Int, revision: Int, text: String)
  }

  /// Restarts within one utterance before it is given up as a cancel.
  static let maxSegments = 6

  private struct Segment {
    let generation: Int
    var text = ""
    var done = false
    /// Round 3, H9: the segment ever reported words, even if a later partial cleared them.
    var heard = false
  }

  private struct Logical {
    let number: Int
    var segments: [Segment] = []
    var revision = 0
    var sent = ""
    var ended = false
    var broken = false
    var live: Int?

    var text: String {
      segments.map(\.text).filter { !$0.isEmpty }.joined(separator: " ")
    }
  }

  private(set) var utterances = 0
  private var generation = 0
  private var open: [Int: Logical] = [:]
  private(set) var current: Int?

  /// The recognition segment now taking audio, if any.
  var liveSegment: Int? { current.flatMap { open[$0]?.live } }
  /// The last partial revision sent for this utterance, 0 before any.
  func revision(of number: Int) -> Int { open[number]?.revision ?? 0 }
  var isEmpty: Bool { open.isEmpty }

  private mutating func segment(in number: Int) -> [Action] {
    guard var logical = open[number] else { return [] }
    guard logical.segments.count < Self.maxSegments else {
      logical.broken = true
      logical.live = nil
      open[number] = logical
      return []
    }
    generation += 1
    logical.segments.append(Segment(generation: generation))
    logical.live = generation
    open[number] = logical
    return [.startSegment(generation)]
  }

  mutating func speechStarted() -> [Action] {
    if let current, open[current] != nil { return [] }
    utterances += 1
    open[utterances] = Logical(number: utterances)
    current = utterances
    return segment(in: utterances)
  }

  mutating func rollover() -> [Action] {
    guard let number = current, var logical = open[number] else { return [] }
    var actions: [Action] = []
    if let live = logical.live { actions.append(.endSegment(live)) }
    logical.live = nil
    open[number] = logical
    return actions + segment(in: number)
  }

  mutating func speechEnded() -> [Action] {
    guard let number = current, var logical = open[number] else { return [] }
    current = nil
    var actions: [Action] = []
    if let live = logical.live { actions.append(.endSegment(live)) }
    logical.live = nil
    logical.ended = true
    open[number] = logical
    return actions + settle(number)
  }

  private func owner(_ generation: Int) -> (number: Int, index: Int)? {
    for (number, logical) in open {
      if let index = logical.segments.firstIndex(where: { $0.generation == generation }) { return (number, index) }
    }
    return nil
  }

  mutating func result(_ generation: Int, text: String, isFinal: Bool) -> [Action] {
    guard let (number, index) = owner(generation), var logical = open[number],
          !logical.segments[index].done else { return [] }
    // Round 2, H9: the recognizer's latest word for this segment stands, empty included. An empty
    // final after words means the words were never resolved: the whole utterance is a cancel.
    // Round 3: "heard", not the latest text, decides: an empty partial before the empty final
    // never turns words that were heard into silence.
    if !text.isEmpty { logical.segments[index].heard = true }
    if isFinal && text.isEmpty && logical.segments[index].heard { logical.broken = true }
    logical.segments[index].text = text
    var actions: [Action] = []
    let wasLive = logical.live == generation
    if isFinal {
      logical.segments[index].done = true
      if logical.live == generation { logical.live = nil }
    }
    let stitched = logical.text
    if !logical.ended, !logical.broken, !stitched.isEmpty, stitched != logical.sent {
      logical.revision += 1
      logical.sent = stitched
      actions.append(.partial(utterance: number, revision: logical.revision, text: stitched))
    }
    open[number] = logical
    // The recognizer ended early while the person is still speaking: keep listening.
    if isFinal, wasLive, !logical.ended, current == number { actions += segment(in: number) }
    return actions + settle(number)
  }

  mutating func failed(_ generation: Int) -> [Action] {
    guard let (number, index) = owner(generation), var logical = open[number],
          !logical.segments[index].done else { return [] }
    logical.segments[index].done = true
    // Round 2, H9: every segment carries speech. A failed one may have held the words that
    // changed the request ("press space, no wait"), so the whole utterance is a cancel.
    logical.broken = true
    let wasLive = logical.live == generation
    if wasLive { logical.live = nil }
    open[number] = logical
    var actions: [Action] = []
    if wasLive, !logical.ended, current == number, !logical.broken { actions += segment(in: number) }
    return actions + settle(number)
  }

  /// The endpoint passed and a segment never answered: the utterance is a cancel.
  mutating func expire(_ number: Int) -> [Action] {
    guard let logical = open[number], logical.ended else { return [] }
    return close(number, cancel: true)
  }

  mutating func cancelAll() -> [Action] {
    current = nil
    return open.keys.sorted().flatMap { close($0, cancel: true) }
  }

  /// The ended utterance whose segments all answered gives its one final.
  private mutating func settle(_ number: Int) -> [Action] {
    guard let logical = open[number], logical.ended, logical.segments.allSatisfy(\.done) else { return [] }
    return close(number, cancel: logical.broken)
  }

  private mutating func close(_ number: Int, cancel: Bool) -> [Action] {
    guard let logical = open.removeValue(forKey: number) else { return [] }
    if current == number { current = nil }
    let cancels = logical.segments.filter { !$0.done }.map { Action.cancelSegment($0.generation) }
    let text = cancel ? "" : logical.text
    let changed = !text.isEmpty && text != logical.sent
    let revision = max(1, logical.revision + (changed ? 1 : 0))
    return cancels + [.final(utterance: number, revision: revision, text: text)]
  }
}

/// Fix 11: whether microphone buffers still arrive while listening. Silent after 2 s without one,
/// flowing again at the next. Each change is reported once. Pure.
struct MicWatch {
  static let gap = 2.0
  private(set) var silent = false
  private var last: Double?

  /// Listening started or stopped: nothing is owed and the clock starts again.
  mutating func reset(at t: Double?) {
    last = t
    silent = false
  }

  /// A buffer arrived. Returns true when the microphone was silent until now.
  mutating func buffer(at t: Double) -> Bool {
    last = t
    guard silent else { return false }
    silent = false
    return true
  }

  /// A clock tick while listening. Returns true when the microphone just went silent.
  mutating func tick(at t: Double) -> Bool {
    guard let last, !silent, t - last >= Self.gap else { return false }
    silent = true
    return true
  }
}

/// Rolling on-device recognition: bounded tasks (segments) under one logical utterance, a unique
/// generation per task and exactly one final (an empty final is a cancel) per utterance.
/// Nothing is written to disk.
@available(macOS 14, *)
final class LiveAgentSpeech {
  private struct Recognition {
    let request: SFSpeechAudioBufferRecognitionRequest
    var task: SFSpeechRecognitionTask?
  }

  var onPartial: ((Int, Int, String) -> Void)?
  /// Utterance, revision, text, and the uptime when its sound ended (nil for a cancel).
  var onFinal: ((Int, Int, String, Double?) -> Void)?
  var onListening: ((Bool) -> Void)?
  var onFailure: ((String) -> Void)?
  var onLevel: ((Float) -> Void)?
  /// Speech started: the screen stream can warm up while the person talks.
  var onSpeechStart: (() -> Void)?
  /// Fix 4: the first quiet after speech, with the utterance and its last partial revision.
  var onQuiet: ((Int, Int) -> Void)?
  /// Why an utterance ended, just before its final: `silence`, `noise`, `cap` or `finish`.
  var onEnd: ((Int, String) -> Void)?
  /// Fix 11: false when no microphone buffer came for 2 s while listening, true when they return.
  var onMic: ((Bool) -> Void)?
  private var lastMeter: Double = 0
  // Speech queue.
  private var mic = MicWatch()
  private var ends: [Int: String] = [:]
  // Main thread.
  private var micTimer: Timer?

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
  // Main owns the microphone lifetime. The serial queue follows it in
  // cancellation order. A removed tap may still be copying its last buffer.
  private var engineGeneration: UInt64 = 0
  // Speech queue.
  private var audioGeneration: UInt64 = 0
  private var endpoint = SpeechEndpoint()
  private var preroll: [AVAudioPCMBuffer] = []
  private var prerollFrames: AVAudioFrameCount = 0
  private var log = SpeechUtterances()
  private var segments: [Int: Recognition] = [:]
  /// When each ended utterance's sound stopped, until its final goes out.
  private var spokeUntil: [Int: Double] = [:]
  private var taskRecognizer: SFSpeechRecognizer?

  static var authorized: Bool {
    SFSpeechRecognizer.authorizationStatus() == .authorized
      && AVCaptureDevice.authorizationStatus(for: .audio) == .authorized && LiveSpeech.hostDeclaresVoice()
  }

  static var available: Bool { authorized && makeRecognizer() != nil }

  /// Local vocabulary hints, never substitutions. "Lincoln" can be a real request.
  static let vocabulary = ["Persi", "Jarvis", "Persi Jarvis", "LinkedIn", "Google Chrome", "Safari", "TextEdit", "Finder",
                           "GitHub", "Gmail", "Slack", "YouTube", "Zoom", "Keynote", "Numbers"]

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
    // The echo tail can still finish after a permission change. listen() checks
    // running and authorization again before it opens an audio device.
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
    guard running, !muted, !speaking, engine == nil else { return }
    guard Self.authorized else { onFailure?("Check mic and speech access"); return }
    guard recognizer?.isAvailable == true else { onFailure?("Speech unavailable"); return }
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      onFailure?("No microphone input")
      return
    }
    let source = engineGeneration
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self, queue] buffer, _ in
      let t = ProcessInfo.processInfo.systemUptime
      let level = Self.level(buffer)
      guard let copy = Self.copy(buffer) else { return }
      queue.async { [weak self] in
        self?.process(copy, level: level, at: t, source: source)
      }
    }
    do {
      engine.prepare()
      try engine.start()
    } catch {
      input.removeTap(onBus: 0)
      silenceEngine()
      onFailure?("Mic could not start")
      return
    }
    self.engine = engine
    let started = ProcessInfo.processInfo.systemUptime
    queue.async { [weak self] in self?.mic.reset(at: started) }
    micTimer?.invalidate()
    micTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.checkMic(source) }
    observer = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
    ) { [weak self] _ in
      // A new input device: re-arm with its format.
      guard let self, self.engineGeneration == source else { return }
      self.silenceEngine()
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.listen() }
    }
    onListening?(true)
  }

  /// Fix 11: a tick on the speech queue, in order with the buffers it measures.
  private func checkMic(_ source: UInt64) {
    let t = ProcessInfo.processInfo.systemUptime
    queue.async { [weak self] in
      guard let self, source == self.audioGeneration, self.mic.tick(at: t) else { return }
      DispatchQueue.main.async {
        guard self.engineGeneration == source else { return }
        self.onMic?(false)
      }
    }
  }

  private func silenceEngine() {
    micTimer?.invalidate()
    micTimer = nil
    engineGeneration &+= 1
    let next = engineGeneration
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    if let engine {
      engine.inputNode.removeTap(onBus: 0)
      engine.stop()
      self.engine = nil
      onListening?(false)
    }
    queue.async { [weak self] in
      self?.cancelAll()
      self?.audioGeneration = next
      // A deliberate stop owes no warning; listening again starts the clock again.
      self?.mic.reset(at: nil)
    }
  }

  // MARK: Speech queue

  private func cancelAll() {
    apply(log.cancelAll())
    for recognition in segments.values { recognition.task?.cancel() }
    segments.removeAll()
    spokeUntil.removeAll()
    ends.removeAll()
    endpoint.reset()
    preroll.removeAll()
    prerollFrames = 0
  }

  private func process(_ buffer: AVAudioPCMBuffer, level: Float, at t: Double, source: UInt64) {
    guard source == audioGeneration else { return }
    if mic.buffer(at: t) {
      DispatchQueue.main.async { [weak self] in
        guard let self, self.engineGeneration == source else { return }
        self.onMic?(true)
      }
    }
    if t - lastMeter >= 0.1 {
      lastMeter = t
      DispatchQueue.main.async { [weak self] in
        guard let self, self.engineGeneration == source else { return }
        self.onLevel?(level)
      }
    }
    let event = endpoint.feed(level, at: t)
    switch event {
    case .start:
      apply(log.speechStarted())
      DispatchQueue.main.async { [weak self] in
        guard let self, self.engineGeneration == source else { return }
        self.onSpeechStart?()
      }
    case .rollover: apply(log.rollover())
    default: break
    }
    if endpoint.takeQuiet(), let number = log.current {
      let revision = log.revision(of: number)
      if revision >= 1 {
        DispatchQueue.main.async { [weak self] in
          guard let self, self.engineGeneration == source else { return }
          self.onQuiet?(number, revision)
        }
      }
    }
    if let live = log.liveSegment, let recognition = segments[live] {
      recognition.request.append(buffer)
    } else if log.current == nil {
      preroll.append(buffer)
      prerollFrames += buffer.frameLength
      let limit = AVAudioFrameCount(buffer.format.sampleRate * 0.35)
      while prerollFrames > limit, !preroll.isEmpty { prerollFrames -= preroll.removeFirst().frameLength }
    }
    if case .end = event { endAudio(until: endpoint.spokeUntil, reason: endpoint.lastEnd) }
  }

  /// A deliberate click ends audio for the displayed utterance only. The
  /// recognizer still owes a final. A click is not a speech-end measurement.
  func finishDictation(_ number: Int) {
    queue.async { [weak self] in
      guard let self, self.log.current == number else { return }
      self.endpoint.reset()
      self.endAudio(until: nil, reason: "finish")
    }
  }

  private func endAudio(until: Double?, reason: String) {
    guard let number = log.current else { return }
    spokeUntil[number] = until
    ends[number] = reason
    apply(log.speechEnded())
    queue.asyncAfter(deadline: .now() + 2) { [weak self] in
      guard let self else { return }
      self.apply(self.log.expire(number))
    }
  }

  /// Runs what the utterance log decided, on the speech queue.
  private func apply(_ actions: [SpeechUtterances.Action]) {
    for action in actions {
      switch action {
      case .startSegment(let generation): startSegment(generation)
      case .endSegment(let generation): segments[generation]?.request.endAudio()
      case .cancelSegment(let generation):
        segments[generation]?.task?.cancel()
        segments[generation] = nil
      case .partial(let number, let revision, let text):
        let source = audioGeneration
        DispatchQueue.main.async { [weak self] in
          guard let self, self.engineGeneration == source else { return }
          self.onPartial?(number, revision, text)
        }
      case .final(let number, let revision, let text):
        let until = spokeUntil.removeValue(forKey: number)
        let reason = ends.removeValue(forKey: number)
        let ended = text.isEmpty ? nil : until
        let source = audioGeneration
        DispatchQueue.main.async { [weak self] in
          guard let self else { return }
          // Close a pending partial even on mute, but never act on its words.
          let current = self.engineGeneration == source
          if current, !text.isEmpty, let reason { self.onEnd?(number, reason) }
          self.onFinal?(number, revision, current ? text : "", current ? ended : nil)
        }
      }
    }
  }

  private func startSegment(_ generation: Int) {
    guard let recognizer = taskRecognizer, recognizer.isAvailable else {
      apply(log.failed(generation))
      return
    }
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    request.contextualStrings = Self.vocabulary
    for buffer in preroll { request.append(buffer) }
    preroll.removeAll()
    prerollFrames = 0
    var recognition = Recognition(request: request)
    recognition.task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      // The recognizer delivers on the speech queue.
      self?.handle(generation, result, error)
    }
    segments[generation] = recognition
  }

  private func handle(_ generation: Int, _ result: SFSpeechRecognitionResult?, _ error: Error?) {
    guard segments[generation] != nil else { return }
    if let result {
      let text = AgentText.line(result.bestTranscription.formattedString, max: AgentWire.maxText)
      apply(log.result(generation, text: text, isFinal: result.isFinal))
      if result.isFinal { segments[generation] = nil }
      return
    }
    if error != nil {
      apply(log.failed(generation))
      segments[generation]?.task?.cancel()
      segments[generation] = nil
    }
  }
}
