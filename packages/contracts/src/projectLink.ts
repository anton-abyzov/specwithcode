import * as Schema from "effect/Schema";
import { EnvironmentId, IsoDateTime, NonNegativeInt, ProjectId, ThreadId } from "./baseSchemas.ts";
import {
  LogicalProject,
  LogicalProjectMember,
  ProjectCoordinatorBinding,
} from "./logicalProject.ts";
import { MACHINE_HANDOFF_MAX_BYTES } from "./machineHandoff.ts";
import { ProjectFaviconPath, ReceivedProjectIcon } from "./project.ts";
import {
  PROJECT_GOAL_MAX_LENGTH,
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  PROJECT_MEMORY_FILE_BYTES,
  ProjectMemoryName,
} from "./projectWorkspace.ts";

/**
 * Linking makes two existing copies of one project, on two machines, one shared
 * project without moving files or the coordinator. The client drives both machines
 * like a handoff: prepare on the kept copy, preview and accept on the joining copy,
 * commit on the kept copy. Every step is idempotent for one operation id.
 */
export const PROJECT_LINK_MAX_BYTES = MACHINE_HANDOFF_MAX_BYTES;
export const ProjectLinkOperationId = Schema.String.check(
  Schema.isPattern(/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),
);
const bounded = (max: number) => Schema.String.check(Schema.isMaxLength(max));

/** One repository inside a project folder: where it sits and which origin it tracks. */
export const RepositoryFingerprintEntry = Schema.Struct({
  /** Forward-slash path relative to the folder; "" is the folder itself. */
  path: bounded(1024),
  /** Canonical origin (`github.com/team/repo`); null without a usable origin. */
  originKey: Schema.NullOr(bounded(512)),
  /** Linked worktrees of this repository found in the folder; never counted as repositories. */
  worktrees: NonNegativeInt,
  /**
   * The commit a repository without a usable origin has checked out. A copy of a
   * local-only repository is recognised by it, since it has no origin to compare.
   */
  head: Schema.optional(Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/))),
});
export type RepositoryFingerprintEntry = typeof RepositoryFingerprintEntry.Type;

/** What a folder holds, so copies of one project on two machines can be recognised. */
export const RepositoryFingerprint = Schema.Struct({
  /** A repository at the root, or a plain folder that only holds repositories. */
  root: Schema.Literals(["repository", "folder"]),
  repositories: Schema.Array(RepositoryFingerprintEntry).check(Schema.isMaxLength(1024)),
  /** Directory links seen and skipped; they are never followed. */
  skippedLinks: NonNegativeInt,
  /** The scan stopped at its size limit; the list may be incomplete. */
  truncated: Schema.Boolean,
});
export type RepositoryFingerprint = typeof RepositoryFingerprint.Type;

export const ProjectFingerprintInput = Schema.Struct({
  /** A registered project, or a folder that is not one yet (Add folder). */
  projectId: Schema.optional(ProjectId),
  workspaceRoot: Schema.optional(bounded(4096)),
});
export type ProjectFingerprintInput = typeof ProjectFingerprintInput.Type;
export const ProjectFingerprintResult = Schema.Struct({
  workspaceRoot: bounded(4096),
  fingerprint: RepositoryFingerprint,
});
export type ProjectFingerprintResult = typeof ProjectFingerprintResult.Type;

export interface FingerprintComparison {
  /**
   * Both have a root repository with one origin (or, without one, the same checked-out
   * commit), or both are plain folders sharing one.
   */
  readonly rootMatches: boolean;
  /** 0 to 1: how much of the two folders' repositories agree; ranks candidates. */
  readonly score: number;
  readonly shared: number;
  /** In the other folder, not in this one: offered as "Clone from origin". */
  readonly missingHere: ReadonlyArray<RepositoryFingerprintEntry>;
  readonly extraHere: ReadonlyArray<RepositoryFingerprintEntry>;
}

const rootEntry = (fingerprint: RepositoryFingerprint) =>
  fingerprint.root === "repository"
    ? fingerprint.repositories.find((entry) => entry.path === "")
    : undefined;
const repositoryKey = (entry: RepositoryFingerprintEntry) =>
  entry.originKey ?? `path:${entry.path}`;

