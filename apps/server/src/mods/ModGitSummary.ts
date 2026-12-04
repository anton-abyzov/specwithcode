/**
 * ModGitSummary - what a mod with `git:read` sees of this machine's projects.
 *
 * One row per project folder: the branch, how far it is ahead and behind, how
 * many files changed, and the pull requests linked to the project's threads.
 * Every field is picked by name and bounded here. The Git status and the
 * links also carry file paths, remotes, URLs, repository names, authors and
 * branch names of pull requests, and none of those may reach a mod.
 *
 * @module ModGitSummary
 */
import {
  clipModText,
  MOD_GIT_BRANCH_LENGTH,
  MOD_GIT_MAX_PROJECTS,
  MOD_GIT_MAX_PULL_REQUESTS,
  MOD_GIT_TITLE_LENGTH,
  type ModGitProject,
  type ModGitPullRequest,
  type ModGitResult,
  ModsError,
  WS_METHODS,
  WsModSummariesRpcGroup,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as VcsStatusBroadcaster from "../vcs/VcsStatusBroadcaster.ts";
import { buildModUsageSummary } from "./ModUsageSummary.ts";
import { makeSharedRead } from "./SpecweaveProgress.ts";

const PULL_REQUEST_STATES = ["open", "closed", "merged"] as const;
const CHECK_STATES = ["passing", "failing", "pending"] as const;
const MAX_COUNT = 99_999;
const MAX_PULL_REQUEST_NUMBER = 99_999_999;

/** The parts of a pull request the summary reads, from a link's snapshot or the host. */
interface ModGitPullRequestFacts {
  readonly title: string;
  readonly state: string;
  readonly isDraft?: boolean | undefined;
  readonly checksState?: string | null | undefined;
}

interface ModGitPullRequestInput extends ModGitPullRequestFacts {
  readonly number: number;
}

/** The parts of a Git status the summary reads; the file list is only counted. */
export interface ModGitStatusInput {
  readonly isRepo: boolean;
  readonly refName: string | null;
  readonly aheadCount: number;
  readonly behindCount: number;
  readonly workingTree: { readonly files: { readonly length: number } };
  readonly pr: ModGitPullRequestInput | null;
}

export interface ModGitProjectInput {
  readonly title: string;
  /** Null when the folder could not be read; such a project is left out. */
  readonly status: ModGitStatusInput | null;
  readonly pullRequests: ReadonlyArray<ModGitPullRequestInput>;
}

const count = (value: number): number =>
  Number.isFinite(value) ? Math.min(MAX_COUNT, Math.max(0, Math.trunc(value))) : 0;

function pullRequestRow(input: ModGitPullRequestInput): ModGitPullRequest | null {
  const state = PULL_REQUEST_STATES.find((candidate) => candidate === input.state);
  const title = clipModText(input.title, MOD_GIT_TITLE_LENGTH);
  if (
    state === undefined ||
    title.length === 0 ||
    !Number.isSafeInteger(input.number) ||
    input.number < 1 ||
    input.number > MAX_PULL_REQUEST_NUMBER
  ) {
    return null;
  }
  return {
    number: input.number,
    title,
    state,
    draft: input.isDraft === true,
    checks: CHECK_STATES.find((candidate) => candidate === input.checksState) ?? null,
  };
}

/** Open pull requests first, then the newest; each number once. */
function pullRequestRows(
  inputs: ReadonlyArray<ModGitPullRequestInput>,
): ReadonlyArray<ModGitPullRequest> {
  const byNumber = new Map<number, ModGitPullRequest>();
  for (const input of inputs) {
    const row = pullRequestRow(input);
    if (row === null) continue;
    const held = byNumber.get(row.number);
    // A linked snapshot knows the checks; the branch's own lookup does not.
    if (held === undefined || (held.checks === null && row.checks !== null)) {
      byNumber.set(row.number, row);
    }
  }
  return [...byNumber.values()]
    .toSorted(
      (a, b) => Number(b.state === "open") - Number(a.state === "open") || b.number - a.number,
    )
    .slice(0, MOD_GIT_MAX_PULL_REQUESTS);
}

/** Bounded rows for the projects that are Git repositories. */
export function buildModGitSummary(
  projects: ReadonlyArray<ModGitProjectInput>,
  truncated = false,
): ModGitResult {
  const rows: ModGitProject[] = [];
  for (const project of projects.slice(0, MOD_GIT_MAX_PROJECTS)) {
    const status = project.status;
    if (status === null || !status.isRepo) continue;
    rows.push({
      project: clipModText(project.title, 80),
      branch: status.refName === null ? null : clipModText(status.refName, MOD_GIT_BRANCH_LENGTH),
      ahead: count(status.aheadCount),
      behind: count(status.behindCount),
      changedFiles: count(status.workingTree.files.length),
      pullRequests: pullRequestRows([
        ...project.pullRequests,
        ...(status.pr === null ? [] : [status.pr]),
      ]),
    });
  }
  return { projects: rows, truncated: truncated || projects.length > MOD_GIT_MAX_PROJECTS };
}

interface ModGitProjectRow<P extends string> {
  readonly projectId: P;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly workspaceSettings?: { readonly archived?: boolean | undefined } | null | undefined;
}

interface ModGitThreadRow {
  readonly projectId: string;
  readonly pullRequests?:
    | ReadonlyArray<{
        readonly host: string;
        readonly repository: string;
        readonly number: number;
        readonly source: string;
        readonly snapshot: ModGitPullRequestFacts | null;
      }>
    | undefined;
}

interface ModGitSources<P extends string, E1, E2, E3, E4> {
  readonly projects: Effect.Effect<ReadonlyArray<ModGitProjectRow<P>>, E1>;
  readonly threads: Effect.Effect<ReadonlyArray<ModGitThreadRow>, E2>;
  /** The status of one project folder; a failure leaves that project out. */
  readonly status: (cwd: string) => Effect.Effect<ModGitStatusInput, E3>;
  /** The host's summary of a linked pull request no sync has described yet. */
  readonly pullRequest: (ref: {
    readonly projectId: P;
    readonly host: string;
    readonly repository: string;
    readonly number: number;
  }) => Effect.Effect<ModGitPullRequestFacts, E4>;
}

/** Only the fields the summary reads, so nothing else of a snapshot travels on. */
const pick = (number: number, from: ModGitPullRequestFacts): ModGitPullRequestInput => ({
  number,
  title: from.title,
  state: from.state,
  isDraft: from.isDraft,
  checksState: from.checksState,
});

const STATUS_TIMEOUT = Duration.seconds(8);
const PULL_REQUEST_TIMEOUT = Duration.seconds(5);
/** Links without a snapshot looked up on the host per read; the rest wait for the sync. */
const MAX_HOST_LOOKUPS = 4;
const SHARED_GIT_TTL_MS = 20_000;
/** How long a link the host could not describe is left alone before it is asked about again. */
const LOOKUP_RETRY_MS = 10 * 60_000;

/** Reads the summary. Never fails on one project: what cannot be read is left out. */
export const readModGitSummary = <P extends string, E1, E2, E3, E4>(
  sources: ModGitSources<P, E1, E2, E3, E4>,
  /** When each link that could not be described may be asked about again. */
  retryAt: Map<string, number> = new Map(),
) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const live = (yield* sources.projects).filter(
      (project) => project.workspaceSettings?.archived !== true,
    );
    const projects = live.slice(0, MOD_GIT_MAX_PROJECTS);
    const threads = yield* sources.threads;
    let lookups = 0;
    const inputs = yield* Effect.forEach(
      projects,
      (project) =>
        Effect.gen(function* () {
          const status = yield* sources.status(project.workspaceRoot).pipe(
            Effect.timeoutOption(STATUS_TIMEOUT),
            Effect.map(Option.getOrNull),
            Effect.orElseSucceed(() => null),
          );
          const pullRequests: ModGitPullRequestInput[] = [];
          if (status?.isRepo === true) {
            const links = threads
              .filter((thread) => thread.projectId === project.projectId)
              .flatMap((thread) => thread.pullRequests ?? [])
              .filter((link) => link.source !== "stack-dismissed");
            for (const link of links) {
              if (link.snapshot !== null) {
                pullRequests.push(pick(link.number, link.snapshot));
                continue;
              }
              const key = `${link.host}/${link.repository}#${link.number}`;
              if (lookups >= MAX_HOST_LOOKUPS || (retryAt.get(key) ?? 0) > now) continue;
              lookups += 1;
              const read = yield* sources
                .pullRequest({
                  projectId: project.projectId,
                  host: link.host,
                  repository: link.repository,
                  number: link.number,
                })
                .pipe(
                  Effect.timeoutOption(PULL_REQUEST_TIMEOUT),
                  Effect.map(Option.getOrNull),
                  Effect.orElseSucceed(() => null),
                );
              if (read === null) retryAt.set(key, now + LOOKUP_RETRY_MS);
              else pullRequests.push(pick(link.number, read));
            }
          }
          return { title: project.title, status, pullRequests };
        }),
      { concurrency: 4 },
    );
    return buildModGitSummary(inputs, live.length > MOD_GIT_MAX_PROJECTS);
  });

