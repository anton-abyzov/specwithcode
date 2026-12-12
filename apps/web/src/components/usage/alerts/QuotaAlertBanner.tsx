import {
  type EnvironmentId,
  type ModelSelection,
  type QuotaBoost,
  type ServerProvider,
  savedProviderDisplayName,
} from "@specweave-studio/contracts";
import {
  type AccountIdentity,
  accountIdentity,
  ownAccountName,
} from "@specweave-studio/shared/accountIdentity";
import { tierModelFor } from "@specweave-studio/shared/modelTiers";
import {
  isGeminiSpendProvider,
  isPaidModelOn,
  isUnknownBillingAgent,
} from "@specweave-studio/shared/providerFallback";
import {
  type QuotaAlert,
  type QuotaAlertEarlyReset,
  type QuotaAlertExpectedReset,
  describeQuotaAlert,
  driftedQuotaAlertPeriods,
  dropSupersededSpentAlerts,
  groupQuotaAlertsBySubscription,
  mergeSameAccountAlerts,
  quotaAlertAccountKey,
  quotaAlertAccountKeys,
  quotaAlertDismissals,
  quotaAlertId,
  quotaAlertSubject,
  quotaAlerts,
  trackAccountPriorities,
  visibleQuotaAlerts,
} from "@specweave-studio/shared/quotaAlerts";
import { liveQuotaBoosts, quotaBoostEnd } from "@specweave-studio/shared/quotaBoost";
import { type LimitAccount, collectLimitAccounts } from "@specweave-studio/shared/usageLimits";
import { windowTitle } from "@specweave-studio/shared/usageWindows";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { TimerIcon, XIcon, ZapIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Tip } from "../../studio/shell/Tip";

import {
  usePrimarySettings,
  usePrimarySettingsAvailable,
  useUpdatePrimarySettings,
} from "../../../hooks/useSettings";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { environmentPresentations } from "../../../state/presentation";
import { useMachineNicknames } from "../../../studio/machineNickname";
import {
  alertingAnnouncements,
  announcementDriver,
  useResetAnnouncements,
} from "../subscriptions/resetAnnouncementsState";
import { providerDisplayLabel } from "../subscriptions/providerGroups";
import { subscriptionRows } from "../subscriptions/subscriptionRows";
import { useUsageResetLedger } from "../subscriptions/usageResetLedgerState";
import { replacesBankedNotice, resetExpiryNotices, resetExpiryAccounts } from "./resetExpiry";
import { notifyQuotaAlert, quotaAlertNotified } from "./quotaAlertNotifications";

const MINUTE = 60_000;
/** The ledger only changes when a window resets, so it is re-read this often. */
const LEDGER_REFRESH_MS = 5 * MINUTE;
/** A confirmed announcement is news for this long. */
const ANNOUNCEMENT_NEWS_MS = 48 * 60 * MINUTE;
/** The banner shows this many subscriptions, one card each, and counts the rest. */
const SHOWN = 3;
const LIMITS_VIEW_KEY = "specwithcode:usage-limits-view";

/**
 * "Codex Pro": the provider and plan; the alert sentence adds the machine. A plan that
 * already names the provider ("Claude Ultra Subscription") is not prefixed again,
 * "subscription" and "account" say nothing in a sentence about one, and a plan made only
 * of words the provider name holds ("Grok account" under "Grok Build") is no plan at all.
 */
export function planLabel(provider: string, plan: string | undefined): string {
  const named = (plan ?? "").trim().replace(/\s+(subscription|account)$/i, "");
  if (named === "" || /^(subscription|account)$/i.test(named)) return provider;
  if (named.toLowerCase().startsWith(provider.toLowerCase())) return named;
  const own = new Set(provider.toLowerCase().split(/\s+/));
  if (
    named
      .toLowerCase()
      .split(/\s+/)
      .every((word) => own.has(word))
  ) {
    return provider;
  }
  // "Claude Agent" on "Claude Ultra" is "Claude Ultra", not "Claude Agent Claude Ultra".
  const head = (text: string) => text.toLowerCase().split(/\s+/)[0];
  return head(named) === head(provider) ? named : `${provider} ${named}`;
}

/** The agent an alert's account runs on: a registry account reads as its agent, never "ACP Registry" (1571). */
function alertAgent(account: LimitAccount | undefined, alert: QuotaAlert): string {
  return providerDisplayLabel(account ?? { driver: alert.driver as LimitAccount["driver"] });
}

/**
 * The provider an account belongs to whatever driver read it: "claude" for Claude and
 * Claude Agent. A label's own qualifier keeps two providers apart: "Grok Build (Cursor
 * account)" is "grok (cursor account)", never the Grok Build subscription.
 */
export function alertFamily(account: LimitAccount | undefined, alert: QuotaAlert): string {
  const label = alertAgent(account, alert).toLowerCase();
  const head = label.split(/\s+/)[0] ?? String(alert.driver);
  const qualifier = /\(([^)]*)\)/.exec(label)?.[1]?.trim();
  return qualifier ? `${head} (${qualifier})` : head;
}

