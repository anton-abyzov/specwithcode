import { teamRulesReachRefusal } from "@specweave-studio/shared/teamRules";
import { runtimeRootOf } from "./project/ProjectRuntimeRoot.ts";
import * as ProjectPathRpc from "./project/ProjectPathRpc.ts";
import * as LooseFileGrants from "./project/LooseFileGrants.ts";
import { SharedProjectPathResolver } from "./project/SharedProjectPathResolver.ts";
import { bindContinuationSession } from "./project/personalContinuationSession.ts";
import * as AuthSessions from "./persistence/AuthSessions.ts";
import { approvedNameFrom, isOwnAppSession } from "./auth/personDevice.ts";
import * as OfficeWriteRoots from "./workspace/OfficeWriteRoots.ts";
import { officeWriteRefusalOf } from "./workspace/OfficeWriteRoots.ts";
import { forgetOfficeScans } from "./project/ProjectLibrary.ts";
import {
  type ConnectionFileWatches,
  makeConnectionFileWatches,
  openFilePath,
} from "./workspace/OpenFileWatch.ts";
import { currentTeamRules } from "./teamRules/TeamRules.ts";
import * as ProjectRuntimeAccess from "./project/ProjectRuntimeAccess.ts";
import * as TemporaryProjects from "./project/TemporaryProjects.ts";
import {
  makeManagedUpdatesRpc,
  makeLegacyServerUpdateRpc,
} from "./managedUpdates/ManagedUpdatesRpc.ts";
import * as ProjectWorkspaceRpc from "./project/ProjectWorkspaceRpc.ts";
import * as ProjectConnectionRpc from "./project/ProjectConnectionRpc.ts";
import * as ChromeBridge from "./browserBridge/ChromeBridge.ts";
import * as ProjectLink from "./project/ProjectLink.ts";
import * as PersonalLinkService from "./project/PersonalLinkService.ts";
import * as PersonalShare from "./project/PersonalShare.ts";
import * as ProjectPlanRpc from "./project/ProjectPlanRpc.ts";
import * as MachineHandoff from "./fleet/MachineHandoff.ts";
import * as HandoffMode from "./handoff/HandoffMode.ts";
import * as BrowserExtension from "./browserExtension/BrowserExtension.ts";
import * as PullRequestCheckFailureLogRpc from "./pullRequest/PullRequestCheckFailureLogRpc.ts";
import {
  AdversarialReviewError,
  type CardAnswerProvenance,
  OrchestrationDispatchCommandError,
  type ProjectCreateNewResult,
} from "@specweave-studio/contracts";
import * as Crypto from "effect/Crypto";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";

import { withReadSnapshot } from "@specweave-studio/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Exit from "effect/Exit";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import { rpcInitialItems } from "./rpcInitialItems.ts";
import { subscribeChatGptHandoff } from "./provider/CodexChatGptHandoff.ts";
import { subscribeCodexAuthCallback } from "./provider/CodexAuthCallback.ts";
import { listOpenModels } from "./provider/openModelCatalog.ts";
import {
  DEFAULT_AUTOMATIC_GIT_FETCH_INTERVAL,
  AcpRegistryOperationError,
  CommandId,
  authScopeResponse,
  AuthAccessStreamError,
  type AuthAccessStreamEvent,
  type AuthEnvironmentScope,
  AuthSessionId,
  ClientConnectionMethod,
  ClientDeviceType,
  ClientOs,
  ClientSurface,
  ClientWebDeployment,
  type DiscoveredLocalServerList,
  type EditorId,
  type FileManagerRevealKind,
  type OrchestrationClientOrigin,
  type OrchestrationV2Command,
  type GitActionProgressEvent,
  type GitManagerServiceError,
  type MessageId,
  type AcpRegistryImportSessionInput,
  type AcpRegistryDeleteSessionInput,
  type AcpRegistryDisableProviderInput,
  type AcpRegistryListProvidersInput,
  type AcpRegistryListSessionsInput,
  type AcpRegistrySetProviderInput,
  OrchestrationGetFullThreadDiffError,
  OrchestrationSearchThreadsError,
  OrchestrationGetTurnDiffError,
  ORCHESTRATION_V2_WS_METHODS,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
  OrchestrationV2DispatchCommandError,
  OrchestrationV2GetShellSnapshotError,
  OrchestrationV2GetThreadProjectionError,
  OrchestrationV2ThreadLaunchError,
  type OrchestrationProjectShell,
  type OrchestrationV2ArchivedShellStreamItem,
  type OrchestrationV2ShellSnapshot,
  type ProjectEntriesFailure,
  type ProjectFileFailure,
  type ProjectFileOperation,
  type ProjectMutation,
  ProjectListEntriesError,
  ProjectReadFileError,
  ProjectSearchContentsError,
  ProjectSearchEntriesError,
  ProjectWriteFileError,
  ProjectMutationError,
  ProviderUploadFeedbackError,
  ProviderSetupError,
  RelayClientInstallFailedError,
  type RelayClientInstallProgressEvent,
  type ServerConfig as ClientServerConfig,
  type ServerConfigStreamEvent,
  type ServerLifecycleStreamEvent,
  type StorageStatus,
  type FilesystemBrowseFailure,
  FilesystemBrowseError,
  AssetWorkspaceContextNotFoundError,
  AssetWorkspaceContextResolutionError,
  ChatAttachmentId,
  PersistChatAttachmentsError,
  RpcClientId,
  EnvironmentAuthorizationError,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ProjectId,
  ThreadId,
  type TerminalAttachStreamEvent,
  type TerminalError,
  type TerminalEvent,
  type TerminalMetadataStreamEvent,
  type PullRequestRef,
  WS_METHODS,
  WsCoreRpcGroup,
  ModsError,
  firstFeatureGuideFinishedIn,
} from "@specweave-studio/contracts";
import { resolveServerBackgroundActivitySettings } from "@specweave-studio/shared/backgroundActivitySettings";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
} from "effect/http";
import type * as Scope from "effect/Scope";
import { RpcSerialization, RpcServer } from "effect/rpc";

import * as CheckpointDiffQuery from "./checkpointing/CheckpointDiffQuery.ts";
import * as ServerConfig from "./config.ts";
import * as EnvironmentTheme from "./environmentTheme.ts";
import * as ModApprovalGate from "./mods/ModApprovalGate.ts";
import * as StudioMods from "./mods/StudioMods.ts";
import * as ComposerDrafts from "./composerDrafts/ComposerDrafts.ts";
import * as StatusMonitor from "./statusPage/StatusMonitor.ts";
import * as VoiceSpeech from "./voice/VoiceSpeech.ts";
import * as ModGitSummary from "./mods/ModGitSummary.ts";
import { readSharedSpecweaveProgress } from "./mods/SpecweaveProgress.ts";
import * as TelegramChannel from "./channels/TelegramChannel.ts";
import * as GoogleAccountService from "./integrations/google/GoogleAccountService.ts";
import * as WritingStyleService from "./writingStyle/WritingStyleService.ts";
import * as Keybindings from "./keybindings.ts";
import * as ExternalLauncher from "./process/externalLauncher.ts";
import * as ThreadManagementService from "./orchestration-v2/ThreadManagementService.ts";
import * as ProviderSessionManager from "./orchestration-v2/ProviderSessionManager.ts";
import * as ThreadLaunchService from "./orchestration-v2/ThreadLaunchService.ts";
import * as AdversarialReviewService from "./review/AdversarialReviewService.ts";
import * as ThreadMoveService from "./orchestration-v2/ThreadMoveService.ts";
import * as ThreadWorkspaceRestore from "./orchestration-v2/ThreadWorkspaceRestore.ts";
import * as ThreadMessageIntake from "./orchestration-v2/ThreadMessageIntake.ts";
import * as CardAnswerIntake from "./orchestration-v2/CardAnswerIntake.ts";
import * as ConnectDeviceTrust from "./fleet/ConnectDeviceTrust.ts";
import { arrivedFromThisMachine } from "./auth/deviceApprover.ts";
import * as IdAllocator from "./orchestration-v2/IdAllocator.ts";
import * as ScheduledTaskRpc from "./scheduledTasks/ScheduledTaskRpc.ts";
import * as SnapshotService from "./artifactSnapshots/SnapshotService.ts";
import * as SnapshotRpc from "./artifactSnapshots/SnapshotRpc.ts";
import * as BundleService from "./shareBundles/BundleService.ts";
import * as BundleRpc from "./shareBundles/BundleRpc.ts";
import * as MachineResourceActions from "./resourceTelemetry/MachineResourceActions.ts";
import * as MachineResources from "./resourceTelemetry/MachineResources.ts";
import * as MachineResourcesRpc from "./resourceTelemetry/MachineResourcesRpc.ts";
import * as SecretRequests from "./secrets/SecretRequests.ts";
import * as AccessRequests from "./access/AccessRequests.ts";
import {
  archivedShellStreamItemFromThreadShell,
  buildActiveShellSnapshot,
  coalesceShellApplicationEvents,
  coalesceStoredThreadEvents,
  composeShellStreamWithEnrichment,
  dedupeShellEnrichment,
  shellStreamItemFromEnrichmentRefresh,
  shellStreamItemFromThreadShell,
  shellStreamItemsFromInitialSnapshot,
  shellStreamItemsFromResumeSnapshot,
  skipUnchangedThreadShells,
  type ShellApplicationEvent,
} from "./orchestration-v2/ShellStream.ts";
import {
  makeShellProjectionGate,
  toGatedShellApplicationEvent,
  type GatedShellApplicationEvent,
} from "./ws.shellProjectionGate.ts";
import {
  compactActiveThreadShellsWithAncestors,
  compactArchivedThreadShellsWithAncestors,
  hasKnownChild,
  indexProjectsById,
  isNestedSubagentShell,
  loadActiveSubagentChildIds,
  resolveCompactArchivedBatchThreadShells,
  resolveCompactBatchThreadShells,
} from "./orchestration-v2/ShellCompaction.ts";
import { ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION } from "./orchestration-v2/ProjectionStore.ts";
import { bufferLiveStream } from "./orchestration-v2/LiveStreamBudget.ts";
import {
  coalesceLiveToolUpdatedEvents,
  coalesceThreadLiveStream,
} from "./orchestration-v2/ThreadLiveEventCoalescer.ts";
import {
  buildBoundedThreadStreamSnapshot,
  decideThreadResume,
  isThreadReplayRawPayloadSafe,
  threadReplayEncodedBytes,
  THREAD_RESUME_MAX_REPLAY_EVENTS,
} from "./orchestration-v2/ThreadStream.ts";
import {
  buildBoundedThreadProjection,
  THREAD_HISTORY_PAGE_POLICY,
  THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
  WHOLE_TURN_THREAD_HISTORY_PAGE_POLICY,
} from "./orchestration-v2/threadHistoryPaging.ts";
import {
  projectDomainEventForWire,
  projectThreadProjectionForWire,
} from "./orchestration-v2/WireProjection.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import * as ThreadSearch from "./orchestration-v2/ThreadSearch.ts";
import * as OrchestrationEventStore from "./persistence/OrchestrationEventStore.ts";
import { userFacingDispatchErrorMessage } from "./orchestration-v2/UserFacingErrors.ts";
import * as ProviderRegistry from "./provider/ProviderRegistry.ts";
import * as ProviderInstanceRegistry from "./provider/ProviderInstanceRegistry.ts";
import * as AcpRegistrySupport from "./provider/acp/AcpRegistrySupport.ts";
import * as AcpRegistryRuntimeCoordinator from "./provider/acp/AcpRegistryRuntimeCoordinator.ts";
import * as ModelManifest from "./provider/ModelManifest.ts";
import * as ProviderMaintenance from "./provider/providerMaintenance.ts";
import * as ProviderMaintenanceRunner from "./provider/providerMaintenanceRunner.ts";
import * as ProviderAuthService from "./provider/ProviderAuthService.ts";
import { makeProviderInstallation } from "./provider/providerInstallation.ts";
import * as ServerSelfUpdate from "./cloud/selfUpdate.ts";
import * as ServiceUpdatePreparation from "./serviceUpdate/ServiceUpdatePreparation.ts";
import * as ServerLifecycleEvents from "./serverLifecycleEvents.ts";
import * as ServerRuntimeStartup from "./serverRuntimeStartup.ts";
import * as ServerSettings from "./serverSettings.ts";
import * as TerminalManager from "./terminal/Manager.ts";
import { withTerminalOutputWindow } from "./terminal/OutputProtocol.ts";
import * as PreviewAutomationBroker from "./mcp/PreviewAutomationBroker.ts";
import * as ServerBrowser from "./preview/ServerBrowser.ts";
import * as DeviceService from "./device/DeviceService.ts";
import { remoteSshDeviceHosts } from "./device/localSshDeviceHost.ts";
import * as PreviewManager from "./preview/Manager.ts";
import { issueAssetUrl } from "./assets/AssetAccess.ts";
import { attachmentRelativePath, createDeterministicAttachmentId } from "./attachmentStore.ts";
import { parseBase64DataUrl } from "./imageMime.ts";
import { deletePendingAttachment, issueAttachmentUploadUrl } from "./assets/AttachmentUpload.ts";
import * as PortScanner from "./preview/PortScanner.ts";
import * as WorkspaceEntries from "./workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "./workspace/WorkspaceFileSystem.ts";
import { readWorkflowScript } from "./orchestration-v2/workflowScriptQuery.ts";
import * as WorkspacePaths from "./workspace/WorkspacePaths.ts";
import * as VcsStatusBroadcaster from "./vcs/VcsStatusBroadcaster.ts";
import * as VcsProvisioningService from "./vcs/VcsProvisioningService.ts";
import * as GitWorkflowService from "./git/GitWorkflowService.ts";
import { refreshPushedPullRequests } from "./git/refreshPushedPullRequests.ts";
import { linkCreatedPullRequest } from "./git/linkCreatedPullRequest.ts";
import * as ReviewService from "./review/ReviewService.ts";
import * as ProjectEnrichmentService from "./project/ProjectEnrichmentService.ts";
import * as ProjectService from "./project/ProjectService.ts";
import {
  routeUnnamedLaunch,
  type UnnamedLaunchInput,
  type UnnamedLaunchModel,
} from "./project/TracksLaunch.ts";
import * as ManagedProjectFolders from "./project/ManagedProjectFolders.ts";
import { projectMutationOperation, touchesPersonOnlySettings } from "./project/ProjectMutation.ts";
import * as ProjectActionRequests from "./project/ProjectActionRequests.ts";
import { ProjectFolderService } from "./project/ProjectFolderChange.ts";
import * as ProjectSetupScriptRunner from "./project/ProjectSetupScriptRunner.ts";
import * as ProjectCloneTracker from "./project/ProjectCloneTracker.ts";
import * as RepositoryIdentityResolver from "./project/RepositoryIdentityResolver.ts";
import * as WorktreeSetupTracker from "./project/WorktreeSetupTracker.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import * as ProjectSkillsActionsRpc from "./project/ProjectSkillsActionsRpc.ts";
import * as DirectEndpoints from "./environment/DirectEndpoints.ts";
import * as RemoteOpenTargets from "./environment/RemoteOpenTargets.ts";
import * as DefectReporter from "./observability/DefectReporter.ts";
import * as DiskSpaceMonitor from "./observability/DiskSpaceMonitor.ts";
import * as BackgroundPolicy from "./background/BackgroundPolicy.ts";
import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import { requiredScopeForDeviceList, rpcAuthorizationError } from "./auth/RpcAuthorization.ts";
import * as RpcAuthorization from "./auth/RpcAuthorization.ts";
import { rpcDeadlineLayer } from "./observability/RpcDeadline.ts";
// The served group: deadline, instrumentation and reserved command ids (1550 AC-05).
import { ServerWsRpcGroup } from "./wsServerRpcGroup.ts";
import { RpcInstrumentation, rpcInstrumentationLayer } from "./observability/RpcInstrumentation.ts";
import * as ProcessDiagnostics from "./diagnostics/ProcessDiagnostics.ts";
import * as ProcessResourceMonitor from "./diagnostics/ProcessResourceMonitor.ts";
import * as ResourceTelemetry from "./resourceTelemetry/ResourceTelemetry.ts";
import * as HostResources from "./resourceTelemetry/HostResources.ts";
import * as AnalyticsService from "./telemetry/AnalyticsService.ts";
import * as CrashReporter from "./telemetry/CrashReporter.ts";
import * as UsageService from "./usage/UsageService.ts";
import * as TraceDiagnostics from "./diagnostics/TraceDiagnostics.ts";
import * as PullRequestService from "./pullRequest/PullRequestService.ts";
import { listLinkedPullRequestThreads } from "./pullRequest/linkedThreads.ts";
import { pullRequestSyncKey } from "./pullRequest/pullRequestSyncKey.ts";
import * as SqlClient from "effect/sql/SqlClient";
import * as PullRequestSyncReactor from "./orchestration-v2/PullRequestSyncReactor.ts";
import * as SourceControlDiscovery from "./sourceControl/SourceControlDiscovery.ts";
import * as SourceControlRepositoryService from "./sourceControl/SourceControlRepositoryService.ts";
import * as AzureDevOpsCli from "./sourceControl/AzureDevOpsCli.ts";
import * as BitbucketApi from "./sourceControl/BitbucketApi.ts";
import * as GitHubCli from "./sourceControl/GitHubCli.ts";
import * as GitLabCli from "./sourceControl/GitLabCli.ts";
import * as ForgejoCli from "./sourceControl/ForgejoCli.ts";
import * as SourceControlProviderRegistry from "./sourceControl/SourceControlProviderRegistry.ts";
import * as GitVcsDriver from "./vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "./vcs/VcsDriverRegistry.ts";
import * as VcsProjectConfig from "./vcs/VcsProjectConfig.ts";
import * as PairingGrantStore from "./auth/PairingGrantStore.ts";
import * as SessionStore from "./auth/SessionStore.ts";
import {
  failEnvironmentAuthInvalid,
  failEnvironmentAuthRefused,
  failEnvironmentInternal,
  upgradeUntilSessionEnds,
} from "./auth/http.ts";
import * as RelayClient from "@specweave-studio/shared/relayClient";
import {
  sameUsageLimitCommandCoverage,
  withUsageLimitsCommands,
} from "@specweave-studio/shared/usageLimits";
import * as AgentSessionScanner from "./project/AgentSessionScanner.ts";
import * as AgentSessionImporter from "./project/AgentSessionImporter.ts";
import * as UsageLimitHistory from "./usage/UsageLimitHistory.ts";
import * as ResetAnnouncementMonitor from "./resetAnnouncements/ResetAnnouncementMonitor.ts";
import * as UsageResetLedger from "./usage/UsageResetLedger.ts";
import * as UsageLimitSources from "./usage/UsageLimitSources.ts";

const CONFIG_DISCOVERY_TIMEOUT = Duration.seconds(5);
/** Crash report state for the config; omitted where the reporter is not wired. */
const crashReportObservability: Effect.Effect<{
  readonly crashReportsActive?: boolean;
  readonly crashReportsForcedOff?: boolean;
}> = Effect.serviceOption(CrashReporter.CrashReporter).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.succeed({}),
      onSome: (reporter) =>
        Effect.map(reporter.status, (status) => ({
          crashReportsActive: status.active,
          crashReportsForcedOff: status.forcedOff,
        })),
    }),
  ),
);
const isProviderUploadFeedbackError = Schema.is(ProviderUploadFeedbackError);

const resolveDiscoveryForConfig = <A, E, R>(
  discovery: Effect.Effect<A, E, R>,
  onTimeout: () => A,
  timeout = CONFIG_DISCOVERY_TIMEOUT,
) => discovery.pipe(Effect.timeoutOption(timeout), Effect.map(Option.getOrElse(onTimeout)));

export const resolveConfigTargets = <A, E, R>(discovery: Effect.Effect<ReadonlyArray<A>, E, R>) =>
  resolveDiscoveryForConfig(discovery, () => []);

// A thread opens while its history is loading on this same connection.
// Resolving one worktree must not take a snapshot of every active thread.
export const resolveTeamRulesFolder = (
  {
    projectId,
    threadId,
    workspaceRoot,
  }: {
    readonly projectId: ProjectId;
    readonly threadId: ThreadId | undefined;
    readonly workspaceRoot: string | null | undefined;
  },
  getThreadShell: ThreadManagementService.ThreadManagementServiceShape["getThreadShell"],
) =>
  Effect.gen(function* () {
    // A missing project is distinct from a project with no folder of its own.
    if (workspaceRoot === undefined || threadId === undefined) return workspaceRoot;
    const thread = yield* getThreadShell(threadId);
    return thread !== null &&
      thread.id === threadId &&
      thread.projectId === projectId &&
      thread.archivedAt === null &&
      thread.deletedAt === null
      ? (thread.worktreePath ?? workspaceRoot)
      : workspaceRoot;
  });

type EditorDiscovery = Pick<
  ExternalLauncher.ExternalLauncher["Service"],
  "resolveAvailableEditors" | "resolveFileManagerRevealKind"
>;

// The config fields that follow from which editors are installed.
const resolveEditorConfig = <E, R>(
  availableEditors: ReadonlyArray<EditorId>,
  revealKind: Effect.Effect<FileManagerRevealKind | undefined, E, R>,
) =>
  Effect.gen(function* () {
    const fileManagerRevealKind = availableEditors.includes("file-manager")
      ? yield* revealKind
      : undefined;
    return {
      availableEditors,
      ...(fileManagerRevealKind === undefined
        ? {}
        : {
            shellRevealInFileManager: true,
            shellRevealInFileManagerKind: fileManagerRevealKind,
          }),
    };
  });

// Session readiness waits for the first snapshot. A subscription can pick
// up slow probes through withLateEditorConfig. A one-shot request cannot.
const STREAM_EDITOR_PROBE_TIMEOUT = Duration.millis(40);

