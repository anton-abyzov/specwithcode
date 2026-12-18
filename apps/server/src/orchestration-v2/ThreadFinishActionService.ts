/**
 * What happens to a thread's branch when its work finishes (#thread-finish).
 *
 * A thread with its own worktree that finishes a turn with nothing queued gets
 * its project's `threadFinishAction`: nothing, a pull request into the
 * repository's default branch (detected from the host, then git), or that pull
 * request merged. A merge goes through the host: when it is ready now it merges,
 * otherwise the host's auto-merge waits for the required checks and branch
 * protection. Nothing is ever force-pushed. Each outcome is a notice on the
 * thread, and the pull request is linked to it.
 *
 * @module ThreadFinishActionService
 */
import { runRanAfter } from "@specweave-studio/shared/orchestrationV2ThreadError";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { visibleThreadPullRequests } from "@specweave-studio/shared/threadPullRequests";
import {
  CommandId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ProjectId,
  type PullRequestRef,
  type PullRequestSummary,
  type ThreadFinishAction,
  type ThreadId,
  type ThreadPullRequestLink,
  type VcsStatusResult,
} from "@specweave-studio/contracts";
import { makeDrainableWorker } from "@specweave-studio/shared/DrainableWorker";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as GitManager from "../git/GitManager.ts";
import * as HandoffMode from "../handoff/HandoffMode.ts";
import { createdPullRequestKey } from "../git/linkCreatedPullRequest.ts";
import { openWorktreeSetPullRequests } from "../git/worktreeSetPullRequests.ts";
import * as ThreadIncrementProgressService from "../project/ThreadIncrementProgressService.ts";
import { readWorktreeSet, worktreeSetMemberPath, type WorktreeSetMember } from "../worktreeSet.ts";
import { scrubLogSecrets } from "../pullRequest/gitHubCheckFailureLog.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServiceUpdateHold from "../serviceUpdate/ServiceUpdateHold.ts";
import * as EventSink from "./EventSink.ts";
import * as IdAllocator from "./IdAllocator.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import { GITHUB_WRITE_REFUSAL } from "../sourceControl/gitHubWriteRefusal.ts";

const UNFINISHED_RUN_STATUSES: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

/** One notice per kind and run: a later outcome of the same kind replaces it. */
export type FinishNoticeKind = "opened" | "auto-merge" | "merged" | "blocked";

const NOTICE_ORDINAL: Record<FinishNoticeKind, number> = {
  opened: 90,
  "auto-merge": 91,
  merged: 92,
  blocked: 93,
};

const NOTICE_TITLE: Record<FinishNoticeKind, string> = {
  opened: "Pull request opened",
  "auto-merge": "Auto-merge on",
  merged: "Merged",
  blocked: "Pull request blocked",
};

/** The latest run that actually started: the turn that just finished, when nothing follows it. */
export function latestStartedRun(
  runs: ReadonlyArray<OrchestrationV2Run>,
): OrchestrationV2Run | undefined {
  return runs.reduce<OrchestrationV2Run | undefined>(
    (latest, run) =>
      run.status !== "queued" &&
      run.status !== "rolled_back" &&
      (latest === undefined || runRanAfter(run, latest))
        ? run
        : latest,
    undefined,
  );
}

/** A finished thread: its last turn completed and no other turn is queued or under way. */
export function threadFinished(runs: ReadonlyArray<OrchestrationV2Run>): boolean {
  if (runs.some((run) => UNFINISHED_RUN_STATUSES.has(run.status))) return false;
  return latestStartedRun(runs)?.status === "completed";
}

/**
 * Whether the branch has something to propose: a clean worktree on the thread's
 * own branch, not the default branch, with commits the default branch lacks
 * (or a pull request already open for it).
 */
export function branchReadyForPullRequest(
  status: Pick<
    VcsStatusResult,
    | "isRepo"
    | "hasPrimaryRemote"
    | "isDefaultRef"
    | "refName"
    | "hasWorkingTreeChanges"
    | "aheadOfDefaultCount"
    | "pr"
  >,
  branch: string,
): boolean {
  if (!status.isRepo || !status.hasPrimaryRemote || status.isDefaultRef) return false;
  if (status.refName !== branch || status.hasWorkingTreeChanges) return false;
  if (status.pr?.state === "merged" || status.pr?.state === "closed") return false;
  return status.pr?.state === "open" || (status.aheadOfDefaultCount ?? 1) > 0;
}

/**
 * Whether the thread's own links say `branch` already landed: a merged or
 * closed pull request for it, in any repository (a moved repository keeps its
 * old links), and none still open. Links the user removed do not count.
 */
export function branchLanded(links: ReadonlyArray<ThreadPullRequestLink>, branch: string): boolean {
  const onBranch = visibleThreadPullRequests(links).filter(
    (link) => link.snapshot === null || link.snapshot.headBranch === branch,
  );
  return (
    onBranch.length > 0 &&
    onBranch.every((link) => link.snapshot !== null && link.snapshot.state !== "open")
  );
}

/** A failure with an unchanged checkout is retried this often, for host outages and expired sign-ins. */
export const FAILURE_RETRY_AFTER_MS = 60 * 60 * 1000;

/**
 * The checkout state a finish step saw. A failure is not retried after every
 * turn: only once it changes (another branch, a push, a new commit, a pull
 * request opened by hand) or after
 * FAILURE_RETRY_AFTER_MS, and the same failure is reported once.
 */
