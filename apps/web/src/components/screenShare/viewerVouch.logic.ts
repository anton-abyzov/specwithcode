/**
 * Before a view opens from the desktop app, the window asks its own machine to
 * vouch for it and hands that vouch to the machine it is about to view. That
 * machine can then name this device as one of the owner's machines ("M5")
 * from its own records, where its list held only a stand-in ("A Mac").
 *
 * One try, a few seconds at most, and every failure is dropped: a machine on
 * an older build has no such endpoint, and the view opens exactly as before.
 * The vouch names a device. It approves nothing and no decision waits on it.
 */

/** The longest the view waits for both requests together. */
export const VIEWER_VOUCH_TIMEOUT_MS = 3_000;

export interface ViewerVouchSteps {
  /** The thumbprint of this window's device key; null when it has none. */
  readonly windowKey: () => Promise<string | null>;
  /** This window's own machine signs for `window`, said to machine `aud`; null when it will not. */
  readonly sign: (input: {
    readonly window: string;
    readonly aud: string;
  }) => Promise<string | null>;
  /** Hands the vouch to the machine about to be viewed. */
  readonly deliver: (vouch: string) => Promise<unknown>;
  readonly timeoutMs?: number;
  /** Resolves after `ms`; the result cancels it. Tests hand in their own clock. */
  readonly after?: (ms: number, run: () => void) => () => void;
}

const browserAfter = (ms: number, run: () => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export type ViewerVouchOutcome = "delivered" | "skipped" | "timed_out";

/** Never rejects. `skipped` covers every step that did not answer or would not. */
export const announceViewerMachine = (
  targetEnvironmentId: string,
  steps: ViewerVouchSteps,
): Promise<ViewerVouchOutcome> => {
  const attempt = async (): Promise<ViewerVouchOutcome> => {
    const window = await steps.windowKey();
    if (window === null) return "skipped";
    const vouch = await steps.sign({ window, aud: targetEnvironmentId });
    if (typeof vouch !== "string" || vouch.length === 0) return "skipped";
    await steps.deliver(vouch);
    return "delivered";
  };
  return new Promise<ViewerVouchOutcome>((resolve) => {
    const cancel = (steps.after ?? browserAfter)(steps.timeoutMs ?? VIEWER_VOUCH_TIMEOUT_MS, () =>
      resolve("timed_out"),
    );
    attempt()
      .catch((): ViewerVouchOutcome => "skipped")
      .then((outcome) => {
        cancel();
        resolve(outcome);
      });
  });
};

/** The vouch in an answer from this window's own machine, or null for anything else. */
export const vouchOf = (answer: unknown): string | null => {
  if (typeof answer !== "object" || answer === null) return null;
  const { vouch } = answer as { readonly vouch?: unknown };
  return typeof vouch === "string" && vouch.length > 0 && vouch.length <= 2048 ? vouch : null;
};
