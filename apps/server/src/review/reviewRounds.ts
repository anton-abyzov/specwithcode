/**
 * Review rounds of one branch: a re-review reads only what changed since the
 * last reviewed commit, and every round starts with no person involved. The
 * only stops are a commit that was already reviewed and a ceiling per risk
 * tier (reviewRisk.ts) that ends a loop by itself: neither is ever a question
 * for the owner. Plain functions over `readBranchReviewRounds`.
 *
 * @module reviewRounds
 */
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
  ProjectId,
} from "@specweave-studio/contracts";

import {
  canonicalReviewFamily,
  reviewPolicyAccepts,
  type IncrementReviewPolicy,
} from "@specweave-studio/shared/reviewPolicy";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type { IncrementReviewRounds } from "./incrementReview.ts";
import type { ReviewedHead } from "./reviewBranch.ts";
import { REVIEW_RISK_LABELS, REVIEW_ROUND_CAPS, type ReviewRiskTier } from "./reviewRisk.ts";

/** The automatic reactor and delegation service share the same host. Hold
 * admission through creation so two different parents cannot both pass. */
const admissions = new Map<string, { lock: Semaphore.Semaphore; users: number }>();
export function withIncrementReviewLock<A, E, R>(
  projectId: ProjectId,
  incrementId: string | undefined,
  work: Effect.Effect<A, E, R>,
) {
  if (!incrementId) return work;
  const key = JSON.stringify([projectId, incrementId]);
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const entry = admissions.get(key) ?? { lock: Semaphore.makeUnsafe(1), users: 0 };
      entry.users++;
      admissions.set(key, entry);
      return entry;
    }),
    (entry) => entry.lock.withPermits(1)(work),
    (entry) =>
      Effect.sync(() => {
        if (--entry.users === 0) admissions.delete(key);
      }),
  );
}

export function hasRunningReview(
  threads: ReadonlyArray<
    Pick<
      OrchestrationV2ThreadShell,
      "reviewOf" | "activeRunId" | "activityRunStatus" | "archivedAt" | "deletedAt"
    >
  >,
  incrementId: string,
) {
  return threads.some(
    (t) =>
      t.reviewOf?.incrementId === incrementId &&
      t.archivedAt == null &&
      t.deletedAt == null &&
      (t.activeRunId != null || t.activityRunStatus != null),
  );
}

/** Each repository needs a current, independent ship decision. A newer
 * request for fixes supersedes an older approval on the same commit. */
export function shippedReview(
  heads: ReadonlyArray<ReadonlyArray<ReviewedHead>> | null,
  authorFamily: string | null,
  policy: IncrementReviewPolicy | null,
): ReviewedHead | null {
  if (!heads?.length) return null;
  let first: ReviewedHead | null = null;
  for (const records of heads) {
    const review = records.find((record) => {
      const author = canonicalReviewFamily(record.author ?? authorFamily);
      if (!author || !reviewPolicyAccepts({ family: "cross-family" }, record, author)) return false;
      // Any independent request for fixes supersedes prior approvals. A
      // second approval outside the configured policy cannot displace one.
      return (
        record.highFinding ||
        record.verdict === "fix first" ||
        (record.verdict === "ship" && (!policy || reviewPolicyAccepts(policy, record, author)))
      );
    });
    if (!review || review.verdict !== "ship" || review.highFinding) return null;
    first ??= review;
  }
  return first;
}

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
 * Whether a run was started by a message from the project's coordinator
 * thread: the lead a worker reports to, which may extend a review that
 * reached its ceiling.
 */
export function messageFromCoordinator(
  message: Pick<OrchestrationV2ConversationMessage, "role" | "senderThreadId">,
  isCoordinator: (threadId: string) => boolean,
): boolean {
  return (
    message.role === "user" &&
    message.senderThreadId !== undefined &&
    isCoordinator(message.senderThreadId)
  );
}

