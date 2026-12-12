import {
  ProviderDriverKind,
  EnvironmentId,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { collectLimitAccounts } from "./usageLimits.ts";
import { providerUsedPercent, usageResetAt } from "./providerFallback.ts";
import { providerUsageReading, readsUsageOnDemand } from "./providerUsageReading.ts";

const now = Date.parse("2026-12-11T18:00:00.000Z");
const checkedAt = "2026-12-11T17:58:00.000Z";
const sessionReset = "2026-12-11T20:00:00.000Z";
const weeklyReset = "2026-12-15T08:00:00.000Z";

function provider(
  id: string,
  driver: string,
  usageLimits: ServerProviderUsageLimits | undefined,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    version: null,
    models: [],
    slashCommands: [],
    skills: [],
    ...(usageLimits === undefined ? {} : { usageLimits }),
    ...over,
  };
}

const copilotIcon = "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg";

const claude = provider("claudeAgent", "claudeAgent", {
  checkedAt,
  windows: [
    { id: "five_hour", kind: "session", label: "Session", usedPercent: 40, resetsAt: sessionReset },
    { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 77, resetsAt: weeklyReset },
    {
      id: "seven_day_fable",
      kind: "weekly",
      label: "Weekly · Fable",
      usedPercent: 92,
      resetsAt: weeklyReset,
      modelScope: "Fable",
    },
  ],
});

const copilot = provider(
  "acpRegistry_github_copilot",
  "acpRegistry",
  {
    checkedAt,
    ordinaryUsageAllowed: true,
    windows: [
      {
        id: "premium_interactions",
        kind: "monthly",
        label: "Premium requests",
        usedPercent: 100,
        resetsAt: "2027-01-01T00:00:00.000Z",
        used: 175000,
        limit: 175000,
        unit: "premium requests",
      },
    ],
  },
  { displayName: "GitHub Copilot", iconUrl: copilotIcon, auth: { status: "unknown" } },
);

const antigravityWindows: ServerProviderUsageLimits["windows"] = [
  {
    id: "Gemini%20Pro/Weekly",
    kind: "weekly",
    label: "Gemini Pro: Weekly",
    usedPercent: 30,
    resetsAt: weeklyReset,
    modelScope: "Gemini Pro",
    modelIds: ["gemini-3-pro"],
  },
  {
    id: "Claude/Five%20hour",
    kind: "session",
    label: "Claude: Five hour",
    usedPercent: 64,
    resetsAt: sessionReset,
    modelScope: "Claude",
    modelIds: ["claude-opus-5-5"],
  },
  {
    id: "Claude/Weekly",
    kind: "weekly",
    label: "Claude: Weekly",
    usedPercent: 20,
    resetsAt: weeklyReset,
    modelScope: "Claude",
    modelIds: ["claude-opus-5-5"],
  },
];

