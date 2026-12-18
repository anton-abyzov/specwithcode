import { accountMaskNumbers } from "./maskEmail.ts";
/**
 * Selection and pace maths for the provider limits view, shared by web and
 * mobile so both agree on which providers show, what "ahead of pace" means,
 * and how a reset is phrased.
 *
 * @module usageLimits
 */
import {
  type EnvironmentId,
  type UsageLimitsReport,
  type ProviderInstanceId,
  type ProviderConsumeResetCreditInput,
  type ServerProviderSlashCommand,
  isProviderAvailable,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type UsageLimitSourceSnapshots,
} from "@specweave-studio/contracts";

import * as DateTime from "effect/DateTime";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const CHATGPT_USAGE_URL = "https://chatgpt.com/#settings/Usage";

export function usesChatGptSharing(provider: ServerProvider | null | undefined): boolean {
  return provider?.auth.status === "authenticated" && provider.auth.subscriptionSharing === true;
}

/** Earlier Cursor plans report two monthly pools plus their combined percentage. */
export const CURSOR_LEGACY_USAGE_WINDOWS = [
  {
    id: "totalPercentUsed",
    label: "Overall",
    description: "Combined usage across both allowances, not a third quota.",
  },
  {
    id: "autoPercentUsed",
    label: "Cursor Models",
    description:
      "Earlier Cursor plans. Grok and Composer use this first. Auto can use either pool.",
  },
  {
    id: "apiPercentUsed",
    label: "Other Models",
    description:
      "Earlier Cursor plans. Claude, GPT, and Gemini use this pool. Grok and Composer fall back here.",
  },
] as const;

export const CURSOR_USAGE_WINDOWS = [
  {
    id: "includedPool",
    label: "Included usage",
    description:
      "The X Subscription pool, shared with the Grok apps and X. Claude, GPT, and Gemini bill prepaid credit instead.",
  },
  ...CURSOR_LEGACY_USAGE_WINDOWS,
] as const;

export function cursorUsageWindowDetails(id: string) {
  return CURSOR_USAGE_WINDOWS.find((window) => window.id === id);
}

function cursorUsageWindowRank(id: string): number {
  const rank = CURSOR_USAGE_WINDOWS.findIndex((window) => window.id === id);
  return rank < 0 ? CURSOR_USAGE_WINDOWS.length : rank;
}

/**
 * Providers that belong on the Limits view: enabled, installed, and one whose
 * driver reports subscription usage at all. A driver with no notion of usage
 * never sets `usageLimits`, so it has no row rather than an empty one.
 */
export function providersWithLimits(
  providers: readonly ServerProvider[],
): readonly ServerProvider[] {
  return providers.filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      isProviderAvailable(provider) &&
      provider.usageLimits !== undefined,
  );
}

export type LimitPresentations = ReadonlyMap<
  EnvironmentId,
  {
    readonly entry: { readonly target: { readonly label: string } };
    /** Absent means connected: callers without connection state keep every read as current. */
    readonly connection?: { readonly phase: string } | undefined;
    readonly serverConfig: {
      readonly providers?: readonly ServerProvider[] | undefined;
      readonly usageLimitSources?: UsageLimitSourceSnapshots | undefined;
    } | null;
  }
>;

/** One destination per service, even when several accounts or environments use it. */
export function collectExternalUsageLinks(presentations: LimitPresentations) {
  const links = new Map<
    string,
    {
      readonly label: string;
      readonly url: string;
      readonly message: string | undefined;
      readonly accounts: readonly string[];
    }
  >();
  for (const presentation of presentations.values()) {
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      const external = provider.usageLimits?.externalUsage;
      if (external && provider.auth.status === "authenticated") {
        const account = `${provider.displayName ?? provider.instanceId} on ${presentation.entry.target.label}`;
        links.set(external.url, {
          ...external,
          message: provider.usageLimits?.unavailable?.message,
          accounts: [...new Set([...(links.get(external.url)?.accounts ?? []), account])],
        });
      }
    }
  }
  return [...links.values()];
}

/** Use the Copilot login and plan digest when reported. Otherwise prefer email, then credential. */
export function limitAccountKey(
  driver: ServerProvider["driver"],
  email: string | undefined,
  limits?: ServerProviderUsageLimits,
): string | null {
  return accountKey(driver, email, limits);
}

function accountKey(
  driver: ServerProvider["driver"],
  email: string | undefined,
  limits?: ServerProviderUsageLimits,
): string | null {
  // Copilot supplies the login + plan digest even for an external CLI sign-in.
  if (limits?.subscriptionKey?.startsWith("copilot:sha256:"))
    return `${driver}:subscription:${limits.subscriptionKey}`;
  const normalizedEmail = email?.trim().toLowerCase();
  if (normalizedEmail) return `${driver}:${normalizedEmail}`;
  return limits?.credentialFingerprint
    ? `${driver}:credential:${limits.credentialFingerprint}`
    : null;
}

/**
 * A provider's account key. An open model run through Claude Code (its
 * `openModelPreset`) is its own account: it bills the vendor's key, so it never
 * pools with a Claude sign-in that reports the same email from a shared home.
 */
function providerAccountKey(provider: {
  readonly driver: ServerProvider["driver"];
  readonly instanceId: string;
  readonly openModelPreset?: string | undefined;
  readonly auth: { readonly email?: string | undefined };
  readonly usageLimits?: ServerProviderUsageLimits | undefined;
}): string | null {
  if (provider.openModelPreset)
    return `${provider.openModelPreset}:instance:${provider.instanceId}`;
  return accountKey(provider.driver, provider.auth.email, provider.usageLimits);
}

