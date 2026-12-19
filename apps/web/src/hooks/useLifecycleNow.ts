import { useEffect, useMemo, useState } from "react";

import { useNowMinute } from "./useNowMinute";

export interface LifecycleTimestampSource {
  readonly lifecycleSummary?:
    | {
        readonly recordedAt?: string | null | undefined;
        readonly validUntil?: string | null | undefined;
      }
    | null
    | undefined;
}

const MAX_TIMEOUT_MS = 2_147_483_647;
const LIVE_CLOCK_DRIFT_TOLERANCE_MS = 120_000;

/**
 * Wall-clock timestamp for evaluating thread lifecycle receipts and obligations.
 * Samples real `Date.now()` on mount, on minute ticks, and whenever lifecycle
 * receipts arrive so a mid-minute receipt is never treated as recorded in the
 * future by `useNowMinute()` flooring. Falls back to the minute timestamp only
 * when `useNowMinute()` is mocked to a frozen date far from wall time in tests.
 * Also schedules a one-shot refresh at the earliest upcoming `validUntil`
 * boundary so receipts expire promptly.
 */
export function useLifecycleNow(
  source?: ReadonlyArray<LifecycleTimestampSource> | LifecycleTimestampSource | null,
): number {
  const nowMinute = useNowMinute();
  const [expiryTick, setExpiryTick] = useState(0);

  let receiptCount = 0;
  let latestRecordedMs = -Infinity;
  const list = source == null ? null : Array.isArray(source) ? source : [source];
  if (list !== null) {
    for (const item of list) {
      const summary = item.lifecycleSummary;
      if (!summary) continue;
      receiptCount += 1;
      if (summary.recordedAt) {
        const recordedMs = Date.parse(summary.recordedAt);
        if (Number.isFinite(recordedMs) && recordedMs > latestRecordedMs) {
          latestRecordedMs = recordedMs;
        }
      }
    }
  }

  const nowMs = useMemo(() => {
    void expiryTick;
    void receiptCount;
    void latestRecordedMs;
    const minuteMs = Date.parse(`${nowMinute}:00Z`);
    const wallMs = Date.now();
    if (!Number.isFinite(minuteMs)) return wallMs;
    return Math.abs(wallMs - minuteMs) < LIVE_CLOCK_DRIFT_TOLERANCE_MS
      ? Math.max(minuteMs, wallMs)
      : minuteMs;
  }, [nowMinute, expiryTick, receiptCount, latestRecordedMs]);

  let nextExpiryMs = Infinity;
  if (list !== null) {
    for (const item of list) {
      const validUntil = item.lifecycleSummary?.validUntil;
      if (!validUntil) continue;
      const validUntilMs = Date.parse(validUntil);
      if (Number.isFinite(validUntilMs) && validUntilMs > nowMs && validUntilMs < nextExpiryMs) {
        nextExpiryMs = validUntilMs;
      }
    }
  }

  useEffect(() => {
    if (!Number.isFinite(nextExpiryMs)) return;
    const delayMs = Math.min(Math.max(1, nextExpiryMs - nowMs + 25), MAX_TIMEOUT_MS);
    const id = window.setTimeout(() => {
      setExpiryTick((tick) => tick + 1);
    }, delayMs);
    return () => window.clearTimeout(id);
  }, [nextExpiryMs, nowMs]);

  return nowMs;
}
