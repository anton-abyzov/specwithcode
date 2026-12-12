import {
  ModelSelection,
  TurnTokenUsage,
  UsageReadError,
  type ProviderInstanceConfig,
  type UsageProviderKind,
  type UsageSource,
  type UsageSummaryInput,
  isLocalDeepSeekHarnessCommand,
  GITHUB_COPILOT_AGENT_ID,
  officialAcpRegistryIconUrlForAgentId,
  resolveOfficialAcpRegistryIconUrl,
} from "@specweave-studio/contracts";
import { openModelPresetOfEnvironment } from "@specweave-studio/shared/openModelPresets";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { makeDayFormatter, type UsageAggregator } from "./usageAggregation.ts";
import { speedOf } from "./projectUsageAggregation.ts";

type Instances = Readonly<Record<string, ProviderInstanceConfig>>;
export function deepSeekInstance(instances: Instances, id: string): boolean {
  const instance = instances[id];
  return instance
    ? instance.driver === "claudeAgent" &&
        openModelPresetOfEnvironment(instance.environment)?.id === "deepseek"
    : id === "claudeAgent_deepseek";
}

export function reportingDriver(
  instances: Instances,
  id: string,
  storedDriver?: string | null,
): string {
  if (deepSeekInstance(instances, id)) return "deepseek";
  const instance = instances[id];
  const config = instance?.config as { commandPath?: string } | undefined;
  if (
    instance?.driver === "acpRegistry" &&
    typeof config?.commandPath === "string" &&
    isLocalDeepSeekHarnessCommand(config.commandPath)
  )
    return "deepseek";
  // Attempts usually name an instance. Provider threads retain its driver after removal.
  if (storedDriver && storedDriver !== id) return storedDriver;
  if (instance) return instance.driver;
  if (id.startsWith("acpRegistry_")) return "acpRegistry";
  return /^(claudeAgent|codex|grok|opencode|antigravity|muse)_\d+$/.exec(id)?.[1] ?? id;
}

export function recordedKind(
  instances: Instances,
  id: string,
  storedDriver?: string | null,
): UsageProviderKind | null {
  const instance = instances[id];
  const driver = reportingDriver(instances, id, storedDriver);
  if (driver === "deepseek") return "deepseek";
  if (["claudeAgent", "codex", "grok", "opencode", "antigravity"].includes(driver)) return null;
  const config = instance?.config as { agentId?: string; commandPath?: string } | undefined;
  if (driver === "acpRegistry" || id.startsWith("acpRegistry_")) {
    if (
      config?.agentId === GITHUB_COPILOT_AGENT_ID ||
      (!instance && /^acpRegistry_github_copilot(_\d+)?$/.test(id))
    )
      return "copilot";
    if (
      config?.agentId === "gemini" ||
      config?.agentId === "gemini-cli" ||
      (!instance && /^acpRegistry_gemini_cli(_\d+)?$/.test(id))
    )
      return "gemini";
    if (config?.agentId === "devin" || /^acpRegistry_devin(_\d+)?$/.test(id)) return "devin";
  }
  return driver === "muse" ? "muse" : "other";
}

export interface RecordedTurn {
  id: string;
  instance: string;
  thread: string;
  at: string;
  usage: string | null;
  selection: string | null;
  native: string | null;
  nativeTurn: string | null;
  project?: string | null;
  driver?: string | null;
}

const decodeUsage = Schema.decodeUnknownOption(Schema.fromJsonString(TurnTokenUsage));
const decodeSelection = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));

/** Same identity as project usage. Imported copies can carry a new local turn id. */
export function* uniqueTurns(rows: readonly RecordedTurn[]) {
  const seen = new Set<string>();
  for (const row of rows) {
    const identity = JSON.stringify(
      row.native && row.nativeTurn
        ? [row.instance, row.native, row.nativeTurn]
        : [row.instance, row.id],
    );
    if (seen.has(identity)) continue;
    seen.add(identity);
    yield row;
  }
}

