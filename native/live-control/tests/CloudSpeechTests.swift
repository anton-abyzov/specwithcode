import AVFoundation
import Foundation
import Network

/// OpenAI real-time transcription in the helper, offline: a local WebSocket server on 127.0.0.1
/// plays OpenAI, and a fake stands in for the recognizer on this Mac, so no grant, microphone or
/// network is used. The secret is synthetic.
@main
struct CloudSpeechTests {
  static var checks = 0
  static let secret = "ek_test_SYNTHETIC"

  static func expect(_ condition: @autoclosure () -> Bool, _ message: @autoclosure () -> String,
                     file: StaticString = #fileID, line: UInt = #line) {
    checks += 1
    if !condition() {
      FileHandle.standardError.write(Data("FAIL \(file):\(line) \(message())\n".utf8))
      exit(1)
    }
  }

  /// Spins the main run loop, so main-thread work the code under test queued still runs.
  static func until(_ what: String, _ seconds: Double = 4, file: StaticString = #fileID, line: UInt = #line,
                   _ condition: () -> Bool) {
    let end = Date().addingTimeInterval(seconds)
    while !condition() {
      if Date() > end { expect(false, "timed out waiting: " + what, file: file, line: line) }
      RunLoop.main.run(until: Date().addingTimeInterval(0.005))
    }
  }

  static func settle(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

  // MARK: Fakes

  /// The recognizer on this Mac, scripted by the test.
  final class FakeApple: SpeechBackend {
    final class Segment: SpeechSegment {
      let events: SpeechSegmentEvents
      var frames = 0
      var ended = false
      var cancelled = false
      init(_ events: SpeechSegmentEvents, preroll: [AVAudioPCMBuffer]) {
        self.events = events
        frames = preroll.reduce(0) { $0 + Int($1.frameLength) }
      }
      func append(_ buffer: AVAudioPCMBuffer) { frames += Int(buffer.frameLength) }
      func endAudio() { ended = true }
      func cancel() { cancelled = true }
    }
    let id = "apple"
    var ready: Bool { true }
    var available = true
    var made: [Segment] = []
    func segment(on queue: DispatchQueue, preroll: [AVAudioPCMBuffer], events: SpeechSegmentEvents) -> SpeechSegment? {
      guard available else { return nil }
      let segment = Segment(events, preroll: preroll)
      made.append(segment)
      return segment
    }
  }

  /// What one segment reported to its caller, in order. Speech queue.
  final class Recorder {
    var results: [(text: String, final: Bool)] = []
    var failures: [Bool] = []
    var finalAt: Double?
    /// Set once the segment exists: noted at its final or failure, as LiveAgentSpeech does.
    weak var segment: SpeechSegment?
    var trace = SpeechTrace()
    var events: SpeechSegmentEvents {
      SpeechSegmentEvents(
        result: { [self] text, isFinal in
          results.append((text, isFinal))
          if isFinal {
            finalAt = OpenAISpeechLink.now
            noteSegment()
          }
        },
        failed: { [self] unavailable in
          failures.append(unavailable)
          noteSegment()
        })
    }
    func noteSegment() { if let traced = segment as? SpeechSegmentTrace { trace.note(traced) } }
    var partials: [String] { results.filter { !$0.final }.map(\.text) }
    var final: String? { results.first(where: \.final)?.text }
  }

  /// OpenAI's transcription socket, scripted per test. Its state lives on its own queue.
  final class MockServer {
    let queue = DispatchQueue(label: "cloudspeech.mock")
    private var listener: NWListener!
    private(set) var port: UInt16 = 0
    var headers: [[String: String]] = []
    var messages: [[String: Any]] = []
    var connections: [NWConnection] = []
    var greet = true
    var onMessage: ((MockServer, NWConnection, [String: Any]) -> Void)?

    /// `raw401`: a plain HTTP server that refuses every upgrade with 401.
    init(raw401: Bool = false) {
      let parameters = NWParameters.tcp
      parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
      if !raw401 {
        let options = NWProtocolWebSocket.Options()
        options.autoReplyPing = true
        options.setClientRequestHandler(queue) { [weak self] _, headers in
          var map: [String: String] = [:]
          for header in headers { map[header.name.lowercased()] = header.value }
          self?.headers.append(map)
          return NWProtocolWebSocket.Response(status: .accept, subprotocol: nil)
        }
        parameters.defaultProtocolStack.applicationProtocols.insert(options, at: 0)
      }
      listener = try! NWListener(using: parameters)
      let ready = DispatchSemaphore(value: 0)
      listener.stateUpdateHandler = { state in if case .ready = state { ready.signal() } }
      listener.newConnectionHandler = { [weak self] connection in
        guard let self else { return }
        self.connections.append(connection)
        if raw401 {
          connection.start(queue: self.queue)
          connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, _, _ in
            var map: [String: String] = [:]
            for line in String(decoding: data ?? Data(), as: UTF8.self).components(separatedBy: "\r\n").dropFirst() {
              guard let colon = line.firstIndex(of: ":") else { continue }
              map[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            }
            self?.headers.append(map)
            let reply = "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            connection.send(content: Data(reply.utf8), completion: .contentProcessed { _ in connection.cancel() })
          }
          return
        }
        connection.stateUpdateHandler = { [weak self] state in
          guard let self, case .ready = state, self.greet else { return }
          self.send(connection, ["type": "session.created"])
        }
        connection.start(queue: self.queue)
        self.read(connection)
      }
      listener.start(queue: queue)
      _ = ready.wait(timeout: .now() + 5)
      port = listener.port?.rawValue ?? 0
    }

    var url: URL { URL(string: "ws://127.0.0.1:\(port)/v1/realtime?intent=transcription")! }

    private func read(_ connection: NWConnection) {
      connection.receiveMessage { [weak self] data, _, _, error in
        guard let self, error == nil else { return }
        if let data, let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
          self.messages.append(object)
          self.onMessage?(self, connection, object)
        }
        self.read(connection)
      }
    }

    func send(_ connection: NWConnection, _ object: [String: Any]) {
      let data = try! JSONSerialization.data(withJSONObject: object)
      let meta = NWProtocolWebSocket.Metadata(opcode: .text)
      let context = NWConnection.ContentContext(identifier: "text", metadata: [meta])
      connection.send(content: data, contentContext: context, isComplete: true, completion: .contentProcessed { _ in })
    }

    func sync<T>(_ body: (MockServer) -> T) -> T { queue.sync { body(self) } }
    func types() -> [String] { sync { $0.messages.compactMap { $0["type"] as? String } } }
    func stop() {
      listener.cancel()
      queue.sync { for connection in connections { connection.cancel() } }
    }
  }

  /// One backend against one server, with its own speech queue.
  final class Rig {
    let queue = DispatchQueue(label: "cloudspeech.speech")
    let apple = FakeApple()
    let link: OpenAISpeechLink
    let backend: OpenAISpeechBackend
    var fallbacks: [String] = []
    var traces: [String] = []
    var keyLost: [String] = []
    var keyAvailability: [Bool] = []
    var keyReadyGens: [Int] = []
    var keyLostGens: [Int] = []

    /// The shipped backend: the completed transcript is the final.
    init(url: URL, key: Bool = true) {
      link = OpenAISpeechLink(queue: queue, url: url)
      backend = OpenAISpeechBackend(apple: apple, link: link)
      backend.onFallback = { [weak self] reason in self?.fallbacks.append(reason) }
      link.onTrace = { [weak self] line in self?.traces.append(line) }
      link.onKeyReady = { [weak self] gen in
        self?.keyAvailability.append(true)
        self?.keyReadyGens.append(gen)
      }
      link.onKeyLost = { [weak self] reason, gen in
        self?.keyLost.append(reason)
        self?.keyAvailability.append(false)
        self?.keyLostGens.append(gen)
      }
      if key { link.setKey(secret: CloudSpeechTests.secret, model: "gpt-live-transcribe") }
    }

    func segment(_ recorder: Recorder, preroll: [AVAudioPCMBuffer] = []) -> SpeechSegment? {
      queue.sync {
        let segment = backend.segment(on: queue, preroll: preroll, events: recorder.events)
        recorder.segment = segment
        return segment
      }
    }

    func sync<T>(_ body: () -> T) -> T { queue.sync(execute: body) }
  }

  // MARK: Audio

