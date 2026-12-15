import { isWindowsAbsolutePath } from "./path.ts";

const SLASH_PREFIXED_WINDOWS_DRIVE_PATTERN = /^\/[A-Za-z]:[\\/]/;
const RELATIVE_PATH_PREFIX_PATTERN = /^(~\/|\.{1,2}\/)/;
const RELATIVE_FILE_PATH_PATTERN =
  /^(?:[A-Za-z0-9._-]+(?: +[A-Za-z0-9._-]+)*\/)+[A-Za-z0-9._-]+(?: +[A-Za-z0-9._-]+)*(?::\d+){0,2}$/;
const RELATIVE_FILE_NAME_PATTERN =
  /^[A-Za-z0-9._-]+(?: +[A-Za-z0-9._-]+)*\.[A-Za-z0-9_-]+(?::\d+){0,2}$/;
const EXTERNAL_SCHEME_PATTERN = /^([A-Za-z][A-Za-z0-9+.-]*):(.*)$/;
const POSITION_SUFFIX_PATTERN = /:\d+(?::\d+)?$/;
const POSITION_SUFFIX_CAPTURE_PATTERN = /:(\d+)(?::(\d+))?$/;
const POSITION_HASH_PATTERN = /^#L(\d+)(?:C(\d+))?$/i;
const POSITION_ONLY_PATTERN = /^\d+(?::\d+)?$/;
const INLINE_CODE_DISQUALIFIER_PATTERN = /[\s`]/;
const PATH_SEPARATOR_PATTERN = /[\\/]/;
const FILE_EXTENSION_PATTERN = /\.[A-Za-z0-9_-]+$/;
// A final dot between digits marks a version or model id (`glm-5.3`,
// `Qwen2.5-Coder`), not an extension. `ls.1` and `libfoo.so.1` stay files.
const VERSION_SUFFIX_PATTERN = /\d\.\d[^.]*$/;
const NUMERIC_DOTTED_PATTERN = /^\d+(?:\.\d+)+$/;
// Standard OS and dev-container roots; deliberately excludes app-route-ish
// prefixes like /app/ or /chat/ so SPA routes never read as files.
const POSIX_FILE_ROOT_PREFIXES = [
  "/Users/",
  "/home/",
  "/tmp/",
  "/var/",
  "/etc/",
  "/opt/",
  "/mnt/",
  "/Volumes/",
  "/private/",
  "/root/",
  "/usr/",
  "/bin/",
  "/sbin/",
  "/lib/",
  "/lib64/",
  "/srv/",
  "/dev/",
  "/proc/",
  "/sys/",
  "/run/",
  "/boot/",
  "/media/",
  "/workspace/",
  "/workspaces/",
] as const;
// `Name:digits` also matches `error:1`, `port:3000`, and `TODO:12`.
const EXTENSIONLESS_FILE_NAMES = new Set([
  "Makefile",
  "makefile",
  "GNUmakefile",
  "Dockerfile",
  "Containerfile",
  "Justfile",
  "justfile",
  "Rakefile",
  "Gemfile",
  "Procfile",
  "Brewfile",
  "Caddyfile",
  "Vagrantfile",
  "Jenkinsfile",
  "Podfile",
  "Fastfile",
  "BUILD",
  "WORKSPACE",
  "LICENSE",
  "LICENCE",
  "COPYING",
  "NOTICE",
  "AUTHORS",
  "CONTRIBUTORS",
  "CHANGELOG",
  "README",
  "CODEOWNERS",
]);
const SINGLE_LABEL_HOSTNAMES = new Set(["localhost"]);
// These allowlists avoid classifying dotted directories such as `conf.d/`
// or filenames such as `Makefile.in:12` as hosts.
const GENERIC_HOSTNAME_TLDS = new Set([
  "com",
  "net",
  "org",
  "io",
  "dev",
  "app",
  "ai",
  "co",
  "edu",
  "gov",
  "mil",
  "info",
  "biz",
  "xyz",
  "me",
  "tv",
  "cc",
  "gg",
  "chat",
  "cloud",
  "site",
  "online",
  "tech",
  "store",
  "link",
]);
// Country codes also name file extensions. A :line suffix makes `.pl`
// and `.pt` files more likely than hostnames.
const COUNTRY_HOSTNAME_TLDS = new Set([
  "uk",
  "de",
  "fr",
  "nl",
  "se",
  "no",
  "fi",
  "dk",
  "pl",
  "ch",
  "at",
  "be",
  "es",
  "it",
  "pt",
  "eu",
  "us",
  "ca",
  "au",
  "nz",
  "jp",
  "kr",
  "cn",
  "br",
  "ru",
  "mx",
  "ie",
  "cz",
  "tr",
  "sg",
  "hk",
]);

export function looksLikeHostname(segment: string, hasPosition: boolean): boolean {
  if (segment.startsWith(".")) return false;
  const lowered = segment.toLowerCase();
  if (SINGLE_LABEL_HOSTNAMES.has(lowered)) return true;
  if (NUMERIC_DOTTED_PATTERN.test(segment)) return true;
  const labels = lowered.split(".");
  const lastLabel = labels.at(-1);
  if (labels.length < 2 || lastLabel === undefined) return false;
  if (GENERIC_HOSTNAME_TLDS.has(lastLabel)) return true;
  return !hasPosition && COUNTRY_HOSTNAME_TLDS.has(lastLabel);
}

/**
 * Picks path-shaped inline code for the client's markdown file-link resolver.
 * It does not resolve paths or turn plain prose and fenced code into links.
 */
export function inlineCodeFilePathCandidate(codeText: string): string | null {
  const trimmed = codeText.trim();
  if (trimmed.length === 0 || INLINE_CODE_DISQUALIFIER_PATTERN.test(trimmed)) return null;

  const candidate = isWindowsAbsolutePath(trimmed) ? trimmed : trimmed.replaceAll("\\", "/");
  const hasPosition = POSITION_SUFFIX_PATTERN.test(candidate);
  if (!hasPosition && !PATH_SEPARATOR_PATTERN.test(candidate)) return null;

  const hasExplicitPathShape =
    RELATIVE_PATH_PREFIX_PATTERN.test(candidate) ||
    candidate.startsWith("/") ||
    isWindowsAbsolutePath(candidate);
  if (!hasExplicitPathShape) {
    const withoutPosition = candidate.replace(POSITION_SUFFIX_PATTERN, "");
    const firstSegment = withoutPosition.split("/")[0] ?? withoutPosition;
    if (looksLikeHostname(firstSegment, hasPosition)) return null;
    const basename =
      withoutPosition
        .replace(/[/\\]+$/, "")
        .split(/[\\/]/)
        .at(-1) ?? "";
    if (VERSION_SUFFIX_PATTERN.test(basename)) return null;
    if (!hasPosition && !FILE_EXTENSION_PATTERN.test(basename)) return null;
  }
  return candidate;
}

export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function normalizeMarkdownLinkDestination(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith("<") && trimmed.endsWith(">") ? trimmed.slice(1, -1) : trimmed;
}

/** Browser URL parsers write `C:/foo` as `/C:/foo` for file URLs. */
export function stripSlashPrefixedWindowsDrive(path: string): string {
  return SLASH_PREFIXED_WINDOWS_DRIVE_PATTERN.test(path) ? path.slice(1) : path;
}

export function splitMarkdownLinkSearchAndHash(value: string): {
  readonly path: string;
  readonly hash: string;
} {
  const hashIndex = value.indexOf("#");
  const pathWithSearch = hashIndex >= 0 ? value.slice(0, hashIndex) : value;
  const hash = hashIndex >= 0 ? value.slice(hashIndex) : "";
  const queryIndex = pathWithSearch.indexOf("?");
  return {
    path: queryIndex >= 0 ? pathWithSearch.slice(0, queryIndex) : pathWithSearch,
    hash,
  };
}

/**
 * Turns a `file:` URL into a host path, still percent-encoded so callers that
 * decode every destination in one place do not decode file URLs twice. A
 * non-localhost authority becomes a UNC share.
 */
export function parseFileUrlHref(
  href: string,
): { readonly path: string; readonly hash: string } | null {
  try {
    const parsed = new URL(href);
    if (parsed.protocol.toLowerCase() !== "file:") return null;

    const uncHostname = parsed.hostname.toLowerCase() === "localhost" ? "" : parsed.hostname;
    const path = uncHostname
      ? `\\\\${uncHostname}${parsed.pathname.replaceAll("/", "\\")}`
      : parsed.pathname;
    if (path.length === 0) return null;
    return { path: stripSlashPrefixedWindowsDrive(path), hash: parsed.hash };
  } catch {
    return null;
  }
}

export interface FilePathPosition {
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
}

export function splitFilePathPosition(path: string, hash = ""): FilePathPosition {
  const suffixMatch = path.match(POSITION_SUFFIX_CAPTURE_PATTERN);
  const match = suffixMatch ?? hash.match(POSITION_HASH_PATTERN);
  if (!match?.[1]) return { path };

  const line = Number.parseInt(match[1], 10);
  const column = match[2] === undefined ? undefined : Number.parseInt(match[2], 10);
  return {
    path: suffixMatch ? path.slice(0, -suffixMatch[0].length) : path,
    ...(line > 0 ? { line } : {}),
    ...(column !== undefined && column > 0 ? { column } : {}),
  };
}

export function formatFilePathPosition(position: FilePathPosition): string {
  if (!position.line) return position.path;
  return `${position.path}:${position.line}${position.column ? `:${position.column}` : ""}`;
}

/** Keeps filename and destination-path labels compact without discarding prose. */
export function isMarkdownFileLinkLabel(label: string, href: string): boolean {
  const destination = parseMarkdownFileLink(href);
  if (!destination) return false;
  const normalize = (path: string) =>
    path.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
  const labelPosition = splitFilePathPosition(label.trim());
  if (
    (labelPosition.line !== undefined && labelPosition.line !== destination.line) ||
    (labelPosition.column !== undefined && labelPosition.column !== destination.column)
  ) {
    return false;
  }
  // A home-relative label (`~/notes/a.md`) names the same file as its absolute destination.
  let labelPath = normalize(labelPosition.path).replace(/^~\//, "");
  let destinationPath = normalize(destination.path);
  if (labelPath.length === 0) return true;
  if (isWindowsAbsolutePath(destination.path)) {
    labelPath = labelPath.toLowerCase();
    destinationPath = destinationPath.toLowerCase();
  }
  return destinationPath === labelPath || destinationPath.endsWith(`/${labelPath}`);
}

export function isRelativeFilePath(path: string): boolean {
  return (
    RELATIVE_PATH_PREFIX_PATTERN.test(path) ||
    (!path.startsWith("/") && !isWindowsAbsolutePath(path))
  );
}

function looksLikePosixFilesystemPath(path: string): boolean {
  if (!path.startsWith("/")) return false;
  if (POSIX_FILE_ROOT_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  if (POSITION_SUFFIX_PATTERN.test(path)) return true;
  const basename = path.slice(path.lastIndexOf("/") + 1);
  return EXTENSIONLESS_FILE_NAMES.has(basename) || FILE_EXTENSION_PATTERN.test(basename);
}

/**
 * Decides whether a decoded link destination is a file path rather than a route
 * or prose. Only a `:line` suffix the author wrote counts as evidence; a `#L`
 * anchor never turns `/chat/settings` into a file.
 */
function looksLikeFilePath(path: string, authoredPath: string): boolean {
  if (isWindowsAbsolutePath(path) || RELATIVE_PATH_PREFIX_PATTERN.test(path)) return true;
  if (path.startsWith("/")) return looksLikePosixFilesystemPath(authoredPath);
  if (EXTENSIONLESS_FILE_NAMES.has(path)) return true;
  return RELATIVE_FILE_PATH_PATTERN.test(authoredPath) || RELATIVE_FILE_NAME_PATTERN.test(path);
}

function hasExternalScheme(path: string): boolean {
  if (isWindowsAbsolutePath(path)) return false;
  const match = path.match(EXTERNAL_SCHEME_PATTERN);
  if (!match) return false;
  const rest = match[2] ?? "";
  if (rest.startsWith("//")) return true;
  return !POSITION_ONLY_PATTERN.test(rest);
}

export function parseMarkdownFileLink(href: string): FilePathPosition | null {
  const normalized = normalizeMarkdownLinkDestination(href);
  if (normalized.length === 0 || normalized.startsWith("#") || normalized.startsWith("//")) {
    return null;
  }

  const source =
    (normalized.toLowerCase().startsWith("file:") ? parseFileUrlHref(normalized) : null) ??
    splitMarkdownLinkSearchAndHash(normalized);
  // A percent-encoded drive colon (`/c%3A/`) only becomes strippable once decoded.
  const path = stripSlashPrefixedWindowsDrive(safeDecodeURIComponent(source.path.trim()));
  const hash = safeDecodeURIComponent(source.hash.trim());
  if (path.length === 0 || hasExternalScheme(path)) return null;

  const position = splitFilePathPosition(path, hash);
  return looksLikeFilePath(position.path, path) ? position : null;
}

export function fileBasename(path: string): string {
  // A trailing separator is a valid way to write a directory. Trim it before
  // taking the final segment so the label is never empty.
  const trimmed = path.replace(/[/\\]+$/, "");
  if (trimmed.length === 0) return path;
  const separatorIndex = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return separatorIndex >= 0 ? trimmed.slice(separatorIndex + 1) : trimmed;
}

export function workspaceRelativeFilePath(
  path: string,
  workspaceRoot: string | null | undefined,
): string | null {
  if (!workspaceRoot) return null;
  const normalizedPath = stripSlashPrefixedWindowsDrive(path.replaceAll("\\", "/"));
  const normalizedRoot = stripSlashPrefixedWindowsDrive(
    workspaceRoot.replaceAll("\\", "/"),
  ).replace(/\/+$/, "");
  const caseInsensitive = isWindowsAbsolutePath(stripSlashPrefixedWindowsDrive(workspaceRoot));
  const pathForCompare = caseInsensitive ? normalizedPath.toLowerCase() : normalizedPath;
  const rootForCompare = caseInsensitive ? normalizedRoot.toLowerCase() : normalizedRoot;
  if (pathForCompare.replace(/\/+$/, "") === rootForCompare) return ".";
  if (!pathForCompare.startsWith(`${rootForCompare}/`)) return null;
  return normalizedPath.slice(normalizedRoot.length + 1);
}

/** Wider than this, shorthand is a pattern, not a list of files a report names. */
const MAX_SHORTHAND_PATHS = 32;
const NUMERIC_RANGE_PATTERN = /^(-?\d+)\.\.(-?\d+)$/;
const LETTER_RANGE_PATTERN = /^([A-Za-z])\.\.([A-Za-z])$/;

function braceRange(body: string): string[] | null {
  const numeric = NUMERIC_RANGE_PATTERN.exec(body);
  if (numeric) {
    const [from, to] = [Number(numeric[1]), Number(numeric[2])];
    if (
      !Number.isSafeInteger(from) ||
      !Number.isSafeInteger(to) ||
      Math.abs(to - from) >= MAX_SHORTHAND_PATHS
    )
      return [];
    // `{01..03}` pads like the shell does.
    const padded = /^-?0\d/.test(numeric[1]!) || /^-?0\d/.test(numeric[2]!);
    const width = padded ? Math.max(numeric[1]!.length, numeric[2]!.length) : 0;
    const step = from <= to ? 1 : -1;
    const values: string[] = [];
    for (let value = from; value !== to + step; value += step) {
      values.push(String(value).padStart(width, "0"));
    }
    return values;
  }
  const letters = LETTER_RANGE_PATTERN.exec(body);
  if (!letters) return null;
  const [from, to] = [letters[1]!.charCodeAt(0), letters[2]!.charCodeAt(0)];
  if (Math.abs(to - from) >= MAX_SHORTHAND_PATHS) return [];
  const step = from <= to ? 1 : -1;
  const values: string[] = [];
  for (let code = from; code !== to + step; code += step) values.push(String.fromCharCode(code));
  return values;
}

/** The comma-separated parts of a brace body, nested groups kept whole. */
function braceAlternatives(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (char === "{") depth++;
    else if (char === "}") depth--;
    else if (char === "," && depth === 0) {
      parts.push(body.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(body.slice(start));
  return parts;
}

function expandBraces(
  text: string,
  from: number,
  state: { overflow: boolean; budget: number },
): string[] | null {
  for (let open = text.indexOf("{", from); open >= 0; open = text.indexOf("{", open + 1)) {
    // `${HOME}` is a variable, not a list.
    if (open > 0 && (text[open - 1] === "$" || text[open - 1] === "\\")) continue;
    // Bound nested or unbalanced groups before recursing on untrusted text.
    state.budget -= text.length - open;
    if (state.budget < 0) {
      state.overflow = true;
      return [];
    }
    let depth = 0;
    let close = -1;
    for (let index = open; index < text.length; index++) {
      if (text[index] === "{") depth++;
      else if (text[index] === "}" && --depth === 0) {
        close = index;
        break;
      }
    }
    if (close < 0) return null;
    const body = text.slice(open + 1, close);
    const alternatives = braceAlternatives(body);
    // `{id}` alone stays as written, as in the shell.
    const parts = alternatives.length > 1 ? alternatives : braceRange(body);
    if (parts === null) continue;
    if (parts.length === 0) state.overflow = true;
    const head = text.slice(0, open);
    const tail = text.slice(close + 1);
    const paths: string[] = [];
    for (const part of parts) {
      const joined = `${head}${part}${tail}`;
      paths.push(...(expandBraces(joined, open, state) ?? [joined]));
      if (state.overflow || paths.length > MAX_SHORTHAND_PATHS) {
        state.overflow = true;
        return [];
      }
    }
    return paths;
  }
  return null;
}

/**
 * The paths shell brace shorthand stands for: `findings-{B,C}.md` is
 * `findings-B.md` and `findings-C.md`, `shot-{1..3}.png` is three files, and
 * groups nest. Null when the text has none: `${HOME}` and a lone `{id}` are
 * not shorthand. Empty when it stands for more paths than a report would list.
 */
export function expandBraceShorthand(text: string): string[] | null {
  const state = { overflow: false, budget: 128 * 1024 };
  const paths = expandBraces(text, 0, state);
  if (paths === null) return null;
  if (state.overflow) return [];
  return [...new Set(paths.filter((path) => path.length > 0))];
}

// `png/app/`, `explorations/`, `~/Projects/app/`: a trailing slash is how a
// report names a folder.
const INLINE_CODE_DIRECTORY_PATTERN = /^(?:~\/|\.{1,2}\/|\/)?(?:[A-Za-z0-9._@-]+\/)+$/;
// `origin/` names a remote's branches, not a folder.
const GIT_REMOTE_NAMES = new Set(["origin", "upstream", "fork"]);
const EXPLICIT_PATH_PREFIX_PATTERN = /^(?:~\/|\.{1,2}\/|\/)/;

function inlineCodeDirectoryCandidate(text: string): string | null {
  if (!INLINE_CODE_DIRECTORY_PATTERN.test(text)) return null;
  const path = text.replace(/\/+$/, "");
  if (path.length === 0 || path === "~" || /^\.{1,2}$/.test(path)) return null;
  const firstSegment = path.replace(EXPLICIT_PATH_PREFIX_PATTERN, "").split("/")[0] ?? "";
  if (looksLikeHostname(firstSegment, false)) return null;
  if (!path.includes("/") && GIT_REMOTE_NAMES.has(path)) return null;
  // A lone segment needs `./` to read as a path rather than a word.
  return EXPLICIT_PATH_PREFIX_PATTERN.test(path) || path.includes("/") ? path : `./${path}`;
}

// Bare names only for documents and media, which a report names as
// deliverables (`README.md`, `logo.svg`); `Node.js` or `index.ts` in prose
// stay code.
const BARE_DOCUMENT_EXTENSIONS = new Set([
  "md",
  "mdx",
  "txt",
  "pdf",
  "html",
  "csv",
  "log",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "ico",
  "icns",
  "mp4",
  "mov",
  "webm",
  "mp3",
  "wav",
  "m4a",
  // Packages and office files a worker hands over to upload or send.
  "zip",
  "tgz",
  "gz",
  "dmg",
  "pkg",
  "crx",
  "docx",
  "xlsx",
  "pptx",
]);

function bareDocumentFileName(text: string): string | null {
  const match = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.([A-Za-z0-9]+)$/.exec(text);
  return match && BARE_DOCUMENT_EXTENSIONS.has(match[1]!.toLowerCase()) ? text : null;
}

/** A path written relative to nothing in particular: no `/`, `~/`, `./` or `../`. */
export function isPlainRelativePath(text: string): boolean {
  return !EXPLICIT_PATH_PREFIX_PATTERN.test(text) && isRelativeFilePath(text);
}

export function isExtensionlessFileName(name: string): boolean {
  return /^[A-Za-z]+$/.test(name) && parseMarkdownFileLink(name) !== null;
}

/**
 * The same classification for a chat chip and the cross-machine check. Stop
 * before resolving relative paths, consulting a host or choosing a workspace.
 */
export function inlineCodeFileTarget(
  codeText: string,
): (FilePathPosition & { directory?: true; endLine?: number }) | null {
  const trimmed = codeText.trim();
  const directory = inlineCodeDirectoryCandidate(trimmed);
  if (directory !== null) {
    const target = parseMarkdownFileLink(directory);
    return target && { ...target, directory: true };
  }
  // `serverRuntimeStartup.ts:353-357`: a line range opens at its first line.
  const range = LINE_RANGE_PATTERN.exec(trimmed);
  if (range && !trimmed.startsWith(":")) {
    const meta = inlineCodeFileTarget(range[1]!);
    const endLine = Number(range[2]);
    return meta && meta.line !== undefined && endLine > meta.line ? { ...meta, endLine } : meta;
  }
  // Let the shared path parser decide which extensionless filenames it
  // recognizes (Makefile, Dockerfile, etc.). Ordinary identifiers still fail.
  const candidate =
    inlineCodeFilePathCandidate(codeText) ??
    bareDocumentFileName(trimmed) ??
    (isExtensionlessFileName(trimmed) ? trimmed : null);
  if (candidate === null) return null;

  return parseMarkdownFileLink(candidate);
}

const LINE_RANGE_PATTERN = /^(.+:\d+)\s*[-–]\s*(\d+)$/;

/**
 * A machine switch cannot consult the destination to disambiguate a name,
 * brace list or glob. Check possible file targets before host confirmation.
 */
export function isInlineCodeFileReference(code: string): boolean {
  const trimmed = code.trim();
  if (inlineCodeFileTarget(trimmed)) return true;
  const expanded = expandBraceShorthand(trimmed);
  if (expanded?.some((path) => inlineCodeFileTarget(path))) return true;
  // A question mark can be a glob in a name or the start of a query.
  if (/[*?]/.test(trimmed) && inlineCodeFileTarget(trimmed.replace(/[*?]/g, "x"))) return true;
  const { path } = splitMarkdownLinkSearchAndHash(trimmed);
  return path !== trimmed && inlineCodeFileTarget(path) !== null;
}

// Fences a worker lists files in: no language, or plain text.
const PATH_LIST_LANGUAGES = new Set(["", "text", "txt", "plain", "plaintext"]);
const MAX_PATH_LIST_LINES = 50;

function isPathListLine(line: string): boolean {
  if (/\s/.test(line)) return false;
  const expanded = expandBraceShorthand(line);
  if (expanded !== null && expanded.length > 1) return expanded.every(isPathListLine);
  return (
    inlineCodeFilePathCandidate(line) !== null ||
    bareDocumentFileName(line) !== null ||
    inlineCodeDirectoryCandidate(line) !== null
  );
}

/**
 * The paths of a fenced block that lists files and nothing else, one per line
 * (`/Users/me/cws/icon-128.png`, `screenshot-1.png`), or null. A command, a
 * placeholder like `(leave empty)` or a language other than plain text makes
 * it code.
 */
export function pathListLines(code: string, language = ""): string[] | null {
  if (!PATH_LIST_LANGUAGES.has(language.trim().toLowerCase())) return null;
  const lines = code
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u200B\u2060\uFEFF\u00AD]/g, "").trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0 || lines.length > MAX_PATH_LIST_LINES) return null;
  return lines.every(isPathListLine) ? lines : null;
}
