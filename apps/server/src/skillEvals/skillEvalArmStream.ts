/**
 * Reads the Claude CLI `--output-format stream-json --verbose` output of one
 * skill eval arm (increment 1928, AC-03). Pure: the runner feeds it one line
 * at a time and reads the summary at the end.
 *
 * It keeps the `system/init` inventory, every tool call with its result, the
 * final `result` event and any rejected rate-limit event. It never keeps the
 * thinking text.
 *
 * @module skillEvals/skillEvalArmStream
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off -- pure path math on paths the CLI reports.
import * as NodePath from "node:path";

import { detectSkillUse, sameSkill } from "@specweave-studio/shared/skillUse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** What the CLI's `init` event says it loaded. */
export interface SkillEvalArmInit {
  readonly apiKeySource: string;
  readonly model: string;
  readonly skills: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<string>;
  readonly mcpServers: ReadonlyArray<unknown>;
  /** Plugins that are not built into the CLI, by name. */
  readonly externalPlugins: ReadonlyArray<string>;
}

/** One tool call and its result, when one arrived. */
export interface SkillEvalArmToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
  /** Null while no result arrived. */
  readonly isError: boolean | null;
  readonly output: unknown;
}

/** The CLI's final `result` event. */
export interface SkillEvalArmResultEvent {
  readonly text: string;
  readonly isError: boolean;
  readonly subtype: string | null;
  readonly stopReason: string | null;
  readonly outputTokens: number;
  readonly durationMs: number | null;
  readonly apiErrorStatus: number | null;
}

export interface SkillEvalArmStreamState {
  /** True once an `init` event arrived, valid or not. */
  sawInit: boolean;
  init: SkillEvalArmInit | null;
  /** True once the model produced any assistant content. */
  sawAssistant: boolean;
  readonly toolCalls: Array<SkillEvalArmToolCall>;
  result: SkillEvalArmResultEvent | null;
  /** A `rate_limit_event` reported the request as rejected. */
  rateLimitRejected: boolean;
  /** Lines that were not JSON, counted only. */
  unparsedLines: number;
}

export function makeArmStreamState(): SkillEvalArmStreamState {
  return {
    sawInit: false,
    init: null,
    sawAssistant: false,
    toolCalls: [],
    result: null,
    rateLimitRejected: false,
    unparsedLines: 0,
  };
}

const InitEvent = Schema.Struct({
  apiKeySource: Schema.String,
  model: Schema.String,
  skills: Schema.Array(Schema.String),
  tools: Schema.Array(Schema.String),
  mcp_servers: Schema.Array(Schema.Unknown),
  plugins: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        path: Schema.optional(Schema.String),
      }),
    ),
  ),
});
const decodeInit = Schema.decodeUnknownOption(InitEvent);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function readInit(event: Record<string, unknown>): SkillEvalArmInit | null {
  return Option.match(decodeInit(event), {
    onNone: () => null,
    onSome: (init) => ({
      apiKeySource: init.apiKeySource,
      model: init.model,
      skills: init.skills,
      tools: init.tools,
      mcpServers: init.mcp_servers,
      externalPlugins: (init.plugins ?? [])
        .filter((plugin) => plugin.path !== "builtin")
        .map((plugin) => plugin.name),
    }),
  });
}

function readContent(event: Record<string, unknown>): ReadonlyArray<Record<string, unknown>> {
  const content = asRecord(event.message)?.content;
  if (!Array.isArray(content)) return [];
  return content.flatMap((block) => {
    const record = asRecord(block);
    return record ? [record] : [];
  });
}

function readAssistant(state: SkillEvalArmStreamState, event: Record<string, unknown>): void {
  for (const block of readContent(event)) {
    if (block.type === "text" || block.type === "tool_use") state.sawAssistant = true;
    if (block.type !== "tool_use") continue;
    const id = asString(block.id);
    const name = asString(block.name);
    if (id === null || name === null) continue;
    if (state.toolCalls.some((call) => call.id === id)) continue;
    state.toolCalls.push({ id, name, input: block.input, isError: null, output: undefined });
  }
}

