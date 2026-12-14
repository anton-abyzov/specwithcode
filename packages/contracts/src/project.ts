import { ProjectWorkspaceSettings, ProjectWorkspacePatch } from "./projectWorkspace.ts";
import { ProjectEnvironmentEntryRef, ProjectOrigin } from "./projectEnvironment.ts";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { RepositoryIdentity, ThreadEnvMode } from "./environment.ts";
import { ModelSelection } from "./modelSelection.ts";
import { SourceControlPublishFailureReason } from "./sourceControl.ts";
import {
  CommandId,
  EnvironmentId,
  FilesystemPathString,
  ForwardCompatibleUnion,
  isUnknownUnionMember,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
  type UnknownUnionMember,
} from "./baseSchemas.ts";
import { logicalProjectTitle, type LogicalProject } from "./logicalProject.ts";
import { decodeProjectFolderWire, encodeProjectFolderWire } from "./projectFolderWire.ts";

const PROJECT_SEARCH_ENTRIES_MAX_LIMIT = 200;
const PROJECT_SEARCH_CONTENTS_MAX_LIMIT = 500;
const PROJECT_WRITE_FILE_PATH_MAX_LENGTH = 512;
const PROJECT_READ_FILE_PATH_MAX_LENGTH = 512;

export const ProjectScriptIcon = Schema.Literals([
  "play",
  "test",
  "lint",
  "configure",
  "build",
  "debug",
]);
export type ProjectScriptIcon = typeof ProjectScriptIcon.Type;

export const ProjectScript = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  command: TrimmedNonEmptyString,
  icon: ProjectScriptIcon,
  runOnWorktreeCreate: Schema.Boolean,
  /** Start the agent while setup runs unless explicitly disabled. */
  async: Schema.optional(Schema.Boolean),
  previewUrl: Schema.optional(TrimmedNonEmptyString),
  autoOpenPreview: Schema.optional(Schema.Boolean),
});
export type ProjectScript = typeof ProjectScript.Type;

export const ProjectIconColor = Schema.Literals([
  "gray",
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
]);
export type ProjectIconColor = typeof ProjectIconColor.Type;

const ProjectLucideIconName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
);

const ProjectEmoji = TrimmedNonEmptyString.check(Schema.isMaxLength(32));

// Grapheme-count validation belongs to the server command boundary, not snapshot decoding.
export const ProjectMonogramText = TrimmedNonEmptyString.check(
  Schema.isMaxLength(32),
  Schema.isPattern(/^[\p{L}\p{N}][\p{L}\p{N}\p{M}\u200c\u200d]*$/u),
);

const ProjectLucideIcon = Schema.Struct({
  kind: Schema.Literal("lucide"),
  name: ProjectLucideIconName,
  color: ProjectIconColor,
});
const ProjectEmojiIcon = Schema.Struct({
  kind: Schema.Literal("emoji"),
  emoji: ProjectEmoji,
});
const ProjectMonogramIcon = Schema.Struct({
  kind: Schema.Literal("monogram"),
  text: ProjectMonogramText,
  color: ProjectIconColor,
});
/** A workspace-relative image a project may use as its favicon. */
export const ProjectFaviconPath = TrimmedNonEmptyString.check(
  Schema.isMaxLength(1024),
  Schema.isPattern(/\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/i),
);
export type ProjectFaviconPath = typeof ProjectFaviconPath.Type;

/** A project's chosen icon, as clients set it. */
export const ProjectIconOverride = Schema.Union([
  ProjectLucideIcon,
  ProjectEmojiIcon,
  ProjectMonogramIcon,
]);
export type ProjectIconOverride = typeof ProjectIconOverride.Type;

/** What the personal project kind is called in the product. */
export const PERSONAL_ASSISTANT_LABEL = "Personal assistant";
/** One line on what a personal assistant is, for hover text and empty states. */
export const PERSONAL_ASSISTANT_DESCRIPTION =
  "Your own agent with memory, routines and tools. No Git required.";
/** The name a new assistant starts with. It is a display name the owner can change. */
export const DEFAULT_PERSONAL_ASSISTANT_NAME = "Persi";

/** Read-only display alias for the former defaults. Stored titles keep their original values. */
export function personalAssistantDisplayName(title: string): string {
  return title === "Percy" || title === "Persy" ? DEFAULT_PERSONAL_ASSISTANT_NAME : title;
}

/** Show a project title with the display alias limited to personal projects. */
export function projectDisplayTitle(
  project: {
    readonly title: string;
    readonly workspaceSettings?:
      | {
          readonly kind?: string | undefined;
          readonly logicalProject?: Pick<LogicalProject, "title"> | null | undefined;
        }
      | null
      | undefined;
  },
  title = logicalProjectTitle(project),
): string {
  return project.workspaceSettings?.kind === "personal"
    ? personalAssistantDisplayName(title)
    : title;
}
/**
 * Default names earlier releases gave a new assistant. A personal project whose
 * title is still exactly one of these never had a name chosen for it, so it is
 * shown and renamed as the current default. Kept so stored data keeps matching.
 */
export const LEGACY_PERSONAL_ASSISTANT_NAMES: ReadonlyArray<string> = ["Aide"];
/** The icon a new assistant starts with, so it stands apart from code projects. */
export const PERSONAL_ASSISTANT_PROJECT_ICON: ProjectIconOverride = {
  kind: "lucide",
  name: "concierge-bell",
  color: "violet",
};

/**
 * Before v2, servers sent a monogram as a lucide icon carrying its text, so
 * older clients showed a folder. Icons stored then, and v2 servers released
 * before this change, still use that shape; it is read here, never written.
 */
const ProjectLucideIconWithLegacyMonogram = Schema.Struct({
  ...ProjectLucideIcon.fields,
  monogramText: Schema.optional(ProjectMonogramText),
  monogram: Schema.optional(ProjectMonogramText),
});
const projectIconMembers = [
  ProjectLucideIconWithLegacyMonogram,
  ProjectEmojiIcon,
  ProjectMonogramIcon,
] as const;
type ProjectIconMember = (typeof projectIconMembers)[number]["Type"];

const fromLegacyMonogram = (icon: ProjectIconMember): ProjectIconOverride => {
  if (icon.kind !== "lucide") return icon;
  const text = icon.monogramText ?? icon.monogram;
  return text === undefined
    ? { kind: "lucide", name: icon.name, color: icon.color }
    : { kind: "monogram", text, color: icon.color };
};

