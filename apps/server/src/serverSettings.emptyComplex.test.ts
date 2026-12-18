import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ProviderInstanceId, ServerSettings } from "@specweave-studio/contracts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as ServerConfig from "./config.ts";
import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as ServerSettingsModule from "./serverSettings.ts";

const decodeServerSettingsJson = Schema.decodeUnknownEffect(Schema.fromJsonString(ServerSettings));

// The real file-backed settings layer on a private temporary settings path,
// or on `baseDir` so a second service reads what the first one saved.
const layerServerSettings = (baseDir?: string) =>
  ServerSettingsModule.layer.pipe(
    Layer.provide(ServerSecretStore.layer),
    Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
    Layer.provideMerge(
      Layer.fresh(
        ServerConfig.layerTest(
          process.cwd(),
          baseDir ?? { prefix: "studio-server-settings-empty-complex-test-" },
        ),
      ),
    ),
  );

const sol = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.1-sol" };

it.layer(NodeServices.layer)("an empty Complex track on disk", (it) => {
  it.effect(
    "survives a reload at machine scope and in a project, and an older client's write",
    () =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const service = yield* ServerSettingsModule.ServerSettingsService;
        const project = ProjectId.make("p-empty-complex");
        const reload = Effect.gen(function* () {
          return yield* decodeServerSettingsJson(yield* fs.readFileString(config.settingsPath));
        });

        yield* service.updateSettings({
          modelLanes: {
            complex: [],
            routine: [],
            complexEmpty: true,
            complexFallsBackToDaily: false,
          },
          projectSettingsOverrideChanges: {
            [project]: {
              set: {
                modelLanes: { complex: [], complexEmpty: true, complexFallsBackToDaily: true },
              },
            },
          },
        });
        // The sparse file keeps only the flags at machine scope; the project entry whole.
        const raw = JSON.parse(yield* fs.readFileString(config.settingsPath)) as {
          modelLanes?: unknown;
          projectSettingsOverrides?: Record<string, { modelLanes?: unknown }>;
        };
        assert.deepEqual(raw.modelLanes, { complexEmpty: true, complexFallsBackToDaily: false });
        assert.deepEqual(raw.projectSettingsOverrides?.[project]?.modelLanes, {
          complex: [],
          complexEmpty: true,
          complexFallsBackToDaily: true,
        });

        let reloaded = yield* reload;
        assert.deepEqual(reloaded.modelLanes, {
          complex: [],
          routine: [],
          complexEmpty: true,
          complexFallsBackToDaily: false,
        });
        assert.deepEqual(resolveProjectSettings(reloaded, project).settings.modelLanes, {
          complex: [],
          routine: [],
          complexEmpty: true,
          complexFallsBackToDaily: true,
        });

        // An older client edits Daily and sends only the two lists.
        yield* service.updateSettings({ modelLanes: { complex: [], routine: [sol] } });
        reloaded = yield* reload;
        assert.deepEqual(reloaded.modelLanes, {
          complex: [],
          routine: [sol],
          complexEmpty: true,
          complexFallsBackToDaily: false,
        });
        assert.deepEqual((yield* service.getSettings).modelLanes, reloaded.modelLanes);
        assert.deepEqual(
          reloaded.projectSettingsOverrides[project]?.modelLanes,
          raw.projectSettingsOverrides?.[project]?.modelLanes,
        );

        // "Use the built-in order" with the switch on stores no flags at all.
        yield* service.updateSettings({
          modelLanes: {
            complex: [],
            routine: [sol],
            complexEmpty: false,
            complexFallsBackToDaily: true,
          },
        });
        reloaded = yield* reload;
        assert.deepEqual(reloaded.modelLanes, { complex: [], routine: [sol] });
      }).pipe(Effect.provide(layerServerSettings())),
  );

  it.effect("survives a server restart", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const baseDir = yield* fs.makeTempDirectoryScoped({
        prefix: "studio-server-settings-empty-complex-restart-",
      });
      const project = ProjectId.make("p-restart");
      yield* Effect.gen(function* () {
        const service = yield* ServerSettingsModule.ServerSettingsService;
        yield* service.updateSettings({
          modelLanes: { complex: [], routine: [sol], complexEmpty: true },
          projectSettingsOverrideChanges: {
            [project]: { set: { modelLanes: { complexFallsBackToDaily: false } } },
          },
        });
      }).pipe(Effect.provide(layerServerSettings(baseDir)));

      const restarted = yield* Effect.gen(function* () {
        const service = yield* ServerSettingsModule.ServerSettingsService;
        yield* service.start;
        yield* service.ready;
        return yield* service.getSettings;
      }).pipe(Effect.provide(layerServerSettings(baseDir)));
      assert.deepEqual(restarted.modelLanes, {
        complex: [],
        routine: [sol],
        complexEmpty: true,
      });
      assert.deepEqual(restarted.projectSettingsOverrides[project]?.modelLanes, {
        complexFallsBackToDaily: false,
      });
      assert.deepEqual(resolveProjectSettings(restarted, project).settings.modelLanes, {
        complex: [],
        routine: [sol],
        complexEmpty: true,
        complexFallsBackToDaily: false,
      });
    }).pipe(Effect.scoped),
  );
});
