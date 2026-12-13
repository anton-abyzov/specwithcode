/**
 * Which skill a tool item used, for every provider that leaves a signal.
 *
 * - `skill_tool`: Claude's `Skill` tool.
 * - `acp_skill`: an ACP agent's skill tool (Copilot: `Using skill: <name>` or `input.skill`).
 * - `activate_skill`: Gemini CLI's `activate_skill` tool.
 * - `read_skill`: Muse's read-skill tool (`Read` with `input.name`).
 * - `skill_file_read`: a completed read of a path ending in `/SKILL.md`, by a
 *   read tool or a plain shell read. A heuristic: the agent read the file, which
 *   is not proof it followed it.
 *
 * Shared by the server, which stamps the use on the item, and the web client.
 */
export type SkillUseKind =
  | "skill_tool"
  | "acp_skill"
  | "activate_skill"
  | "read_skill"
  | "skill_file_read";

export interface DetectedSkillUse {
  readonly name: string;
  readonly kind: SkillUseKind;
  /** The `SKILL.md` path or skill folder when the item itself names one, else null. */
  readonly path: string | null;
}

/** The parts of a turn item the detector reads. */
export interface SkillUseItem {
  readonly type: string;
  readonly status?: string | null | undefined;
  readonly toolName?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly input?: unknown;
  readonly output?: unknown;
  /** The provider's own item id, or the turn item id. */
  readonly nativeId?: string | null | undefined;
  /** A shell command. A `command_execution` item's string `input` is used when absent. */
  readonly command?: string | null | undefined;
  readonly commandActions?: unknown;
  /** A shell command's exit code, when known. */
  readonly exitCode?: number | null | undefined;
}

/** Only a read of a `SKILL.md` is uncertain. */
export function isCertainSkillUse(kind: SkillUseKind): boolean {
  return kind !== "skill_file_read";
}

/** Namespaces that are always kept: Claude's built-in skills. */
const BUILT_IN_NAMESPACES: ReadonlySet<string> = new Set(["anthropic-skills"]);

/**
 * The key two skill names match on: the trimmed, lower-case name. A `<dir>:`
 * prefix is dropped unless it is a plugin namespace the caller passes or
 * `anthropic-skills`, so `specweave-umb:sw-review` and `sw-review` match while
 * `impeccable:impeccable` stays namespaced when `impeccable` is a plugin.
 */
export function skillNameKey(name: string, namespaces?: ReadonlySet<string>): string {
  let rest = name.trim().toLowerCase();
  for (;;) {
    const colon = rest.indexOf(":");
    if (colon <= 0 || colon === rest.length - 1) return rest;
    const prefix = rest.slice(0, colon).trim();
    if (BUILT_IN_NAMESPACES.has(prefix) || hasNamespace(namespaces, prefix)) {
      return `${prefix}:${rest.slice(colon + 1).trim()}`;
    }
    rest = rest.slice(colon + 1).trim();
  }
}

function hasNamespace(namespaces: ReadonlySet<string> | undefined, prefix: string): boolean {
  if (!namespaces || namespaces.size === 0) return false;
  if (namespaces.has(prefix)) return true;
  for (const namespace of namespaces) if (namespace.trim().toLowerCase() === prefix) return true;
  return false;
}

/** Whether two skill names name the same skill under {@link skillNameKey}. */
export function sameSkill(a: string, b: string, namespaces?: ReadonlySet<string>): boolean {
  return skillNameKey(a, namespaces) === skillNameKey(b, namespaces);
}

