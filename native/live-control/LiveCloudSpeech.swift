import AVFoundation
import Foundation
import os

// OpenAI real-time transcription for Persi Jarvis. Opt-in: the desktop chooses it with hello
// `speechBackend: "openai-realtime"`. Each utterance streams to OpenAI and, at the same time, to
// the recognizer on this Mac, so a turn OpenAI cannot serve still has words. Nothing is written
// to disk, and the secret is never logged or reported.

/// When an OpenAI turn has its final text, and when it gives up. Pure; CloudSpeechTests drives it.
/// Deltas are partials only: the completed transcript is the one final, since delta text at the
/// end of audio can still miss the last words.
struct CloudTurn {
  enum Report: Equatable {
    case partial(String)
    case final(String)
    case fallback(String)
  }

  /// In 100 live runs the completed transcript came at most 0.74 s after the end of audio (p50
  /// 0.61 s). The caller cancels an utterance 2 s after its audio ends; this leaves the
  /// recognizer here room inside that.
  static let deadline = 1.2

  let deadline: Double
  private(set) var text = ""
  private(set) var decided = false
  private var ended: Double?

  init(deadline: Double = Self.deadline) { self.deadline = deadline }

  mutating func delta(_ piece: String, at t: Double) -> Report? {
    guard !decided, !piece.isEmpty else { return nil }
    text += piece
    return .partial(text)
  }

  mutating func completed(_ transcript: String, at t: Double) -> Report? {
    guard !decided else { return nil }
    decided = true
    text = transcript
    return .final(transcript)
  }

  mutating func failed(_ reason: String) -> Report? {
    guard !decided else { return nil }
    decided = true
    return .fallback(reason)
  }

  mutating func endAudio(at t: Double) -> Report? {
    guard ended == nil else { return nil }
    ended = t
    return tick(at: t)
  }

  mutating func tick(at t: Double) -> Report? {
    guard !decided, let ended, t >= ended + deadline - 0.000_5 else { return nil }
    decided = true
    return .fallback("timeout")
  }

  /// When `tick` can next decide something, nil when nothing is owed.
  var wake: Double? {
    guard !decided, let ended else { return nil }
    return ended + deadline
  }
}

/// The tap's native-rate Float32 buffers as 24 kHz mono PCM16 little-endian, one converter per
/// segment. Speech queue.
@available(macOS 14, *)
final class SpeechPCM24k {
  static let rate = 24_000.0
  static let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: rate, channels: 1, interleaved: true)!
  private var converter: AVAudioConverter?
  private var source: AVAudioFormat?

  func convert(_ buffer: AVAudioPCMBuffer) -> Data {
    guard MicRecovery.usable(buffer) else { return Data() }
    if converter == nil || source != buffer.format {
      // A route change mid-segment: the old converter's few samples of latency are dropped.
      converter = AVAudioConverter(from: buffer.format, to: Self.format)
      source = buffer.format
    }
    guard let converter else { return Data() }
    return run(converter, buffer)
  }

  /// What the resampler still holds, at the end of the segment's audio.
  func flush() -> Data {
    guard let converter else { return Data() }
    let tail = run(converter, nil)
    converter.reset()
    return tail
  }

  private func run(_ converter: AVAudioConverter, _ input: AVAudioPCMBuffer?) -> Data {
    let ratio = Self.rate / converter.inputFormat.sampleRate
    let capacity = AVAudioFrameCount(Double(input?.frameLength ?? 1024) * ratio) + 64
    var out = Data()
    var given = false
    while true {
      guard let target = AVAudioPCMBuffer(pcmFormat: Self.format, frameCapacity: capacity) else { break }
      var error: NSError?
      let status = converter.convert(to: target, error: &error) { _, state in
        if let input, !given {
          given = true
          state.pointee = .haveData
          return input
        }
        state.pointee = input == nil ? .endOfStream : .noDataNow
        return nil
      }
      if target.frameLength > 0, let samples = target.int16ChannelData {
        out.append(UnsafeBufferPointer(start: samples[0], count: Int(target.frameLength)))
      }
      guard status == .haveData, target.frameLength == capacity else { break }
    }
    return out
  }
}

/// One WebSocket to OpenAI's transcription endpoint per listening session. Every method runs on
/// `queue` (the speech queue) except `setKey`, `warm` and `close`, which hop onto it.
@available(macOS 14, *)
final class OpenAISpeechLink {
  static let productionURL = URL(string: "wss://api.openai.com/v1/realtime?intent=transcription")!
  /// About 40 ms of 24 kHz PCM16 per append.
  static let frameBytes = 1920
  /// A handshake that has not produced `session.created` by then is given up.
  static let connectLimit = 5.0
  private static let log = Logger(subsystem: "dev.persi.jarvis", category: "speech")

