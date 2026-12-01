import {
  AVAILABLE_CONNECTION_STATE,
  type SupervisorConnectionState,
} from "@specweave-studio/client-runtime/connection";
import {
  createEnvironmentShellAtoms,
  createEnvironmentSnapshotAtom,
  createShellEnvironmentAtoms,
  type EnvironmentShellState,
} from "@specweave-studio/client-runtime/state/shell";
import {
  type EnvironmentCatalogState,
  enabledEnvironmentIds,
} from "@specweave-studio/client-runtime/state/connections";
import type { EnvironmentId } from "@specweave-studio/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { isHostedStaticApp } from "../hostedPairing";
import { BOOTSTRAP_READ_MS, environmentHoldsBootstrap } from "./shellBootstrap";

export const shellEnvironment = createShellEnvironmentAtoms(connectionAtomRuntime);
export const environmentShell = createEnvironmentShellAtoms(connectionAtomRuntime);
export const environmentSnapshotAtom = createEnvironmentSnapshotAtom(environmentShell.stateAtom);

/**
 * The first load of chats has settled: every enabled machine has reported or
 * had its tries (`environmentHoldsBootstrap`). Once settled it stays settled,
 * so a machine added or retried later never returns the lists to loading.
 */
export function createAllEnvironmentShellsBootstrappedAtom(input: {
  readonly catalogAtom: Atom.Atom<AsyncResult.AsyncResult<EnvironmentCatalogState, unknown>>;
  readonly connectionAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<SupervisorConnectionState, unknown>>;
  readonly shellStateValueAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
}) {
  const readUntil = new Map<EnvironmentId, number>();
  return Atom.make((get) => {
    if (Option.getOrElse(get.self<boolean>(), () => false)) return true;
    const catalog = AsyncResult.value(get(input.catalogAtom));
    if (Option.isNone(catalog)) {
      return false;
    }
    // Every machine is read on each pass, so their waits run side by side.
    let settled = true;
    for (const environmentId of enabledEnvironmentIds(catalog.value)) {
      const connection = Option.getOrElse(
        AsyncResult.value(get(input.connectionAtom(environmentId))),
        () => AVAILABLE_CONNECTION_STATE,
      );
      const shell = get(input.shellStateValueAtom(environmentId));
      const arrived = Option.isSome(shell.snapshot);
      let readOver = Option.isSome(shell.error);
      if (connection.phase === "connected" && !arrived && !readOver) {
        // A read can also end without saying so; it has this long from the first connection.
        const at = Date.now();
        const until = readUntil.get(environmentId) ?? at + BOOTSTRAP_READ_MS;
        readUntil.set(environmentId, until);
        readOver = at >= until;
        if (!readOver) {
          const timer = setTimeout(() => get.refreshSelf(), until - at);
          get.addFinalizer(() => clearTimeout(timer));
        }
      }
      if (environmentHoldsBootstrap(connection, arrived, readOver)) settled = false;
    }
    return settled;
  }).pipe(Atom.withLabel("web-all-environment-shells-bootstrapped"));
}

export const allEnvironmentShellsBootstrappedAtom = createAllEnvironmentShellsBootstrappedAtom({
  catalogAtom: environmentCatalog.catalogAtom,
  connectionAtom: environmentCatalog.stateAtom,
  shellStateValueAtom: environmentShell.stateValueAtom,
});

/** What a machine has sent of its chats and projects. */
export interface EnvironmentShellReport {
  /** They have arrived, live or as they were last known. */
  readonly arrived: boolean;
  /** They are current now. */
  readonly live: boolean;
  /** They arrived and are being read again, as a returning window does; not worth a warning yet. */
  readonly refreshing: boolean;
  /** Why reading them failed, until they are current again. */
  readonly error: string | null;
}

/** Longer than the 15 s a shell waits for its "synchronized" marker. */
export const SHELL_REFRESH_GRACE_MS = 20_000;

/**
 * Each enabled machine's report. A machine that only answers a ping or its
 * config has not reported.
 */
export function createEnvironmentShellReportsAtom(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly shellStateValueAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
}) {
  const refreshUntil = new Map<EnvironmentId, number>();
  // Kept through the tries that follow, so the page does not blink between them.
  const failed = new Map<EnvironmentId, string>();
  return Atom.make((get): ReadonlyMap<string, EnvironmentShellReport> => {
    const next = new Map<string, EnvironmentShellReport>();
    for (const environmentId of enabledEnvironmentIds(get(input.catalogValueAtom))) {
      const shell = get(input.shellStateValueAtom(environmentId));
      const arrived = Option.isSome(shell.snapshot);
      const live = arrived && shell.status === "live";
      let refreshing = false;
      if (live) failed.delete(environmentId);
      else if (Option.isSome(shell.error)) failed.set(environmentId, shell.error.value);
      const error = failed.get(environmentId) ?? null;
      if (live || !arrived || error !== null) {
        refreshUntil.delete(environmentId);
      } else {
        const at = Date.now();
        const until = refreshUntil.get(environmentId) ?? at + SHELL_REFRESH_GRACE_MS;
        refreshUntil.set(environmentId, until);
        refreshing = at < until;
        if (refreshing) {
          const timer = setTimeout(() => get.refreshSelf(), until - at);
          get.addFinalizer(() => clearTimeout(timer));
        }
      }
      next.set(environmentId, {
        arrived,
        live,
        refreshing,
        error,
      });
    }
    const previous = Option.getOrNull(get.self<ReadonlyMap<string, EnvironmentShellReport>>());
    return previous !== null &&
      previous.size === next.size &&
      [...next].every(([id, report]) => {
        const before = previous.get(id);
        return (
          before !== undefined &&
          before.arrived === report.arrived &&
          before.live === report.live &&
          before.refreshing === report.refreshing &&
          before.error === report.error
        );
      })
      ? previous
      : next;
  }).pipe(Atom.withLabel("web-environment-shell-reports"));
}

export const environmentShellReportsAtom = createEnvironmentShellReportsAtom({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  shellStateValueAtom: environmentShell.stateValueAtom,
});

/** Cached or missing snapshots cannot establish that a saved project no longer exists. */
export function createAllEnvironmentProjectSnapshotsReadyAtom(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly shellStateValueAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellState>;
  readonly requiresPrimaryEnvironment: boolean;
}) {
  return Atom.make((get) => {
    const catalog = get(input.catalogValueAtom);
    // The persisted catalog can emit before platform discovery registers the
    // primary environment. Neither that gap nor an empty catalog proves absence.
    if (!catalog.isReady || catalog.entries.size === 0) return false;
    if (
      input.requiresPrimaryEnvironment &&
      !Array.from(catalog.entries.values()).some(
        (entry) => entry.target._tag === "PrimaryConnectionTarget",
      )
    ) {
      return false;
    }
    for (const environmentId of enabledEnvironmentIds(catalog)) {
      const shell = get(input.shellStateValueAtom(environmentId));
      if (shell.status !== "live" || Option.isNone(shell.snapshot)) return false;
    }
    return true;
  }).pipe(Atom.withLabel("web-all-environment-project-snapshots-ready"));
}

export const allEnvironmentProjectSnapshotsReadyAtom =
  createAllEnvironmentProjectSnapshotsReadyAtom({
    catalogValueAtom: environmentCatalog.catalogValueAtom,
    shellStateValueAtom: environmentShell.stateValueAtom,
    requiresPrimaryEnvironment: !isHostedStaticApp(),
  });
