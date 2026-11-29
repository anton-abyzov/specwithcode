import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type PendingModelReplacement,
} from "@specweave-studio/contracts";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  getClientSettingsSnapshot,
  updateStoredClientSetting,
  useClientSettings,
  withDeviceLock,
} from "../../hooks/useSettings";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import {
  livePendingReplacements,
  planMachineReplacements,
  rememberReplaceEnvironments,
  type ReplaceEnvironment,
  settlePendingReplacement,
  undoFeedback,
  undoReplacements,
} from "./modelReplaceWrites";
import { useNamedEnvironments } from "./useNamedEnvironments";
import { useRunScopedPlan } from "./useScopedSettings";

/**
 * How long a machine has to stay connected before a waiting change is
 * planned on it: this window's copy of its settings can be the one cached
 * before it went away until its own config arrives, and a list planned from
 * that copy would undo edits made there meanwhile.
 */
export const RECONNECT_SETTLE_MS = 10_000;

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
 * the machine's settings come back with the first one in them. Each request
 * is tried once per connection, so a machine that refuses the write is asked
 * again only after it reconnects.
 */
export function ModelReplaceSync() {
  const pending = useClientSettings((settings) => settings.pendingModelReplacements);
  const { environments } = useNamedEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const run = useRunScopedPlan();
  const running = useRef(false);
  // When each machine was first seen connected in this run of the window.
  const connectedSince = useRef(new Map<string, number>());
  // Request and machine pairs already tried on the current connection.
  const tried = useRef(new Set<string>());
  // The settings a write was planned from, per machine: until that machine's
  // own settings come back changed, nothing more is planned there.
  const writtenFrom = useRef(new Map<string, unknown>());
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
        writtenFrom.current.delete(id);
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
    const settingsOf = (id: string) =>
      environments.find((environment) => environment.environmentId === id)?.serverConfig?.settings;
    const caughtUp = (id: string) =>
      !writtenFrom.current.has(id) || writtenFrom.current.get(id) !== settingsOf(id);
    const waitingOn = live.flatMap((request) =>
      request.waiting
        .filter((machine) => connected.has(machine.environmentId))
        .filter((machine) => caughtUp(machine.environmentId))
        .filter((machine) => !tried.current.has(`${request.id}\n${machine.environmentId}`))
        .map((machine) => ({ request, environmentId: machine.environmentId as EnvironmentId })),
    );
    const settled = (id: string) =>
      now - (connectedSince.current.get(id) ?? now) >= RECONNECT_SETTLE_MS;
    const due = waitingOn.filter((item) => settled(item.environmentId));
    if (due.length < waitingOn.length) {
      const timer = setTimeout(() => setTick((value) => value + 1), RECONNECT_SETTLE_MS);
      if (due.length === 0) return () => clearTimeout(timer);
    }
    if (due.length === 0) return;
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
        const written = new Set<string>();
        for (const { request, environmentId } of due) {
          if (written.has(environmentId)) continue;
          // The queue as it is now: a request cancelled or settled meanwhile is left alone.
          const stillWaiting = getClientSettingsSnapshot().pendingModelReplacements.some(
            (other) =>
              other.id === request.id &&
              other.waiting.some((machine) => machine.environmentId === environmentId),
          );
          if (!stillWaiting) continue;
          tried.current.add(`${request.id}\n${environmentId}`);
          const environment = latest.current.environments.find(
            (candidate) => candidate.environmentId === environmentId,
          ) as unknown as ReplaceEnvironment | undefined;
          if (environment === undefined) continue;
          const [machine] = planMachineReplacements({
            environments: [environment],
            writable: latest.current.writable,
            from: request.from,
            to: request.to,
            hasScope: readEnvironmentScope,
          });
          if (machine?.kind !== "ready") continue;
          if (machine.write !== null) {
            written.add(environmentId);
            writtenFrom.current.set(environmentId, environment.serverConfig?.settings);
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
              writtenFrom.current.delete(environmentId);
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
    return undefined;
  }, [connectedIds, environments, pending, run, tick, writable]);

  return null;
}