  enum Event: Equatable {
    case delta(String)
    case completed(String)
    case failed(String)
  }

  /// One utterance segment's audio on the link. Events are matched to turns in order, then by
  /// `item_id` once known. A finished turn stays as a placeholder so a late event is dropped
  /// instead of reaching the next turn.
  final class Turn {
    fileprivate let deliver: (Event) -> Void
    fileprivate var item: String?
    fileprivate var committed = false
    fileprivate var cleared = false
    fileprivate var finished = false
    fileprivate var finishedAt = 0.0
    /// The commit's own `event_id`, so an error that names it fails this turn alone.
    fileprivate var commitEvent: String?
    /// Why the turn could not start (`no_key`, `expired`); nothing is sent for it.
    fileprivate(set) var failure: String?
    /// Uptime when its first audio was handed to the socket.
    fileprivate(set) var firstSent: Double?

    fileprivate init(_ deliver: @escaping (Event) -> Void) { self.deliver = deliver }
  }

  let queue: DispatchQueue
  private let url: URL
  private let session: URLSession
  /// Tests read every trace line; they carry stage names, codes and milliseconds only.
  var onTrace: ((String) -> Void)?
  /// Measurement only (the speech bench): every completed transcript, used or not. Queue; never logged.
  var onTranscript: ((String) -> Void)?
  /// The secret is expired or rejected (`expired`), or a turn started with none (`no_key`), with
  /// the key generation that failed. Once per key: not again until `setKey`. Queue.
  var onKeyLost: ((String, Int) -> Void)?
  /// Delivered on the same queue as key loss with its key generation, so renewal cannot race UI.
  var onKeyReady: ((Int) -> Void)?
  /// Generation of the latest key set on this link. Queue.
  private(set) var keyGeneration = 0
  /// Audio bytes handed to the socket since this link was made. Queue.
  private(set) var sentBytes = 0
  // Queue.
  private var secret: String?
  private var model = "gpt-live-transcribe"
  private var expired = false
  private var keyLostSent = false
  private var wanted = false
  private var task: URLSessionWebSocketTask?
  private var connection = 0
  /// Key generation that authenticated `task`, or 0 when no socket is open. Queue.
  private var connectionKey = 0
  private var opened = false
  private var connectedAt = 0.0
  private var turns: [Turn] = []
  private var current: Turn?
  private var pending = Data()
  private var commits = 0

  init(queue: DispatchQueue, url: URL = OpenAISpeechLink.productionURL, session: URLSession? = nil) {
    self.queue = queue
    self.url = url
    self.session = session ?? {
      let configuration = URLSessionConfiguration.ephemeral
      configuration.waitsForConnectivity = false
      // A quiet room sends nothing for minutes; the socket must not count that as a stall.
      configuration.timeoutIntervalForRequest = 3600
      return URLSession(configuration: configuration)
    }()
  }

  static var now: Double { ProcessInfo.processInfo.systemUptime }

  /// The languages a person here speaks: this Mac's language, then English.
  static func languages(_ locale: Locale = .current) -> [String] {
    var list: [String] = []
    if let code = locale.language.languageCode?.identifier.lowercased(), code.count == 2,
       code.unicodeScalars.allSatisfy({ ("a"..."z").contains($0) }) { list.append(code) }
    if !list.contains("en") { list.append("en") }
    return list
  }

  /// The recognizer's vocabulary hints as OpenAI keywords, which may not hold `<`, `>` or a line break.
  static func keywords(_ words: [String]) -> [String] {
    words.filter { $0.rangeOfCharacter(from: CharacterSet(charactersIn: "<>\r\n")) == nil }
  }

  static func sessionUpdate(model: String, languages: [String],
                            vocabulary: [String] = LiveAgentSpeech.vocabulary) -> [String: Any] {
    var transcription: [String: Any] = ["model": model, "languages": languages, "delay": "minimal"]
    // Only gpt-live-transcribe documents keywords; another model could refuse the whole update.
    if model.hasPrefix("gpt-live-transcribe") { transcription["keywords"] = keywords(vocabulary) }
    return ["type": "session.update",
            "session": ["type": "transcription",
                        "audio": ["input": ["format": ["type": "audio/pcm", "rate": 24_000],
                                            "transcription": transcription,
                                            "turn_detection": NSNull()]]]]
  }

