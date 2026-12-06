import { afterEach, describe, expect, it, vi } from "vitest";

const pairing = {
  relayUrl: "ws://127.0.0.1:8319/api/browser-relay",
  token: "t".repeat(43),
  machine: "mac",
};
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A service worker's view of Chrome: storage, the badge, the lifecycle events and the popup. */
function fakeChrome(stored, session = {}) {
  const listeners = () => {
    const set = new Set();
    return {
      addListener: (f) => set.add(f),
      removeListener: (f) => set.delete(f),
      fire: (...a) => [...set].map((f) => f(...a)),
    };
  };
  const storage = { ...stored };
  const openTabs = [];
  const activated = [];
  const focusedWindows = [];
  const ungrouped = [];
  const tabGroups = new Map();
  const tabGroupByTab = new Map();
  let nextGroupId = 50;
  let nextTabId = 100;
  return {
    storage: {
      local: {
        get: async (keys) =>
          Object.fromEntries(keys.filter((k) => k in storage).map((k) => [k, storage[k]])),
        set: async (values) => Object.assign(storage, values),
        remove: async (keys) => keys.forEach((k) => delete storage[k]),
      },
      // Survives the worker stopping, like chrome.storage.session.
      session: {
        get: async (keys) =>
          Object.fromEntries(keys.filter((k) => k in session).map((k) => [k, session[k]])),
        set: async (values) => Object.assign(session, values),
      },
    },
    action: {
      badge: { text: "", color: "", title: "" },
      async setBadgeText({ text }) {
        this.badge.text = text;
      },
      async setBadgeBackgroundColor({ color }) {
        this.badge.color = color;
      },
      async setTitle({ title }) {
        this.badge.title = title;
      },
    },
    alarms: { create: () => {}, onAlarm: listeners() },
    runtime: {
      id: "okoinngelinfjfkmkcnbgndapeiofgbb",
      getURL: (file) => `chrome-extension://okoinngelinfjfkmkcnbgndapeiofgbb/${file}`,
      getManifest: () => ({ version: "1.0.3" }),
      onMessage: listeners(),
      onStartup: listeners(),
      onInstalled: listeners(),
    },
    tabGroups: {
      get: async (groupId) => {
        const g = tabGroups.get(groupId);
        if (!g) throw new Error(`No group with id: ${groupId}`);
        return { ...g };
      },
      query: async () => [...tabGroups.values()].map((g) => ({ ...g })),
      update: async (groupId, props) => {
        const g = tabGroups.get(groupId) ?? { id: groupId, title: "", color: "blue" };
        Object.assign(g, props);
        tabGroups.set(groupId, g);
        return g;
      },
    },
    windows: { focused: [], update: async (id) => void focusedWindows.push(id) },
    tabs: {
      open: openTabs,
      query: async (filter = {}) =>
        openTabs
          .filter(
            (tab) => filter.groupId === undefined || tabGroupByTab.get(tab.id) === filter.groupId,
          )
          .map((tab) => ({ ...tab, groupId: tabGroupByTab.get(tab.id) ?? -1 })),
      create: async ({ url }) => {
        const tab = { id: nextTabId++, url, windowId: 1 };
        openTabs.push(tab);
        return tab;
      },
      update: async (id, props) => {
        const tab = openTabs.find((t) => t.id === id);
        if (props.active) activated.push(id);
        return tab;
      },
      remove: async (ids) => {
        for (const id of [ids].flat()) {
          const index = openTabs.findIndex((t) => t.id === id);
          if (index >= 0) openTabs.splice(index, 1);
          tabGroupByTab.delete(id);
        }
      },
      activated,
      ungrouped,
      ungroup: async (ids) => {
        for (const id of [ids].flat()) {
          ungrouped.push(id);
          tabGroupByTab.delete(id);
        }
      },
      get: async (id) => {
        const existing = openTabs.find((t) => t.id === id);
        const groupId = tabGroupByTab.get(id) ?? -1;
        return existing
          ? { ...existing, groupId }
          : { id, url: "https://example.com", windowId: 1, groupId };
      },
      group: async ({ tabIds, groupId } = {}) => {
        const gid = groupId ?? nextGroupId++;
        if (!tabGroups.has(gid)) tabGroups.set(gid, { id: gid, title: "", color: "blue" });
        for (const id of [tabIds].flat()) tabGroupByTab.set(id, gid);
        return gid;
      },
      onUpdated: listeners(),
      onCreated: listeners(),
      onRemoved: listeners(),
    },
    debugger: {
      attach: async () => {},
      detach: async () => {},
      onEvent: listeners(),
      onDetach: listeners(),
    },
    stored: storage,
    session,
  };
}

class FakeWebSocket {
  static opened = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.handlers = {};
    FakeWebSocket.opened.push(this);
  }
  addEventListener(type, f) {
    (this.handlers[type] ??= []).push(f);
  }
  emit(type, event) {
    for (const f of this.handlers[type] ?? []) f(event);
  }
  send(text) {
    this.sent.push(JSON.parse(text));
  }
  close(code = 1000) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    // Chrome delivers the close event later, after the code that closed the socket has moved on.
    this.closing = () => this.emit("close", { code });
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  welcome(params = {}) {
    this.emit("message", {
      data: JSON.stringify({ method: "welcome", params: { machine: "Demo Mac", ...params } }),
    });
  }
  /** The service ends the socket itself, for example 4401 for a code it does not accept. */
  serverClose(code) {
    this.readyState = 3;
    this.emit("close", { code });
  }
  get pings() {
    return this.sent.filter((m) => m.method === "ping").length;
  }
}

async function startWorker(stored = { pairing, label: "Work" }, session = {}) {
  vi.resetModules();
  FakeWebSocket.opened = [];
  const chrome = fakeChrome(stored, session);
  globalThis.chrome = chrome;
  globalThis.WebSocket = FakeWebSocket;
  await import("../src/background.js");
  const ask = (message) =>
    new Promise((resolve) => chrome.runtime.onMessage.fire(message, {}, resolve));
  globalThis.__swcAsk = ask;
  return { chrome, ask };
}

