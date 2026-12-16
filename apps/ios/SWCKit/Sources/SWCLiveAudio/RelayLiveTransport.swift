import Foundation

/// The paired-connection stream the computer exposes (M5 server lane, 1690
/// T-05). The phone's sync layer implements it once the RPC lands; tests use
/// a fake.
@MainActor
public protocol LiveRelayChannel: AnyObject {
  /// Opens the session. Throws `LiveUnavailable`; any other error reads as unreachable.
  func open(_ request: LiveSessionRequest, onMessage: @escaping @MainActor (LiveDownlink) -> Void) async throws -> LiveSessionInfo
  func send(_ message: LiveUplink)
  /// Drops the stream without a close message, for a lost connection.
  func cancel()
}

/// GPT-Live through the computer: no key and no third-party package on the
/// phone (1690 D-08).
@MainActor
public final class RelayLiveTransport: LiveVoiceTransport {
  public var onEvent: ((LiveEvent) -> Void)?
  /// The voice the answers that follow are spoken in, when the computer changes it.
  public var onVoice: ((String) -> Void)?
  private let channel: any LiveRelayChannel
  private var seq = 0
  private var open = false
  /// Speech captured while the session opens, sent as soon as it is open so
  /// the person can talk from the tap (1886 AC-11). At most 3 s of frames.
  private var opening = false
  private var early: [Data] = []
  static let earlyMax = 150

  public init(channel: any LiveRelayChannel) {
    self.channel = channel
  }

  public func start(_ request: LiveSessionRequest) async throws -> LiveSessionInfo {
    opening = true
    defer {
      opening = false
      early.removeAll()
    }
    do {
      let info = try await channel.open(request) { [weak self] message in self?.receive(message) }
      seq = info.nextSeq
      open = true
      // Stopped while it opened: what was said before the stop is not sent.
      guard opening else { return info }
      for audio in early {
        channel.send(.audio(seq: seq, pcm: audio))
        seq += 1
      }
      return info
    } catch let problem as LiveUnavailable {
      throw problem
    } catch {
      throw LiveUnavailable.unreachable
    }
  }

  public func send(_ audio: Data) {
    guard !audio.isEmpty else { return }
    guard open else {
      if opening {
        early.append(audio)
        if early.count > Self.earlyMax { early.removeFirst() }
      }
      return
    }
    channel.send(.audio(seq: seq, pcm: audio))
    seq += 1
  }

  public func interruptOutput() {
    guard open else { return }
    channel.send(.interrupt)
  }

  public func stop() {
    if opening {
      opening = false
      early.removeAll()
    }
    guard open else { return }
    open = false
    channel.send(.close)
  }

  private func receive(_ message: LiveDownlink) {
    switch message {
    case let .audio(pcm): onEvent?(.outputAudio(pcm))
    case .speechStarted: onEvent?(.inputSpeechStarted)
    case .interrupted: onEvent?(.outputInterrupted)
    case let .heard(text): onEvent?(.heard(text))
    // Which voice a reply is in; the turn does not show it yet (1886).
    case let .voice(id): onVoice?(id)
    case let .ended(reason):
      open = false
      onEvent?(.ended(LiveUnavailable.ended(reason)))
    }
  }
}
