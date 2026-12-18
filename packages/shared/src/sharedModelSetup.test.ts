import {
  DEFAULT_SERVER_SETTINGS,
  MACHINE_SETUP_SECTIONS,
  type ModelSelection,
  ProviderInstanceId,
  type ServerSettings,
  SharedSetupSectionValue,
  TrimmedNonEmptyString,
} from "@specweave-studio/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { applyServerSettingsPatch } from "./serverSettings.ts";
import { followedSetupValues } from "./sharedModelSetupPatch.ts";
import {
  canonicalJson,
  dismissReplacedEdit,
  enableSharing,
  exchangeOf,
  excludeFromSharedSetup,
  followSharedSection,
  inSyncWith,
  isNewerStamp,
  isTargetMember,
  joinSharedSetup,
  keepSectionLocal,
  machineSetupValues,
  makeSharedTarget,
  mergeSharedModelSetup,
  newestSetupStamp,
  publishLocalEdits,
  restoreReplacedEdit,
  sectionValues,
  targetNoticeOf,
  updateSharedTarget,
} from "./sharedModelSetup.ts";

const sel = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const fable = sel("claudeAgent", "claude-fable-5-2");
const astra = sel("codex", "gpt-6-astra");
const neon = sel("copilot", "gemini-4-neon");
const sonnet = sel("claudeAgent", "claude-sonnet-5-5");

/** A stamp time; the shared logic only reads its ISO form. */
const at = (iso: string) => ({ toISOString: () => iso });

const M5 = { environmentId: "env-m5", label: "M5" };
const M4 = { environmentId: "env-m4", label: "m4" };
const M3 = { environmentId: "env-m3", label: "m3" };
const M1 = { environmentId: "env-m1", label: "m1" };
const T0 = at("2026-12-08T15:00:00.000Z");
const T1 = at("2026-12-08T15:01:00.000Z");
const T2 = at("2026-12-08T15:02:00.000Z");
const T3 = at("2026-12-08T15:03:00.000Z");
const T4 = at("2026-12-08T15:04:00.000Z");

function settings(complex: ModelSelection[], routine: ModelSelection[] = []): ServerSettings {
  return applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
    modelLanes: { complex, routine },
  });
}

const apply = (current: ServerSettings, patch: Parameters<typeof applyServerSettingsPatch>[1]) =>
  applyServerSettingsPatch(current, patch);

/** `current` after it publishes its own edits at `now`. */
function published(current: ServerSettings, machine: typeof M5, now: typeof T0): ServerSettings {
  const patch = publishLocalEdits(current, machine, now);
  return patch === null ? current : apply(current, { sharedModelSetup: patch });
}

/** Every machine's copy right after `machine` turned sharing on with `complex`. */
const sharedFrom = (complex: ModelSelection[], machine = M5, now = T0) =>
  apply(settings([]), enableSharing(machineSetupValues(settings(complex)), machine, now));

const LegacyExchange = Schema.Struct({
  enabled: Schema.Boolean,
  enabledAt: Schema.optionalKey(TrimmedNonEmptyString),
  sections: Schema.Struct({
    tracks: Schema.optionalKey(SharedSetupSectionValue),
    review: Schema.optionalKey(SharedSetupSectionValue),
    advisor: Schema.optionalKey(SharedSetupSectionValue),
    fallback: Schema.optionalKey(SharedSetupSectionValue),
  }),
});
const decodeLegacyExchange = Schema.decodeUnknownOption(LegacyExchange);

/** Section values as a build before 1934 decodes them: the two lane flags dropped. */
function withoutFlags<V extends { readonly modelLanes?: object | undefined }>(values: V): V {
  if (values.modelLanes === undefined) return values;
  const {
    complexEmpty: _empty,
    complexFallsBackToDaily: _fallback,
    ...lists
  } = values.modelLanes as Record<string, unknown>;
  return { ...values, modelLanes: lists };
}

/** An exchange as a build before 1934 sends it: tracks without the lane flags. */
function asOlderPeer<E extends ReturnType<typeof exchangeOf>>(exchange: E): E {
  const tracks = exchange.sections.tracks;
  if (tracks === undefined) return exchange;
  return {
    ...exchange,
    sections: { ...exchange.sections, tracks: { ...tracks, values: withoutFlags(tracks.values) } },
  };
}