/**
 * One subscription account as the pooled views see it, whichever way it was
 * reported. Matching emails or credentials across environments name
 * one account. Its quota is one bucket, so counting it twice would misstate
 * what is left.
 */
export interface LimitAccount {
  readonly key: string;
  readonly driver: ServerProvider["driver"];
  /** The open-model preset of a Claude Code instance, so it is drawn and named as its vendor. */
  readonly openModelPreset?: string | undefined;
  /** The instance's configured name, which is not sensitive; null for hub accounts. */
  readonly displayName: string | null;
  /**
   * The instance's registry icon URL, which names an ACP Registry agent
   * (`.../github-copilot-cli.svg`); absent for built-in drivers and hub accounts.
   */
  readonly iconUrl?: string | undefined;
  readonly email: string | undefined;
  readonly maskNumber?: number | undefined;
  /** The account name the provider's CLI reports (a GitHub login), for naming it without an email. */
  readonly login?: string | undefined;
  readonly plan: string | undefined;
  readonly accentColor: string | undefined;
  /** Environments the account is signed in on; empty when only a hub reports it. */
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  /** The hub that reported it, when no environment has it natively. */
  readonly sourceLabel: string | null;
  /**
   * Every machine that reported it is out of reach, so `limits` is the last
   * read the app kept, as of `limits.checkedAt`, not a live one.
   */
  readonly offline: boolean;
  /** Where the displayed reset credit can be redeemed. */
  readonly redeem: {
    readonly environmentId: EnvironmentId;
    readonly input: ProviderConsumeResetCreditInput;
  } | null;
  readonly limits: ServerProviderUsageLimits;
  /** When the reading that supplied `limits.resetCredits` was taken; it may be older than `limits`. */
  readonly creditsCheckedAt?: string | undefined;
}

/** When an account's banked-reset balance was actually read. */
export const creditsReadAt = (limits: ServerProviderUsageLimits): string =>
  limits.resetCreditsObservedAt ?? limits.checkedAt;

/**
 * Every account with usable windows across the connected environments, one
 * entry per distinct account. The freshest reads supply windows and credits;
 * native instances supply names and environment labels.
 */
export function collectLimitAccounts(
  presentations: LimitPresentations,
  options: {
    /** The display name for a machine: its nickname when the user set one. */
    readonly machineName?: (environmentId: EnvironmentId, hostLabel: string) => string;
  } = {},
): readonly LimitAccount[] {
  const accounts = new Map<string, LimitAccount>();
  const creditSources = new Map<string, LimitAccount>();
  const hubRedeems = new Map<string, LimitAccount>();
  const merge = (key: string, next: LimitAccount) => {
    // Redeeming through a hub also clears the routing cooldown that hub holds
    // for the account. Redeeming natively against the same subscription resets
    // it upstream but leaves the hub refusing to route to the account until
    // its own cooldown expires, so a hub target wins the redemption outright
    // while the displayed balance still follows the freshest read.
    const previousHub = hubRedeems.get(key);
    if (
      next.redeem &&
      "sourceId" in next.redeem.input &&
      (!previousHub || Date.parse(next.limits.checkedAt) > Date.parse(previousHub.limits.checkedAt))
    ) {
      hubRedeems.set(key, next);
    }
    const previousCredit = creditSources.get(key);
    if (
      next.limits.resetCredits &&
      (!previousCredit ||
        // A machine in reach can re-read the balance; one out of reach cannot,
        // so its balance gives way to any connected read, then the newest read wins.
        (previousCredit.offline && !next.offline) ||
        (previousCredit.offline === next.offline &&
          Date.parse(creditsReadAt(next.limits)) >
            Date.parse(creditsReadAt(previousCredit.limits))))
    ) {
      creditSources.set(key, next);
    }
    const previous = accounts.get(key);
    if (!previous) {
      accounts.set(key, next);
      return;
    }
    const fresher = Date.parse(next.limits.checkedAt) > Date.parse(previous.limits.checkedAt);
    // Two instances on one machine sharing an account still name it once.
    const environments = [
      ...previous.environments,
      ...next.environments.filter(
        (candidate) =>
          !previous.environments.some((seen) => seen.environmentId === candidate.environmentId),
      ),
    ];
    const winner = fresher ? next : previous;
    // Credits and their redemption target travel together. A failed credit
    // probe must not erase a successful read from another environment.
    const creditSource = creditSources.get(key);
    accounts.set(key, {
      ...previous,
      displayName: previous.displayName ?? next.displayName,
      openModelPreset: previous.openModelPreset ?? next.openModelPreset,
      iconUrl: previous.iconUrl ?? next.iconUrl,
      plan: previous.plan ?? next.plan,
      login: previous.login ?? next.login,
      accentColor: previous.accentColor ?? next.accentColor,
      environments,
      offline: previous.offline && next.offline,
      // A hub only names the account when no environment has it natively.
      sourceLabel: environments.length > 0 ? null : (previous.sourceLabel ?? next.sourceLabel),
      redeem:
        hubRedeems.get(key)?.redeem ??
        (creditSource ? creditSource.redeem : (winner.redeem ?? previous.redeem ?? next.redeem)),
      creditsCheckedAt: creditSource ? creditsReadAt(creditSource.limits) : undefined,
      limits: {
        ...winner.limits,
        ...(creditSource?.limits.resetCredits
          ? { resetCredits: creditSource.limits.resetCredits }
          : { resetCredits: undefined }),
      },
    });
  };
  for (const [environmentId, presentation] of presentations) {
    const label =
      options.machineName?.(environmentId, presentation.entry.target.label) ??
      presentation.entry.target.label;
    const offline = !isConnected(presentation);
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      if (!provider.usageLimits || limitsNotice(provider.usageLimits) !== null) continue;
      // An open model keys per machine: two machines' `claudeAgent_deepseek` are separate keys.
      merge(
        (provider.openModelPreset ? null : providerAccountKey(provider)) ??
          `${environmentId}:${provider.instanceId}`,
        {
          key: `${environmentId}:${provider.instanceId}`,
          driver: provider.driver,
          ...(provider.openModelPreset ? { openModelPreset: provider.openModelPreset } : {}),
          displayName: provider.displayName?.trim() || null,
          iconUrl: provider.iconUrl,
          email: provider.auth.email,
          login: provider.auth.login,
          plan: provider.auth.label,
          accentColor: provider.accentColor,
          environments: [{ environmentId, label }],
          sourceLabel: null,
          offline,
          redeem: { environmentId, input: { instanceId: provider.instanceId } },
          limits: provider.usageLimits,
        },
      );
    }
  }
  // Every hub account, including those a native instance also knows: the hub
  // may hold a fresher read of the same subscription, and the merge above
  // keeps the redeem target consistent with whichever snapshot wins.
  const labelEnvironment = presentations.size > 1;
  for (const [environmentId, presentation] of presentations) {
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      const sourceLabel = labelEnvironment
        ? `${presentation.entry.target.label} · ${source.label}`
        : source.label;
      for (const account of source.accounts) {
        if (limitsNotice(account.usageLimits) !== null) continue;
        // Loopback URLs name a different hub on each machine. Shared hubs keep their identity.
        const sourceKey = /^cliproxy-(?:127\.0\.0\.1|localhost|1)(?:-\d+)?$/.test(source.id)
          ? `${environmentId}:${source.id}`
          : source.id;
        const key = `${sourceKey}:${account.id}`;
        merge(accountKey(account.driver, account.email, account.usageLimits) ?? key, {
          key,
          driver: account.driver,
          displayName: account.email ? null : account.id.replace(/\.json$/i, ""),
          email: account.email,
          plan: account.plan,
          accentColor: undefined,
          environments: [],
          sourceLabel,
          offline: !isConnected(presentation),
          redeem: account.usageLimits.resetCredits?.nextCreditId
            ? {
                environmentId,
                input: {
                  sourceId: source.id,
                  accountId: account.id,
                  creditId: account.usageLimits.resetCredits.nextCreditId,
                },
              }
            : null,
          limits: account.usageLimits,
        });
      }
    }
  }
  const pooled = [...accounts.values()];
  const numbers = accountMaskNumbers(pooled.map((account) => account.email));
  return pooled.map((account) => {
    const number = numbers.get(account.email?.trim().toLowerCase() ?? "");
    return number === undefined ? account : { ...account, maskNumber: number };
  });
}