export const resolveInitialEditorConfig = (
  launcher: EditorDiscovery,
  source: "subscription" | "request",
) => {
  const timeout =
    source === "subscription" ? STREAM_EDITOR_PROBE_TIMEOUT : CONFIG_DISCOVERY_TIMEOUT;
  return resolveDiscoveryForConfig(launcher.resolveAvailableEditors(), () => [], timeout).pipe(
    Effect.flatMap((editors) =>
      resolveEditorConfig(
        editors,
        resolveDiscoveryForConfig(
          launcher.resolveFileManagerRevealKind(),
          () => undefined,
          timeout,
        ),
      ),
    ),
  );
};

// Let a live connection use the time spent loading required fields for
// discovery. Read the result at the last moment before sending the snapshot.
// The two waiters belong to this request. Only the shared OS probes outlive it.
export const withInitialEditorConfig = <A, E, R>(
  launcher: EditorDiscovery,
  source: "subscription" | "request",
  fields: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    let probes = launcher;
    if (source === "subscription") {
      const list = yield* Effect.forkScoped(launcher.resolveAvailableEditors());
      const reveal = yield* Effect.forkScoped(
        Fiber.join(list).pipe(
          Effect.flatMap((editors) =>
            editors.includes("file-manager")
              ? launcher.resolveFileManagerRevealKind()
              : Effect.succeed(undefined),
          ),
        ),
      );
      probes = {
        resolveAvailableEditors: () => Fiber.join(list),
        resolveFileManagerRevealKind: () => Fiber.join(reveal),
      };
    }
    const config = yield* fields;
    const editorConfig = yield* resolveInitialEditorConfig(probes, source);
    return { ...config, ...editorConfig };
  }).pipe(Effect.scoped);

/**
 * Live config updates that follow a snapshot of `config`. A busy host can
 * outlast the snapshot's discovery timeouts, which send no editors, or no
 * reveal kind for the file manager. The scan keeps running, so once it lands
 * this resends the config: clients replace theirs on any snapshot. The resent
 * config is folded from the live updates already sent, so it cannot roll back
 * a change that landed while the scan ran.
 *
 * Storage checks ride the same resend: a snapshot that carries the new
 * status, sent only when the level or the shown free space changes. A client
 * that predates the field ignores it, where a new event type would break its
 * whole config subscription.
 */
export const withLateEditorConfig = <E, R>(
  config: ClientServerConfig,
  liveUpdates: Stream.Stream<ServerConfigStreamEvent, E, R>,
  launcher: EditorDiscovery,
  storageChanges: Stream.Stream<StorageStatus> = Stream.empty,
) => {
  const lateEditorConfig = Stream.fromEffect(launcher.resolveAvailableEditors()).pipe(
    Stream.filter(
      (editors) =>
        editors.join() !== config.availableEditors.join() ||
        (editors.includes("file-manager") && config.shellRevealInFileManagerKind === undefined),
    ),
    // Join the same service-scoped probe even if the first snapshot timed out.
    Stream.mapEffect((editors) =>
      resolveEditorConfig(editors, launcher.resolveFileManagerRevealKind()),
    ),
    Stream.filter(
      (editorConfig) =>
        editorConfig.availableEditors.join() !== config.availableEditors.join() ||
        editorConfig.shellRevealInFileManagerKind !== config.shellRevealInFileManagerKind,
    ),
    Stream.map((editorConfig) => ({ type: "editorsResolved" as const, editorConfig })),
  );

  const storageUpdates = storageChanges.pipe(
    Stream.map((storage) => ({ type: "storageChecked" as const, storage })),
  );

  return Stream.merge(liveUpdates, Stream.merge(lateEditorConfig, storageUpdates)).pipe(
    Stream.mapAccum(
      (): ClientServerConfig => config,
      (current, event): readonly [ClientServerConfig, ReadonlyArray<ServerConfigStreamEvent>] => {
        switch (event.type) {
          case "editorsResolved": {
            const {
              availableEditors: _editors,
              shellRevealInFileManager: _reveal,
              shellRevealInFileManagerKind: _revealKind,
              ...rest
            } = current;
            const next = { ...rest, ...event.editorConfig };
            return [next, [{ version: 1, type: "snapshot", config: next }]];
          }
          case "storageChecked": {
            if (
              current.storage !== undefined &&
              DiskSpaceMonitor.sameStorageReport(current.storage, event.storage)
            ) {
              return [current, []];
            }
            const next = { ...current, storage: event.storage };
            return [next, [{ version: 1, type: "snapshot", config: next }]];
          }
          case "keybindingsUpdated":
            return [{ ...current, ...event.payload }, [event]];
          case "providerStatuses": {
            // The absence of teamRules clears a previous hold. A later
            // editor or storage snapshot must keep that change.
            const { teamRules: _previous, ...config } = current;
            return [{ ...config, ...event.payload }, [event]];
          }
          case "settingsUpdated":
            return [{ ...current, settings: event.payload.settings }, [event]];
          // Themes and usage-limit sources never ride in a snapshot; clients
          // carry their projected values across one.
          default:
            return [current, [event]];
        }
      },
    ),
  );
};

function unexpectedCompatibilityError(error: never): never {
  throw new Error(`Unhandled compatibility error: ${String(error)}`);
}

const persistChatAttachments = Effect.fn("ws.assets.persistChatAttachments")(function* (input: {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly attachments: ReadonlyArray<{
    readonly type: "image";
    readonly name: string;
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly dataUrl: string;
  }>;
}) {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.forEach(
    input.attachments.map((attachment, index) => ({ attachment, index })),
    Effect.fn("ws.assets.persistChatAttachment")(function* ({ attachment, index }) {
      const parsed = parseBase64DataUrl(attachment.dataUrl);
      if (parsed === null || parsed.mimeType !== attachment.mimeType.toLowerCase()) {
        return yield* new PersistChatAttachmentsError({
          message: `Attachment ${attachment.name} has an invalid image payload.`,
        });
      }
      const bytes = yield* Effect.fromResult(Base64.decode(parsed.base64)).pipe(
        Effect.mapError(
          (cause) =>
            new PersistChatAttachmentsError({
              message: `Attachment ${attachment.name} is not valid base64.`,
              cause,
            }),
        ),
      );
      if (bytes.byteLength !== attachment.sizeBytes) {
        return yield* new PersistChatAttachmentsError({
          message: `Attachment ${attachment.name} size does not match its payload.`,
        });
      }
      const rawId = createDeterministicAttachmentId(input.threadId, `${input.messageId}:${index}`);
      if (rawId === null) {
        return yield* new PersistChatAttachmentsError({
          message: "Could not allocate an attachment identifier.",
        });
      }
      const persisted = {
        type: "image" as const,
        id: ChatAttachmentId.make(rawId),
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
      };
      yield* fileSystem
        .writeFile(path.join(config.attachmentsDir, attachmentRelativePath(persisted)!), bytes)
        .pipe(
          Effect.mapError(
            (cause) =>
              new PersistChatAttachmentsError({
                message: `Could not persist attachment ${attachment.name}.`,
                cause,
              }),
          ),
        );
      return persisted;
    }),
    { concurrency: 2 },
  );
});

function projectEntriesFailureContext(error: WorkspaceEntries.WorkspaceEntriesError): {
  readonly failure: ProjectEntriesFailure;
  readonly normalizedCwd?: string;
  readonly timeout?: string;
  readonly detail?: string;
} {
  switch (error._tag) {
    case "WorkspaceRootNotExistsError":
      return {
        failure: "workspace_root_not_found",
        normalizedCwd: error.normalizedWorkspaceRoot,
      };
    case "WorkspaceRootCreateFailedError":
      return {
        failure: "workspace_root_create_failed",
        normalizedCwd: error.normalizedWorkspaceRoot,
      };
    case "WorkspaceRootStatFailedError":
      return {
        failure: "workspace_root_stat_failed",
        normalizedCwd: error.normalizedWorkspaceRoot,
        detail: error.phase,
      };
    case "WorkspaceRootNotDirectoryError":
      return {
        failure: "workspace_root_not_directory",
        normalizedCwd: error.normalizedWorkspaceRoot,
      };
    case "WorkspaceEntriesReadDirectoryError":
      return {
        failure: "directory_list_failed",
        ...(error.cwd !== undefined ? { normalizedCwd: error.cwd } : {}),
        detail: error.message,
      };
    case "WorkspaceSearchIndexCreateFailed":
      return {
        failure: "search_index_create_failed",
        normalizedCwd: error.cwd,
        detail: error.reason,
      };
    case "WorkspaceSearchIndexScanTimedOut":
      return {
        failure: "search_index_scan_timed_out",
        normalizedCwd: error.cwd,
        timeout: error.timeout,
      };
    case "WorkspaceSearchIndexSearchFailed":
      return {
        failure: "search_index_search_failed",
        normalizedCwd: error.cwd,
        detail: error.reason,
      };
    default:
      return unexpectedCompatibilityError(error);
  }
}

function filesystemBrowseFailureContext(error: WorkspaceEntries.WorkspaceEntriesBrowseError): {
  readonly failure: FilesystemBrowseFailure;
  readonly parentPath?: string;
  readonly platform?: string;
  readonly missing?: boolean;
  readonly message?: string;
} {
  switch (error._tag) {
    case "WorkspaceEntriesWindowsPathUnsupportedError":
      return { failure: "windows_path_unsupported", platform: error.platform };
    case "WorkspaceEntriesCurrentProjectRequiredError":
      return { failure: "current_project_required" };
    case "WorkspaceEntriesReadDirectoryError": {
      const message = WorkspaceEntries.readDirectoryFailureMessage(error.parentPath, error.cause);
      return {
        failure: "read_directory_failed",
        parentPath: error.parentPath,
        ...(WorkspaceEntries.readDirectoryMissing(error.cause) ? { missing: true } : {}),
        ...(message === undefined ? {} : { message }),
      };
    }
    default:
      return unexpectedCompatibilityError(error);
  }
}

function projectFileFailureContext(
  error:
    | WorkspaceFileSystem.WorkspaceFileSystemError
    | WorkspacePaths.WorkspacePathOutsideRootError,
): {
  readonly failure: ProjectFileFailure;
  readonly resolvedPath?: string;
  readonly resolvedWorkspaceRoot?: string;
  readonly operation?: ProjectFileOperation;
  readonly operationPath?: string;
  readonly reason?: "protected";
} {
  switch (error._tag) {
    case "WorkspacePathOutsideRootError":
      return { failure: "workspace_path_outside_root" };
    case "WorkspaceFileSystemOperationError":
      return {
        failure: "operation_failed",
        resolvedPath: error.resolvedPath,
        operation: error.operation,
        operationPath: error.operationPath,
        ...(error.reason === undefined ? {} : { reason: error.reason }),
      };
    case "WorkspaceFilePathEscapeError":
      return {
        failure: "resolved_path_outside_root",
        resolvedPath: error.resolvedPath,
        resolvedWorkspaceRoot: error.resolvedWorkspaceRoot,
      };
    case "WorkspacePathNotFileError":
      return { failure: "path_not_file", resolvedPath: error.resolvedPath };
    case "WorkspaceBinaryFileError":
      return { failure: "binary_file", resolvedPath: error.resolvedPath };
    default:
      return unexpectedCompatibilityError(error);
  }
}

const PROVIDER_STATUS_DEBOUNCE_MS = 200;

// Handlers register per group; composer drafts, native connection edits, scheduled tasks and
// the PR check-failure log have their own layers. The group-wide `toLayer` typing grows with
// the square of the group, so new methods past this size join as single handlers instead of
// tripping TypeScript's instantiation limit.
const ServerWsCoreRpcGroup = WsCoreRpcGroup.middleware(RpcInstrumentation).omit(
  WS_METHODS.pullRequestsCheckFailureLog,
  WS_METHODS.terminalOpen,
  WS_METHODS.terminalAttach,
  WS_METHODS.terminalRestart,
  WS_METHODS.terminalClose,
  WS_METHODS.scheduledTasksList,
  WS_METHODS.scheduledTasksSubscribe,
  WS_METHODS.scheduledTasksUpsert,
  WS_METHODS.scheduledTasksSetEnabled,
  WS_METHODS.scheduledTasksDelete,
  WS_METHODS.scheduledTasksRunNow,
  WS_METHODS.scheduledTasksRotateWebhookToken,
  WS_METHODS.scheduledTasksListWebhookDeliveries,
  WS_METHODS.scheduledTasksGetWebhookDelivery,
  WS_METHODS.serverSubscribeMachineResources,
  WS_METHODS.serverRunMachineResourceAction,
);
// When a resuming client's cursor is more than this many events behind the
// current head, skip the per-event catch-up replay and send a fresh shell
// snapshot instead. Replaying each intervening event costs a shell refetch;
// past this gap a single O(active-threads) snapshot is cheaper and bounded.
// Matches the event store's default page size (DEFAULT_READ_FROM_SEQUENCE_LIMIT).
const SHELL_RESUME_MAX_GAP = 1_000;

/**
 * The sequence a shell subscriber resumes from, or undefined when it gets a
 * full snapshot. A client at sequence 0 (or below) holds nothing, so replaying
 * the whole event log would rebuild the snapshot one event at a time; the
 * snapshot is the same result in one read.
 */
export const shellResumeSequence = (afterSequence: number | undefined): number | undefined =>
  afterSequence !== undefined && afterSequence > 0 ? afterSequence : undefined;
// Row count alone does not bound replay memory: a few events with large tool
// payloads can decode to gigabytes. Before replaying, sum the serialized
// payload bytes of the range in SQL and reset with a snapshot past this budget.
const ORCHESTRATION_REPLAY_PAYLOAD_BUDGET_BYTES = 8 * 1024 * 1024;

function toAuthAccessStreamEvent(
  change: PairingGrantStore.BootstrapCredentialChange | SessionStore.SessionCredentialChange,
  revision: number,
  currentSessionId: AuthSessionId,
): AuthAccessStreamEvent {
  switch (change.type) {
    case "pairingLinkUpserted":
      return {
        version: 1,
        revision,
        type: "pairingLinkUpserted",
        payload: { ...change.pairingLink, ...authScopeResponse(change.pairingLink.scopes) },
      };
    case "pairingLinkRemoved":
      return {
        version: 1,
        revision,
        type: "pairingLinkRemoved",
        payload: { id: change.id },
      };
    case "clientUpserted":
      return {
        version: 1,
        revision,
        type: "clientUpserted",
        payload: {
          ...change.clientSession,
          ...authScopeResponse(change.clientSession.scopes),
          current: change.clientSession.sessionId === currentSessionId,
        },
      };
    case "clientRemoved":
      return {
        version: 1,
        revision,
        type: "clientRemoved",
        payload: { sessionId: change.sessionId },
      };
  }
}

const isClientSurface = Schema.is(ClientSurface);
const isClientConnectionMethod = Schema.is(ClientConnectionMethod);
const isClientDeviceType = Schema.is(ClientDeviceType);
const isClientOs = Schema.is(ClientOs);
const isClientWebDeployment = Schema.is(ClientWebDeployment);
const MAX_CLIENT_APP_VERSION_LENGTH = 64;
const MAX_CLIENT_BROWSER_LENGTH = 64;
const MAX_CLIENT_DEVICE_MODEL_LENGTH = 80;

export function hasCompatibleOrchestrationProtocol(url: URL): boolean {
  return (
    url.searchParams.get(ORCHESTRATION_PROTOCOL_QUERY_PARAM) ===
    String(ORCHESTRATION_PROTOCOL_VERSION)
  );
}

export function shouldUseBoundedThreadSnapshot(input: {
  readonly acceptBoundedSnapshot?: boolean;
}): boolean {
  return input.acceptBoundedSnapshot === true;
}

// Optional client identity announced on the /ws upgrade URL next to wsTicket.
// Lenient by design: absent or malformed values degrade to {} so a connection
// never fails over attribution metadata.
function readClientConnectionOrigin(
  request: HttpServerRequest.HttpServerRequest,
): OrchestrationClientOrigin {
  const url = HttpServerRequest.toURL(request);
  if (Option.isNone(url)) {
    return {};
  }
  const surface = url.value.searchParams.get("clientSurface");
  const appVersion = url.value.searchParams.get("clientAppVersion")?.trim() ?? "";
  return {
    ...(isClientSurface(surface) ? { surface } : {}),
    ...(appVersion !== "" && appVersion.length <= MAX_CLIENT_APP_VERSION_LENGTH
      ? { appVersion }
      : {}),
  };
}

// Client telemetry stays in this socket's RPC layer. It must not become a
// server-global "current client" because several client types can connect at once.
function readClientAnalyticsProps(request: HttpServerRequest.HttpServerRequest) {
  const url = HttpServerRequest.toURL(request);
  if (Option.isNone(url)) {
    return {};
  }

  const surface = url.value.searchParams.get("clientSurface");
  const appVersion = url.value.searchParams.get("clientAppVersion")?.trim() ?? "";
  const deviceType = url.value.searchParams.get("clientDeviceType");
  const os = url.value.searchParams.get("clientOs");
  const webDeployment = url.value.searchParams.get("clientWebDeployment");
  const browser = url.value.searchParams.get("clientBrowser")?.trim() ?? "";
  const connectionMethod = url.value.searchParams.get("connectionMethod");
  const rawOsMajorVersion = url.value.searchParams.get("clientOsMajorVersion") ?? "";
  const osMajorVersion = Number(rawOsMajorVersion);
  const deviceModel = url.value.searchParams.get("clientDeviceModel")?.trim() ?? "";
  const isMobile = surface === "mobile";
  const hasOsMajorVersion =
    isMobile && rawOsMajorVersion !== "" && Number.isInteger(osMajorVersion) && osMajorVersion > 0;
  const hasDeviceModel =
    isMobile && deviceModel !== "" && deviceModel.length <= MAX_CLIENT_DEVICE_MODEL_LENGTH;

  return {
    ...(isClientSurface(surface) ? { surface } : {}),
    ...(appVersion !== "" && appVersion.length <= MAX_CLIENT_APP_VERSION_LENGTH
      ? { appVersion, clientAppVersion: appVersion }
      : {}),
    ...(isClientOs(os)
      ? {
          clientOs: os,
          ...(isMobile && (os === "iOS" || os === "Android") ? { os } : {}),
        }
      : {}),
    ...(isClientDeviceType(deviceType) ? { clientDeviceType: deviceType } : {}),
    ...(surface === "web" && isClientWebDeployment(webDeployment) ? { webDeployment } : {}),
    ...(surface === "web" && browser !== "" && browser.length <= MAX_CLIENT_BROWSER_LENGTH
      ? { clientBrowser: browser }
      : {}),
    ...(hasOsMajorVersion ? { osMajorVersion, clientOsMajorVersion: osMajorVersion } : {}),
    ...(hasDeviceModel ? { deviceModel, clientDeviceModel: deviceModel } : {}),
    ...(isClientConnectionMethod(connectionMethod) ? { connectionMethod } : {}),
  };
}

const canReplayPersistedRange = Effect.fnUntraced(function* (
  afterSequence: number,
  headSequence: number,
  maxGap: number,
) {
  const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;

  const replayGap = headSequence - afterSequence;
  if (replayGap < 0 || replayGap > maxGap) {
    return false;
  }
  const stats = yield* applicationEvents.getReplayStats({
    afterSequence,
    throughSequence: headSequence,
  });
  if (stats.rawPayloadBytes > ORCHESTRATION_REPLAY_PAYLOAD_BUDGET_BYTES) {
    yield* Effect.logDebug("orchestration replay replaced by snapshot", {
      afterSequence,
      headSequence,
      replayGap,
      eventCount: stats.eventCount,
      payloadBytes: stats.rawPayloadBytes,
      payloadBudgetBytes: ORCHESTRATION_REPLAY_PAYLOAD_BUDGET_BYTES,
    });
    return false;
  }
  return true;
});

const enrichProjectShells = Effect.fn("ws.orchestrationV2.enrichProjectShells")(
  (projects: ReadonlyArray<OrchestrationProjectShell>) =>
    Effect.flatMap(ProjectEnrichmentService.ProjectEnrichmentService, (projectEnrichment) =>
      Effect.forEach(
        projects,
        (project) =>
          // Non-blocking: emit with cached identity (or null) and schedule
          // background resolution. subscribeChanges is attached before
          // loadSnapshot, so later identity completions push refreshed
          // shells for multi-env grouping without blocking the initial
          // snapshot or completion marker on slow git probes.
          // A project with no folder has no repository to look up.
          project.workspaceRoot === null
            ? Effect.succeed({ project, repositoryIdentityResolved: false })
            : projectEnrichment.getAvailable(project.workspaceRoot).pipe(
                Effect.map((enrichment) => ({
                  project: {
                    ...project,
                    repositoryIdentity: enrichment.repositoryIdentity,
                  },
                  repositoryIdentityResolved: enrichment.repositoryIdentityResolved,
                })),
              ),
        { concurrency: 16 },
      ).pipe(
        Effect.map((enriched) => ({
          projects: enriched.map((entry) => entry.project),
          resolvedRepositoryIdentityRoots: enriched.flatMap((entry) =>
            entry.repositoryIdentityResolved && entry.project.workspaceRoot !== null
              ? [entry.project.workspaceRoot]
              : [],
          ),
        })),
      ),
    ),
);

