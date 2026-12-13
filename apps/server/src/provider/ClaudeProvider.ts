import {
  type ClaudeSettings,
  type ModelCapabilities,
  type ServerProvider,
  type ServerProviderSlashCommand,
  type ServerProviderResetCredits,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { createModelCapabilities } from "@specweave-studio/shared/model";
import { resolveSpawnCommand } from "@specweave-studio/shared/shell";
import {
  query as claudeQuery,
  type Options as ClaudeQueryOptions,
  type SlashCommand as ClaudeSlashCommand,
  type SDKControlGetUsageResponse,
  type SDKUserMessage,
  type SettingSource,
  type ModelInfo,
} from "@anthropic-ai/claude-agent-sdk";
import { mergeClaudeNativeModels } from "./ClaudeNativeModels.ts";

import {
  buildServerProvider,
  COMPACT_SLASH_COMMAND,
  AUTH_PROBE_TIMEOUT_MS,
  CLAUDE_STATUS_CHECK_FAILED,
  DEFAULT_TIMEOUT_MS,
  answerOrRetry,
  isCommandMissingCause,
  noAnswerMessage,
  parseGenericCliVersion,
  providerModelsFromSettings,
  spawnAndCollect,
  type ServerProviderDraft,
} from "./providerSnapshot.ts";
import { resolveClaudeSdkExecutablePath } from "./Drivers/ClaudeExecutable.ts";
import {
  claudeNotSignedInMessage,
  makeClaudeEnvironment,
  resolveClaudeHomePath,
} from "./Drivers/ClaudeHome.ts";
import { discoverClaudeSkillsReport } from "./Drivers/ClaudeSkills.ts";
import type { ProviderWorkspaceSnapshot } from "./ProviderDriver.ts";
import { makeUnavailableUsageLimits } from "./providerUsageLimits.ts";
import { claudeSubscriptionKey } from "./subscriptionIdentity.ts";
import {
  type ClaudeScopedLimitNames,
  claudeUsageResponseToLimits,
  recordClaudeUsageResponse,
} from "./claudeUsageLimits.ts";
import {
  BUNDLED_CLAUDE_MODEL_CATALOG,
  type ClaudeModelCatalog,
  formatClaudeVersionUpgradeMessage,
  resolveClaudeModelsForVersion,
} from "./ClaudeModelCatalog.ts";

const DEFAULT_CLAUDE_MODEL_CAPABILITIES: ModelCapabilities = createModelCapabilities({
  optionDescriptors: [],
});

const CLAUDE_PRESENTATION = {
  displayName: "Claude",
  showInteractionModeToggle: true,
  reportsContextWindow: true,
} as const;

const decodeNativeSubscriptionAuthStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      loggedIn: Schema.Literals([true]),
      authMethod: Schema.Literals(["claude.ai"]),
      apiProvider: Schema.Literals(["firstParty"]),
      email: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
);
const decodeSignedOutAuthStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ loggedIn: Schema.Literals([false]) })),
);
const decodeConsoleProfileAuthStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      loggedIn: Schema.Literals([true]),
      authMethod: Schema.Literals(["oauth_token"]),
      apiProvider: Schema.Literals(["firstParty"]),
    }),
  ),
);
/** `claude auth status --text` names a Claude Console sign-in as an OAuth profile. */
const CONSOLE_PROFILE_STATUS_LINE = /^Profile:\s*credentials-file\s*\u00b7\s*user_oauth\s*\u00b7/m;
/** Each of these supplies or redirects the token, so "oauth_token" would not mean the profile. */
const CLAUDE_TOKEN_OVERRIDE_ENV = [
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
] as const;
function overridesClaudeToken(environment: NodeJS.ProcessEnv): boolean {
  return CLAUDE_TOKEN_OVERRIDE_ENV.some((name) => {
    const value = environment[name]?.trim() ?? "";
    return value.length > 0 && value !== "0" && value !== "false";
  });
}
export interface ClaudeConsoleProfile {
  readonly email: string | undefined;
  readonly organization: string | undefined;
}

/** `Email:` and `Organization:` from `claude auth status --text` for a Console profile. */
export function parseClaudeConsoleProfile(stdout: string): ClaudeConsoleProfile {
  const line = (label: string) =>
    new RegExp(`^${label}:\\s*(.+)$`, "m").exec(stdout)?.[1]?.trim() || undefined;
  return {
    email: line("Email"),
    // "EasyChamp · 3f9b…": the name is enough, the id is noise.
    organization: line("Organization")?.split("\u00b7")[0]?.trim() || undefined,
  };
}

export interface ClaudeAiLogin {
  readonly email: string;
  readonly subscription: boolean;
}

/**
 * The claude.ai login the CLI keeps in its global config, read without
 * spawning anything or touching the keychain. Only the account's email and
 * billing kind are read; tokens never live in this file.
 */
