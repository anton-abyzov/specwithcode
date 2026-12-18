/**
 * Plain requests that open a file of the project in front, with no model call: "open main.py",
 * "open the main.py file", "open app dot py in VS Code", "open the main file", "open the entry
 * file of this project". The words name a file or ask for the entry file; the desktop finds the
 * project of the code editor in front and checks only fixed paths inside it
 * (`apps/desktop/src/liveAgent/liveAgentFiles.ts`). Nothing here reads the disk.
 *
 * A file is opened in a code editor and never run. A name here is the person's words, untrusted:
 * it is one file name, never a path, and only a fixed list of extensions counts.
 */
import { IN_APP_OBJECTS, OPEN_MAX_NAME_WORDS, plainOpen } from "./openRequests.ts";
import { fileExtension, LIVE_AGENT_FILE_EXTENSIONS } from "./protocol.ts";

export type FileRequest =
  /**
   * One file by name. `sure` is false when the words could also be a site ("open docs.rs"):
   * the desktop then treats them as a file only with a code editor in front.
   */
  | {
      readonly kind: "named";
      readonly name: string;
      readonly app: string | null;
      readonly sure: boolean;
    }
  /** The project's entry file: "the main file", "the entry point of this project". */
  | { readonly kind: "entry"; readonly app: string | null; readonly sure: true };

/** Extensions that are also country sites (Paraguay, Serbia, Moldova): a site unless shown otherwise. */
const SITE_LIKE_EXTENSIONS: ReadonlySet<string> = new Set(["py", "rs", "md"]);

/**
 * Conventional entry files, relative to the project folder, in the order they are listed when
 * more than one is there. Only these paths are checked; nothing else in the project is read.
 */
export const ENTRY_FILES: readonly string[] = [
  "main.py",
  "app.py",
  "manage.py",
  "__main__.py",
  "src/main.ts",
  "src/main.tsx",
  "src/index.ts",
  "src/index.tsx",
  "main.ts",
  "index.ts",
  "src/main.js",
  "src/index.js",
  "main.js",
  "index.js",
  "server.ts",
  "server.js",
  "main.go",
  "src/main.rs",
  "Program.cs",
  "Main.java",
  "main.swift",
];

/** Entry names said alone that are always a file, never a site ("open main.py"). */
const ENTRY_NAMES: ReadonlySet<string> = new Set(
  ENTRY_FILES.map((path) => path.slice(path.lastIndexOf("/") + 1).toLowerCase()),
);

/** Files that hold entry hints. Each is read only up to `MANIFEST_MAX_BYTES`. */
export const MANIFEST_FILES = ["package.json", "pyproject.toml", "Cargo.toml"] as const;
export type ManifestName = (typeof MANIFEST_FILES)[number];
export const MANIFEST_MAX_BYTES = 64 * 1024;

/**
 * Names that mark a project folder when the editor's document is inside it. `.git` is checked
 * first: a repository's root is the project.
 */
export const PROJECT_MARKERS = [
  ".git",
  "package.json",
  "pyproject.toml",
  "setup.py",
  "Cargo.toml",
  "go.mod",
  "Package.swift",
] as const;

const FILE_EXTENSIONS: ReadonlySet<string> = new Set(LIVE_AGENT_FILE_EXTENSIONS);

const VERB = "(?:open up|open|show me|show|pull up|bring up|jump to|go to|switch to)";
const PROJECT = "(?:project|repo|repository|codebase|code base|workspace|app)";
const SCOPE = `(?:(?:of|in|for|from) (?:this|the|my|our) ${PROJECT})`;
const ENTRY = `(?:(?:main|entry|start|startup|starting) (?:source )?(?:file|script|module)|(?:main )?entry ?point|entry-point)`;
/** One spoken file name: "main.py", "main dot py", "vite.config.ts". */
const NAME = "([A-Za-z0-9_][A-Za-z0-9_-]*(?:(?:\\.| dot )[A-Za-z0-9_-]+)+)";
const APP = "(?:in|with|using) (?:(?:the|my|our) )?([\\p{L}\\p{N}][\\p{L}\\p{N} .'&+_-]{0,40})";

