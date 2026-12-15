import Foundation

/// The microphone for a live turn, already at 24 kHz mono 16-bit.
@MainActor
public protocol LiveMicrophone: AnyObject {
  func start(_ onSamples: @escaping @MainActor ([Int16]) -> Void) throws
  func stop()
}

/// Hardware taps that already filter quiet input before the main actor.
protocol QuietFilteringMicrophone: LiveMicrophone {}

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
  private var gate = QuietFrames()
  private var running = false
  private var paused = false
  private var capture = 0
  public var allowLevelInterrupt = true
  /// Opens the microphone before the session is open, so words said right
  /// after the tap are kept and sent once it is (1886 AC-11).
  public var captureEarly = false
  private var opening = false
  /// Stop arrived while the session was opening.
  private var abandoned = false
  public var onInterrupt: ((_ local: Bool) -> Void)?
  /// Called when a reply's first piece of audio starts playing.
  public var onReplyStarted: (() -> Void)?
  private let now: () -> ContinuousClock.Instant
  /// After a flush, answer audio already on its way is not played: until the
  /// computer confirms the interrupt, or this long for one that never does
  /// (1886 AC-04).
  public static let holdAfterFlush: Duration = .milliseconds(1200)
  private var holdUntil: ContinuousClock.Instant?
  /// From the first loud frame to the flush, for the last interruption by
  /// voice; zero for a tap, nil when the computer heard it first.
  public private(set) var lastInterruptDelay: Duration?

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
    self.now = now
    bargeIn = BargeInFlush(output: playback, transport: transport, now: now)
  }

  public var isRunning: Bool { running }
  /// Persi's reply is playing now.
  public var isSpeaking: Bool { running && !paused && playback.isPlaying }

  /// The person tapped to stop the reply: it stops now, the computer is told,
  /// and the session keeps listening (1886 AC-03).
  public func interrupt() {
    guard running, !paused else { return }
    bargeIn.stopNow()
    hold()
    lastInterruptDelay = .zero
    onInterrupt?(true)
  }

  private func hold() { holdUntil = now() + Self.holdAfterFlush }
  private var held: Bool { holdUntil.map { now() < $0 } ?? false }

  /// Opens the session, then the microphone. Throws `LiveUnavailable`, and
  /// the caller falls back to built-in voice.
  public func start(_ request: LiveSessionRequest) async throws -> LiveSessionInfo {
    try await start(request, canCapture: { true })
  }

  public func start(_ request: LiveSessionRequest, canCapture: () -> Bool) async throws -> LiveSessionInfo {
    transport.onEvent = { [weak self] event in self?.receive(event) }
    var early = false
    if captureEarly, canCapture() {
      // A microphone that cannot open now is tried again once the session is.
      early = (try? startCapture()) != nil
      opening = early
    }
    abandoned = false
    let info: LiveSessionInfo
    do {
      info = try await transport.start(request)
    } catch {
      closeEarly()
      throw error
    }
    // A late server reply must not reopen the mic after the owner stopped.
    guard canCapture(), !abandoned else {
      closeEarly()
      transport.onEvent = nil
      transport.stop()
      throw CancellationError()
    }
    if !early {
      do {
        try startCapture()
      } catch {
        microphoneError = error
        transport.stop()
        transport.onEvent = nil
        throw LiveUnavailable.unsupported
      }
    }
    opening = false
    running = true
    return info
  }

  /// Lets go of a microphone opened before the session was.
  private func closeEarly() {
    guard opening else { return }
    opening = false
    capture += 1
    microphone.stop()
    framer.reset()
    gate = QuietFrames()
  }

  private func startCapture() throws {
    capture += 1
    try microphone.start { [weak self, capture] samples in
      guard let self, self.capture == capture, !self.paused else { return }
      self.microphoneSamples(samples)
    }
  }

  public func pauseForLink() {
    guard running, !paused else { return }
    paused = true
    capture += 1
    playback.flush()
    microphone.stop()
    framer.reset()
    gate = QuietFrames()
    bargeIn.microphone([], duration: .zero)
  }

  public func resumeAfterLink() throws {
    guard running, paused else { return }
    do {
      try startCapture()
      paused = false
    } catch {
      microphoneError = error
      finish(.unsupported, closeTransport: true)
      throw LiveUnavailable.unsupported
    }
  }

  /// The driver ended the turn.
  public func stop() {
    // Stopped while the session opens: the microphone closes now, so the
    // caller can give the audio session back, and nothing said is sent.
    if !running {
      abandoned = true
      closeEarly()
      transport.stop()
    }
    finish(nil, closeTransport: true)
  }

  private func microphoneSamples(_ samples: [Int16]) {
    guard running || opening else { return }
    for frame in framer.push(samples) {
      if allowLevelInterrupt {
        if bargeIn.microphone(frame, duration: PCMFramer.frameDuration) {
          hold()
          if let onset = bargeIn.lastOnset, let flush = bargeIn.lastFlush { lastInterruptDelay = flush - onset } else { lastInterruptDelay = nil }
          onInterrupt?(true)
        }
      }
      // The hardware tap filters before the main actor. Other microphones
      // can provide raw frames and use the same gate here.
      if microphone is any QuietFilteringMicrophone {
        transport.send(PCMFramer.data(frame))
      } else {
        gate.forward(frame) { [transport] in transport.send(PCMFramer.data($0)) }
      }
    }
  }

  private func receive(_ event: LiveEvent) {
    switch event {
    case let .outputAudio(pcm):
      guard running, !paused else { return }
      let at = now()
      if let holdUntil {
        if at < holdUntil { return }
        self.holdUntil = nil
      }
      let starting = !playback.isPlaying
      playback.play(pcm)
      if starting { onReplyStarted?() }
    case .inputSpeechStarted:
      // Only a reply that is playing is stopped, and only once: after the
      // phone's own flush the computer already knows. Words heard just after
      // a reply ended are a normal turn, and stopping there would drop the
      // start of the answer to them.
      guard playback.isPlaying, !held else { return }
      lastInterruptDelay = nil
      onInterrupt?(false)
      bargeIn.serviceHeardSpeech()
      hold()
    case .outputInterrupted:
      // In order on the stream: everything after it is a new reply.
      holdUntil = nil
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
    gate = QuietFrames()
    if closeTransport { transport.stop() }
    transport.onEvent = nil
    onEnd?(problem)
  }
}

/// Match the server relay's -45 dBFS, 300 ms preroll and 1.5 s hangover.
/// Begin with an open gate for mic startup and reset across every link gap.
/// Sequence numbers are allocated downstream, only for frames actually sent.
struct QuietFrames {
  private var remaining = 75
  private var recent: [[Int16]] = []

  mutating func forward(_ frame: [Int16], send: ([Int16]) -> Void) {
    if BargeInDetector.level(frame) >= -45 {
      for held in recent { send(held) }
      recent.removeAll(keepingCapacity: true)
      remaining = 75
    } else if remaining > 0 {
      remaining -= 1
    } else {
      if recent.count == 15 { recent.removeFirst() }
      recent.append(frame)
      return
    }
    send(frame)
  }
}
