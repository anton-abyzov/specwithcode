// @effect-diagnostics nodeBuiltinImport:off -- Writes the voice page to a private temporary file, as the PDF export does.
// @effect-diagnostics globalTimers:off -- The offer wait runs outside any Effect fiber.
/**
 * The hidden Persi Jarvis voice window (1953, route B): it holds the WebRTC peer of ChatGPT voice,
 * because Node has no WebRTC. One per voice session, destroyed when the session ends.
 *
 * - Never shown and never focused: `show: false`, `focusable: false`, no taskbar entry, and a
 *   `show` that happens anyway is hidden at once. It makes no sound itself: the helper plays the
 *   audio the page sends up.
 * - Sandboxed, context isolated, no Node, no dev tools. Its own in-memory partition refuses every
 *   permission and every device, microphone included: the page never captures. The helper's
 *   frames come in over the port.
 * - It loads only its own page, written to a private temporary folder (a `file:` page has an
 *   AudioWorklet, a `data:` page does not), and that page's `data:` worklet module. Every other
 *   request is cancelled, and it never navigates or opens a window.
 * - The page is untrusted here: every message is read against a fixed shape, and only an offer,
 *   the peer state, remote audio blocks, a reported model id and a bare fault pass. No SDP goes
 *   into a log or an error.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { LIVE_AGENT_VOICE_MAX_CHUNK_BYTES } from "@specweave-studio/shared/liveAgent/protocol";
import {
  isPlanVoiceSdp,
  reportedVoiceModel,
} from "@specweave-studio/shared/liveAgent/voiceSession";
import * as Electron from "electron";

import { createDesktopBrowserWindow } from "../electron/DesktopOffscreen.ts";
import { VOICE_WINDOW_PORT_CHANNEL, voicePageHtml } from "./liveAgentVoicePage.ts";

/** The window's own session: no `persist:` prefix, so nothing of it is written to disk. */
export const VOICE_PARTITION = "live-agent-voice";

/** The page must load, take its port and make its offer within this long. */
export const VOICE_OFFER_MS = 8_000;

/** What the page may say, once read. Anything else is dropped unread. */
export type VoicePageMessage =
  | { readonly t: "ready" }
  | { readonly t: "offer"; readonly sdp: string }
  | { readonly t: "state"; readonly state: "connected" | "failed" }
  | { readonly t: "audio"; readonly pcm: Buffer }
  | { readonly t: "model"; readonly model: string }
  | { readonly t: "fault" };

type Rec = Record<string, unknown>;
const isRecord = (value: unknown): value is Rec =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exactly = (value: Rec, names: readonly string[]) =>
  Object.keys(value).length === names.length && names.every((name) => Object.hasOwn(value, name));

/** One message from the page, or null. */
export function parseVoicePageMessage(value: unknown): VoicePageMessage | null {
  if (!isRecord(value)) return null;
  switch (value.t) {
    case "ready":
    case "fault":
      return exactly(value, ["t"]) ? { t: value.t } : null;
    case "offer":
      return exactly(value, ["t", "sdp"]) && isPlanVoiceSdp(value.sdp)
        ? { t: "offer", sdp: value.sdp }
        : null;
    case "state":
      return exactly(value, ["t", "state"]) &&
        (value.state === "connected" || value.state === "failed")
        ? { t: "state", state: value.state }
        : null;
    case "audio": {
      if (!exactly(value, ["t", "pcm"])) return null;
      const pcm = value.pcm;
      const bytes =
        pcm instanceof Uint8Array ? pcm : pcm instanceof ArrayBuffer ? new Uint8Array(pcm) : null;
      return bytes !== null &&
        bytes.byteLength > 0 &&
        bytes.byteLength % 2 === 0 &&
        bytes.byteLength <= LIVE_AGENT_VOICE_MAX_CHUNK_BYTES
        ? { t: "audio", pcm: Buffer.from(bytes) }
        : null;
    }
    case "model": {
      const model = exactly(value, ["t", "model"]) ? reportedVoiceModel(value.model) : null;
      return model === null ? null : { t: "model", model };
    }
    default:
      return null;
  }
}

/** What the window tells its voice session. Each fires only while the window is open. */
export interface VoiceWindowHandlers {
  /** The peer reached `connected`. */
  readonly connected: () => void;
  /** The peer failed, the page faulted, or the window went away without `close`. Once. */
  readonly failed: () => void;
  /** One block of remote audio inside a Persi line, 24 kHz PCM16. */
  readonly audio: (pcm: Buffer) => void;
  /** A model id the session itself reported, already checked. */
  readonly model: (id: string) => void;
}

export interface VoiceWindow {
  /** The page's SDP offer, or null when it gave none in time. Asked once. */
  offer(): Promise<string | null>;
  answer(sdp: string): void;
  /** One frame of the helper's microphone, 24 kHz PCM16. */
  pcm(frame: Buffer): void;
  /** The playback gate: open while Persi's line is spoken, for at most `capMs`. */
  line(on: boolean, capMs?: number): void;
  /** The gate closes now. */
  interrupt(): void;
  /** The helper plays audio: the outgoing track sends silence meanwhile. */
  playing(on: boolean): void;
  /** Destroys the window, and the peer with it. */
  close(): void;
  readonly closed: boolean;
}

export type OpenVoiceWindow = (handlers: VoiceWindowHandlers) => VoiceWindow;

/** The page's URLs this window may load: its own file, and its `data:` worklet module. */
const allowed = new Set<string>();
const guarded = new WeakSet<Electron.Session>();

