import { resolveManagedCodexHomeLayout } from "./CodexManagedHome.ts";
import {
  CodexSettings,
  ProviderSetupError,
  type ProviderInstanceId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as CodexInstallation from "./CodexInstallation.ts";
import { makeCodexChatGptAuth } from "./CodexChatGptAuth.ts";
import { materializeCodexShadowHome } from "./Drivers/CodexHomeLayout.ts";

export interface CodexEffectiveRuntime {
  readonly config: CodexSettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly revision: string;
  /** When the access token handed to this launch expires (managed sign-in only). */
  readonly accessExpiresAt?: number | null;
}
const decodeSettings = Schema.decodeSync(CodexSettings);
// Managed sign-in stores tokens in Studio's credential store and never writes native auth.json.
const managedCodexLaunchArgs = [
  'model_provider="openai_token_sharing"',
  'model_providers.openai_token_sharing.name="OpenAI Token Sharing"',
  'model_providers.openai_token_sharing.base_url="https://api.openai.com/v1"',
  'model_providers.openai_token_sharing.model_catalog_url="https://api.openai.com/v1/models"',
  "features.api_key_model_discovery=true",
  // Native multi-agent v2 sends agent_message items. Subscription sharing rejects
  // those items and can strand the parent as well as its children.
  // agents.enabled prevents the model catalog from selecting v2 on its own.
  "features.multi_agent_v2=false",
  "agents.enabled=false",
  'model_providers.openai_token_sharing.env_key="ACCESS_TOKEN"',
  'model_providers.openai_token_sharing.wire_api="responses"',
  "model_providers.openai_token_sharing.requires_openai_auth=false",
  "model_providers.openai_token_sharing.supports_websockets=false",
]
  .map((value) => `-c '${value}'`)
  .join(" ");

// 127.0.0.1, not localhost: on a shared host localhost can resolve to ::1,
// where another OS user's listener may answer for this port.
export const managedCodexDefaultReturnUrl = (devUrl: URL | undefined, port: number): string =>
  new URL("/welcome", devUrl ?? `http://127.0.0.1:${port}`).toString();

export const makeCodexManagedRuntime = Effect.fn("makeCodexManagedRuntime")(function* (options: {
  readonly instanceId: ProviderInstanceId;
  readonly enabled: boolean;
  readonly environment: NodeJS.ProcessEnv;
  readonly config: CodexSettings;
}) {
  const installation = yield* CodexInstallation.CodexInstallation;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const auth = yield* makeCodexChatGptAuth({
    instanceId: options.instanceId,
    defaultReturnUrl: managedCodexDefaultReturnUrl(config.devUrl, config.port),
  });
  const homeLayout = yield* resolveManagedCodexHomeLayout(
    config.stateDir,
    options.instanceId,
    options.config,
  );
  const homePath = homeLayout.effectiveHomePath ?? homeLayout.sharedHomePath;
  const resolve = Effect.gen(function* () {
    const executable = yield* installation.acquire().pipe(
      Effect.mapError(
        () =>
          new ProviderSetupError({
            instanceId: options.instanceId,
            operation: "install",
            detail: "Set up managed Codex before starting a session.",
          }),
      ),
    );
    const credentials = yield* auth.access;
    yield* materializeCodexShadowHome(homeLayout).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        (cause) =>
          new ProviderSetupError({
            instanceId: options.instanceId,
            operation: "runtime",
            detail: cause.message,
          }),
      ),
    );
    yield* fs.makeDirectory(homePath, { recursive: true }).pipe(
      Effect.mapError(
        () =>
          new ProviderSetupError({
            instanceId: options.instanceId,
            operation: "runtime",
            detail: "Could not prepare the managed Codex runtime.",
          }),
      ),
    );
    // Ambient CLI overrides cannot redirect a Studio-owned token to a different provider.
    const environment: NodeJS.ProcessEnv = {
      ...options.environment,
      ACCESS_TOKEN: credentials.accessToken,
      CODEX_HOME: homePath,
    };
    delete environment.STUDIO_CODEX_LAUNCH_ARGS;
    delete environment.OPENAI_API_KEY;
    delete environment.OPENAI_BASE_URL;
    return {
      config: decodeSettings({
        enabled: options.enabled,
        setupMode: "managed",
        binaryPath: executable.executablePath,
        homePath,
        launchArgs: managedCodexLaunchArgs,
      }),
      environment,
      revision: credentials.accessToken,
      accessExpiresAt: credentials.expiresAt,
    } satisfies CodexEffectiveRuntime;
  });
  return { auth, resolve, installation, homePath, homeLayout };
});
