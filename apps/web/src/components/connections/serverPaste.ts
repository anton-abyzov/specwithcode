/**
 * Reads what a server's setup page gives a person: a web address, a command
 * line, or a JSON or TOML settings block. Pure: nothing is written and nothing
 * leaves the page. What it cannot turn into a server every ticked tool can run
 * is refused with the reason, naming the flag or key.
 */
import type { NativeServerInput } from "@specweave-studio/contracts";

/** An English phrase and the values it takes, for `tx`. */
export interface Phrase {
  readonly text: string;
  readonly values?: Readonly<Record<string, string>>;
}

export interface PastedServer {
  /** A suggested name, or "" when the text gives none. */
  readonly name: string;
  readonly kind: "http" | "stdio";
  readonly server: NativeServerInput;
}

export type PasteResult =
  | { readonly ok: true; readonly server: PastedServer }
  | { readonly ok: false; readonly reason: Phrase };

type ObjectValue = Record<string, unknown>;
/**
 * A table with no prototype. Pasted text names its own keys, so a key such as
 * `__proto__` must land in the table and never on `Object.prototype`.
 */
const blank = <T = unknown>(): Record<string, T> => Object.create(null) as Record<string, T>;
/** Keys that reach an object's prototype; no server, table or setting is called this. */
const UNSAFE_KEY = /^(__proto__|constructor|prototype)$/;
/** A value that only names a shell variable (`$TOKEN`, `Bearer ${TOKEN}`): nothing a file can hold. */
const VARIABLE_ONLY = /^(Bearer\s+)?\$(\{\w+\}|\w+)$/i;
/** Variables are left empty, so the summary asks for the real value. */
const withoutVariables = (record: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      key,
      VARIABLE_ONLY.test(value.trim()) ? "" : value,
    ]),
  );
const isObject = (v: unknown): v is ObjectValue =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

const refuse = (text: string, values?: Record<string, string>): PasteResult => ({
  ok: false,
  reason: values ? { text, values } : { text },
});
const UNREADABLE = "This is not a web address, a command or a settings block.";
const SSE =
  "This is an SSE server. SpecWithCode adds web addresses that use streamable HTTP; ask the vendor for that address.";
const MAX_TEXT = 20_000;

/** A name the files accept; the reserved names are refused in any letter case, since names are lowercased. */
export const SERVER_NAME = /^(?!(?:constructor|prototype)$)[A-Za-z][A-Za-z0-9_-]{0,63}$/i;

/** A name the configuration files accept, made from any text, or "". */
export function serverNameFrom(text: string): string {
  const cleaned = text
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^[^A-Za-z]+/, "")
    .replace(/-+$/, "")
    .slice(0, 64);
  return SERVER_NAME.test(cleaned) ? cleaned.toLowerCase() : "";
}

function nameFromUrl(url: string): string {
  try {
    const host = new URL(url).hostname;
    if (/^[\d.]+$/.test(host) || host.includes(":")) return "";
    const labels = host.split(".").filter(Boolean);
    return serverNameFrom(labels.length > 1 ? labels.at(-2)! : (labels[0] ?? ""));
  } catch {
    return "";
  }
}

/** The package or script a launcher runs, without scope, version and "mcp" decoration. */
function nameFromCommand(command: string, args: ReadonlyArray<string>): string {
  const subject =
    args.find((arg) => !arg.startsWith("-") && !/^(run|dlx|exec|x|tool)$/.test(arg)) ?? command;
  const base =
    subject
      .replace(/\\/g, "/")
      .split("/")
      .findLast((part) => part !== "") ?? subject;
  const bare = base
    .replace(/@[^@/]*$/, "")
    .replace(/\.(m?js|ts|py|exe)$/i, "")
    .replace(/^(mcp-server-|server-|mcp-)/i, "")
    .replace(/(-mcp-server|-mcp|-server)$/i, "");
  return serverNameFrom(bare);
}

export type ShellSplit =
  | { readonly words: string[] }
  /** A shell operator the line uses, such as `|`. */
  | { readonly feature: string }
  | { readonly problem: "substitution" | "quote" };

