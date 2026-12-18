// Keep recent thread snapshots for back navigation. Live subscriptions end
// when the last detail consumer leaves. The count below bounds memory; the
// time only decides how long a return stays warm, so a few minutes in another
// app or window still come back to a painted thread.
export const THREAD_SNAPSHOT_IDLE_TTL_MS = 10 * 60_000;

// Bound how many thread detail projections stay warm per registry so switching
// across many long threads cannot accumulate unbounded memory before TTL expiry.
// Keep the active thread plus two recently visited idle threads warm for fast
// back-and-forth switching without retaining dozens of multi-MB projections.
export const MAX_RETAINED_THREAD_SNAPSHOTS = 3;
