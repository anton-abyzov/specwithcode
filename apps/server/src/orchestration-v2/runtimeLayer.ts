import * as ProjectRuntimeAccess from "../project/ProjectRuntimeAccess.ts";
import * as MachineHandoff from "../fleet/MachineHandoff.ts";
import * as HandoffMode from "../handoff/HandoffMode.ts";
import * as HandoffTurnGate from "../handoff/HandoffTurnGate.ts";
import * as CoordinatorLeaseRoute from "../project/CoordinatorLeaseRoute.ts";
import * as CoordinatorWakeGate from "../project/CoordinatorWakeGate.ts";
import * as CoordinatorReplicas from "../project/CoordinatorReplicas.ts";
import * as CoordinatorRole from "../project/CoordinatorRole.ts";
import * as CoordinatorRearmStore from "../project/CoordinatorRearmStore.ts";
import * as CoordinatorStandbyStore from "../project/CoordinatorStandbyStore.ts";
import * as LinkedPeerSyncState from "../project/LinkedPeerSyncState.ts";
import * as ProjectLink from "../project/ProjectLink.ts";
import * as PersonalLinkSnapshot from "../project/personalLinkSnapshot.ts";
import * as PersonalLinkService from "../project/PersonalLinkService.ts";
import * as PersonalRestorePoint from "../project/personalRestorePoint.ts";
import * as PersonalShareEngine from "../project/PersonalShareEngine.ts";
import * as PersonalShareReconciler from "../project/PersonalShareReconciler.ts";
import * as PersonalShareState from "../project/PersonalShareState.ts";
import * as LinkedMemoryHistory from "../project/LinkedMemoryHistory.ts";
import * as LinkedMemorySync from "../project/LinkedMemorySync.ts";
import * as ProjectLinkStateCleanup from "../project/ProjectLinkStateCleanup.ts";
import * as MachineHandoffStore from "../fleet/MachineHandoffStore.ts";
import * as HandoffGit from "../fleet/handoffGit.ts";
import * as ProjectConnectionService from "../project/ProjectConnectionService.ts";
import * as ProjectConnectionTransport from "../project/connections/ProjectConnectionTransport.ts";
import * as ProjectEnvironmentService from "../project/ProjectEnvironmentService.ts";
import * as ProjectContextDelivery from "../project/ProjectContextDelivery.ts";
import * as ProjectPlanService from "../project/ProjectPlanService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectUsageService from "../usage/ProjectUsageService.ts";
import * as ProjectSkillsService from "../project/ProjectSkillsService.ts";
import * as DeclaredRepositories from "../project/DeclaredRepositories.ts";
import * as ProjectWorkspaceService from "../project/ProjectWorkspaceService.ts";
import * as ProjectKnowledge from "../project/knowledge/ProjectKnowledge.ts";
import * as ProjectStarterSuggestions from "../project/ProjectStarterSuggestions.ts";
import * as ProjectCoordinatorService from "../project/ProjectCoordinatorService.ts";
import * as OfficeArtifactService from "../project/OfficeArtifactService.ts";
import * as ThreadReportService from "../project/ThreadReportService.ts";
import * as BoardAutoStartService from "../project/BoardAutoStartService.ts";
import * as ThreadIncrementProgressService from "../project/ThreadIncrementProgressService.ts";
import * as AdversarialReviewService from "../review/AdversarialReviewService.ts";
import * as UsageLimitAvailability from "./UsageLimitAvailability.ts";
import * as LostBackgroundWorkWake from "./LostBackgroundWorkWake.ts";
import * as BenchEventWriter from "./BenchEventWriter.ts";
import * as UsageLimitRecoveryWorker from "./UsageLimitRecoveryWorker.ts";
import * as ProviderFallbackWorker from "./ProviderFallbackWorker.ts";
import * as ContextOverflowRecoveryWorker from "./ContextOverflowRecoveryWorker.ts";
import * as MachineLimitHandoff from "./MachineLimitHandoff.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as Layer from "effect/Layer";
import * as OrchestrationCommandReceipts from "../persistence/OrchestrationCommandReceipts.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ProviderSessionRuntime from "../persistence/ProviderSessionRuntime.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as ProviderAuthService from "../provider/ProviderAuthService.ts";
import * as AgentSessionImporter from "../project/AgentSessionImporter.ts";
import * as AgentSessionScanner from "../project/AgentSessionScanner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectActionRequests from "../project/ProjectActionRequests.ts";
import * as ProjectFolderChange from "../project/ProjectFolderChange.ts";
import * as ProjectSetupScriptRunner from "../project/ProjectSetupScriptRunner.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as SpecweaveSetup from "../project/SpecweaveSetup.ts";
import * as CheckpointCaptureService from "./CheckpointCaptureService.ts";
import * as CheckpointService from "./CheckpointService.ts";
import * as CheckpointRollbackService from "./CheckpointRollbackService.ts";
import * as CommandPolicy from "./CommandPolicy.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as ContextHandoffService from "./ContextHandoffService.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as IdAllocator from "./IdAllocator.ts";
import * as LegacyV1ThreadImporter from "./legacy/LegacyV1ThreadImporter.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectionMaintenance from "./ProjectionMaintenance.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderContinuationRequests from "./ProviderContinuationRequests.ts";
import * as ProviderContinuationService from "./ProviderContinuationService.ts";
import * as ThreadTitleRegenerationService from "./ThreadTitleRegenerationService.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ProviderRuntimeRecoveryService from "./ProviderRuntimeRecoveryService.ts";
import * as ProviderSwitchService from "./ProviderSwitchService.ts";
import * as ProviderTurnControlService from "./ProviderTurnControlService.ts";
import * as ProviderTurnStartService from "./ProviderTurnStartService.ts";
import * as RunExecutionService from "./RunExecutionService.ts";
import * as RunLiveness from "./RunLiveness.ts";
import * as SteersInFlight from "./SteersInFlight.ts";
import * as RunFinalizationService from "./RunFinalizationService.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";
import * as RuntimeRequestService from "./RuntimeRequestService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadLaunchService from "./ThreadLaunchService.ts";
import * as ThreadMoveService from "./ThreadMoveService.ts";
import * as ThreadWorkspaceRestore from "./ThreadWorkspaceRestore.ts";
import * as ThreadLifecycleService from "./ThreadLifecycleService.ts";
import * as ThreadForkService from "./ThreadForkService.ts";
import * as TurnItemPositionStore from "./TurnItemPositionStore.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as AccessRequests from "../access/AccessRequests.ts";
import * as ServiceUpdateCleanup from "../serviceUpdate/ServiceUpdateCleanup.ts";
import * as ServiceUpdateDescendants from "../serviceUpdate/ServiceUpdateDescendants.ts";
import * as ServiceUpdatePreparation from "../serviceUpdate/ServiceUpdatePreparation.ts";
import * as ServiceUpdateReopenQuestions from "../serviceUpdate/ServiceUpdateReopenQuestions.ts";

