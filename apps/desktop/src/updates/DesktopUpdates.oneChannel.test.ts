import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { flushCallbacks, makeHarness } from "./updatesTestHarness.ts";

// One release channel (docs/studio/release-train.md). A machine that ran the retired Insiders
// track can hold a build newer than GitHub's Latest release: it stays there until Latest passes it.
describe("DesktopUpdates on one channel", () => {
  it.effect("never allows a downgrade or a prerelease on a released build", () => {
    const harness = makeHarness({ appVersion: "1.1.9" });
    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        assert.isAbove(harness.allowDowngradeValues.length, 0);
        // What the old Update track setting's Insiders choice used to send.
        const state = yield* updates.setChannel("nightly");
        assert.equal(state.channel, "latest");
        assert.equal(
          (yield* (yield* DesktopAppSettings.DesktopAppSettings).get).updateChannel,
          "latest",
        );
        yield* updates.check("manual");
        assert.notInclude(harness.allowDowngradeValues, true);
        assert.notInclude(harness.allowPrereleaseValues, true);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("offers nothing when the installed build is newer than Latest", () => {
    // Installed 1.1.9 from Insiders; Latest is 1.1.7.
    const harness = makeHarness({ appVersion: "1.1.9" });
    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* updates.setChannel("nightly");
        yield* updates.check("manual");
        for (const version of ["1.1.7", "1.1.9"]) {
          harness.emit("update-available", { version });
          yield* flushCallbacks;
          const state = yield* updates.getState;
          assert.equal(state.status, "up-to-date");
          assert.isNull(state.availableVersion);
          assert.isNull(state.downloadedVersion);
        }
        assert.equal(harness.downloadCount(), 0);
        assert.equal(harness.quitAndInstalls(), 0);
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });

  it.effect("offers the next build once Latest passes the installed one", () => {
    const harness = makeHarness({ appVersion: "1.1.9" });
    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* updates.check("manual");
        harness.emit("update-available", { version: "1.1.10" });
        yield* flushCallbacks;
        assert.equal((yield* updates.getState).availableVersion, "1.1.10");
      }),
    ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
  });
});