/**
 * Words that make the app slot more than an app: a scope ("this project"), a place in a browser
 * ("in a new tab", "in a new Chrome tab"), or a second step ("in Cursor and run it", "in Chrome
 * then search"), which is the planner's, as on `parseOpenRequest`.
 */
const NOT_AN_APP =
  /^(?:this|the|my|our)\b|\b(?:project|repo|repository|codebase|code base|workspace|file|folder|tab|window|and|then|or|but|after|before|to|for|from|about)\b/i;

/** The file name the words spell, or null when it is not one plain file name with a listed extension. */
function spokenFileName(raw: string): string | null {
  const name = raw.replace(/ dot /gi, ".").trim();
  if (name.length > 80 || /^www\./i.test(name) || !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name))
    return null;
  if (name.includes("..") || name.endsWith(".")) return null;
  const ext = fileExtension(name);
  return ext !== null && FILE_EXTENSIONS.has(ext) ? name : null;
}

function appSlot(raw: string | undefined): string | null | false {
  if (raw === undefined) return null;
  const app = raw.trim();
  if (!app || app.split(" ").length > OPEN_MAX_NAME_WORDS || NOT_AN_APP.test(app)) return false;
  return app;
}

/**
 * The file a plain request names, or the entry file it asks for, or null when it is not one.
 * Anything more ("open main.py and run it", "open main.py, then the tests") is not plain.
 */
export function parseFileRequest(text: string): FileRequest | null {
  const s = plainOpen(text);
  if (!s) return null;
  const go = new RegExp(`^${VERB} (.+)$`, "i").exec(s);
  if (!go) return null;
  let rest = go[1]!.trim();
  // "in VS Code", "with Cursor"; "in this project" is a scope, not an app.
  let app: string | null = null;
  const inApp = new RegExp(`^(.+?) ${APP}$`, "iu").exec(rest);
  if (inApp && !new RegExp(`^${SCOPE.slice(3, -1)}$`, "i").test(rest.slice(inApp[1]!.length + 1))) {
    const slot = appSlot(inApp[2]);
    if (slot === false) return null;
    app = slot;
    rest = inApp[1]!;
  }
  rest = rest.replace(new RegExp(` ${SCOPE}$`, "i"), "");
  // "this project's main file", "the project's entry point"
  rest = rest.replace(new RegExp(`^(?:the |this |my |our )?${PROJECT}'?s `, "i"), "");
  rest = rest.replace(/^(?:the|this|my|our) /i, "");
  if (new RegExp(`^${ENTRY}$`, "i").test(rest)) return { kind: "entry", app, sure: true };
  // "main.py", "the main.py file", "the file main.py", "the file called main.py"
  const named = new RegExp(`^(file (?:called |named )?)?${NAME}( file)?$`, "i").exec(rest);
  if (!named) return null;
  const name = spokenFileName(named[2]!);
  if (!name) return null;
  const saidFile = named[1] !== undefined || named[3] !== undefined;
  const ext = fileExtension(name)!;
  // "Open docs.rs in Vivaldi" stays unsure whatever the app: the desktop takes it as a file only
  // when that app is a code editor, or with no app named and a code editor in front.
  const sure = saidFile || !SITE_LIKE_EXTENSIONS.has(ext) || ENTRY_NAMES.has(name.toLowerCase());
  return { kind: "named", name, app, sure };
}

/** Web endings a written or spoken "name dot ending" stops at: "amazon dot com" is a site. */
const WEB_ENDINGS: ReadonlySet<string> = new Set([
  "com",
  "org",
  "net",
  "io",
  "dev",
  "ai",
  "co",
  "app",
  "gov",
  "edu",
  "uk",
  "us",
  "de",
]);

/** The words of a complete file name or entry phrase: "main.py", "main dot py file", "the main file". */
function completeFileWords(words: string): boolean {
  if (new RegExp(`^${ENTRY}$`, "i").test(words)) return true;
  const named = /^(?:file (?:(?:called|named) )?)?(.+?)(?: file)?$/.exec(words);
  return named !== null && spokenFileName(named[1]!) !== null;
}

