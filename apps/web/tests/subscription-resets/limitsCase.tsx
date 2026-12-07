// `?case=limits` (optionally `&only=<account>`): the sidebar banner over fictional Claude, Copilot Enterprise and Grok
// readings, built the way the live banner builds it: subscription rows keyed by
// `quotaAlertAccountKey`, labels from `alertLabel`, dismissals held in memory as settings
// hold them. Nothing here talks to a server (1697).
import { useState } from "react";
import {
  EnvironmentId,
  ProviderDriverKind,
  type ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import {
  quotaAlertAccountKey,
  quotaAlerts,
  visibleQuotaAlerts,
} from "@specweave-studio/shared/quotaAlerts";
import type { LimitAccount } from "@specweave-studio/shared/usageLimits";
import { QuotaAlertBanner, alertLabel } from "../../src/components/usage/alerts/QuotaAlertBanner";
import { subscriptionRows } from "../../src/components/usage/subscriptions/subscriptionRows";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function LimitsCase({ now }: { readonly now: number }) {
  const iso = (at: number) => new Date(at).toISOString();
  const win = (
    id: string,
    kind: ServerProviderUsageWindow["kind"],
    label: string,
    usedPercent: number,
    resetsIn: number,
    minutes?: number,
  ): ServerProviderUsageWindow => ({
    id,
    kind,
    label,
    usedPercent,
    resetsAt: iso(now + resetsIn),
    ...(minutes === undefined ? {} : { windowDurationMins: minutes }),
  });
  const account = (
    key: string,
    driver: string,
    email: string | undefined,
    plan: string | undefined,
    machines: readonly string[],
    limits: Omit<LimitAccount["limits"], "checkedAt">,
    extra: Partial<LimitAccount> = {},
  ): LimitAccount => ({
    key,
    driver: ProviderDriverKind.make(driver),
    displayName: null,
    email,
    plan,
    accentColor: undefined,
    environments: machines.map((label) => ({
      environmentId: EnvironmentId.make(`env-${label}`),
      label,
    })),
    sourceLabel: null,
    offline: false,
    redeem: null,
    limits: { checkedAt: iso(now - 2 * 60_000), ...limits },
    ...extra,
  });
  const accounts: LimitAccount[] = [
    account("claude", "claudeAgent", "ada@example.com", "Max", ["studio-mac"], {
      windows: [
        win("five_hour", "session", "Session", 12, 3 * HOUR, 300),
        win("seven_day", "weekly", "Weekly", 72, 5 * DAY + 10 * HOUR, 10_080),
        win("seven_day_fable", "weekly", "Weekly · Fable", 100, 5 * DAY + 10 * HOUR, 10_080),
      ],
    }),
    account(
      "copilot-enterprise",
      "acpRegistry",
      undefined,
      undefined,
      ["studio-mac"],
      {
        subscriptionKey: `copilot:sha256:${"1".repeat(64)}`,
        ordinaryUsageAllowed: true,
        windows: [win("premium_interactions", "monthly", "Premium requests", 100, 25 * DAY)],
      },
      {
        displayName: "GitHub Copilot Enterprise",
        iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
      },
    ),
    account("grok", "grok", "ada@example.com", "Grok account", ["studio-mac", "mini"], {
      windows: [win("subscription", "weekly", "Weekly", 2, 43 * HOUR)],
    }),
  ];
  // `&only=claude` keeps one account, for a screenshot of its line alone.
  const only = new URLSearchParams(location.search).get("only");
  const shown = only === null ? accounts : accounts.filter((entry) => entry.key === only);
  const byKey = new Map(
    shown.map((entry) => [
      quotaAlertAccountKey(entry.driver, entry.email, entry.limits) ?? entry.key,
      entry,
    ]),
  );
  const rows = subscriptionRows(shown, [], {}, now).map((row) => ({
    ...row,
    accountKey: row.accountKey ?? row.renewalKey,
    stillRuns: !row.atLimit,
  }));
  const all = quotaAlerts(rows, [], now);
  const [dismissed, setDismissed] = useState<Record<string, number>>({});
  const alerts = visibleQuotaAlerts(all, dismissed);
  return (
    <div className="w-64" data-fixture-banner="">
      {/* The sidebar keeps a little room above the banner. */}
      <div className="pt-2" />
      <QuotaAlertBanner
        alerts={alerts}
        labelOf={(alert) => alertLabel(byKey.get(alert.accountKey), alert)}
        now={now}
        onOpen={() => undefined}
        onDismiss={(lines) =>
          setDismissed((saved) => ({
            ...saved,
            ...Object.fromEntries(lines.map((alert) => [alert.key, alert.periodEnd])),
          }))
        }
      />
      <p className="mx-2 text-xs text-muted-foreground" data-fixture-dismissed="">
        {Object.keys(dismissed).length} dismissed
      </p>
    </div>
  );
}
