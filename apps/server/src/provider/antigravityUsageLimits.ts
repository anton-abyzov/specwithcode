import type {
  ServerProviderUsageLimits,
  ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import type { InitializeResponse } from "@specweave-studio/effect-acp/compat";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { makeUnavailableUsageLimits, makeUsageLimits } from "./providerUsageLimits.ts";

/** Only dispatch the slash command on a release whose local dispatch was verified. */
export function supportsAntigravityUsageCommand(
  initialize: InitializeResponse,
  advertised: boolean,
) {
  return (
    advertised &&
    initialize.agentInfo?.name === "antigravity-acp" &&
    initialize.agentInfo.version === "1.5.2"
  );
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
    windows.set(id, {
      id,
      kind: /weekly/i.test(name) ? "weekly" : /five hour/i.test(name) ? "session" : "other",
      modelScope: group,
      label: group + ": " + name,
      ...(modelIds?.length ? { modelIds } : {}),
      usedPercent: 100 - remaining,
      ...(reset ? { resetsAt: reset } : {}),
    });
  }
  return windows.size
    ? makeUsageLimits({ checkedAt, windows: windows.values() })
    : makeUnavailableUsageLimits({
        checkedAt,
        reason: "probeFailed",
        message: "Antigravity returned no readable percentage limits for this account.",
      });
}
