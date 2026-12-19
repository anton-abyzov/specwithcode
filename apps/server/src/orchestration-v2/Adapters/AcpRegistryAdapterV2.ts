import {
  copilotHome,
  isCopilotStart,
  readCopilotFailures,
  readCopilotSessionSignInFailures,
  updateCopilotFailures,
  withDisabledMcpServers,
} from "../../provider/acp/CopilotMcpSignInGuard.ts";
import {
  normalizeDevinSessionUpdate,
  normalizeDevinToolCall,
  extractDevinSubagentUpdate,
  devinAnswerablePermissionOptions,
} from "./DevinAcp.ts";
import {
  geminiInvalidKeyMessage,
  isGeminiInvalidKeyMessage,
  readGeminiAuthSource,
} from "../../provider/acp/GeminiAuthSource.ts";
import { geminiWorkspaceTrust } from "../../provider/acp/GeminiWorkspaceTrust.ts";
import { ensureGeminiMultimodalToolUseForSpawn } from "../../provider/acp/GeminiMultimodalToolUse.ts";
import {
  AcpRegistrySettings,
  defaultInstanceIdForDriver,
  GITHUB_COPILOT_AGENT_ID,
  ProviderDriverKind,
  ProviderSetupError,
} from "@specweave-studio/contracts";
import { HostProcessEnvironment } from "@specweave-studio/shared/hostProcess";
import { resolveSelfInvocation, type SelfInvocation } from "@specweave-studio/shared/nodeRuntime";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A synchronous error mapper checks whether a spawn ENOENT came from a missing cwd.
import * as NodeFS from "node:fs";

import * as Clock from "effect/Clock";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { ChildProcessSpawner } from "effect/process";
import * as EffectAcpErrors from "@specweave-studio/effect-acp/errors";

import * as ServerConfig from "../../config.ts";
import {
  normalizeAcpRegistryCommands,
  rewriteAcpUserText,
  normalizeAcpRegistryLiveConfiguration,
  normalizeAcpRegistryWebUrl,
} from "../../provider/acp/AcpRegistryProbe.ts";
import * as AcpRegistrySupport from "../../provider/acp/AcpRegistrySupport.ts";
import * as AcpRegistryRuntimeCoordinator from "../../provider/acp/AcpRegistryRuntimeCoordinator.ts";
import * as AcpSessionRuntime from "../../provider/acp/AcpSessionRuntime.ts";
import {
  prepareCopilotStartupModel,
  resetCopilotStartupModel,
} from "../../provider/acp/CopilotStartupModel.ts";
import { makeAcpNativeLoggerFactory } from "../../provider/acp/AcpNativeLogging.ts";
import * as ProviderEventLoggers from "../../provider/ProviderEventLoggers.ts";
import { isCommandMissingCause } from "../../provider/providerSnapshot.ts";
import { mergeProviderInstanceEnvironment } from "../../provider/ProviderInstanceEnvironment.ts";
import { withCopilotPersonalSkillDirsFor } from "../../provider/acp/CopilotPersonalSkillDirs.ts";
import { isSignedOut, signedOutMessage } from "../../provider/acp/AcpSignedOutRecord.ts";
import {
  COPILOT_USAGE_AGENT_ID,
  readCopilotConfigUser,
  resolveCopilotHome,
} from "../../provider/copilotUsageLimits.ts";
import {
  COPILOT_TOKEN_VARIABLE,
  copilotAccountSpawnEnvironment,
} from "../../provider/acp/CopilotAccountPin.ts";
import * as IdAllocator from "../IdAllocator.ts";
import {
  providerAccountRefusal,
  providerAccountRefusalMessage,
} from "../../provider/providerAccountRefusal.ts";
import {
  ProviderAdapterOpenSessionError,
  type ProviderAdapterV2Shape,
} from "../ProviderAdapter.ts";
import { makeProviderFailure } from "../ProviderFailure.ts";
import {
  ProviderAdapterDriverCreateError,
  type ProviderAdapterDriver,
  type ProviderAdapterDriverCreateInput,
} from "../ProviderAdapterDriver.ts";
import {
  AcpProviderCapabilitiesV2,
  makeAcpAdapterV2,
  type AcpAdapterV2ExtensionContext,
  type AcpAdapterV2Flavor,
  type AcpAdapterV2RuntimeInput,
} from "./AcpAdapterV2.ts";
import {
  hasGitHubSpawnToken,
  withGitHubSpawnEnvironment,
} from "../../sourceControl/gitHubSpawnEnvironment.ts";

