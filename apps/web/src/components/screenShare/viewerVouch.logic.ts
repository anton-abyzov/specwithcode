import type { ScreenShareViewerAnnounce } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry } from "effect/reactivity";

/** One deadline for discovery, signing and delivery before the socket opens. */
export const VIEWER_VOUCH_TIMEOUT_MS = 6_000;

/** Subscribe until the primary ID or a prepared connection appears in this window. */
export function waitForViewerValue<A>(
  registry: AtomRegistry.AtomRegistry,
  source: Atom.Atom<A | null>,
  signal?: AbortSignal,
): Promise<A | null> {
  const ready = Atom.make((get) => {
    const value = get(source);
    return value === null ? Effect.never : Effect.succeed(value);
  });
  return Effect.runPromise(
    AtomRegistry.getResult(registry, ready, { suspendOnWaiting: true }).pipe(
      Effect.timeout(VIEWER_VOUCH_TIMEOUT_MS),
      Effect.orElseSucceed(() => null),
    ),
    { signal },
  );
}

export interface ViewerVouchSteps<Id extends string = string> {
  readonly primary: (signal: AbortSignal) => Promise<Id | null>;
  readonly windowKey: () => Promise<string | null>;
  readonly sign: (
    own: Id,
    input: { window: string; aud: Id },
    signal: AbortSignal,
  ) => Promise<string | null>;
  readonly deliver: (vouch: string, signal: AbortSignal) => Promise<boolean>;
  readonly after?: (ms: number, run: () => void) => () => void;
}

const browserAfter = (ms: number, run: () => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export function announceViewerMachine<Id extends string>(
  target: Id,
  steps: ViewerVouchSteps<Id>,
): Promise<ScreenShareViewerAnnounce> {
  const controller = new AbortController();
  const { signal } = controller;
  let step: ScreenShareViewerAnnounce["step"] = "primary";
  const attempt = async (): Promise<ScreenShareViewerAnnounce> => {
    const own = await steps.primary(signal);
    if (own === null) return { outcome: "failed", step };
    if (own === target) return { outcome: "skipped", step };
    signal.throwIfAborted();
    step = "windowKey";
    const window = await steps.windowKey();
    if (!window) return { outcome: "failed", step };
    signal.throwIfAborted();
    step = "sign";
    const vouch = await steps.sign(own, { window, aud: target }, signal);
    if (!vouch) return { outcome: "failed", step };
    signal.throwIfAborted();
    step = "deliver";
    const linked = await steps.deliver(vouch, signal);
    return { outcome: linked ? "linked" : "unlinked", step };
  };
  return new Promise((resolve) => {
    const cancel = (steps.after ?? browserAfter)(VIEWER_VOUCH_TIMEOUT_MS, () => {
      resolve({ outcome: "timed_out", step });
      controller.abort();
    });
    attempt()
      .then(resolve, () => resolve({ outcome: "failed", step }))
      .finally(cancel);
  });
}

/** The vouch in an answer from this window's own machine, or null for anything else. */
export const vouchOf = (answer: unknown): string | null => {
  if (typeof answer !== "object" || answer === null) return null;
  const { vouch } = answer as { readonly vouch?: unknown };
  return typeof vouch === "string" && vouch.length > 0 && vouch.length <= 2048 ? vouch : null;
};
