// @effect-diagnostics globalTimers:off -- The update quit bounds its waits with plain timers in the main process.
import type { UpdateQuitGuard, UpdateQuitHold } from "../app/DesktopState.ts";
import type { ScreenShareSessions } from "./screenShareSession.logic.ts";

/** Long enough for a last word to reach the viewer. */
const LAST_WORD_MS = 500;

/**
 * 1519 security review: Electron's updater quits without the app's own shutdown and waits on every
 * window, and the screen sharing banner is a window only its owner closes. Before an install, no
 * new session opens and the control helper of the last one is waited on. A live session is never
 * ended for an update (fixes round 4): the install waits for a quiet moment instead. So does a
 * helper whose exit is not confirmed in time; its banner stays.
 *
 * The fence belongs to the install attempt that took it. Only that attempt's hold lifts it, and its
 * banner goes down only at the commit right before the quit, and only while the fence still stands.
 */
export function screenShareUpdateQuitGuard(deps: {
  readonly sessions: Pick<
    ScreenShareSessions,
    "fenceForUpdate" | "holdsUpdateFence" | "liftUpdateFence" | "idle" | "controlGone"
  >;
  readonly hideBanner: () => void;
  readonly controlWaitMs: number;
}): UpdateQuitGuard {
  const { sessions } = deps;
  const within = <T>(work: Promise<T>, ms: number, otherwise: T) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      work,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(otherwise), ms);
      }),
    ]).finally(() => clearTimeout(timer));
  };
  return {
    quiet: async (signal): Promise<UpdateQuitHold | null> => {
      if (signal.aborted) return null;
      const fence = sessions.fenceForUpdate();
      if (fence === null) return null;
      const lift = () => sessions.liftUpdateFence(fence);
      // Kept for the hold's whole life: an abort after the hold was returned, before the updater
      // took it (fixes round 5), or once the attempt lets go, still lifts this fence.
      signal.addEventListener("abort", lift, { once: true });
      await within(sessions.idle(), LAST_WORD_MS, undefined);
      const gone = await within(
        sessions.controlGone().then(() => true),
        deps.controlWaitMs,
        false,
      );
      if (!gone || signal.aborted || !sessions.holdsUpdateFence(fence)) {
        lift();
        return null;
      }
      return {
        commit: () => {
          if (!sessions.holdsUpdateFence(fence)) return false;
          deps.hideBanner();
          return true;
        },
        release: lift,
      };
    },
  };
}
