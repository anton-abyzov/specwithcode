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

describe("a Complex routine and the Daily fallback switch (1934)", () => {
  const a = plan("a", "claude-sonnet-4-5");
  const b = plan("b", "claude-haiku-4-5");
  const entry = (p: ServerProvider) => ({ instanceId: p.instanceId, model: p.models[0]!.slug });
  const complex = (input: {
    providers: ServerProvider[];
    lanes: (typeof DEFAULT_SERVER_SETTINGS)["modelLanes"];
    action?: "switch" | "wait" | "ask";
    pinned?: boolean;
    heldSources?: Set<string>;
    mode?: "tracks" | "model";
  }) =>
    routineRoute({
      providers: input.providers,
      candidates: input.providers,
      threadId: null,
      thread: null,
      runs: [],
      openFailures: new Map(),
      // The saved snapshot: the model the routine was created with.
      modelSelection: entry(a),
      nowMs: now,
      track: "complex",
      ...(input.pinned ? { pinned: true } : {}),
      ...(input.heldSources ? { heldSources: input.heldSources } : {}),
      rule: {
        ...DEFAULT_SERVER_SETTINGS,
        ...(input.mode === undefined ? {} : { threadModelMode: input.mode }),
        providerLimitAction: input.action ?? "switch",
        providerLimitWaitUnderMinutes: 15,
        providerLimitSwitchAtPercent: 90,
        modelLanes: input.lanes,
      },
    });
  const empty = { routine: [entry(a), entry(b)], complex: [], complexEmpty: true };

  it("takes Daily in its order when Complex is empty and the switch is on", () => {
    expect(complex({ providers: [a, b], lanes: empty })).toMatchObject({
      type: "fire",
      modelSelection: { instanceId: "a" },
    });
    const limited = plan("a", "claude-sonnet-4-5", 100);
    expect(complex({ providers: [limited, b], lanes: empty })).toMatchObject({
      type: "fire",
      modelSelection: { instanceId: "b" },
    });
  });
  it.each(["switch", "wait", "ask"] as const)(
    "defers with the setting to change when the switch is off (%s), never the saved model",
    (action) => {
      const route = complex({
        providers: [a, b],
        lanes: { ...empty, complexFallsBackToDaily: false },
        action,
      });
      expect(route.type).toBe("defer");
      expect(route).toMatchObject({
        reason: expect.stringContaining('"Use Daily when Complex has no model" is off'),
      });
    },
  );
  it("defers when Daily is exhausted too, and waits for a near reset", () => {
    const route = complex({
      providers: [plan("a", "claude-sonnet-4-5", 100, 10), plan("b", "claude-haiku-4-5", 100)],
      lanes: empty,
    });
    expect(route).toMatchObject({
      type: "defer",
      untilMs: now + 600_000,
      reason: "It is at its usage limit.",
    });
  });
  it("respects wait and ask on a limited Daily entry and skips a held one", () => {
    const limited = plan("a", "claude-sonnet-4-5", 100);
    for (const action of ["wait", "ask"] as const)
      expect(complex({ providers: [limited, b], lanes: empty, action })).toMatchObject({
        type: "defer",
        reason: "It is at its usage limit.",
      });
    const held = new Set([fallbackSelectionKey(entry(a))]);
    expect(complex({ providers: [a, b], lanes: empty, heldSources: held })).toMatchObject({
      type: "fire",
      modelSelection: { instanceId: "b" },
    });
  });
  it("tries Complex first, then Daily, and stays on Complex when the switch is off", () => {
    const lanes = { routine: [entry(a)], complex: [entry(b)] };
    expect(complex({ providers: [a, b], lanes })).toMatchObject({
      type: "fire",
      modelSelection: { instanceId: "b" },
    });
    const out = plan("b", "claude-haiku-4-5", 100);
    expect(complex({ providers: [a, out], lanes })).toMatchObject({
      type: "fire",
      modelSelection: { instanceId: "a" },
    });
    // Switch off, Complex at its limit with a known reset: waits for that reset.
    expect(
      complex({ providers: [a, out], lanes: { ...lanes, complexFallsBackToDaily: false } }),
    ).toMatchObject({
      type: "defer",
      reason: "No eligible complex route is ready. Models billed per use are skipped.",
    });
  });
  it.each(["tracks", "model"] as const)(
    "never falls back off Complex with the switch off, in a %s project",
    (mode) => {
      const lanes = { routine: [entry(a)], complex: [entry(b)], complexFallsBackToDaily: false };
      // Complex is signed out: no reset to wait for, so the reason names the switch.
      const signedOut = { ...b, auth: { status: "unauthenticated" as const } };
      const out = complex({ providers: [a, signedOut], lanes, mode });
      expect(out.type).toBe("defer");
      expect(out).toMatchObject({
        reason: expect.stringContaining('"Use Daily when Complex has no model" is off'),
      });
      expect(out).toMatchObject({
        reason: expect.stringContaining("no Complex model a routine can use is ready"),
      });
      // Complex at its limit with a known reset: waits for it, never fires the Daily model.
      const limited = complex({ providers: [a, plan("b", "claude-haiku-4-5", 100)], lanes, mode });
      expect(limited).toMatchObject({
        type: "defer",
        reason: "No eligible complex route is ready. Models billed per use are skipped.",
      });
      // With the switch on, complex work may take Daily.
      expect(
        complex({
          providers: [a, signedOut],
          lanes: { routine: [entry(a)], complex: [entry(b)] },
          mode,
        }),
      ).toMatchObject({ type: "fire", modelSelection: { instanceId: "a" } });
    },
  );
  it("skips a Daily entry billed per use and keeps a pinned routine on its model", () => {
    const key = { ...a, auth: { status: "authenticated" as const, type: "apiKey" } };
    expect(complex({ providers: [key, b], lanes: empty })).toMatchObject({
      type: "fire",
      modelSelection: { instanceId: "b" },
    });
    expect(
      complex({
        providers: [a, b],
        lanes: { ...empty, complexFallsBackToDaily: false },
        pinned: true,
      }),
    ).toMatchObject({ type: "fire", modelSelection: { instanceId: "a" } });
  });
});
