// @effect-diagnostics nodeBuiltinImport:off globalDate:off - Plain promises over SpecWeave's claim files, like ThreadIncrementProgress.
/**
 * Which project an increment's output files belong to when several projects
 * share one folder (a project nested in the umbrella that plans for it). A
 * thread's SpecWeave claim (`~/.specweave/studio/threads/<thread>.json`) names
 * the increment it last wrote to and the root it wrote from; the claims of all
 * threads say which projects worked on an increment.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import type { ProjectId } from "@specweave-studio/contracts";

import { nodePath as NodePath } from "../nodePath.ts";
import { INCREMENT_FOLDER, specweaveStudioThreadBindingPath } from "./ThreadIncrementProgress.ts";

export interface ThreadClaim {
  readonly threadId: string;
  readonly incrementId: string;
  /** The root the thread wrote from, as SpecWeave stored it. */
  readonly root: string;
  /** When the claim was written, in ms; 0 when the file does not say. */
  readonly at: number;
}

export interface IncrementOwner {
  readonly projectId: ProjectId;
  readonly title: string;
}

/** The folder SpecWeave keeps every thread's claim in. */
export function threadClaimsDir(home = NodeOS.homedir()): string {
  return NodePath.dirname(specweaveStudioThreadBindingPath("thread", home));
}

/** How long a read of the claims folder is reused while it looks unchanged. */
const THREAD_CLAIMS_REUSE_MS = 60_000;
/** Claim files read at once, so 1,600 claims never exhaust file handles. */
const CLAIM_READ_BATCH = 64;

/** The read for each folder, in flight or done, so concurrent callers share one. */
const claimReads = new Map<
  string,
  {
    readonly stamp: string;
    readonly at: number;
    readonly claims: Promise<ReadonlyArray<ThreadClaim>>;
  }
>();

function parseClaim(text: string): ThreadClaim | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const claim = value as Record<string, unknown>;
  // The same checks the thread's plan card applies to its own claim.
  if (
    claim.version !== 1 ||
    typeof claim.threadId !== "string" ||
    typeof claim.root !== "string" ||
    // An empty or relative root would resolve against the server's own folder.
    !NodePath.isAbsolute(claim.root) ||
    typeof claim.incrementId !== "string" ||
    !INCREMENT_FOLDER.test(claim.incrementId)
  ) {
    return null;
  }
  const at = typeof claim.at === "string" ? Date.parse(claim.at) : Number.NaN;
  return {
    threadId: claim.threadId,
    incrementId: claim.incrementId,
    root: claim.root,
    at: Number.isFinite(at) ? at : 0,
  };
}

/**
 * Every valid claim in `claimsDir`, one per thread (the newest when several
 * files name the same thread). A new or removed claim changes the folder's
 * mtime or entry count; a claim rewritten in place does not, so a read is
 * reused for at most {@link THREAD_CLAIMS_REUSE_MS}. Concurrent callers share
 * one read in flight. Unreadable and invalid files are skipped; a folder that
 * cannot be read gives no claims and is read again next time.
 */
export async function readThreadClaims(claimsDir: string): Promise<ReadonlyArray<ThreadClaim>> {
  const stat = await NodeFSP.stat(claimsDir).catch(() => null);
  if (!stat?.isDirectory()) {
    claimReads.delete(claimsDir);
    return [];
  }
  const names = await NodeFSP.readdir(claimsDir).catch(() => null);
  if (names === null) {
    claimReads.delete(claimsDir);
    return [];
  }
  const stamp = `${stat.mtimeMs}:${names.length}`;
  const now = performance.now();
  const known = claimReads.get(claimsDir);
  if (known?.stamp === stamp && now - known.at < THREAD_CLAIMS_REUSE_MS) return known.claims;
  const claims = readClaimFiles(claimsDir, names);
  const entry = { stamp, at: now, claims };
  claimReads.set(claimsDir, entry);
  claims.catch(() => {
    if (claimReads.get(claimsDir) === entry) claimReads.delete(claimsDir);
  });
  return claims;
}

