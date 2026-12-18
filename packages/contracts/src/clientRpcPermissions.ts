import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput } from "./git.ts";
import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthFilesystemWriteScope,
  AuthFilesystemReadScope,
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  AuthSourceControlWriteScope,
  type AuthEnvironmentScope,
} from "./auth.ts";
import { WS_METHODS } from "./rpc.ts";
import { PROVISION_RPC_METHODS } from "./provision.ts";
import { MACHINE_TOOLS_RPC_METHODS } from "./machineTools.ts";
import { CLOUD_ENVIRONMENT_RPC_METHODS } from "./cloudEnvironment.ts";
import { PROJECT_CREDENTIALS_RPC_METHODS } from "./projectCredentials.ts";
import { PROJECT_SYNC_RPC_METHODS } from "./projectSync.ts";
import { SLACK_RPC_METHODS } from "./slack.ts";
import { DOCUMENT_SESSION_RPC_METHODS } from "./documentSession.ts";
import { VOICE_CONVERSE_RPC_METHODS, VOICE_RPC_SCOPES } from "./voiceMethods.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.voiceSynthesize]: AuthOrchestrationOperateScope,
  // Spends the owner's ElevenLabs credit, like a spoken reply.
  [WS_METHODS.voiceTranscribe]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsEnvironmentImport]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsThreadsDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsFolderStop]: AuthOrchestrationOperateScope,
  [WS_METHODS.nativeConnectionsRead]: AuthFilesystemReadScope,
  // Starts Xcode, Android Studio or the browser on that machine.
  [WS_METHODS.deviceOpenSetupTarget]: AuthTerminalOperateScope,
  [WS_METHODS.browserBridgeStatus]: AuthFilesystemReadScope,
  // Both start Claude Code's browser server, a local process.
  [WS_METHODS.browserBridgeTest]: AuthTerminalOperateScope,
  [WS_METHODS.browserBridgeReconnect]: AuthTerminalOperateScope,
  [WS_METHODS.browserExtensionStatus]: AuthFilesystemReadScope,
  // The pairing code lets a Chrome profile answer agents on this machine.
  [WS_METHODS.browserExtensionPairing]: AuthTerminalOperateScope,
  [WS_METHODS.browserExtensionTest]: AuthTerminalOperateScope,
  [WS_METHODS.browserExtensionReconnect]: AuthTerminalOperateScope,
  [WS_METHODS.browserExtensionStop]: AuthTerminalOperateScope,
  // Lets another machine's threads act in the signed-in Chrome here.
  [WS_METHODS.browserExtensionPeer]: AuthAccessWriteScope,
  // A person drives a held Chrome tab here from another device (1488).
  [WS_METHODS.browserSignInStart]: AuthTerminalOperateScope,
  [WS_METHODS.browserSignInFrame]: AuthTerminalOperateScope,
  [WS_METHODS.browserSignInInput]: AuthTerminalOperateScope,
  [WS_METHODS.browserSignInEnd]: AuthTerminalOperateScope,
  [WS_METHODS.nativeConnectionApply]: AuthFilesystemWriteScope,
  // A board outside every project, by the desktop app's one-file grant (1728).
  [WS_METHODS.projectsReadLooseFile]: AuthFilesystemWriteScope,
  [WS_METHODS.projectsWriteLooseFile]: AuthFilesystemWriteScope,
  // Skills control center. Writes widen per action kind in `projectSkillsActionScopes`.
  [WS_METHODS.projectsSkillsVersions]: AuthOrchestrationReadScope,
  [WS_METHODS.projectsSkillsAction]: AuthFilesystemWriteScope,
  [WS_METHODS.projectsSkillCopies]: AuthFilesystemReadScope,
  // Installs on other machines, like a fleet update.
  [WS_METHODS.projectsSkillsFleetPush]: AuthEnvironmentMaintainScope,
  [WS_METHODS.projectsSkillAuthoring]: AuthFilesystemWriteScope,
  // Skill evals (1928). Save and draft widen below; a run spends model calls.
  [WS_METHODS.projectsSkillEvalsSaveCases]: AuthFilesystemWriteScope,
  [WS_METHODS.projectsSkillEvalsDraftCases]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsSkillEvalsStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsSkillEvalsCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsSkillsStudioLink]: AuthOrchestrationOperateScope,
  // Skill repos, search and updates on this machine. Each widens per operation below.
  [WS_METHODS.projectsSkillRepos]: AuthOrchestrationReadScope,
  [WS_METHODS.projectsSkillsSearch]: AuthFilesystemReadScope,
  [WS_METHODS.projectsSkillsUpdate]: AuthFilesystemWriteScope,
  // "Keep updated on these machines" records and Adopt. Each widens per operation below.
  [WS_METHODS.projectsSkillsRolloutKeep]: AuthOrchestrationReadScope,
  [WS_METHODS.projectsSkillsAdopt]: AuthFilesystemReadScope,
  [WS_METHODS.managedUpdatesEnroll]: AuthAccessWriteScope,
  [WS_METHODS.managedUpdatesRevoke]: AuthAccessWriteScope,
  [WS_METHODS.managedUpdatesCheck]: AuthEnvironmentMaintainScope,
  // Closes, pauses or stops work Persi started on that machine (1904); owner-only on the server.
  [WS_METHODS.serverRunMachineResourceAction]: AuthEnvironmentMaintainScope,
  [WS_METHODS.machineHandoffPrepare]: AuthOrchestrationOperateScope,
  [WS_METHODS.machineHandoffReceive]: AuthSourceControlWriteScope,
  // Provisioning reads the machine like Check readiness and installs like a server update.
  [PROVISION_RPC_METHODS.provisionPreview]: AuthFilesystemReadScope,
  [PROVISION_RPC_METHODS.provisionRun]: AuthEnvironmentMaintainScope,
  // First-run setup's machine basics: read like Check readiness, install like provisioning.
  [MACHINE_TOOLS_RPC_METHODS.machineToolsCheck]: AuthFilesystemReadScope,
  [MACHINE_TOOLS_RPC_METHODS.machineToolsInstall]: AuthEnvironmentMaintainScope,
  // Cloud environments (1648) spend the owner's money in their own Hetzner account and
  // hand a VM access to the fleet, like this machine's other access settings.
  [CLOUD_ENVIRONMENT_RPC_METHODS.list]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.catalog]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.setToken]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.clearToken]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.create]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.sleep]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.wake]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.destroy]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.update]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.linkStep]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.sshPlan]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.sshRun]: AuthSettingsWriteScope,
  [CLOUD_ENVIRONMENT_RPC_METHODS.sshRemove]: AuthSettingsWriteScope,
  // Which sign-ins a project uses is read from its folder; saving the list writes one file there.
  [PROJECT_CREDENTIALS_RPC_METHODS.projectCredentialsScan]: AuthFilesystemReadScope,
  [PROJECT_CREDENTIALS_RPC_METHODS.projectCredentialsSave]: AuthFilesystemWriteScope,
  // Sign-in state says which services a person uses and runs their tools: operate, not read.
  [PROJECT_CREDENTIALS_RPC_METHODS.projectCredentialsProbe]: AuthOrchestrationOperateScope,
  // Project sync (1390). The status is a local Git read: path, branch, head commit, clean or not.
  [PROJECT_SYNC_RPC_METHODS.projectSyncStatus]: AuthFilesystemReadScope,
  // Names branches, counts and the files a snapshot would leave out.
  [PROJECT_SYNC_RPC_METHODS.projectSyncInventory]: AuthOrchestrationOperateScope,
  // `git fetch origin`, then a fast-forward or a clone, on this machine.
  [PROJECT_SYNC_RPC_METHODS.projectSyncFetch]: AuthSourceControlWriteScope,
  [PROJECT_SYNC_RPC_METHODS.projectSyncRun]: AuthSourceControlWriteScope,
  // Writes hidden refs here and sends bundles to the other machine, like a checkpoint.
  [PROJECT_SYNC_RPC_METHODS.projectSyncSendExtras]: AuthSourceControlWriteScope,
  // Live document sessions (1480): a change to the document is a file write; where a
  // window is in it is not. Opening is a subscription, widened for "edit" below.
  [DOCUMENT_SESSION_RPC_METHODS.documentSessionUpdate]: AuthFilesystemWriteScope,
  [DOCUMENT_SESSION_RPC_METHODS.documentSessionPresence]: AuthFilesystemReadScope,
  // The cleanup list names folders and chats; running it removes folders, like the settings that switch it on.
  [WS_METHODS.serverGetStorageCleanupPlan]: AuthSettingsWriteScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  // Reclaim names the same folders and runs the same removals.
  [WS_METHODS.serverGetStorageReclaim]: AuthSettingsWriteScope,
  [WS_METHODS.serverRunStorageReclaim]: AuthSettingsWriteScope,
  // Reading a folder's repositories and a copy's notes before linking.
  [WS_METHODS.projectsFingerprint]: AuthFilesystemReadScope,
  [WS_METHODS.projectsBoardMove]: AuthFilesystemWriteScope,
  [WS_METHODS.projectLinkPreview]: AuthOrchestrationReadScope,
  // Linking rewrites who coordinates a project, like a handoff.
  [WS_METHODS.projectLinkPrepare]: AuthSettingsWriteScope,
  [WS_METHODS.projectLinkAccept]: AuthSettingsWriteScope,
  [WS_METHODS.projectLinkCommit]: AuthSettingsWriteScope,
  // Hands this machine's routines to the kept copy's machine, as the owner chose in the link review.
  [WS_METHODS.projectLinkMoveRoutine]: AuthSettingsWriteScope,
  [WS_METHODS.projectUnlink]: AuthSettingsWriteScope,
  [WS_METHODS.machineHandoffCopyOffer]: AuthOrchestrationOperateScope,
  [WS_METHODS.machineHandoffCopyScopes]: AuthFilesystemReadScope,
  [WS_METHODS.machineHandoffCopyCapabilities]: AuthFilesystemReadScope,
  [WS_METHODS.machineHandoffCopyLeftBehind]: AuthFilesystemReadScope,
  [WS_METHODS.machineHandoffCopySourceStatus]: AuthFilesystemReadScope,
  [WS_METHODS.machineHandoffCopyDrift]: AuthFilesystemReadScope,
  [WS_METHODS.machineHandoffCopySourceCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.machineHandoffCopyRelease]: AuthOrchestrationOperateScope,
  [WS_METHODS.machineHandoffCopyStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.machineHandoffCopyStatus]: AuthFilesystemReadScope,
  [WS_METHODS.machineHandoffCopyDecide]: AuthOrchestrationOperateScope,
  [WS_METHODS.machineHandoffCopyApprove]: AuthFilesystemWriteScope,
  [WS_METHODS.machineHandoffCopyRetry]: AuthFilesystemWriteScope,
  [WS_METHODS.machineHandoffCopyUndo]: AuthFilesystemWriteScope,
  [WS_METHODS.machineHandoffCopyCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.machineHandoffCopySecrets]: AuthAccessWriteScope,
  [WS_METHODS.machineHandoffCopySecretsRoute]: AuthOrchestrationOperateScope,
  [WS_METHODS.machineHandoffCopySealedSecrets]: AuthOrchestrationOperateScope,
  [WS_METHODS.machineHandoffSentSecrets]: AuthFilesystemReadScope,
  [WS_METHODS.machineHandoffReadiness]: AuthFilesystemReadScope,
  [WS_METHODS.machineHandoffPrivacyAccess]: AuthFilesystemReadScope,
  // Handoff mode: settings, per-thread checkpoints (a Git ref, maybe pushed) and moving work.
  [WS_METHODS.handoffModeSnapshot]: AuthOrchestrationReadScope,
  [WS_METHODS.handoffModeUpdateConfig]: AuthSettingsWriteScope,
  [WS_METHODS.handoffModeSetThreadMode]: AuthOrchestrationOperateScope,
  [WS_METHODS.handoffModeSetProjectMode]: AuthSettingsWriteScope,
  [WS_METHODS.handoffModeCheckpointNow]: AuthSourceControlWriteScope,
  [WS_METHODS.handoffModeHandOff]: AuthOrchestrationOperateScope,
  [WS_METHODS.handoffModeHandOffMachine]: AuthOrchestrationOperateScope,
  [WS_METHODS.handoffModeContinueHere]: AuthOrchestrationOperateScope,
  [WS_METHODS.handoffModeResumeFenced]: AuthOrchestrationOperateScope,
  [WS_METHODS.handoffModePreflight]: AuthOrchestrationReadScope,
  // Away mode: the plan only reads; a request asks another machine; deciding changes a grant here.
  [WS_METHODS.awayPreflight]: AuthOrchestrationReadScope,
  [WS_METHODS.awayRequestAccess]: AuthOrchestrationOperateScope,
  [WS_METHODS.awayAccessStatus]: AuthOrchestrationReadScope,
  [WS_METHODS.awayAccessRequests]: AuthAccessReadScope,
  [WS_METHODS.awayDecideAccess]: AuthAccessWriteScope,
  // Leaving and Bring back move threads, routines and coordinators; settings are server settings.
  [WS_METHODS.awayStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.awayBringBack]: AuthOrchestrationOperateScope,
  [WS_METHODS.awaySnapshot]: AuthOrchestrationReadScope,
  [WS_METHODS.awayUpdateConfig]: AuthSettingsWriteScope,
  [WS_METHODS.awayForceLocal]: AuthOrchestrationOperateScope,
  // The hand off batch (1390 AC-33): starting one holds and moves threads, as `away.start`
  // does; reading one shows rows a window that can only read this machine may see.
  [WS_METHODS.handoffBatchStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.handoffBatchRead]: AuthFilesystemReadScope,
  // Its rows name branches and folders, as a started batch's do; asking it weighs what would travel.
  [WS_METHODS.handoffBatchPlan]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectLinkDigest]: AuthOrchestrationReadScope,
  [WS_METHODS.projectLinkSyncStatus]: AuthOrchestrationReadScope,
  [WS_METHODS.projectLinkMemoryExport]: AuthOrchestrationReadScope,
  [WS_METHODS.projectLinkMemoryMerge]: AuthSettingsWriteScope,
  // Machine names, grant status and usage of paired machines for one thread.
  [WS_METHODS.limitHandoffCandidates]: AuthOrchestrationReadScope,
  // A member's read-only copy of its coordinator's notes, and taking over or giving way.
  [WS_METHODS.projectLinkReplicate]: AuthSettingsWriteScope,
  [WS_METHODS.projectLinkSyncMembers]: AuthSettingsWriteScope,
  [WS_METHODS.projectTakeover]: AuthSettingsWriteScope,
  [WS_METHODS.projectSupersede]: AuthSettingsWriteScope,
  [WS_METHODS.projectStartCoordinator]: AuthSettingsWriteScope,
  // Arming automatic takeover lets another machine become the coordinator.
  [WS_METHODS.projectSetStandby]: AuthSettingsWriteScope,
  [WS_METHODS.projectAcceptStandby]: AuthSettingsWriteScope,
  [WS_METHODS.projectsEnvironmentPrepare]: AuthSourceControlWriteScope,
  [WS_METHODS.projectsPlanReplace]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsPlanConfigure]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsPlanClaim]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsPlanRelease]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsPlanReport]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsPlanVerify]: AuthOrchestrationOperateScope,
  // Applies claims made on a linked machine, like claiming here.
  [WS_METHODS.projectLinkPlanMerge]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsMemoryWrite]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsLibraryAddArtifact]: AuthFilesystemWriteScope,
  // Runs `specweave init`, which writes SpecWeave's files into the project folder.
  [WS_METHODS.projectsSpecweaveSetUp]: AuthFilesystemWriteScope,
  [WS_METHODS.projectsSpecweaveAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsFirstFeatureGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsAssistantReachPropose]: AuthOrchestrationOperateScope,
  // Designs are files in the project checkout or the app's Playground folder.
  [WS_METHODS.designList]: AuthFilesystemReadScope,
  [WS_METHODS.designGet]: AuthFilesystemReadScope,
  [WS_METHODS.designHistory]: AuthFilesystemReadScope,
  [WS_METHODS.designExport]: AuthFilesystemReadScope,
  [WS_METHODS.designPreviewDeck]: AuthFilesystemReadScope,
  [WS_METHODS.designPreviewWorkbook]: AuthFilesystemReadScope,
  [WS_METHODS.designPreviewDocument]: AuthFilesystemReadScope,
  [WS_METHODS.designDocumentOpen]: AuthFilesystemReadScope,
  [WS_METHODS.designDocumentBuild]: AuthFilesystemReadScope,
  // Converts uploaded bytes and writes nothing; the new Sheet is saved by a file write.
  [WS_METHODS.designImportWorkbook]: AuthFilesystemReadScope,
  // Writes a sheet back over a .xlsx on the host.
  [WS_METHODS.designSaveWorkbook]: AuthFilesystemWriteScope,
  [WS_METHODS.designSystemList]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemGet]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemUsage]: AuthFilesystemReadScope,
  [WS_METHODS.designCreate]: AuthFilesystemWriteScope,
  [WS_METHODS.designApply]: AuthFilesystemWriteScope,
  [WS_METHODS.designSaveVersion]: AuthFilesystemWriteScope,
  [WS_METHODS.designRestore]: AuthFilesystemWriteScope,
  [WS_METHODS.designCopy]: AuthFilesystemWriteScope,
  [WS_METHODS.designMove]: AuthFilesystemWriteScope,
  [WS_METHODS.designImportDeck]: AuthFilesystemWriteScope,
  [WS_METHODS.designDelete]: AuthFilesystemWriteScope,
  [WS_METHODS.designDocumentSave]: AuthFilesystemWriteScope,
  [WS_METHODS.designAssetPut]: AuthFilesystemWriteScope,
  [WS_METHODS.designSystemCopy]: AuthFilesystemWriteScope,
  [WS_METHODS.designSystemRename]: AuthFilesystemWriteScope,
  [WS_METHODS.designSystemDelete]: AuthFilesystemWriteScope,
  // Design-system import reads the checkout and holds proposals; only confirm writes.
  [WS_METHODS.designSystemScan]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemPropose]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemProposals]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemProposal]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemRescan]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemFigmaStatus]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemConfirm]: AuthFilesystemWriteScope,
  [WS_METHODS.designSystemDiscard]: AuthFilesystemWriteScope,
  // Runs the kit's own code in a child process and stores the previews it renders.
  [WS_METHODS.designSystemRebuildPreviews]: AuthFilesystemWriteScope,
  // Hand editing: files and source reads need read; every change needs write.
  [WS_METHODS.designSystemFiles]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemFileRead]: AuthFilesystemReadScope,
  [WS_METHODS.designSystemCreate]: AuthFilesystemWriteScope,
  [WS_METHODS.designSystemApply]: AuthFilesystemWriteScope,
  [WS_METHODS.designSystemFilePut]: AuthFilesystemWriteScope,
  [WS_METHODS.designSystemFileDelete]: AuthFilesystemWriteScope,
  [WS_METHODS.designSystemFileMove]: AuthFilesystemWriteScope,
  [WS_METHODS.projectsKnowledgeReindex]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsThreadReportSave]: AuthFilesystemWriteScope,
  [WS_METHODS.projectsConnectionSave]: AuthTerminalOperateScope,
  [WS_METHODS.projectsConnectionCheck]: AuthTerminalOperateScope,
  [WS_METHODS.projectsConnectionRevoke]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsConnectionCredentialSet]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsMemoryDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCoordinatorStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCoordinatorSend]: AuthOrchestrationOperateScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  // Signing gh in stores a GitHub credential on that machine, like saving a token in Settings.
  // Status carries the one-time code, so reading it needs the same scope.
  [WS_METHODS.gitHubSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.gitHubSignInStatus]: AuthSettingsWriteScope,
  [WS_METHODS.gitHubSignInCancel]: AuthSettingsWriteScope,
  // An AI tool's MCP sign-in (1557) stores a credential in that tool's store, like gh sign-in;
  // the check contacts each server, so it takes the same scope.
  // Listing the account's connectors makes Claude Code contact every server it has there
  // and start the local ones, so it takes the check's scope and not a read scope.
  [WS_METHODS.mcpAccountConnectors]: AuthSettingsWriteScope,
  [WS_METHODS.clearCopilotSignInFailure]: AuthSettingsWriteScope,
  [WS_METHODS.mcpSignInCheck]: AuthSettingsWriteScope,
  [WS_METHODS.mcpSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.mcpSignInStatus]: AuthSettingsWriteScope,
  [WS_METHODS.mcpSignInSubmit]: AuthSettingsWriteScope,
  [WS_METHODS.mcpSignInCancel]: AuthSettingsWriteScope,
  // Copying a sign-in reads this machine's token and stores it on another; both ends need it.
  [WS_METHODS.gitHubCredentialState]: AuthSettingsWriteScope,
  [WS_METHODS.gitHubCredentialRemoveCopied]: AuthSettingsWriteScope,
  [WS_METHODS.gitHubCredentialCopyPreview]: AuthSettingsWriteScope,
  [WS_METHODS.gitHubCredentialCopy]: AuthSettingsWriteScope,
  // Team usage (0898): what this machine shares with a team is the member's own setting.
  [WS_METHODS.teamUsageStatus]: AuthSettingsWriteScope,
  [WS_METHODS.teamUsageUpdate]: AuthSettingsWriteScope,
  [WS_METHODS.teamUsageOrgs]: AuthSettingsWriteScope,
  // Runs git with this machine's credentials; only offered before a clone, which needs write.
  [WS_METHODS.sourceControlCheckRemoteAccess]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlInspectDestination]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.projectsWorktreesRemove]: AuthSourceControlWriteScope,
  // May clone missing checkouts into the project folder.
  [WS_METHODS.projectsRepositoriesCheck]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRestoreThreadWorkspace]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,

  // Artifact snapshots (1747 AC-03): a copy of a page kept outside the project, and one written into it.
  [WS_METHODS.artifactSnapshotsList]: AuthFilesystemReadScope,
  [WS_METHODS.artifactSnapshotsRead]: AuthFilesystemReadScope,
  [WS_METHODS.artifactSnapshotsOpen]: AuthFilesystemReadScope,
  [WS_METHODS.artifactSnapshotsCreate]: AuthFilesystemWriteScope,
  [WS_METHODS.artifactSnapshotsDelete]: AuthFilesystemWriteScope,
  [WS_METHODS.artifactSnapshotsCopyToProject]: AuthFilesystemWriteScope,

  // Share bundles (1930 AC-18): a preview reads the picked files; a freeze keeps a copy of them.
  [WS_METHODS.shareBundlesPreview]: AuthFilesystemReadScope,
  [WS_METHODS.shareBundlesList]: AuthFilesystemReadScope,
  [WS_METHODS.shareBundlesGrant]: AuthSettingsWriteScope,
  [WS_METHODS.shareBundlesRevoke]: AuthSettingsWriteScope,
  [WS_METHODS.shareBundlesMoveGrant]: AuthSettingsWriteScope,
  [WS_METHODS.shareBundlesGrants]: AuthFilesystemReadScope,
  [WS_METHODS.shareBundlesEvents]: AuthFilesystemReadScope,
  [WS_METHODS.shareBundlesGet]: AuthFilesystemReadScope,
  [WS_METHODS.shareBundlesOpen]: AuthFilesystemReadScope,
  [WS_METHODS.shareBundlesFreeze]: AuthFilesystemWriteScope,
  [WS_METHODS.shareBundlesExportZip]: AuthFilesystemWriteScope,
  [WS_METHODS.shareBundlesImportZip]: AuthFilesystemWriteScope,
  [WS_METHODS.shareBundlesReceiveLink]: AuthFilesystemWriteScope,
  [WS_METHODS.shareBundlesAddToProject]: AuthFilesystemWriteScope,
  [WS_METHODS.shareBundlesDelete]: AuthFilesystemWriteScope,

  // Approving a mod lets its code run in every client of this host.
  [WS_METHODS.modsApprove]: AuthSettingsWriteScope,
  [WS_METHODS.modsDisable]: AuthSettingsWriteScope,

  [WS_METHODS.composerDraftsPut]: AuthOrchestrationOperateScope,
  [WS_METHODS.composerDraftsDelete]: AuthOrchestrationOperateScope,

  // The paired chat can start coordinator turns, so changing it is a settings write.
  [WS_METHODS.telegramChannelConfigure]: AuthSettingsWriteScope,
  [WS_METHODS.telegramChannelUnpair]: AuthSettingsWriteScope,
  [WS_METHODS.telegramChannelRemove]: AuthSettingsWriteScope,
  [WS_METHODS.googleAccountConfigureClient]: AuthSettingsWriteScope,
  [WS_METHODS.googleAccountStartSignIn]: AuthSettingsWriteScope,
  [WS_METHODS.googleAccountCompleteSignIn]: AuthSettingsWriteScope,
  [WS_METHODS.googleAccountSetProjectAccess]: AuthSettingsWriteScope,
  [WS_METHODS.googleAccountDisconnect]: AuthSettingsWriteScope,
  [WS_METHODS.googleAccountRemove]: AuthSettingsWriteScope,
  [WS_METHODS.googleAccountSetLabel]: AuthSettingsWriteScope,
  [WS_METHODS.googleAccountDrivePicker]: AuthSettingsWriteScope,
  // Slack (1769): every change to the sign-in or a project's access; status is a read.
  [SLACK_RPC_METHODS.slackConfigureClient]: AuthSettingsWriteScope,
  [SLACK_RPC_METHODS.slackStartSignIn]: AuthSettingsWriteScope,
  [SLACK_RPC_METHODS.slackCompleteSignIn]: AuthSettingsWriteScope,
  [SLACK_RPC_METHODS.slackSetProjectAccess]: AuthSettingsWriteScope,
  [SLACK_RPC_METHODS.slackDisconnect]: AuthSettingsWriteScope,
  [SLACK_RPC_METHODS.slackRemove]: AuthSettingsWriteScope,
  // Writing style (1903): the profile is derived from the owner's mail and Slack.
  [WS_METHODS.writingStyleStatus]: AuthSettingsWriteScope,
  [WS_METHODS.writingStyleLearn]: AuthSettingsWriteScope,
  [WS_METHODS.writingStyleUpdate]: AuthSettingsWriteScope,
  [WS_METHODS.writingStyleDelete]: AuthSettingsWriteScope,
  // Persi Jarvis's local speech model (1923): status reads the machine (a folder path) like
  // Check readiness; download, cancel, verify and remove change it like a machine tool install.
  [WS_METHODS.speechModelStatus]: AuthFilesystemReadScope,
  [WS_METHODS.speechModelDownload]: AuthEnvironmentMaintainScope,
  [WS_METHODS.speechModelCancel]: AuthEnvironmentMaintainScope,
  [WS_METHODS.speechModelVerify]: AuthEnvironmentMaintainScope,
  [WS_METHODS.speechModelRemove]: AuthEnvironmentMaintainScope,
  // "Use my Persi on this machine" (1448 D-12): the switch, what it shows and its undo.
  [WS_METHODS.personalLinkSetShared]: AuthSettingsWriteScope,
  [WS_METHODS.personalLinkShareStatus]: AuthSettingsWriteScope,
  [WS_METHODS.personalLinkPreviewContinuation]: AuthOrchestrationOperateScope,
  [WS_METHODS.personalLinkPrepareContinuation]: AuthOrchestrationOperateScope,
  [WS_METHODS.personalLinkSendContinuation]: AuthOrchestrationOperateScope,
  [WS_METHODS.personalLinkUndo]: AuthSettingsWriteScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

