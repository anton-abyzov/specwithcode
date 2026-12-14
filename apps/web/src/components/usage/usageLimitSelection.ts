import type {
  EnvironmentId,
  ServerProvider,
  UsageLimitSourceSnapshots,
  UsageResetPeriod,
} from "@specweave-studio/contracts";
import { limitAccountKey } from "@specweave-studio/shared/usageLimits";
import {
  accountProviderKeyResolver,
  keepsProviderKey,
  keepsProviderSource,
  limitEntryProviderKey,
} from "./usageProviderFilter";

/** Resolve history before hiding providers, so excluded agents cannot return as unidentified. */
export function selectLimitProviders<
  P extends {
    readonly serverConfig: {
      readonly providers: readonly ServerProvider[];
      readonly usageLimitSources?: UsageLimitSourceSnapshots | undefined;
    } | null;
  },
>(machines: ReadonlyMap<EnvironmentId, P>, drivers: ReadonlySet<string>) {
  const resolveAccount = accountProviderKeyResolver(
    [...machines.values()].flatMap((p) => p.serverConfig?.providers ?? []),
  );
  if (!drivers.size) return { selected: machines, resolveAccount };
  const selected = new Map<EnvironmentId, P>();
  for (const [id, presentation] of machines) {
    const config = presentation.serverConfig;
    if (!config) {
      selected.set(id, presentation);
      continue;
    }
    const providers = config.providers.filter((provider) => keepsProviderSource(drivers, provider));
    const usageLimitSources = config.usageLimitSources?.flatMap((source) => {
      // Keep genuine source failures, but never turn a filtered hub into a missing-account notice.
      if (!source.accounts.length) return [source];
      const accounts = source.accounts.filter((account) =>
        keepsProviderKey(
          drivers,
          limitEntryProviderKey(
            account,
            limitAccountKey(account.driver, account.email, account.usageLimits),
            resolveAccount,
          ),
        ),
      );
      return accounts.length ? [{ ...source, accounts }] : [];
    });
    selected.set(id, {
      ...presentation,
      serverConfig: { ...config, providers, usageLimitSources },
    });
  }
  return { selected, resolveAccount };
}

export function selectedResetPeriods(
  periods: readonly UsageResetPeriod[],
  drivers: ReadonlySet<string>,
  resolveAccount: ReturnType<typeof accountProviderKeyResolver>,
): readonly UsageResetPeriod[] {
  return periods.filter((period) => keepsProviderKey(drivers, resolveAccount(period.accountKey)));
}
