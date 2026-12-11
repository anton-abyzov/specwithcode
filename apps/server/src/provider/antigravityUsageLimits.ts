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

export function antigravityPlanLabel(meta: unknown): string | undefined {
  if (!Predicate.isObject(meta) || !Predicate.isObject(meta.antigravity)) return;
  const tier = meta.antigravity.tier;
  if (!Predicate.isObject(tier) || typeof tier.name !== "string") return;
  const name = tier.name.trim();
  return name && name.length <= 120 && !/\p{C}/u.test(name) ? name : undefined;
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
