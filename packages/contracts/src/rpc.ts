import {
  MANAGED_UPDATES_RPC_METHODS,
  managedUpdatesRpcs,
  legacyServerUpdateRpcs,
} from "./managedUpdatesRpc.ts";
import {
  folderCopyRpcs,
  MACHINE_HANDOFF_RPC_METHODS,
  machineHandoffRpcs,
} from "./machineHandoffRpc.ts";
import { PROJECT_LINK_RPC_METHODS, projectLinkRpcs } from "./projectLinkRpc.ts";
import { PERSONAL_LINK_RPC_METHODS, personalLinkRpcs, personalShareRpcs } from "./personalLink.ts";
import { LINKED_MEMORY_RPC_METHODS, linkedMemoryRpcs } from "./linkedMemoryRpc.ts";
import { HANDOFF_MODE_RPC_METHODS, handoffModeRpcs } from "./handoffModeRpc.ts";
import { AWAY_RPC_METHODS, awayRpcs } from "./awayRpc.ts";
import { HANDOFF_BATCH_RPC_METHODS, handoffBatchRpcs } from "./handoffBatchRpc.ts";
import { ARTIFACT_SNAPSHOTS_RPC_METHODS, artifactSnapshotsRpcs } from "./artifactSnapshotsRpc.ts";
import { SHARE_BUNDLES_RPC_METHODS, shareBundlesRpcs } from "./shareBundlesRpc.ts";
import { projectSyncRpcs } from "./projectSync.ts";
import { documentSessionRpcs } from "./documentSession.ts";
import { PROJECT_PLAN_LINK_RPC_METHODS, projectPlanLinkRpcs } from "./projectPlanLinkRpc.ts";
import { LIMIT_HANDOFF_RPC_METHODS, limitHandoffRpcs } from "./limitHandoff.ts";
import { USAGE_LIMIT_HISTORY_RPC_METHODS, usageLimitHistoryRpcs } from "./usageLimitHistory.ts";
import { TEAM_USAGE_RPC_METHODS, teamUsageRpcs } from "./teamUsage.ts";
import { SLACK_RPC_METHODS, slackRpcs } from "./slack.ts";
import { WRITING_STYLE_RPC_METHODS, writingStyleRpcs } from "./writingStyle.ts";
import { SPEECH_MODEL_RPC_METHODS, speechModelRpcs } from "./speechModel.ts";
import { USAGE_MACHINE_REPORT_RPC_METHODS, usageMachineReportRpcs } from "./usageMachineReport.ts";
import { USAGE_DELIVERED_RPC_METHODS, usageDeliveredRpcs } from "./usageDelivered.ts";
import { USAGE_RESET_LEDGER_RPC_METHODS, usageResetLedgerRpcs } from "./usageResetLedger.ts";
import { RESET_ANNOUNCEMENT_RPC_METHODS, resetAnnouncementRpcs } from "./resetAnnouncements.ts";
import { provisionRpcs } from "./provision.ts";
import { machineToolsRpcs } from "./machineTools.ts";
import { cloudEnvironmentRpcs } from "./cloudEnvironment.ts";
import { voiceRpcs } from "./voice.ts";
import { projectCredentialsRpcs } from "./projectCredentials.ts";
import { GITHUB_SIGN_IN_RPC_METHODS, gitHubSignInRpcs } from "./gitHubSignIn.ts";
import { MCP_SIGN_IN_RPC_METHODS, mcpSignInRpcs } from "./mcpSignIn.ts";
import { GITHUB_CREDENTIAL_RPC_METHODS, gitHubCredentialRpcs } from "./gitHubCredentialCopy.ts";
import { BROWSER_BRIDGE_RPC_METHODS, browserBridgeRpcs } from "./browserBridge.ts";
import { BROWSER_EXTENSION_RPC_METHODS, browserExtensionRpcs } from "./browserExtension.ts";
import { COMPUTER_USE_RPC_METHODS, computerUseRpcs } from "./computerUse.ts";
import { DESIGN_RPC_METHODS, designRpcs } from "./designRpc.ts";
import {
  DESIGN_SYSTEM_IMPORT_RPC_METHODS,
  designSystemImportRpcs,
} from "./designSystemImportRpc.ts";
import { DESIGN_SYSTEM_EDIT_RPC_METHODS, designSystemEditRpcs } from "./designSystemEditRpc.ts";
import {
  nativeConnectionApplyRpc,
  projectConnectionCredentialSetRpc,
  PROJECT_CONNECTION_RPC_METHODS,
  projectConnectionRpcs,
} from "./projectConnectionRpc.ts";
import {
  PROJECT_WORKSPACE_RPC_METHODS,
  projectPlanningRpcs,
  projectKnowledgeRpcs,
  projectSkillsActionRpcs,
  skillEvalsRpcs,
  ProjectAssistantReachProposeRpc,
  ProjectCoordinatorMessagesRpc,
  projectWorkspaceRpcs,
} from "./projectWorkspaceRpc.ts";
import { OrchestrationDispatchCommandError } from "./orchestrationDispatch.ts";
import { AdversarialReviewError } from "./adversarialReview.ts";
import {
  ChatGptReconnectProfileInput,
  ChatGptReconnectProfile,
  ChatGptImportProfileInput,
  ChatGptHandoffInput,
  ChatGptHandoffState,
} from "./providerSetup.ts";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import { TeamRulesSummary } from "./teamRules.ts";
import { StorageCleanupPlan, StorageCleanupRunResult } from "./storageCleanupPlan.ts";
import {
  StorageReclaim,
  StorageReclaimRunInput,
  StorageReclaimRunResult,
} from "./storageReclaim.ts";
import { NonNegativeInt, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  CodexAuthCallbackInput,
  CodexAuthCallbackState,
  ProviderAuthCancelInput,
  ProviderAuthCompleteInput,
  ProviderAuthState,
  ProviderAuthStartInput,
  ProviderAuthRespondInput,
  ProviderInstallCancelInput,
  ProviderInstallState,
  ProviderSetupError,
  ProviderSetupInput,
  ProviderAuthLogoutInput,
} from "./providerSetup.ts";

import {
  AcpRegistryAcceptUrlAuthInput,
  AcpRegistryAcceptUrlAuthResult,
  AcpRegistryDeleteSessionInput,
  AcpRegistryDeleteSessionResult,
  AcpRegistryDisableProviderInput,
  AcpRegistryDisableProviderResult,
  AcpRegistryImportSessionInput,
  AcpRegistryImportSessionResult,
  AcpRegistryListSessionsInput,
  AcpRegistryListSessionsResult,
  AcpRegistryListProvidersInput,
  AcpRegistryListProvidersResult,
  AcpRegistryLogoutInput,
  AcpRegistryLogoutResult,
  AcpRegistryManagedBinaryUninstallInput,
  AcpRegistryManagedBinaryUninstallResult,
  AcpRegistryOperationError,
  AcpRegistryPrepareInput,
  AcpRegistryPrepareResult,
  AcpRegistrySearchInput,
  AcpRegistrySearchResult,
  AcpRegistrySetProviderInput,
  AcpRegistrySetProviderResult,
} from "./acpRegistry.ts";
import { OpenModelListInput, OpenModelListResult } from "./openModels.ts";
import { ExternalLauncherError, LaunchEditorInput } from "./editor.ts";
import {} from "./serviceUpdatePreparation.ts";
import {
  AuthAccessStreamError,
  AuthAccessStreamEvent,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import {
  BackgroundPolicySnapshot,
  ClientActivityReportInput,
  HostPowerSnapshot,
} from "./background.ts";
import {
  FilesystemBrowseInput,
  FilesystemBrowseResult,
  FilesystemBrowseError,
  FilesystemCreateDirectoryInput,
  FilesystemCreateDirectoryResult,
  FilesystemCreateDirectoryError,
} from "./filesystem.ts";
import {
  AgentSessionImportInput,
  AgentSessionImportProjectChangedError,
  AgentSessionImportProjectNotFoundError,
  AgentSessionImportResult,
  AgentSessionScanInput,
  AgentSessionScanResult,
  AgentSessionScanError,
} from "./agentSessions.ts";
import {
  AssetAccessError,
  AssetCreateUrlInput,
  AssetCreateUrlResult,
  AttachmentCreateUploadUrlInput,
  AttachmentCreateUploadUrlResult,
  AttachmentDeleteInput,
  AttachmentUploadSigningKeyError,
} from "./assets.ts";
import {
  PersistChatAttachmentsError,
  PersistChatAttachmentsInput,
  PersistChatAttachmentsResult,
} from "./chatAttachment.ts";
import {
  OrchestrationGetFullThreadDiffError,
  OrchestrationGetTurnDiffError,
} from "./checkpointDiff.ts";
import {
  WorktreeSetupCancelInput,
  WorktreeSetupCancelResult,
  WorktreeSetupStreamEvent,
  WorktreeSetupSubscribeInput,
} from "./worktreeSetup.ts";
import {
  GitActionProgressEvent,
  VcsSwitchRefInput,
  VcsSwitchRefResult,
  GitCommandError,
  VcsCreateRefInput,
  VcsCreateRefResult,
  VcsCreateWorktreeInput,
  VcsCreateWorktreeResult,
  VcsRestoreThreadWorkspaceInput,
  VcsRestoreThreadWorkspaceResult,
  VcsInitInput,
  VcsListRefsInput,
  VcsListRefsResult,
  GitManagerServiceError,
  GitPreparePullRequestThreadInput,
  GitPreparePullRequestThreadResult,
  VcsPullInput,
  GitPullRequestRefInput,
  VcsPullResult,
  VcsRemoveWorktreeInput,
  GitResolvePullRequestResult,
  GitRunStackedActionInput,
  VcsStatusInput,
  VcsStatusSubscriptionInput,
  VcsStatusResult,
  VcsStatusStreamEvent,
} from "./git.ts";
import {
  ReviewDiffFileContentsInput,
  ReviewDiffFileContentsResult,
  ReviewDiffPreviewError,
  ReviewDiffPreviewInput,
  ReviewDiffPreviewResult,
} from "./review.ts";
import { KeybindingsConfigError } from "./keybindings.ts";
import {
  ModsApproveInput,
  ModsDisableInput,
  ModsError,
  ModsListResult,
  ModSpecweaveResult,
  MOD_SUMMARY_RPC_METHODS,
  modSummaryRpcs,
} from "./mods.ts";
import {
  ComposerDraftError,
  ComposerDraftGetResult,
  ComposerDraftGetInput,
  ComposerDraftKeyInput,
  ComposerDraftPutInput,
  ComposerDraftPutResult,
} from "./composerDraft.ts";
import {
  GoogleAccountCompleteSignInInput,
  GoogleAccountConfigureClientInput,
  GoogleAccountDisconnectInput,
  GoogleAccountDrivePickerInput,
  GoogleAccountDrivePickerResult,
  GoogleAccountError,
  GoogleAccountSetLabelInput,
  GoogleAccountSetProjectAccessInput,
  GoogleAccountStartSignInInput,
  GoogleAccountStatus,
} from "./googleAccount.ts";
import {
  TelegramChannelConfigureInput,
  TelegramChannelError,
  TelegramChannelStatus,
} from "./telegramChannel.ts";
import { StatusPageError, StatusSnapshot } from "./statusPage.ts";
import {
  VoiceSpeechError,
  VoiceSpeechInput,
  VoiceSpeechResult,
  VoiceTranscribeError,
  VoiceTranscribeInput,
  VoiceTranscribeResult,
} from "./desktopVoice.ts";
import {
  OrchestrationSearchThreadsError,
  OrchestrationSearchThreadsInput,
  OrchestrationSearchThreadsResult,
} from "./threadSearch.ts";
import {
  ProviderUploadFeedbackError,
  ProviderUploadFeedbackInput,
  ProviderUploadFeedbackResult,
} from "./provider.ts";
import { ProviderInstanceId, ProviderInstanceMutation } from "./providerInstance.ts";
import {
  PullRequestActionInput,
  PullRequestActivity,
  PullRequestCommentInput,
  PullRequestCommentUpdateInput,
  PullRequestDetail,
  PullRequestPreview,
  PullRequestChecks,
  PullRequestCheckFailureLogInput,
  PullRequestCheckFailureLogResult,
  PullRequestDiffFileContentsInput,
  PullRequestDiffFileContentsResult,
  PullRequestFilesViewedResult,
  PullRequestInvalidateInput,
  PullRequestListInput,
  PullRequestListResult,
  PullRequestListStatsInput,
  PullRequestListStatsResult,
  PullRequestOperationError,
  PullRequestReactionInput,
  PullRequestRef,
  PullRequestRoutingResult,
  PullRequestRoutingIdentityInput,
  PullRequestRoutingIdentityResult,
  PullRequestStack,
  PullRequestLinkedThreadsResult,
  PullRequestSummary,
  PullRequestReviewerCandidateList,
  PullRequestReviewerRequestInput,
  PullRequestLabelCandidateList,
  PullRequestLabelChangeInput,
  PullRequestSetFilesViewedInput,
  PullRequestSubmitReviewInput,
  PullRequestThreadCommentsInput,
  PullRequestThreadCommentsResult,
  PullRequestThreadReplyInput,
  PullRequestThreadResolutionInput,
  PullRequestUnavailableError,
  PullRequestUpdateInput,
} from "./pullRequest.ts";
import {
  RelayClientInstallFailedError,
  RelayClientInstallProgressEventSchema,
  RelayClientStatusSchema,
} from "./relayClient.ts";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationGetWorkflowScriptError,
  OrchestrationV2DispatchCommandError,
  OrchestrationV2GetShellSnapshotError,
  OrchestrationV2GetThreadProjectionError,
  OrchestrationV2RpcSchemas,
  OrchestrationV2ThreadLaunchError,
} from "./orchestrationV2.ts";
import {
  ProjectCreateNewInput,
  ProjectCreateNewResult,
  ProjectEnsureScratchResult,
  ProjectListEntriesError,
  ProjectListEntriesInput,
  ProjectListEntriesResult,
  ProjectReadFileError,
  ProjectFileChange,
  ProjectResolvePathError,
  ProjectWatchFileError,
  ProjectWatchFileInput,
  ProjectLooseFileError,
  ProjectReadLooseFileInput,
  ProjectReadLooseFileResult,
  ProjectWriteLooseFileInput,
  ProjectWriteLooseFileResult,
  ProjectResolvePathInput,
  ProjectResolvePathResult,
  ProjectReadFileInput,
  ProjectReadFileResult,
  ProjectSearchContentsError,
  ProjectSearchContentsInput,
  ProjectSearchContentsResult,
  ProjectSearchEntriesError,
  ProjectSearchEntriesInput,
  ProjectSearchEntriesResult,
  ProjectWriteFileError,
  ProjectWriteFileInput,
  ProjectWriteFileResult,
} from "./project.ts";
import {
  TerminalAttachInput,
  TerminalObserveInput,
  TerminalAttachStreamEvent,
  TerminalClearInput,
  TerminalCloseIdleInput,
  TerminalCloseIdleResult,
  TerminalCloseInput,
  TerminalError,
  TerminalEvent,
  TerminalMetadataStreamEvent,
  TerminalOpenInput,
  TerminalResizeInput,
  TerminalRestartInput,
  TerminalSessionSnapshot,
  TerminalWriteInput,
} from "./terminal.ts";
import {
  DiscoveredLocalServerList,
  ConfiguredLocalServerUrls,
  PreviewCloseInput,
  PreviewError,
  PreviewEvent,
  PreviewListInput,
  PreviewListResult,
  PreviewClearProfileError,
  PreviewClearProfileInput,
  PreviewNavigateInput,
  PreviewOpenInput,
  PreviewRefreshInput,
  PreviewReportStatusInput,
  PreviewResizeInput,
  PreviewAdjustInput,
  PreviewSessionSnapshot,
} from "./preview.ts";
import {
  DeviceActionInput,
  DeviceCloseInput,
  DeviceConfigureInput,
  DeviceOpenSetupTargetInput,
  DeviceOpenSetupTargetResult,
  DeviceDetail,
  DeviceDetailInput,
  DeviceError,
  DeviceListInput,
  SshDeviceHostConfig,
  DeviceHostSummary,
  DeviceOpenInput,
  DeviceServiceState,
  DeviceSession,
  DeviceShutdownInput,
} from "./device.ts";
import {} from "./previewAutomation.ts";
import {
  ServerConfigStreamEvent,
  ServerConfig,
  ServerProviderUpdateError,
  ServerProviderUpdateInput,
  ServerLifecycleStreamEvent,
  ServerRemoveKeybindingInput,
  ServerRemoveKeybindingResult,
  ServerProviderUpdatedPayload,
  ServerTraceDiagnosticsResult,
  ServerProcessDiagnosticsResult,
  ServerProcessResourceHistoryInput,
  ServerProcessResourceHistoryResult,
  ServerSignalProcessInput,
  ServerSignalProcessResult,
  ServerUpsertKeybindingInput,
  ServerUpsertKeybindingResult,
} from "./server.ts";
import {
  HostResourcesSnapshot,
  ResourceTelemetryHistory,
  ResourceTelemetryHistoryInput,
  ResourceTelemetryRetryResult,
  ResourceTelemetrySnapshot,
} from "./resourceTelemetry.ts";
import {
  MachineResourceActionInput,
  MachineResourceActionResult,
  MachineResourcesFrame,
  MachineResourcesSubscribeInput,
} from "./machineResources.ts";
import {
  LocalUsageHubAdoptInput,
  LocalUsageHubsResult,
  UsageLimitSourceError,
  ProviderConsumeResetCreditInput,
  ProviderConsumeResetCreditResult,
} from "./providerUsageLimits.ts";
import { UsagePricing, UsageReadError, UsageSummary, UsageSummaryInput } from "./usage.ts";
import { ServerSettings, ServerSettingsError, ServerSettingsPatch } from "./settings.ts";
import {
  ScheduledTaskDeleteInput,
  ScheduledTaskDeleteResult,
  ScheduledTaskError,
  ScheduledTaskListInput,
  ScheduledTaskListResult,
  ScheduledTaskRunNowInput,
  ScheduledTaskRotateWebhookTokenInput,
  ScheduledTaskListWebhookDeliveriesInput,
  ScheduledTaskListWebhookDeliveriesResult,
  ScheduledTaskGetWebhookDeliveryInput,
  ScheduledTaskGetWebhookDeliveryResult,
  ScheduledTaskRunNowResult,
  ScheduledTaskSetEnabledInput,
  ScheduledTaskUpsertInput,
  ScheduledTaskMutationResult,
} from "./scheduledTask.ts";
import { SecretRequestAnswerInput, SecretRequestError } from "./secretRequest.ts";
import {
  AccessGrantListResult,
  AccessGrantRevokeInput,
  AccessRequestAnswerInput,
  AccessRequestError,
} from "./accessRequest.ts";
import {
  PersonalDataAccessError,
  PersonalDataAccessStatus,
  PersonalDataSetAccessInput,
} from "./personalDataAccess.ts";
import {
  ProjectCloneActionInput,
  ProjectCloneActionResult,
  ProjectCloneListEvent,
  ProjectCloneStartInput,
  ProjectCloneStartResult,
  ProjectCloneSubscribeInput,
} from "./projectClone.ts";
import {
  SourceControlCloneRepositoryInput,
  SourceControlRemoteAccessInput,
  SourceControlRemoteAccessResult,
  SourceControlInspectDestinationInput,
  SourceControlInspectDestinationResult,
  SourceControlCloneRepositoryResult,
  SourceControlDiscoveryResult,
  SourceControlPublishRepositoryInput,
  SourceControlPublishRepositoryResult,
  SourceControlRepositoryError,
  SourceControlRepositoryInfo,
  SourceControlRepositoryLookupInput,
} from "./sourceControl.ts";
import { VcsError } from "./vcs.ts";
import { Project, ProjectMutation, ProjectMutationError } from "./project.ts";

