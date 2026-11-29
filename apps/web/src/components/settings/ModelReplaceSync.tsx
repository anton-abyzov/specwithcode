import { AuthSettingsWriteScope, type EnvironmentId } from "@specweave-studio/contracts";
import { useEffect, useMemo, useRef } from "react";

import { persistClientSettingsPatch, useClientSettings } from "../../hooks/useSettings";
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
 * Carries out "Replace a model" requests that waited for a machine (1564).
 * When a waiting machine connects with settings write, the replace is planned
 * again against that machine's own settings and written through its own
 * settings write; then the machine stops waiting. Nothing to change also
 * settles it, so a request never runs twice.
 */
export function ModelReplaceSync() {
  const pending = useClientSettings((settings) => settings.pendingModelReplacements);
  const { environments } = useNamedEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const run = useRunScopedPlan();
  const running = useRef(false);
  // Only machines that can take a change now start a pass.
  const ready = useMemo(
    () =>
      environments
        .filter(
          (environment) =>
            environment.connection.phase === "connected" &&
            environment.serverConfig !== null &&
            writable.has(environment.environmentId),
        )
        .map((environment) => environment.environmentId)
        .join("\n"),
    [environments, writable],
  );

  useEffect(() => {
    if (running.current) return;
    const live = livePendingReplacements(pending, Date.now());
    if (live.length !== pending.length) {
      void persistClientSettingsPatch({ pendingModelReplacements: [...live] });
      return;
    }
    const readyIds = new Set(ready.split("\n").filter((id) => id.length > 0));
    const due = live.flatMap((request) =>
      request.waiting
        .filter((machine) => readyIds.has(machine.environmentId))
        .map((machine) => ({ request, environmentId: machine.environmentId as EnvironmentId })),
    );
    if (due.length === 0) return;
    running.current = true;
    void (async () => {
      let queue = live;
      try {
        for (const { request, environmentId } of due) {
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
          queue = settlePendingReplacement(queue, request.id, environmentId);
        }
      } finally {
        running.current = false;
        if (queue !== live)
          void persistClientSettingsPatch({ pendingModelReplacements: [...queue] });
      }
    })();
  }, [environments, pending, ready, run, writable]);

  return null;
}
