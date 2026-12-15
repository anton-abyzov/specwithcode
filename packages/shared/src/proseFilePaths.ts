/**
 * Local paths written as plain prose in a message: `/Users/me/report.md`,
 * `~/Downloads/clip.mp4` or `C:\Users\me\notes.txt`, outside backticks.
 * They become the same file chips backticked paths do, so a path an agent
 * forgot to fence still opens in the viewer.
 *
 * Only unmistakable paths count: absolute or home-relative, at least one
 * folder deep, and ending in a file extension or a closing slash (a folder).
 * URLs, `and/or`, `24/7`, `/api/v1` and a bare `/` are prose.
 *
 * @module proseFilePaths
 */

// A path starts a word: after the start, a space or an opening bracket; never
// mid-word, so the path part of `https://x.dev/a/b.md` is not one. Not after a
// straight quote: `path="/tmp/a.md"` is directive or attribute syntax.
const PATH_START = String.raw`(?<=^|[\s(\[{<“‘«])`;
// Names may hold any letter or digit: `/tmp/reports/東京.csv` is one path.
const POSIX_PATH = String.raw`(?:~|/[\p{L}\p{M}\p{N}._@+-]+)(?:/[\p{L}\p{M}\p{N}._@+%=,~-]+)+/?`;
const WINDOWS_PATH = String.raw`[A-Za-z]:\\(?:[\p{L}\p{M}\p{N}._@+%=,~ -]+\\)*[\p{L}\p{M}\p{N}._@+%=,~-]+\\?`;
const PROSE_PATH = new RegExp(`${PATH_START}(?:${POSIX_PATH}|${WINDOWS_PATH})`, "gu");

// Sentence punctuation that follows a path rather than ends its name.
const TRAILING_PUNCTUATION = /[.,;:!?'"”’»)]/u;
const FILE_EXTENSION = /\.[A-Za-z0-9][A-Za-z0-9_-]{0,11}$/u;
// What may follow a path: the end, a space or closing bracket, or sentence
// punctuation then one of those. `/api/schema.json?x=1` is a URL, not a file.
const PATH_END = /^(?:$|[\s)\]}>”’»]|[.,;:!?'"]+(?:$|[\s)\]}>”’»]))/u;
// A name with spaces reads as several words: `/tmp/a.b c final.md` would link
// `/tmp/a.b`. When one of the next three words ends in a file extension, the
// path may go on, so it is left to backticks: no chip beats a wrong file.
const NAME_WORD = String.raw`[\p{L}\p{M}\p{N}._@+%=,~-]+`;
const SPACED_NAME = new RegExp(
  String.raw`^(?: +${NAME_WORD}){0,2} +${NAME_WORD}\.[A-Za-z0-9][A-Za-z0-9_-]{0,11}(?:$|[\s)\]}>”’»]|[.,;:!?'"]+(?:$|\s))`,
  "u",
);

function isFileOrFolder(path: string): boolean {
  if (path.endsWith("/") || path.endsWith("\\")) return path.length > 2;
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  // `.env` and `~/.zshrc` are hidden files with no extension; leave them to backticks.
  return !name.startsWith(".") && FILE_EXTENSION.test(name);
}

export interface ProsePathMatch {
  readonly path: string;
  readonly start: number;
  readonly end: number;
}

/** The local paths in a run of prose text, in order. */
export function prosePathMatches(text: string): ProsePathMatch[] {
  const matches: ProsePathMatch[] = [];
  for (const match of text.matchAll(PROSE_PATH)) {
    const raw = match[0];
    const rest = text.slice(match.index + raw.length);
    if (!PATH_END.test(rest) || SPACED_NAME.test(rest)) continue;
    // A very long punctuation run followed by a letter must stay linear.
    let end = raw.length;
    while (end && TRAILING_PUNCTUATION.test(raw[end - 1]!)) end--;
    const path = raw.slice(0, end);
    // A Windows path may hold spaces; a trailing one is the sentence's.
    const trimmed = path.trimEnd();
    if (!isFileOrFolder(trimmed)) continue;
    const start = match.index;
    matches.push({ path: trimmed, start, end: start + trimmed.length });
  }
  return matches;
}
