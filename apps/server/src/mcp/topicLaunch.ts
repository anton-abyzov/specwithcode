import { OrchestratorMcpFailure, type ThreadId, type ProjectId } from "@specweave-studio/contracts";
import { RemoteWorkers } from "../fleet/RemoteWorkers.ts";
import * as Semaphore from "effect/Semaphore";
import * as Effect from "effect/Effect";
import type { ThreadManagementServiceShape } from "../orchestration-v2/ThreadManagementService.ts";
import { topicKey, topicOwner, topicRefusal } from "../project/coordinatorRouting.ts";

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
        const remote = yield* RemoteWorkers;
        const workers = yield* remote.workersForProject(parent.projectId);
        const match = workers.find(
          (worker) =>
            worker.callerThreadId === parent.id &&
            worker.state !== "disposed" &&
            topicKey(worker.title) === topicKey(title),
        );
        if (match)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              match.state === "stopped" || !match.threadRef
                ? "A remote topic with that title is stopped or has no confirmed destination. Respect Stop. Check its status before starting any replacement."
                : `A remote worker already owns that title. Check ${match.threadRef} with studio_thread_read and respect Stop. Use studio_thread_send for the same work, or a distinct title for different work.`,
          });
      }
      return yield* launch;
    }),
  );
}
