import { LogicalProject, ProjectCoordinatorBinding } from "./logicalProject.ts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import {
  ProjectKind,
  ProjectOrigin,
  ProjectEnvironmentSettings,
  DEFAULT_PROJECT_ENVIRONMENT,
} from "./projectEnvironment.ts";
import {
  CommandId,
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
} from "./baseSchemas.ts";
import {
  ChatAttachment,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  PROVIDER_SEND_TURN_MAX_TOTAL_IMAGE_BYTES,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "./chatAttachment.ts";
import { ModelSelection } from "./modelSelection.ts";
import { SpokenMessageOrigin } from "./voice.ts";
import { SpecweaveState } from "./threadIncrementProgress.ts";
import { SpecweaveSetupRequest } from "./specweaveSetupRequest.ts";
import {
  SERVICE_UPDATE_IN_PROGRESS_MESSAGE,
  SERVICE_UPDATE_VERIFYING_MESSAGE,
} from "./serviceUpdatePreparation.ts";

// Sized for memory brought over from another tool: a long-lived project keeps
// hundreds of topic files and megabytes of notes. A prompt carries only MEMORY.md
// and file names, so what is stored does not grow what is delivered.
export const PROJECT_MEMORY_FILE_BYTES = 262_144;
export const PROJECT_MEMORY_TOTAL_BYTES = 16_777_216;
export const PROJECT_MEMORY_MAX_FILES = 4_096;
export const PROJECT_CONTEXT_CHARACTER_LIMIT = 32_768;
export const ProjectMemoryName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*\.md$/),
  Schema.isMaxLength(128),
);
/** The most characters a project goal may hold. */
export const PROJECT_GOAL_MAX_LENGTH = 8_000;
/** The most characters project instructions may hold. */
export const PROJECT_INSTRUCTIONS_MAX_LENGTH = 16_000;

/**
 * Another of the user's machines (from studio-fleet.json) this project's
 * coordinator starts its workers on. The environment id pins that machine;
 * `projectId` is the same repository's project there, when known.
 */
export const ProjectWorkerMachine = Schema.Struct({
  machineId: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/)),
  environmentId: EnvironmentId,
  projectId: Schema.NullOr(ProjectId),
});
export type ProjectWorkerMachine = typeof ProjectWorkerMachine.Type;

/** The entry in a worker machine list that stands for the coordinator's own machine. */
export const LOCAL_WORKER_MACHINE_ID = "local";
/** At most this many machines in a project's worker machine list. */
export const MAX_PROJECT_WORKER_MACHINES = 8;

/**
 * The machines a project's coordinator starts workers on, best first. An entry
 * whose `machineId` is `"local"` is the coordinator's own machine; a list
 * without it never runs a worker here on its own. Each machine appears once.
 */
export const ProjectWorkerMachines = Schema.Array(ProjectWorkerMachine).check(
  Schema.isMaxLength(MAX_PROJECT_WORKER_MACHINES),
  Schema.makeFilter(
    (machines) => new Set(machines.map((machine) => machine.machineId)).size === machines.length,
  ),
);
export type ProjectWorkerMachines = typeof ProjectWorkerMachines.Type;

/**
 * The machines this project's workers may run on, in the order to try them.
 * A saved list wins; a project that only chose one worker machine (before
 * lists) tries it, then this machine, as it always did. Empty: this machine.
 */
export function projectWorkerMachineOrder(
  settings:
    | {
        readonly workerMachine?: ProjectWorkerMachine | null | undefined;
        readonly workerMachines?: ProjectWorkerMachines | null | undefined;
      }
    | null
    | undefined,
  localEnvironmentId: EnvironmentId,
): ProjectWorkerMachines {
  const local: ProjectWorkerMachine = {
    machineId: LOCAL_WORKER_MACHINE_ID,
    environmentId: localEnvironmentId,
    projectId: null,
  };
  const list = settings?.workerMachines;
  if (list != null && list.length > 0) return list;
  const single = settings?.workerMachine;
  return single ? [single, local] : [local];
}