afterEach(async () => {
  // Unpairing tears the socket down, which stops the keepalive timer.
  await globalThis.__swcAsk?.({ type: "unpair" });
  vi.useRealTimers();
  delete globalThis.__swcAsk;
  delete globalThis.chrome;
  delete globalThis.WebSocket;
});

describe("service worker connection", () => {
  it("opens one socket when Chrome starts the worker and fires onStartup together", async () => {
    const { chrome, ask } = await startWorker();
    chrome.runtime.onStartup.fire();
    chrome.alarms.onAlarm.fire({ name: "specwithcode-reconnect" });
    await flush();
    expect(FakeWebSocket.opened).toHaveLength(1);
    const ws = FakeWebSocket.opened[0];
    ws.open();
    const hello = ws.sent[0].params;
    expect(hello.label).toBe("Work");
    expect(hello.instanceId).toBe(chrome.stored.instanceId);
    expect(hello.instanceId).toMatch(/^[0-9a-f-]{36}$/);
    ws.welcome();
    expect((await ask({ type: "status" })).state.phase).toBe("connected");
  });

  it("keeps the instance id across restarts of the worker", async () => {
    const first = await startWorker();
    await flush();
    const id = first.chrome.stored.instanceId;
    await first.ask({ type: "unpair" });
    await startWorker({ pairing, label: "Work", instanceId: id });
    await flush();
    FakeWebSocket.opened[0].open();
    expect(FakeWebSocket.opened[0].sent[0].params.instanceId).toBe(id);
  });

  it("ignores the close of a socket a reconnect already replaced", async () => {
    const { ask } = await startWorker();
    await flush();
    const [first] = FakeWebSocket.opened;
    first.open();
    first.welcome();
    await ask({ type: "reconnect" });
    await flush();
    expect(FakeWebSocket.opened).toHaveLength(2);
    const second = FakeWebSocket.opened[1];
    second.open();
    second.welcome();
    // The old socket's close event arrives after the new one is connected.
    first.closing();
    await flush();
    expect((await ask({ type: "status" })).state.phase).toBe("connected");
    expect(FakeWebSocket.opened).toHaveLength(2);
  });

  it("reconnects once after the service drops the live socket", async () => {
    vi.useFakeTimers();
    const { ask } = await startWorker();
    await vi.advanceTimersByTimeAsync(0);
    const [first] = FakeWebSocket.opened;
    first.open();
    first.welcome();
    first.close(1006);
    first.closing();
    await vi.advanceTimersByTimeAsync(0);
    expect((await ask({ type: "status" })).state.phase).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(1_300);
    expect(FakeWebSocket.opened).toHaveLength(2);
  });
});

