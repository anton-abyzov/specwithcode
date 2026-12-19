// @effect-diagnostics nodeBuiltinImport:off -- real loopback relay and a disposable Chrome for Testing profile.
import { NodeWS } from "@effect/platform-node/NodeSocket";
import * as NodeURL from "node:url";
import { chromium } from "playwright-core";
import { expect, it } from "vite-plus/test";
import { encodePairingCode } from "./BrowserExtension.ts";
import { ChromeTools } from "./chromeTools.ts";
import { setup } from "./fakeChrome.testkit.ts";

// Chrome's headless shell cannot load extensions. Use the full testing binary,
// never a personal profile. A native window manager is outside this check.
const executable = process.env.STUDIO_TEST_CHROME_FOR_TESTING;
const path = NodeURL.fileURLToPath(new URL("../../../chrome-extension/", import.meta.url));

it.runIf(executable)(
  "switches tabs through the paired extension and keeps the cue after debugger detach",
  async () => {
    const { extension, token } = setup();
    const calls: string[] = [];
    const focusEmulation: boolean[] = [];
    const server = new NodeWS.WebSocketServer({ host: "127.0.0.1", port: 0 });
    try {
      if (!server.address())
        await new Promise<void>((resolve) => server.once("listening", resolve));
      const address = server.address();
      if (!address || typeof address !== "object") throw new Error("Missing loopback port");
      server.on("connection", (socket) => {
        const relay = extension.hub.open({
          send(frame) {
            const { method, params } = JSON.parse(frame);
            calls.push(method);
            if (
              method === "chrome.debugger.sendCommand" &&
              params[1] === "Emulation.setFocusEmulationEnabled"
            )
              focusEmulation.push(params[2].enabled);
            socket.send(frame);
          },
          close: (code, reason) => socket.close(code, reason),
        });
        socket.on("message", (data) => relay.receive(data.toString()));
        socket.on("close", () => relay.closed());
      });
      const context = await chromium.launchPersistentContext("", {
        ...(executable ? { executablePath: executable } : {}),
        channel: "chromium",
        headless: true,
        args: [
          "--disable-extensions-except=" + path,
          "--load-extension=" + path,
          "--disable-background-networking",
        ],
      });
      try {
        context.setDefaultTimeout(5000);
        const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
        const popup = context.pages()[0]!;
        await popup.goto(worker.url().replace("background.js", "popup.html"));
        const code = encodePairingCode(
          `ws://127.0.0.1:${address.port}/api/browser-relay`,
          token,
          "Fixture",
        );
        const paired = await popup.evaluate(
          `chrome.runtime.sendMessage({type:"pair",label:"Work",code:${JSON.stringify(code)}}).then(r=>r.ok)`,
        );
        expect(paired).toBe(true);
        await expect.poll(() => extension.hub.profiles().length).toBe(1);
        const url = "https://settings.example.test/site";
        await context.route("**/*", (route) =>
          route.fulfill({
            contentType: "text/html",
            body: "<style>body{margin:0;display:grid;height:100vh;place-items:center}</style><label>Site name<input></label>",
          }),
        );
        const page = await context.newPage();
        await page.goto(url);
        const other = await context.newPage();
        await other.goto("https://other.example.test/");
        const tools = new ChromeTools(extension.hub);
        const target = async () =>
          (await tools.tabs("worker", "Work")).tabs.find((tab) => tab.url === url)!;
        const tab = await target();
        expect(tab.guideTarget).toBeTruthy();
        expect(tab.active).toBe(false);
        const group = await worker.evaluate(`chrome.tabs.group({tabIds:[${tab.tabId}]})`);
        expect(group).toBeGreaterThanOrEqual(0);
        expect(
          await tools.showJarvis(
            "worker",
            {
              machine: "local",
              profile: "Work",
              tabId: tab.tabId,
              guideTarget: tab.guideTarget!,
              control: "Site name",
            },
            () => true,
          ),
        ).toMatchObject({ shown: true });
        expect(calls).toContain("persi.guideFocus");
        expect(calls.at(-1)).toBe("chrome.debugger.detach");
        expect((await target()).active).toBe(true);
        expect(await worker.evaluate(`chrome.tabs.get(${tab.tabId}).then(t=>t.groupId)`)).toBe(
          group,
        );
        const cue = page.locator("[data-persi-guide]");
        await page.setViewportSize({ width: 1280, height: 770 });
        await page.evaluate(
          "new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))",
        );
        expect(await cue.count()).toBe(1);
        expect((await cue.boundingBox())?.y).toBeCloseTo(
          (await page.locator("input").boundingBox())!.y - 5,
        );
        expect(await other.locator("[data-persi-guide]").count()).toBe(0);
        await page.keyboard.press("Escape");
        expect(await cue.count()).toBe(0);

        // The worker already inspected this tab during setup. It needs to
        // send the public instruction while the marker is still on screen.
        const selected = { profile: "Work", tabId: tab.tabId };
        await tools.snapshot("worker", selected);
        expect(focusEmulation.at(-1)).toBe(true);
        const shown = await tools.showJarvis(
          "worker",
          {
            ...selected,
            machine: "local",
            guideTarget: (await target()).guideTarget!,
            control: "Site name",
          },
          () => true,
        );
        expect(shown.shown).toBe(true);
        expect(await cue.count()).toBe(1);
        expect(focusEmulation.at(-1)).toBe(false);
        await page.keyboard.press("Escape");
        await tools.snapshot("worker", selected);
        expect(focusEmulation.at(-1)).toBe(true);
        expect(await cue.count()).toBe(0);
      } finally {
        await context.close();
      }
    } finally {
      for (const socket of server.clients) socket.terminate();
      server.close();
    }
  },
);
