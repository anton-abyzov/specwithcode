import { AVAILABLE_CONNECTION_STATE } from "@specweave-studio/client-runtime/connection";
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
import { environmentHoldsBootstrap } from "./shellBootstrap";

export const shellEnvironment = createShellEnvironmentAtoms(connectionAtomRuntime);
export const environmentShell = createEnvironmentShellAtoms(connectionAtomRuntime);
export const environmentSnapshotAtom = createEnvironmentSnapshotAtom(environmentShell.stateAtom);

/**
 * The first load of chats has settled: every enabled machine has reported or
 * had its tries (`environmentHoldsBootstrap`). Once settled it stays settled,
 * so a machine added or retried later never returns the lists to loading.
 */
export const allEnvironmentShellsBootstrappedAtom = Atom.make((get) => {
  if (Option.getOrElse(get.self<boolean>(), () => false)) return true;
  const catalog = AsyncResult.value(get(environmentCatalog.catalogAtom));
  if (Option.isNone(catalog)) {
    return false;
  }
  for (const environmentId of enabledEnvironmentIds(catalog.value)) {
    const connection = Option.getOrElse(
      AsyncResult.value(get(environmentCatalog.stateAtom(environmentId))),
      () => AVAILABLE_CONNECTION_STATE,
    );
    if (
      environmentHoldsBootstrap(
        connection,
        Option.isSome(get(environmentShell.stateValueAtom(environmentId)).snapshot),
      )
    ) {
      return false;
    }
  }
  return true;
}).pipe(Atom.withLabel("web-all-environment-shells-bootstrapped"));

/** What a machine has sent of its chats and projects. */
export interface EnvironmentShellReport {
  /** They have arrived, live or as they were last known. */
  readonly arrived: boolean;
  /** They are current now. */
  readonly live: boolean;
  /** Why reading them failed, until they arrive. */
  readonly error: string | null;
}

/**
 * Each enabled machine's report. A machine that only answers a ping or its
 * config has not reported.
 */
export const environmentShellReportsAtom = Atom.make(
  (get): ReadonlyMap<string, EnvironmentShellReport> => {
    const catalog = AsyncResult.value(get(environmentCatalog.catalogAtom));
    const next = new Map<string, EnvironmentShellReport>();
    if (Option.isSome(catalog))
      for (const environmentId of enabledEnvironmentIds(catalog.value)) {
        const shell = get(environmentShell.stateValueAtom(environmentId));
        next.set(environmentId, {
          arrived: Option.isSome(shell.snapshot),
          live: Option.isSome(shell.snapshot) && shell.status === "live",
          error: Option.getOrNull(shell.error),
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
          before.error === report.error
        );
      })
      ? previous
      : next;
  },
).pipe(Atom.withLabel("web-environment-shell-reports"));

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