  // MARK: Any thread

  /// A new secret is used from the next connection. With none before, a listening link connects now.
  func setKey(secret: String, model: String, generation: Int? = nil) {
    queue.async { [self] in
      let first = self.secret == nil || expired
      keyGeneration = generation ?? (keyGeneration + 1)
      self.secret = secret
      self.model = model
      expired = false
      keyLostSent = false
      onKeyReady?(keyGeneration)
      trace("key")
      if first && wanted { _ = connect() }
    }
  }

  /// Listening started: connect now so the first utterance does not pay for it.
  func warm() {
    queue.async { [self] in
      wanted = true
      _ = connect()
    }
  }

  /// OpenAI refused this session's speech: the secret is gone, so neither `warm` nor a turn can
  /// reach OpenAI again. A turn falls back to this Mac's speech with `no_key`, unreported.
  func forget() {
    queue.async { [self] in
      secret = nil
      expired = false
      wanted = false
      keyLostSent = true
      drop(connection, reason: "no_key")
    }
  }

  /// Whether the link holds a secret it would connect with. Speech queue only; tests read it.
  var holdsSecret: Bool { queue.sync { secret != nil && !expired } }

  /// Listening ended: nothing is streamed until the next `warm` or turn.
  func close() {
    queue.async { [self] in
      wanted = false
      drop(connection, reason: nil)
    }
  }

  // MARK: Queue

  /// A new utterance segment. With no usable secret the turn comes back with its `failure` set.
  func turn(_ deliver: @escaping (Event) -> Void) -> Turn {
    if let current { commit(current) }
    prune()
    let turn = Turn(deliver)
    if let reason = connect() {
      keyLost(reason)
      turn.failure = reason
      turn.finished = true
      return turn
    }
    turns.append(turn)
    current = turn
    return turn
  }

  func append(_ pcm: Data, to turn: Turn) {
    guard turn === current, !pcm.isEmpty else { return }
    pending.append(pcm)
    if pending.count >= Self.frameBytes { sendAudio(turn) }
  }

  func commit(_ turn: Turn) {
    guard turn === current else { return }
    sendAudio(turn)
    current = nil
    turn.committed = true
    commits &+= 1
    let event = "commit-\(commits)"
    turn.commitEvent = event
    send(["type": "input_audio_buffer.commit", "event_id": event])
  }

  /// Nothing more is reported for this turn. Uncommitted audio is discarded on the server.
  func cancel(_ turn: Turn) {
    if turn === current {
      current = nil
      pending.removeAll()
      turn.cleared = true
      send(["type": "input_audio_buffer.clear"])
    }
    finish(turn)
  }

  @discardableResult
  private func connect() -> String? {
    guard let secret else { return "no_key" }
    if expired { return "expired" }
    if task != nil { return nil }
    var request = URLRequest(url: url)
    request.setValue("Bearer " + secret, forHTTPHeaderField: "Authorization")
    let task = session.webSocketTask(with: request)
    connection &+= 1
    let id = connection
    self.task = task
    connectionKey = keyGeneration
    opened = false
    connectedAt = Self.now
    trace("connect")
    task.resume()
    send(Self.sessionUpdate(model: model, languages: Self.languages()))
    receive(task, id)
    queue.asyncAfter(deadline: .now() + Self.connectLimit) { [weak self] in
      guard let self, self.connection == id, self.task != nil, !self.opened else { return }
      self.drop(id, reason: "connect_failed")
    }
    return nil
  }

  private func receive(_ task: URLSessionWebSocketTask, _ id: Int) {
    task.receive { [weak self] result in
      guard let self else { return }
      self.queue.async {
        guard self.connection == id, self.task === task else { return }
        switch result {
        case .failure:
          let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
          self.trace("closed status=\(status) code=\(task.closeCode.rawValue)")
          if status == 401 || status == 403 {
            self.authFailed(id)
          } else {
            self.drop(id, reason: self.expired ? "expired" : "connect_failed")
          }
        case .success(let message):
          switch message {
          case .string(let text): self.handle(Data(text.utf8))
          case .data(let data): self.handle(data)
          @unknown default: break
          }
          self.receive(task, id)
        }
      }
    }
  }

