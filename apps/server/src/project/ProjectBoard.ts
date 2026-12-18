// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Plain promises over the project's SpecWeave folder, like ThreadIncrementProgress.
/**
 * The project's increments as a board (`projects.board`): one card per
 * increment, in the column its files put it in.
 *
 * Each increment is read from its newest copy: the project folder (the
 * planning root), a linked worktree of its repository, or the remote's
 * default branch as last fetched (IncrementCopies.ts holds the rule and the
 * cost). A card built from another copy than the project folder's says so in
 * `source`.
 *
 * No CLI and no network; Git runs only when the remote branch's commit
 * changes. Folder names come from one readdir per checkout.
 * Each `metadata.json` is parsed once until its mtime or size changes. The
 * spec and ledger are read only for increments that are still open and for
 * the Done cards actually returned, and folded once until one of them changes
 * or a running two-hour lease ends, so a board of a thousand closed increments costs one stat each.
 * A card lists the increment's recorded reviews (incrementReview): one stat for
 * an increment without `reports/`, two for one whose review folders hold none,
 * and the review files read again only when one of them changes.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import {
  PROJECT_BOARD_CARD_BLOCKERS,
  PROJECT_BOARD_DONE_DEFAULT,
  PROJECT_BOARD_DONE_MAX,
  PROJECT_BOARD_PULL_REQUESTS,
  type ProjectBoardBlocker,
  type ProjectBoardCard,
  type ProjectBoardColumn,
  type ProjectBoardColumnReason,
  type ProjectBoardMoveTarget,
  type ProjectBoardResult,
} from "@specweave-studio/contracts";
import {
  boardWorkKind,
  classifyBoardCardKind,
  classifyBoardWaitState,
  incrementShelf,
  isIncrementExecutionAuthorized,
  isIncrementReadyToPost,
  isParkedIncrementStatus,
  normalizePublishState,
  specHasPlaceholders,
} from "@specweave-studio/shared/specweaveIncrement";

import {
  foldSpecweaveLedger,
  parseSpecweaveSpec,
  type SpecweaveTaskHolder,
} from "../mods/SpecweaveProgress.ts";
import { nodePath as NodePath } from "../nodePath.ts";
import { shippedReview } from "../review/reviewRounds.ts";
import { boardReviewHeads } from "../review/reviewBranch.ts";
import {
  ledgerAuthorFamily,
  readIncrementReviews,
  readIncrementReviewPolicy,
} from "../review/incrementReview.ts";
import {
  boardStatus,
  chooseCopy,
  copyIds,
  copyMetaOf,
  copyRoot,
  inBatches,
  openBoardCopies,
  prepareRemoteCopies,
  readCopyMeta,
  type BoardCopies,
  type BoardCopyOptions,
  type CopyMeta,
  type IncrementCopy,
} from "./IncrementCopies.ts";
import { compareNumbered, incrementRootFor, readBounded } from "./ThreadIncrementProgress.ts";
import { INCREMENTS_DIR } from "./ThreadReports.ts";

const SPEC_BYTES = 262_144;
const LEDGER_BYTES = 1_048_576;
const METADATA_BYTES = 524_288;
const CACHE_ENTRIES = 20_000;
const CLOSED_TASK_STATES = new Set(["done", "skipped"]);
const TASK_WORK_EVENTS = new Set(["claim", "done", "skip", "block", "release"]);
/** The folder names incrementIds lists, so a single read answers for the same set. */
const INCREMENT_FOLDER = /^\d{4,}[A-Z]?-[a-z0-9]+(?:-[a-z0-9]+)*$/i;
const PULL_REQUEST = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/gu;

interface Detail {
  readonly total: number;
  /** Done or skipped. */
  readonly done: number;
  /** Done only: a skip is not evidence that work started. */
  readonly finished: number;
  /** Claimed inside the two-hour lease. */
  readonly active: number;
  readonly blockedTasks: number;
  /** The first blocked tasks in spec order. */
  readonly blockers: ReadonlyArray<ProjectBoardBlocker>;
  readonly pullRequests: ReadonlyArray<string>;
  readonly hasSpec: boolean;
  readonly hasPlaceholders: boolean;
  /**
   * The ledger's last event, which is newer than metadata.json while work
   * runs. Not the file's time: a checkout stamps every file as new.
   */
  readonly ledgerAt: string | null;
  /** True when the ledger has any task work event (or could not be read). */
  readonly hasTaskEvents: boolean;
  /** The family that did most of the work by the ledger, for reviews that name no author. */
  readonly authorFamily: string | null;
  /**
   * When the first running lease ends, in epoch milliseconds. A claim turns
   * stale and a block loses its owner then without any file changing, so the
   * cached fold is only good until that moment.
   */
  readonly leaseEndsAt: number | null;
}

