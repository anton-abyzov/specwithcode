// Kept first: where this module is first seen decides the order the type checker resolves
// the server's layer graph in, and further down the checker reports `ProjectService` as
// unprovided at `runServer`, which it does not for the same graph in this order.
import * as LooseFileGrantHttp from "./project/LooseFileGrantHttp.ts";
import * as LiveSelectionHttp from "./decisions/LiveSelectionHttp.ts";
import * as LiveAgentHttp from "./liveAgent/LiveAgentHttp.ts";
// Slack (1769) for the same reason: imported further down, the checker reports
// `ProjectActionRequests` and `ProjectService` as unprovided at `runServer`.
import * as SlackAccountService from "./integrations/slack/SlackAccountService.ts";
import * as SlackApi from "./integrations/slack/SlackApi.ts";
import * as SlackOAuthRoute from "./integrations/slack/slackOAuthRoute.ts";
import * as SlackSendApproval from "./integrations/slack/SlackSendApproval.ts";
import * as SlackSendCards from "./mcp/toolkits/slack/sendApproval.ts";
import * as CoordinatorMessageOutbox from "./project/CoordinatorMessageOutbox.ts";
import * as CoordinatorMessageRpc from "./project/CoordinatorMessageRpc.ts";
import * as AssistantReachRpc from "./project/AssistantReachRpc.ts";
import * as SkillEvalsRpc from "./skillEvals/SkillEvalsRpc.ts";
import { teamRulesReachOff, teamRulesReachRefusal } from "@specweave-studio/shared/teamRules";
import { currentTeamRules, watchTeamRules } from "./teamRules/TeamRules.ts";
import * as Scheduler from "./scheduling/Scheduler.ts";
import * as InactiveThreadArchive from "./orchestration-v2/InactiveThreadArchive.ts";
import * as InactiveThreadArchiveGuard from "./orchestration-v2/InactiveThreadArchiveGuard.ts";
import type { RelayManagedEndpointRuntimeConfig } from "@specweave-studio/contracts/relay";
import * as Clock from "effect/Clock";
import * as Random from "effect/Random";
import * as Semaphore from "effect/Semaphore";
import * as BackupRetention from "./homeUsage/backupRetention.ts";
import * as StorageCleanup from "./storageCleanup.ts";
import * as StorageCleanupRpc from "./storageCleanupRpc.ts";
import * as CloudEnvironments from "./cloudEnvironments/CloudEnvironments.ts";
import * as LeakedNodeSettlement from "./orchestration-v2/LeakedNodeSettlement.ts";
import * as CloudEnvironmentsRpc from "./cloudEnvironments/rpc.ts";
import * as CloudEnvironmentsBroker from "./cloudEnvironments/brokerRoute.ts";
import * as VoiceLive from "./voice/live/layer.ts";
import * as StorageMaintenance from "./persistence/StorageMaintenance.ts";
import * as PullRequestSyncReactor from "./orchestration-v2/PullRequestSyncReactor.ts";
import * as PullRequestWatchReactor from "./orchestration-v2/PullRequestWatchReactor.ts";
import * as ClaudeIdleCompactionReactor from "./orchestration-v2/ClaudeIdleCompactionReactor.ts";
import * as FullAccessApprovals from "./orchestration-v2/FullAccessApprovals.ts";
import * as ThreadManagementService from "./orchestration-v2/ThreadManagementService.ts";
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeHttp from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentHttpApi, type RepositoryIdentity } from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Ref from "effect/Ref";
import * as Duration from "effect/Duration";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Schedule from "effect/Schedule";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as BackgroundPolicy from "./background/BackgroundPolicy.ts";
import * as HostPowerMonitor from "./background/HostPowerMonitor.ts";
import * as ServerConfig from "./config.ts";
import { withUntracedRequests } from "./http.ts";
import * as ServerHttp from "./http.ts";
import { layerApiBodyLimit } from "./httpBodyLimit.ts";
import { guardHttpResponseWriteErrors, holdEarlyHttpRequests } from "./httpResponseErrorGuard.ts";
import { HostProcessEnvironment, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { fixPath } from "./os-jank.ts";
import { noteServerPathRead } from "./serverPath.ts";
import * as ReadinessSweep from "./machineTools/readinessSweep.ts";
import * as ManagedWorkspaceStartup from "./project/ManagedWorkspaceStartup.ts";
import { seedManagedToolPath } from "./machineTools/runtime.ts";
import {
  installManualWorktreeGuard,
  setManualWorktreeGuard,
} from "./provider/ManualWorktreeGuard.ts";
import * as Ws from "./ws.ts";
import * as ExternalLauncher from "./process/externalLauncher.ts";
import * as NodePtyAdapter from "./terminal/NodePtyAdapter.ts";
import * as PullRequestHttp from "./pullRequest/http.ts";
import * as PullRequestProviderRegistry from "./pullRequest/PullRequestProviderRegistry.ts";
import * as PullRequestService from "./pullRequest/PullRequestService.ts";
import * as DesignRpc from "./design/DesignRpc.ts";
import { DesignSystemProposals } from "./design/systems/DesignSystemService.ts";
import * as SqlitePersistence from "./persistence/Sqlite.ts";
import * as PullRequestFilesViewed from "./persistence/PullRequestFilesViewed.ts";
import * as ServerLifecycleEvents from "./serverLifecycleEvents.ts";
import * as AnalyticsService from "./telemetry/AnalyticsService.ts";
import * as CrashReporter from "./telemetry/CrashReporter.ts";
import { recordFatalCrashReportSync } from "./telemetry/crashReportFiles.ts";
import * as ProviderEventIngestor from "./orchestration-v2/ProviderEventIngestor.ts";
import * as ModelManifest from "./provider/ModelManifest.ts";
import * as ResetCreditCoordinator from "./provider/resetCreditCoordinator.ts";
import * as ProviderEventLoggers from "./provider/ProviderEventLoggers.ts";
import * as OpenCodeRuntime from "./provider/opencodeRuntime.ts";
import * as OpenCodeServerLedger from "./provider/OpenCodeServerLedger.ts";
import * as AcpRegistryCatalog from "./provider/AcpRegistryCatalog.ts";
import * as CheckpointDiffQuery from "./checkpointing/CheckpointDiffQuery.ts";
import * as CheckpointStore from "./checkpointing/CheckpointStore.ts";
import * as AzureDevOpsCli from "./sourceControl/AzureDevOpsCli.ts";
import * as BitbucketApi from "./sourceControl/BitbucketApi.ts";
import * as GitHubCli from "./sourceControl/GitHubCli.ts";
import * as GitHubCredentials from "./sourceControl/GitHubCredentials.ts";
import * as GitLabCli from "./sourceControl/GitLabCli.ts";
import * as ForgejoCli from "./sourceControl/ForgejoCli.ts";
import * as SkillAuthoringService from "./project/SkillAuthoringService.ts";
import * as TextGeneration from "./textGeneration/TextGeneration.ts";
import * as ProviderInstanceRegistryHydration from "./provider/ProviderInstanceRegistryHydration.ts";
import * as TerminalManager from "./terminal/Manager.ts";
import * as ServiceUpdateClosedQuestions from "./serviceUpdate/ServiceUpdateClosedQuestions.ts";
import * as ServiceUpdateHold from "./serviceUpdate/ServiceUpdateHold.ts";
import * as FolderWork from "./fleet/folderTransfer/folderWork.ts";
import * as McpHttpServer from "./mcp/McpHttpServer.ts";
import * as McpSessionRegistry from "./mcp/McpSessionRegistry.ts";
import * as PreviewAutomationBroker from "./mcp/PreviewAutomationBroker.ts";
import * as DeviceService from "./device/DeviceService.ts";
import * as DeviceHubProxy from "./device/DeviceHubProxy.ts";
import * as PreviewManager from "./preview/Manager.ts";
import * as PortScanner from "./preview/PortScanner.ts";
import * as ServerBrowser from "./preview/ServerBrowser.ts";
import * as DesktopBrowserChannel from "./preview/DesktopBrowserChannel.ts";
import * as ServerBrowserStream from "./preview/ServerBrowserStream.ts";
import * as ScreenShareHttp from "./screenShare/ScreenShareHttp.ts";
import * as LooseFileGrants from "./project/LooseFileGrants.ts";
import * as SharedProjectPathResolver from "./project/SharedProjectPathResolver.ts";
import * as ComputerUseBroker from "./computerUse/ComputerUseBroker.ts";
import * as BrowserExtension from "./browserExtension/BrowserExtension.ts";
import * as PreviewBrowser from "./preview/PreviewBrowser.ts";
import * as ProcessRunner from "./processRunner.ts";
import { startDeveloperToolChecks } from "./device/xcodeBuildSupport.ts";
import * as GitManager from "./git/GitManager.ts";
import * as EnvironmentTheme from "./environmentTheme.ts";
import * as StudioMods from "./mods/StudioMods.ts";
import * as ComposerDrafts from "./composerDrafts/ComposerDrafts.ts";
import * as SnapshotViewHttp from "./artifactSnapshots/SnapshotViewHttp.ts";
import * as SnapshotStore from "./artifactSnapshots/SnapshotStore.ts";
import * as SnapshotService from "./artifactSnapshots/SnapshotService.ts";
import * as ShareLinkHttp from "./shareBundles/ShareLinkHttp.ts";
import * as BundleViewHttp from "./shareBundles/BundleViewHttp.ts";
import * as BundleStore from "./shareBundles/BundleStore.ts";
import * as BundleService from "./shareBundles/BundleService.ts";
import * as HtmlRender from "./htmlRender/HtmlRender.ts";
import * as TelegramBotApi from "./channels/TelegramBotApi.ts";
import * as TelegramChannel from "./channels/TelegramChannel.ts";
import * as StatusMonitor from "./statusPage/StatusMonitor.ts";
import * as GoogleAccountService from "./integrations/google/GoogleAccountService.ts";
import * as WritingStyleService from "./writingStyle/WritingStyleService.ts";
import * as SpeechModelService from "./speechModel/SpeechModelService.ts";
import * as GoogleApi from "./integrations/google/GoogleApi.ts";
import * as GoogleOAuthRoute from "./integrations/google/googleOAuthRoute.ts";
import * as GoogleSendApproval from "./mcp/toolkits/google/sendApproval.ts";
import * as Keybindings from "./keybindings.ts";
import * as ServerRuntimeStartup from "./serverRuntimeStartup.ts";
import * as AgentAwarenessRelay from "./relay/AgentAwarenessRelay.ts";
import { hasCloudPublicConfig } from "./cloud/publicConfig.ts";
import * as ServerSettings from "./serverSettings.ts";
import * as ProjectEnrichmentService from "./project/ProjectEnrichmentService.ts";
import * as NativeAppIconResolver from "./assets/NativeAppIconResolver.ts";
import * as AntigravityInstallation from "./provider/AntigravityInstallation.ts";
import * as CodexInstallation from "./provider/CodexInstallation.ts";
import * as ProviderInstanceRegistry from "./provider/ProviderInstanceRegistry.ts";
import * as ProviderAdapterRegistry from "./orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRegistry from "./provider/ProviderRegistry.ts";
import * as StudioCapacity from "./studio/Capacity.ts";
import * as StudioNativeRoute from "./studio/NativeRoute.ts";
import * as StudioHttp from "./studio/http.ts";
import * as StudioFleetHttp from "./studioFleetHttp.ts";
import * as FleetSkills from "./fleet/fleetSkillsGithubLive.ts";
import * as FleetWorkers from "./fleet/fleetDiskRoom.ts";
import * as RemoteWorkers from "./fleet/RemoteWorkers.ts";
import * as SealedSecretsPeer from "./fleet/folderTransfer/sealedSecretsPeer.ts";
import * as MachineLimitHandoff from "./orchestration-v2/MachineLimitHandoff.ts";
import * as DeviceSignInHttp from "./auth/deviceSignInHttp.ts";
import * as ConnectDevicesHttp from "./auth/connectDevicesHttp.ts";
import * as ProviderUsageLimitsIngestion from "./provider/ProviderUsageLimitsIngestion.ts";
import * as UsageLimitHistory from "./usage/UsageLimitHistory.ts";
import * as UsageDeliveredReport from "./usage/UsageDeliveredReport.ts";
import * as UsageMachineReport from "./usage/UsageMachineReport.ts";
import * as TeamUsageReporter from "./teamUsage/TeamUsageReporter.ts";
import * as ResetAnnouncementMonitor from "./resetAnnouncements/ResetAnnouncementMonitor.ts";
import * as UsageResetLedger from "./usage/UsageResetLedger.ts";
import * as FullResetReminders from "./usage/FullResetReminders.ts";
import * as UsageLimitSources from "./usage/UsageLimitSources.ts";
import * as ProjectFaviconResolver from "./project/ProjectFaviconResolver.ts";
import * as StudioProjectFileLoader from "./project/StudioProjectFileLoader.ts";
import * as RepositoryIdentityResolver from "./project/RepositoryIdentityResolver.ts";
import * as WorkspaceEntries from "./workspace/WorkspaceEntries.ts";
import * as OfficeWriteRoots from "./workspace/OfficeWriteRoots.ts";
import * as WorkspaceFileSystem from "./workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "./workspace/WorkspacePaths.ts";
import * as WorkspaceSensitivePaths from "./workspace/WorkspaceSensitivePaths.ts";
import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "./vcs/VcsDriverRegistry.ts";
import * as VcsProjectConfig from "./vcs/VcsProjectConfig.ts";
import * as VcsProcess from "./vcs/VcsProcess.ts";
import * as ProviderProcessSupervisor from "./process/ProviderProcessSupervisor.ts";
import * as VcsProvisioningService from "./vcs/VcsProvisioningService.ts";
import * as VcsStatusBroadcaster from "./vcs/VcsStatusBroadcaster.ts";
import * as ProjectCloneTracker from "./project/ProjectCloneTracker.ts";
import * as GitWorkflowService from "./git/GitWorkflowService.ts";
import * as ReviewService from "./review/ReviewService.ts";
import * as SourceControlProviderRegistry from "./sourceControl/SourceControlProviderRegistry.ts";
import * as PullRequestReadCache from "./pullRequest/PullRequestReadCache.ts";
import * as SourceControlRateLimit from "./sourceControl/SourceControlRateLimit.ts";
import * as SourceControlRepositoryService from "./sourceControl/SourceControlRepositoryService.ts";
import * as WorktreeSetupTracker from "./project/WorktreeSetupTracker.ts";
import * as Observability from "./observability/Observability.ts";
import * as HeapSnapshot from "./observability/HeapSnapshot.ts";
import * as ProcessExitGuard from "./observability/ProcessExitGuard.ts";
import {
  appendServerLifecycleSync,
  serverLifecycleErrorFields,
} from "./observability/serverLifecycleLog.ts";
import * as StallWatchdog from "./observability/StallWatchdog.ts";
import * as DiskSpaceMonitor from "./observability/DiskSpaceMonitor.ts";
import * as EventLoopMonitor from "./observability/EventLoopMonitor.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import * as DirectEndpoints from "./environment/DirectEndpoints.ts";
import * as RemoteOpenTargets from "./environment/RemoteOpenTargets.ts";
import * as AuthHttp from "./auth/http.ts";
import * as ProviderDiscovery from "./provider/providerDiscovery.ts";
import * as ReplayMarkers from "./auth/replayMarkers.ts";
import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as WebhookRoute from "./scheduledTasks/webhookRoute.ts";
import * as FolderTransferRoute from "./fleet/folderTransferRoute.ts";
import * as FleetTargets from "./fleet/FleetTargets.ts";
import * as MachineDefaultName from "./fleet/MachineDefaultName.ts";
import * as ClaudeOwnerSync from "./fleet/ClaudeOwnerSync.ts";
import * as MachineNicknameSync from "./fleet/MachineNicknameSync.ts";
import * as SharedModelSetupSync from "./fleet/SharedModelSetupSync.ts";
import * as WindowVouchHttp from "./fleet/windowVouchHttp.ts";
import * as GitHubCredentialRoute from "./sourceControl/gitHubCredentialRoute.ts";
import * as GitHubSpawnEnvironmentSync from "./sourceControl/gitHubSpawnEnvironmentSync.ts";
import * as RelayDeliveryProof from "./scheduledTasks/RelayDeliveryProof.ts";
import * as HeldHooksWaker from "./relay/HeldHooksWaker.ts";
import * as CredentialFailureLimiter from "./auth/CredentialFailureLimiter.ts";
import * as McpOAuth from "./auth/McpOAuth.ts";
import * as WorkerEpochStore from "./fleet/WorkerEpochStore.ts";
import * as PersonalDataAccess from "./personalData/PersonalDataAccess.ts";
import * as PersonalDataStatus from "./personalData/personalDataStatus.ts";
import * as AppVersionsRpc from "./cloud/appVersionsRpc.ts";
import * as WorkGrants from "./fleet/WorkGrants.ts";
import * as WorkGrantRevokeSweeper from "./fleet/workGrantRevokeSweeper.ts";
import * as McpOAuthHttp from "./auth/mcpOAuthHttp.ts";
import {
  relayHookBaseUrl,
  ScheduledTaskWebhookOrigin,
} from "./scheduledTasks/ScheduledTaskService.ts";
import {
  CLOUD_ENDPOINT_RUNTIME_CONFIG,
  decodeRuntimeConfig,
  RELAY_URL_SECRET,
} from "./cloud/config.ts";
import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as LocalCliCredential from "./auth/LocalCliCredential.ts";
import * as CloudHttp from "./cloud/http.ts";
import * as ConnectLinkWatch from "./cloud/ConnectLinkWatch.ts";
import * as ConnectPhoneRevocation from "./cloud/ConnectPhoneRevocation.ts";
import * as CloudLink from "./cloud/CloudLink.ts";
import * as MachineHardwareIdentity from "./cloud/MachineHardwareIdentity.ts";
import { pendingServiceUpdateExists } from "./cloud/updateHandoff.ts";
import * as RelayTracing from "./cloud/relayTracing.ts";
import * as CloudManagedEndpointRuntime from "./cloud/ManagedEndpointRuntime.ts";
import * as RelayProcessOwnership from "./cloud/RelayProcessOwnership.ts";
import {
  MANAGED_TUNNEL_FIRST_REGISTRATION_JITTER,
  MANAGED_TUNNEL_RECOVERY_COOLDOWN,
  managedTunnelStartupAction,
  retryManagedTunnelRegistration,
} from "./cloud/managedTunnelStartup.ts";
import * as CloudCliTokenManager from "./cloud/CliTokenManager.ts";
import * as CloudCliState from "./cloud/CliState.ts";
import * as ServerSelfUpdate from "./cloud/selfUpdate.ts";
import * as DesktopAppUpdate from "./desktopUpdate/DesktopAppUpdate.ts";
import * as ServiceLauncherClient from "./cloud/serviceLauncherClient.ts";
import * as ProcessDiagnostics from "./diagnostics/ProcessDiagnostics.ts";
import * as AgentMemoryLimit from "./resourceTelemetry/AgentMemoryLimit.ts";
import * as AgentProcessWatchers from "./resourceTelemetry/AgentProcessWatchers.ts";
import * as HostResources from "./resourceTelemetry/HostResources.ts";
import * as MemoryGuard from "./resourceTelemetry/MemoryGuard.ts";
import * as ProcessResourceMonitor from "./diagnostics/ProcessResourceMonitor.ts";
import * as TraceDiagnostics from "./diagnostics/TraceDiagnostics.ts";
import * as DesktopTelemetryReceiver from "./resourceTelemetry/DesktopTelemetryReceiver.ts";
import * as NativeTelemetryClient from "./resourceTelemetry/NativeTelemetryClient.ts";
import * as ResourceAttribution from "./resourceTelemetry/ResourceAttribution.ts";
import * as ResourceMonitorBinary from "./resourceTelemetry/ResourceMonitorBinary.ts";
import * as ResourceTelemetry from "./resourceTelemetry/ResourceTelemetry.ts";
import * as MachineResourceActions from "./resourceTelemetry/MachineResourceActions.ts";
import * as MachineResources from "./resourceTelemetry/MachineResources.ts";
import * as ProcessOwners from "./resourceTelemetry/ProcessOwners.ts";
import * as ThreadOwnerIndex from "./resourceTelemetry/ThreadOwnerIndex.ts";
import * as UsageService from "./usage/UsageService.ts";
import * as RuntimeLayer from "./orchestration-v2/runtimeLayer.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as ThreadSearch from "./orchestration-v2/ThreadSearch.ts";
import * as ResourceCleanupService from "./orchestration-v2/ResourceCleanupService.ts";
import * as ThreadSettlementService from "./orchestration-v2/ThreadSettlementService.ts";
import * as ThreadFinishActionService from "./orchestration-v2/ThreadFinishActionService.ts";
import * as IdAllocator from "./orchestration-v2/IdAllocator.ts";
import * as StaleRunWatchdog from "./orchestration-v2/StaleRunWatchdog.ts";
import * as StrandedSubagents from "./orchestration-v2/StrandedSubagents.ts";
import * as HandoffModeReactor from "./handoff/HandoffModeReactor.ts";
import * as PromptSuggestionReactor from "./orchestration-v2/PromptSuggestionReactor.ts";
import * as AdversarialReviewReactor from "./review/AdversarialReviewReactor.ts";
import * as PromptSuggestions from "./orchestration-v2/PromptSuggestions.ts";
import * as CoordinatorLease from "./project/CoordinatorLease.ts";
import * as EqualCoordinatorMigration from "./project/EqualCoordinatorMigration.ts";
import * as CoordinatorStandbyStore from "./project/CoordinatorStandbyStore.ts";
import * as CoordinatorSuspendRoute from "./project/CoordinatorSuspendRoute.ts";
import * as SubagentLaunchCheckpoints from "./orchestration-v2/SubagentLaunchCheckpoints.ts";
import * as ScheduledTaskRunReactor from "./scheduledTasks/ScheduledTaskRunReactor.ts";
import * as AideBriefingSetup from "./project/AideBriefingSetup.ts";
import * as MemoryDreamSetup from "./project/MemoryDreamSetup.ts";
import * as PersonalShare from "./project/PersonalShare.ts";
import * as PersonalContinuation from "./project/PersonalContinuation.ts";
import * as ProjectAdmission from "./project/ProjectAdmission.ts";
import * as CommandReceiptsV2 from "./orchestration-v2/CommandReceiptStore.ts";
import * as EventStoreV2 from "./orchestration-v2/EventStore.ts";
import * as LaunchedWorkerWake from "./project/LaunchedWorkerWake.ts";
import * as ImportedThreadTitleRepair from "./project/ImportedThreadTitleRepair.ts";
import * as HandoffBatch from "./handoff/HandoffBatch.ts";
import * as HandoffMoves from "./handoff/HandoffMoves.ts";
import * as HandoffPeers from "./handoff/handoffPeers.ts";
import * as HandoffReceiver from "./handoff/HandoffReceiver.ts";
import * as HandoffTransferStore from "./handoff/HandoffTransferStore.ts";
import * as ExtrasReceiver from "./handoff/ExtrasReceiver.ts";
import * as ProjectSync from "./fleet/ProjectSync.ts";
import * as ProjectSyncExtras from "./fleet/ProjectSyncExtras.ts";
import * as ProjectSyncRpc from "./fleet/ProjectSyncRpc.ts";
import * as DocumentSession from "./documents/DocumentSession.ts";
import * as DocumentSessionRpc from "./documents/DocumentSessionRpc.ts";
import * as LinkedMemoryPeers from "./project/LinkedMemoryPeers.ts";
import * as LinkedPeerRoute from "./project/LinkedPeerRoute.ts";
import * as CoordinatorMessageReceiver from "./project/CoordinatorMessageReceiver.ts";
import * as LinkedPeerSync from "./project/LinkedPeerSync.ts";
import * as HandoffRoute from "./handoff/handoffRoute.ts";
import * as AwayAccessRoute from "./away/awayAccessRoute.ts";
import * as AwayAccess from "./away/AwayAccessRequest.ts";
import * as AwayPlanner from "./away/AwayPlanner.ts";
import * as AwayRpc from "./away/AwayRpc.ts";
import * as AwayRunner from "./away/AwayRunner.ts";
import * as AwayRoutinesRoute from "./away/awayRoutinesRoute.ts";
import * as AwayReturnRoute from "./away/awayReturnRoute.ts";
import * as ScheduledTaskTransfer from "./scheduledTasks/ScheduledTaskTransfer.ts";
import * as AwayHandoverRoute from "./away/awayHandoverRoute.ts";
import * as AwayIntents from "./away/AwayIntents.ts";
import * as AwayIntentRoute from "./away/awayIntentRoute.ts";
import * as AwaySleepRoute from "./away/awaySleepRoute.ts";
import * as AwaySleepBridge from "./away/awaySleepBridge.ts";
import * as CoordinatorPlannedHandover from "./project/CoordinatorPlannedHandover.ts";
import * as LimitHandoffAdapter from "./orchestration-v2/LimitHandoffAdapter.ts";
import * as AuthSessions from "./persistence/AuthSessions.ts";
import * as TemporaryProjects from "./project/TemporaryProjects.ts";
import * as ThreadPullRequestService from "./orchestration-v2/ThreadPullRequestService.ts";
import * as ThreadReportService from "./project/ThreadReportService.ts";
import * as RunFinalizationService from "./orchestration-v2/RunFinalizationService.ts";
import * as ProjectionStoreV2 from "./orchestration-v2/ProjectionStore.ts";
import {
  clearPersistedServerRuntimeState,
  makePersistedServerRuntimeState,
  persistServerRuntimeState,
} from "./serverRuntimeState.ts";
import * as OrchestrationHttp from "./orchestration-v2/http.ts";
import * as ProjectHttp from "./project/http.ts";
import * as NetService from "@specweave-studio/shared/Net";
import * as RelayClient from "@specweave-studio/shared/relayClient";
import { disableTailscaleServe, ensureTailscaleServe } from "@specweave-studio/tailscale";
import { checkPortOwnershipAtStart, tunnelPortIsOwn } from "./tailscalePublish.ts";
import * as ServerActivation from "./serverActivation.ts";

// MCP handoff thread IDs include escaped provenance and can exceed find-my-way's
// 100-character default for one path segment.
const HTTP_ROUTER_CONFIG = {
  maxParamLength: 512,
} as const;

// Effect's default preemptive shutdown waits 20s before finalizing request scopes.
// Studio's primary transport is long-lived WebSocket RPC, whose Effect scope finalizer
// already closes the websocket gracefully. Do not add an artificial drain before
// those finalizers get a chance to run.
const HTTP_PREEMPTIVE_SHUTDOWN_GRACE_MS = 0;
const layerResourceAttribution = ResourceAttribution.layer;
const layerApplicationObservability = Layer.mergeAll(
  EventLoopMonitor.layer,
  // An exit that starts must also finish; see ProcessExitGuard.
  ProcessExitGuard.layer,
  // A full disk stalls the event loop long before writes fail outright, so
  // clients get one storage status instead of a cascade of timeouts.
  DiskSpaceMonitor.layer,
).pipe(Layer.provideMerge(Observability.layer), Layer.provideMerge(layerResourceAttribution));

const layerPtyAdapter = NodePtyAdapter.layer;

const layerServerSettings = ServerSettings.layer.pipe(
  Layer.provide(ServerSecretStore.layer),
  Layer.provideMerge(SqlitePersistence.layerConfigForService),
);

// One guard for file reads, writes, search and review diffs, following the
// provider homes named in settings.
const layerSensitivePaths = WorkspaceSensitivePaths.layer.pipe(Layer.provide(layerServerSettings));

const layerGitVcsDriver = GitVcsDriver.layer.pipe(
  Layer.provide(GitHubCredentials.layer.pipe(Layer.provide(VcsProcess.layer))),
  Layer.provide(layerSensitivePaths),
  Layer.provide(layerServerSettings),
);

const layerNativeTelemetry = NativeTelemetryClient.layer.pipe(
  Layer.provide(ResourceMonitorBinary.layer),
);
const layerDesktopTelemetryReceiver = DesktopTelemetryReceiver.layer.pipe(
  Layer.provideMerge(layerServerSettings),
);

const layerResourceTelemetry = ResourceTelemetry.layer.pipe(
  Layer.provideMerge(layerNativeTelemetry),
  Layer.provideMerge(layerDesktopTelemetryReceiver),
);

const layerHostPowerMonitor = HostPowerMonitor.layer.pipe(
  Layer.provide(layerDesktopTelemetryReceiver),
);

// Reuses DesktopTelemetryReceiverLayerLive: a fresh receiver layer here
// would open a second reader on the desktop telemetry fd.
const layerDesktopAppUpdate = DesktopAppUpdate.layer.pipe(
  Layer.provide(layerDesktopTelemetryReceiver),
);

const layerBackground = BackgroundPolicy.layer.pipe(
  Layer.provide(layerHostPowerMonitor),
  Layer.provideMerge(layerServerSettings),
);

const layerUsage = UsageService.layer.pipe(Layer.provide(layerServerSettings));

const layerResourceDiagnostics = Layer.mergeAll(
  HostResources.layer,
  MemoryGuard.layer,
  AgentMemoryLimit.layer,
  layerResourceTelemetry,
  ProcessDiagnostics.layer.pipe(Layer.provide(layerResourceTelemetry)),
  ProcessResourceMonitor.layer.pipe(Layer.provide(layerResourceTelemetry)),
);

// Machine resource leaderboard (1904). The thread index reads threads and project titles, so
// it is built here, where both exist; the service also needs the preview browsers' owners,
// which `ServerBrowser.layer` provides further down the route graph.
const layerMachineResources = MachineResourceActions.layer.pipe(
  Layer.provideMerge(MachineResources.layer),
  Layer.provide(
    ThreadOwnerIndex.layer.pipe(
      Layer.provide(ThreadManagementService.layer),
      Layer.provide(ProjectStore.layer),
    ),
  ),
  Layer.provide(ProcessRunner.layer),
);

const layerRelayClient = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return RelayClient.layerCloudflared({ baseDir: config.baseDir });
  }),
);

