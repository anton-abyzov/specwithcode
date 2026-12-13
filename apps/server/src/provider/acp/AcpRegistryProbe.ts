import { backgroundCopilotSpawn } from "./CopilotMcpSignInGuard.ts";
import {
  AcpRegistryListProvidersResult,
  AcpRegistryOperationError,
  AcpRegistryListSessionsResult,
  AcpRegistryProbeResult,
  AcpRegistrySettings,
  type AcpRegistryProbeAuthMethod,
  type AcpRegistryProbeModel,
  type AcpRegistryUrlAuthAction,
  type ProviderInstanceId,
  type ServerProviderSkill,
  type ServerProviderSlashCommand,
} from "@specweave-studio/contracts";
import * as Crypto from "effect/Crypto";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import { ChildProcessSpawner } from "effect/process";
import type * as EffectAcpErrors from "@specweave-studio/effect-acp/errors";
import type * as EffectAcpSchema from "@specweave-studio/effect-acp/compat";
import { SKILL_MENTION_PATTERN } from "@specweave-studio/shared/composerInlineTokens";

import * as PtyAdapter from "../../terminal/PtyAdapter.ts";
import {
  providerAccountRefusal,
  providerAccountRefusalMessage,
} from "../providerAccountRefusal.ts";
import * as AcpRegistrySupport from "./AcpRegistrySupport.ts";
import { parseSessionModeState } from "./AcpRuntimeModel.ts";
import { acpProviderOptionDescriptors } from "./AcpSessionConfig.ts";
import * as AcpRegistryRuntimeCoordinator from "./AcpRegistryRuntimeCoordinator.ts";
import * as AcpSessionRuntime from "./AcpSessionRuntime.ts";
import {
  acpTerminalAuthInvocation,
  normalizeAcpTerminalAuthMethod,
} from "./AcpTerminalAuthentication.ts";

const MAX_AUTH_METHODS = 32;
const MAX_MODELS = 256;
const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 160;
const MAX_DESCRIPTION_LENGTH = 1_024;
const MAX_COMMANDS = 128;
const MAX_COMMAND_LINE_LENGTH = 2_048;
// Covers a cold package command launch and ACP initialization after registry
// preparation globally installs the exact package.
const PROBE_TIMEOUT_SECONDS = 60;
const PROBE_TIMEOUT = `${PROBE_TIMEOUT_SECONDS} seconds`;
const COMMAND_ADVERTISEMENT_GRACE = "500 millis";

const boundedText = (value: string, maximumLength: number): string =>
  value.trim().slice(0, maximumLength);

const boundedOpaqueValue = (value: string, maximumLength: number): string | undefined =>
  value.length > 0 && value === value.trim() && value.length <= maximumLength ? value : undefined;

export function normalizeAcpRegistryWebUrl(value: string): string | undefined {
  if (value.length > 2_048 || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
}

function modelConfigOptions(
  configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption> | null | undefined,
): ReadonlyArray<EffectAcpSchema.SessionConfigSelectOption> {
  return (configOptions ?? []).flatMap((option) => {
    if (option.category !== "model" || option.type !== "select") return [];
    return option.options.flatMap((candidate) =>
      "value" in candidate ? [candidate] : candidate.options,
    );
  });
}

function normalizeModels(
  configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption> | null | undefined,
  legacyModels?: EffectAcpSchema.SessionModelState | null,
): ReadonlyArray<AcpRegistryProbeModel> {
  const candidates = configOptions?.some((option) => option.category === "model")
    ? modelConfigOptions(configOptions).map((model) => ({
        id: model.value,
        name: model.name,
        description: model.description ?? null,
      }))
    : (legacyModels?.availableModels ?? []).map((model) => ({
        id: model.modelId,
        name: model.name,
        description: model.description ?? null,
      }));
  const seen = new Set<string>();
  const models: Array<AcpRegistryProbeModel> = [];
  for (const candidate of candidates) {
    const id = boundedOpaqueValue(candidate.id, MAX_ID_LENGTH);
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      name: boundedText(candidate.name, MAX_NAME_LENGTH) || id,
      description:
        candidate.description === null
          ? null
          : boundedText(candidate.description, MAX_DESCRIPTION_LENGTH) || null,
    });
    if (models.length === MAX_MODELS) break;
  }
  return models;
}

