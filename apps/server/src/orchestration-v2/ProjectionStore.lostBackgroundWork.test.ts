import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  type OrchestrationV2AppThread,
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

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const layerSql = ProjectionStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory));
const layers = [
  ["sql", layerSql],
  ["memory", ProjectionStore.layerMemory],
] as const;

const providerInstanceId = ProviderInstanceId.make("claudeAgent");
const driver = ProviderDriverKind.make("claudeAgent");
const modelSelection = { instanceId: providerInstanceId, model: "test-model" };
const at = (clock: string) => DateTime.makeUnsafe(`2026-12-10T${clock}Z`);
const threadId = ThreadId.make("thread:lost-work");

const thread: OrchestrationV2AppThread = {
  createdBy: "user",
  creationSource: "web",
  id: threadId,
  projectId: ProjectId.make("project:lost-work"),
  title: "Lost work",
  providerInstanceId,
  modelSelection,
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
  forkedFrom: null,
  createdAt: at("15:00:00"),
  updatedAt: at("15:00:00"),
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  lastVisitedAt: null,
  deletedAt: null,
};

const runOf = (ordinal: number, status: OrchestrationV2Run["status"]): OrchestrationV2Run =>
  ({
    id: RunId.make(`run:lost-work:${ordinal}`),
    threadId,
    ordinal,
    providerInstanceId,
    modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`message:lost-work:${ordinal}`),
    rootNodeId: NodeId.make(`node:lost-work:${ordinal}`),
    activeAttemptId: null,
    status,
    requestedAt: at("15:00:00"),
    startedAt: status === "queued" ? null : at("15:00:00"),
    completedAt: status === "completed" ? at("15:41:00") : null,
    checkpointId: null,
    contextHandoffId: null,
  }) as OrchestrationV2Run;

it.effect.each(layers)(
  "%s: the list shell and the thread shell carry the newest run's lost work until something runs",
  ([, testLayer]) =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      let sequence = 0;
      const apply = (event: Record<string, unknown>) => {
        sequence += 1;
        return store.apply({
          id: EventId.make(`event:lost-work:${sequence}`),
          threadId,
          occurredAt: at("15:41:00"),
          ...event,
        } as never);
      };
      const runEvent = (type: "run.created" | "run.updated", run: OrchestrationV2Run) =>
        apply({
          type,
          runId: run.id,
          ...(type === "run.created"
            ? { ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }), driver }
            : {}),
          providerInstanceId,
          payload: run,
        });
      /** Both shell builders must agree: the list query and the projection. */
      const lost = Effect.gen(function* () {
        const snapshot = yield* store.getShellSnapshot();
        const listed = [...snapshot.threads, ...snapshot.archivedThreads].find(
          (candidate) => candidate.id === threadId,
        );
        const projected = ProjectionStore.threadShellFromProjection(
          yield* store.getThreadProjection(threadId),
        );
        assert.deepEqual(listed?.lostBackgroundWork, projected.lostBackgroundWork);
        return listed?.lostBackgroundWork;
      });

      yield* apply({ type: "thread.created", payload: thread });
      const first = runOf(1, "running");
      yield* runEvent("run.created", first);
      assert.isUndefined(yield* lost);

      // The update ended the run while it waited on a workflow.
      yield* runEvent("run.updated", {
        ...first,
        status: "completed",
        completedAt: at("15:41:00"),
      });
      yield* apply({
        type: "run.background-work-cancelled",
        runId: first.id,
        providerInstanceId,
        payload: {
          runId: first.id,
          restartCancelledBackgroundWork: [{ kind: "task", label: "data folder retention" }],
        },
      });
      assert.deepEqual(yield* lost, ["data folder retention"]);

      // A message waiting its turn will run the thread again.
      const second = runOf(2, "queued");
      yield* runEvent("run.created", second);
      assert.isUndefined(yield* lost);

      // The newer run lost nothing.
      yield* runEvent("run.updated", { ...runOf(2, "completed") });
      assert.isUndefined(yield* lost);
    }).pipe(Effect.provide(testLayer)),
);

it.effect.each(layers)("%s: an archived thread carries no lost work", ([, testLayer]) =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const archived = { ...thread, archivedAt: at("15:00:00") };
    yield* store.apply({
      id: EventId.make("event:lost-work:archived:thread"),
      type: "thread.created",
      threadId,
      occurredAt: at("15:00:00"),
      payload: archived,
    });
    const run = runOf(1, "completed");
    yield* store.apply({
      id: EventId.make("event:lost-work:archived:run"),
      type: "run.created",
      threadId,
      runId: run.id,
      ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
      driver,
      providerInstanceId,
      occurredAt: at("15:41:00"),
      payload: { ...run, restartCancelledBackgroundWork: [{ kind: "task", label: "build" }] },
    });
    const snapshot = yield* store.getShellSnapshot();
    const listed = snapshot.archivedThreads.find((candidate) => candidate.id === threadId);
    assert.isDefined(listed);
    assert.isUndefined(listed?.lostBackgroundWork);
    assert.isUndefined(
      ProjectionStore.threadShellFromProjection(yield* store.getThreadProjection(threadId))
        .lostBackgroundWork,
    );
  }).pipe(Effect.provide(testLayer)),
);