/** An icon the server stores; it reads legacy monograms and writes the plain shape. */
export const StoredProjectIcon = Schema.Union(projectIconMembers).pipe(
  Schema.decodeTo(
    Schema.toType(ProjectIconOverride),
    SchemaTransformation.transform<ProjectIconOverride, ProjectIconMember>({
      decode: fromLegacyMonogram,
      encode: (icon) => icon,
    }),
  ),
);

/**
 * An icon as clients receive it. A kind from a newer server decodes as no
 * override, so the client shows the project's default icon.
 */
export const ReceivedProjectIcon = ForwardCompatibleUnion(projectIconMembers, "kind").pipe(
  Schema.decodeTo(
    Schema.NullOr(Schema.toType(ProjectIconOverride)),
    SchemaTransformation.transform<
      ProjectIconOverride | null,
      ProjectIconMember | UnknownUnionMember<"kind">
    >({
      decode: (icon) => (isUnknownUnionMember(icon) ? null : fromLegacyMonogram(icon)),
      encode: (icon) => icon as ProjectIconMember,
    }),
  ),
);

const projectSharedFields = {
  id: ProjectId,
  title: TrimmedNonEmptyString,
  repositoryIdentity: Schema.optional(Schema.NullOr(RepositoryIdentity)),
  faviconPath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  projectIcon: Schema.optional(Schema.NullOr(ReceivedProjectIcon)),
  defaultModelSelection: Schema.NullOr(ModelSelection),
  defaultThreadEnvMode: Schema.optional(Schema.NullOr(ThreadEnvMode)),
  // Opt-in because background sync performs network I/O and may move the checkout.
  autoPull: Schema.optional(Schema.Boolean),
  workspaceSettings: Schema.optional(ProjectWorkspaceSettings),
  scripts: Schema.Array(ProjectScript),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  deletedAt: Schema.NullOr(IsoDateTime),
} as const;

/**
 * A project as clients and the server work with it. `workspaceRoot` is `null` when no
 * folder is attached; `managedWorkspaceRoot` is then the app-managed folder its threads
 * run in, when the server said where that is.
 */
export const ProjectStruct = Schema.Struct({
  ...projectSharedFields,
  workspaceRoot: Schema.NullOr(TrimmedNonEmptyString),
  managedWorkspaceRoot: Schema.optional(TrimmedNonEmptyString),
});

const ProjectWire = Schema.Struct({
  ...projectSharedFields,
  workspaceRoot: Schema.NullOr(TrimmedNonEmptyString),
  folderless: Schema.optional(Schema.Boolean),
});

/** Encodes a project with no folder in the form older clients read; see projectFolderWire. */
export const Project = ProjectWire.pipe(
  Schema.decodeTo(
    Schema.toType(ProjectStruct),
    SchemaTransformation.transform<typeof ProjectStruct.Type, typeof ProjectWire.Type>({
      decode: (wire) => decodeProjectFolderWire(wire),
      encode: (project) => encodeProjectFolderWire(project),
    }),
  ),
);
export type Project = typeof Project.Type;

export const ProjectSnapshot = Schema.Struct({
  projects: Schema.Array(Project),
  updatedAt: IsoDateTime,
});
export type ProjectSnapshot = typeof ProjectSnapshot.Type;

export const ProjectChange = Schema.Union([
  Schema.Struct({ type: Schema.Literal("project.upserted"), project: Project }),
  Schema.Struct({
    type: Schema.Literal("project.deleted"),
    projectId: ProjectId,
    deletedAt: IsoDateTime,
  }),
]);
export type ProjectChange = typeof ProjectChange.Type;

export const ProjectCreatePayload = Schema.Struct({
  kind: Schema.optional(Schema.Literals(["code", "personal"])),
  title: TrimmedNonEmptyString,
  /** The folder to attach; null makes a project with no folder. */
  workspaceRoot: Schema.NullOr(TrimmedNonEmptyString),
  createWorkspaceRootIfMissing: Schema.optional(Schema.Boolean),
  defaultModelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  scripts: Schema.optional(Schema.Array(ProjectScript)),
  /** "automated" for a project a check or agent makes for itself; see ProjectWorkspaceSettings. */
  origin: Schema.optional(ProjectOrigin),
});
export type ProjectCreatePayload = typeof ProjectCreatePayload.Type;

/**
 * What the agent tool studio_project_create takes beyond a plain create, as
 * the New project dialog does: the machine, the parent folder and GitHub.
 * All optional; a machine on an older Persi ignores them, so the
 * caller checks its `projectCreateOptions` feature first.
 */
export const ProjectCreateToolOptions = Schema.Struct({
  noFolder: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "true: a project with no folder, with just its title. Nothing is made on disk, no Git repository and no SpecWeave; its threads run in its own app folder and it keeps goal, instructions, memory and artifacts. Attach a folder later with studio_project_request change_folder. Not with workspaceRoot, parentPath, github or kind personal.",
    }),
  ),
  machine: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(80)).annotate({
      description:
        "The machine to create the project on: a fleet id or label from studio_machine_list, or 'local'. Omit for this machine. The project then lives on that machine only.",
    }),
  ),
  parentPath: Schema.optional(
    FilesystemPathString.annotate({
      description:
        "An existing folder on that machine (absolute, or ~ for its home) to make the project in, as <parentPath>/<slug>. Omitted: that machine's projects folder, such as ~/Projects. Not with workspaceRoot.",
    }),
  ),
  github: Schema.optional(
    Schema.Union([
      Schema.Boolean,
      Schema.Struct({
        account: TrimmedNonEmptyString.check(
          Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/),
        ).annotate({
          description:
            "The GitHub account or organization login to create the repository in, such as octo-org.",
        }),
      }),
    ]).annotate({
      description:
        "Publish a private GitHub repository after the first commit, with that machine's GitHub sign-in. A failed publish keeps the project; the result says why.",
    }),
  ),
});
export type ProjectCreateToolOptions = typeof ProjectCreateToolOptions.Type;

/** How publishing went: pushed, or only the remote added (no first commit to push). */
export const ProjectCreatePublished = Schema.Literals(["published", "remote_added"]);
export type ProjectCreatePublished = typeof ProjectCreatePublished.Type;

