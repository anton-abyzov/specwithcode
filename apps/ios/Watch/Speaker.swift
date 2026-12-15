import AVFoundation
import Foundation
import NaturalLanguage
import SWCWatchCore
import WatchConnectivity

/// Reads a reply aloud.
@MainActor
protocol Speaking: AnyObject {
  /// The reply was read to its end.
  var onFinish: (() -> Void)? { get set }
  /// Reading was cut short. Never a reason to listen again by itself.
  var onStop: (() -> Void)? { get set }
  func speak(_ text: String, rate: SpeechRate)
  func stop()
}

enum SpeechRate: String, CaseIterable, Identifiable {
  case slower, normal, faster
  var id: String { rawValue }

  var label: String {
    switch self {
    case .slower: "Slower"
    case .normal: "Normal"
    case .faster: "Faster"
    }
  }

  var value: Float {
    switch self {
    case .slower: AVSpeechUtteranceDefaultSpeechRate * 0.85
    case .normal: AVSpeechUtteranceDefaultSpeechRate
    case .faster: AVSpeechUtteranceDefaultSpeechRate * 1.15
    }
  }
}

/// The system voice, in the watch's language.
final class SystemSpeaker: NSObject, Speaking, AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate {
  var onFinish: (() -> Void)?
  var onStop: (() -> Void)?
  private let synthesizer = AVSpeechSynthesizer()

  private var pending: UUID?
  private var fetch: Task<Void, Never>?
  private var timeout: Task<Void, Never>?
  private var player: AVAudioPlayer?
  private var activeUtterance: AVSpeechUtterance?
  private var failedPlayback: (text: String, rate: () -> SpeechRate?)?

