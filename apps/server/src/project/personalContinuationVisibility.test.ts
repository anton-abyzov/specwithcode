import { expect, it } from "@effect/vitest";
import {
  MessageId,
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
  return { records, root, answer, user, assistant, run, sent, response, thread };
}
const read = (records: ConversationRecords) => readSnapshot(records, threadId, projectId, "unused");

it.layer(ContextHandoff.layer.pipe(Layer.provide(IdAllocator.layer)))(
  "portable adapter replies",
  (it) => {
    for (const driver of ["codex", "claudeAgent", "acp"]) {
      it.effect(driver + " includes the visible child answer in the next session", () =>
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
    }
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