/**
 * "Claude Ultra": the agent and plan. The person's own name for the instance is part of
 * the account's identity ("Work · an••••ov@gmail.com"), not of the plan, so "Claude Work"
 * on Claude Ultra no longer reads "Claude Work Claude Ultra".
 */
export function alertLabel(account: LimitAccount | undefined, alert: QuotaAlert): string {
  return planLabel(
    alertAgent(account, alert),
    account?.limits.planLabel?.trim() || account?.plan?.trim(),
  );
}

/**
 * Which account the line means, masked (1713): the person's name for it, the email, the
 * login, the credential's short id, or the machine. Never the full address in text.
 */
export function alertIdentity(
  account: LimitAccount | undefined,
  alert: QuotaAlert,
): AccountIdentity {
  const agent = alertAgent(account, alert);
  const own = ownAccountName(
    account?.displayName == null
      ? null
      : (savedProviderDisplayName(String(account.driver), account.displayName) ?? null),
    agent,
  );
  // A name the plan already says ("Enterprise" on GitHub Copilot Enterprise) adds nothing.
  const plan = new Set(alertLabel(account, alert).toLowerCase().split(/\s+/));
  const name =
    own !== null &&
    own
      .toLowerCase()
      .split(/\s+/)
      .every((word) => plan.has(word))
      ? null
      : own;
  return accountIdentity({
    name: name?.includes("@") ? account?.displayName : name,
    maskNumber: account?.maskNumber,
    email: account?.email ?? null,
    login: account?.login ?? null,
    credentialFingerprint: account?.limits.credentialFingerprint ?? null,
    machines: alert.machines,
  });
}

export function identityTip(identity: AccountIdentity, machines: readonly string[]): string | null {
  const who = identity.text;
  if (who === null) return null;
  return machines.length > 0 && identity.kind !== "machine"
    ? `${who}, signed in on ${machines.join(", ")}`
    : who;
}

const KIND_TITLE: Record<string, string> = {
  monthly: "Monthly",
  weekly: "Weekly",
  session: "Session",
};

/** The reset window as the account names it now, else by its kind. */
function earlyWindowTitle(
  account: LimitAccount | undefined,
  period: { readonly windowId: string; readonly windowKind: string },
): string {
  const live = account?.limits.windows.find((window) => window.id === period.windowId);
  return live ? windowTitle(live) : (KIND_TITLE[period.windowKind] ?? "Limit");
}

/** A project the boost can cover: its name, and its id on every machine that has it. */
export interface QuotaBoostProject {
  readonly name: string;
  readonly ids: readonly string[];
  /** The model saved on the project row, for pinned-band ranking (1653). */
  readonly modelSelection?: ModelSelection | null;
}

