import {
  type AtomCommandResult,
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import {
  compareFingerprints,
  allocateNoteName,
  ProjectLinkError,
  logicalProjectMemberKey,
  repositoryGroupingKeyOf,
  type LogicalProjectMember,
  type ProjectLinkNote,
  type ProjectLinkNoteWrite,
  type ProjectLinkSupersededNote,
  type EnvironmentId,
  type ProjectId,
  type ProjectLinkAcceptInput,
  type ProjectLinkAcceptResult,
  type ProjectLinkCommitInput,
  type ProjectLinkCommitResult,
  type ProjectLinkPrepareInput,
  type ProjectLinkPrepareResult,
  type ProjectLinkPreview,
  type ProjectLinkPreviewInput,
  type ProjectLinkRefusal,
  type ProjectUnlinkInput,
  type ProjectUnlinkResult,
  type RepositoryFingerprint,
  ThreadId,
  WS_METHODS,
} from "@specweave-studio/contracts";
import {
  isReplicaTarget,
  type LinkedCopy as SyncCopy,
  pendingSupersede,
} from "@specweave-studio/shared/linkedPairSync";
import { connectionAtomRuntime } from "../connection/runtime";
import type { LinkReason } from "./linkRefusals";
import { repositoryRelativePath } from "./duplicateProjectLink";
import { isProjectFolder } from "./projectMachineFolders";
import { isOrdinaryProjectChoice, type ScratchRootLookup } from "./projectListVisibility";

export const projectLink = {
  fingerprint: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:fingerprint",
    tag: WS_METHODS.projectsFingerprint,
  }),
  preview: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:preview",
    tag: WS_METHODS.projectLinkPreview,
  }),
  prepare: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:prepare",
    tag: WS_METHODS.projectLinkPrepare,
  }),
  accept: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:accept",
    tag: WS_METHODS.projectLinkAccept,
  }),
  commit: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:commit",
    tag: WS_METHODS.projectLinkCommit,
  }),
  /** Joining machine, after the commit: one routine moved or left off as the review chose (1472). */
  moveRoutine: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:move-routine",
    tag: WS_METHODS.projectLinkMoveRoutine,
  }),
  unlink: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:unlink",
    tag: WS_METHODS.projectUnlink,
  }),
  digest: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:digest",
    tag: WS_METHODS.projectLinkDigest,
  }),
  replicate: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:replicate",
    tag: WS_METHODS.projectLinkReplicate,
  }),
  /** Member machine: adopt the coordinator's member list (`linkedMembersSync` servers). */
  syncMembers: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:sync-members",
    tag: WS_METHODS.projectLinkSyncMembers,
  }),
  takeover: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:takeover",
    tag: WS_METHODS.projectTakeover,
  }),
  supersede: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:supersede",
    tag: WS_METHODS.projectSupersede,
  }),
  /** Which pairs this copy's server keeps in step itself, and how its last passes went. */
  syncStatus: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:sync-status",
    tag: WS_METHODS.projectLinkSyncStatus,
  }),
  /** Names, changes or clears the member that takes over when this coordinator goes quiet. */
  setStandby: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:set-standby",
    tag: WS_METHODS.projectSetStandby,
  }),
  /** Registers, on the standby, the coordinator whose leases it listens to; null disarms it. */
  acceptStandby: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "project-link:accept-standby",
    tag: WS_METHODS.projectAcceptStandby,
  }),
};

/** How long the coordinator's machine must be unreachable before a member may take over. */
export const TAKEOVER_UNREACHABLE_MS = 10 * 60_000;

/**
 * How long a machine must have been unreachable before the old takeover was allowed.
 * Nothing offers a takeover now: every machine runs its own coordinator. Kept for the
 * legacy records it still describes.
 */
export function takeoverAvailability(input: {
  readonly coordinatorConnected: boolean;
  /** When this device last saw the coordinator's machine, or first saw it gone. */
  readonly unreachableSince: number | null;
  readonly now: number;
}): { readonly available: boolean; readonly waitMs: number } {
  if (input.coordinatorConnected || input.unreachableSince === null)
    return { available: false, waitMs: TAKEOVER_UNREACHABLE_MS };
  const waitMs = Math.max(0, input.unreachableSince + TAKEOVER_UNREACHABLE_MS - input.now);
  return { available: waitMs === 0, waitMs };
}

