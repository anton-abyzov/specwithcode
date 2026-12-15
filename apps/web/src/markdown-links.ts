import {
  fileBasename,
  formatFilePathPosition,
  type FilePathPosition,
  isRelativeFilePath,
  normalizeMarkdownLinkDestination,
  parseFileUrlHref,
  parseMarkdownFileLink,
  safeDecodeURIComponent,
  splitFilePathPosition,
  workspaceRelativeFilePath,
} from "@specweave-studio/client-runtime/markdown-links";

import {
  expandBraceShorthand,
  inlineCodeFileTarget,
  isExtensionlessFileName,
  isPlainRelativePath,
  pathListLines,
} from "@specweave-studio/shared/markdownFilePaths";
import type { ListItem, Root, RootContent } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { CHAT_REMARK_GFM } from "./markdown-gfm";
import { formatWorkspaceRelativePath } from "./filePathDisplay";
import { isTerminalLinkActivation, resolvePathLinkTarget } from "./terminal-links";

export { expandBraceShorthand, normalizeMarkdownLinkDestination, pathListLines };

const MARKDOWN_LINK_HREF_PATTERN =
  /\[[^\]]*]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g;

export interface MarkdownFileLinkMeta {
  filePath: string;
  targetPath: string;
  displayPath: string;
  workspaceRelativePath: string | null;
  basename: string;
  line?: number;
  column?: number;
  /** Last line of a `file.ts:12-20` range; the link opens at `line`. */
  endLine?: number;
  /** Shown instead of the file name: a bare `:12-20` keeps reading as written. */
  label?: string;
  /** Written as a folder (`png/app/`): opens in the file manager, not a viewer. */
  directory?: true;
  /**
   * Every place a relative path may point, most likely first; set only when
   * the message names another folder the path may be relative to. The first
   * one that exists on the host wins.
   */
  candidates?: ReadonlyArray<string>;
  /**
   * Where to search by file name when no candidate exists, with the path as
   * the message wrote it (`CoordinatorConversation.tsx`, `apps/web/x.ts`).
   */
  search?: {
    readonly roots: ReadonlyArray<string>;
    readonly path: string;
    /** An explicit relative folder such as `docs/` is a hint for bare names only. */
    readonly preferredPath?: string;
  };
  /** Every path the host was asked about when none of them exists. */
  unresolved?: ReadonlyArray<string>;
  /**
   * Written as a bare name (`llms.txt`, `app.ts:12`): it names no place, so it
   * links only once the host has the file. Until then it stays code.
   */
  requiresHost?: true;
  /**
   * The files shell shorthand stands for (`findings-{B,C}.md`, `shot-*.png`),
   * each its own link. The link itself is the path as written, which the host
   * may still hold under that very name.
   */
  expansions?: ReadonlyArray<MarkdownFileLinkMeta>;
  /** A file name pattern (`findings-*.md`) the host's listing of `folder` settles. */
  glob?: { readonly folder: string; readonly pattern: string };
}

/** `*` in a file name, never in a folder: the host's listing of that folder settles it. */
export function basenameGlob(path: string): { folder: string; pattern: string } | null {
  const slash = path.lastIndexOf("/");
  const pattern = path.slice(slash + 1);
  if (!/[*?]/.test(pattern) || slash <= 0 || /[*?]/.test(path.slice(0, slash))) return null;
  return { folder: path.slice(0, slash), pattern };
}

