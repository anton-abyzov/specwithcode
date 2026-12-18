import { assertPersonalChatBoundary } from "../../personalChatBoundary.ts";
import {
  MessageId,
  ThreadId,
  OrchestratorMcpFailure,
  ProjectId,
  type ModelLane,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  type Project as ProjectRecord,
  type ProviderInstanceId,
  type ProviderModelTier,
  type ServerProvider,
  type TaskClass,
  type ThreadEnvMode,
} from "@specweave-studio/contracts";
import { launchTier, launchTierModel } from "../../launchTier.ts";
import { movedTrackUltracode, trackLaunchBaseline } from "@specweave-studio/shared/modelTracks";
import { sameRunModel } from "@specweave-studio/shared/threadModelIdentity";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as ServerSettings from "../../../serverSettings.ts";
import { formatStudioThreadLink } from "@specweave-studio/shared/studioThreadLinks";
import {
  isPersonalAssistantProject,
  PERSONAL_ASSISTANT_PRIVATE_MESSAGE,
} from "@specweave-studio/shared/personalAssistant";
import {
  modelSelectionEffortValue,
  resolveEffort,
  withEffortSelection,
} from "@specweave-studio/shared/effortLevel";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { lastingThreadTitle } from "../../../orchestration-v2/LastingThreadTitle.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadMessageIntake from "../../../orchestration-v2/ThreadMessageIntake.ts";
import type * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Claims from "../../../orchestration-v2/AttachmentClaims.ts";
import * as ProjectActionRequests from "../../../project/ProjectActionRequests.ts";
import { type ProjectModelRole } from "../../../project/projectModelChange.ts";
import * as ProjectLink from "../../../project/ProjectLink.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as ProviderAdapterRegistry from "../../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import { workerLaunchWithRoom } from "../../../project/WorkerLaunchRoom.ts";
import { namedLaunchOnTrackRow } from "../../../project/TrackRowUltracode.ts";
import {
  newWorkerModel,
  projectUsesTracks,
  workerModelUnderGrant,
} from "../../../project/ProjectDelegation.ts";
import { defaultWorkerModelSelection } from "@specweave-studio/shared/coordinatorDefault";
import {
  launchIncrementFields,
  resolveLaunchIncrement,
  withIncrementBrief,
} from "../../../project/launchIncrement.ts";
import {
  autoRoutingApplies,
  promptWithRoutingNote,
  routeWorkerTask,
  routedSelection,
  withStartEffort,
} from "../../../project/TaskRouting.ts";
import {
  assertAssistantMayRead,
  assertAssistantMayReadId,
  NARROW_CONVERSATION_PROVIDER_MESSAGE,
  NARROW_CONVERSATION_ROUTING_MESSAGE,
  refuseAssistantChangingOtherProject,
  refuseNarrowProjectEnvironmentWrite,
  refuseNarrowWorkerThreadControl,
} from "../../../project/assistantAccess.ts";
import { projectKeepsConversationsNarrow } from "../../../project/assistantNarrowMode.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import { confirmScratchHelper } from "./scratchHelper.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { guardTopicLaunch } from "../../topicLaunch.ts";
import { newCommandId, readCaller, resolveProjectId, unavailable } from "../../threadAccess.ts";
import { launchOriginOf } from "../../threadOrigin.ts";
import { projectInGrant } from "../../../fleet/workGrantPolicy.ts";
import {
  admitLaunch,
  assertAccountInGrant,
  assertProjectInGrant,
  assertProjectReadable,
  callerListedProjects,
  recordLaunchOrigin,
  refuseRevoked,
  workGrantOf,
} from "../../workGrantAccess.ts";
import { receiveAgentCopy } from "../../../fleet/folderTransfer/agentCopy.ts";
import { agentClone } from "./agentClone.ts";
import { addProjectToMachine } from "./addToMachine.ts";
import {
  createProjectOnMachine,
  GRANT_GITHUB_MESSAGE,
  resolveCreateMachine,
  specweaveCreateNote,
} from "./createOnMachine.ts";
import {
  absoluteParentPath,
  conflictingProject,
  createFailure,
  publishNewProject,
  refuseUnusableOptions,
} from "./projectCreate.ts";
import {
  finalizePlacement,
  launchRemote,
  launchTarget,
  noWorkerMachineFailure,
  placementSkippable,
} from "./remoteLaunch.ts";
import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import {
  invalidateThisMachineLoadCache,
  readThisMachineRunLoadMarker,
  busyMachineNote,
  projectHolders,
  projectMayMoveWork,
} from "../../../fleet/thisMachineLoad.ts";
import { routeReachPropose, routeTargets, routeToProject } from "./route.ts";
import {
  holdsSeparateClones,
  launchPlacement,
  launchWorkspaceDefault,
  readIncrementKind,
  rootPlacementNotice,
  NO_BRANCH_WORKTREE_NOTICE,
  projectUsesWorktrees,
  EMPTY_THREAD_FOLDER_NOTICE,
  incrementWorktreeSetRepositories,
  worktreeSetNotice,
  WORKTREE_OFF_NOTICE,
} from "./launchWorkspace.ts";
import { chatSafe, modelPreference, projectFailure, updateProject } from "./projectSettings.ts";
import { ProjectToolkit } from "./tools.ts";
import * as ServerConfig from "../../../config.ts";
import { specweaveState as readSpecweaveState } from "../../../project/ThreadIncrementProgress.ts";
import {
  launchPlansWithoutSpecweave,
  raiseSetupCardBeside,
  requestSpecweaveSetup,
  setupTargetOf,
  specweaveNeededLaunch,
} from "../orchestrator/requestSpecweaveSetup.ts";

/** Whether SpecWeave is on in a folder used as it is (1396); unknown counts as not. */
const specweaveIsOn = (workspaceRoot: string) =>
  Effect.tryPromise(() => readSpecweaveState(workspaceRoot)).pipe(
    Effect.timeoutOption("3 seconds"),
    Effect.map((state) => Option.isSome(state) && state.value === "on"),
    Effect.orElseSucceed(() => false),
  );

/** Shows the approval card in the calling thread; the user's answer applies the change. */
const requestProjectAction = Effect.fn("mcp.requestProjectAction")(function* (input: {
  readonly action: ProjectActionRequests.ProjectAction;
  readonly projectId?: ProjectId | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly folder?: string | undefined;
  readonly role?: ProjectModelRole | undefined;
  readonly modelSelection?: ModelSelection | undefined;
  readonly reason?: string | undefined;
}) {
  const context = yield* readCaller();
  const caller = context.caller;
  if (caller === undefined)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        "Only an agent in a Persi thread can ask for this. Ask the user to do it in the project's settings.",
    });
  const projectId = yield* resolveProjectId(context, input.projectId);
  // Another machine's work asks only about projects its grant covers, as when it
  // reads or updates one; this does nothing for this machine's own threads.
  yield* assertProjectReadable(context, projectId);
  // A personal assistant neither probes a switched-off project nor raises
  // approval cards that change another project (1687).
  yield* assertAssistantMayReadId(context.caller?.projectId, projectId);
  yield* refuseAssistantChangingOtherProject(context.caller?.projectId, projectId);
  // The card names models the way this machine lists them, and a model it does
  // not list is refused before the user is asked. Another machine's work asks
  // only for a sign-in its grant allows, as when it sets a thread's model.
  let providers: ReadonlyArray<ServerProvider> = [];
  if (input.action === "change_model") {
    if (input.modelSelection !== undefined)
      yield* assertAccountInGrant(yield* workGrantOf(context), input.modelSelection.instanceId);
    const registry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
    if (Option.isSome(registry)) providers = yield* registry.value.getProviders;
  }
  const requests = yield* ProjectActionRequests.ProjectActionRequests;
  const { requestId } = yield* requests
    .request({
      threadId: caller.id,
      projectId,
      action: input.action,
      reason: input.reason ?? "No reason given.",
      ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
      ...(input.folder === undefined ? {} : { folder: input.folder }),
      ...(input.role === undefined ? {} : { modelRole: input.role }),
      ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
      ...(input.action === "change_model" ? { providers } : {}),
    })
    .pipe(
      Effect.mapError(
        (error) => new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
      ),
    );
  return {
    requestId,
    status: "awaiting_user" as const,
    message:
      "The user sees an approval card in this thread. End your turn now; their decision and what changed arrive as their answer.",
  };
});