/** The highest coordinator epoch among the copies the app sees; a takeover goes above it. */
export function highestEpoch(members: ReadonlyArray<EnvironmentProject>): number {
  return Math.max(0, ...members.map((m) => m.workspaceSettings?.coordinatorBinding?.epoch ?? 0));
}

/** A copy as the shared sync decisions see it. */
const syncCopyOf = (project: EnvironmentProject): SyncCopy => ({
  environmentId: project.environmentId,
  projectId: project.id,
  logicalProjectId: project.workspaceSettings?.logicalProject?.id,
  binding: project.workspaceSettings?.coordinatorBinding,
});

export interface PendingSupersede {
  /** The copy that took over and is active now. */
  readonly successor: EnvironmentProject;
  /** The copy it replaced, still active on its own machine. */
  readonly previous: EnvironmentProject;
}

/**
 * Copies that a member took over from while they were unreachable and that
 * still think they coordinate: each must give way once both are reachable.
 */
export function pendingSupersedes(members: ReadonlyArray<EnvironmentProject>): PendingSupersede[] {
  const pending: PendingSupersede[] = [];
  for (const successor of members) {
    const predecessor = successor.workspaceSettings?.coordinatorBinding?.predecessor;
    const previous = predecessor
      ? members.find(
          (candidate) =>
            candidate.environmentId === predecessor.environmentId &&
            candidate.id === predecessor.projectId,
        )
      : undefined;
    if (previous && pendingSupersede(syncCopyOf(successor), syncCopyOf(previous)))
      pending.push({ successor, previous });
  }
  return pending;
}

/** Member copies that keep a replica of the coordinator's notes, goal and instructions. */
export function replicaMembers(
  coordinator: EnvironmentProject,
  members: ReadonlyArray<EnvironmentProject>,
): EnvironmentProject[] {
  return members.filter(
    (member) =>
      member !== coordinator && isReplicaTarget(syncCopyOf(coordinator), syncCopyOf(member)),
  );
}

/** Whether a machine can take part in a link: connected, new enough and permitted. */
export type LinkMachineState = "ready" | "offline" | "update" | "permission";

export function linkMachineState(input: {
  readonly connected: boolean;
  readonly supportsLink: boolean | undefined;
  /** `capabilities.equalCoordinators`; absent before every machine kept its coordinator. */
  readonly supportsEqualCoordinators: boolean | undefined;
  readonly canWrite: boolean;
}): LinkMachineState {
  if (!input.connected) return "offline";
  // A machine from before equal coordinators would give its coordinator up as it joins, so
  // nothing is asked of either end until it is updated (EC2-04).
  if (input.supportsLink !== true || input.supportsEqualCoordinators !== true) return "update";
  return input.canWrite ? "ready" : "permission";
}

/** Said when a machine cannot link a project with no folder yet (1647). */
export const FOLDERLESS_LINK_UPDATE =
  "Update SpecWithCode on {machine} to link a project with no folder.";

/**
 * Why `machine` cannot link this project, beyond its general link state: a project with
 * no folder needs `capabilities.optionalProjectFolder` (1647). Null when nothing more is needed.
 */
export function folderlessLinkProblem(input: {
  readonly folderless: boolean;
  readonly supportsOptionalProjectFolder: boolean | undefined;
}): string | null {
  return input.folderless && input.supportsOptionalProjectFolder !== true
    ? FOLDERLESS_LINK_UPDATE
    : null;
}

/**
 * Whether two previews may link, and how they compare: two copies with no folder share no
 * repository and always match; a copy with no folder never matches a folder-backed one.
 */
export function previewMatch(
  joining: Pick<ProjectLinkPreview, "fingerprint" | "folderless">,
  kept: Pick<ProjectLinkPreview, "fingerprint" | "folderless">,
): { score: number; rootMatches: boolean; summary: string; shared: number } {
  const joiningFolderless = joining.folderless === true;
  const keptFolderless = kept.folderless === true;
  if (joiningFolderless && keptFolderless)
    return { score: 1, rootMatches: true, summary: "Neither copy has a folder.", shared: 0 };
  if (joiningFolderless || keptFolderless)
    return {
      score: 0,
      rootMatches: false,
      summary:
        "One copy has no folder and the other has one. Attach a folder to the first, or detach the other's.",
      shared: 0,
    };
  return fingerprintSummary(joining.fingerprint, kept.fingerprint);
}

/** What prepare adds for a kept copy with no folder: the caller checked the other machine. */
export const folderlessPrepareFields = (kept: Pick<ProjectLinkPreview, "folderless">) =>
  kept.folderless === true ? { optionalProjectFolder: true as const } : {};