/** Parsed files by path, valid while the signature (mtime and size of what they read) holds. */
const detailCache = new Map<string, { signature: string; value: Detail }>();

function remember<V>(
  cache: Map<string, { signature: string; value: V }>,
  key: string,
  signature: string,
  value: V,
): V {
  cache.delete(key);
  cache.set(key, { signature, value });
  if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
  return value;
}

async function signatureOf(file: string): Promise<{ signature: string; mtimeMs: number | null }> {
  const stat = await NodeFSP.stat(file).catch(() => null);
  return stat === null
    ? { signature: "-", mtimeMs: null }
    : { signature: `${stat.mtimeMs}:${stat.size}`, mtimeMs: stat.mtimeMs };
}

/** The time of the last ledger line that carries one, as an ISO time. */
export function ledgerLastAt(ledger: string): string | null {
  let end = ledger.length;
  for (let scanned = 0; end > 0 && scanned < 20; scanned += 1) {
    const start = ledger.lastIndexOf("\n", end - 1);
    const line = ledger.slice(start + 1, end).trim();
    end = start;
    if (line === "") {
      scanned -= 1;
      continue;
    }
    try {
      const at = (JSON.parse(line) as { at?: unknown } | null)?.at;
      const time = typeof at === "string" ? Date.parse(at) : Number.NaN;
      if (!Number.isNaN(time)) return new Date(time).toISOString();
    } catch {
      // A torn or foreign line: the one before it may still tell.
    }
  }
  return null;
}

/** True when a ledger records any task work event (claim, done, skip, block, release). */
export function ledgerHasTaskEvents(ledger: string): boolean {
  for (const raw of ledger.split("\n")) {
    const line = raw.trim();
    if (line === "") continue;
    try {
      const parsed = JSON.parse(line) as { t?: unknown; e?: unknown } | null;
      if (
        parsed !== null &&
        typeof parsed.t === "string" &&
        parsed.t !== "*" &&
        typeof parsed.e === "string" &&
        TASK_WORK_EVENTS.has(parsed.e)
      ) {
        return true;
      }
    } catch {
      // Ignore malformed lines, matching ledgerLastAt.
    }
  }
  return false;
}

/** GitHub pull requests a ledger names, the last mentioned first, each once. */
export function ledgerPullRequests(ledger: string): string[] {
  const seen = new Set<string>();
  for (const match of ledger.match(PULL_REQUEST) ?? []) {
    seen.delete(match);
    seen.add(match);
  }
  return [...seen].toReversed().slice(0, PROJECT_BOARD_PULL_REQUESTS);
}

