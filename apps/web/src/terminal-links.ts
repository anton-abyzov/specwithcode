import {
  formatFilePathPosition,
  splitFilePathPosition,
} from "@specweave-studio/client-runtime/markdown-links";

import { isMacPlatform } from "./lib/utils";

export type TerminalLinkKind = "url" | "path";

export interface TerminalLinkMatch {
  kind: TerminalLinkKind;
  text: string;
  start: number;
  end: number;
}

export interface TerminalBufferLineLike {
  readonly isWrapped?: boolean;
  translateToString(trimRight?: boolean): string;
}

export interface WrappedTerminalLinkLineSegment {
  bufferLineNumber: number;
  text: string;
  startIndex: number;
  endIndex: number;
}

export interface WrappedTerminalLinkLine {
  text: string;
  segments: ReadonlyArray<WrappedTerminalLinkLineSegment>;
}

const URL_PATTERN = /https?:\/\/[^\s"'`<>]+/giu;
const FILE_PATH_PATTERN =
  /(?:~[\\/]|\.{1,2}[\\/]|\/|[A-Za-z]:[\\/]|\\\\)[^\s"'`<>]+|[\p{L}\p{M}\p{N}._-]+(?:[\\/][\p{L}\p{M}\p{N}._-]+)+(?::\d+){0,2}/gu;
const TRAILING_PUNCTUATION_PATTERN = /[.,;!?]+$/;
// Paths also drop a trailing colon: compilers end `file:line:col:` with one.
const TRAILING_PATH_PUNCTUATION_PATTERN = /[.,;:!?]+$/;

function trimClosingDelimiters(value: string, kind: TerminalLinkKind): string {
  let output = value.replace(
    kind === "path" ? TRAILING_PATH_PUNCTUATION_PATTERN : TRAILING_PUNCTUATION_PATTERN,
    "",
  );
  if (!output.endsWith(")") && !output.endsWith("]") && !output.endsWith("}")) return output;

  const trimUnbalanced = (open: string, close: string) => {
    if (!output.endsWith(close)) return;
    let excess = 0;
    for (const character of output) {
      if (character === close) excess++;
      else if (character === open) excess--;
    }
    let end = output.length;
    while (excess > 0 && output[end - 1] === close) {
      end--;
      excess--;
    }
    output = output.slice(0, end);
  };

  trimUnbalanced("(", ")");
  trimUnbalanced("[", "]");
  trimUnbalanced("{", "}");
  return output;
}

function collectMatches(
  line: string,
  kind: TerminalLinkKind,
  pattern: RegExp,
  existing: TerminalLinkMatch[],
): TerminalLinkMatch[] {
  const matches: TerminalLinkMatch[] = [];
  let existingIndex = 0;
  pattern.lastIndex = 0;

  for (const rawMatch of line.matchAll(pattern)) {
    const raw = rawMatch[0];
    const start = rawMatch.index ?? -1;
    if (start < 0 || raw.length === 0) continue;

    const trimmed = trimClosingDelimiters(raw, kind);
    if (trimmed.length === 0) continue;
    if (kind === "path" && isTerminalUrl(trimmed)) continue;

    const candidate: TerminalLinkMatch = {
      kind,
      text: trimmed,
      start,
      end: start + trimmed.length,
    };

    // Each matchAll pass is ordered and disjoint. Only the first URL that
    // ends after this path starts can decide whether to keep the path.
    while (existingIndex < existing.length && existing[existingIndex]!.end <= start) {
      existingIndex++;
    }
    const nextUrl = existing[existingIndex];
    if (nextUrl && nextUrl.start < candidate.end) continue;

    matches.push(candidate);
  }

  return matches;
}

function isWindowsAbsolutePath(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\");
}

export function isAbsolutePath(value: string): boolean {
  return value.startsWith("/") || isWindowsAbsolutePath(value);
}

function isWindowsPathStyle(value: string): boolean {
  return isWindowsAbsolutePath(value) || /[A-Za-z]:\\/.test(value);
}

function joinPath(base: string, next: string, separator: "/" | "\\"): string {
  const cleanBase = base.replace(/[\\/]+$/, "");
  if (separator === "\\") {
    return collapseDotSegments(
      `${cleanBase.replaceAll("/", "\\")}\\${next.replaceAll("/", "\\")}`,
      "\\",
    );
  }
  return collapseDotSegments(`${cleanBase}/${next.replace(/^\/+/, "")}`, "/");
}

/**
 * `/repo/specweave/../wt` is `/repo/wt`: a joined `..` must leave the base, or
 * a sibling folder reads as one inside it. Never climbs above the root.
 */
function collapseDotSegments(path: string, separator: "/" | "\\"): string {
  const parts = path.split(separator);
  const out: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (part === "." && index > 0) continue;
    if (part === ".." && out.length > 1) {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join(separator);
}

function inferHomeFromCwd(cwd: string): string | undefined {
  const posixUser = cwd.match(/^\/Users\/([^/]+)/);
  if (posixUser?.[1]) {
    return `/Users/${posixUser[1]}`;
  }

  const posixHome = cwd.match(/^\/home\/([^/]+)/);
  if (posixHome?.[1]) {
    return `/home/${posixHome[1]}`;
  }

  const windowsUser = cwd.match(/^([A-Za-z]:[\\/]Users[\\/][^\\/]+)/i);
  if (windowsUser?.[1]) {
    return windowsUser[1];
  }

  return undefined;
}

// Match complete diagnostic rows, never arbitrary mentions in prose. Group 1
// ends at the clickable span. Group 2, when present, reads a separate line
// number in a lookahead so the underline stays on the filename.
const DIAGNOSTIC_LOCATIONS = [
  /^([\p{L}\p{M}\p{N}_.-]+\.(?:pyi?|pot?|texi|texinfo|txi|hx|ll?|ac|am|cob|cbl|java|sh|zsh|bash):\d+(?::\d+)?)(?=: \S)/iu,
  /^(?:\s+|\d{2}:\d{2}:\d{2} )?([\p{L}\p{M}\p{N}_.-]+\.go:\d+)(?=: \S)/u,
  /^(go\.(?:mod|work):\d+)(?=: \S)/u,
  /^(?:lua: |\t)([\w.-]+\.lua:\d+)(?=: \S)/u,
  /^(?:\tfrom )?([\w.-]+\.(?:rb|erb|rake):\d+)(?=:(?:in | \S))/u,
  /^m4:([\w.-]+\.m4:\d+)(?=: \S)/u,
  /^((?:GNUmakefile|[Mm]akefile|[\w.-]+\.mk):\d+)(?=: \*{3} )/u,
  /^make: (?:\*{3} )?\[((?:GNUmakefile|[Mm]akefile|[\w.-]+\.mk):\d+)(?=: [^\]]+\] Error \d+)/u,
  /^ninja: error: ([\w.-]+\.ninja:\d+)(?=: \S)/u,
  /^((?:Dockerfile|Containerfile):\d+)(?= (?:DL|SC)\d{4} )/u,
  /^([\w.-]+\.(?:md|markdown):\d+)(?=:? (?:error |warning )?MD\d{3}\b)/iu,
  /^([\w.-]+\.(?:rst|txt):\d+)(?=: (?:\((?:ERROR|WARNING|INFO|SEVERE)\/\d\)|D\d{3}) )/u,
  /^([\w.-]+\.xml:\d+)(?=: (?:parser error |element \S+: Schemas validity error ))/u,
  // Compiler, debugger and database messages can print unquoted spaces.
  /^(?:In file included from | {17}from )([\p{L}\p{M}\p{N}_./ +~-]+\.\w+:\d+)(?=[,:]$)/u,
  /^psql:([\p{L}\p{M}\p{N}_./ +~-]+\.\w+:\d+)(?=: \S)/u,
  /^[^:\s]+: ([\p{L}\p{M}\p{N}_./ +~-]+\.\w+:\d+)(?=: (?=.*: Assertion ).* failed\.$)/u,
  /^==\d+== +(?:at|by) 0x[\da-fA-F]+: .*\(([\w./-]+\.\w+:\d+)(?=\)$)/u,
  /^#\d+ .*\) at ([\p{L}\p{M}\p{N}_./ +~-]+\.\w+:\d+)$/u,
  /^([\w.-]+\.(?:c|cc|cpp|h|hpp):\d+)(?=: .*\[\w+\/\w+\] \[\d\]$)/u,
  /^(?:troff|tbl|mandoc): *([\w.-]+\.\w+:\d+(?::\d+)?)(?=: (?:warning|error): )/iu,
  /^gawk: ([\w.-]+\.awk:\d+)(?=: )/u,
  // Tools that print the source line separately from the filename.
  /^(?:│)? +on ([\w.-]+\.tf)(?= line (\d+)(?:, in |:$))/u,
  /^In ([\w.-]+\.(?:sh|bash|zsh|ksh))(?= line (\d+):$)/u,
  /^.* at ([\w.-]+\.(?:pl|pm))(?= line (\d+)(?:, |\.$))/u,
  /^mawk: ([\w.-]+\.awk)(?=: line (\d+): )/u,
  /^([\w./~-]+\.fish)(?= \(line (\d+)\):)/u,
  // An explicit path root after whitespace belongs to the generic path
  // matcher. Never fold the words before it into the filename.
  /^(?! )(?![^:]* (?:\.{0,2}|~)\/)([\p{L}\p{M}\p{N}_./ +~-]+(?<! )\.(?:sh|bash))(?=: line (\d+): )/u,
  // A bare interpreter in "sh: 1: cmd: not found" is not a script.
  /^(?=[\w.~-]*\/|[\w.-]+\.(?:sh|bash|dash|ksh|zsh):)([\w./~-]+)(?=: (\d+): (?:Syntax error: |\S+: not found$|set: Illegal option |cd: can't cd to |exit: Illegal number: |shift: can't shift |arithmetic expression: |local: not in a function$|\w+: is read only$|read: arg count$|\w+: parameter not set or null$))/u,
];

function diagnosticLocation(line: string): TerminalLinkMatch | undefined {
  // Skip speculative diagnostic parsing on minified output and long traces.
  // Generic URL and path detection still runs on the complete row.
  if (line.length > 4096 || (!line.includes(":") && !line.includes(" line "))) return;
  for (const pattern of DIAGNOSTIC_LOCATIONS) {
    const match = pattern.exec(line);
    const text = match?.[1]?.trimStart();
    if (match && text) {
      const end = match[0].length;
      return {
        kind: "path",
        text: match[2] ? text + ":" + match[2] : text,
        start: end - text.length,
        end,
      };
    }
  }
  return;
}

export function extractTerminalLinks(
  line: string,
  options?: { truncated: boolean },
): TerminalLinkMatch[] {
  const location = options?.truncated ? undefined : diagnosticLocation(line);
  // Only the diagnostic above can omit a separator.
  if (!line.includes("/") && !line.includes("\\")) return location ? [location] : [];
  const urlMatches = collectMatches(line, "url", URL_PATTERN, []);
  const pathMatches = collectMatches(line, "path", FILE_PATH_PATTERN, urlMatches);
  if (location) {
    // A complete diagnostic replaces generic fragments within a spaced path.
    // URLs take precedence, including ones inside the diagnostic.
    const outside = (link: TerminalLinkMatch) =>
      link.end <= location.start || link.start >= location.end;
    if (urlMatches.every(outside)) {
      return [...urlMatches, location, ...pathMatches.filter(outside)].toSorted(
        (a, b) => a.start - b.start,
      );
    }
  }
  return [...urlMatches, ...pathMatches].toSorted((a, b) => a.start - b.start);
}

export function isTerminalUrl(value: string): boolean {
  return /^https?:\/\//iu.test(value);
}

export function collectWrappedTerminalLinkLine(
  bufferLineNumber: number,
  getLine: (bufferLineIndex: number) => TerminalBufferLineLike | null | undefined,
): WrappedTerminalLinkLine | null {
  const anchorLine = getLine(bufferLineNumber - 1);
  if (!anchorLine) return null;

  let startBufferLineNumber = bufferLineNumber;
  let startLine = anchorLine;

  while (startBufferLineNumber > 1 && startLine.isWrapped) {
    const previousLine = getLine(startBufferLineNumber - 2);
    if (!previousLine) return null;
    startBufferLineNumber -= 1;
    startLine = previousLine;
  }

  const segments: WrappedTerminalLinkLineSegment[] = [];
  let nextStartIndex = 0;
  let currentBufferLineNumber = startBufferLineNumber;

  while (true) {
    const currentLine = getLine(currentBufferLineNumber - 1);
    if (!currentLine) break;

    const nextLine = getLine(currentBufferLineNumber);
    const hasWrappedContinuation = nextLine?.isWrapped === true;
    const text = currentLine.translateToString(!hasWrappedContinuation);

    segments.push({
      bufferLineNumber: currentBufferLineNumber,
      text,
      startIndex: nextStartIndex,
      endIndex: nextStartIndex + text.length,
    });
    nextStartIndex += text.length;

    if (!hasWrappedContinuation) break;
    currentBufferLineNumber += 1;
  }

  return {
    text: segments.map((segment) => segment.text).join(""),
    segments,
  };
}

export function isTerminalLinkActivation(
  event: Pick<MouseEvent, "metaKey" | "ctrlKey">,
  platform = typeof navigator === "undefined" ? "" : navigator.platform,
): boolean {
  if (platform.length === 0) return false;
  return isMacPlatform(platform)
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

export function resolvePathLinkTarget(rawPath: string, cwd: string): string {
  const position = splitFilePathPosition(rawPath);
  const { path } = position;

  let resolvedPath = path;
  if (path.startsWith("~/") || path.startsWith("~\\")) {
    const home = inferHomeFromCwd(cwd);
    if (home) {
      const separator: "/" | "\\" = isWindowsPathStyle(home) ? "\\" : "/";
      resolvedPath = joinPath(home, path.slice(2), separator);
    }
  } else if (!isAbsolutePath(path)) {
    const separator: "/" | "\\" = isWindowsPathStyle(cwd) ? "\\" : "/";
    resolvedPath = joinPath(cwd, path, separator);
  }

  return formatFilePathPosition({ ...position, path: resolvedPath });
}
