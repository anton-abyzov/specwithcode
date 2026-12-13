// @effect-diagnostics nodeBuiltinImport:off - runs ps, reads /proc and signals processes directly; no Effect service covers these.
/**
 * Stops programs that agents started and left behind (1764). A test server, a
 * dev server or a CPU stress loop outlives the agent CLI that ran it: it is
 * reparented to launchd or init and nothing ends it. On M5 one such loop held
 * all 18 cores for 18 hours. Every process an agent starts inherits
 * `SPECWEAVE_STUDIO_THREAD_ID`, so an orphan that carries it belongs to a
 * thread; once that thread is gone or idle past a grace period, the orphan
 * and everything under it is stopped.
 *
 * @module resourceTelemetry/LeftoverProcesses
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import { ThreadId } from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

const THREAD_ID_ENV = "SPECWEAVE_STUDIO_THREAD_ID";
const KEEP_ENV = "PERSI_KEEP_PROCESS";
/** A thread idle this long no longer needs what it started. */
export const IDLE_GRACE_MS = 2 * 60 * 60 * 1000;
/** Younger processes may belong to a run the thread state does not show yet. */
export const MIN_AGE_MS = 10 * 60 * 1000;
const FIRST_SWEEP = "2 minutes";
const SWEEP_INTERVAL = "10 minutes";
const KILL_AFTER_MS = 10_000;
const PS_TIMEOUT_MS = 30_000;
const PS_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const COMMAND_CHARS = 160;
/** Installed apps and the system are never an agent's leftover. */
const PROTECTED_PREFIXES = ["/Applications/", "/System/"];

export interface ListedProcess {
  readonly pid: number;
  readonly ppid: number;
  readonly uid: number;
  readonly ageMs: number;
  /** `lstart`, so a reused pid is never mistaken for the process listed. */
  readonly started: string;
  readonly command: string;
  readonly threadId: string | undefined;
  readonly keep: boolean;
}

export type ThreadState = "active" | "recent" | "finished";

export interface Leftover {
  readonly root: ListedProcess;
  readonly tree: ReadonlyArray<ListedProcess>;
  readonly reason: ThreadState | "unknown";
}

/** `[[dd-]hh:]mm:ss` from ps, in milliseconds; null when unreadable. */
export function parseElapsed(text: string): number | null {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(text.trim());
  if (match === null) return null;
  const [, days, hours, minutes, seconds] = match;
  return (
    (((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes)) * 60 +
      Number(seconds)) *
    1000
  );
}

const envValue = (text: string, name: string): string | undefined => {
  const match = new RegExp(`(?:^|[\\s\\0])${name}=([^\\s\\0]*)`).exec(text);
  return match?.[1] === undefined || match[1] === "" ? undefined : match[1];
};

/**
 * Rows of `ps -o pid=,ppid=,uid=,etime=,lstart=,command=`. `environOf` gives a
 * process's environment: macOS `ps -E` output or Linux `/proc/<pid>/environ`.
 * The command kept for the log never includes the environment, which holds
 * credentials.
 */
export function parsePs(
  stdout: string,
  environOf: (pid: number) => string | undefined,
): ReadonlyArray<ListedProcess> {
  const rows: ListedProcess[] = [];
  for (const line of stdout.split("\n")) {
    const match =
      /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(line);
    if (match === null) continue;
    const [, pid, ppid, uid, elapsed, started, rest] = match as unknown as ReadonlyArray<string>;
    const ageMs = parseElapsed(elapsed!);
    if (ageMs === null) continue;
    const environment = environOf(Number(pid)) ?? "";
    rows.push({
      pid: Number(pid),
      ppid: Number(ppid),
      uid: Number(uid),
      ageMs,
      started: started!.replace(/\s+/g, " "),
      command: rest!.slice(0, COMMAND_CHARS),
      threadId: envValue(environment, THREAD_ID_ENV),
      keep: envValue(environment, KEEP_ENV) === "1",
    });
  }
  return rows;
}

