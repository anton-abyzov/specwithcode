// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- drives git and the package manager as child processes over one folder on disk.
/**
 * One reusable verification copy per repository and app home, behind
 * `specweave-studio checks copy`.
 *
 * With worktrees off, agents that wanted a clean tree to verify in cloned the
 * repository per thread: 27 copies in a week on one machine, 13 with their
 * own `node_modules`. This keeps a single copy at `<home>/verify/<name>`,
 * moves it to the requested commit, and installs dependencies only when the
 * lockfile differs from the one of the last install.
 *
 * The copy's working tree is never cleaned for the caller: uncommitted or
 * untracked files in it refuse the move and are listed instead. Only Git's
 * own leftover download files in its `.git` are removed (see staleGitPacks).
 *
 * @module verificationCopy
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { studioDefaultHome } from "@specweave-studio/shared/studioIdentity";

import { normalizeRemoteUrl } from "../mergedCloneSweep.ts";
import { pathInside } from "../scratchPrune.ts";
import { CHECKS_COPY_STALE_PACK_MS, removeStaleGitPacks } from "../staleGitPacks.ts";

/** Replaces the detected install command (tests, unusual repositories). Run through the shell in the copy. */
export const VERIFICATION_INSTALL_COMMAND_ENV = "STUDIO_CHECKS_INSTALL_COMMAND";

/** Inside the copy's `.git`, so it is never part of the working tree. */
const STATE_FILE = "specwithcode-verify.json";
/** Records the latest successful `checks copy` / `checks run` use, even when no checkout file changed. */
export const VERIFY_LAST_USED_FILE = "specwithcode-verify-used.json";