/** What studio_project_create reports beside the project itself. All optional. */
export const ProjectCreateToolResultFields = {
  commitError: Schema.optional(Schema.String),
  existing: Schema.optional(
    Schema.Boolean.annotate({
      description: "True when an existing project or folder was used as it is: nothing was made.",
    }),
  ),
  published: Schema.optional(ProjectCreatePublished),
  repository: Schema.optional(
    Schema.String.annotate({ description: "The GitHub repository, owner/name." }),
  ),
  publishFailure: Schema.optional(SourceControlPublishFailureReason),
  publishError: Schema.optional(
    Schema.String.annotate({ description: "Why publishing failed. The project exists anyway." }),
  ),
  machine: Schema.optional(
    Schema.Struct({ id: Schema.String, label: Schema.String, environmentId: EnvironmentId }),
  ),
  next: Schema.optional(
    Schema.String.annotate({ description: "How to start work in the project. Follow it." }),
  ),
} as const;

export const ProjectUpdatePayload = Schema.Struct({
  workspaceSettings: Schema.optional(ProjectWorkspacePatch),
  title: Schema.optional(TrimmedNonEmptyString),
  workspaceRoot: Schema.optional(TrimmedNonEmptyString),
  defaultModelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  autoPull: Schema.optional(Schema.Boolean),
  projectIcon: Schema.optional(Schema.NullOr(ProjectIconOverride)),
  faviconPath: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  defaultThreadEnvMode: Schema.optional(Schema.NullOr(ThreadEnvMode)),
  scripts: Schema.optional(Schema.Array(ProjectScript)),
});
export type ProjectUpdatePayload = typeof ProjectUpdatePayload.Type;

export const ProjectMutation = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("project.create"),
    commandId: CommandId,
    projectId: ProjectId,
    ...ProjectCreatePayload.fields,
  }),
  Schema.Struct({
    type: Schema.Literal("project.update"),
    commandId: CommandId,
    projectId: ProjectId,
    ...ProjectUpdatePayload.fields,
  }),
  Schema.Struct({
    type: Schema.Literal("project.delete"),
    commandId: CommandId,
    projectId: ProjectId,
    force: Schema.optional(Schema.Boolean),
    confirmationTitle: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("project.folder.change"),
    commandId: CommandId,
    projectId: ProjectId,
    workspaceRoot: TrimmedNonEmptyString,
    /** The user chose a folder whose repository differs from the current one. */
    confirmDifferentRepository: Schema.optional(Schema.Boolean),
    /** The user accepted that plan cards will read another SpecWeave planning root. */
    confirmPlanningImpact: Schema.optional(Schema.Boolean),
  }),
  /**
   * Detach the project's folder: the project keeps its threads, goal,
   * instructions and memory, and its threads run in its app folder. Nothing on
   * disk is deleted. Refused while threads run. Only servers with `folderlessProjects`.
   */
  Schema.Struct({
    type: Schema.Literal("project.folder.detach"),
    commandId: CommandId,
    projectId: ProjectId,
  }),
]);
export type ProjectMutation = typeof ProjectMutation.Type;

export const ProjectFolderCheckInput = Schema.Struct({
  projectId: ProjectId,
  workspaceRoot: TrimmedNonEmptyString,
  /**
   * Only existence, refusal and layout are needed for the current folder.
   * Move counts, blockers and remotes are not populated in this mode.
   * Older servers and checks of a different destination return the full preview.
   */
  healthOnly: Schema.optionalKey(Schema.Boolean),
});
export type ProjectFolderCheckInput = typeof ProjectFolderCheckInput.Type;

/**
 * Stop for the threads a folder check listed as running, each with the run it saw. The
 * server stops a thread that still blocks the change with that same run, the way its
 * Stop button would (the run is interrupted with its delegated tasks and the queue held;
 * a thread with only queued or background work gets `thread.stop`). A thread that
 * started another run since, or no longer blocks, is left alone, so a late or replayed
 * Stop never reaches newer work.
 */
export const ProjectFolderStopInput = Schema.Struct({
  commandId: CommandId,
  projectId: ProjectId,
  workspaceRoot: TrimmedNonEmptyString,
  threads: Schema.Array(
    Schema.Struct({
      id: ThreadId,
      runId: Schema.NullOr(RunId),
      /** The check's `latestExecutedRunId`; binds a Stop of queued or background work to it. */
      latestExecutedRunId: Schema.optional(Schema.NullOr(RunId)),
      /** The check's `teardownsThrough`: only those Stop teardowns are tried again. */
      teardownsThrough: Schema.optional(Schema.Number),
    }),
  ),
});
export type ProjectFolderStopInput = typeof ProjectFolderStopInput.Type;

export const ProjectFolderStopResult = Schema.Struct({
  stopped: Schema.Array(ThreadId),
  failed: Schema.Array(
    Schema.Struct({ id: ThreadId, title: Schema.String, message: Schema.String }),
  ),
});
export type ProjectFolderStopResult = typeof ProjectFolderStopResult.Type;

