// @effect-diagnostics nodeBuiltinImport:off - runs ps, reads /proc and signals processes directly; no Effect service covers these.
/**
 * Stops programs that agents started and left behind (1764). A test server, a
 * dev server or a CPU stress loop outlives the agent CLI that ran it: it is
 * reparented to launchd or init and nothing ends it. On M5 one such loop held
 * all 18 cores for 18 hours. Every process an agent starts inherits
 * `SPECWEAVE_STUDIO_THREAD_ID`, so an orphan that carries it belongs to a
 * thread; once that thread is gone or idle past a grace period, the orphan
 * and its eligible same-thread descendants are stopped.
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

// Linux values may contain spaces and assignment-like text. Only NUL separates entries.
const envValue = (text: string, name: string): string | undefined =>
  text
    .split("\0")
    .find((entry) => entry.startsWith(name + "="))
    ?.slice(name.length + 1) || undefined;

/**
 * Rows of `ps -o pid=,ppid=,uid=,etime=,lstart=,command=`. `environOf` gives a
 * process's environment: macOS `ps -E` output or Linux `/proc/<pid>/environ`.
 * The command kept for the log never includes the environment, which holds
 * credentials.
 */
export function parsePs(
  stdout: string,
  environOf: (pid: number, command: string) => string | undefined,
): ReadonlyArray<ListedProcess> {
  const rows: ListedProcess[] = [];
  for (const line of stdout.split("\n")) {
    const match =
      /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(line);
    if (match === null) continue;
    const [, pid, ppid, uid, elapsed, started, rest] = match as unknown as ReadonlyArray<string>;
    const ageMs = parseElapsed(elapsed!);
    if (ageMs === null) continue;
    const environment = environOf(Number(pid), rest!) ?? "";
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
  // An orphaned wrapper may have launched the server through several helpers.
  const parents = new Map(input.processes.map((entry) => [entry.pid, entry.ppid]));
  const protectedPids = new Set<number>();
  for (const own of input.ownPids) {
    let pid: number | undefined = own;
    while (pid !== undefined && !protectedPids.has(pid)) {
      protectedPids.add(pid);
      pid = parents.get(pid);
    }
  }
  const eligible = (member: ListedProcess) =>
    member.uid === input.uid &&
    !member.keep &&
    !protectedPids.has(member.pid) &&
    !PROTECTED_PREFIXES.some((prefix) => member.command.startsWith(prefix));

  const leftovers: Leftover[] = [];
  for (const entry of input.processes) {
    if (entry.ppid !== 1 || !entry.threadId || entry.ageMs < MIN_AGE_MS || !eligible(entry))
      continue;
    const state = input.threadState.get(entry.threadId);
    if (state !== "unknown" && state !== "finished") continue;

    // Never cross a protection or ownership boundary, even to reach a tagged grandchild.
    const tree = [entry];
    const seen = new Set([entry.pid]);
    for (const parent of tree) {
      for (const child of children.get(parent.pid) ?? []) {
        if (seen.has(child.pid) || child.threadId !== entry.threadId || !eligible(child)) continue;
        seen.add(child.pid);
        tree.push(child);
      }
    }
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
  if (shell.activeRunId !== null) return "active";
  if (shell.deletedAt !== null || shell.archivedAt !== null) return "finished";
  const last = shell.latestRunCompletedAt ?? shell.latestRunRequestedAt ?? null;
  if (last === null) return "finished";
  return nowMs - DateTime.toEpochMillis(last) >= IDLE_GRACE_MS ? "finished" : "recent";
}

const PS_COLUMNS = "pid=,ppid=,uid=,etime=,lstart=,command=";

const runPs = (args: ReadonlyArray<string>, env: NodeJS.ProcessEnv) =>
  Effect.callback<string | null>((resume) => {
    const child = NodeChildProcess.execFile(
      "ps",
      [...args],
      { env, timeout: PS_TIMEOUT_MS, maxBuffer: PS_MAX_OUTPUT_BYTES, encoding: "utf8" },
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
function environmentsFromPsE(stdout: string) {
  const byPid = new Map<number, string>();
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match !== null) byPid.set(Number(match[1]), match[2]!);
  }
  return (pid: number, command: string) => {
    // Match the entire untruncated argv before accepting any environment tokens.
    const row = byPid.get(pid);
    if (!command || !row?.startsWith(command + " ")) return undefined;
    return row
      .slice(command.length + 1)
      .split(/\s+/)
      .join("\0");
  };
}

/** Null when ps fails: an unknown list stops nothing. */
export const listProcesses = (
  platform: NodeJS.Platform,
  readPs = runPs,
): Effect.Effect<ReadonlyArray<ListedProcess> | null> =>
  Effect.gen(function* () {
    const columns =
      platform === "darwin" ? ["-axww", "-o", PS_COLUMNS] : ["-e", "-ww", "-o", PS_COLUMNS];
    const env = { ...process.env, LC_ALL: "C" };
    const stdout = yield* readPs(columns, env);
    if (stdout === null) return null;
    if (platform === "linux") return parsePs(stdout, procEnviron);
    const withEnvironment = yield* readPs(["-axww", "-E", "-o", "pid=,command="], env);
    if (withEnvironment === null) return null;
    return parsePs(stdout, environmentsFromPsE(withEnvironment));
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
    readonly threadState?: (threadId: string) => Effect.Effect<ThreadState | "unknown">;
  } = {},
) =>
  Effect.gen(function* () {
    const send = options.signal ?? signal;
    for (const member of leftover.tree) send(member.pid, "SIGTERM");
    yield* options.wait ?? Effect.sleep(KILL_AFTER_MS);
    const now = yield* relist();
    if (now === null) return;
    if (options.threadState && leftover.root.threadId) {
      const state = yield* options.threadState(leftover.root.threadId);
      if (state === "active" || state === "recent") return;
    }
    const alive = new Map(now.map((entry) => [entry.pid, entry]));
    for (const member of leftover.tree) {
      const current = alive.get(member.pid);
      if (
        current &&
        current.started === member.started &&
        current.uid === member.uid &&
        current.command === member.command &&
        current.threadId === member.threadId &&
        !current.keep
      )
        send(member.pid, "SIGKILL");
    }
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
    const stopped: Leftover[] = [];
    for (const candidate of leftovers) {
      let leftover = candidate;
      // Each previous stop waited ten seconds. Rebuild stale trees before signaling.
      if (stopped.length > 0) {
        const current = yield* input.list();
        if (current === null) break;
        const id = candidate.root.threadId!;
        const state = yield* input.threadState(id);
        const fresh = selectLeftovers({
          processes: current,
          uid: input.uid,
          ownPids: input.ownPids,
          threadState: new Map([[id, state]]),
        }).find(
          ({ root }) => root.pid === candidate.root.pid && root.started === candidate.root.started,
        );
        if (!fresh) continue;
        leftover = fresh;
      }
      yield* Effect.logWarning("stopping processes a finished thread left behind", {
        pid: leftover.root.pid,
        command: leftover.root.command,
        threadId: leftover.root.threadId,
        reason: leftover.reason,
        processes: leftover.tree.length,
      });
      yield* input.stop(leftover);
      stopped.push(leftover);
    }
    return stopped;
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
    stop: (leftover) => stopLeftover(leftover, list, { threadState }),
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
