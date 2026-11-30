import { keepsProviderSource, providerKeyLabel, sortProviderKeys } from "./usageProviderFilter";
import type { ProviderGroupSource } from "./subscriptions/providerGroups";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderConsumeResetCreditOutcome,
  ProviderConsumeResetCreditInput,
  ServerProvider,
  ServerProviderResetCredits,
  ServerProviderUsageWindow,
  UsageProviderKind,
} from "@specweave-studio/contracts";
import { useAtomValue } from "@effect/atom-react";
import { blockingWindow, isLiveWindow, windowTitle } from "@specweave-studio/shared/usageWindows";
import { useNavigate } from "@tanstack/react-router";
import {
  elapsedShare,
  formatDuration,
  formatResetsIn,
  type LimitPace,
  paceOf,
  remainingPercent,
} from "@specweave-studio/shared/usageLimits";
import { GaugeIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useMachineNicknames } from "../../studio/machineNickname";
import { blockedLabel, usageToneTextClassOfUsed } from "../../studio/usageIndicatorModel";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { MachineLimitBlocks } from "../studio/shell/HostLimits";
import { UsageLimitsPooled } from "./UsageLimitsPooled";
import { SubscriptionsView } from "./subscriptions/SubscriptionsView";
import { environmentsNeedingChatSetup } from "./usageChatSetup";
import { PROVIDER_PRESENTATION } from "./usageProviders";
import { LIMITS_VIEW_KEY } from "./usageSheetStore";

const PACE: Record<LimitPace, { readonly label: string; readonly icon: typeof GaugeIcon }> = {
  ahead: { label: "Ahead of pace: spending faster than the window elapses", icon: TrendingUpIcon },
  on: { label: "On pace with the window", icon: GaugeIcon },
  under: { label: "Under pace: headroom left for the rest of the window", icon: TrendingDownIcon },
};

/** The series colour the cost chart uses for this driver, so the two views read as one. */
export function barColor(driver: ServerProvider["driver"]): string {
  const kind: UsageProviderKind | undefined =
    driver === "codex" ? "codex" : driver === "claudeAgent" ? "claude" : undefined;
  return kind ? PROVIDER_PRESENTATION[kind].color : "var(--foreground)";
}

/** Pace as a glyph with the words on hover. */
export function PaceIcon({ pace }: { readonly pace: LimitPace }) {
  const Icon = PACE[pace].icon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label={PACE[pace].label}
            className="inline-flex text-muted-foreground"
          />
        }
      >
        <Icon className="size-3.5" aria-hidden />
      </TooltipTrigger>
      <TooltipPopup side="top">{PACE[pace].label}</TooltipPopup>
    </Tooltip>
  );
}

/**
 * One window as a full-width bar from the moment it opened to its reset.
 * The fill is the share of quota spent; the hairline is how far into the
 * window the clock is, which is also where even spending would have put the
 * fill. Hover for the exact figures and reset time.
 */
