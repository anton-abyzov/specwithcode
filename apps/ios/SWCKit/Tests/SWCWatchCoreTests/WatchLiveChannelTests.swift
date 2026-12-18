import Foundation
import SWCLiveAudio
@testable import SWCWatchCore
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
  @Test func exchangesSlowOnlyAfterTwoQuietSeconds() {
    #expect(WatchLiveChannel.interval(base: .milliseconds(60), idle: .milliseconds(1999)) == .milliseconds(60))
    #expect(WatchLiveChannel.interval(base: .milliseconds(60), idle: .seconds(2)) == .milliseconds(100))
    #expect(WatchLiveChannel.interval(base: .milliseconds(20), idle: .seconds(5)) == .milliseconds(20))
    #expect(WatchLiveChannel.interval(base: .milliseconds(60), idle: .seconds(9), active: false) == .milliseconds(100))
    #expect(WatchLiveChannel.interval(base: .milliseconds(60), idle: .seconds(10), active: false) == .milliseconds(500))
  }

  /// 1883: noise keeps the uplink busy, yet a conversation nobody is in ends
  /// by itself with the wrist down, and the phone is told.
  @Test func noiseDoesNotHoldAWristDownConversationOpen() async throws {
    let phone = RoomPhone()
    let channel = WatchLiveChannel(pollInterval: .milliseconds(5), wristDownLimit: .milliseconds(300)) { await phone.exchange($0) }
    var got: [LiveDownlink] = []
    _ = try await channel.open(.init(turnId: "watch-test", surface: .watch)) { got.append($0) }
    let noise = Task { while !Task.isCancelled { channel.send(.audio(seq: 0, pcm: Data([9, 9]))); try? await Task.sleep(for: .milliseconds(5)) } }
    defer { noise.cancel(); channel.cancel() }
    // Raised, the same noise ends nothing.
    try await Task.sleep(for: .milliseconds(500))
    #expect(got.isEmpty)
    // Raising the wrist restarts the count.
    channel.sceneChanged(active: false)
    try await Task.sleep(for: .milliseconds(200))
    channel.sceneChanged(active: true)
    channel.sceneChanged(active: false)
    let lowered = ContinuousClock.now
    try await Task.sleep(for: .milliseconds(150))
    await phone.say()
    let deadline = ContinuousClock.now + .seconds(5)
    while !channel.endedWristDown, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(got == [.heard(text: "words"), .ended(reason: nil)])
    #expect(ContinuousClock.now - lowered >= .milliseconds(450), "Words restart the limit")
    while await !phone.ended, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(await phone.ended)
  }

  /// 1907: a dimmed Always-On Display still enforces the quiet cutoff even when
  /// watchOS keeps scenePhase active, and going inactive after dimming does not
  /// reset the cutoff timer.
  @Test func dimmedScreenEnforcesQuietCutoffWithoutResettingOnInactive() async throws {
    let phone = RoomPhone()
    let channel = WatchLiveChannel(pollInterval: .milliseconds(5), wristDownLimit: .milliseconds(300)) { await phone.exchange($0) }
    var got: [LiveDownlink] = []
    _ = try await channel.open(.init(turnId: "watch-dimmed", surface: .watch)) { got.append($0) }
    let noise = Task { while !Task.isCancelled { channel.send(.audio(seq: 0, pcm: Data([9, 9]))); try? await Task.sleep(for: .milliseconds(5)) } }
    defer { noise.cancel(); channel.cancel() }
    // Dimming starts conservation even while sceneActive stays true.
    channel.sceneChanged(active: true, dimmed: true)
    try await Task.sleep(for: .milliseconds(160))
    // Brightening clears the timer.
    channel.sceneChanged(active: true, dimmed: false)
    try await Task.sleep(for: .milliseconds(200))
    #expect(!channel.endedWristDown)
    // Dimming then transitioning to inactive preserves the original start time.
    let dimmedAt = ContinuousClock.now
    channel.sceneChanged(active: true, dimmed: true)
    try await Task.sleep(for: .milliseconds(180))
    channel.sceneChanged(active: false, dimmed: true)
    let deadline = ContinuousClock.now + .seconds(3)
    while !channel.endedWristDown, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    let elapsed = ContinuousClock.now - dimmedAt
    #expect(channel.endedWristDown)
    #expect(elapsed < .milliseconds(450), "Transitioning dimmed->inactive must not reset the quiet cutoff")
    #expect(got == [.ended(reason: nil)])
    while await !phone.ended, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(await phone.ended)
  }

  /// 1907: tilting the Watch while talking dims the display without pausing
  /// link-loss recovery probes while scenePhase stays active.
  @Test func dimmedActiveSceneKeepsLinkRecoveryRunning() async throws {
    let phone = RecoveryProbe()
    let channel = WatchLiveChannel(recoveryLimit: .seconds(3), exchange: phone.exchange)
    var changes: [Bool] = []
    var ended = false
    channel.onRecoveryChange = { changes.append($0) }
    _ = try await channel.open(.init(turnId: "watch-dimmed-recovery", surface: .watch)) {
      if case .ended = $0 { ended = true }
    }
    defer { channel.cancel() }
    // Dimmed while scene stays active: probes must still fire on outage.
    channel.sceneChanged(active: true, dimmed: true)
    let deadline = ContinuousClock.now + .seconds(3)
    while await phone.pending == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    try #require(await phone.pending != nil)
    await phone.reply(.messages([]))
    while changes.count < 2, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(changes == [true, false])
    #expect(!ended)
  }

  /// 1907: if the quiet cutoff elapses during dimmed recovery, neither a
  /// pending backoff wait nor an empty recovery reply may send an overdue
  /// probe or reopen the microphone.
  @Test func dimmedRecoveryDoesNotReopenMicAfterQuietCutoff() async throws {
    // Case 1: recovery probe replies empty after the quiet cutoff has elapsed.
    do {
      let phone = RecoveryProbe()
      let channel = WatchLiveChannel(recoveryLimit: .seconds(3), wristDownLimit: .milliseconds(450), exchange: phone.exchange)
      var changes: [Bool] = []
      var got: [LiveDownlink] = []
      channel.onRecoveryChange = { changes.append($0) }
      _ = try await channel.open(.init(turnId: "watch-dimmed-overdue-reply", surface: .watch)) { got.append($0) }
      defer { channel.cancel() }
      let dimmedAt = ContinuousClock.now
      channel.sceneChanged(active: true, dimmed: true)
      let deadline = ContinuousClock.now + .seconds(3)
      while await phone.pending == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
      try #require(await phone.pending != nil)
      while ContinuousClock.now - dimmedAt < .milliseconds(520) { try await Task.sleep(for: .milliseconds(10)) }
      await phone.reply(.messages([]))
      while !channel.endedWristDown, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
      #expect(channel.endedWristDown)
      #expect(changes == [true])
      #expect(got == [.ended(reason: nil)])
      while await phone.ends == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
      #expect(await phone.ends >= 1)
    }

    // Case 2: quiet cutoff elapses during recovery backoff before a probe runs.
    do {
      let phone = RecoveryProbe()
      let channel = WatchLiveChannel(recoveryLimit: .seconds(3), wristDownLimit: .milliseconds(150), exchange: phone.exchange)
      var changes: [Bool] = []
      var got: [LiveDownlink] = []
      channel.onRecoveryChange = { changes.append($0) }
      _ = try await channel.open(.init(turnId: "watch-dimmed-overdue-backoff", surface: .watch)) { got.append($0) }
      defer { channel.cancel() }
      channel.sceneChanged(active: true, dimmed: true)
      let deadline = ContinuousClock.now + .seconds(3)
      while !channel.endedWristDown, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
      #expect(channel.endedWristDown)
      #expect(changes == [true])
      #expect(got == [.ended(reason: nil)])
      #expect(await phone.polls == 1)
      while await phone.ends == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
      #expect(await phone.ends >= 1)
    }

    // Case 3: lost interrupt advances generation; an overdue recovery reply
    // carrying only stale audio must not reopen capture.
    do {
      actor LostInterruptProbe {
        var polls = 0
        var ends = 0
        var pending: CheckedContinuation<WatchLiveAnswer, Never>?
        func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
          switch packet {
          case .start: return .started(.init(sessionId: "watch-lost-interrupt", secondsLeft: 30))
          case .end:
            ends += 1
            return .messages([])
          case let .exchange(_, frames):
            polls += 1
            #expect(frames == [.interrupt])
            if polls == 1 { throw WatchLiveStall.link(domain: "WCErrorDomain", code: 7007) }
            return await withCheckedContinuation { pending = $0 }
          }
        }
        func reply(_ answer: WatchLiveAnswer) {
          pending?.resume(returning: answer)
          pending = nil
        }
      }
      let phone = LostInterruptProbe()
      let channel = WatchLiveChannel(recoveryLimit: .seconds(3), wristDownLimit: .milliseconds(450), exchange: phone.exchange)
      var changes: [Bool] = []
      var got: [LiveDownlink] = []
      channel.onRecoveryChange = { changes.append($0) }
      _ = try await channel.open(.init(turnId: "watch-dimmed-stale-audio", surface: .watch)) { got.append($0) }
      defer { channel.cancel() }
      let dimmedAt = ContinuousClock.now
      channel.sceneChanged(active: true, dimmed: true)
      channel.send(.interrupt)
      let deadline = ContinuousClock.now + .seconds(3)
      while await phone.pending == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
      try #require(await phone.pending != nil)
      while ContinuousClock.now - dimmedAt < .milliseconds(520) { try await Task.sleep(for: .milliseconds(10)) }
      await phone.reply(.messages([.audio(pcm: Data([1, 2]))]))
      while !channel.endedWristDown, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
      #expect(channel.endedWristDown)
      #expect(changes == [true])
      #expect(got == [.ended(reason: nil)])
      while await phone.ends == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
      #expect(await phone.ends >= 1)
    }

    // Case 4: final recovery probe discarded by a dimmed->inactive transition
    // after the quiet cutoff ends cleanly as quiet cutoff, not phoneUnreachable.
    do {
      actor FinalProbePhone {
        var exchanges = 0
        var pending: CheckedContinuation<WatchLiveAnswer, Never>?
        var ends = 0
        func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
          switch packet {
          case .start: return .started(.init(sessionId: "watch-final-probe", secondsLeft: 30))
          case .end:
            ends += 1
            return .messages([])
          case .exchange:
            exchanges += 1
            if exchanges <= 5 {
              throw WatchLiveStall.link(domain: "WCErrorDomain", code: 7007)
            }
            return await withCheckedContinuation { pending = $0 }
          }
        }
        func reply(_ answer: WatchLiveAnswer) {
          pending?.resume(returning: answer)
          pending = nil
        }
      }
      let phone = FinalProbePhone()
      let channel = WatchLiveChannel(recoveryLimit: .seconds(15), wristDownLimit: .milliseconds(9000), exchange: phone.exchange)
      var changes: [Bool] = []
      var got: [LiveDownlink] = []
      channel.onRecoveryChange = { changes.append($0) }
      _ = try await channel.open(.init(turnId: "watch-dimmed-final-probe", surface: .watch)) { got.append($0) }
      defer { channel.cancel() }
      let dimmedAt = ContinuousClock.now
      channel.sceneChanged(active: true, dimmed: true)
      let deadline = ContinuousClock.now + .seconds(12)
      while await phone.pending == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
      try #require(await phone.pending != nil)
      // Go inactive so linkRevision advances and the final probe is discarded.
      channel.sceneChanged(active: false, dimmed: true)
      while ContinuousClock.now - dimmedAt < .milliseconds(9100) { try await Task.sleep(for: .milliseconds(20)) }
      await phone.reply(.messages([]))
      while !channel.endedWristDown, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
      #expect(channel.endedWristDown)
      #expect(changes == [true])
      #expect(got == [.ended(reason: nil)])
      while await phone.ends == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
      #expect(await phone.ends >= 1)
    }
  }

  /// 1907: a dimmed active display slows quiet polling to 500 ms after the
  /// idle threshold, and brightening ends that slow wait at once.
  @Test func dimmedScreenSlowsIdlePollingToHalfSecond() async throws {
    actor PacingPhone {
      var stamps: [ContinuousClock.Instant] = []
      func exchange(_ packet: WatchLivePacket) -> WatchLiveAnswer {
        switch packet {
        case .start: return .started(.init(sessionId: "watch-pace", secondsLeft: 30))
        case .exchange:
          stamps.append(.now)
          return .messages([])
        case .end: return .messages([])
        }
      }
    }
    let phone = PacingPhone()
    let channel = WatchLiveChannel(pollInterval: .milliseconds(60), idlePaceDelay: .milliseconds(120)) { await phone.exchange($0) }
    _ = try await channel.open(.init(turnId: "watch-pace", surface: .watch)) { _ in }
    defer { channel.cancel() }
    channel.sceneChanged(active: true, dimmed: true)
    // Wait past the 120 ms idle threshold so the channel enters 500 ms pacing.
    try await Task.sleep(for: .milliseconds(250))
    let before = await phone.stamps.count
    let deadline = ContinuousClock.now + .seconds(3)
    while await phone.stamps.count < before + 2, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
    let stamps = await phone.stamps
    try #require(stamps.count >= before + 2)
    let gap = stamps[before + 1] - stamps[before]
    #expect(gap >= .milliseconds(350), "Expected dimmed idle pacing near 500 ms, got \(gap)")
    // Brightening immediately wakes the next 500 ms wait.
    try await Task.sleep(for: .milliseconds(40))
    let beforeWake = await phone.stamps.count
    let wokeAt = ContinuousClock.now
    channel.sceneChanged(active: true, dimmed: false)
    while await phone.stamps.count == beforeWake, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(ContinuousClock.now - wokeAt < .milliseconds(250))
  }

  /// 1883, 1907: the slower wrist-down or dimmed link never delays speech,
  /// interrupts, raising the wrist, or brightening the display.
  @Test func speechEndsASlowWaitAtOnce() async throws {
    let phone = RoomPhone()
    let channel = WatchLiveChannel(pollInterval: .seconds(30)) { await phone.exchange($0) }
    _ = try await channel.open(.init(turnId: "watch-test", surface: .watch)) { _ in }
    defer { channel.cancel() }
    try await Task.sleep(for: .milliseconds(50))
    channel.send(.audio(seq: 0, pcm: Data([1, 2])))
    let deadline = ContinuousClock.now + .seconds(5)
    while await phone.frames == 0, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(await phone.frames == 1)
    for wake in [
      { channel.send(.interrupt) },
      { channel.sceneChanged(active: false); channel.sceneChanged(active: true) },
      { channel.sceneChanged(active: true, dimmed: true); channel.sceneChanged(active: true, dimmed: false) },
    ] {
      try await Task.sleep(for: .milliseconds(50))
      let before = await phone.exchanges
      wake()
      while await phone.exchanges == before, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
      #expect(await phone.exchanges == before + 1)
    }
  }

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
    let channel = WatchLiveChannel(recoveryLimit: .milliseconds(400)) { try await phone.exchange($0) }
    var heard: [LiveDownlink] = []
    _ = try await channel.open(.init(turnId: "watch-test", surface: .watch)) { heard.append($0) }
    let deadline = ContinuousClock.now + .seconds(3)
    while heard.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(heard == [.ended(reason: "phoneUnreachable")])
    #expect(channel.stall == .link(domain: "WCErrorDomain", code: 7014))
  }
}

