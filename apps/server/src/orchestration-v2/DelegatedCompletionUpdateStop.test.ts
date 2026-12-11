import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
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

import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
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