const readClaudeAiLogin = Effect.fn("readClaudeAiLogin")(function* (
  claudeSettings: ClaudeSettings,
  environment: NodeJS.ProcessEnv,
): Effect.fn.Return<ClaudeAiLogin | undefined, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const claudeEnvironment = yield* makeClaudeEnvironment(claudeSettings, environment);
  const root = claudeEnvironment.CLAUDE_CONFIG_DIR?.trim() || claudeEnvironment.HOME?.trim();
  if (!root) return undefined;
  const raw = yield* fs
    .readFileString(path.join(root, ".claude.json"))
    .pipe(Effect.orElseSucceed(() => undefined));
  return raw === undefined ? undefined : parseClaudeAiLogin(raw);
});

export function parseClaudeAiLogin(raw: string): ClaudeAiLogin | undefined {
  try {
    const account = (JSON.parse(raw) as { readonly oauthAccount?: unknown }).oauthAccount;
    if (typeof account !== "object" || account === null) return undefined;
    const { emailAddress, billingType } = account as {
      readonly emailAddress?: unknown;
      readonly billingType?: unknown;
    };
    if (typeof emailAddress !== "string" || emailAddress.trim().length === 0) return undefined;
    return {
      email: emailAddress.trim(),
      subscription: typeof billingType === "string" && billingType.includes("subscription"),
    };
  } catch {
    return undefined;
  }
}

/** Why a Console sign-in shows no limits, and which subscription it is hiding. */
export function claudeConsoleOverrideMessage(
  profile: ClaudeConsoleProfile | undefined,
  login: ClaudeAiLogin | undefined,
): string {
  const who = [profile?.email, profile?.organization].filter(Boolean).join(", ");
  const head = `Claude Code here uses a Claude Console API sign-in${who ? ` (${who})` : ""}, so turns bill the API and no subscription limits apply.`;
  if (!login || (profile?.email && login.email.toLowerCase() === profile.email.toLowerCase())) {
    return head;
  }
  return `${head} It takes precedence over the claude.ai ${login.subscription ? "subscription" : "login"} ${login.email}. Sign out of the Console profile (~/.config/anthropic) to use that ${login.subscription ? "subscription" : "login"} again.`;
}

export const CLAUDE_CONSOLE_AUTH = {
  type: "apiKey",
  label: "Claude Console (API Usage Billing)",
} as const;

function toTitleCaseWords(value: string): string {
  const parts: Array<string> = [];
  for (const part of value.split(/[\s_-]+/g)) {
    if (part.length > 0) {
      parts.push(part[0]!.toUpperCase() + part.slice(1).toLowerCase());
    }
  }
  return parts.join(" ");
}

function claudeSubscriptionLabel(subscriptionType: string | undefined): string | undefined {
  const normalized = subscriptionType?.toLowerCase().replace(/[\s_-]+/g, "");
  if (!normalized) return undefined;

  switch (normalized) {
    case "claudemaxsubscription":
      return "Max";
    case "claudemax5xsubscription":
      return "Max 5x";
    case "claudemax20xsubscription":
      return "Max 20x";
    case "claudeultra":
    case "claudeultrasubscription":
      return "Ultra";
    case "claudeenterprisesubscription":
      return "Enterprise";
    case "claudeteamsubscription":
      return "Team";
    case "claudeprosubscription":
      return "Pro";
    case "claudefreesubscription":
      return "Free";
    case "max":
    case "maxplan":
      return "Max";
    case "max5":
      return "Max 5x";
    case "max20":
      return "Max 20x";
    case "ultra":
      return "Ultra";
    case "enterprise":
      return "Enterprise";
    case "team":
      return "Team";
    case "pro":
      return "Pro";
    case "free":
      return "Free";
    default:
      return toTitleCaseWords(subscriptionType!);
  }
}

function normalizeClaudeAuthMethod(authMethod: string | undefined): string | undefined {
  const normalized = authMethod?.toLowerCase().replace(/[\s_-]+/g, "");
  if (!normalized) return undefined;
  if (
    normalized === "apikey" ||
    normalized === "anthropicapikey" ||
    normalized === "anthropicauthtoken"
  ) {
    return "apiKey";
  }
  return undefined;
}

function formatClaudeSubscriptionAuthLabel(subscriptionType: string): string {
  const subscriptionLabel =
    claudeSubscriptionLabel(subscriptionType) ?? toTitleCaseWords(subscriptionType);
  const normalized = subscriptionLabel.toLowerCase().replace(/[\s_-]+/g, "");

  if (normalized.startsWith("claude") && normalized.endsWith("subscription")) {
    return subscriptionLabel;
  }
  if (normalized.startsWith("claude")) {
    return `${subscriptionLabel} Subscription`;
  }
  if (normalized.endsWith("subscription")) {
    return `Claude ${subscriptionLabel}`;
  }
  return `Claude ${subscriptionLabel} Subscription`;
}

const statusCheckFailedAuth = {
  type: CLAUDE_STATUS_CHECK_FAILED,
  label: "Status check did not finish",
} as const;

