/**
 * The model setup shared across all or a selected subset of paired machines
 * (1711, 1808). Pure: a server hands in its own settings and what a peer sent,
 * and writes the patch this returns through its own settings write.
 *
 * - An edit on a member machine that follows a section becomes that section's
 *   shared value, stamped with the time and the machine (`publishLocalEdits`).
 * - `target` controls membership (`all` paired machines, or `selected` with 2+
 *   environment ids including the origin). Newest `target.stamp` wins.
 * - Per section the newer stamp wins (time, then machine id). A member machine
 *   that follows the section writes the winning values into its own settings;
 *   an edit of its own that lost is kept as `replaced` (`mergeSharedModelSetup`).
 * - Excluding a machine clears its stored `sections` while keeping its local
 *   settings untouched, so a later rejoin never overwrites the group.
 * - A section in `localOnly` keeps this machine's values and is never sent.
 *
 * @module sharedModelSetup
 */
import * as DateTime from "effect/DateTime";
import {
  complexFallsBackToDaily,
  isComplexTrackEmpty,
  MACHINE_SETUP_SECTION_KEYS,
  MACHINE_SETUP_SECTIONS,
  SHARED_SETUP_LANE_FLAGS,
  type MachineSetupSection,
  type MachineSetupValues,
  type ServerSettings,
  type ServerSettingsPatch,
  type SharedModelSetup,
  type SharedModelSetupExchange,
  type SharedModelSetupPatch,
  type SharedSetupLaneFlag,
  type SharedSetupSectionState,
  type SharedSetupStamp,
  type SharedSetupTarget,
} from "@specweave-studio/contracts";

import { mergeModelLanesPatch } from "./serverSettings.ts";
import {
  applySharedModelSetupPatch,
  isNewerStamp,
  onlySection,
  setupValuesPatch,
  time,
} from "./sharedModelSetupPatch.ts";

export { applySharedModelSetupPatch, isNewerStamp };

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