/** The shared application event log and its command receipts. */
export const layerEventInfrastructure = Layer.mergeAll(
  OrchestrationEventStore.layer,
  OrchestrationCommandReceipts.layer,
);

const layerRuntimePolicyProvided = RuntimePolicy.layerFromProjectStore.pipe(
  Layer.provide(ProjectStore.layer),
);

const layerEventStoreProvided = EventStore.layerFromOrchestrationEventStore.pipe(
  Layer.provide(layerEventInfrastructure),
);
const layerCommandReceiptStoreProvided = CommandReceiptStore.layerFromApplicationReceipts.pipe(
  Layer.provide(layerEventInfrastructure),
);

const layerStores = Layer.mergeAll(
  layerEventInfrastructure,
  layerEventStoreProvided,
  ProjectionStore.layer,
  ProjectStore.layer,
  layerCommandReceiptStoreProvided,
  EffectOutbox.layer,
  TurnItemPositionStore.layer,
);

export const layerEventSink = EventSink.layerFromStores.pipe(Layer.provide(layerStores));
const layerEventSinkProvided = layerEventSink;
const layerProjectionMaintenanceProvided = ProjectionMaintenance.layer.pipe(
  Layer.provide(layerStores),
);
const layerLegacyV1ThreadImporterProvided = LegacyV1ThreadImporter.layer.pipe(
  Layer.provide(layerEventSinkProvided),
);

export const layerProjectService = ProjectService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ProjectStore.layer,
      ProjectionStore.layer,
      layerEventSinkProvided,
      IdAllocator.layer,
      layerLegacyV1ThreadImporterProvided,
    ),
  ),
);

