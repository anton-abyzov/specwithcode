import * as WorktreeSetupTracker from "../project/WorktreeSetupTracker.ts";
import * as ProjectCloneTracker from "../project/ProjectCloneTracker.ts";
import { runtimeRootOf } from "../project/ProjectRuntimeRoot.ts";
import {
  folderlessAcceptsStrategy,
  folderlessFallbackStrategy,
  type LaunchFolderProject,
  NO_FOLDER_BRANCH_REFUSAL,
} from "./ThreadLaunchFolder.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import {
  CommandId,
  type ChatAttachment,
  type MessageId,
  type ModelSelection,
  type OrchestrationV2Actor,
  type OrchestrationV2CreationSource,
  type OrchestrationV2ProviderThreadNativeMetadata,
  type OrchestrationV2ThreadOrigin,
  type OrchestrationV2ThreadProjection,
  type ProviderDriverKind,
  type ProviderInteractionMode,
  type Project,
  ProjectId,
  providerEnforcesNoShell,
  type RunId,
  type RuntimeMode,
  type ScheduledTaskId,
  type TaskRoutingDecision,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import {
  buildTemporaryWorktreeBranchName,
  flattenTemporaryWorktreeBranchName,
  isTemporaryWorktreeBranch,
} from "@specweave-studio/shared/git";

import {
  isWindowsAbsolutePath,
  normalizeProjectPathForComparison,
  normalizeProjectPathForDispatch,
} from "@specweave-studio/shared/path";

import { fetchOrigin } from "../fleet/repositorySync.ts";
import * as ServerConfig from "../config.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import {
  createWorktreeSet,
  removeWorktreeSetMembers,
  resolveWorktreeSetRepositories,
} from "../git/worktreeSetGit.ts";
import { prepareWorktreeSetFolder } from "../worktreePlacement.ts";
import type { WorktreeSetMember } from "../worktreeSet.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { projectKeepsConversationsNarrow } from "../project/assistantNarrowMode.ts";
import { emptyThreadFolderLaunch } from "../mcp/toolkits/project/launchWorkspace.ts";
import {
  discoverProjectRepositories,
  resolveFolderRepository,
  validRepositoryNames,
} from "../project/ProjectRepositoryDiscovery.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as DeclaredRepositories from "../project/DeclaredRepositories.ts";
import { declaredGitRoot } from "../project/DeclaredRepositories.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as IdAllocator from "./IdAllocator.ts";
import type * as Orchestrator from "./Orchestrator.ts";
import { makeProviderFailure } from "./ProviderFailure.ts";
import { randomUuidV4 } from "./RandomUuid.ts";
import { seedLaunchBinding } from "../project/launchIncrement.ts";
import { linkProjectSkillsOnce } from "../project/worktreeProjectSkills.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

export type ThreadLaunchWorkspaceStrategy =
  | { readonly type: "root"; readonly branch?: string | undefined }
  | {
      readonly type: "existing_worktree";
      readonly worktreePath: string;
      readonly branch?: string | undefined;
      readonly repository?: string | undefined;
    }
  | {
      readonly type: "worktree";
      readonly baseRef: string;
      readonly branch?: string | undefined;
      readonly startFromOrigin?: boolean | undefined;
      readonly repository?: string | undefined;
      /** A worktree set (worktreeSet.ts): environment repository ids or paths relative to the root. */
      readonly repositories?: ReadonlyArray<string> | undefined;
      readonly repositoryBaseRef?: string | undefined;
    };

/** A nested repository checkout a launch runs git in instead of the project root. */
export interface LaunchRepositoryCheckout {
  readonly id: string;
  readonly path: string;
}

/** A project as a launch sees it: always with the folder its threads run in. */

interface LaunchRepositoryProject {
  readonly title: string;
  readonly workspaceRoot: string;
  readonly workspaceSettings?:
    | {
        readonly environment?:
          | {
              readonly repositories: ReadonlyArray<{
                readonly id: string;
                readonly localPath: string | null;
              }>;
            }
          | undefined;
      }
    | undefined;
}

/** Each environment repository's checkout, where the environment settings place it. */
export function projectRepositoryCheckouts(
  project: LaunchRepositoryProject,
): ReadonlyArray<LaunchRepositoryCheckout> {
  const root = normalizeProjectPathForDispatch(project.workspaceRoot);
  const separator = isWindowsAbsolutePath(root) ? "\\" : "/";
  return (project.workspaceSettings?.environment?.repositories ?? []).map((repo) => ({
    id: repo.id,
    path: normalizeProjectPathForDispatch(
      repo.localPath ??
        `${root.endsWith(separator) ? root : root + separator}.studio-repositories${separator}${repo.id}`,
    ),
  }));
}

/**
 * Match a launch's `repository` against the project's environment repositories,
 * by id or by the absolute path of the checkout. Anything else is rejected with
 * the valid choices, so a launch never silently runs in the project root.
 */
export function resolveLaunchRepository(
  project: LaunchRepositoryProject,
  requested: string,
):
  | { readonly ok: true; readonly checkout: LaunchRepositoryCheckout }
  | { readonly ok: false; readonly message: string } {
  const checkouts = projectRepositoryCheckouts(project);
  const byId = checkouts.find((checkout) => checkout.id === requested);
  if (byId !== undefined) return { ok: true, checkout: byId };
  if (requested.startsWith("/") || isWindowsAbsolutePath(requested)) {
    const path = normalizeProjectPathForComparison(requested);
    const byPath = checkouts.find(
      (checkout) => normalizeProjectPathForComparison(checkout.path) === path,
    );
    if (byPath !== undefined) return { ok: true, checkout: byPath };
  }
  const subject = `Repository "${requested}" is not one of project "${project.title}"'s environment repositories.`;
  if (checkouts.length === 0)
    return {
      ok: false,
      message: `${subject} The project has none; omit repository to use the project root (${project.workspaceRoot}).`,
    };
  return {
    ok: false,
    message: `${subject} Use one of these ids or checkout paths: ${checkouts
      .map((checkout) => `${checkout.id} (${checkout.path})`)
      .join(", ")}.`,
  };
}

export interface ThreadLaunchInitialMessage {
  readonly manualCodexCreditIntent?:
    | import("@specweave-studio/contracts").ManualCodexCreditIntent
    | undefined;
  readonly messageId?: MessageId;
  readonly scheduledTaskId?: ScheduledTaskId;
  readonly senderThreadId?: ThreadId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly context?: import("@specweave-studio/contracts").OrchestrationMessageContext | undefined;
}

