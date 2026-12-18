/**
 * `projects.threadIncrementProgressRead`: the SpecWeave increment behind each
 * listed thread of a project. Threads from another project are ignored, so a
 * caller cannot point the reader at a folder the project does not own.
 *
 * `projects.incrementsList` and `projects.threadIncrementLink` back the plan
 * card's "Link increment" picker. A link made by hand lives in Studio's own
 * database (`thread_increment_links`), never in the repository.
 *
 * In a SpecWeave project the read also lists the unplanned threads: those
 * whose turns changed files while they have no increment, no hand-made link
 * (a "none" link is "No increment needed") and no declared `specweave
 * small-fix`. Provider-native subagents are left out; their parent owns them,
 * so a child's edits count for its parent unless the run that spawned it was
 * rolled back. Threads that changed only reports, specifications or other
 * documents are listed apart, as documentation, rather than as code.
 *
 * The service also tells the reader what each thread's own turns prove
 * (`ThreadWorkEvidence`): the folders it changed files in and the increment
 * specs it wrote, from the projection's `file_change` items. That is what
 * lets a plan card follow an increment the agent planned in a folder outside
 * the project, which the claim file in the user's home cannot vouch for.
 */
import {
  ProjectWorkspaceError,
  ThreadId,
  type ProjectBoardIncrementInput,
  type ProjectBoardIncrementResult,
  type ProjectBoardInput,
  type ProjectBoardMoveInput,
  type ProjectBoardMoveResult,
  type ProjectBoardResult,
  type ProjectIncrementsListInput,
  type ProjectIncrementsListResult,
  type ThreadIncrementLinkInput,
  type ThreadIncrementLinkResult,
  type ThreadIncrementLinkTarget,
  type ThreadIncrementProgress,
  type ThreadIncrementProgressInput,
  type ThreadIncrementProgressSnapshot,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";
import { nodePath as NodePath } from "../nodePath.ts";
import {
  projectBoardLeaseKey,
  withWorkspaceLease,
  withWorkspaceLeases,
} from "../workspace/workspaceLease.ts";
import { getBoardAutoStartQueuedReasons } from "./BoardAutoStartQueuedReasons.ts";
import { canonicalRootPath, moveProjectBoardCard, readProjectBoard } from "./ProjectBoard.ts";
import { readProjectBoardIncrement } from "./ProjectBoardIncrement.ts";
import * as SpecweaveSetup from "./SpecweaveSetup.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import {
  evidencedRoots,
  specweaveState as readSpecweaveState,
  linkedIncrementRoot,
  queryProjectIncrements,
  readThreadIncrementProgress,
  threadDeclaredSmallFix,
  type ThreadIncrementSource,
  type ThreadWorkEvidence,
} from "./ThreadIncrementProgress.ts";

export class ThreadIncrementProgressService extends Context.Service<
  ThreadIncrementProgressService,
  {
    readonly read: (
      input: ThreadIncrementProgressInput,
    ) => Effect.Effect<ThreadIncrementProgressSnapshot, ProjectWorkspaceError>;
    readonly listIncrements: (
      input: ProjectIncrementsListInput,
    ) => Effect.Effect<ProjectIncrementsListResult, ProjectWorkspaceError>;
    readonly board: (
      input: ProjectBoardInput,
    ) => Effect.Effect<ProjectBoardResult, ProjectWorkspaceError>;
    readonly boardIncrement: (
      input: ProjectBoardIncrementInput,
    ) => Effect.Effect<ProjectBoardIncrementResult, ProjectWorkspaceError>;
    readonly boardMove: (
      input: ProjectBoardMoveInput,
    ) => Effect.Effect<ProjectBoardMoveResult, ProjectWorkspaceError>;
    readonly link: (
      input: ThreadIncrementLinkInput,
    ) => Effect.Effect<ThreadIncrementLinkResult, ProjectWorkspaceError>;
  }
>()("specweave-studio/project/ThreadIncrementProgressService") {}

/**
 * Every open plan card polls the same threads, so identical reads share one
 * pass over the SpecWeave folders while it runs and for this long after.
 */
const PROGRESS_READ_TTL_MS = 5_000;

interface LinkRow {
  readonly threadId: string;
  readonly incrementId: string | null;
}

/** Run states after which a thread's file changes no longer grow until its next run. */
const SETTLED_RUN = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);

/** What a thread's completed file changes touched: code, only documents, or nothing. */
type ChangeKind = "code" | "documentation" | null;

/**
 * Documents: a change to one is not a code change wherever it lives. Plain
 * `.txt` is not one, since `requirements.txt` and `CMakeLists.txt` are code.
 */
const DOCUMENT_EXTENSIONS = new Set(["md", "mdx", "markdown", "rst", "adoc"]);
/** What report and evidence folders hold besides documents: pages, data and captures. */
const REPORT_EXTENSIONS = new Set([
  ...DOCUMENT_EXTENSIONS,
  "txt",
  "html",
  "htm",
  "json",
  "jsonl",
  "csv",
  "log",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "pdf",
  "webm",
  "mp4",
  "b64",
]);
const REPORT_FOLDERS = new Set(["reports", "evidence"]);

/** File changes read per page while looking for the first code change. */
const FILE_CHANGE_PAGE = 25;

interface FileChangeRow {
  readonly ordinal: number;
  readonly itemId: string;
  readonly fileName: string | null;
  readonly paths: string | null;
}

/**
 * Whether a changed file is a report, specification or other document rather
 * than code: anything under `.specweave/`, a Markdown or similar document, or
 * a page, data file, text file or capture inside a `reports` or `evidence`
 * folder. A name that is not a path (no extension) counts as code. Pass a
 * path relative to the thread's checkout (see fileChangeKind), so a checkout
 * that itself lives under a folder named `reports` is not all documentation.
 */
export function isDocumentationPath(path: string): boolean {
  const segments = path.replaceAll("\\", "/").split("/").filter(Boolean);
  const folders = segments.slice(0, -1).map((segment) => segment.toLowerCase());
  const name = segments.at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return (
    folders.includes(".specweave") ||
    DOCUMENT_EXTENSIONS.has(extension) ||
    (REPORT_EXTENSIONS.has(extension) && folders.some((folder) => REPORT_FOLDERS.has(folder)))
  );
}

