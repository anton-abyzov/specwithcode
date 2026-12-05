// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- plain filesystem and heavy-check lock checks shared by the hourly sweep and clones CLI.
/**
 * Prunes idle `node_modules` inside `<home>/verify/<name>` checkouts while
 * keeping the verification checkouts themselves intact.
 *
 * Verification copies are long-lived detached checkouts created by
 * `specweave-studio checks copy`. A repository's installed `node_modules` can
 * sit at 2-4 GiB even when no verification has run for days. This module
 * reclaims those installs once a copy has been idle for `VERIFY_DEPENDENCY_IDLE_MS`
 * (24 h) and no heavy-check run, queued waiter, thread, process or open file
 * touches it.
 *
 * Applying always acquires `heavy-checks.lock` non-blockingly first (never
 * waiting and never taking over another caller's lock), re-evaluates all
 * guards under the lock, and removes `.git/specwithcode-verify.json` BEFORE
 * deleting `node_modules` so even an interrupted prune leaves the next
 * `checks copy` cleanly reinstalling dependencies.
 *
 * @module verifyDependencyPrune
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  holderAlive,
  releaseHeavyCheckLock,
  tryAcquireHeavyCheckLock,
  type HeavyCheckPaths,
  type HeavyCheckRecord,
  type HeavyCheckTicket,
  type ProcessProbe,
  systemProcessProbe,
} from "./cli/heavyCheckLock.ts";
import { VERIFY_LAST_USED_FILE } from "./cli/verificationCopy.ts";
import {
  changedAfter,
  findDependencyInstalls,
  hasOpenFilesIn,
  IDLE_DEPENDENCIES_MS,
  INSTALL_STATE_FILES,
} from "./mergedCloneSweep.ts";
import { changedAt, errorText, pathInside, type ScratchLivePath } from "./scratchPrune.ts";
import {
  findStaleGitPacks,
  removeStaleGitPacks,
  verificationCopyGitDirs,
} from "./staleGitPacks.ts";

/** Written inside `<copy>/.git/` by `ensureVerificationCopy` after installing dependencies. */
export const VERIFY_STATE_FILE = "specwithcode-verify.json";
/** A verification copy's `node_modules` goes after a day of inactivity. */
export const VERIFY_DEPENDENCY_IDLE_MS = IDLE_DEPENDENCIES_MS;

export interface VerifyDependencyPruneFreshContext {
  readonly livePaths: ReadonlyArray<ScratchLivePath>;
  readonly processCwds: ReadonlyArray<string> | null;
  readonly now: number;
}

export interface VerifyDependencyPruneContext {
  readonly livePaths: ReadonlyArray<ScratchLivePath>;
  readonly processCwds: ReadonlyArray<string> | null;
  readonly now: number;
  readonly idleMs?: number;
  readonly foldCase: boolean;
  readonly heavyCheckPaths: HeavyCheckPaths;
  readonly probe?: ProcessProbe;
  readonly changedAt?: (stat: NodeFS.Stats) => number;
  readonly openFilesIn?: (folder: string) => Promise<boolean | null>;
  /**
   * Called AFTER acquiring `heavy-checks.lock` and before mutating disk so
   * live owners, process cwds, settings and sibling-instance guards are fresh
   * under the lock. Return `{ abortReason }` to skip without mutating disk.
   */
  readonly refreshContext?: () => Promise<
    VerifyDependencyPruneFreshContext | { readonly abortReason: string }
  >;
  /** Seam for tests to simulate concurrent filesystem swaps between removals. */
  readonly removeDir?: (target: string) => Promise<void>;
}

export interface VerifyDependencyPruneDecision {
  readonly copy: string;
  readonly action: "prune" | "keep";
  readonly reason: string;
  readonly installs: ReadonlyArray<string>;
}

export interface VerifyDependencyPruneResult {
  readonly copy: string;
  readonly result: "pruned" | "skipped" | "failed";
  readonly removed: ReadonlyArray<string>;
  readonly detail?: string;
}

const hours = (ms: number) => `${Math.max(0, Math.round(ms / 3_600_000))} h`;

const defaultRemoveDir = (target: string) => NodeFS.promises.rm(target, { recursive: true });