/**
 * Compares two folders. Resemblance only ranks and suggests; it never links.
 * A folder holding a subset of the other's repositories still matches at the root.
 */
export function compareFingerprints(
  here: RepositoryFingerprint,
  there: RepositoryFingerprint,
): FingerprintComparison {
  const nested = (fingerprint: RepositoryFingerprint) =>
    fingerprint.repositories.filter((entry) => entry !== rootEntry(fingerprint));
  const hereKeys = new Map(nested(here).map((entry) => [repositoryKey(entry), entry]));
  const thereKeys = new Map(nested(there).map((entry) => [repositoryKey(entry), entry]));
  const shared = [...hereKeys.keys()].filter((key) => thereKeys.has(key));
  const samePath = shared.filter((key) => hereKeys.get(key)!.path === thereKeys.get(key)!.path);
  const hereRoot = rootEntry(here);
  const thereRoot = rootEntry(there);
  const rootMatches =
    hereRoot !== undefined || thereRoot !== undefined
      ? hereRoot?.originKey != null
        ? hereRoot.originKey === thereRoot?.originKey
        : hereRoot !== undefined &&
          thereRoot?.originKey === null &&
          hereRoot.head !== undefined &&
          hereRoot.head === thereRoot.head
      : samePath.length > 0;
  const union = new Set([...hereKeys.keys(), ...thereKeys.keys()]).size;
  const overlap = union === 0 ? (rootMatches ? 1 : 0) : shared.length / union;
  const placed = shared.length === 0 ? 0 : samePath.length / shared.length;
  return {
    rootMatches,
    score: rootMatches ? 0.6 + 0.3 * overlap + 0.1 * placed : 0.5 * overlap + 0.1 * placed,
    shared: shared.length + (rootMatches && hereRoot ? 1 : 0),
    missingHere: [...thereKeys].filter(([key]) => !hereKeys.has(key)).map(([, entry]) => entry),
    extraHere: [...hereKeys].filter(([key]) => !thereKeys.has(key)).map(([, entry]) => entry),
  };
}

export const ProjectLinkNote = Schema.Struct({
  name: ProjectMemoryName,
  revision: NonNegativeInt,
  content: bounded(PROJECT_MEMORY_FILE_BYTES),
  /** The hash memory merges compare, from servers that send it (a link preview). */
  contentSha256: Schema.optional(bounded(64)),
});
export type ProjectLinkNote = typeof ProjectLinkNote.Type;

/** Most routines a link preview names; a copy with more lists the first ones. */
export const PROJECT_LINK_ROUTINES_MAX = 200;
/** A routine this copy's coordinator owns, as the link review names it. */
export const ProjectLinkRoutine = Schema.Struct({
  id: bounded(256),
  title: bounded(1000),
  /**
   * A webhook routine: its URL is this machine's, so a link never moves it.
   * Absent from servers before 1472, which list no webhook routines.
   */
  webhook: Schema.optional(Schema.Boolean),
});
export type ProjectLinkRoutine = typeof ProjectLinkRoutine.Type;

/**
 * What the person chose for one of the joining copy's routines (1472). `move`
 * hands it to the kept machine through the runner move; `leave-off` turns it
 * off here. Keeping it where it is sends nothing.
 */
export const ProjectLinkRoutineChoice = Schema.Literals(["move", "leave-off"]);
export type ProjectLinkRoutineChoice = typeof ProjectLinkRoutineChoice.Type;

/** Sent to the joining copy once the kept copy committed the link. */
export const ProjectLinkMoveRoutineInput = Schema.Struct({
  projectId: ProjectId,
  /** The kept copy's machine: a member of this copy's linked project. */
  target: EnvironmentId,
  routineId: bounded(256),
  choice: ProjectLinkRoutineChoice,
});
export type ProjectLinkMoveRoutineInput = typeof ProjectLinkMoveRoutineInput.Type;

/** Most setup notes one moved routine lists. */
export const PROJECT_LINK_ROUTINE_SETUP_MAX = 12;