const layerProviderEventIngestorProvided = ProviderEventIngestor.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerEventSinkProvided,
      IdAllocator.layer,
      ProjectionStore.layer,
      ThreadCommandExecutor.layer,
    ),
  ),
);

// Checkpoints name the machine that took them from the ServerEnvironmentIdentity
// the server provides around this runtime (server.ts, layerServerEnvironment).
const layerCheckpointServiceProvided = CheckpointService.layer.pipe(
  Layer.provide(IdAllocator.layer),
);
const layerContextHandoffServiceProvided = ContextHandoffService.layer.pipe(
  Layer.provide(IdAllocator.layer),
);

const layerProviderAdapterRegistryProvided =
  ProviderAdapterRegistry.layerFromProviderInstanceRegistry;
const layerProviderSwitchServiceProvided = ProviderSwitchService.layer.pipe(
  Layer.provide(layerProviderAdapterRegistryProvided),
);

const layerProviderSessionManagerProvided = ProviderSessionManager.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      RunLiveness.layer,
      layerProviderAdapterRegistryProvided,
      layerEventSinkProvided,
      IdAllocator.layer,
      layerProviderEventIngestorProvided,
      ProjectionStore.layer,
    ),
  ),
);

const layerProviderAuthServiceProvided = ProviderAuthService.layer.pipe(
  Layer.provide(Layer.merge(ProjectionStore.layer, layerProviderSessionManagerProvided)),
);

const layerRunExecutionServiceProvided = RunExecutionService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      // One reference everywhere runs start, end and are checked for liveness.
      RunLiveness.layer,
      layerCheckpointServiceProvided,
      layerEventSinkProvided,
      IdAllocator.layer,
      layerProviderEventIngestorProvided,
    ),
  ),
);

const layerProjectUsageProvided = ProjectUsageService.layer.pipe(
  Layer.provide(Layer.merge(ProjectStore.layer, ProjectionStore.layer)),
);

const layerProjectSkillsProvided = ProjectSkillsService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(ProjectStore.layer, ProjectionStore.layer, layerProviderSessionManagerProvided),
  ),
);

const layerProjectEnvironmentProvided = ProjectEnvironmentService.layer.pipe(
  Layer.provide(Layer.mergeAll(ProjectStore.layer, ProcessRunner.layer)),
);
// One reference everywhere, so the index service and its queue are built once.
const layerProjectKnowledgeProvided = ProjectKnowledge.layer.pipe(
  Layer.provide(Layer.merge(ProjectStore.layer, layerEventInfrastructure)),
);
// Runs `specweave init` only when the person asks for SpecWeave.
const layerSpecweaveSetupProvided = SpecweaveSetup.layer.pipe(Layer.provide(ProcessRunner.layer));
const layerProjectWorkspaceProvided = ProjectWorkspaceService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ProjectStore.layer,
      layerProjectKnowledgeProvided,
      LinkedMemoryHistory.layer,
      layerSpecweaveSetupProvided,
    ),
  ),
);
const layerThreadReportsProvided = ThreadReportService.layer.pipe(
  Layer.provide(Layer.merge(ProjectStore.layer, ProjectionStore.layer)),
);
const layerOfficeArtifactsProvided = OfficeArtifactService.layer.pipe(
  Layer.provide(Layer.merge(ProjectStore.layer, ProjectionStore.layer)),
);
const layerThreadIncrementProgressProvided = ThreadIncrementProgressService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(ProjectStore.layer, ProjectionStore.layer, layerSpecweaveSetupProvided),
  ),
);
const layerProjectStarterSuggestionsProvided = ProjectStarterSuggestions.layer.pipe(
  Layer.provide(Layer.mergeAll(ProjectStore.layer, ProcessRunner.layer)),
);
const layerProjectPlanProvided = ProjectPlanService.layer.pipe(
  Layer.provide(Layer.mergeAll(ProjectStore.layer, ProjectionStore.layer, ProcessRunner.layer)),
);

const layerProviderTurnStartServiceProvided = ProviderTurnStartService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ProjectContextDelivery.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            layerProjectWorkspaceProvided,
            layerProjectKnowledgeProvided,
            // The owner check reads the stored message (1771).
            ProjectionStore.layer,
          ),
        ),
      ),
      layerContextHandoffServiceProvided,
      layerEventSinkProvided,
      IdAllocator.layer,
      ProjectionStore.layer,
      layerProviderSessionManagerProvided,
      layerProviderAuthServiceProvided,
      layerRunExecutionServiceProvided,
      layerRuntimePolicyProvided,
      // Optional: points provider handoffs at this machine's native transcripts.
      AgentSessionScanner.layer.pipe(Layer.provide(ProjectStore.layer)),
    ),
  ),
);

