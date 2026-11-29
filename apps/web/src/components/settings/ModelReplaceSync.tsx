import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type PendingModelReplacement,
} from "@specweave-studio/contracts";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  getClientSettingsSnapshot,
  persistClientSettingsPatch,
  useClientSettings,
} from "../../hooks/useSettings";
import { useEnvironmentsWithScope } from "../../state/session";
import {
  livePendingReplacements,
  planMachineReplacements,
  type ReplaceEnvironment,
  settlePendingReplacement,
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

/** The queue as stored now, changed by `change`: a Cancel made meanwhile is never lost. */
function updateQueue(
  change: (queue: ReadonlyArray<PendingModelReplacement>) => ReadonlyArray<PendingModelReplacement>,
) {
  const current = getClientSettingsSnapshot().pendingModelReplacements;
  const next = change(current);
  if (next !== current) void persistClientSettingsPatch({ pendingModelReplacements: [...next] });
}

/**
 * Carries out "Replace a model" requests that waited for a machine (1564).
 * When a waiting machine has been connected with settings write for
 * `RECONNECT_SETTLE_MS`, the replace is planned again against that machine's
 * own settings and written through its own settings write; then the machine
 * stops waiting. Nothing to change also settles it, so a request never runs
 * twice. Each request is tried once per connection, so a machine that refuses
 * the write is asked again only after it reconnects.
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
    const now = Date.now();
    const connected = new Set<string>(connectedIds);
    for (const id of connectedSince.current.keys())
      if (!connected.has(id)) {
        connectedSince.current.delete(id);
        for (const key of tried.current)
          if (key.endsWith(`\n${id}`)) tried.current.delete(key);
      }
    for (const id of connected)
      if (!connectedSince.current.has(id)) connectedSince.current.set(id, now);

    if (running.current) return;
    const live = livePendingReplacements(pending, now);
    if (live.length !== pending.length) {
      updateQueue((queue) => livePendingReplacements(queue, now));
      return;
    }
    const waitingOn = live.flatMap((request) =>
      request.waiting
        .filter((machine) => connected.has(machine.environmentId))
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
    void (async () => {
      const done: Array<{ id: string; environmentId: EnvironmentId }> = [];
      try {
        for (const { request, environmentId } of due) {
          tried.current.add(`${request.id}\n${environmentId}`);
          const environment = environments.find(
            (candidate) => candidate.environmentId === environmentId,
          );
          if (environment === undefined) continue;
          const [machine] = planMachineReplacements({
            environments: [environment as unknown as ReplaceEnvironment],
            writable,
            from: request.from,
            to: request.to,
          });
          if (machine?.kind !== "ready") continue;
          if (machine.write !== null) {
            const toName = request.to.name ?? request.to.slug;
            const fromName = request.from.name ?? request.from.slug;
            const result = await run(machine.write, {
              title: `${toName} replaces ${fromName} on ${environment.label}`,
              description: "Done now that it is connected again.",
              ...(machine.undo === null ? {} : { undo: machine.undo }),
            });
            // A refused write keeps the machine waiting for its next connect.
            if (!result.savedEnvironmentIds.has(environmentId)) continue;
          }
          done.push({ id: request.id, environmentId });
        }
      } finally {
        running.current = false;
        if (done.length > 0)
          updateQueue((queue) =>
            done.reduce(
              (next, item) => settlePendingReplacement(next, item.id, item.environmentId),
              queue,
            ),
          );
      }
    })();
    return undefined;
  }, [connectedIds, environments, pending, run, tick, writable]);

  return null;
}
