import AVFoundation
import Speech
import CoreAudio
import os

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
  // Quiet is first detected at the end of a buffer. Leave room for that
  // delay while still tolerating a 400 ms pause inside a sentence.
  static let silence = 0.45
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
  private var startupPeak: Float = -100
  private var startupFall: Float = 0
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

  private mutating func measureStartup(_ raw: Float) {
    // Digital silence measures -140 dBFS. Keep it on the same scale as
    // the initial peak so the first quiet slice cannot count as a fall.
    let db = raw.isFinite ? max(raw, -100) : -100
    startupPeak = max(startupPeak, db)
    startupFall = max(startupFall, startupPeak - db)
  }

  mutating func feed(_ raw: Float, at t: Double, slices: () -> [Float] = { [] }) -> Event? {
    let level = raw.isFinite ? max(raw, -100) : -100
    let start = startedAt ?? t
    startedAt = start
    defer { previous = level }
    // The first sound can be the request itself. Learning it as room noise
    // raises the threshold above the rest of a short command. Let loud input
    // pass the normal sustained-speech test, even during calibration.
    if !speaking && t - start < Self.calibration && level <= threshold {
      if level > -90 { floor += (level - floor) * 0.3 }
      above = nil
      return nil
    }
    guard speaking else {
      guard level > threshold else {
        if level > -90 { floor += (level - floor) * 0.1 }
        above = nil
        return nil
      }
      let first = above ?? t
      if first - start < Self.calibration {
        // A mic warming up can rise from silence to room noise. Wait for
        // a dip after a peak, not just a rise. Preroll keeps the first word.
        if above == nil { startupPeak = -100; startupFall = 0 }
        // A sound that began during calibration may still need the next
        // buffer's syllable, even when the quiet calibration window is over.
        if startupFall <= Self.steadySpread {
          let levels = slices()
          if levels.isEmpty { measureStartup(level) }
          else { for db in levels { measureStartup(db) } }
        }
        if startupFall <= Self.steadySpread {
          above = first
          if t - first >= Self.calibration {
            floor = level
            above = nil
          }
          return nil
        }
      }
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

  /// A stop is owed: the open utterances finish and no new one opens.
  private(set) var closing = false

  mutating func finish() -> [Action] {
    closing = true
    return speechEnded()
  }

  mutating func speechStarted() -> [Action] {
    guard !closing else { return [] }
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
    closing = false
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

/// A route can briefly disappear when a headset switches to duplex audio. Only a
/// sustained stream resets the budget, so a flapping device cannot re-arm forever.
struct MicRecovery {
  private(set) var retries = 0
  static let stableSeconds = 5.0
  private var first: Double?

  mutating func received(at t: Double) -> Bool {
    if first == nil { first = t; return true }
    if let first, t - first >= Self.stableSeconds { retries = 0 }
    return false
  }

  mutating func retry(authorized: Bool) -> Double? {
    first = nil
    let delays = [0.2, 0.5, 1.0]
    guard authorized, retries < delays.count else { return nil }
    defer { retries += 1 }
    return delays[retries]
  }

  static func valid(rate: Double, channels: UInt32) -> Bool {
    rate.isFinite && rate > 0 && rate <= Double(UInt32.max) && channels > 0
  }

  static func usable(_ format: AVAudioFormat) -> Bool {
    format.commonFormat == .pcmFormatFloat32 && valid(rate: format.sampleRate, channels: format.channelCount)
  }

  static func usable(_ buffer: AVAudioPCMBuffer) -> Bool {
    buffer.frameLength > 0 && buffer.frameLength <= buffer.frameCapacity && usable(buffer.format)
  }
}

enum MicRoute: String {
  case bluetooth, internalMic, other

  static func current() -> MicRoute {
    func property(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> UInt32? {
      var address = AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
                                               mElement: kAudioObjectPropertyElementMain)
      var raw: UInt32 = 0, size = UInt32(MemoryLayout<UInt32>.size)
      guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &raw) == noErr else { return nil }
      return raw
    }
    guard let id = property(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyDefaultInputDevice),
          let transport = property(id, kAudioDevicePropertyTransportType) else { return .other }
    switch transport {
    case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE: return .bluetooth
    case kAudioDeviceTransportTypeBuiltIn: return .internalMic
    default: return .other
    }
  }

  var failure: String {
    switch self {
    case .bluetooth: return "Bluetooth mic failed. Pick the Mac mic in Sound or type."
    case .internalMic: return "Mac mic failed. Check Sound → Input or type."
    case .other: return "No mic input. Check Sound → Input or type."
    }
  }
}

/// Every call and both callbacks run on the speech queue.
protocol SpeechSegment: AnyObject {
  func append(_ buffer: AVAudioPCMBuffer)   // native-rate Float32, as the tap delivers it
  func endAudio()                           // the backend still owes one final or one failure
  func cancel()                             // nothing may be reported after this
}
struct SpeechSegmentEvents {
  let result: (_ text: String, _ isFinal: Bool) -> Void
  let failed: (_ unavailable: Bool) -> Void // true: the backend itself is down, not "no speech"
}
protocol SpeechBackend: AnyObject {
  var id: String { get }
  var ready: Bool { get }                   // main thread, never prompts
  func segment(on queue: DispatchQueue, preroll: [AVAudioPCMBuffer],
               events: SpeechSegmentEvents) -> SpeechSegment?   // nil: cannot start
}

/// Optional for a segment: how it heard, for the final's trace. Speech queue. Never words.
protocol SpeechSegmentTrace: AnyObject {
  /// Uptime when this segment's first audio left the Mac.
  var firstSent: Double? { get }
  /// The backend id whose text this segment reports.
  var producer: String { get }
  /// Why this segment used the recognizer on this Mac in place of its backend.
  var fallback: String? { get }
}

/// One utterance's trace, handed over just before its final. Uptimes; never words.
struct SpeechTrace: Equatable {
  var firstPartial: Double?
  var firstSent: Double?
  var speech: String?
  var fallback: String?

  /// A segment of the utterance is done: how it heard joins the trace. The first send and the
  /// first fallback stand, except that lost words always do; the last segment names the producer.
  mutating func note(_ segment: SpeechSegmentTrace) {
    if firstSent == nil { firstSent = segment.firstSent }
    speech = segment.producer
    if let reason = segment.fallback, fallback == nil || reason == "lost" { fallback = reason }
  }
}

/// What Apple's recognizer, and so the Speech Recognition grant, is to a speech backend.
enum AppleSpeechRole: Equatable {
  /// Apple's recognizer hears every request: without the grant there is no voice.
  case required
  /// Another backend hears; Apple's recognizer stands in only for a turn it cannot serve. The
  /// grant is still reported and offered, as the backup, but voice runs without it.
  case backup
  /// The backend replaces Apple's recognizer: the grant is neither reported nor asked for.
  case none

  /// The one decision, keyed on the speech backend id the desktop sent in hello. `fellBack` is
  /// true once a chosen backend was given up for Apple's recognizer. Pure; CloudSpeechTests pins it.
  static func of(_ backend: String?, fellBack: Bool) -> AppleSpeechRole {
    if fellBack { return .required }
    switch backend {
    case nil, "apple": return .required
    case "openai-realtime": return .backup
    // A backend chosen to replace Apple's recognizer, such as the local speech model.
    default: return .none
    }
  }

  /// The role for the backend the desktop chose in hello.
  static var current: AppleSpeechRole {
    if #available(macOS 14, *) { return LiveAgentSpeech.appleRole }
    return .required
  }
}

/// The on-device recognizer. Its recognizer delivers on the speech queue, so segments need no hop.
@available(macOS 14, *)
final class AppleSpeechBackend: SpeechBackend {
  let id = "apple"
  /// Speech queue. Main owns the recognizer's lifetime and hands each new one over here.
  var recognizer: SFSpeechRecognizer?

  var ready: Bool { LiveAgentSpeech.appleReady }

  func segment(on queue: DispatchQueue, preroll: [AVAudioPCMBuffer],
               events: SpeechSegmentEvents) -> SpeechSegment? {
    guard let recognizer, recognizer.isAvailable else { return nil }
    return AppleSpeechSegment(backend: self, recognizer: recognizer, preroll: preroll, events: events)
  }
}

@available(macOS 14, *)
private final class AppleSpeechSegment: SpeechSegment {
  private static let trace = Logger(subsystem: "dev.persi.jarvis", category: "speech")
  private let backend: AppleSpeechBackend
  private let events: SpeechSegmentEvents
  private let request = SFSpeechAudioBufferRecognitionRequest()
  private var task: SFSpeechRecognitionTask?
  private var done = false

  init(backend: AppleSpeechBackend, recognizer: SFSpeechRecognizer, preroll: [AVAudioPCMBuffer],
       events: SpeechSegmentEvents) {
    self.backend = backend
    self.events = events
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    request.taskHint = .dictation
    request.contextualStrings = LiveAgentSpeech.vocabulary
    for buffer in preroll { request.append(buffer) }
    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      // The recognizer delivers on the speech queue.
      self?.handle(result, error)
    }
  }

  func append(_ buffer: AVAudioPCMBuffer) { request.append(buffer) }

  func endAudio() { request.endAudio() }

  func cancel() {
    done = true
    task?.cancel()
  }

  private func handle(_ result: SFSpeechRecognitionResult?, _ error: Error?) {
    guard !done else { return }
    if let result {
      let text = AgentText.line(result.bestTranscription.formattedString, max: AgentWire.maxText)
      if result.isFinal { done = true }
      events.result(text, result.isFinal)
      return
    }
    if let error {
      let ns = error as NSError
      Self.trace.notice("recognizer error=\(ns.code)")
      // Read now: stop() may have taken the recognizer since this segment started.
      let unavailable = LiveAgentSpeech.recognizerUnavailable(
        domain: ns.domain, code: ns.code, available: backend.recognizer?.isAvailable == true)
      done = true
      events.failed(unavailable)
      task?.cancel()
    }
  }
}

/// A chosen backend this helper cannot run: it only names what Apple's recognizer stands in for.
final class MissingSpeechBackend: SpeechBackend {
  let id: String
  let ready = false
  init(id: String) { self.id = id }
  func segment(on queue: DispatchQueue, preroll: [AVAudioPCMBuffer], events: SpeechSegmentEvents) -> SpeechSegment? { nil }
}

/// Rolling on-device recognition: bounded tasks (segments) under one logical utterance, a unique
/// generation per task and exactly one final (an empty final is a cancel) per utterance.
/// Nothing is written to disk.
@available(macOS 14, *)
final class LiveAgentSpeech {
  var onPartial: ((Int, Int, String) -> Void)?
  /// Utterance, revision, text, and the uptime when its sound ended (nil for a cancel).
  var onFinal: ((Int, Int, String, Double?) -> Void)?
  var onListening: ((Bool) -> Void)?
  var onFailure: ((String) -> Void)?
  var onLevel: ((Float) -> Void)?
  /// Speech started: the screen stream can warm up while the person talks.
  var onSpeechStart: (() -> Void)?
  /// After `finishOpen`: every open utterance gave its final.
  var onDrained: (() -> Void)?
  /// Fix 4: the first quiet after speech, with the utterance and its last partial revision.
  var onQuiet: ((Int, Int) -> Void)?
  /// Why an utterance ended, just before its final: `silence`, `noise`, `cap` or `finish`.
  var onEnd: ((Int, String) -> Void)?
  /// Fix 11: false when no microphone buffer came for 2 s while listening, true when they return.
  var onMic: ((Bool) -> Void)?
  var onNoSpeech: (() -> Void)?
  /// Utterance and its trace, on main just before its `onFinal`.
  var onTrace: ((Int, SpeechTrace) -> Void)?
  /// Inline voice checks report a mid-check recognizer drop immediately as noRecognizer instead of
  /// letting an empty final read as sound without words.
  var reportRecognizerFailure = false
  private var lastMeter: Double = 0
  // Speech queue.
  private var mic = MicWatch()
  private var ends: [Int: String] = [:]
  // Main thread.
  private var micTimer: Timer?

  /// The speech queue. A backend that keeps its own state confines it here.
  let queue = DispatchQueue(label: "persi.agent.speech", qos: .userInitiated)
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
  /// Speech queue: the drain after `finishOpen` was reported.
  private var drainSent = false
  private var retryWork: DispatchWorkItem?
  private var route = MicRoute.other
  private var recovery = MicRecovery()
  private var startedAt = 0.0
  private static let trace = Logger(subsystem: "dev.persi.jarvis", category: "speech")
  // The speech queue signals the first buffer, then sustained input, once per engine.
  private var speechBegan = 0.0
  private var firstBuffer: Double?
  private var stableInput = false
  private var waitingForSpeech = true
  // Main owns the microphone lifetime. The serial queue follows it in
  // cancellation order. A removed tap may still be copying its last buffer.
  private var engineGeneration: UInt64 = 0
  // Speech queue.
  private var audioGeneration: UInt64 = 0
  private var endpoint = SpeechEndpoint()
  private var preroll: [AVAudioPCMBuffer] = []
  private var prerollFrames: AVAudioFrameCount = 0
  private var log = SpeechUtterances()
  private var segments: [Int: SpeechSegment] = [:]
  /// When each ended utterance's sound stopped, until its final goes out.
  private var spokeUntil: [Int: Double] = [:]
  /// Each utterance's trace until its final, and the utterance each live segment belongs to.
  private var traces: [Int: SpeechTrace] = [:]
  private var owners: [Int: Int] = [:]
  /// Holds the recognizer main hands over, so another backend can build Apple segments from it.
  let apple = AppleSpeechBackend()
  /// GPT-Live voice (1953): every tap buffer as 24 kHz mono PCM16, while the engine listens. Nil
  /// sends nothing. Speech queue; set it with `setVoiceTap`.
  private var voiceTap: ((Data) -> Void)?
  private let voicePCM = SpeechPCM24k()
  /// Speech queue. Replace it only before `start()`.
  lazy var backend: SpeechBackend = apple
  private var reportedRecognizerFailure = false

  /// Why listening could not start. The voice check gives each its own signal.
  static let noAccess = "Check mic and speech access"
  static let noRecognizer = "Speech unavailable"
  static let noInput = "No microphone input"
  static let noStart = "Mic could not start"

  /// In inline voice-check mode, an authorized startup recognizer outage must report `noRecognizer`
  /// immediately rather than calling `onMic(false)` for generic microphone recovery. Pure.
  static func immediateRecoveryFailure(
    reportRecognizerFailure: Bool,
    recognition: Bool,
    authorized: Bool
  ) -> String? {
    guard reportRecognizerFailure, recognition, authorized else { return nil }
    return noRecognizer
  }

  /// Whether a recognition task failure means the on-device recognizer itself dropped out or
  /// failed, rather than ordinary no-speech/noise or cancellation. Pure.
  static func recognizerUnavailable(domain: String, code: Int, available: Bool) -> Bool {
    if !available { return true }
    // kLSRErrorDomain (SFSpeechRecognitionTask.h): 102 = assets missing, 201 = Siri/Dictation disabled,
    // 300 = recognizer init failed; 301 = cancelled.
    if domain == "kLSRErrorDomain" {
      return code == 102 || code == 201 || code == 300
    }
    // kAFAssistantErrorDomain: 1110 = no speech detected, 203 = retry/empty, 216/301 = cancelled.
    if domain == "kAFAssistantErrorDomain" {
      if code == 1110 || code == 203 || code == 216 || code == 301 { return false }
      return true
    }
    if domain == NSCocoaErrorDomain && code == NSUserCancelledError { return false }
    if domain == "SFSpeechErrorDomain" { return true }
    return false
  }

  // MARK: Backend choice (main thread)

  /// The backend the desktop chose. Nil is Apple's recognizer.
  private(set) static var chosen: SpeechBackend?
  /// Why the chosen backend was given up for Apple's (snake_case), nil while it is in use.
  private(set) static var fallback: String?
  /// The chosen backend was given up: its id and the reason. Called once per choice.
  static var onFallback: ((String, String) -> Void)?
  /// A cloud backend that hears with Apple's recognizer under it as the backup, by id; nil otherwise.
  private(set) static var cloud: String?
  /// Apple's recognizer does the work or backs it up: it is the choice, or the choice could not run.
  static var usesApple: Bool { chosen == nil || fallback != nil }
  /// What Apple's recognizer is to the backend in use.
  static var appleRole: AppleSpeechRole { AppleSpeechRole.of(chosen?.id ?? cloud, fellBack: fallback != nil) }
  /// The cloud backend holds a secret it can send audio with. Main; set from the link's key events.
  static var cloudKey = false
  /// Shown when OpenAI cannot hear and Speech Recognition is not allowed for its backup.
  static let noBackup = "OpenAI speech is not available and Speech Recognition is off, so nothing can hear you. Allow Speech Recognition or type."
  /// The Speech Recognition grant. Tests replace it; nothing else does.
  static var speechStatus: () -> SFSpeechRecognizerAuthorizationStatus = { SFSpeechRecognizer.authorizationStatus() }
  /// Shown when the chosen backend was given up and Apple's recognizer is not allowed either.
  static let noFallback = "The local speech model could not start. Allow Speech Recognition or type."
  static let localNotReady = "The local speech model is not ready. Type instead."
  static let fallbackNote = "The local speech model could not start. Using Apple speech on this Mac."

  static func choose(_ backend: SpeechBackend?, cloud: String? = nil) {
    chosen = backend
    self.cloud = backend == nil ? cloud : nil
    cloudKey = false
    fallback = nil
  }

  /// Gives the chosen backend up for Apple's recognizer, visibly and never for a cloud service.
  static func fallBack(_ reason: String) {
    guard let chosen, fallback == nil else { return }
    fallback = reason
    trace.notice("speech fallback from=\(chosen.id, privacy: .public) reason=\(reason, privacy: .public)")
    onFallback?(chosen.id, reason)
  }

  /// Speech Recognition is required only when Apple's recognizer does the work. As a backup it
  /// helps when allowed and never stops voice when it is not.
  static var speechAccess: Bool { appleRole != .required || speechStatus() == .authorized }
  static var appleReady: Bool { speechStatus() == .authorized && makeRecognizer() != nil }

  /// Replaced in CloudSpeechTests to exercise the real listen() gate without touching audio hardware.
  static var micAuthorized: () -> Bool = {
    AVCaptureDevice.authorizationStatus(for: .audio) == .authorized && LiveSpeech.hostDeclaresVoice()
  }

  static var authorized: Bool {
    #if LIVE_SPEECH_FIXTURE
    if fixtureAudio != nil { return speechAccess }
    #endif
    return speechAccess && micAuthorized()
  }

  /// With Apple as the backup, a turn neither OpenAI nor the recognizer here can serve fails on its own.
  static var available: Bool {
    guard authorized else { return false }
    switch appleRole {
    case .required: return makeRecognizer() != nil
    case .backup:
      // The recognizer is looked for only when nothing else can hear.
      return cloudKey || canHear(.backup, recognizer: speechStatus() == .authorized && makeRecognizer() != nil,
                                 cloudKey: false)
    case .none: return chosen?.ready == true
    }
  }

  /// On OpenAI speech, whether the next turn has something to hear it, read every second while
  /// listening: a key, or Speech Recognition allowed for the recognizer here. Cheap: no recognizer
  /// is made; `listen()` checks the recognizer itself.
  static var backupHears: Bool { canHear(.backup, recognizer: speechStatus() == .authorized, cloudKey: cloudKey) }

  /// The one check before anything listens: something must hear. As the backup, that is OpenAI with
  /// a key or an allowed recognizer here; when Apple is required, only the recognizer. Persi Jarvis
  /// never opens the microphone with neither. Pure.
  static func canHear(_ role: AppleSpeechRole, recognizer: Bool, cloudKey: Bool) -> Bool {
    switch role {
    case .required: return recognizer
    case .backup: return cloudKey || recognizer
    case .none: return true
    }
  }

  /// A turn OpenAI could not serve, with no recognizer here and no key for the next turn: nothing
  /// can hear, so voice ends with the reason; it is never an untraced empty final. Pure.
  static func noHearing(cloud: Bool, appleRecognizer: Bool, cloudKey: Bool) -> Bool {
    cloud && !canHear(.backup, recognizer: appleRecognizer, cloudKey: cloudKey)
  }

  static var unavailableReason: String {
    if !micAuthorized() && AVCaptureDevice.authorizationStatus(for: .audio) != .authorized {
      return "Allow microphone access or type."
    }
    if !usesApple {
      if !micAuthorized() { return "Voice is unavailable in this build. Type instead." }
      return localNotReady
    }
    if speechStatus() != .authorized && appleRole == .required {
      return fallback == nil ? "Allow Speech Recognition or type." : noFallback
    }
    if !micAuthorized() { return "Voice is unavailable in this build. Type instead." }
    if appleRole == .backup {
      return speechStatus() == .authorized ? "Speech is unavailable. Try again or type." : noBackup
    }
    let options = recognizers()
    if options.isEmpty { return "Speech is unavailable for this language. Type instead." }
    if !options.contains(where: { $0.supportsOnDeviceRecognition }) {
      return "Set up on-device Dictation in Keyboard or type."
    }
    return "Speech is unavailable. Try again or type."
  }

  /// Spelling hints for both recognizers. Never substitute text or expand a command in dictation;
  /// `JarvisTerms` fixes only the command shapes it lists.
  static let vocabulary = ["Persi", "Jarvis", "Persi Jarvis", "LinkedIn", "Google Chrome", "Safari", "TextEdit", "Finder",
                           "GitHub", "Gmail", "Slack", "YouTube", "Zoom", "Keynote", "Numbers",
                           "Cloudflare", "Kubernetes", "SpecWeave", "Higgsfield", "OpenAI", "VS Code"]

  private static func recognizers() -> [SFSpeechRecognizer] {
    [SFSpeechRecognizer(locale: .current), SFSpeechRecognizer(locale: Locale(identifier: "en-US"))].compactMap { $0 }
  }

  private static func makeRecognizer() -> SFSpeechRecognizer? {
    recognizers().first { $0.supportsOnDeviceRecognition && $0.isAvailable }
  }

  static func level(_ buffer: AVAudioPCMBuffer, frames: Range<Int>? = nil) -> Float {
    guard MicRecovery.usable(buffer), let data = buffer.floatChannelData else { return -100 }
    let samples = frames ?? 0..<Int(buffer.frameLength)
    guard !samples.isEmpty, samples.lowerBound >= 0, samples.upperBound <= Int(buffer.frameLength) else { return -100 }
    let count = samples.count
    let stride = buffer.format.isInterleaved ? Int(buffer.format.channelCount) : 1
    var sum: Float = 0
    for index in samples {
      let sample = data[0][index * stride]
      sum += sample * sample
    }
    return 20 * log10(max(sqrt(sum / Float(count)), 1e-7))
  }

  // A Bluetooth callback can span 100 ms. Its average hides the rise and
  // fall of a syllable. During startup, compare complete 10 ms slices only.
  static func onsetSlices(_ buffer: AVAudioPCMBuffer) -> [Float] {
    guard MicRecovery.usable(buffer) else { return [] }
    let width = max(1, Int(buffer.format.sampleRate * 0.01))
    let count = Int(buffer.frameLength) / width
    guard count >= 2 else { return [] }
    return (0..<count).map { i in level(buffer, frames: i * width..<(i + 1) * width) }
  }

  static func copy(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
    guard MicRecovery.usable(buffer),
          let copy = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength),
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

  /// GPT-Live voice: hands each listened buffer, resampled, to `tap` on the speech queue; nil stops it.
  /// The engine runs only while listening and not while a line plays, so neither sends anything.
  func setVoiceTap(_ tap: ((Data) -> Void)?) {
    queue.async { [weak self] in self?.voiceTap = tap }
  }

  /// `playing` says whether a spoken line is current. A hold that no line and no tail explains
  /// was left by a line whose end never arrived; it must not keep the engine off.
  func start(playing: Bool = false) {
    guard !running else { return }
    running = true
    recovery = MicRecovery()
    if Self.staleHold(speaking: speaking, tailPending: resumeWork != nil, playing: playing) { speaking = false }
    // Only a chosen backend is set here: with none, whatever the helper installed stays.
    let chosen = Self.chosen
    let backend: SpeechBackend = Self.usesApple ? apple : chosen ?? apple
    queue.async { [weak self] in
      self?.reportedRecognizerFailure = false
      if chosen != nil { self?.backend = backend }
    }
    #if LIVE_SPEECH_FIXTURE
    if let clip = Self.fixtureAudio {
      recognizer = Self.usesApple && Self.speechStatus() == .authorized ? Self.makeRecognizer() : nil
      recognizer?.queue = operations
      let recognizer = self.recognizer
      queue.async { [weak self] in self?.apple.recognizer = recognizer }
      feed(clip)
      return
    }
    #endif
    listen()
  }

  #if LIVE_SPEECH_FIXTURE
  /// Compiled only into the offline fixture. When set, `start` takes these buffers in place of
  /// the microphone tap, at the pace a tap delivers them, then digital silence until stopped.
  /// No audio device is opened and no grant is asked for; everything after the tap is the same.
  static var fixtureAudio: [AVAudioPCMBuffer]?

  private func feed(_ clip: [AVAudioPCMBuffer]) {
    guard Self.canHear(Self.appleRole, recognizer: recognizer?.isAvailable == true, cloudKey: Self.cloudKey) else {
      onFailure?(Self.appleRole == .backup ? Self.noBackup : Self.noRecognizer)
      return
    }
    guard let first = clip.first, let quiet = AVAudioPCMBuffer(pcmFormat: first.format, frameCapacity: 1024) else {
      onFailure?(Self.noInput)
      return
    }
    quiet.frameLength = 1024
    let source = engineGeneration
    startedAt = ProcessInfo.processInfo.systemUptime
    queue.async { [weak self, startedAt] in
      self?.mic.reset(at: startedAt)
      self?.firstBuffer = nil
      self?.stableInput = false
      self?.waitingForSpeech = true
    }
    Thread.detachNewThread { [weak self, queue] in
      var next = 0
      while true {
        var live = false
        DispatchQueue.main.sync { live = self?.running == true && self?.engineGeneration == source }
        guard live else { return }
        let buffer = next < clip.count ? clip[next] : quiet
        next += 1
        let t = ProcessInfo.processInfo.systemUptime
        let level = Self.level(buffer)
        guard let copy = Self.copy(buffer) else { return }
        queue.async { [weak self] in self?.process(copy, level: level, at: t, source: source) }
        Thread.sleep(forTimeInterval: Double(buffer.frameLength) / buffer.format.sampleRate)
      }
    }
  }
  #endif

  func stop() {
    running = false
    // The echo tail can still finish after a permission change. listen() checks
    // running and authorization again before it opens an audio device.
    silenceEngine()
    recognizer = nil
    queue.async { [weak self] in self?.apple.recognizer = nil }
  }

  func setMuted(_ on: Bool) {
    muted = on
    if on { silenceEngine() } else if engine == nil && retryWork == nil {
      recovery = MicRecovery()
      listen()
    }
  }

  /// Fully off while the voice speaks: the tap is removed and the open utterance cancelled.
  func suspend() {
    speaking = true
    resumeWork?.cancel()
    resumeWork = nil
    silenceEngine()
  }

  /// Only a hold with no line playing and no tail pending is stale. Clearing any other would
  /// open the engine while Persi's own voice, or its echo, can still be heard.
  static func staleHold(speaking: Bool, tailPending: Bool, playing: Bool) -> Bool {
    speaking && !tailPending && !playing
  }

  /// Persi's line has ended and the engine waits out its short tail.
  var tailPending: Bool { resumeWork != nil }

  /// Back on after the voice stops plus a short tail, so its echo is never heard as a request.
  func resume(after tail: TimeInterval) {
    resumeWork?.cancel()
    let work = DispatchWorkItem { [weak self] in
      self?.resumeWork = nil
      self?.speaking = false
      self?.listen()
    }
    resumeWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + tail, execute: work)
  }

  private func recover(_ source: UInt64, _ stage: String, code: Int = 0, recognition: Bool = false) {
    guard running, !muted, !speaking, engineGeneration == source else { return }
    recoverAttempt(
      stage: stage,
      code: code,
      recognition: recognition,
      authorized: Self.authorized,
      unavailable: Self.unavailableReason
    )
  }

  /// Runs one recovery decision on an active listener, returning whether a retry was scheduled.
  /// Exposed internally so tests can verify callback ordering without opening a microphone.
  @discardableResult
  func recoverAttempt(
    stage: String,
    code: Int = 0,
    recognition: Bool = false,
    authorized: Bool,
    unavailable: String,
    scheduleRetry: Bool = true
  ) -> Bool {
    silenceEngine()
    let next = engineGeneration
    if let immediate = Self.immediateRecoveryFailure(
      reportRecognizerFailure: reportRecognizerFailure,
      recognition: recognition,
      authorized: authorized
    ) {
      Self.trace.notice("mic \(stage, privacy: .public) code=\(code) immediate")
      onFailure?(immediate)
      return false
    }
    let delay = recovery.retry(authorized: authorized)
    Self.trace.notice("mic \(stage, privacy: .public) code=\(code) retry=\(self.recovery.retries)")
    guard let delay else {
      onFailure?(!authorized || recognition ? unavailable : route.failure)
      return false
    }
    onMic?(false)
    if scheduleRetry {
      let work = DispatchWorkItem { [weak self] in
        guard let self, self.engineGeneration == next else { return }
        self.retryWork = nil
        self.listen()
      }
      retryWork = work
      DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }
    return true
  }

  private func listen() {
    guard running, !muted, !speaking, engine == nil, retryWork == nil else { return }
    guard Self.authorized else { onFailure?(Self.unavailableReason); return }
    let source = engineGeneration
    if Self.usesApple {
      // As the backup, the recognizer runs only when allowed; without it OpenAI hears alone.
      // A grant revoked since the last turn drops the cached recognizer too.
      if recognizer?.isAvailable != true || Self.speechStatus() != .authorized {
        recognizer = Self.speechStatus() == .authorized ? Self.makeRecognizer() : nil
        recognizer?.queue = operations
        let recognizer = self.recognizer
        queue.async { [weak self] in self?.apple.recognizer = recognizer }
      }
      // Every engine open and resume (start, unmute, after Persi speaks, route recovery) comes here.
      guard Self.canHear(Self.appleRole, recognizer: recognizer != nil, cloudKey: Self.cloudKey) else {
        if Self.appleRole == .backup { onFailure?(Self.noBackup) } else { recover(source, "recognizer", recognition: true) }
        return
      }
    }
    startedAt = ProcessInfo.processInfo.systemUptime
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let hardware = input.inputFormat(forBus: 0)
    let current = MicRoute.current()
    if current != .other || recovery.retries == 0 { route = current }
    // A route change can invalidate the tap bus independently of the hardware input.
    // A zero-rate output must never reach installTap, which can raise an exception.
    guard MicRecovery.valid(rate: hardware.sampleRate, channels: hardware.channelCount),
          MicRecovery.usable(input.outputFormat(forBus: 0)) else {
      recover(source, "format")
      return
    }
    observer = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
    ) { [weak self] _ in
      // Avoid re-entering start() from a synchronous notification.
      DispatchQueue.main.async { self?.recover(source, "route") }
    }
    queue.async { [weak self, startedAt] in
      self?.mic.reset(at: startedAt)
      self?.firstBuffer = nil
      self?.stableInput = false
      self?.waitingForSpeech = true
    }
    // A nil format follows the input node even if Bluetooth renegotiates after the check.
    // Recognition accepts the native PCM buffer directly, including 24 kHz mono.
    input.installTap(onBus: 0, bufferSize: 1024, format: nil) { [weak self, queue] buffer, _ in
      let t = ProcessInfo.processInfo.systemUptime
      guard let copy = Self.copy(buffer) else { return }
      queue.async { [weak self] in
        self?.process(copy, level: Self.level(copy), at: t, source: source)
      }
    }
    self.engine = engine
    do {
      engine.prepare()
      try engine.start()
    } catch {
      recover(source, "start", code: (error as NSError).code)
      return
    }
    Self.trace.info("mic started route=\(current.rawValue, privacy: .public) rate=\(hardware.sampleRate) channels=\(hardware.channelCount)")
    micTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.checkMic(source) }
  }

  /// Fix 11: a tick on the speech queue, in order with the buffers it measures.
  private func checkMic(_ source: UInt64) {
    let t = ProcessInfo.processInfo.systemUptime
    queue.async { [weak self] in
      guard let self, source == self.audioGeneration else { return }
      if self.waitingForSpeech, let first = self.firstBuffer, t - first >= 6, !self.mic.silent {
        self.waitingForSpeech = false
        DispatchQueue.main.async {
          guard self.engineGeneration == source else { return }
          self.onNoSpeech?()
        }
      }
      guard self.mic.tick(at: t) else { return }
      DispatchQueue.main.async {
        guard self.engineGeneration == source else { return }
        self.recover(source, "no-buffer")
      }
    }
  }

  private func silenceEngine() {
    retryWork?.cancel()
    retryWork = nil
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
      self?.drainSent = false
      self?.audioGeneration = next
      self?.reportedRecognizerFailure = false
      // A deliberate stop owes no warning; listening again starts the clock again.
      self?.mic.reset(at: nil)
    }
  }

  // MARK: Speech queue

  private func cancelAll() {
    apply(log.cancelAll())
    for segment in segments.values { segment.cancel() }
    segments.removeAll()
    spokeUntil.removeAll()
    ends.removeAll()
    traces.removeAll()
    owners.removeAll()
    endpoint.reset()
    preroll.removeAll()
    prerollFrames = 0
  }

  private func process(_ buffer: AVAudioPCMBuffer, level: Float, at t: Double, source: UInt64) {
    guard source == audioGeneration else { return }
    _ = mic.buffer(at: t)
    if firstBuffer == nil || (!stableInput && t - (firstBuffer ?? t) >= MicRecovery.stableSeconds) {
      stableInput = firstBuffer != nil
      if firstBuffer == nil { firstBuffer = t }
      DispatchQueue.main.async { [weak self] in
        guard let self, self.engineGeneration == source else { return }
        if self.recovery.received(at: t) {
          Self.trace.info("first buffer ms=\(Int((t - self.startedAt) * 1000))")
          self.onListening?(true)
          self.onMic?(true)
        }
      }
    }
    if t - lastMeter >= 0.1 {
      lastMeter = t
      DispatchQueue.main.async { [weak self] in
        guard let self, self.engineGeneration == source else { return }
        self.onLevel?(level)
      }
    }
    if let voiceTap {
      let pcm = voicePCM.convert(buffer)
      if !pcm.isEmpty { voiceTap(pcm) }
    }
    let event = endpoint.feed(level, at: t) { Self.onsetSlices(buffer) }
    switch event {
    case .start(let onset) where !log.closing:
      speechBegan = onset
      waitingForSpeech = false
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
    if let live = log.liveSegment, let segment = segments[live] {
      segment.append(buffer)
    } else if log.current == nil {
      preroll.append(buffer)
      prerollFrames += buffer.frameLength
      let limit = AVAudioFrameCount(buffer.format.sampleRate * 0.35)
      while prerollFrames > limit, !preroll.isEmpty { prerollFrames -= preroll.removeFirst().frameLength }
    }
    if case .end = event { endAudio(until: endpoint.spokeUntil, reason: endpoint.lastEnd) }
  }

  /// The mic is about to turn off: the open utterance's audio ends now, every utterance still
  /// open gives its final, no new one opens, and `onDrained` says when none is left.
  func finishOpen() {
    queue.async { [weak self] in
      guard let self else { return }
      self.endpoint.reset()
      if self.log.current != nil { self.endAudio(until: nil, reason: "finish") }
      self.apply(self.log.finish())
      self.drainCheck()
    }
  }

  /// Speech queue. Main hops run in order, so every final reaches main before the drain does.
  private func drainCheck() {
    guard log.closing, log.isEmpty, !drainSent else { return }
    drainSent = true
    let source = audioGeneration
    DispatchQueue.main.async { [weak self] in
      guard let self, self.engineGeneration == source else { return }
      self.onDrained?()
    }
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
      case .endSegment(let generation): segments[generation]?.endAudio()
      case .cancelSegment(let generation):
        note(generation)
        segments[generation]?.cancel()
        segments[generation] = nil
      case .partial(let number, let revision, let text):
        if revision == 1 {
          traces[number, default: SpeechTrace()].firstPartial = ProcessInfo.processInfo.systemUptime
          Self.trace.info("first partial ms=\(Int((ProcessInfo.processInfo.systemUptime - self.speechBegan) * 1000))")
        }
        let source = audioGeneration
        DispatchQueue.main.async { [weak self] in
          guard let self, self.engineGeneration == source else { return }
          self.onPartial?(number, revision, text)
        }
      case .final(let number, let revision, let text):
        let until = spokeUntil.removeValue(forKey: number)
        let reason = ends.removeValue(forKey: number)
        let ended = text.isEmpty ? nil : until
        let trace = traces.removeValue(forKey: number)
        if let until {
          Self.trace.info("final ms=\(Int((ProcessInfo.processInfo.systemUptime - until) * 1000)) empty=\(text.isEmpty)")
        }
        let source = audioGeneration
        DispatchQueue.main.async { [weak self] in
          guard let self else { return }
          // Close a pending partial even on mute, but never act on its words.
          let current = self.engineGeneration == source
          if current, !text.isEmpty, let reason { self.onEnd?(number, reason) }
          if current, let trace { self.onTrace?(number, trace) }
          self.onFinal?(number, revision, current ? text : "", current ? ended : nil)
        }
      }
    }
    drainCheck()
  }

  private func reportRecognizerDrop() {
    guard reportRecognizerFailure, !reportedRecognizerFailure else { return }
    reportedRecognizerFailure = true
    let source = audioGeneration
    DispatchQueue.main.async { [weak self] in
      guard let self, self.running, self.engineGeneration == source else { return }
      self.onFailure?(Self.noRecognizer)
    }
  }

  private func startSegment(_ generation: Int) {
    let events = SpeechSegmentEvents(
      result: { [weak self] text, isFinal in self?.segmentResult(generation, text: text, isFinal: isFinal) },
      failed: { [weak self] unavailable in self?.segmentFailed(generation, unavailable: unavailable) })
    if let number = log.current { owners[generation] = number }
    guard let segment = backend.segment(on: queue, preroll: preroll, events: events) else {
      // The segment had no key to use, so the key does not count here.
      if Self.noHearing(cloud: backend is OpenAISpeechBackend, appleRecognizer: apple.recognizer != nil, cloudKey: false) {
        let source = audioGeneration
        DispatchQueue.main.async { [weak self] in
          guard let self, self.running, self.engineGeneration == source else { return }
          self.onFailure?(Self.noBackup)
        }
      }
      owners[generation] = nil
      backendDown()
      reportRecognizerDrop()
      apply(log.failed(generation))
      return
    }
    preroll.removeAll()
    prerollFrames = 0
    segments[generation] = segment
  }

  private func segmentResult(_ generation: Int, text: String, isFinal: Bool) {
    guard segments[generation] != nil else { return }
    if isFinal { note(generation) }
    apply(log.result(generation, text: text, isFinal: isFinal))
    if isFinal { segments[generation] = nil }
  }

  private func segmentFailed(_ generation: Int, unavailable: Bool) {
    guard segments[generation] != nil else { return }
    if unavailable {
      backendDown()
      reportRecognizerDrop()
    }
    // OpenAI failed this turn with no recognizer here under it. With its key gone nothing can hear
    // the next turn either, so voice ends with the reason; a passing failure keeps the mic on.
    if unavailable {
      let cloud = backend is OpenAISpeechBackend, appleRecognizer = apple.recognizer != nil
      let source = audioGeneration
      DispatchQueue.main.async { [weak self] in
        guard let self, self.running, self.engineGeneration == source,
              Self.noHearing(cloud: cloud, appleRecognizer: appleRecognizer, cloudKey: Self.cloudKey) else { return }
        self.onFailure?(Self.noBackup)
      }
    }
    note(generation)
    apply(log.failed(generation))
    segments[generation]?.cancel()
    segments[generation] = nil
  }

  /// CloudSpeechTests: exercises the real `segmentFailed` path without opening a microphone.
  func simulateSegmentFailedForTest(backend: SpeechBackend, segment: SpeechSegment, unavailable: Bool) {
    running = true
    queue.sync {
      self.backend = backend
      self.apple.recognizer = nil
      self.audioGeneration = self.engineGeneration
      self.segments[1] = segment
      self.segmentFailed(1, unavailable: unavailable)
    }
  }

  /// Main thread, after `fallBack`. The chosen backend could not start: a session that is already
  /// listening for it switches to Apple's recognizer now, not after its first utterance fails.
  /// Before `start` there is nothing to switch: `start` already picks Apple's.
  func chosenFailed() {
    queue.async { [weak self] in self?.backendDown() }
  }

  /// Speech queue. A backend other than Apple's cannot run: Apple's takes over from the next
  /// utterance. The utterance that was open is a cancel, as for any failed segment.
  private func backendDown() {
    // Only the chosen backend is given up here; any other one handles its own failures.
    guard let chosen = Self.chosen, backend === chosen else { return }
    backend = apple
    DispatchQueue.main.async { [weak self] in
      Self.fallBack("model_failed")
      guard let self, self.running else { return }
      #if LIVE_SPEECH_FIXTURE
      if Self.fixtureAudio != nil { return }
      #endif
      self.silenceEngine()
      self.listen()
    }
  }

  /// A segment is done: what it says about how it heard joins its utterance's trace.
  private func note(_ generation: Int) {
    guard let number = owners.removeValue(forKey: generation) else { return }
    guard let segment = segments[generation] as? SpeechSegmentTrace else { return }
    traces[number, default: SpeechTrace()].note(segment)
  }
}

