import { teamRulesClampMode } from "@specweave-studio/shared/teamRules";
import { currentTeamRules } from "./teamRules/TeamRules.ts";
import {
  CommandId,
  DEFAULT_MODEL,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

import * as ServerConfig from "./config.ts";
import * as ServiceLauncherClient from "./cloud/serviceLauncherClient.ts";
import { repointShellLaunchersAfterServiceUpdate } from "./cli/shellLauncherRepoint.ts";
import { withPinnedRuntimeInstallLock } from "./cloud/pinnedRuntime.ts";
import { pruneRuntimeVersionsLogged } from "./cloud/runtimeVersionRetention.ts";
import { keepTerminalCommandsReachable } from "./machineTools/terminalPathRuntime.ts";
import { flushCompileCache } from "./compileCache.ts";
import * as Keybindings from "./keybindings.ts";
import * as ExternalLauncher from "./process/externalLauncher.ts";
import * as EffectWorker from "./orchestration-v2/EffectWorker.ts";
import * as LegacyV1ThreadImporter from "./orchestration-v2/legacy/LegacyV1ThreadImporter.ts";
import * as Orchestrator from "./orchestration-v2/Orchestrator.ts";
import * as ProviderRuntimeRecovery from "./orchestration-v2/ProviderRuntimeRecoveryService.ts";
import * as ServiceUpdateClosedQuestions from "./serviceUpdate/ServiceUpdateClosedQuestions.ts";
import * as ServiceUpdateHold from "./serviceUpdate/ServiceUpdateHold.ts";
import * as ProviderSessionManager from "./orchestration-v2/ProviderSessionManager.ts";
import * as ThreadLaunch from "./orchestration-v2/ThreadLaunchService.ts";
import * as ProjectionStore from "./orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "./orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "./project/ProjectService.ts";
import * as ProjectStore from "./orchestration-v2/ProjectStore.ts";
import {
  normalizeProjectModelDefaultsWhenReady,
  normalizeProjects,
} from "./project/ProjectSettingsNormalizer.ts";
import { renameLegacyDefaultAssistants } from "./project/PersonalAssistantDefaultName.ts";
import { refreshProjectUpstreams } from "./workspace/automaticPullSafety.ts";
import * as AgentAwarenessRelay from "./relay/AgentAwarenessRelay.ts";
import * as ServerLifecycleEvents from "./serverLifecycleEvents.ts";
import * as ServerSettings from "./serverSettings.ts";
import { forkParked, forkParkedFiber } from "./serverActivation.ts";
import * as AnalyticsService from "./telemetry/AnalyticsService.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import {
  formatHeadlessServeOutput,
  formatHostForUrl,
  isWildcardHost,
  formatServiceServeOutput,
  issueHeadlessServeAccessInfo,
  resolveServeConnectionString,
} from "./startupAccess.ts";

export class ServerRuntimeStartupError extends Schema.TaggedError<ServerRuntimeStartupError>()(
  "ServerRuntimeStartupError",
  {
    mode: ServerConfig.RuntimeMode,
    host: Schema.NullOr(Schema.String),
    port: Schema.Number,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return "Server runtime startup failed before command readiness.";
  }
}

export class ServerRuntimeStartup extends Context.Service<
  ServerRuntimeStartup,
  {
    readonly awaitCommandReady: Effect.Effect<void, ServerRuntimeStartupError>;
    readonly markHttpListening: Effect.Effect<void>;
    readonly enqueueCommand: <A, E>(
      effect: Effect.Effect<A, E>,
    ) => Effect.Effect<A, E | ServerRuntimeStartupError>;
  }
>()("specweave-studio/serverRuntimeStartup") {}

interface QueuedCommand {
  readonly run: Effect.Effect<void, never>;
}

type CommandReadinessState = "pending" | "ready" | ServerRuntimeStartupError;

