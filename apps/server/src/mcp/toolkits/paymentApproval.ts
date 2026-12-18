import { stringifyJson } from "../../json.ts";
import {
  blockedPreviewQuestion,
  CommandId,
  NodeId,
  OrchestratorMcpFailure,
  RuntimeRequestId,
  TurnItemId,
  type OrchestrationV2UserInputQuestion,
  PAYMENT_DECLINE,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { randomBytes, sha256 } from "../../nodeCrypto.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import type { McpThreadInvocationScope } from "../McpInvocationContext.ts";

// A read-only subset of the page snapshot. A full snapshot would retag the
// agent's Chrome elements, invalidate preview refs and copy input values.
// Keep this expression fixed. No tool input is interpolated into page code.
export const PAYMENT_PROBE = String.raw`(() => {
  /* swc-payment-check */
  if (!document.body || document.readyState === "loading") return null;
  const fields = document.querySelectorAll("input,select,textarea,iframe,[contenteditable=true]");
  const buttons = document.querySelectorAll("button,[role=button],input[type=submit],input[type=button],a");
  const hasField = Array.from(fields).some(el =>
    /\b(cc-(number|csc|exp|exp-month|exp-year)|card[ _-]*(number|no|expiry|expiration|cvc|cvv)|cvv2?|cvc2?|credit card|debit card)\b/i.test(
      ["autocomplete","placeholder","aria-label","name","id","title"].map(key => el.getAttribute(key) || "").concat(el.labels?.[0]?.innerText || "").join(" ")));
  const pay = Array.from(buttons).some(el =>
    [el.innerText, el.getAttribute("aria-label"), el.getAttribute("title"), el.tagName === "INPUT" && el.getAttribute("value")]
      .some(label => label && /^(?:pay\b|buy now\b|place (?:your )?order\b|(?:confirm|complete|submit|make) (?:the )?(?:purchase|payment|order)\b|purchase\b|subscribe now\b)/i.test(label.trim())));
  const text = document.body.innerText || "";
  const payment = hasField || pay || /\b(?:card number|credit card details|security code \(cvv\))\b/i.test(text);
  const total = payment && text.match(/(?:^|\n)\s*(?:grand total|order total|total(?: due| today)?|amount due|pay)\s*:?\s*((?:[$€£¥]|USD|EUR|GBP|CAD|AUD|JPY)\s*\d[\d.,]{0,13})(?![\d.,])/im);
  const merchant = payment && text.match(/(?:^|\n)\s*(?:payee|merchant|sold by|pay to)\s*:\s*([^\r\n]{1,64})(?:\r?\n|$)/i);
  return {origin:location.origin, documentId:performance.timeOrigin, payment,
    amount:total ? total[1] : "", payee:merchant ? merchant[1] : ""};
})()`;

type Payment = {
  site: string;
  amount: string;
  payee: string;
  documentId: number;
  unreadable: boolean;
};
const unknown = "Unknown";
const unreadable: Payment = {
  site: unknown,
  amount: unknown,
  payee: unknown,
  documentId: 0,
  unreadable: true,
};

// The page is untrusted. Never persist a page-supplied URL, arbitrary text,
// form values or actions. Admit only a bounded origin and plain display labels.
export function paymentPage(value: unknown): Payment | null {
  if (!value || typeof value !== "object") return unreadable;
  const data = value as Record<string, unknown>;
  if (
    typeof data.origin !== "string" ||
    data.origin.length > 300 ||
    typeof data.payment !== "boolean" ||
    typeof data.documentId !== "number" ||
    !Number.isFinite(data.documentId)
  )
    return unreadable;
  let origin: string;
  try {
    const parsed = new URL(data.origin);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.origin !== data.origin)
      return unreadable;
    origin = parsed.origin;
  } catch {
    return unreadable;
  }
  if (!data.payment) return null;
  const amount =
    typeof data.amount === "string" &&
    /^(?:[$€£¥]|USD|EUR|GBP|CAD|AUD|JPY) ?\d[\d.,]{0,13}$/.test(data.amount) &&
    data.amount.replace(/\D/g, "").length <= 10
      ? data.amount
      : unknown;
  const payee =
    typeof data.payee === "string" && /^[\p{L}][\p{L} .&'-]{0,63}$/u.test(data.payee)
      ? data.payee
      : unknown;
  return { site: origin, amount, payee, documentId: data.documentId, unreadable: false };
}

export const PAYMENT_ALLOW = "Allow once";
const takeover = "I'll take over";
const ttl = 2 * 60_000;
// Record consumption synchronously, only after the person answers. Entries
// expire when the answer does. A restart changes the salt and invalidates
// all earlier grants, so a stale read cannot recreate a spent grant.
const spent = new Map<string, number>();
const salt = randomBytes(32);
const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

function question(
  page: Payment,
  action: string,
  canAllow: boolean,
): OrchestrationV2UserInputQuestion {
  return {
    id: "allow",
    header: "Payment review",
    question: [
      "This page looks like a checkout. Check the details on the site before continuing.",
      `Site: ${page.site}\nAmount: ${page.amount}\nPayee: ${page.payee}`,
      `Requested action: ${action}. Only enter card details yourself, directly on the site.`,
      canAllow
        ? "This action may complete a purchase. Allow one retry within two minutes?"
        : "The agent will not perform this step. Continue on the page yourself or stop here.",
    ].join("\n\n"),
    options: [
      { label: PAYMENT_DECLINE, description: "Stop this action." },
      canAllow
        ? { label: PAYMENT_ALLOW, description: "Allow this action once on the displayed checkout." }
        : { label: takeover, description: "Leave this step to me." },
    ],
    allowCustomAnswer: false,
  };
}

export const checkPayment = Effect.fn("mcp.checkPayment")(function* (
  scope: McpThreadInvocationScope,
  probe: unknown,
  action: string,
  target: string,
  input: unknown,
) {
  const page = paymentPage(probe);
  if (page === null) return;
  const blockedPreview = page.unreadable && action.startsWith("preview_");
  const key = (input as { key?: unknown } | null)?.key;
  const canAllow =
    !page.unreadable &&
    page.amount !== unknown &&
    page.payee !== unknown &&
    (action.endsWith("_click") ||
      (action.endsWith("_press") && (key === "Enter" || key === "Space")));
  const threads = yield* ThreadManagement.ThreadManagementService;
  const threadId = scope.thread.threadId;
  const fail = refuse(
    blockedPreview
      ? "Preview could not read the page or notify the user. The action was blocked. Stop here."
      : "Payment review could not be requested. Stop and leave this step to the user.",
  );
  const records = yield* threads
    .getThreadRecords(threadId, ["runs", "runtimeRequests"])
    .pipe(Effect.mapError(() => fail));
  const now = DateTime.toEpochMillis(yield* DateTime.now);
  for (const [id, expiry] of spent) if (expiry <= now) spent.delete(id);
  const digest = sha256(
    [salt, stringifyJson([threadId, target, action, page, canAllow ? input : null])],
    "hex",
  );
  const prefix = "payment:v1:" + digest + ":";
  const base = (id: string) => id.replace(/^(?:update-reopen:)+/, "");
  const cards = records.runtimeRequests.filter(
    (r) => r.kind === "user_input" && base(r.id).startsWith(prefix),
  );
  const waiting = refuse(
    blockedPreview
      ? "Preview could not read the page. The action was blocked. End your turn. Do not retry or use another route."
      : page.unreadable
        ? "Persi could not read the page, so the action is held for the user. End your turn. Read the page with chrome_snapshot or chrome_screenshot instead, or leave this step to the user."
        : "Action held for a person-only payment card. End your turn. Only retry this exact action if the user selects Allow once. Never enter card details or use another route.",
  );
  if (cards.some((c) => c.status === "pending")) return yield* waiting;
  const last = cards
    .toReversed()
    .toSorted(
      (a, b) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt),
    )[0];
  if (last && last.resolvedAt && now - DateTime.toEpochMillis(last.resolvedAt) < ttl) {
    const answer = last.answers?.allow;
    const allowed =
      answer === PAYMENT_ALLOW ||
      (Array.isArray(answer) && answer.length === 1 && answer[0] === PAYMENT_ALLOW);
    if (canAllow && last.status === "resolved" && allowed) {
      const id = base(last.id);
      if (!spent.has(id)) {
        spent.set(id, DateTime.toEpochMillis(last.resolvedAt) + ttl);
        // Only a confirmed pre-action cloud hold may release the reservation.
        // An ambiguous network failure might have completed the purchase.
        return () => {
          spent.delete(id);
        };
      }
    } else if (blockedPreview) {
      return yield* refuse("The Preview action remains blocked. Leave this step to the user.");
    } else if (page.unreadable) {
      return yield* refuse("The user stopped this action. Leave this step to them.");
    } else
      return yield* refuse("The user did not authorize this action. Leave the payment to them.");
  }
  const run = ThreadManagement.latestActiveRun(records);
  if (!run || run.rootNodeId === null || run.providerInstanceId !== scope.thread.providerInstanceId)
    return yield* fail;
  const id = prefix + String(cards.length + 1);
  yield* threads
    .dispatch({
      type: "user_input_request.record",
      commandId: CommandId.make("command:mcp:" + id),
      threadId,
      runId: run.id,
      nodeId: run.rootNodeId,
      requestNodeId: NodeId.make("node:" + id),
      requestId: RuntimeRequestId.make(id),
      turnItemId: TurnItemId.make("turn-item:" + id),
      questions: [
        // An unreadable page shows no checkout: never word it as a payment.
        page.unreadable ? blockedPreviewQuestion(action) : question(page, action, canAllow),
      ],
    })
    .pipe(Effect.mapError(() => fail));
  return yield* waiting;
});
