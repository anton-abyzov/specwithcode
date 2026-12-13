/**
 * Runs one probe at a time. A read that arrives while a probe runs waits for one more probe that
 * starts after the current one ends, so an answer never predates the read that asked for it, and
 * an older answer never lands after a newer one. Reads that arrive together share that probe.
 */
export const coalescedProbe = (probe: () => Promise<void>): (() => Promise<void>) => {
  let running: Promise<void> | null = null;
  let queued: Promise<void> | null = null;
  const read = (): Promise<void> => {
    if (running === null) {
      running = probe()
        .catch(() => undefined)
        .finally(() => {
          running = null;
        });
      return running;
    }
    queued ??= running.then(() => {
      queued = null;
      return read();
    });
    return queued;
  };
  return read;
};