/** Agent spawn recipe used to compose runnable terminal-auth command lines. */
export interface AcpRegistryAuthSpawnContext {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

const SHELL_SAFE_TOKEN = /^[A-Za-z0-9_@%+=:,./-]+$/u;

function shellDisplayToken(token: string): string {
  return SHELL_SAFE_TOKEN.test(token) ? token : `'${token.replaceAll("'", `'\\''`)}'`;
}

function terminalAuthCommand(
  method: EffectAcpSchema.AuthMethod,
  spawn: AcpRegistryAuthSpawnContext,
): string | undefined {
  const invocation = acpTerminalAuthInvocation(method, spawn);
  if (invocation === undefined) return undefined;
  const environmentPrefix = Object.entries(
    method.type === "terminal" ? (method.env ?? {}) : {},
  ).map(([name, value]) => `${name}=${shellDisplayToken(value)}`);
  const command = [invocation.command, ...invocation.args].map(shellDisplayToken);
  const displayCommand = [...environmentPrefix, ...command].join(" ");
  return displayCommand.length <= MAX_COMMAND_LINE_LENGTH ? displayCommand : undefined;
}

// Agents that accept an API key in authenticate `_meta` (Gemini's
// `_meta["api-key"] = { provider: "google" }`) read the same key from this
// environment variable in later sessions.
const ACP_API_KEY_ENV_BY_PROVIDER: Readonly<Record<string, { env: string; label: string }>> = {
  google: { env: "GEMINI_API_KEY", label: "Gemini" },
};

/** The credential an ACP auth method takes through `_meta["api-key"]`, if Persi can store it. */
export function acpApiKeyCredential(
  method: EffectAcpSchema.AuthMethod,
): { readonly provider: string; readonly env: string; readonly label: string } | undefined {
  const meta = "_meta" in method ? method._meta : undefined;
  const apiKey = meta && typeof meta === "object" ? meta["api-key"] : undefined;
  if (!apiKey || typeof apiKey !== "object" || Array.isArray(apiKey)) return undefined;
  const provider = (apiKey as { readonly provider?: unknown }).provider;
  if (typeof provider !== "string") return undefined;
  const known = ACP_API_KEY_ENV_BY_PROVIDER[provider];
  return known ? { provider, ...known } : undefined;
}

export function normalizeAcpRegistryAuthMethods(
  methods: ReadonlyArray<EffectAcpSchema.AuthMethod> | undefined,
  spawn?: AcpRegistryAuthSpawnContext,
): ReadonlyArray<AcpRegistryProbeAuthMethod> {
  const normalized: Array<AcpRegistryProbeAuthMethod> = [];
  for (const method of methods ?? []) {
    const id = boundedOpaqueValue(method.id, MAX_ID_LENGTH);
    if (id === undefined) continue;
    const type = normalizeAcpTerminalAuthMethod(method).type ?? "agent";
    const envVarNames =
      type === "env_var" && "vars" in method
        ? method.vars
            .flatMap((variable) => {
              const name = boundedOpaqueValue(variable.name, MAX_ID_LENGTH);
              return name === undefined ? [] : [name];
            })
            .slice(0, 16)
        : [];
    const command =
      spawn !== undefined && type === "terminal" ? terminalAuthCommand(method, spawn) : undefined;
    const link =
      type === "env_var" && "link" in method && method.link
        ? normalizeAcpRegistryWebUrl(method.link)
        : undefined;
    normalized.push({
      id,
      name: boundedText(method.name, MAX_NAME_LENGTH) || id,
      description:
        method.description == null
          ? null
          : boundedText(method.description, MAX_DESCRIPTION_LENGTH) || null,
      type,
      ...(command === undefined ? {} : { command }),
      ...(envVarNames.length > 0 ? { envVarNames } : {}),
      ...(link === undefined ? {} : { link }),
    });
    if (normalized.length === MAX_AUTH_METHODS) break;
  }
  return normalized;
}

export interface AcpRegistryAvailableCommands {
  readonly slashCommands: ReadonlyArray<ServerProviderSlashCommand>;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
}

export interface AcpRegistryLiveConfiguration {
  readonly models: ReadonlyArray<AcpRegistryProbeModel>;
  readonly currentModelId: string | null;
  readonly configOptions: AcpRegistryProbeResult["configOptions"];
}

/** Normalizes volatile session configuration using the same bounds as discovery probes. */
export function normalizeAcpRegistryLiveConfiguration(
  configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption>,
  modeState?: Parameters<typeof acpProviderOptionDescriptors>[0]["modeState"],
  legacyModels?: EffectAcpSchema.SessionModelState | null,
): AcpRegistryLiveConfiguration {
  const modelOption = configOptions.find(
    (option) => option.category === "model" && option.type === "select",
  );
  const boundedCurrentModelId =
    modelOption?.type === "select"
      ? (boundedOpaqueValue(modelOption.currentValue, MAX_ID_LENGTH) ?? null)
      : (boundedOpaqueValue(legacyModels?.currentModelId ?? "", MAX_ID_LENGTH) ?? null);
  const models = normalizeModels(configOptions, legacyModels);
  return {
    models,
    currentModelId: models.some((model) => model.id === boundedCurrentModelId)
      ? boundedCurrentModelId
      : null,
    configOptions: acpProviderOptionDescriptors({ configOptions, modeState }),
  };
}

const emptyAcpRegistryAvailableCommands = (): AcpRegistryAvailableCommands => ({
  slashCommands: [],
  skills: [],
});

/**
 * GitHub Copilot CLI advertises its Agent Skills as plain ACP commands, which it
 * runs as `/name`, and marks them apart from its own commands only with this
 * input hint (Copilot CLI 1.0.98: 53 skills carried it, none of its 32 commands).
 */
const SLASH_SKILL_INPUT_HINT = "instructions for the skill";
const SLASH_SKILL_PATH_PREFIX = "acp://command/";

function isSlashSkillCommand(command: EffectAcpSchema.AvailableCommand): boolean {
  return command.input?.hint?.trim().toLowerCase() === SLASH_SKILL_INPUT_HINT;
}

/**
 * Splits the latest ACP command advertisement into Studio's `/` and `$` menus.
 * A `$name` command is a skill the agent reads as `$name`; a Copilot skill
 * command is a skill the agent runs as `/name` (see rewriteAcpSlashSkillMentions).
 */
export function normalizeAcpRegistryCommands(
  commands: ReadonlyArray<EffectAcpSchema.AvailableCommand>,
): AcpRegistryAvailableCommands {
  const seen = new Set<string>();
  const slashCommands: Array<ServerProviderSlashCommand> = [];
  const skills: Array<ServerProviderSkill> = [];
  let accepted = 0;
  for (const command of commands) {
    const name = boundedOpaqueValue(command.name, MAX_ID_LENGTH);
    if (name === undefined) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const description = boundedText(command.description, MAX_DESCRIPTION_LENGTH);
    const hint = command.input ? boundedText(command.input.hint, MAX_DESCRIPTION_LENGTH) : "";
    if (name.startsWith("$")) {
      const skillName = boundedOpaqueValue(name.slice(1), MAX_ID_LENGTH);
      if (skillName === undefined) continue;
      skills.push({
        name: skillName,
        ...(description ? { description } : {}),
        path: `acp://skill/${encodeURIComponent(skillName)}`,
        scope: "agent",
        enabled: true,
      });
    } else if (isSlashSkillCommand(command)) {
      skills.push({
        name,
        ...(description ? { description } : {}),
        path: `${SLASH_SKILL_PATH_PREFIX}${encodeURIComponent(name)}`,
        scope: "agent",
        enabled: true,
      });
    } else {
      slashCommands.push({
        name,
        ...(description ? { description } : {}),
        ...(hint ? { input: { hint } } : {}),
      });
    }
    accepted += 1;
    if (accepted === MAX_COMMANDS) break;
  }
  return { slashCommands, skills };
}

