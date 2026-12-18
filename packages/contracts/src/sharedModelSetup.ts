/**
 * One model setup shared across all or a selected subset of paired machines
 * (1711, 1808): the tracks, Sources order, Review, advisor and fallback, kept
 * the same on each machine in the target set. Every machine stores the shared
 * copy in its own settings and writes it into its own settings file; paired
 * servers swap the copy and the newer stamp of each section and target wins.
 *
 * @module sharedModelSetup
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AdversarialReviewSettingsPatch } from "./adversarialReview.ts";
import { AdvisorSettingsPatch } from "./advisor.ts";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { ModelLanesOverride } from "./taskRouting.ts";

/** The parts of the model setup that are shared, each on its own. */
export const MACHINE_SETUP_SECTIONS = ["tracks", "review", "advisor", "fallback"] as const;
export const MachineSetupSection = Schema.Literals(MACHINE_SETUP_SECTIONS);
export type MachineSetupSection = typeof MachineSetupSection.Type;

/**
 * Model settings by their server setting key. On a machine every key of a
 * section is present; a project override holds only the keys it sets.
 */
export const MachineSetupValues = Schema.Struct({
  modelLanes: Schema.optionalKey(ModelLanesOverride),
  /** The Sources order. */
  defaultModelProviders: Schema.optionalKey(
    Schema.Array(ProviderInstanceId).check(Schema.isMaxLength(16)),
  ),
  adversarialReview: Schema.optionalKey(AdversarialReviewSettingsPatch),
  advisor: Schema.optionalKey(AdvisorSettingsPatch),
  providerLimitFallbackModels: Schema.optionalKey(
    Schema.Array(ModelSelection).check(Schema.isMaxLength(8)),
  ),
  providerLimitExcludedModels: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        model: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
        instanceId: Schema.optionalKey(ProviderInstanceId),
      }),
    ).check(Schema.isMaxLength(64)),
  ),
});
export type MachineSetupValues = typeof MachineSetupValues.Type;
export type MachineSetupKey = keyof MachineSetupValues;

export const MACHINE_SETUP_KEYS = [
  "modelLanes",
  "defaultModelProviders",
  "adversarialReview",
  "advisor",
  "providerLimitFallbackModels",
  "providerLimitExcludedModels",
] as const satisfies ReadonlyArray<MachineSetupKey>;

export const MACHINE_SETUP_SECTION_KEYS: Readonly<
  Record<MachineSetupSection, ReadonlyArray<MachineSetupKey>>
> = {
  tracks: ["modelLanes", "defaultModelProviders"],
  review: ["adversarialReview"],
  advisor: ["advisor"],
  fallback: ["providerLimitFallbackModels", "providerLimitExcludedModels"],
};

/** Who changed a section or target set, and when. */
export const SharedSetupStamp = Schema.Struct({
  /** ISO time of the change. */
  updatedAt: TrimmedNonEmptyString,
  /** The machine it was made on; breaks a tie of equal times. */
  environmentId: TrimmedNonEmptyString,
  label: Schema.String,
});
export type SharedSetupStamp = typeof SharedSetupStamp.Type;

/**
 * Which paired machines share the model setup (1808).
 * - `all`: every paired machine (current and future). Legacy setups with
 *   `enabled: true` and no `target` behave as `{ mode: "all" }`.
 * - `selected`: only the listed `environmentIds` (full member list including
 *   the origin; fewer than 2 means sharing is off).
 */
export const SharedSetupTargetMode = Schema.Literals(["all", "selected"]);
export type SharedSetupTargetMode = typeof SharedSetupTargetMode.Type;

export const SharedSetupTarget = Schema.Struct({
  mode: SharedSetupTargetMode,
  environmentIds: Schema.Array(TrimmedNonEmptyString)
    .check(Schema.isMaxLength(64))
    .pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  stamp: SharedSetupStamp,
});
export type SharedSetupTarget = typeof SharedSetupTarget.Type;

/** Machine id to the ISO time of its latest edit that a section's value includes. */
export const SharedSetupSeen = Schema.Record(Schema.String, Schema.String).check(
  Schema.isMaxProperties(64),
);
export type SharedSetupSeen = typeof SharedSetupSeen.Type;

export const SharedSetupSectionValue = Schema.Struct({
  values: MachineSetupValues,
  stamp: SharedSetupStamp,
  /**
   * The latest edit time of each machine that this one was made on top of, by
   * machine id: tells an edit that saw this machine's last one from one that did not.
   */
  seen: Schema.optionalKey(SharedSetupSeen),
});
export type SharedSetupSectionValue = typeof SharedSetupSectionValue.Type;

