import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

/**
 * Wake on launch (1648). Work sent to a fleet machine that is a sleeping cloud
 * environment wakes it first. The cloud environment service registers itself
 * here when it starts, so the fleet launch path needs no dependency on it
 * (that service itself reaches machines through the fleet).
 */
export interface LaunchWakeHook {
  /**
   * Null when the machine is not a cloud environment or already runs; a progress
   * line while it wakes; the reason when it cannot wake (link limit, no token).
   */
  readonly wake: (
    fleetMachineId: string,
  ) => Effect.Effect<{ readonly progress: string } | { readonly refused: string } | null>;
  readonly isRunning: (fleetMachineId: string) => Effect.Effect<boolean>;
}

let hook: LaunchWakeHook | null = null;

export const registerLaunchWake = (next: LaunchWakeHook | null) =>
  Effect.sync(() => {
    hook = next;
  });

/**
 * Some agent clients end a tool call after 60 seconds (Codex's default), so the
 * launch waits less than that and otherwise answers with the wake progress.
 */
export const DEFAULT_LAUNCH_WAKE_WAIT_MS = 50_000;

/**
 * Wakes the machine if it is a sleeping cloud environment and waits up to
 * `waitMs` for it to run. `ready` false carries the progress line to report.
 */
export const wakeBeforeLaunch = (
  fleetMachineId: string,
  options: { readonly waitMs?: number; readonly pollMs?: number } = {},
): Effect.Effect<{ readonly ready: boolean; readonly progress: string | null }> =>
  Effect.gen(function* () {
    const current = hook;
    if (current === null) return { ready: true, progress: null };
    const woken = yield* current.wake(fleetMachineId);
    if (woken === null) return { ready: true, progress: null };
    if ("refused" in woken) return { ready: false, progress: woken.refused };
    const progress = woken.progress;
    const deadline =
      (yield* Clock.currentTimeMillis) + (options.waitMs ?? DEFAULT_LAUNCH_WAKE_WAIT_MS);
    while ((yield* Clock.currentTimeMillis) < deadline) {
      if (yield* current.isRunning(fleetMachineId)) return { ready: true, progress };
      yield* Effect.sleep(options.pollMs ?? 5_000);
    }
    return {
      ready: false,
      progress: `${progress} It is still starting; send the work again in a minute or two.`,
    };
  }).pipe(Effect.catchCause(() => Effect.succeed({ ready: true, progress: null })));
