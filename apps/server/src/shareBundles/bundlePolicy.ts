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
export function attachment(name: string) {
  const leaf = name.slice(name.lastIndexOf("/") + 1).toWellFormed();
  const ascii = leaf.replace(/[^ -~]|["\\]/gu, "_");
  const extended = encodeURIComponent(leaf).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${extended}`;
}
export const refusalHeaders = {
  ...commonHeaders,
  "content-security-policy": "sandbox; default-src 'none'",
};
export function entryHeaders(view: Viewing, type: ReturnType<typeof bundleType>, path: string) {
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
    "content-disposition": type.disposition === "attachment" ? attachment(path) : "inline",
  };
}
type Row = Pick<ShareBundleEntry, "path">;
const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
export function byFolder(a: Row, b: Row) {
  const left = folder(a.path),
    right = folder(b.path);
  return left < right ? -1 : left > right ? 1 : 0;
}

// Isolation protects adjacent text. Make directional controls visible too,
// so an override cannot reverse the extension within the label itself.
const label = (value: string) =>
  escapeHtml(
    value.replace(
      /\p{Bidi_Control}/gu,
      (c) => "[U+" + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0") + "]",
    ),
  );

/** Stream folder-ordered rows. Only the iframe ever sees the unlocked prefix. */
export function* wrapperDocument(
  view: Viewing,
  title: string,
  entries: Iterable<Row>,
  open: string,
) {
  const scripts = scriptsOn(view);
  yield `<!doctype html><html><head><meta charset="utf-8"><title>${label(title)}</title><style>
body{margin:0;height:100vh;display:grid;grid-template-columns:clamp(13rem,25%,19rem) minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
nav{overflow:auto;overflow-wrap:anywhere;padding:12px;background:#f8fafc;border-right:1px solid #d8dee7;color:#475569;font:14px/1.4 system-ui,sans-serif;scroll-padding:6px}
h1,h2{margin:0 6px;color:#172033}
h1{font-size:16px}
h2{margin-top:6px;margin-bottom:4px;font-size:13px;font-weight:600}
ul{list-style:none;padding:0;margin:0}
li{padding:4px 6px}
a{display:block;margin:-4px -6px;padding:4px 6px;color:#244ea0;text-decoration:none;border-radius:4px}
a:hover,a:focus-visible{background:#e5edff;text-decoration:underline}
a:focus-visible{outline:2px solid #244ea0;outline-offset:-2px}
iframe{width:100%;height:100%;min-width:0;min-height:0;border:0}
@media(max-width:640px){
  body{grid-template-columns:minmax(0,1fr);grid-template-rows:min(36vh,14rem) minmax(0,1fr)}
  nav{border-right:0;border-bottom:1px solid #d8dee7;padding:8px 12px}
}
</style></head><body><nav><h1><bdi>${label(title)}</bdi></h1>`;
  if (view.appAncestors === undefined && view.permission === "copy") {
    const link = view.wrapper + "/";
    yield `<p><a href="${escapeHtml(link + "zip")}">Download zip</a></p><p><a href="studio://app/share?link=${encodeURIComponent(link)}">Open in Persi</a></p>`;
  }
  let previous: string | undefined;
  for (const { path } of entries) {
    const current = folder(path);
    if (current !== previous) {
      if (previous !== undefined) yield "</ul>";
      yield "<h2><bdi>" + label(current || "/") + "</bdi></h2><ul>";
      previous = current;
    }
    const name = "<bdi>" + label(path.slice(current.length)) + "</bdi>";
    const type = bundleType(path, scripts, view.permission);
    yield type.allowed
      ? `<li><a href="${escapeHtml(openAddress(view, path))}">${name}</a></li>`
      : `<li>${name} (${type.disposition === "attachment" ? "not shown on a view link" : "scripts off"})</li>`;
  }
  if (previous !== undefined) yield "</ul>";
  // An iframe sandbox attribute persists across in-frame navigation and blanks
  // PDFs reached by relative links from HTML entries. Containment comes from
  // each response's CSP sandbox and the wrapper's path-pinned frame-src.
  // The browser PDF viewer runs outside that sandbox, so PDF links open on click.
  yield `</nav><iframe title="${label(open)}" referrerpolicy="no-referrer" src="${escapeHtml(view.files + "/f/" + encodePath(open))}"></iframe></body></html>`;
}