/** `path` relative to the longest of `roots` that holds it; unchanged outside them. */
function withinCheckout(path: string, roots: ReadonlyArray<string>): string {
  const normalized = path.replaceAll("\\", "/");
  for (const root of roots.toSorted((a, b) => b.length - a.length)) {
    const prefix = `${root.replaceAll("\\", "/").replace(/\/+$/u, "")}/`;
    if (normalized.startsWith(prefix)) return normalized.slice(prefix.length);
  }
  return normalized;
}

/**
 * One completed file_change item's kind from its `fileName` and the
 * `[path, oldPath]` pairs of its structured changes: documentation only when
 * every path it names is a document, judged relative to the thread's checkout
 * roots.
 */
export function fileChangeKind(
  fileName: string | null,
  paths: string | null,
  roots: ReadonlyArray<string> = [],
): Exclude<ChangeKind, null> {
  const named: string[] = fileName === null ? [] : [fileName];
  try {
    const pairs: unknown = paths === null ? [] : JSON.parse(paths);
    if (Array.isArray(pairs)) {
      for (const pair of pairs) {
        if (!Array.isArray(pair)) continue;
        for (const value of pair) if (typeof value === "string") named.push(value);
      }
    }
  } catch {
    return "code";
  }
  return named.length > 0 && named.every((path) => isDocumentationPath(withinCheckout(path, roots)))
    ? "documentation"
    : "code";
}

/**
 * A thread's first evidence scan looks at its newest file changes only, so a
 * long thread never costs a read of its whole history; later scans read what
 * arrived since.
 */
const FIRST_EVIDENCE_SCAN = 1_000;
/** File changes still in progress that a thread's trail waits for; older ones are let go. */
const PENDING_KEPT = 50;
/** A file change in one of these states may still complete. */
const IN_PROGRESS = new Set(["idle", "pending", "running", "waiting"]);
/** Threads and folders whose evidence is remembered; the oldest is dropped first. */
const EVIDENCE_KEPT = 5_000;
/** Specs remembered per thread, newest first. */
const SPECS_KEPT = 20;
/** How long a project's list of provider-native subagents is reused. */
const SUBAGENTS_TTL_MS = 60_000;
/**
 * How far back of the newest thread update a refresh of that list looks again,
 * for a subagent whose row was written a moment after its own timestamp.
 */
const SUBAGENTS_OVERLAP_MS = 5 * 60_000;

/** The paths one file_change row names: its `fileName` and every `[path, oldPath]` of its changes. */
export function fileChangePaths(fileName: string | null, paths: string | null): string[] {
  const named: string[] = fileName === null ? [] : [fileName];
  try {
    const pairs: unknown = paths === null ? [] : JSON.parse(paths);
    if (Array.isArray(pairs)) {
      for (const pair of pairs) {
        if (!Array.isArray(pair)) continue;
        for (const value of pair) if (typeof value === "string") named.push(value);
      }
    }
  } catch {
    // An unreadable change list names nothing more.
  }
  return named;
}

/**
 * `path` with forward slashes. A path that starts with `/` is a POSIX one,
 * where a backslash is part of a name and never a separator.
 */
const slashed = (path: string) => (path.startsWith("/") ? path : path.replaceAll("\\", "/"));

/** Whether `path` names an increment's `spec.md` (`…/.specweave/increments/<id>/spec.md`). */
export function isIncrementSpecPath(path: string): boolean {
  return /(?:^|\/)\.specweave\/increments\/[^/]+\/spec\.md$/u.test(slashed(path));
}

/**
 * `path` absolute, with forward slashes and a lowercase drive letter. Null
 * when it is relative, since nothing here knows the folder a provider meant it
 * from, and when it holds `..`, which may cross a link, so where it lands
 * cannot be told from the text.
 */
function absolutePath(path: string): string | null {
  const text = slashed(path);
  const drive = /^[A-Za-z]:(?=\/)/u.exec(text)?.[0] ?? "";
  if (drive === "" && !text.startsWith("/")) return null;
  const parts = text
    .slice(drive.length)
    .split("/")
    .filter((part) => part !== "" && part !== ".");
  return parts.includes("..") ? null : `${drive.toLowerCase()}/${parts.join("/")}`;
}

/**
 * Whether `path` lies inside one of `roots`, compared as text. A relative
 * path, one with `..`, and a root that is a filesystem or drive root answer
 * no. A link or another spelling of the folder answers no as well, so the
 * reader passes each root both as written and resolved.
 */
export function isInsideAny(path: string, roots: ReadonlyArray<string>): boolean {
  const target = absolutePath(path);
  if (target === null) return false;
  return roots.some((root) => {
    const base = absolutePath(root);
    return base !== null && !base.endsWith("/") && target.startsWith(`${base}/`);
  });
}

/** Sets `key` as the newest entry of a bounded memo. */
function remember<V>(memo: Map<string, V>, key: string, value: V): void {
  memo.delete(key);
  memo.set(key, value);
  if (memo.size > EVIDENCE_KEPT) memo.delete(memo.keys().next().value!);
}

const toTarget = (row: LinkRow | undefined): ThreadIncrementLinkTarget | undefined =>
  row === undefined
    ? undefined
    : row.incrementId === null
      ? { type: "none" }
      : { type: "increment", incrementId: row.incrementId };

