import type {
  OrchestrationV2AppThread,
  OrchestrationV2LimitRecovery,
  OrchestrationV2LimitRecoveryUpdate,
  OrchestrationV2Run,
  OrchestrationV2ServerCommand,
  OrchestrationV2TurnItem,
  ServerProvider,
} from "@specweave-studio/contracts";
import {
  latestRootProviderFailure,
  usageLimitBlockedRun,
} from "@specweave-studio/shared/orchestrationV2ThreadError";
import {
  canTakeTurn,
  providerUsedPercent,
  usageResetAt,
} from "@specweave-studio/shared/providerFallback";
import { windowAppliesToModel } from "@specweave-studio/shared/usageWindows";
import * as DateTime from "effect/DateTime";
import { nativeQuotaDenied } from "../studio/capacitySnapshot.ts";
import { isBlockingRuntimeRequest } from "./blockingRuntimeRequest.ts";
import { isPersonStopRequest } from "./systemInterruptReasons.ts";
import type { ProjectionLimitRecoveryCandidate } from "./ProjectionStore.ts";

export const LIMIT_CHECK_INTERVAL_MS = 5 * 60_000;
/**
 * How often a held thread's instance is read for a sign-in to another
 * subscription, per instance and only while a thread there waits on a limit.
 */
export const SUBSCRIPTION_CHECK_INTERVAL_MS = 2 * 60_000;
export const LIMIT_PROOF_MAX_AGE_MS = 60_000;

/**
 * Only a request that really holds the thread keeps it stopped. A question
 * the next message answers, or one an earlier run left behind, does not.
 */
export function isLimitRecoveryCandidate(thread: ProjectionLimitRecoveryCandidate): boolean {
  return (
    thread.status === "failed" &&
    thread.lastErrorClass === "usage_limit" &&
    thread.latestRunId !== null &&
    thread.archivedAt === null &&
    thread.settledOverride !== "settled" &&
    !isBlockingRuntimeRequest(thread, thread.latestRunId)
  );
}

/**
 * Automatic re-arms of one stop chain: a limit that comes back in the same
 * window is re-armed this many times, then left for the person.
 */
export const LIMIT_REARM_MAX = 3;
/** The longest wait before a derived resume, about one session window. */
export const LIMIT_REARM_MAX_DELAY_MS = 5 * 60 * 60_000;
/** A stop this soon after the chain's last resume continues the chain, whatever reset it reports. */
export const LIMIT_STOP_CHAIN_WINDOW_MS = 5 * 60 * 60_000;
/**
 * A reset at least this far past the chain's last resume is a new limit
 * window, so its stop starts a new chain. A reset nearer than that (a
 * retry-after, a time read from relative text), one at or before the stop,
 * or none at all only continues the chain, which keeps it bounded.
 */
export const LIMIT_NEW_WINDOW_MIN_MS = 60 * 60_000;

/** The wait after a stop before a derived resume: 5, 20, 80 minutes, then 5 hours. */
export function limitRearmDelayMs(attempt: number): number {
  return Math.min(LIMIT_CHECK_INTERVAL_MS * 4 ** Math.max(0, attempt), LIMIT_REARM_MAX_DELAY_MS);
}

const CHAIN_SUFFIX = /:chain:(\d+):(-?\d+)$/;

/** Policy arms that need a derived reset carry their place in the stop chain in their id. */
export function limitChainSuffix(attempt: number, stopMs: number): string {
  return `:chain:${attempt}:${stopMs}`;
}

/**
 * The chain an arm belongs to, read from its request id. A user arm or an
 * arm made before chains were recorded is attempt 0 with no stop time.
 */
export function limitRecoveryChain(requestId: string | undefined): {
  readonly attempt: number;
  readonly stopMs: number | null;
} {
  const match = requestId === undefined ? null : CHAIN_SUFFIX.exec(requestId);
  return match
    ? { attempt: Number(match[1]), stopMs: Number(match[2]) }
    : { attempt: 0, stopMs: null };
}

/** When the stop ended, the time every reset and wait is measured from. */
export function limitStopMs(
  thread: Pick<ProjectionLimitRecoveryCandidate, "latestRunCompletedAt" | "updatedAt">,
): number {
  return DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt);
}