export function claudeAuthMetadata(input: {
  readonly subscriptionType: string | undefined;
  readonly authMethod: string | undefined;
}): { readonly type: string; readonly label: string } | undefined {
  if (normalizeClaudeAuthMethod(input.authMethod) === "apiKey") {
    return {
      type: "apiKey",
      label: "Claude API Key",
    };
  }

  const method = input.authMethod?.toLowerCase().replace(/[\s_.-]+/g, "");
  // A claimed plan does not prove consumer authorization. Legacy bearer
  // sources especially cannot establish independent native profile isolation.
  if (method !== "oauth" && method !== "claudeai" && method !== "claudeaioauth") {
    return { type: "subscription-auth-unverified", label: "Subscription authorization unverified" };
  }

  if (input.subscriptionType) {
    return {
      type: input.subscriptionType,
      label: formatClaudeSubscriptionAuthLabel(input.subscriptionType),
    };
  }

  return undefined;
}

function apiProviderAuthMetadata(
  apiProvider: string | undefined,
): { readonly type: string; readonly label: string } | undefined {
  return apiProvider === "bedrock" ? { type: "bedrock", label: "Amazon Bedrock" } : undefined;
}

// ── SDK capability probe ────────────────────────────────────────────

// Amazon Bedrock initializes far slower than first-party auth: the SDK boots the
// Bedrock backend and runs the `awsAuthRefresh` credential hook before returning
// account info. The previous 8s budget expired mid-init, so the probe returned
// `undefined` and left the provider unverified and unselectable in the picker.
const CAPABILITIES_PROBE_TIMEOUT_MS = 25_000;

/**
 * Keep workspace-scoped command discovery intact while isolating the periodic
 * health check from configured MCP servers.
 */
export const CLAUDE_CAPABILITIES_PROBE_SETTING_SOURCES = [
  "user",
  "project",
  "local",
] as const satisfies ReadonlyArray<SettingSource>;

/** Build the exact SDK options used by the periodic Claude capability probe. */
export function buildClaudeCapabilitiesProbeQueryOptions(input: {
  readonly executablePath: string;
  readonly abortController: AbortController;
  readonly environment: NodeJS.ProcessEnv;
  readonly cwd: string | undefined;
}): ClaudeQueryOptions {
  return {
    persistSession: false,
    pathToClaudeCodeExecutable: input.executablePath,
    abortController: input.abortController,
    settingSources: [...CLAUDE_CAPABILITIES_PROBE_SETTING_SOURCES],
    // The probe keeps filesystem setting sources for slash-command discovery,
    // but must not run the user's hooks: it fires every few minutes, so
    // SessionStart hooks would run on every health check.
    settings: { disableAllHooks: true },
    allowedTools: [],
    // Ignore MCP definitions from every filesystem setting source above. The
    // SDK combines this empty explicit map with --strict-mcp-config.
    mcpServers: {},
    strictMcpConfig: true,
    env: {
      ...input.environment,
      // Connected claude.ai MCP servers are discovered outside filesystem
      // config; disable them independently for this health check.
      ENABLE_CLAUDEAI_MCP_SERVERS: "false",
      // This is a noninteractive health check, so IDE discovery cannot add any
      // useful capability data. Skipping it also avoids Claude spawning a
      // Windows `tasklist | findstr` process tree on every periodic refresh.
      FORCE_CODE_TERMINAL: undefined,
      CLAUDE_CODE_AUTO_CONNECT_IDE: "0",
      CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: "1",
    },
    ...(input.cwd ? { cwd: input.cwd } : {}),
    stderr: () => {},
  };
}

function nonEmptyProbeString(value: string): string | undefined {
  const candidate = value.trim();
  return candidate ? candidate : undefined;
}

type ClaudeCapabilitiesProbe = {
  readonly models?: ReadonlyArray<ModelInfo>;
  readonly email: string | undefined;
  /** The organization the SDK names for the sign-in; part of the subscription key. */
  readonly organization?: string | undefined;
  readonly subscriptionType: string | undefined;
  readonly tokenSource: string | undefined;
  /**
   * Where the CLI resolved an API key from (`ANTHROPIC_API_KEY`,
   * `apiKeyHelper`), reported apart from `tokenSource`. Present only when a
   * key was resolved; with it and no plan, turns are billed to the key.
   */
  readonly apiKeySource?: string | undefined;
  /**
   * Active API backend reported by the SDK's `AccountInfo`. Anthropic OAuth
   * login only applies when `"firstParty"`; for Amazon Bedrock (`"bedrock"`)
   * the subscription/token fields are absent and auth is external AWS creds.
   */
  readonly apiProvider: string | undefined;
  readonly slashCommands: ReadonlyArray<ServerProviderSlashCommand>;
  /**
   * Subscription windows from the SDK's `get_usage` control request, or
   * `undefined` when the request itself failed. Absent windows on an
   * otherwise successful response mean the account has none (API key).
   */
  readonly usageObservedAt?: string;
  readonly usage?: Pick<SDKControlGetUsageResponse, "rate_limits_available" | "rate_limits">;
};

