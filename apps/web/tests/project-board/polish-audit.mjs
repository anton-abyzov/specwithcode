/**
 * Visual and geometric audit for Project Board UI/UX polish (increment 1655).
 * Serves the built fixture from `.artifacts/project-board/site`, verifies AC-01..AC-07
 * at 900x900 and 1800x1000 in light and dark themes, and writes screenshots if
 * `SHOT_DIR` is provided in the environment.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const { chromium } = NodeModule.createRequire(
  new URL("../../../server/package.json", import.meta.url),
)("playwright-core");

const SITE = NodePath.resolve(".artifacts/project-board/site");
const SHOT_DIR = process.env.SHOT_DIR ? NodePath.resolve(process.env.SHOT_DIR) : null;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

const server = NodeHttp.createServer(async (req, res) => {
  let pathname = "/";
  try {
    pathname = decodeURIComponent(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/u, "");
  const filePath = NodePath.resolve(SITE, rel);
  if (filePath !== SITE && !filePath.startsWith(`${SITE}${NodePath.sep}`)) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    const data = await NodeFSP.readFile(filePath);
    res.writeHead(200, {
      "content-type": TYPES[NodePath.extname(filePath)] ?? "application/octet-stream",
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const browser = await chromium.launch({ headless: true });

try {
  if (SHOT_DIR) await NodeFSP.mkdir(SHOT_DIR, { recursive: true });

  for (const theme of ["dark", "light"]) {
    for (const vp of [
      { name: "narrow", width: 900, height: 900 },
      { name: "wide", width: 1800, height: 1000 },
    ]) {
      const label = `${vp.name}-${theme}`;
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      await page.goto(`http://127.0.0.1:${port}/?theme=${theme}`);
      await page.waitForSelector(".sws-board-card");
      await page.waitForTimeout(200);

      // Expand hidden thread rows so long attention statuses (Answer needed / Reply needed) are visible and audited.
      const moreButtons = page.locator(".sws-board-thread-more");
      while ((await moreButtons.count()) > 0) {
        await moreButtons.first().click();
        await page.waitForTimeout(40);
      }
      await page.waitForTimeout(100);

      const report = await page.evaluate(() => {
        const problems = [];
        const doc = document.documentElement;
        if (doc.scrollWidth > doc.clientWidth) {
          problems.push(`page horizontal scroll ${doc.scrollWidth}>${doc.clientWidth}`);
        }
        const cards = [...document.querySelectorAll(".sws-board-card")];
        let checkedControls = 0;
        let checkedThreads = 0;
        let answerNeededCount = 0;
        let replyNeededCount = 0;

        for (const card of cards) {
          const cardRect = card.getBoundingClientRect();
          if (cardRect.width === 0 || cardRect.height === 0) continue;
          const id = card.getAttribute("data-increment") ?? "?";

          // AC-01: Every visible descendant stays within the card's horizontal bounds.
          for (const node of card.querySelectorAll("*")) {
            if (node.closest(".sr-only")) continue;
            const rect = node.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            if (rect.right > cardRect.right + 1.5 || rect.left < cardRect.left - 1.5) {
              problems.push(
                `card ${id} overflow ${node.tagName}.${node.className} [${Math.round(rect.left)},${Math.round(rect.right)}] vs [${Math.round(cardRect.left)},${Math.round(cardRect.right)}]`,
              );
              break;
            }
          }

          // AC-03: [PR] + [action] + [...] stay on one horizontal row.
          const controls = card.querySelector(".sws-board-card-controls");
          if (controls) {
            const items = [
              ...controls.querySelectorAll(".sws-chip, .sws-board-action, .sws-board-move"),
            ]
              .map((el) => el.getBoundingClientRect())
              .filter((r) => r.width > 0 && r.height > 0);
            if (items.length > 1) {
              checkedControls++;
              const baseTop = items[0].top;
              for (const r of items.slice(1)) {
                if (Math.abs(r.top - baseTop) > 6) {
                  problems.push(`card ${id} controls split across rows`);
                  break;
                }
              }
            }
          }

          // AC-02: Thread head does not overlap machine chip, and status line sits cleanly below.
          for (const item of card.querySelectorAll(".sws-board-threads li")) {
            checkedThreads++;
            const head = item.querySelector(".sws-board-thread");
            const status = item.querySelector(".sws-board-thread-status");
            const chip = item.querySelector(".sws-board-machine");
            if (status) {
              const text = status.textContent ?? "";
              if (text.startsWith("Answer needed ·")) answerNeededCount++;
              if (text.startsWith("Reply needed ·")) replyNeededCount++;
            }
            if (head && chip) {
              const hr = head.getBoundingClientRect();
              const cr = chip.getBoundingClientRect();
              if (hr.right > cr.left + 1) {
                problems.push(`card ${id} thread head overlaps machine chip`);
              }
            }
            if (head && status) {
              const hr = head.getBoundingClientRect();
              const sr = status.getBoundingClientRect();
              if (sr.top < hr.bottom - 2) {
                problems.push(`card ${id} thread status overlaps head`);
              }
            }
          }
        }

        // AC-07: Verify header "N not done" and column badge counts match rendered cards.
        const notDoneText =
          document.querySelector(".sws-board-not-done")?.textContent?.trim() ?? "";
        const notDoneMatch = /^(\d+) not done$/u.exec(notDoneText);
        const notDoneDeclared = notDoneMatch ? Number(notDoneMatch[1]) : -1;
        const columnMismatches = [];
        let openCardTotal = 0;
        for (const group of document.querySelectorAll("[data-group]")) {
          const name = group.getAttribute("data-group");
          const countEl = group.querySelector(".sws-group-count");
          const declared = countEl ? Number(countEl.firstChild?.textContent?.trim()) : -1;
          const rendered = group.querySelectorAll(".sws-board-card").length;
          if (name !== "done") {
            openCardTotal += declared >= 0 ? declared : 0;
          }
          const expanded = group
            .querySelector("button[aria-expanded]")
            ?.getAttribute("aria-expanded");
          if (expanded === "true" && declared !== rendered) {
            columnMismatches.push(`${name}: badge ${declared} != rendered ${rendered}`);
          }
        }

        return {
          cardCount: cards.length,
          checkedControls,
          checkedThreads,
          answerNeededCount,
          replyNeededCount,
          notDoneDeclared,
          openCardTotal,
          columnMismatches,
          problems: problems.slice(0, 10),
        };
      });

      check(report.cardCount > 0, `${label}: rendered 0 cards`);
      check(report.checkedControls > 0, `${label}: found no multi-control cards`);
      check(report.checkedThreads > 0, `${label}: found no thread rows`);
      check(
        report.answerNeededCount > 0,
        `${label}: expected at least one visible "Answer needed · …" thread row`,
      );
      check(
        report.replyNeededCount > 0,
        `${label}: expected at least one visible "Reply needed · …" thread row`,
      );
      check(
        report.notDoneDeclared === report.openCardTotal && report.notDoneDeclared > 0,
        `${label}: header "${report.notDoneDeclared} not done" != sum of open groups ${report.openCardTotal}`,
      );
      check(
        report.columnMismatches.length === 0,
        `${label}: column count mismatches: ${report.columnMismatches.join("; ")}`,
      );
      check(report.problems.length === 0, `${label}: ${report.problems.join("; ")}`);

      // AC-05: Machine chip on an open card toggles filter, while Done-card chip stays provenance-only.
      const openChip = page
        .locator('[data-group="active"] .sws-board-card button.sws-board-machine')
        .first();
      if ((await openChip.count()) > 0) {
        const before = await page.locator(".sws-board-card").count();
        await openChip.click();
        await page.waitForTimeout(100);
        const filtered = await page.locator(".sws-board-card").count();
        check(
          filtered < before,
          `${label}: clicking machine chip did not narrow cards (${filtered}/${before})`,
        );
        await openChip.click();
        await page.waitForTimeout(100);
        const restored = await page.locator(".sws-board-card").count();
        check(
          restored === before,
          `${label}: clicking machine chip again did not restore (${restored}/${before})`,
        );
      }
      const doneClickableChips = await page
        .locator('[data-group="done"] .sws-board-card button.sws-board-machine')
        .count();
      check(
        doneClickableChips === 0,
        `${label}: Done cards must not render clickable machine chips`,
      );

      if (SHOT_DIR && theme === "dark") {
        await page.screenshot({
          path: NodePath.join(SHOT_DIR, `board-r2-${vp.name}-dark.png`),
          fullPage: false,
        });
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error("Board polish audit FAILED:\n" + failures.map((f) => ` - ${f}`).join("\n"));
  process.exit(1);
}
console.log("Board polish audit PASSED (900px & 1800px, dark & light, AC-01..AC-07).");
