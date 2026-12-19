/**
 * The November 30, 2026 incident on M5 (1579): a Tracks project with only a
 * Daily list saved. Two worker threads ran Claude Fable 5.2 from the built-in
 * Complex track. Fable's own weekly window was spent; the Claude account's
 * weekly stood at 58%. Codex lists GPT-6.2 Astra, the other Complex entry,
 * but had no fresh usage read. Nothing took the threads and each waited for
 * the Fable reset five days out, until a person moved them to Opus 5.5.
 */
import * as DateTime from "effect/DateTime";
import {
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { crossesToDaily, isReviewWork, ownTrackLane } from "./dailyContinuation.ts";
import {
  type ProviderFallbackRule,
  resolveProviderFallback,
  resolveWorkerLaunchSelection,
} from "./providerFallback.ts";

const now = Date.parse("2026-11-30T19:26:00.000Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const fiveDays = iso(now + 5 * 24 * 60 * 60_000);
const id = ProviderInstanceId.make;

function provider(input: {
  readonly id: string;
  readonly driver: string;
  readonly models: ReadonlyArray<string>;
  readonly windows?: ReadonlyArray<ServerProviderUsageWindow>;
  readonly checkedAt?: number;
  readonly preset?: string;
}): ServerProvider {
  return {
    instanceId: id(input.id),
    driver: ProviderDriverKind.make(input.driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: iso(now),
    version: null,
    models: input.models.map((slug, index) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: null,
      ...(index === 0 ? { isDefault: true } : {}),
    })),
    slashCommands: [],
    skills: [],
    ...(input.preset === undefined ? {} : { openModelPreset: input.preset }),
    ...(input.windows === undefined
      ? {}
      : {
          usageLimits: {
            checkedAt: iso(input.checkedAt ?? now),
            windows: [...input.windows],
          },
        }),
  } as ServerProvider;
}

const weekly = (used: number): ServerProviderUsageWindow => ({
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: used,
  resetsAt: fiveDays,
});
const session = (used: number): ServerProviderUsageWindow => ({
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: used,
  resetsAt: iso(now + 3 * 60 * 60_000),
});
const fableWeekly: ServerProviderUsageWindow = {
  id: "seven_day_fable",
  kind: "weekly",
  label: "Weekly · Fable",
  usedPercent: 100,
  resetsAt: fiveDays,
  modelScope: "fable",
};

const FABLE = "claude-fable-5-2";
const OPUS = "claude-opus-5-5";
const SONNET = "claude-sonnet-5-5";
const CODEX_MODELS = ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna"];

const claude = provider({
  id: "claudeAgent",
  driver: "claudeAgent",
  models: [OPUS, FABLE, SONNET],
  windows: [session(20), weekly(58), fableWeekly],
});
// The account-wide stop: every Claude model is out.
const claudeSpent = provider({
  id: "claudeAgent",
  driver: "claudeAgent",
  models: [OPUS, FABLE, SONNET],
  windows: [session(100), weekly(100), fableWeekly],
});
// Codex's last read is an hour old: GPT-6.2 Astra's room is unknown.
const codexStale = provider({
  id: "codex",
  driver: "codex",
  models: CODEX_MODELS,
  windows: [session(10)],
  checkedAt: now - 60 * 60_000,
});
const codexRoom = provider({
  id: "codex",
  driver: "codex",
  models: CODEX_MODELS,
  windows: [session(10)],
});

const opus = { instanceId: id("claudeAgent"), model: OPUS };
const sonnet = { instanceId: id("claudeAgent"), model: SONNET };
const sol = { instanceId: id("codex"), model: "gpt-6.2-sol" };
const luna = { instanceId: id("codex"), model: "gpt-6-luna" };
const fable: ModelSelection = { instanceId: id("claudeAgent"), model: FABLE };

// M5's project: Tracks, a saved Daily list, Complex and Review left built-in.
const rule = (daily: ReadonlyArray<ModelSelection> = [opus, sol, sonnet, luna]) =>
  ({
    threadModelMode: "tracks",
    providerLimitAction: "switch",
    providerLimitFallbackModelSelection: null,
    providerLimitFallbackModels: [],
    providerLimitSwitchAtPercent: null,
    defaultModelSelection: opus,
    modelLanes: { routine: [...daily], complex: [] },
    adversarialReview: { reviewers: [] },
  }) as ProviderFallbackRule;

const resolve = (input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly rule?: ProviderFallbackRule;
  readonly current?: ModelSelection;
  readonly lane?: "routine" | "complex";
  readonly review?: boolean;
}) =>
  resolveProviderFallback({
    providers: input.providers,
    currentInstanceId: (input.current ?? fable).instanceId,
    currentModel: (input.current ?? fable).model,
    rule: input.rule ?? rule(),
    nowMs: now,
    belowPercent: 100,
    anyReady: true,
    ...(input.lane === undefined ? {} : { lane: input.lane }),
    ...(input.review === undefined ? {} : { review: input.review }),
  });