export interface ThreadLaunchInput {
  readonly commandId: CommandId;
  readonly threadId?: ThreadId;
  readonly reuseExistingThread?: boolean;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly generateTitle?: boolean;
  readonly modelSelection: ModelSelection;
  /** The Auto routing decision behind `modelSelection`, kept on the thread. */
  readonly routing?: TaskRoutingDecision | undefined;
  /** Marks the new thread as a review of this work. */
  readonly reviewOf?: import("@specweave-studio/contracts").OrchestrationV2ReviewOf | undefined;
  /** The model the thread stands in for: its launch moved off it because it had no room. */
  readonly launchFallbackFrom?: ModelSelection | null | undefined;
  /** The outside client or machine that started the thread, shown in its header. */
  readonly origin?: OrchestrationV2ThreadOrigin | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly workspaceStrategy: ThreadLaunchWorkspaceStrategy;
  readonly initialMessage?: ThreadLaunchInitialMessage;
  /**
   * The SpecWeave increment the launch named, resolved before launch. Its
   * binding is seeded once the workspace is recorded, before the first turn.
   */
  readonly increment?:
    | {
        readonly root: string;
        readonly incrementId: string;
        /** Found only in another registered checkout of the repository (launchIncrement.ts). */
        readonly registered?: true | undefined;
      }
    | undefined;
  readonly importedNativeThread?: {
    readonly ref: {
      readonly driver: ProviderDriverKind;
      readonly nativeId: string;
      readonly strength: "strong";
    };
    readonly metadata?: OrchestrationV2ProviderThreadNativeMetadata;
  };
  readonly createdBy: OrchestrationV2Actor;
  readonly creationSource: OrchestrationV2CreationSource;
}

/** What workspace preparation reads from a launch; a retry rebuilds it from the run. */
type PreparationInput = Pick<
  ThreadLaunchInput,
  "commandId" | "projectId" | "workspaceStrategy" | "initialMessage" | "increment"
> & {
  /**
   * Set when a retry reuses the worktree its failed attempt created and
   * recorded. Its setup is tracked like a new one, but the thread already
   * records the workspace, and a branch rename may still be running.
   */
  readonly reusedWorktree?: { readonly baseRef: string };
};

export interface ThreadLaunchRetryInput {
  readonly commandId: CommandId;
  readonly threadId: ThreadId;
  readonly runId: RunId;
}

export interface ThreadLaunchResult {
  readonly threadId: ThreadId;
  readonly projection: OrchestrationV2ThreadProjection;
  readonly resumed: boolean;
}