export class VerificationCopyError extends Error {
  readonly kind: "dirty" | "busy" | "failed";
  constructor(kind: "dirty" | "busy" | "failed", message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface VerificationCopyResult {
  readonly path: string;
  readonly commit: string;
  readonly created: boolean;
  /** HEAD changed in this call. */
  readonly moved: boolean;
  readonly installed: boolean;
}

export interface VerificationCopyOptions {
  /** A local checkout or a clone URL. */
  readonly source: string;
  /** Branch, tag or commit; the source's HEAD (or the remote's default branch) when absent. */
  readonly ref?: string | undefined;
  /** The app home: the copy lives at `<home>/verify/<name>`. */
  readonly home: string;
  readonly env?: NodeJS.ProcessEnv;
  /**
   * Called before anything in the copy changes (checkout or install), with
   * the work to do under the heavy-check gate. It throws to refuse.
   */
  readonly exclusive?: <A>(work: () => A) => A;
  readonly log?: (line: string) => void;
  /** Milliseconds since the epoch; tests move it to age leftover download files. */
  readonly now?: () => number;
}

const formatBytes = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;

/**
 * Removes the temporary packs and objects that failed or stopped fetches left
 * in the copy's `.git`. Each failed `git gc --auto` used to leave a full-size
 * pack there; one copy collected 79 GiB. Nothing here may fail the command.
 */
function removeLeftoverDownloads(copy: string, nowMs: number, log: (line: string) => void): void {
  try {
    const result = removeStaleGitPacks(NodePath.join(copy, ".git"), {
      olderThanMs: CHECKS_COPY_STALE_PACK_MS,
      nowMs,
    });
    if (result.removed.length > 0)
      log(
        `checks: removed ${result.removed.length} leftover download files (${formatBytes(result.bytes)}) from ${copy}`,
      );
    if (result.failed.length > 0)
      log(`checks: could not remove ${result.failed.length} leftover download files from ${copy}`);
  } catch {
    // Cleaning is a courtesy; the copy works with the files in place.
  }
}

function git(cwd: string, args: ReadonlyArray<string>, env?: NodeJS.ProcessEnv): string {
  try {
    return NodeChildProcess.execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: { ...(env ?? process.env), GIT_TERMINAL_PROMPT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    }).trim();
  } catch (cause) {
    const stderr = String((cause as { stderr?: unknown }).stderr ?? "").trim();
    throw new VerificationCopyError(
      "failed",
      `git ${args.join(" ")} failed in ${cwd}: ${stderr || (cause as Error).message}`,
    );
  }
}

const gitOrNull = (cwd: string, args: ReadonlyArray<string>, env?: NodeJS.ProcessEnv) => {
  try {
    return git(cwd, args, env);
  } catch {
    return null;
  }
};

/** `owner/name.git`, `git@host:owner/name` or a path: the last segment without `.git`. */
export function repositoryName(urlOrPath: string): string {
  const last =
    urlOrPath
      .replace(/[\\/]+$/, "")
      .split(/[\\/:]/)
      .pop() ?? "";
  const name = last.replace(/\.git$/i, "").replaceAll(/[^A-Za-z0-9._-]/g, "-");
  return name.length === 0 || name === "." || name === ".." ? "repository" : name;
}

/**
 * Ports a scheme always uses when none is written, so naming one changes
 * nothing. SSH is absent: without a written port it takes the `Port` from
 * ssh_config, so a written `:22` may reach another server than none, and a
 * separate copy is the safe answer.
 */
const DEFAULT_PORTS: Readonly<Record<string, string>> = {
  http: "80",
  https: "443",
  git: "9418",
};

/**
 * One spelling of an origin: `normalizeRemoteUrl` (host and path, `.git`, case
 * and scheme aside, as git hosts serve one repository over HTTPS and SSH) plus
 * any written port but the scheme's fixed default, with its protocol, as it
 * may name another server. The port is read as written: URL would also drop it, but only for
 * http and https.
 */
function originIdentity(url: string): string {
  const trimmed = url.trim();
  // A path on this machine is its own repository: `/work/widgets` and
  // `/work/widgets.git` are two, so nothing is stripped. Three entries keep it
  // apart from any URL's two. Only `file://` is local: Git reads `file:/x` as
  // SSH to a host named `file`.
  if (/^file:\/\//i.test(trimmed) || /^(?:[\\/]|[A-Za-z]:[\\/]|\.\.?[\\/])/.test(trimmed))
    return JSON.stringify(["path", trimmed.replace(/^file:\/\//i, "").replace(/[\\/]+$/, ""), ""]);
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(trimmed)?.[1]?.toLowerCase() ?? "";
  const authority = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/]*)/.exec(trimmed)?.[1] ?? "";
  const host = authority.slice(authority.lastIndexOf("@") + 1);
  const written = /(?:^\[[^\]]*\]|^[^:[\]]*):(\d+)$/.exec(host)?.[1] ?? "";
  const port = written === "" ? "" : String(Number(written));
  const named = port !== "" && port !== DEFAULT_PORTS[scheme];
  // The same port under SSH and HTTPS can be two servers, so a written port is
  // keyed with its protocol; ssh, git+ssh and ssh+git are one protocol. A JSON
  // tuple keeps a path that spells a port suffix from matching a real port.
  const protocol = /(^|\+)ssh(\+|$)/.test(scheme) ? "ssh" : scheme;
  return JSON.stringify([normalizeRemoteUrl(trimmed), named ? `${protocol}:${port}` : ""]);
}

/**
 * The folder for a repository's copy. The first repository with a name keeps
 * `<home>/verify/<name>`, so existing copies never move. Another repository
 * with the same name (`org-a/tool` after `org-b/tool`) gets
 * `<name>-<hash of its origin>` instead of repointing the first copy's remote,
 * and a longer hash when that folder holds yet another repository. Every
 * folder is reused only for the same origin. `identity` is the origin URL, or
 * the local path of a source without one.
 */
export function verificationCopyPath(
  home: string,
  identity: string,
  env?: NodeJS.ProcessEnv,
): string {
  const name = repositoryName(identity);
  const wanted = originIdentity(identity);
  const hash = NodeCrypto.createHash("sha256").update(wanted).digest("hex");
  const candidates = [
    name,
    `${name}-${hash.slice(0, 8)}`,
    `${name}-${hash.slice(0, 16)}`,
    `${name}-${hash}`,
  ];
  for (const [index, candidate] of candidates.entries()) {
    const folder = NodePath.join(home, "verify", candidate);
    if (!NodeFS.existsSync(folder)) return folder;
    if (!NodeFS.existsSync(NodePath.join(folder, ".git"))) {
      // The plain folder keeps its old refusal ("exists and is not a git checkout").
      if (index === 0) return folder;
      continue;
    }
    const held =
      gitOrNull(folder, ["remote", "get-url", "origin"], env) ??
      gitOrNull(folder, ["remote", "get-url", "source"], env);
    if (held !== null && originIdentity(held) === wanted) return folder;
  }
  throw new VerificationCopyError(
    "failed",
    `Every verification copy folder for ${name} under ${NodePath.join(home, "verify")} holds another repository.`,
  );
}

const isLocalPath = (source: string) =>
  !/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(source) && !/^[^/\\]+@[^/\\]+:/.test(source);

interface InstallPlan {
  readonly lockfileHash: string | null;
  readonly command: string | null;
}

const KNOWN_INSTALLERS: ReadonlyArray<readonly [string, string, string]> = [
  ["pnpm", "pnpm-lock.yaml", "pnpm install --frozen-lockfile"],
  ["npm", "package-lock.json", "npm ci"],
  ["yarn", "yarn.lock", "yarn install --immutable"],
  ["bun", "bun.lock", "bun install --frozen-lockfile"],
];

/** The install command for the copy's `packageManager`, and its lockfile's hash. */
export function installPlan(copy: string, env: NodeJS.ProcessEnv = process.env): InstallPlan {
  let manager = "";
  try {
    const manifest = JSON.parse(NodeFS.readFileSync(NodePath.join(copy, "package.json"), "utf8"));
    manager = String(manifest.packageManager ?? "").split("@")[0] ?? "";
  } catch {
    // No package.json: nothing to install unless a lockfile says otherwise.
  }
  const exists = (file: string) => NodeFS.existsSync(NodePath.join(copy, file));
  const match =
    KNOWN_INSTALLERS.find(([name, lockfile]) => name === manager && exists(lockfile)) ??
    KNOWN_INSTALLERS.find(([, lockfile]) => exists(lockfile));
  if (match === undefined) return { lockfileHash: null, command: null };
  const hash = NodeCrypto.createHash("sha256")
    .update(NodeFS.readFileSync(NodePath.join(copy, match[1])))
    .digest("hex");
  const override = env[VERIFICATION_INSTALL_COMMAND_ENV]?.trim();
  return { lockfileHash: hash, command: override || match[2] };
}

function readRegularFileBoundedSync(
  filePath: string,
  maxBytes: number,
  expectedPin?: { readonly dev: bigint; readonly ino: bigint },
):
  | { readonly ok: true; readonly content: string }
  | { readonly ok: false; readonly code?: string; readonly reason: string } {
  const flags =
    NodeFS.constants.O_RDONLY |
    (NodeFS.constants.O_NOFOLLOW ?? 0) |
    (NodeFS.constants.O_NONBLOCK ?? 0);
  let fd: number;
  try {
    fd = NodeFS.openSync(filePath, flags);
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    return {
      ok: false,
      ...(code !== undefined ? { code } : {}),
      reason:
        code === "ELOOP"
          ? `${NodePath.basename(filePath)} is a symlink`
          : `cannot open ${NodePath.basename(filePath)}: ${(cause as Error).message}`,
    };
  }
  try {
    const stat = NodeFS.fstatSync(fd, { bigint: true });
    if (!stat.isFile()) {
      return { ok: false, reason: `${NodePath.basename(filePath)} is not a regular file` };
    }
    if (
      expectedPin !== undefined &&
      (stat.dev !== expectedPin.dev || stat.ino !== expectedPin.ino)
    ) {
      return { ok: false, reason: `${NodePath.basename(filePath)} changed during inspection` };
    }
    if (stat.size > BigInt(maxBytes)) {
      return {
        ok: false,
        reason: `${NodePath.basename(filePath)} exceeds ${maxBytes} bytes`,
      };
    }
    const chunks: Array<Buffer> = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(Math.min(Math.max(Number(stat.size), 1), 16_384));
    while (true) {
      const read = NodeFS.readSync(fd, buf, 0, buf.length, null);
      if (read === 0) break;
      total += read;
      if (total > maxBytes) {
        return {
          ok: false,
          reason: `${NodePath.basename(filePath)} exceeds ${maxBytes} bytes`,
        };
      }
      chunks.push(Buffer.from(buf.subarray(0, read)));
    }
    return { ok: true, content: Buffer.concat(chunks, total).toString("utf8") };
  } catch (cause) {
    return {
      ok: false,
      reason: `cannot read ${NodePath.basename(filePath)}: ${(cause as Error).message}`,
    };
  } finally {
    NodeFS.closeSync(fd);
  }
}

/**
 * Derives the default install command for `copy` without following symlinks or
 * opening/hashing lockfiles (so a symlinked or FIFO lockfile fails closed
 * immediately instead of blocking under the heavy-check lock).
 */
function defaultInstallCommandSafe(
  copy: string,
):
  | { readonly ok: true; readonly command: string | null }
  | { readonly ok: false; readonly reason: string } {
  let manager = "";
  const manifest = readRegularFileBoundedSync(NodePath.join(copy, "package.json"), 1_048_576);
  if (manifest.ok) {
    try {
      const parsed = JSON.parse(manifest.content) as { packageManager?: unknown };
      manager = String(parsed.packageManager ?? "").split("@")[0] ?? "";
    } catch {
      // Unparseable package.json falls back to lockfile detection, matching installPlan.
    }
  } else if (manifest.code !== "ENOENT") {
    return { ok: false, reason: manifest.reason };
  }

  const present = new Set<string>();
  for (const [, lockfile] of KNOWN_INSTALLERS) {
    try {
      const stat = NodeFS.lstatSync(NodePath.join(copy, lockfile));
      if (stat.isSymbolicLink() || !stat.isFile()) {
        return { ok: false, reason: `${lockfile} is a symlink or not a regular file` };
      }
      present.add(lockfile);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") {
        return {
          ok: false,
          reason: `cannot inspect ${lockfile}: ${(cause as Error).message}`,
        };
      }
    }
  }

  const match =
    KNOWN_INSTALLERS.find(([name, lockfile]) => name === manager && present.has(lockfile)) ??
    KNOWN_INSTALLERS.find(([, lockfile]) => present.has(lockfile));
  return { ok: true, command: match?.[2] ?? null };
}

interface InstalledState {
  readonly lockfileHash: string;
  readonly command?: string;
  readonly hasNodeModules?: boolean;
}

export const VERIFY_INSTALL_CONFIG_FILE = "specwithcode-verify-config.json";

interface CustomInstallConfig {
  readonly customInstallCommand: true;
  readonly command: string;
}

function readInstalledState(copy: string): InstalledState | null {
  try {
    const state = JSON.parse(NodeFS.readFileSync(NodePath.join(copy, ".git", STATE_FILE), "utf8"));
    if (typeof state.lockfileHash !== "string") return null;
    return {
      lockfileHash: state.lockfileHash,
      ...(typeof state.command === "string" ? { command: state.command } : {}),
      ...(typeof state.hasNodeModules === "boolean"
        ? { hasNodeModules: state.hasNodeModules }
        : {}),
    };
  } catch {
    return null;
  }
}

function readCustomInstallConfig(copy: string): CustomInstallConfig | null {
  try {
    const gitDir = NodePath.join(copy, ".git");
    const gitStat = NodeFS.lstatSync(gitDir);
    if (!gitStat.isDirectory() || gitStat.isSymbolicLink()) return null;
    const configPath = NodePath.join(gitDir, VERIFY_INSTALL_CONFIG_FILE);
    const configStat = NodeFS.lstatSync(configPath);
    if (!configStat.isFile() || configStat.isSymbolicLink()) return null;
    const parsed = JSON.parse(NodeFS.readFileSync(configPath, "utf8"));
    if (parsed?.customInstallCommand === true && typeof parsed.command === "string") {
      return { customInstallCommand: true, command: parsed.command };
    }
    return null;
  } catch {
    return null;
  }
}

function writeCustomInstallConfig(copy: string, command: string | null): void {
  const gitDir = NodePath.join(copy, ".git");
  const gitStat = NodeFS.lstatSync(gitDir);
  if (!gitStat.isDirectory() || gitStat.isSymbolicLink()) return;
  const target = NodePath.join(gitDir, VERIFY_INSTALL_CONFIG_FILE);
  if (command === null) {
    try {
      const targetStat = NodeFS.lstatSync(target);
      if (targetStat.isFile() && !targetStat.isSymbolicLink()) {
        NodeFS.unlinkSync(target);
      }
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    }
    return;
  }
  const temp = NodePath.join(
    gitDir,
    `${VERIFY_INSTALL_CONFIG_FILE}.${process.pid}.${NodeCrypto.randomBytes(4).toString("hex")}.tmp`,
  );
  NodeFS.writeFileSync(temp, JSON.stringify({ customInstallCommand: true, command }), {
    flag: "wx",
  });
  try {
    NodeFS.renameSync(temp, target);
  } catch (cause) {
    NodeFS.rmSync(temp, { force: true });
    throw cause;
  }
}

/**
 * Backfills `.git/specwithcode-verify-config.json` from a legacy
 * `.git/specwithcode-verify.json` when the copy was installed with a custom
 * `SPECWITHCODE_VERIFY_INSTALL_COMMAND` before the config file existed.
 * Fails closed if the state or config file is a symlink, unreadable, or corrupt.
 */
export function preserveLegacyCustomInstallConfig(
  copy: string,
  options?: {
    readonly statePath?: string;
    readonly expectedStatePin?: { readonly dev: bigint; readonly ino: bigint };
  },
):
  | { readonly ok: true; readonly preserved: boolean }
  | { readonly ok: false; readonly reason: string } {
  try {
    const gitDir = NodePath.join(copy, ".git");
    const gitStat = NodeFS.lstatSync(gitDir);
    if (!gitStat.isDirectory() || gitStat.isSymbolicLink()) {
      return { ok: false, reason: ".git is not a real directory" };
    }

    const customStatePath = options?.statePath;
    const statePath = customStatePath ?? NodePath.join(gitDir, STATE_FILE);
    const stateRead = readRegularFileBoundedSync(statePath, 65_536, options?.expectedStatePin);
    if (!stateRead.ok) {
      if (
        customStatePath === undefined &&
        options?.expectedStatePin === undefined &&
        stateRead.code === "ENOENT"
      ) {
        return { ok: true, preserved: false };
      }
      return { ok: false, reason: stateRead.reason };
    }

    let parsedState: { lockfileHash?: unknown; command?: unknown };
    try {
      parsedState = JSON.parse(stateRead.content) as { lockfileHash?: unknown; command?: unknown };
    } catch (cause) {
      return { ok: false, reason: `cannot parse ${STATE_FILE}: ${(cause as Error).message}` };
    }
    if (typeof parsedState?.lockfileHash !== "string") {
      return { ok: false, reason: `${STATE_FILE} is missing lockfileHash` };
    }
    const recordedCommand =
      typeof parsedState.command === "string" ? parsedState.command.trim() : "";
    if (recordedCommand.length === 0) return { ok: true, preserved: false };

    const configPath = NodePath.join(gitDir, VERIFY_INSTALL_CONFIG_FILE);
    const existingRead = readRegularFileBoundedSync(configPath, 65_536);
    if (existingRead.ok) {
      let existing: { customInstallCommand?: unknown; command?: unknown };
      try {
        existing = JSON.parse(existingRead.content) as {
          customInstallCommand?: unknown;
          command?: unknown;
        };
      } catch (cause) {
        return {
          ok: false,
          reason: `cannot parse ${VERIFY_INSTALL_CONFIG_FILE}: ${(cause as Error).message}`,
        };
      }
      if (existing?.customInstallCommand === true && typeof existing.command === "string") {
        return { ok: true, preserved: false };
      }
      return { ok: false, reason: `${VERIFY_INSTALL_CONFIG_FILE} is corrupt` };
    }
    if (existingRead.code !== "ENOENT") {
      return { ok: false, reason: existingRead.reason };
    }

    const defaultCmd = defaultInstallCommandSafe(copy);
    if (!defaultCmd.ok) {
      return { ok: false, reason: defaultCmd.reason };
    }
    if (recordedCommand === defaultCmd.command) return { ok: true, preserved: false };

    const temp = NodePath.join(
      gitDir,
      `${VERIFY_INSTALL_CONFIG_FILE}.${process.pid}.${NodeCrypto.randomBytes(4).toString("hex")}.tmp`,
    );
    NodeFS.writeFileSync(
      temp,
      JSON.stringify({ customInstallCommand: true, command: recordedCommand }),
      {
        flag: "wx",
      },
    );
    try {
      NodeFS.linkSync(temp, configPath);
      return { ok: true, preserved: true };
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "EEXIST") {
        const existing = readCustomInstallConfig(copy);
        if (existing !== null) return { ok: true, preserved: false };
      }
      return {
        ok: false,
        reason: `cannot write ${VERIFY_INSTALL_CONFIG_FILE}: ${(cause as Error).message}`,
      };
    } finally {
      NodeFS.rmSync(temp, { force: true });
    }
  } catch (cause) {
    return {
      ok: false,
      reason: `cannot inspect install config: ${(cause as Error).message}`,
    };
  }
}

