import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  RunId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const projectId = ProjectId.make("project:queue-follows-thread");
// The thread's own provider, which stops, and the one the fallback moves it to.
const broken = ProviderInstanceId.make("codex");
const fallback = ProviderInstanceId.make("codex_fallback");
const brokenSelection = { instanceId: broken, model: "gpt-5.1-codex" };
const fallbackSelection = { instanceId: fallback, model: "gpt-5.1-codex" };
const adapterFor = (instanceId: ProviderInstanceId) =>
  ({
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
    openSession: () => Effect.die("Runs here never reach a provider"),
  }) as ProviderAdapterV2Shape;
const layerDatabase = fixtureProjectDatabase([projectId]);
// No effect worker: runs stay unstarted, so each test decides when one ends.
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProviderReplayHarness.layerWithRegistry(
    { name: "queue-follows-thread" },
    ProviderAdapterRegistry.layerFromAdapters([adapterFor(broken), adapterFor(fallback)]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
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
      modelSelection: brokenSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
  });

const sendUser = (
  threadId: ThreadId,
  text: string,
  type: "start_immediately" | "queue_after_active",
  modelSelection?: ModelSelection,
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    return yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`send:${threadId}:${text}`),
      threadId,
      messageId: MessageId.make(`message:${threadId}:${text}`),
      text,
      attachments: [],
      dispatchMode: { type },
      ...(modelSelection === undefined ? {} : { modelSelection }),
      createdBy: "user",
      creationSource: "web",
    });
  });

/** A background-task notification, as ProviderContinuationService queues it. */
const notify = (threadId: ThreadId, text: string, creationSource: "server" | "provider") =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`provider-continuation:${threadId}:${text}`),
      threadId,
      messageId: MessageId.make(`message:${threadId}:${text}`),
      text,
      notification: {
        source: { kind: "background_task" },
        outcome: "updated",
        summary: "Background activity updated",
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource,
    });
  });

/** The fallback's continuation, as ProviderFallbackWorker dispatches it. */
const continueOnFallback = (threadId: ThreadId, stoppedRunId: RunId, prefix = "limit-fallback:") =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const id = `${prefix}${threadId}:${stoppedRunId}`;
    return yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(id),
      threadId,
      messageId: MessageId.make(id),
      modelSelection: fallbackSelection,
      text: "Continue where you left off.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "server",
    });
  });

const projectionOf = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    return yield* orchestrator.getThreadProjection(threadId);
  });

/**
 * Stops the turn with the queue held, standing in for a failure on the
 * thread's provider. An update's Stop, since no fallback continues after a
 * person's; its hold is the restart's (`queueHeldForRestart`), which a
 * fallback releases the same way as a failure's.
 */
const stopHoldingQueue = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const active = (yield* projectionOf(threadId)).runs.find((run) => run.status !== "queued")!;
    yield* orchestrator.dispatch({
      type: "run.interrupt",
      commandId: CommandId.make(`stop:${threadId}`),
      threadId,
      runId: active.id,
      holdQueue: true,
      cause: "service_update",
    });
    return active.id;
  });

/**
 * Ends the run that is executing the way a provider's final event does, and
 * waits until the queue promoted the next run.
 */
const completeAndStartNext = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const projection = yield* projectionOf(threadId);
    const run = projection.runs.find(
      (candidate) => candidate.status === "starting" || candidate.status === "running",
    )!;
    const next = projection.runs.find(
      (candidate) => candidate.status === "queued" && candidate.queueHeld !== true,
    )!;
    if (!run || !next)
      return yield* Effect.die(new Error("Missing active or queued turn in " + threadId));
    const started = yield* sink
      .stream({ afterSequence: yield* sink.latestSequence(), eventType: "run.updated" })
      .pipe(
        Stream.filter(
          (stored) =>
            stored.event.type === "run.updated" &&
            stored.event.payload.id === next.id &&
            stored.event.payload.status === "starting",
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.timeout("10 seconds"),
        Effect.forkScoped,
      );
    const now = yield* DateTime.now;
    yield* sink.write({
      commandId: CommandId.make(`complete:${run.id}`),
      events: [
        {
          id: EventId.make(`complete:${run.id}`),
          type: "run.updated",
          threadId,
          runId: run.id,
          occurredAt: now,
          payload: { ...run, status: "completed", completedAt: now },
        },
      ],
    });
    yield* Fiber.join(started);
    return (yield* projectionOf(threadId)).runs.find((candidate) => candidate.id === next.id)!;
  });

