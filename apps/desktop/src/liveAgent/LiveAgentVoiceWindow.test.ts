// @effect-diagnostics nodeBuiltinImport:off -- Checks that the private page file is gone after load.
import * as NodeFS from "node:fs";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const fake = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;
  class Emitter {
    readonly listeners = new Map<string, Listener[]>();
    on(name: string, listener: Listener) {
      this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
      return this;
    }
    emit(name: string, ...args: unknown[]) {
      for (const listener of this.listeners.get(name) ?? []) listener(...args);
    }
  }
  // Kept as fields, not mock calls: the handlers are set once per session, before any test resets mocks.
  class FakeSession {
    handlers: Record<string, unknown> = {};
    setPermissionRequestHandler = (handler: unknown) => void (this.handlers.request = handler);
    setPermissionCheckHandler = (handler: unknown) => void (this.handlers.check = handler);
    setDevicePermissionHandler = (handler: unknown) => void (this.handlers.device = handler);
    webRequest = {
      onBeforeRequest: (handler: unknown) => void (this.handlers.filter = handler),
    };
  }
  class FakeContents extends Emitter {
    setWindowOpenHandler = vi.fn();
    postMessage = vi.fn();
  }
  class FakeWindow extends Emitter {
    static made: FakeWindow[] = [];
    readonly options: Record<string, unknown>;
    readonly webContents = new FakeContents();
    destroyed = false;
    page: { path: string; url: string; html: string } | null = null;
    show = vi.fn();
    showInactive = vi.fn();
    focus = vi.fn();
    hide = vi.fn();
    loadURL = vi.fn(async (url: string) => {
      const { readFile } = await import("node:fs/promises");
      const { fileURLToPath } = await import("node:url");
      const path = fileURLToPath(url);
      this.page = { path, url, html: await readFile(path, "utf8") };
    });
    constructor(options: Record<string, unknown>) {
      super();
      this.options = options;
      FakeWindow.made.push(this);
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit("closed");
    }
  }
  class FakePort extends Emitter {
    postMessage = vi.fn();
    start = vi.fn();
    close = vi.fn();
  }
  class MessageChannelMain {
    static made: MessageChannelMain[] = [];
    readonly port1 = new FakePort();
    readonly port2 = new FakePort();
    constructor() {
      MessageChannelMain.made.push(this);
    }
  }
  const sessions = new Map<string, FakeSession>();
  const fromPartition = vi.fn((name: string) => {
    let session = sessions.get(name);
    if (!session) {
      session = new FakeSession();
      sessions.set(name, session);
    }
    return session;
  });
  return { FakeWindow, MessageChannelMain, fromPartition, sessions };
});

vi.mock("electron", () => ({
  BrowserWindow: fake.FakeWindow,
  MessageChannelMain: fake.MessageChannelMain,
  session: { fromPartition: fake.fromPartition },
}));
vi.mock("../electron/DesktopOffscreen.ts", () => ({
  createDesktopBrowserWindow: (options: Record<string, unknown>) => new fake.FakeWindow(options),
}));

const { VOICE_OFFER_MS, VOICE_PARTITION, makeVoiceWindowOpener, parseVoicePageMessage } =
  await import("./LiveAgentVoiceWindow.ts");
const { VOICE_WINDOW_PORT_CHANNEL, voicePageHtml } = await import("./liveAgentVoicePage.ts");

const SDP = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

const opened = async () => {
  const handlers = { connected: vi.fn(), failed: vi.fn(), audio: vi.fn(), model: vi.fn() };
  const voice = makeVoiceWindowOpener("/app/live-agent-voice-preload.cjs")(handlers);
  const window = fake.FakeWindow.made.at(-1)!;
  await vi.waitFor(() => expect(fake.MessageChannelMain.made.length).toBeGreaterThan(0));
  const channel = fake.MessageChannelMain.made.at(-1)!;
  const fromPage = (data: unknown) => channel.port1.emit("message", { data });
  return { handlers, voice, window, channel, fromPage };
};

afterEach(() => {
  vi.useRealTimers();
  fake.FakeWindow.made.length = 0;
  fake.MessageChannelMain.made.length = 0;
});

