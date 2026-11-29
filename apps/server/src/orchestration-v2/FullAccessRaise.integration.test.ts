/**
 * A raise into Full access judges waiting cards by persisted order (1550
 * AC-10, review round 3).
 *
 * The real orchestrator records, while it applies `thread.runtime-mode.set`,
 * the cards waiting on the thread and on the provider's own subagents. Full
 * access then leaves those with the person after a raise by code and accepts
 * every card that came after, whatever the clocks said: a card in the same
 * millisecond as the raise, or a clock stepped back, changes nothing.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type CardAnswerProvenance,
  CommandId,
  EventId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";

import { systemAnswerProvenance } from "../auth/answerProvenance.ts";

import * as ServerConfig from "../config.ts";
import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import * as ServerSettings from "../serverSettings.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as FullAccessApprovals from "./FullAccessApprovals.ts";
import * as EventSink from "./EventSink.ts";
import {
  CARD_NO_LONGER_WAITING,
  commitPreconditionOf,
  FULL_ACCESS_NO_LONGER_COVERS,
} from "./FullAccessCommit.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { makeSubagentChildThread } from "./SubagentProjection.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const instanceId = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project:full-access-order");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for card answers"),
} as ProviderAdapterV2Shape;
const layerDatabase = fixtureProjectDatabase([projectId]);
const layerOrchestrator = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "full-access-order" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
  ServerConfig.layerTest(process.cwd(), { prefix: "studio-full-access-order-" }).pipe(
    Layer.provideMerge(NodeServices.layer),
  ),
);
const layerReactor = FullAccessApprovals.layer.pipe(
  Layer.provideMerge(ThreadManagementService.layer),
  Layer.provide(ProjectStore.layer.pipe(Layer.provide(layerDatabase))),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provideMerge(layerOrchestrator),
);

const CODE: CardAnswerProvenance = { presence: "code", route: "fleet-window" };
const PERSON: CardAnswerProvenance = { presence: "person", route: "own-app" };
let threadCount = 0;

/** A Supervised thread with a live provider session, as a card needs to be answered. */
const openThread = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const name = `order-${(threadCount += 1)}`;
  const threadId = ThreadId.make(`thread:${name}`);
  const sessionId = ProviderSessionId.make(`session:${name}`);
  const now = yield* DateTime.now;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make(`create:${name}`),
    threadId,
    projectId,
    title: name,
    modelSelection: { instanceId, model: "gpt-5.1-codex" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  yield* attachSession(threadId, sessionId, now);
  return { threadId, sessionId, name };
});

const attachSession = (threadId: ThreadId, sessionId: ProviderSessionId, now: DateTime.Utc) =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* projections.apply({
      id: EventId.make(`attach:${threadId}`),
      type: "provider-session.attached",
      threadId,
      occurredAt: now,
      payload: {
        id: sessionId,
        driver: adapter.driver,
        providerInstanceId: instanceId,
        status: "ready",
        cwd: "/repo",
        model: "gpt-5.1-codex",
        capabilities: CodexProviderCapabilitiesV2,
        createdAt: now,
        updatedAt: now,
        lastError: null,
      },
    });
  });

/** A tool approval recorded on the thread now, stamped with `createdAt` (any clock's reading). */
const addCard = (
  thread: { readonly threadId: ThreadId; readonly sessionId: ProviderSessionId },
  name: string,
  createdAt: DateTime.Utc,
) =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { threadId } = thread;
    const requestId = RuntimeRequestId.make(`request:${name}`);
    const nodeId = NodeId.make(`node:${name}`);
    yield* projections.apply({
      id: EventId.make(`request:${name}`),
      type: "runtime-request.updated",
      threadId,
      occurredAt: createdAt,
      payload: {
        id: requestId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        responseCapability: { type: "live", providerSessionId: thread.sessionId },
        createdAt,
        resolvedAt: null,
      },
    });
    yield* projections.apply({
      id: EventId.make(`node:${name}`),
      type: "node.updated",
      threadId,
      occurredAt: createdAt,
      payload: {
        id: nodeId,
        threadId,
        runId: null,
        parentNodeId: null,
        rootNodeId: nodeId,
        kind: "approval_request",
        status: "waiting",
        countsForRun: false,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        runtimeRequestId: requestId,
        checkpointScopeId: null,
        startedAt: createdAt,
        completedAt: null,
      },
    });
    yield* projections.apply({
      id: EventId.make(`item:${name}`),
      type: "turn-item.updated",
      threadId,
      occurredAt: createdAt,
      payload: {
        id: TurnItemId.make(`item:${name}`),
        threadId,
        runId: null,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "waiting",
        title: null,
        startedAt: createdAt,
        completedAt: null,
        updatedAt: createdAt,
        requestId,
        type: "approval_request",
        requestKind: "command",
        options: [
          { decision: "decline", label: "Decline" },
          { decision: "accept", label: "Approve" },
        ],
      },
    });
    return requestId;
  });