/** Whether a worker machine entry is the coordinator's own machine. */
export const isLocalWorkerMachine = (machine: Pick<ProjectWorkerMachine, "machineId">) =>
  machine.machineId === LOCAL_WORKER_MACHINE_ID;

/**
 * How much of a project reaches the person as alerts (sound, desktop
 * notification, phone push) and whether its row shows a waiting count. See
 * `@specweave-studio/shared/projectNotifications`.
 */
export const ProjectNotificationLevel = Schema.Literals(["all", "coordinator", "requests", "none"]);
export type ProjectNotificationLevel = typeof ProjectNotificationLevel.Type;

export const MAX_PROJECT_SECRET_FILES = 100;
export const ProjectSecretFiles = Schema.Array(Schema.String.check(Schema.isMaxLength(512))).check(
  Schema.isMaxLength(MAX_PROJECT_SECRET_FILES),
);

/** The sample a project was made as (1398): the first feature guide's project. */
export const FIRST_FEATURE_SAMPLE = "first-feature";
export const ProjectSample = Schema.Literal(FIRST_FEATURE_SAMPLE);
export type ProjectSample = typeof ProjectSample.Type;
/** How the first feature guide ended: the person left it, or it reached its end. */
export const FirstFeatureGuideEnd = Schema.Literals(["left", "finished"]);
export type FirstFeatureGuideEnd = typeof FirstFeatureGuideEnd.Type;
/**
 * The first feature guide's two stored facts (1398 AC-03). Everything else
 * the guide shows is read from live state.
 */
export const FirstFeatureGuide = Schema.Struct({
  /** When the guide started: the sample's creation, or its reopening after it was left. */
  started: Schema.optionalKey(IsoDateTime),
  /**
   * `left` or `finished` (FirstFeatureGuideEnd); absent while the guide runs.
   * A string on the wire, so a value a newer version adds reads as unknown
   * instead of failing the whole project.
   */
  ended: Schema.optionalKey(Schema.String),
});
export type FirstFeatureGuide = typeof FirstFeatureGuide.Type;

