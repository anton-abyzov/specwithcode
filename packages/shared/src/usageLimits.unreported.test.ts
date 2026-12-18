import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  type LimitPresentations,
  NO_READING_API_BILLING,
  collectLimitAccounts,
  collectLimitNotices,
  collectProviderUsageLimits,
  hasProviderUsageLimits,
  withUsageLimitsCommands,
  collectUnreportedLimitAccounts,
} from "./usageLimits.ts";

const checkedAt = "2026-09-03T11:00:00.000Z";
const window = {
  id: "premium_interactions",
  kind: "monthly",
  label: "Premium requests",
  usedPercent: 41,
  resetsAt: "2026-10-01T00:00:00.000Z",
} as const;
const acp = ProviderDriverKind.make("acpRegistry");
const cursor = ProviderDriverKind.make("cursor");
const claude = ProviderDriverKind.make("claudeAgent");

function provider(overrides: Partial<ServerProvider>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

const machine = (
  label: string,
  providers: ServerProvider[],
  connected = true,
): LimitPresentations extends ReadonlyMap<EnvironmentId, infer V> ? V : never => ({
  entry: { target: { label } },
  ...(connected ? {} : { connection: { phase: "disconnected" } }),
  serverConfig: { providers },
});

const board = (presentations: LimitPresentations) =>
  collectUnreportedLimitAccounts(presentations, collectLimitAccounts(presentations), {
    drivers: "all",
    driverLabel: (driver) => (driver === acp ? "ACP agent" : String(driver)),
  });

describe("collectUnreportedLimitAccounts for the Subscriptions board", () => {
  it("gives no second row to a Cursor instance whose reader is off when another machine reads it", () => {
    const off = provider({
      instanceId: ProviderInstanceId.make("cursor"),
      driver: cursor,
      auth: { status: "authenticated", email: "me@example.com" },
      usageLimits: {
        checkedAt,
        windows: [],
        unavailable: { reason: "unsupported", message: "Cursor usage reading is off." },
      },
    });
    const read = provider({
      instanceId: ProviderInstanceId.make("cursor"),
      driver: cursor,
      auth: { status: "authenticated", email: "Me@example.com" },
      usageLimits: { checkedAt, windows: [{ ...window, id: "includedPool", kind: "weekly" }] },
    });
    const presentations = new Map([
      [EnvironmentId.make("desk"), machine("Desk", [off])],
      [EnvironmentId.make("laptop"), machine("Laptop", [read])],
    ]);
    expect(board(presentations)).toEqual([]);
    // Alone, the same instance gets its row with the reader's notice.
    expect(board(new Map([[EnvironmentId.make("desk"), machine("Desk", [off])]]))).toEqual([
      expect.objectContaining({
        key: "desk:cursor",
        reason: "unread",
        message: "Cursor usage reading is off.",
      }),
    ]);
  });

  it("gives a Copilot instance without a reading its own row beside a Copilot reading row", () => {
    const reading = provider({
      instanceId: ProviderInstanceId.make("copilot-work"),
      driver: acp,
      displayName: "Copilot work",
      auth: { status: "unknown" },
      usageLimits: { checkedAt, windows: [window] },
    });
    const unread = provider({
      instanceId: ProviderInstanceId.make("copilot-home"),
      driver: acp,
      displayName: "Copilot home",
      auth: { status: "unknown" },
    });
    const presentations = new Map([
      [EnvironmentId.make("desk"), machine("Desk", [reading, unread])],
    ]);
    expect(collectLimitAccounts(presentations)).toHaveLength(1);
    expect(board(presentations)).toEqual([
      {
        key: "desk:copilot-home",
        driver: acp,
        environmentLabel: "Desk",
        offline: false,
        email: undefined,
        plan: undefined,
        reason: "unread",
        message: "Usage not reported by Copilot home",
        environmentId: EnvironmentId.make("desk"),
        instanceId: ProviderInstanceId.make("copilot-home"),
        displayName: "Copilot home",
      },
    ]);
  });

  it("follows the table: API billing, signed out, other drivers signed out, external usage, disabled", () => {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        machine(
          "Desk",
          [
            provider({
              instanceId: ProviderInstanceId.make("claudeAgent"),
              driver: claude,
              auth: { status: "authenticated", type: "apiKey", email: "api@example.com" },
              usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
            }),
            provider({ auth: { status: "unauthenticated" } }),
            provider({
              instanceId: ProviderInstanceId.make("codex-shared"),
              usageLimits: {
                checkedAt,
                windows: [],
                externalUsage: { label: "ChatGPT", url: "https://chatgpt.com" },
              },
            }),
            provider({
              instanceId: ProviderInstanceId.make("gemini"),
              driver: ProviderDriverKind.make("geminiCli"),
              auth: { status: "unauthenticated" },
            }),
            provider({
              instanceId: ProviderInstanceId.make("opencode"),
              driver: ProviderDriverKind.make("opencode"),
              usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
            }),
            provider({
              instanceId: ProviderInstanceId.make("devin"),
              driver: acp,
              enabled: false,
            }),
            provider({ instanceId: ProviderInstanceId.make("pi"), driver: acp, installed: false }),
          ],
          false,
        ),
      ],
    ]);
    expect(
      board(presentations).map(({ key, reason, message, offline }) => ({
        key,
        reason,
        message,
        offline,
      })),
    ).toEqual([
      {
        key: "desk:claudeAgent",
        reason: "apiBilling",
        message: NO_READING_API_BILLING,
        offline: true,
      },
      { key: "desk:codex", reason: "signedOut", message: "Signed out", offline: true },
      {
        key: "desk:opencode",
        reason: "unread",
        message: "Usage not reported by opencode",
        offline: true,
      },
    ]);
  });
});