const layerProviderTurnControlServiceProvided = ProviderTurnControlService.layer.pipe(
  Layer.provide(Layer.merge(ProjectionStore.layer, layerProviderSessionManagerProvided)),
);
const layerRuntimeRequestServiceProvided = RuntimeRequestService.layer.pipe(
  Layer.provide(Layer.merge(ProjectionStore.layer, layerProviderSessionManagerProvided)),
);
const layerCheckpointRollbackServiceProvided = CheckpointRollbackService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ProjectStore.layer,
      layerCheckpointServiceProvided,
      layerEventSinkProvided,
      IdAllocator.layer,
      ProjectionStore.layer,
      layerProviderSessionManagerProvided,
      layerRuntimePolicyProvided,
    ),
  ),
);
const layerCheckpointCaptureServiceProvided = CheckpointCaptureService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerCheckpointServiceProvided,
      layerEventSinkProvided,
      IdAllocator.layer,
      ProjectionStore.layer,
    ),
  ),
);
const layerRunFinalizationServiceProvided = RunFinalizationService.layer.pipe(
  Layer.provide(Layer.merge(layerCheckpointCaptureServiceProvided, ProjectionStore.layer)),
);

const layerOrchestratorProvided = Orchestrator.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerCheckpointServiceProvided,
      CommandPolicy.layer,
      layerStores,
      layerEventSinkProvided,
      layerCommandReceiptStoreProvided,
      layerContextHandoffServiceProvided,
      IdAllocator.layer,
      ProjectStore.layer,
      layerProviderAdapterRegistryProvided,
      // Same layer reference as the continuation worker and the adapter
      // infrastructure so layer memoization yields one shared request queue.
      ProviderContinuationRequests.layer,
      layerProviderEventIngestorProvided,
      layerRuntimePolicyProvided,
      layerProviderSessionManagerProvided,
      layerProviderSwitchServiceProvided,
      layerRunExecutionServiceProvided,
      ThreadForkService.layer,
      // Shares HandoffModeStore.layer with HandoffMode.layer (one cached document).
      HandoffTurnGate.layer,
      // Reads the lease records the coordinator lease loop writes.
      CoordinatorWakeGate.layer,
      // One reference where steers run (the effect executor) and the queue starts.
      SteersInFlight.layer,
      // Wakes non-PR threads once their linked increment's tasks are all done/skipped.
      layerThreadIncrementProgressProvided,
    ),
  ),
);

const layerAgentSessionImporterProvided = AgentSessionImporter.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      AgentSessionScanner.layer,
      layerProjectService,
      layerOrchestratorProvided,
      layerEventSinkProvided,
      IdAllocator.layer,
      ProviderSessionRuntime.layer,
    ),
  ),
);