/** Every permission, device and request the window does not need is refused, once per session. */
function voiceSession(): Electron.Session {
  const session = Electron.session.fromPartition(VOICE_PARTITION);
  if (guarded.has(session)) return session;
  guarded.add(session);
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
  session.webRequest.onBeforeRequest((details, callback) => {
    callback({
      cancel: !(allowed.has(details.url) || details.url.startsWith("data:text/javascript")),
    });
  });
  return session;
}

/** The options of the voice window. Exported for the test. */
export function voiceWindowOptions(
  preload: string,
  session: Electron.Session,
): Electron.BrowserWindowConstructorOptions {
  return {
    show: false,
    focusable: false,
    skipTaskbar: true,
    width: 1,
    height: 1,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    paintWhenInitiallyHidden: false,
    title: "Persi Jarvis voice",
    webPreferences: {
      preload,
      session,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      // A hidden window would otherwise slow its timers and its audio.
      backgroundThrottling: false,
      autoplayPolicy: "no-user-gesture-required",
      devTools: false,
      spellcheck: false,
      disableDialogs: true,
      navigateOnDragDrop: false,
      safeDialogs: true,
    },
  };
}

/**
 * A maker of voice windows with the app's own preload. Every window is a new one; `close` destroys
 * it. No window exists between voice sessions.
 */
export function makeVoiceWindowOpener(preload: string): OpenVoiceWindow {
  return (handlers) => openVoiceWindow(preload, handlers);
}

function openVoiceWindow(preload: string, handlers: VoiceWindowHandlers): VoiceWindow {
  const session = voiceSession();
  const window = createDesktopBrowserWindow(voiceWindowOptions(preload, session));
  let closed = false;
  let ready = false;
  let port: Electron.MessagePortMain | null = null;
  let folder: string | null = null;
  let pageUrl: string | null = null;
  const queue: unknown[] = [];
  let offerWaiter: ((sdp: string | null) => void) | null = null;
  let offerTimer: ReturnType<typeof setTimeout> | null = null;

  const settleOffer = (sdp: string | null) => {
    if (offerTimer !== null) clearTimeout(offerTimer);
    offerTimer = null;
    const waiter = offerWaiter;
    offerWaiter = null;
    waiter?.(sdp);
  };
  const removeFolder = () => {
    if (pageUrl !== null) allowed.delete(pageUrl);
    pageUrl = null;
    const gone = folder;
    folder = null;
    if (gone !== null)
      void NodeFSP.rm(gone, { recursive: true, force: true }).catch(() => undefined);
  };
  const teardown = () => {
    closed = true;
    settleOffer(null);
    queue.length = 0;
    try {
      port?.close();
    } catch {}
    port = null;
    if (!window.isDestroyed()) window.destroy();
    removeFolder();
  };
  const lost = () => {
    if (closed) return;
    teardown();
    handlers.failed();
  };
  const post = (message: unknown) => {
    if (closed) return;
    if (!ready || port === null) {
      queue.push(message);
      return;
    }
    port.postMessage(message);
  };
  const fromPage = (value: unknown) => {
    if (closed) return;
    const message = parseVoicePageMessage(value);
    if (message === null) return;
    switch (message.t) {
      case "ready":
        if (ready) return;
        ready = true;
        for (const queued of queue.splice(0)) port?.postMessage(queued);
        return;
      case "offer":
        settleOffer(message.sdp);
        return;
      case "state":
        if (message.state === "connected") handlers.connected();
        else lost();
        return;
      case "audio":
        handlers.audio(message.pcm);
        return;
      case "model":
        handlers.model(message.model);
        return;
      case "fault":
        lost();
        return;
    }
  };

  // Nothing comes forward: not a page, not a dialog, not this window.
  window.on("show", () => {
    if (!window.isDestroyed()) window.hide();
  });
  window.on("closed", lost);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.on("will-redirect", (event) => event.preventDefault());
  window.webContents.on("render-process-gone", lost);

  void (async () => {
    folder = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "persi-voice-"));
    const page = NodePath.join(folder, "voice.html");
    await NodeFSP.writeFile(page, voicePageHtml(), { encoding: "utf8", mode: 0o600 });
    if (closed) return removeFolder();
    pageUrl = NodeURL.pathToFileURL(page).href;
    allowed.add(pageUrl);
    // The same URL the request filter allows, byte for byte.
    await window.loadURL(pageUrl);
    // Loaded: the file is not needed any more, and nothing else may load from it.
    removeFolder();
    if (closed || window.isDestroyed()) return;
    const channel = new Electron.MessageChannelMain();
    port = channel.port1;
    port.on("message", (event) => fromPage(event.data));
    port.on("close", lost);
    port.start();
    window.webContents.postMessage(VOICE_WINDOW_PORT_CHANNEL, null, [channel.port2]);
  })().catch(lost);

  return {
    offer() {
      if (closed || offerWaiter !== null) return Promise.resolve(null);
      return new Promise<string | null>((resolve) => {
        offerWaiter = resolve;
        offerTimer = setTimeout(() => settleOffer(null), VOICE_OFFER_MS);
        post({ t: "offer" });
      });
    },
    answer(sdp) {
      if (isPlanVoiceSdp(sdp)) post({ t: "answer", sdp });
    },
    pcm(frame) {
      // Frames before the page is ready are not kept: the page plays only what is live.
      if (ready && frame.byteLength > 0 && frame.byteLength % 2 === 0)
        post({ t: "pcm", pcm: new Uint8Array(frame) });
    },
    line(on, capMs) {
      post(on && capMs !== undefined ? { t: "line", on, capMs } : { t: "line", on });
    },
    interrupt() {
      post({ t: "interrupt" });
    },
    playing(on) {
      post({ t: "playing", on });
    },
    close() {
      if (closed) return;
      if (ready) port?.postMessage({ t: "close" });
      teardown();
    },
    get closed() {
      return closed;
    },
  };
}