/** How far a personal assistant reaches: its approved folders, or every project (1687 AC-06). */
export const AssistantReach = Schema.Literals(["folders", "all"]);
export type AssistantReach = typeof AssistantReach.Type;
/** "Use all my projects" in the assistant's Environment settings (1687 AC-07). */
export const ProjectAssistantReachProposeInput = Schema.Struct({ projectId: ProjectId });
export type ProjectAssistantReachProposeInput = typeof ProjectAssistantReachProposeInput.Type;
export const ProjectAssistantReachProposeResult = Schema.Struct({
  requestId: Schema.String,
  /** Where the card shows: the assistant's conversation. */
  coordinatorThreadId: ThreadId,
});
export type ProjectAssistantReachProposeResult = typeof ProjectAssistantReachProposeResult.Type;
export const ProjectWorkspaceSettings = Schema.Struct({
  /** Server-managed identity and transfer fence; absent on legacy independent projects. */
  logicalProject: Schema.optional(LogicalProject),
  coordinatorBinding: Schema.optional(ProjectCoordinatorBinding),
  /** Server-owned title seed for the automatic badge, retained across renames. */
  iconSeedTitle: Schema.optional(Schema.String),
  kind: ProjectKind.pipe(Schema.withDecodingDefault(Effect.succeed("code" as const))),
  environment: ProjectEnvironmentSettings.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PROJECT_ENVIRONMENT)),
  ),
  revision: NonNegativeInt,
  goal: Schema.String.check(Schema.isMaxLength(PROJECT_GOAL_MAX_LENGTH)),
  instructions: Schema.String.check(Schema.isMaxLength(PROJECT_INSTRUCTIONS_MAX_LENGTH)),
  coordinatorModelSelection: Schema.NullOr(ModelSelection),
  coordinatorThreadId: Schema.NullOr(ThreadId),
  paused: Schema.Boolean,
  archived: Schema.Boolean,
  autoResume: Schema.Boolean,
  /** Absent or null: workers run on this machine. Superseded by `workerMachines` when that is set. */
  workerMachine: Schema.optionalKey(Schema.NullOr(ProjectWorkerMachine)),
  /** Absent, null or empty: `workerMachine`, else this machine (see `projectWorkerMachineOrder`). */
  workerMachines: Schema.optionalKey(Schema.NullOr(ProjectWorkerMachines)),
  /**
   * Server-managed: the temporary `auth session issue` session that created
   * this project. The server deletes the project once that session ends.
   */
  temporarySessionId: Schema.optionalKey(Schema.String),
  /**
   * "automated" for a project a check or agent made for itself, listed apart from
   * the person's projects; "user" once the person keeps it as their own. Absent:
   * the folder decides (projectOrigin). A string on the wire, so a value a newer
   * version adds reads as absent instead of failing the whole project.
   */
  origin: Schema.optionalKey(Schema.String),
  /**
   * The person's notification level for this project. Absent: the default,
   * "coordinator". A string on the wire, so a value a newer version adds reads
   * as absent instead of failing the whole project.
   */
  notifications: Schema.optionalKey(Schema.String),
  /**
   * Settings > Projects > Project > Secret files: extra files a folder copy treats as secrets.
   * A pattern like a `.gitignore` line inside the folder (`config/*.local.json`), or
   * a `~/` path in the home folder (`~/.config/acme/token.json`). Absent: none.
   */
  secretFiles: Schema.optionalKey(ProjectSecretFiles),
  /**
   * Memory files marked "Keep on this machine": excluded from linked memory
   * export and digest, and never overwritten by remote merges.
   */
  localOnlyMemoryFiles: Schema.optionalKey(Schema.Array(ProjectMemoryName)),
  /**
   * Server-managed: the sample this project was made as, `first-feature` for
   * the first feature guide's project (1398 AC-01). Set only by
   * projects.createNew; no settings patch can set or clear it. A string on the
   * wire, like `origin`.
   */
  sample: Schema.optionalKey(Schema.String),
  /** Server-managed: the sample's guide (1398 AC-03), set by projects.firstFeatureGuide. */
  firstFeatureGuide: Schema.optionalKey(FirstFeatureGuide),
  /**
   * Server-managed, personal assistants only (1448 AC-05): when the settings a
   * linked seat shares (name, icon, instructions, repository URLs) last
   * changed. Linked seats keep the newest; no settings patch can set it.
   */
  sharedSettingsUpdatedAt: Schema.optionalKey(Schema.String),
  /**
   * "Persi can read and send work here" (1687): whether the personal assistant
   * may list this project, read its threads and route the person's requests to
   * it. Absent: on, unless `sharedOrWork` is set. Only a person changes it.
   */
  assistantAccess: Schema.optionalKey(Schema.Boolean),
  /**
   * "Shared or work project" (1687): other people's text lives here, so the
   * personal assistant stays out until the person turns `assistantAccess` on.
   * Marked by the person, never guessed. Only a person changes it.
   */
  sharedOrWork: Schema.optionalKey(Schema.Boolean),
  /**
   * Narrow conversations (1687 AC-05), personal assistants only: the
   * assistant's conversations run with no shell tool and writes kept inside
   * the assistant's own folder, on providers that can enforce it
   * (`providerEnforcesNoShell`). On for a new personal project; absent (off)
   * on an existing one until the person turns it on. Only a person changes it.
   */
  narrowConversations: Schema.optionalKey(Schema.Boolean),
  /**
   * How far the personal assistant reaches (1687 AC-06), personal assistants
   * only. Absent or "folders": only projects whose folder lies inside the
   * assistant's approved folders. "all": every project the person has not
   * switched off is a route target, from narrow conversations only. Set to
   * "all" only by the server applying an accepted confirmation card (AC-07);
   * a settings patch may only turn it back to "folders".
   */
  reach: Schema.optionalKey(AssistantReach),
  /**
   * Server-managed, personal assistants only (1687 AC-07): the person answered
   * the all-projects confirmation card. Once set, `studio_route_reach_propose`
   * does not raise the card again; only the person can, from the assistant's
   * Environment settings. No settings patch can set or clear it.
   */
  reachCardAnswered: Schema.optionalKey(Schema.Boolean),
});
export type ProjectWorkspaceSettings = typeof ProjectWorkspaceSettings.Type;
/** Whether the personal assistant may read and send work to a project with these settings. */
export const projectAssistantAccess = (
  settings: Pick<ProjectWorkspaceSettings, "assistantAccess" | "sharedOrWork"> | null | undefined,
): boolean => settings?.assistantAccess ?? settings?.sharedOrWork !== true;
export const DEFAULT_PROJECT_WORKSPACE_SETTINGS: ProjectWorkspaceSettings = {
  kind: "code",
  environment: DEFAULT_PROJECT_ENVIRONMENT,
  revision: 0,
  goal: "",
  instructions: "",
  coordinatorModelSelection: null,
  coordinatorThreadId: null,
  paused: false,
  archived: false,
  autoResume: false,
};
export const ProjectWorkspacePatch = Schema.Struct({
  kind: Schema.optional(ProjectKind),
  environment: Schema.optional(ProjectEnvironmentSettings),
  expectedRevision: NonNegativeInt,
  goal: Schema.optional(ProjectWorkspaceSettings.fields.goal),
  instructions: Schema.optional(ProjectWorkspaceSettings.fields.instructions),
  coordinatorModelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
  paused: Schema.optional(Schema.Boolean),
  archived: Schema.optional(Schema.Boolean),
  autoResume: Schema.optional(Schema.Boolean),
  workerMachine: Schema.optional(Schema.NullOr(ProjectWorkerMachine)),
  workerMachines: Schema.optional(Schema.NullOr(ProjectWorkerMachines)),
  origin: Schema.optional(ProjectOrigin),
  notifications: Schema.optional(ProjectNotificationLevel),
  secretFiles: Schema.optional(ProjectSecretFiles),
  localOnlyMemoryFiles: Schema.optional(Schema.Array(ProjectMemoryName)),
  assistantAccess: Schema.optional(Schema.Boolean),
  sharedOrWork: Schema.optional(Schema.Boolean),
  narrowConversations: Schema.optional(Schema.Boolean),
  /** A patch only narrows the reach; "all" is set by the card alone (1687 AC-06). */
  reach: Schema.optional(Schema.Literal("folders")),
});
export type ProjectWorkspacePatch = typeof ProjectWorkspacePatch.Type;
export const ProjectWorkspaceReadInput = Schema.Struct({ projectId: ProjectId });
export const ProjectMemorySummary = Schema.Struct({
  name: ProjectMemoryName,
  revision: NonNegativeInt,
  updatedAt: IsoDateTime,
  byteLength: NonNegativeInt,
  /** Marked "Keep on this machine"; excluded from linked memory sync. */
  localOnly: Schema.optionalKey(Schema.Boolean),
  /** Secret pattern detected in content; excluded from linked memory sync. */
  secretDetected: Schema.optionalKey(Schema.Boolean),
});
export type ProjectMemorySummary = typeof ProjectMemorySummary.Type;
export const ProjectMemoryFile = Schema.Struct({
  ...ProjectMemorySummary.fields,
  content: Schema.String,
});
export type ProjectMemoryFile = typeof ProjectMemoryFile.Type;
/** A setup that failed, kept on the server for the project until the next success. */
export const SpecweaveSetupFailure = Schema.Struct({
  detail: Schema.String,
  /** Node.js is missing on this machine, which the app can install. */
  needsNode: Schema.optionalKey(Schema.Boolean),
  failedAt: IsoDateTime,
});
export type SpecweaveSetupFailure = typeof SpecweaveSetupFailure.Type;
export const ProjectWorkspaceReadResult = Schema.Struct({
  settings: ProjectWorkspaceSettings,
  memory: Schema.Struct({ files: Schema.Array(ProjectMemorySummary), totalBytes: NonNegativeInt }),
  /**
   * The project uses SpecWeave: its folder was set up with `specweave init`
   * (or an umbrella above it plans its increments). Read from disk on every
   * request; older servers leave it out.
   */
  specweave: Schema.optionalKey(Schema.Boolean),
  /**
   * The folder is inside a Git work tree (a `.git` in it or a parent), read
   * from disk. False offers "Set up Git and SpecWeave"; older servers leave it out.
   */
  gitRepository: Schema.optionalKey(Schema.Boolean),
  /**
   * The one SpecWeave state (1396): `on` as `specweave`, `unfinished` for a
   * folder with increments that was never set up, `off`. A client that gets no
   * state reads `specweave` as before.
   */
  specweaveState: Schema.optionalKey(SpecweaveState),
  /** With `unfinished`: how many increments are there and the first three titles. */
  specweaveUnfinished: Schema.optionalKey(
    Schema.Struct({ count: NonNegativeInt, titles: Schema.Array(Schema.String) }),
  ),
  /** The last setup that failed, until one succeeds. */
  specweaveSetupFailure: Schema.optionalKey(SpecweaveSetupFailure),
  /** The person chose "Plan without it", "Not now" or dismissed the offer; a setup clears it. */
  specweaveDeclined: Schema.optionalKey(Schema.Boolean),
  /** The line above the composer was acted on once and never returns. */
  specweaveAdviceSeen: Schema.optionalKey(Schema.Boolean),
  /** The project's open "Set up SpecWeave" card and the thread it shows in. */
  specweaveSetupRequest: Schema.optionalKey(SpecweaveSetupRequest),
});
export type ProjectWorkspaceReadResult = typeof ProjectWorkspaceReadResult.Type;
/** Runs `specweave init` in the project's folder, on the person's request. */
export const ProjectSpecweaveSetUpInput = Schema.Struct({
  projectId: ProjectId,
  /**
   * The folder is not a Git repository yet and the person asked for one:
   * `git init` runs first. Without it such a folder is refused, as older servers do.
   */
  initGit: Schema.optionalKey(Schema.Boolean),
  /**
   * The "Set up SpecWeave" card this press answers (1396). Its thread is woken
   * once setup succeeds; any successful setup also settles the project's open card.
   */
  requestId: Schema.optionalKey(Schema.String),
});
export type ProjectSpecweaveSetUpInput = typeof ProjectSpecweaveSetUpInput.Type;
export const ProjectSpecweaveSetUpResult = Schema.Struct({
  /** The folder already had `.specweave/config.json`; nothing was run. */
  alreadySetUp: Schema.Boolean,
  /** `git init` ran first, because `initGit` was asked for. */
  gitInitialized: Schema.optionalKey(Schema.Boolean),
});
export type ProjectSpecweaveSetUpResult = typeof ProjectSpecweaveSetUpResult.Type;
export class ProjectSpecweaveSetUpError extends Schema.TaggedError<ProjectSpecweaveSetUpError>()(
  "ProjectSpecweaveSetUpError",
  {
    projectId: ProjectId,
    reason: Schema.Literals(["not_found", "unavailable", "failed"]),
    /** What to tell the person: the CLI's own last lines when init failed. */
    detail: Schema.optional(Schema.String),
    /** The machine has no Node.js, which first-run setup's machine basics can install. */
    needs: Schema.optional(Schema.Literal("node")),
  },
) {
  override get message(): string {
    if (this.detail) return this.detail;
    return this.reason === "not_found"
      ? "This project or its folder is no longer available."
      : "SpecWeave could not be set up in this folder.";
  }
}
/**
 * The answers that are not a setup (1396 AC-07): the card's "Plan without it"
 * (with its requestId), the Board's "Not now", and the line above the
 * composer: its dismiss, or "Set up SpecWeave" / "See the board" (seen).
 */