function parseClaudeInitializationCommands(
  commands: ReadonlyArray<ClaudeSlashCommand> | undefined,
): ReadonlyArray<ServerProviderSlashCommand> {
  return dedupeSlashCommands(
    (commands ?? []).flatMap((command) => {
      const name = nonEmptyProbeString(command.name);
      if (!name) {
        return [];
      }

      const description = nonEmptyProbeString(command.description);
      const argumentHint = nonEmptyProbeString(command.argumentHint);

      return [
        {
          name,
          ...(description ? { description } : {}),
          ...(argumentHint ? { input: { hint: argumentHint } } : {}),
        } satisfies ServerProviderSlashCommand,
      ];
    }),
  );
}

function dedupeSlashCommands(
  commands: ReadonlyArray<ServerProviderSlashCommand>,
): ReadonlyArray<ServerProviderSlashCommand> {
  const commandsByName = new Map<string, ServerProviderSlashCommand>();

  for (const command of commands) {
    const name = nonEmptyProbeString(command.name);
    if (!name) {
      continue;
    }

    const key = name.toLowerCase();
    const existing = commandsByName.get(key);
    if (!existing) {
      commandsByName.set(key, {
        ...command,
        name,
      });
      continue;
    }

    commandsByName.set(key, {
      ...existing,
      ...(existing.description
        ? {}
        : command.description
          ? { description: command.description }
          : {}),
      ...(existing.input?.hint
        ? {}
        : command.input?.hint
          ? { input: { hint: command.input.hint } }
          : {}),
    });
  }

  return [...commandsByName.values()];
}

function waitForAbortSignal(signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

/**
 * Probe account information by spawning a lightweight Claude Agent SDK
 * session and reading the initialization result.
 *
 * We pass a never-yielding AsyncIterable as the prompt so that no user
 * message is ever written to the subprocess stdin. This means the Claude
 * Code subprocess completes its local initialization IPC (returning
 * account info and slash commands) but never starts an API request to
 * Anthropic. We read the init data and then abort the subprocess.
 *
 * This is used as a fallback when `claude auth status` does not include
 * subscription type information.
 */
const probeClaudeCapabilities = (
  claudeSettings: ClaudeSettings,
  environment?: NodeJS.ProcessEnv,
  cwd?: string,
  includeUsage = true,
) => {
  const abort = new AbortController();
  return Effect.gen(function* () {
    const claudeEnvironment = yield* makeClaudeEnvironment(claudeSettings, environment);
    const executablePath = yield* resolveClaudeSdkExecutablePath(
      claudeSettings.binaryPath,
      claudeEnvironment,
    );
    return yield* Effect.tryPromise(async () => {
      const q = claudeQuery({
        // Never yield — we only need initialization data, not a conversation.
        // This prevents any prompt from reaching the Anthropic API.
        // oxlint-disable-next-line require-yield
        prompt: (async function* (): AsyncGenerator<SDKUserMessage> {
          await waitForAbortSignal(abort.signal);
        })(),
        options: buildClaudeCapabilitiesProbeQueryOptions({
          executablePath,
          abortController: abort,
          environment: claudeEnvironment,
          cwd,
        }),
      });
      const init = await q.initializationResult();
      return { q, init };
    });
  }).pipe(
    Effect.timeout(CAPABILITIES_PROBE_TIMEOUT_MS),
    Effect.flatMap(({ q, init }) =>
      Effect.gen(function* () {
        // Usage has its own deadline so a slow optional request cannot discard initialization.
        // Only the rate limits are read, so skip the local transcript scan that fills
        // `behaviors`: with a few GB of transcripts it outlasts the deadline.
        // Keep the start of the native read across cache hits and concurrent rejections.
        const usageObservedAt = DateTime.formatIso(yield* DateTime.now);
        const usageResult = includeUsage
          ? yield* Effect.tryPromise(() =>
              q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
            ).pipe(Effect.timeout(DEFAULT_TIMEOUT_MS), Effect.result)
          : undefined;
        const usage =
          usageResult && Result.isSuccess(usageResult)
            ? {
                rate_limits_available: usageResult.success.rate_limits_available,
                rate_limits: usageResult.success.rate_limits,
              }
            : undefined;
        const account = init.account as
          | {
              readonly email?: string;
              readonly organization?: string;
              readonly subscriptionType?: string;
              readonly tokenSource?: string;
              readonly apiKeySource?: string;
              readonly apiProvider?: string;
            }
          | undefined;
        return {
          email: account?.email,
          ...(account?.organization ? { organization: account.organization } : {}),
          subscriptionType: account?.subscriptionType,
          tokenSource: account?.tokenSource,
          apiKeySource: account?.apiKeySource,
          apiProvider: account?.apiProvider,
          ...(Array.isArray(init.models) ? { models: init.models } : {}),
          slashCommands: parseClaudeInitializationCommands(init.commands),
          ...(usage ? { usage, usageObservedAt } : {}),
        } satisfies ClaudeCapabilitiesProbe;
      }),
    ),
    Effect.ensuring(
      Effect.sync(() => {
        if (!abort.signal.aborted) abort.abort();
      }),
    ),
    Effect.result,
    Effect.map((result) => (Result.isSuccess(result) ? result.success : undefined)),
  );
};

/**
 * A failed probe or a signed-out read must not outlive the check that made it:
 * a sign-in in a terminal has to count on the next one. A read with no login
 * but its own key stays cached, since the key pays.
 */
export const keepClaudeCapabilitiesProbe = (
  probe:
    | {
        readonly tokenSource?: string | undefined;
        readonly apiKeySource?: string | undefined;
        readonly subscriptionType?: string | undefined;
      }
    | undefined,
): boolean =>
  probe !== undefined &&
  (probe.tokenSource !== "none" ||
    probe.subscriptionType !== undefined ||
    (probe.apiKeySource !== undefined && probe.apiKeySource !== "none"));

const runClaudeCommand = Effect.fn("runClaudeCommand")(function* (
  claudeSettings: ClaudeSettings,
  args: ReadonlyArray<string>,
  environment?: NodeJS.ProcessEnv,
  cwd?: string,
) {
  const claudeEnvironment = yield* makeClaudeEnvironment(claudeSettings, environment);
  const spawnCommand = yield* resolveSpawnCommand(claudeSettings.binaryPath, args, {
    env: claudeEnvironment,
  });
  const command = ChildProcess.make(spawnCommand.command, spawnCommand.args, {
    env: claudeEnvironment,
    shell: spawnCommand.shell,
    ...(cwd ? { cwd } : {}),
  });
  return yield* spawnAndCollect(claudeSettings.binaryPath, command);
});

const decodeAuthStatusMark = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      loggedIn: Schema.Boolean,
      authMethod: Schema.optionalKey(Schema.NullOr(Schema.String)),
      email: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
);

