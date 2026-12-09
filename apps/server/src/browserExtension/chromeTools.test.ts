// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off -- drives the plain relay hub with a fake extension.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import { BROWSER_EXTENSION_STORE_ID } from "@specweave-studio/contracts";
import { afterAll, describe, expect, it } from "vite-plus/test";

import {
  encodePairingCode,
  makeBrowserExtension,
  relayRequestAllowed,
  tokensEqual,
} from "./BrowserExtension.ts";
import { ChromeTools, checkUrl, noProfileHint } from "./chromeTools.ts";
import { parseHeldCloudClick } from "@specweave-studio/shared/destructiveCloudAction";
import {
  appendChunkScript,
  clearUploadScript,
  describeTargetScript,
  setFilesScript,
} from "./pageScripts.ts";
import { connectFake, setup } from "./fakeChrome.testkit.ts";
import {
  BrowserRelayError,
  CLOSE_REASON_UNPAIRED,
  CLOSE_REJECTED,
  CLOSE_REPLACED,
  OTHER_BROWSERS_LAST,
  parseHello,
  TAB_IDLE_MS,
  UNNAMED_PROFILE,
} from "./relayHub.ts";
import {
  BROWSER_EXTENSION_DIR,
  isPaired,
  PAIRING_FILE,
  parsePairingState,
} from "./pairingState.ts";

describe("pairing", () => {
  it("encodes a loopback relay URL, a long token and the machine name", () => {
    const { json, extension, stateDir } = setup();
    expect(json.u).toBe("ws://127.0.0.1:8319/api/browser-relay");
    expect(json.t.length).toBeGreaterThanOrEqual(32);
    expect(json.m).toBe("mac");
    // The token survives a restart.
    const again = makeBrowserExtension({ stateDir, port: 8319, machineName: "mac" });
    expect(again.pairing(false).pairingCode).toBe(extension.pairing(false).pairingCode);
    expect(encodePairingCode("ws://127.0.0.1:1/x", "t", "m")).toMatch(/^swc-chrome:1:/);
  });

  it("advertises a heartbeat and answers ping with pong", () => {
    const { extension, token } = setup();
    const fake = connectFake(extension, token);
    expect(fake.notifications[0]).toMatchObject({
      method: "welcome",
      params: { machine: "mac", heartbeat: true },
    });
    fake.session.receive(JSON.stringify({ method: "ping" }));
    expect(fake.notifications.at(-1)).toEqual({ method: "pong" });
    // A ping before the hello is not a hello.
    const early = connectFake(extension, "x".repeat(43));
    expect(early.notifications).toEqual([]);
  });

  it("rejects a wrong token and drops every profile on reset", () => {
    const { extension, token } = setup();
    const wrong = connectFake(extension, "x".repeat(43));
    expect(wrong.closed[0]?.code).toBe(CLOSE_REJECTED);
    const right = connectFake(extension, token);
    expect(extension.hub.profiles()).toHaveLength(1);
    extension.pairing(true);
    expect(right.closed.at(-1)?.code).toBe(CLOSE_REJECTED);
    expect(extension.hub.profiles()).toHaveLength(0);
  });

  it("records a pairing once a profile connects, and forgets it on reset", () => {
    const { extension, token, stateDir } = setup();
    const file = NodePath.join(stateDir, BROWSER_EXTENSION_DIR, PAIRING_FILE);
    const read = () => NodeFS.readFileSync(file, "utf8");
    // A shown code alone is not a pairing; a wrong code does not pair either.
    expect(isPaired(read())).toBe(false);
    connectFake(extension, "x".repeat(43));
    expect(isPaired(read())).toBe(false);
    connectFake(extension, token);
    expect(isPaired(read())).toBe(true);
    const first = parsePairingState(read());
    expect(first.token).toBe(token);
    // Reconnects keep the first connection time; a restart keeps the pairing.
    connectFake(extension, token);
    expect(parsePairingState(read()).connectedAt).toBe(first.connectedAt);
    const again = makeBrowserExtension({ stateDir, port: 8319, machineName: "mac" });
    expect(again.pairing(false).pairingCode).toBe(extension.pairing(false).pairingCode);
    expect(isPaired(read())).toBe(true);
    extension.pairing(true);
    expect(isPaired(read())).toBe(false);
    expect(isPaired(null)).toBe(false);
    expect(isPaired("not json")).toBe(false);
  });

  it("forgets the pairing when the last connected profile is unpaired in its popup", () => {
    const { extension, token, stateDir } = setup();
    const file = NodePath.join(stateDir, BROWSER_EXTENSION_DIR, PAIRING_FILE);
    const read = () => NodeFS.readFileSync(file, "utf8");
    const work = connectFake(extension, token, "Work", undefined, "work-instance");
    const home = connectFake(extension, token, "Home", undefined, "home-instance");
    // Chrome quitting or a dropped socket is not an unpair: the extension comes back.
    work.session.closed();
    expect(isPaired(read())).toBe(true);
    const again = connectFake(extension, token, "Work", undefined, "work-instance");
    // Another profile still holds the code.
    again.session.closed(CLOSE_REASON_UNPAIRED);
    expect(isPaired(read())).toBe(true);
    home.session.closed(CLOSE_REASON_UNPAIRED);
    expect(isPaired(read())).toBe(false);
    expect(parsePairingState(read()).token).toBe(token);
    // Pairing again records it again.
    connectFake(extension, token, "Home", undefined, "home-instance");
    expect(isPaired(read())).toBe(true);
  });

  it("compares tokens in constant time and refuses empty ones", () => {
    expect(tokensEqual("abc", "abc")).toBe(true);
    expect(tokensEqual("abc", "abd")).toBe(false);
    expect(tokensEqual("", "")).toBe(false);
  });
});

