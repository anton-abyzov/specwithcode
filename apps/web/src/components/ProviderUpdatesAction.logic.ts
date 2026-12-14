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
 * The version line of a row. The arrow shows only when the install is behind;
 * an install newer than the registry's latest (Grok 2.0.5 against npm's
 * 1.0.100) reads "Ahead of stable", never as a downgrade.
 */
export function describeProviderVersionChange(
  current: string | null | undefined,
  latest: string | null | undefined,
): string {
  const now = current?.replace(/^v/u, "").trim() || null;
  const next = latest?.replace(/^v/u, "").trim() || null;
  if (!now && !next) return "Version not detected";
  if (!now) return `Version not detected · latest v${next}`;
  if (!next) return `v${now}`;
  const order = compareSemverVersions(now, next);
  if (order < 0) return `v${now} → v${next}`;
  if (order > 0) return `v${now} · Ahead of stable (v${next})`;
  return `v${now} · Up to date`;
}

export type ProviderUpdateRowGroup = "actionable" | "attention" | "quiet";

/**
 * Rows that can update come first; rows with a problem to fix stay visible;
 * up-to-date, ahead and not-installed machines fold into one quiet line.
 */
export function providerUpdateRowGroup(row: ProviderUpdatePlanRow): ProviderUpdateRowGroup {
  if (!row.reason) return "actionable";
  if (isNotApplicableRow(row) || row.provider.versionAdvisory?.status === "current") return "quiet";
  return "attention";
}

export function sortProviderUpdateRows(
  rows: readonly ProviderUpdatePlanRow[],
): ProviderUpdatePlanRow[] {
  const rank = { actionable: 0, attention: 1, quiet: 2 } as const;
  return rows.toSorted((a, b) => rank[providerUpdateRowGroup(a)] - rank[providerUpdateRowGroup(b)]);
}

/** "4 other machines (1 ahead of stable, 3 not installed)". */
export function describeQuietProviderRows(rows: readonly ProviderUpdatePlanRow[]): string | null {
  if (rows.length === 0) return null;
  let ahead = 0;
  let current = 0;
  let missing = 0;
  for (const row of rows) {
    if (isNotApplicableRow(row)) {
      missing += 1;
      continue;
    }
    const now = row.provider.version?.replace(/^v/u, "");
    const latest = row.provider.versionAdvisory?.latestVersion?.replace(/^v/u, "");
    if (now && latest && compareSemverVersions(now, latest) > 0) ahead += 1;
    else current += 1;
  }
  const parts = [
    current > 0 ? `${current} up to date` : null,
    ahead > 0 ? `${ahead} ahead of stable` : null,
    missing > 0 ? `${missing} not installed or turned off` : null,
  ].filter((part): part is string => part !== null);
  return `${rows.length} other machine${rows.length === 1 ? "" : "s"} (${parts.join(", ")})`;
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
  /** The installer's own output, shown behind a disclosure when it did not update. */
  output?: string | null;
}

/** The footer's answer once a batch ends, so a click always has one. */
export function summarizeProviderUpdateBatch(
  results: ReadonlyArray<ProviderUpdateRowResult>,
): { readonly text: string; readonly allUpdated: boolean } | null {
  if (results.length === 0) return null;
  const updated = results.filter((result) => result.tone === "success").length;
  if (updated === results.length)
    return {
      text: `Updated ${updated} machine${updated === 1 ? "" : "s"}.`,
      allUpdated: true,
    };
  const attention = results.length - updated;
  return {
    text: `${updated} of ${results.length} updated · ${attention} need${attention === 1 ? "s" : ""} attention. See the row for why.`,
    allUpdated: false,
  };
}

/**
 * Hydrates a row's display from the server's live `updateState` when the user
 * opens the Updates dialog after an update started or failed elsewhere (such
 * as from the launch toast or another window).
 */
export function liveProviderUpdateRowResult(
  provider: ServerProvider,
): ProviderUpdateRowResult | null {
  const state = provider.updateState;
  if (!state || state.status === "idle" || state.status === "succeeded") {
    return null;
  }
  if (state.status === "queued") {
    return { text: "Queued", tone: "progress" };
  }
  if (state.status === "running") {
    return { text: "Updating…", tone: "progress" };
  }
  if (state.status === "failed") {
    return {
      text: state.message?.trim() || "Provider update failed.",
      tone: "error",
      output: state.output ?? null,
      ...(isProviderUpdateBlockedInUse(provider) ? { inUse: true } : {}),
    };
  }
  return {
    text: state.message?.trim() || "Provider still needs an update.",
    tone: "warning",
    output: state.output ?? null,
  };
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
      // The server's own line names the version and the binary it checked.
      text:
        provider.updateState.message?.trim() ||
        `Updated and verified: ${provider.version ? `v${provider.version.replace(/^v/u, "")}` : "version unavailable"}`,
      tone: "success",
    };
  return {
    text: provider?.updateState?.message ?? "Could not verify update. Refresh Providers.",
    tone: provider?.updateState?.status === "failed" ? "error" : "warning",
    output: provider?.updateState?.output ?? null,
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