describe("an open model run through Claude Code", () => {
  const env = EnvironmentId.make("env-a");
  const claudeSignIn = provider({
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: claude,
    auth: { status: "authenticated", email: "robin@example.test", label: "Claude Ultra" },
    usageLimits: { checkedAt, windows: [{ ...window, id: "seven_day", kind: "weekly" }] },
  });
  // Same home, so it may report the same email; it bills DeepSeek, not the Claude plan.
  const deepseek = provider({
    instanceId: ProviderInstanceId.make("claudeAgent_deepseek"),
    driver: claude,
    displayName: "DeepSeek",
    openModelPreset: "deepseek",
    auth: { status: "authenticated", email: "robin@example.test" },
    usageLimits: { checkedAt, windows: [{ ...window, id: "balance", kind: "other" }] },
  });

  it("is never listed as a Claude subscription, and names its vendor on the board", () => {
    const withoutReading = { ...deepseek, usageLimits: undefined };
    const presentations: LimitPresentations = new Map([
      [env, machine("Studio Mac", [claudeSignIn, withoutReading])],
    ]);
    const pooledView = collectUnreportedLimitAccounts(
      presentations,
      collectLimitAccounts(presentations),
    );
    expect(pooledView).toEqual([]);
    expect(board(presentations)).toEqual([
      expect.objectContaining({
        instanceId: "claudeAgent_deepseek",
        openModelPreset: "deepseek",
        displayName: "DeepSeek",
      }),
    ]);
  });

  it("gets its own pooled account and its own /usage-limits report", () => {
    const presentations: LimitPresentations = new Map([
      [env, machine("Studio Mac", [claudeSignIn, deepseek])],
    ]);
    const accounts = collectLimitAccounts(presentations);
    expect(accounts.map((account) => account.openModelPreset ?? null).sort()).toEqual([
      "deepseek",
      null,
    ]);
    const now = Date.parse(checkedAt);
    const forClaude = collectProviderUsageLimits(
      claudeSignIn.instanceId,
      [claudeSignIn, deepseek],
      [],
      now,
    );
    expect(forClaude?.accounts.map((account) => account.id)).toEqual(["claudeAgent"]);
    const forDeepSeek = collectProviderUsageLimits(
      deepseek.instanceId,
      [claudeSignIn, deepseek],
      [],
      now,
    );
    expect(forDeepSeek?.accounts).toEqual([
      expect.objectContaining({ id: "claudeAgent_deepseek", openModelPreset: "deepseek" }),
    ]);
  });
  // The real DeepSeek reading: no windows, a balance in currency.
  const balance = provider({
    ...deepseek,
    usageLimits: {
      checkedAt,
      windows: [],
      deepSeekBalance: {
        isAvailable: true,
        balances: [{ currency: "USD", total: "1.00", granted: "0.00", toppedUp: "1.00" }],
      },
    },
  });

  it("keeps the DeepSeek balance as a By account notice while Claude stays out", () => {
    const presentations: LimitPresentations = new Map([
      [env, machine("Studio Mac", [claudeSignIn, balance])],
    ]);
    const notices = collectLimitNotices(presentations, { excludeSubscriptionAgents: true });
    expect(notices).toEqual([expect.stringMatching(/^DeepSeek: .*1\.00 USD/)]);
  });

  it("does not call an open model without readings a missing Claude sign-in", () => {
    const kimi = provider({
      instanceId: ProviderInstanceId.make("claudeAgent_kimi"),
      driver: claude,
      displayName: "Kimi",
      openModelPreset: "kimi",
      auth: { status: "authenticated", email: "robin@example.test" },
    });
    const presentations: LimitPresentations = new Map([[env, machine("Studio Mac", [kimi])]]);
    expect(collectLimitNotices(presentations)).toEqual([]);
  });

  it("offers /usage-limits only to the vendor that has a reading", () => {
    const kimi = provider({
      instanceId: ProviderInstanceId.make("claudeAgent_kimi"),
      driver: claude,
      displayName: "Kimi",
      openModelPreset: "kimi",
    });
    const providers = [claudeSignIn, kimi];
    expect(hasProviderUsageLimits(claude, providers, [])).toBe(true);
    expect(hasProviderUsageLimits(claude, providers, [], "kimi")).toBe(false);
    expect(collectProviderUsageLimits(kimi.instanceId, providers, [], Date.parse(checkedAt))).toBe(
      null,
    );
    const offered = withUsageLimitsCommands(providers, []).map((entry) =>
      entry.slashCommands.some((command) => command.name === "usage-limits"),
    );
    expect(offered).toEqual([true, false]);
  });

  it("keeps two machines' open models with one instance id as two accounts", () => {
    const presentations: LimitPresentations = new Map([
      [env, machine("Studio Mac", [deepseek])],
      [EnvironmentId.make("laptop"), machine("Laptop", [deepseek])],
    ]);
    expect(collectLimitAccounts(presentations)).toHaveLength(2);
  });
});