/** Canonical sorted, deduplicated non-empty machine ids. */
export function normalizeTargetIds(ids: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  for (const raw of ids) {
    const trimmed = raw.trim();
    if (trimmed.length > 0) seen.add(trimmed);
  }
  return [...seen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Whether `target` defines an active shared group (all machines, or 2+ selected machines). */
export function isTargetActive(target: SharedSetupTarget | undefined, enabled: boolean): boolean {
  if (target === undefined) return enabled;
  return target.mode === "all" || target.environmentIds.length >= 2;
}

/** Whether `environmentId` participates in `target` (undefined target = legacy all machines). */
export function isTargetMember(
  target: SharedSetupTarget | undefined,
  environmentId: string,
): boolean {
  if (target === undefined) return true;
  if (target.mode === "all") return true;
  return target.environmentIds.length >= 2 && target.environmentIds.includes(environmentId);
}

/** Newest stamp among `stamps` (ignoring undefined), or undefined when none exist. */
export function newestStamp(
  stamps: ReadonlyArray<SharedSetupStamp | undefined>,
): SharedSetupStamp | undefined {
  let best: SharedSetupStamp | undefined;
  for (const stamp of stamps) {
    if (stamp !== undefined && isNewerStamp(stamp, best)) best = stamp;
  }
  return best;
}

/** Newest stamp stored anywhere in `setup` (its target and all sections). */
export function newestSetupStamp(
  setup: SharedModelSetup | undefined,
): SharedSetupStamp | undefined {
  if (setup === undefined) return undefined;
  return newestStamp([
    setup.target?.stamp,
    ...MACHINE_SETUP_SECTIONS.map((section) => setup.sections[section]?.stamp),
  ]);
}

/** Winning target across multiple setups: explicit target beats undefined, newest stamp wins. */
export function winningTargetOf(
  targets: ReadonlyArray<SharedSetupTarget | undefined>,
): SharedSetupTarget | undefined {
  let best: SharedSetupTarget | undefined;
  for (const target of targets) {
    best = resolveWinningTarget(best, target).target;
  }
  return best;
}

/** Builds a stamped `SharedSetupTarget`; fewer than 2 selected ids disables sharing. */
export function makeSharedTarget(
  spec: "all" | ReadonlyArray<string>,
  by: SetupMachine,
  now: SetupClock,
  after?: SharedSetupStamp,
): SharedSetupTarget {
  const stamp = stampOf(by, now, after);
  if (spec === "all") return { mode: "all", environmentIds: [], stamp };
  const ids = normalizeTargetIds(spec);
  return {
    mode: "selected",
    environmentIds: ids.length >= 2 ? [...ids] : [],
    stamp,
  };
}

/** One section's values as a machine holds them: every key of the section present. */
export function sectionValues(
  settings: SetupSettings,
  section: MachineSetupSection,
): MachineSetupValues {
  switch (section) {
    case "tracks":
      return {
        // Both flags, so a peer that receives them can tell a reset to the
        // default from an older build that leaves them out. `sameSetupValues`
        // reads an absent flag as its default, so a copy shared before them still matches.
        modelLanes: {
          routine: settings.modelLanes.routine,
          complex: settings.modelLanes.complex,
          complexEmpty: isComplexTrackEmpty(settings.modelLanes),
          complexFallsBackToDaily: complexFallsBackToDaily(settings.modelLanes),
        },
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** `inner` with its keys sorted and undefined keys dropped, when it is a plain object. */
function sortedKeys(inner: unknown): unknown {
  return isPlainObject(inner)
    ? Object.fromEntries(
        Object.entries(inner)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      )
    : inner;
}

/** JSON with object keys sorted, so two equal values read alike whatever order they were built in. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => sortedKeys(inner));
}

/**
 * Whether two setup values are the same. Both Complex flags of a `modelLanes`
 * read as their meaning, so an absent flag (a copy from a build before 1934)
 * equals the default and a stray `complexEmpty` beside a list counts as false.
 */
export function sameSetupValues(a: unknown, b: unknown): boolean {
  const comparable = (value: unknown) =>
    JSON.stringify(value ?? null, (key, inner: unknown) =>
      sortedKeys(
        key === "modelLanes" && isPlainObject(inner)
          ? {
              ...inner,
              complexEmpty: isComplexTrackEmpty(inner),
              complexFallsBackToDaily: complexFallsBackToDaily(inner),
            }
          : inner,
      ),
    );
  return comparable(a) === comparable(b);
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

/** The settings patch that writes `values` into a machine's own settings. */
export function valuesPatch(values: MachineSetupValues): ServerSettingsPatch {
  return setupValuesPatch(values) as ServerSettingsPatch;
}

/** What this machine sends a member peer: the shared sections and target, without its own replaced edits. */
export function exchangeOf(
  setup: SharedModelSetup,
  fromEnvironmentId?: string,
): SharedModelSetupExchange {
  const sections: Record<string, unknown> = {};
  for (const section of MACHINE_SETUP_SECTIONS) {
    const state = setup.sections[section];
    if (state !== undefined)
      sections[section] = {
        values: withoutAssumed(state),
        stamp: state.stamp,
        ...(state.seen === undefined ? {} : { seen: state.seen }),
      };
  }
  return {
    enabled: setup.enabled,
    ...(setup.enabledAt === undefined ? {} : { enabledAt: setup.enabledAt }),
    ...(setup.target === undefined ? {} : { target: setup.target }),
    ...(fromEnvironmentId === undefined ? {} : { fromEnvironmentId }),
    sections: sections as SharedModelSetupExchange["sections"],
  };
}

/**
 * Target-only notice for an excluded peer: carries `enabled: false` and empty
 * `sections` so older servers treat it as a no-op while updated servers learn
 * the newer `target` and stop syncing without touching their local settings.
 */
export function targetNoticeOf(
  setup: Pick<SharedModelSetup, "target">,
  fromEnvironmentId?: string,
): SharedModelSetupExchange | null {
  if (setup.target === undefined) return null;
  return {
    enabled: false,
    target: setup.target,
    ...(fromEnvironmentId === undefined ? {} : { fromEnvironmentId }),
    sections: {},
  };
}

/** What an edit made on top of `state` has seen: everything `state` saw, and `state` itself. */
function seenWith(state: SharedSetupSectionState): Record<string, string> {
  const seen: Record<string, string> = { ...state.seen };
  const before = seen[state.stamp.environmentId];
  if (before === undefined || time(before) < time(state.stamp.updatedAt))
    seen[state.stamp.environmentId] = state.stamp.updatedAt;
  return seen;
}

/**
 * The shared sections that this machine's own edits change: each followed
 * section whose values here differ from the shared ones, stamped now (past
 * the stamp it replaces, so a peer's clock running ahead never makes a new
 * edit look older). Null when sharing is off, this machine is not in the
 * target set, or nothing differs.
 */
export function publishLocalEdits(
  settings: SetupSettings,
  machine: SetupMachine,
  now: SetupClock,
): SharedModelSetupPatch | null {
  const setup = settings.sharedModelSetup;
  if (!setup.enabled || !isTargetMember(setup.target, machine.environmentId)) return null;
  const sections: Record<string, SharedSetupSectionState> = {};
  for (const section of MACHINE_SETUP_SECTIONS) {
    if (setup.localOnly.includes(section)) continue;
    const local = sectionValues(settings, section);
    const shared = setup.sections[section];
    if (shared !== undefined && sameSetupValues(local, shared.values)) continue;
    // A flag this machine only assumed and did not change stays assumed: the
    // edit spreads without it, so a guess never overrides another machine's choice.
    const carried = (shared?.assumed ?? []).filter(
      (flag) =>
        local.modelLanes?.[flag] === shared?.values.modelLanes?.[flag] &&
        // A Complex list settles complexEmpty: it is known, not a guess.
        !(flag === "complexEmpty" && (local.modelLanes?.complex ?? []).length > 0),
    );
    sections[section] = {
      values: local,
      stamp: stampOf(machine, now, shared?.stamp),
      ...(shared === undefined ? {} : { seen: seenWith(shared) }),
      ...(shared?.replaced === undefined ? {} : { replaced: shared.replaced }),
      ...(carried.length === 0 ? {} : { assumed: carried }),
    };
  }
  return Object.keys(sections).length === 0
    ? null
    : { sections: sections as SharedModelSetup["sections"], onlyFollowed: true };
}

/**
 * The Complex flags a section's `modelLanes` leaves out (an older build
 * relayed it) and that its lists do not settle: a Complex list with entries
 * is never empty by choice, so `complexEmpty` is then known, not assumed.
 */
function missingFlags(values: MachineSetupValues): ReadonlyArray<SharedSetupLaneFlag> {
  const lanes = values.modelLanes;
  if (lanes === undefined) return [];
  return SHARED_SETUP_LANE_FLAGS.filter(
    (flag) =>
      typeof lanes[flag] !== "boolean" && !(flag === "complexEmpty" && complexListed(lanes)),
  );
}

/** A Complex list with entries and no `complexEmpty`: the flag is false, whoever sent it. */
function complexListed(lanes: NonNullable<MachineSetupValues["modelLanes"]>): boolean {
  return typeof lanes.complexEmpty !== "boolean" && (lanes.complex ?? []).length > 0;
}

/**
 * `state` with each flag its values leave out set to the value this machine
 * holds once it took them (`after`), and those flags listed as `assumed`: the
 * stored copy then agrees with this machine's settings, so leaving a flag out
 * never reads as a local edit that a publish would spread.
 */
function withHeldFlags(
  state: SharedSetupSectionState,
  after: SetupSettings["modelLanes"],
): SharedSetupSectionState {
  const { assumed: _assumed, ...rest } = state;
  const lanes = state.values.modelLanes;
  if (lanes === undefined) return rest;
  const missing = missingFlags(state.values);
  const settled = complexListed(lanes);
  if (missing.length === 0 && !settled) return rest;
  const held = {
    complexEmpty: isComplexTrackEmpty(after),
    complexFallsBackToDaily: complexFallsBackToDaily(after),
  };
  const filled: Record<string, unknown> = { ...lanes };
  if (settled) filled.complexEmpty = false;
  for (const flag of missing) filled[flag] = held[flag];
  return {
    ...rest,
    values: {
      ...state.values,
      modelLanes: filled as NonNullable<MachineSetupValues["modelLanes"]>,
    },
    ...(missing.length === 0 ? {} : { assumed: [...missing] }),
  };
}

/** A stored section's values as received: without the flags this machine filled in. */
function withoutAssumed(state: SharedSetupSectionState): MachineSetupValues {
  const lanes = state.values.modelLanes;
  if (state.assumed === undefined || state.assumed.length === 0 || lanes === undefined)
    return state.values;
  const sent: Record<string, unknown> = { ...lanes };
  for (const flag of state.assumed) delete sent[flag];
  return { ...state.values, modelLanes: sent as NonNullable<MachineSetupValues["modelLanes"]> };
}

/** Whether `sent` is the same edit as `mine` and names a flag `mine` only assumed. */
function namesAssumedFlag(
  mine: SharedSetupSectionState | undefined,
  sent: { readonly values: MachineSetupValues; readonly stamp: SharedSetupStamp },
): boolean {
  if (mine?.assumed === undefined || mine.assumed.length === 0) return false;
  if (
    mine.stamp.environmentId !== sent.stamp.environmentId ||
    time(mine.stamp.updatedAt) !== time(sent.stamp.updatedAt)
  )
    return false;
  const lanes = sent.values.modelLanes;
  return mine.assumed.some((flag) => typeof lanes?.[flag] === "boolean");
}

/** The tracks a machine holding `lanes` holds after it writes `values`, or its own when it does not. */
function lanesAfter(
  lanes: SetupSettings["modelLanes"],
  values: MachineSetupValues,
  writes: boolean,
): SetupSettings["modelLanes"] {
  const patch = setupValuesPatch(values).modelLanes as
    | Parameters<typeof mergeModelLanesPatch>[1]
    | undefined;
  return writes && patch !== undefined ? mergeModelLanesPatch(lanes, patch) : lanes;
}

/**
 * Reconciles target membership: newest `target.stamp` wins, and an explicit
 * `target` always wins over a legacy peer's omitted `target`.
 */
function resolveWinningTarget(
  current: SharedSetupTarget | undefined,
  incoming: SharedSetupTarget | undefined,
): { readonly target: SharedSetupTarget | undefined; readonly changed: boolean } {
  if (current === undefined) {
    return { target: incoming, changed: incoming !== undefined };
  }
  if (incoming === undefined) {
    return { target: current, changed: false };
  }
  if (isNewerStamp(incoming.stamp, current.stamp)) {
    return { target: incoming, changed: true };
  }
  return { target: current, changed: false };
}

/**
 * Whether an incoming section may enter the active group: always allowed for
 * `all` / legacy setups; for `selected` groups, allowed when stamped by a
 * current member OR when stamped at or before `target.stamp` (baseline setup
 * predating a member's removal). Rejects post-exclusion edits by non-members.
 */
function isSectionAdmitted(
  winningTarget: SharedSetupTarget | undefined,
  stamp: SharedSetupStamp,
): boolean {
  if (winningTarget === undefined || winningTarget.mode === "all") return true;
  if (winningTarget.environmentIds.includes(stamp.environmentId)) return true;
  return time(stamp.updatedAt) <= time(winningTarget.stamp.updatedAt);
}

/**
 * What a peer's shared setup changes here, as one settings patch: reconciles
 * `target` first, then (if this machine is a member) merges sections where a
 * newer stamp won and writes followed values into this machine's own settings.
 *
 * - If this machine is excluded by the winning `target`, it disables sharing
 *   and clears stored `sections` while keeping its local model settings intact.
 * - If this machine transitions from excluded/off to member (`joining`), it
 *   force-applies incoming shared values for followed sections so diverged
 *   local edits never overwrite the shared group on the next publish.
 * - Incoming sections from a sender excluded by `winningTarget` are never
 *   admitted, even if that peer's clock runs behind `winningTarget.stamp`.
 * - An edit of this machine's that a newer section replaces while already
 *   sharing is kept as `replaced`.
 */
export function mergeSharedModelSetup(
  settings: SetupSettings,
  incoming: SharedModelSetupExchange,
  machine: SetupMachine,
  now: SetupClock,
): ServerSettingsPatch | null {
  const current = settings.sharedModelSetup;
  const { target: winningTarget, changed: targetChanged } = resolveWinningTarget(
    current.target,
    incoming.target,
  );
  const senderExcluded =
    winningTarget?.mode === "selected" &&
    incoming.fromEnvironmentId !== undefined &&
    !isTargetMember(winningTarget, incoming.fromEnvironmentId);
  const memberNow =
    winningTarget === undefined
      ? current.enabled || incoming.enabled
      : isTargetMember(winningTarget, machine.environmentId) &&
        (current.enabled || (incoming.enabled && !senderExcluded));

  if (!memberNow) {
    const hasStoredSections = Object.keys(current.sections).length > 0;
    if (!current.enabled && !targetChanged && !hasStoredSections) return null;
    return {
      sharedModelSetup: {
        enabled: false,
        ...(winningTarget !== undefined ? { target: winningTarget } : {}),
        clearSections: true,
        localOnly: [],
      },
    };
  }

  const joining = !current.enabled;
  const enabledAt =
    current.enabledAt === undefined
      ? incoming.enabledAt
      : incoming.enabledAt === undefined || time(current.enabledAt) >= time(incoming.enabledAt)
        ? current.enabledAt
        : incoming.enabledAt;
  const sections: Record<string, SharedSetupSectionState> = {};
  const local: Record<string, unknown> = {};
  if (!senderExcluded) {
    for (const section of MACHINE_SETUP_SECTIONS) {
      const sent = incoming.sections[section];
      if (sent === undefined) continue;
      if (!isSectionAdmitted(winningTarget, sent.stamp)) continue;
      // Only the section's own keys: a peer never changes another section through this one.
      const received = {
        values: onlySection(section, sent.values),
        stamp: sent.stamp,
        ...(sent.seen === undefined ? {} : { seen: sent.seen }),
      };
      const mine = joining ? undefined : current.sections[section];
      const followed = joining ? true : !current.localOnly.includes(section);
      // The same edit is taken again only when it names a flag this copy had to
      // assume, and never over an edit made here that has not been sent yet. A
      // section kept local has no such edit: its settings are its own.
      if (
        !joining &&
        !isNewerStamp(received.stamp, mine?.stamp) &&
        !(
          namesAssumedFlag(mine, received) &&
          (!followed || sameSetupValues(sectionValues(settings, section), mine!.values))
        )
      )
        continue;
      const here = sectionValues(settings, section);
      const theirs = withHeldFlags(
        received,
        lanesAfter(settings.modelLanes, received.values, followed),
      );
      const unsent = mine !== undefined && !sameSetupValues(here, mine.values);
      const unseen =
        mine !== undefined &&
        mine.stamp.environmentId === machine.environmentId &&
        // Turning sharing on is not an edit: the chosen machine's setup was already everyone's.
        mine.stamp.updatedAt !== current.enabledAt &&
        time(theirs.seen?.[machine.environmentId] ?? "") < time(mine.stamp.updatedAt);
      // Before sharing was on (or on rejoin), the machine's old setup is not a shared edit.
      const lost =
        !joining &&
        followed &&
        current.enabled &&
        !sameSetupValues(here, theirs.values) &&
        (unsent || unseen);
      const replaced = lost
        ? { values: here, stamp: unsent ? stampOf(machine, now, mine?.stamp) : mine!.stamp }
        : mine?.replaced;
      sections[section] = { ...theirs, ...(replaced === undefined ? {} : { replaced }) };
      if (followed && !sameSetupValues(here, theirs.values)) Object.assign(local, theirs.values);
    }
  }
  const turnedOn = memberNow !== current.enabled || enabledAt !== current.enabledAt;
  if (!turnedOn && !targetChanged && Object.keys(sections).length === 0) return null;
  return {
    ...valuesPatch(local as MachineSetupValues),
    sharedModelSetup: {
      ...(turnedOn ? { enabled: true } : {}),
      ...(turnedOn && enabledAt !== undefined ? { enabledAt } : {}),
      ...(targetChanged && winningTarget !== undefined ? { target: winningTarget } : {}),
      ...(joining ? { clearSections: true, localOnly: [] } : {}),
      sections: sections as SharedModelSetup["sections"],
    },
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
        [section]: {
          values: state.replaced.values,
          stamp: stampOf(machine, now, state.stamp),
          seen: seenWith(state),
        },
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
 * Exclusion patch for a machine removed from the shared group. Keeps local
 * model settings intact. New servers clear stored `sections` and `localOnly`
 * and store `target`; older servers that do not know `target` or
 * `clearSections` still honor `addLocalOnly` across all four sections so an
 * older member never overwrites them.
 */
export function excludeFromSharedSetup(target: SharedSetupTarget): ServerSettingsPatch {
  return {
    sharedModelSetup: {
      enabled: false,
      target,
      clearSections: true,
      addLocalOnly: [...MACHINE_SETUP_SECTIONS],
    },
  };
}

/**
 * Atomic join patch for a machine entering or re-joining an active shared
 * group: writes the group's current values, sections and updated `target` in
 * one patch so diverged local edits never overwrite the shared group.
 * `modelLanes` is the joining machine's own: a Complex flag the group's copy
 * leaves out keeps its value there and is stored as assumed, as a join by
 * `mergeSharedModelSetup` does, so it is never published as a new edit.
 */
export function joinSharedSetup(
  shared: SharedModelSetup,
  target: SharedSetupTarget,
  modelLanes: SetupSettings["modelLanes"],
): ServerSettingsPatch {
  const sections: Record<string, SharedSetupSectionState> = {};
  const values: Record<string, unknown> = {};
  for (const section of MACHINE_SETUP_SECTIONS) {
    const state = shared.sections[section];
    if (state === undefined) continue;
    // The group's copy as it was sent: a flag the source only assumed is its guess, not the group's.
    const clean = onlySection(section, withoutAssumed(state));
    const joined = withHeldFlags(
      {
        values: clean,
        stamp: state.stamp,
        ...(state.seen === undefined ? {} : { seen: state.seen }),
      },
      lanesAfter(modelLanes, clean, true),
    );
    sections[section] = joined;
    Object.assign(values, joined.values);
  }
  return {
    ...valuesPatch(values as MachineSetupValues),
    sharedModelSetup: {
      enabled: true,
      ...(shared.enabledAt === undefined ? {} : { enabledAt: shared.enabledAt }),
      target,
      clearSections: true,
      sections: sections as SharedModelSetup["sections"],
      localOnly: [],
    },
  };
}

/** Updates target membership on an already-enabled machine (or disables if inactive). */
export function updateSharedTarget(target: SharedSetupTarget): ServerSettingsPatch {
  if (target.mode === "selected" && target.environmentIds.length < 2) {
    return excludeFromSharedSetup(target);
  }
  return {
    sharedModelSetup: {
      target,
    },
  };
}

export interface EnableSharingOptions {
  /** `"all"` (default) or explicit recipient environment ids (origin is always included). */
  readonly target?: "all" | ReadonlyArray<string> | undefined;
  /** Floor stamp for `target` when re-enabling after a prior target change. */
  readonly afterTarget?: SharedSetupStamp | undefined;
  /** Floor stamps for sections when re-sharing over an existing shared setup. */
  readonly afterSections?: SharedModelSetup["sections"] | undefined;
}

/**
 * Sharing turned on with `values` (the chosen machine's setup) as every
 * section, stamped now: written to each target machine in one patch with the
 * values themselves. A machine's own choices (`localOnly`) start empty.
 */
export function enableSharing(
  values: MachineSetupValues,
  chosen: SetupMachine,
  now: SetupClock,
  options?: EnableSharingOptions,
): ServerSettingsPatch {
  const targetSpec =
    options?.target === undefined || options.target === "all"
      ? ("all" as const)
      : [chosen.environmentId, ...options.target];
  const targetFloor = newestStamp([
    options?.afterTarget,
    ...MACHINE_SETUP_SECTIONS.map((section) => options?.afterSections?.[section]?.stamp),
  ]);
  const target = makeSharedTarget(targetSpec, chosen, now, targetFloor);
  if (!isTargetActive(target, true)) {
    return excludeFromSharedSetup(target);
  }
  const sections: Record<string, SharedSetupSectionState> = {};
  for (const section of MACHINE_SETUP_SECTIONS) {
    const part: Record<string, unknown> = {};
    for (const key of MACHINE_SETUP_SECTION_KEYS[section])
      if (values[key] !== undefined) part[key] = values[key];
    sections[section] = { values: part as MachineSetupValues, stamp: target.stamp };
  }
  return {
    ...valuesPatch(values as MachineSetupValues),
    sharedModelSetup: {
      enabled: true,
      enabledAt: target.stamp.updatedAt,
      target,
      clearSections: true,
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
