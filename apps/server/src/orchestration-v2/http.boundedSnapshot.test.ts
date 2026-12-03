import * as NodeZlib from "node:zlib";
import { assert, it } from "@effect/vitest";
import { describe } from "vite-plus/test";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthOrchestrationReadScope,
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
  EventId,
  MessageId,
  NodeId,
  ORCHESTRATION_PROTOCOL_HEADER,
  ORCHESTRATION_PROTOCOL_VERSION,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadHistoryPage,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as TurnItemBodyRecap from "./TurnItemBodyRecap.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as EventStoreV2 from "./EventStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as OrchestrationHttp from "./http.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import { buildBoundedThreadProjection, bytesOfJson } from "./threadHistoryPaging.ts";
import { projectThreadProjectionForWire } from "./WireProjection.ts";

class OrchestrationTestApi extends HttpApi.make("environment").add(
  EnvironmentHttpApi.groups.orchestration,
) {}

const PROJECT_ID = ProjectId.make("project:http-bounded-test");
const THREAD_ID = ThreadId.make("thread:http-bounded-test");
const PROVIDER_INSTANCE_ID = ProviderInstanceId.make("codex");
const DRIVER = ProviderDriverKind.make("codex");
const MODEL_SELECTION = { instanceId: PROVIDER_INSTANCE_ID, model: "gpt-5.4" };

const decodeBoundedSnapshot = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadBoundedSnapshot)),
);
const decodeHistoryPage = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage)),
);

const encodeUnknownJsonString = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

function seedThread(turnCount: number, itemsPerTurn: number) {
  return Effect.gen(function* () {
    const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
    const sql = yield* SqlClient.SqlClient;
    const baseMs = Date.UTC(2026, 11, 1, 12, 0, 0);
    const createdAt = DateTime.makeUnsafe(baseMs);

    yield* projectionStore.apply({
      id: EventId.make(`event:${THREAD_ID}:created`),
      type: "thread.created",
      threadId: THREAD_ID,
      occurredAt: createdAt,
      payload: {
        createdBy: "user",
        creationSource: "web",
        id: THREAD_ID,
        projectId: PROJECT_ID,
        title: "Bounded snapshot HTTP test",
        providerInstanceId: PROVIDER_INSTANCE_ID,
        modelSelection: MODEL_SELECTION,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: "main",
        worktreePath: null,
        activeProviderThreadId: null,
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: THREAD_ID },
        forkedFrom: null,
        createdAt,
        updatedAt: createdAt,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      },
    });

    let ordinal = 1;
    for (let turn = 0; turn < turnCount; turn += 1) {
      const runId = RunId.make(`run-${turn}`);
      const nodeId = NodeId.make(`node-${turn}`);
      const runAt = DateTime.makeUnsafe(baseMs + (turn * (itemsPerTurn + 2) + 1) * 1000);
      const runIso = DateTime.formatIso(runAt);

      yield* projectionStore.apply({
        id: EventId.make(`event:${runId}:created`),
        type: "run.created",
        threadId: THREAD_ID,
        runId,
        nodeId,
        driver: DRIVER,
        occurredAt: runAt,
        payload: {
          id: runId,
          threadId: THREAD_ID,
          ordinal: turn + 1,
          providerInstanceId: PROVIDER_INSTANCE_ID,
          modelSelection: MODEL_SELECTION,
          providerThreadId: null,
          userMessageId: MessageId.make(`msg-u-${turn}`),
          rootNodeId: nodeId,
          activeAttemptId: null,
          status: "completed",
          requestedAt: runAt,
          startedAt: runAt,
          completedAt: runAt,
          checkpointId: null,
          contextHandoffId: null,
        },
      });

      const rows: Array<Record<string, unknown>> = [];
      const pushItem = (id: string, item: Record<string, unknown>) => {
        const myOrdinal = ordinal++;
        const itemStatus = typeof item.status === "string" ? item.status : "completed";
        rows.push({
          turn_item_id: id,
          thread_id: THREAD_ID,
          run_id: runId,
          node_id: null,
          provider_thread_id: null,
          provider_turn_id: null,
          parent_item_id: null,
          ordinal: myOrdinal,
          type: item.type,
          status: itemStatus,
          updated_at: runIso,
          payload_json: encodeUnknownJsonString({
            id,
            threadId: THREAD_ID,
            runId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: myOrdinal,
            status: itemStatus,
            title: null,
            startedAt: runIso,
            completedAt: runIso,
            updatedAt: runIso,
            ...item,
          }),
        });
      };

      pushItem(`item-t${turn}-0`, {
        type: "user_message",
        createdBy: "user",
        creationSource: "web",
        messageId: `msg-u-${turn}`,
        inputIntent: "turn_start",
        text: `User prompt ${turn} with enough text to exercise gzip and compact snapshots.`,
        attachments: [],
      });

      if (turn === 0) {
        pushItem(`item-t0-interrupt`, {
          type: "run_interrupt_request",
          status: "pending",
          message: "Stopped to steer",
        });
      }

      for (let idx = 1; idx < itemsPerTurn; idx += 1) {
        if (idx === itemsPerTurn - 1) {
          pushItem(`item-t${turn}-${idx}`, {
            type: "assistant_message",
            messageId: `msg-a-${turn}`,
            text: `Assistant reply for turn ${turn}. `.repeat(12),
            streaming: false,
          });
        } else {
          pushItem(`item-t${turn}-${idx}`, {
            type: "command_execution",
            input: `step ${turn}-${idx}`,
            output: "ok ".repeat(40),
            exitCode: 0,
          });
        }
      }

      yield* sql`INSERT INTO orchestration_v2_projection_turn_items ${sql.insert(rows)}`;
    }
  });
}

