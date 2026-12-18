import { WS_METHODS } from "@specweave-studio/contracts";
import type * as Crypto from "effect/Crypto";
import type { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentGuardedRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Project identity always travels with the destination environment. No mount starts a worker. */
export function createProjectWorkspaceAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Crypto.Crypto | R, E>,
) {
  return {
    nativeConnections: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "native-connections:read",
      tag: WS_METHODS.nativeConnectionsRead,
      staleTimeMs: 0,
      idleTtlMs: 30_000,
    }),
    browserBridgeStatus: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "browser-bridge:status",
      tag: WS_METHODS.browserBridgeStatus,
      staleTimeMs: 0,
      idleTtlMs: 30_000,
    }),
    browserBridgeTest: createEnvironmentRpcCommand(runtime, {
      label: "browser-bridge:test",
      tag: WS_METHODS.browserBridgeTest,
    }),
    browserBridgeReconnect: createEnvironmentRpcCommand(runtime, {
      label: "browser-bridge:reconnect",
      tag: WS_METHODS.browserBridgeReconnect,
    }),
    browserExtensionStatus: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "browser-extension:status",
      tag: WS_METHODS.browserExtensionStatus,
      staleTimeMs: 15_000,
      idleTtlMs: 30_000,
    }),
    browserExtensionPairing: createEnvironmentRpcCommand(runtime, {
      label: "browser-extension:pairing",
      tag: WS_METHODS.browserExtensionPairing,
    }),
    browserExtensionTest: createEnvironmentRpcCommand(runtime, {
      label: "browser-extension:test",
      tag: WS_METHODS.browserExtensionTest,
    }),
    browserExtensionReconnect: createEnvironmentRpcCommand(runtime, {
      label: "browser-extension:reconnect",
      tag: WS_METHODS.browserExtensionReconnect,
    }),
    browserExtensionStop: createEnvironmentRpcCommand(runtime, {
      label: "browser-extension:stop",
      tag: WS_METHODS.browserExtensionStop,
    }),
    browserExtensionPeer: createEnvironmentRpcCommand(runtime, {
      label: "browser-extension:peer",
      tag: WS_METHODS.browserExtensionPeer,
    }),
    // The sign-in view (1488): frames come sealed to this window's key, typed text goes sealed.
    browserSignInStart: createEnvironmentRpcCommand(runtime, {
      label: "browser-sign-in:start",
      tag: WS_METHODS.browserSignInStart,
    }),
    browserSignInFrame: createEnvironmentRpcCommand(runtime, {
      label: "browser-sign-in:frame",
      tag: WS_METHODS.browserSignInFrame,
    }),
    browserSignInInput: createEnvironmentRpcCommand(runtime, {
      label: "browser-sign-in:input",
      tag: WS_METHODS.browserSignInInput,
    }),
    browserSignInEnd: createEnvironmentRpcCommand(runtime, {
      label: "browser-sign-in:end",
      tag: WS_METHODS.browserSignInEnd,
    }),
    nativeConnectionApply: createEnvironmentRpcCommand(runtime, {
      label: "native-connections:apply",
      tag: WS_METHODS.nativeConnectionApply,
    }),
    connections: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-connections:read",
      tag: WS_METHODS.projectsConnectionsRead,
      staleTimeMs: 15_000,
      idleTtlMs: 30_000,
    }),
    connectionSave: createEnvironmentRpcCommand(runtime, {
      label: "project-connections:save",
      tag: WS_METHODS.projectsConnectionSave,
    }),
    connectionCheck: createEnvironmentRpcCommand(runtime, {
      label: "project-connections:check",
      tag: WS_METHODS.projectsConnectionCheck,
    }),
    connectionRevoke: createEnvironmentRpcCommand(runtime, {
      label: "project-connections:revoke",
      tag: WS_METHODS.projectsConnectionRevoke,
    }),
    connectionCredentialSet: createEnvironmentRpcCommand(runtime, {
      label: "project-connections:credential-set",
      tag: WS_METHODS.projectsConnectionCredentialSet,
    }),
    environmentRead: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-environment:read",
      tag: WS_METHODS.projectsEnvironmentRead,
      staleTimeMs: 15_000,
      idleTtlMs: 60_000,
    }),
    environmentPrepare: createEnvironmentRpcCommand(runtime, {
      label: "project-environment:prepare",
      tag: WS_METHODS.projectsEnvironmentPrepare,
    }),
    environmentImportPreview: createEnvironmentRpcCommand(runtime, {
      label: "project-environment:import-preview",
      tag: WS_METHODS.projectsEnvironmentImportPreview,
    }),
    environmentImport: createEnvironmentRpcCommand(runtime, {
      label: "project-environment:import",
      tag: WS_METHODS.projectsEnvironmentImport,
    }),
    planAuthority: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-plan:authority",
      tag: WS_METHODS.projectsPlanAuthorityRead,
      staleTimeMs: 0,
      idleTtlMs: 30_000,
    }),
    plan: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-plan:read",
      tag: WS_METHODS.projectsPlanRead,
      staleTimeMs: 0,
      idleTtlMs: 30_000,
    }),
    planReplace: createEnvironmentRpcCommand(runtime, {
      label: "project-plan:replace",
      tag: WS_METHODS.projectsPlanReplace,
    }),
    planConfigure: createEnvironmentRpcCommand(runtime, {
      label: "project-plan:configure",
      tag: WS_METHODS.projectsPlanConfigure,
    }),
    planClaim: createEnvironmentRpcCommand(runtime, {
      label: "project-plan:claim",
      tag: WS_METHODS.projectsPlanClaim,
    }),
    planRelease: createEnvironmentRpcCommand(runtime, {
      label: "project-plan:release",
      tag: WS_METHODS.projectsPlanRelease,
    }),
    planReport: createEnvironmentRpcCommand(runtime, {
      label: "project-plan:report",
      tag: WS_METHODS.projectsPlanReport,
    }),
    planVerify: createEnvironmentRpcCommand(runtime, {
      label: "project-plan:verify",
      tag: WS_METHODS.projectsPlanVerify,
    }),
    planExport: createEnvironmentRpcCommand(runtime, {
      label: "project-plan:export",
      tag: WS_METHODS.projectsPlanExport,
    }),
    read: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:read",
      tag: WS_METHODS.projectsWorkspaceRead,
      staleTimeMs: 10_000,
      // Kept for a while after the project is left: switching back paints from the
      // last answer at once and revalidates, instead of waiting on the host.
      idleTtlMs: 5 * 60_000,
    }),
    starterSuggestions: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:starter-suggestions",
      tag: WS_METHODS.projectsStarterSuggestions,
      staleTimeMs: 60_000,
      idleTtlMs: 60_000,
    }),
    memoryRead: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:memory",
      tag: WS_METHODS.projectsMemoryRead,
      staleTimeMs: 10_000,
      idleTtlMs: 30_000,
    }),
    /** One-off reads for exporting memory; the open file uses `memoryRead`. */
    memoryFetch: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:memory-fetch",
      tag: WS_METHODS.projectsMemoryRead,
    }),
    usage: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:usage",
      tag: WS_METHODS.projectsUsageRead,
      staleTimeMs: 10_000,
      idleTtlMs: 30_000,
    }),
    skills: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:skills",
      tag: WS_METHODS.projectsSkillsRead,
      staleTimeMs: 10_000,
      idleTtlMs: 30_000,
    }),
    /** Registry versions and `vskill outdated` for one skill; runs vskill, so read on demand. */
    skillVersions: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "project-workspace:skill-versions",
      tag: WS_METHODS.projectsSkillsVersions,
      staleTimeMs: 60_000,
      idleTtlMs: 60_000,
    }),
    skillCopies: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-copies",
      tag: WS_METHODS.projectsSkillCopies,
    }),
    skillAction: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-action",
      tag: WS_METHODS.projectsSkillsAction,
    }),
    skillFleetPush: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-fleet-push",
      tag: WS_METHODS.projectsSkillsFleetPush,
    }),
    skillAuthoring: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-authoring",
      tag: WS_METHODS.projectsSkillAuthoring,
    }),
    /** Skill evals (1928): a skill's cases and its recent runs. */
    skillEvals: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:skill-evals",
      tag: WS_METHODS.projectsSkillEvalsRead,
      staleTimeMs: 5_000,
      idleTtlMs: 60_000,
    }),
    /** Without `confirm` returns the diff and target path; with it writes. */
    skillEvalsSaveCases: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-evals-save-cases",
      tag: WS_METHODS.projectsSkillEvalsSaveCases,
    }),
    skillEvalsDraftCases: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-evals-draft-cases",
      tag: WS_METHODS.projectsSkillEvalsDraftCases,
    }),
    /** Returns a run id at once; progress arrives on `skillEvalRuns`. */
    skillEvalsStart: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-evals-start",
      tag: WS_METHODS.projectsSkillEvalsStart,
    }),
    skillEvalsCancel: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-evals-cancel",
      tag: WS_METHODS.projectsSkillEvalsCancel,
    }),
    /** Run snapshots: every tracked run first, then each change. */
    skillEvalRuns: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "project-workspace:skill-eval-runs",
      tag: WS_METHODS.subscribeSkillEvalRuns,
    }),
    skillStudioLink: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-studio-link",
      tag: WS_METHODS.projectsSkillsStudioLink,
    }),
    /** This machine's connected skill repos and what each offers; reads GitHub, so on demand. */
    skillRepos: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "project-workspace:skill-repos",
      tag: WS_METHODS.projectsSkillRepos,
      staleTimeMs: 60_000,
      idleTtlMs: 60_000,
    }),
    skillReposChange: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skill-repos-change",
      tag: WS_METHODS.projectsSkillRepos,
    }),
    skillsSearch: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skills-search",
      tag: WS_METHODS.projectsSkillsSearch,
    }),
    /** Installed against latest for every tracked skill; reads each source, so on demand. */
    skillSources: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "project-workspace:skill-sources",
      tag: WS_METHODS.projectsSkillsUpdate,
      staleTimeMs: 60_000,
      idleTtlMs: 60_000,
    }),
    skillsUpdate: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skills-update",
      tag: WS_METHODS.projectsSkillsUpdate,
    }),
    /** "Keep updated on these machines" records, kept on this machine only. */
    skillsRolloutKeep: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skills-rollout-keep",
      tag: WS_METHODS.projectsSkillsRolloutKeep,
    }),
    skillsAdopt: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:skills-adopt",
      tag: WS_METHODS.projectsSkillsAdopt,
    }),
    library: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:library",
      tag: WS_METHODS.projectsLibraryRead,
      staleTimeMs: 15_000,
      idleTtlMs: 30_000,
    }),
    knowledge: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:knowledge",
      tag: WS_METHODS.projectsKnowledgeRead,
      staleTimeMs: 10_000,
      idleTtlMs: 30_000,
    }),
    knowledgeSearch: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:knowledge-search",
      tag: WS_METHODS.projectsKnowledgeSearch,
    }),
    knowledgeReindex: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:knowledge-reindex",
      tag: WS_METHODS.projectsKnowledgeReindex,
    }),
    libraryAddArtifact: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:library-add-artifact",
      tag: WS_METHODS.projectsLibraryAddArtifact,
    }),
    specweaveSetUp: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:specweave-set-up",
      tag: WS_METHODS.projectsSpecweaveSetUp,
    }),
    /** "Plan without it", "Not now" and the line above the composer (1396). */
    specweaveAnswer: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:specweave-answer",
      tag: WS_METHODS.projectsSpecweaveAnswer,
    }),
    /** The first feature guide's marks: started again, left, finished (1398). */
    firstFeatureGuide: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:first-feature-guide",
      tag: WS_METHODS.projectsFirstFeatureGuide,
    }),
    /** "Use all my projects" in the assistant's Environment settings (1687). */
    assistantReachPropose: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:assistant-reach-propose",
      tag: WS_METHODS.projectsAssistantReachPropose,
    }),
    /** Messages between this project's coordinators on linked machines (1427). */
    coordinatorMessages: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:coordinator-messages",
      tag: WS_METHODS.projectsCoordinatorMessages,
      staleTimeMs: 10_000,
      idleTtlMs: 60_000,
    }),
    threadReports: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:thread-reports",
      tag: WS_METHODS.projectsThreadReportsRead,
      staleTimeMs: 15_000,
      idleTtlMs: 60_000,
    }),
    threadIncrementProgress: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:thread-increment-progress",
      tag: WS_METHODS.projectsThreadIncrementProgressRead,
      staleTimeMs: 15_000,
      idleTtlMs: 60_000,
    }),
    /** The skills each thread and its subagents and workers used (1781). */
    threadSkillUses: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:thread-skill-uses",
      tag: WS_METHODS.projectsThreadSkillUsesRead,
      staleTimeMs: 5_000,
      idleTtlMs: 60_000,
    }),
    incrementsList: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:increments-list",
      tag: WS_METHODS.projectsIncrementsList,
      staleTimeMs: 5_000,
      idleTtlMs: 30_000,
    }),
    board: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:board",
      tag: WS_METHODS.projectsBoard,
      staleTimeMs: 5_000,
      idleTtlMs: 30_000,
    }),
    boardIncrement: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "project-workspace:board-increment",
      tag: WS_METHODS.projectsBoardIncrement,
      staleTimeMs: 5_000,
      idleTtlMs: 30_000,
    }),
    boardMove: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:board-move",
      tag: WS_METHODS.projectsBoardMove,
    }),
    threadIncrementLink: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:thread-increment-link",
      tag: WS_METHODS.projectsThreadIncrementLink,
    }),
    threadReportSave: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:thread-report-save",
      tag: WS_METHODS.projectsThreadReportSave,
    }),
    memoryWrite: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:memory-write",
      tag: WS_METHODS.projectsMemoryWrite,
    }),
    memoryDelete: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:memory-delete",
      tag: WS_METHODS.projectsMemoryDelete,
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:start",
      tag: WS_METHODS.projectsCoordinatorStart,
    }),
    send: createEnvironmentRpcCommand(runtime, {
      label: "project-workspace:send",
      tag: WS_METHODS.projectsCoordinatorSend,
    }),
  };
}
