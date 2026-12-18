import {
  type ModelSelection,
  ProviderInstanceId,
  type ScheduledTask,
  type ScheduledTaskModelTrack,
  type ServerProvider,
  type TaskRoutingDecision,
  taskRoutingBilling,
} from "@specweave-studio/contracts";
import {
  isHeldSource,
  launchTrackLanes,
  providersForModel,
  withoutTrackUltracode,
  withRunnableTrackOptions,
} from "@specweave-studio/shared/modelTracks";
import {
  fallbackSelectionKey,
  isExcludedFallbackModel,
  normalizeModelKey,
  type ProviderFallbackRule,
} from "@specweave-studio/shared/providerFallback";
import { complexWorkEntries } from "@specweave-studio/shared/dailyContinuation";
import { unprovenBillingHold } from "@specweave-studio/shared/modelTrackRules";
import { compareModelVersions, modelFamily } from "@specweave-studio/shared/modelTiers";
import { billingOf } from "@specweave-studio/shared/taskRouting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as DateTime from "effect/DateTime";

type Routine = Pick<ScheduledTask, "modelPinned" | "modelTrack" | "ownThread"> & {
  readonly schedule: Pick<ScheduledTask["schedule"], "type">;
};

/** A reminder for an existing conversation keeps the person's choice. */
export function routineTrack(task: Routine, rule: ProviderFallbackRule | null) {
  if (task.modelPinned) return null;
  if (task.modelTrack && task.modelTrack !== "project") return task.modelTrack;
  if (rule?.threadModelMode !== "tracks") return null;
  return task.schedule.type === "once" && !task.ownThread ? null : "daily";
}

const listed = (provider: ServerProvider, slug: string) =>
  provider.models.find((model) => model.slug === slug || model.aliases?.includes(slug));

/** Even a named fallback may be a key, a paid router, or an unverified account. */
export function unattendedSource(provider: ServerProvider, slug: string, subscriptionOnly = false) {
  const billing = billingOf(provider, listed(provider, slug));
  const plan =
    provider.driver === "antigravity" &&
    ["oauth-personal", "oauth-business"].includes(provider.auth.type ?? "");
  return (
    !isHeldSource(provider, slug) &&
    unprovenBillingHold(provider, slug) === null &&
    (billing === "subscription" || (!subscriptionOnly && billing === "local") || plan)
  );
}

/** Build the order only. The scheduler's provider gate judges readiness and cooldowns. */
export function routineOrder(
  track: ScheduledTaskModelTrack,
  providers: readonly ServerProvider[],
  rule: ProviderFallbackRule,
  nowMs: number,
) {
  const order = rule.defaultModelProviders;
  const lanes = launchTrackLanes(rule.modelLanes, providers, order, nowMs);
  const light: ModelSelection[] = [];
  if (track === "lightweight") {
    for (const family of ["haiku", "sonnet"]) {
      const slugs = new Set(
        providers
          .flatMap((p) => p.models.filter((m) => !m.isLegacy).map((m) => m.slug))
          .filter((slug) => normalizeModelKey(slug).split("-").includes(family)),
      );
      const version = (slug: string) => modelFamily(slug)?.version ?? [];
      for (const model of [...slugs].sort((a, b) => compareModelVersions(version(b), version(a)))) {
        for (const { provider, slug } of providersForModel({
          providers,
          model: { slug: model },
          order,
        })) {
          if (!listed(provider, slug)?.isLegacy && unattendedSource(provider, slug, true))
            light.push({ instanceId: provider.instanceId, model: slug });
        }
      }
    }
  }
  const rows =
    track === "complex"
      ? // Complex, then the Daily entries that may take complex work while the
        // Daily fallback switch is on (1934).
        complexWorkEntries(lanes, providers)
      : track === "daily"
        ? lanes.routine
        : rule.providerLimitAction === "switch"
          ? [...light, ...lanes.routine]
          : light;
  const choices: ModelSelection[] = [];
  const seen = new Set<string>();
  for (const row of rows ?? []) {
    const source = providers.find((p) => p.instanceId === row.instanceId);
    if (!source || !listed(source, row.model) || !unattendedSource(source, row.model)) continue;
    if (isExcludedFallbackModel(rule.providerLimitExcludedModels, row.instanceId, row.model))
      continue;
    const key = fallbackSelectionKey({
      instanceId: row.instanceId,
      model: normalizeModelKey(row.model),
    });
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push(withoutTrackUltracode(withRunnableTrackOptions(row, providers)));
  }
  return choices;
}

export function routineDecision(
  track: ScheduledTaskModelTrack,
  baseline: ModelSelection,
  selection: ModelSelection,
  providers: readonly ServerProvider[],
  nowMs: number,
  reason: string,
): TaskRoutingDecision {
  const source = providers.find((p) => p.instanceId === selection.instanceId);
  const billing = billingOf(source, source && listed(source, selection.model));
  return {
    taskClass: "general",
    confidence: "high",
    moved: fallbackSelectionKey(baseline) !== fallbackSelectionKey(selection),
    tier: null,
    selection,
    baseline,
    escalation: null,
    billing: taskRoutingBilling(billing),
    modelBilling: billing,
    reason,
    signals: [`Routine track: ${track}`],
    ...(track === "lightweight"
      ? {}
      : { lane: track === "complex" ? ("complex" as const) : ("routine" as const) }),
    decidedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
  };
}

