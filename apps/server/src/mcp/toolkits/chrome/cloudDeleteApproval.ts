// @effect-diagnostics-next-line nodeBuiltinImport:off - a pure, synchronous id hash; Effect Crypto would make the id builder effectful.
import * as NodeCrypto from "node:crypto";
import {
  BrowserExtensionToolError,
  CLOUD_DELETE_DECLINE,
  CommandId,
  NodeId,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2UserInputQuestion,
  RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import type { HeldCloudClick } from "@specweave-studio/shared/destructiveCloudAction";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import type { McpInvocationScope } from "../../McpInvocationContext.ts";

/**
 * The confirm card for a click that deletes or shuts down a cloud project,
 * account, billing account, organization, domain or OAuth app (1679). On
 * December 6, 2026 an agent shut down the owner's Google Cloud project as
 * "cleanup". `chrome_click` holds such a click, and `chrome_press`,
 * `chrome_type` and `chrome_evaluate` the same control pressed by key or by a
 * script; it runs only after a person answered Allow on this card, in the
 * same thread. One Allow covers the host and kind of resource for every tool. A question card like the
 * Gmail reply card (`google/sendApproval.ts`): every client shows it, and
 * `isPersonOnlyQuestionCard` keeps agents, Full access and Stop from answering it.
 */

export const ALLOW_LABEL = "Allow this click";
export const DECLINE_LABEL = CLOUD_DELETE_DECLINE;
export const QUESTION_ID = "allow";
/**
 * How long an Allow lasts, so the console's own confirm dialog needs no second
 * card, and how long a refusal keeps the same card from coming back.
 */
export const APPROVAL_TTL_MS = 10 * 60_000;
const REOPEN_PREFIX = "update-reopen:";

const part = (value: string) => encodeURIComponent(value);

const baseRequestId = (id: string) => {
  let base = id;
  while (base.startsWith(REOPEN_PREFIX)) base = base.slice(REOPEN_PREFIX.length);
  return base;
};

/** Every card this thread was shown for one host and kind of resource. */
export function cloudDeleteFamilyPrefix(threadId: string, key: string): string {
  const digest = NodeCrypto.createHash("sha256").update(key).digest("hex").slice(0, 16);
  return `cloud-delete:v1:${part(threadId)}:${digest}:`;
}

/** A cloud-delete card, also as an update reopened it. Only the person answers one. */
export const isCloudDeleteRequestId = (id: string) => baseRequestId(id).startsWith("cloud-delete:");

const answeredAllow = (answer: unknown) =>
  answer === ALLOW_LABEL ||
  (Array.isArray(answer) && answer.length === 1 && answer[0] === ALLOW_LABEL);

type RequestSlice = Pick<
  OrchestrationV2RuntimeRequest,
  "id" | "kind" | "status" | "answers" | "createdAt" | "resolvedAt"
>;

export type CloudDeleteApproval =
  | { readonly state: "approved" }
  | { readonly state: "pending"; readonly requestId: string }
  | { readonly state: "declined" }
  /** `next` numbers the card to show. */
  | { readonly state: "none"; readonly next: number };

/** Where this thread stands on one held action, from its own cards. */
export function cloudDeleteApproval(input: {
  readonly threadId: string;
  readonly key: string;
  readonly requests: ReadonlyArray<RequestSlice>;
  readonly now: number;
}): CloudDeleteApproval {
  const prefix = cloudDeleteFamilyPrefix(input.threadId, input.key);
  const cards = input.requests.filter(
    (request) => request.kind === "user_input" && baseRequestId(request.id).startsWith(prefix),
  );
  const pending = cards.find((card) => card.status === "pending");
  if (pending !== undefined) return { state: "pending", requestId: pending.id };
  const closedAt = (card: RequestSlice) =>
    DateTime.toEpochMillis(card.resolvedAt ?? card.createdAt);
  const latest = cards.toSorted((a, b) => closedAt(b) - closedAt(a))[0];
  if (latest !== undefined && input.now - closedAt(latest) < APPROVAL_TTL_MS) {
    return latest.status === "resolved" && answeredAllow(latest.answers?.[QUESTION_ID])
      ? { state: "approved" }
      : { state: "declined" };
  }
  return { state: "none", next: new Set(cards.map((card) => baseRequestId(card.id))).size + 1 };
}

/** How each held action reads to the person and to the agent. */
const wording = (held: HeldCloudClick) =>
  held.via === "key"
    ? {
        attempt: "This key press",
        about: "press a key that activates this",
        notDone: "did not press the key",
        repeat: "press the same key again",
      }
    : held.via === "script"
      ? {
          attempt: "A script's click",
          about: "run a script that clicks this",
          notDone: "stopped that click; the rest of the script ran",
          repeat: "run the same script again (all of it runs again)",
        }
      : {
          attempt: "This click",
          about: "click this",
          notDone: "did not click",
          repeat: "repeat the same click",
        };

export function cloudDeleteQuestions(
  held: HeldCloudClick,
  machine: string | undefined,
): ReadonlyArray<OrchestrationV2UserInputQuestion> {
  const where = machine === undefined ? "your Chrome" : `Chrome on ${machine}`;
  const words = wording(held);
  const fence = "`".repeat(
    Math.max(3, ...[...held.label.matchAll(/`+/gu)].map((m) => m[0].length + 1)),
  );
  return [
    {
      id: QUESTION_ID,
      header: `${held.action} on ${held.provider}?`.slice(0, 120),
      question: `The agent is about to ${words.about} in ${where}, on ${held.host}:\n\n${fence}text\n${held.label}\n${fence}\n\nIt reads as "${held.action}". The provider may mail you a deletion warning, and some deletions cannot be undone.`,
      options: [
        {
          label: ALLOW_LABEL,
          description: `Let this thread ${held.action.toLowerCase()} on ${held.host} for the next 10 minutes, including the console's own confirm step.`,
        },
        {
          label: DECLINE_LABEL,
          description: "Nothing is deleted. The agent leaves it and tells you why it wanted to.",
        },
      ],
      allowCustomAnswer: true,
    },
  ];
}

const refusal = (reason: string) =>
  new BrowserExtensionToolError({ code: "needs_approval", reason });

export const PENDING_MESSAGE = (held: HeldCloudClick) => {
  const words = wording(held);
  return `${words.attempt} reads as "${held.action}" on ${held.host}, so the app ${words.notDone}. The user was asked on a card in this thread and only they can answer it. End your turn now; their answer arrives as a message. If they allow it, ${words.repeat} within 10 minutes.`;
};

export const DECLINED_MESSAGE = (held: HeldCloudClick) =>
  `The user did not allow "${held.action}" on ${held.host}, so the app ${wording(held).notDone}. Do not try another route (script, keyboard, computer use, CLI or API). Leave it as it is and tell the user why you wanted it.`;

const NO_TURN_MESSAGE = (held: HeldCloudClick) => {
  const words = wording(held);
  return `${words.attempt} reads as "${held.action}" on ${held.host}, so the app ${words.notDone}. Asking the user needs a live turn of this thread; ask them in your reply instead, and never do it another way.`;
};

/**
 * What to do with an action the guard held: `approved` when a person allowed
 * this action in this thread in the last 10 minutes, else the refusal the
 * agent gets, after showing the card when none is waiting or freshly refused.
 */
export const settleHeldCloudClick = Effect.fn("mcp.chrome.settleHeldCloudClick")(function* (
  scope: McpInvocationScope & { readonly thread: { readonly threadId: ThreadId } },
  held: HeldCloudClick,
  machine: string | undefined,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const threadId = scope.thread.threadId;
  const records = yield* threads
    .getThreadRecords(threadId, ["runs", "runtimeRequests"])
    .pipe(Effect.mapError(() => refusal(NO_TURN_MESSAGE(held))));
  const approval = cloudDeleteApproval({
    threadId,
    key: held.key,
    requests: records.runtimeRequests,
    now: DateTime.toEpochMillis(yield* DateTime.now),
  });
  if (approval.state === "approved") return "approved" as const;
  if (approval.state === "pending") return yield* refusal(PENDING_MESSAGE(held));
  if (approval.state === "declined") return yield* refusal(DECLINED_MESSAGE(held));
  const run = ThreadManagement.latestActiveRun(records);
  if (
    run === undefined ||
    run.rootNodeId === null ||
    run.providerInstanceId !== scope.thread.providerInstanceId
  )
    return yield* refusal(NO_TURN_MESSAGE(held));
  const requestId = RuntimeRequestId.make(
    `${cloudDeleteFamilyPrefix(threadId, held.key)}${approval.next}`,
  );
  const suffix = requestId.slice("cloud-delete:".length);
  yield* threads
    .dispatch({
      type: "user_input_request.record",
      commandId: CommandId.make(
        `command:mcp:${part(scope.requestNamespace)}:cloud-delete:${part(suffix)}`,
      ),
      threadId,
      runId: run.id,
      nodeId: run.rootNodeId,
      requestNodeId: NodeId.make(`node:cloud-delete:${suffix}`),
      requestId,
      turnItemId: TurnItemId.make(`turn-item:cloud-delete:${suffix}`),
      questions: cloudDeleteQuestions(held, machine),
    })
    .pipe(Effect.mapError(() => refusal(NO_TURN_MESSAGE(held))));
  return yield* refusal(PENDING_MESSAGE(held));
});
