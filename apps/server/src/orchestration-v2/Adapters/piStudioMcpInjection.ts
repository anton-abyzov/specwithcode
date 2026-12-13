import { tokenizeCliArgs } from "@specweave-studio/shared/cliArgs";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { ResponseStyle } from "@specweave-studio/contracts";

import type { McpProviderSessionConfig } from "../../mcp/McpProviderSession.ts";
import {
  PI_STUDIO_MCP_EXTENSION_FILENAME,
  PI_STUDIO_MCP_EXTENSION_SOURCE,
  STUDIO_MCP_BEARER_ENV,
  STUDIO_MCP_URL_ENV,
  STUDIO_PI_ADVISOR_GUIDANCE_ENV,
  STUDIO_PI_COORDINATOR_ENV,
  STUDIO_PI_RESPONSE_STYLE_COMMAND_ENV,
  STUDIO_PI_RESPONSE_STYLE_ENV,
  STUDIO_PI_RUNTIME_MODE_ENV,
} from "./piStudioMcpExtensionSource.ts";

const RESERVED_PI_LAUNCH_ARGUMENTS = new Set([
  "--continue",
  "-c",
  "--export",
  "--fork",
  "--help",
  "-h",
  "--list-models",
  "--mode",
  "--no-session",
  "--print",
  "-p",
  "--resume",
  "-r",
  "--session",
  "--session-id",
  "--version",
  "-v",
]);

const PI_ARGUMENTS_WITH_VALUES = new Set([
  "--api-key",
  "--append-system-prompt",
  "--exclude-tools",
  "-xt",
  "--extension",
  "-e",
  "--model",
  "--models",
  "--name",
  "-n",
  "--prompt-template",
  "--provider",
  "--session-dir",
  "--skill",
  "--system-prompt",
  "--theme",
  "--thinking",
  "--tools",
  "-t",
  "--tui-mode",
  "--use-theme",
]);

const PI_ARGUMENTS_WITHOUT_VALUES = new Set([
  "--approve",
  "-a",
  "--no-approve",
  "-na",
  "--no-builtin-tools",
  "-nbt",
  "--no-context-files",
  "-nc",
  "--no-extensions",
  "-ne",
  "--no-prompt-templates",
  "-np",
  "--no-skills",
  "-ns",
  "--no-themes",
  "--no-tools",
  "-nt",
  "--offline",
  "--verbose",
]);

export type PiLaunchArgsResolution =
  | { readonly ok: true; readonly args: ReadonlyArray<string> }
  | { readonly ok: false; readonly message: string };

function reservedPiArgument(arg: string): string | undefined {
  for (const reserved of RESERVED_PI_LAUNCH_ARGUMENTS) {
    if (arg === reserved || (reserved.startsWith("--") && arg.startsWith(`${reserved}=`))) {
      return reserved;
    }
  }
  return undefined;
}

function normalizePiBuiltInEqualsArguments(args: ReadonlyArray<string>): ReadonlyArray<string> {
  return args.flatMap((arg) => {
    const equalsIndex = arg.indexOf("=");
    if (equalsIndex <= 0) return [arg];
    const option = arg.slice(0, equalsIndex);
    return PI_ARGUMENTS_WITH_VALUES.has(option) ? [option, arg.slice(equalsIndex + 1)] : [arg];
  });
}

/**
 * Pi launch arguments may configure resources, models, tools, trust, and
 * storage. Studio owns RPC mode and session identity, so arguments that select a
 * different execution mode or native session are rejected before spawn.
 */