describe("sharedModelSetup", () => {
  it("turns sharing on with the chosen machine's setup in every section (AC-05)", () => {
    const m5 = settings([fable, astra], [sonnet]);
    const m4 = apply(settings([neon]), enableSharing(machineSetupValues(m5), M5, T0));
    expect(m4.modelLanes.complex).toEqual([fable, astra]);
    expect(m4.modelLanes.routine).toEqual([sonnet]);
    expect(m4.sharedModelSetup.enabled).toBe(true);
    expect(m4.sharedModelSetup.target).toEqual({
      mode: "all",
      environmentIds: [],
      stamp: { updatedAt: T0.toISOString(), ...M5 },
    });
    expect(m4.sharedModelSetup.sections.tracks?.stamp).toEqual({
      updatedAt: T0.toISOString(),
      ...M5,
    });
    expect(Object.keys(m4.sharedModelSetup.sections).sort()).toEqual([
      "advisor",
      "fallback",
      "review",
      "tracks",
    ]);
    // Writing the shared values leaves nothing to publish.
    expect(publishLocalEdits(m4, M4, T1)).toBeNull();
  });

  it("publishes an edit made on a following machine, stamped with it (AC-01)", () => {
    const shared = enableSharing(machineSetupValues(settings([fable, astra])), M5, T0);
    const m4 = apply(apply(settings([]), shared), {
      modelLanes: { complex: [astra, fable], routine: [] },
    });
    const patch = publishLocalEdits(m4, M4, T1);
    expect(patch?.sections?.tracks?.values.modelLanes?.complex).toEqual([astra, fable]);
    expect(patch?.sections?.tracks?.stamp).toEqual({ updatedAt: T1.toISOString(), ...M4 });
    // Only the changed section is written; the others keep their stamp.
    expect(Object.keys(patch?.sections ?? {})).toEqual(["tracks"]);
    expect(published(m4, M4, T1).sharedModelSetup.sections.review?.stamp.updatedAt).toBe(
      T0.toISOString(),
    );
  });

  it("never publishes a section this machine keeps as its own, nor before sharing is on (AC-04)", () => {
    expect(publishLocalEdits(settings([neon]), M4, T1)).toBeNull();
    const shared = apply(
      settings([]),
      enableSharing(machineSetupValues(settings([fable])), M5, T0),
    );
    const local = apply(shared, keepSectionLocal("tracks"));
    const edited = apply(local, { modelLanes: { complex: [neon], routine: [] } });
    expect(publishLocalEdits(edited, M4, T1)).toBeNull();
  });

  it("takes a newer section from a peer and writes it here (AC-02)", () => {
    const base = enableSharing(machineSetupValues(settings([fable])), M5, T0);
    const m5 = apply(settings([]), base);
    const m4 = apply(apply(settings([]), base), { modelLanes: { complex: [neon], routine: [] } });
    const m4Shared = published(m4, M4, T1);
    const patch = mergeSharedModelSetup(m5, exchangeOf(m4Shared.sharedModelSetup), M5, T2);
    const next = apply(m5, patch!);
    expect(next.modelLanes.complex).toEqual([neon]);
    expect(next.sharedModelSetup.sections.tracks?.stamp.environmentId).toBe("env-m4");
    expect(next.sharedModelSetup.sections.tracks?.replaced).toBeUndefined();
    // The same exchange again changes nothing.
    expect(mergeSharedModelSetup(next, exchangeOf(m4Shared.sharedModelSetup), M5, T2)).toBeNull();
  });

  it("ignores an older section and keeps a losing local edit as replaced (D-03)", () => {
    const base = enableSharing(machineSetupValues(settings([fable])), M5, T0);
    // m4 edits at T2, M5 edits at T1 but has not sent it yet.
    const m4 = apply(apply(settings([]), base), { modelLanes: { complex: [neon], routine: [] } });
    const m4Setup = published(m4, M4, T2).sharedModelSetup;
    const m5 = apply(apply(settings([]), base), { modelLanes: { complex: [astra], routine: [] } });
    const next = apply(m5, mergeSharedModelSetup(m5, exchangeOf(m4Setup), M5, T2)!);
    expect(next.modelLanes.complex).toEqual([neon]);
    expect(next.sharedModelSetup.sections.tracks?.replaced?.values.modelLanes?.complex).toEqual([
      astra,
    ]);
    // An older section from a peer is ignored.
    const old = exchangeOf(sharedFrom([fable]).sharedModelSetup);
    expect(mergeSharedModelSetup(next, old, M5, T2)).toBeNull();
    // Put back: the edit becomes the shared value, stamped now.
    const back = apply(next, restoreReplacedEdit(next.sharedModelSetup, "tracks", M5, T2));
    expect(back.modelLanes.complex).toEqual([astra]);
    expect(back.sharedModelSetup.sections.tracks?.replaced).toBeUndefined();
    expect(back.sharedModelSetup.sections.tracks?.stamp.environmentId).toBe("env-m5");
    const dismissed = apply(next, dismissReplacedEdit(next.sharedModelSetup, "tracks"));
    expect(dismissed.modelLanes.complex).toEqual([neon]);
    expect(dismissed.sharedModelSetup.sections.tracks?.replaced).toBeUndefined();
  });

  it("keeps a local-only section's own values but still relays the shared copy (AC-04)", () => {
    const base = enableSharing(machineSetupValues(settings([fable])), M5, T0);
    const m4 = apply(settings([]), base);
    const own = apply(apply(m4, keepSectionLocal("tracks")), {
      modelLanes: { complex: [sonnet], routine: [] },
    });
    const m5 = apply(apply(settings([]), base), { modelLanes: { complex: [astra], routine: [] } });
    const m5Setup = published(m5, M5, T1).sharedModelSetup;
    const next = apply(own, mergeSharedModelSetup(own, exchangeOf(m5Setup), M4, T2)!);
    expect(next.modelLanes.complex).toEqual([sonnet]);
    expect(next.sharedModelSetup.sections.tracks?.values.modelLanes?.complex).toEqual([astra]);
    expect(next.sharedModelSetup.sections.tracks?.replaced).toBeUndefined();
    // "Use the shared setup" writes the shared values and follows again.
    const follow = apply(next, followSharedSection(next.sharedModelSetup, "tracks"));
    expect(follow.modelLanes.complex).toEqual([astra]);
    expect(follow.sharedModelSetup.localOnly).toEqual([]);
    expect(publishLocalEdits(follow, M4, T2)).toBeNull();
  });

  it("a machine turned on later by a peer takes every section and keeps no replaced edit", () => {
    const offline = settings([neon]);
    const next = apply(
      offline,
      mergeSharedModelSetup(
        offline,
        exchangeOf(sharedFrom([fable, astra]).sharedModelSetup),
        M4,
        T1,
      )!,
    );
    expect(next.modelLanes.complex).toEqual([fable, astra]);
    expect(next.sharedModelSetup.enabled).toBe(true);
    expect(next.sharedModelSetup.sections.tracks?.replaced).toBeUndefined();
    expect(inSyncWith(next.sharedModelSetup, sharedFrom([fable, astra]).sharedModelSetup)).toBe(
      true,
    );
  });

  it("does nothing while sharing is off on both sides", () => {
    const off = settings([neon]);
    expect(mergeSharedModelSetup(off, exchangeOf(off.sharedModelSetup), M4, T1)).toBeNull();
  });

  it("keeps an edit published here moments before a peer's newer one as replaced (review 1, #1)", () => {
    const base = sharedFrom([fable]);
    // M5 edits and sends at T1; m4's edit lands at T1 + 30 s, before M5 saw it.
    const m5 = published(apply(base, { modelLanes: { complex: [astra], routine: [] } }), M5, T1);
    const m4 = published(
      apply(base, { modelLanes: { complex: [neon], routine: [] } }),
      M4,
      at("2026-12-08T15:01:30.000Z"),
    );
    const next = apply(m5, mergeSharedModelSetup(m5, exchangeOf(m4.sharedModelSetup), M5, T2)!);
    expect(next.modelLanes.complex).toEqual([neon]);
    expect(next.sharedModelSetup.sections.tracks?.replaced?.values.modelLanes?.complex).toEqual([
      astra,
    ]);
    // The edit keeps its own stamp: put back stamps past the one that replaced it.
    expect(next.sharedModelSetup.sections.tracks?.replaced?.stamp.updatedAt).toBe(T1.toISOString());
    const back = apply(next, restoreReplacedEdit(next.sharedModelSetup, "tracks", M5, T1));
    expect(back.modelLanes.complex).toEqual([astra]);
    expect(Date.parse(back.sharedModelSetup.sections.tracks!.stamp.updatedAt)).toBeGreaterThan(
      Date.parse("2026-12-08T15:01:30.000Z"),
    );
    // An edit made on top of this machine's, long after or not, just supersedes it.
    const m4Saw = apply(
      base,
      mergeSharedModelSetup(base, exchangeOf(m5.sharedModelSetup), M4, T2)!,
    );
    const later = published(
      apply(m4Saw, { modelLanes: { complex: [sonnet], routine: [] } }),
      M4,
      at("2026-12-08T15:01:10.000Z"),
    );
    const quiet = apply(m5, mergeSharedModelSetup(m5, exchangeOf(later.sharedModelSetup), M5, T2)!);
    expect(quiet.modelLanes.complex).toEqual([sonnet]);
    expect(quiet.sharedModelSetup.sections.tracks?.replaced).toBeUndefined();
  });

  it("keeps an edit made offline hours before as replaced when the peer never saw it (review 2, #3)", () => {
    const base = sharedFrom([fable]);
    const m5 = published(apply(base, { modelLanes: { complex: [astra], routine: [] } }), M5, T1);
    const m4 = published(
      apply(base, { modelLanes: { complex: [neon], routine: [] } }),
      M4,
      at("2026-12-08T19:00:00.000Z"),
    );
    const next = apply(m5, mergeSharedModelSetup(m5, exchangeOf(m4.sharedModelSetup), M5, T2)!);
    expect(next.modelLanes.complex).toEqual([neon]);
    expect(next.sharedModelSetup.sections.tracks?.replaced?.values.modelLanes?.complex).toEqual([
      astra,
    ]);
  });

  it("drops the values of a write whose shared section is older or kept local (review 2, #1)", () => {
    const base = sharedFrom([fable]);
    const peer = published(apply(base, { modelLanes: { complex: [neon], routine: [] } }), M4, T1);
    // A merge built from the read before the newer local edit landed.
    const stale = mergeSharedModelSetup(base, exchangeOf(peer.sharedModelSetup), M5, T1)!;
    const newer = published(apply(base, { modelLanes: { complex: [astra], routine: [] } }), M5, T2);
    const next = apply(newer, stale);
    expect(next.modelLanes.complex).toEqual([astra]);
    expect(publishLocalEdits(next, M5, T2)).toBeNull();
    // A section turned local in between keeps its own values.
    const own = apply(apply(base, keepSectionLocal("tracks")), {
      modelLanes: { complex: [sonnet], routine: [] },
    });
    expect(apply(own, stale).modelLanes.complex).toEqual([sonnet]);
  });

  it("stamps an edit past the shared one even when this clock runs behind (review 1, #3)", () => {
    const ahead = sharedFrom([fable], M4, at("2026-12-08T16:00:00.000Z"));
    const edited = apply(ahead, { modelLanes: { complex: [astra], routine: [] } });
    const stamp = publishLocalEdits(edited, M5, T1)?.sections?.tracks?.stamp;
    expect(stamp?.updatedAt).toBe("2026-12-08T16:00:00.001Z");
    expect(isNewerStamp({ ...stamp!, updatedAt: "not a time" }, stamp)).toBe(false);
  });

  it("never lets a write built from an older read undo a newer section (review 1, #4)", () => {
    const base = sharedFrom([fable]);
    const stale = base.sharedModelSetup.sections.tracks!;
    const newer = published(apply(base, { modelLanes: { complex: [neon], routine: [] } }), M4, T1);
    const next = apply(newer, { sharedModelSetup: { sections: { tracks: stale } } });
    expect(next.sharedModelSetup.sections.tracks?.values.modelLanes?.complex).toEqual([neon]);
    // Local-only changes add and remove one section each.
    const two = apply(apply(newer, keepSectionLocal("tracks")), keepSectionLocal("review"));
    expect([...two.sharedModelSetup.localOnly].sort()).toEqual(["review", "tracks"]);
    const one = apply(two, followSharedSection(two.sharedModelSetup, "review"));
    expect(one.sharedModelSetup.localOnly).toEqual(["tracks"]);
  });

  it("takes only a section's own keys from a peer (review 1, #5)", () => {
    const base = sharedFrom([fable]);
    const peer = published(
      apply(base, {
        adversarialReview: { autoOnFeatureComplete: !base.adversarialReview.autoOnFeatureComplete },
      }),
      M4,
      T1,
    );
    const sent = exchangeOf(peer.sharedModelSetup);
    const forged = {
      ...sent,
      sections: {
        ...sent.sections,
        review: {
          ...sent.sections.review!,
          values: { ...sent.sections.review!.values, modelLanes: { complex: [neon], routine: [] } },
        },
      },
    };
    const next = apply(base, mergeSharedModelSetup(base, forged, M5, T2) ?? {});
    expect(next.modelLanes.complex).toEqual([fable]);
    expect(next.sharedModelSetup.sections.review?.values.modelLanes).toBeUndefined();
  });

  it("offers no put back for a section this machine keeps as its own (review 1, #6)", () => {
    const base = sharedFrom([fable]);
    const own = apply(base, {
      sharedModelSetup: {
        sections: {
          tracks: {
            ...base.sharedModelSetup.sections.tracks!,
            replaced: {
              values: { modelLanes: { complex: [astra], routine: [] } },
              stamp: base.sharedModelSetup.sections.tracks!.stamp,
            },
          },
        },
        addLocalOnly: ["tracks"],
      },
    });
    expect(restoreReplacedEdit(own.sharedModelSetup, "tracks", M5, T1)).toEqual({});
  });

  it("follows again with the shared copy stored here, not the writer's older one (review 3, #1)", () => {
    const base = sharedFrom([fable]);
    const own = apply(base, keepSectionLocal("tracks"));
    const cached = own.sharedModelSetup;
    const peer = published(apply(base, { modelLanes: { complex: [neon], routine: [] } }), M4, T1);
    const newer = apply(
      own,
      mergeSharedModelSetup(own, exchangeOf(peer.sharedModelSetup), M5, T2)!,
    );
    const next = apply(newer, followSharedSection(cached, "tracks"));
    expect(next.modelLanes.complex).toEqual([neon]);
    expect(publishLocalEdits(next, M5, T2)).toBeNull();
  });

  it("keeps this machine's edit as replaced after a peer's several edits that never saw it (review 3, #2)", () => {
    const base = sharedFrom([fable]);
    const m5 = published(apply(base, { modelLanes: { complex: [astra], routine: [] } }), M5, T2);
    const first = published(apply(base, { modelLanes: { complex: [neon], routine: [] } }), M4, T1);
    const second = published(
      apply(first, { modelLanes: { complex: [sonnet], routine: [] } }),
      M4,
      at("2026-12-08T15:05:00.000Z"),
    );
    const next = apply(m5, mergeSharedModelSetup(m5, exchangeOf(second.sharedModelSetup), M5, T2)!);
    expect(next.modelLanes.complex).toEqual([sonnet]);
    expect(next.sharedModelSetup.sections.tracks?.replaced?.values.modelLanes?.complex).toEqual([
      astra,
    ]);
  });

  it("never takes this machine's own edit for a section turned local before it lands (review 3, #3)", () => {
    const base = sharedFrom([fable]);
    const edited = apply(base, { modelLanes: { complex: [astra], routine: [] } });
    const patch = publishLocalEdits(edited, M5, T1)!;
    const local = apply(edited, keepSectionLocal("tracks"));
    const next = apply(local, { sharedModelSetup: patch });
    expect(next.sharedModelSetup.sections.tracks?.values.modelLanes?.complex).toEqual([fable]);
  });

  it("orders stamps by time, then machine id", () => {
    const a = { updatedAt: T1.toISOString(), environmentId: "env-a", label: "a" };
    expect(isNewerStamp(a, undefined)).toBe(true);
    expect(isNewerStamp(a, { ...a, updatedAt: T0.toISOString() })).toBe(true);
    expect(isNewerStamp(a, { ...a, environmentId: "env-b" })).toBe(false);
    expect(isNewerStamp({ ...a, environmentId: "env-b" }, a)).toBe(true);
  });

  it("compares values whatever their key order", () => {
    expect(canonicalJson({ b: 1, a: [{ y: 1, x: 2 }] })).toBe(
      canonicalJson({ a: [{ x: 2, y: 1 }], b: 1 }),
    );
    expect(Object.keys(sectionValues(settings([]), "tracks"))).toEqual([
      "modelLanes",
      "defaultModelProviders",
    ]);
  });

  it("shares selectively between M5 and m4 while leaving excluded m3 untouched (1808 AC-03)", () => {
    const patch = enableSharing(machineSetupValues(settings([fable, astra])), M5, T0, {
      target: [M4.environmentId],
    });
    const m5 = apply(settings([fable, astra]), patch);
    expect(m5.sharedModelSetup.target).toEqual({
      mode: "selected",
      environmentIds: ["env-m4", "env-m5"],
      stamp: { updatedAt: T0.toISOString(), ...M5 },
    });

    // m4 is a member and adopts M5's setup via sync.
    const m4 = apply(
      settings([neon]),
      mergeSharedModelSetup(settings([neon]), exchangeOf(m5.sharedModelSetup), M4, T1)!,
    );
    expect(m4.sharedModelSetup.enabled).toBe(true);
    expect(m4.modelLanes.complex).toEqual([fable, astra]);

    // m3 is NOT in target.environmentIds: even if it sees the exchange, it stays disabled and keeps its own tracks.
    const m3Before = settings([sonnet]);
    const m3Patch = mergeSharedModelSetup(m3Before, exchangeOf(m5.sharedModelSetup), M3, T1);
    const m3 = m3Patch === null ? m3Before : apply(m3Before, m3Patch);
    expect(m3.sharedModelSetup.enabled).toBe(false);
    expect(m3.sharedModelSetup.sections).toEqual({});
    expect(m3.modelLanes.complex).toEqual([sonnet]);
    expect(publishLocalEdits(m3, M3, T2)).toBeNull();
  });

  it("rejoining after local edits applies the shared setup and never overwrites the group (1808 AC-04)", () => {
    // M5, m4 and m3 all share [fable] at T0.
    const initial = enableSharing(machineSetupValues(settings([fable])), M5, T0, {
      target: [M4.environmentId, M3.environmentId],
    });
    const m5 = apply(settings([fable]), initial);
    const m4 = apply(settings([fable]), initial);
    const m3Initial = apply(settings([fable]), initial);

    // At T1, m3 is excluded (M5 + m4 remain).
    const narrowed = makeSharedTarget(
      [M5.environmentId, M4.environmentId],
      M5,
      T1,
      m5.sharedModelSetup.target?.stamp,
    );
    const m5Narrow = apply(m5, updateSharedTarget(narrowed));
    const m4Narrow = apply(m4, updateSharedTarget(narrowed));
    const m3Excluded = apply(
      m3Initial,
      mergeSharedModelSetup(m3Initial, targetNoticeOf(m5Narrow.sharedModelSetup)!, M3, T1)!,
    );
    expect(m3Excluded.sharedModelSetup.enabled).toBe(false);
    expect(m3Excluded.sharedModelSetup.sections).toEqual({});
    expect(m3Excluded.modelLanes.complex).toEqual([fable]);

    // While excluded, m3 edits its own tracks locally to [sonnet]. No shared edit happens on M5/m4.
    const m3Local = apply(m3Excluded, { modelLanes: { complex: [sonnet], routine: [] } });
    expect(publishLocalEdits(m3Local, M3, T2)).toBeNull();

    // Path A: m3 is re-added to the target and learns it via offline sync (mergeSharedModelSetup).
    const readded = makeSharedTarget(
      [M5.environmentId, M4.environmentId, M3.environmentId],
      M5,
      T3,
      narrowed.stamp,
    );
    const m5Readded = apply(m5Narrow, updateSharedTarget(readded));
    const m3RejoinedViaSync = apply(
      m3Local,
      mergeSharedModelSetup(m3Local, exchangeOf(m5Readded.sharedModelSetup), M3, T3)!,
    );
    expect(m3RejoinedViaSync.sharedModelSetup.enabled).toBe(true);
    expect(m3RejoinedViaSync.modelLanes.complex).toEqual([fable]);
    expect(m3RejoinedViaSync.sharedModelSetup.sections.tracks?.replaced).toBeUndefined();
    // Crucial: m3 has nothing to publish over M5/m4!
    expect(publishLocalEdits(m3RejoinedViaSync, M3, T4)).toBeNull();

    // Path B: m3 clicks "Join shared setup" in the UI (atomic joinSharedSetup).
    const m3RejoinedViaUi = apply(
      m3Local,
      joinSharedSetup(m4Narrow.sharedModelSetup, readded, m3Local.modelLanes),
    );
    expect(m3RejoinedViaUi.sharedModelSetup.enabled).toBe(true);
    expect(m3RejoinedViaUi.modelLanes.complex).toEqual([fable]);
    expect(publishLocalEdits(m3RejoinedViaUi, M3, T4)).toBeNull();
  });

  it("rejects post-exclusion edits from non-members while admitting baseline sections (1808 AC-03, AC-05)", () => {
    // T0: M5 starts sharing [fable] with m4 and m3.
    const base = enableSharing(machineSetupValues(settings([fable])), M5, T0, {
      target: [M4.environmentId, M3.environmentId],
    });
    const m5 = apply(settings([fable]), base);
    const m4 = apply(settings([fable]), base);
    const m3OldState = apply(settings([fable]), base);

    // T1: M5 leaves the group; m4 and m1 form the group (baseline still stamped by env-m5 at T0 <= T1).
    const m4AndM1 = makeSharedTarget(
      [M4.environmentId, M1.environmentId],
      M4,
      T1,
      m4.sharedModelSetup.target?.stamp,
    );
    const m4Updated = apply(m4, updateSharedTarget(m4AndM1));
    const m1Joined = apply(
      settings([neon]),
      mergeSharedModelSetup(settings([neon]), exchangeOf(m4Updated.sharedModelSetup), M1, T2)!,
    );
    // m1 still receives the T0 baseline stamped by env-m5 because T0 <= T1.
    expect(m1Joined.modelLanes.complex).toEqual([fable]);

    // T2: Offline excluded m3 (still holding old T0 target) edits Tracks to [sonnet] at T2 > T1.
    const m3RogueEdit = published(
      apply(m3OldState, { modelLanes: { complex: [sonnet], routine: [] } }),
      M3,
      T2,
    );
    // When m3's rogue exchange reaches m4, m4 rejects m3's post-exclusion edit.
    const mergeOnM4 = mergeSharedModelSetup(
      m4Updated,
      exchangeOf(m3RogueEdit.sharedModelSetup),
      M4,
      T3,
    );
    expect(mergeOnM4).toBeNull();
    expect(m4Updated.modelLanes.complex).toEqual([fable]);

    // Excluded M5 receiving an old peer's exchange (target: undefined) stays disabled and keeps its local tracks.
    const m5Excluded = apply(apply(m5, excludeFromSharedSetup(m4AndM1)), {
      modelLanes: { complex: [astra], routine: [] },
    });
    expect(m5Excluded.sharedModelSetup.enabled).toBe(false);
    expect(m5Excluded.sharedModelSetup.localOnly).toEqual([]);
    const legacyExchange = {
      enabled: true,
      enabledAt: T0.toISOString(),
      sections: exchangeOf(m4.sharedModelSetup).sections,
    };
    expect(mergeSharedModelSetup(m5Excluded, legacyExchange, M5, T3)).toBeNull();
    expect(m5Excluded.modelLanes.complex).toEqual([astra]);
  });

  it("keeps mixed-version compatibility: legacy exchange schema ignores new keys and exclude sets addLocalOnly (1808 AC-05)", () => {
    const m5 = apply(
      settings([fable]),
      enableSharing(machineSetupValues(settings([fable])), M5, T0, {
        target: [M4.environmentId],
      }),
    );
    const sent = exchangeOf(m5.sharedModelSetup, M5.environmentId);
    const decoded = decodeLegacyExchange(sent);
    expect(Option.isSome(decoded)).toBe(true);
    expect(
      decoded.pipe(
        Option.map((value) => value.enabled),
        Option.getOrUndefined,
      ),
    ).toBe(true);

    // Exclude patch carries addLocalOnly for all 4 sections so an old server protects its values.
    const target = makeSharedTarget([M5.environmentId, M4.environmentId], M5, T1);
    const excludePatch = excludeFromSharedSetup(target);
    expect(excludePatch.sharedModelSetup?.addLocalOnly).toEqual([...MACHINE_SETUP_SECTIONS]);
    // On a new server, applying excludePatch clears sections AND resets localOnly to [].
    const next = apply(sharedFrom([fable]), excludePatch);
    expect(next.sharedModelSetup.enabled).toBe(false);
    expect(next.sharedModelSetup.sections).toEqual({});
    expect(next.sharedModelSetup.localOnly).toEqual([]);
    expect(next.sharedModelSetup.target).toEqual(target);
  });

  it("disables sharing when fewer than 2 machines are selected and allows clean re-enable (1808 AC-03)", () => {
    const base = sharedFrom([fable]);
    const offTarget = makeSharedTarget(
      [M5.environmentId],
      M5,
      T1,
      base.sharedModelSetup.target?.stamp,
    );
    expect(offTarget.environmentIds).toEqual([]);
    expect(isTargetMember(offTarget, M5.environmentId)).toBe(false);

    const disabled = apply(base, updateSharedTarget(offTarget));
    expect(disabled.sharedModelSetup.enabled).toBe(false);
    expect(disabled.sharedModelSetup.sections).toEqual({});

    // A stale target patch cannot revert a newer target or overwrite local values.
    const staleReenable = enableSharing(machineSetupValues(settings([neon])), M4, T0);
    const stillDisabled = apply(disabled, staleReenable);
    expect(stillDisabled.sharedModelSetup.enabled).toBe(false);
    expect(stillDisabled.modelLanes.complex).toEqual([fable]);

    // Re-enabling with afterTarget stamps past the disable and takes effect.
    const reenabled = apply(
      disabled,
      enableSharing(machineSetupValues(settings([astra])), M5, T2, {
        target: [M4.environmentId],
        afterTarget: disabled.sharedModelSetup.target?.stamp,
      }),
    );
    expect(reenabled.sharedModelSetup.enabled).toBe(true);
    expect(reenabled.sharedModelSetup.target?.environmentIds).toEqual(["env-m4", "env-m5"]);
    expect(reenabled.modelLanes.complex).toEqual([astra]);
    // Every section shares target.stamp (=== enabledAt), even when afterTarget floors past now.
    const skewedReenable = enableSharing(machineSetupValues(settings([sonnet])), M5, T0, {
      target: [M4.environmentId],
      afterTarget: {
        updatedAt: T3.toISOString(),
        environmentId: M4.environmentId,
        label: M4.label,
      },
    });
    expect(skewedReenable.sharedModelSetup?.sections?.tracks?.stamp).toEqual(
      skewedReenable.sharedModelSetup?.target?.stamp,
    );
    expect(skewedReenable.sharedModelSetup?.enabledAt).toBe(
      skewedReenable.sharedModelSetup?.target?.stamp.updatedAt,
    );
  });

  it("handles clock skew in both directions: preserves baseline from departing ahead-clock member and rejects excluded behind-clock edits (1808)", () => {
    // Direction 1: Departing M5 has clock ahead (T3) when editing tracks; M4 removes M5 at T1 using newestSetupStamp.
    const base = enableSharing(machineSetupValues(settings([fable])), M5, T0, {
      target: [M4.environmentId],
    });
    const m5Edited = published(
      apply(apply(settings([fable]), base), { modelLanes: { complex: [astra], routine: [] } }),
      M5,
      T3,
    );
    const m4Synced = apply(
      apply(settings([fable]), base),
      mergeSharedModelSetup(
        apply(settings([fable]), base),
        exchangeOf(m5Edited.sharedModelSetup, M5.environmentId),
        M4,
        T1,
      )!,
    );
    expect(m4Synced.modelLanes.complex).toEqual([astra]);
    // M4 removes M5 and adds M1 at local clock T1 < T3, flooring target.stamp past newestSetupStamp.
    const m4AndM1 = makeSharedTarget(
      [M4.environmentId, M1.environmentId],
      M4,
      T1,
      newestSetupStamp(m4Synced.sharedModelSetup),
    );
    const m4Next = apply(m4Synced, updateSharedTarget(m4AndM1));
    const m1Joined = apply(
      settings([neon]),
      mergeSharedModelSetup(
        settings([neon]),
        exchangeOf(m4Next.sharedModelSetup, M4.environmentId),
        M1,
        T1,
      )!,
    );
    expect(m1Joined.sharedModelSetup.enabled).toBe(true);
    expect(m1Joined.modelLanes.complex).toEqual([astra]);

    // Direction 2: Excluded m3 has clock behind M5's exclusion target stamp (T2), edits locally (floored at T0+1ms < T2).
    const trio = enableSharing(machineSetupValues(settings([fable])), M5, T0, {
      target: [M4.environmentId, M3.environmentId],
    });
    const m5Trio = apply(settings([fable]), trio);
    const m3Stale = apply(settings([fable]), trio);
    const excludeM3 = makeSharedTarget(
      [M5.environmentId, M4.environmentId],
      M5,
      T2,
      m5Trio.sharedModelSetup.target?.stamp,
    );
    const m5OnlyM4 = apply(m5Trio, updateSharedTarget(excludeM3));
    const m3BehindEdit = published(
      apply(m3Stale, { modelLanes: { complex: [sonnet], routine: [] } }),
      M3,
      { toISOString: () => "2026-12-08T14:59:00.000Z" },
    );
    // m3's stamp is T0+1ms <= T2, yet m5 MUST reject it because fromEnvironmentId (env-m3) is excluded.
    const mergeOnM5 = mergeSharedModelSetup(
      m5OnlyM4,
      exchangeOf(m3BehindEdit.sharedModelSetup, M3.environmentId),
      M5,
      T3,
    );
    expect(mergeOnM5).toBeNull();
    expect(m5OnlyM4.modelLanes.complex).toEqual([fable]);
  });

  it("keeps updateSharedTarget non-enabling, ignores malformed disabled all-target exchanges, and guards stale followedSetupValues (1808)", () => {
    const target = makeSharedTarget([M5.environmentId, M4.environmentId], M5, T1);
    const patch = updateSharedTarget(target);
    expect(patch.sharedModelSetup?.enabled).toBeUndefined();
    const disabledM4 = settings([neon]);
    const stillDisabled = apply(disabledM4, patch);
    expect(stillDisabled.sharedModelSetup.enabled).toBe(false);

    // Malformed exchange with enabled: false and mode: "all" must not turn sharing on.
    const allTarget = makeSharedTarget("all", M5, T1);
    const malformed = { enabled: false, target: allTarget, sections: {} };
    const merged = mergeSharedModelSetup(disabledM4, malformed, M4, T2);
    if (merged !== null) {
      expect(apply(disabledM4, merged).sharedModelSetup.enabled).toBe(false);
    }

    // Stale target patch in followedSetupValues returns {}.
    const base = apply(
      settings([fable]),
      enableSharing(machineSetupValues(settings([fable])), M5, T2, { target: [M4.environmentId] }),
    );
    const olderTarget = makeSharedTarget([M5.environmentId, M4.environmentId], M4, T0);
    expect(
      followedSetupValues(base.sharedModelSetup, {
        target: olderTarget,
        removeLocalOnly: ["tracks"],
      }),
    ).toEqual({});
  });
});