/** Characters a backslash escapes outside quotes; before anything else it is kept, as in `C:\tools`. */
const ESCAPED_BARE = /[\s"'\\|;&<>$`()*?#~]/;

/** Splits a command line the way a shell would, or names the shell feature it will not run. */
export function shellWords(text: string): ShellSplit {
  const words: string[] = [];
  let word: string | null = null;
  let quote: '"' | "'" | null = null;
  // A backslash at the end of a line joins it to the next, as a shell does.
  const line = text.replace(/\\\r?\n/g, "");
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quote === "'") {
      if (char === "'") quote = null;
      else word = (word ?? "") + char;
      continue;
    }
    if (char === "\\" && index + 1 < line.length) {
      const next = line[index + 1]!;
      // Inside double quotes a backslash only escapes ", \, $ and `; elsewhere it stays.
      const escapes = quote === '"' ? /["\\$`]/.test(next) : ESCAPED_BARE.test(next);
      if (escapes) index += 1;
      word = (word ?? "") + (escapes ? next : char);
      continue;
    }
    if (char === "`" || (char === "$" && line[index + 1] === "("))
      return { problem: "substitution" };
    if (quote === '"') {
      if (char === '"') quote = null;
      else word = (word ?? "") + char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      word ??= "";
      continue;
    }
    if (char === "|" || char === ";" || char === "&" || char === ">" || char === "<")
      return { feature: char };
    if (/\s/.test(char)) {
      if (word !== null) words.push(word);
      word = null;
      continue;
    }
    word = (word ?? "") + char;
  }
  if (quote !== null) return { problem: "quote" };
  if (word !== null) words.push(word);
  return { words };
}

const ENV_PAIR = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
const HEADER_PAIR = /^([A-Za-z0-9-]+):\s*(.*)$/s;
const isUrl = (text: string) => {
  if (!/^https?:\/\/[^\s]+$/i.test(text)) return false;
  try {
    // `https://:` matches the pattern and names no host.
    return new URL(text).hostname.length > 0;
  } catch {
    return false;
  }
};
/** A script given by a path with folders but no root, such as `scripts/server.js` or `C:scripts\\server.js`. */
const RELATIVE_FILE =
  /^(?!@)(?:[A-Za-z]:[\w .-]+(?:[\\/][\w .-]+)*|[\w.-]+(?:[\\/][\w.-]+)+)\.(?:m?js|cjs|ts|py|sh|rb|jar|exe)$/i;
/** Programs whose arguments name a script on this machine; `docker run image/app.py` names an image. */
const RUNS_A_FILE =
  /^(node|deno|bun|tsx|ts-node|python[\d.]*|py|uv|ruby|bash|sh|zsh|java)(\.exe)?$/i;
/** `$NAME` or `${NAME}` left in an argument: a shell would fill it in, a settings file cannot. */
const SHELL_VARIABLE = /\$(?:\{\w+\}|[A-Za-z_]\w*)/;
/** A bare program name resolves on PATH; an absolute path is the same file for every tool. */
const portableCommand = (command: string) =>
  command.length > 0 &&
  (command.startsWith("/") || /^[A-Za-z]:[\\/]/.test(command) || !/[\\/]/.test(command));

function httpServer(
  url: string,
  headers: Readonly<Record<string, string>>,
  name: string,
): PasteResult {
  if (!isUrl(url)) return refuse(UNREADABLE);
  if (Object.keys(headers).some((key) => UNSAFE_KEY.test(key))) return refuse(UNREADABLE);
  if (/\/sse\/?(\?.*)?$/i.test(url)) return refuse(SSE);
  return {
    ok: true,
    server: {
      name: name || nameFromUrl(url),
      kind: "http",
      server: {
        url,
        ...(Object.keys(headers).length ? { headers: withoutVariables(headers) } : {}),
      },
    },
  };
}