describe("relayRequestAllowed", () => {
  const ok = {
    remoteAddress: "127.0.0.1",
    origin: `chrome-extension://${BROWSER_EXTENSION_STORE_ID}`,
    headers: {},
  };
  it("accepts the extension from loopback", () => expect(relayRequestAllowed(ok)).toBe(true));
  it("refuses other machines, web pages and proxied requests", () => {
    // Any other extension origin is refused now; only the store copy may connect.
    expect(relayRequestAllowed({ ...ok, origin: "chrome-extension://abc" })).toBe(false);
    expect(relayRequestAllowed({ ...ok, remoteAddress: "192.168.1.5" })).toBe(false);
    expect(relayRequestAllowed({ ...ok, origin: "https://evil.example" })).toBe(false);
    expect(relayRequestAllowed({ ...ok, origin: undefined })).toBe(false);
    expect(relayRequestAllowed({ ...ok, headers: { "x-forwarded-for": "1.2.3.4" } })).toBe(false);
  });
});

describe("ChromeTools", () => {
  it("explains how to connect when no profile is paired", async () => {
    const { extension } = setup();
    const tools = new ChromeTools(extension.hub);
    expect(tools.profiles("t1").profiles).toEqual([]);
    await expect(tools.open("t1", { url: "https://example.com" })).rejects.toMatchObject({
      code: "not_connected",
      message: expect.stringContaining(OTHER_BROWSERS_LAST),
    });
  });

  it("says which profile went away, when and why, once one has connected", () => {
    const { extension, token } = setup();
    const tools = new ChromeTools(extension.hub);
    expect(tools.profiles("t1").hint).toMatch(/installing the extension first/);
    const fake = connectFake(extension, token, "m4-specwithcode");
    fake.session.closed();
    const { profiles, hint } = tools.profiles("t1");
    expect(profiles).toEqual([]);
    expect(hint).toMatch(/"m4-specwithcode" disconnected 0 min ago \(\d{4}-\d\d-\d\dT/);
    expect(hint).toContain("The extension disconnected.");
    expect(hint).toContain("reconnects on its own");
    expect(hint).toContain(OTHER_BROWSERS_LAST);
    connectFake(extension, token, "m4-specwithcode");
    extension.pairing(true);
    expect(tools.profiles("t1").hint).toContain("The pairing code was reset");
    expect(noProfileHint(null, 0)).toContain("Stop and ask the user to pair");
    expect(noProfileHint(null, 0)).toContain(OTHER_BROWSERS_LAST);
    expect(noProfileHint({ label: "Work", at: 0, reason: "x" }, 5 * 60_000)).toContain(
      '"Work" disconnected 5 min ago (1970-01-01T00:00:00.000Z): x.',
    );
  });

  describe("upload", () => {
    const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "chrome-upload-"));
    const first = NodePath.join(scratch, "a.jpg");
    const second = NodePath.join(scratch, "b.png");
    NodeFS.writeFileSync(first, Buffer.alloc(2_000_000, 7));
    NodeFS.writeFileSync(second, "two");
    afterAll(() => NodeFS.rmSync(scratch, { recursive: true, force: true }));
    const scripts = (fake: ReturnType<typeof connectFake>) =>
      fake.calls
        .filter((call) => call.method === "chrome.debugger.sendCommand")
        .map((call) => String((call.params?.[2] as { expression?: string })?.expression ?? ""));

    it("keeps interleaved same-page uploads and their cleanup separate", async () => {
      const input = { files: [] as File[], dispatchEvent: () => true };
      const page = NodeVM.createContext({
        window: {},
        document: { querySelectorAll: () => [input] },
        location: { href: "https://example.test/upload" },
        atob,
        Event,
        File,
        DataTransfer: class {
          readonly files: File[] = [];
          readonly items = { add: (file: File) => this.files.push(file) };
        },
      });
      const run = (script: string) => NodeVM.runInContext(script, page);
      const href = "https://example.test/upload";
      run(appendChunkScript("first", 0, "YQ==", href));
      run(appendChunkScript("second", 0, "Yg==", href));
      run(setFilesScript("first", {}, [{ name: "a.txt", type: "text/plain", size: 1 }], href));
      expect(await input.files[0]?.text()).toBe("a");
      run(clearUploadScript("first"));
      run(setFilesScript("second", {}, [{ name: "b.txt", type: "text/plain", size: 1 }], href));
      expect(await input.files[0]?.text()).toBe("b");
      // The page swapped in a one-file input while two files were on their way.
      run(appendChunkScript("pair", 0, "YQ==", href));
      run(appendChunkScript("pair", 1, "Yg==", href));
      const pair = [
        { name: "a.txt", type: "text/plain", size: 1 },
        { name: "b.txt", type: "text/plain", size: 1 },
      ];
      expect(run(setFilesScript("pair", {}, pair, href))).toMatchObject({
        error: expect.stringContaining("takes one file"),
      });
      expect(await input.files[0]?.text()).toBe("b");
    });

    it("streams every file in chunks, then sets them on the input in order", async () => {
      const { extension, token } = setup();
      const fake = connectFake(extension, token);
      const tools = new ChromeTools(extension.hub);
      await tools.open("t1", { url: "https://example.com" });
      await tools.upload("t1", { paths: [first, second] });
      const sent = scripts(fake);
      expect(sent.filter((s) => s.includes("atob(")).length).toBe(4);
      const set = sent.find((s) => s.includes("new DataTransfer"))!;
      expect(set.indexOf("a.jpg")).toBeLessThan(set.indexOf("b.png"));
      expect(set).toContain("image/jpeg");
      expect(set).toContain("'change'");
    });

    it("refuses a bad path before the page gets anything", async () => {
      const { extension, token } = setup();
      const fake = connectFake(extension, token);
      const tools = new ChromeTools(extension.hub);
      await tools.open("t1", { url: "https://example.com" });
      for (const path of ["relative.jpg", scratch, NodePath.join(scratch, "missing.jpg")])
        await expect(tools.upload("t1", { paths: [path] })).rejects.toMatchObject({
          code: "invalid_request",
        });
      expect(scripts(fake).some((s) => s.includes("atob("))).toBe(false);
    });

    it("refuses more than the size limit", async () => {
      const { extension, token } = setup();
      connectFake(extension, token);
      const tools = new ChromeTools(extension.hub);
      await tools.open("t1", { url: "https://example.com" });
      const big = NodePath.join(scratch, "big.mov");
      NodeFS.closeSync(NodeFS.openSync(big, "w"));
      NodeFS.truncateSync(big, 100 * 1024 * 1024 + 1);
      await expect(tools.upload("t1", { paths: [big] })).rejects.toThrow("100 MiB");
    });

    it("refuses a file that grows after the checks, without sending past its checked size", async () => {
      const { extension, token } = setup();
      const fake = connectFake(extension, token);
      const tools = new ChromeTools(extension.hub);
      await tools.open("t1", { url: "https://example.com" });
      const growing = NodePath.join(scratch, "growing.jpg");
      NodeFS.writeFileSync(growing, Buffer.alloc(1_500_000, 1));
      // The file grows once the page is asked about its input, after the size check.
      const call = extension.hub.call.bind(extension.hub);
      let grown = false;
      extension.hub.call = ((...args: Parameters<typeof call>) => {
        const expression = (args[2] as unknown[] | undefined)?.[2] as
          | { expression?: string }
          | undefined;
        if (!grown && typeof expression?.expression === "string") {
          grown = true;
          NodeFS.appendFileSync(growing, Buffer.alloc(1_000_000, 2));
        }
        return call(...args);
      }) as typeof call;
      await expect(tools.upload("t1", { paths: [growing] })).rejects.toThrow(
        "changed while it was being uploaded",
      );
      const sent = scripts(fake);
      const bytes = sent
        .filter((s) => s.includes("atob("))
        .reduce(
          (total, s) =>
            total + Buffer.from(/atob\("([A-Za-z0-9+/=]+)"\)/.exec(s)![1]!, "base64").length,
          0,
        );
      expect(bytes).toBe(1_500_000);
      expect(sent.some((s) => s.includes("new DataTransfer"))).toBe(false);
    });
  });

  it("reads the control a click presses and the dialog that holds it (1679)", () => {
    const dialog = { innerText: "Delete project?\n\n  Deleting this project removes its servers." };
    const button = {
      getAttribute: (name: string) => (name === "aria-label" ? " Delete " : null),
      closest: (selector: string) => (selector.startsWith("dialog") ? dialog : null),
    };
    const span = { closest: (selector: string) => (selector.startsWith("button") ? button : null) };
    const page = NodeVM.createContext({
      CSS: { escape: (value: string) => value },
      document: {
        querySelector: (selector: string) =>
          selector === '[data-swc-ref="e7"]' ? span : selector === "#lone" ? button : null,
      },
      location: { href: "https://console.hetzner.cloud/projects" },
    });
    expect(NodeVM.runInContext(describeTargetScript({ ref: "e7" }), page)).toEqual({
      label: "Delete",
      context: "Delete project? Deleting this project removes its servers.",
      url: "https://console.hetzner.cloud/projects",
    });
    button.closest = () => null;
    expect(NodeVM.runInContext(describeTargetScript({ selector: "#lone" }), page)).toMatchObject({
      label: "Delete",
      context: "",
    });
    expect(NodeVM.runInContext(describeTargetScript({ selector: "#gone" }), page)).toBeNull();
  });

  it("holds a click that shuts down a cloud project until that action is approved (1679)", async () => {
    const { extension, token } = setup();
    const fake = connectFake(extension, token);
    const tools = new ChromeTools(extension.hub);
    await tools.open("t1", { url: "https://console.cloud.google.com/iam-admin/settings" });
    const mouse = () =>
      fake.calls.filter(
        (c) =>
          c.method === "chrome.debugger.sendCommand" && c.params[1] === "Input.dispatchMouseEvent",
      ).length;
    fake.target = {
      label: "Shut down",
      context: "",
      url: "https://console.cloud.google.com/iam-admin/settings?project=example",
    };
    const refused = await tools.click("t1", { ref: "e1" }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(BrowserRelayError);
    expect((refused as BrowserRelayError).code).toBe("needs_approval");
    expect(parseHeldCloudClick((refused as BrowserRelayError).message)).toEqual({
      provider: "Google Cloud",
      host: "console.cloud.google.com",
      action: "Shut down project",
      key: "console.cloud.google.com|project",
      label: "Shut down",
    });
    expect(mouse()).toBe(0);

    // Another action's approval does not open this one.
    await expect(
      tools.click(
        "t1",
        { ref: "e1" },
        { approvedCloudAction: "console.cloud.google.com|billing account" },
      ),
    ).rejects.toMatchObject({ code: "needs_approval" });
    expect(mouse()).toBe(0);

    await tools.click(
      "t1",
      { ref: "e1" },
      { approvedCloudAction: "console.cloud.google.com|project" },
    );
    expect(mouse()).toBe(3);

    // An ordinary button on the same console is clicked with no approval.
    fake.target = { ...fake.target, label: "Create project" };
    await tools.click("t1", { ref: "e1" });
    expect(mouse()).toBe(6);
    // So is a click whose page could not be read.
    fake.target = null;
    await tools.click("t1", { ref: "e1" });
    expect(mouse()).toBe(9);
  });

  it("opens, reads, clicks, types, screenshots and closes in one profile", async () => {
    const { extension, token } = setup();
    const fake = connectFake(extension, token);
    const tools = new ChromeTools(extension.hub);

    const opened = await tools.open("t1", { url: "https://example.com" });
    expect(opened).toMatchObject({ profile: "Personal", url: "https://example.com/" });
    expect(fake.calls.map((c) => c.method)).toContain("chrome.debugger.attach");

    const snapshot = await tools.snapshot("t1", {});
    expect(snapshot.elements).toEqual([{ ref: "e1", role: "button", name: "Send" }]);

    await tools.click("t1", { ref: "e1" });
    const mouse = fake.calls.filter(
      (c) =>
        c.method === "chrome.debugger.sendCommand" && c.params[1] === "Input.dispatchMouseEvent",
    );
    expect(mouse).toHaveLength(3);

    await tools.type("t1", { ref: "e1", text: "hi", submit: true });
    expect(
      fake.calls.some(
        (c) =>
          c.params[1] === "Input.insertText" && (c.params[2] as { text: string }).text === "hi",
      ),
    ).toBe(true);

    const shot = await tools.screenshot("t1", {});
    expect(shot.screenshot).toMatchObject({ mimeType: "image/png", width: 1, height: 1 });

    expect(await tools.evaluateExpression("t1", { expression: "6*7" })).toMatchObject({
      value: 42,
    });
    await expect(tools.evaluateExpression("t1", { expression: "throw" })).rejects.toThrow("Boom");

    const tabs = await tools.tabs("t1", undefined);
    expect(tabs.tabs.find((t) => t.tabId === opened.tabId)).toMatchObject({
      agentTab: true,
      thisThread: true,
    });
    expect(tabs.tabs.find((t) => t.tabId === 1)?.agentTab).toBe(false);

    // The user's own tab is never closed by an agent.
    await expect(tools.close("t1", { tabId: 1 })).rejects.toMatchObject({ code: "tab_not_found" });
    expect(await tools.close("t1", {})).toEqual({ profile: "Personal", closed: opened.tabId });

    const actions = extension.status().recentActions.map((a) => a.tool);
    expect(actions).toContain("chrome_open");
    expect(actions).toContain("chrome_click");
  });

  it("attaches again when the extension drops the debugger from a new tab", async () => {
    const { extension, token } = setup();
    const fake = connectFake(extension, token);
    fake.failNext.set("Page.navigate", "Debugger is not attached to the tab with id: 100.");
    const tools = new ChromeTools(extension.hub);

    const opened = await tools.open("t1", { url: "https://example.com" });
    expect(opened).toMatchObject({ profile: "Personal", url: "https://example.com/" });
    expect(fake.calls.filter((c) => c.method === "chrome.debugger.attach")).toHaveLength(2);
    const navigations = fake.calls.filter(
      (c) => c.method === "chrome.debugger.sendCommand" && c.params[1] === "Page.navigate",
    );
    expect(navigations).toHaveLength(2);
  });

  it("does not retry other navigation failures", async () => {
    const { extension, token } = setup();
    const fake = connectFake(extension, token);
    fake.failNext.set("Page.navigate", "Cannot navigate to invalid URL");
    const tools = new ChromeTools(extension.hub);

    await expect(tools.open("t1", { url: "https://example.com" })).rejects.toThrow(
      /Cannot navigate/,
    );
    expect(fake.calls.filter((c) => c.method === "chrome.debugger.attach")).toHaveLength(1);
  });

  it("lets several threads use one profile at once, each in its own tabs", async () => {
    const { extension, token } = setup();
    const fake = connectFake(extension, token);
    const tools = new ChromeTools(extension.hub);
    // A project thread, a chat and the personal assistant, all at the same time.
    const [a, b, c] = await Promise.all([
      tools.open("thread-a", { url: "https://easychamp.com" }),
      tools.open("chat-b", { url: "https://example.com" }),
      tools.open("aide-c", { url: "https://example.org" }),
    ]);
    expect(new Set([a.tabId, b.tabId, c.tabId]).size).toBe(3);
    expect(tools.profiles("thread-a").profiles[0]?.inUseByAnotherThread).toBe(true);
    expect(tools.profiles("thread-a").hint).toContain("each thread works in its own tabs");

    // Each keeps acting in its own current tab.
    await Promise.all([
      tools.snapshot("thread-a", {}),
      tools.click("chat-b", { ref: "e1" }),
      tools.screenshot("aide-c", {}),
    ]);
    const evaluated = (tabId: number) =>
      fake.calls.some(
        (call) =>
          call.method === "chrome.debugger.sendCommand" &&
          (call.params[0] as { tabId: number }).tabId === tabId &&
          call.params[1] === "Runtime.evaluate",
      );
    expect([a.tabId, b.tabId, c.tabId].every(evaluated)).toBe(true);

    // A thread cannot drive or close another thread's tab while it is in use.
    await expect(tools.snapshot("chat-b", { tabId: a.tabId })).rejects.toMatchObject({
      code: "tab_in_use",
    });
    await expect(tools.close("chat-b", { tabId: a.tabId })).rejects.toMatchObject({
      code: "tab_in_use",
    });
    const listed = await tools.tabs("chat-b", undefined);
    expect(listed.tabs.find((t) => t.tabId === a.tabId)).toMatchObject({ anotherThread: true });
    expect(listed.tabs.find((t) => t.tabId === b.tabId)).toMatchObject({ thisThread: true });

    const summary = extension.status().profiles[0]!;
    expect(summary.threads?.map((use) => use.threadId).sort()).toEqual([
      "aide-c",
      "chat-b",
      "thread-a",
    ]);
    expect(summary.lease).not.toBeNull();
  });

  it("brings a background tab to the front before a screenshot", async () => {
    const { extension, token } = setup();
    const fake = connectFake(extension, token);
    const tools = new ChromeTools(extension.hub);
    const first = await tools.open("t1", { url: "https://example.com" });
    await tools.open("t2", { url: "https://example.org" });
    await tools.screenshot("t1", {});
    const front = fake.calls.filter(
      (call) =>
        call.params[1] === "Page.bringToFront" &&
        (call.params[0] as { tabId: number }).tabId === first.tabId,
    );
    expect(front).toHaveLength(1);
  });

  it("frees an idle thread's tab and stops one thread without touching others", async () => {
    let now = 1_000_000;
    const { extension, token } = setup();
    connectFake(extension, token);
    const hub = extension.hub as unknown as { now: () => number };
    hub.now = () => now;
    const tools = new ChromeTools(extension.hub);
    const a = await tools.open("t1", { url: "https://example.com" });
    const b = await tools.open("t2", { url: "https://example.org" });

    // Two minutes of quiet hands the tab back.
    now += TAB_IDLE_MS + 1;
    await expect(tools.snapshot("t2", { tabId: a.tabId })).resolves.toMatchObject({
      tabId: a.tabId,
    });
    // The first thread then hears its tab moved on.
    await expect(tools.snapshot("t1", {})).rejects.toMatchObject({ code: "tab_in_use" });

    const id = extension.hub.profiles()[0]!.id;
    await tools.open("t3", { url: "https://example.net" });
    await extension.hub.stop(id, "t2");
    const left = extension.status().profiles[0]!.threads!.map((use) => use.threadId);
    expect(left).toEqual(["t3"]);
    // t2 lost its tabs; it can open a new one at once.
    await expect(tools.snapshot("t2", {})).rejects.toMatchObject({ code: "tab_not_found" });
    expect(b.tabId).toBeGreaterThan(0);
    await extension.hub.stop(id);
    expect(extension.status().profiles[0]!.threads).toEqual([]);
  });

  it("asks for a profile name when several are paired", async () => {
    const { extension, token } = setup();
    connectFake(extension, token, "Personal");
    connectFake(extension, token, "Work");
    const tools = new ChromeTools(extension.hub);
    await expect(tools.open("t1", { url: "https://example.com" })).rejects.toMatchObject({
      code: "choose_profile",
    });
    await expect(
      tools.open("t1", { url: "https://example.com", profile: "work" }),
    ).resolves.toMatchObject({ profile: "Work" });
  });

  it("replaces only the same install's older socket", () => {
    const { extension, token } = setup();
    const page = { url: "https://example.com/", title: "Example" };
    // Two Chrome profiles with the store build share an extension id and may share a name.
    const home = connectFake(extension, token, "Chrome", page, "install-a");
    const work = connectFake(extension, token, "Chrome", page, "install-b");
    expect(home.closed).toEqual([]);
    expect(extension.hub.profileSummaries()).toHaveLength(2);
    // The same install reconnecting replaces its stale socket.
    connectFake(extension, token, "Chrome", page, "install-a");
    expect(home.closed).toEqual([
      { code: CLOSE_REPLACED, reason: "replaced by a newer connection" },
    ]);
    expect(work.closed).toEqual([]);
    // Versions before 1.0.3 send no install id, so the name still decides.
    const old = connectFake(extension, token, "Old");
    connectFake(extension, token, "Old");
    expect(old.closed.map((c) => c.code)).toEqual([CLOSE_REPLACED]);
  });

  it("only loads web pages", () => {
    expect(checkUrl("https://example.com")).toBe("https://example.com/");
    for (const url of ["chrome://settings", "file:///etc/passwd", "javascript:alert(1)", "nope"])
      expect(() => checkUrl(url)).toThrow(BrowserRelayError);
  });

  it("reports a check per profile", async () => {
    const { extension, token } = setup();
    expect((await extension.check()).state).toBe("not_connected");
    connectFake(extension, token);
    const check = await extension.check();
    expect(check.state).toBe("connected");
    expect(check.profiles[0]).toMatchObject({ label: "Personal", ok: true, tabCount: 1 });
  });

  it("links the store listing and tells a hand-loaded copy from a store install", () => {
    const { extension, token } = setup();
    connectFake(extension, token);
    const status = extension.status();
    expect(status.storeUrl).toBe(
      "https://chromewebstore.google.com/detail/specwithcode-browser/okoinngelinfjfkmkcnbgndapeiofgbb",
    );
    expect(status.profiles[0]).toMatchObject({ label: "Personal", fromStore: false });
    expect(status.profiles[0]).not.toHaveProperty("extensionId");
  });
});

describe("parseHello: a profile name", () => {
  it("keeps the name the extension sent, and never makes one up as Chrome", () => {
    const hello = (label: unknown) =>
      parseHello(JSON.stringify({ method: "hello", params: { protocol: 1, token: "t", label } }));
    expect(hello("  Work ")?.label).toBe("Work");
    expect(hello("")?.label).toBe(UNNAMED_PROFILE);
    expect(hello(undefined)?.label).toBe("Unnamed profile");
  });
});