export const ProjectSpecweaveAnswer = Schema.Literals([
  "plan_without",
  "not_now",
  "advice_dismissed",
  "advice_seen",
]);
export type ProjectSpecweaveAnswer = typeof ProjectSpecweaveAnswer.Type;
export const ProjectSpecweaveAnswerInput = Schema.Struct({
  projectId: ProjectId,
  answer: ProjectSpecweaveAnswer,
  /** With "plan_without": the card it answers; its thread is woken. */
  requestId: Schema.optionalKey(Schema.String),
});
export type ProjectSpecweaveAnswerInput = typeof ProjectSpecweaveAnswerInput.Type;
export const ProjectSpecweaveAnswerResult = Schema.Struct({
  specweaveDeclined: Schema.Boolean,
  specweaveAdviceSeen: Schema.Boolean,
  /** The card after the answer, when it named one. */
  specweaveSetupRequest: Schema.optionalKey(SpecweaveSetupRequest),
});
export type ProjectSpecweaveAnswerResult = typeof ProjectSpecweaveAnswerResult.Type;
/**
 * Records a step of the sample project's first feature guide (1398 AC-03):
 * `started` when it is opened again after it was left, `left` for "Leave the
 * guide", `finished` at its end. Refused for a project that is not a sample.
 */
export const ProjectFirstFeatureGuideMark = Schema.Literals(["started", "left", "finished"]);
export type ProjectFirstFeatureGuideMark = typeof ProjectFirstFeatureGuideMark.Type;

