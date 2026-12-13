import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderContinuationRequests from "./ProviderContinuationRequests.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for a Stop"),
} as ProviderAdapterV2Shape;
const projectId = ProjectId.make("project:update-stop-wakes");
const layerDatabase = fixtureProjectDatabase([projectId]);

const layerTest = Layer.mergeAll(
  layerDatabase,
  ProviderReplayHarness.layerWithRegistry(
    { name: "update-stop-wakes" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

type Stop = "thread.stop" | "run.interrupt";
type Cause = "service_update" | "user";

/**
 * A parent delegates a task, is stopped while the child works, and the child
 * finishes afterwards. Returns the parent's task row once the child's result
 * was recovered.
 */
const childFinishesAfterParentStop = (stop: Stop, cause: Cause) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const name = `${stop}-${cause}`;
    const parentThreadId = ThreadId.make(`thread:update-stop:${name}:parent`);
    const childThreadId = ThreadId.make(`thread:update-stop:${name}:child`);
    const taskId = NodeId.make(`node:update-stop:${name}:task`);
    const childRunId = RunId.make(`run:update-stop:${name}:child`);
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:update-stop:${name}`),
      threadId: parentThreadId,
      projectId,
      title: "Parent",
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
      commandId: CommandId.make(`message:update-stop:${name}`),
      threadId: parentThreadId,
      messageId: MessageId.make(`message:update-stop:${name}`),
      createdBy: "user",
      creationSource: "web",
      text: "Delegate the review",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
    const now = yield* DateTime.now;
    const childRun = (status: OrchestrationV2Run["status"]) => ({
      id: EventId.make(`event:update-stop:${name}:child-run:${status}`),
      type: "run.updated" as const,
      threadId: childThreadId,
      runId: childRunId,
      providerInstanceId: instanceId,
      occurredAt: now,
      payload: {
        id: childRunId,
        threadId: childThreadId,
        ordinal: 1,
        providerInstanceId: instanceId,
        modelSelection,
        providerThreadId: null,
        userMessageId: MessageId.make(`message:update-stop:${name}:child`),
        rootNodeId: null,
        activeAttemptId: null,
        status,
        requestedAt: now,
        startedAt: now,
        completedAt: status === "running" ? null : now,
        checkpointId: null,
        contextHandoffId: null,
      },
    });
    yield* sink.write({
      commandId: CommandId.make(`command:update-stop:${name}:delegate`),
      events: [
        {
          id: EventId.make(`event:update-stop:${name}:child-thread`),
          type: "thread.created",
          threadId: childThreadId,
          occurredAt: now,
          payload: {
            createdBy: "agent",
            creationSource: "server",
            id: childThreadId,
            projectId,
            title: "Child",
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
          id: EventId.make(`event:update-stop:${name}:task`),
          type: "subagent.updated",
          threadId: parentThreadId,
          runId: parentRun.id,
          nodeId: taskId,
          driver,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: {
            id: taskId,
            threadId: parentThreadId,
            runId: parentRun.id,
            parentNodeId: parentRun.rootNodeId!,
            origin: "app_owned",
            createdBy: "agent",
            driver,
            providerInstanceId: instanceId,
            providerThreadId: null,
            childThreadId,
            nativeTaskRef: null,
            prompt: "Review the change.",
            title: null,
            model: null,
            completionWake: "always",
            status: "running",
            result: null,
            startedAt: now,
            completedAt: null,
            updatedAt: now,
          },
        },
        childRun("running"),
      ],
    });

    if (stop === "thread.stop") {
      yield* orchestrator.dispatch({
        type: "thread.stop",
        commandId: CommandId.make(`command:update-stop:${name}:stop`),
        threadId: parentThreadId,
        reason: "Stopped",
        cause,
      });
    } else {
      yield* orchestrator.dispatch({
        type: "run.interrupt",
        commandId: CommandId.make(`command:update-stop:${name}:stop`),
        threadId: parentThreadId,
        runId: parentRun.id,
        reason: "Stopped",
        cause,
      });
    }
    const stopped = yield* orchestrator.getThreadProjection(parentThreadId);
    assert.equal(stopped.runs[0]!.status, "interrupted");

    yield* sink.write({
      commandId: CommandId.make(`command:update-stop:${name}:child-finished`),
      events: [
        {
          id: EventId.make(`event:update-stop:${name}:answer`),
          type: "message.updated",
          threadId: childThreadId,
          runId: childRunId,
          occurredAt: now,
          payload: {
            id: MessageId.make(`message:update-stop:${name}:answer`),
            threadId: childThreadId,
            runId: childRunId,
            nodeId: null,
            role: "assistant",
            text: "Review done.",
            attachments: [],
            streaming: false,
            createdBy: "agent",
            creationSource: "server",
            createdAt: now,
            updatedAt: now,
          },
        },
        childRun("completed"),
      ],
    });
    yield* orchestrator.recoverDelegatedTask(childThreadId, childRunId);
    const parent = yield* orchestrator.getThreadProjection(parentThreadId);
    return {
      task: parent.subagents.find((row) => row.id === taskId)!,
      cohort: parent.runs.find((row) => row.id === parentRun.id)!.delegatedCompletion,
    };
  });

for (const stop of ["thread.stop", "run.interrupt"] as const) {
  it.effect(`an update's ${stop} keeps the wake a delegated task owes its parent`, () =>
    Effect.gen(function* () {
      const { task, cohort } = yield* childFinishesAfterParentStop(stop, "service_update");
      assert.equal(task.status, "completed");
      assert.equal(task.completionDelivery?.state, "claimed");
      assert.equal(cohort?.disposition, "open");
      assert.deepEqual(cohort?.delivery?.taskIds, [task.id]);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect(`a person's ${stop} still drops the wake a delegated task owes its parent`, () =>
    Effect.gen(function* () {
      const { task, cohort } = yield* childFinishesAfterParentStop(stop, "user");
      assert.equal(task.completionDelivery?.state, "disposed");
      assert.equal(cohort?.disposition, "stopped");
      assert.isNull(cohort?.delivery ?? null);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );
}

/**
 * Seeds a parent that owes a delegated-completion wake for its first task,
 * queued behind its running turn; with `secondChild` a second child still works.
 */
const seedQueuedWake = (name: string, options: { readonly secondChild: boolean }) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const parentThreadId = ThreadId.make(`thread:update-stop:${name}:parent`);
    const childThreadId = ThreadId.make(`thread:update-stop:${name}:child`);
    const firstTaskId = NodeId.make(`node:update-stop:${name}:first-task`);
    const secondTaskId = NodeId.make(`node:update-stop:${name}:second-task`);
    const childRunId = RunId.make(`run:update-stop:${name}:child`);
    const wakeRunId = RunId.make(`run:update-stop:${name}:wake`);
    const wakeMessageId = MessageId.make(`message:update-stop:${name}:wake`);
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:update-stop:${name}`),
      threadId: parentThreadId,
      projectId,
      title: "Parent",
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
      commandId: CommandId.make(`message:update-stop:${name}`),
      threadId: parentThreadId,
      messageId: MessageId.make(`message:update-stop:${name}`),
      createdBy: "user",
      creationSource: "web",
      text: "Delegate two reviews",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs[0]!;
    const now = yield* DateTime.now;
    const childRun = (status: OrchestrationV2Run["status"]) => ({
      id: EventId.make(`event:update-stop:${name}:child-run:${status}`),
      type: "run.updated" as const,
      threadId: childThreadId,
      runId: childRunId,
      providerInstanceId: instanceId,
      occurredAt: now,
      payload: {
        id: childRunId,
        threadId: childThreadId,
        ordinal: 1,
        providerInstanceId: instanceId,
        modelSelection,
        providerThreadId: null,
        userMessageId: MessageId.make(`message:update-stop:${name}:child`),
        rootNodeId: null,
        activeAttemptId: null,
        status,
        requestedAt: now,
        startedAt: now,
        completedAt: status === "running" ? null : now,
        checkpointId: null,
        contextHandoffId: null,
      },
    });
    const task = (input: {
      readonly id: NodeId;
      readonly childThreadId: ThreadId | null;
      readonly finished: boolean;
    }) => ({
      id: EventId.make(`event:update-stop:${name}:${input.id}`),
      type: "subagent.updated" as const,
      threadId: parentThreadId,
      runId: parentRun.id,
      nodeId: input.id,
      driver,
      providerInstanceId: instanceId,
      occurredAt: now,
      payload: {
        id: input.id,
        threadId: parentThreadId,
        runId: parentRun.id,
        parentNodeId: parentRun.rootNodeId!,
        origin: "app_owned" as const,
        createdBy: "agent" as const,
        driver,
        providerInstanceId: instanceId,
        providerThreadId: null,
        childThreadId: input.childThreadId,
        nativeTaskRef: null,
        prompt: "Review the change.",
        title: null,
        model: null,
        completionWake: "always" as const,
        status: input.finished ? ("completed" as const) : ("running" as const),
        result: input.finished ? "First review done." : null,
        startedAt: now,
        completedAt: input.finished ? now : null,
        updatedAt: now,
        ...(input.finished
          ? { completionDelivery: { state: "claimed" as const, observedByRunId: null } }
          : {}),
      },
    });
    yield* sink.write({
      commandId: CommandId.make(`command:update-stop:${name}:seed`),
      events: [
        {
          id: EventId.make(`event:update-stop:${name}:parent-cohort`),
          type: "run.updated",
          threadId: parentThreadId,
          runId: parentRun.id,
          ...(parentRun.rootNodeId === null ? {} : { nodeId: parentRun.rootNodeId }),
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: {
            ...parentRun,
            delegatedCompletion: {
              disposition: "open",
              nextGeneration: 2,
              delivery: { generation: 1, messageId: wakeMessageId, taskIds: [firstTaskId] },
            },
          },
        },
        task({ id: firstTaskId, childThreadId: null, finished: true }),
        ...(options.secondChild
          ? ([
              {
                id: EventId.make(`event:update-stop:${name}:child-thread`),
                type: "thread.created",
                threadId: childThreadId,
                occurredAt: now,
                payload: {
                  createdBy: "agent",
                  creationSource: "server",
                  id: childThreadId,
                  projectId,
                  title: "Child",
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
                  forkedFrom: { type: "node", nodeId: secondTaskId },
                  createdAt: now,
                  updatedAt: now,
                  archivedAt: null,
                  settledOverride: null,
                  settledAt: null,
                  lastVisitedAt: null,
                  deletedAt: null,
                },
              },
              task({ id: secondTaskId, childThreadId, finished: false }),
              childRun("running"),
            ] satisfies ReadonlyArray<OrchestrationV2DomainEvent>)
          : []),
        {
          id: EventId.make(`event:update-stop:${name}:wake-message`),
          type: "message.updated",
          threadId: parentThreadId,
          runId: wakeRunId,
          occurredAt: now,
          payload: {
            id: wakeMessageId,
            threadId: parentThreadId,
            runId: wakeRunId,
            nodeId: null,
            role: "user",
            text: `Delegated task ${firstTaskId} reached a terminal state.`,
            attachments: [],
            streaming: false,
            createdBy: "agent",
            creationSource: "server",
            createdAt: now,
            updatedAt: now,
            delegatedCompletion: {
              parentRunId: parentRun.id,
              generation: 1,
              taskIds: [firstTaskId],
            },
          },
        },
        {
          id: EventId.make(`event:update-stop:${name}:wake-run`),
          type: "run.updated",
          threadId: parentThreadId,
          runId: wakeRunId,
          providerInstanceId: instanceId,
          occurredAt: now,
          payload: {
            id: wakeRunId,
            threadId: parentThreadId,
            ordinal: 2,
            providerInstanceId: instanceId,
            modelSelection,
            providerThreadId: null,
            userMessageId: wakeMessageId,
            rootNodeId: null,
            activeAttemptId: null,
            status: "queued",
            queuePosition: 1,
            requestedAt: now,
            startedAt: null,
            completedAt: null,
            checkpointId: null,
            contextHandoffId: null,
          },
        },
      ],
    });
    return {
      parentThreadId,
      parentRun,
      firstTaskId,
      secondTaskId,
      wakeRunId,
      wakeMessageId,
      now,
      childRun,
    };
  });

/**
 * A parent owes a delegated-completion wake that waits in its queue while a
 * second child still works. The queued wake is cancelled, the second child
 * finishes, and restart recovery runs. Returns both task rows and the cohort.
 */
const secondChildFinishesAfterQueuedWakeCancel = (cause: Cause) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const name = `queued-wake-${cause}`;
    const { parentThreadId, parentRun, firstTaskId, secondTaskId, wakeRunId, now, childRun } =
      yield* seedQueuedWake(name, { secondChild: true });
    const childThreadId = ThreadId.make(`thread:update-stop:${name}:child`);
    const childRunId = RunId.make(`run:update-stop:${name}:child`);

    yield* orchestrator.dispatch({
      type: "queued-run.cancel",
      commandId: CommandId.make(`command:update-stop:${name}:cancel`),
      threadId: parentThreadId,
      runId: wakeRunId,
      ...(cause === "service_update" ? { cause } : {}),
    });
    const cancelled = yield* orchestrator.getThreadProjection(parentThreadId);
    assert.equal(cancelled.runs.find((row) => row.id === wakeRunId)!.status, "cancelled");

    yield* sink.write({
      commandId: CommandId.make(`command:update-stop:${name}:child-finished`),
      events: [
        {
          id: EventId.make(`event:update-stop:${name}:answer`),
          type: "message.updated",
          threadId: childThreadId,
          runId: childRunId,
          occurredAt: now,
          payload: {
            id: MessageId.make(`message:update-stop:${name}:answer`),
            threadId: childThreadId,
            runId: childRunId,
            nodeId: null,
            role: "assistant",
            text: "Second review done.",
            attachments: [],
            streaming: false,
            createdBy: "agent",
            creationSource: "server",
            createdAt: now,
            updatedAt: now,
          },
        },
        childRun("completed"),
      ],
    });
    yield* orchestrator.recoverDelegatedTask(childThreadId, childRunId);
    // The restart after the update settles the cancelled wake and offers its successor.
    yield* orchestrator.recoverDelegatedTasks;
    const parent = yield* orchestrator.getThreadProjection(parentThreadId);
    return {
      first: parent.subagents.find((row) => row.id === firstTaskId)!,
      second: parent.subagents.find((row) => row.id === secondTaskId)!,
      cohort: parent.runs.find((row) => row.id === parentRun.id)!.delegatedCompletion,
    };
  });

it.effect("an update's queued-run.cancel keeps a queued wake's cohort open", () =>
  Effect.gen(function* () {
    const { first, second, cohort } =
      yield* secondChildFinishesAfterQueuedWakeCancel("service_update");
    assert.equal(second.status, "completed");
    assert.equal(first.completionDelivery?.state, "claimed");
    assert.equal(second.completionDelivery?.state, "claimed");
    assert.equal(cohort?.disposition, "open");
    assert.sameMembers([...(cohort?.delivery?.taskIds ?? [])], [first.id, second.id]);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("a person's queued-run.cancel of a wake still drops the cohort", () =>
  Effect.gen(function* () {
    const { first, second, cohort } = yield* secondChildFinishesAfterQueuedWakeCancel("user");
    assert.equal(first.completionDelivery?.state, "disposed");
    assert.equal(second.completionDelivery?.state, "disposed");
    assert.equal(cohort?.disposition, "disposed");
    assert.isNull(cohort?.delivery ?? null);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

/**
 * The harness with the continuation queue replaced by a recorder, and an update
 * hold the test can close, so an offered wake is seen without starting a turn.
 */
const layerWithOfferRecorder = () => {
  const offers: Array<ProviderContinuationRequests.ProviderContinuationRequest> = [];
  const hold = { held: false };
  const layer = Layer.mergeAll(
    layerDatabase,
    ProviderReplayHarness.layerWithRegistry(
      { name: "update-stop-wake-offers" },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { databaseLayer: layerDatabase, runEffectWorker: false },
    ).pipe(
      Layer.provide(
        Layer.merge(
          Layer.succeed(ProviderContinuationRequests.ProviderContinuationRequests, {
            offer: (request) => Effect.sync(() => void offers.push(request)),
            take: Effect.never,
          }),
          Layer.mock(ServiceUpdateHold.ServiceUpdateHold)({
            isHeld: Effect.sync(() => hold.held),
            awaitReleased: Effect.never,
            current: Effect.succeedNone,
            installGated: Effect.succeed(false),
            recordRefusal: () => Effect.void,
            withAdmission: (_action, effect) => effect,
          }),
        ),
      ),
    ),
  );
  return { offers, hold, layer };
};

/**
 * An update cancels a parent's queued delegated-completion wake. Waits until the
 * cancelled wake is finalized, then runs restart recovery. Returns the state the
 * cancel left and the wake offers made before and through recovery.
 */
const queuedWakeCancelledByUpdate = (
  name: string,
  observed: ReturnType<typeof layerWithOfferRecorder>,
  held: boolean,
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const { parentThreadId, parentRun, firstTaskId, wakeRunId } = yield* seedQueuedWake(name, {
      secondChild: false,
    });
    const before = yield* orchestrator.getThreadProjection(parentThreadId);
    const afterSequence = yield* sink.latestSequence();
    observed.hold.held = held;
    yield* orchestrator.dispatch({
      type: "queued-run.cancel",
      commandId: CommandId.make(`command:update-stop:${name}:cancel`),
      threadId: parentThreadId,
      runId: wakeRunId,
      cause: "service_update",
    });
    // The terminal-run reactor reserves the successor under the parent's lock.
    yield* sink.stream({ afterSequence, eventType: "run.updated" }).pipe(
      Stream.filter(
        (stored) =>
          stored.event.type === "run.updated" &&
          stored.event.payload.id === parentRun.id &&
          stored.event.payload.delegatedCompletion?.delivery?.generation === 2,
      ),
      Stream.runHead,
    );
    const cancelled = yield* orchestrator.getThreadProjection(parentThreadId);
    // Recovery takes the same lock, so any live offer the reactor made is in by now.
    yield* orchestrator.recoverDelegatedTasks;
    return { before, cancelled, parentRun, firstTaskId, offers: observed.offers };
  });

const updateStopOffers = layerWithOfferRecorder();
it.effect("an unheld update's queued-run.cancel leaves the next wake to restart recovery", () =>
  Effect.gen(function* () {
    const { before, cancelled, parentRun, firstTaskId, offers } =
      yield* queuedWakeCancelledByUpdate("unheld-cancel", updateStopOffers, false);
    const cohort = cancelled.runs.find((row) => row.id === parentRun.id)!.delegatedCompletion;
    assert.equal(cohort?.disposition, "open");
    assert.equal(cohort?.delivery?.generation, 2);
    assert.deepEqual(cohort?.delivery?.taskIds, [firstTaskId]);
    assert.equal(
      cancelled.subagents.find((row) => row.id === firstTaskId)!.completionDelivery?.state,
      "claimed",
    );
    // Nothing started on the parent while the update drained.
    assert.equal(cancelled.runs.length, before.runs.length);
    assert.equal(cancelled.messages.length, before.messages.length);
    // Only recovery offered the successor, once.
    assert.equal(offers.length, 1);
    assert.equal(offers[0]!.delegatedCompletion?.generation, 2);
    assert.equal(offers[0]!.delegatedCompletion?.messageId, cohort?.delivery?.messageId);
  }).pipe(Effect.scoped, Effect.provide(updateStopOffers.layer)),
);

const heldUpdateStopOffers = layerWithOfferRecorder();
it.effect("a held update's queued-run.cancel still offers the next wake to park", () =>
  Effect.gen(function* () {
    const { cancelled, parentRun, offers } = yield* queuedWakeCancelledByUpdate(
      "held-cancel",
      heldUpdateStopOffers,
      true,
    );
    const delivery = cancelled.runs.find((row) => row.id === parentRun.id)!.delegatedCompletion
      ?.delivery;
    // The live offer waits for the hold to end; recovery offers it again after a restart.
    assert.deepEqual(
      offers.map((offer) => offer.delegatedCompletion?.messageId),
      [delivery?.messageId, delivery?.messageId],
    );
  }).pipe(Effect.scoped, Effect.provide(heldUpdateStopOffers.layer)),
);