it.effect(
  "held notifications follow the thread to the provider a limit fallback moved it to",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:follows-fallback");
      yield* createThread(threadId);
      yield* sendUser(threadId, "brief", "start_immediately");
      // Queued on the thread's own provider while it worked: one wake the
      // server wrote, one the provider buffered for its own background task.
      yield* notify(threadId, "server wake", "server");
      yield* notify(threadId, "provider wake", "provider");
      const stoppedRunId = yield* stopHoldingQueue(threadId);
      const held = (yield* projectionOf(threadId)).runs.filter((run) => run.status === "queued");
      assert.deepEqual(
        held.map((run) => [run.providerInstanceId, run.queueHeld]),
        [
          [broken, true],
          [broken, true],
        ],
      );

      // The fallback continues on another provider and releases the hold.
      yield* continueOnFallback(threadId, stoppedRunId);
      const moved = yield* projectionOf(threadId);
      assert.equal(moved.thread.providerInstanceId, fallback);
      assert.isFalse(moved.runs.some((run) => run.queueHeld === true));
      // The provider's buffered wake cannot be delivered by another provider: it becomes text.
      assert.equal(
        moved.messages.find((message) => message.text === "provider wake")?.creationSource,
        "server",
      );

      // After the continuation each wake starts on the fallback, not the stopped provider.
      const first = yield* completeAndStartNext(threadId);
      assert.equal(first.providerInstanceId, fallback);
      assert.deepEqual(first.modelSelection, fallbackSelection);
      const firstThread = yield* projectionOf(threadId);
      assert.equal(firstThread.thread.providerInstanceId, fallback);
      assert.equal(
        firstThread.providerThreads.find((thread) => thread.id === first.providerThreadId)
          ?.providerInstanceId,
        fallback,
      );
      assert.equal(
        firstThread.attempts.find((attempt) => attempt.id === first.activeAttemptId)
          ?.providerInstanceId,
        fallback,
      );

      const second = yield* completeAndStartNext(threadId);
      assert.equal(second.providerInstanceId, fallback);
      assert.equal((yield* projectionOf(threadId)).thread.providerInstanceId, fallback);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  30_000,
);

it.effect(
  "a user's queued message keeps a model picked for it after the fallback releases the hold",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:follows-explicit");
      const picked = { instanceId: broken, model: "gpt-5.2-codex" };
      yield* createThread(threadId);
      yield* sendUser(threadId, "brief", "start_immediately");
      yield* sendUser(threadId, "next step", "queue_after_active", picked);
      const stoppedRunId = yield* stopHoldingQueue(threadId);

      yield* continueOnFallback(threadId, stoppedRunId);
      assert.isFalse((yield* projectionOf(threadId)).runs.some((run) => run.queueHeld === true));

      const queued = yield* completeAndStartNext(threadId);
      assert.equal(queued.providerInstanceId, broken);
      assert.deepEqual(queued.modelSelection, picked);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  30_000,
);

it.effect(
  "queued sends that took the thread's model go with the thread to the fallback",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:follows-inherited");
      yield* createThread(threadId);
      yield* sendUser(threadId, "brief", "start_immediately");
      // One send without a model, one with the model the composer showed, then a wake.
      yield* sendUser(threadId, "no model", "queue_after_active");
      yield* sendUser(threadId, "composer model", "queue_after_active", brokenSelection);
      yield* notify(threadId, "server wake", "server");
      const stoppedRunId = yield* stopHoldingQueue(threadId);

      yield* continueOnFallback(threadId, stoppedRunId);
      const released = (yield* projectionOf(threadId)).runs.filter(
        (run) => run.status === "queued",
      );
      assert.deepEqual(
        released.map((run) => [run.queueHeld, run.modelSelection]),
        [
          [false, fallbackSelection],
          [false, fallbackSelection],
          [false, brokenSelection],
        ],
      );

      for (let index = 0; index < 3; index++) {
        const started = yield* completeAndStartNext(threadId);
        assert.equal(started.providerInstanceId, fallback);
        assert.deepEqual(started.modelSelection, fallbackSelection);
        assert.equal((yield* projectionOf(threadId)).thread.providerInstanceId, fallback);
      }
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  30_000,
);

it.effect(
  "a provider-buffered wake follows the thread to its API-credit instance",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:follows-api-credits");
      yield* createThread(threadId);
      yield* sendUser(threadId, "brief", "start_immediately");
      yield* notify(threadId, "provider wake", "provider");
      const stoppedRunId = yield* stopHoldingQueue(threadId);

      yield* continueOnFallback(threadId, stoppedRunId, "limit-api:");
      const moved = yield* projectionOf(threadId);
      assert.equal(
        moved.messages.find((message) => message.text === "provider wake")?.creationSource,
        "server",
      );
      const wake = yield* completeAndStartNext(threadId);
      assert.equal(wake.providerInstanceId, fallback);
      assert.equal((yield* projectionOf(threadId)).thread.providerInstanceId, fallback);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  30_000,
);