/** The Complex flags of `modelLanes` that a build before 1934 leaves out of a section. */
export const SHARED_SETUP_LANE_FLAGS = ["complexEmpty", "complexFallsBackToDaily"] as const;
export const SharedSetupLaneFlag = Schema.Literals(SHARED_SETUP_LANE_FLAGS);
export type SharedSetupLaneFlag = typeof SharedSetupLaneFlag.Type;

/** One shared section as this machine knows it. */
export const SharedSetupSectionState = Schema.Struct({
  values: MachineSetupValues,
  stamp: SharedSetupStamp,
  seen: Schema.optionalKey(SharedSetupSeen),
  /**
   * Flags the section arrived without (relayed by an older build): `values`
   * holds this machine's own value for each, so it never reads as an edit
   * here, and it is never sent on. A copy of the same stamp that names them wins.
   */
  assumed: Schema.optionalKey(Schema.Array(SharedSetupLaneFlag)),
  /**
   * An edit made on this machine that a newer one from another machine
   * replaced before it could spread; offered back until dismissed.
   */
  replaced: Schema.optionalKey(SharedSetupSectionValue),
});
export type SharedSetupSectionState = typeof SharedSetupSectionState.Type;

export const SharedSetupSections = Schema.Struct({
  tracks: Schema.optionalKey(SharedSetupSectionState),
  review: Schema.optionalKey(SharedSetupSectionState),
  advisor: Schema.optionalKey(SharedSetupSectionState),
  fallback: Schema.optionalKey(SharedSetupSectionState),
});
export type SharedSetupSections = typeof SharedSetupSections.Type;

/**
 * This machine's copy of the shared setup. Off until a person chooses which
 * machine's setup is shared and with which machines; then it spreads across
 * the target set.
 */
export const SharedModelSetup = Schema.Struct({
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** When sharing was turned on; a later choice wins over an earlier one. */
  enabledAt: Schema.optionalKey(TrimmedNonEmptyString),
  /** Which machines participate; omitted on legacy setups (treated as all). */
  target: Schema.optionalKey(SharedSetupTarget),
  sections: SharedSetupSections.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** Sections this machine keeps as its own: never written from, nor sent to, the others. */
  localOnly: Schema.Array(MachineSetupSection).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type SharedModelSetup = typeof SharedModelSetup.Type;

/**
 * A change to this machine's copy. Each section and `target` is taken only
 * when its stamp is at least as new as the stored one, so a write built from
 * an older read never undoes a newer edit or membership change. `addLocalOnly`
 * and `removeLocalOnly` change one section each, so two quick clicks never
 * undo each other.
 */
export const SharedModelSetupPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  enabledAt: Schema.optionalKey(TrimmedNonEmptyString),
  target: Schema.optionalKey(SharedSetupTarget),
  sections: Schema.optionalKey(SharedSetupSections),
  /** Drops previously stored sections before applying `sections` (when `target` is not stale). */
  clearSections: Schema.optionalKey(Schema.Boolean),
  /** Replaces the whole list; only turning sharing on/off or joining sends it. */
  localOnly: Schema.optionalKey(Schema.Array(MachineSetupSection)),
  addLocalOnly: Schema.optionalKey(Schema.Array(MachineSetupSection)),
  removeLocalOnly: Schema.optionalKey(Schema.Array(MachineSetupSection)),
  /** This machine's own edits: never taken for a section kept local by the time it lands. */
  onlyFollowed: Schema.optionalKey(Schema.Boolean),
});
export type SharedModelSetupPatch = typeof SharedModelSetupPatch.Type;

export const DEFAULT_SHARED_MODEL_SETUP: SharedModelSetup = {
  enabled: false,
  sections: {},
  localOnly: [],
};

/** What paired servers swap: the shared sections and target, never a machine's own choices. */
export const SharedModelSetupExchange = Schema.Struct({
  enabled: Schema.Boolean,
  enabledAt: Schema.optionalKey(TrimmedNonEmptyString),
  target: Schema.optionalKey(SharedSetupTarget),
  /** Optional sender machine id for response shaping on updated servers; omitted by older builds. */
  fromEnvironmentId: Schema.optionalKey(TrimmedNonEmptyString),
  sections: Schema.Struct({
    tracks: Schema.optionalKey(SharedSetupSectionValue),
    review: Schema.optionalKey(SharedSetupSectionValue),
    advisor: Schema.optionalKey(SharedSetupSectionValue),
    fallback: Schema.optionalKey(SharedSetupSectionValue),
  }),
});
export type SharedModelSetupExchange = typeof SharedModelSetupExchange.Type;

/** A machine's setup from before sharing was turned on, kept on the device that turned it on. */
export const MachineSetupSnapshot = Schema.Struct({
  environmentId: TrimmedNonEmptyString,
  label: Schema.String,
  createdAt: TrimmedNonEmptyString,
  values: MachineSetupValues,
});
export type MachineSetupSnapshot = typeof MachineSetupSnapshot.Type;
