import type { ShareBundleEntry, ShareBundleOrigin } from "@specweave-studio/contracts";
import { escapeHtml } from "../artifactSnapshots/snapshotPolicy.ts";
import { bundleType } from "./bundleTypes.ts";

export interface Viewing {
  /** Absolute, trusted prefixes without a trailing slash. */
  wrapper: string;
  files: string;
  /** Omit on a link. */
  appAncestors?: string;
  origin: ShareBundleOrigin;
  runScripts: boolean;
  permission: "view" | "copy";
}
export const scriptsOn = (view: Viewing) => view.origin === "own" || view.runScripts;
const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
export const openAddress = (view: Viewing, path: string) =>
  view.wrapper + "/?open=" + encodePath(path);
export function entryDestination(dest: string | undefined) {
  if (dest === "document") return 302;
  if (!dest || ["worker", "sharedworker", "serviceworker", "object", "embed"].includes(dest))
    return 403;
  return 200;
}
export const commonHeaders = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "private, no-store, no-transform",
  "x-robots-tag": "noindex, nofollow",
  vary: "Sec-Fetch-Dest",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "x-dns-prefetch-control": "off",
};
export function wrapperHeaders(view: Viewing) {
  return {
    ...commonHeaders,
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": [
      "default-src 'none'",
      "style-src 'unsafe-inline'",
      "frame-src " + view.files + "/f/",
      "frame-ancestors " + (view.appAncestors ?? "'none'"),
      "base-uri 'none'",
      "form-action 'none'",
    ].join("; "),
  };
}
export function entryHeaders(view: Viewing, type: ReturnType<typeof bundleType>) {
  const prefix = view.files + "/f/";
  const media = prefix + " data: blob:";
  const scripts = scriptsOn(view);
  const ancestors = "frame-ancestors " + (view.appAncestors ?? "'self'");
  const directives = type.svg
    ? [
        "sandbox",
        "default-src 'none'",
        "style-src 'unsafe-inline'",
        "img-src data:",
        "base-uri 'none'",
        "form-action 'none'",
        ancestors,
      ]
    : [
        scripts ? "sandbox allow-scripts" : "sandbox",
        "default-src 'none'",
        scripts ? "script-src " + prefix + " 'unsafe-inline'" : "script-src 'none'",
        "style-src " + prefix + " 'unsafe-inline'",
        "img-src " + media,
        "media-src " + media,
        "font-src " + media,
        "connect-src " + prefix,
        "form-action 'none'",
        "base-uri 'none'",
        "frame-src 'none'",
        "worker-src 'none'",
        "object-src 'none'",
        ancestors,
      ];
  return {
    ...commonHeaders,
    "content-security-policy": directives.join("; "),
    "access-control-allow-origin": "null",
    "content-type": type.contentType,
    "content-disposition": type.disposition,
  };
}
type Row = Pick<ShareBundleEntry, "path">;
const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
export function byFolder(a: Row, b: Row) {
  const left = folder(a.path),
    right = folder(b.path);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Stream folder-ordered rows. Only the iframe ever sees the unlocked prefix. */
export function* wrapperDocument(
  view: Viewing,
  title: string,
  entries: Iterable<Row>,
  open: string,
) {
  const scripts = scriptsOn(view);
  yield `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{margin:0;display:flex;height:100vh}nav{width:25%;overflow:auto;overflow-wrap:anywhere}iframe{flex:1;border:0}</style></head><body><nav><h1>${escapeHtml(title)}</h1>`;
  let previous: string | undefined;
  for (const { path } of entries) {
    const current = folder(path);
    if (current !== previous) {
      if (previous !== undefined) yield "</ul>";
      yield "<h2>" + escapeHtml(current || "/") + "</h2><ul>";
      previous = current;
    }
    const name = escapeHtml(path.slice(current.length));
    const type = bundleType(path, scripts, view.permission);
    yield type.allowed
      ? `<li><a href="${escapeHtml(openAddress(view, path))}">${name}</a></li>`
      : `<li>${name} (${type.disposition === "attachment" ? "not shown on a view link" : "scripts off"})</li>`;
  }
  if (previous !== undefined) yield "</ul>";
  yield `</nav><iframe title="${escapeHtml(open)}" sandbox="${scripts ? "allow-scripts" : ""}" referrerpolicy="no-referrer" src="${escapeHtml(view.files + "/f/" + encodePath(open))}"></iframe></body></html>`;
}