/**
 * The earliest moment an armed stop could have resumed: its reported reset,
 * or for an arm that waited on a provider read, the end of its wait (and
 * never before a usable reset). Null for a user or older arm without a reset.
 */
export function limitChainResumeMs(recovery: OrchestrationV2LimitRecovery): number | null {
  const chain = limitRecoveryChain(recovery.requestId);
  const resetMs = Date.parse(recovery.resetAt ?? "");
  const reset =
    Number.isFinite(resetMs) && (chain.stopMs === null || resetMs > chain.stopMs) ? resetMs : null;
  if (chain.stopMs === null) return reset;
  return Math.max(chain.stopMs + limitRearmDelayMs(chain.attempt), reset ?? -Infinity);
}

/**
 * Where a stop about to be armed sits in its chain. A stop within the chain
 * window of the previous arm's resume is the next attempt, whatever reset it
 * reports, unless it reports a usable reset at least LIMIT_NEW_WINDOW_MIN_MS
 * past that resume: a new limit window, which starts a new chain. The same
 * run armed again keeps its place.
 */
export function nextLimitChainAttempt(thread: ProjectionLimitRecoveryCandidate): number {
  const previous = thread.limitRecovery;
  if (!previous) return 0;
  const chain = limitRecoveryChain(previous.requestId);
  if (previous.runId === thread.latestRunId) return chain.attempt;
  const resumeMs = limitChainResumeMs(previous);
  if (resumeMs === null) return 0;
  const resetMs = hasValidLimitReset(thread) ? Date.parse(thread.usageLimitResetAt!) : null;
  const newWindow =
    limitStopMs(thread) - resumeMs >= LIMIT_STOP_CHAIN_WINDOW_MS ||
    (resetMs !== null && resetMs - resumeMs >= LIMIT_NEW_WINDOW_MIN_MS);
  return newWindow ? 0 : chain.attempt + 1;
}

/** A reset the stop reported, later than the stop itself. */
export function hasValidLimitReset(
  thread: Pick<
    ProjectionLimitRecoveryCandidate,
    "usageLimitResetAt" | "latestRunCompletedAt" | "updatedAt"
  >,
): boolean {
  const resetMs = Date.parse(thread.usageLimitResetAt ?? "");
  return Number.isFinite(resetMs) && resetMs > limitStopMs(thread);
}

/**
 * When an armed stop may resume on a fresh provider read instead of its
 * reported reset, or null when the reported reset decides. That is a stop
 * with no usable reset, or any stop after an automatic resume in the same
 * window, whose old reset has already been tried.
 */
export function derivedLimitResumeAt(thread: ProjectionLimitRecoveryCandidate): number | null {
  const recovery = thread.limitRecovery;
  if (
    !isLimitRecoveryCandidate(thread) ||
    !recovery?.autoResume ||
    recovery.runId !== thread.latestRunId ||
    recovery.resetAt !== (thread.usageLimitResetAt ?? null)
  )
    return null;
  const { attempt } = limitRecoveryChain(recovery.requestId);
  if (hasValidLimitReset(thread) && attempt === 0) return null;
  const resetMs = Date.parse(thread.usageLimitResetAt ?? "");
  const due = limitStopMs(thread) + limitRearmDelayMs(attempt);
  return hasValidLimitReset(thread) ? Math.max(due, resetMs) : due;
}

/**
 * What a provider snapshot says about a stopped thread's room. `room` needs a
 * read taken after the stop that shows the instance can take a turn, with no
 * spent window and no native denial. `wait` is a reset the provider reports
 * still ahead, so nothing is read before it. `check` is anything else: a read
 * from before the stop, or one that shows no room yet, which a later read may
 * settle. `model` is the stopped thread's: a model weekly (Claude's Fable)
 * counts only for a thread on that model.
 */
export function limitReadShowsRoom(
  provider: ServerProvider | undefined,
  stopMs: number,
  nowMs: number,
  model?: string | null,
): "room" | "check" | "wait" {
  if (!provider) return "check";
  const limits = provider.usageLimits;
  const denialResetMs = Date.parse(limits?.nativeDenialResetsAt ?? "");
  const windowResetMs = usageResetAt(provider, 100, nowMs, model);
  if (
    (Number.isFinite(denialResetMs) && denialResetMs > nowMs) ||
    (windowResetMs !== null && windowResetMs > nowMs)
  )
    return "wait";
  // Usage the provider reports is read on its own; a status read alone never
  // proves its quota came back.
  const readAt = Date.parse(limits && !limits.unavailable ? limits.checkedAt : provider.checkedAt);
  return Number.isFinite(readAt) &&
    readAt > stopMs &&
    readAt <= nowMs + 60_000 &&
    canTakeTurn(provider) &&
    !nativeQuotaDenied(limits, nowMs, model) &&
    (providerUsedPercent(provider, nowMs, model) ?? 0) < 100
    ? "room"
    : "check";
}

