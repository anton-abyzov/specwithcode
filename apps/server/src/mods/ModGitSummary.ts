/**
 * ModGitSummary - what a mod with `git:read` sees of this machine's projects.
 *
 * One row per project folder: the branch, how far it is ahead and behind, how
 * many files changed, and the pull requests linked to the project's threads.
 * Every field is picked by name and bounded here. The Git status and the
 * links also carry file paths, remotes, URLs, repository names, authors and
 * branch names of pull requests, and none of those may reach a mod.
 *
 * A read never leaves this machine: Git is asked local questions only, and a
 * linked pull request is described from the snapshot the app's own sync
 * saved. One the sync has not read yet is counted, not looked up.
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
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsStatusBroadcaster from "../vcs/VcsStatusBroadcaster.ts";
import { buildModUsageSummary } from "./ModUsageSummary.ts";
import { makeSharedRead } from "./SpecweaveProgress.ts";

const PULL_REQUEST_STATES = ["open", "closed", "merged"] as const;
const CHECK_STATES = ["passing", "failing", "pending"] as const;
const MAX_COUNT = 99_999;
const MAX_PULL_REQUEST_NUMBER = 99_999_999;

/** A linked pull request as the app's sync last saved it. */
export interface ModGitPullRequestInput {
  /** Host, repository and number: the same number in two repositories is two pull requests. */
  readonly key: string;
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly isDraft?: boolean | undefined;
  readonly checksState?: string | null | undefined;
}

/** The parts of a Git status the summary reads; the file list is only counted. */
export interface ModGitStatusInput {
  readonly isRepo: boolean;
  readonly refName: string | null;
  readonly aheadCount: number;
  readonly behindCount: number;
  readonly workingTree: { readonly files: { readonly length: number } };
}

