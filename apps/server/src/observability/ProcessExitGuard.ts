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
 * teardown, so an uncaught error still reaches stderr. On macOS the helper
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
import * as NodePath from "node:path";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import { appendServerLifecycleSync, serverLifecyclePath } from "./serverLifecycleLog.ts";
import { STALL_SAMPLES_DIR } from "./stallWatchdogThread.ts";

/** How long Node's own teardown gets after the `exit` event. */
const EXIT_DEADLINE_SECONDS = 5;
/**
 * How long a stop request (SIGTERM, SIGINT) gets. Longer than any supervisor
 * waits (launchd gives a boot service 90 s), so this only ends a stop that
 * nobody else would.
 */
const STOP_DEADLINE_SECONDS = 120;

// $1 server pid, $2 seconds to wait, $3 lifecycle file, $4 reason, $5 folder for the sample.
// The check runs every second so the helper leaves as soon as the server has.
// The sample gets three seconds, so the whole wait stays under ten, and the
// parent is checked again after it. The sampler is ended only while it is
// still this shell's child: its pid may belong to someone else once it is gone.
const HELPER_SCRIPT = [
  "umask 077",
  "n=0",
  'while [ "$n" -lt "$2" ]; do',
  "  sleep 1",
  "  parent=$(ps -o ppid= -p $$ 2>/dev/null | tr -d ' ')",
  '  [ "$parent" = "$1" ] || exit 0',
  "  n=$((n + 1))",
  "done",
  'if [ -n "$5" ] && [ -x /usr/bin/sample ]; then',
  '  mkdir -p "$5" 2>/dev/null',
  '  /usr/bin/sample "$1" 1 -mayDie -file "$5/$(date -u +%Y-%m-%dT%H-%M-%SZ)-exit-$1.sample.txt" >/dev/null 2>&1 &',
  "  s=$!",
  "  i=0",
  '  while kill -0 "$s" 2>/dev/null && [ "$i" -lt 3 ]; do sleep 1; i=$((i + 1)); done',
  '  if kill -0 "$s" 2>/dev/null; then',
  "    sp=$(ps -o ppid= -p \"$s\" 2>/dev/null | tr -d ' ')",
  '    [ "$sp" = "$$" ] && kill -9 "$s" 2>/dev/null',
  "  fi",
  "  parent=$(ps -o ppid= -p $$ 2>/dev/null | tr -d ' ')",
  '  [ "$parent" = "$1" ] || exit 0',
  "fi",
  'mkdir -p "$(dirname "$3")" 2>/dev/null',
  'printf \'{"time":"%s","pid":%s,"kind":"forced-exit","role":"server","reason":"%s"}\\n\' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$4" >> "$3" 2>/dev/null',
  'kill -9 "$1"',
].join("\n");

export interface ExitDeadlineInput {
  readonly pid: number;
  readonly seconds: number;
  readonly lifecyclePath: string;
  /** `exit`: the process began to exit. `stop`: it was asked to stop. */
  readonly reason: "exit" | "stop";
  /** Where the sample of a process that is about to be ended goes (macOS). */
  readonly samplesDir?: string;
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
 * `NodeRuntime.runMain` does; on their own they would only delay the stop
 * until the deadline. They leave after the first stop request, so a second
 * signal is never held back by this guard.
 */
export function installExitGuard(input: ExitGuardInput): () => void {
  const proc = input.proc ?? process;
  const spawn = input.spawn ?? NodeChildProcess.spawn;
  const lifecyclePath = serverLifecyclePath(input.logsDir);
  const samplesDir = NodePath.join(input.logsDir, STALL_SAMPLES_DIR);
  let stopRequested = false;

  const onStop = () => {
    stopRequested = true;
    proc.off("SIGTERM", onStop);
    proc.off("SIGINT", onStop);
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
  };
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

  proc.on("SIGTERM", onStop);
  proc.on("SIGINT", onStop);
  // First in line: a listener registered earlier that never returns would
  // otherwise keep the deadline from ever starting.
  proc.prependListener("exit", onExit);
  return () => {
    proc.off("SIGTERM", onStop);
    proc.off("SIGINT", onStop);
    proc.off("exit", onExit);
  };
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
      installExitGuard({ logsDir });
    });
  }),
);
