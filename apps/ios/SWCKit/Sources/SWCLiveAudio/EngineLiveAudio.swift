#if canImport(AVFAudio)
import Accelerate
import AVFoundation
import Foundation
import OSLog

/// The phone's microphone and speaker for a live turn, on one `AVAudioEngine`
/// with Apple's voice processing on, so Persi's answer is cancelled out of
/// the microphone before barge-in listens (1690 AC-03). The audio session is
/// set by `VoiceAudioPolicy` before a turn starts.
///
/// AVFAudio calls the microphone tap and the playback completion on its own
/// queues. A closure written inside this main-actor class inherits the main
/// actor, and Swift then stops the app the first time AVFAudio calls it
/// (1742: the Watch app closed 1 to 2 seconds into every live session). Both
/// closures are therefore built in `nonisolated` functions below and only
/// hop to the main actor inside a `Task`.
@MainActor
public final class EngineLiveAudio: QuietFilteringMicrophone, LivePlayback {
  private static let log = Logger(subsystem: "com.specwithcode.live", category: "audio")
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let wire = EngineLiveAudio.wireFormat
  private let playFormat = AVAudioFormat(standardFormatWithSampleRate: Double(PCMFramer.sampleRate), channels: 1)!
  private var tapped = false
  private var queued = 0
  private var generation = 0
  private var watching: [any NSObjectProtocol] = []

  /// The engine stopped by itself after a route or media-services change,
  /// with what happened. Nothing is heard or played after this.
  public var onStopped: (@MainActor (String) -> Void)?

