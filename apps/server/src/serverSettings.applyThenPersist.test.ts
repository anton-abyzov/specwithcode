import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ServerSettings } from "@specweave-studio/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as ServerConfig from "./config.ts";
import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as ServerSettingsModule from "./serverSettings.ts";

const decodeServerSettingsJson = Schema.decodeUnknownEffect(Schema.fromJsonString(ServerSettings));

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
const layerSettingsService = ServerSettingsModule.layer.pipe(
  Layer.provide(ServerSecretStore.layer),
);
const layerServerSettings = () =>
  layerSettingsService.pipe(Layer.provideMerge(layerSettingsHome()));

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

const applyThenPersist = (
  serverSettings: ServerSettingsModule.ServerSettingsService["Service"],
  changes: Parameters<
    NonNullable<
      ServerSettingsModule.ServerSettingsService["Service"]["applyProjectOverridesThenPersist"]
    >
  >[0],
) => {
  assert.isDefined(serverSettings.applyProjectOverridesThenPersist);
  return serverSettings.applyProjectOverridesThenPersist!(changes);
};

it.layer(NodeServices.layer)("project overrides applied before they are saved", (it) => {
  it.effect("are read at once and reach the file in one later save", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const changes = yield* serverSettings.subscribeChanges;

      yield* applyThenPersist(serverSettings, { [first]: { set: { threadModelMode: "tracks" } } });
      yield* applyThenPersist(serverSettings, {
        [second]: { set: { defaultThreadEnvMode: "worktree" } },
      });

      const shown = (yield* serverSettings.getSettings).projectSettingsOverrides;
      assert.equal(shown[first]?.threadModelMode, "tracks");
      assert.equal(shown[second]?.defaultThreadEnvMode, "worktree");
      // Nothing waited for the disk.
      assert.deepEqual(yield* savedOverrides, {});

      yield* TestClock.adjust("1 second");
      // The save announces itself; by then the file holds both projects.
      yield* changes.pipe(
        Stream.filterEffect(() =>
          savedOverrides.pipe(
            Effect.map((saved) => saved[first] !== undefined && saved[second] !== undefined),
          ),
        ),
        Stream.runHead,
      );
      const saved = yield* savedOverrides;
      assert.equal(saved[first]?.threadModelMode, "tracks");
      assert.equal(saved[second]?.defaultThreadEnvMode, "worktree");
      assert.equal(
        (yield* serverSettings.getSettings).projectSettingsOverrides[first]?.threadModelMode,
        "tracks",
      );
    }).pipe(Effect.scoped, Effect.provide(layerServerSettings())),
  );

  it.effect("stay readable when another settings write lands before their save", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
      const changes = yield* serverSettings.subscribeChanges;

      yield* applyThenPersist(serverSettings, { [first]: { set: { threadModelMode: "tracks" } } });
      // An ordinary write saves the file from the settings it read, which do
      // not hold the change above yet.
      yield* serverSettings.updateSettings({
        projectSettingsOverrideChanges: { [second]: { set: { defaultAutoPull: true } } },
      });

      const shown = (yield* serverSettings.getSettings).projectSettingsOverrides;
      assert.equal(shown[first]?.threadModelMode, "tracks");
      assert.equal(shown[second]?.defaultAutoPull, true);
      assert.isUndefined((yield* savedOverrides)[first]);

      yield* TestClock.adjust("1 second");
      yield* changes.pipe(
        Stream.filterEffect(() =>
          savedOverrides.pipe(Effect.map((saved) => saved[first] !== undefined)),
        ),
        Stream.runHead,
      );
      const saved = yield* savedOverrides;
      assert.equal(saved[first]?.threadModelMode, "tracks");
      assert.equal(saved[second]?.defaultAutoPull, true);
    }).pipe(Effect.scoped, Effect.provide(layerServerSettings())),
  );

  it.effect("are saved when the server stops before the save was due", () =>
    Effect.gen(function* () {
      // The settings service alone stops; its home outlives it to be read.
      const scope = yield* Scope.make();
      const context = yield* Layer.buildWithScope(layerSettingsService, scope);

      yield* Effect.gen(function* () {
        const serverSettings = yield* ServerSettingsModule.ServerSettingsService;
        yield* applyThenPersist(serverSettings, {
          [first]: { set: { threadModelMode: "tracks" } },
        });
        assert.deepEqual(yield* savedOverrides, {});
      }).pipe(Effect.provide(context));

      yield* Scope.close(scope, Exit.void);
      assert.equal((yield* savedOverrides)[first]?.threadModelMode, "tracks");
    }).pipe(Effect.provide(layerSettingsHome())),
  );
});
