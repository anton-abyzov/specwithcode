import { maskedAccountText } from "@specweave-studio/shared/accountIdentity";
import type {
  EnvironmentId,
  UsageProviderKind,
  UsageResetPeriod,
} from "@specweave-studio/contracts";
import { formatTokens, makeWindow } from "@specweave-studio/shared/usageFormat";
import {
  type LimitAccount,
  collectLimitAccounts,
  collectUnreportedLimitAccounts,
  limitAccountKey,
} from "@specweave-studio/shared/usageLimits";
import { useMemo, useState } from "react";

import { usePrimarySettings, useUpdatePrimarySettings } from "../../../hooks/useSettings";
import { useUsage } from "../../../state/usage";
import { useMachineNicknames } from "../../../studio/machineNickname";
import { Button } from "../../ui/button";
import { barColor } from "../UsageLimits";
import { useUsageLimitHistory } from "../usageLimitHistoryState";
import { SubscriptionsDashboard } from "./SubscriptionsDashboard";
import { SubscriptionRow, formatDay } from "./SubscriptionRow";
import type { EfficiencyPeriod } from "./efficiency";
import {
  REGISTRY_DRIVER,
  groupResolver,
  providerDisplayLabel,
  providerGroupOf,
} from "./providerGroups";
import { selectedResetPeriods } from "../usageLimitSelection";
import { accountProviderKeyResolver } from "../usageProviderFilter";
import { resetReport, resetReportMarkdown, tokensLostAtReset } from "./resetReportModel";
import { NoReadingRow } from "./NoReadingRow";
import {
  noReadingRows,
  subscriptionRows,
  subscriptionsSummary,
  subscriptionsSummaryText,
} from "./subscriptionRows";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { RegistryAgentsSection } from "./RegistryAgentsSection";
import { ResetAnnouncements } from "./ResetAnnouncements";
import { useResetAnnouncements } from "./resetAnnouncementsState";
import { useUsageResetLedger } from "./usageResetLedgerState";

const REPORT_WEEKS = 4;
const USAGE_DAYS = 45;

const USAGE_KIND: Partial<Record<string, UsageProviderKind>> = {
  codex: "codex",
  claudeAgent: "claude",
};

/**
 * "Codex Pro · m1": the provider and plan, then where it is signed in. A registry
 * agent is named for the agent ("GitHub Copilot"), never the transport.
 */
export function subscriptionLabel(account: LimitAccount): string {
  // An account keeps its instance's own name ("GitHub Copilot Enterprise"), so two
  // accounts of one agent stay apart; the group name is the fallback.
  const group = providerGroupOf(account);
  const provider =
    group.driver === REGISTRY_DRIVER ? (account.displayName ?? group.label) : group.label;
  const plan = account.limits.planLabel?.trim() || account.plan?.trim();
  const machines = account.environments.map((environment) => environment.label).join(", ");
  return [
    plan ? `${maskedAccountText(provider) ?? "Account"} ${plan}` : maskedAccountText(provider),
    machines || account.sourceLabel,
  ]
    .filter(Boolean)
    .join(" · ");
}

// A registry agent reads as itself (GitHub Copilot, Gemini CLI), never "ACP Registry" (1571).
const driverLabel = (
  driver: LimitAccount["driver"],
  provider?: {
    readonly displayName?: string | undefined;
    readonly iconUrl?: string | undefined;
    readonly openModelPreset?: string | undefined;
  },
) =>
  providerDisplayLabel({
    driver,
    displayName: provider?.displayName ?? null,
    iconUrl: provider?.iconUrl ?? null,
    openModelPreset: provider?.openModelPreset ?? null,
  });

/**
 * Every subscription on every connected machine, then what each reset left
 * unused. Reads the same accounts as the pooled view; the ledger of closed
 * periods comes from each machine that is connected.
 */
const ALL_DRIVERS: ReadonlySet<string> = new Set();

/**
 * Which machines' reset history the score counts, and which it could not
 * (1456): two windows that reach different machines show different scores,
 * and this line says why.
 */
export function ledgerSourcesText(
  counted: readonly string[],
  skipped: readonly { readonly name: string; readonly reason: string }[],
): string {
  const from =
    counted.length === 0
      ? "No machine's reset history was read"
      : `Resets counted from ${counted.join(", ")}`;
  const missing =
    skipped.length === 0
      ? ""
      : `. Not counted: ${skipped.map((machine) => `${machine.name} (${machine.reason})`).join(", ")}`;
  return `${from}${missing}.`;
}