/** The guide's end, when it has one this version knows. */
export function firstFeatureGuideEnd(
  guide: FirstFeatureGuide | undefined,
): FirstFeatureGuideEnd | undefined {
  return guide?.ended === "left" || guide?.ended === "finished" ? guide.ended : undefined;
}

/**
 * The guide's facts after a mark, planned against the stored facts so racing
 * marks cannot undo each other. `started` opens a left guide again (a new start
 * time, no end) and changes nothing on a running one; `left` and `finished`
 * end it. A finished guide stays finished: its end is for good (AC-12).
 */
export function firstFeatureGuideAfterMark(
  current: FirstFeatureGuide | undefined,
  mark: ProjectFirstFeatureGuideMark,
  now: string,
): FirstFeatureGuide {
  const guide = current ?? {};
  const end = firstFeatureGuideEnd(guide);
  if (end === "finished") return guide;
  switch (mark) {
    case "started":
      return end === undefined && guide.started !== undefined ? guide : { started: now };
    case "left":
    case "finished":
      return { ...(guide.started === undefined ? {} : { started: guide.started }), ended: mark };
  }
}

/** Whether two sets of guide facts say the same. */
export const sameFirstFeatureGuide = (
  left: FirstFeatureGuide | undefined,
  right: FirstFeatureGuide | undefined,
) => left?.started === right?.started && left?.ended === right?.ended;
/** The fields the first feature rules read; a removed project carries `deletedAt`. */
interface FirstFeatureCandidate {
  readonly workspaceSettings?:
    | {
        readonly sample?: string | undefined;
        readonly firstFeatureGuide?: FirstFeatureGuide | undefined;
      }
    | null
    | undefined;
  readonly deletedAt?: string | null | undefined;
}

