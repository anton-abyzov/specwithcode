import { ProviderInstanceId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ModelAvailability } from "../../studio/modelAvailability";
import { limitsStripChips } from "./ModelPickerLimitsStrip";
import { providerShortLabels } from "./providerShortLabel";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const DAY = 24 * 60 * 60_000;

const entry = (id: string, driverKind: string, displayName: string, agent?: string) =>
  ({
    instanceId: ProviderInstanceId.make(id),
    driverKind,
    displayName,
    acpRegistryAgentId: agent,
    snapshot: { auth: { status: "authenticated" } },
  }) as never;

const binding = (name: string, resetsAt: number | null = null) => ({
  label: name,
  name,
  scope: "account" as const,
  family: null,
  resetsAt,
});

const spentButAllowed: ModelAvailability = {
  kind: "exhausted",
  binding: binding("premium requests"),
  checkedAt: NOW,
  providerAllows: true,
};
const spent: ModelAvailability = {
  kind: "exhausted",
  binding: binding("premium requests", NOW + 20 * DAY),
  checkedAt: NOW,
  providerAllows: false,
};
const room = (leftPercent: number, name: string): ModelAvailability => ({
  kind: "room",
  leftPercent,
  tone: "ok",
  binding: binding(name, NOW + 5 * DAY),
  checkedAt: NOW,
});

const chips = (
  entries: ReadonlyArray<never>,
  states: Record<string, ModelAvailability>,
): ReadonlyArray<string> =>
  limitsStripChips({
    entries,
    usage: {
      nowMs: NOW,
      availability: (id: string) => states[id] ?? { kind: "unreported" },
      text: () => ({ short: "" }),
    } as never,
    markedInstanceId: null,
    shortLabels: providerShortLabels(entries),
  }).map((chip) => chip.text);

const copilot = entry("cop", "acpRegistry", "GitHub Copilot", "github-copilot-cli");
const enterprise = entry("cop2", "acpRegistry", "GitHub Copilot Enterprise", "github-copilot-cli");
const codex = entry("codex", "codex", "Codex");

describe("limitsStripChips", () => {
  it("names each account when two accounts of one product are at the same limit", () => {
    // December 11, 2026: both Copilot accounts spent, and the strip read as one
    // message printed twice.
    const texts = chips([copilot, enterprise, codex], {
      cop: spentButAllowed,
      cop2: spentButAllowed,
      codex: room(94, "weekly"),
    });
    expect(texts).toEqual([
      "Copilot · premium requests limit reached, extra usage allowed",
      "Copilot Enterprise · premium requests limit reached, extra usage allowed",
      "94% weekly · 5d 0h",
    ]);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it("names twins with room left too", () => {
    expect(
      chips([copilot, enterprise], {
        cop: room(40, "premium requests"),
        cop2: room(40, "premium requests"),
      }),
    ).toEqual([
      "Copilot · 40% premium requests · 5d 0h",
      "Copilot Enterprise · 40% premium requests · 5d 0h",
    ]);
  });

  it("keeps a product that is there once to its logo and limit", () => {
    expect(chips([copilot, codex], { cop: spentButAllowed, codex: room(94, "weekly") })).toEqual([
      "premium requests limit reached, extra usage allowed",
      "94% weekly · 5d 0h",
    ]);
  });

  it("does not name an account whose twin has no chip", () => {
    expect(chips([copilot, enterprise], { cop: spentButAllowed })).toEqual([
      "premium requests limit reached, extra usage allowed",
    ]);
  });

  it("names a blocked account once, not twice", () => {
    expect(chips([copilot, enterprise], { cop: spent, cop2: spentButAllowed })).toEqual([
      "Copilot · 20d 0h",
      "Copilot Enterprise · premium requests limit reached, extra usage allowed",
    ]);
  });
});