  private func handle(_ data: Data) {
    guard let event = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let type = event["type"] as? String else { return }
    let item = event["item_id"] as? String
    switch type {
    case "session.created", "session.updated":
      if !opened { trace("open ms=\(Int((Self.now - connectedAt) * 1000))") }
      opened = true
    case "input_audio_buffer.committed":
      _ = owner(item, committed: true)
    case "input_audio_buffer.cleared":
      turns.removeAll { $0.cleared && $0.item == nil }
    case "conversation.item.input_audio_transcription.delta":
      guard let turn = owner(item, committed: false), !turn.finished else { return }
      turn.deliver(.delta(event["delta"] as? String ?? ""))
    case "conversation.item.input_audio_transcription.completed":
      onTranscript?(event["transcript"] as? String ?? "")
      guard let turn = owner(item, committed: true) else { return }
      turns.removeAll { $0 === turn }
      guard !turn.finished else { return }
      turn.finished = true
      turn.deliver(.completed(event["transcript"] as? String ?? ""))
    case "conversation.item.input_audio_transcription.failed":
      guard let turn = owner(item, committed: true) else { return }
      turns.removeAll { $0 === turn }
      trace("item failed")
      guard !turn.finished else { return }
      turn.finished = true
      turn.deliver(.failed("provider_error"))
    case "error":
      // Never the message: a provider message can quote what the client sent.
      let raw = (event["error"] as? [String: Any])?["code"] as? String ?? ""
      let code = raw.range(of: #"^[a-z0-9_.]{1,64}\z"#, options: .regularExpression) != nil ? raw : "other"
      trace("provider error code=\(code)")
      // Only the secret itself needs a new one. A session that ran out (60 minutes) is a plain
      // close: the next turn reconnects with the same secret.
      if code.contains("api_key") || code.contains("secret") || code == "unauthorized" {
        authFailed(connection)
        return
      }
      if code == "session_expired" {
        drop(connection, reason: "connect_failed")
        return
      }
      // The commit it refused gets no committed event: drop its turn, or it takes the next item.
      // Its audio may still be in the server's buffer: clear it. A turn already appending loses
      // its audio with it, so that turn falls back too.
      if let cause = (event["error"] as? [String: Any])?["event_id"] as? String,
         let turn = turns.first(where: { $0.commitEvent == cause }) {
        turns.removeAll { $0 === turn }
        send(["type": "input_audio_buffer.clear"])
        if let next = current, next !== turn, !next.finished {
          current = nil
          pending.removeAll()
          turns.removeAll { $0 === next }
          finish(next)
          next.deliver(.failed("provider_error"))
        }
        guard !turn.finished else { return }
        finish(turn)
        turn.deliver(.failed("provider_error"))
        return
      }
      // An error that names no turn: which turns it ended is unknown, and one left waiting could
      // take a later turn's item. Every turn owed an answer falls back and the next reconnects.
      drop(connection, reason: "provider_error")
    default: break
    }
  }

  /// The turn an event is about: the one with its `item_id`, else the oldest without one.
  private func owner(_ item: String?, committed: Bool) -> Turn? {
    if let item, let turn = turns.first(where: { $0.item == item }) { return turn }
    let open = turns.filter { $0.item == nil && !($0.cleared && !$0.committed) }
    let turn = (committed ? open.first(where: \.committed) : nil) ?? open.first
    if let item { turn?.item = item }
    return turn
  }

  private func finish(_ turn: Turn) {
    guard !turn.finished else { return }
    turn.finished = true
    turn.finishedAt = Self.now
  }

  /// A placeholder whose answer never came stops holding its place after a while.
  private func prune() {
    let now = Self.now
    turns.removeAll { $0.finished && now - $0.finishedAt > 10 }
  }

  private func sendAudio(_ turn: Turn) {
    let bytes = pending.count - pending.count % 2
    guard bytes > 0 else { return }
    let chunk = pending.prefix(bytes)
    pending.removeFirst(bytes)
    if turn.firstSent == nil { turn.firstSent = Self.now }
    sentBytes += bytes
    send(["type": "input_audio_buffer.append", "audio": chunk.base64EncodedString()])
  }

  private func send(_ message: [String: Any]) {
    guard let task, let data = try? JSONSerialization.data(withJSONObject: message, options: [.withoutEscapingSlashes]),
          let text = String(data: data, encoding: .utf8) else { return }
    let id = connection
    task.send(.string(text)) { [weak self] error in
      guard error != nil, let self else { return }
      self.queue.async {
        // A late failure from a closed socket must not mark a newer secret expired.
        guard self.connection == id, self.task === task else { return }
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 || status == 403 {
          self.authFailed(id)
        } else {
          self.drop(id, reason: self.expired ? "expired" : "connect_failed")
        }
      }
    }
  }

  /// The connection is gone: every turn still owed an answer fails with `reason`.
  /// An auth failure belongs to the latest key only when this socket opened with it. If a fresher
  /// key arrived while the old socket was open, drop the old socket without poisoning the new key
  /// and reconnect with the newer key when listening still wants a connection.
  private func authFailed(_ id: Int) {
    if connectionKey == keyGeneration {
      markExpired()
      drop(id, reason: "expired")
      return
    }
    drop(id, reason: "connect_failed")
    if wanted { _ = connect() }
  }

  private func drop(_ id: Int, reason: String?) {
    guard id == connection, let task else { return }
    self.task = nil
    connectionKey = 0
    opened = false
    task.cancel(with: .normalClosure, reason: nil)
    trace("drop reason=\(reason ?? "closed")")
    let owed = turns.filter { !$0.finished }
    turns.removeAll()
    current = nil
    pending.removeAll()
    for turn in owed {
      turn.finished = true
      turn.deliver(.failed(reason ?? "connect_failed"))
    }
  }

  private func markExpired() {
    expired = true
    keyLost("expired")
  }

  private func keyLost(_ reason: String) {
    guard !keyLostSent else { return }
    keyLostSent = true
    trace("key lost reason=\(reason)")
    onKeyLost?(reason, keyGeneration)
  }

  private func trace(_ line: String) {
    Self.log.info("cloud \(line, privacy: .public)")
    onTrace?(line)
  }
}

/// OpenAI's deltas are the partials and its completed transcript the final. The same audio goes
/// to the recognizer on this Mac, whose text stands in when OpenAI cannot answer this segment.
@available(macOS 14, *)
final class OpenAISpeechBackend: SpeechBackend {
  static let id = "openai-realtime"
  var id: String { Self.id }
  let apple: SpeechBackend
  let link: OpenAISpeechLink
  /// Speech queue: once per segment that used the recognizer here instead.
  var onFallback: ((String) -> Void)?

