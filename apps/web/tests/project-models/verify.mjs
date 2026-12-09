// Headless only: PWDEBUG=0, PLAYWRIGHT_HTML_OPEN=never
// node apps/web/tests/project-models/verify.mjs /absolute/owned/report-dir
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const require = NodeModule.createRequire(NodePath.resolve("apps/server/package.json"));
const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(process.env.STUDIO_PLAYWRIGHT_MODULE)
  : require("playwright-core");

const root = NodePath.resolve(".artifacts/project-models/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/project-models/evidence");
await NodeFSP.mkdir(output, { recursive: true });

const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (pathname === "/favicon.ico") return void res.writeHead(204).end();
    const file = NodePath.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(`${root}${NodePath.sep}`)) return void res.writeHead(403).end();
    const mime = file.endsWith(".js")
      ? "text/javascript"
      : file.endsWith(".css")
        ? "text/css"
        : "text/html";
    const content = await NodeFSP.readFile(file);
    res.writeHead(200, { "Content-Type": mime }).end(content);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.STUDIO_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.STUDIO_CHROMIUM_EXECUTABLE }
    : {}),
});
const errors = [];
const open = async (view, theme = "light", width = 980) => {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
    colorScheme: theme,
  });
  page.on("pageerror", (error) => errors.push(`${view}: ${error}`));
  await page.goto(`${origin}/?case=${view}&theme=${theme}`);
  await page.locator("[data-project-models]").waitFor();
  return page;
};
const shot = (page, name) =>
  page.screenshot({ path: NodePath.join(output, `${name}.png`), fullPage: true });
const part = (page, id) => page.locator(`[data-project-model-part="${id}"]`);
const parts = (page) =>
  page
    .locator("[data-project-model-part]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-project-model-part")));
const customize = (page) => page.getByRole("switch", { name: "Customize for this project" });
const lastWrite = (page) => page.evaluate(() => window.fixtureWrites().at(-1));
const fits = async (page, name) =>
  NodeAssert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `${name}: the page scrolls sideways`,
  );

