/**
 * The model setup shared by a person's paired machines (1711). Pure: a server
 * hands in its own settings and what a peer sent, and writes the patch this
 * returns through its own settings write.
 *
 * - An edit on a machine that follows a section becomes that section's shared
 *   value, stamped with the time and the machine (`publishLocalEdits`).
 * - Per section the newer stamp wins (time, then machine id). A machine that
 *   follows the section writes the winning values into its own settings; an
 *   edit of its own that lost is kept as `replaced` (`mergeSharedModelSetup`).
 * - A section in `localOnly` keeps this machine's values and is never sent.
 *
 * @module sharedModelSetup
 */
import * as DateTime from "effect/DateTime";
import {
  MACHINE_SETUP_SECTION_KEYS,
  MACHINE_SETUP_SECTIONS,
  type MachineSetupSection,
  type MachineSetupValues,
  type ServerSettings,
  type ServerSettingsPatch,
  type SharedModelSetup,
  type SharedModelSetupExchange,
  type SharedModelSetupPatch,
  type SharedSetupSectionState,
  type SharedSetupStamp,
} from "@specweave-studio/contracts";

/** The settings `sharedModelSetup` reads; a test fixture needs no more. */
export type SetupSettings = Pick<
  ServerSettings,
  | "modelLanes"
  | "defaultModelProviders"
  | "adversarialReview"
  | "advisor"
  | "providerLimitFallbackModels"
  | "providerLimitExcludedModels"
  | "sharedModelSetup"
>;

/** The time a change is stamped with; a `Date` is one. */
export interface SetupClock {
  toISOString(): string;
}

export interface SetupMachine {
  readonly environmentId: string;
  readonly label: string;
}

/** One section's values as a machine holds them: every key of the section present. */
export function sectionValues(
  settings: SetupSettings,
  section: MachineSetupSection,
): MachineSetupValues {
  switch (section) {
    case "tracks":
      return {
        modelLanes: { routine: settings.modelLanes.routine, complex: settings.modelLanes.complex },
        defaultModelProviders: settings.defaultModelProviders,
      };
    case "review":
      return { adversarialReview: settings.adversarialReview };
    case "advisor":
      return { advisor: settings.advisor };
    case "fallback":
      return {
        providerLimitFallbackModels: settings.providerLimitFallbackModels,
        providerLimitExcludedModels: settings.providerLimitExcludedModels,
      };
  }
}

/** Every shared section's values as a machine holds them. */
export function machineSetupValues(settings: SetupSettings): MachineSetupValues {
  return Object.assign(
    {},
    ...MACHINE_SETUP_SECTIONS.map((section) => sectionValues(settings, section)),
  ) as MachineSetupValues;
}

/** JSON with object keys sorted, so two equal values read alike whatever order they were built in. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>)
            .filter(([, v]) => v !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : inner,
  );
}

export function sameSetupValues(a: unknown, b: unknown): boolean {
  return canonicalJson(a ?? null) === canonicalJson(b ?? null);
}

/** Whether stamp `a` is newer than `b`: later time, then the larger machine id. */
export function isNewerStamp(a: SharedSetupStamp, b: SharedSetupStamp | undefined): boolean {
  if (b === undefined) return true;
  const at = time(a.updatedAt);
  const bt = time(b.updatedAt);
  if (at !== bt) return at > bt;
  return a.environmentId > b.environmentId;
}