/** The tier model of a provider the caller named without a model (see launchTier.ts). */
const providerTierSelection = Effect.fn("mcp.providerTierSelection")(function* (input: {
  readonly project: ProjectRecord | undefined;
  readonly instanceId: ProviderInstanceId;
  readonly tier: ProviderModelTier | undefined;
  readonly taskLane: ModelLane | undefined;
}) {
  const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
  const provider = providers.find((entry) => entry.instanceId === input.instanceId);
  if (provider === undefined)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: `Provider ${input.instanceId} is not registered. orchestrator_capabilities lists providers.`,
    });
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const settings = Option.isNone(settingsService)
    ? null
    : yield* settingsService.value.getSettings.pipe(Effect.orElseSucceed(() => null));
  const tiers =
    settings === null
      ? undefined
      : resolveProjectSettings(settings, input.project?.id ?? null, input.project).settings
          .modelTiers;
  const model = launchTierModel({
    provider,
    tier: input.tier,
    taskLane: input.taskLane,
    tiers,
  });
  if (model === undefined)
    return yield* new OrchestratorMcpFailure({
      code: "model_unavailable",
      message: `Provider ${input.instanceId} offers no ${launchTier(input.tier, input.taskLane)} model. Pass modelSelection; orchestrator_capabilities lists its models.`,
    });
  const selection: ModelSelection = { instanceId: provider.instanceId, model };
  return selection;
});

/** The model a new unnamed worker of the project starts on (see newWorkerModel), else null. */
const projectWorkerModelOf = Effect.fn("mcp.projectWorkerModelOf")(function* (
  project: ProjectRecord,
) {
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const settings = Option.isNone(settingsService)
    ? null
    : yield* settingsService.value.getSettings.pipe(Effect.orElseSucceed(() => null));
  if (settings === null) return project.defaultModelSelection;
  // A running quota boost starts new workers on its model (see newWorkerModel).
  const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
  return newWorkerModel(settings, project, providers, DateTime.toEpochMillis(yield* DateTime.now));
});

/** Whether the project starts unnamed workers on its tracks (see projectUsesTracks). */
const projectUsesTracksOf = Effect.fn("mcp.projectUsesTracksOf")(function* (
  project: ProjectRecord,
) {
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isNone(settingsService)) return false;
  return yield* settingsService.value.getSettings.pipe(
    Effect.map((settings) => projectUsesTracks(settings, project)),
    Effect.orElseSucceed(() => false),
  );
});

/** Whether the project's own "Use worktrees" switch is on. */
const projectWantsWorktrees = Effect.fn("mcp.projectWantsWorktrees")(function* (project: {
  readonly id: ProjectId;
  readonly workspaceRoot: string;
  readonly defaultThreadEnvMode?: ThreadEnvMode | null | undefined;
}) {
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isNone(settingsService)) return false;
  const settings = yield* settingsService.value.getSettings.pipe(Effect.orElseSucceed(() => null));
  if (settings === null) return false;
  return projectUsesWorktrees(resolveProjectSettings(settings, project.id, project));
});

/**
 * A worker in a worktree set learns where its planning stays, and one the
 * selector put in the project folder learns why (the launch notice).
 */
function withWorktreeSetBrief(
  prompt: string,
  strategy: ThreadLaunch.ThreadLaunchWorkspaceStrategy,
  notice: string | undefined,
  /** A project-folder placement the selector chose: the thread reads why, too. */
  briefThread = false,
): string {
  const worktreeSet = strategy.type === "worktree" && (strategy.repositories?.length ?? 0) > 0;
  if (!worktreeSet && !(briefThread && strategy.type === "root")) return prompt;
  if (notice === undefined) return prompt;
  return prompt.trim() === "" ? notice : `${prompt}\n\n${notice}`;
}

/** Run states that hold a checkout: started, starting or waiting to start. */
const LIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
] as const);

/**
 * Whether a thread of the project other than its coordinator has a run going
 * or queued in the project folder (no worktree of its own) on this machine.
 * The coordinator runs there and only routes work; any other thread there,
 * the caller included, may be editing. A thread that runs on another machine
 * works in that machine's copy, and a fenced one has moved away from here.
 * An unreadable thread list reads as not busy.
 */
function projectFolderBusy(
  threads: Pick<ThreadManagement.ThreadManagementServiceShape, "listProjectThreads">,
  projectId: ProjectId,
  coordinatorId: string | null | undefined,
  thisMachine: string,
): Effect.Effect<boolean> {
  return threads.listProjectThreads({ projectId, includeSubagents: true }).pipe(
    Effect.map((shells) =>
      shells.some(
        (shell) =>
          shell.id !== coordinatorId &&
          shell.worktreePath === null &&
          shell.deletedAt === null &&
          shell.archivedAt === null &&
          shell.executionState !== "fenced" &&
          (shell.executionMachineId === undefined || shell.executionMachineId === thisMachine) &&
          (shell.activeRunId !== null ||
            // A provider's own subagent has no app run; its work shows in activityRunStatus.
            LIVE_RUN_STATUSES.has(shell.activityRunStatus ?? shell.status)),
      ),
    ),
    Effect.orElseSucceed(() => false),
  );
}

/**
 * The workspace a launch naming none starts in; see launchWorkspaceDefault.
 * With Use worktrees on, a launch for an increment that changes repositories
 * other than the project root's own (or several) gets a worktree set: one
 * thread folder with a worktree of each (worktreeSet.ts).
 */
const projectLaunchWorkspace = Effect.fn("mcp.projectLaunchWorkspace")(function* (
  project: Parameters<typeof ThreadLaunch.projectRepositoryCheckouts>[0] & {
    readonly id: ProjectId;
    readonly defaultThreadEnvMode?: ThreadEnvMode | null | undefined;
  },
  increment?:
    | { readonly root: string; readonly incrementId: string; readonly title?: string | null }
    | undefined,
  task: {
    /** The `increment` the launch passed, as written. */
    readonly incrementRef: string | undefined;
    readonly taskClass: TaskClass | undefined;
    /** Whether another thread of the project runs in the project folder now. */
    readonly projectFolderBusy: Effect.Effect<boolean>;
  } = { incrementRef: undefined, taskClass: undefined, projectFolderBusy: Effect.succeed(false) },
) {
  const root = { strategy: { type: "root" as const } };
  const settingsService = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isNone(settingsService)) return root;
  const settings = yield* settingsService.value.getSettings.pipe(Effect.orElseSucceed(() => null));
  if (settings === null) return root;
  const resolved = resolveProjectSettings(settings, project.id, project);
  if (!projectUsesWorktrees(resolved)) return root;
  const separateClones = yield* Effect.promise(() => holdsSeparateClones(project.workspaceRoot));
  // Worktrees are for building work; everything else starts in the project folder.
  const incrementKind =
    increment === undefined ? undefined : yield* Effect.promise(() => readIncrementKind(increment));
  const placement = launchPlacement({
    incrementRef: task.incrementRef,
    incrementKind,
    taskClass: task.taskClass,
    projectFolderBusy: yield* task.projectFolderBusy,
  });
  if (placement.placement === "root") {
    const notice = rootPlacementNotice(placement.reason, { separateClones });
    return notice === undefined ? root : { ...root, notice, briefThread: true as const };
  }
  const git = yield* GitVcsDriver.GitVcsDriver;
  const readStatus = Effect.suspend(() =>
    git.statusDetailsLocal(project.workspaceRoot, { includeDivergence: false }),
  ).pipe(Effect.orElseSucceed(() => null));
  const repositories =
    increment === undefined
      ? null
      : yield* Effect.promise(() =>
          incrementWorktreeSetRepositories({
            workspaceRoot: project.workspaceRoot,
            checkouts: ThreadLaunch.projectRepositoryCheckouts(project),
            increment,
          }),
        );
  // Only the root's own repository, outside an umbrella, is today's single worktree.
  if (
    repositories !== null &&
    increment !== undefined &&
    (separateClones || repositories.length > 1 || repositories[0] !== ".")
  ) {
    const status = yield* readStatus;
    return {
      strategy: {
        type: "worktree" as const,
        baseRef: status?.isRepo === true && status.branch !== null ? status.branch : "HEAD",
        startFromOrigin: resolved.settings.newWorktreesStartFromOrigin,
        repositories,
      },
      notice: worktreeSetNotice({
        incrementId: increment.incrementId,
        repositories,
        workspaceRoot: project.workspaceRoot,
      }),
    };
  }
  // An umbrella's own repository leaves its child checkouts out, so the thread
  // starts in its own empty folder and adds the repositories it changes.
  if (separateClones)
    return {
      strategy: {
        type: "worktree" as const,
        baseRef: "HEAD",
        startFromOrigin: resolved.settings.newWorktreesStartFromOrigin,
        repositories: [] as ReadonlyArray<string>,
      },
      notice: EMPTY_THREAD_FOLDER_NOTICE,
    };
  const status = yield* readStatus;
  const strategy = launchWorkspaceDefault({
    resolved,
    currentBranch: status?.isRepo === true ? status.branch : null,
  });
  return strategy.type === "root" ? { strategy, notice: NO_BRANCH_WORKTREE_NOTICE } : { strategy };
});

