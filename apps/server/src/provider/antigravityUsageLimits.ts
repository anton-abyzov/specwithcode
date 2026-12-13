import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import type { InitializeResponse } from "@specweave-studio/effect-acp/compat";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { makeUnavailableUsageLimits, makeUsageLimits } from "./providerUsageLimits.ts";

/** The first release whose `/usage` handler answers before model inference. */
export const ANTIGRAVITY_USAGE_MIN_VERSION = [1, 5, 2] as const;

function versionAtLeast(version: string, floor: ReadonlyArray<number>): boolean {
  const parts = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u.exec(version.trim());
  if (!parts) return false;
  for (let index = 0; index < floor.length; index++) {
    const part = Number(parts[index + 1]);
    if (part !== floor[index]) return part > floor[index]!;
  }
  return true;
}

/** Only dispatch the slash command on a release at or after the verified one. */
export function supportsAntigravityUsageCommand(
  initialize: InitializeResponse,
  advertised: boolean,
) {
  return (
    advertised &&
    initialize.agentInfo?.name === "antigravity-acp" &&
    versionAtLeast(initialize.agentInfo.version ?? "", ANTIGRAVITY_USAGE_MIN_VERSION)
  );
}

const normalizeModelName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/gu, "");

/**
 * `/usage` names each group's members by display name. Add the session's own
 * model value for each member whose display name matches, so a window applies
 * to the slug a turn actually runs.
 */
export function attachAntigravityModelSlugs(
  limits: ServerProviderUsageLimits,
  models: ReadonlyArray<{
    readonly slug: string;
    readonly name: string;
    readonly aliases?: ReadonlyArray<string> | undefined;
  }>,
): ServerProviderUsageLimits {
  if (models.length === 0) return limits;
  const byName = new Map<string, string[]>();
  for (const model of models) {
    // The default model's alias names it too, so a turn on the alias reads its group.
    const ids = [model.slug, ...(model.aliases ?? [])];
    for (const key of [normalizeModelName(model.name), normalizeModelName(model.slug)]) {
      if (!key) continue;
      byName.set(key, [...(byName.get(key) ?? []), ...ids]);
    }
  }
  let changed = false;
  const windows = limits.windows.map((window) => {
    if (!window.modelIds?.length) return window;
    const ids = [
      ...new Set(
        window.modelIds.flatMap((member) => [
          member,
          ...(byName.get(normalizeModelName(member)) ?? []),
        ]),
      ),
    ];
    if (ids.length === window.modelIds.length) return window;
    changed = true;
    return { ...window, modelIds: ids };
  });
  return changed ? { ...limits, windows } : limits;
}

/**
 * Binds `alias` (the provider default) to the windows of the model that
 * carries it after the manifest has picked the default. The session marks
 * whatever model it is on as the default, and `attachAntigravityModelSlugs`
 * runs before the manifest moves the alias, so without this a Claude session
 * would leave the Gemini default limited by the Claude group's quota.
 */
export function bindAntigravityDefaultAlias(
  limits: ServerProviderUsageLimits,
  models: ReadonlyArray<{
    readonly slug: string;
    readonly aliases?: ReadonlyArray<string> | undefined;
  }>,
  alias: string,
): ServerProviderUsageLimits {
  const target = models.find((model) => model.aliases?.includes(alias))?.slug;
  let changed = false;
  const windows = limits.windows.map((window) => {
    if (!window.modelIds?.length) return window;
    const others = window.modelIds.filter((id) => id !== alias);
    const ids = target !== undefined && others.includes(target) ? [...others, alias] : others;
    if (ids.length === window.modelIds.length && ids.every((id) => window.modelIds!.includes(id))) {
      return window;
    }
    changed = true;
    return { ...window, modelIds: ids };
  });
  return changed ? { ...limits, windows } : limits;
}

export function antigravityPlanLabel(meta: unknown): string | undefined {
  if (!Predicate.isObject(meta) || !Predicate.isObject(meta.antigravity)) return;
  const tier = meta.antigravity.tier;
  if (!Predicate.isObject(tier) || typeof tier.name !== "string") return;
  const name = tier.name.trim();
  return name && name.length <= 120 && !/\p{C}/u.test(name) ? name : undefined;
}

const USAGE_JSON_MEMBERS = /^Models within this group: ([^\r\n]+?)\.?$/u;

const usageText = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() && value.length <= max && !/\p{C}/u.test(value)
    ? value.trim()
    : undefined;

/**
 * Reads the Antigravity CLI's `agy usage --json` answer. Each group's buckets
 * bind to the models the group lists, so a spent Claude group limits only the
 * Claude rows. Anything unreadable is "usage unknown", never a failure.
 */