const layerHttpServer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    // Requests that arrive before the routes are attached are answered then, not dropped.
    const createServer = () =>
      holdEarlyHttpRequests(guardHttpResponseWriteErrors(NodeHttp.createServer()));
    return NodeHttpServer.layer(createServer, {
      host: config.host ?? "127.0.0.1",
      port: config.port,
      gracefulShutdownTimeout: HTTP_PREEMPTIVE_SHUTDOWN_GRACE_MS,
      // Negotiate permessage-deflate with clients that offer it; clients
      // that don't still get uncompressed frames on their connection.
      // Context takeover stays enabled (ws default) so the compression
      // window is shared across frames — that also makes small frames cheap
      // to compress, so no size threshold is set (ws only honors
      // `threshold` when context takeover is disabled).
      websocket: { perMessageDeflate: true },
    });
  }),
);

const layerPlatformServices = NodeServices.layer;

const layerPersistence = Layer.empty.pipe(
  Layer.provideMerge(SqlitePersistence.layerConfigForService),
);

const layerVcsDriverRegistry = VcsDriverRegistry.layer.pipe(Layer.provide(VcsProjectConfig.layer));

const layerSourceControlProviderRegistry = SourceControlProviderRegistry.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      AzureDevOpsCli.layer,
      BitbucketApi.layer,
      GitHubCli.layer,
      GitLabCli.layer,
      ForgejoCli.layer,
    ),
  ),
  Layer.provideMerge(layerGitVcsDriver),
  Layer.provideMerge(layerVcsDriverRegistry),
);

