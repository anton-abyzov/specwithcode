import type { ProviderInstance } from "../ProviderDriver.ts";
import { ProviderSetupError, type ServerProvider } from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as NodeOs from "node:os";

import type * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import { signedOutMessage } from "./AcpSignedOutRecord.ts";
import {
  GEMINI_FRESH_SHARED_WARNING,
  GEMINI_INSTANCE_CREDENTIAL_VARIABLES,
  GEMINI_SHARED_LOGIN_WARNING,
  geminiCliDirectory,
  geminiLoginIsShared,
  isGeminiGoogleMethod,
  type GeminiAuthScope,
} from "./GeminiCredentialReset.ts";

import type * as ServerSettings from "../../serverSettings.ts";
import type * as AcpRegistryAuth from "./AcpRegistryAuth.ts";

/**
 * Stores an API key accepted at sign-in as a secret environment variable on
 * this instance, so later sessions on this machine read it. The settings
 * service moves sensitive values into the machine's secret store.
 */
export const saveAcpRegistryCredential = (
  serverSettings: ServerSettings.ServerSettingsService["Service"],
  instanceId: ProviderInstance["instanceId"],
  credential: AcpRegistryAuth.AcpRegistryCredential,
): Effect.Effect<void, ProviderSetupError> => {
  const saveFailed = new ProviderSetupError({
    instanceId,
    operation: "save",
    detail: credential.keepEnvironment
      ? `Signed in with the ${credential.envName} already set on this machine, but the sign-in method could not be saved. Sign in again so later sessions use it.`
      : "The API key worked but could not be saved on this machine. The agent here now expects an API key: sign in again to save it, or choose another sign-in method.",
  });
  return Effect.gen(function* () {
    const settings = yield* serverSettings.getSettings;
    const instance = settings.providerInstances[instanceId];
    if (!instance) return yield* saveFailed;
    const config =
      instance.config !== null && typeof instance.config === "object"
        ? (instance.config as Record<string, unknown>)
        : {};
    yield* serverSettings.updateProviderInstance({
      operation: "upsert",
      instanceId,
      instance: {
        ...instance,
        environment: credential.keepEnvironment
          ? (instance.environment ?? [])
          : [
              ...(instance.environment ?? []).filter(
                (variable) => variable.name !== credential.envName,
              ),
              { name: credential.envName, value: credential.value, sensitive: true },
            ],
        config: { ...config, authMethodId: credential.authMethodId },
      },
    });
    // Settings errors can carry the written snapshot, so the cause is dropped.
  }).pipe(Effect.mapError(() => saveFailed));
};

/** The instance values a sign-out removed, kept so the person can put them back. */
export interface ClearedInstanceCredential {
  readonly authMethodId: string | undefined;
  readonly environment: ReadonlyArray<{
    readonly name: string;
    readonly value: string;
    readonly sensitive: boolean;
  }>;
}

/**
 * Sign-out for one instance: removes the named variables and the saved
 * sign-in method from its settings only, after `backup` has kept them. The
 * settings read carries each secret's value from the secret store, so the
 * backup holds the real values. A failed backup removes nothing. Other
 * instances and the machine are untouched.
 */
export const clearAcpRegistryInstanceCredential = (
  serverSettings: ServerSettings.ServerSettingsService["Service"],
  instanceId: ProviderInstance["instanceId"],
  names: ReadonlyArray<string>,
  backup: (cleared: ClearedInstanceCredential) => Effect.Effect<void, ProviderSetupError>,
): Effect.Effect<ClearedInstanceCredential, ProviderSetupError> => {
  const clearFailed = new ProviderSetupError({
    instanceId,
    operation: "logout",
    detail: "The sign-in saved on this provider could not be removed. Try again.",
  });
  return Effect.gen(function* () {
    const settings = yield* serverSettings.getSettings;
    const instance = settings.providerInstances[instanceId];
    if (!instance) return { authMethodId: undefined, environment: [] };
    const config =
      instance.config !== null && typeof instance.config === "object"
        ? (instance.config as Record<string, unknown>)
        : {};
    const drop = new Set(names);
    const removed = (instance.environment ?? []).filter((variable) => drop.has(variable.name));
    const authMethodId =
      typeof config.authMethodId === "string" && config.authMethodId.trim().length > 0
        ? config.authMethodId
        : undefined;
    if (removed.length === 0 && authMethodId === undefined)
      return { authMethodId: undefined, environment: [] };
    const cleared = {
      authMethodId,
      environment: removed.map((variable) => ({
        name: variable.name,
        value: variable.value,
        sensitive: variable.sensitive,
      })),
    };
    yield* backup(cleared);
    const { authMethodId: _dropped, ...rest } = config;
    yield* serverSettings.updateProviderInstance({
      operation: "upsert",
      instanceId,
      instance: {
        ...instance,
        environment: (instance.environment ?? []).filter((variable) => !drop.has(variable.name)),
        config: rest,
      },
    });
    return cleared;
    // Settings errors can carry the written snapshot, so the cause is dropped.
  }).pipe(Effect.catchTag("ServerSettingsError", () => Effect.fail(clearFailed)));
};

