import type {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ServerProvider,
  ServerProviderUpdateInput,
} from "@specweave-studio/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@specweave-studio/client-runtime/state/runtime";
import { compareSemverVersions } from "@specweave-studio/shared/semver";
import {
  isProviderSettingsUpdateCandidate,
  isProviderUpdateActive,
  isProviderUpdateBlockedInUse,
} from "./ProviderUpdateLaunchNotification.logic";

export interface ProviderUpdateSelection {
  environmentId: EnvironmentId;
  instanceId: ProviderInstanceId;
  driver: ProviderDriverKind;
}
export interface ProviderUpdatePlanRow extends ProviderUpdateSelection {
  key: string;
  machineLabel: string;
  provider: ServerProvider;
  reason: string | null;
}
export const NOT_INSTALLED_REASON = "Provider is disabled or not installed.";

/** A row nothing can update here; listed compactly, never as a full row. */
export function isNotApplicableRow(row: ProviderUpdatePlanRow): boolean {
  return row.reason === NOT_INSTALLED_REASON;
}

/**
 * The version line of a row. An install newer than the registry's latest
 * (Grok 2.0.5 against npm's 1.0.100) never reads as an arrow down.
 */
export function describeProviderVersionChange(
  current: string | null | undefined,
  latest: string | null | undefined,
): string {
  const now = current?.replace(/^v/u, "").trim() || null;
  const next = latest?.replace(/^v/u, "").trim() || null;
  if (!now && !next) return "Version unknown";
  if (!now) return `Not detected · latest ${next}`;
  if (!next) return `${now} · latest unknown`;
  const order = compareSemverVersions(now, next);
  if (order < 0) return `${now} → ${next}`;
  if (order > 0) return `${now} (newer than ${next})`;
  return `${now} (latest)`;
}

export function providerUpdateSkipReason(
  provider: ServerProvider,
  connected: boolean,
  allowed: boolean,
): string | null {
  if (!connected) return "Offline. Connect this machine and retry.";
  if (!allowed) return "Requires existing provider-management permission on this machine.";
  if (isProviderUpdateActive(provider)) return "An update is already running.";
  if (!provider.enabled || !provider.installed) return NOT_INSTALLED_REASON;
  if (
    provider.compatibilityAdvisory?.latestVersionStatus === "broken" ||
    provider.compatibilityAdvisory?.latestVersionStatus === "unsupported"
  )
    return "Latest version is incompatible with this app release.";
  if (!provider.versionAdvisory?.canUpdate)
    return (
      provider.versionAdvisory?.message ??
      "Installer ownership is unknown. Update with the owning installer, then refresh Providers."
    );
  if (provider.versionAdvisory.status === "current") {
    const current = provider.version?.replace(/^v/u, "");
    const latest = provider.versionAdvisory.latestVersion?.replace(/^v/u, "");
    return current && latest && compareSemverVersions(current, latest) > 0
      ? `Up to date: ${current} is newer than the registry's ${latest}.`
      : "Already up to date.";
  }
  if (!isProviderSettingsUpdateCandidate(provider))
    return "Latest version is unknown. Refresh Providers and retry.";
  return null;
}

/**
 * The `updateProvider` input for one instance. `force` is set only for an
 * "Update anyway" retry after an in-use refusal; it skips the idle check.
 */
export function providerUpdateCommandInput(
  target: { readonly driver: ProviderDriverKind; readonly instanceId: ProviderInstanceId },
  options: { readonly targetVersion?: string | undefined; readonly force?: boolean } = {},
): ServerProviderUpdateInput {
  return {
    provider: target.driver,
    instanceId: target.instanceId,
    ...(options.targetVersion ? { targetVersion: options.targetVersion } : {}),
    ...(options.force ? { force: true } : {}),
  };
}

/** One plan row's outcome; `inUse` offers a forced retry for that row. */
export interface ProviderUpdateRowResult {
  text: string;
  inUse?: boolean;
  /** How the row reads: running, updated, nothing changed, or failed. */
  tone?: "progress" | "success" | "warning" | "error";
}

/** One line for the footer once a batch ends, so a click always has an answer. */
export function summarizeProviderUpdateBatch(
  results: ReadonlyArray<ProviderUpdateRowResult>,
): string | null {
  if (results.length === 0) return null;
  const updated = results.filter((result) => result.tone === "success").length;
  const failed = results.filter((result) => result.tone === "error").length;
  const unchanged = results.length - updated - failed;
  const parts = [
    updated > 0 ? `${updated} updated` : null,
    unchanged > 0 ? `${unchanged} unchanged` : null,
    failed > 0 ? `${failed} failed` : null,
  ].filter((part): part is string => part !== null);
  return `Finished: ${parts.join(", ")}.${failed + unchanged > 0 ? " See each row for why." : ""}`;
}

export function describeProviderUpdateResult(
  result: AtomCommandResult<{ readonly providers: ReadonlyArray<ServerProvider> }, unknown>,
  instanceId: ProviderInstanceId,
): ProviderUpdateRowResult {
  if (result._tag === "Failure") {
    if (isAtomCommandInterrupted(result))
      return { text: "Interrupted. Refresh Providers to check the outcome." };
    throw squashAtomCommandFailure(result);
  }
  const provider = result.value.providers.find((provider) => provider.instanceId === instanceId);
  if (provider?.updateState?.status === "succeeded")
    return {
      text: `Updated and verified: ${provider.version ?? "version unavailable"}`,
      tone: "success",
    };
  return {
    text: provider?.updateState?.message ?? "Could not verify update. Refresh Providers.",
    tone: provider?.updateState?.status === "failed" ? "error" : "warning",
    ...(provider && isProviderUpdateBlockedInUse(provider) ? { inUse: true } : {}),
  };
}

/**
 * Two independent workers, each updating one item at a time. Never recurse to
 * peers. A failing item never stops the batch: every selected item runs and
 * its error is returned with it.
 */
export async function runProviderUpdateBatch<T>(
  items: readonly T[],
  run: (item: T) => Promise<void>,
  cancelled: () => boolean,
) {
  let next = 0;
  const failures: Array<{ item: T; error: unknown }> = [];
  await Promise.all(
    Array.from({ length: Math.min(2, items.length) }, async () => {
      while (!cancelled()) {
        const index = next++;
        if (index >= items.length) return;
        try {
          await run(items[index]!);
        } catch (error) {
          failures.push({ item: items[index]!, error });
        }
      }
    }),
  );
  return failures;
}
