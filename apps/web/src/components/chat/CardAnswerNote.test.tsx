import {
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2McpElicitation,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import type { AccessRequestItem } from "@specweave-studio/client-runtime/access-request";
import type { SecretRequestItem } from "@specweave-studio/client-runtime/secret-request";
import { EnvironmentId } from "@specweave-studio/contracts";

import type { PendingUserInput } from "../../session-logic";
import { AccessRequestCardView, AccessRequestPrompt } from "./AccessRequestCard";
import { PersonOnlyAnswerContext } from "./CardAnswerNote";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { SecretRequestCard } from "./SecretRequestCard";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { ComposerPendingApprovalPanel } from "./ComposerPendingApprovalPanel";
import { DecisionCard, type AnsweredQuestionItem } from "./DecisionCard";
import { McpElicitationForm } from "./McpElicitationForm";
import { McpElicitationUrlCard } from "./McpElicitationUrlCard";

const NOTE = "Answer this over SpecWithCode Connect or in Desk&#x27;s own app.";

const onTailnet = (node: ReactNode) =>
  renderToStaticMarkup(<PersonOnlyAnswerContext value="Desk">{node}</PersonOnlyAnswerContext>);

/** Each decision button and whether it is disabled. */
const decisions = (markup: string) =>
  Object.fromEntries(
    [...markup.matchAll(/<button[^>]*>/g)]
      .map((match) => match[0])
      .flatMap((tag) => {
        const decision = /data-approval-decision="([^"]+)"/.exec(tag)?.[1];
        return decision === undefined ? [] : [[decision, /\sdisabled=""/.test(tag)] as const];
      }),
  );

const respond = async () => undefined;
const requestId = RuntimeRequestId.make("request-1");

describe("person-only cards on a fleet-paired tailnet window (1550 AC-06)", () => {
  it("makes accept unavailable on a tool approval and keeps decline and cancel", () => {
    const markup = onTailnet(
      <ComposerPendingApprovalActions
        requestId={requestId}
        canRespond
        isResponding={false}
        onRespondToApproval={respond}
      />,
    );
    expect(decisions(markup)).toEqual({
      cancel: false,
      decline: false,
      acceptForSession: true,
      accept: true,
    });
  });

  it("leaves every decision available elsewhere", () => {
    const markup = renderToStaticMarkup(
      <ComposerPendingApprovalActions
        requestId={requestId}
        canRespond
        isResponding={false}
        onRespondToApproval={respond}
      />,
    );
    expect(Object.values(decisions(markup))).toEqual([false, false, false, false]);
  });

  it("says where to answer before the press", () => {
    const approval = {
      requestId,
      requestKind: "command" as const,
      createdAt: "2026-11-28T00:00:00.000Z",
      detail: "rm -rf build",
      responseCapability: "live" as const,
    };
    expect(
      onTailnet(<ComposerPendingApprovalPanel approval={approval} pendingCount={1} />),
    ).toContain(NOTE);
    expect(
      renderToStaticMarkup(<ComposerPendingApprovalPanel approval={approval} pendingCount={1} />),
    ).not.toContain("SpecWithCode Connect");
  });

  it("makes a form's Submit unavailable and keeps Decline and Cancel", () => {
    const elicitation: OrchestrationV2McpElicitation = {
      serverName: "github",
      mode: "form",
      message: "Confirm",
      requestedSchema: { type: "object", properties: {} },
    };
    const markup = onTailnet(
      <McpElicitationForm
        requestId={requestId}
        elicitation={elicitation}
        pendingCount={1}
        disabled={false}
        isResponding={false}
        onRespond={respond}
      />,
    );
    expect(decisions(markup)).toEqual({ cancel: false, decline: false, accept: true });
    expect(markup).toContain(NOTE);
  });

  it("makes a link's done answer unavailable and keeps Decline and Cancel", () => {
    const elicitation: OrchestrationV2McpElicitation = {
      serverName: "github",
      mode: "url",
      message: "Sign in",
      url: "https://github.com/login/device",
    } as OrchestrationV2McpElicitation;
    const markup = onTailnet(
      <McpElicitationUrlCard
        requestId={requestId}
        elicitation={elicitation}
        pendingCount={1}
        disabled={false}
        isResponding={false}
        onRespond={respond}
      />,
    );
    expect(decisions(markup)).toEqual({ cancel: false, decline: false, accept: true });
    expect(markup).toContain(NOTE);
  });
});