async function readDetail(root: string, folder: string, now: number): Promise<Detail> {
  const specPath = NodePath.join(folder, "spec.md");
  const tasksPath = NodePath.join(folder, "tasks.md");
  const ledgerPath = NodePath.join(folder, "ledger.jsonl");
  const [spec, tasks, ledger] = await Promise.all([
    signatureOf(specPath),
    signatureOf(tasksPath),
    signatureOf(ledgerPath),
  ]);
  const signature = `${spec.signature}|${tasks.signature}|${ledger.signature}`;
  const cached = detailCache.get(folder);
  // The fold calls a lease running up to and including its end, so the entry holds until then.
  if (
    cached?.signature === signature &&
    (cached.value.leaseEndsAt === null || now <= cached.value.leaseEndsAt)
  ) {
    return cached.value;
  }
  const [specText, tasksText, ledgerText] = await Promise.all([
    spec.mtimeMs === null ? null : readBounded(root, specPath, SPEC_BYTES),
    tasks.mtimeMs === null ? null : readBounded(root, tasksPath, SPEC_BYTES),
    ledger.mtimeMs === null ? "" : readBounded(root, ledgerPath, LEDGER_BYTES),
  ]);
  // Like SpecWeave's tasksFileFor: a legacy tasks.md, when present, holds the tasks.
  const source =
    tasksText !== null
      ? parseSpecweaveSpec(tasksText).tasks
      : specText !== null
        ? parseSpecweaveSpec(specText).tasks
        : [];
  // A ledger that exists but cannot be read must not fold as "nothing done".
  const fold =
    ledgerText === null || source.length === 0
      ? null
      : foldSpecweaveLedger(source, ledgerText, now);
  const folded = (fold?.tasks ?? []).filter((task) =>
    source.some((planned) => planned.id === task.id),
  );
  const holders: ReadonlyMap<string, SpecweaveTaskHolder> = fold?.holders ?? new Map();
  const blocked = folded.filter((task) => task.status === "blocked");
  let leaseEndsAt: number | null = null;
  for (const holder of holders.values()) {
    if (holder.leased && (leaseEndsAt === null || holder.leaseEndsAt < leaseEndsAt)) {
      leaseEndsAt = holder.leaseEndsAt;
    }
  }
  return remember(detailCache, folder, signature, {
    total: source.length,
    done: folded.filter((task) => CLOSED_TASK_STATES.has(task.status)).length,
    finished: folded.filter((task) => task.status === "done").length,
    active: folded.filter((task) => task.status === "claimed").length,
    blockedTasks: blocked.length,
    blockers: blocked.slice(0, PROJECT_BOARD_CARD_BLOCKERS).map((task) => {
      const holder = holders.get(task.id);
      return {
        taskId: task.id,
        title: task.title,
        note: task.note,
        by: holder?.owner ?? null,
        at: holder?.at ?? task.changedAt ?? null,
        leased: holder?.leased ?? false,
      } satisfies ProjectBoardBlocker;
    }),
    pullRequests: ledgerText === null ? [] : ledgerPullRequests(ledgerText),
    hasSpec: specText !== null,
    hasPlaceholders: specHasPlaceholders(specText),
    ledgerAt: ledgerText === null ? null : ledgerLastAt(ledgerText),
    hasTaskEvents: ledgerText === null ? true : ledgerHasTaskEvents(ledgerText),
    authorFamily: ledgerAuthorFamily(ledgerText),
    leaseEndsAt,
  });
}

export { boardStatus, type BoardStatus } from "./IncrementCopies.ts";

/** What the ledger shows for an increment: tasks done (not skipped, and no longer read for placement), blocked, and claimed inside the lease. */
export interface BoardEvidence {
  readonly finished: number;
  readonly blocked: number;
  readonly active: number;
}

/**
 * The column an increment sits in and why. The status file wins when it says
 * where the work is; when it still says planned, the ledger does while work
 * is live (a claim inside its lease, a blocked task), because agents can
 * start tasks before a status is recorded. Explicit parking keeps an
 * increment out of Active and In review; `incrementShelf` then says whether
 * it is listed under Planned, Parked or Needs fix.
 */
export function boardPlacement(
  status: string,
  tasks: { readonly total: number; readonly done: number },
  evidence?: BoardEvidence,
): { column: ProjectBoardColumn; reason: ProjectBoardColumnReason } {
  const meaning = boardStatus(status);
  // A dropped increment is off the board; read alone it shows as closed.
  if (meaning === "completed" || meaning === "dropped") return { column: "done", reason: "status" };
  if (isParkedIncrementStatus(status)) return { column: "planned", reason: "status" };
  if (meaning === "review") return { column: "review", reason: "status" };
  if (tasks.total > 0 && tasks.done === tasks.total) return { column: "review", reason: "tasks" };
  if (meaning === "active") return { column: "active", reason: "status" };
  // Live work only: finished tasks alone are history, and must not bring an
  // increment nobody holds back into Active.
  if (evidence !== undefined && (evidence.blocked > 0 || evidence.active > 0)) {
    return { column: "active", reason: "ledger" };
  }
  return { column: "planned", reason: "status" };
}

/** The column an increment sits in, from its metadata status, task counts and ledger evidence. */
export function boardColumn(
  status: string,
  tasks: { readonly total: number; readonly done: number },
  evidence?: BoardEvidence,
): ProjectBoardColumn {
  return boardPlacement(status, tasks, evidence).column;
}

/** A copy whose files cannot be read (a remote copy with no cache folder): its status alone. */
const NO_DETAIL: Detail = {
  total: 0,
  done: 0,
  finished: 0,
  active: 0,
  blockedTasks: 0,
  blockers: [],
  pullRequests: [],
  hasSpec: false,
  hasPlaceholders: false,
  ledgerAt: null,
  hasTaskEvents: true,
  authorFamily: null,
  leaseEndsAt: null,
};

/** A card and the root its copy was read from (null when its files could not be read). */
export interface BuiltCard {
  readonly card: ProjectBoardCard;
  readonly root: string | null;
}

/** The project folder's copy of an increment shown from another copy, or null. */
export function projectReviewFolder(
  copies: BoardCopies,
  id: string,
  copy: IncrementCopy,
): string | null {
  return copy.kind !== "project" && copies.projectIds.has(id)
    ? NodePath.join(copies.root, INCREMENTS_DIR, id)
    : null;
}

