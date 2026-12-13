import { assert, describe, it } from "@effect/vitest";
import {
  type CardAnswerProvenance,
  CLOUD_DELETE_DECLINE,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2TurnItem,
  NodeId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import {
  ALLOW_LABEL as CLOUD_DELETE_ALLOW_LABEL,
  DECLINE_LABEL as CLOUD_DELETE_DECLINE_LABEL,
  isCloudDeleteRequestId,
  QUESTION_ID as CLOUD_DELETE_QUESTION_ID,
} from "../mcp/toolkits/chrome/cloudDeleteApproval.ts";
import { isGmailSendRequestId, SKIP_LABEL } from "../mcp/toolkits/google/sendApproval.ts";
import {
  messageQuestionId as slackQuestionId,
  SKIP_LABEL as SLACK_SKIP_LABEL,
  sendRequestId as slackSendRequestId,
} from "../mcp/toolkits/slack/sendApproval.ts";
import { PROJECT_ACTION_REQUEST_PREFIX } from "../project/projectActionRequestId.ts";
import {
  acceptRuleOf,
  type AnsweredCard,
  cardAnswerAllowed,
  cardAnswerRefusal,
  GMAIL_SEND_DECLINE,
  isAccept,
  isConfirmOnlyElicitation,
  makeCardAnswerRefusalText,
  mcpCallerProvenance,
  provenanceOf,
} from "./CardAnswerGate.ts";

const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
const system: CardAnswerProvenance = { presence: "system", route: "server" };
const fleetWindow: CardAnswerProvenance = {
  presence: "code",
  route: "fleet-window",
  machineId: "environment:a",
  machineLabel: "Machine A",
};
const agent = mcpCallerProvenance("thread:agent");
const everyone = [person, system, fleetWindow, agent, undefined] as const;

const approvalItem = (
  requestId: string,
  fields: Partial<Extract<OrchestrationV2TurnItem, { type: "approval_request" }>> = {},
): Extract<OrchestrationV2TurnItem, { type: "approval_request" }> => ({
  id: TurnItemId.make(`item:${requestId}`),
  threadId: ThreadId.make("thread:gate"),
  runId: null,
  nodeId: NodeId.make(`node:${requestId}`),
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "waiting",
  title: null,
  startedAt: null,
  completedAt: null,
  updatedAt: null as never,
  type: "approval_request",
  requestId: RuntimeRequestId.make(requestId),
  requestKind: "mcp-elicitation",
  ...fields,
});

const cardOf = (
  id: string,
  kind: OrchestrationV2RuntimeRequest["kind"],
  item?: OrchestrationV2TurnItem,
): AnsweredCard => ({ request: { id: RuntimeRequestId.make(id), kind }, item });

const confirmOnly = cardOf(
  "codex-confirm",
  "mcp-elicitation",
  approvalItem("codex-confirm", {
    options: [
      { decision: "decline", label: "Decline" },
      { decision: "accept", label: "Approve" },
    ],
  }),
);
const claudeForm = cardOf(
  "claude-form",
  "mcp-elicitation",
  approvalItem("claude-form", {
    options: [{ decision: "accept", label: "Submit" }],
    elicitation: {
      serverName: "github",
      mode: "form",
      message: "Confirm",
      requestedSchema: { type: "object", properties: {} },
    },
  }),
);
const fieldsElicitation = cardOf(
  "codex-fields",
  "mcp-elicitation",
  approvalItem("codex-fields", { options: [{ decision: "decline", label: "Decline" }] }),
);
const command = cardOf("exec", "command");
const question = cardOf("ask", "user_input");
const projectAction = cardOf("project-action:archive:1", "user_input");
const cloudDelete = cardOf("update-reopen:cloud-delete:v1:thread%3Aa:0123abcd:1", "user_input");
const gmailSend = cardOf("update-reopen:update-reopen:gmail-send:v2:thread%3Aa:0123", "user_input");
const slackSend = cardOf(
  `update-reopen:${slackSendRequestId("thread:a", "a".repeat(64))}`,
  "user_input",
);
const slackQuestion = slackQuestionId("a".repeat(64));

const accepts = ["accept", "acceptForSession", "acceptAlways"] as const;
const declines = ["decline", "cancel"] as const;

describe("CardAnswerGate", () => {
  it("lets every route decline, cancel or deny every card", () => {
    for (const card of [confirmOnly, claudeForm, fieldsElicitation, command, question])
      for (const decision of declines)
        for (const answeredBy of everyone)
          assert.isTrue(cardAnswerAllowed(card, { decision }, answeredBy), `${decision}`);
    for (const answeredBy of everyone) {
      assert.isTrue(
        cardAnswerAllowed(projectAction, { answers: { approval: "Decline" } }, answeredBy),
      );
      assert.isTrue(
        cardAnswerAllowed(
          projectAction,
          { answers: { approval: "Decline. Nothing changed." } },
          answeredBy,
        ),
      );
      assert.isTrue(
        cardAnswerAllowed(gmailSend, { answers: { "draft:a": GMAIL_SEND_DECLINE } }, answeredBy),
      );
      assert.isTrue(
        cardAnswerAllowed(gmailSend, { answers: { "draft:a": [GMAIL_SEND_DECLINE] } }, answeredBy),
      );
    }
  });

  it("takes an accept on any MCP elicitation from the person only", () => {
    for (const card of [claudeForm, fieldsElicitation])
      for (const decision of accepts) {
        assert.isTrue(cardAnswerAllowed(card, { decision }, person));
        for (const answeredBy of [system, fleetWindow, agent, undefined])
          assert.isFalse(cardAnswerAllowed(card, { decision }, answeredBy));
      }
    // A submitted form and a link's done answer are accepts.
    assert.isTrue(isAccept(claudeForm, { decision: "accept", answers: { confirm: "yes" } }));
  });

  it("lets Full access accept a confirm-only elicitation and tool approvals (0936 AC-03)", () => {
    for (const card of [confirmOnly, command, cardOf("read", "file-read")])
      for (const decision of accepts) {
        assert.isTrue(cardAnswerAllowed(card, { decision }, person));
        assert.isTrue(cardAnswerAllowed(card, { decision }, system));
        assert.isFalse(cardAnswerAllowed(card, { decision }, fleetWindow));
        assert.isFalse(cardAnswerAllowed(card, { decision }, agent));
      }
    for (const kind of ["command", "file-read", "file-change", "permission"] as const)
      assert.equal(acceptRuleOf(cardOf("x", kind)), "person-or-full-access");
    assert.equal(acceptRuleOf(confirmOnly), "person-or-full-access");
    assert.equal(acceptRuleOf(claudeForm), "person");
    // An elicitation whose card has not landed cannot be told confirm-only.
    assert.equal(acceptRuleOf(cardOf("early", "mcp-elicitation")), "person");
  });

  it("counts a missing decision as an accept, and missing provenance as code (D-08)", () => {
    assert.isTrue(isAccept(command, {}));
    assert.isFalse(cardAnswerAllowed(command, {}, undefined));
    assert.deepEqual(provenanceOf({}), { presence: "code", route: "unknown" });
    assert.deepEqual(provenanceOf({ answeredBy: person }), person);
  });

  it("takes a project-action APPROVE from the person only, whatever the decision says", () => {
    for (const answers of [
      { approval: "Approve" },
      { approval: "Approve. Archived the project." },
      { approval: "Approve, but nothing changed: it was gone." },
      { approval: ["Approve"] },
      { approval: "something else" },
    ]) {
      assert.isTrue(cardAnswerAllowed(projectAction, { answers }, person));
      for (const answeredBy of [system, fleetWindow, agent, undefined]) {
        assert.isFalse(cardAnswerAllowed(projectAction, { answers }, answeredBy));
        // A cancel that carries an answer still records it.
        assert.isFalse(
          cardAnswerAllowed(projectAction, { decision: "cancel", answers }, answeredBy),
        );
      }
    }
    // A reopened card is the same card.
    assert.equal(acceptRuleOf(cardOf("update-reopen:project-action:x", "user_input")), "person");
  });

  it("takes any Gmail-send answer but its decline from the person only", () => {
    for (const answers of [
      { "draft:a": "Send" },
      { "draft:a": ["Send"] },
      { "draft:a": "Don't send", "draft:b": "Send" },
      { "draft:a": "send it, but change the subject" },
    ]) {
      assert.isTrue(cardAnswerAllowed(gmailSend, { answers }, person));
      for (const answeredBy of [system, fleetWindow, agent, undefined]) {
        assert.isFalse(cardAnswerAllowed(gmailSend, { answers }, answeredBy));
        assert.isFalse(cardAnswerAllowed(gmailSend, { decision: "cancel", answers }, answeredBy));
      }
    }
    assert.isFalse(cardAnswerAllowed(gmailSend, { decision: "accept" }, agent));
  });

  it("takes a Slack send only from the person, and its decline from anyone (1769)", () => {
    assert.equal(acceptRuleOf(slackSend), "person");
    assert.equal(
      acceptRuleOf(cardOf(slackSendRequestId("t", "b".repeat(64)), "user_input")),
      "person",
    );
    for (const answers of [
      { [slackQuestion]: "Send" },
      { [slackQuestion]: ["Send"] },
      { [slackQuestion]: "send it, but say Friday" },
    ]) {
      assert.isTrue(cardAnswerAllowed(slackSend, { answers }, person));
      // Full access (system), an agent, another machine and a missing provenance cannot.
      for (const answeredBy of [system, fleetWindow, agent, undefined]) {
        assert.isFalse(cardAnswerAllowed(slackSend, { answers }, answeredBy));
        assert.isFalse(cardAnswerAllowed(slackSend, { decision: "cancel", answers }, answeredBy));
      }
    }
    assert.isFalse(cardAnswerAllowed(slackSend, { decision: "accept" }, agent));
    for (const answeredBy of everyone) {
      assert.isTrue(
        cardAnswerAllowed(
          slackSend,
          { answers: { [slackQuestion]: SLACK_SKIP_LABEL } },
          answeredBy,
        ),
      );
      assert.isTrue(
        cardAnswerAllowed(
          slackSend,
          { answers: { [slackQuestion]: [SLACK_SKIP_LABEL] } },
          answeredBy,
        ),
      );
    }
  });

  it("lets only a person allow a cloud-delete click, and anyone refuse it (1679)", () => {
    assert.equal(CLOUD_DELETE_DECLINE, CLOUD_DELETE_DECLINE_LABEL);
    assert.isTrue(isCloudDeleteRequestId(cloudDelete.request.id));
    assert.equal(acceptRuleOf(cloudDelete), "person");
    const allow = { answers: { [CLOUD_DELETE_QUESTION_ID]: CLOUD_DELETE_ALLOW_LABEL } };
    const refuse = { answers: { [CLOUD_DELETE_QUESTION_ID]: CLOUD_DELETE_DECLINE } };
    assert.isTrue(cardAnswerAllowed(cloudDelete, allow, person));
    for (const answeredBy of [system, fleetWindow, agent, undefined]) {
      // Full access (system) does not accept it, and neither does any credential.
      assert.isFalse(cardAnswerAllowed(cloudDelete, allow, answeredBy));
      assert.isFalse(cardAnswerAllowed(cloudDelete, { decision: "cancel", ...allow }, answeredBy));
      // A custom answer is not the decline, so it needs the person too.
      assert.isFalse(
        cardAnswerAllowed(
          cloudDelete,
          { answers: { [CLOUD_DELETE_QUESTION_ID]: "go ahead" } },
          answeredBy,
        ),
      );
      assert.isTrue(cardAnswerAllowed(cloudDelete, refuse, answeredBy));
    }
  });

  it("agrees with the Gmail-send card's own id and decline", () => {
    assert.equal(GMAIL_SEND_DECLINE, SKIP_LABEL);
    for (const id of [
      "gmail-send:v2:t:1",
      "update-reopen:gmail-send:v2:t:1",
      "update-reopen:update-reopen:gmail-send:v2:t:1",
      "project-action:x",
      "ask:1",
    ])
      assert.equal(
        acceptRuleOf(cardOf(id, "user_input")) === "person",
        isGmailSendRequestId(id) || id.startsWith("project-action:"),
      );
  });

  it("shares the project-action card's id with the card itself, as the web card reads it", () => {
    // The rule lives in the contracts so the web card blocks the same answers (AC-06).
    assert.equal(acceptRuleOf(cardOf(`${PROJECT_ACTION_REQUEST_PREFIX}x`, "user_input")), "person");
    assert.equal(
      acceptRuleOf(cardOf(`update-reopen:${PROJECT_ACTION_REQUEST_PREFIX}x`, "user_input")),
      "person",
    );
  });

  it("lets anyone answer other questions, an agent recorded as code with its thread", () => {
    for (const answeredBy of everyone)
      assert.isTrue(cardAnswerAllowed(question, { answers: { q: "yes" } }, answeredBy));
    assert.deepEqual(agent, { presence: "code", route: "worker-grant", threadId: "thread:agent" });
    assert.deepEqual(mcpCallerProvenance(undefined), { presence: "code", route: "mcp-client" });
  });

  it("fails closed on kinds the table does not name", () => {
    assert.equal(acceptRuleOf(cardOf("refresh", "auth_refresh")), "person");
    assert.equal(acceptRuleOf(cardOf("tool", "dynamic_tool_call")), "person-or-full-access");
  });

  it("keeps the confirm-only rule: a Claude form or one without Approve needs the person", () => {
    assert.isTrue(isConfirmOnlyElicitation(confirmOnly.item as never));
    assert.isFalse(isConfirmOnlyElicitation(claudeForm.item as never));
    assert.isFalse(isConfirmOnlyElicitation(fieldsElicitation.item as never));
    assert.isFalse(isConfirmOnlyElicitation(undefined));
  });

  it.effect("reads this machine's name only when asked, and never fails", () =>
    Effect.gen(function* () {
      const without = yield* makeCardAnswerRefusalText;
      assert.equal(yield* without, cardAnswerRefusal());
      const named = yield* makeCardAnswerRefusalText.pipe(
        Effect.provide(
          Layer.succeed(
            ServerEnvironment,
            ServerEnvironment.of({
              getEnvironmentId: Effect.die("not read"),
              getDescriptor: Effect.succeed({ label: "Desk machine" } as never),
            }),
          ),
        ),
      );
      assert.equal(yield* named, cardAnswerRefusal("Desk machine"));
      const failing = yield* makeCardAnswerRefusalText.pipe(
        Effect.provide(
          Layer.succeed(
            ServerEnvironment,
            ServerEnvironment.of({
              getEnvironmentId: Effect.die("not read"),
              getDescriptor: Effect.die("unavailable"),
            }),
          ),
        ),
      );
      assert.equal(yield* failing, cardAnswerRefusal());
    }),
  );
});

it("judges the reach card by its approval answer, not the project multi-select (1687)", () => {
  const reach = cardOf("project-action:assistant_reach:1", "user_input");
  // A decline carrying the seeded project choices stays open to every route.
  const declined = { answers: { projects: ["project:a", "project:b"], approval: "Decline" } };
  assert.isFalse(isAccept(reach, declined));
  for (const answeredBy of everyone) assert.isTrue(cardAnswerAllowed(reach, declined, answeredBy));
  // The approve, with or without choices, still needs the person.
  const approved = { answers: { projects: ["project:a"], approval: "Approve" } };
  assert.isTrue(isAccept(reach, approved));
  assert.isTrue(cardAnswerAllowed(reach, approved, person));
  for (const answeredBy of [system, fleetWindow, agent, undefined])
    assert.isFalse(cardAnswerAllowed(reach, approved, answeredBy));
  // Choices alone never accept: smuggled values outside the approval question decide nothing.
  assert.isFalse(isAccept(reach, { answers: { projects: ["project:a"] } }));
});
