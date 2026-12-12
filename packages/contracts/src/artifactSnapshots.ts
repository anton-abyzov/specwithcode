/**
 * Artifact snapshots (1747): a frozen, self-contained copy of one page or
 * sheet, kept by the server outside any thread, with a manifest and the
 * sha256 of its stored bytes.
 */
import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ProjectId, ThreadId } from "./baseSchemas.ts";

/** 128 random bits as lower-case hex: the folder name, so nothing else may pass. */
export const ARTIFACT_SNAPSHOT_ID_PATTERN = /^[0-9a-f]{32}$/;
export const ArtifactSnapshotId = Schema.String.check(
  Schema.isPattern(ARTIFACT_SNAPSHOT_ID_PATTERN),
).pipe(Schema.brand("ArtifactSnapshotId"));
export type ArtifactSnapshotId = typeof ArtifactSnapshotId.Type;

export const ArtifactSnapshotSha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

export const ARTIFACT_SNAPSHOT_MAX_TITLE_LENGTH = 200;
const SOURCE_PATH_MAX_LENGTH = 1024;

/** `page`: an HTML page; `sheet`: a sheet exported to a standalone page. */
export const ArtifactSnapshotKind = Schema.Literals(["page", "sheet"]);
export type ArtifactSnapshotKind = typeof ArtifactSnapshotKind.Type;

/** `own`: made on this machine; `received`: kept from someone else's share link. */
export const ArtifactSnapshotOrigin = Schema.Literals(["own", "received"]);
export type ArtifactSnapshotOrigin = typeof ArtifactSnapshotOrigin.Type;

export const ArtifactSnapshotManifest = Schema.Struct({
  version: Schema.Literal(1),
  id: ArtifactSnapshotId,
  kind: ArtifactSnapshotKind,
  title: Schema.String.check(Schema.isMaxLength(ARTIFACT_SNAPSHOT_MAX_TITLE_LENGTH)),
  /** Where it was made from. A received snapshot has none of these. */
  source: Schema.Struct({
    projectId: Schema.optional(ProjectId),
    threadId: Schema.optional(ThreadId),
    /** The project-relative file path, for a project file. */
    path: Schema.optional(Schema.String),
  }),
  byteSize: NonNegativeInt,
  sha256: ArtifactSnapshotSha256,
  createdAt: IsoDateTime,
  origin: ArtifactSnapshotOrigin,
  /** URLs the page still loads or links to; it renders without them. */
  networkReferences: NonNegativeInt,
  /** Occurrences of this machine's home folder path replaced by `~`. */
  homePathsReplaced: NonNegativeInt,
});
export type ArtifactSnapshotManifest = typeof ArtifactSnapshotManifest.Type;

/**
 * What a snapshot is made from:
 * - `html-render`: a page an agent showed with `html_render`, by its thread attachment.
 * - `project-file`: a project's `.html`, `.htm` or `.sheet.json` file, by its relative path.
 */
export const ArtifactSnapshotSource = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("html-render"),
    threadId: ThreadId,
    attachmentId: Schema.String.check(Schema.isMaxLength(256)),
  }),
  Schema.Struct({
    kind: Schema.Literal("project-file"),
    projectId: ProjectId,
    path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(SOURCE_PATH_MAX_LENGTH)),
  }),
]);
export type ArtifactSnapshotSource = typeof ArtifactSnapshotSource.Type;

export const ArtifactSnapshotCreateInput = Schema.Struct({
  source: ArtifactSnapshotSource,
  /** Shown in the gallery; the file name or "Page" when absent. */
  title: Schema.optional(
    Schema.String.check(Schema.isMaxLength(ARTIFACT_SNAPSHOT_MAX_TITLE_LENGTH)),
  ),
});
export type ArtifactSnapshotCreateInput = typeof ArtifactSnapshotCreateInput.Type;

export const ArtifactSnapshotListInput = Schema.Struct({});
export const ArtifactSnapshotList = Schema.Struct({
  snapshots: Schema.Array(ArtifactSnapshotManifest),
});
export type ArtifactSnapshotList = typeof ArtifactSnapshotList.Type;

export const ArtifactSnapshotIdInput = Schema.Struct({ id: ArtifactSnapshotId });
export type ArtifactSnapshotIdInput = typeof ArtifactSnapshotIdInput.Type;

export const ArtifactSnapshotDeleteResult = Schema.Struct({ id: ArtifactSnapshotId });

export const ArtifactSnapshotCopyToProjectInput = Schema.Struct({
  id: ArtifactSnapshotId,
  projectId: ProjectId,
});
export type ArtifactSnapshotCopyToProjectInput = typeof ArtifactSnapshotCopyToProjectInput.Type;

export const ArtifactSnapshotCopyToProjectResult = Schema.Struct({
  projectId: ProjectId,
  /** `.specweave/artifacts/<slug>.html`, or with a numeric suffix when that name was taken. */
  relativePath: Schema.String,
  title: Schema.String,
  origin: ArtifactSnapshotOrigin,
});
export type ArtifactSnapshotCopyToProjectResult = typeof ArtifactSnapshotCopyToProjectResult.Type;

export const ArtifactSnapshotErrorCode = Schema.Literals([
  "invalid",
  "not_found",
  "too_large",
  "quota",
  "outside_project",
  "protected",
  "integrity",
  "person_only",
  "failed",
]);
export type ArtifactSnapshotErrorCode = typeof ArtifactSnapshotErrorCode.Type;

export class ArtifactSnapshotError extends Schema.TaggedError<ArtifactSnapshotError>()(
  "ArtifactSnapshotError",
  {
    code: ArtifactSnapshotErrorCode,
    message: Schema.String,
  },
) {}

/** The most snapshots and stored bytes one machine keeps (AC-02). */
export const ARTIFACT_SNAPSHOT_LIMITS = {
  maxSnapshots: 200,
  maxTotalBytes: 2 * 1024 * 1024 * 1024,
  maxPageBytes: 25 * 1024 * 1024,
} as const;