/** A provider's own subagent of `parent`, with a live session, asking under the parent's mode. */
const openNativeChild = (parent: { readonly threadId: ThreadId; readonly name: string }) =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const now = yield* DateTime.now;
    const parentThread = (yield* projections.getThreadRecords(parent.threadId, [])).thread;
    const childThreadId = ThreadId.make(`${parent.threadId}:native-child`);
    const taskNodeId = NodeId.make(`node:${parent.name}:task`);
    yield* projections.apply({
      id: EventId.make(`child:${parent.name}`),
      type: "thread.created",
      threadId: childThreadId,
      occurredAt: now,
      payload: makeSubagentChildThread({
        parentThread,
        childThreadId,
        parentNodeId: taskNodeId,
        activeProviderThreadId: null,
        providerInstanceId: instanceId,
        modelSelection: parentThread.modelSelection,
        title: "native child",
        now,
        createdBy: "agent",
        creationSource: "provider",
      }),
    });
    yield* projections.apply({
      id: EventId.make(`subagent:${parent.name}`),
      type: "subagent.updated",
      threadId: parent.threadId,
      occurredAt: now,
      payload: {
        id: taskNodeId,
        threadId: parent.threadId,
        runId: null,
        parentNodeId: taskNodeId,
        origin: "provider_native",
        createdBy: "agent",
        driver: adapter.driver,
        providerInstanceId: instanceId,
        providerThreadId: null,
        childThreadId,
        nativeTaskRef: null,
        prompt: "look around",
        title: null,
        model: null,
        status: "running",
        result: null,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
      },
    });
    const childSession = ProviderSessionId.make(`session:${parent.name}:child`);
    yield* attachSession(childThreadId, childSession, now);
    return { threadId: childThreadId, sessionId: childSession };
  });

const raise = (threadId: ThreadId, by: CardAnswerProvenance | undefined, tag: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make(`raise:${threadId}:${tag}`),
      threadId,
      runtimeMode: "full-access",
      ...(by === undefined ? {} : { raisedBy: by }),
    });
  });

const statusOf = (threadId: ThreadId, requestId: RuntimeRequestId) =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const records = yield* threads.getThreadRecords(threadId, ["runtimeRequests"]);
    return records.runtimeRequests.find((request) => request.id === requestId)?.status;
  });

const raiseOf = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    return (yield* threads.getThreadRecords(threadId, [])).thread.fullAccessRaise;
  });

const sweep = Effect.gen(function* () {
  const reactor = yield* FullAccessApprovals.FullAccessApprovals;
  yield* reactor.sweep();
});

