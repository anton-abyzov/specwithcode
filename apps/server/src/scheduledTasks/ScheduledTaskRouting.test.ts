import * as DateTime from "effect/DateTime";
import { describe, it, expect } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { fallbackSelectionKey } from "@specweave-studio/shared/providerFallback";
import { routineCooldowns, routineTrack, routineOrder } from "./ScheduledTaskRouting.ts";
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
    const weekly = { ...failure, completedAtMs: now - 48 * hour, limitResetAtMs: now + 24 * hour };
    expect(routineCooldowns([weekly], now).has(key)).toBe(true);
    expect(
      routineCooldowns([{ ...failure, status: "completed", limitStop: false }, weekly], now).has(
        key,
      ),
    ).toBe(false);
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

const plan = (id: string, slug: string, usedPercent = 0, resetIn = 240): ServerProvider => {
  const base = provider(id, "claudeAgent", now);
  return {
    ...base,
    auth: { status: "authenticated", type: "subscription" },
    models: [{ slug, name: slug, isCustom: false, capabilities: null }],
    usageLimits: {
      ...base.usageLimits!,
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "Session",
          usedPercent,
          resetsAt: DateTime.formatIso(DateTime.makeUnsafe(now + resetIn * 60_000)),
        },
      ],
    },
  };
};
const daily = (
  providers: ServerProvider[],
  action: "switch" | "wait" | "ask",
  heldSources?: Set<string>,
) => {
  const [primary, second, other] = providers.map((p) => ({
    instanceId: p.instanceId,
    model: p.models[0]!.slug,
  }));
  return routineRoute({
    providers,
    candidates: providers,
    threadId: null,
    thread: null,
    runs: [],
    openFailures: new Map(),
    modelSelection: primary,
    nowMs: now,
    track: "daily",
    ...(heldSources ? { heldSources } : {}),
    rule: {
      ...DEFAULT_SERVER_SETTINGS,
      providerLimitAction: action,
      providerLimitWaitUnderMinutes: 15,
      providerLimitSwitchAtPercent: 90,
      modelLanes: { routine: [primary!, second!], complex: [] },
      providerLimitFallbackModels: other ? [other] : [],
    },
  });
};
it.each(["wait", "ask"] as const)(
  "respects %s for real limits and ignores early switching or signed-out sources",
  (action) => {
    const first = plan("a", "claude-sonnet-4-5", 92);
    const second = plan("b", "claude-haiku-4-5");
    expect(daily([first, second], action)).toMatchObject({
      type: "fire",
      modelSelection: { instanceId: "a" },
    });
    expect(
      daily([{ ...first, auth: { status: "unauthenticated" } }, second], action),
    ).toMatchObject({ type: "fire", modelSelection: { instanceId: "b" } });
    const held = new Set([
      fallbackSelectionKey({ instanceId: first.instanceId, model: "claude-sonnet-4.5" }),
    ]);
    expect(daily([first, second], action, held).type).toBe("defer");
  },
);
it("waits for the soonest near reset even with a ready fallback", () => {
  const decision = daily(
    [
      plan("a", "claude-sonnet-4-5", 100),
      plan("b", "claude-haiku-4-5", 100, 10),
      plan("c", "claude-opus-5-5"),
    ],
    "switch",
  );
  expect(decision).toMatchObject({ type: "defer", untilMs: now + 600_000 });
});
it("prefers current lightweight releases, accepts OAuth and lists each source once", () => {
  const a = plan("a", "claude-haiku-4-5");
  const p = {
    ...a,
    models: [
      { ...a.models[0]!, slug: "claude-haiku-3-5", isLegacy: true },
      { ...a.models[0]!, slug: "claude-haiku-4-1" },
      ...a.models,
    ],
  };
  const oauth = {
    ...plan("antigravity", pick.model),
    driver: provider("antigravity", "antigravity", now).driver,
    auth: { status: "authenticated" as const, type: "oauth-personal" },
  };
  const order = routineOrder(
    "lightweight",
    [p, oauth],
    {
      ...DEFAULT_SERVER_SETTINGS,
      modelLanes: {
        routine: [{ instanceId: p.instanceId, model: a.models[0]!.slug }],
        complex: [],
      },
    },
    now,
  );
  expect(order.map((entry) => entry.model)).toEqual([
    "claude-haiku-4-5",
    "claude-haiku-4-1",
    pick.model,
  ]);
});