function isConnected(presentation: {
  readonly connection?: { readonly phase: string } | undefined;
}) {
  return presentation.connection === undefined || presentation.connection.phase === "connected";
}

/**
 * Who and where an account is, from what its provider reported and nothing
 * else. `account` is the signed-in email when the provider reports one, else
 * the plan, else a hub's own account name; null when none was reported, so
 * an older host that sends neither shows nothing extra. `machine` names the
 * environments the account is signed in on, or the hub that read it.
 */
export interface LimitAccountIdentity {
  readonly account: string | null;
  readonly accountKind: "email" | "plan" | "name" | null;
  readonly machine: string | null;
  readonly machineKind: "environment" | "source" | null;
}

export function describeLimitAccount(account: LimitAccount): LimitAccountIdentity {
  const email = account.email?.trim();
  const plan = account.plan?.trim();
  // A native instance's display name is what the user called the instance,
  // not the account, so only a hub's account name stands in for identity.
  const hubName = account.environments.length === 0 ? account.displayName?.trim() : undefined;
  const [identity, accountKind] = email
    ? ([email, "email"] as const)
    : plan
      ? ([plan, "plan"] as const)
      : hubName
        ? ([hubName, "name"] as const)
        : ([null, null] as const);
  const environments = account.environments
    .map((environment) => environment.label.trim())
    .filter((label) => label.length > 0);
  const [machine, machineKind] =
    environments.length > 0
      ? ([environments.join(", "), "environment"] as const)
      : account.sourceLabel?.trim()
        ? ([account.sourceLabel.trim(), "source"] as const)
        : ([null, null] as const);
  return { account: identity, accountKind, machine, machineKind };
}

/**
 * What the pooled views cannot draw as a bar: a hub that failed to read, a
 * provider whose probe failed. Accounts that can never report (API keys)
 * are left out; there is nothing for the user to act on. The environment
 * is named only when more than one is connected.
 */
