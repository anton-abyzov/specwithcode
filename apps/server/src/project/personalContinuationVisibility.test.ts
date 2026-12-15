import { expect, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  ORCHESTRATION_V2_PROVIDER_OPEN_FAILED_FAILURE_CODE,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ContextHandoff from "../orchestration-v2/ContextHandoffService.ts";
import * as IdAllocator from "../orchestration-v2/IdAllocator.ts";
import { personalContinuationEvents } from "../orchestration-v2/personalContinuationHistory.ts";
import { openQuestionReminder } from "../orchestration-v2/blockingRuntimeRequest.ts";
import {
  contextCompactCommand,
  contextRetryCommand,
} from "../orchestration-v2/ContextOverflowRecoveryWorker.ts";
import { limitRecoveryCommand } from "../orchestration-v2/UsageLimitRecoveryWorker.ts";
import { limitResumeText } from "../orchestration-v2/limitLifted.ts";
import { emptyProjection } from "../orchestration-v2/ProjectionStore.ts";
import { notificationTurnItem } from "../orchestration-v2/Notification.ts";
import { continueRestartedRun } from "../orchestration-v2/RestartContinuation.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeProviderFailure } from "../orchestration-v2/ProviderFailure.ts";
import { providerRetryCommand } from "../orchestration-v2/unopenableFallback.ts";
import { provider } from "../studio/fixtures.ts";
import { readSnapshot } from "./personalContinuationSnapshot.ts";
import {
  personalConversationMessages,
  type ConversationRecords,
} from "./personalContinuationVisibility.ts";

const now = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");
const projectId = ProjectId.make("persi");
const threadId = ThreadId.make("topic");
const runId = RunId.make("owner-turn");
const rootNodeId = NodeId.make("root");
const providerThreadId = ProviderThreadId.make("session");
const providerTurnId = ProviderTurnId.make("turn");
const photo = {
  type: "image" as const,
  id: "old-photo",
  name: "trip.png",
  mimeType: "image/png",
  sizeBytes: 8,
};

// The orchestrator owns the question on the root. Adapters emit node.updated,
// message.updated and turn_item.updated for the answer on a new child node.
function conversation(driver = "codex") {
  const modelSelection = { model: "source", instanceId: ProviderInstanceId.make(driver) };
  const nativeItemRef = {
    driver: ProviderDriverKind.make(driver),
    nativeId: driver + ":answer",
    strength: driver === "acp" ? ("weak" as const) : ("strong" as const),
  };
  const root: OrchestrationV2ExecutionNode = {
    id: rootNodeId,
    runId,
    threadId,
    providerThreadId,
    providerTurnId,
    rootNodeId,
    parentNodeId: null,
    kind: "root_turn",
    status: "completed",
    countsForRun: true,
    startedAt: now,
    completedAt: now,
    nativeItemRef: null,
    runtimeRequestId: null,
    checkpointScopeId: null,
  };
  const answer: OrchestrationV2ExecutionNode = {
    ...root,
    id: NodeId.make(driver + ":child"),
    kind: "assistant_message",
    countsForRun: false,
    parentNodeId: rootNodeId,
    nativeItemRef,
  };
  const user: OrchestrationV2ConversationMessage = {
    id: MessageId.make("sent"),
    runId,
    threadId,
    nodeId: rootNodeId,
    role: "user",
    createdBy: "user",
    creationSource: "mobile",
    text: "When?",
    streaming: false,
    createdAt: now,
    updatedAt: now,
    attachments: [],
  };
  const assistant: OrchestrationV2ConversationMessage = {
    ...user,
    id: MessageId.make(driver + ":answer"),
    nodeId: answer.id,
    role: "assistant",
    creationSource: "provider",
    createdBy: "agent",
    text: "Saturday",
  };
  const run: OrchestrationV2Run = {
    id: runId,
    threadId,
    rootNodeId,
    providerThreadId,
    userMessageId: user.id,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    ordinal: 1,
    status: "completed",
    requestedAt: now,
    startedAt: now,
    completedAt: now,
    activeAttemptId: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const base = {
    runId,
    threadId,
    providerThreadId,
    parentItemId: null,
    status: "completed" as const,
    title: null,
    startedAt: now,
    updatedAt: now,
    completedAt: now,
    attachments: [],
  };
  const sent = {
    ...base,
    id: TurnItemId.make("question"),
    messageId: user.id,
    nodeId: rootNodeId,
    ordinal: 1,
    providerTurnId: null,
    nativeItemRef: null,
    type: "user_message",
    inputIntent: "turn_start",
    text: user.text,
    createdBy: user.createdBy,
    creationSource: user.creationSource,
  } satisfies OrchestrationV2TurnItem;
  const response = {
    ...base,
    id: TurnItemId.make("answer"),
    messageId: assistant.id,
    nodeId: answer.id,
    ordinal: 2,
    nativeItemRef,
    providerTurnId,
    type: "assistant_message",
    text: assistant.text,
    streaming: false,
  } satisfies OrchestrationV2TurnItem;
  const created = personalContinuationEvents({
    threadId,
    projectId,
    title: "Plans",
    modelSelection,
    creationSource: "mobile",
    now,
    messages: [],
  })[0];
  if (created?.type !== "thread.created") throw new Error("Missing thread");
  const { continuationOrigin: _origin, ...thread } = created.payload;
  const records: ConversationRecords = {
    thread,
    runs: [run],
    nodes: [root, answer],
    attempts: [],
    messages: [assistant, user],
    turnItems: [sent, response],
  };
  return { records, root, answer, user, assistant, run, sent, response, thread, created };
}
const read = (records: ConversationRecords) => readSnapshot(records, threadId, projectId, "unused");

it.layer(ContextHandoff.layer.pipe(Layer.provide(IdAllocator.layer)))(
  "portable adapter replies",
  (it) => {
    it.effect.each(["codex", "claudeAgent", "acp"])(
      "%s includes the visible child answer in the next session",
      (driver) =>
        Effect.gen(function* () {
          const { records, user, assistant, thread, sent, response } = conversation(driver);
          const copied = yield* read({
            ...records,
            messages: [assistant, { ...user, id: MessageId.make("command"), text: "/local" }, user],
            turnItems: [{ ...sent, text: "x".repeat(748_000) + " When?" }, response],
          });
          expect(copied.messageCount).toBe(2);
          expect(copied.skippedCount).toBe(1);
          expect(copied.snapshot.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
          const copy = ThreadId.make("destination");
          const events = personalContinuationEvents({
            threadId: copy,
            projectId,
            title: thread.title,
            modelSelection: thread.modelSelection,
            now,
            messages: copied.snapshot.messages.map((message) => ({ ...message, attachments: [] })),
          });
          const service = yield* ContextHandoff.ContextHandoffServiceV2;
          const context = yield* service.prepareLegacyImport({
            threadId: copy,
            continuationOrigin: "personal_continuation",
            targetRunId: RunId.make("next"),
            toProviderThreadId: ProviderThreadId.make("other-session"),
            toProviderInstanceId: ProviderInstanceId.make("other-provider"),
            items: events.flatMap((event) =>
              event.type === "turn-item.updated" ? [event.payload] : [],
            ),
            createdAt: now,
          });
          expect(context.summaryText).toContain("Saturday");
          expect(context.summaryText).not.toContain("/local");
          expect(context.summaryText.length).toBeLessThanOrEqual(32_000);
        }),
    );
  },
);

it.effect("never reads an unsent attachment from a cancelled queue, even with a stale item", () =>
  Effect.gen(function* () {
    const { records, user, run, root, sent } = conversation();
    const id = RunId.make("cancelled");
    const cancelled = {
      ...user,
      id: MessageId.make("never-delivered"),
      runId: id,
      nodeId: NodeId.make("obsolete"),
      text: "private",
      attachments: [photo],
    };
    const result = yield* read({
      ...records,
      messages: [
        ...records.messages,
        cancelled,
        { ...cancelled, id: MessageId.make("queue-without-item") },
      ],
      runs: [
        run,
        {
          ...run,
          id,
          status: "cancelled",
          startedAt: null,
          userMessageId: cancelled.id,
          rootNodeId: cancelled.nodeId,
        },
      ],
      nodes: [
        ...records.nodes,
        { ...root, id: cancelled.nodeId, rootNodeId: cancelled.nodeId, runId: id },
      ],
      turnItems: [
        ...records.turnItems,
        {
          ...sent,
          id: TurnItemId.make("cancelled"),
          runId: id,
          messageId: cancelled.id,
          inputIntent: "queued_turn",
          nodeId: cancelled.nodeId,
          text: cancelled.text,
          attachments: [photo],
        },
      ],
    });
    expect(result.skippedCount).toBe(2);
    expect(result.snapshot.messages.map((item) => item.text)).toEqual(["When?", "Saturday"]);
  }),
);

it("keeps a delivered photo-only steer despite its obsolete queue record and skips failed or pending offers", () => {
  const { records, user, run, sent, response } = conversation();
  const steer = { ...user, id: MessageId.make("promoted"), text: "", attachments: [photo] };
  const offer = {
    ...sent,
    id: TurnItemId.make("promoted"),
    messageId: steer.id,
    inputIntent: "promoted_queued_to_steer" as const,
    text: "",
    attachments: [photo],
  };
  for (const status of ["completed", "failed", "running"] as const) {
    const selected = personalConversationMessages({
      ...records,
      runs: [
        run,
        {
          ...run,
          id: RunId.make("obsolete"),
          status: "cancelled",
          startedAt: null,
          userMessageId: steer.id,
        },
      ],
      messages: [...records.messages, steer],
      turnItems: [sent, { ...offer, status }, response],
    });
    expect(selected.map((m) => m.text)).toEqual(
      status === "completed" ? ["When?", "", "Saturday"] : ["When?", "Saturday"],
    );
    expect(selected.flatMap((m) => m.attachments)).toEqual(status === "completed" ? [photo] : []);
  }
});

it("keeps the delivered question and answer after a steering restart records a new root", () => {
  const { records, root, run, user, sent } = conversation();
  const next = NodeId.make("restart");
  const steer = { ...user, id: MessageId.make("steer"), nodeId: next, text: "And the time?" };
  const selected = personalConversationMessages({
    ...records,
    nodes: [...records.nodes, { ...root, id: next, rootNodeId: next }],
    messages: [...records.messages, steer],
    turnItems: [
      ...records.turnItems,
      {
        ...sent,
        id: TurnItemId.make("steer"),
        messageId: steer.id,
        nodeId: next,
        inputIntent: "steer",
        text: steer.text,
      },
    ],
    runs: [{ ...run, rootNodeId: next, userMessageId: steer.id, startMessageId: user.id }],
    attempts: [
      {
        id: RunAttemptId.make("prior"),
        runId,
        rootNodeId,
        providerThreadId,
        providerTurnId,
        providerInstanceId: run.providerInstanceId,
        attemptOrdinal: 1,
        startedAt: now,
        completedAt: now,
        reason: "initial",
        status: "superseded",
      },
    ],
  });
  expect(selected.map((m) => m.text)).toEqual(["When?", "Saturday", "And the time?"]);
});

it("excludes automated and worker turns, provider echoes and rolled-back runs", () => {
  const { records, run, user, assistant, sent, response } = conversation();
  for (const extra of [
    { senderThreadId: ThreadId.make("worker") },
    { senderRunId: RunId.make("worker-turn") },
    { creationSource: "provider" as const },
    { createdBy: "agent" as const },
  ]) {
    const selected = personalConversationMessages({
      ...records,
      messages: [{ ...user, ...extra }, assistant],
      turnItems: [{ ...sent, ...extra }, response],
    });
    expect(selected).toEqual([]);
  }
  expect(
    personalConversationMessages({ ...records, runs: [{ ...run, status: "rolled_back" }] }),
  ).toEqual([]);
});

it("rejects tool and worker descendants, foreign sessions, nested items and node cycles", () => {
  const { records, answer, root, sent, response } = conversation();
  const intermediate = { ...answer, id: NodeId.make("other") };
  const child = { ...answer, parentNodeId: intermediate.id };
  for (const nodes of [
    [root, { ...intermediate, kind: "tool_call" as const }, child],
    [root, { ...intermediate, kind: "subagent" as const }, child],
    [root, { ...answer, threadId: ThreadId.make("foreign") }],
    [root, { ...answer, providerThreadId: ProviderThreadId.make("foreign-provider") }],
    [root, { ...answer, parentNodeId: answer.id }],
    [root, child],
  ]) {
    expect(personalConversationMessages({ ...records, nodes }).map((m) => m.text)).toEqual([
      "When?",
    ]);
  }
  expect(
    personalConversationMessages({
      ...records,
      turnItems: [sent, { ...response, parentItemId: sent.id }],
    }).map((m) => m.text),
  ).toEqual(["When?"]);
});

it.effect("refuses an inherited fork rather than copying a misleading partial timeline", () =>
  Effect.gen(function* () {
    const { records, thread } = conversation();
    const parent = ThreadId.make("parent");
    for (const fork of [
      { ...thread, forkedFrom: { type: "run" as const, threadId: parent, runId } },
      {
        ...thread,
        lineage: {
          rootThreadId: parent,
          parentThreadId: parent,
          relationshipToParent: "fork" as const,
        },
      },
    ]) {
      const error = yield* Effect.flip(read({ ...records, thread: fork }));
      expect(error.message).toContain("history from its parent");
    }
  }),
);

it("recognizes only runless messages imported into this continuation", () => {
  const { thread } = conversation();
  const events = personalContinuationEvents({
    threadId,
    projectId,
    title: "Imported",
    modelSelection: thread.modelSelection,
    now,
    messages: [
      { role: "user", text: "When?", attachments: [], createdAt: DateTime.formatIso(now) },
      { role: "assistant", text: "Saturday", attachments: [], createdAt: DateTime.formatIso(now) },
    ],
  });
  const records: ConversationRecords = {
    thread: { ...thread, continuationOrigin: "personal_continuation" },
    messages: events.flatMap((event) => (event.type === "message.updated" ? [event.payload] : [])),
    turnItems: events.flatMap((event) =>
      event.type === "turn-item.updated" ? [event.payload] : [],
    ),
    runs: [],
    nodes: [],
    attempts: [],
  };
  expect(personalConversationMessages(records).map((m) => m.text)).toEqual(["When?", "Saturday"]);
  expect(personalConversationMessages({ ...records, thread })).toEqual([]);
  expect(
    personalConversationMessages({
      ...records,
      messages: records.messages.map((message) => ({ ...message, creationSource: "provider" })),
    }),
  ).toEqual([]);
});

// Each automatic dispatch has a real server-authored start item on a fresh
// root. Only the final provider emits an answer. The first request was mobile.
function switched(
  ...ids: Array<string | NonNullable<ReturnType<typeof providerRetryCommand>>>
): ConversationRecords {
  const { user, sent, root, run, thread, answer, assistant, response } = conversation();
  const runs: OrchestrationV2Run[] = [{ ...run, status: "failed" }];
  const messages: OrchestrationV2ConversationMessage[] = [user];
  const nodes: OrchestrationV2ExecutionNode[] = [{ ...root, status: "failed" }];
  const turnItems: OrchestrationV2TurnItem[] = [sent];
  for (const [index, id] of ids.entries()) {
    const moved = RunId.make("fallback:" + index);
    const start = typeof id === "string" ? MessageId.make(id) : id.messageId;
    const node = NodeId.make("root:" + index);
    const session = ProviderThreadId.make("fallback-provider:" + index);
    const status = index === ids.length - 1 ? "completed" : "failed";
    const owner = {
      runId: moved,
      nodeId: node,
      ...(typeof id === "string"
        ? { creationSource: "server" as const, text: "Continue where you left off." }
        : {
            creationSource: id.creationSource,
            createdBy: id.createdBy,
            text: id.text,
            attachments: id.attachments,
            ...(id.context === undefined ? {} : { context: id.context }),
            threadId: id.threadId,
          }),
    };
    runs.push({
      ...run,
      id: moved,
      rootNodeId: node,
      providerThreadId: session,
      userMessageId: start,
      ...(typeof id === "string" || id.restartContinuationOfRunId === undefined
        ? {}
        : { restartContinuationOfRunId: id.restartContinuationOfRunId }),
      ordinal: index + 2,
      status,
    });
    nodes.push({
      ...root,
      id: node,
      rootNodeId: node,
      runId: moved,
      providerThreadId: session,
      status,
    });
    messages.push({ ...user, ...owner, id: start });
    turnItems.push({
      ...sent,
      ...owner,
      id: TurnItemId.make("start:" + index),
      providerThreadId: session,
      messageId: start,
      ordinal: index + 2,
    });
    if (status === "completed") {
      nodes.push({
        ...answer,
        rootNodeId: node,
        parentNodeId: node,
        runId: moved,
        providerThreadId: session,
      });
      messages.push({ ...assistant, runId: moved });
      turnItems.push({ ...response, runId: moved, providerThreadId: session, ordinal: index + 3 });
    }
  }
  return { thread, runs, messages, nodes, turnItems, attempts: [] };
}

const limit = "limit-fallback:" + threadId + ":";
const unavailable = "provider-fallback:" + threadId + ":";

it.effect.each([
  [limit + runId],
  [unavailable + runId],
  [limit + runId, limit + "hop-1:" + runId],
  [unavailable + runId, limit + "fallback:0"],
] as const)("keeps the provider's answer through %j without exporting automatic prompts", (ids) =>
  Effect.gen(function* () {
    const result = yield* read(switched(...ids));
    expect(result.snapshot.messages.map((m) => m.text)).toEqual(["When?", "Saturday"]);
    expect(result.skippedCount).toBe(ids.length);
  }),
);

it("rejects unverified fallback ancestry and never crosses through a worker or automatic wake", () => {
  const direct = switched(limit + runId);
  const outputs = (source: ConversationRecords) =>
    personalConversationMessages(source).map((m) => m.text);
  for (const source of [
    switched(limit + "unknown"),
    switched(limit + "fallback:0"),
    switched("limit-fallback:other:" + runId),
    switched(limit + "hop-1:" + runId),
    switched(limit + runId, limit + "hop-2:" + runId),
    switched("scheduled-prompt", limit + runId),
    switched(limit + runId, unavailable + "hop-1:" + runId),
  ])
    expect(outputs(source)).toEqual(["When?"]);
  expect(
    outputs({ ...direct, turnItems: direct.turnItems.filter((item) => item.ordinal !== 2) }),
  ).toEqual(["When?"]);
  expect(
    outputs({ ...direct, runs: direct.runs.map((run) => ({ ...run, status: "completed" })) }),
  ).toEqual(["When?"]);
  expect(
    outputs({
      ...direct,
      nodes: direct.nodes.map((node) =>
        node.kind === "assistant_message" ? { ...node, kind: "subagent" } : node,
      ),
    }),
  ).toEqual(["When?"]);
  for (const workerAt of [0, 1]) {
    const messages = direct.messages.map((m, index) =>
      index === workerAt ? { ...m, senderThreadId: ThreadId.make("worker") } : m,
    );
    expect(outputs({ ...direct, messages })).toEqual(workerAt === 0 ? [] : ["When?"]);
  }
  const automated = direct.messages.map((m, index) =>
    index === 0 ? { ...m, creationSource: "server" as const } : m,
  );
  const automatedItems = direct.turnItems.map((item) =>
    item.type === "user_message" ? { ...item, creationSource: "server" as const } : item,
  );
  expect(outputs({ ...direct, messages: automated, turnItems: automatedItems })).toEqual([]);
});

// The provider recovers after the failed run. Use the real command builder
// with a synthetic ready reading so its ID, author and text match dispatch.
function retryFor(failed: OrchestrationV2Run) {
  const failedAtMs = DateTime.toEpochMillis(now);
  const readyAt = failedAtMs + 1000;
  const { providerInstanceId, modelSelection } = failed;
  const command = providerRetryCommand(
    {
      id: threadId,
      providerInstanceId,
      modelSelection,
      status: "failed",
      lastErrorClass: "provider_error",
      latestRunId: failed.id,
      activeRunId: null,
      pendingRuntimeRequest: null,
      settledOverride: null,
    },
    {
      runId: failed.id,
      instanceId: providerInstanceId,
      selection: modelSelection,
      failedAtMs,
      userMessageId: failed.userMessageId,
      failure: makeProviderFailure({
        class: "provider_error",
        code: ORCHESTRATION_V2_PROVIDER_OPEN_FAILED_FAILURE_CODE,
      }),
    },
    [provider(providerInstanceId, "codex", readyAt)],
    readyAt,
  );
  if (!command) throw new Error("Expected a ready provider retry");
  return command;
}

it.effect("exports an answer from a provider retry without its generated start message", () =>
  Effect.gen(function* () {
    const retry = retryFor(switched().runs[0]!);
    const result = yield* read(switched(retry));
    expect(result.snapshot.messages.map((message) => [message.role, message.text])).toEqual([
      ["user", "When?"],
      ["assistant", "Saturday"],
    ]);
    expect(result.skippedCount).toBe(1);
    expect(result.snapshot.messages.some((message) => message.text === retry.text)).toBe(false);
    const reminder = openQuestionReminder([{ question: "Where should we meet?" }]);
    const reminded = yield* read(switched({ ...retry, text: retry.text + reminder }));
    expect(reminded.snapshot.messages).toEqual(result.snapshot.messages);
  }),
);

it.effect("preserves the verified fallback chain across a retry and a later provider move", () =>
  Effect.gen(function* () {
    const step = limit + runId;
    const retry = retryFor(switched(step, "next").runs[1]!);
    for (const source of [
      switched(step, retry),
      switched(step, retry, limit + "hop-1:" + runId),
      switched(retryFor(switched().runs[0]!), unavailable + runId),
    ]) {
      const result = yield* read(source);
      expect(result.snapshot.messages.map((message) => message.text)).toEqual([
        "When?",
        "Saturday",
      ]);
      expect(result.skippedCount).toBe(source.runs.length - 1);
    }
  }),
);

it("a retry must name the last failed owner run, never a worker, unrelated wake or earlier retry", () => {
  const retry = retryFor(switched().runs[0]!);
  const direct = switched(retry);
  const answers = (records: ConversationRecords) =>
    personalConversationMessages(records).filter((m) => m.role === "assistant");
  const afterWake = switched("automatic-wake", "new");
  const invalid = [
    switched({ ...retry, messageId: MessageId.make(retry.messageId + ":extra") }),
    switched({ ...retry, messageId: MessageId.make("provider-retry:other:" + runId) }),
    switched({ ...retry, text: "Another task" }),
    switched({ ...retry, text: "/compact" }),
    switched({ ...retry, attachments: [photo] }),
    switched("automatic-wake", retry),
    switched("automatic-wake", retryFor(afterWake.runs[1]!)),
    switched(retry, {
      ...retry,
      messageId: MessageId.make("provider-retry:" + threadId + ":fallback:0"),
    }),
    { ...direct, turnItems: direct.turnItems.filter((item) => item.ordinal !== 2) },
    {
      ...direct,
      messages: direct.messages.map((m, i) =>
        i === 0 ? { ...m, senderThreadId: ThreadId.make("worker") } : m,
      ),
    },
    {
      ...direct,
      messages: direct.messages.map((m, i) =>
        i === 1 ? { ...m, senderRunId: RunId.make("worker") } : m,
      ),
    },
  ];
  for (const source of invalid) expect(answers(source)).toEqual([]);
  for (const status of ["completed", "interrupted", "rolled_back", "cancelled"] as const) {
    expect(
      answers({
        ...direct,
        runs: direct.runs.map((run) => (run.id === runId ? { ...run, status } : run)),
      }),
    ).toEqual([]);
  }
});

function resumeLimit(failed: OrchestrationV2Run) {
  const reset = DateTime.add(now, { minutes: 2 });
  const resetAt = DateTime.formatIso(reset);
  const command = limitRecoveryCommand(
    {
      id: failed.threadId,
      providerInstanceId: failed.providerInstanceId,
      status: "failed",
      lastErrorClass: "usage_limit",
      latestRunId: failed.id,
      latestRunCompletedAt: now,
      updatedAt: now,
      usageLimitResetAt: resetAt,
      archivedAt: null,
      settledOverride: null,
      pendingRuntimeRequest: null,
      snoozedUntil: null,
      limitRecovery: {
        requestId: CommandId.make("arm:thread:17"),
        runId: failed.id,
        resetAt,
        autoResume: true,
        explicitArm: true,
      },
    },
    true,
    DateTime.toEpochMillis(reset) + 1000,
  );
  if (command?.type !== "message.dispatch") throw new Error("Expected a usage limit resume");
  return command;
}

function finishStep(records: ConversationRecords, index: number): ConversationRecords {
  const id = records.runs[index]!.id;
  return {
    ...records,
    runs: records.runs.map((run) => (run.id === id ? { ...run, status: "completed" } : run)),
    nodes: records.nodes.map((node) =>
      node.runId === id ? { ...node, status: "completed" } : node,
    ),
  };
}

it.effect(
  "exports the answer from a real usage-limit resume, including changed accounts and fallback chains",
  () =>
    Effect.gen(function* () {
      const failed = switched().runs[0]!;
      const resume = resumeLimit(failed);
      const lifted = limitResumeText({ text: resume.text, undelivered: null });
      const reminder = openQuestionReminder([{ question: "Where?" }]);
      const fallback = limit + runId;
      for (const records of [
        switched(resume),
        switched({ ...resume, text: lifted + reminder }),
        switched(fallback, resumeLimit(switched(fallback, "failed").runs[1]!)),
        switched(resume, retryFor(switched(resume, "failed").runs[1]!)),
      ]) {
        const result = yield* read(records);
        expect(result.snapshot.messages.map((m) => m.text)).toEqual(["When?", "Saturday"]);
        expect(result.skippedCount).toBe(records.runs.length - 1);
      }
    }),
);

it.effect(
  "exports one copy of the original user request and only the provider's post-compaction answer",
  () =>
    Effect.gen(function* () {
      const { user } = conversation();
      const compact = contextCompactCommand(threadId, runId);
      const retry = contextRetryCommand(threadId, runId, user);
      const failedCompact = switched(compact, "next").runs[1]!;
      const retryCompact = retryFor(failedCompact);
      expect(retryCompact.text).toBe("/compact");
      for (const records of [
        switched(retry),
        switched(compact, retry),
        finishStep(switched(compact, retry), 1),
        finishStep(switched(compact, contextRetryCommand(threadId, runId, null)), 1),
        finishStep(switched(compact, retryCompact, retry), 2),
        finishStep(switched(compact, resumeLimit(failedCompact), retry), 2),
        finishStep(switched(compact, unavailable + failedCompact.id, retry), 2),
      ]) {
        const result = yield* read(records);
        expect(result.snapshot.messages.map((m) => [m.role, m.text])).toEqual([
          ["user", "When?"],
          ["assistant", "Saturday"],
        ]);
        expect(result.skippedCount).toBe(records.runs.length - 1);
      }
      // A provider may answer /compact, its retry or its continuation. None is an answer to the person.
      for (const records of [
        switched(compact),
        switched(compact, retryCompact),
        switched(compact, resumeLimit(failedCompact)),
        switched(compact, unavailable + failedCompact.id),
      ]) {
        const result = yield* read(records);
        expect(result.snapshot.messages.map((m) => m.text)).toEqual(["When?"]);
      }
    }),
);

it("never authorizes another request by replaying a recovery id or by crossing a worker or wake", () => {
  const { user } = conversation();
  const resume = resumeLimit(switched().runs[0]!);
  const compact = contextCompactCommand(threadId, runId);
  const retry = contextRetryCommand(threadId, runId, user);
  const wrong = RunId.make("not-the-owner");
  const direct = switched(compact, retry);
  const answers = (records: ConversationRecords) =>
    personalConversationMessages(records).filter((m) => m.role === "assistant");
  for (const source of [
    switched({ ...resume, text: "Unrelated instructions" }),
    switched({ ...resume, attachments: [photo] }),
    switched({ ...resume, messageId: MessageId.make("limit-resume:topic:owner-turn:missing") }),
    switched({ ...resume, messageId: MessageId.make("limit-resume:other:owner-turn:123:arm") }),
    switched(compact, { ...retry, text: "Unrelated instructions" }),
    switched(compact, { ...retry, attachments: [photo] }),
    switched(compact, contextRetryCommand(threadId, wrong, user)),
    switched(contextCompactCommand(threadId, wrong), retry),
    switched({ ...compact, text: "Another task" }, retry),
    switched({ ...compact, createdBy: "user" }, retry),
    switched("unknown-server-task", resume),
    switched("unknown-server-task", retry),
    switched(compact, "unknown-server-task", retry),
    switched(compact, retry, retry),
    finishStep(switched(resume), 0),
    finishStep(switched(compact, retry), 0),
    { ...direct, turnItems: direct.turnItems.filter((item) => item.ordinal !== 2) },
    { ...direct, turnItems: direct.turnItems.filter((item) => item.ordinal !== 3) },
    {
      ...direct,
      nodes: direct.nodes.map((node) =>
        node.kind === "assistant_message" ? { ...node, kind: "subagent" as const } : node,
      ),
    },
  ])
    expect(answers(source)).toEqual([]);
  for (const source of [direct, switched(resume)]) {
    for (const run of source.runs) {
      expect(
        answers({
          ...source,
          messages: source.messages.map((message) =>
            message.runId === run.id && message.role === "user"
              ? { ...message, senderThreadId: ThreadId.make("worker") }
              : message,
          ),
        }),
      ).toEqual([]);
    }
  }
});

it.effect.each(["cancelled", "interrupted"] as const)(
  "the restart worker links its reply to the real %s turn, never to an unstarted or unrelated run",
  (status) =>
    Effect.gen(function* () {
      const { run, sent, records, created } = conversation();
      const commands: Array<NonNullable<ReturnType<typeof providerRetryCommand>>> = [];
      const stop = {
        ...sent,
        id: TurnItemId.make("service-update"),
        type: "run_interrupt_request",
        cause: "service_update",
        message: "Updating",
      } satisfies OrchestrationV2TurnItem;
      const projection = {
        ...emptyProjection(created),
        ...records,
        runs: [{ ...run, status }],
        turnItems: status === "interrupted" ? [sent, stop] : [sent],
      };
      yield* continueRestartedRun({ threadId, sourceRunId: runId }).pipe(
        Effect.provide(
          Layer.merge(
            Layer.mock(ThreadManagementService)({
              getThreadRecords: () => Effect.succeed(projection),
              recoverDelegatedTask: () => Effect.void,
              dispatch: (command) => {
                if (command.type === "message.dispatch") commands.push(command);
                return Effect.succeed({ sequence: 1, storedEvents: [] });
              },
            }),
            ServerSettings.layerTest({ continueThreadsAfterServerUpdate: true }),
          ),
        ),
      );
      const command = commands[0];
      if (!command) throw new Error("No restart continuation was dispatched");
      const source = switched(command);
      const resumed: ConversationRecords = {
        ...source,
        runs: source.runs.map((r) => (r.id === runId ? { ...r, status } : r)),
        nodes: source.nodes.map((n) => (n.runId === runId ? { ...n, status } : n)),
      };
      const result = yield* read(resumed);
      expect(result.snapshot.messages.map((m) => m.text)).toEqual(["When?", "Saturday"]);
      expect(result.skippedCount).toBe(1);
      const bad = [
        {
          ...resumed,
          runs: resumed.runs.map((r) =>
            r.id === runId ? { ...r, startedAt: null, status: "cancelled" as const } : r,
          ),
        },
        {
          ...resumed,
          runs: resumed.runs.map((r) =>
            r.id === runId ? r : { ...r, restartContinuationOfRunId: RunId.make("another-run") },
          ),
        },
        {
          ...resumed,
          runs: resumed.runs.map(({ restartContinuationOfRunId: _link, ...rest }) => rest),
        },
        {
          ...resumed,
          messages: resumed.messages.map((m) =>
            m.id === command.messageId ? { ...m, senderThreadId: ThreadId.make("worker") } : m,
          ),
        },
      ];
      for (const invalid of bad)
        expect(personalConversationMessages(invalid).filter((m) => m.role === "assistant")).toEqual(
          [],
        );
    }),
);

it.effect(
  "an explicit background notification between compaction and resend is never the owner of a reply",
  () =>
    Effect.gen(function* () {
      const { user } = conversation();
      const compact = contextCompactCommand(threadId, runId);
      const retry = contextRetryCommand(threadId, runId, user);
      const wake = {
        ...retry,
        createdBy: "agent" as const,
        messageId: MessageId.make("background"),
        text: "Background task completed.",
      };
      for (const creationSource of ["server", "provider"] as const) {
        const source = finishStep(switched(compact, { ...wake, creationSource }, retry), 1);
        const withWake: ConversationRecords = {
          ...source,
          messages: source.messages.map((message) =>
            message.id === wake.messageId
              ? {
                  ...message,
                  notification: {
                    source: { kind: "background_task" },
                    outcome: "updated",
                    summary: "Background activity updated",
                  },
                }
              : message,
          ),
        };
        const start = withWake.messages.find((m) => m.id === wake.messageId)!;
        const activities = withWake.turnItems.map((item) =>
          item.type === "user_message" && item.messageId === start.id
            ? notificationTurnItem(item, start, [])
            : item,
        );
        expect(activities.some((item) => item.type === "notification")).toBe(true);
        // The continuation query reads only user and assistant items. The
        // notification row is absent, but the delivery message is persisted.
        const filtered = activities.filter(
          (item) => item.type === "user_message" || item.type === "assistant_message",
        );
        for (const turnItems of [withWake.turnItems, activities, filtered]) {
          const result = yield* read({ ...withWake, turnItems });
          expect(result.snapshot.messages.map((m) => m.text)).toEqual(["When?", "Saturday"]);
        }
        const projected = { ...withWake, turnItems: filtered };
        for (const bad of [
          { ...start, createdBy: "user" as const },
          { ...start, creationSource: "mobile" as const },
          { ...start, threadId: ThreadId.make("other") },
          { ...start, runId },
          { ...start, nodeId: rootNodeId },
          { ...start, nodeId: null },
          { ...start, streaming: true },
          { ...start, senderThreadId: ThreadId.make("worker") },
          { ...start, senderRunId: RunId.make("worker-run") },
        ]) {
          const messages = withWake.messages.map((m) => (m.id === start.id ? bad : m));
          expect(
            personalConversationMessages({ ...projected, messages }).map((m) => m.text),
          ).toEqual(["When?"]);
        }
        const withoutRoot = projected.nodes.filter((node) => node.id !== start.nodeId);
        expect(
          personalConversationMessages({ ...projected, nodes: withoutRoot }).map((m) => m.text),
        ).toEqual(["When?"]);
        expect(personalConversationMessages(source).map((m) => m.text)).toEqual(["When?"]);
        const retarget = contextRetryCommand(threadId, source.runs[2]!.id, wake);
        const wrong = switched(compact, { ...wake, creationSource }, retarget);
        expect(
          personalConversationMessages({
            ...wrong,
            messages: wrong.messages.map((m) => (m.id === start.id ? start : m)),
            turnItems: wrong.turnItems.filter((item) => item.runId !== start.runId),
          }).map((m) => m.text),
        ).toEqual(["When?"]);
      }
    }),
);
