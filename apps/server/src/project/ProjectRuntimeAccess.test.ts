import { type CardAnswerProvenance, ProjectId } from "@specweave-studio/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Settings from "../serverSettings.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { make } from "./ProjectRuntimeAccess.ts";
import { fullAccessPersonOnlyMessage } from "../orchestration-v2/CardAnswerIntake.ts";

/** The person in this machine's own app. */
const byYou = Effect.succeed<CardAnswerProvenance>({ presence: "person", route: "own-app" });

const projectId = ProjectId.make("p");
const thread = (id: string, projectId = "p", extra = {}) => ({
  id,
  projectId,
  runtimeMode: "approval-required",
  deletedAt: null,
  creationSource: "web",
  lineage: { relationshipToParent: null },
  ...extra,
});
function scenario(
  test: (service: Effect.Success<typeof make>, commands: any[]) => Effect.Effect<void, any, any>,
  failOnce = false,
) {
  const commands: any[] = [];
  return Effect.gen(function* () {
    const service = yield* make;
    yield* test(service, commands);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Settings.layerTest({}),
        Layer.mock(ProjectStore.ProjectStoreV2)({ list: () => Effect.succeed([]) }),
        Layer.mock(Orchestrator.OrchestratorV2)({
          withProjectPermissionUpdate: (effect) => effect,
          getShellSnapshot: () =>
            Effect.succeed({
              archivedThreads: [thread("archived")],
              threads: [
                thread("ordinary"),
                thread("other", "other"),
                thread("child", "p", {
                  creationSource: "mcp",
                  lineage: { relationshipToParent: "subagent" },
                }),
                thread("native", "p", {
                  creationSource: "provider",
                  lineage: { relationshipToParent: "subagent" },
                }),
                thread("deleted", "p", { deletedAt: "now" }),
              ],
            } as never),
          dispatch: (command) => {
            commands.push(command);
            if (
              failOnce &&
              command.type === "thread.runtime-mode.set" &&
              command.threadId === "ordinary"
            ) {
              failOnce = false;
              return Effect.fail(
                new Orchestrator.OrchestratorDispatchError({
                  commandId: command.commandId,
                  commandType: command.type,
                  cause: "synthetic write failure",
                }),
              );
            }
            return Effect.succeed({} as never);
          },
        }),
      ),
    ),
  ) as Effect.Effect<void>;
}
it.effect(
  "explicit project access updates ordinary, delegated and archived chats only, deferring native restart",
  () =>
    scenario((service, commands) =>
      Effect.gen(function* () {
        yield* service.updateSettings(
          {
            projectSettingsOverrides: { [projectId]: { defaultRuntimeMode: "full-access" } },
          },
          byYou,
        );
        assert.deepEqual(commands.map((c) => c.threadId).sort(), ["archived", "child", "ordinary"]);
        for (const command of commands) {
          assert.equal(command.runtimeMode, "full-access");
          assert.equal(command.applyOnNextTurn, true);
          assert.equal(command.type, "thread.runtime-mode.set");
          assert.isUndefined(command.modelSelection);
        }
      }),
    ),
);
it.effect("global defaults and project model changes do not fan out permissions", () =>
  scenario((service, commands) =>
    Effect.gen(function* () {
      yield* service.updateSettings({ defaultRuntimeMode: "full-access" }, byYou);
      yield* service.updateSettings({ projectSettingsOverrides: { [projectId]: {} } }, byYou);
      assert.equal(commands.length, 0);
    }),
  ),
);

it.effect("partial propagation reports failure and a repeated save retries every chat", () =>
  scenario(
    (service, commands) =>
      Effect.gen(function* () {
        const patch = {
          projectSettingsOverrides: { [projectId]: { defaultRuntimeMode: "full-access" as const } },
        };
        const first = yield* Effect.exit(service.updateSettings(patch, byYou));
        assert.equal(first._tag, "Failure");
        assert.equal(commands.length, 3);
        yield* service.updateSettings(patch, byYou);
        assert.equal(commands.length, 6);
        assert.notEqual(commands[0].commandId, commands[3].commandId);
      }),
    true,
  ),
);

it.effect("per-key project saves fan out only when they set or reset the permission", () =>
  scenario((service, commands) =>
    Effect.gen(function* () {
      yield* service.updateSettings(
        {
          projectSettingsOverrideChanges: { [projectId]: { set: { defaultAutoPull: true } } },
        },
        byYou,
      );
      assert.equal(commands.length, 0);
      const saved = yield* service.updateSettings(
        {
          projectSettingsOverrideChanges: {
            [projectId]: { set: { defaultRuntimeMode: "full-access" } },
          },
        },
        byYou,
      );
      assert.deepEqual(saved.projectSettingsOverrides[projectId], {
        defaultAutoPull: true,
        defaultRuntimeMode: "full-access",
      });
      assert.deepEqual(commands.map((c) => c.threadId).sort(), ["archived", "child", "ordinary"]);
      // A reset follows the environment default, which no longer matches the chats.
      yield* service.updateSettings({ defaultRuntimeMode: "full-access" }, byYou);
      yield* service.updateSettings(
        {
          projectSettingsOverrideChanges: { [projectId]: { clear: ["defaultRuntimeMode"] } },
        },
        byYou,
      );
      assert.equal(commands.length, 6);
      assert.equal(commands[5].runtimeMode, "full-access");
    }),
  ),
);

it.effect(
  "only a person raises a project to Full access; code saves nothing and moves no chat",
  () =>
    scenario((service, commands) =>
      Effect.gen(function* () {
        const byCode = Effect.succeed<CardAnswerProvenance>({
          presence: "code",
          route: "fleet-window",
          machineLabel: "Machine A",
        });
        const settings = yield* Settings.ServerSettingsService;
        const before = yield* settings.getSettings;
        const raises = [
          {
            projectSettingsOverrides: {
              [projectId]: { defaultRuntimeMode: "full-access" as const },
            },
          },
          {
            projectSettingsOverrideChanges: {
              [projectId]: { set: { defaultRuntimeMode: "full-access" as const } },
            },
          },
          { defaultRuntimeMode: "full-access" as const },
        ];
        for (const patch of raises) {
          const refused = yield* service.updateSettings(patch, byCode).pipe(Effect.flip);
          assert.equal(refused.message, fullAccessPersonOnlyMessage());
        }
        assert.deepEqual(yield* settings.getSettings, before);
        assert.equal(commands.length, 0);
        // Lowering stays open to code.
        yield* service.updateSettings(
          {
            projectSettingsOverrides: { [projectId]: { defaultRuntimeMode: "approval-required" } },
          },
          byCode,
        );
        // A person raises it, and the project's chats follow.
        yield* service.updateSettings(raises[0]!, byYou);
        assert.deepEqual(
          commands.map((command) => command.runtimeMode),
          ["full-access", "full-access", "full-access"],
        );
      }),
    ),
);

it.effect("only a person can write Web links in either direction", () =>
  scenario((service) =>
    Effect.gen(function* () {
      for (const shareWebLinks of [true, false]) {
        for (const route of [
          "local-cli",
          "mcp-client",
          "management-key",
          "fleet-window",
          "server",
        ] as const) {
          const by = Effect.succeed<CardAnswerProvenance>({
            presence: route === "server" ? "system" : "code",
            route,
          });
          const error = yield* service.updateSettings({ shareWebLinks }, by).pipe(Effect.flip);
          assert.equal(error.settingsPath, "shareWebLinks");
        }
        assert.equal(
          (yield* service.updateSettings({ shareWebLinks }, byYou)).shareWebLinks,
          shareWebLinks,
        );
      }
    }),
  ),
);
