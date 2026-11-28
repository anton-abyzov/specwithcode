import type { ServerProvider } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { decodeSentFile, encodeSentFile, planFullResetReminders } from "./FullResetReminders.ts";

const HOUR = 60 * 60_000;
const NOW = Date.parse("2026-11-29T20:30:00.000Z");
const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));

const codex = (overrides: {
  readonly email?: string;
  readonly checkedAt?: number;
  readonly expiries?: ReadonlyArray<[string, number]>;
  readonly available?: number;
}): ServerProvider =>
  ({
    instanceId: "codex",
    driver: "codex",
    displayName: "Codex",
    auth: { status: "authenticated", email: overrides.email ?? "owner@example.com" },
    usageLimits: {
      checkedAt: iso(overrides.checkedAt ?? NOW - 5 * 60_000),
      windows: [
        {
          id: "weekly",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 68,
          resetsAt: iso(Date.parse("2026-12-03T15:19:00.000Z")),
          windowDurationMins: 10080,
        },
      ],
      resetCredits: {
        availableCount: overrides.available ?? (overrides.expiries ?? []).length,
        fullResetExpiries: (overrides.expiries ?? []).map(([id, at]) => ({
          id,
          expiresAt: iso(at),
        })),
      },
    },
  }) as unknown as ServerProvider;

describe("planFullResetReminders", () => {
  const nov30 = Date.parse("2026-11-30T20:15:00.000Z");
  const dec1 = Date.parse("2026-12-01T16:00:00.000Z");

  it("plans the one-day reminder for one credit and the two-day one for the next", () => {
    const planned = planFullResetReminders(
      [
        codex({
          expiries: [
            ["c1", nov30],
            ["c2", dec1],
          ],
        }),
      ],
      NOW,
      "America/New_York",
    );
    expect(planned.map((reminder) => reminder.title)).toEqual([
      "A full reset expires in 1 day",
      "A full reset expires in 2 days",
    ]);
    expect(planned[0]?.body).toBe(
      "Codex: it expires November 30 at 3:15 PM. Weekly is 68% used and starts over December 3, after this reset expires. Using it before then refills the limit now. Use it on the Usage page.",
    );
    for (const reminder of planned) {
      expect(reminder.title + reminder.body).not.toContain("owner@example.com");
    }
  });

  it("plans one reminder when two instances share an account", () => {
    const planned = planFullResetReminders(
      [codex({ expiries: [["c1", nov30]] }), codex({ expiries: [["c1", nov30]] })],
      NOW,
    );
    expect(planned).toHaveLength(1);
  });

  it("waits for a fresh reading and ignores accounts with nothing available", () => {
    expect(
      planFullResetReminders(
        [codex({ expiries: [["c1", nov30]], checkedAt: NOW - 7 * HOUR })],
        NOW,
      ),
    ).toEqual([]);
    expect(
      planFullResetReminders([codex({ expiries: [["c1", nov30]], available: 0 })], NOW),
    ).toEqual([]);
  });

  it("keeps the sent record across a restart and drops records past their credit's life", () => {
    const sent = new Map([
      ["kept", NOW - HOUR],
      ["old", NOW - 41 * 24 * HOUR],
    ]);
    expect([...decodeSentFile(encodeSentFile(sent, NOW)).keys()]).toEqual(["kept"]);
    expect(decodeSentFile("not json").size).toBe(0);
  });
});
