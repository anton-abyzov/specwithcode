/**
 * What a Board card in "Needs you" waits for, and how the person resolves it.
 * A card is there only when one of its threads waits on the person: an open
 * question, a permission or access request, a sign-in, a plan to approve, a
 * report's Blockers, or a turn a usage limit stopped. The rule is the Threads
 * pane's own (`projectThreadGroup` → `classifyProjectActions`), so the Board
 * and the thread list always agree. Work whose tasks are all done is not
 * here: closing it is an agent's job ("Ready to close").
 */
import { blockerAsk } from "@specweave-studio/shared/attentionAsk";
import {
  classifyProjectActions,
  type AttentionReason,
} from "@specweave-studio/shared/projectAttention";
import {
  observeProjectThread,
  subagentQuestionWait,
} from "@specweave-studio/client-runtime/state/projectAttention";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";

import { isAccessWait } from "./accessWait";

/** `other`: the thread waits on the person but says no more than its status word. */
export type BoardWaitReason = Exclude<AttentionReason, "held"> | "other";

export interface BoardWait {
  readonly reason: BoardWaitReason;
  /** What it waits for, in the thread list's words: "Answer needed". */
  readonly what: string;
  /** The question or request in its own words; null when the thread gives none. */
  readonly detail: string | null;
  /** The button that opens the thread where it is resolved: "Answer". */
  readonly action: string;
  /** One sentence on how to resolve it. */
  readonly how: string;
}

const WORDS: Record<
  Exclude<BoardWaitReason, "other">,
  { readonly what: string; readonly action: string; readonly how: string }
> = {
  input: {
    what: "Answer needed",
    action: "Answer",
    how: "Open the thread and answer its question card.",
  },
  approval: {
    what: "Approval requested",
    action: "Review the request",
    how: "Open the thread and allow or deny the request.",
  },
  signin: {
    what: "Sign-in needed",
    action: "Sign in",
    how: "Open the thread and finish the sign-in it asks for.",
  },
  plan: {
    what: "Plan ready",
    action: "Review the plan",
    how: "Open the thread and approve the plan or say what to change.",
  },
  message: {
    what: "Reply needed",
    action: "Reply",
    how: "Open the thread and reply with your decision.",
  },
  limit: {
    what: "Usage limit reached",
    action: "Choose how to continue",
    how: "Open the thread and pick another model or account, or wait for the reset.",
  },
};

/** The order a card names its waits in: a question before a stop. */
const RANK: Record<BoardWaitReason, number> = {
  input: 0,
  approval: 1,
  signin: 2,
  plan: 3,
  message: 4,
  limit: 5,
  other: 6,
};

const clean = (text: string | null | undefined): string | null => {
  const value = text?.replace(/\s+/gu, " ").trim();
  return value ? value : null;
};

export interface BoardThreadWaitContext {
  readonly lead?: EnvironmentThreadShell | undefined;
  readonly coordinatorThreadId?: string | null;
}

/**
 * What the thread waits on the person for, or null when it waits for nothing
 * (working, idle, resolved, a nested subagent whose question belongs to its
 * lead, or its host is out of reach). The caller passes `hostOffline` so a
 * stale question on a machine that cannot be reached is not offered as one to
 * answer.
 */
export function boardThreadWait(
  thread: EnvironmentThreadShell,
  hostOffline = false,
  context: BoardThreadWaitContext = {},
): BoardWait | null {
  if (hostOffline || thread.archivedAt !== null) return null;
  const coordinatorThreadId = context.coordinatorThreadId ?? null;
  const question = subagentQuestionWait(thread, context.lead, coordinatorThreadId);
  const reasons = classifyProjectActions(
    observeProjectThread(thread, "live", question !== null, coordinatorThreadId),
  )
    .map((action) => action.reason)
    .filter((reason): reason is Exclude<BoardWaitReason, "other"> => reason !== "held")
    .toSorted((left, right) => RANK[left] - RANK[right]);
  const reason = reasons[0];
  if (reason === undefined) return null;
  const request = thread.source?.pendingRuntimeRequest ?? null;
  const words = WORDS[reason];
  let what = words.what;
  let detail: string | null = null;
  if (reason === "input") detail = clean(request?.prompt);
  if (reason === "approval") {
    if (isAccessWait(thread)) what = "Access requested";
    detail = clean(request?.access?.accessTitle) ?? clean(request?.prompt);
  }
  if (reason === "signin") detail = clean(request?.prompt);
  if (reason === "message" && thread.reportedBlocker)
    detail = blockerAsk(thread.reportedBlocker) ?? clean(thread.reportedBlocker);
  return { reason, what, detail, action: words.action, how: words.how };
}

type CardThread = {
  readonly tone: string;
  readonly needsYou?: boolean | undefined;
  readonly status?: string | null | undefined;
  readonly detail?: string | null | undefined;
  readonly wait?: BoardWait | null | undefined;
};

/**
 * The waits of a card's threads, most pressing first; threads that wait for
 * nothing are left out. A thread the list puts under Needs you without a
 * reason this module reads still gets a row, in its status word's terms, so
 * a card under Needs you always says what it waits for.
 */
export function boardCardWaits<T extends CardThread>(
  threads: ReadonlyArray<T>,
): Array<T & { readonly wait: BoardWait }> {
  const waits: Array<T & { readonly wait: BoardWait }> = [];
  for (const entry of threads) {
    if (entry.wait != null) waits.push({ ...entry, wait: entry.wait });
    else if (entry.needsYou === true || entry.tone === "waiting" || entry.tone === "limited")
      waits.push({
        ...entry,
        wait: {
          reason: "other",
          what: clean(entry.status) ?? "Needs you",
          detail: clean(entry.detail),
          action: "Open thread",
          how: "Open the thread to see what it asks of you.",
        },
      });
  }
  return waits.toSorted((left, right) => RANK[left.wait.reason] - RANK[right.wait.reason]);
}
