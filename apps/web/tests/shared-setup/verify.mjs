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
        NodeAssert.match(
          text,
          /Complex: adds GPT-6 Astra \(Codex\); removes GPT-6 Astra \(GitHub Copilot\)/,
        );
        NodeAssert.match(text, /Share M5's setup with every machine/);
      } else {
        NodeAssert.match(text, /One model setup on all your machines/);
        NodeAssert.match(text, /GPT-6 Astra \(Codex\) is skipped on this machine, signed out here/);
        NodeAssert.match(text, /Behind/);
        NodeAssert.match(text, /Own setup for Review/);
      }
      await card.screenshot({ path: NodePath.join(output, `${state}-${theme}.png`) });
      await page.close();
    }
  NodeAssert.deepEqual(errors, []);
  console.log(`ok: 4 screenshots in ${output}`);
} finally {
  await browser.close();
  server.close();
}