const layerRepositoryIdentityResolver = Layer.effect(
  RepositoryIdentityResolver.RepositoryIdentityResolver,
  Effect.gen(function* () {
    const registry = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
    const fileSystem = yield* FileSystem.FileSystem;
    return yield* RepositoryIdentityResolver.make({
      // Pull request and enrichment sweeps resolve every project each minute.
      // On a working Mac 14 of 24 projects had no repository, no remote or no
      // folder at all, and re-asking git about them every minute was 3 in 4 of
      // the server's git spawns. Clone, publish and PR discovery pass
      // `refresh: true`, so they never wait for this.
      negativeCacheTtl: Duration.minutes(5),
      // An unreadable folder still goes to git, which reports why.
      cwdExists: (cwd) => fileSystem.exists(cwd).pipe(Effect.orElseSucceed(() => true)),
      refine: Effect.fn(function* (identity: RepositoryIdentity) {
        const remote = ForgejoCli.parseForgejoRemote(identity.locator.remoteUrl);
        if (
          !remote ||
          !identity.rootPath ||
          (identity.provider !== undefined &&
            identity.provider !== "unknown" &&
            identity.provider !== "forgejo")
        )
          return identity;
        const handle = yield* registry.resolveHandle({
          cwd: identity.rootPath,
          context: {
            provider: { kind: "unknown", name: "Unknown", baseUrl: "" },
            remoteName: identity.locator.remoteName,
            remoteUrl: identity.locator.remoteUrl,
          },
        });
        if (handle.context?.provider.kind !== "forgejo") return identity;
        const baseUrl = handle.context.provider.baseUrl.replace(/\/+$/, "");
        const basePath = new URL(baseUrl).pathname.replace(/^\/+|\/+$/g, "");
        const path =
          !remote.ssh && basePath && remote.path.startsWith(`${basePath}/`)
            ? remote.path.slice(basePath.length + 1)
            : remote.path;
        return { ...identity, provider: "forgejo", webUrl: `${baseUrl}/${path}` };
      }),
    });
  }),
).pipe(Layer.provide(layerSourceControlProviderRegistry), Layer.provide(ProcessRunner.layer));

const layerPullRequestService = PullRequestService.layer.pipe(
  Layer.provide(PullRequestProviderRegistry.layer),
  // Where the viewed-file marks live for a host that keeps none of its own.
  Layer.provide(PullRequestFilesViewed.layer),
  Layer.provide(PullRequestReadCache.layer),
  Layer.provide(layerSourceControlProviderRegistry),
  Layer.provide(SourceControlRateLimit.layer),
);

const layerGitManager = GitManager.layer.pipe(
  // A refused push retries with the gh login named like the repository owner.
  Layer.provide(GitHubCredentials.layer),
  // Per-project git settings resolve the acting thread's project.
  Layer.provide(Layer.merge(ProjectionStoreV2.layer, ProjectStore.layer)),
  Layer.provideMerge(RuntimeLayer.layerProjectSetupScriptRunner),
  Layer.provideMerge(WorktreeSetupTracker.layer),
  Layer.provideMerge(layerGitVcsDriver),
  Layer.provideMerge(layerSourceControlProviderRegistry),
  Layer.provideMerge(TextGeneration.layer.pipe(Layer.provide(layerSourceControlProviderRegistry))),
);

const layerGit = Layer.empty.pipe(
  Layer.provideMerge(layerGitManager),
  Layer.provideMerge(layerGitVcsDriver),
);

const layerGitWorkflow = GitWorkflowService.layer.pipe(
  Layer.provideMerge(layerVcsDriverRegistry),
  Layer.provideMerge(layerGit),
);

const layerSourceControlRepositoryService = SourceControlRepositoryService.layer.pipe(
  Layer.provideMerge(layerGitVcsDriver),
  Layer.provideMerge(layerSourceControlProviderRegistry),
);

const layerDeclaredRepositories = RuntimeLayer.layerDeclaredRepositories.pipe(
  Layer.provide(layerSourceControlRepositoryService),
);

const layerProjectCloneTracker = ProjectCloneTracker.layer.pipe(
  Layer.provide(layerSourceControlRepositoryService),
);

const layerReview = ReviewService.layer.pipe(
  // Registered project roots bound which folders a review diff may read.
  Layer.provide(ProjectStore.layer),
  Layer.provideMerge(layerGitVcsDriver),
  Layer.provideMerge(layerVcsDriverRegistry),
);

const layerVcs = Layer.empty.pipe(
  Layer.provideMerge(VcsProjectConfig.layer),
  Layer.provideMerge(layerVcsDriverRegistry),
  Layer.provideMerge(VcsProvisioningService.layer.pipe(Layer.provide(layerVcsDriverRegistry))),
  Layer.provideMerge(layerGitWorkflow),
  Layer.provideMerge(layerReview),
  Layer.provideMerge(layerSourceControlRepositoryService),
  Layer.provideMerge(layerProjectCloneTracker),
  Layer.provideMerge(VcsStatusBroadcaster.layer.pipe(Layer.provide(layerGitWorkflow))),
);

const layerCheckpointStore = CheckpointStore.layer.pipe(Layer.provide(layerVcsDriverRegistry));

const layerPortScanner = PortScanner.layer.pipe(Layer.provide(ProcessRunner.layer));

const layerTerminal = TerminalManager.layer.pipe(
  Layer.provide(layerPtyAdapter),
  Layer.provide(layerPortScanner),
  Layer.provide(layerNativeTelemetry),
);

const layerPreview = Layer.empty.pipe(
  Layer.provideMerge(PreviewManager.layer),
  Layer.provideMerge(layerPortScanner),
);

const layerDevice = DeviceService.layer.pipe(
  Layer.provide(layerServerSettings),
  Layer.provide(ProcessRunner.layer),
  Layer.provide(NetService.layer),
);

const layerWorkspaceEntries = WorkspaceEntries.layer.pipe(
  Layer.provide(WorkspacePaths.layer),
  Layer.provide(layerSensitivePaths),
);

const layerWorkspaceFileSystem = WorkspaceFileSystem.layer.pipe(
  // Sheets, whiteboards and forms are saved only inside project folders (1728).
  Layer.provide(OfficeWriteRoots.layer),
  Layer.provide(WorkspacePaths.layer),
  Layer.provide(layerWorkspaceEntries),
  Layer.provide(layerSensitivePaths),
);