export function SubscriptionsView({
  presentations,
  now,
  providerFilter = [],
  drivers = ALL_DRIVERS,
  resolveAccount,
}: {
  readonly resolveAccount?: ReturnType<typeof accountProviderKeyResolver>;
  readonly presentations: Parameters<typeof collectLimitAccounts>[0];
  readonly now: number;
  /** Provider names the page's filter keeps, for the copied report's header. */
  readonly providerFilter?: readonly string[];
  /** Provider keys the page's provider filter keeps; empty keeps every provider. */
  readonly drivers?: ReadonlySet<string>;
}) {
  const [copied, setCopied] = useState(false);
  const nickname = useMachineNicknames();
  const accounts = collectLimitAccounts(presentations, { machineName: nickname });
  const connected = [...presentations]
    .filter(
      ([, presentation]) =>
        presentation.connection === undefined || presentation.connection.phase === "connected",
    )
    .map(([environmentId]) => environmentId as EnvironmentId);
  const ledger = useUsageResetLedger(connected, now);
  const announcements = useResetAnnouncements(usePrimaryEnvironmentId(), now);
  const history = useUsageLimitHistory(connected, now);
  const renewalDays = usePrimarySettings((settings) => settings.subscriptionRenewalDays);
  const targets = usePrimarySettings((settings) => settings.subscriptionTargets);
  const prices = usePrimarySettings((settings) => settings.subscriptionPrices);
  const updateSettings = useUpdatePrimarySettings();
  const [usageWindow] = useState(() => makeWindow(USAGE_DAYS, undefined, "day"));
  // The reset ledger and token estimate must describe the same selected machines.
  const tokenMachines = useMemo(() => new Set(presentations.keys()), [presentations]);
  const usage = useUsage(usageWindow, tokenMachines);

  // The page's provider filter narrows the resets too, not only the rows.
  // Keyed by provider, so a registry agent's resets never count under another agent (1571).
  const providerKeyOfAccount =
    resolveAccount ??
    accountProviderKeyResolver(
      [...presentations.values()].flatMap(
        (presentation) => presentation.serverConfig?.providers ?? [],
      ),
    );
  const periods = selectedResetPeriods(ledger?.periods ?? [], drivers, providerKeyOfAccount);
  const nameOf = (environmentId: string) => nickname(environmentId);
  const sourcesText =
    ledger === null
      ? null
      : ledgerSourcesText(ledger.counted.map(nameOf).toSorted(), [
          ...ledger.skipped.map(({ environmentId, reason }) => ({
            name: nameOf(environmentId),
            reason,
          })),
          ...[...presentations]
            .filter(
              ([, presentation]) =>
                presentation.connection !== undefined &&
                presentation.connection.phase !== "connected",
            )
            .map(([environmentId]) => ({ name: nameOf(environmentId), reason: "out of reach" })),
        ]);
  const rows = subscriptionRows(accounts, periods, renewalDays ?? {}, now);
  const unread = noReadingRows(
    collectUnreportedLimitAccounts(presentations, accounts, {
      machineName: nickname,
      drivers: "all",
      driverLabel,
    }),
    driverLabel,
  );
  const summary = subscriptionsSummary(rows, unread.length, now);
  const byKey = useMemo(() => {
    const map = new Map<string, LimitAccount>();
    for (const account of accounts) {
      // An open model bills per token: it has no subscription key to share.
      if (account.openModelPreset) continue;
      const key = limitAccountKey(account.driver, account.email, account.limits);
      if (key !== null) map.set(key, account);
    }
    return map;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- accounts is rebuilt each render; its keys decide.
  }, [accounts.map((account) => account.key).join("\n")]);
  // When each account of a provider was in use, now or in the ledger. Usage is counted per
  // provider, so a span's tokens are one account's only when no other account was in use
  // during it. An unknown start counts as always, so doubt withholds the estimate.
  const spansOfDriver = new Map<string, Map<string, Array<{ from: number; to: number }>>>();
  const span = (driver: string, key: string, from: number, to: number) => {
    const keys =
      spansOfDriver.get(driver) ?? new Map<string, Array<{ from: number; to: number }>>();
    keys.set(key, [...(keys.get(key) ?? []), { from, to }]);
    spansOfDriver.set(driver, keys);
  };
  const timeOr = (value: string | undefined, fallback: number) => {
    const at = value === undefined ? Number.NaN : Date.parse(value);
    return Number.isFinite(at) ? at : fallback;
  };
  const lastClosed = new Map<string, number>();
  for (const period of periods) {
    const endedAt = timeOr(period.endedAt, now);
    span(
      period.driver,
      period.accountKey,
      timeOr(period.startedAt, Number.NEGATIVE_INFINITY),
      endedAt,
    );
    lastClosed.set(period.accountKey, Math.max(lastClosed.get(period.accountKey) ?? 0, endedAt));
  }
  // The running period: from the last one that closed, when there is one, to the newest read.
  const running = (driver: string, key: string, lastReadAt: number) =>
    span(driver, key, lastClosed.get(key) ?? Number.NEGATIVE_INFINITY, lastReadAt);
  for (const account of accounts) {
    // An open model bills per token: its use never shares a subscription's token counts.
    if (account.openModelPreset) continue;
    running(
      account.driver,
      limitAccountKey(account.driver, account.email, account.limits) ?? account.key,
      timeOr(account.limits.checkedAt, now),
    );
  }
  // An account read without closing a period still shared the provider's token counts. A
  // server too old to say when it was last read counts as read now.
  for (const open of ledger?.openAccounts ?? []) {
    running(open.driver, open.accountKey, timeOr(open.lastReadAt, now));
  }
  const tokensSpent = (
    {
      accountKey,
      driver,
    }: { readonly accountKey: string; readonly driver: UsageResetPeriod["driver"] },
    from: number,
    to: number,
  ) => {
    const kind = USAGE_KIND[driver];
    if (kind === undefined) return null;
    for (const [other, spans] of spansOfDriver.get(driver) ?? []) {
      if (other !== accountKey && spans.some((used) => used.from < to && used.to > from))
        return null;
    }
    if (usage.isPending || usage.isPartial) return null;
    let tokens = 0;
    let days = 0;
    for (const day of usage.merged.daily) {
      const start = new Date(`${day.day}T00:00:00`).getTime();
      if (start + 86_400_000 <= from || start >= to) continue;
      days += 1;
      tokens += day.byProvider.get(kind)?.totalTokens ?? 0;
    }
    return days === 0 ? null : tokens;
  };
  const report = resetReport(periods, now, { weeks: REPORT_WEEKS, tokensSpent });
  const tokensLostOf = (period: EfficiencyPeriod) =>
    tokensLostAtReset(period, (from, to) => tokensSpent(period, from, to));
  const labelOf = (accountKey: string) => {
    const account = byKey.get(accountKey);
    return account
      ? subscriptionLabel(account)
      : (maskedAccountText(accountKey.replace(/^[^:]+:/, "")) ?? "Account");
  };
  const colorOf = (accountKey: string) => {
    const account = byKey.get(accountKey);
    return account?.accentColor ?? (account ? barColor(account.driver) : "var(--foreground)");
  };
  // A row without a subscription key (an open model) still draws its own colour.
  const rowColorOf = (row: (typeof rows)[number]) => {
    const account =
      (row.accountKey === null ? undefined : byKey.get(row.accountKey)) ??
      accounts.find((candidate) => candidate.key === row.key);
    return account?.accentColor ?? barColor(row.driver, row.openModelPreset);
  };
  // Settings patches merge, so one entry is enough and the others stay.
  // Saved under the row's renewal key: the account key, else the subscription Copilot names.
  const setDay = (renewalKey: string, day: number) => {
    updateSettings({ subscriptionRenewalDays: { [renewalKey]: day } });
  };

  const machinesOf = (accountKey: string) =>
    byKey.get(accountKey)?.environments.map((environment) => environment.label) ?? [];
  const groupOf = groupResolver(rows);
  // Settings patches merge by key, so a price cannot be removed, only replaced.
  const setPlan = (
    accountKey: string,
    plan: { readonly target: number; readonly price: number | null },
  ) => {
    updateSettings({
      subscriptionTargets: { [accountKey]: plan.target },
      ...(plan.price === null ? {} : { subscriptionPrices: { [accountKey]: plan.price } }),
    });
  };

  return (
    <div className="flex flex-col gap-6" data-subscriptions-view="">
      <p className="text-sm text-muted-foreground tabular-nums" data-subscriptions-summary="">
        {subscriptionsSummaryText(summary, now)}
      </p>
      {sourcesText === null ? null : (
        <p className="-mt-4 text-xs text-muted-foreground" data-subscriptions-sources="">
          {sourcesText}
        </p>
      )}
      <SubscriptionsDashboard
        ledger={ledger === null ? null : periods}
        rows={rows}
        history={history}
        now={now}
        targets={targets ?? {}}
        renewalDays={renewalDays ?? {}}
        prices={prices ?? {}}
        labelOf={labelOf}
        colorOf={colorOf}
        groupOf={groupOf}
        providerColorOf={barColor}
        machinesOf={machinesOf}
        tokensLostOf={tokensLostOf}
        onSetPlan={setPlan}
      />
      <section className="flex flex-col gap-3" aria-labelledby="current-windows-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="current-windows-heading" className="text-sm font-medium">
            Right now
          </h3>
          {report.accounts.length > 0 ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(
                    resetReportMarkdown(report, labelOf, formatDay, formatTokens, providerFilter),
                  )
                  .then(() => setCopied(true))
                  .catch(() => setCopied(false));
              }}
            >
              {copied ? "Copied as Markdown" : "Copy 4-week report"}
            </Button>
          ) : null}
        </div>
        {rows.length === 0 && unread.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No subscription reports its limits yet. Sign in to a provider on a connected machine.
          </p>
        ) : (
          <div className="rounded-lg border border-border/60">
            {rows.map((row) => (
              <SubscriptionRow
                key={row.key}
                row={row}
                color={rowColorOf(row)}
                now={now}
                onSetDay={setDay}
              />
            ))}
            {unread.map((row) => (
              <NoReadingRow key={row.key} row={row} />
            ))}
          </div>
        )}
      </section>
      <RegistryAgentsSection accounts={accounts} now={now} />
      {announcements !== null ? (
        <ResetAnnouncements
          announcements={announcements.announcements}
          checkedAt={announcements.checkedAt}
          enabled={announcements.enabled}
          now={now}
        />
      ) : null}
    </div>
  );
}