/** What changing a project's main folder to `targetRoot` would do, checked without changing it. */
export const ProjectFolderCheck = Schema.Struct({
  projectId: ProjectId,
  currentRoot: Schema.String,
  targetRoot: Schema.String,
  unchanged: Schema.Boolean,
  targetExists: Schema.Boolean,
  /**
   * The project has no folder yet, so this attaches one: `currentRoot` is its
   * internal app folder, never shown or offered as an undo. Absent from older servers.
   */
  attaching: Schema.optionalKey(Schema.Boolean),
  /** Canonical remote of each folder, or null when it has none. */
  currentRepository: Schema.NullOr(Schema.String),
  targetRepository: Schema.NullOr(Schema.String),
  /** Both folders report the same remote. Anything else needs the user's confirmation. */
  sameRepository: Schema.Boolean,
  /** Another project already uses the folder; it must move or be deleted first. */
  conflictingProject: Schema.NullOr(
    Schema.Struct({
      id: ProjectId,
      title: Schema.String,
      threadCount: NonNegativeInt,
      archived: Schema.Boolean,
    }),
  ),
  /** Threads with a queued, running or waiting turn, or a pending request. They must stop first. */
  activeThreads: Schema.Array(
    Schema.Struct({
      id: ThreadId,
      title: Schema.String,
      /** The run that keeps it busy, or null for queued or background work; absent from older servers. */
      runId: Schema.optional(Schema.NullOr(RunId)),
      /**
       * For a thread with no active run: its latest executed run (queued runs excluded, as
       * the orchestrator picks it for `thread.stop`), or null. Absent when it could not be
       * read, or from older servers.
       */
      latestExecutedRunId: Schema.optional(Schema.NullOr(RunId)),
      /**
       * The newest unconfirmed Stop teardown that held the thread when it was checked. A
       * folder Stop tries again only teardowns up to it, the ones the person saw, never
       * one work started since left. Absent when none held it, or from older servers.
       */
      teardownsThrough: Schema.optional(Schema.Number),
    }),
  ),
  /**
   * Threads that move with the folder and hold queued messages after a Stop. They do not
   * block the change; the messages run in the new folder when the thread resumes.
   * Omitted by servers that predate it.
   */
  heldThreads: Schema.optional(
    Schema.Array(
      Schema.Struct({ id: ThreadId, title: Schema.String, messageCount: NonNegativeInt }),
    ),
  ),
  threadCount: NonNegativeInt,
  /** Threads bound to a checkout inside the current folder, rebound to the same place in the new one. */
  reboundWorktreeCount: NonNegativeInt,
  /**
   * The current folder stays a checkout of another repository, as when a repository
   * project moves up to its umbrella. Its threads keep running there; new threads and
   * the coordinator use the new folder.
   */
  keptInPlaceCount: NonNegativeInt,
  /** The folder holds a SpecWeave workspace whose repositories can be imported afterwards. */
  specweaveWorkspace: Schema.Boolean,
  /**
   * What the target folder holds, found by a bounded walk of that folder only.
   * Optional: older servers do not send it.
   */
  layout: Schema.optional(
    Schema.Struct({
      kind: Schema.Literals(["single", "umbrella", "nested", "plain"]),
      rootIsRepository: Schema.Boolean,
      repositories: Schema.Array(Schema.String),
      repositoryCount: NonNegativeInt,
      truncated: Schema.Boolean,
      /** A checkout below is a clone of its own, which a worktree of the folder leaves out. Older servers omit it. */
      separateClones: Schema.optional(Schema.Boolean),
    }),
  ),
  /**
   * The SpecWeave planning root plan cards read before and after the change.
   * `changes` means the user must confirm (confirmPlanningImpact); manual
   * increment links in `brokenLinks` would show "not found" until the folder
   * changes back. Absent when neither folder has increments in reach.
   */
  planning: Schema.optional(
    Schema.Struct({
      currentRoot: Schema.NullOr(Schema.String),
      currentIncrements: NonNegativeInt,
      targetRoot: Schema.NullOr(Schema.String),
      targetIncrements: NonNegativeInt,
      brokenLinks: Schema.Array(Schema.String),
      changes: Schema.Boolean,
    }),
  ),
  /**
   * A reason the folder cannot be used at all, found by the check: it is a file,
   * a protected folder (home, filesystem root, credential folders), its Git
   * identity could not be read, or the project's approved folders clash with it.
   * Optional: older servers do not send it.
   */
  refusal: Schema.optional(
    Schema.Struct({
      reason: Schema.Literals([
        "folder_not_directory",
        "folder_protected",
        "repository_unreadable",
        "environment_invalid",
      ]),
      detail: Schema.String,
    }),
  ),
  /**
   * Other projects whose folders sit inside the new folder or contain it,
   * including deleted ones. They keep their own folders and threads; a deleted
   * project's threads, memory and routines are not brought back by this change.
   * Optional: older servers do not send it.
   */
  nestedProjects: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: ProjectId,
        title: Schema.String,
        workspaceRoot: Schema.String,
        /** "same": a deleted project used exactly this folder. */
        relation: Schema.Literals(["inside", "contains", "same"]),
        deleted: Schema.Boolean,
        /** Archived: hidden from the sidebar, so easy to forget. Older servers omit it. */
        archived: Schema.optional(Schema.Boolean),
      }),
    ),
  ),
  /**
   * The new folder exists and holds nothing (Finder's .DS_Store aside). Changing
   * the folder moves no files, so the project's code stays in the current one.
   * Optional: older servers do not send it.
   */
  targetEmpty: Schema.optional(Schema.Boolean),
});
export type ProjectFolderCheck = typeof ProjectFolderCheck.Type;

export class ProjectFolderCheckError extends Schema.TaggedError<ProjectFolderCheckError>()(
  "ProjectFolderCheckError",
  { message: Schema.String },
) {}

export const ProjectWorktreesInput = Schema.Struct({
  projectId: ProjectId,
  /**
   * For "Delete all threads": leave out the folders of the coordinator and its
   * subagent threads, which stay. Ignored once the project is deleted.
   */
  threadsOnly: Schema.optional(Schema.Boolean),
});
export type ProjectWorktreesInput = typeof ProjectWorktreesInput.Type;

/**
 * What removing one of a project's worktrees would do. `local_changes` folders
 * hold uncommitted, untracked or ignored files that removal discards; `in_use`
 * and `not_removable` folders are always kept.
 */
export const ProjectWorktreeStatus = Schema.Literals([
  "removable",
  "local_changes",
  "in_use",
  "not_removable",
]);
export type ProjectWorktreeStatus = typeof ProjectWorktreeStatus.Type;

export const ProjectWorktree = Schema.Struct({
  path: Schema.String,
  branch: Schema.NullOr(Schema.String),
  threadCount: NonNegativeInt,
  /** Null when the size could not be measured in time. */
  sizeBytes: Schema.NullOr(NonNegativeInt),
  /** Commits on HEAD that no remote has. The branch keeps them after removal. */
  localCommits: Schema.NullOr(NonNegativeInt),
  status: ProjectWorktreeStatus,
  /** Why the folder is kept, or what removing it discards. */
  detail: Schema.NullOr(Schema.String),
});
export type ProjectWorktree = typeof ProjectWorktree.Type;

/** The existing worktrees that a project's threads, live or deleted, recorded. */
export const ProjectWorktrees = Schema.Struct({
  projectId: ProjectId,
  worktrees: Schema.Array(ProjectWorktree),
});
export type ProjectWorktrees = typeof ProjectWorktrees.Type;

/**
 * Remove worktrees of a deleted project, or of a live project's deleted
 * threads. Only paths its threads recorded are touched, and a path a live
 * thread still records is kept; `discardLocalChanges` names the ones the person agreed to lose
 * uncommitted files in. Branches are always kept.
 */
export const ProjectWorktreesRemoveInput = Schema.Struct({
  projectId: ProjectId,
  paths: Schema.Array(TrimmedNonEmptyString),
  discardLocalChanges: Schema.Array(TrimmedNonEmptyString),
  threadsOnly: Schema.optional(Schema.Boolean),
});
export type ProjectWorktreesRemoveInput = typeof ProjectWorktreesRemoveInput.Type;

