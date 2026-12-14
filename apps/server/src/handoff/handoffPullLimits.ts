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

/**
 * Tracks caller mode caps for in-flight agent-initiated handoff pulls.
 * Multiple concurrent pulls for the same source thread keep distinct entries
 * so overlapping completions cannot overwrite or leave stale limits behind.
 */
export const makePullLimits = () => {
  const active = new Map<string, Set<DispatchModes>>();
  return {
    withLimits: <A, E, R>(
      key: PullLimitKey,
      limits: DispatchModes,
      effect: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E, R> => {
      const id = incomingKey(key.sourceEnvironmentId, key.sourceThreadId);
      return Effect.acquireUseRelease(
        Effect.sync(() => {
          const entry: DispatchModes = {
            runtimeMode: limits.runtimeMode,
            interactionMode: limits.interactionMode,
          };
          let entries = active.get(id);
          if (entries === undefined) {
            entries = new Set();
            active.set(id, entries);
          }
          entries.add(entry);
          return entry;
        }),
        () => effect,
        (entry) =>
          Effect.sync(() => {
            const entries = active.get(id);
            if (entries === undefined) return;
            entries.delete(entry);
            if (entries.size === 0) active.delete(id);
          }),
      );
    },
    check: (
      caller: { readonly sourceEnvironmentId: EnvironmentId },
      req: { readonly sourceThreadId: ThreadId },
      runtimeMode: RuntimeMode,
      detail: { readonly interactionMode: ProviderInteractionMode },
    ): string | undefined => {
      const entries = active.get(incomingKey(caller.sourceEnvironmentId, req.sourceThreadId));
      if (entries === undefined) return undefined;
      for (const limits of entries) {
        if (
          exceededDispatchModeLimit(limits, {
            runtimeMode,
            interactionMode: detail.interactionMode,
          }) !== undefined
        ) {
          return `Thread ${req.sourceThreadId} runs at ${runtimeMode}/${detail.interactionMode}, which exceeds this caller's ${limits.runtimeMode}/${limits.interactionMode} limits.`;
        }
      }
      return undefined;
    },
  };
};