/**
 * Atomically records that `copy` was actively used at `nowMs` inside
 * `<copy>/.git/specwithcode-verify-used.json`. Best-effort and non-fatal;
 * refuses to follow a symlinked `.git`.
 */
export function recordVerificationCopyUse(copy: string, nowMs = Date.now()): boolean {
  try {
    const copyStat = NodeFS.lstatSync(copy);
    if (!copyStat.isDirectory() || copyStat.isSymbolicLink()) return false;
    const gitDir = NodePath.join(copy, ".git");
    const gitStat = NodeFS.lstatSync(gitDir);
    if (!gitStat.isDirectory() || gitStat.isSymbolicLink()) return false;
    const target = NodePath.join(gitDir, VERIFY_LAST_USED_FILE);
    const temp = NodePath.join(
      gitDir,
      `${VERIFY_LAST_USED_FILE}.${process.pid}.${NodeCrypto.randomBytes(4).toString("hex")}.tmp`,
    );
    const payload = JSON.stringify({
      usedAt: new Date(nowMs).toISOString(),
      usedAtMs: nowMs,
    });
    NodeFS.writeFileSync(temp, payload, { flag: "wx" });
    try {
      NodeFS.renameSync(temp, target);
    } catch {
      NodeFS.rmSync(temp, { force: true });
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function defaultVerificationHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.STUDIO_HOME?.trim();
  return override ? NodePath.resolve(override) : studioDefaultHome(NodeOS.homedir());
}

/**
 * Resolves the managed verification copy `<home>/verify/<name>` containing
 * `cwd` at any nesting depth. Returns null when `cwd` is outside `<home>/verify`,
 * is `<home>/verify` itself, or when `<copy>` / `<copy>/.git` is missing or a symlink.
 */
export function findManagedVerificationCopyForCwd(
  cwd: string,
  home = defaultVerificationHome(),
  // oxlint-disable-next-line studio/no-global-process-runtime -- plain Node helper outside Effect runtime.
  foldCase = process.platform === "darwin" || process.platform === "win32",
): string | null {
  try {
    const verifyRoot = NodeFS.realpathSync(NodePath.join(home, "verify"));
    const realCwd = NodeFS.realpathSync(cwd);
    if (realCwd === verifyRoot || !pathInside(verifyRoot, realCwd, foldCase)) return null;
    const rel = NodePath.relative(verifyRoot, realCwd);
    const [copyName] = rel.split(NodePath.sep);
    if (!copyName || copyName === "." || copyName === "..") return null;
    const copy = NodePath.join(verifyRoot, copyName);
    const copyStat = NodeFS.lstatSync(copy);
    if (copyStat.isSymbolicLink() || !copyStat.isDirectory()) return null;
    const gitStat = NodeFS.lstatSync(NodePath.join(copy, ".git"));
    if (gitStat.isSymbolicLink() || !gitStat.isDirectory()) return null;
    return copy;
  } catch {
    return null;
  }
}

/**
 * If `cwd` is inside a managed verification copy (`<home>/verify/<name>` at any
 * depth), records active use so read-only `checks run` commands reset the
 * 24-hour idle dependency-prune timer.
 */
export function recordVerificationCopyUseForCwd(
  cwd: string,
  options?: { readonly home?: string; readonly nowMs?: number } | number,
): boolean {
  const home =
    typeof options === "object" && options !== null && options.home !== undefined
      ? options.home
      : defaultVerificationHome();
  const nowMs =
    typeof options === "number"
      ? options
      : typeof options === "object" && options !== null && options.nowMs !== undefined
        ? options.nowMs
        : Date.now();
  const copy = findManagedVerificationCopyForCwd(cwd, home);
  if (copy === null) return false;
  return recordVerificationCopyUse(copy, nowMs);
}

/**
 * Restores or updates dependencies inside a managed verification copy when its
 * install state marker is missing (for example after idle dependency pruning),
 * its lockfile or install command changed, or `node_modules` is missing.
 */
export function ensureVerificationCopyDependencies(options: {
  readonly copy: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly exclusive?: <A>(work: () => A) => A;
  readonly ignoreUnsetCommandMismatch?: boolean;
  readonly log?: (line: string) => void;
  readonly now?: () => number;
}): boolean {
  const { copy } = options;
  const env = options.env ?? process.env;
  const log = options.log ?? (() => {});
  const exclusive = options.exclusive ?? (<A>(work: () => A) => work());
  const now = options.now ?? Date.now;

  // Record use before checking installs so a concurrent idle-prune pass sees activity.
  recordVerificationCopyUse(copy, now());

  const plan = installPlan(copy, env);
  const installedState = readInstalledState(copy);
  const hasOverride = Boolean(env[VERIFICATION_INSTALL_COMMAND_ENV]?.trim());
  const commandChanged =
    installedState !== null &&
    plan.command !== null &&
    installedState.command !== plan.command &&
    (!options.ignoreUnsetCommandMismatch || hasOverride);
  const expectsNodeModules = !commandChanged && (installedState?.hasNodeModules ?? !hasOverride);
  const missingNodeModules =
    expectsNodeModules && !NodeFS.existsSync(NodePath.join(copy, "node_modules"));
  let installed = false;
  if (
    plan.command !== null &&
    plan.lockfileHash !== null &&
    (installedState === null ||
      installedState.lockfileHash !== plan.lockfileHash ||
      commandChanged ||
      missingNodeModules)
  ) {
    if (options.ignoreUnsetCommandMismatch && !hasOverride) {
      const customConfig = readCustomInstallConfig(copy);
      const customCommand =
        customConfig?.command ??
        (installedState?.command !== undefined && installedState.command !== plan.command
          ? installedState.command
          : null);
      if (customCommand !== null) {
        throw new VerificationCopyError(
          "failed",
          `Verification copy ${copy} was installed with custom ${VERIFICATION_INSTALL_COMMAND_ENV} (${customCommand}), and its dependencies need restoration. Re-run with ${VERIFICATION_INSTALL_COMMAND_ENV} set, or refresh the copy with "specweave-studio checks copy".`,
        );
      }
    }
    const command = plan.command;
    exclusive(() => {
      const nestedGit = findNestedGitCheckoutSync(copy);
      if (nestedGit.state === "found") {
        throw new VerificationCopyError(
          "failed",
          `Refused to run ${command} in ${copy}: contains nested git checkout or linked worktree (${nestedGit.rel}).`,
        );
      }
      if (nestedGit.state === "unknown") {
        throw new VerificationCopyError(
          "failed",
          `Refused to run ${command} in ${copy}: cannot verify absence of nested git checkouts (${nestedGit.reason}).`,
        );
      }
      log(
        commandChanged
          ? `checks: the install command changed, running ${command} in ${copy}`
          : installedState === null ||
              (missingNodeModules && installedState.lockfileHash === plan.lockfileHash)
            ? `checks: dependencies are missing, running ${command} in ${copy}`
            : `checks: the lockfile changed, running ${command} in ${copy}`,
      );
      try {
        // stdout is the copy's path alone, so the install's output goes to stderr.
        NodeChildProcess.execSync(command, { cwd: copy, env, stdio: ["ignore", 2, 2] });
      } catch (cause) {
        throw new VerificationCopyError(
          "failed",
          `${command} failed in ${copy}: ${(cause as Error).message}`,
        );
      }
      NodeFS.writeFileSync(
        NodePath.join(copy, ".git", STATE_FILE),
        JSON.stringify({
          lockfileHash: plan.lockfileHash,
          command,
          installedAt: new Date(now()).toISOString(),
          hasNodeModules: NodeFS.existsSync(NodePath.join(copy, "node_modules")),
        }),
      );
      writeCustomInstallConfig(copy, hasOverride ? command : null);
    });
    installed = true;
  } else if (installedState !== null) {
    preserveLegacyCustomInstallConfig(copy);
  }
  recordVerificationCopyUse(copy, now());
  return installed;
}

const NESTED_GIT_WALK_LIMIT = 200_000;

function findNestedGitCheckoutSync(
  copy: string,
):
  | { readonly state: "none" }
  | { readonly state: "found"; readonly rel: string }
  | { readonly state: "unknown"; readonly reason: string } {
  const pending = [copy];
  let dirs = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    dirs += 1;
    if (dirs > NESTED_GIT_WALK_LIMIT)
      return { state: "unknown", reason: `more than ${NESTED_GIT_WALK_LIMIT} folders` };
    let entries: Array<NodeFS.Dirent>;
    try {
      entries = NodeFS.readdirSync(current, { withFileTypes: true });
    } catch (cause) {
      return { state: "unknown", reason: `cannot list ${current}: ${(cause as Error).message}` };
    }
    for (const entry of entries) {
      if (entry.name === ".git") {
        if (current === copy) continue;
        return { state: "found", rel: NodePath.relative(copy, current) || "." };
      }
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        pending.push(NodePath.join(current, entry.name));
      }
    }
  }
  return { state: "none" };
}

