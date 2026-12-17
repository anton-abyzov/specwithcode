import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import type * as ElectronUpdater from "../electron/ElectronUpdater.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { flushCallbacks, makeHarness } from "./updatesTestHarness.ts";

/**
 * "Include pre-releases", the machine's server setting, as the desktop updater reads it: before
 * every check, from userdata/settings.json. The feed source stands in for GitHub; each check
 * answers with the release the feed would offer.
 */

const CACHE_DIR_NAME = "persi-updater";

const machine = (
  host: { readonly platform: "linux" | "darwin"; readonly squirrel?: boolean } = {
    platform: "linux",
  },
) => {
  const feedInputs: Array<{ includePrereleases?: boolean; currentVersion?: string }> = [];
  const feed = {
    // What the next check's release list says: the pre-releases it lists (null: unreadable)
    // and the release the updater then finds (null: up to date).
    prereleaseVersions: [] as ReadonlyArray<string> | null,
    // The newest promoted release that list names (null: none, or the list was not read).
    latestPromotedVersion: null as string | null,
    offers: null as string | null,
    // False: the download runs on until the test finishes it.
    downloadFinishes: true,
  };
  const feedSource: DesktopUpdates.UpdateFeedSourceShape = {
    resolveToken: async () => null,
    rejectToken: () => undefined,
    resolveFeed: async (input) => {
      feedInputs.push({
        ...(input.includePrereleases === undefined
          ? {}
          : { includePrereleases: input.includePrereleases }),
        ...(input.currentVersion === undefined ? {} : { currentVersion: input.currentVersion }),
      });
      return {
        feed: {
          provider: "github",
          owner: input.owner,
          repo: input.repo,
        } as ElectronUpdater.ElectronUpdaterFeedUrl,
        fallbackTag: null,
        prereleaseVersions: feed.prereleaseVersions,
        latestPromotedVersion: feed.prereleaseVersions === null ? null : feed.latestPromotedVersion,
      };
    },
  };
  const harness = makeHarness({
    platform: host.platform,
    ...(host.squirrel ? { squirrel: true } : {}),
    env: { STUDIO_DESKTOP_MOCK_UPDATES: "false", APPIMAGE: "/opt/Persi.AppImage" },
    feedSource,
    checkForFeed: () =>
      Effect.sync(() => {
        if (feed.offers === null) harness.emit("update-not-available");
        else harness.emit("update-available", { version: feed.offers });
      }),
    // The background download finishes at once.
    downloadUpdate: Effect.sync(() => {
      if (feed.offers !== null && feed.downloadFinishes) {
        harness.emit("update-downloaded", { version: feed.offers });
      }
    }),
  });
  harness.files.set(
    "/missing/resources/app-update.yml",
    `provider: github\nowner: anton-abyzov\nrepo: persi\nupdaterCacheDirName: ${CACHE_DIR_NAME}\n`,
  );
  const pendingDir = `${harness.homeDirectory}/.cache/${CACHE_DIR_NAME}/pending`;
  // A download electron-updater keeps in its cache across launches.
  const cacheDownload = (version: string) => {
    const fileName = `Persi-${version}-x86_64.AppImage`;
    harness.files.set(`${pendingDir}/update-info.json`, JSON.stringify({ fileName, sha512: "x" }));
    harness.files.set(`${pendingDir}/${fileName}`, "app");
  };
  const setIncludePrereleases = (value: boolean) =>
    Effect.gen(function* () {
      const environment = yield* DesktopEnvironment.DesktopEnvironment;
      harness.files.set(
        environment.serverSettingsPath.replaceAll("\\", "/"),
        JSON.stringify({ includePrereleases: value }),
      );
    });
  const settle = Effect.gen(function* () {
    for (let i = 0; i < 20; i++) yield* flushCallbacks;
  });
  return { harness, feed, feedInputs, pendingDir, cacheDownload, setIncludePrereleases, settle };
};

const run = <A, E>(
  harness: ReturnType<typeof makeHarness>,
  body: Effect.Effect<
    A,
    E,
    DesktopUpdates.DesktopUpdates | DesktopEnvironment.DesktopEnvironment | Scope.Scope
  >,
) => Effect.scoped(body).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));