/**
 * Whether the instance is now signed in to another account that has room for
 * a stopped thread. The stop's reset belongs to the account it hit, so after
 * the server sees the account change (`accountChangedAt`, later than the stop)
 * a complete read of the new account, taken at or after the change and within
 * LIMIT_CHECK_INTERVAL_MS, must show room. The same account, a read of the old
 * one, a partial read or a new account that is limited too never qualifies.
 */
export function accountChangeShowsRoom(
  provider: ServerProvider | undefined,
  stopMs: number,
  nowMs: number,
  model?: string | null,
): boolean {
  const limits = provider?.usageLimits;
  const changedMs = Date.parse(limits?.accountChangedAt ?? "");
  const fullReadMs = Date.parse(limits?.nativeAllowanceObservedAt ?? "");
  const readMs = Date.parse(limits?.checkedAt ?? "");
  return (
    limits !== undefined &&
    limits.unavailable === undefined &&
    Number.isFinite(changedMs) &&
    changedMs > stopMs &&
    Number.isFinite(fullReadMs) &&
    fullReadMs >= changedMs &&
    Number.isFinite(readMs) &&
    nowMs - readMs <= LIMIT_CHECK_INTERVAL_MS &&
    limitReadShowsRoom(provider, stopMs, nowMs, model) === "room"
  );
}

const ACCOUNT_CHANGE_MARK = ":acct:";
const LIMIT_RESUME_PREFIX = "limit-resume:";

/** The id mark of a resume sent because the account changed, before the arm's request id. */
export function accountChangeMark(changedMs: number): string {
  return `:acct:${changedMs}`;
}

/** When the account changed, read from a resume's id, or null for any other resume. */
export function accountChangeOf(commandId: string): number | null {
  const at = commandId.indexOf(ACCOUNT_CHANGE_MARK);
  if (at < 0) return null;
  // A refused id can come back as the next arm's request id, at the end of a
  // later resume's id. A mark inside it follows a second `limit-resume:` and is
  // no fresh proof of a change.
  if (commandId.slice(0, at).lastIndexOf(LIMIT_RESUME_PREFIX) !== 0) return null;
  const match = /^(\d+):/.exec(commandId.slice(at + ACCOUNT_CHANGE_MARK.length));
  return match ? Number(match[1]) : null;
}

/** How far a window's reset may sit from the stop's reported reset and still be the window that stopped it. */
export const EARLY_ROOM_RESET_MATCH_MS = 5 * 60_000;
/**
 * The most a cleared window may still read. A limit that really cleared
 * early reads near 0%; a rounded or lagging 99% from a window Claude still
 * refuses must not start a turn.
 */
export const EARLY_ROOM_MAX_USED_PERCENT = 90;

/**
 * The windows of `provider` that stop a turn on `model` and were spent after
 * `stopMs`: what a later early-room proof must see again with room, even if a
 * later read leaves one out.
 */
export function spentWindowIdsForModel(
  provider: ServerProvider | undefined,
  stopMs: number,
  nowMs: number,
  model?: string | null,
): ReadonlyArray<string> {
  return (provider?.usageLimits?.windows ?? [])
    .filter((window) => {
      const resetMs = Date.parse(window.resetsAt ?? "");
      return (
        window.usedPercent >= 100 &&
        windowAppliesToModel(window, model) &&
        Number.isFinite(resetMs) &&
        resetMs > Math.max(stopMs, nowMs)
      );
    })
    .map((window) => window.id);
}

