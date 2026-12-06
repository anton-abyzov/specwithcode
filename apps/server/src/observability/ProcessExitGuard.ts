// @effect-diagnostics nodeBuiltinImport:off - the deadline helper has to start synchronously from an exit listener, where no Effect runtime runs.
/**
 * Puts a deadline on the server's own exit.
 *
 * A Node process can start to exit and never finish: the `exit` event runs,
 * then the native teardown waits on a thread, a handle or a queued request
 * that never completes. The process is then alive, deaf to SIGTERM and does
 * no work, and every supervisor that restarts on exit waits forever. That
 * happened on December 5, 2026 for 24.5 minutes (increment 1668).
 *
 * The guard starts a small detached shell helper when the process begins to
 * exit, and when it is asked to stop. The helper waits, then ends the server
 * with SIGKILL if it is still there. It tells "still there" by its own parent
 * process, never by pid alone: once the server is gone the helper has another
 * parent, so a reused pid is never signalled. Node keeps its first seconds of
 * teardown; an uncaught error's text reaches stderr only when no `exit`
 * listener hangs first, so the `fatal` line is the record of it. On macOS the helper
 * first writes a one-second sample of the hung process's native stacks, which
 * is the only record of the step that never returned.
 *
 * The `exit` listener is put in front of every listener registered before it:
 * a listener that never returns must not keep the helper from starting.
 *
 * The listeners stay for the life of the process on purpose: a graceful stop
 * ends in the same native teardown, after every Effect finalizer has run.
 *
 * POSIX only. See "Server lifecycle record" in docs/operations/observability.md.
 *
 * @module ProcessExitGuard
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import {
  appendServerLifecycleSync,
  serverLifecyclePath,
  trimServerLifecycleSync,
} from "./serverLifecycleLog.ts";
import { STALL_SAMPLES_DIR } from "./stallWatchdogThread.ts";

/** How long Node's own teardown gets after the `exit` event. */
const EXIT_DEADLINE_SECONDS = 5;
/**
 * How long a stop request (SIGTERM, SIGINT) gets. Longer than any supervisor
 * waits (launchd gives a boot service 90 s), so this only ends a stop that
 * nobody else would.
 */
const STOP_DEADLINE_SECONDS = 120;

// $1 server pid, $2 seconds to wait, $3 lifecycle file, $4 reason, $5 folder for the sample,
// $6 the sampling program (tests pass a stand-in).
// The check runs every second so the helper leaves as soon as the server has.
// The server waits three seconds for the sample, so the whole wait stays under
// ten, and the parent is checked again after it. The sampler itself is not
// ended then: it took what it needs from the process when it started
// (`-mayDie`), and on a loaded machine it needs longer than three seconds to
// write its report. It gets 30 more once the server is gone. It is ended only
// while it is still this shell's child: its pid may belong to someone else
// once it is gone.
/**
 * Shell function: prints the parent of process `$1`. Linux answers from
 * `/proc`, so the helper also works where no `ps` is installed (a slim
 * container image); elsewhere `ps` answers. `$2` is another proc folder, for tests.
 */
export const PARENT_OF_FUNCTION = [
  "parent_of() {",
  '  if [ -r "${2:-/proc}/$1/stat" ]; then',
  // "pid (name) state parent ...": the name may hold spaces and brackets.
  '    IFS= read -r st < "${2:-/proc}/$1/stat" 2>/dev/null || [ -n "$st" ] || return 0',
  "    st=${st##*) }",
  "    st=${st#* }",
  "    printf '%s' \"${st%% *}\"",
  "  else",
  "    ps -o ppid= -p \"$1\" 2>/dev/null | tr -d ' '",
  "  fi",
  "}",
].join("\n");

