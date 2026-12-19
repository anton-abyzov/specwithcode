import { withAgentDeviceEnvironment } from "../../mcp/McpProviderSession.ts";
import {
  AntigravitySettings,
  ProviderDriverKind,
  ProviderSetupError,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { resolveSelfInvocation } from "@specweave-studio/shared/nodeRuntime";
import {
  NodeRuntimeUnavailableError,
  nodeRuntimeUnavailableMessage,
} from "@specweave-studio/shared/nodeRuntime";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Clock from "effect/Clock";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { AvailableCommand, SessionConfigOption } from "@specweave-studio/effect-acp/compat";
import type { ServerProviderUsageLimits } from "@specweave-studio/contracts";
import {
  ANTIGRAVITY_USAGE_MIN_VERSION,
  parseAntigravityUsageJson,
  supportsAntigravityUsageCommand,
} from "../antigravityUsageLimits.ts";
import type { AcpError } from "@specweave-studio/effect-acp/errors";
import { makeUnavailableUsageLimits } from "../providerUsageLimits.ts";

import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { collectUint8StreamText } from "../../stream/collectUint8StreamText.ts";
import {
  isAntigravityTextGenerationAvailable,
  makeAntigravityTextGeneration,
} from "../../textGeneration/AntigravityTextGeneration.ts";
import {
  ANTIGRAVITY_CLI_SIGN_IN_MESSAGE,
  makeAntigravityAuth,
  type AntigravityAuth,
} from "../AntigravityAuth.ts";
import * as AntigravityInstallation from "../AntigravityInstallation.ts";
import {
  ANTIGRAVITY_PERSONAL_AUTH,
  antigravityAuthConfigIssue,
  antigravityAuthLabel,
  antigravityAuthUsesBrowser,
  buildAntigravityAcpSpawnInput,
  isAntigravitySignInRequiredError,
  prepareAntigravityProfile,
  resolveAntigravityInstanceDirectories,
  backupAntigravityProfile,
  type AntigravityAuthConfig,
  type AntigravityLauncher,
} from "../antigravityAuthSupport.ts";
import {
  makeAntigravityAcpRuntime,
  type AntigravityAcpRuntimeInput,
} from "../acp/AntigravityAcpSupport.ts";
import type {
  AcpSessionRuntime,
  AcpSessionRuntimeStartResult,
  AcpSpawnInput,
} from "../acp/AcpSessionRuntime.ts";
import type { ServerProviderDraft } from "../providerSnapshot.ts";
import {
  removeAntigravityRuntimeTempDirs,
  removeAntigravitySessionFiles,
} from "../acp/AntigravitySessionFiles.ts";
import * as IdAllocator from "../../orchestration-v2/IdAllocator.ts";
import * as ProviderContinuationRequests from "../../orchestration-v2/ProviderContinuationRequests.ts";
import { makeAntigravityAdapterV2 } from "../../orchestration-v2/Adapters/AntigravityAdapterV2.ts";
import { makeAcpNativeLoggerFactory } from "../acp/AcpNativeLogging.ts";
import { ProviderDriverError } from "../Errors.ts";
import { makeAntigravityProvider } from "../AntigravityProvider.ts";
import * as ProviderEventLoggers from "../ProviderEventLoggers.ts";
import * as ModelManifest from "../ModelManifest.ts";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "../ProviderDriver.ts";
import { mergeProviderInstanceEnvironment } from "../ProviderInstanceEnvironment.ts";
import { withInstanceIdentity } from "./instanceIdentity.ts";
import { discoverAntigravitySkills, resolveAntigravityUserHome } from "./AntigravitySkills.ts";
import { withGitHubSpawnEnvironment } from "../../sourceControl/gitHubSpawnEnvironment.ts";

/** A quota reading younger than this answers a demand for fresh usage. */
export const ANTIGRAVITY_USAGE_FRESH_MS = 5 * 60_000;

const DRIVER = ProviderDriverKind.make("antigravity");
const decodeSettings = Schema.decodeSync(AntigravitySettings);
const isNodeRuntimeUnavailableError = Schema.is(NodeRuntimeUnavailableError);

export type AntigravityDriverEnv =
  | AntigravityInstallation.AntigravityInstallation
  | BackgroundPolicy.BackgroundPolicy
  | ChildProcessSpawner.ChildProcessSpawner
  | Crypto.Crypto
  | FileSystem.FileSystem
  | IdAllocator.IdAllocatorV2
  | ModelManifest.ModelManifest
  | Path.Path
  | ProviderEventLoggers.ProviderEventLoggers
  | ServerConfig.ServerConfig
  | ServerSettings.ServerSettingsService;

/** Each instance owns its Google profile. Executable releases are shared by the environment. */
export const AntigravityDriver: ProviderDriver<AntigravitySettings, AntigravityDriverEnv> = {
  driverKind: DRIVER,
  metadata: { displayName: "Antigravity", supportsMultipleInstances: true },
  configSchema: AntigravitySettings,
  defaultConfig: () => decodeSettings({}),
  create: ({ instanceId, displayName, accentColor, environment, enabled, config }) =>
    Effect.gen(function* () {
      const crypto = yield* Crypto.Crypto;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const selfInvocation = yield* resolveSelfInvocation();
      const installation = yield* AntigravityInstallation.AntigravityInstallation;
      const loggers = yield* ProviderEventLoggers.ProviderEventLoggers;
      const modelManifest = yield* ModelManifest.ModelManifest;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const continuationRequests = yield* ProviderContinuationRequests.ProviderContinuationRequests;
      const makeNativeLogger = yield* makeAcpNativeLoggerFactory();
      const settings = { ...config, enabled } satisfies AntigravitySettings;
      const processEnvironment = mergeProviderInstanceEnvironment(environment);
      const platform = yield* HostProcessPlatform;
      const userHome = resolveAntigravityUserHome(platform, processEnvironment);
      // Only a configured path named like the CLI selects it, so the name
      // decides sign-in and sign-out without starting anything. A program of
      // that name with a bundle harness beside it errs toward never signing
      // the machine out.
      const launcher: AntigravityLauncher = AntigravityInstallation.isAntigravityCliName(
        platform,
        path.basename(settings.binaryPath.trim()),
      )
        ? "cli"
        : "bundle";
      // The CLI signs in with the machine's Google account only. Settings left
      // from a bundle setup (an API key, a GCP project) must never reach agy,
      // where a key could bill per token.
      const auth: AntigravityAuthConfig =
        launcher === "cli"
          ? ANTIGRAVITY_PERSONAL_AUTH
          : {
              authMethod: settings.authMethod,
              apiKey: settings.apiKey,
              gcpProject: settings.gcpProject,
              gcpLocation: settings.gcpLocation,
            };
      const authConfigIssue = antigravityAuthConfigIssue(auth);
      // Session modes follow the program that actually started.
      let runtimeLauncher = launcher;
      // The CLI's quota command, set when a CLI session is prepared. Its
      // content depends only on this instance, so the latest one serves all.
      let cliUsageCommand: Omit<AcpSpawnInput, "cwd"> | undefined;
      const directories = yield* resolveAntigravityInstanceDirectories(
        serverConfig.stateDir,
        instanceId,
      ).pipe(
        Effect.provideService(Crypto.Crypto, crypto),
        Effect.provideService(Path.Path, path),
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: DRIVER,
              instanceId,
              detail: "Could not resolve the Antigravity profile directory.",
              cause,
            }),
        ),
      );
      const profileDirectory = directories.profile;
      // No process of this instance exists yet, so every runtime temp
      // directory it owns is an orphan from a killed server. Older builds
      // unpacked inside the profile.
      for (const directory of [
        directories.runtimeTemp,
        path.join(profileDirectory, "antigravity-acp", "tmp"),
      ]) {
        yield* removeAntigravityRuntimeTempDirs(directory).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
        );
      }
      const continuationIdentity = defaultProviderContinuationIdentity({
        driverKind: DRIVER,
        instanceId,
      });
      const stampIdentity = withInstanceIdentity({
        instanceId,
        driverKind: DRIVER,
        displayName,
        accentColor,
        continuationGroupKey: continuationIdentity.continuationKey,
      });
      // Google returns every model the account can use, including older
      // Gemini generations. The manifest names the current ones so the picker
      // folds the rest under its legacy section, as it does for Codex.
      const classifyModels = (draft: ServerProviderDraft) =>
        modelManifest.current.pipe(
          Effect.map((manifest) =>
            stampIdentity(ModelManifest.applyModelManifest(draft, manifest, DRIVER)),
          ),
        );

      const makeRuntime = Effect.fn("AntigravityDriver.makeRuntime")(function* (
        input: Omit<AntigravityAcpRuntimeInput, "spawn" | "childProcessSpawner">,
      ): Effect.fn.Return<
        AcpSessionRuntime["Service"],
        AcpError | ProviderSetupError,
        Scope.Scope
      > {
        if (authConfigIssue !== null) {
          return yield* new ProviderSetupError({
            instanceId,
            operation: "configure",
            detail: authConfigIssue,
          });
        }
        const executable = yield* installation
          .acquire(settings.binaryPath, processEnvironment)
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderSetupError({
                  instanceId,
                  operation: "resolve",
                  detail: cause.detail,
                  cause,
                }),
            ),
          );
        runtimeLauncher = executable.launcher;
        const profile = yield* prepareAntigravityProfile({
          profileDirectory,
          launcher: executable.launcher,
          baseEnv: processEnvironment,
          auth,
          userHome,
          tempDirectory: directories.runtimeTemp,
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.mapError((cause) =>
            isNodeRuntimeUnavailableError(cause.cause)
              ? new ProviderSetupError({
                  instanceId,
                  operation: "start",
                  detail: nodeRuntimeUnavailableMessage("Antigravity sign-in"),
                  cause,
                })
              : cause,
          ),
        );
        // Each process unpacks into its own directory that dies with the
        // runtime scope, after the child is killed. A shared directory would
        // let one session's teardown delete files a sibling still reads.
        // Removal is best effort: a handle can outlive the kill on Windows,
        // and the sweep on the next driver start reclaims what is left.
        const runtimeTempDirectory = yield* Effect.acquireRelease(
          fileSystem.makeTempDirectory({ directory: profile.tempDirectory, prefix: "run-" }).pipe(
            Effect.mapError(
              (cause) =>
                new ProviderSetupError({
                  instanceId,
                  operation: "start",
                  detail: "Could not create an Antigravity runtime temp directory.",
                  cause,
                }),
            ),
          ),
          (directory) =>
            fileSystem
              .remove(directory, { recursive: true, force: true })
              .pipe(
                Effect.catch(() =>
                  Effect.logWarning("Could not remove an Antigravity runtime temp directory."),
                ),
              ),
        );
        if (executable.launcher === "cli") {
          // `agy usage` takes no --gemini-dir: quota belongs to the machine's
          // sign-in, which the CLI reaches through HOME as a session does.
          // The profile's own temp folder outlives this runtime's, and the
          // command reads no workspace.
          const { cwd: _cwd, ...usage } = buildAntigravityAcpSpawnInput({
            installation: executable,
            profile,
            cwd: profile.geminiHome,
            baseEnv: processEnvironment,
            auth,
          });
          // Its log goes to the profile, or every read leaves one in the
          // person's own CLI folder.
          cliUsageCommand = {
            ...usage,
            args: [
              "--log-file",
              path.join(profile.dataDirectory, "log", "usage.log"),
              "usage",
              "--json",
            ],
          };
        }
        const runtime = yield* makeAntigravityAcpRuntime({
          ...input,
          authMethod: auth.authMethod,
          launcher: executable.launcher,
          childProcessSpawner: spawner,
          spawn: buildAntigravityAcpSpawnInput({
            installation: executable,
            profile,
            cwd: input.cwd,
            baseEnv: withGitHubSpawnEnvironment(
              {
                ...withAgentDeviceEnvironment(processEnvironment, input),
                ...input.agentEnvironment,
              },
              input.repositoryToken,
            ),
            auth,
            runtimeTempDirectory,
          }),
        }).pipe(Effect.provideService(Crypto.Crypto, crypto));
        return {
          ...runtime,
          start: () =>
            runtime
              .start()
              .pipe(
                Effect.tapError((cause): Effect.Effect<void> =>
                  input.onAuthorizationUrl === undefined && isAntigravitySignInRequiredError(cause)
                    ? provider.onAuthRequired
                    : Effect.void,
                ),
              ),
        };
      });

      const makeDisposableRuntime = Effect.fn("AntigravityDriver.makeDisposableRuntime")(function* (
        input: Pick<AntigravityAcpRuntimeInput, "onAuthorizationUrl">,
      ) {
        const cwd = yield* fileSystem
          .makeTempDirectoryScoped({ prefix: "studio-antigravity-setup-" })
          .pipe(
            Effect.mapError(
              () =>
                new ProviderSetupError({
                  instanceId,
                  operation: "start",
                  detail: "Could not create an Antigravity setup workspace.",
                }),
            ),
          );
        let sessionId: string | undefined;
        yield* Effect.addFinalizer(() =>
          removeAntigravitySessionFiles({
            profileDirectory,
            sessionId,
            cwd,
          }).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.provideService(Path.Path, path),
          ),
        );
        const runtime = yield* makeRuntime({
          cwd,
          clientInfo: { name: "studio-code-provider-setup", version: "0.0.0" },
          mcpServers: [],
          ...(input.onAuthorizationUrl ? { onAuthorizationUrl: input.onAuthorizationUrl } : {}),
        });
        return {
          ...runtime,
          start: () =>
            runtime.start().pipe(
              Effect.tap((started) =>
                Effect.sync(() => {
                  sessionId = started.sessionId;
                }),
              ),
            ),
        };
      });

      // Reads quota without a model turn. Any failure is "usage unknown".
      const readCliUsage = (command: Omit<AcpSpawnInput, "cwd">) =>
        Effect.gen(function* () {
          const child = yield* spawner.spawn(
            ChildProcess.make(command.command, command.args, {
              ...(command.env ? { env: command.env } : {}),
              extendEnv: command.extendEnv ?? true,
              shell: false,
              stdin: "ignore",
              // The timeout below waits for the kill; a child that ignores SIGTERM must not stall it.
              forceKillAfter: "1 second",
            }),
          );
          const [{ text: output, truncated }, , exitCode] = yield* Effect.all(
            [
              collectUint8StreamText({ stream: child.stdout, maxBytes: 1_048_576 }),
              child.stderr.pipe(Stream.runDrain),
              child.exitCode,
            ],
            { concurrency: "unbounded" },
          );
          if (Number(exitCode) !== 0 || truncated) return undefined;
          return parseAntigravityUsageJson(output, DateTime.formatIso(yield* DateTime.now));
        }).pipe(
          Effect.scoped,
          Effect.timeoutOption("10 seconds"),
          Effect.map(Option.getOrUndefined),
          Effect.orElseSucceed(() => undefined),
        );

      const publishCatalog = (
        started: AcpSessionRuntimeStartResult,
        runtime: Pick<AcpSessionRuntime["Service"], "getEvents" | "drainEvents" | "prompt">,
      ): Effect.Effect<void> =>
        Effect.gen(function* () {
          let commands: ReadonlyArray<AvailableCommand> | undefined;
          let configOptions: ReadonlyArray<SessionConfigOption> | undefined;
          const usageAdvertised = yield* Deferred.make<void>();
          let report = "";
          yield* Stream.runForEach(runtime.getEvents(), (event) => {
            if (event._tag === "EventStreamBarrier") {
              return Deferred.succeed(event.acknowledge, undefined).pipe(Effect.asVoid);
            }
            if (event._tag === "ConfigOptionsUpdated") configOptions = event.configOptions;
            if (event._tag === "ContentDelta") report = (report + event.text).slice(0, 32_769);
            if (event._tag === "AvailableCommandsUpdated") {
              commands = event.availableCommands;
              if (commands.some((command) => command.name === "usage")) {
                return Deferred.succeed(usageAdvertised, undefined).pipe(Effect.asVoid);
              }
            }
            return Effect.void;
          }).pipe(Effect.forkScoped);
          let quotaNote: string | undefined;
          let limits: ServerProviderUsageLimits | undefined;
          const readQuota = Effect.gen(function* () {
            yield* runtime.drainEvents;
            if (!antigravityAuthUsesBrowser(auth.authMethod)) {
              quotaNote = "Google reports quota only for a Google account sign-in, not an API key.";
              return undefined;
            }
            // The CLI reports quota through its own command, never a prompt.
            if (runtimeLauncher === "cli") {
              limits =
                (cliUsageCommand ? yield* readCliUsage(cliUsageCommand) : undefined) ??
                makeUnavailableUsageLimits({
                  checkedAt: DateTime.formatIso(yield* DateTime.now),
                  reason: "probeFailed",
                  message: "The Antigravity CLI did not report quota.",
                });
              return undefined;
            }
            if (!supportsAntigravityUsageCommand(started.initializeResult, true)) {
              quotaNote = `Antigravity agent ${started.initializeResult.agentInfo?.version ?? "of unknown version"} cannot report quota. Version ${ANTIGRAVITY_USAGE_MIN_VERSION.join(".")} or newer can.`;
              return undefined;
            }
            // Some agents announce commands after the session/new response.
            yield* Deferred.await(usageAdvertised).pipe(Effect.timeoutOption("2 seconds"));
            if (!commands?.some((command) => command.name === "usage")) {
              quotaNote = "This Antigravity session did not offer its /usage command.";
              return undefined;
            }
            report = "";
            const result = yield* runtime.prompt({ prompt: [{ type: "text", text: "/usage" }] });
            yield* runtime.drainEvents;
            return result.stopReason === "end_turn" && report.length <= 32_768 ? report : "";
          }).pipe(
            Effect.timeoutOrElse({ duration: "15 seconds", orElse: () => Effect.succeed("") }),
            Effect.orElseSucceed(() => ""),
          );
          yield* provider.onSessionStarted(
            started,
            undefined,
            readQuota.pipe(
              Effect.map((report) => ({
                ...(report !== undefined ? { report } : {}),
                ...(limits ? { limits } : {}),
                ...(quotaNote ? { quotaNote } : {}),
                ...(commands ? { commands } : {}),
                ...(configOptions ? { configOptions } : {}),
              })),
            ),
          );
        }).pipe(Effect.scoped);

      const authFlow: AntigravityAuth = yield* makeAntigravityAuth({
        instanceId,
        makeRuntime: makeDisposableRuntime,
        onAuthenticated: (started, runtime) =>
          provider.forgetAccountUsage.pipe(
            Effect.andThen(markCatalogRead),
            Effect.andThen(publishCatalog(started, runtime)),
          ),
        onSignedOut: Effect.suspend(() => provider.onSignedOut),
        usesBrowser: antigravityAuthUsesBrowser(auth.authMethod),
        launcher,
        resetProfile: Clock.currentTimeMillis.pipe(
          Effect.flatMap((at) =>
            backupAntigravityProfile({
              profile: profileDirectory,
              backupRoot: path.join(serverConfig.stateDir, "credential-backups"),
              instanceId,
              at: String(at),
            }),
          ),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
          Effect.mapError(
            (cause) =>
              new ProviderSetupError({
                instanceId,
                operation: "logout",
                detail:
                  "The saved Google sign-in could not be moved to a backup, so nothing changed.",
                cause,
              }),
          ),
        ),
      });

      // Kick the TTL-gated manifest refresh alongside the health check, as
      // Codex and Claude do. Without it an environment that only runs
      // Antigravity would keep classifying against a stale disk cache.
      // The probe must not spawn. The agent is a PyInstaller one-file bundle
      // that unpacks about 1 GB per launch, and the health check runs every
      // minute. Resolving the install on disk is enough to report installed
      // and version. The response below is synthetic: only agentInfo.version
      // is read from it. Sessions and manual refreshes still spawn.
      const probe = Effect.gen(function* () {
        yield* modelManifest.refreshInBackground;
        if (authConfigIssue !== null) {
          return yield* new ProviderSetupError({
            instanceId,
            operation: "configure",
            detail: authConfigIssue,
          });
        }
        const executable = yield* installation
          .resolve(settings.binaryPath, processEnvironment)
          .pipe(
            Effect.mapError(
              (cause) =>
                new ProviderSetupError({
                  instanceId,
                  operation: "resolve",
                  detail: cause.detail,
                  cause,
                }),
            ),
          );
        return {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: true,
            promptCapabilities: { image: true, audio: true, embeddedContext: true },
            sessionCapabilities: { list: {}, resume: {} },
          },
          authMethods: [{ id: "oauth-personal", name: "Log in with Google" }],
          agentInfo:
            executable.launcher === "cli"
              ? { name: "Antigravity ACP Server", version: executable.version ?? "unknown" }
              : {
                  name: "antigravity-acp",
                  title: "Google Antigravity",
                  version: executable.version ?? "unknown",
                },
        };
      });

      const provider = yield* makeAntigravityProvider(settings, {
        stampIdentity: classifyModels,
        probe,
        auth: {
          type: auth.authMethod,
          label:
            launcher === "cli"
              ? "Google account (Antigravity CLI)"
              : antigravityAuthLabel(auth.authMethod),
          freshSignIn: launcher === "bundle" && antigravityAuthUsesBrowser(auth.authMethod),
          launcher,
        },
        // A custom executable, or one a person put on PATH. An install made in
        // the app is announced by the install itself. The CLI is always a
        // configured path or name.
        installProbe: {
          command:
            launcher === "cli"
              ? settings.binaryPath.trim()
              : settings.binaryPath.trim() ||
                AntigravityInstallation.antigravityExecutableName(platform),
          environment: processEnvironment,
        },
        supportsTextGeneration: isAntigravityTextGenerationAvailable(profileDirectory).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
          Effect.orElseSucceed(() => false),
        ),
      }).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: DRIVER,
              instanceId,
              detail: "Could not prepare the Antigravity provider status.",
              cause,
            }),
        ),
      );
      const defaultModel = modelManifest.current.pipe(
        Effect.map((manifest) => ModelManifest.manifestDefaultModel(manifest, DRIVER)),
      );
      const orchestrationAdapter = makeAntigravityAdapterV2({
        ...(settings.loadUserMcpServers ? { userMcpHome: userHome } : {}),
        instanceId,
        crypto,
        fileSystem,
        path,
        idAllocator,
        serverConfig,
        selfInvocation,
        makeRuntime,
        withProcess: authFlow.withProcess,
        defaultModel,
        launcher: () => runtimeLauncher,
        onSessionStarted: provider.onSessionStarted,
        onSessionEvent: (event) => {
          if (event._tag === "ConfigOptionsUpdated") {
            return provider.onConfigOptionsUpdated(event.configOptions);
          }
          return event._tag === "AvailableCommandsUpdated"
            ? provider.onAvailableCommands(event.availableCommands)
            : Effect.void;
        },
        continuationRequests,
        nativeLogging: (threadId) =>
          makeNativeLogger({
            nativeEventLogger: loggers.native,
            provider: DRIVER,
            threadId,
          }),
      });
      const textGeneration = yield* makeAntigravityTextGeneration({
        profileDirectory,
        defaultModel,
        withProcess: authFlow.withProcess,
        makeRuntime: (cwd) =>
          makeRuntime({
            cwd,
            clientInfo: { name: "studio-code-text", version: "0.0.0" },
            mcpServers: [],
          }),
      });

      const readCatalogNow = Effect.fn("AntigravityDriver.refreshModels")(
        function* () {
          const processScope = yield* Scope.make();
          yield* Effect.addFinalizer((exit) => Scope.close(processScope, exit));
          yield* authFlow
            .withProcess(
              Scope.close(processScope, Exit.void),
              Effect.gen(function* () {
                const runtime = yield* makeDisposableRuntime({});
                const started = yield* runtime.start();
                yield* publishCatalog(started, runtime);
              }),
            )
            .pipe(Effect.provideService(Scope.Scope, processScope));
        },
        Effect.scoped,
        Effect.timeoutOrElse({
          duration: "90 seconds",
          orElse: () =>
            Effect.fail(
              new ProviderDriverError({
                driver: DRIVER,
                instanceId,
                detail: "Antigravity model refresh timed out. Try again or check Google sign-in.",
              }),
            ),
        }),
        Effect.tapError((cause) =>
          isAntigravitySignInRequiredError(cause) ? provider.onAuthRequired : Effect.void,
        ),
        Effect.mapError((cause) =>
          cause._tag === "ProviderDriverError"
            ? cause
            : new ProviderDriverError({
                driver: DRIVER,
                instanceId,
                detail: isAntigravitySignInRequiredError(cause)
                  ? launcher === "cli"
                    ? ANTIGRAVITY_CLI_SIGN_IN_MESSAGE
                    : "Sign in to Antigravity in provider settings before refreshing models."
                  : cause._tag === "ProviderSetupError" &&
                      (cause.operation === "configure" || cause.operation === "start")
                    ? cause.detail
                    : "Could not refresh Antigravity models. The previous model list is unchanged.",
                cause,
              }),
        ),
      );

      // Reading quota starts a disposable agent (a large one-file bundle).
      // Reads take turns, and a demand for fresh usage waits five minutes
      // after any read, failed ones included.
      const catalogLock = yield* Semaphore.make(1);
      let lastCatalogReadAt = Number.NEGATIVE_INFINITY;
      const markCatalogRead = Clock.currentTimeMillis.pipe(
        Effect.map((now) => {
          lastCatalogReadAt = now;
        }),
      );
      const refreshModels = () =>
        catalogLock.withPermits(1)(markCatalogRead.pipe(Effect.andThen(readCatalogNow())));
      const refreshUsage = Effect.suspend(() => {
        if (!enabled || !antigravityAuthUsesBrowser(auth.authMethod)) return Effect.void;
        return catalogLock.withPermits(1)(
          Effect.gen(function* () {
            const snapshot = yield* provider.snapshot.getSnapshot;
            if (snapshot.auth.status !== "authenticated") return;
            const nowMs = yield* Clock.currentTimeMillis;
            if (nowMs - lastCatalogReadAt < ANTIGRAVITY_USAGE_FRESH_MS) return;
            yield* markCatalogRead;
            yield* readCatalogNow().pipe(Effect.ignore);
          }),
        );
      });

      return {
        instanceId,
        driverKind: DRIVER,
        continuationIdentity,
        displayName,
        accentColor,
        enabled,
        snapshot: provider.snapshot,
        snapshotForCwd: (cwd) =>
          !enabled
            ? provider.snapshot.getSnapshot
            : discoverAntigravitySkills({ cwd, userHome }).pipe(
                Effect.provideService(FileSystem.FileSystem, fileSystem),
                Effect.provideService(Path.Path, path),
                Effect.flatMap((skills) => provider.snapshotForCwd(cwd, skills)),
                Effect.mapError(
                  (cause) =>
                    new ProviderDriverError({
                      driver: DRIVER,
                      instanceId,
                      detail: "Could not read Antigravity workspace skills.",
                      cause,
                    }),
                ),
              ),
        orchestrationAdapter,
        textGeneration,
        auth: authFlow.controller,
        refreshModels,
        refreshUsage,
      } satisfies ProviderInstance;
    }),
};
