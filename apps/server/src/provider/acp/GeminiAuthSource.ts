// @effect-diagnostics-next-line nodeBuiltinImport:off -- a synchronous read on the prompt-failure path.
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- joins the settings path beside that read.
import * as NodePath from "node:path";

import type { ServerProvider } from "@specweave-studio/contracts";

/**
 * Which credential Gemini CLI signs in with on this machine, read from its
 * own settings and environment, never from the credential itself. Gemini CLI
 * keeps the choice in `~/.gemini/settings.json` (`security.auth.selectedType`,
 * older builds `selectedAuthType`); with "gemini-api-key" it takes
 * GEMINI_API_KEY, then GOOGLE_API_KEY, then the key it saved in the system
 * keychain. M5, December 4, 2026: the saved keychain key had been revoked and
 * every prompt failed with "API key not valid" and no hint of where the key
 * came from.
 */
export interface GeminiAuthSource {
  readonly method: string | null;
  readonly keySource: "GEMINI_API_KEY" | "GOOGLE_API_KEY" | "saved-key" | null;
}

const METHOD_NAMES: Readonly<Record<string, string>> = {
  "gemini-api-key": "Gemini API key",
  "vertex-ai": "Vertex AI",
  "oauth-personal": "Log in with Google",
  "compute-default-credentials": "Google Cloud default credentials",
  "cloud-shell": "Cloud Shell",
};

export function selectedGeminiAuthMethod(settings: unknown): string | null {
  if (typeof settings !== "object" || settings === null) return null;
  const record = settings as {
    readonly security?: { readonly auth?: { readonly selectedType?: unknown } };
    readonly selectedAuthType?: unknown;
  };
  const value = record.security?.auth?.selectedType ?? record.selectedAuthType;
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function describeGeminiAuthSource(input: {
  readonly settings: unknown;
  readonly environment: Readonly<Record<string, string | undefined>>;
}): GeminiAuthSource {
  const method = selectedGeminiAuthMethod(input.settings);
  const has = (name: string) => (input.environment[name]?.trim().length ?? 0) > 0;
  const keySource =
    method !== "gemini-api-key"
      ? null
      : has("GEMINI_API_KEY")
        ? "GEMINI_API_KEY"
        : has("GOOGLE_API_KEY")
          ? "GOOGLE_API_KEY"
          : "saved-key";
  return { method, keySource };
}

/** "Gemini API key (saved in Gemini CLI)", "Vertex AI", or null when Gemini CLI has not chosen. */
export function geminiAuthSourceLabel(source: GeminiAuthSource): string | null {
  if (source.method === null) return null;
  const name = METHOD_NAMES[source.method] ?? source.method;
  switch (source.keySource) {
    case "GEMINI_API_KEY":
    case "GOOGLE_API_KEY":
      return `${name} (from ${source.keySource})`;
    case "saved-key":
      return `${name} (saved in Gemini CLI)`;
    default:
      return name;
  }
}

const INVALID_KEY = /API[_ ]key not valid|API_KEY_INVALID/iu;

export function isGeminiInvalidKeyMessage(message: string): boolean {
  return INVALID_KEY.test(message);
}

/** The refusal in plain words: which credential failed, where it lives, and the fix. */
export function geminiInvalidKeyMessage(source: GeminiAuthSource): string {
  const where =
    source.keySource === "GEMINI_API_KEY" || source.keySource === "GOOGLE_API_KEY"
      ? `the ${source.keySource} environment variable this machine passes to Gemini CLI (check Settings > Providers > Gemini CLI > Environment variables, then your shell and launchd)`
      : source.keySource === "saved-key"
        ? "the key Gemini CLI saved in this machine's keychain"
        : "the key Gemini CLI is set to use";
  return `Google rejected the Gemini API key from ${where}: it is not valid (revoked, deleted or mistyped). Sign in again in Settings > Providers > Gemini CLI: choose Vertex AI or "Log in with Google" for a licensed account, or enter a new key from aistudio.google.com/apikey.`;
}

/** Gemini CLI's settings file, honouring GEMINI_CLI_HOME; null when absent or unreadable. */
export function readGeminiCliSettings(
  environment: Readonly<Record<string, string | undefined>>,
): unknown {
  const home =
    environment.GEMINI_CLI_HOME?.trim() ||
    environment.HOME?.trim() ||
    environment.USERPROFILE?.trim() ||
    NodeOs.homedir();
  try {
    return JSON.parse(NodeFs.readFileSync(NodePath.join(home, ".gemini", "settings.json"), "utf8"));
  } catch {
    return null;
  }
}

export function readGeminiAuthSource(
  environment: Readonly<Record<string, string | undefined>>,
): GeminiAuthSource {
  return describeGeminiAuthSource({ settings: readGeminiCliSettings(environment), environment });
}

/** Settings and the picker name the credential a signed-in Gemini CLI runs on. */
export function withGeminiAuthSource(
  provider: ServerProvider,
  source: GeminiAuthSource,
): ServerProvider {
  const label = geminiAuthSourceLabel(source);
  // The method id too, so the account row and Change account know which one runs.
  return label === null
    ? provider
    : {
        ...provider,
        auth: { ...provider.auth, label, ...(source.method ? { type: source.method } : {}) },
      };
}