// The guard is also exposed to the runtime, so a git driver built later (one per
// connection) shares it instead of resolving the protected paths again.
const layerWorkspace = Layer.mergeAll(
  WorkspacePaths.layer,
  layerWorkspaceEntries,
  layerWorkspaceFileSystem,
  // The same instance the file writer holds: the WebSocket layer registers the projects in it.
  OfficeWriteRoots.layer,
).pipe(Layer.provideMerge(layerSensitivePaths));

const layerProjectFaviconResolver = ProjectFaviconResolver.layer.pipe(
  Layer.provide(WorkspacePaths.layer),
  Layer.provide(StudioProjectFileLoader.layer),
);

// The descriptor's `machineResources` capability (1904) reads the settings and the resource
// monitor through `Effect.serviceOption`, which adds no requirement: without these two provided
// here the first build (under `layerAuth`) sees neither and the capability is never offered.
// Both are the same layer values used elsewhere, so the build shares one instance of each.
const layerServerEnvironment = ServerEnvironment.layer.pipe(
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(Layer.merge(layerServerSettings, layerNativeTelemetry)),
);

// The local CLI reaches this service with the credential it publishes, never
// through the database (auth/LocalCliCredential.ts).
const layerAuth = LocalCliCredential.layer.pipe(
  Layer.provideMerge(EnvironmentAuth.layer),
  Layer.provideMerge(layerPersistence),
  Layer.provide(layerServerEnvironment),
  Layer.provide(ServerSecretStore.layer),
);

const layerCloudManagedEndpointRuntime = Layer.mergeAll(
  layerRelayClient,
  CloudManagedEndpointRuntime.layer.pipe(
    Layer.provide(RelayProcessOwnership.layer.pipe(Layer.provide(ProcessRunner.layer))),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(layerRelayClient),
  ),
);

// Webhook URLs go through the relay only when the managed tunnel it forwards
// to is configured; otherwise clients show the environment-relative path.
const layerScheduledTaskWebhookOrigin = Layer.effect(
  ScheduledTaskWebhookOrigin,
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    // The reference holds an effect so each read sees the current link state.
    return Effect.gen(function* () {
      const [relayUrl, tunnelConfig] = yield* Effect.all([
        secrets.get(RELAY_URL_SECRET),
        secrets.get(CLOUD_ENDPOINT_RUNTIME_CONFIG),
      ]).pipe(Effect.orElseSucceed(() => [Option.none(), Option.none()] as const));
      if (
        Option.isNone(relayUrl) ||
        Option.isNone(tunnelConfig) ||
        teamRulesReachRefusal(yield* currentTeamRules, "webhooks") !== null
      ) {
        return { relayHookBaseUrl: null };
      }
      const config = decodeRuntimeConfig(new TextDecoder().decode(tunnelConfig.value));
      return {
        relayHookBaseUrl: relayHookBaseUrl({
          relayUrl: new TextDecoder().decode(relayUrl.value),
          tunnelName: Option.isSome(config) ? config.value.tunnelName : undefined,
        }),
      };
    });
  }),
);

// Live document sessions (1480): one registry for the windows' calls and the agents' sheet tools.
const layerDocumentSession = DocumentSession.layer.pipe(
  Layer.provide(layerWorkspaceFileSystem),
  Layer.provide(OfficeWriteRoots.layer),
);

const layerOrchestrationV2Runtime = RuntimeLayer.layerProduction.pipe(
  Layer.provide(GitHubCredentials.layer.pipe(Layer.provide(VcsProcess.layer))),
  Layer.provide(layerRepositoryIdentityResolver),
  Layer.provide(layerDocumentSession),
  Layer.provide(layerScheduledTaskWebhookOrigin),
  Layer.provide(ProviderEventIngestor.layerAnalytics),
  Layer.provide(ProviderEventIngestor.layerFailureReports),
  Layer.provide(layerCheckpointStore),
  Layer.provide(layerGitWorkflow),
  Layer.provide(ResourceCleanupService.layer),
  Layer.provide(InactiveThreadArchiveGuard.layer.pipe(Layer.provide(ProjectionStoreV2.layer))),
  Layer.provide(
    RunFinalizationService.layerObserver.pipe(
      Layer.provide(ProjectionStoreV2.layer),
      Layer.provide(layerPullRequestService),
      Layer.provide(RuntimeLayer.layerProjectService),
    ),
  ),
);

const layerOrchestrationApplication = CheckpointDiffQuery.layer.pipe(
  Layer.provideMerge(layerCheckpointStore),
  Layer.provideMerge(layerOrchestrationV2Runtime),
);

// Automatic thread settlement (#8600): a server-owned sweep evaluates
// inactivity and merged pull requests, then settles through the orchestrator
// so every client sees the same shelf.
const layerThreadSettlementWorker = Layer.effectDiscard(
  ThreadSettlementService.make.pipe(Effect.flatMap((service) => service.start())),
).pipe(
  Layer.provide(layerPullRequestService),
  Layer.provide(ProjectionStoreV2.layer),
  Layer.provide(RuntimeLayer.layerEventSink),
);

// When a thread finishes: leave its branch, open a pull request, or merge it.
const layerThreadFinishActionWorker = Layer.effectDiscard(
  ThreadFinishActionService.make.pipe(Effect.flatMap((service) => service.start())),
).pipe(
  Layer.provide(IdAllocator.layer),
  Layer.provide(layerPullRequestService),
  Layer.provide(ProjectionStoreV2.layer),
  Layer.provide(RuntimeLayer.layerEventSink),
);

const layerThreadPullRequestWorker = Layer.effectDiscard(
  ThreadPullRequestService.make.pipe(Effect.flatMap((service) => service.start())),
).pipe(Layer.provide(layerPullRequestService));

// Files a finished worker's long report beside the SpecWeave increment it worked on.
const layerThreadReportFiling = Layer.effectDiscard(ThreadReportService.startReportFiling).pipe(
  Layer.provide(
    ThreadReportService.layer.pipe(
      Layer.provide(Layer.merge(ProjectionStoreV2.layer, ProjectStore.layer)),
    ),
  ),
);

const layerProviderInstallationRefresh = Layer.effectDiscard(
  Effect.gen(function* () {
    const antigravity = yield* AntigravityInstallation.AntigravityInstallation;
    const codex = yield* CodexInstallation.CodexInstallation;
    const instances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
    const providers = yield* ProviderRegistry.ProviderRegistry;
    yield* Stream.merge(
      antigravity.changes.pipe(
        Stream.changesWith((a, b) => a.installedVersion === b.installedVersion),
        Stream.drop(1),
      ),
      codex.changes.pipe(
        Stream.changesWith((a, b) => a.installedVersion === b.installedVersion),
        Stream.drop(1),
      ),
    ).pipe(
      Stream.runForEach((state) =>
        instances.listInstances.pipe(
          Effect.flatMap((entries) =>
            Effect.forEach(
              entries.filter((instance) => instance.driverKind === state.driver),
              (instance) => providers.refreshInstance(instance.instanceId),
              { discard: true },
            ),
          ),
        ),
      ),
      Effect.forkScoped,
    );
  }),
);

// The one Persi per Connect account (1448 T-14): one engine and one set of peer
// states for the peer route, the linked-sync loop and the owner's switch.
const layerPersonalShareProvided = RuntimeLayer.layerPersonalShare.pipe(
  Layer.provide(HandoffPeers.layer),
  Layer.provide(RemoteWorkers.layerFleetWorkers),
);

// Automatic coordinator takeover, coordinator side: the lease loop and the
// release guard ProjectLink's handlers call before a change. One value, so the
// reactor and the handlers share one instance.
const layerCoordinatorLease = CoordinatorLease.layer.pipe(
  Layer.provide(HandoffPeers.layer),
  Layer.provide(Layer.merge(RemoteWorkers.layerFleetWorkers, ProjectionStoreV2.layer)),
);

// One instance each: the integrations below and the writing style learner share them.
const layerGoogleAccount = GoogleAccountService.layer.pipe(Layer.provide(GoogleApi.layer));
const layerSlackAccount = SlackAccountService.layer.pipe(Layer.provide(SlackApi.layer));
// Reference my writing style (1903): learns from sent Gmail and the owner's Slack messages.
// Google and Slack are merged too; settings and projects are the same layer values as below,
// so each is built once (layers are shared by value).
const layerWritingStyle = WritingStyleService.layer.pipe(
  Layer.provideMerge(Layer.merge(layerGoogleAccount, layerSlackAccount)),
  Layer.provide(Layer.merge(layerServerSettings, ProjectStore.layer)),
);

