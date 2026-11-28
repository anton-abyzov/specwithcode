import type { ProviderInstanceEnvironment } from "@specweave-studio/contracts";
import {
  OPEN_MODEL_BLANKED_CREDENTIALS,
  OPEN_MODEL_PRESET_ENV,
  openModelPresetById,
  openModelPresetOfEnvironment,
} from "@specweave-studio/shared/openModelPresets";
import { setWindowsPath } from "@specweave-studio/shared/shell";

import { expandHomePath } from "../pathExpansion.ts";

// Only Codex/Claude consumer launch boundaries use native sanitization.
// Generic drivers, terminals, installation hooks and explicit API instances
// retain their configured environment through the ordinary merge helper.
const NATIVE_AUTH_ENVIRONMENT_KEYS = [
  "OPENAI_API_KEY",
  "OPENAI_ACCESS_TOKEN",
  "CODEX_ACCESS_TOKEN",
  "OPENAI_BASE_URL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDECODE",
] as const;
const COPIED_OAUTH_KEYS = new Set([
  "OPENAI_ACCESS_TOKEN",
  "CODEX_ACCESS_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDECODE",
]);
const EXPLICIT_API_KEYS = new Set<string>(
  NATIVE_AUTH_ENVIRONMENT_KEYS.filter((key) => !COPIED_OAUTH_KEYS.has(key)),
);

export function hasExplicitProviderApiEnvironment(
  environment: ProviderInstanceEnvironment | undefined,
  provider?: "codex" | "claudeAgent",
): boolean {
  return (
    environment?.some(
      (variable) =>
        EXPLICIT_API_KEYS.has(variable.name) &&
        (provider === undefined ||
          (provider === "codex"
            ? variable.name.startsWith("OPENAI_")
            : variable.name.startsWith("ANTHROPIC_") ||
              variable.name.startsWith("CLAUDE_CODE_USE_"))) &&
        variable.value.trim().length > 0 &&
        variable.value !== "0" &&
        variable.value !== "false",
    ) ?? false
  );
}

/**
 * Whether a Claude launch environment sends its turns to Anthropic's own API
 * on an API key: a key is set and nothing redirects or replaces it. A router
 * or cloud instance (custom base URL, bearer token, Bedrock, Vertex, Foundry)
 * is billed elsewhere and does not count.
 */
export function isDirectAnthropicApiKeyEnvironment(environment: NodeJS.ProcessEnv): boolean {
  const set = (name: string) => {
    const value = environment[name]?.trim() ?? "";
    return value.length > 0 && value !== "0" && value !== "false";
  };
  return (
    set("ANTHROPIC_API_KEY") &&
    ![
      "ANTHROPIC_BASE_URL",
      "ANTHROPIC_AUTH_TOKEN",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_VERTEX",
      "CLAUDE_CODE_USE_FOUNDRY",
    ].some(set)
  );
}

const HOME_PATH_VARIABLES = new Set(["CODEX_HOME", "CLAUDE_CONFIG_DIR", "COPILOT_HOME"]);

/**
 * An instance with its own variables gets a copy of the server's environment,
 * taken once when the instance is made. PATH must not be frozen with it: the
 * server keeps PATH current while it runs (`serverPath.ts`), and an agent
 * installed after the copy would never be found. So the copy reads PATH from
 * the server's environment at each use, until something sets it on the copy.
 */
const pathNameTest = (platform: NodeJS.Platform) => (name: string) =>
  platform === "win32" ? name.toUpperCase() === "PATH" : name === "PATH";

/**
 * Makes `next`, a copy of `source` taken once, read PATH from `source` at each
 * use. Call it on any environment that is copied when an instance is made and
 * used to start a program later.
 */
export function followEnvironmentPath(
  next: NodeJS.ProcessEnv,
  source: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  followBasePath(next, source, pathNameTest(platform), platform);
  return next;
}

