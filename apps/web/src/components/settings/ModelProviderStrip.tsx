import { ProviderInstanceId } from "@specweave-studio/contracts";
import { readsUsageOnDemand } from "@specweave-studio/shared/providerUsageReading";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
} from "../../providerInstances";
import type { EnvironmentPresentation } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { overviewProviders, type OverviewProvider } from "./modelOverview.logic";
import { CardHint, ProviderUsageLine } from "./ProviderUsageLine";
import { useRelativeTimeTick } from "./settingsLayout";
import { useScopedSettings } from "./useScopedSettings";

const SIGN_IN_WORDS: Record<OverviewProvider["signIn"], string> = {
  "signed-in": "Signed in",
  "sign-in": "Sign in needed",
  "not-installed": "Not installed",
  off: "Off",
  ready: "Ready",
  unknown: "Sign-in not checked yet",
};

/**
 * The top of Models > Tracks (1709): each provider on this machine with its
 * sign-in and its usage reading (1804: room, a spent limit, a balance or why
 * none is reported), so the order below is set with the room each source has
 * in view. On-demand readers with nothing read yet are asked once per mount. Providers that are off fold into one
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
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  // Antigravity reads usage only when asked: ask once per provider per mount,
  // keyed so a re-render or a read that comes back empty never repeats it.
  const asked = useRef<Set<string> | null>(null);
  const environmentId = environment.environmentId;
  // Only a ready, signed-in reader can answer; a signed-out or failing one is asked by its own fix.
  const toAsk = shown
    .filter(
      (entry) =>
        entry.reading.kind === "not-read" &&
        entry.signIn !== "sign-in" &&
        entry.provider.status === "ready" &&
        readsUsageOnDemand(entry.provider),
    )
    .map((entry) => entry.provider.instanceId);
  const toAskKey = toAsk.join("\n");
  useEffect(() => {
    for (const instanceId of toAskKey === "" ? [] : toAskKey.split("\n")) {
      const key = `${environmentId}:${instanceId}`;
      const seen = (asked.current ??= new Set<string>());
      if (seen.has(key)) continue;
      seen.add(key);
      void refreshProviders({
        environmentId,
        input: { instanceId: ProviderInstanceId.make(instanceId), fresh: true },
      });
    }
  }, [environmentId, toAskKey, refreshProviders]);
  return (
    <div id="model-providers-strip" className="flex flex-col gap-2">
      {shown.length > 0 ? (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map(({ provider, signIn, reading, perToken }) => (
            <li
              key={provider.instanceId}
              data-overview-provider={provider.instanceId}
              className="flex flex-col gap-1 rounded-lg border border-border/70 bg-card px-3 py-2"
            >
              <span className="flex min-w-0 items-center gap-2.5">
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
                <CardHint label={nameOf(provider)}>
                  <span className="min-w-0 flex-1 truncate text-sm">{nameOf(provider)}</span>
                </CardHint>
                <CardHint
                  label={tx(SIGN_IN_WORDS[signIn])}
                  detail={
                    signIn === "ready"
                      ? tx("{name} does not report its sign-in", { name: nameOf(provider) })
                      : null
                  }
                >
                  <span
                    className={cn(
                      "max-w-[55%] shrink-0 truncate text-xs",
                      // Only a sign-in the person can fix stands out.
                      signIn === "sign-in" ? "text-warning-foreground" : "text-muted-foreground",
                    )}
                    data-sign-in={signIn}
                  >
                    {tx(SIGN_IN_WORDS[signIn])}
                  </span>
                </CardHint>
              </span>
              {/* "Sign in needed" says it all: a signed-out account has no usage to word. */}
              {signIn === "sign-in" ? null : (
                <span className="min-w-0 ps-6.5">
                  <ProviderUsageLine
                    reading={reading}
                    name={nameOf(provider)}
                    nowMs={nowMs}
                    perToken={perToken}
                  />
                </span>
              )}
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