const FENCE_OPEN = / {0,3}(`{3,}|~{3,})([^\n]*)/y;
const FENCE_CLOSE = / {0,3}(`+|~+)[ \t]*(?=\r?\n|$)/y;

/** The run opening a fence on the line starting at `i`, or null. A backtick fence's info string holds no backtick. */
function fenceOpenAt(text: string, i: number): string | null {
  FENCE_OPEN.lastIndex = i;
  const open = FENCE_OPEN.exec(text);
  if (!open) return null;
  return open[1]![0] === "`" && open[2]!.includes("`") ? null : open[1]!;
}

/** End of a fence opened at `start` with `run`: its closing line, or the text's end. */
function fenceEnd(text: string, start: number, run: string): number {
  for (let pos = text.indexOf("\n", start); pos !== -1; pos = text.indexOf("\n", pos + 1)) {
    FENCE_CLOSE.lastIndex = pos + 1;
    const close = FENCE_CLOSE.exec(text);
    if (close && close[1]![0] === run[0] && close[1]!.length >= run.length) {
      return FENCE_CLOSE.lastIndex;
    }
  }
  return text.length;
}

/** Start of the line after the one holding `i`, or the text's end. */
function nextLine(text: string, i: number): number {
  const newline = text.indexOf("\n", i);
  return newline === -1 ? text.length : newline + 1;
}

function isBlankLine(text: string, start: number, end: number): boolean {
  for (let i = start; i < end; i += 1) {
    const ch = text[i];
    if (ch !== " " && ch !== "\t" && ch !== "\r" && ch !== "\n") return false;
  }
  return true;
}

/**
 * Inline code spans in `[from, to)`: a backtick run up to the next run of the
 * same length. A run with no such partner is literal. Linear in the slice.
 */
