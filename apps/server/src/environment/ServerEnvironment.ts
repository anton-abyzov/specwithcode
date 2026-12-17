import {
  EnvironmentId,
  ORCHESTRATION_PROTOCOL_VERSION,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  type ExecutionEnvironmentDescriptor,
} from "@specweave-studio/contracts";
import { HostProcessArchitecture, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { teamRulesPeerRules } from "@specweave-studio/shared/teamRules";
import { currentTeamRules } from "../teamRules/TeamRules.ts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { resolveServerInstallation } from "../cli/invocation.ts";
import {
  CLOUD_LINKED_ENVIRONMENT_ID,
  readAgentActivityPublishingActive,
  RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
} from "../cloud/config.ts";
import { resolveServerSelfUpdateCapability } from "../cloud/selfUpdate.ts";
import { resolveServiceLauncherMode } from "../cloud/serviceLauncherClient.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as NativeTelemetryClient from "../resourceTelemetry/NativeTelemetryClient.ts";
import * as ServerSettings from "../serverSettings.ts";
import { resolveServerEnvironmentLabel } from "./ServerEnvironmentLabel.ts";
import { detectServerEnvironmentMachineKind } from "./ServerEnvironmentMachine.ts";
import { readServerReleaseSourceCommit } from "./ServerReleaseManifest.ts";

export class ServerEnvironmentIdPersistenceError extends Schema.TaggedError<ServerEnvironmentIdPersistenceError>()(
  "ServerEnvironmentIdPersistenceError",
  {
    operation: Schema.Literals(["check", "read", "write", "initialize"]),
    environmentIdPath: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.operation === "initialize") {
      return `Server environment ID file is missing or empty after initialization at '${this.environmentIdPath}'.`;
    }
    return `Server environment ID ${this.operation} failed at '${this.environmentIdPath}'.`;
  }
}

export class ServerEnvironment extends Context.Service<
  ServerEnvironment,
  {
    readonly getEnvironmentId: Effect.Effect<EnvironmentId>;
    readonly getDescriptor: Effect.Effect<ExecutionEnvironmentDescriptor>;
  }
>()("specweave-studio/environment/ServerEnvironment") {}

export class ServerEnvironmentIdentity extends Context.Service<
  ServerEnvironmentIdentity,
  {
    readonly getEnvironmentId: Effect.Effect<EnvironmentId>;
  }
>()("specweave-studio/environment/ServerEnvironment/ServerEnvironmentIdentity") {}

function platformOs(platform: NodeJS.Platform): ExecutionEnvironmentDescriptor["platform"]["os"] {
  switch (platform) {
    case "darwin":
      return "darwin";
    case "linux":
      return "linux";
    case "win32":
      return "windows";
    default:
      return "unknown";
  }
}

function platformArch(
  architecture: NodeJS.Architecture,
): ExecutionEnvironmentDescriptor["platform"]["arch"] {
  switch (architecture) {
    case "arm64":
      return "arm64";
    case "x64":
      return "x64";
    default:
      return "other";
  }
}

/** How long a read of the agent-activity publishing secrets is reused. */
export const AGENT_ACTIVITY_PUBLISHING_CACHE_TTL_MS = 5_000;
/** How long a descriptor request waits on a due refresh before answering from
    the last known value; the refresh keeps running and updates the cache. */
const AGENT_ACTIVITY_PUBLISHING_REFRESH_WAIT = "250 millis";

/**
 * Keeps the descriptor's publishing capability in memory. The environment
 * probe (`/.well-known/studio/environment`) is how this machine's own client
 * decides whether the server is reachable, so it must not queue behind disk
 * I/O: on a full or busy disk three secret-file reads per probe took longer
 * than the client's 10 s timeout and the app showed its own machine offline.
 * The secrets are read once at startup, reused for 5 s, and then refreshed by
 * one shared read that is forked into the service scope so a timed-out
 * request cannot cancel it.
 */
const makeCachedAgentActivityPublishing = Effect.fnUntraced(function* (
  read: Effect.Effect<boolean>,
) {
  const scope = yield* Scope.Scope;
  let value = yield* read;
  let readAtMs = yield* Clock.currentTimeMillis;
  let inFlight: Deferred.Deferred<boolean> | undefined;

  // Claiming `inFlight` and forking the read that completes it happen without
  // an interruption point between them; otherwise a request that gave up
  // there would leave a Deferred nobody completes, and every later request
  // would wait it out. Only the wait itself can be interrupted.
  const refresh = Effect.uninterruptibleMask((restore) => {
    if (inFlight !== undefined) {
      return restore(Deferred.await(inFlight));
    }
    const done = Deferred.makeUnsafe<boolean>();
    inFlight = done;
    return read.pipe(
      Effect.flatMap((next) =>
        Clock.currentTimeMillis.pipe(
          Effect.map((nowMs) => {
            value = next;
            readAtMs = nowMs;
            return next;
          }),
        ),
      ),
      Effect.onExit((exit) =>
        Effect.sync(() => {
          inFlight = undefined;
        }).pipe(Effect.andThen(Deferred.done(done, exit))),
      ),
      // The read stays interruptible so closing the service scope stops it.
      Effect.interruptible,
      Effect.forkIn(scope),
      Effect.andThen(restore(Deferred.await(done))),
    );
  });

  return Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    if (nowMs - readAtMs < AGENT_ACTIVITY_PUBLISHING_CACHE_TTL_MS) {
      return value;
    }
    const refreshed = yield* refresh.pipe(
      Effect.timeoutOption(AGENT_ACTIVITY_PUBLISHING_REFRESH_WAIT),
    );
    return Option.getOrElse(refreshed, () => value);
  });
});