export const ACP_REGISTRY_PROVIDER = ProviderDriverKind.make("acpRegistry");
export const ACP_REGISTRY_DEFAULT_INSTANCE_ID = defaultInstanceIdForDriver(ACP_REGISTRY_PROVIDER);

const DEFAULT_ACP_REGISTRY_SETTINGS = Schema.decodeSync(AcpRegistrySettings)({});
const isAcpRequestError = Schema.is(EffectAcpErrors.AcpRequestError);

export interface AcpRegistryAdapterV2Options {
  readonly instanceId: Parameters<typeof makeAcpAdapterV2>[0]["instanceId"];
  readonly settings: AcpRegistrySettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly childProcessSpawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readonly crypto: Crypto.Crypto;
  readonly selfInvocation: SelfInvocation;
  readonly fileSystem: FileSystem.FileSystem;
  readonly idAllocator: IdAllocator.IdAllocatorV2["Service"];
  readonly resolver: Pick<AcpRegistrySupport.AcpRegistryCatalog["Service"], "resolve">;
  readonly runtimeCoordinator?: AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator["Service"];
  readonly serverConfig: ServerConfig.ServerConfig["Service"];
  readonly nativeLogging?: Parameters<typeof makeAcpAdapterV2>[0]["nativeLogging"];
  readonly makeRuntime?: (
    input: AcpAdapterV2RuntimeInput,
  ) => Effect.Effect<
    AcpSessionRuntime.AcpSessionRuntime["Service"],
    EffectAcpErrors.AcpError,
    Crypto.Crypto | Scope.Scope
  >;
  readonly assertComplete?: Effect.Effect<void, EffectAcpErrors.AcpError>;
}

// ─── Per-agent exceptions ────────────────────────────────────────────────────
// This adapter serves every ACP registry agent through the plain ACP spec.
// Agent-specific behavior does not belong here: an agent that needs it gets a
// dedicated driver (as Grok and Antigravity have). The few exceptions below
// predate that rule and are small presentation hooks, not permission or tool
// behavior.
//
// Agents changing this file: do NOT add another `agentId === "..."` branch,
// agent table, or agent-specific hook without explicit approval from the
// maintainer in the conversation. Propose a dedicated driver instead.

// Mistral Vibe: its application error code for rate limits (not an ACP code).
const MISTRAL_VIBE_RATE_LIMITED = -31001;

const MistralVibeSessionRetrying = Schema.Struct({
  sessionId: Schema.String,
  category: Schema.Literals(["rate_limited", "server_error", "timed_out", "connection", "unknown"]),
  detail: Schema.String,
});

/** Mistral Vibe (v2.25.5) reports SDK backoff through this ACP extension. */
export function registerMistralVibeAcpExtensions(context: AcpAdapterV2ExtensionContext) {
  return context.runtime.handleExtNotification(
    "_session/retrying",
    MistralVibeSessionRetrying,
    (notice) =>
      context.reportProviderRetry({
        sessionId: notice.sessionId,
        failure: makeProviderFailure({
          message: notice.detail,
          class:
            notice.category === "rate_limited"
              ? "usage_limit"
              : notice.category === "unknown"
                ? "provider_error"
                : "transport_error",
          retryable: true,
        }),
      }),
  );
}
// ─── End per-agent exceptions (Devin's gates are marked in makeAcpRegistryAdapterV2) ───

export function acpRegistryPromptFailure(
  agentId: string,
  cause: unknown,
  environment?: Readonly<Record<string, string | undefined>>,
) {
  const refusal = providerAccountRefusal(cause, agentId);
  if (refusal) return makeProviderFailure({ cause, refusal, class: "provider_error" });
  return makeProviderFailure({
    cause,
    ...(isAcpRequestError(cause)
      ? {
          // Gemini's bare "API key not valid" names neither the key nor the fix.
          message:
            agentId === "gemini" &&
            environment !== undefined &&
            isGeminiInvalidKeyMessage(cause.errorMessage)
              ? geminiInvalidKeyMessage(readGeminiAuthSource(environment))
              : cause.errorMessage,
          code: String(cause.code),
          class:
            // Per-agent exception: see the note above registerMistralVibeAcpExtensions.
            agentId === "mistral-vibe" && cause.code === MISTRAL_VIBE_RATE_LIMITED
              ? ("usage_limit" as const)
              : ("provider_error" as const),
        }
      : { class: "provider_error" as const }),
  });
}