function isValidProcessIdentity(entry: { pid?: unknown; host?: unknown }): boolean {
  return (
    typeof entry.pid === "number" &&
    Number.isInteger(entry.pid) &&
    entry.pid > 0 &&
    typeof entry.host === "string" &&
    entry.host.trim().length > 0
  );
}

/**
 * Non-mutating check of the machine-wide heavy-check lock file alone.
 * Returns a human reason when the lock file exists or cannot be safely
 * inspected, or null only when the lock file does not exist (`ENOENT`).
 */
export function heavyCheckHolderBusyReason(
  paths: HeavyCheckPaths,
  probe: ProcessProbe = systemProcessProbe,
): string | null {
  try {
    NodeFS.lstatSync(paths.lockFile);
    try {
      const parsed = JSON.parse(
        NodeFS.readFileSync(paths.lockFile, "utf8"),
      ) as Partial<HeavyCheckRecord>;
      if (
        typeof parsed.id === "string" &&
        isValidProcessIdentity(parsed) &&
        holderAlive(parsed as HeavyCheckRecord, probe)
      )
        return "heavy-check gate is held";
    } catch {
      // Unreadable lock still blocks `tryAcquireHeavyCheckLock`, so fail closed.
    }
    return "heavy-check lock file is present";
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT")
      return `cannot inspect heavy-check lock: ${errorText(cause)}`;
    return null;
  }
}

/**
 * Non-mutating check of the machine-wide heavy-check queue alone.
 * Fails closed on an unreadable queue directory or any unreadable, malformed,
 * invalid-identity, or live waiter ticket.
 */
export function heavyCheckQueueBusyReason(
  paths: HeavyCheckPaths,
  probe: ProcessProbe = systemProcessProbe,
): string | null {
  let names: Array<string>;
  try {
    names = NodeFS.readdirSync(paths.queueDir).filter((name) => name.endsWith(".json"));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return null;
    return `cannot read heavy-check queue: ${errorText(cause)}`;
  }

  for (const name of names.toSorted()) {
    const file = NodePath.join(paths.queueDir, name);
    try {
      const raw = NodeFS.readFileSync(file, "utf8");
      const parsed = JSON.parse(raw) as Partial<HeavyCheckTicket>;
      if (!isValidProcessIdentity(parsed)) return "heavy-check queue has an unreadable ticket";
      if (holderAlive({ ...parsed, name } as HeavyCheckTicket, probe))
        return "another caller is waiting on the heavy-check gate";
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") continue;
      return "heavy-check queue has an unreadable ticket";
    }
  }
  return null;
}

/**
 * Non-mutating check of the machine-wide heavy-check lock and queue.
 * Returns a human reason when the gate is busy or cannot be safely inspected,
 * or null when free. Fails closed on unreadable lock/queue files.
 */
export function heavyCheckBusyReason(
  paths: HeavyCheckPaths,
  probe: ProcessProbe = systemProcessProbe,
): string | null {
  return heavyCheckHolderBusyReason(paths, probe) ?? heavyCheckQueueBusyReason(paths, probe);
}

/**
 * Checks whether another SpecWithCode instance keeps a sibling state database
 * under `baseDir` (e.g. `<baseDir>/dev/statev2.sqlite` beside `userdata`).
 * Fails closed if `baseDir` cannot be read.
 */
export function findAnotherInstanceDatabaseSync(
  baseDir: string,
  currentStateDir: string,
  foldCase: boolean,
):
  | { readonly ok: true; readonly otherDb: string | null }
  | { readonly ok: false; readonly reason: string } {
  const canonical = (value: string): string => {
    const resolved = NodePath.resolve(value);
    let real = resolved;
    try {
      real = NodeFS.realpathSync(resolved);
    } catch {
      // Keep resolved path when missing.
    }
    return foldCase ? real.toLowerCase() : real;
  };
  let entries: Array<string>;
  try {
    entries = NodeFS.readdirSync(baseDir);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return { ok: true, otherDb: null };
    return { ok: false, reason: `cannot inspect ${baseDir}: ${errorText(cause)}` };
  }
  const currentKey = canonical(currentStateDir);
  for (const name of entries.toSorted()) {
    const dir = NodePath.join(baseDir, name);
    if (canonical(dir) === currentKey) continue;
    const db = NodePath.join(dir, "statev2.sqlite");
    if (NodeFS.existsSync(db)) return { ok: true, otherDb: db };
  }
  return { ok: true, otherDb: null };
}