/**
 * Whether the same subscription now has room for a stop before its reported
 * reset: a limit cleared early (a redeemed reset, a refill). The proof is a
 * valid read taken after the stop, at most LIMIT_CHECK_INTERVAL_MS old, that
 * `limitReadShowsRoom` calls "room" for the stopped model, and that still
 * shows the window that stopped it, now at most EARLY_ROOM_MAX_USED_PERCENT: one that applies to the
 * model with a reset within EARLY_ROOM_RESET_MATCH_MS of the stop's, plus
 * every window in `spentIds` (the ones this process saw spent for the stop;
 * none means no proof). A read that leaves one out, or one made after another
 * account signed in, proves nothing. Returns the read's time, or
 * null.
 */
export function earlyRoomShowsRoom(input: {
  readonly provider: ServerProvider | undefined;
  readonly stopMs: number;
  readonly resetMs: number;
  readonly nowMs: number;
  readonly model?: string | null | undefined;
  readonly spentIds?: ReadonlyArray<string> | undefined;
}): number | null {
  const { provider, stopMs, resetMs, nowMs, model } = input;
  const limits = provider?.usageLimits;
  if (!limits || limits.unavailable !== undefined || !Number.isFinite(resetMs) || resetMs <= nowMs)
    return null;
  // Only windows this process saw spent for the stop can prove it cleared. With
  // none (a restart after the limit already cleared, or a read that never showed
  // it spent) the stop waits for its reset: a sparse event read that leaves a
  // model's own weekly out must never pass for room.
  const spentIds = input.spentIds ?? [];
  if (spentIds.length === 0) return null;
  // Another account signed in since the stop is the account-change path's to
  // resume (its approval setting, pacing and complete-read proof), never this one.
  const changedMs = Date.parse(limits.accountChangedAt ?? "");
  if (Number.isFinite(changedMs) && changedMs > stopMs) return null;
  const readMs = Date.parse(limits.checkedAt);
  if (
    !Number.isFinite(readMs) ||
    readMs <= stopMs ||
    nowMs - readMs > LIMIT_CHECK_INTERVAL_MS ||
    limitReadShowsRoom(provider, stopMs, nowMs, model) !== "room"
  )
    return null;
  const applying = limits.windows.filter((window) => windowAppliesToModel(window, model));
  const stopping = applying.some((window) => {
    const at = Date.parse(window.resetsAt ?? "");
    return (
      Number.isFinite(at) &&
      Math.abs(at - resetMs) <= EARLY_ROOM_RESET_MATCH_MS &&
      window.usedPercent <= EARLY_ROOM_MAX_USED_PERCENT
    );
  });
  const seenAgain = spentIds.every((id) =>
    applying.some(
      (window) => window.id === id && window.usedPercent <= EARLY_ROOM_MAX_USED_PERCENT,
    ),
  );
  return stopping && seenAgain ? readMs : null;
}

const EARLY_ROOM_MARK = ":room:";

/** The id mark of a resume sent because the same subscription has room again, keyed on the stop. */
export function earlyRoomMark(stopMs: number): string {
  return `${EARLY_ROOM_MARK}${stopMs}`;
}

/** The stop an early-room resume was sent for, read from its id, or null for any other resume. */
export function earlyRoomOf(commandId: string): number | null {
  const at = commandId.indexOf(EARLY_ROOM_MARK);
  if (at < 0) return null;
  // Like accountChangeOf: a mark inside a refused id carried as a request id is no proof.
  if (commandId.slice(0, at).lastIndexOf(LIMIT_RESUME_PREFIX) !== 0) return null;
  const match = /^(\d+):/.exec(commandId.slice(at + EARLY_ROOM_MARK.length));
  return match ? Number(match[1]) : null;
}

const SIGN_IN_MARK = ":signin:";

/**
 * The id mark of a resume sent because the stopped instance was signed in
 * again after a stop that names no usable reset (see `signInWatch.ts`), keyed
 * on when the sign-in was seen.
 */
export function signInMark(signedInMs: number): string {
  return `${SIGN_IN_MARK}${signedInMs}`;
}

/** When the sign-in was seen, read from a resume's id, or null for any other resume. */
export function signInOf(commandId: string): number | null {
  const at = commandId.indexOf(SIGN_IN_MARK);
  if (at < 0) return null;
  // Like accountChangeOf: a mark inside a refused id carried as a request id is no proof.
  if (commandId.slice(0, at).lastIndexOf(LIMIT_RESUME_PREFIX) !== 0) return null;
  const match = /^(\d+):/.exec(commandId.slice(at + SIGN_IN_MARK.length));
  return match ? Number(match[1]) : null;
}

