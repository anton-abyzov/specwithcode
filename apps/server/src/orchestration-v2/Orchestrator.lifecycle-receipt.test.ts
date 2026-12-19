import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  type LifecycleReceiptReport,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import { deferredResolutionBlocked } from "./DeferredThreadResolution.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { LifecycleEvidenceActivation } from "./ThreadLifecycleAcceptance.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { subscribeOrchestrationV2Shell } from "../ws.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for lifecycle receipts"),
} as ProviderAdapterV2Shape;
const projectId = ProjectId.make("project:lifecycle-receipt");
const layerDatabase = fixtureProjectDatabase([projectId]);
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "lifecycle-receipt" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

/** A thread whose only turn completed; returns its run. */
const completedThread = (name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sink = yield* EventSink.EventSinkV2;
    const threadId = ThreadId.make(`thread:receipt:${name}`);
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`receipt:${name}:create`),
      threadId,
      projectId,
      title: "Deliver the fix",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`receipt:${name}:start`),
      threadId,
      messageId: MessageId.make(`receipt:${name}:prompt`),
      text: "Ship the fix",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    const run = (yield* projections.getThreadProjection(threadId)).runs[0]!;
    const now = yield* DateTime.now;
    yield* sink.write({
      commandId: CommandId.make(`receipt:${name}:complete`),
      events: [
        {
          id: EventId.make(`receipt:${name}:complete`),
          type: "run.updated",
          threadId,
          occurredAt: now,
          payload: { ...run, status: "completed", startedAt: now, completedAt: now },
        },
      ],
    });
    return { threadId, run };
  });

const report = (now: DateTime.Utc, patch: Partial<LifecycleReceiptReport> = {}) => {
  const proof = {
    status: "verified" as const,
    reference: "https://example.test/release/1",
    observedAt: DateTime.formatIso(now),
    scopeRevision: "source-1",
  };
  return {
    kind: "code" as const,
    scope: "Fix installed in 1.0.93 and verified",
    scopeRevision: "source-1",
    validUntil: DateTime.formatIso(DateTime.add(now, { hours: 24 })),
    obligations: [],
    push: proof,
    merge: proof,
    deployment: proof,
    deliverable: proof,
    verification: proof,
    ...patch,
  } satisfies LifecycleReceiptReport;
};

const record = (threadId: ThreadId, runId: RunId, name: string, body: LifecycleReceiptReport) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    return yield* orchestrator.dispatch({
      type: "thread.lifecycle-receipt.record",
      commandId: CommandId.make(`receipt:${name}:record`),
      threadId,
      runId,
      reportedBy: "thread:completion-owner",
      report: body,
    });
  });

it.layer(layerTest)("recorded delivery evidence", (it) => {
  it.effect("binds the current request and resolves complete evidence", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const { threadId, run } = yield* completedThread("accepted");
      yield* record(threadId, run.id, "accepted", report(yield* DateTime.now));
      const thread = yield* projections.getThread(threadId);
      assert.equal(thread.settledOverride, "settled");
      assert.equal(thread.settledNote, "Delivery verified: Fix installed in 1.0.93 and verified");
      assert.equal(thread.lifecycleReceipt?.requestId, run.userMessageId);
      assert.equal(thread.lifecycleReceipt?.runId, run.id);
      assert.equal(thread.lifecycleReceipt?.acceptanceRevision, run.id);
      assert.equal(thread.lifecycleReceipt?.reportedBy, "thread:completion-owner");
    }),
  );

  it.effect("keeps outstanding obligations unresolved and persisted", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const { threadId, run } = yield* completedThread("obligation");
      const now = yield* DateTime.now;
      yield* record(
        threadId,
        run.id,
        "obligation",
        report(now, {
          deployment: { status: "pending", reason: "Waiting for the 1.0.93 release" },
          obligations: [
            {
              kind: "deployment",
              reason: "Release is held for 1.0.92.",
              owner: "release-owner",
              nextEvent: "Installed acceptance receipt",
              needsUserOutput: false,
            },
          ],
        }),
      );
      const thread = yield* projections.getThread(threadId);
      assert.isNull(thread.settledOverride);
      assert.equal(thread.lifecycleReceipt?.obligations[0]?.owner, "release-owner");
    }),
  );

  it.effect("refuses another turn, an unfinished turn and expired evidence", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId, run } = yield* completedThread("refused");
      const now = yield* DateTime.now;
      const wrongRun = yield* record(
        threadId,
        RunId.make("run:not-this-one"),
        "wrong-run",
        report(now),
      ).pipe(Effect.flip);
      assert.instanceOf(wrongRun, Orchestrator.OrchestratorDispatchError);
      const expired = yield* record(
        threadId,
        run.id,
        "expired",
        report(now, { validUntil: DateTime.formatIso(DateTime.add(now, { seconds: -1 })) }),
      ).pipe(Effect.flip);
      assert.instanceOf(expired, Orchestrator.OrchestratorDispatchError);
      // A newer request supersedes the completed turn.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("receipt:refused:follow-up"),
        threadId,
        messageId: MessageId.make("receipt:refused:follow-up"),
        text: "One more thing",
        attachments: [],
        dispatchMode: { type: "defer_start" },
        createdBy: "user",
        creationSource: "web",
      });
      const superseded = yield* record(threadId, run.id, "superseded", report(now)).pipe(
        Effect.flip,
      );
      assert.instanceOf(superseded, Orchestrator.OrchestratorDispatchError);
      const thread = yield* projections.getThread(threadId);
      assert.isUndefined(thread.lifecycleReceipt ?? undefined);
      assert.notEqual(thread.settledOverride, "settled");
    }),
  );

  it.effect("records but does not resolve a pinned thread; a reopen clears the evidence", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId, run } = yield* completedThread("pinned");
      yield* orchestrator.dispatch({
        type: "thread.pin",
        commandId: CommandId.make("receipt:pinned:pin"),
        threadId,
      });
      yield* record(threadId, run.id, "pinned", report(yield* DateTime.now));
      const pinned = yield* projections.getThread(threadId);
      assert.isNull(pinned.settledOverride);
      assert.isDefined(pinned.lifecycleReceipt ?? undefined);

      yield* orchestrator.dispatch({
        type: "thread.unsettle",
        commandId: CommandId.make("receipt:pinned:reopen"),
        threadId,
        reason: "user",
      });
      const reopened = yield* projections.getThread(threadId);
      assert.isNull(reopened.lifecycleReceipt ?? null);
      assert.equal(reopened.lifecycleRevision, "receipt:pinned:reopen");
    }),
  );
});