function readUser(state: SkillEvalArmStreamState, event: Record<string, unknown>): void {
  const blocks = readContent(event).filter((block) => block.type === "tool_result");
  for (const block of blocks) {
    const id = asString(block.tool_use_id);
    if (id === null) continue;
    const index = state.toolCalls.findIndex((call) => call.id === id);
    if (index < 0) continue;
    const call = state.toolCalls[index]!;
    // The CLI's structured result (`{success, commandName}` for Skill) when it sent one.
    const structured = blocks.length === 1 ? event.tool_use_result : undefined;
    state.toolCalls[index] = {
      ...call,
      isError: block.is_error === true,
      output: asRecord(structured) ?? block.content,
    };
  }
}

function readResult(event: Record<string, unknown>): SkillEvalArmResultEvent {
  return {
    text: asString(event.result) ?? "",
    isError: event.is_error === true,
    subtype: asString(event.subtype),
    stopReason: asString(event.stop_reason),
    outputTokens: Math.max(0, Math.round(asNumber(asRecord(event.usage)?.output_tokens) ?? 0)),
    durationMs: asNumber(event.duration_ms),
    apiErrorStatus: asNumber(event.api_error_status),
  };
}

/** Feeds one stream line into the state. */
export function readArmStreamLine(state: SkillEvalArmStreamState, line: string): void {
  const trimmed = line.trim();
  if (trimmed.length === 0) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    state.unparsedLines += 1;
    return;
  }
  const event = asRecord(parsed);
  if (!event) return;
  switch (event.type) {
    case "system":
      if (event.subtype === "init" && !state.sawInit) {
        state.sawInit = true;
        state.init = readInit(event);
      }
      return;
    case "assistant":
      readAssistant(state, event);
      return;
    case "user":
      readUser(state, event);
      return;
    case "rate_limit_event":
      if (asRecord(event.rate_limit_info)?.status === "rejected") state.rateLimitRejected = true;
      return;
    case "result":
      state.result = readResult(event);
      return;
    default:
      return;
  }
}

/** Every Skill tool call's named skill, whatever its result. */
export function skillsCalled(calls: ReadonlyArray<SkillEvalArmToolCall>): ReadonlyArray<string> {
  return calls.flatMap((call) => {
    if (call.name !== "Skill") return [];
    const name = asString(asRecord(call.input)?.skill)?.trim();
    return name ? [name] : [];
  });
}

/**
 * True when a Skill tool call for `skill` got a successful result. A call
 * with an error result, or with no result, does not count.
 */
export function skillInvoked(calls: ReadonlyArray<SkillEvalArmToolCall>, skill: string): boolean {
  return calls.some((call) => {
    if (call.name !== "Skill" || call.isError !== false) return false;
    const detected = detectSkillUse({
      type: "dynamic_tool",
      status: "completed",
      toolName: call.name,
      input: call.input,
      output: call.output,
      nativeId: call.id,
    });
    return detected?.kind === "skill_tool" && sameSkill(detected.name, skill);
  });
}

function readTarget(input: unknown): string | null {
  const record = asRecord(input);
  return asString(record?.file_path) ?? asString(record?.path) ?? asString(record?.notebook_path);
}

function inside(folder: string, target: string): boolean {
  const relative = NodePath.relative(folder, target);
  return relative === "" || (!relative.startsWith("..") && !NodePath.isAbsolute(relative));
}

export interface OutsideReads {
  /** Reads outside the arm folder that returned content. Any one voids the cell. */
  readonly succeeded: ReadonlyArray<string>;
  /** Reads outside the arm folder the CLI refused. */
  readonly denied: number;
}

/**
 * Read calls that target a path outside the arm folder. `folders` holds the
 * folder as created and as the CLI reports it (on macOS `/var` is `/private/var`).
 */
export function outsideReads(
  calls: ReadonlyArray<SkillEvalArmToolCall>,
  folders: ReadonlyArray<string>,
): OutsideReads {
  const roots = folders.map((folder) => NodePath.resolve(folder));
  const succeeded: Array<string> = [];
  let denied = 0;
  for (const call of calls) {
    if (call.name !== "Read") continue;
    const target = readTarget(call.input);
    if (target === null) continue;
    const resolved = NodePath.resolve(roots[0] ?? "/", target);
    if (roots.some((root) => inside(root, resolved))) continue;
    if (call.isError === false) succeeded.push(resolved);
    else denied += 1;
  }
  return { succeeded, denied };
}