export const ProjectLinkMoveRoutineResult = Schema.Struct({
  routineId: bounded(256),
  /**
   * `moved`: it runs on the kept machine now and is off here. `left-off`: off
   * here, as chosen. `stays`: it was not moved and keeps running here (a
   * webhook routine). `failed`: it did not move and is paused here.
   */
  outcome: Schema.Literals(["moved", "left-off", "stays", "failed"]),
  detail: bounded(500),
  /** What may need setting up on the kept machine, read from the routine's own brief. */
  setup: Schema.Array(bounded(500)).check(Schema.isMaxLength(PROJECT_LINK_ROUTINE_SETUP_MAX)),
});
export type ProjectLinkMoveRoutineResult = typeof ProjectLinkMoveRoutineResult.Type;

/**
 * A joining copy's version of a note the person chose not to keep. The kept copy
 * records it as an earlier version of its own note, so the first memory merge
 * replaces it on the joining copy instead of treating the two as concurrent edits.
 */
export const ProjectLinkSupersededNote = Schema.Struct({
  name: ProjectMemoryName,
  contentSha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  /**
   * The kept copy's version the person reviewed. A kept note edited since then
   * was never weighed against the joining one, so nothing is recorded for it.
   */
  keptSha256: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))),
});
export type ProjectLinkSupersededNote = typeof ProjectLinkSupersededNote.Type;

/** Why this copy cannot take a role; the UI names the fix. */
export const ProjectLinkRefusal = Schema.Literals([
  "already_shared",
  "not_coordinator",
  "handoff_in_progress",
  "paused",
  "archived",
  "not_code_project",
  "coordinator_busy",
]);
export type ProjectLinkRefusal = typeof ProjectLinkRefusal.Type;

/** What a member keeps of its coordinator's notes, goal and instructions, read-only. */
export const ProjectCoordinatorReplica = Schema.Struct({
  from: LogicalProjectMember,
  logicalProjectId: bounded(512),
  /** `ProjectLinkDigest.digest` of the coordinator when it was copied. */
  digest: bounded(128),
  /**
   * The coordinator's epoch when a server copied it (server-driven sync); a
   * copy from a lower epoch never replaces one from a higher. Absent on
   * copies the app wrote.
   */
  fromEpoch: Schema.optional(NonNegativeInt),
  replicatedAt: IsoDateTime,
  goal: bounded(PROJECT_GOAL_MAX_LENGTH),
  instructions: bounded(PROJECT_INSTRUCTIONS_MAX_LENGTH),
  notes: Schema.Array(ProjectLinkNote).check(Schema.isMaxLength(4096)),
  notesTruncated: Schema.Boolean,
  /**
   * Which routines the standby last copied from the coordinator's lease
   * loop (`coordinatorRoutinesDigest`). Absent when none were sent.
   */
  routinesDigest: Schema.optional(bounded(128)),
  /**
   * Set when the coordinator pushed this copy itself (automatic takeover)
   * rather than the owner's app. `instructionsChangedAt` is when the goal or
   * instructions first differed from the last copy the app wrote; null when
   * they match it or the app never wrote one.
   */
  peer: Schema.optional(
    Schema.Struct({
      receivedAt: IsoDateTime,
      clientGoalDigest: Schema.NullOr(bounded(128)),
      instructionsChangedAt: Schema.NullOr(IsoDateTime),
    }),
  ),
});
export type ProjectCoordinatorReplica = typeof ProjectCoordinatorReplica.Type;

/** A coordinator turn the previous owner ran after a member took over. */
export const ProjectDisconnectedTurn = Schema.Struct({
  threadId: ThreadId,
  runId: bounded(256),
  requestedAt: IsoDateTime,
  /** The start of the request, when it is still on this machine. */
  request: Schema.NullOr(bounded(400)),
});
export type ProjectDisconnectedTurn = typeof ProjectDisconnectedTurn.Type;

