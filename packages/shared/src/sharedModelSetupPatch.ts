/**
 * Applying a change to a machine's copy of the shared model setup (1711, 1808).
 * Kept apart from `sharedModelSetup.ts` so the settings patch code imports only this.
 *
 * @module sharedModelSetupPatch
 */
import {
  MACHINE_SETUP_KEYS,
  MACHINE_SETUP_SECTION_KEYS,
  MACHINE_SETUP_SECTIONS,
  type MachineSetupKey,
  type MachineSetupSection,
  type MachineSetupValues,
  type SharedModelSetup,
  type SharedModelSetupPatch,
  type SharedSetupSectionState,
  type SharedSetupStamp,
} from "@specweave-studio/contracts";

/** Whether stamp `a` is newer than `b`: later time, then the larger machine id. */
export function isNewerStamp(a: SharedSetupStamp, b: SharedSetupStamp | undefined): boolean {
  if (b === undefined) return true;
  const at = time(a.updatedAt);
  const bt = time(b.updatedAt);
  if (at !== bt) return at > bt;
  return a.environmentId > b.environmentId;
}

/** Milliseconds of an ISO time; an unreadable one counts as the oldest. */
export function time(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/** `values` without keys that belong to another section. */
export function onlySection(
  section: MachineSetupSection,
  values: MachineSetupValues,
): MachineSetupValues {
  const out: Record<string, unknown> = {};
  for (const key of MACHINE_SETUP_SECTION_KEYS[section])
    if (values[key] !== undefined) out[key] = values[key];
  return out as MachineSetupValues;
}

function isTargetStale(current: SharedModelSetup, patch: SharedModelSetupPatch): boolean {
  return (
    patch.target !== undefined &&
    current.target !== undefined &&
    isNewerStamp(current.target.stamp, patch.target.stamp)
  );
}

/**
 * A machine's copy with `patch` applied: each section and `target` only when
 * its stamp is as new or newer, and for this machine's own edits
 * (`onlyFollowed`) only when the section still follows the shared setup.
 */
export function applySharedModelSetupPatch(
  current: SharedModelSetup,
  patch: SharedModelSetupPatch,
): SharedModelSetup {
  const targetStale = isTargetStale(current, patch);
  const target = patch.target !== undefined && !targetStale ? patch.target : current.target;
  const enabled = targetStale ? current.enabled : (patch.enabled ?? current.enabled);
  const clearSections = !targetStale && patch.clearSections === true;
  // When a new server receives an exclusion patch (`clearSections` + `enabled: false`),
  // clear `localOnly` instead of applying mixed-version `addLocalOnly` guards meant for old builds.
  let localOnly: Array<MachineSetupSection> = targetStale
    ? [...current.localOnly]
    : clearSections && patch.enabled === false
      ? []
      : [...(patch.localOnly ?? current.localOnly)];
  if (!targetStale && !(clearSections && patch.enabled === false)) {
    for (const section of patch.addLocalOnly ?? [])
      if (!localOnly.includes(section)) localOnly.push(section);
    if (patch.removeLocalOnly !== undefined)
      localOnly = localOnly.filter((section) => !patch.removeLocalOnly!.includes(section));
  }
  const baseSections: Record<string, SharedSetupSectionState> = clearSections
    ? {}
    : { ...current.sections };
  const sections: Record<string, SharedSetupSectionState> = { ...baseSections };
  if (!targetStale) {
    for (const section of MACHINE_SETUP_SECTIONS) {
      const next = patch.sections?.[section];
      if (next === undefined) continue;
      if (patch.onlyFollowed === true && localOnly.includes(section)) continue;
      const stored = baseSections[section];
      if (stored !== undefined && isNewerStamp(stored.stamp, next.stamp)) continue;
      sections[section] = { ...next, values: onlySection(section, next.values) };
    }
  }
  const enabledAt = targetStale ? current.enabledAt : (patch.enabledAt ?? current.enabledAt);
  return {
    enabled,
    ...(enabledAt === undefined ? {} : { enabledAt }),
    ...(target === undefined ? {} : { target }),
    sections: sections as SharedModelSetup["sections"],
    localOnly,
  };
}

/** The settings keys and values that write `values` into a machine's own settings. */
export function setupValuesPatch(values: MachineSetupValues): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const key of MACHINE_SETUP_KEYS) {
    const value = values[key];
    if (value === undefined) continue;
    patch[key] =
      key === "modelLanes"
        ? {
            routine: values.modelLanes?.routine ?? [],
            complex: values.modelLanes?.complex ?? [],
            // A flag the section names is written, so a reset on one machine
            // reaches the others. A flag it leaves out (an older peer) keeps
            // this machine's value; a Complex list still clears `complexEmpty`.
            ...(typeof values.modelLanes?.complexEmpty === "boolean"
              ? { complexEmpty: values.modelLanes.complexEmpty }
              : {}),
            ...(typeof values.modelLanes?.complexFallsBackToDaily === "boolean"
              ? { complexFallsBackToDaily: values.modelLanes.complexFallsBackToDaily }
              : {}),
          }
        : value;
  }
  return patch;
}

/**
 * The values a section that follows the shared setup again takes: the shared
 * copy stored here when the write lands, not the one the writer last read.
 */
export function followedSetupValues(
  current: SharedModelSetup,
  patch: SharedModelSetupPatch | undefined,
): Record<string, unknown> {
  if (patch?.removeLocalOnly === undefined || isTargetStale(current, patch)) return {};
  const next = applySharedModelSetupPatch(current, patch);
  const out: Record<string, unknown> = {};
  for (const section of patch.removeLocalOnly) {
    const shared = next.sections[section];
    if (shared !== undefined) Object.assign(out, setupValuesPatch(shared.values));
  }
  return out;
}

/**
 * The model settings a write must not change because its shared copy of their
 * section did not apply: a stale target write, an older section stamp than the
 * stored one, or a section this machine keeps as its own. A write built from
 * an older read then never overwrites a newer edit, which the next publish
 * would stamp as new.
 */
export function blockedSetupKeys(
  current: SharedModelSetup,
  patch: SharedModelSetupPatch | undefined,
): ReadonlyArray<MachineSetupKey> {
  if (patch === undefined) return [];
  if (isTargetStale(current, patch)) {
    return patch.sections === undefined
      ? []
      : MACHINE_SETUP_SECTIONS.flatMap((section) =>
          patch.sections?.[section] !== undefined ? MACHINE_SETUP_SECTION_KEYS[section] : [],
        );
  }
  if (patch.sections === undefined) return [];
  const localOnly = applySharedModelSetupPatch(current, { ...patch, sections: {} }).localOnly;
  const clearSections = patch.clearSections === true;
  return MACHINE_SETUP_SECTIONS.flatMap((section) => {
    const next = patch.sections?.[section];
    if (next === undefined) return [];
    const stored = clearSections ? undefined : current.sections[section];
    const stale = stored !== undefined && isNewerStamp(stored.stamp, next.stamp);
    return stale || localOnly.includes(section) ? MACHINE_SETUP_SECTION_KEYS[section] : [];
  });
}