  init(apple: SpeechBackend, link: OpenAISpeechLink) {
    self.apple = apple
    self.link = link
  }

  /// Whether the recognizer here can back OpenAI up. Voice availability on this route is decided
  /// by `LiveAgentSpeech.available` (`AppleSpeechRole.backup`), which also counts OpenAI's key.
  var ready: Bool { apple.ready }

  func segment(on queue: DispatchQueue, preroll: [AVAudioPCMBuffer],
               events: SpeechSegmentEvents) -> SpeechSegment? {
    let segment = OpenAISpeechSegment(backend: self, queue: queue, preroll: preroll, events: events)
    return segment.startable ? segment : nil
  }
}

@available(macOS 14, *)
final class OpenAISpeechSegment: SpeechSegment, SpeechSegmentTrace {
  private static let log = Logger(subsystem: "dev.persi.jarvis", category: "speech")
  private let backend: OpenAISpeechBackend
  private let queue: DispatchQueue
  private let events: SpeechSegmentEvents
  private let started = OpenAISpeechLink.now
  private var apple: SpeechSegment?
  private var turn: OpenAISpeechLink.Turn?
  private var cloud = CloudTurn()
  private let pcm = SpeechPCM24k()
  private var appleText = ""
  private var appleFinal: String?
  private var appleFailed: Bool?
  /// Audio came after the recognizer's early final, so its text misses words.
  private var appleStale = false
  private var done = false
  private var wakeToken = 0
  private var sentLogged = false
  /// Why OpenAI could not answer this segment.
  private var reason: String?
  /// The recognizer here gave this segment a final with words.
  private var delivered = false

  /// The fallback reason, or `lost` when words were heard but none can be delivered: neither
  /// recognizer answered, or there is none here. Read when the segment ends, so it is current.
  var fallback: String? {
    guard let reason else { return nil }
    if delivered || reason == "lost" { return reason }
    let heard = !cloud.text.isEmpty || !appleText.isEmpty || !(appleFinal ?? "").isEmpty
    // A recognizer here that only reported no speech heard nothing: that is not a loss.
    return heard || apple == nil || appleFailed == true ? "lost" : reason
  }