/** The words of a file name or entry phrase not yet complete: "the main", "file called main", "vite dot config dot". */
function growingFileWords(words: string): boolean {
  if (words === "") return true;
  if (
    /^(?:main|entry|start|startup|starting)(?: (?:source|file|script|module|entry|point))*$/.test(
      words,
    )
  )
    return true;
  const said = /^(file(?: (?:called|named))?(?: |$))?(.*)$/.exec(words)!;
  const saidFile = said[1] !== undefined;
  const raw = said[2]!.replace(/ file$/, "");
  if (raw === "") return saidFile;
  const name = raw.replace(/ dot(?: |$)/g, ".");
  if (!/^[a-z0-9_][a-z0-9_-]*(?:\.[a-z0-9_-]*)*$/.test(name)) return false;
  const parts = name.split(".");
  // "file called main": a stem after the word "file" may still get its extension.
  if (parts.length === 1) return saidFile;
  if (parts.slice(1, -1).some((part) => part === "")) return false;
  const last = parts.at(-1)!;
  if (LIVE_AGENT_FILE_EXTENSIONS.some((listed) => listed.startsWith(last))) return true;
  // "vite dot config" may still become "vite dot config dot ts"; "amazon dot com" is a site.
  return !WEB_ENDINGS.has(last);
}

/** Places in a code editor people go to by voice, beside `IN_APP_OBJECTS`; never a file name. */
const IN_EDITOR_PLACES = /^(?:terminal|diff|definition|references|problems|output|explorer)$/i;

/**
 * Words that may still become a file request as more is said: "open the main", "show me main
 * dot", "open main.py in", "show me the file called main", "show me this project's". Speech waits
 * for the final words instead of planning on them, which only costs a planner head start, never
 * what runs. Anything more is not held: a second step ("open the file in Finder and delete it"),
 * an app or a scope after words that are no complete file name ("open the main in Safari", "go
 * to the start of this video", "open the entry for today").
 */
export function mayBeFileRequest(text: string): boolean {
  if (typeof text !== "string" || text.length > 300) return false;
  const go = new RegExp(
    `^(?:(?:please|can|could|would|will|you|hey|ok|okay)\\s+)*${VERB}(?:\\s+(.+))?$`,
    "i",
  ).exec(text.trim().replace(/[\s,.!?]+$/, ""));
  if (!go) return false;
  // "Please show me", "show me tsconfig", "show me the README": a verb alone, or one word after
  // it, may still get its file name or its extension. "Open Safari" is the open grammar's, and
  // a place in the app in front ("show me settings", "go to the inbox", "jump to definition")
  // is the planner's, planned on a pause as before.
  if (go[1] === undefined) return true;
  const word = /^(?:the\s+)?([a-z0-9_][a-z0-9_-]*)$/i.exec(go[1].trim());
  if (
    word &&
    !/^(?:(?:please|can|could|would|will|you|hey|ok|okay)\s+)*open\b/i.test(text.trim()) &&
    !IN_APP_OBJECTS.test(word[1]!) &&
    !IN_EDITOR_PLACES.test(word[1]!)
  )
    return true;
  const rest = go[1]
    .toLowerCase()
    .replace(/\s+/g, " ")
    // "this project's main file", "the project's", as it is said.
    .replace(
      new RegExp(
        `^(?:(?:the|this|my|our) )?${PROJECT}(?:['’]s(?: |$)|s (?=main|entry|start))`,
        "i",
      ),
      "",
    )
    .replace(/^(?:the|this|my|our) /, "");
  // "of this project" as it is said, after a complete file name or entry phrase.
  const scope = new RegExp(
    `^(.+) (?:of|in|for|from)(?: (?:this|the|my|our)(?: ${PROJECT}(?:'?s)?)?)?$`,
    "i",
  ).exec(rest);
  if (scope && completeFileWords(scope[1]!)) return true;
  // "in Cursor", "with Visual Studio", "in my code" as it is said, after a complete name: one
  // app, never a second step.
  const app = /^(.+?) (?:in|with|using)((?: [\p{L}\p{N}.'&+_-]+){0,5})$/u.exec(rest);
  if (
    app &&
    !/ (?:and|then|or|but|after|before|to|for|from|about|in|with|using)(?= |$)/.test(app[2]!) &&
    completeFileWords(app[1]!)
  )
    return true;
  return growingFileWords(rest);
}

// ---------------------------------------------------------------------------------------------
// Entry hints

/** A relative path a manifest names, cleaned, or null: no hidden part, no "..", a listed extension. */
function manifestPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 200) return null;
  const path = raw.trim().replace(/^\.\//, "");
  const parts = path.split("/");
  if (parts.length > 6 || parts.some((part) => !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part)))
    return null;
  if (parts.some((part) => part.includes(".."))) return null;
  // Build output is not where a person edits the entry.
  if (/^(?:dist|build|out|target|bin)$/i.test(parts[0]!) && parts.length > 1) return null;
  const ext = fileExtension(parts.at(-1)!);
  return ext !== null && FILE_EXTENSIONS.has(ext) ? path : null;
}

function packageHints(text: string): string[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) return [];
  const pkg = json as Record<string, unknown>;
  const hints: unknown[] = [pkg.main, pkg.module];
  if (typeof pkg.bin === "string") hints.push(pkg.bin);
  else if (typeof pkg.bin === "object" && pkg.bin !== null)
    hints.push(...Object.values(pkg.bin as Record<string, unknown>).slice(0, 4));
  const scripts = pkg.scripts;
  if (typeof scripts === "object" && scripts !== null) {
    const start = (scripts as Record<string, unknown>).start;
    // "node server.js", "tsx src/index.ts": the file the start script runs is named, not run.
    if (typeof start === "string") {
      const file = /^(?:node|tsx|ts-node|bun|deno run)\s+(?:--?[\w-]+\s+)*([^\s&|;]+)/.exec(start);
      if (file) hints.push(file[1]);
    }
  }
  return hints.map(manifestPath).filter((path): path is string => path !== null);
}

