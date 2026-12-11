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

  /// 1742 AC-02: "Connecting…" always ends, and says which step failed.
  @Test func aStartTheIPhoneNeverAnswersEndsAtTheLimit() async throws {
    let phone = SilentPhone()
    let channel = WatchLiveChannel(startLimit: .milliseconds(80)) { try await phone.exchange($0) }
    let began = ContinuousClock.now
    await #expect(throws: LiveUnavailable.phoneUnreachable) {
      _ = try await channel.open(.init(turnId: "watch-test", surface: .watch)) { _ in }
    }
    #expect(ContinuousClock.now - began < .seconds(2))
    #expect(channel.stall == .noReply(seconds: 0))
    // The iPhone is told to drop a session it may open from the late start.
    let deadline = ContinuousClock.now + .seconds(3)
    while await !phone.ended, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(await phone.ended)
    await phone.release()
  }

  @Test func workPastItsLimitIsCancelled() async throws {
    var cancelled = false
    await #expect(throws: WatchLiveLimit.TimedOut.self) {
      try await WatchLiveLimit.run(.milliseconds(50)) {
        while !Task.isCancelled { try? await Task.sleep(for: .milliseconds(5)) }
        cancelled = true
      }
    }
    let deadline = ContinuousClock.now + .seconds(3)
    while !cancelled, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(cancelled)
  }

  @Test func workInsideItsLimitReturnsItsValue() async throws {
    #expect(try await WatchLiveLimit.run(.seconds(5)) { 7 } == 7)
  }

  @Test func aWatchConnectivityFailureKeepsItsCode() async throws {
    let channel = WatchLiveChannel { _ in throw WatchLiveStall.link(domain: "WCErrorDomain", code: 7007) }
    await #expect(throws: LiveUnavailable.phoneUnreachable) {
      _ = try await channel.open(.init(turnId: "watch-test", surface: .watch)) { _ in }
    }
    #expect(channel.stall == .link(domain: "WCErrorDomain", code: 7007))
  }

  @Test func aStartAnsweredAfterHangingUpIsEndedAgain() async throws {
    let phone = LatePhone()
    let channel = WatchLiveChannel { await phone.exchange($0) }
    let opening = Task { try await channel.open(.init(turnId: "watch-test", surface: .watch)) { _ in } }
    let deadline = ContinuousClock.now + .seconds(3)
    while await phone.held == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    channel.cancel()
    while await phone.ends < 1, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    // The iPhone opens the session after that end reached it.
    await phone.start()
    await #expect(throws: LiveUnavailable.unreachable) { _ = try await opening.value }
    while await phone.ends < 2, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(await phone.ends == 2)
  }

  @Test func aRefusedStartSendsNoEnd() async throws {
    let phone = RefusingPhone()
    let channel = WatchLiveChannel { await phone.exchange($0) }
    await #expect(throws: LiveUnavailable.lockedDisabled) {
      _ = try await channel.open(.init(turnId: "watch-test", surface: .watch)) { _ in }
    }
    channel.cancel()
    try await Task.sleep(for: .milliseconds(50))
    #expect(await phone.packets == 1, "Only the start: the iPhone holds nothing to end")
  }

  @Test func theIPhonesOwnReasonIsNotALinkFailure() async throws {
    let channel = WatchLiveChannel { _ in .failed(.unreachable) }
    await #expect(throws: LiveUnavailable.unreachable) {
      _ = try await channel.open(.init(turnId: "watch-test", surface: .watch)) { _ in }
    }
    #expect(channel.stall == nil)
  }

  @Test func aLinkThatBreaksMidSessionEndsWithItsCode() async throws {
    let phone = BreakingPhone()
    let channel = WatchLiveChannel { try await phone.exchange($0) }
    var heard: [LiveDownlink] = []
    _ = try await channel.open(.init(turnId: "watch-test", surface: .watch)) { heard.append($0) }
    let deadline = ContinuousClock.now + .seconds(3)
    while heard.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(heard == [.ended(reason: "phoneUnreachable")])
    #expect(channel.stall == .link(domain: "WCErrorDomain", code: 7014))
  }
}

/// An iPhone that takes the start and never replies.
/// Holds the start until told, then opens; counts the ends it is sent.
private actor LatePhone {
  var held: CheckedContinuation<WatchLiveAnswer, Never>?
  var ends = 0
  func exchange(_ packet: WatchLivePacket) async -> WatchLiveAnswer {
    if case .end = packet { ends += 1; return .messages([]) }
    return await withCheckedContinuation { held = $0 }
  }
  func start() {
    held?.resume(returning: .started(LiveSessionInfo(sessionId: "late", secondsLeft: 1200)))
    held = nil
  }
}

/// Refuses every start and counts what it is sent.
private actor RefusingPhone {
  var packets = 0
  func exchange(_ packet: WatchLivePacket) -> WatchLiveAnswer {
    packets += 1
    return .failed(.lockedDisabled)
  }
}

private actor SilentPhone {
  var held: [CheckedContinuation<WatchLiveAnswer, Never>] = []
  var ended = false
  func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
    if case .end = packet { ended = true; return .messages([]) }
    return await withCheckedContinuation { held.append($0) }
  }
  func release() {
    for waiting in held { waiting.resume(returning: .failed(.unreachable)) }
    held = []
  }
}

/// Starts, then loses the link on the first exchange.
private actor BreakingPhone {
  func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
    switch packet {
    case .start: return .started(.init(sessionId: "watch", secondsLeft: 30))
    case .exchange: throw WatchLiveStall.link(domain: "WCErrorDomain", code: 7014)
    case .end: return .messages([])
    }
  }
}