export class ThreadLaunchError extends Schema.TaggedError<ThreadLaunchError>()(
  "ThreadLaunchError",
  {
    operation: Schema.Literals([
      "resolve-project",
      "resolve-repository",
      "read-receipt",
      "generate-metadata",
      "provision-worktree",
      "run-setup-script",
      "create-thread",
      "update-thread",
      "dispatch-message",
      "release-run",
      "fail-run",
    ]),
    commandId: CommandId,
    projectId: ProjectId,
    threadId: Schema.optional(ThreadId),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Thread launch ${this.commandId} failed during ${this.operation}.`;
  }
}

export class ThreadLaunchService extends Context.Service<
  ThreadLaunchService,
  {
    readonly launch: (
      input: ThreadLaunchInput,
    ) => Effect.Effect<ThreadLaunchResult, ThreadLaunchError>;
    /** Dispatches prepared-run.retry and prepares the run's workspace again. */
    readonly retryPreparation: (
      input: ThreadLaunchRetryInput,
    ) => Effect.Effect<Orchestrator.OrchestratorV2DispatchResult, Orchestrator.OrchestratorV2Error>;
  }
>()("specweave-studio/orchestration-v2/ThreadLaunchService") {}

const isThreadLaunchError = Schema.is(ThreadLaunchError);

function failureDetail(error: unknown): string {
  if (isThreadLaunchError(error)) {
    const cause = error.cause;
    const detail = cause instanceof Error ? cause.message : String(cause);
    return `Workspace preparation failed during ${error.operation.replaceAll("-", " ")}: ${detail}`;
  }
  return `Workspace preparation failed: ${error instanceof Error ? error.message : String(error)}`;
}

const make = Effect.gen(function* () {
  const projects = yield* ProjectService.ProjectService;
  const setupTracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
  const cloneTracker = yield* ProjectCloneTracker.ProjectCloneTracker;
  const terminals = yield* TerminalManager.TerminalManager;
  const git = yield* GitWorkflow.GitWorkflowService;
  const setupScripts = yield* ProjectSetupScriptRunner.ProjectSetupScriptRunner;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  // Worktree sets need the filesystem and the worktrees folder; a test layer may lack them.
  const declared = yield* DeclaredRepositories.DeclaredRepositories;
  const setFileSystem = yield* Effect.serviceOption(FileSystem.FileSystem);
  const setPath = yield* Effect.serviceOption(Path.Path);
  const setConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const preparationScope = yield* Scope.make("sequential");
  const scheduledLaunches = yield* Ref.make<ReadonlySet<CommandId>>(new Set());
  yield* Effect.addFinalizer(() => Scope.close(preparationScope, Exit.void));

  const mapError =
    (input: PreparationInput, operation: ThreadLaunchError["operation"], threadId?: ThreadId) =>
    (cause: unknown) =>
      new ThreadLaunchError({
        operation,
        commandId: input.commandId,
        projectId: input.projectId,
        ...(threadId === undefined ? {} : { threadId }),
        cause,
      });

  /**
   * The checkout this launch runs git in: the requested environment repository,
   * or the project root when the strategy names none.
   */
  const resolveGitRoot = Effect.fn("ThreadLaunchService.resolveGitRoot")(function* (
    input: PreparationInput,
    project: LaunchRepositoryProject,
    threadId?: ThreadId,
    /** The check before the thread exists: a missing clone is named, and made during preparation. */
    cloneLater = false,
  ) {
    const strategy = input.workspaceStrategy;
    const requested = strategy.type === "root" ? undefined : strategy.repository;
    if (requested === undefined) return { cwd: project.workspaceRoot, repository: null };
    const resolved = resolveLaunchRepository(project, requested);
    if (!resolved.ok) {
      const inFolder = yield* Effect.promise(() =>
        resolveFolderRepository(project.workspaceRoot, requested),
      );
      if (inFolder?.relativePath === ".") return { cwd: project.workspaceRoot, repository: null };
      if (inFolder !== null)
        return {
          cwd: inFolder.path,
          repository: { id: inFolder.relativePath, path: inFolder.path },
        };
      // Not here by id or path: a repository the project declares, found by origin.
      const byOrigin = yield* declaredGitRoot(declared, input.projectId, project, requested, {
        checkouts: projectRepositoryCheckouts(project),
        cloneLater,
        // An existing worktree is of a checkout already here; nothing is cloned to find one.
        refuseClone:
          strategy.type === "existing_worktree"
            ? `Repository "${requested}" is not on this machine, so it has no existing worktree to use.`
            : null,
      }).pipe(Effect.mapError(mapError(input, "resolve-repository", threadId)));
      if (byOrigin !== null) return byOrigin;
      const names = validRepositoryNames(
        yield* Effect.promise(() =>
          discoverProjectRepositories({ projectId: input.projectId, ...project }),
        ),
      );
      return yield* mapError(input, "resolve-repository", threadId)(resolved.message + names);
    }
    const { checkout } = resolved;
    const isRepository = yield* git
      .isRepository(checkout.path)
      .pipe(Effect.orElseSucceed(() => false));
    if (!isRepository)
      return yield* mapError(
        input,
        "resolve-repository",
        threadId,
      )(
        `Repository "${checkout.id}" has no git checkout at ${checkout.path}. Prepare it in the project's environment settings, then launch again.`,
      );
    return { cwd: checkout.path, repository: checkout };
  });

  const readReceipt = (input: ThreadLaunchInput, commandId: CommandId) =>
    receipts
      .getByCommandId(commandId)
      .pipe(Effect.mapError(mapError(input, "read-receipt", input.threadId)));

  const validateReusableThread = Effect.fn("ThreadLaunchService.validateReusableThread")(function* (
    input: ThreadLaunchInput,
    threadId: ThreadId,
  ) {
    const projection = yield* threads
      .getThreadRecords(threadId, ["runs"])
      .pipe(Effect.mapError(mapError(input, "update-thread", threadId)));
    if (
      projection.thread.projectId !== input.projectId ||
      projection.thread.archivedAt !== null ||
      projection.thread.deletedAt !== null ||
      (yield* threads
        .getMessageCount(threadId)
        .pipe(Effect.mapError(mapError(input, "update-thread", threadId)))) > 0 ||
      projection.runs.length > 0
    ) {
      return yield* mapError(
        input,
        "update-thread",
        threadId,
      )("Only an empty active thread in the target project can change workspace during launch.");
    }
  });

  /**
   * The project with the folder this launch runs in: its own, or for a project with no
   * folder its app-managed one (made now). Such a project has no repository, so only a
   * plain launch in that folder is accepted.
   */
  const withLaunchFolder = Effect.fn("ThreadLaunchService.withLaunchFolder")(function* (
    input: PreparationInput,
    project: Project,
    threadId?: ThreadId,
  ) {
    if (project.workspaceRoot !== null) return project as LaunchFolderProject;
    if (!folderlessAcceptsStrategy(input.workspaceStrategy))
      return yield* mapError(input, "resolve-repository", threadId)(NO_FOLDER_BRANCH_REFUSAL);
    const root = yield* runtimeRootOf(project);
    if (root === null)
      return yield* mapError(
        input,
        "resolve-project",
        threadId,
      )("The project's app folder could not be made.");
    return { ...project, workspaceRoot: root } as LaunchFolderProject;
  });

  const prepareInBackground = Effect.fn("ThreadLaunchService.prepareInBackground")(function* (
    input: PreparationInput,
    threadId: ThreadId,
    runId: RunId | null,
  ) {
    const project = yield* projects.getById(input.projectId).pipe(
      Effect.mapError(mapError(input, "resolve-project", threadId)),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(mapError(input, "resolve-project", threadId)("Project no longer exists.")),
          onSome: Effect.succeed,
        }),
      ),
      Effect.flatMap((found) => withLaunchFolder(input, found, threadId)),
    );
    const gitRoot = yield* resolveGitRoot(input, project, threadId);

    const reused = input.reusedWorktree;
    const tracked = input.workspaceStrategy.type === "worktree" || reused !== undefined;
    let createdWorktreePath: string | null = null;
    let createdSet: {
      readonly folder: string;
      readonly members: ReadonlyArray<WorktreeSetMember>;
    } | null = null;
    let setupTerminalId: string | null = null;
    let workspaceRecorded = false;
    if (input.workspaceStrategy.type === "worktree") {
      yield* setupTracker.begin({
        threadId,
        branch: input.workspaceStrategy.branch ?? null,
        baseRef: input.workspaceStrategy.baseRef,
        stages: ["fetch", "checkout", "setup-script", "agent"],
        fiber: yield* Effect.fiber,
      });
    } else if (reused !== undefined) {
      yield* setupTracker.begin({
        threadId,
        branch: input.workspaceStrategy.branch ?? null,
        baseRef: reused.baseRef,
        stages: ["setup-script", "agent"],
        fiber: yield* Effect.fiber,
      });
    }
    yield* Effect.gen(function* () {
      const initialMessage = input.initialMessage;
      const generateBranchNameFor = (cwd: string, message: ThreadLaunchInitialMessage) =>
        Effect.gen(function* () {
          const settings = resolveProjectSettings(
            yield* serverSettings.getSettings,
            input.projectId,
          ).settings;
          const modelSelection =
            settings.sourceControlWriterModelSelection === null
              ? settings.textGenerationModelSelection
              : ServerSettings.resolveSourceControlWriterModelSelection(
                  settings,
                  yield* providerRegistry.getProviders,
                );
          return yield* textGeneration
            .generateBranchName({
              naming: {
                mode: settings.branchNamingMode,
                prefix: settings.branchNamePrefix,
                instructions: settings.branchNameInstructions,
              },
              cwd,
              message: message.text,
              attachments: message.attachments,
              ...(message.context ? { context: message.context } : {}),
              modelSelection,
            })
            .pipe(
              Effect.map((result) => ({
                branch: result.branch,
                exactName: settings.branchNamingMode === "custom",
              })),
            );
        });

      // The server owns worktree naming: without an explicit branch, provision
      // under a temporary `studio/<hash>` name so the worktree never waits on
      // name generation, then rename in the background below.
      const requestedBranch = input.workspaceStrategy.branch;
      let branch: string | null;
      if (input.workspaceStrategy.type === "worktree" && requestedBranch === undefined) {
        const uuid = yield* randomUuidV4;
        branch = buildTemporaryWorktreeBranchName(() => uuid.replaceAll("-", ""));
      } else {
        branch = requestedBranch ?? null;
      }
      let worktreePath =
        input.workspaceStrategy.type === "existing_worktree"
          ? input.workspaceStrategy.worktreePath
          : null;
      // An empty list (see `launch`): the thread starts in its own folder, no worktree yet.
      const setRepositories =
        input.workspaceStrategy.type === "worktree" &&
        input.workspaceStrategy.repository === undefined
          ? (input.workspaceStrategy.repositories ?? null)
          : null;
      if (input.workspaceStrategy.type === "worktree" && setRepositories !== null) {
        // One thread folder with a worktree of each repository, on one branch.
        const strategy = input.workspaceStrategy;
        if (Option.isNone(setFileSystem) || Option.isNone(setPath) || Option.isNone(setConfig))
          return yield* mapError(
            input,
            "provision-worktree",
            threadId,
          )("Worktree sets are not available on this server.");
        const services = <A, E>(
          effect: Effect.Effect<
            A,
            E,
            FileSystem.FileSystem | Path.Path | GitWorkflow.GitWorkflowService
          >,
        ) =>
          effect.pipe(
            Effect.provideService(FileSystem.FileSystem, setFileSystem.value),
            Effect.provideService(Path.Path, setPath.value),
            Effect.provideService(GitWorkflow.GitWorkflowService, git),
          );
        if (runId !== null) {
          yield* threads
            .dispatch({
              type: "prepared-run.progress",
              commandId: CommandId.make(`${input.commandId}:progress:worktree`),
              threadId,
              runId,
              phase: "worktree",
            })
            .pipe(Effect.mapError(mapError(input, "update-thread", threadId)));
        }
        yield* setupTracker.stageStatus(threadId, "fetch", "skipped");
        // A repository the project declares is found here by origin, and cloned when missing.
        const named = yield* declared
          .resolve({
            project: { id: input.projectId, workspaceRoot: project.workspaceRoot },
            checkouts: projectRepositoryCheckouts(project),
            entries: setRepositories,
          })
          .pipe(Effect.mapError(mapError(input, "resolve-repository", threadId)));
        const members = yield* services(
          resolveWorktreeSetRepositories(project.workspaceRoot, named.checkouts, named.entries),
        ).pipe(Effect.mapError(mapError(input, "resolve-repository", threadId)));
        // A `studio/` prefix collides with a `studio` branch in any member.
        if (branch !== null && isTemporaryWorktreeBranch(branch) && branch.includes("/"))
          branch = flattenTemporaryWorktreeBranchName(branch);
        const placementSettings = resolveProjectSettings(
          yield* serverSettings.getSettings,
          input.projectId,
        ).settings;
        const folder = yield* services(
          prepareWorktreeSetFolder({
            setting: placementSettings.worktreesDirectory,
            mode: placementSettings.worktreeLocationMode,
            defaultDir: setConfig.value.worktreesDir,
            projectRoot: project.workspaceRoot,
            branch: branch!,
            path: setPath.value,
          }),
        ).pipe(Effect.mapError(mapError(input, "provision-worktree", threadId)));
        if (folder === null)
          return yield* mapError(
            input,
            "provision-worktree",
            threadId,
          )(
            `The worktree location "${placementSettings.worktreesDirectory}" must be an absolute folder on this machine, not a drive root, and outside the project folder. Change it in Settings → Machines → Storage.`,
          );
        yield* setupTracker.stageStatus(threadId, "checkout", "running");
        yield* services(
          createWorktreeSet({
            folder,
            members,
            branch: branch!,
            projectRoot: project.workspaceRoot,
            baseRef: strategy.baseRef,
            memberBaseRef: members.length === 1 ? strategy.repositoryBaseRef : undefined,
            startFromOrigin: strategy.startFromOrigin === true,
            submodules: placementSettings.worktreeSubmodules,
          }),
        ).pipe(
          Effect.mapError(mapError(input, "provision-worktree", threadId)),
          // A cancel mid-checkout waits so the error handler knows what to remove.
          Effect.tap(() => Effect.sync(() => void (createdSet = { folder, members }))),
          Effect.uninterruptible,
        );
        worktreePath = folder;
        const setBranch = branch;
        yield* setupTracker.update(threadId, (snapshot) => ({
          ...snapshot,
          worktreePath: folder,
          branch: setBranch,
        }));
        yield* setupTracker.stageStatus(threadId, "checkout", "done");
      } else if (input.workspaceStrategy.type === "worktree") {
        if (runId !== null) {
          yield* threads
            .dispatch({
              type: "prepared-run.progress",
              commandId: CommandId.make(`${input.commandId}:progress:worktree`),
              threadId,
              runId,
              phase: "worktree",
            })
            .pipe(Effect.mapError(mapError(input, "update-thread", threadId)));
        }
        let startRef = input.workspaceStrategy.baseRef;
        // "Start from origin" is a stored default; repos without the requested
        // remote branch fall back to the local base branch.
        const startFromOrigin =
          input.workspaceStrategy.startFromOrigin === true &&
          (yield* git
            .remoteExists({ cwd: gitRoot.cwd, remoteName: "origin" })
            .pipe(Effect.mapError(mapError(input, "provision-worktree", threadId))));
        yield* setupTracker.stageStatus(threadId, "fetch", startFromOrigin ? "running" : "skipped");
        if (startFromOrigin) {
          yield* git
            .fetchRemote({
              cwd: gitRoot.cwd,
              remoteName: "origin",
              refName: input.workspaceStrategy.baseRef,
            })
            .pipe(
              // An unreachable origin never stops a thread: another address may answer, and
              // otherwise it starts from what this machine has and the first turn says so.
              Effect.catch(() =>
                Effect.tryPromise((signal) => fetchOrigin(gitRoot.cwd, { signal })).pipe(
                  Effect.orElseSucceed(() => null),
                ),
              ),
            );
          const remoteBaseExists = yield* git
            .remoteBranchExists({
              cwd: gitRoot.cwd,
              refName: input.workspaceStrategy.baseRef,
              remoteName: "origin",
            })
            .pipe(Effect.mapError(mapError(input, "provision-worktree", threadId)));
          if (remoteBaseExists) {
            startRef = yield* git
              .resolveRemoteTrackingCommit({
                cwd: gitRoot.cwd,
                refName: input.workspaceStrategy.baseRef,
                fallbackRemoteName: "origin",
              })
              .pipe(
                Effect.map((resolved) => resolved.commitSha),
                Effect.mapError(mapError(input, "provision-worktree", threadId)),
              );
          }
        }
        if (startFromOrigin) yield* setupTracker.stageStatus(threadId, "fetch", "done");
        // A launcher can name a base branch it saw in another checkout, such as
        // a parent repository or a sibling clone. A new project starts with
        // only its first branch, so `git worktree add` would fail with
        // "invalid reference". Start from the project's checked-out branch
        // instead of dead-ending the launch. A launch that names its repository
        // asked for that repository's ref, so it fails instead.
        let baseRefName = input.workspaceStrategy.baseRef;
        const startRefExists = yield* git
          .hasCommit({ cwd: gitRoot.cwd, refName: startRef })
          .pipe(Effect.mapError(mapError(input, "provision-worktree", threadId)));
        if (!startRefExists && gitRoot.repository !== null) {
          return yield* mapError(
            input,
            "provision-worktree",
            threadId,
          )(
            `Base ref "${input.workspaceStrategy.baseRef}" was not found in repository "${gitRoot.repository.id}" (${gitRoot.repository.path}).`,
          );
        }
        if (!startRefExists) {
          const currentRef = yield* git.localStatus({ cwd: gitRoot.cwd }).pipe(
            Effect.map((status) => status.refName),
            Effect.orElseSucceed(() => null),
          );
          const currentRefExists =
            currentRef !== null &&
            (yield* git
              .hasCommit({ cwd: gitRoot.cwd, refName: `refs/heads/${currentRef}` })
              .pipe(Effect.orElseSucceed(() => false)));
          if (currentRef !== null && currentRefExists) {
            yield* Effect.logWarning(
              "Requested worktree base is missing; starting from the checked-out branch",
              { threadId, requestedBaseRef: startRef, fallbackBaseRef: currentRef },
            );
            startRef = currentRef;
            baseRefName = currentRef;
          }
        }
        if (
          branch !== null &&
          isTemporaryWorktreeBranch(branch) &&
          branch.includes("/") &&
          (yield* git
            .hasCommit({
              cwd: gitRoot.cwd,
              refName: `refs/heads/${branch.slice(0, branch.indexOf("/"))}`,
            })
            .pipe(Effect.mapError(mapError(input, "provision-worktree", threadId))))
        ) {
          branch = flattenTemporaryWorktreeBranchName(branch);
        }
        yield* setupTracker.stageStatus(threadId, "checkout", "running");
        const placementSettings = resolveProjectSettings(
          yield* serverSettings.getSettings,
          input.projectId,
        ).settings;
        const worktree = yield* git
          .createWorktree(
            {
              cwd: gitRoot.cwd,
              refName: startRef,
              newRefName: branch!,
              baseRefName,
              path: null,
            },
            {
              worktreesDirectory: placementSettings.worktreesDirectory,
              ...(placementSettings.worktreeLocationMode !== undefined
                ? { worktreeLocationMode: placementSettings.worktreeLocationMode }
                : {}),
              submodules: placementSettings.worktreeSubmodules,
              progress: {
                onWorktreeClaimed: (path) =>
                  Effect.sync(() => {
                    createdWorktreePath = path;
                  }),
                onCheckoutProgress: (progress) =>
                  setupTracker.stage(threadId, "checkout", { percent: progress.percent }),
              },
            },
          )
          .pipe(Effect.mapError(mapError(input, "provision-worktree", threadId)));
        worktreePath = worktree.worktree.path;
        branch = worktree.worktree.refName;
        createdWorktreePath = worktreePath;
        yield* setupTracker.update(threadId, (snapshot) => ({ ...snapshot, worktreePath, branch }));
        yield* setupTracker.stageStatus(threadId, "checkout", "done");
      }

      // A reused worktree is already recorded, and rewriting it could undo
      // the first attempt's branch rename.
      if (reused === undefined) {
        yield* threads
          .dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make(`${input.commandId}:workspace`),
            threadId,
            branch,
            worktreePath,
          })
          .pipe(Effect.mapError(mapError(input, "update-thread", threadId)));
      }
      workspaceRecorded = true;
      yield* linkProjectSkillsOnce(project.workspaceRoot, worktreePath);
      if (input.increment !== undefined) {
        const increment = input.increment;
        yield* Effect.promise(() =>
          seedLaunchBinding({
            threadId,
            increment,
            workspaceRoot: project.workspaceRoot,
            // A set's planning stays in the project root, never a member's copy.
            worktreePath: createdSet === null ? worktreePath : null,
          }),
        );
      }

      // Rename temporary branches (server-invented above, or sent by clients
      // that name worktrees themselves) in the background so generation latency
      // never delays provisioning or the provider turn. The temporary name
      // simply sticks if generation or the rename fails.
      if (
        reused === undefined &&
        worktreePath !== null &&
        branch !== null &&
        initialMessage !== undefined &&
        isTemporaryWorktreeBranch(branch)
      ) {
        const oldBranch = branch;
        const worktreeCwd = worktreePath;
        // Every member of a set takes the name the first one gets.
        const renameCwds =
          createdSet === null || Option.isNone(setPath)
            ? [worktreeCwd]
            : createdSet.members.map((member) =>
                member.relativePath === ""
                  ? createdSet!.folder
                  : setPath.value.join(createdSet!.folder, member.relativePath),
              );
        // A folder with no repository yet has no branch to rename: the thread takes the name.
        const firstCwd = renameCwds[0];
        yield* generateBranchNameFor(firstCwd ?? project.workspaceRoot, initialMessage).pipe(
          Effect.flatMap(({ branch: newBranch, exactName }) =>
            (firstCwd === undefined
              ? Effect.succeed({ branch: newBranch })
              : git.renameBranch({
                  cwd: firstCwd,
                  oldBranch,
                  newBranch,
                  ...(exactName ? { exactName: true } : {}),
                })
            ).pipe(
              Effect.tap((renamed) => {
                // If a later member cannot take the name, put the renamed
                // ones back so the whole set stays on one branch.
                const done: Array<string> = renameCwds.slice(0, 1);
                return Effect.forEach(
                  renameCwds.slice(1),
                  (cwd) =>
                    git
                      .renameBranch({
                        cwd,
                        oldBranch,
                        newBranch: renamed.branch,
                        exactName: true,
                      })
                      .pipe(Effect.tap(() => Effect.sync(() => void done.push(cwd)))),
                  { discard: true },
                ).pipe(
                  Effect.tapError(() =>
                    Effect.forEach(
                      done,
                      (cwd) =>
                        git
                          .renameBranch({
                            cwd,
                            oldBranch: renamed.branch,
                            newBranch: oldBranch,
                            exactName: true,
                          })
                          .pipe(Effect.ignore),
                      { discard: true },
                    ),
                  ),
                );
              }),
            ),
          ),
          Effect.flatMap((renamed) =>
            threads.dispatch({
              type: "thread.metadata.update",
              commandId: CommandId.make(`${input.commandId}:branch-rename`),
              threadId,
              branch: renamed.branch,
              worktreePath: worktreeCwd,
            }),
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning("Thread worktree branch rename failed", {
              commandId: input.commandId,
              threadId,
              oldBranch,
              cause,
            }),
          ),
          Effect.forkIn(preparationScope),
        );
      }

      const cwd = worktreePath ?? project.workspaceRoot;
      if (runId !== null) {
        yield* threads
          .dispatch({
            type: "prepared-run.progress",
            commandId: CommandId.make(`${input.commandId}:progress:setup`),
            threadId,
            runId,
            phase: "setup",
          })
          .pipe(Effect.mapError(mapError(input, "update-thread", threadId)));
      }
      yield* setupTracker.stageStatus(threadId, "setup-script", "running");
      // A narrow project's setup scripts never run (1687 AC-05): its
      // conversations have no shell, so a saved script would be the shell.
      const setup = yield* (
        createdSet?.members.length === 0 || projectKeepsConversationsNarrow(project)
          ? Effect.succeed({ status: "no-script" as const })
          : setupScripts.runForThread({
              threadId,
              projectId: input.projectId,
              projectCwd: project.workspaceRoot,
              worktreePath: cwd,
              ...(tracked
                ? {
                    observeCompletion: {
                      onOutputLine: (line: string) =>
                        setupTracker.appendTail(threadId, "setup-script", line),
                    },
                  }
                : {}),
              project: {
                id: project.id,
                workspaceRoot: project.workspaceRoot,
                scripts: project.scripts,
              },
            })
      ).pipe(Effect.mapError(mapError(input, "run-setup-script", threadId)));

      let awaitAsyncSetup = Effect.void;
      if (setup.status === "started") {
        setupTerminalId = setup.terminalId;
        yield* setupTracker.update(threadId, (snapshot) => ({
          ...snapshot,
          setupScript: {
            name: setup.scriptName,
            command: setup.scriptCommand,
            terminalId: setup.terminalId,
          },
        }));
        if (setup.completion) {
          const awaitCompletion = Effect.gen(function* () {
            const completion = yield* setup.completion!;
            yield* setupTracker.stage(threadId, "setup-script", {
              status: completion.exitCode === 0 ? "done" : "failed",
              detail: `exited with ${completion.exitCode ?? "no exit code"}`,
            });
            if (completion.exitCode !== 0 && !setup.async)
              return yield* mapError(
                input,
                "run-setup-script",
                threadId,
              )(`Setup script exited with ${completion.exitCode ?? "no exit code"}.`);
          });
          if (setup.async) {
            awaitAsyncSetup = awaitCompletion.pipe(
              Effect.catchCause((cause) =>
                setupTracker.stage(threadId, "setup-script", {
                  status: "failed",
                  detail: failureDetail(Cause.squash(cause)),
                }),
              ),
            );
          } else {
            yield* awaitCompletion;
          }
        } else {
          yield* setupTracker.stageStatus(threadId, "setup-script", "done");
        }
      } else {
        yield* setupTracker.stageStatus(threadId, "setup-script", "skipped");
      }
      yield* setupTracker.markUncancellable(threadId);
      yield* setupTracker.stageStatus(threadId, "agent", "running");
      if (runId !== null) {
        yield* threads
          .dispatch({
            type: "prepared-run.release",
            commandId: CommandId.make(`${input.commandId}:release`),
            threadId,
            runId,
          })
          .pipe(Effect.mapError(mapError(input, "release-run", threadId)));
      }
      yield* setupTracker.stageStatus(threadId, "agent", "done");
      yield* awaitAsyncSetup;
      yield* setupTracker.finish(threadId, "done");
    }).pipe(
      Effect.onError((cause) =>
        Effect.gen(function* () {
          const cancelled = Cause.hasInterruptsOnly(cause);
          const settledSetup = yield* setupTracker.finish(
            threadId,
            cancelled ? "cancelled" : "failed",
            cancelled ? null : failureDetail(Cause.squash(cause)),
          );
          // A cancelled setup can remove its clean checkout using a narrow,
          // revalidated ownership exception. Other owners or local data retain it.
          // A failed setup keeps a recorded worktree for retry and attempts to
          // remove one it never recorded, which a retry would otherwise duplicate.
          const abandonedSet = createdSet;
          if (
            abandonedSet !== null &&
            (cancelled || !workspaceRecorded) &&
            Option.isSome(setFileSystem) &&
            Option.isSome(setPath)
          ) {
            if (setupTerminalId)
              yield* terminals
                .close({ threadId, terminalId: setupTerminalId, deleteHistory: true })
                .pipe(Effect.ignore);
            const kept = yield* removeWorktreeSetMembers({
              folder: abandonedSet.folder,
              members: abandonedSet.members,
              ...(cancelled && settledSetup
                ? {
                    context: {
                      cancelledSetup: {
                        threadId,
                        verify: () =>
                          setupTracker
                            .get(threadId)
                            .pipe(
                              Effect.map(
                                (snapshot) =>
                                  snapshot?.phase === "cancelled" &&
                                  snapshot.sequence === settledSetup.sequence &&
                                  snapshot.worktreePath === abandonedSet.folder,
                              ),
                            ),
                      },
                    },
                  }
                : {}),
            }).pipe(
              Effect.provideService(FileSystem.FileSystem, setFileSystem.value),
              Effect.provideService(Path.Path, setPath.value),
              Effect.provideService(GitWorkflow.GitWorkflowService, git),
              Effect.orElseSucceed(() => [{ reason: "removal failed" }]),
            );
            if (kept.length === 0)
              yield* threads
                .dispatch({
                  type: "thread.metadata.update",
                  commandId: CommandId.make(`${input.commandId}:cancel-workspace`),
                  threadId,
                  worktreePath: null,
                  branch: null,
                })
                .pipe(Effect.ignore);
            else
              yield* Effect.logWarning("Failed to remove an abandoned thread worktree set", {
                commandId: input.commandId,
                threadId,
                path: abandonedSet.folder,
              });
          } else if (tracked && createdWorktreePath && (cancelled || !workspaceRecorded)) {
            if (setupTerminalId)
              yield* terminals
                .close({ threadId, terminalId: setupTerminalId, deleteHistory: true })
                .pipe(Effect.ignore);
            const removedPath = createdWorktreePath;
            // The thread forgets the worktree only once it is gone; a failed
            // removal leaves the directory for the user to clean up rather than
            // reusing a checkout that may be half written.
            yield* git
              .removeWorktree(
                { cwd: gitRoot.cwd, path: removedPath, force: false },
                cancelled && settledSetup
                  ? {
                      cancelledSetup: {
                        threadId,
                        verify: () =>
                          setupTracker
                            .get(threadId)
                            .pipe(
                              Effect.map(
                                (snapshot) =>
                                  snapshot?.phase === "cancelled" &&
                                  snapshot.sequence === settledSetup.sequence &&
                                  snapshot.worktreePath === removedPath,
                              ),
                            ),
                      },
                    }
                  : undefined,
              )
              .pipe(
                Effect.andThen(
                  threads
                    .dispatch({
                      type: "thread.metadata.update",
                      commandId: CommandId.make(`${input.commandId}:cancel-workspace`),
                      threadId,
                      worktreePath: null,
                      branch: null,
                    })
                    .pipe(Effect.ignore),
                ),
                Effect.catchCause((removeCause) =>
                  Effect.logWarning("Failed to remove an abandoned thread worktree", {
                    commandId: input.commandId,
                    threadId,
                    path: removedPath,
                    cause: removeCause,
                  }),
                ),
              );
          }
        }),
      ),
    );
  });

  const failPreparedRun = (
    input: Pick<PreparationInput, "commandId">,
    threadId: ThreadId,
    runId: RunId | null,
    cause: unknown,
  ) =>
    runId === null
      ? Effect.logWarning("Thread workspace preparation failed", {
          commandId: input.commandId,
          threadId,
          cause,
        })
      : threads
          .dispatch({
            type: "prepared-run.fail",
            commandId: CommandId.make(`${input.commandId}:fail`),
            threadId,
            runId,
            failure: makeProviderFailure({
              cause,
              message: failureDetail(cause),
              class: "validation_error",
              retryable: false,
            }),
          })
          .pipe(
            Effect.catchCause((persistCause) =>
              Effect.logWarning("Failed to persist thread workspace preparation failure", {
                commandId: input.commandId,
                threadId,
                cause,
                persistCause,
              }),
            ),
          );

  const reservePreparation = (commandId: CommandId) =>
    Ref.modify(scheduledLaunches, (scheduled) => {
      if (scheduled.has(commandId)) return [false, scheduled] as const;
      const next = new Set(scheduled);
      next.add(commandId);
      return [true, next] as const;
    });

  const releasePreparation = (commandId: CommandId) =>
    Ref.update(scheduledLaunches, (scheduled) => {
      const next = new Set(scheduled);
      next.delete(commandId);
      return next;
    });

  const schedulePreparation = Effect.fn("ThreadLaunchService.schedulePreparation")(function* (
    input: PreparationInput,
    threadId: ThreadId,
    runId: RunId | null,
  ) {
    yield* prepareInBackground(input, threadId, runId).pipe(
      Effect.onError((cause) =>
        failPreparedRun(
          input,
          threadId,
          runId,
          Cause.hasInterruptsOnly(cause) ? "Worktree setup cancelled." : Cause.squash(cause),
        ),
      ),
      Effect.ignoreCause,
      Effect.ensuring(releasePreparation(input.commandId)),
      Effect.forkIn(preparationScope),
    );
  });

  /** See `emptyThreadFolderLaunch`: the composer, routines, mobile and older clients arrive here. */
  const withEmptyThreadFolder = Effect.fn(function* (input: ThreadLaunchInput) {
    const project = Option.getOrUndefined(
      yield* projects.getById(input.projectId).pipe(Effect.orElseSucceed(() => Option.none())),
    );
    const fallback = folderlessFallbackStrategy(project, input.workspaceStrategy);
    if (fallback !== undefined) return { ...input, workspaceStrategy: fallback };
    const { workspaceStrategy, notice } = yield* Effect.promise(() =>
      emptyThreadFolderLaunch(
        input.workspaceStrategy,
        project?.workspaceRoot === null ? undefined : (project as LaunchFolderProject | undefined),
        input.initialMessage?.text,
      ),
    );
    const message = input.initialMessage;
    if (notice === null || message === undefined) return { ...input, workspaceStrategy };
    const text = message.text.trim() === "" ? notice : `${message.text}\n\n${notice}`;
    return { ...input, workspaceStrategy, initialMessage: { ...message, text } };
  });

  const launch: ThreadLaunchService["Service"]["launch"] = Effect.fn("ThreadLaunchService.launch")(
    function* (requested) {
      const input = yield* withEmptyThreadFolder(requested);
      yield* ProjectCloneTracker.rejectCommandsDuringClone(cloneTracker, {
        type: "thread.create",
        projectId: input.projectId,
      }).pipe(Effect.mapError(mapError(input, "resolve-project")));
      const project = yield* projects.getById(input.projectId).pipe(
        Effect.mapError(mapError(input, "resolve-project")),
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(mapError(input, "resolve-project")("Project not found.")),
            onSome: Effect.succeed,
          }),
        ),
      );
      if (project.workspaceSettings?.paused || project.workspaceSettings?.archived) {
        return yield* mapError(
          input,
          "resolve-project",
        )("Resume or restore the project before starting new threads.");
      }
      // A launch makes a conversation-classified thread. In a narrow project
      // an agent's launch holds to providers that enforce the no-shell mode,
      // however the model was resolved - routing, room checks or defaults - so
      // no agent can mint a full-shell conversation (1687 AC-05). A person's
      // own launch stays their choice; the setting then says it is not narrow.
      if (input.createdBy === "agent" && projectKeepsConversationsNarrow(project)) {
        const driver = (yield* providerRegistry.getProviders.pipe(
          Effect.orElseSucceed(() => []),
        )).find((provider) => provider.instanceId === input.modelSelection.instanceId)?.driver;
        if (!providerEnforcesNoShell(driver))
          return yield* mapError(
            input,
            "resolve-project",
          )(
            "This personal assistant's narrow mode holds only on providers that enforce it, so an agent's launch cannot start a conversation elsewhere. Leave the model choice out and keep the project's enforcing default, or ask the user to pick one.",
          );
        // The write boundary of a narrow conversation is the assistant's own
        // folder, so an agent's launch may not bind another checkout to the
        // thread or make a worktree that would become that boundary.
        if (input.workspaceStrategy.type !== "root")
          return yield* mapError(
            input,
            "resolve-project",
          )(
            "This personal assistant writes files only inside its own folder, so an agent's launch cannot bind another checkout or make a worktree for a conversation. Leave the workspace choice out.",
          );
      }
      // Reject an unknown repository before the thread exists, so the caller
      // sees why instead of a thread that fails during preparation.
      yield* resolveGitRoot(input, yield* withLaunchFolder(input, project), undefined, true);
      if (input.reuseExistingThread === true && input.threadId === undefined) {
        return yield* mapError(
          input,
          "update-thread",
        )("Reusing an existing thread requires a thread id.");
      }

      const launchReceipt = yield* readReceipt(input, input.commandId);
      return yield* Effect.gen(function* () {
        // A retried launch has no client-supplied id to replay against, so
        // recover the thread id its accepted create was recorded under before
        // allocating another one; a fresh id would only collide with the
        // recorded receipt.
        const reusableLaunchReceipt =
          input.threadId === undefined &&
          Option.isSome(launchReceipt) &&
          launchReceipt.value.status === "accepted" &&
          launchReceipt.value.commandType === "thread.create"
            ? launchReceipt.value
            : undefined;
        const candidateThreadId =
          input.threadId ??
          reusableLaunchReceipt?.threadId ??
          (yield* ids.allocate
            .thread({ projectId: input.projectId })
            .pipe(Effect.mapError(mapError(input, "create-thread"))));

        if (reusableLaunchReceipt !== undefined) {
          const shell = yield* threads
            .getThreadShell(candidateThreadId)
            .pipe(Effect.mapError(mapError(input, "create-thread", candidateThreadId)));
          if (shell === null) {
            return yield* mapError(input, "create-thread", candidateThreadId)("Thread not found.");
          }
          if (shell.projectId !== input.projectId) {
            return yield* mapError(
              input,
              "resolve-project",
              candidateThreadId,
            )("Project identity changed.");
          }
        }

        if (input.reuseExistingThread === true && Option.isNone(launchReceipt)) {
          yield* validateReusableThread(input, candidateThreadId);
        }

        // A Scratch thread launched at the project root runs in a folder of its
        // own. Only the first attempt claims one; a retry replays its create.
        const workspaceStrategy: ThreadLaunchWorkspaceStrategy =
          input.workspaceStrategy.type === "root" && Option.isNone(launchReceipt)
            ? Option.match(
                yield* managedFolders
                  .folderForThread({
                    projectId: input.projectId,
                    threadId: candidateThreadId,
                    text: input.initialMessage?.text ?? input.title,
                  })
                  .pipe(Effect.mapError(mapError(input, "provision-worktree", candidateThreadId))),
                {
                  onNone: () => input.workspaceStrategy,
                  onSome: (worktreePath) => ({ type: "existing_worktree", worktreePath }),
                },
              )
            : input.workspaceStrategy;
        const initialBranch = workspaceStrategy.branch ?? null;
        const initialWorktreePath =
          workspaceStrategy.type === "existing_worktree" ? workspaceStrategy.worktreePath : null;
        const claimDispatch =
          input.reuseExistingThread === true
            ? threads.dispatch({
                type: "thread.metadata.update",
                commandId: input.commandId,
                threadId: candidateThreadId,
                expectedEmpty: true,
              })
            : threads.dispatch({
                type: "thread.create",
                commandId: input.commandId,
                threadId: candidateThreadId,
                projectId: input.projectId,
                title: input.title,
                modelSelection: input.modelSelection,
                runtimeMode: input.runtimeMode,
                interactionMode: input.interactionMode,
                branch: initialBranch,
                worktreePath: initialWorktreePath,
                ...(input.routing === undefined ? {} : { routing: input.routing }),
                ...(input.reviewOf === undefined ? {} : { reviewOf: input.reviewOf }),
                ...(input.launchFallbackFrom == null
                  ? {}
                  : { launchFallbackFrom: input.launchFallbackFrom }),
                ...(input.origin === undefined ? {} : { origin: input.origin }),
                ...(input.importedNativeThread === undefined
                  ? {}
                  : { importedNativeThread: input.importedNativeThread }),
                createdBy: input.createdBy,
                creationSource: input.creationSource,
              });
        const claimed = yield* claimDispatch.pipe(
          Effect.mapError(
            mapError(
              input,
              input.reuseExistingThread === true ? "update-thread" : "create-thread",
              candidateThreadId,
            ),
          ),
        );
        const threadId =
          claimed.storedEvents.find((stored) => stored.event.type.startsWith("thread."))?.event
            .threadId ?? candidateThreadId;
        if (project.id !== input.projectId) {
          return yield* mapError(input, "resolve-project", threadId)("Project identity changed.");
        }

        let runId: RunId | null = null;
        let messageWasAlreadyAccepted = false;
        if (input.initialMessage !== undefined) {
          const messageCommandId = CommandId.make(`${input.commandId}:initial-message`);
          const messageReceipt = yield* readReceipt(input, messageCommandId);
          messageWasAlreadyAccepted = Option.isSome(messageReceipt);
          const messageId =
            input.initialMessage.messageId ??
            (yield* ids.allocate
              .message({ threadId, ordinal: 1 })
              .pipe(Effect.mapError(mapError(input, "dispatch-message", threadId))));
          const dispatched = yield* threads
            .dispatch({
              type: "message.dispatch",
              commandId: messageCommandId,
              threadId,
              messageId,
              text: input.initialMessage.text,
              ...(input.initialMessage.manualCodexCreditIntent
                ? { manualCodexCreditIntent: input.initialMessage.manualCodexCreditIntent }
                : {}),
              ...(input.initialMessage.scheduledTaskId === undefined
                ? {}
                : { scheduledTaskId: input.initialMessage.scheduledTaskId }),
              ...(input.initialMessage.senderThreadId === undefined
                ? {}
                : { senderThreadId: input.initialMessage.senderThreadId }),
              attachments: input.initialMessage.attachments,
              ...(input.initialMessage.context ? { context: input.initialMessage.context } : {}),
              ...(input.generateTitle === true ? { titleSeed: input.title } : {}),
              modelSelection: input.modelSelection,
              dispatchMode: { type: "defer_start", workspaceStrategy },
              createdBy: input.createdBy,
              creationSource: input.creationSource,
            })
            .pipe(Effect.mapError(mapError(input, "dispatch-message", threadId)));
          const runCreated = dispatched.storedEvents.find(
            (stored) => stored.event.type === "run.created",
          );
          runId = runCreated?.event.type === "run.created" ? runCreated.event.payload.id : null;
          if (runId === null) {
            return yield* mapError(
              input,
              "dispatch-message",
              threadId,
            )("Initial message was accepted without a durable run.");
          }
        }

        const projection = yield* threads
          .getThreadProjection(threadId)
          .pipe(Effect.mapError(mapError(input, "create-thread", threadId)));
        const runIsPreparing =
          runId !== null &&
          projection.runs.some((run) => run.id === runId && run.status === "preparing");
        const shouldSchedule = runId === null ? Option.isNone(launchReceipt) : runIsPreparing;
        // A retried root launch prepares the folder its first attempt bound, so
        // a Scratch thread keeps its own. Other root launches bind no folder.
        const boundWorktreePath = projection.thread.worktreePath;
        const preparationStrategy: ThreadLaunchWorkspaceStrategy =
          Option.isSome(launchReceipt) &&
          workspaceStrategy.type === "root" &&
          boundWorktreePath !== null
            ? {
                type: "existing_worktree",
                worktreePath: boundWorktreePath,
                branch: workspaceStrategy.branch,
              }
            : workspaceStrategy;
        if (shouldSchedule) {
          const ownsPreparation = yield* reservePreparation(input.commandId);
          if (ownsPreparation) {
            yield* Effect.gen(function* () {
              const preparationStillRequired =
                runId === null
                  ? true
                  : yield* threads.getThreadRecords(threadId, ["runs"], { runIds: [runId] }).pipe(
                      Effect.map((current) =>
                        current.runs.some((run) => run.id === runId && run.status === "preparing"),
                      ),
                      Effect.mapError(mapError(input, "update-thread", threadId)),
                    );
              if (preparationStillRequired) {
                yield* schedulePreparation(
                  { ...input, workspaceStrategy: preparationStrategy },
                  threadId,
                  runId,
                );
              } else {
                yield* releasePreparation(input.commandId);
              }
            }).pipe(Effect.onError(() => releasePreparation(input.commandId)));
          }
        }

        return {
          threadId,
          projection,
          resumed: Option.isSome(launchReceipt) || messageWasAlreadyAccepted,
        };
      });
    },
  );

  const retryPreparation: ThreadLaunchService["Service"]["retryPreparation"] = Effect.fn(
    "ThreadLaunchService.retryPreparation",
  )(function* (input) {
    const dispatched = yield* threads.dispatch({
      type: "prepared-run.retry",
      commandId: input.commandId,
      threadId: input.threadId,
      runId: input.runId,
    });
    // A replayed retry finds the run already past preparation, or prepared by
    // the attempt that first reserved this command.
    // From here the run is preparing again; anything that stops preparation
    // from being scheduled must fail it, or it would wait in preparing forever.
    const scheduled = yield* Effect.gen(function* () {
      // Only this run and its message, not the whole thread history.
      const { thread, runs } = yield* threads.getThreadRecords(input.threadId, ["runs"], {
        runIds: [input.runId],
      });
      const run = runs.find((candidate) => candidate.id === input.runId);
      const workspacePreparation = run?.workspacePreparation;
      if (run?.status !== "preparing" || workspacePreparation === undefined) return;
      if (!(yield* reservePreparation(input.commandId))) return;
      yield* scheduleRetriedPreparation(input, thread, run, workspacePreparation).pipe(
        Effect.onError(() => releasePreparation(input.commandId)),
      );
    }).pipe(Effect.exit);
    if (Exit.isFailure(scheduled)) {
      yield* failPreparedRun(input, input.threadId, input.runId, Cause.squash(scheduled.cause));
    }
    return dispatched;
  });

  const scheduleRetriedPreparation = Effect.fn("ThreadLaunchService.scheduleRetriedPreparation")(
    function* (
      input: ThreadLaunchRetryInput,
      thread: OrchestrationV2ThreadProjection["thread"],
      run: OrchestrationV2ThreadProjection["runs"][number],
      workspacePreparation: ThreadLaunchWorkspaceStrategy,
    ) {
      const { messages } = yield* threads.getThreadRecords(input.threadId, ["messages"], {
        messageIds: [run.userMessageId],
      });
      const message = messages.find((candidate) => candidate.id === run.userMessageId);
      // A worktree the failed attempt already created is reused, not created again.
      const reuse =
        workspacePreparation.type === "worktree" &&
        thread.worktreePath !== null &&
        thread.branch !== null
          ? {
              strategy: {
                type: "existing_worktree" as const,
                worktreePath: thread.worktreePath,
                branch: thread.branch,
                ...(workspacePreparation.repository === undefined
                  ? {}
                  : { repository: workspacePreparation.repository }),
              },
              reusedWorktree: { baseRef: workspacePreparation.baseRef },
            }
          : null;
      return yield* schedulePreparation(
        {
          commandId: input.commandId,
          projectId: thread.projectId,
          workspaceStrategy: reuse?.strategy ?? workspacePreparation,
          ...(reuse === null ? {} : { reusedWorktree: reuse.reusedWorktree }),
          ...(message === undefined
            ? {}
            : {
                initialMessage: {
                  text: message.text,
                  attachments: message.attachments,
                  ...(message.context ? { context: message.context } : {}),
                },
              }),
        },
        input.threadId,
        run.id,
      );
    },
  );

  return ThreadLaunchService.of({
    launch,
    retryPreparation,
  });
});

export const layer = Layer.effect(ThreadLaunchService, make);
