/**
 * ModUsageSummary - what a mod with `usage:read` sees of subscription usage.
 *
 * Built from the provider snapshots this server already publishes to its
 * clients. Every field is picked by name and bounded here: a provider
 * snapshot also carries the label the person gave the instance, the account's
 * email and login, plan, credits, opaque account and credential identifiers
 * and home paths, and none of those may reach a mod.
 *
 * @module ModUsageSummary
 */
import {
  clipModText,
  MOD_USAGE_MAX_PROVIDERS,
  MOD_USAGE_MAX_WINDOWS,
  MOD_USAGE_NAME_LENGTH,
  PROVIDER_DISPLAY_NAMES,
  type ModUsageProvider,
  type ModUsageResult,
  type ModUsageWindow,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

/** The parts of a provider snapshot the summary reads; nothing else is touched. */
export interface ModUsageProviderInput {
  readonly driver: string;
  readonly enabled: boolean;
  readonly availability?: string | undefined;
  readonly auth: { readonly status: string };
  readonly usageLimits?:
    | {
        readonly windows: ReadonlyArray<{
          readonly kind: string;
          readonly label: string;
          readonly usedPercent: number;
          readonly resetsAt?: string | undefined;
        }>;
      }
    | undefined;
}

const WINDOW_KINDS = ["session", "weekly", "monthly", "other"] as const;

/** An address, or anything shaped like a folder: a name a person typed may hold either. */
const IDENTIFYING = /@|[\\/]/u;

/** A window label safe to show a mod, or null when it could name an account or a place. */
const safeName = (value: string | undefined): string | null => {
  // Checked before the cut, so a clipped address cannot pass as a plain word.
  if (value === undefined || IDENTIFYING.test(value)) return null;
  const text = clipModText(value, MOD_USAGE_NAME_LENGTH);
  return text.length === 0 ? null : text;
};

/** A reset time re-written from its instant, so no other text can ride in it. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})$/u;
const isoOrNull = (value: string | undefined): string | null => {
  // `Date.parse` alone reads a date out of almost any text with digits in it.
  if (value === undefined || !ISO_TIME.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? DateTime.formatIso(DateTime.makeUnsafe(ms)) : null;
};

const percent = (value: number): number =>
  Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value * 10) / 10)) : 0;

const signedIn = (status: string): boolean | null =>
  status === "authenticated" ? true : status === "unauthenticated" ? false : null;

function usageWindows(input: ModUsageProviderInput): ReadonlyArray<ModUsageWindow> {
  const windows: ModUsageWindow[] = [];
  for (const window of input.usageLimits?.windows ?? []) {
    if (windows.length >= MOD_USAGE_MAX_WINDOWS) break;
    const kind = WINDOW_KINDS.find((candidate) => candidate === window.kind) ?? "other";
    windows.push({
      kind,
      label: safeName(window.label) ?? kind,
      usedPercent: percent(window.usedPercent),
      resetsAt: isoOrNull(window.resetsAt),
    });
  }
  return windows;
}

const UNKNOWN_PROVIDER = "Provider";

/**
 * A name per provider from its kind alone: "Claude", then "Claude 2" for a
 * second sign-in of the same kind. The label a person gave an instance
 * ("Claude - Work", "Codex (Acme)") names an account, so it is never read.
 */
function providerNames(providers: ReadonlyArray<ModUsageProviderInput>): ReadonlyArray<string> {
  const seen = new Map<string, number>();
  return providers.map((provider) => {
    const base =
      (PROVIDER_DISPLAY_NAMES as Readonly<Record<string, string | undefined>>)[provider.driver] ??
      UNKNOWN_PROVIDER;
    const nth = (seen.get(base) ?? 0) + 1;
    seen.set(base, nth);
    return nth === 1 ? base : `${base} ${nth}`;
  });
}

/** Usage of every provider that is on, in the order the server lists them. */
export function buildModUsageSummary(
  providers: ReadonlyArray<ModUsageProviderInput>,
): ModUsageResult {
  const live = providers.filter(
    (provider) => provider.enabled && provider.availability !== "unavailable",
  );
  const rows: ModUsageProvider[] = [];
  const shown = live.slice(0, MOD_USAGE_MAX_PROVIDERS);
  const names = providerNames(shown);
  for (const [index, provider] of shown.entries()) {
    const windows = usageWindows(provider);
    const fullest = windows.reduce<ModUsageWindow | null>(
      (top, window) => (top === null || window.usedPercent > top.usedPercent ? window : top),
      null,
    );
    rows.push({
      name: names[index] ?? UNKNOWN_PROVIDER,
      signedIn: signedIn(provider.auth.status),
      usedPercent: fullest?.usedPercent ?? null,
      resetsAt: fullest?.resetsAt ?? null,
      windows,
    });
  }
  return { providers: rows, truncated: live.length > MOD_USAGE_MAX_PROVIDERS };
}