describe("the Persi Jarvis voice window (1953, route B)", () => {
  it("is hidden, unfocusable, sandboxed and in its own in-memory partition", async () => {
    const { window, voice } = await opened();
    expect(fake.fromPartition).toHaveBeenCalledWith(VOICE_PARTITION);
    expect(VOICE_PARTITION.startsWith("persist:")).toBe(false);
    const prefs = window.options.webPreferences as Record<string, unknown>;
    expect(window.options).toMatchObject({ show: false, focusable: false, skipTaskbar: true });
    expect(prefs).toMatchObject({
      preload: "/app/live-agent-voice-preload.cjs",
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
      backgroundThrottling: false,
      autoplayPolicy: "no-user-gesture-required",
    });
    expect(prefs.session).toBe(fake.sessions.get(VOICE_PARTITION));
    // Nothing comes forward, and a show that happens anyway is undone at once.
    expect(window.show).not.toHaveBeenCalled();
    expect(window.showInactive).not.toHaveBeenCalled();
    expect(window.focus).not.toHaveBeenCalled();
    window.emit("show");
    expect(window.hide).toHaveBeenCalledTimes(1);
    voice.close();
  });

  it("refuses every permission and device, and loads nothing but its own page", async () => {
    const { window, voice } = await opened();
    const session = fake.sessions.get(VOICE_PARTITION)!;
    const request = session.handlers.request as (
      contents: unknown,
      permission: string,
      callback: (ok: boolean) => void,
    ) => void;
    for (const permission of ["media", "microphone", "notifications", "clipboard-read"]) {
      const callback = vi.fn();
      request({}, permission, callback);
      expect(callback).toHaveBeenCalledWith(false);
    }
    expect((session.handlers.check as () => boolean)()).toBe(false);
    expect((session.handlers.device as () => boolean)()).toBe(false);
    // The page is the voice page, from a private file that is gone once it loaded.
    expect(window.page?.html).toBe(voicePageHtml());
    // The remote track plays only into a muted element and a zero gain: nothing is heard here.
    expect(voicePageHtml()).toContain("player.muted = true;");
    expect(voicePageHtml()).toContain("silent.gain.value = 0;");
    expect(NodeFS.existsSync(window.page!.path)).toBe(false);
    const filter = session.handlers.filter as (
      details: { url: string },
      callback: (answer: { cancel: boolean }) => void,
    ) => void;
    const cancelled = (url: string) => {
      let cancel: boolean | undefined;
      filter({ url }, (answer) => (cancel = answer.cancel));
      return cancel;
    };
    expect(cancelled("https://chatgpt.com/backend-api/codex/realtime/calls")).toBe(true);
    // Its own page was allowed only while it loaded.
    expect(cancelled(window.page!.url)).toBe(true);
    expect(cancelled("file:///etc/passwd")).toBe(true);
    expect(cancelled("data:text/javascript;charset=utf-8,registerProcessor")).toBe(false);
    // No window opens and the page never navigates.
    const [opener] = window.webContents.setWindowOpenHandler.mock.calls[0]! as [
      () => { action: string },
    ];
    expect(opener()).toEqual({ action: "deny" });
    const navigation = { preventDefault: vi.fn() };
    window.webContents.emit("will-navigate", navigation);
    expect(navigation.preventDefault).toHaveBeenCalled();
    voice.close();
  });

  it("hands the page one port, holds messages until it is ready, and takes its offer", async () => {
    const { window, voice, channel, fromPage } = await opened();
    expect(window.webContents.postMessage).toHaveBeenCalledWith(VOICE_WINDOW_PORT_CHANNEL, null, [
      channel.port2,
    ]);
    const offer = voice.offer();
    expect(channel.port1.postMessage).not.toHaveBeenCalled();
    fromPage({ t: "ready" });
    expect(channel.port1.postMessage).toHaveBeenCalledWith({ t: "offer" });
    // An offer that is not an SDP is not one.
    fromPage({ t: "offer", sdp: "hello" });
    fromPage({ t: "offer", sdp: SDP });
    await expect(offer).resolves.toBe(SDP);
    voice.answer(SDP);
    voice.answer("not an sdp");
    voice.pcm(Buffer.alloc(960));
    voice.pcm(Buffer.alloc(3));
    voice.line(true, 2_400);
    voice.line(false);
    voice.playing(true);
    voice.interrupt();
    expect(channel.port1.postMessage.mock.calls.slice(1).map(([message]) => message)).toEqual([
      { t: "answer", sdp: SDP },
      { t: "pcm", pcm: new Uint8Array(960) },
      { t: "line", on: true, capMs: 2_400 },
      { t: "line", on: false },
      { t: "playing", on: true },
      { t: "interrupt" },
    ]);
    voice.close();
  });

  it("gives no offer when the page makes none in time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { voice, fromPage } = await opened();
    fromPage({ t: "ready" });
    const offer = voice.offer();
    vi.advanceTimersByTime(VOICE_OFFER_MS);
    await expect(offer).resolves.toBeNull();
    voice.close();
  });

  it("passes up only the fixed page messages", async () => {
    const { voice, handlers, fromPage } = await opened();
    fromPage({ t: "ready" });
    fromPage({ t: "audio", pcm: new Uint8Array(4_800) });
    fromPage({ t: "audio", pcm: new Uint8Array(9_602) });
    fromPage({ t: "audio", pcm: new Uint8Array(3) });
    fromPage({ t: "audio", pcm: "AAAA" });
    fromPage({ t: "model", model: "gpt-live-1.2" });
    fromPage({ t: "model", model: "gpt-4o-realtime" });
    fromPage({ t: "transcript", text: "open the terminal" });
    fromPage({ t: "model", model: "gpt-live-1.2", extra: true });
    fromPage({ t: "state", state: "connected" });
    expect(handlers.audio).toHaveBeenCalledTimes(1);
    expect((handlers.audio.mock.calls[0]![0] as Buffer).length).toBe(4_800);
    expect(handlers.model.mock.calls).toEqual([["gpt-live-1.2"]]);
    expect(handlers.connected).toHaveBeenCalledTimes(1);
    expect(handlers.failed).not.toHaveBeenCalled();
    voice.close();
  });

  it("reports a failed peer or a fault once, and is destroyed with it", async () => {
    const { voice, handlers, window, fromPage } = await opened();
    fromPage({ t: "ready" });
    fromPage({ t: "fault" });
    fromPage({ t: "state", state: "failed" });
    expect(handlers.failed).toHaveBeenCalledTimes(1);
    expect(window.destroyed).toBe(true);
    expect(voice.closed).toBe(true);
  });

  it("is destroyed on close, and a close is never a failure", async () => {
    const { voice, handlers, window, channel, fromPage } = await opened();
    fromPage({ t: "ready" });
    voice.close();
    expect(channel.port1.postMessage).toHaveBeenLastCalledWith({ t: "close" });
    expect(channel.port1.close).toHaveBeenCalled();
    expect(window.destroyed).toBe(true);
    fromPage({ t: "audio", pcm: new Uint8Array(4_800) });
    await flush();
    expect(handlers.failed).not.toHaveBeenCalled();
    expect(handlers.audio).not.toHaveBeenCalled();
  });

  it("reads the page's messages against fixed shapes", () => {
    expect(parseVoicePageMessage({ t: "ready" })).toEqual({ t: "ready" });
    expect(parseVoicePageMessage({ t: "ready", x: 1 })).toBeNull();
    expect(parseVoicePageMessage({ t: "state", state: "closed" })).toBeNull();
    expect(parseVoicePageMessage({ t: "offer", sdp: `v=0\r\n${"a".repeat(30_000)}` })).toBeNull();
    expect(parseVoicePageMessage({ t: "model", model: "gpt-live-1.2-codex" })).toEqual({
      t: "model",
      model: "gpt-live-1.2-codex",
    });
    expect(parseVoicePageMessage({ t: "model", model: "GPT-Live" })).toBeNull();
    expect(parseVoicePageMessage([])).toBeNull();
    expect(parseVoicePageMessage(null)).toBeNull();
  });
});