  nonisolated static var wireFormat: AVAudioFormat {
    AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(PCMFramer.sampleRate), channels: 1, interleaved: true)!
  }

  public init() {
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playFormat)
  }

  public var echoCancelled: Bool { engine.inputNode.isVoiceProcessingEnabled }

  /// The local Watch check needs output only. Never install a microphone tap.
  public func startPlaybackOnly() throws {
    engine.prepare()
    try engine.start()
    player.play()
    watch()
  }

  public var isPlaying: Bool { queued > 0 }

  // MARK: Microphone

  public func start(_ onSamples: @escaping @MainActor ([Int16]) -> Void) throws {
    let input = engine.inputNode
    do {
      try input.setVoiceProcessingEnabled(true)
    } catch {
      #if os(watchOS)
      // Unproven on the Watch (1742): a conversation without echo
      // cancellation is better than none, and the log says it happened.
      Self.log.error("voice processing unavailable: \(error.localizedDescription, privacy: .public)")
      #else
      throw error
      #endif
    }
    let format = input.outputFormat(forBus: 0)
    // No microphone route reads as 0 Hz; a tap on that format raises an
    // Objective-C exception, which closes the app.
    guard format.sampleRate > 0, format.channelCount > 0 else {
      Self.log.error("no microphone format: \(format.sampleRate, privacy: .public) Hz, \(format.channelCount, privacy: .public) channels")
      throw LiveUnavailable.unsupported
    }
    guard AVAudioConverter(from: format, to: wire) != nil else {
      Self.log.error("no converter from the microphone format \(format.description, privacy: .public)")
      throw LiveUnavailable.unsupported
    }
    input.installTap(onBus: 0, bufferSize: 1024, format: format, block: Self.tapBlock(wire: wire, deliver: onSamples))
    tapped = true
    engine.prepare()
    do { try engine.start() } catch {
      Self.log.error("audio engine did not start: \(error.localizedDescription, privacy: .public); microphone \(format.description, privacy: .public)")
      stop()
      throw error
    }
    player.play()
    watch()
    // Without voice processing Persi's own answer can reach the microphone
    // and read as the person speaking over it: the log says which mode ran.
    Self.log.info("microphone open: \(format.sampleRate, privacy: .public) Hz, \(format.channelCount, privacy: .public) channels, voice processing \(input.isVoiceProcessingEnabled ? "on" : "off (no echo cancellation)", privacy: .public)")
  }

  public func stop() {
    for token in watching { NotificationCenter.default.removeObserver(token) }
    watching = []
    if tapped { engine.inputNode.removeTap(onBus: 0); tapped = false }
    flush()
    engine.stop()
  }

  /// A route change stops the engine, and a media-services reset kills it;
  /// either would leave the screen on "Listening" with nothing running.
  private func watch() {
    watching.append(Self.observe(.AVAudioEngineConfigurationChange, object: engine) { [weak self] in
      guard let self, !self.watching.isEmpty, !self.engine.isRunning else { return }
      Self.log.error("audio engine stopped after a configuration change")
      self.onStopped?("The audio route changed and live audio stopped.")
    })
    #if !os(macOS)
    watching.append(Self.observe(AVAudioSession.mediaServicesWereResetNotification, object: nil) { [weak self] in
      guard let self, !self.watching.isEmpty else { return }
      Self.log.error("media services were reset")
      self.onStopped?("The system restarted audio and live audio stopped.")
    })
    #endif
  }

  /// Not isolated: the system posts these on its own threads.
  private nonisolated static func observe(_ name: Notification.Name, object: AnyObject?, _ then: @escaping @MainActor () -> Void) -> any NSObjectProtocol {
    NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { _ in
      Task { @MainActor in then() }
    }
  }

  /// The microphone tap. Not isolated: AVFAudio calls it on its own queue,
  /// one buffer at a time. The converter follows the format of the buffers
  /// that arrive, which is not always the one the node reported.
  nonisolated static func tapBlock(wire: AVAudioFormat, deliver: @escaping @MainActor ([Int16]) -> Void) -> AVAudioNodeTapBlock {
    nonisolated(unsafe) var converter: AVAudioConverter?
    // Owned only by this serial AVFAudio tap. A new capture (including
    // recovery) starts with a fresh framer and no samples from the gap.
    nonisolated(unsafe) var input = TapFrames()
    return { buffer, _ in
      if converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: wire) }
      guard let converter else { return }
      let samples = input.push(convert(buffer, with: converter, to: wire))
      guard !samples.isEmpty else { return }
      Task { @MainActor in deliver(samples) }
    }
  }

  /// A scheduled buffer's completion. Not isolated, for the same reason.
  nonisolated static func played(_ done: @escaping @MainActor () -> Void) -> @Sendable (AVAudioPlayerNodeCompletionCallbackType) -> Void {
    { _ in Task { @MainActor in done() } }
  }

  nonisolated static func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter, to format: AVAudioFormat) -> [Int16] {
    let ratio = format.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 16
    guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return [] }
    nonisolated(unsafe) var given = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
      if given { status.pointee = .noDataNow; return nil }
      given = true
      status.pointee = .haveData
      return buffer
    }
    guard error == nil, let channel = out.int16ChannelData else { return [] }
    return Array(UnsafeBufferPointer(start: channel[0], count: Int(out.frameLength)))
  }

  // MARK: Playback

  public func play(_ pcm: Data) {
    let samples = PCMFramer.samples(pcm)
    guard !samples.isEmpty, let buffer = AVAudioPCMBuffer(pcmFormat: playFormat, frameCapacity: AVAudioFrameCount(samples.count)) else { return }
    buffer.frameLength = AVAudioFrameCount(samples.count)
    let channel = buffer.floatChannelData![0]
    let count = vDSP_Length(samples.count)
    var scale = 1 / Float(Int16.max)
    vDSP_vflt16(samples, 1, channel, 1, count)
    vDSP_vsmul(channel, 1, &scale, channel, 1, count)
    queued += 1
    let started = generation
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack, completionHandler: Self.played { [weak self] in
      guard let self, self.generation == started else { return }
      self.queued = max(0, self.queued - 1)
    })
    if !player.isPlaying { player.play() }
  }

  /// Drops every queued piece of the answer now (barge-in).
  public func flush() {
    generation += 1
    queued = 0
    player.stop()
    if engine.isRunning { player.play() }
  }
}

/// Batch the onset and its preroll into a single main-actor delivery.
struct TapFrames {
  private var framer = PCMFramer()
  private var gate = QuietFrames()

  mutating func push(_ samples: [Int16]) -> [Int16] {
    var output: [Int16] = []
    for frame in framer.push(samples) {
      gate.forward(frame) { next in
        if output.isEmpty { output = next } else { output.append(contentsOf: next) }
      }
    }
    return output
  }
}
#endif
