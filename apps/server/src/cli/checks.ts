// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- the gate is plain Node shared with child processes; see heavyCheckLock.ts.
/**
 * `specweave-studio checks`: run full lint, typecheck and test suites one at
 * a time on this machine, in one reusable verification copy.
 *
 * - `checks run [--label TEXT] [--wait-timeout 10m] [--expect-ref COMMIT] -- <command...>` takes
 *   the machine-wide heavy-check gate, runs the command with this terminal's
 *   input and output, and exits with the command's exit code.
 * - `checks status [--json]` prints who holds the gate and who waits.
 * - `checks copy <path-or-url> [--ref REF]` prints the path of the
 *   repository's verification copy, moved to REF, with dependencies
 *   installed when the lockfile changed.
 *
 * Exit codes of `run`: the command's own; 75 when `--wait-timeout` passed
 * before the gate was free (the command did not run); 127 when the command
 * could not be started; 2 for a bad flag; 3 for a commit mismatch. Of `copy`: 0 with the path on
 * stdout; 2 when the copy has uncommitted files; 3 when the gate is held by
 * someone else and the copy would have to change; 1 for any other failure.
 *
 * The lock is outside every project and every app home, in
 * `~/.specwithcode/locks` (the default home's folder, whatever STUDIO_HOME or
 * --base-dir says), so every app instance on the machine shares it.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { studioDefaultHome } from "@specweave-studio/shared/studioIdentity";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Argument, Command, Flag } from "effect/cli";

import { baseDirFlag } from "./config.ts";
import { resolveHome } from "./db.ts";
import {
  describeHolder,
  HEAVY_CHECK_DIR_ENV,
  heavyCheckPaths,
  type HeavyCheckRecord,
  insideHeavyCheckGate,
  parseWaitTimeout,
  readHolder,
  readQueue,
  releaseHeavyCheckLock,
  runUnderHeavyCheckGate,
  tryAcquireHeavyCheckLock,
} from "./heavyCheckLock.ts";
import { redactArgv } from "./redactArgv.ts";
import {
  ensureVerificationCopy,
  ensureVerificationCopyDependencies,
  findManagedVerificationCopyForCwd,
  recordVerificationCopyUse,
  VerificationCopyError,
} from "./verificationCopy.ts";

/** A flag was wrong; nothing ran. */
export const CHECKS_EXIT_USAGE = 2;
export const CHECKS_COPY_EXIT_DIRTY = 2;
export const CHECKS_COPY_EXIT_BUSY = 3;
export const CHECKS_RECEIPT_DIR_ENV = "SPECWITHCODE_CHECKS_RECEIPT_DIR";

/** The lock folder every instance on this machine shares. */
export function machineHeavyCheckPaths(env: NodeJS.ProcessEnv = process.env) {
  const override = env[HEAVY_CHECK_DIR_ENV]?.trim();
  return heavyCheckPaths(
    override
      ? NodePath.resolve(override)
      : NodePath.join(studioDefaultHome(NodeOS.homedir()), "locks"),
  );
}

/** Shared folder where `checks run` writes per-SHA verification receipts. */
export function machineChecksReceiptDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env[CHECKS_RECEIPT_DIR_ENV]?.trim();
  return override
    ? NodePath.resolve(override)
    : NodePath.join(studioDefaultHome(NodeOS.homedir()), "checks-receipts");
}

