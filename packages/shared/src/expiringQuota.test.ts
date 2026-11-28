import type { ServerProvider, ServerProviderUsageWindow } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  describeExpiringQuota,
  EXPIRING_QUOTA_MIN_LEFT_PERCENT,
  expiringQuota,
} from "./expiringQuota.ts";

const NOW = Date.parse("2026-11-28T12:00:00.000Z");
const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const inMinutes = (minutes: number) => isoAt(NOW + minutes * 60_000);

const session = (usedPercent: number, resetsInMinutes: number): ServerProviderUsageWindow => ({
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent,
  resetsAt: inMinutes(resetsInMinutes),
  windowDurationMins: 300,
});

const weekly = (usedPercent: number, resetsInMinutes: number): ServerProviderUsageWindow => ({
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent,
  resetsAt: inMinutes(resetsInMinutes),
  windowDurationMins: 10080,
});

// expiringQuota reads only the usage snapshot, so the rest of the provider is left out.
const provider = (windows: ReadonlyArray<ServerProviderUsageWindow>): ServerProvider =>
  ({ usageLimits: { windows } }) as unknown as ServerProvider;

const quota = (windows: ReadonlyArray<ServerProviderUsageWindow>) =>
  expiringQuota(provider(windows), "gpt-6.2", NOW);

describe("expiringQuota", () => {
  it("is null without usage windows", () => {
    expect(expiringQuota({} as unknown as ServerProvider, "gpt-6.2", NOW)).toBeNull();
    expect(quota([])).toBeNull();
  });

  it("names a 5-hour window that resets within 90 minutes with much left", () => {
    expect(quota([session(30, 40), weekly(10, 3 * 24 * 60)])).toEqual({
      window: "5-hour",
      leftPercent: 70,
      resetsInMinutes: 40,
    });
  });

  it("counts a short window up to 90 minutes out and not past it", () => {
    expect(quota([session(0, 90)])?.resetsInMinutes).toBe(90);
    expect(quota([session(0, 91)])).toBeNull();
  });

  it("counts a weekly window within its last day and not before", () => {
    expect(quota([weekly(20, 24 * 60)])).toEqual({
      window: "weekly",
      leftPercent: 80,
      resetsInMinutes: 24 * 60,
    });
    expect(quota([weekly(20, 24 * 60 + 1)])).toBeNull();
  });

  it("needs at least the minimum share left", () => {
    expect(EXPIRING_QUOTA_MIN_LEFT_PERCENT).toBe(40);
    expect(quota([session(60, 30)])?.leftPercent).toBe(40);
    expect(quota([session(61, 30)])).toBeNull();
  });

  it("does not offer a weekly while another window that applies is nearly spent", () => {
    expect(quota([session(90, 4 * 60), weekly(10, 60)])).toBeNull();
  });

  it("names the window that resets first when several qualify", () => {
    expect(quota([weekly(10, 20 * 60), session(20, 50)])?.window).toBe("5-hour");
    expect(quota([session(20, 50), weekly(10, 30)])).toEqual({
      window: "weekly",
      leftPercent: 90,
      resetsInMinutes: 30,
    });
  });

  it("rounds the wait up to whole minutes, at least 1", () => {
    const soon = { ...session(0, 0), resetsAt: isoAt(NOW + 30_000) };
    expect(quota([soon])?.resetsInMinutes).toBe(1);
  });

  it("skips windows that already reset, have no reset time or no known length", () => {
    expect(quota([session(0, -5)])).toBeNull();
    const noReset: ServerProviderUsageWindow = {
      id: "five_hour",
      kind: "session",
      label: "Session",
      usedPercent: 0,
      windowDurationMins: 300,
    };
    expect(quota([noReset])).toBeNull();
    const other: ServerProviderUsageWindow = {
      id: "other",
      kind: "other",
      label: "Other",
      usedPercent: 0,
      resetsAt: inMinutes(30),
    };
    expect(quota([other])).toBeNull();
  });

  it("uses the duration of an unnamed window to pick its horizon", () => {
    const short: ServerProviderUsageWindow = {
      id: "primary",
      kind: "other",
      label: "Primary",
      usedPercent: 0,
      resetsAt: inMinutes(80),
      windowDurationMins: 360,
    };
    expect(quota([short])?.resetsInMinutes).toBe(80);
    expect(quota([{ ...short, resetsAt: inMinutes(120) }])).toBeNull();
    expect(quota([{ ...short, windowDurationMins: 361, resetsAt: inMinutes(120) }])).not.toBeNull();
  });

  it("ignores a window scoped to another model family", () => {
    const fable: ServerProviderUsageWindow = {
      ...weekly(0, 60),
      id: "seven_day_fable",
      label: "Weekly · Fable",
      modelScope: "Fable",
    };
    expect(expiringQuota(provider([fable]), "claude-opus-5-5", NOW)).toBeNull();
    expect(expiringQuota(provider([fable]), "claude-fable-5-2", NOW)?.window).toBe("Fable weekly");
  });
});

describe("describeExpiringQuota", () => {
  it("speaks in minutes under two hours and in hours after", () => {
    expect(describeExpiringQuota({ window: "5-hour", leftPercent: 70, resetsInMinutes: 40 })).toBe(
      "70% of its 5-hour quota resets in 40 min",
    );
    expect(describeExpiringQuota({ window: "weekly", leftPercent: 80, resetsInMinutes: 600 })).toBe(
      "80% of its weekly quota resets in 10 h",
    );
  });
});