/** What accept carries from a prepared kept copy with no folder. */
export const folderlessAcceptFields = (
  prepared: Pick<ProjectLinkPrepareResult, "folderless" | "keptContent">,
) => ({
  ...(prepared.folderless === true ? { keptFolderless: true as const } : {}),
  ...(prepared.keptContent ? { keptContent: prepared.keptContent } : {}),
});

export function linkMachineProblem(state: LinkMachineState, machine: string): string | null {
  switch (state) {
    case "ready":
      return null;
    case "offline":
      return `Connect ${machine} first.`;
    case "update":
      return `Update SpecWithCode on ${machine} to link projects.`;
    case "permission":
      return `This app's connection to ${machine} needs permission to change settings and run work.`;
  }
}

/** Why a link is refused, as a sentence for `tx()` with the machine as its value. */
export const LINK_REFUSAL_WORDS: Record<ProjectLinkRefusal, string> = {
  already_shared:
    "The copy on {machine} is already shared with other machines. Unlink it there first.",
  not_coordinator:
    "The copy on {machine} does not hold its coordinator, so it cannot be the one that stays.",
  handoff_in_progress:
    "A coordinator handoff is in progress on {machine}. Finish or retry it first.",
  paused: "The project on {machine} is paused. Resume it first.",
  archived: "The project on {machine} is archived. Restore it first.",
  not_code_project: "Only code projects can be linked across machines.",
  coordinator_busy: "The coordinator on {machine} is working. Let it finish or stop it, then link.",
};

/** A reason in English, for a place that is not translated yet. */
export const linkReasonEnglish = (reason: LinkReason): string =>
  reason.text.replace(/\{(\w+)\}/g, (whole, name: string) => reason.values?.[name] ?? whole);

export const LINK_REFUSAL_TEXT = Object.fromEntries(
  Object.entries(LINK_REFUSAL_WORDS).map(([code, text]) => [
    code,
    (machine: string) => linkReasonEnglish({ text, values: { machine } }),
  ]),
) as Record<ProjectLinkRefusal, (machine: string) => string>;

export interface LinkCandidate {
  readonly project: EnvironmentProject;
  /** Null until compared, or when the folder could not be read. */
  readonly score: number | null;
  readonly rootMatches: boolean | null;
  readonly summary: string | null;
  /** How many repositories match, the count the summary names; absent until compared. */
  readonly shared?: number | null;
}

/** Cheap first pass: the same repository or the same name earns a fingerprint comparison. */
export function looksLikeSameProject(
  here: Pick<EnvironmentProject, "title" | "repositoryIdentity" | "workspaceRoot">,
  there: Pick<EnvironmentProject, "title" | "repositoryIdentity" | "workspaceRoot">,
  groupingKey: (project: Pick<EnvironmentProject, "repositoryIdentity">) => string | null,
): boolean {
  const key = groupingKey(here);
  const folder = (path: string) =>
    path
      .replace(/[\\/]+$/u, "")
      .split(/[\\/]/u)
      .pop()
      ?.toLowerCase();
  return (
    (key !== null && key === groupingKey(there)) ||
    here.title.trim().toLowerCase() === there.title.trim().toLowerCase() ||
    (here.workspaceRoot !== null &&
      there.workspaceRoot !== null &&
      folder(here.workspaceRoot) === folder(there.workspaceRoot))
  );
}

/** "Root repository and 28 of 36 repositories match", or why not. */
export function fingerprintSummary(
  here: RepositoryFingerprint,
  there: RepositoryFingerprint,
): { score: number; rootMatches: boolean; summary: string; shared: number } {
  const comparison = compareFingerprints(here, there);
  const total = there.repositories.length;
  const root =
    here.root === "repository" && there.root === "repository"
      ? comparison.rootMatches
        ? "Same root repository"
        : "Different root repositories"
      : here.root === "folder" && there.root === "folder"
        ? "Both are folders of repositories"
        : "One folder is a repository, the other is not";
  const shared = `${comparison.shared} of ${total} ${total === 1 ? "repository" : "repositories"} match`;
  const missing =
    comparison.missingHere.length > 0 ? `, ${comparison.missingHere.length} missing here` : "";
  return {
    score: comparison.score,
    rootMatches: comparison.rootMatches,
    summary: `${root}; ${shared}${missing}.`,
    shared: comparison.shared,
  };
}