export function checkoutSignature(
  cwd: string,
  status: Pick<
    VcsStatusResult,
    "refName" | "hasUpstream" | "aheadCount" | "aheadOfDefaultCount"
  > & {
    readonly pr?: Pick<NonNullable<VcsStatusResult["pr"]>, "number" | "state"> | null;
  },
): string {
  return [
    cwd,
    status.refName ?? "",
    String(status.hasUpstream),
    String(status.aheadCount),
    String(status.aheadOfDefaultCount ?? ""),
    // A pull request opened or closed by hand is a new state: retry at once.
    status.pr ? `${status.pr.number}:${status.pr.state}` : "",
  ].join("\0");
}

interface ReportedFailure {
  readonly checkout: string;
  readonly detail: string;
  readonly at: number;
}

/** A failure already reported for this checkout state, inside the retry window. */
export function failureAlreadyReported(
  previous: ReportedFailure | undefined,
  checkout: string,
  now: number,
): boolean {
  return (
    previous !== undefined &&
    previous.checkout === checkout &&
    now - previous.at < FAILURE_RETRY_AFTER_MS
  );
}

/** Whether this failure text is new for the checkout state and so gets a notice. */
export function failureNoticeDue(
  previous: ReportedFailure | undefined,
  checkout: string,
  detail: string,
): boolean {
  return previous?.checkout !== checkout || previous.detail !== detail;
}

export type MergeStep =
  | { readonly type: "done"; readonly notice: FinishNoticeKind; readonly message: string }
  | { readonly type: "merge" }
  | { readonly type: "auto-merge" };

/** What to do with an open pull request the finish action should merge. */
export function mergeStep(
  summary: Pick<
    PullRequestSummary,
    "number" | "state" | "baseBranch" | "checksState" | "mergeability"
  >,
): MergeStep {
  const name = `#${summary.number}`;
  if (summary.state === "merged")
    return { type: "done", notice: "merged", message: `Merged ${name} into ${summary.baseBranch}` };
  if (summary.state !== "open")
    return {
      type: "done",
      notice: "blocked",
      message: `${name} is ${summary.state}; not merging into ${summary.baseBranch}`,
    };
  if (summary.checksState === "failing")
    return {
      type: "done",
      notice: "blocked",
      message: `Checks failed on ${name}; not merging into ${summary.baseBranch}`,
    };
  if (summary.mergeability === "conflicting")
    return {
      type: "done",
      notice: "blocked",
      message: `${name} conflicts with ${summary.baseBranch}; not merging`,
    };
  return summary.checksState !== "pending" && summary.mergeability === "mergeable"
    ? { type: "merge" }
    : { type: "auto-merge" };
}

// Plain words for a pull request the finish action could not open: what GitHub refused, as
// whom, and what the person does about it. The provider's own text stays in the details.
export interface PullRequestOpenFailureExplanation {
  /** One short sentence for the timeline row. */
  readonly cause: string;
  /** What to do, starting with a verb. */
  readonly fix: string;
}

interface Tagged {
  readonly _tag?: unknown;
  readonly cause?: unknown;
  readonly status?: unknown;
  readonly githubErrors?: unknown;
  readonly repository?: unknown;
  readonly account?: unknown;
  readonly credentialSource?: unknown;
  readonly host?: unknown;
}

const GITHUB_TAGS = new Set([
  "GitHubApiResponseError",
  "GitHubApiNotFoundError",
  "GitHubApiAuthenticationError",
  "GitHubApiRateLimitError",
  "GitHubCliMissingError",
  "GitHubNotSignedInError",
  "GitHubHostDisabledError",
  "GitHubCliUnavailableError",
  "GitHubCliAuthenticationError",
  "GitHubCliRateLimitError",
]);

/** The deepest GitHub failure in an error's `cause` chain, or null. */
function gitHubFailure(error: unknown): Tagged | null {
  let found: Tagged | null = null;
  let current: unknown = error;
  for (let depth = 0; depth < 8 && typeof current === "object" && current !== null; depth++) {
    const tagged = current as Tagged;
    if (typeof tagged._tag === "string" && GITHUB_TAGS.has(tagged._tag)) found = tagged;
    current = tagged.cause;
  }
  return found;
}

