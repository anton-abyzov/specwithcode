import type { LimitAccount } from "@specweave-studio/shared/usageLimits";
import type { QuotaAlert } from "@specweave-studio/shared/quotaAlerts";
import { alertIdentity, alertLabel } from "../../src/components/usage/alerts/QuotaAlertBanner";

const HOUR = 3_600_000;
export const FIXTURE_NOW = Date.parse("2026-12-08T18:00:00Z");

const account = (
  driver: string,
  email: string | undefined,
  plan: string,
  machines: string[],
  displayName: string | null = null,
  fingerprint?: string,
): LimitAccount =>
  ({
    key: `${driver}:${email ?? fingerprint}`,
    driver,
    displayName,
    email,
    plan,
    accentColor: undefined,
    environments: machines.map((label) => ({ environmentId: label, label })),
    sourceLabel: null,
    offline: false,
    redeem: null,
    limits: {
      checkedAt: new Date(FIXTURE_NOW).toISOString(),
      windows: [],
      planLabel: plan,
      ...(fingerprint ? { credentialFingerprint: fingerprint } : {}),
    },
  }) as unknown as LimitAccount;

export const FIXTURE_ACCOUNTS: Record<string, LimitAccount> = {
  "claudeAgent:adalovelace@example.com": account(
    "claudeAgent",
    "adalovelace@example.com",
    "Claude Ultra",
    ["m4", "m5", "mini"],
  ),
  "claudeAgent:jane.doe@work.example": account(
    "claudeAgent",
    "jane.doe@work.example",
    "Claude Ultra",
    ["win"],
    "Claude Work",
  ),
  "codex:credential:9f3c1e77ab12": account("codex", undefined, "Pro", ["m5"], null, "9f3c1e77ab12"),
  "grok:ada@example.com": account("grok", "ada@example.com", "SuperGrok", ["m4"]),
};

const spent = (accountKey: string, machines: string[], inMs: number): QuotaAlert => ({
  key: `${accountKey}|spent:weekly-fable`,
  periodEnd: FIXTURE_NOW + inMs,
  kind: "spent",
  accountKey,
  driver: accountKey.split(":")[0]!,
  machines,
  windowId: "weekly-fable",
  windowResetsAt: FIXTURE_NOW + inMs,
  windowTitle: "Fable weekly",
  leftPercent: 0,
  scoped: true,
});

export const FIXTURE_ALERTS: QuotaAlert[] = [
  spent("claudeAgent:adalovelace@example.com", ["m4", "m5", "mini"], 9 * HOUR),
  spent("claudeAgent:jane.doe@work.example", ["win"], 96 * HOUR),
  {
    ...spent("codex:credential:9f3c1e77ab12", ["m5"], 30 * HOUR),
    kind: "window",
    key: "codex|window",
    windowTitle: "Weekly",
    leftPercent: 55,
    scoped: false,
  },
  { ...spent("grok:ada@example.com", ["m4"], 40 * HOUR), key: "grok|spent" },
];

export const fixtureBannerProps = () => ({
  labelOf: (alert: QuotaAlert) => alertLabel(FIXTURE_ACCOUNTS[alert.accountKey], alert),
  identityOf: (alert: QuotaAlert) => alertIdentity(FIXTURE_ACCOUNTS[alert.accountKey], alert),
  // As the hosted app or a paired phone sees it: no full address anywhere.
  fullEmail: false,
});
