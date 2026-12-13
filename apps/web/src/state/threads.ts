import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@specweave-studio/client-runtime/state/connections";
import {
  arrayElementsEqual,
  parseThreadKey,
  threadKey,
} from "@specweave-studio/client-runtime/state/entities";
import {
  createEnvironmentThreadDetailAtoms,
  createEnvironmentThreadShellAtoms,
  createEnvironmentThreadStateAtoms,
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  createThreadEnvironmentAtoms,
} from "@specweave-studio/client-runtime/state/threads";
import type {
  EnvironmentId,
  OrchestrationV2ThreadShell,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { hiddenPageCounts } from "./pageRetention";
import { environmentSnapshotAtom } from "./shell";

export const threadEnvironment = createThreadEnvironmentAtoms(
  connectionAtomRuntime,
  environmentSnapshotAtom,
);
export const environmentThreadShells = createEnvironmentThreadShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  snapshotAtom: threadEnvironment.snapshotAtom,
});
const threadListedAtom = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  return Atom.map(environmentThreadShells.threadShellAtom(ref), (shell) => shell !== null).pipe(
    Atom.withLabel(`web-thread-listed:${key}`),
  );
});
// A new chat's detail view can mount before its first message creates the
// thread; the listing tells it when to load.
const environmentThreads = createEnvironmentThreadStateAtoms(connectionAtomRuntime, {
  threadListedAtom: (environmentId, threadId) =>
    threadListedAtom(threadKey({ environmentId, threadId })),
});
export const environmentThreadDetails = createEnvironmentThreadDetailAtoms(
  environmentThreads.stateAtom,
);

const EMPTY_THREAD_STATE_ATOM = Atom.make(AsyncResult.success(EMPTY_ENVIRONMENT_THREAD_STATE)).pipe(
  Atom.withLabel("web-environment-thread:empty"),
);

/**
 * Subscribes to a thread's detail again. A new subscription fetches a pending
 * question whose card this window does not hold.
 */
export function useReloadEnvironmentThread(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): () => void {
  return useAtomRefresh(
    environmentId !== null && threadId !== null
      ? environmentThreads.stateAtom(environmentId, threadId)
      : EMPTY_THREAD_STATE_ATOM,
  );
}

export function useEnvironmentThread(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): EnvironmentThreadState {
  const result = useAtomValue(
    environmentId !== null && threadId !== null
      ? environmentThreads.stateAtom(environmentId, threadId)
      : EMPTY_THREAD_STATE_ATOM,
  );
  const state = Option.getOrElse(
    AsyncResult.value(result),
    () => EMPTY_ENVIRONMENT_THREAD_STATE,
  ) as EnvironmentThreadState;
  return state;
}

const isRunning = (status: string) =>
  status === "preparing" || status === "starting" || status === "running";

type KeptThreads = ReadonlyMap<EnvironmentId, ReadonlySet<ThreadId>>;

// True once a thread's own stream no longer needs to stay open: it is in sync
// and shows a settled session, or it cannot progress (deleted or failed). A
// stream that is still loading or reconnecting keeps waiting for the stop.
function isDetailDone<E>(result: AsyncResult.AsyncResult<EnvironmentThreadState, E>): boolean {
  if (!AsyncResult.isSuccess(result)) return true;
  const { status, data, error } = result.value;
  if (status === "deleted" || Option.isSome(error)) return true;
  return (
    status === "live" &&
    !Option.exists(data, (thread) => thread.runs.some((run) => isRunning(run.status)))
  );
}

/**
 * Most running threads whose detail stream the keep-alive holds open at once,
 * across all environments. Each held stream keeps that thread's whole
 * projection in memory, and a machine running many large threads otherwise
 * pins all of them. A thread beyond the limit loads fresh when it is opened.
 */
export const MAX_KEPT_RUNNING_THREADS = 8;

type RunningThreadShell = Pick<OrchestrationV2ThreadShell, "id" | "status" | "latestRunStartedAt">;

/** Newest run first; a thread without a start time goes last, in list order. */
function runStartedAtMs(thread: RunningThreadShell): number {
  const startedAt = thread.latestRunStartedAt;
  return startedAt === undefined || startedAt === null
    ? Number.NEGATIVE_INFINITY
    : DateTime.toEpochMillis(startedAt);
}

function compareNewestRunFirst(left: RunningThreadShell, right: RunningThreadShell): number {
  const leftMs = runStartedAtMs(left);
  const rightMs = runStartedAtMs(right);
  return leftMs === rightMs ? 0 : leftMs < rightMs ? 1 : -1;
}