const layerThreadManagementProvided = ThreadManagementService.layerWithLegacyImporter.pipe(
  Layer.provide(Layer.merge(layerOrchestratorProvided, layerLegacyV1ThreadImporterProvided)),
);
export const layerProjectSetupScriptRunner = ProjectSetupScriptRunner.layer.pipe(
  Layer.provide(layerProjectService),
);
const layerManagedProjectFoldersProvided = ManagedProjectFolders.layer.pipe(
  Layer.provide(Layer.merge(layerProjectService, layerSpecweaveSetupProvided)),
);
/** Needs the server's identity resolver, source control and config, which the server provides. */
export const layerDeclaredRepositories = DeclaredRepositories.layer.pipe(
  Layer.provide(layerProjectWorkspaceProvided),
);
const layerThreadLaunchProvided = ThreadLaunchService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerDeclaredRepositories,
      layerProjectService,
      layerProjectSetupScriptRunner,
      layerManagedProjectFoldersProvided,
      layerThreadManagementProvided,
      layerCommandReceiptStoreProvided,
      IdAllocator.layer,
    ),
  ),
);
// Starts a review of a thread's work on another model family, on the same checkout.
const layerAdversarialReviewProvided = AdversarialReviewService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerProjectService,
      layerThreadLaunchProvided,
      layerThreadManagementProvided,
      layerThreadIncrementProgressProvided,
    ),
  ),
);
const layerThreadMoveProvided = ThreadMoveService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerProjectService,
      layerThreadLaunchProvided,
      layerThreadManagementProvided,
      layerManagedProjectFoldersProvided,
    ),
  ),
);
const layerProjectCoordinatorProvided = ProjectCoordinatorService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ProjectionStore.layer,
      layerEventSinkProvided,
      layerProjectWorkspaceProvided,
      layerProjectService,
      layerThreadLaunchProvided,
      layerThreadManagementProvided,
    ),
  ),
);
const layerThreadLifecycleProvided = ThreadLifecycleService.layer.pipe(
  Layer.provide(layerThreadManagementProvided),
);
const layerProjectFolderProvided = ProjectFolderChange.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerProjectService,
      ProjectionStore.layer,
      layerThreadManagementProvided,
      layerProviderSessionManagerProvided,
      layerProviderAdapterRegistryProvided,
    ),
  ),
);
const layerProjectActionRequestsProvided = ProjectActionRequests.layer.pipe(
  Layer.provide(
    Layer.mergeAll(layerProjectFolderProvided, layerProjectService, layerThreadManagementProvided),
  ),
);
const layerSecretRequestsProvided = SecretRequests.layer.pipe(
  Layer.provide(layerThreadManagementProvided),
);
const layerAccessRequestsProvided = AccessRequests.layer.pipe(
  Layer.provide(layerThreadManagementProvided),
);
// One instance: ProjectLink and the lease receiver publish role changes to it,
// and other server code reads and subscribes to it.
const layerCoordinatorRoleProvided = CoordinatorRole.layer.pipe(Layer.provide(layerProjectService));

/**
 * The scheduler over `services`, with the handoff gate it reads to rest a
 * routine whose thread moved to another machine (1390 AC-45). The gate is a
 * reference, so leaving it out would give the scheduler a default that never
 * names a machine. Same layer reference as the orchestrator's, so both read one
 * cached document. Exported so a test builds the scheduler the way the server does.
 */
export const scheduledTaskLayerOver = <ROut, E, RIn>(services: Layer.Layer<ROut, E, RIn>) =>
  ScheduledTaskService.layer.pipe(Layer.provide(Layer.mergeAll(HandoffTurnGate.layer, services)));

const layerScheduledTaskProvided = scheduledTaskLayerOver(
  Layer.mergeAll(
    layerThreadLaunchProvided,
    layerThreadManagementProvided,
    layerSecretRequestsProvided,
    layerProjectCoordinatorProvided,
    ProcessRunner.layer,
    // Routines fire only where this machine coordinates their project.
    layerCoordinatorRoleProvided,
    CoordinatorWakeGate.layer,
  ),
);
// The routines a coordinator sends its standby, served by the scheduler above.
const layerRoutineCopiesProvided = ScheduledTaskService.layerRoutineCopies.pipe(
  Layer.provide(layerScheduledTaskProvided),
);
const layerProviderContinuationWorkerProvided = ProviderContinuationService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ProviderContinuationRequests.layer,
      layerThreadManagementProvided,
      IdAllocator.layer,
    ),
  ),
);
const layerThreadTitleRegenerationProvided = ThreadTitleRegenerationService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(layerThreadManagementProvided, ProjectStore.layer, TextGeneration.layer),
  ),
);
const layerEffectExecutorProvided = EffectWorker.layerExecutor.pipe(
  Layer.provide(
    Layer.mergeAll(
      RunLiveness.layer,
      SteersInFlight.layer,
      layerRunFinalizationServiceProvided,
      layerCheckpointRollbackServiceProvided,
      layerProviderSessionManagerProvided,
      layerProviderTurnControlServiceProvided,
      layerProviderTurnStartServiceProvided,
      layerRuntimeRequestServiceProvided,
      layerThreadTitleRegenerationProvided,
      layerThreadManagementProvided,
    ),
  ),
);
const layerEffectWorkerProvided = EffectWorker.layer.pipe(
  Layer.provide(Layer.merge(layerStores, layerEffectExecutorProvided)),
);
const layerProviderRuntimeRecoveryProvided = ProviderRuntimeRecoveryService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerEffectWorkerProvided,
      layerStores,
      layerEventSinkProvided,
      IdAllocator.layer,
      ProjectionStore.layer,
    ),
  ),
);

