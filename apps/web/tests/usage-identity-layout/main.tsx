// Settings > Models > Usage on invented data (increment 1932): the real By account
// cards (a long plan, a banked reset, a stale account beside it) and the real By machine
// rows (an open-model DeepSeek connection on the Claude Code driver beside Claude).
// Query: ?scene=accounts|machine&theme=light|dark. Every name and address is made up.
import type { EnvironmentId, ProviderDriverKind } from "@specweave-studio/contracts";
import type { LimitAccount, LimitPool } from "@specweave-studio/shared/usageLimits";
import type { RecentLimitAccount } from "@specweave-studio/shared/usageLimitForecast";
import { createRoot } from "react-dom/client";

import { AccountCards } from "../../src/components/usage/UsageLimitsAccounts";
import { MachineLimitBlocksView } from "../../src/components/studio/shell/HostLimits";
import type { HostLimitBlock, HostProviderRow } from "../../src/studio/hostLimitsModel";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
for (const element of [document.documentElement, document.body]) {
  element.style.background = "var(--background)";
}
const scene = params.get("scene") ?? "accounts";
const NOW = Date.parse("2026-12-17T12:00:00.000Z");
const iso = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();
const env = "env-m1" as EnvironmentId;

function account(
  key: string,
  driver: string,
  extra: Partial<LimitAccount> & { windows: LimitAccount["limits"]["windows"]; credits?: number },
): LimitAccount {
  const { windows, credits, ...rest } = extra;
  return {
    key,
    driver: driver as ProviderDriverKind,
    displayName: null,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: [{ environmentId: env, label: "Studio Mac" }],
    sourceLabel: null,
    offline: false,
    redeem: null,
    limits: {
      checkedAt: iso(0),
      windows,
      ...(credits ? { resetCredits: { availableCount: credits } } : {}),
    } as LimitAccount["limits"],
    ...rest,
  };
}

const weekly = (used: number, hours: number) => ({
  id: "secondary",
  kind: "weekly" as const,
  label: "Weekly",
  usedPercent: used,
  resetsAt: iso(hours),
});

const accounts: LimitAccount[] = [
  account("codex:robin", "codex", {
    displayName: "Codex",
    email: "robin.fairweather@example.test",
    plan: "ChatGPT Pro 500 Subscription",
    credits: 1,
    windows: [weekly(23, 155)],
  }),
  account("claudeAgent:sam", "claudeAgent", {
    displayName: "Claude Code on the long-named workstation",
    email: "sam.longfellow-hyphenated-address@subdomain.example.test",
    plan: "Claude Ultra Team Annual Enterprise",
    credits: 12,
    environments: [
      { environmentId: env, label: "Studio Mac" },
      { environmentId: "env-m2" as EnvironmentId, label: "Travel Laptop With A Long Name" },
    ],
    windows: [
      { id: "five_hour", kind: "session", label: "5-hour", usedPercent: 41, resetsAt: iso(3) },
      weekly(57, 117),
      {
        id: "weekly_fable",
        kind: "weekly",
        label: "Fable weekly",
        usedPercent: 50,
        resetsAt: iso(117),
        modelScope: "Fable",
      },
    ],
  }),
];
const pool: LimitPool = { driver: "codex" as ProviderDriverKind, accounts, windows: [] };
const recent: RecentLimitAccount[] = [
  {
    accountKey: "codex:avery",
    driver: "codex",
    email: "avery.northwind@example-company.test",
    lastReadAt: NOW - 60 * 3_600_000,
    windows: [
      { kind: "weekly", id: "secondary", usedPercent: 100, resetsAt: NOW + 90 * 3_600_000 },
    ],
  },
];

const row = (r: Partial<HostProviderRow> & Pick<HostProviderRow, "key" | "driver" | "label">) =>
  ({
    iconUrl: undefined,
    identity: null,
    plan: null,
    sharedWith: [],
    windows: [],
    peak: null,
    bankedResets: 0,
    notice: null,
    checkedAt: NOW - 60_000,
    ...r,
  }) as HostProviderRow;

const block: HostLimitBlock = {
  environmentId: env,
  label: "Studio Mac",
  isProjectHost: true,
  isThisMachine: true,
  status: "online",
  statusWord: "Online",
  readAt: NOW - 60_000,
  fromSavedReading: false,
  providers: [
    row({
      key: "claudeAgent",
      instanceId: "claudeAgent",
      driver: "claudeAgent" as ProviderDriverKind,
      label: "Claude",
      identity: "sam@example.test",
      plan: "Claude Ultra",
      windows: [
        {
          id: "weekly",
          label: "Weekly",
          kind: "weekly",
          usedPercent: 43,
          resetsAt: NOW + 117 * 3_600_000,
          stale: false,
        },
      ],
      peak: 43,
    }),
    row({
      key: "claudeAgent_deepseek",
      instanceId: "claudeAgent_deepseek",
      displayName: "DeepSeek",
      driver: "claudeAgent" as ProviderDriverKind,
      label: "DeepSeek",
      notice: "Balance 1.00 USD. DeepSeek bills per token and reports no token limit.",
      openModelPreset: "deepseek",
    } as Partial<HostProviderRow> & Pick<HostProviderRow, "key" | "driver" | "label">),
    row({
      key: "antigravity",
      instanceId: "antigravity",
      driver: "antigravity" as ProviderDriverKind,
      label: "Antigravity",
      plan: "Example plan",
      windows: [
        {
          id: "a",
          label: "Claude and GPT models: Weekly",
          kind: "weekly",
          usedPercent: 0,
          resetsAt: null,
          stale: false,
          modelScope: "Claude and GPT models",
        },
        {
          id: "b",
          label: "Gemini Models: 5-hour",
          kind: "session",
          usedPercent: 3,
          resetsAt: NOW + 4.5 * 3_600_000,
          stale: false,
          durationMins: 300,
          modelScope: "Gemini Models",
        },
        {
          id: "c",
          label: "Claude and GPT models: 5-hour",
          kind: "session",
          usedPercent: 0,
          resetsAt: NOW + 15 * 3_600_000,
          stale: false,
          durationMins: 300,
          modelScope: "Claude and GPT models",
        },
        {
          id: "d",
          label: "Gemini Models: Weekly",
          kind: "weekly",
          usedPercent: 20,
          resetsAt: NOW + 155 * 3_600_000,
          stale: false,
          durationMins: 10080,
          modelScope: "Gemini Models",
        },
      ],
      peak: 20,
    }),
  ],
};

createRoot(document.getElementById("root")!).render(
  <main className="flex flex-col gap-4 p-6" data-fixture-ready>
    {scene === "machine" ? (
      <MachineLimitBlocksView blocks={[block]} now={NOW} />
    ) : (
      <AccountCards
        pool={pool}
        unreported={[
          {
            key: "unreported-claude",
            driver: "claudeAgent" as ProviderDriverKind,
            environmentLabel: "Build Server In The Back Room With A Long Nickname",
            offline: true,
            email: "someone.with.a.long.address@example.test",
            plan: "Claude Max Twenty Times",
            reason: "signedOut",
            message: "Not signed in, so no limits to show.",
          },
        ]}
        recent={recent}
        color="var(--foreground)"
        now={NOW}
      />
    )}
  </main>,
);