describe("Full access judges waiting cards by persisted order (review round 3)", () => {
  it.effect.each([
    { label: "a code raise", by: CODE },
    { label: "an unnamed raise", by: undefined },
  ])("$label in the same millisecond leaves the earlier card waiting", ({ by }) =>
    Effect.gen(function* () {
      const thread = yield* openThread;
      // The test clock never moves: the card, the raise and the later card share one millisecond.
      const now = yield* DateTime.now;
      const before = yield* addCard(thread, `${thread.name}-before`, now);
      yield* raise(thread.threadId, by, "same-ms");
      assert.deepEqual((yield* raiseOf(thread.threadId))?.pendingAtRaise, [before]);
      const after = yield* addCard(thread, `${thread.name}-after`, now);
      yield* sweep;
      assert.equal(yield* statusOf(thread.threadId, before), "pending");
      assert.equal(yield* statusOf(thread.threadId, after), "resolved");
    }).pipe(Effect.provide(layerReactor)),
  );

  it.effect("a clock stepped back leaves the waiting card with the person", () =>
    Effect.gen(function* () {
      const thread = yield* openThread;
      const now = yield* DateTime.now;
      // Stamped a minute after the raise reads, though it waited from before it.
      const before = yield* addCard(
        thread,
        `${thread.name}-before`,
        DateTime.add(now, { minutes: 1 }),
      );
      yield* raise(thread.threadId, CODE, "stepped-back");
      // Stamped a minute before the raise reads, though it came after it.
      const after = yield* addCard(
        thread,
        `${thread.name}-after`,
        DateTime.subtract(now, { minutes: 1 }),
      );
      yield* sweep;
      assert.equal(yield* statusOf(thread.threadId, before), "pending");
      assert.equal(yield* statusOf(thread.threadId, after), "resolved");
    }).pipe(Effect.provide(layerReactor)),
  );

  it.effect("a person's raise accepts the card that waited", () =>
    Effect.gen(function* () {
      const thread = yield* openThread;
      const now = yield* DateTime.now;
      const before = yield* addCard(thread, `${thread.name}-before`, now);
      yield* raise(thread.threadId, PERSON, "person");
      yield* sweep;
      assert.equal(yield* statusOf(thread.threadId, before), "resolved");
    }).pipe(Effect.provide(layerReactor)),
  );

  it.effect("a card waiting on the provider's own subagent is listed with its parent's raise", () =>
    Effect.gen(function* () {
      const parent = yield* openThread;
      const child = yield* openNativeChild(parent);
      const childThreadId = child.threadId;
      const now = yield* DateTime.now;
      const waiting = yield* addCard(child, `${parent.name}-child-before`, now);
      yield* raise(parent.threadId, CODE, "parent");
      assert.deepEqual((yield* raiseOf(parent.threadId))?.pendingAtRaise, [waiting]);
      const later = yield* addCard(child, `${parent.name}-child-after`, now);
      yield* sweep;
      assert.equal(yield* statusOf(childThreadId, waiting), "pending");
      assert.equal(yield* statusOf(childThreadId, later), "resolved");
    }).pipe(Effect.provide(layerReactor)),
  );
});

/** The accept the Full access sweep sends, applied whenever it reaches the orchestrator. */
const acceptAsTheApp = (threadId: ThreadId, requestId: RuntimeRequestId, tag: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    return yield* Effect.exit(
      orchestrator.dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make(`server:full-access-accept:${requestId}:${tag}`),
        threadId,
        requestId,
        decision: "accept",
        answeredBy: systemAnswerProvenance(),
      }),
    );
  });

const lower = (threadId: ThreadId, tag: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make(`lower:${threadId}:${tag}`),
      threadId,
      runtimeMode: "approval-required",
      raisedBy: PERSON,
    });
  });

describe("Full access is judged again when its accept is applied (review round 5)", () => {
  it.effect("an accept that lands after the person lowered the thread is refused", () =>
    Effect.gen(function* () {
      const thread = yield* openThread;
      yield* raise(thread.threadId, PERSON, "person");
      const card = yield* addCard(thread, `${thread.name}-card`, yield* DateTime.now);
      // The sweep read Full access; the person lowers before its accept lands.
      yield* lower(thread.threadId, "lowered");
      const exit = yield* acceptAsTheApp(thread.threadId, card, "late");
      assert.isTrue(Exit.isFailure(exit));
      assert.include(String(Exit.isFailure(exit) ? exit.cause : ""), FULL_ACCESS_NO_LONGER_COVERS);
      assert.equal(yield* statusOf(thread.threadId, card), "pending");
    }).pipe(Effect.provide(layerReactor)),
  );

  it.effect("an accept that lands after a code raise listed the card as waiting is refused", () =>
    Effect.gen(function* () {
      const thread = yield* openThread;
      yield* raise(thread.threadId, PERSON, "person");
      const card = yield* addCard(thread, `${thread.name}-card`, yield* DateTime.now);
      yield* lower(thread.threadId, "lowered");
      yield* raise(thread.threadId, CODE, "code");
      assert.deepEqual((yield* raiseOf(thread.threadId))?.pendingAtRaise, [card]);
      const exit = yield* acceptAsTheApp(thread.threadId, card, "late");
      assert.isTrue(Exit.isFailure(exit));
      assert.equal(yield* statusOf(thread.threadId, card), "pending");
      // A card that came after the code raise is still the app's to accept.
      const later = yield* addCard(thread, `${thread.name}-later`, yield* DateTime.now);
      assert.isTrue(Exit.isSuccess(yield* acceptAsTheApp(thread.threadId, later, "later")));
      assert.equal(yield* statusOf(thread.threadId, later), "resolved");
    }).pipe(Effect.provide(layerReactor)),
  );
});

