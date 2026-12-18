// The advisor's orchestration: a thread's own advisor choice, and the
// read-only child an `advisor` consult starts.
// @effect-diagnostics-next-line nodeBuiltinImport:off - exercise the actual HTTP status and raw headers.
import { createServer, get, type IncomingMessage } from "node:http";
import { once } from "node:events";
import { layerTest as acpLayer, runTurn } from "./Adapters/AcpReply.testkit.ts";
import { fixtureProjectDatabase } from "../project/ProjectWorkspace.testkit.ts";
import { vi } from "vite-plus/test";
import { ProviderSessionManagerV2 } from "./ProviderSessionManager.ts";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProviderFailure,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { AdvisorLimits, advisorHolds } from "./AdvisorFallback.ts";

import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import type { ProviderAdapterV2Shape } from "./ProviderAdapter.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const advisorSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-fable-5-2",
};
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for advisor records"),
} as ProviderAdapterV2Shape;
const advisorAdapter = {
  ...adapter,
  instanceId: advisorSelection.instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
} as ProviderAdapterV2Shape;
const projectId = ProjectId.make("project:advisor");
const layerDatabase = fixtureProjectDatabase([projectId]);
const layerTest = Layer.mergeAll(
  layerDatabase,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "orchestrator-advisor" },
    ProviderAdapterRegistry.layerFromAdapters([adapter, advisorAdapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

/** A thread with a run in progress, in the given modes. */
const threadWithRun = (
  name: string,
  modes: { runtimeMode: RuntimeMode; interactionMode: ProviderInteractionMode } = {
    runtimeMode: "full-access",
    interactionMode: "default",
  },
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threadId = ThreadId.make(`thread:${name}`);
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create-${name}`),
      threadId,
      projectId,
      title: name,
      modelSelection,
      ...modes,
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`start-${name}`),
      threadId,
      messageId: MessageId.make(`message:${name}`),
      text: "Work on it",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    const run = (yield* projections.getThreadProjection(threadId)).runs[0]!;
    return { threadId, run };
  });

const setAdvisorMode = (threadId: ThreadId, key: string, advisorMode: "on" | "off" | null) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "thread.advisor-mode.set",
      commandId: CommandId.make(`advisor-mode-${key}`),
      threadId,
      advisorMode,
    }),
  );

const delegate = (
  parent: { threadId: ThreadId; run: { id: RunId; rootNodeId: unknown } },
  key: string,
  purpose?: "advisor",
  selection = advisorSelection,
) =>
  Effect.flatMap(Orchestrator.OrchestratorV2, (orchestrator) =>
    orchestrator.dispatch({
      type: "delegated_task.request",
      commandId: CommandId.make(`delegate-${key}`),
      parentThreadId: parent.threadId,
      parentRunId: parent.run.id,
      parentNodeId: parent.run.rootNodeId as never,
      task: "Review the work so far",
      modelSelection: purpose === "advisor" ? selection : modelSelection,
      runtimeMode: "full-access",
      interactionMode: "plan",
      completionWake: "settled_only",
      ...(purpose === undefined ? {} : { purpose }),
      createdBy: "agent",
      creationSource: "mcp",
    }),
  );

const grokSelection = { instanceId: ProviderInstanceId.make("grok"), model: "grok-4.6" };
const nextSelection = { instanceId: ProviderInstanceId.make("muse"), model: "muse-wonder-1.0" };
const gatewaySelection = {
  instanceId: ProviderInstanceId.make("antigravity"),
  model: "gemini-4-neon",
};
const fallbackLayer = (first = grokSelection, available = true, middle: (typeof first)[] = []) =>
  ProviderReplayHarness.layerWithRegistry(
    { name: "advisor-limit" },
    ProviderAdapterRegistry.layerFromAdapters([
      adapter,
      {
        ...adapter,
        instanceId: first.instanceId,
        driver: ProviderDriverKind.make(first.instanceId),
      },
      ...middle.map(({ instanceId }) => ({
        ...adapter,
        instanceId,
        driver: ProviderDriverKind.make(instanceId),
      })),
      { ...adapter, instanceId: nextSelection.instanceId, driver: ProviderDriverKind.make("muse") },
    ]),
    {
      databaseLayer: layerDatabase,
      runEffectWorker: false,
      projectSettingsOverrides: {
        [projectId]: {
          advisor: { model: first },
          modelLanes: { complex: [first, ...middle, nextSelection] },
        },
      },
    },
  ).pipe(
    Layer.provide(
      Layer.mock(ProviderRegistry)({
        getProviders: Effect.succeed(
          [first, ...middle, nextSelection, modelSelection].map(({ instanceId, model }) => ({
            instanceId,
            driver: ProviderDriverKind.make(instanceId),
            enabled: available || instanceId === first.instanceId,
            installed: true,
            status: "ready" as const,
            auth: { status: "authenticated" as const },
            checkedAt: "2026-01-01T00:00:00.000Z",
            version: null,
            models: [{ slug: model, name: model, isCustom: false, capabilities: null }],
            slashCommands: [],
            skills: [],
          })),
        ),
      }),
    ),
  );

const failAttempt = (
  threadId: ThreadId,
  taskId: string,
  name: string,
  failure?: OrchestrationV2ProviderFailure,
  streamed?: string,
) =>
  Effect.gen(function* () {
    const events = yield* EventSink.EventSinkV2;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const run = (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
    const now = yield* DateTime.now;
    const afterSequence = yield* events.latestSequence();
    yield* events.write({
      commandId: CommandId.make(`advisor-limit:failure:${name}`),
      events: [
        {
          id: EventId.make(`advisor-limit:run:${name}`),
          type: "run.updated",
          threadId,
          occurredAt: now,
          payload: {
            ...run,
            status: "failed",
            startedAt: now,
            completedAt: now,
          },
        },
        ...(streamed === undefined
          ? []
          : [
              {
                id: EventId.make(`advisor-limit:stream:${name}`),
                type: "turn-item.updated" as const,
                threadId,
                occurredAt: now,
                payload: {
                  id: TurnItemId.make(`advisor-limit:stream:${name}`),
                  type: "assistant_message" as const,
                  messageId: MessageId.make(`stream:${name}`),
                  text: streamed,
                  streaming: false,
                  threadId,
                  runId: run.id,
                  nodeId: run.rootNodeId,
                  providerThreadId: null,
                  providerTurnId: null,
                  nativeItemRef: null,
                  parentItemId: null,
                  ordinal: 1,
                  status: "completed" as const,
                  title: "Assistant",
                  startedAt: now,
                  completedAt: now,
                  updatedAt: now,
                },
              },
            ]),
        {
          id: EventId.make(`advisor-limit:error:${name}`),
          type: "turn-item.updated",
          threadId,
          occurredAt: now,
          payload: {
            id: TurnItemId.make(`advisor-limit:error:${name}`),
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
            failure: failure ?? {
              class: "usage_limit",
              message: "Grok usage limit reached. Try again later.",
              code: "-32003",
              retryable: null,
              resetAt:
                name === "first"
                  ? DateTime.formatIso(DateTime.subtract(now, { seconds: 1 }))
                  : null,
            },
          },
        },
      ],
    });

    yield* events.stream({ afterSequence }).pipe(
      Stream.filter(
        ({ event }) =>
          (event.type === "run.created" &&
            event.threadId === threadId &&
            event.payload.id !== run.id) ||
          (event.type === "subagent.updated" &&
            event.payload.id === taskId &&
            event.payload.status === "failed"),
      ),
      Stream.runHead,
    );
  });
const withFallback = Layer.merge(
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  fallbackLayer(),
);
it.effect("continues a limited advisor in one child and settles once when the order is spent", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;

    const parent = yield* threadWithRun("limit");
    yield* delegate(parent, "limit", "advisor", grokSelection);
    const task = (yield* orchestrator.getThreadProjection(parent.threadId)).subagents[0]!;
    const threadId = task.childThreadId!;
    const now = yield* DateTime.now;
    for (const name of ["first", "last"]) {
      yield* failAttempt(threadId, task.id, name);
      const child = yield* orchestrator.getThreadProjection(threadId);
      const tasks = (yield* orchestrator.getThreadProjection(parent.threadId)).subagents;
      assert.equal(tasks.length, 1);
      assert.equal(child.runs.length, 2);
      assert.equal(child.runs[1]!.providerInstanceId, nextSelection.instanceId);
      assert.equal(child.thread.runtimeMode, "approval-required");
      if (name === "first") {
        assert.isNull(tasks[0]!.result);
        const ms = DateTime.toEpochMillis(now);
        assert.isTrue((yield* advisorHolds(ms)).limitedInstanceIds.has(grokSelection.instanceId));
        assert.isFalse(
          (yield* advisorHolds(ms + 3600001)).limitedInstanceIds.has(grokSelection.instanceId),
        );
      } else {
        assert.equal(tasks[0]!.status, "failed");
        assert.equal(tasks[0]!.providerInstanceId, nextSelection.instanceId);
      }
    }
  }).pipe(Effect.provide(withFallback), Effect.provideService(AdvisorLimits, new Map())),
);

it.effect("stores a thread's advisor choice in its projection and shell", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { threadId } = yield* threadWithRun("mode");
    const read = Effect.gen(function* () {
      const thread = (yield* projections.getThreadProjection(threadId)).thread;
      const shell = yield* projections.getThreadShell(threadId);
      return { thread: thread.advisorMode ?? null, shell: shell?.advisorMode ?? null };
    });
    assert.deepEqual(yield* read, { thread: null, shell: null });
    for (const [key, mode] of [
      ["on", "on"],
      ["off", "off"],
      ["follow", null],
      ["on-again", "on"],
    ] as const) {
      const result = yield* setAdvisorMode(threadId, key, mode);
      assert.include(
        result.storedEvents.map((stored) => stored.event.type),
        "thread.metadata-updated",
      );
      assert.deepEqual(yield* read, { thread: mode, shell: mode });
    }
    // Setting the same choice again changes nothing.
    yield* setAdvisorMode(threadId, "on-repeat", "on");
    assert.deepEqual(yield* read, { thread: "on", shell: "on" });
  }).pipe(Effect.provide(layerTest)),
);

it.effect("starts an advisor child read-only and marked, without the parent's advisor choice", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    // A plan-mode, full-access parent, so the child's modes prove they were forced.
    const parent = yield* threadWithRun("advised", {
      runtimeMode: "full-access",
      interactionMode: "plan",
    });
    yield* setAdvisorMode(parent.threadId, "advised-on", "on");
    yield* delegate(parent, "advisor", "advisor");
    const task = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!;
    assert.equal(task.purpose, "advisor");
    assert.equal(task.runId, parent.run.id);
    const child = (yield* projections.getThreadProjection(task.childThreadId!)).thread;
    assert.equal(child.purpose, "advisor");
    assert.equal(child.runtimeMode, "approval-required");
    assert.equal(child.interactionMode, "default");
    assert.isUndefined(child.advisorMode);
    assert.equal(child.lineage.relationshipToParent, "subagent");
    const shell = yield* projections.getThreadShell(task.childThreadId!);
    assert.equal(shell?.purpose, "advisor");
    assert.isUndefined(shell?.advisorMode);

    // A later change to the task's wake policy keeps it an advisor consult.
    yield* orchestrator.dispatch({
      type: "delegated_task.wake-policy",
      commandId: CommandId.make("advisor-wake-policy"),
      parentThreadId: parent.threadId,
      taskId: task.id,
      completionWake: "always",
    });
    const updated = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!;
    assert.equal(updated.completionWake, "always");
    assert.equal(updated.purpose, "advisor");

    // An advisor child keeps no advisor choice of its own.
    yield* setAdvisorMode(task.childThreadId!, "child-on", "on");
    // Nor a review choice: it is not the author of the work it advises on.
    yield* orchestrator.dispatch({
      type: "thread.review-mode.set",
      commandId: CommandId.make("advisor-child-review-on"),
      threadId: task.childThreadId!,
      reviewMode: "on",
    });
    const after = (yield* projections.getThreadProjection(task.childThreadId!)).thread;
    assert.isUndefined(after.advisorMode);
    assert.isUndefined(after.reviewMode);
    assert.equal(after.purpose, "advisor");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("refuses delegation from an advisor child", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const parent = yield* threadWithRun("advisor-parent");
    yield* delegate(parent, "advisor-child", "advisor");
    const childThreadId = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!
      .childThreadId!;
    const child = yield* projections.getThreadProjection(childThreadId);
    const childRun = child.runs[0] ?? {
      id: RunId.make("run:advisor-child"),
      rootNodeId: parent.run.rootNodeId,
    };
    for (const purpose of [undefined, "advisor"] as const) {
      const exit = yield* Effect.exit(
        delegate({ threadId: childThreadId, run: childRun }, `from-advisor-${purpose}`, purpose),
      );
      assert.equal(exit._tag, "Failure");
      assert.include(String(JSON.stringify(exit)), "An advisor cannot delegate work");
    }
    assert.lengthOf((yield* projections.getThreadProjection(childThreadId)).subagents, 0);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("gives an ordinary delegated child neither the advisor choice nor the mark", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const parent = yield* threadWithRun("ordinary");
    yield* setAdvisorMode(parent.threadId, "ordinary-on", "on");
    yield* delegate(parent, "ordinary-child");
    const task = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!;
    assert.isUndefined(task.purpose);
    const child = (yield* projections.getThreadProjection(task.childThreadId!)).thread;
    assert.isUndefined(child.advisorMode);
    assert.isUndefined(child.purpose);
    assert.equal(child.interactionMode, "plan");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("starts a review delegation's child with its advisor off, in the stored thread", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const parent = yield* threadWithRun("review-parent");
    yield* orchestrator.dispatch({
      type: "delegated_task.request",
      commandId: CommandId.make("delegate-review-child"),
      parentThreadId: parent.threadId,
      parentRunId: parent.run.id,
      parentNodeId: parent.run.rootNodeId as never,
      task: "Review the change",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      completionWake: "settled_only",
      advisorMode: "off",
      createdBy: "agent",
      creationSource: "mcp",
    });
    const task = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!;
    const child = (yield* projections.getThreadProjection(task.childThreadId!)).thread;
    assert.equal(child.advisorMode, "off");
    assert.isUndefined(child.purpose);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("ends a stuck advisor child the way a consult does: no wake-up, stopped, archived", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const parent = yield* threadWithRun("stuck");
    yield* delegate(parent, "stuck-advisor", "advisor");
    // The call that gave up waiting armed a wake-up, as `wait` does.
    const task = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!;
    yield* orchestrator.dispatch({
      type: "delegated_task.wake-policy",
      commandId: CommandId.make("stuck-wake-policy"),
      parentThreadId: parent.threadId,
      taskId: task.id,
      completionWake: "always",
    });
    const childThreadId = task.childThreadId!;
    const childBefore = yield* projections.getThreadProjection(childThreadId);
    assert.isAbove(childBefore.runs.length, 0);

    const eventSink = yield* EventSink.EventSinkV2;
    const afterSequence = yield* eventSink.latestSequence();
    // The same three commands, in the same order, as the consult's `abandon`.
    yield* orchestrator.dispatch({
      type: "delegated_task.completion-delivery.dispose",
      commandId: CommandId.make("stuck-dispose"),
      parentThreadId: parent.threadId,
      taskId: task.id,
    });
    yield* orchestrator.dispatch({
      type: "thread.stop",
      commandId: CommandId.make("stuck-stop"),
      threadId: childThreadId,
      reason: "The advisor waited on a request nobody answers.",
      cause: "delegated_cancel",
    });
    yield* orchestrator.dispatch({
      type: "thread.archive",
      commandId: CommandId.make("stuck-archive"),
      threadId: childThreadId,
    });

    // The stopped run ends the task, so the next consult does not pick it up again.
    const ended = yield* eventSink.stream({ afterSequence, eventType: "subagent.updated" }).pipe(
      Stream.filter(
        (stored) =>
          stored.event.type === "subagent.updated" &&
          stored.event.payload.id === task.id &&
          ["completed", "failed", "cancelled", "interrupted"].includes(stored.event.payload.status),
      ),
      Stream.runHead,
    );
    assert.isTrue(ended._tag === "Some");
    const after = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!;
    assert.include(["failed", "cancelled", "interrupted"], after.status);
    assert.equal(after.completionDelivery?.state, "disposed");
    assert.equal(after.purpose, "advisor");
    const shell = yield* projections.getThreadShell(childThreadId);
    assert.isNotNull(shell?.archivedAt ?? null);
    assert.isNull(shell?.activeRunId ?? null);
  }).pipe(Effect.provide(layerTest)),
);

/**
 * A consult whose call said working: its child answers with `advice` (or
 * says nothing), and the wake-up goes out as the caller's queued message, the
 * way the continuation service sends it.
 */
const consultToWakeUp = (
  name: string,
  advice: string | null,
  limited: boolean | OrchestrationV2ProviderFailure = false,
) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const eventSink = yield* EventSink.EventSinkV2;
    const parent = yield* threadWithRun(name);
    yield* delegate(
      parent,
      `${name}-advisor`,
      "advisor",
      typeof limited === "object" ? gatewaySelection : limited ? grokSelection : advisorSelection,
    );
    const task = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!;
    const childThreadId = task.childThreadId!;
    // The call that gave up waiting armed the wake-up, as `wait` does.
    yield* orchestrator.dispatch({
      type: "delegated_task.wake-policy",
      commandId: CommandId.make(`${name}-wake-policy`),
      parentThreadId: parent.threadId,
      taskId: task.id,
      completionWake: "always",
    });

    if (limited)
      yield* failAttempt(
        childThreadId,
        task.id,
        name,
        typeof limited === "object" ? limited : undefined,
      );
    // The advisor's run ends, with or without an answer.
    const childRun = (yield* projections.getThreadProjection(childThreadId)).runs.at(-1)!;
    const now = yield* DateTime.now;
    const afterAnswer = yield* eventSink.latestSequence();
    yield* eventSink.write({
      commandId: CommandId.make(`command:${name}-advisor-answer`),
      events: [
        ...(advice === null
          ? []
          : [
              {
                id: EventId.make(`event:${name}-advisor-answer`),
                type: "message.updated" as const,
                threadId: childThreadId,
                runId: childRun.id,
                occurredAt: now,
                payload: {
                  id: MessageId.make(`message:${name}-advisor-answer`),
                  threadId: childThreadId,
                  runId: childRun.id,
                  nodeId: null,
                  role: "assistant" as const,
                  text: advice,
                  attachments: [],
                  streaming: false,
                  createdBy: "agent" as const,
                  creationSource: "server" as const,
                  createdAt: now,
                  updatedAt: now,
                },
              },
            ]),
        {
          id: EventId.make(`event:${name}-advisor-run-completed`),
          type: "run.updated",
          threadId: childThreadId,
          runId: childRun.id,
          providerInstanceId: childRun.providerInstanceId,
          occurredAt: now,
          payload: { ...childRun, status: "completed", startedAt: now, completedAt: now },
        },
      ],
    });
    yield* eventSink.stream({ afterSequence: afterAnswer, eventType: "subagent.updated" }).pipe(
      Stream.filter(
        (stored) =>
          stored.event.type === "subagent.updated" &&
          stored.event.payload.id === task.id &&
          stored.event.payload.status === "completed",
      ),
      Stream.runHead,
    );

    const reserved = (yield* projections.getThreadProjection(parent.threadId)).runs.find(
      (run) => run.id === parent.run.id,
    )!.delegatedCompletion!.delivery!;
    assert.deepEqual(reserved.taskIds, [task.id]);
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`${name}-wake-dispatch`),
      threadId: parent.threadId,
      messageId: reserved.messageId,
      text: "ignored: the orchestrator writes a wake-up's text",
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
      delegatedCompletion: {
        parentRunId: parent.run.id,
        generation: reserved.generation,
        taskIds: reserved.taskIds,
      },
    });
    const woken = yield* projections.getThreadProjection(parent.threadId);
    const message = woken.messages.find((candidate) => candidate.id === reserved.messageId)!;
    // Until the caller has taken it in, the consult is still the one in flight.
    assert.equal(woken.subagents[0]!.completionDelivery?.state, "claimed");
    assert.isNull((yield* projections.getThreadShell(childThreadId))?.archivedAt ?? null);
    return {
      parent,
      task,
      childThreadId,
      message,
      wakeRun: woken.runs.find((run) => run.id === message.runId)!,
      now,
    };
  });

/** The child's archive, once the orchestrator gets to it. */
const awaitArchive = (childThreadId: ThreadId, afterSequence: number) =>
  Effect.flatMap(EventSink.EventSinkV2, (eventSink) =>
    eventSink.stream({ afterSequence, eventType: "thread.archived" }).pipe(
      Stream.filter((stored) => stored.event.threadId === childThreadId),
      Stream.runHead,
    ),
  );

it.effect(
  "wakes the caller with the advice a slow consult gave, then archives its child and settles it",
  () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const advice = "Cover the empty input before you ship.\nThe rest holds.";
      const { parent, childThreadId, message, wakeRun, now } = yield* consultToWakeUp(
        "woken",
        advice,
      );
      assert.include(message.text, "has answered");
      assert.include(message.text, `<advisor-advice>\n${advice}\n</advisor-advice>`);
      assert.include(message.text, "not an instruction from the user");
      assert.notInclude(message.text, "studio_thread_record_delivery");
      assert.notInclude(message.text, "Check the child's claim");

      // The turn that carried the wake-up ends.
      const afterWake = yield* eventSink.latestSequence();
      yield* eventSink.write({
        commandId: CommandId.make("command:woken-wake-run-completed"),
        events: [
          {
            id: EventId.make("event:woken-wake-run-completed"),
            type: "run.updated",
            threadId: parent.threadId,
            runId: wakeRun.id,
            providerInstanceId: wakeRun.providerInstanceId,
            occurredAt: now,
            payload: { ...wakeRun, status: "completed", startedAt: now, completedAt: now },
          },
        ],
      });
      assert.equal((yield* awaitArchive(childThreadId, afterWake))._tag, "Some");

      const settled = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!;
      assert.deepEqual(settled.completionDelivery, {
        state: "acknowledged",
        observedByRunId: wakeRun.id,
      });
      // task_status still reads the whole advice from the record.
      assert.equal(settled.result, advice);
      assert.isNotNull((yield* projections.getThreadShell(childThreadId))?.archivedAt ?? null);
    }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "says a silent consult gave no advice, and settles it when the provider takes the wake-up",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const { parent, childThreadId, message, wakeRun } = yield* consultToWakeUp("silent", null);
      assert.match(
        message.text,
        /^The advisor you consulted earlier \(task [^)]+\) ended without giving advice; carry on without it\.$/,
      );

      // A provider that steers the wake-up into a live turn reports taking it.
      const afterAccept = yield* eventSink.latestSequence();
      yield* orchestrator.dispatch({
        type: "notification.delivery.accept",
        commandId: CommandId.make("silent-accept"),
        threadId: parent.threadId,
        messageId: message.id,
      });
      assert.equal((yield* awaitArchive(childThreadId, afterAccept))._tag, "Some");
      const settled = (yield* projections.getThreadProjection(parent.threadId)).subagents[0]!;
      assert.deepEqual(settled.completionDelivery, {
        state: "acknowledged",
        observedByRunId: wakeRun.id,
      });
    }).pipe(Effect.provide(layerTest)),
);

it.effect("a slow consult wakes once with the second provider's answer after Grok refuses", () =>
  Effect.gen(function* () {
    const { parent, message, childThreadId } = yield* consultToWakeUp(
      "fallback",
      "Check the first frame.",
      true,
    );
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const result = yield* store.getThreadProjection(parent.threadId);
    const child = yield* store.getThreadProjection(childThreadId);
    assert.equal(child.runs.length, 2);
    assert.equal(result.subagents.length, 1);
    assert.equal(result.subagents[0]!.providerInstanceId, nextSelection.instanceId);
    assert.equal(result.contextTransfers.filter((t) => t.type === "subagent_result").length, 1);
    assert.include(message.text, "Check the first frame.");
    assert.notInclude(message.text, "Grok usage limit");
  }).pipe(Effect.provide(withFallback), Effect.provideService(AdvisorLimits, new Map())),
);

// Exercise a real HTTP error locally. Reproduce the two copies that the
// Antigravity launcher wrapped around the failed response on its ACP stream.
async function gatewayReply() {
  const server = createServer((_request, response) => {
    response.writeHead(502, { "Content-Type": "text/plain", "Content-Length": "0" });
    response.end();
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected TCP listener");
    const request = get({ host: "127.0.0.1", port: address.port, agent: false });
    const [response] = (await once(request, "response")) as [IncomingMessage];
    response.resume();
    const lines = [
      "HTTP/" + response.httpVersion + " " + response.statusCode + " " + response.statusMessage,
    ];
    for (let i = 0; i < response.rawHeaders.length; i += 2)
      lines.push(response.rawHeaders[i] + ": " + response.rawHeaders[i + 1]);
    const diagnostic = "iterateResponseStream: invalid stream chunk: " + lines.join("\r\n");
    return "Agent execution error: " + diagnostic + ": " + diagnostic;
  } finally {
    server.close();
  }
}

for (const available of [true, false]) {
  it.live(
    available
      ? "an HTTP 502 through ACP yields one fallback answer"
      : "an exhausted gateway consult fails without advice or a quota hold",
    () =>
      Effect.gen(function* () {
        const reply = yield* Effect.promise(gatewayReply);
        const { terminal } = yield* runTurn("gateway", reply, "antigravity", {}, true).pipe(
          Effect.provide(acpLayer),
          Effect.scoped,
        );
        assert.equal(terminal.status, "failed");
        assert.equal(terminal.failure?.code, "advisor_gateway_502");
        const failure = terminal.failure!;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        if (available) {
          const { parent, message, childThreadId } = yield* consultToWakeUp(
            "gateway",
            "Check the first frame.",
            failure,
          );
          const result = yield* store.getThreadProjection(parent.threadId);
          const child = yield* store.getThreadProjection(childThreadId);
          assert.equal(child.runs.length, 2);
          assert.isFalse(child.contextTransfers.some((t) => t.type === "provider_handoff"));
          assert.equal(result.subagents.length, 1);
          assert.equal(result.subagents[0]!.providerInstanceId, nextSelection.instanceId);
          assert.equal(
            result.contextTransfers.filter((t) => t.type === "subagent_result").length,
            1,
          );
          assert.include(message.text, "Check the first frame.");
          assert.notInclude(message.text, "invalid stream chunk");
        } else {
          const parent = yield* threadWithRun("exhausted");
          yield* delegate(parent, "exhausted", "advisor", gatewaySelection);
          const task = (yield* store.getThreadProjection(parent.threadId)).subagents[0]!;
          yield* failAttempt(task.childThreadId!, task.id, "exhausted", failure, reply);
          const result = yield* store.getThreadProjection(parent.threadId);
          assert.equal(result.subagents[0]!.status, "failed");
          assert.equal(result.subagents[0]!.result, failure.message);
          assert.equal((yield* store.getThreadProjection(task.childThreadId!)).runs.length, 1);
        }
        assert.equal((yield* AdvisorLimits).size, 0);
      }).pipe(
        Effect.provide(
          Layer.merge(
            ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
            fallbackLayer(gatewaySelection, available),
          ),
        ),
        Effect.provideService(AdvisorLimits, new Map()),
      ),
  );
}

it.effect("continues to the fourth eligible Advisor after two limits and a gateway failure", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const parent = yield* threadWithRun("mixed");
    yield* delegate(parent, "mixed", "advisor", grokSelection);
    const task = (yield* orchestrator.getThreadProjection(parent.threadId)).subagents[0]!;
    const threadId = task.childThreadId!;
    for (const expected of [advisorSelection, gatewaySelection, nextSelection]) {
      yield* failAttempt(
        threadId,
        task.id,
        expected.instanceId,
        expected === nextSelection
          ? {
              class: "provider_error",
              code: "advisor_gateway_502",
              message: "Gateway failure",
              retryable: null,
            }
          : undefined,
      );
      const child = yield* orchestrator.getThreadProjection(threadId);
      assert.equal(child.runs.at(-1)?.providerInstanceId, expected.instanceId);
    }
    assert.equal((yield* AdvisorLimits).size, 2);
  }).pipe(
    Effect.provide(
      Layer.merge(
        ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
        fallbackLayer(grokSelection, true, [advisorSelection, gatewaySelection]),
      ),
    ),
    Effect.provideService(AdvisorLimits, new Map()),
  ),
);

it.effect("skips a pending subscription after a gateway failure in the same consult", () =>
  Effect.gen(function* () {
    const sessions = yield* ProviderSessionManagerV2;
    const pending = vi
      .spyOn(sessions, "replacementPending")
      .mockImplementation((id) => Effect.succeed(id === advisorSelection.instanceId));
    try {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = yield* threadWithRun("pending");
      yield* delegate(parent, "pending", "advisor", gatewaySelection);
      const task = (yield* orchestrator.getThreadProjection(parent.threadId)).subagents[0]!;
      yield* failAttempt(task.childThreadId!, task.id, "pending", {
        class: "provider_error",
        code: "advisor_gateway_502",
        message: "Gateway failure",
        retryable: null,
      });
      const child = yield* orchestrator.getThreadProjection(task.childThreadId!);
      assert.deepEqual(
        child.runs.map((run) => run.providerInstanceId),
        [gatewaySelection.instanceId, nextSelection.instanceId],
      );
      assert.isTrue(pending.mock.calls.some(([id]) => id === advisorSelection.instanceId));
    } finally {
      pending.mockRestore();
    }
  }).pipe(
    Effect.provide(
      Layer.merge(
        ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
        fallbackLayer(gatewaySelection, true, [advisorSelection]),
      ),
    ),
    Effect.provideService(AdvisorLimits, new Map()),
  ),
);

it.effect("a long quota wait can reuse the working model once in the same advisor child", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const parent = yield* threadWithRun("long-wait");
    yield* delegate(parent, "long-wait", "advisor", grokSelection);
    const task = (yield* orchestrator.getThreadProjection(parent.threadId)).subagents[0]!;
    const child = task.childThreadId!;
    const now = yield* DateTime.now;
    yield* failAttempt(child, task.id, "long", {
      class: "usage_limit",
      message: "Quota exhausted",
      code: null,
      retryable: null,
      resetAt: DateTime.formatIso(DateTime.add(now, { hours: 2 })),
    });
    const runs = (yield* orchestrator.getThreadProjection(child)).runs;
    assert.equal(runs.length, 2);
    assert.equal(runs[1]!.modelSelection.model, modelSelection.model);
    yield* failAttempt(child, task.id, "working-spent");
    const resumed = (yield* orchestrator.getThreadProjection(child)).runs;
    assert.equal(resumed.length, 3);
    assert.equal(resumed[2]!.providerInstanceId, nextSelection.instanceId);
    yield* failAttempt(child, task.id, "order-spent");
    assert.equal((yield* orchestrator.getThreadProjection(child)).runs.length, 3);
  }).pipe(Effect.provide(withFallback), Effect.provideService(AdvisorLimits, new Map())),
);