export const WS_METHODS = {
  ...PROJECT_WORKSPACE_RPC_METHODS,
  ...MACHINE_HANDOFF_RPC_METHODS,
  ...GITHUB_SIGN_IN_RPC_METHODS,
  ...MCP_SIGN_IN_RPC_METHODS,
  ...GITHUB_CREDENTIAL_RPC_METHODS,
  ...PROJECT_LINK_RPC_METHODS,
  ...PERSONAL_LINK_RPC_METHODS,
  ...LINKED_MEMORY_RPC_METHODS,
  ...HANDOFF_MODE_RPC_METHODS,
  ...AWAY_RPC_METHODS,
  ...HANDOFF_BATCH_RPC_METHODS,
  ...ARTIFACT_SNAPSHOTS_RPC_METHODS,
  ...SHARE_BUNDLES_RPC_METHODS,
  ...PROJECT_PLAN_LINK_RPC_METHODS,
  ...LIMIT_HANDOFF_RPC_METHODS,
  ...USAGE_LIMIT_HISTORY_RPC_METHODS,
  ...MOD_SUMMARY_RPC_METHODS,
  ...TEAM_USAGE_RPC_METHODS,
  ...SLACK_RPC_METHODS,
  ...WRITING_STYLE_RPC_METHODS,
  ...SPEECH_MODEL_RPC_METHODS,
  ...USAGE_MACHINE_REPORT_RPC_METHODS,
  ...USAGE_DELIVERED_RPC_METHODS,
  ...USAGE_RESET_LEDGER_RPC_METHODS,
  ...RESET_ANNOUNCEMENT_RPC_METHODS,
  ...MANAGED_UPDATES_RPC_METHODS,
  ...PROJECT_CONNECTION_RPC_METHODS,
  ...BROWSER_BRIDGE_RPC_METHODS,
  ...BROWSER_EXTENSION_RPC_METHODS,
  ...COMPUTER_USE_RPC_METHODS,
  ...DESIGN_RPC_METHODS,
  ...DESIGN_SYSTEM_IMPORT_RPC_METHODS,
  ...DESIGN_SYSTEM_EDIT_RPC_METHODS,
  // Project registry methods
  projectsList: "projects.list",
  projectsAdd: "projects.add",
  projectsRemove: "projects.remove",
  projectsListEntries: "projects.listEntries",
  projectsReadFile: "projects.readFile",
  projectsSearchContents: "projects.searchContents",
  projectsSearchEntries: "projects.searchEntries",
  projectsWriteFile: "projects.writeFile",
  projectsResolvePath: "projects.resolvePath",
  projectsWatchFile: "projects.watchFile",
  projectsReadLooseFile: "projects.readLooseFile",
  projectsWriteLooseFile: "projects.writeLooseFile",
  projectsMutate: "projects.mutate",
  projectsEnsureScratch: "projects.ensureScratch",
  projectsCreateNew: "projects.createNew",

  // Shell methods
  shellOpenInEditor: "shell.openInEditor",

  // Filesystem methods
  filesystemBrowse: "filesystem.browse",
  filesystemCreateDirectory: "filesystem.createDirectory",
  agentSessionsScan: "agentSessions.scan",
  agentSessionsImport: "agentSessions.import",
  assetsCreateUrl: "assets.createUrl",
  assetsPersistChatAttachments: "assets.persistChatAttachments",
  attachmentsCreateUploadUrl: "attachments.createUploadUrl",
  attachmentsDelete: "attachments.delete",

  // Provider methods
  providerUploadFeedback: "provider.uploadFeedback",
  providerAuthStart: "provider.auth.start",
  providerConsumeResetCredit: "provider.consumeResetCredit",
  providerAuthComplete: "provider.auth.complete",
  chatGptReconnectProfile: "provider.chatgpt.reconnect-profile",
  chatGptImportProfile: "provider.chatgpt.import-profile",
  chatGptHandoffSubscribe: "provider.chatgpt.handoff.subscribe",
  codexAuthCallbackSubscribe: "provider.codex.auth-callback.subscribe",
  providerAuthRespond: "provider.auth.respond",
  providerAuthCancel: "provider.auth.cancel",
  providerAuthLogout: "provider.auth.logout",
  providerAuthSubscribe: "provider.auth.subscribe",
  providerInstallStart: "provider.install.start",
  providerInstallCancel: "provider.install.cancel",
  providerInstallSubscribe: "provider.install.subscribe",
  providerInstallRemove: "provider.install.remove",

  // VCS methods
  vcsPull: "vcs.pull",
  vcsRefreshStatus: "vcs.refreshStatus",
  vcsListRefs: "vcs.listRefs",
  vcsCreateWorktree: "vcs.createWorktree",
  vcsRemoveWorktree: "vcs.removeWorktree",
  vcsRestoreThreadWorkspace: "vcs.restoreThreadWorkspace",
  vcsCreateRef: "vcs.createRef",
  vcsSwitchRef: "vcs.switchRef",
  vcsInit: "vcs.init",

  // Git workflow methods
  gitRunStackedAction: "git.runStackedAction",
  gitResolvePullRequest: "git.resolvePullRequest",
  gitPreparePullRequestThread: "git.preparePullRequestThread",

  // Review methods
  reviewGetDiffPreview: "review.getDiffPreview",
  reviewGetDiffFileContents: "review.getDiffFileContents",

  // Terminal methods
  terminalOpen: "terminal.open",
  terminalAttach: "terminal.attach",
  terminalObserve: "terminal.observe",
  terminalWrite: "terminal.write",
  terminalResize: "terminal.resize",
  terminalClear: "terminal.clear",
  terminalRestart: "terminal.restart",
  terminalClose: "terminal.close",
  terminalCloseIdle: "terminal.closeIdle",

  // Preview methods
  previewOpen: "preview.open",
  previewNavigate: "preview.navigate",
  previewResize: "preview.resize",
  previewAdjust: "preview.adjust",
  previewRefresh: "preview.refresh",
  previewClose: "preview.close",
  previewList: "preview.list",
  previewClearProfile: "preview.clearProfile",
  previewReportStatus: "preview.reportStatus",

  // Device methods
  deviceConfigure: "device.configure",
  deviceList: "device.list",
  deviceTestHost: "device.testHost",
  deviceOpenSetupTarget: "device.openSetupTarget",
  deviceOpen: "device.open",
  deviceClose: "device.close",
  deviceShutdown: "device.shutdown",
  deviceDetail: "device.detail",
  deviceAction: "device.action",

  // Server meta
  serverProbe: "server.probe",
  serverGetConfig: "server.getConfig",
  serverRefreshProviders: "server.refreshProviders",
  serverUpdateProvider: "server.updateProvider",
  serverUpdateServer: "server.updateServer",
  serverUpdateServerWithProgress: "server.updateServerWithProgress",
  serverCommitDesktopUpdate: "server.commitDesktopUpdate",
  serverPrepareServiceUpdate: "server.prepareServiceUpdate",
  serverUpsertKeybinding: "server.upsertKeybinding",
  serverRemoveKeybinding: "server.removeKeybinding",
  serverGetSettings: "server.getSettings",
  serverUpdateSettings: "server.updateSettings",
  serverDiscoverSourceControl: "server.discoverSourceControl",
  serverTeamRulesForFolder: "server.teamRulesForFolder",
  serverDetectLocalUsageHubs: "server.detectLocalUsageHubs",
  serverAdoptLocalUsageHub: "server.adoptLocalUsageHub",
  serverSearchAcpRegistry: "server.searchAcpRegistry",
  serverListOpenModels: "server.listOpenModels",
  serverPrepareAcpRegistryAgent: "server.prepareAcpRegistryAgent",
  serverUninstallAcpRegistryManagedBinary: "server.uninstallAcpRegistryManagedBinary",
  serverAcceptAcpRegistryUrlAuth: "server.acceptAcpRegistryUrlAuth",
  serverListAcpRegistrySessions: "server.listAcpRegistrySessions",
  serverImportAcpRegistrySession: "server.importAcpRegistrySession",
  serverDeleteAcpRegistrySession: "server.deleteAcpRegistrySession",
  serverListAcpRegistryProviders: "server.listAcpRegistryProviders",
  serverSetAcpRegistryProvider: "server.setAcpRegistryProvider",
  serverDisableAcpRegistryProvider: "server.disableAcpRegistryProvider",
  serverLogoutAcpRegistry: "server.logoutAcpRegistry",
  serverGetTraceDiagnostics: "server.getTraceDiagnostics",
  serverGetProcessDiagnostics: "server.getProcessDiagnostics",
  serverGetHostResources: "server.getHostResources",
  serverGetProcessResourceHistory: "server.getProcessResourceHistory",
  serverGetResourceTelemetryHistory: "server.getResourceTelemetryHistory",
  serverRetryResourceTelemetry: "server.retryResourceTelemetry",
  serverSignalProcess: "server.signalProcess",
  serverSubscribeMachineResources: "server.subscribeMachineResources",
  serverRunMachineResourceAction: "server.runMachineResourceAction",
  serverReportClientActivity: "server.reportClientActivity",
  serverReportHostPowerState: "server.reportHostPowerState",
  serverGetBackgroundPolicy: "server.getBackgroundPolicy",
  serverGetUsageSummary: "server.getUsageSummary",
  serverRefreshUsageRates: "server.refreshUsageRates",

  // Studio Mods
  modsList: "mods.list",
  modsSpecweave: "mods.specweave",
  modsApprove: "mods.approve",
  modsDisable: "mods.disable",

  // Unsent composer drafts
  composerDraftsGet: "composerDrafts.get",
  composerDraftsPut: "composerDrafts.put",
  composerDraftsDelete: "composerDrafts.delete",

  // Voice calls
  voiceSynthesize: "voice.synthesize",
  voiceTranscribe: "voice.transcribe",

  // Status page
  statusPageSnapshot: "statusPage.snapshot",
  statusPageRefresh: "statusPage.refresh",

  // Telegram channel
  telegramChannelStatus: "telegramChannel.status",
  telegramChannelConfigure: "telegramChannel.configure",
  telegramChannelUnpair: "telegramChannel.unpair",
  telegramChannelRemove: "telegramChannel.remove",
  googleAccountStatus: "googleAccount.status",
  googleAccountConfigureClient: "googleAccount.configureClient",
  googleAccountStartSignIn: "googleAccount.startSignIn",
  googleAccountCompleteSignIn: "googleAccount.completeSignIn",
  googleAccountSetProjectAccess: "googleAccount.setProjectAccess",
  googleAccountDisconnect: "googleAccount.disconnect",
  googleAccountRemove: "googleAccount.remove",
  googleAccountSetLabel: "googleAccount.setLabel",
  googleAccountDrivePicker: "googleAccount.drivePicker",

  // Scheduled tasks
  scheduledTasksList: "scheduledTasks.list",
  scheduledTasksSubscribe: "scheduledTasks.subscribe",
  scheduledTasksUpsert: "scheduledTasks.upsert",
  scheduledTasksSetEnabled: "scheduledTasks.setEnabled",
  scheduledTasksDelete: "scheduledTasks.delete",
  scheduledTasksRunNow: "scheduledTasks.runNow",
  scheduledTasksRotateWebhookToken: "scheduledTasks.rotateWebhookToken",
  secretsAnswerRequest: "secrets.answerRequest",
  accessAnswerRequest: "access.answerRequest",
  accessListGrants: "access.listGrants",
  accessRevokeGrant: "access.revokeGrant",
  personalDataStatus: "personalData.status",
  personalDataSetAccess: "personalData.setAccess",
  serverCleanOldAppVersions: "server.cleanOldAppVersions",
  serverGetStorageCleanupPlan: "server.getStorageCleanupPlan",
  serverRunStorageCleanup: "server.runStorageCleanup",
  serverGetStorageReclaim: "server.getStorageReclaim",
  serverRunStorageReclaim: "server.runStorageReclaim",
  scheduledTasksListWebhookDeliveries: "scheduledTasks.listWebhookDeliveries",
  scheduledTasksGetWebhookDelivery: "scheduledTasks.getWebhookDelivery",

  // Cloud environment methods
  cloudGetRelayClientStatus: "cloud.getRelayClientStatus",
  cloudInstallRelayClient: "cloud.installRelayClient",

  // Pull request methods
  pullRequestsList: "pullRequests.list",
  pullRequestsListStats: "pullRequests.listStats",
  pullRequestsSummary: "pullRequests.summary",
  pullRequestsRouting: "pullRequests.routing",
  pullRequestsRoutingIdentity: "pullRequests.routingIdentity",
  pullRequestsStack: "pullRequests.stack",
  pullRequestsLinkedThreads: "pullRequests.linkedThreads",
  pullRequestsDetail: "pullRequests.detail",
  pullRequestsPreview: "pullRequests.preview",
  pullRequestsChecks: "pullRequests.checks",
  pullRequestsCheckFailureLog: "pullRequests.checkFailureLog",
  pullRequestsActivity: "pullRequests.activity",
  pullRequestsThreadComments: "pullRequests.threadComments",
  pullRequestsDiffFileContents: "pullRequests.diffFileContents",
  pullRequestsFilesViewed: "pullRequests.filesViewed",
  pullRequestsSetFilesViewed: "pullRequests.setFilesViewed",
  pullRequestsRunAction: "pullRequests.runAction",
  pullRequestsUpdate: "pullRequests.update",
  pullRequestsComment: "pullRequests.comment",
  pullRequestsUpdateComment: "pullRequests.updateComment",
  pullRequestsSubmitReview: "pullRequests.submitReview",
  pullRequestsReplyToThread: "pullRequests.replyToThread",
  pullRequestsSetThreadResolution: "pullRequests.setThreadResolution",
  pullRequestsSetReaction: "pullRequests.setReaction",
  pullRequestsInvalidate: "pullRequests.invalidate",
  pullRequestsSubscribeRefreshes: "pullRequests.subscribeRefreshes",
  pullRequestsReviewerCandidates: "pullRequests.reviewerCandidates",
  pullRequestsRequestReviewers: "pullRequests.requestReviewers",
  pullRequestsLabelCandidates: "pullRequests.labelCandidates",
  pullRequestsSetLabels: "pullRequests.setLabels",

  // Source control methods
  sourceControlLookupRepository: "sourceControl.lookupRepository",
  sourceControlCloneRepository: "sourceControl.cloneRepository",
  sourceControlCheckRemoteAccess: "sourceControl.checkRemoteAccess",
  sourceControlInspectDestination: "sourceControl.inspectDestination",
  sourceControlPublishRepository: "sourceControl.publishRepository",
  projectCloneStart: "projectClone.start",
  projectCloneCancel: "projectClone.cancel",
  projectCloneRetry: "projectClone.retry",
  subscribeProjectClones: "subscribeProjectClones",

  // Streaming subscriptions
  subscribeVcsStatus: "subscribeVcsStatus",
  subscribeWorktreeSetup: "subscribeWorktreeSetup",
  worktreeSetupCancel: "worktreeSetup.cancel",
  subscribeTerminalEvents: "subscribeTerminalEvents",
  subscribeTerminalMetadata: "subscribeTerminalMetadata",
  subscribePreviewEvents: "subscribePreviewEvents",
  subscribeDiscoveredLocalServers: "subscribeDiscoveredLocalServers",
  subscribeDeviceState: "subscribeDeviceState",
  subscribeServerConfig: "subscribeServerConfig",
  subscribeServerLifecycle: "subscribeServerLifecycle",
  subscribeAuthAccess: "subscribeAuthAccess",
  subscribeBackgroundPolicy: "subscribeBackgroundPolicy",
  subscribeResourceTelemetry: "subscribeResourceTelemetry",
} as const;