export function resolvePiLaunchArgs(launchArgs: string): PiLaunchArgsResolution {
  // Pi parses equals-form tokens only as extension flags, even when their name
  // matches a built-in option. Split known built-ins while leaving arbitrary
  // extension flags in their native form.
  const args = normalizePiBuiltInEqualsArguments(tokenizeCliArgs(launchArgs));
  let hasProvider = false;
  let hasModel = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === undefined) continue;
    const reserved = reservedPiArgument(arg);
    if (reserved !== undefined) {
      return {
        ok: false,
        message: `Pi launch argument '${reserved}' is controlled by Persi and cannot be overridden.`,
      };
    }
    if (arg === "--") {
      return {
        ok: false,
        message: "Pi launch arguments cannot include positional prompts.",
      };
    }
    if (PI_ARGUMENTS_WITH_VALUES.has(arg)) {
      const value = args[index + 1];
      if (value === undefined) {
        return { ok: false, message: `Pi launch argument '${arg}' requires a value.` };
      }
      if (arg === "--provider") hasProvider = true;
      if (arg === "--model") hasModel = true;
      index += 1;
      continue;
    }
    if (PI_ARGUMENTS_WITHOUT_VALUES.has(arg) || (arg.startsWith("--") && arg.includes("="))) {
      continue;
    }
    if (arg.startsWith("--")) {
      // Pi extensions may register arbitrary long flags. Treat one following
      // non-flag token as that extension flag's value.
      if (
        args[index + 1] !== undefined &&
        !args[index + 1]!.startsWith("-") &&
        !args[index + 1]!.startsWith("@")
      ) {
        index += 1;
      }
      continue;
    }
    if (arg.startsWith("-")) {
      return {
        ok: false,
        message: `Pi launch argument '${arg}' is not supported by Persi.`,
      };
    }
    return {
      ok: false,
      message: `Pi launch arguments cannot include positional prompt '${arg}'.`,
    };
  }
  // Pi 1.0 exits at startup on `--provider` without `--model`; older versions
  // silently ran another provider's default model. Rejecting it here makes
  // every spawn site report the reason instead of a bare exit code.
  if (hasProvider && !hasModel) {
    return { ok: false, message: "Pi launch argument '--provider' requires '--model'." };
  }
  return { ok: true, args };
}

function bearerTokenFromAuthorizationHeader(header: string): string {
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length) : header;
}

function normalizedPiPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/\/+$/, "");
}

function hasExplicitExtension(args: ReadonlyArray<string>, extensionPath: string): boolean {
  const wanted = normalizedPiPath(extensionPath);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg !== "--extension" && arg !== "-e") continue;
    const configured = args[index + 1];
    if (configured !== undefined && normalizedPiPath(configured) === wanted) return true;
    index += 1;
  }
  return false;
}

function withoutExplicitExtensions(args: ReadonlyArray<string>): ReadonlyArray<string> {
  const filtered: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === undefined) continue;
    if (arg === "--extension" || arg === "-e") {
      index += 1;
      continue;
    }
    if (arg.startsWith("--extension=") || arg.startsWith("-e=")) continue;
    filtered.push(arg);
  }
  return filtered;
}

function withoutToolSelectionArgs(args: ReadonlyArray<string>): ReadonlyArray<string> {
  const filtered: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === undefined) continue;
    if (arg === "--tools" || arg === "-t" || arg === "--exclude-tools" || arg === "-xt") {
      index += 1;
      continue;
    }
    if (
      arg === "--no-tools" ||
      arg === "-nt" ||
      arg === "--no-builtin-tools" ||
      arg === "-nbt" ||
      arg.startsWith("--tools=") ||
      arg.startsWith("-t=") ||
      arg.startsWith("--exclude-tools=") ||
      arg.startsWith("-xt=")
    ) {
      continue;
    }
    filtered.push(arg);
  }
  return filtered;
}

function piStudioMcpExtensionDestPath(cacheDir: string): string {
  return `${cacheDir.replace(/\\/g, "/")}/${PI_STUDIO_MCP_EXTENSION_FILENAME}`;
}

// Pi reloads extensions on a session switch but keeps the same process.
// Move the launch-only command name out of the environment before any
// shell tool runs. Never bake a session's value into the shared cache file.
const residentExtensionSource = PI_STUDIO_MCP_EXTENSION_SOURCE.replace(
  "const responseStyleCommand = env(RESPONSE_STYLE_COMMAND_ENV);",
  `const slot = Symbol.for(RESPONSE_STYLE_COMMAND_ENV);
  const launchedCommand = env(RESPONSE_STYLE_COMMAND_ENV);
  delete process.env[RESPONSE_STYLE_COMMAND_ENV];
  if (launchedCommand !== undefined) Reflect.set(process, slot, launchedCommand);
  const responseStyleCommand = Reflect.get(process, slot) as string | undefined;`,
);

export const materializePiStudioMcpExtension = Effect.fn("materializePiStudioMcpExtension")(
  function* (cacheDir: string) {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(cacheDir, { recursive: true });
    const dest = piStudioMcpExtensionDestPath(cacheDir);
    const existing = yield* fs.readFileString(dest).pipe(Effect.orElseSucceed(() => ""));
    if (existing !== residentExtensionSource) {
      yield* fs.writeFileString(dest, residentExtensionSource);
    }
    return dest;
  },
);

