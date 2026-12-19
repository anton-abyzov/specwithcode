import AVFoundation
import Foundation

/// GPT-Live voice in the helper (1953), offline: speech the `say` command generated on this Mac
/// goes through the same resampler and framing the microphone tap feeds, and reply chunks go
/// through the player into a silent output. No microphone, speaker, network, window or key.
@main
struct LiveVoiceTests {
  static var checks = 0

  static func expect(_ condition: @autoclosure () -> Bool, _ message: @autoclosure () -> String,
                     file: StaticString = #fileID, line: UInt = #line) {
    checks += 1
    if !condition() {
      FileHandle.standardError.write(Data("FAIL \(file):\(line) \(message())\n".utf8))
      exit(1)
    }
  }

  static func until(_ what: String, _ seconds: Double = 4, _ condition: () -> Bool) {
    let end = Date().addingTimeInterval(seconds)
    while !condition() {
      if Date() > end { expect(false, "timed out waiting: " + what) }
      RunLoop.main.run(until: Date().addingTimeInterval(0.005))
    }
  }

  static func settle(_ seconds: Double) { RunLoop.main.run(until: Date().addingTimeInterval(seconds)) }

  /// A clip as the tap delivers it: native-rate Float32 buffers of 1,024 frames.
  static func tapBuffers(_ path: String) -> (buffers: [AVAudioPCMBuffer], seconds: Double)? {
    guard let file = try? AVAudioFile(forReading: URL(fileURLWithPath: path)) else { return nil }
    let format = file.processingFormat
    var buffers: [AVAudioPCMBuffer] = []
    while file.framePosition < file.length {
      guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024),
            (try? file.read(into: buffer, frameCount: 1024)) != nil, buffer.frameLength > 0 else { break }
      buffers.append(buffer)
    }
    return (buffers, Double(file.length) / format.sampleRate)
  }

  /// Little-endian PCM16 samples.
  static func samples(_ data: Data) -> [Int16] {
    data.withUnsafeBytes { raw in raw.bindMemory(to: Int16.self).map { Int16(littleEndian: $0) } }
  }

  // MARK: Wire

  @MainActor static func wire(_ folder: String) {
    guard let data = FileManager.default.contents(atPath: folder + "/fixtures.json"),
          let fixtures = try? JSONSerialization.jsonObject(with: data) as? AgentJSONObject,
          let requests = fixtures["helperRequestsVoice"] as? [AgentJSONObject],
          let messages = fixtures["helperMessagesVoice"] as? [AgentJSONObject] else {
      return expect(false, "fixtures.json has the voice rows")
    }
    for fixture in requests {
      let line = fixture["line"] as? String ?? ""
      let valid = fixture["valid"] as? Bool ?? false
      expect((AgentWire.parseRequest(line) != nil) == valid, "voice request \(fixture["name"] ?? "?")")
    }
    for fixture in messages {
      let line = fixture["line"] as? String ?? ""
      let wanted = (fixture["type"] as? String).flatMap(AgentWire.MessageType.init(rawValue:))
      expect(AgentWire.messageType(line) == wanted, "voice message \(fixture["name"] ?? "?")")
    }
    expect(AgentController.helloCapabilities(speech: true).contains("liveVoice")
      && AgentController.helloCapabilities(speech: false).contains("liveVoice"), "hello offers liveVoice")
    expect(AgentController.helloCapabilities(speech: true).contains("heard")
      && AgentController.helloCapabilities(speech: false).contains("heard"), "hello offers heard")
    if case .heard(let visible)? = AgentWire.parseRequest(#"{"id":1,"op":"heard","visible":false}"#)?.body {
      expect(!visible, "heard names the choice")
    } else { expect(false, "heard parses") }
    let cap = Data(count: AgentWire.maxVoiceChunkBytes)
    expect(AgentWire.voicePCM(cap.base64EncodedString()) == cap, "200 ms fits one chunk")
    expect(AgentWire.voicePCM(Data(count: AgentWire.maxVoiceChunkBytes + 2).base64EncodedString()) == nil,
           "a chunk over 200 ms is refused")
    expect(AgentWire.voicePCM(Data(count: 3).base64EncodedString()) == nil, "half a sample is refused")
    expect(AgentWire.voicePCM("") == nil && AgentWire.voicePCM("AAAA\n") == nil, "empty or broken base64 is refused")
    if case .voiceStop(let fallback)? = AgentWire.parseRequest(#"{"id":1,"op":"voiceStop","fallback":true}"#)?.body {
      expect(fallback, "voiceStop names the fallback")
    } else { expect(false, "voiceStop parses") }
  }

  // MARK: Microphone path

  /// Generated speech at each rate becomes whole 20 ms frames of 24 kHz PCM16 that the desktop's
  /// contract accepts, with the clip's length and sound kept.
  static func uplink(_ clips: [String]) {
    for path in clips {
      guard let clip = tapBuffers(path) else { expect(false, "reads \(path)"); continue }
      let pcm = SpeechPCM24k()
      let framer = VoiceFramer()
      var frames: [Data] = []
      for buffer in clip.buffers { frames += framer.push(pcm.convert(buffer)) }
      frames += framer.push(pcm.flush())
      let name = (path as NSString).lastPathComponent
      expect(!frames.isEmpty && frames.allSatisfy { $0.count == VoiceFramer.frameBytes },
             "\(name): every frame is 20 ms (\(VoiceFramer.frameBytes) bytes)")
      let seconds = Double(frames.count * VoiceFramer.frameBytes / 2) / Double(AgentWire.voiceSampleRate)
      expect(abs(seconds - clip.seconds) <= 0.03, "\(name): \(seconds) s of 24 kHz audio from a \(clip.seconds) s clip")
      let peak = frames.flatMap(samples).map { abs(Int($0)) }.max() ?? 0
      expect(peak > 2_000, "\(name): the words are there, peak \(peak)")
      for (index, frame) in frames.prefix(3).enumerated() {
        let event: AgentJSONObject = ["event": "voiceIn", "seq": index + 1, "pcm": frame.base64EncodedString()]
        expect(AgentWire.encode(event) != nil, "\(name): voiceIn \(index + 1) is a valid event")
      }
    }
  }

  /// Half duplex: no frame goes up while the reply plays, in its quiet tail, after a fallback,
  /// or outside listening in a running session.
  static func gate() {
    let open = AgentRules.sendsVoice(running: true, listening: true, fellBack: false, playing: false,
                                     tailUntil: 10, now: 10)
    expect(open, "listening with nothing playing sends")
    for (name, running, listening, fellBack, playing, now) in [
      ("reply playing", true, true, false, true, 20.0),
      ("quiet tail", true, true, false, false, 9.9),
      ("after a fallback", true, true, true, false, 20.0),
      ("mic off", true, false, false, false, 20.0),
      ("session not running", false, true, false, false, 20.0),
    ] {
      expect(!AgentRules.sendsVoice(running: running, listening: listening, fellBack: fellBack, playing: playing,
                                    tailUntil: 10, now: now), "nothing is sent: \(name)")
    }
  }

  // MARK: Player

  static func queue() {
    var queue = VoicePlayQueue(hold: 0.3)
    expect(queue.accept(1) && queue.scheduled() == .on, "the first chunk starts playing")
    expect(queue.accept(2) && queue.scheduled() == nil, "the next one joins it")
    expect(!queue.accept(2) && !queue.accept(1), "a late or repeated chunk is dropped")
    queue.finished(at: 1.0)
    expect(queue.wake == nil, "one chunk still queued")
    queue.finished(at: 1.1)
    expect(queue.tick(at: 1.3) == nil, "a gap shorter than the hold keeps playing")
    expect(queue.tick(at: 1.4) == .off && !queue.playing, "the hold ends it")
    expect(queue.accept(3) && queue.scheduled() == .on, "a new reply starts again")
    expect(queue.stop() == .off && queue.queued == 0, "stop drops everything at once")
    expect(queue.stop() == nil, "a second stop says nothing")
    expect(queue.accept(4), "a later seq after a stop still plays")
  }

  /// Plays nothing: it keeps the samples and answers each chunk when it would have finished,
  /// one after another, as a real output plays them.
  final class SilentOutput: VoiceOutput {
    var scheduled: [[Int16]] = []
    var stops = 0
    private var token = 0
    private var ends = 0.0

    func schedule(_ samples: [Int16], done: @escaping () -> Void) {
      scheduled.append(samples)
      let now = ProcessInfo.processInfo.systemUptime
      ends = max(ends, now) + Double(samples.count) / Double(AgentWire.voiceSampleRate)
      let mine = token
      DispatchQueue.main.asyncAfter(deadline: .now() + (ends - now)) { [weak self] in
        if self?.token == mine { done() }
      }
    }

    func stop() {
      stops += 1
      token += 1
      ends = 0
    }
  }

  /// A generated reply through the player: in order, every sample, on before the first sound and
  /// off only after the hold; a stop ends it at once and drops the rest.
  @MainActor static func player(_ clip: String) {
    guard let reply = tapBuffers(clip) else { return expect(false, "reads the reply clip") }
    let pcm = SpeechPCM24k()
    var audio = Data()
    for buffer in reply.buffers { audio.append(pcm.convert(buffer)) }
    audio.append(pcm.flush())
    audio.count -= audio.count % 2
    var chunks: [Data] = []
    var at = 0
    while at < audio.count {
      chunks.append(audio.subdata(in: at..<min(audio.count, at + AgentWire.maxVoiceChunkBytes)))
      at += AgentWire.maxVoiceChunkBytes
    }
    let output = SilentOutput()
    let player = VoicePlayer(output: output, hold: 0.3)
    var changes: [(Bool, Double)] = []
    player.onPlaying = { on in changes.append((on, ProcessInfo.processInfo.systemUptime)) }
    let started = ProcessInfo.processInfo.systemUptime
    for (index, chunk) in chunks.enumerated() { player.play(seq: index + 1, pcm: chunk) }
    player.play(seq: 1, pcm: chunks[0])
    expect(changes.map(\.0) == [true], "playing starts with the first chunk")
    expect(output.scheduled.count == chunks.count, "a late chunk is not played twice")
    expect(output.scheduled.flatMap { $0 } == samples(audio), "every sample plays, in order")
    until("the reply ends", reply.seconds + 2) { changes.count == 2 }
    let elapsed = changes[1].1 - started
    expect(!changes[1].0 && elapsed >= reply.seconds + 0.25, "off only after the reply and its hold: \(elapsed) s")
    expect(!player.playing, "nothing is playing")

    // A talk press mid-reply: off at once, and the rest never plays.
    changes.removeAll()
    for (index, chunk) in chunks.enumerated() { player.play(seq: chunks.count + index + 1, pcm: chunk) }
    settle(0.05)
    let stopsBefore = output.stops
    player.stop()
    expect(changes.map(\.0) == [true, false] && output.stops == stopsBefore + 1, "stop ends the reply at once")
    settle(min(reply.seconds, 1.0))
    expect(changes.count == 2, "no late end after a stop")
  }

  // MARK: Helper

  /// The real helper's request path on a socket pair: hello with GPT-Live offers `liveVoice`, and
  /// voice ops are answered at once with nothing played outside a running session.
  @MainActor static func controller() {
    var pair: [Int32] = [0, 0]
    expect(socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) == 0, "socket pair")
    let controller = AgentController(channel: AgentChannel(descriptor: pair[0]))
    let output = SilentOutput()
    controller.makeVoiceOutput = { output }
    controller.begin()
    let peer = FileHandle(fileDescriptor: pair[1], closeOnDealloc: false)
    final class Inbox: @unchecked Sendable {
      let lock = NSLock()
      var text = ""
    }
    let inbox = Inbox()
    peer.readabilityHandler = { handle in
      let data = handle.availableData
      inbox.lock.lock(); inbox.text += String(decoding: data, as: UTF8.self); inbox.lock.unlock()
    }
    let lines = { () -> [String] in
      inbox.lock.lock(); defer { inbox.lock.unlock() }
      return inbox.text.split(separator: "\n").map(String.init)
    }
    let send = { (line: String) in peer.write(Data((line + "\n").utf8)) }
    send(#"{"id":1,"op":"hello","version":\#(AgentWire.version),"mode":"guide","speechBackend":"openai-live"}"#)
    until("hello") { !lines().isEmpty }
    expect(lines()[0].contains("\"liveVoice\""), "hello lists liveVoice")
    expect(!lines().contains { $0.contains("speechFallback") }, "GPT-Live is not a missing backend")
    send(#"{"id":2,"op":"voicePlay","seq":1,"pcm":"AAAAAAAAAAA="}"#)
    send(#"{"id":3,"op":"voiceStop","fallback":true}"#)
    until("voice replies") { lines().count >= 3 }
    expect(lines()[1] == #"{"id":2,"ok":true,"op":"voicePlay"}"# || lines()[1].contains("\"ok\":true"),
           "voicePlay answered: \(lines()[1])")
    expect(lines()[2].contains("\"op\":\"voiceStop\"") && lines()[2].contains("\"ok\":true"), "voiceStop answered")
    expect(output.scheduled.isEmpty, "nothing plays outside a running session")
    expect(!lines().contains { $0.contains("voiceIn") }, "no microphone audio without listening")
    peer.readabilityHandler = nil
  }

  @MainActor static func main() {
    let arguments = Array(CommandLine.arguments.dropFirst())
    guard arguments.count >= 3 else {
      FileHandle.standardError.write(Data("Usage: LiveVoiceTests <fixtures folder> <reply clip> <clip>...\n".utf8))
      exit(2)
    }
    wire(arguments[0])
    uplink(Array(arguments.dropFirst(2)))
    gate()
    queue()
    player(arguments[1])
    controller()
    print("GPT-Live voice checks passed (\(checks) checks). Generated clips only; no microphone, speaker, network or key used.")
    exit(0)
  }
}
