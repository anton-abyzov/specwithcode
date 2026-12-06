import {
  ProjectWorkspaceSettings,
  type ApplicationProjectEvent,
  IsoDateTime,
  ModelSelection,
  type OrchestrationProjectShell,
  StoredProjectIcon,
  ProjectId,
  ProjectScript,
  ThreadEnvMode,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import * as ServerConfig from "../config.ts";
import { managedProjectWorkspace } from "../project/ProjectRuntimeRoot.ts";
import { storedScratchRootMatcher, withoutChatContext } from "../project/scratchProject.ts";

export class ProjectStoreV2Error extends Schema.TaggedError<ProjectStoreV2Error>()(
  "ProjectStoreV2Error",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Project store operation '${this.operation}' failed.`;
  }
}

/** One row of `projection_projects`, the durable project read model. */
export const ProjectRow = Schema.Struct({
  projectId: ProjectId,
  title: Schema.String,
  /** The attached folder; null for a project with no folder. */
  workspaceRoot: Schema.NullOr(Schema.String),
  defaultModelSelection: Schema.NullOr(ModelSelection),
  defaultThreadEnvMode: Schema.NullOr(ThreadEnvMode),
  autoPull: Schema.Boolean,
  faviconPath: Schema.NullOr(Schema.String),
  projectIcon: Schema.NullOr(StoredProjectIcon),
  workspaceSettings: Schema.optional(Schema.NullOr(ProjectWorkspaceSettings)),
  scripts: Schema.Array(ProjectScript),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  deletedAt: Schema.NullOr(IsoDateTime),
});
export type ProjectRow = typeof ProjectRow.Type;

const ProjectDbRow = Schema.Struct({
  ...ProjectRow.fields,
  defaultModelSelection: Schema.NullOr(Schema.fromJsonString(ModelSelection)),
  autoPull: Schema.BooleanFromBit,
  projectIcon: Schema.NullOr(Schema.fromJsonString(StoredProjectIcon)),
  workspaceSettings: Schema.NullOr(Schema.fromJsonString(ProjectWorkspaceSettings)),
  scripts: Schema.fromJsonString(Schema.Array(ProjectScript)),
});

/** Shell fields without workspace-derived enrichment such as repository identity. */
function toShell(
  row: ProjectRow,
  scratch: boolean,
  baseDir: string | undefined,
): OrchestrationProjectShell {
  return {
    id: row.projectId,
    title: row.title,
    workspaceRoot: row.workspaceRoot,
    ...(row.workspaceRoot === null && baseDir !== undefined
      ? { managedWorkspaceRoot: managedProjectWorkspace(baseDir, row.projectId) }
      : {}),
    repositoryIdentity: null,
    defaultModelSelection: row.defaultModelSelection,
    defaultThreadEnvMode: row.defaultThreadEnvMode,
    autoPull: row.autoPull,
    faviconPath: row.faviconPath,
    projectIcon: row.projectIcon,
    ...(row.workspaceSettings ? { workspaceSettings: row.workspaceSettings } : {}),
    ...(scratch ? { scratch } : {}),
    scripts: row.scripts,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class ProjectStoreV2 extends Context.Service<
  ProjectStoreV2,
  {
    /** Fold one committed project event into its row. Call inside the commit transaction. */
    readonly apply: (event: ApplicationProjectEvent) => Effect.Effect<void, ProjectStoreV2Error>;
    readonly get: (
      projectId: ProjectId,
      options?: { readonly includeDeleted?: boolean },
    ) => Effect.Effect<Option.Option<ProjectRow>, ProjectStoreV2Error>;
    readonly list: (options?: {
      readonly projectIds?: ReadonlyArray<ProjectId>;
      readonly includeDeleted?: boolean;
    }) => Effect.Effect<ReadonlyArray<ProjectRow>, ProjectStoreV2Error>;
    /** Workspace roots match by exact string; callers normalize before asking. */
    readonly findActiveByWorkspaceRoot: (
      workspaceRoot: string,
    ) => Effect.Effect<Option.Option<ProjectRow>, ProjectStoreV2Error>;
    /** An active project's shell without enrichment such as repository identity. */
    readonly getShell: (
      projectId: ProjectId,
    ) => Effect.Effect<Option.Option<OrchestrationProjectShell>, ProjectStoreV2Error>;
    /** Active project shells in creation order, without enrichment. */
    readonly listShells: (options?: {
      readonly projectIds?: ReadonlyArray<ProjectId>;
    }) => Effect.Effect<ReadonlyArray<OrchestrationProjectShell>, ProjectStoreV2Error>;
  }
>()("specweave-studio/orchestration-v2/ProjectStore/ProjectStoreV2") {}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const serverConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const encodeRow = Schema.encodeEffect(ProjectDbRow);

  const selectRows = SqlSchema.findAll({
    Request: Schema.Struct({
      projectId: Schema.optional(ProjectId),
      projectIds: Schema.optional(Schema.Array(ProjectId)),
      workspaceRoot: Schema.optional(Schema.String),
      includeDeleted: Schema.Boolean,
    }),
    Result: ProjectDbRow,
    execute: (request) => sql`
      SELECT
        project_id AS "projectId",
        title,
        workspace_root AS "workspaceRoot",
        default_model_selection_json AS "defaultModelSelection",
        default_thread_env_mode AS "defaultThreadEnvMode",
        auto_pull AS "autoPull",
        favicon_path AS "faviconPath",
        project_icon_json AS "projectIcon",
        workspace_settings_json AS "workspaceSettings",
        scripts_json AS "scripts",
        created_at AS "createdAt",
        updated_at AS "updatedAt",
        deleted_at AS "deletedAt"
      FROM projection_projects
      WHERE ${sql.and([
        ...(request.includeDeleted ? [] : [sql`deleted_at IS NULL`]),
        ...(request.projectId === undefined ? [] : [sql`project_id = ${request.projectId}`]),
        ...(request.projectIds === undefined ? [] : [sql.in("project_id", request.projectIds)]),
        ...(request.workspaceRoot === undefined
          ? []
          : [sql`workspace_root = ${request.workspaceRoot}`]),
      ])}
      ORDER BY created_at ASC, project_id ASC
    `,
  });

  const upsertRow = (row: ProjectRow) =>
    encodeRow({ ...row, workspaceSettings: row.workspaceSettings ?? null }).pipe(
      Effect.flatMap(
        (encoded) => sql`
          INSERT INTO projection_projects (
            project_id,
            title,
            workspace_root,
            default_model_selection_json,
            default_thread_env_mode,
            auto_pull,
            favicon_path,
            project_icon_json,
            workspace_settings_json,
            scripts_json,
            created_at,
            updated_at,
            deleted_at
          )
          VALUES (
            ${encoded.projectId},
            ${encoded.title},
            ${encoded.workspaceRoot},
            ${encoded.defaultModelSelection},
            ${encoded.defaultThreadEnvMode},
            ${encoded.autoPull},
            ${encoded.faviconPath},
            ${encoded.projectIcon},
            ${encoded.workspaceSettings ?? null},
            ${encoded.scripts},
            ${encoded.createdAt},
            ${encoded.updatedAt},
            ${encoded.deletedAt}
          )
          ON CONFLICT (project_id)
          DO UPDATE SET
            title = excluded.title,
            workspace_root = excluded.workspace_root,
            default_model_selection_json = excluded.default_model_selection_json,
            default_thread_env_mode = excluded.default_thread_env_mode,
            auto_pull = excluded.auto_pull,
            favicon_path = excluded.favicon_path,
            project_icon_json = excluded.project_icon_json,
            workspace_settings_json = excluded.workspace_settings_json,
            scripts_json = excluded.scripts_json,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at,
            deleted_at = excluded.deleted_at
        `,
      ),
    );

  const mapError =
    (operation: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.mapError((cause) => new ProjectStoreV2Error({ operation, cause })));

  const get: ProjectStoreV2["Service"]["get"] = (projectId, options) =>
    selectRows({ projectId, includeDeleted: options?.includeDeleted === true }).pipe(
      Effect.map((rows) => Option.fromUndefinedOr(rows[0])),
      mapError("get"),
    );

  const list: ProjectStoreV2["Service"]["list"] = (options) =>
    selectRows({
      ...(options?.projectIds === undefined ? {} : { projectIds: options.projectIds }),
      includeDeleted: options?.includeDeleted === true,
    }).pipe(mapError("list"));

  const findActiveByWorkspaceRoot: ProjectStoreV2["Service"]["findActiveByWorkspaceRoot"] = (
    workspaceRoot,
  ) =>
    selectRows({ workspaceRoot, includeDeleted: false }).pipe(
      Effect.map((rows) => Option.fromUndefinedOr(rows[0])),
      mapError("findActiveByWorkspaceRoot"),
    );

  const apply: ProjectStoreV2["Service"]["apply"] = Effect.fn("ProjectStoreV2.apply")(
    function* (event) {
      if (event.type === "project.created") {
        const payload = event.payload;
        return yield* upsertRow({
          projectId: payload.projectId,
          title: payload.title,
          workspaceRoot: payload.workspaceRoot,
          defaultModelSelection: payload.defaultModelSelection,
          defaultThreadEnvMode: payload.defaultThreadEnvMode ?? null,
          autoPull: false,
          faviconPath: payload.faviconPath ?? null,
          projectIcon: payload.projectIcon ?? null,
          ...(payload.workspaceSettings ? { workspaceSettings: payload.workspaceSettings } : {}),
          scripts: payload.scripts,
          createdAt: payload.createdAt,
          updatedAt: payload.updatedAt,
          deletedAt: null,
        }).pipe(mapError("apply"));
      }
      const existing = yield* get(event.payload.projectId, { includeDeleted: true });
      if (Option.isNone(existing)) return;
      const row = existing.value;
      if (event.type === "project.deleted") {
        yield* sql`DELETE FROM project_connections WHERE project_id = ${row.projectId}`.pipe(
          mapError("apply"),
        );
        yield* sql`DELETE FROM project_connection_calls WHERE project_id = ${row.projectId}`.pipe(
          mapError("apply"),
        );
        yield* sql`DELETE FROM project_context_deliveries WHERE project_id = ${row.projectId}`.pipe(
          mapError("apply"),
        );
        yield* sql`DELETE FROM project_memory WHERE project_id = ${row.projectId}`.pipe(
          mapError("apply"),
        );
        yield* sql`DELETE FROM project_memory_revisions WHERE project_id = ${row.projectId}`.pipe(
          mapError("apply"),
        );
        yield* sql`DELETE FROM project_memory_stats WHERE project_id = ${row.projectId}`.pipe(
          mapError("apply"),
        );
        yield* sql`DELETE FROM project_memory_dream WHERE project_id = ${row.projectId}`.pipe(
          mapError("apply"),
        );
        yield* sql`DELETE FROM scheduled_task_run_receipts WHERE project_id = ${row.projectId}`.pipe(
          mapError("apply"),
        );
        yield* sql`DELETE FROM scheduled_tasks WHERE project_id = ${row.projectId}`.pipe(
          mapError("apply"),
        );
        return yield* upsertRow({
          ...row,
          deletedAt: event.payload.deletedAt,
          updatedAt: event.payload.deletedAt,
        }).pipe(mapError("apply"));
      }
      const payload = event.payload;
      yield* upsertRow({
        ...row,
        ...(payload.title === undefined ? {} : { title: payload.title }),
        ...(payload.workspaceRoot === undefined ? {} : { workspaceRoot: payload.workspaceRoot }),
        ...(payload.defaultModelSelection === undefined
          ? {}
          : { defaultModelSelection: payload.defaultModelSelection }),
        ...(payload.defaultThreadEnvMode === undefined
          ? {}
          : { defaultThreadEnvMode: payload.defaultThreadEnvMode }),
        ...(payload.autoPull === undefined ? {} : { autoPull: payload.autoPull }),
        ...(payload.faviconPath === undefined ? {} : { faviconPath: payload.faviconPath }),
        ...(payload.projectIcon === undefined ? {} : { projectIcon: payload.projectIcon }),
        ...(payload.workspaceSettings === undefined
          ? {}
          : { workspaceSettings: payload.workspaceSettings }),
        ...(payload.scripts === undefined ? {} : { scripts: payload.scripts }),
        updatedAt: payload.updatedAt,
      }).pipe(mapError("apply"));
    },
  );

  const toShells = (rows: ReadonlyArray<ProjectRow>) => {
    const isScratch = Option.isSome(serverConfig)
      ? storedScratchRootMatcher(serverConfig.value.baseDir)
      : () => false;
    const baseDir = Option.isSome(serverConfig) ? serverConfig.value.baseDir : undefined;
    return rows.map((row) => {
      const scratch = row.workspaceRoot !== null && isScratch(row.workspaceRoot);
      const shell = toShell(row, scratch, baseDir);
      return scratch ? withoutChatContext(shell) : shell;
    });
  };

  return ProjectStoreV2.of({
    apply,
    get,
    list,
    findActiveByWorkspaceRoot,
    getShell: (projectId) =>
      get(projectId).pipe(
        Effect.map(Option.flatMap((row) => Option.fromNullishOr(toShells([row])[0]))),
      ),
    listShells: (options) =>
      list(options?.projectIds === undefined ? undefined : { projectIds: options.projectIds }).pipe(
        Effect.map(toShells),
      ),
  });
});

export const layer = Layer.effect(ProjectStoreV2, make);