export function collectLimitNotices(
  presentations: LimitPresentations,
  options: {
    /** The caller draws subscription agents as accounts (`collectUnreportedLimitAccounts`). */
    readonly excludeSubscriptionAgents?: boolean;
    /** The display name for a machine: its nickname when the user set one. */
    readonly machineName?: (environmentId: EnvironmentId, hostLabel: string) => string;
  } = {},
): readonly string[] {
  const label = (environmentLabel: string, subject: string) =>
    presentations.size > 1 ? `${environmentLabel} · ${subject}` : subject;
  const notices: string[] = [];
  // An open model on Claude Code is not a subscription: its balance stays a notice.
  const skip = (provider: {
    readonly driver: string;
    readonly openModelPreset?: string | undefined;
  }) =>
    options.excludeSubscriptionAgents === true &&
    SUBSCRIPTION_DRIVERS.has(provider.driver) &&
    !provider.openModelPreset;
  for (const [environmentId, presentation] of presentations) {
    const environmentLabel =
      options.machineName?.(environmentId, presentation.entry.target.label) ??
      presentation.entry.target.label;
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      if (skip(provider)) continue;
      // An account that can never report (API key) is left out unless the
      // server explained why, as it does for a sign-in that hides a
      // subscription; one that failed, or reported nothing, is worth a line.
      if (
        provider.usageLimits?.unavailable?.reason === "unsupported" &&
        !(
          SUBSCRIPTION_DRIVERS.has(provider.driver) &&
          provider.usageLimits.unavailable.message &&
          !provider.usageLimits.externalUsage
        )
      )
        continue;
      const notice = provider.usageLimits ? limitsNotice(provider.usageLimits) : null;
      const name = provider.displayName?.trim() || String(provider.driver);
      if (notice) notices.push(`${label(environmentLabel, name)}: ${notice}`);
    }
    // A subscription agent that never got as far as reading limits would
    // otherwise drop off the page without a word, as if it did not exist.
    for (const provider of presentation.serverConfig?.providers ?? []) {
      if (skip(provider)) continue;
      // An open model never reads subscription limits; that is not worth a line.
      if (provider.openModelPreset) continue;
      if (!SUBSCRIPTION_DRIVERS.has(provider.driver) || provider.usageLimits !== undefined)
        continue;
      if (!provider.enabled || !provider.installed || !isProviderAvailable(provider)) continue;
      const name = provider.displayName?.trim() || String(provider.driver);
      notices.push(`${label(environmentLabel, name)}: ${missingLimitsNotice(provider)}`);
    }
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.error) {
        notices.push(`${label(environmentLabel, source.label)}: ${source.error}`);
      } else if (source.accounts.length === 0) {
        notices.push(`${label(environmentLabel, source.label)}: No accounts reported.`);
      }
    }
  }
  return notices;
}

/** Drivers whose signed-in instances always report subscription windows. */
const SUBSCRIPTION_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex"]);

/**
 * A subscription agent on a machine that is not in the pool: billed to an
 * API key or Console sign-in, signed out, or read without usable windows.
 * The Limits view draws it beside the pooled accounts, so a missing
 * subscription reads as missing, with the reason, instead of disappearing.
 */
export interface UnreportedLimitAccount {
  readonly key: string;
  readonly driver: ServerProvider["driver"];
  /** The open-model preset of a Claude Code instance; only with `drivers: "all"`. */
  readonly openModelPreset?: string | undefined;
  readonly environmentLabel: string;
  readonly offline: boolean;
  readonly email: string | undefined;
  readonly plan: string | undefined;
  readonly reason: "apiBilling" | "signedOut" | "unread";
  readonly message: string;
  /** Only with `drivers: "all"`: the machine the instance runs on. */
  readonly environmentId?: EnvironmentId;
  /** Only with `drivers: "all"`: the instance, for one row per instance per machine. */
  readonly instanceId?: ProviderInstanceId;
  /** Only with `drivers: "all"`: the instance's configured name, when it has one. */
  readonly displayName?: string | undefined;
  /** Only with `drivers: "all"`: a registry agent's icon URL, which names the agent (1571). */
  readonly iconUrl?: string | undefined;
}

/** An API sign-in cannot stand in for the subscription last seen under the same email. */
export function reportedSubscriptionKeys(
  accounts: readonly LimitAccount[],
  unreported: readonly UnreportedLimitAccount[],
): Set<string> {
  return new Set(
    [
      // An open-model route is never a subscription, whatever email its home reports.
      ...accounts
        .filter((account) => !account.openModelPreset)
        .map((account) => limitAccountKey(account.driver, account.email, account.limits)),
      ...unreported
        .filter((entry) => entry.reason !== "apiBilling" && !entry.openModelPreset)
        .map((entry) => limitAccountKey(entry.driver, entry.email)),
    ].filter((key): key is string => key !== null),
  );
}

/** What a board row says for an account without a reading, by its reason. */
export const NO_READING_API_BILLING = "Billed by API key. No plan limits.";

export function collectUnreportedLimitAccounts(
  presentations: LimitPresentations,
  pooled: readonly LimitAccount[],
  options: {
    /** The display name for a machine: its nickname when the user set one. */
    readonly machineName?: (environmentId: EnvironmentId, hostLabel: string) => string;
    /**
     * "all" is the Subscriptions board's list: every enabled, installed instance
     * without a reading, of any driver, with its machine, instance and name.
     * The default keeps the pooled view's Claude and Codex list as it was.
     */
    readonly drivers?: "subscription" | "all";
    /** The driver's name for a row whose instance has none; used only with `drivers: "all"`. */
    readonly driverLabel?: (
      driver: ServerProvider["driver"],
      provider?: {
        readonly displayName?: string | undefined;
        readonly iconUrl?: string | undefined;
      },
    ) => string;
  } = {},
): readonly UnreportedLimitAccount[] {
  if (options.drivers === "all") return collectNoReadingAccounts(presentations, pooled, options);
  const pooledKeys = new Set(
    pooled.map((account) =>
      account.openModelPreset ? null : accountKey(account.driver, account.email, account.limits),
    ),
  );
  const unreported: UnreportedLimitAccount[] = [];
  for (const [environmentId, presentation] of presentations) {
    for (const provider of presentation.serverConfig?.providers ?? []) {
      if (!SUBSCRIPTION_DRIVERS.has(provider.driver)) continue;
      // An open model on Claude Code bills its own key: it is not a Claude subscription.
      if (provider.openModelPreset) continue;
      if (!provider.enabled || !provider.installed) continue;
      const limits = provider.usageLimits;
      // Usage tracked elsewhere (ChatGPT sharing) gets its own link instead.
      if (limits?.externalUsage) continue;
      const notice = limits ? limitsNotice(limits) : null;
      if (limits && notice === null && isProviderAvailable(provider)) continue;
      // Another machine or a hub already reads this account: it is in the pool.
      const key = accountKey(provider.driver, provider.auth.email, limits);
      const reason =
        provider.auth.status === "unauthenticated"
          ? "signedOut"
          : provider.auth.type === "apiKey" ||
              provider.auth.apiKeyBilling === true ||
              (limits?.unavailable?.reason === "unsupported" && !limits.unavailable.message)
            ? "apiBilling"
            : "unread";
      if (
        reason !== "apiBilling" &&
        key !== null &&
        limits?.unavailable?.reason !== "unsupported" &&
        pooledKeys.has(key)
      )
        continue;
      unreported.push({
        key: `${environmentId}:${provider.instanceId}`,
        driver: provider.driver,
        environmentLabel:
          options.machineName?.(environmentId, presentation.entry.target.label) ??
          presentation.entry.target.label,
        offline: !isConnected(presentation),
        email: provider.auth.email,
        plan: provider.auth.label,
        reason,
        message:
          notice ??
          (provider.message?.trim() ? provider.message.trim() : missingLimitsNotice(provider)),
      });
    }
  }
  return unreported;
}