/**
 * One increment's card from its chosen copy. The board list and the increment
 * view both build cards here, so the same increment never shows two different
 * cards.
 */
async function buildCard(
  copies: BoardCopies,
  id: string,
  chosen: IncrementCopy,
  now: number,
  queuedReasons?: ReadonlyMap<string, string>,
): Promise<BuiltCard> {
  const detailOf = (root: string | null) =>
    root === null
      ? Promise.resolve(NO_DETAIL)
      : readDetail(root, NodePath.join(root, INCREMENTS_DIR, id), now);
  const copy = chosen;
  const root = await copyRoot(copies, id, copy);
  const detail = await detailOf(root);
  const meta = copy.meta;
  const folder = root === null ? null : NodePath.join(root, INCREMENTS_DIR, id);
  // Review records are often written to the project folder while the spec
  // lives elsewhere: both copies' records count, newest first.
  // The project folder's copy is always read as the other copy, links not
  // followed, also when the shown copy's files could not be read.
  const projectFolder = projectReviewFolder(copies, id, copy);
  // After the detail: its ledger author stands in for review records that name none.
  const reviews = await readIncrementReviews(
    folder,
    detail.authorFamily,
    projectFolder === null ? [] : [projectFolder],
  );
  const meaning = boardStatus(meta.status);
  const closed = meaning === "completed" || meaning === "dropped";
  const paused = !closed && meaning === "paused";
  const { column, reason } = boardPlacement(
    meta.status,
    { total: detail.total, done: detail.done },
    { finished: detail.finished, blocked: detail.blockedTasks, active: detail.active },
  );
  const blockedTasks = closed ? 0 : detail.blockedTasks;
  const updatedAt =
    !closed && detail.ledgerAt !== null && detail.ledgerAt > (meta.updatedAt ?? "")
      ? detail.ledgerAt
      : meta.updatedAt;
  const classification = {
    kind: meta.kind,
    category: meta.category,
    type: meta.type,
    tags: meta.tags,
    incrementId: id,
    title: meta.title,
  };
  const workKind = boardWorkKind(classification);
  const publishState = normalizePublishState(meta.publishState);
  const allTasksDone = detail.total > 0 && detail.done === detail.total;
  const readyToPost =
    !closed &&
    isIncrementReadyToPost({
      status: meta.status,
      workKind,
      publishState,
      allTasksDone,
    });
  const shelf =
    closed || readyToPost
      ? null
      : incrementShelf(meta.status, {
          pauseKind: meta.pauseKind,
          pausedReason: meta.pausedReason,
          scheduledFor: meta.scheduledFor,
          nowMs: now,
        });
  const authorized = isIncrementExecutionAuthorized(meta);
  const queuedReason = queuedReasons?.get(id) ?? null;
  const shouldClassifyWait =
    !closed &&
    !readyToPost &&
    ((column === "planned" && (shelf === null || shelf === "scheduled")) ||
      meta.stopped === true ||
      meta.planOnly ||
      meta.proposal ||
      meta.approvalRequired ||
      meta.status === "stopped" ||
      meta.status === "awaiting-approval");
  const wait = shouldClassifyWait
    ? classifyBoardWaitState({
        status: meta.status,
        metadata: meta,
        hasSpec: detail.hasSpec,
        tasksTotal: detail.total,
        hasPlaceholders: detail.hasPlaceholders,
        blocked: blockedTasks > 0,
        blockedTasks,
        firstBlockerNote: detail.blockers[0]?.note ?? null,
        queuedForCapacity: queuedReason !== null,
        capacityReason: queuedReason,
        nowMs: now,
      })
    : null;
  const staleActive =
    !closed &&
    column === "active" &&
    detail.active === 0 &&
    detail.done === 0 &&
    !detail.hasTaskEvents &&
    blockedTasks === 0;
  // Only cards about to close need Git. History alone cannot prove the
  // latest changes have been reviewed. Remote snapshots have no checkout.
  let reviewComplete = false;
  if (
    column === "review" &&
    detail.hasSpec &&
    reviews.some((r) => r.verdict === "ship") &&
    root &&
    folder &&
    copy.kind !== "remote"
  ) {
    const specPath = NodePath.join(folder, "spec.md");
    const [heads, policy] = await Promise.all([
      boardReviewHeads(specPath, root, projectFolder ? [projectFolder] : []).catch(() => null),
      readIncrementReviewPolicy(specPath),
    ]);
    reviewComplete = shippedReview(heads, detail.authorFamily, policy) !== null;
  }
  const card: ProjectBoardCard = {
    incrementId: id,
    title: meta.title,
    kind: classifyBoardCardKind(classification),
    workKind,
    status: meta.status,
    column,
    tasks: {
      total: detail.total,
      done: detail.done,
      active: closed ? 0 : detail.active,
      finished: detail.finished,
    },
    // A pause is not a block: a paused card says so in `paused` and `shelf`.
    blocked: !isParkedIncrementStatus(meta.status) && blockedTasks > 0,
    paused,
    pausedReason: paused ? meta.pausedReason : null,
    blockedTasks,
    blockers: closed ? [] : [...detail.blockers],
    ...(shelf === null ? {} : { shelf }),
    ...(wait === null ? {} : { waitState: wait.state, waitReason: wait.reason }),
    ...(meta.scheduledFor === null ? {} : { scheduledFor: meta.scheduledFor }),
    ...(readyToPost ? { readyToPost: true } : {}),
    ...(publishState === null ? {} : { publishState }),
    ...(authorized ? { authorized: true } : {}),
    ...(staleActive ? { staleActive: true } : {}),
    columnReason: reason,
    updatedAt,
    ledgerAt: detail.ledgerAt,
    hasTaskEvents: detail.hasTaskEvents,
    pullRequests: [...detail.pullRequests],
    specPath: detail.hasSpec && folder !== null ? NodePath.join(folder, "spec.md") : null,
    ...(reviewComplete ? { reviewComplete } : {}),
    ...(reviews.length === 0 ? {} : { reviews: [...reviews] }),
    ...(copy.kind === "project" || copy.name === null
      ? {}
      : {
          source: {
            kind: copy.kind,
            name: copy.name.slice(0, 200),
            ...(copy.kind === "remote" ? { fetchedAt: copies.fetchedAt } : {}),
          },
        }),
  };
  return { card, root };
}

