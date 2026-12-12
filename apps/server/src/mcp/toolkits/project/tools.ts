import { McpAttachmentInput } from "../attachment/input.ts";
import {
  NonNegativeInt,
  ModelSelection,
  TrimmedNonEmptyString,
  MessageId,
  ThreadId,
  RunId,
  OrchestrationV2RunStatus,
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  RuntimeMode,
  ProviderInteractionMode,
  Project,
  ProjectStruct,
  ProjectCreatePayload,
  ProjectCreateToolOptions,
  ProjectCreateToolResultFields,
  ProjectLinkAcceptInput,
  ProjectLinkAcceptResult,
  ProjectUpdatePayload,
  ProjectId,
  OrchestratorMcpFailure,
  OrchestratorMcpIncrementRef,
  OrchestratorMcpLaunchIncrement,
  OrchestratorMcpMachineRef,
  OrchestratorMcpDelegation,
  OrchestratorMcpOriginHint,
  OrchestratorMcpLaunchNeed,
  OrchestratorMcpMachineTarget,
  OrchestratorMcpTaskClassHint,
  OrchestratorMcpTaskLaneHint,
  OrchestratorMcpTierHint,
  THREAD_TITLE_RULE,
  ProviderInstanceId,
  TaskRoutingDecision,
  SourceControlCloneProtocol,
  SourceControlCloneRepositoryResult,
  OrchestratorMcpModelPreferenceInput,
  OrchestratorMcpModelPreferenceResult,
  RequestSpecweaveSetupInput,
  RequestSpecweaveSetupResult,
  SPECWEAVE_SETUP_INSTRUCTION,
  SpecweaveNeededLaunchResult,
  SpecweaveState,
} from "@specweave-studio/contracts";
import {
  AgentCopyReceiveInput,
  AgentCopyReceiveResult,
} from "../../../fleet/folderTransfer/agentCopy.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ServerConfig from "../../../config.ts";
import * as ThreadLaunchService from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as Crypto from "effect/Crypto";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import * as ProjectActionRequests from "../../../project/ProjectActionRequests.ts";
import { ProjectModelRole } from "../../../project/projectModelChange.ts";
import * as ProjectLink from "../../../project/ProjectLink.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ProjectCoordinatorService from "../../../project/ProjectCoordinatorService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SourceControlRepositoryService from "../../../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { INCREMENT_LAUNCH_INSTRUCTION } from "../../../project/launchIncrement.ts";
import { AgentCloneInput } from "./agentClone.ts";