/**
 * Every enabled, installed instance on every machine that has no reading, for
 * the Subscriptions board. Claude and Codex keep their reasons; any other
 * driver says what its reader said, or that it reports no usage. A signed-out
 * instance of another driver, usage tracked elsewhere and an account a reading
 * row already holds get no row. An instance without an account key always
 * gets its own: nothing ties it to a reading of the same account.
 */
function collectNoReadingAccounts(
  presentations: LimitPresentations,
  pooled: readonly LimitAccount[],
  options: {
    readonly machineName?: (environmentId: EnvironmentId, hostLabel: string) => string;
    readonly driverLabel?: (
      driver: ServerProvider["driver"],
      provider?: {
        readonly displayName?: string | undefined;
        readonly iconUrl?: string | undefined;
      },
    ) => string;
  },
): readonly UnreportedLimitAccount[] {
  const pooledKeys = new Set(
    pooled.map((account) =>
      account.openModelPreset ? null : accountKey(account.driver, account.email, account.limits),
    ),
  );
  const rows: UnreportedLimitAccount[] = [];
  for (const [environmentId, presentation] of presentations) {
    for (const provider of presentation.serverConfig?.providers ?? []) {
      if (!provider.enabled || !provider.installed) continue;
      const limits = provider.usageLimits;
      if (limits?.externalUsage) continue;
      if (limits && limitsNotice(limits) === null && isProviderAvailable(provider)) continue;
      // An open model on Claude Code bills its own key, never a Claude subscription.
      const subscription = SUBSCRIPTION_DRIVERS.has(provider.driver) && !provider.openModelPreset;
      const signedOut = provider.auth.status === "unauthenticated";
      if (signedOut && !subscription) continue;
      const key = providerAccountKey(provider);
      const displayName = provider.displayName?.trim() || undefined;
      const name =
        displayName ?? options.driverLabel?.(provider.driver, provider) ?? String(provider.driver);
      const readerNotice =
        limits?.unavailable?.message?.trim() ||
        (limits?.unavailable?.reason === "probeFailed" ? "Could not read limits." : undefined);
      const reason: UnreportedLimitAccount["reason"] = signedOut
        ? "signedOut"
        : subscription &&
            (provider.auth.type === "apiKey" ||
              provider.auth.apiKeyBilling === true ||
              (limits?.unavailable?.reason === "unsupported" && !readerNotice))
          ? "apiBilling"
          : "unread";
      if (reason !== "apiBilling" && key !== null && pooledKeys.has(key)) continue;
      const message =
        reason === "signedOut"
          ? provider.message?.trim() || "Signed out"
          : reason === "apiBilling"
            ? NO_READING_API_BILLING
            : (readerNotice ?? `Usage not reported by ${name}`);
      rows.push({
        key: `${environmentId}:${provider.instanceId}`,
        driver: provider.driver,
        environmentLabel:
          options.machineName?.(environmentId, presentation.entry.target.label) ??
          presentation.entry.target.label,
        offline: !isConnected(presentation),
        email: provider.auth.email,
        plan: provider.auth.label,
        reason,
        message,
        environmentId,
        instanceId: provider.instanceId,
        displayName,
        ...(provider.openModelPreset ? { openModelPreset: provider.openModelPreset } : {}),
        ...(provider.iconUrl ? { iconUrl: provider.iconUrl } : {}),
      });
    }
  }
  return rows;
}

/**
 * Why a provider that reported no limits shows none: a subscription agent was
 * not signed in or could not be checked; any other driver does not report them.
 */
export function missingLimitsNotice(provider: {
  readonly driver: string;
  readonly openModelPreset?: string | undefined;
  readonly auth: { readonly status: string };
}): string {
  if (!SUBSCRIPTION_DRIVERS.has(provider.driver) || provider.openModelPreset)
    return "Does not report subscription limits.";
  return provider.auth.status === "unauthenticated"
    ? "Not signed in, so no limits to show."
    : "Could not check the sign-in, so no limits to show.";
}

export interface LimitPoolMember {
  readonly account: LimitAccount;
  readonly window: ServerProviderUsageWindow;
  /**
   * The read predates the window's reset, so the window counts as fresh and
   * nothing is known about spend since. Only an offline machine's kept read
   * lingers past its reset; a connected one is read again.
   */
  readonly resetSinceRead?: true;
}

/**
 * One window id across every account that reports it: the pooled share left,
 * pace against the clock, and the resets in the order they will land, each
 * with the share of the pool it hands back.
 */
