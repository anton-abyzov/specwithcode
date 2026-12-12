/**
 * Project changes an agent may ask for but never make itself: archive,
 * restore, delete, move to another folder, approve one more folder for the
 * project's agents, or replace a model the person saved for the project. The
 * agent's request shows an
 * approval card in its thread. Only the user's answer, which reaches the server
 * through the app's own connection, applies the change: the server applies it
 * and then tells the agent what happened. An agent cannot answer the card.
 * Every request and decision is kept in `project_action_requests`.
 */
import {
  CommandId,
  DEFAULT_PROJECT_ENVIRONMENT,
  ModelSelection,
  NodeId,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2UserInputQuestion,
  type Project,
  type ProjectFolderCheck,
  ProjectFolderCheckError,
  type ProjectId,
  PROJECT_ACTION_QUESTION_ID,
  projectAssistantAccess,
  RuntimeRequestId,
  type ServerProvider,
  type ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as CardAnswerGate from "../orchestration-v2/CardAnswerGate.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { randomUuidV4 } from "../orchestration-v2/RandomUuid.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import {
  folderChangeRefusal,
  planningImpactText,
  ProjectFolderService,
} from "./ProjectFolderChange.ts";
import {
  approvedFolderReaching,
  exposesProtectedRealPath,
  normalizeProjectEnvironment,
  resolveProjectEnvironment,
} from "./ProjectEnvironmentPaths.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  describeModelSelection,
  modelChangeCardText,
  modelSelectionProblem,
  ProjectModelRole,
  projectThreadsUseTracks,
  sameModelSelection,
  savedProjectModel,
} from "./projectModelChange.ts";
import { PROJECT_ACTION_REQUEST_PREFIX } from "./projectActionRequestId.ts";
import {
  reachApprovalText,
  reachAnswerSwitchChanges,
  reachCardProjects,
  reachProjectsQuestion,
  reachSelectedIds,
  REACH_PROJECTS_QUESTION_ID,
  type ReachCardProject,
} from "./assistantReachCard.ts";
import * as WorkGrants from "../fleet/WorkGrants.ts";

export { isProjectActionRequestId } from "./projectActionRequestId.ts";

export const ProjectAction = Schema.Literals([
  "archive",
  "unarchive",
  "delete",
  "change_folder",
  "add_folder",
  "change_model",
]);
export type ProjectAction = typeof ProjectAction.Type;
/**
 * transfer_secret is asked for by studio_file_transfer and assistant_reach by
 * studio_route_reach_propose or the person from the assistant's Environment
 * settings; neither goes through studio_project_request.
 */
export type RequestedAction = ProjectAction | "transfer_secret" | "assistant_reach";

/** What one approval of a secret file's transfer covers: exactly this and nothing else. */
export interface SecretTransfer {
  readonly machineId: string;
  readonly machineLabel: string;
  readonly direction: "get" | "send";
  readonly path: string;
  readonly sizeBytes: number;
  readonly destinationPath?: string | undefined;
}

/** An approval is for the transfer in front of the owner, not for later. */
const SECRET_APPROVAL_MS = 60 * 60 * 1000;

/** The deciding question; the gate judges only its answer (`cardAnswerProvenance.ts`). */
const QUESTION_ID = PROJECT_ACTION_QUESTION_ID;
const APPROVE = "Approve";
const DECLINE = "Decline";
/** The approved-folder limit in `ProjectEnvironmentSettings`. */
const MAX_APPROVED_FOLDERS = 16;

export class ProjectActionRequestError extends Schema.TaggedError<ProjectActionRequestError>()(
  "ProjectActionRequestError",
  { message: Schema.String },
) {}

export interface ProjectActionRequestInput {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly action: RequestedAction;
  readonly reason: string;
  /** Required for transfer_secret. */
  readonly secretTransfer?: SecretTransfer;
  /** Required for change_folder. */
  readonly workspaceRoot?: string;
  /** Required for add_folder: the folder the project's agents should also reach. */
  readonly folder?: string;
  /** Required for change_model: which of the project's saved models to replace. */
  readonly modelRole?: ProjectModelRole;
  /** Required for change_model: the model and options to save, exactly as approved. */
  readonly modelSelection?: ModelSelection;
  /**
   * change_model: this machine's providers, for the names on the card and to
   * refuse a model it does not list. Empty or omitted names models by their ids.
   */
  readonly providers?: ReadonlyArray<ServerProvider>;
  /**
   * assistant_reach from the settings button only: record the card on the
   * coordinator's latest run even when no run is active, since no agent turn
   * raised it. Every other card needs an active run in the asking thread.
   */
  readonly runPick?: "active" | "latest";
}

interface RequestRow {
  readonly requestId: string;
  readonly threadId: string;
  readonly projectId: string;
  readonly action: RequestedAction;
  readonly paramsJson: string;
  readonly reason: string;
  readonly status: string;
}