function stdioServer(
  command: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>>,
  name: string,
  /** From a command line: a `$NAME` there was the shell's to fill in. In a settings block it is text. */
  shell = false,
): PasteResult {
  if (Object.keys(env).some((key) => UNSAFE_KEY.test(key))) return refuse(UNREADABLE);
  // Another kind of address (ws://, wss://) is not a program at all.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(command)) return refuse(UNREADABLE);
  if (!portableCommand(command))
    return refuse(
      "The program path {command} is relative, so it would not be the same file for every tool. Use the full path.",
      { command },
    );
  // A relative file among the arguments is looked up from each tool's own folder.
  const runsFile = RUNS_A_FILE.test(command.replace(/^.*[\\/]/, ""));
  const relative = args.find(
    (arg) => /^(\.{1,2}[\\/]|~)/.test(arg) || (runsFile && RELATIVE_FILE.test(arg)),
  );
  if (relative !== undefined)
    return refuse(
      "The path {path} is relative, so each tool would look for it in a different folder. Use the full path.",
      { path: relative },
    );
  const variable = shell ? args.find((arg) => SHELL_VARIABLE.test(arg)) : undefined;
  if (variable !== undefined)
    return refuse(
      "The argument {argument} uses a shell variable, which a settings file cannot hold. Put the real value in its place.",
      { argument: variable },
    );
  return {
    ok: true,
    server: {
      name: name || nameFromCommand(command, args),
      kind: "stdio",
      server: {
        command,
        ...(args.length ? { args: [...args] } : {}),
        ...(Object.keys(env).length ? { env: withoutVariables(env) } : {}),
      },
    },
  };
}

const unknownFlag = (flag: string, cli: string) =>
  refuse(
    "SpecWithCode cannot carry the {cli} option {flag} over to other tools. Remove it, or use “Enter details by hand”.",
    { cli, flag },
  );

/** `claude mcp add [options] <name> <commandOrUrl> [args...]` */
function claudeAdd(words: ReadonlyArray<string>): PasteResult {
  const positional: string[] = [];
  const env = blank<string>();
  const headers = blank<string>();
  let transport: string | null = null;
  let index = 0;
  for (; index < words.length; index += 1) {
    const word = words[index]!;
    if (word === "--") {
      positional.push(...words.slice(index + 1));
      break;
    }
    // Options may follow the name and the address; a program's own flags come after `--`.
    if (!word.startsWith("-")) {
      positional.push(word);
      continue;
    }
    const [flag, inline] = word.startsWith("--") ? splitInline(word) : [word, undefined];
    const value = () => inline ?? words[(index += 1)];
    if (flag === "-t" || flag === "--transport") transport = value() ?? null;
    else if (flag === "-s" || flag === "--scope") {
      // Only the user's own list exists in every tool; a project or local scope would be lost.
      const scope = value();
      if (scope !== "user") return unknownFlag(`--scope ${scope ?? ""}`.trim(), "claude mcp add");
    } else if (flag === "-e" || flag === "--env") {
      // The option takes several values, so every KEY=value that follows belongs to it.
      const first = ENV_PAIR.exec(value() ?? "");
      if (!first) return refuse(UNREADABLE);
      env[first[1]!] = first[2]!;
      for (let next = ENV_PAIR.exec(words[index + 1] ?? ""); next;) {
        env[next[1]!] = next[2]!;
        index += 1;
        next = ENV_PAIR.exec(words[index + 1] ?? "");
      }
    } else if (flag === "-H" || flag === "--header") {
      const pair = HEADER_PAIR.exec(value() ?? "");
      if (!pair) return refuse(UNREADABLE);
      headers[pair[1]!] = pair[2]!;
    } else return unknownFlag(flag!, "claude mcp add");
  }
  const [name, target, ...args] = positional;
  if (name === undefined || target === undefined) return refuse(UNREADABLE);
  if (transport === "sse") return refuse(SSE);
  if (transport !== null && transport !== "http" && transport !== "stdio")
    return refuse(UNREADABLE);
  if (transport === "http" || (transport === null && isUrl(target)))
    return httpServer(target, headers, serverNameFrom(name));
  return stdioServer(target, args, env, serverNameFrom(name), true);
}