const makeIdentity = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const crypto = yield* Crypto.Crypto;
  const secrets = yield* ServerSecretStore.ServerSecretStore;

  // The id a still-valid Connect link was made for. Restoring it keeps this
  // machine one record on the relay when only the environment-id file was lost.
  const readLinkedEnvironmentId = Effect.gen(function* () {
    const linkedId = yield* secrets.get(CLOUD_LINKED_ENVIRONMENT_ID);
    if (Option.isNone(linkedId)) return null;
    const credential = yield* secrets.get(RELAY_ENVIRONMENT_CREDENTIAL_SECRET);
    if (Option.isNone(credential)) return null;
    const value = new TextDecoder().decode(linkedId.value).trim();
    return /^[A-Za-z0-9._-]{1,128}$/.test(value) ? value : null;
  }).pipe(Effect.orElseSucceed(() => null));

  const readPersistedEnvironmentId = Effect.gen(function* () {
    const exists = yield* fileSystem.exists(serverConfig.environmentIdPath).pipe(
      Effect.mapError(
        (cause) =>
          new ServerEnvironmentIdPersistenceError({
            operation: "check",
            environmentIdPath: serverConfig.environmentIdPath,
            cause,
          }),
      ),
    );
    if (!exists) {
      return null;
    }

    const raw = yield* fileSystem.readFileString(serverConfig.environmentIdPath).pipe(
      Effect.map((value) => value.trim()),
      Effect.mapError(
        (cause) =>
          new ServerEnvironmentIdPersistenceError({
            operation: "read",
            environmentIdPath: serverConfig.environmentIdPath,
            cause,
          }),
      ),
    );

    return raw.length > 0 ? raw : null;
  });

  const persistEnvironmentId = Effect.fn("ServerEnvironmentIdentity.persistEnvironmentId")(
    function* (value: string, mode: "create" | "recover") {
      const destinationPath =
        mode === "recover"
          ? `${serverConfig.environmentIdPath}.recovery`
          : serverConfig.environmentIdPath;
      const tempPath = yield* fileSystem.makeTempFileScoped({
        directory: serverConfig.stateDir,
        prefix: ".environment-id-",
      });
      yield* fileSystem.writeFileString(tempPath, `${value}\n`);
      // Publish the completed file without replacing an ID created by another process.
      yield* fileSystem.link(tempPath, destinationPath).pipe(
        Effect.catchIf(
          (cause) => cause.reason._tag === "AlreadyExists",
          () => Effect.void,
        ),
      );
      if (mode === "recover") {
        // Keep the recovery ID so delayed initializers also publish the same winner.
        yield* fileSystem.remove(tempPath);
        yield* fileSystem.copyFile(destinationPath, tempPath);
        yield* fileSystem.rename(tempPath, serverConfig.environmentIdPath);
      }
    },
    Effect.scoped,
    Effect.mapError(
      (cause) =>
        new ServerEnvironmentIdPersistenceError({
          operation: "write",
          environmentIdPath: serverConfig.environmentIdPath,
          cause,
        }),
    ),
  );

  const environmentIdRaw = yield* Effect.gen(function* () {
    const persisted = yield* readPersistedEnvironmentId;
    if (persisted) {
      return persisted;
    }

    const linked = yield* readLinkedEnvironmentId;
    if (linked !== null) {
      yield* Effect.logWarning(
        "The environment-id file was missing; restored the id this machine is linked with",
      );
    }
    const generated = linked ?? (yield* crypto.randomUUIDv4);
    yield* persistEnvironmentId(generated, "create");
    let winner = yield* readPersistedEnvironmentId;
    if (winner === null) {
      yield* persistEnvironmentId(generated, "recover");
      winner = yield* readPersistedEnvironmentId;
    }
    if (winner === null) {
      return yield* new ServerEnvironmentIdPersistenceError({
        operation: "initialize",
        environmentIdPath: serverConfig.environmentIdPath,
      });
    }
    return winner;
  });

  const environmentId = EnvironmentId.make(environmentIdRaw);
  return ServerEnvironmentIdentity.of({
    getEnvironmentId: Effect.succeed(environmentId),
  });
});