const at = DateTime.makeUnsafe("2026-11-28T18:35:00.000Z");
const answered = (answer: Partial<AnsweredQuestionItem["questionAnswer"]>): AnsweredQuestionItem =>
  ({
    id: TurnItemId.make("turn-item:ask"),
    threadId: ThreadId.make("thread-1"),
    runId: null,
    nodeId: null,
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
    type: "user_input_request",
    requestId: RuntimeRequestId.make("ask-user:1"),
    responseMode: "message",
    questions: [{ id: "q1", header: "Next", question: "Ship it?", options: [] }],
    questionAnswer: {
      requestId: "ask-user:1",
      answers: { q1: "Yes" },
      attachmentsByQuestionId: {},
      ...answer,
    },
  }) as AnsweredQuestionItem;

describe("the resolved line on a decision (1550 AC-09)", () => {
  it("says who answered from the machine's record", () => {
    const markup = renderToStaticMarkup(
      <DecisionCard
        item={answered({
          answeredBy: { presence: "person", route: "own-app", machineLabel: "Desk" },
        })}
        defaultExpanded
      />,
    );
    expect(markup).toContain("Answered by you on Desk");
    expect(markup).toMatch(/>You (chose|replied)</);
  });

  it("names the agent and says it chose, even without the client's thread marker", () => {
    const markup = renderToStaticMarkup(
      <DecisionCard
        item={answered({
          answeredBy: {
            presence: "code",
            route: "worker-grant",
            machineLabel: "Hub",
            threadId: "t-2",
          },
        })}
        answerLine="Answered by Fix the login on Hub"
        defaultExpanded
      />,
    );
    expect(markup).toContain("Answered by Fix the login on Hub");
    expect(markup).toMatch(/>An agent (chose|replied)</);
  });

  it("keeps today's wording when the card records no one", () => {
    const markup = renderToStaticMarkup(<DecisionCard item={answered({})} />);
    expect(markup).not.toContain("data-card-answer-line");
    expect(markup).toContain("Sent to the agent");
  });
});

/** Each access decision button and whether it is disabled. */
const accessDecisions = (markup: string) =>
  Object.fromEntries(
    [...markup.matchAll(/<button[^>]*>/g)]
      .map((match) => match[0])
      .flatMap((tag) => {
        const decision = /data-access-decision="([^"]+)"/.exec(tag)?.[1];
        return decision === undefined ? [] : [[decision, /\sdisabled=""/.test(tag)] as const];
      }),
  );

const accessItem = (fields: Partial<AccessRequestItem> = {}): AccessRequestItem =>
  ({
    id: TurnItemId.make("turn-item:access-request:1"),
    threadId: ThreadId.make("thread-1"),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "waiting",
    title: null,
    startedAt: at,
    completedAt: null,
    updatedAt: at,
    type: "access_request",
    accessTitle: "Use Notes",
    reason: "To read the shopping list.",
    subjects: [
      { kind: "app", key: "app:notes", label: "Notes", detail: "See and control its windows" },
    ],
    accessStatus: "pending",
    ...fields,
  }) as AccessRequestItem;

const answerAccess = async () => null;

describe("the access card on a fleet-paired tailnet window (1550 AC-06)", () => {
  it("makes Allow unavailable, keeps Deny, and says where to answer", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt
        item={accessItem()}
        agentLabel="Claude"
        onAnswer={answerAccess}
        acceptBlockedOn="Desk"
      />,
    );
    expect(accessDecisions(markup)).toEqual({
      deny: false,
      allow: true,
      "allow-machine": true,
    });
    expect(markup).toContain(NOTE);
  });

  it("leaves Allow available elsewhere", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt item={accessItem()} agentLabel="Claude" onAnswer={answerAccess} />,
    );
    expect(Object.values(accessDecisions(markup))).toEqual([false, false, false]);
    expect(markup).not.toContain("SpecWithCode Connect");
  });

  it("makes a sign-in card's Allow unavailable and keeps Not now", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt
        item={accessItem({
          subjects: [
            {
              kind: "sign-in",
              key: "sign-in:request-1",
              label: "github.com",
              detail: "Sign in",
              hostLabel: "Desk",
            } as AccessRequestItem["subjects"][number],
          ],
        })}
        agentLabel="Claude"
        onAnswer={answerAccess}
        onSignIn={() => {}}
        acceptBlockedOn="Desk"
      />,
    );
    expect(accessDecisions(markup)).toEqual({ deny: false, "sign-in": true });
    expect(markup).toContain(NOTE);
  });
});