const pick = (selection: ModelSelection | null) =>
  selection === null ? null : { instanceId: selection.instanceId, model: selection.model };

describe("a Fable limit on the Complex track (1579)", () => {
  it("continues on Opus on the same account instead of waiting for the reset", () => {
    // The threads carried no routing lane: their model put them on Complex.
    expect(pick(resolve({ providers: [claude, codexStale] }))).toEqual(opus);
    expect(pick(resolve({ providers: [claude, codexStale], lane: "complex" }))).toEqual(opus);
  });

  it("still prefers the next Complex model when its room is verified", () => {
    expect(pick(resolve({ providers: [claude, codexRoom] }))).toEqual({
      instanceId: id("codex"),
      model: "gpt-6.2-astra",
    });
  });

  it("moves past a Daily model that is out too, in the Daily order", () => {
    expect(pick(resolve({ providers: [claudeSpent, codexRoom], rule: rule([opus, sol]) }))).toEqual(
      { instanceId: id("codex"), model: "gpt-6.2-astra" },
    );
    const noAstra = provider({
      id: "codex",
      driver: "codex",
      models: ["gpt-6.2-sol", "gpt-6-luna"],
      windows: [session(10)],
    });
    expect(pick(resolve({ providers: [claudeSpent, noAstra], rule: rule([opus, sol]) }))).toEqual(
      sol,
    );
  });

  it("continues hard work on a free Daily model, and never on an open-model route", () => {
    const noAstra = provider({
      id: "codex",
      driver: "codex",
      models: ["gpt-6.2-sol", "gpt-6-luna"],
      windows: [session(10)],
    });
    expect(pick(resolve({ providers: [claudeSpent, noAstra], rule: rule([luna]) }))).toEqual(luna);
    const deepseek = provider({
      id: "deepseek",
      driver: "claudeAgent",
      models: ["deepseek-v4"],
      windows: [session(5)],
      preset: "deepseek",
    });
    expect(
      resolve({
        providers: [claudeSpent, codexStale, deepseek],
        rule: rule([{ instanceId: id("deepseek"), model: "deepseek-v4" }]),
      }),
    ).toBeNull();
  });

  it("never crosses onto a Daily agent with unknown billing, though the person named it", () => {
    // An ACP agent that reports no usage: its billing is unknown (1934 D-01).
    const agent = provider({ id: "acpRegistry_acme", driver: "acpRegistry", models: ["acme-1"] });
    const onAgent = { instanceId: id("acpRegistry_acme"), model: "acme-1" };
    expect(resolve({ providers: [claudeSpent, agent], rule: rule([onAgent]) })).toBeNull();
    // Routine work on Daily still runs on it: the person saved it there.
    expect(
      pick(
        resolve({
          providers: [claudeSpent, agent],
          rule: rule([onAgent]),
          current: opus,
          lane: "routine",
        }),
      ),
    ).toEqual(onAgent);
  });

  it("leaves Daily and review work on their own tracks", () => {
    // Daily never moves up to Fable, even with Fable's room verified.
    const fableRoom = provider({
      id: "claudeAgent",
      driver: "claudeAgent",
      models: [OPUS, FABLE, SONNET],
      windows: [session(100), weekly(100)],
    });
    const onDaily = resolve({ providers: [fableRoom, codexStale], current: opus, lane: "routine" });
    expect(onDaily?.model).not.toBe(FABLE);
    expect(resolve({ providers: [claude, codexStale], review: true })).not.toEqual(
      expect.objectContaining({ model: OPUS }),
    );
  });

  it("is a Tracks rule only", () => {
    expect(crossesToDaily({ threadModelMode: "model", currentModel: FABLE })).toBe(false);
    expect(crossesToDaily({ threadModelMode: "tracks", currentModel: FABLE })).toBe(true);
    expect(crossesToDaily({ threadModelMode: "tracks", currentModel: FABLE, review: true })).toBe(
      false,
    );
    expect(crossesToDaily({ threadModelMode: "tracks", currentModel: OPUS })).toBe(false);
    expect(ownTrackLane({ currentModel: FABLE })).toBe("complex");
    expect(ownTrackLane({ currentModel: FABLE, lane: "routine" })).toBe("routine");
  });

  it("starts a worker launch on Daily when Fable is out, but never a review worker", () => {
    const launch = (review: boolean) =>
      resolveWorkerLaunchSelection({
        preferred: fable,
        coordinator: null,
        providers: [claude, codexStale],
        rule: rule(),
        nowMs: now,
        review,
      });
    expect(pick(launch(false).selection)).toEqual(opus);
    expect(launch(true)).toMatchObject({ selection: fable, reason: "no-room" });
  });

  it("reads review work the way the server's sweep does", () => {
    expect(isReviewWork({ routing: { taskClass: "review" } })).toBe(true);
    expect(isReviewWork({ routing: { taskClass: "code", reviewFamily: "openai" } })).toBe(true);
    expect(isReviewWork({ routing: null, title: "Adversarial review: 1579" })).toBe(true);
    expect(isReviewWork({ routing: { taskClass: "code" }, title: "Adversarial review: x" })).toBe(
      false,
    );
    expect(isReviewWork({ title: "Redesign the GitHub README" })).toBe(false);
  });
});

