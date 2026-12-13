import Foundation

/// The microphone for a live turn, already at 24 kHz mono 16-bit.
@MainActor
public protocol LiveMicrophone: AnyObject {
  func start(_ onSamples: @escaping @MainActor ([Int16]) -> Void) throws
  func stop()
}

/// Plays Persi's answer as it arrives.
@MainActor
public protocol LivePlayback: LiveAudioOutput {
  /// Queues 24 kHz mono 16-bit PCM.
  func play(_ pcm: Data)
  func stop()
}

/// One GPT-Live turn on the phone (1690 AC-03, D-08): microphone frames go to
/// the transport, answer audio plays, and speaking over the answer drops it.
@MainActor
public final class LiveTurn {
  private let transport: any LiveVoiceTransport
  private let microphone: any LiveMicrophone
  private let playback: any LivePlayback
  private let bargeIn: BargeInFlush
  private var framer = PCMFramer()
  private var running = false
  public var allowLevelInterrupt = true
  public var onInterrupt: ((_ local: Bool) -> Void)?

  /// What the service heard, in order.
  public private(set) var heard: [String] = []
  /// What the microphone or audio engine said when it would not start. The
  /// start still throws `LiveUnavailable.unsupported`; this is the detail.
  public private(set) var microphoneError: (any Error)?
  /// Called once when the session ends; nil is a normal end.
  public var onEnd: ((LiveUnavailable?) -> Void)?

  public init(transport: any LiveVoiceTransport, microphone: any LiveMicrophone, playback: any LivePlayback, now: @escaping () -> ContinuousClock.Instant = { ContinuousClock.now }) {
    self.transport = transport
    self.microphone = microphone
    self.playback = playback
    bargeIn = BargeInFlush(output: playback, transport: transport, now: now)
  }

  public var isRunning: Bool { running }

  /// Opens the session, then the microphone. Throws `LiveUnavailable`, and
  /// the caller falls back to built-in voice.
  public func start(_ request: LiveSessionRequest) async throws -> LiveSessionInfo {
    transport.onEvent = { [weak self] event in self?.receive(event) }
    let info = try await transport.start(request)
    do {
      try microphone.start { [weak self] samples in self?.microphoneSamples(samples) }
    } catch {
      microphoneError = error
      transport.stop()
      transport.onEvent = nil
      throw LiveUnavailable.unsupported
    }
    running = true
    return info
  }

  /// The driver ended the turn.
  public func stop() {
    finish(nil, closeTransport: true)
  }

  private func microphoneSamples(_ samples: [Int16]) {
    guard running else { return }
    for frame in framer.push(samples) {
      if allowLevelInterrupt {
        let previous = bargeIn.lastFlush
        bargeIn.microphone(frame, duration: PCMFramer.frameDuration)
        if previous != bargeIn.lastFlush { onInterrupt?(true) }
      }
      transport.send(PCMFramer.data(frame))
    }
  }

  private func receive(_ event: LiveEvent) {
    switch event {
    case let .outputAudio(pcm): if running { playback.play(pcm) }
    case .inputSpeechStarted:
      if playback.isPlaying { onInterrupt?(false) }
      bargeIn.serviceHeardSpeech()
    case let .heard(text): heard.append(text)
    case let .ended(problem): finish(problem, closeTransport: false)
    }
  }

  private func finish(_ problem: LiveUnavailable?, closeTransport: Bool) {
    guard running else { return }
    running = false
    microphone.stop()
    playback.stop()
    framer.reset()
    if closeTransport { transport.stop() }
    transport.onEvent = nil
    onEnd?(problem)
  }
}