/** A recovery snooze may end early; a user-chosen unrelated snooze remains authoritative. */
export function recoverySnoozeBlocks(
  thread: Pick<ProjectionLimitRecoveryCandidate, "snoozedUntil" | "limitRecovery">,
  now: number,
  early: boolean,
): boolean {
  if (thread.snoozedUntil == null || DateTime.toEpochMillis(thread.snoozedUntil) <= now)
    return false;
  return !(
    early &&
    thread.limitRecovery?.snooze === true &&
    DateTime.toEpochMillis(thread.snoozedUntil) === Date.parse(thread.limitRecovery.resetAt ?? "")
  );
}

export function hasFreshLimitPermission(
  thread: Pick<
    ProjectionLimitRecoveryCandidate,
    "limitRecovery" | "providerInstanceId" | "updatedAt" | "latestRunCompletedAt"
  >,
  now: number,
): boolean {
  const observed = thread.limitRecovery?.availability;
  const armed = thread.limitRecovery?.armedAffinity;
  if (
    !thread.limitRecovery?.explicitArm ||
    !armed ||
    observed?.affinity?.quotaPoolId !== armed.quotaPoolId ||
    observed.affinity.continuationKey !== armed.continuationKey ||
    observed.affinity.instanceId !== armed.instanceId
  )
    return false;
  if (
    !observed ||
    observed.status !== "allowed" ||
    observed.affinity?.instanceId !== thread.providerInstanceId ||
    observed.threadUpdatedAt !== DateTime.formatIso(thread.updatedAt)
  )
    return false;
  const at = Date.parse(observed.checkedAt);
  return (
    Number.isFinite(at) &&
    at <= now &&
    now - at <= LIMIT_PROOF_MAX_AGE_MS &&
    thread.latestRunCompletedAt != null &&
    at > DateTime.toEpochMillis(thread.latestRunCompletedAt)
  );
}

export function updateLimitRecovery(
  previous: OrchestrationV2LimitRecovery | null | undefined,
  update: OrchestrationV2LimitRecoveryUpdate | null | undefined,
  commandId: OrchestrationV2ServerCommand["commandId"],
  policyArm = false,
  affinity?: NonNullable<OrchestrationV2LimitRecovery["armedAffinity"]>,
): OrchestrationV2LimitRecovery | null | undefined {
  if (update === undefined) return previous;
  if (update === null) return null;
  const same =
    previous?.runId === update.runId && previous.resetAt === update.resetAt ? previous : null;
  return {
    ...update,
    autoResume: update.autoResume ?? same?.autoResume ?? false,
    snooze: update.snooze ?? same?.snooze ?? false,
    checkNow: update.checkNow === true,
    ...(same?.availability && update.autoResume !== true
      ? { availability: { ...same.availability, status: "unknown" as const } }
      : {}),
    ...(update.autoResume === true
      ? affinity
        ? { armedAffinity: affinity }
        : {}
      : same?.armedAffinity
        ? { armedAffinity: same.armedAffinity }
        : {}),
    // Turning the resume off ends the person's arm with it.
    explicitArm:
      update.autoResume === true
        ? !policyArm
        : update.autoResume === false
          ? false
          : (same?.explicitArm ?? false),
    requestId: commandId,
  };
}

/**
 * The thread with a recovery choice applied, as `thread.metadata.update`
 * applies it: a snooze holds the thread until its reset, and turning the
 * recovery's own snooze off releases that hold.
 */
export function threadWithLimitRecovery<
  T extends Pick<OrchestrationV2AppThread, "limitRecovery" | "snoozedUntil" | "snoozedAt">,
>(
  thread: T,
  update: OrchestrationV2LimitRecoveryUpdate | null,
  commandId: OrchestrationV2ServerCommand["commandId"],
  now: DateTime.Utc,
  policyArm = false,
  affinity?: NonNullable<OrchestrationV2LimitRecovery["armedAffinity"]>,
): T {
  const limitRecovery = updateLimitRecovery(
    thread.limitRecovery,
    update,
    commandId,
    policyArm,
    affinity,
  );
  return {
    ...thread,
    limitRecovery,
    ...(limitRecovery?.snooze === true &&
    Date.parse(limitRecovery.resetAt ?? "") > DateTime.toEpochMillis(now)
      ? {
          snoozedUntil: DateTime.makeUnsafe(limitRecovery.resetAt!),
          // Recovery changes acknowledge the same stopped run; keep its
          // metadata timestamp from appearing as a fresh failure wake.
          snoozedAt: now,
        }
      : thread.limitRecovery?.snooze &&
          thread.snoozedUntil != null &&
          DateTime.toEpochMillis(thread.snoozedUntil) ===
            Date.parse(thread.limitRecovery.resetAt ?? "")
        ? { snoozedUntil: null, snoozedAt: null }
        : {}),
  };
}