/** Milliseconds of an ISO time; an unreadable one counts as the oldest. */
function time(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/** A stamp for now, at least 1 ms past `after`, so it always wins over the stamp it replaces. */
function stampOf(
  machine: SetupMachine,
  now: SetupClock,
  after?: SharedSetupStamp,
): SharedSetupStamp {
  const at = now.toISOString();
  const floor = after === undefined ? 0 : time(after.updatedAt) + 1;
  return {
    updatedAt: time(at) >= floor ? at : DateTime.formatIso(DateTime.makeUnsafe(floor)),
    environmentId: machine.environmentId,
    label: machine.label,
  };
}

/** `values` without keys that belong to another section. */
function onlySection(section: MachineSetupSection, values: MachineSetupValues): MachineSetupValues {
  const out: Record<string, unknown> = {};
  for (const key of MACHINE_SETUP_SECTION_KEYS[section])
    if (values[key] !== undefined) out[key] = values[key];
  return out as MachineSetupValues;
}

/** The settings patch that writes `values` into a machine's own settings. */
export function valuesPatch(values: MachineSetupValues): ServerSettingsPatch {
  const patch: Record<string, unknown> = {};
  if (values.modelLanes !== undefined)
    patch.modelLanes = {
      routine: values.modelLanes.routine ?? [],
      complex: values.modelLanes.complex ?? [],
    };
  for (const key of [
    "defaultModelProviders",
    "adversarialReview",
    "advisor",
    "providerLimitFallbackModels",
    "providerLimitExcludedModels",
  ] as const)
    if (values[key] !== undefined) patch[key] = values[key];
  return patch as ServerSettingsPatch;
}

/** What this machine sends a peer: the shared sections, without its own replaced edits. */
export function exchangeOf(setup: SharedModelSetup): SharedModelSetupExchange {
  const sections: Record<string, unknown> = {};
  for (const section of MACHINE_SETUP_SECTIONS) {
    const state = setup.sections[section];
    if (state !== undefined) sections[section] = { values: state.values, stamp: state.stamp };
  }
  return {
    enabled: setup.enabled,
    ...(setup.enabledAt === undefined ? {} : { enabledAt: setup.enabledAt }),
    sections: sections as SharedModelSetupExchange["sections"],
  };
}

/**
 * The shared sections that this machine's own edits change: each followed
 * section whose values here differ from the shared ones, stamped now (past
 * the stamp it replaces, so a peer's clock running ahead never makes a new
 * edit look older). Null when sharing is off or nothing differs.
 */
export function publishLocalEdits(
  settings: SetupSettings,
  machine: SetupMachine,
  now: SetupClock,
): SharedModelSetupPatch | null {
  const setup = settings.sharedModelSetup;
  if (!setup.enabled) return null;
  const sections: Record<string, SharedSetupSectionState> = {};
  for (const section of MACHINE_SETUP_SECTIONS) {
    if (setup.localOnly.includes(section)) continue;
    const local = sectionValues(settings, section);
    const shared = setup.sections[section];
    if (shared !== undefined && sameSetupValues(local, shared.values)) continue;
    sections[section] = {
      values: local,
      stamp: stampOf(machine, now, shared?.stamp),
      ...(shared?.replaced === undefined ? {} : { replaced: shared.replaced }),
    };
  }
  return Object.keys(sections).length === 0
    ? null
    : { sections: sections as SharedModelSetup["sections"] };
}

/** Two edits this close together on different machines count as made at once. */
export const CONCURRENT_EDIT_MS = 2 * 60 * 1000;

/**
 * What a peer's shared setup changes here, as one settings patch: the
 * sections a newer stamp won, and for each one this machine follows, its
 * values in this machine's own settings. Null when nothing changes.
 *
 * An edit of this machine's that the newer section replaces is kept as
 * `replaced`: one not sent yet (the values here differ from the shared copy),
 * or the last shared edit, made here, within `CONCURRENT_EDIT_MS` of theirs.
 */
export function mergeSharedModelSetup(
  settings: SetupSettings,
  incoming: SharedModelSetupExchange,
  machine: SetupMachine,
  now: SetupClock,
): ServerSettingsPatch | null {
  const current = settings.sharedModelSetup;
  const enabled = current.enabled || incoming.enabled;
  if (!enabled) return null;
  const enabledAt =
    current.enabledAt === undefined
      ? incoming.enabledAt
      : incoming.enabledAt === undefined || time(current.enabledAt) >= time(incoming.enabledAt)
        ? current.enabledAt
        : incoming.enabledAt;
  const sections: Record<string, SharedSetupSectionState> = {};
  let local: MachineSetupValues = {};
  for (const section of MACHINE_SETUP_SECTIONS) {
    const sent = incoming.sections[section];
    if (sent === undefined) continue;
    // Only the section's own keys: a peer never changes another section through this one.
    const theirs = { values: onlySection(section, sent.values), stamp: sent.stamp };
    const mine = current.sections[section];
    if (!isNewerStamp(theirs.stamp, mine?.stamp)) continue;
    const followed = !current.localOnly.includes(section);
    const here = sectionValues(settings, section);
    const unsent = mine !== undefined && !sameSetupValues(here, mine.values);
    const ownRecent =
      mine !== undefined &&
      mine.stamp.environmentId === machine.environmentId &&
      // Turning sharing on is not an edit: the chosen machine's setup was already everyone's.
      mine.stamp.updatedAt !== current.enabledAt &&
      time(theirs.stamp.updatedAt) - time(mine.stamp.updatedAt) < CONCURRENT_EDIT_MS;
    // Before sharing was on, the machine's old setup is not an edit (the device that turned it on kept it).
    const lost =
      followed && current.enabled && !sameSetupValues(here, theirs.values) && (unsent || ownRecent);
    const replaced = lost
      ? { values: here, stamp: unsent ? stampOf(machine, now, mine?.stamp) : mine!.stamp }
      : mine?.replaced;
    sections[section] = {
      values: theirs.values,
      stamp: theirs.stamp,
      ...(replaced === undefined ? {} : { replaced }),
    };
    if (followed && !sameSetupValues(here, theirs.values)) local = { ...local, ...theirs.values };
  }
  const turnedOn = enabled !== current.enabled || enabledAt !== current.enabledAt;
  if (!turnedOn && Object.keys(sections).length === 0) return null;
  return {
    ...valuesPatch(local),
    sharedModelSetup: {
      ...(turnedOn ? { enabled } : {}),
      ...(turnedOn && enabledAt !== undefined ? { enabledAt } : {}),
      sections: sections as SharedModelSetup["sections"],
    },
  };
}

/** A machine's copy with `patch` applied: each section only when its stamp is as new or newer. */
export function applySharedModelSetupPatch(
  current: SharedModelSetup,
  patch: SharedModelSetupPatch,
): SharedModelSetup {
  const sections: Record<string, SharedSetupSectionState> = { ...current.sections };
  for (const section of MACHINE_SETUP_SECTIONS) {
    const next = patch.sections?.[section];
    if (next === undefined) continue;
    const stored = current.sections[section];
    if (stored !== undefined && isNewerStamp(stored.stamp, next.stamp)) continue;
    sections[section] = { ...next, values: onlySection(section, next.values) };
  }
  let localOnly = patch.localOnly ?? current.localOnly;
  for (const section of patch.addLocalOnly ?? [])
    if (!localOnly.includes(section)) localOnly = [...localOnly, section];
  if (patch.removeLocalOnly !== undefined)
    localOnly = localOnly.filter((section) => !patch.removeLocalOnly!.includes(section));
  const enabledAt = patch.enabledAt ?? current.enabledAt;
  return {
    enabled: patch.enabled ?? current.enabled,
    ...(enabledAt === undefined ? {} : { enabledAt }),
    sections: sections as SharedModelSetup["sections"],
    localOnly,
  };
}

/** "Keep for this machine only": the section stops following the shared setup here. */
export function keepSectionLocal(section: MachineSetupSection): ServerSettingsPatch {
  return { sharedModelSetup: { addLocalOnly: [section] } };
}

/** "Use the shared setup": the section follows again and takes the shared values. */
export function followSharedSection(
  setup: SharedModelSetup,
  section: MachineSetupSection,
): ServerSettingsPatch {
  const shared = setup.sections[section];
  return {
    ...(shared === undefined ? {} : valuesPatch(shared.values)),
    sharedModelSetup: { removeLocalOnly: [section] },
  };
}

/**
 * "Put back my edit": the replaced edit becomes the shared value again,
 * stamped past the one that replaced it, and is written here; it spreads like
 * any edit. Nothing for a section this machine keeps as its own.
 */
export function restoreReplacedEdit(
  setup: SharedModelSetup,
  section: MachineSetupSection,
  machine: SetupMachine,
  now: SetupClock,
): ServerSettingsPatch {
  const state = setup.sections[section];
  if (state?.replaced === undefined || setup.localOnly.includes(section)) return {};
  return {
    ...valuesPatch(state.replaced.values),
    sharedModelSetup: {
      sections: {
        [section]: { values: state.replaced.values, stamp: stampOf(machine, now, state.stamp) },
      },
    },
  };
}

/** Dismisses a replaced edit without putting it back (same stamp, so it applies). */
export function dismissReplacedEdit(
  setup: SharedModelSetup,
  section: MachineSetupSection,
): ServerSettingsPatch {
  const state = setup.sections[section];
  if (state?.replaced === undefined) return {};
  const { replaced: _replaced, ...rest } = state;
  return { sharedModelSetup: { sections: { [section]: rest } } };
}

/**
 * Sharing turned on with `values` (the chosen machine's setup) as every
 * section, stamped now: written to each machine in one patch with the values
 * themselves. A machine's own choices (`localOnly`) start empty.
 */
export function enableSharing(
  values: MachineSetupValues,
  chosen: SetupMachine,
  now: SetupClock,
): ServerSettingsPatch {
  const stamp = stampOf(chosen, now);
  const sections: Record<string, SharedSetupSectionState> = {};
  for (const section of MACHINE_SETUP_SECTIONS) {
    const part: Record<string, unknown> = {};
    for (const key of MACHINE_SETUP_SECTION_KEYS[section])
      if (values[key] !== undefined) part[key] = values[key];
    sections[section] = { values: part as MachineSetupValues, stamp };
  }
  return {
    ...valuesPatch(values),
    sharedModelSetup: {
      enabled: true,
      enabledAt: stamp.updatedAt,
      sections: sections as SharedModelSetup["sections"],
      localOnly: [],
    },
  };
}

/** Whether `other` holds the same shared stamps as `setup` for every section neither keeps as its own. */
export function inSyncWith(setup: SharedModelSetup, other: SharedModelSetup): boolean {
  return MACHINE_SETUP_SECTIONS.every((section) => {
    const a = setup.sections[section]?.stamp;
    const b = other.sections[section]?.stamp;
    return a?.updatedAt === b?.updatedAt && a?.environmentId === b?.environmentId;
  });
}