const WsServerUpsertKeybindingRpc = Rpc.make(WS_METHODS.serverUpsertKeybinding, {
  payload: ServerUpsertKeybindingInput,
  success: ServerUpsertKeybindingResult,
  error: Schema.Union([KeybindingsConfigError, EnvironmentAuthorizationError]),
});

const WsServerRemoveKeybindingRpc = Rpc.make(WS_METHODS.serverRemoveKeybinding, {
  payload: ServerRemoveKeybindingInput,
  success: ServerRemoveKeybindingResult,
  error: Schema.Union([KeybindingsConfigError, EnvironmentAuthorizationError]),
});

const WsServerProbeRpc = Rpc.make(WS_METHODS.serverProbe, {
  payload: Schema.Struct({}),
  success: Schema.Struct({}),
  error: EnvironmentAuthorizationError,
});

const WsServerGetConfigRpc = Rpc.make(WS_METHODS.serverGetConfig, {
  payload: Schema.Struct({}),
  success: ServerConfig,
  error: Schema.Union([KeybindingsConfigError, ServerSettingsError, EnvironmentAuthorizationError]),
});

const WsServerRefreshProvidersRpc = Rpc.make(WS_METHODS.serverRefreshProviders, {
  payload: Schema.Struct({
    /**
     * When supplied, only refresh this specific provider instance. When
     * omitted, refresh all configured instances — the legacy `refresh()`
     * behaviour retained for transports that still dispatch untargeted
     * refreshes.
     */
    instanceId: Schema.optional(ProviderInstanceId),
    cwd: Schema.optional(TrimmedNonEmptyString),
    /** A person asked: read past the cached account and status probes (of
     * `instanceId`, or of every instance when it is omitted), so a sign-in to
     * another account in a terminal shows. With `instanceId` and `cwd`, also
     * rescan the workspace's skills and slash commands even when a snapshot
     * for that cwd already exists. */
    fresh: Schema.optional(Schema.Boolean),
    /** Explicit user request: bypass Studio-owned caches and rediscover models.
     * Background status refreshes must not open agent sessions. */
    refreshModels: Schema.optional(Schema.Boolean),
    /** Find installed agents instead of refreshing: answers at once with what
     * the search has so far, and starts one when the last is stale. With
     * `fresh`, always starts one. A server that predates this refreshes as
     * usual and sends no `agentSearch`. */
    discover: Schema.optional(Schema.Boolean),
  }),
  success: ServerProviderUpdatedPayload,
  error: Schema.Union([EnvironmentAuthorizationError, ProviderSetupError]),
});

const WsServerUpdateProviderRpc = Rpc.make(WS_METHODS.serverUpdateProvider, {
  payload: ServerProviderUpdateInput,
  success: ServerProviderUpdatedPayload,
  error: Schema.Union([ServerProviderUpdateError, EnvironmentAuthorizationError]),
});

const ProviderSetupRpcError = Schema.Union([ProviderSetupError, EnvironmentAuthorizationError]);

const WsProviderConsumeResetCreditRpc = Rpc.make(WS_METHODS.providerConsumeResetCredit, {
  payload: ProviderConsumeResetCreditInput,
  success: ProviderConsumeResetCreditResult,
  error: Schema.Union([ProviderSetupError, UsageLimitSourceError, EnvironmentAuthorizationError]),
});