function pushInlineRanges(
  text: string,
  from: number,
  to: number,
  ranges: Array<readonly [number, number]>,
): void {
  const runs: Array<readonly [number, number]> = [];
  for (let i = from; i < to; i += 1) {
    if (text[i] !== "`") continue;
    const start = i;
    while (i + 1 < to && text[i + 1] === "`") i += 1;
    runs.push([start, i + 1]);
  }
  const partner = Array.from({ length: runs.length }, () => -1);
  const nextOfLength = new Map<number, number>();
  for (let k = runs.length - 1; k >= 0; k -= 1) {
    const length = runs[k]![1] - runs[k]![0];
    partner[k] = nextOfLength.get(length) ?? -1;
    nextOfLength.set(length, k);
  }
  for (let k = 0; k < runs.length; k += 1) {
    const close = partner[k]!;
    if (close === -1) continue;
    ranges.push([runs[k]![0], runs[close]![1]]);
    k = close;
  }
}

/**
 * Markdown code ranges, in order and in linear time. Blocks come first: a
 * backtick or tilde fence runs to a line holding a run of its character at
 * least as long (or to the end); other text splits into paragraphs at blank
 * lines and fences, and an inline span never crosses a paragraph.
 */
function codeRanges(text: string): ReadonlyArray<readonly [number, number]> {
  const ranges: Array<readonly [number, number]> = [];
  let i = 0;
  while (i < text.length) {
    const run = fenceOpenAt(text, i);
    if (run) {
      const end = fenceEnd(text, i, run);
      ranges.push([i, end]);
      i = nextLine(text, end);
      continue;
    }
    let end = nextLine(text, i);
    if (!isBlankLine(text, i, end)) {
      while (end < text.length) {
        const after = nextLine(text, end);
        if (isBlankLine(text, end, after) || fenceOpenAt(text, end)) break;
        end = after;
      }
      pushInlineRanges(text, i, end, ranges);
    }
    i = end;
  }
  return ranges;
}

/**
 * Composers insert `$name` for a skill. An agent that runs its skills as
 * `/name` (Copilot) gets `/name` for each skill it advertised that way, at the
 * start of the message or inside it, as its docs allow. Every other `$` token
 * is left alone, as is anything inside code (a fenced example, `echo $HOME`).
 */
export function rewriteAcpSlashSkillMentions(
  prompt: string,
  commands: AcpRegistryAvailableCommands | undefined,
): string {
  const names = new Set(
    (commands?.skills ?? [])
      .filter((skill) => skill.path.startsWith(SLASH_SKILL_PATH_PREFIX))
      .map((skill) => skill.name),
  );
  if (names.size === 0) return prompt;
  const ranges = codeRanges(prompt);
  let range = 0;
  return prompt.replace(
    SKILL_MENTION_PATTERN,
    (match, prefix: string, name: string, offset: number) => {
      const at = offset + prefix.length;
      while (range < ranges.length && ranges[range]![1] <= at) range += 1;
      const inCode = range < ranges.length && ranges[range]![0] <= at;
      return !inCode && names.has(name) ? `${prefix}/${name}` : match;
    },
  );
}

/**
 * The user's text for an ACP turn, rewritten against the commands its own
 * session advertised, or the instance's latest advertisement when that session
 * has not advertised yet (a new session's first turn).
 */
export function rewriteAcpUserText(
  text: string,
  sessionCommands: ReadonlyArray<EffectAcpSchema.AvailableCommand> | undefined,
  instanceCommands: AcpRegistryAvailableCommands | undefined,
): string {
  return rewriteAcpSlashSkillMentions(
    text,
    sessionCommands === undefined
      ? instanceCommands
      : normalizeAcpRegistryCommands(sessionCommands),
  );
}

/** Builds the bounded wire result from a successfully created disposable ACP session. */
export function acpRegistryProbeResult(
  instanceId: ProviderInstanceId,
  started: AcpSessionRuntime.AcpSessionRuntimeStartResult,
  icon: string | null = null,
  spawn?: AcpRegistryAuthSpawnContext,
): AcpRegistryProbeResult {
  const liveConfiguration = normalizeAcpRegistryLiveConfiguration(
    started.sessionSetupResult.configOptions ?? [],
    parseSessionModeState(started.sessionSetupResult),
    started.sessionSetupResult.models,
  );
  return AcpRegistryProbeResult.make({
    instanceId,
    ready: true,
    icon,
    authMethods: normalizeAcpRegistryAuthMethods(started.initializeResult.authMethods, spawn),
    sessionManagement: {
      canList: started.initializeResult.agentCapabilities?.sessionCapabilities?.list != null,
      canLoad: started.initializeResult.agentCapabilities?.loadSession === true,
      canResume: started.initializeResult.agentCapabilities?.sessionCapabilities?.resume != null,
      canLogout: started.initializeResult.agentCapabilities?.auth?.logout != null,
      canDelete: started.initializeResult.agentCapabilities?.sessionCapabilities?.delete != null,
      canConfigureProviders: started.initializeResult.agentCapabilities?.providers != null,
    },
    ...liveConfiguration,
  });
}

