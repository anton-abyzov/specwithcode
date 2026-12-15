import Foundation

/// Hears the driver start speaking while Persi's answer plays, from the
/// microphone's level after the phone's echo cancellation. Pure: frames in,
/// a decision out, so the 300 ms rule is tested on a Mac (1690 AC-03).
public struct BargeInDetector: Sendable {
  /// Level, in dBFS, above which a frame counts as speech.
  public var threshold: Float
  /// This much speech inside `window` counts as speaking over the answer.
  public var onset: Duration
  /// Speech dips between syllables: loud frames are counted over this long,
  /// so one quiet frame no longer starts the count again (1886 AC-05).
  public var window: Duration
  private var recent: [(loud: Bool, duration: Duration)] = []
  private var fired = false

  public init(threshold: Float = -38, onset: Duration = .milliseconds(120), window: Duration = .milliseconds(200)) {
    self.threshold = threshold
    self.onset = onset
    self.window = window
  }

  /// One frame of 16-bit PCM. Returns true once, when `onset` of speech fell
  /// inside `window`; again only after a quiet window or `reset()`.
  public mutating func feed(_ samples: [Int16], duration: Duration) -> Bool {
    recent.append((Self.level(samples) >= threshold, duration))
    var span = recent.reduce(Duration.zero) { $0 + $1.duration }
    while recent.count > 1, span - recent[0].duration >= window {
      span -= recent.removeFirst().duration
    }
    let loud = recent.reduce(Duration.zero) { $1.loud ? $0 + $1.duration : $0 }
    if loud == .zero { fired = false }
    guard !fired, loud >= onset else { return false }
    fired = true
    return true
  }

  public mutating func reset() {
    recent.removeAll(keepingCapacity: true)
    fired = false
  }

  /// RMS level in dBFS; silence is -160.
  public static func level(_ samples: [Int16]) -> Float {
    guard !samples.isEmpty else { return -160 }
    var sum: Double = 0
    for sample in samples {
      let value = Double(sample) / Double(Int16.max)
      sum += value * value
    }
    let rms = (sum / Double(samples.count)).squareRoot()
    return rms > 0 ? Float(20 * log10(rms)) : -160
  }
}

/// Where a live answer plays on the phone. Under WebRTC the stack plays it;
/// with relayed audio the phone does. Either way barge-in must silence it.
@MainActor
public protocol LiveAudioOutput: AnyObject {
  var isPlaying: Bool { get }
  /// Drops every queued piece of the answer and stops now.
  func flush()
}

/// While an answer plays, watches the microphone; when the driver speaks
/// over it, drops the queued answer and tells the service to stop.
@MainActor
public final class BargeInFlush {
  private var detector: BargeInDetector
  private let output: any LiveAudioOutput
  private let transport: any LiveVoiceTransport
  private let now: () -> ContinuousClock.Instant
  /// When the speech that triggered the last flush began.
  public private(set) var lastOnset: ContinuousClock.Instant?
  /// When the last flush happened.
  public private(set) var lastFlush: ContinuousClock.Instant?
  private var speechStart: ContinuousClock.Instant?

  public init(output: any LiveAudioOutput, transport: any LiveVoiceTransport, detector: BargeInDetector = BargeInDetector(), now: @escaping () -> ContinuousClock.Instant = { ContinuousClock.now }) {
    self.output = output
    self.transport = transport
    self.detector = detector
    self.now = now
  }

  /// A microphone frame arrived.
  public func microphone(_ samples: [Int16], duration: Duration) {
    guard output.isPlaying else {
      detector.reset()
      speechStart = nil
      return
    }
    let loud = BargeInDetector.level(samples) >= detector.threshold
    if loud, speechStart == nil { speechStart = now() }
    if !loud { speechStart = nil }
    if detector.feed(samples, duration: duration) {
      output.flush()
      transport.interruptOutput()
      lastOnset = speechStart
      lastFlush = now()
      // Armed again at once: late audio that starts playing while the person
      // still speaks is flushed too (1886 AC-05).
      detector.reset()
    }
  }

  /// The service heard speech before the phone did: stop just the same.
  /// `recent` covers a gap between two pieces of a reply still arriving.
  public func serviceHeardSpeech(recent: Bool = false) {
    guard output.isPlaying || recent else { return }
    stopNow()
  }

  /// The person tapped to stop the reply (1886 AC-03).
  public func stopNow() {
    output.flush()
    transport.interruptOutput()
    lastFlush = now()
    detector.reset()
  }
}
