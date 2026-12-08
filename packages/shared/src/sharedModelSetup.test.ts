import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  ProviderInstanceId,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applyServerSettingsPatch } from "./serverSettings.ts";
import {
  canonicalJson,
  dismissReplacedEdit,
  enableSharing,
  exchangeOf,
  followSharedSection,
  inSyncWith,
  isNewerStamp,
  keepSectionLocal,
  machineSetupValues,
  mergeSharedModelSetup,
  publishLocalEdits,
  restoreReplacedEdit,
  sectionValues,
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
const T0 = at("2026-12-08T15:00:00.000Z");
const T1 = at("2026-12-08T15:01:00.000Z");
const T2 = at("2026-12-08T15:02:00.000Z");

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

describe("sharedModelSetup", () => {
  it("turns sharing on with the chosen machine's setup in every section (AC-05)", () => {
    const m5 = settings([fable, astra], [sonnet]);
    const m4 = apply(settings([neon]), enableSharing(machineSetupValues(m5), M5, T0));
    expect(m4.modelLanes.complex).toEqual([fable, astra]);
    expect(m4.modelLanes.routine).toEqual([sonnet]);
    expect(m4.sharedModelSetup.enabled).toBe(true);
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
    const base = enableSharing(machineSetupValues(settings([fable, astra])), M5, T0);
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
});
