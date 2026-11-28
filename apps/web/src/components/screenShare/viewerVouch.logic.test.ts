import { describe, expect, it } from "vite-plus/test";

import {
  announceViewerMachine,
  VIEWER_VOUCH_TIMEOUT_MS,
  vouchOf,
  type ViewerVouchSteps,
} from "./viewerVouch.logic";

const TARGET = "env-viewed-machine";
const WINDOW = "0vC2F1sT6mE8Yt7j3cQk9bZx5uPa4LdR1nWg0HsXyAe";

/** Steps that record what they were asked, with a clock the test fires by hand. */
function steps(over: Partial<ViewerVouchSteps> = {}) {
  const calls: Array<string> = [];
  const timers: Array<{ ms: number; run: () => void; cancelled: boolean }> = [];
  const all: ViewerVouchSteps = {
    windowKey: () => {
      calls.push("windowKey");
      return Promise.resolve(WINDOW);
    },
    sign: (input) => {
      calls.push(`sign:${input.window}:${input.aud}`);
      return Promise.resolve("header.payload.signature");
    },
    deliver: (vouch) => {
      calls.push(`deliver:${vouch}`);
      return Promise.resolve({ linked: true });
    },
    after: (ms, run) => {
      const timer = { ms, run, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    ...over,
  };
  return { all, calls, timers };
}

describe("announcing this window's machine before a view", () => {
  it("asks its own machine to sign for this window's key and that machine, then hands it over", async () => {
    const { all, calls, timers } = steps();
    await expect(announceViewerMachine(TARGET, all)).resolves.toBe("delivered");
    expect(calls).toEqual([
      "windowKey",
      `sign:${WINDOW}:${TARGET}`,
      "deliver:header.payload.signature",
    ]);
    // One bounded wait, put away once the answer came.
    expect(timers).toHaveLength(1);
    expect(timers[0]).toMatchObject({ ms: VIEWER_VOUCH_TIMEOUT_MS, cancelled: true });
    expect(VIEWER_VOUCH_TIMEOUT_MS).toBeLessThanOrEqual(3_000);
  });

  it("delivers whatever the machine answers: what came of it is that machine's business", async () => {
    for (const answer of [{ linked: false }, null, undefined, "not found"]) {
      const { all } = steps({ deliver: () => Promise.resolve(answer) });
      await expect(announceViewerMachine(TARGET, all)).resolves.toBe("delivered");
    }
  });

  it("skips, and never rejects, when a step has nothing or fails", async () => {
    const cases: ReadonlyArray<Partial<ViewerVouchSteps>> = [
      { windowKey: () => Promise.resolve(null) },
      { windowKey: () => Promise.reject(new Error("no key store")) },
      { sign: () => Promise.resolve(null) },
      { sign: () => Promise.resolve("") },
      { sign: () => Promise.reject(new Error("an older build")) },
      { deliver: () => Promise.reject(new Error("404")) },
      {
        deliver: () => {
          throw new Error("thrown at once");
        },
      },
    ];
    for (const over of cases) {
      const { all, calls } = steps(over);
      await expect(announceViewerMachine(TARGET, all)).resolves.toBe("skipped");
      // Nothing is handed over that was never signed.
      if (over.deliver === undefined) expect(calls.join()).not.toContain("deliver");
    }
  });

  it("gives up after its few seconds, whichever step is still out", async () => {
    const never = new Promise<never>(() => undefined);
    for (const over of [
      { windowKey: () => never },
      { sign: () => never },
      { deliver: () => never },
    ] satisfies ReadonlyArray<Partial<ViewerVouchSteps>>) {
      const { all, timers } = steps(over);
      const outcome = announceViewerMachine(TARGET, all);
      await Promise.resolve();
      expect(timers).toHaveLength(1);
      timers[0]!.run();
      await expect(outcome).resolves.toBe("timed_out");
    }
    // A step that fails after the wait ran out changes nothing and throws nowhere.
    let fail: (error: Error) => void = () => undefined;
    const late = steps({
      deliver: () => new Promise((_resolve, reject) => void (fail = reject)),
    });
    const outcome = announceViewerMachine(TARGET, late.all);
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    late.timers[0]!.run();
    await expect(outcome).resolves.toBe("timed_out");
    fail(new Error("too late"));
    await Promise.resolve();
  });

  it("takes a vouch from its machine's answer only when it is one short string", () => {
    expect(vouchOf({ vouch: "a.b.c" })).toBe("a.b.c");
    for (const answer of [
      null,
      undefined,
      "a.b.c",
      {},
      { vouch: null },
      { vouch: "" },
      { vouch: 7 },
      { vouch: "x".repeat(2049) },
    ])
      expect(vouchOf(answer)).toBeNull();
  });
});