const HOUR = 60 * 60_000;
export const STOP_HISTORY_MS = 24 * HOUR;
export interface RoutineOutcome {
  readonly instanceId: string | null;
  readonly model: string | null;
  readonly completedAtMs: number | null;
  readonly status: string;
  readonly limitStop: boolean;
  readonly limitResetAtMs: number | null;
}

/** Newest first. A different model succeeding says nothing about this source.
 * A fresh percentage alone cannot overrule an actual refusal with no reset. */
export function routineCooldowns(rows: readonly RoutineOutcome[], nowMs: number) {
  const holds = new Map<string, number>();
  const consumed = new Set<string>();
  const strikes = new Map<string, { count: number; latest: number }>();
  for (const row of rows) {
    if (!row.instanceId || !row.model || row.completedAtMs === null || row.completedAtMs > nowMs)
      continue;
    const key = fallbackSelectionKey({
      instanceId: ProviderInstanceId.make(row.instanceId),
      model: normalizeModelKey(row.model),
    });
    if (consumed.has(key)) continue;
    if (row.status === "completed") {
      consumed.add(key);
    } else if (row.status === "failed" && row.limitStop) {
      if (row.limitResetAtMs !== null) {
        if (row.limitResetAtMs > nowMs) holds.set(key, row.limitResetAtMs);
        consumed.add(key);
      } else if (nowMs - row.completedAtMs < STOP_HISTORY_MS) {
        const last = strikes.get(key);
        strikes.set(key, {
          count: (last?.count ?? 0) + 1,
          latest: last?.latest ?? row.completedAtMs,
        });
      }
    }
  }
  for (const [key, { count, latest }] of strikes) {
    const until = latest + Math.min(5, 2 ** (count - 1)) * HOUR;
    if (until > nowMs) holds.set(key, Math.max(holds.get(key) ?? 0, until));
  }
  return holds;
}

/** Recent outcomes shared by scheduled dispatch and post-limit continuations. */
export const readRoutineOutcomes = Effect.fn("readRoutineOutcomes")(function* (
  nowMs: number,
  older: readonly { instanceId: string; stoppedAt: number }[] = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const epoch = (value: string | null) => {
    const ms = Date.parse(value ?? "");
    return Number.isFinite(ms) ? ms : null;
  };
  // A thread can be replaced, or run successfully on another account.
  // Read real stops first. Only look for successes if a source stopped.
  const historySince = DateTime.formatIso(DateTime.makeUnsafe(nowMs - STOP_HISTORY_MS));
  const stops = yield* sql<{
    instance_id: string;
    model: string;
    completed_at: string;
    reset_at: string | null;
  }>`
    SELECT run.provider_instance_id AS instance_id,json_extract(run.payload_json,'$.modelSelection.model') AS model,
      run.completed_at, MAX(json_extract(item.payload_json,'$.failure.resetAt')) AS reset_at
    FROM orchestration_v2_projection_runs run
    CROSS JOIN orchestration_v2_projection_turn_items item ON item.run_id=run.run_id AND item.type='error'
    WHERE run.status='failed' AND run.completed_at>=${historySince}
      AND json_extract(item.payload_json,'$.failure.class')='usage_limit'
    GROUP BY run.run_id
  `;
  // A destination may still remember an unexpired weekly limit. Include
  // that account when looking for later successes on other threads, even
  // on a day with no new stops. Keep the normal scan bounded to one day.
  const sources = new Set([
    ...stops.map((row) => row.instance_id),
    ...older.map((row) => row.instanceId),
  ]);
  const successSince =
    older.length === 0
      ? historySince
      : DateTime.formatIso(
          DateTime.makeUnsafe(
            Math.min(nowMs - STOP_HISTORY_MS, ...older.map((row) => row.stoppedAt)),
          ),
        );
  const successes =
    sources.size === 0
      ? []
      : yield* sql<{ instance_id: string; model: string; completed_at: string }>`
    SELECT provider_instance_id AS instance_id,json_extract(payload_json,'$.modelSelection.model') AS model,
      MAX(json_extract(payload_json,'$.startedAt')) AS completed_at
    FROM orchestration_v2_projection_runs
    WHERE status='completed' AND completed_at>=${successSince}
      AND provider_instance_id IN ${sql.in([...sources])}
    GROUP BY provider_instance_id,json_extract(payload_json,'$.modelSelection.model')
  `;
  return [
    ...stops.map((row) => ({
      ...row,
      status: "failed",
      limitStop: true,
      limitResetAtMs: epoch(row.reset_at),
    })),
    ...successes.map((row) => ({
      ...row,
      status: "completed",
      limitStop: false,
      limitResetAtMs: null,
    })),
  ]
    .map((row) => ({
      ...row,
      instanceId: row.instance_id,
      model: row.model,
      completedAtMs: epoch(row.completed_at),
    }))
    .sort((a, b) => (b.completedAtMs ?? 0) - (a.completedAtMs ?? 0));
});