  /// Non-interleaved Float32 like the tap, a sine of `hz` at `amplitude` on every channel.
  static func tone(rate: Double, channels: AVAudioChannelCount = 1, seconds: Double, hz: Double = 440,
                   amplitude: Float = 0.5, frames: Int = 1024) -> [AVAudioPCMBuffer] {
    let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: channels)!
    let total = Int(rate * seconds)
    var out: [AVAudioPCMBuffer] = []
    var at = 0
    while at < total {
      let count = min(frames, total - at)
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count))!
      buffer.frameLength = AVAudioFrameCount(count)
      for channel in 0..<Int(channels) {
        for i in 0..<count {
          buffer.floatChannelData![channel][i] = amplitude * Float(sin(2 * Double.pi * hz * Double(at + i) / rate))
        }
      }
      out.append(buffer)
      at += count
    }
    return out
  }

  static func samples(_ data: Data) -> [Int16] {
    data.withUnsafeBytes { Array($0.bindMemory(to: Int16.self)) }.map { Int16(littleEndian: $0) }
  }

  static func converter() {
    for (rate, channels) in [(48_000.0, AVAudioChannelCount(1)), (24_000.0, 1), (44_100.0, 1), (48_000.0, 2)] {
      let pcm = SpeechPCM24k()
      var data = Data()
      for buffer in tone(rate: rate, channels: channels, seconds: 1) { data += pcm.convert(buffer) }
      data += pcm.flush()
      let name = "\(Int(rate)) Hz \(channels) ch"
      expect(data.count % 2 == 0, "\(name): whole samples")
      expect(abs(data.count - 48_000) <= 200, "\(name): one second is 48000 bytes, got \(data.count)")
      let values = samples(data).map { Double($0) / 32_768 }
      // Skip the resampler's edges.
      let middle = Array(values[2_400..<(values.count - 2_400)])
      let rms = sqrt(middle.reduce(0) { $0 + $1 * $1 } / Double(middle.count))
      expect(abs(rms - 0.5 / 2.0.squareRoot()) < 0.02, "\(name): level kept, rms \(rms)")
      var crossings = 0
      for i in 1..<middle.count where (middle[i - 1] < 0) != (middle[i] < 0) { crossings += 1 }
      let hz = Double(crossings) / 2 / (Double(middle.count) / 24_000)
      expect(abs(hz - 440) < 4, "\(name): frequency kept, \(hz) Hz")
    }
    let pcm = SpeechPCM24k()
    expect(pcm.flush().isEmpty, "nothing to flush before audio")
  }

  // MARK: Pure rule

  static func cloudTurn() {
    var turn = CloudTurn()
    expect(turn.wake == nil, "nothing owed before the end")
    expect(turn.delta("Type", at: 1) == .partial("Type"), "a delta is a partial")
    expect(turn.delta(" hello", at: 1.1) == .partial("Type hello"), "deltas add up")
    expect(turn.delta("", at: 1.2) == nil, "an empty delta changes nothing")
    expect(turn.endAudio(at: 2) == nil && turn.wake == 2 + CloudTurn.deadline, "completed waits up to the deadline")
    expect(turn.tick(at: 2.5) == nil, "still waiting")
    expect(turn.completed("Type hello.", at: 2.5) == .final("Type hello."), "completed is the final")
    expect(turn.completed("again", at: 2.6) == nil && turn.failed("provider_error") == nil, "one answer only")

    var late = CloudTurn()
    _ = late.endAudio(at: 5)
    expect(late.tick(at: 6.1) == nil, "not before the deadline")
    expect(late.tick(at: 6.2) == .fallback("timeout"), "the deadline is a timeout")

    // Deltas quiet long before the end are still not the final: the last words may be missing.
    var cut = CloudTurn()
    expect(cut.delta("Delete that file", at: 1) == .partial("Delete that file"), "the deltas show")
    expect(cut.endAudio(at: 3) == nil && cut.wake == 3 + CloudTurn.deadline, "no final at the end of audio")
    expect(cut.tick(at: 3.5) == nil, "no final from quiet deltas")
    expect(cut.completed("Delete that file in the downloads.", at: 3.6) == .final("Delete that file in the downloads."),
           "the completed transcript is the final, whole")
    var cutTimeout = CloudTurn()
    _ = cutTimeout.delta("Delete that file", at: 1)
    _ = cutTimeout.endAudio(at: 3)
    expect(cutTimeout.tick(at: 4.2) == .fallback("timeout"), "with no completed, the deadline falls back")
    expect(cutTimeout.completed("Delete that file.", at: 4.3) == nil, "a completed after the deadline is ignored")

    var lateDelta = CloudTurn()
    expect(lateDelta.endAudio(at: 1) == nil, "no delta at the end")
    expect(lateDelta.delta("Open", at: 1.1) == .partial("Open"), "a late delta still shows")
    expect(lateDelta.completed("", at: 1.5) == .final(""), "an empty completed is no speech")

    var failed = CloudTurn()
    expect(failed.failed("provider_error") == .fallback("provider_error"), "a failure falls back")
    expect(CloudTurn.deadline == 1.2, "shipped deadline")
  }

  // MARK: Link and backend

  static func handshake() {
    let server = MockServer()
    let rig = Rig(url: server.url)
    rig.link.warm()
    until("session.update") { !server.types().isEmpty }
    let headers = server.sync { $0.headers }
    expect(headers.count == 1 && headers[0]["authorization"] == "Bearer " + secret, "the secret is a bearer header")
    let update = server.sync { $0.messages[0] }
    expect(update["type"] as? String == "session.update", "session.update first")
    let session = update["session"] as? [String: Any] ?? [:]
    let input = ((session["audio"] as? [String: Any])?["input"] as? [String: Any]) ?? [:]
    let format = input["format"] as? [String: Any] ?? [:]
    let transcription = input["transcription"] as? [String: Any] ?? [:]
    expect(session["type"] as? String == "transcription" && session.count == 2, "a transcription session")
    expect(format["type"] as? String == "audio/pcm" && format["rate"] as? Int == 24_000 && format.count == 2, "24 kHz PCM")
    expect(transcription["model"] as? String == "gpt-live-transcribe" && transcription["delay"] as? String == "minimal"
      && transcription.count == 4, "model, minimal delay and keywords")
    expect(transcription["keywords"] as? [String] == LiveAgentSpeech.vocabulary, "the vocabulary hints are keywords")
    let languages = transcription["languages"] as? [String] ?? []
    expect(languages == OpenAISpeechLink.languages() && languages.last == "en" && languages.count <= 2
      && languages.allSatisfy { $0.count == 2 }, "this Mac's language, then English")
    expect(input["turn_detection"] is NSNull && input.count == 3, "the client commits")
    expect(OpenAISpeechLink.languages(Locale(identifier: "de_DE")) == ["de", "en"], "German then English")
    let other = OpenAISpeechLink.sessionUpdate(model: "gpt-transcribe", languages: ["en"])
    let otherInput = ((other["session"] as? [String: Any])?["audio"] as? [String: Any])?["input"] as? [String: Any]
    let otherTranscription = otherInput?["transcription"] as? [String: Any] ?? [:]
    expect(otherTranscription["keywords"] == nil && otherTranscription.count == 3, "keywords only for gpt-live-transcribe")
    expect(OpenAISpeechLink.keywords(["Safari", "a<b", "c>d", "e\rf", "g\nh", "i\r\nj", "Persi Jarvis"])
      == ["Safari", "Persi Jarvis"], "no angle bracket or line break in a keyword")
    let dated = OpenAISpeechLink.sessionUpdate(model: "gpt-live-transcribe-2026-12-01", languages: ["en"], vocabulary: ["Zoom", "<x>"])
    let datedInput = ((dated["session"] as? [String: Any])?["audio"] as? [String: Any])?["input"] as? [String: Any]
    expect((datedInput?["transcription"] as? [String: Any])?["keywords"] as? [String] == ["Zoom"], "a dated model id gets keywords")
    expect(OpenAISpeechLink.languages(Locale(identifier: "en_GB")) == ["en"], "English once")
    rig.link.warm()
    settle(0.2)
    expect(server.sync { $0.connections.count } == 1, "warm twice is one connection")
    rig.link.close()
    server.stop()
  }

  static func framing() {
    let server = MockServer()
    let rig = Rig(url: server.url)
    let recorder = Recorder()
    let audio = tone(rate: 48_000, seconds: 1)
    guard let segment = rig.segment(recorder, preroll: Array(audio.prefix(4))) else { return expect(false, "segment") }
    rig.sync { for buffer in audio.dropFirst(4) { segment.append(buffer) } }
    rig.sync { segment.endAudio() }
    until("commit") { server.types().contains("input_audio_buffer.commit") }
    let messages = server.sync { $0.messages }
    let types = messages.compactMap { $0["type"] as? String }
    expect(types.first == "session.update" && types.last == "input_audio_buffer.commit", "update, audio, commit")
    let appends = messages.filter { $0["type"] as? String == "input_audio_buffer.append" }
    expect(appends.count + 2 == messages.count, "only appends between them")
    let sizes = appends.map { Data(base64Encoded: $0["audio"] as? String ?? "")?.count ?? -1 }
    expect(sizes.allSatisfy { $0 > 0 && $0 % 2 == 0 }, "whole PCM16 samples")
    expect(sizes.dropLast().allSatisfy { $0 >= OpenAISpeechLink.frameBytes && $0 < OpenAISpeechLink.frameBytes * 2 },
           "about 40 ms per append")
    expect(abs(sizes.reduce(0, +) - 48_000) <= 200, "one second, preroll included: \(sizes.reduce(0, +)) bytes")
    expect(appends.allSatisfy { $0.count == 2 }, "append carries only audio")
    let commit = messages.last ?? [:]
    expect(commit.count == 2 && (commit["event_id"] as? String)?.hasPrefix("commit-") == true, "a commit carries its own event_id")
    expect(rig.sync { rig.apple.made.first?.frames } == 48_000 && rig.sync { rig.apple.made.first?.ended } == true,
           "the recognizer here hears the same audio")
    rig.sync { segment.cancel() }
    rig.link.close()
    server.stop()
  }

  static func partialsAndFinal() {
    let server = MockServer()
    var appended = 0
    server.onMessage = { server, connection, message in
      switch message["type"] as? String {
      case "input_audio_buffer.append":
        appended += 1
        if appended == 2 { server.send(connection, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i1", "delta": "Type"]) }
        if appended == 4 { server.send(connection, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i1", "delta": " hello"]) }
      case "input_audio_buffer.commit":
        server.send(connection, ["type": "input_audio_buffer.committed", "item_id": "i1"])
        server.send(connection, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i1",
                                 "transcript": "Type hello."])
      default: break
      }
    }
    let rig = Rig(url: server.url)
    rig.link.warm()
    until("open") { !server.types().isEmpty }
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "segment") }
    // The recognizer here speaks first: it must not be shown while OpenAI is the voice.
    rig.sync { rig.apple.made[0].events.result("apple words", false) }
    for buffer in tone(rate: 48_000, seconds: 0.5) {
      rig.sync { segment.append(buffer) }
      settle(0.005)
    }
    until("partials") { rig.sync { recorder.partials.count } == 2 }
    rig.sync { segment.endAudio() }
    until("final") { rig.sync { recorder.final } != nil }
    rig.sync { rig.apple.made[0].events.result("apple words", true) }
    settle(0.1)
    let results = rig.sync { recorder.results }
    expect(results.map(\.text) == ["Type", "Type hello", "Type hello."], "OpenAI's words only: \(results)")
    expect(results.map(\.final) == [false, false, true], "two partials and one final")
    expect(rig.sync { rig.fallbacks }.isEmpty, "no fallback")
    expect(rig.sync { rig.apple.made[0].cancelled }, "the recognizer here stops once OpenAI answered")
    let trace = segment as? SpeechSegmentTrace
    expect(trace?.producer == "openai-realtime" && trace?.fallback == nil && trace?.firstSent != nil, "trace")
    rig.link.close()
    server.stop()
  }

  /// Deltas stop long before the end of audio, more audio follows: nothing is final until the
  /// completed transcript, and without one the deadline falls back.
  static func completedOnly() {
    let server = MockServer()
    var completes = true
    server.onMessage = { server, connection, message in
      switch message["type"] as? String {
      case "input_audio_buffer.append" where server.messages.count == 3:
        server.send(connection, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i1", "delta": "Delete that file"])
      case "input_audio_buffer.commit":
        server.send(connection, ["type": "input_audio_buffer.committed", "item_id": "i1"])
        guard completes else { return }
        server.queue.asyncAfter(deadline: .now() + 0.5) {
          server.send(connection, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i1",
                                   "transcript": "Delete that file in the downloads."])
        }
      default: break
      }
    }
    let rig = Rig(url: server.url)
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 24_000, seconds: 0.2) { segment.append(buffer) } }
    until("delta") { rig.sync { recorder.partials } == ["Delete that file"] }
    settle(0.3)
    rig.sync { for buffer in tone(rate: 24_000, seconds: 0.3) { segment.append(buffer) } }
    let end = OpenAISpeechLink.now
    rig.sync { segment.endAudio() }
    settle(0.3)
    expect(rig.sync { recorder.final } == nil, "no final from the deltas at the end of audio")
    until("final") { rig.sync { recorder.final } != nil }
    let at = rig.sync { recorder.finalAt } ?? 0
    expect(rig.sync { recorder.final } == "Delete that file in the downloads.", "the completed transcript is the final")
    expect(at - end >= 0.45, "the final waited for completed: \(Int((at - end) * 1000)) ms")
    expect(rig.sync { rig.fallbacks }.isEmpty, "no fallback")

    // No completed: the deadline falls back, and the recognizer here answers.
    completes = false
    let silent = Recorder()
    guard let two = rig.segment(silent) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 24_000, seconds: 0.2) { two.append(buffer) } }
    let end2 = OpenAISpeechLink.now
    rig.sync { two.endAudio() }
    rig.sync { rig.apple.made[1].events.result("Delete that file in the downloads", true) }
    until("timeout", 3) { rig.sync { silent.final } != nil }
    let at2 = rig.sync { silent.finalAt } ?? 0
    expect(rig.sync { rig.fallbacks } == ["timeout"] && at2 - end2 >= CloudTurn.deadline - 0.05,
           "timeout at the deadline: \(Int((at2 - end2) * 1000)) ms")
    expect(rig.sync { silent.final } == "Delete that file in the downloads", "the recognizer here answers")
    rig.link.close()
    server.stop()
  }

  static func outOfOrder() {
    let server = MockServer()
    var commits = 0
    server.onMessage = { server, connection, message in
      guard message["type"] as? String == "input_audio_buffer.commit" else { return }
      commits += 1
      server.send(connection, ["type": "input_audio_buffer.committed", "item_id": "i\(commits)"])
      guard commits == 2 else { return }
      server.send(connection, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i2", "delta": "second"])
      server.send(connection, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i2", "transcript": "Second."])
      server.send(connection, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i1", "delta": "first"])
      server.send(connection, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i1", "transcript": "First."])
    }
    let rig = Rig(url: server.url)
    let a = Recorder(), b = Recorder()
    guard let one = rig.segment(a) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { one.append(buffer) }; one.endAudio() }
    guard let two = rig.segment(b) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { two.append(buffer) }; two.endAudio() }
    until("both finals") { rig.sync { a.final != nil && b.final != nil } }
    expect(rig.sync { a.results.map(\.text) } == ["first", "First."], "the first turn gets its own item")
    expect(rig.sync { b.results.map(\.text) } == ["second", "Second."], "the second turn gets its own item")
    rig.link.close()
    server.stop()
  }

  /// OpenAI fails this turn: the recognizer here answers, and one fallback says why.
  static func fallback(_ name: String, reason: String, script: @escaping (MockServer, NWConnection, [String: Any]) -> Void) {
    let server = MockServer()
    server.onMessage = script
    let rig = Rig(url: server.url)
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { segment.append(buffer) } }
    rig.sync { rig.apple.made[0].events.result("apple words", false) }
    let end = OpenAISpeechLink.now
    rig.sync { segment.endAudio() }
    rig.sync { rig.apple.made[0].events.result("Apple words", true) }
    until(name + " final", 3) { rig.sync { recorder.final } != nil }
    let at = rig.sync { recorder.finalAt } ?? 0
    expect(rig.sync { recorder.final } == "Apple words", name + ": the recognizer here answers")
    expect(rig.sync { rig.fallbacks } == [reason], name + ": one fallback \(reason), got \(rig.sync { rig.fallbacks })")
    expect((segment as? SpeechSegmentTrace)?.producer == "apple" && (segment as? SpeechSegmentTrace)?.fallback == reason,
           name + ": the trace names the recognizer here")
    if reason == "timeout" {
      expect(at - end >= CloudTurn.deadline - 0.05 && at - end < CloudTurn.deadline + 0.3,
             "timeout at the deadline: \(Int((at - end) * 1000)) ms")
    }
    settle(0.1)
    expect(rig.sync { recorder.results.filter(\.final).count } == 1 && rig.sync { recorder.failures }.isEmpty, name + ": one final")
    expect(!rig.sync { rig.traces }.joined().contains("SYNTHETIC"), name + ": no secret in a trace")
    rig.link.close()
    server.stop()
  }

  static func fallbacks() {
    fallback("error event", reason: "provider_error") { server, connection, message in
      guard message["type"] as? String == "input_audio_buffer.commit" else { return }
      server.send(connection, ["type": "error", "error": ["code": "server_error", "message": "rejected " + secret]])
    }
    fallback("failed item", reason: "provider_error") { server, connection, message in
      guard message["type"] as? String == "input_audio_buffer.commit" else { return }
      server.send(connection, ["type": "input_audio_buffer.committed", "item_id": "i1"])
      server.send(connection, ["type": "conversation.item.input_audio_transcription.failed", "item_id": "i1",
                               "error": ["code": "transcription_failed", "message": "nope"]])
    }
    fallback("silent server", reason: "timeout") { _, _, _ in }
    fallback("closed mid-turn", reason: "connect_failed") { _, connection, message in
      if message["type"] as? String == "input_audio_buffer.append" { connection.cancel() }
    }

    // A refused connection.
    let closed = MockServer()
    let port = closed.port
    closed.stop()
    settle(0.1)
    let rig = Rig(url: URL(string: "ws://127.0.0.1:\(port)/")!)
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.1) { segment.append(buffer) } }
    until("refused") { rig.sync { rig.fallbacks } == ["connect_failed"] }
    // After a fallback the recognizer here is the voice: its partials show at once.
    rig.sync { rig.apple.made[0].events.result("apple words", false) }
    rig.sync { segment.endAudio() }
    rig.sync { rig.apple.made[0].events.result("Apple words", true) }
    until("refused final") { rig.sync { recorder.final } == "Apple words" }
    expect(rig.sync { recorder.partials } == ["apple words"], "recognizer partials after a fallback")
    expect(rig.sync { rig.fallbacks } == ["connect_failed"], "one fallback per segment")

    // The recognizer here fails too: the segment fails.
    let both = Recorder()
    guard let failing = rig.segment(both) else { return expect(false, "segment") }
    until("refused again") { rig.sync { rig.fallbacks }.count == 2 }
    rig.sync { failing.endAudio() }
    rig.sync { rig.apple.made[1].events.failed(false) }
    until("failure") { rig.sync { both.failures } == [false] }
    expect(rig.sync { both.results }.isEmpty, "no text when neither answers")
  }

  /// A server that fails every commit with an error that names no turn, after a delta when `heard`.
  static func failingServer(heard: Bool = false) -> MockServer {
    let server = MockServer()
    var sentDelta = false
    server.onMessage = { server, connection, message in
      switch message["type"] as? String {
      case "input_audio_buffer.append" where heard && !sentDelta:
        sentDelta = true
        server.send(connection, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i1", "delta": "Delete that"])
      case "input_audio_buffer.commit":
        server.send(connection, ["type": "error", "error": ["code": "server_error"]])
      default: break
      }
    }
    return server
  }

  /// When OpenAI fails and nothing here can deliver the words heard, the note says they were lost,
  /// passed through the step the controller's speechEvent emits.
  @MainActor static func lostWords() {
    let cloud = OpenAISpeechBackend.id
    let now = OpenAISpeechLink.now
    let empty: AgentJSONObject = ["event": "final", "utterance": 7, "revision": 1, "text": ""]
    func lines(_ trace: SpeechTrace) -> [AgentJSONObject] {
      AgentRules.speechFinal(empty, words: "", clean: "", trace: trace, cloud: cloud, now: now)
    }
    func noted(_ out: [AgentJSONObject], _ reason: String?) -> Bool {
      guard let reason else { return out.count == 1 && out[0]["event"] as? String == "final" }
      return out.count == 2 && out[0]["event"] as? String == "speechFallback" && out[0]["reason"] as? String == reason
        && out[1]["text"] as? String == "" && out.allSatisfy { AgentMessages.event($0) }
    }

    // Both fail after the recognizer here heard words.
    let server = failingServer()
    let rig = Rig(url: server.url)
    let both = Recorder()
    guard let one = rig.segment(both) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { one.append(buffer) } }
    rig.sync { rig.apple.made[0].events.result("delete that", false) }
    rig.sync { one.endAudio() }
    until("provider error") { rig.sync { rig.fallbacks } == ["provider_error"] }
    rig.sync { rig.apple.made[0].events.failed(false) }
    until("double failure") { rig.sync { both.failures } == [false] }
    expect(noted(lines(rig.sync { both.trace }), "lost"), "double failure after words: lost, \(lines(rig.sync { both.trace }))")

    // A healthy recognizer here heard nothing: no note.
    let quiet = Recorder()
    guard let two = rig.segment(quiet) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { two.append(buffer) }; two.endAudio() }
    until("second error") { rig.sync { rig.fallbacks }.count == 2 }
    rig.sync { rig.apple.made[1].events.result("", true) }
    until("empty final") { rig.sync { quiet.final } == "" }
    expect(rig.sync { quiet.trace.fallback } == "provider_error", "the reason stands")
    expect(noted(lines(rig.sync { quiet.trace }), nil), "nothing heard: no note")

    // Nothing heard by either, and the endpoint cancels the segment: no note.
    let cut = Recorder()
    guard let three = rig.segment(cut) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { three.append(buffer) }; three.endAudio() }
    until("third error") { rig.sync { rig.fallbacks }.count == 3 }
    rig.sync { cut.noteSegment(); three.cancel() }
    expect(noted(lines(rig.sync { cut.trace }), nil) && rig.sync { cut.trace.fallback } == "provider_error",
           "cancelled with nothing heard: no note")

    // The recognizer here reports no speech for a noise burst: no note either.
    let noise = Recorder()
    guard let four = rig.segment(noise) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { four.append(buffer) }; four.endAudio() }
    until("fourth error") { rig.sync { rig.fallbacks }.count == 4 }
    rig.sync { rig.apple.made[3].events.failed(false) }
    until("no speech") { rig.sync { noise.failures } == [false] }
    expect(noted(lines(rig.sync { noise.trace }), nil), "no speech and nothing heard: no note, \(lines(rig.sync { noise.trace }))")
    rig.link.close()
    server.stop()

    // OpenAI heard words before it failed; the recognizer here heard none of them.
    let deaf = failingServer(heard: true)
    let rig1 = Rig(url: deaf.url)
    let missed = Recorder()
    guard let heard = rig1.segment(missed) else { return expect(false, "segment") }
    rig1.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { heard.append(buffer) } }
    until("delta") { rig1.sync { missed.partials } == ["Delete that"] }
    rig1.sync { heard.endAudio() }
    until("error after words") { rig1.sync { rig1.fallbacks } == ["provider_error"] }
    rig1.sync { rig1.apple.made[0].events.result("", true) }
    until("empty final after words") { rig1.sync { missed.final } == "" }
    expect(noted(lines(rig1.sync { missed.trace }), "lost"), "OpenAI's words with no final: lost")
    rig1.link.close()
    deaf.stop()

    // No recognizer here, and OpenAI fails: whatever was said is lost.
    let alone = failingServer()
    let rig2 = Rig(url: alone.url)
    rig2.apple.available = false
    let nobody = Recorder()
    guard let four = rig2.segment(nobody) else { return expect(false, "an OpenAI turn starts without the recognizer here") }
    rig2.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { four.append(buffer) }; four.endAudio() }
    until("no recognizer failure") { rig2.sync { nobody.failures } == [true] }
    expect(noted(lines(rig2.sync { nobody.trace }), "lost"), "no recognizer here: lost")
    rig2.link.close()
    alone.stop()

    // The secret expired, the recognizer here had words but no final by the endpoint: lost, and
    // the key is reported once, whatever became of the utterance.
    let refused = MockServer(raw401: true)
    let rig3 = Rig(url: refused.url)
    let expiring = Recorder()
    guard let five = rig3.segment(expiring) else { return expect(false, "segment") }
    rig3.sync { rig3.apple.made[0].events.result("open my notes", false) }
    until("401") { rig3.sync { rig3.fallbacks } == ["expired"] }
    rig3.sync { five.endAudio() }
    // LiveAgentSpeech notes a segment before it cancels it at the endpoint.
    rig3.sync { expiring.noteSegment(); five.cancel() }
    expect(noted(lines(rig3.sync { expiring.trace }), "lost"), "expired with words lost: lost")
    expect(rig3.sync { rig3.keyLost } == ["expired"], "speechKeyLost expired: \(rig3.sync { rig3.keyLost })")
    let event: AgentJSONObject = ["event": "speechKeyLost", "reason": "expired"]
    expect(AgentMessages.event(event), "a valid speechKeyLost event")
    _ = rig3.segment(Recorder())
    expect(rig3.sync { rig3.keyLost } == ["expired"], "once per key")
    rig3.link.setKey(secret: "ek_test_SYNTHETIC_2", model: "gpt-live-transcribe")
    _ = rig3.segment(Recorder())
    until("a new key can expire again") { rig3.sync { rig3.keyLost } == ["expired", "expired"] }
    refused.stop()

    // No key: reported when a turn starts, once.
    let unused = MockServer()
    let rig4 = Rig(url: unused.url, key: false)
    _ = rig4.segment(Recorder())
    _ = rig4.segment(Recorder())
    expect(rig4.sync { rig4.keyLost } == ["no_key"], "speechKeyLost no_key once")
    expect(!AgentMessages.event(["event": "speechKeyLost", "reason": "timeout"])
      && !AgentMessages.event(["event": "speechKeyLost", "reason": "expired", "from": cloud]), "exact keys and reasons")
    unused.stop()
  }

  /// The recognizer here ends early, the person keeps talking, then OpenAI gives up: its text
  /// misses the rest, so the segment fails instead of reporting a cut-short final.
  static func staleApple() {
    let server = MockServer()
    let rig = Rig(url: server.url)
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.1) { segment.append(buffer) } }
    rig.sync { rig.apple.made[0].events.result("Open", true) }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.1) { segment.append(buffer) } }
    rig.sync { segment.endAudio() }
    until("timeout", 3) { rig.sync { recorder.failures } == [false] }
    settle(0.1)
    expect(rig.sync { recorder.results }.isEmpty, "no cut-short final: \(rig.sync { recorder.results })")
    expect(rig.sync { rig.fallbacks } == ["timeout"], "one fallback")

    // No audio after the early final: it holds every word and still stands.
    let whole = Recorder()
    guard let two = rig.segment(whole) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.1) { two.append(buffer) } }
    rig.sync { rig.apple.made[1].events.result("Open notes", true) }
    rig.sync { two.endAudio() }
    until("timeout final", 3) { rig.sync { whole.final } != nil }
    expect(rig.sync { whole.final } == "Open notes" && rig.sync { whole.failures }.isEmpty, "the early final stands")
    rig.link.close()
    server.stop()
  }

  /// An error that names the refused commit fails that turn alone; later turns keep their items.
  static func refusedCommit() {
    let server = MockServer()
    var commits = 0
    server.onMessage = { server, connection, message in
      guard message["type"] as? String == "input_audio_buffer.commit" else { return }
      commits += 1
      if commits == 1 {
        // The top-level event_id is the server's own; error.event_id names the client event.
        server.send(connection, ["type": "error", "event_id": "event_server_1",
                                 "error": ["type": "invalid_request_error", "code": "input_audio_buffer_commit_empty",
                                           "message": "buffer too small", "event_id": message["event_id"] ?? NSNull()]])
        return
      }
      server.send(connection, ["type": "input_audio_buffer.committed", "item_id": "i\(commits)"])
      server.send(connection, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i\(commits)",
                               "transcript": commits == 2 ? "Two." : "Three."])
    }
    let rig = Rig(url: server.url)
    let a = Recorder(), b = Recorder(), c = Recorder()
    guard let one = rig.segment(a) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { one.append(buffer) }; one.endAudio() }
    until("refused") { rig.sync { rig.fallbacks } == ["provider_error"] }
    until("the refused audio is cleared") { server.types().contains("input_audio_buffer.clear") }
    rig.sync { one.cancel() }
    guard let two = rig.segment(b) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { two.append(buffer) }; two.endAudio() }
    until("second final") { rig.sync { b.final } != nil }
    guard let three = rig.segment(c) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { three.append(buffer) }; three.endAudio() }
    until("third final") { rig.sync { c.final } != nil }
    expect(rig.sync { b.final } == "Two." && rig.sync { c.final } == "Three.", "each turn gets its own transcript")
    expect(rig.sync { rig.fallbacks } == ["provider_error"], "only the refused turn falls back")
    rig.link.close()
    server.stop()
  }

  /// The refusal arrives while the next turn is already appending: the clear takes that turn's
  /// audio too, so it falls back instead of carrying the refused turn's audio.
  static func refusedCommitDuringNext() {
    let server = MockServer()
    var refused: Any?
    var commits = 0
    server.onMessage = { server, connection, message in
      switch message["type"] as? String {
      case "input_audio_buffer.commit":
        commits += 1
        if commits == 1 { refused = message["event_id"]; return }
        server.send(connection, ["type": "input_audio_buffer.committed", "item_id": "i\(commits)"])
        server.send(connection, ["type": "conversation.item.input_audio_transcription.completed",
                                 "item_id": "i\(commits)", "transcript": "Three."])
      case "input_audio_buffer.append":
        guard let cause = refused else { return }
        refused = nil
        server.send(connection, ["type": "error", "event_id": "event_server_1",
                                 "error": ["type": "invalid_request_error", "code": "invalid_value",
                                           "message": "refused", "event_id": cause]])
      default: break
      }
    }
    let rig = Rig(url: server.url)
    let a = Recorder(), b = Recorder(), c = Recorder()
    guard let one = rig.segment(a) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { one.append(buffer) }; one.endAudio() }
    guard let two = rig.segment(b) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.3) { two.append(buffer) } }
    until("both fall back") { rig.sync { rig.fallbacks } == ["provider_error", "provider_error"] }
    until("the buffer is cleared") { server.types().contains("input_audio_buffer.clear") }
    rig.sync { two.endAudio(); one.cancel(); two.cancel() }
    expect(commits == 1, "the cleared turn commits nothing")
    guard let three = rig.segment(c) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { three.append(buffer) }; three.endAudio() }
    until("third final") { rig.sync { c.final } != nil }
    expect(rig.sync { c.final } == "Three.", "the next turn gets its own transcript")
    rig.link.close()
    server.stop()
  }

  /// An error that names no turn after turn 1's commit. Turn 1's events may still come late, or
  /// never: either way turn 2 gets its own words and never turn 1's.
  static func unattributedError(late: Bool) {
    let name = late ? "late turn 1 events" : "no turn 1 events"
    let server = MockServer()
    var first: NWConnection?
    var commits = 0
    var appends = 0
    server.onMessage = { server, connection, message in
      switch message["type"] as? String {
      case "input_audio_buffer.append" where commits == 1:
        appends += 1
        guard late, appends == 1, let first else { return }
        server.send(first, ["type": "input_audio_buffer.committed", "item_id": "i1"])
        server.send(first, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i1", "delta": "Delete that file"])
        server.send(first, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i1",
                            "transcript": "Delete that file."])
      case "input_audio_buffer.commit":
        commits += 1
        if commits == 1 {
          first = connection
          server.send(connection, ["type": "error", "error": ["code": "server_error", "message": "try again"]])
          return
        }
        server.send(connection, ["type": "input_audio_buffer.committed", "item_id": "i2"])
        server.send(connection, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i2", "delta": "Open notes"])
        server.send(connection, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i2",
                                 "transcript": "Open notes."])
      default: break
      }
    }
    let rig = Rig(url: server.url)
    let a = Recorder(), b = Recorder()
    guard let one = rig.segment(a) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { one.append(buffer) }; one.endAudio() }
    until(name + ": error") { rig.sync { rig.fallbacks } == ["provider_error"] }
    rig.sync { one.cancel() }
    guard let two = rig.segment(b) else { return expect(false, "segment") }
    for buffer in tone(rate: 48_000, seconds: 0.3) {
      rig.sync { two.append(buffer) }
      settle(0.002)
    }
    rig.sync { two.endAudio() }
    until(name + ": second final", 3) { rig.sync { b.final } != nil }
    settle(0.2)
    expect(rig.sync { b.results.map(\.text) } == ["Open notes", "Open notes."], name + ": turn 2's own words: \(rig.sync { b.results })")
    expect(rig.sync { rig.fallbacks } == ["provider_error"], name + ": turn 2 needs no fallback")
    expect(server.sync { $0.connections.count } == 2, name + ": the next turn reconnects")
    rig.link.close()
    server.stop()
  }

  static func reconnect() {
    let server = MockServer()
    server.onMessage = { server, connection, message in
      switch message["type"] as? String {
      case "input_audio_buffer.append" where server.connections.count == 1:
        connection.cancel()
      case "input_audio_buffer.commit" where server.connections.count == 2:
        server.send(connection, ["type": "input_audio_buffer.committed", "item_id": "i9"])
        server.send(connection, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i9", "transcript": "Again."])
      default: break
      }
    }
    let rig = Rig(url: server.url)
    let first = Recorder()
    guard let one = rig.segment(first) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { one.append(buffer) } }
    until("dropped") { rig.sync { rig.fallbacks } == ["connect_failed"] }
    rig.sync { one.cancel() }
    let second = Recorder()
    guard let two = rig.segment(second) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { two.append(buffer) }; two.endAudio() }
    until("final after reconnect") { rig.sync { second.final } == "Again." }
    expect(server.sync { $0.connections.count } == 2, "the next turn reconnects")
    expect(rig.sync { rig.fallbacks } == ["connect_failed"], "the new turn needs no fallback")
    rig.link.close()
    server.stop()
  }

  /// The 60-minute session limit: a close, not a dead secret. The next turn reconnects on the same key.
  static func sessionLimit() {
    let server = MockServer()
    server.onMessage = { server, connection, message in
      switch message["type"] as? String {
      case "input_audio_buffer.append" where server.connections.count == 1:
        server.send(connection, ["type": "error", "error": ["code": "session_expired", "message": "Your session hit the maximum duration of 60 minutes."]])
        server.queue.asyncAfter(deadline: .now() + 0.05) { connection.cancel() }
      case "input_audio_buffer.commit" where server.connections.count == 2:
        server.send(connection, ["type": "input_audio_buffer.committed", "item_id": "i1"])
        server.send(connection, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i1", "transcript": "Still here."])
      default: break
      }
    }
    let rig = Rig(url: server.url)
    let first = Recorder()
    guard let one = rig.segment(first) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { one.append(buffer) } }
    until("session over") { rig.sync { rig.fallbacks } == ["connect_failed"] }
    rig.sync { one.cancel() }
    let second = Recorder()
    guard let two = rig.segment(second) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { two.append(buffer) }; two.endAudio() }
    until("reconnected on the same key") { rig.sync { second.final } == "Still here." }
    expect(rig.sync { rig.fallbacks } == ["connect_failed"], "a session limit never reads as an expired secret")
    let headers = server.sync { $0.headers }
    expect(headers.count == 2 && headers[1]["authorization"] == "Bearer " + secret, "same secret on the new connection")
    rig.link.close()
    server.stop()
  }

  static func expired() {
    let server = MockServer(raw401: true)
    let rig = Rig(url: server.url)
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "segment") }
    until("401") { rig.sync { rig.fallbacks } == ["expired"] }
    rig.sync { segment.cancel() }
    let again = Recorder()
    _ = rig.segment(again)
    expect(rig.sync { rig.fallbacks } == ["expired", "expired"], "no new connection on an expired secret")
    settle(0.1)
    expect(server.sync { $0.connections.count } == 1, "one handshake only")
    expect(rig.sync { rig.keyAvailability } == [true, false], "rejection disarms speech once")
    rig.link.setKey(secret: "ek_test_SYNTHETIC_2", model: "gpt-live-transcribe")
    let fresh = Recorder()
    _ = rig.segment(fresh)
    until("a new secret connects") { server.sync { $0.headers.count } == 2 }
    let headers = server.sync { $0.headers }
    expect(headers[0]["authorization"] == "Bearer " + secret && headers[1]["authorization"] == "Bearer ek_test_SYNTHETIC_2",
           "the new secret is used after expiry")
    server.stop()
  }

  static func noKey() {
    let server = MockServer()
    let rig = Rig(url: server.url, key: false)
    rig.link.warm()
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "segment") }
    expect(rig.sync { rig.fallbacks } == ["no_key"], "no secret: no_key at once")
    rig.sync { rig.apple.made[0].events.result("apple", false) }
    rig.sync { segment.endAudio() }
    rig.sync { rig.apple.made[0].events.result("Apple.", true) }
    expect(rig.sync { recorder.results.map(\.text) } == ["apple", "Apple."], "the recognizer here is the voice")
    settle(0.1)
    expect(server.sync { $0.connections.count } == 0, "nothing connects without a secret")
    // A secret arriving while listening connects at once.
    rig.link.setKey(secret: secret, model: "gpt-live-transcribe")
    until("connect on a late key") { server.sync { $0.connections.count } == 1 }
    expect(rig.sync { rig.keyAvailability } == [false, true], "a late credential enables the audio disclosure")
    rig.apple.available = false
    rig.link.close()
    settle(0.1)
    let none = Recorder()
    let rig2 = Rig(url: server.url, key: false)
    rig2.apple.available = false
    expect(rig2.segment(none) == nil, "neither can start: no segment")
    server.stop()
  }

  /// M3-07: after a speech refusal, `forget()` drops the cached secret so `warm()` never reconnects
  /// and a later turn falls back to this Mac's speech without asking for another secret.
  static func forgetKey() {
    let server = MockServer()
    let rig = Rig(url: server.url)
    rig.link.warm()
    until("initial connect") { server.sync { $0.connections.count } == 1 }
    expect(rig.link.holdsSecret, "link holds secret before forget")
    rig.link.forget()
    expect(!rig.link.holdsSecret, "forget drops the cached secret")
    rig.link.warm()
    settle(0.2)
    expect(server.sync { $0.connections.count } == 1, "warm() after forget never reconnects to OpenAI")
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "fallback segment") }
    expect(rig.sync { rig.fallbacks } == ["no_key"], "turn after forget falls back with no_key")
    expect(rig.sync { rig.keyLost }.isEmpty, "forget suppresses duplicate speechKeyLost")
    rig.sync { rig.apple.made[0].events.result("apple after refusal", true) }
    expect(rig.sync { recorder.results.map(\.text) } == ["apple after refusal"], "Apple speech handles the turn")
    _ = segment
    server.stop()
  }

  static func cancel() {
    let server = MockServer()
    var conn: NWConnection?
    server.onMessage = { server, connection, message in
      conn = connection
      if message["type"] as? String == "input_audio_buffer.append" && server.messages.count == 2 {
        server.send(connection, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i1", "delta": "Hel"])
      }
    }
    let rig = Rig(url: server.url)
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "segment") }
    rig.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { segment.append(buffer) } }
    until("partial") { rig.sync { recorder.partials } == ["Hel"] }
    rig.sync { segment.cancel() }
    until("clear") { server.types().contains("input_audio_buffer.clear") }
    let count = server.types().count
    server.sync { server in
      guard let conn else { return }
      server.send(conn, ["type": "conversation.item.input_audio_transcription.delta", "item_id": "i1", "delta": "lo"])
      server.send(conn, ["type": "conversation.item.input_audio_transcription.completed", "item_id": "i1", "transcript": "Hello."])
    }
    settle(0.3)
    rig.sync { segment.append(tone(rate: 48_000, seconds: 0.1)[0]); segment.endAudio() }
    settle(0.1)
    expect(rig.sync { recorder.results.count } == 1 && rig.sync { recorder.failures }.isEmpty, "nothing after cancel")
    expect(server.types().count == count, "nothing sent after cancel")
    expect(rig.sync { rig.apple.made[0].cancelled }, "the recognizer here is cancelled too")
    expect(rig.sync { rig.fallbacks }.isEmpty, "a cancel is not a fallback")
    rig.link.close()
    server.stop()
  }

  // MARK: Wire

  @MainActor static func wire() {
    expect(AgentController.helloCapabilities(speech: true).contains("cloudSpeech")
      && AgentController.helloCapabilities(speech: false).contains("cloudSpeech"), "hello offers cloudSpeech")
    let hello = AgentWire.parseRequest(#"{"id":1,"op":"hello","version":6,"mode":"act","speechBackend":"openai-realtime"}"#)
    if case .hello(_, _, let backend, _)? = hello?.body { expect(backend == "openai-realtime", "hello speechBackend") } else {
      expect(false, "hello with speechBackend parses")
    }
    if case .hello(_, _, let backend, _)? = AgentWire.parseRequest(#"{"id":1,"op":"hello","version":6,"mode":"act"}"#)?.body {
      expect(backend == nil, "no speechBackend is the recognizer here")
    } else { expect(false, "plain hello parses") }
    let key = AgentWire.parseRequest(#"{"id":2,"op":"speechKey","secret":"ek_test_SYNTHETIC","model":"gpt-live-transcribe"}"#)
    if case .speechKey(let secret, let model)? = key?.body {
      expect(secret == Self.secret && model == "gpt-live-transcribe", "speechKey parses")
    } else { expect(false, "speechKey parses") }
    let unavail = AgentWire.parseRequest(#"{"id":2,"op":"speechKey","unavailable":true}"#)
    if case .speechKeyUnavailable? = unavail?.body {
      expect(unavail?.json["unavailable"] as? Bool == true, "speechKey unavailable parses and round-trips")
    } else { expect(false, "speechKey unavailable parses") }
    expect(AgentWire.parseRequest(#"{"id":2,"op":"speechKey","unavailable":false}"#) == nil,
           "speechKey unavailable rejects false")
    for bad in [#"{"id":2,"op":"speechKey","secret":"ek_test_SYNTHETIC\n","model":"gpt-live-transcribe"}"#,
                #"{"id":2,"op":"speechKey","secret":"ek_test_SYNTHETIC","model":"gpt-live-transcribe\n"}"#,
                #"{"id":1,"op":"hello","version":6,"mode":"act","speechBackend":"openai-realtime\n"}"#] {
      expect(AgentWire.parseRequest(bad) == nil, "a trailing line break is refused: \(bad.prefix(40))")
    }
    expect(AgentWire.messageType(#"{"id":2,"op":"speechKey","ok":true}"#) == .reply, "speechKey reply")
    expect(AgentWire.messageType(#"{"id":2,"op":"speechKey","ok":true,"secret":"ek_test_SYNTHETIC"}"#) == nil,
           "a reply never carries the secret")
    for reason in AgentWire.speechFallbackReasons {
      expect(AgentMessages.event(["event": "speechFallback", "from": OpenAISpeechBackend.id, "reason": reason]),
             "speechFallback \(reason)")
    }
    for reason in AgentWire.speechKeyLostReasons {
      expect(AgentMessages.event(["event": "speechKeyLost", "reason": reason]), "speechKeyLost \(reason)")
    }
    let stamp = 1_000.0
    let keys = AgentRules.speechTrace(SpeechTrace(firstPartial: stamp - 0.9, firstSent: stamp - 500, speech: "apple",
                                                  fallback: "timeout"), now: stamp)
    expect(keys["firstSentMsAgo"] as? Int == 120_000 && keys["firstPartialMsAgo"] as? Int == 900
      && keys["speech"] as? String == "apple" && keys.count == 3, "trace keys, clamped, no fallback in the final")
    var final: AgentJSONObject = ["event": "final", "utterance": 1, "revision": 1, "text": "open notes"]
    final.merge(keys) { $1 }
    expect(AgentMessages.event(final), "a final with its trace is valid")
    expect(AgentRules.speechTrace(SpeechTrace(), now: stamp).isEmpty, "no trace, no keys")
  }

  /// A final whose words came from the recognizer here, traced the way LiveAgentSpeech notes its
  /// segment, through the step the controller's speechEvent emits: the note goes immediately
  /// before that utterance's final, and the final names the recognizer here.
  @MainActor static func fallbackThenFinal() {
    let server = MockServer()
    let rig = Rig(url: server.url, key: false)
    let recorder = Recorder()
    guard let segment = rig.segment(recorder) else { return expect(false, "segment") }
    rig.sync { rig.apple.made[0].events.result("open", false); segment.endAudio() }
    rig.sync { rig.apple.made[0].events.result("Open notes", true) }
    expect(rig.sync { recorder.final } == "Open notes", "the recognizer here answers")
    guard let traced = segment as? SpeechSegmentTrace else { return expect(false, "segment trace") }
    let now = OpenAISpeechLink.now
    var trace = SpeechTrace(firstPartial: now - 0.4)
    rig.sync { trace.note(traced) }
    expect(trace.speech == "apple" && trace.fallback == "no_key", "the trace names the recognizer here and why")
    let cloud = OpenAISpeechBackend.id
    let final: AgentJSONObject = ["event": "final", "utterance": 4, "revision": 2, "text": "open notes"]
    let lines = AgentRules.speechFinal(final, words: "Open notes", clean: "open notes", trace: trace, cloud: cloud, now: now)
    expect(lines.count == 2 && lines[0]["event"] as? String == "speechFallback" && lines[0]["reason"] as? String == "no_key"
      && lines[0]["from"] as? String == cloud, "the note first: \(lines)")
    expect(lines[1]["event"] as? String == "final" && lines[1]["utterance"] as? Int == 4
      && lines[1]["speech"] as? String == "apple" && lines[1]["firstPartialMsAgo"] as? Int == 400, "then its final")
    expect(lines.allSatisfy { AgentMessages.event($0) }, "both are valid events")
    let empty: AgentJSONObject = ["event": "final", "utterance": 5, "revision": 1, "text": ""]
    let cancelled = AgentRules.speechFinal(empty, words: "", clean: "", trace: trace, cloud: cloud, now: now)
    expect(cancelled.count == 1 && cancelled[0]["speech"] == nil, "a final without words gets no note")
    let display = AgentRules.speechFinal(empty, words: "bigger", clean: "", trace: trace, cloud: cloud, now: now)
    expect(display.count == 2 && display[1]["speech"] == nil, "a display command keeps its note, no trace keys")
    let apple = AgentRules.speechFinal(final, words: "Open notes", clean: "open notes", trace: trace, cloud: nil, now: now)
    expect(apple.count == 1 && apple[0].count == final.count, "the recognizer alone: the final as before")
    rig.link.close()
    server.stop()
  }

  /// One helper on a socket pair, its link factory pointed at `server`. Every link it makes is kept.
  @MainActor final class Helper {
    final class Inbox: @unchecked Sendable {
      let lock = NSLock()
      var text = ""
    }
    let controller: AgentController
    let peer: FileHandle
    let inbox = Inbox()
    var links: [OpenAISpeechLink] = []

    init(server: MockServer) {
      var pair: [Int32] = [0, 0]
      expect(socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) == 0, "socket pair")
      controller = AgentController(channel: AgentChannel(descriptor: pair[0]))
      peer = FileHandle(fileDescriptor: pair[1], closeOnDealloc: false)
      let url = server.url
      controller.makeSpeechLink = { [weak self] queue in
        let link = OpenAISpeechLink(queue: queue, url: url)
        self?.links.append(link)
        return link
      }
      controller.begin()
      let inbox = inbox
      peer.readabilityHandler = { handle in
        let data = handle.availableData
        inbox.lock.lock(); inbox.text += String(decoding: data, as: UTF8.self); inbox.lock.unlock()
      }
    }

    func lines() -> [String] {
      inbox.lock.lock(); defer { inbox.lock.unlock() }
      return inbox.text.split(separator: "\n").map(String.init)
    }
    func send(_ line: String) { peer.write(Data((line + "\n").utf8)) }
  }

  /// The real helper's request path on a socket pair: hello with OpenAI, then the key. The reply
  /// never carries the secret, and the link uses it once listening warms it.
  @MainActor static func controller() {
    let server = MockServer()
    let helper = Helper(server: server)
    let lines = helper.lines, send = helper.send
    send(#"{"id":1,"op":"speechKey","secret":"ek_test_SYNTHETIC","model":"gpt-live-transcribe"}"#)
    until("not started") { lines().count == 1 }
    expect(lines()[0] == #"{"error":"not_started","id":1,"op":"speechKey"}"# || lines()[0].contains("\"not_started\""),
           "no key before hello")
    send(#"{"id":2,"op":"hello","version":\#(AgentWire.version),"mode":"guide","speechBackend":"openai-realtime"}"#)
    until("hello") { lines().count == 2 }
    expect(lines()[1].contains("\"cloudSpeech\""), "hello lists cloudSpeech")
    expect(LiveAgentSpeech.appleRole == .backup, "hello with OpenAI keeps Apple's recognizer as the backup only")
    // Only the speechKey handler may set the key flag here, not the link's later callback.
    helper.links.first?.onKeyReady = nil
    expect(!LiveAgentSpeech.cloudKey, "no key before speechKey")
    send(#"{"id":3,"op":"speechKey","secret":"ek_test_SYNTHETIC","model":"gpt-live-transcribe"}"#)
    until("speechKey") { lines().count == 3 }
    expect(LiveAgentSpeech.cloudKey, "the key counts by the time the desktop reads ok")
    let reply = (try? JSONSerialization.jsonObject(with: Data(lines()[2].utf8))) as? [String: Any] ?? [:]
    expect(reply["ok"] as? Bool == true && reply["id"] as? Int == 3 && reply.count == 3, "speechKey ok: \(lines()[2])")
    expect(!lines().joined().contains("SYNTHETIC"), "the secret is never sent back")
    expect(helper.links.count == 1, "one link for the OpenAI session")
    helper.links.first?.warm()
    until("the link connects") { server.sync { $0.headers.count } == 1 }
    expect(server.sync { $0.headers }[0]["authorization"] == "Bearer " + secret, "the key from speechKey is used")
    helper.links.first?.close()
    helper.peer.readabilityHandler = nil

    // A plain hello keeps the recognizer here: a key changes nothing and nothing connects.
    let plain = Helper(server: server)
    plain.send(#"{"id":1,"op":"hello","version":\#(AgentWire.version),"mode":"guide"}"#)
    until("plain hello") { plain.lines().count == 1 }
    plain.send(#"{"id":2,"op":"speechKey","secret":"ek_test_SYNTHETIC","model":"gpt-live-transcribe"}"#)
    until("plain speechKey") { plain.lines().count == 2 }
    expect(plain.lines()[1].contains("\"ok\":true"), "the key is still acknowledged: \(plain.lines()[1])")
    settle(0.3)
    expect(plain.links.isEmpty, "no link without speechBackend")
    expect(server.sync { $0.connections.count } == 1, "no connection after a plain hello")
    plain.peer.readabilityHandler = nil
    server.stop()

    // A refused secret reaches the desktop as speechKeyLost, once per key.
    let refused = MockServer(raw401: true)
    let renew = Helper(server: refused)
    renew.send(#"{"id":1,"op":"hello","version":\#(AgentWire.version),"mode":"guide","speechBackend":"openai-realtime"}"#)
    renew.send(#"{"id":2,"op":"speechKey","secret":"ek_test_SYNTHETIC","model":"gpt-live-transcribe"}"#)
    until("key set") { renew.lines().count == 2 }
    let lost = { renew.lines().filter { $0.contains("\"speechKeyLost\"") } }
    renew.links.first?.warm()
    until("speechKeyLost") { lost().count == 1 }
    let event = (try? JSONSerialization.jsonObject(with: Data(lost()[0].utf8))) as? [String: Any] ?? [:]
    expect(event.count == 2 && event["reason"] as? String == "expired", "speechKeyLost expired: \(lost()[0])")
    expect(AgentWire.messageType(lost()[0]) == .event, "a valid event line")
    renew.links.first?.warm()
    settle(0.3)
    expect(lost().count == 1, "not again for the same key")
    renew.send(#"{"id":3,"op":"speechKey","secret":"ek_test_SYNTHETIC_2","model":"gpt-live-transcribe"}"#)
    until("a new key is refused too") { lost().count == 2 }
    // A loss for key 2 that arrives after key 3 was accepted is stale: key 3 stays in use.
    // Closed first, so key 3 never connects to the refusing server on its own.
    renew.links.first?.close()
    settle(0.2)
    renew.send(#"{"id":4,"op":"speechKey","secret":"ek_test_SYNTHETIC_3","model":"gpt-live-transcribe"}"#)
    until("key 3") { renew.lines().filter { $0.contains("\"id\":4") }.count == 1 }
    renew.links.first?.onKeyLost = nil
    let denied: AgentPermissionMap = [.screen: .granted, .inputMonitoring: .granted, .microphone: .granted,
                                      .speech: .denied]
    let granted: AgentPermissionMap = [.screen: .granted, .inputMonitoring: .granted, .microphone: .granted,
                                       .speech: .granted]
    renew.controller.permissionSnapshot = { denied }
    renew.controller.simulateRunningForTest(listening: true)
    let before = lost().count
    let mutes = { renew.lines().filter { $0.contains("\"mute\"") } }
    let mutesBefore = mutes().count
    renew.controller.keyLost("expired", key: 2)
    settle(0.2)
    expect(LiveAgentSpeech.cloudKey && lost().count == before && renew.controller.listeningForTest,
           "a stale loss changes nothing and keeps listening on")
    renew.controller.keyLost("expired", key: 3)
    until("the current loss counts and ends voice") { lost().count == before + 1 && mutes().count == mutesBefore + 1 }
    expect(!LiveAgentSpeech.cloudKey && !renew.controller.listeningForTest,
           "the current key's loss drops the key and ends voice when Speech is denied")
    expect(renew.controller.micStatusForTest == .diagnostic(LiveAgentSpeech.noBackup),
           "key loss with no backup sets the noBackup diagnostic")
    // Mid-session Speech Recognition revocation while cloudKey == false ends voice (R3-2).
    var currentPerms = granted
    renew.controller.permissionSnapshot = { currentPerms }
    renew.controller.simulateRunningForTest(listening: true)
    renew.controller.checkPermissions()
    expect(renew.controller.listeningForTest, "with Speech granted and no key, backup keeps listening on")
    currentPerms = denied
    let mutesBeforeRevoke = mutes().count
    renew.controller.checkPermissions()
    until("revocation emits mute") { mutes().count == mutesBeforeRevoke + 1 }
    expect(!renew.controller.listeningForTest
           && renew.controller.micStatusForTest == .diagnostic(LiveAgentSpeech.noBackup),
           "revoking Speech with no key ends voice with noBackup")
    expect(!renew.lines().joined().contains("SYNTHETIC"), "the secret is never sent back")
    renew.links.first?.close()
    renew.peer.readabilityHandler = nil
    refused.stop()
    LiveAgentSpeech.choose(nil)
  }

  /// M3-03: on the OpenAI route Speech Recognition is Apple's backup. It is still reported, and
  /// offered, but a denied grant neither blocks voice nor counts as missing. Apple and a fallen-back
  /// choice still need it. No grant is read or changed: the status is replaced in-process.
  @MainActor static func appleBackup() {
    expect(AppleSpeechRole.of(nil, fellBack: false) == .required, "no choice is Apple's recognizer")
    expect(AppleSpeechRole.of("apple", fellBack: false) == .required, "Apple is required")
    expect(AppleSpeechRole.of("openai-realtime", fellBack: false) == .backup, "OpenAI uses Apple as the backup")
    expect(AppleSpeechRole.of("parakeet-v3", fellBack: false) == .none, "the local model replaces Apple")
    expect(AppleSpeechRole.of("parakeet-v3", fellBack: true) == .required, "a fallen-back choice needs Apple")
    let real = LiveAgentSpeech.speechStatus
    let realMic = LiveAgentSpeech.micAuthorized
    defer {
      LiveAgentSpeech.speechStatus = real
      LiveAgentSpeech.micAuthorized = realMic
      LiveAgentSpeech.choose(nil)
    }
    LiveAgentSpeech.speechStatus = { .denied }
    LiveAgentSpeech.choose(nil)
    let appleNeeds = LivePermissions.speechNeeded
    expect(!LiveAgentSpeech.speechAccess && appleNeeds, "Apple: denied Speech blocks voice")
    LiveAgentSpeech.choose(nil, cloud: OpenAISpeechBackend.id)
    expect(LiveAgentSpeech.appleRole == .backup && LiveAgentSpeech.speechAccess, "OpenAI: denied Speech does not block")
    let cloudNeeds = LivePermissions.speechNeeded
    expect(cloudNeeds, "OpenAI: Speech Recognition is still reported, as the backup")
    LiveAgentSpeech.choose(nil)
    expect(LiveAgentSpeech.cloud == nil, "a later Apple choice clears the cloud route")
    let denied: AgentPermissionMap = [.screen: .granted, .inputMonitoring: .granted, .microphone: .granted,
                                      .speech: .denied]
    expect(MicStatus.missing(denied, role: .required) == .speech, "Apple: denied Speech is missing")
    expect(MicStatus.missing(denied, role: .backup) == nil, "OpenAI: denied Speech is not missing")
    var mute = denied
    mute[.microphone] = .denied
    expect(MicStatus.missing(mute, role: .backup) == .microphone, "OpenAI still needs the microphone")
    expect(AgentPermissionReport.update(.guide, denied, listening: true, settingUp: false, role: .required)
      == .disableVoice, "Apple: losing Speech ends voice")
    expect(AgentPermissionReport.update(.guide, denied, listening: true, settingUp: false, role: .backup)
      == .keep, "OpenAI: denied Speech keeps voice")
    expect(AgentPermissionReport.update(.guide, denied, listening: false, settingUp: true, role: .backup)
      == .finishVoiceSetup, "OpenAI: voice setup finishes without Speech")
    // Revoked mid-session with no key: nothing can hear the next turn, so voice ends (R3-2).
    expect(AgentPermissionReport.update(.guide, denied, listening: true, settingUp: false, role: .backup, hears: false)
      == .nothingToHear, "OpenAI without a key: Speech turned off ends voice")
    expect(AgentPermissionReport.update(.guide, denied, listening: false, settingUp: false, role: .backup, hears: false)
      == .keep, "nothing to end when the mic is off")
    LiveAgentSpeech.choose(nil, cloud: OpenAISpeechBackend.id)
    expect(!LiveAgentSpeech.backupHears, "no key and Speech denied: the next turn has nothing to hear it")
    LiveAgentSpeech.cloudKey = true
    expect(LiveAgentSpeech.backupHears, "a key hears alone")
    LiveAgentSpeech.cloudKey = false
    // The one check before an engine opens (start, unmute, resume, recovery).
    expect(!LiveAgentSpeech.canHear(.backup, recognizer: false, cloudKey: false),
           "no key and no allowed recognizer: the engine never opens")
    expect(LiveAgentSpeech.canHear(.backup, recognizer: false, cloudKey: true), "OpenAI with a key hears alone")
    expect(LiveAgentSpeech.canHear(.backup, recognizer: true, cloudKey: false), "without a key the allowed recognizer hears")
    expect(!LiveAgentSpeech.canHear(.required, recognizer: false, cloudKey: true), "Apple required: a key does not help")
    // A late loss for an older key never ends a newer one (R3-3).
    expect(!AgentSpeechKeys.lossIsCurrent(lost: 1, accepted: 2), "a loss for key 1 after key 2 is stale")
    expect(AgentSpeechKeys.lossIsCurrent(lost: 2, accepted: 2), "a loss for the latest key counts")
    expect(AgentSpeechKeys.lossIsCurrent(lost: 0, accepted: 0), "a turn with no key yet counts")
    // A press right after start waits for the first key instead of failing (R3-1).
    let hold = { (appleAllowed: Bool, cloudKey: Bool, accepted: Int, since: Double) in
      AgentSpeechKeys.holdsForFirstKey(role: .backup, micReady: true, appleAllowed: appleAllowed, cloudKey: cloudKey,
                                       accepted: accepted, sinceHello: since)
    }
    expect(hold(false, false, 0, 1), "no key yet, early: the press waits")
    expect(!hold(true, false, 0, 1), "with Speech allowed the recognizer hears: no wait")
    expect(!hold(false, false, 1, 1), "a key came and was lost: no wait")
    expect(!hold(false, false, 0, AgentSpeechKeys.firstKeyWindow), "too late for a first key: no wait")
    expect(!AgentSpeechKeys.holdsForFirstKey(role: .required, micReady: true, appleAllowed: false, cloudKey: false,
                                             accepted: 0, sinceHello: 1), "Apple required: no wait")
    expect(!AgentSpeechKeys.holdsForFirstKey(role: .backup, micReady: false, appleAllowed: false, cloudKey: false,
                                             accepted: 0, sinceHello: 1), "no microphone: no wait")
    LiveAgentSpeech.choose(nil, cloud: OpenAISpeechBackend.id)
    LiveAgentSpeech.cloudKey = true
    LiveAgentSpeech.choose(nil, cloud: OpenAISpeechBackend.id)
    expect(!LiveAgentSpeech.cloudKey, "a new choice waits for a new key")
    let reason = LiveAgentSpeech.unavailableReason
    expect(reason != "Allow Speech Recognition or type.", "OpenAI with Speech denied never blames Speech alone: \(reason)")
    expect(LiveAgentSpeech.noHearing(cloud: true, appleRecognizer: false, cloudKey: false), "a turn neither can hear ends voice")
    expect(!LiveAgentSpeech.noHearing(cloud: true, appleRecognizer: true, cloudKey: false), "the recognizer here still hears")
    expect(!LiveAgentSpeech.noHearing(cloud: false, appleRecognizer: false, cloudKey: false), "Apple's own outage is reported as before")
    // A failed OpenAI turn with a key still in hand keeps the mic on: the next turn can be heard.
    expect(!LiveAgentSpeech.noHearing(cloud: true, appleRecognizer: false, cloudKey: true),
           "a passing OpenAI failure with a key keeps voice on")
    // The OpenAI segment with no key and no recognizer here is not startable: the case above ends voice.
    let server = MockServer()
    let rig = Rig(url: server.url, key: false)
    rig.apple.available = false
    expect(rig.segment(Recorder()) == nil, "no key and no recognizer: no segment, so voice ends with the reason")
    server.stop()
    // Mid-turn: OpenAI fails with no recognizer here. The turn fails as unavailable and is "lost",
    // which is what makes LiveAgentSpeech end voice once the key is gone.
    let failing = failingServer()
    let alone = Rig(url: failing.url)
    alone.apple.available = false
    let lost = Recorder()
    guard let turn = alone.segment(lost) else { failing.stop(); return expect(false, "a keyed OpenAI turn starts alone") }
    alone.sync { for buffer in tone(rate: 48_000, seconds: 0.2) { turn.append(buffer) }; turn.endAudio() }
    until("the lone OpenAI turn fails") { alone.sync { lost.failures } == [true] }
    expect(alone.sync { lost.trace.fallback } == "lost", "no recognizer here: the words are lost, not served")
    // LiveAgentSpeech.listen() refuses to open AVAudioEngine when neither OpenAI nor Apple can hear (R3-2).
    LiveAgentSpeech.choose(nil, cloud: OpenAISpeechBackend.id)
    LiveAgentSpeech.cloudKey = false
    LiveAgentSpeech.micAuthorized = { true }
    LiveAgentSpeech.speechStatus = { .denied }
    let listener = LiveAgentSpeech()
    var listenFailed: String?
    listener.onFailure = { listenFailed = $0 }
    listener.start()
    expect(listenFailed == LiveAgentSpeech.noBackup, "listen() fails with noBackup instead of opening an engine")
    // LiveAgentSpeech.segmentFailed ends voice on !cloudKey and keeps voice when cloudKey is true (R3-4).
    final class DummySegment: SpeechSegment {
      func append(_ buffer: AVAudioPCMBuffer) {}
      func endAudio() {}
      func cancel() {}
    }
    var segFailed: [String] = []
    let segSpeech = LiveAgentSpeech()
    segSpeech.onFailure = { segFailed.append($0) }
    LiveAgentSpeech.cloudKey = true
    segSpeech.simulateSegmentFailedForTest(backend: alone.backend, segment: DummySegment(), unavailable: true)
    settle(0.15)
    expect(segFailed.isEmpty, "segmentFailed with cloudKey true keeps voice on")
    LiveAgentSpeech.cloudKey = false
    segSpeech.simulateSegmentFailedForTest(backend: alone.backend, segment: DummySegment(), unavailable: true)
    until("segmentFailed with !cloudKey ends voice") { segFailed == [LiveAgentSpeech.noBackup] }
    // OpenAISpeechLink carries the explicit generation into onKeyReady and onKeyLost (R3-3).
    let refusedGen = MockServer(raw401: true)
    let genRig = Rig(url: refusedGen.url, key: false)
    genRig.link.setKey(secret: secret, model: "gpt-live-transcribe", generation: 7)
    until("onKeyReady carries generation") { genRig.sync { genRig.keyReadyGens } == [7] }
    genRig.link.warm()
    until("onKeyLost carries generation") { genRig.sync { genRig.keyLostGens } == [7] }
    genRig.link.close()
    refusedGen.stop()
    expect(!AgentSpeechKeys.holdsForFirstKey(role: .backup, micReady: true, appleAllowed: false, cloudKey: false,
                                             accepted: 0, sinceHello: 1, unavailable: true),
           "desktop-reported key unavailable: no wait")
    // Stale auth failure on an open key #1 socket after key #2 was set must not poison key #2 (R4-3).
    let refreshServer = MockServer()
    let refreshRig = Rig(url: refreshServer.url, key: false)
    refreshRig.link.setKey(secret: "ek_test_SYNTHETIC_1", model: "gpt-live-transcribe", generation: 1)
    refreshRig.link.warm()
    until("key 1 socket opened") { refreshServer.sync { $0.headers.count == 1 } }
    refreshRig.link.setKey(secret: "ek_test_SYNTHETIC_2", model: "gpt-live-transcribe", generation: 2)
    until("key 2 set on link") { refreshRig.sync { refreshRig.keyReadyGens == [1, 2] } }
    refreshServer.sync {
      $0.send($0.connections[0], ["type": "error", "error": ["code": "unauthorized"]])
    }
    until("key 2 reconnects after key 1 auth error") { refreshServer.sync { $0.headers.count == 2 } }
    expect(refreshServer.sync { $0.headers[1]["authorization"] } == "Bearer ek_test_SYNTHETIC_2",
           "reconnected socket uses key 2")
    expect(refreshRig.sync { refreshRig.keyLostGens }.isEmpty,
           "auth failure on key 1 socket never fires onKeyLost for key 2")
    refreshRig.link.close()
    refreshServer.stop()
    // Pill mic click, Esc during listenHold, second listen(true), speechKey unavailable, and Speech grant (R4-1/2/4).
    let pillServer = MockServer()
    let pill = Helper(server: pillServer)
    pill.send(#"{"id":1,"op":"hello","version":\#(AgentWire.version),"mode":"guide","speechBackend":"openai-realtime"}"#)
    until("pill hello") { pill.lines().count == 1 }
    let pillMutes = { pill.lines().filter { $0.contains("\"mute\"") } }
    var pillPerms = denied
    pill.controller.permissionSnapshot = { pillPerms }
    pill.controller.simulateRunningForTest(listening: false)
    // Esc once while desktop shows "Starting microphone…" emits mute:true and clears the pill state (R4-2).
    pill.send(#"{"id":2,"op":"state","state":"listening","label":"Starting microphone…"}"#)
    until("pill shows desktop hold") {
      pill.controller.companionAwaitingListenForTest && pill.controller.companionOverrideForTest == "Starting microphone…"
    }
    let mutesBeforeEsc = pillMutes().count
    pill.controller.triggerEscapeOnceForTest()
    until("Esc emits mute for desktop listenHold") { pillMutes().count == mutesBeforeEsc + 1 }
    expect(!pill.controller.companionAwaitingListenForTest && pill.controller.companionOverrideForTest == nil,
           "Esc clears desktop Starting microphone state on pill")
    // Pill mic click holds in .starting; second pill click cancels and emits mute:true (R4-2).
    pill.controller.triggerEnableVoiceForTest()
    expect(pill.controller.awaitingKeyForTest && pill.controller.micStatusForTest == .starting,
           "pill mic click before first key holds in Starting mic instead of failing with noBackup")
    let mutesBeforeSecondClick = pillMutes().count
    pill.controller.triggerEnableVoiceForTest()
    until("second pill click emits mute") { pillMutes().count == mutesBeforeSecondClick + 1 }
    expect(!pill.controller.awaitingKeyForTest && pill.controller.micStatusForTest == .off,
           "second pill mic click cancels the held listen")
    // A second talk-shortcut listen(true) while voiceAwaitingKey cancels instead of no-oping (R4-1).
    pill.controller.triggerEnableVoiceForTest()
    expect(pill.controller.awaitingKeyForTest, "re-entered voiceAwaitingKey")
    let mutesBeforeListen = pillMutes().count
    pill.send(#"{"id":3,"op":"listen","on":true}"#)
    until("listen(true) cancels voiceAwaitingKey") {
      pill.lines().contains { $0.contains("\"id\":3") } && pillMutes().count == mutesBeforeListen + 1
    }
    expect(!pill.controller.awaitingKeyForTest && pill.controller.micStatusForTest == .off,
           "second listen(true) cancels voiceAwaitingKey cleanly")
    // Granting Speech Recognition during voiceAwaitingKey wakes the mic instead of timing out with noBackup (R4-4).
    pill.controller.triggerEnableVoiceForTest()
    expect(pill.controller.awaitingKeyForTest, "holding for key before Speech grant")
    LiveAgentSpeech.speechStatus = { .authorized }
    pillPerms = [.screen: .granted, .inputMonitoring: .granted, .microphone: .granted, .speech: .granted]
    pill.controller.checkPermissions()
    expect(!pill.controller.awaitingKeyForTest && pill.controller.listeningForTest,
           "granting Speech Recognition wakes voiceAwaitingKey and starts listening")
    pill.send(#"{"id":4,"op":"listen","on":false}"#)
    until("listen off after Speech grant wake") { pill.lines().contains { $0.contains("\"id\":4") } }
    LiveAgentSpeech.speechStatus = { .denied }
    pillPerms = denied
    pill.controller.checkPermissions()
    // speechKey unavailable cancels an active voiceAwaitingKey immediately and stops later clicks from holding (R4-1).
    pill.controller.triggerEnableVoiceForTest()
    expect(pill.controller.awaitingKeyForTest, "holding before refusal arrives")
    let mutesBeforeUnavail = pillMutes().count
    pill.send(#"{"id":5,"op":"speechKey","unavailable":true}"#)
    until("speechKey unavailable ends voiceAwaitingKey") {
      pill.lines().contains { $0.contains("\"id\":5") } && pillMutes().count == mutesBeforeUnavail + 1
    }
    expect(!pill.controller.awaitingKeyForTest && pill.controller.micStatusForTest == .diagnostic(LiveAgentSpeech.noBackup),
           "speechKey unavailable ends voiceAwaitingKey with noBackup immediately")
    pill.controller.triggerEnableVoiceForTest()
    expect(!pill.controller.awaitingKeyForTest && pill.controller.micStatusForTest == .diagnostic(LiveAgentSpeech.noBackup),
           "pill click after speechKey unavailable fails immediately instead of holding 8 s")
    pill.links.first?.close()
    pill.peer.readabilityHandler = nil
    pillServer.stop()
    failing.stop()
  }

  @MainActor static func main() {
    converter()
    cloudTurn()
    wire()
    handshake()
    framing()
    partialsAndFinal()
    completedOnly()
    outOfOrder()
    fallbacks()
    reconnect()
    staleApple()
    lostWords()
    refusedCommit()
    refusedCommitDuringNext()
    unattributedError(late: true)
    unattributedError(late: false)
    sessionLimit()
    expired()
    noKey()
    forgetKey()
    cancel()
    fallbackThenFinal()
    appleBackup()
    controller()
    print("Cloud speech checks passed (\(checks) checks). Local server only; no audio input, network or secret used.")
    exit(0)
  }
}
