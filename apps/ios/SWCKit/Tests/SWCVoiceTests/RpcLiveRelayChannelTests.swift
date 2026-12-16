import Foundation
import Testing
import SWCSync
import SWCTransport
@testable import SWCVoice

/// The voice calls as the machine answers them, scripted per test.
@MainActor final class FakeVoiceRpc: VoiceRpc {
  var calls: [(method: String, payload: JSONValue)] = []
  var streams: [(payload: JSONValue, continuation: AsyncThrowingStream<JSONValue, Error>.Continuation)] = []
  var answer: @MainActor (String, JSONValue) throws -> JSONValue = { _, _ in .object([:]) }
  var rejectStream = false
  /// While set, `voice.liveSend` waits here.
  var holdSends = false
  var stopped = false
  private var held: [CheckedContinuation<Void, Never>] = []

  func call(_ method: String, _ payload: JSONValue) async throws -> JSONValue {
    calls.append((method, payload))
    if method == VoiceMethod.liveSend, holdSends {
      await withCheckedContinuation { held.append($0) }
    }
    return try answer(method, payload)
  }

  func stream(_ method: String, _ payload: JSONValue) async throws -> AsyncThrowingStream<JSONValue, Error> {
    if rejectStream { throw CancellationError() }
    let (stream, continuation) = AsyncThrowingStream.makeStream(of: JSONValue.self)
    streams.append((payload, continuation))
    return stream
  }

  func release() {
    let waiting = held
    held = []
    for continuation in waiting { continuation.resume() }
  }

  var sends: [[LiveUplink]] {
    calls.filter { $0.method == VoiceMethod.liveSend }.compactMap { try? $0.payload.decode(LiveSendInput.self).messages }
  }
}

@MainActor
func settle(_ condition: @MainActor () -> Bool) async {
  for _ in 0..<2_000 where !condition() { await Task.yield() }
}

@MainActor
@Suite struct RpcLiveRelayChannelTests {
  static let info = #"{"sessionId":"live-1","secondsLeft":1200,"nextSeq":0}"#

  func makeChannel(_ rpc: FakeVoiceRpc, grace: Duration = .seconds(20)) -> RpcLiveRelayChannel {
    var timing = RpcLiveRelayChannel.Timing()
    timing.grace = grace
    timing.flushAfter = .seconds(3600)
    // Retries go at once; the flush timer never fires on its own.
    return RpcLiveRelayChannel(rpc: rpc, timing: timing, sleep: { delay in
      if delay >= .seconds(3600) { try await Task.sleep(for: delay) } else { await Task.yield() }
    })
  }

  func scripted() -> FakeVoiceRpc {
    let rpc = FakeVoiceRpc()
    rpc.answer = { method, payload in
      switch method {
      case VoiceMethod.liveStart: return try WireCoding.decoder.decode(JSONValue.self, from: Data(Self.info.utf8))
      case VoiceMethod.liveSend:
        let input = try payload.decode(LiveSendInput.self)
        let last = input.messages.compactMap { if case let .audio(seq, _) = $0 { seq } else { nil } }.max()
        return .object(["nextSeq": .number(Double((last ?? -1) + 1))])
      default: return .object([:])
      }
    }
    return rpc
  }

  func frame(_ seq: Int) -> LiveUplink { .audio(seq: seq, pcm: Data(repeating: UInt8(seq % 256), count: 960)) }

  @Test(arguments: [true, false])
  func releasedVoiceLoginNeverRetriesCancelledSends(closing: Bool) async throws {
    let rpc = scripted()
    let answer = rpc.answer
    var attempts = 0
    rpc.answer = { method, payload in
      if method == VoiceMethod.liveSend {
        attempts += 1
        if attempts == 1 { throw CancellationError() }
      }
      return try answer(method, payload)
    }
    let channel = makeChannel(rpc)
    defer { channel.cancel() }
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-release")) { heard.append($0) }
    await settle { !rpc.streams.isEmpty }
    let stream = try #require(rpc.streams.first)
    stream.continuation.onTermination = { _ in Task { @MainActor in rpc.stopped = true } }
    if closing { channel.send(.close) }
    else { for seq in 0..<5 { channel.send(frame(seq)) } }
    await settle { rpc.stopped || attempts > 1 }
    #expect(attempts == 1)
    #expect(rpc.stopped)
    #expect(heard == (closing ? [] : [.ended(reason: LiveUnavailable.unreachable.rawValue)]))
  }

