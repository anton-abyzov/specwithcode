/**
 * Which machine a file is on, said by name, and which other machines this
 * device can read files from now. A path in a message names a file on the
 * machine of the thread that wrote it; when it is not there, it may be on
 * another of the owner's machines (a worker on one machine reports paths to a
 * coordinator on another), so a missing file looks there too, read-only,
 * through that machine's own connection and the access this device already has.
 *
 * @module fileMachines
 */
import type { EnvironmentId, ScopedThreadRef } from "@specweave-studio/contracts";
import { useMemo } from "react";

import { openFileInFront } from "../../lib/openInFront";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { isEnvironmentUnreachable, useMachineReachStates } from "../../state/machineReach";
import { useMachineIdentities } from "../../studio/machineIdentity";

export interface FileMachine {
  readonly environmentId: EnvironmentId;
  readonly name: string;
}

export interface FileMachines {
  /** The machine the path belongs to. */
  readonly home: FileMachine & { readonly offline: boolean };
  /** Every other machine this device reaches now, to look for a file the home machine lacks. */
  readonly others: ReadonlyArray<FileMachine>;
}

/** The machine `environmentId` is, by name, and the others reachable now. */
export function useFileMachines(environmentId: EnvironmentId): FileMachines {
  const states = useMachineReachStates();
  const resolve = useMachineIdentities();
  return useMemo(() => {
    const state = states.get(environmentId);
    const others = [...states]
      .filter(([id, other]) => id !== environmentId && !isEnvironmentUnreachable(other))
      .map(([id]) => ({ environmentId: id as EnvironmentId, name: resolve(id).name }))
      .toSorted((left, right) => left.name.localeCompare(right.name));
    return {
      home: {
        environmentId,
        name: resolve(environmentId).name,
        offline: state !== undefined && isEnvironmentUnreachable(state),
      },
      others,
    };
  }, [environmentId, resolve, states]);
}

/** The name a machine goes by here, for "File not found on <machine>". */
export function useMachineName(environmentId: EnvironmentId | null): string | null {
  const resolve = useMachineIdentities();
  return useMemo(
    () => (environmentId === null ? null : resolve(environmentId).name),
    [environmentId, resolve],
  );
}

export type RemoteFileMachine = FileMachine & { readonly offline: boolean };

/**
 * The machine a thread's paths are on when it is not the one being viewed
 * from, by name and whether it can be reached now; null for this machine.
 */
export function useRemoteFileMachine(
  environmentId: EnvironmentId | null,
): RemoteFileMachine | null {
  const primary = usePrimaryEnvironmentId();
  const states = useMachineReachStates();
  const resolve = useMachineIdentities();
  return useMemo(() => {
    if (environmentId === null || primary === null || environmentId === primary) return null;
    const state = states.get(environmentId);
    return {
      environmentId,
      name: resolve(environmentId).name,
      offline: state !== undefined && isEnvironmentUnreachable(state),
    };
  }, [environmentId, primary, resolve, states]);
}

/**
 * Opens `path` read-only from `machine`, in the viewer's place: the viewer
 * reads it through that machine's connection. The thread stays the one the
 * link was in; an absolute path needs no folder.
 */
export function openFileFromMachine(
  machine: FileMachine,
  path: string,
  from: { readonly threadRef: ScopedThreadRef | null },
): void {
  openFileInFront({
    environmentId: machine.environmentId,
    threadRef: from.threadRef,
    cwd: "",
    path,
    line: undefined,
  });
}
