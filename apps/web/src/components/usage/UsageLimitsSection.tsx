import { AuthProvidersManageScope, type EnvironmentId } from "@specweave-studio/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import { useMachineNicknames } from "../../studio/machineNickname";
import { environmentPresentations } from "../../state/presentation";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { MachineLimitBlocks } from "../studio/shell/HostLimits";
import type { ProviderGroupSource } from "./subscriptions/providerGroups";
import { SubscriptionsView } from "./subscriptions/SubscriptionsView";
import { UsageLimitsPooled } from "./UsageLimitsPooled";
import { environmentsNeedingChatSetup } from "./usageChatSetup";
import { keepsProviderSource, providerKeyLabel, sortProviderKeys } from "./usageProviderFilter";
import { LIMITS_VIEW_KEY } from "./usageSheetStore";

// The usage page's limits section. It lives apart from UsageLimits so the
// composer's limit notices load without the pooled and subscription views.

type LimitsView = "machines" | "accounts" | "subscriptions";

function readLimitsView(): LimitsView {
  try {
    const saved = localStorage.getItem(LIMITS_VIEW_KEY);
    return saved === "accounts" || saved === "subscriptions" ? saved : "machines";
  } catch {
    return "machines";
  }
}

/**
 * Subscription quota across every connected environment's providers and hubs,
 * by machine (what each one is signed in to) or by account (each quota once,
 * pooled per provider). The page advances `now` on explicit refresh rather
 * than ticking: a live clock would repaint the page for no decision-changing gain.
 */
const ALL_DRIVERS: ReadonlySet<string> = new Set();

export function UsageLimitsSection({
  selectedEnvironmentIds,
  now,
  cursorPrompt,
  drivers = ALL_DRIVERS,
}: {
  /** Driver kinds the page's provider filter keeps; empty keeps every provider. */
  readonly drivers?: ReadonlySet<string>;
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly now: number;
  readonly cursorPrompt?: ReactNode;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const machines =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const selected = drivers.size === 0 ? machines : keepDrivers(machines, drivers);
  const nickname = useMachineNicknames();
  const needingSetup = environmentsNeedingChatSetup(selected).map((environment) => ({
    ...environment,
    label: nickname(environment.environmentId, environment.label),
  }));
  const [view, setView] = useState(readLimitsView);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ToggleGroup
          aria-label="Group limits"
          value={[view]}
          onValueChange={(next) => {
            const value = next[0];
            if (value !== "machines" && value !== "accounts" && value !== "subscriptions") return;
            setView(value);
            try {
              localStorage.setItem(LIMITS_VIEW_KEY, value);
            } catch {
              // A private window keeps the choice for this visit only.
            }
          }}
        >
          <Toggle value="machines">By machine</Toggle>
          <Toggle value="accounts">By account</Toggle>
          <Toggle value="subscriptions">Subscriptions</Toggle>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground" data-limits-view-caption="">
          {view === "machines"
            ? "Each machine runs its own sign-ins: what is signed in where, and what is left."
            : view === "accounts"
              ? "Each account counted once across every machine signed in to it, with burn and run-out estimates."
              : "Each subscription's resets, renewal and banked resets, and what each reset left unused."}
        </p>
      </div>
      <UsageChatSetupNotice environments={needingSetup} />
      {view === "machines" ? (
        <>
          <MachineLimitBlocks only={selectedEnvironmentIds} now={now} drivers={drivers} />
          {cursorPrompt}
        </>
      ) : view === "accounts" ? (
        <UsageLimitsPooled presentations={selected} now={now} cursorPrompt={cursorPrompt} />
      ) : (
        <SubscriptionsView
          presentations={selected}
          now={now}
          providerFilter={sortProviderKeys(drivers).map(providerKeyLabel)}
          drivers={drivers}
        />
      )}
    </div>
  );
}

/** The same machines with only the providers the filter keeps (by provider key, 1571). */
function keepDrivers<
  P extends {
    readonly serverConfig: { readonly providers: readonly ProviderGroupSource[] } | null;
  },
>(
  presentations: ReadonlyMap<EnvironmentId, P>,
  drivers: ReadonlySet<string>,
): ReadonlyMap<EnvironmentId, P> {
  return new Map(
    [...presentations].map(([id, presentation]) => [
      id,
      presentation.serverConfig === null
        ? presentation
        : {
            ...presentation,
            serverConfig: {
              ...presentation.serverConfig,
              providers: presentation.serverConfig.providers.filter((provider) =>
                keepsProviderSource(drivers, provider),
              ),
            },
          },
    ]),
  );
}

/**
 * Quota is read without proving an agent can chat, so the page says so, and
 * offers setup only on machines with no ready, signed-in chat provider. When
 * every machine is ready the caveat stays as a quiet line, without chips.
 */
export function UsageChatSetupNotice({
  environments,
}: {
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
}) {
  if (environments.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        Quota reports do not confirm that an agent is ready to chat.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/60 p-3">
      <p className="text-sm text-muted-foreground">
        Quota reports do not confirm that an agent is ready to chat.{" "}
        {environments.length === 1
          ? "This machine has no ready, signed-in chat provider yet:"
          : "These machines have no ready, signed-in chat provider yet:"}
      </p>
      <div className="flex flex-wrap gap-2">
        {environments.map((environment) => (
          <UsageAgentSetupButton
            key={environment.environmentId}
            environmentId={environment.environmentId}
            environmentLabel={environment.label}
          />
        ))}
      </div>
    </div>
  );
}

/** Setup is always scoped to the machine whose usage is being viewed. */
function UsageAgentSetupButton({
  environmentId,
  environmentLabel,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const navigate = useNavigate();
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  if (!canManageProviders) return null;
  return (
    <Button
      size="xs"
      variant="outline"
      aria-label={`Set up chat providers on ${environmentLabel}`}
      onClick={() => {
        if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
        void navigate({
          to: "/settings/providers",
          search: { environmentId },
          hash: "providers",
        });
      }}
    >
      Set up on {environmentLabel}
    </Button>
  );
}