export function rankCandidates(candidates: ReadonlyArray<LinkCandidate>): LinkCandidate[] {
  return [...candidates].sort(
    (a, b) =>
      (b.score ?? -1) - (a.score ?? -1) ||
      a.project.title.localeCompare(b.project.title) ||
      a.project.environmentId.localeCompare(b.project.environmentId),
  );
}

/**
 * The copies on other machines the link dialog offers: the person's own code projects,
 * never a machine's "No project" folder, an archived or an automated project. A copy
 * already in this project is listed in Machines, not offered again. The named copy
 * (a half-linked copy being finished, or one just added) is always offered.
 */
export function linkCandidates<P extends EnvironmentProject>(
  projects: ReadonlyArray<P>,
  project: Pick<EnvironmentProject, "environmentId" | "workspaceSettings"> & {
    readonly workspaceRoot?: string | null;
  },
  scratchRootFor: ScratchRootLookup,
  initialCandidate: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId } | null,
): P[] {
  const ownIdentity = project.workspaceSettings?.logicalProject?.id;
  // A project with no folder links only with copies with no folder, and the other way round (1647).
  const folderless = project.workspaceRoot === null;
  return projects.filter((item) => {
    if (item.environmentId === project.environmentId) return false;
    if (folderless !== (item.workspaceRoot === null)) return false;
    if (item.workspaceRoot !== null && !isProjectFolder(item.workspaceRoot, item.id)) return false;
    if ((item.workspaceSettings?.kind ?? "code") !== "code") return false;
    const named =
      initialCandidate !== null &&
      item.environmentId === initialCandidate.environmentId &&
      item.id === initialCandidate.projectId;
    if (named) return true;
    return (
      isOrdinaryProjectChoice(item, scratchRootFor, "code") &&
      (ownIdentity === undefined || item.workspaceSettings?.logicalProject?.id !== ownIdentity)
    );
  });
}

/**
 * The repository a project tracks and its place inside it, the one rule for "the same
 * repository" before any folder is read. Null without a remote to compare or when the
 * place inside the repository is unknown.
 */
export function sameRepositoryPlaceKey(
  item: Pick<EnvironmentProject, "repositoryIdentity" | "workspaceRoot">,
): string | null {
  const inside = repositoryRelativePath(item);
  return item.repositoryIdentity && inside !== null
    ? `${repositoryGroupingKeyOf(item.repositoryIdentity).toLowerCase()}\u0000${inside}`
    : null;
}

/**
 * Projects on other machines that track exactly the same repository as `project`
 * (a fork is another repository) at the same place inside it (apps/web and
 * apps/api in one monorepo are different work), and are not part of it or of
 * another shared project: what "Link <machine> to this project…" offers.
 * One per machine, the most recently updated; the dialog lists that machine's
 * others. Nothing is offered for a project whose repository has no remote to
 * compare or whose place in it is unknown.
 */
export function sameRepositoryLinkOffers<P extends EnvironmentProject>(
  projects: ReadonlyArray<P>,
  project: Pick<
    EnvironmentProject,
    "environmentId" | "workspaceSettings" | "repositoryIdentity" | "workspaceRoot"
  >,
  scratchRootFor: ScratchRootLookup,
): P[] {
  const key = sameRepositoryPlaceKey(project);
  if (key === null) return [];
  const offers = new Map<string, P>();
  for (const item of linkCandidates(projects, project, scratchRootFor, null)) {
    if (sameRepositoryPlaceKey(item) !== key) continue;
    // A copy of another shared project has to leave that one first; the dialog says so.
    if (
      (item.workspaceSettings?.logicalProject?.members ?? []).some(
        (member) => member.environmentId !== item.environmentId || member.projectId !== item.id,
      )
    )
      continue;
    const listed = offers.get(item.environmentId);
    if (!listed || item.updatedAt.localeCompare(listed.updatedAt) > 0)
      offers.set(item.environmentId, item);
  }
  return [...offers.values()];
}

/** The copy that keeps its coordinator by default: the one used most recently. */
export function defaultKeptSide(
  here: Pick<ProjectLinkPreview, "lastCoordinatorActivityAt" | "keepRefusal">,
  there: Pick<ProjectLinkPreview, "lastCoordinatorActivityAt" | "keepRefusal">,
): "here" | "there" {
  if (here.keepRefusal && !there.keepRefusal) return "there";
  if (there.keepRefusal && !here.keepRefusal) return "here";
  const time = (value: string | null) => (value === null ? 0 : Date.parse(value) || 0);
  return time(there.lastCoordinatorActivityAt) > time(here.lastCoordinatorActivityAt)
    ? "there"
    : "here";
}