const isAcpRegistryError = Schema.is(AcpRegistrySupport.AcpRegistryError);
const isAcpSpawnError = Schema.is(EffectAcpErrors.AcpSpawnError);

/**
 * Setup that only the user can fix (an agent not prepared or not installed)
 * becomes a marked ProviderSetupError, so the run settles at once with
 * actionable text instead of retrying a session that cannot open. Registry
 * and network failures stay unmarked and retryable.
 */
export function acpRegistrySetupFailure(
  options: Pick<AcpRegistryAdapterV2Options, "instanceId" | "settings">,
  cause: unknown,
): ProviderSetupError | undefined {
  const base = { instanceId: options.instanceId, operation: "session", cause } as const;
  if (!isAcpRegistryError(cause)) return undefined;
  switch (cause.reason) {
    // Studio writes these details itself; they carry no install output.
    case "runner_unavailable":
      return new ProviderSetupError({
        ...base,
        detail: cause.detail,
        unavailable: {
          reason: / is not prepared\./u.test(cause.detail) ? "not_prepared" : "not_installed",
        },
      });
    case "agent_not_configured":
    case "agent_not_found":
    case "unsupported_distribution":
    case "unsupported_platform":
      return new ProviderSetupError({
        ...base,
        detail: cause.detail,
        unavailable: { reason: "not_installed" },
      });
    // Install details can quote stderr; the server log keeps them. A rerun may
    // still succeed (a flaky package download), so these stay retryable.
    case "install_failed":
    case "archive_invalid":
    case "checksum_mismatch":
      return new ProviderSetupError({
        ...base,
        detail: `Could not install ${options.settings.agentId || "this ACP agent"}. Open Settings → Providers → Install / update agent.`,
      });
    default:
      return undefined;
  }
}

/**
 * A resolved command that is missing on this machine cannot start until it is
 * installed. Node reports a missing spawn folder as the same ENOENT, so a
 * folder that is gone leaves the error unmarked and retryable.
 */
function acpRegistryMissingCommand(
  options: Pick<AcpRegistryAdapterV2Options, "instanceId" | "settings">,
  error: EffectAcpErrors.AcpError,
  cwd: string | undefined,
): EffectAcpErrors.AcpError {
  if (!isAcpSpawnError(error) || !isCommandMissingCause(error.cause)) return error;
  if (cwd !== undefined && !NodeFS.existsSync(cwd)) return error;
  return new EffectAcpErrors.AcpSpawnError({
    ...(error.command === undefined ? {} : { command: error.command }),
    cause: new ProviderSetupError({
      instanceId: options.instanceId,
      operation: "session",
      detail:
        options.settings.source === "local"
          ? "The local ACP command was not found on this machine. Check its path in Settings → Providers."
          : `${options.settings.agentId || "The ACP agent"} is not installed on this machine. Use Install / update agent in Settings → Providers.`,
      unavailable: { reason: "not_installed" },
      cause: error,
    }),
  });
}

/**
 * The spawn with the pinned GitHub account's token for a Copilot CLI that has
 * no sign-in of its own (see CopilotAccountPin). The session environment
 * inherits the server's when the spawn asks for that, so both are read.
 */
const pinCopilotAccount = (
  options: AcpRegistryAdapterV2Options,
  spawn: AcpSessionRuntime.AcpSpawnInput,
): Effect.Effect<AcpSessionRuntime.AcpSpawnInput, EffectAcpErrors.AcpSpawnError> =>
  Effect.gen(function* () {
    const environment: NodeJS.ProcessEnv = {
      ...(spawn.extendEnv === false ? {} : options.environment),
      ...spawn.env,
    };
    const usageInput = { instanceEnvironment: {}, processEnvironment: environment };
    const copilotHome = resolveCopilotHome(usageInput, yield* Path.Path);
    const configLogin = (yield* readCopilotConfigUser(usageInput))?.login;
    const pinned = yield* copilotAccountSpawnEnvironment({
      key: { stateDir: options.serverConfig.stateDir, instanceId: options.instanceId, copilotHome },
      environment,
      configLogin,
    });
    const token = pinned[COPILOT_TOKEN_VARIABLE];
    return token === undefined || token === environment[COPILOT_TOKEN_VARIABLE]
      ? spawn
      : { ...spawn, env: { ...spawn.env, [COPILOT_TOKEN_VARIABLE]: token } };
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, options.fileSystem),
    Effect.provide(Path.layer),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, options.childProcessSpawner),
    // Only the person can fix a missing account, so the run settles at once.
    Effect.mapError(
      (cause) =>
        new EffectAcpErrors.AcpSpawnError({
          command: spawn.command,
          cause: new ProviderSetupError({
            instanceId: options.instanceId,
            operation: "session",
            detail: cause.message,
            unavailable: { reason: "signed_out" },
          }),
        }),
    ),
  );

