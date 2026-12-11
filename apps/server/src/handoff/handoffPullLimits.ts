import type {
  EnvironmentId,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import {
  type DispatchModes,
  exceededDispatchModeLimit,
} from "../orchestration-v2/DispatchModeLimit.ts";
import { incomingKey } from "./handoffState.ts";

export interface PullLimitKey {
  readonly sourceEnvironmentId: EnvironmentId;
  readonly sourceThreadId: ThreadId;
}

/** Tracks caller mode caps for in-flight agent-initiated handoff pulls. */
export const makePullLimits = () => {
  const active = new Map<string, DispatchModes>();
  return {
    withLimits: <A, E, R>(
      key: PullLimitKey,
      limits: DispatchModes,
      effect: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E, R> => {
      const id = incomingKey(key.sourceEnvironmentId, key.sourceThreadId);
      return Effect.acquireUseRelease(
        Effect.sync(() => {
          const previous = active.get(id);
          active.set(id, limits);
          return previous;
        }),
        () => effect,
        (previous) =>
          Effect.sync(() => {
            if (previous === undefined) active.delete(id);
            else active.set(id, previous);
          }),
      );
    },
    check: (
      caller: { readonly sourceEnvironmentId: EnvironmentId },
      req: { readonly sourceThreadId: ThreadId },
      runtimeMode: RuntimeMode,
      detail: { readonly interactionMode: ProviderInteractionMode },
    ): string | undefined => {
      const limits = active.get(incomingKey(caller.sourceEnvironmentId, req.sourceThreadId));
      if (
        limits === undefined ||
        exceededDispatchModeLimit(limits, {
          runtimeMode,
          interactionMode: detail.interactionMode,
        }) === undefined
      )
        return undefined;
      return `Thread ${req.sourceThreadId} runs at ${runtimeMode}/${detail.interactionMode}, which exceeds this caller's ${limits.runtimeMode}/${limits.interactionMode} limits.`;
    },
  };
};