export const ProjectWorktreesRemoval = Schema.Struct({
  projectId: ProjectId,
  removed: Schema.Array(Schema.String),
  kept: Schema.Array(Schema.Struct({ path: Schema.String, reason: Schema.String })),
});
export type ProjectWorktreesRemoval = typeof ProjectWorktreesRemoval.Type;

/**
 * Delete every thread of a live project except its coordinator. Project memory,
 * plan, routines, connections and files stay; the person types the title.
 */
export const ProjectThreadsDeleteInput = Schema.Struct({
  projectId: ProjectId,
  commandId: CommandId,
  confirmationTitle: Schema.String,
  /** List the threads it would delete without deleting; the title is not checked. */
  dryRun: Schema.optionalKey(Schema.Boolean),
});
export type ProjectThreadsDeleteInput = typeof ProjectThreadsDeleteInput.Type;

export const ProjectThreadsDeletion = Schema.Struct({
  projectId: ProjectId,
  deletedThreadIds: Schema.Array(ThreadId),
});
export type ProjectThreadsDeletion = typeof ProjectThreadsDeletion.Type;

export class ProjectThreadsDeleteError extends Schema.TaggedError<ProjectThreadsDeleteError>()(
  "ProjectThreadsDeleteError",
  { message: Schema.String },
) {}

export class ProjectWorktreesError extends Schema.TaggedError<ProjectWorktreesError>()(
  "ProjectWorktreesError",
  { message: Schema.String },
) {}

export class ProjectMutationError extends Schema.TaggedError<ProjectMutationError>()(
  "ProjectMutationError",
  {
    commandId: CommandId,
    message: Schema.String,
    /** The folder or repository entry that failed a save. Older servers omit it. */
    entry: Schema.optional(ProjectEnvironmentEntryRef),
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export const ProjectEntryKind = Schema.Literals(["file", "directory"]);
export type ProjectEntryKind = typeof ProjectEntryKind.Type;

export const ProjectSearchEntriesInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  // An empty query is a bounded browse: the index returns frecency-ordered
  // entries, which the file picker uses for its initial results.
  query: TrimmedString.check(Schema.isMaxLength(256)),
  limit: PositiveInt.check(Schema.isLessThanOrEqualTo(PROJECT_SEARCH_ENTRIES_MAX_LIMIT)),
  kind: Schema.optional(ProjectEntryKind),
  imageOnly: Schema.optional(Schema.Boolean),
});
export type ProjectSearchEntriesInput = typeof ProjectSearchEntriesInput.Type;

export const ProjectEntry = Schema.Struct({
  path: TrimmedNonEmptyString,
  kind: ProjectEntryKind,
  ignored: Schema.optional(Schema.Boolean),
  // Only a single-directory listing (directoryPath) stats its children; indexed results omit both.
  byteLength: Schema.optional(NonNegativeInt),
  modifiedAt: Schema.optional(Schema.String),
});
export type ProjectEntry = typeof ProjectEntry.Type;

export const ProjectSearchEntriesResult = Schema.Struct({
  entries: Schema.Array(ProjectEntry),
  truncated: Schema.Boolean,
});
export type ProjectSearchEntriesResult = typeof ProjectSearchEntriesResult.Type;

export const ProjectSearchContentsInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  // Whitespace is significant in content queries (" foo", regex trailing
  // spaces), so the query is deliberately not trimmed on the wire.
  query: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  limit: PositiveInt.check(Schema.isLessThanOrEqualTo(PROJECT_SEARCH_CONTENTS_MAX_LIMIT)),
  caseSensitive: Schema.Boolean,
  wholeWord: Schema.Boolean,
  useRegex: Schema.Boolean,
});
export type ProjectSearchContentsInput = typeof ProjectSearchContentsInput.Type;

export const ProjectContentMatchRange = Schema.Struct({
  start: NonNegativeInt,
  end: NonNegativeInt,
});
export type ProjectContentMatchRange = typeof ProjectContentMatchRange.Type;

export const ProjectContentMatch = Schema.Struct({
  path: TrimmedNonEmptyString,
  lineNumber: PositiveInt,
  lineContent: Schema.String,
  matchRanges: Schema.Array(ProjectContentMatchRange),
});
export type ProjectContentMatch = typeof ProjectContentMatch.Type;

export const ProjectSearchContentsResult = Schema.Struct({
  matches: Schema.Array(ProjectContentMatch),
  truncated: Schema.Boolean,
  regexFallbackError: Schema.optional(Schema.String),
});
export type ProjectSearchContentsResult = typeof ProjectSearchContentsResult.Type;

export const ProjectListEntriesInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  // Present for immediate filesystem children, including ignored entries; empty means root.
  // Omitted preserves the indexed recursive listing used by older clients.
  directoryPath: Schema.optional(TrimmedString),
  // With directoryPath: also report each child's size and modified time.
  details: Schema.optional(Schema.Boolean),
});
export type ProjectListEntriesInput = typeof ProjectListEntriesInput.Type;

export const ProjectListEntriesResult = Schema.Struct({
  entries: Schema.Array(ProjectEntry),
  truncated: Schema.Boolean,
});
export type ProjectListEntriesResult = typeof ProjectListEntriesResult.Type;

export const ProjectEntriesFailure = Schema.Literals([
  "workspace_root_not_found",
  "workspace_root_create_failed",
  "workspace_root_stat_failed",
  "workspace_root_not_directory",
  "search_index_create_failed",
  "search_index_scan_timed_out",
  "search_index_search_failed",
  "directory_list_failed",
]);
export type ProjectEntriesFailure = typeof ProjectEntriesFailure.Type;

type ProjectEntriesFailureContext = {
  readonly failure: ProjectEntriesFailure;
  readonly normalizedCwd?: string;
  readonly timeout?: string;
  readonly detail?: string;
  readonly cause?: unknown;
};

function decodedProjectErrorMessage(props: object): string | undefined {
  if (!("message" in props)) return undefined;
  return typeof props.message === "string" ? props.message : undefined;
}