describe("providerUsageReading", () => {
  it("links Devin to its plan without inventing a quota", () => {
    expect(
      providerUsageReading(
        provider("acpRegistry_devin", "acpRegistry", undefined, {
          displayName: "Work agent",
          iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/devin.svg",
        }),
        now,
      ),
    ).toMatchObject({
      kind: "not-reported",
      link: { url: "https://windsurf.com/subscription/manage-plan" },
    });
  });
  it("room: Claude keeps today's account-wide number and drops the Fable group", () => {
    const reading = providerUsageReading(claude, now);
    expect(reading).toEqual({
      kind: "room",
      leftPercent: 23,
      usedPercent: 77,
      resetsAt: Date.parse(weeklyReset),
      scope: null,
      amounts: null,
    });
    expect(reading.kind === "room" && reading.usedPercent).toBe(providerUsedPercent(claude, now));
  });

  it("room with a model uses the windows that apply to it, as providerUsedPercent does", () => {
    for (const model of ["claude-fable-5-2", "claude-opus-5-5"]) {
      const reading = providerUsageReading(claude, now, model);
      expect(reading.kind).toBe("room");
      expect(reading.kind === "room" && reading.usedPercent).toBe(
        providerUsedPercent(claude, now, model),
      );
      expect(reading.kind === "room" && reading.scope).toBe(null);
    }
    const fable = providerUsageReading(claude, now, "claude-fable-5-2");
    expect(fable.kind === "room" && fable.leftPercent).toBe(8);
  });

  it("spent: Copilot's premium requests are used up and included models still run", () => {
    const reading = providerUsageReading(copilot, now);
    expect(reading).toEqual({
      kind: "spent",
      resetsAt: Date.parse("2027-01-01T00:00:00.000Z"),
      stillRuns: true,
      unit: "premium requests",
      scope: null,
    });
    expect(reading.kind === "spent" && reading.resetsAt).toBe(usageResetAt(copilot, 100, now));
  });

  it("spent without ordinaryUsageAllowed does not still run", () => {
    const limits = copilot.usageLimits!;
    const blocked = provider("copilot2", "acpRegistry", { ...limits, ordinaryUsageAllowed: null });
    const reading = providerUsageReading(blocked, now);
    expect(reading.kind === "spent" && reading.stillRuns).toBe(false);
  });

  it("room with amounts when the binding window carries all three", () => {
    const half = provider("copilot3", "acpRegistry", {
      checkedAt,
      windows: [
        {
          ...copilot.usageLimits!.windows[0]!,
          usedPercent: 40,
          used: 70000,
        },
      ],
    });
    const reading = providerUsageReading(half, now);
    expect(reading.kind === "room" && reading.amounts).toEqual({
      used: 70000,
      limit: 175000,
      unit: "premium requests",
    });
  });

  it("scoped room: Antigravity with only model groups shows the tightest group and its reset", () => {
    const antigravity = provider("antigravity", "antigravity", {
      checkedAt,
      planLabel: "Pro",
      windows: antigravityWindows,
    });
    expect(providerUsedPercent(antigravity, now)).toBe(null);
    expect(providerUsageReading(antigravity, now)).toEqual({
      kind: "room",
      leftPercent: 36,
      usedPercent: 64,
      resetsAt: Date.parse(sessionReset),
      scope: "Claude",
      amounts: null,
    });
    // A named model reads its own group and is never relabelled.
    const gemini = providerUsageReading(antigravity, now, "gemini-3-pro");
    expect(gemini.kind === "room" && [gemini.usedPercent, gemini.scope]).toEqual([30, null]);
  });

  it("scoped: a spent group gives way to a group with room, as the source still runs", () => {
    const antigravity = provider("antigravity", "antigravity", {
      checkedAt,
      windows: [
        antigravityWindows[0]!,
        { ...antigravityWindows[1]!, usedPercent: 100 },
        antigravityWindows[2]!,
      ],
    });
    expect(providerUsageReading(antigravity, now)).toMatchObject({
      kind: "room",
      leftPercent: 70,
      scope: "Gemini Pro",
    });
  });

  it("scoped spent: when every group is used up, the one that resets first gives its reset", () => {
    const windows = [
      { ...antigravityWindows[0]!, usedPercent: 100 },
      { ...antigravityWindows[1]!, usedPercent: 100 },
      antigravityWindows[2]!,
    ];
    const expected = {
      kind: "spent",
      resetsAt: Date.parse(sessionReset),
      stillRuns: false,
      unit: null,
      scope: "Claude",
    };
    // The order the windows arrive in never changes the answer.
    for (const ordered of [windows, [...windows].reverse()]) {
      const antigravity = provider("antigravity", "antigravity", { checkedAt, windows: ordered });
      expect(providerUsageReading(antigravity, now)).toEqual(expected);
    }
  });

  it("scoped room ties: the group that resets last binds, whatever the order", () => {
    const windows = [
      { ...antigravityWindows[0]!, usedPercent: 64 },
      antigravityWindows[1]!,
      antigravityWindows[2]!,
    ];
    for (const ordered of [windows, [...windows].reverse()]) {
      const antigravity = provider("antigravity", "antigravity", { checkedAt, windows: ordered });
      expect(providerUsageReading(antigravity, now)).toMatchObject({
        kind: "room",
        scope: "Gemini Pro",
        resetsAt: Date.parse(weeklyReset),
      });
    }
  });

  it("expired account-wide windows never fall back to a live model group", () => {
    const stale = provider("claudeAgent", "claudeAgent", {
      checkedAt,
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "Session",
          usedPercent: 40,
          resetsAt: checkedAt,
        },
        { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 100, resetsAt: checkedAt },
        { ...claude.usageLimits!.windows[2]!, usedPercent: 20 },
      ],
    });
    expect(providerUsageReading(stale, now)).toEqual({
      kind: "not-read",
      readAt: Date.parse(checkedAt),
    });
  });

  it("spent: a native denial outranks windows under 100%, as canTakeTurn does", () => {
    const denials: ReadonlyArray<Partial<ServerProviderUsageLimits>> = [
      { spendControlReached: true },
      { ordinaryUsageAllowed: false },
      { rateLimitReachedType: "rate_limit_reached" },
    ];
    for (const denial of denials) {
      const denied = provider("codex", "codex", {
        checkedAt,
        windows: [
          { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 40, resetsAt: weeklyReset },
        ],
        ...denial,
      });
      expect(providerUsageReading(denied, now)).toEqual({
        kind: "spent",
        resetsAt: null,
        stillRuns: false,
        unit: null,
        scope: null,
      });
    }
  });

  it("spent: a live denial with no spent window takes its reset from nativeDenialResetsAt", () => {
    const denied = provider("claudeAgent", "claudeAgent", {
      checkedAt,
      ordinaryUsageAllowed: false,
      nativeDenialResetsAt: sessionReset,
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 40,
          resetsAt: weeklyReset,
        },
      ],
    });
    expect(providerUsageReading(denied, now)).toMatchObject({
      kind: "spent",
      resetsAt: Date.parse(sessionReset),
      scope: null,
    });
  });

  it("a denial past its reset with nothing newer read is a stale read", () => {
    const past = provider("claudeAgent", "claudeAgent", {
      checkedAt,
      ordinaryUsageAllowed: false,
      nativeDenialResetsAt: checkedAt,
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "Session",
          usedPercent: 100,
          resetsAt: checkedAt,
        },
      ],
    });
    expect(providerUsageReading(past, now)).toEqual({
      kind: "not-read",
      readAt: Date.parse(checkedAt),
    });
    // With no reset of its own, a denial resting on spent windows that all reset is stale too.
    const { nativeDenialResetsAt: _, ...noReset } = past.usageLimits!;
    const windowsOnly = provider("claudeAgent", "claudeAgent", noReset);
    expect(providerUsageReading(windowsOnly, now).kind).toBe("not-read");
  });

  it("a denial on a provider that is off or not ready is not a spent limit", () => {
    const limits: ServerProviderUsageLimits = {
      checkedAt,
      spendControlReached: true,
      windows: [
        { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 40, resetsAt: weeklyReset },
      ],
    };
    for (const over of [{ status: "error" as const }, { enabled: false }]) {
      expect(providerUsageReading(provider("codex", "codex", limits, over), now).kind).toBe("room");
    }
  });

  it("stillRuns: a Copilot snapshot with no icon is known by its read", () => {
    const { iconUrl: _, ...iconless } = copilot;
    const keyed = {
      ...iconless,
      usageLimits: { ...copilot.usageLimits!, subscriptionKey: `copilot:sha256:${"a".repeat(64)}` },
    };
    expect(providerUsageReading(keyed, now)).toMatchObject({ kind: "spent", stillRuns: true });
    // An older server: no key, but the premium requests window is Copilot's own.
    expect(providerUsageReading(iconless, now)).toMatchObject({ kind: "spent", stillRuns: true });
  });

  it("not-read: a ready provider that is signed out is never 'not reported'", () => {
    const signedOut = provider("claudeAgent", "claudeAgent", undefined, {
      auth: { status: "unauthenticated" },
    });
    expect(providerUsageReading(signedOut, now)).toEqual({ kind: "not-read", readAt: null });
  });

  it("spent: only Copilot still runs included models, not Codex with ordinary usage allowed", () => {
    const codex = provider("codex", "codex", {
      checkedAt,
      ordinaryUsageAllowed: true,
      windows: [
        { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 100, resetsAt: weeklyReset },
      ],
    });
    expect(providerUsageReading(codex, now)).toMatchObject({ kind: "spent", stillRuns: false });
  });

  it("not-read: Antigravity before any read can still get one", () => {
    const antigravity = provider("antigravity", "antigravity", {
      checkedAt,
      planLabel: "Pro",
      windows: [],
    });
    expect(readsUsageOnDemand(antigravity)).toBe(true);
    expect(readsUsageOnDemand(claude)).toBe(false);
    expect(providerUsageReading(antigravity, now)).toEqual({ kind: "not-read", readAt: null });
  });

  it("balance: DeepSeek publishes money and no windows", () => {
    const deepSeek = provider(
      "claudeAgent_deepseek",
      "claudeAgent",
      {
        checkedAt,
        windows: [],
        deepSeekBalance: {
          isAvailable: true,
          balances: [
            { currency: "USD", total: "12.40", granted: "0", toppedUp: "12.40" },
            { currency: "CNY", total: "3.00", granted: "3.00", toppedUp: "0" },
          ],
        },
      },
      { openModelPreset: "deepseek", auth: { status: "authenticated", type: "apiKey" } },
    );
    expect(providerUsageReading(deepSeek, now)).toEqual({
      kind: "balance",
      balances: [
        { currency: "USD", total: "12.40" },
        { currency: "CNY", total: "3.00" },
      ],
      available: true,
    });
  });

  it("not-reported sign-in-type: Codex on the app's own ChatGPT sign-in", () => {
    const codex = provider("codex", "codex", {
      checkedAt,
      windows: [],
      externalUsage: { label: "ChatGPT usage", url: "https://chatgpt.com/codex/settings/usage" },
      unavailable: {
        reason: "unsupported",
        message: "Usage limits are not available for this sign-in.",
      },
    });
    expect(providerUsageReading(codex, now)).toEqual({
      kind: "not-reported",
      why: "sign-in-type",
      link: { label: "ChatGPT usage", url: "https://chatgpt.com/codex/settings/usage" },
      message: "Usage limits are not available for this sign-in.",
    });
  });

  it("not-reported per-token: Gemini CLI on Vertex AI", () => {
    const gemini = provider("acpRegistry_gemini", "acpRegistry", undefined, {
      displayName: "Gemini CLI",
      auth: { status: "unknown", type: "vertex-ai" },
    });
    expect(providerUsageReading(gemini, now)).toEqual({
      kind: "not-reported",
      why: "per-token",
      link: null,
      message: null,
    });
  });

  it("an API key that reads unsupported is per-token, not a sign-in type", () => {
    const apiKey = provider(
      "claude-api",
      "claudeAgent",
      { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
      { auth: { status: "authenticated", type: "apiKey" } },
    );
    const reading = providerUsageReading(apiKey, now);
    expect(reading.kind === "not-reported" && reading.why).toBe("per-token");
  });

  it("not-reported no-reader: Gemini CLI on a Google sign-in is not billed per token", () => {
    const gemini = provider("acpRegistry_gemini", "acpRegistry", undefined, {
      displayName: "Gemini CLI",
      auth: { status: "authenticated", type: "oauth-personal" },
    });
    const reading = providerUsageReading(gemini, now);
    expect(reading.kind === "not-reported" && reading.why).toBe("no-reader");
  });

  it("not-reported no-reader: Muse with no allowance and Copilot unlimited", () => {
    const muse = provider("muse", "muse", undefined);
    expect(providerUsageReading(muse, now)).toEqual({
      kind: "not-reported",
      why: "no-reader",
      link: null,
      message: null,
    });
    const unlimited = provider(
      "copilot",
      "acpRegistry",
      { checkedAt, windows: [] },
      { iconUrl: copilotIcon, displayName: "Copilot personal", auth: { status: "unknown" } },
    );
    const reading = providerUsageReading(unlimited, now);
    expect(reading.kind === "not-reported" && [reading.why, reading.link?.label]).toEqual([
      "no-reader",
      "Copilot usage",
    ]);
  });

  it("not-read: a provider not ready yet with nothing read", () => {
    const starting = provider("muse", "muse", undefined, { status: "warning" });
    expect(providerUsageReading(starting, now)).toEqual({ kind: "not-read", readAt: null });
  });

  it("check-failed: a failed probe with no bars to keep", () => {
    const failed = provider("antigravity", "antigravity", {
      checkedAt,
      windows: [],
      unavailable: { reason: "probeFailed", message: "Google's quota service answered HTTP 503." },
    });
    expect(providerUsageReading(failed, now)).toEqual({
      kind: "check-failed",
      message: "Google's quota service answered HTTP 503.",
    });
  });

  it("a failed probe that kept live bars still reads them", () => {
    const kept = provider("claudeAgent", "claudeAgent", {
      ...claude.usageLimits!,
      unavailable: { reason: "probeFailed" },
    });
    expect(providerUsageReading(kept, now).kind).toBe("room");
  });

  it("all windows expired: a stale read, never room", () => {
    const later = Date.parse("2026-12-20T00:00:00.000Z");
    expect(providerUsageReading(claude, later)).toEqual({
      kind: "not-read",
      readAt: Date.parse(checkedAt),
    });
  });
});

it("pools Copilot routes by subscription and keeps other plans separate", () => {
  const route = (id: string, key: string, usedPercent: number, checkedAt: string) =>
    provider(
      id,
      "acpRegistry",
      {
        subscriptionKey: "copilot:sha256:" + key,
        checkedAt,
        windows: [
          {
            id: "premium_interactions",
            label: "Premium",
            kind: "monthly",
            usedPercent,
            resetsAt: weeklyReset,
          },
        ],
      },
      { auth: { status: "unknown" } },
    );
  const accounts = collectLimitAccounts(
    new Map([
      [
        EnvironmentId.make("env"),
        {
          entry: { target: { label: "Laptop" } },
          serverConfig: {
            providers: [
              route("one", "a", 100, "2026-12-11T17:57:00.000Z"),
              route("two", "a", 70, "2026-12-11T17:59:00.000Z"),
              route("three", "b", 30, checkedAt),
            ],
          },
        },
      ],
    ]),
  );
  expect(accounts.map((a) => a.limits.windows[0]?.usedPercent).sort()).toEqual([30, 70]);
});
