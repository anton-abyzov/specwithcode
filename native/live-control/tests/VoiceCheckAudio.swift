import AVFoundation
import Foundation

/// Opt-in. Runs the welcome page's inline voice check (`AgentVoiceCheck`, `LiveAgentSpeech`) on
/// clips check.sh generated, with file buffers in place of the microphone tap. It opens no audio
/// input, asks for no grant, shows no window and sends nothing: it prints the signals the window
/// would receive. Needs an already authorized on-device recognizer.
@main
struct VoiceCheckAudio {
  /// Normalized words for matching known generated clips regardless of case or punctuation.
  static func normalize(_ text: String) -> String {
    text.lowercased()
      .split(whereSeparator: { !$0.isLetter && !$0.isNumber })
      .joined(separator: " ")
  }

  /// `quiet` seconds of digital silence, then the clip, as 1024-frame buffers like the tap's.
  static func buffers(_ path: String, lead: Double = 0.4) throws -> [AVAudioPCMBuffer] {
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
    precondition(file.length > 0 && file.length < 600_000)
    let format = file.processingFormat
    var out: [AVAudioPCMBuffer] = []
    for _ in 0..<Int(lead * format.sampleRate / 1024) {
      let quiet = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024)!
      quiet.frameLength = 1024
      out.append(quiet)
    }
    while file.framePosition < file.length {
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1024)!
      try file.read(into: buffer, frameCount: 1024)
      if buffer.frameLength == 0 { break }
      out.append(buffer)
    }
    return out
  }

  @MainActor static func run(_ path: String) async throws -> [String] {
    LiveAgentSpeech.fixtureAudio = try buffers(path)
    let check = AgentVoiceCheck(inline: "silent")
    var signals: [String] = []
    var peak = 0
    check.onSignal = { signal in
      if let level = signal as? Int { peak = max(peak, level); return }
      guard let text = signal as? String else { return }
      precondition(AgentMessages.event(["event": "practice", "signal": text]), "a signal the desktop would refuse: \(text)")
      // Partials repeat; keep the order of what changed.
      if signals.last != text && !(text == "recognizing" && signals.contains(text)) { signals.append(text) }
    }
    let timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
      MainActor.assumeIsolated { check.tick() }
    }
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      check.show { done.resume() }
    }
    timer.invalidate()
    signals.append("level peak \(peak) of 100")
    return signals
  }

  @MainActor static func main() async throws {
    // Each argument is `expected-outcome[:expected-words]=path`. Both outcome and words are asserted.
    var failed = false
    for argument in CommandLine.arguments.dropFirst() {
      let parts = argument.split(separator: "=", maxSplits: 1).map(String.init)
      precondition(parts.count == 2)
      let spec = parts[0].split(separator: ":", maxSplits: 1).map(String.init)
      let wantOutcome = spec[0]
      let wantWords = spec.count > 1 ? spec[1] : nil
      let start = ProcessInfo.processInfo.systemUptime
      let signals = try await run(parts[1])
      let seconds = String(format: "%.1f", ProcessInfo.processInfo.systemUptime - start)
      let outcome = signals.dropLast().last ?? "none"
      let said = signals.compactMap(VoiceCheckHearing.words).last
      let name = URL(fileURLWithPath: parts[1]).deletingPathExtension().lastPathComponent
      print("\(name): outcome \(outcome)\(said.map { ", you said \"\($0)\"" } ?? ", no words") • \(seconds) s")
      print("  signals: \(signals.joined(separator: " → "))")
      if outcome != wantOutcome {
        failed = true
        print("  expected outcome \(wantOutcome)")
      }
      if wantOutcome != "heard" && said != nil {
        failed = true
        print("  words reported without a heard outcome")
      }
      if let wantWords {
        let got = said.map(normalize) ?? ""
        let want = normalize(wantWords)
        if got != want {
          failed = true
          print("  expected words \"\(want)\", got \"\(got)\"")
        }
      }
    }
    print("No audio input opened, no window shown, no event sent, nothing run.")
    exit(failed ? 1 : 0)
  }
}