export interface LimitPoolWindow {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly members: readonly LimitPoolMember[];
  /** Fixed account positions across rows; a null window leaves a gap. */
  readonly columns: ReadonlyArray<{
    readonly account: LimitAccount;
    readonly window: ServerProviderUsageWindow | null;
    readonly resetSinceRead?: true;
  }>;
  readonly remainingPercent: number;
  readonly usedPercent: number;
  readonly pace: LimitPace | null;
  readonly resets: ReadonlyArray<{
    readonly member: LimitPoolMember;
    readonly at: number;
    /** Points of the pool the reset restores: the member's used share over the member count. */
    readonly restoresPercent: number;
  }>;
}

export interface LimitPool {
  readonly driver: ServerProvider["driver"];
  readonly accounts: readonly LimitAccount[];
  readonly windows: readonly LimitPoolWindow[];
}

/** Show Cursor's two usable pools instead of a combined percentage when both are available. */
export function displayLimitWindows(pool: LimitPool) {
  if (pool.driver !== "cursor") return pool.windows;
  const hasAuto = pool.windows.some((window) => window.id === "autoPercentUsed");
  const hasApi = pool.windows.some((window) => window.id === "apiPercentUsed");
  const hasBothPools = hasAuto && hasApi;
  return pool.windows
    .filter((window) => !hasBothPools || window.id !== "totalPercentUsed")
    .sort((left, right) => cursorUsageWindowRank(left.id) - cursorUsageWindowRank(right.id));
}

const WINDOW_KIND_ORDER: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

/**
 * Accounts grouped by driver, each with its windows pooled by kind and id.
 * Window ids are stable per provider, so a hub row and a native row for the
 * same window land in the same pool; the kind is part of the key because
 * Codex's `primary` is a position, not a duration (five hours on paid plans,
 * a month on Free/Go), and a monthly allowance must not average into a
 * five-hour pool. Pools order by kind, then first appearance.
 *
 * Accounts and columns share the session reset order, soonest first. When
 * no account reports a session window, use the first window by kind instead.
 * Missing reset times sort last, with account names and keys breaking ties.
 * Each window's reset list still follows its own clock.
 */
export function collectLimitPools(
  accounts: readonly LimitAccount[],
  now: number,
): readonly LimitPool[] {
  const byDriver = new Map<ServerProvider["driver"], LimitAccount[]>();
  for (const account of accounts) {
    const list = byDriver.get(account.driver);
    if (list) list.push(account);
    else byDriver.set(account.driver, [account]);
  }
  return [...byDriver].map(([driver, members]) => {
    const orderWindow = members
      .flatMap((account) => account.limits.windows)
      .sort((left, right) => WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind])[0];
    const orderReset = (account: LimitAccount) => {
      const window = account.limits.windows.find(
        (window) => window.kind === orderWindow?.kind && window.id === orderWindow.id,
      );
      return (window ? resetMillis(window) : null) ?? Number.POSITIVE_INFINITY;
    };
    const sorted = [...members].sort(
      (left, right) =>
        orderReset(left) - orderReset(right) ||
        accountSortName(left).localeCompare(accountSortName(right)) ||
        left.key.localeCompare(right.key),
    );
    return { driver, accounts: sorted, windows: poolWindows(sorted, now) };
  });
}

function accountSortName(account: LimitAccount): string {
  return (account.displayName ?? account.email ?? account.key).toLowerCase();
}

function poolWindows(accounts: readonly LimitAccount[], now: number): readonly LimitPoolWindow[] {
  const byKey = new Map<string, LimitPoolMember[]>();
  for (const account of accounts) {
    for (const read of account.limits.windows) {
      const key = `${read.kind}:${read.id}`;
      const member = poolMember(account, read, now);
      const list = byKey.get(key);
      if (list) list.push(member);
      else byKey.set(key, [member]);
    }
  }
  const pools = [...byKey.values()].map((members): LimitPoolWindow => {
    const memberByAccount = new Map(members.map((member) => [member.account.key, member]));
    const first = members[0]!.window;
    const usedPercent = members.reduce((sum, m) => sum + m.window.usedPercent, 0) / members.length;
    // Pace compares spend against the clock, so it is judged only over the
    // members that have a clock; a window with no reset would otherwise
    // count as spend with no time elapsed and skew the verdict.
    const timed = members.flatMap((m) => {
      const share = elapsedShare(m.window, now);
      return share === null ? [] : [{ used: m.window.usedPercent, elapsed: share }];
    });
    const timedUsed = timed.reduce((sum, t) => sum + t.used, 0) / timed.length;
    const meanElapsed =
      timed.length > 0 ? timed.reduce((sum, t) => sum + t.elapsed, 0) / timed.length : null;
    const resets = members
      .flatMap((member) => {
        const at = resetMillis(member.window);
        return at === null
          ? []
          : [
              {
                member,
                at,
                restoresPercent: Math.round(member.window.usedPercent / members.length),
              },
            ];
      })
      .sort((left, right) => left.at - right.at);
    return {
      id: first.id,
      kind: first.kind,
      label: first.label,
      members,
      columns: accounts.map(
        (account) => memberByAccount.get(account.key) ?? { account, window: null },
      ),
      usedPercent: Math.round(usedPercent),
      remainingPercent: Math.round(100 - usedPercent),
      pace: meanElapsed === null ? null : paceOfShares(timedUsed, meanElapsed),
      resets,
    };
  });
  return pools.sort((left, right) => WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind]);
}

/**
 * A window whose reset has passed since it was read is open again: counting
 * the old spend would understate the pool and promise a refill that already
 * happened.
 */
