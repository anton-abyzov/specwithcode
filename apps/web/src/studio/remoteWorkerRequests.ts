import type { PreparedConnection } from "@specweave-studio/client-runtime/connection";
import type { ProjectId } from "@specweave-studio/contracts";
import {
  STUDIO_REMOTE_WORKER_BATCH_SIZE,
  type StudioFleetRemoteWorkersResult,
} from "@specweave-studio/contracts/studioFleet";
import * as Exit from "effect/Exit";
import { Atom, type AsyncResult } from "effect/reactivity";

export const REMOTE_WORKER_INTERVAL_MS = 10_000;

const documentHidden = () => typeof document !== "undefined" && document.hidden;

/**
 * Leave queued or in-flight reads alone until they have an answer. While the
 * window is hidden the next read waits, and runs as soon as it is visible.
 */
export function refreshRemoteWorkersAfterSettled<A, E>(
  source: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) {
  return Atom.transform(
    source,
    (get) => {
      const result = get(source);
      if (!result.waiting) {
        let stopWaiting: (() => void) | undefined;
        const timer = setTimeout(() => {
          if (!documentHidden()) return get.refresh(source);
          const onVisible = () => {
            if (documentHidden()) return;
            document.removeEventListener("visibilitychange", onVisible);
            stopWaiting = undefined;
            get.refresh(source);
          };
          document.addEventListener("visibilitychange", onVisible);
          stopWaiting = () => document.removeEventListener("visibilitychange", onVisible);
        }, REMOTE_WORKER_INTERVAL_MS);
        get.addFinalizer(() => {
          clearTimeout(timer);
          stopWaiting?.();
        });
      }
      return result;
    },
    { initialValueTarget: source },
  );
}

type ReadResult<E> = Exit.Exit<StudioFleetRemoteWorkersResult, E>;

interface Read<E> {
  readonly projectId: ProjectId;
  readonly run: (projectIds: ReadonlyArray<ProjectId>) => Promise<ReadResult<E>>;
  readonly complete: (result: ReadResult<E>) => void;
  canceled: boolean;
}

/** A window shares its request budget. Each batch uses one prepared connection. */
export function makeRemoteWorkerRequests<E>(now = () => performance.now()) {
  const pending = new Map<PreparedConnection, Array<Read<E>>>();
  const legacy = new WeakSet<PreparedConnection>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let nextRequestAt = -Infinity;

  function append(connection: PreparedConnection, reads: ReadonlyArray<Read<E>>): void {
    const active = reads.filter((read) => !read.canceled);
    if (active.length === 0) return;
    const existing = pending.get(connection);
    if (existing) existing.push(...active);
    else pending.set(connection, active.slice());
    schedule();
  }

  function schedule(): void {
    if (timer === undefined && pending.size > 0)
      timer = setTimeout(flush, Math.max(0, nextRequestAt - now()));
  }

  function flush(): void {
    timer = undefined;
    // Timer delays may round a fractional remaining interval down.
    if (now() < nextRequestAt) {
      schedule();
      return;
    }
    for (const [connection, reads] of pending) {
      pending.delete(connection);
      const active = reads.filter((read) => !read.canceled);
      const limit = legacy.has(connection) ? 1 : STUDIO_REMOTE_WORKER_BATCH_SIZE;
      const projectIds = [...new Set(active.map((read) => read.projectId))].slice(0, limit);
      if (projectIds.length === 0) continue;
      const included = new Set(projectIds);
      const started = active.filter((read) => included.has(read.projectId));
      nextRequestAt = now() + REMOTE_WORKER_INTERVAL_MS;
      append(
        connection,
        active.filter((read) => !included.has(read.projectId)),
      );
      schedule();
      const deliver = (result: ReadResult<E>) => {
        if (Exit.isFailure(result)) {
          for (const read of started) if (!read.canceled) read.complete(result);
          return;
        }
        const workers = new Map(
          result.value.projects?.map((project) => [project.projectId, project.workers]),
        );
        workers.set(projectIds[0]!, result.value.workers);
        const retry = started.filter((read) => !workers.has(read.projectId));
        if (retry.length > 0) {
          // An older server answered the first ID only. Keep the other reads queued.
          legacy.add(connection);
          append(connection, retry);
        }
        for (const read of started) {
          const rows = workers.get(read.projectId);
          if (rows !== undefined && !read.canceled) read.complete(Exit.succeed({ workers: rows }));
        }
      };
      void started[0]!.run(projectIds).then(deliver, (cause: unknown) => deliver(Exit.die(cause)));
      return;
    }
  }

  return {
    enqueue(
      connection: PreparedConnection,
      projectId: ProjectId,
      run: Read<E>["run"],
      complete: Read<E>["complete"],
    ): () => void {
      const read: Read<E> = { projectId, run, complete, canceled: false };
      append(connection, [read]);
      return () => {
        read.canceled = true;
      };
    },
  };
}
