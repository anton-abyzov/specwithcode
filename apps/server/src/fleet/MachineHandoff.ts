import {
  teamRulesArrivingCarried,
  teamRulesClampMode,
  teamRulesClampToCarried,
  teamRulesMachineLinkRefusal,
  teamRulesOutgoingCarried,
} from "@specweave-studio/shared/teamRules";
import { FLEET_ORIGIN_APP_LABEL } from "../mcp/threadOrigin.ts";
import { currentTeamRules, teamRulesForFolder } from "../teamRules/TeamRules.ts";
import { stringifyJson } from "../json.ts";
import {
  previewMetadata,
  canonical,
  machineHandoffDigest,
  comparableContext,
  checkBundle,
  contextWithinLimits,
  carryNoteVersions,
  destinationModelPolicy,
  importDestinationNotes,
  notesLeftToImport,
  planDestinationNotes,
} from "./handoffBundle.ts";
export { machineHandoffDigest } from "./handoffBundle.ts";
import {
  CommandId,
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  MACHINE_HANDOFF_MAX_BYTES,
  MACHINE_HANDOFF_MEMORY_MAX_BYTES,
  MachineHandoffBundle,
  MachineHandoffContext,
  MachineHandoffError,
  MachineHandoffPrepareResult,
  MachineHandoffPreviewMetadata,
  MachineHandoffReceiveResult,
  type MachineHandoffUpdateSkipped,
  type Project,
  ProjectId,
  ProjectWorkspaceError,
  MessageId,
  ThreadId,
  type CardAnswerProvenance,
  type MachineHandoffPrepareInput,
  type MachineHandoffReceiveInput,
  type ProjectCoordinatorBinding,
  projectCoordinatorIsFenced,
  FolderCopyError,
  WS_METHODS,
  WsFolderCopyRpcGroup,
  type FolderCopyLeftBehind,
  type FolderCopyScopes,
  type FolderCopyScopesInput,
  type FolderCopyCancelInput,
  type FolderCopyDecideInput,
  type FolderCopyDriftInput,
  type FolderCopyDriftResult,
  type FolderCopyOffer,
  type FolderCopyOfferInput,
  type FolderCopyApproveInput,
  type FolderCopyOperationInput,
  type FolderCopyReleaseInput,
  type FolderCopySourceStatus,
  type FolderCopySourceStatusInput,
  type FolderCopyStartInput,
  type FolderCopyStatus,
  type FolderCopyUndoInput,
  type FolderCopyUndoResult,
  type FolderCopySecretsInput,
  type FolderCopySentSecrets,
  type FolderCopySentSecretsInput,
  type MachineReadiness,
  type MachineReadinessInput,
  type MachineNicknames,
  type FolderCopyLanCheck,
  type FolderCopyLanCheckAnswer,
  type FolderCopyLanOffer,
  type FolderCopyLanProbe,
  type FolderCopyLanRetire,
} from "@specweave-studio/contracts";
import { busyHandoffError } from "./handoffBusyThreads.ts";
import { normalizeMachineNickname } from "@specweave-studio/shared/machineNicknames";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import * as ServerSettings from "../serverSettings.ts";
import * as KeyedLock from "@specweave-studio/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as DirectEndpoints from "../environment/DirectEndpoints.ts";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { readConnectOrigin } from "../cloud/config.ts";
import * as ServerConfig from "../config.ts";
import { isScratchWorkspaceRoot } from "../project/scratchProject.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectAdmission from "../project/ProjectAdmission.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProjectWorkspaceService from "../project/ProjectWorkspaceService.ts";
import { LinkedMemorySync } from "../project/LinkedMemorySync.ts";
import * as ProjectCoordinatorService from "../project/ProjectCoordinatorService.ts";
import { UNKNOWN_ANSWER_PROVENANCE } from "../auth/answerProvenance.ts";
import { carriedModeFor } from "./handoffCarriedMode.ts";
import * as ProjectRuntimeAccess from "../project/ProjectRuntimeAccess.ts";
import * as HandoffGit from "./handoffGit.ts";
import { validManifest } from "./handoffGitTypes.ts";
import * as MachineHandoffStore from "./MachineHandoffStore.ts";
import {
  asCopyError,
  attempt,
  copyStatus,
  offerResult,
  sourceAddresses,
  sentSecretsResult,
  sourceStatus,
  undoResult,
  unlessUpdating,
} from "./FolderCopyHandoff.ts";
import {
  launchPrompt,
  legacyLaunchPrompt,
  previousApprovalLaunchPrompt,
} from "./handoffLaunchPrompt.ts";
import { copiedContextPaths } from "./folderCopyContextPaths.ts";
import { SecretsPeer, stageSealedSecrets } from "./folderTransfer/sealedSecrets.ts";
import { lanHooks, lanSettingInEffect, newLanLink } from "./folderTransfer/lanRuntime.ts";
import type { LanControlPeer } from "./folderTransfer/lanSource.ts";
import { serveWithAuthority, type TransferAuthority } from "./folderTransfer/transferAuthority.ts";
import { makeCopyRegistration } from "./folderCopyRegistration.ts";
import { makeExistingCopyLocks } from "./existingCopyLocks.ts";
import { existingCopyUpdate, gitGuarded } from "./machineHandoffGitGuard.ts";
import { decodeDestinationRecord, decodeSourceRecord } from "./machineHandoffRecords.ts";
import { leftBehindOf, markProjectMoved, projectRepositories } from "./repositorySync.ts";
import { discoverCopyScopes, resolveCopyScope } from "./folderCopyScope.ts";
import { checkMachineReadiness } from "./MachineReadiness.ts";
import { checkPrivacyAccess } from "../access/privacyAccess.ts";
import { newSourceRecord } from "./machineHandoffBundle.ts";
import {
  type ContextThread,
  contextThread,
  fitCoordinatorContext,
  fullContext,
  newUnmergedWorkers,
  recordsBusy,
  withUnmergedWorkers,
  workerSummaries,
} from "./coordinatorContext.ts";
import { makeUnmergedWorkers } from "./unmergedWorkers.ts";
import * as ProvisionRpc from "../provision/rpc.ts";
import * as MachineToolsRpc from "../machineTools/rpc.ts";
import * as GitHubSignInRpc from "../sourceControl/gitHubSignInRpc.ts";
import * as ProjectCredentialsRpc from "../projectCredentials/rpc.ts";
import {
  DestinationCopies,
  type DestinationRecord as FolderDestinationRecord,
} from "./folderTransfer/destinationService.ts";
import type { RawRequest, RawResponse } from "./folderTransfer/sourceRoutes.ts";
import { SourceTransfers } from "./folderTransfer/sourceService.ts";
import * as ConnectDeviceTrust from "./ConnectDeviceTrust.ts";
import { bindingRefused, requestDeviceBinding } from "./deviceBoundTransfers.ts";
import { registerHandoff } from "./folderTransfer/folderWork.ts";
import {
  busyCopyWarnings,
  abandonCopiedContext,
  makeFolderCopyContextCheck,
  makeFolderCopyDrift,
  makeFolderCopyDriftDecision,
  makeAppliedFolderCopyCheck,
  makeFolderCopyManifest,
  makeProjectIdleCheck,
} from "./folderCopyPreparation.ts";

const isHandoffError = Schema.is(MachineHandoffError);
const isHandoffContext = Schema.is(MachineHandoffContext);
const decodeBundle = Schema.decodeUnknownEffect(MachineHandoffBundle);
const isPreviewMetadata = Schema.is(MachineHandoffPreviewMetadata);