/** The planning root's copies: the project folder, its worktrees and the remote branch. */
export async function boardCopiesFor(
  workspaceRoot: string,
  options: BoardCopyOptions = {},
): Promise<BoardCopies> {
  return openBoardCopies(await incrementRootFor(workspaceRoot, null), options);
}

/**
 * One increment's card, exactly as the board shows it, for the increment
 * view, with the root its copy was read from. Unlike the board it also
 * answers for a dropped increment, in the Done column. Null when no copy
 * holds the increment.
 */
export async function readBoardCard(
  copies: BoardCopies,
  incrementId: string,
  now: number,
  queuedReasons?: ReadonlyMap<string, string>,
): Promise<BuiltCard | null> {
  // Only what the board lists: an increment folder name (never "", ".." or a
  // path). Each checkout lists real folders only, not a link that may lead
  // out of its root.
  if (!INCREMENT_FOLDER.test(incrementId)) return null;
  const copy = await chooseCopy(copies, incrementId);
  return copy === null ? null : buildCard(copies, incrementId, copy, now, queuedReasons);
}

const newestFirst = (left: ProjectBoardCard, right: ProjectBoardCard) =>
  (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "") ||
  compareNumbered(right.incrementId, left.incrementId);

export async function readProjectBoard(
  workspaceRoot: string,
  input: {
    readonly query?: string;
    readonly doneLimit?: number;
    readonly now: number;
    readonly queuedReasons?: ReadonlyMap<string, string>;
  } & BoardCopyOptions,
): Promise<Omit<ProjectBoardResult, "projectId">> {
  const copies = await boardCopiesFor(workspaceRoot, input);
  const root = copies.root;
  const projectIds = [...copies.projectIds];
  const projectMetas = new Map<string, CopyMeta>();
  (
    await inBatches(projectIds, (id) => readCopyMeta(root, NodePath.join(root, INCREMENTS_DIR, id)))
  ).forEach((meta, index) => projectMetas.set(projectIds[index]!, meta));
  const ids = copyIds(copies);
  const chosen = await inBatches(ids, (id) => chooseCopy(copies, id, projectMetas.get(id)));
  const words = (input.query ?? "").toLowerCase().split(/\s+/u).filter(Boolean);
  const open: Array<{ id: string; copy: IncrementCopy }> = [];
  const closed: Array<{ id: string; copy: IncrementCopy }> = [];
  let notDone = 0;
  ids.forEach((id, index) => {
    const copy = chosen[index];
    if (copy === null || copy === undefined) return;
    const meaning = boardStatus(copy.meta.status);
    if (meaning === "dropped") return;
    if (meaning !== "completed") notDone += 1;
    const haystack = `${id} ${copy.meta.title ?? ""}`.toLowerCase();
    if (!words.every((word) => haystack.includes(word))) return;
    (meaning === "completed" ? closed : open).push({ id, copy });
  });
  const doneLimit = Math.min(
    PROJECT_BOARD_DONE_MAX,
    Math.max(1, Math.floor(input.doneLimit ?? PROJECT_BOARD_DONE_DEFAULT)),
  );
  const shownClosed = closed
    .toSorted(
      (left, right) =>
        (right.copy.meta.updatedAt ?? "").localeCompare(left.copy.meta.updatedAt ?? "") ||
        compareNumbered(right.id, left.id),
    )
    .slice(0, doneLimit);
  const shown = [...open, ...shownClosed];
  // Every remote copy the board shows is written with one Git call.
  await prepareRemoteCopies(
    copies,
    shown.filter(({ copy }) => copy.kind === "remote").map(({ id }) => id),
  );
  const cards = (
    await inBatches(shown, ({ id, copy }) =>
      buildCard(copies, id, copy, input.now, input.queuedReasons),
    )
  ).map((built) => built.card);
  const counts = {
    planned: 0,
    active: 0,
    review: 0,
    done: closed.length,
    parked: 0,
    needsFix: 0,
    scheduled: 0,
    readyToPost: 0,
  };
  for (const card of cards) {
    if (card.column === "done") continue;
    counts[card.column] += 1;
    if (card.shelf !== undefined) counts[card.shelf] += 1;
    if (card.readyToPost === true) counts.readyToPost += 1;
  }
  return {
    cards: cards.toSorted(newestFirst),
    counts,
    detail: true,
    notDone,
    ...(copies.behind === null ? {} : { behind: copies.behind }),
  };
}

