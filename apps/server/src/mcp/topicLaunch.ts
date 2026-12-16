import { OrchestratorMcpFailure, type ThreadId, type ProjectId } from "@specweave-studio/contracts";
import { RemoteWorkers } from "../fleet/RemoteWorkers.ts";
import * as Semaphore from "effect/Semaphore";
import * as Effect from "effect/Effect";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import { topicKey, topicOwner, topicRefusal } from "../project/coordinatorRouting.ts";

// Drop the lock when no call holds or waits on it.
export const makeThreadLock = () => {
  const locks = new Map<string, { readonly lock: Semaphore.Semaphore; users: number }>();
  return <A, E, R>(key: string, effect: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const entry = locks.get(key) ?? { lock: Semaphore.makeUnsafe(1), users: 0 };
        entry.users += 1;
        locks.set(key, entry);
        return entry;
      }),
      (entry) => entry.lock.withPermits(1)(effect),
      (entry) =>
        Effect.sync(() => {
          entry.users -= 1;
          if (entry.users === 0) locks.delete(key);
        }),
    );
};

const withTopicStartLock = makeThreadLock();

// All coordinator launch tools check the current projection inside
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
  const wanted = topicKey(title);
  if (!wanted) return launch;
  // A slow remote launch must not stall other topics on this coordinator.
  return withTopicStartLock(
    JSON.stringify([parent.id, wanted]),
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
        const remote = yield* RemoteWorkers;
        const workers = yield* remote.workersForProject(parent.projectId);
        const match = workers.find(
          (worker) =>
            worker.callerThreadId === parent.id &&
            worker.state !== "disposed" &&
            topicKey(worker.title) === wanted,
        );
        if (match)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              // The follower records a terminated run as idle with its last outcome.
              match.state === "stopped" ||
              match.lastStatus === "interrupted" ||
              match.lastStatus === "cancelled" ||
              !match.threadRef
                ? "A remote topic with that title is stopped or has no confirmed destination. Respect Stop. Do not resume or replace it without an explicit user request."
                : `A remote worker already owns that title. Check ${match.threadRef} with studio_thread_read and respect Stop. Use studio_thread_send for the same work, or a distinct title for different work.`,
          });
      }
      return yield* launch;
    }),
  );
}