const HELPER_SCRIPT = [
  "umask 077",
  PARENT_OF_FUNCTION,
  // Gives the sampler `$s` up to `$1` more seconds, then ends it.
  "end_sampler() {",
  '  [ -n "$s" ] || return 0',
  "  i=0",
  '  while kill -0 "$s" 2>/dev/null && [ "$i" -lt "$1" ]; do sleep 1; i=$((i + 1)); done',
  '  kill -0 "$s" 2>/dev/null || return 0',
  '  sp=$(parent_of "$s")',
  '  [ "$sp" = "$$" ] && kill -9 "$s" 2>/dev/null',
  "  return 0",
  "}",
  's=""',
  "n=0",
  'while [ "$n" -lt "$2" ]; do',
  "  sleep 1",
  "  parent=$(parent_of $$)",
  '  [ "$parent" = "$1" ] || exit 0',
  "  n=$((n + 1))",
  "done",
  "sampler=${6:-/usr/bin/sample}",
  'if [ -n "$5" ] && [ -x "$sampler" ]; then',
  '  mkdir -p "$5" 2>/dev/null',
  '  "$sampler" "$1" 1 -mayDie -file "$5/$(date -u +%Y-%m-%dT%H-%M-%SZ)-exit-$1.sample.txt" >/dev/null 2>&1 &',
  "  s=$!",
  "  i=0",
  '  while kill -0 "$s" 2>/dev/null && [ "$i" -lt 3 ]; do sleep 1; i=$((i + 1)); done',
  "  parent=$(parent_of $$)",
  // The server left by itself: nothing hung, so there is nothing to keep a sample of.
  '  if [ "$parent" != "$1" ]; then end_sampler 0; exit 0; fi',
  "fi",
  'mkdir -p "$(dirname "$3")" 2>/dev/null',
  'printf \'{"time":"%s","pid":%s,"kind":"forced-exit","role":"server","reason":"%s"}\\n\' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$4" >> "$3" 2>/dev/null',
  'kill -9 "$1"',
  "end_sampler 30",
].join("\n");

export interface ExitDeadlineInput {
  readonly pid: number;
  readonly seconds: number;
  readonly lifecyclePath: string;
  /** `exit`: the process began to exit. `stop`: it was asked to stop. */
  readonly reason: "exit" | "stop";
  /** Where the sample of a process that is about to be ended goes (macOS). */
  readonly samplesDir?: string;
  /** The sampling program, `/usr/bin/sample` when left out. Tests pass a stand-in. */
  readonly sampler?: string;
}

/** The helper's command line. Values travel as arguments, never inside the script. */
export function exitDeadlineCommand(input: ExitDeadlineInput): {
  readonly file: string;
  readonly args: ReadonlyArray<string>;
} {
  return {
    file: "/bin/sh",
    args: [
      "-c",
      HELPER_SCRIPT,
      "exit-deadline",
      String(input.pid),
      String(Math.max(1, Math.trunc(input.seconds))),
      input.lifecyclePath,
      input.reason,
      input.samplesDir ?? "",
      ...(input.sampler === undefined ? [] : [input.sampler]),
    ],
  };
}

type SpawnHelper = (
  file: string,
  args: ReadonlyArray<string>,
  options: { readonly detached: true; readonly stdio: "ignore" },
) => { readonly unref: () => void; readonly on: (event: "error", listener: () => void) => unknown };

