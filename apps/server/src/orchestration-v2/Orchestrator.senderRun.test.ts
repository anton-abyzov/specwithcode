// What the automatic review reads to follow handed work back to a person:
// the sending run on a message another thread sent, and the mark on a review thread.
import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for sender runs"),
} as ProviderAdapterV2Shape;
const projectId = ProjectId.make("project:sender-run");
const layerDatabase = fixtureProjectDatabase([projectId]);
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "orchestrator-sender-run" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const createThread = (name: string, extra: object = {}) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create-${name}`),
      threadId: ThreadId.make(`thread:${name}`),
      projectId,
      title: name,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
      ...extra,
    }),
  );

const send = (name: string, extra: object = {}) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`start-${name}`),
      threadId: ThreadId.make(`thread:${name}`),
      messageId: MessageId.make(`message:${name}`),
      text: "Work on it",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
      ...extra,
    }),
  );

it.effect("keeps the sending run on a message another thread sent", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread("coordinator");
    yield* send("coordinator");
    const coordinator = yield* projections.getThreadProjection(ThreadId.make("thread:coordinator"));
    const run = coordinator.runs[0]!;
    assert.isUndefined(coordinator.messages[0]!.senderRunId);

    yield* createThread("worker");
    yield* send("worker", {
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: coordinator.thread.id,
      senderRunId: run.id,
    });
    const worker = yield* projections.getThreadProjection(ThreadId.make("thread:worker"));
    assert.strictEqual(worker.messages[0]!.senderThreadId, coordinator.thread.id);
    assert.strictEqual(worker.messages[0]!.senderRunId, run.id);
    assert.strictEqual(worker.runs[0]!.userMessageId, worker.messages[0]!.id);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("names the parent's run on a delegated task's first message", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread("parent");
    yield* send("parent");
    const parent = yield* projections.getThreadProjection(ThreadId.make("thread:parent"));
    const run = parent.runs[0]!;
    yield* Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
      orchestrator.dispatch({
        type: "delegated_task.request",
        commandId: CommandId.make("delegate-child"),
        parentThreadId: parent.thread.id,
        parentRunId: run.id as RunId,
        parentNodeId: run.rootNodeId as never,
        task: "Write the tests",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        completionWake: "settled_only",
        createdBy: "agent",
        creationSource: "mcp",
      }),
    );
    const task = (yield* projections.getThreadProjection(parent.thread.id)).subagents[0]!;
    const child = yield* projections.getThreadProjection(task.childThreadId!);
    assert.strictEqual(child.messages[0]!.senderThreadId, parent.thread.id);
    assert.strictEqual(child.messages[0]!.senderRunId, run.id);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("stores what a review thread reviews", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread("source");
    const reviewOf = { threadId: ThreadId.make("thread:source"), incrementId: "0042-passkeys" };
    yield* createThread("review", { reviewOf });
    assert.deepEqual(
      (yield* projections.getThreadProjection(ThreadId.make("thread:review"))).thread.reviewOf,
      reviewOf,
    );
    assert.isUndefined(
      (yield* projections.getThreadProjection(ThreadId.make("thread:source"))).thread.reviewOf,
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("never names a run for a replayed message that had none", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* createThread("replayed");
    yield* send("replayed", {
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: ThreadId.make("thread:lead"),
      senderRunId: null,
    });
    const replayed = yield* projections.getThreadProjection(ThreadId.make("thread:replayed"));
    assert.isUndefined(replayed.messages[0]!.senderRunId);
  }).pipe(Effect.provide(layerTest)),
);

// 1886: words said aloud keep their origin on the stored message, also queued.
it.effect("keeps that words were said aloud on the message, started or queued", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const spoken = { surface: "phone", locale: "ru-RU", reply: "short" } as const;
    yield* createThread("voice");
    yield* send("voice", { spoken });
    yield* Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
      orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("queue-voice"),
        threadId: ThreadId.make("thread:voice"),
        messageId: MessageId.make("message:voice-queued"),
        text: "And then?",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "user",
        creationSource: "web",
        spoken: { ...spoken, surface: "watch" },
      }),
    );
    const voice = yield* projections.getThreadProjection(ThreadId.make("thread:voice"));
    const byId = (messageId: string) => voice.messages.find((message) => message.id === messageId);
    assert.deepEqual(byId("message:voice")!.spoken, spoken);
    assert.strictEqual(byId("message:voice")!.text, "Work on it");
    assert.deepEqual(byId("message:voice-queued")!.spoken, { ...spoken, surface: "watch" });
  }).pipe(Effect.provide(layerTest)),
);