describe("Full access is judged where its accept is written (review round 6)", () => {
  it.effect("a subagent's accept is refused once its parent is lowered", () =>
    Effect.gen(function* () {
      const parent = yield* openThread;
      const child = yield* openNativeChild(parent);
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      yield* raise(parent.threadId, PERSON, "person");
      const card = yield* addCard(child, `${parent.name}-child-card`, yield* DateTime.now);
      const accept = {
        type: "runtime-request.respond" as const,
        commandId: CommandId.make(`server:full-access-accept:${card}`),
        threadId: child.threadId,
        requestId: card,
        decision: "accept" as const,
        answeredBy: systemAnswerProvenance(),
      };
      const check = commitPreconditionOf(projections, accept).precondition;
      assert.isDefined(check);
      assert.isNull(yield* check!);
      // The parent changes under its own lock, not the subagent's: the check
      // the sink runs in the accept's transaction reads it as it is then.
      yield* lower(parent.threadId, "lowered");
      assert.equal(yield* check!, FULL_ACCESS_NO_LONGER_COVERS);
      yield* raise(parent.threadId, CODE, "code");
      assert.equal(yield* check!, FULL_ACCESS_NO_LONGER_COVERS);
      // A person's answer, or the app's decline, carries no check.
      assert.isUndefined(
        commitPreconditionOf(projections, { ...accept, answeredBy: PERSON }).precondition,
      );
      assert.isNull(
        yield* commitPreconditionOf(projections, { ...accept, decision: "decline" }).precondition!,
      );
    }).pipe(Effect.provide(layerReactor)),
  );

  it.effect("an accept is refused where it is written once the provider cancelled its card", () =>
    Effect.gen(function* () {
      const thread = yield* openThread;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      yield* raise(thread.threadId, PERSON, "person");
      const now = yield* DateTime.now;
      const card = yield* addCard(thread, `${thread.name}-card`, now);
      const check = commitPreconditionOf(projections, {
        type: "runtime-request.respond",
        commandId: CommandId.make(`server:full-access-accept:${card}`),
        threadId: thread.threadId,
        requestId: card,
        decision: "accept",
        answeredBy: systemAnswerProvenance(),
      }).precondition!;
      assert.isNull(yield* check);
      // Planned while it waited; the provider cancels it before the accept is written.
      const request = (yield* projections.getRuntimeResponseContext(thread.threadId, card))
        .request!;
      yield* projections.apply({
        id: EventId.make(`cancel:${card}`),
        type: "runtime-request.updated",
        threadId: thread.threadId,
        occurredAt: now,
        payload: { ...request, status: "cancelled", resolvedAt: now },
      });
      assert.equal(yield* check, CARD_NO_LONGER_WAITING);
      assert.equal(yield* statusOf(thread.threadId, card), "cancelled");
    }).pipe(Effect.provide(layerReactor)),
  );

  it.effect("a refused check writes nothing", () =>
    Effect.gen(function* () {
      const thread = yield* openThread;
      const sink = yield* EventSink.EventSinkV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const card = yield* addCard(thread, `${thread.name}-card`, now);
      const request = (yield* projections.getRuntimeResponseContext(thread.threadId, card))
        .request!;
      const commit = (tag: string, precondition: string | null) =>
        Effect.exit(
          sink.commitCommand({
            commandId: CommandId.make(`server:commit-check:${card}:${tag}`),
            threadId: thread.threadId,
            commandType: "runtime-request.respond",
            precondition: Effect.succeed(precondition),
            acceptedAt: now,
            events: [
              {
                id: EventId.make(`resolve:${card}:${tag}`),
                type: "runtime-request.updated",
                threadId: thread.threadId,
                occurredAt: now,
                payload: { ...request, status: "resolved", resolvedAt: now },
              },
            ],
            effects: [],
          }),
        );
      assert.isTrue(Exit.isFailure(yield* commit("refused", FULL_ACCESS_NO_LONGER_COVERS)));
      assert.equal(yield* statusOf(thread.threadId, card), "pending");
      assert.isTrue(Exit.isSuccess(yield* commit("allowed", null)));
      assert.equal(yield* statusOf(thread.threadId, card), "resolved");
    }).pipe(Effect.provide(layerReactor)),
  );
});
