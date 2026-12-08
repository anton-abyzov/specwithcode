// Build with vp build --config apps/web/tests/machine-account-grid/vite.config.ts first.
// Supply the installed Playwright entry via STUDIO_PLAYWRIGHT_MODULE.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeAssert from "node:assert/strict";
const assert = NodeAssert.strict;
const { chromium } = await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
const root = NodePath.resolve(".artifacts/machine-account-grid/site");
const output = NodePath.resolve(
  process.env.MACHINE_ACCOUNT_GRID_OUTPUT ?? ".artifacts/machine-account-grid/evidence",
);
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
    res.writeHead(200, { "Content-Type": mime });
    res.end(await NodeFSP.readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const receipt = { headless: true, checks: [], screenshots: [] };
try {
  for (const [name, query, viewport] of [
    // The Usage sheet's content is about 1,050 px wide on a 1,440 px window.
    ["light-laptop", "", { width: 1100, height: 800 }],
    ["dark-laptop", "?theme=dark", { width: 1100, height: 800 }],
    ["claude-only", "?driver=claudeAgent", { width: 1100, height: 800 }],
  ]) {
    const page = await browser.newPage({ viewport });
    await page.goto(`${origin}/${query}`);
    const grid = page.locator("[data-account-grid]");
    await grid.waitFor();
    const rows = await page.locator("[data-account-grid-machine]").count();
    assert.equal(rows, 6, `${name}: six machines`);
    const box = await grid.boundingBox();
    // Six machines fit a laptop screen with room for the page's toolbar above.
    assert.ok(box.y + box.height <= viewport.height - 200, `${name}: fits (${box.height}px)`);
    const scrolls = await page
      .locator("[data-account-grid] [data-slot='table-container']")
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    assert.equal(scrolls, false, `${name}: no sideways scroll`);
    const text = await grid.innerText();
    assert.match(text, /out of reach, read/, `${name}: offline machine says when it was read`);
    assert.match(text, /a••••n@ex••••le\.com/, `${name}: masked account email`);
    const columns = await page.locator("[data-account-grid-table] thead th").count();
    if (name === "claude-only") {
      assert.equal(columns, 2, "filter keeps one provider column");
    } else {
      // Six providers with an account; OpenCode, Devin and Muse name none and are left out.
      assert.equal(columns, 7, `${name}: six provider columns`);
      assert.doesNotMatch(text, /OpenCode|Devin|Muse/, `${name}: agents with no account left out`);
      assert.match(text, /other accounts/, `${name}: use on earlier accounts is shown apart`);
      assert.match(
        text,
        /\$1,027\.03/,
        `${name}: an offline machine's use is its last known account's`,
      );
    }
    const file = NodePath.join(output, `${name}.png`);
    await grid.screenshot({ path: file });
    receipt.checks.push({ name, rows, height: Math.round(box.height) });
    receipt.screenshots.push(file);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
await NodeFSP.writeFile(
  NodePath.join(output, "receipt.json"),
  `${JSON.stringify(receipt, null, 2)}\n`,
);
console.log(JSON.stringify(receipt, null, 2));
