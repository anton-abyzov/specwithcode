import { latestRootProviderFailure } from "@specweave-studio/shared/orchestrationV2ThreadError";
import { isAdvisorGatewayFailure } from "./AdvisorGateway.ts";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2Run,
  OrchestrationV2ProviderFailure,
  OrchestrationV2TurnItem,
} from "@specweave-studio/contracts";
import { resolveAdvisor } from "@specweave-studio/shared/advisor";
import { fitCodexSpeed } from "@specweave-studio/shared/codexSpeed";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { fallbackSelectionKey } from "@specweave-studio/shared/providerFallback";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { WorkGrants } from "../fleet/WorkGrants.ts";
import { accountInGrant, projectInGrant } from "../fleet/workGrantPolicy.ts";
import { projectCompatibleProviders } from "../project/ProjectProviderCompatibility.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { LIMIT_SOURCE_BACKOFF_MS } from "./limitSourceHolds.ts";
import { simulatedUsageLimitInstances } from "./ProviderFailure.ts";
import { ProviderAdapterRegistryV2 } from "./ProviderAdapterRegistry.ts";
import { ProviderSessionManagerV2 } from "./ProviderSessionManager.ts";
import { ProjectStoreV2 } from "./ProjectStore.ts";
import { heldInstances, heldLimitSources } from "./UnopenableHolds.ts";

export const ProviderFallbackEnv = Context.Reference<Readonly<Record<string, string | undefined>>>(
  "@specweave-studio/server/orchestration-v2/ProviderFallbackWorker/Env",
  { defaultValue: () => process.env },
);

// Advisor children can be archived before the active-thread sweep sees them.
// Keep their refusals separately: the sweep replaces its own snapshot each time.
export const AdvisorLimits = Context.Reference<
  Map<string, { until: number; account?: string; reset?: number }>
>("persi/AdvisorLimits", { defaultValue: () => new Map() });

export const advisorHolds = (now: number) =>
  Effect.gen(function* () {
    const heldSelections = new Set(yield* heldLimitSources(now));
    const limits = yield* AdvisorLimits;
    const confirmedResets = new Map<string, number>();
    const limitedInstanceIds = yield* heldInstances(now);
    for (const [key, { until, account, reset }] of limits) {
      if (reset !== undefined && reset > now) confirmedResets.set(key, reset);
      if (until <= now) limits.delete(key);
      else if (account !== undefined) limitedInstanceIds.add(account);
      else heldSelections.add(key);
    }
    for (const id of simulatedUsageLimitInstances(yield* ProviderFallbackEnv))
      limitedInstanceIds.add(id);
    return { heldSelections, limitedInstanceIds, confirmedResets };
  });

export const makeAdvisorFallback = Effect.gen(function* () {
  const sessions = yield* ProviderSessionManagerV2;
  const adapters = yield* ProviderAdapterRegistryV2;
  const registry = yield* Effect.serviceOption(ProviderRegistry);
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  const projects = yield* ProjectStoreV2;
  const grants = yield* WorkGrants;
  return (
    parent: OrchestrationV2AppThread,
    run: OrchestrationV2Run,
    attempts: readonly OrchestrationV2Run[],
    failure: OrchestrationV2ProviderFailure,
    errors: readonly OrchestrationV2TurnItem[],
  ) =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      const nowMs = DateTime.toEpochMillis(now);
      if (Option.isNone(registry) || Option.isNone(settings)) return null;
      const catalog = yield* registry.value.getProviders;
      // Grok's rate_limit stop names no model window. The same account can
      // serve many Complex entries, so changing only its model is no escape.
      const grokAccounts = new Set(
        catalog.filter((p) => p.driver === "grok").map((p) => p.instanceId),
      );
      if (failure.class === "usage_limit") {
        const limits = yield* AdvisorLimits;
        const key = fallbackSelectionKey(run.modelSelection);
        const reset = Date.parse(failure.resetAt ?? "");
        const until =
          Number.isFinite(reset) && reset > nowMs
            ? reset
            : DateTime.toEpochMillis(run.completedAt ?? now) + LIMIT_SOURCE_BACKOFF_MS;
        limits.set(key, {
          ...(reset > nowMs ? { reset } : {}),
          until: Math.max(until, limits.get(key)?.until ?? 0),
          ...(grokAccounts.has(run.providerInstanceId) ? { account: run.providerInstanceId } : {}),
        });
      }
      const row = yield* projects.getShell(parent.projectId);
      if (Option.isNone(row)) return null;
      const project = row.value;
      const rule = resolveProjectSettings(
        yield* settings.value.getSettings,
        parent.projectId,
        project,
      ).settings;
      const providers = projectCompatibleProviders({
        project,
        providers: catalog,
        worker: true,
        cwd: parent.worktreePath ?? project.workspaceRoot,
        runtimePolicy: { runtimeMode: "approval-required", interactionMode: "default" },
      });
      const holds = yield* advisorHolds(nowMs);
      // Never revisit a source within one consult, even if a reset just passed.
      for (const attempt of attempts) {
        holds.heldSelections.add(fallbackSelectionKey(attempt.modelSelection));
        // A broken gateway rules out this account for the consult only.
        if (
          grokAccounts.has(attempt.providerInstanceId) ||
          isAdvisorGatewayFailure(latestRootProviderFailure(attempt, errors))
        )
          holds.limitedInstanceIds.add(attempt.providerInstanceId);
      }
      const capable = new Set(yield* adapters.list());
      for (const provider of providers)
        if (!capable.has(provider.instanceId)) holds.limitedInstanceIds.add(provider.instanceId);
      const origin = grants.enabled ? yield* grants.originOf(parent) : undefined;
      if (origin) {
        const grant = yield* grants.forCoordinator(origin.coordinatorEnvironmentId);
        if (
          grant.revoked ||
          !projectInGrant(grant.projects, grant.coordinatorEnvironmentId, project)
        )
          return null;
        for (const provider of providers)
          if (!accountInGrant(grant.accounts, provider.instanceId))
            holds.limitedInstanceIds.add(provider.instanceId);
      }
      // A busy CLI awaiting account replacement cannot take this consult.
      // Dispatch still rechecks under lock. Never retry a general dispatch
      // refusal, which can mean the user stopped the thread.
      for (;;) {
        const { advisor } = resolveAdvisor({
          providers,
          model: rule.advisor.model,
          origin: parent,
          longWaitFallback: rule.advisor.longWaitFallback,
          lanes: rule.modelLanes,
          sourceOrder: rule.defaultModelProviders,
          excludedModels: rule.providerLimitExcludedModels,
          thread: parent.modelSelection,
          nowMs,
          ...holds,
          automaticRetry: true,
        });
        if (!advisor) return null;
        if (
          !sessions.replacementPending ||
          !(yield* sessions.replacementPending(advisor.instanceId))
        )
          return fitCodexSpeed(advisor, providers);
        if (holds.limitedInstanceIds.has(advisor.instanceId)) return null;
        holds.limitedInstanceIds.add(advisor.instanceId);
      }
    });
});
