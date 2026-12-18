import AVFoundation
import Foundation

/// Opt-in. Feeds clips through `LiveAgentSpeech` in place of the microphone tap, with Apple's
/// recognizer or the local model, and prints what the desktop would receive with timings. It
/// opens no audio input, asks for no grant, shows no window and sends nothing.
///
///   LocalSpeechAudio <apple | model folder> <events.jsonl | -> <clip[=expected words]>...
///
/// `clip=` expects no final text. Times are milliseconds from the first sample of the clip.
@main
struct LocalSpeechAudio {
  static func normalize(_ text: String) -> String {
    text.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).joined(separator: " ")
  }

  static let lead = 0.4

  static func buffers(_ path: String) throws -> (buffers: [AVAudioPCMBuffer], seconds: Double, rate: Double) {
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
    precondition(file.length > 0)
    let format = file.processingFormat
    var out: [AVAudioPCMBuffer] = []
    for _ in 0..<Int(lead * format.sampleRate / 1024) {
      let quiet = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024)!
      quiet.frameLength = 1024
      out.append(quiet)
    }
    let led = Double(out.count * 1024) / format.sampleRate
    while file.framePosition < file.length {
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024)!
      try file.read(into: buffer, frameCount: 1024)
      if buffer.frameLength == 0 { break }
      out.append(buffer)
    }
    return (out, led + Double(file.length) / format.sampleRate, format.sampleRate)
  }

  struct Heard {
    var lines: [[String: Any]] = []
    var finals: [String] = []
    var partials: [String] = []
    var firstPartial: Int?
    var firstFinal: Int?
    /// From the end of the sound to the final, as the helper measures it.
    var afterSound: Int?
    var failure: String?
  }

  @MainActor static func run(_ path: String) async throws -> (Heard, Double, Double) {
    let clip = try buffers(path)
    LiveAgentSpeech.fixtureAudio = clip.buffers
    let speech = LiveAgentSpeech()
    var heard = Heard()
    var began = 0.0
    let ms = { Int((ProcessInfo.processInfo.systemUptime - began - lead) * 1000) }
    func wire(_ message: [String: Any]) {
      precondition(AgentMessages.event(message), "an event the desktop would refuse: \(message)")
      var line = message
      line["atMs"] = ms()
      heard.lines.append(line)
    }
    speech.onPartial = { utterance, revision, text in
      if heard.firstPartial == nil { heard.firstPartial = ms() }
      heard.partials.append(text)
      wire(["event": "partial", "utterance": utterance, "revision": revision, "text": text])
    }
    speech.onFinal = { utterance, revision, text, until in
      var message: [String: Any] = ["event": "final", "utterance": utterance, "revision": revision, "text": text]
      if let until {
        let ago = Int((ProcessInfo.processInfo.systemUptime - until) * 1000)
        message["audioEndMsAgo"] = max(0, min(60_000, ago))
        if heard.afterSound == nil { heard.afterSound = ago }
      }
      if !text.isEmpty {
        if heard.firstFinal == nil { heard.firstFinal = ms() }
        heard.finals.append(text)
      }
      wire(message)
    }
    speech.onFailure = { reason in heard.failure = reason }
    began = ProcessInfo.processInfo.systemUptime
    speech.start()
    try await Task.sleep(nanoseconds: UInt64((clip.seconds + 3.5) * 1e9))
    speech.stop()
    try await Task.sleep(nanoseconds: 200_000_000)
    return (heard, clip.seconds - lead, clip.rate)
  }

  @MainActor static func main() async throws {
    let arguments = Array(CommandLine.arguments.dropFirst())
    guard arguments.count >= 3 else {
      FileHandle.standardError.write(Data("Usage: LocalSpeechAudio <apple | model folder> <events.jsonl | -> <clip[=expected words]>...\n".utf8))
      exit(2)
    }
    var backend = "apple"
    if arguments[0] != "apple" {
      #if LIVE_LOCAL_SPEECH
      let local = LocalSpeechBackend(directory: arguments[0])
      let loading = ProcessInfo.processInfo.systemUptime
      local.prepare()
      while local.state == .loading { try await Task.sleep(nanoseconds: 20_000_000) }
      guard local.state == .ready else {
        print("The local model did not load from \(arguments[0]).")
        exit(1)
      }
      print("model loaded in \(Int((ProcessInfo.processInfo.systemUptime - loading) * 1000)) ms")
      LiveAgentSpeech.choose(local)
      backend = local.id
      #else
      print("This build has no local speech model. Build it with -D LIVE_LOCAL_SPEECH.")
      exit(2)
      #endif
    }
    var failed = false
    var out = Data()
    for argument in arguments.dropFirst(2) {
      let parts = argument.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
      let path = parts[0]
      let name = ((path as NSString).lastPathComponent as NSString).deletingPathExtension
      let (heard, seconds, rate) = try await run(path)
      let text = heard.finals.joined(separator: " ")
      var verdict = ""
      if parts.count == 2 {
        let ok = normalize(text) == normalize(parts[1])
        verdict = ok ? " ok" : " MISMATCH expected \"\(parts[1])\""
        if !ok { failed = true }
      }
      let show = { (value: Int?) in value.map(String.init) ?? "-" }
      print("\(backend) \(name) \(Int(rate)) Hz \(String(format: "%.1f", seconds)) s: final \"\(text)\" at \(show(heard.firstFinal)) ms, "
        + "\(show(heard.afterSound)) ms after the sound ended; first partial at \(show(heard.firstPartial)) ms; "
        + "\(heard.partials.count) partials\(heard.failure.map { "; failure \($0)" } ?? "")\(verdict)")
      for line in heard.lines {
        var entry = line
        entry["clip"] = name
        entry["backend"] = backend
        out.append(try JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys]))
        out.append(0x0A)
      }
    }
    if arguments[1] != "-" { try out.write(to: URL(fileURLWithPath: arguments[1])) }
    print("No audio input opened, no window shown, no event sent, nothing run.")
    exit(failed ? 1 : 0)
  }
}