const shared = {
  success: Project,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProjectService.ProjectService,
    Crypto.Crypto,
  ],
};
const ProjectListTool = Tool.make("studio_project_list", {
  ...shared,
  description:
    "List registered projects in this environment. A project's threads do not see the personal assistant here; it sees itself. Pages use the current project snapshot and may shift between calls.",
  parameters: Schema.Struct({
    cursor: Schema.optional(NonNegativeInt),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  }),
  success: Schema.Struct({
    projects: Schema.Array(Project),
    nextCursor: Schema.NullOr(NonNegativeInt),
    /** This machine's "No project" folder when it is on this page; it has no repository. */
    scratchProjectId: Schema.optional(ProjectId),
  }),
  dependencies: [...shared.dependencies, ManagedProjectFolders.ManagedProjectFolders],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const ProjectReadTool = Tool.make("studio_project_read", {
  ...shared,
  dependencies: [...shared.dependencies, ManagedProjectFolders.ManagedProjectFolders],
  description:
    "Read a registered project in this environment, including its workspace and saved scripts. specweaveState says whether SpecWeave is on, unfinished (plans written before setup) or off; for a plan in a project that is not on, call request_specweave_setup.",
  parameters: Schema.Struct({ projectId: ProjectId }),
  success: Schema.Struct({
    ...ProjectStruct.fields,
    /** 1396: on, unfinished or off; older machines leave it out. */
    specweaveState: Schema.optional(SpecweaveState),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
/**
 * 1396 AC-17: studio_project_create's `specweave`, and the result's word on
 * it. Both reach another machine's create too, so createOnMachine reads them.
 */
export const ProjectCreateSpecweaveOption = {
  specweave: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Set up SpecWeave (plans as specs with tasks, and a board) in a new code project, as the New project dialog's Use SpecWeave does. Defaults to true for a new folder; ignored for an existing folder and for a personal assistant.",
    }),
  ),
} as const;
export const ProjectCreateSpecweaveResult = {
  specweave: Schema.optional(
    Schema.String.annotate({
      description: "SpecWeave set up, or why not and what the user can press to set it up.",
    }),
  ),
} as const;
const ProjectCreateTool = Tool.make("studio_project_create", {
  ...shared,
  description:
    "Start a project the way the New project dialog does, or register an existing folder. With just title: a new Git repository with a README, an icon and a first commit, in <parentPath>/<slug> (a -2, -3 suffix when taken; the result has the final workspaceRoot), parentPath defaulting to the machine's projects folder such as ~/Projects. A parentPath that already is a project, or holds a project of that name, is used as it is. github:true (or {account}) then publishes a private GitHub repository with that machine's GitHub sign-in; published, repository, publishFailure and publishError say how it went, and a failed publish keeps the project. commitError says why a commit failed; the project exists either way. machine creates it on another machine in the fleet (id or label from studio_machine_list), under that machine's worker grant covering all its projects (parentPath works there; github does not, because publishing uses that machine's own sign-in and is its user's to do): it lives there only, and the result's next is the studio_thread_launch call that starts work there. With workspaceRoot instead, an existing folder is registered (createWorkspaceRootIfMissing makes it); a folder that is already a project returns that project, and defaultModelSelection there is the model the new project's threads start on (a project started from its title takes none: its threads start from the machine's model tracks). existing:true means nothing was made. A new code project starts with SpecWeave unless specweave:false; an existing folder never gets it here, and the result's specweave says \"SpecWeave set up.\" or why not. Clone separately with studio_project_clone when needed. Create a project only for the user's own work. A check, test, acceptance run or fixture rarely needs one: use studio_thread_launch with scratch:true, or a test server with its own home. When a check must drive a real project, pass origin:\"automated\" with its workspaceRoot; the sidebar then lists it under Automated, never among the user's projects. Delete it with studio_project_request when the check ends.",
  parameters: Schema.Struct({
    ...ProjectCreatePayload.fields,
    workspaceRoot: Schema.optional(TrimmedNonEmptyString),
    ...ProjectCreateToolOptions.fields,
    ...ProjectCreateSpecweaveOption,
  }),
  success: Schema.Struct({
    ...ProjectStruct.fields,
    ...ProjectCreateToolResultFields,
    ...ProjectCreateSpecweaveResult,
  }),
  dependencies: [...shared.dependencies, ManagedProjectFolders.ManagedProjectFolders, Path.Path],
}).annotate(Tool.Destructive, true);
const ProjectUpdateTool = Tool.make("studio_project_update", {
  ...shared,
  dependencies: [...shared.dependencies, ManagedProjectFolders.ManagedProjectFolders],
  description:
    "Update a registered project's settings. Omitted fields are preserved. Uses the same project service as the app. Project instructions, pause, auto-resume and the worker machine are the user's to change. So are its saved models: defaultModelSelection (the model new threads start on) and workspaceSettings.coordinatorModelSelection can be set here only while none is saved, in the project or in its Project settings; replacing or clearing a saved one is refused. To replace a saved model (action change_model), move a project to another folder, add an approved folder (action add_folder), or archive, restore or delete it, use studio_project_request: the user approves those.",
  parameters: Schema.Struct({ projectId: ProjectId, ...ProjectUpdatePayload.fields }),
}).annotate(Tool.Destructive, true);
const ProjectRequestResult = Schema.Struct({
  requestId: Schema.String,
  status: Schema.Literal("awaiting_user"),
  message: Schema.String,
});
const requestDependencies = [...shared.dependencies, ProjectActionRequests.ProjectActionRequests];
const ProjectRequestTool = Tool.make("studio_project_request", {
  ...shared,
  description:
    "Ask the user to archive, restore (unarchive), delete or move a project to another folder, to let the project's agents reach one more folder (add_folder), or to replace a model saved for the project (change_model). Persi shows an approval card in your thread; only the user can answer it, and Persi makes the change itself when they approve. End your turn after calling: the decision and its outcome arrive as the user's answer to the card. For change_folder pass workspaceRoot, an existing folder; the card says whether it is a checkout of the same repository, and the change is refused while the project has other running work. For add_folder pass folder, an existing absolute folder, for the calling thread's own project; the card names its real path, and it works while other threads run. Home, the filesystem root and credential folders such as ~/.ssh are refused. For change_model pass role (threads: the model new threads start on; coordinator: the coordinator's own model) and modelSelection with every option to keep: the card names the current and the new model with their effort, Ultracode and context window and what the new choice leaves off, and exactly that selection is saved. The model and every option must be ones this machine lists (orchestrator_capabilities); a project whose threads start from model tracks takes no single thread model, here or through studio_project_update. Ask only when the user asked for the change. Deleting removes the project's threads, memory, plans and routines but never its folders or Git branches.",
  parameters: Schema.Struct({
    action: ProjectActionRequests.ProjectAction,
    projectId: Schema.optional(
      ProjectId.annotate({ description: "Omitted means the calling thread's project." }),
    ),
    workspaceRoot: Schema.optional(
      TrimmedNonEmptyString.annotate({
        description: "For change_folder: the absolute folder the project should use.",
      }),
    ),
    folder: Schema.optional(
      TrimmedNonEmptyString.annotate({
        description:
          "For add_folder: the absolute folder agents in the calling thread's project should also read and write.",
      }),
    ),
    role: Schema.optional(
      ProjectModelRole.annotate({
        description:
          "For change_model: threads for the model new threads start on, coordinator for the coordinator's own model.",
      }),
    ),
    modelSelection: Schema.optional(
      ModelSelection.annotate({
        description:
          "For change_model: the provider instance, model and options to save, from orchestrator_capabilities. Options left out are not kept, and the card says so.",
      }),
    ),
    reason: TrimmedNonEmptyString.annotate({
      description: "One sentence the user reads on the card: why this change is needed.",
    }),
  }),
  success: ProjectRequestResult,
  dependencies: requestDependencies,
}).annotate(Tool.Destructive, true);
const ProjectDeleteTool = Tool.make("studio_project_delete", {
  ...shared,
  description:
    "Ask the user to delete a project. Same as studio_project_request with action delete: Persi shows an approval card in your thread and deletes the project only if the user approves. End your turn after calling. Deleting removes the project's threads, memory, plans and routines but never its folders or Git branches.",
  parameters: Schema.Struct({
    projectId: ProjectId,
    reason: Schema.optional(
      TrimmedNonEmptyString.annotate({
        description: "One sentence the user reads on the card: why the project should go.",
      }),
    ),
  }),
  success: ProjectRequestResult,
  dependencies: requestDependencies,
}).annotate(Tool.Destructive, true);
const ProjectCloneTool = Tool.make("studio_project_clone", {
  ...shared,
  description:
    "Clone a repository using the app's source-control service. This only clones; register the returned cwd with studio_project_create. It runs up to 10 minutes; a failed clone into a missing or empty folder removes what it left there. An existing destination is never removed, and is used only with resumeExisting when it is a clean clone of the same repository.",
  parameters: AgentCloneInput,
  success: SourceControlCloneRepositoryResult,
  dependencies: [
    ...shared.dependencies,
    SourceControlRepositoryService.SourceControlRepositoryService,
    GitVcsDriver.GitVcsDriver,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);
const ProjectAddToMachineTool = Tool.make("studio_project_add_to_machine", {
  ...shared,
  description:
    "Put a project on another machine in the owner's fleet and register it there, linked to the project here, so studio_thread_launch can run work on that machine. Pass projectId to put a project from here there, or cloneUrl for any repository. A project with a Git remote is cloned there (its fork's clone URL is used) with that machine's own git credentials; only the repository's tracked files arrive, so ignored files such as .env stay here. A project with no Git remote, or one that is not a Git repository, is copied there as a folder instead, into a folder that must not exist yet (or be empty): everything but secret files and rebuildable folders (dependencies, build output); the answer's leftOut lists them. A project with no folder gets a copy with no folder there, linked to this one: its goal, instructions and memory follow, nothing is cloned or copied, and that machine must run a Persi that links such projects (omit destinationPath, branch and protocol). Either way, send any secret file the work needs with studio_file_transfer, which asks the owner. That machine needs a worker grant that covers all of its projects; otherwise it refuses and the user widens the grant there. Returns the project's id on that machine: launch with machine and machineProjectId set to it. For a branch of a cloned project, launch with workspaceStrategy {type:\"worktree\",baseRef:branch,startFromOrigin:true}.",
  parameters: Schema.Struct({
    machine: OrchestratorMcpMachineTarget.annotate({
      description:
        'The machine to add the project to: its id or label from studio_machine_list. Not "local": use studio_project_clone and studio_project_create for this machine.',
    }),
    projectId: Schema.optional(
      ProjectId.annotate({
        description:
          "A project on this machine to put there. Its origin remote (the fork, when it is one) is cloned; without a remote, its folder is copied. Not with cloneUrl.",
      }),
    ),
    cloneUrl: Schema.optional(
      TrimmedNonEmptyString.check(Schema.isMaxLength(2048)).annotate({
        description: "A git URL to clone there, when no project here has the repository.",
      }),
    ),
    destinationPath: Schema.optional(
      TrimmedNonEmptyString.annotate({
        description:
          "The folder on that machine, ~ meaning its home. Omitted: the project's folder relative to home here, or ~/<repository name>. It must not exist yet.",
      }),
    ),
    title: Schema.optional(
      TrimmedNonEmptyString.annotate({
        description:
          "The project's title there. Omitted: this project's title, or the repository name.",
      }),
    ),
    branch: Schema.optional(
      TrimmedNonEmptyString.annotate({
        description:
          "The branch the work there needs. The clone fetches every branch; the answer says how to launch on this one.",
      }),
    ),
    protocol: Schema.optional(SourceControlCloneProtocol),
  }),
  success: Schema.Struct({
    machine: OrchestratorMcpMachineRef,
    projectId: ProjectId.annotate({
      description: "The project's id on that machine. Pass it as machineProjectId.",
    }),
    title: Schema.String,
    workspaceRoot: Schema.NullOr(Schema.String).annotate({
      description: "The project's folder on that machine; null when that project has no folder.",
    }),
    remoteUrl: Schema.optional(
      Schema.String.annotate({ description: "The URL that machine cloned; absent for a copy." }),
    ),
    copied: Schema.optional(
      Schema.Boolean.annotate({
        description: "True when the project folder was copied there because it has no Git remote.",
      }),
    ),
    leftOut: Schema.optional(
      Schema.Struct({
        files: Schema.Number.annotate({
          description: "Files the copy left here: secrets plus counted rebuildable files.",
        }),
        secretFiles: Schema.Array(Schema.String).annotate({
          description:
            "Secret files that stayed here. Send each one the work needs with studio_file_transfer.",
        }),
        rebuildableFolders: Schema.Number.annotate({
          description: "Dependency and build-output folders left out; set them up again there.",
        }),
        rebuildableFolderPaths: Schema.optional(Schema.Array(Schema.String)),
      }),
    ),
    branch: Schema.optional(Schema.String),
    linked: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "True when the copy there is linked to the project here, so it is listed once with both machines.",
      }),
    ),
    linkProblem: Schema.optional(
      Schema.String.annotate({ description: "Why the copy is not linked. Tell the user." }),
    ),
    existingCopy: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "True when that machine already had this repository as a project of its own, so it was linked instead of cloned again.",
      }),
    ),
    next: Schema.String.annotate({ description: "How to start work there. Follow it." }),
  }),
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);
const ProjectLinkAcceptTool = Tool.make("studio_project_link_accept", {
  ...shared,
  description:
    "Internal, between Persi machines. After studio_project_add_to_machine adds a project here, the machine it came from links that copy to its own project. Agents never call this.",
  parameters: ProjectLinkAcceptInput,
  success: ProjectLinkAcceptResult,
  dependencies: [...shared.dependencies, ProjectLink.ProjectLink],
}).annotate(Tool.Destructive, true);
const FolderCopyReceiveTool = Tool.make("studio_folder_copy_receive", {
  ...shared,
  description:
    "Internal, between Persi machines. When studio_project_add_to_machine copies a project folder here, the machine it comes from runs this machine's side of the copy, one step per call, and links the copy to its project. Agents never call this.",
  parameters: AgentCopyReceiveInput,
  success: AgentCopyReceiveResult,
  dependencies: [
    ...shared.dependencies,
    ProjectLink.ProjectLink,
    FileSystem.FileSystem,
    Path.Path,
    // The folders it never copies into (app state, ~/.ssh and the like) follow this config.
    ServerConfig.ServerConfig,
  ],
}).annotate(Tool.Destructive, true);
const ThreadLaunchTool = Tool.make("studio_thread_launch", {
  ...shared,
  description:
    'Create an ordinary TOP-LEVEL thread with an explicit workspace binding before its agent starts. Use this when the user requests independent work or a new thread; use delegate_task for child subagents. Omit workspaceStrategy so the project\'s Use worktrees setting decides; working or committing on a branch does not need a worktree: tell the agent which branch to use in message. Only when Use worktrees is on, set workspaceStrategy to {type:"worktree",baseRef:"parent-branch",branch:"new-branch",startFromOrigin:false} for a new worktree based on local commits, or {type:"existing_worktree",worktreePath:"/absolute/path",branch:"existing-branch"} to use an existing checkout. For upstream commits, set startFromOrigin:true. When the project holds nested repositories, add repository (an id from the project\'s environment repositories, or that checkout\'s absolute path) so git runs in that repository instead of the project root; a baseRef missing there fails rather than falling back to another branch. Omitted workspaceStrategy means the project root, NOT the caller\'s worktree; when the project\'s Use worktrees setting is on, it means a new worktree off the project\'s checked-out branch instead. Pass {type:"root"} to work in the project root anyway. Pass effort when the user names one ("extra high" is xhigh). Pass provider (and tier frontier for the strongest model) when the user names a provider but no model. Omit projectId/modelSelection/modes to inherit those settings from the calling thread (a project coordinator uses the project worker model, else this host\'s default worker model); a caller outside a Persi thread must pass projectId and gets the project\'s default model. Set scratch:true instead of projectId for a thread without a project: it runs in a fresh folder of its own, outside any repository. A thread in a project starts its threads in that project; scratch from there also needs projectless:true, and only when the user asked for a chat outside any project. Exception: with machine naming one that has no copy of this project (studio_machine_list project.match none), scratch:true alone starts this project\'s helper there in a scratch folder; it stays listed under this project and reports back. Put the task in message. Do not ask the agent to create its own worktree via shell: that does not update the thread binding. Each call creates a new launch with no retry key; retain threadId and use studio_thread_read/studio_thread_wait to follow preparation. Called from a thread, each run of the new thread that completes or fails wakes the caller, on this machine too, so end the turn instead of polling. After errors or lost responses, inspect studio_thread_list before retrying. Attachments must be pending uploads. The new thread may not run with broader runtime or interaction modes than the caller: the calling Persi thread\'s own modes, or the permission mode an outside agent was approved with. ' +
    " In a Persi conversation, to search a paired machine, start a separate worker with studio_thread_launch, name the machine and describe only its task. The destination checks its grant: a machine that lets this one work only in some projects refuses a worker outside them, so pass machineProjectId when the user names a project that machine allows. Read the worker’s reply and use studio_file_transfer with direction get to fetch a file into the inbox. " +
    INCREMENT_LAUNCH_INSTRUCTION +
    " " +
    SPECWEAVE_SETUP_INSTRUCTION +
    ' With increment "new" there it starts no thread and returns launched false, needs "specweave".',
  parameters: Schema.Struct({
    machine: Schema.optional(
      OrchestratorMcpMachineTarget.annotate({
        description:
          'Run the thread on another machine in the owner\'s fleet: its id or label from studio_machine_list, or "local" for this one; a named machine that cannot take it is refused, never substituted, and never skipped for load, so call studio_machine_list first and name only a machine whose status is "ready" with a project that matches this one (any other status is refused, and its allow step is the user\'s to take). Omitted means the project\'s worker machines in saved order when a project coordinator calls (skipping unreachable, ungranted, model-lacking, or currently busy machines to the next free machine in order, and reporting why in placement.skipped and placement.note), otherwise this machine. The thread runs in the matching project there, with no broader modes than the user allowed for that machine; its completion wakes the caller unless reportBack is false.',
      }),
    ),
    machineProjectId: Schema.optional(
      ProjectId.annotate({
        description:
          "The project on that machine, when studio_machine_list reports no single match. Its id there, not here.",
      }),
    ),
    needs: Schema.optional(
      Schema.Array(OrchestratorMcpLaunchNeed)
        .check(Schema.isMinLength(1), Schema.isMaxLength(2))
        .annotate({
          description:
            'What the work needs from its machine: "ios_simulator" for running or testing an app in an iOS Simulator, "macos" for an Xcode build or other Mac-only work. Without machine, the thread goes to a connected machine that has it, in the usual order, and placement.note says which and why; a named machine known not to have it is refused. When no connected machine has it the launch is refused and says what is missing. A Mac that reports full Xcode is preferred for "macos"; one without it is used last, and placement.note says an Xcode build will fail there. For a Mac build from Linux or Windows: commit and push the branch (if the Mac lacks the project, add it with studio_project_add_to_machine first), launch with needs ["macos"] and workspaceStrategy {type:"worktree",baseRef:"<branch>",startFromOrigin:true} (with Use worktrees off there it starts in the project folder, so name the branch in message), send untracked files and secrets the build needs with studio_file_transfer, and ask the build thread in message to report the result and where the built app or log is; reportBack wakes you when it finishes. Omit for work any machine can do.',
        }),
    ),
    reportBack: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "For a thread on another machine: wake the caller when its run finishes (default true).",
      }),
    ),
    projectId: Schema.optional(ProjectId),
    scratch: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "Launch without a project, in its own folder under the environment's Scratch project. Not with projectId or workspaceStrategy. From a thread in a project this also needs projectless:true, except on a machine with no copy of the project, where it starts the project's helper.",
      }),
    ),
    projectless: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "With scratch:true from a thread in a project: the user explicitly asked for a chat outside any project. Otherwise threads started from a project stay in it.",
      }),
    ),
    title: TrimmedNonEmptyString.annotate({
      description: `The thread's name: ${THREAD_TITLE_RULE}`,
    }),
    modelSelection: Schema.optional(ModelSelection),
    provider: Schema.optional(
      ProviderInstanceId.annotate({
        description:
          "A provider instance id from orchestrator_capabilities, when the user names a provider but no model: the thread starts on that provider's tier model (see tier). Ignored when modelSelection is passed. This machine only; for another machine pass modelSelection.",
      }),
    ),
    tier: Schema.optional(OrchestratorMcpTierHint),
    taskClass: Schema.optional(OrchestratorMcpTaskClassHint),
    taskLane: Schema.optional(OrchestratorMcpTaskLaneHint),
    effort: Schema.optional(
      TrimmedNonEmptyString.annotate({
        description:
          "Reasoning effort the user asked for, e.g. 'low', 'medium', 'high', 'xhigh' (extra high) or 'max'. Mapped to the chosen model's own effort option; when the model lacks that level the nearest one it offers is used, and a model without an effort setting is rejected.",
      }),
    ),
    runtimeMode: Schema.optional(RuntimeMode),
    interactionMode: Schema.optional(ProviderInteractionMode),
    workspaceStrategy: Schema.optional(
      OrchestrationV2ThreadLaunchWorkspaceStrategy.annotate({
        description:
          "Choose where this thread runs before starting its agent: worktree creates and binds a new checkout from baseRef; existing_worktree binds worktreePath, which must be one of the project's git worktrees; root uses the project checkout. On worktree and existing_worktree, repository picks one of the project's environment repositories (id or checkout path) to run git in; without it git runs in the project root. Omitted means root, not the caller's worktree, unless the project's Use worktrees setting is on: then a new worktree off the project's checked-out branch. Ask for a worktree only when Use worktrees is on; with the setting off it starts in the project folder on its checked-out branch, even when the user asked for a worktree (they must turn on Use worktrees in the project's settings first). For a PR stack use the parent branch as baseRef and startFromOrigin:false. Uncommitted changes are not copied.",
      }),
    ),
    userAskedForWorktree: Schema.optional(
      Schema.Boolean.annotate({
        description:
          "Accepted for compatibility and ignored. A project whose Use worktrees setting is off never gets a new worktree, even when the user asked for one: the user must turn on Use worktrees in the project's settings first. Until then the thread starts in the project folder on its checked-out branch, and the agent switches branches itself.",
      }),
    ),
    message: Schema.optional(
      Schema.String.check(Schema.isMaxLength(120000)).annotate({
        description:
          "First task prompt, delivered after workspace preparation. Omit message and attachments to create an idle thread.",
      }),
    ),
    attachments: Schema.optional(Schema.Array(McpAttachmentInput).check(Schema.isMaxLength(8))),
    increment: Schema.optional(OrchestratorMcpIncrementRef),
    delegation: Schema.optional(OrchestratorMcpDelegation),
    originHint: Schema.optional(OrchestratorMcpOriginHint),
  }),
  success: Schema.Union([
    Schema.Struct({
      threadId: ThreadId,
      threadLink: Schema.String.annotate({
        description:
          "Ready-made Markdown link to the new thread. Copy it verbatim when naming the thread to the user; never build a thread link by hand.",
      }),
      projectId: ProjectId,
      /** Always set for a thread here; unknown only for a remote launch found again after a lost answer. */
      modelSelection: Schema.optional(ModelSelection),
      effort: Schema.optional(
        Schema.String.annotate({
          description: "Reasoning effort option the thread was started with, when one was set.",
        }),
      ),
      routing: Schema.optional(
        TaskRoutingDecision.annotate({
          description:
            "Set when Auto model routing chose the model: task class, reason and the baseline it left.",
        }),
      ),
      increment: Schema.optional(OrchestratorMcpLaunchIncrement),
      warning: Schema.optional(
        Schema.String.annotate({
          description: "Something to fix next time, such as a missing increment.",
        }),
      ),
      runId: Schema.NullOr(RunId),
      status: Schema.NullOr(OrchestrationV2RunStatus),
      /** Set when the thread runs on another machine; projectId is then that machine's project. */
      machine: Schema.optional(OrchestratorMcpMachineRef),
      threadRef: Schema.optional(Schema.String),
      reportsBack: Schema.optional(Schema.Boolean),
      runtimeMode: Schema.optional(
        RuntimeMode.annotate({
          description: "For a thread on another machine: the mode it was started with there.",
        }),
      ),
      runtimeModeLoweredFrom: Schema.optional(
        RuntimeMode.annotate({
          description:
            "Set when that machine's grant lowered the requested mode: the mode asked for. Tell the user the worker runs on runtimeMode instead.",
        }),
      ),
      machineNotice: Schema.optional(
        Schema.String.annotate({
          description:
            "For a thread on another machine: something the user should know about that machine. Tell the user.",
        }),
      ),
      workspaceNotice: Schema.optional(
        Schema.String.annotate({
          description:
            "Set when the project's Use worktrees setting is on but the thread still started in the project folder, and why. Tell the user.",
        }),
      ),
      delegationChecked: Schema.optional(
        Schema.Boolean.annotate({
          description: "Set by Persi between machines; ignore it.",
        }),
      ),
      loadObservedAt: Schema.optional(
        Schema.String.annotate({
          description: "Set by Persi between machines; ignore it.",
        }),
      ),
      placement: Schema.optional(
        Schema.Struct({
          machine: Schema.String,
          reason: Schema.Literals(["explicit", "project_worker_machine", "this_machine", "needs"]),
          /** Set when the launch stated needs: why this machine. */
          note: Schema.optional(Schema.String),
          skipped: Schema.Array(Schema.Struct({ machine: Schema.String, reason: Schema.String })),
        }).annotate({
          description:
            "Where the thread runs and why: the machine you named (explicit), the project's worker machine, this machine, or a machine chosen for the work's needs (note says why). skipped lists machines that could not take it and why; tell the user when it is not empty. When it ran on this machine while this machine was busy, note says so and names the machines that allow workers and are free.",
        }),
      ),
    }),
    // increment "new" in a project without SpecWeave starts no thread (1396 AC-06).
    SpecweaveNeededLaunchResult,
  ]),
  dependencies: [
    ...shared.dependencies,
    ThreadLaunchService.ThreadLaunchService,
    ManagedProjectFolders.ManagedProjectFolders,
    ProviderRegistry.ProviderRegistry,
    GitVcsDriver.GitVcsDriver,
    FileSystem.FileSystem,
    ServerConfig.ServerConfig,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true);

