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
import {
  changedAfter,
  findDependencyInstalls,
  hasOpenFilesIn,
  IDLE_DEPENDENCIES_MS,
  INSTALL_STATE_FILES,
} from "./mergedCloneSweep.ts";
import { changedAt, errorText, pathInside, type ScratchLivePath } from "./scratchPrune.ts";
import { verificationCopyGitDirs } from "./staleGitPacks.ts";

/** Written inside `<copy>/.git/` by `ensureVerificationCopy` after installing dependencies. */
export const VERIFY_STATE_FILE = "specwithcode-verify.json";
/** A verification copy's `node_modules` goes after a day of inactivity. */
export const VERIFY_DEPENDENCY_IDLE_MS = IDLE_DEPENDENCIES_MS;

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

/**
 * Non-mutating check of the machine-wide heavy-check lock and queue.
 * Returns a human reason when the gate is busy or cannot be safely inspected,
 * or null when free. Fails closed on unreadable lock/queue files.
 */
export function heavyCheckBusyReason(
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
        typeof parsed.pid === "number" &&
        typeof parsed.host === "string" &&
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
  }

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
      if (typeof parsed.pid !== "number" || typeof parsed.host !== "string")
        return "heavy-check queue has an unreadable ticket";
      if (holderAlive({ ...parsed, name } as HeavyCheckTicket, probe))
        return "another caller is waiting on the heavy-check gate";
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") continue;
      return "heavy-check queue has an unreadable ticket";
    }
  }
  return null;
}

function isRealDirectory(target: string): boolean {
  try {
    return NodeFS.lstatSync(target).isDirectory();
  } catch {
    return false;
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
  return {
    copy,
    action: "prune",
    reason: `unused and unchanged for ${hours(context.now - age.newestMs)}`,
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

    const again = await decideVerificationCopyDependencyPrune(realCopy, context, {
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
      if (
        NodePath.basename(install) !== "node_modules" ||
        !isRealDirectory(install) ||
        NodeFS.realpathSync(install) !== install ||
        !pathInside(realCopy, install, false)
      )
        continue;
      validInstalls.push(install);
    }
    if (validInstalls.length === 0)
      return {
        copy,
        result: "skipped",
        removed,
        detail: "no install is a real folder inside the copy",
      };

    // Crash-safe order: remove the install state marker BEFORE deleting `node_modules`
    // so an interrupted prune still forces a clean reinstall on the next `checks copy`.
    const stateFile = NodePath.join(realCopy, ".git", VERIFY_STATE_FILE);
    try {
      NodeFS.unlinkSync(stateFile);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT")
        return {
          copy,
          result: "failed",
          removed,
          detail: `cannot clear ${VERIFY_STATE_FILE}: ${errorText(cause)}`,
        };
    }

    for (const install of validInstalls) {
      await NodeFS.promises.rm(install, { recursive: true });
      removed.push(install);
    }
    return { copy, result: "pruned", removed };
  } catch (cause) {
    return { copy, result: "failed", removed, detail: errorText(cause) };
  } finally {
    releaseHeavyCheckLock(context.heavyCheckPaths, lock.id);
  }
}
