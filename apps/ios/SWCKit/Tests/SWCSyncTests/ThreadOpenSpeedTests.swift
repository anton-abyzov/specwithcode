import Foundation
import Testing
@testable import SWCSync
import SWCTransport
import SWCWire

@Suite("Thread open speed & bounded caching")
struct ThreadOpenSpeedTests {
  private static func compactSnapshotJSON(
    threadId: String = "thr_fast",
    sequence: Int = 25,
    itemCount: Int = 3,
    hasMore: Bool = true,
    nextCursor: String? = "cur-older"
  ) -> String {
    let items = (1...itemCount).map { idx -> String in
      let itemType = idx % 2 == 1 ? "user_message" : "assistant_message"
      let sec = String(format: "%02d", idx)
      let extra = idx % 2 == 1 ? "" : #","streaming":false"#
      return """
      {
        "position": \(idx * 10),
        "visibility": "local",
        "sourceThreadId": "\(threadId)",
        "sourceItemId": "item-\(idx)",
        "item": {
          "id": "item-\(idx)",
          "threadId": "\(threadId)",
          "runId": "run-1",
          "ordinal": \(idx * 10),
          "type": "\(itemType)",
          "status": "completed",
          "updatedAt": "2026-12-03T10:00:\(sec).000Z",
          "messageId": "msg-\(idx)",
          "text": "Message \(idx)"\(extra)
        }
      }
      """
    }.joined(separator: ",")
    let cursorJSON = nextCursor.map { "\"\($0)\"" } ?? "null"
    return """
    {
      "snapshotSequence": \(sequence),
      "historyCursor": \(cursorJSON),
      "hasMoreHistory": \(hasMore ? "true" : "false"),
      "projection": {
        "thread": {
          "id": "\(threadId)",
          "projectId": "proj_1",
          "title": "Speed Thread",
          "providerInstanceId": "prov-1",
          "modelSelection": { "provider": "claude", "model": "claude-sonnet-4-6" },
          "runtimeMode": "full-access",
          "interactionMode": "default",
          "lineage": {
            "parentThreadId": null,
            "relationshipToParent": null,
            "rootThreadId": "\(threadId)"
          },
          "createdAt": "2026-12-03T10:00:00.000Z",
          "updatedAt": "2026-12-03T10:00:10.000Z"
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
        "visibleTurnItems": [\(items)],
        "queuedRuns": [],
        "checkpoints": [],
        "contextHandoffs": [],
        "usageEvents": [],
        "activities": []
      }
    }
    """
  }

  private static func historyPageJSON(threadId: String = "thr_fast") -> String {
    """
    {
      "turnItems": [],
      "visibleTurnItems": [
        {
          "position": 1,
          "visibility": "local",
          "sourceThreadId": "\(threadId)",
          "sourceItemId": "item-0",
          "item": {
            "id": "item-0",
            "threadId": "\(threadId)",
            "runId": "run-0",
            "ordinal": 1,
            "type": "user_message",
            "status": "completed",
            "updatedAt": "2026-12-03T09:59:00.000Z",
            "messageId": "msg-0",
            "text": "Earliest message"
          }
        },
        {
          "position": 10,
          "visibility": "local",
          "sourceThreadId": "\(threadId)",
          "sourceItemId": "item-1",
          "item": {
            "id": "item-1",
            "threadId": "\(threadId)",
            "runId": "run-1",
            "ordinal": 10,
            "type": "user_message",
            "status": "completed",
            "updatedAt": "2026-12-03T10:00:01.000Z",
            "messageId": "msg-1",
            "text": "Message 1"
          }
        }
      ],
      "nextCursor": null,
      "hasMore": false
    }
    """
  }

  private static func makeCompactSnapshot(
    threadId: String = "thr_fast",
    sequence: Int = 25,
    itemCount: Int = 3,
    hasMore: Bool = true,
    nextCursor: String? = "cur-older"
  ) throws -> ThreadSnapshot {
    try WireCoding.decoder.decode(
      ThreadSnapshot.self,
      from: Data(compactSnapshotJSON(threadId: threadId, sequence: sequence, itemCount: itemCount, hasMore: hasMore, nextCursor: nextCursor).utf8)
    )
  }

  @Test func compactSnapshotExpandsTurnItemsAndPrependsHistoryInOrder() async throws {
    let sync = ThreadSync()
    let snapshot = try Self.makeCompactSnapshot(itemCount: 3, hasMore: true, nextCursor: "cur-1")
    let seeded = await sync.seed(threadId: "thr_fast", snapshot: snapshot)

    #expect(seeded != nil)
    #expect(seeded?.projection?.turnItems.count == 3)
    #expect(seeded?.projection?.visibleTurnItems.count == 3)
    #expect(seeded?.hasMoreHistory == true)
    #expect(await sync.historyCursor == "cur-1")
    #expect(await sync.resumeSequence == 25)

    let page = try WireCoding.decoder.decode(ThreadHistoryPage.self, from: Data(Self.historyPageJSON().utf8))
    let paged = await sync.applyHistoryPage(threadId: "thr_fast", page: page)
    #expect(paged?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-0", "item-1", "item-2", "item-3"])
    #expect(paged?.hasMoreHistory == false)
    #expect(await sync.historyCursor == nil)
  }

  @Test func diskAndRamSnapshotCachePersistsAndEvictsLRU() async throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: "swc-thread-cache-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }

