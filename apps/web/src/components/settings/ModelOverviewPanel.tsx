import { MODEL_TRACK_LABELS, type ModelTrack } from "@specweave-studio/contracts";
import { Link } from "@tanstack/react-router";

import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { savedModelTracks } from "../../onboarding/firstRunModels.logic";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
} from "../../providerInstances";
import type { EnvironmentPresentation } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  OVERVIEW_TRACKS,
  overviewProviders,
  overviewTrackRows,
  type OverviewProvider,
  type OverviewTrackRow,
} from "./modelOverview.logic";
import { SettingsPageContainer, SettingsSection, useRelativeTimeTick } from "./settingsLayout";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { useNamedEnvironments } from "./useNamedEnvironments";
import { useScopedSettings } from "./useScopedSettings";

const STATE_WORDS: Record<Exclude<OverviewTrackRow["state"], "ready">, string> = {
  limited: "At its limit",
  "sign-in": "Sign in needed",
  "not-installed": "Not installed",
  "not-ready": "Not ready",
  missing: "Not on this machine",
};

const SIGN_IN_WORDS: Record<OverviewProvider["signIn"], string> = {
  "signed-in": "Signed in",
  "sign-in": "Sign in needed",
  "not-installed": "Not installed",
  off: "Off",
  unknown: "Sign-in not checked yet",
};

function UsageBar({ percent }: { readonly percent: number | null }) {
  const tx = useTx();
  if (percent === null) {
    return (
      <span className="w-28 text-end text-xs text-muted-foreground">{tx("Usage unknown")}</span>
    );
  }
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <span
      className="flex w-28 shrink-0 items-center gap-2"
      aria-label={tx("{percent}% used", { percent: clamped })}
    >
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <span
          className={cn(
            "block h-full rounded-full",
            clamped >= 90 ? "bg-destructive" : clamped >= 75 ? "bg-warning" : "bg-success",
          )}
          style={{ width: `${clamped}%` }}
        />
      </span>
      <span className="w-9 text-end text-xs tabular-nums text-muted-foreground">{clamped}%</span>
    </span>
  );
}

/**
 * Models > Overview (1709): this machine's three tracks and its providers on
 * one page. Read only; each part links to the page that edits it.
 */
export function ModelOverviewPanel(props: { readonly environment: EnvironmentPresentation }) {
  const tx = useTx();
  const { environment } = props;
  const { environments } = useNamedEnvironments();
  const machine = settingsScopeEnvironmentLabel(environment, environments);
  const settings = useScopedSettings();
  const providers = environment.serverConfig?.providers ?? EMPTY_SERVER_PROVIDERS;
  const names = new Map(
    applyProviderInstanceSettings(deriveProviderInstanceEntries(providers), settings).map(
      (entry) => [entry.instanceId, entry.displayName] as const,
    ),
  );
  const nameOf = (provider: OverviewProvider["provider"]) =>
    names.get(provider.instanceId) ?? provider.displayName ?? provider.instanceId;
  const nowMs = useRelativeTimeTick(60_000);
  const saved = savedModelTracks(settings);
  const trackRows = (track: ModelTrack) =>
    overviewTrackRows({
      track,
      saved: saved[track],
      providers,
      sourceOrder: settings.defaultModelProviders ?? [],
      nowMs,
    });

  return (
    <SettingsPageContainer width="wide" className="gap-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {OVERVIEW_TRACKS.map((track) => (
            <SettingsSection
              key={track}
              id={`model-overview-${track}`}
              title={MODEL_TRACK_LABELS[track]}
              reach={{ kind: "machine", name: machine }}
              headerAction={
                <Link
                  to="/settings/models"
                  search={true}
                  hash={`model-track-${track}`}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {tx("Edit")}
                </Link>
              }
            >
              <ol className="flex flex-col">
                {trackRows(track).map((row, index) => (
                  <li
                    key={row.key}
                    data-overview-track-row={track}
                    className="flex items-center gap-3 border-t border-border/60 px-4 py-2 first:border-t-0"
                  >
                    <span className="w-4 text-xs tabular-nums text-muted-foreground">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{row.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {row.source
                          ? tx("on {source}", { source: nameOf(row.source) })
                          : tx(STATE_WORDS.missing)}
                        {row.source && row.state !== "ready" && row.state !== "missing"
                          ? ` · ${tx(STATE_WORDS[row.state])}`
                          : ""}
                      </span>
                    </span>
                    {row.source ? <UsageBar percent={row.usedPercent} /> : null}
                  </li>
                ))}
              </ol>
            </SettingsSection>
          ))}
        </div>
        <SettingsSection
          id="model-overview-providers"
          title="Providers"
          reach={{ kind: "machine", name: machine }}
          headerAction={
            <Link
              to="/settings/providers"
              search={true}
              className="text-xs font-medium text-primary hover:underline"
            >
              {tx("Manage")}
            </Link>
          }
        >
          <ul className="flex flex-col">
            {overviewProviders(providers, nowMs).map(({ provider, signIn, usedPercent }) => (
              <li
                key={provider.instanceId}
                data-overview-provider={provider.instanceId}
                className="flex items-center gap-3 border-t border-border/60 px-4 py-2 first:border-t-0"
              >
                <ProviderInstanceIcon
                  driverKind={provider.driver}
                  displayName={nameOf(provider)}
                  acpRegistryIconUrl={
                    provider.driver === "acpRegistry" ? provider.iconUrl : undefined
                  }
                  openModelPreset={provider.openModelPreset}
                  className="size-4 shrink-0"
                  iconClassName="size-3.5"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{nameOf(provider)}</span>
                  <span
                    className={cn(
                      "block truncate text-xs",
                      // Only a sign-in the person can fix stands out; a provider turned off is quiet.
                      signIn === "sign-in" ? "text-warning-foreground" : "text-muted-foreground",
                    )}
                  >
                    {tx(SIGN_IN_WORDS[signIn])}
                  </span>
                </span>
                {signIn === "signed-in" ? <UsageBar percent={usedPercent} /> : null}
              </li>
            ))}
          </ul>
        </SettingsSection>
      </div>
    </SettingsPageContainer>
  );
}