const layerRuntimeCoreDependenciesBase = Layer.mergeAll(
  AgentAwarenessRelay.layer,
  // Coordinator workers on the owner's other machines: grants, follower and their renewal.
  RemoteWorkers.layerFleetWorkers,
  // Limit handoff reads the machines above; they are built on the runtime it lives in.
  // Its moves are handoff mode's (without the adapter nothing would ever move).
  MachineLimitHandoff.layerFleet.pipe(
    Layer.provide(LimitHandoffAdapter.layer),
    // The adapter asks a machine what it would run a track's thread on.
    Layer.provide(HandoffPeers.layer),
    // Last: the peers above reach the machines through the same fleet workers.
    Layer.provide(RemoteWorkers.layerFleetWorkers),
  ),
  MachineLimitHandoff.layerRpcHandlers,
  // Interrupts the work of a machine revoked here once its grace has passed.
  WorkGrantRevokeSweeper.layer,
  // Keeps machine nicknames the same on every paired machine.
  MachineNicknameSync.layer.pipe(Layer.provide(FleetTargets.layer)),
  // Keeps the shared model setup the same on every paired machine (1711).
  SharedModelSetupSync.layer.pipe(Layer.provide(FleetTargets.layer)),
  // Tells paired machines which Claude account each session owner id is (1572).
  ClaudeOwnerSync.layer.pipe(
    Layer.provide(FleetTargets.layer),
    Layer.provide(ClaudeOwnerSync.storeLayer),
  ),
  // A machine nobody named yet takes the chip in its computer name ("M5").
  MachineDefaultName.layer.pipe(Layer.provide(FleetTargets.layer)),
  // Asks Studio Connect to deliver webhooks it held while this environment was offline.
  HeldHooksWaker.layer,
  InactiveThreadArchive.layerStart.pipe(
    // Same canonical layer object as the orchestration runtime; memoization shares its clock.
    Layer.provide(Scheduler.layer),
    Layer.provide(ProjectionStoreV2.layer),
    Layer.provide(ProjectStore.layer),
    Layer.provide(ThreadManagementService.layer),
  ),
  // Renames threads an earlier build imported with a harness line as their title.
  ImportedThreadTitleRepair.layerStart.pipe(
    Layer.provide(ThreadManagementService.layer),
    Layer.provide(RuntimeLayer.layerEventSink),
  ),
  layerThreadSettlementWorker,
  layerThreadFinishActionWorker,
  // Handoff mode: leases, checkpoints after each turn and while a turn runs long.
  // Serves the checkpoint Claude awaits before an Agent launch (same layer as the adapters').
  Layer.effectDiscard(HandoffModeReactor.start).pipe(
    Layer.provide(SubagentLaunchCheckpoints.layer),
    Layer.provide(layerCoordinatorLease),
  ),
  layerCoordinatorLease,
  // Every machine runs its own coordinator: bindings from before become active, once, at start.
  EqualCoordinatorMigration.layer.pipe(Layer.provide(CoordinatorStandbyStore.layer)),
  // Suggested next prompts: Claude's own (same offers layer as the adapters') or generated.
  Layer.effectDiscard(PromptSuggestionReactor.start).pipe(Layer.provide(PromptSuggestions.layer)),
  // Reviews a finished feature on another model family, when the project turns that on.
  Layer.effectDiscard(AdversarialReviewReactor.start).pipe(
    Layer.provide(Layer.mergeAll(RuntimeLayer.layerEventSink, IdAllocator.layer)),
  ),
  // Records a routine turn that fails after its message was dispatched.
  Layer.effectDiscard(ScheduledTaskRunReactor.start),
  // Wakes the thread that launched a worker on this machine when the worker's run ends.
  Layer.effectDiscard(LaunchedWorkerWake.start),
  // Tells a thread when its command was ended for passing the agent memory limit,
  // and stops programs that idle or finished threads left running.
  Layer.effectDiscard(AgentProcessWatchers.start),
  // Starts the background checks of whether iOS Simulators and Xcode builds run here, which machines report to each other.
  Layer.effectDiscard(
    Effect.map(HostProcessPlatform, (platform) => {
      if (platform === "darwin") startDeveloperToolChecks();
    }),
  ),
  // Handoff moves between machines; the receiver also serves the peer route.
  HandoffMoves.layerFleet.pipe(
    Layer.provideMerge(HandoffReceiver.layer),
    // A hand off batch sends project folder work with Sync's own extras.
    Layer.provide(
      HandoffBatch.folderWorkLayer.pipe(
        Layer.provide(ProjectSyncExtras.layer.pipe(Layer.provideMerge(ProjectSync.layer))),
        Layer.provide(HandoffPeers.layer),
        Layer.provide(RemoteWorkers.layerFleetWorkers),
      ),
    ),
    // One store for both: the moves' records and the receiver's verdicts share a file.
    Layer.provide(HandoffTransferStore.layer),
    Layer.provide(Layer.merge(RemoteWorkers.layerFleetWorkers, ProjectionStoreV2.layer)),
  ),
  DocumentSessionRpc.layerRpcHandlers.pipe(Layer.provideMerge(layerDocumentSession)),
  // Project sync (1390): its handlers, and the receiver the peer route lands extras with.
  ProjectSyncRpc.layerRpcHandlers.pipe(
    Layer.provideMerge(ExtrasReceiver.layer),
    Layer.provideMerge(HandoffBatch.folderWorkReceiverLayer),
    Layer.provide(ProjectSyncExtras.layer.pipe(Layer.provideMerge(ProjectSync.layer))),
    Layer.provide(HandoffPeers.layer),
    Layer.provide(RemoteWorkers.layerFleetWorkers),
  ),
  // Folder copy: the source's line to a copy's destination machine, for secrets sent sealed.
  SealedSecretsPeer.layer.pipe(Layer.provide(RemoteWorkers.layerFleetWorkers)),
  // Away mode: the read-only preflight, and access requests between machines.
  // Its RPC handlers live here for the reason the computer-use ones do (see below).
  AwayRpc.layerRpcHandlers.pipe(
    // Leaving and Bring back (AwayRunner); routine transfer also serves the target's route.
    Layer.provideMerge(AwayRunner.layer),
    Layer.provideMerge(ScheduledTaskTransfer.layer),
    Layer.provideMerge(AwayPlanner.layer),
    Layer.provideMerge(AwayAccess.layer.pipe(Layer.provide(FleetTargets.layer))),
    // The same layers as the intents loop below and the moves' receiver, so one of each.
    Layer.provide(
      Layer.merge(AwayIntents.layer, CoordinatorPlannedHandover.layer).pipe(
        Layer.provide(HandoffReceiver.layer),
        Layer.provide([CoordinatorStandbyStore.layer, HandoffPeers.layer, layerCoordinatorLease]),
        Layer.provide(RemoteWorkers.layerFleetWorkers),
      ),
    ),
    Layer.provide(Layer.merge(RemoteWorkers.layerFleetWorkers, ProjectionStoreV2.layer)),
    // The same bridge value as the sleep trigger's below, so one instance (Bring back's wake check).
    Layer.provide(AwaySleepBridge.layer),
  ),
  // Away mode: the planned coordinator handover, and the away intents a
  // sleeping machine leaves here; their routes serve the target's side.
  AwayIntents.layerLoop.pipe(
    Layer.provideMerge(AwayIntents.layer),
    // The lid-close trigger: the desktop main process reports sleep and wake here.
    Layer.provideMerge(AwaySleepRoute.layer.pipe(Layer.provide(ProjectionStoreV2.layer))),
    Layer.provideMerge(CoordinatorPlannedHandover.layer),
    Layer.provide(HandoffReceiver.layer),
    Layer.provide([CoordinatorStandbyStore.layer, HandoffPeers.layer, layerCoordinatorLease]),
    Layer.provide(Layer.merge(RemoteWorkers.layerFleetWorkers, ProjectionStoreV2.layer)),
    Layer.provide(AwaySleepBridge.layer),
  ),
  // Linked copies kept in step between machines without an open app window:
  // the peer route's side, and the loop that drives the pairs this server owns.
  LinkedMemoryPeers.layerReceiver,
  // Answers the personal-share path and links the one Persi; PersonalShare reads its states.
  layerPersonalShareProvided,
  // One permit registry shared by owner RPCs and the paired delivery route.
  PersonalContinuation.layer.pipe(
    Layer.provide(HandoffPeers.layer),
    Layer.provide(
      Layer.mergeAll(
        RemoteWorkers.layerFleetWorkers,
        ProjectAdmission.layer,
        ProjectionStoreV2.layer,
        RuntimeLayer.layerEventSink,
        CommandReceiptsV2.layer,
        EventStoreV2.layer,
      ),
    ),
  ),
  CoordinatorMessageReceiver.layerLive.pipe(Layer.provide(ThreadManagementService.layer)),
  LinkedPeerRoute.layer.pipe(
    Layer.provide(layerCoordinatorLease),
    // Confirms a takeover with the copy that took over before this one gives way.
    Layer.provide(HandoffPeers.layer),
    Layer.provide(Layer.merge(RemoteWorkers.layerFleetWorkers, ProjectionStoreV2.layer)),
  ),
  Layer.effectDiscard(LinkedPeerSync.start).pipe(
    Layer.provide(layerPersonalShareProvided),
    Layer.provide(
      CoordinatorMessageOutbox.layerLive.pipe(
        Layer.provide(HandoffPeers.layer),
        Layer.provide(RemoteWorkers.layerFleetWorkers),
        // Names the start message of a woken run (1427 AC-14).
        Layer.provide(ThreadManagementService.layer),
      ),
    ),
    Layer.provide(
      LinkedPeerSync.layer.pipe(
        // Releases a standby before a copy that was taken over from gives way.
        Layer.provide(layerCoordinatorLease),
        // Which side drives each personal pair, from the grants each side stores.
        Layer.provide(layerPersonalShareProvided),
        Layer.provide(HandoffPeers.layer),
        Layer.provide(Layer.merge(RemoteWorkers.layerFleetWorkers, ProjectionStoreV2.layer)),
      ),
    ),
  ),
  // Ends runs a provider finished but never reported ended (stuck Working),
  // and runs nothing drives any more (their session ended or nobody reads
  // their provider events).
  Layer.effectDiscard(
    StaleRunWatchdog.make.pipe(Effect.flatMap((watchdog) => watchdog.start())),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(ProjectionStoreV2.layer, RuntimeLayer.layerEventSink, IdAllocator.layer),
    ),
  ),
  // Settles provider-native subagents whose provider process is gone, and
  // tells their parent which ones an outage interrupted.
  Layer.effectDiscard(
    StrandedSubagents.make.pipe(Effect.flatMap((sweeper) => sweeper.start())),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(ProjectionStoreV2.layer, RuntimeLayer.layerEventSink, IdAllocator.layer),
    ),
  ),
  // Closes nodes and items a provider left open on runs that ended.
  Layer.effectDiscard(
    LeakedNodeSettlement.make.pipe(Effect.flatMap((sweeper) => sweeper.start())),
  ).pipe(Layer.provide(Layer.mergeAll(RuntimeLayer.layerEventSink, IdAllocator.layer))),
  // Deletes projects that scripts made with temporary tokens once the token ends.
  Layer.effectDiscard(
    TemporaryProjects.make.pipe(Effect.flatMap((sweeper) => sweeper.start())),
  ).pipe(Layer.provide(Layer.merge(ProjectionStoreV2.layer, AuthSessions.layer))),
  // Settings > Machines > Storage uses the sweeps' own cleanup service: never a second sweeper.
  StorageCleanupRpc.layerRpcHandlers.pipe(
    Layer.provideMerge(StorageCleanup.layerStart),
    Layer.provide(BackupRetention.layer.pipe(Layer.provide(ProcessRunner.layer))),
    Layer.provide(ProjectionStoreV2.layer),
  ),
  // Cloud environments (1648): Settings > Machines, the VM broker's service, idle sleep.
  Layer.mergeAll(CloudEnvironmentsRpc.layerRpcHandlers, CloudEnvironments.layerIdleSweep).pipe(
    Layer.provideMerge(CloudEnvironments.layer),
    Layer.provide(RemoteWorkers.layerFleetWorkers),
  ),
  // Workspaces of projects with no folder move to the visible ~/Persi/Projects (1729).
  Layer.effectDiscard(ManagedWorkspaceStartup.start),
  // After an app update, installs missing machine tools once the machine is quiet.
  ReadinessSweep.layerStart,
  // Deletes superseded event history every six hours, never during an update.
  StorageMaintenance.layerStart,
  // Unsent drafts of deleted threads and projects.
  ComposerDrafts.layerCleanup.pipe(Layer.provide(ProjectionStoreV2.layer)),
  layerThreadPullRequestWorker,
  layerThreadReportFiling,
  Layer.effectDiscard(
    Effect.gen(function* () {
      const service = yield* PullRequestSyncReactor.PullRequestSyncReactor;
      yield* service.start();
    }),
  ).pipe(
    Layer.provideMerge(PullRequestSyncReactor.layer),
    Layer.provide(layerPullRequestService),
    Layer.provide(ProjectionStoreV2.layer),
  ),
  Layer.effectDiscard(
    Effect.gen(function* () {
      const service = yield* PullRequestWatchReactor.PullRequestWatchReactor;
      yield* service.start();
    }),
  ).pipe(
    Layer.provide(PullRequestWatchReactor.layer),
    Layer.provide(layerPullRequestService),
    Layer.provide(ProjectionStoreV2.layer),
  ),
  Layer.effectDiscard(
    Effect.gen(function* () {
      const service = yield* ClaudeIdleCompactionReactor.ClaudeIdleCompactionReactor;
      yield* service.start();
    }),
  ).pipe(
    Layer.provide(ClaudeIdleCompactionReactor.layer),
    Layer.provide(ThreadManagementService.layer),
  ),
  // A thread on Full access never waits on a prompt from a turn that started stricter.
  Layer.effectDiscard(
    Effect.gen(function* () {
      const service = yield* FullAccessApprovals.FullAccessApprovals;
      yield* service.start();
    }),
  ).pipe(Layer.provide(FullAccessApprovals.layer), Layer.provide(ThreadManagementService.layer)),
  // Talks to a project coordinator from Telegram; polls outbound only.
  Layer.effectDiscard(
    Effect.gen(function* () {
      const service = yield* TelegramChannel.TelegramChannel;
      yield* service.start();
    }),
  ).pipe(Layer.provideMerge(TelegramChannel.layer), Layer.provide(TelegramBotApi.layer)),
  VoiceLive.layer, // Voice for Persi from the phone, CarPlay and Siri (1690).
  // Status page checks: public provider feeds and this host's services, in the background.
  StatusMonitor.layerStart.pipe(
    Layer.provideMerge(StatusMonitor.layer.pipe(Layer.provide(ProjectionStoreV2.layer))),
  ),
  // Read-only Gmail, Calendar and Drive for the projects the person turns them on for; the
  // assistant's daily briefing; prompt cleanup of stale Gmail send-approval snapshots.
  Layer.effectDiscard(
    Effect.all(
      [
        AideBriefingSetup.start,
        GoogleSendApproval.startSendApprovalCleanup,
        // A project whose memory has grown large gets its weekly consolidation routine.
        MemoryDreamSetup.start,
      ],
      { discard: true },
    ),
  ).pipe(
    Layer.provideMerge(layerGoogleAccount),
    Layer.provide(ThreadManagementService.layer),
    Layer.provide(ProjectionStoreV2.layer),
    Layer.provide(RuntimeLayer.layerEventSink),
  ),
  // Slack (1769): search, read and approved sends in the person's own workspace, for the
  // projects they turn it on for. Its RPC handlers are registered here, not in ws.ts.
  // The frozen copies behind send cards go when their card closes or after two days.
  Layer.merge(
    SlackAccountService.layerRpcHandlers,
    Layer.effectDiscard(SlackSendCards.startSendApprovalCleanup),
  ).pipe(
    Layer.provideMerge(SlackSendApproval.layer),
    Layer.provideMerge(layerSlackAccount),
    Layer.provide(ProjectionStoreV2.layer),
    Layer.provide(RuntimeLayer.layerEventSink),
  ),
  // Its RPC handlers are registered here, not in ws.ts, for the same reason as Slack's.
  WritingStyleService.layerRpcHandlers,
  // Persi Jarvis's local speech model (1923): downloads only on the owner's click, one at a time.
  SpeechModelService.layerRpcHandlers.pipe(Layer.provide(SpeechModelService.layer)),
  // Subscribes to `account.rate-limits.updated` so usage bars track live
  // telemetry instead of waiting for the next status probe.
  ProviderUsageLimitsIngestion.layer,
  // Quota over time for burn rates and run-out estimates on the pooled limits view,
  // and the opt-in team summary (0898) that reads it. Its RPC handlers are
  // registered here, not in ws.ts, which sits at TypeScript's instantiation limit;
  // connections read handlers from the request context.
  // The same goes for the per-machine usage report, which reads the history
  // for accounts seen before it kept its own record.
  // And for the delivered report (1456), which ties the same costs to increments.
  Layer.mergeAll(
    TeamUsageReporter.layerRpcHandlers,
    UsageMachineReport.layerRpcHandlers,
    UsageDeliveredReport.layerRpcHandlers,
  ).pipe(
    Layer.provideMerge(TeamUsageReporter.layer),
    Layer.provideMerge(UsageMachineReport.layer),
    Layer.provideMerge(UsageDeliveredReport.layer),
    Layer.provideMerge(UsageLimitHistory.layer),
  ),
  // What each subscription window had used when it reset, kept for a year.
  UsageResetLedger.layer,
  // Phone reminders two days and one day before a banked full reset expires (1558).
  FullResetReminders.layer,
  // Posts announcing a limits reset, read from the public feed every half hour.
  ResetAnnouncementMonitor.layerStart.pipe(Layer.provideMerge(ResetAnnouncementMonitor.layer)),
  layerProviderInstallationRefresh,
  // Looks for installed agents once at start, and turns on the signed-in ones nobody decided on.
  ProviderDiscovery.layer,
  // The assistant's "Use all my projects" button (1687) needs the same
  // ProjectActionRequests and ProjectService instances layerOrchestrationApplication provides below.
  Layer.merge(ReplayMarkers.layer, AssistantReachRpc.layerRpcHandlers),
  // Skill evals (1928): one run tracker for every connection.
  SkillEvalsRpc.layerRpcHandlers,
).pipe(
  // Core Services
  Layer.provideMerge(layerOrchestrationApplication),
  Layer.provideMerge(RuntimeLayer.layerEventInfrastructure),
  Layer.provideMerge(
    Layer.mergeAll(ProjectStore.layer, ProjectionStoreV2.layer, ThreadSearch.layer),
  ),
  Layer.provideMerge(layerServerSettings),
  // The asset route uses the registry's GitHub credential for private PR media.
  Layer.provideMerge(layerSourceControlProviderRegistry),
  Layer.provideMerge(GitHubCli.layer),
  Layer.provideMerge(layerGit),
  Layer.provideMerge(layerVcs),
  Layer.provideMerge(Layer.mergeAll(layerTerminal, layerPreview, layerDevice)),
  Layer.provideMerge(layerPersistence),
  // Both read a user-owned file out of the state directory and stream changes
  // to clients; neither depends on the other.
  Layer.provideMerge(
    Layer.mergeAll(
      Keybindings.layer,
      EnvironmentTheme.layer,
      StudioMods.layer,
      UsageLimitSources.layer,
    ),
  ),
  Layer.provideMerge(
    StudioCapacity.layerLive.pipe(
      Layer.provide(layerServerSettings),
      Layer.provide(StudioNativeRoute.layer),
    ),
  ),
  Layer.provideMerge(ProviderRegistry.layer),
  // The search for installed agents: the registry answers clients from it.
  Layer.provideMerge(ProviderDiscovery.layerSearch.pipe(Layer.provide(layerServerSettings))),
  // The instance registry is the new routing keystone — text generation,
  // adapter lookup, and runtime ingestion all resolve `ProviderInstanceId`
  // through this layer. Built-in drivers come from `BUILT_IN_DRIVERS`;
  // `providerInstances` hydration merges `settings.providers.<kind>`
  // with explicit `providerInstances` entries on boot.
  Layer.provideMerge(ProviderInstanceRegistryHydration.layer),
  // Gives agents, terminals and git the saved or copied GitHub token when it is the chosen
  // one. Built before the provider instances, so their first spawn already sees it.
  Layer.provideMerge(GitHubSpawnEnvironmentSync.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      AntigravityInstallation.AntigravityInstallation.layer,
      CodexInstallation.CodexInstallation.layer,
    ),
  ),
);