export function trackCopilotSessions<
  T extends Pick<
    AcpSessionRuntime.AcpSessionRuntime["Service"],
    "start" | "loadSession" | "resumeSession" | "forkSession"
  >,
>(runtime: T, ids: Set<string>) {
  const remember = (activation: ReturnType<typeof runtime.start>) =>
    Effect.tap(activation, (result) =>
      Effect.sync(() => {
        ids.add(result.sessionId);
      }),
    );
  type Activation = Parameters<typeof runtime.loadSession>;
  return {
    ...runtime,
    start: () => runtime.start().pipe(remember),
    loadSession: (...args: Activation) => runtime.loadSession(...args).pipe(remember),
    resumeSession: (...args: Activation) => runtime.resumeSession(...args).pipe(remember),
    forkSession: (...args: Activation) => runtime.forkSession(...args).pipe(remember),
  };
}

function makeAcpRegistryRuntime(options: AcpRegistryAdapterV2Options) {
  return (
    input: AcpAdapterV2RuntimeInput,
  ): Effect.Effect<
    AcpSessionRuntime.AcpSessionRuntime["Service"],
    EffectAcpErrors.AcpError,
    Crypto.Crypto | Scope.Scope
  > =>
    Effect.gen(function* () {
      const { processEnvironment, agentEnvironment, modelSelection, ...runtimeInput } = input;
      // A sign-out in the app holds even while shared credentials still work.
      const signedOut = yield* isSignedOut({
        cacheDir: options.serverConfig.providerStatusCacheDir,
        instanceId: options.instanceId,
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, options.fileSystem),
        Effect.provide(Path.layer),
      );
      if (signedOut)
        return yield* new EffectAcpErrors.AcpSpawnError({
          command: options.settings.agentId || ACP_REGISTRY_PROVIDER,
          cause: new ProviderSetupError({
            instanceId: options.instanceId,
            operation: "session",
            detail: signedOutMessage("this machine"),
            unavailable: { reason: "signed_out" },
          }),
        });
      const resolved = yield* options.resolver
        .resolve(options.settings, input.cwd, options.environment)
        .pipe(
          Effect.mapError(
            (cause) =>
              new EffectAcpErrors.AcpSpawnError({
                command: options.settings.agentId || ACP_REGISTRY_PROVIDER,
                cause: acpRegistrySetupFailure(options, cause) ?? cause,
              }),
          ),
        );
      const startupModel = yield* prepareCopilotStartupModel({
        settings: options.settings,
        resolved,
        model: modelSelection?.model,
        ...(input.resumeSessionId === undefined ? {} : { resumeSessionId: input.resumeSessionId }),
        spawner: options.childProcessSpawner,
      });
      const resolvedSpawn = startupModel?.spawn ?? resolved.spawn;
      const sessionSpawn =
        processEnvironment === undefined && agentEnvironment === undefined
          ? resolvedSpawn
          : {
              ...resolvedSpawn,
              env: { ...resolvedSpawn.env, ...processEnvironment, ...agentEnvironment },
            };
      // Per-agent exception, next to the startup model above: a Copilot CLI
      // without its own sign-in keeps the account it was pinned to. The pin is
      // read before the app's GitHub token is added, which is for git and gh.
      const pinnedSpawn =
        options.settings.agentId === COPILOT_USAGE_AGENT_ID
          ? yield* pinCopilotAccount(options, sessionSpawn)
          : sessionSpawn;
      // Per-agent exception: Gemini CLI reads its settings once at startup,
      // and without a model definition it sends an image a tool read in a
      // form Vertex AI rejects for the Gemini 4 models (see
      // GeminiMultimodalToolUse). Never fails the spawn.
      // A local install is Gemini CLI when its command is named gemini.
      const agentId =
        options.settings.source === "local"
          ? /^gemini(?:\.(?:exe|cmd|bat))?$/iu.test(
              options.settings.commandPath.split(/[\\/]/u).pop() ?? "",
            )
            ? "gemini"
            : undefined
          : options.settings.agentId;
      yield* ensureGeminiMultimodalToolUseForSpawn({
        agentId,
        spawn: pinnedSpawn,
        environment: options.environment,
        model: modelSelection?.model,
        authMethodId: options.settings.authMethodId,
        fileSystem: options.fileSystem,
      });
      // GitHub access is resolved per spawn, so a copy or removal reaches the next session.
      // Copilot also reads GH_TOKEN for model sign-in. Its checkout login belongs
      // only in terminal/create, never in the agent's authentication environment.
      const guarded = isCopilotStart(options.settings, resolved);
      const repositoryToken = guarded ? undefined : input.runtimePolicy.repositoryGitHub?.token;
      let spawn =
        pinnedSpawn === resolvedSpawn && !hasGitHubSpawnToken() && !repositoryToken
          ? resolvedSpawn
          : {
              ...pinnedSpawn,
              env: withGitHubSpawnEnvironment({ ...pinnedSpawn.env }, repositoryToken),
            };
      // Gemini skips MCP discovery in untrusted folders. Only the chat
      // process in the owner's actual project root gets implicit trust.
      if (
        agentId === "gemini" &&
        input.runtimePolicy.userProjectRoot === input.cwd &&
        (spawn.cwd ?? input.cwd) === input.cwd &&
        (yield* geminiWorkspaceTrust(options.fileSystem, input.cwd, {
          ...options.environment,
          ...spawn.env,
        })) === "unset"
      ) {
        spawn = { ...spawn, env: { ...spawn.env, GEMINI_CLI_TRUST_WORKSPACE: "true" } };
      }
      const sessionIds = new Set<string>();
      if (guarded) {
        const home = copilotHome({ ...options.environment, ...spawn.env }, spawn.cwd ?? input.cwd);
        const stateDir = options.serverConfig.stateDir;
        const failures = yield* Effect.tryPromise({
          try: () => readCopilotFailures(stateDir, home),
          catch: (cause) => new EffectAcpErrors.AcpSpawnError({ command: spawn.command, cause }),
        });
        spawn = withDisabledMcpServers(spawn, Object.keys(failures));
        const since = yield* Clock.currentTimeMillis;
        // Registered before the child scope so its process has closed and flushed the log.
        yield* Effect.addFinalizer(() =>
          Effect.promise(async () => {
            if (!sessionIds.size) return;
            const rows = await readCopilotSessionSignInFailures(home, [...sessionIds], since);
            for (const [name, row] of Object.entries(rows))
              rows[name] = { ...row, instanceId: options.instanceId };
            if (Object.keys(rows).length) await updateCopilotFailures(stateDir, home, rows);
          }).pipe(Effect.catchCause(Effect.logWarning)),
        );
      }
      const context = yield* Layer.build(
        AcpSessionRuntime.layer({
          ...runtimeInput,
          spawn,
          ...(options.settings.authMethodId ? { authMethodId: options.settings.authMethodId } : {}),
        }).pipe(
          Layer.provide(
            Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, options.childProcessSpawner),
          ),
        ),
      ).pipe(
        Effect.mapError((error) =>
          acpRegistryMissingCommand(options, error, spawn.cwd ?? input.cwd),
        ),
      );
      const runtime = yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
        Effect.provide(context),
      );
      const tracked = guarded ? trackCopilotSessions(runtime, sessionIds) : runtime;
      return startupModel?.acknowledge(tracked) ?? tracked;
    });
}