export type NoteChoice = "kept" | "joining" | "both";
export interface NoteMergeRow {
  readonly name: string;
  readonly kept: ProjectLinkNote | null;
  readonly joining: ProjectLinkNote | null;
  /** `copy`: only on the joining copy; `conflict`: same name, different text. */
  readonly kind: "copy" | "same" | "conflict" | "kept-only";
}

export function noteMergeRows(
  kept: ReadonlyArray<ProjectLinkNote>,
  joining: ReadonlyArray<ProjectLinkNote>,
): NoteMergeRow[] {
  const names = [...new Set([...kept, ...joining].map((note) => note.name))].sort((a, b) =>
    a.localeCompare(b),
  );
  return names.map((name) => {
    const left = kept.find((note) => note.name === name) ?? null;
    const right = joining.find((note) => note.name === name) ?? null;
    return {
      name,
      kept: left,
      joining: right,
      kind: !left
        ? "copy"
        : !right
          ? "kept-only"
          : left.content === right.content
            ? "same"
            : "conflict",
    };
  });
}

/** Every conflict needs a choice; nothing is overwritten without one. */
export function noteMergeComplete(
  rows: ReadonlyArray<NoteMergeRow>,
  choices: Readonly<Record<string, NoteChoice>>,
): boolean {
  return rows.every((row) => row.kind !== "conflict" || choices[row.name] !== undefined);
}

/** Adds a kept-both copy under the first name that holds nothing else, never replacing a note. */
function pushKeptBoth(
  writes: ProjectLinkNoteWrite[],
  taken: Map<string, string>,
  base: string,
  content: string,
  machine: string,
): void {
  const name = allocateNoteName({ base, suffix: machine, content, taken });
  if (name === null)
    throw new ProjectLinkError({
      code: "too_large",
      detail: `Too many copies of "${base}" already exist.`,
    });
  // The same text already lands there in this batch.
  if (writes.some((write) => write.name === name)) return;
  writes.push({ name, content, expectedRevision: null, createOnly: true });
}

/** The notes to write into the kept copy. The joining copy keeps its own notes as they were. */
export function noteWrites(
  rows: ReadonlyArray<NoteMergeRow>,
  choices: Readonly<Record<string, NoteChoice>>,
  joiningMachine: string,
  keptNotes: ReadonlyArray<ProjectLinkNote>,
): ProjectLinkNoteWrite[] {
  const writes: ProjectLinkNoteWrite[] = [];
  for (const row of rows) {
    if (row.kind === "copy" && row.joining)
      writes.push({ name: row.name, content: row.joining.content, expectedRevision: null });
    if (row.kind === "conflict" && row.joining && row.kept && choices[row.name] === "joining")
      writes.push({
        name: row.name,
        content: row.joining.content,
        expectedRevision: row.kept.revision,
      });
  }
  // Every name the kept copy holds once these writes land, with its text.
  const taken = new Map(keptNotes.map((note) => [note.name, note.content]));
  for (const write of writes) taken.set(write.name, write.content);
  for (const row of rows)
    if (row.kind === "conflict" && row.joining && row.kept && choices[row.name] === "both")
      pushKeptBoth(writes, taken, row.name, row.joining.content, joiningMachine);
  return writes;
}

/**
 * The joining versions the review set aside in favour of the kept copy's text
 * ("keep the kept machine's" and "keep both"). The kept copy records each as an
 * earlier version of its note, so the first memory sync hands the joining copy
 * the kept text instead of marking the note as edited on both machines. Empty
 * when the joining server sends no hashes.
 */
export function supersededNotes(
  rows: ReadonlyArray<NoteMergeRow>,
  choices: Readonly<Record<string, NoteChoice>>,
): ProjectLinkSupersededNote[] {
  return rows.flatMap((row) => {
    const choice = choices[row.name];
    const hash = row.joining?.contentSha256;
    const keptHash = row.kept?.contentSha256;
    return row.kind === "conflict" &&
      row.kept &&
      hash !== undefined &&
      /^[0-9a-f]{64}$/u.test(hash) &&
      (choice === "kept" || choice === "both")
      ? [
          {
            name: row.name,
            contentSha256: hash,
            ...(keptHash !== undefined && /^[0-9a-f]{64}$/u.test(keptHash)
              ? { keptSha256: keptHash }
              : {}),
          },
        ]
      : [];
  });
}