/** The skill an item used, or undefined. Only a completed item counts when it has a status. */
export function detectSkillUse(item: SkillUseItem): DetectedSkillUse | undefined {
  if (item.status !== undefined && item.status !== null && item.status !== "completed") {
    return undefined;
  }
  if (item.type === "dynamic_tool") return detectToolSkillUse(item);
  if (item.type === "command_execution") return detectCommandSkillUse(item);
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const OUTPUT_TEXT_KEYS = ["text", "content", "message", "output", "result", "stdout", "error"];

/** Every text an output holds, joined: strings, `{text}`, `{content}` and arrays of them. */
function outputText(value: unknown, depth = 0): string {
  if (typeof value === "string") return value;
  if (depth > 4) return "";
  if (Array.isArray(value)) {
    return value
      .map((entry) => outputText(entry, depth + 1))
      .filter((text) => text.length > 0)
      .join("\n");
  }
  const record = asRecord(value);
  if (!record) return "";
  return OUTPUT_TEXT_KEYS.map((key) => outputText(record[key], depth + 1))
    .filter((text) => text.length > 0)
    .join("\n");
}

function startsWithError(text: string): boolean {
  return /^\s*error\b/i.test(text);
}

/** A namespaced tool (`server.tool`, `mcp__server__tool`) is never a provider skill tool. */
function isNamespacedTool(toolName: string): boolean {
  return toolName.includes(".") || toolName.includes("__");
}

function detectToolSkillUse(item: SkillUseItem): DetectedSkillUse | undefined {
  const toolName = asTrimmedString(item.toolName) ?? "";
  const title = asTrimmedString(item.title) ?? "";
  const input = asRecord(item.input);

  if (toolName === "Skill") return claudeSkillUse(input, item.output);

  const nativeId = item.nativeId ?? "";
  if (nativeId.includes("activate_skill__") || toolName === "activate_skill") {
    return geminiSkillUse(toolName, title, item.output);
  }

  if (toolName === "Read" && input && typeof input.name === "string" && !readPath(input)) {
    return museSkillUse(input.name, item.output);
  }

  const acp = acpSkillUse(toolName, title, input, item.output);
  if (acp !== "none") return acp;

  if (!isReadTool(toolName)) return undefined;
  // Some agents report a missing file as a completed read whose text says so.
  const text = outputText(item.output);
  if (/^\s*(?:error\b|file (?:does not exist|not found)|no such file)/i.test(text)) {
    return undefined;
  }
  return fileReadUse(readPath(input));
}

function claudeSkillUse(
  input: Record<string, unknown> | undefined,
  output: unknown,
): DetectedSkillUse | undefined {
  const name = asTrimmedString(input?.skill);
  if (!name) return undefined;
  if (asRecord(output)?.success === false) return undefined;
  const text = outputText(output);
  if (startsWithError(text)) return undefined;
  // The rest of the line: a folder name may hold spaces.
  const base = /Base directory for this skill:[ \t]*([^\r\n]+)/.exec(text)?.[1]?.trim();
  return { name, kind: "skill_tool", path: base || null };
}

function geminiSkillUse(
  toolName: string,
  title: string,
  output: unknown,
): DetectedSkillUse | undefined {
  const text = outputText(output);
  if (startsWithError(text)) return undefined;
  const activated = /Skill \*\*([^*\n]+?)\*\* activated/.exec(text)?.[1]?.trim();
  const quoted =
    /^\s*"([^"\n]+)"\s*:/.exec(toolName)?.[1] ?? /^\s*"([^"\n]+)"\s*:/.exec(title)?.[1];
  const name = activated ?? asTrimmedString(quoted);
  if (!name) return undefined;
  const folder = /Resources loaded from `([^`\n]+)`/.exec(text)?.[1]?.trim();
  return { name, kind: "activate_skill", path: folder || null };
}

function museSkillUse(inputName: string, output: unknown): DetectedSkillUse | undefined {
  const text = outputText(output);
  const tag = /<read-skill-result\b([^>]*)>/.exec(text);
  if (!tag) return undefined;
  const attributes = tag[1] ?? "";
  const attribute = (key: string): string | undefined =>
    asTrimmedString(
      new RegExp(`\\b${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`)
        .exec(attributes)
        ?.slice(1)
        .find((part) => part !== undefined),
    );
  if (attribute("status")?.toLowerCase() !== "ok") return undefined;
  const name = attribute("name") ?? asTrimmedString(inputName);
  if (!name) return undefined;
  const path = attribute("path") ?? asTrimmedString(/^\s*path:\s*(.+?)\s*$/m.exec(text)?.[1]);
  return { name, kind: "read_skill", path: path ?? null };
}

const USING_SKILL = /^Using skill:\s*(.+?)\s*$/i;
const GENERIC_ACP_TOOL_NAMES = new Set(["", "tool", "skill", "use_skill", "load_skill"]);

function acpSkillUse(
  toolName: string,
  title: string,
  input: Record<string, unknown> | undefined,
  output: unknown,
): DetectedSkillUse | undefined | "none" {
  const announced = USING_SKILL.exec(toolName)?.[1] ?? USING_SKILL.exec(title)?.[1];
  const skillInput = asTrimmedString(input?.skill);
  const generic = !isNamespacedTool(toolName) && GENERIC_ACP_TOOL_NAMES.has(toolName.toLowerCase());
  if (!announced && !(skillInput && generic)) return "none";
  const name = skillInput ?? asTrimmedString(announced);
  if (!name) return undefined;
  const text = outputText(output);
  if (startsWithError(text) || /Skill not found/i.test(text)) return undefined;
  return { name, kind: "acp_skill", path: null };
}

const READ_TOOL_NAMES = new Set([
  "read",
  "read_file",
  "readfile",
  "read file",
  "read_text_file",
  "view",
  "view_file",
]);

function isReadTool(toolName: string): boolean {
  if (isNamespacedTool(toolName)) return false;
  const lower = toolName.toLowerCase();
  return READ_TOOL_NAMES.has(lower) || /^read[\s(:]/.test(lower);
}

const READ_PATH_KEYS = ["path", "file_path", "absolute_path", "filePath"];

function readPath(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined;
  for (const key of READ_PATH_KEYS) {
    const path = asTrimmedString(input[key]);
    if (path) return path;
  }
  return undefined;
}

/** Whether a path names a `SKILL.md`, after `/` or a Windows backslash. */
function isSkillFilePath(path: string): boolean {
  return path.endsWith("/SKILL.md") || path.endsWith("\\SKILL.md");
}

/** The folder name holding a `SKILL.md`, or undefined when the path is not one. */
function skillFolderName(path: string): string | undefined {
  if (!isSkillFilePath(path)) return undefined;
  const parts = path.split(/[\\/]/);
  const folder = parts[parts.length - 2]?.trim();
  return folder && folder !== "." && folder !== ".." && folder !== "~" ? folder : undefined;
}

function fileReadUse(path: string | undefined): DetectedSkillUse | undefined {
  if (!path) return undefined;
  const name = skillFolderName(path);
  return name ? { name, kind: "skill_file_read", path } : undefined;
}

function detectCommandSkillUse(item: SkillUseItem): DetectedSkillUse | undefined {
  const command = asTrimmedString(item.command) ?? asTrimmedString(item.input);
  const segments = command ? shellSegments(unwrapShell(command)) : [];
  const use = commandActionsRead(item.commandActions) ?? shellRead(segments);
  if (!use) return undefined;
  // A shell read keeps status `completed` when the file was missing. A nonzero
  // exit counts against a one-step command only: in a chain, another step may
  // have failed. The file's own text never counts, so a skill that mentions
  // errors is still read.
  if (typeof item.exitCode === "number" && item.exitCode !== 0 && segments.length <= 1) {
    return undefined;
  }
  // A read that printed nothing did not read a skill: a chained test that
  // failed first, or a silenced `cat` of a missing file.
  if (item.output !== undefined && item.output !== null) {
    const text = outputText(item.output);
    if (text.trim().length === 0 || missingFileOutput(text)) return undefined;
  }
  return use;
}

function commandActionsRead(actions: unknown): DetectedSkillUse | undefined {
  if (!Array.isArray(actions)) return undefined;
  for (const action of actions) {
    const record = asRecord(action);
    if (record?.type !== "read") continue;
    const use = fileReadUse(asTrimmedString(record.path));
    if (use) return use;
  }
  return undefined;
}

function shellRead(segments: ReadonlyArray<string>): DetectedSkillUse | undefined {
  for (const segment of segments) {
    const use = fileReadUse(skillReadInSegment(segment));
    if (use) return use;
  }
  return undefined;
}

/** `cat: .../SKILL.md: No such file or directory` and the like. */
function missingFileOutput(text: string): boolean {
  return /SKILL\.md['"`]?:\s*(?:No such file or directory|Permission denied|Is a directory)/i.test(
    text,
  );
}

