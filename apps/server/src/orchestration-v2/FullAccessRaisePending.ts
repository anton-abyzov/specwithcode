/**
 * The cards waiting when a thread enters Full access (1550 AC-10).
 *
 * Read inside the orchestrator while it decides `thread.runtime-mode.set`, so
 * the list matches the persisted order of commands: a card recorded before the
 * raise is in it, a card recorded after is not, whatever the clocks said.
 *
 * The provider's own subagents ask under their parent's mode, so their
 * waiting cards are judged by the parent's raise and listed with it.
 *
 * @module FullAccessRaisePending
 */
import type {
  OrchestrationV2AppThread,
  RuntimeMode,
  RuntimeRequestId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { entersFullAccess } from "./FullAccessRaise.ts";
import type { ProjectionStoreV2Error, ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/**
 * The ids of the cards waiting on `thread` and on its provider-native
 * subagents, or undefined when this mode change does not enter Full access.
 */
export const pendingAtFullAccessRaise = (
  store: Pick<ProjectionStoreV2Shape, "getThreadRecords">,
  thread: Pick<OrchestrationV2AppThread, "id" | "runtimeMode">,
  runtimeMode: RuntimeMode,
): Effect.Effect<ReadonlyArray<RuntimeRequestId> | undefined, ProjectionStoreV2Error> =>
  Effect.gen(function* () {
    if (!entersFullAccess(thread, runtimeMode)) return undefined;
    const own = yield* store.getThreadRecords(thread.id, ["runtimeRequests", "subagents"]);
    const children = new Set(
      own.subagents.flatMap((subagent) =>
        subagent.origin === "provider_native" &&
        subagent.childThreadId !== null &&
        subagent.childThreadId !== thread.id
          ? [subagent.childThreadId]
          : [],
      ),
    );
    const childRequests = yield* Effect.forEach(children, (childId) =>
      store.getThreadRecords(childId, ["runtimeRequests"]).pipe(
        Effect.map((records) => records.runtimeRequests),
        // A subagent whose thread was never stored has no card to wait. Any
        // other read failure fails the raise, so no card escapes the list.
        Effect.catchTag("ProjectionStoreThreadNotFoundError", () => Effect.succeed([])),
      ),
    );
    return [...own.runtimeRequests, ...childRequests.flat()]
      .filter((request) => request.status === "pending")
      .map((request) => request.id);
  });