export class MachineHandoff extends Context.Service<
  MachineHandoff,
  {
    readonly prepare: (
      input: MachineHandoffPrepareInput,
    ) => Effect.Effect<MachineHandoffPrepareResult, MachineHandoffError>;
    readonly receive: (
      input: MachineHandoffReceiveInput,
      /** The receiving session (1550 AC-10); only a person carries Full access. Unknown when omitted. */
      receivedBy?: Effect.Effect<CardAnswerProvenance>,
    ) => Effect.Effect<MachineHandoffReceiveResult, MachineHandoffError>;
    /** Runs a person's or agent's memory write, refused while the project moves. */
    readonly guardMemoryWrite: <A, E, R>(
      projectId: ProjectId,
      write: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | ProjectWorkspaceError, R>;
    readonly copyScopes: (
      input: FolderCopyScopesInput,
    ) => Effect.Effect<FolderCopyScopes, FolderCopyError>;
    /** Source: what stays here if the project moves, read without the network. */
    readonly copyLeftBehind: (
      input: FolderCopyScopesInput,
    ) => Effect.Effect<FolderCopyLeftBehind, FolderCopyError>;
    /** Source: scans the project folder and mints the operation's transfer grant. */
    readonly copyOffer: (
      input: FolderCopyOfferInput,
    ) => Effect.Effect<FolderCopyOffer, FolderCopyError>;
    readonly copySourceStatus: (
      input: FolderCopySourceStatusInput,
    ) => Effect.Effect<FolderCopySourceStatus, FolderCopyError>;
    readonly copySourceCancel: (
      input: FolderCopyCancelInput,
    ) => Effect.Effect<FolderCopySourceStatus, FolderCopyError>;
    /** Source: what differs since a committed copy-and-move; read-only. */
    readonly copyDrift: (
      input: FolderCopyDriftInput,
    ) => Effect.Effect<FolderCopyDriftResult, FolderCopyError>;
    /** Source: returns a fenced coordinator to this machine after a copy-and-move that did not finish. */
    readonly copyRelease: (
      input: FolderCopyReleaseInput,
    ) => Effect.Effect<
      { readonly projectId: ProjectId; readonly released: boolean },
      FolderCopyError
    >;
    readonly copyStart: (
      input: FolderCopyStartInput,
    ) => Effect.Effect<FolderCopyStatus, FolderCopyError>;
    readonly copyStatus: (
      input: FolderCopyOperationInput,
    ) => Effect.Effect<FolderCopyStatus, FolderCopyError>;
    readonly copyDecide: (
      input: FolderCopyDecideInput,
    ) => Effect.Effect<FolderCopyStatus, FolderCopyError>;
    readonly copyApprove: (
      input: FolderCopyApproveInput,
    ) => Effect.Effect<FolderCopyStatus, FolderCopyError>;
    readonly copyRetry: (
      input: FolderCopyOperationInput,
    ) => Effect.Effect<FolderCopyStatus, FolderCopyError>;
    readonly copyUndo: (
      input: FolderCopyUndoInput,
    ) => Effect.Effect<FolderCopyUndoResult, FolderCopyError>;
    readonly copyCancel: (
      input: FolderCopyCancelInput,
    ) => Effect.Effect<FolderCopyStatus, FolderCopyError>;
    /** Source: records the secret files the person ticked for the destination. */
    readonly copySecrets: (
      input: FolderCopySecretsInput,
    ) => Effect.Effect<FolderCopySourceStatus, FolderCopyError>;
    /** Source: the same, served only sealed to the destination machine's receiving key. */
    readonly copySecretsSealedTo: (
      input: FolderCopySecretsInput,
      sealTo: string,
    ) => Effect.Effect<FolderCopySourceStatus, FolderCopyError>;
    /** Source: the environment id of the machine this copy was offered to. */
    readonly copyDestination: (operationId: string) => Effect.Effect<string, FolderCopyError>;
    /** Destination: this copy's receiving key, for the machine that offered it. */
    readonly copySecretsKey: (input: {
      readonly operationId: string;
      readonly sourceEnvironmentId: string;
    }) => Effect.Effect<string, FolderCopyError>;
    /** Which secret files this machine sent to other machines: paths and times only. */
    readonly sentSecrets: (
      input: FolderCopySentSecretsInput,
    ) => Effect.Effect<FolderCopySentSecrets, FolderCopyError>;
    /** What this machine still needs (GitHub, origin access, tools) to run a project. */
    readonly readiness: (
      input: MachineReadinessInput,
    ) => Effect.Effect<MachineReadiness, FolderCopyError>;
    /** Serves one request on the source's folder transfer endpoint. */
    readonly serveFolderTransfer: (request: RawRequest) => Effect.Effect<RawResponse>;
    /** Destination: answers a source's `lanCheck` on the control channel (1390 T-17). */
    readonly copyLanCheck: (
      callerEnvironmentId: string,
      body: FolderCopyLanCheck,
    ) => Effect.Effect<FolderCopyLanCheckAnswer>;
    /** Destination: takes or refuses a source's `lanOffer` on the control channel. */
    readonly copyLanOffer: (
      callerEnvironmentId: string,
      body: { readonly operationId: string; readonly lan: FolderCopyLanOffer },
    ) => Effect.Effect<boolean>;
    /** Destination: yes or no to the local network for one copy, before any address is named. */
    readonly copyLanProbe: (
      callerEnvironmentId: string,
      body: FolderCopyLanProbe,
    ) => Effect.Effect<boolean>;
    /** Destination: the source ended a generation; this side's ends with it. */
    readonly copyLanRetire: (
      callerEnvironmentId: string,
      body: FolderCopyLanRetire,
    ) => Effect.Effect<void>;
    /** Gives the copy service its control line to other machines, once the fleet link exists. */
    readonly attachLanPeer: (peer: LanControlPeer) => Effect.Effect<void>;
  }
>()("specweave-studio/fleet/MachineHandoff") {}

const NO_FOLDER_DETAIL = "This project has no folder. Attach a folder first.";

const make = Effect.gen(function* () {
  const serverConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const projects = yield* ProjectService.ProjectService;
  const admission = yield* ProjectAdmission.ProjectAdmission;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const runtimeAccess = yield* ProjectRuntimeAccess.ProjectRuntimeAccess;
  const workspace = yield* ProjectWorkspaceService.ProjectWorkspaceService;
  const coordinator = yield* ProjectCoordinatorService.ProjectCoordinatorService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const deviceTrust = yield* ConnectDeviceTrust.ConnectDeviceTrust;
  const store = yield* MachineHandoffStore.MachineHandoffStore;
  const git = yield* HandoffGit.HandoffGit;
  const sql = yield* SqlClient.SqlClient;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const locks = yield* KeyedLock.make<string>();
  const linkedMemory = yield* Effect.serviceOption(LinkedMemorySync);
  const guarded = <A, E, R>(effect: Effect.Effect<A, E, R>, code: MachineHandoffError["code"]) =>
    effect.pipe(
      Effect.mapError((cause) =>
        isHandoffError(cause) ? cause : new MachineHandoffError({ code }),
      ),
    );
  const project = (id: ProjectId, allowFenced = false) =>
    Effect.gen(function* () {
      const found = yield* guarded(projects.getById(id), "not_found");
      if (Option.isNone(found)) return yield* new MachineHandoffError({ code: "not_found" });
      if (!allowFenced) yield* guarded(workspace.assertAdmission(id), "invalid");
      else if (found.value.workspaceSettings?.paused || found.value.workspaceSettings?.archived)
        return yield* new MachineHandoffError({ code: "invalid" });
      if ((found.value.workspaceSettings ?? DEFAULT_PROJECT_WORKSPACE_SETTINGS).kind !== "code")
        return yield* new MachineHandoffError({ code: "invalid" });
      return found.value;
    });
  /** A project with a folder: a folderless one cannot be copied or handed off yet (1647). */
  const folderProject = (id: ProjectId, allowFenced = false) =>
    project(id, allowFenced).pipe(
      Effect.flatMap((found) => {
        const workspaceRoot = found.workspaceRoot;
        return workspaceRoot === null
          ? Effect.fail(new MachineHandoffError({ code: "invalid", detail: NO_FOLDER_DETAIL }))
          : Effect.succeed({ ...found, workspaceRoot });
      }),
    );
  const idle = makeProjectIdleCheck(sql, fs, path);
  const unmergedWorkers = makeUnmergedWorkers(projections, git);
  const context = (
    id: ProjectId,
    selected: ThreadId,
    current: Project & { readonly workspaceRoot: string },
  ) =>
    guarded(
      Effect.gen(function* () {
        const source = yield* projections.getThreadShell(selected);
        if (!source || source.projectId !== id || source.deletedAt !== null)
          return yield* new MachineHandoffError({ code: "not_found" });
        const metadata = yield* workspace.readWorkspace({ projectId: id });
        const snapshot = yield* projections.getShellSnapshot();
        const coordinatorId =
          metadata.settings.coordinatorThreadId ?? ThreadId.make(`project-coordinator:${id}`);
        const candidates = [...snapshot.threads, ...snapshot.archivedThreads].filter(
          (t) => t.projectId === id && t.deletedAt === null,
        );
        // Retain the coordinator plus the selected worker. A coordinator handoff retains all its
        // workers while they fit; past that, its newest history and a summary of each worker.
        const whole = selected === coordinatorId;
        const chosen = candidates.filter(
          (t) => whole || t.id === selected || t.id === coordinatorId,
        );
        if (
          (!whole && chosen.length > 100) ||
          metadata.memory.totalBytes > MACHINE_HANDOFF_MEMORY_MAX_BYTES
        )
          return yield* new MachineHandoffError({ code: "too_large" });
        const notes = yield* Effect.forEach(metadata.memory.files, (file) =>
          workspace
            .readMemory({ projectId: id, name: file.name })
            .pipe(Effect.map((note) => ({ name: note.name, content: note.content }))),
        );
        const originEnvironmentId = yield* environment.getEnvironmentId;
        const where = { environmentId: originEnvironmentId, projectId: id, coordinatorId };
        // Name every thread still working, not only the first one found.
        const readAll = (list: ReadonlyArray<(typeof candidates)[number]>) =>
          Effect.gen(function* () {
            const loaded = yield* Effect.forEach(list, (thread) =>
              projections
                .getThreadRecords(thread.id, ["messages", "runs"], {
                  messageRoles: ["user", "assistant"],
                })
                .pipe(Effect.map((records) => ({ thread, records }))),
            );
            const working = loaded.filter(({ records }) => recordsBusy(records));
            if (working.length > 0)
              return yield* busyHandoffError(
                working.map(({ thread }) => ({
                  threadId: thread.id,
                  title: thread.title,
                  projectId: id,
                  projectTitle: current.title,
                  reason: "running" as const,
                })),
              );
            return loaded.map(({ thread, records }) =>
              contextThread({ ...where, thread, records }),
            );
          });
        const read = (thread: (typeof candidates)[number]) =>
          readAll([thread]).pipe(Effect.map((list) => list[0]!));
        // Earlier segments are retained on this host; a second handoff never drops them.
        const priorOperation = metadata.settings.coordinatorBinding?.operationId;
        const inherited = priorOperation ? yield* store.read(`context-${priorOperation}`) : null;
        const earlier = inherited && Schema.is(MachineHandoffBundle)(inherited) ? inherited : null;
        // The destination continues with the access the coordinator ran with here;
        // the project's saved mode stands in before the coordinator exists.
        const coordinatorThread = candidates.find((t) => t.id === coordinatorId);
        const carried = teamRulesOutgoingCarried(
          yield* teamRulesForFolder(coordinatorThread?.worktreePath ?? current.workspaceRoot),
          coordinatorThread?.origin?.carried,
          originEnvironmentId,
        );
        const sourceResolved = resolveProjectSettings(
          yield* serverSettings.getSettings,
          id,
          current,
        ).settings;
        // Lowered here too, so a destination too old to hold the ceiling still starts inside it.
        const runtimeMode = teamRulesClampToCarried(
          coordinatorThread?.runtimeMode ?? sourceResolved.defaultRuntimeMode,
          carried,
        );
        // A chat carries its own conversation, never what Scratch holds for every chat.
        const chats =
          Option.isSome(serverConfig) &&
          isScratchWorkspaceRoot(serverConfig.value.baseDir, current.workspaceRoot);
        const { goal, instructions } = chats ? { goal: "", instructions: "" } : metadata.settings;
        const base = {
          goal,
          instructions,
          runtimeMode,
          // The destination pins the project to the mode it ran in here.
          threadModelMode: sourceResolved.threadModelMode,
          ...(carried === undefined ? {} : { carried }),
          notes,
        };
        let threads: ReadonlyArray<ContextThread> = [];
        // An earlier summary keeps summarizing, so what stayed behind stays named.
        if (chosen.length <= 100 && !(whole && earlier?.context.retention)) {
          threads = yield* readAll(chosen);
          const result = fullContext(base, earlier, threads);
          if (contextWithinLimits(result) && isHandoffContext(result)) return result;
        }
        if (!whole) return yield* new MachineHandoffError({ code: "too_large" });
        const coordinator =
          threads.find((t) => t.threadId === coordinatorId) ??
          (yield* read(candidates.find((t) => t.id === coordinatorId) ?? source));
        const workers = candidates.filter((t) => t.id !== coordinatorId);
        const fitted = fitCoordinatorContext({
          base,
          coordinator,
          workers: workerSummaries(workers, originEnvironmentId),
          earlier,
        });
        if (!fitted) return yield* new MachineHandoffError({ code: "too_large" });
        return fitted;
      }),
      "storage_failed",
    );
  const loadSource = (operationId: string) =>
    Effect.gen(function* () {
      const value = yield* store.read(`source-${operationId}`);
      if (value === null) return null;
      return yield* decodeSourceRecord(value).pipe(
        Effect.mapError(() => new MachineHandoffError({ code: "storage_failed" })),
      );
    });
  // Folder copy: the source serves the folder, the destination pulls it. Both
  // halves keep their private records under the handoff store.
  const directEndpoints = yield* Effect.serviceOption(DirectEndpoints.DirectEndpoints);
  const secretStore = yield* Effect.serviceOption(ServerSecretStore.ServerSecretStore);
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
  /** Returns a coordinator fenced for `operationId` to active; a no-op once the destination took over. */
  const releaseCoordinator = (projectId: ProjectId, operationId: string, reason: string) =>
    admission.withLock(
      projectId,
      Effect.gen(function* () {
        const found = yield* guarded(projects.getById(projectId), "storage_failed");
        if (Option.isNone(found)) return false;
        const settings = found.value.workspaceSettings;
        const binding = settings?.coordinatorBinding;
        if (
          !settings?.logicalProject ||
          binding?.state !== "transferring" ||
          binding.operationId !== operationId
        )
          return false;
        yield* guarded(
          projects.update({
            projectId,
            commandId: CommandId.make(`logical-project-release:${operationId}`),
            ownership: {
              mode: "handoff",
              expectedRevision: settings.revision ?? 0,
              logicalProject: settings.logicalProject,
              coordinatorBinding: {
                ...binding,
                state: "active",
                releaseReason: reason.slice(0, 500) || "The copy did not finish.",
              },
              releasedHandoffOperationId: operationId,
            },
          }),
          "storage_failed",
        );
        return true;
      }),
    );
  const registerCopy = makeCopyRegistration(projects);
  // The local-network path of a copy: off unless this machine's setting and the review gate are on.
  const lanLink = newLanLink();
  const lan = lanHooks(lanLink);
  lanLink.environmentId = yield* environment.getEnvironmentId;
  const readLanSetting = serverSettings.getSettings.pipe(
    Effect.map((settings) => {
      lanLink.enabled = lanSettingInEffect(settings);
    }),
    Effect.ignore,
  );
  yield* readLanSetting;
  yield* serverSettings.streamChanges.pipe(
    Stream.runForEach(() => readLanSetting),
    Effect.forkScoped,
  );
  // One decision for a copy's every read, on Connect and on the local network.
  const transferAuthority: TransferAuthority = (record) =>
    runPromise(
      Effect.gen(function* () {
        if (teamRulesMachineLinkRefusal(yield* currentTeamRules) !== null)
          return { status: 403, code: "team_rules" } as const;
        // A copy a device offered stops when that device is removed (1327).
        if (yield* bindingRefused(deviceTrust, record?.device))
          return { status: 401, code: "unauthorized" } as const;
        return null;
      }),
    );
  const sources = new SourceTransfers(store.root, {
    lan: lan.source,
    authority: transferAuthority,
    release: (record, reason) =>
      runPromise(
        releaseCoordinator(ProjectId.make(record.projectId), record.operationId, reason),
      ).then(() => undefined),
  });
  const copies = new DestinationCopies(store.root, {
    lan: lan.destination,
    register: (record) => runPromise(registerCopy(record)),
  });
  yield* Effect.addFinalizer(() => Effect.promise(() => copies.close()));
  // A normal update waits while either half works (folderWork).
  yield* registerHandoff({ sources, destinations: copies, sql });
  yield* Effect.addFinalizer(() =>
    Effect.promise(() => sources.close()).pipe(
      Effect.flatMap((pending) =>
        pending.length === 0
          ? Effect.void
          : Effect.logWarning("machine-handoff.folder-source.close-bound-exceeded", {
              operations: pending,
            }),
      ),
    ),
  );
  // Interrupted copies continue (or replay their Apply journal) once the service is up.
  yield* Effect.promise(() => copies.resume().catch(() => undefined)).pipe(Effect.forkScoped);
  // Offers whose grant expired unreleased would keep their captured files forever.
  yield* Effect.promise(() => sources.sweepExpired()).pipe(
    Effect.repeat(Schedule.spaced("1 hour")),
    Effect.forkScoped,
  );
  // Both addresses of this machine; destinations pull over SpecWithCode Connect first, the tailnet as fallback.
  const sourceAddressesNow = Effect.gen(function* () {
    const endpoints = Option.isSome(directEndpoints) ? yield* directEndpoints.value.resolve() : [];
    const connectOrigin = Option.isSome(secretStore)
      ? yield* readConnectOrigin.pipe(
          Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore.value),
          Effect.provideService(ServerEnvironment.ServerEnvironment, environment),
        )
      : null;
    const addresses = sourceAddresses({ endpoints, connectOrigin });
    return addresses ?? (yield* new FolderCopyError({ code: "no_private_url" }));
  });
  const destinationStatus = (record: FolderDestinationRecord) =>
    attempt(() => copies.readPlan(record.operationId)).pipe(
      Effect.map((plan) => copyStatus(record, plan)),
    );
  const requireCopy = (operationId: string) =>
    attempt(() => copies.read(operationId)).pipe(
      Effect.flatMap((record) =>
        record === null
          ? Effect.fail(new FolderCopyError({ code: "not_found" }))
          : Effect.succeed(record),
      ),
    );
  /**
   * This machine as the person named it (AC-10), else its host label. The
   * destination names imported branches `swc/from-<machine>/…` and kept-both
   * files `<name>.from-<machine>` after it, so two machines that share a host
   * name (or a long one, "Anton's MacBook M4MAX") still read as "M4".
   */
  const ownMachineName = (environmentId: string) =>
    Effect.gen(function* () {
      const settings = yield* serverSettings.getSettings.pipe(Effect.option);
      const nickname = Option.isSome(settings)
        ? normalizeMachineNickname(settings.value.machineNicknames[environmentId]?.name ?? "")
        : "";
      return nickname !== "" ? nickname : (yield* environment.getDescriptor).label;
    });
  const copyScopes: MachineHandoff["Service"]["copyScopes"] = (input) =>
    folderProject(input.projectId).pipe(
      Effect.mapError(asCopyError),
      Effect.flatMap((current) => attempt(() => discoverCopyScopes(current.workspaceRoot))),
    );
  const copyLeftBehind: MachineHandoff["Service"]["copyLeftBehind"] = (input) =>
    folderProject(input.projectId).pipe(
      Effect.mapError(asCopyError),
      Effect.flatMap((current) =>
        attempt(async () => ({
          repositories: await leftBehindOf(await projectRepositories(current)),
        })),
      ),
    );
  /** A folder leaves or arrives only where the rules let machines work together. */
  const refuseCopyByTeamRules = Effect.gen(function* () {
    if (teamRulesMachineLinkRefusal(yield* currentTeamRules) !== null) {
      return yield* new FolderCopyError({ code: "refused" });
    }
  });
  const copyOffer: MachineHandoff["Service"]["copyOffer"] = (input) =>
    admission.withLock(
      input.projectId,
      Effect.gen(function* () {
        yield* refuseCopyByTeamRules;
        const current = yield* folderProject(input.projectId).pipe(Effect.mapError(asCopyError));
        const scope = yield* attempt(() => resolveCopyScope(current.workspaceRoot, input.copyRoot));
        const sourceEnvironmentId = yield* environment.getEnvironmentId;
        if (input.destinationEnvironmentId === sourceEnvironmentId)
          return yield* new FolderCopyError({ code: "invalid" });
        const warnings = yield* idle(input.projectId, scope.copyRoot).pipe(
          Effect.as([] as ReadonlyArray<string>),
          Effect.catch((cause) =>
            cause.code === "busy"
              ? Effect.succeed(busyCopyWarnings(cause))
              : Effect.fail(asCopyError(cause)),
          ),
        );
        // A device's offer carries its approval on the record (1327): a device
        // this machine does not approve gets nothing to hand out.
        const device = yield* requestDeviceBinding(deviceTrust);
        if (device === null) return yield* new FolderCopyError({ code: "refused" });
        const { sourceUrl, sourceConnectUrl } = yield* sourceAddressesNow;
        const sourceMachine = yield* ownMachineName(sourceEnvironmentId);
        const offered = yield* attempt(() =>
          sources.offer({
            operationId: input.operationId,
            projectId: input.projectId,
            folder: scope.copyRoot,
            projectRelativePath: scope.projectRelativePath,
            mode: input.mode,
            warnings,
            destinationEnvironmentId: input.destinationEnvironmentId,
            secretPatterns: current.workspaceSettings?.secretFiles,
            ...(input.lanPurpose === undefined ? {} : { lanPurpose: input.lanPurpose }),
            ...(device === undefined ? {} : { device }),
          }),
        );
        return offerResult({
          ...offered,
          sourceEnvironmentId,
          sourceUrl,
          sourceConnectUrl,
          sourceMachine,
          title: current.workspaceSettings?.logicalProject?.title ?? current.title,
        });
      }),
    );
  const copySourceStatus: MachineHandoff["Service"]["copySourceStatus"] = (input) =>
    attempt(() =>
      input.refresh ? sources.checkScan(input.operationId) : sources.read(input.operationId),
    ).pipe(
      Effect.flatMap((record) =>
        record === null
          ? Effect.fail(new FolderCopyError({ code: "not_found" }))
          : Effect.succeed(sourceStatus(record)),
      ),
    );
  const copySourceCancel: MachineHandoff["Service"]["copySourceCancel"] = (input) =>
    attempt(() => sources.cancel(input.operationId, input.reason)).pipe(Effect.map(sourceStatus));
  const copyRelease: MachineHandoff["Service"]["copyRelease"] = (input) =>
    Effect.gen(function* () {
      const record = yield* attempt(() => sources.read(input.operationId));
      if (record && record.projectId !== input.projectId)
        return yield* new FolderCopyError({ code: "invalid" });
      if (record?.state === "committed")
        return yield* locks.withLock(
          `source:${input.operationId}`,
          admission.withLock(
            input.projectId,
            Effect.gen(function* () {
              const current = yield* project(input.projectId, true).pipe(
                Effect.mapError(asCopyError),
              );
              const prepared = yield* loadSource(input.operationId).pipe(
                Effect.mapError(asCopyError),
              );
              return yield* abandonCopiedContext(
                sources,
                input,
                prepared,
                current.workspaceSettings?.coordinatorBinding,
              );
            }),
          ),
        );
      const found = yield* projects
        .getById(input.projectId)
        .pipe(Effect.orElseSucceed(Option.none));
      const binding = Option.isSome(found)
        ? found.value.workspaceSettings?.coordinatorBinding
        : undefined;
      const fenced = binding?.state === "transferring" && binding.operationId === input.operationId;
      // Cancelling a moving copy releases the coordinator through the source hook.
      if (record) yield* attempt(() => sources.cancel(input.operationId, input.reason));
      yield* releaseCoordinator(input.projectId, input.operationId, input.reason).pipe(
        Effect.mapError(asCopyError),
      );
      return { projectId: input.projectId, released: fenced };
    });
  const copyStart: MachineHandoff["Service"]["copyStart"] = (input) =>
    Effect.gen(function* () {
      yield* refuseCopyByTeamRules;
      if (input.sourceEnvironmentId === (yield* environment.getEnvironmentId))
        return yield* new FolderCopyError({ code: "invalid" });
      if (input.mode === "copy-and-move" && input.projectId === undefined)
        return yield* new FolderCopyError({ code: "invalid" });
      const record = yield* attempt(() =>
        copies.start({
          operationId: input.operationId,
          sourceUrl: input.sourceUrl,
          ...(input.sourceConnectUrl !== undefined
            ? { sourceConnectUrl: input.sourceConnectUrl }
            : {}),
          token: input.token,
          sourceEnvironmentId: input.sourceEnvironmentId,
          sourceProjectId: input.sourceProjectId,
          sourceMachine: input.sourceMachine,
          mode: input.mode,
          targetFolder: input.targetFolder,
          title: input.title,
          ...(input.copyRoot !== undefined ? { copyRoot: input.copyRoot } : {}),
          ...(input.projectRelativePath !== undefined
            ? { projectRelativePath: input.projectRelativePath }
            : {}),
          ...(input.selection ? { selection: input.selection } : {}),
          ...(input.purpose ? { purpose: input.purpose } : {}),
          ...(input.mode === "copy-and-move" && input.projectId
            ? { projectId: input.projectId }
            : {}),
        }),
      );
      return yield* destinationStatus(record);
    });
  const copyStatusRpc: MachineHandoff["Service"]["copyStatus"] = (input) =>
    requireCopy(input.operationId).pipe(Effect.flatMap(destinationStatus));
  const copyDecide: MachineHandoff["Service"]["copyDecide"] = (input) =>
    attempt(() =>
      copies.decide(input.operationId, {
        ...(input.decisions ? { decisions: input.decisions } : {}),
        ...(input.clone ? { clone: input.clone } : {}),
        ...(input.skip ? { skip: input.skip } : {}),
        ...(input.mirror !== undefined ? { mirror: input.mirror } : {}),
      }),
    ).pipe(Effect.flatMap(destinationStatus));
  const copyApprove: MachineHandoff["Service"]["copyApprove"] = (input) =>
    attempt(() =>
      copies.approve(input.operationId, {
        withoutSecrets: input.withoutSecrets === true,
        ...(input.expectedSecrets ? { expectedSecrets: input.expectedSecrets } : {}),
        ...(input.previewRevision ? { previewRevision: input.previewRevision } : {}),
      }),
    ).pipe(Effect.flatMap(destinationStatus));
  const copyRetry: MachineHandoff["Service"]["copyRetry"] = (input) =>
    attempt(() => copies.retry(input.operationId)).pipe(Effect.flatMap(destinationStatus));
  const copyCancel: MachineHandoff["Service"]["copyCancel"] = (input) =>
    attempt(() => copies.cancel(input.operationId, input.reason)).pipe(
      Effect.flatMap(destinationStatus),
    );
  const copyUndo: MachineHandoff["Service"]["copyUndo"] = (input) =>
    Effect.gen(function* () {
      if (input.preview) {
        const preview = yield* attempt(() => copies.undoPreview(input.operationId));
        const record = yield* requireCopy(input.operationId);
        return undoResult(yield* destinationStatus(record), preview, null);
      }
      const undone = yield* attempt(() => copies.undo(input.operationId, input.force));
      return undoResult(yield* destinationStatus(undone.record), undone.preview, undone.result);
    });
  const copySecrets: MachineHandoff["Service"]["copySecrets"] = (input) =>
    attempt(() =>
      sources.approveSecrets({
        operationId: input.operationId,
        paths: input.paths,
        destinationLabel: input.destinationLabel,
      }),
    ).pipe(Effect.map(sourceStatus));
  const copySecretsSealedTo: MachineHandoff["Service"]["copySecretsSealedTo"] = (input, sealTo) =>
    attempt(() =>
      sources.approveSecrets({
        operationId: input.operationId,
        paths: input.paths,
        destinationLabel: input.destinationLabel,
        sealTo,
      }),
    ).pipe(Effect.map(sourceStatus));
  const copyDestination: MachineHandoff["Service"]["copyDestination"] = (operationId) =>
    attempt(() => sources.read(operationId)).pipe(
      Effect.flatMap((record) =>
        record === null
          ? Effect.fail(new FolderCopyError({ code: "not_found" }))
          : Effect.succeed(record.destinationEnvironmentId),
      ),
    );
  const copySecretsKey: MachineHandoff["Service"]["copySecretsKey"] = (input) =>
    attempt(() => copies.secretsKey(input.operationId, input.sourceEnvironmentId));
  const sentSecrets: MachineHandoff["Service"]["sentSecrets"] = (input) =>
    attempt(() => sources.sentSecrets.list(input.destinationEnvironmentId)).pipe(
      Effect.map((entries) => sentSecretsResult(entries)),
    );
  const readiness: MachineHandoff["Service"]["readiness"] = (input) =>
    Effect.gen(function* () {
      const found =
        input.projectId === undefined
          ? Option.none()
          : yield* projects.getById(input.projectId).pipe(Effect.orElseSucceed(Option.none));
      if (input.projectId !== undefined && Option.isNone(found))
        return yield* new FolderCopyError({ code: "not_found" });
      const current = Option.getOrUndefined(found);
      return yield* attempt(() =>
        checkMachineReadiness({
          folder: current?.workspaceRoot ?? null,
          scripts: (current?.scripts ?? []).map((script) => ({
            name: script.name,
            command: script.command,
          })),
        }),
      );
    });
  const serveFolderTransfer: MachineHandoff["Service"]["serveFolderTransfer"] = (request) =>
    Effect.flatMap(environment.getEnvironmentId, (environmentId) =>
      Effect.promise(() => serveWithAuthority(transferAuthority, sources, environmentId, request)),
    );
  const folderCopyManifest = makeFolderCopyManifest(sources, idle);
  const folderCopyDecision = makeFolderCopyDriftDecision(sources);
  const copyContextAvailable = makeFolderCopyContextCheck(sources);
  const appliedCopy = makeAppliedFolderCopyCheck(copies, fs, path, idle);
  /** A move crosses machines, so it stops where the rules stop that. */
  const refuseMoveByTeamRules = Effect.gen(function* () {
    const refused = teamRulesMachineLinkRefusal(yield* currentTeamRules);
    if (refused !== null) {
      return yield* new MachineHandoffError({ code: "invalid", teamRulesMessage: refused.message });
    }
  });
  const prepare: MachineHandoff["Service"]["prepare"] = (input) =>
    locks.withLock(
      `source:${input.operationId}`,
      admission.withLock(
        input.projectId,
        Effect.gen(function* () {
          yield* refuseMoveByTeamRules;
          const current = yield* folderProject(input.projectId, true);
          const sourceEnvironmentId = yield* environment.getEnvironmentId;
          const selected =
            input.sourceThreadId ??
            current.workspaceSettings?.coordinatorThreadId ??
            ThreadId.make(`project-coordinator:${input.projectId}`);
          let saved = yield* loadSource(input.operationId);
          if (
            saved &&
            (saved.bundle.sourceProjectId !== input.projectId ||
              saved.bundle.sourceThreadId !== selected ||
              (input.destination &&
                (input.destination.environmentId !== saved.bundle.destination?.environmentId ||
                  input.destination.projectId !== saved.bundle.destination.projectId ||
                  input.destination.executionMode !== saved.bundle.destination.executionMode ||
                  input.destination.transport !== saved.bundle.destination.transport ||
                  (input.destination.coordinatorThreadId &&
                    input.destination.coordinatorThreadId !==
                      saved.bundle.destination.coordinatorThreadId))))
          )
            return yield* new MachineHandoffError({ code: "conflict" });
          if (
            !saved &&
            selected !==
              (current.workspaceSettings?.coordinatorThreadId ??
                ThreadId.make(`project-coordinator:${input.projectId}`))
          )
            return yield* new MachineHandoffError({ code: "invalid" });
          const destination = saved?.bundle.destination ?? input.destination;
          if (!saved && (!destination || destination.environmentId === sourceEnvironmentId))
            return yield* new MachineHandoffError({ code: "invalid" });
          // A folder copy carries the files itself; Git only names the repositories and heads.
          const folderCopy = destination?.transport === "folder-copy";
          const gitSync = destination?.transport === "git-sync";
          if ((folderCopy || gitSync) && destination.executionMode !== "project-folder")
            return yield* new MachineHandoffError({ code: "invalid" });
          if (
            input.publish &&
            (!saved ||
              (input.expectedDigest !== saved.bundle.digest &&
                input.expectedDigest !== saved.previewDigest))
          )
            return yield* new MachineHandoffError({ code: "conflict" });
          const binding = current.workspaceSettings?.coordinatorBinding;
          if (
            projectCoordinatorIsFenced(current.workspaceSettings) &&
            binding?.operationId !== input.operationId
          )
            return yield* new MachineHandoffError({ code: "conflict" });
          if (input.acknowledgment) {
            const ack = input.acknowledgment;
            const successor = saved?.bundle.coordinatorBinding?.successor;
            if (
              !input.publish ||
              saved?.publication !== "published" ||
              !successor ||
              ack.operationId !== input.operationId ||
              ack.digest !== saved.bundle.digest ||
              ack.environmentId !== successor.environmentId ||
              ack.projectId !== successor.projectId ||
              ack.coordinatorThreadId !== successor.coordinatorThreadId ||
              !saved.bundle.logicalProject ||
              !binding ||
              binding.operationId !== input.operationId ||
              binding.epoch !== saved.bundle.coordinatorBinding?.epoch ||
              binding.state === "active"
            )
              return yield* new MachineHandoffError({ code: "conflict" });
            if (binding.state !== "transferred")
              yield* guarded(
                projects.update({
                  projectId: input.projectId,
                  commandId: CommandId.make(`logical-project-ack:${input.operationId}`),
                  ownership: {
                    mode: "handoff",
                    expectedRevision: current.workspaceSettings?.revision ?? 0,
                    logicalProject: saved.bundle.logicalProject,
                    coordinatorBinding: { ...binding, state: "transferred" },
                  },
                }),
                "storage_failed",
              );
            return saved;
          }
          if (folderCopy && saved) yield* copyContextAvailable(input.operationId);
          if (saved?.publication === "published" || (saved && !input.publish)) return saved;
          yield* idle(input.projectId, current.workspaceRoot);
          const copied = folderCopy
            ? yield* folderCopyManifest(
                input.operationId,
                input.projectId,
                destination.environmentId,
                current.workspaceRoot,
                {
                  publish: input.publish,
                  ...(input.acceptedSourceChanges
                    ? { acceptedSourceChanges: input.acceptedSourceChanges }
                    : {}),
                },
              )
            : undefined;
          const manifest =
            copied?.manifest ??
            (yield* gitGuarded(
              git.inspect({
                operationId: input.operationId,
                workspaceRoot: current.workspaceRoot,
                allowChanges: gitSync,
              }),
            ));
          const resumed = binding?.state === "transferring" && saved ? saved : null;
          const read = resumed
            ? resumed.bundle.context
            : yield* context(input.projectId, selected, current);
          // A summarized Git handoff leaves its workers here: it names whose code the commits lack.
          const unmerged =
            !folderCopy && !resumed && read.retention
              ? yield* guarded(
                  unmergedWorkers({
                    projectId: input.projectId,
                    coordinatorId: selected,
                    workspaceRoot: current.workspaceRoot,
                    manifest,
                  }),
                  "worker_checkpoint",
                )
              : null;
          const unversioned = unmerged
            ? withUnmergedWorkers(read, unmerged, sourceEnvironmentId)
            : read;
          const retained = resumed
            ? unversioned
            : yield* carryNoteVersions(linkedMemory, input, unversioned);
          const worktreePaths = [
            ...new Set(
              retained.threads.flatMap((thread) =>
                (thread.environmentId === undefined ||
                  thread.environmentId === sourceEnvironmentId) &&
                thread.worktreePath
                  ? [thread.worktreePath]
                  : [],
              ),
            ),
          ];
          for (const worktreePath of worktreePaths) yield* idle(input.projectId, worktreePath);
          if (!folderCopy && !gitSync)
            yield* guarded(
              git.verifyWorkerCheckpoints({
                workspaceRoot: current.workspaceRoot,
                manifest,
                workers: retained.threads
                  .filter(
                    (t) => t.environmentId === undefined || t.environmentId === sourceEnvironmentId,
                  )
                  .map(({ worktreePath, branch }) => ({ worktreePath, branch })),
              }),
              "worker_checkpoint",
            );
          if (
            saved &&
            (canonical(manifest) !== canonical(saved.bundle.manifest) ||
              canonical(comparableContext(retained, saved.bundle.context)) !==
                canonical(saved.bundle.context) ||
              (unmerged && newUnmergedWorkers(saved, unmerged)))
          )
            return yield* new MachineHandoffError({ code: "source_changed" });
          if (!saved) {
            saved = {
              ...(unmerged ? { reviewedUnmerged: unmerged.map((t) => t.id) } : {}),
              ...(yield* newSourceRecord({
                current,
                sourceEnvironmentId,
                projectId: input.projectId,
                operationId: input.operationId,
                selected,
                destination: destination!,
                binding,
                manifest,
                retained,
              })),
            };
            yield* store.write(`source-${input.operationId}`, saved);
          }
          if (!input.publish) return saved;
          if (
            !saved.bundle.logicalProject ||
            !saved.bundle.coordinatorBinding ||
            !saved.bundle.destination
          )
            return yield* new MachineHandoffError({ code: "invalid" });
          // A summary reaches only a destination that reads it; an older client never confirmed one.
          if (saved.bundle.context.retention && input.contextRetention !== 1 && !resumed)
            return yield* new MachineHandoffError({ code: "too_large" });
          const releasedBinding: ProjectCoordinatorBinding = {
            ...saved.bundle.coordinatorBinding,
            state: "transferring",
          };
          // Persist the fence before Git or destination execution; all admission paths share this lock.
          if (binding?.state !== "transferring")
            yield* guarded(
              projects.update({
                projectId: input.projectId,
                commandId: CommandId.make(`logical-project-fence:${input.operationId}`),
                ownership: {
                  mode: "handoff",
                  expectedRevision: current.workspaceSettings?.revision ?? 0,
                  logicalProject: saved.bundle.logicalProject,
                  coordinatorBinding: releasedBinding,
                },
              }),
              "storage_failed",
            );
          // Only a move that went ahead records what it left on the source.
          if (copied?.decision !== undefined)
            yield* folderCopyDecision(input.operationId, copied.decision);
          if (saved.bundle.destination.transport === undefined)
            yield* gitGuarded(
              git.publish({
                publish: true,
                workspaceRoot: current.workspaceRoot,
                manifest: saved.bundle.manifest,
              }),
            );
          // A Git sync move publishes its commits so the destination's copy can fetch exactly
          // them (1326). Without push access the move still goes on: the destination finds no
          // published ref and says its copy was not updated.
          if (saved.bundle.destination.transport === "git-sync")
            yield* git
              .publish({
                publish: true,
                allowChanges: true,
                workspaceRoot: current.workspaceRoot,
                manifest: saved.bundle.manifest,
              })
              .pipe(
                Effect.catchTag("HandoffGitError", (error) =>
                  Effect.logWarning("Git sync move did not publish its commits", error.reason),
                ),
              );
          const { digest: _oldDigest, ...value } = {
            ...saved.bundle,
            coordinatorBinding: releasedBinding,
          };
          const published = {
            ...saved,
            publication: "published" as const,
            previewDigest: saved.previewDigest ?? saved.bundle.digest,
            bundle: { ...value, digest: machineHandoffDigest(value) },
          };
          yield* store.write(`source-${input.operationId}`, published);
          return published;
        }),
      ),
    );
  const retainedBundle = (operationId: string, metadata: MachineHandoffPreviewMetadata) =>
    Effect.gen(function* () {
      const retained = yield* store.read(`context-${operationId}`);
      const bundle = yield* decodeBundle(retained).pipe(
        Effect.mapError(() => new MachineHandoffError({ code: "conflict" })),
      );
      // Decode must not hide extra stored text that the coordinator would read.
      if (canonical(retained) !== canonical(bundle))
        return yield* new MachineHandoffError({ code: "conflict" });
      yield* Effect.try({
        try: () => checkBundle(bundle),
        catch: () => new MachineHandoffError({ code: "conflict" }),
      });
      if (canonical(previewMetadata(bundle)) !== canonical(metadata))
        return yield* new MachineHandoffError({ code: "conflict" });
      return bundle;
    });
  // The fence is written under this same lock, so no write lands after the bundle was read.
  const guardMemoryWrite: MachineHandoff["Service"]["guardMemoryWrite"] = (projectId, write) =>
    admission.withLock(
      projectId,
      Effect.gen(function* () {
        const refuse = (code: "moving" | "operation_failed") =>
          new ProjectWorkspaceError({ projectId, code });
        const found = yield* Effect.mapError(projects.getById(projectId), () =>
          refuse("operation_failed"),
        );
        const binding = Option.getOrUndefined(found)?.workspaceSettings?.coordinatorBinding;
        if (binding?.state === "transferring") return yield* refuse("moving");
        return yield* write;
      }),
    );
  const withFolderLocks = makeExistingCopyLocks({ admission, projects, git, sql, fs, path });
  /** The manifest of a Git move into an existing copy, read before the input is validated. */
  const gitSyncManifest = (input: Parameters<MachineHandoff["Service"]["receive"]>[0]) => {
    const sent: Partial<MachineHandoffPreviewMetadata> | undefined =
      input.mode === "start" ? input.bundle : input;
    return sent?.destination?.transport === "git-sync" &&
      sent.manifest !== undefined &&
      validManifest(sent.manifest)
      ? sent.manifest
      : null;
  };
  const receive: MachineHandoff["Service"]["receive"] = (
    input,
    receivedBy = Effect.succeed(UNKNOWN_ANSWER_PROVENANCE),
  ) =>
    locks.withLock(
      `destination:${input.operationId}`,
      withFolderLocks(
        input.projectId,
        gitSyncManifest(input),
        Effect.gen(function* () {
          yield* refuseMoveByTeamRules;
          const metadata = yield* Effect.try({
            try: () => {
              if (input.mode === "start") checkBundle(input.bundle);
              const value = previewMetadata(input.mode === "start" ? input.bundle : input);
              if (!isPreviewMetadata(value) || !validManifest(value.manifest))
                throw new MachineHandoffError({ code: "invalid" });
              if (Buffer.byteLength(stringifyJson(value)) > MACHINE_HANDOFF_MAX_BYTES)
                throw new MachineHandoffError({ code: "too_large" });
              return value;
            },
            catch: (error) =>
              isHandoffError(error) ? error : new MachineHandoffError({ code: "invalid" }),
          });
          if (
            input.operationId !== metadata.manifest.operationId ||
            metadata.sourceEnvironmentId === (yield* environment.getEnvironmentId)
          )
            return yield* new MachineHandoffError({ code: "invalid" });
          const current = yield* folderProject(input.projectId, true);
          const value = yield* store.read(`destination-${input.operationId}`);
          const saved =
            value === null
              ? null
              : yield* decodeDestinationRecord(value).pipe(
                  Effect.mapError(() => new MachineHandoffError({ code: "storage_failed" })),
                );
          if (
            saved &&
            (saved.digest !== metadata.digest ||
              saved.destinationProjectId !== input.projectId ||
              (saved.metadata && canonical(saved.metadata) !== canonical(metadata)))
          )
            return yield* new MachineHandoffError({ code: "conflict" });
          if (saved?.receipt) {
            // Older records predate metadata-only previews. Prove their exact retained
            // bundle locally; never request the source conversation as a fallback.
            if (!saved.metadata) yield* retainedBundle(input.operationId, metadata);
            return { ...saved.receipt, replayed: true };
          }
          const targetEnvironmentId = yield* environment.getEnvironmentId;
          const successor = metadata.coordinatorBinding?.successor;
          const useProjectFolder = metadata.destination?.executionMode === "project-folder";
          const executionProjectId = useProjectFolder
            ? input.projectId
            : ProjectId.make(`machine-handoff:${input.operationId}`);
          const executionThreadId = useProjectFolder
            ? (current.workspaceSettings?.coordinatorThreadId ??
              ThreadId.make(`project-coordinator:${input.projectId}`))
            : ThreadId.make(`project-coordinator:${executionProjectId}`);
          if (
            !metadata.logicalProject ||
            !metadata.coordinatorBinding ||
            !metadata.destination ||
            metadata.destination.environmentId !== targetEnvironmentId ||
            metadata.destination.projectId !== input.projectId ||
            successor?.environmentId !== targetEnvironmentId ||
            successor.projectId !== executionProjectId ||
            successor.coordinatorThreadId !== executionThreadId ||
            metadata.coordinatorBinding.operationId !== input.operationId ||
            (input.mode === "start" && metadata.coordinatorBinding.state !== "transferring") ||
            !metadata.logicalProject.members.some(
              (m) =>
                m.environmentId === metadata.sourceEnvironmentId &&
                m.projectId === metadata.sourceProjectId &&
                m.coordinatorThreadId === metadata.sourceThreadId,
            ) ||
            !metadata.logicalProject.members.some(
              (m) =>
                m.environmentId === successor.environmentId &&
                m.projectId === successor.projectId &&
                m.coordinatorThreadId === successor.coordinatorThreadId,
            )
          )
            return yield* new MachineHandoffError({ code: "invalid" });
          const targetMember = {
            environmentId: targetEnvironmentId,
            projectId: input.projectId,
            coordinatorThreadId:
              current.workspaceSettings?.coordinatorThreadId ??
              ThreadId.make(`project-coordinator:${input.projectId}`),
          };
          const targetIdentity = current.workspaceSettings?.logicalProject;
          const targetBinding = current.workspaceSettings?.coordinatorBinding;
          const sameIdentity = targetIdentity?.id === metadata.logicalProject.id;
          const joining = !sameIdentity;
          if (
            (metadata.destination.coordinatorThreadId ?? targetMember.coordinatorThreadId) !==
              targetMember.coordinatorThreadId ||
            !metadata.logicalProject.members.some(
              (member) =>
                member.environmentId === targetEnvironmentId &&
                member.projectId === input.projectId &&
                member.coordinatorThreadId === targetMember.coordinatorThreadId,
            ) ||
            (joining &&
              (metadata.destination.joinExistingProject !== true ||
                metadata.destination.logicalProjectId !== targetIdentity?.id ||
                (targetIdentity?.members ?? []).some(
                  (member) =>
                    member.environmentId !== targetEnvironmentId ||
                    member.projectId !== input.projectId,
                ) ||
                (targetBinding && targetBinding.state !== "active"))) ||
            // Work that lands beside this project leaves its coordinator running (1390 AC-35);
            // only a handoff into the project's own folder replaces an active binding.
            (!joining &&
              useProjectFolder &&
              targetBinding?.state === "active" &&
              !(saved && targetBinding.operationId === input.operationId))
          )
            return yield* new MachineHandoffError({ code: "conflict" });
          const incomingBinding: ProjectCoordinatorBinding = {
            epoch: metadata.coordinatorBinding.epoch + 1,
            state: "active",
            operationId: input.operationId,
            predecessor: {
              environmentId: metadata.sourceEnvironmentId,
              projectId: metadata.sourceProjectId,
              coordinatorThreadId: metadata.sourceThreadId,
            },
          };
          // Accepted messages survive a lost receipt and may already have changed the worktree.
          // Prove the exact retained launch before any idle, Git or materialization checks.
          if (saved?.configured && saved.launch) {
            const launch = saved.launch;
            const expectedProjectId = executionProjectId;
            const expectedCommandId = `coordinator-send:${expectedProjectId}:machine-handoff-start:${input.operationId}`;
            if (
              launch.projectId !== expectedProjectId ||
              launch.threadId !== executionThreadId ||
              launch.commandId !== expectedCommandId ||
              launch.messageId !== expectedCommandId ||
              launch.contextPath !== path.join(store.root, `context-${input.operationId}`) ||
              ![
                launchPrompt(
                  input.operationId,
                  launch.contextPath,
                  launch.workspacePath,
                  metadata.manifest.copyScope !== undefined,
                  metadata.destination?.transport === "git-sync",
                ),
                previousApprovalLaunchPrompt(
                  input.operationId,
                  launch.contextPath,
                  launch.workspacePath,
                ),
                legacyLaunchPrompt(input.operationId, launch.contextPath, launch.workspacePath),
              ].includes(launch.prompt)
            )
              return yield* new MachineHandoffError({ code: "conflict" });
            const events = yield* guarded(
              eventSink.readByCommandId({ commandId: launch.commandId }).pipe(Stream.runCollect),
              "storage_failed",
            );
            if (events.length > 0) {
              const accepted = events.some(
                ({ commandId, event }) =>
                  commandId === launch.commandId &&
                  event.type === "message.updated" &&
                  event.threadId === launch.threadId &&
                  event.payload.id === launch.messageId &&
                  event.payload.threadId === launch.threadId &&
                  event.payload.text === launch.prompt &&
                  event.payload.role === "user" &&
                  event.payload.createdBy === "user" &&
                  event.payload.senderThreadId === undefined &&
                  event.payload.attachments.length === 0,
              );
              const isolated = yield* guarded(projects.getById(launch.projectId), "storage_failed");
              const retained = yield* retainedBundle(input.operationId, metadata);
              if (
                !accepted ||
                Option.isNone(isolated) ||
                isolated.value.workspaceRoot !== launch.workspacePath ||
                (isolated.value.workspaceSettings?.coordinatorThreadId != null &&
                  isolated.value.workspaceSettings.coordinatorThreadId !== launch.threadId) ||
                (input.mode === "start" && canonical(retained) !== canonical(input.bundle))
              )
                return yield* new MachineHandoffError({ code: "conflict" });
              const receipt: MachineHandoffReceiveResult = {
                operationId: input.operationId,
                phase: "started",
                ...(useProjectFolder ? { executionMode: "project-folder" as const } : {}),
                environmentId: targetEnvironmentId,
                logicalProject: metadata.logicalProject,
                coordinatorBinding: incomingBinding,
                projectId: launch.projectId,
                coordinatorThreadId: launch.threadId,
                workspacePath: launch.workspacePath,
                contextPath: launch.contextPath,
                replayed: true,
                ...(launch.verifiedNotes === undefined
                  ? {}
                  : { verifiedNotes: launch.verifiedNotes }),
                ...(launch.updateSkipped === undefined
                  ? {}
                  : { updateSkipped: launch.updateSkipped }),
              };
              yield* store.write(`destination-${input.operationId}`, {
                ...saved,
                metadata,
                receipt,
              });
              return receipt;
            }
            if (
              launch.prompt !==
              launchPrompt(
                input.operationId,
                launch.contextPath,
                launch.workspacePath,
                metadata.manifest.copyScope !== undefined,
                metadata.destination?.transport === "git-sync",
              )
            )
              return yield* new MachineHandoffError({ code: "conflict" });
          }
          yield* idle(input.projectId, current.workspaceRoot);
          // A folder copy already placed the files; only its applied record proves it.
          const folderCopy = metadata.destination.transport === "folder-copy";
          const gitSync = metadata.destination.transport === "git-sync";
          /** A thread of this project, or of another one in the folder, is working there. */
          const existingCopy = {
            inUse: (folder: string) =>
              idle(input.projectId, folder).pipe(
                Effect.as(false),
                Effect.orElseSucceed(() => true),
              ),
          };
          // Why the existing copy is not, or will not be, brought to the source heads (1326).
          let updateSkipped: MachineHandoffUpdateSkipped | null = null;
          if (gitSync) {
            if (!useProjectFolder) return yield* new MachineHandoffError({ code: "invalid" });
            yield* gitGuarded(
              git.verifyRootIdentity({
                workspaceRoot: current.workspaceRoot,
                manifest: metadata.manifest,
              }),
            );
            // The preview reads, never changes, the copy: the dialog offers to move anyway.
            if (input.mode === "preview")
              updateSkipped =
                (yield* existingCopyUpdate(
                  git.checkExistingCopy({
                    workspaceRoot: current.workspaceRoot,
                    manifest: metadata.manifest,
                    existingCopy,
                  }),
                ))?.skipped ?? null;
          } else if (folderCopy) {
            if (!useProjectFolder) return yield* new MachineHandoffError({ code: "invalid" });
            yield* appliedCopy(
              input.operationId,
              input.projectId,
              metadata.sourceEnvironmentId,
              current.workspaceRoot,
              metadata.manifest,
            );
          } else
            yield* gitGuarded(
              git.preflight({
                workspaceRoot: current.workspaceRoot,
                manifest: metadata.manifest,
                resumeProjectFolder: useProjectFolder && saved !== null,
              }),
            );
          if (input.mode === "preview")
            return {
              operationId: input.operationId,
              phase: "ready",
              ...(useProjectFolder ? { executionMode: "project-folder" as const } : {}),
              projectId: input.projectId,
              coordinatorThreadId: null,
              workspacePath: current.workspaceRoot,
              contextPath: null,
              replayed: false,
              ...(updateSkipped ? { updateSkipped } : {}),
            };
          // Bring the existing copy to the source heads through the same steps as any Git move,
          // still under this project's admission lock, and before anything else changes here.
          if (gitSync) {
            const refusal = yield* existingCopyUpdate(
              git.materialize({
                workspaceRoot: current.workspaceRoot,
                manifest: input.bundle.manifest,
                worktreeParent: yield* store.prepareWorktreeParent,
                useProjectFolder: true,
                existingCopy,
              }),
            );
            updateSkipped = refusal?.skipped ?? null;
            // A client that offers "Move anyway" stops here first; the coordinator stays put.
            if (refusal && input.staleCopy === "refuse")
              return yield* new MachineHandoffError({
                code: refusal.code,
                updateSkipped: refusal.skipped,
              });
          }
          const nicknames = yield* serverSettings.getSettings.pipe(
            Effect.map((settings) => settings.machineNicknames),
            Effect.orElseSucceed(() => ({}) as MachineNicknames),
          );
          const noteSteps = saved?.configured
            ? null
            : yield* planDestinationNotes(workspace, {
                projectId: executionProjectId,
                notes: yield* notesLeftToImport(linkedMemory, {
                  projectId: executionProjectId,
                  logicalProjectId: metadata.logicalProject.id,
                  sourceEnvironmentId: metadata.sourceEnvironmentId,
                  sourceLabel: nicknames[metadata.sourceEnvironmentId]?.name,
                  context: input.bundle.context,
                }),
                sourceEnvironmentId: metadata.sourceEnvironmentId,
                nicknames,
              });
          if (!saved)
            yield* store.write(`destination-${input.operationId}`, {
              digest: metadata.digest,
              destinationProjectId: input.projectId,
              metadata,
              configured: false,
              receipt: null,
            });
          const materialized =
            folderCopy || gitSync
              ? { workspaceRoot: current.workspaceRoot }
              : yield* gitGuarded(
                  git.materialize({
                    workspaceRoot: current.workspaceRoot,
                    manifest: input.bundle.manifest,
                    worktreeParent: yield* store.prepareWorktreeParent,
                    useProjectFolder,
                  }),
                );
          const contextPath = yield* store.retainContext(
            `context-${input.operationId}`,
            stringifyJson(input.bundle, null, 2),
          );
          if (metadata.manifest.copyScope)
            yield* store.retainContext(
              `context-${input.operationId}-paths`,
              stringifyJson(copiedContextPaths(input.bundle, materialized.workspaceRoot), null, 2),
            );
          // Joining a standalone registration preserves its history. Its coordinator stays its
          // own: every machine runs one (1390 AC-35). A copy that gave way before keeps that binding.
          if (
            !(
              useProjectFolder &&
              targetBinding?.state === "active" &&
              targetBinding.operationId === input.operationId
            )
          )
            yield* guarded(
              projects.update({
                projectId: input.projectId,
                commandId: CommandId.make(`logical-project-join:${input.operationId}`),
                ownership: {
                  mode: "handoff",
                  expectedRevision: current.workspaceSettings?.revision ?? 0,
                  ...(joining ? { joinExpectedLogicalProjectId: targetIdentity?.id ?? null } : {}),
                  logicalProject: metadata.logicalProject,
                  ...(useProjectFolder ? { acceptedHandoffOperationId: input.operationId } : {}),
                  coordinatorBinding: useProjectFolder
                    ? incomingBinding
                    : (targetBinding ?? { epoch: 0, state: "active" }),
                },
              }),
              "storage_failed",
            );
          const projectId = executionProjectId;
          const isolated = yield* guarded(projects.getById(projectId), "storage_failed");
          if (
            Option.isSome(isolated) &&
            isolated.value.workspaceRoot !== materialized.workspaceRoot
          )
            return yield* new MachineHandoffError({ code: "conflict" });
          if (Option.isNone(isolated))
            yield* guarded(
              projects.create({
                projectId,
                commandId: CommandId.make(`machine-handoff-project:${input.operationId}`),
                title: metadata.logicalProject.title,
                workspaceRoot: materialized.workspaceRoot,
                initialWorkerModelSelection: current.defaultModelSelection,
                initialLogicalProject: metadata.logicalProject,
                initialCoordinatorBinding: incomingBinding,
              }),
              "launch_failed",
            );
          const arrivingCarried = teamRulesArrivingCarried(
            input.bundle.context.carried,
            targetEnvironmentId,
          );
          if (!saved?.configured) {
            const settings = yield* guarded(serverSettings.getSettings, "storage_failed");
            const resolved = resolveProjectSettings(settings, input.projectId, current).settings;
            // Carried from another machine; this machine's rules decide here, and
            // only a person's session carries Full access (1550 AC-10).
            const carriedMode = yield* carriedModeFor(
              input.bundle.context.runtimeMode === undefined
                ? undefined
                : teamRulesClampToCarried(
                    teamRulesClampMode(
                      yield* teamRulesForFolder(current.workspaceRoot),
                      input.bundle.context.runtimeMode,
                    ),
                    arrivingCarried,
                  ),
              receivedBy,
            );
            const patch = {
              // Per-key changes, never a whole-entry write: a copy moving back
              // keeps the mode, lanes and limit policy it already chose here.
              projectSettingsOverrideChanges: {
                [projectId]: {
                  set: destinationModelPolicy(
                    resolved,
                    settings.projectSettingsOverrides[projectId],
                    // An older bundle carries no mode, and the write must still fit the rules.
                    carriedMode ??
                      teamRulesClampMode(
                        yield* teamRulesForFolder(current.workspaceRoot),
                        resolved.defaultRuntimeMode,
                      ),
                    input.bundle.context.threadModelMode,
                  ),
                },
              },
            };
            // A carried mode is a project access save: an already configured project's
            // coordinator and chats move to it together, as when a person saves it.
            // Older bundles carry none and keep the plain settings write.
            yield* guarded(
              carriedMode === undefined
                ? serverSettings.updateSettings(patch)
                : // The mode the project already ran in on the sending machine, clamped
                  // by this machine's rules, saved as the receiving session.
                  runtimeAccess.updateSettings(patch, receivedBy),
              "storage_failed",
            );
            const settingsNow = Option.isSome(isolated) ? isolated.value.workspaceSettings : null;
            yield* guarded(
              projects.update({
                projectId,
                commandId: CommandId.make(`machine-handoff-policy:${input.operationId}`),
                workspaceSettings: {
                  expectedRevision: settingsNow?.revision ?? 0,
                  coordinatorModelSelection:
                    current.workspaceSettings?.coordinatorModelSelection ??
                    current.defaultModelSelection,
                  // A copy moving back keeps the worker machines it chose; a new one starts with none.
                  workerMachine: settingsNow?.workerMachine ?? null,
                  workerMachines: settingsNow?.workerMachines ?? null,
                  goal: input.bundle.context.goal,
                  instructions: input.bundle.context.instructions,
                },
              }),
              "storage_failed",
            );
          }
          const verifiedNotes = noteSteps
            ? yield* importDestinationNotes(workspace, projectId, noteSteps)
            : saved?.launch?.verifiedNotes;
          const prompt = launchPrompt(
            input.operationId,
            contextPath,
            materialized.workspaceRoot,
            metadata.manifest.copyScope !== undefined,
            metadata.destination?.transport === "git-sync",
          );
          const commandId = CommandId.make(
            `coordinator-send:${projectId}:machine-handoff-start:${input.operationId}`,
          );
          const launch = {
            projectId,
            threadId: executionThreadId,
            commandId,
            messageId: MessageId.make(commandId),
            workspacePath: materialized.workspaceRoot,
            contextPath,
            prompt,
            ...(verifiedNotes === undefined ? {} : { verifiedNotes }),
            ...(updateSkipped ? { updateSkipped } : {}),
          };
          // This is intent, never proof of a started turn. Recovery requires the accepted event.
          yield* store.write(`destination-${input.operationId}`, {
            digest: metadata.digest,
            destinationProjectId: input.projectId,
            metadata,
            configured: true,
            launch,
            receipt: null,
          });
          markProjectMoved(projectId);
          const result = yield* guarded(
            coordinator.send({
              projectId,
              commandId: CommandId.make(`machine-handoff-start:${input.operationId}`),
              prompt,
              ...(arrivingCarried === undefined
                ? {}
                : {
                    origin: {
                      kind: "fleet_machine" as const,
                      label: FLEET_ORIGIN_APP_LABEL,
                      environmentId: arrivingCarried.from,
                      carried: arrivingCarried,
                    },
                  }),
            }),
            "launch_failed",
          );
          const receipt: MachineHandoffReceiveResult = {
            operationId: input.operationId,
            phase: "started",
            ...(useProjectFolder ? { executionMode: "project-folder" as const } : {}),
            environmentId: targetEnvironmentId,
            logicalProject: metadata.logicalProject,
            coordinatorBinding: incomingBinding,
            projectId,
            coordinatorThreadId: result.threadId,
            workspacePath: materialized.workspaceRoot,
            contextPath,
            replayed: false,
            ...(verifiedNotes === undefined ? {} : { verifiedNotes }),
            ...(updateSkipped ? { updateSkipped } : {}),
          };
          yield* store.write(`destination-${input.operationId}`, {
            digest: metadata.digest,
            destinationProjectId: input.projectId,
            metadata,
            configured: true,
            launch,
            receipt,
          });
          return receipt;
        }),
      ),
    );
  return MachineHandoff.of({
    prepare,
    receive,
    guardMemoryWrite,
    copyScopes,
    copyLeftBehind,
    copyOffer,
    copySourceStatus,
    copySourceCancel,
    copyDrift: makeFolderCopyDrift(sources),
    copyRelease,
    copyStart,
    copyStatus: copyStatusRpc,
    copyDecide,
    copyApprove,
    copyRetry,
    copyUndo,
    copyCancel,
    copySecrets,
    copySecretsSealedTo,
    copyDestination,
    copySecretsKey,
    copyLanCheck: (caller, body) =>
      Effect.promise(() => copies.lan?.check(caller, body) ?? Promise.resolve({ lan: null })).pipe(
        Effect.orElseSucceed(() => ({ lan: null })),
      ),
    copyLanOffer: (caller, body) =>
      Effect.promise(() => copies.lan?.offer(caller, body) ?? Promise.resolve(false)).pipe(
        Effect.orElseSucceed(() => false),
      ),
    copyLanProbe: (caller, body) =>
      Effect.promise(() => copies.lan?.probe(caller, body) ?? Promise.resolve(false)).pipe(
        Effect.orElseSucceed(() => false),
      ),
    copyLanRetire: (caller, body) =>
      Effect.promise(() => copies.lan?.retired(caller, body) ?? Promise.resolve()).pipe(
        Effect.ignore,
      ),
    attachLanPeer: (peer) =>
      Effect.sync(() => {
        lanLink.peer = peer;
      }),
    sentSecrets,
    readiness,
    serveFolderTransfer,
  });
});
export const layer = Layer.effect(MachineHandoff, make).pipe(Layer.provide(ProjectAdmission.layer));

