import Foundation

/// Hears the driver start speaking while Percy's answer plays, from the
/// microphone's level after the phone's echo cancellation. Pure: frames in,
/// a decision out, so the 300 ms rule is tested on a Mac (1690 AC-03).
public struct BargeInDetector: Sendable {
  /// Level, in dBFS, above which a frame counts as speech.
  public var threshold: Float
  /// Speech this long in a row counts as speaking over the answer.
  public var onset: Duration
  /// The level of answer audio leaking through echo cancellation stays under the threshold.
  private var speechRun: Duration = .zero

  public init(threshold: Float = -38, onset: Duration = .milliseconds(120)) {
    self.threshold = threshold
    self.onset = onset
  }

  /// One frame of 16-bit PCM. Returns true once, when speech has lasted `onset`.
  public mutating func feed(_ samples: [Int16], duration: Duration) -> Bool {
    if Self.level(samples) >= threshold {
      let before = speechRun
      speechRun += duration
      return before < onset && speechRun >= onset
    }
    speechRun = .zero
    return false
  }

  public mutating func reset() { speechRun = .zero }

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
    }
  }

  /// The service heard speech before the phone did: stop just the same.
  public func serviceHeardSpeech() {
    guard output.isPlaying else { return }
    output.flush()
    transport.interruptOutput()
    lastFlush = now()
  }
}