describe("DesktopUpdates with Include pre-releases", () => {
  it.effect("is off without the setting and asks the feed for promoted releases only", () => {
    const { harness, feedInputs, settle } = machine();
    return run(
      harness,
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* updates.check("manual");
        yield* settle;

        assert.deepEqual(feedInputs, [{ includePrereleases: false, currentVersion: "1.2.3" }]);
        const state = yield* updates.getState;
        assert.isFalse(state.includePrereleases);
        assert.deepEqual(state.prereleaseVersions, []);
        assert.notInclude(harness.includePrereleaseValues, true);
      }),
    );
  });

  it.effect("takes a pre-release when on, and the state says which version is one", () => {
    const { harness, feed, feedInputs, setIncludePrereleases, settle } = machine();
    return run(
      harness,
      Effect.gen(function* () {
        yield* setIncludePrereleases(true);
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        feed.prereleaseVersions = ["1.2.6", "1.2.5"];
        feed.offers = "1.2.6";
        yield* updates.check("manual");
        yield* settle;

        assert.isTrue(feedInputs.at(-1)?.includePrereleases);
        assert.equal(harness.includePrereleaseValues.at(-1), true);
        const state = yield* updates.getState;
        assert.isTrue(state.includePrereleases);
        assert.equal(state.downloadedVersion, "1.2.6");
        assert.deepEqual(state.prereleaseVersions, ["1.2.6"]);
        // The feed picks the release; electron-updater never downgrades nor looks for prereleases.
        assert.notInclude(harness.allowPrereleaseValues, true);
        assert.notInclude(harness.allowDowngradeValues, true);
      }),
    );
  });

  it.effect(
    "drops a downloaded pre-release once the setting is off, and offers no older build",
    () => {
      const { harness, feed, pendingDir, cacheDownload, setIncludePrereleases, settle } = machine();
      return run(
        harness,
        Effect.gen(function* () {
          yield* setIncludePrereleases(true);
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;
          feed.prereleaseVersions = ["1.2.6"];
          feed.offers = "1.2.6";
          yield* updates.check("manual");
          yield* settle;
          cacheDownload("1.2.6");
          assert.equal((yield* updates.getState).downloadedVersion, "1.2.6");
          assert.isTrue(harness.installOnQuit());

          // Off. The stable feed has nothing above the running 1.2.3.
          yield* setIncludePrereleases(false);
          feed.offers = null;
          yield* updates.check("prerelease-change");
          yield* settle;

          const state = yield* updates.getState;
          assert.isFalse(state.includePrereleases);
          assert.equal(state.status, "up-to-date");
          assert.isNull(state.availableVersion);
          assert.isNull(state.downloadedVersion);
          assert.deepEqual(harness.discardedDownloads, ["1.2.6"]);
          assert.isFalse(harness.files.has(`${pendingDir}/update-info.json`));
          assert.isFalse(harness.installOnQuit());
          assert.isNull(yield* updates.appTargetForRun);
          const install = yield* updates.installPrepared("1.2.6");
          assert.isFalse(install.accepted);
          assert.equal(harness.quitAndInstalls(), 0);
          assert.notInclude(harness.allowDowngradeValues, true);
        }),
      );
    },
  );

  it.effect("removes a pre-release an earlier launch downloaded, at the first check", () => {
    const { harness, feed, pendingDir, cacheDownload, settle } = machine();
    cacheDownload("1.2.6");
    return run(
      harness,
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        feed.prereleaseVersions = ["1.2.6"];
        yield* updates.check("manual");
        yield* settle;

        assert.isFalse(harness.files.has(`${pendingDir}/update-info.json`));
        assert.isNull(yield* updates.appTargetForRun);
      }),
    );
  });

  it.effect("never installs a cached pre-release a run named before the first check", () => {
    const { harness, feed, cacheDownload, settle } = machine();
    cacheDownload("1.2.6");
    return run(
      harness,
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        // Before any answer the cache is all there is to go by.
        assert.equal(yield* updates.appTargetForRun, "1.2.6");
        feed.prereleaseVersions = ["1.2.6"];
        yield* updates.check("startup");
        yield* settle;

        const install = yield* updates.installPrepared("1.2.6");
        assert.isFalse(install.accepted);
        assert.equal(harness.quitAndInstalls(), 0);
      }),
    );
  });

  it.effect("drops a pre-release whose download finishes after the setting went off", () => {
    const { harness, feed, setIncludePrereleases, settle } = machine();
    return run(
      harness,
      Effect.gen(function* () {
        yield* setIncludePrereleases(true);
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        feed.prereleaseVersions = ["1.2.6"];
        feed.offers = "1.2.6";
        feed.downloadFinishes = false;
        yield* updates.check("manual");
        yield* settle;
        assert.equal((yield* updates.getState).status, "downloading");

        yield* setIncludePrereleases(false);
        harness.emit("update-downloaded", { version: "1.2.6" });
        yield* settle;

        const state = yield* updates.getState;
        assert.isNull(state.downloadedVersion);
        assert.equal(state.status, "up-to-date");
        assert.deepEqual(harness.discardedDownloads, ["1.2.6"]);
        assert.isFalse(harness.installOnQuit());
        assert.isFalse((yield* updates.installPrepared("1.2.6")).accepted);
      }),
    );
  });

  it.effect("keeps a downloaded build the release train promoted meanwhile", () => {
    const { harness, feed, pendingDir, cacheDownload, setIncludePrereleases, settle } = machine();
    return run(
      harness,
      Effect.gen(function* () {
        yield* setIncludePrereleases(true);
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        feed.prereleaseVersions = ["1.2.6"];
        feed.offers = "1.2.6";
        yield* updates.check("manual");
        yield* settle;
        cacheDownload("1.2.6");

        yield* setIncludePrereleases(false);
        // Promoted: Latest now, no longer listed as a pre-release.
        feed.prereleaseVersions = [];
        yield* updates.check("prerelease-change");
        yield* settle;

        const state = yield* updates.getState;
        assert.equal(state.downloadedVersion, "1.2.6");
        assert.deepEqual(state.prereleaseVersions, []);
        assert.deepEqual(harness.discardedDownloads, []);
        assert.isTrue(harness.files.has(`${pendingDir}/update-info.json`));
        assert.isTrue(harness.installOnQuit());
      }),
    );
  });

  it.effect("keeps the last known pre-releases when the list cannot be read", () => {
    const { harness, feed, setIncludePrereleases, settle } = machine();
    return run(
      harness,
      Effect.gen(function* () {
        yield* setIncludePrereleases(true);
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        feed.prereleaseVersions = ["1.2.6"];
        feed.offers = "1.2.6";
        yield* updates.check("manual");
        yield* settle;

        // Rate limited, and the setting turned off meanwhile: nothing is dropped on a guess.
        yield* setIncludePrereleases(false);
        feed.prereleaseVersions = null;
        feed.offers = null;
        yield* updates.check("poll");
        yield* settle;

        const state = yield* updates.getState;
        assert.deepEqual(state.prereleaseVersions, ["1.2.6"]);
        assert.equal(state.downloadedVersion, "1.2.6");
        assert.deepEqual(harness.discardedDownloads, []);
      }),
    );
  });

  it.effect(
    "carries the newest promoted release, and keeps it when the list cannot be read",
    () => {
      const { harness, feed, setIncludePrereleases, settle } = machine();
      return run(
        harness,
        Effect.gen(function* () {
          yield* setIncludePrereleases(true);
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;
          feed.prereleaseVersions = ["1.2.6"];
          feed.latestPromotedVersion = "1.2.5";
          feed.offers = "1.2.6";
          yield* updates.check("manual");
          yield* settle;
          // Other machines that take promoted releases only are offered 1.2.5 from this state.
          assert.equal((yield* updates.getState).latestPromotedVersion, "1.2.5");
          assert.equal(harness.sentStates.at(-1)?.latestPromotedVersion, "1.2.5");

          feed.prereleaseVersions = null;
          yield* updates.check("poll");
          yield* settle;
          assert.equal((yield* updates.getState).latestPromotedVersion, "1.2.5");
        }),
      );
    },
  );

  // An app attached to a service on this computer shows that service's settings, so the switch a
  // person turns is the one in the service's own settings file.
  const ATTACHED_SETTINGS = "/service-home/userdata/settings.json";

  it.effect("reads the attached service's setting when it is on and the app's own is off", () => {
    const { harness, feedInputs, setIncludePrereleases, settle } = machine();
    return run(
      harness,
      Effect.gen(function* () {
        yield* setIncludePrereleases(false);
        harness.files.set(ATTACHED_SETTINGS, JSON.stringify({ includePrereleases: true }));
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.registerServerSettingsPath(Effect.succeed(ATTACHED_SETTINGS));
        yield* updates.configure;
        yield* updates.check("manual");
        yield* settle;

        assert.isTrue(feedInputs.at(-1)?.includePrereleases);
        assert.isTrue((yield* updates.getState).includePrereleases);
      }),
    );
  });

  it.effect("reads the attached service's setting when it is off and the app's own is on", () => {
    const { harness, feedInputs, setIncludePrereleases, settle } = machine();
    return run(
      harness,
      Effect.gen(function* () {
        yield* setIncludePrereleases(true);
        harness.files.set(ATTACHED_SETTINGS, JSON.stringify({ includePrereleases: false }));
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.registerServerSettingsPath(Effect.succeed(ATTACHED_SETTINGS));
        yield* updates.configure;
        yield* updates.check("manual");
        yield* settle;

        assert.isFalse(feedInputs.at(-1)?.includePrereleases);
        assert.isFalse((yield* updates.getState).includePrereleases);
      }),
    );
  });

  it.effect("reads the app's own setting while no service is attached", () => {
    const { harness, feedInputs, setIncludePrereleases, settle } = machine();
    return run(
      harness,
      Effect.gen(function* () {
        yield* setIncludePrereleases(true);
        harness.files.set(ATTACHED_SETTINGS, JSON.stringify({ includePrereleases: false }));
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.registerServerSettingsPath(Effect.succeed(null));
        yield* updates.configure;
        yield* updates.check("manual");
        yield* settle;

        assert.isTrue(feedInputs.at(-1)?.includePrereleases);
      }),
    );
  });

  // Squirrel.Mac installs a staged build on any quit, and nothing takes the staging back.
  const STAGED_NOTE = "Persi 1.2.6 is a pre-release that was already prepared to install";

  it.effect(
    "keeps a pre-release Squirrel.Mac staged, and the state says a quit installs it",
    () => {
      const { harness, feed, setIncludePrereleases, settle } = machine({
        platform: "darwin",
        squirrel: true,
      });
      return run(
        harness,
        Effect.gen(function* () {
          yield* setIncludePrereleases(true);
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;
          feed.prereleaseVersions = ["1.2.6"];
          feed.offers = "1.2.6";
          yield* updates.check("manual");
          yield* settle;
          assert.equal((yield* updates.getState).downloadedVersion, "1.2.6");
          assert.isTrue(harness.installOnQuit());

          yield* setIncludePrereleases(false);
          feed.offers = null;
          yield* updates.check("prerelease-change");
          yield* settle;

          const state = yield* updates.getState;
          assert.equal(state.downloadedVersion, "1.2.6");
          assert.include(state.message ?? "", STAGED_NOTE);
          assert.include(state.message ?? "", "installs the next time Persi quits");
          assert.deepEqual(state.prereleaseVersions, ["1.2.6"]);
          assert.deepEqual(harness.discardedDownloads, []);
          // It installs on quit anyway, so a restart into it is not refused either.
          assert.equal(yield* updates.appTargetForRun, "1.2.6");
        }),
      );
    },
  );

  it.effect("keeps a pre-release handed to Squirrel.Mac as its download finished after off", () => {
    const { harness, feed, setIncludePrereleases, settle } = machine({
      platform: "darwin",
      squirrel: true,
    });
    return run(
      harness,
      Effect.gen(function* () {
        yield* setIncludePrereleases(true);
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        feed.prereleaseVersions = ["1.2.6"];
        feed.offers = "1.2.6";
        feed.downloadFinishes = false;
        yield* updates.check("manual");
        yield* settle;
        assert.isTrue(harness.installOnQuit());

        // MacUpdater hands the file to Squirrel in the same tick, before the app hears of it.
        yield* setIncludePrereleases(false);
        harness.emit("update-downloaded", { version: "1.2.6" });
        yield* settle;

        const state = yield* updates.getState;
        assert.equal(state.downloadedVersion, "1.2.6");
        assert.include(state.message ?? "", STAGED_NOTE);
        assert.deepEqual(harness.discardedDownloads, []);
      }),
    );
  });
});
