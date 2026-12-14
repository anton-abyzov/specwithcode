import { OrchestratorMcpFailure } from "@specweave-studio/contracts";
import { Tool, Toolkit } from "effect/ai";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../../config.ts";
import * as ProjectActionRequests from "../../../project/ProjectActionRequests.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

import { BulkParameters, BulkResult } from "./bulkTools.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ServerConfig.ServerConfig,
    ProjectService.ProjectService,
  ],
};

const Direction = Schema.Literals(["get", "send"]);

export const FileTransferResult = Schema.Struct({
  status: Schema.Literals(["done", "running", "awaiting_user", "interrupted"]),
  filesDone: Schema.optional(Schema.Number),
  filesTotal: Schema.optional(Schema.Number),
  bytesDone: Schema.optional(Schema.Number),
  bytesTotal: Schema.optional(Schema.Number),
  bytesPerSecond: Schema.optional(Schema.Number),
  currentFile: Schema.optional(Schema.String),
  copied: Schema.optional(Schema.Number),
  alreadyThere: Schema.optional(Schema.Number),
  skipped: Schema.optional(Schema.Number),
  failed: Schema.optional(Schema.Number),
  issues: Schema.optional(Schema.Array(Schema.String)),
  transferId: Schema.optional(Schema.String),
  approvalId: Schema.optional(Schema.String),
  /** Where the file now is, on `machine`. */
  path: Schema.optional(Schema.String),
  machine: Schema.optional(Schema.String),
  sizeBytes: Schema.optional(Schema.Number),
  sha256: Schema.optional(Schema.String),
  secret: Schema.optional(Schema.Boolean),
  message: Schema.String,
});

const FileTransferTool = Tool.make("studio_file_transfer", {
  ...shared,
  dependencies: [...shared.dependencies, ProjectActionRequests.ProjectActionRequests],
  description:
    'Transfer over an existing Persi grant. Prefer a cheap local rebuild. Never use SSH, Remote Login, Tailscale, AirDrop, scp or rsync. Report any refusal verbatim to the coordinator or owner. Use "get" for a remote file or "send" for a local file. Without destinationPath a file lands in a new inbox folder. SHA-256 verified, no overwrites. Folders and large files work both ways. Omit folder for automatic detection. Resume with transferId or repeat the call. Check skipped and failed entries. Choosing a destination requires full access. The owner adds external drives to project folders. Use studio_project_add_to_machine for project setup. Send ignored files separately before launch or migration. A secret (.env, keystore or key, up to 1 MB) needs owner approval and travels encrypted with owner-only access. Never read, print or paste it. On awaiting_user end the turn, then repeat with approvalId. Use transferId alone for progress.',
  parameters: Schema.Struct({
    machine: Schema.optional(
      Schema.String.annotate({ description: "A machine id or label from studio_machine_list." }),
    ),
    direction: Schema.optional(Direction),
    folder: Schema.optional(Schema.Boolean),
    path: Schema.optional(
      Schema.String.annotate({
        description: "Absolute path, or ~/..., on the machine that holds the file.",
      }),
    ),
    destinationPath: Schema.optional(
      Schema.String.annotate({
        description:
          "Where to save it on the receiving machine, inside a folder this transfer may reach.",
      }),
    ),
    reason: Schema.optional(
      Schema.String.annotate({ description: "Shown on the owner's card for a secret." }),
    ),
    approvalId: Schema.optional(Schema.String),
    transferId: Schema.optional(Schema.String),
  }),
  success: FileTransferResult,
})
  .annotate(Tool.Title, "Move a file between machines")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

export const FileOfferAnswer = Schema.Struct({
  offerId: Schema.NullOr(Schema.String),
  entryStatus: Schema.optional(Schema.Literals(["ready", "verified"])),
  /** Where a sent file will land; null when this machine serves it. */
  path: Schema.NullOr(Schema.String),
  name: Schema.NullOr(Schema.String),
  sizeBytes: Schema.NullOr(Schema.Number),
  sha256: Schema.NullOr(Schema.String),
  secret: Schema.Boolean,
  /** A secret's bytes, encrypted to recipientKey. */
  sealed: Schema.NullOr(Schema.String),
  /** The key a sent secret must be encrypted to. */
  recipientKey: Schema.NullOr(Schema.String),
});

const FileOfferTool = Tool.make("studio_file_offer", {
  ...shared,
  description:
    "Internal, between Persi machines: opens this machine's side of a studio_file_transfer. Agents never call this.",
  parameters: Schema.Struct({
    direction: Direction,
    entryKind: Schema.optional(Schema.Literals(["directory", "file"])),
    path: Schema.optional(Schema.String),
    recipientKey: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    sizeBytes: Schema.optional(Schema.Number),
    sha256: Schema.optional(Schema.String),
    secret: Schema.optional(Schema.Boolean),
    destinationPath: Schema.optional(Schema.String),
  }),
  success: FileOfferAnswer,
})
  .annotate(Tool.Title, "Open a file transfer")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

export const FileChunkAnswer = Schema.Struct({
  data: Schema.NullOr(Schema.String),
  last: Schema.Boolean,
  path: Schema.NullOr(Schema.String),
});

const FileChunkTool = Tool.make("studio_file_chunk", {
  ...shared,
  description:
    "Internal, between Persi machines: carries one piece of a studio_file_transfer. Agents never call this.",
  parameters: Schema.Struct({
    offerId: Schema.String,
    index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    data: Schema.optional(Schema.String),
    sealed: Schema.optional(Schema.String),
    abort: Schema.optional(Schema.Boolean),
  }),
  success: FileChunkAnswer,
})
  .annotate(Tool.Title, "Carry a piece of a file")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

const FileBulkTool = Tool.make("studio_file_bulk", {
  ...shared,
  description: "Internal fleet transfer control. Agents never call this.",
  parameters: BulkParameters,
  success: BulkResult,
})
  .annotate(Tool.Title, "Coordinate a transfer")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

export const FileTransferToolkit = Toolkit.make(
  FileTransferTool,
  FileOfferTool,
  FileChunkTool,
  FileBulkTool,
);
