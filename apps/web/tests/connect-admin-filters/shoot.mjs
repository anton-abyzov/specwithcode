// Headless check and screenshots of the Accounts filters in Settings > Connect admin:
// node shoot.mjs <site dir> <out dir>
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const [site, output] = process.argv.slice(2).map((path) => NodePath.resolve(path));
await NodeFSP.mkdir(output, { recursive: true });
const { chromium } = NodeModule.createRequire(import.meta.url)(
  process.env.STUDIO_PLAYWRIGHT_MODULE ?? "playwright-core",
);
const server = NodeHttp.createServer(async (req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = NodePath.resolve(site, `.${pathname === "/" ? "/index.html" : pathname}`);
  try {
    const mime =
      { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" }[
        NodePath.extname(file)
      ] ?? "text/html";
    const body = await NodeFSP.readFile(file);
    res.writeHead(200, { "Content-Type": mime }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.STUDIO_CHROME,
});
const failures = [];
const expect = (where, ok, message) => (ok ? undefined : failures.push(`${where}: ${message}`));

for (const [width, height] of [
  [900, 1000],
  [390, 900],
]) {
  for (const theme of ["light", "dark"]) {
    const where = `${theme}/${width}`;
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    // A bookmarked view: at least two machines, seen in the last 7 days, most machines first.
    await page.goto(`${origin}/?machines=2-&seen=7d&by=machines&theme=${theme}`);
    await page.getByText("Matching accounts:").waitFor();
    const text = await page.locator("main").innerText();
    expect(where, text.includes("Machines: 2 or more"), "no machines chip");
    expect(where, text.includes("Last seen: last 7 days"), "no last-seen chip");
    const rows = await page.locator('[data-testid="connect-admin-account"]').count();
    expect(where, rows > 0 && rows < 18, `${rows} rows: the filter did not narrow`);
    expect(where, text.includes(`Matching accounts: ${rows}`), `total is not the ${rows} rows`);
    const machines = await page
      .locator('[data-testid="connect-admin-account"]')
      .evaluateAll((rows) =>
        rows.map((row) => Number(/Machines: (\d+)/.exec(row.textContent)?.[1])),
      );
    expect(
      where,
      machines.every((count) => count >= 2),
      `a row has fewer than 2 machines: ${machines}`,
    );
    expect(
      where,
      machines.join() === [...machines].sort((a, b) => b - a).join(),
      `not most first: ${machines}`,
    );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(where, overflow <= 0, `page scrolls sideways by ${overflow}px`);
    await page.screenshot({
      path: NodePath.join(output, `filtered-${theme}-${width}.png`),
      fullPage: true,
    });
    if (theme === "light" && width === 900) {
      // Add "Phones: at least 1" through the popover; the URL keeps it.
      await page.getByRole("button", { name: "Add filter" }).click();
      await page.getByRole("listitem").filter({ hasText: "Phones" }).click();
      await page.getByLabel("At least").fill("1");
      await page.screenshot({ path: NodePath.join(output, `editor-${theme}-${width}.png`) });
      await page.getByRole("button", { name: "Apply" }).click();
      await page.getByText("Phones: 1 or more").waitFor();
      // Let the popover finish closing before the picture.
      await page.waitForTimeout(500);
      expect(where, page.url().includes("phones=1-"), `URL lost the filter: ${page.url()}`);
      const after = await page.locator("main").innerText();
      const narrowed = await page.locator('[data-testid="connect-admin-account"]').count();
      expect(where, narrowed < rows, `adding phones did not narrow ${rows} rows`);
      expect(where, after.includes(`Matching accounts: ${narrowed}`), "total is not the rows");
      await page.screenshot({
        path: NodePath.join(output, `added-${theme}-${width}.png`),
        fullPage: true,
      });
      await page.getByRole("button", { name: "Clear filters" }).click();
      await page.getByText(`Matching accounts: 18`).waitFor();
      expect(where, !page.url().includes("machines="), `Clear left a filter: ${page.url()}`);
    }
    await page.close();
  }
}
await browser.close();
server.close();
if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("Connect admin account filters: 2 themes, 2 widths, add and clear OK");