const NO_COMMITS = /no commits between/i;

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function messages(failure: Tagged): ReadonlyArray<string> {
  return Array.isArray(failure.githubErrors)
    ? failure.githubErrors.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/** Who the request went out as, for a sentence: "GitHub login abycrash", "the GH_TOKEN token". */
function sender(failure: Tagged): string {
  const account = text(failure.account);
  switch (failure.credentialSource) {
    case "settings":
      return "The GitHub token saved in Settings";
    case "env":
      return `The ${account ?? "GH_TOKEN"} token`;
    default:
      return account === undefined ? "This machine's GitHub login" : `GitHub login ${account}`;
  }
}

/** How to get a credential with the access `need` describes on `repository`. */
function credentialFix(failure: Tagged, repository: string, need: "write to" | "see"): string {
  const account = text(failure.account);
  switch (failure.credentialSource) {
    case "settings":
      return `Save a token that can ${need} ${repository} in Settings → Projects → Source Control, or remove the saved token so gh's logins are used.`;
    case "env":
      return `Set ${account ?? "GH_TOKEN"} to a token that can ${need} ${repository}, or unset it so gh's logins are used.`;
    default: {
      const grant =
        account === undefined ? "" : `, or give ${account} access to ${repository} on GitHub`;
      return `Pick a GitHub account that can ${need} ${repository} in Settings → Projects → Source Control (run \`gh auth login\` on this machine first if gh does not hold one)${grant}.`;
    }
  }
}

/** Plain cause and fix for a failure to open a pull request, or null when nothing fits. */
export function explainPullRequestOpenFailure(
  error: unknown,
): PullRequestOpenFailureExplanation | null {
  const failure = gitHubFailure(error);
  if (failure === null) return null;
  const repository = text(failure.repository) ?? "the repository";
  const host = text(failure.host) ?? "github.com";
  switch (failure._tag) {
    case "GitHubApiResponseError": {
      const said = messages(failure);
      if (said.some((message) => NO_COMMITS.test(message)))
        return {
          cause: "The branch has no commits ahead of its base branch",
          fix: "Commit the work to the branch first; with nothing to merge no pull request is needed.",
        };
      if (
        (failure.status === 403 || failure.status === 422) &&
        said.some((message) => GITHUB_WRITE_REFUSAL.test(message))
      )
        return {
          cause: `${sender(failure)} cannot write to ${repository}`,
          fix: credentialFix(failure, repository, "write to"),
        };
      return null;
    }
    case "GitHubApiNotFoundError":
      return {
        cause: `${sender(failure)} cannot see ${repository}`,
        fix: credentialFix(failure, repository, "see"),
      };
    case "GitHubApiAuthenticationError":
    case "GitHubCliAuthenticationError":
    case "GitHubNotSignedInError":
      return {
        cause: `GitHub refused this machine's sign-in for ${host}`,
        fix: `Run \`gh auth login --hostname ${host}\` on this machine, then finish the thread again.`,
      };
    case "GitHubHostDisabledError":
      return {
        cause: `GitHub host ${host} is turned off in Settings`,
        fix: "Turn it on in Settings → Projects → Source Control.",
      };
    case "GitHubCliMissingError":
    case "GitHubCliUnavailableError":
      return {
        cause: "The GitHub CLI is not installed on this machine",
        fix: "Install it and run `gh auth login`, or save a token in Settings → Projects → Source Control.",
      };
    case "GitHubApiRateLimitError":
    case "GitHubCliRateLimitError":
      return {
        cause: "GitHub's API rate limit is used up for this login",
        fix: "Nothing to do: the next finished turn after the limit resets opens it.",
      };
    default:
      return null;
  }
}

const UNRELATED_HISTORY = /^Branch (\S+) shares no commits with (\S+?),/;

/** The error's own words: a Git manager error without its `failed in <operation>` prefix. */
function errorText(error: unknown): string {
  if (typeof error !== "object" || error === null) return String(error);
  const fields = error as { _tag?: unknown; detail?: unknown; message?: unknown };
  if (fields._tag === "GitManagerError" && typeof fields.detail === "string") {
    const unrelated = UNRELATED_HISTORY.exec(fields.detail);
    return unrelated
      ? `${unrelated[1]} has no history in common with ${unrelated[2]}. Rebase it onto ${unrelated[2]}, or link this thread's pull request.`
      : fields.detail;
  }
  return "message" in fields ? String(fields.message) : String(error);
}

function errorDetail(error: unknown): string {
  // Redact complete credential shapes before truncation can remove their delimiters.
  const message = scrubLogSecrets(errorText(error));
  const line = message.split("\n").find((part) => part.trim() !== "") ?? message;
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
}

/**
 * A blocked notice: a one-line summary the timeline row shows, then the full
 * error and its Git context for the inspector and its copy action, scrubbed of
 * credential shapes.
 */
export function failureNotice(
  summary: string,
  error: unknown,
  context: { readonly branch: string; readonly worktree: string },
): string {
  const fields =
    typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
  const message = fields.message === undefined ? String(error) : String(fields.message);
  // GitHub's refusal in plain words first; the provider's own text stays below for the inspector.
  const explained = explainPullRequestOpenFailure(error);
  const lines = [
    ...(explained === null
      ? [`${summary}: ${errorDetail(error)}`]
      : [`${summary}: ${explained.cause}`, `Fix: ${explained.fix}`]),
    "",
    `Branch: ${context.branch}`,
    `Worktree: ${context.worktree}`,
  ];
  for (const [label, key] of [
    ["Operation", "operation"],
    ["Command", "command"],
    ["Exit code", "exitCode"],
    ["Reason", "reason"],
  ] as const) {
    const value = fields[key];
    if (typeof value === "string" || typeof value === "number") lines.push(`${label}: ${value}`);
  }
  const full = message.trim();
  if (explained !== null || full !== errorDetail(error)) lines.push("", full);
  return scrubLogSecrets(lines.join("\n"));
}

/** A worktree set's pull request that opened (`created`) or was already open. */
export interface WorktreeSetOutcome {
  readonly label: string;
  readonly number: number;
  readonly created: boolean;
}

/** "Opened a #1; found b #2 already open", or null when none is open. */
export function worktreeSetOpenedSummary(opened: ReadonlyArray<WorktreeSetOutcome>): string | null {
  const name = (pr: WorktreeSetOutcome) => `${pr.label} #${pr.number}`;
  const created = opened.filter((pr) => pr.created).map(name);
  const found = opened.filter((pr) => !pr.created).map(name);
  const parts = [
    ...(created.length > 0 ? [`Opened ${created.join(", ")}`] : []),
    ...(found.length > 0
      ? [`${created.length > 0 ? "found" : "Found"} ${found.join(", ")} already open`]
      : []),
  ];
  return parts.length === 0 ? null : parts.join("; ");
}

/**
 * A worktree set's failure notice. Its first paragraph, the timeline row, holds each blocked
 * repository's cause and fix once, the pull requests that did open or were found, and links
 * that could not be added. Then each blocked repository's Git context and the provider's own
 * words, without repeating its cause line.
 */
export function worktreeSetFailureNotice(
  problems: ReadonlyArray<string>,
  opened: ReadonlyArray<WorktreeSetOutcome> = [],
  linkProblems: ReadonlyArray<string> = [],
  branch?: string,
): string {
  const parsed = problems.map((problem) => {
    const [head = problem, ...rest] = problem.split("\n");
    const fix = rest[0]?.startsWith("Fix: ") === true ? rest.shift() : undefined;
    while (rest[0]?.trim() === "") rest.shift();
    const separator = head.indexOf(": ");
    const label = separator === -1 ? head : head.slice(0, separator);
    return { head, fix, label, rest };
  });
  const fixes = parsed.flatMap((entry) =>
    entry.fix === undefined
      ? []
      : [parsed.length === 1 ? entry.fix : `Fix for ${entry.label}: ${entry.fix.slice(5)}`],
  );
  const summary = worktreeSetOpenedSummary(opened);
  const first = [
    ...(parsed.length > 0
      ? [`Could not open every pull request: ${parsed.map((entry) => entry.head).join("; ")}`]
      : []),
    ...fixes,
    ...(summary === null ? [] : [`${summary}.`]),
    ...(linkProblems.length > 0
      ? [`Could not link them to each other: ${linkProblems.join("; ")}`]
      : []),
  ].join("\n");
  const blocks = parsed
    .filter((entry) => entry.rest.length > 0)
    .map((entry) => [`Repository: ${entry.label}`, ...entry.rest].join("\n"));
  return withBranchLine([first, ...blocks].join("\n\n"), branch);
}

/**
 * `message` with a closing "Branch: <branch>" line unless it already names the branch, so a
 * later pass that opens the branch's pull requests can mark it resolved.
 */
export function withBranchLine(message: string, branch: string | undefined): string {
  if (branch === undefined || `${message}\n`.includes(`\nBranch: ${branch}\n`)) return message;
  return `${message}\n\nBranch: ${branch}`;
}

/** "#N was merged" when the checkout's pull request for `branch` merged or closed, else null. */
export function landedOutcome(
  status: Pick<VcsStatusResult, "refName" | "pr">,
  branch: string,
): string | null {
  const pr = status.pr;
  if (pr === null || pr.state === "open" || status.refName !== branch || pr.headRef !== branch)
    return null;
  return `#${pr.number} was ${pr.state}`;
}

/** How a blocked notice starts once its pull requests are open; the web shows it calm. */
export const RESOLVED_NOTICE_PREFIX = "Resolved: ";

/** A blocked notice rewritten once its pull requests are open: the outcome, then what it said. */
export function resolvedNoticeMessage(outcome: string, previous: string): string {
  return `${RESOLVED_NOTICE_PREFIX}${outcome}\n\nEarlier: ${previous}`;
}

/** A blocked notice's title once its pull requests are open. */
export const RESOLVED_NOTICE_TITLE = "Pull request open";

/**
 * The thread's notices that it could not open `branch`'s pull request, not yet resolved, each
 * with its run, rewritten with `outcome`. A notice whose run is gone is left as it is.
 */
export function resolvedBlockedNotices(
  runs: ReadonlyArray<OrchestrationV2Run>,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  branch: string,
  outcome: string,
  now: DateTime.Utc,
): ReadonlyArray<{ readonly run: OrchestrationV2Run; readonly item: OrchestrationV2TurnItem }> {
  const onBranch = `\nBranch: ${branch}\n`;
  return turnItems.flatMap((item) => {
    if (item.type !== "system_notice" || !item.id.endsWith(":signal:finish-blocked")) return [];
    if (item.message.startsWith(RESOLVED_NOTICE_PREFIX)) return [];
    // Only a failure to open this branch's pull request: a merge block ("Checks failed on #N")
    // or another branch's failure has no such line and stays as it is.
    if (!`${item.message}\n`.includes(onBranch)) return [];
    const run = runs.find((entry) => entry.id === item.runId);
    if (run === undefined) return [];
    return [
      {
        run,
        item: {
          ...item,
          title: RESOLVED_NOTICE_TITLE,
          updatedAt: now,
          message: resolvedNoticeMessage(outcome, item.message),
        },
      },
    ];
  });
}

interface PendingMerge {
  readonly ref: PullRequestRef;
  readonly baseBranch: string;
}

export class ThreadFinishActionService extends Context.Service<
  ThreadFinishActionService,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly drain: Effect.Effect<void>;
  }