/** Whether the project was made as the first feature sample. Renaming it changes nothing. */
export const isFirstFeatureSample = (project: FirstFeatureCandidate): boolean =>
  project.workspaceSettings?.sample === FIRST_FEATURE_SAMPLE;

/**
 * "The sample" on a machine (1398 AC-12): a live project made as the sample
 * whose guide has not ended, the most recently started first. Undefined when
 * there is none, so a new one may be made. The server and the window share it.
 */
export function activeFirstFeatureSample<P extends FirstFeatureCandidate>(
  projects: ReadonlyArray<P>,
): P | undefined {
  return projects
    .filter(
      (project) =>
        (project.deletedAt ?? null) === null &&
        isFirstFeatureSample(project) &&
        firstFeatureGuideEnd(project.workspaceSettings?.firstFeatureGuide) === undefined,
    )
    .toSorted((left, right) =>
      (right.workspaceSettings?.firstFeatureGuide?.started ?? "").localeCompare(
        left.workspaceSettings?.firstFeatureGuide?.started ?? "",
      ),
    )[0];
}

/**
 * Whether any of these projects, removed ones included, is a sample whose
 * guide ended `finished` (1398 AC-21): the offer is then gone for good.
 */
export const firstFeatureGuideFinishedIn = (projects: ReadonlyArray<FirstFeatureCandidate>) =>
  projects.some(
    (project) =>
      isFirstFeatureSample(project) &&
      firstFeatureGuideEnd(project.workspaceSettings?.firstFeatureGuide) === "finished",
  );