const autoSettle = (
  threadId: ThreadId,
  name: string,
  options: { readonly fromDeliveryReceipt?: true; readonly snapshotSequence?: number } = {},
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sink = yield* EventSink.EventSinkV2;
    return yield* Effect.exit(
      orchestrator.dispatch({
        type: "thread.auto-settle",
        commandId: CommandId.make(`receipt:${name}:auto-settle`),
        threadId,
        snapshotAt: (yield* projections.getThread(threadId)).updatedAt,
        snapshotSequence: options.snapshotSequence ?? (yield* sink.latestSequence({ threadId })),
        ...(options.fromDeliveryReceipt ? { fromDeliveryReceipt: true } : {}),
      }),
    );
  });

it.effect("automatic settlement needs no evidence while the gate is off", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { threadId } = yield* completedThread("gate-off");
    assert.equal((yield* autoSettle(threadId, "gate-off"))._tag, "Success");
    assert.equal((yield* projections.getThread(threadId)).settledOverride, "settled");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("with the gate on, automatic settlement needs current accepted evidence", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { threadId, run } = yield* completedThread("gate-on");
    assert.equal((yield* autoSettle(threadId, "gate-on-missing"))._tag, "Failure");
    yield* record(
      threadId,
      run.id,
      "gate-on-waiting",
      report(yield* DateTime.now, {
        obligations: [
          {
            kind: "review",
            reason: "Fresh-context review is pending",
            owner: "completion owner",
            nextEvent: "Review verdict",
            needsUserOutput: false,
          },
        ],
      }),
    );
    assert.equal((yield* autoSettle(threadId, "gate-on-waiting"))._tag, "Failure");
    assert.notEqual((yield* projections.getThread(threadId)).settledOverride, "settled");
  }).pipe(Effect.provide(layerTest), Effect.provideService(LifecycleEvidenceActivation, true)),
);