describe("sharedModelSetup with an empty Complex track", () => {
  const emptyOff = (current: ServerSettings) =>
    apply(current, {
      modelLanes: {
        complex: [],
        routine: [sonnet],
        complexEmpty: true,
        complexFallsBackToDaily: false,
      },
    });

  it("publishes both flags, and a copy shared before them still matches", () => {
    expect(sectionValues(settings([fable], [sonnet]), "tracks").modelLanes).toEqual({
      routine: [sonnet],
      complex: [fable],
      complexEmpty: false,
      complexFallsBackToDaily: true,
    });
    // The copy every machine holds was shared by an older build, without flags.
    const m4 = sharedFrom([fable]);
    const stored = m4.sharedModelSetup.sections.tracks!;
    const legacy = apply(m4, {
      sharedModelSetup: {
        sections: { tracks: { ...stored, values: withoutFlags(stored.values) } },
      },
    });
    expect(legacy.sharedModelSetup.sections.tracks?.values.modelLanes).toEqual({
      complex: [fable],
      routine: [],
    });
    expect(publishLocalEdits(legacy, M4, T1)).toBeNull();
  });

  it("carries an empty Complex and the switch off to a peer, and a reset back", () => {
    const base = enableSharing(machineSetupValues(settings([fable])), M5, T0);
    const m5 = apply(settings([]), base);
    const m4 = emptyOff(apply(settings([]), base));
    expect(sectionValues(m4, "tracks").modelLanes).toEqual({
      routine: [sonnet],
      complex: [],
      complexEmpty: true,
      complexFallsBackToDaily: false,
    });
    const m4Shared = published(m4, M4, T1);
    const taken = apply(
      m5,
      mergeSharedModelSetup(m5, exchangeOf(m4Shared.sharedModelSetup), M5, T2)!,
    );
    expect(taken.modelLanes).toEqual({
      complex: [],
      routine: [sonnet],
      complexEmpty: true,
      complexFallsBackToDaily: false,
    });

    // M5 puts the built-in order back and the switch on; m4 follows.
    const reset = published(
      apply(taken, {
        modelLanes: {
          complex: [],
          routine: [sonnet],
          complexEmpty: false,
          complexFallsBackToDaily: true,
        },
      }),
      M5,
      T3,
    );
    const back = apply(
      m4Shared,
      mergeSharedModelSetup(m4Shared, exchangeOf(reset.sharedModelSetup), M4, T4)!,
    );
    expect(back.modelLanes).toEqual({ complex: [], routine: [sonnet] });
    expect(mergeSharedModelSetup(back, exchangeOf(reset.sharedModelSetup), M4, T4)).toBeNull();
  });

  it("keeps both flags when an older peer's section leaves them out (AC-02)", () => {
    const base = enableSharing(machineSetupValues(settings([fable])), M5, T0);
    const m4 = published(emptyOff(apply(settings([]), base)), M4, T1);
    // An older M5 changes its Daily list and publishes only the two lists.
    const older = published(
      apply(apply(settings([]), base), { modelLanes: { complex: [], routine: [neon] } }),
      M5,
      T2,
    );
    const next = apply(
      m4,
      mergeSharedModelSetup(m4, asOlderPeer(exchangeOf(older.sharedModelSetup)), M4, T3)!,
    );
    expect(next.modelLanes).toEqual({
      complex: [],
      routine: [neon],
      complexEmpty: true,
      complexFallsBackToDaily: false,
    });
  });

  it("clears only complexEmpty when an older peer saves a Complex list, and converges in one round", () => {
    const base = enableSharing(machineSetupValues(settings([fable])), M5, T0);
    const m4 = published(emptyOff(apply(settings([]), base)), M4, T1);
    const older = published(
      apply(apply(settings([]), base), { modelLanes: { complex: [astra], routine: [] } }),
      M5,
      T2,
    );
    const next = apply(
      m4,
      mergeSharedModelSetup(m4, asOlderPeer(exchangeOf(older.sharedModelSetup)), M4, T3)!,
    );
    expect(next.modelLanes).toEqual({
      complex: [astra],
      routine: [],
      complexFallsBackToDaily: false,
    });
    // The copy m4 stores records the switch it kept, so a section without the
    // flags never makes m4 publish. The older peer then has nothing to take.
    expect(next.sharedModelSetup.sections.tracks?.values.modelLanes).toEqual({
      complex: [astra],
      routine: [],
      complexEmpty: false,
      complexFallsBackToDaily: false,
    });
    expect(publishLocalEdits(next, M4, T4)).toBeNull();
    const m4Again = next;
    const olderMerge = mergeSharedModelSetup(
      older,
      asOlderPeer(exchangeOf(m4Again.sharedModelSetup)),
      M5,
      T4,
    );
    const olderAfter = olderMerge === null ? older : apply(older, olderMerge);
    expect(olderAfter.modelLanes).toEqual(older.modelLanes);
    expect(publishLocalEdits(olderAfter, M5, T4)).toBeNull();
    expect(
      mergeSharedModelSetup(m4Again, asOlderPeer(exchangeOf(olderAfter.sharedModelSetup)), M4, T4),
    ).toBeNull();
  });
});

