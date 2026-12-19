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
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";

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

/** Only the caller's wait is short. A slow driver can still update the
 * shared snapshot for the next sweep or send, within the worker's lifetime. */
export const makeUsageReader = <E>(
  refresh: (id: ProviderInstanceId) => Effect.Effect<unknown, E>,
  scope?: Scope.Scope,
) => {
  type Read = {
    at: number;
    running: boolean;
    wait: Effect.Effect<void> | null;
    wake?: Effect.Effect<void>;
  };
  const reads = new Map<ProviderInstanceId, Read>();
  // A send can proceed on its current model after the short wait. A stopped
  // thread choosing between targets needs a fresh sweep once the read ends.
  const result = (entry: Read, wake?: Effect.Effect<void>) => {
    if (entry.running && wake) {
      entry.wake = wake;
      return "pending" as const;
    }
    return true;
  };
  return (id: ProviderInstanceId, now: number, wake?: Effect.Effect<void>) =>
    Effect.gen(function* () {
      const prior = reads.get(id);
      if (prior && now >= prior.at && now - prior.at < FALLBACK_USAGE_MAX_AGE_MS) {
        if (!prior.running || (!prior.wait && !wake)) return false;
        if (prior.wait) yield* prior.wait;
        return result(prior, wake);
      }
      const entry: Read = { at: now, running: true, wait: null };
      const refreshOnce = Effect.suspend(() => refresh(id)).pipe(
        Effect.timeoutOption("60 seconds"),
        Effect.asVoid,
        Effect.catchCause(() => Effect.void),
        Effect.ensuring(
          Effect.suspend(() => {
            entry.running = false;
            entry.wait = null;
            return entry.wake ?? Effect.void;
          }),
        ),
      );
      // Start the worker-owned read before sharing its handle. A cancelled
      // send must release the short wait without cancelling the read itself.
      const fiber = yield* scope
        ? Effect.forkIn(refreshOnce, scope)
        : Effect.forkDetach(refreshOnce);
      const wait = Fiber.await(fiber).pipe(
        Effect.timeoutOption("3 seconds"),
        Effect.asVoid,
        Effect.ensuring(
          Effect.sync(() => {
            entry.wait = null;
          }),
        ),
      );
      entry.wait = wait;
      reads.set(id, entry);
      yield* wait;
      return result(entry, wake);
    });
};