function parseGithubRepoUrl(remoteUrl: string): string | undefined {
  const trimmed = remoteUrl.trim();
  const ssh = /^git@github\.com:([^/]+\/[^/\s]+?)(?:\.git)?$/i.exec(trimmed);
  if (ssh?.[1]) return ssh[1];
  const https = /^https?:\/\/(?:[^@\s]+@)?github\.com\/([^/]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(
    trimmed,
  );
  if (https?.[1]) return https[1];
  return undefined;
}

function isCleanForReceipt(porcelain: string): boolean {
  for (const rawLine of porcelain.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const entry = rawLine.slice(3).trim();
    const paths = entry.includes(" -> ") ? entry.split(" -> ") : [entry];
    for (const p of paths) {
      const normalized = p.replace(/^"|"$/g, "").replace(/\\/g, "/");
      if (normalized !== ".specweave" && !normalized.startsWith(".specweave/")) {
        return false;
      }
    }
  }
  return true;
}

export interface GitReceiptSnapshot {
  readonly headSha: string;
  readonly resolvedRoot: string;
  readonly runCwd: string;
  readonly repo?: string;
}

export interface ChecksReceiptCommandEntry {
  readonly command: string;
  readonly argv: ReadonlyArray<string>;
  readonly runCwd: string;
  readonly ok: boolean;
  readonly exitCode: number;
  readonly finishedAt: string;
}

export interface ChecksRunReceipt {
  readonly sha: string;
  readonly cwd: string;
  readonly repo?: string;
  readonly ok: boolean;
  readonly exitCode: number;
  readonly commands: ReadonlyArray<ChecksReceiptCommandEntry>;
  readonly updatedAt: string;
}

function canonicalPath(targetPath: string): string {
  try {
    return NodeFS.realpathSync(targetPath);
  } catch {
    return NodePath.resolve(targetPath);
  }
}

/**
 * Capture a clean Git HEAD snapshot (including relative `runCwd` inside the
 * repository root). Returns null if `cwd` is not inside a clean Git worktree.
 */
export function snapshotGitStateForReceipt(cwd: string): GitReceiptSnapshot | null {
  try {
    const git = (args: ReadonlyArray<string>): string =>
      NodeChildProcess.execFileSync("git", [...args], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5_000,
      });

    const repoRoot = git(["rev-parse", "--show-toplevel"]).trim();
    const headSha = git(["rev-parse", "HEAD"]).trim();
    if (!repoRoot || !/^[0-9a-f]{40}$/i.test(headSha)) return null;

    const porcelain = git(["status", "--porcelain=v1", "--untracked-files=all"]);
    if (!isCleanForReceipt(porcelain)) return null;

    const resolvedRoot = canonicalPath(repoRoot);
    const resolvedCwd = canonicalPath(cwd);
    const rel = NodePath.relative(resolvedRoot, resolvedCwd).replace(/\\/g, "/");
    if (rel === ".." || rel.startsWith("../") || NodePath.isAbsolute(rel)) return null;
    const runCwd = rel === "" ? "." : rel;

    let repo: string | undefined;
    try {
      repo = parseGithubRepoUrl(git(["remote", "get-url", "origin"]));
    } catch {
      repo = undefined;
    }

    return {
      headSha,
      resolvedRoot,
      runCwd,
      ...(repo ? { repo } : {}),
    };
  } catch {
    return null;
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function sleepMsSync(ms: number): void {
  try {
    Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // fallback busy wait if Atomics.wait is disallowed on this thread
    }
  }
}

function withReceiptFileLock<T>(lockPath: string, fn: () => T): T | null {
  const token = `${process.pid}-${NodeCrypto.randomUUID()}`;
  const deadline = Date.now() + 2_000;
  let acquired = false;

  while (Date.now() <= deadline) {
    try {
      const fd = NodeFS.openSync(lockPath, "wx");
      try {
        NodeFS.writeFileSync(
          fd,
          JSON.stringify({ pid: process.pid, token, acquiredAt: new Date().toISOString() }),
          "utf8",
        );
      } finally {
        NodeFS.closeSync(fd);
      }
      acquired = true;
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") return null;
      try {
        const raw = NodeFS.readFileSync(lockPath, "utf8");
        const parsed = JSON.parse(raw) as { pid?: unknown };
        if (typeof parsed.pid === "number" && !isPidAlive(parsed.pid)) {
          const reclaimPath = `${lockPath}.reclaim`;
          try {
            const rfd = NodeFS.openSync(reclaimPath, "wx");
            NodeFS.closeSync(rfd);
            try {
              const latest = JSON.parse(NodeFS.readFileSync(lockPath, "utf8")) as {
                pid?: unknown;
              };
              if (typeof latest.pid === "number" && !isPidAlive(latest.pid)) {
                NodeFS.rmSync(lockPath, { force: true });
              }
            } finally {
              NodeFS.rmSync(reclaimPath, { force: true });
            }
          } catch {
            // Another process is reclaiming or lock already released.
          }
        }
      } catch {
        // Lock was just released or partially written; retry.
      }
      sleepMsSync(15);
    }
  }

  if (!acquired) return null;
  try {
    return fn();
  } finally {
    try {
      const current = JSON.parse(NodeFS.readFileSync(lockPath, "utf8")) as { token?: unknown };
      if (current.token === token) {
        NodeFS.rmSync(lockPath, { force: true });
      }
    } catch {
      // Already removed or unreadable.
    }
  }
}

function receiptCommandKey(runCwd: string, argv: ReadonlyArray<string>): string {
  return JSON.stringify([runCwd, argv]);
}

/**
 * Record a machine-local checks-run receipt bound to a clean Git HEAD SHA so
 * `specweave verify` can reuse verified runs without re-running heavy suites.
 * Never throws; returns the written receipt path or null when skipped.
 */
export function recordChecksRunReceipt(input: {
  readonly cwd: string;
  readonly command: ReadonlyArray<string>;
  readonly exitCode: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly beforeSnapshot?: GitReceiptSnapshot | null;
}): string | null {
  try {
    const afterSnapshot = snapshotGitStateForReceipt(input.cwd);
    if (afterSnapshot === null) return null;
    if (input.beforeSnapshot !== undefined) {
      if (
        input.beforeSnapshot === null ||
        input.beforeSnapshot.headSha !== afterSnapshot.headSha ||
        input.beforeSnapshot.resolvedRoot !== afterSnapshot.resolvedRoot ||
        input.beforeSnapshot.runCwd !== afterSnapshot.runCwd
      ) {
        return null;
      }
    }

    const { headSha, resolvedRoot, runCwd, repo } = afterSnapshot;
    const receiptDir = machineChecksReceiptDir(input.env ?? process.env);
    NodeFS.mkdirSync(receiptDir, { recursive: true });
    const receiptPath = NodePath.join(receiptDir, `${headSha}.json`);
    const lockPath = `${receiptPath}.lock`;

    return withReceiptFileLock(lockPath, () => {
      // Receipts outlive the run and any agent can read them: never store a secret.
      const argv = redactArgv(input.command);
      const commandText = argv.join(" ").trim();
      const nowIso = new Date().toISOString();
      const nextEntry: ChecksReceiptCommandEntry = {
        command: commandText,
        argv,
        runCwd,
        ok: input.exitCode === 0,
        exitCode: input.exitCode,
        finishedAt: nowIso,
      };
      const nextKey = receiptCommandKey(nextEntry.runCwd, nextEntry.argv);

      let priorCommands: ChecksReceiptCommandEntry[] = [];
      if (NodeFS.existsSync(receiptPath)) {
        try {
          const existing = JSON.parse(NodeFS.readFileSync(receiptPath, "utf8")) as unknown;
          if (
            existing &&
            typeof existing === "object" &&
            !Array.isArray(existing) &&
            (existing as { sha?: unknown }).sha === headSha &&
            ((existing as { cwd?: unknown }).cwd === resolvedRoot ||
              (repo !== undefined && (existing as { repo?: unknown }).repo === repo)) &&
            Array.isArray((existing as { commands?: unknown }).commands)
          ) {
            priorCommands = (existing as { commands: unknown[] }).commands.filter(
              (entry): entry is ChecksReceiptCommandEntry =>
                Boolean(entry) &&
                typeof entry === "object" &&
                typeof (entry as { command?: unknown }).command === "string" &&
                Array.isArray((entry as { argv?: unknown }).argv) &&
                (entry as { argv: unknown[] }).argv.every((part) => typeof part === "string") &&
                typeof (entry as { runCwd?: unknown }).runCwd === "string" &&
                typeof (entry as { ok?: unknown }).ok === "boolean" &&
                typeof (entry as { exitCode?: unknown }).exitCode === "number",
            );
          }
        } catch {
          priorCommands = [];
        }
      }

      // A receipt written before redaction may still hold a secret: redact it on
      // rewrite, and so its key matches the new, redacted entry for the same command.
      priorCommands = priorCommands.map((entry) => {
        const redacted = redactArgv(entry.argv);
        return { ...entry, argv: redacted, command: redacted.join(" ").trim() };
      });

      const mergedCommands = [
        ...priorCommands.filter((entry) => receiptCommandKey(entry.runCwd, entry.argv) !== nextKey),
        nextEntry,
      ];
      const firstFailure = mergedCommands.find((entry) => !entry.ok || entry.exitCode !== 0);
      const receipt: ChecksRunReceipt = {
        sha: headSha,
        cwd: resolvedRoot,
        ...(repo ? { repo } : {}),
        ok: firstFailure === undefined,
        exitCode: firstFailure === undefined ? 0 : firstFailure.exitCode,
        commands: mergedCommands,
        updatedAt: nowIso,
      };

      const tmpPath = NodePath.join(
        receiptDir,
        `${headSha}.json.tmp.${process.pid}.${NodeCrypto.randomUUID()}`,
      );
      NodeFS.writeFileSync(tmpPath, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
      NodeFS.renameSync(tmpPath, receiptPath);
      return receiptPath;
    });
  } catch {
    return null;
  }
}

const fail = (code: number, message: string) =>
  Console.error(message).pipe(
    Effect.andThen(
      Effect.sync(() => {
        process.exitCode = code;
      }),
    ),
  );

const runCommand = Command.make("run", {
  baseDir: baseDirFlag,
  label: Flag.String("label").pipe(
    Flag.withDescription("A short name for this run, shown to callers that wait."),
    Flag.optional,
  ),
  waitTimeout: Flag.String("wait-timeout").pipe(
    Flag.withDescription(
      "Give up when the gate is not free after this long, as 90s, 10m or 2h. Exits 75 without running the command. Waits without limit by default.",
    ),
    Flag.optional,
  ),
  expectRef: Flag.String("expect-ref").pipe(
    Flag.withDescription(
      "Refuse to run unless the current checkout is at this full commit ID when the gate is acquired.",
    ),
    Flag.optional,
  ),
  command: Argument.String("command").pipe(
    Argument.withDescription("The command and its arguments, after --."),
    Argument.variadic,
  ),
}).pipe(
  Command.withDescription(
    "Run a full lint, typecheck or test suite holding the machine-wide heavy-check gate: one such command runs at a time on this machine, later callers wait in order. Exits with the command's exit code.",
  ),
  Command.withHandler(
    Effect.fn("cli.checks.run")(function* (flags) {
      if (flags.command.length === 0)
        return yield* fail(
          CHECKS_EXIT_USAGE,
          "checks run: give the command after --, for example: specweave-studio checks run -- pnpm test",
        );
      const expectedRef = Option.getOrUndefined(flags.expectRef)?.toLowerCase();
      if (expectedRef !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(expectedRef))
        return yield* fail(CHECKS_EXIT_USAGE, "checks run: --expect-ref takes a full commit ID.");
      let waitTimeoutMs: number | undefined;
      if (Option.isSome(flags.waitTimeout)) {
        const parsed = parseWaitTimeout(flags.waitTimeout.value);
        if (parsed === null)
          return yield* fail(
            CHECKS_EXIT_USAGE,
            "checks run: --wait-timeout takes a number and a unit: 90s, 10m or 2h.",
          );
        waitTimeoutMs = parsed;
      }
      const { home } = yield* resolveHome(flags.baseDir);
      const argv = flags.command.map(String);
      const runCwd = process.cwd();
      let managedCopy: string | null = null;
      let beforeSnapshot: GitReceiptSnapshot | null = null;
      // Uninterruptible: on Ctrl-C the signal goes to the command, and the gate is released when it exits.
      const outcome = yield* Effect.uninterruptible(
        Effect.promise(async () => {
          try {
            const result = await runUnderHeavyCheckGate({
              paths: machineHeavyCheckPaths(),
              command: argv,
              cwd: runCwd,
              label: Option.getOrNull(flags.label),
              ...(expectedRef === undefined ? {} : { expectedRef }),
              waitTimeoutMs,
              log: (line) => process.stderr.write(`${line}\n`),
              beforeSpawn: () => {
                managedCopy = findManagedVerificationCopyForCwd(runCwd, home);
                if (managedCopy !== null) {
                  recordVerificationCopyUse(managedCopy);
                  ensureVerificationCopyDependencies({
                    copy: managedCopy,
                    env: process.env,
                    ignoreUnsetCommandMismatch: true,
                    log: (line) => process.stderr.write(`${line}\n`),
                  });
                }
                beforeSnapshot = snapshotGitStateForReceipt(runCwd);
              },
              afterExit: (runResult) => {
                if (managedCopy !== null) recordVerificationCopyUse(managedCopy);
                recordChecksRunReceipt({
                  cwd: runCwd,
                  command: argv,
                  exitCode: runResult.exitCode,
                  beforeSnapshot,
                });
              },
            });
            return { ok: true as const, exitCode: result.exitCode };
          } catch (cause) {
            if (cause instanceof VerificationCopyError) {
              return { ok: false as const, message: cause.message };
            }
            throw cause;
          }
        }),
      );
      if (!outcome.ok) return yield* fail(1, outcome.message);
      process.exitCode = outcome.exitCode;
    }),
  ),
);

const ticketLine = (ticket: ReturnType<typeof readQueue>[number], index: number) =>
  `  ${index + 1}. ${ticket.label ?? "(no label)"} in ${ticket.cwd}${
    ticket.threadId === null ? "" : `, thread ${ticket.threadId}`
  }, PID ${ticket.pid}, waiting since ${ticket.enqueuedAt}`;

const statusCommand = Command.make("status", {
  json: Flag.Boolean("json").pipe(
    Flag.withDescription("Print one JSON object: lockFile, holder (or null) and queue."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription("Show who holds the heavy-check gate and who waits for it."),
  Command.withHandler(
    Effect.fn("cli.checks.status")(function* (flags) {
      const paths = machineHeavyCheckPaths();
      const holder = readHolder(paths);
      const queue = readQueue(paths);
      if (flags.json) {
        // @effect-diagnostics-next-line preferSchemaOverJson:off - one output line, like `worktree owners --json`.
        yield* Console.log(JSON.stringify({ lockFile: paths.lockFile, holder, queue }));
        return;
      }
      yield* Console.log(
        [
          holder === null
            ? `The heavy-check gate is free (${paths.lockFile}).`
            : `Held by ${describeHolder(holder)}.`,
          queue.length === 0 ? "Nobody is waiting." : `Waiting, in order:`,
          ...queue.map(ticketLine),
        ].join("\n"),
      );
    }),
  ),
);

const copyCommand = Command.make("copy", {
  baseDir: baseDirFlag,
  ref: Flag.String("ref").pipe(
    Flag.withDescription(
      "Branch, tag or commit to move the copy to. Default: the checkout's HEAD, or the URL's default branch.",
    ),
    Flag.optional,
  ),
  source: Argument.String("repository").pipe(
    Argument.withDescription("A local checkout's path or a clone URL."),
  ),
}).pipe(
  Command.withDescription(
    "Print the path of this repository's one verification copy on this machine, creating it on first use, moved to --ref, with dependencies installed only when the lockfile changed. Refuses to change the copy while someone else holds the heavy-check gate, and never discards uncommitted files in it.",
  ),
  Command.withHandler(
    Effect.fn("cli.checks.copy")(function* (flags) {
      const { home } = yield* resolveHome(flags.baseDir);
      const paths = machineHeavyCheckPaths();
      const nested = insideHeavyCheckGate(paths);
      let held: HeavyCheckRecord | null = null;
      // Taken the first time the copy has to change, then kept until the command ends.
      const exclusive = <A>(work: () => A): A => {
        if (!nested && held === null) {
          held = tryAcquireHeavyCheckLock({
            paths,
            label: "checks copy",
            command: ["checks", "copy", flags.source],
          });
          if (held === null) {
            const holder = readHolder(paths);
            throw new VerificationCopyError(
              "busy",
              `The verification copy has to change, but the heavy-check gate is ${
                holder === null ? "waited for by others" : `held by ${describeHolder(holder)}`
              }. Run this under the gate (specweave-studio checks run -- ...) or try again later.`,
            );
          }
        }
        return work();
      };
      const outcome = yield* Effect.sync(() => {
        try {
          return ensureVerificationCopy({
            source: flags.source,
            ref: Option.getOrUndefined(flags.ref),
            home,
            exclusive,
            log: (line) => process.stderr.write(`${line}\n`),
          }).path;
        } catch (cause) {
          return cause instanceof Error ? cause : new Error(String(cause));
        } finally {
          const record = held as HeavyCheckRecord | null;
          if (record !== null) releaseHeavyCheckLock(paths, record.id);
        }
      });
      if (typeof outcome === "string") return yield* Console.log(outcome);
      const kind = outcome instanceof VerificationCopyError ? outcome.kind : "failed";
      yield* fail(
        kind === "dirty" ? CHECKS_COPY_EXIT_DIRTY : kind === "busy" ? CHECKS_COPY_EXIT_BUSY : 1,
        `checks copy: ${outcome.message}`,
      );
    }),
  ),
);

export const checksCommand = Command.make("checks").pipe(
  Command.withDescription(
    "Run heavy lint, typecheck and test suites one at a time on this machine, in one reusable verification copy.",
  ),
  Command.withSubcommands([runCommand, statusCommand, copyCommand]),
);
