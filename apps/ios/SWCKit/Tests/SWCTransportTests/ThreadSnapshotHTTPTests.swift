import Foundation
import Synchronization
import Testing
@testable import SWCTransport
import SWCWire

@Suite("Bounded thread snapshot HTTP")
struct ThreadSnapshotHTTPTests {
  let base = URL(string: "http://127.0.0.1:8431/")!
  let auth = ConnectDevicesCredential.bearer("test-token")

  private static let minimalSnapshotJSON = #"""
  {
    "snapshotSequence": 15,
    "historyCursor": "cursor-1",
    "hasMoreHistory": true,
    "projection": {
      "thread": {
        "id": "t-1",
        "projectId": "p-1",
        "title": "Fast Open",
        "providerInstanceId": "prov-1",
        "modelSelection": { "provider": "claude", "model": "claude-sonnet-4-6" },
        "runtimeMode": "full-access",
        "interactionMode": "default",
        "lineage": {
          "parentThreadId": null,
          "relationshipToParent": null,
          "rootThreadId": "t-1"
        },
        "createdAt": "2026-12-03T10:00:00.000Z",
        "updatedAt": "2026-12-03T10:00:00.000Z"
      },
      "runs": [],
      "attempts": [],
      "nodes": [],
      "subagents": [],
      "providerSessions": [],
      "providerThreads": [],
      "providerTurns": [],
      "runtimeRequests": [],
      "messages": [],
      "plans": [],
      "turnItems": [],
      "visibleTurnItems": [
        {
          "position": 1,
          "visibility": "local",
          "sourceThreadId": "t-1",
          "sourceItemId": "item-1",
          "item": {
            "id": "item-1",
            "threadId": "t-1",
            "runId": "r-1",
            "ordinal": 1,
            "type": "user_message",
            "status": "completed",
            "updatedAt": "2026-12-03T10:00:00.000Z",
            "messageId": "m-1",
            "text": "hello"
          }
        }
      ],
      "queuedRuns": [],
      "checkpoints": [],
      "contextHandoffs": [],
      "usageEvents": [],
      "activities": []
    }
  }
  """#

  private static let historyPageJSON = #"""
  {
    "snapshotSequence": 15,
    "items": [
      {
        "position": 0,
        "visibility": "local",
        "sourceThreadId": "t-1",
        "sourceItemId": "item-0",
        "item": {
          "id": "item-0",
          "threadId": "t-1",
          "runId": "r-0",
          "ordinal": 0,
          "type": "user_message",
          "status": "completed",
          "updatedAt": "2026-12-03T09:59:00.000Z",
          "messageId": "m-0",
          "text": "older"
        }
      }
    ],
    "nextCursor": null,
    "hasMoreHistory": false,
    "messages": []
  }
  """#

  @Test func sendsCompactBoundedQueryAndReturnsSnapshotWithETag() async throws {
    let fake = HeaderFakeHTTP { _ in
      (200, ["ETag": "\"seq-15\"", "Content-Type": "application/json"], Self.minimalSnapshotJSON)
    }
    let result = try await MachineHTTP(transport: fake).threadBoundedSnapshot(
      threadId: "t-1",
      credential: auth,
      at: base
    )
    guard case let .snapshot(snapshot, etag) = result else {
      Issue.record("Expected .snapshot")
      return
    }
    #expect(snapshot.snapshotSequence == 15)
    #expect(snapshot.projection.visibleTurnItems.count == 1)
    #expect(snapshot.historyCursor == "cursor-1")
    #expect(snapshot.hasMoreHistory == true)
    #expect(etag == "\"seq-15\"")

    let request = try #require(fake.requests.first)
    let url = try #require(request.url)
    let components = try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
    let query = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).map { ($0.name, $0.value ?? "") })
    #expect(components.path == "/api/orchestration/threads/t-1/bounded")
    #expect(query["boundLongTurns"] == "1")
    #expect(query["compact"] == "1")
    #expect(query["maxUserTurns"] == "5")
    #expect(query["maxTurnItems"] == "150")
    #expect(request.value(forHTTPHeaderField: "x-studio-orchestration-protocol") == "2")
    #expect(request.value(forHTTPHeaderField: "Accept-Encoding") == "gzip")
    #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer test-token")
  }

  @Test func sendsIfNoneMatchAndHandles304NotModified() async throws {
    let fake = HeaderFakeHTTP { _ in
      (304, ["ETag": "\"seq-15\""], "")
    }
    let result = try await MachineHTTP(transport: fake).threadBoundedSnapshot(
      threadId: "t-1",
      credential: auth,
      at: base,
      ifNoneMatch: "\"seq-15\""
    )
    if case let .notModified(etag) = result {
      #expect(etag == "\"seq-15\"")
    } else {
      Issue.record("Expected .notModified")
    }
    let request = try #require(fake.requests.first)
    #expect(request.value(forHTTPHeaderField: "If-None-Match") == "\"seq-15\"")
  }

  @Test func handles404And501GracefullyForOlderServers() async throws {
    let taggedMissing = HeaderFakeHTTP { _ in (404, [:], #"{"_tag":"EnvironmentResourceNotFoundError","message":"Thread not found"}"#) }
    let rTagged = try await MachineHTTP(transport: taggedMissing).threadBoundedSnapshot(threadId: "t-1", credential: auth, at: base)
    if case .missing = rTagged {} else { Issue.record("Expected .missing for tagged 404") }

    let untagged404 = HeaderFakeHTTP { _ in (404, [:], #"{"error":"not found"}"#) }
    let rUntagged = try await MachineHTTP(transport: untagged404).threadBoundedSnapshot(threadId: "t-1", credential: auth, at: base)
    if case .unsupported = rUntagged {} else { Issue.record("Expected .unsupported for untagged 404") }

    let unsupported = HeaderFakeHTTP { _ in (501, [:], #"{"error":"not implemented"}"#) }
    let r501 = try await MachineHTTP(transport: unsupported).threadBoundedSnapshot(threadId: "t-1", credential: auth, at: base)
    if case .unsupported = r501 {} else { Issue.record("Expected .unsupported") }
  }

  @Test func fetchesHistoryPageAndHandles404() async throws {
    let ok = HeaderFakeHTTP { _ in (200, [:], Self.historyPageJSON) }
    let page = try await MachineHTTP(transport: ok).threadHistoryPage(threadId: "t-1", cursor: "cursor-1", credential: auth, at: base)
    #expect(page?.items.count == 1)
    #expect(page?.items.first?.sourceItemId == "item-0")
    #expect(page?.hasMoreHistory == false)

    let missing = HeaderFakeHTTP { _ in (404, [:], "{}") }
    let empty = try await MachineHTTP(transport: missing).threadHistoryPage(threadId: "t-1", cursor: "cursor-1", credential: auth, at: base)
    #expect(empty == nil)
  }
}

private final class HeaderFakeHTTP: HTTPTransport {
  typealias Handler = @Sendable (URLRequest) async throws -> (Int, [String: String], String)
  private let handler: Handler
  private let recorded = Mutex<[URLRequest]>([])

  init(_ handler: @escaping Handler) {
    self.handler = handler
  }

  var requests: [URLRequest] { recorded.withLock { $0 } }

  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    recorded.withLock { $0.append(request) }
    let (status, headers, body) = try await handler(request)
    let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
    return (Data(body.utf8), response)
  }
}
