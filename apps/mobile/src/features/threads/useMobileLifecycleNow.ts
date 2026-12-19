import { useEffect, useMemo, useState } from "react";

export interface MobileLifecycleTimestampSource {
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
 * Second-precise wall-clock timestamp for evaluating mobile thread lifecycle
 * receipts and obligations. Samples real `Date.now()` on mount, on minute
 * ticks, and whenever lifecycle receipts arrive so a mid-minute receipt is
 * never treated as recorded in the future by a minute-floored `nowMinute`
 * string. Falls back to the minute timestamp only when a test freezes
 * `nowMinute` far from wall time. Also schedules a one-shot refresh at the
 * earliest upcoming `validUntil` boundary so short-lived receipts expire
 * promptly.
 */
export function useMobileLifecycleNow(
  threads: ReadonlyArray<MobileLifecycleTimestampSource>,
  nowMinute: string,
  wakeTick = 0,
): number {
  const [expiryTick, setExpiryTick] = useState(0);

  let receiptCount = 0;
  let latestRecordedMs = -Infinity;
  let latestValidUntilMs = -Infinity;
  for (const thread of threads) {
    const summary = thread.lifecycleSummary;
    if (!summary) continue;
    receiptCount += 1;
    if (summary.recordedAt) {
      const recordedMs = Date.parse(summary.recordedAt);
      if (Number.isFinite(recordedMs) && recordedMs > latestRecordedMs) {
        latestRecordedMs = recordedMs;
      }
    }
    if (summary.validUntil) {
      const validUntilMs = Date.parse(summary.validUntil);
      if (Number.isFinite(validUntilMs) && validUntilMs > latestValidUntilMs) {
        latestValidUntilMs = validUntilMs;
      }
    }
  }

  const nowMs = useMemo(() => {
    void expiryTick;
    void wakeTick;
    void receiptCount;
    void latestRecordedMs;
    void latestValidUntilMs;
    const minuteMs = Date.parse(`${nowMinute}:00.000Z`);
    const wallMs = Date.now();
    if (!Number.isFinite(minuteMs)) return wallMs;
    return Math.abs(wallMs - minuteMs) < LIVE_CLOCK_DRIFT_TOLERANCE_MS
      ? Math.max(minuteMs, wallMs)
      : minuteMs;
  }, [nowMinute, expiryTick, wakeTick, receiptCount, latestRecordedMs, latestValidUntilMs]);

  let nextExpiryMs = Infinity;
  for (const thread of threads) {
    const validUntil = thread.lifecycleSummary?.validUntil;
    if (!validUntil) continue;
    const validUntilMs = Date.parse(validUntil);
    if (Number.isFinite(validUntilMs) && validUntilMs > nowMs && validUntilMs < nextExpiryMs) {
      nextExpiryMs = validUntilMs;
    }
  }

  useEffect(() => {
    if (!Number.isFinite(nextExpiryMs)) return;
    const delayMs = Math.min(Math.max(1, nextExpiryMs - nowMs + 25), MAX_TIMEOUT_MS);
    const id = setTimeout(() => {
      setExpiryTick((tick) => tick + 1);
    }, delayMs);
    return () => clearTimeout(id);
  }, [nextExpiryMs, nowMs, expiryTick]);

  return nowMs;
}