async function readClaimFiles(
  claimsDir: string,
  names: ReadonlyArray<string>,
): Promise<ReadonlyArray<ThreadClaim>> {
  const files = names.filter((name) => name.endsWith(".json"));
  const byThread = new Map<string, ThreadClaim>();
  for (let start = 0; start < files.length; start += CLAIM_READ_BATCH) {
    const read = await Promise.all(
      files
        .slice(start, start + CLAIM_READ_BATCH)
        .map((name) => NodeFSP.readFile(NodePath.join(claimsDir, name), "utf8").catch(() => null)),
    );
    for (const text of read) {
      const claim = text === null ? null : parseClaim(text);
      if (claim === null) continue;
      const seen = byThread.get(claim.threadId);
      if (seen === undefined || claim.at > seen.at) byThread.set(claim.threadId, claim);
    }
  }
  return [...byThread.values()];
}

/** Forget reused claim reads, so a test sees a claim it rewrote in place. */
export function forgetThreadClaims(): void {
  claimReads.clear();
}

/**
 * The increments in this project's folder that only another project worked
 * on, with that project. An increment is foreign when no thread of
 * `projectId` claims it from any root, and a thread of another active project
 * claims it from `realRoot` or another checkout of the same repository. With
 * several such projects the owner is the one with the most claims, then the
 * newest claim. Claims of unknown threads, of projects without a title
 * (deleted) and from unrelated roots never make an increment foreign: an
 * unrelated repository can hold a folder with the same name.
 */
export async function foreignIncrements(input: {
  /** This project's folder, resolved through links. */
  readonly realRoot: string;
  /** Increment folders that exist in `realRoot`. */
  readonly incrementIds: ReadonlySet<string>;
  readonly claims: ReadonlyArray<ThreadClaim>;
  /** The project of each thread in an active project. */
  readonly projectOf: ReadonlyMap<string, ProjectId>;
  readonly projectId: ProjectId;
  /** Titles of active projects. */
  readonly titles: ReadonlyMap<ProjectId, string>;
  /** Whether a root (resolved through links) is another checkout of this folder's repository. */
  readonly sameCheckout: (root: string) => Promise<boolean>;
}): Promise<ReadonlyMap<string, IncrementOwner>> {
  const own = new Set(
    input.claims
      .filter((claim) => input.projectOf.get(claim.threadId) === input.projectId)
      .map((claim) => claim.incrementId),
  );
  const candidates = input.claims.filter((claim) => {
    if (!input.incrementIds.has(claim.incrementId) || own.has(claim.incrementId)) return false;
    const projectId = input.projectOf.get(claim.threadId);
    return projectId !== undefined && projectId !== input.projectId && input.titles.has(projectId);
  });
  // Each distinct root is checked once, and all of them at the same time.
  const roots = [...new Set(candidates.map((claim) => claim.root))];
  const checked = await Promise.all(
    roots.map((root) =>
      NodeFSP.realpath(root)
        .catch(() => NodePath.resolve(root))
        .then((real) => real === input.realRoot || input.sameCheckout(real))
        .catch(() => false),
    ),
  );
  const fromThisFolder = new Map(roots.map((root, index) => [root, checked[index] === true]));
  type Tally = Map<ProjectId, { count: number; newest: number }>;
  const tally = new Map<string, Tally>();
  for (const claim of candidates) {
    if (fromThisFolder.get(claim.root) !== true) continue;
    const projectId = input.projectOf.get(claim.threadId) as ProjectId;
    const byProject: Tally = tally.get(claim.incrementId) ?? new Map();
    tally.set(claim.incrementId, byProject);
    const seen = byProject.get(projectId) ?? { count: 0, newest: 0 };
    byProject.set(projectId, { count: seen.count + 1, newest: Math.max(seen.newest, claim.at) });
  }
  const owners = new Map<string, IncrementOwner>();
  for (const [incrementId, byProject] of tally) {
    const [projectId] = [...byProject].reduce((best, next) =>
      next[1].count > best[1].count ||
      (next[1].count === best[1].count && next[1].newest > best[1].newest)
        ? next
        : best,
    );
    owners.set(incrementId, { projectId, title: input.titles.get(projectId) ?? "" });
  }
  return owners;
}