/// Answers every exchange with nothing, or with the words it was told to say.
private actor RoomPhone {
  var ended = false
  var frames = 0
  var exchanges = 0
  private var words = false
  func say() { words = true }
  func exchange(_ packet: WatchLivePacket) -> WatchLiveAnswer {
    switch packet {
    case .start: return .started(.init(sessionId: "watch", secondsLeft: 30))
    case .end: ended = true; return .messages([])
    case let .exchange(_, batch):
      frames += batch.count
      exchanges += 1
      defer { words = false }
      return .messages(words ? [.heard(text: "words")] : [])
    }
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

extension WatchLiveChannelTests {
  @Test func aLostReplyResumesWithAnEmptyPollAndOnlyFreshAudio() async throws {
    let phone = HeldWatchExchange()
    let channel = WatchLiveChannel(exchangeLimit: .milliseconds(100), exchange: phone.exchange)
    defer { channel.cancel() }
    var events: [LiveDownlink] = []
    var transitions: [Bool] = []
    channel.onRecoveryChange = { transitions.append($0) }
    _ = try await channel.open(.init(turnId: "one", surface: .watch)) { events.append($0) }
    let original = LiveUplink.audio(seq: 1, pcm: Data([1, 0]))
    let fresh = LiveUplink.audio(seq: 4, pcm: Data([4, 0]))
    channel.send(original)
    let deadline = ContinuousClock.now + .seconds(3)
    while await phone.waiting == nil, ContinuousClock.now < deadline { await Task.yield() }
    channel.send(.audio(seq: 2, pcm: Data([2, 0])))
    while transitions.isEmpty, ContinuousClock.now < deadline { await Task.yield() }
    channel.send(.audio(seq: 3, pcm: Data([3, 0])))
    while transitions.count < 2, ContinuousClock.now < deadline { await Task.yield() }
    await phone.releaseAnswer()
    channel.send(fresh)
    while await !phone.batches.contains([fresh]), ContinuousClock.now < deadline { await Task.yield() }
    #expect(transitions == [true, false])
    #expect(events.isEmpty)
    #expect(await !phone.ended)
    #expect(await phone.batches.dropFirst().first == [])
    #expect(await phone.batches.flatMap { $0 } == [original, fresh])
  }
}

private actor RecoveryProbe {
  var polls = 0
  var ends = 0
  var pending: CheckedContinuation<WatchLiveAnswer, Never>?
  func reply(_ answer: WatchLiveAnswer) {
    pending?.resume(returning: answer)
    pending = nil
  }
  func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
    switch packet {
    case .start: return .started(.init(sessionId: "one", secondsLeft: 30))
    case .end: ends += 1; return .messages([])
    case let .exchange(_, frames):
      polls += 1
      if polls == 1 { throw WatchLiveStall.link(domain: "WCErrorDomain", code: 7007) }
      #expect(frames.isEmpty)
      if polls > 2 { return .failed(.unreachable) }
      return await withCheckedContinuation { pending = $0 }
    }
  }
}

@MainActor private final class RecoveryAudio: LiveMicrophone, LivePlayback {
  var starts = 0
  var playing = 0
  var isPlaying: Bool { false }
  var samples: (([Int16]) -> Void)?
  func start(_ onSamples: @escaping @MainActor ([Int16]) -> Void) throws {
    starts += 1
    samples = onSamples
  }
  func stop() { samples = nil }
  func play(_ pcm: Data) { playing += 1 }
  func flush() {}
}

extension WatchLiveChannelTests {
  @Test(arguments: [true, false])
  func stopOrPhoneSuspensionDuringRecoveryIsFinal(stop: Bool) async throws {
    let phone = RecoveryProbe()
    let audio = RecoveryAudio()
    let channel = WatchLiveChannel(exchange: phone.exchange)
    let turn = LiveTurn(transport: RelayLiveTransport(channel: channel), microphone: audio, playback: audio)
    var endings: [LiveUnavailable?] = []
    turn.onEnd = { endings.append($0) }
    _ = try await turn.start(.init(turnId: "one", surface: .watch))
    let queuedSamples = audio.samples
    let deadline = ContinuousClock.now + .seconds(3)
    while await phone.pending == nil, ContinuousClock.now < deadline { await Task.yield() }
    try #require(await phone.pending != nil)
    if stop {
      turn.stop()
      #expect(audio.samples == nil)
      await phone.reply(.messages([.audio(pcm: Data([1, 0]))]))
    } else {
      await phone.reply(.failed(.phoneSuspended))
    }
    while await phone.ends == 0, ContinuousClock.now < deadline { await Task.yield() }
    queuedSamples?(Array(repeating: 1, count: 4800))
    #expect(!turn.isRunning)
    #expect(audio.samples == nil)
    #expect(audio.starts == 1)
    #expect(audio.playing == 0)
    #expect(endings == [stop ? nil : .phoneSuspended])
    #expect(await phone.polls == 2)
    #expect(await phone.ends == 1)
  }
}

private actor TracePhone {
  let gaps: [Int]
  var resumes = 0
  var until: ContinuousClock.Instant?
  var received: [LiveUplink] = []
  init(_ gaps: [Int]) { self.gaps = gaps }
  func exchange(_ packet: WatchLivePacket) throws -> WatchLiveAnswer {
    guard case let .exchange(_, frames) = packet else { return .started(.init(sessionId: "trace", secondsLeft: 60)) }
    received += frames
    guard resumes < gaps.count else { return .messages([]) }
    if until == nil { until = .now + .milliseconds(gaps[resumes]) }
    guard let deadline = until, ContinuousClock.now >= deadline else {
      throw WatchLiveStall.link(domain: "WCErrorDomain", code: 7007)
    }
    until = nil
    resumes += 1
    return .messages([.audio(pcm: Data([UInt8(resumes), 0]))])
  }
}

extension WatchLiveChannelTests {
  @Test func measuredOutagesResumeWithoutRepeatingSpeech() async throws {
    // Real phone reachability intervals from the two December 12 traces.
    let gaps = [3942, 926, 1139, 3434]
    let phone = TracePhone(gaps)
    let channel = WatchLiveChannel { try await phone.exchange($0) }
    defer { channel.cancel() }
    var heard: [LiveDownlink] = []
    var recoveries = 0
    channel.onRecoveryChange = { if !$0 { recoveries += 1 } }
    _ = try await channel.open(.init(turnId: "trace", surface: .watch)) { heard.append($0) }
    let input = LiveUplink.audio(seq: 0, pcm: Data([7, 0]))
    channel.send(input)
    let deadline = ContinuousClock.now + .seconds(16)
    while recoveries < gaps.count, ContinuousClock.now < deadline {
      try await Task.sleep(for: .milliseconds(40))
    }
    #expect(heard == (1...4).map { .audio(pcm: Data([UInt8($0), 0])) })
    #expect(await phone.received == [input])
    #expect(recoveries == 4)
  }
}

private actor InterruptedPhone {
  var polls: [[LiveUplink]] = []
  func exchange(_ packet: WatchLivePacket) async throws -> WatchLiveAnswer {
    guard case let .exchange(_, frames) = packet else { return .started(.init(sessionId: "interrupt", secondsLeft: 60)) }
    polls.append(frames)
    if polls.count == 1 { throw WatchLiveStall.link(domain: "WCErrorDomain", code: 7007) }
    if polls.count == 2 { return .messages([.audio(pcm: Data([1, 0]))]) }
    return .messages([.ended(reason: nil)])
  }
}

extension WatchLiveChannelTests {
  @Test func losingAnInterruptRetriesOnlyTheControlAndDiscardsStaleSound() async throws {
    let phone = InterruptedPhone()
    let channel = WatchLiveChannel(exchange: phone.exchange)
    var heard: [LiveDownlink] = []
    _ = try await channel.open(.init(turnId: "interrupt", surface: .watch)) { heard.append($0) }
    let frame = LiveUplink.audio(seq: 1, pcm: Data([1, 0]))
    channel.send(.interrupt)
    channel.send(frame)
    let deadline = ContinuousClock.now + .seconds(3)
    while heard.isEmpty, ContinuousClock.now < deadline { await Task.yield() }
    #expect(await phone.polls == [[.interrupt, frame], [.interrupt], []])
    #expect(heard == [.ended(reason: nil)])
    channel.cancel()
  }
}

extension WatchLiveChannelTests {
  @Test(arguments: [true, false])
  func inactiveLossWaitsForBothSignalsAndRejectsOldSamples(sceneFirst: Bool) async throws {
    let phone = HeldWatchExchange()
    let channel = WatchLiveChannel(exchange: phone.exchange)
    let audio = RecoveryAudio()
    let turn = LiveTurn(transport: RelayLiveTransport(channel: channel), microphone: audio, playback: audio)
    defer { turn.stop() }
    channel.onRecoveryChange = { [weak turn] paused in
      if paused { turn?.pauseForLink() } else { try? turn?.resumeAfterLink() }
    }
    _ = try await turn.start(.init(turnId: "watch", surface: .watch))
    let stale = try #require(audio.samples)
    let deadline = ContinuousClock.now + .seconds(3)
    while await phone.waiting == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    try #require(await phone.waiting != nil)
    stale(Array(repeating: 2, count: 4800))
    channel.sceneChanged(active: false)
    channel.reachabilityChanged(false)
    #expect(audio.samples == nil)
    await phone.releaseAnswer()
    try await Task.sleep(for: .milliseconds(400))
    if sceneFirst { channel.sceneChanged(active: true) } else { channel.reachabilityChanged(true) }
    try await Task.sleep(for: .milliseconds(350))
    #expect(await phone.batches == [[]])
    #expect(audio.playing == 0)
    #expect(audio.starts == 1)
    for _ in 0..<4 {
      channel.sceneChanged(active: true)
      channel.reachabilityChanged(true)
    }
    while audio.starts < 2, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(audio.starts == 2)
    stale(Array(repeating: 3, count: 4800))
    audio.samples?(Array(repeating: 4, count: 4800))
    while await phone.batches.flatMap({ $0 }).isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    let frames = await phone.batches.flatMap { $0 }
    #expect(!frames.isEmpty)
    for frame in frames {
      guard case let .audio(_, pcm) = frame else { Issue.record("Unexpected control"); continue }
      #expect(pcm.first == 4)
    }
  }

  @Test(arguments: [true, false])
  func inactiveExpiryOrStopCannotWakeTheMicrophone(stop: Bool) async throws {
    let phone = RecoveryProbe()
    let channel = WatchLiveChannel(recoveryLimit: .milliseconds(450), exchange: phone.exchange)
    var changes: [Bool] = []
    var ended = false
    channel.onRecoveryChange = { changes.append($0) }
    _ = try await channel.open(.init(turnId: "watch", surface: .watch)) {
      if case .ended = $0 { ended = true }
    }
    channel.sceneChanged(active: false)
    try await Task.sleep(for: .milliseconds(200))
    #expect(changes == [true])
    if stop { channel.cancel() }
    try await Task.sleep(for: .milliseconds(450))
    channel.sceneChanged(active: true)
    channel.reachabilityChanged(true)
    try await Task.sleep(for: .milliseconds(100))
    #expect(ended == !stop)
    #expect(changes == [true])
    #expect(await phone.polls == 1)
    #expect(await phone.ends == 1)
  }

  @Test func aTerminalProbeNeverResumesAudio() async throws {
    let phone = RecoveryProbe()
    let channel = WatchLiveChannel(exchange: phone.exchange)
    var changes: [Bool] = []
    var ended = false
    channel.onRecoveryChange = { changes.append($0) }
    _ = try await channel.open(.init(turnId: "watch", surface: .watch)) {
      if case .ended = $0 { ended = true }
    }
    let deadline = ContinuousClock.now + .seconds(3)
    while await phone.pending == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    await phone.reply(.messages([.ended(reason: nil)]))
    while !ended, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
    #expect(ended)
    #expect(changes == [true])
  }
}

extension WatchLiveChannelTests {
  @Test func flappingReachabilityCannotExtendTheProbeBudget() async throws {
    let phone = BreakingPhone()
    let channel = WatchLiveChannel(exchange: phone.exchange)
    var probes = 0
    var ended = false
    channel.record = { kind, _ in if kind == .probe { probes += 1 } }
    _ = try await channel.open(.init(turnId: "watch", surface: .watch)) {
      if case .ended = $0 { ended = true }
    }
    let deadline = ContinuousClock.now + .seconds(2)
    while !ended, ContinuousClock.now < deadline {
      try await Task.sleep(for: .milliseconds(50))
      channel.reachabilityChanged(false)
      channel.reachabilityChanged(true)
    }
    #expect(ended)
    #expect(probes == 5)
    channel.cancel()
  }
}
