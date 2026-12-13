import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ServerSettings } from "@specweave-studio/contracts";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { writeFileStringAtomically } from "./atomicWrite.ts";
import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as ServerConfig from "./config.ts";
import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as ServerSettingsModule from "./serverSettings.ts";
import { pendingProjectOverridesJournalPath } from "./serverSettingsPendingOverrides.ts";

const decodeServerSettingsJson = Schema.decodeUnknownEffect(Schema.fromJsonString(ServerSettings));

type Service = ServerSettingsModule.ServerSettingsService["Service"];
type Changes = Parameters<NonNullable<Service["applyProjectOverridesThenPersist"]>>[0];

/**
 * Watches the settings service's file system: counts replacements of the
 * settings file and can refuse them, as a full disk or a lost permission does.
 */
interface FileProbe {
  settingsReplacements: number;
  refuseReplacements: boolean;
  refused: Deferred.Deferred<void> | undefined;
  /** Removing the journal fails, as a lost permission or a kill right before it leaves it. */
  keepJournal: boolean;
}
const makeProbe = (): FileProbe => ({
  settingsReplacements: 0,
  refuseReplacements: false,
  refused: undefined,
  keepJournal: false,
});

const layerProbedFileSystem = (probe: FileProbe) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const rename: FileSystem.FileSystem["rename"] = (from, to) => {
        if (!to.endsWith("settings.json")) return fs.rename(from, to);
        if (probe.refuseReplacements) {
          const refused = probe.refused;
          return (refused === undefined ? Effect.void : Deferred.succeed(refused, undefined)).pipe(
            Effect.andThen(
              Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "rename",
                  pathOrDescriptor: to,
                }),
              ),
            ),
          );
        }
        return fs.rename(from, to).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              probe.settingsReplacements += 1;
            }),
          ),
        );
      };
      const remove: FileSystem.FileSystem["remove"] = (path, options) =>
        probe.keepJournal && path.endsWith(".pending-overrides.jsonl")
          ? Effect.fail(
              PlatformError.systemError({
                _tag: "PermissionDenied",
                module: "FileSystem",
                method: "remove",
                pathOrDescriptor: path,
              }),
            )
          : fs.remove(path, options);
      return { ...fs, rename, remove };
    }),
  );

// What the file-backed settings layer needs, on a private temporary settings path.
const layerSettingsHome = () =>
  Layer.fresh(SqlitePersistence.layerMemory).pipe(
    Layer.provideMerge(
      Layer.fresh(
        ServerConfig.layerTest(process.cwd(), {
          prefix: "studio-server-settings-apply-then-persist-test-",
        }),
      ),
    ),
  );
const layerSettingsService = (probe: FileProbe) =>
  Layer.fresh(
    ServerSettingsModule.layer.pipe(
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(layerProbedFileSystem(probe)),
    ),
  );
const layerServerSettings = (probe: FileProbe = makeProbe()) =>
  layerSettingsService(probe).pipe(Layer.provideMerge(layerSettingsHome()));

const first = ProjectId.make("project:first");
const second = ProjectId.make("project:second");

/** The overrides the settings file holds, or none when it was never written. */
const savedOverrides = Effect.gen(function* () {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  if (!(yield* fileSystem.exists(serverConfig.settingsPath))) return {};
  const saved = yield* decodeServerSettingsJson(
    yield* fileSystem.readFileString(serverConfig.settingsPath),
  );
  return saved.projectSettingsOverrides;
});

const journalExists = Effect.gen(function* () {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.exists(pendingProjectOverridesJournalPath(serverConfig.settingsPath));
});

const shownOverrides = (serverSettings: Service) =>
  serverSettings.getSettings.pipe(Effect.map((settings) => settings.projectSettingsOverrides));

const applyThenPersist = (serverSettings: Service, changes: Changes) => {
  assert.isDefined(serverSettings.applyProjectOverridesThenPersist);
  return serverSettings.applyProjectOverridesThenPersist!(changes);
};

const seedTracks = (serverSettings: Service, projectId = first) =>
  applyThenPersist(serverSettings, { [projectId]: { set: { threadModelMode: "tracks" } } });

/** Waits for a change event after which the settings file passes `check`. */
const awaitSaved = (
  changes: Stream.Stream<ServerSettings>,
  check: (saved: Effect.Success<typeof savedOverrides>) => boolean,
) =>
  changes.pipe(
    Stream.filterEffect(() => savedOverrides.pipe(Effect.map(check))),
    Stream.runHead,
  );