const layerRuntimeCoreDependencies = layerRuntimeCoreDependenciesBase.pipe(
  Layer.provideMerge(layerPtyAdapter),
  // Search, prepare, status inspection, and turn launch share one registry
  // cache so every client and provider instance sees the same prepared agents.
  Layer.provideMerge(AcpRegistryCatalog.layer.pipe(Layer.provide(layerServerSettings))),
  // Shared native/canonical NDJSON writers used by both the per-instance
  // V2 drivers and the orchestration runtime. Provide resource attribution so
  // the rewritten telemetry pipeline can account for logical NDJSON writes.
  // Provided once at the runtime level so every consumer sees the same
  // logger instances.
  // `ModelManifest.layer` is the legacy-model classification data, refreshed
  // from the repo's `model-manifest.json` on `main` and applied by the
  // Codex/Claude drivers.
  Layer.provideMerge(
    Layer.mergeAll(ProviderEventLoggers.layer, ModelManifest.layer, ResetCreditCoordinator.layer),
  ),
  // `OpenCodeDriver.create()` yields `OpenCodeRuntime`; previously the old
  // `ProviderRegistry.layer` pulled `OpenCodeRuntimeLive` in for itself, but
  // the rewritten registry reads snapshots off the instance registry and
  // no longer transitively provides it. Exposing it at the runtime level
  // keeps a single Live for all opencode consumers.
  Layer.provideMerge(OpenCodeRuntime.layer.pipe(Layer.provide(OpenCodeServerLedger.layer))),
  Layer.provideMerge(layerWorkspace),
  Layer.provideMerge(ProjectEnrichmentService.layer),
  Layer.provideMerge(Layer.mergeAll(NativeAppIconResolver.layer, layerProjectFaviconResolver)),
  // Finds a repository a project declares on this machine, for launches and thread adds.
  Layer.provideMerge(layerDeclaredRepositories),
  // Built before layerDeclaredRepositories, which builds the one shared ProjectWorkspaceService:
  // that service looks for the writing style once, when it is built, for its project context.
  Layer.provideMerge(layerWritingStyle),
  Layer.provideMerge(layerRepositoryIdentityResolver),
  Layer.provideMerge(layerServerEnvironment),
  // Who may run work here, from other machines: read by /mcp sign-in, the
  // thread tools and Settings, so it sits under all of them.
  // Coordinator epochs claimed here after an automatic takeover, read by the same tools.
  Layer.provideMerge(Layer.merge(WorkGrants.layer, WorkerEpochStore.layer)),
  // Which of those machines may read the owner's mail, calendar and files here.
  Layer.provideMerge(PersonalDataAccess.layer),
  Layer.provideMerge(layerAuth),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      CloudCliTokenManager.layer.pipe(
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(ExternalLauncher.layer),
      ),
      layerCloudManagedEndpointRuntime,
    ),
  ),
);

const layerRuntimeDependencies = layerRuntimeCoreDependencies.pipe(
  // Misc.
  Layer.provideMerge(layerBackground),
  Layer.provideMerge(layerResourceDiagnostics),
  Layer.provideMerge(layerUsage),
  Layer.provideMerge(TraceDiagnostics.layer),
  Layer.provideMerge(AnalyticsService.layer),
  Layer.provideMerge(CrashReporter.layer.pipe(Layer.provide(layerServerSettings))),
  Layer.provideMerge(ExternalLauncher.layer),
  Layer.provideMerge(RemoteOpenTargets.layer),
  Layer.provideMerge(DirectEndpoints.layer),
  Layer.provideMerge(ServerLifecycleEvents.layer),
  // One hold for the whole service: the update drain sets it, and the
  // orchestrator, schedulers, pollers and terminals read it.
  Layer.provideMerge(ServiceUpdateHold.layer),
  // Folder copies in flight: the handoff service registers them, a normal update waits for them.
  Layer.provideMerge(FolderWork.layer),
  // What a forced update closed, so it is asked again after the update: the drain
  // records it, the reopen worker and restart continuations read it.
  Layer.provideMerge(ServiceUpdateClosedQuestions.layer),
  // The desktop app's host stream and the computer_* MCP tools share one broker. Its RPC
  // handlers live here because connections read handlers from the request context, and
  // registering them in ws.ts pushed its handler graph past TypeScript's instantiation limit.
  Layer.provideMerge(ComputerUseBroker.layerRpcHandlers),
  // Registered here for the same reason; they read the grants and labels from the request context.
  Layer.provideMerge(PersonalDataStatus.layerRpcHandlers),
  Layer.provideMerge(AppVersionsRpc.layerRpcHandlers),
  Layer.provideMerge(CoordinatorMessageRpc.layerRpcHandlers),
  Layer.provideMerge(ComputerUseBroker.layer),
  Layer.provide(NetService.layer),
);
const layerCommandReadiness = HttpRouter.middleware(
  (httpEffect) =>
    Effect.flatMap(ServerRuntimeStartup.ServerRuntimeStartup, (startup) =>
      startup.awaitCommandReady.pipe(Effect.orDie, Effect.andThen(httpEffect)),
    ),
  { global: true },
);

// Preserve the complete inferred WebSocket dependency contract at the route boundary.
export interface WebSocketRouteLayer extends Layer.Layer<
  Layer.Success<typeof Ws.layer>,
  Layer.Error<typeof Ws.layer>,
  Layer.Services<typeof Ws.layer>
> {}
const layerWebSocketRoutes: WebSocketRouteLayer = Ws.layer;

