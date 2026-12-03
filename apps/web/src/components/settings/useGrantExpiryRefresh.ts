/**
 * Reads the work grants again when one of them is due to end by itself, and when the
 * window comes back into view. A grant's "until {date}" is only true while the snapshot
 * is fresh: nothing else re-reads it while Settings stays open (1606).
 *
 * The server's clock decides when a grant has ended, and a read can fail and leave the old
 * answer in place. So a read at the end is followed by a few more, further and further
 * apart, for as long as that same end is still shown as active; then it stops.
 *
 * @module useGrantExpiryRefresh
 */
import { useEffect, useRef } from "react";
import type { StudioWorkGrantsSnapshot } from "@specweave-studio/contracts/studioFleet";

type Grants = Pick<StudioWorkGrantsSnapshot, "grants"> | null;

/** Timers cannot wait longer than this; a later end is reached by the next snapshot. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** Read a moment after the end, so the server's clock has passed it too. */
const AFTER_END_MS = 1_000;
/** Waits before each further read while the same end still shows as active. */
export const GRANT_END_RETRY_MS = [5_000, 30_000, 120_000, 600_000] as const;

/** One grant's own end: which machine's grant, and when, in epoch milliseconds. */
export interface GrantEnd {
  readonly key: string;
  readonly at: number;
}

/**
 * When each active grant ends by itself: its owner's time limit or a worker sign-in that
 * machine cannot renew, whichever comes first. Grants with no end of their own are left out.
 */
export function grantEnds(snapshot: Grants): GrantEnd[] {
  const ends: GrantEnd[] = [];
  for (const grant of snapshot?.grants ?? []) {
    if (grant.status !== "active") continue;
    let at: number | null = null;
    for (const iso of [grant.endsAt, grant.renews === true ? null : grant.expiresAt]) {
      if (!iso) continue;
      const time = Date.parse(iso);
      if (Number.isNaN(time)) continue;
      if (at === null || time < at) at = time;
    }
    if (at !== null) ends.push({ key: `${grant.coordinatorEnvironmentId}\n${at}`, at });
  }
  return ends;
}

/** Milliseconds from `now` until the read for the first end; null when nothing ends by itself. */
export function nextGrantEndIn(snapshot: Grants, now: number): number | null {
  const ends = grantEnds(snapshot);
  if (ends.length === 0) return null;
  const first = Math.min(...ends.map((end) => end.at));
  return Math.min(Math.max(first - now, 0) + AFTER_END_MS, MAX_TIMER_MS);
}

/** The reads one end has had, and when the last one was. */
type Reads = Map<string, { times: number; last: number }>;

/** When `end` is next due a read; null once its reads are used up. */
function dueAt(end: GrantEnd, reads: Reads): number | null {
  const had = reads.get(end.key);
  if (!had) return end.at + AFTER_END_MS;
  const wait = GRANT_END_RETRY_MS[had.times - 1];
  return wait === undefined ? null : had.last + wait;
}

export function useGrantExpiryRefresh(snapshot: Grants, refresh: () => void) {
  const latest = useRef(refresh);
  latest.current = refresh;
  // Kept per grant and end, so one end that used up its reads never silences another,
  // and a new snapshot with the same end keeps its count and backs off.
  const reads = useRef<Reads>(new Map());
  useEffect(() => {
    const ends = grantEnds(snapshot);
    const keys = new Set(ends.map((end) => end.key));
    for (const key of reads.current.keys()) if (!keys.has(key)) reads.current.delete(key);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      let next: number | null = null;
      for (const end of ends) {
        const due = dueAt(end, reads.current);
        if (due !== null && (next === null || due < next)) next = due;
      }
      if (next === null) return;
      const due = next;
      timer = setTimeout(
        () => {
          const now = Date.now();
          // A timer cut short by its limit has not reached the time yet: wait again.
          if (now < due) return arm();
          // One read serves every end that is due by now.
          for (const end of ends) {
            const at = dueAt(end, reads.current);
            if (at === null || at > now) continue;
            reads.current.set(end.key, {
              times: (reads.current.get(end.key)?.times ?? 0) + 1,
              last: now,
            });
          }
          latest.current();
          // An end may come back active (the server's clock is behind) or the read may
          // fail and change nothing: either way the next, later read is already set.
          arm();
        },
        Math.min(Math.max(due - Date.now(), 0), MAX_TIMER_MS),
      );
    };
    arm();
    return () => clearTimeout(timer);
  }, [snapshot]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") latest.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
}