/** "6:40 AM", with the weekday when that is not today. */
function untilLabel(until: number, now: number): string {
  const at = new Date(until);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === new Date(now).toDateString()
    ? time
    : `${at.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

/** How long a started boost may take to show before focus stops waiting for it. */
const REFOCUS_WAIT_MS = 5_000;

const LINK =
  "rounded-sm text-xs font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Which projects a boost covers: all of them, or the ones ticked. */
function BoostProjects({
  projects,
  onStart,
  onCancel,
}: {
  readonly projects: readonly QuotaBoostProject[];
  readonly onStart: (projectIds: readonly string[]) => void;
  readonly onCancel: () => void;
}) {
  const [all, setAll] = useState(true);
  // By position: two projects may share a name.
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const ids = projects.flatMap((project, index) => (picked.has(index) ? project.ids : []));
  return (
    <fieldset className="ml-5.5 flex flex-col gap-1.5" data-quota-boost-projects="">
      <legend className="mb-1 text-muted-foreground">New worker threads in</legend>
      <label className="flex items-center gap-1.5">
        <input
          type="checkbox"
          // Opened from the banner's button, which this replaces: focus follows it here.
          // oxlint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          checked={all}
          onChange={(event) => setAll(event.target.checked)}
        />
        Every project
      </label>
      {all ? null : (
        <ul className="flex max-h-36 flex-col gap-1 overflow-y-auto">
          {projects.map((project, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the list is fixed while open
            <li key={index}>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={picked.has(index)}
                  onChange={(event) => {
                    const next = new Set(picked);
                    if (event.target.checked) next.add(index);
                    else next.delete(index);
                    setPicked(next);
                  }}
                />
                <span className="truncate">{project.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          className={LINK}
          disabled={!all && ids.length === 0}
          onClick={() => onStart(all ? [] : ids)}
        >
          Start
        </button>
        <button type="button" className={`${LINK} text-muted-foreground`} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </fieldset>
  );
}

/**
 * One line: the subject (plan, account, machines) then what happened. The account is its
 * own span that breaks anywhere, so a long address wraps in a narrow sidebar instead of
 * pushing the banner wide, and it carries the tooltip.
 */
function AlertLine({
  alert,
  label,
  identity,
  now,
}: {
  readonly alert: QuotaAlert;
  readonly label: string;
  readonly identity: AccountIdentity | null;
  readonly now: number;
}) {
  // "9 h" and "4 days" stay on one line in a narrow sidebar.
  const keepUnits = (text: string) => text.replace(/(\d+) (h|min|days)\b/g, "$1\u00a0$2");
  const sentence = describeQuotaAlert(alert, label, now, identity);
  const tip = identity === null ? null : identityTip(identity, alert.machines);
  if (identity?.text == null || tip === null) return <>{keepUnits(sentence)}</>;
  const subject = quotaAlertSubject(
    alert.kind === "expectedReset" ? { machines: [] } : alert,
    label,
    identity,
  );
  const lead = `${label} · `;
  if (!sentence.startsWith(subject) || !subject.startsWith(lead)) {
    return <>{keepUnits(sentence)}</>;
  }
  // An address breaks only at its "@" or after the person's name, never inside the mask.
  const text = identity.text;
  const at = text.lastIndexOf("@");
  const nameEnd = at > 0 ? text.lastIndexOf(" · ", at) : -1;
  const localStart = nameEnd >= 0 ? nameEnd + 3 : 0;
  const account = (
    <span
      className="rounded-sm font-medium [overflow-wrap:anywhere] outline-none focus-visible:ring-2 focus-visible:ring-ring"
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focus opens the account's tooltip
      tabIndex={0}
      data-quota-alert-account={identity.kind}
    >
      {at > 0 ? (
        <>
          {text.slice(0, localStart)}
          <span className="whitespace-nowrap">{text.slice(localStart, at)}</span>
          <wbr />
          {text.slice(at)}
        </>
      ) : (
        text
      )}
    </span>
  );
  return (
    <>
      {label} · {/* Without a window (a server render) there is nothing to hover. */}
      {typeof window === "undefined" ? (
        account
      ) : (
        <Tip label={tip} side="bottom">
          {account}
        </Tip>
      )}
      {keepUnits(sentence.slice(lead.length + text.length))}
    </>
  );
}

/**
 * Quota about to be lost, above the project list, one card per subscription
 * (1755): the soonest loss first, the way to use it (new worker threads start
 * on that subscription until it resets), a way to the Subscriptions view, and
 * a dismissal of that subscription's lines that holds until its state changes
 * (a new period, a moved reset or a new kind of line). A running boost is
 * named with its end and "End now". Renders nothing when there is nothing to say.
 */
export function QuotaAlertBanner({
  alerts,
  labelOf,
  identityOf,
  subscriptionOf,
  now,
  onOpen,
  onDismiss,
  boosts = [],
  projects = [],
  canBoost,
  onBoost,
  onEndBoost,
}: {
  readonly alerts: readonly QuotaAlert[];
  readonly labelOf: (alert: QuotaAlert) => string;
  /** Which account each line means, masked; absent, a line names the plan only. */
  readonly identityOf?: (alert: QuotaAlert) => AccountIdentity | null;
  /** Which subscription a line is about; absent or null, its account key decides. */
  readonly subscriptionOf?: (alert: QuotaAlert) => string | null;
  readonly now: number;
  readonly onOpen: () => void;
  readonly onDismiss: (alerts: readonly QuotaAlert[]) => void;
  /** Running boosts, the one ending first leading. */
  readonly boosts?: ReadonlyArray<Pick<QuotaBoost, "accountKey" | "label" | "until">>;
  readonly projects?: readonly QuotaBoostProject[];
  /** Whether this alert's subscription can take new worker threads from here. */
  readonly canBoost?: (alert: QuotaAlert) => boolean;
  readonly onBoost?: (alert: QuotaAlert, projectIds: readonly string[]) => void;
  readonly onEndBoost?: (accountKey: string) => void;
}) {
  const [picking, setPicking] = useState<string | null>(null);
  // Closing the picker puts focus back on the button that opened it. After Start that
  // button gives way to the new boost's "End now", which takes the focus once it is there.
  const actions = useRef<HTMLDivElement>(null);
  const refocus = useRef<{
    readonly started: readonly string[] | null;
    readonly at: number;
  } | null>(null);
  useEffect(() => {
    const wanted = refocus.current;
    if (picking !== null || wanted === null) return;
    const root = actions.current;
    const start = root?.querySelector<HTMLElement>("[data-quota-boost-start]");
    if (wanted.started === null) {
      refocus.current = null;
      start?.focus();
      return;
    }
    // The start may never land (refused, or ended at once), and the person may have moved
    // on: the wait ends after a few seconds or as soon as focus is somewhere else.
    const active = document.activeElement;
    const elsewhere = active !== null && active !== document.body && active !== start;
    if (elsewhere || Date.now() - wanted.at > REFOCUS_WAIT_MS) {
      refocus.current = null;
      return;
    }
    const end = [...(root?.querySelectorAll<HTMLElement>("[data-quota-boost-end]") ?? [])].find(
      (button) => wanted.started?.includes(button.dataset.quotaBoostEnd ?? "") === true,
    );
    if (end !== undefined) {
      refocus.current = null;
      end.focus();
    } else if (active === document.body) {
      start?.focus();
    }
  });
  const close = (started: readonly string[] | null) => {
    refocus.current = { started, at: Date.now() };
    setPicking(null);
  };
  if (alerts.length === 0 && boosts.length === 0) return null;
  const groups = groupQuotaAlertsBySubscription(alerts, subscriptionOf ?? (() => null));
  const shown = groups.slice(0, SHOWN);
  const more = groups.length - shown.length;
  // The soonest loss a boost can still use, one per banner: one already running needs no second start.
  const boostable =
    onBoost === undefined
      ? undefined
      : shown
          .flatMap((group) => group.alerts)
          .find(
            (alert) =>
              canBoost?.(alert) === true &&
              !boosts.some((boost) => quotaAlertAccountKeys(alert).includes(boost.accountKey)),
          );
  const card =
    "flex flex-col gap-1.5 rounded-lg border border-warning/40 bg-warning/8 p-2.5 text-xs";
  return (
    <div
      ref={actions}
      className="mx-2 mb-2 flex flex-col gap-1.5"
      role="status"
      aria-label="Subscription limits"
      data-quota-alert-banner=""
    >
      {boosts.length > 0 ? (
        <div className={card}>
          {boosts.map((boost) => (
            <div key={boost.accountKey} className="flex items-start gap-2" data-quota-boost="">
              <ZapIcon className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" aria-hidden />
              <span className="min-w-0 flex-1 text-foreground">
                New worker threads use {boost.label} until {untilLabel(boost.until, now)}
              </span>
              {onEndBoost ? (
                <button
                  type="button"
                  className={LINK}
                  data-quota-boost-end={boost.accountKey}
                  onClick={() => onEndBoost(boost.accountKey)}
                >
                  End now
                </button>
              ) : null}
            </div>
          ))}
          {shown.length === 0 ? (
            <div className="flex flex-wrap gap-x-3 gap-y-1 pl-5.5">
              <button type="button" className={LINK} onClick={onOpen}>
                See subscriptions
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {shown.map((group) => {
        const lead = group.alerts[0]!;
        const subject = quotaAlertSubject({ machines: [] }, labelOf(lead), identityOf?.(lead));
        const boostHere =
          boostable !== undefined && group.alerts.includes(boostable) ? boostable : undefined;
        return (
          <section
            key={group.key}
            className={card}
            aria-label={subject}
            data-quota-alert-subscription={group.key}
          >
            <div className="flex items-start gap-2">
              <TimerIcon className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" aria-hidden />
              <ul className="flex min-w-0 flex-1 flex-col gap-1">
                {group.alerts.map((alert) => (
                  <li
                    key={quotaAlertId(alert)}
                    className="text-foreground"
                    data-quota-alert={alert.kind}
                  >
                    <AlertLine
                      alert={alert}
                      label={labelOf(alert)}
                      identity={identityOf?.(alert) ?? null}
                      now={now}
                    />
                    {alert.sourceUrl !== undefined ? (
                      <>
                        {" "}
                        <a
                          className="underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          href={alert.sourceUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          Source
                        </a>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="-m-1.5 shrink-0 rounded-sm p-1.5 text-muted-foreground outline-none hover:bg-warning/16 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Hide ${subject} until it changes`}
                title="Hide until this subscription changes"
                data-quota-alert-dismiss=""
                // This subscription's lines only. Each comes back with its next period, a
                // moved reset or a new kind of line, so nothing is hidden for good.
                onClick={() => onDismiss(group.alerts)}
              >
                <XIcon className="size-3.5" aria-hidden />
              </button>
            </div>
            {boostHere !== undefined && picking === quotaAlertId(boostHere) ? (
              <BoostProjects
                projects={projects}
                onStart={(projectIds) => {
                  // The boost may start on a folded reading's account: any of them ends it.
                  close(quotaAlertAccountKeys(boostHere));
                  onBoost?.(boostHere, projectIds);
                }}
                onCancel={() => close(null)}
              />
            ) : (
              <div className="flex flex-wrap gap-x-3 gap-y-1 pl-5.5">
                {boostHere !== undefined ? (
                  <button
                    type="button"
                    className={LINK}
                    data-quota-boost-start=""
                    title={`New worker threads start on ${quotaAlertSubject(
                      { machines: [] },
                      labelOf(boostHere),
                      identityOf?.(boostHere),
                    )} until ${untilLabel(
                      boostHere.kind === "expectedReset"
                        ? (boostHere.expectedUntil ?? boostHere.periodEnd)
                        : (boostHere.windowResetsAt ?? boostHere.periodEnd),
                      now,
                    )}. Open threads and the coordinator keep their model.`}
                    onClick={() => setPicking(quotaAlertId(boostHere))}
                  >
                    Use it for new worker threads until it resets
                  </button>
                ) : null}
                <button type="button" className={LINK} onClick={onOpen}>
                  See subscriptions
                </button>
              </div>
            )}
          </section>
        );
      })}
      {more > 0 ? (
        <button
          type="button"
          className={`${LINK} self-start px-2.5 text-muted-foreground`}
          onClick={onOpen}
          data-quota-alert-more=""
        >
          and {more} more {more === 1 ? "subscription" : "subscriptions"}
        </button>
      ) : null}
    </div>
  );
}