export function recordedSources(
  rows: readonly RecordedTurn[],
  instances: Instances,
  input: UsageSummaryInput,
  aggregator: UsageAggregator,
  hostId: string,
  stateDir: string,
  volumeId: string,
) {
  const day = makeDayFormatter(input.timeZone);
  const groups = new Map<
    string,
    {
      provider: UsageProviderKind;
      name: string;
      driver: string;
      iconUrl?: string;
      tokens: number;
      partial: number;
      missing: number;
      unpriced: number;
      turns: number;
      sessions: Set<string>;
    }
  >();
  const deepSeekSessions = new Set<string>();
  for (const row of uniqueTurns(rows)) {
    if (row.native && deepSeekInstance(instances, row.instance)) deepSeekSessions.add(row.native);
    const provider = recordedKind(instances, row.instance, row.driver);
    if (!provider) continue;
    const at = Date.parse(row.at);
    if (!Number.isFinite(at)) continue;
    if (
      input.resolution === "hour"
        ? at < Date.parse(input.sinceTime!) || at >= Date.parse(input.untilTime!)
        : day(at) < input.sinceDay || day(at) > input.untilDay
    )
      continue;
    const source = stateDir + "/recorded/" + volumeId + "/" + row.instance;
    const driver = reportingDriver(instances, row.instance, row.driver);
    const config = instances[row.instance]?.config as
      | { registryIconUrl?: unknown; agentId?: unknown; source?: unknown }
      | undefined;
    // Use the catalog identity even when the registry instance has a custom name.
    const iconUrl =
      driver === "acpRegistry" && config?.source !== "local"
        ? (resolveOfficialAcpRegistryIconUrl(
            typeof config?.registryIconUrl === "string" ? config.registryIconUrl : null,
          ) ??
          officialAcpRegistryIconUrlForAgentId(
            typeof config?.agentId === "string" ? config.agentId : null,
          ))
        : null;
    const group = groups.get(source) ?? {
      provider,
      driver,
      ...(iconUrl ? { iconUrl } : {}),
      name: instances[row.instance]?.displayName?.trim() || row.instance,
      tokens: 0,
      partial: 0,
      missing: 0,
      unpriced: 0,
      turns: 0,
      sessions: new Set<string>(),
    };
    groups.set(source, group);
    group.turns++;
    const usage = Option.getOrUndefined(decodeUsage(row.usage ?? ""));
    if (!usage || usage.usageStatus === "unavailable") {
      group.missing++;
      continue;
    }
    const selected = Option.getOrUndefined(decodeSelection(row.selection ?? ""));
    const selection = selected?.instanceId === row.instance ? selected : undefined;
    const inputTokens = usage.inputTokens ?? 0;
    const outputTokens = usage.outputTokens ?? 0;
    const cached = usage.cachedInputTokens ?? 0;
    const written = usage.cacheCreationTokens ?? 0;
    const validCache = cached + written <= inputTokens;
    const partial = usage.usageStatus !== "complete";
    if (
      !aggregator.add(
        {
          provider,
          timestampMs: at,
          model: selection?.model || "unknown",
          sessionId: row.thread,
          dedupeKey: null,
          reportedCostUsd: null,
          speed: selection ? speedOf(selection) : "standard",
          unpriceable:
            partial ||
            !selection ||
            !validCache ||
            usage.cachedInputTokens == null ||
            usage.cacheCreationTokens == null,
          totals: {
            uncachedInputTokens: validCache ? inputTokens - cached - written : inputTokens,
            cachedInputTokens: validCache ? cached : 0,
            cacheCreationTokens: validCache ? written : 0,
            outputTokens,
            reasoningTokens: usage.reasoningTokens ?? 0,
          },
        },
        source,
      )
    )
      continue;
    if (aggregator.lastUnpriced) group.unpriced++;
    if (partial) group.partial++;
    group.tokens += inputTokens + outputTokens;
    group.sessions.add(row.thread);
  }
  const sources: UsageSource[] = Array.from(
    groups,
    ([
      resolvedHomePath,
      { provider, driver, iconUrl, name, turns, partial, missing, unpriced, tokens, sessions },
    ]) => ({
      fingerprint: { hostId, provider, resolvedHomePath, volumeId },
      status: partial || missing ? "partial" : "ok",
      scannedFiles: 0,
      skippedFiles: 0,
      malformedRecords: 0,
      distinctSessions: sessions.size,
      message: null,
      recorded: {
        name,
        driver,
        ...(iconUrl ? { iconUrl } : {}),
        turns,
        partial,
        missing,
        unpriced,
        tokens,
      },
    }),
  );
  return { sources, deepSeekSessions };
}

export const readRecordedTurns = (sql: SqlClient.SqlClient, since: string, until: string) =>
  sql<RecordedTurn>`
    SELECT COALESCE(p.driver, a.provider) AS driver, t.project_id AS project, pt.provider_turn_id AS id, a.provider_instance_id AS instance, pt.thread_id AS thread,
      COALESCE(pt.completed_at,pt.started_at) AS at,
      json_extract(pt.payload_json,'$.turnTokenUsage') AS usage,
      json_extract(r.payload_json,'$.modelSelection') AS selection,
      json_extract(pt.payload_json,'$.nativeTurnRef.nativeId') AS nativeTurn,
      json_extract(a.payload_json,'$.nativeThreadId') AS native
    FROM orchestration_v2_projection_provider_turns pt
    JOIN orchestration_v2_projection_run_attempts a ON a.attempt_id=pt.run_attempt_id
    LEFT JOIN orchestration_v2_projection_provider_threads p ON p.provider_thread_id=pt.provider_thread_id
    LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id=pt.thread_id
    LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=a.run_id
    WHERE a.provider_instance_id IS NOT NULL AND a.provider_instance_id NOT IN ('claudeAgent','codex','grok','opencode','antigravity')
      AND COALESCE(pt.completed_at,pt.started_at) >= ${since}
      AND COALESCE(pt.completed_at,pt.started_at) < ${until}
  `.pipe(
    Effect.mapError(
      () =>
        new UsageReadError({
          reason: "scanFailed",
          detail: "Could not read recorded provider turns.",
        }),
    ),
  );

/** Ownership outlives a turn and is independent of the report window. */
export const deepSeekNativeIds = (sql: SqlClient.SqlClient, instances: Instances) => {
  const ids = [...new Set([...Object.keys(instances), "claudeAgent_deepseek"])].filter((id) =>
    deepSeekInstance(instances, id),
  );
  if (ids.length === 0) return Effect.succeed([]);
  return sql<{ native: string | null }>`
    SELECT json_extract(payload_json,'$.nativeThreadId') AS native
    FROM orchestration_v2_projection_run_attempts WHERE provider_instance_id IN ${sql.in(ids)}
    UNION
    SELECT json_extract(payload_json,'$.nativeThreadRef.nativeId') AS native
    FROM orchestration_v2_projection_provider_threads WHERE provider_instance_id IN ${sql.in(ids)}
  `.pipe(
    Effect.mapError(
      () =>
        new UsageReadError({
          reason: "scanFailed",
          detail: "Could not read DeepSeek session ownership.",
        }),
    ),
  );
};
