// @effect-diagnostics globalTimers:off globalDate:off nodeBuiltinImport:off globalFetchInEffect:off -- The session rules are plain classes driven by Electron events: their timers, clock, store file and one loopback request run outside any Effect fiber.
/**
 * Screen sharing on this machine (1490): builds the store, the session rules,
 * the capture, the windows and the link to this machine's own server, and
 * gives the app's window four calls about them.
 *
 * The switch and the grants live only here, in the main process. The four
 * calls reach the machine the app runs on and no other, turning on asks the
 * system to authenticate a person, and no call starts a session or returns a
 * picture: sessions start only from an approved device through the server.
 */
import * as NodeFS from "node:fs";

import {
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  SCREEN_SHARE_HOST_PATH,
  ScreenShareLocalState,
  ScreenShareOpenViewer,
  ScreenShareOpenViewerResult,
  ScreenShareViewStart,
  ScreenShareViewStartResult,
  type ScreenShareHostLink,
  type ScreenShareViewerDevice,
} from "@specweave-studio/contracts";
import { currentScreenShareHostProof } from "@specweave-studio/shared/desktopBootstrapToken";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopState from "../../app/DesktopState.ts";
import * as DesktopBackendPool from "../../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../../backend/DesktopLocalEnvironmentAuth.ts";
import * as DesktopLocalService from "../../backend/DesktopLocalService.ts";
import {
  DESKTOP_SERVICE_CREDENTIAL_FILE,
  isThisMachineServiceUrl,
  resolveDesktopOwnerProof,
} from "../../backend/desktopServiceCredential.ts";
import { DESKTOP_WINDOW_ROLE_ARGUMENT, getDesktopUrl } from "../../electron/ElectronProtocol.ts";
import * as ElectronSafeStorage from "../../electron/ElectronSafeStorage.ts";
import * as ElectronShell from "../../electron/ElectronShell.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { currentPermissions } from "../../permissions/currentPermissions.ts";
import { coalescedProbe } from "../../screenShare/coalescedProbe.ts";
import { makeScreenCapture, screenRecordingGranted } from "../../screenShare/ScreenCapture.ts";
import { ScreenCaptureKeys } from "../../screenShare/ScreenCaptureKeys.ts";
import { canCaptureKeys } from "../../screenShare/screenCaptureKeys.logic.ts";
import {
  makeScreenControlDeps,
  screenControlHelperPath,
} from "../../screenShare/ScreenControlDeps.ts";
import { ScreenShareHost, type HostSocket } from "../../screenShare/ScreenShareHost.ts";
import {
  parseReadinessNote,
  ScreenShareReadinessTracker,
} from "../../screenShare/screenShareReadiness.logic.ts";
import {
  sealScreenShareStore,
  unsealScreenShareStore,
  type ScreenShareKeyWrap,
} from "../../screenShare/screenShareSeal.ts";
import { ScreenShareSessions } from "../../screenShare/screenShareSession.logic.ts";
import { ScreenShareStore } from "../../screenShare/ScreenShareStore.ts";
import { appendReceipt, isKeptReceipt } from "../../screenShare/screenShareReceipt.ts";
import { screenShareUpdateQuitGuard } from "../../screenShare/screenShareUpdateQuit.ts";
import { ScreenShareWindows } from "../../screenShare/ScreenShareWindows.ts";
import { ScreenViewerWindows } from "../../screenShare/ScreenViewerWindows.ts";
import { screenViewing } from "../../screenShare/screenViewing.logic.ts";
import { viewerMenuShortcuts } from "../../screenShare/screenViewerKeys.logic.ts";
import { liveControlGate } from "../../window/liveControlGate.ts";
import {
  SCREEN_SHARE_CAPTURE_CHANNEL,
  SCREEN_SHARE_CAPTURE_EVENT,
  SCREEN_SHARE_GET_STATE_CHANNEL,
  SCREEN_SHARE_REMOVE_GRANT_CHANNEL,
  SCREEN_SHARE_SET_ENABLED_CHANNEL,
  SCREEN_SHARE_SET_UNLOCK_CHANNEL,
  SCREEN_SHARE_BEGIN_VIEW_CHANNEL,
  SCREEN_SHARE_END_VIEW_CHANNEL,
  SCREEN_SHARE_NOTE_VIEW_CHANNEL,
  SCREEN_SHARE_OPEN_VIEWER_CHANNEL,
  SCREEN_SHARE_KEYS_TO_MACHINE_CHANNEL,
} from "../channels.ts";
import * as DesktopWindow from "../../window/DesktopWindow.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

