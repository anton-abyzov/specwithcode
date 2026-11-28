// Headless check that a remote-only project named like another names its machines once.
// Usage: node apps/web/tests/sidebar-stable-order/namesake.mjs <evidence-dir> [--site DIR] [--baseline]
// Build first: vp build --config apps/web/tests/sidebar-stable-order/vite.config.ts
import * as NodeAssert from "node:assert/strict";
import * as NodeHttp from "node:http";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
const assert = NodeAssert.default;
const { resolve, extname, join } = NodePath;
const { readFile, mkdir, writeFile } = NodeFSP;
const homedir = NodeOS.homedir;
process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = NodeModule.createRequire(import.meta.url)(
  process.env.STUDIO_PLAYWRIGHT_MODULE ||
    join(
      homedir(),
      ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright",
    ),
);
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const baseline = args.includes("--baseline");
const site = resolve(option("--site") || ".artifacts/sidebar-stable-order/site");
const output = resolve(
  args[0] && !args[0].startsWith("--") ? args[0] : ".artifacts/sidebar-stable-order/namesake",
);
await mkdir(output, { recursive: true });
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = resolve(site, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(site + "/")) throw Error("path");
    res.setHeader(
      "content-type",
      { ".js": "text/javascript", ".css": "text/css", ".html": "text/html" }[extname(file)] ||
        "application/octet-stream",
    );
    res.end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.STUDIO_CHROMIUM_EXECUTABLE ||
    join(
      homedir(),
      "Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell",
    ),
});
const receipt = { headless: true, baseline, cases: [] };
try {
  for (const [width, height, theme] of [
    [1280, 900, "light"],
    [1280, 900, "dark"],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(
      `http://127.0.0.1:${server.address().port}/?theme=${theme}&live=off&scenario=namesake`,
    );
    await page.locator("[data-project-elsewhere]").waitFor();
    const rows = await page.locator(".sws-project-row").evaluateAll((items) =>
      items.map((item) => ({
        name: item.querySelector(".sws-side-row-label")?.textContent ?? "",
        hint: item.querySelector(".sws-side-row-namesake")?.textContent ?? null,
        chip: item.querySelector("[data-project-elsewhere]")?.textContent ?? null,
      })),
    );
    const remote = rows.find((row) => row.chip !== null);
    if (!baseline) {
      assert.ok(remote, "the remote-only row has its machine chip");
      assert.equal(remote.hint, null, `no grey machine repeat: ${JSON.stringify(remote)}`);
    }
    await page
      .locator("aside")
      .first()
      .screenshot({ path: join(output, `${width}-${theme}.png`) });
    assert.deepEqual(errors, []);
    receipt.cases.push({ width, theme, rows, errors });
    await page.close();
  }
  await writeFile(join(output, "receipt.json"), JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt, null, 2));
} finally {
  await browser.close();
  server.close();
}