export const layer = Layer.mergeAll(
  RunLiveness.layer,
  SteersInFlight.layer,
  layerOrchestratorProvided,
  layerThreadManagementProvided,
  layerEffectWorkerProvided,
  layerProviderSessionManagerProvided,
  layerProviderAuthServiceProvided,
  layerProviderRuntimeRecoveryProvided,
  layerProjectionMaintenanceProvided,
  layerLegacyV1ThreadImporterProvided,
);

// One instance: the fallback sweep asks it, the recovery sweep and the
// candidates RPC read it, and the server binds the fleet to it. The turn gate
// (the orchestrator's, one cached document) keeps a handed-off thread from
// continuing here after a restart.
const layerMachineLimitHandoffProvided = MachineLimitHandoff.layer.pipe(
  Layer.provide(Layer.mergeAll(ProjectionStore.layer, layerProjectService, HandoffTurnGate.layer)),
);

const layerPersonalLinkProvided = PersonalLinkService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      layerProjectService,
      layerProjectWorkspaceProvided,
      PersonalLinkSnapshot.layerLive,
    ),
  ),
);

/**
 * The one Persi per Connect account (1448 T-14): its restore points, the
 * share engine, the peer states and the reconciler. The server uses this one
 * constant wherever it needs them, so the peer route, the linked-sync loop
 * and `PersonalShare` share one engine and one set of states. The server
 * provides the grants, the peers, the settings and the environment.
 */
export const layerPersonalShare = Layer.mergeAll(
  PersonalShareReconciler.layer,
  PersonalShareState.layerPeers,
).pipe(
  Layer.provideMerge(PersonalShareEngine.layer),
  Layer.provideMerge(PersonalShareState.layer),
  Layer.provideMerge(PersonalRestorePoint.layer),
  Layer.provide(
    Layer.mergeAll(
      layerProjectService,
      layerProjectWorkspaceProvided,
      LinkedMemoryHistory.layer,
      PersonalLinkSnapshot.layerLive,
    ),
  ),
);

const layerProjectLinkProvided = ProjectLink.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ProjectionStore.layer,
      layerProjectService,
      layerProjectWorkspaceProvided,
      CoordinatorReplicas.layer,
      CoordinatorStandbyStore.layer,
      CoordinatorRearmStore.layer,
      layerCoordinatorRoleProvided,
      // The standby keeps the routines its coordinator sends.
      layerRoutineCopiesProvided,
      // A link records the note versions its review set aside, for the first memory merge.
      LinkedMemoryHistory.layer,
    ),
  ),
);

const layerLinkedMemorySyncProvided = LinkedMemorySync.layer.pipe(
  Layer.provide(
    Layer.mergeAll(layerProjectService, layerProjectWorkspaceProvided, LinkedMemoryHistory.layer),
  ),
);

export const layerUsageLimitRecoveryWorker = UsageLimitRecoveryWorker.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ProjectStore.layer,
      ProjectionStore.layer,
      layerProviderSessionManagerProvided,
      layerThreadManagementProvided,
      layerMachineLimitHandoffProvided,
    ),
  ),
);