export type MoveProjectBoardCardResult =
  | {
      readonly ok: true;
      readonly status: string;
      readonly column: ProjectBoardColumn;
    }
  | {
      readonly ok: false;
      readonly code: "invalid" | "not_found";
      readonly detail: string;
    };

export type SpecweaveCliResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

export type SpecweaveCliRunner = (
  args: ReadonlyArray<string>,
  cwd: string,
) => Promise<SpecweaveCliResult>;

// eslint-disable-next-line no-control-regex -- strip ANSI CSI color codes from specweave CLI output
const ANSI_ESCAPE = /\u001b\[[0-9;]*[A-Za-z]/g;

export function canonicalRootPath(targetPath: string): string {
  try {
    return NodeFS.realpathSync(targetPath);
  } catch {
    return NodePath.resolve(targetPath);
  }
}

const boardMoveRootLocks = new Map<string, Promise<unknown>>();

async function withBoardRootLock<T>(canonicalRoot: string, fn: () => Promise<T>): Promise<T> {
  const prev = boardMoveRootLocks.get(canonicalRoot) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.catch(() => undefined).then(() => current);
  boardMoveRootLocks.set(canonicalRoot, tail);
  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (boardMoveRootLocks.get(canonicalRoot) === tail) {
      boardMoveRootLocks.delete(canonicalRoot);
    }
  }
}

function cleanCliMessage(result: SpecweaveCliResult): string {
  const plain = `${result.stderr}\n${result.stdout}`.replace(ANSI_ESCAPE, "");
  if (
    /unknown (?:command|option)/i.test(plain) &&
    /(?:'plan'|"plan"|`plan`|\bplan\b|--skip-sync)/i.test(plain)
  ) {
    return "Your installed specweave CLI does not support this board action yet. Update SpecWeave in Settings (or run `npm i -g specweave@latest`) and try again.";
  }
  const combined = plain
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const picked =
    combined.find((line) => /error|cannot|failed|refused|blocked/i.test(line)) ?? combined[0];
  if (!picked) return `specweave exited with code ${result.exitCode}.`;
  return picked.length > 400 ? `${picked.slice(0, 397)}...` : picked;
}

const defaultRunSpecweaveCli: SpecweaveCliRunner = (args, cwd) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      "specweave",
      [...args],
      {
        cwd,
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024,
        ...(HostProcessPlatform.defaultValue() === "win32" ? { shell: true } : {}),
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
          return;
        }
        const err = error as NodeJS.ErrnoException & { code?: number | string };
        const numericCode = typeof err.code === "number" ? err.code : 1;
        const stderrText = String(stderr ?? "").trim();
        resolve({
          exitCode: numericCode,
          stdout: String(stdout ?? ""),
          stderr: stderrText || err.message || "specweave command failed",
        });
      },
    );
  });