  @Test func losingALockedLoginEndsAQuietTurnWithoutWaitingForAudio() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    defer { channel.cancel() }
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "quiet-release")) { heard.append($0) }
    await settle { !rpc.streams.isEmpty }
    let stream = try #require(rpc.streams.first)
    rpc.rejectStream = true
    stream.continuation.finish(throwing: TransportError.closed)
    await settle { !heard.isEmpty }
    #expect(heard == [.ended(reason: LiveUnavailable.unreachable.rawValue)])
    #expect(rpc.sends.isEmpty)
  }

  @Test func cancelledStreamDuringHangupDoesNotAnnounceFailure() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    defer { channel.cancel() }
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "quiet-close")) { heard.append($0) }
    await settle { !rpc.streams.isEmpty }
    let stream = try #require(rpc.streams.first)
    rpc.holdSends = true
    channel.send(.close)
    await settle { !rpc.sends.isEmpty }
    stream.continuation.finish(throwing: CancellationError())
    for _ in 0..<20 { await Task.yield() }
    rpc.release()
    #expect(heard.isEmpty)
    #expect(rpc.sends == [[.close]])
  }

  @Test func startsThenListensOnTheSameSession() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    var heard: [LiveDownlink] = []
    let info = try await channel.open(LiveSessionRequest(turnId: "turn-7f3a2c10", locale: "en_US", surface: .carplay)) { heard.append($0) }
    #expect(info.sessionId == "live-1")
    #expect(rpc.calls.first?.method == VoiceMethod.liveStart)
    #expect(try rpc.calls.first?.payload.decode(LiveSessionRequest.self).turnId == "turn-7f3a2c10")
    await settle { !rpc.streams.isEmpty }
    #expect(try rpc.streams.first?.payload.decode(LiveSessionRef.self).sessionId == "live-1")

    rpc.streams[0].continuation.yield(try .from(LiveDownlink.speechStarted))
    rpc.streams[0].continuation.yield(try .from(LiveDownlink.audio(pcm: Data([1, 2]))))
    rpc.streams[0].continuation.yield(try .from(LiveDownlink.ended(reason: "spendLimit")))
    await settle { heard.count == 3 }
    #expect(heard == [.speechStarted, .audio(pcm: Data([1, 2])), .ended(reason: "spendLimit")])
    channel.send(frame(0))
    #expect(rpc.sends.isEmpty, "Nothing goes up after the session ended")
  }

  /// 1742: a start its caller gave up is not sent again, so it cannot reach
  /// the machine after a newer start and end that one's session.
  @Test func aCancelledStartStopsRetrying() async throws {
    let rpc = FakeVoiceRpc()
    rpc.answer = { _, _ in throw TransportError.closed }
    let channel = makeChannel(rpc)
    let start = Task { try await channel.open(LiveSessionRequest(turnId: "turn-7f3a2c10", locale: "en_US", surface: .watch)) { _ in } }
    await settle { rpc.calls.count >= 3 }
    start.cancel()
    _ = await start.result
    let sent = rpc.calls.count
    for _ in 0..<200 { await Task.yield() }
    #expect(rpc.calls.count == sent)
    #expect(sent >= 3, "It was retrying before the cancel")
  }

  @Test func audioGoesUpInBatchesOfFiveWithOneCallInFlight() async throws {
    let rpc = scripted()
    rpc.holdSends = true
    let channel = makeChannel(rpc)
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-batch01")) { _ in }
    for seq in 0..<4 { channel.send(frame(seq)) }
    await settle { false }
    #expect(rpc.sends.isEmpty, "Four frames wait for the fifth")
    channel.send(frame(4))
    await settle { rpc.sends.count == 1 }
    for seq in 5..<12 { channel.send(frame(seq)) }
    await settle { false }
    #expect(rpc.sends.count == 1, "One voice.liveSend in flight")
    rpc.holdSends = false
    rpc.release()
    await settle { rpc.sends.count == 2 }
    #expect(rpc.sends.map(\.count) == [5, 7], "The backlog goes in one call after a stall")
    #expect(rpc.sends.flatMap { $0 } == (0..<12).map(frame))
  }

  @Test func aShortBatchGoesUpAfterTheFlushDelay() async throws {
    let rpc = scripted()
    var timing = RpcLiveRelayChannel.Timing()
    timing.flushAfter = .milliseconds(1)
    let channel = RpcLiveRelayChannel(rpc: rpc, timing: timing, sleep: { _ in await Task.yield() })
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-flush01")) { _ in }
    channel.send(frame(0))
    await settle { rpc.sends.count == 1 }
    #expect(rpc.sends == [[frame(0)]])
  }

  @Test func anInterruptGoesUpAtOnceAheadOfQueuedAudio() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-barge01")) { _ in }
    channel.send(frame(0))
    channel.send(.interrupt)
    await settle { rpc.sends.count == 1 }
    #expect(rpc.sends[0] == [.interrupt, frame(0)])
  }

  @Test func anInterruptDoesNotWaitForASendInFlight() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-barge02")) { _ in }
    rpc.holdSends = true
    for seq in 0..<5 { channel.send(frame(seq)) }
    await settle { rpc.sends.count == 1 }
    channel.send(.interrupt)
    await settle { rpc.sends.count == 2 }
    #expect(rpc.sends.count == 2 && rpc.sends[1] == [.interrupt], "on its own call, with the audio still in flight")
    rpc.holdSends = false
    rpc.release()
  }

  @Test func aFailedSendGoesAgainFromTheSameSeq() async throws {
    let rpc = scripted()
    let normal = rpc.answer
    var failures = 1
    rpc.answer = { method, payload in
      if method == VoiceMethod.liveSend, failures > 0 { failures -= 1; throw TransportError.closed }
      return try normal(method, payload)
    }
    let channel = makeChannel(rpc)
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-retry01")) { _ in }
    for seq in 0..<5 { channel.send(frame(seq)) }
    await settle { rpc.sends.count == 2 }
    #expect(rpc.sends[0] == rpc.sends[1], "The same batch again; the machine drops seqs it has")
    channel.send(.interrupt)
    await settle { rpc.sends.count == 3 }
    #expect(rpc.sends[2] == [.interrupt], "Confirmed frames are not sent a third time")
  }

  @Test func sendsFailingPastTheGraceWindowEndTheTurn() async throws {
    let rpc = scripted()
    let normal = rpc.answer
    rpc.answer = { method, payload in
      if method == VoiceMethod.liveSend { throw TransportError.closed }
      return try normal(method, payload)
    }
    let channel = makeChannel(rpc, grace: .zero)
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-down001")) { heard.append($0) }
    channel.send(.interrupt)
    await settle { !heard.isEmpty }
    #expect(heard == [.ended(reason: LiveUnavailable.unreachable.rawValue)])
  }

  @Test func aDroppedStreamIsFollowedAgainOnTheSameSession() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-drop001")) { heard.append($0) }
    await settle { rpc.streams.count == 1 }
    rpc.streams[0].continuation.finish(throwing: TransportError.closed)
    await settle { rpc.streams.count == 2 }
    #expect(try rpc.streams[1].payload.decode(LiveSessionRef.self).sessionId == "live-1")
    rpc.streams[1].continuation.yield(try .from(LiveDownlink.heard(text: "Is the release green?")))
    await settle { heard.count == 1 }
    #expect(heard == [.heard(text: "Is the release green?")])
  }

  @Test func aStreamGonePastTheGraceWindowEndsTheTurn() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc, grace: .zero)
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-grace01")) { heard.append($0) }
    await settle { rpc.streams.count == 1 }
    rpc.streams[0].continuation.finish(throwing: TransportError.closed)
    await settle { !heard.isEmpty }
    #expect(heard == [.ended(reason: LiveUnavailable.unreachable.rawValue)])
  }

  @Test func aRefusedStartFallsBackWithItsReason() async throws {
    let rpc = FakeVoiceRpc()
    let raw = try WireCoding.decoder.decode(JSONValue.self, from: Data(#"{"_tag":"VoiceConverseError","reason":"monthly-cap","message":"This month's GPT-Live limit is used up.","fallback":"builtin"}"#.utf8))
    rpc.answer = { _, _ in throw ServerError.from(causes: [.fail(raw)]) }
    let channel = makeChannel(rpc)
    await #expect(throws: LiveUnavailable.spendLimit) {
      _ = try await channel.open(LiveSessionRequest(turnId: "turn-cap0001")) { _ in }
    }
    #expect(rpc.streams.isEmpty)
  }

  @Test func aLostSessionOnSendEndsTheTurn() async throws {
    let rpc = scripted()
    let normal = rpc.answer
    let raw = try WireCoding.decoder.decode(JSONValue.self, from: Data(#"{"_tag":"VoiceConverseError","reason":"not-found","message":"No such session."}"#.utf8))
    rpc.answer = { method, payload in
      if method == VoiceMethod.liveSend { throw ServerError.from(causes: [.fail(raw)]) }
      return try normal(method, payload)
    }
    let channel = makeChannel(rpc)
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-gone001")) { heard.append($0) }
    channel.send(.interrupt)
    await settle { !heard.isEmpty }
    #expect(heard == [.ended(reason: LiveUnavailable.unreachable.rawValue)])
  }

  @Test func closeIsTheLastThingSent() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-close01")) { _ in }
    channel.send(frame(0))
    channel.send(.close)
    await settle { rpc.sends.count == 1 }
    #expect(rpc.sends[0] == [frame(0), .close])
    channel.send(frame(1))
    await settle { false }
    #expect(rpc.sends.count == 1)
  }

  @Test func theTransportSpeaksThroughTheChannel() async throws {
    let rpc = scripted()
    let transport = RelayLiveTransport(channel: makeChannel(rpc))
    var events: [LiveEvent] = []
    transport.onEvent = { events.append($0) }
    _ = try await transport.start(LiveSessionRequest(turnId: "turn-whole01"))
    for _ in 0..<5 { transport.send(Data(repeating: 0, count: 960)) }
    await settle { rpc.sends.count == 1 }
    #expect(rpc.sends[0].count == 5)
    await settle { rpc.streams.count == 1 }
    rpc.streams[0].continuation.yield(try .from(LiveDownlink.ended(reason: "sessionLimit")))
    await settle { !events.isEmpty }
    #expect(events == [.ended(.sessionLimit)])
  }

  @Test func statusComesFromTheMachine() async throws {
    let rpc = FakeVoiceRpc()
    rpc.answer = { method, _ in
      #expect(method == VoiceMethod.status)
      return .object(["liveKeySaved": .bool(true), "liveAvailable": .bool(true), "monthlySpentUsd": .number(1.25), "monthlyCapUsd": .number(10), "sessionLimitMinutes": .number(20), "lockedPhoneVoice": .bool(true), "percy": .string("ready")])
    }
    let status = await RpcVoiceStatusSource(rpc: rpc).voiceStatus()
    #expect(status?.gptLiveReady == true && status?.lockedPhoneReady == true)
    rpc.answer = { _, _ in throw ServerError(kind: .other(tag: "RpcMethodNotFound"), message: "No such method.") }
    #expect(await RpcVoiceStatusSource(rpc: rpc).voiceStatus() == .unavailable, "A machine without the call says no")
    #expect(await RpcVoiceStatusSource(rpc: rpc).voiceAnswer() == .failed, "A failed call is not the machine's answer")
    rpc.answer = { _, _ in throw TransportError.closed }
    #expect(await RpcVoiceStatusSource(rpc: rpc).voiceStatus() == nil, "An unreachable machine says nothing")
  }

  @Test func aMomentOfflineKeepsTheOwnersSettings() async {
    let settings = VoiceSettings(defaults: UserDefaults(suiteName: "voice-offline-\(UUID().uuidString)")!)
    let rpc = FakeVoiceRpc()
    rpc.answer = { _, _ in try .from(VoiceStatus(liveKeySaved: true, liveAvailable: true, monthlyCapUsd: 10, sessionLimitMinutes: 20, lockedPhoneVoice: true)) }
    await settings.refresh(from: RpcVoiceStatusSource(rpc: rpc))
    settings.worksWhenLocked = true
    rpc.answer = { _, _ in throw TransportError.timedOut }
    await settings.refresh(from: RpcVoiceStatusSource(rpc: rpc))
    #expect(settings.worksWhenLocked)
    #expect(settings.lockedPhoneReady)
  }

  /// 1795 AC-02: a machine that refuses `voice.status` (an older app, a
  /// refused login) never turns Talk while locked off.
  @Test func aRefusedStatusCallKeepsTalkWhileLocked() async {
    let settings = VoiceSettings(defaults: UserDefaults(suiteName: "voice-refused-\(UUID().uuidString)")!)
    let rpc = FakeVoiceRpc()
    rpc.answer = { _, _ in try .from(VoiceStatus(liveKeySaved: true, liveAvailable: true, lockedPhoneVoice: true)) }
    await settings.refresh(from: RpcVoiceStatusSource(rpc: rpc))
    settings.worksWhenLocked = true
    rpc.answer = { _, _ in throw ServerError(kind: .other(tag: "RpcMethodNotFound"), message: "No such method.") }
    await settings.refresh(from: RpcVoiceStatusSource(rpc: rpc))
    #expect(settings.worksWhenLocked)
    #expect(settings.status == .unavailable)
  }

  @Test func theSwitchTurnedOffMidCallEndsTheTurnAsLockedOff() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-switch1")) { heard.append($0) }
    await settle { rpc.streams.count == 1 }
    rpc.streams[0].continuation.finish(throwing: ServerError(kind: .authorization(requiredScope: nil), message: VoiceLockedPhone.switchedOffNotice))
    await settle { !heard.isEmpty }
    #expect(heard == [.ended(reason: LiveUnavailable.lockedOff.rawValue)])
  }

  @Test func aRefusedLoginEndsTheTurnAsNeedsUnlock() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-removed")) { heard.append($0) }
    await settle { rpc.streams.count == 1 }
    rpc.streams[0].continuation.finish(throwing: ServerError(kind: .authorization(requiredScope: "voice:converse"), message: "No."))
    await settle { !heard.isEmpty }
    #expect(heard == [.ended(reason: LiveUnavailable.needsUnlock.rawValue)])
  }

  @Test func noLoginAtStartNeedsUnlocking() async {
    let rpc = FakeVoiceRpc()
    rpc.answer = { _, _ in throw TransportError.needsRepair }
    await #expect(throws: LiveUnavailable.needsUnlock) {
      _ = try await makeChannel(rpc).open(LiveSessionRequest(turnId: "turn-nologin")) { _ in }
    }
    rpc.answer = { _, _ in throw ServerError(kind: .authorization(requiredScope: nil), message: VoiceLockedPhone.switchedOffNotice) }
    await #expect(throws: LiveUnavailable.lockedOff) {
      _ = try await makeChannel(rpc).open(LiveSessionRequest(turnId: "turn-swoff01")) { _ in }
    }
  }

  @Test func limitReasonsReadInEitherSpelling() {
    #expect(LiveUnavailable.ended("timeLimit") == .sessionLimit)
    #expect(LiveUnavailable.ended("sessionLimit") == .sessionLimit)
    #expect(LiveUnavailable.ended("spendLimit") == .spendLimit)
    #expect(LiveUnavailable.ended("monthly-cap") == .spendLimit)
    #expect(LiveUnavailable.ended(nil) == nil)
    #expect(LiveUnavailable.ended("phone") == nil)
    #expect(LiveUnavailable.ended("upstream") == .unreachable)
    #expect(VoiceEngineResolver.endNotice(for: .spendLimit) == "You reached this month's GPT-Live limit.")
    #expect(VoiceEngineResolver.endNotice(for: .lockedOff) == VoiceLockedPhone.switchedOffNotice)
  }

  /// A removed phone: the reconnect is refused at the upgrade.
  @Test func aRefusedReconnectEndsTheTurnAsNeedsUnlock() async throws {
    let rpc = scripted()
    let channel = makeChannel(rpc)
    var heard: [LiveDownlink] = []
    _ = try await channel.open(LiveSessionRequest(turnId: "turn-gone0002")) { heard.append($0) }
    await settle { rpc.streams.count == 1 }
    rpc.streams[0].continuation.finish(throwing: TransportError.closed)
    await settle { rpc.streams.count == 2 }
    rpc.streams[1].continuation.finish(throwing: TransportError.needsRepair)
    await settle { !heard.isEmpty }
    #expect(heard == [.ended(reason: LiveUnavailable.needsUnlock.rawValue)])
  }
}
