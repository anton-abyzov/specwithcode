import { randomUUID } from "./lib/utils";

const KEY = "specwithcode.notifications.episodes.v1";
const TTL_MS = 7 * 86400_000;
const MAX_ENTRIES = 2_000;

interface EpisodeEntry {
  active: boolean;
  id: string | null;
  revision: number;
  at: number;
}

const memory = new Map<string, EpisodeEntry>();
let lastRaw: string | null | undefined;

function syncMemoryFromStorage(): void {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === lastRaw) return;
    if (raw !== null && raw !== "" && raw !== "[]") {
      const entries: unknown = JSON.parse(raw);
      if (Array.isArray(entries)) {
        for (const entry of entries) {
          if (
            Array.isArray(entry) &&
            typeof entry[0] === "string" &&
            entry[1] &&
            typeof entry[1].active === "boolean" &&
            (typeof entry[1].id === "string" || entry[1].id === null) &&
            typeof entry[1].revision === "number" &&
            typeof entry[1].at === "number"
          ) {
            memory.set(entry[0], entry[1]);
          }
        }
      }
    }
    lastRaw = raw;
  } catch {
    /* session-only when storage is unavailable */
  }
}

function persistMemory(now: number): void {
  const entries = [...memory].filter(([, value]) => now - value.at < TTL_MS).slice(-MAX_ENTRIES);
  memory.clear();
  for (const [key, value] of entries) memory.set(key, value);
  try {
    const encoded = JSON.stringify(entries);
    window.localStorage.setItem(KEY, encoded);
    lastRaw = encoded;
  } catch {
    /* session only */
  }
}

function applyEpisodeObservation(
  scope: string,
  active: boolean,
  revision: string,
  witnessedStart: boolean,
  now: number,
): { readonly id: string | null; readonly dirty: boolean } {
  const previous = memory.get(scope);
  const timestamp = Date.parse(revision);
  if (!Number.isFinite(timestamp) || (previous && timestamp < previous.revision)) {
    return { id: null, dirty: false };
  }
  // Never persist tombstones for scopes that have never had a tracked episode:
  // baseline scans touch thousands of historical inactive threads on every load.
  if (!active && previous === undefined) {
    return { id: null, dirty: false };
  }
  const id = active
    ? previous?.active && previous.id
      ? previous.id
      : witnessedStart
        ? randomUUID()
        : null
    : null;
  if (
    previous &&
    previous.active === active &&
    previous.id === id &&
    previous.revision === timestamp
  ) {
    return { id, dirty: false };
  }
  memory.set(scope, { active, id, revision: timestamp, at: now });
  return { id, dirty: true };
}

let pendingLockOps = 0;

function withEpisodeLock<T>(run: () => T): Promise<T> {
  pendingLockOps += 1;
  const finish = () => {
    pendingLockOps = Math.max(0, pendingLockOps - 1);
  };
  const promise =
    typeof navigator !== "undefined" && navigator.locks
      ? (navigator.locks.request("specwithcode:notification-episodes", run) as Promise<T>)
      : Promise.resolve().then(run);
  return promise.finally(finish);
}

/** Fast check for whether any notification episodes are tracked in memory/storage. */
export function hasTrackedNotificationEpisodes(): boolean {
  syncMemoryFromStorage();
  return memory.size > 0;
}

/** A shared transition identity, never the shell revision itself. Serialized across clients. */
export async function observeNotificationEpisode(
  scope: string,
  active: boolean,
  revision: string,
  witnessedStart: boolean,
): Promise<string | null> {
  if (!active && pendingLockOps === 0) {
    syncMemoryFromStorage();
    const previous = memory.get(scope);
    if (previous === undefined) return null;
    const timestamp = Date.parse(revision);
    if (!Number.isFinite(timestamp) || timestamp < previous.revision) return null;
    if (!previous.active && previous.revision === timestamp) return null;
  }
  return withEpisodeLock(() => {
    syncMemoryFromStorage();
    const now = Date.now();
    const result = applyEpisodeObservation(scope, active, revision, witnessedStart, now);
    if (result.dirty) persistMemory(now);
    return result.id;
  });
}

/** End a batch of absent episodes in one lock acquisition and at most one storage write. */
export async function endNotificationEpisodesBatch(
  observations: ReadonlyArray<{ readonly scope: string; readonly revision: string }>,
): Promise<void> {
  if (observations.length === 0) return;
  let candidates = observations;
  if (pendingLockOps === 0) {
    syncMemoryFromStorage();
    if (memory.size === 0) return;
    candidates = observations.filter(({ scope, revision }) => {
      const previous = memory.get(scope);
      if (previous === undefined) return false;
      const timestamp = Date.parse(revision);
      if (!Number.isFinite(timestamp) || timestamp < previous.revision) return false;
      return previous.active || previous.revision !== timestamp;
    });
    if (candidates.length === 0) return;
  }

  await withEpisodeLock(() => {
    syncMemoryFromStorage();
    if (memory.size === 0) return;
    const now = Date.now();
    let dirty = false;
    for (const { scope, revision } of candidates) {
      if (applyEpisodeObservation(scope, false, revision, false, now).dirty) {
        dirty = true;
      }
    }
    if (dirty) persistMemory(now);
  });
}

export function __resetNotificationEpisodesForTests() {
  memory.clear();
  lastRaw = undefined;
  pendingLockOps = 0;
}