describe("staying connected for days", () => {
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  const connected = async (params) => {
    const worker = await startWorker();
    await tick();
    const ws = FakeWebSocket.opened.at(-1);
    ws.open();
    ws.welcome(params);
    return { ...worker, ws };
  };
  const phase = async (ask) => (await ask({ type: "status" })).state;

  it("keeps retrying after the service rejects the code and connects once it accepts it", async () => {
    vi.useFakeTimers();
    const { chrome, ask, ws } = await connected();
    // Another server on the port, or a restart mid-handshake, refuses the unchanged token once.
    ws.serverClose(4401);
    await tick();
    expect(chrome.action.badge).toMatchObject({ text: "!", color: "#e03131" });
    expect(chrome.action.badge.title).toMatch(/NOT connected since .*did not accept/);
    await tick(29_000);
    expect(FakeWebSocket.opened).toHaveLength(1);
    await tick(1_000);
    expect(FakeWebSocket.opened).toHaveLength(2);
    const second = FakeWebSocket.opened[1];
    second.open();
    // The same token is sent again; only the service decides whether it is still valid.
    expect(second.sent[0].params.token).toBe(pairing.token);
    second.welcome();
    expect((await phase(ask)).phase).toBe("connected");
    expect(chrome.action.badge).toMatchObject({ text: "ON", color: "#2f9e44" });
  });

  it("backs off to five minutes while the code keeps being refused", async () => {
    vi.useFakeTimers();
    const { ws } = await connected();
    ws.serverClose(4401);
    for (const wait of [30_000, 60_000, 120_000, 300_000, 300_000]) {
      const before = FakeWebSocket.opened.length;
      await tick(wait - 1);
      expect(FakeWebSocket.opened).toHaveLength(before);
      await tick(1);
      expect(FakeWebSocket.opened).toHaveLength(before + 1);
      const next = FakeWebSocket.opened.at(-1);
      next.open();
      next.serverClose(4401);
      await tick();
    }
  });

  it("stops every attempt when paused or unpaired", async () => {
    vi.useFakeTimers();
    const { chrome, ask, ws } = await connected();
    ws.serverClose(4401);
    await tick();
    await ask({ type: "pause", paused: true });
    await tick(10 * 60_000);
    expect(FakeWebSocket.opened).toHaveLength(1);
    expect(chrome.action.badge.text).toBe("II");
    expect((await phase(ask)).nextRetryAt).toBeNull();
    await ask({ type: "pause", paused: false });
    await tick();
    expect(FakeWebSocket.opened).toHaveLength(2);
    FakeWebSocket.opened[1].serverClose(1006);
    await tick();
    await ask({ type: "unpair" });
    await tick(10 * 60_000);
    expect(FakeWebSocket.opened).toHaveLength(2);
    expect(chrome.action.badge).toMatchObject({ text: "OFF", color: "#868e96" });
  });

  it("tolerates brief missed pongs, then drops after 3 missed pongs and flips badge after grace", async () => {
    vi.useFakeTimers();
    const { chrome, ask, ws } = await connected({ heartbeat: true });
    // Ping 1 at 15s, Ping 2 at 30s (missed=1), Ping 3 at 45s (missed=2): still connected.
    await tick(45_000);
    expect(ws.pings).toBe(3);
    expect((await phase(ask)).phase).toBe("connected");
    // 60s tick sees 3rd consecutive missed pong -> drops socket and enters grace window.
    await tick(15_000);
    expect(chrome.action.badge).toMatchObject({ text: "ON", color: "#2f9e44" });
    // After 5s badge grace window without reconnecting, badge flips to red OFF.
    await tick(5_000);
    expect(chrome.action.badge).toMatchObject({ text: "OFF", color: "#e03131" });
    expect(chrome.action.badge.title).toMatch(/NOT connected since/);
    expect(FakeWebSocket.opened.length).toBeGreaterThanOrEqual(2);
  });

  it("stays connected while pongs arrive, and never judges an older service by silence", async () => {
    vi.useFakeTimers();
    const fresh = await connected({ heartbeat: true });
    for (let i = 0; i < 15; i += 1) {
      await tick(15_000);
      fresh.ws.emit("message", { data: JSON.stringify({ method: "pong" }) });
    }
    expect((await phase(fresh.ask)).phase).toBe("connected");
    await fresh.ask({ type: "unpair" });
    const older = await connected();
    await tick(10 * 60_000);
    expect(older.ws.pings).toBe(40);
    expect((await phase(older.ask)).phase).toBe("connected");
  });

  it("asks again after the computer sleeps instead of dropping a healthy socket", async () => {
    vi.useFakeTimers();
    const { ask, ws } = await connected({ heartbeat: true });
    await tick(20_000);
    expect(ws.pings).toBe(1);
    // Asleep for ten minutes: the clock jumps, timers did not run.
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await tick(20_000);
    expect(ws.pings).toBe(2);
    expect((await phase(ask)).phase).toBe("connected");
    ws.emit("message", { data: JSON.stringify({ method: "pong" }) });
    await tick(20_000);
    expect((await phase(ask)).phase).toBe("connected");
  });

  it("remembers a rejected backoff when Chrome restarts the worker", async () => {
    vi.useFakeTimers();
    const session = {};
    const first = await startWorker({ pairing, label: "Work" }, session);
    await tick();
    FakeWebSocket.opened[0].open();
    FakeWebSocket.opened[0].welcome();
    FakeWebSocket.opened[0].serverClose(4401);
    await tick(10_000);
    expect(session.status.phase).toBe("rejected");
    expect(session.status.lastConnectedAt).toBeTypeOf("number");
    // Chrome stops the worker here; only chrome.storage.session is left.
    const left = structuredClone(session);
    await first.ask({ type: "unpair" });
    // A new worker starts inside the backoff: it waits instead of trying at once.
    const second = await startWorker({ pairing, label: "Work" }, left);
    await tick();
    expect(FakeWebSocket.opened).toHaveLength(0);
    const state = await phase(second.ask);
    expect(state.phase).toBe("rejected");
    expect(state.lastConnectedAt).toBe(left.status.lastConnectedAt);
    expect(second.chrome.action.badge.text).toBe("!");
    await tick(20_000);
    expect(FakeWebSocket.opened).toHaveLength(1);
  });

  it("keeps growing the rejected backoff when Chrome stops the worker between attempts", async () => {
    vi.useFakeTimers();
    let session = {};
    let worker = await startWorker({ pairing, label: "Work" }, session);
    await tick();
    const ws = FakeWebSocket.opened[0];
    ws.open();
    ws.welcome();
    ws.serverClose(4401);
    await tick();
    const waits = [];
    for (let i = 0; i < 5; i += 1) {
      waits.push(session.status.nextRetryAt - Date.now());
      // Chrome stops the idle worker; the next one starts with only chrome.storage.session.
      const left = structuredClone(session);
      await worker.ask({ type: "unpair" });
      session = left;
      worker = await startWorker({ pairing, label: "Work" }, session);
      await tick(session.status.nextRetryAt - Date.now());
      const next = FakeWebSocket.opened.at(-1);
      next.open();
      next.serverClose(4401);
      await tick();
    }
    expect(waits).toEqual([30_000, 60_000, 120_000, 300_000, 300_000]);
  });

  it("tries at once when the popup opens on a disconnected profile", async () => {
    vi.useFakeTimers();
    const { ask, ws } = await connected();
    ws.serverClose(4401);
    await tick();
    expect(FakeWebSocket.opened).toHaveLength(1);
    await ask({ type: "status" });
    await tick();
    expect(FakeWebSocket.opened).toHaveLength(2);
    // The popup polls every second; it does not turn into a retry storm.
    FakeWebSocket.opened[1].serverClose(4401);
    await tick();
    for (let i = 0; i < 5; i += 1) {
      await ask({ type: "status" });
      await tick(1_000);
    }
    expect(FakeWebSocket.opened).toHaveLength(2);
  });
});

const PAIR_URL = "chrome-extension://okoinngelinfjfkmkcnbgndapeiofgbb/src/pair.html";
const pairTabs = (chrome) => chrome.tabs.open.filter((tab) => tab.url.startsWith(PAIR_URL));