it.effect("retries a persisted receipt once the thread is eligible", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sink = yield* EventSink.EventSinkV2;
    const { threadId, run } = yield* completedThread("receipt-retry");
    const mode = { fromDeliveryReceipt: true } as const;
    yield* orchestrator.dispatch({
      type: "thread.pin",
      commandId: CommandId.make("receipt:receipt-retry:pin"),
      threadId,
    });
    const noCode = { status: "not_applicable", rationale: "Answer only" } as const;
    yield* record(
      threadId,
      run.id,
      "receipt-retry",
      report(yield* DateTime.now, {
        kind: "no_code",
        scope: "Delivered and verified the requested answer",
        push: noCode,
        merge: noCode,
        deployment: noCode,
      }),
    );
    const snapshotSequence = yield* sink.latestSequence({ threadId });
    assert.equal((yield* autoSettle(threadId, "receipt-retry-pinned", mode))._tag, "Failure");
    assert.isNull((yield* projections.getThread(threadId)).settledOverride);
    yield* orchestrator.dispatch({
      type: "thread.unpin",
      commandId: CommandId.make("receipt:receipt-retry:unpin"),
      threadId,
    });
    assert.equal(
      (yield* autoSettle(threadId, "receipt-retry-stale-snapshot", { ...mode, snapshotSequence }))
        ._tag,
      "Failure",
    );
    assert.equal((yield* autoSettle(threadId, "receipt-retry-accepted", mode))._tag, "Success");
    const settled = yield* projections.getThread(threadId);
    assert.equal(settled.settledOverride, "settled");
    assert.equal(
      settled.settledNote,
      "Delivery verified: Delivered and verified the requested answer",
    );
    assert.equal(settled.lifecycleReceipt?.runId, run.id);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("receipt retries reject missing evidence and protect a newer request", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { threadId, run } = yield* completedThread("receipt-protect");
    const mode = { fromDeliveryReceipt: true } as const;
    assert.equal((yield* autoSettle(threadId, "receipt-protect-missing", mode))._tag, "Failure");
    yield* orchestrator.dispatch({
      type: "thread.pin",
      commandId: CommandId.make("receipt:receipt-protect:pin"),
      threadId,
    });
    yield* record(threadId, run.id, "receipt-protect", report(yield* DateTime.now));
    yield* orchestrator.dispatch({
      type: "thread.unpin",
      commandId: CommandId.make("receipt:receipt-protect:unpin"),
      threadId,
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("receipt:receipt-protect:next"),
      threadId,
      messageId: MessageId.make("receipt:receipt-protect:next"),
      text: "One more change",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    assert.equal((yield* autoSettle(threadId, "receipt-protect-newer", mode))._tag, "Failure");
    const projection = yield* projections.getThreadProjection(threadId);
    assert.isNull(projection.thread.settledOverride);
    const newest = projection.runs.at(-1);
    assert.equal(newest?.userMessageId, "receipt:receipt-protect:next");
    assert.oneOf(newest?.status, ["queued", "preparing"]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a stored verified receipt cannot override Stop", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sink = yield* EventSink.EventSinkV2;
    const { threadId, run } = yield* completedThread("receipt-stop");
    const now = yield* DateTime.now;
    yield* sink.write({
      events: [
        {
          id: EventId.make("receipt:stop"),
          type: "turn-item.updated",
          threadId,
          occurredAt: now,
          payload: {
            id: TurnItemId.make("receipt:stop"),
            type: "run_interrupt_request",
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            status: "completed",
            title: "Interrupt requested",
            message: "Stopped",
            startedAt: now,
            completedAt: now,
            updatedAt: now,
          },
        },
      ],
    });
    yield* record(threadId, run.id, "receipt-stop", report(now));
    assert.equal(
      (yield* autoSettle(threadId, "receipt-stop", { fromDeliveryReceipt: true }))._tag,
      "Failure",
    );
    const projection = yield* projections.getThreadProjection(threadId);
    assert.isNull(projection.thread.settledOverride);
    assert.equal(projection.thread.lifecycleReceipt?.runId, run.id);
    assert.equal(projection.runs.length, 1);
    assert.equal(projection.turnItems.at(-1)?.type, "run_interrupt_request");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("receipt settlement cannot commit over a new provider approval", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sink = yield* EventSink.EventSinkV2;
    const { threadId } = yield* completedThread("receipt-race");
    const planned = yield* projections.getThread(threadId);
    const expectedThreadSequence = yield* sink.latestSequence({ threadId });
    const now = yield* DateTime.now;
    const requestId = RuntimeRequestId.make("receipt:race:approval");
    yield* sink.write({
      guardPendingUserInputCancellations: true,
      events: [
        {
          id: EventId.make("receipt:race:approval"),
          type: "runtime-request.updated",
          threadId,
          occurredAt: now,
          payload: {
            id: requestId,
            nodeId: NodeId.make("receipt:race:approval-node"),
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "command",
            status: "pending",
            responseCapability: { type: "not_resumable", reason: "Fixture" },
            createdAt: now,
            resolvedAt: null,
          },
        },
      ],
    });
    const result = yield* Effect.exit(
      sink.commitCommand({
        commandId: CommandId.make("receipt:race:commit"),
        threadId,
        commandType: "thread.auto-settle",
        expectedThreadSequence,
        acceptedAt: now,
        effects: [],
        events: [
          {
            id: EventId.make("receipt:race:settle"),
            type: "thread.settled",
            threadId,
            occurredAt: now,
            payload: { ...planned, settledOverride: "settled", settledAt: now },
          },
        ],
      }),
    );
    assert.equal(result._tag, "Failure");
    const current = yield* projections.getThreadProjection(threadId);
    assert.isNull(current.thread.settledOverride);
    assert.equal(
      current.runtimeRequests.find((request) => request.id === requestId)?.status,
      "pending",
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a steer into the turn belongs to its request", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sink = yield* EventSink.EventSinkV2;
    const threadId = ThreadId.make("thread:receipt:steered");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("receipt:steered:create"),
      threadId,
      projectId,
      title: "Deliver the fix",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("receipt:steered:start"),
      threadId,
      messageId: MessageId.make("receipt:steered:prompt"),
      text: "Ship the fix",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    const { runs, messages } = yield* projections.getThreadProjection(threadId);
    const run = runs[0]!;
    const now = yield* DateTime.now;
    const later = DateTime.add(now, { seconds: 5 });
    yield* sink.write({
      events: [
        {
          id: EventId.make("receipt:steered:running"),
          type: "run.updated",
          threadId,
          occurredAt: now,
          payload: { ...run, status: "running", startedAt: now },
        },
        {
          // A steer joins the running turn as another user message.
          id: EventId.make("receipt:steered:steer"),
          type: "message.updated",
          threadId,
          occurredAt: later,
          payload: {
            ...messages[0]!,
            id: MessageId.make("receipt:steered:steer"),
            text: "Also update the docs",
            runId: run.id,
            createdAt: later,
            updatedAt: later,
          },
        },
      ],
    });
    // Evidence is recorded after the turn, never during it.
    assert.equal(
      (yield* Effect.exit(record(threadId, run.id, "steered-early", report(now))))._tag,
      "Failure",
    );
    yield* sink.write({
      events: [
        {
          id: EventId.make("receipt:steered:complete"),
          type: "run.updated",
          threadId,
          occurredAt: later,
          payload: { ...run, status: "completed", startedAt: now, completedAt: later },
        },
      ],
    });
    yield* record(threadId, run.id, "steered", report(now));
    assert.equal((yield* projections.getThread(threadId)).settledOverride, "settled");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("judges the turn that ran last, not a queued turn cancelled before it started", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sink = yield* EventSink.EventSinkV2;
    const { threadId, run } = yield* completedThread("cancelled-queue");
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("receipt:cancelled-queue:queued"),
      threadId,
      messageId: MessageId.make("receipt:cancelled-queue:queued-prompt"),
      text: "One more change",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    const queued = (yield* projections.getThreadProjection(threadId)).runs.at(-1)!;
    const now = yield* DateTime.now;
    // While another request waits to run, nothing can be adjudicated.
    assert.equal(
      (yield* Effect.exit(record(threadId, run.id, "cancelled-queue-waiting", report(now))))._tag,
      "Failure",
    );
    yield* sink.write({
      events: [
        {
          id: EventId.make("receipt:cancelled-queue:cancel"),
          type: "run.updated",
          threadId,
          occurredAt: now,
          payload: { ...queued, status: "cancelled", startedAt: null, completedAt: now },
        },
      ],
    });
    yield* record(threadId, run.id, "cancelled-queue", report(now));
    const thread = yield* projections.getThread(threadId);
    assert.equal(thread.lifecycleReceipt?.runId, run.id);
    assert.equal(thread.settledOverride, "settled");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("settles a turn that ran last even when a higher ordinal finished first", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sink = yield* EventSink.EventSinkV2;
    const { threadId, run } = yield* completedThread("out-of-order");
    const now = yield* DateTime.now;
    // A continuation started ahead of the held queue and ended before this turn.
    yield* sink.write({
      events: [
        {
          id: EventId.make("receipt:out-of-order:ahead"),
          type: "run.updated",
          threadId,
          occurredAt: now,
          payload: {
            ...run,
            id: RunId.make("receipt:out-of-order:ahead"),
            ordinal: run.ordinal + 1,
            status: "completed",
            startedAt: DateTime.subtract(now, { minutes: 2 }),
            completedAt: DateTime.subtract(now, { minutes: 1 }),
          },
        },
      ],
    });
    yield* record(threadId, run.id, "out-of-order", report(now));
    const thread = yield* projections.getThread(threadId);
    assert.equal(thread.lifecycleReceipt?.runId, run.id);
    assert.equal(thread.settledOverride, "settled");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("projects recorded receipt into shell snapshot lifecycleSummary", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { threadId, run } = yield* completedThread("shell-summary");
    const now = yield* DateTime.now;
    yield* record(
      threadId,
      run.id,
      "shell-summary",
      report(now, {
        deployment: { status: "pending", reason: "Waiting on release train" },
        obligations: [
          {
            kind: "deployment",
            reason: "Waiting on next release window",
            owner: "thread:release-owner",
            nextEvent: "Release verification receipt",
            needsUserOutput: false,
          },
        ],
      }),
    );
    const snapshot = yield* projections.getShellSnapshot({ location: "active" });
    const shell = snapshot.threads.find((entry) => entry.id === threadId);
    assert.isDefined(shell?.lifecycleSummary);
    assert.equal(shell?.lifecycleSummary?.runId, run.id);
    assert.equal(shell?.lifecycleSummary?.obligationCount, 1);
    assert.equal(shell?.lifecycleSummary?.obligations[0]?.owner, "thread:release-owner");
    assert.equal(shell?.lifecycleSummary?.pendingGates[0]?.gate, "deployment");
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "archiving a subagent child disposes pending parent completionDelivery but preserves claimed delivery",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const sink = yield* EventSink.EventSinkV2;
      const { threadId: parentThreadId, run: parentRun } = yield* completedThread("archive-parent");
      const now = yield* DateTime.now;

      const createChildAndTask = (name: string, deliveryState: "pending" | "claimed") =>
        Effect.gen(function* () {
          const childThreadId = ThreadId.make(`thread:receipt:child:${name}`);
          const taskId = NodeId.make(`task:receipt:${name}`);
          yield* sink.write({
            events: [
              {
                id: EventId.make(`receipt:child:${name}:created`),
                type: "thread.created",
                threadId: childThreadId,
                occurredAt: now,
                payload: {
                  createdBy: "agent",
                  creationSource: "mcp",
                  id: childThreadId,
                  projectId,
                  title: `Child ${name}`,
                  providerInstanceId: instanceId,
                  modelSelection,
                  runtimeMode: "full-access",
                  interactionMode: "default",
                  branch: null,
                  worktreePath: null,
                  activeProviderThreadId: null,
                  lineage: {
                    parentThreadId,
                    relationshipToParent: "subagent",
                    rootThreadId: parentThreadId,
                  },
                  forkedFrom: {
                    type: "node",
                    nodeId: taskId,
                  },
                  createdAt: now,
                  updatedAt: now,
                  archivedAt: null,
                  settledOverride: null,
                  settledAt: null,
                  lastVisitedAt: null,
                  deletedAt: null,
                },
              },
              {
                id: EventId.make(`receipt:child:${name}:subagent`),
                type: "subagent.updated",
                threadId: parentThreadId,
                runId: parentRun.id,
                nodeId: taskId,
                driver: adapter.driver,
                providerInstanceId: instanceId,
                occurredAt: now,
                payload: {
                  id: taskId,
                  threadId: parentThreadId,
                  runId: parentRun.id,
                  parentNodeId: parentRun.rootNodeId ?? NodeId.make(`receipt:root:${name}`),
                  origin: "app_owned",
                  createdBy: "agent",
                  driver: adapter.driver,
                  providerInstanceId: instanceId,
                  providerThreadId: null,
                  childThreadId,
                  nativeTaskRef: null,
                  prompt: "Do scoped work",
                  title: `Child ${name}`,
                  model: modelSelection.model,
                  completionWake: "always",
                  completionDelivery: {
                    state: deliveryState,
                    observedByRunId: null,
                    ...(deliveryState === "claimed" ? { claimedByRunId: parentRun.id } : {}),
                  },
                  status: "completed",
                  result: "Done",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                },
              },
            ],
          });
          return { childThreadId, taskId };
        });

      const pendingChild = yield* createChildAndTask("pending", "pending");
      const claimedChild = yield* createChildAndTask("claimed", "claimed");

      const parentBefore = yield* projections.getThreadProjection(parentThreadId);
      assert.equal(deferredResolutionBlocked(parentBefore, parentRun.id), true);

      // Archive pending child -> pending completionDelivery must be disposed.
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("receipt:archive-pending-child"),
        threadId: pendingChild.childThreadId,
      });
      const afterPendingArchive = yield* projections.getThreadProjection(parentThreadId);
      const pendingTaskAfter = afterPendingArchive.subagents.find(
        (task) => task.id === pendingChild.taskId,
      );
      assert.equal(pendingTaskAfter?.completionDelivery?.state, "disposed");

      // Claimed child still keeps deferredResolutionBlocked true even after archive.
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("receipt:archive-claimed-child"),
        threadId: claimedChild.childThreadId,
      });
      const afterClaimedArchive = yield* projections.getThreadProjection(parentThreadId);
      const claimedTaskAfter = afterClaimedArchive.subagents.find(
        (task) => task.id === claimedChild.taskId,
      );
      assert.equal(claimedTaskAfter?.completionDelivery?.state, "claimed");
      assert.equal(deferredResolutionBlocked(afterClaimedArchive, parentRun.id), true);

      // Once claimed delivery is explicitly disposed, deferredResolutionBlocked clears.
      yield* orchestrator.dispatch({
        type: "delegated_task.completion-delivery.dispose",
        commandId: CommandId.make("receipt:dispose-claimed-explicit"),
        parentThreadId,
        taskId: claimedChild.taskId,
      });
      const finalProjection = yield* projections.getThreadProjection(parentThreadId);
      assert.equal(deferredResolutionBlocked(finalProjection, parentRun.id), false);
    }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "retries pending parent delivery disposal when a transient parent read fails without touching claimed siblings",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const sink = yield* EventSink.EventSinkV2;
      const { threadId: parentThreadId, run: parentRun } = yield* completedThread("retry-parent");
      const now = yield* DateTime.now;

      const createChildAndTask = (name: string, deliveryState: "pending" | "claimed") =>
        Effect.gen(function* () {
          const childThreadId = ThreadId.make(`thread:receipt:retry-child:${name}`);
          const taskId = NodeId.make(`task:receipt:retry:${name}`);
          yield* sink.write({
            events: [
              {
                id: EventId.make(`receipt:retry:${name}:created`),
                type: "thread.created",
                threadId: childThreadId,
                occurredAt: now,
                payload: {
                  createdBy: "agent",
                  creationSource: "mcp",
                  id: childThreadId,
                  projectId,
                  title: `Retry Child ${name}`,
                  providerInstanceId: instanceId,
                  modelSelection,
                  runtimeMode: "full-access",
                  interactionMode: "default",
                  branch: "main",
                  worktreePath: null,
                  activeProviderThreadId: null,
                  lineage: {
                    parentThreadId,
                    relationshipToParent: "subagent",
                    rootThreadId: parentThreadId,
                  },
                  forkedFrom: { type: "node", nodeId: taskId },
                  createdAt: now,
                  updatedAt: now,
                  archivedAt: null,
                  settledOverride: null,
                  settledAt: null,
                  lastVisitedAt: null,
                  deletedAt: null,
                },
              },
              {
                id: EventId.make(`receipt:retry:${name}:subagent`),
                type: "subagent.updated",
                threadId: parentThreadId,
                runId: parentRun.id,
                nodeId: taskId,
                driver: adapter.driver,
                providerInstanceId: instanceId,
                occurredAt: now,
                payload: {
                  id: taskId,
                  threadId: parentThreadId,
                  runId: parentRun.id,
                  parentNodeId: parentRun.rootNodeId ?? NodeId.make(`receipt:retry:root:${name}`),
                  origin: "app_owned",
                  createdBy: "agent",
                  driver: adapter.driver,
                  providerInstanceId: instanceId,
                  providerThreadId: null,
                  childThreadId,
                  nativeTaskRef: null,
                  prompt: "Do scoped work",
                  title: `Retry Child ${name}`,
                  model: modelSelection.model,
                  completionWake: "always",
                  completionDelivery: {
                    state: deliveryState,
                    observedByRunId: null,
                    ...(deliveryState === "claimed" ? { claimedByRunId: parentRun.id } : {}),
                  },
                  status: "completed",
                  result: "Done",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                },
              },
            ],
          });
          return { childThreadId, taskId };
        });

      const pendingChild = yield* createChildAndTask("pending", "pending");
      const claimedSibling = yield* createChildAndTask("claimed", "claimed");

      // Inject one transient failure when reading the parent's subagent records during archive.
      const originalGetThreadRecords = projections.getThreadRecords;
      let failedOnce = false;
      (projections as { getThreadRecords: typeof projections.getThreadRecords }).getThreadRecords =
        ((
          threadId: ThreadId,
          tables: readonly string[],
          filter?: ProjectionStore.ProjectionRecordFilter,
        ) => {
          if (!failedOnce && threadId === parentThreadId && tables.includes("subagents")) {
            failedOnce = true;
            return Effect.fail(new Error("transient parent read failure") as never);
          }
          return originalGetThreadRecords(threadId, tables as never, filter);
        }) as typeof projections.getThreadRecords;

      // First archive persists thread.archived on child, then surfaces the disposal failure.
      const firstExit = yield* Effect.exit(
        orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("receipt:retry:archive-1"),
          threadId: pendingChild.childThreadId,
        }),
      );
      assert.equal(Exit.isFailure(firstExit), true);
      const afterFirst = yield* projections.getThreadProjection(parentThreadId);
      assert.equal(
        afterFirst.subagents.find((t) => t.id === pendingChild.taskId)?.completionDelivery?.state,
        "pending",
      );

      // Retrying thread.archive on the already-archived child disposes the pending delivery
      // while leaving the claimed sibling claimed.
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("receipt:retry:archive-2"),
        threadId: pendingChild.childThreadId,
      });
      const afterRetry = yield* projections.getThreadProjection(parentThreadId);
      assert.equal(
        afterRetry.subagents.find((t) => t.id === pendingChild.taskId)?.completionDelivery?.state,
        "disposed",
      );
      assert.equal(
        afterRetry.subagents.find((t) => t.id === claimedSibling.taskId)?.completionDelivery?.state,
        "claimed",
      );
    }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "disposes pending delivery for provider-sourced app-owned children on archive and retry alongside native and claimed siblings",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const sink = yield* EventSink.EventSinkV2;
      const sql = yield* SqlClient.SqlClient;
      const { threadId: parentThreadId, run: parentRun } =
        yield* completedThread("provider-parent");
      const now = yield* DateTime.now;

      const createProviderAppOwnedChild = (name: string, deliveryState: "pending" | "claimed") =>
        Effect.gen(function* () {
          const childThreadId = ThreadId.make(`thread:receipt:provider-child:${name}`);
          const taskId = NodeId.make(`task:receipt:provider:${name}`);
          yield* sink.write({
            events: [
              {
                id: EventId.make(`receipt:provider:${name}:created`),
                type: "thread.created",
                threadId: childThreadId,
                occurredAt: now,
                payload: {
                  createdBy: "agent",
                  creationSource: "provider",
                  id: childThreadId,
                  projectId,
                  title: `Provider Child ${name}`,
                  providerInstanceId: instanceId,
                  modelSelection,
                  runtimeMode: "full-access",
                  interactionMode: "default",
                  branch: "main",
                  worktreePath: null,
                  activeProviderThreadId: null,
                  lineage: {
                    parentThreadId,
                    relationshipToParent: "subagent",
                    rootThreadId: parentThreadId,
                  },
                  forkedFrom: { type: "node", nodeId: taskId },
                  createdAt: now,
                  updatedAt: now,
                  archivedAt: null,
                  settledOverride: null,
                  settledAt: null,
                  lastVisitedAt: null,
                  deletedAt: null,
                },
              },
              {
                id: EventId.make(`receipt:provider:${name}:subagent`),
                type: "subagent.updated",
                threadId: parentThreadId,
                runId: parentRun.id,
                nodeId: taskId,
                driver: adapter.driver,
                providerInstanceId: instanceId,
                occurredAt: now,
                payload: {
                  id: taskId,
                  threadId: parentThreadId,
                  runId: parentRun.id,
                  parentNodeId:
                    parentRun.rootNodeId ?? NodeId.make(`receipt:provider:root:${name}`),
                  origin: "app_owned",
                  createdBy: "agent",
                  driver: adapter.driver,
                  providerInstanceId: instanceId,
                  providerThreadId: null,
                  childThreadId,
                  nativeTaskRef: null,
                  prompt: "Do scoped work",
                  title: `Provider Child ${name}`,
                  model: modelSelection.model,
                  completionWake: "always",
                  completionDelivery: {
                    state: deliveryState,
                    observedByRunId: null,
                    ...(deliveryState === "claimed" ? { claimedByRunId: parentRun.id } : {}),
                  },
                  status: "completed",
                  result: "Done",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                },
              },
            ],
          });
          return { childThreadId, taskId };
        });

      const directPending = yield* createProviderAppOwnedChild("direct-pending", "pending");
      const retryPending = yield* createProviderAppOwnedChild("retry-pending", "pending");
      const claimedSibling = yield* createProviderAppOwnedChild("claimed", "claimed");

      // Also attach a provider-native child with a minimal synthetic row (payload_json='{}'),
      // matching Orchestrator.inactiveArchive.test.ts: archiving any sibling must never decode it.
      const nativeChildId = ThreadId.make("thread:receipt:provider-child:native");
      yield* sink.write({
        events: [
          {
            id: EventId.make("receipt:provider:native:created"),
            type: "thread.created",
            threadId: nativeChildId,
            occurredAt: now,
            payload: {
              createdBy: "agent",
              creationSource: "provider",
              id: nativeChildId,
              projectId,
              title: "Provider Native Child",
              providerInstanceId: instanceId,
              modelSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: "main",
              worktreePath: null,
              activeProviderThreadId: null,
              lineage: {
                parentThreadId,
                relationshipToParent: "subagent",
                rootThreadId: parentThreadId,
              },
              forkedFrom: null,
              createdAt: now,
              updatedAt: now,
              archivedAt: null,
              settledOverride: null,
              settledAt: null,
              lastVisitedAt: null,
              deletedAt: null,
            },
          },
        ],
      });
      yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id,thread_id,run_id,parent_node_id,provider,provider_thread_id,child_thread_id,origin,status,started_at,completed_at,updated_at,payload_json)
        VALUES ('subagent:provider:native',${parentThreadId},NULL,'node','codex',NULL,${nativeChildId},'provider_native','completed','1970-01-01T00:00:00.000Z','1970-01-01T00:00:00.000Z','1970-01-01T00:00:00.000Z','{}')`;

      // 1. Direct archive of provider-sourced app-owned pending child disposes its delivery.
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("receipt:provider:archive-direct"),
        threadId: directPending.childThreadId,
      });
      const afterDirect = yield* projections.getThreadRecords(parentThreadId, ["subagents"], {
        subagentOrigin: "app_owned",
      });
      assert.equal(
        afterDirect.subagents.find((t) => t.id === directPending.taskId)?.completionDelivery?.state,
        "disposed",
      );
      assert.equal(
        afterDirect.subagents.find((t) => t.id === claimedSibling.taskId)?.completionDelivery
          ?.state,
        "claimed",
      );

      // 2. Archiving the provider-native child succeeds without decoding '{}' or touching siblings.
      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("receipt:provider:archive-native"),
        threadId: nativeChildId,
      });

      // 3. Retry recovery on a provider-sourced app-owned child after a transient parent read error.
      const originalGetThreadRecords = projections.getThreadRecords;
      let failedOnce = false;
      (projections as { getThreadRecords: typeof projections.getThreadRecords }).getThreadRecords =
        ((
          threadId: ThreadId,
          tables: readonly string[],
          filter?: ProjectionStore.ProjectionRecordFilter,
        ) => {
          if (!failedOnce && threadId === parentThreadId && tables.includes("subagents")) {
            failedOnce = true;
            return Effect.fail(new Error("transient parent read failure") as never);
          }
          return originalGetThreadRecords(threadId, tables as never, filter);
        }) as typeof projections.getThreadRecords;

      const firstExit = yield* Effect.exit(
        orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("receipt:provider:archive-retry-1"),
          threadId: retryPending.childThreadId,
        }),
      );
      assert.equal(Exit.isFailure(firstExit), true);
      const afterRetryFailure = yield* projections.getThreadRecords(parentThreadId, ["subagents"], {
        subagentOrigin: "app_owned",
      });
      assert.equal(
        afterRetryFailure.subagents.find((t) => t.id === retryPending.taskId)?.completionDelivery
          ?.state,
        "pending",
      );

      yield* orchestrator.dispatch({
        type: "thread.archive",
        commandId: CommandId.make("receipt:provider:archive-retry-2"),
        threadId: retryPending.childThreadId,
      });
      const afterRetrySuccess = yield* projections.getThreadRecords(parentThreadId, ["subagents"], {
        subagentOrigin: "app_owned",
      });
      assert.equal(
        afterRetrySuccess.subagents.find((t) => t.id === retryPending.taskId)?.completionDelivery
          ?.state,
        "disposed",
      );
      assert.equal(
        afterRetrySuccess.subagents.find((t) => t.id === claimedSibling.taskId)?.completionDelivery
          ?.state,
        "claimed",
      );
    }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "emits live subscribed thread.updated shell frames with lifecycleSummary on receipt record and update without refetching",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const { threadId, run } = yield* completedThread("live-shell-sub");

      const stream = yield* subscribeOrchestrationV2Shell({
        requestCompletionMarker: true,
      }).pipe(
        Effect.provideService(ThreadManagementService.ThreadManagementService, {
          getShellSnapshot: (opts?: Parameters<typeof projections.getShellSnapshot>[0]) =>
            projections.getShellSnapshot(opts),
          getThreadShell: (id: ThreadId) =>
            projections.getThreadProjection(id).pipe(
              Effect.map(ProjectionStore.threadShellFromProjection),
              Effect.orElseSucceed(() => null),
            ),
        } as never),
        Effect.provideService(ProjectStore.ProjectStoreV2, {
          listShells: () => Effect.succeed([]),
        } as never),
        Effect.provideService(ProjectService.ProjectService, {} as never),
        Effect.provideService(ProjectEnrichmentService.ProjectEnrichmentService, {
          subscribeChanges: PubSub.unbounded().pipe(Effect.flatMap(PubSub.subscribe)),
          getAvailable: () => Effect.succeed({ repositoryIdentity: null }),
        } as never),
      );

      const received =
        yield* Queue.unbounded<
          import("@specweave-studio/contracts").OrchestrationV2ShellStreamItem
        >();
      const reader = yield* stream.pipe(
        Stream.runForEach((item) => Queue.offer(received, item).pipe(Effect.asVoid)),
        Effect.forkChild,
      );

      // Drain initial snapshot + synchronized marker BEFORE recording any receipt.
      let initialSnapshotSeen = false;
      while (true) {
        const item = yield* Queue.take(received);
        if (item.kind === "snapshot") {
          const initialThread = item.snapshot.threads.find((entry) => entry.id === threadId);
          assert.isDefined(initialThread);
          assert.isUndefined(initialThread?.lifecycleSummary);
          initialSnapshotSeen = true;
        }
        if (item.kind === "synchronized") break;
      }
      assert.isTrue(initialSnapshotSeen);

      // Record first receipt with an obligation and a pending deployment gate.
      const now = yield* DateTime.now;
      yield* orchestrator.dispatch({
        type: "thread.lifecycle-receipt.record",
        commandId: CommandId.make("receipt:live-sub:first"),
        threadId,
        runId: run.id,
        reportedBy: "thread:coordinator",
        report: report(now, {
          deployment: { status: "pending", reason: "Release train queued" },
          obligations: [
            {
              kind: "deployment",
              reason: "Waiting for scheduled release train",
              owner: "thread:release-owner",
              nextEvent: "Installed verification receipt",
              needsUserOutput: false,
            },
          ],
        }),
      });

      // Advance past the 50 ms shell-stream batching window and take the live frame directly.
      yield* TestClock.adjust(Duration.millis(100));
      let firstLiveUpdate:
        | Extract<
            import("@specweave-studio/contracts").OrchestrationV2ShellStreamItem,
            { readonly kind: "thread.updated" }
          >
        | undefined;
      while (!firstLiveUpdate) {
        const next = yield* Queue.take(received);
        if (next.kind === "thread.updated" && next.thread.id === threadId) {
          firstLiveUpdate = next;
        }
      }
      assert.equal(firstLiveUpdate.thread.lifecycleSummary?.runId, run.id);
      assert.equal(firstLiveUpdate.thread.lifecycleSummary?.obligationCount, 1);
      assert.equal(
        firstLiveUpdate.thread.lifecycleSummary?.obligations[0]?.owner,
        "thread:release-owner",
      );
      assert.equal(firstLiveUpdate.thread.lifecycleSummary?.pendingGates[0]?.gate, "deployment");

      // Record a second receipt update well inside the 5 s unchanged-shell resend window
      // and verify skipUnchangedThreadShells does not swallow the lifecycleSummary delta.
      yield* TestClock.adjust(Duration.seconds(1));
      const later = yield* DateTime.now;
      yield* orchestrator.dispatch({
        type: "thread.lifecycle-receipt.record",
        commandId: CommandId.make("receipt:live-sub:second"),
        threadId,
        runId: run.id,
        reportedBy: "thread:coordinator",
        report: report(later, {
          obligations: [],
        }),
      });

      yield* TestClock.adjust(Duration.millis(100));
      let secondLiveUpdate:
        | Extract<
            import("@specweave-studio/contracts").OrchestrationV2ShellStreamItem,
            { readonly kind: "thread.updated" }
          >
        | undefined;
      while (!secondLiveUpdate) {
        const next = yield* Queue.take(received);
        if (next.kind === "thread.updated" && next.thread.id === threadId) {
          secondLiveUpdate = next;
        }
      }
      assert.equal(secondLiveUpdate.thread.lifecycleSummary?.runId, run.id);
      assert.equal(secondLiveUpdate.thread.lifecycleSummary?.obligationCount, 0);
      assert.deepEqual(secondLiveUpdate.thread.lifecycleSummary?.pendingGates, []);

      yield* Fiber.interrupt(reader);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
);
