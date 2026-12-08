import type { ProviderSetupError } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * What a Gemini CLI instance's sign-out and fresh sign-in may touch, and how.
 *
 * Gemini CLI 0.72 advertises no ACP logout, and `authenticate` with the
 * method already in use reuses its cached credential (m3, December 8, 2026).
 * The cached Google login lives in `.gemini` under GEMINI_CLI_HOME, else the
 * home folder, where Gemini CLI in a terminal and every other Gemini CLI
 * instance read it too. So the app moves those files aside only after the
 * person confirms that shared scope, keeps an owner-only backup, and puts the
 * files back when a fresh sign-in does not finish. Shared application-default
 * credentials (gcloud) are never revoked or edited here: Antigravity and other
 * Google tools read them too.
 */

/** Gemini CLI's cached Google login. Settings, history and API keys are never moved. */
export const GEMINI_LOGIN_CACHE_FILES = ["oauth_creds.json", "google_accounts.json"] as const;

/** Variables the app may have saved on the instance for its Gemini sign-in or Vertex target. */
export const GEMINI_INSTANCE_CREDENTIAL_VARIABLES = [
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_LOCATION",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GOOGLE_APPLICATION_CREDENTIALS",
] as const;

type Environment = Readonly<Record<string, string | undefined>>;

export function geminiCliDirectory(environment: Environment, homeDirectory: string): string {
  const home =
    environment.GEMINI_CLI_HOME?.trim() ||
    environment.HOME?.trim() ||
    environment.USERPROFILE?.trim() ||
    homeDirectory;
  return `${home.replace(/[\\/]+$/u, "")}/.gemini`;
}

/** The login cache is the instance's own only when the instance points GEMINI_CLI_HOME elsewhere. */
export function geminiLoginIsShared(
  instanceEnvironment: ReadonlyArray<{ readonly name: string; readonly value: string }>,
): boolean {
  return !instanceEnvironment.some(
    (variable) => variable.name === "GEMINI_CLI_HOME" && variable.value.trim().length > 0,
  );
}

export const GEMINI_SHARED_LOGIN_WARNING =
  "Gemini CLI keeps its Google login in the .gemini folder of this machine's home, shared with Gemini CLI in a terminal and every other Gemini CLI provider here. Clearing it signs all of them out of Log in with Google. The app keeps a backup in its own data folder. Application-default credentials used by Vertex AI and Antigravity are not touched.";

export const GEMINI_FRESH_SHARED_WARNING =
  "Change account moves Gemini CLI's Google login out of the .gemini folder in this machine's home, into a backup in the app's data folder. Gemini CLI in a terminal and the other Gemini CLI providers here then use the account you sign in with. The old login is put back if the new sign-in does not finish.";

export interface GeminiLoginBackup {
  readonly backupDirectory: string;
  readonly moved: ReadonlyArray<string>;
}

/** A folder name from an instance id: letters, digits, dot, dash and underscore only. */
export const credentialBackupSegment = (value: string) =>
  value
    .replace(/[^\w.-]/gu, "_")
    // A leading dot could name "." or "..", which leave the folder.
    .replace(/^\.+/u, "_")
    .slice(0, 96) || "instance";

/**
 * Copies the cached Google login to `<backupRoot>/<instance>/<at>` (folders
 * 0700, files 0600), then removes it from Gemini CLI's folder. Nothing is
 * removed unless its copy was written.
 */