export const ProjectFirstFeatureGuideInput = Schema.Struct({
  projectId: ProjectId,
  mark: ProjectFirstFeatureGuideMark,
});
export type ProjectFirstFeatureGuideInput = typeof ProjectFirstFeatureGuideInput.Type;
export const ProjectFirstFeatureGuideResult = Schema.Struct({
  /** The guide's facts after the mark, as `settings.firstFeatureGuide` now reads. */
  firstFeatureGuide: FirstFeatureGuide,
});
export type ProjectFirstFeatureGuideResult = typeof ProjectFirstFeatureGuideResult.Type;
export const ProjectMemoryReadInput = Schema.Struct({
  projectId: ProjectId,
  name: ProjectMemoryName,
});
export const ProjectMemoryWriteInput = Schema.Struct({
  ...ProjectMemoryReadInput.fields,
  content: Schema.String.check(Schema.isMaxLength(PROJECT_MEMORY_FILE_BYTES)),
  expectedRevision: Schema.NullOr(NonNegativeInt),
});
export type ProjectMemoryWriteInput = typeof ProjectMemoryWriteInput.Type;
export const ProjectMemoryDeleteInput = Schema.Struct({
  ...ProjectMemoryReadInput.fields,
  expectedRevision: NonNegativeInt,
});
export const ProjectMemoryDeleteResult = Schema.Struct({ deleted: Schema.Literal(true) });
export const ProjectCoordinatorStartInput = Schema.Struct({
  projectId: ProjectId,
  commandId: CommandId,
  prompt: Schema.optional(Schema.String.check(Schema.isMaxLength(32_000))),
});
export type ProjectCoordinatorStartInput = typeof ProjectCoordinatorStartInput.Type;
export const ProjectCoordinatorSendInput = Schema.Struct({
  projectId: ProjectId,
  commandId: CommandId,
  prompt: Schema.String.check(Schema.isMaxLength(32_000)),
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  sourceThreadId: Schema.optional(ThreadId),
  /** The words were said aloud; `prompt` holds them without any note (1886). */
  spoken: Schema.optional(SpokenMessageOrigin),
  /**
   * A retry: read the coordinator's providers afresh (sign-in and usage)
   * before choosing where the turn runs, past any cached limit or sign-out.
   */
  recheck: Schema.optional(Schema.Literal(true)),
});
export type ProjectCoordinatorSendInput = typeof ProjectCoordinatorSendInput.Type;
/** Where a coordinator turn was sent, and why when it is not the saved model. */
export const ProjectCoordinatorRouting = Schema.Struct({
  selection: ModelSelection,
  /** The reason the host chose it; "saved" when it is the project's saved model. */
  reason: Schema.String,
  /** The host read the providers afresh before choosing. */
  rechecked: Schema.Boolean,
});
export type ProjectCoordinatorRouting = typeof ProjectCoordinatorRouting.Type;
export const ProjectCoordinatorResult = Schema.Struct({
  threadId: ThreadId,
  created: Schema.Boolean,
  routing: Schema.optional(ProjectCoordinatorRouting),
});
export type ProjectCoordinatorResult = typeof ProjectCoordinatorResult.Type;
export class ProjectWorkspaceError extends Schema.TaggedError<ProjectWorkspaceError>()(
  "ProjectWorkspaceError",
  {
    code: Schema.Literals([
      "not_found",
      "conflict",
      "invalid",
      "empty_message",
      "invalid_attachments",
      "attachment_unavailable",
      "attachment_limit",
      "invalid_coordinator",
      "invalid_source_thread",
      "paused",
      "archived",
      "model_required",
      "provider_unavailable",
      "coordinator_tools_required",
      "unsupported_provider",
      "busy",
      "transferred",
      "update_in_progress",
      "operation_failed",
      "moving",
    ]),
    projectId: ProjectId,
    /** With `update_in_progress`: the update is installed and its release is being checked. */
    verifying: Schema.optional(Schema.Boolean),
    /** With `provider_unavailable` or `invalid`: what cannot be done and why, in a sentence or two. */
    detail: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    const messages = {
      not_found: "The project or memory file is no longer available.",
      conflict: "This project changed elsewhere. Reload before saving.",
      invalid:
        this.detail ??
        "The project memory name or content is invalid, or the project is at its memory limit (256 KiB per file, 16 MiB and 4,096 files per project).",
      empty_message: "Enter a message or attach a file before sending to the coordinator.",
      invalid_attachments:
        "These attachments cannot be sent. Attach the files again, then retry your message.",
      attachment_unavailable:
        "These uploaded files have expired or cannot be read. Restore or attach them again, then retry your message.",
      attachment_limit: `The attachments exceed message limits. Use up to ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS} files, including ${PROVIDER_SEND_TURN_MAX_IMAGES} images (${PROVIDER_SEND_TURN_MAX_IMAGE_BYTES / 1_048_576} MiB each, ${PROVIDER_SEND_TURN_MAX_TOTAL_IMAGE_BYTES / 1_048_576} MiB total), and ${PROVIDER_SEND_TURN_MAX_FILE_BYTES / 1_048_576} MiB per file. Reduce the count or size and retry.`,
      invalid_coordinator:
        "This project's coordinator thread is no longer available. Reload the project before sending.",
      invalid_source_thread:
        "The selected worker is no longer available in this project. Choose a current project thread before sending.",
      paused: "This project is paused. Resume it before starting work.",
      archived: "This project is archived. Restore it before starting work.",
      model_required:
        "Connect a provider in Settings > Providers, then choose a coordinator model or a default project model.",
      provider_unavailable:
        this.detail ??
        "The coordinator provider is unavailable. Enable it, install its CLI and sign in under Settings > Providers, or choose another coordinator model.",
      coordinator_tools_required:
        "This model cannot call tools to coordinate work. Choose a coordinator model with tool support.",
      unsupported_provider:
        "This provider cannot use additional project folders under the current permissions. Use Codex, Claude or Muse Code, or an ACP provider already running with Full access and no restrictive sandbox or approval override.",
      busy: "Finish or stop active project work before deleting the project.",
      transferred:
        "This coordinator handed off ownership. Open its successor; an uncertain transfer must be retried with the same handoff.",
      update_in_progress:
        this.verifying === true
          ? SERVICE_UPDATE_VERIFYING_MESSAGE
          : SERVICE_UPDATE_IN_PROGRESS_MESSAGE,
      operation_failed: "The project operation failed. Reload and try again.",
      moving:
        "This project is moving to another machine, so its memory is read-only until the move finishes. Save the change on the machine it moves to.",
    };
    return messages[this.code];
  }
}

// The card's own schema, exported with the snapshot that carries it.
export * from "./specweaveSetupRequest.ts";
