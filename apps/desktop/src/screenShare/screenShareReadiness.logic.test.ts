import type { ScreenShareControlBlock } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  parseReadinessNote,
  type ReadinessNote,
  READINESS_EVERY_MS,
  ScreenShareReadinessTracker,
} from "./screenShareReadiness.logic.ts";

function rig(version = "1.0.470") {
  const state = {
    screenRecording: true,
    control: "accessibility" as ScreenShareControlBlock | null,
    note: null as ReadinessNote | null,
    writes: [] as Array<ReadinessNote | null>,
    enabled: true,
    notices: 0,
    changes: 0,
    timers: [] as Array<{ ms: number; run: () => void }>,
  };
  const tracker = new ScreenShareReadinessTracker({
    screenRecording: () => state.screenRecording,
    control: () => Promise.resolve(state.control),
    controlList: "device_control",
    version,
    readNote: () => state.note,
    writeNote: (next) => {
      state.note = next;
      state.writes.push(next);
    },
    enabled: () => state.enabled,
    lostAfterUpdate: () => void (state.notices += 1),
    after: (ms, run) => {
      state.timers.push({ ms, run });
      return () => undefined;
    },
    changed: () => void (state.changes += 1),
  });
  return { tracker, state };
}

describe("ScreenShareReadinessTracker (1519)", () => {
  it("reports what is missing, and tells only when the reading moved", async () => {
    const { tracker, state } = rig();
    expect(tracker.current()).toBeUndefined();
    expect(await tracker.check()).toEqual({
      screenRecording: true,
      control: "accessibility",
      controlList: "device_control",
      controlWasAllowed: false,
    });
    expect(state.changes).toBe(1);
    await tracker.check();
    expect(state.changes).toBe(1);
    state.screenRecording = false;
    await tracker.check();
    expect(state.changes).toBe(2);
  });

  it("notes the version control was allowed on, once, and hints at a stale switch after", async () => {
    const { tracker, state } = rig("1.0.470");
    state.control = null;
    await tracker.check();
    await tracker.check();
    expect(state.writes).toEqual([{ allowedOn: "1.0.470" }]);
    expect(tracker.current()?.controlWasAllowed).toBe(false);
    // Refused on the same version: someone turned it off here. No hint, and the
    // note goes, so the next update is not blamed for it.
    state.control = "accessibility";
    expect((await tracker.check()).controlWasAllowed).toBe(false);
    expect(state.note).toBeNull();
    const updated = rig("1.0.471");
    updated.state.note = state.note;
    expect((await updated.tracker.check()).controlWasAllowed).toBe(false);
    expect(updated.state.notices).toBe(0);
    // Allowed on another version and refused on this one: the switch may be stale.
    const later = rig("1.0.471");
    later.state.note = { allowedOn: "1.0.470" };
    expect((await later.tracker.check()).controlWasAllowed).toBe(true);
    // A missing helper is no permission matter.
    later.state.control = "helper_missing";
    expect((await later.tracker.check()).controlWasAllowed).toBe(false);
  });

  it("tells the person here once per version, and only while sharing is on", async () => {
    const off = rig("1.0.471");
    off.state.note = { allowedOn: "1.0.470" };
    off.state.enabled = false;
    await off.tracker.check();
    expect(off.state.notices).toBe(0);
    off.state.enabled = true;
    await off.tracker.check();
    await off.tracker.check();
    expect(off.state.notices).toBe(1);
    expect(off.state.note).toEqual({ allowedOn: "1.0.470", noticedOn: "1.0.471" });
    // A restart on the same version reads the note and stays quiet.
    const again = rig("1.0.471");
    again.state.note = off.state.note;
    await again.tracker.check();
    expect(again.state.notices).toBe(0);
    expect(again.tracker.current()?.controlWasAllowed).toBe(true);
  });

  it("checks again on its own every while", async () => {
    const { tracker, state } = rig();
    tracker.start();
    await new Promise((resolve) => setImmediate(resolve));
    expect(state.timers.map((timer) => timer.ms)).toEqual([READINESS_EVERY_MS]);
    state.screenRecording = false;
    state.timers[0]!.run();
    await new Promise((resolve) => setImmediate(resolve));
    expect(tracker.current()?.screenRecording).toBe(false);
    expect(state.timers).toHaveLength(2);
  });

  it("arms no new check after it stopped, and starts one loop only", async () => {
    const { tracker, state } = rig();
    tracker.start();
    tracker.start();
    tracker.stop();
    await new Promise((resolve) => setImmediate(resolve));
    expect(state.timers).toHaveLength(0);
  });

  it("a stop then a start during one check arms one chain, not two", async () => {
    const { tracker, state } = rig();
    tracker.start();
    // The first check is still under way: stopped and started again before it ends.
    tracker.stop();
    tracker.start();
    await new Promise((resolve) => setImmediate(resolve));
    expect(state.timers).toHaveLength(1);
  });

  it("reads only a well-formed note", () => {
    expect(parseReadinessNote(null)).toBeNull();
    expect(parseReadinessNote("nope")).toBeNull();
    expect(parseReadinessNote(JSON.stringify({ allowedOn: 3 }))).toBeNull();
    expect(parseReadinessNote(JSON.stringify({ allowedOn: "x".repeat(41) }))).toBeNull();
    expect(parseReadinessNote(JSON.stringify({ allowedOn: "1.0.470", noticedOn: 2 }))).toEqual({
      allowedOn: "1.0.470",
    });
    expect(
      parseReadinessNote(JSON.stringify({ allowedOn: "1.0.470", noticedOn: "1.0.471" })),
    ).toEqual({ allowedOn: "1.0.470", noticedOn: "1.0.471" });
  });
});