/**
 * Notes an unlinking member copies from the kept copy: the ones it lacks, and a
 * second, named copy of any it holds with different text. Its own are never replaced.
 */
export function unlinkNoteWrites(
  kept: ReadonlyArray<ProjectLinkNote>,
  member: ReadonlyArray<ProjectLinkNote>,
  keptMachine: string,
): ProjectLinkNoteWrite[] {
  const writes: ProjectLinkNoteWrite[] = [];
  for (const note of kept)
    if (!member.some((candidate) => candidate.name === note.name))
      writes.push({ name: note.name, content: note.content, expectedRevision: null });
  const taken = new Map(member.map((note) => [note.name, note.content]));
  for (const write of writes) taken.set(write.name, write.content);
  for (const note of kept) {
    const own = member.find((candidate) => candidate.name === note.name);
    if (own && own.content !== note.content)
      pushKeptBoth(writes, taken, note.name, note.content, keptMachine);
  }
  return writes;
}

/** The member entry a copy is listed under; identities list their coordinator thread. */
export function linkMemberOf(project: EnvironmentProject): LogicalProjectMember {
  return (
    project.workspaceSettings?.logicalProject?.members.find(
      (member) => member.environmentId === project.environmentId && member.projectId === project.id,
    ) ?? {
      environmentId: project.environmentId,
      projectId: project.id,
      coordinatorThreadId:
        project.workspaceSettings?.coordinatorThreadId ??
        ThreadId.make(`project-coordinator:${project.id}`),
    }
  );
}

export type CopyRole = "coordinator" | "workers" | "pending";
export interface LinkedCopy {
  readonly project: EnvironmentProject;
  readonly role: CopyRole;
  /** It joined, but the coordinator does not list it yet: the link's last step is missing. */
  readonly unfinished: boolean;
}

/**
 * Each copy of a shared project, in one sidebar group, and what it does. Every
 * machine may run its own coordinator (0969), so `others` lists the copies that
 * coordinate next to the newest one.
 */
export function linkedCopies(
  members: ReadonlyArray<EnvironmentProject>,
  coordinator: EnvironmentProject | undefined,
  others: ReadonlyArray<EnvironmentProject> = [],
): LinkedCopy[] {
  const listed = new Set(
    (coordinator?.workspaceSettings?.logicalProject?.members ?? []).map(logicalProjectMemberKey),
  );
  const coordinating = new Set(
    [coordinator, ...others].flatMap((item) => (item ? [`${item.environmentId}:${item.id}`] : [])),
  );
  return members.map((project) => {
    const isCoordinator = coordinating.has(`${project.environmentId}:${project.id}`);
    return {
      project,
      role: isCoordinator
        ? "coordinator"
        : project.workspaceSettings?.coordinatorBinding?.state === "transferring"
          ? "pending"
          : "workers",
      unfinished:
        !isCoordinator &&
        coordinator !== undefined &&
        !listed.has(logicalProjectMemberKey(linkMemberOf(project))),
    };
  });
}

/**
 * Copies the coordinator still lists that now belong to another identity: they
 * unlinked while this machine was away. Removing them finishes that unlink.
 */
export function departedMembers(
  coordinator: EnvironmentProject,
  projects: ReadonlyArray<EnvironmentProject>,
): EnvironmentProject[] {
  const identity = coordinator.workspaceSettings?.logicalProject;
  if (!identity) return [];
  return identity.members.flatMap((member) => {
    if (member.environmentId === coordinator.environmentId && member.projectId === coordinator.id)
      return [];
    const project = projects.find(
      (candidate) =>
        candidate.environmentId === member.environmentId && candidate.id === member.projectId,
    );
    return project && project.workspaceSettings?.logicalProject?.id !== identity.id
      ? [project]
      : [];
  });
}

/** One retry pointer per pair of copies; the plan itself lives on the machines. */
export const projectLinkStorageKey = (kept: LogicalProjectMember, joining: LogicalProjectMember) =>
  `studio:project-link:v1:${JSON.stringify([
    kept.environmentId,
    kept.projectId,
    joining.environmentId,
    joining.projectId,
  ])}`;

const OPERATION = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