export class ProjectSearchEntriesError extends Schema.TaggedError<ProjectSearchEntriesError>()(
  "ProjectSearchEntriesError",
  {
    cwd: Schema.optional(TrimmedNonEmptyString),
    queryLength: Schema.optional(NonNegativeInt),
    limit: Schema.optional(PositiveInt),
    failure: Schema.optional(ProjectEntriesFailure),
    normalizedCwd: Schema.optional(TrimmedNonEmptyString),
    timeout: Schema.optional(TrimmedNonEmptyString),
    detail: Schema.optional(TrimmedNonEmptyString),
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  // The structured fields are optional on the wire so newer peers can decode legacy message-only
  // failures. New application code must provide them through this constructor.
  // @effect-diagnostics-next-line overriddenSchemaConstructor:off
  constructor(
    props: ProjectEntriesFailureContext & {
      readonly cwd: string;
      readonly queryLength: number;
      readonly limit: number;
    },
  ) {
    super({
      ...props,
      message:
        decodedProjectErrorMessage(props) ??
        `Failed to search workspace entries in '${props.cwd}'.`,
    } as any);
  }
}

export class ProjectSearchContentsError extends Schema.TaggedError<ProjectSearchContentsError>()(
  "ProjectSearchContentsError",
  {
    cwd: Schema.optional(TrimmedNonEmptyString),
    queryLength: Schema.optional(NonNegativeInt),
    limit: Schema.optional(PositiveInt),
    failure: Schema.optional(ProjectEntriesFailure),
    normalizedCwd: Schema.optional(TrimmedNonEmptyString),
    timeout: Schema.optional(TrimmedNonEmptyString),
    detail: Schema.optional(TrimmedNonEmptyString),
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  // @effect-diagnostics-next-line overriddenSchemaConstructor:off
  constructor(
    props: ProjectEntriesFailureContext & {
      readonly cwd: string;
      readonly queryLength: number;
      readonly limit: number;
    },
  ) {
    super({
      ...props,
      message:
        decodedProjectErrorMessage(props) ??
        `Failed to search workspace contents in '${props.cwd}'.`,
    } as any);
  }
}

export class ProjectListEntriesError extends Schema.TaggedError<ProjectListEntriesError>()(
  "ProjectListEntriesError",
  {
    cwd: Schema.optional(TrimmedNonEmptyString),
    failure: Schema.optional(ProjectEntriesFailure),
    normalizedCwd: Schema.optional(TrimmedNonEmptyString),
    timeout: Schema.optional(TrimmedNonEmptyString),
    detail: Schema.optional(TrimmedNonEmptyString),
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  // @effect-diagnostics-next-line overriddenSchemaConstructor:off
  constructor(props: ProjectEntriesFailureContext & { readonly cwd: string }) {
    super({
      ...props,
      message:
        decodedProjectErrorMessage(props) ?? `Failed to list workspace entries in '${props.cwd}'.`,
    } as any);
  }
}

/** The longest host path a resolve request may carry. */
const PROJECT_RESOLVE_PATH_MAX_LENGTH = 4096;

/** An absolute path on the server's machine whose owning project is wanted (1728). */
export const ProjectResolvePathInput = Schema.Struct({
  path: TrimmedNonEmptyString.check(Schema.isMaxLength(PROJECT_RESOLVE_PATH_MAX_LENGTH)),
});
export type ProjectResolvePathInput = typeof ProjectResolvePathInput.Type;

export const ProjectPathRootKind = Schema.Literals(["folder", "managed", "additional", "worktree"]);
export type ProjectPathRootKind = typeof ProjectPathRootKind.Type;

/** One project that holds the path, through the folder of it that holds the path most closely. */
export const ProjectPathMatch = Schema.Struct({
  projectId: ProjectId,
  rootKind: ProjectPathRootKind,
  /** The folder to pass back as `cwd` when reading or saving the file. */
  rootPath: TrimmedNonEmptyString,
  /** The path inside `rootPath`, with forward slashes; empty for the folder itself. */
  relativePath: Schema.String,
  /** The thread whose worktree `rootPath` is. */
  threadId: Schema.optional(ThreadId),
});
export type ProjectPathMatch = typeof ProjectPathMatch.Type;

export const ProjectResolvePathResult = Schema.Struct({
  /** The owner first; empty when no project on this machine holds the path. */
  matches: Schema.Array(ProjectPathMatch),
});
export type ProjectResolvePathResult = typeof ProjectResolvePathResult.Type;

export const ProjectResolvePathFailure = Schema.Literals(["protected", "not_absolute", "failed"]);
export type ProjectResolvePathFailure = typeof ProjectResolvePathFailure.Type;

export class ProjectResolvePathError extends Schema.TaggedError<ProjectResolvePathError>()(
  "ProjectResolvePathError",
  {
    failure: ProjectResolvePathFailure,
    message: TrimmedNonEmptyString,
  },
) {}

/** A file open in a viewer, named as its read named it (1728). */
export const ProjectWatchFileInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  relativePath: TrimmedNonEmptyString.check(Schema.isMaxLength(PROJECT_READ_FILE_PATH_MAX_LENGTH)),
});
export type ProjectWatchFileInput = typeof ProjectWatchFileInput.Type;

/** The file was written by something else; the viewer reads it again. */
export const ProjectFileChange = Schema.Struct({
  /** Counts the changes seen by this watch, from 1. */
  sequence: PositiveInt,
});
export type ProjectFileChange = typeof ProjectFileChange.Type;

export const ProjectWatchFileFailure = Schema.Literals([
  "invalid",
  "protected",
  "not_read",
  "too_many",
  "missing",
]);
export type ProjectWatchFileFailure = typeof ProjectWatchFileFailure.Type;

export class ProjectWatchFileError extends Schema.TaggedError<ProjectWatchFileError>()(
  "ProjectWatchFileError",
  {
    failure: ProjectWatchFileFailure,
    message: TrimmedNonEmptyString,
  },
) {}

/**
 * A board no project owns, opened from Finder (1728 D-03): read and saved only
 * by the grant the desktop app's own process got for it, never by a path.
 */
export const LOOSE_FILE_GRANT_PATH = "/api/loose-files/grant";
/** The longest grant id worth looking up; a real one is 43 characters. */
const LOOSE_FILE_GRANT_ID_MAX_LENGTH = 128;
/** What every refused grant use answers, whatever the reason: it says nothing about the id. */
export const LOOSE_FILE_REFUSAL =
  "This file is no longer open for editing here. Open it again from Finder.";

export const LooseFileGrantId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(LOOSE_FILE_GRANT_ID_MAX_LENGTH),
);

