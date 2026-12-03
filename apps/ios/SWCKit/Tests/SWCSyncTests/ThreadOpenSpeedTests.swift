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

  private static func historyPageJSON(threadId: String = "thr_fast", hasMoreHistory: Bool = false, nextCursor: String? = nil) -> String {
    let cursorJSON = nextCursor.map { "\"\($0)\"" } ?? "null"
    return """
    {
      "snapshotSequence": 25,
      "items": [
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
      "nextCursor": \(cursorJSON),
      "hasMoreHistory": \(hasMoreHistory ? "true" : "false"),
      "messages": []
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

    let request = try #require(await sync.currentHistoryRequest())
    #expect(request.cursor == "cur-1")

    let page = try WireCoding.decoder.decode(ThreadHistoryPage.self, from: Data(Self.historyPageJSON().utf8))
    // Stale generation is ignored.
    let stale = await sync.applyHistoryPage(
      threadId: "thr_fast",
      page: page,
      expectedCursor: request.cursor,
      expectedGeneration: request.generation + 99
    )
    #expect(stale == nil)

    let paged = await sync.applyHistoryPage(
      threadId: "thr_fast",
      page: page,
      expectedCursor: request.cursor,
      expectedGeneration: request.generation
    )
    #expect(paged?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-0", "item-1", "item-2", "item-3"])
    #expect(paged?.hasMoreHistory == false)
    #expect(await sync.historyCursor == nil)
  }

  @Test func windowTurnStartPinsAboveWindowAndClosesGapWhenPaged() async throws {
    let json = """
    {
      "snapshotSequence": 30,
      "historyCursor": "cur-mid",
      "hasMoreHistory": true,
      "windowTurnStart": {
        "position": 0,
        "visibility": "local",
        "sourceThreadId": "thr_pin",
        "sourceItemId": "item-prompt",
        "item": {
          "id": "item-prompt",
          "threadId": "thr_pin",
          "runId": "run-big",
          "ordinal": 5,
          "type": "user_message",
          "status": "completed",
          "updatedAt": "2026-12-03T10:00:00.000Z",
          "messageId": "msg-prompt",
          "text": "Big turn prompt"
        }
      },
      "projection": {
        "thread": {
          "id": "thr_pin",
          "projectId": "proj_1",
          "title": "Pinned",
          "providerInstanceId": "prov-1",
          "modelSelection": { "provider": "claude", "model": "claude-sonnet-4-6" },
          "runtimeMode": "full-access",
          "interactionMode": "default",
          "lineage": { "parentThreadId": null, "relationshipToParent": null, "rootThreadId": "thr_pin" },
          "createdAt": "2026-12-03T10:00:00.000Z",
          "updatedAt": "2026-12-03T10:00:10.000Z"
        },
        "runs": [], "attempts": [], "nodes": [], "subagents": [],
        "providerSessions": [], "providerThreads": [], "providerTurns": [],
        "runtimeRequests": [], "messages": [], "plans": [],
        "turnItems": [],
        "visibleTurnItems": [
          {
            "position": 0,
            "visibility": "local",
            "sourceThreadId": "thr_pin",
            "sourceItemId": "item-tail",
            "item": {
              "id": "item-tail",
              "threadId": "thr_pin",
              "runId": "run-big",
              "ordinal": 20,
              "type": "assistant_message",
              "status": "completed",
              "updatedAt": "2026-12-03T10:00:10.000Z",
              "messageId": "msg-tail",
              "text": "Tail answer",
              "streaming": false
            }
          }
        ],
        "queuedRuns": [], "checkpoints": [], "contextHandoffs": [], "usageEvents": [], "activities": []
      }
    }
    """
    let snapshot = try WireCoding.decoder.decode(ThreadSnapshot.self, from: Data(json.utf8))
    let sync = ThreadSync()
    let seeded = await sync.seed(threadId: "thr_pin", snapshot: snapshot)
    #expect(seeded?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-prompt", "item-tail"])

    // First older page falls inside the big turn (between item-prompt and item-tail).
    let midPageJSON = """
    {
      "snapshotSequence": 30,
      "items": [
        {
          "position": 10,
          "visibility": "local",
          "sourceThreadId": "thr_pin",
          "sourceItemId": "item-mid",
          "item": {
            "id": "item-mid",
            "threadId": "thr_pin",
            "runId": "run-big",
            "ordinal": 12,
            "type": "assistant_message",
            "status": "completed",
            "updatedAt": "2026-12-03T10:00:05.000Z",
            "messageId": "msg-mid",
            "text": "Mid step",
            "streaming": false
          }
        }
      ],
      "nextCursor": "cur-top",
      "hasMoreHistory": true
    }
    """
    let req1 = try #require(await sync.currentHistoryRequest())
    let midPage = try WireCoding.decoder.decode(ThreadHistoryPage.self, from: Data(midPageJSON.utf8))
    let afterMid = await sync.applyHistoryPage(threadId: "thr_pin", page: midPage, expectedCursor: req1.cursor, expectedGeneration: req1.generation)
    #expect(afterMid?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-prompt", "item-mid", "item-tail"])

    // Second older page includes an earlier turn item and item-prompt, closing the gap.
    let topPageJSON = """
    {
      "snapshotSequence": 30,
      "items": [
        {
          "position": 0,
          "visibility": "local",
          "sourceThreadId": "thr_pin",
          "sourceItemId": "item-prev",
          "item": {
            "id": "item-prev",
            "threadId": "thr_pin",
            "runId": "run-prev",
            "ordinal": 1,
            "type": "user_message",
            "status": "completed",
            "updatedAt": "2026-12-03T09:59:00.000Z",
            "messageId": "msg-prev",
            "text": "Earlier turn"
          }
        },
        {
          "position": 1,
          "visibility": "local",
          "sourceThreadId": "thr_pin",
          "sourceItemId": "item-prompt",
          "item": {
            "id": "item-prompt",
            "threadId": "thr_pin",
            "runId": "run-big",
            "ordinal": 5,
            "type": "user_message",
            "status": "completed",
            "updatedAt": "2026-12-03T10:00:00.000Z",
            "messageId": "msg-prompt",
            "text": "Big turn prompt"
          }
        }
      ],
      "nextCursor": null,
      "hasMoreHistory": false
    }
    """
    let req2 = try #require(await sync.currentHistoryRequest())
    let topPage = try WireCoding.decoder.decode(ThreadHistoryPage.self, from: Data(topPageJSON.utf8))
    let afterTop = await sync.applyHistoryPage(threadId: "thr_pin", page: topPage, expectedCursor: req2.cursor, expectedGeneration: req2.generation)
    #expect(afterTop?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-prev", "item-prompt", "item-mid", "item-tail"])
  }

  @Test func authoritativeSameSequenceSeedRefreshesInPlaceMutationWithoutDroppingExpandedHistory() async throws {
    let sync = ThreadSync()
    let cached = try Self.makeCompactSnapshot(threadId: "thr_recap", sequence: 25, itemCount: 2, hasMore: true, nextCursor: "cur-1")
    _ = await sync.seed(threadId: "thr_recap", snapshot: cached, authoritative: false)

    // Non-authoritative same-sequence seed is ignored.
    let updatedJSON = Self.compactSnapshotJSON(threadId: "thr_recap", sequence: 25, itemCount: 2, hasMore: true, nextCursor: "cur-1")
      .replacingOccurrences(of: "Message 2", with: "Message 2 (recapped)")
    let updated = try WireCoding.decoder.decode(ThreadSnapshot.self, from: Data(updatedJSON.utf8))
    #expect(await sync.seed(threadId: "thr_recap", snapshot: updated, authoritative: false) == nil)

    // Expand an older page, then receive an authoritative HTTP 200 at the same sequence.
    let req = try #require(await sync.currentHistoryRequest())
    let page = try WireCoding.decoder.decode(ThreadHistoryPage.self, from: Data(Self.historyPageJSON(threadId: "thr_recap").utf8))
    _ = await sync.applyHistoryPage(threadId: "thr_recap", page: page, expectedCursor: req.cursor, expectedGeneration: req.generation)

    let refreshed = await sync.seed(threadId: "thr_recap", snapshot: updated, authoritative: true)
    #expect(refreshed != nil)
    // Older item-0 is preserved while item-2 gets the updated recap text.
    #expect(refreshed?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-0", "item-1", "item-2"])
    let updatedItem2 = refreshed?.projection?.visibleTurnItems.first(where: { $0.sourceItemId == "item-2" })?.item.content
    if case let .assistantMessage(msg) = updatedItem2 {
      #expect(msg.text == "Message 2 (recapped)")
    } else {
      Issue.record("Expected assistant message for item-2")
    }
  }

  @Test func diskCacheReconcilesCorruptIndexAndPurgesOrphans() async throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: "swc-thread-cache-orphan-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }

    let cache1 = ThreadSnapshotCache(directory: dir, maxEntries: 2)
    await cache1.save(environmentId: "env-1", threadId: "t-1", snapshot: try Self.makeCompactSnapshot(threadId: "t-1", sequence: 1), etag: "\"e1\"")
    await cache1.save(environmentId: "env-1", threadId: "t-2", snapshot: try Self.makeCompactSnapshot(threadId: "t-2", sequence: 2), etag: "\"e2\"")

    // Corrupt index.json and drop an extra orphan file matching the sanitized environment prefix.
    let threadsDir = dir.appendingPathComponent("threads", isDirectory: true)
    try Data("not-json".utf8).write(to: threadsDir.appendingPathComponent("index.json"))
    try Data("{}".utf8).write(to: threadsDir.appendingPathComponent("env%2D1__orphan.json"))

    let cache2 = ThreadSnapshotCache(directory: dir, maxEntries: 2)
    await cache2.save(environmentId: "env-1", threadId: "t-3", snapshot: try Self.makeCompactSnapshot(threadId: "t-3", sequence: 3), etag: "\"e3\"")

    let files = try FileManager.default.contentsOfDirectory(atPath: threadsDir.path)
      .filter { $0 != "index.json" && $0.hasSuffix(".json") }
    #expect(files.count <= 2)

    await cache2.clear(environmentId: "env-1")
    let remaining = try FileManager.default.contentsOfDirectory(atPath: threadsDir.path)
      .filter { $0 != "index.json" && $0.hasSuffix(".json") }
    #expect(remaining.isEmpty)
  }

  @Test func boundedHttpDistinguishesTaggedNotFoundFromUnsupported404() async throws {
    let url = try #require(URL(string: "http://192.168.1.20:8319"))
    let cred = ConnectDevicesCredential.bearer("tok")

    let taggedHTTP = MachineHTTP(transport: FakeHTTP { _ in
      (404, #"{"_tag":"EnvironmentResourceNotFoundError","message":"Thread not found"}"#)
    })
    let res1 = try await taggedHTTP.threadBoundedSnapshot(threadId: "thr_gone", credential: cred, at: url)
    if case .missing = res1 {} else { Issue.record("Expected .missing for tagged 404") }

    let untaggedHTTP = MachineHTTP(transport: FakeHTTP { _ in
      (404, "Not Found")
    })
    let res2 = try await untaggedHTTP.threadBoundedSnapshot(threadId: "thr_old", credential: cred, at: url)
    if case .unsupported = res2 {} else { Issue.record("Expected .unsupported for untagged 404") }
  }

  @Test @MainActor func awaitSeedBrieflyReturnsAtDeadlineWithoutBlockingOnStalledHTTP() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("swcsync-timeout-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }

    let engine = LiveEngine(
      registry: MachineRegistry(fileURL: directory.appendingPathComponent("machines.json")),
      credentials: InMemoryCredentialStore([:]),
      http: MachineHTTP(transport: FakeHTTP { _ in (200, "{}") }),
      connector: FakeConnector(FakeMachine())
    )
    let stalled = Task<Void, Never> {
      try? await Task.sleep(for: .seconds(5))
    }
    defer { stalled.cancel() }

    let start = ContinuousClock.now
    await engine.awaitSeedBriefly(stalled, maxWait: Duration.milliseconds(60))
    let elapsed = ContinuousClock.now - start
    #expect(elapsed < .seconds(2))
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

  @Test @MainActor func liveEngineEvictsCachedThreadWhenBoundedHttpReturnsTagged404() async throws {
    let env = FakeMachine.environmentId
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("swcsync-missing-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }

    let cache = ThreadSnapshotCache(directory: directory.appendingPathComponent("threads"))
    let staleSnapshot = try Self.makeCompactSnapshot(threadId: "thr_deleted", sequence: 10, itemCount: 2, hasMore: false, nextCursor: nil)
    await cache.save(environmentId: env, threadId: "thr_deleted", snapshot: staleSnapshot, etag: "\"stale\"")

    let machine = FakeMachine()
    let baseHTTP = machine.http()
    let http = FakeHTTP { request in
      if request.url?.path == "/api/orchestration/threads/thr_deleted/bounded" {
        return (404, #"{"_tag":"EnvironmentResourceNotFoundError","message":"Thread not found"}"#)
      }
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

    let engine = LiveEngine(
      registry: registry,
      credentials: credentials,
      http: MachineHTTP(transport: http),
      connector: FakeConnector(machine),
      options: LiveEngine.Options(
        publishInterval: .milliseconds(5),
        socketWait: .seconds(3),
        retryDelay: .milliseconds(10),
        connection: MachineConnection.Configuration(probeStagger: .milliseconds(5), stableConnection: .zero),
        monitorsNetwork: false,
        resubscribeDelay: .milliseconds(5),
        resubscribeMaximum: .milliseconds(20)
      ),
      threadCache: cache
    )
    let model = AppModel(engine: engine)
    defer { engine.setActive(false) }

    #expect(await until { !model.isLoading && model.projects.count == 1 })
    let session = ChatSession(
      id: .thread(ThreadRef(environmentId: env, threadId: "thr_deleted")),
      title: "Deleted Thread",
      subtitle: "",
      machineLabel: "M4",
      machineOnline: true
    )
    engine.open(session)

    #expect(await until { session.isLoaded && session.rows.isEmpty && session.loadError != nil })
    #expect(await cache.read(environmentId: env, threadId: "thr_deleted") == nil)
    engine.close(session)
  }

  @Test func sameSequenceRevalidationBetweenTwoHistoryPageLoadsPreservesPinOrder() async throws {
    func pinnedSnapshotJSON(tailText: String, promptText: String = "Big turn prompt", pinId: String = "item-prompt") -> String {
      """
      {
        "snapshotSequence": 30,
        "hasMoreHistory": true,
        "historyCursor": "cur-mid",
        "windowTurnStart": {
          "position": 0,
          "visibility": "local",
          "sourceThreadId": "thr_pin2",
          "sourceItemId": "\(pinId)",
          "item": {
            "id": "\(pinId)",
            "threadId": "thr_pin2",
            "runId": "run-big",
            "ordinal": 5,
            "type": "user_message",
            "status": "completed",
            "updatedAt": "2026-12-03T10:00:00.000Z",
            "messageId": "msg-prompt",
            "text": "\(promptText)"
          }
        },
        "projection": {
          "thread": {
            "id": "thr_pin2",
            "projectId": "proj_1",
            "title": "Pinned Revalidation",
            "providerInstanceId": "prov-1",
            "modelSelection": { "provider": "claude", "model": "claude-sonnet-4-6" },
            "runtimeMode": "full-access",
            "interactionMode": "default",
            "lineage": { "parentThreadId": null, "relationshipToParent": null, "rootThreadId": "thr_pin2" },
            "createdAt": "2026-12-03T10:00:00.000Z",
            "updatedAt": "2026-12-03T10:00:10.000Z"
          },
          "runs": [], "attempts": [], "nodes": [], "subagents": [],
          "providerSessions": [], "providerThreads": [], "providerTurns": [],
          "runtimeRequests": [], "messages": [], "plans": [],
          "turnItems": [],
          "visibleTurnItems": [
            {
              "position": 0,
              "visibility": "local",
              "sourceThreadId": "thr_pin2",
              "sourceItemId": "item-tail",
              "item": {
                "id": "item-tail",
                "threadId": "thr_pin2",
                "runId": "run-big",
                "ordinal": 20,
                "type": "assistant_message",
                "status": "completed",
                "updatedAt": "2026-12-03T10:00:10.000Z",
                "messageId": "msg-tail",
                "text": "\(tailText)",
                "streaming": false
              }
            }
          ],
          "queuedRuns": [], "checkpoints": [], "contextHandoffs": [], "usageEvents": [], "activities": []
        }
      }
      """
    }

    let sync = ThreadSync()
    let initial = try WireCoding.decoder.decode(ThreadSnapshot.self, from: Data(pinnedSnapshotJSON(tailText: "Tail v1").utf8))
    let seeded = await sync.seed(threadId: "thr_pin2", snapshot: initial)
    #expect(seeded?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-prompt", "item-tail"])

    // Load page 1 (middle of the giant turn): [item-prompt, item-mid, item-tail].
    let midPageJSON = """
    {
      "snapshotSequence": 30,
      "items": [
        {
          "position": 10,
          "visibility": "local",
          "sourceThreadId": "thr_pin2",
          "sourceItemId": "item-mid",
          "item": {
            "id": "item-mid",
            "threadId": "thr_pin2",
            "runId": "run-big",
            "ordinal": 12,
            "type": "assistant_message",
            "status": "completed",
            "updatedAt": "2026-12-03T10:00:05.000Z",
            "messageId": "msg-mid",
            "text": "Mid step",
            "streaming": false
          }
        }
      ],
      "nextCursor": "cur-top",
      "hasMoreHistory": true
    }
    """
    let req1 = try #require(await sync.currentHistoryRequest())
    let midPage = try WireCoding.decoder.decode(ThreadHistoryPage.self, from: Data(midPageJSON.utf8))
    let afterMid = await sync.applyHistoryPage(threadId: "thr_pin2", page: midPage, expectedCursor: req1.cursor, expectedGeneration: req1.generation)
    #expect(afterMid?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-prompt", "item-mid", "item-tail"])

    // Same-sequence authoritative HTTP 200 between two history page loads:
    // prompt MUST stay at index 0 before item-mid, and item-tail gets updated in place.
    let recapped = try WireCoding.decoder.decode(ThreadSnapshot.self, from: Data(pinnedSnapshotJSON(tailText: "Tail v2").utf8))
    let afterReval1 = await sync.seed(threadId: "thr_pin2", snapshot: recapped, authoritative: true)
    #expect(afterReval1?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-prompt", "item-mid", "item-tail"])
    #expect(afterReval1?.projection?.visibleTurnItems.map(\.position) == [0, 1, 2])
    if case let .assistantMessage(msg) = afterReval1?.projection?.visibleTurnItems[2].item.content {
      #expect(msg.text == "Tail v2")
    } else {
      Issue.record("Expected updated assistant tail text")
    }

    // Load page 2 (closes gap above item-prompt): [item-prev, item-prompt, item-mid, item-tail].
    let topPageJSON = """
    {
      "snapshotSequence": 30,
      "items": [
        {
          "position": 0,
          "visibility": "local",
          "sourceThreadId": "thr_pin2",
          "sourceItemId": "item-prev",
          "item": {
            "id": "item-prev",
            "threadId": "thr_pin2",
            "runId": "run-prev",
            "ordinal": 1,
            "type": "user_message",
            "status": "completed",
            "updatedAt": "2026-12-03T09:59:00.000Z",
            "messageId": "msg-prev",
            "text": "Earlier turn"
          }
        },
        {
          "position": 1,
          "visibility": "local",
          "sourceThreadId": "thr_pin2",
          "sourceItemId": "item-prompt",
          "item": {
            "id": "item-prompt",
            "threadId": "thr_pin2",
            "runId": "run-big",
            "ordinal": 5,
            "type": "user_message",
            "status": "completed",
            "updatedAt": "2026-12-03T10:00:00.000Z",
            "messageId": "msg-prompt",
            "text": "Big turn prompt"
          }
        }
      ],
      "nextCursor": null,
      "hasMoreHistory": false
    }
    """
    let req2 = try #require(await sync.currentHistoryRequest())
    #expect(req2.cursor == "cur-top")
    let topPage = try WireCoding.decoder.decode(ThreadHistoryPage.self, from: Data(topPageJSON.utf8))
    let afterTop = await sync.applyHistoryPage(threadId: "thr_pin2", page: topPage, expectedCursor: req2.cursor, expectedGeneration: req2.generation)
    #expect(afterTop?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-prev", "item-prompt", "item-mid", "item-tail"])

    // Another same-sequence revalidation after gap closed preserves full order [prev, prompt, mid, tail].
    let recapped2 = try WireCoding.decoder.decode(
      ThreadSnapshot.self,
      from: Data(pinnedSnapshotJSON(tailText: "Tail v3", promptText: "Big turn prompt v2").utf8)
    )
    let afterReval2 = await sync.seed(threadId: "thr_pin2", snapshot: recapped2, authoritative: true)
    #expect(afterReval2?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-prev", "item-prompt", "item-mid", "item-tail"])

    // Topology change (different pin ID) replaces cleanly and bumps generation.
    let shiftedPin = try WireCoding.decoder.decode(
      ThreadSnapshot.self,
      from: Data(pinnedSnapshotJSON(tailText: "Tail v4", pinId: "item-prompt-new").utf8)
    )
    let afterShift = await sync.seed(threadId: "thr_pin2", snapshot: shiftedPin, authoritative: true)
    #expect(afterShift?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-prompt-new", "item-tail"])
    let reqAfterShift = try #require(await sync.currentHistoryRequest())
    #expect(reqAfterShift.generation > req2.generation)
  }

  @Test func isCurrentHistoryRequestRejectsStaleCursorAndGenerationAfterReplacement() async throws {
    let sync = ThreadSync()
    let snapA = try Self.makeCompactSnapshot(threadId: "thr_hist_guard", sequence: 10, itemCount: 2, hasMore: true, nextCursor: "cur-A")
    _ = await sync.seed(threadId: "thr_hist_guard", snapshot: snapA)
    let reqA = try #require(await sync.currentHistoryRequest())
    #expect(await sync.isCurrentHistoryRequest(threadId: "thr_hist_guard", cursor: reqA.cursor, generation: reqA.generation))

    // Snapshot replacement moves cursor to cur-B and bumps generation.
    let snapB = try Self.makeCompactSnapshot(threadId: "thr_hist_guard", sequence: 11, itemCount: 2, hasMore: true, nextCursor: "cur-B")
    _ = await sync.seed(threadId: "thr_hist_guard", snapshot: snapB, authoritative: true)
    let reqB = try #require(await sync.currentHistoryRequest())
    #expect(reqB.cursor == "cur-B")
    #expect(reqB.generation > reqA.generation)

    // Old cursor/generation A is now stale so a late nil/404 or error must not touch B.
    #expect(await !sync.isCurrentHistoryRequest(threadId: "thr_hist_guard", cursor: reqA.cursor, generation: reqA.generation))
    #expect(await sync.isCurrentHistoryRequest(threadId: "thr_hist_guard", cursor: reqB.cursor, generation: reqB.generation))
  }

  @Test @MainActor func staleHistoryNilAndErrorDoNotMutateReplacementWindow() async throws {
    let env = FakeMachine.environmentId
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("swcsync-stale-hist-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }

    final class Gate: @unchecked Sendable {
      private let lock = NSLock()
      private var continuation: CheckedContinuation<(Int, String), Never>?
      func wait() async -> (Int, String) {
        await withCheckedContinuation { cont in
          lock.lock()
          continuation = cont
          lock.unlock()
        }
      }
      func resolve(_ value: (Int, String)) {
        lock.lock()
        let cont = continuation
        continuation = nil
        lock.unlock()
        cont?.resume(returning: value)
      }
      var isWaiting: Bool {
        lock.lock()
        defer { lock.unlock() }
        return continuation != nil
      }
    }

    let histGate = Gate()
    let snapA = Self.compactSnapshotJSON(threadId: "thr_stale_h", sequence: 10, itemCount: 2, hasMore: true, nextCursor: "cur-A")
    let snapB = Self.compactSnapshotJSON(threadId: "thr_stale_h", sequence: 11, itemCount: 2, hasMore: true, nextCursor: "cur-B")
    let snapC = Self.compactSnapshotJSON(threadId: "thr_stale_h", sequence: 12, itemCount: 2, hasMore: true, nextCursor: "cur-C")

    let machine = FakeMachine()
    let baseHTTP = machine.http()
    final class SnapCounter: @unchecked Sendable {
      private let lock = NSLock()
      var count = 0
      func next() -> Int {
        lock.lock()
        defer { lock.unlock() }
        count += 1
        return count
      }
    }
    let counter = SnapCounter()
    let http = FakeHTTP { request in
      let path = request.url?.path ?? ""
      if path == "/api/orchestration/threads/thr_stale_h/bounded" {
        switch counter.next() {
        case 1: return (200, snapA)
        case 2: return (200, snapB)
        default: return (200, snapC)
        }
      }
      if path == "/api/orchestration/threads/thr_stale_h/history" {
        return await histGate.wait()
      }
      let (data, response) = try await baseHTTP.send(request)
      return (response.statusCode, String(decoding: data, as: UTF8.self))
    }

    final class SyncOnlyConnector: WebSocketConnector, @unchecked Sendable {
      let machine: FakeMachine
      init(_ machine: FakeMachine) { self.machine = machine }
      func connect(to url: URL) -> any WebSocketConnection {
        ScriptedConnection { [machine] text in
          if let frame = try? JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)),
             frame["_tag"]?.stringValue == "Request",
             frame["tag"]?.stringValue == "orchestration.subscribeThread",
             let id = frame["id"]?.intValue {
            return [FakeMachine.chunk(id, #"{"kind":"synchronized"}"#)]
          }
          return machine.respond(text)
        }
      }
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

    let engine = LiveEngine(
      registry: registry,
      credentials: credentials,
      http: MachineHTTP(transport: http),
      connector: SyncOnlyConnector(machine),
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
      id: .thread(ThreadRef(environmentId: env, threadId: "thr_stale_h")),
      title: "Stale History",
      subtitle: "",
      machineLabel: "M4",
      machineOnline: true
    )
    engine.open(session)
    #expect(await until { session.rows.count == 2 && session.hasMoreHistory })

    // Start paging cursor A and hold it in flight.
    engine.loadOlderHistory(session)
    #expect(await until { histGate.isWaiting })

    // Replace the snapshot via reload so the window advances to cursor B (generation + 1).
    engine.reload(session)
    #expect(await until { counter.count >= 2 && session.hasMoreHistory })

    // Release cursor A as a 404 (nil page). It MUST NOT clear hasMoreHistory for cursor B.
    histGate.resolve((404, "Not Found"))
    #expect(await until { !session.isLoadingHistory })
    #expect(session.hasMoreHistory == true)
    #expect(session.historyError == nil)

    // Repeat with a 500 error for a stale request: it MUST NOT publish historyError on cursor B.
    engine.loadOlderHistory(session)
    #expect(await until { histGate.isWaiting })
    engine.reload(session)
    #expect(await until { counter.count >= 3 && session.hasMoreHistory })
    histGate.resolve((500, "Server Error"))
    #expect(await until { !session.isLoadingHistory })
    #expect(session.hasMoreHistory == true)
    #expect(session.historyError == nil)
    engine.close(session)
  }

  @Test func narrowerSameSequenceRefreshResetsPaginationInsteadOfDroppingMiddleTurns() async throws {
    let sync = ThreadSync()
    // WS initially delivers a wider window (items 1..4) at sequence 40.
    let wide = try Self.makeCompactSnapshot(threadId: "thr_narrow", sequence: 40, itemCount: 4, hasMore: true, nextCursor: "cur-before-1")
    _ = await sync.seed(threadId: "thr_narrow", snapshot: wide, authoritative: false)

    // User pages in older item-0 (cursor now points before item-0, or exhausted).
    let req = try #require(await sync.currentHistoryRequest())
    let page = try WireCoding.decoder.decode(ThreadHistoryPage.self, from: Data(Self.historyPageJSON(threadId: "thr_narrow").utf8))
    let expanded = await sync.applyHistoryPage(threadId: "thr_narrow", page: page, expectedCursor: req.cursor, expectedGeneration: req.generation)
    #expect(expanded?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-0", "item-1", "item-2", "item-3", "item-4"])

    // A delayed HTTP /bounded response at the SAME sequence 40 arrives with a narrower tail (only items 3..4)
    // and cursor "cur-before-3". It overlaps oldTail (items 1..4) on items 3..4, so it MUST NOT keep
    // paged item-0 + narrow tail [item-3, item-4] (which would permanently drop item-1 and item-2).
    // Instead it resets pagination to the incoming window's cursor so item-1 and item-2 remain recoverable.
    let narrowJSON = """
    {
      "snapshotSequence": 40,
      "hasMoreHistory": true,
      "historyCursor": "cur-before-3",
      "projection": {
        "thread": {
          "id": "thr_narrow",
          "projectId": "proj_1",
          "title": "Narrow Refresh",
          "providerInstanceId": "prov-1",
          "modelSelection": { "provider": "claude", "model": "claude-sonnet-4-6" },
          "runtimeMode": "full-access",
          "interactionMode": "default",
          "lineage": { "parentThreadId": null, "relationshipToParent": null, "rootThreadId": "thr_narrow" },
          "createdAt": "2026-12-03T10:00:00.000Z",
          "updatedAt": "2026-12-03T10:00:10.000Z"
        },
        "runs": [], "attempts": [], "nodes": [], "subagents": [],
        "providerSessions": [], "providerThreads": [], "providerTurns": [],
        "runtimeRequests": [], "messages": [], "plans": [],
        "turnItems": [],
        "visibleTurnItems": [
          {
            "position": 0,
            "visibility": "local",
            "sourceThreadId": "thr_narrow",
            "sourceItemId": "item-3",
            "item": {
              "id": "item-3",
              "threadId": "thr_narrow",
              "runId": "run-1",
              "ordinal": 3,
              "type": "user_message",
              "status": "completed",
              "updatedAt": "2026-12-03T10:00:03.000Z",
              "messageId": "msg-3",
              "text": "Message 3"
            }
          },
          {
            "position": 1,
            "visibility": "local",
            "sourceThreadId": "thr_narrow",
            "sourceItemId": "item-4",
            "item": {
              "id": "item-4",
              "threadId": "thr_narrow",
              "runId": "run-1",
              "ordinal": 4,
              "type": "assistant_message",
              "status": "completed",
              "updatedAt": "2026-12-03T10:00:04.000Z",
              "messageId": "msg-4",
              "text": "Message 4",
              "streaming": false
            }
          }
        ],
        "queuedRuns": [], "checkpoints": [], "contextHandoffs": [], "usageEvents": [], "activities": []
      }
    }
    """
    let narrow = try WireCoding.decoder.decode(ThreadSnapshot.self, from: Data(narrowJSON.utf8))
    let refreshed = await sync.seed(threadId: "thr_narrow", snapshot: narrow, authoritative: true)
    #expect(refreshed?.projection?.visibleTurnItems.map(\.sourceItemId) == ["item-3", "item-4"])
    #expect(refreshed?.hasMoreHistory == true)
    let nextReq = try #require(await sync.currentHistoryRequest())
    #expect(nextReq.cursor == "cur-before-3")
    #expect(nextReq.generation > req.generation)
  }
}