  init(backend: OpenAISpeechBackend, queue: DispatchQueue, preroll: [AVAudioPCMBuffer], events: SpeechSegmentEvents) {
    self.backend = backend
    self.queue = queue
    self.events = events
    apple = backend.apple.segment(on: queue, preroll: preroll, events: SpeechSegmentEvents(
      result: { [weak self] text, isFinal in self?.appleResult(text, isFinal) },
      failed: { [weak self] unavailable in self?.appleFailure(unavailable) }))
    let turn = backend.link.turn { [weak self] event in self?.cloudEvent(event) }
    self.turn = turn
    if let reason = turn.failure {
      fallBack(reason)
    } else {
      for buffer in preroll { send(buffer) }
    }
  }

  /// Something can answer: OpenAI, or the recognizer here.
  var startable: Bool { apple != nil || reason == nil }
  var firstSent: Double? { turn?.firstSent }
  var producer: String { reason == nil ? backend.id : "apple" }

  func append(_ buffer: AVAudioPCMBuffer) {
    guard !done else { return }
    if appleFinal != nil { appleStale = true }
    apple?.append(buffer)
    if reason == nil { send(buffer) }
  }

  func endAudio() {
    guard !done else { return }
    apple?.endAudio()
    if reason == nil, let turn {
      backend.link.append(pcm.flush(), to: turn)
      backend.link.commit(turn)
    }
    decide(cloud.endAudio(at: OpenAISpeechLink.now))
  }

  func cancel() {
    done = true
    wakeToken += 1
    apple?.cancel()
    if let turn { backend.link.cancel(turn) }
  }

  private func send(_ buffer: AVAudioPCMBuffer) {
    guard let turn else { return }
    backend.link.append(pcm.convert(buffer), to: turn)
    if !sentLogged, let first = turn.firstSent {
      sentLogged = true
      Self.log.info("first sent ms=\(Int((first - self.started) * 1000))")
    }
  }

  private func cloudEvent(_ event: OpenAISpeechLink.Event) {
    guard !done, reason == nil else { return }
    let now = OpenAISpeechLink.now
    switch event {
    case .delta(let piece): decide(cloud.delta(piece, at: now))
    case .completed(let transcript): decide(cloud.completed(transcript, at: now))
    case .failed(let reason): decide(cloud.failed(reason))
    }
  }

  private func decide(_ report: CloudTurn.Report?) {
    switch report {
    case .partial(let text):
      events.result(AgentText.line(text, max: AgentWire.maxText), false)
    case .final(let text):
      done = true
      wakeToken += 1
      apple?.cancel()
      if let turn { backend.link.cancel(turn) }
      events.result(AgentText.line(text, max: AgentWire.maxText), true)
      return
    case .fallback(let reason):
      fallBack(reason)
      return
    case nil: break
    }
    schedule()
  }

  private func schedule() {
    wakeToken += 1
    guard !done, reason == nil, let at = cloud.wake else { return }
    let token = wakeToken
    queue.asyncAfter(deadline: .now() + max(0, at - OpenAISpeechLink.now)) { [weak self] in
      guard let self, self.wakeToken == token, !self.done else { return }
      self.decide(self.cloud.tick(at: OpenAISpeechLink.now))
    }
  }

  /// OpenAI cannot answer this segment: the recognizer here does, as if it were the only one.
  private func fallBack(_ reason: String) {
    guard self.reason == nil, !done else { return }
    self.reason = reason
    wakeToken += 1
    Self.log.notice("fallback reason=\(reason, privacy: .public)")
    if let turn { backend.link.cancel(turn) }
    backend.onFallback?(reason)
    guard apple != nil else {
      done = true
      events.failed(true)
      return
    }
    if let appleFailed {
      done = true
      events.failed(appleFailed)
    } else if appleStale {
      // Never act on a cut-short request: the utterance is a cancel, and the note says so.
      self.reason = "lost"
      done = true
      events.failed(false)
    } else if let appleFinal {
      done = true
      delivered = !appleFinal.isEmpty
      events.result(appleFinal, true)
    } else if !appleText.isEmpty {
      events.result(appleText, false)
    }
  }

  private func appleResult(_ text: String, _ isFinal: Bool) {
    guard !done else { return }
    // While OpenAI answers, the recognizer here is held back: one voice only. An early final
    // from it is kept, not reported, so the utterance does not start another segment.
    if isFinal { appleFinal = text } else { appleText = text }
    guard reason != nil else { return }
    if isFinal {
      done = true
      delivered = !text.isEmpty
    }
    events.result(text, isFinal)
  }

  private func appleFailure(_ unavailable: Bool) {
    guard !done else { return }
    appleFailed = unavailable
    guard reason != nil else { return }
    done = true
    events.failed(unavailable)
  }
}