const RouteTargetsTool = Tool.make("studio_route_targets", {
  ...shared,
  description:
    "Personal assistant coordinators only. List the projects in this environment you may hand the user's requests to: those whose folder is your own or inside a folder the user approved for you, and, when the user turned on the all-projects reach, every project they have not switched off (grantedBy names the folder or the reach). Each target has its goal, the repositories its folder holds, its coordinator link and its latest threads' titles and statuses, to judge which project owns a request; another project's memory is not shared. unavailable lists the other projects with the repositories they hold and why they cannot take work, so you can still tell the user which one owns a request. Repository names are what was found on disk: a hint, never a grant; a chat's folder, another assistant and an automated check list none. Call it before studio_project_route when the owner is not already certain.",
  // No `parameters`: an explicit Schema.Struct({}) encodes to `anyOf: [object, array]`,
  // which MCP registration refuses (see studio_worktree_status).
  success: Schema.Struct({
    assistant: Schema.String,
    turnMessageId: Schema.NullOr(MessageId).annotate({
      description:
        "The user's message that started this turn. Keep it: after an ask_user answer, pass it to studio_project_route as forwardMessageId, since the answer starts a new turn.",
    }),
    targets: Schema.Array(
      Schema.Struct({
        projectId: ProjectId,
        title: Schema.String,
        kind: Schema.String,
        workspaceRoot: Schema.NullOr(Schema.String),
        grantedBy: Schema.String,
        goal: Schema.String,
        repositories: Schema.Array(Schema.String),
        coordinatorLink: Schema.NullOr(Schema.String),
        recentThreads: Schema.Array(
          Schema.Struct({ title: Schema.String, status: Schema.String, threadLink: Schema.String }),
        ),
      }),
    ),
    unavailable: Schema.Array(
      Schema.Struct({
        projectId: ProjectId,
        title: Schema.String,
        repositories: Schema.Array(Schema.String),
        reason: Schema.String,
      }),
    ),
  }),
  dependencies: [
    ...shared.dependencies,
    FileSystem.FileSystem,
    ManagedProjectFolders.ManagedProjectFolders,
    ProviderRegistry.ProviderRegistry,
  ],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const ProjectRouteTool = Tool.make("studio_project_route", {
  ...shared,
  description:
    "Personal assistant coordinators only. When the user's words ask for work a project owns (to investigate, fix, change, ship, merge, stop or steer something in it), hand one message the user wrote in this conversation to the coordinator of that project, even when a topic of yours handled that area before; that coordinator starts or reuses its own workers. A status request, or a question you can answer without the project's code, is answered in the assistant's own conversation instead, and it is refused here unless userAsked quotes the user asking for that project's work. The user's message that started this turn is routed (or pass forwardMessageId for an earlier one): their words and files arrive unchanged, shown as theirs and routed by you. The project must be one studio_route_targets lists; nothing here grants a folder or account. Routing the same message to the same project again delivers it once. For a request that spans projects, route it once to each. It is sent at once only when it is the message the user just typed, that message names the project, you add no note and this turn called no other tool first; otherwise the user is shown a card with the project and the exact text, and this call is refused until they answer: end your turn, and after they answer Send repeat the call as the refusal says. Only the user answers that card. Answer the user in one line with the returned coordinatorLink copied verbatim.",
  parameters: Schema.Struct({
    projectId: ProjectId,
    forwardMessageId: Schema.optional(
      MessageId.annotate({
        description:
          "The user's message in this conversation to route. Omit it for the message that started this turn, which is almost always the one to route.",
      }),
    ),
    note: Schema.optional(
      Schema.String.check(Schema.isMaxLength(500)).annotate({
        description:
          "Usually omitted. One line from you for the target coordinator, such as which part of a multi-project request is theirs. A note is shown to the user on a confirm card before anything is sent. Never restate the user's words or add work they did not ask for.",
      }),
    ),
    userAsked: Schema.String.check(Schema.isMaxLength(500)).annotate({
      description:
        "The user's own words, copied exactly from the routed message or from their reply that started this turn, that ask for this project's work (for example 'fix the signup bug in EasyChamp' or 'yes, send it'). Routing is refused when these words are not in what the user wrote.",
    }),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    projectTitle: Schema.String,
    grantedBy: Schema.String,
    coordinatorThreadId: ThreadId,
    coordinatorLink: Schema.String.annotate({
      description: "Ready-made Markdown link to the target coordinator. Copy it verbatim.",
    }),
    coordinatorCreated: Schema.Boolean,
    messageId: MessageId,
    attachments: NonNegativeInt,
  }),
  dependencies: [
    ...shared.dependencies,
    ProjectCoordinatorService.ProjectCoordinatorService,
    FileSystem.FileSystem,
    ServerConfig.ServerConfig,
    ProviderRegistry.ProviderRegistry,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, false);

const RouteReachProposeTool = Tool.make("studio_route_reach_propose", {
  ...shared,
  description:
    "Personal assistant coordinators only. Offer the user the all-projects reach: Persi shows them one card, in this conversation, listing every project with a tick; only they can answer it. If they approve, every ticked project becomes a route target without a folder approval, your conversations run narrow (no shell commands, writes kept in your own folder), and unticked projects are switched off for you. Call it at most once, when the project that owns the user's request is outside your approved folders, whether studio_route_targets lists it as unavailable for that reason or a route to it was refused for it: say in one line which project owns the work, call this, and end your turn. The decision arrives as the user's answer; after an approval, route the original message with forwardMessageId. If the user declined the card before, this is refused: only they can raise it again, from your Environment settings. Never present the card as a formality; the user may well prefer adding one folder instead.",
  parameters: Schema.Struct({
    reason: Schema.String.check(Schema.isMaxLength(500)).annotate({
      description:
        "One sentence the user reads on the card: why you ask, naming the request that needs it.",
    }),
  }),
  success: ProjectRequestResult,
  dependencies: requestDependencies,
}).annotate(Tool.Destructive, true);

const ModelPreferenceTool = Tool.make("studio_model_preference", {
  description:
    "Manage what this project learned about which model suits which work. action='record' saves a rule from the user's feedback (prefer a model, avoid a model, or route tasks matching keywords/class to a lane). action='list' returns the project's learned rules. action='delete' removes a rule by id. Rules apply to tasks that match their keywords or class, trying prefer rules first and skipping avoid rules.",
  parameters: OrchestratorMcpModelPreferenceInput,
  success: OrchestratorMcpModelPreferenceResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [...shared.dependencies, ServerSettings.ServerSettingsService],
})
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, false);

const RequestSpecweaveSetupTool = Tool.make("request_specweave_setup", {
  description:
    'Show the user one "Set up SpecWeave" card in this thread, for a project where SpecWeave is not set up: call it when the user asks for a plan, a spec or an increment there, or when `specweave create-increment` refused the folder, then end your turn; the user\'s answer wakes you. It explains what setup adds, sets up Git too in a folder without it, and offers "Plan without it". One card per project: a second call returns the open one. In a project that is already set up it raises nothing and says so. After the user chose "Plan without it" it raises nothing unless askedByUser is true because the user asked for a plan again. Never run `specweave create-increment` in a project without SpecWeave.',
  parameters: RequestSpecweaveSetupInput,
  success: RequestSpecweaveSetupResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [...shared.dependencies, ServerConfig.ServerConfig],
})
  .annotate(Tool.Title, "Ask the user to set up SpecWeave")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

export const ProjectToolkit = Toolkit.make(
  ThreadLaunchTool,
  RequestSpecweaveSetupTool,
  ProjectListTool,
  ProjectReadTool,
  ProjectCreateTool,
  ProjectUpdateTool,
  ProjectRequestTool,
  ProjectDeleteTool,
  ProjectCloneTool,
  ProjectAddToMachineTool,
  ProjectLinkAcceptTool,
  FolderCopyReceiveTool,
  RouteTargetsTool,
  ProjectRouteTool,
  RouteReachProposeTool,
  ModelPreferenceTool,
);
