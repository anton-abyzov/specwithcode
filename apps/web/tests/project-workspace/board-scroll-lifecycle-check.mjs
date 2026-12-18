/**
 * Headless Playwright verification for Board independent scrolling, scroll
 * persistence, Scheduled drawer, Ready to post separation, wait-state chips,
 * stale Active badge, count consistency, and responsive light/dark layouts.
 *
 * Self-contained: starts an in-process Vite fixture server on a free port,
 * runs headless Chromium against real BoardPane + compiled app CSS, writes
 * screenshots into the increment reports folder, and shuts everything down.
 */
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const fixtureDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const appDir = NodePath.resolve(fixtureDir, "../..");
const repoDir = NodePath.resolve(appDir, "../..");
const umbrellaDir = NodePath.resolve(repoDir, "../../..");
const defaultOutputDir = NodePath.join(
  umbrellaDir,
  ".specweave/increments/1943-board-scroll-lifecycle-autostart/reports",
);
const outputDir = process.env.UI_EVIDENCE_DIR ?? defaultOutputDir;

async function loadPlaywright() {
  if (process.env.PLAYWRIGHT_MODULE) {
    return import(NodeURL.pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
  }
  try {
    return await import("playwright");
  } catch {
    // Fall back to workspace pnpm playwright-core.
  }
  const pnpmDir = NodePath.join(repoDir, "node_modules/.pnpm");
  const entries = await NodeFSP.readdir(pnpmDir);
  const pwEntry = entries.find((e) => e.startsWith("playwright-core@"));
  if (!pwEntry) {
    throw new Error("Could not locate playwright or playwright-core in node_modules/.pnpm");
  }
  const modPath = NodePath.join(pnpmDir, pwEntry, "node_modules/playwright-core/index.mjs");
  return import(NodeURL.pathToFileURL(modPath).href);
}

function findChromiumExecutable() {
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const cacheDir = NodePath.join(NodeOS.homedir(), "Library/Caches/ms-playwright");
  if (NodeFS.existsSync(cacheDir)) {
    const dirs = NodeFS.readdirSync(cacheDir)
      .filter((d) => d.startsWith("chromium-"))
      .toSorted()
      .toReversed();
    for (const d of dirs) {
      for (const arch of ["chrome-mac-arm64", "chrome-mac-x64", "chrome-mac"]) {
        const candidate = NodePath.join(
          cacheDir,
          d,
          arch,
          "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        );
        if (NodeFS.existsSync(candidate)) return candidate;
      }
    }
  }
  const chromeApp = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (NodeFS.existsSync(chromeApp)) return chromeApp;
  return undefined;
}

const VIRTUAL_STUB_PREFIX = "\0board-fixture-stub:";
const STUB_MAP = new Map([
  ["state/query", "query"],
  ["state/use-atom-command", "command"],
  ["state/entities", "entities"],
  ["state/environments", "environments"],
  ["state/server", "server"],
  ["studio/projectWorkspace", "projectWorkspace"],
  ["browser/useOpenLink", "openLink"],
  ["hooks/useNowMinute", "nowMinute"],
  ["components/studio/shell/BoardThreads", "boardThreads"],
  ["components/studio/shell/ProjectPaneBar", "paneBar"],
  ["components/studio/shell/LibraryFileViewer", "fileViewer"],
]);

function stubModuleCode(name) {
  const fixtureImport = JSON.stringify(NodePath.join(fixtureDir, "board-fixture.tsx"));
  switch (name) {
    case "query":
      return `
import { useEffect, useState } from "react";
import { boardFixtureStore } from ${fixtureImport};
export function useEnvironmentQuery(atom) {
  const [, setTick] = useState(0);
  useEffect(() => boardFixtureStore.subscribe(() => setTick((t) => t + 1)), []);
  if (!atom) return { data: undefined, error: null, isPending: false, refresh: () => {} };
  if (atom.kind === "board") {
    return {
      data: boardFixtureStore.getBoard(atom.input?.query ?? ""),
      error: null,
      isPending: false,
      refresh: () => window.__boardFixture?.refresh(),
    };
  }
  if (atom.kind === "boardIncrement") {
    return {
      data: boardFixtureStore.getDetail(atom.input?.incrementId ?? ""),
      error: null,
      isPending: false,
      refresh: () => {},
    };
  }
  if (atom.kind === "routines") {
    return {
      data: { tasks: boardFixtureStore.getRoutines() },
      error: null,
      isPending: false,
      refresh: () => {},
    };
  }
  return { data: undefined, error: null, isPending: false, refresh: () => {} };
}
`;
    case "command":
      return `
export function useAtomCommand() {
  return async () => ({ _tag: "Success", value: undefined });
}
`;
    case "entities":
      return `
export function useProjects() {
  return [];
}
`;
    case "environments":
      return `
export function useEnvironments() {
  return {
    environments: [
      { environmentId: "host", label: "M5", isLocal: true, connection: { phase: "connected" } },
    ],
  };
}
`;
    case "server":
      return `
export const serverEnvironment = {
  scheduledTasksLive: () => ({ kind: "routines" }),
  settingsValueAtom: () => null,
  configValueAtom: () => null,
};
export const environmentServerConfigsAtom = null;
export const primaryServerConfigAtom = null;
export const primaryServerSettingsAtom = null;
export const primaryServerProvidersAtom = null;
export const EMPTY_SERVER_PROVIDERS = [];
`;
    case "projectWorkspace":
      return `
export const projectWorkspace = {
  board: ({ input }) => ({ kind: "board", input }),
  boardIncrement: ({ input }) => ({ kind: "boardIncrement", input }),
  boardMove: { label: "Move increment" },
};
`;
    case "openLink":
      return `export function useOpenLink() { return async () => undefined; }`;
    case "nowMinute":
      return `export function useNowMinute() { return "2026-12-18T15:00"; }`;
    case "boardThreads":
      return `
import React from "react";
const LIVE_MAP = new Map([
  [
    "1961-board-scroll",
    [
      {
        thread: { id: "thread-live-1961", environmentId: "host", title: "Board scroll worker" },
        tone: "running",
        status: "Working",
        updatedAt: "2026-12-18T14:58:00.000Z",
        machine: {
          label: "M5",
          moved: false,
          executionMachineId: "host",
          state: "live",
          description: "Runs on M5",
        },
        color: "violet",
      },
    ],
  ],
  [
    "1962-docs-refresh",
    [
      {
        thread: { id: "thread-live-1962", environmentId: "host", title: "Docs worker" },
        tone: "running",
        status: "Working",
        updatedAt: "2026-12-18T14:55:00.000Z",
        machine: {
          label: "M5",
          moved: false,
          executionMachineId: "host",
          state: "live",
          description: "Runs on M5",
        },
        color: "violet",
      },
    ],
  ],
]);
export function useBoardThreads() {
  return { byIncrement: LIVE_MAP, multiMachine: false, answered: true, cut: false, loaders: null };
}
export const BOARD_THREAD_PAGES = 8;
export function boardThreadPages() { return { pages: [], total: 0 }; }
export function BoardMachineMark({ machine }) {
  return React.createElement("span", { className: "sws-board-machine-mark" }, machine?.label ?? "M5");
}
export function BoardThreadLines({ entries }) {
  if (!entries || entries.length === 0) return null;
  return React.createElement(
    "div",
    { className: "sws-board-threads" },
    entries.map((entry) =>
      React.createElement(
        "span",
        { key: entry.thread.id, className: "sws-board-thread-line text-xs text-muted-foreground" },
        entry.status + " · " + entry.machine.label,
      ),
    ),
  );
}
`;
    case "paneBar":
      return `
import React from "react";
export function ProjectPaneBar() {
  return React.createElement(
    "div",
    { className: "sws-pane-bar border-b px-3 py-2 text-xs font-medium text-muted-foreground" },
    "Persi · Board",
  );
}
`;
    case "fileViewer":
      return `
import React from "react";
export function LibraryFileViewer({ path }) {
  return React.createElement("div", { className: "p-4 text-xs" }, path);
}
`;
    default:
      return "export {};";
  }
}

async function startFixtureServer() {
  const distAssetsDir = NodePath.join(appDir, "dist/assets");
  const cssFile = (await NodeFSP.readdir(distAssetsDir)).find(
    (n) => n.startsWith("main-") && n.endsWith(".css"),
  );
  if (!cssFile) {
    throw new Error(
      `Missing compiled CSS in ${distAssetsDir}. Run "pnpm --filter @specweave-studio/web build" first.`,
    );
  }
  const absStubs = new Map(
    [...STUB_MAP.entries()].map(([rel, id]) => [NodePath.join(appDir, "src", rel), id]),
  );

  const server = await createServer({
    configFile: false,
    logLevel: "error",
    cacheDir: NodePath.join(repoDir, ".cache/board-scroll-fixture"),
    root: fixtureDir,
    plugins: [
      {
        name: "board-scroll-fixture-stubs",
        enforce: "pre",
        resolveId(source, importer) {
          if (!importer) return null;
          const target = source.startsWith("~/")
            ? NodePath.join(appDir, "src", source.slice(2))
            : source.startsWith(".")
              ? NodePath.resolve(NodePath.dirname(importer), source)
              : source.startsWith(NodePath.join(appDir, "src") + NodePath.sep)
                ? source
                : null;
          if (!target) return null;
          const normalized = target.replace(/\.(tsx?|jsx?)$/, "");
          const stubName = absStubs.get(normalized);
          if (stubName) return VIRTUAL_STUB_PREFIX + stubName;
          return null;
        },
        load(id) {
          if (id.startsWith(VIRTUAL_STUB_PREFIX)) {
            return stubModuleCode(id.slice(VIRTUAL_STUB_PREFIX.length));
          }
          return null;
        },
        configureServer(srv) {
          const handleRequest = async (req, res, next) => {
            if (req.url === "/favicon.ico") {
              res.statusCode = 204;
              res.end();
              return;
            }
            if (req.url?.split("?", 1)[0] !== "/") return next();
            const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="/@fs/${appDir}/dist/assets/${cssFile}"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/board-fixture.tsx"></script></body></html>`;
            res.setHeader("Content-Type", "text/html");
            res.end(await srv.transformIndexHtml("/", html));
          };
          srv.middlewares.use((req, res, next) => {
            void handleRequest(req, res, next).catch(next);
          });
        },
      },
      react(),
    ],
    resolve: { alias: { "~": NodePath.join(appDir, "src") } },
    server: {
      host: "127.0.0.1",
      port: Number(process.env.PROJECT_UI_PORT ?? 0),
      strictPort: Boolean(process.env.PROJECT_UI_PORT),
      fs: { allow: [repoDir] },
    },
  });
  await server.listen();
  const addr = server.httpServer?.address();
  const port = typeof addr === "object" && addr ? addr.port : 5793;
  return { server, origin: `http://127.0.0.1:${port}` };
}

async function setDark(page, on) {
  await page.evaluate((dark) => {
    const root = document.documentElement;
    root.classList.add("no-transitions");
    root.classList.toggle("dark", dark);
    root.style.backgroundColor = "";
    document.body.style.backgroundColor = "";
    void root.offsetHeight;
  }, on);
  await page.waitForTimeout(80);
}

await NodeFSP.mkdir(outputDir, { recursive: true });
const { chromium } = await loadPlaywright();
const executablePath = findChromiumExecutable();
const { server, origin } = await startFixtureServer();
let browser;

try {
  browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });

  const pageErrors = [];
  const summary = {};

  // 1. Desktop 1440x900: independent scroll, persistence, lifecycle, wait states, counts, light + dark.
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  desktop.on("pageerror", (e) => {
    console.error("[pageerror]", e.stack || e.message);
    pageErrors.push(`desktop: ${e.message}`);
  });
  desktop.on("console", (m) => {
    if (m.type() === "error") console.error("[console.error]", m.text());
  });
  await desktop.goto(origin);
  await desktop.locator('[data-group="planned"] [data-increment="1941-proposal-oauth"]').waitFor({
    timeout: 8_000,
  });
  await desktop.waitForTimeout(150);

  // Light desktop baseline screenshot
  await desktop.screenshot({ path: NodePath.join(outputDir, "board-desktop-1440-light.png") });

  // Verify layout mode, overflow, lifecycle separation, wait states, stale badge, and counts
  const desktopMetrics = await desktop.evaluate(() => {
    const board = document.querySelector(".sws-board");
    const columns = document.querySelector(".sws-board-columns");
    const plannedGroup = document.querySelector('[data-group="planned"]');
    const activeGroup = document.querySelector('[data-group="active"]');
    const readyToPostGroup = document.querySelector('[data-group="readyToPost"]');
    const reviewGroup = document.querySelector('[data-group="review"]');
    const scheduledGroup = document.querySelector('[data-group="scheduled"]');
    const plannedBody = plannedGroup?.querySelector(".sws-board-group-body");

    const groupIds = (el) =>
      [...(el?.querySelectorAll("[data-increment]") ?? [])].map((n) =>
        n.getAttribute("data-increment"),
      );

    const waitStates = [...document.querySelectorAll("[data-wait-state]")].map((n) => ({
      state: n.getAttribute("data-wait-state"),
      label: n.textContent?.trim(),
    }));
    const waitReasons = [...document.querySelectorAll(".sws-board-wait-reason")].map((n) =>
      n.textContent?.trim(),
    );
    const kindButtons = [...document.querySelectorAll(".sws-board-kind-pill")].map((b) => ({
      id: b.getAttribute("data-kind"),
      label: b.querySelector("span")?.textContent?.trim(),
      count: Number(b.querySelector(".sws-board-health-count")?.textContent?.trim() ?? -1),
    }));
    const summaryText = document.querySelector(".sws-board-summary")?.textContent?.trim() ?? "";

    return {
      boardLayout: board?.getAttribute("data-layout"),
      columnsLayout: columns?.getAttribute("data-layout"),
      pageOverflowX: document.documentElement.scrollWidth > window.innerWidth,
      plannedScrollHeight: plannedBody?.scrollHeight ?? 0,
      plannedClientHeight: plannedBody?.clientHeight ?? 0,
      plannedIds: groupIds(plannedGroup),
      activeIds: groupIds(activeGroup),
      readyToPostIds: groupIds(readyToPostGroup),
      readyToPostRoutineCount:
        readyToPostGroup?.querySelectorAll(".sws-board-routine-card").length ?? 0,
      reviewIds: groupIds(reviewGroup),
      scheduledHeading: scheduledGroup?.querySelector("h3")?.textContent?.trim() ?? "",
      staleActiveBadge:
        document
          .querySelector('[data-increment="1963-stale-runner"] [data-stale-active]')
          ?.textContent?.trim() ?? null,
      readyToPostTag:
        document
          .querySelector('[data-increment="1964-launch-thread"] [data-ready-to-post]')
          ?.textContent?.trim() ?? null,
      readyToPostAction:
        document
          .querySelector('[data-increment="1964-launch-thread"] .sws-board-action')
          ?.textContent?.trim() ?? null,
      waitStates,
      waitReasonCount: waitReasons.length,
      kindButtons,
      summaryText,
    };
  });

  NodeAssert.equal(desktopMetrics.boardLayout, "columns", "Desktop must use columns layout");
  NodeAssert.equal(
    desktopMetrics.pageOverflowX,
    false,
    "Desktop must not overflow page horizontally",
  );
  NodeAssert.ok(
    desktopMetrics.plannedScrollHeight > desktopMetrics.plannedClientHeight + 100,
    `Planned column must overflow vertically to scroll (${desktopMetrics.plannedScrollHeight} vs ${desktopMetrics.plannedClientHeight})`,
  );
  NodeAssert.ok(
    !desktopMetrics.plannedIds.includes("1960-scheduled-release"),
    "Scheduled increment must NEVER appear inside Planned",
  );
  NodeAssert.ok(
    desktopMetrics.scheduledHeading.includes("Scheduled"),
    `Scheduled drawer heading missing: ${desktopMetrics.scheduledHeading}`,
  );
  NodeAssert.deepEqual(desktopMetrics.readyToPostIds, ["1964-launch-thread"]);
  NodeAssert.equal(
    desktopMetrics.readyToPostRoutineCount,
    1,
    "prepareOnly routine draft must surface in Ready to post",
  );
  NodeAssert.deepEqual(desktopMetrics.reviewIds, ["1965-ci-cache", "1966-worktree-guard"]);
  NodeAssert.equal(desktopMetrics.staleActiveBadge, "No active runner");
  NodeAssert.equal(desktopMetrics.readyToPostTag, "Ready to post");
  NodeAssert.equal(desktopMetrics.readyToPostAction, "Review draft");

  // Open Scheduled drawer and verify both scheduled increment and scheduled routine appear inside
  await desktop.locator('[data-group="scheduled"] .sws-board-group-bar').click();
  await desktop.waitForTimeout(80);
  const scheduledOpen = await desktop.evaluate(() => {
    const g = document.querySelector('[data-group="scheduled"]');
    return {
      ids: [...(g?.querySelectorAll("[data-increment]") ?? [])].map((n) =>
        n.getAttribute("data-increment"),
      ),
      routines: g?.querySelectorAll(".sws-board-routine-card").length ?? 0,
      scheduledChip: g?.querySelector('[data-wait-state="scheduled"]')?.textContent?.trim() ?? null,
    };
  });
  NodeAssert.deepEqual(scheduledOpen.ids, ["1960-scheduled-release"]);
  NodeAssert.equal(scheduledOpen.routines, 1, "Scheduled drawer must contain scheduled routine");
  NodeAssert.equal(scheduledOpen.scheduledChip, "Scheduled");
  // Fold Scheduled back so columns have maximum height for scroll verification
  await desktop.locator('[data-group="scheduled"] .sws-board-group-bar').click();
  await desktop.waitForTimeout(80);

  // Verify explicit wait states rendered on Planned cards
  const observedWaitStates = new Set(desktopMetrics.waitStates.map((w) => w.state));
  for (const expectedState of [
    "proposal",
    "plan-only",
    "stopped",
    "approval",
    "blocked",
    "incomplete-spec",
    "queued",
    "ready",
    "unconfirmed",
  ]) {
    NodeAssert.ok(
      observedWaitStates.has(expectedState),
      `Missing expected wait-state chip: ${expectedState}`,
    );
  }
  NodeAssert.ok(
    desktopMetrics.waitReasonCount >= 9,
    "Expected 1-line wait reasons on waiting cards",
  );

  // Verify kind strip mathematical consistency (All === Engineering + Marketing)
  const kindMap = Object.fromEntries(desktopMetrics.kindButtons.map((k) => [k.id, k.count]));
  NodeAssert.equal(
    kindMap.all,
    (kindMap.engineering ?? 0) + (kindMap.marketing ?? 0),
    `Kind strip math mismatch: ${JSON.stringify(kindMap)}`,
  );
  NodeAssert.equal(
    kindMap.routines,
    2,
    `Expected 2 routines in kind strip, got ${kindMap.routines}`,
  );

  // Independent scroll test: scroll Planned to 260px and verify siblings stay at 0 and headings stay pinned
  const scrollCheck = await desktop.evaluate(() => {
    const plannedBody = document.querySelector('[data-group="planned"] .sws-board-group-body');
    const activeBody = document.querySelector('[data-group="active"] .sws-board-group-body');
    const reviewBody = document.querySelector('[data-group="review"] .sws-board-group-body');
    const doneBody = document.querySelector('[data-group="done"] .sws-board-group-body');
    plannedBody.scrollTop = 260;
    plannedBody.dispatchEvent(new Event("scroll"));
    const headings = [
      ...document.querySelectorAll(
        ".sws-board-columns > .sws-board-group > .sws-board-group-heading",
      ),
    ].map((h) => {
      const r = h.getBoundingClientRect();
      const btn = h.querySelector("button");
      btn?.focus();
      const focusable = document.activeElement === btn;
      btn?.blur();
      return {
        text: h.textContent?.trim(),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        focusable,
      };
    });
    return {
      plannedScrollTop: Math.round(plannedBody.scrollTop),
      activeScrollTop: Math.round(activeBody?.scrollTop ?? 0),
      reviewScrollTop: Math.round(reviewBody?.scrollTop ?? 0),
      doneScrollTop: Math.round(doneBody?.scrollTop ?? 0),
      headings,
    };
  });
  NodeAssert.equal(scrollCheck.plannedScrollTop, 260, "Planned column did not scroll to 260");
  NodeAssert.equal(
    scrollCheck.activeScrollTop,
    0,
    "Active column must not move when Planned scrolls",
  );
  NodeAssert.equal(
    scrollCheck.reviewScrollTop,
    0,
    "Ready to close must not move when Planned scrolls",
  );
  NodeAssert.equal(scrollCheck.doneScrollTop, 0, "Done must not move when Planned scrolls");
  for (const h of scrollCheck.headings) {
    NodeAssert.ok(
      h.top >= 0 && h.bottom <= 900,
      `Column heading "${h.text}" drifted out of viewport (${h.top}..${h.bottom})`,
    );
    NodeAssert.equal(h.focusable, true, `Column heading "${h.text}" must be keyboard-focusable`);
  }

  // Save scrolled desktop screenshot (shows Planned scrolled down while Active/Ready to post/Ready to close/Done stay at top!)
  await desktop.screenshot({
    path: NodePath.join(outputDir, "board-desktop-1440-scrolled-light.png"),
  });

  // AC-02 Scroll persistence across: (a) 30s refresh, (b) detail open/close, (c) tab unmount/remount, (d) search reset
  await desktop.evaluate(() => window.__boardFixture?.refresh());
  await desktop.waitForTimeout(80);
  const afterRefresh = await desktop.evaluate(() =>
    Math.round(
      document.querySelector('[data-group="planned"] .sws-board-group-body')?.scrollTop ?? -1,
    ),
  );
  NodeAssert.equal(afterRefresh, 260, "Planned scrollTop must persist across 30s refresh");

  await desktop.evaluate(() => window.__boardFixture?.setOpenIncrement("1941-proposal-oauth"));
  await desktop.waitForTimeout(80);
  await desktop.evaluate(() => window.__boardFixture?.setOpenIncrement(null));
  await desktop.waitForTimeout(80);
  const afterDetail = await desktop.evaluate(() =>
    Math.round(
      document.querySelector('[data-group="planned"] .sws-board-group-body')?.scrollTop ?? -1,
    ),
  );
  NodeAssert.equal(
    afterDetail,
    260,
    "Planned scrollTop must persist after opening & closing detail view",
  );

  await desktop.evaluate(() => window.__boardFixture?.toggleMount(false));
  await desktop.waitForTimeout(60);
  await desktop.evaluate(() => window.__boardFixture?.toggleMount(true));
  await desktop.waitForTimeout(100);
  const afterTabSwitch = await desktop.evaluate(() =>
    Math.round(
      document.querySelector('[data-group="planned"] .sws-board-group-body')?.scrollTop ?? -1,
    ),
  );
  NodeAssert.equal(
    afterTabSwitch,
    260,
    "Planned scrollTop must persist across tab unmount/remount",
  );

  // Dark desktop screenshot (with scroll preserved!)
  await setDark(desktop, true);
  await desktop.screenshot({ path: NodePath.join(outputDir, "board-desktop-1440-dark.png") });
  await setDark(desktop, false);

  // Typing search query resets scroll to 0
  const searchInput = desktop.locator('input[type="search"]');
  await searchInput.fill("1941");
  await desktop.waitForTimeout(380);
  const afterSearch = await desktop.evaluate(() =>
    Math.round(
      document.querySelector('[data-group="planned"] .sws-board-group-body')?.scrollTop ?? -1,
    ),
  );
  NodeAssert.equal(afterSearch, 0, "Changing search query must reset Planned scrollTop to 0");
  await searchInput.fill("");
  await desktop.waitForTimeout(380);

  // Horizontal overflow fallback check at 900x900 (wide columns layout >= 720px, 5 columns x 240px > 900px)
  await desktop.setViewportSize({ width: 900, height: 900 });
  await desktop.waitForTimeout(150);
  const horizontalFallback = await desktop.evaluate(() => {
    const track = document.querySelector('.sws-board-columns[data-layout="columns"]');
    return {
      hasColumnsTrack: Boolean(track),
      trackOverflowX: track ? track.scrollWidth > track.clientWidth : false,
      pageOverflowX: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
  NodeAssert.equal(
    horizontalFallback.hasColumnsTrack,
    true,
    "900px width stays in columns layout (>= 720px)",
  );
  NodeAssert.equal(
    horizontalFallback.trackOverflowX,
    true,
    "Columns track must fall back to horizontal scroll when columns exceed container width",
  );
  NodeAssert.equal(
    horizontalFallback.pageOverflowX,
    false,
    "Page itself must not overflow horizontally when columns track scrolls sideways",
  );
  await desktop.screenshot({ path: NodePath.join(outputDir, "board-medium-900-light.png") });
  await desktop.close();

  // 2. Narrow/split panel 680x900 (< 720px threshold -> stack mode with sticky headings)
  const medium = await browser.newPage({ viewport: { width: 680, height: 900 } });
  medium.on("pageerror", (e) => pageErrors.push(`medium: ${e.message}`));
  await medium.goto(origin);
  await medium.locator('[data-group="planned"] [data-increment="1941-proposal-oauth"]').waitFor({
    timeout: 8_000,
  });
  await medium.waitForTimeout(120);
  await medium.screenshot({ path: NodePath.join(outputDir, "board-narrow-680-light.png") });
  const mediumCheck = await medium.evaluate(() => {
    const board = document.querySelector(".sws-board");
    const heading = document.querySelector(
      '.sws-board-columns[data-layout="stack"] > .sws-board-group > .sws-board-group-heading',
    );
    return {
      layout: board?.getAttribute("data-layout"),
      pageOverflowX: document.documentElement.scrollWidth > window.innerWidth,
      headingPosition: heading ? getComputedStyle(heading).position : null,
    };
  });
  NodeAssert.equal(mediumCheck.layout, "stack", "680px panel must use stack layout");
  NodeAssert.equal(mediumCheck.pageOverflowX, false, "680px panel must not overflow horizontally");
  NodeAssert.equal(
    mediumCheck.headingPosition,
    "sticky",
    "Stack group headings must be position: sticky",
  );
  await medium.close();

  // 3. Mobile 390x844 (stack mode, sticky headings while scrolling, light + dark screenshots)
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  mobile.on("pageerror", (e) => pageErrors.push(`mobile: ${e.message}`));
  await mobile.goto(origin);
  await mobile.locator('[data-group="planned"] [data-increment="1941-proposal-oauth"]').waitFor({
    timeout: 8_000,
  });
  await mobile.waitForTimeout(120);
  await mobile.screenshot({ path: NodePath.join(outputDir, "board-mobile-390-light.png") });
  const mobileCheck = await mobile.evaluate(() => {
    const scroller = document.querySelector(".sws-threads-body.sws-board");
    const plannedHeading = document.querySelector(
      '[data-group="planned"] > .sws-board-group-heading',
    );
    scroller.scrollTop = 650;
    scroller.dispatchEvent(new Event("scroll"));
    const rect = plannedHeading.getBoundingClientRect();
    return {
      layout: scroller.getAttribute("data-layout"),
      pageOverflowX: document.documentElement.scrollWidth > window.innerWidth,
      headingPosition: getComputedStyle(plannedHeading).position,
      headingTopAfterScroll: Math.round(rect.top),
      scrollTop: Math.round(scroller.scrollTop),
    };
  });
  NodeAssert.equal(mobileCheck.layout, "stack", "390px viewport must use stack layout");
  NodeAssert.equal(
    mobileCheck.pageOverflowX,
    false,
    "390px viewport must not overflow horizontally",
  );
  NodeAssert.equal(mobileCheck.headingPosition, "sticky", "Mobile stack headings must be sticky");
  NodeAssert.ok(
    mobileCheck.headingTopAfterScroll >= 0 && mobileCheck.headingTopAfterScroll <= 844,
    `Mobile sticky heading should stay visible while scrolling (top=${mobileCheck.headingTopAfterScroll})`,
  );
  await setDark(mobile, true);
  await mobile.screenshot({ path: NodePath.join(outputDir, "board-mobile-390-dark.png") });
  await mobile.close();

  NodeAssert.deepEqual(pageErrors, [], `Page errors occurred: ${pageErrors.join("; ")}`);

  summary.desktop = {
    layout: desktopMetrics.boardLayout,
    plannedScroll: `${desktopMetrics.plannedScrollHeight}px / ${desktopMetrics.plannedClientHeight}px`,
    scrollPreserved: { afterRefresh, afterDetail, afterTabSwitch, afterSearch },
    horizontalFallback,
    waitStates: [...observedWaitStates].sort(),
    kindCounts: kindMap,
    scheduled: scheduledOpen,
    readyToPost: {
      increments: desktopMetrics.readyToPostIds,
      routines: desktopMetrics.readyToPostRoutineCount,
    },
  };
  summary.medium = mediumCheck;
  summary.mobile = mobileCheck;
  summary.screenshots = [
    "board-desktop-1440-light.png",
    "board-desktop-1440-scrolled-light.png",
    "board-desktop-1440-dark.png",
    "board-medium-900-light.png",
    "board-narrow-680-light.png",
    "board-mobile-390-light.png",
    "board-mobile-390-dark.png",
  ].map((f) => NodePath.join(outputDir, f));

  console.log(JSON.stringify({ ok: true, summary }, null, 2));
} finally {
  if (browser) await browser.close();
  await server.close();
}