/** The longest path the desktop process may post to `LOOSE_FILE_GRANT_PATH`, as JSON `{ path }`. */
export const LOOSE_FILE_GRANT_MAX_PATH_LENGTH = PROJECT_RESOLVE_PATH_MAX_LENGTH;

/** A file a live project owns gets no grant: it opens in its project. */
export const LooseFileGrantResponse = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("granted"), grantId: LooseFileGrantId }),
  Schema.Struct({ kind: Schema.Literal("owned") }),
]);
export type LooseFileGrantResponse = typeof LooseFileGrantResponse.Type;

export const ProjectReadLooseFileInput = Schema.Struct({ grantId: LooseFileGrantId });
export type ProjectReadLooseFileInput = typeof ProjectReadLooseFileInput.Type;

export const ProjectReadLooseFileResult = Schema.Struct({
  contents: Schema.String,
  byteLength: NonNegativeInt,
  /** The file's real path, which the viewer names when it asks to follow changes. */
  path: TrimmedNonEmptyString,
});
export type ProjectReadLooseFileResult = typeof ProjectReadLooseFileResult.Type;

export const ProjectWriteLooseFileInput = Schema.Struct({
  grantId: LooseFileGrantId,
  contents: Schema.String,
  /** The revision the edit builds on; a loose save only ever replaces the file that is there. */
  expectedRevision: TrimmedNonEmptyString,
});
export type ProjectWriteLooseFileInput = typeof ProjectWriteLooseFileInput.Type;

export const ProjectWriteLooseFileResult = Schema.Struct({});
export type ProjectWriteLooseFileResult = typeof ProjectWriteLooseFileResult.Type;

/**
 * `refused` is the one answer for any grant that is not this window's to use;
 * `changed` means the file is no longer the one granted (replaced by a link, a
 * second name, moved); `invalid` is a save that is not a board within limits.
 */
export const ProjectLooseFileFailure = Schema.Literals([
  "refused",
  "conflict",
  "changed",
  "invalid",
  "failed",
]);
export type ProjectLooseFileFailure = typeof ProjectLooseFileFailure.Type;

export class ProjectLooseFileError extends Schema.TaggedError<ProjectLooseFileError>()(
  "ProjectLooseFileError",
  {
    failure: ProjectLooseFileFailure,
    message: TrimmedNonEmptyString,
  },
) {}

export const ProjectReadFileInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  // Workspace-relative, or an absolute host path for a file outside the
  // workspace. Only workspace-relative paths can be written back.
  relativePath: TrimmedNonEmptyString.check(Schema.isMaxLength(PROJECT_READ_FILE_PATH_MAX_LENGTH)),
  // Reads only the start of the file, for a preview. An older server ignores it.
  maxBytes: Schema.optional(PositiveInt),
});
export type ProjectReadFileInput = typeof ProjectReadFileInput.Type;

export const ProjectReadFileResult = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
  contents: Schema.String,
  byteLength: NonNegativeInt,
  truncated: Schema.Boolean,
});
export type ProjectReadFileResult = typeof ProjectReadFileResult.Type;

export const ProjectFileFailure = Schema.Literals([
  "workspace_path_outside_root",
  "resolved_path_outside_root",
  "path_not_file",
  "binary_file",
  "operation_failed",
]);
export type ProjectFileFailure = typeof ProjectFileFailure.Type;

export const ProjectFileOperation = Schema.Literals([
  "realpath-workspace-root",
  "realpath-target",
  "open",
  "stat",
  "read",
  "close",
  "make-directory",
  "write-file",
]);
export type ProjectFileOperation = typeof ProjectFileOperation.Type;

/**
 * Why an `operation_failed` file request failed, when the server knows: `protected`
 * is a credential or app state file the server never reads or writes for a client.
 * A separate field, so older clients that do not know it still decode the error.
 */
export const ProjectFileFailureReason = Schema.Literals(["protected"]);
export type ProjectFileFailureReason = typeof ProjectFileFailureReason.Type;

type ProjectFileFailureContext = {
  readonly cwd: string;
  readonly relativePath: string;
  readonly failure: ProjectFileFailure;
  readonly resolvedPath?: string;
  readonly resolvedWorkspaceRoot?: string;
  readonly operation?: ProjectFileOperation;
  readonly operationPath?: string;
  readonly reason?: ProjectFileFailureReason;
  readonly cause?: unknown;
};

export class ProjectReadFileError extends Schema.TaggedError<ProjectReadFileError>()(
  "ProjectReadFileError",
  {
    cwd: Schema.optional(TrimmedNonEmptyString),
    relativePath: Schema.optional(TrimmedNonEmptyString),
    failure: Schema.optional(ProjectFileFailure),
    resolvedPath: Schema.optional(TrimmedNonEmptyString),
    resolvedWorkspaceRoot: Schema.optional(TrimmedNonEmptyString),
    operation: Schema.optional(ProjectFileOperation),
    operationPath: Schema.optional(TrimmedNonEmptyString),
    reason: Schema.optional(ProjectFileFailureReason),
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  // @effect-diagnostics-next-line overriddenSchemaConstructor:off
  constructor(props: ProjectFileFailureContext) {
    super({
      ...props,
      message:
        decodedProjectErrorMessage(props) ??
        (props.reason === "protected"
          ? `Workspace file '${props.relativePath}' is a protected credential or app state file and cannot be read here.`
          : readFileFailureMessage(props)),
    } as any);
  }
}

/** A host path a read named outright, which no workspace qualifies. */
const isAbsoluteReadPath = (path: string) => path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);

/** Whether a failure's cause chain is a path that is not there (`ENOENT`, `ENOTDIR`). */
function isMissingPathCause(cause: unknown): boolean {
  let current = cause;
  for (let depth = 0; depth < 3 && typeof current === "object" && current !== null; depth++) {
    const code = (current as { readonly code?: unknown }).code;
    if (code === "ENOENT" || code === "ENOTDIR") return true;
    current = (current as { readonly cause?: unknown }).cause;
  }
  return false;
}

function readFileFailureMessage(props: ProjectFileFailureContext): string {
  const absolute = isAbsoluteReadPath(props.relativePath);
  if (props.failure === "operation_failed" && isMissingPathCause(props.cause)) {
    return absolute
      ? `File not found: '${props.relativePath}'.`
      : `File not found: '${props.relativePath}' in '${props.cwd}'.`;
  }
  if (props.failure === "binary_file") {
    return `'${props.relativePath}' is not a text file, so it has no text preview.`;
  }
  return absolute
    ? `Failed to read file '${props.relativePath}'.`
    : `Failed to read workspace file '${props.relativePath}' in '${props.cwd}'.`;
}

