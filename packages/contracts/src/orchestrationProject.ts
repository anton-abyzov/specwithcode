import { ProjectWorkspaceSettings } from "./projectWorkspace.ts";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { IsoDateTime, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { RepositoryIdentity, ThreadEnvMode } from "./environment.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProjectScript, ReceivedProjectIcon } from "./project.ts";
import { decodeProjectFolderWire, encodeProjectFolderWire } from "./projectFolderWire.ts";

const shellSharedFields = {
  id: ProjectId,
  title: TrimmedNonEmptyString,
  repositoryIdentity: Schema.optional(Schema.NullOr(RepositoryIdentity)),
  defaultModelSelection: Schema.NullOr(ModelSelection),
  // Per-project override for where new threads start. Null/absent means
  // "no override": clients fall back to specweave-studio.json, then the global setting.
  defaultThreadEnvMode: Schema.optional(Schema.NullOr(ThreadEnvMode)),
  // Opt-in because background sync performs network I/O and may move the checkout.
  // Optional on the wire so cached snapshots from older servers still decode.
  autoPull: Schema.optional(Schema.Boolean),
  // Optional on the wire so cached snapshots from older servers still decode.
  faviconPath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectIcon: Schema.optional(Schema.NullOr(ReceivedProjectIcon)),
  workspaceSettings: Schema.optional(ProjectWorkspaceSettings),
  // The machine's "No project" folder, also when it is stored under another spelling of
  // ServerConfig.scratchWorkspaceRoot (a link onto another disk). Absent on every other project.
  scratch: Schema.optional(Schema.Boolean),
  scripts: Schema.Array(ProjectScript),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
} as const;

const OrchestrationProjectShellStruct = Schema.Struct({
  ...shellSharedFields,
  // Null when no folder is attached. `managedWorkspaceRoot` is then the app-managed
  // folder the project's threads run in.
  workspaceRoot: Schema.NullOr(TrimmedNonEmptyString),
  managedWorkspaceRoot: Schema.optional(TrimmedNonEmptyString),
});

const OrchestrationProjectShellWire = Schema.Struct({
  ...shellSharedFields,
  workspaceRoot: Schema.NullOr(TrimmedNonEmptyString),
  folderless: Schema.optional(Schema.Boolean),
});

/**
 * Project summary shared by the V2 shell and application project APIs. A project with
 * no folder is encoded in the form older clients read; see projectFolderWire.
 */
export const OrchestrationProjectShell = OrchestrationProjectShellWire.pipe(
  Schema.decodeTo(
    Schema.toType(OrchestrationProjectShellStruct),
    SchemaTransformation.transform<
      typeof OrchestrationProjectShellStruct.Type,
      typeof OrchestrationProjectShellWire.Type
    >({
      decode: (wire) => decodeProjectFolderWire(wire),
      encode: (project) => encodeProjectFolderWire(project),
    }),
  ),
);
export type OrchestrationProjectShell = typeof OrchestrationProjectShell.Type;
