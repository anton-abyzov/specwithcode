/**
 * The first "Open System Settings" press for Screen Recording (1519 AC-21).
 *
 * macOS shows its own Screen Recording prompt once per app, the first time the
 * app asks (`CGRequestScreenCaptureAccess`), and that prompt also adds the app
 * to the list. After that it never prompts again, so the app opens the exact
 * Privacy & Security pane instead. Electron cannot tell the two cases apart:
 * Chromium reports Screen Recording only as granted or denied, never
 * `not-determined`. So the app remembers that it asked, in memory and in a
 * marker file, and asks the system at most once per install or reset.
 * The request is the app's own first capture attempt (`desktopCapturer`), in
 * the app's process, so the prompt names SpecWithCode.
 */

export interface ScreenRecordingRequestDeps {
  /** Whether the app may record the screen now, including grants made after launch. */
  readonly granted: () => Promise<boolean>;
  /** Whether this app already asked macOS (the marker). */
  readonly wasAsked: () => Promise<boolean>;
  /** Writes the marker. */
  readonly markAsked: () => Promise<void>;
  /** Removes the marker (after a reset of this app's entry, or a request that never ran). */
  readonly forgetAsked: () => Promise<void>;
  /** Asks macOS, which shows its prompt if it never asked this app. Rejects when the call could not run. */
  readonly showSystemPrompt: () => Promise<void>;
  /** Opens Privacy & Security > Screen & System Audio Recording. */
  readonly openPrivacyPane: () => void;
}

export type ScreenRecordingRequestOutcome =
  /** Already allowed, or allowed in the system prompt just now. */
  | "granted"
  /** macOS showed (or was asked to show) its own prompt. Nothing else opened. */
  | "system-prompt"
  /** The Privacy & Security pane opened. The caller shows its drag-to-allow helper. */
  | "privacy-pane";

export interface ScreenRecordingRequester {
  readonly request: () => Promise<ScreenRecordingRequestOutcome>;
  /** After a reset of this app's entry: the next request asks macOS again. */
  readonly forget: () => Promise<void>;
}

export function makeScreenRecordingRequester(
  deps: ScreenRecordingRequestDeps,
): ScreenRecordingRequester {
  // Set before any await, so a second press during the first never asks twice.
  let askedHere = false;
  let inFlight: Promise<ScreenRecordingRequestOutcome> | undefined;
  // Requests and resets run one at a time, in the order they were made, so a
  // reset never deletes a marker a request is writing, nor reads a stale one.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };

  const openPane = (): ScreenRecordingRequestOutcome => {
    deps.openPrivacyPane();
    return "privacy-pane";
  };

  const run = async (): Promise<ScreenRecordingRequestOutcome> => {
    if (await deps.granted()) return "granted";
    if (askedHere || (await deps.wasAsked().catch(() => false))) {
      askedHere = true;
      return openPane();
    }
    askedHere = true;
    // Written before asking: if the app quits while the prompt is up, the next
    // launch opens the pane rather than asking again.
    await deps.markAsked().catch(() => undefined);
    try {
      await deps.showSystemPrompt();
    } catch {
      // The request never reached macOS. The pane is the only way left on this
      // press; a later launch may ask again, so the marker goes (this launch
      // keeps `askedHere`, so it never loops).
      await deps.forgetAsked().catch(() => undefined);
      return openPane();
    }
    if (await deps.granted()) return "granted";
    return "system-prompt";
  };

  return {
    request: () => {
      if (inFlight) return inFlight;
      const current: Promise<ScreenRecordingRequestOutcome> = enqueue(run).finally(() => {
        if (inFlight === current) inFlight = undefined;
      });
      inFlight = current;
      return current;
    },
    // Runs after any request already made, and a press after it starts a new
    // request that asks macOS. A marker that cannot be removed is an error:
    // the reset would otherwise go to the pane.
    forget: () => {
      inFlight = undefined;
      return enqueue(async () => {
        await deps.forgetAsked();
        askedHere = false;
      });
    },
  };
}

/**
 * Asks macOS through the app's own first capture attempt, which calls
 * `CGRequestScreenCaptureAccess` in the app's process. Electron rejects while
 * access is missing ("Failed to get sources."), after it has asked, so a
 * rejection counts as asked. Waits at most `waitMs`; macOS shows its prompt on
 * its own. Only a call that cannot start (a synchronous throw) fails.
 */
export function askThroughCapture(
  getSources: () => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
  waitMs: number,
): Promise<void> {
  const asked = getSources().then(
    () => undefined,
    () => undefined,
  );
  return Promise.race([asked, wait(waitMs)]).then(() => undefined);
}