export function readPendingOperation(key: string): string | null {
  try {
    const value = localStorage.getItem(key);
    return value !== null && OPERATION.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function writePendingOperation(key: string, operationId: string | null): void {
  try {
    if (operationId === null) localStorage.removeItem(key);
    else localStorage.setItem(key, operationId);
  } catch {
    /* Without storage a retry starts a new operation; every step is still idempotent by state. */
  }
}

const sameMember = (a: LogicalProjectMember, b: LogicalProjectMember) =>
  a.environmentId === b.environmentId && a.projectId === b.projectId;

/** The joining copy already joined the kept one: an earlier link stopped before its last step. */
export function linkIsResuming(kept: ProjectLinkPreview, joining: ProjectLinkPreview): boolean {
  const binding = joining.coordinatorBinding;
  return (
    kept.logicalProject !== null &&
    joining.logicalProject?.id === kept.logicalProject.id &&
    binding?.state === "transferred" &&
    binding.successor !== undefined &&
    sameMember(binding.successor, kept.member)
  );
}

/** What reading both copies back after a commit shows. */
export type LinkAgreement =
  | { readonly status: "agreed" }
  /** The two copies name different shared projects. */
  | { readonly status: "different-projects" }
  /** `side` does not list the other copy at all. */
  | { readonly status: "missing"; readonly side: "kept" | "joining" | "both" }
  /** `side` lists the other copy, but under an earlier link. */
  | { readonly status: "earlier-link"; readonly side: "kept" | "joining" };

/**
 * Read back after a commit: both copies name one shared project, each lists the other,
 * and where both record a membership's link id, they record the same one for it.
 */
export function linkAgreement(
  kept: Pick<ProjectLinkPreview, "member" | "logicalProject">,
  joining: Pick<ProjectLinkPreview, "member" | "logicalProject">,
): LinkAgreement {
  const entry = (side: typeof kept, of: LogicalProjectMember) =>
    side.logicalProject?.members.find((candidate) => sameMember(candidate, of));
  // Each side lists the other copy, and itself: a list without its own copy is not this link.
  const keptLists =
    entry(kept, joining.member) !== undefined && entry(kept, kept.member) !== undefined;
  const joiningLists =
    entry(joining, kept.member) !== undefined && entry(joining, joining.member) !== undefined;
  if (!keptLists || !joiningLists)
    return {
      status: "missing",
      side: !keptLists && !joiningLists ? "both" : !keptLists ? "kept" : "joining",
    };
  if (kept.logicalProject?.id !== joining.logicalProject?.id)
    return { status: "different-projects" };
  // Each membership's link id is the same on every machine; the copy that joined wrote
  // its own, and the kept copy wrote its own, so the other side's entry is the one to check.
  const differs = (owner: typeof kept, other: typeof kept) => {
    const own = entry(owner, owner.member)?.linkId;
    const seen = entry(other, owner.member)?.linkId;
    return own !== undefined && seen !== undefined && own !== seen;
  };
  if (differs(joining, kept)) return { status: "earlier-link", side: "kept" };
  if (differs(kept, joining)) return { status: "earlier-link", side: "joining" };
  return { status: "agreed" };
}

type LinkCall<I, A> = (args: {
  readonly environmentId: EnvironmentId;
  readonly input: I;
}) => Promise<AtomCommandResult<A, unknown>>;

export interface LinkCommands {
  readonly preview: LinkCall<ProjectLinkPreviewInput, ProjectLinkPreview>;
  readonly prepare: LinkCall<ProjectLinkPrepareInput, ProjectLinkPrepareResult>;
  readonly accept: LinkCall<ProjectLinkAcceptInput, ProjectLinkAcceptResult>;
  readonly commit: LinkCall<ProjectLinkCommitInput, ProjectLinkCommitResult>;
}

export type CopyLinkOutcome =
  | { readonly status: "linked" }
  /** Linking needs the person: a refusal, a different repository or notes to merge. */
  | {
      readonly status: "review";
      /** In English, for a place that is not translated yet. */
      readonly reason: string;
      /** The same reason as a sentence and its values, or what a machine said, as said. */
      readonly words?: LinkReason;
    };

const refused = (text: string, values?: Record<string, string>): CopyLinkOutcome => {
  const words: LinkReason = values ? { text, values } : { text };
  return { status: "review", reason: linkReasonEnglish(words), words };
};

/**
 * Links a fresh copy as a member that runs workers, with the coordinator staying
 * on the kept copy. Choosing "Copy files only" is the consent; anything that needs
 * a choice (notes that differ, a refusal) is left to the link dialog.
 */
export async function linkCopyAsWorkers(
  commands: LinkCommands,
  input: {
    readonly kept: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };
    readonly joining: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };
    readonly keptLabel: string;
    readonly joiningLabel: string;
    readonly newOperationId: () => string;
  },
): Promise<CopyLinkOutcome> {
  const unwrap = <A>(result: AtomCommandResult<A, unknown>): A => {
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return result.value;
  };
  const [kept, joining] = await Promise.all([
    commands
      .preview({
        environmentId: input.kept.environmentId,
        input: { projectId: input.kept.projectId },
      })
      .then(unwrap),
    commands
      .preview({
        environmentId: input.joining.environmentId,
        input: { projectId: input.joining.projectId },
      })
      .then(unwrap),
  ]);
  const resuming = linkIsResuming(kept, joining);
  // Checked before either machine is asked to change anything (EC2-04).
  for (const [side, label] of [
    [kept, input.keptLabel],
    [joining, input.joiningLabel],
  ] as const)
    if (side.equalCoordinators !== true)
      return refused("Update SpecWithCode on {machine} to link projects.", { machine: label });
  if (kept.keepRefusal)
    return refused(LINK_REFUSAL_WORDS[kept.keepRefusal], { machine: input.keptLabel });
  if (joining.joinRefusal && !resuming)
    return refused(LINK_REFUSAL_WORDS[joining.joinRefusal], { machine: input.joiningLabel });
  if (!previewMatch(joining, kept).rootMatches)
    return refused("The copy's repository does not match the source.");
  const rows = noteMergeRows(kept.notes, joining.notes);
  if (joining.notesTruncated || rows.some((row) => row.kind === "conflict"))
    return refused("Project notes differ on {machine}.", { machine: input.joiningLabel });
  const storageKey = projectLinkStorageKey(kept.member, joining.member);
  const operationId = readPendingOperation(storageKey) ?? input.newOperationId();
  writePendingOperation(storageKey, operationId);
  const prepared = unwrap(
    await commands.prepare({
      environmentId: input.kept.environmentId,
      input: {
        operationId,
        projectId: input.kept.projectId,
        joining: joining.member,
        equalCoordinators: true,
        ...folderlessPrepareFields(kept),
      },
    }),
  );
  const accepted = unwrap(
    await commands.accept({
      environmentId: input.joining.environmentId,
      input: {
        operationId,
        projectId: input.joining.projectId,
        kept: prepared.kept,
        logicalProject: prepared.logicalProject,
        coordinatorBinding: prepared.coordinatorBinding,
        keptFingerprint: prepared.fingerprint,
        ...(prepared.sharedIcon ? { sharedIcon: prepared.sharedIcon } : {}),
        equalCoordinators: true,
        ...folderlessAcceptFields(prepared),
      },
    }),
  );
  unwrap(
    await commands.commit({
      environmentId: input.kept.environmentId,
      input: {
        operationId,
        projectId: input.kept.projectId,
        joining: accepted.member,
        notes: noteWrites(rows, {}, input.joiningLabel, kept.notes),
      },
    }),
  );
  writePendingOperation(storageKey, null);
  return { status: "linked" };
}

