import Foundation
import Testing
import SWCWire

/// The voice messages (1690 D-08) against the fixture the server's
/// `packages/contracts/src/voice.ts` exports too.
@Suite("Voice wire")
struct VoiceWireTests {
  struct File: Decodable {
    var open: LiveSessionRequest
    var opened: LiveSessionInfo
    var refusals: [LiveUnavailable]
    var uplink: [LiveUplink]
    var downlink: [LiveDownlink]
    var status: [VoiceStatus]
  }

  static let fixture = "voice.json"

  @Test func sessionOpenAndRefusalsDecode() throws {
    let file = try Fixture.decode(File.self, Self.fixture)
    #expect(file.open == LiveSessionRequest(turnId: "turn-7f3a", locale: "en-US"))
    #expect(file.opened == LiveSessionInfo(sessionId: "live-01", secondsLeft: 900))
    #expect(file.refusals == [.notSetUp, .unreachable, .spendLimit, .sessionLimit, .unsupported])
  }

  @Test func uplinkDecodesWithLittleEndianPCM() throws {
    let file = try Fixture.decode(File.self, Self.fixture)
    #expect(file.uplink == [.audio(seq: 0, pcm: Data([0, 0, 1, 0, 0xFF, 0xFF])), .interrupt, .close])
  }

  @Test func downlinkDecodes() throws {
    let file = try Fixture.decode(File.self, Self.fixture)
    #expect(file.downlink == [
      .audio(pcm: Data([0x34, 0x12, 0xCB, 0xCD])),
      .speechStarted,
      .heard(text: "what needs me"),
      .ended(reason: "spendLimit"),
      .ended(reason: nil),
      .ended(reason: nil),
    ])
  }

  @Test func statusIsForwardCompatible() throws {
    let file = try Fixture.decode(File.self, Self.fixture)
    #expect(file.status[0] == VoiceStatus(gptLiveReady: true, lockedPhoneReady: true, spend: VoiceSpend(usedCents: 412, limitCents: 2000)))
    #expect(file.status[1] == VoiceStatus(gptLiveReady: false, gptLiveProblem: .notSetUp, lockedPhoneReady: false))
    #expect(file.status[2].gptLiveProblem == .unsupported, "An unknown problem reads as unsupported")
    #expect(file.status[2].lockedPhoneReady)
    #expect(file.status[3] == VoiceStatus(gptLiveReady: false, lockedPhoneReady: false), "An empty status is not ready")
  }

  @Test func messagesEncodeAsTheFixtureDoes() throws {
    let raw = try #require(try Fixture.json(Self.fixture).objectValue)
    let file = try Fixture.decode(File.self, Self.fixture)
    let uplink = try WireCoding.decoder.decode(JSONValue.self, from: WireCoding.encoder.encode(file.uplink))
    #expect(uplink == raw["uplink"])
    let downlink = try WireCoding.decoder.decode(JSONValue.self, from: WireCoding.encoder.encode(Array(file.downlink.prefix(5))))
    #expect(downlink.arrayValue == raw["downlink"]?.arrayValue.map { Array($0.prefix(5)) })
  }

  @Test func anUnknownMessageIsAnError() {
    #expect(throws: DecodingError.self) { try WireCoding.decoder.decode(LiveDownlink.self, from: Data(#"{"type":"video"}"#.utf8)) }
    #expect(throws: DecodingError.self) { try WireCoding.decoder.decode(LiveUplink.self, from: Data(#"{"type":"audio","seq":1,"pcm":"%%"}"#.utf8)) }
  }
}