function makeTestHttpLayer() {
  const sqliteLayer = SqlitePersistence.layerMemory;
  const projectionLayer = ProjectionStore.layer.pipe(Layer.provide(sqliteLayer));
  const persistenceEventStoreLayer = OrchestrationEventStore.layer.pipe(Layer.provide(sqliteLayer));
  const eventStoreV2Layer = EventStoreV2.layer.pipe(Layer.provide(sqliteLayer));

  const threadManagementLayer = Layer.effect(
    ThreadManagementService.ThreadManagementService,
    Effect.gen(function* () {
      const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
      const eventStore = yield* OrchestrationEventStore.OrchestrationEventStore;
      return {
        getThreadSnapshotWindow: (
          threadId: ThreadId,
          options: Parameters<ProjectionStore.ProjectionStoreV2Shape["getThreadSnapshotWindow"]>[1],
        ) =>
          Effect.gen(function* () {
            const window = yield* projectionStore.getThreadSnapshotWindow(threadId, options);
            const snapshotSequence = yield* eventStore.latestApplicationSequence;
            return {
              ...window,
              snapshotSequence,
            };
          }),
        getThreadSnapshot: (threadId: ThreadId) =>
          Effect.gen(function* () {
            const projection = yield* projectionStore.getThreadProjection(threadId);
            const snapshotSequence = yield* eventStore.latestApplicationSequence;
            return { projection, snapshotSequence };
          }),
      } as unknown as ThreadManagementService.ThreadManagementServiceShape;
    }),
  ).pipe(Layer.provide(Layer.mergeAll(projectionLayer, persistenceEventStoreLayer)));

  const authStub = Layer.succeed(EnvironmentAuthenticatedAuth, (httpEffect) =>
    Effect.provideService(httpEffect, EnvironmentAuthenticatedPrincipal, {
      sessionId: "session:test",
      subject: "test-user",
      role: "owner",
      nodeId: NodeId.make("node:test"),
      scopes: new Set([AuthOrchestrationReadScope]),
    } as never),
  );

  const projectStoreStub = Layer.succeed(ProjectStore.ProjectStoreV2, {} as never);
  const enrichmentStub = Layer.succeed(
    ProjectEnrichmentService.ProjectEnrichmentService,
    {} as never,
  );

  const apiRoutes = HttpApiBuilder.layer(OrchestrationTestApi).pipe(
    Layer.provide(OrchestrationHttp.layer),
    Layer.provide(
      Layer.mergeAll(
        sqliteLayer,
        projectionLayer,
        persistenceEventStoreLayer,
        threadManagementLayer,
        authStub,
        projectStoreStub,
        enrichmentStub,
      ),
    ),
  );

  return HttpRouter.serve(apiRoutes, { disableListenLog: true }).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(
      Layer.mergeAll(sqliteLayer, projectionLayer, eventStoreV2Layer, NodeServices.layer),
    ),
  );
}