  func speakReply(_ text: String, request: WatchReplyAudioRequest, rate: @escaping () -> SpeechRate?) {
    cancelRemote()
    activeUtterance = nil
    synthesizer.stopSpeaking(at: .immediate)
    pending = request.transfer
    let deadline = ContinuousClock.now + .seconds(6)
    func settle(_ audio: Data?) {
      guard pending == request.transfer else { return }
      pending = nil
      timeout?.cancel()
      fetch?.cancel()
      timeout = nil
      fetch = nil
      // An earlier reply's audio session may still be open: close it too.
      guard let currentRate = rate() else { finished(toTheEnd: false); return }
      if let audio, ContinuousClock.now < deadline, let next = try? AVAudioPlayer(data: audio) {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .voicePrompt, options: [.duckOthers])
        try? AVAudioSession.sharedInstance().setActive(true)
        next.delegate = self
        next.enableRate = true
        next.rate = currentRate.value / AVSpeechUtteranceDefaultSpeechRate
        if next.play() {
          player = next
          failedPlayback = (text, rate)
          return
        }
      }
      speak(text, rate: currentRate)
    }
    timeout = Task {
      try? await Task.sleep(until: deadline, clock: .continuous)
      guard !Task.isCancelled else { return }
      settle(nil)
    }
    fetch = Task {
      var part = request
      var audio = Data()
      while !Task.isCancelled, ContinuousClock.now < deadline, WCSession.default.isReachable {
        guard let bytes = try? PropertyListEncoder().encode(part) else { break }
        let chunk = await Self.receive(bytes)
        guard !Task.isCancelled, (2...WatchReplyAudioRequest.chunkBytes + 1).contains(chunk.count),
              let final = chunk.first, final <= 1 else { break }
        audio.append(chunk.dropFirst())
        if final == 1 { settle(audio); return }
        part.offset = audio.count
      }
      settle(nil)
    }
  }

  private nonisolated static func receive(_ request: Data) async -> Data {
    await withCheckedContinuation { continuation in
      WCSession.default.sendMessageData(request) { continuation.resume(returning: $0) }
        errorHandler: { _ in continuation.resume(returning: Data()) }
    }
  }

  // Carry the reference for identity only. Retaining it until delivery prevents
  // a replacement player from reusing its address before this callback runs.
  private nonisolated struct PlayerReference: @unchecked Sendable {
    let player: AVAudioPlayer
  }

  nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    let source = PlayerReference(player: player)
    Task { @MainActor in self.playerEnded(source.player, finished: flag) }
  }

  nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: (any Error)?) {
    let source = PlayerReference(player: player)
    Task { @MainActor in self.playerEnded(source.player, finished: false) }
  }

  private func playerEnded(_ source: AVAudioPlayer, finished toEnd: Bool) {
    guard let player, player === source else { return }
    let fallback = failedPlayback
    self.player = nil
    failedPlayback = nil
    if !toEnd, let fallback, let rate = fallback.rate() {
      player.stop()
      speak(fallback.text, rate: rate)
    } else {
      finished(toTheEnd: toEnd)
    }
  }

  override init() {
    super.init()
    synthesizer.delegate = self
  }

  func speak(_ text: String, rate: SpeechRate) {
    cancelRemote()
    activeUtterance = nil
    synthesizer.stopSpeaking(at: .immediate)
    try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .voicePrompt, options: [.duckOthers])
    try? AVAudioSession.sharedInstance().setActive(true)
    let utterance = AVSpeechUtterance(string: text)
    utterance.rate = rate.value
    // A Russian reply in a Russian voice, whatever the watch's own language.
    if let language = Self.language(of: text), let voice = AVSpeechSynthesisVoice(language: language) {
      utterance.voice = voice
    }
    activeUtterance = utterance
    synthesizer.speak(utterance)
  }

  private func cancelRemote() {
    pending = nil
    fetch?.cancel()
    timeout?.cancel()
    fetch = nil
    timeout = nil
    failedPlayback = nil
    player?.stop()
    player = nil
  }

  func stop() {
    let wasSpeaking = pending != nil || player != nil || activeUtterance != nil
    cancelRemote()
    activeUtterance = nil
    synthesizer.stopSpeaking(at: .immediate)
    if wasSpeaking { finished(toTheEnd: false) }
  }

  /// The reply's language among the watch's own languages, English and
  /// Russian. Unconstrained, one short Russian word reads as Bulgarian.
  static func language(of text: String) -> String? {
    let recognizer = NLLanguageRecognizer()
    let own = Locale.preferredLanguages.compactMap { Locale(identifier: $0).language.languageCode?.identifier }.map(NLLanguage.init(rawValue:))
    recognizer.languageConstraints = Array(Set(own + [.english, .russian]))
    recognizer.processString(text)
    return recognizer.dominantLanguage?.rawValue
  }

  private nonisolated struct UtteranceReference: @unchecked Sendable {
    let utterance: AVSpeechUtterance
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    let source = UtteranceReference(utterance: utterance)
    Task { @MainActor in self.localEnded(source, toEnd: true) }
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    let source = UtteranceReference(utterance: utterance)
    Task { @MainActor in self.localEnded(source, toEnd: false) }
  }

  private func localEnded(_ source: UtteranceReference, toEnd: Bool) {
    guard activeUtterance === source.utterance else { return }
    activeUtterance = nil
    finished(toTheEnd: toEnd)
  }

  private func finished(toTheEnd: Bool = true) {
    // A recording that began meanwhile owns the audio now: leave it open.
    if AVAudioSession.sharedInstance().category != .record {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
    if toTheEnd { onFinish?() } else { onStop?() }
  }
}

/// Sample data's speaker: says nothing and, when `holds`, never finishes, so
/// the Talking screen can be captured.
final class SilentSpeaker: Speaking {
  var onFinish: (() -> Void)?
  var onStop: (() -> Void)?
  let holds: Bool
  private var pending: Task<Void, Never>?

  init(holds: Bool) { self.holds = holds }

  func speak(_ text: String, rate: SpeechRate) {
    pending?.cancel()
    guard !holds else { return }
    pending = Task { [weak self] in
      try? await Task.sleep(for: .seconds(2))
      guard !Task.isCancelled else { return }
      self?.onFinish?()
    }
  }

  func stop() {
    pending?.cancel()
    pending = nil
  }
}
