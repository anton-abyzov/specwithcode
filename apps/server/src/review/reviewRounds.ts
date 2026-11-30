/**
 * Review rounds of one increment: a re-review reads only what changed since
 * the last reviewed commit, and a fourth round is the owner's call, not
 * another automatic one. Plain functions over `readIncrementReviewRounds`.
 *
 * @module reviewRounds
 */
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Subagent,
} from "@specweave-studio/contracts";

import type { IncrementReviewRounds } from "./incrementReview.ts";

/** Rounds an agent may start on its own; the next one needs the owner. */
export const MAX_AUTOMATIC_REVIEW_ROUNDS = 3;

/**
 * The brief lines for a re-review: which commit the last round read and that
 * only the change since it is in scope. None for a first review.
 */
export function reviewDeltaLines(rounds: IncrementReviewRounds): ReadonlyArray<string> {
  const latest = rounds.latest;
  if (latest === null) return [];
  const where = latest.repo === null ? "" : ` in \`${latest.repo}\``;
  const verdict = latest.verdict === null ? "" : `, verdict "${latest.verdict}"`;
  return [
    `This is review round ${rounds.rounds + 1} of this increment. The last round read commit \`${latest.head}\`${where}${verdict}; its report is \`${latest.reportPath}\`.`,
    `Review only what changed since that commit (\`git diff ${latest.head}..<head under review>\`) and whether that report's findings are fixed; do not re-review code it already passed. If the commit is no longer reachable (a rebase or force-push), review the whole change and say so.`,
  ];
}

/**
 * Whether a run was started by a person's own message: not a wake-up, a
 * delegated result, a routine, another thread or another machine. An answer
 * to an ask_user card arrives this way too.
 */
export function messageFromPerson(
  message: Pick<
    OrchestrationV2ConversationMessage,
    | "role"
    | "scheduledTaskId"
    | "senderThreadId"
    | "delegatedCompletion"
    | "peerMessage"
    | "notification"
  >,
): boolean {
  return (
    message.role === "user" &&
    message.scheduledTaskId === undefined &&
    message.senderThreadId === undefined &&
    message.delegatedCompletion === undefined &&
    message.peerMessage === undefined &&
    message.notification === undefined
  );
}

/**
 * Why a review delegation may not start, or null. Past
 * MAX_AUTOMATIC_REVIEW_ROUNDS recorded rounds the next one goes to the owner:
 * only a run a person started (their message, or their answer to a card) may
 * delegate it, and only once per run.
 */
export function reviewRoundRefusal(input: {
  readonly rounds: IncrementReviewRounds;
  readonly startedByPerson: boolean;
  /** Review delegations this run already started: a person's go-ahead covers one round. */
  readonly reviewsThisRun: number;
}): string | null {
  if (input.rounds.rounds < MAX_AUTOMATIC_REVIEW_ROUNDS) return null;
  if (input.startedByPerson && input.reviewsThisRun === 0) return null;
  const latest = input.rounds.latest;
  const last =
    latest === null
      ? ""
      : ` The last one read \`${latest.head}\`${latest.verdict === null ? "" : ` (verdict "${latest.verdict}")`}: \`${latest.reportPath}\`.`;
  return `This review already ran ${input.rounds.rounds} rounds, so round ${input.rounds.rounds + 1} is the owner's call, not another automatic round.${last} Ask the owner with ask_user (for example: fix the open findings and merge, run one more review, or take it over) and end your turn; once they answer, delegate the review again if they chose one.`;
}

type ReviewSubagent = Pick<OrchestrationV2Subagent, "origin" | "purpose" | "title" | "routing">;

/**
 * A review delegation this thread started: delegate_task routes every review
 * (taskClass or role "review") with taskClass "review" and the reviewer's
 * family. Implementation and other work never count as a review round.
 */
export function isReviewDelegation(task: ReviewSubagent): boolean {
  return (
    task.origin === "app_owned" &&
    task.purpose !== "advisor" &&
    (task.routing?.taskClass === "review" || task.routing?.reviewFamily !== undefined)
  );
}

/**
 * Earlier rounds of the same review from this thread: its review delegations
 * under the same title, the way a re-review is asked for (delegate_task keeps
 * the subject as the title across rounds). This counts a pull request's
 * rounds that are not tied to an increment or never recorded.
 */
export function priorReviewRoundsByTitle(
  subagents: ReadonlyArray<ReviewSubagent>,
  title: string | undefined,
): number {
  const subject = title?.trim().toLowerCase();
  if (subject === undefined || subject.length === 0) return 0;
  return subagents.filter(
    (task) => isReviewDelegation(task) && task.title?.trim().toLowerCase() === subject,
  ).length;
}

/** The rounds that count: recorded increment rounds or same-title delegations, whichever is more. */
export function effectiveReviewRounds(
  recorded: IncrementReviewRounds | null,
  priorByTitle: number,
): IncrementReviewRounds {
  const base = recorded ?? { rounds: 0, latest: null };
  return priorByTitle > base.rounds ? { ...base, rounds: priorByTitle } : base;
}