export function parseAntigravityUsageJson(
  output: string,
  checkedAt: string,
): ServerProviderUsageLimits {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    parsed = undefined;
  }
  const data =
    Predicate.isObject(parsed) && Predicate.isObject(parsed.command)
      ? parsed.command.data
      : undefined;
  const groups = Predicate.isObject(data) && Array.isArray(data.groups) ? data.groups : [];
  const windows = new Map<string, ServerProviderUsageWindow>();
  for (const entry of groups) {
    if (!Predicate.isObject(entry) || !Array.isArray(entry.buckets)) continue;
    const group = usageText(entry.name, 120);
    if (!group) continue;
    const listed = Array.isArray(entry.models)
      ? entry.models.map((member) => usageText(member, 120))
      : USAGE_JSON_MEMBERS.exec(usageText(entry.description, 2_000) ?? "")?.[1]?.split(",");
    const members = [
      ...new Set((listed ?? []).map((member) => member?.trim() ?? "").filter(Boolean)),
    ];
    for (const bucket of entry.buckets) {
      if (!Predicate.isObject(bucket)) continue;
      const fraction = bucket.remaining_fraction;
      if (typeof fraction !== "number" || !(fraction >= 0 && fraction <= 1)) continue;
      const name = usageText(bucket.name, 120) ?? usageText(bucket.window, 40);
      if (!name) continue;
      const window = usageText(bucket.window, 40)?.toLowerCase();
      const weekly = window === "weekly";
      const fiveHour = window === "5h";
      const reset =
        typeof bucket.reset_time === "string"
          ? DateTime.make(bucket.reset_time).pipe(
              Option.map(DateTime.formatIso),
              Option.getOrUndefined,
            )
          : undefined;
      const id = [group, usageText(bucket.id, 120) ?? name]
        .map((part) => encodeURIComponent(part.toWellFormed()))
        .join("/");
      const short = name.replace(/\s+limit remaining$/iu, "").trim() || name;
      windows.set(id, {
        id,
        kind: weekly ? "weekly" : fiveHour ? "session" : "other",
        ...(weekly ? { windowDurationMins: 10_080 } : fiveHour ? { windowDurationMins: 300 } : {}),
        modelScope: group,
        label: group + ": " + short,
        // A group that names no members binds to no model. Without the list
        // its scope ("Claude and GPT models") would be matched against model
        // slugs, and a spent group must never mark the whole source limited.
        modelIds: members,
        // Any quota left keeps the window under 100%.
        usedPercent:
          fraction > 0 && (1 - fraction) * 100 > 99
            ? Math.floor((1 - fraction) * 100)
            : Math.round((1 - fraction) * 100),
        ...(reset ? { resetsAt: reset } : {}),
      });
    }
  }
  if (windows.size) return makeUsageLimits({ checkedAt, windows: windows.values() });
  return makeUnavailableUsageLimits({
    checkedAt,
    reason: "probeFailed",
    message: "The Antigravity CLI returned no readable quota for this account.",
  });
}

/** Only read percentages from buckets under the Quota Limits heading. */
export function parseAntigravityQuota(
  report: string,
  checkedAt: string,
): ServerProviderUsageLimits {
  let group: string | undefined;
  let modelIds: string[] | undefined;
  let inLimits = false;
  const windows = new Map<string, ServerProviderUsageWindow>();
  for (const line of report.split(/\r?\n/u)) {
    if (line.startsWith("### ")) {
      inLimits = line === "### Quota Limits";
      group = undefined;
      modelIds = undefined;
      continue;
    }
    if (!inLimits) continue;
    if (line.startsWith("- ")) {
      modelIds = undefined;
      group = /^- \*\*([^*\r\n]{1,120})\*\*$/u.exec(line)?.[1]?.trim();
      continue;
    }
    if (!group) continue;
    const members = /^  \*\(Models within this group: ([^\r\n]+)\)\*$/u.exec(line)?.[1];
    if (members) {
      modelIds = [
        ...new Set(
          members
            .split(",")
            .map((member) => member.trim())
            .filter(Boolean),
        ),
      ];
      continue;
    }
    const bucket =
      /^  - \*\*([^*\r\n]{1,120}):\*\* (\d{1,3}(?:\.\d+)?)% remaining(?: \(resets ([^)]+)\))?$/u.exec(
        line,
      );
    if (!bucket) continue;
    const name = bucket[1]!.trim();
    const remaining = Number(bucket[2]);
    if (!name || remaining > 100) continue;
    const time = bucket[3];
    const reset =
      time && /^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{2}:\d{2} UTC$/u.test(time)
        ? DateTime.make(time.replace(/ UTC$/u, " GMT")).pipe(
            Option.map(DateTime.formatIso),
            Option.getOrUndefined,
          )
        : undefined;
    const id = [group, name].map((part) => encodeURIComponent(part.toWellFormed())).join("/");
    const weekly = /^weekly\b/iu.test(name);
    const fiveHour = /^five[ -]hour\b/iu.test(name);
    // "Weekly Limit Remaining" names the window, not what is left of it.
    const short = name.replace(/\s+limit remaining$/iu, "").trim() || name;
    windows.set(id, {
      id,
      kind: weekly ? "weekly" : fiveHour ? "session" : "other",
      ...(weekly ? { windowDurationMins: 10_080 } : fiveHour ? { windowDurationMins: 300 } : {}),
      modelScope: group,
      label: group + ": " + short,
      ...(modelIds?.length ? { modelIds } : {}),
      usedPercent: 100 - remaining,
      ...(reset ? { resetsAt: reset } : {}),
    });
  }
  if (windows.size) return makeUsageLimits({ checkedAt, windows: windows.values() });
  // Name only the kind of failure: the backend's own text may name a project.
  const failure = /^- Unable to retrieve quota status \(([^\r\n]{1,300})\)$/mu.exec(report)?.[1];
  const status = failure ? /\(HTTP (\d{3})\)/u.exec(failure)?.[1] : undefined;
  const cause = status
    ? `Google's quota service answered HTTP ${status}.`
    : failure && /^Network connection failed/u.test(failure)
      ? "Google's quota service could not be reached."
      : undefined;
  return makeUnavailableUsageLimits({
    checkedAt,
    reason: "probeFailed",
    message: cause
      ? `Antigravity could not read this account's quota. ${cause}`
      : "Antigravity returned no readable percentage limits for this account.",
  });
}