/**
 * The choice that turns off a usage-limit stop's automatic resume once someone
 * stopped the thread, or null when no limit holds it or nothing is left to
 * turn off. It keeps the stop's run and reset, so no policy arms it again.
 */
export function limitResumeDisarm(
  thread: Pick<OrchestrationV2AppThread, "limitRecovery">,
  runs: ReadonlyArray<OrchestrationV2Run>,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
): OrchestrationV2LimitRecoveryUpdate | null {
  const run = usageLimitBlockedRun(runs, turnItems, null);
  const failure = latestRootProviderFailure(run, turnItems);
  if (run === null || failure?.class !== "usage_limit") return null;
  const resetAt = failure.resetAt ?? null;
  const recovery = thread.limitRecovery;
  // A person's own snooze stays: it only hides the thread until the reset. A stop
  // the rule armed off is still stamped as the person's, so turning the project's
  // auto-continue on later does not re-arm a run they stopped.
  return recovery?.runId === run.id &&
    recovery.resetAt === resetAt &&
    recovery.autoResume === false &&
    !String(recovery.requestId ?? "").startsWith("limit-arm:")
    ? null
    : { runId: run.id, resetAt, autoResume: false };
}

/**
 * Whether a person's Stop keeps `runId` from being continued by itself: a
 * person's Stop reached it (see `isPersonStopRequest`), and the person has not
 * armed the resume of that run since. Stop clears the resume and its explicit
 * mark (see the orchestrator's holdStoppedThread), and turning the resume off
 * clears the mark too, so a live explicit arm is one made after the Stop.
 */
export function personStopHoldsRun(
  limitRecovery: OrchestrationV2LimitRecovery | null | undefined,
  runId: string,
  interrupts: ReadonlyArray<OrchestrationV2TurnItem>,
): boolean {
  if (
    limitRecovery?.runId === runId &&
    limitRecovery.autoResume === true &&
    limitRecovery.explicitArm === true
  )
    return false;
  return interrupts.some(
    (item) =>
      item.type === "run_interrupt_request" && item.runId === runId && isPersonStopRequest(item),
  );
}

/** The orchestrator's refusal of an automatic continuation after a person's Stop. */
export const STOPPED_THREAD_REFUSAL = "This thread was stopped. Continue it to resume.";

/** Whether a dispatch failed on `STOPPED_THREAD_REFUSAL`: a Stop, not a target that cannot run. */
export function isStoppedThreadRefusal(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "cause" in error &&
    error.cause === STOPPED_THREAD_REFUSAL
  );
}

/** Compare-and-set makes a delayed account check harmless after any user/thread change. */
export function applyLimitObservation<
  T extends Pick<
    OrchestrationV2AppThread,
    | "limitRecovery"
    | "updatedAt"
    | "providerInstanceId"
    | "archivedAt"
    | "deletedAt"
    | "settledOverride"
  >,
>(
  thread: T,
  command: Extract<OrchestrationV2ServerCommand, { type: "thread.metadata.update" }>,
  now: DateTime.Utc,
): T | null {
  const check = command.limitAvailability;
  const recovery = thread.limitRecovery;
  if (
    !check ||
    !recovery ||
    recovery.runId !== check.runId ||
    recovery.requestId !== check.requestId ||
    DateTime.formatIso(thread.updatedAt) !== check.expectedUpdatedAt ||
    (thread.providerInstanceId !== check.observation.affinity?.instanceId &&
      check.observation.status === "allowed") ||
    thread.archivedAt !== null ||
    thread.deletedAt !== null ||
    thread.settledOverride === "settled"
  )
    return null;
  return {
    ...thread,
    limitRecovery: {
      ...recovery,
      checkNow: false,
      availability: { ...check.observation, threadUpdatedAt: DateTime.formatIso(now) },
    },
  };
}