// SpecWeave's tool slugs for registry agents it knows. SPECWEAVE_TOOL beats
// the CLI's own markers (GEMINI_CLI, COPILOT_AGENT, ...), so any other agent,
// and a local command, gets "": the CLI reads that as unset and falls back to
// those markers, while it still masks a value inherited from the server.
const SPECWEAVE_TOOL_BY_ACP_AGENT: Readonly<Record<string, string>> = {
  "claude-acp": "claude",
  "codex-acp": "codex",
  gemini: "gemini",
  "github-copilot-cli": "copilot",
  "grok-build": "grok",
};

export function specweaveToolForAcpAgent(registryAgentId: string): string {
  return Object.hasOwn(SPECWEAVE_TOOL_BY_ACP_AGENT, registryAgentId)
    ? SPECWEAVE_TOOL_BY_ACP_AGENT[registryAgentId]!
    : "";
}

export function makeAcpRegistryAdapterV2(
  options: AcpRegistryAdapterV2Options,
): ProviderAdapterV2Shape {
  const runtimeCoordinator = options.runtimeCoordinator;
  const registryAgentId = options.settings.source === "local" ? "" : options.settings.agentId;
  const startupKey =
    options.settings.source === "local" ? `local:${options.instanceId}` : registryAgentId;
  // Local installs launch the agent's binary directly with no registry id.
  const localCommandName =
    options.settings.source === "local"
      ? (options.settings.commandPath.split(/[\\/]/u).pop() ?? "")
      : undefined;
  const isLocalCommand = (name: string) =>
    localCommandName !== undefined &&
    new RegExp(`^${name}(?:\\.(?:exe|cmd|bat))?$`, "iu").test(localCommandName);
  const isDevin = registryAgentId === "devin" || isLocalCommand("devin");
  const isCopilot = registryAgentId === GITHUB_COPILOT_AGENT_ID || isLocalCommand("copilot");
  const flavor: AcpAdapterV2Flavor = {
    driver: ACP_REGISTRY_PROVIDER,
    specweaveTool: specweaveToolForAcpAgent(registryAgentId),
    // Copilot reports its live session's running totals with each prompt.
    ...(isCopilot ? { promptUsageIsSessionTotal: true } : {}),
    // Cancelling a Copilot prompt also kills the background agents it started.
    capabilities: isCopilot
      ? {
          ...AcpProviderCapabilitiesV2,
          turns: { ...AcpProviderCapabilitiesV2.turns, supportsSteeringByInterruptRestart: false },
        }
      : AcpProviderCapabilitiesV2,
    promptFailure: (cause) => acpRegistryPromptFailure(registryAgentId, cause, options.environment),
    // Per-agent exceptions (Mistral Vibe, Devin): see the note above
    // registerMistralVibeAcpExtensions before adding any more.
    ...(registryAgentId === "mistral-vibe"
      ? { registerExtensions: registerMistralVibeAcpExtensions }
      : {}),
    ...(isDevin
      ? {
          clientCapabilitiesMeta: {
            "cognition.ai/subagentSupport": true,
            "cognition.ai/messageGrouping": true,
          },
          normalizeSessionUpdate: normalizeDevinSessionUpdate,
          normalizeToolCall: normalizeDevinToolCall,
          extractSubagentUpdate: extractDevinSubagentUpdate,
          answerablePermissionOptions: devinAnswerablePermissionOptions,
        }
      : {}),
    makeRuntime: options.makeRuntime ?? makeAcpRegistryRuntime(options),
    resetModelSelection: resetCopilotStartupModel,
    // The session's own advertisement; before it has one, the instance's latest,
    // so a new session's first turn is still rewritten.
    rewriteUserText: (text, sessionCommands) =>
      sessionCommands !== undefined || runtimeCoordinator === undefined
        ? Effect.succeed(rewriteAcpUserText(text, sessionCommands, undefined))
        : runtimeCoordinator
            .getAvailableCommands(options.instanceId)
            .pipe(
              Effect.map((commands) =>
                rewriteAcpUserText(text, undefined, Option.getOrUndefined(commands)),
              ),
            ),
    ...(runtimeCoordinator === undefined
      ? {}
      : {
          onAvailableCommandsUpdate: (commands) =>
            runtimeCoordinator.publishAvailableCommands(
              options.instanceId,
              normalizeAcpRegistryCommands(commands),
            ),
          onSessionConfigurationUpdate: (configOptions, modeState, models) =>
            runtimeCoordinator.publishLiveConfiguration(
              options.instanceId,
              normalizeAcpRegistryLiveConfiguration(configOptions, modeState, models),
            ),
          onUrlElicitation: ({ elicitationId, url, message }) => {
            const normalizedUrl = normalizeAcpRegistryWebUrl(url);
            if (normalizedUrl === undefined || elicitationId.trim().length === 0) {
              return Effect.succeed(false);
            }
            return runtimeCoordinator.requestUrlAuthentication(options.instanceId, {
              elicitationId: elicitationId.trim().slice(0, 256),
              url: normalizedUrl,
              message: message.trim().slice(0, 1_024),
            });
          },
          withRuntimeStartup: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            runtimeCoordinator.withForegroundStartup(startupKey, effect),
        }),
    ...(options.assertComplete === undefined ? {} : { assertComplete: options.assertComplete }),
  };
  const adapter = makeAcpAdapterV2({
    instanceId: options.instanceId,
    flavor,
    crypto: options.crypto,
    fileSystem: options.fileSystem,
    idAllocator: options.idAllocator,
    serverConfig: options.serverConfig,
    selfInvocation: options.selfInvocation,
    // Per-agent exception (see the note above registerMistralVibeAcpExtensions):
    // Devin runs commands through client terminals and has no ask mode over
    // ACP to fall back on. Every other registry agent runs its own.
    ...(isDevin
      ? {
          clientTerminals: {
            childProcessSpawner: options.childProcessSpawner,
            environment: options.environment,
            shellCommands: true,
          },
        }
      : {}),
    ...(options.nativeLogging === undefined ? {} : { nativeLogging: options.nativeLogging }),
  });
  return {
    ...adapter,
    openSession: (input) =>
      adapter.openSession(input).pipe(
        Effect.mapError((error) => {
          if (error._tag !== "ProviderAdapterOpenSessionError") return error;
          const refusal = providerAccountRefusal(error.cause, registryAgentId);
          if (!refusal) return error;
          return new ProviderAdapterOpenSessionError({
            driver: error.driver,
            providerSessionId: error.providerSessionId,
            cause: new ProviderSetupError({
              instanceId: options.instanceId,
              operation: "start",
              refusal,
              detail: providerAccountRefusalMessage(refusal, error.cause),
              cause: error.cause,
            }),
          });
        }),
      ),
  };
}

