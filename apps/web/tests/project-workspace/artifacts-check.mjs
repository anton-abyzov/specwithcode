// Run against serve.mjs. The project's artifact counters (`?artifacts&report`: Library
// outputs of the project and of Tidebreak Run, and a coordinator that named three files).
// `node artifacts-check.mjs [before|after] [output]`: "before" records the counters and
// screenshots of the unchanged UI; "after" also asserts one visible counter at a time, the
// shelf as a preview of the Artifacts tab, the Other projects chip and the thread chip.
// Always headless.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE
    ? NodeURL.pathToFileURL(process.env.PLAYWRIGHT_MODULE).href
    : "playwright"
);
const label = process.argv[2] ?? "after";
NodeAssert.ok(label === "before" || label === "after", `Unknown label "${label}"`);
const asserting = label === "after";
const output = process.argv[3] ?? process.env.PROJECT_UI_OUTPUT ?? "/tmp/studio-project-ui";
await NodeFSP.mkdir(output, { recursive: true });
const origin = `http://127.0.0.1:${process.env.PROJECT_UI_PORT ?? 5788}`;
const executablePath =
  process.env.PLAYWRIGHT_EXECUTABLE_PATH ?? process.env.PLAYWRIGHT_EXECUTABLE ?? undefined;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});
// The Tidebreak Run increments of the fixture; their paths ride on each row's description.
const TIDEBREAK = /1832-tidebreak-levels|1899-tidebreak-audio/;

/** Every artifact counter on the page, whether or not this build draws it. */
const readCounters = (page) =>
  page.evaluate(() => {
    const number = (text) => {
      const match = /\d+/.exec(text ?? "");
      return match ? Number(match[0]) : null;
    };
    const visible = (element) =>
      element !== null &&
      element.getClientRects().length > 0 &&
      (element.checkVisibility?.({ visibilityProperty: true }) ?? true);
    const text = (element) => element?.textContent?.replace(/\s+/g, " ").trim() ?? null;
    const button = document.querySelector(".sws-artifacts-button");
    const tab = document.querySelector("#sws-pane-tab-artifacts");
    const shelf = document.querySelector(".sws-artifact-shelf-toggle");
    const viewAll = document.querySelector(".sws-artifact-view-all-card");
    const chip = document.querySelector("[data-thread-artifacts]");
    const panel = document.querySelector("#sws-pane-artifacts");
    return {
      headerButton: {
        present: button !== null,
        visible: visible(button),
        count: number(button?.querySelector(".sws-count")?.textContent),
        label: button?.getAttribute("aria-label") ?? null,
      },
      tabBadge: {
        present: tab !== null,
        selected: tab?.getAttribute("aria-selected") === "true",
        count: number(tab?.querySelector(".sws-count")?.textContent),
      },
      shelf: {
        present: visible(shelf),
        text: text(shelf),
        count: number(shelf?.querySelector(".sws-artifact-shelf-count")?.textContent),
      },
      viewAll: {
        present: visible(viewAll),
        count: number(viewAll?.querySelector(".sws-artifact-age")?.textContent),
      },
      threadChip: {
        present: visible(chip),
        count: number(chip?.getAttribute("data-thread-artifacts")),
        label: chip?.getAttribute("aria-label") ?? null,
        title: chip?.getAttribute("title") ?? null,
      },
      artifactsTab:
        panel === null
          ? null
          : {
              rows: panel.querySelectorAll(".sws-library-row").length,
              projectNames: [...panel.querySelectorAll("[data-artifact-project]")].map((element) =>
                element.textContent?.trim(),
              ),
              othersChip: text(panel.querySelector("button[data-artifacts-others]")),
              descriptions: [...panel.querySelectorAll("[aria-description]")].map((element) =>
                element.getAttribute("aria-description"),
              ),
            },
      focused: document.activeElement?.id || null,
    };
  });