function WindowBar({
  color,
  window,
  now,
}: {
  readonly color: string;
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const remaining = remainingPercent(window);
  const elapsed = elapsedShare(window, now);
  // The fill is quota left, so the even-spending mark is the time left.
  const timeLeft = elapsed === null ? null : Math.round((1 - elapsed) * 100);
  const resetsIn = formatResetsIn(window, now);
  const resetsAt = window.resetsAt
    ? formatUpcomingTimestamp(window.resetsAt, timestampFormat, now)
    : null;
  const summary = `${windowTitle(window)}: ${remaining}% left${
    timeLeft === null ? "" : `, ${timeLeft}% of the window left`
  }${resetsIn ? `, ${resetsIn}` : ""}`;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            role="img"
            aria-label={summary}
            tabIndex={0}
            className="relative h-6 cursor-default rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          />
        }
      >
        <div className="absolute inset-x-0 inset-y-1.5 rounded-full bg-muted" />
        {remaining > 0 ? (
          <div
            className="absolute inset-y-1.5 left-0 rounded-full"
            style={{ width: `${remaining}%`, backgroundColor: color }}
          />
        ) : null}
        {timeLeft !== null ? (
          <span
            aria-hidden
            className="absolute inset-y-0.5 w-px -translate-x-1/2 bg-foreground/60"
            style={{ left: `${timeLeft}%` }}
          />
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="top">
        <div className="flex flex-col gap-0.5">
          <span className="text-foreground">
            {remaining}% left{timeLeft !== null ? ` · ${timeLeft}% of the window left` : ""}
          </span>
          {timeLeft !== null ? (
            <span className="text-muted-foreground">The line is where even spending would be.</span>
          ) : null}
          {resetsAt ? (
            <span className="text-muted-foreground">
              Resets {resetsAt}
              {resetsIn ? ` · ${resetsIn}` : ""}
            </span>
          ) : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

/**
 * One account's windows as rows: label and percent, bar, pace and countdown.
 * Compact rows fit the composer panel with narrower columns.
 */
export function LimitWindows({
  driver,
  windows,
  now,
  compact = false,
}: {
  readonly driver: ServerProvider["driver"];
  readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  readonly now: number;
  readonly compact?: boolean;
}) {
  const color = barColor(driver);
  return (
    <div
      className={
        compact
          ? "grid grid-cols-[minmax(0,9rem)_minmax(3rem,1fr)_auto] gap-x-3 gap-y-0.5"
          : "grid grid-cols-[11rem_minmax(0,1fr)_7rem] gap-x-4 gap-y-1"
      }
    >
      {windows.map((window) => {
        const pace = paceOf(window, now);
        const resetsIn = formatResetsIn(window, now);
        const blocker = blockingWindow(
          window,
          windows.filter((other) => isLiveWindow(other, now)),
          now,
        );
        if (blocker) {
          const at = blocker.resetsAt === undefined ? NaN : Date.parse(blocker.resetsAt);
          return (
            <Fragment key={window.id}>
              <span className="flex min-w-0 items-center gap-2 text-xs opacity-60">
                <span className="truncate text-muted-foreground">{windowTitle(window)}</span>
              </span>
              <div className="opacity-40">
                <WindowBar color={color} window={window} now={now} />
              </div>
              <span className="truncate text-xs text-muted-foreground">
                {blockedLabel(
                  { label: windowTitle(blocker), resetsAt: Number.isFinite(at) ? at : null },
                  now,
                )}
              </span>
            </Fragment>
          );
        }
        return (
          <Fragment key={window.id}>
            <span className="flex min-w-0 items-center gap-2 text-xs">
              <span className="truncate text-muted-foreground">{windowTitle(window)}</span>
              <span
                className={`ms-auto shrink-0 font-medium tabular-nums ${usageToneTextClassOfUsed(window.usedPercent)}`}
              >
                {window.usedPercent >= 100 ? "Limit reached" : `${remainingPercent(window)}% left`}
              </span>
            </span>
            <WindowBar color={color} window={window} now={now} />
            <span className="flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
              {pace ? <PaceIcon pace={pace} /> : null}
              <span className="ms-auto shrink-0">{resetsIn ?? ""}</span>
            </span>
          </Fragment>
        );
      })}
    </div>
  );
}

const OUTCOME_TEXT: Record<ProviderConsumeResetCreditOutcome, string> = {
  reset: "Reset applied. Your windows have cleared.",
  nothingToReset: "Nothing to reset right now.",
  noCredit: "No reset credit left.",
  alreadyRedeemed: "That credit was already redeemed.",
};

/** Everything a redeem needs: where to send it and what to say afterwards. */
export function useResetCredit(
  environmentId: EnvironmentId,
  input: ProviderConsumeResetCreditInput,
) {
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const consume = useAtomCommand(serverEnvironment.consumeResetCredit, { reportFailure: false });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ProviderConsumeResetCreditOutcome | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  const redeem = async () => {
    setConfirming(false);
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
    setBusy(true);
    setStatus(null);
    setOutcome(null);
    setWarning(null);
    const result = await consume({ environmentId, input });
    setBusy(false);
    if (result._tag === "Success") {
      setOutcome(result.value.outcome);
      setWarning(result.value.warning ?? null);
      setStatus(result.value.warning ?? OUTCOME_TEXT[result.value.outcome]);
      return;
    }
    setStatus(
      "error" in result.cause && result.cause.error instanceof Error
        ? result.cause.error.message
        : "Could not use the reset credit.",
    );
  };

  return { canManageProviders, confirming, setConfirming, busy, status, outcome, warning, redeem };
}

/**
 * The confirm for a redeem. Redeeming spends a credit the provider granted the
 * user, so it never fires on a bare click. Mount it outside any popover that
 * holds the button: dialogs stack under popovers, and closing the popover
 * would unmount a dialog rendered inside it.
 */
export function ResetCreditDialog({
  open,
  onOpenChange,
  onConfirm,
  disabled = false,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
  readonly disabled?: boolean;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>Use a reset credit?</AlertDialogTitle>
          <AlertDialogDescription>
            This redeems one credit on your account and clears the current rate-limit windows. It
            cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
          <Button disabled={disabled} onClick={onConfirm}>
            Use credit
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** `2 reset credits banked · next expires in 27d 23h`, or the short form for a popover. */
export function resetCreditsSummary(
  credits: ServerProviderResetCredits,
  now: number,
  compact = false,
): string {
  const expiresIn = credits.nextExpiresAt
    ? formatDuration(Date.parse(credits.nextExpiresAt) - now)
    : null;
  if (credits.availableCount === 0) return "No reset credits banked";
  if (compact)
    return `${credits.availableCount} banked${expiresIn ? ` · expires in ${expiresIn}` : ""}`;
  return `${credits.availableCount} ${credits.availableCount === 1 ? "reset credit" : "reset credits"} banked${
    expiresIn ? ` · next expires in ${expiresIn}` : ""
  }`;
}

/** Banked reset credits with the redeem button and its confirm, self-contained. */
export function ResetCredits({
  environmentId,
  input,
  credits,
  now,
  banner,
}: {
  readonly environmentId: EnvironmentId;
  readonly input: ProviderConsumeResetCreditInput;
  readonly credits: ServerProviderResetCredits;
  readonly now: number;
  readonly banner?: { label: string; message: string | null };
}) {
  const { canManageProviders, confirming, setConfirming, busy, status, redeem } = useResetCredit(
    environmentId,
    input,
  );
  const [confirmedTarget, setConfirmedTarget] = useState<string | null>(null);
  const targetKey = JSON.stringify([environmentId, input, credits.nextCreditId]);
  const showCredit = credits.availableCount > 0 && (!banner || banner.message !== null);
  if (!showCredit && status === null && !busy) return null;
  return (
    <div
      role={banner ? "status" : undefined}
      className={
        banner
          ? "flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-warning/8 p-3 text-xs"
          : "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
      }
    >
      {banner ? <span className="font-medium">{banner.label}</span> : null}
      {(!banner || banner.message) && (
        <span className="tabular-nums">
          {banner ? banner.message : resetCreditsSummary(credits, now)}
        </span>
      )}
      {showCredit ? (
        <Button
          size="xs"
          variant="outline"
          disabled={busy || !canManageProviders}
          onClick={() => {
            if (readEnvironmentScope(environmentId, AuthProvidersManageScope)) {
              setConfirmedTarget(targetKey);
              setConfirming(true);
            }
          }}
        >
          {busy ? "Using…" : "Use reset"}
        </Button>
      ) : null}
      {status ? <span className="text-foreground">{status}</span> : null}
      <ResetCreditDialog
        open={confirming && showCredit && confirmedTarget === targetKey}
        onOpenChange={setConfirming}
        onConfirm={() => void redeem()}
        disabled={!canManageProviders}
      />
    </div>
  );
}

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