function poolMember(
  account: LimitAccount,
  window: ServerProviderUsageWindow,
  now: number,
): LimitPoolMember {
  const at = resetMillis(window);
  if (at === null || at > now) return { account, window };
  const { resetsAt: _passed, ...rest } = window;
  return { account, window: { ...rest, usedPercent: 0 }, resetSinceRead: true };
}

/** The one-line status under a provider heading when there are no bars to draw. */
export function limitsNotice(limits: ServerProviderUsageLimits): string | null {
  if (limits.unavailable?.reason === "unsupported") {
    return limits.unavailable.message ?? "This account has no subscription limits.";
  }
  if (limits.unavailable?.reason === "probeFailed") {
    return limits.unavailable.message ?? "Could not read limits.";
  }
  const balance = limits.deepSeekBalance;
  if (limits.windows.length === 0 && balance) {
    const amounts = balance.balances
      .map(({ currency, total }) => `${total} ${currency}`)
      .join(", ");
    return [
      balance.isAvailable ? null : "DeepSeek reports this balance is unavailable for use.",
      amounts ? `Balance ${amounts}.` : null,
      "DeepSeek bills per token and reports no token limit.",
    ]
      .filter(Boolean)
      .join(" ");
  }
  return limits.windows.length === 0 ? "No limits reported." : null;
}

/** Quota left in the window, 0..100. Bars and labels show what remains, as Codex does. */
export function remainingPercent(window: ServerProviderUsageWindow): number {
  return Math.round(100 - Math.max(0, Math.min(100, window.usedPercent)));
}

function resetMillis(window: ServerProviderUsageWindow): number | null {
  if (window.resetsAt === undefined) return null;
  const at = Date.parse(window.resetsAt);
  return Number.isFinite(at) ? at : null;
}

/** Elapsed share of the window, 0..1, or null when its length or reset is unknown. */
export function elapsedShare(window: ServerProviderUsageWindow, now: number): number | null {
  const resetsAt = resetMillis(window);
  if (resetsAt === null || window.windowDurationMins === undefined) return null;
  const length = window.windowDurationMins * MINUTE;
  if (length <= 0) return null;
  return Math.max(0, Math.min(1, (length - (resetsAt - now)) / length));
}

export type LimitPace = "ahead" | "on" | "under";

/**
 * Usage against the clock. Spending evenly leaves the same share of quota as
 * there is time left in the window; within five points of that counts as on
 * pace, further ahead means the window may run dry first.
 */
export function paceOf(window: ServerProviderUsageWindow, now: number): LimitPace | null {
  const elapsed = elapsedShare(window, now);
  return elapsed === null ? null : paceOfShares(window.usedPercent, elapsed);
}

function paceOfShares(usedPercent: number, elapsed: number): LimitPace {
  const gap = usedPercent - elapsed * 100;
  if (gap > 5) return "ahead";
  if (gap < -5) return "under";
  return "on";
}