export const subscribeOrchestrationV2Thread = Effect.fn("ws.orchestrationV2.subscribeThread")(
  function* (input: {
    readonly threadId: ThreadId;
    readonly afterSequence?: number;
    readonly requestCompletionMarker?: boolean;
    readonly acceptBoundedSnapshot?: boolean;
    readonly boundLongTurns?: boolean;
  }) {
    const threadManagement = yield* ThreadManagementService.ThreadManagementService;
    const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;

    yield* Effect.annotateCurrentSpan({
      "orchestration_v2.thread_id": input.threadId,
    });
    yield* threadManagement.ensureLegacyTranscript(input.threadId).pipe(
      Effect.mapError(
        (cause) =>
          new OrchestrationV2GetThreadProjectionError({
            threadId: input.threadId,
            message: `Failed to hydrate migrated thread ${input.threadId}`,
            cause,
          }),
      ),
    );

    const eventStreamFrom = (afterSequence: number) =>
      threadManagement
        .streamStoredEventsFrom({
          threadId: input.threadId,
          afterSequence,
        })
        .pipe(
          Stream.map((stored) => ({
            kind: "event" as const,
            sequence: stored.sequence,
            event: projectDomainEventForWire(stored.event),
          })),
          coalesceThreadLiveStream,
          Stream.mapError(
            (cause) =>
              new OrchestrationV2GetThreadProjectionError({
                threadId: input.threadId,
                message: `Failed while streaming orchestration V2 thread ${input.threadId}`,
                cause,
              }),
          ),
        );

    const loadReplayThrough = (afterSequence: number, throughSequence: number) =>
      applicationEvents
        .readAgentEvents({
          threadId: input.threadId,
          afterSequence,
          throughSequence,
          limit: THREAD_RESUME_MAX_REPLAY_EVENTS + 1,
        })
        .pipe(
          Stream.map((stored) => ({
            kind: "event" as const,
            sequence: stored.sequence,
            event: projectDomainEventForWire(stored.event),
          })),
          Stream.runCollect,
          Effect.map((items) => Array.from(items)),
          Effect.mapError(
            (cause) =>
              new OrchestrationV2GetThreadProjectionError({
                threadId: input.threadId,
                message: `Failed while replaying orchestration V2 thread ${input.threadId}`,
                cause,
              }),
          ),
        );

    const completionMarker =
      input.requestCompletionMarker === true
        ? Stream.make({ kind: "synchronized" as const })
        : Stream.empty;

    const snapshotThenLive = Effect.fn("ws.orchestrationV2.threadSnapshotThenLive")(function* () {
      const useBoundedSnapshot = shouldUseBoundedThreadSnapshot(input);
      const snapshot = yield* (
        useBoundedSnapshot
          ? threadManagement.getThreadSnapshotWindow(input.threadId, {
              rowLimit: THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
              userTurnLimit: THREAD_HISTORY_PAGE_POLICY.maxUserTurns,
              boundLongTurns: input.boundLongTurns === true,
            })
          : threadManagement.getThreadSnapshot(input.threadId)
      ).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestrationV2GetThreadProjectionError({
              threadId: input.threadId,
              message: `Failed to load orchestration V2 thread ${input.threadId}`,
              cause,
            }),
        ),
      );
      const { snapshotSequence } = snapshot;
      const snapshotItem = useBoundedSnapshot
        ? buildBoundedThreadStreamSnapshot({
            ...snapshot,
            boundLongTurns: input.boundLongTurns === true,
          })
        : {
            kind: "snapshot" as const,
            snapshotSequence,
            projection: projectThreadProjectionForWire(snapshot.projection),
          };
      return Stream.concat(
        Stream.concat(rpcInitialItems([snapshotItem]), completionMarker),
        eventStreamFrom(snapshotSequence),
      );
    });

    // When the client already holds the projection (cached, or loaded over
    // HTTP) it passes that snapshot's sequence, and we resume by replaying
    // persisted events after it instead of re-sending the (potentially
    // multi-KB) snapshot frame over the socket. The event sink subscribes
    // to live events before reading the persisted tail, so no event
    // published during the replay window is lost; overlapping events are
    // deduped by sequence on the client.
    if (input.afterSequence !== undefined) {
      const highWater = yield* applicationEvents.latestAgentSequence(input.threadId).pipe(
        Effect.mapError(
          (cause) =>
            new OrchestrationV2GetThreadProjectionError({
              threadId: input.threadId,
              message: `Failed to prepare orchestration V2 thread ${input.threadId} replay`,
              cause,
            }),
        ),
      );
      if (
        input.afterSequence > highWater ||
        // Retention removed history after the cursor (ThreadHistoryRetention): snapshot.
        (yield* applicationEvents
          .threadHistoryCompactedAfter({
            threadId: input.threadId,
            afterSequence: input.afterSequence,
          })
          .pipe(Effect.orElseSucceed(() => true)))
      ) {
        return yield* snapshotThenLive();
      }
      const stats = yield* applicationEvents
        .getAgentReplayStats({
          threadId: input.threadId,
          afterSequence: input.afterSequence,
          throughSequence: highWater,
          maxEvents: THREAD_RESUME_MAX_REPLAY_EVENTS,
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new OrchestrationV2GetThreadProjectionError({
                threadId: input.threadId,
                message: `Failed to measure orchestration V2 thread ${input.threadId} replay`,
                cause,
              }),
          ),
        );
      // Bound stored JSON before decoding, then check projected event
      // size separately. Neither byte count is a bound on process memory.
      if (
        stats.eventCount > THREAD_RESUME_MAX_REPLAY_EVENTS ||
        !isThreadReplayRawPayloadSafe(stats.rawPayloadBytes)
      ) {
        return yield* snapshotThenLive();
      }
      if (stats.hasCreateEvent) {
        const shell = yield* threadManagement.getThreadShell(input.threadId).pipe(
          Effect.mapError(
            (cause) =>
              new OrchestrationV2GetThreadProjectionError({
                threadId: input.threadId,
                message: `Failed to locate recreated orchestration V2 thread ${input.threadId}`,
                cause,
              }),
          ),
        );
        // A retained creation can belong to a thread already deleted.
        // Only replace its bounded replay when a snapshot can exist.
        if (shell !== null) return yield* snapshotThenLive();
      }
      // A resume replays only the latest of each run's in-flight tool updates,
      // as the live tail does, so a long command's output does not resend.
      const replay = coalesceLiveToolUpdatedEvents(
        yield* loadReplayThrough(input.afterSequence, highWater),
      );
      const plan = decideThreadResume({
        afterSequence: input.afterSequence,
        highWater,
        replayEventCount: replay.length,
        replayEncodedBytes: threadReplayEncodedBytes(replay),
      });
      if (plan.mode === "snapshot") {
        return yield* snapshotThenLive();
      }
      return Stream.concat(
        Stream.concat(rpcInitialItems(replay), completionMarker),
        eventStreamFrom(highWater),
      );
    }

    return yield* snapshotThenLive();
  },
);

const RETRY_COALESCED_THREAD_SHELL = Symbol("retry-coalesced-thread-shell");

type CoalescedThreadShellResult = Effect.Success<
  ReturnType<ThreadManagementService.ThreadManagementServiceShape["getThreadShell"]>
>;
type CoalescedThreadShellError = Effect.Error<
  ReturnType<ThreadManagementService.ThreadManagementServiceShape["getThreadShell"]>
>;
type CoalescedThreadShellDeferred = Deferred.Deferred<
  CoalescedThreadShellResult | typeof RETRY_COALESCED_THREAD_SHELL,
  CoalescedThreadShellError
>;

const inFlightThreadShellReads = new WeakMap<object, Map<string, CoalescedThreadShellDeferred>>();

/**
 * Coalesces concurrent `getThreadShell` reads across live WS subscribers for the
 * same `(threadId, sequence)` event without caching past completion. Keying by
 * `sequence` guarantees a newer event never joins a read that started before it
 * committed, and leader interruption signals followers to re-issue cleanly.
 */
export const loadCoalescedThreadShell = (
  threadManagement: Pick<ThreadManagementService.ThreadManagementServiceShape, "getThreadShell">,
  threadId: ThreadId,
  sequence: number,
): Effect.Effect<CoalescedThreadShellResult, CoalescedThreadShellError> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      let byKey = inFlightThreadShellReads.get(threadManagement);
      if (byKey === undefined) {
        byKey = new Map();
        inFlightThreadShellReads.set(threadManagement, byKey);
      }
      const key = `${threadId}:${sequence}`;
      const existing = byKey.get(key);
      if (existing !== undefined) {
        const shared = yield* restore(Deferred.await(existing));
        if (shared === RETRY_COALESCED_THREAD_SHELL) {
          return yield* restore(loadCoalescedThreadShell(threadManagement, threadId, sequence));
        }
        return shared;
      }
      const deferred = yield* Deferred.make<
        CoalescedThreadShellResult | typeof RETRY_COALESCED_THREAD_SHELL,
        CoalescedThreadShellError
      >();
      byKey.set(key, deferred);
      const exit = yield* Effect.exit(restore(threadManagement.getThreadShell(threadId))).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (byKey.get(key) === deferred) {
              byKey.delete(key);
            }
          }),
        ),
      );
      if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
        yield* Deferred.succeed(deferred, RETRY_COALESCED_THREAD_SHELL);
        return yield* exit;
      }
      yield* Deferred.done(deferred, exit);
      return yield* exit;
    }),
  );