/** How long the quit waits for a control helper to exit, and any rescue after it, before going on. */
const QUIT_CONTROL_WAIT_MS = 8_000;

export const SCREEN_SHARE_STORE_FILE = "screen-share.bin";
export const SCREEN_VIEWER_PLACES_FILE = "screen-viewer-windows.json";
/** The version on which this app last saw control allowed (1519): a hint at a stale switch. */
export const SCREEN_CONTROL_ALLOWED_FILE = "screen-control-allowed.json";
/** What the app's window does when the person here opens a setup ask. */
export const OPEN_SCREEN_SHARE_SETTINGS_ACTION = "open-screen-share-settings";

export const SCREEN_SHARE_CONTROLLED_REFUSAL =
  "Someone is controlling this Mac's screen from another of your devices right now, so computer use is paused here. It resumes when they stop.";

export const SCREEN_SHARE_VIEWING_REFUSAL =
  "Persi is showing another machine's screen on this Mac right now, so computer use is paused here. It resumes when that view is closed.";

const NOT_HERE: ScreenShareLocalState = {
  supported: false,
  enabled: false,
  link: "connecting",
  screenRecording: false,
  storeHealthy: true,
  storeWritable: true,
  grants: [],
  audit: [],
  active: null,
};

/** The reason the system's dialog shows: one plain line, whatever a device is called. */
const dialogReason = (reason: string) =>
  reason
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

const openSocket = (url: string): HostSocket => {
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  let closed = false;
  const socket: HostSocket = {
    send: (data) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(typeof data === "string" ? data : new Uint8Array(data));
    },
    close: () => ws.close(),
    onOpen: null,
    onMessage: null,
    onClose: null,
  };
  const done = (code: number, reason: string) => {
    if (closed) return;
    closed = true;
    socket.onClose?.(code, reason);
  };
  ws.addEventListener("open", () => socket.onOpen?.());
  ws.addEventListener("message", (event) => {
    const data: unknown = event.data;
    if (typeof data === "string") socket.onMessage?.(data);
    else if (data instanceof ArrayBuffer) socket.onMessage?.(new Uint8Array(data));
  });
  ws.addEventListener("close", (event) => done(event.code, event.reason));
  ws.addEventListener("error", () => done(1006, ""));
  return socket;
};