/** The `[section]` of a TOML text, as its key = "value" lines; a bounded reader, not a parser. */
function tomlSections(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  let current = "";
  for (const raw of text.split(/\r?\n/).slice(0, 2_000)) {
    const line = raw.trim();
    const header = /^\[\[?([A-Za-z0-9_.-]+)\]\]?$/.exec(line);
    if (header) {
      current = header[1]!;
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (line && !line.startsWith("#")) sections.get(current)?.push(line);
  }
  return sections;
}

const tomlString = (line: string, key: string): string | null => {
  const match = new RegExp(`^${key}\\s*=\\s*["']([^"']{1,200})["']`).exec(line);
  return match ? match[1]! : null;
};

function pyprojectHints(text: string): string[] {
  const sections = tomlSections(text);
  const scripts = [
    ...(sections.get("project.scripts") ?? []),
    ...(sections.get("tool.poetry.scripts") ?? []),
  ];
  const hints: string[] = [];
  for (const line of scripts.slice(0, 4)) {
    const target = /^[A-Za-z0-9_.-]+\s*=\s*["']([A-Za-z0-9_.]+)(?::[A-Za-z0-9_.]+)?["']/.exec(line);
    if (!target) continue;
    const module = target[1]!.split(".");
    if (module.some((part) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(part))) continue;
    const base = module.join("/");
    hints.push(`${base}.py`, `src/${base}.py`, `${base}/__main__.py`, `src/${base}/__main__.py`);
  }
  return hints.map(manifestPath).filter((path): path is string => path !== null);
}

function cargoHints(text: string): string[] {
  const bins = tomlSections(text).get("bin") ?? [];
  return bins
    .map((line) => tomlString(line, "path"))
    .map(manifestPath)
    .filter((path): path is string => path !== null)
    .slice(0, 4);
}

/** Every relative path the manifests name as an entry, best first, without repeats. */
export function manifestHints(manifests: Partial<Record<ManifestName, string>>): string[] {
  const hints = [
    ...(manifests["package.json"] ? packageHints(manifests["package.json"]) : []),
    ...(manifests["pyproject.toml"] ? pyprojectHints(manifests["pyproject.toml"]) : []),
    ...(manifests["Cargo.toml"] ? cargoHints(manifests["Cargo.toml"]) : []),
  ];
  return [...new Set(hints)];
}

export type FilePick =
  | { readonly kind: "one"; readonly path: string }
  | { readonly kind: "tie"; readonly paths: readonly string[] }
  | { readonly kind: "none" };

const pick = (paths: readonly string[]): FilePick =>
  paths.length === 0
    ? { kind: "none" }
    : paths.length === 1
      ? { kind: "one", path: paths[0]! }
      : { kind: "tie", paths };

/**
 * The entry file of a project, from what is there: a manifest's hint first, then the
 * conventional names. More than one at the same rank is a tie the person settles.
 * `exists` answers for the relative paths `entryPaths` listed, and only for those.
 */
export function pickEntry(hints: readonly string[], exists: (path: string) => boolean): FilePick {
  const named = hints.filter(exists);
  if (named.length > 0) return pick(named);
  return pick(ENTRY_FILES.filter(exists));
}

/** The relative paths worth checking for a named file: the folder itself and `src`. */
export function namedPaths(name: string): string[] {
  const lower = name.toLowerCase();
  // "program.cs" as speech writes it is the conventional "Program.cs".
  const conventional =
    ENTRY_FILES.map((path) => path.slice(path.lastIndexOf("/") + 1)).find(
      (base) => base.toLowerCase() === lower,
    ) ?? name;
  return [conventional, `src/${conventional}`];
}

/** Every relative path the desktop may check for this request, in order, without repeats. */
export function entryPaths(hints: readonly string[]): string[] {
  return [...new Set([...hints, ...ENTRY_FILES])];
}

// ---------------------------------------------------------------------------------------------
// The project in front

/**
 * The parts of an editor's window title that may name its project folder, in order. Editors
 * join the file and the folder with a dash or a bar ("main.py — billing", "billing – main.py");
 * a part is only a candidate until it matches exactly one of Persi's projects.
 */
export function titleParts(title: string): string[] {
  const clean = title
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    // A dot or a circle marks unsaved changes; brackets hold a host or a branch.
    .replace(/^[●•◦*]\s*/u, "")
    .replace(/\[[^\]]{0,80}\]/g, " ")
    .trim();
  if (!clean || clean.length > 200) return [];
  return [
    ...new Set(
      clean
        .split(/\s+[—–|·•-]\s+/u)
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && part.length <= 80),
    ),
  ].slice(0, 8);
}

