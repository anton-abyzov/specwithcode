import { OrchestratorMcpFailure, type ThreadId, type ProjectId } from "@specweave-studio/contracts";
import * as Semaphore from "effect/Semaphore";
import * as Effect from "effect/Effect";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import { topicOwner, topicRefusal } from "../project/coordinatorRouting.ts";

// One lock per thread, dropped when no call holds or waits on it.
export const makeThreadLock = () => {
  const locks = new Map<ThreadId, { readonly lock: Semaphore.Semaphore; users: number }>();
  return <A, E, R>(threadId: ThreadId, effect: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const entry = locks.get(threadId) ?? { lock: Semaphore.makeUnsafe(1), users: 0 };
        entry.users += 1;
        locks.set(threadId, entry);
        return entry;
      }),
      (entry) => entry.lock.withPermits(1)(effect),
      (entry) =>
        Effect.sync(() => {
          entry.users -= 1;
          if (entry.users === 0) locks.delete(threadId);
        }),
    );
};

const withTopicStartLock = makeThreadLock();

// All three local coordinator launch tools check the current projection inside
// the same critical section. Replays must reach the original command receipt.
export function guardTopicLaunch<A, E, R>(
  input: {
    threads: Pick<ThreadManagementServiceShape, "listProjectThreads">;
    parent: { id: ThreadId; projectId: ProjectId } | undefined;
    title: string | undefined;
    coordinator: boolean;
    threadId: ThreadId;
  },
  launch: Effect.Effect<A, E, R>,
) {
  const { parent, title } = input;
  if (!input.coordinator || !parent || !title) return launch;
  return withTopicStartLock(
    parent.id,
    Effect.gen(function* () {
      const peers = yield* input.threads
        .listProjectThreads({
          projectId: parent.projectId,
          includeSubagents: true,
        })
        .pipe(
          Effect.mapError(
            () =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: "Could not check topic ownership. Retry the same request.",
              }),
          ),
        );
      if (!peers.some((peer) => peer.id === input.threadId)) {
        const owner = topicOwner(parent, title, peers);
        if (owner)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: topicRefusal(owner),
          });
      }
      return yield* launch;
    }),
  );
}