interface CommandGate {
  readonly awaitCommandReady: Effect.Effect<void, ServerRuntimeStartupError>;
  readonly signalCommandReady: Effect.Effect<void>;
  readonly failCommandReady: (error: ServerRuntimeStartupError) => Effect.Effect<void>;
  readonly enqueueCommand: <A, E>(
    effect: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | ServerRuntimeStartupError>;
}

const settleQueuedCommand = <A, E>(deferred: Deferred.Deferred<A, E>, exit: Exit.Exit<A, E>) =>
  Exit.isSuccess(exit)
    ? Deferred.succeed(deferred, exit.value)
    : Deferred.failCause(deferred, exit.cause);

export const makeCommandGate = Effect.gen(function* () {
  const commandReady = yield* Deferred.make<void, ServerRuntimeStartupError>();
  const commandQueue = yield* Queue.unbounded<QueuedCommand>();
  const commandReadinessState = yield* Ref.make<CommandReadinessState>("pending");

  const commandWorker = Effect.forever(
    Queue.take(commandQueue).pipe(Effect.flatMap((command) => command.run)),
  );
  yield* Effect.forkScoped(commandWorker);

  return {
    awaitCommandReady: Deferred.await(commandReady),
    signalCommandReady: Effect.gen(function* () {
      yield* Ref.set(commandReadinessState, "ready");
      yield* Deferred.succeed(commandReady, undefined).pipe(Effect.orDie);
    }),
    failCommandReady: (error) =>
      Effect.gen(function* () {
        yield* Ref.set(commandReadinessState, error);
        yield* Deferred.fail(commandReady, error).pipe(Effect.orDie);
      }),
    enqueueCommand: <A, E>(effect: Effect.Effect<A, E>) =>
      Effect.gen(function* () {
        const readinessState = yield* Ref.get(commandReadinessState);
        if (readinessState === "ready") {
          return yield* effect;
        }
        if (readinessState !== "pending") {
          return yield* readinessState;
        }

        const result = yield* Deferred.make<A, E | ServerRuntimeStartupError>();
        yield* Queue.offer(commandQueue, {
          run: Deferred.await(commandReady).pipe(
            Effect.flatMap(() => effect),
            Effect.exit,
            Effect.flatMap((exit) => settleQueuedCommand(result, exit)),
          ),
        });
        return yield* Deferred.await(result);
      }),
  } satisfies CommandGate;
});

const recordStartupHeartbeat = Effect.gen(function* () {
  const analytics = yield* AnalyticsService.AnalyticsService;
  const projects = yield* ProjectService.ProjectService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  const { threadCount, projectCount } = yield* Effect.all({
    projectCount: projects.snapshot.pipe(Effect.map((snapshot) => snapshot.projects.length)),
    threadCount: projections.countThreads(),
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("failed to gather V2 startup counts for telemetry", {
        cause,
      }).pipe(
        Effect.as({
          threadCount: 0,
          projectCount: 0,
        }),
      ),
    ),
  );

  yield* analytics.record("server.boot.heartbeat", {
    threadCount,
    projectCount,
  });
});

export const getAutoBootstrapThreadModelSelection = (): ModelSelection => ({
  instanceId: ProviderInstanceId.make("codex"),
  model: DEFAULT_MODEL,
});

interface AutoBootstrapWelcomeTargets {
  readonly bootstrapProjectId?: ProjectId;
  readonly bootstrapThreadId?: ThreadId;
}

export const resolveWelcomeBase = Effect.gen(function* () {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const segments = serverConfig.cwd.split(/[/\\]/).filter(Boolean);
  const projectName = segments[segments.length - 1] ?? "project";

  return {
    cwd: serverConfig.cwd,
    projectName,
  } as const;
});

const resolveAutoBootstrapWelcomeTargets = Effect.gen(function* () {
  const crypto = yield* Crypto.Crypto;
  const randomUUID = crypto.randomUUIDv4;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const threadLaunch = yield* ThreadLaunch.ThreadLaunchService;
  const path = yield* Path.Path;

  let bootstrapProjectId: ProjectId | undefined;
  let bootstrapThreadId: ThreadId | undefined;

  if (serverConfig.autoBootstrapProjectFromCwd) {
    // Project creation has no user model choice; only the bootstrap thread
    // gets an automatic selection, and an explicit project default wins.
    const threadModelSelection = getAutoBootstrapThreadModelSelection();
    const { project } = yield* projects.bootstrap({
      commandId: CommandId.make(yield* randomUUID),
      projectId: ProjectId.make(yield* randomUUID),
      title: path.basename(serverConfig.cwd) || "project",
      workspaceRoot: serverConfig.cwd,
    });
    const shell = yield* threads.getShellSnapshot();
    const existingThread = shell.threads.find(
      (thread) =>
        thread.projectId === project.id && thread.lineage.relationshipToParent !== "subagent",
    );
    if (existingThread === undefined) {
      const serverSettings = yield* ServerSettings.ServerSettingsService;
      const settings = yield* serverSettings.getSettings;
      const launched = yield* threadLaunch.launch({
        commandId: CommandId.make(yield* randomUUID),
        projectId: project.id,
        title: "New thread",
        modelSelection:
          resolveProjectSettings(settings, project.id, project).settings.defaultModelSelection ??
          threadModelSelection,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        runtimeMode: teamRulesClampMode(
          yield* currentTeamRules,
          resolveProjectSettings(settings, project.id, project).settings.defaultRuntimeMode,
        ),
        workspaceStrategy: { type: "root" },
        createdBy: "system",
        creationSource: "server",
      });
      bootstrapProjectId = project.id;
      bootstrapThreadId = launched.threadId;
    } else {
      bootstrapProjectId = project.id;
      bootstrapThreadId = existingThread.id;
    }
  }

  return {
    ...(bootstrapProjectId ? { bootstrapProjectId } : {}),
    ...(bootstrapThreadId ? { bootstrapThreadId } : {}),
  } satisfies AutoBootstrapWelcomeTargets;
});

const resolveStartupBrowserTarget = Effect.gen(function* () {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const localUrl = `http://127.0.0.1:${serverConfig.port}`;
  const bindUrl =
    serverConfig.host && !isWildcardHost(serverConfig.host)
      ? `http://${formatHostForUrl(serverConfig.host)}:${serverConfig.port}`
      : localUrl;
  const baseTarget = serverConfig.devUrl?.toString() ?? bindUrl;
  return serverConfig.mode === "desktop"
    ? baseTarget
    : yield* serverAuth.issueStartupPairingUrl(baseTarget);
});

export const runBrowserStartupAccess = <E, R>(
  config: Pick<ServerConfig.ServerConfig["Service"], "mode" | "noBrowser">,
  access: Effect.Effect<void, E, R>,
): Effect.Effect<void, E, R> => (config.mode === "web" && config.noBrowser ? Effect.void : access);

const maybeOpenBrowser = (target: string) =>
  Effect.gen(function* () {
    const serverConfig = yield* ServerConfig.ServerConfig;
    if (serverConfig.noBrowser) {
      return;
    }
    const externalLauncher = yield* ExternalLauncher.ExternalLauncher;

    yield* externalLauncher.launchBrowser(target).pipe(
      Effect.catch(() =>
        Effect.logInfo("browser auto-open unavailable", {
          hint: `Open ${target} in your browser.`,
        }),
      ),
    );
  });

const runStartupPhase = <A, E, R>(phase: string, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.annotateSpans({ "startup.phase": phase }),
    Effect.withSpan(`server.startup.${phase}`),
  );

/**
 * What the server prints once it listens. Under the service launcher that
 * output is the service log, a file another local user may read: no startup
 * token and no pairing URL, and no startup credential is issued (1736 AC-10);
 * `pair --owner` gives the owner a one-time link instead.
 */
export const presentStartupAccess = Effect.fn("presentStartupAccess")(function* (
  managedByServiceLauncher: boolean,
) {
  const serverConfig = yield* ServerConfig.ServerConfig;
  if (managedByServiceLauncher) {
    yield* runStartupPhase(
      "service.output",
      resolveServeConnectionString.pipe(
        Effect.flatMap((connectionString) =>
          Console.log(formatServiceServeOutput(connectionString)),
        ),
      ),
    );
  } else if (serverConfig.startupPresentation === "headless") {
    yield* Effect.logDebug("startup phase: headless access info");
    const accessInfo = yield* issueHeadlessServeAccessInfo();
    yield* runStartupPhase("headless.output", Console.log(formatHeadlessServeOutput(accessInfo)));
  } else {
    yield* Effect.logDebug("startup phase: browser open check");
    yield* runBrowserStartupAccess(
      serverConfig,
      Effect.gen(function* () {
        const startupBrowserTarget = yield* resolveStartupBrowserTarget;
        if (serverConfig.mode !== "desktop") {
          yield* Effect.logInfo("Authentication required. Open Persi using the pairing URL.").pipe(
            Effect.annotateLogs({ pairingUrl: startupBrowserTarget }),
          );
        }
        yield* runStartupPhase("browser.open", maybeOpenBrowser(startupBrowserTarget));
      }),
    );
  }
});

interface StartupOptions {
  readonly activate?: Effect.Effect<void>;
  readonly awaitAuxiliaryParked?: Effect.Effect<void>;
  readonly abort?: (error: ServerRuntimeStartupError) => Effect.Effect<void>;
}

export const startEffectWorkerWithRelay = Effect.fn(
  "ServerRuntimeStartup.startEffectWorkerWithRelay",
)(function* <WorkerContext, RelayContext>(input: {
  readonly runWorker: Effect.Effect<void, never, WorkerContext>;
  readonly startRelay: Effect.Effect<void, never, RelayContext>;
  readonly workerFiberRef: Ref.Ref<Fiber.Fiber<void, never> | null>;
}) {
  const workerFiber = yield* forkParkedFiber(input.runWorker);
  yield* Ref.set(input.workerFiberRef, workerFiber);
  yield* input.startRelay.pipe(
    Effect.onExit((exit) => {
      if (Exit.isSuccess(exit)) {
        return Effect.void;
      }
      return Ref.getAndSet(input.workerFiberRef, null).pipe(
        Effect.flatMap((ownedWorkerFiber) =>
          ownedWorkerFiber === null
            ? Effect.void
            : Fiber.interrupt(ownedWorkerFiber).pipe(Effect.asVoid),
        ),
      );
    }),
  );
});

/** How often `resumeAfterHoldReleases` looks for a hold that ended. */
export const HOLD_RELEASE_POLL_MS = 10_000;

/**
 * A hold that ends while this process keeps running (Cancel update, its time
 * limit, an agent pass that installed nothing, a drain cut off) is followed by
 * no restart, so startup never continues the turns its drain stopped. After a
 * hold ends, once the update is over (not held or gated, no drain under way,
 * and no install request still waiting: between two drains of one update the
 * hold can lapse while the request waits), continue them the way a restart
 * would. The pass runs under `exclusive`, which a drain waits for. Continuations
 * are keyed by run, so a turn is continued once; one a later drain cancels is
 * continued again by the next pass or restart.
 */
export function resumeAfterHoldReleases<E, R>(input: {
  readonly releaseCount: Effect.Effect<number>;
  /** Held, gated or draining. */
  readonly updateUnderway: Effect.Effect<boolean>;
  readonly installRequestOpen: Effect.Effect<boolean>;
  readonly exclusive: <A, E2, R2>(effect: Effect.Effect<A, E2, R2>) => Effect.Effect<A, E2, R2>;
  readonly resumeAfterUpdate: Effect.Effect<void, E, R>;
  readonly pollMs?: number;
}): Effect.Effect<never, never, R> {
  const pollMs = input.pollMs ?? HOLD_RELEASE_POLL_MS;
  let handled = 0;
  // Failed passes in a row, and the looks to skip before the next try: a
  // failure that persists is tried again further apart, up to about 32 looks.
  let failures = 0;
  let skip = 0;
  const pass = Effect.gen(function* () {
    if (skip > 0) {
      skip -= 1;
      return;
    }
    const count = yield* input.releaseCount;
    if (count === handled) return;
    if ((yield* input.updateUnderway) || (yield* input.installRequestOpen)) return;
    yield* input.exclusive(
      Effect.gen(function* () {
        // A drain that started while this waited for the pass slot.
        if (yield* input.updateUnderway) return;
        yield* Effect.logInfo("Resuming threads after an update hold ended without a restart", {
          releases: count,
        });
        yield* input.resumeAfterUpdate;
        // Counted only once it worked: a failed pass runs again on a later look.
        handled = count;
        failures = 0;
      }),
    );
  });
  return pass.pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
      failures += 1;
      skip = Math.min(2 ** (failures - 1), 32) - 1;
      return Effect.logWarning("Resuming threads after an update hold ended failed", {
        cause,
        failures,
      });
    }),
    Effect.andThen(Effect.sleep(Duration.millis(pollMs))),
    Effect.forever,
  );
}