export const backupAndClearGeminiLogin = Effect.fn("GeminiCredentialReset.backupAndClear")(
  function* (input: {
    readonly geminiDirectory: string;
    readonly backupRoot: string;
    readonly instanceId: string;
    readonly at: string;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const instanceRoot = path.join(input.backupRoot, credentialBackupSegment(input.instanceId));
    const backupDirectory = path.join(instanceRoot, credentialBackupSegment(input.at));
    const present: string[] = [];
    for (const name of GEMINI_LOGIN_CACHE_FILES)
      if (yield* fs.exists(path.join(input.geminiDirectory, name))) present.push(name);
    if (present.length === 0) return { backupDirectory, moved: [] } satisfies GeminiLoginBackup;
    yield* fs.makeDirectory(backupDirectory, { recursive: true, mode: 0o700 });
    for (const folder of [input.backupRoot, instanceRoot, backupDirectory])
      yield* fs.chmod(folder, 0o700);
    // Every file is copied before any is removed, so a failed copy leaves the login whole.
    for (const name of present) {
      const target = path.join(backupDirectory, name);
      yield* fs.copyFile(path.join(input.geminiDirectory, name), target);
      yield* fs.chmod(target, 0o600);
    }
    const moved: string[] = [];
    yield* Effect.forEach(present, (name) =>
      fs
        .remove(path.join(input.geminiDirectory, name))
        .pipe(Effect.tap(() => Effect.sync(() => moved.push(name)))),
    ).pipe(
      // A removal that fails puts back what was already removed.
      Effect.tapError(() =>
        Effect.forEach(moved, (name) =>
          fs.copyFile(path.join(backupDirectory, name), path.join(input.geminiDirectory, name)),
        ).pipe(Effect.ignore),
      ),
    );
    return { backupDirectory, moved } satisfies GeminiLoginBackup;
  },
);

/** Puts a backed-up login back, never over a login Gemini CLI wrote since. */
export const restoreGeminiLogin = Effect.fn("GeminiCredentialReset.restore")(function* (input: {
  readonly geminiDirectory: string;
  readonly backup: GeminiLoginBackup;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const restored: string[] = [];
  // Any login file written since means Gemini CLI has a newer login: keep it whole.
  for (const name of GEMINI_LOGIN_CACHE_FILES)
    if (yield* fs.exists(path.join(input.geminiDirectory, name))) return restored;
  for (const name of input.backup.moved) {
    const target = path.join(input.geminiDirectory, name);
    yield* fs.copyFile(path.join(input.backup.backupDirectory, name), target);
    yield* fs.chmod(target, 0o600);
    restored.push(name);
  }
  return restored;
});

/** What the Gemini sign-in flow needs to clear and disconnect this instance. */
export interface GeminiAuthScope {
  /** Gemini CLI's `.gemini` folder for this instance. */
  readonly directory: string;
  /** Gemini CLI in a terminal and other instances read the same folder. */
  readonly shared: boolean;
  /** Owner-only folder under the app's state folder for credential backups. */
  readonly backupRoot: string;
  /** Removes this instance's saved key, method and Vertex AI target, after backing them up. */
  readonly disconnect: Effect.Effect<void, ProviderSetupError>;
}

export const GEMINI_VERTEX_FRESH_MESSAGE =
  "Vertex AI signs in with this machine's application-default credentials, which Antigravity and other Google tools share, so the app does not replace them. To use another project, change Vertex AI project and location in this provider's settings. To use another Google account, run `gcloud auth application-default login` in a terminal on this machine; that also changes Antigravity's sign-in.";

export const GEMINI_GATEWAY_FRESH_MESSAGE =
  "AI API Gateway does not say which endpoint or headers it needs, so the app cannot change it. Change it in Gemini CLI with /auth on this machine.";

/** A fresh sign-in the app will not fake: the reason, or undefined when it can start one. */
export function geminiFreshRefusal(methodId: string): string | undefined {
  const id = methodId.trim().toLowerCase();
  if (id === "vertex-ai") return GEMINI_VERTEX_FRESH_MESSAGE;
  if (id.includes("gateway")) return GEMINI_GATEWAY_FRESH_MESSAGE;
  return undefined;
}

export function isGeminiGoogleMethod(methodId: string): boolean {
  return methodId.trim().toLowerCase() === "oauth-personal";
}

export function geminiSignOutMessage(input: {
  readonly shared: boolean;
  readonly cleared: GeminiLoginBackup | undefined;
}): string {
  const base =
    "Signed out of Gemini CLI on this provider. Its saved API key, sign-in method and Vertex AI project were backed up and removed.";
  if (input.cleared)
    return input.cleared.moved.length > 0
      ? `${base} Gemini CLI's Google login was moved to a backup in the app's data folder.`
      : base;
  return input.shared
    ? `${base} The shared Google login in .gemini was left in place, so Gemini CLI in a terminal still uses it.`
    : base;
}