const sharedGit = makeSharedRead<ModGitResult, ModsError>(SHARED_GIT_TTL_MS);
const sharedRetryAt = new Map<string, number>();

/** `readModGitSummary` for the app's poll: every client of this server shares one read. */
const readSharedModGitSummary = <P extends string, E1, E2, E3, E4>(
  sources: ModGitSources<P, E1, E2, E3, E4>,
): Effect.Effect<ModGitResult, ModsError> =>
  sharedGit(
    "git",
    readModGitSummary(sources, sharedRetryAt).pipe(
      Effect.mapError((cause) => new ModsError({ detail: "Could not read Git.", cause })),
    ),
  );

/** `mods.usage` and `mods.git`, from what this server already holds. */
export const layerRpcHandlers = WsModSummariesRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
    const projectStore = yield* ProjectStore.ProjectStoreV2;
    const threadManagement = yield* ThreadManagementService.ThreadManagementService;
    const vcsStatus = yield* VcsStatusBroadcaster.VcsStatusBroadcaster;
    const pullRequests = yield* PullRequestService.PullRequestService;
    return {
      [WS_METHODS.modsUsage]: () =>
        providerRegistry.getProviders.pipe(Effect.map(buildModUsageSummary)),
      [WS_METHODS.modsGit]: () =>
        readSharedModGitSummary({
          projects: projectStore.list(),
          threads: threadManagement
            .getShellSnapshot({ location: "active" })
            .pipe(Effect.map((snapshot) => snapshot.threads)),
          // A local re-read costs no network; ahead, behind and the branch's
          // pull request stay as the status service last read them.
          status: (cwd) =>
            vcsStatus
              .refreshLocalStatus(cwd)
              .pipe(Effect.ignore, Effect.andThen(vcsStatus.getStatus({ cwd }))),
          pullRequest: (ref) => pullRequests.summary(ref),
        }),
    };
  }),
);
