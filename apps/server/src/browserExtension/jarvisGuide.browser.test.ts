import { chromium, type Browser, type CDPSession } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { showGuide } from "./jarvisGuide.ts";

const executable = process.env.STUDIO_TEST_HEADLESS_SHELL;
const url = "https://settings.example.test/site";
const field = '<label>Site name<input type="text"></label>';

describe.runIf(executable)("Jarvis Guide in isolated Chrome", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch({
      ...(executable ? { executablePath: executable } : {}),
      headless: true,
    });
  });
  afterAll(async () => {
    await browser.close();
  });

  async function fixture(body: string, address = url) {
    const context = await browser.newContext({ viewport: { width: 900, height: 540 } });
    await context.route("**/*", (route) => route.fulfill({ contentType: "text/html", body }));
    const page = await context.newPage();
    await page.goto(address);
    const other = await context.newPage();
    await other.goto("https://other.example.test/");
    const session: CDPSession = await context.newCDPSession(page);
    const commands: string[] = [];
    const command = (method: string, params?: object) => {
      commands.push(method);
      return session.send(method as never, (params ?? {}) as never);
    };
    return { context, page, other, commands, command, session };
  }

  it("brings forward just the selected tab and marks the actual field without input or exposing its value", async () => {
    const f = await fixture(`<!doctype html><style>
      body{background:#f5f6f8;color:#192740;font:17px system-ui;margin:0}
      header{background:#172c40;padding:20px 38px;color:white;font-weight:600}
      main{margin:42px auto;width:530px;background:white;padding:26px 42px 44px;border:1px solid #dce2ea;border-radius:16px}
      h1{font-size:28px;margin:0 0 8px}p{margin:0 0 26px;color:#536078}
      label{display:block;font-weight:550;margin-top:16px;font-size:15px}
      input{display:block;margin:6px 0 12px;width:100%;border:1px solid #9faabc;border-radius:7px;padding:12px;font:16px system-ui;box-sizing:border-box}
      </style><header>Workspace &nbsp; / &nbsp; Settings</header>
      <main><h1>Site settings</h1><p>Choose the name people will see in their browser.</p>
      <label>Website address<input placeholder="example.test"></label>${field}</main>
      <script>
      window.actions = [];
      for(const type of ['click','input','submit','focusin']) addEventListener(type, () => actions.push(type));
      Object.defineProperty(HTMLInputElement.prototype, 'value', {get(){throw Error('value read')}});
      </script>`);
    try {
      await showGuide(f.command, url, "Site name", async () => true);
      expect(f.commands).toContain("Page.bringToFront");
      expect(f.commands.some((m) => m.startsWith("Input."))).toBe(false);
      expect(await f.page.evaluate("window.actions")).toEqual([]);
      const cue = f.page.locator("[data-persi-guide]");
      expect(await cue.count()).toBe(1);
      expect(await f.other.locator("[data-persi-guide]").count()).toBe(0);
      if (process.env.JARVIS_EVIDENCE)
        await f.page.screenshot({ path: process.env.JARVIS_EVIDENCE + "/guide.png" });
      await f.page.keyboard.press("Escape");
      expect(await cue.count()).toBe(0);
    } finally {
      await f.context.close();
    }
  });

  it("survives detach and a stable resize, then clears when the target moves", async () => {
    const f = await fixture('<label>Site name<input id="acc-name"></label>');
    try {
      await showGuide(f.command, url, "Site name", async () => true);
      await f.session.detach();
      const cue = f.page.locator("[data-persi-guide]");
      await f.page.setViewportSize({ width: 900, height: 610 });
      await f.page.evaluate(
        "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))",
      );
      expect(await cue.count()).toBe(1);
      await f.page.evaluate("document.body.style.marginTop='100px'");
      await cue.waitFor({ state: "detached", timeout: 2000 });
    } finally {
      await f.context.close();
    }
  });

  it("rechecks a centered field when the viewport changes during focus and after detach", async () => {
    const f = await fixture(
      "<style>body{display:grid;place-items:center;height:100vh;margin:0}</style>" + field,
    );
    try {
      const cue = f.page.locator("[data-persi-guide]");
      const fieldBox = () => f.page.locator("input").boundingBox();
      const before = await fieldBox();
      await showGuide(f.command, url, "Site name", async () => {
        await f.page.setViewportSize({ width: 900, height: 502 });
        return true;
      });
      const moved = await fieldBox();
      expect(moved!.y).toBeLessThan(before!.y);
      expect((await cue.boundingBox())?.y).toBeCloseTo(moved!.y - 5);
      await f.session.detach();
      await f.page.setViewportSize({ width: 900, height: 540 });
      await expect.poll(async () => (await cue.boundingBox())?.y).toBeCloseTo(before!.y - 5);
      await f.page.keyboard.press("Escape");
      expect(await cue.count()).toBe(0);
    } finally {
      await f.context.close();
    }
  });

  it("dismisses instead of following a replaced, ambiguous, obscured or private target on resize", async () => {
    for (const change of [
      "document.body.innerHTML = document.body.innerHTML",
      "document.body.insertAdjacentHTML('beforeend', '<input aria-label=\"Site name\">')",
      "document.body.insertAdjacentHTML('beforeend', '<div style=\"position:fixed;inset:0\"></div>')",
      "document.body.insertAdjacentHTML('beforeend', '<input type=password>')",
    ]) {
      const f = await fixture(field);
      try {
        await showGuide(f.command, url, "Site name", async () => true);
        await f.page.evaluate(change);
        await f.page.setViewportSize({ width: 900, height: 502 });
        await f.page.locator("[data-persi-guide]").waitFor({ state: "detached", timeout: 1500 });
      } finally {
        await f.context.close();
      }
    }
  });

  it("returns while the public ARIA control is still marked", async () => {
    const address = "https://settings.example.test/kibana/botpress/blog/index/catalog/info";
    const f = await fixture(
      '<div role="switch" id="design-input" name="session_expiry">Public page</div><div role="link">Documentation</div><div role="checkbox">Visible</div>',
      address,
    );
    try {
      for (const name of ["Public page", "Documentation", "Visible"]) {
        await showGuide(f.command, address, name, async () => true);
        const cue = f.page.locator("[data-persi-guide]");
        expect(await cue.count()).toBe(1);
        await f.page.keyboard.press("Escape");
        expect(await cue.count()).toBe(0);
      }
    } finally {
      await f.context.close();
    }
  });

  it("does not take focus for an obscured, duplicate, private or missing control", async () => {
    for (const body of [
      field + field,
      field + '<div style="position:fixed;inset:0"></div>',
      '<input type="password" aria-label="Site name">',
      '<input type="password">' + field,
      '<input id="cc-number" aria-label="Site name">',
      '<input id="otpCode" aria-label="Site name">',
      '<input autocomplete="one-time-code" aria-label="Site name">',
      '<input name="card_expiry" aria-label="Site name">',
      '<input autocomplete="cc-number" aria-label="Site name">',
      "<button>Something else</button>",
    ]) {
      const f = await fixture(body);
      try {
        await expect(showGuide(f.command, url, "Site name", async () => true)).rejects.toThrow();
        expect(f.commands).not.toContain("Page.bringToFront");
      } finally {
        await f.context.close();
      }
    }
  });

  it("does not mark a replacement control or a tab that lost focus", async () => {
    const f = await fixture(field);
    try {
      await expect(
        showGuide(f.command, url, "Site name", async () => {
          await f.page.evaluate("document.body.innerHTML = document.body.innerHTML");
          await f.page.setViewportSize({ width: 900, height: 502 });
          return true;
        }),
      ).rejects.toMatchObject({ code: "element_not_found" });
      await expect(showGuide(f.command, url, "Site name", async () => false)).rejects.toMatchObject(
        { code: "not_foreground" },
      );
      expect(await f.page.locator("[data-persi-guide]").count()).toBe(0);
    } finally {
      await f.context.close();
    }
  });
});