const splitInline = (word: string): [string, string | undefined] => {
  const at = word.indexOf("=");
  return at > 0 ? [word.slice(0, at), word.slice(at + 1)] : [word, undefined];
};

/** `codex mcp add <name> (--url <URL> | -- <command>...)` */
function codexAdd(words: ReadonlyArray<string>): PasteResult {
  const env = blank<string>();
  let name: string | undefined;
  let url: string | undefined;
  let command: ReadonlyArray<string> = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]!;
    if (word === "--") {
      command = words.slice(index + 1);
      break;
    }
    if (!word.startsWith("-")) {
      if (name !== undefined) return refuse(UNREADABLE);
      name = word;
      continue;
    }
    const [flag, inline] = splitInline(word);
    const value = inline ?? words[(index += 1)];
    if (flag === "--url") url = value;
    else if (flag === "--env") {
      const pair = ENV_PAIR.exec(value ?? "");
      if (!pair) return refuse(UNREADABLE);
      env[pair[1]!] = pair[2]!;
    } else return unknownFlag(flag!, "codex mcp add");
  }
  if (name === undefined) return refuse(UNREADABLE);
  if (url !== undefined) return httpServer(url, {}, serverNameFrom(name));
  const [program, ...args] = command;
  if (program === undefined) return refuse(UNREADABLE);
  return stdioServer(program, args, env, serverNameFrom(name), true);
}

/** Programs that start an MCP server from a package, a script or an image. */
const LAUNCHERS =
  /^(npx|pnpx|bunx|uvx|uv|pipx|pnpm|yarn|npm|bun|deno|node|python3?|docker|podman|dotnet|java|go|cargo)$/;

function commandLine(text: string): PasteResult {
  const split = shellWords(text);
  if ("problem" in split)
    return refuse(
      split.problem === "quote"
        ? "This command has a quote that is never closed. Paste the whole command."
        : "This command runs another command inside it, which a settings file cannot hold. Paste the plain command that starts the server.",
    );
  if ("feature" in split)
    return refuse(
      "This command uses {feature}, which a settings file cannot hold. Paste the plain command that starts the server.",
      { feature: split.feature },
    );
  const words = split.words;
  if (words[1] === "mcp" && (words[0] === "claude" || words[0] === "codex")) {
    if (words[2] !== "add")
      return refuse("SpecWithCode reads “{cli} mcp add …” lines. This one is “{cli} mcp {verb}”.", {
        cli: words[0],
        verb: words[2] ?? "",
      });
    return words[0] === "claude" ? claudeAdd(words.slice(3)) : codexAdd(words.slice(3));
  }
  const env = blank<string>();
  let start = 0;
  for (; start < words.length; start += 1) {
    const pair = ENV_PAIR.exec(words[start]!);
    if (!pair) break;
    env[pair[1]!] = pair[2]!;
  }
  const [program, ...args] = words.slice(start);
  if (program === undefined) return refuse(UNREADABLE);
  const known =
    LAUNCHERS.test(program) || program.startsWith("/") || /mcp/i.test(words.slice(start).join(" "));
  if (!known) return refuse(UNREADABLE);
  return stdioServer(program, args, env, "", true);
}

const LAUNCH_KEYS = new Set([
  "command",
  "args",
  "env",
  "environment",
  "url",
  "httpUrl",
  "serverUrl",
  "headers",
  "http_headers",
  "type",
  "transport",
]);
const looksLikeEntry = (v: unknown): boolean =>
  isObject(v) &&
  (typeof v.command === "string" ||
    isStrings(v.command) ||
    typeof v.url === "string" ||
    typeof v.httpUrl === "string" ||
    typeof v.serverUrl === "string");
const stringRecord = (v: unknown): Record<string, string> | null => {
  if (v === undefined) return {};
  if (!isObject(v)) return null;
  const record = blank<string>();
  for (const [key, value] of Object.entries(v)) {
    if (UNSAFE_KEY.test(key)) return null;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean")
      return null;
    record[key] = String(value);
  }
  return record;
};