/** What `claude auth status` printed, reduced to who is signed in and how. */
export function claudeSignInMark(stdout: string): string | undefined {
  const status = decodeAuthStatusMark(stdout);
  if (Option.isNone(status)) return undefined;
  const { loggedIn, authMethod, email } = status.value;
  return JSON.stringify([loggedIn, authMethod ?? null, email?.trim().toLowerCase() ?? null]);
}

/**
 * A mark that changes when this Claude home's sign-in changes, by the CLI's own
 * short answer: one command and no model list, so it can be asked again every
 * few seconds while a row that is not signed in is on screen. Undefined when the
 * command gave no answer.
 */
export const readClaudeSignInMark = (
  claudeSettings: ClaudeSettings,
  environment?: NodeJS.ProcessEnv,
  cwd?: string,
) =>
  runClaudeCommand(claudeSettings, ["auth", "status"], environment, cwd).pipe(
    Effect.timeoutOption(AUTH_PROBE_TIMEOUT_MS),
    Effect.map((answer) =>
      Option.isSome(answer) ? claudeSignInMark(answer.value.stdout) : undefined,
    ),
    Effect.orElseSucceed(() => undefined),
  );

/** Read commands from the same cwd Claude uses for a workspace session. */
export const probeClaudeWorkspaceSnapshot = Effect.fn("probeClaudeWorkspaceSnapshot")(function* (
  claudeSettings: ClaudeSettings,
  machineSnapshot: ServerProvider,
  cwd: string,
  environment?: NodeJS.ProcessEnv,
): Effect.fn.Return<ProviderWorkspaceSnapshot, never, FileSystem.FileSystem | Path.Path> {
  if (!claudeSettings.enabled) return machineSnapshot;
  const report = yield* discoverClaudeSkillsReport(claudeSettings, cwd, environment);
  const capabilities = yield* probeClaudeCapabilities(claudeSettings, environment, cwd, false);
  // The folder scan replaces the machine's flag: it read these folders itself.
  const { skillsIncomplete: _machineIncomplete, ...machine } = machineSnapshot;
  return {
    ...machine,
    skills: report.skills,
    ...(report.incomplete ? { skillsIncomplete: true } : {}),
    slashCommands: dedupeSlashCommands([
      COMPACT_SLASH_COMMAND,
      ...(capabilities?.slashCommands ?? []),
    ]),
    slashCommandsPending: !capabilities,
  };
});

