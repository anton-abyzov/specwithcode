// Build first: node node_modules/vite-plus/bin/vp build --config apps/web/tests/account-identity/vite.config.ts
// Then: node apps/web/tests/account-identity/shoot.mjs /absolute/out-dir prefix
// Always headless; serves the built fixture only, every other request aborted. Fictional data.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const { mkdir, readFile } = NodeFSP;
const { extname, join, resolve, sep } = NodePath;
const { chromium } = NodeModule.createRequire(resolve("apps/server/package.json"))(
  "playwright-core",
);
const root = resolve(".artifacts/account-identity/site");
const output = resolve(process.argv[2] ?? ".artifacts/account-identity/evidence");
const prefix = process.argv[3] ?? "banner";
await mkdir(output, { recursive: true });
const MIME = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(root + sep)) return void res.writeHead(403).end();
    res
      .writeHead(200, { "Content-Type": MIME[extname(file)] ?? "text/html" })
      .end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.route("**/*", (r) =>
    r.request().url().startsWith(origin) ? r.continue() : r.abort(),
  );
  for (const theme of ["dark", "light"]) {
    for (const width of [260, 220]) {
      await page.setViewportSize({ width: width + 40, height: 600 });
      await page.goto(`${origin}/?theme=${theme}&width=${width}`);
      const ready = page.locator("[data-fixture-ready]");
      await ready.waitFor();
      const overflow = await page.evaluate(() => {
        const banner = document.querySelector("[data-quota-alert-banner]");
        return banner.scrollWidth > banner.clientWidth + 1;
      });
      const html = await page.content();
      if (/adalovelace|jane\.doe/.test(html)) throw new Error("full address in the page");
      await ready.screenshot({ path: join(output, `${prefix}-${theme}-${width}.png`) });
      console.log(theme, width, "overflow:", overflow);
      console.log(await page.locator("[data-quota-alert-banner]").innerText());
      // Hover the first account: its tooltip, as the hosted app shows it.
      await page.locator("[data-quota-alert-account]").first().hover();
      const tip = page.locator("[data-side]").filter({ hasText: "signed in on" }).first();
      await tip.waitFor({ timeout: 3000 }).catch(() => undefined);
      console.log("tooltip:", (await tip.count()) ? await tip.innerText() : "(none)");
      if (theme === "dark" && width === 260) {
        await page.setViewportSize({ width: width + 200, height: 600 });
        await page.screenshot({
          path: join(output, `${prefix}-tooltip.png`),
          clip: { x: 0, y: 0, width: 320, height: 210 },
        });
      }
      await page.mouse.move(0, 0);
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
