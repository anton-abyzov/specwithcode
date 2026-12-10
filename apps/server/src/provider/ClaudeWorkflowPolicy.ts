import type { Settings as ClaudeSdkSettings, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { parseCliArgs } from "@specweave-studio/shared/cliArgs";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { ResponseStyle } from "@specweave-studio/contracts";

import { openModelSettingsEnvironment } from "./ProviderInstanceEnvironment.ts";
import { buildRuntimeInstructions } from "./RuntimeInstructions.ts";

export type ClaudeWorkflowMode = "disabled" | "on-request" | "automatic";

const SUBAGENT_PROMPT_FILE_LIMIT = 256 * 1024;

export class ClaudeSubagentPromptFileError extends Schema.TaggedError<ClaudeSubagentPromptFileError>()(
  "ClaudeSubagentPromptFileError",
  { reason: Schema.Literals(["invalid", "unreadable", "too_large"]) },
) {
  override get message(): string {
    return this.reason === "too_large"
      ? "Claude worker instruction files must be at most 256 KiB."
      : "Failed to read the configured Claude worker instruction file.";
  }
}

const isClaudeSubagentPromptFileError = Schema.is(ClaudeSubagentPromptFileError);

/** Resolve a configured addition without leaking file content into failures. */
/**
 * Whether the user turned Claude in Chrome on by default in Claude Code
 * (`claudeInChromeDefaultEnabled` in `.claude.json`). Interactive Claude Code
 * honours it, but a headless SDK session loads Chrome only with `--chrome`, so
 * Studio reads the same setting and passes the flag itself.
 */
export const readClaudeInChromeDefault = Effect.fn("readClaudeInChromeDefault")(function* (input: {
  readonly configDir: string | undefined;
  readonly homeDir: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const configDir = input.configDir?.trim();
  const filePath =
    configDir === undefined || configDir.length === 0
      ? path.join(input.homeDir, ".claude.json")
      : path.join(configDir, ".claude.json");
  const text = yield* fileSystem.readFileString(filePath).pipe(Effect.orElseSucceed(() => null));
  if (text === null) return false;
  const match = /"claudeInChromeDefaultEnabled"\s*:\s*(true|false)/u.exec(text);
  return match?.[1] === "true";
});

export const readClaudeSubagentPromptFile = Effect.fn("readClaudeSubagentPromptFile")(
  function* (input: { readonly launchArgs: string; readonly cwd: string | null }) {
    const fileArg = parseCliArgs(input.launchArgs).flags["append-subagent-system-prompt-file"];
    if (fileArg === undefined) return undefined;
    if (fileArg === null || fileArg.trim().length === 0) {
      return yield* new ClaudeSubagentPromptFileError({ reason: "invalid" });
    }
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const filePath = path.resolve(input.cwd ?? ".", fileArg);
    const pathInfo = yield* fileSystem.stat(filePath);
    if (pathInfo.type !== "File") {
      return yield* new ClaudeSubagentPromptFileError({ reason: "invalid" });
    }
    if (pathInfo.size > BigInt(SUBAGENT_PROMPT_FILE_LIMIT)) {
      return yield* new ClaudeSubagentPromptFileError({ reason: "too_large" });
    }
    const file = yield* fileSystem.open(filePath, { flag: "r" });
    const info = yield* file.stat;
    if (info.type !== "File")
      return yield* new ClaudeSubagentPromptFileError({ reason: "invalid" });
    // Read one extra byte to detect growth after stat without an unbounded read.
    const bytes = new Uint8Array(SUBAGENT_PROMPT_FILE_LIMIT + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = Number(yield* file.read(bytes.subarray(length)));
      if (read === 0) break;
      length += read;
    }
    if (length > SUBAGENT_PROMPT_FILE_LIMIT) {
      return yield* new ClaudeSubagentPromptFileError({ reason: "too_large" });
    }
    return yield* Effect.try({
      try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)),
      catch: () => new ClaudeSubagentPromptFileError({ reason: "invalid" }),
    });
  },
  (effect) =>
    effect.pipe(
      Effect.scoped,
      Effect.mapError((error) =>
        isClaudeSubagentPromptFileError(error)
          ? error
          : new ClaudeSubagentPromptFileError({ reason: "unreadable" }),
      ),
    ),
);