try {
  // A project with nothing of its own: lines, no editor, the switch off.
  for (const theme of ["light", "dark"]) {
    const page = await open("follows", theme);
    NodeAssert.match(
      await page.locator("[data-project-models-banner]").innerText(),
      /Using your global setup/,
    );
    NodeAssert.equal(await customize(page).getAttribute("aria-checked"), "false");
    NodeAssert.deepEqual(await parts(page), [
      "daily",
      "complex",
      "reviewOrder",
      "autoReview",
      "reviewDepth",
      "limits",
      "advisor",
    ]);
    NodeAssert.match(await part(page, "daily").innerText(), /Claude Opus 5\.5 → Gemini 4 Neon/);
    NodeAssert.equal(await page.getByRole("button", { name: "Reset to global" }).count(), 0);
    NodeAssert.equal(await page.getByRole("list").count(), 0, "no editor while following");
    await shot(page, `follows-${theme}-980`);
    await page.close();
  }

  // Customize, change one part, see it owned on every machine, then reset it.
  {
    const page = await open("follows");
    await customize(page).click();
    await page.getByRole("button", { name: "On", exact: true }).click();
    await part(page, "autoReview")
      .locator('[data-owned="true"]')
      .or(part(page, "autoReview"))
      .first()
      .waitFor();
    NodeAssert.equal(await part(page, "autoReview").getAttribute("data-owned"), "true");
    const saved = await lastWrite(page);
    NodeAssert.deepEqual(
      saved.writes.map((write) => write.environmentId),
      ["Desk Mac", "Mini", "Tower"],
      "On is saved on every machine, also where global is already on",
    );
    NodeAssert.match(
      await page.locator("[data-project-models-banner]").innerText(),
      /1 part of its own/,
    );
    await part(page, "complex").getByRole("button", { name: "Customize" }).click();
    await part(page, "complex").getByRole("list").first().waitFor();
    NodeAssert.match(await part(page, "complex").innerText(), /Still following global/);
    await shot(page, "customizing-light-980");
    // Customize off asks once, then every part follows again.
    await customize(page).click();
    await page.waitForFunction(
      () =>
        document
          .querySelector("[data-project-models-banner]")
          ?.getAttribute("data-project-models-banner") === "global",
    );
    const confirms = await page.evaluate(() => window.fixtureConfirms);
    NodeAssert.equal(confirms.length, 1);
    NodeAssert.match(confirms[0], /Automatic review/);
    const overrides = await page.evaluate(() =>
      window
        .fixtureMachines()
        .map((machine) => machine.serverConfig.settings.projectSettingsOverrides),
    );
    NodeAssert.deepEqual(overrides, [{}, {}, {}], "nothing of the project's own is left");
    await page.close();
  }

  // Two owned parts, machines disagreeing, the global switch differing.
  for (const [theme, width] of [
    ["light", 980],
    ["dark", 980],
    ["light", 390],
  ]) {
    const page = await open("owns", theme, width);
    NodeAssert.match(
      await page.locator("[data-project-models-banner]").innerText(),
      /2 parts of its own/,
    );
    NodeAssert.equal(await customize(page).getAttribute("aria-checked"), "true");
    const daily = await part(page, "daily").innerText();
    NodeAssert.match(daily, /This project/);
    NodeAssert.match(daily, /Global is Claude Opus 5\.5 → Gemini 4 Neon → Muse Wonder Full 1\.0/);
    NodeAssert.match(
      daily,
      /this project's own on Desk Mac, Mini, Rack \+1 more; following global on Tower and Old Mac/,
    );
    NodeAssert.match(daily, /Use this on all 6 machines/);
    NodeAssert.doesNotMatch(await page.locator("[data-project-models]").innerText(), /cop(y|ies)/i);
    const auto = await part(page, "autoReview").innerText();
    NodeAssert.match(auto, /Follow global \(On\)/);
    NodeAssert.match(auto, /Global differs by machine/);
    NodeAssert.equal(await part(page, "complex").getAttribute("data-owned"), "false");
    await fits(page, `owns-${theme}-${width}`);
    await shot(page, `owns-${theme}-${width}`);
    if (width === 980 && theme === "light") {
      await part(page, "daily").getByRole("button", { name: "Use this on all 6 machines" }).click();
      await page.waitForFunction(
        () =>
          !document
            .querySelector('[data-project-model-part="daily"]')
            ?.textContent?.includes("Not the same on every machine"),
      );
      NodeAssert.equal((await lastWrite(page)).writes.length, 6);
      await part(page, "daily").getByRole("button", { name: "Reset to global" }).click();
      await page.waitForFunction(
        () =>
          document
            .querySelector('[data-project-model-part="daily"]')
            ?.getAttribute("data-owned") === "false",
      );
      // The reviewer order stays the project's own.
      NodeAssert.equal(await part(page, "reviewOrder").getAttribute("data-owned"), "true");
      await part(page, "autoReview")
        .getByRole("button", { name: "Make global the same on all machines" })
        .click();
      NodeAssert.equal(await page.evaluate(() => window.fixtureOpenedGlobal), "shared");
    }
    await page.close();
  }

  // One model mode: no tracks. The assistant: no automatic review.
  {
    const page = await open("onemodel");
    NodeAssert.deepEqual(await parts(page), [
      "reviewOrder",
      "autoReview",
      "reviewDepth",
      "limits",
      "advisor",
    ]);
    NodeAssert.match(
      await page.locator("[data-project-models]").innerText(),
      /Recommended model for threads/,
    );
    await shot(page, "onemodel-light-980");
    await page.close();
  }
  {
    const page = await open("personal");
    NodeAssert.ok(!(await parts(page)).includes("autoReview"));
    NodeAssert.match(await page.locator("[data-project-models]").innerText(), /Persi's model/);
    await shot(page, "personal-light-980");
    await page.close();
  }
  NodeAssert.deepEqual(errors, []);
  console.log(`project-models fixture: ok, evidence in ${output}`);
} finally {
  await browser.close();
  server.close();
}