/**
 * An existing checkout a launch may bind: one of the project's own git
 * worktrees. Without this check a launch could point an agent at any directory
 * on the machine.
 */
const assertProjectWorktree = Effect.fn("mcp.assertProjectWorktree")(function* (
  workspaceRoot: string,
  worktreePath: string,
  owner = "the project's",
) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fileSystem = yield* FileSystem.FileSystem;
  const real = (path: string) => fileSystem.realPath(path).pipe(Effect.orElseSucceed(() => path));
  const registered = yield* git
    .listWorktreePaths(workspaceRoot)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const asked = yield* real(worktreePath);
  // Git keeps a locked worktree listed after its folder is gone, so whatever
  // directory now sits at that path must itself be a checkout of this repository.
  const checkoutOf = (cwd: string) =>
    git
      .execute({
        operation: "mcp.assertProjectWorktree.checkout",
        cwd,
        args: ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
        allowNonZeroExit: true,
        // Only the folder decides which repository it belongs to, never a
        // repository named by this server's own environment.
        env: SAME_FOLDER_GIT_ENV,
      })
      .pipe(
        Effect.flatMap((result) => {
          // Exactly two lines, read as written: a path with a newline or
          // trailing space in it is never cut down to another one.
          const lines = result.stdout.endsWith("\n") ? result.stdout.slice(0, -1).split("\n") : [];
          const [toplevel = "", commonDir = ""] = lines;
          return result.exitCode === 0 &&
            lines.length === 2 &&
            toplevel.length > 0 &&
            commonDir.length > 0
            ? Effect.all([real(toplevel), real(commonDir)])
            : Effect.succeed(undefined);
        }),
        Effect.orElseSucceed(() => undefined),
      );
  // Git's own test for "the worktree registered at this path", on the bytes it reads: the
  // folder's own `.git` entry (never a link) is either the repository's git folder itself
  // (the main checkout), or a file whose `gitdir:` line names a slot directly under
  // `<common dir>/worktrees/` whose `gitdir` record names this folder's `.git` exactly. That
  // match is never trimmed, decoded loosely or resolved past what Git resolves; only the
  // count of other slots naming the folder reads records loosely.
  const encoder = new TextEncoder();
  const sameBytes = (left: Uint8Array, right: Uint8Array) =>
    left.length === right.length && left.every((byte, index) => byte === right[index]);
  // Windows paths come back from Node with `\`; Git writes them with `/`.
  const gitSpelling = (path: string) =>
    /^[A-Za-z]:[\\/]/u.test(path) ? path.replaceAll("\\", "/") : path;
  // Git resolves a path one component at a time, following a link before
  // the `..` after it; Node's realPath collapses `..` first. Takes `/` or a
  // drive root and either separator; undefined when the links do not settle.
  const resolveLikeGit = (path: string) =>
    Effect.gen(function* () {
      const rootOf = (text: string) => /^[A-Za-z]:(?=[\\/])/u.exec(text)?.[0] ?? "";
      let root = rootOf(path);
      // `\` separates only on a drive path; elsewhere it is part of a name.
      const split = (text: string) =>
        text.split(root === "" ? "/" : /[\\/]/u).filter((part) => part.length > 0);
      const pending = split(path.slice(root.length));
      let resolved: Array<string> = [];
      for (let hops = 0; pending.length > 0;) {
        const part = pending.shift() as string;
        if (part === ".") continue;
        if (part === "..") {
          resolved.pop();
          continue;
        }
        const target = yield* fileSystem
          .readLink(`${root}/${[...resolved, part].join("/")}`)
          .pipe(Effect.option);
        if (Option.isNone(target)) {
          resolved.push(part);
          continue;
        }
        if ((hops += 1) > 40) return undefined;
        // Drives exist only on a drive path; a share or device path is not
        // followed, so the record counts.
        const onDrive = root !== "";
        if (onDrive && /^[\\/]{2}/u.test(target.value)) return undefined;
        const targetRoot = onDrive ? rootOf(target.value) : "";
        // An absolute target starts over; one without a drive stays on this one.
        if (targetRoot !== "") root = targetRoot;
        const rooted = onDrive ? /^[\\/]/u.test(target.value) : target.value.startsWith("/");
        if (targetRoot !== "" || rooted) resolved = [];
        pending.unshift(...split(target.value.slice(targetRoot.length)));
      }
      return `${root}/${resolved.join("/")}`;
    });
  const ownsCheckout = (commonDir: string, isMain: boolean) =>
    Effect.gen(function* () {
      if (asked.includes("\n")) return false;
      const entry = `${asked}/.git`;
      const isLink = yield* fileSystem.readLink(entry).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (isLink) return false;
      const info = yield* fileSystem.stat(entry).pipe(Effect.option);
      if (Option.isNone(info)) return false;
      if (info.value.type === "Directory") return isMain && (yield* real(entry)) === commonDir;
      if (info.value.type !== "File") return false;
      const pointer = yield* fileSystem.readFile(entry).pipe(Effect.option);
      if (Option.isNone(pointer)) return false;
      const slots = `${gitSpelling(commonDir)}/worktrees/`;
      // Only text that survives decoding unchanged: a path Git keeps as raw
      // bytes is never matched against a decoded spelling of it.
      const text = new TextDecoder().decode(pointer.value);
      if (!sameBytes(encoder.encode(text), pointer.value)) return false;
      const line = /^gitdir: ([^\r\n]+)\r?\n?$/u.exec(text)?.[1];
      if (line === undefined) return false;
      const slot = gitSpelling(line);
      const id = slot.startsWith(slots) ? slot.slice(slots.length) : "";
      if (!/^[^/\\\n]+$/u.test(id) || id === "." || id === "..") return false;
      // The slot itself must be a plain folder there, not a link elsewhere.
      if (gitSpelling(yield* real(slot)) !== slot) return false;
      const record = yield* fileSystem.readFile(`${slot}/gitdir`).pipe(Effect.option);
      if (Option.isNone(record)) return false;
      const named = encoder.encode(gitSpelling(entry));
      const withNewline = encoder.encode(`${gitSpelling(entry)}\n`);
      const namesThisFolder = (bytes: Uint8Array) =>
        sameBytes(bytes, named) || sameBytes(bytes, withNewline);
      if (!namesThisFolder(record.value)) return false;
      // Git looks a path up in the first slot that names it, so a path two
      // slots name is not one registration. Git trims a record's trailing
      // whitespace and resolves it before that lookup, so the count does too:
      // counting more slots than Git would only refuses more.
      const ids = yield* fileSystem
        .readDirectory(slots.slice(0, -1))
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      let naming = 0;
      for (const other of ids) {
        const otherRecord = yield* fileSystem
          .readFile(`${slots}${other}/gitdir`)
          .pipe(Effect.option);
        if (Option.isNone(otherRecord)) continue;
        // Git reads the record as a C string: it stops at a NUL byte.
        const text = new TextDecoder().decode(otherRecord.value);
        const trimmed = text.split("\0")[0]!.trimEnd();
        const folder = trimmed.replace(/[\\/]\.git$/u, "");
        // A share or device spelling (\\host, //?/C:) or a rooted path with no
        // drive is not one this check can place: count it as naming the folder.
        if (/^[A-Za-z]:[\\/]/u.test(slots) && /^[\\/]/u.test(folder)) {
          naming += 1;
          continue;
        }
        const absolute =
          folder.startsWith("/") || /^[A-Za-z]:[\\/]/u.test(folder)
            ? folder
            : `${slots}${other}/${folder}`;
        const resolved = yield* resolveLikeGit(absolute);
        // Case is ignored here: on a case-insensitive disk Git matches paths
        // that way, and elsewhere this only refuses more.
        const same = (path: string) =>
          gitSpelling(path).toLowerCase() === gitSpelling(asked).toLowerCase();
        if (
          namesThisFolder(otherRecord.value) ||
          same(folder) ||
          resolved === undefined ||
          same(resolved)
        )
          naming += 1;
      }
      return naming === 1;
    });
  const project = yield* checkoutOf(workspaceRoot);
  let listedButChanged = false;
  for (const [index, path] of registered.entries()) {
    // The registered path, not the caller's spelling: a symlink that resolves
    // here now could point somewhere else by the time the thread starts.
    if ((yield* real(path)) !== asked) continue;
    const checkout = yield* checkoutOf(path);
    if (
      project !== undefined &&
      checkout !== undefined &&
      checkout[0] === asked &&
      checkout[1] === project[1] &&
      // git lists the main checkout first.
      (yield* ownsCheckout(project[1], index === 0))
    )
      return path;
    listedButChanged = true;
  }
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message: listedButChanged
      ? `git still lists ${worktreePath} as one of ${owner} worktrees, but the folder there is no longer that worktree, or more than one of git's worktree records names it. \`git worktree repair\` reconnects a moved worktree; to drop the record, unlock it if locked, move the folder away and run \`git worktree prune\`.`
      : `worktreePath must be one of ${owner} git worktrees. studio_worktree_list shows them.`,
  });
});