/**
 * Whether startup takes the update gate path, and what it waits for there.
 * Held (an install gate, or a hold carried across the helper's database
 * restart, see `carriedHoldFor`): no turn resumes and no agent starts. M4,
 * 2026-10-28: a service the helper restarted while held saw neither, resumed
 * the interrupted turn, started three Codex clients and the install never
 * applied. An open install request alone never gates: a normal-mode request,
 * or a forced one whose hold was not carried, starts as before. Once gated, the
 * wait ends when the service is neither held nor gated and no install request
 * is open.
 */
export function startupUpdateGate(input: {
  readonly isHeld: Effect.Effect<boolean>;
  readonly awaitReleased: Effect.Effect<void>;
  readonly installRequestOpen: Effect.Effect<boolean>;
  readonly pollMs?: number;
}): Effect.Effect<{ readonly held: boolean; readonly awaitReleased: Effect.Effect<void> }> {
  const pollMs = input.pollMs ?? HOLD_RELEASE_POLL_MS;
  const awaitReleased = Effect.gen(function* () {
    while (true) {
      yield* input.awaitReleased;
      if (!(yield* input.installRequestOpen)) return;
      yield* Effect.sleep(Duration.millis(pollMs));
    }
  });
  return Effect.gen(function* () {
    return { held: yield* input.isHeld, awaitReleased } as const;
  });
}

