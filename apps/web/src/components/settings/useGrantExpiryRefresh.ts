/**
 * Reads the work grants again when one of them is due to end by itself, and when the
 * window comes back into view. A grant's "until {date}" is only true while the snapshot
 * is fresh: nothing else re-reads it while Settings stays open (1606).
 *
 * @module useGrantExpiryRefresh
 */
import { useEffect, useRef } from "react";
import type { StudioWorkGrantsSnapshot } from "@specweave-studio/contracts/studioFleet";

/** Timers cannot wait longer than this; a later end is reached by the next snapshot. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** Read a moment after the end, so the server's clock has passed it too. */
const AFTER_END_MS = 1_000;

/**
 * Milliseconds from `now` until the first active grant ends by itself: its owner's time
 * limit, or a worker sign-in that machine cannot renew. Null when none will.
 */
export function nextGrantEndIn(
  snapshot: Pick<StudioWorkGrantsSnapshot, "grants"> | null,
  now: number,
): number | null {
  let next: number | null = null;
  for (const grant of snapshot?.grants ?? []) {
    if (grant.status !== "active") continue;
    const ends = [grant.endsAt, grant.renews === true ? null : grant.expiresAt];
    for (const iso of ends) {
      if (!iso) continue;
      const at = Date.parse(iso);
      if (Number.isNaN(at)) continue;
      if (next === null || at < next) next = at;
    }
  }
  return next === null ? null : Math.min(Math.max(next - now, 0) + AFTER_END_MS, MAX_TIMER_MS);
}

export function useGrantExpiryRefresh(
  snapshot: Pick<StudioWorkGrantsSnapshot, "grants"> | null,
  refresh: () => void,
) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const wait = nextGrantEndIn(snapshot, Date.now());
    if (wait === null) return;
    const timer = setTimeout(() => latest.current(), wait);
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
