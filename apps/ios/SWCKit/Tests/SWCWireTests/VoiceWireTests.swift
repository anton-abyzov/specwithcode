import Foundation
import Testing
import SWCWire

/// The voice messages (1690 D-08) against the fixtures the server exports
/// from `packages/contracts/src/voice.fixtures/`, copied here as
/// `Fixtures/voice.<name>.json` byte for byte.
@Suite("Voice wire")
struct VoiceWireTests {
  static let names = [
    "ask.request", "ask.result", "downlink.audio", "downlink.ended", "downlink.ended.spend-limit",
    "downlink.ended.locked-phone-off", "downlink.heard", "downlink.speech-started", "live-end.request", "live-end.result",
    "live-end.result.locked-phone-off",
    "live-send.request", "live-send.result", "live-start.error.monthly-cap", "live-start.error.no-live-key",
    "live-start.request", "live-start.result", "live-stream.request", "reply.request", "reply.result",
    "status.result", "uplink.audio", "uplink.close", "uplink.interrupt",
    "live-start.request.voice", "live-start.result.voice", "status.result.voices", "downlink.voice",
    "status.result.transcribe", "transcribe.request", "transcribe.result", "transcribe.error.unavailable",
  ]

  func decode<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
    try Fixture.decode(T.self, "voice.\(name).json")
  }

  /// Encodes `value` and compares it with the fixture as JSON values.
  func roundTrips<T: Codable>(_ type: T.Type, _ name: String) throws -> Bool {
    let value = try decode(T.self, name)
    let encoded = try WireCoding.decoder.decode(JSONValue.self, from: WireCoding.encoder.encode(value))
    return encoded == (try Fixture.json("voice.\(name).json"))
  }

  @Test func everyServerFixtureIsHere() throws {
    for name in Self.names { _ = try Fixture.data("voice.\(name).json") }
    #expect(Self.names.count == 32)
  }

  @Test func uplinkDecodesAndEncodesUnchanged() throws {
    guard case let .audio(seq, pcm) = try decode(LiveUplink.self, "uplink.audio") else { Issue.record("not audio"); return }
    #expect(seq == 0)
    #expect(pcm.count == 960, "One 20 ms frame: 480 samples")
    #expect(try decode(LiveUplink.self, "uplink.interrupt") == .interrupt)
    #expect(try decode(LiveUplink.self, "uplink.close") == .close)
    for name in ["uplink.audio", "uplink.interrupt", "uplink.close"] {
      #expect(try roundTrips(LiveUplink.self, name), "\(name) encodes differently")
    }
  }

  @Test func downlinkDecodesAndEncodesUnchanged() throws {
    guard case let .audio(pcm) = try decode(LiveDownlink.self, "downlink.audio") else { Issue.record("not audio"); return }
    #expect(pcm.count == 4_800, "One 100 ms piece")
    #expect(try decode(LiveDownlink.self, "downlink.speech-started") == .speechStarted)
    #expect(try decode(LiveDownlink.self, "downlink.heard") == .heard(text: "Is the release green?"))
    #expect(try decode(LiveDownlink.self, "downlink.ended") == .ended(reason: nil))
    #expect(try decode(LiveDownlink.self, "downlink.ended.spend-limit") == .ended(reason: "spendLimit"))
    #expect(try decode(LiveDownlink.self, "downlink.voice") == .voice(id: "gpt:marin"))
    for name in ["downlink.audio", "downlink.speech-started", "downlink.heard", "downlink.voice", "downlink.ended", "downlink.ended.spend-limit"] {
      #expect(try roundTrips(LiveDownlink.self, name), "\(name) encodes differently")
    }
  }

  @Test func liveCallsDecode() throws {
    #expect(try decode(LiveSessionRequest.self, "live-start.request") == LiveSessionRequest(turnId: "turn-7f3a2c10", locale: "en_US", surface: .carplay))
    #expect(try roundTrips(LiveSessionRequest.self, "live-start.request"))
    let info = try decode(LiveSessionInfo.self, "live-start.result")
    #expect(info.sessionId == "live_session_example")
    #expect(info.secondsLeft == 1200)
    #expect(info.nextSeq == 0)
    #expect(info.monthlyCapUsd == 10)
    #expect(try decode(LiveSessionRef.self, "live-stream.request").sessionId == "live_session_example")
    #expect(try decode(LiveSessionRef.self, "live-end.request").sessionId == "live_session_example")
    let send = try decode(LiveSendInput.self, "live-send.request")
    #expect(send.messages.count == 3)
    #expect(send.messages.last == .interrupt)
    #expect(try roundTrips(LiveSendInput.self, "live-send.request"))
    #expect(try decode(LiveSendResult.self, "live-send.result").nextSeq == 2)
    let end = try decode(LiveEndResult.self, "live-end.result")
    #expect(end.endedBy == "session-limit" && end.spentUsd == 0.05)
  }

  /// Persi's live voice (1705): the phone sends its choice and reads the computer's list.
  @Test func liveVoicesTravelBothWays() throws {
    let request = try decode(LiveSessionRequest.self, "live-start.request.voice")
    #expect(request == LiveSessionRequest(turnId: "turn-7f3a2c11", locale: "en_US", surface: .watch, voice: "elevenlabs:EXAVITQu4vr4xnSDxMaL"))
    #expect(try roundTrips(LiveSessionRequest.self, "live-start.request.voice"))
    // No voice chosen: nothing extra is sent to an older computer.
    #expect(try roundTrips(LiveSessionRequest.self, "live-start.request"))
    #expect(try decode(LiveSessionInfo.self, "live-start.result.voice").voice == "elevenlabs:EXAVITQu4vr4xnSDxMaL")
    #expect(try decode(LiveSessionInfo.self, "live-start.result").voice == nil)
    let status = try decode(VoiceStatus.self, "status.result.voices")
    #expect(status.voices?.map(\.id) == ["gpt:marin", "gpt:cedar", "elevenlabs:EXAVITQu4vr4xnSDxMaL"])
    #expect(status.voices?.last?.provider == .elevenLabs)
    #expect(status.voices?.first?.description == "Warm and natural. The default.")
    #expect(try decode(VoiceStatus.self, "status.result").voices == nil)
  }

  /// Scribe on the computer (1886): one utterance up, its words back, and
  /// a status flag an older computer leaves out.
  @Test func transcriptionRoundTrips() throws {
    let request = try decode(VoiceTranscribeRequest.self, "transcribe.request")
    #expect(request.pcm.count == VoiceTranscribeRequest.minBytes)
    #expect(request.language == "en_US")
    #expect(try roundTrips(VoiceTranscribeRequest.self, "transcribe.request"))
    #expect(try decode(VoiceTranscribeResult.self, "transcribe.result") == VoiceTranscribeResult(text: "Is the release green?", language: "en"))
    #expect(try roundTrips(VoiceTranscribeResult.self, "transcribe.result"))
    #expect(try decode(VoiceStatus.self, "status.result.transcribe").transcribeAvailable == true)
    #expect(try roundTrips(VoiceStatus.self, "status.result.transcribe"))
    #expect(try decode(VoiceStatus.self, "status.result").transcribeAvailable == nil)
    #expect(try roundTrips(VoiceStatus.self, "status.result"))
  }

  @Test func anUnknownVoiceProviderStillDecodes() throws {
    let json = Data(#"{"id":"future:x","name":"X","provider":"someday"}"#.utf8)
    #expect(try JSONDecoder().decode(LiveVoice.self, from: json).provider == .gptLive)
  }

  /// Turning locked-phone voice off ends voice-only sessions as `notSetUp`;
  /// `voice.liveEnd` says `locked-phone-off`.
  @Test func theLockedPhoneSwitchEndsWithNotSetUp() throws {
    #expect(try decode(LiveDownlink.self, "downlink.ended.locked-phone-off") == .ended(reason: "notSetUp"))
    #expect(try roundTrips(LiveDownlink.self, "downlink.ended.locked-phone-off"))
    #expect(LiveUnavailable.ended("notSetUp") == .notSetUp)
    #expect(try decode(LiveEndResult.self, "live-end.result.locked-phone-off").endedBy == "locked-phone-off")
  }

  @Test func refusalsDecodeWithTheirFallback() throws {
    let cap = try decode(VoiceConverseError.self, "live-start.error.monthly-cap")
    #expect(cap.reason == "monthly-cap" && cap.fallback == "builtin")
    #expect(cap.unavailable == .spendLimit)
    #expect(cap.message.contains("Persi"))
    let key = try decode(VoiceConverseError.self, "live-start.error.no-live-key")
    #expect(key.unavailable == .notSetUp)

    // As it arrives inside a failed call.
    let raw = try Fixture.json("voice.live-start.error.no-live-key.json")
    let server = ServerError.from(causes: [.fail(raw)])
    #expect(VoiceConverseError(server) == key)
  }

  @Test func statusDrivesTheSettings() throws {
    let status = try decode(VoiceStatus.self, "status.result")
    #expect(status.gptLiveReady && status.lockedPhoneReady)
    #expect(status.percy == "ready")
    #expect(status.spend?.label == "$1.25 of $10.00 this month")
    #expect(status.gptLiveProblem == nil)
    #expect(VoiceStatus(liveKeySaved: false, liveAvailable: false, lockedPhoneVoice: false).gptLiveProblem == .notSetUp)
    #expect(VoiceStatus(liveKeySaved: true, liveAvailable: false, monthlySpentUsd: 10, monthlyCapUsd: 10, lockedPhoneVoice: false).gptLiveProblem == .spendLimit)
  }

  @Test func builtInCallsDecode() throws {
    let ask = try decode(VoiceAskInput.self, "ask.request")
    #expect(ask == VoiceAskInput(utteranceId: "utt-7f3a2c10", text: "What needs me?", surface: .carplay, language: "en-US"))
    #expect(try decode(VoiceAskResult.self, "ask.result").delivery == "started")
    #expect(try decode(VoiceReplyInput.self, "reply.request").waitMs == 20_000)
    let reply = try decode(VoiceReplyResult.self, "reply.result")
    #expect(reply.state == "done" && reply.spoken == "Yes. The release build passed." && !reply.more)
  }

  @Test func theSwitchedOffRefusalIsRecognised() {
    let error = ServerError(kind: .authorization(requiredScope: nil), message: "Locked-phone voice is turned off on this machine. Unlock your phone to talk to Persi.")
    #expect(VoiceLockedPhone.isSwitchedOff(error))
    #expect(!VoiceLockedPhone.isSwitchedOff(ServerError(kind: .authorization(requiredScope: "orchestration:operate"), message: "No.")))
  }

  @Test func anUnknownMessageIsAnError() {
    #expect(throws: DecodingError.self) { try WireCoding.decoder.decode(LiveDownlink.self, from: Data(#"{"video":{}}"#.utf8)) }
    #expect(throws: DecodingError.self) { try WireCoding.decoder.decode(LiveUplink.self, from: Data(#"{"audio":{"seq":1,"pcm":"%%"}}"#.utf8)) }
    #expect(throws: DecodingError.self) { try WireCoding.decoder.decode(LiveUplink.self, from: Data(#"{"close":{},"interrupt":{}}"#.utf8)) }
  }
}
