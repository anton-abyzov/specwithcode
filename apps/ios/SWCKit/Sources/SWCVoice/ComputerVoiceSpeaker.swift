import AVFoundation
import Foundation
import SWCSync
import SWCWire

/// Each request owns its timeout and playback. Late responses cannot start playback.
@MainActor
public final class ComputerVoiceSpeaker: NSObject, VoiceSpeaking, AVAudioPlayerDelegate {
  public var onFinish: (() -> Void)?
  public var onStop: (() -> Void)?
  private let fetch: @MainActor (String) async throws -> Data?
  private let timeout: Duration
  private let makeFallback: @MainActor () -> any VoiceSpeaking
  private var request: UUID?
  private var lookup: Task<Void, Never>?
  private var timer: Task<Void, Never>?
  var startPlayback: @MainActor (AVAudioPlayer) -> Bool = { $0.play() }
  private var player: AVAudioPlayer?
  private var playingText: String?
  private var fallback: (any VoiceSpeaking)?

  public init(timeout: Duration = .seconds(6), makeFallback: @escaping @MainActor () -> any VoiceSpeaking = { SystemVoiceSpeaker() },
              fetch: @escaping @MainActor (String) async throws -> Data?) {
    self.timeout = timeout
    self.makeFallback = makeFallback
    self.fetch = fetch
  }

  public static func audio(for text: String, rpc: any VoiceRpc, unlocked: @MainActor () -> Bool) async throws -> Data? {
    guard unlocked(), !Task.isCancelled else { return nil }
    let settings = try await rpc.call(RpcMethod.serverGetSettings.rawValue, .object([:]), whileAllowed: unlocked).decode(ServerSettings.self)
    guard settings.voice?.provider == "elevenlabs", settings.voice?.hasKey == true, unlocked(), !Task.isCancelled else { return nil }
    let reply = try await rpc.call(VoiceMethod.synthesize, .object(["text": .string(text)]), whileAllowed: unlocked).decode(VoiceSynthesizeResult.self)
    return unlocked() && !Task.isCancelled ? reply.audio : nil
  }

  public func speak(_ text: String) {
    cancelCurrent()
    let id = UUID()
    request = id
    let deadline = ContinuousClock.now.advanced(by: timeout)
    lookup = Task { [weak self, fetch] in
      let bytes = try? await fetch(text)
      guard let self, request == id, !Task.isCancelled else { return }
      timer?.cancel()
      if ContinuousClock.now < deadline, let bytes, let mp3 = try? AVAudioPlayer(data: bytes) {
        mp3.delegate = self
        player = mp3
        playingText = text
        if startPlayback(mp3) { return }
        player = nil
      }
      speakLocally(text, id: id)
    }
    timer = Task { [weak self] in
      do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
      guard let self, request == id else { return }
      lookup?.cancel()
      speakLocally(text, id: id)
    }
  }

  private func speakLocally(_ text: String, id: UUID) {
    player?.delegate = nil
    player?.stop()
    player = nil
    playingText = nil
    let voice = makeFallback()
    fallback = voice
    voice.onFinish = { [weak self] in self?.finish(id, ended: true) }
    voice.onStop = { [weak self] in self?.finish(id, ended: false) }
    voice.speak(text)
  }

  private func finish(_ id: UUID, ended: Bool) {
    guard request == id else { return }
    request = nil
    playingText = nil
    fallback = nil
    player = nil
    if ended { onFinish?() } else { onStop?() }
  }

  public func stop() {
    guard request != nil else { return }
    cancelCurrent()
    onStop?()
  }

  private func cancelCurrent() {
    request = nil
    playingText = nil
    lookup?.cancel()
    timer?.cancel()
    fallback?.stop()
    fallback = nil
    player?.stop()
    player = nil
  }

  public nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    didEnd(ObjectIdentifier(player), ended: flag)
  }

  public nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    didEnd(ObjectIdentifier(player), ended: false)
  }

  private nonisolated func didEnd(_ identity: ObjectIdentifier, ended: Bool) {
    Task { @MainActor in
      guard let player, ObjectIdentifier(player) == identity, let request else { return }
      if !ended, let playingText { speakLocally(playingText, id: request) }
      else { finish(request, ended: ended) }
    }
  }
}