export function runOrderedV2StartupPhases<
  Import,
  Recovery,
  Bootstrap,
  ImportError,
  RecoveryError,
  DelegationError,
  WorkerError,
  BootstrapError,
  ImportContext,
  RecoveryContext,
  DelegationContext,
  WorkerContext,
  BootstrapContext,
  ResumeError = never,
>(input: {
  readonly importLegacyShells: Effect.Effect<Import, ImportError, ImportContext>;
  readonly recover: Effect.Effect<Recovery, RecoveryError, RecoveryContext>;
  /** Settles delegated tasks whose runs recovery just terminalized. */
  readonly recoverDelegatedTasks: Effect.Effect<void, DelegationError, DelegationContext>;
  readonly startEffectWorker: Effect.Effect<void, WorkerError, WorkerContext>;
  readonly autoBootstrap: Effect.Effect<Bootstrap, BootstrapError, BootstrapContext>;
  /**
   * Set when the service starts behind a live update install gate. The update
   * helper is then proving that history did not change, and any write rolls
   * the update back, so startup only reconciles. Once the gate opens it resumes
   * update-interrupted threads, recovers delegated tasks and only then starts the
   * effect worker, keeping the ungated order so a continued turn never races the
   * delivery of its children's results.
   */
  readonly updateGate?: {
    readonly reconcile: Effect.Effect<Recovery, RecoveryError, RecoveryContext>;
    readonly resumeAfterUpdate: Effect.Effect<void, ResumeError, RecoveryContext>;
    readonly awaitReleased: Effect.Effect<void>;
    /** Called when the deferred worker cannot start, as a failed startup would be. */
    readonly onWorkerStartFailure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
  };
}) {
  return Effect.gen(function* () {
    yield* input.importLegacyShells;
    const gate = input.updateGate;
    if (gate === undefined) {
      const recovery = yield* input.recover;
      yield* input.recoverDelegatedTasks;
      yield* input.startEffectWorker;
      const bootstrap = yield* input.autoBootstrap;
      return { recovery, bootstrap } as const;
    }
    const recovery = yield* gate.reconcile;
    // Runs in the background, tied to the server's lifetime. Each recovery step
    // is independent, so one failing does not skip the next.
    yield* Effect.gen(function* () {
      yield* gate.awaitReleased;
      yield* gate.resumeAfterUpdate.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Resuming threads after the update failed", { cause }),
        ),
      );
      yield* input.recoverDelegatedTasks.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Delegated-task recovery after the update failed", { cause }),
        ),
      );
      yield* input.startEffectWorker.pipe(Effect.catchCause(gate.onWorkerStartFailure));
    }).pipe(Effect.forkScoped);
    const bootstrap = yield* input.autoBootstrap;
    return { recovery, bootstrap } as const;
  });
}

