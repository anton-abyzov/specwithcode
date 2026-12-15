// Run after building web then server. The paired headless window uses a new private home.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { approveListedMods, reportDir, startPrivateApp } from "./harness.mjs";

const out = reportDir(process.argv[2], "persi-starters-");
const app = await startPrivateApp();
const { origin, page, errors } = app;
page.setDefaultTimeout(15000);
const shot = (file) =>
  page.screenshot({ path: NodePath.join(out, file + ".png"), animations: "disabled" });
const button = (row, name) => row.getByRole("button", { name, exact: true });
const timer = page.locator("#mod-focus-timer");
try {
  await page.goto(origin + "/settings/mods");
  await button(timer, "Review").waitFor();
  NodeAssert.equal(await button(page, "Review").count(), 6);
  await shot("starters");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#mod-quota-gauge").scrollIntoViewIfNeeded();
  NodeAssert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot("narrow");
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [name, title] of [
    ["quota-gauge", "Usage limits"],
    ["needs-me", "Needs you"],
    ["pr-radar", "Pull requests"],
    ["headroom", "Headroom"],
    ["morning-brief", "Morning brief"],
    ["focus-timer", "Focus timer"],
  ]) {
    const row = page.locator("#mod-" + name);
    await button(row, "Review").click();
    const review = page.getByRole("alertdialog");
    await review.getByText("Approve " + name + "?").waitFor();
    if (name === "quota-gauge") {
      await review.getByText(/used percent/).waitFor();
      await shot("permission");
      await button(review, "Cancel").click();
      await button(row, "Review").click();
    }
    await button(review, "Approve").click();
    await button(row, "Open").click();
    const pane = page.getByRole("dialog", { name: title, exact: true });
    await pane.getByText(title, { exact: true }).first().waitFor();
    if (name === "focus-timer") {
      await button(pane, "Start").click();
      await pane.getByText("25 minutes left").waitFor();
      await shot("timer");
    }
    await page.keyboard.press("Escape");
    await pane.waitFor({ state: "hidden" });
    console.log(name, "approved and opened");
  }
  await page.goto(origin + "/");
  await page.locator('iframe[title="Persi mod focus-timer"]').waitFor({ state: "attached" });
  await page.keyboard.press("ControlOrMeta+k");
  await page.locator("input:focus").fill("focus timer");
  await page.getByText("Start a 25 minute focus timer").first().click();
  await page.getByLabel("Mod status").getByText("Focus 25 min").waitFor();
  await shot("sidebar");
  await page.goto(origin + "/settings/mods");
  await button(timer, "Turn off").click();
  await button(timer, "Turn on").waitFor();
  await page.reload();
  await button(timer, "Turn on").waitFor();
  NodeAssert.equal(await button(timer, "Open").count(), 0);
  await page.getByText("Build a mod yourself or ask an agent").click();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await button(page, "Copy example").click();
  await button(page, "Copied").waitFor();
  const template = await page.evaluate(() => navigator.clipboard.readText());
  const [manifest, source] = template.replace(/^mod.json\n/u, "").split("\n\nregister.js\n");
  const folder = NodePath.join(app.modsDir, "my-panel");
  NodeFS.mkdirSync(folder);
  NodeFS.writeFileSync(NodePath.join(folder, "mod.json"), manifest);
  NodeFS.writeFileSync(NodePath.join(folder, "register.js"), source);
  app.run(["mods", "validate", folder]);
  await button(page, "Refresh").click();
  await approveListedMods(page, ["my-panel"]);
  await page.goto(origin + "/");
  await page.locator('iframe[title="Persi mod my-panel"]').waitFor({ state: "attached" });
  await page.keyboard.press("ControlOrMeta+k");
  await page.locator("input:focus").fill("Open my panel");
  await page.getByText("Open my panel").first().click();
  await page.getByText("Hello from my panel").waitFor();
  await shot("custom");
  console.log("Copied, validated, approved and opened the local example");
  NodeAssert.deepEqual(errors, []);
  console.log("Sidebar, disable and reload passed", out);
} catch (error) {
  await shot("failure").catch(() => {});
  throw error;
} finally {
  await app.close();
}
