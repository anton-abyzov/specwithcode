/** The trusted wrapper and the untrusted page are different documents. */
const common = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "x-dns-prefetch-control": "off",
};

export const appAncestors = (devOrigins: readonly string[]) => {
  const allowed = new Set(["'self'", "studio://app", "studio-dev://app"]);
  for (const candidate of devOrigins) {
    const parsed = URL.parse(candidate);
    if (parsed && /^https?:$/.test(parsed.protocol) && parsed.origin === candidate) {
      allowed.add(parsed.origin);
    }
  }
  return [...allowed].join(" ");
};

export const pageHeaders = (scripts: boolean, ancestors: string) => ({
  ...common,
  vary: "Sec-Fetch-Dest",
  "content-security-policy": [
    scripts ? "sandbox allow-scripts" : "sandbox",
    "default-src 'none'",
    scripts ? "script-src 'unsafe-inline'" : "script-src 'none'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "media-src data: blob:",
    "font-src data:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "frame-ancestors " + ancestors,
  ].join("; "),
});

export const wrapperHeaders = (inner: URL, ancestors: string) => ({
  ...common,
  "content-security-policy": [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "frame-src " + inner.origin + inner.pathname,
    "frame-ancestors " + ancestors,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; "),
});

export const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export const wrapperDocument = (title: string, inner: URL, scripts: boolean) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>html,body,iframe{display:block;border:0;margin:0;width:100%;height:100%}</style></head><body><iframe title="${escapeHtml(title)}" sandbox="${scripts ? "allow-scripts" : ""}" referrerpolicy="no-referrer" src="${escapeHtml(inner.pathname)}"></iframe></body></html>`;