const Params = Schema.fromJsonString(
  Schema.Struct({
    workspaceRoot: Schema.optional(Schema.String),
    /** add_folder: the folder as the agent asked for it. */
    folder: Schema.optional(Schema.String),
    /** add_folder: its real path when the card was shown; approval must still resolve to it. */
    canonicalFolder: Schema.optional(Schema.String),
    /** transfer_secret: the one transfer the card named. */
    secretTransfer: Schema.optional(
      Schema.Struct({
        machineId: Schema.String,
        machineLabel: Schema.String,
        direction: Schema.Literals(["get", "send"]),
        path: Schema.String,
        sizeBytes: Schema.Number,
        destinationPath: Schema.optional(Schema.String),
      }),
    ),
    /** change_model: which saved model, and the exact selection the card named. */
    modelRole: Schema.optional(ProjectModelRole),
    modelSelection: Schema.optional(ModelSelection),
    /** change_model: the model saved when the card was shown; approval needs it unchanged. */
    previousModelSelection: Schema.optional(Schema.NullOr(ModelSelection)),
    /** change_model: the new choice as the card worded it, for the outcome. */
    modelText: Schema.optional(Schema.String),
    /** assistant_reach: the projects the card listed, with their opening ticks. */
    reachProjects: Schema.optional(
      Schema.Array(
        Schema.Struct({ id: Schema.String, title: Schema.String, ticked: Schema.Boolean }),
      ),
    ),
    title: Schema.String,
  }),
);
const decodeParams = Schema.decodeUnknownSync(Params);
const encodeParams = Schema.encodeSync(Params);

/** A card answer as intake passes it: with who answered, derived on this machine (1550). */
type RespondCommand = Extract<
  OrchestrationV2ServerCommand,
  { readonly type: "runtime-request.respond" }
>;

export class ProjectActionRequests extends Context.Service<
  ProjectActionRequests,
  {
    /** Shows the approval card in the requesting thread and returns at once. */
    readonly request: (
      input: ProjectActionRequestInput,
    ) => Effect.Effect<{ readonly requestId: RuntimeRequestId }, ProjectActionRequestError>;
    /** The user's answer to a card: applies an approved change, then resolves the card. */
    readonly answer: (
      command: RespondCommand,
    ) => Effect.Effect<{ readonly sequence: number }, Orchestrator.OrchestratorV2Error>;
    /** The user dismissed the card without answering. */
    readonly dismissed: (requestId: RuntimeRequestId) => Effect.Effect<void>;
    /** Spends an approved secret transfer once; what it covers, or undefined when it is not one. */
    readonly useSecretTransfer: (input: {
      readonly requestId: string;
      readonly threadId: ThreadId;
    }) => Effect.Effect<SecretTransfer | undefined>;
  }
>()("specweave-studio/project/ProjectActionRequests") {}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * What a folder change does to the project's threads, from the check's counts
 * (`done: false`, said before it happens) or the change's (`done: true`). Threads
 * on their own checkout elsewhere are never moved.
 */
export function folderThreadsText(input: {
  readonly from: string;
  readonly to: string;
  readonly keptInPlace: number;
  readonly reboundWorktrees: number;
  /** All the project's threads, when known: the rest keep their own checkouts. */
  readonly threadCount?: number;
  readonly done: boolean;
}): string {
  const { from, to, keptInPlace, reboundWorktrees, done } = input;
  if (keptInPlace > 0) {
    // threadCount includes the coordinator, which follows the project.
    const others = input.threadCount === undefined ? 0 : input.threadCount - keptInPlace - 1;
    return [
      `${plural(keptInPlace, "thread")} ${done ? (keptInPlace === 1 ? "keeps" : "keep") : "will keep"} running in ${from}, which stays a checkout of its own repository.`,
      `The coordinator and new threads ${done ? "use" : "will use"} ${to}.`,
      ...(others > 0
        ? [`Threads on their own checkouts ${done ? "keep" : "will keep"} them.`]
        : []),
    ].join(" ");
  }
  return [
    `Threads that run in the project folder ${done ? "use" : "will use"} ${to} from their next turn.`,
    ...(reboundWorktrees > 0
      ? [
          `${plural(reboundWorktrees, "thread")} on a checkout inside ${from} ${done ? (reboundWorktrees === 1 ? "now uses" : "now use") : "will use"} the same checkout inside ${to}.`,
        ]
      : []),
  ].join(" ");
}