describe("pairing page and the profile name", () => {
  it("opens its own pairing page on a first install, and only then", async () => {
    const { chrome } = await startWorker({});
    chrome.runtime.onInstalled.fire({ reason: "update", previousVersion: "1.0.6" });
    chrome.runtime.onInstalled.fire({ reason: "chrome_update" });
    chrome.runtime.onInstalled.fire({ reason: "shared_module_update" });
    await flush();
    expect(pairTabs(chrome)).toHaveLength(0);
    chrome.runtime.onInstalled.fire({ reason: "install" });
    await flush();
    expect(pairTabs(chrome).map((tab) => tab.url)).toEqual([PAIR_URL]);
  });

  it("keeps one pairing tab: the newest stays, and two loading together never close each other", async () => {
    const { chrome } = await startWorker({});
    chrome.runtime.onInstalled.fire({ reason: "install" });
    chrome.runtime.onInstalled.fire({ reason: "install" });
    await flush();
    expect(pairTabs(chrome)).toHaveLength(1);
    // A restored session loads two pairing pages at once: each reports, the newer one stays.
    chrome.tabs.open.push({ id: 7, url: PAIR_URL, windowId: 1 });
    chrome.tabs.open.push({ id: 300, url: `${PAIR_URL}#again`, windowId: 1 });
    const loaded = (id) =>
      new Promise((resolve) =>
        chrome.runtime.onMessage.fire({ type: "pairPageOpened" }, { tab: { id } }, resolve),
      );
    await Promise.all([loaded(7), loaded(300)]);
    expect(pairTabs(chrome).map((tab) => tab.id)).toEqual([300]);
    // Installing again brings the open one to the front instead of opening another.
    chrome.runtime.onInstalled.fire({ reason: "install" });
    await flush();
    expect(pairTabs(chrome).map((tab) => tab.id)).toEqual([300]);
    expect(chrome.tabs.activated).toContain(300);
  });

  it("pairs only with a name, and never names the profile Chrome", async () => {
    const { chrome, ask } = await startWorker({});
    const code = `swc-chrome:1:${Buffer.from(JSON.stringify({ u: pairing.relayUrl, t: pairing.token, m: "mac" })).toString("base64url")}`;
    const refused = await ask({ type: "pair", code, label: "   " });
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/name/);
    expect(chrome.stored.pairing).toBeUndefined();
    expect((await ask({ type: "rename", label: "" })).ok).toBe(false);
    for (const label of ["Chrome", "Chrome (2)", "Unnamed profile"]) {
      const answer = await ask({ type: "pair", code, label });
      expect(answer.ok).toBe(false);
      expect(answer.error).toMatch(/tell apart/);
    }
    expect((await ask({ type: "pair", code, label: "Agents" })).ok).toBe(true);
    expect(chrome.stored.label).toBe("Agents");
    await flush();
    expect(FakeWebSocket.opened.at(-1).url).toBe(pairing.relayUrl);
  });

  it("asks a profile still called Chrome for a name, and says which machine it is paired with", async () => {
    const { ask } = await startWorker({ pairing });
    await flush();
    const unnamed = (await ask({ type: "status" })).state;
    expect(unnamed.label).toBe("");
    expect(unnamed.needsName).toBe(true);
    expect(unnamed.machine).toBe("mac");
    const { ask: askOld } = await startWorker({ pairing, label: "Chrome" });
    await flush();
    expect((await askOld({ type: "status" })).state.needsName).toBe(true);
    const { ask: askNamed } = await startWorker({ pairing, label: "Work" });
    await flush();
    expect((await askNamed({ type: "status" })).state.needsName).toBe(false);
  });

  it("answers status from stored settings on a cold worker", async () => {
    vi.resetModules();
    const chrome = fakeChrome({ pairing, label: "Work" });
    const get = chrome.storage.local.get;
    // Storage answers late, as on a worker Chrome just woke.
    chrome.storage.local.get = (keys) =>
      new Promise((resolve) => setTimeout(() => resolve(get(keys)), 20));
    globalThis.chrome = chrome;
    globalThis.WebSocket = FakeWebSocket;
    await import("../src/background.js");
    const ask = (message) =>
      new Promise((resolve) => chrome.runtime.onMessage.fire(message, {}, resolve));
    globalThis.__swcAsk = ask;
    const state = (await ask({ type: "status" })).state;
    expect(state.label).toBe("Work");
    expect(state.machine).toBe("mac");
    expect(state.phase).not.toBe("not_paired");
    expect(state.needsName).toBe(false);
  });

  it("explains a refusal of a copy that is not from the Chrome Web Store", async () => {
    const { ask } = await startWorker();
    await flush();
    const ws = FakeWebSocket.opened.at(-1);
    ws.open();
    ws.serverClose(4403);
    await flush();
    const status = (await ask({ type: "status" })).state;
    expect(status.phase).toBe("rejected");
    expect(status.message).toMatch(/Chrome Web Store/);
  });
});