export const checkClaudeProviderStatus = Effect.fn("checkClaudeProviderStatus")(function* (
  claudeSettings: ClaudeSettings,
  resolveCapabilities?: (
    claudeSettings: ClaudeSettings,
  ) => Effect.Effect<ClaudeCapabilitiesProbe | undefined>,
  environment?: NodeJS.ProcessEnv,
  cwd?: string,
  modelCatalog: ClaudeModelCatalog = BUNDLED_CLAUDE_MODEL_CATALOG,
  /** Shared with the adapter so turn events reuse the scoped-bucket names this probe saw. */
  scopedLimitNames?: Ref.Ref<ClaudeScopedLimitNames>,
  /** Banked resets for a subscription login, given the CLI version for the user agent. */
  resolveResetCredits?: (version: string) => Effect.Effect<ServerProviderResetCredits | undefined>,
  lastKnownCatalog?: ClaudeModelCatalog,
): Effect.fn.Return<
  ServerProviderDraft,
  never,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path
> {
  const resolvedEnvironment = environment ?? process.env;
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const allModels = providerModelsFromSettings(
    modelCatalog.models.map((entry) => entry.model),
    claudeSettings.customModels,
    DEFAULT_CLAUDE_MODEL_CAPABILITIES,
  );

  if (!claudeSettings.enabled) {
    return buildServerProvider({
      presentation: CLAUDE_PRESENTATION,
      enabled: false,
      checkedAt,
      models: allModels,
      probe: {
        installed: false,
        version: null,
        status: "warning",
        auth: { status: "unknown" },
        message: "Claude is disabled in Persi settings.",
      },
    });
  }

  const versionProbe = yield* runClaudeCommand(
    claudeSettings,
    ["--version"],
    resolvedEnvironment,
  ).pipe((check) => answerOrRetry(check, DEFAULT_TIMEOUT_MS), Effect.result);

  if (Result.isFailure(versionProbe)) {
    const error = versionProbe.failure;
    yield* Effect.logWarning("Claude Agent CLI health check failed.", {
      errorTag: error._tag,
    });
    return buildServerProvider({
      presentation: CLAUDE_PRESENTATION,
      enabled: claudeSettings.enabled,
      checkedAt,
      models: allModels,
      probe: {
        installed: !isCommandMissingCause(error),
        version: null,
        status: "error",
        auth: { status: "unknown" },
        message: isCommandMissingCause(error)
          ? "Claude Agent CLI (`claude`) was not found on PATH."
          : "Failed to execute Claude Agent CLI health check.",
      },
    });
  }

  if (Option.isNone(versionProbe.success)) {
    return buildServerProvider({
      presentation: CLAUDE_PRESENTATION,
      enabled: claudeSettings.enabled,
      checkedAt,
      models: allModels,
      probe: {
        installed: true,
        version: null,
        status: "error",
        auth: { status: "unknown" },
        message: noAnswerMessage("Claude Code"),
      },
    });
  }

  const version = versionProbe.success.value;
  const parsedVersion = parseGenericCliVersion(`${version.stdout}\n${version.stderr}`);
  if (version.code !== 0) {
    yield* Effect.logWarning("Claude Agent CLI version probe exited with a non-zero status.", {
      exitCode: version.code,
      stdoutLength: version.stdout.length,
      stderrLength: version.stderr.length,
    });
    return buildServerProvider({
      presentation: CLAUDE_PRESENTATION,
      enabled: claudeSettings.enabled,
      checkedAt,
      models: allModels,
      probe: {
        installed: true,
        version: parsedVersion,
        status: "error",
        auth: { status: "unknown" },
        message: "Claude Agent CLI is installed but failed to run.",
      },
    });
  }

  const versionUpgradeMessage = formatClaudeVersionUpgradeMessage(modelCatalog, parsedVersion);

  const capabilities = resolveCapabilities
    ? yield* resolveCapabilities(claudeSettings).pipe(Effect.orElseSucceed(() => undefined))
    : undefined;
  const models = providerModelsFromSettings(
    resolveClaudeModelsForVersion(
      mergeClaudeNativeModels(
        capabilities ? modelCatalog : (lastKnownCatalog ?? modelCatalog),
        capabilities?.models,
      ),
      parsedVersion,
    ),
    claudeSettings.customModels,
    DEFAULT_CLAUDE_MODEL_CAPABILITIES,
  );
  const skillsReport = yield* discoverClaudeSkillsReport(claudeSettings, cwd, resolvedEnvironment);
  const skills = skillsReport.skills;
  const skillsIncomplete = skillsReport.incomplete;
  const slashCommands = [COMPACT_SLASH_COMMAND, ...(capabilities?.slashCommands ?? [])];
  const dedupedSlashCommands = dedupeSlashCommands(slashCommands);

  if (!capabilities) {
    return buildServerProvider({
      presentation: CLAUDE_PRESENTATION,
      enabled: claudeSettings.enabled,
      checkedAt,
      models,
      slashCommands: dedupedSlashCommands,
      skills,
      skillsIncomplete,
      probe: {
        installed: true,
        version: parsedVersion,
        status: "warning",
        auth: { status: "unknown", ...statusCheckFailedAuth },
        message: "Could not verify Claude authentication status from initialization result.",
      },
    });
  }

  // An API key that overrides the login leaves tokenSource as "claude.ai" (a
  // login also sits in the home) or "none", and no plan: the key pays.
  const billedToApiKey =
    capabilities.apiProvider === "firstParty" &&
    !capabilities.subscriptionType &&
    capabilities.apiKeySource !== undefined &&
    capabilities.apiKeySource !== "none";
  let authMethod = billedToApiKey ? "apiKey" : capabilities.tokenSource;
  let authStatusCheckFailed = false;
  // The status command stayed silent, also on its second run with a longer limit.
  let authStatusSilent = false;
  // The CLI's own answer that this home has no login. It exits nonzero on Windows.
  let signedOut = false;
  // Native Claude subscription initialization intentionally omits tokenSource
  // when it reports a plan. Corroborate that case through the same CLI/profile;
  // a plan alone and copied bearer-token sources still cannot authorize it.
  if (
    authMethod === undefined &&
    capabilities.subscriptionType &&
    capabilities.apiProvider === "firstParty"
  ) {
    const nativeAuth = yield* runClaudeCommand(
      claudeSettings,
      ["auth", "status"],
      resolvedEnvironment,
      cwd,
    ).pipe((check) => answerOrRetry(check, AUTH_PROBE_TIMEOUT_MS), Effect.result);
    // A spawn failure or timeout never read the sign-in. A completed command,
    // even a nonzero exit, is an answer and keeps the unverified verdict.
    authStatusCheckFailed = Result.isFailure(nativeAuth) || Option.isNone(nativeAuth.success);
    authStatusSilent = Result.isSuccess(nativeAuth) && Option.isNone(nativeAuth.success);
    if (Result.isSuccess(nativeAuth) && Option.isSome(nativeAuth.success)) {
      const result = nativeAuth.success.value;
      const decoded = decodeNativeSubscriptionAuthStatus(result.stdout);
      signedOut = Option.isSome(decodeSignedOutAuthStatus(result.stdout));
      if (
        result.code === 0 &&
        Option.isSome(decoded) &&
        (!capabilities.email ||
          !decoded.value.email ||
          capabilities.email.trim().toLowerCase() === decoded.value.email.trim().toLowerCase())
      ) {
        authMethod = decoded.value.authMethod;
      }
    }
  }
  // A Claude Console sign-in ("API Usage Billing") is a profile under
  // ~/.config/anthropic that the CLI prefers over a claude.ai login in any
  // Claude home. Initialization reports no plan, token or key source for it,
  // so only the CLI's own status for this home can name it.
  let consoleBilling = false;
  let consoleProfile: ClaudeConsoleProfile | undefined;
  if (
    (authMethod === undefined || authMethod === "profile" || authMethod === "none") &&
    !capabilities.subscriptionType &&
    capabilities.apiProvider === "firstParty" &&
    !overridesClaudeToken(resolvedEnvironment)
  ) {
    const readStatus = (args: ReadonlyArray<string>) =>
      runClaudeCommand(claudeSettings, args, resolvedEnvironment, cwd).pipe(
        (check) => answerOrRetry(check, AUTH_PROBE_TIMEOUT_MS),
        Effect.result,
      );
    const json = yield* readStatus(["auth", "status"]);
    authStatusCheckFailed = Result.isFailure(json) || Option.isNone(json.success);
    authStatusSilent = Result.isSuccess(json) && Option.isNone(json.success);
    signedOut =
      Result.isSuccess(json) &&
      Option.isSome(json.success) &&
      Option.isSome(decodeSignedOutAuthStatus(json.success.value.stdout));
    if (
      Result.isSuccess(json) &&
      Option.isSome(json.success) &&
      json.success.value.code === 0 &&
      Option.isSome(decodeConsoleProfileAuthStatus(json.success.value.stdout))
    ) {
      const text = yield* readStatus(["auth", "status", "--text"]);
      authStatusCheckFailed = Result.isFailure(text) || Option.isNone(text.success);
      authStatusSilent = Result.isSuccess(text) && Option.isNone(text.success);
      consoleBilling =
        Result.isSuccess(text) &&
        Option.isSome(text.success) &&
        text.success.value.code === 0 &&
        CONSOLE_PROFILE_STATUS_LINE.test(text.success.value.stdout);
      if (consoleBilling && Result.isSuccess(text) && Option.isSome(text.success)) {
        consoleProfile = parseClaudeConsoleProfile(text.success.value.stdout);
      }
    }
  }
  if (signedOut && !overridesClaudeToken(resolvedEnvironment)) {
    return buildServerProvider({
      presentation: CLAUDE_PRESENTATION,
      enabled: claudeSettings.enabled,
      checkedAt,
      models,
      slashCommands: dedupedSlashCommands,
      skills,
      skillsIncomplete,
      probe: {
        installed: true,
        version: parsedVersion,
        status: "error",
        auth: { status: "unauthenticated" },
        message: claudeNotSignedInMessage({
          executablePath: yield* resolveClaudeSdkExecutablePath(
            claudeSettings.binaryPath,
            resolvedEnvironment,
          ),
          configDir: yield* resolveClaudeHomePath(claudeSettings, resolvedEnvironment),
          customConfigDir:
            claudeSettings.homePath.trim().length > 0 ||
            (resolvedEnvironment.CLAUDE_CONFIG_DIR?.trim() ?? "").length > 0,
          platform: yield* HostProcessPlatform,
        }),
        // Keeps the denial history but stops showing the old account's meter as current.
        usageLimits: makeUnavailableUsageLimits({
          checkedAt,
          reason: "unsupported",
          message: "Not signed in, so there are no limits to show.",
        }),
      },
    });
  }
  // The profile outranks a claude.ai login in the same home, which stays
  // signed in but unused. Naming it is how the user finds the missing plan.
  const shadowedLogin = consoleBilling
    ? yield* readClaudeAiLogin(claudeSettings, resolvedEnvironment)
    : undefined;
  const resolvedAuthMetadata = consoleBilling
    ? CLAUDE_CONSOLE_AUTH
    : (apiProviderAuthMetadata(capabilities.apiProvider) ??
      claudeAuthMetadata({
        subscriptionType: capabilities.subscriptionType,
        authMethod,
      }));
  const authMetadata =
    authStatusCheckFailed && resolvedAuthMetadata?.type === "subscription-auth-unverified"
      ? statusCheckFailedAuth
      : resolvedAuthMetadata;
  const authUnverified =
    authMetadata?.type === "subscription-auth-unverified" ||
    authMetadata?.type === CLAUDE_STATUS_CHECK_FAILED;
  const usageLimits = consoleBilling
    ? makeUnavailableUsageLimits({
        checkedAt,
        reason: "unsupported",
        message: claudeConsoleOverrideMessage(consoleProfile, shadowedLogin),
      })
    : !capabilities.usage
      ? makeUnavailableUsageLimits({ checkedAt, reason: "probeFailed" })
      : scopedLimitNames
        ? yield* recordClaudeUsageResponse(scopedLimitNames, {
            response: capabilities.usage,
            checkedAt: capabilities.usageObservedAt ?? checkedAt,
          })
        : claudeUsageResponseToLimits({
            response: capabilities.usage,
            checkedAt: capabilities.usageObservedAt ?? checkedAt,
          }).limits;
  // Which subscription this read belongs to, so a sign-in to another one in
  // the same CLI is told apart from the old one (see subscriptionIdentity.ts).
  const subscriptionKey =
    !usageLimits.unavailable &&
    !consoleBilling &&
    !billedToApiKey &&
    capabilities.apiProvider === "firstParty" &&
    !authUnverified
      ? claudeSubscriptionKey(capabilities)
      : undefined;
  const keyedUsageLimits = subscriptionKey ? { ...usageLimits, subscriptionKey } : usageLimits;
  const resetCredits =
    resolveResetCredits &&
    capabilities.subscriptionType &&
    !usageLimits.unavailable &&
    parsedVersion
      ? yield* resolveResetCredits(parsedVersion)
      : undefined;
  return buildServerProvider({
    presentation: CLAUDE_PRESENTATION,
    enabled: claudeSettings.enabled,
    checkedAt,
    models,
    slashCommands: dedupedSlashCommands,
    skills,
    skillsIncomplete,
    probe: {
      installed: true,
      version: parsedVersion,
      status: authUnverified ? "warning" : "ready",
      auth: {
        status: authUnverified ? "unknown" : "authenticated",
        ...(capabilities.email
          ? { email: capabilities.email }
          : consoleProfile?.email
            ? { email: consoleProfile.email }
            : {}),
        ...(authMetadata ? authMetadata : {}),
        // Turns go straight to Anthropic's API and draw the organization's credits.
        ...(consoleBilling ? { apiKeyBilling: true } : {}),
      },
      // A check that stayed silent is what the row has to say first.
      ...(authStatusSilent && authMetadata?.type === CLAUDE_STATUS_CHECK_FAILED
        ? { message: noAnswerMessage("Claude Code") }
        : versionUpgradeMessage
          ? { message: versionUpgradeMessage }
          : {}),
      usageLimits: resetCredits ? { ...keyedUsageLimits, resetCredits } : keyedUsageLimits,
    },
  });
});

const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

export const makePendingClaudeProvider = (
  claudeSettings: ClaudeSettings,
  modelCatalog: ClaudeModelCatalog = BUNDLED_CLAUDE_MODEL_CATALOG,
): Effect.Effect<ServerProviderDraft> =>
  Effect.gen(function* () {
    const checkedAt = yield* nowIso;
    const models = providerModelsFromSettings(
      modelCatalog.models.map((entry) => entry.model),
      claudeSettings.customModels,
      DEFAULT_CLAUDE_MODEL_CAPABILITIES,
    );

    if (!claudeSettings.enabled) {
      return buildServerProvider({
        presentation: CLAUDE_PRESENTATION,
        enabled: false,
        checkedAt,
        models,
        probe: {
          installed: false,
          version: null,
          status: "warning",
          auth: { status: "unknown" },
          message: "Claude is disabled in Persi settings.",
        },
      });
    }

    return buildServerProvider({
      presentation: CLAUDE_PRESENTATION,
      enabled: true,
      checkedAt,
      models,
      probe: {
        installed: false,
        version: null,
        status: "warning",
        auth: { status: "unknown" },
        message: "Claude provider status has not been checked in this session yet.",
      },
    });
  });

export { probeClaudeCapabilities };
