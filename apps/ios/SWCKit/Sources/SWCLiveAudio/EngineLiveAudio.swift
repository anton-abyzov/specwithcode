#if os(iOS) || os(watchOS)
import AVFoundation
import Foundation

/// The phone's microphone and speaker for a live turn, on one `AVAudioEngine`
/// with Apple's voice processing on, so Persi's answer is cancelled out of
/// the microphone before barge-in listens (1690 AC-03). The audio session is
/// set by `VoiceAudioPolicy` before a turn starts.
@MainActor
public final class EngineLiveAudio: LiveMicrophone, LivePlayback {
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let wire = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: Double(PCMFramer.sampleRate), channels: 1, interleaved: true)!
  private let playFormat = AVAudioFormat(standardFormatWithSampleRate: Double(PCMFramer.sampleRate), channels: 1)!
  private var tapped = false
  private var queued = 0
  private var generation = 0

  public init() {
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playFormat)
  }

  public var isPlaying: Bool { queued > 0 }

  // MARK: Microphone

  public func start(_ onSamples: @escaping @MainActor ([Int16]) -> Void) throws {
    let input = engine.inputNode
    try input.setVoiceProcessingEnabled(true)
    let format = input.outputFormat(forBus: 0)
    guard let converter = AVAudioConverter(from: format, to: wire) else { throw LiveUnavailable.unsupported }
    nonisolated(unsafe) let convert = converter
    let wire = wire
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      let samples = Self.convert(buffer, with: convert, to: wire)
      guard !samples.isEmpty else { return }
      Task { @MainActor in onSamples(samples) }
    }
    tapped = true
    engine.prepare()
    do { try engine.start() } catch { stop(); throw error }
    player.play()
  }

  public func stop() {
    if tapped { engine.inputNode.removeTap(onBus: 0); tapped = false }
    flush()
    engine.stop()
  }

  private nonisolated static func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter, to format: AVAudioFormat) -> [Int16] {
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
    for (index, sample) in samples.enumerated() { channel[index] = Float(sample) / Float(Int16.max) }
    queued += 1
    let started = generation
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      Task { @MainActor in
        guard let self, self.generation == started else { return }
        self.queued = max(0, self.queued - 1)
      }
    }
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
#endif
