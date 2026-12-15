import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ConversationMessage as Message,
  type OrchestrationV2ExecutionNode as Node,
  type OrchestrationV2TurnItem as Item,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import {
  contextCompactCommand,
  contextRetryCommand,
} from "../orchestration-v2/ContextOverflowRecoveryWorker.ts";
import { EventSinkV2 } from "../orchestration-v2/EventSink.ts";
import { notificationTurnItem } from "../orchestration-v2/Notification.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { personalContinuationEvents } from "../orchestration-v2/personalContinuationHistory.ts";
import { layerFromAdapters } from "../orchestration-v2/ProviderAdapterRegistry.ts";
import { layerWithRegistry } from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { fixtureProjectDatabase } from "./ProjectWorkspace.testkit.ts";
import { readSnapshot } from "./personalContinuationSnapshot.ts";

const projectId = ProjectId.make("project:two-flights");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const layer = layerWithRegistry(
  { name: "personal-copy-order" },
  layerFromAdapters([
    {
      instanceId: modelSelection.instanceId,
      driver: ProviderDriverKind.make("codex"),
      getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: () => Effect.die("These checks never open a provider session"),
    },
  ]),
  { databaseLayer: fixtureProjectDatabase([projectId]), runEffectWorker: false },
);
const at = (seconds: number) =>
  DateTime.add(DateTime.makeUnsafe("2026-12-14T19:00:00Z"), { seconds });
const oldCount = 240;
const outbound = "When is my outbound flight?";
const returning = "When do I return?";
const earlier = (i: number) => "Prior exchange " + i + ". " + "a".repeat(2850);

function sourceEvents(threadId: ThreadId, notify: boolean) {
  const events = [
    ...personalContinuationEvents({
      threadId,
      projectId,
      modelSelection,
      title: "Two flights",
      now: at(0),
      messages: Array.from({ length: oldCount }, (_, i) => ({
        role: i % 2 === 0 ? "user" : "assistant",
        text: earlier(i),
        createdAt: DateTime.formatIso(at(-1)),
        attachments: [],
      })),
    }),
  ];
  let ordinal = 0;
  function turn(
    name: string,
    start: number,
    end: number,
    command: Pick<
      ReturnType<typeof contextRetryCommand>,
      "messageId" | "text" | "createdBy" | "creationSource" | "notification"
    >,
    answer?: string,
  ) {
    ordinal++;
    const id = (part: string) => threadId + ":" + name + ":" + part;
    const runId = RunId.make(id("run"));
    const nodeId = NodeId.make(id("root"));
    const providerThreadId = ProviderThreadId.make(id("session"));
    const event = (part: string) => ({
      id: EventId.make(id(part)),
      runId,
      threadId,
      occurredAt: at(end),
    });
    const held = name === "return";
    const submitted = held ? at(1) : at(start);
    const status = name === "outbound" ? ("failed" as const) : ("completed" as const);
    const shared = {
      threadId,
      rootNodeId: nodeId,
      providerThreadId,
      startedAt: at(start),
      completedAt: at(end),
      status,
    };
    const root: Node = {
      ...shared,
      id: nodeId,
      runId,
      kind: "root_turn",
      parentNodeId: null,
      providerTurnId: null,
      nativeItemRef: null,
      runtimeRequestId: null,
      checkpointScopeId: null,
      countsForRun: true,
    };
    const message: Message = {
      threadId,
      runId,
      nodeId,
      id: command.messageId,
      text: command.text,
      role: "user",
      createdBy: command.createdBy,
      creationSource: command.creationSource,
      ...(command.notification ? { notification: command.notification } : {}),
      createdAt: submitted,
      updatedAt: submitted,
      attachments: [],
      streaming: false,
    };
    const itemBase = {
      runId,
      threadId,
      providerThreadId,
      providerTurnId: null,
      parentItemId: null,
      nativeItemRef: null,
      status: "completed" as const,
      title: null,
      attachments: [],
    };
    // Match the orchestrator's input. The sink allocates persistent positions
    // by run ordinal, so the held question still sorts before recovery.
    const item: Item = {
      ...itemBase,
      type: "user_message",
      id: TurnItemId.make(id("question")),
      nodeId,
      createdBy: command.createdBy,
      creationSource: command.creationSource,
      messageId: message.id,
      text: message.text,
      ordinal: ordinal * 100,
      inputIntent: held ? "queued_turn" : "turn_start",
      startedAt: submitted,
      completedAt: at(start),
      updatedAt: at(start),
    };
    events.push(
      {
        ...event("run-event"),
        type: "run.created",
        payload: {
          ...shared,
          id: runId,
          ordinal,
          requestedAt: submitted,
          userMessageId: message.id,
          modelSelection,
          providerInstanceId: modelSelection.instanceId,
          activeAttemptId: null,
          contextHandoffId: null,
          checkpointId: null,
        },
      },
      { ...event("root-event"), type: "node.updated", payload: root },
      { ...event("message-event"), type: "message.updated", payload: message },
      {
        ...event("item-event"),
        type: "turn-item.updated",
        payload: notificationTurnItem(item, message, []),
      },
    );
    if (answer) {
      const child = NodeId.make(id("assistant"));
      const messageId = MessageId.make(id("reply"));
      events.push(
        {
          ...event("answer-node"),
          type: "node.updated",
          payload: {
            ...root,
            id: child,
            kind: "assistant_message",
            countsForRun: false,
            parentNodeId: nodeId,
          },
        },
        {
          ...event("answer-message"),
          type: "message.updated",
          payload: {
            id: messageId,
            runId,
            threadId,
            nodeId: child,
            text: answer,
            role: "assistant",
            createdBy: "agent",
            creationSource: "provider",
            streaming: false,
            attachments: [],
            createdAt: at(end),
            updatedAt: at(end),
          },
        },
        {
          ...event("answer-item"),
          type: "turn-item.updated",
          payload: {
            ...itemBase,
            id: TurnItemId.make(id("answer")),
            messageId,
            nodeId: child,
            text: answer,
            type: "assistant_message",
            streaming: false,
            ordinal: ordinal * 100 + 1,
            startedAt: at(end),
            completedAt: at(end),
            updatedAt: at(end),
          },
        },
      );
    }
    return { runId, message };
  }
  const stopped = turn("outbound", 1, 2, {
    messageId: MessageId.make(threadId + ":outbound"),
    text: outbound,
    createdBy: "user",
    creationSource: "web",
  });
  turn(
    "return",
    11,
    12,
    {
      messageId: MessageId.make(threadId + ":return"),
      text: returning,
      createdBy: "user",
      creationSource: "mobile",
    },
    "Monday",
  );
  turn("compact", 3, 4, contextCompactCommand(threadId, stopped.runId), "Compaction complete");
  if (notify)
    turn(
      "wake",
      5,
      6,
      {
        messageId: MessageId.make(threadId + ":wake"),
        text: "Background activity",
        createdBy: "agent",
        creationSource: "provider",
        notification: {
          source: { kind: "background_task" },
          outcome: "updated",
          summary: "Background activity updated",
        },
      },
      "Worker response",
    );
  turn("resume", 8, 9, contextRetryCommand(threadId, stopped.runId, stopped.message), "Saturday");
  return events;
}

