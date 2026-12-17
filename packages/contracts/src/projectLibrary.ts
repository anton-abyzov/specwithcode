import * as Schema from "effect/Schema";
import { NonNegativeInt, ProjectId, ThreadId } from "./baseSchemas.ts";

/**
 * A project's Library: the artifacts a SpecWeave project hub registers
 * (`.specweave/project/hub.json`) and the folders where SpecWeave keeps
 * shared output. The hub file belongs to the SpecWeave CLI; Studio reads it
 * and appends to it under the same lock and revision rules.
 */
export const PROJECT_HUB_PATH = ".specweave/project/hub.json";

/** Shared SpecWeave output folders, in the order the Library lists them. */
export const PROJECT_LIBRARY_FOLDERS = [
  { path: ".specweave/reports", label: "Reports" },
  { path: ".specweave/increments", label: "Increments" },
  { path: ".specweave/docs", label: "Docs" },
  { path: ".specweave/memory", label: "Memory" },
] as const;

export const ProjectLibraryArtifactKind = Schema.Literals(["file", "link"]);
export type ProjectLibraryArtifactKind = typeof ProjectLibraryArtifactKind.Type;

export const ProjectLibraryArtifact = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  location: Schema.String,
  kind: ProjectLibraryArtifactKind,
  intentId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  /** File artifacts only: what the file is now. Absent when the file is gone. */
  byteLength: Schema.optional(NonNegativeInt),
  modifiedAt: Schema.optional(Schema.String),
  missing: Schema.Boolean,
});
export type ProjectLibraryArtifact = typeof ProjectLibraryArtifact.Type;

export const ProjectLibraryFolder = Schema.Struct({
  path: Schema.String,
  label: Schema.String,
  modifiedAt: Schema.optional(Schema.String),
});
export type ProjectLibraryFolder = typeof ProjectLibraryFolder.Type;

/**
 * A file threads wrote into SpecWeave's shared output: `.specweave/reports/`
 * and each increment's `reports/` folder. These are the project's artifacts
 * nobody had to register: saved reports, screenshots, pages, evidence.
 */
export const ProjectLibraryOutput = Schema.Struct({
  /** Project-relative, with `/` separators. */
  path: Schema.String,
  byteLength: NonNegativeInt,
  modifiedAt: Schema.String,
  /** The increment folder it sits in (`1145-hand-off-the-coordinator`), if any. */
  increment: Schema.NullOr(Schema.String),
});
export type ProjectLibraryOutput = typeof ProjectLibraryOutput.Type;

/**
 * An output file in this project's folder that only another project's threads
 * worked on: its increment has claims from that project and none from this one.
 */
export const ProjectLibraryOtherOutput = Schema.Struct({
  ...ProjectLibraryOutput.fields,
  project: Schema.Struct({ projectId: ProjectId, title: Schema.String }),
});
export type ProjectLibraryOtherOutput = typeof ProjectLibraryOtherOutput.Type;

/**
 * A page one of the project's threads published with `html_render`, whose file
 * this machine still has. One per thread and title: the newest version.
 */
export const ProjectLibraryReport = Schema.Struct({
  threadId: Schema.String,
  attachmentId: Schema.String,
  title: Schema.String,
  publishedAt: Schema.String,
});
export type ProjectLibraryReport = typeof ProjectLibraryReport.Type;

/** The newest reports a snapshot lists. */
export const PROJECT_LIBRARY_REPORT_LIMIT = 200;

/** The newest output files a snapshot lists; older ones stay in their folders. */
export const PROJECT_LIBRARY_OUTPUT_LIMIT = 120;

export const ProjectLibrarySnapshot = Schema.Struct({
  workspaceRoot: Schema.String,
  /** The workspace has a `.specweave/config.json`, so artifacts can be added. */
  specweave: Schema.Boolean,
  hub: Schema.NullOr(
    Schema.Struct({
      name: Schema.String,
      revision: NonNegativeInt,
      updatedAt: Schema.NullOr(Schema.String),
    }),
  ),
  /** Why the hub could not be read, when it exists but is unreadable. */
  hubProblem: Schema.NullOr(Schema.String),
  artifacts: Schema.Array(ProjectLibraryArtifact),
  folders: Schema.Array(ProjectLibraryFolder),
  /** Newest first. Older servers omit it. */
  outputs: Schema.optional(Schema.Array(ProjectLibraryOutput)),
  /**
   * Output files of other projects, newest first, never repeated in `outputs`.
   * Kept apart so a client that does not know them lists this project's only.
   */
  otherOutputs: Schema.optional(Schema.Array(ProjectLibraryOtherOutput)),
  /** The scan for boards, sheets and forms in the project's folders stopped at a limit. */
  outputsTruncated: Schema.optional(Schema.Boolean),
  /** Pages the project's threads published, newest first. Older servers omit it. */
  reports: Schema.optional(Schema.Array(ProjectLibraryReport)),
});
export type ProjectLibrarySnapshot = typeof ProjectLibrarySnapshot.Type;

export const ProjectLibraryReadInput = Schema.Struct({ projectId: ProjectId });
export type ProjectLibraryReadInput = typeof ProjectLibraryReadInput.Type;

export const ProjectLibraryAddArtifactInput = Schema.Struct({
  projectId: ProjectId,
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(180)),
  /** A project-relative file path or an HTTPS URL, as the SpecWeave CLI accepts. */
  location: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
  /** The hub revision the person saw; 0 when there is no hub yet. */
  expectedRevision: NonNegativeInt,
});
export type ProjectLibraryAddArtifactInput = typeof ProjectLibraryAddArtifactInput.Type;

/** A thread's long report, saved as markdown in the project. */
export const ProjectThreadReport = Schema.Struct({
  /** Matches `reportKey(threadId, text)`, so a card finds its own saved copy. */
  key: Schema.String,
  /** Project-relative path of the markdown file. */
  path: Schema.String,
  savedAt: Schema.String,
});
export type ProjectThreadReport = typeof ProjectThreadReport.Type;

export const ProjectThreadReportsSnapshot = Schema.Struct({
  workspaceRoot: Schema.String,
  /** The project has a `.specweave` folder, so reports can be saved in it. */
  specweave: Schema.Boolean,
  /** The SpecWeave increment the thread works on, when one could be matched. */
  increment: Schema.NullOr(Schema.Struct({ id: Schema.String, path: Schema.String })),
  /** Folder new reports of this thread are saved to; null when there is none. */
  folder: Schema.NullOr(Schema.String),
  reports: Schema.Array(ProjectThreadReport),
});
export type ProjectThreadReportsSnapshot = typeof ProjectThreadReportsSnapshot.Type;

export const ProjectThreadReportsInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
});
export type ProjectThreadReportsInput = typeof ProjectThreadReportsInput.Type;

export const ProjectThreadReportSaveInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512 * 1024)),
});
export type ProjectThreadReportSaveInput = typeof ProjectThreadReportSaveInput.Type;

export class ProjectLibraryError extends Schema.TaggedError<ProjectLibraryError>()(
  "ProjectLibraryError",
  {
    projectId: ProjectId,
    code: Schema.Literals([
      "not_found",
      "not_specweave",
      "invalid",
      "conflict",
      "operation_failed",
    ]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}
