// Headless check of the question card under real pointer and key input
// (increment 1883): the option pressed is the option ticked, a double click
// never answers the next question or the next waiting card, and a letter key
// goes to the card the person is answering. Run after building:
//   node node_modules/vite-plus/bin/vp build --config apps/web/tests/question-card-clicks/vite.config.ts
//   node apps/web/tests/question-card-clicks/verify.mjs /absolute/owned/report-dir
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = process.env.STUDIO_PLAYWRIGHT_MODULE
  ? await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href)
  : NodeModule.createRequire(NodePath.resolve("apps/server/package.json"))("playwright-core");
const site = NodePath.resolve(
  process.env.QUESTION_CARD_CLICKS_SITE ?? ".artifacts/question-card-clicks/site",
);
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/question-card-clicks/evidence");
await NodeFSP.mkdir(output, { recursive: true });
const MIME = { ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(site, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(site + NodePath.sep)) return void res.writeHead(403).end();
    res
      .writeHead(200, { "Content-Type": MIME[NodePath.extname(file)] ?? "text/html" })
      .end(await NodeFSP.readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.STUDIO_TEST_CHROMIUM ?? process.env.STUDIO_CHROME;
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});

const problems = [];
const report = [];
const expectEqual = (where, actual, expected) => {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  report.push(`${same ? "ok  " : "FAIL"} ${where}: ${JSON.stringify(actual)}`);
  if (!same)
    problems.push(`${where}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

const context = await browser.newContext({
  viewport: { width: 1180, height: 620 },
  deviceScaleFactor: 2,
  colorScheme: "dark",
});
const page = await context.newPage();
const open = async (scene, theme = "dark") => {
  await page.goto(`${origin}/?theme=${theme}&scene=${scene}`);
  await page.waitForSelector("[data-question-option]");
  // The card picks its layout once it has measured itself.
  await page.waitForFunction(
    () => document.querySelector("[data-question-card]")?.dataset.questionOptions !== "measure",
  );
};
const shot = (name) => page.screenshot({ path: NodePath.join(output, `${name}.png`) });
const ticked = (card) =>
  page.evaluate(
    (card) =>
      [...document.querySelectorAll(`[data-card="${card}"] [data-question-option]`)]
        .filter((row) => row.getAttribute("aria-checked") === "true")
        .map((row) => row.dataset.questionOption),
    card,
  );
/** The middle of an option row's label, where a person aims. */
const rowPoint = async (card, letter) => {
  const box = await page
    .locator(`[data-card="${card}"] [data-question-option="${letter}"]`)
    .boundingBox();
  return { x: box.x + Math.min(120, box.width / 3), y: box.y + box.height / 2 };
};
const clickRow = async (card, letter) => {
  const point = await rowPoint(card, letter);
  await page.mouse.click(point.x, point.y);
};
const heading = (card) => page.locator(`[data-card="${card}"] [data-question-card]`).innerText();

// 1. The reported card: A and B are both recommended on an ordinary multi-select.
await open("report");
expectEqual("report: nothing is ticked when the card opens", await ticked("report"), []);
await shot("01-report-opens-with-nothing-ticked");
const pointA = await rowPoint("report", "A");
await page.mouse.move(pointA.x, pointA.y);
await page.mouse.click(pointA.x, pointA.y);
expectEqual("report: a click on A ticks A and only A", await ticked("report"), ["A"]);
expectEqual(
  "report: the count says 1 selected",
  await page.locator("[data-question-step-selection]").innerText(),
  "1 selected",
);
await shot("02-report-clicked-A-ticks-A");
const expected = new Set(["A"]);
for (const letter of ["B", "D", "A", "C", "A", "D", "B", "C"]) {
  await clickRow("report", letter);
  if (expected.has(letter)) expected.delete(letter);
  else expected.add(letter);
  expectEqual(
    `report: after a click on ${letter}, exactly the rows clicked an odd number of times are ticked`,
    (await ticked("report")).toSorted(),
    [...expected].toSorted(),
  );
}

// 2. A double click on a single-select never answers the question that follows.
await open("steps");
const stepPoint = await rowPoint("steps", "A");
await page.mouse.click(stepPoint.x, stepPoint.y);
await page.waitForTimeout(260);
expectEqual(
  "steps: the card moved on to question two",
  (await heading("steps")).includes("Plan: which one?"),
  true,
);
// The second click of the double click, on the row now under the pointer.
await page.mouse.click(stepPoint.x, stepPoint.y);
await page.waitForTimeout(350);
expectEqual("steps: the second click left question two unanswered", await ticked("steps"), []);
expectEqual(
  "steps: question two is still shown",
  (await heading("steps")).includes("Plan: which one?"),
  true,
);
expectEqual(
  "steps: nothing was sent",
  await page.evaluate(() => window.fixtureSubmitted.length),
  0,
);
await shot("03-steps-double-click-did-not-answer-question-two");
await page.waitForTimeout(450);
// A deliberate answer to question two, then the same double click across cards.
await clickRow("steps", "B");
await page.waitForTimeout(260);
expectEqual(
  "steps: both answers were sent as pressed",
  await page.evaluate(() => window.fixtureSubmitted),
  [{ card: "steps", answers: { q1: ["Region first"], q2: ["Plan second"] } }],
);
expectEqual(
  "steps: the next waiting card is shown",
  (await heading("steps")).includes("Billing: which one?"),
  true,
);
const queuedPoint = await rowPoint("steps", "B");
await page.mouse.click(queuedPoint.x, queuedPoint.y);
await page.waitForTimeout(350);
expectEqual(
  "steps: a click carried over from the last card did not answer the next one",
  await ticked("steps"),
  [],
);
expectEqual(
  "steps: still only one answer was sent",
  await page.evaluate(() => window.fixtureSubmitted.length),
  1,
);
await shot("04-steps-next-card-not-answered-by-carried-click");

// 3. Two cards on screen: a letter key goes to the card being answered.
await open("two");
await page.keyboard.press("b");
expectEqual(
  "two: with no card used yet, a letter picks nothing on the left",
  await ticked("left"),
  [],
);
expectEqual(
  "two: with no card used yet, a letter picks nothing on the right",
  await ticked("right"),
  [],
);
await clickRow("right", "A");
await page.keyboard.press("b");
expectEqual(
  "two: after a click in the right card, B goes to the right card",
  (await ticked("right")).toSorted(),
  ["A", "B"],
);
expectEqual("two: the left card was not touched", await ticked("left"), []);
await clickRow("left", "D");
await page.keyboard.press("c");
expectEqual(
  "two: after a click in the left card, C goes to the left card",
  (await ticked("left")).toSorted(),
  ["C", "D"],
);
expectEqual("two: the right card kept its own picks", (await ticked("right")).toSorted(), [
  "A",
  "B",
]);
await shot("05-two-cards-keys-go-to-the-card-in-use");

// Keep the desktop viewport for the split test. Only the coordinator narrows.
for (const [name, width, pane, theme] of [
  ["desktop", 1280, 1280, "light"],
  ["split", 1180, 360, "dark"],
  ["phone", 390, 390, "light"],
  ["small-phone", 320, 320, "dark"],
]) {
  await page.setViewportSize({ width, height: 800 });
  await open("waiting", theme);
  const coordinator = page.locator(".sws-coordinator");
  await coordinator.evaluate((el, size) => {
    el.style.width = size + "px";
  }, pane);
  const note = page.locator("[data-thread-blocker]");
  const copy = note.locator("[data-thread-blocker-text]");
  const checkColumn = async (state) => {
    const failures = await coordinator.evaluate((root) => {
      const rect = root.querySelector(".sws-composer-card").getBoundingClientRect();
      const aligned = root.querySelectorAll(
        ".project-conversation p, [data-thread-blocker], [data-coordinator-question]",
      );
      const outside = [...aligned].filter((el) => {
        const box = el.getBoundingClientRect();
        return Math.abs(box.left - rect.left) > 1 || Math.abs(box.right - rect.right) > 1;
      });
      const overflow = [
        ...root.querySelectorAll(
          "[data-coordinator-question], [data-thread-blocker], [data-thread-blocker-text], [data-question-card-root], [data-question-option], [data-slot=scroll-area-viewport]",
        ),
      ].filter((el) => el.scrollWidth > el.clientWidth + 1);
      return [...outside, ...overflow].map((el) => el.outerHTML.slice(0, 100));
    });
    expectEqual(`${name} ${state} stays within the composer edges`, failures, []);
    await coordinator.screenshot({ path: NodePath.join(output, `${name}-${state}.png`) });
  };
  await checkColumn("folded");
  const label = page.locator("[data-question-option] .font-semibold").first();
  expectEqual(
    `${name} shows the complete label`,
    await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    true,
  );
  const folded = (await copy.boundingBox()).height;
  await note.getByRole("button", { name: "Show more" }).click();
  expectEqual(`${name} expands`, (await copy.boundingBox()).height > folded, true);
  await checkColumn("expanded");
  await note.getByRole("button", { name: "Show less" }).click();
  expectEqual(`${name} refolds`, (await copy.boundingBox()).height, folded);
  await note.getByRole("button", { name: "Dismiss" }).click();
  expectEqual(`${name} dismisses`, await note.count(), 0);
  await open("waiting&compact", theme);
  await coordinator.evaluate((el, size) => {
    el.style.width = size + "px";
  }, pane);
  await page.locator('[data-question-options="compact"]').waitFor();
  await page.locator("[data-question-option]").first().scrollIntoViewIfNeeded();
  await checkColumn("compact");
}

await browser.close();
server.close();
await NodeFSP.writeFile(NodePath.join(output, "report.txt"), `${report.join("\n")}\n`);
console.log(report.join("\n"));
if (problems.length > 0) {
  console.error(`\n${problems.length} problem(s):\n${problems.join("\n")}`);
  process.exit(1);
}
console.log(`\nAll ${report.length} checks passed. Evidence: ${output}`);
