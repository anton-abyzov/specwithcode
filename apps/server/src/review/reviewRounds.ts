/**
 * Review rounds of one branch: a re-review reads only what changed since the
 * last reviewed commit, the number of automatic rounds follows the change's
 * risk tier (reviewRisk.ts), and a round past it is the owner's call. Plain
 * functions over `readBranchReviewRounds`.
 *
 * @module reviewRounds
 */
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Subagent,
} from "@specweave-studio/contracts";

import type { IncrementReviewRounds } from "./incrementReview.ts";
import type { ReviewedHead } from "./reviewBranch.ts";
import { REVIEW_RISK_LABELS, REVIEW_ROUND_CAPS, type ReviewRiskTier } from "./reviewRisk.ts";

/**
 * The brief lines for a re-review: which commit the last round read and that
 * only the change since it is in scope. None for a first review.
 */
export function reviewDeltaLines(
  rounds: IncrementReviewRounds,
  tier?: ReviewRiskTier,
): ReadonlyArray<string> {
  const latest = rounds.latest;
  if (latest === null) return [];
  const where = latest.repo === null ? "" : ` in \`${latest.repo}\``;
  const verdict = latest.verdict === null ? "" : `, verdict "${latest.verdict}"`;
  return [
    `This is review round ${rounds.rounds + 1} of this branch. The last round read commit \`${latest.head}\`${where}${verdict}; its report is \`${latest.reportPath}\`.`,
    `Review only what changed since that commit (\`git diff ${latest.head}..<head under review>\`) and whether that report's findings are fixed; do not re-review code it already passed. If the commit is no longer reachable (a rebase or force-push), review the whole change and say so.`,
    `Mark a finding critical or high only when it breaks behaviour, data or security; an earlier finding that is fixed is closed, not reopened in other words.${tier === "docs" ? " This change is documentation and copy: a wording or style preference is never critical or high; block only on a factual error, a broken link or a missed acceptance criterion." : ""}`,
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
 * Why a review delegation may not start, or null. Automatic rounds follow the
 * change's tier: documentation 1, a second only after "fix first"; a standard
 * change 2, a third only when the last report has a critical or high finding;
 * high-risk work 4. A head that was already reviewed is not read again. Past
 * that the next round goes to the owner: only a run a person started (their
 * message, or their answer to a card) may delegate it, and only once per run.
 */
export function reviewRoundRefusal(input: {
  readonly rounds: IncrementReviewRounds;
  /** The change's risk tier; a standard change when it could not be read. */
  readonly tier?: ReviewRiskTier | undefined;
  /** Whether the last counted report has a finding marked critical or high. */
  readonly latestHasHighFinding?: boolean | undefined;
  /** The record of the head under review, when it was already reviewed. */
  readonly headReviewed?: ReviewedHead | null | undefined;
  readonly startedByPerson: boolean;
  /** Review delegations this run already started: a person's go-ahead covers one round. */
  readonly reviewsThisRun: number;
}): string | null {
  if (input.startedByPerson && input.reviewsThisRun === 0) return null;
  const ask =
    "Ask the owner with ask_user (for example: fix the open findings and merge, run one more review, or take it over) and end your turn; once they answer, delegate the review again if they chose one.";
  const reviewed = input.headReviewed ?? null;
  if (reviewed !== null)
    return `Commit \`${reviewed.head}\` was already reviewed${reviewed.verdict === null ? "" : ` (verdict "${reviewed.verdict}")`}: \`${reviewed.reportPath}\`. Nothing was started, since another round would read the same code. Act on that report; commit the fixes before asking for the next round. If the owner wants this commit reviewed again, ${ask.charAt(0).toLowerCase()}${ask.slice(1)}`;
  const tier = input.tier ?? "standard";
  const cap = REVIEW_ROUND_CAPS[tier];
  const done = input.rounds.rounds;
  if (done < cap.soft) return null;
  const latest = input.rounds.latest;
  const last =
    latest === null
      ? ""
      : ` The last one read \`${latest.head}\`${latest.verdict === null ? "" : ` (verdict "${latest.verdict}")`}: \`${latest.reportPath}\`.`;
  const ran = `This review already ran ${done} ${done === 1 ? "round" : "rounds"} on ${REVIEW_RISK_LABELS[tier]}`;
  if (done < cap.hard) {
    // With no record of the last round there is nothing to judge it by.
    if (latest === null) return null;
    const earned =
      latest.verdict !== "ship" &&
      (tier === "docs" ? latest.verdict === "fix first" : input.latestHasHighFinding === true);
    if (earned) return null;
    const rule =
      tier === "docs"
        ? `a second round runs only after a "fix first" verdict`
        : `round ${done + 1} runs only when the last report has a critical or high finding`;
    return `${ran}, and ${rule}.${last} Fix what that report found and ship; no further review is needed. If you think another round is, ${ask.charAt(0).toLowerCase()}${ask.slice(1)}`;
  }
  return `${ran}, so round ${done + 1} is the owner's call, not another automatic round.${last} ${ask}`;
}

type ReviewSubagent = Pick<OrchestrationV2Subagent, "origin" | "purpose" | "title" | "routing"> &
  Partial<Pick<OrchestrationV2Subagent, "status">>;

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
 * rounds that are not tied to an increment or never recorded. A review that
 * failed or was cancelled is not a round.
 */
export function priorReviewRoundsByTitle(
  subagents: ReadonlyArray<ReviewSubagent>,
  title: string | undefined,
): number {
  const subject = title?.trim().toLowerCase();
  if (subject === undefined || subject.length === 0) return 0;
  return subagents.filter(
    (task) =>
      isReviewDelegation(task) &&
      // A review that failed or was cancelled read nothing: it is not a round.
      task.status !== "failed" &&
      task.status !== "cancelled" &&
      task.title?.trim().toLowerCase() === subject,
  ).length;
}

/** The rounds that count: the branch's recorded rounds or same-title delegations, whichever is more. */
export function effectiveReviewRounds(
  recorded: IncrementReviewRounds | null,
  priorByTitle: number,
): IncrementReviewRounds {
  const base =
    recorded === null
      ? { rounds: 0, latest: null }
      : { rounds: recorded.rounds, latest: recorded.latest };
  return priorByTitle > base.rounds ? { ...base, rounds: priorByTitle } : base;
}
