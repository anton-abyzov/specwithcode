import { useTx } from "../../i18n";
import type { EnvironmentId, UsageLimitsReport } from "@specweave-studio/contracts";
import { limitsNotice } from "@specweave-studio/shared/usageLimits";
import { GaugeIcon } from "lucide-react";

import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { providerDisplayLabel } from "../usage/subscriptions/providerGroups";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { LimitWindows, ResetCredits } from "../usage/UsageLimits";
import { RunOutNotice, runOutWindowsOf } from "../usage/RunOutNotice";
import { ComposerBanner } from "./ComposerBanner";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { providerUsageLink } from "@specweave-studio/shared/providerUsageLinks";
import { UsagePageLink } from "../usage/AccountHeader";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/**
 * The product, then the instance when there could be more than one of it. A registry
 * agent is named by the agent ("GitHub Copilot"), never "ACP Registry" (1571, 1761).
 */
export function accountLabel(account: UsageLimitsReport["accounts"][number]): string {
  if (!account.instanceId) return account.label;
  const product = providerDisplayLabel({
    driver: account.driver,
    displayName: account.displayName ?? account.label,
    openModelPreset: account.openModelPreset ?? null,
  });
  const instance =
    account.displayName?.trim() ||
    (String(account.instanceId) !== String(account.driver) ? account.instanceId : "");
  // An instance named after its product says it once ("GitHub Copilot Enterprise").
  if (!instance || instance.toLowerCase() === product.toLowerCase()) return product;
  return instance.toLowerCase().startsWith(`${product.toLowerCase()} `)
    ? instance
    : `${product} · ${instance}`;
}

/** The provider's own logo, so the notice says whose limits these are at a glance. */
function AccountLogo({ account }: { readonly account: UsageLimitsReport["accounts"][number] }) {
  return (
    <ProviderInstanceIcon
      driverKind={account.driver}
      openModelPreset={account.openModelPreset ?? null}
      displayName={account.displayName ?? account.label}
      accentColor={account.accentColor}
      showBadge={false}
      className="size-4 shrink-0"
      iconClassName="size-4"
    />
  );
}

function AccountSummary({ account }: { readonly account: UsageLimitsReport["accounts"][number] }) {
  const label = accountLabel(account);
  return (
    <>
      {label.includes("@") ? (
        <RedactedSensitiveText
          key={label}
          value={label}
          ariaLabel="Toggle account label visibility"
          revealTooltip="Click to reveal account"
          hideTooltip="Click to hide account"
          className="max-w-full truncate align-bottom font-sans text-xs leading-normal"
        />
      ) : (
        label
      )}
      {account.plan ? ` · ${account.plan}` : null}
    </>
  );
}

/** The /usage-limits result as a composer notice: it stacks under warnings and dismisses like one. */
export function usageLimitsBannerItem(
  id: string,
  report: UsageLimitsReport,
  environmentId: EnvironmentId,
  onDismiss: () => void,
): ComposerBannerStackItem {
  const [first] = report.accounts;
  const single = report.accounts.length === 1 && first ? first : null;
  const summary = single ? (
    <AccountSummary account={single} />
  ) : (
    `${report.accounts.length} accounts`
  );
  return {
    id,
    variant: "info",
    priority: "notice",
    icon: single ? <AccountLogo account={single} /> : <GaugeIcon />,
    title: "Usage limits",
    description: summary,
    dismissLabel: "Dismiss usage limits",
    onDismiss,
    children: <UsageLimitsBannerBody report={report} environmentId={environmentId} />,
  };
}

function UsageLimitsBannerBody({
  report,
  environmentId,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
}) {
  const tx = useTx();
  const now = Date.parse(report.createdAt);
  return (
    <ComposerBanner.Scroll>
      <ComposerBanner.Body className="flex flex-col gap-2 pt-1 pb-1.5 pe-2">
        {report.accounts.map((account) => {
          const resetCreditInput =
            account.resetCreditInput ??
            (account.instanceId ? { instanceId: account.instanceId } : undefined);
          const notice = limitsNotice(account.limits);
          const externalUsage = account.limits.externalUsage;
          // An open model bills its own key; the Claude usage page says nothing about it.
          const link =
            externalUsage || account.openModelPreset
              ? null
              : providerUsageLink({
                  driver: account.driver,
                  label: account.displayName ?? account.label,
                  subscription: account.plan !== undefined || account.email !== undefined,
                });
          return (
            <div key={account.id} className="flex min-w-0 flex-col gap-1">
              {report.accounts.length > 1 || link ? (
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                  {report.accounts.length > 1 ? (
                    <>
                      <AccountLogo account={account} />
                      <span className="min-w-0 truncate">
                        <AccountSummary account={account} />
                      </span>
                    </>
                  ) : null}
                  {link ? (
                    <span className="ms-auto shrink-0">
                      <UsagePageLink link={link} />
                    </span>
                  ) : null}
                </span>
              ) : null}
              {notice ? (
                <span className="text-xs text-muted-foreground">{notice}</span>
              ) : (
                <>
                  <LimitWindows
                    compact
                    driver={account.driver}
                    openModelPreset={account.openModelPreset ?? null}
                    windows={account.limits.windows}
                    now={now}
                  />
                  <RunOutNotice
                    driver={account.driver}
                    windows={runOutWindowsOf(account.limits.windows)}
                    now={now}
                  />
                </>
              )}
              {externalUsage ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="self-start"
                  onClick={() => void ensureLocalApi().shell.openExternal(externalUsage.url)}
                >
                  {tx("Manage usage")}
                </Button>
              ) : null}
              {resetCreditInput && account.limits.resetCredits ? (
                <ResetCredits
                  environmentId={environmentId}
                  input={resetCreditInput}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              ) : null}
            </div>
          );
        })}
        {report.notices.map((notice) => (
          <span key={notice} className="text-xs text-muted-foreground">
            {notice}
          </span>
        ))}
      </ComposerBanner.Body>
    </ComposerBanner.Scroll>
  );
}
