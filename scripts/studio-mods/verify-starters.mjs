// Run after building web then server. The paired headless window uses a new private home.
import * as NodeAssert from "node:assert/strict";
import * as NodePath from "node:path";
import { reportDir, startPrivateApp } from "./harness.mjs";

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
    const pane = page.getByRole("dialog");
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
  NodeAssert.deepEqual(errors, []);
  console.log("Sidebar, disable and reload passed", out);
} catch (error) {
  await shot("failure").catch(() => {});
  throw error;
} finally {
  await app.close();
}