export const subscribeOrchestrationV2Shell = Effect.fn("ws.orchestrationV2.subscribeShell")(
  function* (input: {
    readonly afterSequence?: number;
    readonly requestCompletionMarker?: boolean;
    readonly compact?: boolean;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const threadManagement = yield* ThreadManagementService.ThreadManagementService;
    const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const projectService = yield* ProjectService.ProjectService;
    const projectEnrichment = yield* ProjectEnrichmentService.ProjectEnrichmentService;
    const compact = input.compact === true;
    const knownThreadIds = compact ? new Set<ThreadId>() : null;
    const knownParents = compact ? new Map<ThreadId, ThreadId | null>() : null;
    let knownParentsSeeded = false;
    let projectsByIdCache: Map<string, OrchestrationProjectShell> | null = null;
    const getProjectsById = Effect.fn("ws.orchestrationV2.compactProjectsById")(function* () {
      if (projectsByIdCache !== null) return projectsByIdCache;
      const list = yield* projects.listShells();
      projectsByIdCache = new Map(indexProjectsById(list));
      return projectsByIdCache;
    });

    const enrichmentChanges = yield* projectEnrichment.subscribeChanges;
    const loadProjectMetadataSnapshot = Effect.fn("ws.orchestrationV2.loadProjectMetadataSnapshot")(
      function* (snapshotSequence: number) {
        const list = yield* projects.listShells();
        if (compact) projectsByIdCache = new Map(indexProjectsById(list));
        const enriched = yield* enrichProjectShells(list);
        return {
          snapshot: {
            schemaVersion: ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
            snapshotSequence,
            projects: enriched.projects,
            threads: [],
            archivedThreads: [],
          } as OrchestrationV2ShellSnapshot,
          resolvedRepositoryIdentityRoots: enriched.resolvedRepositoryIdentityRoots,
        };
      },
    );
    const loadSnapshot = Effect.fn("ws.orchestrationV2.loadShellSnapshot")(function* () {
      const base = yield* withReadSnapshot(
        sql,
        Effect.gen(function* () {
          const threads = yield* threadManagement.getShellSnapshot({ location: "active" });
          const projectShells = yield* projects.listShells();
          const snapshotSequence = yield* applicationEvents.latestApplicationSequence;
          const activeThreads = compact
            ? yield* compactActiveThreadShellsWithAncestors({
                threads: threads.threads,
                projects: projectShells,
                activeSubagentChildIds: yield* loadActiveSubagentChildIds(sql),
                loadThreadShell: (threadId) => threadManagement.getThreadShell(threadId),
              })
            : threads.threads;
          if (compact) {
            const projectMap = indexProjectsById(projectShells);
            projectsByIdCache = new Map(projectMap);
            knownThreadIds?.clear();
            knownParents?.clear();
            for (const thread of activeThreads) {
              knownThreadIds?.add(thread.id);
              if (isNestedSubagentShell(thread, projectMap)) {
                knownParents?.set(thread.id, thread.lineage.parentThreadId);
              }
            }
            knownParentsSeeded = true;
          }
          return buildActiveShellSnapshot({
            projects: projectShells,
            threads: { ...threads, threads: activeThreads },
            snapshotSequence,
          });
        }),
      );
      const enriched = yield* enrichProjectShells(base.projects);
      return {
        snapshot: { ...base, projects: enriched.projects } as OrchestrationV2ShellSnapshot,
        resolvedRepositoryIdentityRoots: enriched.resolvedRepositoryIdentityRoots,
      };
    });
    const projectItem = Effect.fn("ws.orchestrationV2.projectShellItem")(function* (
      stored: Extract<ShellApplicationEvent, { readonly aggregateKind: "project" }>,
    ) {
      if (stored.type === "project.deleted") {
        projectsByIdCache?.delete(stored.aggregateId);
        return {
          kind: "project.removed" as const,
          sequence: stored.sequence,
          projectId: stored.aggregateId,
        };
      }
      const project = yield* projectService.getShell(stored.aggregateId);
      return Option.match(project, {
        onNone: () => {
          projectsByIdCache?.delete(stored.aggregateId);
          return {
            kind: "project.removed" as const,
            sequence: stored.sequence,
            projectId: stored.aggregateId,
          };
        },
        onSome: (value) => {
          projectsByIdCache?.set(value.id, value);
          return {
            kind: "project.updated" as const,
            sequence: stored.sequence,
            project: value,
          };
        },
      });
    });

    // Coalescing makes each per-thread shell read represent every event
    // for that thread in the current window; reading only the affected
    // threads keeps the cost of a busy stream independent of how many
    // threads exist overall.
    // Skips the shell read of a thread whose events in this window change
    // nothing the shell shows but its activity times (ws.shellProjectionGate.ts).
    const shellGate = makeShellProjectionGate();
    const projectShellItems = Effect.fn("ws.orchestrationV2.projectShellItems")(function* (
      events: ReadonlyArray<GatedShellApplicationEvent>,
    ) {
      const nowMs = yield* Clock.currentTimeMillis;
      const eventsByThread = new Map<ThreadId, Array<GatedShellApplicationEvent>>();
      for (const stored of events) {
        if ("aggregateKind" in stored) continue;
        const threadEvents = eventsByThread.get(stored.event.threadId);
        if (threadEvents === undefined) eventsByThread.set(stored.event.threadId, [stored]);
        else threadEvents.push(stored);
      }
      const unreadThreadIds = new Set<ThreadId>();
      for (const [threadId, threadEvents] of eventsByThread) {
        if (shellGate.shouldProject(threadId, threadEvents, nowMs)) {
          shellGate.recordProjected(threadId, nowMs);
        } else {
          unreadThreadIds.add(threadId);
        }
      }
      const coalesced = coalesceShellApplicationEvents(events).filter(
        (stored) => "aggregateKind" in stored || !unreadThreadIds.has(stored.event.threadId),
      );
      // Read affected shells/projects concurrently without mutating stream state.
      const loaded = yield* Effect.forEach(
        coalesced,
        (stored) =>
          Effect.gen(function* () {
            if ("aggregateKind" in stored) {
              const item = yield* projectItem(stored);
              return { kind: "project" as const, item };
            }
            const shell = yield* loadCoalescedThreadShell(
              threadManagement,
              stored.event.threadId,
              stored.sequence,
            );
            return { kind: "thread" as const, stored, shell };
          }),
        { concurrency: 8 },
      );
      if (!compact || knownThreadIds === null) {
        return loaded.map((entry) =>
          entry.kind === "project"
            ? entry.item
            : shellStreamItemFromThreadShell({ stored: entry.stored, shell: entry.shell }),
        );
      }
      // Resolve omitted ancestors and advance knownThreadIds strictly in
      // delivery order so concurrent reads cannot attach a shared ancestor
      // only to a later sibling.
      const threadEntries = loaded.filter((entry) => entry.kind === "thread");
      const hasRetainedDescendant = (threadId: ThreadId) =>
        Effect.gen(function* () {
          if (knownParents === null) return false;
          if (!knownParentsSeeded) {
            const [threads, projectShells, activeSubagentChildIds] = yield* Effect.all([
              threadManagement.getShellSnapshot({ location: "active" }),
              projects.listShells(),
              loadActiveSubagentChildIds(sql),
            ]);
            const projectMap = indexProjectsById(projectShells);
            projectsByIdCache = new Map(projectMap);
            const activeThreads = yield* compactActiveThreadShellsWithAncestors({
              threads: threads.threads,
              projects: projectShells,
              activeSubagentChildIds,
              loadThreadShell: (id) => threadManagement.getThreadShell(id),
            });
            for (const thread of activeThreads) {
              if (isNestedSubagentShell(thread, projectMap) && !knownParents.has(thread.id)) {
                knownParents.set(thread.id, thread.lineage.parentThreadId);
              }
            }
            knownParentsSeeded = true;
          }
          return hasKnownChild(knownParents, threadId);
        });
      const resolved = yield* resolveCompactBatchThreadShells({
        entries: threadEntries.map((entry) => ({
          threadId: entry.stored.event.threadId,
          shell: entry.shell,
        })),
        knownThreadIds,
        ...(knownParents === null ? {} : { knownParents }),
        getProjectsById,
        loadThreadShell: (threadId) => threadManagement.getThreadShell(threadId),
        hasRetainedDescendant,
      });
      let threadIndex = 0;
      return loaded.map((entry) => {
        if (entry.kind === "project") return entry.item;
        const next = resolved[threadIndex++]!;
        return shellStreamItemFromThreadShell({
          stored: entry.stored,
          shell: next.shell,
          ...(next.ancestors === undefined ? {} : { ancestors: next.ancestors }),
          ...(next.keepArchivedBridge === true ? { keepArchivedBridge: true } : {}),
        });
      });
    });

    const toShellStream = <E, R>(stream: Stream.Stream<GatedShellApplicationEvent, E, R>) =>
      stream.pipe(
        Stream.groupedWithin(512, Duration.millis(50)),
        Stream.mapEffect((events) => projectShellItems(Array.from(events))),
        Stream.flatMap(Stream.fromIterable),
        skipUnchangedThreadShells,
      );

    const liveFrom = (afterSequence: number) =>
      bufferLiveStream(
        toShellStream(
          applicationEvents.streamProjectedApplicationEvents({
            afterSequence,
            project: toGatedShellApplicationEvent,
          }),
        ),
      );

    const enrichmentRefreshes = Stream.fromSubscription(enrichmentChanges).pipe(
      Stream.filter((change) => change.repositoryIdentityResolved),
      Stream.groupedWithin(64, Duration.millis(25)),
      // Build the refresh from the identities the changes carry. Re-enriching
      // every project here re-requested each expired root, whose resolution
      // published again, so one expiry kept every subscriber reloading every
      // project's metadata once a minute.
      Stream.mapEffect((changes) =>
        Effect.gen(function* () {
          const identities = new Map(
            Array.from(changes, (change) => [
              change.workspaceRoot,
              change.enrichment.repositoryIdentity,
            ]),
          );
          const snapshotSequence = yield* applicationEvents.latestApplicationSequence;
          const changedProjects = (yield* projects.listShells()).flatMap((project) =>
            project.workspaceRoot !== null && identities.has(project.workspaceRoot)
              ? [{ ...project, repositoryIdentity: identities.get(project.workspaceRoot) ?? null }]
              : [],
          );
          return shellStreamItemFromEnrichmentRefresh({
            snapshot: {
              schemaVersion: ORCHESTRATION_V2_PROJECTION_SCHEMA_VERSION,
              snapshotSequence,
              projects: changedProjects,
              threads: [],
              archivedThreads: [],
            } as OrchestrationV2ShellSnapshot,
            changes: Array.from(changes),
          });
        }),
      ),
    );

    // Always attach the enrichment subscription before the first load so
    // completions that race HTTP snapshot fetch still push a refresh.
    // When the client already holds a shell snapshot (cached, or loaded
    // over HTTP) it passes that snapshot's sequence. We still emit one
    // compact metadata refresh up front: getAvailable may have been cold on the
    // HTTP path (null identity), and enrichment PubSub events published
    // before this subscribe attached are dropped. Rehydrating here fills
    // repositoryIdentity for cross-environment project grouping even on
    // afterSequence resumes. Application events after the sequence still
    // stream as deltas; overlapping events are deduped by sequence on the
    // client.
    //
    // After the unmarked authoritative frame, emit a same-sequence
    // metadata-only frame for roots that already resolved successfully
    // (including cached null). Cold/failed roots stay unmarked and use
    // the PubSub enrichment path when they complete later.
    const completionMarker =
      input.requestCompletionMarker === true
        ? Stream.make({ kind: "synchronized" as const })
        : Stream.empty;
    const initialSnapshotItems = (loaded: {
      readonly snapshot: OrchestrationV2ShellSnapshot;
      readonly resolvedRepositoryIdentityRoots: ReadonlyArray<string>;
    }) =>
      rpcInitialItems(
        shellStreamItemsFromInitialSnapshot({
          snapshot: loaded.snapshot,
          resolvedRepositoryIdentityRoots: loaded.resolvedRepositoryIdentityRoots,
        }),
      );
    const initialEnrichmentItems = (loaded: {
      readonly snapshot: OrchestrationV2ShellSnapshot;
      readonly resolvedRepositoryIdentityRoots: ReadonlyArray<string>;
    }) =>
      rpcInitialItems(
        shellStreamItemsFromResumeSnapshot({
          snapshot: loaded.snapshot,
          resolvedRepositoryIdentityRoots: loaded.resolvedRepositoryIdentityRoots,
        }),
      );
    // Initial unmarked (+ optional same-load marked) always drains first.
    // Enrichment merges only with the post-prefix tail so a ready marked
    // refresh cannot interleave before the authoritative initial frame.
    const completionThenLive = (afterSequence: number) =>
      Stream.concat(completionMarker, liveFrom(afterSequence));

    const resumeAfter = shellResumeSequence(input.afterSequence);
    const stream = yield* Effect.gen(function* () {
      if (resumeAfter === undefined) {
        const loaded = yield* loadSnapshot();
        return composeShellStreamWithEnrichment({
          initial: initialSnapshotItems(loaded),
          tail: completionThenLive(loaded.snapshot.snapshotSequence),
          enrichment: enrichmentRefreshes,
        });
      }

      const highWater = yield* applicationEvents.latestApplicationSequence;
      if (
        !(yield* canReplayPersistedRange(resumeAfter, highWater, SHELL_RESUME_MAX_GAP)) ||
        // Retention removed thread history after the cursor (ThreadHistoryRetention): snapshot.
        (yield* applicationEvents
          .historyCompactedAfter(resumeAfter)
          .pipe(Effect.orElseSucceed(() => true)))
      ) {
        const loaded = yield* loadSnapshot();
        return composeShellStreamWithEnrichment({
          initial: initialSnapshotItems(loaded),
          tail: completionThenLive(loaded.snapshot.snapshotSequence),
          enrichment: enrichmentRefreshes,
        });
      }

      const loaded = yield* loadProjectMetadataSnapshot(highWater);
      const replay = toShellStream(
        applicationEvents
          .readApplicationEvents({
            afterSequence: resumeAfter,
            throughSequence: highWater,
          })
          .pipe(Stream.map(toGatedShellApplicationEvent)),
      );
      return composeShellStreamWithEnrichment({
        initial: initialEnrichmentItems(loaded),
        tail: Stream.concat(Stream.concat(replay, completionMarker), liveFrom(highWater)),
        enrichment: enrichmentRefreshes,
      });
    }).pipe(
      Effect.mapError(
        (cause) =>
          new OrchestrationV2GetShellSnapshotError({
            message: "Failed to prepare the application shell stream",
            cause,
          }),
      ),
    );

    return stream.pipe(
      dedupeShellEnrichment,
      Stream.mapError(
        (cause) =>
          new OrchestrationV2GetShellSnapshotError({
            message: "Failed while streaming the application shell",
            cause,
          }),
      ),
    );
  },
);

const layerWsRpc = (
  currentSession: EnvironmentAuth.AuthenticatedSession,
  clientOrigin: OrchestrationClientOrigin,
  clientAnalyticsProps: Readonly<Record<string, unknown>>,
  previewAutomationBroker: PreviewAutomationBroker.PreviewAutomationBroker["Service"],
  serverBrowser: ServerBrowser.ServerBrowser["Service"],
  designLayers: ProjectWorkspaceRpc.DesignWsHandlers["Service"],
  /** Who this connection's session is when it answers a card (1550), classified per answer. */
  answeredBy: Effect.Effect<CardAnswerProvenance>,
  /** The files this connection has read, which are the ones it may follow for changes (1728). */
  fileWatches: ConnectionFileWatches,
) =>
  ServerWsCoreRpcGroup.toLayer(
    Effect.gen(function* () {
      const currentSessionId = currentSession.sessionId;
      const copilotCanSelectHost = RpcAuthorization.canSelectCopilotSignInHost(currentSession);
      const sql = yield* SqlClient.SqlClient;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const intakeContext = yield* Effect.context<
        | ThreadManagementService.ThreadManagementService
        | ThreadLaunchService.ThreadLaunchService
        | FileSystem.FileSystem
        | ServerConfig.ServerConfig
      >();
      const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;
      const projectStore = yield* ProjectStore.ProjectStoreV2;
      const projectService = yield* ProjectService.ProjectService;
      const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const threadSearch = yield* ThreadSearch.ThreadSearch;

      const providerSessionsV2 = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const analytics = yield* AnalyticsService.AnalyticsService;
      // Client-origin attribution (#7774): every thread/turn the connecting
      // client starts is credited to its surface + app version. Best-effort:
      // attribution must never fail the user's command.
      const originProps = clientAnalyticsProps;
      const recordClientCommandAnalytics = (command: OrchestrationV2Command) => {
        switch (command.type) {
          case "message.dispatch":
            return analytics.record("client.turn.requested", originProps).pipe(Effect.ignore);
          default:
            return Effect.void;
        }
      };
      const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
      const threadMove = yield* ThreadMoveService.ThreadMoveService;
      const threadWorkspaceRestore = yield* ThreadWorkspaceRestore.ThreadWorkspaceRestore;
      const providerSessionManager = yield* ProviderSessionManager.ProviderSessionManagerV2;
      const secretRequests = yield* SecretRequests.SecretRequests;
      const accessRequests = yield* AccessRequests.AccessRequests;
      const pullRequests = yield* PullRequestService.PullRequestService;
      const pullRequestSync = yield* PullRequestSyncReactor.PullRequestSyncReactor;
      const deviceService = yield* DeviceService.DeviceService;
      const deviceHostContext =
        yield* Effect.context<Effect.Services<ReturnType<typeof remoteSshDeviceHosts>>>();
      const orchestrationEngine = yield* Orchestrator.OrchestratorV2;
      const crypto = yield* Crypto.Crypto;
      const serverCommandId = (tag: string) =>
        crypto.randomUUIDv4.pipe(
          Effect.orDie,
          Effect.map((id) => CommandId.make(`server:${tag}:${id}`)),
        );
      const resolvePullRequestSyncKey = (reference: PullRequestRef) =>
        reference.host !== undefined && reference.repository.includes("/")
          ? Effect.succeed(pullRequestSyncKey(reference))
          : projectService.getShell(reference.projectId).pipe(
              Effect.map((project) =>
                pullRequestSyncKey(reference, Option.getOrUndefined(project)?.repositoryIdentity),
              ),
              Effect.orElseSucceed(() => null),
            );
      const usage = yield* UsageService.UsageService;
      const usageLimitSources = yield* UsageLimitSources.UsageLimitSources;
      const diskSpace = yield* DiskSpaceMonitor.DiskSpaceMonitor;
      const projectSetupScriptRunner = yield* ProjectSetupScriptRunner.ProjectSetupScriptRunner;
      const worktreeSetupTracker = yield* WorktreeSetupTracker.WorktreeSetupTracker;
      const projectCloneTracker = yield* ProjectCloneTracker.ProjectCloneTracker;
      const projectFolders = yield* ProjectFolderService;
      const projectActions = yield* ProjectActionRequests.ProjectActionRequests;
      const repositoryIdentityResolver =
        yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
      const agentSessionScanner = yield* AgentSessionScanner.AgentSessionScanner;
      const agentSessionImporter = yield* AgentSessionImporter.AgentSessionImporter;
      const checkpointDiffQuery = yield* CheckpointDiffQuery.CheckpointDiffQuery;
      const keybindings = yield* Keybindings.Keybindings;
      const environmentTheme = yield* EnvironmentTheme.EnvironmentThemeService;
      const studioMods = yield* StudioMods.StudioMods;
      const telegramChannel = yield* TelegramChannel.TelegramChannel;
      const googleAccount = yield* GoogleAccountService.GoogleAccountService;
      const writingStyle = yield* WritingStyleService.WritingStyleService;
      const externalLauncher = yield* ExternalLauncher.ExternalLauncher;
      const remoteOpenTargets = yield* RemoteOpenTargets.RemoteOpenTargets;
      const directEndpoints = yield* DirectEndpoints.DirectEndpoints;
      const gitWorkflow = yield* GitWorkflowService.GitWorkflowService;
      const review = yield* ReviewService.ReviewService;
      const vcsProvisioning = yield* VcsProvisioningService.VcsProvisioningService;
      const vcsStatusBroadcaster = yield* VcsStatusBroadcaster.VcsStatusBroadcaster;
      const terminalManager = yield* TerminalManager.TerminalManager;
      const previewManager = yield* PreviewManager.PreviewManager;
      const portDiscovery = yield* PortScanner.PortDiscovery;
      const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
      const modelManifest = yield* ModelManifest.ModelManifest;
      const providerVersionCache = yield* ProviderMaintenance.ProviderVersionCache;
      const providerInstances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
      const acpRegistryCatalog = yield* AcpRegistrySupport.AcpRegistryCatalog;
      const acpRegistryRuntimeCoordinator =
        yield* AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator;
      const providerMaintenanceRunner = yield* ProviderMaintenanceRunner.ProviderMaintenanceRunner;
      const providerAuth = yield* ProviderAuthService.ProviderAuthService;
      const providerInstallation = yield* makeProviderInstallation();
      const managedUpdatesRpc = yield* makeManagedUpdatesRpc(currentSession);
      const legacyServerUpdateRpc = yield* makeLegacyServerUpdateRpc;
      const config = yield* ServerConfig.ServerConfig;
      const lifecycleEvents = yield* ServerLifecycleEvents.ServerLifecycleEvents;
      const serverSettings = yield* ServerSettings.ServerSettingsService;
      // A thread sent without a model pick starts on its project's tracks (TracksLaunch.ts).
      const unnamedLaunchModel = (input: UnnamedLaunchInput) =>
        input.modelUnnamed !== true
          ? Effect.succeed<UnnamedLaunchModel>({
              modelSelection: input.modelSelection,
              routing: null,
              refused: null,
            })
          : Effect.all([
              projectStore.get(input.projectId).pipe(
                Effect.map(Option.getOrUndefined),
                Effect.orElseSucceed(() => undefined),
              ),
              providerRegistry.getProviders,
            ]).pipe(
              Effect.flatMap(([project, providers]) =>
                routeUnnamedLaunch({
                  project,
                  providers,
                  modelSelection: input.modelSelection,
                  title: input.title,
                  text: input.initialMessage?.text ?? "",
                  // An unpicked draft shows the first Daily row; its options are that row's.
                  seededFromTrack: true,
                  settings: Option.some(serverSettings),
                }),
              ),
              // Nothing on the tracks can run and the shown model is billed per use.
              Effect.flatMap(
                (model): Effect.Effect<UnnamedLaunchModel, OrchestrationV2ThreadLaunchError> =>
                  model.refused === null
                    ? Effect.succeed(model)
                    : Effect.fail(
                        new OrchestrationV2ThreadLaunchError({
                          commandId: input.commandId,
                          projectId: input.projectId,
                          message: model.refused,
                        }),
                      ),
              ),
            );
      const projectRuntimeAccess = yield* ProjectRuntimeAccess.ProjectRuntimeAccess;
      const startup = yield* ServerRuntimeStartup.ServerRuntimeStartup;
      const adversarialReview = yield* AdversarialReviewService.AdversarialReviewService;
      const workspaceEntries = yield* WorkspaceEntries.WorkspaceEntries;
      const workspaceFileSystem = yield* WorkspaceFileSystem.WorkspaceFileSystem;
      const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
      const backgroundPolicy = yield* BackgroundPolicy.BackgroundPolicy;
      const rpcClientIds = yield* Ref.make(new Set<RpcClientId>());
      yield* Effect.addFinalizer(() =>
        Ref.get(rpcClientIds).pipe(
          Effect.flatMap((clientIds) =>
            Effect.forEach(
              clientIds,
              (clientId) => backgroundPolicy.removeRpcClient(currentSessionId, clientId),
              {
                discard: true,
              },
            ),
          ),
          Effect.ignore,
        ),
      );
      const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
      const sourceControlDiscovery = yield* SourceControlDiscovery.SourceControlDiscovery;
      const automaticGitFetchInterval = serverSettings.getSettings.pipe(
        Effect.map(
          (settings) => resolveServerBackgroundActivitySettings(settings).automaticGitFetchInterval,
        ),
        Effect.catch((cause) =>
          Effect.logWarning("Failed to read automatic Git fetch interval setting", {
            detail: cause.message,
          }).pipe(Effect.as(DEFAULT_AUTOMATIC_GIT_FETCH_INTERVAL)),
        ),
      );
      const sourceControlRepositories =
        yield* SourceControlRepositoryService.SourceControlRepositoryService;
      const withPullRequestViewer = pullRequests.withRoutingCredential;
      const bootstrapCredentials = yield* PairingGrantStore.PairingGrantStore;
      const sessions = yield* SessionStore.SessionStore;
      const processDiagnostics = yield* ProcessDiagnostics.ProcessDiagnostics;
      const hostResources = yield* HostResources.HostResources;
      const processResourceMonitor = yield* ProcessResourceMonitor.ProcessResourceMonitor;
      const resourceTelemetry = yield* ResourceTelemetry.ResourceTelemetry;
      const relayClient = yield* RelayClient.RelayClient;
      // Older clients read this as a failed install, with the owner named in the message.
      const refuseRelayClientInstall = Effect.gen(function* () {
        const refused = teamRulesReachRefusal(yield* currentTeamRules, "connect");
        if (refused !== null) {
          return yield* new RelayClientInstallFailedError({
            reason: "unsupported_platform",
            message: refused.message,
          });
        }
      });
      // RpcScopeAuthorization checks each RPC's declared scope before its handler
      // runs. This covers the one RPC whose scope depends on its input.
      const authorizeEffect = <A, E, R>(
        requiredScope: AuthEnvironmentScope,
        effect: Effect.Effect<A, E, R>,
      ): Effect.Effect<A, E | EnvironmentAuthorizationError, R> =>
        currentSession.scopes.includes(requiredScope)
          ? effect
          : Effect.fail(rpcAuthorizationError(requiredScope));

      const acpRegistryProject = Effect.fn("ws.acpRegistry.project")(function* (
        projectId: ProjectId,
      ) {
        const project = yield* projectService.getById(projectId).pipe(
          Effect.mapError(
            (cause) =>
              new AcpRegistryOperationError({
                reason: "project_not_found",
                message: `Project ${projectId} is unavailable.`,
                cause,
              }),
          ),
        );
        return yield* Option.match(project, {
          onNone: () =>
            Effect.fail(
              new AcpRegistryOperationError({
                reason: "project_not_found",
                message: `Project ${projectId} was not found.`,
              }),
            ),
          // ACP sessions of a project with no folder live in its app-managed folder.
          onSome: (found) =>
            runtimeRootOf(found).pipe(
              Effect.flatMap((root) =>
                root === null
                  ? Effect.fail(
                      new AcpRegistryOperationError({
                        reason: "project_not_found",
                        message: `Project ${projectId} has no folder this machine can use.`,
                      }),
                    )
                  : Effect.succeed({ ...found, workspaceRoot: root }),
              ),
            ),
        });
      });

      const acpSessionManager = Effect.fn("ws.acpRegistry.sessionManager")(function* (
        instanceId: ProviderInstanceId,
      ) {
        const instance = yield* providerInstances.getInstance(instanceId);
        if (instance === undefined) {
          return yield* new AcpRegistryOperationError({
            reason: "instance_not_found",
            message: `Provider instance ${instanceId} was not found.`,
          });
        }
        if (instance.acpSessionManagement === undefined) {
          return yield* new AcpRegistryOperationError({
            reason: "session_list_unsupported",
            message: `Provider instance ${instanceId} does not expose ACP session management.`,
          });
        }
        return { instance, manager: instance.acpSessionManagement };
      });

      const importedAcpThreadId = (input: {
        readonly driver: ProviderDriverKind;
        readonly instanceId: ProviderInstanceId;
        readonly sessionId: string;
      }) =>
        IdAllocator.deriveThreadFromProviderThread({
          driver: input.driver,
          providerInstanceId: input.instanceId,
          nativeThreadId: input.sessionId,
        });

      const listAcpRegistrySessions = Effect.fn("ws.acpRegistry.listSessions")(function* (
        input: AcpRegistryListSessionsInput,
      ) {
        const project = yield* acpRegistryProject(input.projectId);
        const { instance, manager } = yield* acpSessionManager(input.instanceId);
        const listed = yield* manager.listSessions({
          cwd: project.workspaceRoot,
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
        });
        const sessions = yield* Effect.forEach(
          listed.sessions,
          (session) => {
            const threadId = importedAcpThreadId({
              driver: instance.driverKind,
              instanceId: input.instanceId,
              sessionId: session.sessionId,
            });
            return threadManagement.getThreadShell(threadId).pipe(
              Effect.map((thread) => ({
                ...session,
                importedThreadId: thread === null ? null : threadId,
              })),
              Effect.mapError(
                (cause) =>
                  new AcpRegistryOperationError({
                    reason: "session_import_failed",
                    message: "Could not inspect existing imported ACP sessions.",
                    cause,
                  }),
              ),
            );
          },
          { concurrency: 16 },
        );
        return { ...listed, sessions };
      });

      const importAcpRegistrySession = Effect.fn("ws.acpRegistry.importSession")(function* (
        input: AcpRegistryImportSessionInput,
      ) {
        return yield* acpRegistryRuntimeCoordinator.withSessionMutation(
          Effect.gen(function* () {
            yield* acpRegistryProject(input.projectId);
            const { instance } = yield* acpSessionManager(input.instanceId);
            const providerSnapshot = yield* instance.snapshot.getSnapshot;
            if (
              providerSnapshot.nativeSessions?.canLoad !== true &&
              providerSnapshot.nativeSessions?.canResume !== true
            ) {
              return yield* new AcpRegistryOperationError({
                reason: "session_resume_unsupported",
                message: "The ACP agent cannot load or resume native sessions.",
              });
            }
            const threadId = importedAcpThreadId({
              driver: instance.driverKind,
              instanceId: input.instanceId,
              sessionId: input.sessionId,
            });
            const existing = yield* threadManagement.getThreadShell(threadId).pipe(
              Effect.mapError(
                (cause) =>
                  new AcpRegistryOperationError({
                    reason: "session_import_failed",
                    message: "Could not inspect the imported ACP session mapping.",
                    cause,
                  }),
              ),
            );
            if (existing !== null) return { threadId, imported: false } as const;

            const provider = (yield* providerRegistry.getProviders).find(
              (candidate) => candidate.instanceId === input.instanceId,
            );
            const model =
              provider?.models.find((candidate) => candidate.isDefault)?.slug ??
              provider?.models[0]?.slug ??
              "default";
            const commandId = CommandId.make(yield* crypto.randomUUIDv4.pipe(Effect.orDie));
            const launched = yield* Effect.result(
              startup.enqueueCommand(
                threadLaunch.launch({
                  commandId,
                  threadId,
                  projectId: input.projectId,
                  title: input.title ?? "Imported ACP session",
                  modelSelection: { instanceId: input.instanceId, model },
                  runtimeMode: "approval-required",
                  interactionMode: "default",
                  workspaceStrategy: { type: "root" },
                  importedNativeThread: {
                    ref: {
                      driver: instance.driverKind,
                      nativeId: input.sessionId,
                      strength: "strong",
                    },
                    metadata: {
                      itemIdentityVersion: 2,
                      ...(input.title === undefined ? {} : { title: input.title }),
                      ...(input.updatedAt === undefined ? {} : { updatedAt: input.updatedAt }),
                    },
                  },
                  createdBy: "user",
                  creationSource: "web",
                }),
              ),
            );
            if (Result.isFailure(launched)) {
              const racedImport = yield* threadManagement.getThreadShell(threadId).pipe(
                Effect.mapError(
                  (cause) =>
                    new AcpRegistryOperationError({
                      reason: "session_import_failed",
                      message: "Could not inspect the imported ACP session after launch failed.",
                      cause,
                    }),
                ),
              );
              if (racedImport !== null) return { threadId, imported: false } as const;
              return yield* new AcpRegistryOperationError({
                reason: "session_import_failed",
                message: "Could not create a Persi thread for the ACP session.",
                cause: launched.failure,
              });
            }
            return { threadId, imported: true } as const;
          }),
        );
      });

      const deleteAcpRegistrySession = Effect.fn("ws.acpRegistry.deleteSession")(function* (
        input: AcpRegistryDeleteSessionInput,
      ) {
        return yield* acpRegistryRuntimeCoordinator.withSessionMutation(
          Effect.gen(function* () {
            const project = yield* acpRegistryProject(input.projectId);
            const { instance, manager } = yield* acpSessionManager(input.instanceId);
            const snapshot = yield* instance.snapshot.getSnapshot;
            if (snapshot.nativeSessions?.canDelete !== true) {
              return yield* new AcpRegistryOperationError({
                reason: "session_delete_unsupported",
                message: "The ACP agent does not advertise session deletion.",
              });
            }
            const threadId = importedAcpThreadId({
              driver: instance.driverKind,
              instanceId: input.instanceId,
              sessionId: input.sessionId,
            });
            const importedThread = yield* threadManagement.getThreadShell(threadId).pipe(
              Effect.mapError(
                (cause) =>
                  new AcpRegistryOperationError({
                    reason: "session_delete_failed",
                    message: "Could not inspect the imported ACP session mapping.",
                    cause,
                  }),
              ),
            );
            if (importedThread !== null) {
              return yield* new AcpRegistryOperationError({
                reason: "session_delete_failed",
                message: "Delete the imported Persi thread before deleting its native ACP session.",
              });
            }
            yield* manager.deleteSession({
              cwd: project.workspaceRoot,
              sessionId: input.sessionId,
            });
            return { deleted: true } as const;
          }),
        );
      });

      const listAcpRegistryProviders = Effect.fn("ws.acpRegistry.listProviders")(function* (
        input: AcpRegistryListProvidersInput,
      ) {
        const project = yield* acpRegistryProject(input.projectId);
        const { instance, manager } = yield* acpSessionManager(input.instanceId);
        const snapshot = yield* instance.snapshot.getSnapshot;
        if (snapshot.configurableProviders !== true) {
          return yield* new AcpRegistryOperationError({
            reason: "providers_unsupported",
            message: "The ACP agent does not advertise provider configuration.",
          });
        }
        return yield* manager.listProviders(project.workspaceRoot);
      });

      const setAcpRegistryProvider = Effect.fn("ws.acpRegistry.setProvider")(function* (
        input: AcpRegistrySetProviderInput,
      ) {
        const project = yield* acpRegistryProject(input.projectId);
        const { manager } = yield* acpSessionManager(input.instanceId);
        if (input.headers !== undefined && Object.keys(input.headers).length > 32) {
          return yield* new AcpRegistryOperationError({
            reason: "provider_configuration_failed",
            message: "ACP provider configuration accepts at most 32 headers.",
          });
        }
        const listed = yield* manager.listProviders(project.workspaceRoot);
        const provider = listed.providers.find(
          (candidate) => candidate.providerId === input.providerId,
        );
        if (provider === undefined || !provider.supported.includes(input.apiType)) {
          return yield* new AcpRegistryOperationError({
            reason: "provider_configuration_failed",
            message: `Provider ${input.providerId} does not support ${input.apiType}.`,
          });
        }
        yield* providerSessionManager.closeInstance(input.instanceId).pipe(
          Effect.mapError(
            (cause) =>
              new AcpRegistryOperationError({
                reason: "provider_configuration_failed",
                message: "Could not stop live sessions before updating the ACP provider.",
                cause,
              }),
          ),
        );
        yield* manager.setProvider({
          cwd: project.workspaceRoot,
          providerId: input.providerId,
          apiType: input.apiType,
          baseUrl: input.baseUrl,
          ...(input.headers === undefined ? {} : { headers: input.headers }),
        });
        yield* providerRegistry.refreshInstance(input.instanceId);
        return { configured: true } as const;
      });

      const disableAcpRegistryProvider = Effect.fn("ws.acpRegistry.disableProvider")(function* (
        input: AcpRegistryDisableProviderInput,
      ) {
        const project = yield* acpRegistryProject(input.projectId);
        const { manager } = yield* acpSessionManager(input.instanceId);
        const listed = yield* manager.listProviders(project.workspaceRoot);
        const provider = listed.providers.find(
          (candidate) => candidate.providerId === input.providerId,
        );
        if (provider === undefined || provider.required) {
          return yield* new AcpRegistryOperationError({
            reason: "provider_configuration_failed",
            message:
              provider === undefined
                ? `Provider ${input.providerId} was not advertised by the ACP agent.`
                : `Provider ${input.providerId} is required and cannot be disabled.`,
          });
        }
        yield* providerSessionManager.closeInstance(input.instanceId).pipe(
          Effect.mapError(
            (cause) =>
              new AcpRegistryOperationError({
                reason: "provider_configuration_failed",
                message: "Could not stop live sessions before disabling the ACP provider.",
                cause,
              }),
          ),
        );
        yield* manager.disableProvider({
          cwd: project.workspaceRoot,
          providerId: input.providerId,
        });
        yield* providerRegistry.refreshInstance(input.instanceId);
        return { disabled: true } as const;
      });
      const loadAuthAccessSnapshot = () =>
        Effect.all({
          pairingLinks: serverAuth.listPairingLinks(),
          clientSessions: serverAuth.listClientSessions(currentSessionId),
        }).pipe(
          Effect.mapError(
            (error) =>
              new AuthAccessStreamError({
                message: error.message,
              }),
          ),
        );

      const loadConfigFields = (options: { readonly usageLimitsCommand: boolean }) =>
        Effect.gen(function* () {
          const storage = yield* diskSpace.current;
          const keybindingsConfig = yield* keybindings.loadConfigState;
          const currentProviders = yield* providerRegistry.getProviders;
          const providers = options.usageLimitsCommand
            ? withUsageLimitsCommands(currentProviders, yield* usageLimitSources.current)
            : currentProviders;
          const settings = ServerSettings.redactServerSettingsForClient(
            yield* serverSettings.getSettings,
          );
          const environment = yield* serverEnvironment.getDescriptor;
          const auth = yield* serverAuth.getDescriptor();
          const scratchWorkspaceRoot = yield* managedFolders.scratchRoot;
          const teamRules = yield* ServerSettings.currentTeamRulesSummary;
          // Removed projects too: a finished sample a person removed still ends the offer (1398 AC-21).
          const firstFeatureFinished = yield* projectStore.list({ includeDeleted: true }).pipe(
            Effect.map(firstFeatureGuideFinishedIn),
            // The config still loads; the offer may show again, so the reason is logged.
            Effect.catch((cause) =>
              Effect.logWarning("Failed to read projects for the first feature offer", {
                detail: String(cause),
              }).pipe(Effect.as(false)),
            ),
          );

          return {
            ...(teamRules === undefined ? {} : { teamRules }),
            environment,
            auth,
            cwd: config.cwd,
            keybindingsConfigPath: config.keybindingsConfigPath,
            keybindings: keybindingsConfig.keybindings,
            issues: keybindingsConfig.issues,
            providers,
            // Same discovery-with-timeout treatment as editors: a slow probe
            // must not stall server.getConfig, so it degrades to no targets.
            remoteOpenTargets: yield* resolveConfigTargets(remoteOpenTargets.resolveTargets()),
            directEndpoints: yield* resolveConfigTargets(directEndpoints.resolve()),
            observability: {
              ...analytics.configuration,
              ...(yield* crashReportObservability),
              logsDirectoryPath: config.logsDir,
              localTracingEnabled: true,
              ...(config.otlpTracesUrl !== undefined
                ? { otlpTracesUrl: config.otlpTracesUrl }
                : {}),
              otlpTracesEnabled: config.otlpTracesUrl !== undefined,
              ...(config.otlpMetricsUrl !== undefined
                ? { otlpMetricsUrl: config.otlpMetricsUrl }
                : {}),
              otlpMetricsEnabled: config.otlpMetricsUrl !== undefined,
              ...(config.otlpLogsUrl !== undefined ? { otlpLogsUrl: config.otlpLogsUrl } : {}),
              otlpLogsEnabled: config.otlpLogsUrl !== undefined,
            },
            settings,
            shellResumeCompletionMarker: true,
            threadResumeCompletionMarker: true,
            threadSnapshotPagination: true,
            specweaveSetUp: true,
            firstFeatureSample: true,
            folderlessProjects: true,
            ...(firstFeatureFinished ? { firstFeatureFinished: true } : {}),
            ...Option.match(scratchWorkspaceRoot, {
              onNone: () => ({}),
              onSome: (root) => ({ scratchWorkspaceRoot: root }),
            }),
            newProjectsRoot: managedFolders.namedProjectsRoot,
            ...(managedFolders.suggestedProjectsRoot === undefined
              ? {}
              : { suggestedProjectsRoot: managedFolders.suggestedProjectsRoot }),
            ...Option.match(storage, {
              onNone: () => ({}),
              onSome: (status) => ({ storage: status }),
            }),
          };
        });

      const loadServerConfig = (options: {
        readonly usageLimitsCommand: boolean;
        readonly source: "subscription" | "request";
      }) => withInitialEditorConfig(externalLauncher, options.source, loadConfigFields(options));

      const refreshGitStatus = (cwd: string) =>
        vcsStatusBroadcaster
          .refreshStatus(cwd)
          .pipe(Effect.ignoreCause({ log: true }), Effect.forkDetach, Effect.asVoid);

      const getOrchestrationV2ArchivedShellSnapshot = (input?: { readonly compact?: boolean }) =>
        withReadSnapshot(
          sql,
          Effect.gen(function* () {
            const projects = yield* projectStore.listShells();
            const threads = yield* threadManagement.getShellSnapshot({
              location: "archive",
              ...(input?.compact === true ? { compactArchiveProjects: projects } : {}),
            });
            return {
              schemaVersion: threads.schemaVersion,
              snapshotSequence: yield* applicationEvents.latestApplicationSequence,
              projects,
              threads:
                input?.compact === true
                  ? yield* compactArchivedThreadShellsWithAncestors({
                      threads: threads.archivedThreads,
                      projects,
                      loadThreadShell: (threadId) => threadManagement.getThreadShell(threadId),
                    })
                  : threads.archivedThreads,
            } as const;
          }),
        ).pipe(
          Effect.mapError(
            (cause) =>
              new OrchestrationV2GetShellSnapshotError({
                message: "Failed to load archived thread snapshot",
                cause,
              }),
          ),
        );

      const subscribeOrchestrationV2ArchivedShell = Effect.fn(
        "ws.orchestrationV2.subscribeArchivedShell",
      )(function* (input?: { readonly compact?: boolean }) {
        const compact = input?.compact === true;
        const snapshot = yield* getOrchestrationV2ArchivedShellSnapshot(input);
        const projectsById = compact ? indexProjectsById(snapshot.projects) : null;
        const knownArchivedParents =
          compact && projectsById !== null
            ? new Map<ThreadId, ThreadId | null>(
                snapshot.threads
                  .filter((thread) => isNestedSubagentShell(thread, projectsById))
                  .map((thread) => [thread.id, thread.lineage.parentThreadId] as const),
              )
            : null;
        const live = threadManagement
          .streamStoredEventsFrom({ afterSequence: snapshot.snapshotSequence })
          .pipe(
            Stream.groupedWithin(512, Duration.millis(50)),
            Stream.mapEffect((events) =>
              Effect.gen(function* () {
                const coalesced = coalesceStoredThreadEvents(Array.from(events));
                const loaded = yield* Effect.forEach(
                  coalesced,
                  (stored) =>
                    loadCoalescedThreadShell(
                      threadManagement,
                      stored.event.threadId,
                      stored.sequence,
                    ).pipe(Effect.map((shell) => ({ stored, shell }))),
                  { concurrency: 8 },
                );
                if (!compact || projectsById === null || knownArchivedParents === null) {
                  return loaded.flatMap(({ stored, shell }) => {
                    const item = archivedShellStreamItemFromThreadShell({ stored, shell });
                    return item === null ? [] : [item];
                  });
                }
                const resolved = yield* resolveCompactArchivedBatchThreadShells({
                  entries: loaded.map(({ stored, shell }) => ({
                    threadId: stored.event.threadId,
                    shell,
                  })),
                  projectsById,
                  knownArchivedParents,
                  loadThreadShell: (threadId) => threadManagement.getThreadShell(threadId),
                });
                const items: Array<
                  Exclude<OrchestrationV2ArchivedShellStreamItem, { readonly kind: "snapshot" }>
                > = [];
                for (let index = 0; index < loaded.length; index += 1) {
                  const { stored } = loaded[index]!;
                  const next = resolved[index]!;
                  if (next.omit === true) continue;
                  if (next.ancestors !== undefined) {
                    for (const ancestor of next.ancestors) {
                      items.push({
                        kind: "thread.updated",
                        sequence: stored.sequence,
                        thread: ancestor,
                      });
                    }
                  }
                  const item = archivedShellStreamItemFromThreadShell({
                    stored,
                    shell: next.shell,
                    ...(next.keepActiveBridge === true ? { keepActiveBridge: true } : {}),
                  });
                  if (item !== null) items.push(item);
                }
                return items;
              }),
            ),
            Stream.flatMap(Stream.fromIterable),
            (stream) => bufferLiveStream(stream),
            Stream.mapError(
              (cause) =>
                new OrchestrationV2GetShellSnapshotError({
                  message: "Failed while streaming archived threads",
                  cause,
                }),
            ),
          );
        return Stream.concat(rpcInitialItems([{ kind: "snapshot" as const, snapshot }]), live);
      });

      const mutateProject = Effect.fn("ws.projects.mutate")(function* (mutation: ProjectMutation) {
        const result = yield* projectMutationOperation(
          {
            ...projectService,
            changeFolder: projectFolders.change,
            detachFolder: projectFolders.detach,
          },
          mutation,
          touchesPersonOnlySettings(mutation)
            ? yield* TemporaryProjects.temporarySessionIdFor(currentSessionId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              )
            : undefined,
        );
        if (mutation.type === "project.delete")
          yield* projectCloneTracker.discard(mutation.projectId);
        return result;
      });

      const projectWorkspaceHandlers = yield* ProjectWorkspaceRpc.handlers;
      const handlers = ServerWsCoreRpcGroup.of({
        ...projectWorkspaceHandlers,
        // A handoff carries Full access only for a person's session (1550 AC-10).
        [WS_METHODS.machineHandoffReceive]:
          yield* ProjectWorkspaceRpc.handoffReceiveHandler(answeredBy),
        [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command) =>
          Effect.annotateCurrentSpan({
            "orchestration_v2.command_id": command.commandId,
            "orchestration_v2.command_type": command.type,
            "orchestration_v2.thread_id":
              command.type === "thread.fork" || command.type === "thread.merge_back"
                ? command.targetThreadId
                : command.type === "delegated_task.request" ||
                    command.type === "delegated_task.wake-policy" ||
                    command.type === "delegated_task.completion-delivery.acknowledge" ||
                    command.type === "delegated_task.completion-delivery.dispose" ||
                    command.type === "thread.created.record"
                  ? command.parentThreadId
                  : command.threadId,
            ...(command.type === "thread.fork" || command.type === "thread.merge_back"
              ? { "orchestration_v2.source_thread_id": command.sourceThreadId }
              : {}),
          }).pipe(
            Effect.andThen(CardAnswerIntake.refuseFullAccessFromCode(command, answeredBy)),
            Effect.andThen(
              startup
                .enqueueCommand(
                  // A retry also restarts the preparation work the launch owns.
                  (command.type === "prepared-run.retry"
                    ? threadLaunch.retryPreparation(command)
                    : command.type === "thread.move-to-project"
                      ? threadMove.move({ ...command, createdBy: "user" }, answeredBy).pipe(
                          Effect.map(({ sequence }): Orchestrator.OrchestratorV2DispatchResult => ({
                            sequence,
                            storedEvents: [],
                          })),
                          Effect.tapError((error) =>
                            Effect.logWarning("Thread move failed", { error }),
                          ),
                          // Its own message is the one the user reads, not the step's internal cause.
                          Effect.mapError(
                            (error) =>
                              new Orchestrator.OrchestratorDispatchError({
                                commandId: command.commandId,
                                commandType: command.type,
                                cause: error.message,
                              }),
                          ),
                        )
                      : // The user's answer to a project approval card: the server applies
                        // the change outside the project's admission lock, then resolves it.
                        command.type === "runtime-request.respond" &&
                          ProjectActionRequests.isProjectActionRequestId(command.requestId)
                        ? answeredBy.pipe(
                            Effect.flatMap((provenance) =>
                              projectActions.answer(
                                CardAnswerIntake.withAnswerProvenance(command, provenance),
                              ),
                            ),
                          )
                        : ThreadMessageIntake.dispatchCommand(
                            ThreadManagementService.withCreationProvenance(command, {
                              createdBy: "user",
                              creationSource:
                                "creationSource" in command ? command.creationSource : "web",
                            }),
                            answeredBy,
                          )
                  ).pipe(Effect.provide(intakeContext)),
                )
                .pipe(
                  Effect.tap(() => recordClientCommandAnalytics(command)),
                  Effect.tap(() =>
                    ServerSettings.recordTeamRulesCommandActor(
                      ServerSettings.teamRulesActorOfSession(currentSession),
                      command.commandId,
                    ).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
                  ),
                  Effect.tap(() =>
                    command.type === "thread.user-input.dismiss" &&
                    ProjectActionRequests.isProjectActionRequestId(command.requestId)
                      ? projectActions.dismissed(command.requestId)
                      : Effect.void,
                  ),
                  Effect.map((result) => ({ sequence: result.sequence })),
                  Effect.mapError((cause) => {
                    const detail = userFacingDispatchErrorMessage(cause);
                    return new OrchestrationV2DispatchCommandError({
                      commandId: command.commandId,
                      commandType: command.type,
                      message: detail ?? "Failed to dispatch orchestration V2 command",
                      ...(detail === undefined ? {} : { detail }),
                      cause,
                    });
                  }),
                ),
            ),
          ),
        [ORCHESTRATION_V2_WS_METHODS.getWorkflowScript]: (input) =>
          readWorkflowScript({ scriptPath: input.scriptPath }),
        [ORCHESTRATION_V2_WS_METHODS.getTurnItem]: (input) =>
          threadManagement.getTurnItem(input).pipe(
            Effect.mapError(
              (cause) =>
                new OrchestrationV2GetThreadProjectionError({
                  threadId: input.threadId,
                  message: "Failed to load turn item",
                  cause,
                }),
            ),
          ),
        [ORCHESTRATION_V2_WS_METHODS.getTurnDiff]: (input) =>
          checkpointDiffQuery.getTurnDiff(input).pipe(
            Effect.mapError(
              (cause) =>
                new OrchestrationGetTurnDiffError({
                  message: "Failed to load turn diff",
                  cause,
                }),
            ),
          ),
        [ORCHESTRATION_V2_WS_METHODS.getFullThreadDiff]: (input) =>
          checkpointDiffQuery.getFullThreadDiff(input).pipe(
            Effect.mapError(
              (cause) =>
                new OrchestrationGetFullThreadDiffError({
                  message: "Failed to load full thread diff",
                  cause,
                }),
            ),
          ),
        [ORCHESTRATION_V2_WS_METHODS.searchThreads]: (input) =>
          threadSearch.search(input).pipe(
            Effect.mapError(
              (cause) =>
                new OrchestrationSearchThreadsError({
                  message: "Failed to search threads",
                  cause,
                }),
            ),
          ),
        [ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot]: (input) =>
          getOrchestrationV2ArchivedShellSnapshot(input),
        [ORCHESTRATION_V2_WS_METHODS.getThreadProjection]: (input) =>
          Effect.annotateCurrentSpan({ "orchestration_v2.thread_id": input.threadId }).pipe(
            Effect.andThen(
              // Pre-pagination clients still call this compatibility endpoint.
              // Keep stale clients from materializing an unbounded transcript.
              threadManagement
                .getThreadSnapshotWindow(input.threadId, {
                  rowLimit: THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
                })
                .pipe(
                  // Bound the wire form so the byte budget counts what ships.
                  Effect.map(
                    (snapshot) =>
                      buildBoundedThreadProjection({
                        projection: projectThreadProjectionForWire(snapshot.projection),
                        snapshotSequence: snapshot.snapshotSequence,
                        olderRowsUnloaded: snapshot.olderRowsUnloaded,
                        policy: WHOLE_TURN_THREAD_HISTORY_PAGE_POLICY,
                      }).projection,
                  ),
                  Effect.mapError(
                    (cause) =>
                      new OrchestrationV2GetThreadProjectionError({
                        threadId: input.threadId,
                        message: `Failed to load orchestration V2 thread ${input.threadId}`,
                        cause,
                      }),
                  ),
                ),
            ),
          ),
        [ORCHESTRATION_V2_WS_METHODS.launchThread]: (input) =>
          Effect.annotateCurrentSpan({
            "orchestration_v2.command_id": input.commandId,
            "orchestration_v2.project_id": input.projectId,
          }).pipe(
            Effect.andThen(
              startup
                .enqueueCommand(
                  unnamedLaunchModel(input).pipe(
                    Effect.flatMap((launchModel) =>
                      ThreadMessageIntake.launchThread({
                        commandId: input.commandId,
                        ...(input.threadId === undefined ? {} : { threadId: input.threadId }),
                        ...(input.reuseExistingThread === undefined
                          ? {}
                          : { reuseExistingThread: input.reuseExistingThread }),
                        projectId: input.projectId,
                        title: input.title,
                        ...(input.generateTitle === undefined
                          ? {}
                          : { generateTitle: input.generateTitle }),
                        modelSelection: launchModel.modelSelection,
                        ...(launchModel.launchFallbackFrom
                          ? { launchFallbackFrom: launchModel.launchFallbackFrom }
                          : {}),
                        ...(launchModel.routing === null ? {} : { routing: launchModel.routing }),
                        runtimeMode: input.runtimeMode,
                        interactionMode: input.interactionMode,
                        workspaceStrategy: input.workspaceStrategy,
                        ...(input.initialMessage === undefined
                          ? {}
                          : {
                              initialMessage: {
                                ...(input.initialMessage.manualCodexCreditIntent
                                  ? {
                                      manualCodexCreditIntent:
                                        input.initialMessage.manualCodexCreditIntent,
                                    }
                                  : {}),
                                ...(input.initialMessage.messageId === undefined
                                  ? {}
                                  : { messageId: input.initialMessage.messageId }),
                                text: input.initialMessage.text,
                                attachments: input.initialMessage.attachments,
                                ...(input.initialMessage.context === undefined
                                  ? {}
                                  : { context: input.initialMessage.context }),
                              },
                            }),
                        createdBy: "user",
                        creationSource: input.creationSource ?? "web",
                      }),
                    ),
                    Effect.provide(intakeContext),
                  ),
                )
                .pipe(
                  Effect.tap(() =>
                    analytics
                      .record("client.thread.started", originProps)
                      .pipe(
                        Effect.andThen(
                          input.initialMessage === undefined
                            ? Effect.void
                            : analytics.record("client.turn.requested", originProps),
                        ),
                        Effect.ignore,
                      ),
                  ),
                  Effect.map((result) => ({
                    ...result,
                    projection: projectThreadProjectionForWire(result.projection),
                  })),
                  Effect.catchTags({
                    AttachmentClaimError: (cause) =>
                      new OrchestrationV2ThreadLaunchError({
                        commandId: input.commandId,
                        projectId: input.projectId,
                        message: cause.message,
                        cause,
                      }),
                    ThreadLaunchError: (cause) =>
                      new OrchestrationV2ThreadLaunchError({
                        commandId: input.commandId,
                        projectId: input.projectId,
                        message: "Failed to launch thread",
                        cause,
                      }),
                    ServerRuntimeStartupError: (cause) =>
                      new OrchestrationV2ThreadLaunchError({
                        commandId: input.commandId,
                        projectId: input.projectId,
                        message: "Failed to launch thread",
                        cause,
                      }),
                  }),
                ),
            ),
          ),
        [ORCHESTRATION_V2_WS_METHODS.startAdversarialReview]: (input) =>
          Effect.annotateCurrentSpan({ "orchestration_v2.thread_id": input.threadId }).pipe(
            Effect.andThen(
              startup.enqueueCommand(
                adversarialReview.start({
                  threadId: input.threadId,
                  commandId: input.commandId,
                  reviewer: input.reviewer,
                  tier: input.tier,
                  trigger: "manual",
                }),
              ),
            ),
            Effect.catchTags({
              AdversarialReviewStartError: (cause) =>
                new AdversarialReviewError({
                  threadId: input.threadId,
                  message: cause.message,
                  cause,
                }),
              ServerRuntimeStartupError: (cause) =>
                new AdversarialReviewError({
                  threadId: input.threadId,
                  message: "Could not start the review thread.",
                  cause,
                }),
            }),
          ),
        [ORCHESTRATION_V2_WS_METHODS.subscribeArchivedShell]: (input) =>
          Stream.unwrap(subscribeOrchestrationV2ArchivedShell(input)),
        [ORCHESTRATION_V2_WS_METHODS.subscribeShell]: (input) =>
          Stream.unwrap(subscribeOrchestrationV2Shell(input)),
        [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: (input) =>
          Stream.unwrap(
            Effect.annotateCurrentSpan({ "orchestration_v2.thread_id": input.threadId }).pipe(
              Effect.andThen(subscribeOrchestrationV2Thread(input)),
            ),
          ),
        [WS_METHODS.secretsAnswerRequest]: (input) =>
          Effect.annotateCurrentSpan({ "orchestration_v2.thread_id": input.threadId }).pipe(
            Effect.andThen(answeredBy),
            Effect.flatMap((provenance) => secretRequests.answer(input, provenance)),
          ),
        [WS_METHODS.accessAnswerRequest]: (input) =>
          Effect.annotateCurrentSpan({ "orchestration_v2.thread_id": input.threadId }).pipe(
            Effect.andThen(answeredBy),
            Effect.flatMap((provenance) => accessRequests.answer(input, provenance)),
          ),
        [WS_METHODS.accessListGrants]: (_input) => accessRequests.listMachineGrants,
        [WS_METHODS.accessRevokeGrant]: (input) => accessRequests.revokeMachineGrant(input.key),
        [WS_METHODS.serverProbe]: (_input) => Effect.succeed({}),
        [WS_METHODS.serverGetConfig]: (_input) =>
          loadServerConfig({ usageLimitsCommand: false, source: "request" }),
        [WS_METHODS.serverSearchAcpRegistry]: (input) =>
          acpRegistryCatalog
            .search(input)
            .pipe(Effect.mapError(AcpRegistrySupport.toAcpRegistryOperationError)),
        [WS_METHODS.serverPrepareAcpRegistryAgent]: (input) =>
          Effect.annotateCurrentSpan({ "acp_registry.agent_id": input.agentId }).pipe(
            Effect.andThen(
              acpRegistryCatalog
                .prepare(input)
                .pipe(Effect.mapError(AcpRegistrySupport.toAcpRegistryOperationError)),
            ),
          ),
        [WS_METHODS.serverUninstallAcpRegistryManagedBinary]: (input) =>
          Effect.annotateCurrentSpan({ "acp_registry.agent_id": input.agentId }).pipe(
            Effect.andThen(
              acpRegistryCatalog
                .uninstallManagedBinary(input)
                .pipe(Effect.mapError(AcpRegistrySupport.toAcpRegistryOperationError)),
            ),
          ),
        [WS_METHODS.serverAcceptAcpRegistryUrlAuth]: (input) =>
          Effect.annotateCurrentSpan({ "provider.instance_id": input.instanceId }).pipe(
            Effect.andThen(
              acpRegistryRuntimeCoordinator
                .acceptUrlAuthentication(input)
                .pipe(Effect.map((accepted) => ({ accepted }))),
            ),
          ),
        [WS_METHODS.serverListAcpRegistrySessions]: (input) =>
          Effect.annotateCurrentSpan({
            "provider.instance_id": input.instanceId,
            "project.id": input.projectId,
          }).pipe(Effect.andThen(listAcpRegistrySessions(input))),
        [WS_METHODS.serverImportAcpRegistrySession]: (input) =>
          Effect.annotateCurrentSpan({
            "provider.instance_id": input.instanceId,
            "project.id": input.projectId,
          }).pipe(Effect.andThen(importAcpRegistrySession(input))),
        [WS_METHODS.serverDeleteAcpRegistrySession]: (input) =>
          Effect.annotateCurrentSpan({
            "provider.instance_id": input.instanceId,
            "project.id": input.projectId,
          }).pipe(Effect.andThen(deleteAcpRegistrySession(input))),
        [WS_METHODS.serverListAcpRegistryProviders]: (input) =>
          Effect.annotateCurrentSpan({
            "provider.instance_id": input.instanceId,
            "project.id": input.projectId,
          }).pipe(Effect.andThen(listAcpRegistryProviders(input))),
        [WS_METHODS.serverSetAcpRegistryProvider]: (input) =>
          Effect.annotateCurrentSpan({
            "provider.instance_id": input.instanceId,
            "project.id": input.projectId,
          }).pipe(Effect.andThen(setAcpRegistryProvider(input))),
        [WS_METHODS.serverDisableAcpRegistryProvider]: (input) =>
          Effect.annotateCurrentSpan({
            "provider.instance_id": input.instanceId,
            "project.id": input.projectId,
          }).pipe(Effect.andThen(disableAcpRegistryProvider(input))),
        [WS_METHODS.serverLogoutAcpRegistry]: (input) =>
          Effect.annotateCurrentSpan({ "provider.instance_id": input.instanceId }).pipe(
            Effect.andThen(
              Effect.gen(function* () {
                const { instance, manager } = yield* acpSessionManager(input.instanceId);
                const snapshot = yield* instance.snapshot.getSnapshot;
                if (snapshot.auth.canLogout !== true) {
                  return yield* new AcpRegistryOperationError({
                    reason: "logout_unsupported",
                    message: "The ACP agent does not advertise logout.",
                  });
                }
                if (instance.auth) {
                  yield* providerAuth.logout(input).pipe(
                    Effect.mapError(
                      (cause) =>
                        new AcpRegistryOperationError({
                          reason: "logout_failed",
                          message: "Could not sign out of the ACP agent.",
                          cause,
                        }),
                    ),
                  );
                } else {
                  yield* providerSessionManager.closeInstance(input.instanceId).pipe(
                    Effect.mapError(
                      (cause) =>
                        new AcpRegistryOperationError({
                          reason: "logout_failed",
                          message: "Could not stop live sessions before ACP logout.",
                          cause,
                        }),
                    ),
                  );
                  yield* manager.logout(config.cwd);
                }
                yield* providerRegistry.refreshInstance(input.instanceId);
                return { loggedOut: true } as const;
              }),
            ),
          ),
        [WS_METHODS.serverRefreshProviders]: (input) =>
          Effect.gen(function* () {
            // An agent installed since the server started may sit in a folder
            // the shell added to PATH since. A person's click asks the shell
            // again; any other refresh does so only when a startup file changed.
            yield* providerRegistry.rereadPath({
              force: input.fresh === true || input.refreshModels === true,
            });
            if (input.discover && providerRegistry.findAgents) {
              return yield* providerRegistry.findAgents({ fresh: input.fresh === true });
            }
            // Only explicit catalog refreshes bypass Studio's caches. Workspace
            // discovery and background status checks retain their timers.
            if (input.refreshModels) {
              yield* modelManifest.forceRefresh;
              const instances = yield* providerInstances.listInstances;
              yield* Effect.forEach(
                instances.filter(
                  (instance) =>
                    input.instanceId === undefined || input.instanceId === instance.instanceId,
                ),
                (instance) =>
                  Effect.gen(function* () {
                    yield* instance.invalidateCaches ?? Effect.void;
                    const maintenance = yield* instance.snapshot.resolveMaintenance({
                      fresh: true,
                    });
                    if (maintenance.packageName)
                      providerVersionCache.delete(maintenance.packageName);
                  }),
                { concurrency: "unbounded", discard: true },
              );
            }
            // An untargeted refresh is "re-read everything's status", which
            // includes quota from configured usage-limit sources. Awaited,
            // not forked: the RPC scope closes on return and would
            // interrupt a fork before the hub answered.
            if (input.instanceId === undefined) {
              yield* usageLimitSources.refresh;
            }
            // A person pressed Refresh: every instance reads its account past
            // its probe cache, as a targeted fresh refresh does for one.
            if (input.fresh === true && input.instanceId === undefined && !input.refreshModels) {
              const instances = yield* providerInstances.listInstances;
              yield* Effect.forEach(
                instances,
                (instance) => instance.invalidateCaches ?? Effect.void,
                { concurrency: "unbounded", discard: true },
              );
            }
            // An untargeted refresh a person pressed reads on-demand usage too;
            // a targeted one does so in the registry's refreshInstance.
            if (!input.refreshModels && input.instanceId === undefined && input.fresh === true) {
              const instances = yield* providerInstances.listInstances;
              yield* Effect.forEach(instances, (instance) => instance.refreshUsage ?? Effect.void, {
                concurrency: "unbounded",
                discard: true,
              });
            }
            let providers = yield* input.cwd !== undefined && input.instanceId !== undefined
              ? providerRegistry.refreshWorkspaceSnapshot({
                  instanceId: input.instanceId,
                  cwd: input.cwd,
                  fresh: input.fresh === true,
                })
              : input.instanceId !== undefined
                ? providerRegistry.refreshInstance(input.instanceId, {
                    fresh: input.fresh === true,
                    // A model refresh below reads usage itself.
                    readUsage: input.refreshModels !== true,
                  })
                : providerRegistry.refresh();
            if (input.refreshModels) {
              const instances = yield* providerInstances.listInstances;
              for (const instance of instances) {
                if (
                  !instance.refreshModels ||
                  (input.instanceId !== undefined && input.instanceId !== instance.instanceId) ||
                  !providers.some(
                    (provider) =>
                      provider.instanceId === instance.instanceId &&
                      provider.enabled &&
                      provider.installed,
                  )
                )
                  continue;
                yield* instance.refreshModels().pipe(
                  Effect.mapError(
                    (error) =>
                      new ProviderSetupError({
                        instanceId: instance.instanceId,
                        operation: "refresh-models",
                        detail: error.detail,
                      }),
                  ),
                );
                providers = yield* providerRegistry.refreshInstance(instance.instanceId, {
                  readUsage: false,
                });
              }
            }
            return { providers };
          }),
        [WS_METHODS.providerUploadFeedback]: (input) =>
          Effect.gen(function* () {
            const projection = yield* threadManagement.getThreadRecords(input.threadId, [
              "providerThreads",
            ]);
            const providerThread =
              projection.providerThreads.find(
                (candidate) => candidate.id === projection.thread.activeProviderThreadId,
              ) ?? projection.providerThreads.at(-1);
            const providerSessionId = providerThread?.providerSessionId ?? null;
            if (providerThread === undefined || providerSessionId === null) {
              return yield* Effect.fail(
                new ProviderUploadFeedbackError({
                  threadId: input.threadId,
                  cause: "No provider session has run in this thread yet.",
                }),
              );
            }
            const runtime = Option.getOrNull(yield* providerSessionsV2.get(providerSessionId));
            if (runtime === null) {
              return yield* Effect.fail(
                new ProviderUploadFeedbackError({
                  threadId: input.threadId,
                  cause: "The provider session is no longer running. Send a message first.",
                }),
              );
            }
            if (runtime.uploadFeedback === undefined) {
              return yield* Effect.fail(
                new ProviderUploadFeedbackError({
                  threadId: input.threadId,
                  cause: `Provider '${runtime.driver}' does not support feedback uploads.`,
                }),
              );
            }
            return yield* runtime.uploadFeedback({
              providerThread,
              ...(input.reason === undefined ? {} : { reason: input.reason }),
            });
          }).pipe(
            Effect.mapError((cause) =>
              isProviderUploadFeedbackError(cause)
                ? cause
                : new ProviderUploadFeedbackError({
                    threadId: input.threadId,
                    cause,
                  }),
            ),
          ),
        [WS_METHODS.serverUpdateProvider]: (input) =>
          providerMaintenanceRunner.updateProvider(input),
        [WS_METHODS.providerConsumeResetCredit]: (input) =>
          Effect.gen(function* () {
            if ("sourceId" in input) return yield* usageLimitSources.consumeResetCredit(input);
            const instance = yield* providerInstances.getInstance(input.instanceId);
            // A disabled instance must not spend anything on its account.
            if (instance === undefined || !instance.enabled) {
              return yield* new ProviderSetupError({
                instanceId: input.instanceId,
                operation: "consume-reset-credit",
                detail: instance ? "This provider is disabled." : "Provider instance not found.",
              });
            }
            if (instance.consumeResetCredit === undefined) {
              return yield* new ProviderSetupError({
                instanceId: input.instanceId,
                operation: "consume-reset-credit",
                detail: "This provider does not bank reset credits.",
              });
            }
            const outcome = yield* instance.consumeResetCredit(input.creditId).pipe(
              Effect.mapError(
                (error) =>
                  new ProviderSetupError({
                    instanceId: input.instanceId,
                    operation: "consume-reset-credit",
                    detail: error.detail,
                    cause: error,
                  }),
              ),
            );
            return { outcome };
          }),
        [WS_METHODS.providerAuthStart]: (input) =>
          input.host !== undefined && !copilotCanSelectHost
            ? Effect.fail(
                new EnvironmentAuthorizationError({
                  message: "Only this machine's owner can choose a Copilot sign-in host.",
                  requiredScope: "access:write",
                }),
              )
            : providerAuth.start(input, currentSessionId),
        [WS_METHODS.providerAuthRespond]: (input) =>
          Effect.annotateCurrentSpan({ instanceId: input.instanceId }).pipe(
            Effect.andThen(providerAuth.respond(input, currentSessionId)),
          ),
        [WS_METHODS.providerAuthComplete]: (input) =>
          providerAuth.complete(input, currentSessionId),
        [WS_METHODS.chatGptReconnectProfile]: (input) => providerAuth.reconnectProfile(input),
        [WS_METHODS.chatGptImportProfile]: (input) => providerAuth.importProfile(input),
        [WS_METHODS.chatGptHandoffSubscribe]: (input) =>
          subscribeChatGptHandoff(input, currentSessionId),
        [WS_METHODS.codexAuthCallbackSubscribe]: (input) => subscribeCodexAuthCallback(input),
        [WS_METHODS.providerAuthCancel]: (input) => providerAuth.cancel(input, currentSessionId),
        [WS_METHODS.providerAuthLogout]: (input) => providerAuth.logout(input),
        [WS_METHODS.providerAuthSubscribe]: (input) =>
          providerAuth
            .subscribe(input, currentSessionId)
            .pipe(
              Stream.map((state) =>
                state.copilotExistingSignIns === undefined
                  ? state
                  : { ...state, copilotCanSelectHost },
              ),
            ),
        [WS_METHODS.providerInstallStart]: (input) => providerInstallation.start(input),
        [WS_METHODS.providerInstallCancel]: (input) => providerInstallation.cancel(input),
        [WS_METHODS.providerInstallSubscribe]: (input) => providerInstallation.subscribe(input),
        [WS_METHODS.providerInstallRemove]: (input) => providerInstallation.remove(input),
        ...managedUpdatesRpc,
        ...legacyServerUpdateRpc,
        [WS_METHODS.serverUpsertKeybinding]: (rule) =>
          Effect.gen(function* () {
            const keybindingsConfig = yield* keybindings.upsertKeybindingRule(rule);
            return { keybindings: keybindingsConfig, issues: [] };
          }),
        [WS_METHODS.serverRemoveKeybinding]: (rule) =>
          Effect.gen(function* () {
            const keybindingsConfig = yield* keybindings.removeKeybindingRule(rule);
            return { keybindings: keybindingsConfig, issues: [] };
          }),
        [WS_METHODS.serverGetSettings]: (_input) =>
          serverSettings.getSettings.pipe(Effect.map(ServerSettings.redactServerSettingsForClient)),
        [WS_METHODS.serverUpdateSettings]: ({ patch, providerInstanceMutation }) =>
          Effect.gen(function* () {
            const deviceHosts = patch.deviceHosts
              ? yield* remoteSshDeviceHosts(patch.deviceHosts).pipe(
                  Effect.provide(deviceHostContext),
                )
              : undefined;
            // The Android SDK folder is saved through device setup, which checks the folder.
            const { androidSdkPath: _deviceSetupOnly, ...general } = patch;
            const nextPatch = { ...general, ...(deviceHosts ? { deviceHosts } : {}) };
            const settings = yield* projectRuntimeAccess
              .updateSettings(nextPatch, answeredBy, providerInstanceMutation)
              .pipe(
                Effect.provideService(
                  ServerSettings.TeamRulesActor,
                  ServerSettings.teamRulesActorOfSession(currentSession),
                ),
              );
            return ServerSettings.redactServerSettingsForClient(settings);
          }),
        [WS_METHODS.serverDiscoverSourceControl]: (_input) => sourceControlDiscovery.discover,
        // Named by project or thread, never by path: a client cannot point Git at any folder.
        [WS_METHODS.serverTeamRulesForFolder]: ({ projectId, threadId }) =>
          Effect.gen(function* () {
            const project = Option.getOrUndefined(yield* projectStore.get(projectId));
            const folder = yield* resolveTeamRulesFolder(
              { projectId, threadId, workspaceRoot: project?.workspaceRoot },
              threadManagement.getThreadShell,
            );
            const teamRules =
              folder === undefined || folder === null
                ? undefined
                : yield* ServerSettings.teamRulesSummaryForFolder(folder);
            return teamRules === undefined ? {} : { teamRules };
          }).pipe(Effect.orElseSucceed(() => ({}))),
        [WS_METHODS.serverDetectLocalUsageHubs]: (_input) =>
          usageLimitSources.detectLocalHubs.pipe(Effect.map((hubs) => ({ hubs }))),
        [WS_METHODS.serverAdoptLocalUsageHub]: ({ id }) =>
          usageLimitSources.adoptLocalHub(id).pipe(Effect.map((hubs) => ({ hubs }))),
        [WS_METHODS.modsList]: (_input) => studioMods.list,
        [WS_METHODS.modsSpecweave]: (_input) =>
          projectStore.list().pipe(
            Effect.flatMap((rows) =>
              readSharedSpecweaveProgress(
                rows.flatMap((row) =>
                  row.workspaceRoot === null ? [] : [{ ...row, workspaceRoot: row.workspaceRoot }],
                ),
              ),
            ),
            Effect.mapError(
              (cause) => new ModsError({ detail: "Could not read SpecWeave progress.", cause }),
            ),
          ),
        // Only a person's session approves a mod; its name and hash are no secret.
        [WS_METHODS.modsApprove]: (input) =>
          answeredBy.pipe(
            Effect.flatMap((provenance) =>
              ModApprovalGate.approveModAsPerson(studioMods, input, provenance),
            ),
          ),
        [WS_METHODS.modsDisable]: (input) => studioMods.disable(input),
        [WS_METHODS.telegramChannelStatus]: (_input) => telegramChannel.status,
        [WS_METHODS.telegramChannelConfigure]: (input) => telegramChannel.configure(input),
        [WS_METHODS.telegramChannelUnpair]: (_input) => telegramChannel.unpair,
        [WS_METHODS.telegramChannelRemove]: (_input) => telegramChannel.remove,
        [WS_METHODS.googleAccountStatus]: (_input) => googleAccount.status,
        [WS_METHODS.googleAccountConfigureClient]: (input) => googleAccount.configureClient(input),
        [WS_METHODS.googleAccountStartSignIn]: (input) => googleAccount.startSignIn(input),
        [WS_METHODS.googleAccountCompleteSignIn]: (input) => googleAccount.completeSignIn(input),
        [WS_METHODS.googleAccountSetProjectAccess]: (input) =>
          googleAccount.setProjectAccess(input),
        // Removing an account deletes the writing style learned from it (1903).
        [WS_METHODS.googleAccountDisconnect]: (input) =>
          WritingStyleService.purgingGmailAfter(
            writingStyle,
            input.forget === true ? input : null,
            googleAccount.disconnect(input),
          ),
        [WS_METHODS.googleAccountRemove]: (_input) =>
          WritingStyleService.purgingGmailAfter(writingStyle, {}, googleAccount.remove),
        [WS_METHODS.googleAccountSetLabel]: (input) => googleAccount.setLabel(input),
        [WS_METHODS.googleAccountDrivePicker]: (input) => googleAccount.drivePicker(input),
        [WS_METHODS.serverGetTraceDiagnostics]: (_input) =>
          TraceDiagnostics.readTraceDiagnostics({
            traceFilePath: config.serverTracePath,
            maxFiles: config.traceMaxFiles,
          }),
        [WS_METHODS.serverGetProcessDiagnostics]: (_input) => processDiagnostics.read,
        [WS_METHODS.serverGetHostResources]: (_input) => hostResources.read,
        [WS_METHODS.serverGetProcessResourceHistory]: (input) =>
          processResourceMonitor.readHistory(input),
        [WS_METHODS.serverGetResourceTelemetryHistory]: (input) =>
          resourceTelemetry.readHistory(input),
        [WS_METHODS.serverGetUsageSummary]: (input) => usage.readSummary(input),
        [WS_METHODS.serverRefreshUsageRates]: (_input) => usage.refreshRates,
        [WS_METHODS.serverRetryResourceTelemetry]: (_input) => resourceTelemetry.retry,
        [WS_METHODS.serverSignalProcess]: (input) => processDiagnostics.signal(input),
        [WS_METHODS.serverReportClientActivity]: (input, metadata) =>
          Ref.update(rpcClientIds, (clientIds) => {
            const next = new Set(clientIds);
            next.add(RpcClientId.make(metadata.client.id));
            return next;
          }).pipe(
            Effect.andThen(
              backgroundPolicy.reportClientActivity(
                currentSessionId,
                RpcClientId.make(metadata.client.id),
                input,
              ),
            ),
          ),
        [WS_METHODS.serverReportHostPowerState]: (input) =>
          backgroundPolicy.reportHostPowerState(input),
        [WS_METHODS.serverGetBackgroundPolicy]: (_input) =>
          Effect.all([backgroundPolicy.snapshot, serverEnvironment.getEnvironmentId]).pipe(
            Effect.flatMap(([snapshot, environmentId]) =>
              backgroundPolicy
                .notificationTarget(environmentId)
                .pipe(Effect.map((notificationTarget) => ({ ...snapshot, notificationTarget }))),
            ),
          ),
        [WS_METHODS.cloudGetRelayClientStatus]: (_input) => relayClient.resolve,
        [WS_METHODS.cloudInstallRelayClient]: (_input) =>
          Stream.callback<RelayClientInstallProgressEvent, RelayClientInstallFailedError>((queue) =>
            refuseRelayClientInstall.pipe(
              Effect.andThen(
                relayClient.installWithProgress((event) =>
                  Queue.offer(queue, event).pipe(Effect.asVoid),
                ),
              ),
              Effect.flatMap((status) =>
                Queue.offer(queue, {
                  type: "complete",
                  status,
                }),
              ),
              Effect.catchTags({
                RelayClientInstallError: (error) =>
                  Queue.fail(
                    queue,
                    new RelayClientInstallFailedError({
                      reason: error.reason,
                      message: error.message,
                    }),
                  ),
                RelayClientInstallFailedError: (error) => Queue.fail(queue, error),
              }),
              Effect.andThen(Queue.end(queue)),
              Effect.forkScoped,
            ),
          ),
        [WS_METHODS.pullRequestsList]: (input) => pullRequests.list(input),
        [WS_METHODS.pullRequestsListStats]: (input) => pullRequests.listStats(input),
        [WS_METHODS.pullRequestsRoutingIdentity]: (input) => pullRequests.routingIdentity(input),
        [WS_METHODS.pullRequestsRouting]: (input) => pullRequests.routing(input),
        [WS_METHODS.pullRequestsSummary]: (input) =>
          withPullRequestViewer(input, pullRequests.summary(input)),
        [WS_METHODS.pullRequestsStack]: (input) =>
          withPullRequestViewer(input, pullRequests.stack(input)),
        [WS_METHODS.pullRequestsLinkedThreads]: (input) =>
          resolvePullRequestSyncKey(input).pipe(
            Effect.flatMap((key) =>
              key === null
                ? Effect.succeed({ threads: [] })
                : listLinkedPullRequestThreads(key).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                  ),
            ),
          ),
        [WS_METHODS.pullRequestsDetail]: (input) =>
          withPullRequestViewer(input, pullRequests.detail(input)),
        [WS_METHODS.pullRequestsPreview]: (input) =>
          withPullRequestViewer(input, pullRequests.preview(input)),
        [WS_METHODS.pullRequestsChecks]: (input) =>
          withPullRequestViewer(input, pullRequests.checks(input)),
        [WS_METHODS.pullRequestsActivity]: (input) =>
          withPullRequestViewer(input, pullRequests.activity(input)),
        [WS_METHODS.pullRequestsThreadComments]: (input) =>
          withPullRequestViewer(input, pullRequests.threadComments(input)),
        [WS_METHODS.pullRequestsDiffFileContents]: (input) =>
          withPullRequestViewer(input, pullRequests.diffFileContents(input)),
        [WS_METHODS.pullRequestsFilesViewed]: (input) =>
          withPullRequestViewer(input, pullRequests.filesViewed(input)),
        [WS_METHODS.pullRequestsSetFilesViewed]: (input) =>
          withPullRequestViewer(input, pullRequests.setFilesViewed(input)),
        [WS_METHODS.pullRequestsRunAction]: (input) =>
          withPullRequestViewer(input, pullRequests.runAction(input)).pipe(
            Effect.tap(() =>
              resolvePullRequestSyncKey(input).pipe(
                Effect.flatMap((key) =>
                  key === null ? Effect.void : pullRequestSync.requestSync(key),
                ),
              ),
            ),
          ),
        [WS_METHODS.pullRequestsUpdate]: (input) =>
          withPullRequestViewer(input, pullRequests.update(input)),
        [WS_METHODS.pullRequestsComment]: (input) =>
          withPullRequestViewer(input, pullRequests.comment(input)),
        [WS_METHODS.pullRequestsUpdateComment]: (input) =>
          withPullRequestViewer(input, pullRequests.updateComment(input)),
        [WS_METHODS.pullRequestsSubmitReview]: (input) =>
          withPullRequestViewer(input, pullRequests.submitReview(input)),
        [WS_METHODS.pullRequestsReplyToThread]: (input) =>
          withPullRequestViewer(input, pullRequests.replyToThread(input)),
        [WS_METHODS.pullRequestsSetThreadResolution]: (input) =>
          withPullRequestViewer(input, pullRequests.setThreadResolution(input)),
        [WS_METHODS.pullRequestsSetReaction]: (input) =>
          withPullRequestViewer(input, pullRequests.setReaction(input)),
        [WS_METHODS.pullRequestsInvalidate]: (input) =>
          pullRequests.invalidate(input, { notifyReaders: true }).pipe(
            // A reader asking for fresh host state also wants the thread badges it feeds to
            // catch up, including a merged link the sweep would otherwise never revisit.
            Effect.andThen(
              input.reference === undefined || input.filesViewedOnly === true
                ? Effect.void
                : resolvePullRequestSyncKey(input.reference).pipe(
                    Effect.flatMap((key) =>
                      key === null ? Effect.void : pullRequestSync.requestSync(key),
                    ),
                  ),
            ),
          ),
        [WS_METHODS.pullRequestsSubscribeRefreshes]: () => pullRequests.subscribeRefreshes,
        [WS_METHODS.pullRequestsReviewerCandidates]: (input) =>
          withPullRequestViewer(input, pullRequests.reviewerCandidates(input)),
        [WS_METHODS.pullRequestsRequestReviewers]: (input) =>
          withPullRequestViewer(input, pullRequests.requestReviewers(input)),
        [WS_METHODS.pullRequestsLabelCandidates]: (input) =>
          withPullRequestViewer(input, pullRequests.labelCandidates(input)),
        [WS_METHODS.pullRequestsSetLabels]: (input) =>
          withPullRequestViewer(input, pullRequests.setLabels(input)),
        [WS_METHODS.sourceControlLookupRepository]: (input) =>
          sourceControlRepositories.lookupRepository(input),
        [WS_METHODS.sourceControlCloneRepository]: (input) =>
          sourceControlRepositories.cloneRepository(input),
        [WS_METHODS.projectCloneStart]: (input) =>
          projectCloneTracker.start(input, {
            createProject: (project) =>
              projectService
                .create({
                  commandId: CommandId.make(`project-clone-create:${project.projectId}`),
                  projectId: project.projectId,
                  title: project.title,
                  workspaceRoot: project.workspaceRoot,
                  createWorkspaceRootIfMissing: true,
                })
                .pipe(
                  Effect.asVoid,
                  Effect.mapError(
                    (cause) =>
                      new OrchestrationDispatchCommandError({
                        message: "Failed to create clone project.",
                        cause,
                      }),
                  ),
                ),
            onCloned: (project) =>
              repositoryIdentityResolver.resolve(project.workspaceRoot, { refresh: true }).pipe(
                Effect.andThen(
                  projectService.update({
                    commandId: CommandId.make(`project-clone-done:${project.projectId}`),
                    projectId: project.projectId,
                  }),
                ),
                Effect.andThen(refreshGitStatus(project.workspaceRoot)),
                Effect.ignoreCause({ log: true }),
              ),
          }),
        [WS_METHODS.projectsEnsureScratch]: () =>
          managedFolders.ensureScratchProject.pipe(
            Effect.mapError(
              (cause) => new OrchestrationDispatchCommandError({ message: cause.message, cause }),
            ),
          ),
        [WS_METHODS.projectsCreateNew]: (input) => {
          // No folder: options that need one are refused, never dropped (1646).
          const refusal =
            input.noFolder === true
              ? ManagedProjectFolders.folderlessCreateRefusal(input)
              : undefined;
          if (refusal !== undefined)
            return Effect.fail(new OrchestrationDispatchCommandError({ message: refusal }));
          return (
            (input.noFolder === true
              ? managedFolders.createFolderlessProject({ name: input.name })
              : managedFolders.createNamedProject(input)) as Effect.Effect<
              ProjectCreateNewResult,
              ManagedProjectFolders.NamedProjectError
            >
          ).pipe(
            Effect.mapError(
              (cause) =>
                new OrchestrationDispatchCommandError({
                  message: cause.message,
                  ...ManagedProjectFolders.projectCreateFailureOf(cause),
                  cause,
                }),
            ),
          );
        },
        [WS_METHODS.projectCloneCancel]: (input) =>
          projectCloneTracker.cancel(input.projectId).pipe(Effect.map((applied) => ({ applied }))),
        [WS_METHODS.projectCloneRetry]: (input) =>
          projectCloneTracker.retry(input.projectId).pipe(Effect.map((applied) => ({ applied }))),
        [WS_METHODS.subscribeProjectClones]: () => projectCloneTracker.stream,
        [WS_METHODS.sourceControlPublishRepository]: (input) =>
          sourceControlRepositories.publishRepository(input).pipe(
            // A new remote can change the cached identity. Only the `cwd` entry
            // refreshes, so after a publish from a linked worktree the project
            // root entry waits for its TTL.
            Effect.tap(() => repositoryIdentityResolver.resolve(input.cwd, { refresh: true })),
            Effect.tap(() => refreshGitStatus(input.cwd)),
          ),
        [WS_METHODS.projectsSearchEntries]: (input) =>
          workspaceEntries.search(input).pipe(
            Effect.mapError(
              (cause) =>
                new ProjectSearchEntriesError({
                  cwd: input.cwd,
                  queryLength: input.query.length,
                  limit: input.limit,
                  ...projectEntriesFailureContext(cause),
                  cause,
                }),
            ),
          ),
        [WS_METHODS.projectsSearchContents]: (input) =>
          workspaceEntries.searchContents(input).pipe(
            Effect.mapError(
              (cause) =>
                new ProjectSearchContentsError({
                  cwd: input.cwd,
                  queryLength: input.query.length,
                  limit: input.limit,
                  ...projectEntriesFailureContext(cause),
                  cause,
                }),
            ),
          ),
        [WS_METHODS.projectsListEntries]: (input) =>
          workspaceEntries.list(input).pipe(
            Effect.mapError(
              (cause) =>
                new ProjectListEntriesError({
                  ...input,
                  ...projectEntriesFailureContext(cause),
                  cause,
                }),
            ),
          ),
        [WS_METHODS.projectsReadFile]: (input) =>
          workspaceFileSystem.readFile(input).pipe(
            Effect.tap(() =>
              Effect.sync(() => fileWatches.noteRead(openFilePath(input.cwd, input.relativePath))),
            ),
            Effect.mapError(
              (cause) =>
                new ProjectReadFileError({
                  cwd: input.cwd,
                  relativePath: input.relativePath,
                  ...projectFileFailureContext(cause),
                  cause,
                }),
            ),
          ),
        [WS_METHODS.projectsWriteFile]: (input) =>
          workspaceFileSystem.writeFile(input).pipe(
            Effect.mapError((cause) => {
              // A sheet, whiteboard or form outside every project: the writer's own words.
              const refusal = officeWriteRefusalOf(cause);
              return refusal === null
                ? new ProjectWriteFileError({
                    cwd: input.cwd,
                    relativePath: input.relativePath,
                    ...projectFileFailureContext(cause),
                    cause,
                  })
                : new ProjectWriteFileError({
                    cwd: input.cwd,
                    relativePath: input.relativePath,
                    failure: "workspace_path_outside_root",
                    // The constructor keeps a message it is given (as a decoded error has).
                    ...({ message: refusal } as object),
                  });
            }),
          ),
        [WS_METHODS.projectsMutate]: (mutation) =>
          startup.enqueueCommand(mutateProject(mutation)).pipe(
            Effect.mapError(
              (cause) =>
                new ProjectMutationError({
                  commandId: mutation.commandId,
                  message: ProjectService.projectMutationErrorMessage(cause),
                  ...ProjectService.projectMutationErrorEntry(cause),
                  cause,
                }),
            ),
          ),
        [WS_METHODS.shellOpenInEditor]: (input) => externalLauncher.launchEditor(input),
        [WS_METHODS.filesystemBrowse]: (input) =>
          workspaceEntries.browse(input).pipe(
            // With a project name, say what creating it here does, by the create's own rules.
            Effect.flatMap((result) =>
              ManagedProjectFolders.withCreateOutcome(managedFolders, input.projectName, result),
            ),
            Effect.mapError(
              (cause) =>
                new FilesystemBrowseError({
                  ...input,
                  ...filesystemBrowseFailureContext(cause),
                  cause,
                }),
            ),
          ),
        [WS_METHODS.filesystemCreateDirectory]: (input) => workspaceEntries.createDirectory(input),
        [WS_METHODS.attachmentsCreateUploadUrl]: (input) => issueAttachmentUploadUrl(input),
        [WS_METHODS.attachmentsDelete]: (input) => deletePendingAttachment(input.attachmentId),
        [WS_METHODS.agentSessionsScan]: () => agentSessionScanner.scan,
        [WS_METHODS.agentSessionsImport]: (input) =>
          agentSessionImporter.importRecentAgentThreads(input),
        [WS_METHODS.assetsCreateUrl]: (input) =>
          Effect.gen(function* () {
            const path = yield* Path.Path;
            // An absolute media path can be linked from a thread on another environment.
            if (
              input.resource._tag === "attachment" ||
              input.resource._tag === "native-app-icon" ||
              input.resource._tag === "tool-output-image" ||
              // GitHub media names the repository it authenticates through itself.
              input.resource._tag === "github-media" ||
              (input.resource._tag === "media-file" && path.isAbsolute(input.resource.path))
            ) {
              return yield* issueAssetUrl({ resource: input.resource, variant: input.variant });
            }
            if (input.resource._tag === "design-asset") {
              return yield* designLayers.issueAssetUrl(currentSession, input.resource);
            }
            if (input.resource._tag === "draft-workspace-file") {
              // A project draft names its workspace directly; there is no
              // thread to resolve one from.
              return yield* issueAssetUrl({
                resource: input.resource,
                workspaceRoot: input.resource.cwd,
              });
            }
            if (input.resource._tag === "project-favicon") {
              const project = yield* projectStore
                .findActiveByWorkspaceRoot(input.resource.cwd)
                .pipe(
                  Effect.mapError(
                    (cause) =>
                      new AssetWorkspaceContextResolutionError({
                        resource: input.resource,
                        cause,
                      }),
                  ),
                );
              if (Option.isNone(project)) {
                return yield* new AssetWorkspaceContextNotFoundError({
                  resource: input.resource,
                });
              }
              // A cloned project exists before its files do. Clients ask again
              // when the clone lands (see createProjectFaviconUrlAtomFamily).
              const clone = yield* projectCloneTracker.get(project.value.projectId);
              return yield* issueAssetUrl({
                resource: input.resource,
                ...(project.value.faviconPath
                  ? { projectFaviconPath: project.value.faviconPath }
                  : {}),
                projectCheckoutPending:
                  clone !== null &&
                  clone.phase !== "done" &&
                  clone.destinationPath === project.value.workspaceRoot,
              });
            }
            const thread = yield* threadManagement
              .getThreadRecords(input.resource.threadId, [])
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new AssetWorkspaceContextResolutionError({
                      resource: input.resource,
                      cause,
                    }),
                ),
              );
            const project = yield* projectService.getById(thread.thread.projectId).pipe(
              Effect.mapError(
                (cause) =>
                  new AssetWorkspaceContextResolutionError({
                    resource: input.resource,
                    cause,
                  }),
              ),
            );
            if (Option.isNone(project)) {
              return yield* new AssetWorkspaceContextNotFoundError({
                resource: input.resource,
              });
            }
            const assetRoot = thread.thread.worktreePath ?? (yield* runtimeRootOf(project.value));
            if (assetRoot === null) {
              return yield* new AssetWorkspaceContextNotFoundError({
                resource: input.resource,
              });
            }
            return yield* issueAssetUrl({
              resource: input.resource,
              variant: input.variant,
              workspaceRoot: assetRoot,
            });
          }),
        [WS_METHODS.assetsPersistChatAttachments]: (input) =>
          persistChatAttachments(input).pipe(Effect.map((attachments) => ({ attachments }))),
        [WS_METHODS.subscribeVcsStatus]: (input) =>
          vcsStatusBroadcaster.streamStatus(input, {
            automaticRemoteRefreshInterval: automaticGitFetchInterval,
          }),
        [WS_METHODS.subscribeWorktreeSetup]: (input) => worktreeSetupTracker.stream(input.threadId),
        [WS_METHODS.worktreeSetupCancel]: (input) =>
          worktreeSetupTracker
            .cancel(input.threadId)
            .pipe(Effect.map((cancelled) => ({ cancelled }))),
        [WS_METHODS.vcsRefreshStatus]: (input) => vcsStatusBroadcaster.refreshStatus(input.cwd),
        [WS_METHODS.vcsPull]: (input) =>
          gitWorkflow.pullCurrentBranch(input.cwd).pipe(
            Effect.matchCauseEffect({
              onFailure: (cause) => Effect.failCause(cause),
              onSuccess: (result) =>
                refreshGitStatus(input.cwd).pipe(Effect.ignore({ log: true }), Effect.as(result)),
            }),
          ),
        [WS_METHODS.gitRunStackedAction]: (input) =>
          Stream.callback<GitActionProgressEvent, GitManagerServiceError>((queue) =>
            gitWorkflow
              .runStackedAction(input, {
                actionId: input.actionId,
                progressReporter: {
                  publish: (event) => Queue.offer(queue, event).pipe(Effect.asVoid),
                },
              })
              .pipe(
                Effect.matchCauseEffect({
                  onFailure: (cause) => Queue.failCause(queue, cause),
                  onSuccess: (result) =>
                    (input.threadId === undefined
                      ? Effect.void
                      : linkCreatedPullRequest({
                          threadId: input.threadId,
                          result,
                          commandId: serverCommandId("pr-created-link"),
                        }).pipe(
                          Effect.provideService(Orchestrator.OrchestratorV2, orchestrationEngine),
                          Effect.provideService(ProjectService.ProjectService, projectService),
                        )
                    ).pipe(
                      Effect.andThen(
                        refreshPushedPullRequests(input, result).pipe(
                          Effect.provideService(Orchestrator.OrchestratorV2, orchestrationEngine),
                          Effect.provideService(ProjectStore.ProjectStoreV2, projectStore),
                          Effect.provideService(
                            PullRequestService.PullRequestService,
                            pullRequests,
                          ),
                        ),
                      ),
                      Effect.andThen(refreshGitStatus(input.cwd)),
                      Effect.andThen(Queue.end(queue).pipe(Effect.asVoid)),
                    ),
                }),
              ),
          ),
        [WS_METHODS.gitResolvePullRequest]: (input) => gitWorkflow.resolvePullRequest(input),
        [WS_METHODS.gitPreparePullRequestThread]: (input) =>
          gitWorkflow
            .preparePullRequestThread(input)
            .pipe(Effect.tap(() => refreshGitStatus(input.cwd))),
        [WS_METHODS.vcsListRefs]: (input) => gitWorkflow.listRefs(input),
        [WS_METHODS.vcsCreateWorktree]: (input) =>
          gitWorkflow.createWorktree(input).pipe(Effect.tap(() => refreshGitStatus(input.cwd))),
        [WS_METHODS.vcsRemoveWorktree]: (input) =>
          gitWorkflow.removeWorktree(input).pipe(Effect.tap(() => refreshGitStatus(input.cwd))),
        [WS_METHODS.vcsRestoreThreadWorkspace]: (input) =>
          threadWorkspaceRestore
            .restore(input)
            .pipe(
              Effect.tap((result) =>
                result.status === "restored" && result.worktreePath !== undefined
                  ? refreshGitStatus(result.worktreePath)
                  : Effect.void,
              ),
            ),
        [WS_METHODS.vcsCreateRef]: (input) =>
          gitWorkflow.createRef(input).pipe(Effect.tap(() => refreshGitStatus(input.cwd))),
        [WS_METHODS.vcsSwitchRef]: (input) =>
          gitWorkflow.switchRef(input).pipe(Effect.tap(() => refreshGitStatus(input.cwd))),
        [WS_METHODS.vcsInit]: (input) =>
          vcsProvisioning.initRepository(input).pipe(Effect.tap(() => refreshGitStatus(input.cwd))),
        [WS_METHODS.reviewGetDiffPreview]: (input) => review.getDiffPreview(input),
        [WS_METHODS.reviewGetDiffFileContents]: (input) => review.getDiffFileContents(input),
        [WS_METHODS.terminalWrite]: (input) => terminalManager.write(input),
        [WS_METHODS.terminalResize]: (input) => terminalManager.resize(input),
        [WS_METHODS.terminalClear]: (input) => terminalManager.clear(input),
        [WS_METHODS.terminalCloseIdle]: (input) =>
          terminalManager
            .closeIdle({ threadId: input.threadId, deleteHistory: true })
            .pipe(Effect.map((closedTerminalIds) => ({ closedTerminalIds }))),
        [WS_METHODS.terminalObserve]: (input) =>
          Stream.callback<TerminalAttachStreamEvent, TerminalError>((queue) =>
            Effect.acquireRelease(
              terminalManager.observeStream(input, (event) => Queue.offer(queue, event)),
              (unsubscribe) => Effect.sync(unsubscribe),
            ).pipe(Effect.catchCause((cause) => Queue.failCause(queue, cause))),
          ),
        [WS_METHODS.subscribeTerminalEvents]: (_input) =>
          Stream.callback<TerminalEvent>((queue) =>
            Effect.acquireRelease(
              terminalManager.subscribe((event) => Queue.offer(queue, event)),
              (unsubscribe) => Effect.sync(unsubscribe),
            ),
          ),
        [WS_METHODS.subscribeTerminalMetadata]: (_input) =>
          Stream.callback<TerminalMetadataStreamEvent>((queue) =>
            Effect.acquireRelease(
              terminalManager.subscribeMetadata((event) => Queue.offer(queue, event)),
              (unsubscribe) => Effect.sync(unsubscribe),
            ),
          ),
        [WS_METHODS.previewOpen]: (input) => previewManager.open(input),
        [WS_METHODS.previewNavigate]: (input) => previewManager.navigate(input),
        [WS_METHODS.previewResize]: (input) => previewManager.resize(input),
        [WS_METHODS.previewAdjust]: (input) => previewManager.adjust(input),
        [WS_METHODS.previewRefresh]: (input) => previewManager.refresh(input),
        [WS_METHODS.previewClose]: (input) => previewManager.close(input),
        [WS_METHODS.previewList]: (input) => previewManager.list(input),
        [WS_METHODS.previewClearProfile]: (input) => serverBrowser.clearProfile(input.profileId),
        [WS_METHODS.previewReportStatus]: (input) => previewManager.reportStatus(input),
        [WS_METHODS.subscribePreviewEvents]: (_input) => previewManager.events,
        [WS_METHODS.deviceConfigure]: (input) => deviceService.configure(input),
        [WS_METHODS.deviceTestHost]: (input) => deviceService.testHost(input),
        [WS_METHODS.deviceOpenSetupTarget]: (input) => deviceService.openSetupTarget(input),
        [WS_METHODS.deviceList]: (input) =>
          input.inspectOnly && !input.updateTool
            ? deviceService.inspect
            : authorizeEffect(
                requiredScopeForDeviceList(input),
                input.updateTool
                  ? deviceService.updateTool(input.updateTool)
                  : input.retryHostId
                    ? deviceService.retryHost(input.retryHostId)
                    : deviceService.list,
              ),
        [WS_METHODS.deviceOpen]: (input) => deviceService.open(input),
        [WS_METHODS.deviceClose]: (input) => deviceService.close(input),
        [WS_METHODS.deviceShutdown]: (input) => deviceService.shutdown(input),
        [WS_METHODS.deviceDetail]: (input) => deviceService.detail(input),
        [WS_METHODS.deviceAction]: (input) => deviceService.action(input),
        [WS_METHODS.subscribeDeviceState]: (_input) => DeviceService.stateStream(deviceService),
        [WS_METHODS.subscribeDiscoveredLocalServers]: (input) =>
          Stream.callback<DiscoveredLocalServerList>((queue) =>
            Effect.gen(function* () {
              const configuredUrls = input.configuredUrls ?? [];
              yield* portDiscovery.retain;
              const initial = yield* portDiscovery.scan(configuredUrls);
              const initialScannedAt = DateTime.formatIso(yield* DateTime.now);
              yield* Queue.offer(queue, {
                servers: initial,
                scannedAt: initialScannedAt,
                configuredUrlProbing: true,
              });
              yield* portDiscovery.subscribe(
                { configuredUrls, initialSnapshot: initial },
                (servers) =>
                  Effect.gen(function* () {
                    const scannedAt = DateTime.formatIso(yield* DateTime.now);
                    yield* Queue.offer(queue, {
                      servers,
                      scannedAt,
                      configuredUrlProbing: true,
                    });
                  }),
              );
            }),
          ),
        [WS_METHODS.subscribeServerConfig]: (input) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const usageLimitsCommand = input.usageLimitsCommand === true;
              const config = yield* loadServerConfig({
                usageLimitsCommand,
                source: "subscription",
              });
              const keybindingsUpdates = keybindings.streamChanges.pipe(
                Stream.map((event) => ({
                  version: 1 as const,
                  type: "keybindingsUpdated" as const,
                  payload: {
                    keybindings: event.keybindings,
                    issues: event.issues,
                  },
                })),
              );
              const providerStatuses = Stream.zipLatestWith(
                // The registry stream carries changes only. Seed it with the current
                // providers so a source refresh that lands before any provider change
                // still pairs up and reaches the client.
                Stream.concat(
                  Stream.fromEffect(providerRegistry.getProviders),
                  providerRegistry.streamChanges,
                ),
                usageLimitSources.streamChanges.pipe(
                  // Quota updates already have their own stream. Republish the model
                  // catalog only when the set of providers offered the command changes.
                  Stream.changesWith(
                    usageLimitsCommand ? sameUsageLimitCommandCoverage : () => true,
                  ),
                ),
                (providers, sources) =>
                  usageLimitsCommand ? withUsageLimitsCommands(providers, sources) : providers,
              ).pipe(
                // Compare the replay with the exact providers and rules already sent.
                // Re-reading rules for the seed would hide changes during discovery.
                Stream.mapEffect((providers) =>
                  Effect.map(ServerSettings.currentTeamRulesSummary, (teamRules) => ({
                    providers,
                    ...(teamRules === undefined ? {} : { teamRules }),
                  })),
                ),
                (updates) =>
                  Stream.concat(
                    rpcInitialItems([
                      {
                        providers: config.providers,
                        ...(config.teamRules === undefined ? {} : { teamRules: config.teamRules }),
                      },
                    ]),
                    updates,
                  ),
                Stream.changesWith(
                  (previous, next) => JSON.stringify(previous) === JSON.stringify(next),
                ),
                Stream.drop(1),
                Stream.map((payload) => ({
                  version: 1 as const,
                  type: "providerStatuses" as const,
                  payload,
                })),
                Stream.debounce(Duration.millis(PROVIDER_STATUS_DEBOUNCE_MS)),
              );
              // The only source of published themes: the stream emits the
              // current set before any change, so the snapshot carrying it too
              // would just send every client the same array twice per connect.
              // Gated on the subscriber's capability flag because an
              // already-shipped client decodes this stream against the old
              // event union and its whole config subscription dies on an
              // unknown member.
              const environmentThemeUpdates =
                input.environmentThemes === true
                  ? environmentTheme.streamChanges.pipe(
                      Stream.map((themes) => ({
                        version: 1 as const,
                        type: "environmentThemesUpdated" as const,
                        payload: { themes },
                      })),
                    )
                  : Stream.empty;
              const usageLimitSourceUpdates =
                input.usageLimitSources === true
                  ? usageLimitSources.streamChanges.pipe(
                      Stream.map((sources) => ({
                        version: 1 as const,
                        type: "usageLimitSourcesUpdated" as const,
                        payload: { sources },
                      })),
                    )
                  : Stream.empty;
              const settingsUpdates = serverSettings.streamChanges.pipe(
                Stream.map((settings) => ServerSettings.redactServerSettingsForClient(settings)),
                Stream.map((settings) => ({
                  version: 1 as const,
                  type: "settingsUpdated" as const,
                  payload: { settings },
                })),
              );

              const liveUpdates = Stream.merge(
                keybindingsUpdates,
                Stream.merge(
                  providerStatuses,
                  Stream.merge(
                    settingsUpdates,
                    Stream.merge(environmentThemeUpdates, usageLimitSourceUpdates),
                  ),
                ),
              );

              return Stream.concat(
                rpcInitialItems([{ version: 1 as const, type: "snapshot" as const, config }]),
                withLateEditorConfig(config, liveUpdates, externalLauncher, diskSpace.changes),
              );
            }),
          ),
        [WS_METHODS.subscribeServerLifecycle]: (_input) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const liveBuffer = yield* Queue.unbounded<ServerLifecycleStreamEvent>();
              yield* Effect.forkScoped(
                lifecycleEvents.stream.pipe(
                  Stream.runForEach((event) => Queue.offer(liveBuffer, event)),
                ),
                { startImmediately: true },
              );
              const snapshot = yield* lifecycleEvents.snapshot;
              const snapshotEvents = Array.from(snapshot.events).toSorted(
                (left, right) => left.sequence - right.sequence,
              );
              const liveEvents = Stream.fromQueue(liveBuffer).pipe(
                Stream.filter((event) => event.sequence > snapshot.sequence),
              );
              return Stream.concat(rpcInitialItems(snapshotEvents), liveEvents);
            }),
          ),
        [WS_METHODS.subscribeAuthAccess]: (_input) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const initialSnapshot = yield* loadAuthAccessSnapshot();
              const revisionRef = yield* Ref.make(1);
              const accessChanges: Stream.Stream<
                PairingGrantStore.BootstrapCredentialChange | SessionStore.SessionCredentialChange
              > = Stream.merge(bootstrapCredentials.streamChanges, sessions.streamChanges);

              const liveEvents: Stream.Stream<AuthAccessStreamEvent> = accessChanges.pipe(
                Stream.mapEffect((change) =>
                  Ref.updateAndGet(revisionRef, (revision) => revision + 1).pipe(
                    Effect.map((revision) =>
                      toAuthAccessStreamEvent(change, revision, currentSessionId),
                    ),
                  ),
                ),
              );

              return Stream.concat(
                rpcInitialItems([
                  {
                    version: 1 as const,
                    revision: 1,
                    type: "snapshot" as const,
                    payload: initialSnapshot,
                  },
                ]),
                liveEvents,
              );
            }),
          ),
        [WS_METHODS.subscribeBackgroundPolicy]: (_input) =>
          Stream.unwrap(
            Effect.map(backgroundPolicy.subscribe, ({ latest, changes }) =>
              Stream.concat(Stream.make(latest), changes),
            ),
          ),
        [WS_METHODS.subscribeResourceTelemetry]: (_input) =>
          Stream.unwrap(
            Effect.map(resourceTelemetry.subscribe, ({ latest, changes }) =>
              Stream.concat(Stream.make(latest), changes),
            ),
          ),
      });
      return handlers;
    }),
  ).pipe(
    Layer.merge(ScheduledTaskRpc.layerRpcHandlers(currentSession.scopes, answeredBy)),
    Layer.merge(SnapshotRpc.layerRpcHandlers(answeredBy)),
    Layer.merge(BundleRpc.layerRpcHandlers(answeredBy)),
    // Machine resource leaderboard (1904): the stream and the owner actions.
    Layer.merge(MachineResourcesRpc.layerRpcHandlers),
    Layer.merge(
      ServerWsRpcGroup.toLayerHandler(
        WS_METHODS.pullRequestsCheckFailureLog,
        PullRequestCheckFailureLogRpc.handler,
      ),
    ),
    Layer.merge(
      // The key stays in the payload only: no span attribute or log names it.
      ServerWsRpcGroup.toLayerHandler(WS_METHODS.serverListOpenModels, (input) =>
        Effect.promise(() => listOpenModels(input)),
      ),
    ),
    Layer.merge(
      ServerWsRpcGroup.toLayerHandler(
        WS_METHODS.sourceControlCheckRemoteAccess,
        SourceControlRepositoryService.checkRemoteAccessHandler,
      ),
    ),
    Layer.merge(
      ServerWsRpcGroup.toLayerHandler(
        WS_METHODS.sourceControlInspectDestination,
        SourceControlRepositoryService.inspectDestinationHandler,
      ),
    ),
    Layer.merge(
      ServerWsRpcGroup.toLayerHandler(
        WS_METHODS.terminalOpen,
        Effect.gen(function* () {
          const terminalManager = yield* TerminalManager.TerminalManager;
          const canOpenLocalTerminalApp =
            RpcAuthorization.canOpenInLocalTerminalApp(currentSession);
          return (input) =>
            input.elevation?.openIn === "terminal-app" && !canOpenLocalTerminalApp
              ? Effect.fail(
                  new EnvironmentAuthorizationError({
                    message: "Only this machine's owner can open a command in Terminal.",
                    requiredScope: "terminal:operate",
                  }),
                )
              : terminalManager.open(input);
        }),
      ),
    ),
    Layer.merge(
      ServerWsRpcGroup.toLayerHandler(
        WS_METHODS.terminalAttach,
        Effect.gen(function* () {
          const terminalManager = yield* TerminalManager.TerminalManager;
          return (input) =>
            Stream.callback<TerminalAttachStreamEvent, TerminalError>((queue) =>
              Effect.acquireRelease(
                terminalManager.attachStream(input, (event) => Queue.offer(queue, event)),
                (unsubscribe) => Effect.sync(unsubscribe),
              ).pipe(Effect.catchCause((cause) => Queue.failCause(queue, cause))),
            );
        }),
      ),
    ),
    Layer.merge(
      ServerWsRpcGroup.toLayerHandler(
        WS_METHODS.terminalRestart,
        Effect.gen(function* () {
          const terminalManager = yield* TerminalManager.TerminalManager;
          return (input) => terminalManager.restart(input);
        }),
      ),
    ),
    Layer.merge(
      ServerWsRpcGroup.toLayerHandler(
        WS_METHODS.terminalClose,
        Effect.gen(function* () {
          const terminalManager = yield* TerminalManager.TerminalManager;
          const canResetLocalSudoTickets =
            RpcAuthorization.canResetLocalSudoTickets(currentSession);
          return (input) =>
            input.resetAllSudoTickets === true && !canResetLocalSudoTickets
              ? Effect.fail(
                  new EnvironmentAuthorizationError({
                    message:
                      "Only this machine's owner can reset cached sudo sessions on this machine.",
                    requiredScope: "terminal:operate",
                  }),
                )
              : terminalManager.close(input);
        }),
      ),
    ),
  );