it.layer(NodeServices.layer)("project overrides applied before they are saved", (it) => {
  it.effect("are read at once and reach the file in one later save", () => {
    const probe = makeProbe();
    return Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* serverSettings.getSettings;
      const changes = yield* serverSettings.subscribeChanges;
      const replacementsBefore = probe.settingsReplacements;

      yield* seedTracks(serverSettings);
      yield* applyThenPersist(serverSettings, {
        [second]: { set: { defaultThreadEnvMode: "worktree" } },
      });

      const shown = yield* shownOverrides(serverSettings);
      assert.equal(shown[first]?.threadModelMode, "tracks");
      assert.equal(shown[second]?.defaultThreadEnvMode, "worktree");
      // Nothing waited for the settings file; the journal holds both.
      assert.deepEqual(yield* savedOverrides, {});
      assert.isTrue(yield* journalExists);

      yield* TestClock.adjust("1 second");
      yield* awaitSaved(
        changes,
        (saved) => saved[first] !== undefined && saved[second] !== undefined,
      );
      const saved = yield* savedOverrides;
      assert.equal(saved[first]?.threadModelMode, "tracks");
      assert.equal(saved[second]?.defaultThreadEnvMode, "worktree");
      // Both seeds shared one replacement of the file.
      assert.equal(probe.settingsReplacements - replacementsBefore, 1);
      assert.isFalse(yield* journalExists);
      assert.equal((yield* shownOverrides(serverSettings))[first]?.threadModelMode, "tracks");
    }).pipe(Effect.scoped, Effect.provide(layerServerSettings(probe)));
  });

  it.effect("lose to a later explicit change of the same key, in reads and on disk", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(layerSettingsService(makeProbe()), scope);

      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* seedTracks(serverSettings);
        yield* serverSettings.updateSettings({
          projectSettingsOverrideChanges: { [first]: { set: { threadModelMode: "model" } } },
        });
        assert.equal((yield* shownOverrides(serverSettings))[first]?.threadModelMode, "model");
        assert.equal((yield* savedOverrides)[first]?.threadModelMode, "model");
        // The ordinary write saved the seed with it, so the journal is gone.
        assert.isFalse(yield* journalExists);
        yield* TestClock.adjust("1 second");
        assert.equal((yield* shownOverrides(serverSettings))[first]?.threadModelMode, "model");
      }).pipe(Effect.provide(context));

      yield* Scope.close(scope, Exit.void);
      assert.equal((yield* savedOverrides)[first]?.threadModelMode, "model");
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  it.effect("stay cleared when a later change clears the key", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(layerSettingsService(makeProbe()), scope);

      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* applyThenPersist(serverSettings, {
          [first]: { set: { threadModelMode: "tracks", defaultThreadEnvMode: "worktree" } },
        });
        yield* serverSettings.updateSettings({
          projectSettingsOverrideChanges: { [first]: { clear: ["threadModelMode"] } },
        });
        const shown = (yield* shownOverrides(serverSettings))[first];
        assert.isUndefined(shown?.threadModelMode);
        assert.equal(shown?.defaultThreadEnvMode, "worktree");
        yield* TestClock.adjust("1 second");
        assert.isUndefined((yield* shownOverrides(serverSettings))[first]?.threadModelMode);
      }).pipe(Effect.provide(context));

      yield* Scope.close(scope, Exit.void);
      const saved = (yield* savedOverrides)[first];
      assert.isUndefined(saved?.threadModelMode);
      assert.equal(saved?.defaultThreadEnvMode, "worktree");
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  it.effect("stay in the change event another project's write publishes", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* seedTracks(serverSettings);
      const changes = yield* serverSettings.subscribeChanges;
      yield* serverSettings.updateSettings({
        projectSettingsOverrideChanges: { [second]: { set: { defaultAutoPull: true } } },
      });
      const published = yield* changes.pipe(
        Stream.filter(
          (snapshot) => snapshot.projectSettingsOverrides[second]?.defaultAutoPull === true,
        ),
        Stream.runHead,
      );
      assert.equal(
        Option.getOrUndefined(published)?.projectSettingsOverrides[first]?.threadModelMode,
        "tracks",
      );
    }).pipe(Effect.scoped, Effect.provide(layerServerSettings())),
  );

  it.effect("stay in the change event a reload of an edited file publishes", () => {
    // Saves keep failing, so the seed is still pending when the edit lands.
    const probe = makeProbe();
    probe.refuseReplacements = true;
    return Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* serverSettings.start;
      yield* seedTracks(serverSettings);
      const changes = yield* serverSettings.subscribeChanges;

      let reloaded = Option.none<ServerSettings>();
      for (let attempt = 0; attempt < 6 && Option.isNone(reloaded); attempt++) {
        yield* writeFileStringAtomically({
          filePath: serverConfig.settingsPath,
          contents: `{ "responseStreamingMode": "paragraph" }\n`,
        });
        reloaded = yield* changes.pipe(
          Stream.filter((snapshot) => snapshot.responseStreamingMode === "paragraph"),
          Stream.runHead,
          Effect.timeoutOption("5 seconds"),
          Effect.map(Option.flatten),
        );
      }
      assert.isTrue(Option.isSome(reloaded));
      assert.equal(
        Option.getOrUndefined(reloaded)?.projectSettingsOverrides[first]?.threadModelMode,
        "tracks",
      );
    }).pipe(Effect.scoped, TestClock.withLive, Effect.provide(layerServerSettings(probe)));
  });

  it.effect("are seen by settings snapshots taken under the write lock", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* seedTracks(serverSettings);
      const mode = yield* serverSettings.withSettingsSnapshot((snapshot) =>
        Effect.succeed(snapshot.projectSettingsOverrides[first]?.threadModelMode),
      );
      assert.equal(mode, "tracks");
    }).pipe(Effect.scoped, Effect.provide(layerServerSettings())),
  );

  it.effect("are saved when the server stops before the save was due", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(layerSettingsService(makeProbe()), scope);

      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* seedTracks(serverSettings);
        assert.deepEqual(yield* savedOverrides, {});
      }).pipe(Effect.provide(context));

      yield* Scope.close(scope, Exit.void);
      assert.equal((yield* savedOverrides)[first]?.threadModelMode, "tracks");
      assert.isFalse(yield* journalExists);
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  it.effect("survive a server that dies before saving them", () =>
    Effect.gen(function* () {
      // The first server is never closed: like a killed process, it runs no
      // finalizer and its delayed save never fires on the paused clock.
      const killed = yield* Layer.buildWithScope(
        layerSettingsService(makeProbe()),
        yield* Scope.make(),
      );
      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* seedTracks(serverSettings);
        yield* applyThenPersist(serverSettings, {
          [second]: { set: { defaultThreadEnvMode: "worktree" } },
        });
      }).pipe(Effect.provide(killed));
      assert.deepEqual(yield* savedOverrides, {});
      assert.isTrue(yield* journalExists);

      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* serverSettings.start;
        const shown = yield* shownOverrides(serverSettings);
        assert.equal(shown[first]?.threadModelMode, "tracks");
        assert.equal(shown[second]?.defaultThreadEnvMode, "worktree");
        // Replayed into the file once at start, and the journal removed.
        const saved = yield* savedOverrides;
        assert.equal(saved[first]?.threadModelMode, "tracks");
        assert.equal(saved[second]?.defaultThreadEnvMode, "worktree");
        assert.isFalse(yield* journalExists);
      }).pipe(Effect.scoped, Effect.provide(layerSettingsService(makeProbe())));
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  it.effect("keeps the saved journal id through an upgrade after journal cleanup", () =>
    Effect.gen(function* () {
      const { settingsPath } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      // A previous release saved the project seed and removed its journal.
      const id = "b9dfc925-772c-408c-84e3-c72b255f9490";
      yield* fs.writeFileString(
        settingsPath,
        JSON.stringify({
          projectSettingsSimplified: true,
          savedProjectSettingsJournal: id,
          providers: Object.fromEntries(
            ServerSettingsModule.DISCOVERABLE_PROVIDER_DRIVERS.map((driver) => [
              driver,
              { enabled: false },
            ]),
          ),
        }),
      );
      assert.isFalse(yield* journalExists);

      yield* Effect.gen(function* () {
        const service = yield* ServerSettingsModule.ServerSettingsService;
        yield* service.start;
        const read = fs
          .readFileString(settingsPath)
          .pipe(Effect.map((raw) => JSON.parse(raw) as Record<string, unknown>));
        const migrated = yield* read;
        assert.isTrue(migrated.threadModelModeMigrated);
        assert.equal(migrated.savedProjectSettingsJournal, id);
        yield* service.updateSettings({
          projectSettingsOverrideChanges: { [first]: { set: { threadModelMode: "model" } } },
        });
        assert.equal((yield* read).savedProjectSettingsJournal, id);
        assert.equal((yield* savedOverrides)[first]?.threadModelMode, "model");
        assert.isFalse(yield* journalExists);
      }).pipe(Effect.scoped, Effect.provide(layerSettingsService(makeProbe())));
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  it.effect("replay a journal from an older app, skipping a line cut short by a crash", () =>
    Effect.gen(function* () {
      const serverConfig = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      yield* fileSystem.writeFileString(
        pendingProjectOverridesJournalPath(serverConfig.settingsPath),
        `${JSON.stringify({ changes: { [first]: { set: { threadModelMode: "tracks" } } } })}\n` +
          `{"changes":{"${second}":{"set":{"defaultThr`,
      );

      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* serverSettings.start;
        const shown = yield* shownOverrides(serverSettings);
        assert.equal(shown[first]?.threadModelMode, "tracks");
        assert.isUndefined(shown[second]);
        assert.equal((yield* savedOverrides)[first]?.threadModelMode, "tracks");
        assert.isFalse(yield* journalExists);
      }).pipe(Effect.scoped, Effect.provide(layerSettingsService(makeProbe())));
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  /**
   * Seeds and saves with the journal left behind, then runs `after` on the
   * same server; `close` says whether it stops gracefully or is abandoned
   * like a killed process. Then a new server starts over the same folder.
   */
  const saveLeavingJournal = <E>(
    after: (serverSettings: Service) => Effect.Effect<unknown, E>,
    close: boolean,
  ) =>
    Effect.gen(function* () {
      const probe = makeProbe();
      probe.keepJournal = true;
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(layerSettingsService(probe), scope);
      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        const changes = yield* serverSettings.subscribeChanges;
        yield* applyThenPersist(serverSettings, {
          [first]: { set: { threadModelMode: "tracks", defaultThreadEnvMode: "worktree" } },
        });
        yield* TestClock.adjust("1 second");
        yield* awaitSaved(changes, (saved) => saved[first] !== undefined);
        assert.isTrue(yield* journalExists);
        yield* after(serverSettings);
      }).pipe(Effect.provide(context));
      if (close) yield* Scope.close(scope, Exit.void);
      assert.isTrue(yield* journalExists);

      return yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* serverSettings.start;
        // Already saved: removed without replay.
        assert.isFalse(yield* journalExists);
        return {
          shown: (yield* shownOverrides(serverSettings))[first],
          saved: (yield* savedOverrides)[first],
        };
      }).pipe(Effect.scoped, Effect.provide(layerSettingsService(makeProbe())));
    });

  it.effect("are not replayed over a later change when their saved journal stays", () =>
    Effect.gen(function* () {
      const { shown, saved } = yield* saveLeavingJournal(
        (serverSettings) =>
          serverSettings.updateSettings({
            projectSettingsOverrideChanges: { [first]: { set: { threadModelMode: "model" } } },
          }),
        true,
      );
      assert.equal(shown?.threadModelMode, "model");
      assert.equal(saved?.threadModelMode, "model");
      assert.equal(saved?.defaultThreadEnvMode, "worktree");
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  it.effect("are not replayed over a later clear when their saved journal stays", () =>
    Effect.gen(function* () {
      const { shown, saved } = yield* saveLeavingJournal(
        (serverSettings) =>
          serverSettings.updateSettings({
            projectSettingsOverrideChanges: { [first]: { clear: ["threadModelMode"] } },
          }),
        true,
      );
      assert.isUndefined(shown?.threadModelMode);
      assert.isUndefined(saved?.threadModelMode);
      assert.equal(saved?.defaultThreadEnvMode, "worktree");
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  it.effect("are not replayed after a kill between the settings save and the journal removal", () =>
    Effect.gen(function* () {
      const { shown, saved } = yield* saveLeavingJournal(
        (serverSettings) =>
          serverSettings.updateSettings({
            projectSettingsOverrideChanges: { [first]: { set: { threadModelMode: "model" } } },
          }),
        false,
      );
      assert.equal(shown?.threadModelMode, "model");
      assert.equal(saved?.threadModelMode, "model");
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  it.effect("replay a newer journal that was not saved yet", () =>
    Effect.gen(function* () {
      // The first server saves one seed, then journals another and is killed.
      const killed = yield* Layer.buildWithScope(
        layerSettingsService(makeProbe()),
        yield* Scope.make(),
      );
      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        const changes = yield* serverSettings.subscribeChanges;
        yield* seedTracks(serverSettings);
        yield* TestClock.adjust("1 second");
        yield* awaitSaved(changes, (saved) => saved[first] !== undefined);
        assert.isFalse(yield* journalExists);
        yield* applyThenPersist(serverSettings, {
          [second]: { set: { defaultThreadEnvMode: "worktree" } },
        });
        assert.isTrue(yield* journalExists);
      }).pipe(Effect.provide(killed));

      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* serverSettings.start;
        const shown = yield* shownOverrides(serverSettings);
        assert.equal(shown[first]?.threadModelMode, "tracks");
        assert.equal(shown[second]?.defaultThreadEnvMode, "worktree");
        assert.equal((yield* savedOverrides)[second]?.defaultThreadEnvMode, "worktree");
        assert.isFalse(yield* journalExists);
      }).pipe(Effect.scoped, Effect.provide(layerSettingsService(makeProbe())));
    }).pipe(Effect.provide(layerSettingsHome())),
  );

  it.effect("stay readable after a failed save and reach the file with the next write", () => {
    const probe = makeProbe();
    return Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* serverSettings.getSettings;
      probe.refuseReplacements = true;
      probe.refused = yield* Deferred.make<void>();

      yield* seedTracks(serverSettings);
      yield* TestClock.adjust("1 second");
      yield* Deferred.await(probe.refused);

      assert.equal((yield* shownOverrides(serverSettings))[first]?.threadModelMode, "tracks");
      assert.isUndefined((yield* savedOverrides)[first]);
      assert.isTrue(yield* journalExists);

      probe.refuseReplacements = false;
      yield* serverSettings.updateSettings({
        projectSettingsOverrideChanges: { [second]: { set: { defaultAutoPull: true } } },
      });
      const saved = yield* savedOverrides;
      assert.equal(saved[first]?.threadModelMode, "tracks");
      assert.equal(saved[second]?.defaultAutoPull, true);
      assert.isFalse(yield* journalExists);
    }).pipe(Effect.scoped, Effect.provide(layerServerSettings(probe)));
  });

  it.effect("are saved by a later retry after a failed save", () => {
    const probe = makeProbe();
    return Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* serverSettings.getSettings;
      const changes = yield* serverSettings.subscribeChanges;
      probe.refuseReplacements = true;
      probe.refused = yield* Deferred.make<void>();

      yield* seedTracks(serverSettings);
      yield* Deferred.await(probe.refused).pipe(Effect.timeout("5 seconds"));
      probe.refuseReplacements = false;

      // On the real clock: the first save runs after 100 ms, the retry 200 ms later.
      yield* awaitSaved(changes, (saved) => saved[first] !== undefined).pipe(
        Effect.timeout("5 seconds"),
      );
      assert.equal((yield* savedOverrides)[first]?.threadModelMode, "tracks");
      assert.isFalse(yield* journalExists);
    }).pipe(Effect.scoped, TestClock.withLive, Effect.provide(layerServerSettings(probe)));
  });

  it.effect("are saved before returning once too many are waiting", () => {
    const probe = makeProbe();
    return Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      yield* serverSettings.getSettings;
      const replacementsBefore = probe.settingsReplacements;
      // The bound in serverSettingsPendingOverrides.ts.
      const bound = 32;
      for (let index = 0; index < bound; index++) {
        yield* seedTracks(serverSettings, ProjectId.make(`project:seeded-${index}`));
      }
      assert.equal(probe.settingsReplacements, replacementsBefore);

      const overflow = ProjectId.make("project:overflow");
      yield* seedTracks(serverSettings, overflow);
      assert.equal(probe.settingsReplacements - replacementsBefore, 1);
      const saved = yield* savedOverrides;
      assert.equal(Object.keys(saved).length, bound + 1);
      assert.equal(saved[overflow]?.threadModelMode, "tracks");
      assert.isFalse(yield* journalExists);
    }).pipe(Effect.scoped, Effect.provide(layerServerSettings(probe)));
  });
});