/** Git variables that would make a probe read some other repository than the folder's own. */
const SAME_FOLDER_GIT_ENV: NodeJS.ProcessEnv = {
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_COMMON_DIR: undefined,
  GIT_INDEX_FILE: undefined,
  GIT_OBJECT_DIRECTORY: undefined,
  GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
  GIT_CEILING_DIRECTORIES: undefined,
  GIT_DISCOVERY_ACROSS_FILESYSTEM: undefined,
};

/**
 * Apply the effort the caller named to a launch's model selection, matched to
 * that model's own effort option (nearest level when it lacks the exact one).
 */
const withRequestedEffort = Effect.fn("mcp.withRequestedEffort")(function* (
  selection: ModelSelection,
  effort: string,
) {
  const registry = yield* ProviderRegistry.ProviderRegistry;
  const providers = yield* registry.getProviders;
  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  const descriptors = provider?.models.find((candidate) => candidate.slug === selection.model)
    ?.capabilities?.optionDescriptors;
  const resolved = resolveEffort(effort, descriptors);
  if (!resolved.ok)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: `Model ${selection.model} on provider ${selection.instanceId} cannot run at effort "${effort}": ${resolved.message}`,
    });
  return {
    ...selection,
    options: withEffortSelection(selection.options, resolved),
  } satisfies ModelSelection;
});

/**
 * Work asked for in a project stays in it: the user finds it there, and it
 * runs with that project's context. Only a request the user made without a
 * project becomes a chat outside every project, here or on another machine.
 */
const projectThreadStaysInProject = Effect.fn("mcp.projectThreadStaysInProject")(function* (
  caller: OrchestrationV2ThreadShell,
  targetProject: ProjectRecord | undefined,
) {
  const callerTitle =
    targetProject?.id === caller.projectId
      ? targetProject.title
      : yield* Project.ProjectService.pipe(
          Effect.flatMap((projects) => projects.getById(caller.projectId)),
          Effect.map((found) => Option.getOrUndefined(found)?.title),
          Effect.orElseSucceed(() => undefined),
        );
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message: `This thread belongs to project "${callerTitle ?? caller.projectId}", so the threads it starts stay there: omit scratch to launch in the project (its root, or one of its worktrees with workspaceStrategy). For work in a repository the project does not list, launch in the project anyway and use that repository by its absolute path, or ask the user to add it to the project. On a machine with no copy of this project, scratch alone starts a helper for this project there. Pass projectless:true with scratch only when the user asked for a chat outside any project.`,
  });
});