function followBasePath(
  next: NodeJS.ProcessEnv,
  baseEnv: NodeJS.ProcessEnv,
  isPath: (name: string) => boolean,
  platform: NodeJS.Platform,
): void {
  const key = Object.keys(baseEnv).find(isPath) ?? "PATH";
  Object.defineProperty(next, key, {
    enumerable: true,
    configurable: true,
    get: () => {
      const value = baseEnv[Object.keys(baseEnv).find(isPath) ?? key];
      const mount = appImageMountDir(baseEnv, platform);
      return mount === undefined || value === undefined
        ? value
        : withoutMountEntries(value, /:/, mount);
    },
    set: (value: string | undefined) => {
      Object.defineProperty(next, key, {
        enumerable: true,
        configurable: true,
        writable: true,
        value,
      });
    },
  });
}

/**
 * The Linux AppImage build runs the server from a temporary mount and sets
 * APPIMAGE, APPDIR and friends, with mount folders first on PATH and the
 * library and data search paths. An agent that inherits them runs the user's
 * tools against the app's bundled libraries. Agent environments drop the
 * launcher variables and every mount entry; the user's own entries stay.
 */
const APPIMAGE_LAUNCHER_KEYS = ["APPIMAGE", "APPDIR", "ARGV0", "OWD"] as const;
// The dynamic loader also splits LD_LIBRARY_PATH on semicolons.
const APPIMAGE_SEARCH_PATH_SEPARATORS: Record<string, RegExp> = {
  PATH: /:/,
  LD_LIBRARY_PATH: /[:;]/,
  XDG_DATA_DIRS: /:/,
  GSETTINGS_SCHEMA_DIR: /:/,
};

// APPDIR alone is a common variable of other tools; only the Linux AppImage
// runtime sets APPIMAGE, so that is the signal.
const isAppImageEnvironment = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean =>
  platform === "linux" && Boolean(env.APPIMAGE);