describe("reconnect stability: 4409, badge grace, tab preservation and live rename", () => {
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

  it("never flashes red OFF when reconnecting inside the 5s grace window", async () => {
    vi.useFakeTimers();
    const { chrome, ask } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ heartbeat: true });
    ws1.serverClose(1006);
    await tick();
    // Inside grace window: badge stays ON, while real phase is reconnecting.
    expect(chrome.action.badge).toMatchObject({ text: "ON", color: "#2f9e44" });
    expect((await ask({ type: "status" })).state.phase).toBe("reconnecting");
    await tick(1_500);
    const ws2 = FakeWebSocket.opened[1];
    ws2.open();
    ws2.welcome({ heartbeat: true });
    await tick(5_000);
    expect(chrome.action.badge).toMatchObject({ text: "ON", color: "#2f9e44" });
    expect((await ask({ type: "status" })).state.phase).toBe("connected");
  });

  it("stops auto-retrying after 2 CLOSE_REPLACED (4409) closes within 2 minutes", async () => {
    vi.useFakeTimers();
    const { ask } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome();
    ws1.serverClose(4409);
    await tick();
    expect((await ask({ type: "status" })).state.conflictStopped).toBe(false);
    // Advance past escalated backoff (step 1 = 2s ±25% -> max 2.5s).
    await tick(3_000);
    expect(FakeWebSocket.opened).toHaveLength(2);
    const ws2 = FakeWebSocket.opened[1];
    ws2.open();
    ws2.welcome();
    ws2.serverClose(4409);
    await tick();
    const state = (await ask({ type: "status" })).state;
    expect(state.conflictStopped).toBe(true);
    expect(state.phase).toBe("disconnected");
    expect(state.message).toMatch(/Another copy/);
    // Does not auto-retry even after 5 minutes.
    await tick(5 * 60_000);
    expect(FakeWebSocket.opened).toHaveLength(2);
    // Manual reconnect clears the conflict stop.
    await ask({ type: "reconnect" });
    await tick();
    expect(FakeWebSocket.opened).toHaveLength(3);
  });

  it("preserves agent tab groups across transient disconnects and sends sessionId + agentTabs", async () => {
    vi.useFakeTimers();
    const { chrome } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ keptAgentTabs: [] });
    const sessionId1 = ws1.sent[0].params.sessionId;
    expect(sessionId1).toMatch(/^[0-9a-f-]{36}$/);
    // Attach tab 42 through the relay.
    ws1.emit("message", {
      data: JSON.stringify({
        id: 1,
        method: "chrome.debugger.attach",
        params: [{ tabId: 42 }, "1.3"],
      }),
    });
    await tick();
    expect(chrome.session.agentTabIds).toEqual([42]);
    // Transient close must NOT ungroup tab 42.
    ws1.serverClose(1006);
    await tick();
    expect(chrome.tabs.ungrouped).toEqual([]);
    // Reconnect sends the same sessionId and agentTabs: [42].
    await tick(1_500);
    const ws2 = FakeWebSocket.opened[1];
    ws2.open();
    expect(ws2.sent[0].params.sessionId).toBe(sessionId1);
    expect(ws2.sent[0].params.agentTabs).toEqual([42]);
  });

  it("renames in place over the live WebSocket when server advertises liveRename", async () => {
    vi.useFakeTimers();
    const { chrome, ask } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ liveRename: true });
    const res = await ask({ type: "rename", label: "Personal" });
    expect(res.ok).toBe(true);
    // Did NOT open a second WebSocket!
    expect(FakeWebSocket.opened).toHaveLength(1);
    expect(ws1.sent.at(-1)).toEqual({ method: "rename", params: { label: "Personal" } });
    expect(chrome.stored.label).toBe("Personal");
    // Server confirms with a uniquified label.
    ws1.emit("message", {
      data: JSON.stringify({ method: "renamed", params: { label: "Personal (2)" } }),
    });
    await tick();
    expect((await ask({ type: "status" })).state.label).toBe("Personal (2)");
    expect(chrome.stored.label).toBe("Personal (2)");
  });

  it("prunes tabs dragged out while disconnected, handles release_tabs, and keeps badge grace across failed retries", async () => {
    vi.useFakeTimers();
    const { chrome, ask } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ keptAgentTabs: [] });
    ws1.emit("message", {
      data: JSON.stringify({
        id: 1,
        method: "chrome.debugger.attach",
        params: [{ tabId: 42 }, "1.3"],
      }),
    });
    ws1.emit("message", {
      data: JSON.stringify({
        id: 2,
        method: "chrome.debugger.attach",
        params: [{ tabId: 43 }, "1.3"],
      }),
    });
    await tick();

    // Server release_tabs ungroups and removes tab 43.
    ws1.emit("message", {
      data: JSON.stringify({ method: "release_tabs", params: { tabIds: [43] } }),
    });
    await tick();
    expect(chrome.tabs.ungrouped).toContain(43);
    expect(chrome.session.agentTabIds).toEqual([42]);

    // Disconnect and user ungroups tab 42 while offline; reconnect prunes it before hello.
    ws1.serverClose(1006);
    await tick();
    expect(chrome.action.badge.text).toBe("ON");
    // A failed retry inside the 5s grace window keeps ON until grace expires.
    await tick(1_500);
    const ws2 = FakeWebSocket.opened[1];
    ws2.serverClose(1006);
    await tick();
    expect(chrome.action.badge.text).toBe("ON");
    await tick(4_000);
    expect(chrome.action.badge.text).toBe("OFF");

    // Ungroup tab 42 while offline, then reconnect: hello must not advertise tab 42.
    await chrome.tabs.ungroup([42]);
    await ask({ type: "reconnect" });
    await tick();
    const ws3 = FakeWebSocket.opened.at(-1);
    ws3.open();
    expect(ws3.sent[0].params.agentTabs).toEqual([]);
  });

  it("does not let popup status polls bypass 4409 replacement backoff and shows conflict tooltip", async () => {
    vi.useFakeTimers();
    const { chrome, ask } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome();
    ws1.serverClose(4409);
    await tick();
    // Popup polls status immediately: must NOT open a second socket ahead of backoff.
    await ask({ type: "status" });
    await tick();
    expect(FakeWebSocket.opened).toHaveLength(1);
    // Second 4409 stops retries and updates tooltip.
    await tick(3_000);
    const ws2 = FakeWebSocket.opened[1];
    ws2.open();
    ws2.welcome();
    ws2.serverClose(4409);
    await tick();
    expect(chrome.action.badge.title).toMatch(/duplicate connections/i);
  });

  it("preserves in-flight tab grouping on transient dispose, reconciles handshake drag-out, releases removed adopted tabs, and logs local disconnect details", async () => {
    vi.useFakeTimers();
    const { AgentTabGroups } = await import("../src/tabGroup.js");
    // 1. In-flight tabs.group() during transient dispose({ ungroup: false }) must not ungroup and must still title the group.
    let resolveGroup;
    let markGroupStarted;
    const groupStarted = new Promise((r) => (markGroupStarted = r));
    const ungrouped = [];
    const updated = [];
    const mockChrome = {
      tabs: {
        onUpdated: { addListener: () => {}, removeListener: () => {} },
        onRemoved: { addListener: () => {}, removeListener: () => {} },
        get: async () => ({ id: 42, windowId: 1 }),
        group: () =>
          new Promise((r) => {
            resolveGroup = r;
            markGroupStarted();
          }),
        ungroup: async (ids) => ungrouped.push(...ids),
      },
      tabGroups: {
        query: async () => [],
        update: async (id, props) => updated.push({ id, props }),
      },
    };
    const tg = new AgentTabGroups({ chrome: mockChrome, label: "Work" });
    const addPromise = tg.add(42);
    await groupStarted;
    tg.dispose({ ungroup: false });
    resolveGroup(7);
    await addPromise;
    expect(ungrouped).toEqual([]);
    expect(updated).toEqual([{ id: 7, props: { title: "SpecWithCode · Work", color: "blue" } }]);

    // 2. Handshake drag-out reconciliation, removed adopted tab release, and local pause close log details.
    const { chrome, ask } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ keptAgentTabs: [] });
    ws1.emit("message", {
      data: JSON.stringify({
        id: 1,
        method: "chrome.debugger.attach",
        params: [{ tabId: 50 }, "1.3"],
      }),
    });
    ws1.emit("message", {
      data: JSON.stringify({
        id: 2,
        method: "chrome.debugger.attach",
        params: [{ tabId: 51 }, "1.3"],
      }),
    });
    await tick();
    ws1.serverClose(1006);
    await tick(1_500);
    const ws2 = FakeWebSocket.opened[1];
    ws2.open();
    // Simulate user dragging tab 50 out of the SpecWithCode group during the handshake (after hello, before welcome).
    await chrome.tabs.ungroup([50]);
    ws2.welcome({ keptAgentTabs: [50, 51] });
    await tick();
    expect(ws2.sent.some((m) => m.method === "tab_released" && m.params?.tabId === 50)).toBe(true);
    // Closing adopted tab 51 before debugger reattach also sends tab_released.
    chrome.tabs.onRemoved.fire(51);
    await tick();
    expect(ws2.sent.some((m) => m.method === "tab_released" && m.params?.tabId === 51)).toBe(true);

    // Pausing records code, reason and durationMs on the local disconnect log entry.
    await tick(500);
    await ask({ type: "pause", paused: true });
    await tick();
    const pauseLog = chrome.session.reconnectLog.find((e) => e.event === "paused");
    expect(pauseLog).toMatchObject({ code: 1000, reason: "paused" });
    expect(typeof pauseLog.durationMs).toBe("number");
  });

  it("gates commands during handshake reconciliation, waits for in-flight grouping before reconnect pruning, and logs server reconnect details", async () => {
    vi.useFakeTimers();
    const { chrome } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ keptAgentTabs: [] });

    // 1. Hold tabs.group() open while the socket drops transiently, then let automatic retry run.
    const origGroup = chrome.tabs.group;
    let releaseGroup;
    chrome.tabs.group = (opts) =>
      new Promise((resolve) => {
        releaseGroup = () => resolve(origGroup(opts));
      });
    ws1.emit("message", {
      data: JSON.stringify({
        id: 1,
        method: "chrome.debugger.attach",
        params: [{ tabId: 60 }, "1.3"],
      }),
    });
    await tick();
    expect(releaseGroup).toBeTypeOf("function");

    // Socket drops while tab 60 is still being grouped/named; automatic retry timer fires.
    ws1.serverClose(1006);
    await tick(1_500);
    // Reconnect must wait for in-flight grouping/naming instead of pruning tab 60 prematurely.
    expect(FakeWebSocket.opened).toHaveLength(1);
    chrome.tabs.group = origGroup;
    releaseGroup();
    await tick();
    const ws2 = FakeWebSocket.opened[1];
    expect(ws2).toBeDefined();
    ws2.open();
    expect(ws2.sent[0].params.agentTabs).toEqual([60]);

    // 2. Drag tab 60 out during handshake and hold tabGroups.query() open while a command arrives.
    await chrome.tabs.ungroup([60]);
    const origQuery = chrome.tabGroups.query;
    let releaseQuery;
    chrome.tabGroups.query = (filter) =>
      new Promise((resolve) => {
        const prev = releaseQuery;
        releaseQuery = () => {
          prev?.();
          resolve(origQuery(filter));
        };
      });
    ws2.welcome({ keptAgentTabs: [60] });
    // Command arrives immediately before membership reconciliation finishes.
    ws2.emit("message", {
      data: JSON.stringify({
        id: 2,
        method: "chrome.debugger.attach",
        params: [{ tabId: 60 }, "1.3"],
      }),
    });
    await tick();
    // Debugger must not have attached while membership check is pending.
    expect(ws2.sent.find((m) => m.id === 2)).toBeUndefined();
    chrome.tabGroups.query = origQuery;
    releaseQuery();
    await tick();
    // Once reconciliation completes, command 2 is rejected and tab_released is sent.
    const cmdResp = ws2.sent.find((m) => m.id === 2);
    expect(cmdResp?.error).toMatch(/removed from the SpecWithCode group/i);
    expect(ws2.sent.some((m) => m.method === "tab_released" && m.params?.tabId === 60)).toBe(true);

    // 3. Server-requested reconnect logs code, reason and durationMs.
    await tick(400);
    ws2.emit("message", { data: JSON.stringify({ method: "reconnect" }) });
    await tick();
    const reqLog = chrome.session.reconnectLog.find((e) => e.event === "reconnect_requested");
    expect(reqLog).toMatchObject({ code: 1000, reason: "reconnect_requested" });
    expect(typeof reqLog.durationMs).toBe("number");
  });

  it("bounds pending group waits so a hung tabs.group() cannot stall reconnect and fails closed on reconciliation error", async () => {
    vi.useFakeTimers();
    const { chrome } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ keptAgentTabs: [] });

    // Hung tabs.group() never resolves.
    chrome.tabs.group = () => new Promise(() => {});
    ws1.emit("message", {
      data: JSON.stringify({
        id: 1,
        method: "chrome.debugger.attach",
        params: [{ tabId: 70 }, "1.3"],
      }),
    });
    await tick();

    ws1.serverClose(1006);
    // Retry fires at 1.5s, then hits the 2s bounded wait on pendingGroupWork and still connects.
    await tick(1_500);
    expect(FakeWebSocket.opened).toHaveLength(1);
    await tick(2_100);
    const ws2 = FakeWebSocket.opened[1];
    expect(ws2).toBeDefined();
    ws2.open();

    // If tabGroups.query throws during welcome reconciliation, restored tabs fail closed.
    chrome.tabGroups.query = async () => {
      throw new Error("tabGroups unavailable");
    };
    ws2.welcome({ keptAgentTabs: [70] });
    ws2.emit("message", {
      data: JSON.stringify({
        id: 2,
        method: "chrome.debugger.attach",
        params: [{ tabId: 70 }, "1.3"],
      }),
    });
    await tick(2_100);
    const cmdResp = ws2.sent.find((m) => m.id === 2);
    expect(cmdResp?.error).toMatch(/removed from the SpecWithCode group/i);
    expect(ws2.sent.some((m) => m.method === "tab_released" && m.params?.tabId === 70)).toBe(true);
  });

  it("blocks deferred commands after unpair, mid-reconcile drag-out, array tabs.remove, and cleans up late group titles", async () => {
    vi.useFakeTimers();
    const { chrome, ask } = await startWorker();
    chrome.tabs.open.push(
      { id: 80, url: "https://example.com/80", windowId: 1 },
      { id: 81, url: "https://example.com/81", windowId: 1 },
      { id: 82, url: "https://example.com/82", windowId: 1 },
    );
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ keptAgentTabs: [] });

    // 1. Late group title finishing after the 2s bounded wait: tab 80 stays in its own pending
    //    group (preserved in hello), while tab 84 moved into a separate unnamed user group during
    //    disconnect is pruned from hello and never ungrouped from the user's group.
    chrome.tabs.open.push({ id: 84, url: "https://example.com/84", windowId: 1 });
    const origUpdate = chrome.tabGroups.update;
    let finishLateTitle;
    chrome.tabGroups.update = (id, props) =>
      new Promise((resolve) => {
        finishLateTitle = () => resolve(origUpdate(id, props));
      });
    ws1.emit("message", {
      data: JSON.stringify({
        id: 1,
        method: "chrome.debugger.attach",
        params: [{ tabId: 80 }, "1.3"],
      }),
    });
    ws1.emit("message", {
      data: JSON.stringify({
        id: 11,
        method: "chrome.debugger.attach",
        params: [{ tabId: 84 }, "1.3"],
      }),
    });
    await tick();
    expect(finishLateTitle).toBeTypeOf("function");
    ws1.serverClose(1006);
    // While disconnected and tab 80's group title is pending, the user moves tab 84 into a
    // separate unnamed user group.
    const userGroupId = await chrome.tabs.group({
      tabIds: [84],
      createProperties: { windowId: 1 },
    });
    await tick(1_500);
    await tick(2_100);
    const ws2 = FakeWebSocket.opened[1];
    expect(ws2).toBeDefined();
    ws2.open();
    // Tab 80's group naming is still in flight, so hello preserves tab 80, while tab 84 (in a
    // separate unnamed user group) is pruned and stays in its user group.
    const hello2 = ws2.sent.find((m) => m.method === "hello");
    expect(hello2?.params?.agentTabs).toEqual([80]);
    expect((await chrome.tabs.get(84)).groupId).toBe(userGroupId);
    // Server chooses not to keep tab 80 (e.g. restarted). While delayed cleanup is querying group
    // membership, attach a new tab 83: tab 80 must be ungrouped, but tab 83 must NOT be ungrouped
    // or emit tab_released.
    chrome.tabs.open.push({ id: 83, url: "https://example.com/83", windowId: 1 });
    ws2.welcome({ keptAgentTabs: [] });
    await tick();
    chrome.tabGroups.update = origUpdate;
    const origTabsQuery = chrome.tabs.query;
    let releaseCleanupQuery;
    let interceptedCleanup = false;
    chrome.tabs.query = (query) => {
      if (!interceptedCleanup && query?.groupId !== undefined) {
        interceptedCleanup = true;
        return new Promise((resolve) => {
          releaseCleanupQuery = () => resolve(origTabsQuery(query));
        });
      }
      return origTabsQuery(query);
    };
    finishLateTitle();
    await tick();
    expect(releaseCleanupQuery).toBeTypeOf("function");
    // Attach tab 83 while delayed cleanup's tabs.query is still pending.
    ws2.emit("message", {
      data: JSON.stringify({
        id: 10,
        method: "chrome.debugger.attach",
        params: [{ tabId: 83 }, "1.3"],
      }),
    });
    await tick();
    chrome.tabs.query = origTabsQuery;
    releaseCleanupQuery();
    await tick();
    const tab80After = await chrome.tabs.get(80);
    const tab83After = await chrome.tabs.get(83);
    expect(tab80After.groupId).toBe(-1);
    expect(tab83After.groupId).not.toBe(-1);
    expect(ws2.sent.some((m) => m.method === "tab_released" && m.params?.tabId === 83)).toBe(false);

    // 2. Mid-reconcile drag-out of tab 81 while tab 82's tabs.get is still pending blocks queued commands
    //    and gates array-form chrome.tabs.remove([81]).
    ws2.emit("message", {
      data: JSON.stringify({
        id: 2,
        method: "chrome.debugger.attach",
        params: [{ tabId: 81 }, "1.3"],
      }),
    });
    ws2.emit("message", {
      data: JSON.stringify({
        id: 3,
        method: "chrome.debugger.attach",
        params: [{ tabId: 82 }, "1.3"],
      }),
    });
    await tick();
    ws2.serverClose(1006);
    await tick(3_000);
    const ws3 = FakeWebSocket.opened[2];
    ws3.open();
    const origTabsGet = chrome.tabs.get;
    let releaseTab82Get;
    chrome.tabs.get = (id) => {
      if (id === 82) {
        return new Promise((resolve) => {
          releaseTab82Get = () => resolve(origTabsGet(id));
        });
      }
      return origTabsGet(id);
    };
    const updatedCalls = [];
    chrome.tabs.update = async (id, props) => {
      updatedCalls.push({ id, props });
      return { id };
    };
    const removedCalls = [];
    chrome.tabs.remove = async (ids) => {
      removedCalls.push(ids);
    };
    ws3.welcome({ keptAgentTabs: [81, 82] });
    await tick();
    // Tab 81 was already read as grouped, tab 82 is paused. Queue update + array remove on 81.
    ws3.emit("message", {
      data: JSON.stringify({ id: 4, method: "chrome.tabs.update", params: [81, { active: true }] }),
    });
    ws3.emit("message", {
      data: JSON.stringify({ id: 5, method: "chrome.tabs.remove", params: [[81]] }),
    });
    // User drags tab 81 out before tab 82 finishes.
    await chrome.tabs.ungroup([81]);
    chrome.tabs.onUpdated.fire(81, { groupId: -1 }, { id: 81, groupId: -1 });
    chrome.tabs.get = origTabsGet;
    releaseTab82Get();
    await tick();
    expect(updatedCalls).toEqual([]);
    expect(removedCalls).toEqual([]);
    expect(ws3.sent.find((m) => m.id === 4)?.error).toMatch(/removed from the SpecWithCode group/i);
    expect(ws3.sent.find((m) => m.id === 5)?.error).toMatch(/removed from the SpecWithCode group/i);

    // 3. Unpair while a command is waiting on reconciliation must NOT run the deferred command.
    ws3.serverClose(1006);
    await tick(7_000);
    const ws4 = FakeWebSocket.opened[3];
    ws4.open();
    const origQuery = chrome.tabGroups.query;
    let releaseQuery;
    chrome.tabGroups.query = (filter) =>
      new Promise((resolve) => {
        const prev = releaseQuery;
        releaseQuery = () => {
          prev?.();
          resolve(origQuery(filter));
        };
      });
    ws4.welcome({ keptAgentTabs: [82] });
    ws4.emit("message", {
      data: JSON.stringify({ id: 6, method: "chrome.tabs.update", params: [82, { active: true }] }),
    });
    await tick();
    await ask({ type: "unpair" });
    chrome.tabGroups.query = origQuery;
    releaseQuery();
    await tick();
    expect(updatedCalls).toEqual([]);
  });

  it("preserves a tab in hello when pending group naming finishes between tabGroups.query and tabs.get", async () => {
    vi.useFakeTimers();
    const { chrome } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ keptAgentTabs: [] });

    // Hold tabGroups.update so tab 90's SpecWithCode group is still unnamed when reconnect pruning
    // runs tabGroups.query(), then let update finish right before tabs.get(90) resolves.
    const origUpdate = chrome.tabGroups.update;
    let releaseNaming;
    chrome.tabGroups.update = (groupId, props) =>
      new Promise((resolve) => {
        releaseNaming = () => resolve(origUpdate(groupId, props));
      });

    chrome.tabs.open.push({ id: 90, url: "https://example.com", windowId: 1 });
    ws1.emit("message", {
      data: JSON.stringify({
        id: 1,
        method: "chrome.debugger.attach",
        params: [{ tabId: 90 }, "1.3"],
      }),
    });
    await tick();
    expect(typeof releaseNaming).toBe("function");

    // Reconnect while naming is still stuck past the 2s bounded wait.
    ws1.serverClose(1006);
    const origTabsGet = chrome.tabs.get;
    let intercepted = false;
    chrome.tabs.get = async (id) => {
      if (id === 90 && !intercepted) {
        intercepted = true;
        // Naming finishes AFTER tabGroups.query() already ran and BEFORE tabs.get(90) returns.
        chrome.tabGroups.update = origUpdate;
        releaseNaming();
        await Promise.resolve();
        await Promise.resolve();
      }
      return origTabsGet(id);
    };
    await tick(1_500);
    await tick(2_100);
    chrome.tabs.get = origTabsGet;
    const ws2 = FakeWebSocket.opened[1];
    expect(ws2).toBeDefined();
    ws2.open();

    const hello = ws2.sent.find((m) => m.method === "hello");
    expect(intercepted).toBe(true);
    expect(hello?.params?.agentTabs).toEqual([90]);
  });

  it("preserves a tab in hello when tabs.group resolves during tabGroups.query", async () => {
    vi.useFakeTimers();
    const { chrome } = await startWorker();
    await tick();
    const ws1 = FakeWebSocket.opened[0];
    ws1.open();
    ws1.welcome({ keptAgentTabs: [] });

    // Hold tabs.group() so pendingNamingByTab is empty when tabGroups.query() starts, then release
    // tabs.group() during tabGroups.query() while tabGroups.update() stays pending.
    const origGroup = chrome.tabs.group;
    const origUpdate = chrome.tabGroups.update;
    let releaseGroup;
    chrome.tabs.group = (opts) =>
      new Promise((resolve) => {
        releaseGroup = () => resolve(origGroup(opts));
      });
    chrome.tabGroups.update = () => new Promise(() => {});

    chrome.tabs.open.push({ id: 91, url: "https://example.com/91", windowId: 1 });
    ws1.emit("message", {
      data: JSON.stringify({
        id: 1,
        method: "chrome.debugger.attach",
        params: [{ tabId: 91 }, "1.3"],
      }),
    });
    await tick();
    expect(typeof releaseGroup).toBe("function");

    ws1.serverClose(1006);
    const origQuery = chrome.tabGroups.query;
    let releasedDuringQuery = false;
    chrome.tabGroups.query = async (filter) => {
      if (!releasedDuringQuery) {
        releasedDuringQuery = true;
        chrome.tabs.group = origGroup;
        releaseGroup();
        await Promise.resolve();
        await Promise.resolve();
      }
      return origQuery(filter);
    };
    await tick(1_500);
    await tick(2_100);
    chrome.tabGroups.query = origQuery;
    chrome.tabGroups.update = origUpdate;

    const ws2 = FakeWebSocket.opened[1];
    expect(ws2).toBeDefined();
    ws2.open();
    const hello = ws2.sent.find((m) => m.method === "hello");
    expect(releasedDuringQuery).toBe(true);
    expect(hello?.params?.agentTabs).toEqual([91]);
  });
});