const errors = [];
const states = {};
const failures = [];
// "before" only records: the unchanged UI lacks some of these, so a lookup never throws there.
const check = (ok, message) => {
  if (!ok) failures.push(message);
};
const tolerant = async (step, action) => {
  try {
    await action();
  } catch (error) {
    if (asserting) throw error;
    states[`${step}-skipped`] = String(error?.message ?? error).split("\n", 1)[0];
  }
};

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/?artifacts&report`);
  await page.waitForLoadState("networkidle");
  const toggle = page.locator(".sws-overview-toggle");
  await toggle.waitFor({ timeout: 90_000 });
  const settle = () => page.waitForTimeout(300);
  const shot = (name) => page.screenshot({ path: NodePath.join(output, `${label}-${name}.png`) });
  const record = async (name) => {
    states[name] = await readCounters(page);
    return states[name];
  };
  const setOverview = async (open) => {
    if ((await toggle.getAttribute("aria-pressed")) !== String(open)) await toggle.click();
    await settle();
  };

  // Overview open on Threads: the shelf is a preview, the header has no button.
  await setOverview(true);
  await tolerant("threads", async () => {
    await page.locator("#sws-pane-tab-threads").click();
    await page.locator(".sws-artifact-shelf-toggle").waitFor({ timeout: 10_000 });
  });
  await settle();
  const threads = await record("overview-threads");
  await shot("overview-threads");

  // The Artifacts tab carries the one count.
  await tolerant("artifacts", async () => {
    await page.locator("#sws-pane-tab-artifacts").click();
    await page.locator("#sws-pane-artifacts").waitFor({ timeout: 10_000 });
  });
  await settle();
  const tab = await record("overview-artifacts");
  await shot("overview-artifacts");
  if (asserting) {
    check(!threads.headerButton.visible, "Overview open: the header has no Artifacts button");
    check(!tab.headerButton.visible, "Artifacts tab open: the header has no Artifacts button");
    check(tab.tabBadge.count !== null, "the Artifacts tab shows a count");
    check(
      threads.shelf.text?.startsWith("Latest") && !/\d/.test(threads.shelf.text),
      `the shelf is titled Latest with no number (got ${JSON.stringify(threads.shelf.text)})`,
    );
    check(
      threads.viewAll.count === threads.tabBadge.count,
      `View all (${threads.viewAll.count}) equals the tab badge (${threads.tabBadge.count})`,
    );
    check(
      !(tab.artifactsTab?.descriptions ?? []).some((path) => TIDEBREAK.test(path ?? "")),
      "the Artifacts tab lists no Tidebreak Run file before Other projects is pressed",
    );
  }

  // Other projects: their files in place of this project's, the badge unchanged.
  if (asserting) {
    const others = page.locator("#sws-pane-artifacts button[data-artifacts-others]");
    await others.click();
    await settle();
    const pressed = await record("other-projects");
    await shot("other-projects");
    const rows = pressed.artifactsTab;
    check(
      (rows?.descriptions ?? []).some((path) => TIDEBREAK.test(path ?? "")),
      "Other projects lists the Tidebreak Run files",
    );
    check(
      (rows?.projectNames.length ?? 0) > 0 &&
        rows.projectNames.every((name) => name === "Tidebreak Run"),
      `every other-project row names Tidebreak Run (got ${JSON.stringify(rows?.projectNames)})`,
    );
    check(
      pressed.tabBadge.count === tab.tabBadge.count,
      `the tab badge stays ${tab.tabBadge.count} with Other projects on (got ${pressed.tabBadge.count})`,
    );
    await others.click();
    await settle();
  }

  // Overview closed: the header button is the way in and carries the tab's number.
  await setOverview(false);
  const closed = await record("overview-closed");
  await shot("overview-closed");
  if (asserting) {
    check(closed.headerButton.visible, "Overview closed: the header shows the Artifacts button");
    check(
      closed.headerButton.count === tab.tabBadge.count,
      `the header button (${closed.headerButton.count}) equals the tab badge (${tab.tabBadge.count})`,
    );
    await page.locator(".sws-artifacts-button").click();
    await page.locator("#sws-pane-artifacts").waitFor({ timeout: 10_000 });
    await settle();
    const reopened = await record("header-button-pressed");
    check(reopened.tabBadge.selected, "the header button opens the Artifacts tab");
    check(
      reopened.focused === "sws-pane-tab-artifacts",
      `focus moves to the Artifacts tab (got ${reopened.focused})`,
    );
    check(!reopened.headerButton.visible, "the header button hides once the tab bar shows");
  }

  // The coordinator's own list: last, as opening it records the thread's files for the project.
  await tolerant("thread-chip", async () => {
    await page.locator("[data-thread-artifacts]").first().click({ timeout: 10_000 });
    await settle();
  });
  const chip = await record("thread-chip");
  states["thread-chip"].popover = await page.evaluate(() => {
    const popup = [...document.querySelectorAll("[data-slot='popover-popup'], [role='dialog']")]
      .map((element) => element.textContent?.replace(/\s+/g, " ").trim() ?? "")
      .filter((text) => text.length > 0);
    return popup.length > 0 ? popup : null;
  });
  if (asserting) {
    check(chip.threadChip.count !== null, "the coordinator chip shows a count");
    const heading = page.getByText("Artifacts in this thread", { exact: true });
    check((await heading.count()) > 0, 'the chip\'s list is headed "Artifacts in this thread"');
    const link = page.getByRole("button", { name: "All project artifacts" });
    check((await link.count()) === 1, 'the chip\'s list ends with "All project artifacts"');
    await shot("thread-chip");
    await link.click();
    await page.locator("#sws-pane-artifacts").waitFor({ timeout: 10_000 });
    states["project-link-pressed"] = await readCounters(page);
    check(
      states["project-link-pressed"].tabBadge.selected,
      '"All project artifacts" opens the Artifacts tab',
    );
  }

  if (asserting) check(errors.length === 0, `no page errors (${errors.join("; ")})`);
  await NodeFSP.writeFile(
    NodePath.join(output, `${label}-counters.json`),
    JSON.stringify({ label, states, errors, failures }, null, 2),
  );
  if (failures.length > 0) {
    console.error(`artifacts-check ${label} failed:\n- ${failures.join("\n- ")}`);
    process.exitCode = 1;
  } else {
    console.log(`artifacts-check ${label} ${asserting ? "passed" : "recorded"}: ${output}`);
  }
} finally {
  await browser.close();
}
