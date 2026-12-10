/**
 * Shares one synchronous bridge read between callers that ask within a short
 * window. The renderer reads some desktop values several times per poll from
 * different modules, and each `sendSync` blocks its main thread.
 */
export interface CoalescedRead<T> {
  readonly get: () => T;
  /** Forget the shared value, so the next `get` reads again. */
  readonly clear: () => void;
}

export function coalescedRead<T>(input: {
  readonly read: () => T;
  readonly windowMs: number;
  readonly now: () => number;
}): CoalescedRead<T> {
  let cached: { readonly value: T; readonly readAtMs: number } | undefined;
  return {
    get: () => {
      const nowMs = input.now();
      if (
        cached !== undefined &&
        nowMs >= cached.readAtMs &&
        nowMs - cached.readAtMs < input.windowMs
      ) {
        return cached.value;
      }
      const value = input.read();
      cached = { value, readAtMs: nowMs };
      return value;
    },
    clear: () => {
      cached = undefined;
    },
  };
}
