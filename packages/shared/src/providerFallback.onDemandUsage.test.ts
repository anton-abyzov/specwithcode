/**
 * 1780: Antigravity reads quota only when Persi starts its agent for `/usage`,
 * so no turn renews the reading. Its routes stay eligible as before it could
 * report: a reading counts for an hour, a spent live group still blocks, and
 * an account with no quota read counts as one that reports none.
 */
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@specweave-studio/contracts";
import {
  hasUsableFallbackCapacity,
  reportsNoUsage,
  usageUnknownReason,
} from "./providerFallback.ts";
import { limitsNotice } from "./usageLimits.ts";

const now = Date.parse("2026-12-10T12:00:00Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const MODEL = "example-gemini";

const group = (usedPercent: number) => ({
  id: "Sample/weekly",
  kind: "weekly" as const,
  label: "Sample: weekly",
  modelScope: "Sample",
  modelIds: ["Example Gemini", MODEL],
  usedPercent,
  resetsAt: iso(now + 40 * 60 * 60_000),
});

function provider(driver: string, usageLimits: ServerProviderUsageLimits): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: iso(now),
    version: null,
    models: [{ slug: MODEL, name: "Example Gemini", isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
    usageLimits,
  } as ServerProvider;
}

describe("on-demand usage readings", () => {
  it("count for an hour for Antigravity and five minutes for others", () => {
    const limits = { checkedAt: iso(now - 30 * 60_000), windows: [group(40)] };
    expect(hasUsableFallbackCapacity(provider("antigravity", limits), now, MODEL)).toBe(true);
    expect(usageUnknownReason(provider("antigravity", limits), now, MODEL)).toBeNull();
    expect(hasUsableFallbackCapacity(provider("claudeAgent", limits), now, MODEL)).toBe(false);
    const old = { checkedAt: iso(now - 61 * 60_000), windows: [group(40)] };
    expect(usageUnknownReason(provider("antigravity", old), now, MODEL)?.kind).toBe("stale");
  });

  it("still block a spent live group", () => {
    const spent = { checkedAt: iso(now - 30 * 60_000), windows: [group(100)] };
    expect(hasUsableFallbackCapacity(provider("antigravity", spent), now, MODEL)).toBe(false);
    expect(reportsNoUsage(provider("antigravity", spent))).toBe(false);
  });

  it("treat an account with no quota read as one that reports none", () => {
    const unread: ServerProviderUsageLimits = {
      checkedAt: iso(now),
      windows: [],
      unavailable: { reason: "unsupported", message: "Not readable here." },
    };
    expect(reportsNoUsage(provider("antigravity", unread))).toBe(true);
    expect(reportsNoUsage(provider("claudeAgent", unread))).toBe(false);
  });
});

describe("DeepSeek balance notice", () => {
  it("names the balance instead of saying no limits were reported", () => {
    const notice = limitsNotice({
      checkedAt: iso(now),
      windows: [],
      deepSeekBalance: {
        isAvailable: true,
        balances: [{ currency: "USD", total: "1.00", granted: "0.50", toppedUp: "0.50" }],
      },
    } as ServerProviderUsageLimits);
    expect(notice).toContain("1.00 USD");
    expect(notice).not.toBe("No limits reported.");
  });
});
