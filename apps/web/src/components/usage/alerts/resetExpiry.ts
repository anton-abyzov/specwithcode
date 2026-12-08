import { maskedAccountText } from "@specweave-studio/shared/accountIdentity";
import type {
  EnvironmentId,
  ServerProviderResetCredits,
  ProviderInstanceId,
} from "@specweave-studio/contracts";
import {
  collectLimitAccounts,
  limitAccountKey,
  providersWithLimits,
  type LimitPresentations,
} from "@specweave-studio/shared/usageLimits";
import {
  dueFullResetReminders,
  fullResetHint,
  fullResetReminderKey,
  fullResetReminderText,
  fullResetWeekly,
  type FullResetWeekly,
} from "@specweave-studio/shared/fullResetReminders";

const WARNING_MS = 48 * 60 * 60_000;

export function expiringFullResets(credits: ServerProviderResetCredits, now: number) {
  if (credits.availableCount <= 0) return [];
  const seen = new Set<string>();
  return (credits.fullResetExpiries ?? [])
    .filter(({ id, expiresAt }) => {
      const left = Date.parse(expiresAt) - now;
      if (!(left > 0 && left <= WARNING_MS) || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .toSorted((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}

export function resetExpiryMessage(count: number, first: string) {
  const at = new Date(first);
  const date = at.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return count === 1
    ? `1 full reset expires ${date} at ${time}.`
    : `${count} full resets expire within 48 hours. The first expires ${date} at ${time}.`;
}

export function resetExpiryAccounts(presentations: LimitPresentations, now: number) {
  const latest = new Map<
    string,
    {
      environmentId: EnvironmentId;
      instanceId: ProviderInstanceId;
      credits: ServerProviderResetCredits;
      checkedAt: number;
      label: string;
      weekly: FullResetWeekly | null;
    }
  >();
  for (const [environmentId, host] of presentations) {
    if (host.connection && host.connection.phase !== "connected") continue;
    for (const provider of providersWithLimits(host.serverConfig?.providers ?? [])) {
      const limits = provider.usageLimits;
      if (provider.driver !== "codex" || !limits?.resetCredits || limits.unavailable) continue;
      const key =
        limitAccountKey(provider.driver, provider.auth.email, limits) ??
        JSON.stringify([environmentId, provider.instanceId]);
      const checkedAt = Date.parse(limits.checkedAt);
      const previous = latest.get(key);
      if (
        previous &&
        (previous.checkedAt > checkedAt ||
          (previous.checkedAt === checkedAt && previous.environmentId <= environmentId))
      )
        continue;
      latest.set(key, {
        environmentId,
        instanceId: provider.instanceId,
        credits: limits.resetCredits,
        checkedAt,
        label:
          maskedAccountText(provider.auth.email) ??
          maskedAccountText(provider.displayName) ??
          host.entry.target.label,
        weekly: fullResetWeekly(limits.windows, now),
      });
    }
  }
  const connected = new Map(
    [...presentations].filter(
      ([, host]) => !host.connection || host.connection.phase === "connected",
    ),
  );
  const merged = new Map(
    collectLimitAccounts(connected).map((account) => [
      limitAccountKey(account.driver, account.email, account.limits),
      account,
    ]),
  );
  return [...latest].map(([key, account]) => {
    const pooled = merged.get(key);
    const credits =
      pooled?.limits.resetCredits?.availableCount === 0 &&
      Date.parse(pooled.limits.checkedAt) >= account.checkedAt
        ? pooled.limits.resetCredits
        : account.credits;
    const expiring = expiringFullResets(credits, now);
    const first = expiring[0];
    const target = pooled?.redeem;
    const viaHub = Boolean(target && "sourceId" in target.input && first);
    // An older host drops the id and lets Codex pick, so only a host that says
    // it redeems the chosen credit gets one, and only then does the banner promise it.
    const exact = viaHub || account.credits.redeemsChosenCredit === true;
    const redeem =
      target && "sourceId" in target.input && first
        ? { environmentId: target.environmentId, input: { ...target.input, creditId: first.id } }
        : {
            environmentId: account.environmentId,
            // Pinned to the reset the banner names, so the one spent is the one shown.
            input: {
              instanceId: account.instanceId,
              ...(first && exact ? { creditId: first.id } : {}),
            },
          };
    const expiringIds = new Set(expiring.map((credit) => credit.id));
    const later = (credits.fullResetExpiries ?? [])
      .filter((credit) => !expiringIds.has(credit.id) && Date.parse(credit.expiresAt) > now)
      .map((credit) => Date.parse(credit.expiresAt))
      .sort((a, b) => a - b);
    return {
      key,
      credits,
      expiring,
      redeem,
      exact,
      label: maskedAccountText(pooled?.email, pooled?.maskNumber) ?? account.label,
      message: first
        ? withHint(
            resetExpiryMessage(expiring.length, first.expiresAt),
            fullResetHint(account.weekly, Date.parse(first.expiresAt)),
          )
        : null,
      weekly: account.weekly,
      laterExpiresAt: later[0] ?? null,
      due: dueFullResetReminders(credits, now),
    };
  });
}

const withHint = (message: string, hint: string | null) => (hint ? `${message} ${hint}` : message);

/** The key 1.0.408 to 1.0.4xx recorded its one notice per credit under. */
export const legacyResetExpiryNoticeKey = (creditId: string) => `full-reset|${creditId}`;

/**
 * One desktop notification per credit and stage (two days, one day), worded
 * like the phone reminder the server sends. A credit the single older notice
 * already announced on this device is not announced again.
 */
export function resetExpiryNotices(
  account: {
    readonly key: string;
    readonly weekly: FullResetWeekly | null;
    readonly due: ReturnType<typeof dueFullResetReminders>;
  },
  alreadyNotified: (key: string) => boolean = () => false,
) {
  return (
    account.due
      // The older single notice fired inside the same 48 hours, so either stage would
      // repeat it on this device; the server's phone reminders still come.
      .filter((reminder) => !alreadyNotified(legacyResetExpiryNoticeKey(reminder.creditId)))
      .map((reminder) => ({
        // The id identifies a single grant for its lifetime, even if its expiry is revised.
        key: fullResetReminderKey(account.key, reminder),
        periodEnd: 0,
        ...fullResetReminderText(reminder, account.weekly),
      }))
  );
}

/** The original 24-hour alert still handles hosts that only send the aggregate. */
export function replacesBankedNotice(
  alert: {
    kind: string;
    accountKey: string;
    periodEnd: number;
    mergedKeys?: ReadonlyArray<{ readonly accountKey: string; readonly periodEnd: number }>;
  },
  warnings: ReadonlyArray<{ key: string; expiring: ReadonlyArray<{ expiresAt: string }> }>,
) {
  return (
    alert.kind === "bankedReset" &&
    // A folded line speaks for each of its readings, each with its own expiry.
    [alert, ...(alert.mergedKeys ?? [])].some((reading) =>
      warnings.some(
        (warning) =>
          warning.key === reading.accountKey &&
          warning.expiring.some((credit) => Date.parse(credit.expiresAt) === reading.periodEnd),
      ),
    )
  );
}