/**
 * Whether this server serves the machine resource leaderboard: its setting is on and the
 * resource monitor has not stopped or given up. "starting" counts, so a descriptor read at boot
 * still offers it; the stream itself reports a plain reason if the monitor never comes up.
 */
const readMachineResourcesActive = (
  settings: Option.Option<ServerSettings.ServerSettingsService["Service"]>,
  telemetry: Option.Option<NativeTelemetryClient.NativeTelemetryClient["Service"]>,
) =>
  Effect.gen(function* () {
    if (Option.isNone(settings) || Option.isNone(telemetry)) return false;
    const enabled = yield* settings.value.getSettings.pipe(
      Effect.map((current) => current.machineResourcesEnabled),
      Effect.orElseSucceed(() => false),
    );
    if (!enabled) return false;
    const health = yield* telemetry.value.health;
    return health.status !== "unavailable" && health.status !== "stopped";
  });

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const identity = yield* ServerEnvironmentIdentity;
  const hostPlatform = yield* HostProcessPlatform;
  const hostArchitecture = yield* HostProcessArchitecture;
  const environmentId = yield* identity.getEnvironmentId;
  const cwdBaseName = path.basename(serverConfig.cwd).trim();
  const label = yield* resolveServerEnvironmentLabel({ cwdBaseName });
  const machine = yield* detectServerEnvironmentMachineKind();
  const launcher = yield* resolveServiceLauncherMode();
  const serverSourceCommit = yield* readServerReleaseSourceCommit();
  const serverSelfUpdate = resolveServerSelfUpdateCapability({
    desktopManaged: serverConfig.mode === "desktop",
    launcherManaged: launcher.managed,
  });
  const serverInstallation = serverSelfUpdate === null ? yield* resolveServerInstallation : null;
  // Static is correct: the control fd is known at bootstrap, and the desktop
  // app and its bundled server ship in one artifact, so a present fd means
  // the app speaks the requestDesktopUpdate protocol. WSL backends never get
  // the fd and correctly do not advertise.
  const desktopAppUpdate =
    serverSelfUpdate === "desktop-managed" && serverConfig.desktopTelemetryControlFd !== undefined;

  const descriptor: ExecutionEnvironmentDescriptor = {
    environmentId,
    label,
    platform: {
      os: platformOs(hostPlatform),
      arch: platformArch(hostArchitecture),
      ...(machine === null ? {} : { machine }),
    },
    serverVersion: packageJson.version,
    ...(serverSourceCommit === null ? {} : { serverSourceCommit }),
    orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
    defaultWorktreesDirectory: serverConfig.worktreesDir,
    capabilities: {
      repositoryIdentity: true,
      connectionProbe: true,
      attachmentUploads: true,
      questionAttachments: true,
      fileAttachments: { maxUploadBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES },
      pullRequests: true,
      singleHopWorkers: true,
      teamRulesCarried: true,
      handoffReviewLock: true,
      folderCopyLan: true,
      usageMachineReport: true,
      usageDeliveredReport: true,
      deviceApproval: true,
      // Only a Mac can show its screen so far; other systems do not offer "View screen".
      screenShare: hostPlatform === "darwin",
      pullRequestChecks: true,
      inlineMessageContext: true,
      requiredWorktreeBootstrap: true,
      threadSettlement: true,
      threadAutoSettlement: true,
      storageCleanup: true,
      cleanOldAppVersions: true,
      storageCleanupPlan: true,
      storageReclaim: true,
      cloudEnvironments: true,
      projectWorktreeCleanup: true,
      threadHistoryRetention: true,
      threadHistoryHorizon: true,
      worktreesDirectory: true,
      worktreeLocationMode: true,
      threadRestartContinuation: true,
      projectSettingsOverrides: true,
      projectSettingsOverrideChanges: true,
      skillInstallScope: true,
      projectTrackOverrides: true,
      terminalElevationPrompt: true,
      documentSessions: true,
      threadSnooze: true,
      environmentThemes: true,
      usageLimitSources: true,
      usagePriceOverrides: true,
      usageModelAliases: true,
      threadPinning: true,
      threadPinReorder: true,
      threadActiveReorder: true,
      threadAutoSettleOptOut: true,
      advisor: true,
      threadReviewMode: true,
      threadTitleRegeneration: true,
      threadProjectMove: true,
      designMove: true,
      designDeckImport: true,
      designDeckPreview: true,
      officeDocumentPreview: true,
      officeDocumentEditing: true,
      officeWorkbookEdit: true,
      designCommentReplies: true,
      designSvgExport: true,
      studioFleetRemove: true,
      fleetUpdateRequest: true,
      fleetUpdateWaitsForFolderCopies: true,
      fleetSkillUpdate: true,
      fleetSkillGithubSource: true,
      fleetSelfAllowWorkers: true,
      fleetAccountJoinWorkers: true,
      fleetDiskRoom: true,
      threadVisitedTracking: true,
      threadPullRequests: true,
      threadPullRequestWatch: true,
      pullRequestStackActions: true,
      pullRequestHeadPin: true,
      threadPullRequestLinking: true,
      serverResolvedCommandContext: true,
      environmentIcon: true,
      projectCloneTracking: true,
      cloneDestinationChecks: true,
      homeSecretFiles: true,
      memoryThreeWay: true,
      machineNicknames: true,
      studioMods: true,
      studioModsSpecweave: true,
      studioModsSummaries: true,
      telegramChannel: true,
      googleAccount: true,
      slack: true,
      linkedMemorySync: true,
      linkedMemoryPeerSync: true,
      serverLinkedSync: true,
      projectLink: true,
      coordinatorTakeover: true,
      coordinatorPerMachine: true,
      equalCoordinators: true,
      coordinatorStandby: true,
      coordinatorRearm: true,
      linkedMembersSync: true,
      optionalProjectFolder: true,
      updatePauseSetting: true,
      prereleaseUpdateSetting: true,
      spokenCoordinatorSend: true,
      linkedPlans: true,
      projectKnowledge: true,
      designSystemEditing: true,
      ...(serverSelfUpdate === null ? {} : { serverSelfUpdate }),
      ...(serverInstallation === null ? {} : { serverInstallation }),
      // V2 restart recovery uses the environment-owned opt-in. The old
      // per-update request flag is not wired into the V2 update RPC path.
      ...(serverSelfUpdate === "boot-service" || desktopAppUpdate
        ? { serverSelfUpdateProgress: true }
        : {}),
      ...(desktopAppUpdate ? { desktopAppUpdate: true } : {}),
      serverBrowser: true,
      // Mirrors DesktopBrowserChannel.available: only a desktop-spawned server gets the fds.
      ...(serverConfig.desktopBrowserFd !== undefined &&
      serverConfig.desktopBrowserControlFd !== undefined
        ? { desktopBrowserChannel: true }
        : {}),
      agentBrowserProfile: true,
      projectAgentBrowserProfile: true,
      machineProvision: true,
      gitHubSignIn: true,
      mcpSignIn: true,
      mcpAccountConnectors: true,
      gitHubCredentialCopy: true,
    },
  };

  // The publish opt-in and relay link change at runtime (`specweave-studio connect
  // publish`, the client settings toggle), so the capability is not baked in at
  // startup; it follows the secrets within AGENT_ACTIVITY_PUBLISHING_CACHE_TTL_MS.
  const agentActivityPublishingActive = yield* makeCachedAgentActivityPublishing(
    readAgentActivityPublishingActive(secrets),
  );
  // The machine resource leaderboard (1904) follows its setting and the resource monitor:
  // read on each descriptor, from services this layer may be built without.
  const machineResourcesActive = readMachineResourcesActive(
    yield* Effect.serviceOption(ServerSettings.ServerSettingsService),
    yield* Effect.serviceOption(NativeTelemetryClient.NativeTelemetryClient),
  );

  return ServerEnvironment.of({
    getEnvironmentId: Effect.succeed(environmentId),
    getDescriptor: Effect.all([agentActivityPublishingActive, machineResourcesActive]).pipe(
      Effect.flatMap(([agentActivityPublishing, machineResources]) =>
        currentTeamRules.pipe(
          Effect.map((state) => {
            const teamRules = teamRulesPeerRules(state);
            return {
              ...descriptor,
              capabilities: {
                ...descriptor.capabilities,
                agentActivityPublishing,
                ...(machineResources ? { machineResources: true } : {}),
              },
              ...(teamRules === undefined ? {} : { teamRules }),
            };
          }),
        ),
      ),
    ),
  });
});

// Reads the link secrets from this home's own store, whatever the caller
// provides, so every server and CLI layer restores the same way.
export const layerIdentity = Layer.effect(ServerEnvironmentIdentity, makeIdentity).pipe(
  Layer.provide(ServerSecretStore.layer),
);

/**
 * ServerEnvironment is acquired from persisted filesystem and host-process
 * state. It intentionally has no fallback Layer.succeed value: callers must
 * provide the external platform services, a ServerConfig, and the
 * ServerSecretStore backing the descriptor's publishing capability.
 */
export const layer = Layer.effect(ServerEnvironment, make).pipe(
  // The caller's store already backs this home's secrets here.
  Layer.provideMerge(Layer.effect(ServerEnvironmentIdentity, makeIdentity)),
  Layer.provide(ProcessRunner.layer),
);