// A defect in a handler's effect fails only its own request. RpcServer's default
// sends a socket-level Defect frame instead, and the client ends every pending
// request on the socket with it. DefectReporter logs these defects.
export const WS_RPC_SERVER_OPTIONS = {
  disableTracing: true,
  disableFatalDefects: true,
} as const;

/** What the `/ws` route knows about a client once its upgrade is authenticated. */
export interface RpcWebSocketClient {
  readonly session: EnvironmentAuth.AuthenticatedSession;
  readonly clientOrigin: OrchestrationClientOrigin;
  readonly clientAnalyticsProps: ReturnType<typeof readClientAnalyticsProps>;
  /** Whether the upgrade came straight from this machine, as `isOwnApp` judges it (1550). */
  readonly arrivedFromThisMachine: boolean;
}

/**
 * The `/ws` route around its RPC server: protocol and Upgrade checks,
 * authentication, connection bookkeeping, and a socket that lives only as
 * long as its session. `makeHttpEffect` builds the RPC server for the client.
 */
export const serveRpcWebSocket = <E, R>(
  makeHttpEffect: (
    client: RpcWebSocketClient,
  ) => Effect.Effect<
    Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      never,
      Scope.Scope | HttpServerRequest.HttpServerRequest
    >,
    E,
    R
  >,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const requestUrl = HttpServerRequest.toURL(request);
    if (Option.isNone(requestUrl) || !hasCompatibleOrchestrationProtocol(requestUrl.value)) {
      return HttpServerResponse.jsonUnsafe(
        {
          code: "orchestration_protocol_incompatible",
          message: `Update this client to one that supports orchestration protocol ${ORCHESTRATION_PROTOCOL_VERSION}.`,
          orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
        },
        { status: 426 },
      );
    }
    // A plain GET is not a socket: answer before authenticating, so a page
    // on another origin cannot get a cookie request this far and record
    // client metadata or analytics for it.
    if (request.headers.upgrade?.toLowerCase() !== "websocket") {
      return HttpServerResponse.text("Upgrade Required", {
        status: 426,
        headers: { upgrade: "websocket", connection: "Upgrade" },
      });
    }
    const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
    const sessions = yield* SessionStore.SessionStore;
    const analytics = yield* AnalyticsService.AnalyticsService;
    const session = yield* serverAuth.authenticateWebSocketUpgrade(request).pipe(
      Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
        failEnvironmentAuthRefused(error),
      ),
      Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
        failEnvironmentInternal("internal_error", error),
      ),
    );
    const clientOrigin = readClientConnectionOrigin(request);
    const clientAnalyticsProps = readClientAnalyticsProps(request);
    yield* sessions.recordClientConnection(session.sessionId, clientOrigin);
    yield* analytics.record("client.connected", clientAnalyticsProps);
    const httpEffect = yield* makeHttpEffect({
      session,
      clientOrigin,
      clientAnalyticsProps,
      arrivedFromThisMachine: arrivedFromThisMachine(request),
    });
    return yield* Effect.acquireUseRelease(
      sessions.markConnected(session.sessionId),
      // A revoked or expired session must not keep the socket it opened.
      () => upgradeUntilSessionEnds(session, httpEffect),
      () => sessions.markDisconnected(session.sessionId),
    );
  });

