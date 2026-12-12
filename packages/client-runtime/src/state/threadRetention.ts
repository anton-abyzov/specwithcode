// Keep recent thread snapshots for back navigation. Live subscriptions end
// when the last detail consumer leaves.
export const THREAD_SNAPSHOT_IDLE_TTL_MS = 2 * 60_000;

// Bound how many thread detail projections stay warm per registry so switching
// across many long threads cannot accumulate unbounded memory before TTL expiry.
// Keep the active thread plus two recently visited idle threads warm for fast
// back-and-forth switching without retaining dozens of multi-MB projections.
export const MAX_RETAINED_THREAD_SNAPSHOTS = 3;