/**
 * Orphans of this user that an agent thread started, with their descendants,
 * whose thread no longer needs them. Pure, so every rule is tested directly.
 */
export function selectLeftovers(input: {
  readonly processes: ReadonlyArray<ListedProcess>;
  readonly uid: number;
  /** The server and its parent: an app opened from an agent shell carries a thread id too. */
  readonly ownPids: ReadonlySet<number>;
  readonly threadState: ReadonlyMap<string, ThreadState | "unknown">;
}): ReadonlyArray<Leftover> {
  const children = new Map<number, ListedProcess[]>();
  for (const entry of input.processes) {
    const siblings = children.get(entry.ppid) ?? [];
    siblings.push(entry);
    children.set(entry.ppid, siblings);
  }
  const treeOf = (root: ListedProcess): ListedProcess[] => {
    const tree = [root];
    for (let index = 0; index < tree.length; index++)
      for (const child of children.get(tree[index]!.pid) ?? [])
        if (!tree.includes(child)) tree.push(child);
    return tree;
  };
  const leftovers: Leftover[] = [];
  for (const entry of input.processes) {
    if (entry.ppid !== 1 || entry.uid !== input.uid) continue;
    if (entry.threadId === undefined || entry.keep || entry.ageMs < MIN_AGE_MS) continue;
    if (input.ownPids.has(entry.pid)) continue;
    if (PROTECTED_PREFIXES.some((prefix) => entry.command.startsWith(prefix))) continue;
    const state = input.threadState.get(entry.threadId);
    if (state === undefined || state === "active" || state === "recent") continue;
    const tree = treeOf(entry).filter(
      (member) => member.uid === input.uid && !member.keep && !input.ownPids.has(member.pid),
    );
    leftovers.push({ root: entry, tree, reason: state });
  }
  return leftovers;
}

/** What a thread's shell says about the processes it started. */
export function threadStateOf(
  shell: {
    readonly archivedAt: DateTime.Utc | null;
    readonly deletedAt: DateTime.Utc | null;
    readonly activeRunId: string | null;
    readonly latestRunCompletedAt?: DateTime.Utc | null | undefined;
    readonly latestRunRequestedAt?: DateTime.Utc | null | undefined;
  } | null,
  nowMs: number,
): ThreadState | "unknown" {
  if (shell === null) return "unknown";
  if (shell.deletedAt !== null || shell.archivedAt !== null) return "finished";
  if (shell.activeRunId !== null) return "active";
  const last = shell.latestRunCompletedAt ?? shell.latestRunRequestedAt ?? null;
  if (last === null) return "finished";
  return nowMs - DateTime.toEpochMillis(last) >= IDLE_GRACE_MS ? "finished" : "recent";
}

const PS_COLUMNS = "pid=,ppid=,uid=,etime=,lstart=,command=";

const runPs = (args: ReadonlyArray<string>) =>
  Effect.callback<string | null>((resume) => {
    const child = NodeChildProcess.execFile(
      "ps",
      [...args],
      { timeout: PS_TIMEOUT_MS, maxBuffer: PS_MAX_OUTPUT_BYTES, encoding: "utf8" },
      (error, stdout) => resume(Effect.succeed(error === null ? stdout : null)),
    );
    return Effect.sync(() => {
      child.kill();
    });
  });

const procEnviron = (pid: number): string | undefined => {
  try {
    return NodeFS.readFileSync(`/proc/${pid}/environ`, "utf8");
  } catch {
    return undefined;
  }
};

/** macOS `ps -E` rows by pid: the command line followed by the environment. */
export function environmentsFromPsE(stdout: string): ReadonlyMap<number, string> {
  const byPid = new Map<number, string>();
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match !== null) byPid.set(Number(match[1]), match[2]!);
  }
  return byPid;
}