/**
 * Why a review delegation may not start, or null. Every round below the
 * tier's ceiling starts automatically, whoever started the run: asking a
 * person to approve a review round is never the answer. Two things stop by
 * themselves: a head that was already reviewed (another round would read the
 * same code) and the ceiling, which ends a reviewer and an author that do not
 * converge. A run its lead unlocked (the project coordinator's message, or a
 * person's own) may start one more round past either. The project's
 * coordinator is that lead: its own delegation passes the ceiling once per
 * run, whoever woke it, so a review never ends at the one thread whose result
 * only the owner reads (m1, December 5, 2026: a worker's message woke the
 * coordinator, which was refused round 8 and put a card to the owner). No
 * refusal names the owner or a card.
 */
export function reviewRoundRefusal(input: {
  readonly rounds: IncrementReviewRounds;
  /** The change's risk tier; a standard change when it could not be read. */
  readonly tier?: ReviewRiskTier | undefined;
  /** The record of the head under review, when it was already reviewed. */
  readonly headReviewed?: ReviewedHead | null | undefined;
  /** Whether the project coordinator's message or a person's own started this run. */
  readonly unlocked: boolean;
  /** Whether the caller is the project's coordinator, the lead a worker reports to. */
  readonly lead?: boolean | undefined;
  /** Review delegations this run already started: an unlocked run covers one extra round. */
  readonly reviewsThisRun: number;
}): string | null {
  const lead = input.lead === true;
  const extra = input.unlocked && input.reviewsThisRun === 0;
  const reviewed = input.headReviewed ?? null;
  if (reviewed !== null) {
    if (extra) return null;
    const record = `Commit \`${reviewed.head}\` was already reviewed${reviewed.verdict === null ? "" : ` (verdict "${reviewed.verdict}")`}: \`${reviewed.reportPath}\`. Nothing was started, since another round would read the same code.`;
    return lead
      ? `${record} Read that report and send its open findings to the worker that owns this branch; delegate the next round once the fixes are committed, which starts automatically.`
      : `${record} Act on that report yourself: commit the fixes, then delegate the next round, which starts automatically.`;
  }
  const tier = input.tier ?? "standard";
  const cap = REVIEW_ROUND_CAPS[tier];
  const done = input.rounds.rounds;
  // The lead's own call is its word: one round past the ceiling in each run.
  if (done < cap.ceiling || extra || (lead && input.reviewsThisRun === 0)) return null;
  const latest = input.rounds.latest;
  const last =
    latest === null
      ? ""
      : ` The last one read \`${latest.head}\`${latest.verdict === null ? "" : ` (verdict "${latest.verdict}")`}: \`${latest.reportPath}\`.`;
  const stop = `This review already ran ${done} rounds on ${REVIEW_RISK_LABELS[tier]}, the point where more rounds stop converging, so no further round starts by itself.${last} Do not put this to a person.`;
  return lead
    ? `${stop} You lead this work and this run already started its one round past that point, so settle it here: wait for that round's verdict, have the worker fix the findings that break behaviour, data or security, record why any other finding stays open, and ship if the required checks pass. A later run of yours may start the next round once new fixes are committed.`
    : `${stop} Decide it yourself: fix the findings that break behaviour, data or security, record why any other finding stays open, and ship if the required checks pass. If a critical or high finding is still open and you cannot settle it, end your turn with the open findings in your result; the project coordinator reads it and may send you on.`;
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

/**
 * Review delegations of one subject that a run already started: what the one
 * round past a stop is counted against. A review of another subject (a
 * coordinator leads several pull requests in one run) and one that failed or
 * was cancelled, which read nothing, do not use that round up. Without a
 * title every review of the run counts.
 */
export function reviewsStartedInRun(
  subagents: ReadonlyArray<ReviewSubagent & Pick<OrchestrationV2Subagent, "runId">>,
  runId: string,
  title: string | undefined,
): number {
  const subject = title?.trim().toLowerCase();
  return subagents.filter(
    (task) =>
      task.runId === runId &&
      isReviewDelegation(task) &&
      task.status !== "failed" &&
      task.status !== "cancelled" &&
      (subject === undefined ||
        subject.length === 0 ||
        task.title?.trim().toLowerCase() === subject),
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