export const layerProduction = Layer.mergeAll(
  ProjectRuntimeAccess.layer.pipe(
    Layer.provide(Layer.merge(layerOrchestratorProvided, ProjectStore.layer)),
  ),
  MachineHandoff.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        MachineHandoffStore.layer,
        layerEventSinkProvided,
        HandoffGit.layer.pipe(Layer.provide(ProcessRunner.layer)),
        ProjectionStore.layer,
        layerProjectService,
        layerProjectWorkspaceProvided,
        layerProjectCoordinatorProvided,
        ProjectRuntimeAccess.layer.pipe(
          Layer.provide(Layer.merge(layerOrchestratorProvided, ProjectStore.layer)),
        ),
        layerLinkedMemorySyncProvided,
      ),
    ),
  ),
  layerProjectLinkProvided,
  layerPersonalLinkProvided,
  // Which linked pairs this server keeps in step; the driver, the peer route and the app read it.
  LinkedPeerSyncState.layer,
  layerCoordinatorRoleProvided,
  // The standby's side of the coordinator lease, served on the handoff peer route.
  CoordinatorLeaseRoute.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerProjectLinkProvided,
        layerProjectService,
        CoordinatorStandbyStore.layer,
        layerCoordinatorRoleProvided,
      ),
    ),
  ),
  layerLinkedMemorySyncProvided,
  ProjectLinkStateCleanup.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectStore.layer,
        layerEventInfrastructure,
        LinkedMemoryHistory.layer,
        CoordinatorReplicas.layer,
      ),
    ),
  ),
  HandoffMode.layer.pipe(
    Layer.provide(Layer.mergeAll(ProjectionStore.layer, layerProjectService, TextGeneration.layer)),
  ),
  ProjectConnectionService.layer.pipe(
    Layer.provide(Layer.merge(ProjectStore.layer, ProjectConnectionTransport.layer)),
  ),
  layerProjectEnvironmentProvided,
  layerProjectPlanProvided,
  layerProjectUsageProvided,
  layerProjectSkillsProvided,
  layerProjectWorkspaceProvided,
  layerProjectKnowledgeProvided,
  layerProjectStarterSuggestionsProvided,
  layerThreadReportsProvided,
  layerOfficeArtifactsProvided,
  layerThreadIncrementProgressProvided,
  layerProjectCoordinatorProvided,
  layer.pipe(Layer.provide(layerProjectService)),
  layerProjectService,
  layerManagedProjectFoldersProvided,
  layerThreadLaunchProvided,
  BoardAutoStartService.layerStart.pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectStore.layer,
        CoordinatorWakeGate.layer,
        layerCoordinatorRoleProvided,
        layerThreadLaunchProvided,
      ),
    ),
  ),
  layerAdversarialReviewProvided,
  layerThreadMoveProvided,
  ThreadWorkspaceRestore.layer.pipe(
    Layer.provide(Layer.merge(ProjectionStore.layer, layerProjectService)),
  ),
  layerThreadLifecycleProvided,
  layerScheduledTaskProvided,
  // The coordinator's lease loop reads the routines it sends its standby.
  layerRoutineCopiesProvided,
  layerSecretRequestsProvided,
  layerAccessRequestsProvided,
  layerProjectFolderProvided,
  layerProjectActionRequestsProvided,
  layerMachineLimitHandoffProvided,
  layerUsageLimitRecoveryWorker,
  ProviderFallbackWorker.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerEventSinkProvided,
        ProjectionStore.layer,
        layerThreadManagementProvided,
        layerProjectService,
        layerMachineLimitHandoffProvided,
      ),
    ),
  ),
  ContextOverflowRecoveryWorker.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        ProjectionStore.layer,
        layerThreadManagementProvided,
        layerMachineLimitHandoffProvided,
      ),
    ),
  ),
  // Benchmark-only event writer; inert unless the hill-climb probe is preloaded.
  BenchEventWriter.layer.pipe(Layer.provide(layerEventSinkProvided)),
  // Starts a turn on a thread whose awaited background work was cut off.
  LostBackgroundWorkWake.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerEventSinkProvided,
        IdAllocator.layer,
        ProjectStore.layer,
        ProjectionStore.layer,
        layerProviderSessionManagerProvided,
        layerThreadManagementProvided,
      ),
    ),
  ),
  layerProviderContinuationWorkerProvided,
  ServiceUpdatePreparation.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerThreadManagementProvided,
        layerProviderSessionManagerProvided,
        ServiceUpdateDescendants.layer,
        ServiceUpdateCleanup.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              layerEventSinkProvided,
              IdAllocator.layer,
              ProjectionStore.layer,
              EffectOutbox.layer,
              layerProviderSessionManagerProvided,
            ),
          ),
        ),
      ),
    ),
  ),
  // Asks again what a forced update closed, once the service is no longer held.
  ServiceUpdateReopenQuestions.layer.pipe(
    Layer.provide(
      Layer.mergeAll(layerThreadManagementProvided, layerEventSinkProvided, IdAllocator.layer),
    ),
  ),
  layerAgentSessionImporterProvided,
  EffectOutbox.layerPruneWorker.pipe(Layer.provide(EffectOutbox.layer)),
).pipe(
  Layer.provide(
    UsageLimitAvailability.layer.pipe(
      Layer.provide(Layer.mergeAll(ProjectionStore.layer, layerRuntimePolicyProvided)),
    ),
  ),
  Layer.provide(Scheduler.layer),
  Layer.provideMerge(layerEventInfrastructure),
);
