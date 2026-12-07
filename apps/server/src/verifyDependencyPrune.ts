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
import * as NodeCrypto from "node:crypto";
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
  preserveLegacyCustomInstallConfig,
  VERIFY_LAST_USED_FILE,
} from "./cli/verificationCopy.ts";
import {
  changedAfter,
  findDependencyInstalls,
  hasNestedGitBoundary,
  hasNestedGitInSubtree,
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

function isValidStartedAt(value: unknown): boolean {
  return value === null || (typeof value === "string" && value.trim().length > 0);
}

function isValidProcessIdentity(entry: {
  pid?: unknown;
  host?: unknown;
  startedAt?: unknown;
  childPid?: unknown;
  childStartedAt?: unknown;
}): boolean {
  return (
    typeof entry.pid === "number" &&
    Number.isInteger(entry.pid) &&
    entry.pid > 0 &&
    typeof entry.host === "string" &&
    entry.host.trim().length > 0 &&
    isValidStartedAt(entry.startedAt) &&
    (entry.childPid === undefined ||
      (typeof entry.childPid === "number" &&
        Number.isInteger(entry.childPid) &&
        entry.childPid > 0)) &&
    (entry.childStartedAt === undefined || isValidStartedAt(entry.childStartedAt))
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

interface PinnedSegment {
  readonly path: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly kind: "file" | "directory";
}

interface PinnedDescendant {
  readonly target: string;
  readonly segments: ReadonlyArray<PinnedSegment>;
}

/**
 * Pins `rootReal` identity `(dev, ino)` and every intermediate and leaf path
 * segment from `rootReal` to `target` with `lstatSync` + `realpathSync` so a
 * symlink swap OR directory replacement on any ancestor or leaf fails closed.
 */
function pinDescendant(
  rootReal: string,
  rootStat: { readonly dev: bigint; readonly ino: bigint },
  target: string,
  expectKind: "file" | "directory",
  foldCase: boolean,
): PinnedDescendant | null {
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
    const parts = rel.split(NodePath.sep);
    if (parts.some((seg) => seg.length === 0 || seg === "." || seg === "..")) return null;

    const segments: Array<PinnedSegment> = [];
    let current = rootReal;
    for (let i = 0; i < parts.length; i += 1) {
      current = NodePath.join(current, parts[i]!);
      const stat = NodeFS.lstatSync(current, { bigint: true });
      if (stat.isSymbolicLink()) return null;
      const isLast = i === parts.length - 1;
      const kind: "file" | "directory" = isLast ? expectKind : "directory";
      if (kind === "file" ? !stat.isFile() : !stat.isDirectory()) return null;
      segments.push({ path: current, dev: stat.dev, ino: stat.ino, kind });
    }

    const realTarget = NodeFS.realpathSync(current);
    if (realTarget === rootReal || !pathInside(rootReal, realTarget, foldCase)) return null;
    return { target: realTarget, segments };
  } catch {
    return null;
  }
}

/**
 * Re-verifies `rootReal` and every pinned `(dev, ino)` segment captured at
 * qualification time so neither a symlink swap nor an ordinary replacement
 * directory/file can pass validation.
 */
function verifyPinnedDescendant(
  rootReal: string,
  rootStat: { readonly dev: bigint; readonly ino: bigint },
  pinned: PinnedDescendant,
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

    for (const seg of pinned.segments) {
      const stat = NodeFS.lstatSync(seg.path, { bigint: true });
      if (stat.isSymbolicLink()) return null;
      if (seg.kind === "file" ? !stat.isFile() : !stat.isDirectory()) return null;
      if (stat.dev !== seg.dev || stat.ino !== seg.ino) return null;
    }

    const last = pinned.segments[pinned.segments.length - 1];
    if (!last) return null;
    const realTarget = NodeFS.realpathSync(last.path);
    if (realTarget === rootReal || !pathInside(rootReal, realTarget, foldCase)) return null;
    return realTarget;
  } catch {
    return null;
  }
}

function verifyStagedPin(
  rootReal: string,
  rootStat: { readonly dev: bigint; readonly ino: bigint },
  parentSegments: ReadonlyArray<PinnedSegment>,
  stagedPath: string,
  expectKind: "file" | "directory",
  dev: bigint,
  ino: bigint,
  foldCase: boolean,
): boolean {
  try {
    const currentRoot = NodeFS.lstatSync(rootReal, { bigint: true });
    if (
      currentRoot.isSymbolicLink() ||
      !currentRoot.isDirectory() ||
      currentRoot.dev !== rootStat.dev ||
      currentRoot.ino !== rootStat.ino
    )
      return false;

    for (const seg of parentSegments) {
      const stat = NodeFS.lstatSync(seg.path, { bigint: true });
      if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
      if (stat.dev !== seg.dev || stat.ino !== seg.ino) return false;
    }

    const stat = NodeFS.lstatSync(stagedPath, { bigint: true });
    if (stat.isSymbolicLink()) return false;
    if (expectKind === "file" ? !stat.isFile() : !stat.isDirectory()) return false;
    if (stat.dev !== dev || stat.ino !== ino) return false;
    const realStaged = NodeFS.realpathSync(stagedPath);
    const samePath = foldCase
      ? realStaged.toLowerCase() === stagedPath.toLowerCase()
      : realStaged === stagedPath;
    return samePath && realStaged !== rootReal && pathInside(rootReal, realStaged, foldCase);
  } catch {
    return false;
  }
}

function ownerBlockingCopy(
  copy: string,
  livePaths: ReadonlyArray<ScratchLivePath>,
  foldCase: boolean,
): ScratchLivePath | undefined {
  const verifyRoot = NodePath.dirname(copy);
  return livePaths.find((live) =>
    live.paths.some(
      (livePath) =>
        pathInside(copy, livePath, foldCase) ||
        (pathInside(livePath, copy, foldCase) &&
          pathInside(verifyRoot, livePath, foldCase) &&
          !pathInside(livePath, verifyRoot, foldCase)),
    ),
  );
}

function liveStateBusyReason(
  copy: string,
  livePaths: ReadonlyArray<ScratchLivePath>,
  processCwds: ReadonlyArray<string> | null,
  foldCase: boolean,
): string | null {
  const owner = ownerBlockingCopy(copy, livePaths, foldCase);
  if (owner !== undefined) return `in use by ${owner.owner}`;
  if (processCwds === null) return "cannot list running processes";
  const cwd = processCwds.find((procCwd) => pathInside(copy, procCwd, foldCase));
  if (cwd !== undefined) return `a process is working in ${cwd}`;
  return null;
}

function quarantinePathFor(target: string, prefix: string): string {
  return NodePath.join(
    NodePath.dirname(target),
    `${prefix}-${process.pid}-${NodeCrypto.randomBytes(6).toString("hex")}`,
  );
}

function restoreQuarantined(staged: string, original: string): void {
  try {
    if (!NodeFS.existsSync(original)) NodeFS.renameSync(staged, original);
  } catch {
    // Best-effort restore when a concurrent actor raced the rename.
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

interface EvaluatedVerificationCopyPrune {
  readonly decision: VerifyDependencyPruneDecision;
  readonly copyStat: { readonly dev: bigint; readonly ino: bigint };
  readonly pinnedGitDir: PinnedDescendant | null;
  readonly pinnedStateFile: PinnedDescendant | null;
  readonly stateFileUnsafe: boolean;
  readonly pinnedInstalls: ReadonlyArray<PinnedDescendant>;
}

async function evaluateVerificationCopyDependencyPrune(
  copy: string,
  context: VerifyDependencyPruneContext,
  options: { readonly skipLockCheck?: boolean } = {},
): Promise<EvaluatedVerificationCopyPrune | null> {
  if (!isRealDirectory(copy) || !isRealDirectory(NodePath.join(copy, ".git"))) return null;
  let realCopy: string;
  let copyStat: NodeFS.BigIntStats;
  try {
    realCopy = NodeFS.realpathSync(copy);
    copyStat = NodeFS.lstatSync(realCopy, { bigint: true });
    if (copyStat.isSymbolicLink() || !copyStat.isDirectory()) return null;
  } catch {
    return null;
  }

  const prePinned = new Map<string, PinnedDescendant>();
  let pinMismatch = false;
  const installs = await findDependencyInstalls(realCopy, "clone", {
    pinBeforeQualify: (install) => {
      if (NodePath.basename(install) !== "node_modules") {
        pinMismatch = true;
        return null;
      }
      const pinned = pinDescendant(realCopy, copyStat, install, "directory", context.foldCase);
      if (pinned === null) {
        pinMismatch = true;
        return null;
      }
      prePinned.set(install, pinned);
      return () => {
        const ok = verifyPinnedDescendant(realCopy, copyStat, pinned, context.foldCase) !== null;
        if (!ok) pinMismatch = true;
        return ok;
      };
    },
  });
  if (pinMismatch) {
    return {
      decision: {
        copy,
        action: "keep",
        reason: "dependency install path changed or became a symlink during qualification",
        installs: [...prePinned.keys()],
      },
      copyStat,
      pinnedGitDir: null,
      pinnedStateFile: null,
      stateFileUnsafe: false,
      pinnedInstalls: [],
    };
  }
  if (installs.length === 0) return null;

  // Pin `.git` and `.git/specwithcode-verify.json` alongside the pre-qualification
  // install pins, BEFORE `openFilesIn` and `changedAfter`, so any replacement or
  // symlink swap during slow scans fails closed on `(dev, ino)`.
  const pinnedGitDir = pinDescendant(
    realCopy,
    copyStat,
    NodePath.join(realCopy, ".git"),
    "directory",
    context.foldCase,
  );
  const stateFile = NodePath.join(realCopy, ".git", VERIFY_STATE_FILE);
  let pinnedStateFile: PinnedDescendant | null = null;
  let stateFileMissing = false;
  try {
    NodeFS.lstatSync(stateFile);
    pinnedStateFile = pinDescendant(realCopy, copyStat, stateFile, "file", context.foldCase);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") stateFileMissing = true;
  }

  const pinnedInstalls: Array<PinnedDescendant> = [];
  let unsafeInstall = false;
  for (const install of installs) {
    const pinned = prePinned.get(install);
    if (
      pinned === undefined ||
      verifyPinnedDescendant(realCopy, copyStat, pinned, context.foldCase) === null
    ) {
      unsafeInstall = true;
      break;
    }
    pinnedInstalls.push(pinned);
  }

  const stateFileUnsafe = !stateFileMissing && pinnedStateFile === null;
  const keep = (reason: string): EvaluatedVerificationCopyPrune => ({
    decision: { copy, action: "keep", reason, installs },
    copyStat,
    pinnedGitDir,
    pinnedStateFile,
    stateFileUnsafe,
    pinnedInstalls,
  });

  if (pinnedGitDir === null) return keep("verification copy .git is not a real directory");
  if (unsafeInstall || pinnedInstalls.length === 0)
    return keep("dependency install path is not a safe directory inside the copy");

  if (!options.skipLockCheck) {
    const busy = heavyCheckBusyReason(context.heavyCheckPaths, context.probe);
    if (busy !== null) return keep(busy);
  }

  const liveBusy = liveStateBusyReason(
    realCopy,
    context.livePaths,
    context.processCwds,
    context.foldCase,
  );
  if (liveBusy !== null) return keep(liveBusy);
  const open = await (context.openFilesIn ?? hasOpenFilesIn)(realCopy);
  if (open !== false)
    return keep(open === null ? "cannot check for open files" : "a process has a file open in it");

  const idleMs = context.idleMs ?? VERIFY_DEPENDENCY_IDLE_MS;
  const timeOf = context.changedAt ?? changedAt;
  const recent = (at: number) =>
    keep(`changed ${hours(context.now - at)} ago, inside the ${hours(idleMs)} idle period`);

  const lastUsed = readVerificationCopyLastUsedMs(realCopy);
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

  const age = await changedAfter(realCopy, context.now - idleMs, timeOf);
  if (age.state === "unknown") return keep(`age unknown: ${age.reason}`);
  if (age.state === "changed") return recent(age.at);
  const newestMs =
    lastUsed.state === "ok" ? Math.max(age.newestMs, lastUsed.usedAtMs) : age.newestMs;
  return {
    decision: {
      copy,
      action: "prune",
      reason: `unused and unchanged for ${hours(context.now - newestMs)}`,
      installs,
    },
    copyStat,
    pinnedGitDir,
    pinnedStateFile,
    stateFileUnsafe,
    pinnedInstalls,
  };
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
  const evaluated = await evaluateVerificationCopyDependencyPrune(copy, context, options);
  if (evaluated === null) return null;
  if (evaluated.stateFileUnsafe)
    return {
      ...evaluated.decision,
      action: "keep",
      reason: `${VERIFY_STATE_FILE} is not a real file inside the copy`,
    };
  return evaluated.decision;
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
      skipQueuePrune: true,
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

    const evaluated = await evaluateVerificationCopyDependencyPrune(realCopy, activeContext, {
      skipLockCheck: true,
    });
    if (evaluated === null) return { copy, result: "skipped", removed, detail: "nothing to prune" };
    if (evaluated.decision.action !== "prune")
      return {
        copy,
        result: "skipped",
        removed,
        detail: `changed since the check: ${evaluated.decision.reason}`,
      };

    // Final mutation boundary: re-check queue tickets, live thread/worktree/process
    // state, recent-use stamp, and every pinned `(dev, ino)` chain AFTER the slow
    // `openFilesIn` and `changedAfter` scans finish and BEFORE touching disk.
    const lateQueueBusy = heavyCheckQueueBusyReason(context.heavyCheckPaths, context.probe);
    if (lateQueueBusy !== null) return { copy, result: "skipped", removed, detail: lateQueueBusy };

    if (context.refreshContext) {
      const fresh = await context.refreshContext();
      if ("abortReason" in fresh)
        return { copy, result: "skipped", removed, detail: fresh.abortReason };
      const freshBusy = liveStateBusyReason(
        realCopy,
        fresh.livePaths,
        fresh.processCwds,
        activeContext.foldCase,
      );
      if (freshBusy !== null)
        return {
          copy,
          result: "skipped",
          removed,
          detail: `changed since the check: ${freshBusy}`,
        };
      const idleMs = activeContext.idleMs ?? VERIFY_DEPENDENCY_IDLE_MS;
      const freshLastUsed = readVerificationCopyLastUsedMs(realCopy);
      if (freshLastUsed.state === "unknown")
        return {
          copy,
          result: "skipped",
          removed,
          detail: `changed since the check: age unknown: ${freshLastUsed.reason}`,
        };
      if (freshLastUsed.state === "ok" && freshLastUsed.usedAtMs > fresh.now - idleMs)
        return {
          copy,
          result: "skipped",
          removed,
          detail: `changed since the check: used ${hours(fresh.now - freshLastUsed.usedAtMs)} ago, inside the ${hours(idleMs)} idle period`,
        };

      // Re-check queue tickets AFTER awaiting `refreshContext` so a waiter that
      // arrived during the refresh aborts cleanly before touching the state marker.
      const postRefreshQueueBusy = heavyCheckQueueBusyReason(
        context.heavyCheckPaths,
        context.probe,
      );
      if (postRefreshQueueBusy !== null)
        return { copy, result: "skipped", removed, detail: postRefreshQueueBusy };
    }

    const { copyStat, pinnedGitDir, pinnedStateFile, stateFileUnsafe, pinnedInstalls } = evaluated;
    if (
      pinnedGitDir === null ||
      verifyPinnedDescendant(realCopy, copyStat, pinnedGitDir, activeContext.foldCase) === null
    )
      return {
        copy,
        result: "failed",
        removed,
        detail: "verification copy .git changed or became a symlink",
      };

    const stateFile = NodePath.join(realCopy, ".git", VERIFY_STATE_FILE);
    if (stateFileUnsafe)
      return {
        copy,
        result: "failed",
        removed,
        detail: `${VERIFY_STATE_FILE} changed or became a symlink`,
      };
    if (pinnedStateFile !== null) {
      if (
        verifyPinnedDescendant(realCopy, copyStat, pinnedStateFile, activeContext.foldCase) === null
      )
        return {
          copy,
          result: "failed",
          removed,
          detail: `${VERIFY_STATE_FILE} changed or became a symlink`,
        };
    } else {
      try {
        NodeFS.lstatSync(stateFile);
        return {
          copy,
          result: "skipped",
          removed,
          detail: `changed since the check: ${VERIFY_STATE_FILE} appeared`,
        };
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "ENOENT")
          return {
            copy,
            result: "failed",
            removed,
            detail: `cannot inspect ${VERIFY_STATE_FILE}: ${errorText(cause)}`,
          };
      }
    }

    for (const pinnedInstall of pinnedInstalls) {
      if (
        verifyPinnedDescendant(realCopy, copyStat, pinnedInstall, activeContext.foldCase) === null
      )
        return {
          copy,
          result: "failed",
          removed,
          detail: `refused to remove ${pinnedInstall.target}: path changed or became a symlink`,
        };
    }

    // Transactional quarantine order:
    // 1. Quarantine `specwithcode-verify.json` (without unlinking yet).
    // 2. Quarantine and async-verify ALL `node_modules` installs (checking
    //    pinned identity and nested `.git` checkouts).
    // 3. If ANY pre-deletion check fails, restore both all quarantined installs
    //    AND `specwithcode-verify.json` so a subsequent `checks run` does not
    //    see missing state and run `npm ci` over a restored nested worktree.
    // 4. Only once every install is safely quarantined and clean, unlink
    //    `specwithcode-verify.json` before deleting the quarantined installs so
    //    an interrupted deletion forces a clean reinstall.
    let stagedState: {
      readonly original: string;
      readonly staged: string;
      readonly parentSegments: ReadonlyArray<PinnedSegment>;
      readonly dev: bigint;
      readonly ino: bigint;
    } | null = null;
    const stagedInstalls: Array<{
      readonly original: string;
      readonly staged: string;
      readonly parentSegments: ReadonlyArray<PinnedSegment>;
      readonly dev: bigint;
      readonly ino: bigint;
    }> = [];
    let deleteCursor = 0;

    const rollbackStaged = (fromInstallIndex = 0): void => {
      for (let i = stagedInstalls.length - 1; i >= fromInstallIndex; i -= 1) {
        const entry = stagedInstalls[i]!;
        if (
          verifyStagedPin(
            realCopy,
            copyStat,
            entry.parentSegments,
            entry.staged,
            "directory",
            entry.dev,
            entry.ino,
            activeContext.foldCase,
          )
        )
          restoreQuarantined(entry.staged, entry.original);
      }
      if (fromInstallIndex === 0 && stagedState !== null) {
        if (
          verifyStagedPin(
            realCopy,
            copyStat,
            stagedState.parentSegments,
            stagedState.staged,
            "file",
            stagedState.dev,
            stagedState.ino,
            activeContext.foldCase,
          )
        )
          restoreQuarantined(stagedState.staged, stagedState.original);
        stagedState = null;
      }
    };

    try {
      if (pinnedStateFile !== null) {
        const safeStateFile = verifyPinnedDescendant(
          realCopy,
          copyStat,
          pinnedStateFile,
          activeContext.foldCase,
        );
        const stateLeaf = pinnedStateFile.segments[pinnedStateFile.segments.length - 1];
        if (safeStateFile === null || stateLeaf === undefined)
          return {
            copy,
            result: "failed",
            removed,
            detail: `${VERIFY_STATE_FILE} changed or became a symlink`,
          };
        const gitSeg = pinnedStateFile.segments[0];
        let gitStillPinned = false;
        if (gitSeg !== undefined) {
          try {
            const gitStat = NodeFS.lstatSync(NodePath.join(realCopy, ".git"), { bigint: true });
            gitStillPinned =
              !gitStat.isSymbolicLink() &&
              gitStat.isDirectory() &&
              gitStat.dev === gitSeg.dev &&
              gitStat.ino === gitSeg.ino;
          } catch {
            gitStillPinned = false;
          }
        }
        if (!gitStillPinned) {
          return {
            copy,
            result: "failed",
            removed,
            detail: `.git changed or became a symlink before preserving install config`,
          };
        }
        // Publish persistent custom install provenance BEFORE renaming canonical
        // specwithcode-verify.json so an interruption between rename and unlink
        // never hides legacy custom install provenance.
        const preserved = preserveLegacyCustomInstallConfig(realCopy, {
          statePath: safeStateFile,
          expectedStatePin: { dev: stateLeaf.dev, ino: stateLeaf.ino },
        });
        if (!preserved.ok) {
          return {
            copy,
            result: "failed",
            removed,
            detail: `cannot preserve install provenance before prune: ${preserved.reason}`,
          };
        }
        const stagedStatePath = quarantinePathFor(safeStateFile, ".specwithcode-verify-unlink");
        try {
          NodeFS.renameSync(safeStateFile, stagedStatePath);
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== "ENOENT")
            return {
              copy,
              result: "failed",
              removed,
              detail: `cannot clear ${VERIFY_STATE_FILE}: ${errorText(cause)}`,
            };
        }
        if (NodeFS.existsSync(stagedStatePath)) {
          const stateParentSegments = pinnedStateFile.segments.slice(0, -1);
          if (
            !verifyStagedPin(
              realCopy,
              copyStat,
              stateParentSegments,
              stagedStatePath,
              "file",
              stateLeaf.dev,
              stateLeaf.ino,
              activeContext.foldCase,
            )
          ) {
            return {
              copy,
              result: "failed",
              removed,
              detail: `${VERIFY_STATE_FILE} changed or became a symlink`,
            };
          }
          stagedState = {
            original: safeStateFile,
            staged: stagedStatePath,
            parentSegments: stateParentSegments,
            dev: stateLeaf.dev,
            ino: stateLeaf.ino,
          };
        }
      }

      for (const pinnedInstall of pinnedInstalls) {
        const safeInstall = verifyPinnedDescendant(
          realCopy,
          copyStat,
          pinnedInstall,
          activeContext.foldCase,
        );
        const installLeaf = pinnedInstall.segments[pinnedInstall.segments.length - 1];
        if (safeInstall === null || installLeaf === undefined) {
          rollbackStaged(0);
          return {
            copy,
            result: "failed",
            removed,
            detail: `refused to remove ${pinnedInstall.target}: path changed or became a symlink`,
          };
        }
        if (await hasNestedGitBoundary(realCopy, safeInstall)) {
          rollbackStaged(0);
          return {
            copy,
            result: "failed",
            removed,
            detail: `refused to remove ${pinnedInstall.target}: crosses a nested git boundary`,
          };
        }
        // Re-verify the full pinned ancestor chain and leaf synchronously after
        // the async nested-git boundary walk so a symlink swap cannot redirect
        // the quarantine rename outside `realCopy`.
        if (
          verifyPinnedDescendant(realCopy, copyStat, pinnedInstall, activeContext.foldCase) !==
          safeInstall
        ) {
          rollbackStaged(0);
          return {
            copy,
            result: "failed",
            removed,
            detail: `refused to remove ${pinnedInstall.target}: path changed or became a symlink`,
          };
        }

        const stagedInstall = quarantinePathFor(safeInstall, ".specwithcode-prune");
        const installParentSegments = pinnedInstall.segments.slice(0, -1);
        try {
          NodeFS.renameSync(safeInstall, stagedInstall);
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code === "ENOENT") continue;
          rollbackStaged(0);
          return {
            copy,
            result: "failed",
            removed,
            detail: `cannot quarantine ${pinnedInstall.target}: ${errorText(cause)}`,
          };
        }
        const stagedEntry = {
          original: safeInstall,
          staged: stagedInstall,
          parentSegments: installParentSegments,
          dev: installLeaf.dev,
          ino: installLeaf.ino,
        };
        stagedInstalls.push(stagedEntry);

        if (
          !verifyStagedPin(
            realCopy,
            copyStat,
            stagedEntry.parentSegments,
            stagedEntry.staged,
            "directory",
            stagedEntry.dev,
            stagedEntry.ino,
            activeContext.foldCase,
          )
        ) {
          rollbackStaged(0);
          return {
            copy,
            result: "failed",
            removed,
            detail: `refused to remove ${pinnedInstall.target}: path changed or became a symlink`,
          };
        }
      }

      // Check open file handles right after quarantining all installs (before
      // scanning subtrees) so any process with an existing open handle is
      // caught immediately and rolled back.
      const openFilesCheck = activeContext.openFilesIn ?? hasOpenFilesIn;
      const openAfterQuarantine = await openFilesCheck(realCopy);
      if (openAfterQuarantine !== false) {
        rollbackStaged(0);
        return {
          copy,
          result: "skipped",
          removed,
          detail:
            openAfterQuarantine === null
              ? "changed since the check: could not check for open files"
              : "changed since the check: files are open in it",
        };
      }

      // Scan every quarantined install (including the last) after the
      // post-quarantine open-file check, then re-verify open files before
      // crossing the destructive commit boundary.
      for (const entry of stagedInstalls) {
        if (
          !verifyStagedPin(
            realCopy,
            copyStat,
            entry.parentSegments,
            entry.staged,
            "directory",
            entry.dev,
            entry.ino,
            activeContext.foldCase,
          )
        ) {
          rollbackStaged(0);
          return {
            copy,
            result: "failed",
            removed,
            detail: `refused to remove ${entry.original}: quarantined directory changed`,
          };
        }
        if (await hasNestedGitInSubtree(entry.staged)) {
          rollbackStaged(0);
          return {
            copy,
            result: "failed",
            removed,
            detail: `refused to remove ${entry.original}: contains a nested git checkout`,
          };
        }
      }

      const openBeforeCommit = await openFilesCheck(realCopy);
      if (openBeforeCommit !== false) {
        rollbackStaged(0);
        return {
          copy,
          result: "skipped",
          removed,
          detail:
            openBeforeCommit === null
              ? "changed since the check: could not check for open files"
              : "changed since the check: files are open in it",
        };
      }

      // Synchronous pre-commit gate (zero awaits before unlinking verify state):
      // confirm queue is idle, every staged install still matches its pinned
      // (dev, ino) and ancestor chain, and staged verify state is intact.
      const preCommitQueueBusy = heavyCheckQueueBusyReason(context.heavyCheckPaths, context.probe);
      if (preCommitQueueBusy !== null) {
        rollbackStaged(0);
        return { copy, result: "failed", removed, detail: preCommitQueueBusy };
      }
      for (const entry of stagedInstalls) {
        if (
          !verifyStagedPin(
            realCopy,
            copyStat,
            entry.parentSegments,
            entry.staged,
            "directory",
            entry.dev,
            entry.ino,
            activeContext.foldCase,
          )
        ) {
          rollbackStaged(0);
          return {
            copy,
            result: "failed",
            removed,
            detail: `refused to remove ${entry.original}: quarantined directory changed`,
          };
        }
      }

      if (stagedState !== null) {
        if (
          !verifyStagedPin(
            realCopy,
            copyStat,
            stagedState.parentSegments,
            stagedState.staged,
            "file",
            stagedState.dev,
            stagedState.ino,
            activeContext.foldCase,
          )
        ) {
          rollbackStaged(0);
          return {
            copy,
            result: "failed",
            removed,
            detail: `${VERIFY_STATE_FILE} changed or became a symlink`,
          };
        }
        try {
          NodeFS.unlinkSync(stagedState.staged);
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== "ENOENT") {
            rollbackStaged(0);
            return {
              copy,
              result: "failed",
              removed,
              detail: `cannot clear ${VERIFY_STATE_FILE}: ${errorText(cause)}`,
            };
          }
        }
        stagedState = null;
      }

      const removeDir = activeContext.removeDir ?? defaultRemoveDir;
      for (let i = 0; i < stagedInstalls.length; i += 1) {
        if (i > 0) {
          const openBeforeInstall = await openFilesCheck(realCopy);
          if (openBeforeInstall !== false) {
            rollbackStaged(i);
            return {
              copy,
              result: "failed",
              removed,
              detail:
                openBeforeInstall === null
                  ? "changed since the check: could not check for open files"
                  : "changed since the check: files are open in it",
            };
          }
          const midQueueBusy = heavyCheckQueueBusyReason(context.heavyCheckPaths, context.probe);
          if (midQueueBusy !== null) {
            rollbackStaged(i);
            return {
              copy,
              result: "failed",
              removed,
              detail: midQueueBusy,
            };
          }
        }
        const entry = stagedInstalls[i]!;
        if (
          !verifyStagedPin(
            realCopy,
            copyStat,
            entry.parentSegments,
            entry.staged,
            "directory",
            entry.dev,
            entry.ino,
            activeContext.foldCase,
          )
        ) {
          rollbackStaged(i + 1);
          return {
            copy,
            result: "failed",
            removed,
            detail: `refused to remove ${entry.original}: quarantined directory changed`,
          };
        }
        deleteCursor = i + 1;
        await removeDir(entry.staged);
        removed.push(entry.original);
      }
      return { copy, result: "pruned", removed };
    } catch (cause) {
      rollbackStaged(deleteCursor);
      return { copy, result: "failed", removed, detail: errorText(cause) };
    }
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