export const ProjectLinkPreviewInput = Schema.Struct({ projectId: ProjectId });
export type ProjectLinkPreviewInput = typeof ProjectLinkPreviewInput.Type;
/** One copy as linking sees it. Reading it changes nothing. */
export const ProjectLinkPreview = Schema.Struct({
  member: LogicalProjectMember,
  title: bounded(1000),
  workspaceRoot: bounded(4096),
  logicalProject: Schema.NullOr(LogicalProject),
  coordinatorBinding: Schema.NullOr(ProjectCoordinatorBinding),
  fingerprint: RepositoryFingerprint,
  goal: bounded(PROJECT_GOAL_MAX_LENGTH),
  instructions: bounded(PROJECT_INSTRUCTIONS_MAX_LENGTH),
  notes: Schema.Array(ProjectLinkNote).check(Schema.isMaxLength(4096)),
  /** The notes exceed what one link request carries; merge them by hand. */
  notesTruncated: Schema.Boolean,
  lastCoordinatorActivityAt: Schema.NullOr(IsoDateTime),
  /** Null when this copy may keep its coordinator, otherwise why not. */
  keepRefusal: Schema.NullOr(ProjectLinkRefusal),
  /** Null when this copy may join another as a member, otherwise why not. */
  joinRefusal: Schema.NullOr(ProjectLinkRefusal),
  /** This machine keeps its coordinator when it joins. Absent before equal coordinators. */
  equalCoordinators: Schema.optional(Schema.Literal(true)),
  /**
   * This copy has no folder (1647): `workspaceRoot` is a placeholder and `fingerprint`
   * is empty. It links only with another copy with no folder.
   */
  folderless: Schema.optional(Schema.Literal(true)),
  /** A member's read-only copy of its coordinator's notes, goal and instructions. */
  replica: Schema.optional(Schema.NullOr(ProjectCoordinatorReplica)),
  /** After a takeover: coordinator turns this copy ran while it was unreachable. */
  ranWhileDisconnected: Schema.optional(Schema.Array(ProjectDisconnectedTurn)),
  /**
   * The routines this copy's coordinator owns, for the link review's choice of
   * where each runs (1472). Absent from servers that do not report them.
   */
  routines: Schema.optional(
    Schema.Array(ProjectLinkRoutine).check(Schema.isMaxLength(PROJECT_LINK_ROUTINES_MAX)),
  ),
});
export type ProjectLinkPreview = typeof ProjectLinkPreview.Type;

/**
 * The icon the kept copy saved, for a joining copy that has none of its own. A kind
 * from a newer machine decodes as no icon, so it can never fail the link.
 */
export const ProjectLinkSharedIcon = Schema.Struct({
  projectIcon: Schema.NullOr(ReceivedProjectIcon),
  faviconPath: Schema.NullOr(ProjectFaviconPath),
});
export type ProjectLinkSharedIcon = typeof ProjectLinkSharedIcon.Type;

/** The kept copy's goal and instructions, which a joining copy with none takes (1647). */
export const ProjectLinkKeptContent = Schema.Struct({
  goal: bounded(PROJECT_GOAL_MAX_LENGTH),
  instructions: bounded(PROJECT_INSTRUCTIONS_MAX_LENGTH),
});
export type ProjectLinkKeptContent = typeof ProjectLinkKeptContent.Type;

/** Kept machine: make sure the kept copy has a shared identity (adopting one if needed). */
export const ProjectLinkPrepareInput = Schema.Struct({
  operationId: ProjectLinkOperationId,
  projectId: ProjectId,
  joining: LogicalProjectMember,
  /**
   * The caller checked that the joining machine keeps its coordinator when it accepts
   * (`equalCoordinators`). Without it the kept copy refuses with `needs_update` and writes
   * nothing: a caller from before equal coordinators never sends it.
   */
  equalCoordinators: Schema.optional(Schema.Literal(true)),
  /**
   * The caller checked that the joining machine links copies with no folder
   * (`optionalProjectFolder`, 1647). A kept copy with no folder refuses without it
   * (`needs_update`) and writes nothing.
   */
  optionalProjectFolder: Schema.optional(Schema.Literal(true)),
});
export type ProjectLinkPrepareInput = typeof ProjectLinkPrepareInput.Type;
export const ProjectLinkPrepareResult = Schema.Struct({
  operationId: ProjectLinkOperationId,
  kept: LogicalProjectMember,
  logicalProject: LogicalProject,
  coordinatorBinding: ProjectCoordinatorBinding,
  fingerprint: RepositoryFingerprint,
  /** This step gave the kept copy its first shared identity. */
  adopted: Schema.Boolean,
  sharedIcon: Schema.optionalKey(ProjectLinkSharedIcon),
  /** The kept copy has no folder; its fingerprint is empty (1647). */
  folderless: Schema.optional(Schema.Literal(true)),
  /** The kept copy's goal and instructions, for a joining copy with no folder (1647). */
  keptContent: Schema.optional(ProjectLinkKeptContent),
});
export type ProjectLinkPrepareResult = typeof ProjectLinkPrepareResult.Type;

