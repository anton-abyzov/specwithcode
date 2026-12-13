import { beforeAll, describe, expect, it } from "vite-plus/test";
import { ProviderInstanceId } from "@specweave-studio/contracts";
import { setLocalePreference } from "../../i18n";
import {
  addFallbackEntry,
  clock,
  MAX_FALLBACK_MODELS,
  moveFallbackEntry,
  reorderFallbackEntry,
} from "./FallbackOrderList";

const codex = ProviderInstanceId.make("codex");
const claude = ProviderInstanceId.make("claudeAgent");

describe("fallback order", () => {
  it("adds entries in order and refuses duplicates and overflow", () => {
    let order = addFallbackEntry([], codex, "gpt-6-astra");
    order = addFallbackEntry(order, codex, "gpt-6.1-sol");
    order = addFallbackEntry(order, codex, "gpt-6-astra");
    expect(order.map((entry) => entry.model)).toEqual(["gpt-6-astra", "gpt-6.1-sol"]);
    let full = order;
    for (let at = 0; at < MAX_FALLBACK_MODELS + 2; at += 1)
      full = addFallbackEntry(full, claude, `model-${at}`);
    expect(full).toHaveLength(MAX_FALLBACK_MODELS);
  });

  it("moves an entry up or down and ignores moves past either end", () => {
    const order = [
      addFallbackEntry([], codex, "gpt-6-astra")[0]!,
      addFallbackEntry([], codex, "gpt-6.1-sol")[0]!,
      addFallbackEntry([], claude, "claude-opus-5-5")[0]!,
    ];
    expect(moveFallbackEntry(order, 2, -1).map((entry) => entry.model)).toEqual([
      "gpt-6-astra",
      "claude-opus-5-5",
      "gpt-6.1-sol",
    ]);
    expect(moveFallbackEntry(order, 0, -1)).toBe(order);
    expect(moveFallbackEntry(order, 2, 1)).toBe(order);
  });

  it("drag-reorders an entry to a new position and ignores invalid drops", () => {
    const order = [
      addFallbackEntry([], codex, "gpt-6-astra")[0]!,
      addFallbackEntry([], codex, "gpt-6.1-sol")[0]!,
      addFallbackEntry([], claude, "claude-opus-5-5")[0]!,
    ];
    expect(reorderFallbackEntry(order, 0, 2).map((entry) => entry.model)).toEqual([
      "gpt-6.1-sol",
      "claude-opus-5-5",
      "gpt-6-astra",
    ]);
    expect(reorderFallbackEntry(order, 2, 0).map((entry) => entry.model)).toEqual([
      "claude-opus-5-5",
      "gpt-6-astra",
      "gpt-6.1-sol",
    ]);
    expect(reorderFallbackEntry(order, 1, 1)).toBe(order);
    expect(reorderFallbackEntry(order, -1, 0)).toBe(order);
    expect(reorderFallbackEntry(order, 0, 3)).toBe(order);
  });
});

describe("clock", () => {
  // Local wall-clock times, so the words do not depend on the machine's zone.
  const now = new Date(2026, 11, 11, 13, 0).getTime();
  beforeAll(() => setLocalePreference("en"));

  it("shows only the time today", () => {
    expect(clock(new Date(2026, 11, 11, 15, 30).getTime(), now)).toBe("3:30 PM");
  });

  it("adds the weekday within 6 days", () => {
    expect(clock(new Date(2026, 11, 12, 15, 30).getTime(), now)).toBe("Sat 3:30 PM");
    expect(clock(new Date(2026, 11, 17, 12, 0).getTime(), now)).toBe("Thu 12:00 PM");
  });

  it("adds the month and day further out, so a weekday never names the wrong week", () => {
    expect(clock(new Date(2026, 11, 31, 19, 0).getTime(), now)).toBe("Thu, Dec 31, 7:00 PM");
    expect(clock(new Date(2026, 11, 17, 13, 1).getTime(), now)).toBe("Thu, Dec 17, 1:01 PM");
  });
});
