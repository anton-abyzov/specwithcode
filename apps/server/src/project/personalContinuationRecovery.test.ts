import { expect, it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
  type OrchestrationV2ConversationMessage as Message,
  type OrchestrationV2Run as Run,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { contextRetryCommand } from "../orchestration-v2/ContextOverflowRecoveryWorker.ts";
import { limitBlockedContinuation, limitResumeText } from "../orchestration-v2/limitLifted.ts";
import { PROVIDER_FALLBACK_CONTINUE_TEXT } from "../orchestration-v2/unopenableFallback.ts";
import { personalReplyRuns } from "./personalContinuationRecovery.ts";

const threadId = ThreadId.make("topic:trip");
const providerInstanceId = ProviderInstanceId.make("codex");
const now = DateTime.makeUnsafe("2026-12-14T12:00:00Z");
const request = "What time is my flight?";

// Ordered projection records with the visible root starts already joined.
function start(
  ordinal: number,
  id: string,
  messageId: string,
  status: Run["status"],
  text = PROVIDER_FALLBACK_CONTINUE_TEXT,
) {
  const run: Run = {
    id: RunId.make(id),
    threadId,
    ordinal,
    status,
    requestedAt: now,
    startedAt: now,
    completedAt: now,
    userMessageId: MessageId.make(messageId),
    rootNodeId: NodeId.make("root:" + id),
    providerThreadId: ProviderThreadId.make("provider:" + id),
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "test" },
    activeAttemptId: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const message: Message = {
    id: run.userMessageId,
    runId: run.id,
    threadId,
    nodeId: run.rootNodeId,
    createdBy: "user",
    creationSource: ordinal === 1 ? "web" : "server",
    role: "user",
    text,
    attachments: [],
    streaming: false,
    createdAt: now,
    updatedAt: now,
  };
  return { run, message };
}
type Step = ReturnType<typeof start>;

function answers(...steps: Step[]) {
  const { replies } = personalReplyRuns(
    steps.map(({ run }) => run),
    new Map(steps.map(({ run, message }) => [run.id, message])),
    new Map(),
    new Set(),
  );
  return replies;
}

const owner = start(1, "run:initial", "original", "failed", request);
const key = threadId + ":" + owner.run.id;

it.each(["reset", "credits", "billing", "api", "return"])(
  "recognizes the provider worker's limit-%s delivery only for the stopped owner turn",
  (kind) => {
    const id = "limit-" + kind + ":" + key;
    const resumed = start(2, "resumed", id, "completed");
    expect(answers(owner, resumed).has(resumed.run.id)).toBe(true);
    for (const invalid of [
      start(2, "resumed", id + ":another", "completed"),
      start(2, "resumed", id, "completed", "Start another job instead."),
      start(2, "resumed", "route-escalate:" + threadId, "completed"),
      start(2, "resumed", "handoff-resume:" + owner.run.id, "completed"),
    ])
      expect(answers(owner, invalid).has(invalid.run.id)).toBe(false);
    expect(
      answers({ ...owner, run: { ...owner.run, status: "completed" } }, resumed).has(
        resumed.run.id,
      ),
    ).toBe(false);
  },
);

it("uses execution order when a held queue drains after recovery and skips unstarted work", () => {
  const resumed = start(3, "resumed", "limit-resume:" + key + ":NaN:legacy", "completed");
  const held = start(2, "held", "background", "completed");
  const later = { ...held, run: { ...held.run, completedAt: DateTime.add(now, { seconds: 1 }) } };
  expect(answers(resumed, later, owner).has(resumed.run.id)).toBe(true);
  expect(answers(owner, held, resumed).has(resumed.run.id)).toBe(false);
  for (const status of ["queued", "cancelled"] as const) {
    const pending = { ...held, run: { ...held.run, startedAt: null, status } };
    expect(answers(owner, pending, resumed).has(resumed.run.id)).toBe(true);
  }
});

it("keeps account changes and nested arm IDs distinct from longer run IDs", () => {
  const resume = "limit-resume:" + key + ":123:acct:111:limit-arm:" + key + ":123";
  const beforeOpen = { ...owner, run: { ...owner.run, startedAt: null } };
  const text = limitResumeText({ text: PROVIDER_FALLBACK_CONTINUE_TEXT, undelivered: request });
  const resumed = start(2, "resumed", resume, "completed", text);
  expect(answers(beforeOpen, resumed).has(resumed.run.id)).toBe(true);
  expect(answers(owner, resumed).has(resumed.run.id)).toBe(false);
  const ambiguous = start(3, owner.run.id + ":123", "unrelated", "queued");
  expect(answers(beforeOpen, resumed, ambiguous).has(resumed.run.id)).toBe(false);
});

it("requires both a completed owner report and its exact generated limit-lifted notice", () => {
  const report = { ...owner, run: { ...owner.run, status: "completed" as const } };
  const command = limitBlockedContinuation(
    { id: threadId, latestRunId: owner.run.id },
    "Claude",
    DateTime.toEpochMillis(now) + 1000,
  );
  const resumed = start(2, "resumed", command.messageId, "completed", command.text);
  expect(answers(report, resumed).has(resumed.run.id)).toBe(true);
  expect(answers(owner, resumed).has(resumed.run.id)).toBe(false);
  const changed = { ...resumed, message: { ...resumed.message, text: "Unrelated job" } };
  expect(answers(report, changed).has(resumed.run.id)).toBe(false);
  const automatic = {
    ...report,
    message: { ...report.message, creationSource: "server" as const },
  };
  expect(answers(automatic, resumed).has(resumed.run.id)).toBe(false);
});

it("binds a resend to the delivered steer and its exact image, including a photo-only request", () => {
  const photo = {
    type: "image" as const,
    id: "ticket",
    name: "ticket.png",
    mimeType: "image/png",
    sizeBytes: 5,
  };
  const steer: Message = {
    ...owner.message,
    id: MessageId.make("steer"),
    text: "",
    attachments: [photo],
  };
  const run = { ...owner.run, startMessageId: owner.message.id, userMessageId: steer.id };
  const cmd = contextRetryCommand(threadId, owner.run.id, steer);
  const retry = start(2, "resumed", cmd.messageId, "completed", cmd.text);
  const replies = (message: Message, delivered: boolean) =>
    personalReplyRuns(
      [run, retry.run],
      new Map([
        [run.id, owner.message],
        [retry.run.id, message],
      ]),
      delivered ? new Map([[steer.id, steer]]) : new Map(),
      new Set(),
    ).replies;
  const replay = { ...retry.message, attachments: [{ ...photo }] };
  expect(replies(replay, true).has(retry.run.id)).toBe(true);
  expect(replies(replay, false).has(retry.run.id)).toBe(false);
  expect(
    replies({ ...replay, attachments: [{ ...photo, id: "other" }] }, true).has(retry.run.id),
  ).toBe(false);
});