export interface ModGitProjectInput {
  readonly title: string;
  /** Null when the folder could not be read; such a project is left out. */
  readonly status: ModGitStatusInput | null;
  readonly pullRequests: ReadonlyArray<ModGitPullRequestInput>;
  /** Linked pull requests the app has not read yet. */
  readonly unreadPullRequests?: number | undefined;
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

/** Open pull requests first, then the newest; each one once, and whether any were cut. */
function pullRequestRows(inputs: ReadonlyArray<ModGitPullRequestInput>) {
  const byKey = new Map<string, ModGitPullRequest>();
  for (const input of inputs) {
    const row = pullRequestRow(input);
    if (row !== null && !byKey.has(input.key)) byKey.set(input.key, row);
  }
  const rows = [...byKey.values()].toSorted(
    (a, b) => Number(b.state === "open") - Number(a.state === "open") || b.number - a.number,
  );
  return {
    rows: rows.slice(0, MOD_GIT_MAX_PULL_REQUESTS),
    cut: rows.length > MOD_GIT_MAX_PULL_REQUESTS,
  };
}

/**
 * Bounded rows for the projects that are Git repositories. A folder that is
 * not one takes no place in the list; `truncated` says that a project or a
 * pull request was left out.
 */
export function buildModGitSummary(
  projects: ReadonlyArray<ModGitProjectInput>,
  truncated = false,
): ModGitResult {
  const rows: ModGitProject[] = [];
  let cut = truncated;
  for (const project of projects) {
    const status = project.status;
    if (status === null || !status.isRepo) continue;
    if (rows.length >= MOD_GIT_MAX_PROJECTS) {
      cut = true;
      break;
    }
    const pullRequests = pullRequestRows(project.pullRequests);
    cut ||= pullRequests.cut;
    rows.push({
      project: clipModText(project.title, 80),
      branch: status.refName === null ? null : clipModText(status.refName, MOD_GIT_BRANCH_LENGTH),
      ahead: count(status.aheadCount),
      behind: count(status.behindCount),
      changedFiles: count(status.workingTree.files.length),
      pullRequests: pullRequests.rows,
      unreadPullRequests: count(project.unreadPullRequests ?? 0),
    });
  }
  return { projects: rows, truncated: cut };
}

interface ModGitProjectRow {
  readonly projectId: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly workspaceSettings?:
    | {
        readonly archived?: boolean | undefined;
        readonly kind?: string | undefined;
        readonly origin?: string | undefined;
      }
    | null
    | undefined;
}

interface ModGitThreadRow {
  readonly projectId: string;
  readonly pullRequests?:
    | ReadonlyArray<{
        readonly host: string;
        readonly repository: string;
        readonly number: number;
        readonly source: string;
        readonly snapshot: {
          readonly title: string;
          readonly state: string;
          readonly isDraft?: boolean | undefined;
          readonly checksState?: string | null | undefined;
        } | null;
      }>
    | undefined;
}

interface ModGitSources<E1, E2, E3> {
  readonly projects: Effect.Effect<ReadonlyArray<ModGitProjectRow>, E1>;
  readonly threads: Effect.Effect<ReadonlyArray<ModGitThreadRow>, E2>;
  /**
   * The status of one project folder, from local Git alone. A failure leaves
   * that project out. There is no source for a pull request: a read for a mod
   * must not reach a host.
   */
  readonly status: (cwd: string) => Effect.Effect<ModGitStatusInput, E3>;
}

/**
 * A person's own code projects. An archived project is done with, the
 * personal assistant's folder is private, and a project a check or an agent
 * made for itself is not the person's work.
 */
const eligible = (project: ModGitProjectRow) =>
  project.workspaceSettings?.archived !== true &&
  project.workspaceSettings?.kind !== "personal" &&
  project.workspaceSettings?.origin !== "automated";

const STATUS_TIMEOUT = Duration.seconds(8);
const SHARED_GIT_TTL_MS = 20_000;
/** Folders read at once, and the most a single read looks at to fill the list. */
const SCAN_BATCH = 4;
export const MAX_SCANNED_PROJECTS = 60;

/** Reads the summary. Never fails on one project: what cannot be read is left out. */
export const readModGitSummary = <E1, E2, E3>(sources: ModGitSources<E1, E2, E3>) =>
  Effect.gen(function* () {
    const candidates = (yield* sources.projects).filter(eligible);
    const threads = yield* sources.threads;
    const inputs: ModGitProjectInput[] = [];
    let repositories = 0;
    let scanned = 0;
    // Folders that are not repositories take no place, so the scan goes on
    // past them until the list is full.
    while (
      scanned < candidates.length &&
      scanned < MAX_SCANNED_PROJECTS &&
      repositories <= MOD_GIT_MAX_PROJECTS
    ) {
      const batch = candidates.slice(scanned, Math.min(scanned + SCAN_BATCH, MAX_SCANNED_PROJECTS));
      scanned += batch.length;
      const read = yield* Effect.forEach(
        batch,
        (project) =>
          sources.status(project.workspaceRoot).pipe(
            Effect.timeoutOption(STATUS_TIMEOUT),
            Effect.map(Option.getOrNull),
            Effect.orElseSucceed(() => null),
            Effect.map((status): ModGitProjectInput => {
              const links =
                status?.isRepo === true
                  ? threads
                      .filter((thread) => thread.projectId === project.projectId)
                      .flatMap((thread) => thread.pullRequests ?? [])
                      .filter((link) => link.source !== "stack-dismissed")
                  : [];
              const unread = new Set<string>();
              const pullRequests: ModGitPullRequestInput[] = [];
              for (const link of links) {
                const key = `${link.host}/${link.repository}#${link.number}`;
                if (link.snapshot === null) unread.add(key);
                else
                  pullRequests.push({
                    key,
                    number: link.number,
                    title: link.snapshot.title,
                    state: link.snapshot.state,
                    isDraft: link.snapshot.isDraft,
                    checksState: link.snapshot.checksState,
                  });
              }
              for (const known of pullRequests) unread.delete(known.key);
              return {
                title: project.title,
                status,
                pullRequests,
                unreadPullRequests: unread.size,
              };
            }),
          ),
        { concurrency: SCAN_BATCH },
      );
      for (const input of read) {
        inputs.push(input);
        if (input.status?.isRepo === true) repositories += 1;
      }
    }
    return buildModGitSummary(inputs, scanned < candidates.length);
  });

const sharedGit = makeSharedRead<ModGitResult, ModsError>(SHARED_GIT_TTL_MS);

/** `readModGitSummary` for the app's poll: every client of this server shares one read. */
const readSharedModGitSummary = <E1, E2, E3>(
  sources: ModGitSources<E1, E2, E3>,
): Effect.Effect<ModGitResult, ModsError> =>
  sharedGit(
    "git",
    readModGitSummary(sources).pipe(
      Effect.mapError((cause) => new ModsError({ detail: "Could not read Git.", cause })),
    ),
  );

/** `mods.usage` and `mods.git`, from what this machine already holds. */
export const layerRpcHandlers = WsModSummariesRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
    const projectStore = yield* ProjectStore.ProjectStoreV2;
    const threadManagement = yield* ThreadManagementService.ThreadManagementService;
    const vcsStatus = yield* VcsStatusBroadcaster.VcsStatusBroadcaster;
    const git = yield* GitVcsDriver.GitVcsDriver;
    return {
      [WS_METHODS.modsUsage]: () =>
        providerRegistry.getProviders.pipe(Effect.map(buildModUsageSummary)),
      [WS_METHODS.modsGit]: () =>
        readSharedModGitSummary({
          projects: projectStore.list(),
          threads: threadManagement
            .getShellSnapshot({ location: "active" })
            .pipe(Effect.map((snapshot) => snapshot.threads)),
          // Both are local Git: the working tree, and the branch against the
          // upstream ref as it was last fetched. Neither fetches, and neither
          // asks a host about a pull request, which the app's full status does.
          status: (cwd) =>
            Effect.all([vcsStatus.refreshLocalStatus(cwd), git.statusDetailsRemote(cwd)], {
              concurrency: 2,
            }).pipe(
              Effect.map(([local, remote]) => ({
                isRepo: local.isRepo,
                refName: local.refName,
                workingTree: local.workingTree,
                aheadCount: remote.aheadCount,
                behindCount: remote.behindCount,
              })),
            ),
        }),
    };
  }),
);
