// Component fixture only. Never opens a visible browser or reaches a machine or a vendor.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const assert = NodeAssert.default;
process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const root = NodePath.resolve(".artifacts/guided-add/site");
if (!process.argv[2]) throw new Error("Pass an absolute evidence directory outside the checkout.");
const output = NodePath.resolve(process.argv[2]);
assert(!output.startsWith(process.cwd() + NodePath.sep), "Keep evidence outside the checkout");
await NodeFSP.mkdir(output, { recursive: true });
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const path = NodePath.resolve(root, `.${url.pathname === "/" ? "/index.html" : url.pathname}`);
    if (!path.startsWith(root + NodePath.sep)) {
      res.writeHead(403).end();
      return;
    }
    const body = await NodeFSP.readFile(path);
    res
      .writeHead(200, {
        "Content-Type":
          { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" }[
            NodePath.extname(path)
          ] ?? "text/html",
      })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
const errors = [];
const outside = [];
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.STUDIO_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.STUDIO_CHROMIUM_EXECUTABLE }
      : {}),
  });
  const page = await browser.newPage();
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(origin + "/")) return route.continue();
    outside.push(url);
    return route.abort();
  });
  const narrow = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  let shots = 0;
  const shot = async (name) => {
    assert.equal(await narrow(), false, `${name} scrolls sideways`);
    await page.screenshot({ path: NodePath.join(output, `${name}.png`), fullPage: true });
    shots += 1;
  };
  for (const theme of ["light", "dark"])
    for (const width of [1440, 390]) {
      const tag = `${theme}-${width}`;
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${origin}/?theme=${theme}`);
      const card = page.getByTestId("add-server");
      await card.getByText("Popular servers").waitFor();
      // A server already on the machine says "Added" where the others say "Add".
      const linear = card.getByTestId("catalog-entry").filter({ hasText: "Linear" });
      assert.equal(await linear.getByText("Added", { exact: true }).count(), 1);
      assert.equal(await linear.getByRole("button").count(), 0);
      await shot(`pick-${tag}`);

      await card.getByRole("textbox").fill("https://mcp.higgsfield.ai/mcp");
      await card.getByRole("button", { name: "Add", exact: true }).click();
      const summary = card.getByTestId("add-summary");
      assert.equal(await summary.getByTestId("add-kind").textContent(), "Web address");
      // Every tool that takes a web address is ticked; Claude Desktop says why it is not.
      for (const tool of ["Codex", "Claude Code", "Gemini CLI", "Antigravity"])
        assert.equal(
          await summary.getByRole("checkbox", { name: tool }).getAttribute("aria-checked"),
          "true",
          tool,
        );
      await summary.getByText("SpecWithCode cannot add web addresses to Claude Desktop").waitFor();
      // Every other machine starts unticked; the ones nothing may be sent to say why.
      await summary
        .getByText("Update SpecWithCode on Old desk to add servers from here.")
        .waitFor();
      await summary.getByText("This sign-in cannot change files on Mini").waitFor();
      await summary.getByText("Tower is offline").waitFor();
      assert.equal(
        await summary.getByTestId("add-where-line").textContent(),
        "On Workstation only.",
      );
      const where = summary.getByTestId("add-where");
      assert.equal(await where.locator('[role="checkbox"][aria-checked="true"]').count(), 0);
      await shot(`summary-${tag}`);

      await where.getByRole("checkbox", { name: "Laptop" }).click();
      await where.getByRole("checkbox", { name: "Build box" }).click();
      assert.equal(
        await summary.getByTestId("add-where-line").textContent(),
        "On Workstation, Laptop, and Build box.",
      );
      assert.deepEqual(await page.evaluate(() => globalThis.fixtureCalls), []);
      await summary.getByRole("button", { name: "Review" }).click();

      const review = card.getByTestId("add-review");
      const reviewed = review.getByTestId("add-review-machine");
      await reviewed.nth(2).waitFor();
      // Each ticked machine shows its own files before Save; the refused one says why.
      for (const [index, name] of ["Workstation", "Laptop"].entries()) {
        const row = reviewed.nth(index);
        assert.match(await row.textContent(), new RegExp(`^${name}`));
        await row.getByText("~/.claude.json").waitFor();
        await row.getByText("~/.gemini/antigravity/mcp_config.json").waitFor();
        assert.equal(
          await row.getByText('Add higgsfield: {"url":"https://mcp.higgsfield.ai/mcp"}').count(),
          4,
        );
      }
      await reviewed.nth(2).getByText("Cannot be added on Build box").waitFor();
      await reviewed.nth(2).getByText("already has a server named higgsfield").waitFor();
      await shot(`review-${tag}`);

      await review.getByRole("button", { name: "Save on Workstation and Laptop" }).click();
      const results = card.getByTestId("add-results").getByTestId("add-result-machine");
      await results.nth(2).waitFor();
      assert.deepEqual(await results.evaluateAll((rows) => rows.map((row) => row.dataset.state)), [
        "added",
        "added",
        "skipped",
      ]);
      // One Undo per machine that was written to.
      assert.equal(await card.getByRole("button", { name: "Undo: Workstation" }).count(), 1);
      assert.equal(await card.getByRole("button", { name: "Undo: Laptop" }).count(), 1);
      assert.equal(await card.getByRole("button", { name: "Undo: Build box" }).count(), 0);
      const signIn = card.getByTestId("sign-in-step");
      assert.equal(await signIn.getByText("claude mcp login higgsfield").count(), 2);
      assert.equal(await signIn.getByText("codex mcp login higgsfield").count(), 2);
      await shot(`results-${tag}`);

      await card.getByRole("button", { name: "Undo: Laptop" }).click();
      await results.nth(1).getByText("Undone").waitFor();
      assert.equal(await card.getByRole("button", { name: "Undo: Workstation" }).count(), 1);
      // The machines that could not be ticked, and the refused one after Review, got no call.
      assert.deepEqual(await page.evaluate(() => globalThis.fixtureCalls), [
        "local:add:preview",
        "laptop:add:preview",
        "build-box:add:preview",
        "local:add",
        "laptop:add",
        "laptop:undo",
      ]);
      await shot(`undone-${tag}`);
    }
  assert.deepEqual(errors, []);
  assert.deepEqual(outside, []);
  console.log(`ok: ${shots} screenshots in ${output}`);
} finally {
  await browser?.close();
  server.close();
}