/** One server entry in any tool's format. */
function entryServer(name: string, entry: ObjectValue): PasteResult {
  for (const key of Object.keys(entry)) {
    if (LAUNCH_KEYS.has(key)) continue;
    // An entry that only says it is on carries nothing a tool would lose.
    if ((key === "enabled" && entry[key] === true) || (key === "disabled" && entry[key] === false))
      continue;
    if (key === "enabled" || key === "disabled")
      return refuse("This block turns the server off. Remove “{key}” to add it.", { key });
    return refuse(
      "The setting “{key}” only works in the tool this block was written for, so SpecWithCode cannot add it to the others. Remove it, or use “Enter details by hand”.",
      { key },
    );
  }
  const type = entry.type ?? entry.transport;
  if (type === "sse") return refuse(SSE);
  if (
    type !== undefined &&
    !["stdio", "local", "http", "streamable-http", "streamable_http", "remote"].includes(
      String(type),
    )
  )
    return refuse(UNREADABLE);
  const url = entry.url ?? entry.httpUrl ?? entry.serverUrl;
  const command = entry.command;
  if ((url === undefined) === (command === undefined)) return refuse(UNREADABLE);
  // A block that names one kind and describes the other is not guessed at.
  const named =
    type === undefined ? null : ["stdio", "local"].includes(String(type)) ? "stdio" : "http";
  if (named !== null && named !== (url !== undefined ? "http" : "stdio")) return refuse(UNREADABLE);
  if (url !== undefined) {
    const headers = stringRecord(entry.headers ?? entry.http_headers);
    if (typeof url !== "string" || headers === null) return refuse(UNREADABLE);
    return httpServer(url, headers, name);
  }
  const env = stringRecord(entry.env ?? entry.environment);
  const argv = isStrings(command)
    ? command
    : typeof command === "string"
      ? [command, ...(isStrings(entry.args) ? entry.args : [])]
      : null;
  if (env === null || argv === null || argv.length === 0) return refuse(UNREADABLE);
  if (entry.args !== undefined && !isStrings(entry.args)) return refuse(UNREADABLE);
  return stdioServer(argv[0]!, argv.slice(1), env, name);
}

/** The single server of a settings block, whatever key the tool keeps its servers under. */
function blockServer(data: unknown): PasteResult {
  if (!isObject(data)) return refuse(UNREADABLE);
  if (looksLikeEntry(data)) return entryServer("", data);
  const table = [data.mcpServers, data.mcp_servers, data.servers, data.mcp, data].find(
    (candidate) =>
      isObject(candidate) &&
      Object.keys(candidate).length > 0 &&
      Object.values(candidate).every(looksLikeEntry),
  );
  if (!isObject(table)) return refuse(UNREADABLE);
  const names = Object.keys(table);
  if (names.some((name) => UNSAFE_KEY.test(name))) return refuse(UNREADABLE);
  if (names.length !== 1)
    return refuse("This block has {count} servers. Paste one at a time.", {
      count: String(names.length),
    });
  return entryServer(serverNameFrom(names[0]!), table[names[0]!] as ObjectValue);
}

function jsonBlock(text: string): PasteResult {
  const source = text.trim().replace(/,\s*$/, "");
  for (const candidate of [source, `{${source}}`]) {
    try {
      return blockServer(JSON.parse(candidate));
    } catch {
      // Try the next reading: a fragment such as `"name": { … }` has no outer braces.
    }
  }
  return refuse(UNREADABLE);
}