export function acpRegistryProbeFailure(
  error: EffectAcpErrors.AcpError,
  authMethods: ReadonlyArray<AcpRegistryProbeAuthMethod> = [],
  authAction?: AcpRegistryUrlAuthAction,
  agentId?: string,
): AcpRegistryOperationError {
  const detail = error._tag === "AcpTransportError" && error.detail ? error.detail : error.message;
  // Signed in, then refused by the provider: still not usable, but signing in
  // again cannot fix it, so it carries its own refusal and message.
  const refusal = providerAccountRefusal(error, agentId) ?? providerAccountRefusal(detail, agentId);
  if (refusal !== undefined)
    return new AcpRegistryOperationError({
      reason: "authentication_failed",
      message: providerAccountRefusalMessage(refusal, detail),
      refusal,
      cause: error,
      ...(authMethods.length > 0 ? { authMethods } : {}),
      ...(authAction === undefined ? {} : { authAction }),
    });
  const authenticationFailed =
    (error._tag === "AcpRequestError" && error.code === -32000) ||
    /\b(?:authenticat(?:e|ed|es|ing|ion)|credentials?|log(?:[\s-]+)?in)\b/iu.test(detail);
  return new AcpRegistryOperationError({
    reason: authenticationFailed ? "authentication_failed" : "probe_failed",
    message: authenticationFailed
      ? "The ACP agent could not complete authentication."
      : "The ACP agent could not create a test session.",
    cause: error,
    ...(authMethods.length > 0 ? { authMethods } : {}),
    ...(authAction === undefined ? {} : { authAction }),
  });
}

export interface AcpRegistryConfigurationProbeInput {
  readonly instanceId: ProviderInstanceId;
  readonly settings: AcpRegistrySettings;
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
}

type AcpRegistryManagementInput = AcpRegistryConfigurationProbeInput;

export interface AcpRegistryConfigurationProbeResult {
  readonly probe: AcpRegistryProbeResult;
  readonly slashCommands: ReadonlyArray<ServerProviderSlashCommand>;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
}

export type AcpRegistryConfigurationProbe<Requirements = never> = (
  input: AcpRegistryConfigurationProbeInput,
) => Effect.Effect<AcpRegistryConfigurationProbeResult, AcpRegistryOperationError, Requirements>;