export const make = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  // The folder reader is plain promises; its evidence lookups run back in here.
  const runEvidence = Effect.runPromiseWith(yield* Effect.context<never>());
  // Where the board writes the remote branch's copy of an increment it shows
  // (IncrementCopies.ts). Optional, so layers without the config still build.
  const boardCopiesDir = Option.match(yield* Effect.serviceOption(ServerConfig), {
    onNone: () => undefined,
    onSome: (config) => NodePath.join(config.stateDir, "board-copies"),
  });
  const specweaveSetup = Option.getOrUndefined(
    yield* Effect.serviceOption(SpecweaveSetup.SpecweaveSetup),
  );

  const projectOf = (projectId: ThreadIncrementProgressInput["projectId"]) =>
    projects
      .get(projectId)
      .pipe(
        Effect.flatMap((project) =>
          Option.isNone(project)
            ? Effect.fail(new ProjectWorkspaceError({ code: "not_found", projectId }))
            : Effect.succeed(project.value),
        ),
      );

  /**
   * The project with its folder: Plans and the Board live in an attached folder, so a
   * project with no folder is refused with a plain way forward.
   */
  const folderProjectOf = (projectId: ThreadIncrementProgressInput["projectId"]) =>
    projectOf(projectId).pipe(
      Effect.flatMap((project) =>
        project.workspaceRoot === null
          ? Effect.fail(
              new ProjectWorkspaceError({
                code: "invalid",
                projectId,
                detail:
                  "This project has no folder. Attach a folder or repository to use Plans and the Board.",
              }),
            )
          : Effect.succeed({ ...project, workspaceRoot: project.workspaceRoot }),
      ),
    );

  const threadOf = (
    projectId: ThreadIncrementProgressInput["projectId"],
    threadId: ThreadIncrementLinkInput["threadId"],
  ) =>
    projections
      .getThreadShell(threadId)
      .pipe(
        Effect.flatMap((thread) =>
          thread === null || thread.projectId !== projectId
            ? Effect.fail(new ProjectWorkspaceError({ code: "not_found", projectId }))
            : Effect.succeed(thread),
        ),
      );

  const linksFor = (projectId: string, threadIds: ReadonlyArray<string>) =>
    threadIds.length === 0
      ? Effect.succeed(new Map<string, LinkRow>())
      : sql<LinkRow>`SELECT thread_id AS "threadId", increment_id AS "incrementId" FROM thread_increment_links WHERE project_id = ${projectId} AND ${sql.in("thread_id", threadIds)}`.pipe(
          Effect.map((rows) => new Map(rows.map((row) => [row.threadId, row]))),
        );

  const asWorkspaceError =
    (projectId: ThreadIncrementProgressInput["projectId"]) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.mapError((error) =>
          Schema.is(ProjectWorkspaceError)(error)
            ? error
            : new ProjectWorkspaceError({ code: "operation_failed", projectId }),
        ),
      );

  const summariesOf = (
    projectId: ThreadIncrementProgressInput["projectId"],
    threadIds: ThreadIncrementProgressInput["threadIds"],
  ) =>
    projections.getThreadSummaries !== undefined
      ? projections.getThreadSummaries(projectId, threadIds)
      : Effect.forEach(threadIds, (threadId) => projections.getThreadShell(threadId)).pipe(
          Effect.map((shells) =>
            shells.flatMap((thread) =>
              thread === null || thread.projectId !== projectId ? [] : [thread],
            ),
          ),
        );

  // Everything the folder read depends on, so a new title, branch or link is never served stale.
  const progressReadKey = (
    workspaceRoot: string,
    sources: ReadonlyArray<ThreadIncrementSource>,
  ): string =>
    [
      workspaceRoot,
      ...sources.map((source) =>
        [
          source.threadId,
          source.title ?? "",
          source.branch ?? "",
          source.worktreePath ?? "",
          source.link === undefined ? "auto" : `link:${source.link.incrementId ?? ""}`,
          source.home ?? "",
        ].join("\u0001"),
      ),
    ].join("\u0000");
  // Keyed by everything the read depends on, so a new link or branch reads again.
  // A pending read is always shared; the TTL counts from when it settled, so a
  // slow pass is not started again by every poll that arrives while it runs.
  const progressReads = new Map<
    string,
    { settledAt: number | undefined; readonly result: Promise<ThreadIncrementProgress[]> }
  >();
  const readProgress = (workspaceRoot: string, sources: ReadonlyArray<ThreadIncrementSource>) =>
    Effect.gen(function* () {
      const clock = yield* Clock.clockWith(Effect.succeed);
      const now = clock.currentTimeMillisUnsafe();
      for (const [key, entry] of progressReads) {
        if (entry.settledAt !== undefined && now - entry.settledAt >= PROGRESS_READ_TTL_MS) {
          progressReads.delete(key);
        }
      }
      const key = progressReadKey(workspaceRoot, sources);
      const shared = progressReads.get(key);
      if (shared !== undefined) return yield* Effect.promise(() => shared.result);
      const result = readThreadIncrementProgress(workspaceRoot, sources);
      const entry: { settledAt: number | undefined; readonly result: typeof result } = {
        settledAt: undefined,
        result,
      };
      progressReads.set(key, entry);
      result.then(
        () => {
          entry.settledAt = clock.currentTimeMillisUnsafe();
        },
        () => {
          if (progressReads.get(key) === entry) progressReads.delete(key);
        },
      );
      return yield* Effect.promise(() => result);
    });

  // What a thread's file changes touched, keyed by its newest run (its last
  // turn) and that run's status, so a rollback reads again. "Code" is kept: a
  // later edit cannot undo it. "Documentation" and "nothing" are kept only once
  // that run settled and the thread has no provider-native subagent, whose
  // edits are stored under the child's own thread id and can outlive the
  // parent's run; until then a code change may still follow.
  const fileChanges = new Map<string, { readonly runKey: string; readonly kind: ChangeKind }>();

  // ── What a thread's own turns prove (ThreadWorkEvidence) ──────────────────
  // Only a completed file change counts: a failed, cancelled or interrupted
  // edit was never applied. A rolled-back run still counts, because the
  // question is whether this thread itself wrote there, not whether the edit
  // survived; the reader separately needs the increment folder to exist.
  //
  // Ordinals are per thread and never change once given. A thread is read up
  // to its newest ordinal, and a later read takes only the items after that
  // plus the few file changes that had not settled, so a poll of a quiet
  // thread costs one index seek whatever the thread's length.

  interface Trail {
    /** Every item up to this ordinal was looked at. */
    readonly through: number;
    /** File changes at or before `through` that had not settled, oldest first. */
    readonly pending: ReadonlyArray<number>;
  }

  interface EvidenceRow {
    readonly ordinal: number;
    readonly status: string;
    readonly updatedAt: string;
    readonly fileName: string | null;
    readonly paths: string | null;
  }

  /**
   * A thread's first read: its newest file changes, found through the
   * `thread_id, type` index (`+ordinal`, in the order too, keeps the planner
   * off the ordinal index, which would walk every item of a thread with few
   * file changes).
   */
  const newestFileChanges = (threadId: string, through: number, specs: boolean) =>
    sql<EvidenceRow>`
      SELECT item.ordinal AS ordinal, item.status AS status, item.updated_at AS "updatedAt",
        json_extract(item.payload_json, '$.fileName') AS "fileName",
        (
          SELECT json_group_array(json_array(
            json_extract(change.value, '$.path'),
            json_extract(change.value, '$.oldPath')
          ))
          FROM json_each(item.payload_json, '$.changes') change
        ) AS paths
      FROM orchestration_v2_projection_turn_items item
      WHERE item.thread_id = ${threadId} AND item.type = 'file_change'
        AND +item.ordinal <= ${through}
        AND +item.ordinal >= (
          SELECT MIN(ordinal) FROM (
            SELECT ordinal FROM orchestration_v2_projection_turn_items
            WHERE thread_id = ${threadId} AND type = 'file_change'
            ORDER BY +ordinal DESC LIMIT ${FIRST_EVIDENCE_SCAN}
          )
        )
        AND (
          ${specs ? 1 : 0} = 0 OR item.status <> 'completed'
          OR instr(item.payload_json, '.specweave') > 0
        )
      ORDER BY +item.ordinal
    `;

  /**
   * The file changes among the items after `after`, through the ordinal index
   * (`+type` keeps the planner on it): only what arrived since the last read.
   */
  const fileChangesBetween = (threadId: string, after: number, through: number, specs: boolean) =>
    sql<EvidenceRow>`
      SELECT item.ordinal AS ordinal, item.status AS status, item.updated_at AS "updatedAt",
        json_extract(item.payload_json, '$.fileName') AS "fileName",
        (
          SELECT json_group_array(json_array(
            json_extract(change.value, '$.path'),
            json_extract(change.value, '$.oldPath')
          ))
          FROM json_each(item.payload_json, '$.changes') change
        ) AS paths
      FROM orchestration_v2_projection_turn_items item
      WHERE item.thread_id = ${threadId}
        AND item.ordinal > ${after} AND item.ordinal <= ${through}
        AND +item.type = 'file_change'
        AND (
          ${specs ? 1 : 0} = 0 OR item.status <> 'completed'
          OR instr(item.payload_json, '.specweave') > 0
        )
      ORDER BY item.ordinal
    `;

  /** The file changes at `ordinals`: the ones an earlier read found unsettled. */
  const fileChangesAt = (threadId: string, ordinals: ReadonlyArray<number>, specs: boolean) =>
    sql<EvidenceRow>`
      SELECT item.ordinal AS ordinal, item.status AS status, item.updated_at AS "updatedAt",
        json_extract(item.payload_json, '$.fileName') AS "fileName",
        (
          SELECT json_group_array(json_array(
            json_extract(change.value, '$.path'),
            json_extract(change.value, '$.oldPath')
          ))
          FROM json_each(item.payload_json, '$.changes') change
        ) AS paths
      FROM orchestration_v2_projection_turn_items item
      WHERE item.thread_id = ${threadId} AND item.ordinal IN ${sql.in(ordinals)}
        AND +item.type = 'file_change'
        AND (
          ${specs ? 1 : 0} = 0 OR item.status <> 'completed'
          OR instr(item.payload_json, '.specweave') > 0
        )
      ORDER BY item.ordinal
    `;

  /**
   * The file changes of one thread that completed since `trail`, oldest first,
   * and the trail to read from next time. With `specs`, a completed change
   * must name `.specweave` to be returned.
   */
  const completedSince = (threadId: string, trail: Trail | undefined, specs: boolean) =>
    Effect.gen(function* () {
      const [bounds] = yield* sql<{ readonly newest: number | null }>`
        SELECT MAX(ordinal) AS newest FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${threadId}
      `;
      const newest = bounds?.newest ?? null;
      // Nothing left of the thread, or its history was purged and its ordinals
      // start over below where the trail stands: what was read is gone.
      if (newest === null) return { completed: [] as EvidenceRow[], trail: null, afresh: true };
      const known = trail !== undefined && newest < trail.through ? undefined : trail;
      const rows =
        known === undefined
          ? yield* newestFileChanges(threadId, newest, specs)
          : [
              ...(known.pending.length === 0
                ? []
                : yield* fileChangesAt(threadId, known.pending, specs)),
              ...(known.through >= newest
                ? []
                : yield* fileChangesBetween(threadId, known.through, newest, specs)),
            ];
      const pending = [
        ...new Set(rows.filter((row) => IN_PROGRESS.has(row.status)).map((row) => row.ordinal)),
      ];
      return {
        completed: rows.filter((row) => row.status === "completed"),
        trail: { through: newest, pending: pending.slice(-PENDING_KEPT) } satisfies Trail,
        afresh: known === undefined,
      };
    });

  interface WrittenSpec {
    /** When the write completed. */
    readonly at: string;
    readonly ordinal: number;
    readonly path: string;
  }
  /** Newest write first, each path once. */
  const newestSpecs = (entries: ReadonlyArray<WrittenSpec>): WrittenSpec[] => {
    const paths = new Set<string>();
    return entries
      .toSorted((left, right) => right.at.localeCompare(left.at) || right.ordinal - left.ordinal)
      .filter((entry) => !paths.has(entry.path) && paths.add(entry.path))
      .slice(0, SPECS_KEPT);
  };

  const specTrails = new Map<string, Trail & { readonly specs: ReadonlyArray<WrittenSpec> }>();

  /** The increment specs one thread finished writing, newest first. */
  const specsWrittenBy = (threadId: string) =>
    Effect.gen(function* () {
      const known = specTrails.get(threadId);
      const { completed, trail, afresh } = yield* completedSince(threadId, known, true);
      const specs = newestSpecs([
        ...(afresh ? [] : (known?.specs ?? [])),
        ...completed.flatMap((row) =>
          fileChangePaths(row.fileName, row.paths)
            .filter(isIncrementSpecPath)
            .map((path) => ({ at: row.updatedAt, ordinal: row.ordinal, path })),
        ),
      ]);
      if (trail === null) specTrails.delete(threadId);
      else remember(specTrails, threadId, { ...trail, specs });
      return specs;
    });

  // A yes is kept: a change inside a folder cannot be taken back. A no keeps
  // only how far the thread was read.
  const workTrails = new Map<string, Trail & { readonly inside: boolean }>();

  /** Whether one thread completed a file change inside one of `roots`. */
  const changedInside = (threadId: string, roots: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const key = [threadId, ...roots.toSorted()].join("\u0000");
      const known = workTrails.get(key);
      if (known?.inside === true) return true;
      const { completed, trail } = yield* completedSince(threadId, known, false);
      const inside = completed.some((row) =>
        fileChangePaths(row.fileName, row.paths).some((path) => isInsideAny(path, roots)),
      );
      if (trail === null) workTrails.delete(key);
      else remember(workTrails, key, { ...trail, inside });
      return inside;
    });

  // A provider-native subagent's edits are stored under its own thread id and
  // belong to the thread that spawned it. Lineage sits in the thread's payload,
  // which no index covers, so a project's subagents are listed once and then
  // kept up from the threads updated since (`project_id, updated_at` index).
  interface Subagents {
    readonly at: number;
    /** The newest thread update looked at. */
    readonly since: string;
    readonly byParent: ReadonlyMap<string, ReadonlyArray<string>>;
  }
  const subagents = new Map<string, Subagents>();

  /** The provider-native subagents of a project's threads, by the thread that spawned them. */
  const subagentsOf = (projectId: string) =>
    Effect.gen(function* () {
      const now = (yield* Clock.clockWith(Effect.succeed)).currentTimeMillisUnsafe();
      const known = subagents.get(projectId);
      if (known !== undefined && now - known.at < SUBAGENTS_TTL_MS) return known.byParent;
      const [bounds] = yield* sql<{ readonly newest: string | null }>`
        SELECT MAX(updated_at) AS newest FROM orchestration_v2_projection_threads
        WHERE project_id = ${projectId}
      `;
      const newest = bounds?.newest ?? null;
      if (newest === null) return known?.byParent ?? new Map<string, ReadonlyArray<string>>();
      const lastSeen = known === undefined ? Number.NaN : Date.parse(known.since);
      const from = Number.isNaN(lastSeen)
        ? ""
        : DateTime.formatIso(DateTime.makeUnsafe(lastSeen - SUBAGENTS_OVERLAP_MS));
      const rows = yield* sql<{
        readonly threadId: string;
        readonly parentThreadId: string | null;
      }>`
        SELECT thread_id AS "threadId",
          json_extract(payload_json, '$.lineage.parentThreadId') AS "parentThreadId"
        FROM orchestration_v2_projection_threads
        WHERE project_id = ${projectId} AND updated_at >= ${from}
          AND json_extract(payload_json, '$.lineage.relationshipToParent') = 'subagent'
          AND json_extract(payload_json, '$.creationSource') = 'provider'
      `;
      const byParent = new Map(
        Number.isNaN(lastSeen)
          ? []
          : [...known!.byParent].map(([parent, ids]) => [parent, [...ids]]),
      );
      for (const row of rows) {
        if (row.parentThreadId === null) continue;
        const ids = byParent.get(row.parentThreadId) ?? [];
        if (!ids.includes(row.threadId)) ids.push(row.threadId);
        byParent.set(row.parentThreadId, ids);
      }
      remember(subagents, projectId, { at: now, since: newest, byParent });
      return byParent as ReadonlyMap<string, ReadonlyArray<string>>;
    }).pipe(
      Effect.tapError((cause) => Effect.logDebug("subagent lookup failed", cause)),
      Effect.orElseSucceed(() => new Map<string, ReadonlyArray<string>>()),
    );

  /**
   * The evidence of one thread and its provider-native subagents (`children`,
   * from subagentsOf); a failed lookup proves nothing.
   */
  const evidenceOf = (threadId: string, children: ReadonlyArray<string>): ThreadWorkEvidence => ({
    workedIn: (roots) =>
      runEvidence(
        Effect.gen(function* () {
          for (const own of [threadId, ...children]) {
            if (yield* changedInside(own, roots)) return true;
          }
          return false;
        }).pipe(
          Effect.tapError((cause) => Effect.logDebug("thread work evidence lookup failed", cause)),
          Effect.orElseSucceed(() => false),
        ),
      ),
    writtenSpecs: () =>
      runEvidence(
        Effect.gen(function* () {
          // The parent's and its subagents' writes in one order, by when each completed.
          const written = yield* Effect.forEach([threadId, ...children], specsWrittenBy);
          return newestSpecs(written.flat()).map((entry) => entry.path);
        }).pipe(
          Effect.tapError((cause) => Effect.logDebug("thread work evidence lookup failed", cause)),
          Effect.orElseSucceed(() => [] as string[]),
        ),
      ),
  });

  /** One thread's own non-rolled-back file changes, newest first, until the first code change. */
  const changeKindOf = (threadId: string, roots: ReadonlyArray<string>, edits: number) =>
    Effect.gen(function* () {
      // Sort a small set of edits directly. For more pages seek in order,
      // using the type index to reject unrelated rows before reading their
      // payloads. A long thread may have thousands of tool results per edit.
      const short = edits <= 2 * FILE_CHANGE_PAGE;
      const index = short
        ? sql`INDEXED BY project_context_compaction_lookup`
        : sql`INDEXED BY orchestration_v2_projection_turn_items_thread_ordinal_idx`;
      const completed = sql`item.type = 'file_change' AND item.status = 'completed'`;
      // The first seek can cross a long tail of tool output. Once past it
      // keep advancing the cursor. Rebuilding the full set of changes on
      // each page makes document-only histories quadratic.
      const firstPage = short
        ? completed
        : sql`item.rowid IN (
            SELECT rowid FROM orchestration_v2_projection_turn_items
              INDEXED BY project_context_compaction_lookup
            WHERE thread_id = ${threadId} AND type = 'file_change' AND status = 'completed'
          )`;
      let kind: ChangeKind = null;
      let before: { readonly ordinal: number; readonly itemId: string } | null = null;
      for (;;) {
        // A progress read can visit a hundred threads and their subagents.
        // Give other requests a turn between pages.
        yield* Effect.yieldNow;
        const page: ReadonlyArray<FileChangeRow> = yield* sql<FileChangeRow>`
          SELECT item.ordinal AS ordinal, item.turn_item_id AS "itemId",
            json_extract(item.payload_json, '$.fileName') AS "fileName",
            (
              SELECT json_group_array(json_array(
                json_extract(change.value, '$.path'),
                json_extract(change.value, '$.oldPath')
              ))
              FROM json_each(item.payload_json, '$.changes') change
            ) AS paths
          FROM orchestration_v2_projection_turn_items item ${index}
          LEFT JOIN orchestration_v2_projection_runs run ON run.run_id = item.run_id
          WHERE item.thread_id = ${threadId}
            AND ${before === null ? firstPage : completed}
            AND (run.status IS NULL OR run.status <> 'rolled_back')
            AND (item.ordinal, item.turn_item_id) <
              (${before?.ordinal ?? Number.MAX_SAFE_INTEGER}, ${before?.itemId ?? ""})
          ORDER BY item.ordinal DESC, item.turn_item_id DESC
          LIMIT ${FILE_CHANGE_PAGE}
        `;
        for (const item of page) {
          if (fileChangeKind(item.fileName, item.paths, roots) === "code") return "code" as const;
          kind = "documentation";
        }
        const last: FileChangeRow | undefined = page.at(-1);
        if (last === undefined || page.length < FILE_CHANGE_PAGE) return kind;
        before = { ordinal: last.ordinal, itemId: last.itemId };
      }
    });

  /** `rootsOf` maps each thread to the checkout folders its paths are judged against. */
  const threadsThatChangedFiles = (rootsOf: ReadonlyMap<string, ReadonlyArray<string>>) =>
    Effect.gen(function* () {
      const threadIds = [...rootsOf.keys()];
      const kinds = new Map<string, Exclude<ChangeKind, null>>();
      if (threadIds.length === 0) return kinds;
      const nativeChildren = new Set(
        (yield* sql<{ readonly threadId: string }>`
          SELECT thread_id AS "threadId" FROM orchestration_v2_projection_threads
          WHERE ${sql.in("thread_id", threadIds)}
            AND json_extract(payload_json, '$.lineage.relationshipToParent') = 'subagent'
            AND json_extract(payload_json, '$.creationSource') = 'provider'
        `).map((row) => row.threadId),
      );
      const owned = threadIds.filter((threadId) => !nativeChildren.has(threadId));
      if (owned.length === 0) return kinds;
      const lastRuns = new Map(
        (yield* sql<{
          readonly threadId: string;
          readonly runId: string;
          readonly status: string;
        }>`
          SELECT run.thread_id AS "threadId", run.run_id AS "runId", run.status AS status
          FROM orchestration_v2_projection_runs run
          WHERE run.thread_id IN ${sql.in(owned)}
            AND run.ordinal = (
              SELECT MAX(latest.ordinal) FROM orchestration_v2_projection_runs latest
              WHERE latest.thread_id = run.thread_id
            )
        `).map((row) => [row.threadId, row]),
      );
      const runKeyOf = (run: { readonly runId: string; readonly status: string }) =>
        `${run.runId}\u0000${run.status}`;
      const unknown: string[] = [];
      for (const threadId of owned) {
        const run = lastRuns.get(threadId);
        // No run yet, no turn: nothing changed.
        if (run === undefined) continue;
        const cached = fileChanges.get(threadId);
        if (cached?.runKey !== runKeyOf(run)) unknown.push(threadId);
        else if (cached.kind !== null) kinds.set(threadId, cached.kind);
      }
      if (unknown.length === 0) return kinds;
      // A native subagent's edits belong to the parent run that spawned it, so
      // they are undone once every run that spawned it was rolled back.
      const children = yield* sql<{
        readonly childThreadId: string;
        readonly parentThreadId: string;
        readonly undone: number;
      }>`
        SELECT child.thread_id AS "childThreadId",
          json_extract(child.payload_json, '$.lineage.parentThreadId') AS "parentThreadId",
          (
            EXISTS (
              SELECT 1 FROM orchestration_v2_projection_subagents spawn
              WHERE spawn.child_thread_id = child.thread_id
            )
            AND NOT EXISTS (
              SELECT 1 FROM orchestration_v2_projection_subagents spawn
              LEFT JOIN orchestration_v2_projection_runs spawned ON spawned.run_id = spawn.run_id
              WHERE spawn.child_thread_id = child.thread_id
                AND (spawned.status IS NULL OR spawned.status <> 'rolled_back')
            )
          ) AS undone
        FROM orchestration_v2_projection_threads child
        WHERE json_extract(child.payload_json, '$.lineage.relationshipToParent') = 'subagent'
          AND json_extract(child.payload_json, '$.creationSource') = 'provider'
          AND json_extract(child.payload_json, '$.lineage.parentThreadId') IN ${sql.in(unknown)}
      `;
      const sourcesOf = new Map<string, string[]>(
        unknown.map((threadId) => [threadId, [threadId]]),
      );
      const withChildren = new Set<string>();
      for (const child of children) {
        withChildren.add(child.parentThreadId);
        if (!child.undone) sourcesOf.get(child.parentThreadId)?.push(child.childThreadId);
      }
      // Count changes without loading item payloads. A rolled-back run
      // reverted its edits. Runless items have no run to undo.
      const edits = new Map(
        (yield* sql<{ readonly threadId: string; readonly count: number }>`
          SELECT item.thread_id AS "threadId", COUNT(*) AS count
          FROM orchestration_v2_projection_turn_items item
            INDEXED BY project_context_compaction_lookup
          LEFT JOIN orchestration_v2_projection_runs run ON run.run_id = item.run_id
          WHERE item.type = 'file_change' AND item.status = 'completed'
            AND (run.status IS NULL OR run.status <> 'rolled_back')
            AND item.thread_id IN ${sql.in([...sourcesOf.values()].flat())}
          GROUP BY item.thread_id
        `).map((row) => [row.threadId, row.count] as const),
      );
      for (const threadId of unknown) {
        const run = lastRuns.get(threadId)!;
        let kind: ChangeKind = null;
        for (const source of sourcesOf.get(threadId)!) {
          const count = edits.get(source);
          if (count === undefined) continue;
          const own = yield* changeKindOf(source, rootsOf.get(threadId) ?? [], count);
          if (own !== null) kind = own;
          if (kind === "code") break;
        }
        if (kind !== null) kinds.set(threadId, kind);
        if (kind === "code" || (SETTLED_RUN.has(run.status) && !withChildren.has(threadId))) {
          fileChanges.set(threadId, { runKey: runKeyOf(run), kind });
        } else {
          fileChanges.delete(threadId);
        }
      }
      return kinds;
    });

  /**
   * The threads among `candidates` (no increment, no hand-made link) that
   * changed files without declaring a small fix: those that changed code, and
   * those whose changes were only documents. Best effort: a failed read lists
   * none rather than failing the progress read.
   */
  const unplannedOf = (candidates: ReadonlyMap<string, ReadonlyArray<string>>) =>
    Effect.gen(function* () {
      const kinds = yield* threadsThatChangedFiles(candidates);
      const undeclared = yield* Effect.promise(() =>
        Promise.all(
          [...kinds].map(async ([threadId, kind]) =>
            (await threadDeclaredSmallFix(threadId)) ? null : { threadId, kind },
          ),
        ),
      );
      const listed = (kind: Exclude<ChangeKind, null>) =>
        undeclared
          .flatMap((entry) => (entry !== null && entry.kind === kind ? [entry.threadId] : []))
          .toSorted()
          .map((threadId) => ThreadId.make(threadId));
      return { unplanned: listed("code"), documentation: listed("documentation") };
    }).pipe(
      Effect.tapError((cause) => Effect.logDebug("thread file change lookup failed", cause)),
      Effect.orElseSucceed(() => ({ unplanned: [] as ThreadId[], documentation: [] })),
    );

  const read = (input: ThreadIncrementProgressInput) =>
    Effect.gen(function* () {
      const project = yield* projectOf(input.projectId);
      // A project with no folder has no Board yet.
      if (project.workspaceRoot === null)
        return {
          projectId: input.projectId,
          threads: [],
          specweave: false,
          specweaveState: "off" as const,
        };
      const folder = project.workspaceRoot;
      const ids = [...new Set(input.threadIds)].toSorted();
      const links = yield* linksFor(input.projectId, ids);
      const threads = new Map(
        (yield* summariesOf(input.projectId, ids)).map((thread) => [thread.id, thread]),
      );
      const children = threads.size === 0 ? null : yield* subagentsOf(input.projectId);
      const sources: ThreadIncrementSource[] = [];
      for (const threadId of ids) {
        const thread = threads.get(threadId);
        if (thread === undefined) continue;
        const link = links.get(threadId);
        sources.push({
          threadId,
          title: thread.title,
          branch: thread.branch,
          worktreePath: thread.worktreePath,
          ...(link === undefined ? {} : { link: { incrementId: link.incrementId } }),
          evidence: evidenceOf(threadId, children?.get(threadId) ?? []),
        });
      }
      const threadsRead = sources.length === 0 ? [] : yield* readProgress(folder, sources);
      const specweaveState = yield* Effect.promise(() =>
        readSpecweaveState(folder, {
          personal: project.workspaceSettings?.kind === "personal",
        }),
      );
      const specweave = specweaveState === "on";
      if (!specweave)
        return { projectId: input.projectId, threads: threadsRead, specweave, specweaveState };
      const bound = new Set<string>(threadsRead.map((entry) => entry.threadId));
      const { unplanned, documentation } = yield* unplannedOf(
        new Map(
          sources
            .filter((source) => source.link === undefined && !bound.has(source.threadId))
            .map((source) => [
              source.threadId,
              [...(source.worktreePath === null ? [] : [source.worktreePath]), folder],
            ]),
        ),
      );
      return {
        projectId: input.projectId,
        threads: threadsRead,
        specweave,
        specweaveState,
        unplanned,
        ...(documentation.length === 0 ? {} : { documentation }),
      };
    }).pipe(asWorkspaceError(input.projectId));

  /** The folders outside the checkout rules that this thread itself plans in (evidencedRoots). */
  const workedRootsOf = (
    projectId: ThreadIncrementProgressInput["projectId"],
    workspaceRoot: string,
    thread: {
      readonly id: string;
      readonly title: string | null;
      readonly branch: string | null;
      readonly worktreePath: string | null;
    },
  ) =>
    Effect.gen(function* () {
      const children = (yield* subagentsOf(projectId)).get(thread.id) ?? [];
      return yield* Effect.promise(() =>
        evidencedRoots(workspaceRoot, {
          threadId: thread.id,
          title: thread.title,
          branch: thread.branch,
          worktreePath: thread.worktreePath,
          evidence: evidenceOf(thread.id, children),
        }).catch(() => [] as string[]),
      );
    });

  const listIncrements = (input: ProjectIncrementsListInput) =>
    Effect.gen(function* () {
      const project = yield* folderProjectOf(input.projectId);
      const thread =
        input.threadId === undefined ? null : yield* threadOf(input.projectId, input.threadId);
      // With a thread, also the increments of the folders it planned in itself.
      const worked =
        thread === null ? [] : yield* workedRootsOf(input.projectId, project.workspaceRoot, thread);
      const page = yield* Effect.promise(() =>
        queryProjectIncrements(
          project.workspaceRoot,
          thread?.worktreePath ?? null,
          {
            ...(input.query === undefined ? {} : { query: input.query }),
            ...(input.status === undefined ? {} : { status: input.status }),
            ...(input.offset === undefined ? {} : { offset: input.offset }),
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          },
          worked,
        ),
      );
      const link =
        input.threadId === undefined
          ? undefined
          : toTarget((yield* linksFor(input.projectId, [input.threadId])).get(input.threadId));
      return {
        projectId: input.projectId,
        ...page,
        ...(link === undefined ? {} : { link }),
      };
    }).pipe(asWorkspaceError(input.projectId));

  /** The project's increments as a board, read from its planning root. */
  const board = (input: ProjectBoardInput) =>
    Effect.gen(function* () {
      const project = yield* folderProjectOf(input.projectId);
      const now = yield* Clock.currentTimeMillis;
      const queuedReasons = getBoardAutoStartQueuedReasons(input.projectId);
      const result = yield* Effect.promise(() =>
        readProjectBoard(project.workspaceRoot, {
          now,
          cacheDir: boardCopiesDir,
          ...(queuedReasons === undefined ? {} : { queuedReasons }),
          ...(input.query === undefined ? {} : { query: input.query }),
          ...(input.doneLimit === undefined ? {} : { doneLimit: input.doneLimit }),
        }),
      );
      // `detail` tells the client this server also answers projects.boardIncrement.
      return { projectId: input.projectId, ...result, detail: true };
    }).pipe(asWorkspaceError(input.projectId));

  /**
   * One increment of the board in full. A name that is not an increment
   * folder, or one that leads outside the planning root, is refused; a folder
   * that is gone answers with a null increment so the view can close.
   */
  const boardIncrement = (input: ProjectBoardIncrementInput) =>
    Effect.gen(function* () {
      const project = yield* folderProjectOf(input.projectId);
      const now = yield* Clock.currentTimeMillis;
      const queuedReasons = getBoardAutoStartQueuedReasons(input.projectId);
      const increment = yield* Effect.promise(() =>
        readProjectBoardIncrement(project.workspaceRoot, {
          incrementId: input.incrementId,
          now,
          cacheDir: boardCopiesDir,
          ...(queuedReasons === undefined ? {} : { queuedReasons }),
          ...(input.includeDone === undefined ? {} : { includeDone: input.includeDone }),
        }),
      );
      if (increment === "invalid") {
        return yield* new ProjectWorkspaceError({ code: "invalid", projectId: input.projectId });
      }
      return { projectId: input.projectId, incrementId: input.incrementId, increment };
    }).pipe(asWorkspaceError(input.projectId));

  const loadActiveBusyState = (
    projectId: string,
    projectWorkspaceRoot: string,
    incrementId: string,
  ) =>
    Effect.gen(function* () {
      // Check active runs across ALL projects so a second project or worktree
      // sharing the same canonical checkout root cannot race a board move.
      const runningRows = yield* sql<{
        readonly threadId: string;
        readonly projectId: string;
        readonly worktreePath: string | null;
        readonly projectWorkspaceRoot: string | null;
        readonly linkedIncrementId: string | null;
      }>`
        SELECT DISTINCT
          t.thread_id AS "threadId",
          t.project_id AS "projectId",
          json_extract(t.payload_json, '$.worktreePath') AS "worktreePath",
          p.workspace_root AS "projectWorkspaceRoot",
          l.increment_id AS "linkedIncrementId"
        FROM orchestration_v2_projection_runs r
        JOIN orchestration_v2_projection_threads t ON t.thread_id = r.thread_id
        LEFT JOIN projection_projects p ON p.project_id = t.project_id
        LEFT JOIN thread_increment_links l ON l.thread_id = t.thread_id
        WHERE r.status IN ('preparing', 'starting', 'running', 'waiting')
      `;
      const incrementBusy = runningRows.some(
        (row) => row.projectId === projectId && row.linkedIncrementId === incrementId,
      );
      const busyRoots = new Set<string>();
      for (const row of runningRows) {
        const effectiveRoot =
          typeof row.worktreePath === "string" && row.worktreePath.trim()
            ? row.worktreePath
            : typeof row.projectWorkspaceRoot === "string" && row.projectWorkspaceRoot.trim()
              ? row.projectWorkspaceRoot
              : row.projectId === projectId
                ? projectWorkspaceRoot
                : null;
        if (typeof effectiveRoot === "string" && effectiveRoot.trim()) {
          busyRoots.add(canonicalRootPath(effectiveRoot));
        }
      }
      return { incrementBusy, busyRoots };
    });

  /** Guarded board move (`planned`, `active`, `paused`, `done`) on a local increment copy. */
  const boardMove = (input: ProjectBoardMoveInput) =>
    Effect.gen(function* () {
      const project = yield* folderProjectOf(input.projectId);
      const initialBusy = yield* loadActiveBusyState(
        input.projectId,
        project.workspaceRoot,
        input.incrementId,
      );
      if (initialBusy.incrementBusy) {
        return yield* new ProjectWorkspaceError({
          code: "invalid",
          projectId: input.projectId,
          detail:
            "An active thread is currently running on this increment. Wait for it to finish or stop it before moving the card.",
        });
      }
      const now = yield* Clock.currentTimeMillis;
      const runCli = specweaveSetup?.runCli;
      const moved = yield* Effect.promise(() =>
        moveProjectBoardCard(project.workspaceRoot, {
          incrementId: input.incrementId,
          target: input.target,
          ...(input.reason === undefined ? {} : { reason: input.reason }),
          now,
          cacheDir: boardCopiesDir,
          busyRoots: initialBusy.busyRoots,
          withCheckoutLock: (checkoutRoot, fn) => {
            const resolved = NodePath.resolve(checkoutRoot);
            const real = canonicalRootPath(checkoutRoot);
            return runEvidence(
              withWorkspaceLease(
                projectBoardLeaseKey(input.projectId),
                withWorkspaceLeases([resolved, real], Effect.promise(fn)),
              ),
            );
          },
          assertNotBusy: async (canonicalRoot) => {
            const latest = await runEvidence(
              loadActiveBusyState(input.projectId, project.workspaceRoot, input.incrementId),
            );
            if (latest.incrementBusy) {
              return "An active thread is currently running on this increment. Wait for it to finish or stop it before moving the card.";
            }
            if (latest.busyRoots.has(canonicalRoot)) {
              return "An active thread is currently running in this increment's checkout. Wait for it to finish or stop it before moving the card.";
            }
            return null;
          },
          ...(runCli === undefined
            ? {}
            : {
                runSpecweaveCli: (args, cwd) => runEvidence(runCli(cwd, args)),
              }),
        }),
      );
      if (!moved.ok) {
        return yield* new ProjectWorkspaceError({
          code: moved.code,
          projectId: input.projectId,
          detail: moved.detail,
        });
      }
      return {
        projectId: input.projectId,
        incrementId: input.incrementId,
        status: moved.status,
        column: moved.column,
      };
    }).pipe(asWorkspaceError(input.projectId));

  const link = (input: ThreadIncrementLinkInput) =>
    Effect.gen(function* () {
      const project = yield* folderProjectOf(input.projectId);
      const thread = yield* threadOf(input.projectId, input.threadId);
      if (input.link.type === "auto") {
        yield* sql`DELETE FROM thread_increment_links WHERE thread_id = ${input.threadId}`;
        return input;
      }
      const incrementId = input.link.type === "increment" ? input.link.incrementId : null;
      if (incrementId !== null) {
        // The thread's checkout, a folder it planned in itself, or another
        // checkout Git registered for its repository.
        const worked = yield* workedRootsOf(input.projectId, project.workspaceRoot, thread);
        const known = yield* Effect.promise(() =>
          linkedIncrementRoot(project.workspaceRoot, thread.worktreePath, incrementId, worked),
        );
        if (known === null) {
          return yield* new ProjectWorkspaceError({
            code: "not_found",
            projectId: input.projectId,
          });
        }
      }
      const linkedAt = DateTime.formatIso(yield* DateTime.now);
      yield* sql`INSERT INTO thread_increment_links (thread_id, project_id, increment_id, linked_at) VALUES (${input.threadId}, ${input.projectId}, ${incrementId}, ${linkedAt}) ON CONFLICT(thread_id) DO UPDATE SET project_id = excluded.project_id, increment_id = excluded.increment_id, linked_at = excluded.linked_at`;
      return input;
    }).pipe(asWorkspaceError(input.projectId));

  return ThreadIncrementProgressService.of({
    read,
    listIncrements,
    board,
    boardIncrement,
    boardMove,
    link,
  });
});

export const layer = Layer.effect(ThreadIncrementProgressService, make);
