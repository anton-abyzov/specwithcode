// Headless only: renders the production shared model setup card and saves screenshots.
// node apps/web/tests/shared-setup/verify.mjs <evidence dir>
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

process.env.PWDEBUG = "0";
const require = NodeModule.createRequire(NodePath.resolve("apps/server/package.json"));
const { chromium } = require("playwright-core");

const root = NodePath.resolve(".artifacts/shared-setup/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/shared-setup/evidence");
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
try {
  for (const state of ["choice", "status"])
    for (const theme of ["light", "dark"]) {
      const page = await browser.newPage({
        viewport: { width: 900, height: 900 },
        deviceScaleFactor: 2,
        colorScheme: theme,
        reducedMotion: "reduce",
      });
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.goto(`${origin}/?theme=${theme}&state=${state}`);
      const card = page.locator("section").first();
      await card.waitFor();
      const text = await card.innerText();
      if (state === "choice") {
        NodeAssert.match(text, /Use one model setup on all your machines/);
        NodeAssert.match(text, /Share M5's setup with every machine/);
        // Collapsed (1732): chips with counts, no model name and no raw source id.
        const m4 = page.locator('[data-machine="m4"]');
        const collapsed = await m4.innerText();
        NodeAssert.match(collapsed, /What M5's setup changes on m4:/);
        NodeAssert.match(collapsed, /Never continue on\s*(adds\s*)?\+4\s*(removes\s*)?−9/);
        NodeAssert.doesNotMatch(collapsed, /Closest to this machine/);
        NodeAssert.match(
          await page.locator('[data-machine="m1"]').innerText(),
          /Closest to this machine[\s\S]*Advisor\s*Off → On/,
        );
        NodeAssert.match(collapsed, /Added rows that cannot run on m4: 4/);
        NodeAssert.doesNotMatch(text, /Gemini 4 Neon|acpRegistry|gpt-|reorder/);
        await card.screenshot({ path: NodePath.join(output, `${state}-${theme}.png`) });
        // Expanded: display names from the machine that has the source, exclusions still closed.
        await m4.getByRole("button", { name: "Show changes" }).click();
        const open = await m4.innerText();
        NodeAssert.match(open, /Gemini 4 Neon \(Copilot Enterprise \(abycrash\)\)/);
        NodeAssert.match(open, /Skipped on m4: its source is not set up/);
        NodeAssert.match(open, /Skipped on m4: this source has another id there/);
        NodeAssert.doesNotMatch(open, /acpRegistry|gemini-4-neon|gpt-5-mini/);
        await card.screenshot({ path: NodePath.join(output, `${state}-open-${theme}.png`) });
        await m4.locator('[data-list="excluded"] [data-group="removed"] button').click();
        NodeAssert.match(await m4.innerText(), /gpt-5-mini/);
        await page.close();
        continue;
      } else {
        NodeAssert.match(text, /One model setup on all your machines/);
        NodeAssert.match(text, /GPT-6 Astra \(Codex\) is skipped on this machine, signed out here/);
        NodeAssert.match(text, /Behind/);
        NodeAssert.match(text, /Own setup for Review/);
      }
      await card.screenshot({ path: NodePath.join(output, `${state}-${theme}.png`) });
      await page.close();
    }
  // A narrow window (1732 AC-07): nothing wider than the page, collapsed or open.
  const narrow = await browser.newPage({
    viewport: { width: 420, height: 900 },
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  });
  narrow.on("pageerror", (error) => errors.push(String(error)));
  await narrow.goto(`${origin}/?state=choice&width=narrow`);
  const narrowCard = narrow.locator("section").first();
  await narrowCard.waitFor();
  const fits = () =>
    narrow.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
  NodeAssert.equal(await fits(), true);
  await narrowCard.screenshot({ path: NodePath.join(output, "choice-narrow.png") });
  const closed = narrow.getByRole("button", { name: "Show changes" });
  while ((await closed.count()) > 0) await closed.first().click();
  NodeAssert.equal(await fits(), true);
  await narrowCard.screenshot({ path: NodePath.join(output, "choice-narrow-open.png") });
  await narrow.close();
  NodeAssert.deepEqual(errors, []);
  console.log(`ok: 8 screenshots in ${output}`);
} finally {
  await browser.close();
  server.close();
}
