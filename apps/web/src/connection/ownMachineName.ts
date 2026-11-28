/**
 * This computer's machine name, as its own server reports it (1327). A
 * connection reads it to tell another machine which device is asking for
 * approval. Kept here, not read from the server state, because the
 * connection layer loads before that state and must not import it.
 */
let ownMachineName: string | undefined;
const waiting = new Set<() => void>();

export const rememberOwnMachineName = (label: string | null | undefined): void => {
  ownMachineName = label?.trim() || undefined;
  if (ownMachineName === undefined) return;
  for (const resolve of waiting) resolve();
};

export const currentOwnMachineName = (): string | undefined => ownMachineName;

/** How long a first sign-in waits for the name before going on without it. */
export const OWN_MACHINE_NAME_WAIT_MS = 2_000;

/**
 * Resolves once the name is known, or after `ms`. A machine keeps the name a
 * device gives at its first sign-in, and the app's window can start that
 * sign-in before its own server has said what this computer is called.
 */
export const whenOwnMachineNameKnown = (
  ms: number = OWN_MACHINE_NAME_WAIT_MS,
  after: (ms: number, run: () => void) => unknown = (wait, run) => setTimeout(run, wait),
): Promise<void> =>
  ownMachineName !== undefined
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        const done = () => {
          waiting.delete(done);
          resolve();
        };
        waiting.add(done);
        after(ms, done);
      });

let firstWait: Promise<void> | undefined;

/** The one wait of this window: later sign-ins find it over and wait for nothing. */
export const ownMachineNameSettled = (): Promise<void> => (firstWait ??= whenOwnMachineNameKnown());