const inferredWebSocketLayer = Layer.unwrap(
  Effect.gen(function* () {
    const previewAutomationBroker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
    const serverBrowser = yield* ServerBrowser.ServerBrowser;
    const serverSelfUpdate = yield* ServerSelfUpdate.ServerSelfUpdate;
    const snapshots = yield* SnapshotService.SnapshotService;
    const shareBundles = yield* BundleService.BundleService;
    // One sampler and one action runner for every connection (1904): the per-connection
    // handler layer is built per socket, so it only sees what is passed in here.
    const machineResources = yield* MachineResources.MachineResources;
    const machineResourceActions = yield* MachineResourceActions.MachineResourceActions;
    const pullRequests = yield* PullRequestService.PullRequestService;
    const sql = yield* SqlClient.SqlClient;
    const browserExtension = yield* BrowserExtension.BrowserExtension;
    const designLayers = yield* ProjectWorkspaceRpc.DesignWsHandlers;
    const skillsActionsHandlers = yield* ProjectSkillsActionsRpc.makeSkillsActionsRpcHandlers;
    const answerProvenanceOf = yield* CardAnswerIntake.makeAnswerProvenanceResolver;
    // The real device list, in context here as for card answers: voice-only calls check it (1690).
    const deviceTrust = yield* ConnectDeviceTrust.ConnectDeviceTrust;
    const continuationSessions = yield* AuthSessions.make;
    // One list of project folders for the server (1728): the file writer asks it before a
    // sheet, whiteboard or form is saved, and `projects.resolvePath` answers from it.
    const projectPathResolver = yield* ProjectPathRpc.makeServerProjectPathResolver;
    (yield* SharedProjectPathResolver).set(projectPathResolver);
    (yield* OfficeWriteRoots.OfficeWriteRoots).register(
      projectPathResolver.isProjectFolder,
      forgetOfficeScans,
    );
    const fileWatchDeps = yield* ProjectPathRpc.makeServerFileWatchDeps;
    const looseFileGrants = yield* LooseFileGrants.LooseFileGrants;
    return HttpRouter.add(
      "GET",
      "/ws",
      serveRpcWebSocket(({ session, clientOrigin, clientAnalyticsProps, ...client }) => {
        const fileWatches = makeConnectionFileWatches(fileWatchDeps);
        // The desktop app's own session, straight from this machine: only it uses loose-file grants.
        const ownAppHere = isOwnAppSession(session) && client.arrivedFromThisMachine;
        return Effect.gen(function* () {
          const { protocol, httpEffect } = yield* RpcServer.makeProtocolWithHttpEffectWebsocket;
          yield* RpcServer.make(ServerWsRpcGroup, WS_RPC_SERVER_OPTIONS).pipe(
            Effect.provideService(RpcServer.Protocol, withTerminalOutputWindow(protocol)),
            Effect.provide(
              Layer.mergeAll(
                RpcAuthorization.layer(
                  session.scopes,
                  session.principal,
                  session.deviceKey,
                  deviceTrust,
                  ownAppHere,
                ),
                rpcDeadlineLayer,
                rpcInstrumentationLayer,
                CardAnswerIntake.reservedCommandIdsLayer,
              ),
            ),
            Effect.forkScoped,
          );
          // @effect-diagnostics-next-line returnEffectInGen:off
          return httpEffect;
        }).pipe(
          Effect.provide(
            layerWsRpc(
              session,
              clientOrigin,
              clientAnalyticsProps,
              previewAutomationBroker,
              serverBrowser,
              designLayers,
              answerProvenanceOf(session, client.arrivedFromThisMachine),
              fileWatches,
            ).pipe(
              Layer.merge(ComposerDrafts.layerRpcHandlers),
              Layer.merge(StatusMonitor.layerRpcHandlers),
              Layer.merge(VoiceSpeech.layerRpcHandlers),
              Layer.merge(ProjectConnectionRpc.layerNativeApplyHandlers),
              Layer.merge(ChromeBridge.layerRpcHandlers),
              Layer.merge(ProjectLink.layerRpcHandlers),
              Layer.merge(ProjectPlanRpc.layerLinkRpcHandlers),
              Layer.merge(MachineHandoff.layerRpcHandlers),
              Layer.merge(HandoffMode.layerRpcHandlers),
              Layer.merge(ProjectWorkspaceRpc.layerKnowledgeRpcHandlers),
              // pipe takes at most 20 steps, so these share one.
              Layer.merge(
                Layer.mergeAll(
                  PersonalLinkService.layerRpcHandlers,
                  ProjectPathRpc.layerRpcHandlers(projectPathResolver, fileWatches, {
                    grants: looseFileGrants,
                    caller: { sessionId: session.sessionId, ownAppHere },
                  }),
                  Layer.unwrap(
                    bindContinuationSession(
                      session,
                      ownAppHere,
                      continuationSessions,
                      deviceTrust,
                      approvedNameFrom(deviceTrust),
                    ).pipe(Effect.map(({ check }) => PersonalShare.layerRpcHandlers(check))),
                  ),
                  ProjectWorkspaceRpc.layerPlanningRpcHandlers,
                  designLayers.layerRpcHandlers(session),
                  UsageLimitHistory.layerRpcHandlers,
                  ModGitSummary.layerRpcHandlers,
                  UsageResetLedger.layerRpcHandlers,
                  ResetAnnouncementMonitor.layerRpcHandlers,
                  skillsActionsHandlers,
                ),
              ),
              Layer.merge(
                BrowserExtension.layerRpcHandlers.pipe(
                  Layer.provide(Layer.succeed(BrowserExtension.BrowserExtension, browserExtension)),
                ),
              ),
              Layer.provideMerge(RpcSerialization.layerJson),
              // Request fibers run in the handlers' context, so this reporter sees
              // their defects, not the rest of the server's.
              Layer.provide(DefectReporter.layer),
              Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
              Layer.provide(AgentSessionScanner.layer),
              Layer.provide(ProviderMaintenanceRunner.layer),
              Layer.provide(Layer.succeed(ServerSelfUpdate.ServerSelfUpdate, serverSelfUpdate)),
              // Share server-lifetime services across connections in one of pipe's 20 steps.
              Layer.provide(
                Layer.mergeAll(
                  Layer.succeed(PullRequestService.PullRequestService, pullRequests),
                  Layer.succeed(SnapshotService.SnapshotService, snapshots),
                  Layer.succeed(BundleService.BundleService, shareBundles),
                  Layer.succeed(MachineResources.MachineResources, machineResources),
                  Layer.succeed(
                    MachineResourceActions.MachineResourceActions,
                    machineResourceActions,
                  ),
                ),
              ),
              Layer.provide(
                SourceControlDiscovery.layer.pipe(
                  Layer.provide(
                    SourceControlProviderRegistry.layer.pipe(
                      Layer.provide(
                        Layer.mergeAll(
                          AzureDevOpsCli.layer,
                          BitbucketApi.layer,
                          GitHubCli.layer,
                          GitLabCli.layer,
                          ForgejoCli.layer,
                        ),
                      ),
                      Layer.provideMerge(GitVcsDriver.layer),
                      Layer.provide(
                        VcsDriverRegistry.layer.pipe(Layer.provide(VcsProjectConfig.layer)),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      }).pipe(
        Effect.catchTags({
          EnvironmentAuthInvalidError: HttpServerRespondable.toResponse,
          EnvironmentInternalError: HttpServerRespondable.toResponse,
        }),
      ),
    );
  }),
);

// Materialize the producer's exact channels before other modules compose this
// large RPC graph. Keep the unannotated initializer checked by Effect diagnostics.
export interface WebSocketLayer extends Layer.Layer<
  Layer.Success<typeof inferredWebSocketLayer>,
  Layer.Error<typeof inferredWebSocketLayer>,
  Layer.Services<typeof inferredWebSocketLayer>
> {}
export const layer: WebSocketLayer = inferredWebSocketLayer;