/**
 * Fails the executing run with a provider error, the way a provider's final
 * events do, and waits until the queue reacted to it for `queuedRunId`.
 */
const failRunningAndAwait = (threadId: ThreadId, queuedRunId: RunId) =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const run = (yield* projectionOf(threadId)).runs.find(
      (candidate) => candidate.status === "starting" || candidate.status === "running",
    )!;
    const reacted = yield* sink
      .stream({ afterSequence: yield* sink.latestSequence(), eventType: "run.updated" })
      .pipe(
        Stream.filter(
          (stored) =>
            stored.event.type === "run.updated" &&
            stored.event.payload.id === queuedRunId &&
            (stored.event.payload.status === "starting" || stored.event.payload.queueHeld === true),
        ),
        Stream.take(1),
        Stream.runDrain,
        Effect.timeout("10 seconds"),
        Effect.forkScoped,
      );
    const now = yield* DateTime.now;
    yield* sink.write({
      commandId: CommandId.make(`fail:${run.id}`),
      events: [
        {
          id: EventId.make(`provider-error:${run.id}`),
          type: "turn-item.updated",
          threadId,
          runId: run.id,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`turn-item:provider-error:${run.id}`),
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId!,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 100,
            status: "failed",
            title: "Provider error",
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "error",
            failure: {
              class: "provider_error",
              message: "The provider is overloaded.",
              code: null,
              retryable: null,
            },
          },
        },
        {
          id: EventId.make(`fail:${run.id}`),
          type: "run.updated",
          threadId,
          runId: run.id,
          occurredAt: now,
          payload: { ...run, status: "failed", completedAt: now },
        },
      ],
    });
    yield* Fiber.join(reacted);
    return run;
  });

it.effect(
  "a wake that follows the thread stays held when the fallback it would start on just failed",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:follows-failed-fallback");
      yield* createThread(threadId);
      yield* sendUser(threadId, "brief", "start_immediately");
      yield* notify(threadId, "server wake", "server");
      const wake = (yield* projectionOf(threadId)).runs.find((run) => run.status === "queued")!;
      // The thread's provider fails and holds the wake behind it.
      const failedRun = yield* failRunningAndAwait(threadId, wake.id);
      assert.equal(
        (yield* projectionOf(threadId)).runs.find((run) => run.id === wake.id)?.queueHeld,
        true,
      );

      yield* continueOnFallback(threadId, failedRun.id);
      const continuation = (yield* projectionOf(threadId)).runs.find(
        (run) => run.status === "starting" || run.status === "running",
      )!;
      assert.equal(continuation.providerInstanceId, fallback);

      // The fallback fails too: the wake, which would start there, is held again.
      yield* failRunningAndAwait(threadId, wake.id);
      const after = (yield* projectionOf(threadId)).runs.find((run) => run.id === wake.id)!;
      assert.equal(after.status, "queued");
      assert.equal(after.queueHeld, true);
      assert.equal(after.providerInstanceId, broken);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  30_000,
);

it("the server's continuations of a stopped thread release its held queue", () => {
  const resume = {
    commandId: CommandId.make("limit-resume:thread:run:1"),
    messageId: MessageId.make("limit-resume:thread:run:1"),
    text: "Continue where you left off.",
    attachments: [],
    createdBy: "user",
    creationSource: "server",
    usageLimitContinuationOfRunId: RunId.make("run:1"),
  } as const;
  assert.isTrue(Orchestrator.messageReleasesHeldQueue(resume));
  for (const prefix of [
    "limit-fallback:",
    "provider-fallback:",
    "limit-api:",
    "limit-return:",
    "provider-retry:",
  ])
    assert.isTrue(
      Orchestrator.messageReleasesHeldQueue({
        ...resume,
        commandId: CommandId.make(`${prefix}thread:run`),
        messageId: MessageId.make(`${prefix}thread:run`),
      }),
    );
  // Only the server's own continuations; the same id from elsewhere decides nothing.
  assert.isFalse(Orchestrator.messageReleasesHeldQueue({ ...resume, creationSource: "web" }));
  // Native maintenance sent ahead of a continuation leaves the hold to the continuation.
  assert.isFalse(Orchestrator.messageReleasesHeldQueue({ ...resume, text: "/compact" }));
});