/**
 * Reads `storageCleanup.removeMergedClones` from `<stateDir>/settings.json`.
 * Defaults to `true` when `settings.json` is absent (matching ServerSettingsSchema),
 * and fails closed if the file exists but cannot be read or parsed.
 */
export function readRemoveMergedClonesSetting(
  settingsPath: string,
):
  | { readonly ok: true; readonly enabled: boolean }
  | { readonly ok: false; readonly reason: string } {
  let raw: string;
  try {
    raw = NodeFS.readFileSync(settingsPath, "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return { ok: true, enabled: true };
    return { ok: false, reason: `cannot read ${settingsPath}: ${errorText(cause)}` };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
      return { ok: false, reason: `invalid settings JSON in ${settingsPath}` };
    const cleanup = (parsed as { storageCleanup?: unknown }).storageCleanup;
    if (cleanup === undefined) return { ok: true, enabled: true };
    if (typeof cleanup !== "object" || cleanup === null || Array.isArray(cleanup))
      return { ok: false, reason: `invalid storageCleanup setting in ${settingsPath}` };
    const flag = (cleanup as { removeMergedClones?: unknown }).removeMergedClones;
    if (flag === undefined) return { ok: true, enabled: true };
    if (typeof flag !== "boolean")
      return { ok: false, reason: `invalid removeMergedClones setting in ${settingsPath}` };
    return { ok: true, enabled: flag };
  } catch (cause) {
    return { ok: false, reason: `cannot parse ${settingsPath}: ${errorText(cause)}` };
  }
}

function isRealDirectory(target: string): boolean {
  try {
    const stat = NodeFS.lstatSync(target);
    return !stat.isSymbolicLink() && stat.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Re-validates `rootReal` identity `(dev, ino)` and every intermediate path
 * segment from `rootReal` to `target` with `lstatSync` + `realpathSync` so a
 * symlink swap on any ancestor or leaf immediately fails closed.
 */
function assertSafeDescendant(
  rootReal: string,
  rootStat: { readonly dev: bigint; readonly ino: bigint },
  target: string,
  expectKind: "file" | "directory",
  foldCase: boolean,
): string | null {
  try {
    const currentRoot = NodeFS.lstatSync(rootReal, { bigint: true });
    if (
      currentRoot.isSymbolicLink() ||
      !currentRoot.isDirectory() ||
      currentRoot.dev !== rootStat.dev ||
      currentRoot.ino !== rootStat.ino
    )
      return null;

    const rel = NodePath.relative(rootReal, target);
    if (!rel || rel === "." || NodePath.isAbsolute(rel)) return null;
    const segments = rel.split(NodePath.sep);
    if (segments.some((seg) => seg.length === 0 || seg === "." || seg === "..")) return null;

    let current = rootReal;
    for (let i = 0; i < segments.length; i += 1) {
      current = NodePath.join(current, segments[i]!);
      const stat = NodeFS.lstatSync(current);
      if (stat.isSymbolicLink()) return null;
      const isLast = i === segments.length - 1;
      if (isLast) {
        if (expectKind === "file" ? !stat.isFile() : !stat.isDirectory()) return null;
      } else if (!stat.isDirectory()) {
        return null;
      }
    }

    const realTarget = NodeFS.realpathSync(current);
    if (realTarget === rootReal || !pathInside(rootReal, realTarget, foldCase)) return null;
    return realTarget;
  } catch {
    return null;
  }
}

function readVerificationCopyLastUsedMs(
  copy: string,
):
  | { readonly state: "missing" }
  | { readonly state: "ok"; readonly usedAtMs: number }
  | { readonly state: "unknown"; readonly reason: string } {
  const file = NodePath.join(copy, ".git", VERIFY_LAST_USED_FILE);
  try {
    const stat = NodeFS.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile())
      return { state: "unknown", reason: `${VERIFY_LAST_USED_FILE} is not a regular file` };
    const parsed = JSON.parse(NodeFS.readFileSync(file, "utf8")) as { usedAtMs?: unknown };
    if (typeof parsed.usedAtMs !== "number" || !Number.isFinite(parsed.usedAtMs))
      return { state: "unknown", reason: `invalid ${VERIFY_LAST_USED_FILE}` };
    return { state: "ok", usedAtMs: parsed.usedAtMs };
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return { state: "missing" };
    return {
      state: "unknown",
      reason: `cannot read ${VERIFY_LAST_USED_FILE}: ${errorText(cause)}`,
    };
  }
}

/**
 * Decides whether idle `node_modules` inside one `<home>/verify/<name>` copy
 * can be pruned. Returns null when the copy is not a real verification checkout
 * or has no prunable dependency installs. Never modifies anything on disk.
 */
export async function decideVerificationCopyDependencyPrune(
  copy: string,
  context: VerifyDependencyPruneContext,
  options: { readonly skipLockCheck?: boolean } = {},
): Promise<VerifyDependencyPruneDecision | null> {
  if (!isRealDirectory(copy) || !isRealDirectory(NodePath.join(copy, ".git"))) return null;
  const installs = await findDependencyInstalls(copy, "clone");
  if (installs.length === 0) return null;
  const keep = (reason: string): VerifyDependencyPruneDecision => ({
    copy,
    action: "keep",
    reason,
    installs,
  });

  if (!options.skipLockCheck) {
    const busy = heavyCheckBusyReason(context.heavyCheckPaths, context.probe);
    if (busy !== null) return keep(busy);
  }

  const verifyRoot = NodePath.dirname(copy);
  const owner = context.livePaths.find((live) =>
    live.paths.some(
      (livePath) =>
        pathInside(copy, livePath, context.foldCase) ||
        (pathInside(livePath, copy, context.foldCase) &&
          pathInside(verifyRoot, livePath, context.foldCase) &&
          !pathInside(livePath, verifyRoot, context.foldCase)),
    ),
  );
  if (owner !== undefined) return keep(`in use by ${owner.owner}`);
  if (context.processCwds === null) return keep("cannot list running processes");
  const cwd = context.processCwds.find((procCwd) => pathInside(copy, procCwd, context.foldCase));
  if (cwd !== undefined) return keep(`a process is working in ${cwd}`);
  const open = await (context.openFilesIn ?? hasOpenFilesIn)(copy);
  if (open !== false)
    return keep(open === null ? "cannot check for open files" : "a process has a file open in it");

  const idleMs = context.idleMs ?? VERIFY_DEPENDENCY_IDLE_MS;
  const timeOf = context.changedAt ?? changedAt;
  const recent = (at: number) =>
    keep(`changed ${hours(context.now - at)} ago, inside the ${hours(idleMs)} idle period`);

  const lastUsed = readVerificationCopyLastUsedMs(copy);
  if (lastUsed.state === "unknown") return keep(`age unknown: ${lastUsed.reason}`);
  if (lastUsed.state === "ok" && lastUsed.usedAtMs > context.now - idleMs)
    return keep(
      `used ${hours(context.now - lastUsed.usedAtMs)} ago, inside the ${hours(idleMs)} idle period`,
    );

  for (const install of installs) {
    for (const name of INSTALL_STATE_FILES) {
      try {
        const at = timeOf(NodeFS.lstatSync(NodePath.join(install, name)));
        if (at > context.now - idleMs) return recent(at);
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "ENOENT")
          return keep(`age unknown: cannot read ${name}: ${errorText(cause)}`);
      }
    }
  }

  const age = await changedAfter(copy, context.now - idleMs, timeOf);
  if (age.state === "unknown") return keep(`age unknown: ${age.reason}`);
  if (age.state === "changed") return recent(age.at);
  const newestMs =
    lastUsed.state === "ok" ? Math.max(age.newestMs, lastUsed.usedAtMs) : age.newestMs;
  return {
    copy,
    action: "prune",
    reason: `unused and unchanged for ${hours(context.now - newestMs)}`,
    installs,
  };
}

/** Plans dependency pruning across every `<home>/verify/<name>` checkout. Never mutates disk. */
export async function planVerificationCopyDependencyPrunes(
  home: string,
  context: VerifyDependencyPruneContext,
): Promise<ReadonlyArray<VerifyDependencyPruneDecision>> {
  let realHome: string;
  try {
    realHome = NodeFS.realpathSync(home);
  } catch {
    return [];
  }
  const decisions: Array<VerifyDependencyPruneDecision> = [];
  for (const gitDir of verificationCopyGitDirs(realHome)) {
    const copy = NodePath.dirname(gitDir);
    const decision = await decideVerificationCopyDependencyPrune(copy, context);
    if (decision !== null) decisions.push(decision);
  }
  return decisions;
}

/**
 * Acquires the machine-wide heavy-check lock non-blockingly, re-verifies every
 * guard under the lock, removes `.git/specwithcode-verify.json` first, and
 * removes the copy's `node_modules` directories while keeping the checkout.
 */
export async function pruneVerificationCopyDependencies(
  copy: string,
  context: VerifyDependencyPruneContext,
): Promise<VerifyDependencyPruneResult> {
  if (!isRealDirectory(copy) || !isRealDirectory(NodePath.join(copy, ".git")))
    return { copy, result: "skipped", removed: [], detail: "not a verification copy" };

  // Fail closed before touching the lock so unreadable/malformed lock or queue
  // state is never silently bypassed or unlinked by `tryAcquireHeavyCheckLock`.
  const preBusy = heavyCheckBusyReason(context.heavyCheckPaths, context.probe);
  if (preBusy !== null) return { copy, result: "skipped", removed: [], detail: preBusy };

  let lock: HeavyCheckRecord | null;
  try {
    lock = tryAcquireHeavyCheckLock({
      paths: context.heavyCheckPaths,
      label: "storage-cleanup",
      command: ["verify-dependencies", copy],
      cwd: copy,
      ...(context.probe ? { probe: context.probe } : {}),
    });
  } catch (cause) {
    return {
      copy,
      result: "skipped",
      removed: [],
      detail: `cannot acquire heavy-check lock: ${errorText(cause)}`,
    };
  }
  if (lock === null)
    return { copy, result: "skipped", removed: [], detail: "heavy-check gate is busy" };

  const removed: Array<string> = [];
  try {
    // Re-check queue strictly under our lock so a newly arrived or malformed
    // waiter ticket aborts cleanup before any disk mutation.
    const queueBusy = heavyCheckQueueBusyReason(context.heavyCheckPaths, context.probe);
    if (queueBusy !== null) return { copy, result: "skipped", removed, detail: queueBusy };

    const realVerify = NodeFS.realpathSync(NodePath.dirname(copy));
    const realCopy = NodeFS.realpathSync(copy);
    if (
      !isRealDirectory(NodePath.dirname(copy)) ||
      !isRealDirectory(copy) ||
      NodePath.dirname(realCopy) !== realVerify
    )
      return {
        copy,
        result: "skipped",
        removed,
        detail: "not a real folder inside verify/",
      };
    const copyStat = NodeFS.lstatSync(realCopy, { bigint: true });
    if (copyStat.isSymbolicLink() || !copyStat.isDirectory())
      return {
        copy,
        result: "skipped",
        removed,
        detail: "not a real folder inside verify/",
      };

    let activeContext: VerifyDependencyPruneContext = context;
    if (context.refreshContext) {
      const fresh = await context.refreshContext();
      if ("abortReason" in fresh)
        return { copy, result: "skipped", removed, detail: fresh.abortReason };
      activeContext = {
        ...context,
        livePaths: fresh.livePaths,
        processCwds: fresh.processCwds,
        now: fresh.now,
      };
    }

    const again = await decideVerificationCopyDependencyPrune(realCopy, activeContext, {
      skipLockCheck: true,
    });
    if (again === null) return { copy, result: "skipped", removed, detail: "nothing to prune" };
    if (again.action !== "prune")
      return {
        copy,
        result: "skipped",
        removed,
        detail: `changed since the check: ${again.reason}`,
      };

    const validInstalls: Array<string> = [];
    for (const install of again.installs) {
      if (NodePath.basename(install) !== "node_modules") continue;
      const safeInstall = assertSafeDescendant(
        realCopy,
        copyStat,
        install,
        "directory",
        activeContext.foldCase,
      );
      if (safeInstall === null) continue;
      validInstalls.push(safeInstall);
    }
    if (validInstalls.length === 0)
      return {
        copy,
        result: "skipped",
        removed,
        detail: "no install is a real folder inside the copy",
      };

    // Re-validate `.git` and `.git/specwithcode-verify.json` right before unlinking.
    const gitDir = NodePath.join(realCopy, ".git");
    if (
      assertSafeDescendant(realCopy, copyStat, gitDir, "directory", activeContext.foldCase) === null
    )
      return {
        copy,
        result: "failed",
        removed,
        detail: "verification copy .git changed or became a symlink",
      };

    // Crash-safe order: remove the install state marker BEFORE deleting `node_modules`
    // so an interrupted prune still forces a clean reinstall on the next `checks copy`.
    const stateFile = NodePath.join(gitDir, VERIFY_STATE_FILE);
    let hasStateFile = false;
    try {
      NodeFS.lstatSync(stateFile);
      hasStateFile = true;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT")
        return {
          copy,
          result: "failed",
          removed,
          detail: `cannot inspect ${VERIFY_STATE_FILE}: ${errorText(cause)}`,
        };
    }
    if (hasStateFile) {
      const safeStateFile = assertSafeDescendant(
        realCopy,
        copyStat,
        stateFile,
        "file",
        activeContext.foldCase,
      );
      if (safeStateFile === null)
        return {
          copy,
          result: "failed",
          removed,
          detail: `${VERIFY_STATE_FILE} changed or became a symlink`,
        };
      try {
        NodeFS.unlinkSync(safeStateFile);
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "ENOENT")
          return {
            copy,
            result: "failed",
            removed,
            detail: `cannot clear ${VERIFY_STATE_FILE}: ${errorText(cause)}`,
          };
      }
    }

    const removeDir = activeContext.removeDir ?? defaultRemoveDir;
    for (const install of validInstalls) {
      // Re-validate every path segment right before each individual removal.
      if (NodePath.basename(install) !== "node_modules") continue;
      const safeInstall = assertSafeDescendant(
        realCopy,
        copyStat,
        install,
        "directory",
        activeContext.foldCase,
      );
      if (safeInstall === null)
        return {
          copy,
          result: "failed",
          removed,
          detail: `refused to remove ${install}: path changed or became a symlink`,
        };
      await removeDir(safeInstall);
      removed.push(safeInstall);
    }
    return { copy, result: "pruned", removed };
  } catch (cause) {
    return { copy, result: "failed", removed, detail: errorText(cause) };
  } finally {
    releaseHeavyCheckLock(context.heavyCheckPaths, lock.id);
  }
}