/**
 * Keeps the thread state atom mounted for each running thread in the listed
 * environments, up to `MAX_KEPT_RUNNING_THREADS`, newest run first. Mount the
 * result; its value is only bookkeeping.
 *
 * The shell and detail streams are independent, so the shell can report a
 * stop before the detail loads or catches up. A stopped thread stays mounted
 * until its own detail is live and shows the stop too. Then the stream closes
 * and saves the settled state to disk. Stopped threads waiting for that count
 * toward the limit first, so a stop is never dropped for a newer run.
 */
export function createRunningThreadKeepAliveAtom<E>(input: {
  readonly environmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly threadsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyArray<RunningThreadShell>>;
  readonly maxKept?: number;
  readonly stateAtom: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ) => Atom.Atom<AsyncResult.AsyncResult<EnvironmentThreadState, E>>;
}) {
  // Keeps its identity until a thread starts or stops, so ordinary shell
  // updates do not rebuild the keep-alive set.
  const runningThreadIdsAtom = Atom.family((environmentId: EnvironmentId) => {
    let previous: ReadonlyArray<ThreadId> = [];
    return Atom.make((get) => {
      const running = get(input.threadsAtom(environmentId))
        .filter((thread) => isRunning(thread.status))
        .toSorted((left, right) => compareNewestRunFirst(left, right))
        .map((thread) => thread.id);
      if (arrayElementsEqual(previous, running)) return previous;
      previous = running;
      return running;
    }).pipe(Atom.withLabel(`web-running-thread-ids:${environmentId}`));
  });

  const maxKept = input.maxKept ?? MAX_KEPT_RUNNING_THREADS;
  return Atom.make((get): KeptThreads => {
    const previous = Option.getOrUndefined(get.self<KeptThreads>());
    const environmentIds = get(input.environmentIdsAtom);
    const runningByEnvironment = environmentIds.map(
      (environmentId) => [environmentId, get(runningThreadIdsAtom(environmentId))] as const,
    );
    const kept = new Map<EnvironmentId, Set<ThreadId>>();
    let budget = maxKept;
    const keep = (environmentId: EnvironmentId, threadId: ThreadId) => {
      let threadIds = kept.get(environmentId);
      if (threadIds === undefined) {
        threadIds = new Set();
        kept.set(environmentId, threadIds);
      }
      threadIds.add(threadId);
      budget -= 1;
    };
    // An environment that leaves the list is not visited, so its mounts drop.
    for (const [environmentId, running] of runningByEnvironment) {
      kept.set(environmentId, new Set());
      const runningIds = new Set(running);
      for (const threadId of previous?.get(environmentId) ?? []) {
        if (runningIds.has(threadId) || budget <= 0) continue;
        const stateAtom = input.stateAtom(environmentId, threadId);
        // `once`, not `get`: a dependency on a stopped thread would hold its
        // stream open until some other change rebuilds this atom.
        if (isDetailDone(get.once(stateAtom))) continue;
        keep(environmentId, threadId);
        // Rebuild when this detail is done, not on each update.
        get.subscribe(stateAtom, (state) => {
          if (isDetailDone(state)) get.refreshSelf();
        });
      }
    }
    // Fill the rest newest run first, one environment at a time in turn, so
    // one busy machine cannot take every slot.
    const cursors = runningByEnvironment.map(([environmentId, running]) => ({
      environmentId,
      running,
      next: 0,
    }));
    for (let progressed = budget > 0; progressed;) {
      progressed = false;
      for (const cursor of cursors) {
        if (budget <= 0) break;
        const threadId = cursor.running[cursor.next];
        if (threadId === undefined) continue;
        cursor.next += 1;
        progressed = true;
        keep(cursor.environmentId, threadId);
      }
    }
    for (const [environmentId, threadIds] of kept) {
      for (const threadId of threadIds) get.mount(input.stateAtom(environmentId, threadId));
    }
    return kept;
  }).pipe(Atom.withLabel("web-running-thread-keep-alive"));
}

/** Mounted by `RunningThreadKeepAlive` on desktop, for every enabled environment. */
export const runningThreadKeepAliveAtom = createRunningThreadKeepAliveAtom({
  environmentIdsAtom: Atom.map(environmentCatalog.catalogValueAtom, (catalog) => [
    ...enabledEnvironmentIds(catalog),
  ]),
  threadsAtom: environmentThreadShells.environmentThreadsAtom,
  stateAtom: environmentThreads.stateAtom,
});

// Called only while the desktop keep-alive is mounted. Running threads can
// also appear on a page, so these counts are overlapping, not additive.
export function threadRetentionCounts(registry: AtomRegistry.AtomRegistry) {
  const kept = registry.get(runningThreadKeepAliveAtom);
  let runningKeepAlive = 0;
  for (const threads of kept.values()) runningKeepAlive += threads.size;
  return {
    ...environmentThreads.retentionCounts(registry),
    runningKeepAlive,
    ...hiddenPageCounts(),
  };
}