const question = (requestId: string, options: ReadonlyArray<string>): PendingUserInput => ({
  requestId: RuntimeRequestId.make(requestId),
  responseCapability: "live",
  createdAt: "2026-11-28T00:00:00.000Z",
  questions: [
    {
      id: "approval",
      header: "Approval",
      question: "Go ahead?",
      options: options.map((label) => ({ label, description: "" })),
      multiSelect: false,
      allowCustomAnswer: false,
    },
  ],
  dismissible: false,
});

const renderQuestion = (input: PendingUserInput, blockedOn: string | null) =>
  renderToStaticMarkup(
    <PersonOnlyAnswerContext value={blockedOn}>
      <ComposerPendingUserInputPanel
        pendingUserInputs={[input]}
        respondingRequestIds={[]}
        answers={{}}
        questionIndex={0}
        onToggleOption={() => {}}
        onAdvance={() => {}}
        onDismiss={() => {}}
        onReplyInChat={() => {}}
      />
    </PersonOnlyAnswerContext>,
  );

/** Each option's letter and whether it is unavailable. */
const optionStates = (markup: string) =>
  Object.fromEntries(
    [...markup.matchAll(/<div[^>]*data-question-option="([^"]+)"[^>]*>/g)].map((match) => [
      match[1],
      /aria-disabled="true"/.test(match[0]),
    ]),
  );

describe("project-action and Gmail-send cards on a fleet-paired tailnet window (1550 AC-06)", () => {
  it("makes APPROVE unavailable on a project-action card and keeps Decline", () => {
    const markup = renderQuestion(
      question("project-action:delete:1", ["Approve", "Decline. Nothing changed."]),
      "Desk",
    );
    expect(optionStates(markup)).toEqual({ A: true, B: false });
    expect(markup).toContain(NOTE);
    expect(markup).not.toContain("data-question-reply-in-chat");
  });

  it("makes Send unavailable on a Gmail-send card, also once an update reopened it", () => {
    const markup = renderQuestion(
      question("update-reopen:gmail-send:draft-1", ["Send", "Don't send"]),
      "Desk",
    );
    expect(optionStates(markup)).toEqual({ A: true, B: false });
    expect(markup).toContain(NOTE);
  });

  it("leaves an ordinary question open to every answer", () => {
    const markup = renderQuestion(question("ask-user:1", ["Yes", "No"]), "Desk");
    expect(optionStates(markup)).toEqual({ A: false, B: false });
    expect(markup).not.toContain("SpecWithCode Connect");
  });

  it("leaves a project-action card open elsewhere", () => {
    const markup = renderQuestion(
      question("project-action:delete:1", ["Approve", "Decline. Nothing changed."]),
      null,
    );
    expect(optionStates(markup)).toEqual({ A: false, B: false });
  });
});

describe("the resolved line on secret and access cards (1550 AC-09)", () => {
  const environmentId = EnvironmentId.make("environment-desk");
  const owner = { presence: "person", route: "own-app", machineLabel: "Desk" } as const;

  it("says who saved a secret", () => {
    const secret = {
      ...accessItem(),
      type: "secret_request",
      status: "completed",
      label: "GitHub token",
      reason: "To open the pull request.",
      secretStatus: "saved",
      answeredBy: owner,
    } as unknown as SecretRequestItem;
    const markup = renderToStaticMarkup(
      <SecretRequestCard environmentId={environmentId} item={secret} visibility="local" />,
    );
    expect(markup).toContain("Answered by you on Desk");
  });

  it("says who allowed access, and shows no line on a card that records no one", () => {
    const allowed = renderToStaticMarkup(
      <AccessRequestCardView
        item={accessItem({
          status: "completed",
          accessStatus: "allowed",
          accessScope: "thread",
          answeredBy: owner,
        })}
        visibility="local"
        environmentId={environmentId}
      />,
    );
    expect(allowed).toContain("Answered by you on Desk");
    const ended = renderToStaticMarkup(
      <AccessRequestCardView
        item={accessItem({ status: "cancelled", accessStatus: "cancelled" })}
        visibility="local"
        environmentId={environmentId}
      />,
    );
    expect(ended).not.toContain("data-card-answer-line");
  });
});