/** The folder copy handlers, registered apart from the rest of the WebSocket API (see `WsFolderCopyRpcGroup`). */
export const layerFolderCopyRpcHandlers = WsFolderCopyRpcGroup.middleware(
  RpcInstrumentation,
).toLayer(
  Effect.gen(function* () {
    const handoff = yield* MachineHandoff;
    const secretsPeer = yield* SecretsPeer;
    if (secretsPeer.lan) yield* handoff.attachLanPeer(secretsPeer.lan);
    return {
      [WS_METHODS.machineHandoffCopyScopes]: handoff.copyScopes,
      [WS_METHODS.machineHandoffCopyLeftBehind]: handoff.copyLeftBehind,
      [WS_METHODS.machineHandoffCopyCapabilities]: () =>
        Effect.succeed({
          scopeVersion: 1 as const,
          contextRetention: 1 as const,
          existingCopyUpdate: 1 as const,
          lanTransport: 1 as const,
        }),
      [WS_METHODS.machineHandoffCopyOffer]: (input) => unlessUpdating(handoff.copyOffer(input)),
      [WS_METHODS.machineHandoffCopySourceStatus]: handoff.copySourceStatus,
      [WS_METHODS.machineHandoffCopySourceCancel]: handoff.copySourceCancel,
      [WS_METHODS.machineHandoffCopyDrift]: handoff.copyDrift,
      [WS_METHODS.machineHandoffCopyRelease]: handoff.copyRelease,
      [WS_METHODS.machineHandoffCopyStart]: (input) => unlessUpdating(handoff.copyStart(input)),
      [WS_METHODS.machineHandoffCopyStatus]: handoff.copyStatus,
      [WS_METHODS.machineHandoffCopyDecide]: handoff.copyDecide,
      [WS_METHODS.machineHandoffCopyApprove]: (input) => unlessUpdating(handoff.copyApprove(input)),
      [WS_METHODS.machineHandoffCopyRetry]: (input) => unlessUpdating(handoff.copyRetry(input)),
      [WS_METHODS.machineHandoffCopyUndo]: handoff.copyUndo,
      [WS_METHODS.machineHandoffCopyCancel]: handoff.copyCancel,
      [WS_METHODS.machineHandoffCopySecrets]: handoff.copySecrets,
      [WS_METHODS.machineHandoffCopySecretsRoute]: (input) =>
        secretsPeer.route(input.destinationEnvironmentId),
      [WS_METHODS.machineHandoffCopySealedSecrets]: (input) =>
        unlessUpdating(stageSealedSecrets(handoff, secretsPeer, input)),
      [WS_METHODS.machineHandoffSentSecrets]: handoff.sentSecrets,
      [WS_METHODS.machineHandoffReadiness]: handoff.readiness,
      [WS_METHODS.machineHandoffPrivacyAccess]: () => Effect.promise(() => checkPrivacyAccess()),
    };
  }),
);

/**
 * Provisioning, machine basics, GitHub sign-in and project credentials ride along here, so ws.ts registers them without a new
 * import (TS2589).
 */
export const layerRpcHandlers = Layer.mergeAll(
  layerFolderCopyRpcHandlers,
  ProvisionRpc.layerRpcHandlers,
  MachineToolsRpc.layerRpcHandlers,
  GitHubSignInRpc.layerRpcHandlers,
  ProjectCredentialsRpc.layerRpcHandlers,
);
