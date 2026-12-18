import { assert, describe, it } from "@effect/vitest";
import {
  type ApplicationStoredEvent,
  EventId,
  MessageId,
  NodeId,
  ProviderDriverKind,
  RunId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

import {
  makeShellProjectionGate,
  SHELL_PROJECTION_REFRESH_MS,
  toGatedShellApplicationEvent,
} from "./ws.shellProjectionGate.ts";

const threadId = ThreadId.make("thread:gate");
const runId = RunId.make("run:gate");
const nodeId = NodeId.make("node:gate");
const driver = ProviderDriverKind.make("codex");
const at = DateTime.makeUnsafe("2026-12-01T10:00:00.000Z");
let sequence = 0;

const stored = (event: unknown) =>
  toGatedShellApplicationEvent({
    sequence: ++sequence,
    commandId: null,
    event,
  } as ApplicationStoredEvent);

const item = (input: {
  readonly id?: string;
  readonly type?: "assistant_message" | "command_execution";
  readonly status?: "running" | "completed";
  readonly runId?: RunId;
  readonly text?: string;
}) => {
  const type = input.type ?? "assistant_message";
  const status = input.status ?? "running";
  return stored({
    id: EventId.make(`event:gate:${sequence + 1}`),
    type: "turn-item.updated",
    threadId,
    runId: input.runId ?? runId,
    nodeId,
    driver,
    occurredAt: at,
    payload: {
      id: TurnItemId.make(input.id ?? "item:gate"),
      threadId,
      runId: input.runId ?? runId,
      nodeId,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status,
      title: null,
      startedAt: at,
      completedAt: null,
      updatedAt: at,
      ...(type === "assistant_message"
        ? {
            type,
            messageId: MessageId.make("message:gate"),
            text: input.text ?? "hi",
            streaming: status === "running",
          }
        : { type, input: "sleep 1" }),
    },
  });
};

const message = (input: {
  readonly id?: string;
  readonly role?: "assistant" | "user";
  readonly streaming: boolean;
}) =>
  stored({
    id: EventId.make(`event:gate:${sequence + 1}`),
    type: "message.updated",
    threadId,
    runId,
    nodeId,
    driver,
    occurredAt: at,
    payload: {
      id: MessageId.make(input.id ?? "message:gate"),
      threadId,
      runId,
      nodeId,
      role: input.role ?? "assistant",
      text: "partial",
      attachments: [],
      streaming: input.streaming,
      createdAt: at,
      updatedAt: at,
    },
  });

/** A gate that already read the shell once at time 0. */
const primed = () => {
  const gate = makeShellProjectionGate();
  gate.recordProjected(threadId, 0);
  return gate;
};

describe("shell projection gate", () => {
  it("skips the read for repeat updates of a seen item, until the refresh is due", () => {
    const gate = primed();
    assert.isTrue(gate.shouldProject(threadId, [item({ text: "a" })], 10), "first sight");
    gate.recordProjected(threadId, 10);
    assert.isFalse(gate.shouldProject(threadId, [item({ text: "ab" })], 400));
    assert.isFalse(gate.shouldProject(threadId, [item({ text: "abc" })], 800));
    assert.isTrue(
      gate.shouldProject(threadId, [item({ text: "abcd" })], 10 + SHELL_PROJECTION_REFRESH_MS),
      "the refresh reads the shell again",
    );
  });

  it("reads the shell when a status, run or shell-read type is involved", () => {
    const gate = primed();
    gate.shouldProject(threadId, [item({})], 1);
    gate.recordProjected(threadId, 1);
    assert.isTrue(gate.shouldProject(threadId, [item({ status: "completed" })], 2), "status");
    gate.recordProjected(threadId, 2);
    assert.isTrue(
      gate.shouldProject(
        threadId,
        [item({ status: "completed", runId: RunId.make("run:other") })],
        3,
      ),
      "run",
    );

    gate.shouldProject(threadId, [item({ id: "item:tool", type: "command_execution" })], 4);
    gate.recordProjected(threadId, 4);
    assert.isTrue(
      gate.shouldProject(threadId, [item({ id: "item:tool", type: "command_execution" })], 5),
      "pending tool items feed background work",
    );
  });

  it("reads the shell when any event of the thread in the window is not neutral", () => {
    const gate = primed();
    gate.shouldProject(threadId, [item({})], 1);
    gate.recordProjected(threadId, 1);
    const threadEvent = stored({
      id: EventId.make("event:gate:visited"),
      type: "thread.visited",
      threadId,
      occurredAt: at,
      payload: { threadId, visitedAt: at },
    });
    assert.isTrue(gate.shouldProject(threadId, [item({}), threadEvent], 2));
  });

  it("treats only a still-streaming assistant message seen streaming as neutral", () => {
    const gate = primed();
    assert.isTrue(gate.shouldProject(threadId, [message({ streaming: true })], 1), "first sight");
    gate.recordProjected(threadId, 1);
    assert.isFalse(gate.shouldProject(threadId, [message({ streaming: true })], 2));
    assert.isTrue(gate.shouldProject(threadId, [message({ streaming: false })], 3), "finished");
    gate.recordProjected(threadId, 3);
    assert.isTrue(
      gate.shouldProject(threadId, [message({ streaming: true })], 4),
      "a finished message streaming again leaves the latest assistant reads",
    );

    const fallback = "limit-fallback:message:gate";
    gate.shouldProject(threadId, [message({ id: fallback, streaming: true })], 5);
    gate.recordProjected(threadId, 5);
    assert.isTrue(gate.shouldProject(threadId, [message({ id: fallback, streaming: true })], 6));

    gate.shouldProject(
      threadId,
      [message({ id: "message:user", role: "user", streaming: true })],
      7,
    );
    gate.recordProjected(threadId, 7);
    assert.isTrue(
      gate.shouldProject(
        threadId,
        [message({ id: "message:user", role: "user", streaming: true })],
        8,
      ),
    );
  });

  it("keeps no transcript body on the gated event", () => {
    const gated = item({ text: "x".repeat(10_000) });
    assert.notInclude(JSON.stringify(gated), "xxxx");
    assert.deepEqual(gated.shellGate, {
      kind: "turn-item",
      id: "item:gate",
      threadId,
      runId,
      type: "assistant_message",
      status: "running",
    });
  });
});