/** Joining machine: adopt the kept identity and relinquish this copy's coordinator. */
export const ProjectLinkAcceptInput = Schema.Struct({
  operationId: ProjectLinkOperationId,
  projectId: ProjectId,
  kept: LogicalProjectMember,
  logicalProject: LogicalProject,
  coordinatorBinding: ProjectCoordinatorBinding,
  keptFingerprint: RepositoryFingerprint,
  sharedIcon: Schema.optionalKey(ProjectLinkSharedIcon),
  /**
   * The kept machine runs equal coordinators too, by the caller's check. Without it the
   * joining copy refuses with `needs_update` and writes nothing.
   */
  equalCoordinators: Schema.optional(Schema.Literal(true)),
  /**
   * The kept copy has no folder (1647). A joining copy with no folder needs it; a
   * folder-backed one refuses it (`repository_mismatch`).
   */
  keptFolderless: Schema.optional(Schema.Literal(true)),
  /** The kept copy's goal and instructions, taken when the joining copy has none. */
  keptContent: Schema.optional(ProjectLinkKeptContent),
});
export type ProjectLinkAcceptInput = typeof ProjectLinkAcceptInput.Type;
export const ProjectLinkAcceptResult = Schema.Struct({
  operationId: ProjectLinkOperationId,
  member: LogicalProjectMember,
  logicalProject: LogicalProject,
  coordinatorBinding: ProjectCoordinatorBinding,
  replayed: Schema.Boolean,
});
export type ProjectLinkAcceptResult = typeof ProjectLinkAcceptResult.Type;

/**
 * A note to write into the kept copy. `expectedRevision` null: it must not exist yet.
 * `createOnly`: a kept-both copy; it never replaces a note that holds other text.
 */
export const ProjectLinkNoteWrite = Schema.Struct({
  name: ProjectMemoryName,
  content: bounded(PROJECT_MEMORY_FILE_BYTES),
  expectedRevision: Schema.NullOr(NonNegativeInt),
  createOnly: Schema.optionalKey(Schema.Literal(true)),
});
export type ProjectLinkNoteWrite = typeof ProjectLinkNoteWrite.Type;
const NoteWrites = Schema.Array(ProjectLinkNoteWrite).check(Schema.isMaxLength(4096));

/** Kept machine: list the joined member and write the notes the user chose. */
export const ProjectLinkCommitInput = Schema.Struct({
  operationId: ProjectLinkOperationId,
  projectId: ProjectId,
  joining: LogicalProjectMember,
  notes: NoteWrites,
  /** The joining copy's versions the person chose not to keep; older servers ignore it. */
  superseded: Schema.optional(
    Schema.Array(ProjectLinkSupersededNote).check(Schema.isMaxLength(4096)),
  ),
});
export type ProjectLinkCommitInput = typeof ProjectLinkCommitInput.Type;
export const ProjectLinkCommitResult = Schema.Struct({
  operationId: ProjectLinkOperationId,
  logicalProject: LogicalProject,
  notesWritten: NonNegativeInt,
  replayed: Schema.Boolean,
});
export type ProjectLinkCommitResult = typeof ProjectLinkCommitResult.Type;

/**
 * `member`: this copy leaves the shared project with a fresh identity and its own
 * active coordinator, keeping `notes` copied from the kept copy. `coordinator`: the
 * kept copy stops listing `member`. Either side works while the other is offline.
 */
