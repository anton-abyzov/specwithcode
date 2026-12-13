// The state file is plain JSON this module alone writes and reads back, checked by hand.
// @effect-diagnostics preferSchemaOverJson:off
/**
 * What earlier applies managed on one machine.
 *
 * A running app has no field that says "this routine came from the manifest"
 * or "its owner allowed deleting it", so `apply` keeps that memory itself, in
 * one small file per target in the command line's own home. It holds resource
 * keys, live ids, protection flags and the text of secret references. It never
 * holds a secret value.
 *
 * With no state, nothing is ever deleted: a resource is only removed when a
 * previous apply recorded it as managed and unprotected.
 *
 * @module configAsCode/state
 */
import { type SecretReference, type TrackName } from "./model.ts";

export const STATE_VERSION = 1;

export interface StateEntry {
  /** The live id the entry was bound to. */
  readonly id?: string;
  /** The manifest's protection flag at the last apply. Absent counts as protected. */
  readonly deletionProtection?: boolean;
  /** Secret references last written, by field, so a changed reference is written again. */
  readonly secrets?: Readonly<Record<string, SecretReference>>;
}

export interface WorkspaceState {
  readonly version: typeof STATE_VERSION;
  readonly environmentId: string;
  readonly resources: Readonly<Record<string, StateEntry>>;
}

export const emptyState = (environmentId: string): WorkspaceState => ({
  version: STATE_VERSION,
  environmentId,
  resources: {},
});

export const projectKey = (folder: string) => `project:${folder}`;
/**
 * A routine's key: by its id when the manifest gives one, so two routines may
 * share a name and a rename keeps its record; by its name otherwise.
 */
export const routineKey = (folder: string, name: string, id?: string) =>
  id === undefined ? `routine:${folder}::${name}` : `routine-id:${folder}::${id}`;
/** The keys of the routines recorded under one project folder, in either form. */
export const isRoutineKey = (key: string, folder: string) =>
  key.startsWith(`routine:${folder}::`) || key.startsWith(`routine-id:${folder}::`);
export const connectionKey = (folder: string, id: string) => `connection:${folder}::${id}`;
export const tracksKey = (scope: string, track: TrackName) => `tracks:${scope}:${track}`;
/** The scope word for the machine's own tracks; a project's scope is its folder. */
export const MACHINE_SCOPE = "machine";

/** The folders of the projects earlier applies managed. */
export const managedFolders = (state: WorkspaceState): ReadonlyArray<string> =>
  Object.keys(state.resources)
    .filter((key) => key.startsWith("project:"))
    .map((key) => key.slice("project:".length));

/** Keys of everything recorded under one project folder. */
export const childKeys = (state: WorkspaceState, folder: string): ReadonlyArray<string> =>
  Object.keys(state.resources).filter(
    (key) =>
      isRoutineKey(key, folder) ||
      key.startsWith(`connection:${folder}::`) ||
      key.startsWith(`tracks:${folder}:`),
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readEntry = (value: unknown): StateEntry => {
  if (!isRecord(value)) return {};
  const secrets: Record<string, SecretReference> = {};
  if (isRecord(value.secrets)) {
    for (const [field, reference] of Object.entries(value.secrets)) {
      if (
        isRecord(reference) &&
        typeof reference.secretRef === "string" &&
        typeof reference.secretVersion === "number"
      ) {
        secrets[field] = {
          secretRef: reference.secretRef,
          secretVersion: reference.secretVersion,
        };
      }
    }
  }
  return {
    ...(typeof value.id === "string" ? { id: value.id } : {}),
    ...(typeof value.deletionProtection === "boolean"
      ? { deletionProtection: value.deletionProtection }
      : {}),
    ...(Object.keys(secrets).length === 0 ? {} : { secrets }),
  };
};

/**
 * A state file's text as state for `environmentId`. Text that is missing,
 * damaged or for another machine reads as empty state, which deletes nothing.
 */
export const readState = (text: string | undefined, environmentId: string): WorkspaceState => {
  if (text === undefined) return emptyState(environmentId);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return emptyState(environmentId);
  }
  if (
    !isRecord(raw) ||
    raw.version !== STATE_VERSION ||
    raw.environmentId !== environmentId ||
    !isRecord(raw.resources)
  ) {
    return emptyState(environmentId);
  }
  return {
    version: STATE_VERSION,
    environmentId,
    resources: Object.fromEntries(
      Object.entries(raw.resources).map(([key, entry]) => [key, readEntry(entry)]),
    ),
  };
};

export const printState = (state: WorkspaceState): string =>
  `${JSON.stringify(
    {
      ...state,
      resources: Object.fromEntries(
        Object.entries(state.resources).toSorted(([left], [right]) => (left < right ? -1 : 1)),
      ),
    },
    null,
    2,
  )}\n`;

export const withEntries = (
  state: WorkspaceState,
  entries: Readonly<Record<string, StateEntry>>,
): WorkspaceState => ({ ...state, resources: { ...state.resources, ...entries } });

export const withoutKeys = (
  state: WorkspaceState,
  keys: ReadonlyArray<string>,
): WorkspaceState => ({
  ...state,
  resources: Object.fromEntries(
    Object.entries(state.resources).filter(([key]) => !keys.includes(key)),
  ),
});