const make = (options?: StartupOptions) =>
  Effect.gen(function* () {
    const serverConfig = yield* ServerConfig.ServerConfig;
    const keybindings = yield* Keybindings.Keybindings;
    const legacyV1ThreadImporter = yield* LegacyV1ThreadImporter.LegacyV1ThreadImporter;
    const providerRuntimeRecovery = yield* ProviderRuntimeRecovery.ProviderRuntimeRecoveryService;
    const updateHold = yield* ServiceUpdateHold.optional;
    const holdService = yield* Effect.serviceOption(ServiceUpdateHold.ServiceUpdateHold);
    const closedQuestions = yield* Effect.serviceOption(
      ServiceUpdateClosedQuestions.ServiceUpdateClosedQuestions,
    );
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const agentAwarenessRelay = yield* AgentAwarenessRelay.AgentAwarenessRelay;
    const lifecycleEvents = yield* ServerLifecycleEvents.ServerLifecycleEvents;
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
    const crypto = yield* Crypto.Crypto;
    const launcher = yield* ServiceLauncherClient.ServiceLauncherClient;

    const commandGate = yield* makeCommandGate;
    const httpListening = yield* Deferred.make<void>();
    const effectWorkerFiber = yield* Ref.make<Fiber.Fiber<void, never> | null>(null);

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        yield* commandGate.failCommandReady(
          new ServerRuntimeStartupError({
            mode: serverConfig.mode,
            host: serverConfig.host ?? null,
            port: serverConfig.port,
            cause: "Server runtime is shutting down.",
          }),
        );
        const workerFiber = yield* Ref.getAndSet(effectWorkerFiber, null);
        if (workerFiber !== null) {
          yield* Fiber.interrupt(workerFiber).pipe(Effect.ignore);
        }
        yield* providerRuntimeRecovery.prepareForShutdown.pipe(
          Effect.ensuring(providerSessions.shutdown),
        );
        const reconciliation = yield* providerRuntimeRecovery.reconcile("shutdown");
        yield* Effect.logInfo("V2 orchestration shutdown reconciliation completed", reconciliation);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("V2 orchestration shutdown reconciliation failed", {
            cause: Cause.pretty(cause),
          }),
        ),
      ),
    );

    const startup = Effect.gen(function* () {
      yield* Effect.logDebug("startup phase: starting keybindings runtime");
      yield* runStartupPhase(
        "keybindings.start",
        keybindings.start.pipe(
          Effect.catch((error) =>
            Effect.logWarning("failed to start keybindings runtime", {
              path: error.configPath,
              detail: error.detail,
              cause: error.cause,
            }),
          ),
        ),
      );

      yield* Effect.logDebug("startup phase: starting server settings runtime");
      yield* runStartupPhase(
        "settings.start",
        serverSettings.start.pipe(
          Effect.catch((error) =>
            Effect.logWarning("failed to start server settings runtime", {
              path: error.settingsPath,
              operation: error.operation,
              providerInstanceId: error.providerInstanceId,
              environmentVariable: error.environmentVariable,
              cause: error.cause,
            }),
          ),
        ),
      );

      const welcomeBase = yield* resolveWelcomeBase;
      const environment = yield* serverEnvironment.getDescriptor;
      const legacyMigrationThreadCount = yield* legacyV1ThreadImporter.pendingThreadCount;
      if (legacyMigrationThreadCount > 0) {
        yield* lifecycleEvents.publish({
          version: 1,
          type: "legacyThreadMigration",
          payload: {
            status: "running",
            totalThreadCount: legacyMigrationThreadCount,
          },
        });
      }
      const startupGate = yield* startupUpdateGate({
        isHeld: updateHold.isHeld,
        awaitReleased: updateHold.awaitReleased,
        installRequestOpen: Option.isSome(holdService)
          ? holdService.value.installRequestOpen
          : Effect.succeed(false),
      });
      const heldForUpdate = startupGate.held;
      if (heldForUpdate) {
        yield* Effect.logInfo("Starting behind an update hold or gate; deferring update resume");
      }
      const { recovery, bootstrap: bootstrapTargets } = yield* runOrderedV2StartupPhases({
        importLegacyShells: runStartupPhase(
          "orchestration-v2.legacy-v1.import-shells",
          legacyV1ThreadImporter.reconcileShells.pipe(
            Effect.tap((summary) =>
              summary.importedThreadCount === 0
                ? Effect.void
                : Effect.logInfo("Imported legacy v1 thread shells", summary),
            ),
          ),
        ),
        recover: runStartupPhase("orchestration-v2.recovery", providerRuntimeRecovery.recover),
        ...(heldForUpdate
          ? {
              updateGate: {
                reconcile: runStartupPhase(
                  "orchestration-v2.recovery",
                  providerRuntimeRecovery.reconcile("startup"),
                ),
                resumeAfterUpdate: runStartupPhase(
                  "orchestration-v2.recovery.resume-after-update",
                  providerRuntimeRecovery.resumeAfterUpdate,
                ),
                awaitReleased: startupGate.awaitReleased,
                onWorkerStartFailure: (cause) => {
                  const error = new ServerRuntimeStartupError({
                    mode: serverConfig.mode,
                    host: serverConfig.host ?? null,
                    port: serverConfig.port,
                    cause,
                  });
                  return Effect.logError("effect worker failed to start after the update", {
                    cause: Cause.pretty(cause),
                  }).pipe(Effect.andThen(options?.abort?.(error) ?? Effect.void));
                },
              },
            }
          : {}),
        recoverDelegatedTasks: runStartupPhase(
          "orchestration-v2.delegated-tasks.recover",
          orchestrator.recoverDelegatedTasks,
        ),
        startEffectWorker: runStartupPhase(
          "orchestration-v2.effect-worker.start",
          startEffectWorkerWithRelay({
            runWorker: EffectWorker.runDaemon,
            startRelay: agentAwarenessRelay.start(),
            workerFiberRef: effectWorkerFiber,
          }),
        ),
        autoBootstrap: (serverConfig.autoBootstrapProjectFromCwd
          ? runStartupPhase(
              "welcome.autobootstrap",
              resolveAutoBootstrapWelcomeTargets.pipe(Effect.provideService(Crypto.Crypto, crypto)),
            )
          : Effect.succeed({})
        ).pipe(Effect.map((targets): AutoBootstrapWelcomeTargets => targets)),
      });
      yield* Effect.logInfo("V2 orchestration recovery completed", recovery);
      if (Option.isSome(holdService)) {
        const store = closedQuestions;
        yield* resumeAfterHoldReleases({
          releaseCount: holdService.value.releaseCount,
          updateUnderway: Effect.gen(function* () {
            if (yield* holdService.value.isHeld) return true;
            return Option.isSome(store) ? yield* store.value.isDraining : false;
          }),
          installRequestOpen: holdService.value.installRequestOpen,
          exclusive: (effect) => (Option.isSome(store) ? store.value.reopening(effect) : effect),
          resumeAfterUpdate: providerRuntimeRecovery.resumeAfterUpdate,
        }).pipe(Effect.forkScoped);
      }
      // Runs after activation: the status check fetches every enabled project's
      // remote, and awaiting it here held command readiness for that long.
      yield* runStartupPhase(
        "projects.refresh-upstreams",
        Effect.gen(function* () {
          const projects = yield* (yield* ProjectStore.ProjectStoreV2).listShells();
          const settings = yield* serverSettings.getSettings;
          yield* refreshProjectUpstreams(projects, settings);
        }),
      ).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Failed to load projects for upstream refresh", { cause }),
        ),
        forkParked,
      );
      // Projects from before workspace settings save the coordinator model they already
      // name (their thread's or their defaults'). Parked, so it never holds readiness.
      yield* runStartupPhase(
        "projects.normalize-settings",
        normalizeProjects().pipe(
          Effect.tap((summary) =>
            summary.normalized === 0 && summary.conflict === 0 && summary.failed === 0
              ? Effect.void
              : Effect.logInfo("Normalized existing project settings", summary),
          ),
          // Then, once providers are known, Opus 5.5 with Thinking on for every project
          // and coordinator that names no model or options of its own.
          Effect.andThen(normalizeProjectModelDefaultsWhenReady()),
          Effect.tap((summary) =>
            summary === null ||
            (summary.defaultModel === 0 &&
              summary.coordinatorOptions === 0 &&
              summary.conflict === 0 &&
              summary.failed === 0)
              ? Effect.void
              : Effect.logInfo("Set default models of existing projects", summary),
          ),
        ),
      ).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logWarning("Failed to normalize project settings", {
                cause: Cause.pretty(cause),
              }),
        ),
        forkParked,
      );

      // A personal assistant still called by an earlier default name ("Aide") takes the
      // current one; a name the person chose stays. Parked, so it never holds readiness.
      yield* runStartupPhase(
        "projects.rename-default-assistant",
        renameLegacyDefaultAssistants().pipe(
          Effect.tap((summary) =>
            summary.renamed === 0 && summary.failed === 0
              ? Effect.void
              : Effect.logInfo("Renamed default-named personal assistants", summary),
          ),
        ),
      ).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logWarning("Failed to rename default-named personal assistants", {
                cause: Cause.pretty(cause),
              }),
        ),
        forkParked,
      );

      const importPendingTranscripts = legacyV1ThreadImporter.importPendingTranscripts.pipe(
        Effect.tap((summary) =>
          summary.importedThreadCount === 0
            ? Effect.void
            : Effect.logInfo("Hydrated legacy v1 thread transcripts", summary),
        ),
      );
      yield* (
        legacyMigrationThreadCount > 0
          ? importPendingTranscripts.pipe(
              Effect.tap(() =>
                lifecycleEvents.publish({
                  version: 1,
                  type: "legacyThreadMigration",
                  payload: {
                    status: "complete",
                    totalThreadCount: legacyMigrationThreadCount,
                  },
                }),
              ),
            )
          : importPendingTranscripts
      ).pipe(forkParked);

      yield* forkParked(
        Effect.gen(function* () {
          yield* Effect.logDebug("startup phase: recording startup heartbeat");
          yield* recordStartupHeartbeat.pipe(
            Effect.annotateSpans({ "startup.phase": "heartbeat.record" }),
            Effect.withSpan("server.startup.heartbeat.record"),
            Effect.ignoreCause({ log: true }),
          );
          yield* presentStartupAccess(launcher.managed);
        }),
      );

      yield* Effect.logDebug("startup phase: waiting for http listener");
      yield* runStartupPhase("http.wait", Deferred.await(httpListening));
      yield* runStartupPhase(
        "auxiliary-roots.parked",
        options?.awaitAuxiliaryParked ?? Effect.void,
      );

      const updateOutcome = yield* launcher.prepareTrial;
      // Once committed, the shell launchers follow the version the service now runs.
      yield* repointShellLaunchersAfterServiceUpdate({
        baseDir: serverConfig.baseDir,
        outcome: updateOutcome,
      });
      // The switch is durable and this server is healthy: old app versions can go. Runs on every
      // start of a service-managed server, so a machine that piled them up is cleaned once.
      if (launcher.managed) {
        yield* withPinnedRuntimeInstallLock(
          pruneRuntimeVersionsLogged({
            baseDir: serverConfig.baseDir,
            reason: updateOutcome?.status === "committed" ? "after-update" : "startup",
          }),
        ).pipe(Effect.forkScoped);
      }
      // The tools this machine runs agents with also work in a new Terminal window.
      if (serverConfig.mode === "desktop" || launcher.managed) {
        yield* keepTerminalCommandsReachable(serverConfig.baseDir).pipe(
          Effect.provideService(ServerSettings.ServerSettingsService, serverSettings),
          Effect.forkScoped,
        );
      }

      yield* Effect.logDebug("startup phase: publishing welcome event", {
        environmentId: environment.environmentId,
        cwd: welcomeBase.cwd,
        projectName: welcomeBase.projectName,
        bootstrapProjectId: bootstrapTargets.bootstrapProjectId,
        bootstrapThreadId: bootstrapTargets.bootstrapThreadId,
      });
      yield* runStartupPhase(
        "welcome.publish",
        lifecycleEvents.publish({
          version: 1,
          type: "welcome",
          payload: {
            environment,
            ...welcomeBase,
            ...bootstrapTargets,
          },
        }),
      );

      yield* options?.activate ?? Effect.void;
      yield* Effect.logDebug("Accepting commands");
      yield* commandGate.signalCommandReady;
      yield* Effect.logDebug("startup phase: publishing ready event");
      yield* runStartupPhase(
        "ready.publish",
        lifecycleEvents.publish({
          version: 1,
          type: "ready",
          payload: {
            at: DateTime.formatIso(yield* DateTime.now),
            environment,
            ...(updateOutcome === undefined ? {} : { updateOutcome }),
          },
        }),
      );
      yield* Effect.logDebug("startup phase: complete");
      yield* flushCompileCache;
    }).pipe(
      Effect.annotateSpans({
        "server.mode": serverConfig.mode,
        "server.port": serverConfig.port,
        "server.host": serverConfig.host ?? "default",
      }),
      Effect.withSpan("server.startup", { kind: "server", root: true }),
    );

    yield* Effect.forkScoped(
      Effect.exit(startup).pipe(
        Effect.flatMap((startupExit) => {
          if (Exit.isSuccess(startupExit)) return Effect.void;
          const error = new ServerRuntimeStartupError({
            mode: serverConfig.mode,
            host: serverConfig.host ?? null,
            port: serverConfig.port,
            cause: startupExit.cause,
          });
          return Effect.logError("server runtime startup failed", {
            cause: Cause.pretty(startupExit.cause),
          }).pipe(
            Effect.andThen(commandGate.failCommandReady(error)),
            Effect.andThen(options?.abort?.(error) ?? Effect.void),
          );
        }),
      ),
    );

    return {
      awaitCommandReady: commandGate.awaitCommandReady,
      markHttpListening: Deferred.succeed(httpListening, undefined),
      enqueueCommand: commandGate.enqueueCommand,
    } satisfies ServerRuntimeStartup["Service"];
  });

export const layerWithOptions = (options?: StartupOptions) =>
  Layer.effect(ServerRuntimeStartup, make(options));
