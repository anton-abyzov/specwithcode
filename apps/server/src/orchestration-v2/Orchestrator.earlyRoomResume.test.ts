import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ServerCommand,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import { limitRecoveryCommand } from "./UsageLimitRecoveryWorker.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

/**
 * 1664: a thread stopped on its usage limit with the reset five hours out.
 * When a read of the same subscription shows the limit cleared early, the
 * worker's `:room:` resume is accepted before that reset, under the thread
 * lock, only when it names the stop it was read for.
 */
const projectId = ProjectId.make("project:early-room");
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
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProviderReplayHarness.layerWithRegistry(
    { name: "early-room" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const limitedThread = (name: string) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const events = yield* EventSink.EventSinkV2;
    const threadId = ThreadId.make(`early-room:${name}`);
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`early-room:create:${name}`),
      threadId,
      projectId,
      title: "Limited thread",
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
      commandId: CommandId.make(`early-room:start:${name}`),
      threadId,
      messageId: MessageId.make(`early-room:start:${name}`),
      text: "Work on this.",
      attachments: [],
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
    const run = (yield* orchestrator.getThreadProjection(threadId)).runs[0]!;
    const now = yield* DateTime.now;
    const resetAt = DateTime.formatIso(DateTime.add(now, { hours: 5 }));
    yield* events.write({
      commandId: CommandId.make(`early-room:failure:${name}`),
      events: [
        {
          id: EventId.make(`early-room:run:${name}`),
          type: "run.updated",
          threadId,
          occurredAt: now,
          payload: { ...run, status: "failed", completedAt: now },
        },
        {
          id: EventId.make(`early-room:error:${name}`),
          type: "turn-item.updated",
          threadId,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`early-room:error:${name}`),
            type: "error",
            threadId,
            runId: run.id,
            nodeId: run.rootNodeId,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            status: "failed",
            title: "Usage limit reached",
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            failure: {
              class: "usage_limit",
              message: "Plan limit reached.",
              code: "usageLimitExceeded",
              retryable: null,
              resetAt,
            },
          },
        },
      ],
    });
    const shell = Effect.map(orchestrator.getShellSnapshot(), (snapshot) =>
      snapshot.threads.find((thread) => thread.id === threadId)!,
    );
    // Recovery armed for the reset, the way the worker's policy arm does it.
    yield* orchestrator.dispatch(
      limitRecoveryCommand(yield* shell, true, DateTime.toEpochMillis(now))!,
    );
    return { threadId, run, shell, stopMs: DateTime.toEpochMillis(now) };
  });

/** The resume recovery sends once a read showed room for the stop. */
const roomResume = (shell: Parameters<typeof limitRecoveryCommand>[0], nowMs: number) => {
  const command = limitRecoveryCommand(shell, true, nowMs, false, false, null, false, nowMs);
  assert.equal(command?.type, "message.dispatch");
  return command as Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>;
};

it.layer(layerTest)("resume when the same subscription clears early", (it) => {
  it.effect("a resume for the stop it was read for starts before the reset", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId, shell, stopMs } = yield* limitedThread("early");
      yield* TestClock.adjust("1 hour");
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const command = roomResume(yield* shell, nowMs);
      assert.include(command.commandId, `:room:${stopMs}:`);
      yield* orchestrator.dispatch(command);
      const runs = (yield* orchestrator.getThreadProjection(threadId)).runs;
      assert.lengthOf(runs, 2);
      assert.equal(runs[1]?.userMessageId, command.messageId);
    }),
  );

  it.effect("a resume naming another stop is refused", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId, shell, stopMs } = yield* limitedThread("other-stop");
      yield* TestClock.adjust("1 hour");
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const honest = roomResume(yield* shell, nowMs);
      const forged = {
        ...honest,
        commandId: CommandId.make(
          honest.commandId.replace(`:room:${stopMs}:`, `:room:${stopMs - 1}:`),
        ),
        messageId: MessageId.make(
          honest.messageId.replace(`:room:${stopMs}:`, `:room:${stopMs - 1}:`),
        ),
      };
      yield* orchestrator.dispatch(forged).pipe(Effect.exit);
      assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 1);
    }),
  );

  it.effect("a settled thread keeps its stop", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId, shell } = yield* limitedThread("settled");
      yield* TestClock.adjust("1 hour");
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const command = roomResume(yield* shell, nowMs);
      yield* orchestrator.dispatch({
        type: "thread.settle",
        commandId: CommandId.make("early-room:settle"),
        threadId,
      });
      yield* orchestrator.dispatch(command).pipe(Effect.exit);
      assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 1);
    }),
  );
});