/** Whether a file name matches a `*`/`?` pattern; every other character is literal. */
export function matchesFileNamePattern(name: string, pattern: string): boolean {
  const source = [...pattern]
    .map((char) =>
      char === "*" ? ".*" : char === "?" ? "." : char.replace(/[.+^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`^${source}$`).test(name);
}

export function extractMarkdownLinkHrefs(markdown: string): string[] {
  const hrefs: string[] = [];
  for (const match of markdown.matchAll(MARKDOWN_LINK_HREF_PATTERN)) {
    const href = (match[1] ?? match[2])?.trim();
    if (href) hrefs.push(href);
  }
  return hrefs;
}

export function shouldOpenMarkdownFileLinkInEditor(
  event: Pick<MouseEvent, "metaKey" | "ctrlKey">,
  platform?: string,
): boolean {
  return isTerminalLinkActivation(event, platform);
}

export function shouldOpenMarkdownFileLinkInBrowserByDefault(path: string): boolean {
  return /\.pdf$/i.test(path.split(/[?#]/, 1)[0] ?? "");
}

export function isWindowsDrivePathHref(href: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(safeDecodeURIComponent(href));
}

export function rewriteMarkdownFileUriHref(href: string | undefined): string | null {
  if (!href) return null;
  const target = parseFileUrlHref(normalizeMarkdownLinkDestination(href));
  return target ? `${target.path}${target.hash}` : null;
}

/**
 * `baseDir` anchors relative links; it defaults to the workspace root and is the
 * file's own directory when rendering a markdown file. `cwd` stays the workspace
 * root so the result still knows whether the target is inside it.
 */
export function resolveMarkdownFileLinkTarget(
  href: string | undefined,
  cwd?: string,
  baseDir: string | undefined = cwd,
): string | null {
  if (!href) return null;
  const target = parseMarkdownFileLink(href);
  return target ? pathLinkTarget(target, baseDir) : null;
}

function pathLinkTarget(target: FilePathPosition, baseDir: string | undefined): string | null {
  const pathWithPosition = formatFilePathPosition(target);
  if (!isRelativeFilePath(pathWithPosition)) return pathWithPosition;
  if (!baseDir) return null;
  return resolvePathLinkTarget(pathWithPosition, baseDir);
}

/**
 * Inline code spans mostly hold identifiers, commands, and refs (`node.meta`,
 * `origin/main`) rather than deliberate link destinations, so auto-linking
 * them demands stronger path evidence than an explicit markdown link does:
 * an unambiguous path prefix, a file extension, or a :line suffix.
 */
export function resolveInlineCodeFileLinkMeta(
  codeText: string,
  cwd?: string,
  baseDir: string | undefined = cwd,
): MarkdownFileLinkMeta | null {
  const shorthand = shorthandFileLinkMeta(codeText.trim(), (path) =>
    singleInlineCodeFileLinkMeta(path, cwd, baseDir),
  );
  if (shorthand !== undefined) return shorthand && withLiteralPath(shorthand, cwd, baseDir);
  return singleInlineCodeFileLinkMeta(codeText, cwd, baseDir);
}

type ShorthandFileLinks =
  | { readonly kind: "brace"; readonly text: string; readonly expansions: MarkdownFileLinkMeta[] }
  | { readonly kind: "glob"; readonly text: string; readonly meta: MarkdownFileLinkMeta };

/**
 * Shell shorthand that names files: every path a brace group stands for must
 * read as a file, and a `*` must sit in a file name. Undefined when the text
 * is not shorthand, null when it is but does not name files.
 */
function shorthandFileLinkMeta(
  text: string,
  resolve: (path: string) => MarkdownFileLinkMeta | null,
): ShorthandFileLinks | null | undefined {
  const paths = expandBraceShorthand(text);
  if (paths !== null) {
    if (paths.length < 2) return paths.length === 0 ? null : undefined;
    // `shot-{1,2}-*.png` is patterns, not files: it stays as written.
    if (paths.some((path) => /[*?]/.test(path))) return null;
    const expansions = paths.map(resolve);
    return expansions.every((meta) => meta !== null)
      ? { kind: "brace", text, expansions: expansions as MarkdownFileLinkMeta[] }
      : null;
  }
  if (!/[*?]/.test(text)) return undefined;
  // Path-shaped once the pattern is a name: `~/out/shot-*.png`, `logs/findings-?.md`.
  // A `?` would read as a URL query, so it resolves as a stand-in and comes back.
  const meta =
    resolve(text.replace(/[*?]/g, "x")) === null
      ? null
      : withQuestionMarks(resolve(text.replaceAll("?", QUESTION_MARK)));
  return meta && basenameGlob(meta.filePath) ? { kind: "glob", text, meta } : null;
}

const QUESTION_MARK = "\uE000";

function withQuestionMarks(meta: MarkdownFileLinkMeta | null): MarkdownFileLinkMeta | null {
  return meta && JSON.parse(JSON.stringify(meta).replaceAll(QUESTION_MARK, "?"));
}

/** The link for shorthand: the path as written, which settles into its files. */
function withLiteralPath(
  shorthand: ShorthandFileLinks,
  cwd: string | undefined,
  baseDir: string | undefined,
): MarkdownFileLinkMeta {
  if (shorthand.kind === "glob") {
    return { ...shorthand.meta, glob: basenameGlob(shorthand.meta.filePath)! };
  }
  const target =
    baseDir !== undefined && isRelativeFilePath(shorthand.text)
      ? resolvePathLinkTarget(shorthand.text, baseDir)
      : shorthand.text;
  return { ...buildFileLinkMetaFromTarget(target, cwd), expansions: shorthand.expansions };
}

function singleInlineCodeFileLinkMeta(
  codeText: string,
  cwd?: string,
  baseDir: string | undefined = cwd,
): MarkdownFileLinkMeta | null {
  const target = inlineCodeFileTarget(codeText);
  if (!target) return null;
  const path = pathLinkTarget(target, baseDir);
  if (!path) return null;
  const meta = buildFileLinkMetaFromTarget(path, cwd);
  if (target.directory) {
    return fileLinkMetaAtPath(
      { ...meta, directory: true },
      meta.filePath.replaceAll("/./", "/"),
      cwd,
    );
  }
  return target.endLine !== undefined ? { ...meta, endLine: target.endLine } : meta;
}

// `:396-399` or `:238` after a file reference: lines in that same file.
const BARE_LINE_REFERENCE_PATTERN = /^:(\d+)(?:\s*[-–]\s*(\d+))?$/;

/** A path whose last segment has no extension: a folder, unless the host says otherwise. */
export function mayBeDirectory(meta: MarkdownFileLinkMeta): boolean {
  if (meta.directory) return true;
  if (meta.line !== undefined) return false;
  return (
    !/\.[A-Za-z0-9_-]+$/.test(meta.basename) &&
    !/^[A-Z][A-Za-z]*file$/.test(meta.basename) &&
    !isExtensionlessFileName(meta.basename)
  );
}

const WRITTEN_ABSOLUTE_PATH_PATTERN = /^(?:\/|~\/)/;

/** A folder inside the workspace the message names by its full path. */
function namesWorkspaceFolder(text: string, meta: MarkdownFileLinkMeta): boolean {
  return (
    meta.workspaceRelativePath !== null &&
    meta.filePath.startsWith("/") &&
    WRITTEN_ABSOLUTE_PATH_PATTERN.test(text) &&
    mayBeDirectory(meta)
  );
}

/**
 * The folders a message's plain relative paths may be written against, when
 * they are not the workspace, most likely first. A worker that built files in
 * `~/Projects/logo` writes `~/Projects/logo/png/sheet.png` once and then
 * `svg/icon.svg`: the first segment of a relative path (`png`) found in an
 * absolute one marks the folder above it. A folder the message names outside
 * the workspace (`../specweave-wt-code-captures`, a sibling worktree) is one
 * too. Which one holds a file is settled on the host.
 */
export function inferInlineCodeBaseDirs(
  spans: ReadonlyArray<string>,
  cwd?: string,
  baseDir: string | undefined = cwd,
): { readonly forPaths: string[]; readonly forNames: string[] } {
  const externalDirectories: string[][] = [];
  const namedFolders: string[] = [];
  const fileFolders: string[] = [];
  const firstSegments: string[] = [];
  for (const span of expandedSpans(spans)) {
    const text = span.trim();
    const meta = resolveInlineCodeFileLinkMeta(text, cwd, baseDir);
    if (!meta) continue;
    if (isPlainRelativePath(text)) {
      const segments = text.split("/");
      if (segments.length > 1) firstSegments.push(segments[0]!);
    } else if (meta.workspaceRelativePath === null && meta.filePath.startsWith("/")) {
      const folder = mayBeDirectory(meta);
      const segments = meta.filePath.split("/");
      externalDirectories.push(folder ? segments : segments.slice(0, -1));
      if (folder) namedFolders.push(meta.filePath);
      else fileFolders.push(segments.slice(0, -1).join("/"));
    } else if (namesWorkspaceFolder(text, meta)) {
      // "Files are in `<workspace>/.specweave/increments/1442-x/`": the files
      // listed after it live there, not at the workspace root.
      namedFolders.push(meta.filePath);
    }
  }
  const bases: string[] = [];
  for (const segment of firstSegments) {
    for (const directories of externalDirectories) {
      const index = directories.lastIndexOf(segment);
      if (index > 1) bases.push(directories.slice(0, index).join("/"));
    }
  }
  const matched = [...bases];
  bases.push(...namedFolders);
  const keep = (list: string[]) =>
    [...new Set(list)].filter((base) => base.length > 0 && base !== cwd);
  // A bare file name sits beside the files the message named ("the same
  // folder") before anywhere else; a path with folders does not.
  return { forPaths: keep(bases), forNames: keep([...matched, ...fileFolders, ...namedFolders]) };
}

/**
 * File links for a message's inline code spans. Plain relative paths resolve
 * against the folders the message names (see `inferInlineCodeBaseDirs`) first
 * and the workspace last.
 */
export function resolveInlineCodeFileLinks(
  spans: ReadonlyArray<string>,
  cwd?: string,
  baseDir: string | undefined = cwd,
  contextFolders: ReadonlyArray<string> = [],
): Map<string, MarkdownFileLinkMeta> {
  return resolveFileReferences(
    spans.map((span) => ({ key: span, span })),
    cwd,
    baseDir,
    contextFolders,
  );
}

/** Identical text may refer to different files at different points in a message. */
export function resolveFileReferences<Key>(
  references: ReadonlyArray<{ key: Key; span: string }>,
  cwd?: string,
  baseDir: string | undefined = cwd,
  contextFolders: ReadonlyArray<string> = [],
): Map<Key, MarkdownFileLinkMeta> {
  const ownBaseDirs = inferInlineCodeBaseDirs(
    references.map(({ span }) => span),
    cwd,
    baseDir,
  );
  // A bare name may sit in a folder an earlier message named; the message's
  // own folders come first.
  const inferredBaseDirs = {
    forPaths: ownBaseDirs.forPaths,
    forNames: [...new Set([...ownBaseDirs.forNames, ...contextFolders])].filter(
      (folder) => folder !== cwd,
    ),
  };
  const links = new Map<Key, MarkdownFileLinkMeta>();
  let lastFile: MarkdownFileLinkMeta | null = null;
  let lastFolder: string | null = null;
  let relativeFolder: string | null = null;
  for (const { key, span } of references) {
    const bareLines = BARE_LINE_REFERENCE_PATTERN.exec(span.trim());
    if (bareLines) {
      if (lastFile !== null && !links.has(key)) {
        const line = Number(bareLines[1]);
        const endLine = bareLines[2] === undefined ? undefined : Number(bareLines[2]);
        links.set(key, {
          ...fileLinkMetaAtPath({ line }, lastFile.filePath, cwd),
          ...(endLine !== undefined && endLine > line ? { endLine } : {}),
          ...(lastFile.candidates ? { candidates: lastFile.candidates } : {}),
          ...(lastFile.search ? { search: lastFile.search } : {}),
          ...(lastFile.requiresHost ? { requiresHost: true as const } : {}),
          label: span.trim().replace("-", "–"),
        });
      }
      continue;
    }
    // The folder named last before this span comes first: "Files are in
    // `<folder>`:" followed by the files in it.
    const baseDirs: typeof inferredBaseDirs =
      lastFolder === null
        ? inferredBaseDirs
        : {
            forPaths: nearestFirst(lastFolder, inferredBaseDirs.forPaths),
            forNames: nearestFirst(lastFolder, inferredBaseDirs.forNames),
          };
    const resolve = (path: string) => {
      // A validated pattern such as findings-*.md isn't itself a filename.
      // Resolve it against the folder the message named so the host lists
      // that folder and checks the literal name there before expanding it.
      const folder = relativeFolder ?? lastFolder;
      if (
        folder &&
        isBareFileNameSpan(path) &&
        (path.includes("*") || path.includes(QUESTION_MARK))
      ) {
        const pattern = singleInlineCodeFileLinkMeta(`./${path}`, cwd, folder);
        return pattern && { ...pattern, requiresHost: true as const };
      }
      const meta = settleInlineCodeFileLink(path, cwd, baseDir, baseDirs, lastFolder === null);
      if (!relativeFolder || !meta?.requiresHost || !meta.search) return meta;
      // A relative folder is a hint to check on the host, not a new base
      // for paths with separators (which may already include that folder).
      const preferredPath = resolvePathLinkTarget(meta.basename, relativeFolder);
      return { ...meta, search: { ...meta.search, preferredPath } };
    };
    // Text-keyed callers keep the first resolution. Chat supplies a distinct
    // key for each occurrence, including identical line suffixes.
    let settled = links.get(key);
    if (!settled) {
      const shorthand = shorthandFileLinkMeta(span.trim(), resolve);
      const meta =
        shorthand === undefined
          ? resolve(span)
          : shorthand && withLiteralPath(shorthand, cwd, baseDir);
      if (!meta) continue;
      settled = meta;
      links.set(key, settled);
    }
    // A named absolute folder can be written with or without a trailing slash.
    if (inferredBaseDirs.forPaths.includes(settled.filePath)) {
      lastFolder = settled.filePath;
      relativeFolder = null;
    } else if (settled.directory) {
      relativeFolder = settled.filePath;
    } else {
      lastFile = settled.expansions?.at(-1) ?? settled;
    }
  }
  return links;
}

function nearestFirst(folder: string, folders: ReadonlyArray<string>): string[] {
  return [folder, ...folders.filter((other) => other !== folder)];
}

/** One path of a message, with the other places it may live (see `resolveInlineCodeFileLinks`). */
function settleInlineCodeFileLink(
  span: string,
  cwd: string | undefined,
  baseDir: string | undefined,
  inferredBaseDirs: { readonly forPaths: string[]; readonly forNames: string[] },
  searchWorkspace = true,
): MarkdownFileLinkMeta | null {
  const meta = singleInlineCodeFileLinkMeta(span, cwd, baseDir);
  if (!meta) return null;
  const plain = isPlainRelativePath(span.trim());
  const bases = span.trim().includes("/") ? inferredBaseDirs.forPaths : inferredBaseDirs.forNames;
  const inferred = plain
    ? bases.flatMap((base) => {
        const resolved = singleInlineCodeFileLinkMeta(span, cwd, base);
        return resolved && resolved.filePath !== meta.filePath ? [resolved] : [];
      })
    : [];
  const search = plain
    ? {
        // Under a folder the message just named, a same-named file elsewhere
        // in the workspace is not the one it means.
        roots: [...bases, ...(cwd && searchWorkspace ? [cwd] : [])],
        path: span
          .trim()
          .replace(/(?::\d+){1,2}(?:\s*[-–]\s*\d+)?$/, "")
          .replace(/\/+$/, ""),
      }
    : null;
  return {
    ...(inferred.length > 0
      ? {
          ...inferred[0]!,
          candidates: [...inferred.map((candidate) => candidate.filePath), meta.filePath],
        }
      : meta),
    ...(search ? { search } : {}),
    ...(isBareFileNameSpan(span) ? { requiresHost: true as const } : {}),
  };
}

/**
 * Inline code that is only a file name, maybe with a line (`llms.txt`,
 * `README.md`, `app.ts:12`): no folder, home or drive in front of it.
 */
export function isBareFileNameSpan(span: string): boolean {
  const trimmed = span.trim();
  return trimmed.length > 0 && !/[/\\]/.test(trimmed) && !trimmed.startsWith("~");
}

/**
 * A link the chat may show: a bare name only once the host has the file, and
 * shorthand only with the files the host confirmed.
 */
export function confirmedFileLink(meta: MarkdownFileLinkMeta): MarkdownFileLinkMeta | null {
  // Shorthand (`findings-*.md`) shows the files the host listed, never itself.
  if (meta.requiresHost && meta.glob === undefined && meta.expansions === undefined) return null;
  if (!meta.expansions?.some((file) => file.requiresHost)) return meta;
  return { ...meta, expansions: meta.expansions.filter((file) => !file.requiresHost) };
}

/** The links of a message the chat may show (see `confirmedFileLink`). */
export function confirmedFileLinks<Key>(
  metaByKey: ReadonlyMap<Key, MarkdownFileLinkMeta>,
): ReadonlyMap<Key, MarkdownFileLinkMeta> {
  const confirmed = new Map<Key, MarkdownFileLinkMeta>();
  for (const [key, meta] of metaByKey) {
    const shown = confirmedFileLink(meta);
    if (shown) confirmed.set(key, shown);
  }
  return confirmed;
}

/** A message's spans with shorthand written out, so folders come from real paths. */
function expandedSpans(spans: ReadonlyArray<string>): string[] {
  return spans.flatMap((span) => expandBraceShorthand(span.trim()) ?? [span]);
}

/** The link for one of a link's candidate paths, keeping its folder flag. */
export function fileLinkMetaAtPath(
  meta: Pick<MarkdownFileLinkMeta, "line" | "column" | "endLine" | "label" | "directory">,
  filePath: string,
  cwd?: string,
): MarkdownFileLinkMeta {
  const position =
    meta.line === undefined
      ? ""
      : `:${meta.line}${meta.column === undefined ? "" : `:${meta.column}`}`;
  return {
    ...buildFileLinkMetaFromTarget(`${filePath}${position}`, cwd),
    ...(meta.endLine !== undefined ? { endLine: meta.endLine } : {}),
    ...(meta.label !== undefined ? { label: meta.label } : {}),
    ...(meta.directory ? { directory: true as const } : {}),
  };
}

export function resolveMarkdownFileLinkMeta(
  href: string | undefined,
  cwd?: string,
  baseDir: string | undefined = cwd,
): MarkdownFileLinkMeta | null {
  const targetPath = resolveMarkdownFileLinkTarget(href, cwd, baseDir);
  if (!targetPath) return null;
  return buildFileLinkMetaFromTarget(targetPath, cwd);
}

function buildFileLinkMetaFromTarget(targetPath: string, cwd?: string): MarkdownFileLinkMeta {
  const { path, line, column } = splitFilePathPosition(targetPath);
  return {
    filePath: path,
    targetPath,
    displayPath: formatWorkspaceRelativePath(targetPath, cwd),
    workspaceRelativePath: workspaceRelativeFilePath(path, cwd),
    basename: fileBasename(path),
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
  };
}

const fileParser = unified().use(remarkParse).use([CHAT_REMARK_GFM]).freeze();

/**
 * Use the renderer's block boundaries, including Setext headings, list items
 * and both kinds of fences. An authored link owns its label, so inline code in
 * one is never a second file reference. Path lists keep their own text keys.
 */
export function markdownFileReferences(text: string, tree?: Root) {
  const inline: { key: number; offset: number; end: number; span: string }[] = [];
  const paths: { key: string; span: string }[] = [];
  function visit(node: Root | RootContent, item?: ListItem) {
    if (node.type === "link" || node.type === "linkReference") return;
    if (node.type === "inlineCode") {
      const start = node.position?.start.offset;
      const span = node.value.replace(/[ \t]*\r?\n[ \t]*/g, " ").trim();
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) return;
      // Chat passes its recovered tree. A list item may have positions from
      // a different parse, so carry its occurrence through to the renderer.
      // Standalone callers need the original offsets to slice raw spans.
      const key = tree ? inline.length : start;
      if (tree) {
        const data = (node.data ??= {});
        data.hProperties = { ...data.hProperties, dataInlineCode: String(key) };
      }
      // The viewer orders inline names alongside authored links by source
      // offset. Recovered items have synthetic positions, so look within
      // the original item if the position doesn't point at its code span.
      let offset = start;
      const from = item?.position?.start.offset;
      const to = item?.position?.end.offset;
      if (
        from !== undefined &&
        to !== undefined &&
        (start < from || end > to || text[start] !== "`")
      ) {
        const match = text.slice(from, to).indexOf(`\`${span}\``);
        offset = match < 0 ? from : from + match;
      }
      inline.push({ key, offset, end, span });
    } else if (node.type === "code") {
      const start = node.position?.start.offset;
      if (start === undefined || !/^(?:`{3,}|~{3,})/.test(text.slice(start, start + 3))) return;
      for (const span of pathListLines(node.value, node.lang ?? "") ?? []) {
        paths.push({ key: span, span });
      }
    } else if ("children" in node) {
      node.children.forEach((child) => visit(child, node.type === "listItem" ? node : item));
    }
  }
  if (text.includes("`") || text.includes("~~~")) visit(tree ?? fileParser.parse(text));
  return { inline, paths };
}

/** Raw span text before whitespace normalization, without the matching delimiters. */
export function inlineCodeSpans(text: string): string[] {
  return markdownFileReferences(text).inline.map(({ key, end }) => {
    let width = 0;
    while (text[key + width] === "`") width++;
    return text.slice(key + width, end - width);
  });
}

/** The paths of every fenced path list in a message, in order. */
export function fencedPathListLines(text: string): string[] {
  return markdownFileReferences(text).paths.map(({ span }) => span);
}

/** Every inline span outside fences, then the lines of fenced path lists. */
export function fileReferenceSpans(text: string): string[] {
  const { inline, paths } = markdownFileReferences(text);
  return [...inline, ...paths].map(({ span }) => span).filter(Boolean);
}

const MAX_CONTEXT_FOLDERS = 4;

/**
 * Folders outside the workspace that a thread's messages name files in or
 * name outright, the latest first. A reply that lists `icon-128.png` after an
 * earlier one put files in `~/Downloads/cws/` finds it there.
 */
export function threadFileFolders(texts: ReadonlyArray<string>, cwd?: string): string[] {
  const folders: string[] = [];
  for (const text of texts.toReversed()) {
    // Bare names cannot introduce a new folder outside the workspace.
    if (!/[/\\]/.test(text)) continue;
    const spans = expandedSpans(fileReferenceSpans(text)).toReversed();
    for (const span of spans) {
      const meta = resolveInlineCodeFileLinkMeta(span, cwd);
      if (!meta || meta.workspaceRelativePath !== null || !meta.filePath.startsWith("/")) continue;
      const folder = mayBeDirectory(meta)
        ? meta.filePath
        : meta.filePath.slice(0, meta.filePath.lastIndexOf("/"));
      if (folder.length <= 1 || folder === cwd || folders.includes(folder)) continue;
      folders.push(folder);
      if (folders.length === MAX_CONTEXT_FOLDERS) return folders;
    }
  }
  return folders;
}
