import Foundation
import Testing
@testable import SWCWire

@Suite("Fast wire parsing")
struct FastWireTests {
  @Test func iso8601ParserMatchesFoundationAcrossFormats() throws {
    let samples = [
      "2026-12-03T18:45:12.345Z",
      "2026-12-03T18:45:12Z",
      "2026-12-03T18:45:12.5Z",
      "2026-12-03T18:45:12.50Z",
      "2026-12-03T18:45:12.123456Z",
      "2024-02-29T23:59:59.999Z",
      "2026-01-01T00:00:00.000Z",
      "2026-06-15T10:30:00+02:00",
      "2026-06-15T10:30:00-05:30",
      "1970-01-01T00:00:00Z",
    ]
    let withFrac = ISO8601DateFormatter()
    withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let noFrac = ISO8601DateFormatter()
    noFrac.formatOptions = [.withInternetDateTime]

    for sample in samples {
      let parsed = try #require(WireCoding.parseDate(sample), "Failed to parse \(sample)")
      let expected = try #require(withFrac.date(from: sample) ?? noFrac.date(from: sample))
      #expect(abs(parsed.timeIntervalSinceReferenceDate - expected.timeIntervalSinceReferenceDate) < 0.0005, "Mismatch on \(sample)")
    }
  }

  @Test func iso8601ParserRejectsMalformedDates() {
    let invalid = [
      "",
      "not-a-date",
      "2026-13-01T00:00:00Z",
      "2026-00-01T00:00:00Z",
      "2026-12-03T25:00:00Z",
      "2026-12-03T12:60:00Z",
      "2026-12-03T12:00:00",
    ]
    for sample in invalid {
      #expect(WireCoding.parseDate(sample) == nil, "Should reject \(sample)")
    }
  }

  @Test func iso8601FormatterRoundTripsMillisecondPrecision() throws {
    let date = try #require(WireCoding.parseDate("2026-12-03T18:45:12.047Z"))
    let formatted = WireCoding.formatDate(date)
    #expect(formatted == "2026-12-03T18:45:12.047Z")
    let reparsed = try #require(WireCoding.parseDate(formatted))
    #expect(abs(reparsed.timeIntervalSince1970 - date.timeIntervalSince1970) < 0.001)
  }

  @Test func rpcFrameScannerExtractsRawChunkValuesWithoutJSONValueRoundTrip() throws {
    let raw = #"{"_tag":"Chunk","requestId":"7","values":[{"type":"snapshot","sequence":42,"text":"hello \"world\" \\ [nested]"},{"type":"event","nested":{"a":[1,2,3]}}]}"#
    let frames = try RpcDecodedServerFrame.decode(from: Data(raw.utf8))
    #expect(frames.count == 1)
    guard case let .rawChunk(requestId, rawValues) = frames[0] else {
      Issue.record("Expected rawChunk")
      return
    }
    #expect(requestId == 7)
    #expect(rawValues.count == 2)
    let first = try WireCoding.decoder.decode(JSONValue.self, from: rawValues[0])
    #expect(first["type"]?.stringValue == "snapshot")
    #expect(first["sequence"]?.intValue == 42)
    #expect(first["text"]?.stringValue == #"hello "world" \ [nested]"#)
    let second = try WireCoding.decoder.decode(JSONValue.self, from: rawValues[1])
    #expect(second["type"]?.stringValue == "event")
  }

  @Test func rpcFrameScannerHandlesBatchedFramesAndNonChunkFrames() throws {
    let raw = #"[{"_tag":"Pong"},{"_tag":"Chunk","requestId":"9","values":[{"k":1}]},{"_tag":"Exit","requestId":"9","exit":{"_tag":"Success","value":null}}]"#
    let frames = try RpcDecodedServerFrame.decode(from: Data(raw.utf8))
    #expect(frames.count == 3)
    if case .message(.pong) = frames[0] {} else { Issue.record("Expected pong") }
    if case let .rawChunk(requestId, rawValues) = frames[1] {
      #expect(requestId == 9)
      #expect(rawValues.count == 1)
    } else {
      Issue.record("Expected rawChunk")
    }
    if case let .message(.exit(requestId, .success)) = frames[2] {
      #expect(requestId == 9)
    } else {
      Issue.record("Expected exit")
    }
  }
}
