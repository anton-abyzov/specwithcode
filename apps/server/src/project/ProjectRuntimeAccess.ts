/** Project permission saves update current chats and the default for new chats. */
import {
  teamRulesClampMode,
  teamRulesClampToCarried,
  teamRulesModeRefusal,
} from "@specweave-studio/shared/teamRules";
import { teamRulesForFolder } from "../teamRules/TeamRules.ts";
import * as NodeCrypto from "node:crypto";
import {
  type CardAnswerProvenance,
  CommandId,
  ProjectId,
  ServerSettingsError,
  isProviderNativeSubagentThread,
  type ServerSettingsPatch,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import {
  refuseFullAccessUnlessPerson,
  settingsPatchRaisesFullAccess,
} from "../orchestration-v2/CardAnswerIntake.ts";

type SettingsService = ServerSettings.ServerSettingsService["Service"];
export class ProjectRuntimeAccess extends Context.Service<
  ProjectRuntimeAccess,
  {
    readonly updateSettings: (
      patch: ServerSettingsPatch,
      /**
       * Who asked (1550 AC-10), checked for Web links and Full access.
       */
      raisedBy: Effect.Effect<CardAnswerProvenance>,
      mutation?: Parameters<SettingsService["updateProviderInstance"]>[0],
    ) => ReturnType<SettingsService["updateSettings"]>;
  }
>()("studio/project/ProjectRuntimeAccess") {}

export const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projectStore = yield* ProjectStore.ProjectStoreV2;
  const projectRoots = projectStore.list().pipe(
    Effect.orElseSucceed(() => []),
    Effect.map(
      (rows) =>
        new Map<string, string>(
          rows.flatMap((row) =>
            row.workspaceRoot === null ? [] : [[row.projectId, row.workspaceRoot] as const],
          ),
        ),
    ),
  );
  return ProjectRuntimeAccess.of({
    updateSettings: (patch, raisedBy, mutation) =>
      orchestrator.withProjectPermissionUpdate(
        Effect.gen(function* () {
          if (Object.hasOwn(patch, "shareWebLinks") && (yield* raisedBy).presence !== "person") {
            return yield* new ServerSettingsError({
              settingsPath: "shareWebLinks",
              operation: "write-file",
              refusal: "Only a person using Persi can change Web links.",
            });
          }
          // Full access accepts waiting approvals as the app, so code may not raise it (1550).
          if (settingsPatchRaisesFullAccess(yield* settings.getSettings, patch)) {
            yield* refuseFullAccessUnlessPerson(
              raisedBy,
              (refusal) =>
                new ServerSettingsError({
                  settingsPath: "project chat permissions",
                  operation: "write-file",
                  refusal,
                }),
            );
          }
          // A save names a mode even when it is the one already stored, so it is
          // judged here too: the settings check only sees what changed.
          const modes = [
            ...Object.entries(patch.projectSettingsOverrides ?? {}),
            ...Object.entries(patch.projectSettingsOverrideChanges ?? {}).map(
              ([id, change]) => [id, change.set] as const,
            ),
          ].flatMap(([id, value]) =>
            value?.defaultRuntimeMode === undefined
              ? []
              : [[id, value.defaultRuntimeMode] as const],
          );
          // A zone or repository limits only its own project, so each is judged in its own folder.
          const roots = modes.length === 0 ? new Map<string, string>() : yield* projectRoots;
          for (const [id, mode] of modes) {
            const refused = teamRulesModeRefusal(yield* teamRulesForFolder(roots.get(id)), mode);
            if (refused !== null) {
              return yield* new ServerSettingsError({
                settingsPath: "project chat permissions",
                operation: "write-file",
                teamRulesRefusal: refused,
              });
            }
          }
          const save =
            mutation === undefined
              ? settings.updateSettings(patch)
              : settings.updateProviderInstance(mutation, patch);
          const saved = yield* Object.hasOwn(patch, "shareWebLinks")
            ? save.pipe(Effect.provideService(ServerSettings.WebLinksPerson, true))
            : save;
          // A global default remains a default. Only an explicit project save changes existing chats.
          const projects = [
            ...new Set([
              ...Object.entries(patch.projectSettingsOverrides ?? {})
                .filter(([, value]) => value === null || Object.hasOwn(value, "defaultRuntimeMode"))
                .map(([id]) => id),
              ...Object.entries(patch.projectSettingsOverrideChanges ?? {})
                .filter(
                  ([, change]) =>
                    Object.hasOwn(change.set ?? {}, "defaultRuntimeMode") ||
                    (change.clear ?? []).includes("defaultRuntimeMode"),
                )
                .map(([id]) => id),
            ]),
          ].map((id) => ProjectId.make(id));
          if (projects.length === 0) return saved;
          const batchId = NodeCrypto.randomUUID();
          yield* Effect.gen(function* () {
            const snapshot = yield* orchestrator.getShellSnapshot();
            const threads = new Map(
              [...snapshot.threads, ...snapshot.archivedThreads].map((thread) => [
                thread.id,
                thread,
              ]),
            );
            const failures: string[] = [];
            const roots = yield* projectRoots;
            // Read once, and only for a raise: a chat raised here records who saved (1550 AC-10).
            let raiser: CardAnswerProvenance | undefined;
            for (const thread of threads.values()) {
              if (
                !projects.includes(thread.projectId) ||
                thread.deletedAt !== null ||
                isProviderNativeSubagentThread(thread)
              )
                continue;
              const runtimeMode = teamRulesClampToCarried(
                teamRulesClampMode(
                  yield* teamRulesForFolder(thread.worktreePath ?? roots.get(thread.projectId)),
                  saved.projectSettingsOverrides[thread.projectId]?.defaultRuntimeMode ??
                    saved.defaultRuntimeMode,
                ),
                thread.origin?.carried,
              );
              if (thread.runtimeMode === runtimeMode) continue;
              if (runtimeMode === "full-access") raiser ??= yield* raisedBy;
              yield* orchestrator
                .dispatch({
                  type: "thread.runtime-mode.set",
                  commandId: CommandId.make(`project-access:${batchId}:${thread.id}`),
                  threadId: thread.id,
                  runtimeMode,
                  applyOnNextTurn: true,
                  ...(runtimeMode === "full-access" && raiser !== undefined
                    ? { raisedBy: raiser }
                    : {}),
                })
                .pipe(
                  Effect.catch(() => {
                    failures.push(thread.id);
                    return Effect.void;
                  }),
                );
            }
            if (failures.length > 0)
              return yield* Effect.fail(
                new Error(
                  `Project permissions were saved, but ${failures.length} chats could not be updated. Save the project permission again to retry.`,
                ),
              );
          }).pipe(
            Effect.mapError(
              (cause) =>
                new ServerSettingsError({
                  settingsPath:
                    "project chat permissions (default saved; retry to finish applying)",
                  operation: "write-file",
                  cause,
                }),
            ),
          );
          return saved;
        }),
      ),
  });
});
export const layer = Layer.effect(ProjectRuntimeAccess, make);