/** Starts and immediately disposes an ACP session for one already-decoded configuration. */
export const probeAcpRegistryConfiguration = Effect.fn("AcpRegistryProbe.probeConfiguration")(
  function* (
    input: AcpRegistryConfigurationProbeInput,
  ): Effect.fn.Return<
    AcpRegistryConfigurationProbeResult,
    AcpRegistryOperationError,
    AcpRegistrySupport.AcpRegistryCatalog | ChildProcessSpawner.ChildProcessSpawner | Crypto.Crypto
  > {
    const catalog = yield* AcpRegistrySupport.AcpRegistryCatalog;
    const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const crypto = yield* Crypto.Crypto;
    const pty = yield* Effect.serviceOption(PtyAdapter.PtyAdapter);

    const result = yield* Effect.gen(function* () {
      // Resolution may install a missing registry package. Keep it inside the
      // probe deadline so a provider refresh cannot inherit the installer's
      // much longer timeout.
      const resolved = yield* catalog
        .resolve(input.settings, input.cwd, input.environment)
        .pipe(Effect.mapError(AcpRegistrySupport.toAcpRegistryOperationError));
      const authMethodsRef = yield* Ref.make<ReadonlyArray<AcpRegistryProbeAuthMethod>>([]);
      const authActionRef = yield* Ref.make<AcpRegistryUrlAuthAction | undefined>(undefined);
      const runtimeCoordinator = yield* Effect.serviceOption(
        AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator,
      );
      const runtimeContext = yield* Layer.build(
        AcpSessionRuntime.layer({
          spawn: yield* Effect.promise(() =>
            backgroundCopilotSpawn(input.settings, resolved, input.cwd, input.environment),
          ),
          cwd: input.cwd,
          clientCapabilities: {
            auth: { terminal: Option.isSome(pty) },
            elicitation: { url: {} },
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: "studio-code-provider-test", version: "0.0.0" },
          authenticateOnAuthRequired: false,
          onInitialized: (initializeResult) =>
            Ref.set(
              authMethodsRef,
              normalizeAcpRegistryAuthMethods(initializeResult.authMethods, {
                command: resolved.spawn.command,
                args: resolved.spawn.args,
              }),
            ),
          ...(input.settings.authMethodId ? { authMethodId: input.settings.authMethodId } : {}),
        }).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, childProcessSpawner),
              Layer.succeed(Crypto.Crypto, crypto),
            ),
          ),
        ),
      );
      const runtime = yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
        Effect.provide(runtimeContext),
      );
      const commandsRef = yield* Ref.make<AcpRegistryAvailableCommands>(
        emptyAcpRegistryAvailableCommands(),
      );
      const commandsAdvertised = yield* Deferred.make<void>();
      yield* runtime.handleElicitation((request) =>
        Effect.gen(function* () {
          if (
            request.mode !== "url" ||
            !("url" in request) ||
            !("elicitationId" in request) ||
            typeof request.url !== "string" ||
            typeof request.elicitationId !== "string"
          ) {
            return { action: "decline" } as const;
          }
          const url = normalizeAcpRegistryWebUrl(request.url);
          const elicitationId = boundedOpaqueValue(request.elicitationId, MAX_ID_LENGTH);
          if (url === undefined || elicitationId === undefined) {
            return { action: "decline" } as const;
          }
          const action: AcpRegistryUrlAuthAction = {
            elicitationId,
            url,
            message: boundedText(request.message, MAX_DESCRIPTION_LENGTH),
          };
          yield* Ref.set(authActionRef, action);
          const accepted = yield* Option.match(runtimeCoordinator, {
            onNone: () => Effect.succeed(false),
            onSome: (coordinator) => coordinator.requestUrlAuthentication(input.instanceId, action),
          });
          return accepted ? ({ action: "accept" } as const) : ({ action: "decline" } as const);
        }),
      );
      yield* runtime.handleSessionUpdate((notification) => {
        const update = notification.update;
        return update.sessionUpdate === "available_commands_update"
          ? Ref.set(commandsRef, normalizeAcpRegistryCommands(update.availableCommands)).pipe(
              Effect.andThen(Deferred.succeed(commandsAdvertised, undefined)),
              Effect.asVoid,
            )
          : Effect.void;
      });
      const startResult = yield* Effect.result(runtime.start());
      if (Result.isFailure(startResult)) {
        return yield* acpRegistryProbeFailure(
          startResult.failure,
          yield* Ref.get(authMethodsRef),
          yield* Ref.get(authActionRef),
          input.settings.source === "local" ? undefined : input.settings.agentId,
        );
      }
      const started = startResult.success;
      yield* Deferred.await(commandsAdvertised).pipe(
        Effect.timeoutOption(COMMAND_ADVERTISEMENT_GRACE),
      );
      return { resolved, started, commands: yield* Ref.get(commandsRef) };
    }).pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: PROBE_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new AcpRegistryOperationError({
              reason: "probe_failed",
              message: `The ACP agent did not resolve and create a test session within ${PROBE_TIMEOUT_SECONDS} seconds. Package installation or agent startup may be slow; this check retries on the next provider refresh.`,
            }),
          ),
      }),
      Effect.mapError((error) =>
        error._tag === "AcpRegistryOperationError"
          ? error
          : acpRegistryProbeFailure(
              error,
              [],
              undefined,
              input.settings.source === "local" ? undefined : input.settings.agentId,
            ),
      ),
    );
    return {
      probe: acpRegistryProbeResult(
        input.instanceId,
        result.started,
        result.resolved.agent?.icon ?? null,
        {
          command: result.resolved.spawn.command,
          args: result.resolved.spawn.args,
        },
      ),
      slashCommands: result.commands.slashCommands,
      skills: result.commands.skills,
    };
  },
);

const MANAGEMENT_TIMEOUT = Duration.seconds(60);

