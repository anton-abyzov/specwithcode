import { describe, it, expect } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { fallbackSelectionKey } from "@specweave-studio/shared/providerFallback";
import { routineCooldowns, routineTrack } from "./ScheduledTaskRouting.ts";
import { routineRoute } from "./ScheduledTaskProviderRoute.ts";
import { provider } from "../studio/fixtures.ts";

const hour = 3_600_000;
const now = Date.parse("2026-10-21T11:00:00.000Z");
const pick = { instanceId: ProviderInstanceId.make("grok"), model: "claude-sonnet-5-5" };
const key = fallbackSelectionKey(pick);
const failure = {
  ...pick,
  completedAtMs: now,
  status: "failed",
  limitStop: true,
  limitResetAtMs: null,
};

describe("routine routing", () => {
  it("backs off per account and model, caps at five hours and forgets old stops", () => {
    const recent = [0, 1, 2, 3, 4].map((i) => ({ ...failure, completedAtMs: now - i * hour }));
    for (const [index, delay] of [1, 2, 4, 5, 5].entries())
      expect(routineCooldowns(recent.slice(0, index + 1), now).get(key)).toBe(now + delay * hour);
    expect(routineCooldowns(recent, now + 5 * hour).size).toBe(0);
    expect(routineCooldowns([{ ...failure, limitResetAtMs: now - 1 }, ...recent], now).size).toBe(
      0,
    );
    expect(routineCooldowns([{ ...failure, limitResetAtMs: now + 7 * hour }], now).get(key)).toBe(
      now + 7 * hour,
    );
    expect(
      routineCooldowns(
        [{ ...failure, status: "completed", model: "claude-opus-5-5" }, failure],
        now,
      ).has(key),
    ).toBe(true);
  });
  it("keeps single-model projects and one-shot reminders unless the routine requests a track", () => {
    const reminder = { schedule: { type: "once" as const, at: "2026-10-21T11:00:00.000Z" } };
    expect(routineTrack(reminder, DEFAULT_SERVER_SETTINGS)).toBeNull();
    expect(routineTrack({ ...reminder, ownThread: true }, DEFAULT_SERVER_SETTINGS)).toBe("daily");
    const model = { ...DEFAULT_SERVER_SETTINGS, threadModelMode: "model" as const };
    expect(routineTrack({ ...reminder, ownThread: true }, model)).toBeNull();
    expect(routineTrack({ ...reminder, modelTrack: "complex" }, model)).toBe("complex");
  });
  it("skips held subscriptions and named paid models even on the last-resort pass", () => {
    const source = (id: string, type: string, model: string): ServerProvider => ({
      ...provider(id, "claudeAgent", now),
      auth: { status: "authenticated", type },
      models: [{ slug: model, name: model, isCustom: false, isDefault: true, capabilities: null }],
    });
    const primary = source("grok", "subscription", pick.model);
    const paid = source("key", "apiKey", "claude-haiku-4-5");
    const safe = source("plan", "subscription", "claude-haiku-4-5");
    const named = { instanceId: paid.instanceId, model: paid.models[0]!.slug };
    const route = (providers: ServerProvider[]) =>
      routineRoute({
        providers,
        candidates: providers,
        threadId: null,
        thread: null,
        runs: [],
        openFailures: new Map(),
        heldSources: new Set([key]),
        modelSelection: pick,
        nowMs: now,
        track: "lightweight",
        rule: {
          ...DEFAULT_SERVER_SETTINGS,
          modelLanes: { routine: [pick], complex: [] },
          providerLimitFallbackModels: [named],
        },
      });
    expect(route([primary, paid]).type).toBe("defer");
    expect(route([primary, paid, safe])).toMatchObject({
      type: "fire",
      modelSelection: { instanceId: "plan" },
    });
  });
});
