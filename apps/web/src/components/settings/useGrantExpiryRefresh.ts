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

/**
 * When the first active grant ends by itself, in epoch milliseconds: its owner's time
 * limit, or a worker sign-in that machine cannot renew. Null when none will.
 */
export function nextGrantEnd(snapshot: Grants): number | null {
  let next: number | null = null;
  for (const grant of snapshot?.grants ?? []) {
    if (grant.status !== "active") continue;
    for (const iso of [grant.endsAt, grant.renews === true ? null : grant.expiresAt]) {
      if (!iso) continue;
      const at = Date.parse(iso);
      if (Number.isNaN(at)) continue;
      if (next === null || at < next) next = at;
    }
  }
  return next;
}

/** Milliseconds from `now` until the read for that end; null when nothing ends by itself. */
export function nextGrantEndIn(snapshot: Grants, now: number): number | null {
  const end = nextGrantEnd(snapshot);
  return end === null ? null : Math.min(Math.max(end - now, 0) + AFTER_END_MS, MAX_TIMER_MS);
}

export function useGrantExpiryRefresh(snapshot: Grants, refresh: () => void) {
  const latest = useRef(refresh);
  latest.current = refresh;
  /** The end already read for, and how many reads it has had. */
  const read = useRef<{ end: number; times: number } | null>(null);
  const end = nextGrantEnd(snapshot);
  useEffect(() => {
    if (end === null) {
      read.current = null;
      return;
    }
    if (read.current?.end !== end) read.current = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      const times = read.current?.times ?? 0;
      // The first read waits for the end; later ones back off, and then give up.
      const wait =
        times === 0
          ? Math.min(Math.max(end - Date.now(), 0) + AFTER_END_MS, MAX_TIMER_MS)
          : GRANT_END_RETRY_MS[times - 1];
      if (wait === undefined) return;
      timer = setTimeout(() => {
        // A timer cut short by its limit has not reached the end yet: wait again.
        if (Date.now() < end) return arm();
        read.current = { end, times: times + 1 };
        latest.current();
        // The same end may come back active (the server's clock is behind) or the read
        // may fail and change nothing: either way the next, later read is already set.
        arm();
      }, wait);
    };
    arm();
    return () => clearTimeout(timer);
    // A new snapshot with the same end keeps its count through `read`, so it backs off.
  }, [end, snapshot]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") latest.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
}
