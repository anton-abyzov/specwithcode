// Headless screenshot of the open model dialog (increment 1775): the real
// AddOpenModelDialog over stand-in answers (main.tsx, mocks.tsx), with OpenRouter
// picked and a demo key typed so the model area shows. Build, then run:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/open-model-dialog/vite.config.ts
//   node apps/web/tests/open-model-dialog/verify.mjs /absolute/owned/report-dir [name-prefix]
// It writes <report-dir>/open-model-dialog-<name-prefix>.png (prefix default "after").
//
// Extending the stand-ins: vite.config.ts lists, per app module, the exports
// that come from mocks.tsx instead (everything else stays real). When the dialog
// imports something new that would reach a server, add the module and the names
// to `overrides` there and the stand-in to mocks.tsx. The model list is already
// covered: serverEnvironment.listOpenModels is the marker "listOpenModels", and
// useAtomCommand answers it from OPEN_MODELS in mocks.tsx. A prefix containing
// "invalid-key" types a key the stand-in refuses; "before" types a plain key and
// checks nothing; any other prefix also checks a second model.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const repo = NodePath.resolve(NodeURL.fileURLToPath(new URL(".", import.meta.url)), "../../../..");
const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.join(repo, "apps/server/package.json"))("playwright-core");
const site = NodePath.join(repo, ".artifacts/open-model-dialog/site");
const output = NodePath.resolve(
  process.argv[2] ?? NodePath.join(repo, ".artifacts/open-model-dialog/evidence"),
);
const prefix = process.argv[3] ?? "after";
await NodeFSP.mkdir(output, { recursive: true });
const MIME = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(site, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(site + NodePath.sep)) return void res.writeHead(403).end();
    const body = await NodeFSP.readFile(file);
    res.writeHead(200, { "Content-Type": MIME[NodePath.extname(file)] ?? "text/html" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.STUDIO_TEST_CHROMIUM ?? process.env.STUDIO_CHROME;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});
const page = await browser.newPage({
  viewport: { width: 1000, height: 820 },
  deviceScaleFactor: 2,
});
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
await page.goto(`${origin}/?theme=light`);
const tile = page.locator('[data-open-model-preset="openrouter"]');
await tile.waitFor({ timeout: 15_000 });
await tile.click();
const refused = prefix.includes("invalid-key");
await page
  .locator("#open-model-key")
  .fill(refused ? "sk-or-v1-invalid-key-000000" : "sk-or-v1-demo-key-0000000000");
// The dialog's open animation and the debounced model list request settle.
await page.waitForTimeout(1_200);
if (prefix !== "before" && !refused) {
  await page.locator('[data-open-model-option="z-ai/glm-5.4"] label').click();
  await page.waitForTimeout(200);
}
const file = NodePath.join(output, `open-model-dialog-${prefix}.png`);
await page.screenshot({ path: file });
const text = await page.evaluate(() => document.body.innerText);
console.log(JSON.stringify(text.split("\n").filter(Boolean).slice(0, 40)));
await browser.close();
server.close();
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`ok: ${file}`);