const makeAcpRegistryManagementRuntime = Effect.fn("AcpRegistryProbe.makeManagementRuntime")(
  function* (input: AcpRegistryManagementInput) {
    const catalog = yield* AcpRegistrySupport.AcpRegistryCatalog;
    const childProcessSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const crypto = yield* Crypto.Crypto;
    const runtimeCoordinator = yield* Effect.serviceOption(
      AcpRegistryRuntimeCoordinator.AcpRegistryRuntimeCoordinator,
    );
    const resolved = yield* catalog
      .resolve(input.settings, input.cwd, input.environment)
      .pipe(Effect.mapError(AcpRegistrySupport.toAcpRegistryOperationError));
    const runtimeContext = yield* Layer.build(
      AcpSessionRuntime.layer({
        spawn: yield* Effect.promise(() =>
          backgroundCopilotSpawn(input.settings, resolved, input.cwd, input.environment),
        ),
        cwd: input.cwd,
        clientCapabilities: {
          auth: { terminal: false },
          elicitation: { url: {} },
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: { name: "studio-code-session-manager", version: "0.0.0" },
        authenticateOnAuthRequired: false,
        ...(input.settings.authMethodId ? { authMethodId: input.settings.authMethodId } : {}),
      }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, childProcessSpawner),
            Layer.succeed(Crypto.Crypto, crypto),
          ),
        ),
      ),
    );
    const runtime = yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
      Effect.provide(runtimeContext),
    );
    yield* runtime.handleElicitation((request) =>
      Effect.gen(function* () {
        if (
          request.mode !== "url" ||
          !("url" in request) ||
          !("elicitationId" in request) ||
          typeof request.url !== "string" ||
          typeof request.elicitationId !== "string"
        ) {
          return { action: "decline" } as const;
        }
        const url = normalizeAcpRegistryWebUrl(request.url);
        const elicitationId = boundedOpaqueValue(request.elicitationId, MAX_ID_LENGTH);
        if (url === undefined || elicitationId === undefined) {
          return { action: "decline" } as const;
        }
        const action: AcpRegistryUrlAuthAction = {
          elicitationId,
          url,
          message: boundedText(request.message, MAX_DESCRIPTION_LENGTH),
        };
        const accepted = yield* Option.match(runtimeCoordinator, {
          onNone: () => Effect.succeed(false),
          onSome: (coordinator) => coordinator.requestUrlAuthentication(input.instanceId, action),
        });
        return accepted ? ({ action: "accept" } as const) : ({ action: "decline" } as const);
      }),
    );
    return runtime;
  },
);

function managementFailure(
  operation:
    | "list"
    | "delete"
    | "providers_list"
    | "providers_set"
    | "providers_disable"
    | "logout",
  error: EffectAcpErrors.AcpError | AcpRegistryOperationError,
  settings: AcpRegistrySettings,
): AcpRegistryOperationError {
  if (error._tag === "AcpRegistryOperationError") return error;
  if (error._tag === "AcpRequestError" && error.code === -32601) {
    if (operation === "list") {
      return new AcpRegistryOperationError({
        reason: "session_list_unsupported",
        message: "The ACP agent does not advertise session listing.",
        cause: error,
      });
    }
    if (operation === "delete") {
      return new AcpRegistryOperationError({
        reason: "session_delete_unsupported",
        message: "The ACP agent does not advertise session deletion.",
        cause: error,
      });
    }
    if (operation.startsWith("providers_")) {
      return new AcpRegistryOperationError({
        reason: "providers_unsupported",
        message: "The ACP agent does not advertise provider configuration.",
        cause: error,
      });
    }
    return new AcpRegistryOperationError({
      reason: "logout_unsupported",
      message: "The ACP agent does not advertise logout.",
      cause: error,
    });
  }
  const classified = acpRegistryProbeFailure(
    error,
    [],
    undefined,
    settings.source === "local" ? undefined : settings.agentId,
  );
  if (classified.reason === "authentication_failed") return classified;
  const failure =
    operation === "delete"
      ? { reason: "session_delete_failed" as const, message: "Could not delete the ACP session." }
      : operation === "providers_list"
        ? { reason: "providers_list_failed" as const, message: "Could not list ACP providers." }
        : operation === "providers_set" || operation === "providers_disable"
          ? {
              reason: "provider_configuration_failed" as const,
              message: "Could not update the ACP provider configuration.",
            }
          : undefined;
  return failure === undefined
    ? classified
    : new AcpRegistryOperationError({ ...failure, cause: error });
}

export const listAcpRegistrySessions = Effect.fn("AcpRegistryProbe.listSessions")(
  function* (input: AcpRegistryManagementInput & { readonly cursor?: string }) {
    const runtime = yield* makeAcpRegistryManagementRuntime(input);
    const initialized = yield* runtime.initialize();
    const listed = yield* runtime.listSessions(input.cursor);
    const sessions = listed.sessions.slice(0, 256).flatMap((session) => {
      const sessionId = boundedOpaqueValue(session.sessionId, 1_024);
      const cwd = boundedOpaqueValue(session.cwd, 4_096);
      if (sessionId === undefined || cwd === undefined) return [];
      return [
        {
          sessionId,
          cwd,
          additionalDirectories: (session.additionalDirectories ?? [])
            .flatMap((directory) => {
              const normalized = boundedOpaqueValue(directory, 4_096);
              return normalized === undefined ? [] : [normalized];
            })
            .slice(0, 32),
          title:
            session.title === undefined || session.title === null
              ? null
              : boundedText(session.title, 1_024) || null,
          updatedAt:
            session.updatedAt === undefined || session.updatedAt === null
              ? null
              : boundedText(session.updatedAt, 128) || null,
          importedThreadId: null,
        },
      ];
    });
    return AcpRegistryListSessionsResult.make({
      sessions,
      nextCursor:
        listed.nextCursor === undefined || listed.nextCursor === null
          ? null
          : boundedText(listed.nextCursor, 2_048) || null,
      canLoad: initialized.agentCapabilities?.loadSession === true,
      canResume: initialized.agentCapabilities?.sessionCapabilities?.resume != null,
      canDelete: initialized.agentCapabilities?.sessionCapabilities?.delete != null,
    });
  },
  (effect, input) =>
    effect.pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: MANAGEMENT_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new AcpRegistryOperationError({
              reason: "probe_failed",
              message: "The ACP session list request timed out.",
            }),
          ),
      }),
      Effect.mapError((error) => managementFailure("list", error, input.settings)),
    ),
);

