/**
 * Applying a change to a machine's copy of the shared model setup (1711). Kept
 * apart from `sharedModelSetup.ts` so the settings patch code imports only this.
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

/**
 * A machine's copy with `patch` applied: each section only when its stamp is
 * as new or newer, and for this machine's own edits (`onlyFollowed`) only when
 * the section still follows the shared setup.
 */
export function applySharedModelSetupPatch(
  current: SharedModelSetup,
  patch: SharedModelSetupPatch,
): SharedModelSetup {
  let localOnly = patch.localOnly ?? current.localOnly;
  for (const section of patch.addLocalOnly ?? [])
    if (!localOnly.includes(section)) localOnly = [...localOnly, section];
  if (patch.removeLocalOnly !== undefined)
    localOnly = localOnly.filter((section) => !patch.removeLocalOnly!.includes(section));
  const sections: Record<string, SharedSetupSectionState> = { ...current.sections };
  for (const section of MACHINE_SETUP_SECTIONS) {
    const next = patch.sections?.[section];
    if (next === undefined) continue;
    if (patch.onlyFollowed === true && localOnly.includes(section)) continue;
    const stored = current.sections[section];
    if (stored !== undefined && isNewerStamp(stored.stamp, next.stamp)) continue;
    sections[section] = { ...next, values: onlySection(section, next.values) };
  }
  const enabledAt = patch.enabledAt ?? current.enabledAt;
  return {
    enabled: patch.enabled ?? current.enabled,
    ...(enabledAt === undefined ? {} : { enabledAt }),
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
        ? { routine: values.modelLanes?.routine ?? [], complex: values.modelLanes?.complex ?? [] }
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
  if (patch?.removeLocalOnly === undefined) return {};
  const next = applySharedModelSetupPatch(current, patch);
  let out: Record<string, unknown> = {};
  for (const section of patch.removeLocalOnly) {
    const shared = next.sections[section];
    if (shared !== undefined) out = { ...out, ...setupValuesPatch(shared.values) };
  }
  return out;
}

/**
 * The model settings a write must not change because its shared copy of their
 * section did not apply: an older stamp than the stored one, or a section this
 * machine keeps as its own. A write built from an older read then never
 * overwrites a newer edit, which the next publish would stamp as new.
 */
export function blockedSetupKeys(
  current: SharedModelSetup,
  patch: SharedModelSetupPatch | undefined,
): ReadonlyArray<MachineSetupKey> {
  if (patch?.sections === undefined) return [];
  const localOnly = applySharedModelSetupPatch(current, { ...patch, sections: {} }).localOnly;
  return MACHINE_SETUP_SECTIONS.flatMap((section) => {
    const next = patch.sections?.[section];
    if (next === undefined) return [];
    const stored = current.sections[section];
    const stale = stored !== undefined && isNewerStamp(stored.stamp, next.stamp);
    return stale || localOnly.includes(section) ? MACHINE_SETUP_SECTION_KEYS[section] : [];
  });
}