/** Null when ps fails: an unknown list stops nothing. */
export const listProcesses = (
  platform: NodeJS.Platform,
): Effect.Effect<ReadonlyArray<ListedProcess> | null> =>
  Effect.gen(function* () {
    const columns =
      platform === "darwin" ? ["-axww", "-o", PS_COLUMNS] : ["-e", "-ww", "-o", PS_COLUMNS];
    const stdout = yield* runPs(columns);
    if (stdout === null) return null;
    if (platform === "linux") return parsePs(stdout, procEnviron);
    const withEnvironment = yield* runPs(["-axww", "-E", "-o", "pid=,command="]);
    if (withEnvironment === null) return null;
    const environments = environmentsFromPsE(withEnvironment);
    return parsePs(stdout, (pid) => environments.get(pid));
  });

const signal = (pid: number, name: NodeJS.Signals) => {
  try {
    process.kill(pid, name);
  } catch {
    // Already gone, or no longer ours.
  }
};

/** SIGTERM the tree, then SIGKILL whatever is still the same process. */
export const stopLeftover = (
  leftover: Leftover,
  relist: () => Effect.Effect<ReadonlyArray<ListedProcess> | null>,
  options: {
    readonly signal?: (pid: number, name: NodeJS.Signals) => void;
    readonly wait?: Effect.Effect<void>;
  } = {},
) =>
  Effect.gen(function* () {
    const send = options.signal ?? signal;
    for (const member of leftover.tree) send(member.pid, "SIGTERM");
    yield* options.wait ?? Effect.sleep(KILL_AFTER_MS);
    const now = yield* relist();
    if (now === null) return;
    const alive = new Map(now.map((entry) => [entry.pid, entry.started]));
    for (const member of leftover.tree)
      if (alive.get(member.pid) === member.started) send(member.pid, "SIGKILL");
  });

export const sweep = (input: {
  readonly list: () => Effect.Effect<ReadonlyArray<ListedProcess> | null>;
  readonly threadState: (threadId: string) => Effect.Effect<ThreadState | "unknown">;
  readonly stop: (leftover: Leftover) => Effect.Effect<void>;
  readonly uid: number;
  readonly ownPids: ReadonlySet<number>;
}) =>
  Effect.gen(function* () {
    const processes = yield* input.list();
    if (processes === null) return [];
    const threadIds = new Set(
      processes.flatMap((entry) =>
        entry.ppid === 1 && entry.uid === input.uid && entry.threadId !== undefined
          ? [entry.threadId]
          : [],
      ),
    );
    const threadState = new Map<string, ThreadState | "unknown">();
    for (const threadId of threadIds) threadState.set(threadId, yield* input.threadState(threadId));
    const leftovers = selectLeftovers({
      processes,
      uid: input.uid,
      ownPids: input.ownPids,
      threadState,
    });
    for (const leftover of leftovers) {
      yield* Effect.logWarning("stopping processes a finished thread left behind", {
        pid: leftover.root.pid,
        command: leftover.root.command,
        threadId: leftover.root.threadId,
        reason: leftover.reason,
        processes: leftover.tree.length,
      });
      yield* input.stop(leftover);
    }
    return leftovers;
  });

export const start = Effect.gen(function* () {
  const platform = yield* HostProcessPlatform;
  const uid = process.getuid?.();
  if ((platform !== "darwin" && platform !== "linux") || uid === undefined) return;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const list = () => listProcesses(platform);
  const threadState = (threadId: string) =>
    Effect.gen(function* () {
      const shell = yield* threads.getThreadShell(ThreadId.make(threadId));
      return threadStateOf(shell, DateTime.toEpochMillis(yield* DateTime.now));
    }).pipe(
      // A thread that cannot be read may still be running: keep its processes.
      Effect.catchCause(() => Effect.succeed("active" as const)),
    );
  const once = sweep({
    list,
    threadState,
    stop: (leftover) => stopLeftover(leftover, list),
    uid,
    ownPids: new Set([process.pid, process.ppid]),
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("leftover process sweep failed", { cause })),
  );
  yield* forkParked(
    Effect.sleep(FIRST_SWEEP).pipe(
      Effect.andThen(once.pipe(Effect.andThen(Effect.sleep(SWEEP_INTERVAL)), Effect.forever)),
    ),
  );
});
