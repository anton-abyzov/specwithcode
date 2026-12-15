import Foundation
import SWCSync
import SWCWire

/// Which words a built-in turn sends to Persi when "Transcribe with
/// ElevenLabs" is on (1886). Apple's recognizer still runs for the live
/// words and the end of speech; the utterance then goes once to the
/// computer's Scribe, and its words win only if they come back in time.
public enum ScribeChoice {
  /// How long the phone waits for Scribe before it keeps Apple's words.
  public static let wait: Duration = .seconds(2)

  /// Whether this utterance goes to Scribe at all: the switch is on, the
  /// computer said it can, Apple heard words (none means silence or a
  /// cancel, so nothing is spent), and the audio is a sendable length.
  public static func sends(enabled: Bool, available: Bool, appleText: String, audioBytes: Int) -> Bool {
    enabled && available
      && !appleText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && (VoiceTranscribeRequest.minBytes...VoiceTranscribeRequest.maxBytes).contains(audioBytes)
  }

  /// Scribe's words when they came in time and are not blank, else Apple's.
  /// Never both.
  public static func words(apple: String, scribe: String?) -> String {
    if let scribe {
      let trimmed = scribe.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty { return trimmed }
    }
    return apple
  }

  /// Sends once and waits at most until `deadline` returns; nil when the
  /// send failed or the deadline came first. Returns at the deadline even
  /// when the send ignores cancellation: the send then runs on unawaited
  /// and its answer is dropped.
  public static func race(
    send: @escaping @Sendable () async throws -> String?,
    deadline: @escaping @Sendable () async -> Void = { try? await Task.sleep(for: ScribeChoice.wait) }
  ) async -> String? {
    let once = FirstAnswer()
    return await withTaskCancellationHandler {
      await withCheckedContinuation { continuation in
        once.start(continuation)
        once.hold(Task { once.finish(try? await send()) })
        once.hold(Task {
          await deadline()
          once.finish(nil)
        })
      }
    } onCancel: {
      once.finish(nil)
    }
  }
}

/// The first answer of a race, given once; the losers are cancelled.
private final class FirstAnswer: @unchecked Sendable {
  private let lock = NSLock()
  private var continuation: CheckedContinuation<String?, Never>?
  private var done = false
  private var early: String??
  private var tasks: [Task<Void, Never>] = []

  func start(_ continuation: CheckedContinuation<String?, Never>) {
    let ready: String?? = lock.withLock {
      if done { return early ?? .some(nil) }
      self.continuation = continuation
      return nil
    }
    if let ready { continuation.resume(returning: ready) }
  }

  func hold(_ task: Task<Void, Never>) {
    let cancel = lock.withLock {
      if done { return true }
      tasks.append(task)
      return false
    }
    if cancel { task.cancel() }
  }

  func finish(_ value: String?) {
    let (waiting, losers): (CheckedContinuation<String?, Never>?, [Task<Void, Never>]) = lock.withLock {
      guard !done else { return (nil, []) }
      done = true
      early = .some(value)
      defer { continuation = nil; tasks = [] }
      return (continuation, tasks)
    }
    losers.forEach { $0.cancel() }
    waiting?.resume(returning: value)
  }
}

/// One utterance's audio, in memory only, as 16 kHz mono 16-bit
/// little-endian PCM (1886). The recognizer's tap feeds it on the audio
/// thread at the microphone's own rate; each 16 kHz sample is the mean of
/// the input samples it covers. Holds at most 60 s. Never written to disk.
public final class UtteranceRecorder: @unchecked Sendable {
  public static let rate = 16_000.0
  private let lock = NSLock()
  private var capturing = false
  private var pcm = Data()
  private var sum: Float = 0
  private var count = 0
  private var position = 0.0

  public init() {}

  /// Starts an utterance; with `capturing` false nothing is kept.
  public func begin(capturing: Bool) {
    lock.withLock {
      self.capturing = capturing
      pcm = Data()
      if capturing { pcm.reserveCapacity(32_000 * 10) }
      sum = 0
      count = 0
      position = 0
    }
  }

  /// Mono float samples at `sampleRate`.
  public func append(_ samples: UnsafeBufferPointer<Float>, sampleRate: Double) {
    guard sampleRate >= Self.rate else { return }
    let step = sampleRate / Self.rate
    lock.withLock {
      guard capturing else { return }
      for sample in samples {
        sum += sample
        count += 1
        position += 1
        guard position >= step else { continue }
        position -= step
        let mean = max(-1, min(1, sum / Float(count)))
        sum = 0
        count = 0
        guard pcm.count < VoiceTranscribeRequest.maxBytes else { capturing = false; return }
        let value = Int16(mean * Float(Int16.max)).littleEndian
        withUnsafeBytes(of: value) { pcm.append(contentsOf: $0) }
      }
    }
  }

  /// The utterance so far, and forgets it.
  public func take() -> Data {
    lock.withLock {
      let out = pcm
      pcm = Data()
      capturing = false
      return out
    }
  }
}

/// The built-in listener with Scribe after it (1886): the inner listener
/// hears the phrase and decides when it ends, keeping its audio while
/// `capture` says so at the start (the switch is on); then, when `ready`
/// says so (the computer can), the audio goes once to `send`, for at most
/// `ScribeChoice.wait`. A cancel during that wait sends nothing to Persi.
@MainActor
public final class ScribeVoiceListener: VoiceListening {
  private let inner: any VoiceListening
  private let recorder: UtteranceRecorder
  private let capture: @MainActor () -> Bool
  private let ready: @MainActor () -> Bool
  private let send: @MainActor (VoiceTranscribeRequest) async throws -> String?
  private let deadline: @Sendable () async -> Void
  /// The listen in progress; a cancel clears it, so a late answer is dropped.
  private var turn: UUID?
  private var pending: Task<String?, Never>?

  public init(
    inner: any VoiceListening,
    recorder: UtteranceRecorder,
    capture: @escaping @MainActor () -> Bool,
    ready: @escaping @MainActor () -> Bool,
    deadline: @escaping @Sendable () async -> Void = { try? await Task.sleep(for: ScribeChoice.wait) },
    send: @escaping @MainActor (VoiceTranscribeRequest) async throws -> String?
  ) {
    self.inner = inner
    self.recorder = recorder
    self.capture = capture
    self.ready = ready
    self.deadline = deadline
    self.send = send
  }

  public func listen(locale: Locale, hints: [String]) async throws -> String {
    let id = UUID()
    turn = id
    recorder.begin(capturing: capture())
    let apple: String
    do { apple = try await inner.listen(locale: locale, hints: hints) } catch {
      _ = recorder.take()
      throw error
    }
    let audio = recorder.take()
    // Cancelled as Apple answered: nothing goes to Persi.
    guard turn == id else { return "" }
    guard ScribeChoice.sends(enabled: capture(), available: ready(), appleText: apple, audioBytes: audio.count) else { return apple }
    // The language alone: a full identifier can carry `@` keywords.
    let request = VoiceTranscribeRequest(pcm: audio, language: locale.language.languageCode?.identifier)
    let send = self.send
    let deadline = self.deadline
    let task = Task { @MainActor in
      await ScribeChoice.race(send: { try await send(request) }, deadline: deadline)
    }
    pending = task
    let scribe = await task.value
    guard turn == id else { return "" }
    pending = nil
    turn = nil
    return ScribeChoice.words(apple: apple, scribe: scribe)
  }

  public func cancel() {
    turn = nil
    pending?.cancel()
    pending = nil
    _ = recorder.take()
    inner.cancel()
  }
}
