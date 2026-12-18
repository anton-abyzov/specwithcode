export const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{max-width:48rem;margin:3rem auto;padding:0 1rem;font:1rem/1.6 system-ui;color:#202a36;overflow-wrap:anywhere}h1,h2{line-height:1.25}h2{margin-top:2rem;font-size:1.15rem}a{color:#174ea6}ul{padding-left:1.25rem}li{margin:.45rem 0}small{color:#526177;font-variant-numeric:tabular-nums}</style></head>
<body><main><small>Persi</small><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
}

type Listed = { path: string; size: number };
export const startPage = (entries: readonly Listed[]) =>
  entries.find((e) => e.path.toLowerCase() === "index.html")?.path;
export function indexPage(title: string, entries: readonly Listed[]) {
  if (startPage(entries)) return null;
  const folders = new Map<string, string[]>();
  for (const { path, size } of entries.toSorted((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )) {
    const slash = path.lastIndexOf("/");
    const folder = path.slice(0, slash + 1);
    const href = path.split("/").map(encodeURIComponent).join("/");
    const links = folders.get(folder) ?? [];
    links.push(
      `<li><a href="./${escapeHtml(href)}">${escapeHtml(path.slice(slash + 1))}</a> <small>${size.toLocaleString("en-US")} bytes</small></li>`,
    );
    folders.set(folder, links);
  }
  return page(
    title,
    [...folders.keys()]
      .sort()
      .map(
        (folder) =>
          `<h2>${escapeHtml(folder || "Files")}</h2><ul>${folders.get(folder)!.join("")}</ul>`,
      )
      .join(""),
  );
}
