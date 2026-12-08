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
    const published = publishLocalEdits(m4, M4, T1);
    expect(published?.sections.tracks?.values.modelLanes?.complex).toEqual([astra, fable]);
    expect(published?.sections.tracks?.stamp).toEqual({ updatedAt: T1.toISOString(), ...M4 });
    // Other sections keep their stamp.
    expect(published?.sections.review?.stamp.updatedAt).toBe(T0.toISOString());
  });

  it("never publishes a section this machine keeps as its own, nor before sharing is on (AC-04)", () => {
    expect(publishLocalEdits(settings([neon]), M4, T1)).toBeNull();
    const shared = apply(
      settings([]),
      enableSharing(machineSetupValues(settings([fable])), M5, T0),
    );
    const local = apply(shared, keepSectionLocal(shared.sharedModelSetup, "tracks"));
    const edited = apply(local, { modelLanes: { complex: [neon], routine: [] } });
    expect(publishLocalEdits(edited, M4, T1)).toBeNull();
  });

  it("takes a newer section from a peer and writes it here (AC-02)", () => {
    const base = enableSharing(machineSetupValues(settings([fable])), M5, T0);
    const m5 = apply(settings([]), base);
    const m4 = apply(apply(settings([]), base), { modelLanes: { complex: [neon], routine: [] } });
    const m4Shared = { ...m4, sharedModelSetup: publishLocalEdits(m4, M4, T1)! };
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
    const m4Setup = publishLocalEdits(m4, M4, T2)!;
    const m5 = apply(apply(settings([]), base), { modelLanes: { complex: [astra], routine: [] } });
    const next = apply(m5, mergeSharedModelSetup(m5, exchangeOf(m4Setup), M5, T2)!);
    expect(next.modelLanes.complex).toEqual([neon]);
    expect(next.sharedModelSetup.sections.tracks?.replaced?.values.modelLanes?.complex).toEqual([
      astra,
    ]);
    // An older section from a peer is ignored.
    const old = { ...exchangeOf(base.sharedModelSetup!) };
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
    const own = apply(apply(m4, keepSectionLocal(m4.sharedModelSetup, "tracks")), {
      modelLanes: { complex: [sonnet], routine: [] },
    });
    const m5 = apply(apply(settings([]), base), { modelLanes: { complex: [astra], routine: [] } });
    const m5Setup = publishLocalEdits(m5, M5, T1)!;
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
      mergeSharedModelSetup(offline, exchangeOf(base.sharedModelSetup!), M4, T1)!,
    );
    expect(next.modelLanes.complex).toEqual([fable, astra]);
    expect(next.sharedModelSetup.enabled).toBe(true);
    expect(next.sharedModelSetup.sections.tracks?.replaced).toBeUndefined();
    expect(inSyncWith(next.sharedModelSetup, base.sharedModelSetup!)).toBe(true);
  });

  it("does nothing while sharing is off on both sides", () => {
    const off = settings([neon]);
    expect(mergeSharedModelSetup(off, exchangeOf(off.sharedModelSetup), M4, T1)).toBeNull();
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