/** The live banner: reads every connected machine's accounts and the reset ledger. */
export function QuotaAlerts({
  onOpen,
  projects,
}: {
  readonly onOpen?: () => void;
  readonly projects?: readonly QuotaBoostProject[];
}) {
  const enabled = usePrimarySettings((settings) => settings.quotaAlertsEnabled);
  // Dismissals and the switch live in primary settings. The hosted app has none, so a
  // banner there could be neither dismissed nor turned off.
  const available = usePrimarySettingsAvailable();
  // With the warnings off a running boost still shows and still ends: it is a choice the
  // person made, not a warning.
  return available ? (
    <LiveQuotaAlerts onOpen={onOpen} projects={projects} warn={enabled !== false} />
  ) : null;
}

function LiveQuotaAlerts({
  onOpen,
  projects,
  warn,
}: {
  readonly onOpen?: (() => void) | undefined;
  readonly projects?: readonly QuotaBoostProject[] | undefined;
  readonly warn: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, []);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const nickname = useMachineNicknames();
  const navigate = useNavigate();
  const renewalDays = usePrimarySettings((settings) => settings.subscriptionRenewalDays);
  const dismissed = usePrimarySettings((settings) => settings.quotaAlertDismissals);
  const savedBoosts = usePrimarySettings((settings) => settings.quotaBoosts);
  const modelTiers = usePrimarySettings((settings) => settings.modelTiers);
  const modelLanes = usePrimarySettings((settings) => settings.modelLanes);
  const adversarialReview = usePrimarySettings((settings) => settings.adversarialReview);
  const defaultModelProviders = usePrimarySettings((settings) => settings.defaultModelProviders);
  const threadModelMode = usePrimarySettings((settings) => settings.threadModelMode);
  const defaultModelSelection = usePrimarySettings((settings) => settings.defaultModelSelection);
  const projectOverrides = usePrimarySettings((settings) => settings.projectSettingsOverrides);
  const subscriptionTargets = usePrimarySettings((settings) => settings.subscriptionTargets);
  const updateSettings = useUpdatePrimarySettings();
  const here = usePrimaryEnvironmentId();
  const connectedKey = [...presentations]
    .filter(
      ([, presentation]) =>
        presentation.connection === undefined || presentation.connection.phase === "connected",
    )
    .map(([environmentId]) => environmentId)
    .sort()
    .join("\n");
  const connected = useMemo(
    () => (connectedKey === "" ? [] : (connectedKey.split("\n") as EnvironmentId[])),
    [connectedKey],
  );
  const ledger = useUsageResetLedger(connected, Math.floor(now / LEDGER_REFRESH_MS));

  const accounts = collectLimitAccounts(presentations, { machineName: nickname });
  const byKey = new Map<string, LimitAccount>();
  for (const account of accounts) {
    const key = quotaAlertAccountKey(account.driver, account.email, account.limits);
    if (key === null) continue;
    // Two instances on one subscription are one account: a reading that is online names it
    // over an offline one, and it is held on the machines of both.
    const first = byKey.get(key);
    if (first === undefined) {
      byKey.set(key, account);
      continue;
    }
    const newer = Date.parse(account.limits.checkedAt) > Date.parse(first.limits.checkedAt);
    const base =
      (first.offline && !account.offline) || (first.offline === account.offline && newer)
        ? account
        : first;
    byKey.set(key, {
      ...base,
      environments: [...first.environments, ...account.environments].filter(
        (environment, index, all) =>
          all.findIndex((other) => other.environmentId === environment.environmentId) === index,
      ),
    });
  }
  const periods = ledger?.periods ?? [];
  const early: QuotaAlertEarlyReset[] = periods.flatMap((period) =>
    period.cause === "early" && period.modelScope === undefined
      ? [
          {
            accountKey: period.accountKey,
            driver: period.driver,
            windowId: period.windowId,
            windowTitle: earlyWindowTitle(byKey.get(period.accountKey), period),
            endedAt: Date.parse(period.endedAt),
          },
        ]
      : [],
  );
  // A row with no account key goes by its subscription (Copilot), as `quotaAlertAccountKey`
  // names it; a provider that keeps running past a spent account-wide window says so.
  // Two instances signed in to one subscription (Copilot and Copilot Enterprise on one
  // login) are one row, on the machines of both.
  const rows = Array.from(
    subscriptionRows(accounts, periods, renewalDays ?? {}, now)
      .map((row) => ({
        ...row,
        accountKey: row.accountKey ?? row.renewalKey,
        stillRuns: !row.atLimit,
      }))
      .reduce((merged, row) => {
        const key = row.accountKey ?? row.key;
        const first = merged.get(key);
        // An online reading speaks over an offline one, which raises nothing, and of two in
        // the same state the newer one: an older read may be short of a limit now spent.
        const base =
          first === undefined ||
          (first.offline && !row.offline) ||
          (first.offline === row.offline && (row.checkedAt ?? 0) > (first.checkedAt ?? 0))
            ? row
            : first;
        merged.set(
          key,
          first === undefined
            ? row
            : {
                ...base,
                // The machines of the online readings; an offline one is not named.
                machines: [
                  ...new Set(
                    [first, row]
                      .filter((entry) => entry.offline === base.offline)
                      .flatMap((entry) => entry.machines),
                  ),
                ],
              },
        );
        return merged;
      }, new Map<string, ReturnType<typeof subscriptionRows>[number] & { stillRuns: boolean }>())
      .values(),
  );
  // Posts the main machine read from the announcement feed, re-read as often as the ledger.
  const feed = useResetAnnouncements(here, Math.floor(now / LEDGER_REFRESH_MS));
  // Only the verified feed warns and notifies; a post an agent recorded is listed, unverified.
  const announced = alertingAnnouncements(feed);
  const expected: QuotaAlertExpectedReset[] = announced.flatMap((announcement) => {
    const driver = announcementDriver(announcement.provider);
    return announcement.kind === "expected_reset" && driver !== null
      ? [
          {
            id: announcement.id,
            driver,
            publishedAt: Date.parse(announcement.publishedAt),
            sourceUrl: announcement.sourceUrl,
          },
        ]
      : [];
  });
  const connectedProviderLists = connected
    .toSorted((left, right) =>
      String(left) === String(here)
        ? -1
        : String(right) === String(here)
          ? 1
          : String(left).localeCompare(String(right)),
    )
    .map((environmentId) => presentations.get(environmentId)?.serverConfig?.providers ?? []);
  const trackPriorities = trackAccountPriorities({
    providerLists: connectedProviderLists,
    modelLanes,
    reviewers: adversarialReview?.reviewers,
    sourceOrder: defaultModelProviders,
    threadModelMode,
    defaultModelSelection,
    // Projects pinned to one model while the machine runs on tracks: their
    // accounts still rank in the pinned band (1653 AC-07). The pin lives in the
    // override or on the project row itself.
    pinnedModelSelections: Object.entries(projectOverrides ?? {}).flatMap(([projectId, entry]) => {
      const mode = entry.threadModelMode ?? threadModelMode;
      if (mode !== "model") return [];
      const row = (projects ?? []).find((project) =>
        project.ids.includes(projectId),
      )?.modelSelection;
      const selection = entry.defaultModelSelection ?? row ?? defaultModelSelection;
      return selection != null ? [selection] : [];
    }),
    now,
  });
  // A folded line names the account by the reading that says most: one with a plan or the
  // person's own name for it beats a registry agent's bare reading.
  const accountOf = (alert: QuotaAlert): LimitAccount | undefined => {
    const found = quotaAlertAccountKeys(alert).flatMap((key) => {
      const account = byKey.get(key);
      return account === undefined ? [] : [account];
    });
    const says = (account: LimitAccount) =>
      Number(Boolean(account.limits.planLabel?.trim() || account.plan?.trim())) * 2 +
      Number(Boolean(account.displayName?.trim()));
    return found.toSorted((left, right) => says(right) - says(left))[0];
  };
  const labelOf = (alert: QuotaAlert) => alertLabel(accountOf(alert), alert);
  const identityOf = (alert: QuotaAlert) => alertIdentity(accountOf(alert), alert);
  // The login a line is about, by provider family, not plan: the Claude driver says "Claude
  // Ultra", the registry's Claude agent "Claude Agent", and only one of two readings may
  // report a plan.
  const loginOf = (alert: QuotaAlert) => {
    const match = identityOf(alert).matchKey;
    return match === null ? null : `${alertFamily(byKey.get(alert.accountKey), alert)}|${match}`;
  };
  // The login behind an account key, for readings that raised no line of their own.
  const loginOfKey = (accountKey: string) => {
    const account = byKey.get(accountKey);
    if (account === undefined) return null;
    const stand: QuotaAlert = {
      key: accountKey,
      periodEnd: 0,
      kind: "spent",
      accountKey,
      driver: String(account.driver),
      machines: [],
    };
    const match = alertIdentity(account, stand).matchKey;
    return match === null ? null : `${alertFamily(account, stand)}|${match}`;
  };
  // A machine still republishing an old "used up" no longer speaks over a newer reading of
  // the same login that shows room (1755). One login read through two drivers is one
  // account: its lines fold into one (1713).
  const allAlerts = mergeSameAccountAlerts(
    dropSupersededSpentAlerts(
      quotaAlerts(rows, early, now, expected, {
        trackPriorities,
        targets: subscriptionTargets,
      }),
      rows,
      loginOfKey,
    ),
    loginOf,
  );
  const alerts = warn ? visibleQuotaAlerts(allAlerts, dismissed ?? {}) : [];
  // A dismissed period whose end a re-read moved a little: the dismissal follows it.
  const driftedKey = JSON.stringify(driftedQuotaAlertPeriods(allAlerts, dismissed ?? {}));
  useEffect(() => {
    if (driftedKey !== "{}") {
      updateSettings({ quotaAlertDismissals: JSON.parse(driftedKey) as Record<string, number> });
    }
  }, [driftedKey, updateSettings]);
  // The masked subject a notification or a boost names: "Claude Ultra · an••••ov@gmail.com".
  const subjectOf = (alert: QuotaAlert) =>
    quotaAlertSubject({ machines: [] }, labelOf(alert), identityOf(alert));

  // A boost runs on the main machine, where the setting lives and its threads launch, so
  // the subscription has to be signed in there, on a plan, with a regular model that the
  // plan covers: never a per-token key, a paid router or a model billed by the token.
  const mainProviders: ReadonlyArray<ServerProvider> =
    (here === null ? undefined : presentations.get(here)?.serverConfig?.providers) ?? [];
  const usable = (provider: ServerProvider) =>
    provider.enabled &&
    provider.auth.status !== "unauthenticated" &&
    !isGeminiSpendProvider(provider);
  const modelOn = (provider: ServerProvider) => {
    const model = tierModelFor(provider, "regular", modelTiers);
    return model === undefined ||
      isPaidModelOn(provider, model) ||
      isUnknownBillingAgent(provider, model)
      ? null
      : model;
  };
  const boostTarget = (alert: QuotaAlert) => {
    if (alert.kind !== "window" && alert.kind !== "renewal" && alert.kind !== "expectedReset") {
      return null;
    }
    for (const provider of mainProviders) {
      if (!usable(provider)) continue;
      const key = quotaAlertAccountKey(provider.driver, provider.auth.email, provider.usageLimits);
      // A folded line speaks for every reading of the account: the one signed in here boosts.
      if (key === null || !quotaAlertAccountKeys(alert).includes(key)) continue;
      const model = modelOn(provider);
      if (model !== null) return { accountKey: key, instanceId: provider.instanceId, model };
    }
    return null;
  };
  // What each saved boost should become: null once it is over (the reset, an early reset,
  // under 5% left, or its sign-in gone, off, signed out or on another account), or the
  // same boost on the regular model as it is now. Written per account, so two clients
  // never erase each other. A machine still loading its providers changes nothing.
  const boostFixes: Record<string, QuotaBoost | null> = {};
  for (const [accountKey, boost] of Object.entries(savedBoosts ?? {})) {
    if (boost === null) continue;
    const row = rows.find((candidate) => candidate.accountKey === accountKey);
    const windows = row === undefined || row.offline ? undefined : row.windows;
    if (quotaBoostEnd(boost, windows, now) !== null) {
      boostFixes[accountKey] = null;
      continue;
    }
    if (mainProviders.length === 0) continue;
    const provider = mainProviders.find((candidate) => candidate.instanceId === boost.instanceId);
    // Listed but not read yet (its sign-in check is still running, or it has no models
    // so far): nothing is known, so nothing ends.
    if (
      provider !== undefined &&
      provider.enabled &&
      (provider.auth.status === "unknown" || provider.models.length === 0)
    ) {
      continue;
    }
    const signedInAs =
      provider === undefined
        ? null
        : quotaAlertAccountKey(provider.driver, provider.auth.email, provider.usageLimits);
    const model = provider !== undefined && usable(provider) ? modelOn(provider) : null;
    if (model === null || (signedInAs !== null && signedInAs !== accountKey)) {
      boostFixes[accountKey] = null;
    } else if (model !== boost.model) {
      boostFixes[accountKey] = { ...boost, model };
    }
  }
  const boostFixesKey = JSON.stringify(boostFixes);
  useEffect(() => {
    if (boostFixesKey !== "{}") {
      updateSettings({
        quotaBoosts: JSON.parse(boostFixesKey) as Record<string, QuotaBoost | null>,
      });
    }
  }, [boostFixesKey, updateSettings]);
  const boosts = liveQuotaBoosts(savedBoosts, now).filter(
    (boost) => boostFixes[boost.accountKey] !== null,
  );

  // Not named `open`: a missing handler would then silently be the browser's window.open.
  const openSubscriptions = () => {
    try {
      localStorage.setItem(LIMITS_VIEW_KEY, "subscriptions");
    } catch {
      // Usage still opens; the Subscriptions tab is one click away.
    }
    onOpen?.();
    void navigate({ to: "/usage" });
  };

  // Every client shows the banner, but one machine speaks for an account: the first
  // connected machine it is signed in on, so two desktops on one account notify once and
  // a sleeping machine never holds the turn. An account no connected machine runs (one a
  // usage source reports) is spoken for by the first connected machine.
  const speaksFor = (accountKeys: readonly string[]) => {
    const holders = accountKeys
      .flatMap((accountKey) => byKey.get(accountKey)?.environments ?? [])
      .map((environment) => String(environment.environmentId))
      .filter((environmentId) => connected.some((id) => String(id) === environmentId))
      .toSorted();
    return here !== null && (holders[0] ?? connected[0]) === String(here);
  };
  const warnings = warn ? resetExpiryAccounts(presentations, now) : [];
  // A spent limit is shown, never notified: there is nothing to act on until it is back.
  const pending: Array<{
    readonly key: string;
    readonly periodEnd: number;
    readonly also?: ReadonlyArray<{ readonly key: string; readonly periodEnd: number }>;
    readonly title: string;
    readonly body: string;
  }> = alerts
    .filter(
      (alert) =>
        alert.kind !== "spent" &&
        speaksFor(quotaAlertAccountKeys(alert)) &&
        !replacesBankedNotice(alert, warnings),
    )
    .map((alert) => ({
      key: alert.key,
      periodEnd: alert.periodEnd,
      also: (alert.mergedKeys ?? []).map(({ key, periodEnd }) => ({ key, periodEnd })),
      title:
        alert.kind === "earlyReset"
          ? "A limit reset early"
          : alert.kind === "expectedReset"
            ? "A limits reset is expected today"
            : "Quota is about to reset unused",
      body: describeQuotaAlert(alert, labelOf(alert), now, identityOf(alert)),
    }));
  // A confirmed post (limits reset, a banked reset granted, a limit changed) notifies once,
  // on the main machine, for a provider the person has an account on in their active tracks,
  // and only while it is news: a post already two days old on its first read says nothing.
  const drivers = new Set(
    accounts
      .filter((account) => {
        const key = quotaAlertAccountKey(account.driver, account.email, account.limits);
        return key !== null && trackPriorities.has(key);
      })
      .map((account) => String(account.driver)),
  );
  if (warn && here !== null && connected[0] !== undefined) {
    for (const announcement of announced) {
      const published = Date.parse(announcement.publishedAt);
      const driver = announcementDriver(announcement.provider);
      if (
        announcement.kind === "expected_reset" ||
        driver === null ||
        !drivers.has(driver) ||
        published > now ||
        now - published > ANNOUNCEMENT_NEWS_MS ||
        String(connected[0]) !== String(here)
      ) {
        continue;
      }
      pending.push({
        key: `announcement|${announcement.sourceUrl}`,
        periodEnd: published,
        title: "Limits reset announced",
        body: announcement.headline,
      });
    }
  }
  for (const account of warnings) {
    if (speaksFor([account.key])) {
      pending.push(...resetExpiryNotices(account, (key) => quotaAlertNotified(key, 0)));
    }
  }
  const pendingKey = JSON.stringify(pending);
  // Tried again on every minute tick: an alert first seen while the window was in front,
  // or before notifications were connected, still notifies once the window is behind.
  useEffect(() => {
    for (const entry of JSON.parse(pendingKey) as typeof pending) {
      notifyQuotaAlert({ ...entry, onOpen: openSubscriptions });
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the alert set and the tick decide; the handler is rebuilt each render.
  }, [pendingKey, now]);

  return (
    <QuotaAlertBanner
      alerts={alerts}
      labelOf={labelOf}
      identityOf={identityOf}
      subscriptionOf={loginOf}
      now={now}
      onOpen={openSubscriptions}
      boosts={boosts}
      projects={projects ?? []}
      canBoost={(alert) => boostTarget(alert) !== null}
      onBoost={(alert, projectIds) => {
        const target = boostTarget(alert);
        if (target === null) return;
        updateSettings({
          quotaBoosts: {
            [target.accountKey]: {
              ...target,
              projectIds: [...projectIds],
              label: subjectOf(alert),
              ...(alert.windowId !== undefined ? { windowId: alert.windowId } : {}),
              // The window's own reset: a renewal's time may sit hours from it. An expected
              // reset ends a day after its post, or sooner when the window starts over.
              until:
                alert.kind === "expectedReset"
                  ? (alert.expectedUntil ?? alert.periodEnd)
                  : (alert.windowResetsAt ?? alert.periodEnd),
              ...(alert.kind === "expectedReset" && alert.windowResetsAt !== undefined
                ? { resetsAtStart: alert.windowResetsAt }
                : {}),
              startedAt: now,
            },
          },
        });
      }}
      onEndBoost={(accountKey) => updateSettings({ quotaBoosts: { [accountKey]: null } })}
      onDismiss={(all) => updateSettings({ quotaAlertDismissals: quotaAlertDismissals(all) })}
    />
  );
}