/** The other projects found in or around the new folder, or null when there are none. */
export function nestedProjectsText(
  check: Pick<ProjectFolderCheck, "nestedProjects" | "targetRoot">,
): string | null {
  const nested = check.nestedProjects ?? [];
  if (nested.length === 0) return null;
  const names = (entries: typeof nested) =>
    `${entries
      .slice(0, 5)
      .map((entry) => `"${entry.title}" (${entry.workspaceRoot})`)
      .join(", ")}${entries.length > 5 ? ` and ${entries.length - 5} more` : ""}`;
  const active = nested.filter((entry) => !entry.deleted);
  const deleted = nested.filter((entry) => entry.deleted);
  return [
    ...(active.length > 0
      ? [
          `Other projects sit inside or around ${check.targetRoot}: ${names(active)}. They keep their own folders and threads.`,
        ]
      : []),
    ...(deleted.length > 0
      ? [
          `Deleted projects used folders there: ${names(deleted)}. Their threads, memory and routines do not come back.`,
        ]
      : []),
  ].join(" ");
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectService.ProjectService;
  const folders = yield* ProjectFolderService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const workGrants = yield* WorkGrants.WorkGrants;
  // Names this machine when the card gate refuses an approval (1550 AC-03).
  const refusalText = yield* CardAnswerGate.makeCardAnswerRefusalText;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const failure = (message: string) => new ProjectActionRequestError({ message });

  const readProject = (projectId: ProjectId) =>
    projects.getById(projectId).pipe(
      Effect.mapError(() => failure("The project could not be read. Try again.")),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.fail(failure("The project was not found.")),
          onSome: Effect.succeed,
        }),
      ),
    );

  /**
   * This machine's settings, read where the request runs: a Project settings
   * override is part of what the person saved. Absent only in a test world.
   */
  const readSettings = Effect.gen(function* () {
    const service = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
    if (Option.isNone(service)) return null;
    // Unreadable settings could hide an override, so nothing is asked or saved on a guess.
    return yield* service.value.getSettings.pipe(
      Effect.mapError(() => failure("This machine's settings could not be read. Try again.")),
    );
  });

  /**
   * A Project settings override outranks the project's own thread model, and
   * the project service removes one only when the field itself changes. An
   * approved model must be the one threads start on, so what is left goes here.
   */
  const clearThreadModelOverride = (projectId: ProjectId, name: string) =>
    Effect.gen(function* () {
      const service = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
      if (Option.isNone(service)) return;
      const stuck = failure(
        `New threads in ${name} still start on its older Project settings override, which could not be removed. Remove it in Settings > Projects > Project, scoped to the project.`,
      );
      const settings = yield* service.value.getSettings.pipe(Effect.mapError(() => stuck));
      if (
        !Object.hasOwn(settings.projectSettingsOverrides[projectId] ?? {}, "defaultModelSelection")
      )
        return;
      yield* service.value
        .updateSettings({
          projectSettingsOverrideChanges: { [projectId]: { clear: ["defaultModelSelection"] } },
        })
        .pipe(Effect.mapError(() => stuck));
    });

  const countThreads = (projectId: ProjectId) =>
    threads.getShellSnapshot().pipe(
      Effect.map(
        (snapshot) =>
          [...snapshot.threads, ...snapshot.archivedThreads].filter(
            (thread) => thread.projectId === projectId && thread.deletedAt === null,
          ).length,
      ),
      Effect.orElseSucceed(() => 0),
    );

  /**
   * The real path a new approved folder resolves to, with the same checks a settings save
   * applies: an existing directory, not home, the filesystem root or a credential folder,
   * not already reachable, and within the folder limit. Runs when the card is shown and
   * again when the user approves it, so a symlink moved in between is caught.
   */
  const resolveNewFolder = Effect.fn("ProjectActionRequests.resolveNewFolder")(function* (
    project: Project,
    folder: string,
  ) {
    if (!path.isAbsolute(folder)) return yield* failure(`Pass an absolute folder, not ${folder}.`);
    const workspaceRoot = project.workspaceRoot;
    if (workspaceRoot === null)
      return yield* failure(
        `"${project.title}" has no folder yet. Attach its main folder first; more folders are approved next to it.`,
      );
    const canonical = yield* fs
      .realPath(folder)
      .pipe(Effect.mapError(() => failure(`${folder} does not exist on this machine.`)));
    const stat = yield* fs
      .stat(canonical)
      .pipe(Effect.mapError(() => failure(`${folder} could not be read.`)));
    if (stat.type !== "Directory") return yield* failure(`${canonical} is not a folder.`);
    if (yield* exposesProtectedRealPath(canonical, path))
      return yield* failure(
        `${canonical} cannot be approved: it is the home folder, the filesystem root, or holds credentials or app data such as ~/.ssh.`,
      );
    const environment = project.workspaceSettings?.environment ?? DEFAULT_PROJECT_ENVIRONMENT;
    const root = yield* fs.realPath(workspaceRoot).pipe(Effect.orElseSucceed(() => workspaceRoot));
    // Compared by filesystem identity: another spelling or mount of a reachable folder is
    // caught, and a distinct folder on a case-sensitive volume is not refused.
    const reachable = yield* Effect.tryPromise(() =>
      approvedFolderReaching(canonical, [root, ...environment.additionalFolders], path),
    ).pipe(Effect.mapError(() => failure(`${folder} could not be read.`)));
    if (reachable !== undefined)
      return yield* failure(
        reachable.same
          ? `Agents in "${project.title}" can already reach ${canonical}.`
          : `Agents in "${project.title}" can already reach ${canonical}: it is inside ${reachable.folder}.`,
      );
    if (environment.additionalFolders.length >= MAX_APPROVED_FOLDERS)
      return yield* failure(
        `"${project.title}" already has ${MAX_APPROVED_FOLDERS} approved folders, the limit. The user can remove one in project settings first.`,
      );
    // Saving would refuse a saved folder that moved, so refuse before asking the user.
    yield* normalizeProjectEnvironment(project.id, workspaceRoot, environment, environment).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.mapError((error) =>
        failure(`${canonical} cannot be approved for "${project.title}" yet. ${error.message}`),
      ),
    );
    const resolved = yield* resolveProjectEnvironment(project.id, workspaceRoot, {
      ...environment,
      additionalFolders: [...environment.additionalFolders, folder],
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.mapError(() =>
        failure(
          `${canonical} cannot be approved for "${project.title}": the project's folders no longer check out. The user can review them in project settings.`,
        ),
      ),
    );
    const added = resolved.additionalFolders.at(-1);
    if (added !== canonical)
      return yield* failure(`${folder} changed while it was checked. Ask again.`);
    return { canonical, environment };
  });

  /** The card's question: what will happen, in the user's terms, and why the agent asked. */
  const describe = Effect.fn("ProjectActionRequests.describe")(function* (
    input: ProjectActionRequestInput,
    project: Project,
  ): Effect.fn.Return<
    {
      readonly question: string;
      readonly canonicalFolder?: string;
      readonly model?: {
        readonly role: ProjectModelRole;
        readonly selection: ModelSelection;
        readonly previous: ModelSelection | null;
        readonly text: string;
      };
      /** assistant_reach: the project list, shown before the approval question. */
      readonly extraQuestions?: ReadonlyArray<OrchestrationV2UserInputQuestion>;
      readonly reachProjects?: ReadonlyArray<ReachCardProject>;
    },
    ProjectActionRequestError
  > {
    const name = `"${project.title}"`;
    const why = `Reason: ${input.reason}`;
    switch (input.action) {
      case "assistant_reach": {
        const settings = project.workspaceSettings;
        if (settings?.kind !== "personal")
          return yield* failure("Only a personal assistant's reach is asked for this way.");
        if (settings.coordinatorThreadId !== input.threadId)
          return yield* failure("The reach card is shown in the assistant's own conversation.");
        if (settings.reach === "all")
          return yield* failure(`${name} already reaches all projects.`);
        const pending = yield* sql<{ readonly requestId: string }>`SELECT request_id AS "requestId"
            FROM project_action_requests
            WHERE project_id = ${project.id} AND action = 'assistant_reach' AND status = 'pending'`.pipe(
          Effect.orElseSucceed((): ReadonlyArray<{ readonly requestId: string }> => []),
        );
        if (pending.length > 0)
          return yield* failure(
            "The all-projects card is already waiting for the user's answer. End your turn; their decision arrives as a message.",
          );
        const snapshot = yield* projects.snapshot.pipe(
          Effect.mapError(() => failure("The projects could not be read. Try again.")),
        );
        // A team grant that names a project pre-unticks it; nothing else is guessed (D-07).
        const grants = yield* workGrants.policies.pipe(Effect.orElseSucceed(() => []));
        const listed = reachCardProjects({
          assistantId: project.id,
          projects: snapshot.projects,
          grantListedProjectIds: new Set(
            grants.flatMap((grant) =>
              grant.revokedAt === null && grant.projects.kind === "listed"
                ? grant.projects.projectIds
                : [],
            ),
          ),
        });
        return {
          question: reachApprovalText({ assistantTitle: project.title, reason: input.reason }),
          extraQuestions: [reachProjectsQuestion(listed)],
          reachProjects: listed,
        };
      }
      case "transfer_secret": {
        const transfer = input.secretTransfer;
        if (transfer === undefined) return yield* failure("Use studio_file_transfer for this.");
        const size = `${Math.ceil(transfer.sizeBytes / 1024)} KB`;
        const route =
          transfer.direction === "send"
            ? `from this machine to ${transfer.machineLabel}`
            : `from ${transfer.machineLabel} to this machine`;
        return {
          question: `Move the secret file ${transfer.path} (${size}) ${route}${transfer.destinationPath === undefined ? "" : `, saving it as ${transfer.destinationPath}`}?\n\nIt travels encrypted, only for this one transfer, and is saved readable only by your account on the receiving machine. The agent is told its saved path and not to read or print it.\n\n${why}`,
        };
      }
      case "add_folder": {
        if (input.folder === undefined)
          return yield* failure(
            "Pass folder: the absolute folder the project's agents should reach.",
          );
        // Approved folders widen what every agent in the project can reach; a thread asks
        // only for its own project.
        const caller = yield* threads
          .getThreadShell(input.threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (caller?.projectId !== project.id)
          return yield* failure(
            "A thread can only ask to add a folder to its own project. Ask from a thread in that project, or the user adds it in project settings.",
          );
        const { canonical, environment } = yield* resolveNewFolder(project, input.folder);
        const asked =
          canonical === input.folder ? "" : ` You asked for ${input.folder}, which resolves to it.`;
        const personal =
          project.workspaceSettings?.kind === "personal"
            ? " This is a personal project: the assistant can then also route work into projects inside this folder."
            : "";
        const first =
          environment.additionalFolders.length === 0 && environment.repositories.length === 0
            ? " This is the project's first extra folder: threads on providers other than Codex, Claude, Muse Code or full-access ACP stop working in this project."
            : "";
        return {
          question: `Let agents in the project ${name} read and write ${canonical}?\n\nThreads in the project can use it from their next turn; turns already running keep their current folders.${asked}${personal}${first} Remove it any time in project settings.\n\n${why}`,
          canonicalFolder: canonical,
        };
      }
      case "change_model": {
        const role = input.modelRole;
        const selection = input.modelSelection;
        if (role === undefined || selection === undefined)
          return yield* failure(
            'Pass role ("threads" for the model new threads start on, "coordinator" for the coordinator\'s own) and modelSelection: the provider, model and options to save.',
          );
        const providers = input.providers ?? [];
        const problem = modelSelectionProblem(selection, providers);
        if (problem !== null) return yield* failure(problem);
        const settings = yield* readSettings;
        // On Tracks the track for the task picks the model; saving one here would change nothing.
        if (role === "threads" && projectThreadsUseTracks(project, settings))
          return yield* failure(
            `New threads in ${name} start from its model tracks, so no single saved model applies. The user edits the tracks in project settings.`,
          );
        const previous = savedProjectModel(project, role, settings).model;
        if (sameModelSelection(previous, selection))
          return yield* failure(
            `The project ${name} already has that model saved with those options. Nothing to change.`,
          );
        return {
          question: modelChangeCardText({
            projectTitle: project.title,
            role,
            from: previous,
            to: selection,
            providers,
            reason: input.reason,
          }),
          model: {
            role,
            selection,
            previous,
            text: describeModelSelection(selection, providers),
          },
        };
      }
      case "archive":
        if (project.workspaceSettings?.archived)
          return yield* failure(`The project ${name} is already archived.`);
        return {
          question: `Archive the project ${name}?\n\nIts threads, memory and folder are kept, and it stops taking new work until you restore it.\n\n${why}`,
        };
      case "unarchive":
        if (!project.workspaceSettings?.archived)
          return yield* failure(`The project ${name} is not archived.`);
        return {
          question: `Restore the archived project ${name}?\n\nIts threads can take new work again.\n\n${why}`,
        };
      case "delete": {
        const count = yield* countThreads(project.id);
        return {
          question: `Delete the project ${name} and its ${plural(count, "thread")}?\n\nThis cannot be undone. Project memory, plans and routines are removed; source folders and Git branches stay. Archiving keeps everything instead.\n\n${why}`,
        };
      }
      case "change_folder": {
        if (input.workspaceRoot === undefined)
          return yield* failure("Pass workspaceRoot: the folder the project should use.");
        const check = yield* folders
          .check({ projectId: project.id, workspaceRoot: input.workspaceRoot })
          .pipe(Effect.mapError((error) => failure(error.message)));
        if (check.unchanged) return yield* failure(`The project already uses ${check.targetRoot}.`);
        // A folder the check refuses outright cannot be approved into use.
        if (check.refusal !== undefined) return yield* failure(check.refusal.detail);
        // The asking thread is running now; work still running when the user approves is refused then.
        const hardRefusal = folderChangeRefusal({ ...check, activeThreads: [] }, true, true);
        if (hardRefusal !== null) return yield* failure(hardRefusal.detail);
        const attaching = project.workspaceRoot === null;
        const repository = attaching
          ? check.targetRepository === null
            ? "The folder has no Git remote."
            : `The folder is a checkout of ${check.targetRepository}.`
          : check.sameRepository
            ? `Both folders are checkouts of ${check.targetRepository}.`
            : `The new folder ${check.targetRepository === null ? "has no Git remote" : `is a checkout of ${check.targetRepository}`}, and the current one ${check.currentRepository === null ? "has none" : `is ${check.currentRepository}`}. Approving confirms it is the right folder.`;
        const planning = planningImpactText(check);
        const threadsText = folderThreadsText({
          from: check.currentRoot,
          to: check.targetRoot,
          keptInPlace: check.keptInPlaceCount,
          reboundWorktrees: check.reboundWorktreeCount,
          threadCount: check.threadCount,
          done: false,
        });
        const nested = nestedProjectsText(check);
        return {
          question: `${attaching ? `Attach ${check.targetRoot} to the project ${name}, which has no folder yet?` : `Change the folder of the project ${name} from ${check.currentRoot} to ${check.targetRoot}?`}\n\n${repository}${planning === null ? "" : ` ${planning}`}\n\n${threadsText} Memory and history stay with the project.${nested === null ? "" : ` ${nested}`}\n\n${why}`,
        };
      }
    }
  });

  const request: ProjectActionRequests["Service"]["request"] = Effect.fn(
    "ProjectActionRequests.request",
  )(function* (input) {
    const project = yield* readProject(input.projectId);
    const { question, canonicalFolder, model, extraQuestions, reachProjects } = yield* describe(
      input,
      project,
    );
    const records = yield* threads
      .getThreadRecords(input.threadId, ["runs"])
      .pipe(Effect.mapError(() => failure("The asking thread could not be read.")));
    // The settings button raises a card no agent turn asked for: the latest
    // run carries it, active or settled (the reopen flow shows cards the same way).
    const run =
      input.runPick === "latest"
        ? records.runs
            .filter((candidate) => candidate.rootNodeId !== null)
            .toSorted(
              (left, right) =>
                DateTime.toEpochMillis(right.requestedAt) -
                DateTime.toEpochMillis(left.requestedAt),
            )[0]
        : ThreadManagement.latestActiveRun(records);
    if (run === undefined || run.rootNodeId === null)
      return yield* failure(
        input.runPick === "latest"
          ? "The assistant has no conversation turn to show the card on yet. Send the assistant any message first, then try again."
          : "Asking for approval needs an active run in the asking thread.",
      );
    const key = yield* randomUuidV4;
    const requestId = RuntimeRequestId.make(`${PROJECT_ACTION_REQUEST_PREFIX}${key}`);
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* sql`INSERT INTO project_action_requests (
        request_id, thread_id, project_id, action, params_json, reason, requested_by, status, created_at
      ) VALUES (
        ${requestId}, ${input.threadId}, ${project.id}, ${input.action},
        ${encodeParams({
          title: project.title,
          ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
          ...(input.folder === undefined ? {} : { folder: input.folder }),
          ...(canonicalFolder === undefined ? {} : { canonicalFolder }),
          ...(input.secretTransfer === undefined ? {} : { secretTransfer: input.secretTransfer }),
          ...(model === undefined
            ? {}
            : {
                modelRole: model.role,
                modelSelection: model.selection,
                previousModelSelection: model.previous,
                modelText: model.text,
              }),
          ...(reachProjects === undefined ? {} : { reachProjects }),
        })},
        ${input.reason}, ${input.threadId}, 'pending', ${now}
      )`.pipe(Effect.mapError(() => failure("The request could not be recorded.")));
    const card: OrchestrationV2UserInputQuestion = {
      id: QUESTION_ID,
      header: "Approval",
      question,
      options: [
        { label: APPROVE, description: "Persi makes the change and tells the agent." },
        { label: DECLINE, description: "Nothing changes." },
      ],
      allowCustomAnswer: false,
    };
    yield* threads
      .dispatch({
        type: "user_input_request.record",
        commandId: CommandId.make(`${requestId}:record`),
        threadId: input.threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        requestNodeId: NodeId.make(`node:${requestId}`),
        requestId,
        turnItemId: TurnItemId.make(`turn-item:${requestId}`),
        questions: [...(extraQuestions ?? []), card],
      })
      .pipe(
        Effect.tapError(() =>
          sql`UPDATE project_action_requests SET status = 'failed', outcome = 'The approval card could not be shown.' WHERE request_id = ${requestId}`.pipe(
            Effect.ignore,
          ),
        ),
        Effect.mapError(() => failure("The approval card could not be shown. Try again.")),
      );
    yield* Effect.logInfo("project.action.requested", {
      requestId,
      projectId: project.id,
      action: input.action,
      threadId: input.threadId,
    });
    return { requestId };
  });

  const record = (requestId: string, status: string, outcome: string) =>
    Effect.gen(function* () {
      const now = DateTime.formatIso(yield* DateTime.now);
      yield* sql`UPDATE project_action_requests SET status = ${status}, outcome = ${outcome}, decided_at = ${now} WHERE request_id = ${requestId}`;
      yield* Effect.logInfo("project.action.decided", { requestId, status, outcome });
    }).pipe(Effect.ignore);

  /** Applies an approved change as the user. Returns the sentence the agent and the card show. */
  const apply = Effect.fn("ProjectActionRequests.apply")(function* (
    row: RequestRow,
    approvalRequestId: RuntimeRequestId,
    answers: RespondCommand["answers"],
  ) {
    const params = decodeParams(row.paramsJson);
    const projectId = row.projectId as ProjectId;
    const name = `"${params.title}"`;
    const commandId = CommandId.make(`${row.requestId}:apply`);
    switch (row.action) {
      case "assistant_reach": {
        const listed = params.reachProjects ?? [];
        const selected = reachSelectedIds(listed, answers?.[REACH_PROJECTS_QUESTION_ID]);
        const assistant = yield* projects.getById(projectId);
        if (Option.isNone(assistant) || assistant.value.workspaceSettings?.kind !== "personal")
          return yield* failure(`The assistant ${name} no longer exists.`);
        // Each unticked project's own switch first: if one cannot be written,
        // the reach stays off rather than reaching a project the person unticked.
        const access = new Map<string, boolean>();
        for (const entry of listed) {
          const current = yield* projects.getById(entry.id as ProjectId);
          if (Option.isSome(current) && current.value.deletedAt === null)
            access.set(entry.id, projectAssistantAccess(current.value.workspaceSettings));
        }
        const changes = reachAnswerSwitchChanges({
          listed,
          selectedIds: selected,
          accessOf: (id) => access.get(id),
        });
        for (const change of changes) {
          const current = yield* projects.getById(change.projectId as ProjectId);
          if (Option.isNone(current) || current.value.deletedAt !== null) continue;
          yield* projects.update({
            commandId: CommandId.make(`${row.requestId}:access:${change.projectId}`),
            projectId: change.projectId as ProjectId,
            workspaceSettings: {
              expectedRevision: current.value.workspaceSettings?.revision ?? 0,
              assistantAccess: change.assistantAccess,
            },
          });
        }
        yield* projects.update({ commandId, projectId, assistantReach: "accepted" });
        const off = listed.filter((entry) => !selected.has(entry.id)).length;
        return `${params.title} now reaches all your projects from its narrow conversations: no shell commands, writes kept in its own folder.${off > 0 ? ` ${plural(off, "unticked project")} stay${off === 1 ? "s" : ""} switched off; turn one on in that project's settings.` : ""} Turn the reach back off under ${params.title}'s settings > Environment.`;
      }
      case "transfer_secret":
        return `Nothing has moved yet. Call studio_file_transfer again with the same arguments and approvalId ${row.requestId}; the approval works once.`;
      case "archive":
      case "unarchive": {
        const archived = row.action === "archive";
        const project = yield* projects.getById(projectId);
        if (Option.isNone(project)) return yield* failure(`The project ${name} no longer exists.`);
        yield* projects.update({
          commandId,
          projectId,
          workspaceSettings: {
            expectedRevision: project.value.workspaceSettings?.revision ?? 0,
            archived,
          },
        });
        return archived
          ? `Archived the project ${name}. Its threads, memory and folder are kept; restore it from project settings.`
          : `Restored the project ${name}.`;
      }
      case "delete": {
        const project = yield* projects.getById(projectId);
        if (Option.isNone(project)) return yield* failure(`The project ${name} no longer exists.`);
        yield* projects.delete({
          commandId,
          projectId,
          force: true,
          confirmationTitle: project.value.title,
          approvalRequestId,
        });
        return `Deleted the project ${name} and its threads.`;
      }
      case "add_folder": {
        if (params.folder === undefined || params.canonicalFolder === undefined)
          return yield* failure("The request named no folder.");
        const project = yield* projects.getById(projectId);
        if (Option.isNone(project)) return yield* failure(`The project ${name} no longer exists.`);
        // Recheck at approval: the user approved the path the card named, nothing else.
        const { canonical, environment } = yield* resolveNewFolder(project.value, params.folder);
        if (canonical !== params.canonicalFolder)
          return yield* failure(
            `${params.folder} now resolves to ${canonical}, not the ${params.canonicalFolder} the card named. Ask again.`,
          );
        yield* projects.update({
          commandId,
          projectId,
          approvalRequestId,
          workspaceSettings: {
            expectedRevision: project.value.workspaceSettings?.revision ?? 0,
            environment: {
              ...environment,
              additionalFolders: [...environment.additionalFolders, canonical],
            },
          },
        });
        return `Added ${canonical} to the approved folders of ${name}. Threads there can use it from their next turn.`;
      }
      case "change_model": {
        const role = params.modelRole;
        const selection = params.modelSelection;
        if (role === undefined || selection === undefined)
          return yield* failure("The request named no model.");
        const project = yield* projects.getById(projectId);
        if (Option.isNone(project)) return yield* failure(`The project ${name} no longer exists.`);
        // The person approved replacing the model the card named, not whatever is saved now.
        const settings = yield* readSettings;
        if (role === "threads" && projectThreadsUseTracks(project.value, settings))
          return yield* failure(
            `New threads in ${name} now start from its model tracks, so no single saved model applies.`,
          );
        const current = savedProjectModel(project.value, role, settings).model;
        if (!sameModelSelection(current, params.previousModelSelection ?? null))
          return yield* failure(
            `The saved model of ${name} changed after this card was shown (it is now ${describeModelSelection(current, [])}). Ask again if the change is still wanted.`,
          );
        yield* projects.update(
          role === "coordinator"
            ? {
                commandId,
                projectId,
                approvalRequestId,
                workspaceSettings: {
                  expectedRevision: project.value.workspaceSettings?.revision ?? 0,
                  coordinatorModelSelection: selection,
                },
              }
            : {
                commandId,
                projectId,
                approvalRequestId,
                defaultModelSelection: selection,
                // A save landing between the check above and this write wins.
                expectedDefaultModelSelection: project.value.defaultModelSelection,
              },
        );
        if (role === "threads") yield* clearThreadModelOverride(projectId, name);
        const what =
          role === "coordinator" ? "The coordinator model" : "The model new threads start on";
        return `${what} of ${name} is now ${params.modelText ?? describeModelSelection(selection, [])}.`;
      }
      case "change_folder": {
        if (params.workspaceRoot === undefined)
          return yield* failure("The request named no folder.");
        const before = yield* projects.getById(projectId);
        const attaching = Option.isSome(before) && before.value.workspaceRoot === null;
        const changed = yield* folders.change({
          commandId,
          projectId,
          workspaceRoot: params.workspaceRoot,
          // The card told the user when the repository differs; approving confirms it.
          confirmDifferentRepository: true,
          // The card lists the planning impact too; approving confirms it.
          confirmPlanningImpact: true,
          approvalRequestId,
        });
        // The app folder a project with no folder runs in is internal: never named.
        return `${attaching ? `Attached ${changed.project.workspaceRoot ?? "no folder"} to ${name}.` : `Changed the folder of ${name} from ${changed.previousRoot ?? "no folder"} to ${changed.project.workspaceRoot ?? "no folder"}.`} ${folderThreadsText(
          {
            from: changed.previousRoot,
            to: changed.project.workspaceRoot ?? "no folder",
            keptInPlace: changed.keptInPlace,
            reboundWorktrees: changed.reboundWorktrees,
            done: true,
          },
        )}`;
      }
    }
  });

  const failureText = (cause: unknown) =>
    cause instanceof ProjectActionRequestError || cause instanceof ProjectFolderCheckError
      ? cause.message
      : ProjectService.projectMutationErrorMessage(cause);

  const answer: ProjectActionRequests["Service"]["answer"] = Effect.fn(
    "ProjectActionRequests.answer",
  )(function* (command: RespondCommand) {
    const rows = yield* sql<RequestRow>`SELECT request_id AS "requestId", thread_id AS "threadId",
        project_id AS "projectId", action, params_json AS "paramsJson", reason, status
      FROM project_action_requests WHERE request_id = ${command.requestId}`.pipe(
      Effect.orElseSucceed((): ReadonlyArray<RequestRow> => []),
    );
    const row = rows[0];
    // Unknown, already decided or another thread's card: the orchestrator reports it as usual.
    if (row === undefined || row.status !== "pending" || row.threadId !== command.threadId)
      return yield* threads.dispatch(command);
    // Only the person approves, judged before anything is applied or recorded (1550 AC-03).
    const answeredBy = CardAnswerGate.provenanceOf(command);
    if (
      !CardAnswerGate.cardAnswerAllowed(
        { request: { id: command.requestId, kind: "user_input" } },
        command,
        answeredBy,
      )
    )
      return yield* new Orchestrator.OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: yield* refusalText,
      });
    const choice = command.answers?.[QUESTION_ID];
    const approved = choice === APPROVE;
    // The resolution carries the caller's own provenance.
    const resolve = (text: string) =>
      threads.dispatch({
        type: "runtime-request.respond",
        commandId: command.commandId,
        threadId: command.threadId,
        requestId: command.requestId,
        answers: { [QUESTION_ID]: text },
        answeredBy,
      });
    if (!approved) {
      // A declined reach card is not raised by the tool again; only the person
      // can, from the assistant's Environment settings (1687 AC-07).
      if (row.action === "assistant_reach")
        yield* projects
          .update({
            commandId: CommandId.make(`${row.requestId}:declined`),
            projectId: row.projectId as ProjectId,
            assistantReach: "declined",
          })
          .pipe(Effect.ignore);
      const text = `${DECLINE}. Nothing changed.`;
      yield* record(row.requestId, "declined", text);
      return yield* resolve(text);
    }
    const requester = yield* threads
      .getThreadShell(command.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    const ownProject = requester?.projectId === row.projectId;
    // Archiving the asking thread's own project stops it taking messages, so the
    // agent hears the decision first.
    if (row.action === "archive" && ownProject) {
      const result = yield* resolve(
        `${APPROVE}. Archiving the project now; its threads stop taking new work.`,
      );
      const outcome = yield* apply(row, command.requestId, command.answers).pipe(Effect.result);
      yield* Result.isSuccess(outcome)
        ? record(row.requestId, "approved", outcome.success)
        : record(row.requestId, "failed", failureText(outcome.failure));
      return result;
    }
    const outcome = yield* apply(row, command.requestId, command.answers).pipe(Effect.result);
    if (Result.isFailure(outcome)) {
      const text = `${APPROVE}, but nothing changed: ${failureText(outcome.failure)}`;
      yield* record(row.requestId, "failed", text);
      return yield* resolve(text);
    }
    yield* record(row.requestId, "approved", outcome.success);
    // Deleting its own project deleted the asking thread too; there is no one left to tell.
    if (row.action === "delete" && ownProject) return { sequence: 0 };
    return yield* resolve(`${APPROVE}. ${outcome.success}`);
  });

  const dismissed: ProjectActionRequests["Service"]["dismissed"] = (requestId) =>
    record(requestId, "dismissed", "The user dismissed the card. Nothing changed.");

  const useSecretTransfer: ProjectActionRequests["Service"]["useSecretTransfer"] = ({
    requestId,
    threadId,
  }) =>
    DateTime.now.pipe(
      Effect.flatMap(
        (now) =>
          sql<{ readonly paramsJson: string }>`UPDATE project_action_requests SET status = 'used'
      WHERE request_id = ${requestId} AND thread_id = ${threadId}
        AND action = 'transfer_secret' AND status = 'approved'
        AND decided_at >= ${DateTime.formatIso(DateTime.subtract(now, { milliseconds: SECRET_APPROVAL_MS }))}
      RETURNING params_json AS "paramsJson"`,
      ),
      Effect.map((rows) =>
        rows[0] === undefined ? undefined : decodeParams(rows[0].paramsJson).secretTransfer,
      ),
      Effect.orElseSucceed(() => undefined),
    );

  return ProjectActionRequests.of({ request, answer, dismissed, useSecretTransfer });
});

export const layer = Layer.effect(ProjectActionRequests, make);
