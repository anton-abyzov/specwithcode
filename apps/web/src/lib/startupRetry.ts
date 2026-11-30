import { useEffect, useState } from "react";

/**
 * Waits between re-runs of the window's startup gate while the local service
 * does not answer: 1 s, doubling, then every 15 s for as long as the window
 * stays open. The gate itself polls every 500 ms for a minute before it gives
 * up a run, so this only spaces out the later runs.
 */
export const STARTUP_RETRY_FIRST_DELAY_MS = 1_000;
export const STARTUP_RETRY_MAX_DELAY_MS = 15_000;
/** After this long the Starting view says the service has not answered yet. */
export const STARTUP_SLOW_AFTER_MS = 2 * 60_000;

export function startupRetryDelayMs(attempt: number): number {
  const exponent = Math.max(0, Math.min(attempt, 10));
  return Math.min(STARTUP_RETRY_FIRST_DELAY_MS * 2 ** exponent, STARTUP_RETRY_MAX_DELAY_MS);
}

/**
 * One wait for the service, shared by every Starting view this window shows:
 * re-running the gate unmounts the view and mounts a new one when that run
 * fails too, and the count and start time must carry over.
 */
interface StartupWait {
  readonly startedAt: number;
  attempts: number;
  /** The last failure's report, kept while the next attempt runs. */
  details?: string;
  reason?: string | undefined;
}

let currentWait: StartupWait | null = null;

export function beginStartupWait(now: number = Date.now()): StartupWait {
  currentWait ??= { startedAt: now, attempts: 0 };
  return currentWait;
}

/** The startup wait in progress, if the service has not answered yet. */
export function readStartupWait(): Readonly<StartupWait> | null {
  return currentWait;
}

/** Keeps the last failure's report for every Starting view of this wait. */
export function recordStartupFailure(
  details: string,
  reason: string | undefined,
  now: number = Date.now(),
): void {
  const wait = beginStartupWait(now);
  wait.details = details;
  wait.reason = reason;
}

/** The gate reached the service: the next outage starts a fresh wait. */
export function endStartupWait(): void {
  currentWait = null;
}

/**
 * Re-runs the startup gate on its own while it cannot reach the service:
 * after each backoff delay, and at once when the desktop says the service is
 * ready. The event only shortens a wait; the timer alone recovers a window
 * that missed it (a reattach while the gate was still polling, or a service
 * that came back on the same port).
 */
export function useStartupRetry(active: boolean, retry: () => unknown): void {
  useEffect(() => {
    if (!active) return;
    const wait = beginStartupWait();
    let disposed = false;
    let running = false;
    const runOnce = () => {
      if (disposed || running) return;
      running = true;
      wait.attempts += 1;
      void Promise.resolve()
        .then(retry)
        .catch(() => undefined)
        .finally(() => {
          running = false;
          // A run that failed again remounts this view with a new timer; one
          // that left this view mounted (nothing changed) schedules the next.
          if (!disposed) schedule();
        });
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(runOnce, startupRetryDelayMs(wait.attempts));
    };
    schedule();
    const stopListening = window.desktopBridge?.onBackendReady?.(runOnce);
    return () => {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      stopListening?.();
    };
  }, [active, retry]);
}

/** Whether the current startup wait has lasted long enough to say so. */
export function useStartupWaitIsSlow(): boolean {
  const [startedAt] = useState(() => beginStartupWait().startedAt);
  const [slow, setSlow] = useState(() => Date.now() - startedAt >= STARTUP_SLOW_AFTER_MS);
  useEffect(() => {
    if (slow) return;
    const timer = setTimeout(
      () => setSlow(true),
      Math.max(0, startedAt + STARTUP_SLOW_AFTER_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [slow, startedAt]);
  return slow;
}
