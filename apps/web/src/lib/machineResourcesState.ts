import { AuthDiagnosticsReadScope } from "@specweave-studio/contracts";
import type {
  EnvironmentId,
  MachineResourceSnapshot,
  MachineResourceSummary,
  MachineResourcesDetail,
} from "@specweave-studio/contracts";
import { useState, useSyncExternalStore } from "react";

import {
  pillState,
  shouldSubscribeMachineResources,
} from "../components/machineResources/machineResources.logic";
import { useEnvironment } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useEnvironmentScope } from "../state/session";

function subscribeVisibility(onChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function readVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

/** Whether the window's document is on screen; follows `visibilitychange`. */
export function useDocumentVisible(): boolean {
  return useSyncExternalStore(subscribeVisibility, readVisible, () => true);
}

export interface MachineResourcesView {
  /** The machine advertises the stream and this session may read diagnostics. */
  readonly supported: boolean;
  readonly summary: MachineResourceSummary | null;
  /** Only for detail "full". */
  readonly snapshot: MachineResourceSnapshot | null;
  readonly error: string | null;
}

/**
 * Whole-machine CPU and memory by owner (1904 AC-08). The stream is held only
 * while the document is visible, the machine advertises it and the session has
 * the diagnostics read scope. Every caller with the same machine and detail
 * shares one subscription; it closes as soon as the last one unmounts or the
 * window is hidden. The last frame stays on screen across a hidden gap.
 */
export function useMachineResources(
  environmentId: EnvironmentId | null,
  detail: MachineResourcesDetail,
  /** False drops the stream but keeps the last frame, e.g. while a view is scrolled away. */
  enabled = true,
): MachineResourcesView {
  const environment = useEnvironment(environmentId);
  const supported = environment?.serverConfig?.environment.capabilities.machineResources === true;
  const canReadDiagnostics = useEnvironmentScope(environmentId, AuthDiagnosticsReadScope);
  const visible = useDocumentVisible();
  const active = shouldSubscribeMachineResources({
    environmentId,
    supported,
    canReadDiagnostics,
    visible: visible && enabled,
  });
  const query = useEnvironmentQuery(
    active && environmentId !== null
      ? serverEnvironment.machineResources({ environmentId, input: { detail } })
      : null,
  );
  const key = `${environmentId ?? ""}:${detail}`;
  // The last frame, kept while the window is hidden so the pill does not blink on return.
  const [held, setHeld] = useState<{
    readonly key: string;
    readonly frame: NonNullable<typeof query.data>;
  } | null>(null);
  if (query.data !== null && (held?.key !== key || held.frame !== query.data)) {
    setHeld({ key, frame: query.data });
  }
  const stale = held === null || held.key !== key || (active && query.error !== null);
  const latest = query.data ?? (stale ? null : held.frame);
  const allowed = supported && canReadDiagnostics;
  const frame = allowed ? latest : null;
  const snapshot = frame !== null && "snapshot" in frame ? frame.snapshot : null;
  const summary = frame === null ? null : "summary" in frame ? frame.summary : frame.snapshot;
  return {
    supported: allowed,
    summary,
    snapshot,
    error: active ? query.error : null,
  };
}

/** Whether the pill names a hot owner on this machine (D-01's amber chip). */
export function useMachineResourcesHot(environmentId: EnvironmentId | null): boolean {
  const { summary } = useMachineResources(environmentId, "summary");
  return (pillState(summary)?.hotOwner ?? null) !== null;
}