export type AcpRegistryAdapterV2DriverEnv =
  | ChildProcessSpawner.ChildProcessSpawner
  | Crypto.Crypto
  | FileSystem.FileSystem
  | AcpRegistrySupport.AcpRegistryCatalog
  | IdAllocator.IdAllocatorV2
  | Path.Path
  | ProviderEventLoggers.ProviderEventLoggers
  | ServerConfig.ServerConfig;

export const AcpRegistryAdapterV2Driver: ProviderAdapterDriver<
  AcpRegistrySettings,
  AcpRegistryAdapterV2DriverEnv
> = {
  driverKind: ACP_REGISTRY_PROVIDER,
  configSchema: AcpRegistrySettings,
  defaultConfig: (): AcpRegistrySettings => DEFAULT_ACP_REGISTRY_SETTINGS,
  create: Effect.fn("AcpRegistryAdapterV2Driver.create")(
    function* (input: ProviderAdapterDriverCreateInput<AcpRegistrySettings>) {
      const hostEnvironment = yield* HostProcessEnvironment;
      const selfInvocation = yield* resolveSelfInvocation();
      const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const crypto = yield* Crypto.Crypto;
      const fileSystem = yield* FileSystem.FileSystem;
      const idAllocator = yield* IdAllocator.IdAllocatorV2;
      const providerEventLoggers = yield* ProviderEventLoggers.ProviderEventLoggers;
      const serverConfig = yield* ServerConfig.ServerConfig;
      const makeNativeLogger = yield* makeAcpNativeLoggerFactory();
      const resolver = yield* AcpRegistrySupport.AcpRegistryCatalog;
      const runtimeCoordinator = yield* Effect.serviceOption(
        AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator,
      );
      return makeAcpRegistryAdapterV2({
        instanceId: input.instanceId,
        settings: { ...input.config, enabled: input.enabled },
        environment: withCopilotPersonalSkillDirsFor(
          input.config,
          mergeProviderInstanceEnvironment(input.environment, hostEnvironment),
        ),
        childProcessSpawner,
        crypto,
        fileSystem,
        idAllocator,
        resolver,
        ...(Option.isSome(runtimeCoordinator)
          ? { runtimeCoordinator: runtimeCoordinator.value }
          : {}),
        serverConfig,
        selfInvocation,
        nativeLogging: (threadId) =>
          makeNativeLogger({
            nativeEventLogger: providerEventLoggers.native,
            provider: ACP_REGISTRY_PROVIDER,
            threadId,
          }),
      });
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderAdapterDriverCreateError({
              driver: ACP_REGISTRY_PROVIDER,
              instanceId: input.instanceId,
              detail: "Failed to create ACP Registry adapter.",
              cause,
            }),
        ),
      ),
  ),
};