/** "a and b", "a, b and c"; with "or": "a or b". */
export function spokenList(names: readonly string[], join: "and" | "or" = "and"): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} ${join} ${names.at(-1)}`;
}

/** The base name of a relative path: what a person hears and says back. */
export const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * The relative paths of a tie as the person hears them: base names when those differ, else the
 * whole relative path ("main.py and src/main.py").
 */
export function choiceNames(paths: readonly string[]): string[] {
  const bases = paths.map(baseName);
  return new Set(bases.map((base) => base.toLowerCase())).size === bases.length
    ? bases
    : [...paths];
}

/**
 * The entry a follow-up names among the choices of a tie: "app.py", "app dot py", "the app
 * one", "app". Ordinals are read by the caller. Null when it names none or more than one.
 */
export function answerFile(text: string, paths: readonly string[]): string | null {
  if (typeof text !== "string" || text.length > 200) return null;
  const said = (plainOpen(text) ?? text)
    .replace(new RegExp(`^${VERB} `, "i"), "")
    .replace(/^(?:the|this|my) /i, "")
    .replace(/(?: one| file)$/i, "")
    .replace(/ dot /gi, ".")
    .trim()
    .toLowerCase();
  if (!said) return null;
  // "main.py" when main.py and src/main.py tie: the whole relative path said is that one file.
  const exact = paths.filter((path) => path.toLowerCase() === said);
  if (exact.length === 1) return exact[0]!;
  const stem = (name: string) => name.replace(/\.[^.]+$/, "");
  const found = paths.filter((path) => {
    const lower = path.toLowerCase();
    const base = baseName(lower);
    return said === lower || said === base || said === stem(base) || said === stem(lower);
  });
  return found.length === 1 ? found[0]! : null;
}