const WsProviderAuthStartRpc = Rpc.make(WS_METHODS.providerAuthStart, {
  payload: ProviderAuthStartInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsProviderAuthRespondRpc = Rpc.make(WS_METHODS.providerAuthRespond, {
  payload: ProviderAuthRespondInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsProviderAuthCompleteRpc = Rpc.make(WS_METHODS.providerAuthComplete, {
  payload: ProviderAuthCompleteInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsChatGptReconnectProfileRpc = Rpc.make(WS_METHODS.chatGptReconnectProfile, {
  payload: ChatGptReconnectProfileInput,
  success: Schema.NullOr(ChatGptReconnectProfile),
  error: ProviderSetupRpcError,
});
const WsChatGptImportProfileRpc = Rpc.make(WS_METHODS.chatGptImportProfile, {
  payload: ChatGptImportProfileInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});
const WsChatGptHandoffSubscribeRpc = Rpc.make(WS_METHODS.chatGptHandoffSubscribe, {
  payload: ChatGptHandoffInput,
  success: ChatGptHandoffState,
  error: ProviderSetupRpcError,
  stream: true,
});
const WsCodexAuthCallbackSubscribeRpc = Rpc.make(WS_METHODS.codexAuthCallbackSubscribe, {
  payload: CodexAuthCallbackInput,
  success: CodexAuthCallbackState,
  error: ProviderSetupRpcError,
  stream: true,
});

const WsProviderAuthCancelRpc = Rpc.make(WS_METHODS.providerAuthCancel, {
  payload: ProviderAuthCancelInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsProviderAuthLogoutRpc = Rpc.make(WS_METHODS.providerAuthLogout, {
  payload: ProviderAuthLogoutInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
});

const WsProviderAuthSubscribeRpc = Rpc.make(WS_METHODS.providerAuthSubscribe, {
  payload: ProviderSetupInput,
  success: ProviderAuthState,
  error: ProviderSetupRpcError,
  stream: true,
});

const WsProviderInstallStartRpc = Rpc.make(WS_METHODS.providerInstallStart, {
  payload: ProviderSetupInput,
  success: ProviderInstallState,
  error: ProviderSetupRpcError,
});

const WsProviderInstallCancelRpc = Rpc.make(WS_METHODS.providerInstallCancel, {
  payload: ProviderInstallCancelInput,
  success: ProviderInstallState,
  error: ProviderSetupRpcError,
});

const WsProviderInstallSubscribeRpc = Rpc.make(WS_METHODS.providerInstallSubscribe, {
  payload: ProviderSetupInput,
  success: ProviderInstallState,
  error: ProviderSetupRpcError,
  stream: true,
});

const WsProviderInstallRemoveRpc = Rpc.make(WS_METHODS.providerInstallRemove, {
  payload: ProviderSetupInput,
  success: ProviderInstallState,
  error: ProviderSetupRpcError,
});

const WsServerGetSettingsRpc = Rpc.make(WS_METHODS.serverGetSettings, {
  payload: Schema.Struct({}),
  success: ServerSettings,
  error: Schema.Union([ServerSettingsError, EnvironmentAuthorizationError]),
});

const WsServerUpdateSettingsRpc = Rpc.make(WS_METHODS.serverUpdateSettings, {
  payload: Schema.Struct({
    patch: ServerSettingsPatch,
    providerInstanceMutation: Schema.optionalKey(ProviderInstanceMutation),
  }),
  success: ServerSettings,
  error: Schema.Union([ServerSettingsError, EnvironmentAuthorizationError]),
});

const WsServerDiscoverSourceControlRpc = Rpc.make(WS_METHODS.serverDiscoverSourceControl, {
  payload: Schema.Struct({}),
  success: SourceControlDiscoveryResult,
  error: EnvironmentAuthorizationError,
});

/** One project's or thread's combined Team rules. An older server has no such method. */
const WsServerTeamRulesForFolderRpc = Rpc.make(WS_METHODS.serverTeamRulesForFolder, {
  payload: Schema.Struct({
    projectId: ProjectId,
    threadId: Schema.optionalKey(ThreadId),
  }),
  success: Schema.Struct({ teamRules: Schema.optionalKey(TeamRulesSummary) }),
  error: EnvironmentAuthorizationError,
});

const WsServerDetectLocalUsageHubsRpc = Rpc.make(WS_METHODS.serverDetectLocalUsageHubs, {
  payload: Schema.Struct({}),
  success: LocalUsageHubsResult,
  error: EnvironmentAuthorizationError,
});

const WsServerAdoptLocalUsageHubRpc = Rpc.make(WS_METHODS.serverAdoptLocalUsageHub, {
  payload: LocalUsageHubAdoptInput,
  success: LocalUsageHubsResult,
  error: Schema.Union([UsageLimitSourceError, EnvironmentAuthorizationError]),
});

const WsServerSearchAcpRegistryRpc = Rpc.make(WS_METHODS.serverSearchAcpRegistry, {
  payload: AcpRegistrySearchInput,
  success: AcpRegistrySearchResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

/** Never fails: a refused key or an unreachable vendor comes back as a bundled list. */
const WsServerListOpenModelsRpc = Rpc.make(WS_METHODS.serverListOpenModels, {
  payload: OpenModelListInput,
  success: OpenModelListResult,
  error: EnvironmentAuthorizationError,
});

const WsServerPrepareAcpRegistryAgentRpc = Rpc.make(WS_METHODS.serverPrepareAcpRegistryAgent, {
  payload: AcpRegistryPrepareInput,
  success: AcpRegistryPrepareResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerUninstallAcpRegistryManagedBinaryRpc = Rpc.make(
  WS_METHODS.serverUninstallAcpRegistryManagedBinary,
  {
    payload: AcpRegistryManagedBinaryUninstallInput,
    success: AcpRegistryManagedBinaryUninstallResult,
    error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
  },
);

const WsServerAcceptAcpRegistryUrlAuthRpc = Rpc.make(WS_METHODS.serverAcceptAcpRegistryUrlAuth, {
  payload: AcpRegistryAcceptUrlAuthInput,
  success: AcpRegistryAcceptUrlAuthResult,
  error: EnvironmentAuthorizationError,
});

const WsServerListAcpRegistrySessionsRpc = Rpc.make(WS_METHODS.serverListAcpRegistrySessions, {
  payload: AcpRegistryListSessionsInput,
  success: AcpRegistryListSessionsResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerImportAcpRegistrySessionRpc = Rpc.make(WS_METHODS.serverImportAcpRegistrySession, {
  payload: AcpRegistryImportSessionInput,
  success: AcpRegistryImportSessionResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerDeleteAcpRegistrySessionRpc = Rpc.make(WS_METHODS.serverDeleteAcpRegistrySession, {
  payload: AcpRegistryDeleteSessionInput,
  success: AcpRegistryDeleteSessionResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerListAcpRegistryProvidersRpc = Rpc.make(WS_METHODS.serverListAcpRegistryProviders, {
  payload: AcpRegistryListProvidersInput,
  success: AcpRegistryListProvidersResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerSetAcpRegistryProviderRpc = Rpc.make(WS_METHODS.serverSetAcpRegistryProvider, {
  payload: AcpRegistrySetProviderInput,
  success: AcpRegistrySetProviderResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsServerDisableAcpRegistryProviderRpc = Rpc.make(
  WS_METHODS.serverDisableAcpRegistryProvider,
  {
    payload: AcpRegistryDisableProviderInput,
    success: AcpRegistryDisableProviderResult,
    error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
  },
);

const WsServerLogoutAcpRegistryRpc = Rpc.make(WS_METHODS.serverLogoutAcpRegistry, {
  payload: AcpRegistryLogoutInput,
  success: AcpRegistryLogoutResult,
  error: Schema.Union([AcpRegistryOperationError, EnvironmentAuthorizationError]),
});

const WsModsListRpc = Rpc.make(WS_METHODS.modsList, {
  payload: Schema.Struct({}),
  success: ModsListResult,
  error: Schema.Union([ModsError, EnvironmentAuthorizationError]),
});

const WsModsSpecweaveRpc = Rpc.make(WS_METHODS.modsSpecweave, {
  payload: Schema.Struct({}),
  success: ModSpecweaveResult,
  error: Schema.Union([ModsError, EnvironmentAuthorizationError]),
});

const WsModsApproveRpc = Rpc.make(WS_METHODS.modsApprove, {
  payload: ModsApproveInput,
  success: ModsListResult,
  error: Schema.Union([ModsError, EnvironmentAuthorizationError]),
});

const WsModsDisableRpc = Rpc.make(WS_METHODS.modsDisable, {
  payload: ModsDisableInput,
  success: ModsListResult,
  error: Schema.Union([ModsError, EnvironmentAuthorizationError]),
});

const WsComposerDraftsGetRpc = Rpc.make(WS_METHODS.composerDraftsGet, {
  payload: ComposerDraftGetInput,
  success: ComposerDraftGetResult,
  error: Schema.Union([ComposerDraftError, EnvironmentAuthorizationError]),
});

const WsComposerDraftsPutRpc = Rpc.make(WS_METHODS.composerDraftsPut, {
  payload: ComposerDraftPutInput,
  success: ComposerDraftPutResult,
  error: Schema.Union([ComposerDraftError, EnvironmentAuthorizationError]),
});

const WsComposerDraftsDeleteRpc = Rpc.make(WS_METHODS.composerDraftsDelete, {
  payload: ComposerDraftKeyInput,
  success: Schema.Struct({}),
  error: Schema.Union([ComposerDraftError, EnvironmentAuthorizationError]),
});

const WsVoiceSynthesizeRpc = Rpc.make(WS_METHODS.voiceSynthesize, {
  payload: VoiceSpeechInput,
  success: VoiceSpeechResult,
  error: Schema.Union([VoiceSpeechError, EnvironmentAuthorizationError]),
});

const WsVoiceTranscribeRpc = Rpc.make(WS_METHODS.voiceTranscribe, {
  payload: VoiceTranscribeInput,
  success: VoiceTranscribeResult,
  error: Schema.Union([VoiceTranscribeError, EnvironmentAuthorizationError]),
});

const WsStatusPageSnapshotRpc = Rpc.make(WS_METHODS.statusPageSnapshot, {
  payload: Schema.Struct({}),
  success: StatusSnapshot,
  error: Schema.Union([StatusPageError, EnvironmentAuthorizationError]),
});

const WsStatusPageRefreshRpc = Rpc.make(WS_METHODS.statusPageRefresh, {
  payload: Schema.Struct({}),
  success: StatusSnapshot,
  error: Schema.Union([StatusPageError, EnvironmentAuthorizationError]),
});

const WsTelegramChannelStatusRpc = Rpc.make(WS_METHODS.telegramChannelStatus, {
  payload: Schema.Struct({}),
  success: TelegramChannelStatus,
  error: Schema.Union([TelegramChannelError, EnvironmentAuthorizationError]),
});

const WsTelegramChannelConfigureRpc = Rpc.make(WS_METHODS.telegramChannelConfigure, {
  payload: TelegramChannelConfigureInput,
  success: TelegramChannelStatus,
  error: Schema.Union([TelegramChannelError, EnvironmentAuthorizationError]),
});

const WsTelegramChannelUnpairRpc = Rpc.make(WS_METHODS.telegramChannelUnpair, {
  payload: Schema.Struct({}),
  success: TelegramChannelStatus,
  error: Schema.Union([TelegramChannelError, EnvironmentAuthorizationError]),
});

const WsTelegramChannelRemoveRpc = Rpc.make(WS_METHODS.telegramChannelRemove, {
  payload: Schema.Struct({}),
  success: TelegramChannelStatus,
  error: Schema.Union([TelegramChannelError, EnvironmentAuthorizationError]),
});

const WsGoogleAccountStatusRpc = Rpc.make(WS_METHODS.googleAccountStatus, {
  payload: Schema.Struct({}),
  success: GoogleAccountStatus,
  error: Schema.Union([GoogleAccountError, EnvironmentAuthorizationError]),
});

const WsGoogleAccountConfigureClientRpc = Rpc.make(WS_METHODS.googleAccountConfigureClient, {
  payload: GoogleAccountConfigureClientInput,
  success: GoogleAccountStatus,
  error: Schema.Union([GoogleAccountError, EnvironmentAuthorizationError]),
});

const WsGoogleAccountStartSignInRpc = Rpc.make(WS_METHODS.googleAccountStartSignIn, {
  payload: GoogleAccountStartSignInInput,
  success: GoogleAccountStatus,
  error: Schema.Union([GoogleAccountError, EnvironmentAuthorizationError]),
});

const WsGoogleAccountCompleteSignInRpc = Rpc.make(WS_METHODS.googleAccountCompleteSignIn, {
  payload: GoogleAccountCompleteSignInInput,
  success: GoogleAccountStatus,
  error: Schema.Union([GoogleAccountError, EnvironmentAuthorizationError]),
});

const WsGoogleAccountSetProjectAccessRpc = Rpc.make(WS_METHODS.googleAccountSetProjectAccess, {
  payload: GoogleAccountSetProjectAccessInput,
  success: GoogleAccountStatus,
  error: Schema.Union([GoogleAccountError, EnvironmentAuthorizationError]),
});

const WsGoogleAccountDisconnectRpc = Rpc.make(WS_METHODS.googleAccountDisconnect, {
  payload: GoogleAccountDisconnectInput,
  success: GoogleAccountStatus,
  error: Schema.Union([GoogleAccountError, EnvironmentAuthorizationError]),
});

const WsGoogleAccountRemoveRpc = Rpc.make(WS_METHODS.googleAccountRemove, {
  payload: Schema.Struct({}),
  success: GoogleAccountStatus,
  error: Schema.Union([GoogleAccountError, EnvironmentAuthorizationError]),
});

const WsGoogleAccountSetLabelRpc = Rpc.make(WS_METHODS.googleAccountSetLabel, {
  payload: GoogleAccountSetLabelInput,
  success: GoogleAccountStatus,
  error: Schema.Union([GoogleAccountError, EnvironmentAuthorizationError]),
});

const WsGoogleAccountDrivePickerRpc = Rpc.make(WS_METHODS.googleAccountDrivePicker, {
  payload: GoogleAccountDrivePickerInput,
  success: GoogleAccountDrivePickerResult,
  error: Schema.Union([GoogleAccountError, EnvironmentAuthorizationError]),
});

const WsServerGetTraceDiagnosticsRpc = Rpc.make(WS_METHODS.serverGetTraceDiagnostics, {
  payload: Schema.Struct({}),
  success: ServerTraceDiagnosticsResult,
  error: EnvironmentAuthorizationError,
});

const WsServerGetProcessDiagnosticsRpc = Rpc.make(WS_METHODS.serverGetProcessDiagnostics, {
  payload: Schema.Struct({}),
  success: ServerProcessDiagnosticsResult,
  error: EnvironmentAuthorizationError,
});

const WsServerGetHostResourcesRpc = Rpc.make(WS_METHODS.serverGetHostResources, {
  payload: Schema.Struct({}),
  success: HostResourcesSnapshot,
  error: EnvironmentAuthorizationError,
});

const WsServerGetProcessResourceHistoryRpc = Rpc.make(WS_METHODS.serverGetProcessResourceHistory, {
  payload: ServerProcessResourceHistoryInput,
  success: ServerProcessResourceHistoryResult,
  error: EnvironmentAuthorizationError,
});

const WsServerGetResourceTelemetryHistoryRpc = Rpc.make(
  WS_METHODS.serverGetResourceTelemetryHistory,
  {
    payload: ResourceTelemetryHistoryInput,
    success: ResourceTelemetryHistory,
    error: EnvironmentAuthorizationError,
  },
);

const WsServerRetryResourceTelemetryRpc = Rpc.make(WS_METHODS.serverRetryResourceTelemetry, {
  payload: Schema.Struct({}),
  success: ResourceTelemetryRetryResult,
  error: EnvironmentAuthorizationError,
});

const WsServerGetUsageSummaryRpc = Rpc.make(WS_METHODS.serverGetUsageSummary, {
  payload: UsageSummaryInput,
  success: UsageSummary,
  error: Schema.Union([EnvironmentAuthorizationError, UsageReadError]),
});

/**
 * Refetches the model rate table ahead of its daily TTL, so a model released
 * since the last fetch gets priced. The next usage summary uses the new table.
 */
const WsServerRefreshUsageRatesRpc = Rpc.make(WS_METHODS.serverRefreshUsageRates, {
  payload: Schema.Struct({}),
  success: UsagePricing,
  error: EnvironmentAuthorizationError,
});

const WsServerSignalProcessRpc = Rpc.make(WS_METHODS.serverSignalProcess, {
  payload: ServerSignalProcessInput,
  success: ServerSignalProcessResult,
  error: EnvironmentAuthorizationError,
});

/** Whole-machine CPU and memory by owner; "summary" stays cheap, "full" only while a leaderboard is open. */
const WsServerSubscribeMachineResourcesRpc = Rpc.make(WS_METHODS.serverSubscribeMachineResources, {
  payload: MachineResourcesSubscribeInput,
  success: MachineResourcesFrame,
  error: EnvironmentAuthorizationError,
  stream: true,
});

/** Owner-level actions on work Persi started (close or pause a preview, stop a thread, close a terminal). */
const WsServerRunMachineResourceActionRpc = Rpc.make(WS_METHODS.serverRunMachineResourceAction, {
  payload: MachineResourceActionInput,
  success: MachineResourceActionResult,
  error: EnvironmentAuthorizationError,
});

const WsCloudGetRelayClientStatusRpc = Rpc.make(WS_METHODS.cloudGetRelayClientStatus, {
  payload: Schema.Struct({}),
  success: RelayClientStatusSchema,
  error: EnvironmentAuthorizationError,
});

const WsCloudInstallRelayClientRpc = Rpc.make(WS_METHODS.cloudInstallRelayClient, {
  payload: Schema.Struct({}),
  success: RelayClientInstallProgressEventSchema,
  error: Schema.Union([RelayClientInstallFailedError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsServerReportClientActivityRpc = Rpc.make(WS_METHODS.serverReportClientActivity, {
  payload: ClientActivityReportInput,
  error: EnvironmentAuthorizationError,
});

const WsServerReportHostPowerStateRpc = Rpc.make(WS_METHODS.serverReportHostPowerState, {
  payload: HostPowerSnapshot,
  error: EnvironmentAuthorizationError,
});

const WsServerGetBackgroundPolicyRpc = Rpc.make(WS_METHODS.serverGetBackgroundPolicy, {
  payload: Schema.Struct({}),
  success: BackgroundPolicySnapshot,
  error: EnvironmentAuthorizationError,
});

const PullRequestRpcError = Schema.Union([
  PullRequestUnavailableError,
  PullRequestOperationError,
  EnvironmentAuthorizationError,
]);

const WsPullRequestsListRpc = Rpc.make(WS_METHODS.pullRequestsList, {
  payload: PullRequestListInput,
  success: PullRequestListResult,
  error: PullRequestRpcError,
});

/**
 * The line counts for rows already on the page. Its own call because on GitHub the pair costs
 * 40-60% of the listing read that answers everything else on the row, so the rows arrive first
 * and their stats a moment later.
 */
const WsPullRequestsListStatsRpc = Rpc.make(WS_METHODS.pullRequestsListStats, {
  payload: PullRequestListStatsInput,
  success: PullRequestListStatsResult,
  error: PullRequestRpcError,
});

const WsPullRequestsRoutingRpc = Rpc.make(WS_METHODS.pullRequestsRouting, {
  payload: PullRequestRef,
  success: PullRequestRoutingResult,
  error: PullRequestRpcError,
});

const WsPullRequestsRoutingIdentityRpc = Rpc.make(WS_METHODS.pullRequestsRoutingIdentity, {
  payload: PullRequestRoutingIdentityInput,
  success: PullRequestRoutingIdentityResult,
  error: PullRequestRpcError,
});

const WsPullRequestsSummaryRpc = Rpc.make(WS_METHODS.pullRequestsSummary, {
  payload: PullRequestRef,
  success: PullRequestSummary,
  error: PullRequestRpcError,
});

const WsPullRequestsStackRpc = Rpc.make(WS_METHODS.pullRequestsStack, {
  payload: PullRequestRef,
  success: Schema.NullOr(PullRequestStack),
  error: PullRequestRpcError,
});

const WsPullRequestsLinkedThreadsRpc = Rpc.make(WS_METHODS.pullRequestsLinkedThreads, {
  payload: PullRequestRef,
  success: PullRequestLinkedThreadsResult,
  error: PullRequestRpcError,
});

const WsPullRequestsDetailRpc = Rpc.make(WS_METHODS.pullRequestsDetail, {
  payload: PullRequestRef,
  success: PullRequestDetail,
  error: PullRequestRpcError,
});

const WsPullRequestsPreviewRpc = Rpc.make(WS_METHODS.pullRequestsPreview, {
  payload: PullRequestRef,
  success: PullRequestPreview,
  error: PullRequestRpcError,
});

const WsPullRequestsChecksRpc = Rpc.make(WS_METHODS.pullRequestsChecks, {
  payload: PullRequestRef,
  success: Schema.NullOr(PullRequestChecks),
  error: PullRequestRpcError,
});

const WsPullRequestsCheckFailureLogRpc = Rpc.make(WS_METHODS.pullRequestsCheckFailureLog, {
  payload: PullRequestCheckFailureLogInput,
  success: PullRequestCheckFailureLogResult,
  error: PullRequestRpcError,
});

const WsPullRequestsActivityRpc = Rpc.make(WS_METHODS.pullRequestsActivity, {
  payload: PullRequestRef,
  success: PullRequestActivity,
  error: PullRequestRpcError,
});

const WsPullRequestsThreadCommentsRpc = Rpc.make(WS_METHODS.pullRequestsThreadComments, {
  payload: PullRequestThreadCommentsInput,
  success: PullRequestThreadCommentsResult,
  error: PullRequestRpcError,
});

const WsPullRequestsDiffFileContentsRpc = Rpc.make(WS_METHODS.pullRequestsDiffFileContents, {
  payload: PullRequestDiffFileContentsInput,
  success: PullRequestDiffFileContentsResult,
  error: PullRequestRpcError,
});

const WsPullRequestsFilesViewedRpc = Rpc.make(WS_METHODS.pullRequestsFilesViewed, {
  payload: PullRequestRef,
  success: PullRequestFilesViewedResult,
  error: PullRequestRpcError,
});

const WsPullRequestsSetFilesViewedRpc = Rpc.make(WS_METHODS.pullRequestsSetFilesViewed, {
  payload: PullRequestSetFilesViewedInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsRunActionRpc = Rpc.make(WS_METHODS.pullRequestsRunAction, {
  payload: PullRequestActionInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsUpdateRpc = Rpc.make(WS_METHODS.pullRequestsUpdate, {
  payload: PullRequestUpdateInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsCommentRpc = Rpc.make(WS_METHODS.pullRequestsComment, {
  payload: PullRequestCommentInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsUpdateCommentRpc = Rpc.make(WS_METHODS.pullRequestsUpdateComment, {
  payload: PullRequestCommentUpdateInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsSubmitReviewRpc = Rpc.make(WS_METHODS.pullRequestsSubmitReview, {
  payload: PullRequestSubmitReviewInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsReplyToThreadRpc = Rpc.make(WS_METHODS.pullRequestsReplyToThread, {
  payload: PullRequestThreadReplyInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsSetThreadResolutionRpc = Rpc.make(WS_METHODS.pullRequestsSetThreadResolution, {
  payload: PullRequestThreadResolutionInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsSetReactionRpc = Rpc.make(WS_METHODS.pullRequestsSetReaction, {
  payload: PullRequestReactionInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsInvalidateRpc = Rpc.make(WS_METHODS.pullRequestsInvalidate, {
  payload: PullRequestInvalidateInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsPullRequestsSubscribeRefreshesRpc = Rpc.make(WS_METHODS.pullRequestsSubscribeRefreshes, {
  payload: Schema.Struct({}),
  success: NonNegativeInt,
  error: EnvironmentAuthorizationError,
  stream: true,
});

/**
 * Read on its own rather than as part of the detail: the people who may be asked are only wanted
 * once somebody opens the menu, and reading them with every change request would spend a request
 * per host on a list nobody looked at.
 */
const WsPullRequestsReviewerCandidatesRpc = Rpc.make(WS_METHODS.pullRequestsReviewerCandidates, {
  payload: PullRequestRef,
  success: PullRequestReviewerCandidateList,
  error: PullRequestRpcError,
});

const WsPullRequestsRequestReviewersRpc = Rpc.make(WS_METHODS.pullRequestsRequestReviewers, {
  payload: PullRequestReviewerRequestInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

/** Read when the label menu opens, for the same reason the reviewer candidates are. */
const WsPullRequestsLabelCandidatesRpc = Rpc.make(WS_METHODS.pullRequestsLabelCandidates, {
  payload: PullRequestRef,
  success: PullRequestLabelCandidateList,
  error: PullRequestRpcError,
});

const WsPullRequestsSetLabelsRpc = Rpc.make(WS_METHODS.pullRequestsSetLabels, {
  payload: PullRequestLabelChangeInput,
  success: Schema.Void,
  error: PullRequestRpcError,
});

const WsSourceControlLookupRepositoryRpc = Rpc.make(WS_METHODS.sourceControlLookupRepository, {
  payload: SourceControlRepositoryLookupInput,
  success: SourceControlRepositoryInfo,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

const WsSourceControlCloneRepositoryRpc = Rpc.make(WS_METHODS.sourceControlCloneRepository, {
  payload: SourceControlCloneRepositoryInput,
  success: SourceControlCloneRepositoryResult,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

const WsSourceControlCheckRemoteAccessRpc = Rpc.make(WS_METHODS.sourceControlCheckRemoteAccess, {
  payload: SourceControlRemoteAccessInput,
  success: SourceControlRemoteAccessResult,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

const WsSourceControlInspectDestinationRpc = Rpc.make(WS_METHODS.sourceControlInspectDestination, {
  payload: SourceControlInspectDestinationInput,
  success: SourceControlInspectDestinationResult,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

// Clone-backed project creation. `start` returns once the project exists and
// the clone is running; progress arrives on the subscription.
const WsProjectCloneStartRpc = Rpc.make(WS_METHODS.projectCloneStart, {
  payload: ProjectCloneStartInput,
  success: ProjectCloneStartResult,
  error: Schema.Union([
    SourceControlRepositoryError,
    OrchestrationDispatchCommandError,
    EnvironmentAuthorizationError,
  ]),
});

const WsProjectCloneCancelRpc = Rpc.make(WS_METHODS.projectCloneCancel, {
  payload: ProjectCloneActionInput,
  success: ProjectCloneActionResult,
  error: EnvironmentAuthorizationError,
});

const WsProjectCloneRetryRpc = Rpc.make(WS_METHODS.projectCloneRetry, {
  payload: ProjectCloneActionInput,
  success: ProjectCloneActionResult,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

const WsSubscribeProjectClonesRpc = Rpc.make(WS_METHODS.subscribeProjectClones, {
  payload: ProjectCloneSubscribeInput,
  success: ProjectCloneListEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsSourceControlPublishRepositoryRpc = Rpc.make(WS_METHODS.sourceControlPublishRepository, {
  payload: SourceControlPublishRepositoryInput,
  success: SourceControlPublishRepositoryResult,
  error: Schema.Union([SourceControlRepositoryError, EnvironmentAuthorizationError]),
});

const WsProjectsSearchEntriesRpc = Rpc.make(WS_METHODS.projectsSearchEntries, {
  payload: ProjectSearchEntriesInput,
  success: ProjectSearchEntriesResult,
  error: Schema.Union([ProjectSearchEntriesError, EnvironmentAuthorizationError]),
});

const WsProjectsSearchContentsRpc = Rpc.make(WS_METHODS.projectsSearchContents, {
  payload: ProjectSearchContentsInput,
  success: ProjectSearchContentsResult,
  error: Schema.Union([ProjectSearchContentsError, EnvironmentAuthorizationError]),
});

const WsProjectsListEntriesRpc = Rpc.make(WS_METHODS.projectsListEntries, {
  payload: ProjectListEntriesInput,
  success: ProjectListEntriesResult,
  error: Schema.Union([ProjectListEntriesError, EnvironmentAuthorizationError]),
});

const WsProjectsReadFileRpc = Rpc.make(WS_METHODS.projectsReadFile, {
  payload: ProjectReadFileInput,
  success: ProjectReadFileResult,
  error: Schema.Union([ProjectReadFileError, EnvironmentAuthorizationError]),
});

const WsProjectsWriteFileRpc = Rpc.make(WS_METHODS.projectsWriteFile, {
  payload: ProjectWriteFileInput,
  success: ProjectWriteFileResult,
  error: Schema.Union([ProjectWriteFileError, EnvironmentAuthorizationError]),
});

const WsProjectsResolvePathRpc = Rpc.make(WS_METHODS.projectsResolvePath, {
  payload: ProjectResolvePathInput,
  success: ProjectResolvePathResult,
  error: Schema.Union([ProjectResolvePathError, EnvironmentAuthorizationError]),
});

const WsProjectsWatchFileRpc = Rpc.make(WS_METHODS.projectsWatchFile, {
  payload: ProjectWatchFileInput,
  success: ProjectFileChange,
  error: Schema.Union([ProjectWatchFileError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsProjectsReadLooseFileRpc = Rpc.make(WS_METHODS.projectsReadLooseFile, {
  payload: ProjectReadLooseFileInput,
  success: ProjectReadLooseFileResult,
  error: Schema.Union([ProjectLooseFileError, EnvironmentAuthorizationError]),
});

const WsProjectsWriteLooseFileRpc = Rpc.make(WS_METHODS.projectsWriteLooseFile, {
  payload: ProjectWriteLooseFileInput,
  success: ProjectWriteLooseFileResult,
  error: Schema.Union([ProjectLooseFileError, EnvironmentAuthorizationError]),
});

const WsProjectsMutateRpc = Rpc.make(WS_METHODS.projectsMutate, {
  payload: ProjectMutation,
  success: Project,
  error: Schema.Union([ProjectMutationError, EnvironmentAuthorizationError]),
});

// Finds or creates the Scratch project rooted at ServerConfig.scratchWorkspaceRoot.
const WsProjectsEnsureScratchRpc = Rpc.make(WS_METHODS.projectsEnsureScratch, {
  payload: Schema.Struct({}),
  success: ProjectEnsureScratchResult,
  error: Schema.Union([OrchestrationDispatchCommandError, EnvironmentAuthorizationError]),
});

// Makes a folder under ServerConfig.newProjectsRoot with a first commit, then the project.
const WsProjectsCreateNewRpc = Rpc.make(WS_METHODS.projectsCreateNew, {
  payload: ProjectCreateNewInput,
  success: ProjectCreateNewResult,
  error: Schema.Union([OrchestrationDispatchCommandError, EnvironmentAuthorizationError]),
});

const WsShellOpenInEditorRpc = Rpc.make(WS_METHODS.shellOpenInEditor, {
  payload: LaunchEditorInput,
  error: Schema.Union([ExternalLauncherError, EnvironmentAuthorizationError]),
});

const WsFilesystemBrowseRpc = Rpc.make(WS_METHODS.filesystemBrowse, {
  payload: FilesystemBrowseInput,
  success: FilesystemBrowseResult,
  error: Schema.Union([FilesystemBrowseError, EnvironmentAuthorizationError]),
});

const WsFilesystemCreateDirectoryRpc = Rpc.make(WS_METHODS.filesystemCreateDirectory, {
  payload: FilesystemCreateDirectoryInput,
  success: FilesystemCreateDirectoryResult,
  error: Schema.Union([FilesystemCreateDirectoryError, EnvironmentAuthorizationError]),
});

const WsAgentSessionsScanRpc = Rpc.make(WS_METHODS.agentSessionsScan, {
  payload: AgentSessionScanInput,
  success: AgentSessionScanResult,
  error: Schema.Union([AgentSessionScanError, EnvironmentAuthorizationError]),
});

const WsAgentSessionsImportRpc = Rpc.make(WS_METHODS.agentSessionsImport, {
  payload: AgentSessionImportInput,
  success: AgentSessionImportResult,
  error: Schema.Union([
    AgentSessionImportProjectChangedError,
    AgentSessionImportProjectNotFoundError,
    AgentSessionScanError,
    EnvironmentAuthorizationError,
  ]),
});

const WsAssetsCreateUrlRpc = Rpc.make(WS_METHODS.assetsCreateUrl, {
  payload: AssetCreateUrlInput,
  success: AssetCreateUrlResult,
  error: Schema.Union([AssetAccessError, EnvironmentAuthorizationError]),
});

const WsAssetsPersistChatAttachmentsRpc = Rpc.make(WS_METHODS.assetsPersistChatAttachments, {
  payload: PersistChatAttachmentsInput,
  success: PersistChatAttachmentsResult,
  error: Schema.Union([PersistChatAttachmentsError, EnvironmentAuthorizationError]),
});

const WsAttachmentsCreateUploadUrlRpc = Rpc.make(WS_METHODS.attachmentsCreateUploadUrl, {
  payload: AttachmentCreateUploadUrlInput,
  success: AttachmentCreateUploadUrlResult,
  error: Schema.Union([AttachmentUploadSigningKeyError, EnvironmentAuthorizationError]),
});

const WsAttachmentsDeleteRpc = Rpc.make(WS_METHODS.attachmentsDelete, {
  payload: AttachmentDeleteInput,
  error: EnvironmentAuthorizationError,
});

const WsProviderUploadFeedbackRpc = Rpc.make(WS_METHODS.providerUploadFeedback, {
  payload: ProviderUploadFeedbackInput,
  success: ProviderUploadFeedbackResult,
  error: Schema.Union([ProviderUploadFeedbackError, EnvironmentAuthorizationError]),
});

const WsSubscribeVcsStatusRpc = Rpc.make(WS_METHODS.subscribeVcsStatus, {
  payload: VcsStatusSubscriptionInput,
  success: VcsStatusStreamEvent,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsVcsPullRpc = Rpc.make(WS_METHODS.vcsPull, {
  payload: VcsPullInput,
  success: VcsPullResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsRefreshStatusRpc = Rpc.make(WS_METHODS.vcsRefreshStatus, {
  payload: VcsStatusInput,
  success: VcsStatusResult,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
});

const WsSubscribeWorktreeSetupRpc = Rpc.make(WS_METHODS.subscribeWorktreeSetup, {
  payload: WorktreeSetupSubscribeInput,
  success: WorktreeSetupStreamEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsWorktreeSetupCancelRpc = Rpc.make(WS_METHODS.worktreeSetupCancel, {
  payload: WorktreeSetupCancelInput,
  success: WorktreeSetupCancelResult,
  error: EnvironmentAuthorizationError,
});

const WsGitRunStackedActionRpc = Rpc.make(WS_METHODS.gitRunStackedAction, {
  payload: GitRunStackedActionInput,
  success: GitActionProgressEvent,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsGitResolvePullRequestRpc = Rpc.make(WS_METHODS.gitResolvePullRequest, {
  payload: GitPullRequestRefInput,
  success: GitResolvePullRequestResult,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
});

const WsGitPreparePullRequestThreadRpc = Rpc.make(WS_METHODS.gitPreparePullRequestThread, {
  payload: GitPreparePullRequestThreadInput,
  success: GitPreparePullRequestThreadResult,
  error: Schema.Union([GitManagerServiceError, EnvironmentAuthorizationError]),
});

const WsVcsListRefsRpc = Rpc.make(WS_METHODS.vcsListRefs, {
  payload: VcsListRefsInput,
  success: VcsListRefsResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsCreateWorktreeRpc = Rpc.make(WS_METHODS.vcsCreateWorktree, {
  payload: VcsCreateWorktreeInput,
  success: VcsCreateWorktreeResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsRemoveWorktreeRpc = Rpc.make(WS_METHODS.vcsRemoveWorktree, {
  payload: VcsRemoveWorktreeInput,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsRestoreThreadWorkspaceRpc = Rpc.make(WS_METHODS.vcsRestoreThreadWorkspace, {
  payload: VcsRestoreThreadWorkspaceInput,
  success: VcsRestoreThreadWorkspaceResult,
  error: EnvironmentAuthorizationError,
});

const WsVcsCreateRefRpc = Rpc.make(WS_METHODS.vcsCreateRef, {
  payload: VcsCreateRefInput,
  success: VcsCreateRefResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsSwitchRefRpc = Rpc.make(WS_METHODS.vcsSwitchRef, {
  payload: VcsSwitchRefInput,
  success: VcsSwitchRefResult,
  error: Schema.Union([GitCommandError, EnvironmentAuthorizationError]),
});

const WsVcsInitRpc = Rpc.make(WS_METHODS.vcsInit, {
  payload: VcsInitInput,
  error: Schema.Union([VcsError, EnvironmentAuthorizationError]),
});

/**
 * Ephemeral live diff preview for compact/mobile surfaces.
 * Not the persisted Studio Review model. Future review sessions should use
 * review.open* + review.getSnapshot.
 */
const WsReviewGetDiffPreviewRpc = Rpc.make(WS_METHODS.reviewGetDiffPreview, {
  payload: ReviewDiffPreviewInput,
  success: ReviewDiffPreviewResult,
  error: Schema.Union([ReviewDiffPreviewError, EnvironmentAuthorizationError]),
});

const WsReviewGetDiffFileContentsRpc = Rpc.make(WS_METHODS.reviewGetDiffFileContents, {
  payload: ReviewDiffFileContentsInput,
  success: ReviewDiffFileContentsResult,
  error: Schema.Union([ReviewDiffPreviewError, EnvironmentAuthorizationError]),
});

const WsTerminalRpcError = Schema.Union([TerminalError, EnvironmentAuthorizationError]);

const WsTerminalOpenRpc = Rpc.make(WS_METHODS.terminalOpen, {
  payload: TerminalOpenInput,
  success: TerminalSessionSnapshot,
  error: WsTerminalRpcError,
});

const WsTerminalAttachRpc = Rpc.make(WS_METHODS.terminalAttach, {
  payload: TerminalAttachInput,
  success: TerminalAttachStreamEvent,
  error: WsTerminalRpcError,
  stream: true,
});

const WsTerminalObserveRpc = Rpc.make(WS_METHODS.terminalObserve, {
  payload: TerminalObserveInput,
  success: TerminalAttachStreamEvent,
  error: WsTerminalRpcError,
  stream: true,
});

const WsTerminalWriteRpc = Rpc.make(WS_METHODS.terminalWrite, {
  payload: TerminalWriteInput,
  error: WsTerminalRpcError,
});

const WsTerminalResizeRpc = Rpc.make(WS_METHODS.terminalResize, {
  payload: TerminalResizeInput,
  error: WsTerminalRpcError,
});

const WsTerminalClearRpc = Rpc.make(WS_METHODS.terminalClear, {
  payload: TerminalClearInput,
  error: WsTerminalRpcError,
});

const WsTerminalRestartRpc = Rpc.make(WS_METHODS.terminalRestart, {
  payload: TerminalRestartInput,
  success: TerminalSessionSnapshot,
  error: WsTerminalRpcError,
});

const WsTerminalCloseRpc = Rpc.make(WS_METHODS.terminalClose, {
  payload: TerminalCloseInput,
  error: WsTerminalRpcError,
});

const WsTerminalCloseIdleRpc = Rpc.make(WS_METHODS.terminalCloseIdle, {
  payload: TerminalCloseIdleInput,
  success: TerminalCloseIdleResult,
  error: WsTerminalRpcError,
});

const WsPreviewOpenRpc = Rpc.make(WS_METHODS.previewOpen, {
  payload: PreviewOpenInput,
  success: PreviewSessionSnapshot,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewNavigateRpc = Rpc.make(WS_METHODS.previewNavigate, {
  payload: PreviewNavigateInput,
  success: PreviewSessionSnapshot,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewResizeRpc = Rpc.make(WS_METHODS.previewResize, {
  payload: PreviewResizeInput,
  success: PreviewSessionSnapshot,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewAdjustRpc = Rpc.make(WS_METHODS.previewAdjust, {
  payload: PreviewAdjustInput,
  success: PreviewSessionSnapshot,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewRefreshRpc = Rpc.make(WS_METHODS.previewRefresh, {
  payload: PreviewRefreshInput,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewCloseRpc = Rpc.make(WS_METHODS.previewClose, {
  payload: PreviewCloseInput,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsPreviewListRpc = Rpc.make(WS_METHODS.previewList, {
  payload: PreviewListInput,
  success: PreviewListResult,
  error: EnvironmentAuthorizationError,
});

const WsPreviewClearProfileRpc = Rpc.make(WS_METHODS.previewClearProfile, {
  payload: PreviewClearProfileInput,
  error: Schema.Union([PreviewClearProfileError, EnvironmentAuthorizationError]),
});

const WsPreviewReportStatusRpc = Rpc.make(WS_METHODS.previewReportStatus, {
  payload: PreviewReportStatusInput,
  error: Schema.Union([PreviewError, EnvironmentAuthorizationError]),
});

const WsSubscribePreviewEventsRpc = Rpc.make(WS_METHODS.subscribePreviewEvents, {
  payload: Schema.Struct({}),
  success: PreviewEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsSubscribeDiscoveredLocalServersRpc = Rpc.make(WS_METHODS.subscribeDiscoveredLocalServers, {
  payload: Schema.Struct({
    configuredUrls: Schema.optional(ConfiguredLocalServerUrls),
  }),
  success: DiscoveredLocalServerList,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsDeviceTestHostRpc = Rpc.make(WS_METHODS.deviceTestHost, {
  payload: SshDeviceHostConfig,
  success: DeviceHostSummary,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceOpenSetupTargetRpc = Rpc.make(WS_METHODS.deviceOpenSetupTarget, {
  payload: DeviceOpenSetupTargetInput,
  success: DeviceOpenSetupTargetResult,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceListRpc = Rpc.make(WS_METHODS.deviceList, {
  payload: DeviceListInput,
  success: DeviceServiceState,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceConfigureRpc = Rpc.make(WS_METHODS.deviceConfigure, {
  payload: DeviceConfigureInput,
  success: DeviceServiceState,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceOpenRpc = Rpc.make(WS_METHODS.deviceOpen, {
  payload: DeviceOpenInput,
  success: DeviceSession,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceCloseRpc = Rpc.make(WS_METHODS.deviceClose, {
  payload: DeviceCloseInput,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceShutdownRpc = Rpc.make(WS_METHODS.deviceShutdown, {
  payload: DeviceShutdownInput,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceDetailRpc = Rpc.make(WS_METHODS.deviceDetail, {
  payload: DeviceDetailInput,
  success: DeviceDetail,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsDeviceActionRpc = Rpc.make(WS_METHODS.deviceAction, {
  payload: DeviceActionInput,
  success: DeviceDetail,
  error: Schema.Union([DeviceError, EnvironmentAuthorizationError]),
});

const WsSubscribeDeviceStateRpc = Rpc.make(WS_METHODS.subscribeDeviceState, {
  payload: Schema.Struct({}),
  success: DeviceServiceState,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsOrchestrationV2DispatchCommandRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
  payload: OrchestrationV2RpcSchemas.dispatchCommand.input,
  success: OrchestrationV2RpcSchemas.dispatchCommand.output,
  error: Schema.Union([OrchestrationV2DispatchCommandError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2GetTurnDiffRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.getTurnDiff, {
  payload: OrchestrationV2RpcSchemas.getTurnDiff.input,
  success: OrchestrationV2RpcSchemas.getTurnDiff.output,
  error: Schema.Union([OrchestrationGetTurnDiffError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2GetFullThreadDiffRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getFullThreadDiff,
  {
    payload: OrchestrationV2RpcSchemas.getFullThreadDiff.input,
    success: OrchestrationV2RpcSchemas.getFullThreadDiff.output,
    error: Schema.Union([OrchestrationGetFullThreadDiffError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2SearchThreadsRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.searchThreads, {
  payload: OrchestrationSearchThreadsInput,
  success: OrchestrationSearchThreadsResult,
  error: Schema.Union([OrchestrationSearchThreadsError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2GetArchivedShellSnapshotRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot,
  {
    payload: OrchestrationV2RpcSchemas.getArchivedShellSnapshot.input,
    success: OrchestrationV2RpcSchemas.getArchivedShellSnapshot.output,
    error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2GetThreadProjectionRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  {
    payload: OrchestrationV2RpcSchemas.getThreadProjection.input,
    success: OrchestrationV2RpcSchemas.getThreadProjection.output,
    error: Schema.Union([OrchestrationV2GetThreadProjectionError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2GetWorkflowScriptRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.getWorkflowScript,
  {
    payload: OrchestrationV2RpcSchemas.getWorkflowScript.input,
    success: OrchestrationV2RpcSchemas.getWorkflowScript.output,
    error: Schema.Union([OrchestrationGetWorkflowScriptError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2GetTurnItemRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.getTurnItem, {
  payload: OrchestrationV2RpcSchemas.getTurnItem.input,
  success: OrchestrationV2RpcSchemas.getTurnItem.output,
  error: Schema.Union([OrchestrationV2GetThreadProjectionError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2LaunchThreadRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.launchThread, {
  payload: OrchestrationV2RpcSchemas.launchThread.input,
  success: OrchestrationV2RpcSchemas.launchThread.output,
  error: Schema.Union([OrchestrationV2ThreadLaunchError, EnvironmentAuthorizationError]),
});

const WsOrchestrationV2StartAdversarialReviewRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.startAdversarialReview,
  {
    payload: OrchestrationV2RpcSchemas.startAdversarialReview.input,
    success: OrchestrationV2RpcSchemas.startAdversarialReview.output,
    error: Schema.Union([AdversarialReviewError, EnvironmentAuthorizationError]),
  },
);

const WsOrchestrationV2SubscribeArchivedShellRpc = Rpc.make(
  ORCHESTRATION_V2_WS_METHODS.subscribeArchivedShell,
  {
    payload: OrchestrationV2RpcSchemas.subscribeArchivedShell.input,
    success: OrchestrationV2RpcSchemas.subscribeArchivedShell.output,
    error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
    stream: true,
  },
);

const WsOrchestrationV2SubscribeShellRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.subscribeShell, {
  payload: OrchestrationV2RpcSchemas.subscribeShell.input,
  success: OrchestrationV2RpcSchemas.subscribeShell.output,
  error: Schema.Union([OrchestrationV2GetShellSnapshotError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsOrchestrationV2SubscribeThreadRpc = Rpc.make(ORCHESTRATION_V2_WS_METHODS.subscribeThread, {
  payload: OrchestrationV2RpcSchemas.subscribeThread.input,
  success: OrchestrationV2RpcSchemas.subscribeThread.output,
  error: Schema.Union([OrchestrationV2GetThreadProjectionError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsSubscribeTerminalEventsRpc = Rpc.make(WS_METHODS.subscribeTerminalEvents, {
  payload: Schema.Struct({}),
  success: TerminalEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsSubscribeTerminalMetadataRpc = Rpc.make(WS_METHODS.subscribeTerminalMetadata, {
  payload: Schema.Struct({}),
  success: TerminalMetadataStreamEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

export const WsSubscribeServerConfigRpc = Rpc.make(WS_METHODS.subscribeServerConfig, {
  payload: Schema.Struct({
    /**
     * Whether this client understands `environmentThemesUpdated` events.
     * Already-shipped clients decode the stream against the old event union
     * and would die on an unknown member, so the server emits the theme
     * stream only to subscribers that ask for it. Absent on old clients;
     * dropped by old servers.
     */
    environmentThemes: Schema.optional(Schema.Boolean),
    /** Whether this client understands `usageLimitSourcesUpdated` events. */
    usageLimitSources: Schema.optional(Schema.Boolean),
    /**
     * Whether this client answers `/usage-limits` itself. The server injects
     * that command into provider catalogs only for such clients; an older
     * client would send it to the provider as an ordinary prompt.
     */
    usageLimitsCommand: Schema.optional(Schema.Boolean),
  }),
  success: ServerConfigStreamEvent,
  error: Schema.Union([KeybindingsConfigError, ServerSettingsError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsSubscribeServerLifecycleRpc = Rpc.make(WS_METHODS.subscribeServerLifecycle, {
  payload: Schema.Struct({}),
  success: ServerLifecycleStreamEvent,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsScheduledTasksListRpc = Rpc.make(WS_METHODS.scheduledTasksList, {
  payload: ScheduledTaskListInput,
  success: ScheduledTaskListResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
});

/** Streams the full scheduled-task list: one snapshot on subscribe, then a fresh list after every change. */
const WsScheduledTasksSubscribeRpc = Rpc.make(WS_METHODS.scheduledTasksSubscribe, {
  payload: ScheduledTaskListInput,
  success: ScheduledTaskListResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsScheduledTasksUpsertRpc = Rpc.make(WS_METHODS.scheduledTasksUpsert, {
  payload: ScheduledTaskUpsertInput,
  success: ScheduledTaskMutationResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
});

const WsScheduledTasksSetEnabledRpc = Rpc.make(WS_METHODS.scheduledTasksSetEnabled, {
  payload: ScheduledTaskSetEnabledInput,
  success: ScheduledTaskMutationResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
});

const WsScheduledTasksDeleteRpc = Rpc.make(WS_METHODS.scheduledTasksDelete, {
  payload: ScheduledTaskDeleteInput,
  success: ScheduledTaskDeleteResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
});

const WsScheduledTasksRunNowRpc = Rpc.make(WS_METHODS.scheduledTasksRunNow, {
  payload: ScheduledTaskRunNowInput,
  success: ScheduledTaskRunNowResult,
  error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
});

const WsScheduledTasksRotateWebhookTokenRpc = Rpc.make(
  WS_METHODS.scheduledTasksRotateWebhookToken,
  {
    payload: ScheduledTaskRotateWebhookTokenInput,
    success: ScheduledTaskMutationResult,
    error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
  },
);

const WsSecretsAnswerRequestRpc = Rpc.make(WS_METHODS.secretsAnswerRequest, {
  payload: SecretRequestAnswerInput,
  error: Schema.Union([SecretRequestError, EnvironmentAuthorizationError]),
});

const WsAccessAnswerRequestRpc = Rpc.make(WS_METHODS.accessAnswerRequest, {
  payload: AccessRequestAnswerInput,
  error: Schema.Union([AccessRequestError, EnvironmentAuthorizationError]),
});

const WsAccessListGrantsRpc = Rpc.make(WS_METHODS.accessListGrants, {
  payload: Schema.Struct({}),
  success: AccessGrantListResult,
  error: Schema.Union([AccessRequestError, EnvironmentAuthorizationError]),
});

const WsAccessRevokeGrantRpc = Rpc.make(WS_METHODS.accessRevokeGrant, {
  payload: AccessGrantRevokeInput,
  success: AccessGrantListResult,
  error: Schema.Union([AccessRequestError, EnvironmentAuthorizationError]),
});

const WsPersonalDataStatusRpc = Rpc.make(WS_METHODS.personalDataStatus, {
  payload: Schema.Struct({}),
  success: PersonalDataAccessStatus,
  error: Schema.Union([PersonalDataAccessError, EnvironmentAuthorizationError]),
});

const WsPersonalDataSetAccessRpc = Rpc.make(WS_METHODS.personalDataSetAccess, {
  payload: PersonalDataSetAccessInput,
  success: PersonalDataAccessStatus,
  error: Schema.Union([PersonalDataAccessError, EnvironmentAuthorizationError]),
});

/** Removes old app versions now, with the same rules as the automatic cleanup. */
export const ServerCleanOldAppVersionsResult = Schema.Struct({
  removedCount: NonNegativeInt,
  freedBytes: NonNegativeInt,
  /** Versions kept because something still used them or the rename failed. */
  failedCount: NonNegativeInt,
  /** Why nothing was considered (an update in progress, an unreadable process list). */
  skipped: Schema.optionalKey(Schema.String),
});
export type ServerCleanOldAppVersionsResult = typeof ServerCleanOldAppVersionsResult.Type;

const WsServerCleanOldAppVersionsRpc = Rpc.make(WS_METHODS.serverCleanOldAppVersions, {
  payload: Schema.Struct({}),
  success: ServerCleanOldAppVersionsResult,
  error: EnvironmentAuthorizationError,
});

/** What the storage cleanup would remove and keep right now, and why. Removes nothing. */
const WsServerGetStorageCleanupPlanRpc = Rpc.make(WS_METHODS.serverGetStorageCleanupPlan, {
  payload: Schema.Struct({}),
  success: StorageCleanupPlan,
  error: EnvironmentAuthorizationError,
});

/** Runs one storage cleanup sweep now ("Clean up now") and returns what it removed. */
const WsServerRunStorageCleanupRpc = Rpc.make(WS_METHODS.serverRunStorageCleanup, {
  payload: Schema.Struct({}),
  success: StorageCleanupRunResult,
  error: EnvironmentAuthorizationError,
});

/** Settings > Machines > Storage's Reclaim view: held, safe and offered per category. Removes nothing. */
const WsServerGetStorageReclaimRpc = Rpc.make(WS_METHODS.serverGetStorageReclaim, {
  payload: Schema.Struct({}),
  success: StorageReclaim,
  error: EnvironmentAuthorizationError,
});

/** Removes what the server itself calls safe in one category, or one offered scratch folder. */
const WsServerRunStorageReclaimRpc = Rpc.make(WS_METHODS.serverRunStorageReclaim, {
  payload: StorageReclaimRunInput,
  success: StorageReclaimRunResult,
  error: EnvironmentAuthorizationError,
});

const WsScheduledTasksListWebhookDeliveriesRpc = Rpc.make(
  WS_METHODS.scheduledTasksListWebhookDeliveries,
  {
    payload: ScheduledTaskListWebhookDeliveriesInput,
    success: ScheduledTaskListWebhookDeliveriesResult,
    error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
  },
);

const WsScheduledTasksGetWebhookDeliveryRpc = Rpc.make(
  WS_METHODS.scheduledTasksGetWebhookDelivery,
  {
    payload: ScheduledTaskGetWebhookDeliveryInput,
    success: ScheduledTaskGetWebhookDeliveryResult,
    error: Schema.Union([ScheduledTaskError, EnvironmentAuthorizationError]),
  },
);

const WsSubscribeAuthAccessRpc = Rpc.make(WS_METHODS.subscribeAuthAccess, {
  payload: Schema.Struct({}),
  success: AuthAccessStreamEvent,
  error: Schema.Union([AuthAccessStreamError, EnvironmentAuthorizationError]),
  stream: true,
});

const WsSubscribeBackgroundPolicyRpc = Rpc.make(WS_METHODS.subscribeBackgroundPolicy, {
  payload: Schema.Struct({}),
  success: BackgroundPolicySnapshot,
  error: EnvironmentAuthorizationError,
  stream: true,
});

const WsSubscribeResourceTelemetryRpc = Rpc.make(WS_METHODS.subscribeResourceTelemetry, {
  payload: Schema.Struct({}),
  success: ResourceTelemetrySnapshot,
  error: EnvironmentAuthorizationError,
  stream: true,
});

/**
 * Checks the connection's scopes against the scope each RPC declares, before
 * the handler runs. Every RPC in `WsRpcGroup` carries it, so a handler cannot
 * be added without authorization.
 */
export class RpcScopeAuthorization extends RpcMiddleware.Service<RpcScopeAuthorization>()(
  "studio/contracts/RpcScopeAuthorization",
  { error: EnvironmentAuthorizationError },
) {}

export const WsCoreRpcGroup = RpcGroup.make(
  WsServerProbeRpc,
  WsServerGetConfigRpc,
  WsServerRefreshProvidersRpc,
  WsServerUpdateProviderRpc,
  WsProviderConsumeResetCreditRpc,
  WsProviderAuthStartRpc,
  WsProviderAuthCompleteRpc,
  WsChatGptReconnectProfileRpc,
  WsChatGptImportProfileRpc,
  WsChatGptHandoffSubscribeRpc,
  WsCodexAuthCallbackSubscribeRpc,
  WsProviderAuthRespondRpc,
  WsProviderAuthCancelRpc,
  WsProviderAuthLogoutRpc,
  WsProviderAuthSubscribeRpc,
  WsProviderInstallStartRpc,
  WsProviderInstallCancelRpc,
  WsProviderInstallSubscribeRpc,
  WsProviderInstallRemoveRpc,
  WsServerUpsertKeybindingRpc,
  WsServerRemoveKeybindingRpc,
  WsServerGetSettingsRpc,
  WsServerUpdateSettingsRpc,
  WsServerDiscoverSourceControlRpc,
  WsServerTeamRulesForFolderRpc,
  WsServerDetectLocalUsageHubsRpc,
  WsServerAdoptLocalUsageHubRpc,
  WsServerSearchAcpRegistryRpc,
  WsServerPrepareAcpRegistryAgentRpc,
  WsServerUninstallAcpRegistryManagedBinaryRpc,
  WsServerAcceptAcpRegistryUrlAuthRpc,
  WsServerListAcpRegistrySessionsRpc,
  WsServerImportAcpRegistrySessionRpc,
  WsServerDeleteAcpRegistrySessionRpc,
  WsServerListAcpRegistryProvidersRpc,
  WsServerSetAcpRegistryProviderRpc,
  WsServerDisableAcpRegistryProviderRpc,
  WsServerLogoutAcpRegistryRpc,
  WsServerGetTraceDiagnosticsRpc,
  WsModsListRpc,
  WsModsSpecweaveRpc,
  WsModsApproveRpc,
  WsModsDisableRpc,
  WsTelegramChannelStatusRpc,
  WsTelegramChannelConfigureRpc,
  WsTelegramChannelUnpairRpc,
  WsTelegramChannelRemoveRpc,
  WsGoogleAccountStatusRpc,
  WsGoogleAccountConfigureClientRpc,
  WsGoogleAccountStartSignInRpc,
  WsGoogleAccountCompleteSignInRpc,
  WsGoogleAccountSetProjectAccessRpc,
  WsGoogleAccountDisconnectRpc,
  WsGoogleAccountRemoveRpc,
  WsGoogleAccountSetLabelRpc,
  WsGoogleAccountDrivePickerRpc,
  WsServerGetProcessDiagnosticsRpc,
  WsServerGetHostResourcesRpc,
  WsServerGetProcessResourceHistoryRpc,
  WsServerGetResourceTelemetryHistoryRpc,
  WsServerRetryResourceTelemetryRpc,
  WsServerGetUsageSummaryRpc,
  WsServerRefreshUsageRatesRpc,
  WsServerSignalProcessRpc,
  WsServerSubscribeMachineResourcesRpc,
  WsServerRunMachineResourceActionRpc,
  WsScheduledTasksListRpc,
  WsScheduledTasksSubscribeRpc,
  WsScheduledTasksUpsertRpc,
  WsScheduledTasksSetEnabledRpc,
  WsScheduledTasksDeleteRpc,
  WsScheduledTasksRunNowRpc,
  WsScheduledTasksRotateWebhookTokenRpc,
  WsSecretsAnswerRequestRpc,
  WsAccessAnswerRequestRpc,
  WsAccessListGrantsRpc,
  WsAccessRevokeGrantRpc,
  WsScheduledTasksListWebhookDeliveriesRpc,
  WsScheduledTasksGetWebhookDeliveryRpc,
  WsServerReportClientActivityRpc,
  WsServerReportHostPowerStateRpc,
  WsServerGetBackgroundPolicyRpc,
  WsCloudGetRelayClientStatusRpc,
  WsCloudInstallRelayClientRpc,
  WsPullRequestsListRpc,
  WsPullRequestsListStatsRpc,
  WsPullRequestsSummaryRpc,
  WsPullRequestsRoutingRpc,
  WsPullRequestsRoutingIdentityRpc,
  WsPullRequestsStackRpc,
  WsPullRequestsLinkedThreadsRpc,
  WsPullRequestsDetailRpc,
  WsPullRequestsPreviewRpc,
  WsPullRequestsChecksRpc,
  WsPullRequestsCheckFailureLogRpc,
  WsPullRequestsActivityRpc,
  WsPullRequestsThreadCommentsRpc,
  WsPullRequestsDiffFileContentsRpc,
  WsPullRequestsFilesViewedRpc,
  WsPullRequestsSetFilesViewedRpc,
  WsPullRequestsRunActionRpc,
  WsPullRequestsUpdateRpc,
  WsPullRequestsCommentRpc,
  WsPullRequestsUpdateCommentRpc,
  WsPullRequestsSubmitReviewRpc,
  WsPullRequestsReplyToThreadRpc,
  WsPullRequestsSetThreadResolutionRpc,
  WsPullRequestsSetReactionRpc,
  WsPullRequestsInvalidateRpc,
  WsPullRequestsSubscribeRefreshesRpc,
  WsPullRequestsReviewerCandidatesRpc,
  WsPullRequestsRequestReviewersRpc,
  WsPullRequestsLabelCandidatesRpc,
  WsPullRequestsSetLabelsRpc,
  WsSourceControlLookupRepositoryRpc,
  WsSourceControlCloneRepositoryRpc,
  WsSourceControlPublishRepositoryRpc,
  WsProjectCloneStartRpc,
  WsProjectCloneCancelRpc,
  WsProjectCloneRetryRpc,
  WsSubscribeProjectClonesRpc,
  WsProjectsListEntriesRpc,
  WsProjectsReadFileRpc,
  WsProjectsSearchContentsRpc,
  WsProjectsSearchEntriesRpc,
  WsProjectsEnsureScratchRpc,
  WsProjectsCreateNewRpc,
  WsProjectsWriteFileRpc,
  WsProjectsMutateRpc,
  ...projectWorkspaceRpcs,
  ...machineHandoffRpcs,
  ...managedUpdatesRpcs,
  ...legacyServerUpdateRpcs,
  ...projectConnectionRpcs,
  WsShellOpenInEditorRpc,
  WsFilesystemBrowseRpc,
  WsFilesystemCreateDirectoryRpc,
  WsAgentSessionsScanRpc,
  WsAgentSessionsImportRpc,
  WsAssetsCreateUrlRpc,
  WsAssetsPersistChatAttachmentsRpc,
  WsAttachmentsCreateUploadUrlRpc,
  WsAttachmentsDeleteRpc,
  WsProviderUploadFeedbackRpc,
  WsSubscribeVcsStatusRpc,
  WsSubscribeWorktreeSetupRpc,
  WsWorktreeSetupCancelRpc,
  WsVcsPullRpc,
  WsVcsRefreshStatusRpc,
  WsGitRunStackedActionRpc,
  WsGitResolvePullRequestRpc,
  WsGitPreparePullRequestThreadRpc,
  WsVcsListRefsRpc,
  WsVcsCreateWorktreeRpc,
  WsVcsRemoveWorktreeRpc,
  WsVcsRestoreThreadWorkspaceRpc,
  WsVcsCreateRefRpc,
  WsVcsSwitchRefRpc,
  WsVcsInitRpc,
  WsReviewGetDiffPreviewRpc,
  WsReviewGetDiffFileContentsRpc,
  WsTerminalOpenRpc,
  WsTerminalAttachRpc,
  WsTerminalObserveRpc,
  WsTerminalWriteRpc,
  WsTerminalResizeRpc,
  WsTerminalClearRpc,
  WsTerminalRestartRpc,
  WsTerminalCloseRpc,
  WsTerminalCloseIdleRpc,
  WsSubscribeTerminalEventsRpc,
  WsSubscribeTerminalMetadataRpc,
  WsPreviewOpenRpc,
  WsPreviewNavigateRpc,
  WsPreviewResizeRpc,
  WsPreviewAdjustRpc,
  WsPreviewRefreshRpc,
  WsPreviewCloseRpc,
  WsPreviewListRpc,
  WsPreviewClearProfileRpc,
  WsPreviewReportStatusRpc,
  WsSubscribePreviewEventsRpc,
  WsSubscribeDiscoveredLocalServersRpc,
  WsDeviceConfigureRpc,
  WsDeviceListRpc,
  WsDeviceTestHostRpc,
  WsDeviceOpenSetupTargetRpc,
  WsDeviceOpenRpc,
  WsDeviceCloseRpc,
  WsDeviceShutdownRpc,
  WsDeviceDetailRpc,
  WsDeviceActionRpc,
  WsSubscribeDeviceStateRpc,
  WsSubscribeServerConfigRpc,
  WsSubscribeServerLifecycleRpc,
  WsSubscribeAuthAccessRpc,
  WsSubscribeBackgroundPolicyRpc,
  WsSubscribeResourceTelemetryRpc,
  WsOrchestrationV2DispatchCommandRpc,
  WsOrchestrationV2GetWorkflowScriptRpc,
  WsOrchestrationV2GetTurnItemRpc,
  WsOrchestrationV2GetTurnDiffRpc,
  WsOrchestrationV2GetFullThreadDiffRpc,
  WsOrchestrationV2SearchThreadsRpc,
  WsOrchestrationV2GetArchivedShellSnapshotRpc,
  WsOrchestrationV2GetThreadProjectionRpc,
  WsOrchestrationV2LaunchThreadRpc,
  WsOrchestrationV2StartAdversarialReviewRpc,
  WsOrchestrationV2SubscribeArchivedShellRpc,
  WsOrchestrationV2SubscribeShellRpc,
  WsOrchestrationV2SubscribeThreadRpc,
).middleware(RpcScopeAuthorization);

/**
 * Composer drafts and native connection edits live in groups of their own: the
 * server registers each group's handlers in its own layer, because one layer
 * for every method is at TypeScript's instantiation-depth limit.
 */
export const WsComposerDraftsRpcGroup = RpcGroup.make(
  WsComposerDraftsGetRpc,
  WsComposerDraftsPutRpc,
  WsComposerDraftsDeleteRpc,
).middleware(RpcScopeAuthorization);

export const WsNativeConnectionsRpcGroup = RpcGroup.make(
  nativeConnectionApplyRpc,
  projectConnectionCredentialSetRpc,
).middleware(RpcScopeAuthorization);

export const WsStatusPageRpcGroup = RpcGroup.make(
  WsStatusPageSnapshotRpc,
  WsStatusPageRefreshRpc,
).middleware(RpcScopeAuthorization);

/** Cloud voice for calls; its own group for the same depth reason. */
export const WsVoiceRpcGroup = RpcGroup.make(WsVoiceSynthesizeRpc, WsVoiceTranscribeRpc).middleware(
  RpcScopeAuthorization,
);

/** Chrome checks for agents; their own group for the same depth reason. */
export const WsBrowserBridgeRpcGroup = RpcGroup.make(...browserBridgeRpcs).middleware(
  RpcScopeAuthorization,
);

/** The Persi Browser extension; its own group for the same depth reason. */
export const WsBrowserExtensionRpcGroup = RpcGroup.make(...browserExtensionRpcs).middleware(
  RpcScopeAuthorization,
);

/** Desktop control hosted by the desktop app; its own group for the same depth reason. */
export const WsComputerUseRpcGroup = RpcGroup.make(...computerUseRpcs).middleware(
  RpcScopeAuthorization,
);

/** Linking a project with its copy on another machine; its own group for the same depth reason. */
export const WsProjectLinkRpcGroup = RpcGroup.make(
  ...projectLinkRpcs,
  ...linkedMemoryRpcs,
).middleware(RpcScopeAuthorization);

/** Linking the owner's personal assistant across their own machines. */
export const WsPersonalLinkRpcGroup = RpcGroup.make(...personalLinkRpcs).middleware(
  RpcScopeAuthorization,
);

/** The owner's "Use my Persi on this machine" switch; its own group for the same depth reason. */
export const WsPersonalShareRpcGroup = RpcGroup.make(...personalShareRpcs).middleware(
  RpcScopeAuthorization,
);

/** Linked projects' plan replication; its own group for the same depth reason. */
export const WsProjectPlanLinkRpcGroup = RpcGroup.make(...projectPlanLinkRpcs).middleware(
  RpcScopeAuthorization,
);

/** Machine targets for a thread near its usage limit; its own group for the same depth reason. */
export const WsLimitHandoffRpcGroup = RpcGroup.make(...limitHandoffRpcs).middleware(
  RpcScopeAuthorization,
);

/** Recorded subscription quota per account; its own group for the same depth reason. */
export const WsUsageLimitHistoryRpcGroup = RpcGroup.make(...usageLimitHistoryRpcs).middleware(
  RpcScopeAuthorization,
);

/** Usage and Git summaries for mods (1626); its own group for the same depth reason. */
export const WsModSummariesRpcGroup = RpcGroup.make(...modSummaryRpcs).middleware(
  RpcScopeAuthorization,
);

/** Team usage opt-in and preview (0898); its own group for the same depth reason. */
export const WsTeamUsageRpcGroup = RpcGroup.make(...teamUsageRpcs).middleware(
  RpcScopeAuthorization,
);

/** Slack (1769): sign-in, project access and disconnect; its own group for the same depth reason. */
export const WsSlackRpcGroup = RpcGroup.make(...slackRpcs).middleware(RpcScopeAuthorization);

/** Recorded usage per account on one machine (1357); its own group for the same depth reason. */
export const WsUsageMachineReportRpcGroup = RpcGroup.make(...usageMachineReportRpcs).middleware(
  RpcScopeAuthorization,
);

/** Cost per increment on one machine (1456); its own group for the same depth reason. */
export const WsUsageDeliveredRpcGroup = RpcGroup.make(...usageDeliveredRpcs).middleware(
  RpcScopeAuthorization,
);

/** Closed quota periods per account; its own group for the same depth reason. */
export const WsUsageResetLedgerRpcGroup = RpcGroup.make(...usageResetLedgerRpcs).middleware(
  RpcScopeAuthorization,
);

/** Reset announcements read from the public feed; its own group for the same depth reason. */
export const WsResetAnnouncementRpcGroup = RpcGroup.make(...resetAnnouncementRpcs).middleware(
  RpcScopeAuthorization,
);

/** Folder copy between machines; its own group for the same depth reason. */
export const WsFolderCopyRpcGroup = RpcGroup.make(...folderCopyRpcs).middleware(
  RpcScopeAuthorization,
);

/** Clone pre-checks for Add to another machine; its own group for the same depth reason. */
export const WsCloneDestinationRpcGroup = RpcGroup.make(
  WsSourceControlCheckRemoteAccessRpc,
  WsSourceControlInspectDestinationRpc,
).middleware(RpcScopeAuthorization);

/** Open-model vendor lists for the Add open model dialog; its own group for the same depth reason. */
const WsOpenModelsRpcGroup =
  RpcGroup.make(WsServerListOpenModelsRpc).middleware(RpcScopeAuthorization);

/** Folder checks and SpecWeave increments; their own group for the same depth reason. */
export const WsProjectPlanningRpcGroup = RpcGroup.make(...projectPlanningRpcs).middleware(
  RpcScopeAuthorization,
);

/** Project knowledge status, search and rebuild; its own group for the same depth reason. */
export const WsProjectKnowledgeRpcGroup = RpcGroup.make(...projectKnowledgeRpcs).middleware(
  RpcScopeAuthorization,
);

/** The Skills control center (versions, switches, fleet push), its own group for depth. */
/**
 * Files the operating system hands to the app (1728): which project a path
 * belongs to. Its own group, so the core group's handler type stays within
 * what the compiler can expand.
 */
export const WsProjectFilesRpcGroup = RpcGroup.make(
  WsProjectsResolvePathRpc,
  WsProjectsWatchFileRpc,
  WsProjectsReadLooseFileRpc,
  WsProjectsWriteLooseFileRpc,
).middleware(RpcScopeAuthorization);

export const WsProjectSkillsActionsRpcGroup = RpcGroup.make(...projectSkillsActionRpcs).middleware(
  RpcScopeAuthorization,
);
/** Designs, slides and design systems; its own group for the same depth reason. */
export const WsDesignRpcGroup = RpcGroup.make(...designRpcs).middleware(RpcScopeAuthorization);

/** Design-system import, review and hand editing; its own group for the same depth reason. */
export const WsDesignSystemImportRpcGroup = RpcGroup.make(
  ...designSystemImportRpcs,
  ...designSystemEditRpcs,
).middleware(RpcScopeAuthorization);

/** Handoff mode checkpoints, leases and hand-offs; its own group for the same depth reason. */
export const WsHandoffModeRpcGroup = RpcGroup.make(...handoffModeRpcs).middleware(
  RpcScopeAuthorization,
);

/**
 * Away mode preflight and access requests, and the hand off batch's two calls;
 * its own group for the same depth reason.
 */
export const WsAwayRpcGroup = RpcGroup.make(...awayRpcs, ...handoffBatchRpcs).middleware(
  RpcScopeAuthorization,
);

/** Artifact snapshots (1747); its own group for the same depth reason. */
export const WsArtifactSnapshotsRpcGroup = RpcGroup.make(...artifactSnapshotsRpcs).middleware(
  RpcScopeAuthorization,
);

/** Share bundles (1930); its own group for the same depth reason. */
export const WsShareBundlesRpcGroup = RpcGroup.make(...shareBundlesRpcs).middleware(
  RpcScopeAuthorization,
);

/** Project sync between machines (`projectSync.ts`); its own group for the same depth reason. */
export const WsProjectSyncRpcGroup = RpcGroup.make(...projectSyncRpcs).middleware(
  RpcScopeAuthorization,
);

/** Live document sessions (`documentSession.ts`); its own group for the same depth reason. */
export const WsDocumentSessionRpcGroup = RpcGroup.make(...documentSessionRpcs).middleware(
  RpcScopeAuthorization,
);

/** Provisioning a fleet machine's packages and service; its own group for the same depth reason. */
export const WsProvisionRpcGroup = RpcGroup.make(...provisionRpcs).middleware(
  RpcScopeAuthorization,
);

/** Checking and installing a machine's basics (Git, Node.js, gh); its own group for the same depth reason. */
export const WsMachineToolsRpcGroup = RpcGroup.make(...machineToolsRpcs).middleware(
  RpcScopeAuthorization,
);

/** Cloud environments (1648): VMs in the user's own Hetzner account; its own group for the same depth reason. */
export const WsCloudEnvironmentsRpcGroup = RpcGroup.make(...cloudEnvironmentRpcs).middleware(
  RpcScopeAuthorization,
);

export const WsVoiceTalkRpcGroup = RpcGroup.make(...voiceRpcs).middleware(RpcScopeAuthorization);
/** The sign-ins a project uses and whether a machine has them; its own group for the same depth reason. */
export const WsProjectCredentialsRpcGroup = RpcGroup.make(...projectCredentialsRpcs).middleware(
  RpcScopeAuthorization,
);

/** Signing this machine's gh in from another device; its own group for the same depth reason. */
export const WsGitHubSignInRpcGroup = RpcGroup.make(
  ...gitHubSignInRpcs,
  ...gitHubCredentialRpcs,
).middleware(RpcScopeAuthorization);

/** Each AI tool's own sign-in to a remote MCP server (1557); its own group for the same depth reason. */
export const WsMcpSignInRpcGroup = RpcGroup.make(...mcpSignInRpcs).middleware(
  RpcScopeAuthorization,
);

/** Which machines may read the owner's personal data; its own group for the same depth reason. */
export const WsPersonalDataRpcGroup = RpcGroup.make(
  WsPersonalDataStatusRpc,
  WsPersonalDataSetAccessRpc,
).middleware(RpcScopeAuthorization);

/** Reference my writing style (1903), owner-only; its own group for the same depth reason. */
export const WsWritingStyleRpcGroup = RpcGroup.make(...writingStyleRpcs).middleware(
  RpcScopeAuthorization,
);

/** Persi Jarvis's local speech model download (1923); its own group for the same depth reason. */
export const WsSpeechModelRpcGroup = RpcGroup.make(...speechModelRpcs).middleware(
  RpcScopeAuthorization,
);

/** Old app versions in `runtime/versions`; its own group for the same depth reason. */
export const WsAppVersionsRpcGroup = RpcGroup.make(WsServerCleanOldAppVersionsRpc).middleware(
  RpcScopeAuthorization,
);

/** The storage cleanup plan and "Clean up now"; its own group for the same depth reason. */
export const WsStorageCleanupRpcGroup = RpcGroup.make(
  WsServerGetStorageCleanupPlanRpc,
  WsServerRunStorageCleanupRpc,
  WsServerGetStorageReclaimRpc,
  WsServerRunStorageReclaimRpc,
).middleware(RpcScopeAuthorization);

/** Messages between linked coordinators (1427); its own group for the same depth reason. */
export const WsCoordinatorMessagesRpcGroup = RpcGroup.make(
  ProjectCoordinatorMessagesRpc,
).middleware(RpcScopeAuthorization);

/** Skill evals (1928); its own group for the same depth reason. */
export const WsSkillEvalsRpcGroup = RpcGroup.make(...skillEvalsRpcs).middleware(
  RpcScopeAuthorization,
);

/** The assistant's "Use all my projects" card (1687); its own group for the same depth reason. */
export const WsAssistantReachRpcGroup = RpcGroup.make(ProjectAssistantReachProposeRpc).middleware(
  RpcScopeAuthorization,
);

export const WsRpcGroup = WsCoreRpcGroup.merge(WsComposerDraftsRpcGroup)
  .merge(WsNativeConnectionsRpcGroup)
  .merge(WsStatusPageRpcGroup)
  .merge(WsVoiceRpcGroup)
  .merge(WsBrowserBridgeRpcGroup)
  .merge(WsBrowserExtensionRpcGroup)
  .merge(WsComputerUseRpcGroup)
  .merge(WsProjectLinkRpcGroup)
  .merge(WsPersonalLinkRpcGroup)
  .merge(WsPersonalShareRpcGroup)
  .merge(WsProjectPlanLinkRpcGroup)
  .merge(WsLimitHandoffRpcGroup)
  .merge(WsUsageLimitHistoryRpcGroup)
  .merge(WsModSummariesRpcGroup)
  .merge(WsTeamUsageRpcGroup)
  .merge(WsSlackRpcGroup)
  .merge(WsUsageMachineReportRpcGroup)
  .merge(WsUsageDeliveredRpcGroup)
  .merge(WsUsageResetLedgerRpcGroup)
  .merge(WsResetAnnouncementRpcGroup)
  .merge(WsFolderCopyRpcGroup)
  .merge(WsProjectKnowledgeRpcGroup)
  .merge(WsProjectPlanningRpcGroup)
  .merge(WsProjectSkillsActionsRpcGroup)
  .merge(WsProjectFilesRpcGroup)
  .merge(WsHandoffModeRpcGroup)
  .merge(WsAwayRpcGroup)
  .merge(WsArtifactSnapshotsRpcGroup)
  .merge(WsShareBundlesRpcGroup)
  .merge(WsProjectSyncRpcGroup)
  .merge(WsCloneDestinationRpcGroup)
  .merge(WsOpenModelsRpcGroup)
  .merge(WsProvisionRpcGroup)
  .merge(WsMachineToolsRpcGroup)
  .merge(WsCloudEnvironmentsRpcGroup)
  .merge(WsVoiceTalkRpcGroup)
  .merge(WsProjectCredentialsRpcGroup)
  .merge(WsGitHubSignInRpcGroup)
  .merge(WsMcpSignInRpcGroup)
  .merge(WsDesignRpcGroup)
  .merge(WsDesignSystemImportRpcGroup)
  .merge(WsPersonalDataRpcGroup)
  .merge(WsWritingStyleRpcGroup)
  .merge(WsSpeechModelRpcGroup)
  .merge(WsAppVersionsRpcGroup)
  .merge(WsStorageCleanupRpcGroup)
  .merge(WsCoordinatorMessagesRpcGroup)
  .merge(WsAssistantReachRpcGroup)
  .merge(WsSkillEvalsRpcGroup)
  .merge(WsDocumentSessionRpcGroup);