/** A TOML value of the kinds a server table uses: strings, arrays of strings, inline tables. */
function tomlValue(text: string): unknown {
  const source = text.trim();
  if (source === "true") return true;
  if (source === "false") return false;
  if (/^[+-]?\d+(\.\d+)?$/.test(source)) return Number(source);
  if (source.startsWith("'") && source.endsWith("'") && source.length >= 2)
    return source.slice(1, -1);
  if (source.startsWith('"')) return JSON.parse(source) as unknown;
  if (source.startsWith("[")) {
    const items = splitTop(source.slice(1, source.lastIndexOf("]")));
    return items.map(tomlValue);
  }
  if (source.startsWith("{")) {
    const record = blank();
    for (const item of splitTop(source.slice(1, source.lastIndexOf("}")))) {
      const pair = /^\s*("[^"]+"|'[^']+'|[A-Za-z0-9_-]+)\s*=\s*(.*)$/s.exec(item);
      if (!pair) throw new Error("pair");
      const key = pair[1]!.replace(/^["']|["']$/g, "");
      if (UNSAFE_KEY.test(key)) throw new Error("key");
      record[key] = tomlValue(pair[2]!);
    }
    return record;
  }
  throw new Error("value");
}

/** Splits on commas that are outside quotes, brackets and braces. */
function splitTop(text: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote !== null) {
      current += char;
      if (char === "\\" && quote === '"') current += text[(index += 1)] ?? "";
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    if (char === "[" || char === "{") depth += 1;
    if (char === "]" || char === "}") depth -= 1;
    if (char === "," && depth === 0) {
      items.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim() !== "") items.push(current);
  return items;
}

/** Brackets and braces still open at the end of a line, quotes and comments aside. */
function openDepth(text: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote !== null) {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "#") break;
    else if (char === "[" || char === "{") depth += 1;
    else if (char === "]" || char === "}") depth -= 1;
  }
  return depth;
}

const stripComment = (line: string) => {
  let quote: string | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quote !== null) {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "#") return line.slice(0, index);
  }
  return line;
};

function tomlBlock(text: string): PasteResult {
  const servers = blank<ObjectValue>();
  let target: ObjectValue | null = null;
  const lines = text.split(/\r?\n/);
  try {
    for (let index = 0; index < lines.length; index += 1) {
      let line = stripComment(lines[index]!).trim();
      if (line === "") continue;
      const header =
        /^\[\s*mcp_servers\s*\.\s*("[^"]+"|'[^']+'|[A-Za-z0-9_-]+)\s*(?:\.\s*([A-Za-z0-9_-]+)\s*)?\]$/.exec(
          line,
        );
      if (header) {
        const name = header[1]!.replace(/^["']|["']$/g, "");
        if (UNSAFE_KEY.test(name) || UNSAFE_KEY.test(header[2] ?? "")) return refuse(UNREADABLE);
        const server = Object.hasOwn(servers, name) ? servers[name]! : (servers[name] = blank());
        if (header[2] === undefined) target = server;
        else {
          const existing = Object.hasOwn(server, header[2]) ? server[header[2]] : undefined;
          const table: ObjectValue = isObject(existing) ? existing : blank();
          server[header[2]] = table;
          target = table;
        }
        continue;
      }
      if (line.startsWith("[")) return refuse(UNREADABLE);
      if (target === null) return refuse(UNREADABLE);
      while (openDepth(line) > 0 && index + 1 < lines.length)
        line += ` ${stripComment(lines[(index += 1)]!).trim()}`;
      const pair = /^("[^"]+"|'[^']+'|[A-Za-z0-9_-]+)\s*=\s*(.*)$/s.exec(line);
      if (!pair) return refuse(UNREADABLE);
      const key = pair[1]!.replace(/^["']|["']$/g, "");
      if (UNSAFE_KEY.test(key)) return refuse(UNREADABLE);
      (target as ObjectValue)[key] = tomlValue(pair[2]!);
    }
  } catch {
    return refuse(UNREADABLE);
  }
  return blockServer({ mcp_servers: servers });
}

/** What a pasted text adds, or why it cannot be added. */
export function parseServerPaste(input: string): PasteResult {
  const text = input.trim();
  if (text === "" || text.length > MAX_TEXT) return refuse(UNREADABLE);
  if (isUrl(text)) return httpServer(text, {}, "");
  if (text.startsWith("{") || /^"[^"]+"\s*:/.test(text)) return jsonBlock(text);
  if (/^\s*\[\s*mcp_servers\s*\./m.test(text)) return tomlBlock(text);
  if (text.startsWith("[")) return refuse(UNREADABLE);
  return commandLine(text);
}
