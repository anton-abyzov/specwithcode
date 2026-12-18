import {
  SkillAuthoringInput,
  SkillAuthoringResult,
  SkillAuthoringError,
} from "./skillAuthoring.ts";
import {
  ProjectEnvironmentReadInput,
  ProjectEnvironmentReadResult,
  ProjectEnvironmentPrepareInput,
  ProjectEnvironmentError,
  ProjectEnvironmentImportPreviewInput,
  ProjectEnvironmentImportPreview,
  ProjectEnvironmentImportInput,
} from "./projectEnvironment.ts";
import {
  ProjectRepositoriesCheckInput,
  ProjectRepositoriesCheckResult,
  ProjectRepositoriesError,
  ProjectRepositoriesReadInput,
  ProjectRepositoriesReadResult,
} from "./projectRepositories.ts";
import {
  ProjectCoordinatorMessagesInput,
  ProjectCoordinatorMessagesSnapshot,
} from "./coordinatorMessage.ts";
import {
  SkillEvalRunEvent,
  SkillEvalsCancelInput,
  SkillEvalsCancelResult,
  SkillEvalsDraftCasesInput,
  SkillEvalsDraftCasesResult,
  SkillEvalsError,
  SkillEvalsReadInput,
  SkillEvalsReadResult,
  SkillEvalsSaveCasesInput,
  SkillEvalsSaveCasesResult,
  SkillEvalsStartInput,
  SkillEvalsStartResult,
  SkillEvalsSubscribeInput,
} from "./skillEvals.ts";
import {
  ThreadSkillUsesError,
  ThreadSkillUsesInput,
  ThreadSkillUsesSnapshot,
} from "./threadSkillUses.ts";
import { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";
import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  ProjectFolderCheck,
  ProjectFolderCheckError,
  ProjectFolderCheckInput,
  ProjectFolderStopInput,
  ProjectFolderStopResult,
  ProjectThreadsDeleteError,
  ProjectThreadsDeleteInput,
  ProjectThreadsDeletion,
  ProjectWorktrees,
  ProjectWorktreesError,
  ProjectWorktreesInput,
  ProjectWorktreesRemoval,
  ProjectWorktreesRemoveInput,
} from "./project.ts";
import {
  ProjectPlanReadInput,
  ProjectPlanAuthorityReadResult,
  ProjectPlanTaskInput,
  ProjectPlanReplaceInput,
  ProjectPlanConfigureInput,
  ProjectPlanReleaseInput,
  ProjectPlanReportInput,
  ProjectPlanVerifyInput,
  ProjectPlanSnapshot,
  ProjectPlanError,
} from "./projectPlan.ts";
import {
  ProjectWorkspaceReadInput,
  ProjectWorkspaceReadResult,
  ProjectWorkspaceError,
  ProjectAssistantReachProposeInput,
  ProjectAssistantReachProposeResult,
  ProjectSpecweaveSetUpInput,
  ProjectSpecweaveSetUpResult,
  ProjectSpecweaveSetUpError,
  ProjectSpecweaveAnswerInput,
  ProjectSpecweaveAnswerResult,
  ProjectFirstFeatureGuideInput,
  ProjectFirstFeatureGuideResult,
  ProjectMemoryReadInput,
  ProjectMemoryFile,
  ProjectMemoryWriteInput,
  ProjectMemoryDeleteInput,
  ProjectMemoryDeleteResult,
  ProjectCoordinatorStartInput,
  ProjectCoordinatorSendInput,
  ProjectCoordinatorResult,
} from "./projectWorkspace.ts";
import {
  ProjectKnowledgeError,
  ProjectKnowledgeReindexInput,
  ProjectKnowledgeSearchInput,
  ProjectKnowledgeSearchResult,
  ProjectKnowledgeStatus,
  ProjectKnowledgeStatusInput,
} from "./projectKnowledge.ts";
import {
  ProjectLibraryAddArtifactInput,
  ProjectLibraryError,
  ProjectLibraryReadInput,
  ProjectLibrarySnapshot,
  ProjectThreadReportSaveInput,
  ProjectThreadReportsInput,
  ProjectThreadReportsSnapshot,
} from "./projectLibrary.ts";
import {
  ProjectBoardIncrementInput,
  ProjectBoardIncrementResult,
  ProjectBoardInput,
  ProjectBoardMoveInput,
  ProjectBoardMoveResult,
  ProjectBoardResult,
} from "./projectBoard.ts";
import {
  ProjectStarterSuggestionsInput,
  ProjectStarterSuggestionsResult,
} from "./projectSuggestions.ts";
import {
  ProjectUsageReadInput,
  ProjectUsageSummary,
  ProjectUsageReadError,
} from "./projectUsage.ts";
import {
  ProjectIncrementsListInput,
  ProjectIncrementsListResult,
  ThreadIncrementLinkInput,
  ThreadIncrementLinkResult,
  ThreadIncrementProgressInput,
  ThreadIncrementProgressSnapshot,
} from "./threadIncrementProgress.ts";
import {
  ProjectSkillsActionError,
  ProjectSkillCopiesInput,
  ProjectSkillCopiesResult,
  ProjectSkillsActionInput,
  ProjectSkillsActionResult,
  ProjectSkillsFleetPushInput,
  ProjectSkillsFleetPushResult,
  ProjectSkillsReadError,
  ProjectSkillsReadInput,
  ProjectSkillsSnapshot,
  ProjectSkillsStudioLink,
  ProjectSkillsStudioLinkInput,
  ProjectSkillsVersions,
  ProjectSkillsVersionsInput,
} from "./projectSkills.ts";
import {
  ProjectSkillReposInput,
  ProjectSkillReposResult,
  ProjectSkillsSearchInput,
  ProjectSkillsSearchResult,
  ProjectSkillsUpdateInput,
  ProjectSkillsUpdateResult,
} from "./projectSkillRepos.ts";
import {
  ProjectSkillsAdoptInput,
  ProjectSkillsAdoptResult,
  ProjectSkillsRolloutKeepInput,
  ProjectSkillsRolloutKeepResult,
} from "./projectSkillRollout.ts";
export const PROJECT_WORKSPACE_RPC_METHODS = {
  projectsEnvironmentRead: "projects.environmentRead",
  projectsEnvironmentPrepare: "projects.environmentPrepare",
  projectsEnvironmentImportPreview: "projects.environmentImportPreview",
  projectsEnvironmentImport: "projects.environmentImport",
  projectsFolderCheck: "projects.folderCheck",
  projectsFolderStop: "projects.folderStop",
  projectsRepositoriesRead: "projects.repositoriesRead",
  projectsRepositoriesCheck: "projects.repositoriesCheck",
  projectsWorktreesRead: "projects.worktreesRead",
  projectsWorktreesRemove: "projects.worktreesRemove",
  projectsThreadsDelete: "projects.threadsDelete",
  projectsPlanRead: "projects.planRead",
  projectsPlanAuthorityRead: "projects.planAuthorityRead",
  projectsPlanReplace: "projects.planReplace",
  projectsPlanConfigure: "projects.planConfigure",
  projectsPlanClaim: "projects.planClaim",
  projectsPlanRelease: "projects.planRelease",
  projectsPlanReport: "projects.planReport",
  projectsPlanVerify: "projects.planVerify",
  projectsPlanExport: "projects.planExport",
  projectsUsageRead: "projects.usageRead",
  projectsSkillsRead: "projects.skillsRead",
  projectsSkillsVersions: "projects.skillsVersions",
  projectsSkillsAction: "projects.skillsAction",
  projectsSkillCopies: "projects.skillCopies",
  projectsSkillsFleetPush: "projects.skillsFleetPush",
  projectsSkillAuthoring: "projects.skillAuthoring",
  // Skill evals (1928): cases, drafting, runs and their progress stream.
  projectsSkillEvalsRead: "projects.skillEvalsRead",
  projectsSkillEvalsSaveCases: "projects.skillEvalsSaveCases",
  projectsSkillEvalsDraftCases: "projects.skillEvalsDraftCases",
  projectsSkillEvalsStart: "projects.skillEvalsStart",
  projectsSkillEvalsCancel: "projects.skillEvalsCancel",
  subscribeSkillEvalRuns: "subscribeSkillEvalRuns",
  projectsSkillsStudioLink: "projects.skillsStudioLink",
  projectsSkillRepos: "projects.skillRepos",
  projectsSkillsSearch: "projects.skillsSearch",
  projectsSkillsUpdate: "projects.skillsUpdate",
  projectsSkillsRolloutKeep: "projects.skillsRolloutKeep",
  projectsSkillsAdopt: "projects.skillsAdopt",
  projectsWorkspaceRead: "projects.workspaceRead",
  projectsSpecweaveSetUp: "projects.specweaveSetUp",
  projectsSpecweaveAnswer: "projects.specweaveAnswer",
  projectsFirstFeatureGuide: "projects.firstFeatureGuide",
  projectsStarterSuggestions: "projects.starterSuggestions",
  projectsMemoryRead: "projects.memoryRead",
  projectsMemoryWrite: "projects.memoryWrite",
  projectsMemoryDelete: "projects.memoryDelete",
  projectsCoordinatorStart: "projects.coordinatorStart",
  projectsCoordinatorSend: "projects.coordinatorSend",
  projectsLibraryRead: "projects.libraryRead",
  projectsLibraryAddArtifact: "projects.libraryAddArtifact",
  projectsKnowledgeRead: "projects.knowledgeRead",
  projectsKnowledgeSearch: "projects.knowledgeSearch",
  projectsKnowledgeReindex: "projects.knowledgeReindex",
  projectsThreadReportsRead: "projects.threadReportsRead",
  projectsThreadReportSave: "projects.threadReportSave",
  projectsThreadIncrementProgressRead: "projects.threadIncrementProgressRead",
  projectsThreadSkillUsesRead: "projects.threadSkillUsesRead",
  projectsIncrementsList: "projects.incrementsList",
  projectsBoard: "projects.board",
  projectsBoardIncrement: "projects.boardIncrement",
  projectsBoardMove: "projects.boardMove",
  projectsThreadIncrementLink: "projects.threadIncrementLink",
  projectsCoordinatorMessages: "projects.coordinatorMessages",
  projectsAssistantReachPropose: "projects.assistantReachPropose",
} as const;
const error = Schema.Union([ProjectWorkspaceError, EnvironmentAuthorizationError]);
const planError = Schema.Union([ProjectPlanError, EnvironmentAuthorizationError]);
const knowledgeError = Schema.Union([ProjectKnowledgeError, EnvironmentAuthorizationError]);
// Human RPCs never accept actor identity from the caller.
const planChange = {
  projectId: ProjectPlanTaskInput.fields.projectId,
  expectedRevision: ProjectPlanTaskInput.fields.expectedRevision,
};
const planTask = { ...planChange, taskId: ProjectPlanTaskInput.fields.taskId };
/** Kept out of `projectWorkspaceRpcs`: one more RPC there passes ws.ts's instantiation limit. */
export const ProjectCoordinatorMessagesRpc = Rpc.make(
  PROJECT_WORKSPACE_RPC_METHODS.projectsCoordinatorMessages,
  {
    payload: ProjectCoordinatorMessagesInput,
    success: ProjectCoordinatorMessagesSnapshot,
    error,
  },
);
/** Kept out of `projectWorkspaceRpcs` for the same instantiation-limit reason. */
export const ProjectAssistantReachProposeRpc = Rpc.make(
  PROJECT_WORKSPACE_RPC_METHODS.projectsAssistantReachPropose,
  {
    payload: ProjectAssistantReachProposeInput,
    success: ProjectAssistantReachProposeResult,
    error,
  },
);
export const projectWorkspaceRpcs = [
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsEnvironmentImportPreview, {
    payload: ProjectEnvironmentImportPreviewInput,
    success: ProjectEnvironmentImportPreview,
    error: Schema.Union([ProjectEnvironmentError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsEnvironmentImport, {
    payload: ProjectEnvironmentImportInput,
    success: ProjectEnvironmentReadResult,
    error: Schema.Union([ProjectEnvironmentError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsEnvironmentRead, {
    payload: ProjectEnvironmentReadInput,
    success: ProjectEnvironmentReadResult,
    error: Schema.Union([ProjectEnvironmentError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsEnvironmentPrepare, {
    payload: ProjectEnvironmentPrepareInput,
    success: ProjectEnvironmentReadResult,
    error: Schema.Union([ProjectEnvironmentError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsPlanAuthorityRead, {
    payload: ProjectPlanReadInput,
    success: ProjectPlanAuthorityReadResult,
    error: planError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsPlanRead, {
    payload: ProjectPlanReadInput,
    success: ProjectPlanSnapshot,
    error: planError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsPlanReplace, {
    payload: Schema.Struct({
      ...planChange,
      definition: ProjectPlanReplaceInput.fields.definition,
    }),
    success: ProjectPlanSnapshot,
    error: planError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsPlanConfigure, {
    payload: Schema.Struct({
      ...planChange,
      authority: ProjectPlanConfigureInput.fields.authority,
      discardNative: Schema.Boolean,
    }),
    success: ProjectPlanSnapshot,
    error: planError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsPlanClaim, {
    payload: Schema.Struct(planTask),
    success: ProjectPlanSnapshot,
    error: planError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsPlanRelease, {
    payload: Schema.Struct({
      ...planTask,
      expectedOwner: ProjectPlanReleaseInput.fields.expectedOwner,
    }),
    success: ProjectPlanSnapshot,
    error: planError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsPlanReport, {
    payload: Schema.Struct({
      ...planTask,
      status: ProjectPlanReportInput.fields.status,
      note: ProjectPlanReportInput.fields.note,
    }),
    success: ProjectPlanSnapshot,
    error: planError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsPlanVerify, {
    payload: Schema.Struct({
      ...planTask,
      commandId: ProjectPlanVerifyInput.fields.commandId,
      recheckOnly: ProjectPlanVerifyInput.fields.recheckOnly,
    }),
    success: ProjectPlanSnapshot,
    error: planError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsPlanExport, {
    payload: ProjectPlanReadInput,
    success: Schema.Struct({ filename: Schema.Literal("project-plan.md"), content: Schema.String }),
    error: planError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsUsageRead, {
    payload: ProjectUsageReadInput,
    success: ProjectUsageSummary,
    error: Schema.Union([ProjectUsageReadError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillsRead, {
    payload: ProjectSkillsReadInput,
    success: ProjectSkillsSnapshot,
    error: Schema.Union([ProjectSkillsReadError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsWorkspaceRead, {
    payload: ProjectWorkspaceReadInput,
    success: ProjectWorkspaceReadResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSpecweaveSetUp, {
    payload: ProjectSpecweaveSetUpInput,
    success: ProjectSpecweaveSetUpResult,
    error: Schema.Union([ProjectSpecweaveSetUpError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSpecweaveAnswer, {
    payload: ProjectSpecweaveAnswerInput,
    success: ProjectSpecweaveAnswerResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsStarterSuggestions, {
    payload: ProjectStarterSuggestionsInput,
    success: ProjectStarterSuggestionsResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsMemoryRead, {
    payload: ProjectMemoryReadInput,
    success: ProjectMemoryFile,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsMemoryWrite, {
    payload: ProjectMemoryWriteInput,
    success: ProjectMemoryFile,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsMemoryDelete, {
    payload: ProjectMemoryDeleteInput,
    success: ProjectMemoryDeleteResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsCoordinatorStart, {
    payload: ProjectCoordinatorStartInput,
    success: ProjectCoordinatorResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsCoordinatorSend, {
    payload: ProjectCoordinatorSendInput,
    success: ProjectCoordinatorResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsLibraryRead, {
    payload: ProjectLibraryReadInput,
    success: ProjectLibrarySnapshot,
    error: Schema.Union([ProjectLibraryError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsLibraryAddArtifact, {
    payload: ProjectLibraryAddArtifactInput,
    success: ProjectLibrarySnapshot,
    error: Schema.Union([ProjectLibraryError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsThreadReportsRead, {
    payload: ProjectThreadReportsInput,
    success: ProjectThreadReportsSnapshot,
    error: Schema.Union([ProjectLibraryError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsThreadReportSave, {
    payload: ProjectThreadReportSaveInput,
    success: ProjectThreadReportsSnapshot,
    error: Schema.Union([ProjectLibraryError, EnvironmentAuthorizationError]),
  }),
] as const;

/**
 * SpecWeave planning: the folder check (which reports the planning root a
 * change would read), the project worktree preview and removal, and increment progress, listing and links. Registered as
 * their own group for the same depth reason (see `WsProjectPlanningRpcGroup`).
 */
export const projectPlanningRpcs = [
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsFolderCheck, {
    payload: ProjectFolderCheckInput,
    success: ProjectFolderCheck,
    error: Schema.Union([ProjectFolderCheckError, EnvironmentAuthorizationError]),
  }),
  // Stops the threads that keep the folder from changing.
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsFolderStop, {
    payload: ProjectFolderStopInput,
    success: ProjectFolderStopResult,
    error: Schema.Union([ProjectFolderCheckError, EnvironmentAuthorizationError]),
  }),
  // The checkouts inside a project folder, and whether another machine's copy has them.
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsRepositoriesRead, {
    payload: ProjectRepositoriesReadInput,
    success: ProjectRepositoriesReadResult,
    error: Schema.Union([ProjectRepositoriesError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsRepositoriesCheck, {
    payload: ProjectRepositoriesCheckInput,
    success: ProjectRepositoriesCheckResult,
    error: Schema.Union([ProjectRepositoriesError, EnvironmentAuthorizationError]),
  }),
  // A project's worktrees, read before deleting it and removed after.
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsWorktreesRead, {
    payload: ProjectWorktreesInput,
    success: ProjectWorktrees,
    error: Schema.Union([ProjectWorktreesError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsWorktreesRemove, {
    payload: ProjectWorktreesRemoveInput,
    success: ProjectWorktreesRemoval,
    error: Schema.Union([ProjectWorktreesError, EnvironmentAuthorizationError]),
  }),
  // Every thread but the coordinator; the project and its memory stay.
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsThreadsDelete, {
    payload: ProjectThreadsDeleteInput,
    success: ProjectThreadsDeletion,
    error: Schema.Union([ProjectThreadsDeleteError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsThreadIncrementProgressRead, {
    payload: ThreadIncrementProgressInput,
    success: ThreadIncrementProgressSnapshot,
    error,
  }),
  // The skills a thread and its subagents and workers used (1781).
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsThreadSkillUsesRead, {
    payload: ThreadSkillUsesInput,
    success: ThreadSkillUsesSnapshot,
    error: Schema.Union([ThreadSkillUsesError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsIncrementsList, {
    payload: ProjectIncrementsListInput,
    success: ProjectIncrementsListResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsBoard, {
    payload: ProjectBoardInput,
    success: ProjectBoardResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsBoardIncrement, {
    payload: ProjectBoardIncrementInput,
    success: ProjectBoardIncrementResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsBoardMove, {
    payload: ProjectBoardMoveInput,
    success: ProjectBoardMoveResult,
    error,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsThreadIncrementLink, {
    payload: ThreadIncrementLinkInput,
    success: ThreadIncrementLinkResult,
    error,
  }),
  // The first feature guide's marks (1398): the core group is at the depth limit.
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsFirstFeatureGuide, {
    payload: ProjectFirstFeatureGuideInput,
    success: ProjectFirstFeatureGuideResult,
    error,
  }),
] as const;

/**
 * Project knowledge, registered as its own group: the core group is at
 * TypeScript's instantiation-depth limit (see `WsProjectKnowledgeRpcGroup`).
 */
export const projectKnowledgeRpcs = [
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsKnowledgeRead, {
    payload: ProjectKnowledgeStatusInput,
    success: ProjectKnowledgeStatus,
    error: knowledgeError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsKnowledgeSearch, {
    payload: ProjectKnowledgeSearchInput,
    success: ProjectKnowledgeSearchResult,
    error: knowledgeError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsKnowledgeReindex, {
    payload: ProjectKnowledgeReindexInput,
    success: ProjectKnowledgeStatus,
    error: knowledgeError,
  }),
] as const;

/**
 * The Skills control center: versions, per-agent switches, fleet push and the
 * Skill Studio hand-off. Its own group for the same depth reason (see
 * `WsProjectSkillsActionsRpcGroup`).
 */
const skillsActionError = Schema.Union([ProjectSkillsActionError, EnvironmentAuthorizationError]);
export const projectSkillsActionRpcs = [
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillCopies, {
    payload: ProjectSkillCopiesInput,
    success: ProjectSkillCopiesResult,
    error: skillsActionError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillAuthoring, {
    payload: SkillAuthoringInput,
    success: SkillAuthoringResult,
    error: Schema.Union([SkillAuthoringError, EnvironmentAuthorizationError]),
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillsVersions, {
    payload: ProjectSkillsVersionsInput,
    success: ProjectSkillsVersions,
    error: skillsActionError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillsAction, {
    payload: ProjectSkillsActionInput,
    success: ProjectSkillsActionResult,
    error: skillsActionError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillsFleetPush, {
    payload: ProjectSkillsFleetPushInput,
    success: ProjectSkillsFleetPushResult,
    error: skillsActionError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillsStudioLink, {
    payload: ProjectSkillsStudioLinkInput,
    success: ProjectSkillsStudioLink,
    error: skillsActionError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillRepos, {
    payload: ProjectSkillReposInput,
    success: ProjectSkillReposResult,
    error: skillsActionError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillsSearch, {
    payload: ProjectSkillsSearchInput,
    success: ProjectSkillsSearchResult,
    error: skillsActionError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillsUpdate, {
    payload: ProjectSkillsUpdateInput,
    success: ProjectSkillsUpdateResult,
    error: skillsActionError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillsRolloutKeep, {
    payload: ProjectSkillsRolloutKeepInput,
    success: ProjectSkillsRolloutKeepResult,
    error: skillsActionError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillsAdopt, {
    payload: ProjectSkillsAdoptInput,
    success: ProjectSkillsAdoptResult,
    error: skillsActionError,
  }),
] as const;

/**
 * Skill evals (1928): read and save cases, draft cases with a model, start
 * and cancel a run, and stream run snapshots. Its own group for the same
 * depth reason (see `WsSkillEvalsRpcGroup`).
 */
const skillEvalsError = Schema.Union([SkillEvalsError, EnvironmentAuthorizationError]);
export const skillEvalsRpcs = [
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillEvalsRead, {
    payload: SkillEvalsReadInput,
    success: SkillEvalsReadResult,
    error: skillEvalsError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillEvalsSaveCases, {
    payload: SkillEvalsSaveCasesInput,
    success: SkillEvalsSaveCasesResult,
    error: skillEvalsError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillEvalsDraftCases, {
    payload: SkillEvalsDraftCasesInput,
    success: SkillEvalsDraftCasesResult,
    error: skillEvalsError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillEvalsStart, {
    payload: SkillEvalsStartInput,
    success: SkillEvalsStartResult,
    error: skillEvalsError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.projectsSkillEvalsCancel, {
    payload: SkillEvalsCancelInput,
    success: SkillEvalsCancelResult,
    error: skillEvalsError,
  }),
  Rpc.make(PROJECT_WORKSPACE_RPC_METHODS.subscribeSkillEvalRuns, {
    payload: SkillEvalsSubscribeInput,
    success: SkillEvalRunEvent,
    error: EnvironmentAuthorizationError,
    stream: true,
  }),
] as const;