export const ProjectUnlinkInput = Schema.Union([
  Schema.Struct({
    side: Schema.Literal("member"),
    operationId: ProjectLinkOperationId,
    projectId: ProjectId,
    notes: NoteWrites,
    changeAnyway: Schema.optional(Schema.Boolean),
    /** It runs a coordinator beside main (`startCoordinator`) and leaves with it. */
    leaveCoordinator: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    side: Schema.Literal("coordinator"),
    operationId: ProjectLinkOperationId,
    projectId: ProjectId,
    member: LogicalProjectMember,
    changeAnyway: Schema.optional(Schema.Boolean),
  }),
]);
export type ProjectUnlinkInput = typeof ProjectUnlinkInput.Type;
export const ProjectUnlinkResult = Schema.Struct({
  operationId: ProjectLinkOperationId,
  logicalProject: LogicalProject,
  coordinatorBinding: ProjectCoordinatorBinding,
  notesWritten: NonNegativeInt,
  replayed: Schema.Boolean,
});
export type ProjectUnlinkResult = typeof ProjectUnlinkResult.Type;

export const ProjectLinkDigestInput = Schema.Struct({ projectId: ProjectId });
export type ProjectLinkDigestInput = typeof ProjectLinkDigestInput.Type;
/**
 * Cheap to poll: whether a coordinator's notes, goal and instructions changed,
 * and which version of them a member holds.
 */
export const ProjectLinkDigest = Schema.Struct({
  /** Of this copy's own notes, goal and instructions. */
  digest: bounded(128),
  /** The replica this copy holds of its coordinator, without its content. */
  replica: Schema.NullOr(
    Schema.Struct({
      from: LogicalProjectMember,
      digest: bounded(128),
      fromEpoch: Schema.optional(NonNegativeInt),
      replicatedAt: IsoDateTime,
      routinesDigest: Schema.optional(bounded(128)),
    }),
  ),
});
export type ProjectLinkDigest = typeof ProjectLinkDigest.Type;

/** Member machine: keep this copy of the coordinator's notes, goal and instructions. */
export const ProjectLinkReplicateInput = Schema.Struct({
  projectId: ProjectId,
  replica: ProjectCoordinatorReplica,
});
export type ProjectLinkReplicateInput = typeof ProjectLinkReplicateInput.Type;
export const ProjectLinkReplicateResult = Schema.Struct({
  replicatedAt: IsoDateTime,
  /** The same version was already held. */
  replayed: Schema.Boolean,
});
export type ProjectLinkReplicateResult = typeof ProjectLinkReplicateResult.Type;

/**
 * Member machine: adopt the coordinator's member list, so machines linked
 * after this copy joined are members here too. `from` and `fromEpoch` are the
 * coordinator copy as the app read it; the machine checks them like a
 * replica's, and never drops itself or the copy it gave way to.
 */
export const ProjectLinkSyncMembersInput = Schema.Struct({
  projectId: ProjectId,
  logicalProjectId: bounded(512),
  from: LogicalProjectMember,
  fromEpoch: NonNegativeInt,
  members: LogicalProject.fields.members,
});
export type ProjectLinkSyncMembersInput = typeof ProjectLinkSyncMembersInput.Type;
export const ProjectLinkSyncMembersResult = Schema.Struct({
  /** The list was already held. */
  replayed: Schema.Boolean,
  changed: Schema.Boolean,
});
export type ProjectLinkSyncMembersResult = typeof ProjectLinkSyncMembersResult.Type;

/**
 * Member machine, while the coordinator's machine is unreachable: make this copy
 * the coordinator at the next epoch, with the old one as predecessor, starting
 * from the replica of its notes, goal and instructions.
 */
export const ProjectTakeoverInput = Schema.Struct({
  operationId: ProjectLinkOperationId,
  projectId: ProjectId,
  /** The highest epoch any copy is known at; the new one is above it. */
  knownEpoch: Schema.optional(NonNegativeInt),
  /**
   * The coordinator being replaced, as the app last saw it. Defaults to the one
   * this copy joined; it must be a listed member, so it can give way on return.
   */
  predecessor: Schema.optional(LogicalProjectMember),
});
export type ProjectTakeoverInput = typeof ProjectTakeoverInput.Type;

