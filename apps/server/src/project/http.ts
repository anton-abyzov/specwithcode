import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentHttpApi,
  EnvironmentRequestInvalidError,
  type ProjectFolderCheckError,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import {
  annotateEnvironmentRequest,
  failEnvironmentInternal,
  failEnvironmentInvalidRequest,
  requireEnvironmentScope,
} from "../auth/http.ts";
import { traceLocalHandlerWork } from "../cloud/traceRelayRequest.ts";
import * as ServerRuntimeStartup from "../serverRuntimeStartup.ts";
import { ProjectFolderService } from "./ProjectFolderChange.ts";
import * as ProjectService from "./ProjectService.ts";
import { projectMutationOperation } from "./ProjectMutation.ts";
import { temporarySessionIdFor } from "./TemporaryProjects.ts";

export const failProjectMutation = Effect.fn("environment.projects.failMutation")(function* (
  cause:
    | ProjectService.ProjectServiceError
    | ProjectFolderCheckError
    | ServerRuntimeStartup.ServerRuntimeStartupError,
) {
  if (ProjectService.isMissingProjectFolder(cause))
    return yield* failEnvironmentInvalidRequest("project_folder_missing");
  if (cause._tag === "ProjectRequestDeniedError") {
    const reason = {
      settings_conflict: "project_settings_conflict",
      confirmation_required: "project_confirmation_required",
      active_work: "project_active_work",
      environment_active: "project_environment_active",
      name_taken: "project_name_taken",
      assistant_exists: "project_assistant_exists",
      assistant_disabled: "project_assistant_disabled",
      kind_fixed: "project_kind_fixed",
      too_many_deletes: "project_delete_rate_limited",
    } as const;
    return yield* failEnvironmentInvalidRequest(reason[cause.reason]);
  }
  // The code stays stable; the detail says why, so the CLI and the app can show it.
  if (
    cause._tag === "ProjectEnvironmentError" ||
    cause._tag === "ProjectFolderChangeError" ||
    cause._tag === "ProjectFolderCheckError"
  ) {
    const detail = cause._tag === "ProjectFolderCheckError" ? cause.message : (cause.detail ?? "");
    const reason =
      cause._tag === "ProjectEnvironmentError"
        ? "project_environment_invalid"
        : "project_folder_change_refused";
    return yield* failEnvironmentInvalidRequest(reason).pipe(
      Effect.mapError(
        (error) =>
          new EnvironmentRequestInvalidError({
            code: error.code,
            reason: error.reason,
            traceId: error.traceId,
            ...(detail.length > 0 ? { detail } : {}),
          }),
      ),
    );
  }
  if (
    cause._tag === "ProjectNotFoundError" ||
    cause._tag === "ProjectConflictError" ||
    cause._tag === "ProjectNotEmptyError"
  ) {
    return yield* failEnvironmentInvalidRequest("invalid_command");
  }
  return yield* failEnvironmentInternal("project_mutation_failed", cause);
});

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "projects",
  Effect.fnUntraced(function* (handlers) {
    const projects = yield* ProjectService.ProjectService;
    const folders = yield* ProjectFolderService;
    const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;

    return handlers
      .handle(
        "snapshot",
        Effect.fn("environment.projects.snapshot")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* projects.snapshot.pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) => failEnvironmentInternal("project_snapshot_failed", cause)),
          );
        }),
      )
      .handle(
        "mutate",
        Effect.fn("environment.projects.mutate")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          const session = yield* requireEnvironmentScope(AuthOrchestrationOperateScope);
          const operation = projectMutationOperation(
            { ...projects, changeFolder: folders.change, detachFolder: folders.detach },
            args.payload,
            args.payload.type === "project.create" ||
              (args.payload.type === "project.update" &&
                (args.payload.workspaceSettings?.origin !== undefined ||
                  args.payload.workspaceSettings?.notifications !== undefined ||
                  args.payload.workspaceSettings?.secretFiles !== undefined))
              ? yield* temporarySessionIdFor(session.sessionId)
              : undefined,
          );
          return yield* startup
            .enqueueCommand(operation)
            .pipe(traceLocalHandlerWork, Effect.catch(failProjectMutation));
        }),
      )
      .handle(
        "folderCheck",
        Effect.fn("environment.projects.folderCheck")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          // The same scope as the projects.folderCheck RPC: it reads folders, changes nothing.
          yield* requireEnvironmentScope(AuthFilesystemReadScope);
          return yield* folders
            .check(args.payload)
            .pipe(traceLocalHandlerWork, Effect.catch(failProjectMutation));
        }),
      );
  }),
);
