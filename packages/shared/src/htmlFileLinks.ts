/**
 * Where a local HTML page (a report, a gallery) may reach for the files it
 * names: pictures and video it embeds, and files it links. One rule, read by
 * the server when it signs media and by the app when a reader clicks a link.
 *
 * The scope is the page's own folder. A page inside an increment's reports
 * (`.specweave/increments/<id>/reports/…`) may reach the whole `reports/`
 * tree of that increment, so a gallery in `reports/gallery/` can play the
 * clips in `reports/out/`. Nothing above it.
 *
 * Paths are plain strings in the host's form, POSIX or Windows; no Node path
 * module, so the browser and the server read them the same way.
 */

const INCREMENT_REPORTS = /[\\/]\.specweave[\\/]increments[\\/][^\\/]+[\\/]reports(?=[\\/])/g;

function separatorOf(path: string): "/" | "\\" {
  return /^[A-Za-z]:\\/.test(path) || (path.includes("\\") && !path.includes("/")) ? "\\" : "/";
}

function parentFolder(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (cut < 0) return path;
  // `/a.html` and `C:\a.html` keep their root.
  if (cut === 0) return path.slice(0, 1);
  if (cut === 2 && /^[A-Za-z]:/.test(path)) return path.slice(0, 3);
  return path.slice(0, cut);
}

/** The folder a page at `htmlFilePath` may reach: its increment `reports/` folder, or its own. */
export function htmlFileLinkScope(htmlFilePath: string): string {
  let reports: string | undefined;
  for (const match of htmlFilePath.matchAll(INCREMENT_REPORTS)) {
    reports = htmlFilePath.slice(0, match.index + match[0].length);
  }
  return reports ?? parentFolder(htmlFilePath);
}

function comparable(path: string, windows: boolean): string {
  return windows ? path.replace(/\//g, "\\").toLowerCase() : path;
}

/** Whether `filePath` (absolute, normalized) is below `scope`. The scope itself is not. */
export function isInsideHtmlFileLinkScope(filePath: string, scope: string): boolean {
  const windows = separatorOf(scope) === "\\";
  const file = comparable(filePath, windows);
  const root = comparable(scope, windows).replace(/[\\/]+$/, "");
  const separator = windows ? "\\" : "/";
  return file.length > root.length + 1 && file.startsWith(`${root}${separator}`);
}

/** `a/./b/../c` to `a/c`; null when `..` climbs above the root. */
function normalizeSegments(path: string, separator: "/" | "\\"): string | null {
  const windows = separator === "\\";
  const unified = windows ? path.replace(/\//g, "\\") : path;
  const drive = windows ? (/^[A-Za-z]:/.exec(unified)?.[0] ?? "") : "";
  const rest = unified.slice(drive.length);
  if (!rest.startsWith(separator)) return null;
  const out: string[] = [];
  for (const segment of rest.split(separator)) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(segment);
  }
  return `${drive}${separator}${out.join(separator)}`;
}

export type HtmlFileLinkTarget =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "outside"; readonly path: string }
  | { readonly kind: "invalid" };

const MAX_LINK_LENGTH = 4096;

/**
 * The local file a page's link names, resolved against the page's own path,
 * and whether it is inside the page's scope. Takes the `href` exactly as the
 * page wrote it: relative (`../scripts/edl.json`), absolute (`/Users/…`,
 * `C:\…`) or a `file:` URL. Query and fragment are dropped. Anything with
 * another scheme, a network host, a control character or `~` is invalid.
 */
export function resolveHtmlFileLink(href: string, htmlFilePath: string): HtmlFileLinkTarget {
  const trimmed = href.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_LINK_LENGTH) return { kind: "invalid" };
  // oxlint-disable-next-line no-control-regex -- refusing control characters is the point.
  if (/[\u0000-\u001f\u007f]/.test(trimmed) || trimmed.startsWith("#")) return { kind: "invalid" };
  const separator = separatorOf(htmlFilePath);
  const windows = separator === "\\";
  let raw: string;
  if (/^file:/i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return { kind: "invalid" };
    }
    if (url.host !== "" && url.host !== "localhost") return { kind: "invalid" };
    raw = url.pathname;
    if (windows) raw = raw.replace(/^\/([A-Za-z]:)/, "$1");
  } else if (windows && /^[A-Za-z]:[\\/]/.test(trimmed)) {
    raw = trimmed;
  } else if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed) || trimmed.startsWith("//")) {
    return { kind: "invalid" };
  } else {
    raw = trimmed.split(/[?#]/, 1)[0] ?? "";
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return { kind: "invalid" };
  }
  // oxlint-disable-next-line no-control-regex -- an encoded control character is refused too.
  if (decoded.length === 0 || /[\u0000-\u001f\u007f]/.test(decoded) || decoded.startsWith("~"))
    return { kind: "invalid" };
  if (decoded.startsWith("\\\\")) return { kind: "invalid" };
  const absolute = windows ? /^[A-Za-z]:[\\/]/.test(decoded) : decoded.startsWith("/");
  if (!absolute && windows && decoded.startsWith("\\")) return { kind: "invalid" };
  const joined = absolute ? decoded : `${parentFolder(htmlFilePath)}${separator}${decoded}`;
  const path = normalizeSegments(joined, separator);
  if (path === null) return { kind: "invalid" };
  return isInsideHtmlFileLinkScope(path, htmlFileLinkScope(htmlFilePath))
    ? { kind: "file", path }
    : { kind: "outside", path };
}

/** What a file page's link script posts for a local link; the relay forwards only this shape. */
export const HTML_FILE_OPEN_LINK_METHOD = "specwithcode/open-file-link";

/** A file page's local link request, or undefined: `{id, href}` with the href as the page wrote it. */
export function readHtmlFileLinkRequest(
  data: unknown,
): { readonly id: string; readonly href: string } | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, id, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== HTML_FILE_OPEN_LINK_METHOD || typeof id !== "string")
    return undefined;
  const href =
    typeof params === "object" && params !== null ? (params as { href?: unknown }).href : undefined;
  return typeof href === "string" && href.length > 0 && href.length <= MAX_LINK_LENGTH
    ? { id, href }
    : undefined;
}