export const installScreenShare = Effect.fn("desktop.ipc.installScreenShare")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;

  // Views of other machines (1519): counted per view, one per machine, each in a window of its own if asked.
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const electronShell = yield* ElectronShell.ElectronShell;
  const runWindowEffect = Effect.runPromiseWith(yield* Effect.context<never>());
  const viewerWindows = new ScreenViewerWindows({
    desktopUrl: getDesktopUrl(environment.isDevelopment),
    preloadPath: environment.preloadPath,
    platform: environment.platform,
    roleArgument: DESKTOP_WINDOW_ROLE_ARGUMENT,
    placesFile: environment.path.join(environment.stateDir, SCREEN_VIEWER_PLACES_FILE),
    registry: screenViewing,
    create: (options) =>
      runWindowEffect(electronWindow.create(options).pipe(Effect.orElseSucceed(() => null))),
    // A page window, as installed pages are: menu commands, SnapShot and the Dock keep going to app windows.
    register: (window) =>
      void runWindowEffect(electronWindow.registerSecondary(window, { role: "page" })),
    reveal: (window) => void runWindowEffect(electronWindow.reveal(window)),
    openExternal: (url) =>
      void runWindowEffect(electronShell.openExternal(url).pipe(Effect.ignore)),
    // 1884: checked again once the window exists, so an agent start meanwhile wins.
    blocked: () => liveControlGate.agentRunning,
  });
  // A page that reloads or whose process ends loses its views; one that closes loses everything.
  const watched = new Set<number>();
  const watch = (contents: Electron.WebContents) => {
    const id = contents.id;
    if (watched.has(id)) return;
    watched.add(id);
    // On commit, not on start: a navigation that is abandoned leaves the old page and its views.
    contents.on("did-navigate", () => screenViewing.dropViews(id));
    contents.on("render-process-gone", () => screenViewing.dropViews(id));
    contents.once("destroyed", () => {
      watched.delete(id);
      screenViewing.release(id);
    });
  };
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_BEGIN_VIEW_CHANNEL,
      payload: ScreenShareViewStart,
      result: ScreenShareViewStartResult,
      handler: (input, event) =>
        Effect.sync(() => {
          const contents =
            event === undefined ? undefined : Electron.webContents.fromId(event.sender.id);
          if (contents === undefined) return "invalid" as const;
          // 1884: Ask Persi captures this screen; another machine's picture stays off it.
          if (liveControlGate.agentRunning && !screenViewing.holds(contents.id, input.token))
            return "busy" as const;
          watch(contents);
          // The receipt kept from the start: replaced by what the page notes as the view goes on.
          const seed =
            input.picture === undefined
              ? undefined
              : {
                  v: 1,
                  route: "unknown",
                  picture: input.picture,
                  seconds: 0,
                  frames: 0,
                  fps: 0,
                  controlled: false,
                  keys: 0,
                  keysBlocked: {},
                };
          const begun = screenViewing.begin(
            contents.id,
            input.token,
            input.environmentId,
            seed !== undefined && isKeptReceipt(seed) ? seed : undefined,
          );
          if (begun.kind !== "elsewhere") return begun.kind;
          viewerWindows.revealOwner(begun.owner);
          return "elsewhere" as const;
        }),
    }),
  );
  // A view that goes away without ending (its window closed first) leaves its last noted receipt.
  screenViewing.keepReceipts((receipt) => void appendReceipt(environment.logDir, receipt));
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_NOTE_VIEW_CHANNEL,
      payload: Schema.Struct({ token: Schema.String, receipt: Schema.Unknown }),
      result: Schema.Void,
      handler: (input, event) =>
        Effect.sync(() => {
          if (event === undefined || !isKeptReceipt(input.receipt)) return;
          screenViewing.note(event.sender.id, input.token, input.receipt);
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_END_VIEW_CHANNEL,
      // 1519: the token alone, or the token with what the view measured.
      payload: Schema.Union([
        Schema.String,
        Schema.Struct({ token: Schema.String, receipt: Schema.Unknown }),
      ]),
      result: Schema.Void,
      handler: (input, event) =>
        Effect.sync(() => {
          if (event === undefined) return;
          const token = typeof input === "string" ? input : input.token;
          // Only a view this window began leaves a receipt: the final one, else the last noted.
          const held = screenViewing.holds(event.sender.id, token);
          const noted = screenViewing.end(event.sender.id, token);
          if (!held) return;
          if (typeof input !== "string" && appendReceipt(environment.logDir, input.receipt)) return;
          if (noted !== undefined) appendReceipt(environment.logDir, noted);
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_OPEN_VIEWER_CHANNEL,
      payload: ScreenShareOpenViewer,
      result: ScreenShareOpenViewerResult,
      handler: (input, event) =>
        event !== undefined && viewerWindows.owns(event.sender.id)
          ? Effect.succeed("invalid" as const)
          : // 1884: no new viewer window while Ask Persi captures this screen.
            liveControlGate.agentRunning
            ? Effect.succeed("busy" as const)
            : Effect.promise(() => viewerWindows.open(input.environmentId, input.name)),
    }),
  );
  let captureOwner: {
    id: number;
    focus: string;
    token: string;
    heartbeat: number;
    helper: ScreenCaptureKeys;
  } | null = null;
  const endCapture = () => {
    captureOwner?.helper.stop();
    captureOwner = null;
  };
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_CAPTURE_CHANNEL,
      payload: Schema.Struct({
        token: Schema.String,
        focus: Schema.String,
        on: Schema.Boolean,
        heartbeat: Schema.Number,
      }),
      result: Schema.Void,
      // What this process can check, it checks: the caller is the main frame of a live app or
      // page window (`DesktopIpc.ts` `isAppWindowSender`, before every handler), that window is
      // a viewer window here, holds the view it names, has its shortcuts set aside (asked for
      // control, reset on navigation, a crash or close), is focused, and keeps renewing a short
      // lease. Whether the remote machine granted control and whether the picture has DOM focus
      // are known only to the viewer's page: its sealed channel ends in the renderer
      // (`apps/web/src/components/screenShare/screenShareClient.ts`), never here, so those two
      // rest on a trusted renderer (1519 security review, minor). The native tap's own
      // frontmost-process, secure-input and lease checks (`CaptureGate.swift`) are the fail-safe.
      handler: (lease, event) =>
        Effect.sync(() => {
          const id = event?.sender.id;
          if (id === undefined || environment.platform !== "darwin" || !viewerWindows.owns(id))
            return;
          const same =
            captureOwner?.id === id &&
            captureOwner.token === lease.token &&
            captureOwner.focus === lease.focus;
          if (!lease.on) {
            if (same) endCapture();
            return;
          }
          const contents = Electron.webContents.fromId(id);
          const win = contents && Electron.BrowserWindow.fromWebContents(contents);
          const eligible = (heartbeat: number) =>
            canCaptureKeys(
              {
                // A view this window holds, with its shortcuts aside: set only once control was
                // asked for, and reset on navigation, a crash or the window going away.
                live: screenViewing.holds(id, lease.token) && viewerMenuShortcuts.keysAway(id),
                keyWindow: !!win && !win.isDestroyed() && win.isFocused(),
                pictureFocused: lease.on,
                heartbeat,
              },
              Date.now(),
            );
          if (!contents || !win || !eligible(lease.heartbeat)) return;
          if (same && captureOwner) {
            captureOwner.heartbeat = lease.heartbeat;
            return;
          }
          endCapture();
          const deadline = () => {
            const owner = captureOwner;
            return owner?.focus === lease.focus && owner.id === id && eligible(owner.heartbeat)
              ? owner.heartbeat + 1000
              : null;
          };
          const helper = new ScreenCaptureKeys(
            screenControlHelperPath(environment),
            deadline,
            (message) => {
              if (!contents.isDestroyed())
                contents.send(SCREEN_SHARE_CAPTURE_EVENT, lease.focus, message);
              if (message.t === "disarmed" || message.t === "needsAccess")
                win.removeListener("blur", blurred);
            },
          );
          const blurred = () => helper.stop();
          win.once("blur", blurred);
          captureOwner = {
            id,
            token: lease.token,
            focus: lease.focus,
            heartbeat: lease.heartbeat,
            helper,
          };
        }),
    }),
  );
  yield* Effect.addFinalizer(() => Effect.sync(endCapture));
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_KEYS_TO_MACHINE_CHANNEL,
      payload: Schema.Boolean,
      result: Schema.Void,
      // While a viewer's keys go to the machine it controls, its own window's menu shortcuts
      // (Cmd+Q, Cmd+W, Cmd+H) stay quiet, so they reach that machine instead of acting here.
      // Only the asking window changes.
      handler: (on, event) =>
        Effect.sync(() => {
          if (event === undefined) return;
          const contents = Electron.webContents.fromId(event.sender.id);
          if (contents === undefined) return;
          viewerMenuShortcuts.set(
            {
              id: contents.id,
              isDestroyed: () => contents.isDestroyed(),
              setIgnoreMenuShortcuts: (ignore) => contents.setIgnoreMenuShortcuts(ignore),
              on: (name, listener) => {
                if (name === "did-navigate") contents.on(name, listener);
                else if (name === "destroyed") contents.on(name, listener);
                else contents.on(name, listener);
              },
              removeListener: (name, listener) => {
                if (name === "did-navigate") contents.removeListener(name, listener);
                else if (name === "destroyed") contents.removeListener(name, listener);
                else contents.removeListener(name, listener);
              },
            },
            on,
          );
        }),
    }),
  );
  yield* Effect.addFinalizer(() => Effect.sync(() => viewerWindows.closeAll()));

  if (environment.platform !== "darwin") {
    // Other systems cannot show their screen yet. The window still asks, and hears "not here".
    for (const channel of [
      SCREEN_SHARE_SET_ENABLED_CHANNEL,
      SCREEN_SHARE_REMOVE_GRANT_CHANNEL,
      SCREEN_SHARE_SET_UNLOCK_CHANNEL,
    ])
      yield* ipc.handle(
        DesktopIpc.makeIpcMethod({
          channel,
          payload: Schema.Unknown,
          result: ScreenShareLocalState,
          handler: () => Effect.succeed(NOT_HERE),
        }),
      );
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: SCREEN_SHARE_GET_STATE_CHANNEL,
        payload: Schema.Undefined,
        result: ScreenShareLocalState,
        handler: () => Effect.succeed(NOT_HERE),
      }),
    );
    return;
  }

  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const pool = yield* DesktopBackendPool.DesktopBackendPool;
  const localService = yield* DesktopLocalService.DesktopLocalService;
  const localAuth = yield* DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());

  const wrap: ScreenShareKeyWrap = {
    available: () => Electron.safeStorage.isEncryptionAvailable(),
    wrap: (text) => Electron.safeStorage.encryptString(text),
    unwrap: (bytes) => Electron.safeStorage.decryptString(Buffer.from(bytes)),
  };
  const file = environment.path.join(environment.stateDir, SCREEN_SHARE_STORE_FILE);
  const store = new ScreenShareStore({
    read: () => (NodeFS.existsSync(file) ? NodeFS.readFileSync(file) : null),
    write: (bytes) => {
      // A temporary file, then a rename: a crash never leaves half a store.
      const temporary = `${file}.${process.pid}.tmp`;
      NodeFS.writeFileSync(temporary, bytes, { mode: 0o600 });
      NodeFS.renameSync(temporary, file);
    },
    canSeal: () => {
      try {
        return wrap.available();
      } catch {
        return false;
      }
    },
    seal: (text) => sealScreenShareStore(wrap, text),
    unseal: (bytes) => unsealScreenShareStore(wrap, bytes),
    now: () => Date.now(),
  });
  if (!store.storeHealthy)
    yield* Effect.logWarning(
      "The screen sharing store could not be opened. Sharing is off and every device is asked again.",
    );

  /**
   * Where this machine's server is and what proves this app to it: the owner
   * proof for the installed service, or the host proof of the launch secret
   * for a backend this app started. The launch secret stays in this process:
   * the app's window holds the bootstrap token, which is another value and
   * proves nothing on this socket. Never sent off this machine.
   */
  const place = Effect.gen(function* () {
    const attached = yield* localService.attached;
    let httpBaseUrl: URL;
    let proof: string;
    if (Option.isSome(attached)) {
      httpBaseUrl = attached.value.httpBaseUrl;
      proof = yield* resolveDesktopOwnerProof({
        filePath: environment.path.join(environment.stateDir, DESKTOP_SERVICE_CREDENTIAL_FILE),
        key: attached.value.descriptor.environmentId,
        crypto: safeStorage,
      });
    } else {
      const primary = (yield* pool.list).find(
        (instance) => instance.id === PRIMARY_LOCAL_ENVIRONMENT_ID,
      );
      const config = primary === undefined ? Option.none() : yield* primary.currentConfig;
      const secret = Option.getOrUndefined(config)?.bootstrap.desktopBootstrapSecret;
      if (Option.isNone(config) || secret === undefined) return null;
      httpBaseUrl = config.value.httpBaseUrl;
      proof = currentScreenShareHostProof(secret, yield* Clock.currentTimeMillis);
    }
    return isThisMachineServiceUrl(httpBaseUrl) ? { httpBaseUrl, proof } : null;
  });
  const proof = place.pipe(
    Effect.map((found) => found?.proof ?? null),
    Effect.orElseSucceed(() => null),
  );
  const target = Effect.gen(function* () {
    const found = yield* place;
    if (found === null) return null;
    const { httpBaseUrl } = found;
    const bearer = yield* localAuth.getBearerToken;
    const ticket = yield* Effect.tryPromise(async () => {
      const response = await fetch(new URL("/api/auth/websocket-ticket", httpBaseUrl), {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`ticket ${response.status}`);
      const body = (await response.json()) as { readonly ticket?: unknown };
      if (typeof body.ticket !== "string") throw new Error("no ticket");
      return body.ticket;
    });
    const url = new URL(SCREEN_SHARE_HOST_PATH, httpBaseUrl);
    url.protocol = httpBaseUrl.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("wsTicket", ticket);
    return { url: url.href, proof: found.proof };
  }).pipe(Effect.orElseSucceed(() => null));

  const capture = makeScreenCapture();
  const after = (ms: number, run: () => void) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  };
  // The three depend on each other; each reaches the others only when called.
  const windows: ScreenShareWindows = new ScreenShareWindows(
    environment.path.join(environment.dirname, "screen-share-preload.cjs"),
    {
      answer: (sid, answer, unlock) => void sessions.answerPrompt(sid, answer, unlock === true),
      stop: () => sessions.stop(),
      bannerLost: () => sessions.bannerLost(),
    },
  );
  const controlDeps = makeScreenControlDeps({
    isPackaged: environment.isPackaged,
    resourcesPath: environment.resourcesPath,
    rootDir: environment.rootDir,
    now: () => Date.now(),
  });
  const sessions: ScreenShareSessions = new ScreenShareSessions({
    store,
    platformSupported: true,
    screenRecording: screenRecordingGranted,
    now: () => Date.now(),
    after,
    send: (sid, payload) => host.send(sid, payload),
    close: (sid, reason) => host.close(sid, reason),
    // Touch ID, Apple Watch or the account password, in the system's own dialog.
    authenticate: (reason) =>
      Electron.systemPreferences.promptTouchID(dialogReason(reason)).then(
        () => true,
        () => false,
      ),
    prompt: { show: (view) => windows.showPrompt(view), hide: () => windows.hidePrompt() },
    banner: {
      show: (view) => windows.showBanner(view),
      hide: () => windows.hideBanner(),
      ready: () => windows.ready(),
      whenReady: () => windows.whenReady(),
    },
    capture,
    changed: () => host.publishStatus(),
    control: controlDeps,
    admitViewer: () => liveControlGate.admitViewer(),
    viewerBusy: () => liveControlGate.agentRunning,
  });
  const recordLink = (link: ScreenShareHostLink) => {
    if (link !== "refused" && link !== "replaced") return;
    const at = new Date().toISOString();
    store.recordAudit({
      id: `link-${at}`,
      at,
      label: "This machine's own app",
      shortId: "",
      mode: "view",
      outcome: "refused",
      reason: link === "refused" ? "host_refused" : "host_replaced",
      endedAt: at,
    });
  };
  // What this Mac still needs (1519): told to its own server with the status.
  const allowedFile = environment.path.join(environment.stateDir, SCREEN_CONTROL_ALLOWED_FILE);
  const readiness = new ScreenShareReadinessTracker({
    screenRecording: screenRecordingGranted,
    control: () => controlDeps.status(),
    controlList: controlDeps.list,
    version: environment.appVersion,
    readNote: () =>
      parseReadinessNote(
        NodeFS.existsSync(allowedFile) ? NodeFS.readFileSync(allowedFile, "utf8") : null,
      ),
    writeNote: (note) =>
      note === null
        ? NodeFS.rmSync(allowedFile, { force: true })
        : NodeFS.writeFileSync(allowedFile, JSON.stringify(note), { mode: 0o600 }),
    enabled: () => store.enabled,
    lostAfterUpdate: () =>
      notify(
        "Screen control needs you again",
        "Control from your devices worked before this update and macOS refuses it now. If you did not turn it off, open Screen sharing in Settings to fix it.",
      ),
    after,
    changed: () => host.publishStatus(),
  });
  // A setup ask from a person's device: one quiet notice that opens Screen sharing
  // in Settings. It turns nothing on and grants nothing (1490 D-01).
  const notices = new Set<Electron.Notification>();
  const openSettings = () =>
    void runPromise(
      desktopWindow
        .dispatchMenuAction(OPEN_SCREEN_SHARE_SETTINGS_ACTION, { reveal: true })
        .pipe(Effect.ignoreCause),
    );
  const notify = (title: string, body: string) => {
    if (!Electron.Notification.isSupported()) return;
    const notice = new Electron.Notification({ title, body: dialogReason(body), silent: true });
    // Kept until clicked or closed: a collected notification reports no click.
    notices.add(notice);
    notice.on("click", () => {
      notices.delete(notice);
      openSettings();
    });
    notice.on("close", () => notices.delete(notice));
    notice.show();
  };
  const askedToSetUp = (device: ScreenShareViewerDevice) => {
    notify(
      "Set up screen sharing",
      `${device.label} wants to view or control this Mac. Open Screen sharing in Settings to see what is missing.`,
    );
    void runPromise(
      Effect.logInfo("A device asked this Mac to set up screen sharing.", {
        device: device.shortId,
      }),
    );
  };
  const host: ScreenShareHost = new ScreenShareHost({
    target: () => runPromise(target),
    proof: () => runPromise(proof),
    open: openSocket,
    after,
    sessions,
    onLink: recordLink,
    readiness: () => readiness.current(),
    onSetupRequest: askedToSetUp,
  });

  // The app's own reading of Screen Recording holds until it restarts; a fresh process tells
  // whether it was allowed since, so Settings says "quit and reopen" instead of "not allowed".
  // One probe at a time, so an older answer never replaces a newer one, and a read asked for
  // while a probe runs gets a probe that starts after it, so a grant made meanwhile is seen.
  let recordingPending = false;
  const readRecordingPending = coalescedProbe(async () => {
    recordingPending =
      !screenRecordingGranted() &&
      (await currentPermissions().then(
        (fresh) => fresh.screenRecording,
        () => false,
      ));
  });
  const state = (): ScreenShareLocalState => ({
    supported: sessions.status().supported,
    enabled: store.enabled,
    link: host.state,
    screenRecording: screenRecordingGranted(),
    ...(recordingPending && !screenRecordingGranted() ? { screenRecordingPending: true } : {}),
    storeHealthy: store.storeHealthy,
    storeWritable: store.storeWritable,
    grants: [...store.grants],
    controlGrants: [...store.controlGrants],
    unlockGrants: [...store.unlockGrants],
    ...(controlDeps.last() === undefined ? {} : { controlBlocked: controlDeps.last() ?? null }),
    controlList: controlDeps.list,
    controlWasAllowed: readiness.current()?.controlWasAllowed === true,
    audit: store.audit.toReversed(),
    active: sessions.active(),
  });

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_GET_STATE_CHANNEL,
      payload: Schema.Undefined,
      result: ScreenShareLocalState,
      // Settings reads this every few seconds: whether control could work is checked fresh.
      handler: () =>
        Effect.promise(() =>
          Promise.all([readiness.check().catch(() => null), readRecordingPending()]),
        ).pipe(Effect.map(state)),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_SET_ENABLED_CHANNEL,
      payload: Schema.Boolean,
      result: ScreenShareLocalState,
      handler: (enabled) =>
        Effect.promise(() => sessions.setEnabled(enabled)).pipe(
          Effect.tap((saved) =>
            Effect.logInfo("Screen sharing switch.", { asked: enabled, saved, now: store.enabled }),
          ),
          Effect.map(state),
        ),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_REMOVE_GRANT_CHANNEL,
      payload: Schema.String,
      result: ScreenShareLocalState,
      handler: (thumbprint) =>
        Effect.sync(() => {
          sessions.removeGrant(thumbprint);
          return state();
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SCREEN_SHARE_SET_UNLOCK_CHANNEL,
      payload: Schema.Struct({ thumbprint: Schema.String, on: Schema.Boolean }),
      result: ScreenShareLocalState,
      // 1958: the store is never written from here. The sessions ask for Touch ID or the password
      // to turn Can unlock on (the one dialog at a time every other choice shares) and not to turn
      // it off, and record the change in the session list.
      handler: ({ thumbprint, on }) =>
        Effect.promise(() => sessions.setUnlockGrant(thumbprint, on)).pipe(
          Effect.tap((saved) => Effect.logInfo("Screen sharing Can unlock.", { asked: on, saved })),
          Effect.map(state),
        ),
    }),
  );

  // 1519 security review: Electron's updater quits without this shutdown and waits on every
  // window, and the banner is one only its owner closes. So the install first stops new sessions
  // and waits for the control helper to be gone; the banner goes down only right before the quit.
  // A live session is never ended for an update, and a helper whose exit is not confirmed keeps
  // its banner: either leaves the install for later.
  const updateQuitGuard = screenShareUpdateQuitGuard({
    sessions,
    hideBanner: () => windows.hideBanner(),
    controlWaitMs: QUIT_CONTROL_WAIT_MS,
  });
  const desktopState = yield* DesktopState.DesktopState;
  yield* Effect.acquireRelease(
    Ref.update(desktopState.updateQuitGuards, (guards) => [...guards, updateQuitGuard]),
    () =>
      Ref.update(desktopState.updateQuitGuards, (guards) =>
        guards.filter((guard) => guard !== updateQuitGuard),
      ),
  );

  // 1884: the server hears "busy" as soon as Ask Persi starts, and idle again once it ended.
  yield* Effect.acquireRelease(
    Effect.sync(() => liveControlGate.onAgentChange(() => host.publishStatus())),
    (stopAgentWatch) => Effect.sync(stopAgentWatch),
  );

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      readiness.start();
      host.start();
    }),
    () =>
      Effect.promise(async () => {
        readiness.stop();
        sessions.shutdown();
        // Long enough for the last word to reach the viewer, never a reason to hang the quit.
        await Promise.race([sessions.idle(), new Promise((resolve) => setTimeout(resolve, 500))]);
        // The banner stays until a control helper is gone (the quit's `destroyAll` leaves it). A
        // helper's exit is not waited on for ever: SIGKILL goes after a second, a rescue after an
        // abnormal exit gets a few seconds, and the quit goes on after that.
        await Promise.race([
          sessions.controlGone(),
          new Promise((resolve) => setTimeout(resolve, QUIT_CONTROL_WAIT_MS)),
        ]);
        host.stop();
        windows.dispose();
        capture.dispose();
      }),
  );
});