export const deleteAcpRegistrySession = Effect.fn("AcpRegistryProbe.deleteSession")(
  function* (input: AcpRegistryManagementInput & { readonly sessionId: string }) {
    const runtime = yield* makeAcpRegistryManagementRuntime(input);
    yield* runtime.deleteSession(input.sessionId);
  },
  (effect, input) =>
    effect.pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: MANAGEMENT_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new AcpRegistryOperationError({
              reason: "session_delete_failed",
              message: "The ACP session delete request timed out.",
            }),
          ),
      }),
      Effect.mapError((error) => managementFailure("delete", error, input.settings)),
    ),
);

export const listAcpRegistryProviders = Effect.fn("AcpRegistryProbe.listProviders")(
  function* (input: AcpRegistryManagementInput) {
    const runtime = yield* makeAcpRegistryManagementRuntime(input);
    const listed = yield* runtime.listProviders;
    return AcpRegistryListProvidersResult.make({
      providers: listed.providers.slice(0, 64).flatMap((provider) => {
        const providerId = boundedOpaqueValue(provider.providerId, 256);
        if (providerId === undefined) return [];
        const supported = provider.supported
          .flatMap((protocol) => {
            const value = boundedOpaqueValue(protocol, 64);
            return value === undefined ? [] : [value];
          })
          .slice(0, 16);
        const current = provider.current;
        const currentApiType =
          current == null ? undefined : boundedOpaqueValue(current.apiType, 64);
        const currentBaseUrl =
          current == null ? undefined : normalizeAcpRegistryWebUrl(current.baseUrl);
        return [
          {
            providerId,
            supported,
            required: provider.required,
            current:
              currentApiType === undefined || currentBaseUrl === undefined
                ? null
                : { apiType: currentApiType, baseUrl: currentBaseUrl },
          },
        ];
      }),
    });
  },
  (effect, input) =>
    effect.pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: MANAGEMENT_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new AcpRegistryOperationError({
              reason: "providers_list_failed",
              message: "The ACP provider list request timed out.",
            }),
          ),
      }),
      Effect.mapError((error) => managementFailure("providers_list", error, input.settings)),
    ),
);

export const setAcpRegistryProvider = Effect.fn("AcpRegistryProbe.setProvider")(
  function* (input: AcpRegistryManagementInput & EffectAcpSchema.SetProviderRequest) {
    const runtime = yield* makeAcpRegistryManagementRuntime(input);
    yield* runtime.setProvider({
      providerId: input.providerId,
      apiType: input.apiType,
      baseUrl: input.baseUrl,
      ...(input.headers === undefined ? {} : { headers: input.headers }),
    });
  },
  (effect, input) =>
    effect.pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: MANAGEMENT_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new AcpRegistryOperationError({
              reason: "provider_configuration_failed",
              message: "The ACP provider configuration request timed out.",
            }),
          ),
      }),
      Effect.mapError((error) => managementFailure("providers_set", error, input.settings)),
    ),
);

export const disableAcpRegistryProvider = Effect.fn("AcpRegistryProbe.disableProvider")(
  function* (input: AcpRegistryManagementInput & { readonly providerId: string }) {
    const runtime = yield* makeAcpRegistryManagementRuntime(input);
    yield* runtime.disableProvider(input.providerId);
  },
  (effect, input) =>
    effect.pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: MANAGEMENT_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new AcpRegistryOperationError({
              reason: "provider_configuration_failed",
              message: "The ACP provider disable request timed out.",
            }),
          ),
      }),
      Effect.mapError((error) => managementFailure("providers_disable", error, input.settings)),
    ),
);

export const logoutAcpRegistry = Effect.fn("AcpRegistryProbe.logout")(
  function* (input: AcpRegistryManagementInput) {
    const runtime = yield* makeAcpRegistryManagementRuntime(input);
    yield* runtime.logout;
  },
  (effect, input) =>
    effect.pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: MANAGEMENT_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new AcpRegistryOperationError({
              reason: "probe_failed",
              message: "The ACP logout request timed out.",
            }),
          ),
      }),
      Effect.mapError((error) => managementFailure("logout", error, input.settings)),
    ),
);