/**
 * What claiming a takeover's epoch on one other member's machine came to.
 * `claimed`: that machine now takes steering for the project only from the new
 * coordinator. `refused`: it answered, or this machine's access to it did, and
 * no claim stands there. `unreachable`: no answer, or this machine has no link
 * to it. Each machine is asked once per takeover call; calling the takeover
 * again with the same operation id asks again.
 */
export const ProjectTakeoverEpochClaim = Schema.Struct({
  /** The member's machine. */
  machine: EnvironmentId,
  /** That machine's name on this one; absent when this machine has no link to it. */
  label: Schema.optional(bounded(256)),
  outcome: Schema.Literals(["claimed", "refused", "unreachable"]),
  /** Why the claim does not stand, in the server's words. */
  detail: Schema.optional(bounded(500)),
});
export type ProjectTakeoverEpochClaim = typeof ProjectTakeoverEpochClaim.Type;

export const ProjectTakeoverResult = Schema.Struct({
  operationId: ProjectLinkOperationId,
  logicalProject: LogicalProject,
  coordinatorBinding: ProjectCoordinatorBinding,
  /** Replica notes written into this copy. */
  notesWritten: NonNegativeInt,
  /** When the replica this copy started from was taken; null without one. */
  replicaFrom: Schema.NullOr(IsoDateTime),
  replayed: Schema.Boolean,
  /**
   * After a person's takeover: one entry per other member machine, saying
   * whether it took the new epoch. Only machines this copy lists as members
   * are asked. Absent from older servers, and when a copy only starts its own
   * coordinator.
   */
  epochClaims: Schema.optional(
    Schema.Array(ProjectTakeoverEpochClaim).check(Schema.isMaxLength(256)),
  ),
});
export type ProjectTakeoverResult = typeof ProjectTakeoverResult.Type;

/**
 * Member machine: run this copy's own coordinator next to the others, at the
 * next epoch. Nothing is replaced, so no other copy gives way.
 */
export const ProjectStartCoordinatorInput = Schema.Struct({
  operationId: ProjectLinkOperationId,
  projectId: ProjectId,
  /** The highest epoch any copy is known at; the new binding is above it. */
  knownEpoch: Schema.optional(NonNegativeInt),
});
export type ProjectStartCoordinatorInput = typeof ProjectStartCoordinatorInput.Type;
export const ProjectStartCoordinatorResult = ProjectTakeoverResult;
export type ProjectStartCoordinatorResult = typeof ProjectStartCoordinatorResult.Type;

/**
 * Previous coordinator's machine, once reachable again: give way to the member
 * that took over. It becomes a member that runs workers.
 */
export const ProjectSupersedeInput = Schema.Struct({
  projectId: ProjectId,
  logicalProjectId: bounded(512),
  successor: LogicalProjectMember,
  /** The successor's active binding; its predecessor must be this copy. */
  coordinatorBinding: ProjectCoordinatorBinding,
  /** Go ahead when the standby this copy leases to does not answer its release. */
  changeAnyway: Schema.optional(Schema.Boolean),
});
export type ProjectSupersedeInput = typeof ProjectSupersedeInput.Type;
export const ProjectSupersedeResult = Schema.Struct({
  coordinatorBinding: ProjectCoordinatorBinding,
  /** Coordinator turns this copy ran after the takeover, to review. */
  ranWhileDisconnected: Schema.Array(ProjectDisconnectedTurn).check(Schema.isMaxLength(200)),
  replayed: Schema.Boolean,
});
export type ProjectSupersedeResult = typeof ProjectSupersedeResult.Type;