/** `2h 13m`, `3d 4h`, `12m`. */
export function formatDuration(ms: number): string {
  const remaining = Math.max(0, ms);
  const days = Math.floor(remaining / DAY);
  const hours = Math.floor((remaining % DAY) / HOUR);
  const minutes = Math.floor((remaining % HOUR) / MINUTE);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** `resets in 2h 13m`, or null when the window has no reset. */
export function formatResetsIn(window: ServerProviderUsageWindow, now: number): string | null {
  const resetsAt = resetMillis(window);
  if (resetsAt === null) return null;
  return resetsAt <= now ? "resets now" : `resets in ${formatDuration(resetsAt - now)}`;
}

/** Limit commands are served by Studio from the same snapshots as Usage → Limits. */
export const USAGE_LIMITS_COMMAND = {
  name: "usage-limits",
  description: "Show this provider's usage limits",
} satisfies ServerProviderSlashCommand;

/** Handled by the client without sending a turn; anything with arguments stays an ordinary prompt. */
export function isUsageLimitsCommand(prompt: string): boolean {
  return prompt.trim().toLowerCase() === "/usage-limits";
}

/**
 * Whether Limits has anything to say about this driver. A source that failed to
 * read keeps no accounts, so its error counts for every driver rather than
 * disappearing until the next successful refresh.
 */
export function hasProviderUsageLimits(
  driver: ServerProvider["driver"],
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  /** An open model on Claude Code answers only for its own vendor, as the report does. */
  openModelPreset?: string | undefined,
): boolean {
  const sameVendor = (provider: ServerProvider) =>
    provider.driver === driver && provider.openModelPreset === openModelPreset;
  if (providersWithLimits(providers).some(sameVendor)) return true;
  // Hub accounts and their errors are subscriptions, never an open model's.
  if (openModelPreset) return false;
  return sources.some(
    (source) =>
      source.accounts.some((account) => account.driver === driver) ||
      (source.error !== undefined && source.accounts.length === 0),
  );
}

/**
 * The drivers a set of sources would offer the command to, where a source that
 * failed to read counts for every driver. Two snapshots with the same coverage
 * need no catalog republish, however much their quotas moved.
 */
export function sameUsageLimitCommandCoverage(
  previous: UsageLimitSourceSnapshots,
  next: UsageLimitSourceSnapshots,
): boolean {
  const coverage = (sources: UsageLimitSourceSnapshots) =>
    new Set(
      sources.flatMap((source) =>
        source.error !== undefined && source.accounts.length === 0
          ? ["*"]
          : source.accounts.map((account) => String(account.driver)),
      ),
    );
  const before = coverage(previous);
  const after = coverage(next);
  return before.size === after.size && [...before].every((driver) => after.has(driver));
}

/** Advertise on workspace catalogs too, which replace the global command list. */
export function withUsageLimitsCommands(
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
): ServerProvider[] {
  return providers.map((provider) => {
    if (!hasProviderUsageLimits(provider.driver, providers, sources, provider.openModelPreset))
      return provider;
    const commands = (items: readonly ServerProviderSlashCommand[]) => [
      ...items.filter((command) => command.name !== USAGE_LIMITS_COMMAND.name),
      USAGE_LIMITS_COMMAND,
    ];
    return {
      ...provider,
      slashCommands: commands(provider.slashCommands),
      ...(provider.workspaceSnapshots
        ? {
            workspaceSnapshots: provider.workspaceSnapshots.map((snapshot) => ({
              ...snapshot,
              slashCommands: commands(snapshot.slashCommands),
            })),
          }
        : {}),
    };
  });
}

/** A point-in-time report; never refreshes or guesses which pooled account serves a turn. */
export function collectProviderUsageLimits(
  instanceId: ProviderInstanceId,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): UsageLimitsReport | null {
  const selected = providers.find((provider) => provider.instanceId === instanceId);
  if (
    !selected ||
    !hasProviderUsageLimits(selected.driver, providers, sources, selected.openModelPreset)
  )
    return null;
  // One report per vendor: a DeepSeek route and a Claude subscription share a driver, not an account.
  const native = providersWithLimits(providers).filter(
    (provider) =>
      provider.driver === selected.driver && provider.openModelPreset === selected.openModelPreset,
  );
  const nativeAccounts = new Set(
    native.flatMap((provider) => {
      const key = providerAccountKey(provider);
      return key && provider.usageLimits?.windows.length && !provider.usageLimits.unavailable
        ? [key]
        : [];
    }),
  );
  const accounts: Array<UsageLimitsReport["accounts"][number]> = [];
  const notices: string[] = [];
  for (const provider of native) {
    if (!provider.usageLimits) continue;
    const key = providerAccountKey(provider);
    const hubCredits = sources
      .flatMap((source) => source.accounts.map((account) => ({ source, account })))
      .filter(
        ({ account }) =>
          key !== null &&
          accountKey(account.driver, account.email, account.usageLimits) === key &&
          account.usageLimits.resetCredits &&
          !limitsNotice(account.usageLimits),
      )
      .sort(
        (a, b) =>
          Date.parse(b.account.usageLimits.checkedAt) - Date.parse(a.account.usageLimits.checkedAt),
      )[0];
    // Two independent decisions. Which balance to *display* follows whichever
    // snapshot is fresher. Which path to *redeem through* always prefers the
    // hub, because only the hub path clears the routing cooldown it holds for
    // that account; redeeming natively against the same account resets the
    // subscription upstream but leaves the hub refusing to route to it until
    // its own cooldown expires. A hub credit id that a fresher native redeem
    // already spent comes back as `alreadyRedeemed`, which still clears the
    // cooldown, so preferring it is safe even when the hub snapshot is stale.
    const hubCreditId = hubCredits?.account.usageLimits.resetCredits?.nextCreditId;
    const showHubCredits =
      hubCredits &&
      (!provider.usageLimits.resetCredits ||
        Date.parse(hubCredits.account.usageLimits.checkedAt) >
          Date.parse(provider.usageLimits.checkedAt));
    accounts.push({
      id: provider.instanceId,
      driver: provider.driver,
      label: `${provider.displayName?.trim() || String(provider.driver)} [${provider.instanceId}]`,
      ...(provider.auth.label ? { plan: provider.auth.label } : {}),
      instanceId: provider.instanceId,
      ...(provider.openModelPreset ? { openModelPreset: provider.openModelPreset } : {}),
      resetCreditInput:
        hubCreditId && hubCredits
          ? {
              sourceId: hubCredits.source.id,
              accountId: hubCredits.account.id,
              creditId: hubCreditId,
            }
          : { instanceId: provider.instanceId },
      ...(provider.displayName ? { displayName: provider.displayName } : {}),
      ...(provider.accentColor ? { accentColor: provider.accentColor } : {}),
      ...(provider.auth.email ? { email: provider.auth.email } : {}),
      limits: showHubCredits
        ? { ...provider.usageLimits, resetCredits: hubCredits.account.usageLimits.resetCredits }
        : provider.usageLimits,
    });
  }
  for (const source of sources) {
    // Hub accounts are subscriptions; an open-model route has none.
    const matching = selected.openModelPreset
      ? []
      : source.accounts.filter((account) => account.driver === selected.driver);
    for (const account of matching) {
      const key = accountKey(account.driver, account.email, account.usageLimits);
      if (key && nativeAccounts.has(key)) continue;
      accounts.push({
        id: `${source.id}:${account.id}`,
        driver: account.driver,
        label: `${source.label} · ${account.id}`,
        sourceLabel: "CLI Proxy",
        ...(account.usageLimits.resetCredits?.nextCreditId
          ? {
              resetCreditInput: {
                sourceId: source.id,
                accountId: account.id,
                creditId: account.usageLimits.resetCredits.nextCreditId,
              },
            }
          : {}),
        ...(account.plan ? { plan: account.plan } : {}),
        ...(account.email ? { email: account.email } : {}),
        limits: account.usageLimits,
      });
    }
    // A source that failed to read has no accounts left to match on, so its
    // error is reported to every provider rather than silently dropped.
    if (
      source.error &&
      !selected.openModelPreset &&
      (matching.length > 0 || source.accounts.length === 0)
    ) {
      notices.push(`${source.label}: ${source.error}`);
    }
  }
  return { createdAt: DateTime.formatIso(DateTime.makeUnsafe(now)), accounts, notices };
}
