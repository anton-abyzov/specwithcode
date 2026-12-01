import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { flushCallbacks, makeHarness } from "./updatesTestHarness.ts";

// 1519 security review, fixes round 3: Electron's updater quits without the app's own shutdown and
// waits on every window, and the screen sharing banner is one only its owner closes. The install
// asks first, and goes ahead only once that work is at rest.
describe("DesktopUpdates update quit guards", () => {
  const guard = (answer: boolean) => {
    const calls = { quiet: [] as Array<boolean>, resumes: 0 };
    const value: DesktopState.UpdateQuitGuard = {
      quiet: ({ endLive }) => {
        calls.quiet.push(endLive);
        return Promise.resolve(answer);
      },
      resume: () => {
        calls.resumes += 1;
      },
    };
    return { value, calls };
  };

  const downloaded = (harness: ReturnType<typeof makeHarness>) =>
    Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      harness.emit("update-downloaded", { version: "1.2.4" });
      yield* flushCallbacks;
      return updates;
    });

  it.effect("work not at rest leaves the install for later: no quit, no backend stopped", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        checkForUpdates: Effect.sync(() => harness.emit("update-not-available")),
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const desktopState = yield* DesktopState.DesktopState;
          const busy = guard(false);
          yield* Ref.set(desktopState.updateQuitGuards, [busy.value]);
          const updates = yield* downloaded(harness);

          const result = yield* updates.installPrepared("1.2.4");
          assert.isFalse(result.accepted);
          assert.equal(result.reason, "busy");
          // A person asked: a live session may be ended.
          assert.deepEqual(busy.calls.quiet, [true]);
          assert.equal(busy.calls.resumes, 1);
          assert.equal(harness.quits(), 0);
          assert.deepEqual(harness.installSteps, []);
          assert.isFalse(yield* Ref.get(desktopState.quitting));
          assert.isFalse(yield* updates.isActionActive);
        }),
      ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
    }),
  );

  it.effect("an automatic install never ends a live session", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        checkForUpdates: Effect.sync(() => harness.emit("update-not-available")),
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const desktopState = yield* DesktopState.DesktopState;
          const busy = guard(false);
          yield* Ref.set(desktopState.updateQuitGuards, [busy.value]);
          const updates = yield* downloaded(harness);

          const result = yield* updates.installPrepared("1.2.4", {
            beforeQuit: Effect.succeed(true),
          });
          assert.isFalse(result.accepted);
          assert.deepEqual(busy.calls.quiet, [false]);
          assert.deepEqual(harness.installSteps, []);
        }),
      ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
    }),
  );

  it.effect("work at rest: the install quits, and only after the guard answered", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        checkForUpdates: Effect.sync(() => harness.emit("update-not-available")),
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const desktopState = yield* DesktopState.DesktopState;
          const order: Array<string> = [];
          const steps = harness.installSteps;
          yield* Ref.set(desktopState.updateQuitGuards, [
            {
              quiet: () => {
                order.push(`quiet with ${steps.length} install steps`);
                return Promise.resolve(true);
              },
              resume: () => {
                order.push("resume");
              },
            },
          ]);
          const updates = yield* downloaded(harness);

          assert.isTrue((yield* updates.installPrepared("1.2.4")).accepted);
          assert.deepEqual(order, ["quiet with 0 install steps"]);
          assert.deepEqual(harness.installSteps, ["quitAndInstall"]);
        }),
      ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
    }),
  );
});
