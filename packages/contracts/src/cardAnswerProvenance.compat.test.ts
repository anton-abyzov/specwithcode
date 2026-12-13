/**
 * Wire compatibility of `answeredBy` (1550 AC-08).
 *
 * - A 1.0 reader (the web client, or machine B rolled back) decodes events
 *   that carry the field: it ignores it and keeps the answer.
 * - A 1.1 reader decodes events from before the field.
 * - No client can send it: the public dispatch schema drops it.
 *
 * The 1.0 shapes are frozen here. The runtime request and the question answer
 * are copied from `packages/contracts/src/orchestrationV2.ts` and
 * `providerPolicy.ts` on `origin/main` (`3c29c4075`). The turn item and event
 * shapes are the current ones with `answeredBy` taken out, which is exactly
 * the 1.0 shape: 1550 changes those structs by adding that one optional field.
 */
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import { AccessRequestAnswerInput } from "./accessRequest.ts";
import {
  CardAnswerProvenance,
  GMAIL_SEND_DECLINE,
  isGmailSendCard,
  isPersonOnlyQuestionCard,
  isPersonOnlyQuestionDecline,
  isSlackSendCard,
  personOnlyAnswersAccept,
  SLACK_SEND_DECLINE,
} from "./cardAnswerProvenance.ts";
import { SecretRequestAnswerInput } from "./secretRequest.ts";
import {
  OrchestrationV2Command,
  OrchestrationV2DomainEventJson,
  OrchestrationV2PendingAccessRequest,
  OrchestrationV2ProviderRef,
  OrchestrationV2RpcSchemas,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItemJson,
} from "./orchestrationV2.ts";
import {
  ProviderApprovalDecision,
  ProviderRequestKind,
  ProviderUserInputAnswers,
  UserInputAttachmentAnswerPayload,
  UserInputAttachments,
} from "./providerPolicy.ts";
import {
  NodeId,
  ProviderSessionId,
  ProviderTurnId,
  RuntimeRequestId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

// ---------------------------------------------------------------------------
// 1.0 shapes, frozen.

/** `OrchestrationV2RuntimeRequest` on origin/main, with the Json date fields. */
const RuntimeRequestJson10 = Schema.Struct({
  access: Schema.optional(OrchestrationV2PendingAccessRequest),
  reopenedFromAskedAt: Schema.optional(Schema.NullOr(Schema.String)),
  id: RuntimeRequestId,
  nodeId: NodeId,
  providerTurnId: Schema.NullOr(ProviderTurnId),
  nativeRequestRef: Schema.NullOr(OrchestrationV2ProviderRef),
  kind: Schema.Union([
    ProviderRequestKind,
    Schema.Literals(["dynamic_tool_call", "user_input", "auth_refresh"]),
  ]),
  status: Schema.Literals(["pending", "resolved", "expired", "cancelled"]),
  responseCapability: Schema.Union([
    Schema.Struct({ type: Schema.Literal("live"), providerSessionId: ProviderSessionId }),
    Schema.Struct({ type: Schema.Literal("message") }),
    Schema.Struct({ type: Schema.Literal("not_resumable"), reason: Schema.String }),
  ]),
  createdAt: Schema.DateTimeUtcFromString,
  resolvedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  decision: Schema.optional(ProviderApprovalDecision),
  answers: Schema.optional(ProviderUserInputAnswers),
});

/** `UserInputAttachmentAnswerPayload` on origin/main. */
const QuestionAnswer10 = Schema.Struct({
  requestId: TrimmedNonEmptyString,
  questionTextById: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  answers: ProviderUserInputAnswers,
  attachmentsByQuestionId: UserInputAttachments,
  answeredByThreadId: Schema.optional(Schema.String),
  answeredInChat: Schema.optional(Schema.Boolean),
});

type AnyStruct = Schema.Struct<Schema.Struct.Fields>;
const withoutAnsweredBy = (fields: Schema.Struct.Fields): Schema.Struct.Fields =>
  Object.fromEntries(Object.entries(fields).filter(([name]) => name !== "answeredBy"));
const isMember = (member: AnyStruct, type: string) =>
  Schema.is(member.fields.type as Schema.Top)(type);

/** The turn item union a 1.0 reader holds: no `answeredBy` on the card or its answer. */
const TurnItemJson10 = Schema.Union(
  (OrchestrationV2TurnItemJson.members as unknown as ReadonlyArray<AnyStruct>).map((member) =>
    isMember(member, "approval_request") ||
    isMember(member, "secret_request") ||
    isMember(member, "access_request")
      ? Schema.Struct(withoutAnsweredBy(member.fields))
      : isMember(member, "user_input_request")
        ? Schema.Struct({
            ...withoutAnsweredBy(member.fields),
            questionAnswer: Schema.optional(QuestionAnswer10),
          })
        : member,
  ),
);

const eventMember = (type: string) => {
  const member = (
    OrchestrationV2DomainEventJson.members as unknown as ReadonlyArray<AnyStruct>
  ).find((candidate) => isMember(candidate, type));
  if (member === undefined) throw new Error(`no ${type} event`);
  return member;
};

/** The two events a card answer writes, as a 1.0 reader decodes them. */
const CardEventJson10 = Schema.Union([
  Schema.Struct({
    ...eventMember("runtime-request.updated").fields,
    payload: RuntimeRequestJson10,
  }),
  Schema.Struct({ ...eventMember("turn-item.updated").fields, payload: TurnItemJson10 }),
]);

// ---------------------------------------------------------------------------
// Events as 1.1 writes them.

const at = DateTime.makeUnsafe("2026-11-28T00:00:00.000Z");
const fromMachineA: CardAnswerProvenance = {
  presence: "code",
  route: "fleet-window",
  machineId: "env-machine-a",
  machineLabel: "Machine A",
};
const fromConnect: CardAnswerProvenance = {
  presence: "person",
  route: "connect-device",
  deviceLabel: "Work laptop",
  deviceShortId: "SZ5Q",
};
const agent: CardAnswerProvenance = { presence: "code", route: "worker-grant", threadId: "t-2" };

const resolvedRequest = (answeredBy?: CardAnswerProvenance) => ({
  id: "runtime-request:1",
  type: "runtime-request.updated",
  threadId: "thread-1",
  occurredAt: at,
  payload: {
    id: "request:1",
    nodeId: "node:1",
    providerTurnId: null,
    nativeRequestRef: null,
    kind: "command",
    status: "resolved",
    responseCapability: { type: "live", providerSessionId: "session:1" },
    createdAt: at,
    resolvedAt: at,
    decision: "decline",
    answers: { reason: "not now" },
    ...(answeredBy === undefined ? {} : { answeredBy }),
  },
});

const itemBase = {
  threadId: "thread-1",
  runId: null,
  nodeId: "node:1",
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed",
  title: null,
  startedAt: at,
  completedAt: at,
  updatedAt: at,
};

const approvalItem = (answeredBy?: CardAnswerProvenance) => ({
  id: "turn-item:1",
  type: "turn-item.updated",
  threadId: "thread-1",
  occurredAt: at,
  payload: {
    ...itemBase,
    id: "item:approval",
    type: "approval_request",
    requestId: "request:1",
    requestKind: "command",
    prompt: "git push",
    options: [{ decision: "accept", label: "Approve" }],
    ...(answeredBy === undefined ? {} : { answeredBy }),
  },
});

const questionItem = (answeredBy?: CardAnswerProvenance) => ({
  id: "turn-item:2",
  type: "turn-item.updated",
  threadId: "thread-1",
  occurredAt: at,
  payload: {
    ...itemBase,
    id: "item:question",
    type: "user_input_request",
    requestId: "ask-user:1",
    questions: [
      {
        id: "q1",
        header: "Layout",
        question: "Which layout?",
        options: [{ label: "Compact", description: "One row" }],
        allowCustomAnswer: false,
      },
    ],
    questionAnswer: {
      requestId: "ask-user:1",
      answers: { q1: "Compact" },
      attachmentsByQuestionId: {},
      answeredByThreadId: "t-2",
      ...(answeredBy === undefined ? {} : { answeredBy }),
    },
  },
});

/** A question dismissed with no answer: who is on the item itself (1550 round 1). */
const dismissedQuestionItem = (answeredBy?: CardAnswerProvenance) => ({
  id: "turn-item:5",
  type: "turn-item.updated",
  threadId: "thread-1",
  occurredAt: at,
  payload: {
    ...itemBase,
    id: "item:dismissed",
    type: "user_input_request",
    status: "cancelled",
    requestId: "ask-user:2",
    responseMode: "message",
    questions: [
      {
        id: "q1",
        header: "Layout",
        question: "Which layout?",
        options: [{ label: "Compact", description: "One row" }],
        allowCustomAnswer: false,
      },
    ],
    ...(answeredBy === undefined ? {} : { answeredBy }),
  },
});

const secretItem = (answeredBy?: CardAnswerProvenance) => ({
  id: "turn-item:3",
  type: "turn-item.updated",
  threadId: "thread-1",
  occurredAt: at,
  payload: {
    ...itemBase,
    id: "item:secret",
    type: "secret_request",
    label: "GitHub token",
    reason: "To open the pull request.",
    secretStatus: "saved",
    ...(answeredBy === undefined ? {} : { answeredBy }),
  },
});

const accessItem = (answeredBy?: CardAnswerProvenance) => ({
  id: "turn-item:4",
  type: "turn-item.updated",
  threadId: "thread-1",
  occurredAt: at,
  payload: {
    ...itemBase,
    id: "item:access",
    type: "access_request",
    accessTitle: "Use Notes",
    reason: "To read the list.",
    subjects: [{ kind: "app", key: "app:notes", label: "Notes", detail: "Its windows" }],
    accessStatus: "allowed",
    accessScope: "thread",
    ...(answeredBy === undefined ? {} : { answeredBy }),
  },
});

/** What 1.1 puts on the wire, and in its event store: the current Json encoding. */
const written = (event: unknown) =>
  JSON.parse(
    JSON.stringify(Schema.encodeUnknownSync(OrchestrationV2DomainEventJson)(event)),
  ) as Record<string, unknown>;

// Rebuilding the 1.0 shape from the 1.1 members erases their service types; it needs none.
const decode10 = Schema.decodeUnknownSync(CardEventJson10 as unknown as Schema.Codec<unknown>);
const decode11 = Schema.decodeUnknownSync(OrchestrationV2DomainEventJson);

describe("a 1.0 reader and events that carry answeredBy", () => {
  it("decodes a resolved request and keeps its decision, answers and status", () => {
    const wire = written(resolvedRequest(fromMachineA));
    expect((wire.payload as Record<string, unknown>).answeredBy).toEqual(fromMachineA);
    const old = decode10(wire) as { readonly payload: Record<string, unknown> };
    expect(old.payload).toMatchObject({
      status: "resolved",
      decision: "decline",
      answers: { reason: "not now" },
    });
    expect("answeredBy" in old.payload).toBe(false);
  });

  it("decodes an answered approval card", () => {
    const wire = written(approvalItem(fromConnect));
    const old = decode10(wire) as { readonly payload: Record<string, unknown> };
    expect(old.payload).toMatchObject({
      type: "approval_request",
      status: "completed",
      prompt: "git push",
      options: [{ decision: "accept", label: "Approve" }],
    });
    expect("answeredBy" in old.payload).toBe(false);
  });

  it("decodes an answered question and keeps the answer", () => {
    const wire = written(questionItem(agent));
    const old = decode10(wire) as {
      readonly payload: { readonly questionAnswer: Record<string, unknown> };
    };
    expect(old.payload.questionAnswer).toMatchObject({
      answers: { q1: "Compact" },
      answeredByThreadId: "t-2",
    });
    expect("answeredBy" in old.payload.questionAnswer).toBe(false);
  });

  it("decodes a dismissed question and keeps it closed", () => {
    const wire = written(dismissedQuestionItem(fromConnect));
    expect((wire.payload as Record<string, unknown>).answeredBy).toEqual(fromConnect);
    const old = decode10(wire) as { readonly payload: Record<string, unknown> };
    expect(old.payload).toMatchObject({ type: "user_input_request", status: "cancelled" });
    expect("answeredBy" in old.payload).toBe(false);
    expect(decode11(wire)).toMatchObject({ payload: { answeredBy: fromConnect } });
  });

  it.each([
    ["a saved secret card", secretItem, "secretStatus", "saved"],
    ["an allowed access card", accessItem, "accessStatus", "allowed"],
  ] as const)("decodes %s and keeps its outcome", (_, item, field, value) => {
    const wire = written(item(fromConnect));
    expect((wire.payload as Record<string, unknown>).answeredBy).toEqual(fromConnect);
    const old = decode10(wire) as { readonly payload: Record<string, unknown> };
    expect(old.payload[field]).toBe(value);
    expect("answeredBy" in old.payload).toBe(false);
  });

  it("decodes a provenance with fields a later version adds", () => {
    const wire = written(resolvedRequest(fromMachineA));
    (wire.payload as Record<string, unknown>).answeredBy = {
      ...fromMachineA,
      route: "a-route-from-later",
      extra: { nested: true },
    };
    expect(() => decode10(wire)).not.toThrow();
  });
});

describe("a 1.1 reader and events from before answeredBy", () => {
  it.each([
    ["a resolved request", resolvedRequest()],
    ["an answered approval card", approvalItem()],
    ["an answered question", questionItem()],
    ["a dismissed question", dismissedQuestionItem()],
    ["a saved secret card", secretItem()],
    ["an allowed access card", accessItem()],
  ])("decodes %s with no answeredBy", (_, event) => {
    const wire = written(event);
    expect(() => decode10(wire)).not.toThrow();
    const current = decode11(wire) as {
      readonly payload: {
        readonly answeredBy?: unknown;
        readonly questionAnswer?: { readonly answeredBy?: unknown };
      };
    };
    expect(current.payload.answeredBy).toBeUndefined();
    expect(current.payload.questionAnswer?.answeredBy).toBeUndefined();
  });

  it("decodes a question answer and a request with no answeredBy on their own", () => {
    expect(() =>
      Schema.decodeUnknownSync(UserInputAttachmentAnswerPayload)({
        requestId: "ask-user:1",
        answers: {},
        attachmentsByQuestionId: {},
      }),
    ).not.toThrow();
    expect(() =>
      Schema.decodeUnknownSync(OrchestrationV2RuntimeRequest)(resolvedRequest().payload),
    ).not.toThrow();
  });
});

describe("a client command", () => {
  const decodeClient = Schema.decodeUnknownSync(OrchestrationV2RpcSchemas.dispatchCommand.input);

  it.each([
    [
      "runtime-request.respond",
      { requestId: "request:1", decision: "accept", answeredByThreadId: "t-2" },
    ],
    ["thread.user-input.dismiss", { requestId: "request:1" }],
  ])("loses an answeredBy it sends on %s", (type, fields) => {
    const decoded = decodeClient({
      type,
      commandId: "command:1",
      threadId: "thread-1",
      ...fields,
      answeredBy: { presence: "person", route: "own-app" },
    }) as Record<string, unknown>;
    expect(decoded.type).toBe(type);
    expect("answeredBy" in decoded).toBe(false);
  });

  it.each([
    ["a secret answer", SecretRequestAnswerInput, { answer: { type: "save", secret: "value-1" } }],
    ["an access answer", AccessRequestAnswerInput, { answer: { type: "allow", scope: "thread" } }],
  ] as const)("loses an answeredBy it sends on %s", (_, schema, fields) => {
    // A union of two answer schemas; each needs no services.
    const decoded = Schema.decodeUnknownSync(schema as unknown as Schema.Codec<unknown>)({
      threadId: "thread-1",
      turnItemId: "item:1",
      ...fields,
      answeredBy: { presence: "person", route: "own-app" },
    }) as Record<string, unknown>;
    expect(decoded.answer).toEqual(fields.answer);
    expect("answeredBy" in decoded).toBe(false);
  });

  it.each(["secret_request.record", "access_request.record"])(
    "cannot send %s, the command that carries answeredBy on those cards",
    (type) => {
      const clientTypes = OrchestrationV2Command.members as unknown as ReadonlyArray<AnyStruct>;
      expect(clientTypes.some((member) => isMember(member, type))).toBe(false);
      expect(() =>
        decodeClient({
          type,
          commandId: "command:1",
          threadId: "thread-1",
          runId: "run:1",
          nodeId: "node:1",
          turnItemId: "item:1",
          label: "Token",
          accessTitle: "Allow",
          reason: "",
          subjects: [{ kind: "app", id: "app-1", label: "App" }],
          secretStatus: "saved",
          accessStatus: "allowed",
          answeredBy: { presence: "person", route: "own-app" },
        }),
      ).toThrow();
    },
  );
});

describe("a Slack send card (1769 AC-05)", () => {
  const slackCard = "slack-send:v1:thread-1:abc123";

  it.each([slackCard, `update-reopen:${slackCard}`, `update-reopen:update-reopen:${slackCard}`])(
    "is person-only as %s",
    (requestId) => {
      expect(isSlackSendCard(requestId)).toBe(true);
      expect(isPersonOnlyQuestionCard(requestId)).toBe(true);
      expect(isGmailSendCard(requestId)).toBe(false);
    },
  );

  it("needs a person for Send, and lets anyone decline", () => {
    expect(personOnlyAnswersAccept(slackCard, { send: "Send" })).toBe(true);
    expect(personOnlyAnswersAccept(slackCard, { send: SLACK_SEND_DECLINE })).toBe(false);
    expect(isPersonOnlyQuestionDecline(slackCard, SLACK_SEND_DECLINE)).toBe(true);
    expect(isPersonOnlyQuestionDecline(slackCard, "Decline")).toBe(false);
  });

  it("keeps a Gmail send card's rule as it was", () => {
    const gmailCard = "gmail-send:v2:thread-1:abc123";
    expect(isSlackSendCard(gmailCard)).toBe(false);
    expect(isPersonOnlyQuestionCard(gmailCard)).toBe(true);
    expect(personOnlyAnswersAccept(gmailCard, { send: GMAIL_SEND_DECLINE })).toBe(false);
    expect(personOnlyAnswersAccept(gmailCard, { send: "Send" })).toBe(true);
  });
});
