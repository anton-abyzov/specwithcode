import Foundation
import SWCLiveAudio
import SWCWatchCore
import Testing

/// Holds an old answer on the phone until after the person interrupts on the Watch.
private actor HeldWatchExchange {
  var waiting: CheckedContinuation<WatchLiveAnswer, Never>?
  var batches: [[LiveUplink]] = []
  var ended = false
  func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
    switch packet {
    case .start: return .started(.init(sessionId: "watch", secondsLeft: 30))
    case let .exchange(_, frames):
      batches.append(frames)
      if batches.count == 1 { return await withCheckedContinuation { waiting = $0 } }
      return .messages([])
    case .end: ended = true; return .messages([])
    }
  }
  func releaseAnswer() {
    waiting?.resume(returning: .messages([.audio(pcm: Data([1, 0]))]))
    waiting = nil
  }
}

@MainActor @Suite struct WatchLiveChannelTests {
  @Test func talkingOverAnAnswerDiscardsInFlightPlaybackAndKeepsTheMicrophone() async throws {
    let phone = HeldWatchExchange()
    let channel = WatchLiveChannel(exchange: phone.exchange)
    var heard: [LiveDownlink] = []
    _ = try await channel.open(.init(turnId: "watch-test", surface: .watch)) { heard.append($0) }
    defer { channel.cancel() }
    let deadline = ContinuousClock.now + .seconds(3)
    while await phone.waiting == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    try #require(await phone.waiting != nil)
    channel.send(.interrupt)
    let speech = LiveUplink.audio(seq: 2, pcm: Data([1, 2]))
    channel.send(speech)
    await phone.releaseAnswer()
    while await phone.batches.count < 2, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(heard.isEmpty)
    #expect(await phone.batches.contains([.interrupt, speech]))
    channel.send(.close)
    while await !phone.ended, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(await phone.ended)
  }
}