// Cross-transition regression eval. A lost acknowledgement can replay a send
// after Stop or a provider switch. Receipts must still protect the original
// work, including a model override surrounded by inherited choices.
it.effect("core outcomes survive lost acknowledgements across Stop and provider fallback", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sql = yield* SqlClient.SqlClient;
    // Fixed development cases plus an independent, reproducible validation
    // permutation. CI supplies the run ID so a rerun keeps the same inputs.
    const seed = process.env.PERSI_EVAL_SEED ?? "1890";
    assert.match(seed, /^\d+$/, "PERSI_EVAL_SEED must be numeric");
    const variant = Number(BigInt(seed) % 486n);
    const picked = { instanceId: broken, model: "gpt-5.2-codex" };
    const workflows = ["send", "stop", "routing", "retry", "history"] as const;
    type Workflow = (typeof workflows)[number];
    const failures: string[] = [];
    const scores = new Map<Workflow, Set<string>>();
    const cases = [
      { name: "control", choices: [0], personal: true },
      { name: "mixed-stop", choices: [2, 1], personal: true },
      { name: "inherited", choices: [0, 1], personal: false },
      { name: "override", choices: [1, 2, 0], personal: false },
      {
        name: "validation-" + seed,
        choices: Array.from({ length: 5 }, (_, i) => Math.floor(variant / 3 ** i) % 3),
        personal: false,
      },
    ];
    for (const { name, choices, personal } of cases) {
      const scenario = Effect.gen(function* () {
        const threadId = ThreadId.make("thread:eval-" + name);
        const prefix =
          choices.length === 5 && variant >= 243 ? "provider-fallback:" : "limit-fallback:";
        // Omitted, echoed by the composer, or explicitly changed by the user.
        const selections = [undefined, brokenSelection, picked];
        const grade = (workflow: Workflow, actual: unknown, expected: unknown) => {
          try {
            assert.deepEqual(actual, expected, name + "/" + workflow);
            const passed = scores.get(workflow) ?? new Set<string>();
            passed.add(name);
            scores.set(workflow, passed);
          } catch (error) {
            failures.push(String(error) + " " + JSON.stringify({ actual, expected }));
          }
        };
        const texts = choices.map((_, index) => "follow-up " + index + " ✓");
        const messageId = (text: string) => MessageId.make("message:" + threadId + ":" + text);
        const sendBatch = () =>
          Effect.gen(function* () {
            const receipts = [yield* sendUser(threadId, "brief", "start_immediately")];
            for (const [index, text] of texts.entries()) {
              receipts.push(
                yield* sendUser(threadId, text, "queue_after_active", selections[choices[index]!]),
              );
            }
            return receipts;
          });
        yield* createThread(threadId);
        const original = yield* sendBatch();
        const sent = yield* projectionOf(threadId);
        const first = sent.runs[0]!;
        const starts = () =>
          sql<{
            run_id: string;
          }>`SELECT json_extract(payload_json, '$.runId') AS run_id FROM orchestration_v2_effect_outbox WHERE thread_id = ${threadId} AND effect_type = 'provider-turn.start' AND status = 'pending' ORDER BY rowid`.pipe(
            Effect.map((rows) => rows.map((row) => row.run_id)),
          );
        grade(
          "send",
          [yield* starts(), sent.runs.map((r) => [r.userMessageId, r.status])],
          [
            [first.id],
            [[messageId("brief"), "starting"], ...texts.map((text) => [messageId(text), "queued"])],
          ],
        );
        const interrupt = () =>
          orchestrator.dispatch({
            type: "run.interrupt",
            commandId: CommandId.make("stop:" + threadId),
            threadId,
            runId: first.id,
            holdQueue: true,
            ...(personal ? {} : { cause: "service_update" as const }),
          });
        const stopReceipt = yield* interrupt();
        const stopped = yield* projectionOf(threadId);
        const state = (view: typeof sent) =>
          view.runs.map((r) => [r.id, r.status, r.queueHeld === true]);
        const held = [
          [first.id, "interrupted", false],
          ...sent.runs.slice(1).map((r) => [r.id, "queued", true]),
        ];
        grade(
          "stop",
          [
            state(stopped),
            stopped.runs.slice(1).map((r) => r.queueHeldForRestart === true),
            yield* starts(),
          ],
          [held, texts.map(() => !personal), []],
        );
        const deliveryId = MessageId.make(
          personal ? "message:update-requeue:" + first.id : prefix + threadId + ":" + first.id,
        );
        const deliver = () =>
          personal
            ? orchestrator.dispatch({
                type: "message.dispatch",
                commandId: CommandId.make("command:update-requeue:" + first.id),
                threadId,
                messageId: deliveryId,
                text: "Delayed follow-up",
                attachments: [],
                modelSelection: brokenSelection,
                dispatchMode: { type: "queue_after_active" },
                createdBy: "user",
                creationSource: "web",
              })
            : continueOnFallback(threadId, first.id, prefix);
        // A user may run maintenance without releasing their Stop. Simulate
        // a delayed update requeue arriving while that maintenance is active.
        if (personal) yield* sendUser(threadId, "/compact", "start_immediately");
        const initialStarts = yield* starts();
        assert.lengthOf(initialStarts, personal ? 1 : 0, name + " active maintenance starts");
        const delivery = yield* deliver();
        const effects = () =>
          sql`SELECT effect_id, status, payload_json FROM orchestration_v2_effect_outbox WHERE thread_id = ${threadId} ORDER BY effect_id`;
        const pending = yield* effects();
        const before = yield* projectionOf(threadId);
        const replay = yield* sendBatch();
        const replayStop = yield* interrupt();
        const replayDelivery = yield* deliver();
        const after = yield* projectionOf(threadId);
        grade(
          "retry",
          [
            replay,
            replayStop,
            replayDelivery,
            state(after),
            after.messages,
            after.attempts,
            yield* effects(),
          ],
          [
            original,
            stopReceipt,
            delivery,
            state(before),
            before.messages,
            before.attempts,
            pending,
          ],
        );
        if (personal) {
          grade(
            "routing",
            [
              after.thread.providerInstanceId,
              state(after).slice(0, held.length),
              after.runs.find((r) => r.userMessageId === messageId("/compact"))?.id,
              after.runs
                .filter((r) => r.status === "queued")
                .map((r) => [
                  r.userMessageId,
                  r.status,
                  r.queueHeld,
                  r.queueHeldForRestart === true,
                ]),
              yield* starts(),
            ],
            [
              broken,
              held,
              initialStarts[0],
              [...texts.map(messageId), deliveryId].map((id) => [id, "queued", true, false]),
              initialStarts,
            ],
          );
        } else {
          const promoted = [];
          const continuation = after.runs.find((r) => r.userMessageId === deliveryId)!;
          const expectedStarts = [...initialStarts, continuation.id];
          const observedStarts = yield* starts();
          for (let index = 0; index < texts.length; index++) {
            const run = yield* completeAndStartNext(threadId);
            const view = yield* projectionOf(threadId);
            promoted.push({
              id: run.id,
              message: run.userMessageId,
              status: run.status,
              selection: run.modelSelection,
              provider: run.providerInstanceId,
              thread: view.thread.providerInstanceId,
              providerThread: view.providerThreads.find((t) => t.id === run.providerThreadId)
                ?.providerInstanceId,
              attempt: view.attempts.find((a) => a.id === run.activeAttemptId)?.providerInstanceId,
              starts: yield* starts(),
            });
          }
          grade(
            "routing",
            [after.thread.providerInstanceId, observedStarts, promoted],
            [
              fallback,
              expectedStarts,
              texts.map((text, i) => {
                const selection = choices[i] === 2 ? picked : fallbackSelection;
                const provider = selection.instanceId;
                return {
                  id: sent.runs[i + 1]!.id,
                  message: messageId(text),
                  status: "starting",
                  selection,
                  provider,
                  thread: provider,
                  providerThread: provider,
                  attempt: provider,
                  starts: [...expectedStarts, ...sent.runs.slice(1, i + 2).map((r) => r.id)],
                };
              }),
            ],
          );
        }
        const final = yield* projectionOf(threadId);
        const expected = ["brief", ...texts].map((text) => [messageId(text), text]);
        if (personal) expected.splice(1, 0, [messageId("/compact"), "/compact"]);
        expected.push([
          deliveryId,
          personal ? "Delayed follow-up" : "Continue where you left off.",
        ]);
        grade(
          "history",
          final.messages.map((m) => [m.id, m.text]),
          expected,
        );
      });
      yield* scenario.pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            failures.push(name + " failed: " + String(cause));
          }),
        ),
      );
    }
    // Never derive verdicts from Vitest's formatted console output.
    const report = process.env.PERSI_EVAL_REPORT;
    if (report) {
      const passed = Object.fromEntries(
        workflows.map((key) => [key, [...(scores.get(key) ?? [])]]),
      );
      const fs = yield* Effect.provide(FileSystem.FileSystem, NodeFileSystem.layer);
      yield* fs.writeFileString(report, JSON.stringify({ seed, passed }), { flag: "wx" });
    }
    for (const workflow of workflows) {
      if (scores.get(workflow)?.size !== 5) failures.push(workflow + " below frozen floor 5/5");
    }
    assert.deepEqual(failures, []);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);