export function buildPiRpcLaunch(input: {
  readonly launchArgs: ReadonlyArray<string>;
  readonly environment: NodeJS.ProcessEnv;
  readonly mcpSession: McpProviderSessionConfig | undefined;
  readonly extensionPath: string | undefined;
  readonly ephemeral?: boolean;
  readonly disableExtensions?: boolean;
  readonly disableTools?: boolean;
  readonly runtimeMode?: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
  readonly responseStyle?: ResponseStyle | undefined;
  /** Name of the command that changes the style later, known to this session only. */
  readonly responseStyleCommand?: string | undefined;
  /** `runtimePolicy.advisorGuidance`; reaches Pi only with the studio-code server. */
  readonly advisorGuidance?: string | undefined;
  readonly isCoordinator?: boolean | undefined;
}): {
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
  readonly hasStudioMcp: boolean;
} {
  const hasStudioExtension = input.disableExtensions !== true && input.extensionPath !== undefined;
  const hasStudioMcp = hasStudioExtension && input.mcpSession !== undefined;
  const extensionSafeArgs =
    input.disableExtensions === true
      ? withoutExplicitExtensions(input.launchArgs)
      : input.launchArgs;
  const launchArgs =
    input.disableTools === true ? withoutToolSelectionArgs(extensionSafeArgs) : extensionSafeArgs;
  const args = [
    "--mode",
    "rpc",
    ...(input.ephemeral === true ? ["--no-session"] : []),
    ...launchArgs,
    // Restrictions follow user launch args so a configured --tools or
    // --extension cannot silently re-enable unattended text-generation code.
    ...(input.disableExtensions === true ? ["--no-extensions"] : []),
    ...(input.disableTools === true ? ["--no-tools"] : []),
  ];
  if (
    hasStudioExtension &&
    input.extensionPath !== undefined &&
    !hasExplicitExtension(args, input.extensionPath)
  ) {
    args.push("--extension", input.extensionPath);
  }
  const environment = { ...input.environment };
  // These values belong to the current Studio session. Never let a Pi child reuse
  // credentials inherited from the server or a parent provider process.
  delete environment[STUDIO_MCP_URL_ENV];
  delete environment[STUDIO_MCP_BEARER_ENV];
  // An inherited value would tell an advisor-off thread or an advisor child to consult.
  delete environment[STUDIO_PI_ADVISOR_GUIDANCE_ENV];
  const advisorGuidance = input.advisorGuidance?.trim() ?? "";
  // The role belongs to this thread, never to the parent process.
  delete environment[STUDIO_PI_COORDINATOR_ENV];
  delete environment[STUDIO_PI_RESPONSE_STYLE_COMMAND_ENV];

  return {
    args,
    env: {
      ...environment,
      ...(hasStudioExtension && input.runtimeMode !== undefined
        ? {
            [STUDIO_PI_RUNTIME_MODE_ENV]:
              input.runtimeMode === "auto" ? "approval-required" : input.runtimeMode,
          }
        : {}),
      ...(hasStudioExtension
        ? { [STUDIO_PI_RESPONSE_STYLE_ENV]: input.responseStyle ?? "concise" }
        : {}),
      ...(hasStudioExtension && input.responseStyleCommand !== undefined
        ? { [STUDIO_PI_RESPONSE_STYLE_COMMAND_ENV]: input.responseStyleCommand }
        : {}),
      ...(hasStudioExtension && input.isCoordinator === true
        ? { [STUDIO_PI_COORDINATOR_ENV]: "1" }
        : {}),
      ...(hasStudioMcp && input.mcpSession !== undefined
        ? {
            [STUDIO_MCP_URL_ENV]: input.mcpSession.endpoint,
            [STUDIO_MCP_BEARER_ENV]: bearerTokenFromAuthorizationHeader(
              input.mcpSession.authorizationHeader,
            ),
          }
        : {}),
      ...(hasStudioMcp && advisorGuidance.length > 0
        ? { [STUDIO_PI_ADVISOR_GUIDANCE_ENV]: advisorGuidance }
        : {}),
    },
    hasStudioMcp,
  };
}