// The route graph's requirements are exact (ws.layer-types.ts asserts it), but the Effect
// language service reads them as `any` when the checker that owns this file resolves
// them before ws.ts and the MCP toolkits, which depends on how files split across
// `--checkers`. main shows the same diagnostics with `--checkers 1`.
// @effect-diagnostics-next-line anyUnknownInErrorContext:off
const layerMakeRoutes = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.layer(EnvironmentHttpApi).pipe(
      Layer.provide(AuthHttp.layer),
      Layer.provide(McpOAuthHttp.layer.pipe(Layer.provide(McpOAuth.layer))),
      Layer.provide(CloudHttp.layer),
      Layer.provide(OrchestrationHttp.layer),
      Layer.provide(PullRequestHttp.layer),
      Layer.provide(ProjectHttp.layer),
      Layer.provide(ServerHttp.layerServerEnvironmentHttpApi),
      Layer.provide(
        Layer.mergeAll(
          StudioHttp.layer,
          StudioFleetHttp.layer.pipe(
            Layer.provide(FleetWorkers.workerLayer.pipe(Layer.provide(ProcessRunner.layer))),
            Layer.provide(FleetSkills.fleetSkillsLayer.pipe(Layer.provide(ProcessRunner.layer))),
          ),
        ),
      ),
      Layer.provide(DeviceSignInHttp.layer),
      Layer.provide(ConnectDevicesHttp.layer),
      Layer.provide(WebhookRoute.layer.pipe(Layer.provide(RelayDeliveryProof.layer))),
      Layer.provide(AuthHttp.layerAuthenticatedAuth),
      // API payloads are small; the routes below that take more set their own limits.
      Layer.provide(layerApiBodyLimit),
    ),
    ServerHttp.layerOtlpTracesProxyRoute,
    ServerHttp.layerAssetRoute,
    Layer.mergeAll(
      ShareLinkHttp.layer,
      BundleViewHttp.layer,
      SnapshotViewHttp.layer.pipe(Layer.provide(SnapshotStore.layer)),
    ),
    ServerHttp.layerAttachmentUploadRoute,
    FolderTransferRoute.layer,
    HandoffRoute.layer,
    AwayAccessRoute.layer,
    CloudEnvironmentsBroker.routeLayer,
    AwayIntentRoute.layer,
    AwayHandoverRoute.layer,
    AwayRoutinesRoute.layer,
    AwayReturnRoute.layer.pipe(Layer.provide(ProjectionStoreV2.layer)),
    AwaySleepRoute.routesLayer,
    CoordinatorSuspendRoute.layer,
    MachineNicknameSync.routeLayer,
    SharedModelSetupSync.routeLayer,
    VoiceLive.syncRouteLayer, // Live voice key and preferences between paired machines (1719).
    ClaudeOwnerSync.routeLayer.pipe(Layer.provide(ClaudeOwnerSync.storeLayer)),
    WindowVouchHttp.routeLayer,
    GitHubCredentialRoute.routeLayer,
    GoogleOAuthRoute.layer,
    // Slack's sign-in callback beside Google's picker, as one entry (see the note below).
    Layer.merge(GoogleOAuthRoute.pickerLayer, SlackOAuthRoute.layer),
    DeviceHubProxy.layer,
    ServerBrowserStream.routeLayer,
    // Routes that answer only the desktop app, as one entry: this list is at the
    // length where one more item makes the checker lose the services it has been given.
    Layer.mergeAll(
      ScreenShareHttp.routeLayer,
      LooseFileGrantHttp.routeLayer,
      LiveSelectionHttp.routeLayer.pipe(Layer.provide(layerServerSettings)),
      // Ask Persi (1884): config, session grant, turn stream, decide and hand-off.
      LiveAgentHttp.layer.pipe(Layer.provide(layerServerSettings)),
    ),
    BrowserExtension.routeLayer,
    ServerHttp.layerStaticAndDevRoute,
    // @effect-diagnostics-next-line anyUnknownInErrorContext:off
    layerWebSocketRoutes,
  ),
  // The MCP session registry is provided globally (shared with V2 provider
  // sessions) rather than inline here. The orchestrator toolkit resolves
  // delegation targets through the same live adapter facade the V2
  // orchestrator uses, so MCP capability reporting can never drift from
  // what dispatch can actually serve.
  // @effect-diagnostics-next-line layerMergeAllWithDependencies:off
  McpHttpServer.layer.pipe(
    Layer.provide(ProviderAdapterRegistry.layerFromProviderInstanceRegistry),
    Layer.provide(McpOAuth.layerMcpClientAuthenticator),
  ),
).pipe(
  // Draft revisions and installation writes must serialize across WebSocket clients.
  Layer.provide(
    CoordinatorMessageOutbox.layerLive.pipe(
      Layer.provide(HandoffPeers.layer),
      Layer.provide(RemoteWorkers.layerFleetWorkers),
      Layer.provide(ThreadManagementService.layer),
    ),
  ),
  Layer.provide(SkillAuthoringService.layer),
  // Every route that checks a presented credential counts its failures here,
  // so a guess at /mcp and a guess at /api share one budget per client.
  Layer.provide(CredentialFailureLimiter.layer),
  // Both transports consume the same service instance, so caches single-flight across clients
  // and mutations observed on WebSocket invalidate patches subsequently read over HTTP.
  Layer.provide(layerPullRequestService),
  // Artifact snapshots (1747) share the step: the HTML render service under both needs the
  // preview browser provided below.
  // The machine resource leaderboard shares the step: it reads the preview browsers' owners
  // from the browser provided below.
  Layer.provide(
    Layer.mergeAll(
      DesignRpc.layerWsHandlers,
      SnapshotService.layer.pipe(Layer.provide(HtmlRender.layer)),
      // Share bundles (1930): one store and one service for every connection.
      BundleService.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ProjectStore.layer,
            ProjectionStoreV2.layer,
            layerSensitivePaths,
            layerServerEnvironment,
          ),
        ),
        Layer.provide(layerServerSettings),
        Layer.provideMerge(BundleStore.layer),
      ),
      layerMachineResources,
    ),
  ),
  // Design-system proposals made over MCP are the ones Settings reviews over WebSocket.
  Layer.provide(DesignSystemProposals.layer),
  // The relay route, the Settings RPCs and the chrome_* MCP tools share one hub.
  // The loose-file grant route and every connection's loose-file calls share one store and
  // one list of project folders (1728). One entry with the hub: `pipe` is typed for a fixed
  // number of steps, and one more step here loses the services provided below it.
  Layer.provide(
    Layer.mergeAll(BrowserExtension.layer, LooseFileGrants.layer, SharedProjectPathResolver.layer),
  ),
  // The stream route and the WebSocket RPCs share one browser.
  Layer.provide(ServerBrowser.layer.pipe(Layer.provide(DesktopBrowserChannel.layer))),
  // Server browser tabs and HTML render previews install and run the same headless browser.
  Layer.provide(PreviewBrowser.layer),
  Layer.provide(PreviewAutomationBroker.layer),
  Layer.provide(ServerSelfUpdate.layer.pipe(Layer.provide(layerDesktopAppUpdate))),
  Layer.provide(layerCommandReadiness),
  Layer.provide(ServerHttp.layerBrowserApiCors),
  Layer.provide(ServerHttp.layerHttpCompression),
  Layer.provide(ServerHttp.layerUnloggedSignedRequests),
);

