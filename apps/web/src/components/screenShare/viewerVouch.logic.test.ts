import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  announceViewerMachine,
  VIEWER_VOUCH_TIMEOUT_MS,
  vouchOf,
  waitForViewerValue,
  type ViewerVouchSteps,
} from "./viewerVouch.logic";

const TARGET = "env-viewed-machine";
const WINDOW = "0vC2F1sT6mE8Yt7j3cQk9bZx5uPa4LdR1nWg0HsXyAe";

/** Steps that record what they were asked, with a clock the test fires by hand. */
function steps(over: Partial<ViewerVouchSteps> = {}) {
  const calls: Array<string> = [];
  const timers: Array<{ ms: number; run: () => void; cancelled: boolean }> = [];
  const all: ViewerVouchSteps = {
    primary: async () => "env-own",
    windowKey: () => {
      calls.push("windowKey");
      return Promise.resolve(WINDOW);
    },
    sign: (_own, input) => {
      calls.push(`sign:${input.window}:${input.aud}`);
      return Promise.resolve("header.payload.signature");
    },
    deliver: (vouch) => {
      calls.push(`deliver:${vouch}`);
      return Promise.resolve(true);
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
    await expect(announceViewerMachine(TARGET, all)).resolves.toEqual({
      outcome: "linked",
      step: "deliver",
    });
    expect(calls).toEqual([
      "windowKey",
      `sign:${WINDOW}:${TARGET}`,
      "deliver:header.payload.signature",
    ]);
    // One bounded wait, put away once the answer came.
    expect(timers).toHaveLength(1);
    expect(timers[0]).toMatchObject({ ms: VIEWER_VOUCH_TIMEOUT_MS, cancelled: true });
    expect(VIEWER_VOUCH_TIMEOUT_MS).toBe(6_000);
  });

  it("links after the primary ID and both connections arrive in a fresh window", async () => {
    const registry = AtomRegistry.make();
    const primary = Atom.make<string | null>(null);
    const local = Atom.make<string | null>(null);
    const remote = Atom.make<string | null>(null);
    let signing!: () => void;
    const signingStarted = new Promise<void>((resolve) => {
      signing = resolve;
    });
    let delivering!: () => void;
    const deliveringStarted = new Promise<void>((resolve) => {
      delivering = resolve;
    });
    const { all } = steps({
      primary: (signal) => waitForViewerValue(registry, primary, signal),
      sign: (_own, _input, signal) => {
        signing();
        return waitForViewerValue(registry, local, signal);
      },
      deliver: async (_vouch, signal) => {
        delivering();
        return (await waitForViewerValue(registry, remote, signal)) === TARGET;
      },
    });
    const outcome = announceViewerMachine(TARGET, all);
    registry.set(primary, "env-own");
    await signingStarted;
    registry.set(local, "signed");
    await deliveringStarted;
    registry.set(remote, TARGET);
    await expect(outcome).resolves.toEqual({ outcome: "linked", step: "deliver" });
    registry.dispose();
  });

  it("distinguishes a negative link response from a failed request", async () => {
    const { all } = steps({ deliver: async () => false });
    await expect(announceViewerMachine(TARGET, all)).resolves.toEqual({
      outcome: "unlinked",
      step: "deliver",
    });
  });

  it("skips a local view and stops at a missing key or signature", async () => {
    const local = steps({ primary: async () => TARGET });
    await expect(announceViewerMachine(TARGET, local.all)).resolves.toEqual({
      outcome: "skipped",
      step: "primary",
    });
    expect(local.calls).toEqual([]);
    for (const step of ["windowKey", "sign"] as const) {
      const missing = steps({ [step]: async () => null });
      await expect(announceViewerMachine(TARGET, missing.all)).resolves.toEqual({
        outcome: "failed",
        step,
      });
      expect(missing.calls.join()).not.toContain("deliver");
    }
  });

  it("identifies each failed step", async () => {
    for (const failed of ["primary", "windowKey", "sign", "deliver"] as const) {
      const { all } = steps({
        [failed]: async () => {
          throw new Error("unavailable");
        },
      });
      await expect(announceViewerMachine(TARGET, all)).resolves.toEqual({
        outcome: "failed",
        step: failed,
      });
    }
  });

  it("times out during signing and never delivers a late signature", async () => {
    let finish!: (vouch: string) => void;
    let signing!: () => void;
    const started = new Promise<void>((resolve) => {
      signing = resolve;
    });
    const { all, timers, calls } = steps({
      sign: () =>
        new Promise((resolve) => {
          finish = resolve;
          signing();
        }),
    });
    const outcome = announceViewerMachine(TARGET, all);
    await started;
    timers[0]!.run();
    await expect(outcome).resolves.toEqual({ outcome: "timed_out", step: "sign" });
    finish("late");
    await Promise.resolve();
    expect(calls).toEqual(["windowKey"]);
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