/**
 * Gemini CLI's sign-out scope for one instance: clears its saved credential
 * and Vertex AI target after writing them to the secret store, and points at
 * the `.gemini` folder whose Google login it may clear with consent.
 */
export const makeGeminiAuthScope = (input: {
  readonly serverSettings: ServerSettings.ServerSettingsService["Service"];
  readonly secrets: Option.Option<ServerSecretStore.ServerSecretStore["Service"]>;
  readonly instanceId: ProviderInstance["instanceId"];
  readonly instanceEnvironment: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly processEnvironment: Readonly<Record<string, string | undefined>>;
  readonly stateDir: string;
  readonly join: (...segments: ReadonlyArray<string>) => string;
}): GeminiAuthScope => ({
  directory: geminiCliDirectory(input.processEnvironment, NodeOs.homedir()),
  shared: geminiLoginIsShared(input.instanceEnvironment),
  backupRoot: input.join(input.stateDir, "credential-backups"),
  disconnect: clearAcpRegistryInstanceCredential(
    input.serverSettings,
    input.instanceId,
    GEMINI_INSTANCE_CREDENTIAL_VARIABLES,
    (cleared) =>
      Effect.gen(function* () {
        const backupFailed = new ProviderSetupError({
          instanceId: input.instanceId,
          operation: "logout",
          detail:
            "The sign-in saved on this provider could not be backed up, so nothing was removed. Try again.",
        });
        if (Option.isNone(input.secrets)) return yield* backupFailed;
        const at = yield* Clock.currentTimeMillis;
        const name = `provider-credential-backup-${input.instanceId.replace(/[^\w.-]/gu, "_")}-${at}`;
        const contents = yield* encodeBackup(cleared).pipe(Effect.orDie);
        yield* input.secrets.value
          .set(name, new TextEncoder().encode(contents))
          .pipe(Effect.mapError(() => backupFailed));
      }),
  ).pipe(Effect.asVoid),
});

const encodeBackup = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** The status of an instance signed out in the app, whatever shared credentials still say. */
export function withSignedOutRecord(
  provider: ServerProvider,
  machineLabel: string,
): ServerProvider {
  // Nothing about the credential stays: its label, method and account would
  // read as still signed in, and an old refusal would offer its own actions.
  const {
    label: _label,
    type: _type,
    login: _login,
    email: _email,
    refusal: _refusal,
    suspendedProject: _suspendedProject,
    ...auth
  } = provider.auth;
  return {
    ...provider,
    status: provider.status === "ready" ? "warning" : provider.status,
    auth: { ...auth, status: "unauthenticated" },
    message: signedOutMessage(machineLabel),
  };
}

/** What the account row may promise for this ACP instance's sign-out and Change account. */
export function withAcpSignInCapabilities(
  provider: ServerProvider,
  gemini: GeminiAuthScope | undefined,
  /** The saved sign-in method, which Change account runs again. */
  methodId?: string,
): ServerProvider {
  if (gemini) {
    // Only a fresh Log in with Google moves the shared login; Vertex AI and the
    // gateway answer Change account with what to do instead.
    const method = methodId?.trim() || provider.auth.type?.trim();
    const movesSharedLogin = gemini.shared && (!method || isGeminiGoogleMethod(method));
    return {
      ...provider,
      auth: {
        ...provider.auth,
        signOut: "app",
        freshSignIn: true,
        ...(gemini.shared ? { sharedCredentialWarning: GEMINI_SHARED_LOGIN_WARNING } : {}),
        ...(movesSharedLogin ? { freshSignInWarning: GEMINI_FRESH_SHARED_WARNING } : {}),
      },
    };
  }
  return {
    ...provider,
    auth: { ...provider.auth, signOut: provider.auth.canLogout ? "app" : "unsupported" },
  };
}
