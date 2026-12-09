import { Link } from "@tanstack/react-router";

import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
} from "../../providerInstances";
import type { EnvironmentPresentation } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { overviewProviders, type OverviewProvider } from "./modelOverview.logic";
import { useRelativeTimeTick } from "./settingsLayout";
import { useScopedSettings } from "./useScopedSettings";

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
 * The top of Models > Tracks (1709): each provider on this machine with its
 * sign-in and how much of its limit is used, so the order below is set with
 * the room each source has in view. Providers that are off fold into one
 * line; Providers is where any of them is set up.
 */
export function ModelProviderStrip(props: { readonly environment: EnvironmentPresentation }) {
  const tx = useTx();
  const { environment } = props;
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
  const all = overviewProviders(providers, nowMs);
  const shown = all.filter((entry) => entry.signIn !== "off" && entry.signIn !== "not-installed");
  const hidden = all.length - shown.length;
  return (
    <div id="model-providers-strip" className="flex flex-col gap-2">
      {shown.length > 0 ? (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map(({ provider, signIn, usedPercent }) => (
            <li
              key={provider.instanceId}
              data-overview-provider={provider.instanceId}
              className="flex items-center gap-2.5 rounded-lg border border-border/70 bg-card px-3 py-2"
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
                    // Only a sign-in the person can fix stands out.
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
      ) : null}
      <p className="text-xs text-muted-foreground">
        {hidden > 0 ? `${tx("{count} more off or not installed.", { count: hidden })} ` : ""}
        <Link
          to="/settings/providers"
          search={true}
          className="font-medium text-primary hover:underline"
        >
          {tx("Manage providers")}
        </Link>
        {" · "}
        <Link
          to="/settings/model-usage"
          search={true}
          className="font-medium text-primary hover:underline"
        >
          {tx("Usage")}
        </Link>
      </p>
    </div>
  );
}
