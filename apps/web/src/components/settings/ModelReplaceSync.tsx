import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type PendingModelReplacement,
} from "@specweave-studio/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  readStoredClientSetting,
  updateStoredClientSetting,
  useClientSettings,
  withDeviceLock,
} from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  livePendingReplacements,
  planMachineReplacements,
  rememberReplaceEnvironments,
  type ReplacedList,
  type ReplaceEnvironment,
  replacementLanded,
  settlePendingReplacement,
  undoFeedback,
  undoReplacements,
  withLiveConfig,
} from "./modelReplaceWrites";
import { useNamedEnvironments } from "./useNamedEnvironments";
import { useRunScopedPlan } from "./useScopedSettings";

/**
 * How long a machine has to stay connected before a waiting change is
 * planned on it, so a connection that drops at once is not asked. The plan
 * itself reads that machine's settings and catalog live, not this window's cached copy.
 */
export const RECONNECT_SETTLE_MS = 10_000;

/** How long after a failed read of a machine's config it is read again. */
export const READ_RETRY_MS = 30_000;

type Queue = PendingModelReplacement[];

/** Changes the queue as stored now, so a Cancel made meanwhile, here or in another window, is kept. */
function updateQueue(
  change: (queue: ReadonlyArray<PendingModelReplacement>) => ReadonlyArray<PendingModelReplacement>,
) {
  return updateStoredClientSetting(
    "pendingModelReplacements",
    (queue) => [...change(queue)] as Queue,
  );
}

/** Only one window of this device carries out waiting requests at a time. */
const SYNC_LOCK = "specwithcode:model-replace-sync";

/**
 * Carries out "Replace a model" requests that waited for a machine (1564).
 * When a waiting machine has been connected with settings write for
 * `RECONNECT_SETTLE_MS`, the replace is planned again against that machine's
 * own settings and written through its own settings write; then the machine
 * stops waiting. Nothing to change also settles it, so a request never runs
 * twice. A machine takes one write at a time: its next request waits until
 * the machine's settings hold the lists the first one wrote. A request whose
 * write needs a grant this window lacks is planned again when that machine's
 * settings change. A sent write is tried once per connection, so a machine
 * that refuses it is asked again only after it reconnects.
 */