/// Fixes "GitHub" and "Persi" in the few spoken command shapes where recognizers were measured to
/// mishear them (171 generated clips, 9 voices; M3-08). Apple writes "Open the hub releases page
/// for Persi" and "Open up releases page for person"; the local model writes "for Percy" and
/// "Percy Jarvis". A change that alters what the person said is worse than a miss, so each shape
/// below is one measured pattern:
/// - it starts the request, after an optional "<wake> Jarvis" closed by nothing or one comma, so a
///   later sentence, a clause after a colon or text dictated into an app is never touched. After
///   one ".", "!" or "?" only the wake word itself is fixed; after any other mark, nothing is;
/// - its words follow each other across plain spaces only, with no punctuation between them;
/// - a shape that must end the request ends at one ".", "!" or "?", or, on a final only, at the last
///   word: a partial's last word is not yet the end, so a partial never shows a fix a later word
///   takes back;
/// - only the misheard word is replaced, and a word joined to anything else (`person’s`,
///   `github_token`, a URL) never matches.
/// Everything else in the text stays byte for byte. Pure.
enum JarvisTerms {
  /// Wake words heard for "Persi" directly before "Jarvis" at the start. "Press" was heard too,
  /// but "Press Jarvis" is also a command to press a control, so it stays.
  static let wakeHeard: Set<String> = ["percy", "hercy", "pressy", "firsi"]
  /// "Persi" as heard at the end of "releases page(s) for ...": Percy, Pessy and person.
  static let releasesFor: Set<String> = ["percy", "pessy", "person"]