it.layer(layer)("personal copy after held queue recovery", (it) => {
  it.effect.each([false, true])(
    "persists both exchanges and sends them in execution order (wake %s)",
    (notify) =>
      Effect.gen(function* () {
        const source = ThreadId.make("source:" + notify);
        const target = ThreadId.make("target:" + notify);
        const sink = yield* EventSinkV2;
        const app = yield* OrchestratorV2;
        yield* sink.write({ events: sourceEvents(source, notify) });
        const records = yield* app.getThreadRecords(
          source,
          ["runs", "messages", "nodes", "turnItems", "attempts"],
          {
            messageRoles: ["user", "assistant"],
            turnItemTypes: ["user_message", "assistant_message"],
          },
        );
        expect(records.turnItems.some((item) => item.type === "notification")).toBe(false);
        expect(records.messages.some((message) => message.notification !== undefined)).toBe(notify);
        const held = records.turnItems.find(
          (item) => item.type === "user_message" && item.text === returning,
        );
        const recovered = records.turnItems.find(
          (item) => item.type === "assistant_message" && item.text === "Saturday",
        );
        expect(held!.ordinal).toBeLessThan(recovered!.ordinal);
        expect(DateTime.formatIso(held!.startedAt!)).toBe(DateTime.formatIso(at(1)));
        const { snapshot } = yield* readSnapshot(records, source, projectId, "unused");
        const expected = [outbound, "Saturday", returning, "Monday"];
        expect(snapshot.messages.slice(-4).map((message) => message.text)).toEqual(expected);
        expect(
          snapshot.messages.slice(0, -4).every((message, i) => message.text === earlier(i)),
        ).toBe(true);
        expect(snapshot.messages).toHaveLength(oldCount + 4);
        const times = [1, 9, 11, 12].map((n) => DateTime.formatIso(at(n)));
        expect(snapshot.messages.slice(-4).map((m) => m.createdAt)).toEqual(times);
        yield* sink.write({
          events: personalContinuationEvents({
            threadId: target,
            projectId,
            modelSelection,
            title: snapshot.title,
            now: at(15),
            messages: snapshot.messages.map(({ role, text, createdAt }) => ({
              role,
              text,
              createdAt,
              attachments: [],
            })),
          }),
        });
        const projection = yield* app.getThreadProjection(target);
        expect(projection.messages.slice(-4).map((message) => message.text)).toEqual(expected);
        expect(projection.messages.slice(-4).map((m) => DateTime.formatIso(m.createdAt))).toEqual(
          times,
        );
        const page = yield* app.getThreadSnapshotWindow(target, { rowLimit: 4 });
        expect(page.projection.turnItems.map((item) => "text" in item && item.text)).toEqual(
          expected,
        );
        expect(
          page.projection.turnItems.map(
            (item) => item.startedAt && DateTime.formatIso(item.startedAt),
          ),
        ).toEqual(times);
        yield* app.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(target + ":first"),
          threadId: target,
          messageId: MessageId.make(target + ":message"),
          createdBy: "user",
          creationSource: "web",
          text: "What are my travel dates?",
          modelSelection,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
        });
        const after = yield* app.getThreadProjection(target);
        expect(after.messages.slice(-5, -1).map((m) => m.text)).toEqual(expected);
        expect(after.messages.slice(-5, -1).map((m) => DateTime.formatIso(m.createdAt))).toEqual(
          times,
        );
        const first = after.contextHandoffs[0]!;
        expect(first.history!.messages.slice(-4).map((m) => m.text)).toEqual(expected);
        const indices = expected.map((text) => first.summaryText.indexOf(text));
        expect(
          indices.every((index, i) => index >= 0 && (i === 0 || index > indices[i - 1]!)),
        ).toBe(true);
        for (const omitted of ["Compaction complete", "Background activity", "Worker response"])
          expect(first.summaryText).not.toContain(omitted);
      }),
  );
});
