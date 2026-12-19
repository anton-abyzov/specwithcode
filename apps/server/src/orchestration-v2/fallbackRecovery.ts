import type {
  CommandId,
  OrchestrationV2Command,
  ProviderInstanceId,
  ServerProvider,
  ThreadId,
} from "@specweave-studio/contracts";
import {
  FALLBACK_USAGE_MAX_AGE_MS,
  fallbackUsageMaxAgeMs,
  isPerTokenProvider,
  reportsNoUsage,
} from "@specweave-studio/shared/providerFallback";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

/** The worker owns the return policy. Client intake only tells it about a fresh send. */
type BeforeSend = (threadId: ThreadId, commandId: CommandId) => Effect.Effect<void>;
export const FallbackBeforeSend = Context.Reference<Ref.Ref<BeforeSend>>(
  "persi/orchestration-v2/FallbackBeforeSend",
  { defaultValue: () => Ref.makeUnsafe<BeforeSend>(() => Effect.void) },
);

export function followsRecoveredModel(command: OrchestrationV2Command) {
  return (
    command.type === "message.dispatch" &&
    command.createdBy === "user" &&
    (command.creationSource === "web" || command.creationSource === "mobile") &&
    command.dispatchMode.type === "start_immediately" &&
    (!command.deliveryIntent || command.deliveryIntent === "auto") &&
    !command.scheduledTaskId &&
    !command.notification &&
    !command.delegatedCompletion &&
    !command.restartContinuationOfRunId &&
    !command.usageLimitContinuationOfRunId &&
    !command.startOnly &&
    command.authorityEndsAt === undefined &&
    command.modelSelection === undefined &&
    !command.manualCodexCreditIntent &&
    !command.manualContinuationOfRunId &&
    !command.sourcePlanRef &&
    !command.text.trimStart().startsWith("/")
  );
}

export function needsUsageRead(provider: ServerProvider, now: number): boolean {
  if (
    !provider.enabled ||
    !provider.installed ||
    provider.auth.status !== "authenticated" ||
    isPerTokenProvider(provider) ||
    reportsNoUsage(provider)
  )
    return false;
  const limits = provider.usageLimits;
  const at = Date.parse(limits?.nativeAllowanceObservedAt ?? limits?.checkedAt ?? "");
  return !Number.isFinite(at) || at > now || now - at > fallbackUsageMaxAgeMs(provider);
}

/**
 * Ask the normal resolver which stale source could beat an already verified
 * choice. Only the instance id escapes the probe. Authorization and dispatch
 * always use the real registry after refreshing.
 */
export function higherStaleSources(
  providers: ReadonlyArray<ServerProvider>,
  now: number,
  current: ProviderInstanceId,
  selected: ProviderInstanceId,
  pick: (list: ReadonlyArray<ServerProvider>) => ProviderInstanceId | undefined,
): ReadonlyArray<ServerProvider> {
  const checkedAt = DateTime.formatIso(DateTime.makeUnsafe(now));
  return providers.filter((provider) => {
    if (
      provider.instanceId === current ||
      provider.instanceId === selected ||
      !needsUsageRead(provider, now)
    )
      return false;
    const ready: ServerProvider = {
      ...provider,
      usageLimits: {
        checkedAt,
        windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 0 }],
      },
    };
    return pick(providers.map((p) => (p === provider ? ready : p))) === provider.instanceId;
  });
}

/** Share a bounded refresh between a send and any number of background sweeps. */
export const makeUsageReader = <E>(
  refresh: (id: ProviderInstanceId) => Effect.Effect<unknown, E>,
) => {
  const reads = new Map<ProviderInstanceId, { at: number; pending: Effect.Effect<void> | null }>();
  return (id: ProviderInstanceId, now: number) =>
    Effect.gen(function* () {
      const read = yield* Effect.cached(
        Effect.suspend(() => refresh(id)).pipe(
          Effect.timeoutOption("3 seconds"),
          Effect.asVoid,
          Effect.catchCause(() => Effect.void),
        ),
      );
      const prior = reads.get(id);
      if (prior && now - prior.at < FALLBACK_USAGE_MAX_AGE_MS) {
        if (!prior.pending) return false;
        yield* prior.pending;
        return true;
      }
      const entry = { at: now, pending: read as Effect.Effect<void> | null };
      reads.set(id, entry);
      yield* read.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            entry.pending = null;
          }),
        ),
      );
      return true;
    });
};