  private struct Token {
    /// The word without the punctuation that ends it.
    let core: Range<String.Index>
    let key: String
    /// The punctuation that ends it, empty when none: it ends the run of words a shape can match.
    let trail: Substring
    /// The text after it, up to the next token, is plain spaces.
    let spaced: Bool
  }

  private static let enders: Set<Character> = [".", ",", "!", "?", ";", ":"]
  private static let stops: Set<Character> = [".", "!", "?"]

  private static func tokens(_ text: String) -> [Token] {
    var found: [Token] = []
    var index = text.startIndex
    while index < text.endIndex {
      guard !text[index].isWhitespace else { index = text.index(after: index); continue }
      let start = index
      while index < text.endIndex, !text[index].isWhitespace { index = text.index(after: index) }
      var end = index
      while end > start, enders.contains(text[text.index(before: end)]) { end = text.index(before: end) }
      var gap = index
      while gap < text.endIndex, text[gap] == " " { gap = text.index(after: gap) }
      found.append(Token(core: start..<end, key: text[start..<end].lowercased(), trail: text[end..<index],
                         spaced: gap == text.endIndex || !text[gap].isWhitespace))
    }
    return found
  }

  /// `final`: the recognizer's last word for this utterance. On a partial, more words may follow.
  static func correct(_ text: String, final: Bool) -> String {
    let all = tokens(text)
    var edits: [(Range<String.Index>, String)] = []
    func key(_ i: Int) -> String? { i < all.count ? all[i].key : nil }
    /// Token `i` runs on into token `i + 1`: plain spaces between them and no punctuation.
    func runs(_ i: Int) -> Bool { i + 1 < all.count && all[i].trail.isEmpty && all[i].spaced }
    /// Token `i` ends the request or its sentence.
    func ends(_ i: Int) -> Bool {
      guard i < all.count else { return false }
      if !all[i].trail.isEmpty { return all[i].trail.count == 1 && stops.contains(all[i].trail.first!) }
      return final && i == all.count - 1
    }
    var at = 0
    var wake = false
    if key(1) == "jarvis", runs(0), let first = key(0), first == "persi" || wakeHeard.contains(first) {
      wake = first != "persi"
      at = 2
    } else if key(0) == "jarvis" {
      at = 1
    }
    if at > 0 {
      // The wake ends at plain spaces, after nothing or one comma. One stop ends the request
      // there: the wake word is still fixed, the next sentence is not. Any other mark, or a tab,
      // leaves the text as said.
      let jarvis = all[at - 1]
      guard jarvis.spaced else { return text }
      if wake { edits.append((all[0].core, "Persi")) }
      if jarvis.trail.count == 1, stops.contains(jarvis.trail.first!) { return apply(text, edits) }
      guard jarvis.trail.isEmpty || jarvis.trail == "," else { return text }
    }
    // "Open|Show (the) <GitHub|hub|up> releases page(s) ((as|just) for <Persi>)".
    if let verb = key(at), verb == "open" || verb == "show" {
      var i = at
      if runs(i), key(i + 1) == "the" { i += 1 }
      if runs(i), let name = key(i + 1), name == "github" || name == "hub" || (name == "up" && i == at && verb == "open"),
         runs(i + 1), key(i + 2) == "releases", runs(i + 2), let page = key(i + 3), page == "page" || page == "pages" {
        var j = i + 3
        if runs(j), let filler = key(j + 1), filler == "as" || filler == "just" { j += 1 }
        var target: Int?
        if runs(j), key(j + 1) == "for", runs(j + 1), let heard = key(j + 2),
           heard == "persi" || releasesFor.contains(heard), ends(j + 2) {
          target = j + 2
        }
        // "hub" and "up" are ordinary words: only the measured whole request "... releases page for Persi".
        if name != "github", target != nil { edits.append((all[i + 1].core, "GitHub")) }
        if let target, key(target) != "persi" { edits.append((all[target].core, "Persi")) }
      }
    }
    return apply(text, edits)
  }

  private static func apply(_ text: String, _ edits: [(Range<String.Index>, String)]) -> String {
    var result = text
    for (range, word) in edits.sorted(by: { $0.0.lowerBound > $1.0.lowerBound }) {
      result.replaceSubrange(range, with: word)
    }
    return result
  }
}