/** Starts the helper. Never throws: a failed start leaves the exit as it was. */
export function startExitDeadline(
  input: ExitDeadlineInput,
  spawn: SpawnHelper = NodeChildProcess.spawn,
): boolean {
  try {
    const command = exitDeadlineCommand(input);
    const child = spawn(command.file, command.args, { detached: true, stdio: "ignore" });
    // A spawn that fails later reports through `error`; unheard, it would be an uncaught error.
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

interface GuardedProcess {
  readonly pid: number;
  readonly on: (
    event: "exit" | "SIGTERM" | "SIGINT",
    listener: (...args: any[]) => void,
  ) => unknown;
  readonly prependListener: (event: "exit", listener: (...args: any[]) => void) => unknown;
  readonly off: (
    event: "exit" | "SIGTERM" | "SIGINT",
    listener: (...args: any[]) => void,
  ) => unknown;
  readonly listenerCount: (event: "SIGTERM" | "SIGINT") => number;
  readonly kill: (pid: number, signal: "SIGTERM" | "SIGINT") => unknown;
}

export interface ExitGuardInput {
  readonly logsDir: string;
  readonly proc?: GuardedProcess;
  readonly spawn?: SpawnHelper;
  readonly exitSeconds?: number;
  readonly stopSeconds?: number;
}

/**
 * Installs the listeners and returns a function that removes them (for tests).
 *
 * The stop listeners assume another listener ends the process, as
 * `NodeRuntime.runMain` does. They leave after the first stop request, so a
 * second signal is never held back by this guard. When no other listener is
 * left (the main program finished and took its own away, and something still
 * keeps the process alive), the guard sends the signal again so the system's
 * default ends the process now instead of at the deadline.
 */
export function installExitGuard(input: ExitGuardInput): () => void {
  const proc = input.proc ?? process;
  const spawn = input.spawn ?? NodeChildProcess.spawn;
  const lifecyclePath = serverLifecyclePath(input.logsDir);
  const samplesDir = NodePath.join(input.logsDir, STALL_SAMPLES_DIR);
  let stopRequested = false;

  const onStop = (signal: "SIGTERM" | "SIGINT") => {
    stopRequested = true;
    proc.off("SIGTERM", onTerminate);
    proc.off("SIGINT", onInterrupt);
    startExitDeadline(
      {
        pid: proc.pid,
        seconds: input.stopSeconds ?? STOP_DEADLINE_SECONDS,
        lifecyclePath,
        reason: "stop",
        samplesDir,
      },
      spawn,
    );
    if (proc.listenerCount(signal) > 0) return;
    try {
      proc.kill(proc.pid, signal);
    } catch {
      // The deadline above still ends it.
    }
  };
  const onTerminate = () => onStop("SIGTERM");
  const onInterrupt = () => onStop("SIGINT");
  const onExit = (code: number) => {
    if (code !== 0 && !stopRequested) {
      appendServerLifecycleSync(input.logsDir, {
        pid: proc.pid,
        kind: "exit-unexpected",
        role: "server",
        code,
      });
    }
    startExitDeadline(
      {
        pid: proc.pid,
        seconds: input.exitSeconds ?? EXIT_DEADLINE_SECONDS,
        lifecyclePath,
        reason: "exit",
        samplesDir,
      },
      spawn,
    );
  };

  proc.on("SIGTERM", onTerminate);
  proc.on("SIGINT", onInterrupt);
  // First in line: a listener registered earlier that never returns would
  // otherwise keep the deadline from ever starting.
  proc.prependListener("exit", onExit);
  return () => {
    proc.off("SIGTERM", onTerminate);
    proc.off("SIGINT", onInterrupt);
    proc.off("exit", onExit);
  };
}

/** How many process samples (stall and exit) are kept. */
export const KEEP_SAMPLES = 10;

/** Keeps the newest samples. Their names start with the time, so name order is age order. */
export function pruneSamplesSync(samplesDir: string, keep: number): void {
  try {
    const names = NodeFS.readdirSync(samplesDir)
      .filter((name) => name.endsWith(".sample.txt"))
      .sort();
    for (const name of names.slice(0, Math.max(0, names.length - keep))) {
      NodeFS.rmSync(NodePath.join(samplesDir, name), { force: true });
    }
  } catch {
    // No folder yet.
  }
}

/**
 * Cuts the lifecycle file and the samples folder back at start. The exit
 * helper adds lines and samples without looking at what is there, and it runs
 * whether or not a stall watchdog does.
 */
export function tidyServerLifecycleFilesSync(logsDir: string): void {
  trimServerLifecycleSync(logsDir);
  pruneSamplesSync(NodePath.join(logsDir, STALL_SAMPLES_DIR), KEEP_SAMPLES);
}

let installed = false;

/** Installs the guard once for this process. Windows has no helper, so it does nothing there. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    if ((yield* HostProcessPlatform) === "win32") return;
    const { logsDir } = yield* ServerConfig.ServerConfig;
    yield* Effect.sync(() => {
      if (installed) return;
      installed = true;
      tidyServerLifecycleFilesSync(logsDir);
      installExitGuard({ logsDir });
    });
  }),
);