/** `/bin/zsh -lc '...'` and `bash -c "..."` run their inner script. */
function unwrapShell(command: string): string {
  const match =
    /^\s*(?:\/(?:usr\/)?bin\/)?(?:env\s+)?(?:ba|z|da|k)?sh\s+(?:-[a-zA-Z]+\s+)*(['"])([\s\S]*)\1\s*$/.exec(
      command,
    );
  if (!match) return command;
  const inner = match[2] ?? "";
  return match[1] === "'" ? inner.replaceAll(`'"'"'`, "'") : inner.replaceAll('\\"', '"');
}

function shellSegments(script: string): string[] {
  return script
    .split(/\n|;|&&|\|\|/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

/** Split on whitespace, keeping quoted words whole and dropping the quotes. */
function shellWords(segment: string): string[] {
  const words: string[] = [];
  for (const match of segment.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"|(\S+)/g)) {
    words.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return words;
}

const SHELL_READERS = new Set(["cat", "head", "tail", "less", "more", "bat", "nl", "sed"]);
const PIPE_READERS = new Set(["head", "tail", "nl", "less", "more", "cat", "sed"]);

function isPlainSed(words: ReadonlyArray<string>): boolean {
  return (
    words.includes("-n") &&
    !words.some((word) => word === "-i" || word.startsWith("-i") || word === "--in-place")
  );
}

/** The `SKILL.md` a plain shell read prints, or undefined. Writes and redirects never count. */
function skillReadInSegment(segment: string): string | undefined {
  // Discarding errors is still a read; any other redirect writes a file.
  const cleaned = segment.replace(/\d?>&\d/g, " ").replace(/2>>?\s*\/dev\/null/g, " ");
  if (/[<>]/.test(cleaned)) return undefined;
  const stages = cleaned.split("|").map((stage) => shellWords(stage.trim()));
  const [first, ...rest] = stages;
  if (!first || first.length === 0) return undefined;
  for (const stage of rest) {
    const command = stage[0];
    if (!command || !PIPE_READERS.has(command)) return undefined;
    if (command === "sed" && !isPlainSed(stage)) return undefined;
  }
  const command = first[0]!;
  if (!SHELL_READERS.has(command)) return undefined;
  if (command === "sed" && !isPlainSed(first)) return undefined;
  return first.slice(1).find((word) => !word.startsWith("-") && isSkillFilePath(word));
}