/** The only calls a voice:converse session may make (1690 AC-02), by exact name. */
export const rpcAllowedByVoiceScope = (method: string): boolean =>
  VOICE_CONVERSE_RPC_METHODS.has(method);

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);

/**
 * Folder copy: offering serves the project's files to one machine; Apply writes
 * a folder, runs Git and registers a project; release returns a coordinator.
 */
function folderCopyScopes(method: string, input: unknown): readonly AuthEnvironmentScope[] | null {
  const read = [AuthOrchestrationReadScope, AuthFilesystemReadScope] as const;
  switch (method) {
    case WS_METHODS.machineHandoffCopyScopes:
    case WS_METHODS.machineHandoffCopyCapabilities:
    case WS_METHODS.machineHandoffCopyLeftBehind:
    case WS_METHODS.machineHandoffCopySourceStatus:
    case WS_METHODS.machineHandoffCopyDrift:
    case WS_METHODS.machineHandoffCopyStatus:
    case WS_METHODS.machineHandoffSentSecrets:
    case WS_METHODS.machineHandoffReadiness:
    case WS_METHODS.machineHandoffPrivacyAccess:
    case PROVISION_RPC_METHODS.provisionPreview:
      return read;
    // Sends secret files to another machine: as strong as granting it access. An empty
    // list only withdraws them, which any window that runs the copy may do.
    case WS_METHODS.machineHandoffCopySecrets: {
      const paths = (input as { readonly paths?: ReadonlyArray<unknown> } | undefined)?.paths;
      return Array.isArray(paths) && paths.length === 0
        ? [...read, AuthOrchestrationOperateScope]
        : [...read, AuthOrchestrationOperateScope, AuthAccessWriteScope];
    }
    // Secrets sealed to a key the copy's own destination machine made, after that machine
    // accepted this one as the owner's own with full access. The transfer token alone opens
    // nothing, so this needs no more than running the copy does. Asking whether that route
    // exists calls that machine, so it is not a plain read.
    case WS_METHODS.machineHandoffCopySealedSecrets:
    case WS_METHODS.machineHandoffCopySecretsRoute:
    case WS_METHODS.machineHandoffCopyOffer:
    case WS_METHODS.machineHandoffCopySourceCancel:
    case WS_METHODS.machineHandoffCopyStart:
    case WS_METHODS.machineHandoffCopyDecide:
    case WS_METHODS.machineHandoffCopyCancel:
      return [...read, AuthOrchestrationOperateScope];
    case WS_METHODS.machineHandoffCopyRelease:
      return [...read, AuthOrchestrationOperateScope, AuthSourceControlWriteScope];
    case WS_METHODS.machineHandoffCopyUndo:
      if ((input as { preview?: boolean } | undefined)?.preview === true) return read;
      return [
        ...read,
        AuthFilesystemWriteScope,
        AuthSourceControlWriteScope,
        AuthOrchestrationOperateScope,
      ];
    case WS_METHODS.machineHandoffCopyApprove:
    case WS_METHODS.machineHandoffCopyRetry:
      return [
        ...read,
        AuthFilesystemWriteScope,
        AuthSourceControlWriteScope,
        AuthOrchestrationOperateScope,
        AuthSettingsWriteScope,
      ];
    default:
      return null;
  }
}