const access = Effect.gen(function* () {
  yield* readCaller();
  return yield* Project.ProjectService;
});
export const layer = McpToolAccess.toLayer(ProjectToolkit, {
  request_specweave_setup: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const context = yield* readCaller();
      const projectId = yield* resolveProjectId(context, input.projectId);
      const projects = yield* Project.ProjectService;
      const project = Option.getOrUndefined(
        yield* projects.getById(projectId).pipe(Effect.mapError(unavailable)),
      );
      if (project === undefined)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The project was not found.",
        });
      // A personal assistant neither reads a switched-off project's disk state
      // nor opens a setup card in another project's coordinator thread (1687).
      yield* assertAssistantMayRead(context.caller?.projectId, project);
      yield* refuseAssistantChangingOtherProject(context.caller?.projectId, projectId);
      yield* assertProjectInGrant(yield* workGrantOf(context), project);
      const setupFolder = project.workspaceRoot;
      if (setupFolder === null)
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "This project has no folder. Attach a folder or repository first; SpecWeave is set up inside it.",
        });
      const { stateDir } = yield* ServerConfig.ServerConfig;
      return yield* Effect.promise(() =>
        requestSpecweaveSetup(
          setupTargetOf({ ...project, workspaceRoot: setupFolder }, context.caller, stateDir),
          input,
        ),
      );
    }),
  ),
  studio_thread_launch: McpToolAccess.startsThreads(
    (input) => input,
    (input, { runtimeMode, interactionMode }) =>
      Effect.gen(function* () {
        const context = yield* readCaller();
        const { caller } = context;
        // A narrow-mode worker starts no conversation-classified threads (1687 AC-05).
        yield* refuseNarrowWorkerThreadControl(caller);
        const commandId = yield* newCommandId();
        // Read first: the project's worker machine decides where a coordinator's thread runs.
        // A scratch thread has its own project; its coordinator's project still decides.
        const scratchCoordinator =
          input.scratch === true && input.machine === undefined ? caller : undefined;
        // A client naming no project starts a scratch thread on another machine.
        const targetProject =
          (input.scratch === true && scratchCoordinator === undefined) ||
          (input.projectId === undefined && caller === undefined)
            ? undefined
            : yield* Effect.gen(function* () {
                const projectId =
                  scratchCoordinator?.projectId ??
                  (yield* resolveProjectId(context, input.projectId));
                const projects = yield* Project.ProjectService;
                const found = yield* projects.getById(projectId).pipe(Effect.mapError(unavailable));
                return Option.getOrUndefined(found);
              });
        const placed = yield* launchTarget(context, input, targetProject);
        // A named provider or model could put the new conversation on a
        // provider that does not enforce the narrow mode (1687 AC-05).
        // Omitted, the thread keeps the project's own model.
        if (
          (input.modelSelection !== undefined || input.provider !== undefined) &&
          projectKeepsConversationsNarrow(targetProject)
        )
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message: NARROW_CONVERSATION_PROVIDER_MESSAGE,
          });
        // tier, taskClass and taskLane steer the same provider resolution
        // without naming one (tracks, lanes and the review order).
        if (
          (input.tier !== undefined ||
            input.taskClass !== undefined ||
            input.taskLane !== undefined) &&
          projectKeepsConversationsNarrow(targetProject)
        )
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message: NARROW_CONVERSATION_ROUTING_MESSAGE,
          });
        const skipped = [...placed.skipped];
        const explicit = placed.candidates.some((candidate) => candidate.reason === "explicit");
        let landedHere = false;
        let landed: (typeof placed.candidates)[number] | undefined;
        for (const candidate of placed.candidates) {
          if (candidate.target.kind === "local") {
            landedHere = true;
            landed = candidate;
            break;
          }
          // The assistant stays local. A named peer can run a separate worker.
          const callerProject =
            caller === undefined || caller.projectId === targetProject?.id
              ? targetProject
              : yield* Project.ProjectService.pipe(
                  Effect.flatMap((projects) => projects.getById(caller.projectId as never)),
                  Effect.map(Option.getOrUndefined),
                  Effect.mapError(unavailable),
                );
          const assistantWorker =
            isPersonalAssistantProject(callerProject) &&
            input.machine !== undefined &&
            input.projectId === undefined;
          if (
            !assistantWorker &&
            (isPersonalAssistantProject(targetProject) || isPersonalAssistantProject(callerProject))
          )
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: `${PERSONAL_ASSISTANT_PRIVATE_MESSAGE} Start this work here, or route it with studio_project_route to a project on this machine.`,
            });
          const machine = candidate.target;
          // A project thread's scratch work elsewhere follows the same rule as here,
          // except on a machine with no copy of the project: there a scratch folder
          // is the project's helper, listed under it here and named for it there.
          if (
            !assistantWorker &&
            input.scratch === true &&
            caller !== undefined &&
            input.projectless !== true &&
            !(
              input.machine !== undefined &&
              (yield* confirmScratchHelper(callerProject, machine.machine))
            ) &&
            !(yield* ManagedProjectFolders.ManagedProjectFolders.pipe(
              Effect.flatMap((folders) => folders.isScratch(caller.projectId)),
            ))
          )
            return yield* projectThreadStaysInProject(caller, targetProject);
          if (input.effort !== undefined)
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "effort applies to threads on this machine. For another machine, pass the effort as modelSelection.options using that machine's option id from orchestrator_capabilities.",
            });
          if (input.provider !== undefined || input.tier !== undefined)
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "provider and tier pick a model on this machine. For another machine, pass modelSelection with that machine's instance id and model from orchestrator_capabilities.",
            });
          const launched = yield* guardTopicLaunch(
            {
              threads: context.threads,
              parent: caller,
              title: input.title,
              coordinator:
                caller !== undefined &&
                targetProject?.id === caller.projectId &&
                targetProject.workspaceSettings?.coordinatorThreadId === caller.id &&
                input.taskClass !== "review" &&
                input.scratch !== true,
              threadId: ThreadId.make(commandId),
            },
            launchRemote({
              context,
              machine,
              params: input,
              project: assistantWorker ? undefined : targetProject,
              assistantWorker,
              commandId,
              runtimeMode,
              interactionMode,
            }).pipe(
              Effect.map((result) => ({ ok: true as const, result })),
              Effect.catchIf(
                (error) => !explicit && placementSkippable(error),
                (error) => Effect.succeed({ ok: false as const, error }),
              ),
            ),
          );
          if (launched.ok)
            return {
              ...launched.result,
              placement: finalizePlacement({
                placed,
                landed: candidate,
                attemptSkipped: skipped,
                explicit,
              }),
            };
          skipped.push({ machine: machine.machine.label, reason: launched.error.message });
        }
        // The project's list leaves this machine out: never run here on its own.
        if (!landedHere && placed.strict)
          return yield* noWorkerMachineFailure(skipped, (input.needs ?? []).length > 0);
        // Work another machine started here stays inside the grant this machine gave it.
        const work = yield* admitLaunch(context, input.delegation);
        const threadId = ThreadId.make(commandId);
        const messageId = MessageId.make(commandId);
        const attachments = input.attachments ?? [];
        if (attachments.some((attachment) => !Claims.attachmentIsPendingUpload(attachment)))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "A new thread accepts only pending attachment uploads.",
          });
        if (
          input.scratch === true &&
          (input.projectId !== undefined || input.workspaceStrategy !== undefined)
        )
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "scratch:true picks its own project and folder; omit projectId and workspaceStrategy.",
          });
        const scratchProjectId =
          input.scratch === true
            ? (yield* ManagedProjectFolders.ManagedProjectFolders.pipe(
                Effect.flatMap((folders) => folders.ensureScratchProject),
                Effect.mapError(
                  (error) =>
                    new OrchestratorMcpFailure({
                      code: "orchestration_error",
                      message: error.message,
                    }),
                ),
              )).projectId
            : undefined;
        // Work asked for in a project stays in it: the user finds it there, and
        // it runs with that project's context. Only a request the user made
        // without a project becomes a chat outside every project.
        if (
          scratchProjectId !== undefined &&
          caller !== undefined &&
          caller.projectId !== scratchProjectId &&
          input.projectless !== true
        )
          return yield* projectThreadStaysInProject(caller, targetProject);
        const projectId = scratchProjectId ?? (yield* resolveProjectId(context, input.projectId));
        yield* assertPersonalChatBoundary(caller?.projectId, projectId);
        const readProject = Project.ProjectService.pipe(
          Effect.flatMap((projects) => projects.getById(projectId)),
          Effect.mapError(unavailable),
          Effect.map(Option.getOrUndefined),
        );
        // An existing worktree launches in the path the check matched.
        let launchStrategy = input.workspaceStrategy;
        if (input.workspaceStrategy?.type === "existing_worktree") {
          const project = yield* readProject;
          if (project === undefined)
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "The project was not found.",
            });
          const repository = input.workspaceStrategy.repository;
          if (project.workspaceRoot === null)
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "This project has no folder, so it has no worktrees to use.",
            });
          const folderProject = { ...project, workspaceRoot: project.workspaceRoot };
          let worktreeOwner = { cwd: folderProject.workspaceRoot, label: "the project's" };
          if (repository !== undefined) {
            const resolved = ThreadLaunch.resolveLaunchRepository(folderProject, repository);
            if (!resolved.ok)
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message: resolved.message,
              });
            worktreeOwner = {
              cwd: resolved.checkout.path,
              label: `repository "${resolved.checkout.id}"'s`,
            };
          }
          const worktreePath = yield* assertProjectWorktree(
            worktreeOwner.cwd,
            input.workspaceStrategy.worktreePath,
            worktreeOwner.label,
          );
          launchStrategy = { ...input.workspaceStrategy, worktreePath };
        }
        const project = yield* readProject;
        if (work !== undefined) {
          if (project === undefined)
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "The project was not found.",
            });
          yield* assertProjectInGrant(work, project);
        }
        const isCoordinator =
          caller !== undefined && project?.workspaceSettings?.coordinatorThreadId === caller.id;
        // Where the thread starts as far as known now: an existing worktree, else the project.
        // No new worktree yet, so a ref the project lacks is looked up in the caller's own
        // worktree, as delegate_task and create_threads do. A bad ref launches nothing.
        const strategy = launchStrategy;
        const { stateDir } = yield* ServerConfig.ServerConfig;
        // Plans live in an attached folder: a project with no folder launches without one.
        const planProject =
          project === undefined || project.workspaceRoot === null
            ? undefined
            : { ...project, workspaceRoot: project.workspaceRoot };
        const incrementResolution =
          planProject === undefined
            ? ({ ok: true, value: {} } as const)
            : yield* Effect.promise(async () =>
                resolveLaunchIncrement({
                  workspaceRoot: planProject.workspaceRoot,
                  worktreePath:
                    strategy?.type === "existing_worktree" ? strategy.worktreePath : null,
                  fallbackWorktreePath:
                    strategy?.type === "worktree" && caller?.projectId === planProject.id
                      ? (caller.worktreePath ?? null)
                      : null,
                  ref: input.increment,
                  caller:
                    caller === undefined || caller.projectId !== planProject.id
                      ? null
                      : {
                          threadId: caller.id,
                          title: caller.title,
                          branch: caller.branch,
                          worktreePath: caller.worktreePath,
                        },
                  isCoordinator,
                  specweaveDeclined: await launchPlansWithoutSpecweave(
                    setupTargetOf(planProject, caller, stateDir),
                  ),
                }),
              );
        if (!incrementResolution.ok)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: incrementResolution.message,
          });
        const increment = incrementResolution.value;
        // "new" without SpecWeave: a card for the user instead of a thread (1396).
        if (planProject !== undefined && increment.needsSpecweave === true)
          return yield* Effect.promise(() =>
            specweaveNeededLaunch(setupTargetOf(planProject, caller, stateDir)),
          );
        if (planProject !== undefined && increment.raiseSetupCard === true)
          yield* Effect.promise(() =>
            raiseSetupCardBeside(setupTargetOf(planProject, caller, stateDir)),
          );
        // A provider named without a model gets its tier model; an explicit one wins, with its
        // Tracks row's Ultracode (a launch sent from elsewhere has the sender's); else picks below.
        const requestedSelection = yield* namedLaunchOnTrackRow({
          project: input.delegation === undefined ? project : undefined,
          taskClass: input.taskClass,
          // A speed another machine inherited or picked is fitted here, not refused.
          fitSpeed: input.delegation !== undefined && input.speedInherited === true,
          selection:
            input.modelSelection ??
            (input.provider === undefined
              ? undefined
              : yield* providerTierSelection({
                  project,
                  instanceId: input.provider,
                  tier: input.tier,
                  taskLane: input.taskLane,
                })),
        });
        // A remote machine can advertise the same slug without this switch.
        // Only the destination can check its actual option descriptors.
        const namedSelection =
          input.delegation !== undefined && requestedSelection
            ? movedTrackUltracode(
                requestedSelection,
                requestedSelection,
                yield* (yield* ProviderRegistry.ProviderRegistry).getProviders,
              )
            : requestedSelection;
        // No model named: the project's own model, whoever launches it, else for a coordinator
        // this host's default worker model, moved off a source with no room (workerLaunchWithRoom).
        const ownProjectModel =
          namedSelection === undefined && project !== undefined
            ? yield* projectWorkerModelOf(project)
            : null;
        // Under a grant that excludes its sign-in, a non-coordinator keeps its own model.
        const projectModel = workerModelUnderGrant(
          ownProjectModel,
          isCoordinator,
          work?.grant.accounts,
        );
        // An outside client cannot name a model for a narrow conversation.
        // Keep the project's enforcing default and the launch service's final check.
        const narrowDefault = caller === undefined && projectKeepsConversationsNarrow(project);
        const tracks =
          !narrowDefault &&
          namedSelection === undefined &&
          project !== undefined &&
          (yield* projectUsesTracksOf(project));
        const needsBaseline =
          tracks &&
          caller?.modelSelection === undefined &&
          !projectKeepsConversationsNarrow(project) &&
          (work === undefined || work.grant.accounts.kind === "all");
        const appPicks =
          namedSelection === undefined &&
          project !== undefined &&
          (isCoordinator || projectModel !== null || needsBaseline);
        const workerProviders = appPicks
          ? yield* (yield* ProviderRegistry.ProviderRegistry).getProviders
          : [];
        const preferredWorker = appPicks
          ? (projectModel ?? defaultWorkerModelSelection(workerProviders) ?? undefined)
          : undefined;
        const workerLaunch =
          appPicks && preferredWorker
            ? yield* workerLaunchWithRoom({
                project,
                preferred: preferredWorker,
                coordinator: caller?.modelSelection ?? null,
                providers: workerProviders,
                runtimePolicy: { runtimeMode, interactionMode },
                review: input.taskClass === "review",
              })
            : null;
        const workerSelection =
          workerLaunch === null
            ? (preferredWorker ?? (tracks ? undefined : project?.defaultModelSelection))
            : workerLaunch.selection;
        const modelSelection =
          namedSelection ??
          (appPicks
            ? workerSelection
            : (caller?.modelSelection ?? (tracks ? undefined : project?.defaultModelSelection))) ??
          undefined;
        // The model the thread stands in for: the worker model the room check
        // moved it off, else, on the caller's own model, what the caller stands in for.
        const standsInFor =
          namedSelection !== undefined
            ? null
            : appPicks
              ? (workerLaunch?.fallbackFrom ?? null)
              : caller?.modelSelection !== undefined && caller.modelIdentity?.kind === "fallback"
                ? caller.modelIdentity.preferred
                : null;
        if (modelSelection === undefined)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "Pass modelSelection: neither the project nor this host has a usable worker model. orchestrator_capabilities lists providers and models.",
          });
        // Auto model routing (project/TaskRouting.ts): only when no model was
        // named and the app picks it, or the caller passed a task class.
        const routes =
          !narrowDefault &&
          project !== undefined &&
          (work === undefined || work.grant.accounts.kind === "all") &&
          autoRoutingApplies({
            // A project's own model is not moved by lanes or Auto.
            pinned: namedSelection !== undefined || projectModel !== null,
            tracks,
            isCoordinator,
            taskClass: input.taskClass,
            taskLane: input.taskLane,
          });
        const providers = appPicks
          ? workerProviders
          : routes
            ? yield* (yield* ProviderRegistry.ProviderRegistry).getProviders
            : [];
        // Only instances with a V2 adapter can run a thread, as delegate_task checks.
        const adapters = routes
          ? yield* Effect.serviceOption(ProviderAdapterRegistry.ProviderAdapterRegistryV2)
          : Option.none();
        const runnableInstanceIds = Option.isSome(adapters)
          ? yield* adapters.value.list().pipe(
              Effect.map((ids) => new Set<string>(ids)),
              Effect.orElseSucceed(() => undefined),
            )
          : undefined;
        const decision =
          routes && project !== undefined
            ? yield* routeWorkerTask({
                project,
                baseline: trackLaunchBaseline(modelSelection, tracks && appPicks),
                providers,
                task: {
                  text: input.message ?? "",
                  title: input.title,
                  hint: input.taskClass,
                  attachments: attachments.map((attachment) => ({
                    name: attachment.name,
                    mimeType: attachment.mimeType,
                    sizeBytes: attachment.sizeBytes,
                  })),
                },
                laneHint: input.taskLane,
                ...(runnableInstanceIds === undefined ? {} : { runnableInstanceIds }),
              })
            : null;
        // An unmoved decision is the same model with the track row's Ultracode
        // where the launch set none.
        const routedModel =
          decision === null
            ? modelSelection
            : decision.moved
              ? routedSelection(decision, decision.selection, providers)
              : decision.selection;
        yield* assertAccountInGrant(work, routedModel.instanceId);
        // Carry baseline effort only when the routed track entry supplied none.
        const carriedEffort =
          decision?.moved === true &&
          input.effort === undefined &&
          modelSelectionEffortValue(routedModel) === undefined
            ? modelSelectionEffortValue(modelSelection)
            : undefined;
        const effortSelection =
          input.effort !== undefined
            ? yield* withRequestedEffort(routedModel, input.effort)
            : carriedEffort !== undefined
              ? yield* withRequestedEffort(routedModel, carriedEffort).pipe(
                  Effect.orElseSucceed(() => routedModel),
                )
              : routedModel;
        // A new thread nobody named a level for starts at Medium, not the provider's default.
        const effortProviders =
          routes || appPicks || modelSelectionEffortValue(effortSelection) !== undefined
            ? providers
            : yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
        const launchSelection = withStartEffort(
          { modelSelection: effortSelection },
          effortProviders,
          input.taskClass === "review",
        ).modelSelection;
        const routing = decision === null ? undefined : { ...decision, selection: launchSelection };
        // Same rule as delegate_task: a routed move to another model ends the stand-in.
        const launchFallbackFrom =
          standsInFor !== null && sameRunModel(routedModel, modelSelection) ? standsInFor : null;
        // The header badge names the outside client or machine that started it.
        const origin = launchOriginOf(context, work, input.originHint, input.delegation?.carried);
        // An explicit root or existing-worktree strategy wins; a new worktree needs the project's
        // "Use worktrees" switch on, and with no strategy the switch decides. With it off an
        // agent never gets one, whatever it claims: the switch itself is the user's ask.
        const declinedWorktree =
          input.workspaceStrategy?.type === "worktree" &&
          project !== undefined &&
          scratchProjectId === undefined &&
          (project.workspaceRoot === null ||
            !(yield* projectWantsWorktrees({ ...project, workspaceRoot: project.workspaceRoot })));
        // A root launch only records a branch, so naming one there would claim a
        // checkout that never happens; the agent switches branches itself.
        const workspace = declinedWorktree
          ? { strategy: { type: "root" as const }, notice: WORKTREE_OFF_NOTICE }
          : launchStrategy !== undefined
            ? { strategy: launchStrategy }
            : planProject === undefined || scratchProjectId !== undefined
              ? { strategy: { type: "root" as const } }
              : yield* projectLaunchWorkspace(planProject, increment.increment, {
                  incrementRef: input.increment,
                  taskClass: input.taskClass,
                  projectFolderBusy: projectFolderBusy(
                    context.threads,
                    planProject.id,
                    planProject.workspaceSettings?.coordinatorThreadId,
                    context.scope.environmentId,
                  ),
                });
        const workspaceStrategy = workspace.strategy;
        const result = yield* guardTopicLaunch(
          {
            threads: context.threads,
            parent: caller,
            title: input.title,
            coordinator:
              isCoordinator && caller?.projectId === projectId && input.taskClass !== "review",
            threadId,
          },
          ThreadMessageIntake.launchThread({
            commandId,
            threadId,
            projectId,
            title: lastingThreadTitle(input.title),
            modelSelection: launchSelection,
            ...(routing === undefined ? {} : { routing }),
            ...(launchFallbackFrom === null ? {} : { launchFallbackFrom }),
            ...(origin === undefined ? {} : { origin }),
            runtimeMode,
            interactionMode,
            workspaceStrategy,
            ...(increment.increment === undefined
              ? {}
              : {
                  increment: {
                    root: increment.increment.root,
                    incrementId: increment.increment.incrementId,
                    ...(increment.increment.registered ? { registered: true as const } : {}),
                  },
                }),
            ...(input.message === undefined && attachments.length === 0
              ? {}
              : {
                  initialMessage: {
                    messageId,
                    ...(caller === undefined ? {} : { senderThreadId: caller.id }),
                    text: promptWithRoutingNote(
                      withWorktreeSetBrief(
                        withIncrementBrief(input.message ?? "", increment),
                        workspaceStrategy,
                        "notice" in workspace ? workspace.notice : undefined,
                        "briefThread" in workspace && workspace.briefThread === true,
                      ),
                      routing ?? null,
                    ),
                    attachments,
                  },
                }),
            createdBy: "agent",
            creationSource: "mcp",
          }).pipe(
            Effect.mapError((error) =>
              error._tag === "AttachmentClaimError"
                ? new OrchestratorMcpFailure({
                    code: "orchestration_error",
                    message: error.message,
                  })
                : error._tag === "ThreadLaunchError" &&
                    error.operation === "resolve-repository" &&
                    typeof error.cause === "string"
                  ? new OrchestratorMcpFailure({ code: "invalid_request", message: error.cause })
                  : unavailable(),
            ),
          ),
        );
        const thread = result.projection.thread;
        const run = result.projection.runs.find((run) => run.userMessageId === messageId);
        yield* recordLaunchOrigin(work, thread.id);
        const loadObservedAt =
          (run !== undefined ? readThisMachineRunLoadMarker(run.id) : undefined) ??
          invalidateThisMachineLoadCache(DateTime.toEpochMillis(yield* DateTime.now));
        const remoteWorkers = yield* Effect.serviceOption(RemoteWorkers.RemoteWorkers);
        if (Option.isSome(remoteWorkers) && remoteWorkers.value.recordLaunch !== undefined) {
          yield* remoteWorkers.value.recordLaunch("local", loadObservedAt);
        }
        const effortValue = modelSelectionEffortValue(thread.modelSelection);
        const placement = finalizePlacement({
          placed,
          landed,
          attemptSkipped: skipped,
          explicit,
        });
        // Work another machine sent here is that machine's to place, not this one's.
        const busyNote: string | undefined =
          work === undefined && projectMayMoveWork(targetProject)
            ? yield* busyMachineNote(
                yield* RemoteWorkers.RemoteWorkers,
                projectHolders(targetProject?.workspaceSettings),
                placement.skipped.map((entry) => entry.machine),
              )
            : undefined;
        const notedPlacement: typeof placement =
          busyNote === undefined
            ? placement
            : {
                ...placement,
                note: placement.note === undefined ? busyNote : `${placement.note} ${busyNote}`,
              };
        return {
          threadId: thread.id,
          threadLink: formatStudioThreadLink(thread.id, thread.title || input.title),
          projectId: thread.projectId,
          modelSelection: thread.modelSelection,
          ...(effortValue === undefined ? {} : { effort: effortValue }),
          ...(routing === undefined ? {} : { routing }),
          ...launchIncrementFields(increment),
          runId: run?.id ?? null,
          status: run?.status ?? null,
          ...("notice" in workspace && workspace.notice !== undefined
            ? { workspaceNotice: workspace.notice }
            : {}),
          // Tells a coordinator on another machine that this one applied its grant's checks.
          delegationChecked: true,
          loadObservedAt,
          placement: notedPlacement,
        };
      }),
  ),
  studio_route_targets: McpToolAccess.readsAsCaller(() => routeTargets()),
  // The target coordinator's modes are checked in the handler: it may not exist yet.
  studio_project_route: McpToolAccess.writesThreads(
    () => [],
    (input) => routeToProject(input),
  ),
  // Changes nothing itself: it shows the person the card that decides (1687 AC-07).
  studio_route_reach_propose: McpToolAccess.actsAsCaller((input) => routeReachPropose(input)),
  studio_project_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const projects = yield* access;
      const snapshot = yield* projects.snapshot.pipe(Effect.mapError(unavailable));
      // Another machine's work sees only the projects its grant here covers.
      const context = yield* readCaller();
      const work = yield* workGrantOf(context);
      // The assistant is not a project: only its own threads see it, as themselves. A
      // project's threads and a caller with no project never list it. A project switched
      // off for the assistant is not listed to its threads (1687). studio_thread_search
      // reads the same list.
      const rows = callerListedProjects(snapshot.projects, context.caller?.projectId, work);
      const start = input.cursor ?? 0,
        end = start + (input.limit ?? 20);
      const page = rows.slice(start, end);
      // Another machine reading this list for a checkout tells this machine's
      // "No project" folder from a repository still being read.
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const scratch = yield* Effect.findFirst(page, (project) => folders.isScratch(project.id));
      return {
        projects: yield* Effect.forEach(page, chatSafe),
        nextCursor: end < rows.length ? end : null,
        ...(Option.isSome(scratch) ? { scratchProjectId: scratch.value.id } : {}),
      };
    }),
  ),
  studio_project_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const projects = yield* access;
      const result = yield* projects.getById(input.projectId).pipe(Effect.mapError(unavailable));
      if (Option.isNone(result))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The project was not found.",
        });
      const context = yield* readCaller();
      yield* assertProjectInGrant(yield* workGrantOf(context), result.value);
      // The assistant's settings, instructions and kept-local memory names stay with its own
      // threads and local clients outside a thread; another project or machine cannot read them.
      if (
        isPersonalAssistantProject(result.value) &&
        (context.scope.client?.principal?.kind === "coordinator" ||
          (context.caller !== undefined && context.caller.projectId !== result.value.id))
      )
        return yield* new OrchestratorMcpFailure({
          code:
            context.scope.client?.principal?.kind === "coordinator"
              ? "outside_grant_scope"
              : "capability_denied",
          message: `${PERSONAL_ASSISTANT_PRIVATE_MESSAGE} Another project or machine cannot read the personal assistant.`,
        });
      yield* assertAssistantMayRead(context.caller?.projectId, result.value);
      const specweaveFolder = result.value.workspaceRoot;
      const specweaveState = yield* Effect.promise(() =>
        specweaveFolder === null
          ? Promise.resolve("off" as const)
          : readSpecweaveState(specweaveFolder, {
              personal: result.value.workspaceSettings?.kind === "personal",
            }),
      ).pipe(Effect.timeoutOption("3 seconds"));
      return {
        ...(yield* chatSafe(result.value)),
        ...(Option.isSome(specweaveState) ? { specweaveState: specweaveState.value } : {}),
      };
    }),
  ),
  studio_project_create: McpToolAccess.writesEnvironment(
    ({ workspaceRoot, machine, parentPath, github, specweave, noFolder, ...input }) =>
      Effect.gen(function* () {
        // Creating a project writes outside the assistant's folder (1687 AC-05).
        yield* refuseNarrowProjectEnvironmentWrite((yield* readCaller()).caller?.projectId);
        const unusable = refuseUnusableOptions({
          ...input,
          workspaceRoot,
          parentPath,
          github,
          noFolder,
          specweave,
        });
        if (unusable !== undefined) return yield* unusable;
        // Another machine creates it there, by its own rules and grant checks.
        if (machine !== undefined) {
          const target = yield* resolveCreateMachine(machine);
          if (target.kind === "remote")
            return yield* createProjectOnMachine({
              machine: target.machine,
              arguments: {
                ...input,
                ...(workspaceRoot === undefined ? {} : { workspaceRoot }),
                ...(parentPath === undefined ? {} : { parentPath }),
                ...(github === undefined ? {} : { github }),
                ...(specweave === undefined ? {} : { specweave }),
                ...(noFolder === undefined ? {} : { noFolder }),
              },
            });
        }
        const projects = yield* Project.ProjectService;
        const createContext = yield* readCaller();
        const work = yield* workGrantOf(createContext);
        // A named personal create can return private existing state. Refuse remote
        // work before either create path reaches a service or changes the machine.
        if (input.kind === "personal" && work !== undefined)
          return yield* new OrchestratorMcpFailure({
            code: "outside_grant_scope",
            message: PERSONAL_ASSISTANT_PRIVATE_MESSAGE,
          });
        // Another machine adds projects here (studio_project_add_to_machine) only
        // under a grant covering every project, as for a clone.
        if (work !== undefined) yield* refuseRevoked(work);
        if (work !== undefined && work.grant.projects.kind !== "all")
          return yield* new OrchestratorMcpFailure({
            code: "outside_grant_scope",
            message: `This machine lets ${work.coordinatorLabel}'s work use only some of its projects, so it cannot add projects here. Ask the user here, or widen what ${work.coordinatorLabel} may use in Settings > Machines > Who can run work here.`,
          });
        // As for studio_project_update: scripts and new folders run or land on
        // this machine, so only its user sets them; a model default stays
        // within the sign-ins the grant allows.
        if (
          work !== undefined &&
          (input.scripts !== undefined || input.createWorkspaceRootIfMissing !== undefined)
        )
          return yield* new OrchestratorMcpFailure({
            code: "outside_grant_scope",
            message: `Project scripts run on this machine and new folders are made on it, so only its user sets them; ${work.coordinatorLabel}'s work cannot. Register an existing folder with title and workspaceRoot, and ask the user here to set scripts in project settings.`,
          });
        // A grant covering every project may choose the parent folder (the
        // denied-folder checks still apply), but publishing uses this machine's
        // GitHub sign-in, which the grant does not cover.
        if (work !== undefined && (github ?? false) !== false)
          return yield* new OrchestratorMcpFailure({
            code: "outside_grant_scope",
            message: GRANT_GITHUB_MESSAGE,
          });
        if (work !== undefined && input.defaultModelSelection != null)
          yield* assertAccountInGrant(work, input.defaultModelSelection.instanceId);
        // A project with no folder: only a record, nothing on disk (1646).
        if (noFolder === true) {
          if (
            input.scripts !== undefined ||
            input.createWorkspaceRootIfMissing !== undefined ||
            input.defaultModelSelection !== undefined ||
            input.origin === "automated"
          )
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "A project with no folder takes only a title. Set scripts or a model afterwards with studio_project_update; a check's project needs its own folder.",
            });
          const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
          const created = yield* folders
            .createFolderlessProject({ name: input.title })
            .pipe(Effect.mapError(createFailure));
          const project = yield* projects
            .getById(created.projectId)
            .pipe(
              Effect.mapError(unavailable),
              Effect.flatMap(
                Option.match({ onNone: () => Effect.fail(unavailable()), onSome: Effect.succeed }),
              ),
            );
          return {
            ...project,
            specweave: "No folder, so no SpecWeave. Attach a folder to set it up.",
          };
        }
        if (workspaceRoot === undefined) {
          // Project creation records no model default (only an update does), so
          // reject what this mode would otherwise drop silently.
          if (
            input.scripts !== undefined ||
            input.createWorkspaceRootIfMissing !== undefined ||
            input.defaultModelSelection !== undefined
          )
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "A project started from its title takes only a title, and its threads start from this machine's model tracks. Set scripts afterwards with studio_project_update. To start a project on one model, register its folder with workspaceRoot and defaultModelSelection; later the user picks one in project settings.",
            });
          // A title-only project is a new repository for the person; a check brings its own folder.
          if (input.origin === "automated")
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "A check's project needs its own folder: pass workspaceRoot (for example under the scratch folder) with origin automated.",
            });
          const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
          // As in the dialog: the chosen folder, else this machine's projects folder.
          // A personal one keeps the app's own folder.
          const parent =
            parentPath !== undefined
              ? yield* absoluteParentPath(parentPath)
              : input.kind === "personal"
                ? undefined
                : folders.suggestedProjectsRoot;
          // SpecWeave by default, as in the dialog, but only in a folder the
          // create makes or an empty one it takes: the create decides that
          // under its own lock, so a folder with files never gets it (1396 AC-17, D-02).
          const wantsSpecweave = input.kind !== "personal" && specweave !== false;
          // Another machine's work starts new folders only: a parentPath that is,
          // or holds, a project here would hand that project over, so it goes
          // through workspaceRoot and its grant check instead.
          if (work !== undefined && parent !== undefined) {
            const outcome = yield* folders.previewNamedProject({
              name: input.title,
              parentPath: parent,
            });
            if (Option.isSome(outcome) && outcome.value.kind === "uses")
              return yield* new OrchestratorMcpFailure({
                code: "outside_grant_scope",
                message: `${outcome.value.path} is already a folder of its own here, so ${work.coordinatorLabel}'s work cannot start a project in it. Pass a parent folder that holds no project of this name, or register an existing project with workspaceRoot.`,
              });
          }
          const created = yield* folders
            .createNamedProject({
              name: input.title,
              ...(parent === undefined ? {} : { parentPath: parent }),
              // A personal one comes back as this machine's assistant when one exists.
              ...(input.kind === undefined ? {} : { kind: input.kind }),
              ...(wantsSpecweave ? { specweave: true, specweaveOnlyIfNew: true } : {}),
            })
            .pipe(Effect.mapError(createFailure));
          const project = yield* projects
            .getById(created.projectId)
            .pipe(
              Effect.mapError(unavailable),
              Effect.flatMap(
                Option.match({ onNone: () => Effect.fail(unavailable()), onSome: Effect.succeed }),
              ),
            );
          // The name bound an existing project's folder: a personal assistant
          // reads it only when its switch is on (1687).
          if (created.existing === true)
            yield* assertAssistantMayRead(createContext.caller?.projectId, project);
          // A folder used as it is keeps its own remotes; only a new repository is published.
          const published =
            github === undefined || github === false || created.existing === true
              ? {}
              : yield* publishNewProject({ workspaceRoot: created.workspaceRoot, github });
          const specweaveNote = specweaveCreateNote({
            kind: input.kind,
            asked: specweave,
            ...(wantsSpecweave && created.existing === true
              ? {
                  skipped: "existing_folder" as const,
                  workspaceRoot: created.workspaceRoot,
                  present: yield* specweaveIsOn(created.workspaceRoot),
                }
              : {}),
            error: created.specweaveError,
            needsNode: created.specweaveNeedsNode,
          });
          return {
            ...(yield* chatSafe(project)),
            ...(specweaveNote === undefined ? {} : { specweave: specweaveNote }),
            ...(created.commitError === undefined ? {} : { commitError: created.commitError }),
            ...(created.existing === true ? { existing: true } : {}),
            ...published,
          };
        }
        // An agent may mark its own check's project; only the person files a project as theirs.
        if (input.origin === "user")
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              'Only the user moves a project to their own projects. Omit origin for a project they asked for, or pass origin "automated" for a check.',
          });
        const commandId = yield* newCommandId();
        // A folder that is registered keeps its files as they are.
        const withNote = <A extends { readonly workspaceRoot: string | null }>(result: A) =>
          Effect.gen(function* () {
            // A project with no folder has nowhere to set SpecWeave up.
            if (result.workspaceRoot === null) return result;
            const wanted = input.kind !== "personal" && specweave !== false;
            const note = specweaveCreateNote({
              kind: input.kind,
              asked: specweave,
              skipped: "registered",
              workspaceRoot: result.workspaceRoot,
              present: wanted ? yield* specweaveIsOn(result.workspaceRoot!) : false,
            });
            return note === undefined ? result : { ...result, specweave: note };
          });
        return yield* projects
          .create({
            ...input,
            workspaceRoot,
            commandId,
            projectId: ProjectId.make(commandId),
            // The model the caller named is the new project's own: saved with the
            // creation, so no default is seeded over it and no later update is needed.
            ...(input.defaultModelSelection == null
              ? {}
              : { initialWorkerModelSelection: input.defaultModelSelection }),
          })
          .pipe(
            // A folder that is already a project returns that project; nothing is made.
            Effect.catch((error) =>
              conflictingProject(projects, error).pipe(
                Effect.flatMap((existing) =>
                  existing === undefined ||
                  // Never hand the assistant's private project, or one the grant
                  // does not cover, to another machine's work.
                  (work !== undefined &&
                    (isPersonalAssistantProject(existing) ||
                      !projectInGrant(
                        work.grant.projects,
                        work.grant.coordinatorEnvironmentId,
                        existing,
                      )))
                    ? Effect.fail(projectFailure(error))
                    : // A project switched off for the assistant is not handed to it either.
                      readCaller().pipe(
                        Effect.flatMap((context) =>
                          assertAssistantMayRead(context.caller?.projectId, existing),
                        ),
                        Effect.andThen(chatSafe({ ...existing, existing: true as const })),
                      ),
                ),
              ),
            ),
            Effect.flatMap(withNote),
          );
      }),
  ),
  studio_project_update: McpToolAccess.writesEnvironment((input) => updateProject(input)),
  studio_project_request: McpToolAccess.actsAsCaller((input) => requestProjectAction(input)),
  studio_project_delete: McpToolAccess.actsAsCaller((input) =>
    requestProjectAction({ ...input, action: "delete" }),
  ),
  studio_project_clone: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      // Cloning writes outside the assistant's folder (1687 AC-05).
      yield* refuseNarrowProjectEnvironmentWrite((yield* readCaller()).caller?.projectId);
      // A clone lands outside every project, so only a grant covering every
      // project here may make one.
      const work = yield* workGrantOf(yield* readCaller());
      if (work !== undefined) yield* refuseRevoked(work);
      if (work !== undefined && work.grant.projects.kind !== "all")
        return yield* new OrchestratorMcpFailure({
          code: "outside_grant_scope",
          message: `This machine lets ${work.coordinatorLabel}'s work use only some of its projects, so it cannot clone repositories here. Ask the user here, or widen what ${work.coordinatorLabel} may use in Settings > Machines > Who can run work here.`,
        });
      return yield* agentClone(input);
    }),
  ),
  studio_project_add_to_machine: McpToolAccess.writesEnvironment((input) =>
    addProjectToMachine(input),
  ),
  studio_folder_copy_receive: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      // Only the machine copying its project folder here, under a grant covering
      // every project here (as for a clone), drives this side; its agents may not.
      const caller = yield* readCaller();
      const work = yield* workGrantOf(caller);
      if (work === undefined || work.origin !== undefined)
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only another Persi machine copies a project folder here.",
        });
      yield* refuseRevoked(work);
      if (work.grant.projects.kind !== "all")
        return yield* new OrchestratorMcpFailure({
          code: "outside_grant_scope",
          message: `This machine lets ${work.coordinatorLabel}'s work use only some of its projects, so it cannot add projects here. Ask the user here, or widen what ${work.coordinatorLabel} may use in Settings > Machines > Who can run work here.`,
        });
      return yield* receiveAgentCopy(input, {
        environmentId: work.grant.coordinatorEnvironmentId,
        label: work.coordinatorLabel,
        // Sealed secrets of a copy: the bar a secret sent with studio_file_transfer meets.
        mayCarrySecrets:
          work.grant.owner === "self" &&
          McpInvocationContext.clientRuntimeModeCeiling(caller.scope.client) === "full-access",
      });
    }),
  ),
  studio_project_link_accept: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      // Only the machine that just added this project here (under a grant covering
      // every project, as for its clone and create) links it to its own; work it
      // started here runs as an agent and may not.
      const work = yield* workGrantOf(yield* readCaller());
      if (work === undefined || work.origin !== undefined)
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only another Persi machine links a project it added here.",
        });
      yield* refuseRevoked(work);
      if (work.grant.projects.kind !== "all")
        return yield* new OrchestratorMcpFailure({
          code: "outside_grant_scope",
          message: `This machine lets ${work.coordinatorLabel}'s work use only some of its projects, so it cannot link projects here.`,
        });
      const link = yield* ProjectLink.ProjectLink;
      return yield* link
        .accept(input)
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
    }),
  ),
  studio_model_preference: McpToolAccess.actsAsCaller((input) => modelPreference(input)),
});