/**
 * Guarded status move from the board (`planned`, `active`, `paused`, `done`).
 * Every transition delegates to the guarded `specweave` CLI (`plan`, `start`,
 * `resume`, `pause`, or `complete --yes --skip-sync`) instead of mutating
 * increment files directly, so SpecWeave's lifecycle locks, validation, and
 * closure gates run while keeping board writes local-only.
 */
export async function moveProjectBoardCard(
  workspaceRoot: string,
  input: {
    readonly incrementId: string;
    readonly target: ProjectBoardMoveTarget;
    readonly reason?: string;
    readonly now: number;
    readonly busyRoots?: ReadonlySet<string>;
    readonly assertNotBusy?: (canonicalRoot: string) => Promise<string | null>;
    readonly withCheckoutLock?: <T>(checkoutRoot: string, fn: () => Promise<T>) => Promise<T>;
    readonly runSpecweaveCli?: SpecweaveCliRunner;
  } & BoardCopyOptions,
): Promise<MoveProjectBoardCardResult> {
  if (!INCREMENT_FOLDER.test(input.incrementId)) {
    return { ok: false, code: "invalid", detail: "Invalid increment name." };
  }
  const copies = await boardCopiesFor(workspaceRoot, input);
  const copy = await chooseCopy(copies, input.incrementId);
  if (copy === null) {
    return { ok: false, code: "not_found", detail: "Increment was not found on disk." };
  }
  if (copy.kind === "remote") {
    return {
      ok: false,
      code: "invalid",
      detail:
        "This increment only exists on the remote branch. Check it out locally before changing its status.",
    };
  }
  const root = await copyRoot(copies, input.incrementId, copy);
  if (root === null) {
    return { ok: false, code: "not_found", detail: "Increment folder is not available locally." };
  }
  const canonicalRoot = canonicalRootPath(root);
  const normalizedBusyRoots =
    input.busyRoots === undefined
      ? undefined
      : new Set(Array.from(input.busyRoots, (entry) => canonicalRootPath(entry)));

  const runLocked = <T>(fn: () => Promise<T>): Promise<T> =>
    input.withCheckoutLock === undefined
      ? withBoardRootLock(canonicalRoot, fn)
      : input.withCheckoutLock(root, () => withBoardRootLock(canonicalRoot, fn));

  return runLocked(async () => {
    if (normalizedBusyRoots?.has(canonicalRoot)) {
      return {
        ok: false,
        code: "invalid",
        detail:
          "An active thread is currently running in this increment's checkout. Wait for it to finish or stop it before moving the card.",
      };
    }
    const folder = NodePath.join(root, INCREMENTS_DIR, input.incrementId);
    const metaPath = NodePath.join(folder, "metadata.json");
    const ledgerPath = NodePath.join(folder, "ledger.jsonl");
    const [folderStat, metaStat, ledgerStat] = await Promise.all([
      NodeFSP.lstat(folder).catch(() => null),
      NodeFSP.lstat(metaPath).catch(() => null),
      NodeFSP.lstat(ledgerPath).catch(() => null),
    ]);
    if (
      folderStat === null ||
      folderStat.isSymbolicLink() ||
      !folderStat.isDirectory() ||
      metaStat === null ||
      metaStat.isSymbolicLink() ||
      !metaStat.isFile() ||
      (ledgerStat !== null && (ledgerStat.isSymbolicLink() || !ledgerStat.isFile()))
    ) {
      return { ok: false, code: "not_found", detail: "Increment metadata.json was not found." };
    }
    const rawMeta = await readBounded(root, metaPath, METADATA_BYTES);
    if (rawMeta === null) {
      return { ok: false, code: "invalid", detail: "Could not read increment metadata.json." };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMeta);
    } catch {
      return { ok: false, code: "invalid", detail: "Increment metadata.json is not valid JSON." };
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {
        ok: false,
        code: "invalid",
        detail: "Increment metadata.json is not a JSON object.",
      };
    }
    const meta = parsed as Record<string, unknown>;
    const currentStatus = typeof meta.status === "string" ? meta.status : "";
    const meaning = boardStatus(currentStatus);
    if (meaning === "completed" || meaning === "dropped") {
      return {
        ok: false,
        code: "invalid",
        detail: "Completed or abandoned increments cannot be moved on the board.",
      };
    }
    const detail = await readDetail(root, folder, input.now);
    const currentPlacement = boardPlacement(
      currentStatus,
      { total: detail.total, done: detail.done },
      { finished: detail.finished, blocked: detail.blockedTasks, active: detail.active },
    );
    const trimmedReason = input.reason?.trim();

    let cliArgs: string[];
    if (input.target === "planned") {
      if (
        detail.hasTaskEvents ||
        detail.done > 0 ||
        detail.finished > 0 ||
        detail.active > 0 ||
        detail.blockedTasks > 0
      ) {
        return {
          ok: false,
          code: "invalid",
          detail:
            "Cannot move to Planned once task work has been recorded in the ledger. Pause it instead.",
        };
      }
      const freshLedger =
        ledgerStat === null ? "" : await readBounded(root, ledgerPath, LEDGER_BYTES);
      if (freshLedger === null || ledgerHasTaskEvents(freshLedger)) {
        return {
          ok: false,
          code: "invalid",
          detail:
            "Cannot move to Planned once task work has been recorded in the ledger. Pause it instead.",
        };
      }
      cliArgs = ["plan", input.incrementId, ...(trimmedReason ? ["--reason", trimmedReason] : [])];
    } else if (input.target === "active") {
      if (currentPlacement.column === "review") {
        return {
          ok: false,
          code: "invalid",
          detail: "This increment is ready to close. Finish review and close it into Done.",
        };
      }
      cliArgs = meaning === "paused" ? ["resume", input.incrementId] : ["start", input.incrementId];
    } else if (input.target === "paused") {
      cliArgs = [
        "pause",
        input.incrementId,
        ...(trimmedReason ? ["--reason", trimmedReason] : []),
        ...(meaning === "paused" ? ["--force"] : []),
      ];
    } else {
      // target === "done": only ready-to-close increments may invoke `specweave complete`.
      // `--skip-sync` keeps board closure strictly local under AuthFilesystemWriteScope.
      const parsedMeta = copyMetaOf(meta);
      const draftWorkKind = boardWorkKind({
        kind: parsedMeta.kind,
        category: parsedMeta.category,
        type: parsedMeta.type,
        tags: parsedMeta.tags,
        incrementId: input.incrementId,
        title: parsedMeta.title,
      });
      if (
        isIncrementReadyToPost({
          status: currentStatus,
          workKind: draftWorkKind,
          publishState: parsedMeta.publishState,
          allTasksDone: detail.total > 0 && detail.done === detail.total,
        })
      ) {
        return {
          ok: false,
          code: "invalid",
          detail:
            "This draft is Ready to post and awaiting owner publish approval. Approve or publish it before closing to Done.",
        };
      }
      if (currentPlacement.column !== "review" || meaning === "paused") {
        return {
          ok: false,
          code: "invalid",
          detail: "Only Ready to close increments with all tasks finished can be moved to Done.",
        };
      }
      cliArgs = ["complete", input.incrementId, "--yes", "--skip-sync"];
    }

    if (input.assertNotBusy !== undefined) {
      const busyMessage = await input.assertNotBusy(canonicalRoot);
      if (busyMessage !== null) {
        return { ok: false, code: "invalid", detail: busyMessage };
      }
    }

    const runCli = input.runSpecweaveCli ?? defaultRunSpecweaveCli;
    const cliResult = await runCli(cliArgs, root);
    if (cliResult.exitCode !== 0) {
      return {
        ok: false,
        code: "invalid",
        detail: cleanCliMessage(cliResult),
      };
    }

    detailCache.delete(folder);
    const updatedRawMeta = await readBounded(root, metaPath, METADATA_BYTES);
    let nextStatus = currentStatus;
    if (updatedRawMeta !== null) {
      try {
        const updatedParsed = JSON.parse(updatedRawMeta) as unknown;
        if (
          typeof updatedParsed === "object" &&
          updatedParsed !== null &&
          !Array.isArray(updatedParsed) &&
          typeof (updatedParsed as Record<string, unknown>).status === "string"
        ) {
          nextStatus = String((updatedParsed as Record<string, unknown>).status);
        }
      } catch {
        // Keep fallback status if metadata disappeared or was moved to archive.
      }
    } else if (input.target === "done") {
      nextStatus = "completed";
    }
    const updatedDetail = await readDetail(root, folder, input.now);
    const { column } = boardPlacement(
      nextStatus,
      { total: updatedDetail.total, done: updatedDetail.done },
      {
        finished: updatedDetail.finished,
        blocked: updatedDetail.blockedTasks,
        active: updatedDetail.active,
      },
    );
    return { ok: true, status: nextStatus, column };
  });
}