export class ProjectLinkError extends Schema.TaggedError<ProjectLinkError>()("ProjectLinkError", {
  code: Schema.Literals([
    "not_found",
    "invalid",
    "same_machine",
    "already_shared",
    "not_coordinator",
    "handoff_in_progress",
    "paused",
    "archived",
    "not_code_project",
    "coordinator_busy",
    "repository_mismatch",
    "notes_changed",
    "too_large",
    "conflict",
    "not_linked",
    "storage_failed",
    "not_member",
    "superseded_conflict",
    "standby_unreachable",
    "needs_update",
  ]),
  /** Names what differs, such as the two root repositories. */
  detail: Schema.optional(bounded(1000)),
}) {
  override get message(): string {
    const messages: Record<ProjectLinkError["code"], string> = {
      not_found: "The project is no longer on this machine. Reload and choose it again.",
      invalid: "The link request is invalid. Reload both projects and try again.",
      same_machine: "Both copies are on this machine. Link copies on two different machines.",
      already_shared:
        "This copy is already shared with other machines. Unlink it there first, then link again.",
      not_coordinator:
        "This copy does not hold the active coordinator. Keep the coordinator of the copy that does.",
      handoff_in_progress:
        "A coordinator handoff is in progress for this project. Finish or retry the handoff first.",
      paused: "This project is paused. Resume it, then link again.",
      archived: "This project is archived. Restore it, then link again.",
      not_code_project: "Only code projects can be linked across machines.",
      coordinator_busy:
        "The coordinator of the joining copy is working. Let it finish or stop it, then link.",
      repository_mismatch:
        "The two folders hold different repositories at the root. Link only copies of the same project.",
      notes_changed: "Memory notes changed since the preview. Review the preview again.",
      too_large: "The memory notes are too large to merge in one link. Merge some by hand first.",
      conflict: "The project changed while linking. Review the preview again and retry.",
      not_linked: "This copy is not linked with that project.",
      storage_failed: "The link could not be saved on this machine. Retry the same link.",
      not_member:
        "This copy does not run workers for another copy, so there is no coordinator to take over from.",
      superseded_conflict:
        "Another copy took over in a way this copy cannot confirm. Reload both machines and check which one coordinates.",
      standby_unreachable:
        "The Mac that takes over automatically did not answer. Choose Change anyway to go ahead without it.",
      needs_update:
        "One of the two machines is on a version from before every machine ran its own coordinator. Update SpecWithCode on both, then link again.",
    };
    // A needs_update detail names its own update; the default speaks of equal coordinators.
    if (this.code === "needs_update" && this.detail) return this.detail;
    return this.detail ? `${messages[this.code]} ${this.detail}` : messages[this.code];
  }
}

/** A note name that keeps both versions: `decisions.md` from "MacBook Pro" → `decisions-macbook-pro.md`. */
export function keepBothNoteName(name: string, machineLabel: string): string {
  const stem = name.replace(/\.md$/u, "");
  const slug =
    machineLabel
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-+|-+$/gu, "") || "other";
  return `${`${stem}-${slug}`.slice(0, 124).replace(/[-_]+$/u, "")}.md`;
}

/** How many names `allocateNoteName` tries before giving up. */
export const NOTE_NAME_ALLOCATION_TRIES = 64;
const isNoteName = Schema.is(ProjectMemoryName);

/**
 * Names for a kept-both copy, in order: `plan-m4.md`, `plan-m4-2.md`, `plan-m4-3.md`…
 * The stem is trimmed so the counter always fits in a valid name.
 */
export function noteNameCandidates(base: string, suffix: string): string[] {
  const first = keepBothNoteName(base, suffix);
  const head = first.replace(/\.md$/u, "");
  const names = [first];
  for (let index = 2; names.length < NOTE_NAME_ALLOCATION_TRIES; index += 1) {
    const counter = `-${index}`;
    names.push(`${head.slice(0, 124 - counter.length).replace(/[-_]+$/u, "")}${counter}.md`);
  }
  return names.filter(isNoteName);
}

/**
 * The first free name for a kept-both copy of `content`. `taken` maps each name
 * the destination holds, or will hold after this batch, to its text. A name with
 * the same text is reused, so a retry lands where the first attempt did. The
 * chosen name is added to `taken`. Null after `NOTE_NAME_ALLOCATION_TRIES` names.
 */
export function allocateNoteName(input: {
  readonly base: string;
  readonly suffix: string;
  readonly content: string;
  readonly taken: Map<string, string>;
}): string | null {
  for (const name of noteNameCandidates(input.base, input.suffix)) {
    const held = input.taken.get(name);
    if (held !== undefined && held !== input.content) continue;
    input.taken.set(name, input.content);
    return name;
  }
  return null;
}
