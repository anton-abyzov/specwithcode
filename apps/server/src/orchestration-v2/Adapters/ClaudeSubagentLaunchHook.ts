import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import type { ThreadId } from "@specweave-studio/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

/** The longest a launch waits for its checkpoint; past it the child starts anyway. */
export const SUBAGENT_LAUNCH_CHECKPOINT_TIMEOUT = Duration.seconds(20);

/** Launches remembered so each checkpoints once; old finished ones age out. */
const MAX_SEEN_LAUNCHES = 2_000;

/**
 * Native subagents one run may launch, forks included. Each child starts
 * with a large context of its own (a fork carries the parent's whole one),
 * so a run that fans out further is told to finish with what it has.
 */
export const MAX_SUBAGENTS_PER_RUN = 10;

/** Runs whose launch counts are kept; the oldest are forgotten first. */
const MAX_COUNTED_RUNS = 500;

export function subagentCapReason(max: number = MAX_SUBAGENTS_PER_RUN): string {
  return `This turn already launched ${max} subagents, the most one turn may start. Finish with the results you have, or continue the remaining work yourself; a new message from the person starts a new count.`;
}

type HookOutput = Awaited<ReturnType<HookCallback>>;

/** Resolves `{}` once `signal` aborts, so a stopped caller never waits. */
const untilAborted = (signal: AbortSignal) =>
  new Promise<HookOutput>((resolve) => {
    if (signal.aborted) resolve({});
    else signal.addEventListener("abort", () => resolve({}), { once: true });
  });

/**
 * Caps native subagents at `maxPerRun` launches per thread and run, then
 * checkpoints the parent thread before Claude launches a native child: the
 * Agent tool's PreToolUse hook waits for the checkpoint, once per tool use.
 * A repeated call for the same tool use waits on the same checkpoint. It
 * returns no decision, so approval and Stop work as before. A checkpoint that
 * fails or takes too long is logged and the tool goes ahead.
 */
export function makeSubagentLaunchHooks(
  checkpoint: (threadId: ThreadId) => Effect.Effect<void>,
  timeout: Duration.Duration = SUBAGENT_LAUNCH_CHECKPOINT_TIMEOUT,
  maxPerRun: number = MAX_SUBAGENTS_PER_RUN,
) {
  const launches = new Map<string, { readonly wait: Promise<HookOutput>; done: boolean }>();
  // Distinct launches per thread and run; a launch that was denied is not counted.
  const launchedByRun = new Map<string, Set<string>>();
  // Launches made before the app attached a run to the turn (a native wake
  // turn runs before its continuation run exists). The run that attaches
  // next takes them over (`attachRun`), so they never reach a later run.
  const unattachedByThread = new Map<ThreadId, Set<string>>();
  const runScope = (threadId: ThreadId, runId: string) => `${threadId}\u0000${runId}`;
  const keepRun = (scope: string, launched: Set<string>) => {
    launchedByRun.set(scope, launched);
    for (const old of launchedByRun.keys()) {
      if (launchedByRun.size <= MAX_COUNTED_RUNS) break;
      launchedByRun.delete(old);
    }
  };
  /** A run attached to the thread's turn: launches made before it count toward it. */
  const attachRun = (threadId: ThreadId, runId: string) => {
    const early = unattachedByThread.get(threadId);
    if (early === undefined) return;
    unattachedByThread.delete(threadId);
    const scope = runScope(threadId, runId);
    const launched = launchedByRun.get(scope) ?? new Set<string>();
    for (const key of early) launched.add(key);
    keepRun(scope, launched);
  };
  const overCap = (threadId: ThreadId, runId: string | undefined, key: string): boolean => {
    let launched: Set<string> | undefined;
    if (runId === undefined) {
      launched = unattachedByThread.get(threadId);
      if (launched === undefined) {
        launched = new Set();
        unattachedByThread.set(threadId, launched);
        for (const old of unattachedByThread.keys()) {
          if (unattachedByThread.size <= MAX_COUNTED_RUNS) break;
          unattachedByThread.delete(old);
        }
      }
    } else {
      attachRun(threadId, runId);
      const scope = runScope(threadId, runId);
      launched = launchedByRun.get(scope);
      if (launched === undefined) {
        launched = new Set();
        keepRun(scope, launched);
      }
    }
    if (launched.has(key)) return false;
    if (launched.size >= maxPerRun) return true;
    launched.add(key);
    return false;
  };
  const deny = (): HookOutput => ({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: subagentCapReason(maxPerRun),
    },
  });
  const forgetFinished = () => {
    for (const [key, launch] of launches) {
      if (launches.size <= MAX_SEEN_LAUNCHES) return;
      if (launch.done) launches.delete(key);
    }
  };
  const run = (threadId: ThreadId, key: string | undefined, signal: AbortSignal) =>
    Effect.runPromise(
      checkpoint(threadId).pipe(
        Effect.timeout(timeout),
        Effect.catchCause((cause) =>
          Effect.logWarning("Launching a subagent without its handoff checkpoint", {
            threadId,
            toolUseId: key,
            cause,
          }),
        ),
        Effect.as({}),
      ),
      { signal },
    ).catch((): HookOutput => ({}));
  const hook =
    (threadId: ThreadId, currentRunId: () => string | undefined): HookCallback =>
    (input, toolUseId, { signal }) => {
      if (input.hook_event_name !== "PreToolUse" || input.tool_name !== "Agent")
        return Promise.resolve({});
      const key = input.tool_use_id ?? toolUseId;
      if (key === undefined) return run(threadId, key, signal);
      const known = launches.get(key);
      if (known !== undefined)
        return known.done ? Promise.resolve({}) : Promise.race([known.wait, untilAborted(signal)]);
      // Counted before the checkpoint wait, so parallel launches cannot all pass.
      if (overCap(threadId, currentRunId(), key)) return Promise.resolve(deny());
      const launch = { wait: run(threadId, key, signal), done: false };
      launches.set(key, launch);
      void launch.wait.then(() => {
        launch.done = true;
        forgetFinished();
      });
      return launch.wait;
    };
  /** `currentRunId` names the run a launch belongs to; unknown counts toward the run that attaches next. */
  const install = (
    threadId: ThreadId,
    existing: Options["hooks"],
    currentRunId: () => string | undefined = () => undefined,
  ): NonNullable<Options["hooks"]> => ({
    ...existing,
    PreToolUse: [
      ...(existing?.PreToolUse ?? []),
      { matcher: "Agent", hooks: [hook(threadId, currentRunId)] },
    ],
  });
  /** A wake was stopped before any run attached: its launches count toward no later run. */
  const discardUnattached = (threadId: ThreadId) => {
    unattachedByThread.delete(threadId);
  };
  return Object.assign(install, { attachRun, discardUnattached });
}