>()("specweave-studio/orchestration-v2/ThreadFinishActionService") {}

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const git = yield* GitManager.GitManager;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const fileSystem = yield* FileSystem.FileSystem;
  const crypto = yield* Crypto.Crypto;
  const updateHold = yield* ServiceUpdateHold.optional;
  const handoff = yield* Effect.serviceOption(HandoffMode.HandoffMode);
  const setPath = yield* Effect.serviceOption(Path.Path);
  const increments = yield* Effect.serviceOption(
    ThreadIncrementProgressService.ThreadIncrementProgressService,
  );

  // Merges handed to the host, retried until they land or are refused.
  const pending = new Map<ThreadId, PendingMerge>();
  // The last failure reported per thread, with the checkout state it saw.
  const reported = new Map<
    ThreadId,
    { readonly checkout: string; readonly detail: string; readonly at: number }
  >();

  const projectAction = (projectId: Parameters<typeof resolveProjectSettings>[1]) =>
    settingsService.getSettings.pipe(
      Effect.map((settings) => resolveProjectSettings(settings, projectId).settings),
    );

  const notice = Effect.fn("ThreadFinishActionService.notice")(function* (
    threadId: ThreadId,
    kind: FinishNoticeKind,
    message: string,
  ) {
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
    const run = latestStartedRun(runs);
    if (run === undefined) return;
    const now = yield* DateTime.now;
    const commandId = CommandId.make(
      `command:thread-finish:${kind}:${run.id}:${DateTime.toEpochMillis(now)}`,
    );
    const event: OrchestrationV2DomainEvent = {
      id: yield* ids.allocate.event({ threadId, commandId }),
      type: "turn-item.updated",
      threadId,
      runId: run.id,
      providerInstanceId: run.providerInstanceId,
      occurredAt: now,
      ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
      payload: {
        id: ids.derive.runSignalTurnItem({ runId: run.id, signal: `finish-${kind}` }),
        threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        providerThreadId: run.providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: run.ordinal * 100 + NOTICE_ORDINAL[kind],
        status: "completed",
        title: NOTICE_TITLE[kind],
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "system_notice",
        message,
      },
    };
    yield* eventSink.commitCommand({
      commandId,
      threadId,
      commandType: "thread.finish-action.notice",
      acceptedAt: now,
      events: [event],
      effects: [],
    });
  });

  /**
   * The thread's earlier blocked notices, rewritten as resolved once its pull requests are
   * open (1926): a notice is per run, so a later success never replaced it, and the warning
   * stayed in the timeline after the pull request existed.
   */
  const resolveBlockedNow = Effect.fn("ThreadFinishActionService.resolveBlocked")(function* (
    threadId: ThreadId,
    branch: string,
    outcome: string,
  ) {
    const { runs, turnItems } = yield* projections.getThreadRecords(
      threadId,
      ["runs", "turnItems"],
      { turnItemTypes: ["system_notice"] },
    );
    const now = yield* DateTime.now;
    const commandId = CommandId.make(
      `command:thread-finish:resolved:${threadId}:${DateTime.toEpochMillis(now)}`,
    );
    const events: Array<OrchestrationV2DomainEvent> = [];
    for (const { run, item } of resolvedBlockedNotices(runs, turnItems, branch, outcome, now)) {
      events.push({
        id: yield* ids.allocate.event({ threadId, commandId }),
        type: "turn-item.updated",
        threadId,
        runId: run.id,
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
        ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
        payload: item,
      });
    }
    if (events.length === 0) return;
    yield* eventSink.commitCommand({
      commandId,
      threadId,
      commandType: "thread.finish-action.notice",
      acceptedAt: now,
      events,
      effects: [],
    });
  });
  // Only the timeline's wording: a failure here never stops linking or merging the pull request.
  const resolveBlocked = (threadId: ThreadId, branch: string, outcome: string) =>
    resolveBlockedNow(threadId, branch, outcome).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.logWarning("Could not mark earlier blocked notices resolved", {
              threadId,
              cause: Cause.pretty(cause),
            }),
      ),
    );

  /**
   * Handoff mode: a copy fenced by another machine opens and merges nothing,
   * and a side effect this turn (or the turn it continues) already did is
   * reused, not repeated. Without handoff mode every action proceeds.
   */
  const sideEffect = (input: HandoffMode.SideEffectInput) =>
    Option.match(handoff, {
      onNone: () => Effect.succeed({ kind: "proceed" as const }),
      onSome: (service) => service.guardSideEffect(input),
    });

  const journal = (input: HandoffMode.SideEffectInput, result: string | null) =>
    Option.match(handoff, {
      onNone: () => Effect.void,
      onSome: (service) => service.recordSideEffect({ ...input, result }),
    });

  const latestRunId = (threadId: ThreadId) =>
    projections
      .getThreadRecords(threadId, ["runs"])
      .pipe(Effect.map(({ runs }) => latestStartedRun(runs)?.id ?? null));

  const merge = Effect.fn("ThreadFinishActionService.merge")(function* (
    threadId: ThreadId,
    target: PendingMerge,
  ) {
    const settings = yield* projectAction(target.ref.projectId);
    if (settings.threadFinishAction !== "auto_merge") {
      pending.delete(threadId);
      return;
    }
    yield* pullRequests.invalidate({ reference: target.ref });
    const summary = yield* pullRequests.summary(target.ref, { recoverTransientFailure: false });
    const step = mergeStep(summary);
    const name = `#${summary.number}`;
    const mergeMethod =
      settings.pullRequestMergeMethod === null
        ? {}
        : { mergeMethod: settings.pullRequestMergeMethod };
    if (step.type === "done") {
      pending.delete(threadId);
      yield* notice(threadId, step.notice, step.message);
      return;
    }
    const runId = yield* latestRunId(threadId);
    const effect = (suffix: string): HandoffMode.SideEffectInput | null =>
      runId === null
        ? null
        : {
            threadId,
            runId,
            kind: "pr-merge",
            target: `${target.ref.repository}#${summary.number}${suffix}`,
          };
    const mergeEffect = effect("");
    if (mergeEffect !== null) {
      const verdict = yield* sideEffect(mergeEffect);
      if (verdict.kind !== "proceed") {
        pending.delete(threadId);
        if (verdict.kind === "refuse")
          yield* notice(threadId, "blocked", `Did not merge ${name}: ${verdict.message}`);
        return;
      }
    }
    if (step.type === "merge") {
      const merged = yield* pullRequests
        .runAction({ ...target.ref, action: "merge", ...mergeMethod })
        .pipe(Effect.result);
      if (merged._tag === "Success") {
        pending.delete(threadId);
        if (mergeEffect !== null) yield* journal(mergeEffect, "merged");
        yield* notice(threadId, "merged", `Merged ${name} into ${summary.baseBranch}`);
        return;
      }
      // Branch protection can still ask for a review or a check the summary does not show.
      yield* Effect.logInfo("thread finish merge refused; handing it to auto-merge", {
        threadId,
        detail: errorDetail(merged.failure),
      });
    }
    if (pending.has(threadId)) return;
    const armed = yield* pullRequests
      .runAction({ ...target.ref, action: "enable-auto-merge", ...mergeMethod })
      .pipe(Effect.result);
    pending.set(threadId, target);
    const autoMergeEffect = effect("/auto-merge");
    if (armed._tag === "Success" && autoMergeEffect !== null)
      yield* journal(autoMergeEffect, "auto-merge");
    yield* notice(
      threadId,
      "auto-merge",
      armed._tag === "Success"
        ? `Auto-merge on for ${name}; it merges into ${summary.baseBranch} when checks pass`
        : `Waiting for checks on ${name} before merging into ${summary.baseBranch}`,
    );
  });

  /**
   * A worktree set gets one pull request per repository with commits, each
   * linked to the thread. Every description lists the others, the branch and
   * the increment; where the host can edit descriptions the earlier ones are
   * rewritten once all exist. Each merges on its own checks: auto-merge is
   * not armed for a set.
   */
  const finishSet = Effect.fn("ThreadFinishActionService.finishSet")(function* (input: {
    readonly thread: {
      readonly id: ThreadId;
      readonly projectId: ProjectId;
      readonly branch: string;
    };
    readonly folder: string;
    readonly members: ReadonlyArray<WorktreeSetMember>;
    readonly path: Path.Path;
    readonly runId: Parameters<typeof journal>[0]["runId"] | null;
  }) {
    const { thread, path } = input;
    const ready: Array<{ readonly label: string; readonly cwd: string }> = [];
    const statuses: VcsStatusResult[] = [];
    // Members whose pull request for the branch already merged or closed.
    const landed: string[] = [];
    // Members that may still owe a pull request: unreadable, or on the branch with uncommitted work.
    let unsettled = 0;
    for (const member of input.members) {
      const cwd = worktreeSetMemberPath(input.folder, member, path);
      if (
        !(yield* fileSystem.exists(path.join(cwd, ".git")).pipe(Effect.orElseSucceed(() => false)))
      )
        continue;
      yield* git.invalidateStatus(cwd);
      const status = yield* git.status({ cwd }).pipe(Effect.option);
      const label = member.id ?? (member.relativePath || path.basename(member.repository));
      if (Option.isNone(status) || !branchReadyForPullRequest(status.value, thread.branch)) {
        if (
          Option.isNone(status) ||
          (status.value.refName === thread.branch && status.value.hasWorkingTreeChanges)
        )
          unsettled += 1;
        else {
          const outcome = landedOutcome(status.value, thread.branch);
          if (outcome !== null) landed.push(`${label} ${outcome}`);
        }
        continue;
      }
      statuses.push(status.value);
      ready.push({ label, cwd });
    }
    if (ready.length === 0) {
      // Opened by hand and merged or closed since: the earlier failure no longer stands.
      if (unsettled === 0 && landed.length > 0)
        yield* resolveBlocked(thread.id, thread.branch, `${landed.join("; ")}.`);
      return;
    }
    // The same failure is reported once per checkout state of the set, as
    // the single-repository path does.
    const signatureOf = (opened: ReadonlyArray<WorktreeSetOutcome>) =>
      ready
        .map((entry, index) => {
          const status = statuses[index]!;
          const pr = opened.find((outcome) => outcome.label === entry.label);
          // A pull request this pass opened is in the next pass's status: count it now, so
          // the same remaining failure is not reported again.
          return checkoutSignature(
            entry.cwd,
            pr === undefined || status.pr !== null
              ? status
              : {
                  ...status,
                  pr: { number: pr.number, state: "open" as const },
                },
          );
        })
        .join("\n");
    const checkout = signatureOf([]);
    const startedAt = DateTime.toEpochMillis(yield* DateTime.now);
    const previous = reported.get(thread.id);
    if (failureAlreadyReported(previous, checkout, startedAt)) return;
    const incrementId = Option.isNone(increments)
      ? null
      : yield* increments.value.read({ projectId: thread.projectId, threadIds: [thread.id] }).pipe(
          Effect.map(
            (snapshot) =>
              snapshot.threads.find((entry) => entry.threadId === thread.id)?.incrementId ?? null,
          ),
          Effect.orElseSucceed(() => null),
        );
    const { opened, problems, linkProblems } = yield* openWorktreeSetPullRequests({
      branch: thread.branch,
      incrementId,
      ready,
      open: (entry, note) =>
        Effect.gen(function* (): Effect.fn.Return<
          { readonly number: number; readonly url: string; readonly created: boolean } | null,
          string
        > {
          const createEffect: HandoffMode.SideEffectInput | null =
            input.runId === null
              ? null
              : {
                  threadId: thread.id,
                  runId: input.runId,
                  kind: "pr-create",
                  target: `branch:${thread.branch}:${entry.label}`,
                };
          if (createEffect !== null) {
            const verdict = yield* sideEffect(createEffect);
            if (verdict.kind === "refuse")
              return yield* Effect.fail(`${entry.label}: ${verdict.message}`);
          }
          const uuid = yield* crypto.randomUUIDv4.pipe(Effect.orDie);
          const result = yield* git
            .runStackedAction(
              {
                actionId: `thread-finish:${uuid}`,
                cwd: entry.cwd,
                action: "create_pr",
                threadId: thread.id,
                projectId: thread.projectId,
              },
              note === undefined ? undefined : { pullRequestNote: note },
            )
            .pipe(
              Effect.mapError((error) =>
                failureNotice(entry.label, error, { branch: thread.branch, worktree: entry.cwd }),
              ),
            );
          // Only the URL names the repository: the project's identity is another one's.
          const key = createdPullRequestKey(result, undefined);
          if (key === null) return null;
          if (createEffect !== null)
            yield* journal(createEffect, `${key.host}/${key.repository}#${key.number}`);
          yield* orchestrator
            .dispatch({
              type: "thread.pull-request.link",
              commandId: CommandId.make(`server:thread-finish:link:${thread.id}:${uuid}`),
              threadId: thread.id,
              ...key,
              source: "created",
            })
            .pipe(Effect.ignore);
          return { number: key.number, url: key.url, created: result.pr.status === "created" };
        }),
      edit: (pr, rewrite) =>
        git.editPullRequestBody({ cwd: pr.cwd, number: pr.number, edit: rewrite }).pipe(
          Effect.asVoid,
          Effect.mapError((error) => errorDetail(error)),
        ),
    });
    const summary = worktreeSetOpenedSummary(opened);
    if (opened.some((pr) => pr.created))
      yield* notice(
        thread.id,
        "opened",
        [
          `${summary}; each merges on its own checks`,
          ...(linkProblems.length > 0
            ? [`Could not link them to each other: ${linkProblems.join("; ")}`]
            : []),
        ].join("\n"),
      );
    // Links nobody saw: no pull request opened now, so no "opened" notice carries them.
    const unseenLinkProblems = !opened.some((pr) => pr.created) && linkProblems.length > 0;
    if (problems.length > 0 || unseenLinkProblems) {
      const detail = [...problems, ...linkProblems].join("; ");
      const settled = signatureOf(opened);
      reported.set(thread.id, { checkout: settled, detail, at: startedAt });
      if (failureNoticeDue(previous, checkout, detail))
        yield* notice(
          thread.id,
          "blocked",
          worktreeSetFailureNotice(problems, opened, linkProblems, thread.branch),
        );
    } else {
      reported.delete(thread.id);
      if (summary !== null && unsettled === 0)
        yield* resolveBlocked(thread.id, thread.branch, `${summary}.`);
    }
  });

  const finish = Effect.fn("ThreadFinishActionService.finish")(function* (threadId: ThreadId) {
    const thread = yield* projections.getThread(threadId);
    if (thread.archivedAt !== null || thread.deletedAt !== null) return;
    // A native subagent works in its parent's checkout; the parent's finish covers it.
    if (thread.forkedFrom?.type === "node") return;
    if (thread.branch === null || thread.worktreePath === null) return;
    const action: ThreadFinishAction = (yield* projectAction(thread.projectId)).threadFinishAction;
    if (action === "leave") return;
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"]);
    if (!threadFinished(runs)) return;
    const cwd = thread.worktreePath;
    if (!(yield* fileSystem.exists(cwd).pipe(Effect.orElseSucceed(() => false)))) return;
    if (Option.isSome(setPath)) {
      const set = yield* readWorktreeSet(cwd).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, setPath.value),
      );
      if (set !== null)
        return yield* finishSet({
          thread: { id: threadId, projectId: thread.projectId, branch: thread.branch },
          folder: cwd,
          members: set.members,
          path: setPath.value,
          runId: latestStartedRun(runs)?.id ?? null,
        });
    }
    yield* git.invalidateStatus(cwd);
    const status = yield* git.status({ cwd });
    const branch = thread.branch;
    // Opened by hand and merged or closed since: the earlier failure no longer stands.
    const landed = landedOutcome(status, branch);
    if (landed !== null) yield* resolveBlocked(threadId, branch, `${landed}.`);
    // A binding left on a branch whose pull request already landed, here or before a repository move.
    if (branchLanded(thread.pullRequests ?? [], branch)) return;
    if (!branchReadyForPullRequest(status, branch)) return;
    const checkout = checkoutSignature(cwd, status);
    const startedAt = DateTime.toEpochMillis(yield* DateTime.now);
    const previous = reported.get(threadId);
    if (
      previous !== undefined &&
      previous.checkout === checkout &&
      startedAt - previous.at < FAILURE_RETRY_AFTER_MS
    )
      return;
    const project = Option.getOrUndefined(yield* projectStore.getShell(thread.projectId));
    const runId = latestStartedRun(runs)?.id ?? null;
    const createEffect: HandoffMode.SideEffectInput | null =
      runId === null ? null : { threadId, runId, kind: "pr-create", target: `branch:${branch}` };
    if (createEffect !== null) {
      const verdict = yield* sideEffect(createEffect);
      if (verdict.kind === "refuse") {
        yield* notice(
          threadId,
          "blocked",
          withBranchLine(`Did not open a pull request: ${verdict.message}`, branch),
        );
        return;
      }
    }
    const uuid = yield* crypto.randomUUIDv4;
    const result = yield* git
      .runStackedAction({
        actionId: `thread-finish:${uuid}`,
        cwd,
        action: "create_pr",
        threadId,
        projectId: thread.projectId,
      })
      .pipe(Effect.result);
    if (result._tag === "Failure") {
      const detail = errorDetail(result.failure);
      reported.set(threadId, { checkout, detail, at: startedAt });
      if (previous?.checkout === checkout && previous.detail === detail) return;
      yield* notice(
        threadId,
        "blocked",
        failureNotice("Could not open a pull request", result.failure, {
          branch,
          worktree: cwd,
        }),
      );
      return;
    }
    reported.delete(threadId);
    const key = createdPullRequestKey(result.success, project);
    if (key === null) return;
    if (createEffect !== null)
      yield* journal(createEffect, `${key.host}/${key.repository}#${key.number}`);
    yield* orchestrator
      .dispatch({
        type: "thread.pull-request.link",
        commandId: CommandId.make(`server:thread-finish:link:${threadId}:${uuid}`),
        threadId,
        ...key,
        source: "created",
      })
      .pipe(Effect.ignore);
    const baseBranch = result.success.pr.baseBranch ?? "the default branch";
    if (result.success.pr.status === "created")
      yield* notice(threadId, "opened", `Opened #${key.number} into ${baseBranch}`);
    yield* resolveBlocked(
      threadId,
      branch,
      `#${key.number} is open${result.success.pr.status === "created" ? "" : " (it already was)"}.`,
    );
    if (action !== "auto_merge") return;
    yield* merge(threadId, {
      ref: {
        projectId: thread.projectId,
        host: key.host,
        repository: key.repository,
        number: key.number,
      },
      baseBranch,
    });
  });

  const guarded = <E>(label: string, threadId: ThreadId, effect: Effect.Effect<void, E>) =>
    // Git and host calls wait while an update is held, so its helper finds the service idle.
    updateHold.awaitReleased.pipe(
      Effect.andThen(effect),
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) => Effect.logWarning(label, { threadId, cause: Cause.pretty(cause) }),
      ),
    );

  const worker = yield* makeDrainableWorker((item: { threadId: ThreadId; retry: boolean }) => {
    if (!item.retry)
      return guarded("thread finish action failed", item.threadId, finish(item.threadId));
    const target = pending.get(item.threadId);
    return target === undefined
      ? Effect.void
      : guarded("thread finish merge retry failed", item.threadId, merge(item.threadId, target));
  });

  const processEvent = (event: OrchestrationV2DomainEvent) => {
    if (event.type === "run.updated" && event.payload.status === "completed")
      return worker.enqueue({ threadId: event.threadId, retry: false });
    if (event.type === "thread.pull-request-synced" && pending.has(event.threadId))
      return worker.enqueue({ threadId: event.threadId, retry: true });
    return Effect.void;
  };

  const start: ThreadFinishActionService["Service"]["start"] = Effect.fn(
    "ThreadFinishActionService.start",
  )(function* () {
    const merges = yield* pullRequests.subscribeMerges;
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, processEvent).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Thread finish action event stream failed", { cause }),
        ),
      ),
    );
    // The host merges on its own schedule; a merge event or the next check closes the loop.
    yield* forkParked(
      Stream.runForEach(merges, (merged) =>
        Effect.forEach(
          [...pending].filter(
            ([, target]) =>
              target.ref.projectId === merged.projectId &&
              target.ref.number === merged.number &&
              target.ref.repository.toLowerCase() === merged.repository.toLowerCase(),
          ),
          ([threadId]) => worker.enqueue({ threadId, retry: true }),
          { discard: true },
        ),
      ),
    );
    yield* forkParked(
      Effect.forEach([...pending.keys()], (threadId) => worker.enqueue({ threadId, retry: true }), {
        discard: true,
      }).pipe(Effect.repeat(Schedule.spaced("2 minutes")), Effect.asVoid),
    );
  });

  return { start, drain: worker.drain } satisfies ThreadFinishActionService["Service"];
});

export const layer = Layer.effect(ThreadFinishActionService, make);
