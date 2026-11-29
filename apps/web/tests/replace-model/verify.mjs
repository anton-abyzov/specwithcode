// Headless only: drives the production Replace a model dialog in Chromium.
// node apps/web/tests/replace-model/verify.mjs <evidence dir>
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

process.env.PWDEBUG = "0";
const require = NodeModule.createRequire(NodePath.resolve("apps/server/package.json"));
const { chromium } = require("playwright-core");

const root = NodePath.resolve(".artifacts/replace-model/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/replace-model/evidence");
await NodeFSP.mkdir(output, { recursive: true });
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(`${root}${NodePath.sep}`)) return void res.writeHead(403).end();
    const mime = file.endsWith(".js")
      ? "text/javascript"
      : file.endsWith(".css")
        ? "text/css"
        : "text/html";
    res.writeHead(200, { "Content-Type": mime }).end(await NodeFSP.readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const errors = [];
const results = [];
try {
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({
      viewport: { width: 1100, height: 1000 },
      deviceScaleFactor: 2,
      colorScheme: theme,
      reducedMotion: "reduce",
    });
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${origin}/?theme=${theme}`);
    const offer = page.getByRole("status");
    await offer.waitFor();
    const offerText = await offer.innerText();
    NodeAssert.match(offerText, /GPT-6\.2 Sol is out\. 2 rows still name GPT-6\.1 Sol\./);
    await page.screenshot({ path: NodePath.join(output, `offer-${theme}.png`) });
    await offer.getByRole("button", { name: "Replace…" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    const preview = dialog.getByRole("list", { name: "Preview" });
    await preview.waitFor();
    const m5 = await preview.locator('[data-machine="M5"]').innerText();
    const m4 = await preview.locator('[data-machine="m4"]').innerText();
    const win = await preview.locator('[data-machine="win"]').innerText();
    NodeAssert.match(m5, /2 rows change/);
    NodeAssert.match(m5, /Daily, machine list, #2: GPT-6\.1 Sol → GPT-6\.2 Sol/);
    NodeAssert.match(m5, /Daily, project specweave, #2: GPT-6\.1 Sol → GPT-6\.2 Sol/);
    NodeAssert.match(m4, /1 row changes/);
    NodeAssert.match(
      m4,
      /Review, machine list, #1: kept, its source here does not list the new model/,
    );
    NodeAssert.match(win, /Applies when win next connects to this app\./);
    await page.screenshot({ path: NodePath.join(output, `preview-${theme}.png`) });
    results.push({ theme, offerText, m5, m4, win });
    if (theme === "light") {
      // The real Select: pick another target and back, then "Only M5".
      await dialog.getByRole("combobox", { name: "With" }).click();
      await page.getByRole("option", { name: "Claude Sonnet 5.5" }).click();
      const sonnet = await preview.locator('[data-machine="m4"]').innerText();
      NodeAssert.match(
        sonnet,
        /Daily, machine list, #1: GPT-6\.1 Sol → Claude Sonnet 5\.5|Daily, machine list, #1: kept/,
      );
      await dialog.getByRole("combobox", { name: "With" }).click();
      await page.getByRole("option", { name: "GPT-6.2 Sol" }).click();
      await dialog.getByRole("radio", { name: /Only M5/ }).click();
      NodeAssert.equal(await preview.locator('[data-machine="m4"]').count(), 0);
      await dialog.getByRole("radio", { name: "Every machine" }).click();
      await dialog.getByRole("button", { name: "Replace", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      const writes = await page.evaluate(() => window.__writes);
      NodeAssert.deepEqual(
        writes[0].serverWrites.map((write) => write.environmentId),
        ["M5", "m4"],
      );
      results.push({
        writes: writes[0].serverWrites.map((write) => ({
          environmentId: write.environmentId,
          keys: Object.keys(write.patch),
        })),
      });
      await offer.getByRole("button", { name: "Replace…" }).click();
      await page.getByRole("dialog").waitFor();
      const waiting = await page.getByRole("dialog").innerText();
      NodeAssert.match(waiting, /Waiting for a machine/);
      NodeAssert.match(waiting, /GPT-6\.1 Sol → GPT-6\.2 Sol: win/);
      await page.screenshot({ path: NodePath.join(output, `waiting-${theme}.png`) });
    }
    await page.close();
  }
  NodeAssert.deepEqual(errors, []);
  await NodeFSP.writeFile(NodePath.join(output, "results.json"), JSON.stringify(results, null, 2));
  console.log("replace-model fixture: ok", output);
} finally {
  await browser.close();
  server.close();
}