export function collectInterruptedDownloads(
  baseDir: string,
  nowMs: number,
  olderThanMs: number,
): ReadonlyArray<{ readonly copy: string; readonly count: number; readonly bytes: number }> {
  return verificationCopyGitDirs(baseDir).flatMap((gitDir) => {
    const packs = findStaleGitPacks(gitDir, { olderThanMs, nowMs });
    if (packs.length === 0) return [];
    return [
      {
        copy: NodePath.dirname(gitDir),
        count: packs.length,
        bytes: packs.reduce((total, pack) => total + pack.bytes, 0),
      },
    ];
  });
}

export function sweepInterruptedDownloads(
  baseDir: string,
  nowMs: number,
  olderThanMs: number,
): {
  readonly removed: ReadonlyArray<{ readonly path: string; readonly bytes: number }>;
  readonly files: number;
} {
  let files = 0;
  const removed = verificationCopyGitDirs(baseDir).flatMap((gitDir) => {
    const packs = removeStaleGitPacks(gitDir, { olderThanMs, nowMs }).removed;
    if (packs.length === 0) return [];
    files += packs.length;
    return [
      {
        path: NodePath.dirname(gitDir),
        bytes: packs.reduce((total, pack) => total + pack.bytes, 0),
      },
    ];
  });
  return { removed, files };
}
