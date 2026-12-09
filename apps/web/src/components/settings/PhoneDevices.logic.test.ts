import type { RelayPhoneRecord } from "@specweave-studio/contracts/relay";
import { describe, expect, it } from "vite-plus/test";

import { visiblePhones } from "./PhoneDevices.logic";

const now = Date.parse("2026-10-31T12:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

const phone = (overrides: Partial<RelayPhoneRecord> = {}): RelayPhoneRecord => ({
  deviceId: "device-1",
  label: "Anton's iPhone",
  platform: "ios",
  model: "iPhone 16 Pro",
  appVersion: "0.1.1",
  lastSeenAt: minutesAgo(30),
  current: false,
  ...overrides,
});

describe("visiblePhones", () => {
  it("hides phones removed here before the relay listing catches up", () => {
    const kept = phone({ deviceId: "kept" });
    const removed = phone({ deviceId: "removed" });
    expect(visiblePhones([kept, removed], new Set(["removed"]))).toEqual([kept]);
  });
});

