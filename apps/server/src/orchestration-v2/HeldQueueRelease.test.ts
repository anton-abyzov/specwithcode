import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import { contextCompactCommand, contextRetryCommand } from "./ContextOverflowRecoveryWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const projectId = ProjectId.make("project:held-queue");
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("Runs here never reach a provider"),
} as ProviderAdapterV2Shape;
const layerDatabase = fixtureProjectDatabase([projectId]);
// No effect worker: runs stay unstarted, so each test decides when one ends.
const layerTest = ThreadManagementService.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      layerDatabase,
      ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
      ProviderReplayHarness.layerWithRegistry(
        { name: "held-queue" },
        ProviderAdapterRegistry.layerFromAdapters([adapter]),
        { databaseLayer: layerDatabase, runEffectWorker: false },
      ),
    ),
  ),
);

const createThread = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${threadId}`),
      threadId,
      projectId,
      title: "Release worker",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
  });

type Sender = "user" | "worker" | "schedule" | "system";

const send = (
  threadId: ThreadId,
  text: string,
  type: "start_immediately" | "queue_after_active",
  from: Sender = "worker",
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`send:${threadId}:${text}`),
      threadId,
      messageId: MessageId.make(`message:${threadId}:${text}`),
      text,
      attachments: [],
      dispatchMode: { type },
      ...(from === "schedule"
        ? { scheduledTaskId: ScheduledTaskId.make("scheduled-task:nightly"), createdBy: "agent" }
        : from === "user"
          ? { createdBy: "user" }
          : from === "system"
            ? { createdBy: "system" }
            : { createdBy: "agent" }),
      creationSource: from === "user" ? "web" : from === "worker" ? "mcp" : "server",
    });
  });

/** Each run as `status` or `status:held`, oldest first. */
const runs = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projection = yield* orchestrator.getThreadProjection(threadId);
    return projection.runs.map((run) => `${run.status}${run.queueHeld === true ? ":held" : ""}`);
  });

const stop = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const active = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
      (run) => run.status !== "queued",
    )!;
    yield* orchestrator.dispatch({
      type: "run.interrupt",
      commandId: CommandId.make(`stop:${threadId}`),
      threadId,
      runId: active.id,
      holdQueue: true,
    });
  });

/** Ends the newest run that is not queued, the way a provider's final event does. */
const completeActiveRun = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const run = (yield* orchestrator.getThreadProjection(threadId)).runs.findLast(
      (candidate) =>
        candidate.status !== "queued" &&
        candidate.status !== "interrupted" &&
        candidate.status !== "completed",
    )!;
    const now = yield* DateTime.now;
    yield* projections.apply({
      id: EventId.make(`event:${run.id}:completed`),
      type: "run.updated",
      threadId,
      runId: run.id,
      occurredAt: now,
      payload: { ...run, status: "completed", completedAt: now },
    });
  });

it.effect("a handoff that starts a held thread delivers the held queue after it, in order", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:held-release");
    yield* createThread(threadId);
    yield* send(threadId, "release brief", "start_immediately", "user");
    yield* send(threadId, "handoff 1", "queue_after_active");
    // The restart (here: Stop) cuts the run and holds what was waiting.
    yield* stop(threadId);
    assert.deepEqual(yield* runs(threadId), ["interrupted", "queued:held"]);

    // The coordinator's "resume" message starts a turn: the held handoff now follows it.
    yield* send(threadId, "resume after cancel", "start_immediately");
    const resumed = yield* runs(threadId);
    assert.deepEqual(resumed.slice(0, 2), ["interrupted", "queued"]);
    assert.notInclude(resumed[2]!, "queued");
    // Handoffs sent while that turn runs queue behind it, not into a hold.
    yield* send(threadId, "handoff 2", "queue_after_active");
    yield* send(threadId, "handoff 3", "queue_after_active");
    assert.deepEqual((yield* runs(threadId)).slice(3), ["queued", "queued"]);
    assert.isFalse(yield* projections.canStartQueuedRun(threadId));

    // When the turn finishes, nothing in the queue is held, so it drains oldest first.
    // A dispatch's background queue check may already have started the oldest run.
    yield* completeActiveRun(threadId);
    const drained = yield* runs(threadId);
    assert.isFalse(drained.some((run) => run.endsWith(":held")));
    assert.isTrue((yield* projections.canStartQueuedRun(threadId)) || drained[1] !== "queued");
    assert.deepEqual(drained.slice(3), ["queued", "queued"]);
    const shell = yield* projections.getThreadShell(threadId);
    assert.isUndefined(shell?.heldQueuedCount);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("an automatic delivery leaves the hold for the user, and the shell counts it", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make("thread:held-automatic");
    yield* createThread(threadId);
    yield* send(threadId, "brief", "start_immediately", "user");
    yield* send(threadId, "handoff 1", "queue_after_active");
    yield* stop(threadId);

    // A scheduled run starts the thread without anyone deciding about its queue.
    yield* send(threadId, "nightly check", "start_immediately", "schedule");
    // A wake-like automatic message queued behind it joins the hold, keeping the order.
    yield* send(threadId, "nightly follow-up", "queue_after_active", "schedule");
    const state = yield* runs(threadId);
    assert.equal(state[1], "queued:held");
    assert.equal(state[3], "queued:held");
    yield* completeActiveRun(threadId);
    assert.isFalse(yield* projections.canStartQueuedRun(threadId));
    // Lists see the held messages (SQL shell and projection shell agree).
    assert.equal((yield* projections.getThreadShell(threadId))?.heldQueuedCount, 2);
    const projection = yield* projections.getThreadProjection(threadId);
    assert.equal(ProjectionStore.threadShellFromProjection(projection).heldQueuedCount, 2);

    // The user's own message continues the thread and releases them.
    yield* send(threadId, "go on", "start_immediately", "user");
    assert.isFalse((yield* runs(threadId)).some((run) => run.endsWith(":held")));
  }).pipe(Effect.provide(layerTest)),
);

it("only someone continuing the thread releases a held queue", () => {
  const sent = { text: "Go on", attachments: [], createdBy: "agent" } as const;
  assert.isTrue(Orchestrator.messageReleasesHeldQueue(sent));
  assert.isTrue(Orchestrator.messageReleasesHeldQueue({ ...sent, createdBy: "user" }));
  // The server's own messages (idle compaction) are not someone deciding about the queue.
  assert.isFalse(Orchestrator.messageReleasesHeldQueue({ ...sent, createdBy: "system" }));
  // Native maintenance does not continue the work, whoever sends it.
  assert.isFalse(
    Orchestrator.messageReleasesHeldQueue({ ...sent, text: " /compact ", createdBy: "user" }),
  );
  assert.isFalse(Orchestrator.messageReleasesHeldQueue({ ...sent, text: "/logout" }));
  assert.isFalse(
    Orchestrator.messageReleasesHeldQueue({
      ...sent,
      scheduledTaskId: ScheduledTaskId.make("scheduled-task:nightly"),
    }),
  );
});

it.effect("the server's idle /compact runs without releasing a held queue", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:held-compact");
    yield* createThread(threadId);
    yield* send(threadId, "brief", "start_immediately", "user");
    yield* send(threadId, "handoff 1", "queue_after_active");
    yield* stop(threadId);

    yield* send(threadId, "/compact", "start_immediately", "system");
    const state = yield* runs(threadId);
    assert.equal(state[1], "queued:held");
    assert.notInclude(state[2]!, "queued");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("tells a sender whether its message joined a held queue or released one", () =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const threadId = ThreadId.make("thread:held-send");
    yield* createThread(threadId);
    yield* send(threadId, "brief", "start_immediately", "user");
    yield* send(threadId, "handoff 1", "queue_after_active");
    yield* send(threadId, "handoff 2", "queue_after_active");
    yield* stop(threadId);

    const sent = yield* threads.sendToThread({
      projectId,
      commandId: CommandId.make("command:held-send:resume"),
      threadId,
      messageId: MessageId.make("message:held-send:resume"),
      text: "Resume the release",
      attachments: [],
      mode: "auto",
      createdBy: "agent",
      creationSource: "mcp",
    });
    assert.equal(sent.delivery, "started");
    assert.equal(sent.releasedHeldRuns, 2);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("accepts a notice sent to an idle thread, and the same notice sent again", () =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const threadId = ThreadId.make("thread:idle-notice");
    yield* createThread(threadId);
    // A remote worker's report: it starts a turn at once and is shown as a notification.
    const notice = {
      projectId,
      commandId: CommandId.make("command:idle-notice"),
      threadId,
      messageId: MessageId.make("message:idle-notice"),
      text: "Remote worker finished: completed.",
      notification: {
        source: { kind: "background_task" as const },
        outcome: "completed" as const,
        summary: "Worker reported back.",
      },
      attachments: [],
      mode: "queue" as const,
      createdBy: "agent" as const,
      creationSource: "server" as const,
    };
    const sent = yield* threads.sendToThread(notice);
    assert.equal(sent.delivery, "started");
    yield* completeActiveRun(threadId);
    // Sent again after a restart: the orchestrator replays it instead of failing.
    const again = yield* threads.sendToThread(notice);
    assert.equal(again.message.id, sent.message.id);
    assert.deepEqual(yield* runs(threadId), ["completed"]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "Resolve refuses running work, then preserves a person's Stop and the order of held messages",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("thread:resolve-stopped");
      yield* createThread(threadId);
      yield* send(threadId, "request", "start_immediately", "user");
      yield* send(threadId, "one", "queue_after_active", "schedule");
      yield* send(threadId, "two", "queue_after_active", "user");
      const settle = {
        type: "thread.settle" as const,
        threadId,
        commandId: CommandId.make("refuse:active"),
        directResolve: true,
      };
      yield* orchestrator.dispatch(settle).pipe(Effect.flip);
      assert.deepEqual((yield* runs(threadId)).slice(1), ["queued", "queued"]);
      yield* stop(threadId);
      const queued = (yield* orchestrator.getThreadProjection(threadId)).runs.slice(1);
      yield* orchestrator.dispatch({ ...settle, commandId: CommandId.make("resolve:stopped") });
      yield* send(threadId, "scheduled", "queue_after_active", "schedule").pipe(Effect.flip);
      assert.deepEqual(
        (yield* orchestrator.getThreadProjection(threadId)).runs.slice(1),
        queued.map((r) => ({ ...r, queueHeldForResolution: true })),
      );
      assert.deepEqual(yield* runs(threadId), ["interrupted", "queued:held", "queued:held"]);
      yield* orchestrator.dispatch({
        type: "thread.unsettle",
        threadId,
        commandId: CommandId.make("reopen"),
        reason: "user",
      });
      assert.deepEqual(yield* runs(threadId), ["interrupted", "queued:held", "queued:held"]);
      yield* send(threadId, "go on", "start_immediately", "user");
      assert.deepEqual(
        (yield* orchestrator.getThreadProjection(threadId)).runs.slice(1, 3).map((r) => r.id),
        queued.map((r) => r.id),
      );
      assert.deepEqual((yield* runs(threadId)).slice(1, 3), ["queued", "queued"]);
    }).pipe(Effect.provide(layerTest)),
);

it.effect.each(["settled", "active"])(
  "rejects delayed automatic recovery and resume while the Resolve hold is %s",
  (stage) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const threadId = ThreadId.make("thread:recovery-" + stage);
      yield* createThread(threadId);
      yield* send(threadId, "work", "start_immediately", "user");
      yield* send(threadId, "guard", "queue_after_active", "schedule");
      yield* stop(threadId);
      yield* orchestrator.dispatch({
        type: "thread.settle",
        threadId,
        directResolve: true,
        commandId: CommandId.make("resolve:" + stage),
      });
      if (stage === "active") {
        yield* orchestrator.dispatch({
          type: "thread.unsettle",
          threadId,
          reason: "user",
          commandId: CommandId.make("reopen:" + stage),
        });
      }
      const before = yield* orchestrator.getThreadProjection(threadId);
      const stopped = before.runs[0]!;
      const compact = contextCompactCommand(threadId, stopped.id);
      const retry = contextRetryCommand(threadId, stopped.id, null);
      for (const command of [
        compact,
        retry,
        {
          ...retry,
          commandId: CommandId.make("route-escalate:" + threadId),
          messageId: MessageId.make("route-escalate:" + threadId),
          manualContinuationOfRunId: stopped.id,
        },
        {
          ...retry,
          createdBy: "agent" as const,
          commandId: CommandId.make("command:lost-work-wake:" + stopped.id),
          messageId: MessageId.make("lost-work-wake:" + stopped.id),
        },
        {
          ...compact,
          commandId: CommandId.make("server:idle-compact:" + threadId),
          messageId: MessageId.make("message:idle-compact:" + threadId),
        },
        {
          type: "queue.resume" as const,
          threadId,
          commandId: CommandId.make("command:restart-queue-resume:" + stopped.id),
        },
        {
          type: "queue.resume" as const,
          threadId,
          commandId: CommandId.make("command:away-hold-released:" + threadId),
        },
      ]) {
        const refusal = yield* orchestrator.dispatch(command).pipe(Effect.flip);
        assert.include(
          String("cause" in refusal ? refusal.cause : ""),
          "Resolve kept this queue on hold",
        );
      }
      const after = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(after.thread.settledOverride, stage);
      assert.deepEqual(after.runs, before.runs);
      assert.deepEqual(after.messages, before.messages);
      if (stage === "active") {
        const resume = {
          type: "queue.resume" as const,
          threadId,
          commandId: CommandId.make("explicit-resume"),
        };
        yield* orchestrator.dispatch(resume);
        yield* orchestrator.dispatch(resume);
        const resumed = (yield* orchestrator.getThreadProjection(threadId)).runs;
        assert.deepEqual(
          resumed.map((r) => r.id),
          before.runs.map((r) => r.id),
        );
        assert.isNotTrue(resumed[1]!.queueHeld);
        assert.isUndefined(resumed[1]!.queueHeldForResolution);
        assert.notEqual(resumed[1]!.status, "queued");
      }
    }).pipe(Effect.provide(layerTest)),
);