describe("sharedModelSetup with an older peer relaying the Complex flags", () => {
  const M6 = { environmentId: "env-m6", label: "m6" };
  const T5 = at("2026-12-08T15:05:00.000Z");
  const base = enableSharing(machineSetupValues(settings([fable])), M5, T0);
  const start = () => apply(settings([]), base);
  const lanes = (complexEmpty: boolean, fallsBack = true) =>
    ({
      modelLanes: { complex: [], routine: [], complexEmpty, complexFallsBackToDaily: fallsBack },
    }) as const;
  const merged = (
    current: ServerSettings,
    exchange: ReturnType<typeof exchangeOf>,
    machine: typeof M5,
    now: typeof T0,
  ) => {
    const patch = mergeSharedModelSetup(current, exchange, machine, now);
    return patch === null ? current : apply(current, patch);
  };
  const sent = (from: ServerSettings) => exchangeOf(from.sharedModelSetup);
  /** What an older machine stores and sends on: the section without the flags. */
  const relayed = (from: ServerSettings) => asOlderPeer(sent(from));

  it("never republishes a stale flag after an older peer relays a newer reset", () => {
    // Everyone has M5's empty Complex.
    let m5 = published(apply(start(), lanes(true)), M5, T1);
    let m6 = merged(start(), sent(m5), M6, T1);
    expect(m6.modelLanes.complexEmpty).toBe(true);
    // M5 resets to the built-in order; older m4 is the only one m6 hears.
    m5 = published(apply(m5, lanes(false)), M5, T2);
    m6 = merged(m6, relayed(m5), M6, T3);
    // m6 keeps its flag (AC-02) and records it, so nothing differs to publish.
    expect(m6.modelLanes).toEqual({ complex: [], routine: [], complexEmpty: true });
    expect(m6.sharedModelSetup.sections.tracks?.stamp.environmentId).toBe(M5.environmentId);
    expect(publishLocalEdits(m6, M6, T4)).toBeNull();
    // What m6 relays is what it received: never its own flag under M5's stamp.
    expect(sent(m6).sections.tracks?.values.modelLanes).toEqual({ complex: [], routine: [] });
    expect(mergeSharedModelSetup(m5, sent(m6), M5, T4)).toBeNull();
    // M5's own copy of the same edit names the flags and replaces the guess.
    m6 = merged(m6, sent(m5), M6, T5);
    expect(m6.modelLanes).toEqual({ complex: [], routine: [] });
    expect(publishLocalEdits(m6, M6, T5)).toBeNull();
    expect(mergeSharedModelSetup(m6, sent(m5), M6, T5)).toBeNull();
    expect(mergeSharedModelSetup(m6, relayed(m5), M6, T5)).toBeNull();
  });

  it("never spreads a guessed flag with a later edit of the lists", () => {
    let m5 = published(apply(start(), lanes(true)), M5, T1);
    let m6 = merged(start(), sent(m5), M6, T1);
    m5 = published(apply(m5, lanes(false)), M5, T2);
    m6 = merged(m6, relayed(m5), M6, T3);
    expect(m6.modelLanes.complexEmpty).toBe(true);
    // m6 edits its Daily list before it hears M5 itself: the edit spreads, its guess does not.
    m6 = published(
      apply(m6, { modelLanes: { complex: [], routine: [neon], complexEmpty: true } }),
      M6,
      T4,
    );
    expect(sent(m6).sections.tracks?.values.modelLanes).toEqual({ complex: [], routine: [neon] });
    expect(publishLocalEdits(m6, M6, T4)).toBeNull();
    m5 = merged(m5, sent(m6), M5, T5);
    expect(m5.modelLanes).toEqual({ complex: [], routine: [neon] });
    expect(publishLocalEdits(m5, M5, T5)).toBeNull();
    expect(mergeSharedModelSetup(m6, sent(m5), M6, T5)).toBeNull();
    // Residual: m6 keeps its stale flag until a machine edits that flag again.
    expect(m6.modelLanes.complexEmpty).toBe(true);
    // A flag it then changes itself is its own choice again, and spreads.
    m6 = published(apply(m6, lanes(false, false)), M6, T5);
    expect(sent(m6).sections.tracks?.values.modelLanes).toEqual({
      complex: [],
      routine: [],
      complexEmpty: false,
      complexFallsBackToDaily: false,
    });
  });

  it("keeps an unsent local edit when the same edit arrives again with its flags", () => {
    let m5 = published(apply(start(), lanes(true)), M5, T1);
    let m6 = merged(start(), sent(m5), M6, T1);
    m5 = published(apply(m5, lanes(false)), M5, T2);
    m6 = merged(m6, relayed(m5), M6, T3);
    // A person changes Daily on m6; M5's own copy of the old edit arrives before m6 publishes.
    m6 = apply(m6, { modelLanes: { complex: [], routine: [neon], complexEmpty: true } });
    expect(mergeSharedModelSetup(m6, sent(m5), M6, T4)).toBeNull();
    m6 = published(m6, M6, T4);
    expect(m6.modelLanes.routine).toEqual([neon]);
    m5 = merged(m5, sent(m6), M5, T5);
    expect(m5.modelLanes.routine).toEqual([neon]);
  });

  it("takes a relayed edit's flags once the machine that made it is heard (two new machines)", () => {
    const m5 = published(apply(start(), lanes(true, false)), M5, T1);
    const m4 = merged(start(), relayed(m5), M4, T2);
    // m6 hears the older m4 first, then M5, then m4 again.
    let m6 = merged(start(), sent(m4), M6, T2);
    expect(m6.modelLanes).toEqual({ complex: [], routine: [] });
    expect(publishLocalEdits(m6, M6, T2)).toBeNull();
    m6 = merged(m6, sent(m5), M6, T3);
    expect(m6.modelLanes).toEqual({
      complex: [],
      routine: [],
      complexEmpty: true,
      complexFallsBackToDaily: false,
    });
    expect(publishLocalEdits(m6, M6, T3)).toBeNull();
    expect(mergeSharedModelSetup(m6, sent(m4), M6, T4)).toBeNull();
    // Both new machines hold the same copy and stay quiet.
    expect(mergeSharedModelSetup(m5, sent(m6), M5, T4)).toBeNull();
    expect(mergeSharedModelSetup(m6, sent(m5), M6, T4)).toBeNull();
    expect(inSyncWith(m5.sharedModelSetup, m6.sharedModelSetup)).toBe(true);
  });

  it("still publishes a flag a new machine edits beside an older peer, and converges", () => {
    const m5 = published(apply(start(), lanes(true)), M5, T1);
    let m6 = merged(start(), sent(m5), M6, T2);
    expect(publishLocalEdits(m6, M6, T2)).toBeNull();
    // m6 turns the switch off and puts Complex back: a real edit, published with both flags.
    m6 = published(apply(m6, lanes(false, false)), M6, T3);
    expect(m6.sharedModelSetup.sections.tracks?.stamp.environmentId).toBe(M6.environmentId);
    expect(sent(m6).sections.tracks?.values.modelLanes).toEqual({
      complex: [],
      routine: [],
      complexEmpty: false,
      complexFallsBackToDaily: false,
    });
    // The older m4 relays it without flags; M5 hears m4 first, then m6.
    const m4 = merged(start(), relayed(m6), M4, T3);
    let m5After = merged(m5, sent(m4), M5, T4);
    expect(m5After.modelLanes).toEqual({ complex: [], routine: [], complexEmpty: true });
    expect(publishLocalEdits(m5After, M5, T4)).toBeNull();
    m5After = merged(m5After, sent(m6), M5, T4);
    expect(m5After.modelLanes).toEqual({
      complex: [],
      routine: [],
      complexFallsBackToDaily: false,
    });
    expect(publishLocalEdits(m5After, M5, T5)).toBeNull();
    expect(mergeSharedModelSetup(m6, sent(m5After), M6, T5)).toBeNull();
    expect(mergeSharedModelSetup(m5After, sent(m6), M5, T5)).toBeNull();
  });

  it("joins an older peer's setup without spreading this machine's flags (review round 2, #2)", () => {
    // The group's copy, as an older build stores it: no flags and nothing assumed.
    const group = sharedFrom([], M4);
    const stored = group.sharedModelSetup.sections.tracks!;
    const older = apply(group, {
      sharedModelSetup: {
        sections: { tracks: { ...stored, values: withoutFlags(stored.values) } },
      },
    });
    const m6Before = apply(settings([], [neon]), lanes(true, false));
    const target = makeSharedTarget("all", M6, T1);
    const m6 = apply(
      m6Before,
      joinSharedSetup(older.sharedModelSetup, target, m6Before.modelLanes),
    );
    expect(m6.modelLanes).toEqual({
      complex: [],
      routine: [],
      complexEmpty: true,
      complexFallsBackToDaily: false,
    });
    expect(m6.sharedModelSetup.sections.tracks?.assumed).toEqual([
      "complexEmpty",
      "complexFallsBackToDaily",
    ]);
    expect(publishLocalEdits(m6, M6, T2)).toBeNull();
    // What it relays is the group's copy, never its own flags.
    expect(sent(m6).sections.tracks?.values.modelLanes).toEqual({ complex: [], routine: [] });
    // Joining from a new machine's copy that only assumed the flags does the same.
    const m6Again = apply(
      m6Before,
      joinSharedSetup(m6.sharedModelSetup, target, m6Before.modelLanes),
    );
    expect(publishLocalEdits(m6Again, M6, T2)).toBeNull();
    expect(sent(m6Again).sections.tracks?.values.modelLanes).toEqual({ complex: [], routine: [] });
  });

  it("never assumes complexEmpty beside a Complex list, so a later reset spreads (review round 2, #3)", () => {
    let m5 = published(apply(start(), lanes(true)), M5, T1);
    let m6 = merged(start(), sent(m5), M6, T1);
    expect(m6.modelLanes.complexEmpty).toBe(true);
    // An older m4 saves a Complex list; M5 hears it while m6 is away.
    const m4 = published(
      apply(merged(start(), relayed(m5), M4, T1), {
        modelLanes: { complex: [astra], routine: [] },
      }),
      M4,
      T2,
    );
    m5 = merged(m5, relayed(m4), M5, T3);
    expect(m5.modelLanes.complex).toEqual([astra]);
    expect(m5.sharedModelSetup.sections.tracks?.values.modelLanes?.complexEmpty).toBe(false);
    expect(m5.sharedModelSetup.sections.tracks?.assumed ?? []).not.toContain("complexEmpty");
    // M5 puts the built-in order back: the reset names complexEmpty.
    m5 = published(apply(m5, lanes(false)), M5, T4);
    expect(sent(m5).sections.tracks?.values.modelLanes?.complexEmpty).toBe(false);
    m6 = merged(m6, sent(m5), M6, T5);
    expect(m6.modelLanes.complexEmpty ?? false).toBe(false);
  });

  it("replaces assumed flags in a local-only section when the same edit arrives with them (review round 2, #4)", () => {
    const m5 = published(apply(start(), lanes(true, false)), M5, T1);
    let m6 = apply(apply(start(), keepSectionLocal("tracks")), {
      modelLanes: { complex: [], routine: [neon] },
    });
    m6 = merged(m6, relayed(m5), M6, T2);
    expect(m6.sharedModelSetup.sections.tracks?.assumed).toEqual([
      "complexEmpty",
      "complexFallsBackToDaily",
    ]);
    m6 = merged(m6, sent(m5), M6, T3);
    expect(m6.sharedModelSetup.sections.tracks?.assumed).toBeUndefined();
    // The local list is untouched until the person follows the shared setup again.
    expect(m6.modelLanes.routine).toEqual([neon]);
    const followed = apply(m6, followSharedSection(m6.sharedModelSetup, "tracks"));
    expect(followed.modelLanes).toEqual({
      complex: [],
      routine: [],
      complexEmpty: true,
      complexFallsBackToDaily: false,
    });
  });
});