export function ModelReplaceSync() {
  const pending = useClientSettings((settings) => settings.pendingModelReplacements);
  const { environments } = useNamedEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  // A legacy server's whole-entry write can carry saved scripts, which need this grant.
  const operable = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const run = useRunScopedPlan();
  const readConfig = useAtomCommand(serverEnvironment.getConfig, { reportFailure: false });
  const running = useRef(false);
  // When each machine was first seen connected in this run of the window.
  const connectedSince = useRef(new Map<string, number>());
  // Request and machine pairs already tried on the current connection.
  const tried = useRef(new Set<string>());
  // The lists a write set, per machine: until that machine's own settings
  // hold them, nothing more is planned there.
  const written = useRef(new Map<string, ReadonlyArray<ReplacedList>>());
  // Requests a machine could not take yet (a grant it lacks), with the
  // settings and grants that said so: planned again once either changes.
  const blocked = useRef(new Map<string, { settings: unknown; grants: string }>());
  // Requests whose machine could not be read just now, with when to read it again.
  const retryAt = useRef(new Map<string, number>());
  // What a running pass reads between writes: the machines as they are by then.
  const latest = useRef({ environments, writable });
  const [tick, setTick] = useState(0);
  const connectedIds = useMemo(
    () =>
      environments
        .filter(
          (environment) =>
            environment.connection.phase === "connected" &&
            environment.serverConfig !== null &&
            writable.has(environment.environmentId),
        )
        .map((environment) => environment.environmentId),
    [environments, writable],
  );

  useEffect(() => {
    latest.current = { environments, writable };
    rememberReplaceEnvironments(environments as unknown as ReadonlyArray<ReplaceEnvironment>);
  }, [environments, writable]);

  useEffect(() => {
    const now = Date.now();
    const connected = new Set<string>(connectedIds);
    for (const id of connectedSince.current.keys())
      if (!connected.has(id)) {
        connectedSince.current.delete(id);
        written.current.delete(id);
        for (const key of blocked.current.keys())
          if (key.endsWith(`\n${id}`)) blocked.current.delete(key);
        for (const key of retryAt.current.keys())
          if (key.endsWith(`\n${id}`)) retryAt.current.delete(key);
        for (const key of tried.current) if (key.endsWith(`\n${id}`)) tried.current.delete(key);
      }
    for (const id of connected)
      if (!connectedSince.current.has(id)) connectedSince.current.set(id, now);

    if (running.current) return;
    const live = livePendingReplacements(pending, now);
    if (live.length !== pending.length) {
      void updateQueue((queue) => livePendingReplacements(queue, now));
      return;
    }
    const grantsOf = (id: string) =>
      `${writable.has(id as EnvironmentId)}|${operable.has(id as EnvironmentId)}`;
    const environmentOf = (id: string) =>
      environments.find((environment) => environment.environmentId === id) as unknown as
        | ReplaceEnvironment
        | undefined;
    const caughtUp = (id: string) => {
      const lists = written.current.get(id);
      if (lists === undefined) return true;
      if (!replacementLanded(environmentOf(id), lists)) return false;
      written.current.delete(id);
      return true;
    };
    const unblocked = (key: string, id: string) => {
      const block = blocked.current.get(key);
      return (
        block === undefined ||
        block.settings !== environmentOf(id)?.serverConfig?.settings ||
        block.grants !== grantsOf(id)
      );
    };
    const waitingOn = live.flatMap((request) =>
      request.waiting
        .filter((machine) => connected.has(machine.environmentId))
        .filter((machine) => caughtUp(machine.environmentId))
        .filter((machine) => !tried.current.has(`${request.id}\n${machine.environmentId}`))
        .filter((machine) =>
          unblocked(`${request.id}\n${machine.environmentId}`, machine.environmentId),
        )
        .filter(
          (machine) => (retryAt.current.get(`${request.id}\n${machine.environmentId}`) ?? 0) <= now,
        )
        .map((machine) => ({ request, environmentId: machine.environmentId as EnvironmentId })),
    );
    const settled = (id: string) =>
      now - (connectedSince.current.get(id) ?? now) >= RECONNECT_SETTLE_MS;
    const due = waitingOn.filter((item) => settled(item.environmentId));
    // A read that failed is tried again after a while, even if nothing else changes.
    const nextRetry = Math.min(...[...retryAt.current.values()].filter((at) => at > now));
    const retryTimer = Number.isFinite(nextRetry)
      ? setTimeout(() => setTick((value) => value + 1), nextRetry - now)
      : undefined;
    if (due.length < waitingOn.length) {
      const timer = setTimeout(() => setTick((value) => value + 1), RECONNECT_SETTLE_MS);
      if (due.length === 0)
        return () => {
          clearTimeout(timer);
          clearTimeout(retryTimer);
        };
    }
    if (due.length === 0) return () => clearTimeout(retryTimer);
    running.current = true;
    let retryLater = false;
    void withDeviceLock(
      SYNC_LOCK,
      async (held) => {
        // Another window is carrying them out; look again after it had time to.
        if (!held) {
          retryLater = true;
          return;
        }
        const writtenNow = new Set<string>();
        for (const { request, environmentId } of due) {
          if (writtenNow.has(environmentId)) continue;
          // The queue as stored now: a request cancelled or settled meanwhile,
          // in this window or another, is left alone.
          const queue = await readStoredClientSetting("pendingModelReplacements");
          const stillWaiting = queue.some(
            (other) =>
              other.id === request.id &&
              other.waiting.some((machine) => machine.environmentId === environmentId),
          );
          if (!stillWaiting) {
            // This window's copy is behind: take the stored queue so it stops asking.
            await updateQueue((stored) => stored);
            continue;
          }
          const key = `${request.id}\n${environmentId}`;
          const environment = latest.current.environments.find(
            (candidate) => candidate.environmentId === environmentId,
          ) as unknown as ReplaceEnvironment | undefined;
          if (environment === undefined || environment.serverConfig === null) {
            tried.current.add(key);
            continue;
          }
          blocked.current.delete(key);
          // Planned from the settings and catalog the machine holds now, never the
          // copy this window cached before it went away: a list it changed meanwhile
          // stays, and a model whose billing changed there is judged as it is now.
          const live = await readConfig({ environmentId, input: {} });
          if (!AsyncResult.isSuccess(live)) {
            retryAt.current.set(key, Date.now() + READ_RETRY_MS);
            continue;
          }
          retryAt.current.delete(key);
          const current = withLiveConfig(environment, live.value);
          const [machine] = planMachineReplacements({
            environments: [current],
            writable: latest.current.writable,
            from: request.from,
            to: request.to,
            hasScope: readEnvironmentScope,
          });
          if (machine?.kind !== "ready") {
            blocked.current.set(key, {
              settings: environment.serverConfig.settings,
              grants: grantsOf(environmentId),
            });
            continue;
          }
          if (machine.write !== null) {
            tried.current.add(key);
            writtenNow.add(environmentId);
            written.current.set(environmentId, machine.lists);
            const toName = request.to.name ?? request.to.slug;
            const fromName = request.from.name ?? request.from.slug;
            const lists = machine.lists;
            const result = await run(machine.write, {
              title: `${toName} replaces ${fromName} on ${environment.label}`,
              description: "Done now that it is connected again.",
              undoLater: () => undoFeedback(undoReplacements([{ environmentId, lists }])),
            });
            // A refused write keeps the machine waiting for its next connect.
            if (!result.savedEnvironmentIds.has(environmentId)) {
              written.current.delete(environmentId);
              continue;
            }
          }
          await updateQueue((queue) => settlePendingReplacement(queue, request.id, environmentId));
        }
      },
      { ifAvailable: true },
    ).finally(() => {
      running.current = false;
      // Requests queued, or settings that came back, while this ran get their turn.
      if (retryLater) setTimeout(() => setTick((value) => value + 1), RECONNECT_SETTLE_MS);
      else setTick((value) => value + 1);
    });
    return () => clearTimeout(retryTimer);
  }, [connectedIds, environments, operable, pending, readConfig, run, tick, writable]);

  return null;
}
