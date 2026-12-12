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
 * 1684: a thread stopped on its usage limit with no reset time waits 5
 * minutes before its first derived resume. When the stopped instance is
 * signed in again, the worker's `:signin:` resume is accepted before that
 * wait ends, under the thread lock, only for such a stop and only with a
 * sign-in later than the stop and not in the future.
 */
const projectId = ProjectId.make("project:sign-in");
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
    { name: "sign-in" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

const limitedThread = (name: string, reset: "none" | "ahead" = "none") =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const events = yield* EventSink.EventSinkV2;
    const threadId = ThreadId.make(`sign-in:${name}`);
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`sign-in:create:${name}`),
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
      commandId: CommandId.make(`sign-in:start:${name}`),
      threadId,
      messageId: MessageId.make(`sign-in:start:${name}`),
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
      commandId: CommandId.make(`sign-in:failure:${name}`),
      events: [
        {
          id: EventId.make(`sign-in:run:${name}`),
          type: "run.updated",
          threadId,
          occurredAt: now,
          payload: { ...run, status: "failed", completedAt: now },
        },
        {
          id: EventId.make(`sign-in:error:${name}`),
          type: "turn-item.updated",
          threadId,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`sign-in:error:${name}`),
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
              ...(reset === "ahead" ? { resetAt } : {}),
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

/** The resume recovery sends once the stopped instance was seen signing in again. */
const signInResume = (
  shell: Parameters<typeof limitRecoveryCommand>[0],
  nowMs: number,
  signedInMs: number,
) => {
  const command = limitRecoveryCommand(
    shell,
    true,
    nowMs,
    false,
    false,
    null,
    false,
    null,
    signedInMs,
  );
  assert.equal(command?.type, "message.dispatch");
  return command as Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>;
};

const withMark = <T extends { commandId: string; messageId: string }>(
  command: T,
  from: string,
  to: string,
): T => ({
  ...command,
  commandId: CommandId.make(command.commandId.replace(from, to)),
  messageId: MessageId.make(command.messageId.replace(from, to)),
});

it.layer(layerTest)("resume when the stopped instance is signed in again", (it) => {
  it.effect("a stop with no reset time resumes at the sign-in, before its wait ends", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId, shell, stopMs } = yield* limitedThread("now");
      yield* TestClock.adjust("1 minute");
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      // Without a sign-in the derived wait still holds the stop.
      assert.isNull(limitRecoveryCommand(yield* shell, true, nowMs));
      const command = signInResume(yield* shell, nowMs, stopMs + 30_000);
      assert.include(command.commandId, `:signin:${stopMs + 30_000}:`);
      yield* orchestrator.dispatch(command);
      const runs = (yield* orchestrator.getThreadProjection(threadId)).runs;
      assert.lengthOf(runs, 2);
      assert.equal(runs[1]?.userMessageId, command.messageId);
    }),
  );

  it.effect.each([
    ["a sign-in from before the stop", (stopMs: number) => stopMs - 1],
    ["a sign-in at the stop", (stopMs: number) => stopMs],
    ["a sign-in in the future", (stopMs: number) => stopMs + 10 * 60_000],
  ] as const)("refuses %s", ([name, forgedAt]) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId, shell, stopMs } = yield* limitedThread(`forged-${name.length}`);
      yield* TestClock.adjust("1 minute");
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const honest = signInResume(yield* shell, nowMs, stopMs + 30_000);
      const forged = withMark(
        honest,
        `:signin:${stopMs + 30_000}:`,
        `:signin:${forgedAt(stopMs)}:`,
      );
      yield* orchestrator.dispatch(forged).pipe(Effect.exit);
      assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 1);
    }),
  );

  it.effect("a stop whose reported reset is still ahead keeps waiting for it", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId, shell, stopMs } = yield* limitedThread("reset-ahead", "ahead");
      yield* TestClock.adjust("1 hour");
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      // The worker builds no sign-in resume for it.
      assert.isNull(
        limitRecoveryCommand(yield* shell, true, nowMs, false, false, null, false, null, nowMs),
      );
      // One made up from a resume the worker does send is refused as well.
      const room = limitRecoveryCommand(
        yield* shell,
        true,
        nowMs,
        false,
        false,
        null,
        false,
        nowMs,
      );
      assert.equal(room?.type, "message.dispatch");
      if (room?.type !== "message.dispatch") return;
      const forged = withMark(room, `:room:${stopMs}:`, `:signin:${nowMs - 1}:`);
      assert.include(forged.commandId, ":signin:");
      yield* orchestrator.dispatch(forged).pipe(Effect.exit);
      assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 1);
    }),
  );

  it.effect("a settled thread keeps its stop", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const { threadId, shell, stopMs } = yield* limitedThread("settled");
      yield* TestClock.adjust("1 minute");
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const command = signInResume(yield* shell, nowMs, stopMs + 30_000);
      yield* orchestrator.dispatch({
        type: "thread.settle",
        commandId: CommandId.make("sign-in:settle"),
        threadId,
      });
      yield* orchestrator.dispatch(command).pipe(Effect.exit);
      assert.lengthOf((yield* orchestrator.getThreadProjection(threadId)).runs, 1);
    }),
  );
});