describe("bytesOfJson", () => {
  it("matches Buffer.byteLength(JSON.stringify(value), 'utf8') exactly across edge cases", () => {
    const cases: unknown[] = [
      null,
      true,
      false,
      0,
      -42,
      12.5,
      "",
      "hello world",
      'quotes " and \\ backslash \n \r \t \b \f \u0000 \u001f',
      "emoji 🚀🔥 and cyrillic Привет and cjk 日本語",
      [1, "two", null, undefined, { a: 1, b: undefined, c: "x" }],
      {
        id: "item-1",
        createdAt: DateTime.makeUnsafe(Date.UTC(2026, 11, 1, 12, 0, 0)),
        nested: { arr: [{ k: 'v\n"\\' }, NaN, Infinity, -Infinity] },
      },
    ];
    for (const value of cases) {
      const expected = Buffer.byteLength(JSON.stringify(value), "utf8");
      assert.equal(bytesOfJson(value), expected);
    }
  });
});

describe("orchestration-v2 HTTP bounded snapshot & history optimizations", () => {
  it.effect(
    "supports legacy format, compact=1 exact reconstruction, query clamping, gzip, ETag 304, and invalidation on update",
    () =>
      Effect.gen(function* () {
        const services = yield* Layer.build(makeTestHttpLayer());
        const sql = Context.get(services, SqlClient.SqlClient);
        const projectionStore = Context.get(services, ProjectionStore.ProjectionStoreV2);
        const client = Context.get(services, HttpClient.HttpClient);

        yield* seedThread(8, 6).pipe(
          Effect.provideService(ProjectionStore.ProjectionStoreV2, projectionStore),
          Effect.provideService(SqlClient.SqlClient, sql),
        );

        const protocolGet = (url: string) =>
          HttpClientRequest.get(url).pipe(
            HttpClientRequest.setHeader(
              ORCHESTRATION_PROTOCOL_HEADER,
              String(ORCHESTRATION_PROTOCOL_VERSION),
            ),
          );

        // 1. Legacy call (no compact / custom bounds): full projection.turnItems intact
        const legacyRes = yield* client.execute(
          protocolGet(
            `/api/orchestration/threads/${encodeURIComponent(THREAD_ID)}/bounded?boundLongTurns=1`,
          ),
        );
        const legacyText = yield* legacyRes.text;
        assert.equal(legacyRes.status, 200, `Expected 200, got ${legacyRes.status}: ${legacyText}`);
        const legacyEtag = legacyRes.headers["etag"];
        assert.isDefined(legacyEtag);
        assert.include(legacyRes.headers["vary"] ?? "", "Accept-Encoding");
        const legacyBody = decodeBoundedSnapshot(legacyText);
        assert.isAbove(legacyBody.projection.visibleTurnItems.length, 0);
        assert.isAtLeast(
          legacyBody.projection.turnItems.length,
          legacyBody.projection.visibleTurnItems.length,
        );

        // 2. Compact call with explicit bounds (maxUserTurns=3&maxTurnItems=12): smaller payload, exact reconstruction
        const compactUrl = `/api/orchestration/threads/${encodeURIComponent(THREAD_ID)}/bounded?boundLongTurns=1&compact=1&maxUserTurns=3&maxTurnItems=12`;
        const fullBoundedUrl = `/api/orchestration/threads/${encodeURIComponent(THREAD_ID)}/bounded?boundLongTurns=1&maxUserTurns=3&maxTurnItems=12`;

        const fullBoundedRes = yield* client.execute(protocolGet(fullBoundedUrl));
        assert.equal(fullBoundedRes.status, 200);
        const fullBoundedText = yield* fullBoundedRes.text;
        const fullBounded = decodeBoundedSnapshot(fullBoundedText);

        const compactRes = yield* client.execute(protocolGet(compactUrl));
        assert.equal(compactRes.status, 200);
        const compactEtag = compactRes.headers["etag"];
        assert.isDefined(compactEtag);
        assert.notEqual(compactEtag, fullBoundedRes.headers["etag"]);
        const compactText = yield* compactRes.text;
        const compact = decodeBoundedSnapshot(compactText);

        // Compact payload must be significantly smaller than non-compact for the same window
        assert.isBelow(compactText.length, fullBoundedText.length * 0.7);
        assert.equal(
          compact.projection.visibleTurnItems.length,
          fullBounded.projection.visibleTurnItems.length,
        );
        assert.equal(compact.hasMoreHistory, fullBounded.hasMoreHistory);
        assert.equal(compact.historyCursor, fullBounded.historyCursor);

        // Reconstruct turnItems from compact (local visibleTurnItems + remaining projection.turnItems)
        const reconstructedMap = new Map<string, (typeof compact.projection.turnItems)[number]>();
        for (const row of compact.projection.visibleTurnItems) {
          if (row.visibility === "local" || row.sourceThreadId === THREAD_ID) {
            reconstructedMap.set(row.item.id, row.item);
          }
        }
        for (const item of compact.projection.turnItems) {
          if (!reconstructedMap.has(item.id)) {
            reconstructedMap.set(item.id, item);
          }
        }
        const expectedIds = new Set(fullBounded.projection.turnItems.map((i) => i.id));
        const actualIds = new Set(reconstructedMap.keys());
        assert.deepEqual([...actualIds].sort(), [...expectedIds].sort());
        // Local visible items are deduplicated out of projection.turnItems in compact mode
        assert.isBelow(
          compact.projection.turnItems.length,
          fullBounded.projection.turnItems.length,
        );

        // 3. ETag / If-None-Match -> 304 Not Modified (and cache hit)
        const notModifiedRes = yield* client.execute(
          protocolGet(compactUrl).pipe(HttpClientRequest.setHeader("If-None-Match", compactEtag!)),
        );
        assert.equal(notModifiedRes.status, 304);
        assert.equal(notModifiedRes.headers["etag"], compactEtag);
        const notModifiedText = yield* notModifiedRes.text;
        assert.equal(notModifiedText, "");

        // 4. Gzip compression when Accept-Encoding: gzip is sent
        const gzipRes = yield* client.execute(
          protocolGet(compactUrl).pipe(HttpClientRequest.setHeader("Accept-Encoding", "gzip")),
        );
        assert.equal(gzipRes.status, 200);
        assert.equal(gzipRes.headers["content-encoding"], "gzip");
        const wireContentLength = Number(gzipRes.headers["content-length"] ?? "0");
        assert.isAbove(wireContentLength, 0);
        assert.isBelow(wireContentLength, Buffer.byteLength(compactText, "utf8"));
        const gzipBytes = new Uint8Array(yield* gzipRes.arrayBuffer);
        const decompressed =
          gzipBytes[0] === 0x1f && gzipBytes[1] === 0x8b
            ? NodeZlib.gunzipSync(gzipBytes).toString("utf8")
            : Buffer.from(gzipBytes).toString("utf8");
        assert.equal(decompressed, compactText);

        // 5. History paging endpoint also supports gzip and decodes cleanly
        assert.isNotNull(compact.historyCursor);
        const pageUrl = `/api/orchestration/threads/${encodeURIComponent(THREAD_ID)}/history?cursor=${encodeURIComponent(compact.historyCursor!)}`;
        const pageRes = yield* client.execute(
          protocolGet(pageUrl).pipe(HttpClientRequest.setHeader("Accept-Encoding", "gzip")),
        );
        assert.equal(pageRes.status, 200);
        assert.equal(pageRes.headers["content-encoding"], "gzip");
        const pageBytes = new Uint8Array(yield* pageRes.arrayBuffer);
        const pageJson =
          pageBytes[0] === 0x1f && pageBytes[1] === 0x8b
            ? NodeZlib.gunzipSync(pageBytes).toString("utf8")
            : Buffer.from(pageBytes).toString("utf8");
        const decodedPage = decodeHistoryPage(pageJson);
        assert.isAbove(decodedPage.items.length, 0);

        // 6. Mutating the thread invalidates the ETag and LRU cache immediately
        const newAt = DateTime.makeUnsafe(Date.UTC(2026, 11, 1, 13, 0, 0));
        const newIso = DateTime.formatIso(newAt);
        const newRunId = RunId.make("run-99");
        const newNodeId = NodeId.make("node-99");
        yield* projectionStore
          .apply({
            id: EventId.make("event:run-99:created"),
            type: "run.created",
            threadId: THREAD_ID,
            runId: newRunId,
            nodeId: newNodeId,
            driver: DRIVER,
            occurredAt: newAt,
            payload: {
              id: newRunId,
              threadId: THREAD_ID,
              ordinal: 99,
              providerInstanceId: PROVIDER_INSTANCE_ID,
              modelSelection: MODEL_SELECTION,
              providerThreadId: null,
              userMessageId: MessageId.make("msg-fresh-1"),
              rootNodeId: newNodeId,
              activeAttemptId: null,
              status: "completed",
              requestedAt: newAt,
              startedAt: newAt,
              completedAt: newAt,
              checkpointId: null,
              contextHandoffId: null,
            },
          })
          .pipe(Effect.provideService(ProjectionStore.ProjectionStoreV2, projectionStore));
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items ${sql.insert([
          {
            turn_item_id: "item-fresh-1",
            thread_id: THREAD_ID,
            run_id: newRunId,
            node_id: null,
            provider_thread_id: null,
            provider_turn_id: null,
            parent_item_id: null,
            ordinal: 999,
            type: "user_message",
            status: "completed",
            updated_at: newIso,
            payload_json: encodeUnknownJsonString({
              id: "item-fresh-1",
              threadId: THREAD_ID,
              runId: newRunId,
              nodeId: null,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 999,
              status: "completed",
              title: null,
              startedAt: newIso,
              completedAt: newIso,
              updatedAt: newIso,
              type: "user_message",
              createdBy: "user",
              creationSource: "web",
              messageId: "msg-fresh-1",
              inputIntent: "turn_start",
              text: "Brand new message after cache",
              attachments: [],
            }),
          },
        ])}`;

        const freshRes = yield* client.execute(
          protocolGet(compactUrl).pipe(HttpClientRequest.setHeader("If-None-Match", compactEtag!)),
        );
        assert.equal(freshRes.status, 200);
        assert.notEqual(freshRes.headers["etag"], compactEtag);
        const freshBody = decodeBoundedSnapshot(yield* freshRes.text);
        assert.isTrue(
          freshBody.projection.visibleTurnItems.some((row) => row.item.id === "item-fresh-1"),
        );

        // 7. Same-sequence in-place payload_json UPDATE via TurnItemBodyRecap must
        // invalidate ETag + LRU cache instead of returning stale 304/200 bytes.
        const recapItemId = TurnItemId.make("item-recap-cmd-1");
        const oldIso = DateTime.makeUnsafe(Date.UTC(2026, 10, 1, 12, 0, 0));
        const hugeOutput = "L".repeat(80_000);
        yield* projectionStore.apply({
          id: EventId.make(`event:${THREAD_ID}:recap-cmd`),
          type: "turn-item.updated",
          threadId: THREAD_ID,
          occurredAt: oldIso,
          payload: {
            id: recapItemId,
            threadId: THREAD_ID,
            runId: RunId.make("run:99"),
            nodeId: NodeId.make("node:99"),
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 999_999,
            type: "command_execution",
            status: "completed",
            title: null,
            input: "cat huge.log",
            output: hugeOutput,
            startedAt: oldIso,
            completedAt: oldIso,
            updatedAt: oldIso,
          },
        });
        const beforeRecapItem = yield* projectionStore.getTurnItem({
          threadId: THREAD_ID,
          itemId: recapItemId,
        });
        assert.equal(
          beforeRecapItem?.type === "command_execution" ? beforeRecapItem.output?.length : null,
          hugeOutput.length,
        );
        const beforeRecapRes = yield* client.execute(protocolGet(compactUrl));
        assert.equal(beforeRecapRes.status, 200);
        const etagBeforeRecap = beforeRecapRes.headers["etag"];
        assert.isString(etagBeforeRecap);
        const beforeRecapBody = decodeBoundedSnapshot(yield* beforeRecapRes.text);
        assert.isTrue(
          beforeRecapBody.projection.visibleTurnItems.some((row) => row.item.id === recapItemId),
        );

        const recapResult = yield* TurnItemBodyRecap.runTurnItemBodyRecap({
          historyDays: 7,
          nowMs: Date.UTC(2026, 11, 20, 0, 0, 0),
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        assert.isAtLeast(recapResult.cappedItemCount, 1);

        const afterRecapRes = yield* client.execute(
          protocolGet(compactUrl).pipe(
            HttpClientRequest.setHeader("If-None-Match", etagBeforeRecap!),
          ),
        );
        assert.equal(afterRecapRes.status, 200);
        assert.notEqual(afterRecapRes.headers["etag"], etagBeforeRecap);
        const afterRecapBody = decodeBoundedSnapshot(yield* afterRecapRes.text);
        assert.isTrue(
          afterRecapBody.projection.visibleTurnItems.some((row) => row.item.id === recapItemId),
        );
        const recappedItem = yield* projectionStore.getTurnItem({
          threadId: THREAD_ID,
          itemId: recapItemId,
        });
        assert.isBelow(
          recappedItem?.type === "command_execution"
            ? (recappedItem.output?.length ?? 999_999)
            : 999_999,
          hugeOutput.length,
        );

        // 7b. Finding 3 regression: mutating a shared bound provider_session from another thread
        // must fan out and immediately invalidate THREAD_ID's bounded snapshot ETag + LRU cache.
        const etagBeforeSession = afterRecapRes.headers["etag"];
        assert.isString(etagBeforeSession);
        const sharedSessionId = ProviderSessionId.make("ps-bound-1");
        const otherThreadId = ThreadId.make("thread:http-bounded-other");
        const nowSessionAt = DateTime.makeUnsafe(Date.UTC(2026, 11, 20, 1, 0, 0));
        const makeSession = (status: "running" | "waiting") => ({
          id: sharedSessionId,
          driver: DRIVER,
          providerInstanceId: PROVIDER_INSTANCE_ID,
          status,
          cwd: "/tmp/bench",
          model: "gpt-5",
          capabilities: CodexProviderCapabilitiesV2,
          createdAt: nowSessionAt,
          updatedAt: nowSessionAt,
          lastError: null,
        });
        yield* projectionStore.apply({
          id: EventId.make(`event:${THREAD_ID}:ps-attach`),
          type: "provider-session.attached",
          threadId: THREAD_ID,
          occurredAt: nowSessionAt,
          payload: makeSession("running"),
        });
        const afterBindRes = yield* client.execute(
          protocolGet(compactUrl).pipe(
            HttpClientRequest.setHeader("If-None-Match", etagBeforeSession!),
          ),
        );
        const afterBindBody = yield* afterBindRes.text;
        assert.equal(
          afterBindRes.status,
          200,
          `Expected 200 after bind, got ${afterBindRes.status}: ${afterBindBody}`,
        );
        const etagAfterBind = afterBindRes.headers["etag"];
        assert.notEqual(etagAfterBind, etagBeforeSession);

        // Update the shared provider_session via another thread; fan-out must bump THREAD_ID.
        yield* projectionStore.apply({
          id: EventId.make(`event:${otherThreadId}:ps-update`),
          type: "provider-session.updated",
          threadId: otherThreadId,
          occurredAt: nowSessionAt,
          payload: makeSession("waiting"),
        });
        const afterSessionUpdateRes = yield* client.execute(
          protocolGet(compactUrl).pipe(
            HttpClientRequest.setHeader("If-None-Match", etagAfterBind!),
          ),
        );
        assert.equal(afterSessionUpdateRes.status, 200);
        assert.notEqual(afterSessionUpdateRes.headers["etag"], etagAfterBind);
        const afterSessionUpdateBody = decodeBoundedSnapshot(yield* afterSessionUpdateRes.text);
        const updatedSession = afterSessionUpdateBody.projection.providerSessions.find(
          (s) => s.id === sharedSessionId,
        );
        assert.equal(updatedSession?.status, "waiting");

        // 8. RFC 9110 Accept-Encoding negotiation: reject unacceptable encodings with 406,
        // and force gzip when identity is disallowed even on small payloads.
        const notAcceptableRes = yield* client.execute(
          protocolGet(compactUrl).pipe(
            HttpClientRequest.setHeader("Accept-Encoding", "br, identity;q=0"),
          ),
        );
        assert.equal(notAcceptableRes.status, 406);

        const wildcardZeroRes = yield* client.execute(
          protocolGet(compactUrl).pipe(HttpClientRequest.setHeader("Accept-Encoding", "*;q=0")),
        );
        assert.equal(wildcardZeroRes.status, 406);

        const gzipOnlyRes = yield* client.execute(
          protocolGet(compactUrl).pipe(
            HttpClientRequest.setHeader("Accept-Encoding", "gzip, identity;q=0"),
          ),
        );
        assert.equal(gzipOnlyRes.status, 200);
        assert.equal(gzipOnlyRes.headers["content-encoding"], "gzip");

        // Also sanity-check direct buildBoundedThreadProjection compact helper
        const directProjection = yield* projectionStore.getThreadProjection(THREAD_ID);
        const directWire = projectThreadProjectionForWire(directProjection);
        const compactDirect = buildBoundedThreadProjection({
          projection: directWire,
          snapshotSequence: 0,
          compact: true,
        });
        assert.isBelow(compactDirect.projection.turnItems.length, directWire.turnItems.length);
      }).pipe(Effect.scoped),
  );
});
