import Foundation
import Testing
import SWCWire

/// A machine on 1.1 records who answered a card as `answeredBy` on the
/// `runtime-request.updated` payload and on the card's turn item. The field is
/// optional and this build does not read it, so these decoders must keep
/// accepting payloads that carry it, including shapes a later version adds.
@Suite("Card answer provenance decoding")
struct CardAnswerProvenanceDecodeTests {
  struct File: Decodable {
    var events: [ThreadStreamItem]
    var turnItems: [TurnItem]
  }

  static let fixture = "cardAnswerProvenance.json"

  func raw() throws -> [String: JSONValue] {
    try #require(try Fixture.json(Self.fixture).objectValue)
  }

  @Test func fixtureCarriesTheField() throws {
    // Guard the fixture itself: every card in it but the last turn item carries answeredBy.
    let raw = try raw()
    let events = try #require(raw["events"]?.arrayValue)
    let payloads = events.compactMap { $0["event"]?["payload"] }
    #expect(payloads.count == 8)
    #expect(payloads.allSatisfy { $0["answeredBy"] != nil || $0["questionAnswer"]?["answeredBy"] != nil })
    let items = try #require(raw["turnItems"]?.arrayValue)
    #expect(items.map { $0["answeredBy"] != nil || $0["questionAnswer"]?["answeredBy"] != nil } == [true, true, false])
  }

  @Test func runtimeRequestUpdatedDecodesWithAnsweredBy() throws {
    let file = try Fixture.decode(File.self, Self.fixture)
    #expect(file.events.count == 9)
    #expect(file.events.last == .synchronized)
    #expect(file.events.compactMap(\.sequence) == Array(300...307))

    var requests: [String: RuntimeRequest] = [:]
    for item in file.events {
      guard case let .event(_, event) = item, event.type == "runtime-request.updated" else { continue }
      guard case let .runtimeRequest(request) = event.payload else {
        Issue.record("runtime-request.updated \(event.id) did not decode as a typed request")
        continue
      }
      requests[request.id] = request
    }
    #expect(Set(requests.keys) == ["req_cmd", "req_ask", "req_auto", "req_future"])

    // Person, through an approved Connect device.
    let person = try #require(requests["req_cmd"])
    #expect(person.kind == .command)
    #expect(person.status == .resolved)
    #expect(person.decision == .accept)
    #expect(person.responseCapability == .live(providerSessionId: "ps_1"))
    #expect(!person.isPending)

    // Code, an agent on another machine: the answers still decode.
    let code = try #require(requests["req_ask"])
    #expect(code.answers?["q1"]?.stringValue == "Postgres")
    #expect(code.status == .resolved)

    // System, the app's own Full access responder.
    let system = try #require(requests["req_auto"])
    #expect(system.decision == .accept)
    #expect(system.resolvedAt == WireCoding.parseDate("2026-11-20T06:14:41.000Z"))

    // A presence, route and member this build has never seen must not fail the event.
    let future = try #require(requests["req_future"])
    #expect(future.status.rawValue == "cancelled")
    #expect(future.decision == .decline)
    #expect(future.responseCapability == .notResumable(reason: "Session ended"))
  }

  @Test func turnItemUpdatedDecodesWithAnsweredBy() throws {
    let file = try Fixture.decode(File.self, Self.fixture)
    var items: [String: TurnItem] = [:]
    for item in file.events {
      guard case let .event(_, event) = item, event.type == "turn-item.updated" else { continue }
      guard case let .turnItem(turnItem) = event.payload else {
        Issue.record("turn-item.updated \(event.id) did not decode as a typed item")
        continue
      }
      items[turnItem.id] = turnItem
    }

    let approvalItem = try #require(items["ti_prov_approval"])
    #expect(!approvalItem.isUnknown)
    guard case let .approvalRequest(approval) = approvalItem.content else {
      Issue.record("Expected an approval request, got \(approvalItem.type)")
      return
    }
    #expect(approval.requestId == "req_auto")
    #expect(approval.requestKind.rawValue == "file_change")
    #expect(approval.prompt == "Write src/auth.ts?")
    #expect(approvalItem.status == .completed)

    let questionItem = try #require(items["ti_prov_question"])
    guard case let .userInputRequest(question) = questionItem.content else {
      Issue.record("Expected a question, got \(questionItem.type)")
      return
    }
    #expect(question.requestId == "req_ask")
    #expect(question.isAnswered)
    // The recorded answer is kept raw, so its answeredBy survives for a later reader.
    #expect(question.questionAnswer?["answers"]?["q1"]?.stringValue == "Postgres")
    #expect(question.questionAnswer?["answeredBy"]?["presence"]?.stringValue == "code")
    #expect(question.questionAnswer?["answeredBy"]?["threadId"]?.stringValue == "thr_coord")

    // A saved secret card and an allowed access card carry answeredBy too.
    let secretItem = try #require(items["ti_prov_secret"])
    #expect(!secretItem.isUnknown)
    guard case let .secretRequest(secret) = secretItem.content else {
      Issue.record("Expected a secret request, got \(secretItem.type)")
      return
    }
    #expect(secret.label == "GitHub token")
    #expect(secret.secretStatus.rawValue == "saved")

    let accessItem = try #require(items["ti_prov_access"])
    #expect(!accessItem.isUnknown)
    guard case let .accessRequest(access) = accessItem.content else {
      Issue.record("Expected an access request, got \(accessItem.type)")
      return
    }
    #expect(access.accessStatus.rawValue == "allowed")
    #expect(access.accessScope == .thread)
    #expect(access.subjects.map(\.key) == ["app:notes"])
  }

  @Test func projectionTurnItemsDecodeWithAndWithoutAnsweredBy() throws {
    let raw = try #require(try raw()["turnItems"]?.arrayValue)
    let items = try Fixture.decode(File.self, Self.fixture).turnItems
    #expect(items.map(\.id) == ["ti_prov_own_app", "ti_prov_phone", "ti_prov_before"])
    #expect(items.allSatisfy { !$0.isUnknown })

    guard case let .approvalRequest(ownApp) = items[0].content else {
      Issue.record("Expected an approval request, got \(items[0].type)")
      return
    }
    #expect(ownApp.options?.map(\.decision) == [.accept, .decline])

    guard case let .userInputRequest(phone) = items[1].content else {
      Issue.record("Expected a question, got \(items[1].type)")
      return
    }
    #expect(phone.isAnswered)
    #expect(phone.questionAnswer?["answeredBy"]?["route"]?.stringValue == "phone")

    // A card from before 1.1 carries no answeredBy and decodes the same way.
    guard case let .approvalRequest(before) = items[2].content else {
      Issue.record("Expected an approval request, got \(items[2].type)")
      return
    }
    #expect(before.requestId == "req_before")
    #expect(before.options == nil)

    // Re-encoding keeps every member this build models; only answeredBy on the
    // approval item is dropped, since nothing here reads it.
    for (item, json) in zip(items, raw) {
      var expected = try #require(stripNulls(json).objectValue)
      if case .approvalRequest = item.content { expected["answeredBy"] = nil }
      #expect(stripNulls(try encodeToJSON(item)) == .object(expected), "Round trip of \(item.id)")
    }
  }
}
