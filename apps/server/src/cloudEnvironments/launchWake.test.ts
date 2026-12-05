import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { registerLaunchWake, wakeBeforeLaunch } from "./launchWake.ts";

describe("wake on launch (1648)", () => {
  it.effect("launches at once on a machine that is not a cloud environment", () =>
    Effect.gen(function* () {
      yield* registerLaunchWake(null);
      expect(yield* wakeBeforeLaunch("fleet-laptop")).toEqual({ ready: true, progress: null });
    }),
  );

  it.live("wakes a sleeping environment and waits until it runs", () =>
    Effect.gen(function* () {
      let polls = 0;
      const woken: Array<string> = [];
      yield* registerLaunchWake({
        wake: (id) =>
          Effect.sync(() => (woken.push(id), { progress: "Waking build-box from its snapshot." })),
        isRunning: () => Effect.sync(() => ++polls >= 3),
      });
      const result = yield* wakeBeforeLaunch("fleet-vm", { waitMs: 5_000, pollMs: 1 });
      expect(woken).toEqual(["fleet-vm"]);
      expect(result).toEqual({ ready: true, progress: "Waking build-box from its snapshot." });
      yield* registerLaunchWake(null);
    }),
  );

  it.live("reports wake progress when the environment is not up in time", () =>
    Effect.gen(function* () {
      yield* registerLaunchWake({
        wake: () => Effect.succeed({ progress: "Waking build-box from its snapshot." }),
        isRunning: () => Effect.succeed(false),
      });
      const result = yield* wakeBeforeLaunch("fleet-vm", { waitMs: 20, pollMs: 5 });
      expect(result.ready).toBe(false);
      expect(result.progress).toMatch(/^Waking build-box from its snapshot\. It is still starting/);
      yield* registerLaunchWake(null);
    }),
  );

  it.effect("fails the launch with the reason when the environment cannot wake", () =>
    Effect.gen(function* () {
      yield* registerLaunchWake({
        wake: () => Effect.succeed({ refused: "Your Connect machine limit is reached." }),
        isRunning: () => Effect.succeed(false),
      });
      expect(yield* wakeBeforeLaunch("fleet-vm")).toEqual({
        ready: false,
        progress: "Your Connect machine limit is reached.",
      });
      yield* registerLaunchWake(null);
    }),
  );
});
