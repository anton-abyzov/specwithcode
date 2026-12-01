import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { flushCallbacks, makeHarness } from "./updatesTestHarness.ts";

// 1519 security review, fixes rounds 3 and 4: Electron's updater quits without the app's own
// shutdown and waits on every window, and the screen sharing banner is one only its owner closes.
// The install brings that work to rest before its idle proof, holds it for its own attempt, and
// lets go on every way the attempt ends without a quit.
describe("DesktopUpdates update quit guards", () => {
  /** A guard that answers when the test says so, and records what its hold was asked. */
  const fakeGuard = (log: Array<string>) => {
    let answer!: (quiet: boolean) => void;
    const answered = new Promise<boolean>((resolve) => {
      answer = resolve;
    });
    const hold = { commits: 0, releases: 0, aborted: false };
    const guard: DesktopState.UpdateQuitGuard = {
      quiet: async (signal) => {
        log.push("quiet");
        signal.addEventListener("abort", () => {
          hold.aborted = true;
        });
        if (!(await answered)) return null;
        return {
          commit: () => {
            log.push("commit");
            hold.commits += 1;
            return true;
          },
          release: () => {
            log.push("release");
            hold.releases += 1;
          },
        };
      },
    };
    return { guard, answer, hold };
  };

  const downloaded = (harness: ReturnType<typeof makeHarness>) =>
    Effect.gen(function* () {
      const updates = yield* DesktopUpdates.DesktopUpdates;
      yield* updates.configure;
      harness.emit("update-downloaded", { version: "1.2.4" });
      yield* flushCallbacks;
      return updates;
    });

  const settle = Effect.gen(function* () {
    for (let i = 0; i < 20; i++) yield* flushCallbacks;
  });

  const run = (
    body: (
      harness: ReturnType<typeof makeHarness>,
    ) => Effect.Effect<
      void,
      never,
      DesktopState.DesktopState | DesktopUpdates.DesktopUpdates | Scope.Scope
    >,
    options: {
      readonly stopBackend?: (harness: ReturnType<typeof makeHarness>) => Effect.Effect<void>;
    } = {},
  ) =>
    Effect.gen(function* () {
      const harness: ReturnType<typeof makeHarness> = makeHarness({
        checkForUpdates: Effect.sync(() => harness.emit("update-not-available")),
        ...(options.stopBackend === undefined
          ? {}
          : { stopBackend: Effect.suspend(() => options.stopBackend!(harness)) }),
      });
      yield* Effect.scoped(body(harness)).pipe(
        Effect.provide(Layer.merge(TestClock.layer(), harness.layer)),
      );
    });

  it.effect(
    "work not at rest leaves the install for later: no idle proof, quit or backend stop",
    () =>
      run((harness) =>
        Effect.gen(function* () {
          const desktopState = yield* DesktopState.DesktopState;
          const log: Array<string> = [];
          const busy = fakeGuard(log);
          busy.answer(false);
          yield* Ref.set(desktopState.updateQuitGuards, [busy.guard]);
          const updates = yield* downloaded(harness);

          const result = yield* updates.installPrepared("1.2.4", {
            beforeQuit: Effect.sync(() => {
              log.push("beforeQuit");
              return true;
            }),
          });
          assert.isFalse(result.accepted);
          assert.equal(result.reason, "busy");
          assert.deepEqual(log, ["quiet"]);
          assert.equal(harness.quits(), 0);
          assert.deepEqual(harness.installSteps, []);
          assert.isFalse(yield* Ref.get(desktopState.quitting));
          assert.isFalse(yield* updates.isActionActive);
        }),
      ),
  );

  it.effect(
    "the guard waits before the idle proof; nothing waits between the proof and the quit",
    () =>
      run((harness) =>
        Effect.gen(function* () {
          const desktopState = yield* DesktopState.DesktopState;
          const log: Array<string> = [];
          const quiet = fakeGuard(log);
          quiet.answer(true);
          yield* Ref.set(desktopState.updateQuitGuards, [quiet.guard]);
          const updates = yield* downloaded(harness);

          const result = yield* updates.installPrepared("1.2.4", {
            beforeQuit: Effect.sync(() => {
              log.push("beforeQuit");
              return true;
            }),
          });
          assert.isTrue(result.accepted);
          assert.deepEqual(log, ["quiet", "beforeQuit", "commit"]);
          assert.deepEqual(harness.installSteps, ["quitAndInstall"]);
          assert.equal(quiet.hold.releases, 0);
        }),
      ),
  );

  it.effect("an idle proof that fails after the guard lets go of the hold", () =>
    run((harness) =>
      Effect.gen(function* () {
        const desktopState = yield* DesktopState.DesktopState;
        const log: Array<string> = [];
        const quiet = fakeGuard(log);
        quiet.answer(true);
        yield* Ref.set(desktopState.updateQuitGuards, [quiet.guard]);
        const updates = yield* downloaded(harness);

        const result = yield* updates.installPrepared("1.2.4", {
          beforeQuit: Effect.sync(() => {
            log.push("beforeQuit");
            return false;
          }),
        });
        assert.isFalse(result.accepted);
        assert.deepEqual(log, ["quiet", "beforeQuit", "release"]);
        assert.deepEqual(harness.installSteps, []);
      }),
    ),
  );

  it.effect(
    "an updater error while the guard waits: the hold goes, nothing quits, a later install can",
    () =>
      run((harness) =>
        Effect.gen(function* () {
          const desktopState = yield* DesktopState.DesktopState;
          const log: Array<string> = [];
          const slow = fakeGuard(log);
          yield* Ref.set(desktopState.updateQuitGuards, [slow.guard]);
          const updates = yield* downloaded(harness);

          const install = yield* updates.installPrepared("1.2.4").pipe(Effect.forkScoped);
          yield* settle;
          assert.deepEqual(log, ["quiet"]);
          harness.emit("error", new Error("updater failed"));
          yield* settle;
          // Recovery took the attempt; the guard's late hold is let go of at once.
          slow.answer(true);
          const result = yield* Fiber.join(install);
          assert.isFalse(result.accepted);
          assert.deepEqual(log, ["quiet", "release"]);
          assert.equal(slow.hold.commits, 0);
          assert.equal(harness.quits(), 0);
          assert.isFalse(harness.installSteps.includes("quitAndInstall"));
          assert.isFalse(yield* updates.isActionActive);

          // A later attempt gets its own hold and goes ahead.
          const next = fakeGuard(log);
          next.answer(true);
          yield* Ref.set(desktopState.updateQuitGuards, [next.guard]);
          assert.isTrue((yield* updates.installPrepared("1.2.4")).accepted);
          assert.equal(next.hold.commits, 1);
        }),
      ),
  );

  it.effect(
    "an install interrupted while the guard waits lets go of everything; a retry runs",
    () =>
      run((harness) =>
        Effect.gen(function* () {
          const desktopState = yield* DesktopState.DesktopState;
          const log: Array<string> = [];
          const slow = fakeGuard(log);
          yield* Ref.set(desktopState.updateQuitGuards, [slow.guard]);
          const updates = yield* downloaded(harness);

          const install = yield* updates.installPrepared("1.2.4").pipe(Effect.forkScoped);
          yield* settle;
          yield* Fiber.interrupt(install);
          assert.isTrue(slow.hold.aborted);
          assert.equal(harness.quits(), 0);
          assert.deepEqual(harness.installSteps, []);
          assert.isFalse(yield* updates.isActionActive);

          const next = fakeGuard(log);
          next.answer(true);
          yield* Ref.set(desktopState.updateQuitGuards, [next.guard]);
          assert.isTrue((yield* updates.installPrepared("1.2.4")).accepted);
        }),
      ),
  );

  it.effect("an install interrupted during its idle proof releases its hold and reservation", () =>
    run((harness) =>
      Effect.gen(function* () {
        const desktopState = yield* DesktopState.DesktopState;
        const log: Array<string> = [];
        const quiet = fakeGuard(log);
        quiet.answer(true);
        yield* Ref.set(desktopState.updateQuitGuards, [quiet.guard]);
        const updates = yield* downloaded(harness);

        const install = yield* updates
          .installPrepared("1.2.4", { beforeQuit: Effect.never })
          .pipe(Effect.forkScoped);
        yield* settle;
        assert.deepEqual(log, ["quiet"]);
        yield* Fiber.interrupt(install);
        assert.equal(quiet.hold.releases, 1);
        assert.equal(quiet.hold.commits, 0);
        assert.isFalse(yield* updates.isActionActive);
        assert.deepEqual(harness.installSteps, []);

        const next = fakeGuard(log);
        next.answer(true);
        yield* Ref.set(desktopState.updateQuitGuards, [next.guard]);
        assert.isTrue((yield* updates.installPrepared("1.2.4")).accepted);
      }),
    ),
  );

  it.effect("an old attempt's late idle refusal leaves a later attempt's reservation alone", () =>
    run((harness) =>
      Effect.gen(function* () {
        const desktopState = yield* DesktopState.DesktopState;
        const log: Array<string> = [];
        const first = fakeGuard(log);
        first.answer(true);
        yield* Ref.set(desktopState.updateQuitGuards, [first.guard]);
        const updates = yield* downloaded(harness);

        // A waits on its idle proof; the updater fails and recovery takes A.
        const proofA = yield* Deferred.make<boolean>();
        const installA = yield* updates
          .installPrepared("1.2.4", { beforeQuit: Deferred.await(proofA) })
          .pipe(Effect.forkScoped);
        yield* settle;
        harness.emit("error", new Error("updater failed"));
        yield* settle;
        assert.equal(first.hold.releases, 1);

        // B takes the updater and waits on its own idle proof.
        const second = fakeGuard(log);
        second.answer(true);
        yield* Ref.set(desktopState.updateQuitGuards, [second.guard]);
        const proofB = yield* Deferred.make<boolean>();
        const installB = yield* updates
          .installPrepared("1.2.4", { beforeQuit: Deferred.await(proofB) })
          .pipe(Effect.forkScoped);
        yield* settle;
        assert.isTrue(yield* updates.isActionActive);

        // A's proof comes back refused: B keeps its reservation and its hold.
        yield* Deferred.succeed(proofA, false);
        assert.isFalse((yield* Fiber.join(installA)).accepted);
        assert.isTrue(yield* updates.isActionActive);
        assert.equal(second.hold.releases, 0);

        yield* Deferred.succeed(proofB, true);
        assert.isTrue((yield* Fiber.join(installB)).accepted);
        assert.equal(second.hold.commits, 1);
        assert.equal(first.hold.commits, 0);
        assert.equal(harness.installSteps.filter((step) => step === "quitAndInstall").length, 1);
      }),
    ),
  );

  it.effect("recovery while the backends stop: they start again and nothing quits", () =>
    run(
      (harness) =>
        Effect.gen(function* () {
          const desktopState = yield* DesktopState.DesktopState;
          const log: Array<string> = [];
          const quiet = fakeGuard(log);
          quiet.answer(true);
          yield* Ref.set(desktopState.updateQuitGuards, [quiet.guard]);
          const updates = yield* downloaded(harness);

          const result = yield* updates.installPrepared("1.2.4");
          assert.isTrue(result.failed);
          assert.isFalse(harness.installSteps.includes("quitAndInstall"));
          assert.isTrue(harness.installSteps.includes("startBackend"));
          assert.equal(quiet.hold.releases, 1);
          assert.isFalse(yield* Ref.get(desktopState.quitting));
        }),
      {
        stopBackend: (harness) =>
          Effect.sync(() => harness.emit("error", new Error("updater failed"))).pipe(
            Effect.andThen(settle),
          ),
      },
    ),
  );
});
