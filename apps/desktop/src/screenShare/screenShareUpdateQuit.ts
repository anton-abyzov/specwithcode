// @effect-diagnostics globalTimers:off -- The update quit bounds its waits with plain timers in the main process.
import type { UpdateQuitGuard } from "../app/DesktopState.ts";
import type { ScreenShareSessions } from "./screenShareSession.logic.ts";

/** Long enough for a last word to reach the viewer. */
const LAST_WORD_MS = 500;

/**
 * 1519 security review: Electron's updater quits without the app's own shutdown and waits on every
 * window, and the screen sharing banner is a window only its owner closes. Before the install, no
 * new session opens, a live one ends when a person asked for the install, the control helper is
 * waited on and the banner is taken down. A helper whose exit is not confirmed in time keeps its
 * banner, and the install is left for later.
 */
export function screenShareUpdateQuitGuard(deps: {
  readonly sessions: Pick<
    ScreenShareSessions,
    "fenceForUpdate" | "resumeAfterUpdate" | "idle" | "controlGone"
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
    quiet: async ({ endLive }) => {
      if (!sessions.fenceForUpdate(endLive)) return false;
      await within(sessions.idle(), LAST_WORD_MS, undefined);
      const gone = await within(
        sessions.controlGone().then(() => true),
        deps.controlWaitMs,
        false,
      );
      if (!gone) return false;
      deps.hideBanner();
      return true;
    },
    resume: () => sessions.resumeAfterUpdate(),
  };
}