/**
 * Returns the repository's verification copy at `ref`, creating it on first
 * use. Throws `VerificationCopyError`: `dirty` when the copy has uncommitted
 * or untracked files, `busy` when `exclusive` refuses, `failed` otherwise.
 */
export function ensureVerificationCopy(options: VerificationCopyOptions): VerificationCopyResult {
  const env = options.env ?? process.env;
  const log = options.log ?? (() => {});
  const exclusive = options.exclusive ?? (<A>(work: () => A) => work());
  const local = isLocalPath(options.source);
  const source = local ? NodePath.resolve(options.source) : options.source;
  if (local && gitOrNull(source, ["rev-parse", "--git-dir"], env) === null)
    throw new VerificationCopyError("failed", `${source} is not a git checkout.`);

  const origin = local ? gitOrNull(source, ["remote", "get-url", "origin"], env) : source;
  const copy = verificationCopyPath(options.home, origin ?? source, env);
  // A local source is fetched through its own path, so commits that were never pushed are reachable.
  const remote = local ? "source" : "origin";

  let created = false;
  if (!NodeFS.existsSync(NodePath.join(copy, ".git"))) {
    exclusive(() => {
      NodeFS.mkdirSync(NodePath.dirname(copy), { recursive: true });
      if (NodeFS.existsSync(copy) && NodeFS.readdirSync(copy).length > 0)
        throw new VerificationCopyError(
          "failed",
          `${copy} exists and is not a git checkout; move it away first.`,
        );
      log(`checks: creating the verification copy at ${copy}`);
      // A local clone hard-links the source's objects: no second copy of history on disk.
      git(
        NodePath.dirname(copy),
        ["clone", "--quiet", "--no-checkout", "--origin", remote, source, copy],
        env,
      );
      if (local && origin !== null) git(copy, ["remote", "add", "origin", origin], env);
    });
    created = true;
  } else if (git(copy, ["remote", "get-url", remote], env) !== source) {
    git(copy, ["remote", "set-url", remote, source], env);
  }

  // Resolved in the source for a local path, so any commit there can be asked for by hash.
  const want = local
    ? git(source, ["rev-parse", "--verify", `${options.ref ?? "HEAD"}^{commit}`], env)
    : (options.ref ?? "HEAD");
  // `--no-auto-gc` (a synonym of `--no-auto-maintenance` that older Git also knows): the copy
  // can hold refs to missing objects, and then the `git gc --auto` a fetch starts fails on
  // every call and leaves a full-size `tmp_pack_*` behind each time.
  const fetchArgs = local
    ? [
        "fetch",
        "--quiet",
        "--no-auto-gc",
        "--upload-pack",
        "git -c uploadpack.allowAnySHA1InWant=true upload-pack",
        remote,
        want,
      ]
    : ["fetch", "--quiet", "--no-auto-gc", remote, want];
  // Outside the gate on purpose, like the fetch: only files older than an hour go, which no fetch still writes.
  if (!created) removeLeftoverDownloads(copy, (options.now ?? Date.now)(), log);
  const current = created ? null : gitOrNull(copy, ["rev-parse", "--verify", "HEAD"], env);
  if (!(local && current === want)) git(copy, fetchArgs, env);
  const commit = local ? want : git(copy, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"], env);

  // A copy whose first checkout never happened holds only .git; git reports every file as deleted.
  const neverCheckedOut = NodeFS.readdirSync(copy).every((name) => name === ".git");
  const dirty = created || neverCheckedOut ? "" : git(copy, ["status", "--porcelain"], env);
  if (dirty.length > 0) {
    const lines = dirty.split("\n");
    throw new VerificationCopyError(
      "dirty",
      [
        `${copy} has uncommitted or untracked files, so it was left as it is:`,
        ...lines.slice(0, 20).map((line) => `  ${line}`),
        ...(lines.length > 20 ? [`  ... and ${lines.length - 20} more`] : []),
        "Commit them elsewhere or remove them yourself, then run the command again.",
      ].join("\n"),
    );
  }

  const moved = current !== commit;
  if (moved) {
    exclusive(() => {
      // The repository's rule for extra checkouts: the vendored reference trees stay out.
      if (
        gitOrNull(copy, ["ls-tree", "-d", "--name-only", commit, ".repos"], env) === ".repos" &&
        gitOrNull(copy, ["config", "--get", "core.sparseCheckout"], env) !== "true"
      )
        git(copy, ["sparse-checkout", "set", "--no-cone", "/*", "!/.repos/"], env);
      git(copy, ["checkout", "--quiet", "--detach", commit], env);
    });
  }

  const now = options.now ?? Date.now;
  const installed = ensureVerificationCopyDependencies({ copy, env, exclusive, log, now });
  return { path: copy, commit, created, moved, installed };
}