/**
 * Takes back a link Add to another machine made, when its copy is undone: the
 * copy leaves first, then the kept project drops it from its members. The copy
 * keeps its own notes; nothing is copied into it, since it is returning to how
 * it was before the link.
 */
export async function unlinkUndoneCopy(
  commands: {
    readonly preview: LinkCall<ProjectLinkPreviewInput, ProjectLinkPreview>;
    readonly unlink: LinkCall<ProjectUnlinkInput, ProjectUnlinkResult>;
  },
  input: {
    readonly kept: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };
    readonly joining: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };
    readonly newOperationId: () => string;
  },
): Promise<void> {
  const unwrap = <A>(result: AtomCommandResult<A, unknown>): A => {
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    return result.value;
  };
  const joining = unwrap(
    await commands.preview({
      environmentId: input.joining.environmentId,
      input: { projectId: input.joining.projectId },
    }),
  );
  const operationId = input.newOperationId();
  unwrap(
    await commands.unlink({
      environmentId: input.joining.environmentId,
      input: { side: "member", operationId, projectId: input.joining.projectId, notes: [] },
    }),
  );
  unwrap(
    await commands.unlink({
      environmentId: input.kept.environmentId,
      input: {
        side: "coordinator",
        operationId,
        projectId: input.kept.projectId,
        member: joining.member,
      },
    }),
  );
}