/**
 * `projects.skillsAction` by action kind: every kind writes a file; all but a
 * Claude skill switch (a settings edit) also start a CLI or app server. An
 * action that cannot be read takes the wider set.
 */
/** Agents whose skill switch is an edit to their own settings file, with no CLI run. */
export const FILE_SWITCHED_SKILL_DRIVERS: ReadonlySet<string> = new Set([
  "claudeAgent",
  "grok",
  "opencode",
  "pi",
  "acpRegistry",
]);

export function projectSkillsActionScopes(input: unknown): readonly AuthEnvironmentScope[] {
  const action =
    typeof input === "object" && input !== null
      ? (input as { readonly action?: { readonly kind?: unknown; readonly provider?: unknown } })
          .action
      : undefined;
  return action?.kind === "toggle-skill" &&
    typeof action.provider === "string" &&
    FILE_SWITCHED_SKILL_DRIVERS.has(action.provider)
    ? [AuthFilesystemWriteScope]
    : [AuthFilesystemWriteScope, AuthTerminalOperateScope];
}

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (method === WS_METHODS.managedUpdatesEnroll || method === WS_METHODS.managedUpdatesRevoke)
    return [AuthAccessWriteScope, AuthEnvironmentMaintainScope];
  if (method === WS_METHODS.machineHandoffPrepare || method === WS_METHODS.machineHandoffReceive) {
    const value = input as { publish?: boolean; mode?: string } | undefined;
    const writes =
      method === WS_METHODS.machineHandoffPrepare
        ? value?.publish === true
        : value?.mode === "start";
    return writes
      ? [
          AuthOrchestrationReadScope,
          AuthFilesystemReadScope,
          AuthFilesystemWriteScope,
          AuthSourceControlWriteScope,
          AuthOrchestrationOperateScope,
          ...(method === WS_METHODS.machineHandoffReceive ? [AuthSettingsWriteScope] : []),
        ]
      : [AuthOrchestrationReadScope, AuthFilesystemReadScope];
  }
  if (
    method === WS_METHODS.projectLinkPrepare ||
    method === WS_METHODS.projectLinkAccept ||
    method === WS_METHODS.projectLinkCommit ||
    method === WS_METHODS.projectLinkMoveRoutine ||
    method === WS_METHODS.projectUnlink ||
    method === WS_METHODS.projectLinkReplicate ||
    method === WS_METHODS.projectLinkSyncMembers ||
    method === WS_METHODS.projectLinkMemoryMerge ||
    method === WS_METHODS.projectTakeover ||
    method === WS_METHODS.projectSupersede ||
    method === WS_METHODS.projectStartCoordinator ||
    method === WS_METHODS.projectSetStandby ||
    method === WS_METHODS.projectAcceptStandby
  )
    return [AuthSettingsWriteScope, AuthOrchestrationOperateScope];
  // Moving a thread writes a checkpoint ref (pushed when allowed) and starts work elsewhere.
  if (
    method === WS_METHODS.handoffModeHandOff ||
    method === WS_METHODS.handoffModeHandOffMachine ||
    method === WS_METHODS.handoffModeContinueHere
  )
    return [AuthOrchestrationOperateScope, AuthSourceControlWriteScope];
  if (method === WS_METHODS.projectLinkPreview)
    return [AuthOrchestrationReadScope, AuthFilesystemReadScope];
  const copyScopes = folderCopyScopes(method, input);
  if (copyScopes) return copyScopes;
  // Knowledge describes the project and quotes its Library files.
  if (method === WS_METHODS.projectsKnowledgeRead || method === WS_METHODS.projectsKnowledgeSearch)
    return [AuthOrchestrationReadScope, AuthFilesystemReadScope];
  // A subscription, so not in the unary map.
  if (method === WS_METHODS.designWatch) return [AuthFilesystemReadScope];
  // Also a subscription. Anything but an explicit "view" is held to the edit scopes.
  if (method === DOCUMENT_SESSION_RPC_METHODS.documentSessionOpen)
    return (input as { access?: unknown } | null | undefined)?.access === "view"
      ? [AuthFilesystemReadScope]
      : [AuthFilesystemReadScope, AuthFilesystemWriteScope];
  if (method === DOCUMENT_SESSION_RPC_METHODS.documentSessionUpdate)
    return [AuthFilesystemReadScope, AuthFilesystemWriteScope];
  if (
    method === WS_METHODS.projectsConnectionSave ||
    method === WS_METHODS.projectsConnectionCheck ||
    method === WS_METHODS.projectsConnectionCredentialSet
  )
    return [AuthOrchestrationOperateScope, AuthTerminalOperateScope];
  if (method === WS_METHODS.projectsSkillAuthoring) {
    const operation = (input as { operation?: string } | null)?.operation;
    if (operation === "read") return [AuthFilesystemReadScope];
    if (operation === "generate") return [AuthFilesystemWriteScope, AuthOrchestrationOperateScope];
    if (operation === "publish")
      return [AuthFilesystemWriteScope, AuthSourceControlWriteScope, AuthTerminalOperateScope];
    if (operation === "apply" || operation === "status" || operation === "previewApply")
      return [AuthFilesystemWriteScope, AuthTerminalOperateScope];
    return [AuthFilesystemWriteScope];
  }
  // A preview reads the skill folder; a confirmed save writes it.
  if (method === WS_METHODS.projectsSkillEvalsSaveCases)
    return (input as { confirm?: unknown } | null | undefined)?.confirm === true
      ? [AuthFilesystemReadScope, AuthFilesystemWriteScope]
      : [AuthFilesystemReadScope];
  // Drafting and running read the skill and spend model calls.
  if (
    method === WS_METHODS.projectsSkillEvalsDraftCases ||
    method === WS_METHODS.projectsSkillEvalsStart
  )
    return [AuthFilesystemReadScope, AuthOrchestrationOperateScope];
  if (method === WS_METHODS.projectsSkillCopies) {
    const operation = (input as { operation?: unknown } | undefined)?.operation;
    return operation === "read" || operation === "preview"
      ? [AuthFilesystemReadScope]
      : [AuthFilesystemReadScope, AuthFilesystemWriteScope];
  }
  if (method === WS_METHODS.projectsSkillsAction) return projectSkillsActionScopes(input);
  const operation = (input as { operation?: unknown } | null | undefined)?.operation;
  // Connecting or disconnecting a repo changes this machine's saved list.
  if (method === WS_METHODS.projectsSkillRepos)
    return operation === "read"
      ? [AuthOrchestrationReadScope]
      : [AuthOrchestrationReadScope, AuthSettingsWriteScope];
  // Search quotes the person's notes; opening one starts a program on the machine.
  if (method === WS_METHODS.projectsSkillsSearch)
    return operation === "search"
      ? [AuthOrchestrationReadScope, AuthFilesystemReadScope]
      : [AuthFilesystemReadScope, AuthTerminalOperateScope];
  // Updates and installs run vskill and write skill folders; an unreadable ask takes that set.
  if (method === WS_METHODS.projectsSkillsUpdate)
    return operation === "status"
      ? [AuthOrchestrationReadScope]
      : [AuthFilesystemWriteScope, AuthTerminalOperateScope];
  // The record is this machine's own setting; reading it is like reading the page.
  if (method === WS_METHODS.projectsSkillsRolloutKeep)
    return operation === "read"
      ? [AuthOrchestrationReadScope]
      : [AuthOrchestrationReadScope, AuthSettingsWriteScope];
  // Adopt writes the skill locks; a proposal opens a pull request on GitHub.
  if (method === WS_METHODS.projectsSkillsAdopt)
    return operation === "check" || operation === "propose-preview"
      ? [AuthFilesystemReadScope]
      : operation === "adopt"
        ? [AuthFilesystemReadScope, AuthFilesystemWriteScope]
        : [AuthFilesystemReadScope, AuthSourceControlWriteScope, AuthTerminalOperateScope];
  // Writes another tool's configuration, which that tool then runs as commands.
  if (method === WS_METHODS.nativeConnectionApply)
    return [AuthFilesystemReadScope, AuthFilesystemWriteScope, AuthTerminalOperateScope];
  // The device helpers run tools from the chosen SDK folder.
  if (
    method === WS_METHODS.deviceConfigure &&
    (input as { androidSdkPath?: unknown } | undefined)?.androidSdkPath !== undefined
  )
    return [AuthSettingsWriteScope, AuthTerminalOperateScope];
  if (method === WS_METHODS.projectsPlanVerify)
    return [AuthOrchestrationOperateScope, AuthTerminalOperateScope];
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (Object.hasOwn(VOICE_RPC_SCOPES, method))
    return [VOICE_RPC_SCOPES[method as keyof typeof VOICE_RPC_SCOPES]];
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