// @effect-diagnostics-next-line anyUnknownInErrorContext:off
const layerMakeServer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const activation = yield* Deferred.make<void>();
    const awaitActivation = Deferred.await(activation);
    const layerActivation = Layer.succeed(ServerActivation.ServerActivation, awaitActivation);
    const runtimeStateParked = yield* Deferred.make<void>();
    const tailscaleParked = yield* Deferred.make<void>();
    const cloudLinkParked = yield* Deferred.make<void>();
    const routesReady = yield* Deferred.make<void>();
    const layerLauncher = ServiceLauncherClient.layer;

    yield* fixPath();
    // What fixPath just read is the baseline a later change in the shell's startup files is measured from.
    yield* noteServerPathRead;
    // After fixPath, so tools the app installed come after the person's own.
    yield* seedManagedToolPath(config.baseDir);
    // After fixPath, so the shim wraps the git the user's shell finds.
    const hostEnvironment = yield* HostProcessEnvironment;
    const hostPlatform = yield* HostProcessPlatform;
    yield* Effect.sync(() => {
      try {
        const guard = installManualWorktreeGuard({
          stateDir: config.stateDir,
          serverEnvironment: hostEnvironment,
          platform: hostPlatform,
        });
        setManualWorktreeGuard(guard);
        if (guard !== null && hostPlatform === "win32") {
          process.stderr.write(
            "[server] The git worktree guard covers cmd, PowerShell and Git Bash; a program that starts git.exe directly is not guarded.\n",
          );
        }
      } catch (error) {
        process.stderr.write(
          `[server] Could not write the git worktree guard: ${error instanceof Error ? error.message : String(error)}\n`,
        );
      }
    });

    const layerHttpListening = Layer.effectDiscard(
      Effect.gen(function* () {
        yield* HttpServer.HttpServer;
        const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
        yield* startup.markHttpListening;
      }),
    );
    // Both layers park outside acquireRelease: its acquire cannot be interrupted, and a stop
    // signal that arrives before activation must still end the launch.
    const layerRuntimeState = Layer.effectDiscard(
      ServerActivation.parkUntilActivation(runtimeStateParked, awaitActivation).pipe(
        Effect.andThen(
          Effect.acquireRelease(
            Effect.gen(function* () {
              const server = yield* HttpServer.HttpServer;
              const address = server.address;
              if (typeof address === "string" || !("port" in address)) {
                return;
              }

              const launcher = yield* ServiceLauncherClient.ServiceLauncherClient;
              const state = yield* makePersistedServerRuntimeState({
                config,
                port: address.port,
                serviceManaged: launcher.managed,
              });
              yield* persistServerRuntimeState({
                path: config.serverRuntimeStatePath,
                state,
              }).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("Failed to persist server runtime state", { cause }),
                ),
              );
            }),
            () =>
              clearPersistedServerRuntimeState(config.serverRuntimeStatePath).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("Failed to clear server runtime state", { cause }),
                ),
              ),
          ),
        ),
      ),
    );
    const layerTailscaleServe = config.tailscaleServeEnabled
      ? Layer.effectDiscard(
          ServerActivation.parkUntilActivation(tailscaleParked, awaitActivation).pipe(
            Effect.andThen(
              Effect.acquireRelease(
                Effect.gen(function* () {
                  const server = yield* HttpServer.HttpServer;
                  const address = server.address;
                  if (typeof address === "string" || !("port" in address)) {
                    return null;
                  }

                  const localPort = address.port;
                  return yield* ensureTailscaleServe({
                    localPort,
                    servePort: config.tailscaleServePort,
                    localHost: "127.0.0.1",
                  }).pipe(
                    Effect.as({ localPort, servePort: config.tailscaleServePort }),
                    Effect.tap(() =>
                      Effect.logInfo("Tailscale Serve configured", {
                        localPort,
                        servePort: config.tailscaleServePort,
                      }),
                    ),
                    Effect.catch((cause) =>
                      Effect.logWarning("Failed to configure Tailscale Serve", {
                        cause,
                        localPort,
                        servePort: config.tailscaleServePort,
                      }).pipe(Effect.as(null)),
                    ),
                  );
                }),
                (configured) =>
                  configured
                    ? disableTailscaleServe({ servePort: configured.servePort }).pipe(
                        Effect.tap(() =>
                          Effect.logInfo("Tailscale Serve disabled", {
                            servePort: configured.servePort,
                          }),
                        ),
                        Effect.catch((cause) =>
                          Effect.logWarning("Failed to disable Tailscale Serve", {
                            cause,
                            servePort: configured.servePort,
                          }),
                        ),
                      )
                    : Effect.void,
              ),
            ),
          ),
        )
      : Layer.empty;
    // Every start on Linux: Serve mappings to this instance's ports must reach
    // only this user's listeners (1736 AC-13).
    const layerPortOwnershipCheck = Layer.effectDiscard(
      ServerActivation.forkParked(
        Effect.gen(function* () {
          const address = (yield* HttpServer.HttpServer).address;
          if (typeof address === "string" || !("port" in address)) return;
          yield* checkPortOwnershipAtStart({
            baseDir: config.baseDir,
            listeningPort: address.port,
            configuredPort: config.port,
          });
        }),
      ),
    );
    const layerCloudDesiredLinkReconcile = Layer.effectDiscard(
      Effect.gen(function* () {
        const cloudLink = yield* CloudLink.CloudLink;
        const releaseManagedTunnel = cloudLink.releaseManagedTunnelOnShutdown().pipe(
          Effect.timeout("10 seconds"),
          Effect.tap((released) =>
            released ? Effect.logInfo("Released the managed tunnel on shutdown") : Effect.void,
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning(
              "Failed to release the managed tunnel on shutdown; the next link reuses it",
              { errors: Cause.prettyErrors(cause).map((error) => error.message) },
            ),
          ),
          Effect.asVoid,
        );
        // A launcher trial can be stopped before activation. The previous
        // server is already gone, so the trial owns cleanup immediately; the
        // pending-state check keeps the tunnel for normal commit or rollback,
        // while the launcher's explicit-stop marker allows it to be released.
        // Other runtimes wait for activation so a failed standby cannot tear
        // down the active runtime's tunnel.
        const cleanupBeforeActivation = yield* pendingServiceUpdateExists;
        if (cleanupBeforeActivation) {
          yield* Effect.addFinalizer(() => releaseManagedTunnel);
        }
        yield* ServerActivation.forkParked(
          Effect.gen(function* () {
            if (!cleanupBeforeActivation) {
              yield* Effect.addFinalizer(() => releaseManagedTunnel);
            }
            const server = yield* HttpServer.HttpServer;
            const address = server.address;
            if (typeof address === "string" || !("port" in address)) return;
            const localOrigin = `http://127.0.0.1:${address.port}`;
            const endpointRuntime = yield* CloudManagedEndpointRuntime.CloudManagedEndpointRuntime;
            const recoveryLock = yield* Semaphore.make(1);
            let lastRecoveryAtMillis = 0;
            const recoverManagedTunnel = (config: RelayManagedEndpointRuntimeConfig) =>
              recoveryLock.withPermits(1)(
                Effect.gen(function* () {
                  const elapsed = (yield* Clock.currentTimeMillis) - lastRecoveryAtMillis;
                  const wait = Duration.toMillis(MANAGED_TUNNEL_RECOVERY_COOLDOWN) - elapsed;
                  if (wait > 0) yield* Effect.sleep(Duration.millis(wait));
                  lastRecoveryAtMillis = yield* Clock.currentTimeMillis;
                }).pipe(
                  Effect.andThen(
                    cloudLink.recoverManagedTunnel(localOrigin, config, {
                      retryRuntimeFailures: true,
                    }),
                  ),
                  Effect.retry({
                    while: (error) =>
                      CloudLink.shouldRetryCloudLink(error) &&
                      error._tag !== "CloudLinkEndpointUnavailableError",
                    schedule: Schedule.exponential("1 second").pipe(
                      Schedule.modifyDelay(({ duration }) =>
                        Effect.succeed(Duration.min(duration, Duration.seconds(30))),
                      ),
                      Schedule.jittered,
                    ),
                  }),
                  Effect.tap((recovered) =>
                    recovered
                      ? Effect.logInfo("Studio Connect managed tunnel recovered")
                      : Effect.void,
                  ),
                  Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                      ? Effect.interrupt
                      : Effect.logWarning("Failed to recover the Studio Connect managed tunnel", {
                          cause,
                        }),
                  ),
                ),
              );
            yield* endpointRuntime.recoveryRequests.pipe(
              Stream.runForEach(recoverManagedTunnel),
              Effect.forkScoped,
            );
            // Team rules follow the file: the tunnel stops when Connect turns off and
            // comes back when it returns. Link secrets stay, so nothing needs relinking.
            // The relay call comes after the rules are read, so a change during it is not lost.
            yield* cloudLink.syncHeldWebhooksWithTeamRules;
            const connectWasOff = yield* Ref.make(
              teamRulesReachOff(yield* currentTeamRules, "connect"),
            );
            yield* watchTeamRules((state) =>
              Effect.gen(function* () {
                const off = teamRulesReachOff(state, "connect");
                const changed =
                  state.status !== "hold" && off !== (yield* Ref.getAndSet(connectWasOff, off));
                yield* cloudLink.syncHeldWebhooksWithTeamRules;
                if (!changed) return;
                if (off) {
                  yield* endpointRuntime.applyConfig(null);
                  return;
                }
                const mode = yield* CloudCliState.readCliDesiredLinkMode;
                if (mode !== "publish_only") {
                  yield* cloudLink.startManagedTunnelIfOriginConfirmed(localOrigin);
                }
              }).pipe(
                Effect.catchCause((cause) =>
                  Cause.hasInterrupts(cause)
                    ? Effect.interrupt
                    : Effect.logWarning("Could not apply Team rules to Studio Connect", { cause }),
                ),
              ),
            ).pipe(Effect.forkScoped);
            // No settling delay before the first attempt: routes are already
            // serving by the time activation opens this gate (the startup
            // sequence awaits routesReady), and the retry schedule below
            // covers anything this sleep used to hedge against. Every
            // millisecond here is dead time on the path to remote
            // reachability after a restart.
            const wantsCliLink =
              hasCloudPublicConfig && !(yield* Ref.get(connectWasOff))
                ? yield* CloudCliState.readCliDesiredCloudLink.pipe(
                    Effect.catch((cause) =>
                      Effect.logWarning("Failed to read the desired Studio Connect link", {
                        cause,
                      }).pipe(Effect.as(false)),
                    ),
                  )
                : false;
            // A failed read must not end this fiber before it registers
            // recovery and starts consuming recovery requests. "managed" is
            // what a missing value means, so it is the safe fallback.
            const desiredCliLinkMode = wantsCliLink
              ? yield* CloudCliState.readCliDesiredLinkMode.pipe(
                  Effect.catch((cause) =>
                    Effect.logWarning("Failed to read the desired Studio Connect link mode", {
                      cause,
                    }).pipe(Effect.as("managed" as const)),
                  ),
                )
              : null;
            // A publish-only link must not expose the host, even if a managed
            // config from an earlier link is still stored.
            const startedConfirmed =
              desiredCliLinkMode === "publish_only"
                ? false
                : yield* cloudLink.startManagedTunnelIfOriginConfirmed(localOrigin).pipe(
                    Effect.catch((cause) =>
                      Effect.logWarning("Failed to start the confirmed Studio Connect tunnel", {
                        cause,
                      }).pipe(Effect.as(false)),
                    ),
                  );
            // Without relay confirmation, the kernel must say this port is
            // only this user's before the tunnel points at it (1736 AC-13).
            const tunnelPortOwned = tunnelPortIsOwn({
              port: address.port,
              platform: hostPlatform,
              uid: process.getuid?.(),
            });
            const startStoredManagedTunnel = tunnelPortOwned.pipe(
              Effect.flatMap((owned) =>
                owned
                  ? cloudLink.startManagedTunnelIfOriginConfirmed(localOrigin, {
                      requireConfirmedOrigin: false,
                    })
                  : Effect.logError(
                      `Studio Connect did not start the stored tunnel: another user also listens on port ${String(address.port)}`,
                    ).pipe(Effect.as(false)),
              ),
              Effect.tap((started) =>
                started
                  ? Effect.logWarning(
                      "Studio Connect started the stored tunnel without relay confirmation",
                    )
                  : Effect.void,
              ),
              Effect.catch((cause) =>
                Effect.logWarning("Failed to start the stored Studio Connect tunnel", { cause }),
              ),
              Effect.asVoid,
            );
            const registerManagedTunnel = retryManagedTunnelRegistration(
              cloudLink.registerManagedTunnelRecovery(localOrigin, {
                retryRuntimeFailures: true,
              }),
              (error) =>
                CloudLink.shouldRetryCloudLink(error) &&
                error._tag !== "CloudLinkEndpointUnavailableError",
              startedConfirmed ? Effect.void : startStoredManagedTunnel,
            ).pipe(
              Effect.tap((result) =>
                result.status === "ready"
                  ? Effect.logInfo("Studio Connect managed tunnel recovery registered")
                  : Effect.void,
              ),
              Effect.catchCause((cause) =>
                Cause.hasInterrupts(cause)
                  ? Effect.interrupt
                  : Effect.logWarning("Failed to register Studio Connect managed tunnel recovery", {
                      cause,
                    }).pipe(Effect.as({ status: "unavailable" as const })),
              ),
            );
            // Spread registrations so an auto-update wave does not hit the
            // relay all at once. A host with a confirmed marker already runs
            // its tunnel, so the wait only delays origin reconciliation.
            if (desiredCliLinkMode !== "publish_only") {
              const jitter = yield* Random.nextIntBetween(
                0,
                Duration.toMillis(MANAGED_TUNNEL_FIRST_REGISTRATION_JITTER),
              );
              yield* Effect.sleep(Duration.millis(jitter));
            }
            const registration =
              desiredCliLinkMode === "publish_only"
                ? { status: "not_linked" as const }
                : yield* registerManagedTunnel;
            // A terminal registration failure also allows the stored config
            // to start. Transient outages use the fallback above and keep
            // registration retrying in this scoped startup fiber.
            if (registration.status === "unavailable" && !startedConfirmed) {
              yield* startStoredManagedTunnel;
            }
            const startupAction = managedTunnelStartupAction({ wantsCliLink, registration });
            if (startupAction.action === "request_recovery") {
              yield* endpointRuntime.requestRecovery(startupAction.config);
            }
            if (startupAction.action === "reconcile_link") {
              const reconciledMode = yield* cloudLink
                .reconcileDesiredLinkIfStillDesired(localOrigin)
                .pipe(
                  Effect.retry({
                    while: (error) =>
                      CloudLink.shouldRetryCloudLink(error) &&
                      !CloudLink.isStoredLinkRuntimeNotStarted(error),
                    schedule: Schedule.exponential("1 second").pipe(
                      Schedule.modifyDelay(({ duration }) =>
                        Effect.succeed(Duration.min(duration, Duration.seconds(30))),
                      ),
                      Schedule.jittered,
                      Schedule.upTo({ duration: "10 minutes" }),
                    ),
                  }),
                  // The link is stored; the registration below starts its
                  // tunnel once the relay client is ready.
                  Effect.catchIf(CloudLink.isStoredLinkRuntimeNotStarted, () =>
                    Effect.logInfo(
                      "Studio Connect linked; tunnel registration starts its connector",
                    ).pipe(Effect.as("managed" as const)),
                  ),
                  Effect.tap((mode) =>
                    mode === null
                      ? Effect.void
                      : Effect.logInfo("Studio Connect desired link reconciled on startup"),
                  ),
                  Effect.catch((cause) =>
                    Effect.logWarning(
                      "Failed to reconcile Studio Connect desired link on startup",
                      {
                        cause,
                      },
                    ).pipe(Effect.as(null)),
                  ),
                );
              if (reconciledMode === "managed") {
                const afterReconcile = yield* registerManagedTunnel;
                if (afterReconcile.status === "recovery_required") {
                  yield* endpointRuntime.requestRecovery(afterReconcile.config);
                }
              }
            }
          }),
        );
        yield* Deferred.succeed(cloudLinkParked, undefined).pipe(Effect.orDie);
      }),
    );

    const layerRuntimeServices = ServerRuntimeStartup.layerWithOptions({
      activate: Deferred.succeed(activation, undefined).pipe(Effect.asVoid),
      abort: (error) => Deferred.die(activation, error).pipe(Effect.asVoid),
      awaitAuxiliaryParked: Effect.all(
        [
          Deferred.await(runtimeStateParked),
          Deferred.await(cloudLinkParked),
          Deferred.await(routesReady),
          ...(config.tailscaleServeEnabled ? [Deferred.await(tailscaleParked)] : []),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.asVoid),
    }).pipe(Layer.provideMerge(layerRuntimeDependencies), Layer.provide(layerLauncher));

    // @effect-diagnostics-next-line anyUnknownInErrorContext:off
    const layerRoutes = HttpRouter.serve(layerMakeRoutes.pipe(Layer.provide(layerLauncher)), {
      disableLogger: !config.logWebSocketEvents,
      routerConfig: HTTP_ROUTER_CONFIG,
    }).pipe(
      withUntracedRequests,
      Layer.tap(() => Deferred.succeed(routesReady, undefined).pipe(Effect.orDie)),
    );
    // @effect-diagnostics-next-line anyUnknownInErrorContext:off
    const layerServerApplication = Layer.mergeAll(
      // @effect-diagnostics-next-line anyUnknownInErrorContext:off
      layerRoutes,
      layerHttpListening,
      layerRuntimeState.pipe(Layer.provide(layerLauncher)),
      layerTailscaleServe,
      layerPortOwnershipCheck,
      layerCloudDesiredLinkReconcile,
      // Ends sessions of Connect phones removed while this computer was offline.
      ConnectPhoneRevocation.layerStartupSync,
      // Forgets the link of a machine its owner deregistered from another device.
      ConnectLinkWatch.layerWatch,
      HeapSnapshot.layer,
      // Watches the event loop from another thread; arms once the server is active.
      StallWatchdog.layer,
    );

    // @effect-diagnostics-next-line anyUnknownInErrorContext:off
    return layerServerApplication.pipe(
      // The connect routes and the startup/shutdown link work share one instance.
      Layer.provide(
        // The owner's Persi switch reads the Connect account from the same instance.
        PersonalShare.layer.pipe(
          Layer.provide(FleetTargets.layer),
          Layer.provideMerge(Layer.mergeAll(CloudLink.layer, ConnectPhoneRevocation.layer)),
          // Shared with the link watch, which records it on older links.
          Layer.provideMerge(MachineHardwareIdentity.layer),
        ),
      ),
      Layer.provideMerge(layerRuntimeServices),
      Layer.provideMerge(
        McpSessionRegistry.layer.pipe(
          // The same layer value as the routes': a layer is built once per value, so a bare
          // `ServerEnvironment.layer` here would be the instance everyone gets, without its
          // settings and resource monitor (1904).
          Layer.provide(Layer.merge(layerServerEnvironment, ServerSecretStore.layer)),
          Layer.provide(
            McpSessionRegistry.layerRetiredThreads.pipe(Layer.provide(layerPersistence)),
          ),
        ),
      ),
      Layer.provide(layerActivation),
      Layer.provideMerge(RelayTracing.layerServerRelayBroker),
      Layer.provideMerge(layerHttpServer),
      Layer.provide(layerApplicationObservability),
      Layer.provideMerge(FetchHttpClient.layer),
      // Provider runtimes run below the server and are reaped with their sessions.
      Layer.provide(ProviderProcessSupervisor.layer),
      // One owner registry for the whole server (1904): agent sessions, terminals, preview
      // browsers and HTML renders register here, and the leaderboard reads it. A spawn site
      // that misses it records into a silent default, so it stays at the bottom of the graph.
      Layer.provide(ProcessOwners.layer),
      // PR reads, Git operations, and WebSocket discovery share one process limiter.
      Layer.provide(VcsProcess.layer),
      Layer.provideMerge(layerPlatformServices),
    );
  }),
);

// The CLI supplies configuration. The services are spelled out: inferred through
// the CLI's command tree, the whole server layer can exceed the checker's limits
// and turn into `any` there.
export const runServer: Effect.Effect<
  never,
  Layer.Error<typeof layerMakeServer>,
  FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig
> = Layer.launch(layerMakeServer).pipe(
  // A server program that dies of a failure or defect stores one sanitized
  // report for the next start to send. Interrupts are a normal stop.
  Effect.tapCause((cause) =>
    Cause.hasInterruptsOnly(cause)
      ? Effect.void
      : Effect.gen(function* () {
          const config = yield* ServerConfig.ServerConfig;
          // The local record first: it does not depend on the crash report
          // switch, and a failure of the server program never reaches the
          // process-level hook that writes it for an uncaught error.
          appendServerLifecycleSync(config.logsDir, {
            kind: "fatal",
            role: "server",
            ...serverLifecycleErrorFields(Cause.squash(cause)),
          });
          recordFatalCrashReportSync({
            kind: "fatal",
            category: "server_program",
            error: Cause.squash(cause),
            paths: {
              baseDir: config.baseDir,
              stateDir: config.stateDir,
              settingsPath: config.settingsPath,
            },
            env: process.env,
          });
        }),
  ),
);
