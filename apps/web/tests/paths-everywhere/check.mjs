// Headless check: file paths in a chat reply open, name their machine, say when it is
// offline, and say "File not found on <machine>" with an "Open from <machine>" way out.
//   vp build --config apps/web/tests/paths-everywhere/vite.config.ts
//   [UI_EVIDENCE_DIR=<folder>] [CHROME=<browser binary>] node apps/web/tests/paths-everywhere/check.mjs
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import * as kit from "../design-workspace/live/kit.mjs";

const root = NodePath.join(kit.repoRoot, ".artifacts/paths-everywhere/site");
const evidence = NodePath.resolve(
  process.env.UI_EVIDENCE_DIR ??
    NodePath.join(kit.repoRoot, ".artifacts/paths-everywhere/evidence"),
);
NodeFS.mkdirSync(evidence, { recursive: true });
kit.assert(NodeFS.existsSync(NodePath.join(root, "index.html")), "build the fixture first");

const MIME = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = NodeHttp.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = NodePath.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
  if (!file.startsWith(`${root}${NodePath.sep}`) || !NodeFS.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[NodePath.extname(file)] ?? "text/html" });
  res.end(NodeFS.readFileSync(file));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const { chromium } = await kit.loadPlaywright();
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
});
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, ...(detail ? { detail } : {}) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}
const errors = [];
const missing = new Set();

async function open(query) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  kit.watchErrors(page, query || "local", errors);
  page.on("response", (response) => {
    if (response.status() === 404) missing.add(new URL(response.url()).pathname);
  });
  await page.goto(`${origin}/${query}`);
  await page.locator("a.chat-markdown-file-link").first().waitFor({ timeout: 15000 });
  return page;
}
const chip = (page, name) => page.locator("a.chat-markdown-file-link", { hasText: name });
const chipLabels = (page) => page.locator("a.chat-markdown-file-link").allInnerTexts();
const shot = (page, name) => page.screenshot({ path: NodePath.join(evidence, name) });

// 1. This machine: prose, `~/` and backtick paths are chips; a prose path opens in the viewer.
{
  const page = await open("");
  const labels = await chipLabels(page);
  check("three chips: prose, ~/ and backticks", labels.length === 3, labels.join(" | "));
  check(
    "no machine named on this machine",
    labels.every((label) => !/Office Mac|Studio Mac/.test(label)),
    labels.join(" | "),
  );
  await shot(page, "1-chat-path-chips.png");
  await chip(page, "summary.md").click();
  await page.getByText("The gallery, scripts and posts for the launch.").first().waitFor();
  check("a prose path opens in the viewer", true);
  await shot(page, "2-prose-path-opened.png");
  await page.close();
}

// 2. A file this machine lacks: "File not found on Studio Mac", with the path and "Open from Office Mac".
{
  const page = await open("");
  await chip(page, "edl.json").click();
  const notFound = page.getByText("File not found on Studio Mac").first();
  await notFound.waitFor({ timeout: 10000 });
  const body = await page.locator("body").innerText();
  check(
    "names the machine and the path",
    body.includes(
      "/Users/you/Projects/umb/.specweave/increments/0042-launch/reports/scripts/edl.json",
    ),
  );
  const openFrom = page.getByRole("button", { name: "Open from Office Mac" });
  await openFrom.waitFor({ timeout: 10000 });
  check("offers the machine that has it", true);
  await shot(page, "3-file-not-found-open-from.png");
  await openFrom.click();
  await page.getByText('"clips"').first().waitFor({ timeout: 10000 });
  check("opens it read-only from that machine", true);
  // The thread's panel reads the thread's machine, so it is not offered for this file.
  check(
    "no Open in panel for a file from another machine",
    (await page.getByRole("button", { name: "Open in panel" }).count()) === 0,
  );
  await shot(page, "4-opened-from-office-mac.png");
  await page.close();
}

// 3. A thread on another machine: chips name it and open from it.
{
  const page = await open("?thread=office");
  const labels = await chipLabels(page);
  check(
    "chips name the other machine",
    labels.every((label) => label.includes("on Office Mac")),
    labels.join(" | "),
  );
  await shot(page, "5-chips-on-office-mac.png");
  await chip(page, "plan.md").click();
  await page.getByText("Record").first().waitFor();
  check("opens a file from the other machine", true);
  await page.close();
}

// 4. That machine offline: the chip says so, and a click says it in plain words.
{
  const page = await open("?thread=office&offline=1");
  const labels = await chipLabels(page);
  check(
    "chips say the machine is offline",
    labels.every((label) => label.includes("Office Mac, offline")),
    labels.join(" | "),
  );
  await chip(page, "summary.md").click();
  await page.getByText("Office Mac is offline").first().waitFor({ timeout: 10000 });
  check("a click says the machine is offline", true);
  await shot(page, "6-office-mac-offline.png");
  await page.close();
}

// The fixture serves only the built app: a 404 for an app API or asset route
// (the environment probe, signed file URLs) is the missing server, not a fault here.
const appRoutes = [...missing].filter(
  (path) => !/^\/(?:api|assets|attachments|\.well-known)\//.test(path),
);
console.log(`404s: ${[...missing].join(", ") || "none"}`);
check(
  "no page errors",
  appRoutes.length === 0 && errors.every((error) => error.includes("404 (Not Found)")),
  [...errors.filter((error) => !error.includes("404")), ...appRoutes].join("\n"),
);
await browser.close();
server.close();
NodeFS.writeFileSync(
  NodePath.join(evidence, "receipt.json"),
  `${JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2)}\n`,
);
const failed = results.filter((result) => !result.ok);
console.log(failed.length === 0 ? "all checks passed" : `${failed.length} check(s) failed`);
process.exit(failed.length === 0 ? 0 : 1);