export const ProjectWriteFileInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  relativePath: TrimmedNonEmptyString.check(Schema.isMaxLength(PROJECT_WRITE_FILE_PATH_MAX_LENGTH)),
  contents: Schema.String,
  /** Optional compare-and-set revision for `.sheet.json`, `.excalidraw` and `.form.json` writes. */
  expectedRevision: Schema.optional(TrimmedNonEmptyString),
});
export type ProjectWriteFileInput = typeof ProjectWriteFileInput.Type;

export const ProjectWriteFileResult = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
});
export type ProjectWriteFileResult = typeof ProjectWriteFileResult.Type;

/** The environment's Scratch project, created on first request. */
export const ProjectEnsureScratchResult = Schema.Struct({
  projectId: ProjectId,
});
export type ProjectEnsureScratchResult = typeof ProjectEnsureScratchResult.Type;

/**
 * A project started from just a name, in a new folder the server makes, or in
 * the chosen folder itself when that is already a project.
 */
export const ProjectCreateNewInput = Schema.Struct({
  /** Existing parent on the destination machine, spelled exactly; omitted by legacy clients. */
  parentPath: Schema.optional(FilesystemPathString),
  kind: Schema.optional(Schema.Literals(["code", "personal"])),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  /**
   * Set the new code project up with `specweave init` before its first
   * commit. Off unless the person ticks "Use SpecWeave"; ignored for personal
   * projects and for a folder that already was a project.
   */
  specweave: Schema.optional(Schema.Boolean),
  /**
   * With `specweave`: only in a folder the create makes or an empty one it
   * takes, decided under the create's lock. A folder that turns out to hold
   * files is used as it is, with no Git and no SpecWeave (1396 AC-22).
   */
  specweaveOnlyIfNew: Schema.optional(Schema.Boolean),
  /**
   * Make the first feature guide's sample project (1398 AC-01) instead: a new
   * Git repository named "First feature" (numbered when taken) holding one
   * page, a `node --test` test and a README, with SpecWeave off whatever
   * `specweave` says, and its own automatic review off. While this machine
   * has a sample whose guide has not ended, that one is returned with
   * `existing: true`. Send only to servers with `firstFeatureSample`.
   */
  sample: Schema.optional(Schema.Literal("first-feature")),
  /**
   * Make a project with no folder: nothing is made on disk, no Git and no
   * SpecWeave; its threads run in its app-managed folder until a folder is
   * attached. With `parentPath`, `specweave: true`, `sample` or kind
   * `personal` the create is refused. Send only to servers with
   * `folderlessProjects`.
   */
  noFolder: Schema.optional(Schema.Boolean),
});
export type ProjectCreateNewInput = typeof ProjectCreateNewInput.Type;

/**
 * Why `projects.createNew` failed, carried on its dispatch error so a client
 * can say it in its own words and name the machine. Absent from older servers,
 * whose message stays the fallback.
 */
export const ProjectCreateFailureReason = Schema.Literals([
  /** The chosen parent folder does not exist. */
  "parent_missing",
  /** The server's account may not write in the parent folder. */
  "permission_denied",
  /** Git is not installed (or not on PATH) on the machine. */
  "git_missing",
  /** `git init` ran and failed; `detail` holds git's own message. */
  "git_init_failed",
  /** Every numbered folder name for the project was taken. */
  "name_exhausted",
  /** The parent is one of the folders Persi never makes folders in. */
  "refused",
]);
export type ProjectCreateFailureReason = typeof ProjectCreateFailureReason.Type;

export const ProjectCreateFailure = Schema.Struct({
  reason: ProjectCreateFailureReason,
  /** The folder the failure is about: the parent, or the project folder. */
  folder: Schema.optionalKey(FilesystemPathString),
  /** The tool's own words, such as git's error line. */
  detail: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ProjectCreateFailure = typeof ProjectCreateFailure.Type;

export const ProjectCreateNewResult = Schema.Struct({
  projectId: ProjectId,
  /** Null for a project made with `noFolder`. */
  workspaceRoot: Schema.NullOr(FilesystemPathString),
  /** Why the first commit failed. The project and its files exist either way. */
  commitError: Schema.optionalKey(TrimmedNonEmptyString),
  /** The chosen folder was already a project and was used as-is. */
  existing: Schema.optionalKey(Schema.Boolean),
  /** Why `specweave init` did not run or failed. The project exists either way. */
  specweaveError: Schema.optionalKey(TrimmedNonEmptyString),
  /** `specweaveError` is that the machine has no Node.js. Absent from older servers. */
  specweaveNeedsNode: Schema.optionalKey(Schema.Boolean),
  /** SpecWeave was set up in an existing folder that had none. Absent from older servers. */
  specweaveAdded: Schema.optionalKey(Schema.Boolean),
  /**
   * With `sample`: why the sample's own automatic review could not be turned
   * off, so a review may start by itself beside the one the guide asks for.
   * The project exists either way.
   */
  sampleAutoReviewError: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ProjectCreateNewResult = typeof ProjectCreateNewResult.Type;

export class ProjectWriteFileError extends Schema.TaggedError<ProjectWriteFileError>()(
  "ProjectWriteFileError",
  {
    cwd: Schema.optional(TrimmedNonEmptyString),
    relativePath: Schema.optional(TrimmedNonEmptyString),
    failure: Schema.optional(ProjectFileFailure),
    resolvedPath: Schema.optional(TrimmedNonEmptyString),
    resolvedWorkspaceRoot: Schema.optional(TrimmedNonEmptyString),
    operation: Schema.optional(ProjectFileOperation),
    operationPath: Schema.optional(TrimmedNonEmptyString),
    reason: Schema.optional(ProjectFileFailureReason),
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  // @effect-diagnostics-next-line overriddenSchemaConstructor:off
  constructor(props: ProjectFileFailureContext) {
    super({
      ...props,
      message:
        decodedProjectErrorMessage(props) ??
        (props.reason === "protected"
          ? `Workspace file '${props.relativePath}' is a protected credential or app state file and cannot be written here.`
          : props.failure === "binary_file"
            ? `Workspace file '${props.relativePath}' is binary or not UTF-8 text, so it is not overwritten.`
            : `Failed to write workspace file '${props.relativePath}' in '${props.cwd}'.`),
    } as any);
  }
}