    let cache = ThreadSnapshotCache(directory: dir, maxEntries: 2)
    await cache.save(environmentId: "env-1", threadId: "t-1", snapshot: try Self.makeCompactSnapshot(threadId: "t-1", sequence: 1), etag: "\"e1\"")
    await cache.save(environmentId: "env-1", threadId: "t-2", snapshot: try Self.makeCompactSnapshot(threadId: "t-2", sequence: 2), etag: "\"e2\"")

    // Touch t-1 so t-2 becomes least recently used.
    let hit1 = await cache.read(environmentId: "env-1", threadId: "t-1")
    #expect(hit1?.etag == "\"e1\"")
    #expect(hit1?.snapshot.snapshotSequence == 1)

    // Saving t-3 evicts t-2.
    await cache.save(environmentId: "env-1", threadId: "t-3", snapshot: try Self.makeCompactSnapshot(threadId: "t-3", sequence: 3), etag: "\"e3\"")
    #expect(await cache.read(environmentId: "env-1", threadId: "t-2") == nil)
    #expect(await cache.read(environmentId: "env-1", threadId: "t-3")?.etag == "\"e3\"")

    // Cold reopen from disk using a fresh cache instance reads persisted entry + ETag.
    let cold = ThreadSnapshotCache(directory: dir, maxEntries: 2)
    let persisted = await cold.read(environmentId: "env-1", threadId: "t-1")
    #expect(persisted?.etag == "\"e1\"")
    #expect(persisted?.snapshot.projection.visibleTurnItems.count == 3)

    // Clear removes entries for that environment.
    await cold.clear(environmentId: "env-1")
    #expect(await cold.read(environmentId: "env-1", threadId: "t-1") == nil)
  }

  @Test @MainActor func liveEngineSeedsOverHTTPResumesWSWithAfterSequenceAndPagesHistory() async throws {
    let env = FakeMachine.environmentId
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("swcsync-fast-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }

    let snapshotBody = Self.compactSnapshotJSON(threadId: "thr_fast", sequence: 40, itemCount: 2, hasMore: true, nextCursor: "cur-older")
    let pageBody = Self.historyPageJSON(threadId: "thr_fast")

    let machine = FakeMachine()
    let baseHTTP = machine.http()
    let http = FakeHTTP { request in
      let path = request.url?.path ?? ""
      if path == "/api/orchestration/threads/thr_fast/bounded" { return (200, snapshotBody) }
      if path == "/api/orchestration/threads/thr_fast/history" { return (200, pageBody) }
      let (data, response) = try await baseHTTP.send(request)
      return (response.statusCode, String(decoding: data, as: UTF8.self))
    }

    let registry = MachineRegistry(fileURL: directory.appendingPathComponent("machines.json"))
    try await registry.upsert(MachineRecord(environmentId: env, label: "M4", routes: [try #require(MachineRoute(httpBase: "http://192.168.1.20:8319"))]))
    let credentials = InMemoryCredentialStore([
      CredentialKey(environmentId: env, issuer: "http://192.168.1.20:8319"): MachineCredential(
        token: "tok",
        expiresAt: Date().addingTimeInterval(30 * 86_400),
        permissions: ["orchestration:read", "orchestration:operate"]
      )
    ])
    final class IncrementalResumeConnector: WebSocketConnector, @unchecked Sendable {
      let machine: FakeMachine
      init(_ machine: FakeMachine) { self.machine = machine }
      func connect(to url: URL) -> any WebSocketConnection {
        ScriptedConnection { [machine] text in
          if let frame = try? JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)),
             frame["_tag"]?.stringValue == "Request",
             frame["tag"]?.stringValue == "orchestration.subscribeThread",
             frame["payload"]?["afterSequence"] != nil,
             let id = frame["id"]?.intValue {
            machine.requests.append(frame)
            return [FakeMachine.chunk(id, #"{"kind":"synchronized"}"#)]
          }
          return machine.respond(text)
        }
      }
    }

    let connector = IncrementalResumeConnector(machine)
    let engine = LiveEngine(
      registry: registry,
      credentials: credentials,
      http: MachineHTTP(transport: http),
      connector: connector,
      options: LiveEngine.Options(
        publishInterval: .milliseconds(5),
        socketWait: .seconds(3),
        retryDelay: .milliseconds(10),
        connection: MachineConnection.Configuration(probeStagger: .milliseconds(5), stableConnection: .zero),
        monitorsNetwork: false,
        resubscribeDelay: .milliseconds(5),
        resubscribeMaximum: .milliseconds(20)
      ),
      threadCache: ThreadSnapshotCache(directory: directory.appendingPathComponent("threads"))
    )
    let model = AppModel(engine: engine)
    defer { engine.setActive(false) }

    #expect(await until { !model.isLoading && model.projects.count == 1 })
    let session = ChatSession(
      id: .thread(ThreadRef(environmentId: env, threadId: "thr_fast")),
      title: "Speed Thread",
      subtitle: "",
      machineLabel: "M4",
      machineOnline: true
    )
    engine.open(session)

    #expect(await until { session.rows.count == 2 && session.hasMoreHistory })
    #expect(await until { !machine.payloads("orchestration.subscribeThread").isEmpty })

    // WS subscribeThread should have resumed from afterSequence: 40 with boundLongTurns: true.
    let wsPayload = try #require(machine.payloads("orchestration.subscribeThread").first)
    #expect(wsPayload["afterSequence"]?.intValue == 40)
    #expect(wsPayload["boundLongTurns"]?.boolValue == true)

    // Load older history via HTTP paging.
    engine.loadOlderHistory(session)
    #expect(await until { session.rows.count == 3 && !session.hasMoreHistory && !session.isLoadingHistory })
    engine.close(session)
  }
}