function appImageMountDir(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | undefined {
  if (!isAppImageEnvironment(env, platform)) return undefined;
  const mount = env.APPDIR?.replace(/\/+$/, "");
  return mount ? mount : undefined;
}

/** `value` without entries inside `mount`; undefined when nothing else was in it. */
function withoutMountEntries(value: string, separator: RegExp, mount: string): string | undefined {
  const entries = value.split(separator);
  const kept = entries.filter((entry) => entry !== mount && !entry.startsWith(`${mount}/`));
  if (kept.length === entries.length) return value;
  if (kept.length === 0) return undefined;
  // An empty entry means the current folder; alone it must stay ":", since "" means none.
  return kept.length === 1 && kept[0] === "" ? ":" : kept.join(":");
}

/** A copy of `env` without the AppImage launcher variables and mount entries. */
export function withoutAppImageRuntimeEnvironment(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  if (!isAppImageEnvironment(env, platform)) return env;
  const next: NodeJS.ProcessEnv = { ...env };
  for (const key of APPIMAGE_LAUNCHER_KEYS) delete next[key];
  const mount = appImageMountDir(env, platform);
  if (mount === undefined) return next;
  for (const [key, separator] of Object.entries(APPIMAGE_SEARCH_PATH_SEPARATORS)) {
    const value = next[key];
    if (value === undefined) continue;
    const kept = withoutMountEntries(value, separator, mount);
    if (kept === undefined) delete next[key];
    else next[key] = kept;
  }
  return next;
}

/**
 * A thread's MCP credentials and identity belong to the session that set
 * them. The server's own environment can carry another thread's (a server
 * started from an agent shell), so an inherited layer drops them in any case.
 */
export const isThreadScopedVariable = (name: string): boolean => {
  const upper = name.toUpperCase();
  return upper.startsWith("STUDIO_ACP_MCP_") || upper === "SPECWEAVE_STUDIO_THREAD_ID";
};

/**
 * The server's environment as an agent may inherit it: no AppImage runtime
 * and no thread-scoped credentials. The same object when nothing is dropped.
 */
export function inheritableAgentEnvironment(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const scrubbed = withoutAppImageRuntimeEnvironment(env, platform);
  const threadScoped = Object.keys(scrubbed).filter(isThreadScopedVariable);
  if (threadScoped.length === 0) return scrubbed;
  const next: NodeJS.ProcessEnv = { ...scrubbed };
  for (const key of threadScoped) delete next[key];
  return next;
}

export function mergeProviderInstanceEnvironment(
  environment: ProviderInstanceEnvironment | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const inheritable = inheritableAgentEnvironment(baseEnv, platform);
  if ((!environment || environment.length === 0) && inheritable === baseEnv) return baseEnv;
  const next: NodeJS.ProcessEnv = inheritable === baseEnv ? { ...baseEnv } : inheritable;
  const isPath = pathNameTest(platform);
  if (!environment?.some((variable) => isPath(variable.name)))
    followBasePath(next, baseEnv, isPath, platform);
  for (const variable of environment ?? []) {
    if (platform === "win32" && variable.name.toUpperCase() === "PATH") {
      setWindowsPath(next, variable.value);
      continue;
    }
    // Child processes do not apply shell expansion to environment values.
    next[variable.name] = HOME_PATH_VARIABLES.has(variable.name)
      ? expandHomePath(variable.value)
      : variable.value;
  }
  return next;
}

/** Claude Code's model slots a local runtime fills with the model a turn launches on. */
const OPEN_MODEL_SLOT_VARIABLES = [
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL",
] as const;

/**
 * Credentials an open-model instance must never pass on from the host: its
 * own bearer row, the Anthropic key, the claude.ai token and the cloud switches.
 */
const OPEN_MODEL_HOST_CREDENTIALS = [
  "ANTHROPIC_AUTH_TOKEN",
  ...OPEN_MODEL_BLANKED_CREDENTIALS,
  // Request settings meant for the host's own gateway, such as its auth header.
  "ANTHROPIC_CUSTOM_HEADERS",
  "CLAUDE_CODE_CLIENT_CERT",
  "CLAUDE_CODE_CLIENT_KEY",
  "CLAUDE_CODE_CLIENT_KEY_PASSPHRASE",
];

/**
 * A Claude instance made from an open-model preset (its marker row, D-05)
 * sends turns to a vendor or local endpoint. Every credential its own rows do
 * not set is blanked, so a host `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`
 * or cloud switch never reaches that endpoint, and Claude Code's subprocess
 * scrub keeps the preset's key out of Bash, hooks and stdio MCP servers.
 * Model slots the rows leave unset are blanked too, so a host value naming a
 * Claude model never reaches the endpoint (`withOpenModelSlots` fills them).
 * Instances without the marker are returned untouched.
 */
function withOpenModelHardening(
  next: NodeJS.ProcessEnv,
  environment: ProviderInstanceEnvironment | undefined,
  provider: "codex" | "claudeAgent" | undefined,
): NodeJS.ProcessEnv {
  const preset = openModelPresetOfEnvironment(environment);
  // Only the instance's own row marks a route; a marker inherited from the
  // host must not turn a subscription or hand-built instance into one.
  if (preset === undefined) delete next[OPEN_MODEL_PRESET_ENV];
  if (provider !== "claudeAgent" || preset === undefined) return next;
  const own = new Set(environment?.map((variable) => variable.name));
  // In place: a spread copy would freeze PATH (see `followBasePath`).
  for (const name of [...OPEN_MODEL_HOST_CREDENTIALS, ...OPEN_MODEL_SLOT_VARIABLES])
    if (!own.has(name)) next[name] = "";
  // A deleted or blank address row falls back to the preset's own address,
  // never the host's base URL or api.anthropic.com: the key goes to its vendor.
  if (!own.has("ANTHROPIC_BASE_URL") || !next.ANTHROPIC_BASE_URL?.trim())
    next.ANTHROPIC_BASE_URL = preset.baseUrl;
  // A keyed route whose secret is missing must still send a bearer of its own:
  // an empty one would let Claude Code fall back to the claude.ai login and
  // send that token to the vendor. The vendor answers this one with 401.
  if (
    preset.kind === "key" &&
    !next.ANTHROPIC_AUTH_TOKEN?.trim() &&
    !next.ANTHROPIC_API_KEY?.trim()
  )
    next.ANTHROPIC_AUTH_TOKEN = OPEN_MODEL_MISSING_KEY;
  next.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = "1";
  return next;
}

/**
 * The `env` block a preset launch passes as Claude Code flag settings. Claude
 * Code applies a user `settings.json` env block over the launch environment,
 * so a host `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY` or gateway header there
 * would redirect the vendor key or reach the vendor (probed on Claude Code
 * 2.1.331). Flag settings outrank user settings. Only the address and the
 * blanked names go here: a secret value never goes into an argument, and the
 * model slots are filled later in the launch. Undefined for a launch that is
 * no preset route.
 */
export function openModelSettingsEnvironment(
  launch: NodeJS.ProcessEnv,
): Record<string, string> | undefined {
  const preset = openModelPresetById(launch[OPEN_MODEL_PRESET_ENV]);
  if (preset === undefined) return undefined;
  const pinned: Record<string, string> = {
    ANTHROPIC_BASE_URL: launch.ANTHROPIC_BASE_URL?.trim() || preset.baseUrl,
    CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1",
  };
  for (const name of OPEN_MODEL_HOST_CREDENTIALS) if (!launch[name]?.trim()) pinned[name] = "";
  return pinned;
}

/** The bearer a keyed route sends when its key is missing from the secret store. */
export const OPEN_MODEL_MISSING_KEY = "specwithcode-missing-key";

/**
 * A local preset instance lists the runtime's models rather than fixed ones,
 * so its launch environment may name no model for Claude Code's background
 * and subagent slots, which would then ask the runtime for a Claude model it
 * does not have. Each slot the instance leaves unset runs the launching
 * model. Keyed presets, hand-built instances and every other launch are
 * returned as they are.
 */
export function withOpenModelSlots(
  environment: NodeJS.ProcessEnv,
  apiModelId: string,
): NodeJS.ProcessEnv {
  if (openModelPresetById(environment[OPEN_MODEL_PRESET_ENV])?.kind !== "local") return environment;
  const unset = OPEN_MODEL_SLOT_VARIABLES.filter((name) => !environment[name]?.trim());
  if (unset.length === 0 || apiModelId.trim().length === 0) return environment;
  return { ...environment, ...Object.fromEntries(unset.map((name) => [name, apiModelId])) };
}

/** Empty overrides prevent extendEnv:true from restoring parent API credentials. */
export function mergeNativeSubscriptionEnvironment(
  environment: ProviderInstanceEnvironment | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env,
  provider?: "codex" | "claudeAgent",
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  // A preset instance stays a route even with its key and address rows emptied.
  if (
    hasExplicitProviderApiEnvironment(environment, provider) ||
    (provider === "claudeAgent" && openModelPresetOfEnvironment(environment) !== undefined)
  )
    return withOpenModelHardening(
      mergeProviderInstanceEnvironment(environment, baseEnv, platform),
      environment,
      provider,
    );
  const next = { ...mergeProviderInstanceEnvironment(environment, baseEnv, platform) };
  // This second copy would freeze PATH as the first would have (see `followBasePath`).
  const isPath = pathNameTest(platform);
  if (!environment?.some((variable) => isPath(variable.name)))
    followBasePath(next, baseEnv, isPath, platform);
  for (const key of NATIVE_AUTH_ENVIRONMENT_KEYS) next[key] = "";
  delete next[OPEN_MODEL_PRESET_ENV];
  return next;
}