describe('the "Use Daily when Complex has no model" switch gates the crossing (1934)', () => {
  const withSwitch = (on: boolean | undefined, complex: ReadonlyArray<ModelSelection> = []) =>
    ({
      ...rule(),
      modelLanes: {
        routine: [opus, sol, sonnet, luna],
        complex: [...complex],
        ...(on === undefined ? {} : { complexFallsBackToDaily: on }),
      },
    }) as ProviderFallbackRule;

  it("crosses as before with the switch on or never set", () => {
    expect(pick(resolve({ providers: [claude, codexStale], rule: withSwitch(undefined) }))).toEqual(
      opus,
    );
    expect(pick(resolve({ providers: [claude, codexStale], rule: withSwitch(true) }))).toEqual(
      opus,
    );
  });

  it("waits for the reset with the switch off, though Daily has room", () => {
    expect(resolve({ providers: [claude, codexStale], rule: withSwitch(false) })).toBeNull();
    expect(
      resolve({ providers: [claude, codexStale], rule: withSwitch(false), lane: "complex" }),
    ).toBeNull();
    expect(
      crossesToDaily({
        threadModelMode: "tracks",
        currentModel: FABLE,
        modelLanes: { complex: [], routine: [], complexFallsBackToDaily: false },
      }),
    ).toBe(false);
  });

  it("keeps the next Complex model with the switch off: only the crossing is gated", () => {
    expect(pick(resolve({ providers: [claude, codexRoom], rule: withSwitch(false) }))).toEqual({
      instanceId: id("codex"),
      model: "gpt-6.2-astra",
    });
  });

  it("crosses for an emptied Complex track with the switch on, from the routed lane", () => {
    const emptied = {
      ...rule(),
      modelLanes: { routine: [opus, sol], complex: [], complexEmpty: true },
    } as ProviderFallbackRule;
    expect(
      pick(
        resolve({
          providers: [claudeSpent, codexRoom],
          rule: emptied,
          current: opus,
          lane: "complex",
        }),
      ),
    ).toEqual(sol);
  });

  it("never lets review or Daily work cross, whatever the switch says", () => {
    for (const on of [true, false]) {
      const modelLanes = { complex: [], routine: [], complexFallsBackToDaily: on };
      expect(
        crossesToDaily({
          threadModelMode: "tracks",
          currentModel: FABLE,
          review: true,
          modelLanes,
        }),
      ).toBe(false);
      expect(
        crossesToDaily({
          threadModelMode: "tracks",
          currentModel: OPUS,
          lane: "routine",
          modelLanes,
        }),
      ).toBe(false);
    }
  });
});