/** The policy's settings over the instance's, with an `env` block merged name by name. */
function withMergedEnv(
  settings: ClaudeSdkSettings | undefined,
  workflowSettings: Pick<ClaudeSdkSettings, "enableWorkflows" | "ultracode" | "env">,
): ClaudeSdkSettings {
  const merged = { ...settings, ...workflowSettings };
  if (workflowSettings.env === undefined) return merged;
  return { ...merged, env: { ...settings?.env, ...workflowSettings.env } };
}

/** Keep explicit SDK settings while applying the effective orchestration policy. */
export function mergeClaudeWorkflowSettings(
  settings: string | ClaudeSdkSettings | undefined,
  workflowSettings: Pick<ClaudeSdkSettings, "enableWorkflows" | "ultracode" | "env">,
): ClaudeSdkSettings {
  if (typeof settings !== "string") return withMergedEnv(settings, workflowSettings);
  let parsed: unknown;
  try {
    parsed = JSON.parse(settings);
  } catch {
    // SDK paths cannot be merged without I/O. Never silently discard a file.
    throw new Error("Claude workflow policy requires settings as an object or JSON object.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Claude workflow policy requires settings as an object or JSON object.");
  }
  return withMergedEnv(parsed as ClaudeSdkSettings, workflowSettings);
}

/**
 * What reaches Claude Code for ultracode: Disabled always wins (the CLI needs
 * workflows for it), then the thread's toggle, then the launch alias or mode.
 * Automatic turns it on only for a model that offers Ultracode; unknown
 * (`offersUltracode` undefined) keeps the mode's answer.
 */
export function resolveClaudeUltracode(
  mode: ClaudeWorkflowMode | undefined,
  toggle: boolean | undefined,
  launchUltracode = false,
  offersUltracode?: boolean,
): boolean {
  const effective = mode ?? "on-request";
  const automatic = effective === "automatic" && offersUltracode !== false;
  return effective !== "disabled" && (toggle ?? (launchUltracode || automatic));
}

/**
 * Tools that publish a document to a provider's site instead of the project:
 * Claude Code's native Artifact tool and the write tools of the claude.ai Docs
 * connector. A SpecWithCode report is a file in the project that opens in the
 * app's viewer for every provider and machine; a claude.ai page opens only for
 * the account that made it. Exact names, so the connector's read tools (read,
 * query, export, guide) stay available to import a document another tool made.
 */
export const CLAUDE_PROVIDER_HOSTED_DOCUMENT_TOOLS = [
  "Artifact",
  "mcp__claude_ai_Claude_Docs__batch",
  "mcp__claude_ai_Claude_Docs__create",
  "mcp__claude_ai_Claude_Docs__update",
  "mcp__claude_ai_Claude_Docs__delete",
] as const;

/**
 * Native tools a project coordinator never gets: it routes work to worker
 * threads with the Studio MCP tools, which stay available. Without this a
 * coordinator ran a whole migration as a native workflow in its own thread
 * and had no thread link to give the user (November 17, 2026).
 */
export const CLAUDE_COORDINATOR_DISALLOWED_TOOLS = [
  "Agent",
  "Task",
  "Workflow",
  "Bash",
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "WebFetch",
  "WebSearch",
  "NotebookEdit",
] as const;

