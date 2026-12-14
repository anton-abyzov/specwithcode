import { chromium, type Browser, type BrowserContext, type CDPSession } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import {
  armCloudGuard,
  guardedDomClick,
  heldByCloudGuard,
  inMainGuardWorld,
  type TabCommand,
} from "./cloudDeleteGuard.ts";
import { describeFocusedScript } from "./pageScripts.ts";

// Real-browser tests run only when this names a chrome-headless-shell, for
// example one Studio installed under <Studio home>/tools/chrome-headless-shell.
const executable = process.env.STUDIO_TEST_HEADLESS_SHELL;

const CONSOLE_URL = "https://console.cloud.google.com/iam-admin/settings";

const cdpCommand =
  (client: CDPSession): TabCommand =>
  (method, params) =>
    client.send(method as never, (params ?? {}) as never);

describe.runIf(executable !== undefined)("cloudDeleteGuard in a real browser", () => {
  let browser: Browser;
  let context: BrowserContext;

  beforeAll(async () => {
    browser = await chromium.launch({
      ...(executable === undefined ? {} : { executablePath: executable }),
      headless: true,
    });
    context = await browser.newContext();
  });

  afterAll(async () => {
    await context.close();
    await browser.close();
  });

  const openConsolePage = async (html: string) => {
    const page = await context.newPage();
    await page.route("https://console.cloud.google.com/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: html,
      });
    });
    await page.goto(CONSOLE_URL, { waitUntil: "domcontentloaded" });
    const client = await context.newCDPSession(page);
    await client.send("Page.enable");
    return { page, client, cdp: cdpCommand(client) };
  };

  it("stops an untrusted script click on a guarded button and lets it run once approved", async () => {
    const { page, cdp } = await openConsolePage(`<!doctype html>
      <body>
        <button id="del" onclick="window.__deleted = (window.__deleted || 0) + 1">Delete project</button>
      </body>`);
    try {
      const guarded = await armCloudGuard(cdp, undefined);
      expect(guarded.length).toBeGreaterThan(0);

      await page.evaluate('document.querySelector("#del").click()');

      const held = await heldByCloudGuard(cdp, guarded, undefined);
      expect(held).toMatchObject({
        provider: "Google Cloud",
        host: "console.cloud.google.com",
        via: "script",
      });
      expect(await page.evaluate("window.__deleted ?? 0")).toBe(0);

      // Once approved, the same script click succeeds.
      const approvedContexts = await armCloudGuard(cdp, held!.key);
      await page.evaluate('document.querySelector("#del").click()');
      expect(await heldByCloudGuard(cdp, approvedContexts, held!.key)).toBeNull();
      expect(await page.evaluate("window.__deleted ?? 0")).toBe(1);
    } finally {
      await page.close();
    }
  });

  it("scopes guardedDomClick exemption to the target element only", async () => {
    const { page, cdp } = await openConsolePage(`<!doctype html>
      <body>
        <button id="hidden" style="display:none">Benign action</button>
        <button id="del">Delete project</button>
        <script>
          window.__benign = 0;
          window.__deleted = 0;
          document.querySelector("#del").addEventListener("click", () => { window.__deleted++; });
          document.querySelector("#hidden").addEventListener("click", () => {
            window.__benign++;
            document.querySelector("#del").click();
          });
        </script>
      </body>`);
    try {
      const guarded = await armCloudGuard(cdp, undefined);
      const clicked = await guardedDomClick(cdp, { selector: "#hidden" });
      expect(clicked).toBe(true);

      const held = await heldByCloudGuard(cdp, guarded, undefined);
      expect(held).toMatchObject({
        provider: "Google Cloud",
        host: "console.cloud.google.com",
        via: "script",
      });
      expect(await page.evaluate("window.__benign")).toBe(1);
      expect(await page.evaluate("window.__deleted")).toBe(0);
    } finally {
      await page.close();
    }
  });

  it("does not exempt untrusted clicks triggered by a non-activating key press", async () => {
    const { page, client, cdp } = await openConsolePage(`<!doctype html>
      <body>
        <button id="del">Delete project</button>
        <script>
          window.__deleted = 0;
          const del = document.querySelector("#del");
          del.addEventListener("click", () => { window.__deleted++; });
          del.addEventListener("keydown", (event) => {
            if (event.key === "a") del.click();
          });
          del.focus();
        </script>
      </body>`);
    try {
      const guarded = await armCloudGuard(cdp, undefined);
      await client.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "a",
        code: "KeyA",
        windowsVirtualKeyCode: 65,
        nativeVirtualKeyCode: 65,
        text: "a",
        unmodifiedText: "a",
      });
      await client.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "a",
        code: "KeyA",
        windowsVirtualKeyCode: 65,
        nativeVirtualKeyCode: 65,
      });

      const held = await heldByCloudGuard(cdp, guarded, undefined);
      expect(held).toMatchObject({
        provider: "Google Cloud",
        host: "console.cloud.google.com",
        via: "script",
      });
      expect(await page.evaluate("window.__deleted")).toBe(0);
    } finally {
      await page.close();
    }
  });

  it("reads the real focused control in the isolated world even when Document.prototype.activeElement is overridden", async () => {
    const { page, cdp } = await openConsolePage(`<!doctype html>
      <body>
        <button id="del">Delete project</button>
        <script>
          document.querySelector("#del").focus();
          Object.defineProperty(Document.prototype, "activeElement", {
            configurable: true,
            get() { return document.body; },
          });
        </script>
      </body>`);
    try {
      // Main world sees the spoofed body.
      expect(await page.evaluate("document.activeElement?.tagName")).toBe("BODY");
      // Isolated guard world still sees the real focused button.
      const inspected = await inMainGuardWorld<{
        url: string;
        items: Array<{ label: string; context: string }>;
      }>(cdp, describeFocusedScript(true));
      expect(inspected.available).toBe(true);
      if (inspected.available) {
        expect(inspected.value.url).toBe(CONSOLE_URL);
        expect(inspected.value.items.some((item) => item.label === "Delete project")).toBe(true);
      }
    } finally {
      await page.close();
    }
  });

  it("finds a destructive button inside a modal dialog when pressing Enter in an unattached confirmation input", async () => {
    const { page, cdp } = await openConsolePage(`<!doctype html>
      <body>
        <div role="dialog" aria-label="Delete project my-prod">
          <input id="confirm" type="text" placeholder="Type project ID" />
          <button type="button">Cancel</button>
          <button type="button">Delete project</button>
        </div>
        <script>document.querySelector("#confirm").focus();</script>
      </body>`);
    try {
      const inspected = await inMainGuardWorld<{
        url: string;
        items: Array<{ label: string; context: string }>;
      }>(cdp, describeFocusedScript(true));
      expect(inspected.available).toBe(true);
      if (inspected.available) {
        expect(inspected.value.items.some((item) => item.label === "Delete project")).toBe(true);
      }
    } finally {
      await page.close();
    }
  });
});