/** Native orchestration and reasoning effort are independent session choices. */
export function compileClaudeWorkflowPolicy(input: {
  readonly mode?: ClaudeWorkflowMode | undefined;
  /** The thread is its project's coordinator: workflows off, no hands-on native tools. */
  readonly coordinator?: boolean | undefined;
  /** The thread's Ultracode toggle; unset follows the mode. */
  readonly ultracode?: boolean | undefined;
  /** Whether the model offers Ultracode; false keeps Automatic from turning it on. */
  readonly offersUltracode?: boolean | undefined;
  readonly agentInstructions?: string | undefined;
  readonly responseStyle?: ResponseStyle | undefined;
  /**
   * When to consult the advisor, only for a session that has an advisor to
   * call. The main session gets it; Agent workers do not, so consults stay
   * the parent's choice.
   */
  readonly advisorGuidance?: string | undefined;
  readonly orchestrationInstructions?: string | undefined;
  readonly subagentPromptFileContents?: string | undefined;
  readonly extraArgs?: Readonly<Record<string, string | null>> | undefined;
  readonly allowedTools?: ReadonlyArray<string> | undefined;
  readonly disallowedTools?: ReadonlyArray<string> | undefined;
  readonly environment: NodeJS.ProcessEnv;
}) {
  const mode = input.coordinator === true ? "disabled" : (input.mode ?? "on-request");
  if (
    input.extraArgs?.["append-subagent-system-prompt-file"] !== undefined &&
    input.subagentPromptFileContents === undefined
  ) {
    throw new Error(
      "Claude worker instruction file must be resolved before compiling workflow policy.",
    );
  }
  const joinInstructions = (advisorGuidance: string | undefined) =>
    [
      input.agentInstructions?.trim(),
      input.extraArgs?.["append-subagent-system-prompt"],
      input.subagentPromptFileContents,
      buildRuntimeInstructions({
        harness: "Claude Code",
        responseStyle: input.responseStyle,
        advisorGuidance,
      }),
      input.orchestrationInstructions,
    ]
      .filter((part): part is string => typeof part === "string" && part.length > 0)
      .join("\n\n");
  const instructions = joinInstructions(input.advisorGuidance);
  const subagentInstructions =
    input.advisorGuidance === undefined ? instructions : joinInstructions(undefined);
  const extraArgs = { ...input.extraArgs };
  // The CLI rejects simultaneous inline/file additions. Preserve both contents
  // in one append rather than passing conflicting flags or discarding rules.
  delete extraArgs["append-subagent-system-prompt-file"];
  // The CLI alias also selects xhigh effort. Keep that effort and treat the
  // alias as an unset toggle asking for ultracode; the policy still decides.
  const launchUltracode = extraArgs.effort === "ultracode";
  if (launchUltracode) extraArgs.effort = "xhigh";
  // An initialize-only SDK append is not inherited by workflow workers.
  // The documented CLI flag is: verified against native worker journals.
  extraArgs["append-subagent-system-prompt"] = subagentInstructions;
  // A preset route pins its address and blanked credentials over a user
  // settings.json env block (1513).
  const openModelEnv = openModelSettingsEnvironment(input.environment);
  const settings = {
    enableWorkflows: mode !== "disabled",
    ultracode: resolveClaudeUltracode(
      mode,
      input.ultracode,
      launchUltracode,
      input.offersUltracode,
    ),
    ...(openModelEnv === undefined ? {} : { env: openModelEnv }),
  } satisfies ClaudeSdkSettings;
  const environment = { ...input.environment };
  if (mode === "disabled") environment.CLAUDE_CODE_DISABLE_WORKFLOWS = "1";
  const allowedTools = input.allowedTools?.filter(
    (tool) =>
      (mode !== "disabled" || !/^Workflow(?:\(|$)/.test(tool)) &&
      (input.coordinator !== true ||
        !CLAUDE_COORDINATOR_DISALLOWED_TOOLS.some(
          (blocked) => tool === blocked || tool.startsWith(`${blocked}(`),
        )),
  );
  const disallowedTools = [
    ...new Set([
      ...(input.disallowedTools ?? []),
      ...(mode === "disabled" ? ["Workflow"] : []),
      ...(input.coordinator === true ? CLAUDE_COORDINATOR_DISALLOWED_TOOLS : []),
      ...CLAUDE_PROVIDER_HOSTED_DOCUMENT_TOOLS,
    ]),
  ];
  return { mode, instructions, settings, extraArgs, environment, allowedTools, disallowedTools };
}

/** Unattributed, scheduled and peer-delivered text must not trigger ultracode. */
export function claudeHumanMessageOrigin(message: {
  readonly createdBy: string;
  readonly creationSource: string;
  readonly scheduledTaskId?: unknown;
  readonly senderThreadId?: unknown;
}): SDKUserMessage["origin"] | undefined {
  return message.createdBy === "user" &&
    (message.creationSource === "web" || message.creationSource === "mobile") &&
    message.scheduledTaskId == null &&
    message.senderThreadId == null
    ? { kind: "human" }
    : undefined;
}
