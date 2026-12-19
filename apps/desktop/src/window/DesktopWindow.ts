import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";

import * as Electron from "electron";

import { type DesktopSnapShotEvent, DEFAULT_CLIENT_SETTINGS } from "@specweave-studio/contracts";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as ElectronMenu from "../electron/ElectronMenu.ts";
import {
  DESKTOP_WINDOW_PROJECT_ARGUMENT,
  DESKTOP_WINDOW_ROLE_ARGUMENT,
  getDesktopProjectWindowUrl,
  getDesktopUrl,
} from "../electron/ElectronProtocol.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ExternalBrowsers from "../preview/ExternalBrowsers.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { isDesktopOffscreenTest } from "../electron/DesktopOffscreen.ts";
import * as WindowPlacement from "./windowPlacement.ts";
import {
  BACKEND_READY_CHANNEL,
  FRAME_ESCAPE_CHANNEL,
  MENU_ACTION_CHANNEL,
  QUIT_SHORTCUT_CHANNEL,
  SNAP_SHOT_EVENT_CHANNEL,
  TRACKPAD_SCROLL_END_CHANNEL,
  WINDOW_FULLSCREEN_STATE_CHANNEL,
} from "../ipc/channels.ts";
import * as PreviewManager from "../preview/Manager.ts";
import { isPlainEscapeDown } from "./frameEscape.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopRendererHistory from "../telemetry/DesktopRendererHistory.ts";
import { makeQuitShortcutHandler } from "./QuitHold.ts";
import { viewerMenuShortcuts } from "../screenShare/screenViewerKeys.logic.ts";

const TITLEBAR_HEIGHT = 40;
// Matches --workspace-topbar-height in apps/web/src/styles/base.css. Native macOS
// buttons are 14 points tall and do not scale with the renderer's zoom.
const MACOS_WORKSPACE_TOPBAR_HEIGHT = 44;
const MACOS_WINDOW_BUTTON_RADIUS = 7;

function syncMacosWindowButtons(
  window: Electron.BrowserWindow,
  zoomFactor: number = window.webContents.getZoomFactor(),
): void {
  if (window.isDestroyed() || window.isFullScreen()) return;
  window.setWindowButtonPosition({
    x: 16,
    y: Math.round((MACOS_WORKSPACE_TOPBAR_HEIGHT * zoomFactor) / 2 - MACOS_WINDOW_BUTTON_RADIUS),
  });
}

const TITLEBAR_COLOR = "#01000000"; // #00000000 does not work correctly on Linux
const TITLEBAR_LIGHT_SYMBOL_COLOR = "#1f2937";
const TITLEBAR_DARK_SYMBOL_COLOR = "#f8fafc";
const MAIN_WINDOW_BOUNDS_PERSIST_DEBOUNCE_MS = 500;
// A project window with no saved position opens offset from the main window
// instead of exactly on top of it.
const PROJECT_WINDOW_CASCADE_OFFSET = 32;
const DEVELOPMENT_LOAD_RETRY_DELAYS_MS = [100, 250, 500, 1_000, 2_000] as const;
// Renderer crash (usually V8 OOM on long sessions) recovery: reload after a
// short delay, at most MAX_ATTEMPTS times per rolling WINDOW so a renderer
// that dies on boot cannot reload-loop forever.
const RENDERER_RECOVERY_RELOAD_DELAY_MS = 500;
const RENDERER_RECOVERY_MAX_ATTEMPTS = 3;
const RENDERER_RECOVERY_WINDOW_MS = 60_000;
const DEVELOPMENT_RETRYABLE_LOAD_ERROR_CODES = new Set([
  -2, // ERR_FAILED
  -7, // ERR_TIMED_OUT
  -9, // ERR_UNEXPECTED (custom protocol handler rejected)
  -102, // ERR_CONNECTION_REFUSED
  -105, // ERR_NAME_NOT_RESOLVED
  -106, // ERR_INTERNET_DISCONNECTED
  -118, // ERR_CONNECTION_TIMED_OUT
]);

type WindowTitleBarOptions = Pick<
  Electron.BrowserWindowConstructorOptions,
  "titleBarOverlay" | "titleBarStyle" | "trafficLightPosition"
>;

type DesktopWindowRuntimeServices =
  | DesktopEnvironment.DesktopEnvironment
  | DesktopAssets.DesktopAssets
  | DesktopAppSettings.DesktopAppSettings
  | DesktopClientSettings.DesktopClientSettings
  | ElectronApp.ElectronApp
  | ElectronMenu.ElectronMenu
  | ElectronShell.ElectronShell
  | ElectronTheme.ElectronTheme
  | ElectronWindow.ElectronWindow
  | DesktopRendererHistory.DesktopRendererHistory
  | PreviewManager.PreviewManager;

export type DesktopWindowError =
  | ElectronWindow.ElectronWindowCreateError
  | PreviewManager.PreviewManagerError;

export type MainWindowZoomDirection = "in" | "out" | "reset";

export interface OpenProjectWindowInput {
  readonly projectKey: string;
  readonly title?: string | undefined;
}

// What differs between the main window and a project window. Everything else
// (security preferences, context menu, quit shortcut, crash recovery) is shared.
interface AppWindowSpec {
  readonly role: "main" | "project";
  // The project a project window was opened for.
  readonly projectKey?: string;
  readonly url: string;
  readonly title: string;
  readonly persisted: {
    readonly bounds: DesktopAppSettings.DesktopWindowBounds | null;
    readonly maximized: boolean;
    readonly fullScreen: boolean;
    readonly display: DesktopAppSettings.DesktopWindowDisplay | null;
  };
  // Where a window with no restorable saved bounds opens; null centers it.
  readonly fallbackBounds: DesktopAppSettings.DesktopWindowBounds | null;
  readonly persistBounds: (
    bounds: DesktopAppSettings.DesktopWindowBounds,
    isMaximized: boolean,
    extras: DesktopAppSettings.DesktopWindowPlacementExtras,
  ) => Effect.Effect<unknown, DesktopAppSettings.DesktopSettingsWriteError>;
}

export class DesktopWindow extends Context.Service<
  DesktopWindow,
  {
    readonly createMain: Effect.Effect<Electron.BrowserWindow, DesktopWindowError>;
    readonly ensureMain: Effect.Effect<Electron.BrowserWindow, DesktopWindowError>;
    readonly revealOrCreateMain: Effect.Effect<Electron.BrowserWindow, DesktopWindowError>;
    readonly activate: Effect.Effect<void, DesktopWindowError>;
    readonly createMainIfBackendReady: Effect.Effect<void, DesktopWindowError>;
    // Opens one project in its own window on the same backend, or brings that
    // project's window forward when it is already open. The window remembers
    // its own position per project and never becomes the main window.
    readonly openProjectWindow: (
      input: OpenProjectWindowInput,
    ) => Effect.Effect<Electron.BrowserWindow, DesktopWindowError>;
    // Show a lightweight "Connecting to WSL" splash window immediately (wsl-only
    // mode), before the WSL backend that acts as the primary is ready. It is
    // dismissed automatically once the real main window reveals.
    readonly showConnectingSplash: Effect.Effect<void>;
    // The same splash while the installed Studio service restarts on an update:
    // the app waits for it instead of starting its own server, and must not sit
    // there with no window. Dismissed the same way.
    readonly showServiceUpdateSplash: Effect.Effect<void>;
    // The same splash while the installed service starts (a large store can take
    // minutes): the app waits for its projects instead of opening an empty home.
    readonly showServiceStartSplash: Effect.Effect<void>;
    // Marks the primary backend as ready so `createMainIfBackendReady` and the
    // macOS "activate without windows" path may open the real main window. The
    // renderer now always loads the local client URL (getDesktopUrl) and connects
    // to the backend through the connection layer, so the reported httpBaseUrl is
    // no longer used to point the window at the backend — it is kept only for the
    // readiness log and to preserve the callback contract the backend pool drives.
    readonly handleBackendReady: (httpBaseUrl: URL) => Effect.Effect<void, DesktopWindowError>;
    // Called when the backend transitions back to "not ready" (clean stop,
    // restart, crash). Clears the latch that lets `activate` auto-create a
    // window so a "macOS dock click" while the backend is down doesn't
    // produce a stranded window pointing at nothing.
    readonly handleBackendNotReady: Effect.Effect<void>;
    readonly flushMainWindowBounds: Effect.Effect<void>;
    readonly prepareCaptureReveal: Effect.Effect<void>;
    readonly dispatchMenuAction: (
      action: string,
      options?: {
        readonly reveal?: boolean;
        /** "main" reaches the main window even when no app window has focus. */
        readonly target?: "main" | "focused-app";
      },
    ) => Effect.Effect<void, DesktopWindowError>;
    /**
     * Push a capture lifecycle event to the renderer. Only `started` reveals the
     * window; the rest must not interrupt the app the user has switched to.
     */
    readonly dispatchSnapShotEvent: (
      event: DesktopSnapShotEvent,
    ) => Effect.Effect<void, DesktopWindowError>;
    readonly snapShotOwner: (id: string) => Effect.Effect<Option.Option<Electron.BrowserWindow>>;
    readonly forgetSnapShotOwner: (id: string) => Effect.Effect<void>;
    // Zooms the main window's own webContents. The Electron `zoomIn`/`zoomOut`
    // menu roles act on whichever webContents has keyboard focus, so with an
    // embedded preview WebContentsView (or DevTools) focused they zoom the
    // guest page instead of the app UI. The menu routes here to always target
    // the main window.
    readonly zoomMain: (
      direction: MainWindowZoomDirection,
    ) => Effect.Effect<{ readonly zoomLevel: number; readonly zoomPercent: number } | null>;
    readonly syncAppearance: Effect.Effect<void>;
  }
>()("@specweave-studio/desktop/window/DesktopWindow") {}

const { logInfo: logWindowInfo, logWarning: logWindowWarning } =
  makeComponentLogger("desktop-window");

function getIconOption(
  iconPaths: DesktopAssets.DesktopIconPaths,
  platform: NodeJS.Platform,
): { icon: string } | Record<string, never> {
  if (platform === "darwin") return {}; // macOS uses .icns from app bundle
  const ext = platform === "win32" ? "ico" : "png";
  return Option.match(iconPaths[ext], {
    onNone: () => ({}),
    onSome: (icon) => ({ icon }),
  });
}

function getInitialWindowBackgroundColor(shouldUseDarkColors: boolean): string {
  return shouldUseDarkColors ? "#0a0a0a" : "#ffffff";
}

type DisplayBounds = Pick<Electron.Rectangle, "x" | "y" | "width" | "height">;

const windowFitsWithinDisplay = WindowPlacement.windowFitsWithinDisplay;

// When the monitor a window is saved on goes away (unplugged, or asleep while
// the Mac wakes), macOS moves the window to another display, sometimes in
// several steps. Moves until this long after the last one are the system's.
const DISPLAY_REMOVED_SETTLE_MS = 3000;

// macOS can drop a full-screen request made while a freshly launched app is
// still activating, which is how an update relaunch starts it (`open` from
// the swap script). The request is made again after each of these delays
// until the window is full screen, the user leaves full screen, or they run out.
export const FULL_SCREEN_RESTORE_RETRY_DELAYS_MS: readonly number[] = [300, 1000, 2500, 5000];

function windowBoundsEqual(
  left: DesktopAppSettings.DesktopWindowBounds,
  right: DesktopAppSettings.DesktopWindowBounds,
): boolean {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  );
}

const CONNECTING_TO_WSL_LABEL = "Connecting to WSL…";
const WAITING_FOR_SERVICE_UPDATE_LABEL = "Waiting for the Persi service update…";
const WAITING_FOR_SERVICE_START_LABEL = "Waiting for the Persi service to start…";

// A self-contained splash, shown immediately in wsl-only mode while the WSL
// backend (which serves the renderer) cold-boots, or while the installed
// service restarts on an update. Inlined as a data URL so it needs no bundled
// asset and no backend — pure CSS, no JS. Labels are fixed strings, never input.
function buildConnectingSplashDataUrl(shouldUseDarkColors: boolean, label: string): string {
  const background = getInitialWindowBackgroundColor(shouldUseDarkColors);
  const labelColor = shouldUseDarkColors ? "#9ca3af" : "#6b7280";
  const accent = shouldUseDarkColors ? "#f8fafc" : "#1f2937";
  const track = shouldUseDarkColors ? "rgba(248,250,252,0.18)" : "rgba(31,41,55,0.18)";
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>html,body{margin:0;height:100%}body{background:${background};color:${labelColor};font-family:system-ui,-apple-system,'Segoe UI',sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;-webkit-user-select:none;user-select:none;-webkit-app-region:drag}.spinner{width:26px;height:26px;border:3px solid ${track};border-top-color:${accent};border-radius:50%;animation:spin .8s linear infinite}.label{font-size:13px}@keyframes spin{to{transform:rotate(360deg)}}</style></head><body><div class="spinner"></div><div class="label">${label}</div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

// A project window with no usable saved position is placed down and right of
// the main window, one step further for each project window already open, so
// every window stays visible and can be dragged to another screen. When that
// spot is off every display it is centered instead.
export function resolveProjectWindowFallbackBounds(
  mainBounds: DesktopAppSettings.DesktopWindowBounds | null,
  displays: readonly DisplayBounds[],
  step = 1,
): DesktopAppSettings.DesktopWindowBounds | null {
  if (mainBounds === null) return null;
  const offset = PROJECT_WINDOW_CASCADE_OFFSET * Math.max(1, step);
  const cascaded = {
    x: mainBounds.x + offset,
    y: mainBounds.y + offset,
    width: DesktopAppSettings.DEFAULT_MAIN_WINDOW_SIZE.width,
    height: DesktopAppSettings.DEFAULT_MAIN_WINDOW_SIZE.height,
  };
  return displays.some((display) => windowFitsWithinDisplay(cascaded, display)) ? cascaded : null;
}

// Whether a project window still shows the project it was opened for. Keys can
// extend one another ("repo" and "repo::packages/web"), so the project URL
// must be followed by the end of the URL or a route separator, never by more
// of a longer key.
export function isProjectWindowOnUrl(currentUrl: string, projectUrl: string): boolean {
  if (!currentUrl.startsWith(projectUrl)) return false;
  const rest = currentUrl.slice(projectUrl.length);
  return rest === "" || /^[/?#]/.test(rest);
}

export function resolveProjectWindowTitle(
  appName: string,
  projectTitle: string | undefined,
): string {
  const trimmed = projectTitle?.trim() ?? "";
  return trimmed === "" ? appName : `${trimmed} - ${appName}`;
}

export function isSameOriginRendererNavigation(input: {
  readonly applicationUrl: string;
  readonly navigationUrl: string;
}): boolean {
  // Not `.origin`: it is the string "null" for custom, file:, data: and
  // javascript: URLs, so comparing it would let all of them through.
  try {
    const application = new URL(input.applicationUrl);
    const navigation = new URL(input.navigationUrl);
    return (
      application.host !== "" &&
      application.protocol === navigation.protocol &&
      application.host === navigation.host
    );
  } catch {
    return false;
  }
}

/**
 * "killed" is what Electron reports when the kernel's OOM killer took the
 * renderer: the machine ran out of memory, and the window is as dead as after a
 * crash. A normal quit destroys windows first, so the isDestroyed check covers it;
 * an external group SIGTERM can reload once against a stopping backend, harmlessly.
 */
export function isRecoverableRendererExit(reason: Electron.RenderProcessGoneDetails["reason"]) {
  return (
    reason === "crashed" || reason === "oom" || reason === "abnormal-exit" || reason === "killed"
  );
}

export function isRetryableDevelopmentRendererLoadFailure(input: {
  readonly applicationUrl: string;
  readonly errorCode: number;
  readonly isMainFrame: boolean;
  readonly validatedUrl: string;
}): boolean {
  return (
    input.isMainFrame &&
    DEVELOPMENT_RETRYABLE_LOAD_ERROR_CODES.has(input.errorCode) &&
    isSameOriginRendererNavigation({
      applicationUrl: input.applicationUrl,
      navigationUrl: input.validatedUrl,
    })
  );
}

export function concealPendingQuitWindow(
  window: Pick<
    Electron.BrowserWindow,
    "isDestroyed" | "isFullScreen" | "setFullScreen" | "setOpacity"
  >,
): void {
  if (window.isDestroyed()) return;
  if (window.isFullScreen()) {
    window.setFullScreen(false);
  }
  // Electron implements window opacity on macOS and Windows. Linux keeps the
  // release-gated quit behavior but cannot make the pending window disappear.
  window.setOpacity(0);
}

function getWindowTitleBarOptions(
  shouldUseDarkColors: boolean,
  platform: NodeJS.Platform,
): WindowTitleBarOptions {
  if (platform === "darwin") {
    return {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: {
        x: 16,
        y: MACOS_WORKSPACE_TOPBAR_HEIGHT / 2 - MACOS_WINDOW_BUTTON_RADIUS,
      },
    };
  }

  return {
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: TITLEBAR_COLOR,
      height: TITLEBAR_HEIGHT,
      symbolColor: shouldUseDarkColors ? TITLEBAR_DARK_SYMBOL_COLOR : TITLEBAR_LIGHT_SYMBOL_COLOR,
    },
  };
}

function syncWindowAppearance(
  window: Electron.BrowserWindow,
  shouldUseDarkColors: boolean,
  platform: NodeJS.Platform,
): Effect.Effect<void> {
  return Effect.sync(() => {
    if (window.isDestroyed()) {
      return;
    }

    window.setBackgroundColor(getInitialWindowBackgroundColor(shouldUseDarkColors));
    const { titleBarOverlay } = getWindowTitleBarOptions(shouldUseDarkColors, platform);
    if (typeof titleBarOverlay === "object") {
      window.setTitleBarOverlay(titleBarOverlay);
    }
  });
}

type RevealSubscription = (listener: () => void) => void;

function bindFirstRevealTrigger(
  subscribers: readonly RevealSubscription[],
  reveal: () => void,
): void {
  let revealed = false;
  const fire = () => {
    if (revealed) return;
    revealed = true;
    reveal();
  };
  for (const subscribe of subscribers) {
    subscribe(fire);
  }
}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const assets = yield* DesktopAssets.DesktopAssets;
  const electronMenu = yield* ElectronMenu.ElectronMenu;
  const electronShell = yield* ElectronShell.ElectronShell;
  const electronTheme = yield* ElectronTheme.ElectronTheme;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const previewManager = yield* PreviewManager.PreviewManager;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const electronApp = yield* ElectronApp.ElectronApp;
  const rendererHistory = yield* DesktopRendererHistory.DesktopRendererHistory;
  // Optional so window tests need not provide it; the app always does.
  const externalBrowsers = yield* Effect.serviceOption(ExternalBrowsers.ExternalBrowsers);
  // Links leaving the app follow "Open links in": a chosen browser profile, or
  // the OS default browser.
  const openLinkExternally = (url: string) =>
    Option.isSome(externalBrowsers)
      ? externalBrowsers.value.openLink(url)
      : electronShell.openExternal(url);
  // Window-side latch for the primary backend's readiness. Set by
  // handleBackendReady (driven by the pool's onReady callback), cleared
  // by handleBackendNotReady (driven by onShutdown). Only consumed by
  // createMainIfBackendReady, which gates the post-readiness window
  // open in development and the macOS "activate without windows" path.
  const backendReadyRef = yield* Ref.make(false);
  // The transient "Connecting to WSL" splash window, tracked separately so it
  // is never mistaken for the real main window.
  const splashWindowRef = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
  const context = yield* Effect.context<DesktopWindowRuntimeServices>();
  const runFork = Effect.runForkWith(context);
  const runPromise = Effect.runPromiseWith(context);
  // Set by every quit (Quit, an update install, a relaunch, a signal) before
  // it flushes window placement, and cleared again by an install that failed.
  const desktopState = yield* Effect.serviceOption(DesktopState.DesktopState);
  const quitBegun = () =>
    Option.isSome(desktopState) && Effect.runSync(Ref.get(desktopState.value.quitting));
  // One pending-bounds flush per open app window, so quitting saves the
  // position of the main window and of every project window.
  const windowBoundsFlushers = new Map<number, Effect.Effect<void>>();
  const windowTitleSetters = new Map<number, (title: string) => void>();
  const projectWindows = new Map<string, Electron.BrowserWindow>();
  // Windows that have shown themselves after their first page was ready.
  const revealedWindows = new WeakSet<Electron.BrowserWindow>();
  const openProjectWindowLock = yield* Semaphore.make(1);

  const dismissConnectingSplash = Effect.gen(function* () {
    const splash = yield* Ref.getAndSet(splashWindowRef, Option.none());
    if (Option.isSome(splash) && !splash.value.isDestroyed()) {
      splash.value.close();
    }
  });

  // currentMainOrFirst / focusedMainOrFirst fall back to "any first window",
  // which during WSL-only boot is the connecting splash. The splash is never
  // registered via setMain, so it must be treated as "no real main window" --
  // otherwise ensureMain/activate/dispatchMenuAction latch onto it and never
  // open (or retry) the real main. That is the failure the pool's swallowed
  // post-readiness window-open error would otherwise strand the user in:
  // splash up, backend ready, no main, and activation only re-reveals splash.
  const withoutSplash = (window: Option.Option<Electron.BrowserWindow>) =>
    Ref.get(splashWindowRef).pipe(
      Effect.map((splash) =>
        Option.isSome(splash) && Option.isSome(window) && window.value === splash.value
          ? Option.none<Electron.BrowserWindow>()
          : window,
      ),
    );

  const currentMainWindow = electronWindow.currentMainOrFirst.pipe(Effect.flatMap(withoutSplash));
  const focusedMainWindow = electronWindow.focusedMainOrFirst.pipe(Effect.flatMap(withoutSplash));

  const readOzoneSwitch = (name: string): string => {
    try {
      return Electron.app?.commandLine?.getSwitchValue(name) ?? "";
    } catch {
      return "";
    }
  };
  const windowPositionReported = WindowPlacement.windowPositionIsReported({
    platform: environment.platform,
    env: process.env,
    ozonePlatform:
      readOzoneSwitch("ozone-platform") ||
      readOzoneSwitch("ozone-platform-hint") ||
      (process.env.ELECTRON_OZONE_PLATFORM_HINT ?? ""),
  });
  const readConnectedDisplaysSync = (): readonly WindowPlacement.ConnectedDisplay[] =>
    Electron.screen.getAllDisplays().map(WindowPlacement.toConnectedDisplay);
  const readConnectedDisplays = Effect.gen(function* () {
    const displaysResult = yield* Effect.sync(() => {
      try {
        return { _tag: "Success" as const, displays: readConnectedDisplaysSync() };
      } catch (cause) {
        return { _tag: "Failure" as const, cause };
      }
    });
    return displaysResult._tag === "Success"
      ? displaysResult.displays
      : yield* logWindowWarning("failed to read connected displays; using defaults", {
          cause: displaysResult.cause,
        }).pipe(Effect.as<readonly WindowPlacement.ConnectedDisplay[]>([]));
  });
  const readDisplayBounds = readConnectedDisplays.pipe(
    Effect.map((displays) => displays.map((display) => display.bounds)),
  );

  let lastFocusedCaptureWindow: Electron.BrowserWindow | undefined;

  const createWindow = Effect.fn("desktop.window.createWindow")(function* (
    spec: AppWindowSpec,
  ): Effect.fn.Return<Electron.BrowserWindow, DesktopWindowError> {
    yield* previewManager.getBrowserSession();
    const applicationUrl = getDesktopUrl(environment.isDevelopment);
    const windowLabel = `${spec.role} window`;
    const iconPaths = yield* assets.iconPaths;
    const iconOption = getIconOption(iconPaths, environment.platform);
    const shouldUseDarkColors = yield* electronTheme.shouldUseDarkColors;
    const persistedBounds = spec.persisted.bounds;
    // A monitor saved where positions cannot be read (Wayland) is a guess.
    const persisted = windowPositionReported
      ? spec.persisted
      : { ...spec.persisted, display: null };
    const connectedDisplays = yield* readConnectedDisplays;
    const placement = WindowPlacement.resolveWindowPlacement(persisted, connectedDisplays);
    const restoredPersistedBounds = persistedBounds !== null && placement.kind === "saved";
    if (persistedBounds !== null && placement.kind !== "saved") {
      // The numbers say why: a monitor that is missing, moved or smaller.
      const details = {
        saved: persistedBounds,
        savedDisplayId: persisted.display?.id ?? null,
        savedDisplayMissing: placement.savedDisplayMissing,
        displays: connectedDisplays.map((display) => ({ id: display.id, ...display.bounds })),
      };
      yield* placement.kind === "default"
        ? logWindowWarning(
            `saved ${windowLabel} bounds could not be restored; using defaults`,
            details,
          )
        : logWindowInfo(`saved ${windowLabel} bounds adjusted to a connected display`, {
            ...details,
            adjusted: placement.bounds,
          });
    }
    const initialBounds =
      placement.kind === "default"
        ? (spec.fallbackBounds ?? DesktopAppSettings.DEFAULT_MAIN_WINDOW_SIZE)
        : placement.bounds;
    // Full screen is put back only on the monitor it was on, or wherever the
    // window lands when no monitor was recorded.
    const restoreFullScreen =
      persisted.fullScreen && placement.kind !== "default" && !placement.savedDisplayMissing;
    const restoreMode = WindowPlacement.resolveRestoreMode(persisted, restoreFullScreen);
    const window = yield* electronWindow.create({
      ...initialBounds,
      minWidth: 840,
      minHeight: 620,
      show: false,
      autoHideMenuBar: true,
      ...(environment.platform === "darwin" ? { disableAutoHideCursor: true } : {}),
      backgroundColor: getInitialWindowBackgroundColor(shouldUseDarkColors),
      ...iconOption,
      title: spec.title,
      ...getWindowTitleBarOptions(shouldUseDarkColors, environment.platform),
      webPreferences: {
        preload: environment.preloadPath,
        // The window boots hidden (show: false until ready-to-show), and
        // Chromium throttles hidden renderers: timers coalesce and rAF stops,
        // which stalls first paint. Boot unthrottled; the first-reveal trigger
        // re-enables throttling so a hidden or minimized window goes back to
        // being cheap after it has been shown once.
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: true,
        additionalArguments: [
          `${DESKTOP_WINDOW_ROLE_ARGUMENT}${spec.role}`,
          ...(spec.projectKey === undefined
            ? []
            : [`${DESKTOP_WINDOW_PROJECT_ARGUMENT}${encodeURIComponent(spec.projectKey)}`]),
        ],
      },
    });

    yield* rendererHistory.register(window.webContents, { surface: spec.role });
    if (environment.platform === "darwin") {
      window.setAutoHideCursor(false);
    }
    let boundsPersistFiber: Fiber.Fiber<void, never> | undefined;
    let pendingBoundsPersistFiber: Fiber.Fiber<void, never> | undefined;
    let boundsPersistenceEnabled = persistedBounds === null || restoredPersistedBounds;
    const readPersistableBounds = (): DesktopAppSettings.DesktopWindowBounds | null => {
      if (window.isDestroyed()) {
        return null;
      }
      const bounds =
        window.isFullScreen() || window.isMaximized() || window.isMinimized()
          ? window.getNormalBounds()
          : window.getBounds();
      return DesktopAppSettings.normalizeMainWindowBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      });
    };
    // Whether the first reveal puts the window into full screen. A saved
    // monitor that appears before the reveal sets it too.
    let fullScreenOnReveal = restoreFullScreen;
    let maximizeOnReveal = restoreMode.maximized;
    let restoringInitialFullScreen = restoreFullScreen;
    // The monitor a full-screen window is on. Its normal bounds can sit on
    // another monitor, so it is read when full screen starts.
    let fullScreenDisplay: DesktopAppSettings.DesktopWindowDisplay | null = null;
    // Set once a quit hides the window, so leaving full screen on the way out
    // is not saved as the user's choice.
    let placementFrozen = false;
    // Asks for the restored full screen again while macOS has not applied it.
    let fullScreenRestoreFiber: Fiber.Fiber<void, never> | undefined;
    // A restore still under way counts as full screen, so a resize while the
    // window opens does not save it as windowed.
    const isEffectivelyFullScreen = () =>
      window.isFullScreen() || fullScreenRestoreFiber !== undefined;
    // Maximized or not outside full screen. Electron reads a full-screen window
    // as not maximized, so this is what is saved while it is full screen.
    let windowedMaximized = restoreMode.maximized;
    let windowBeforeFullScreenTransitionMaximized = windowedMaximized;
    let fullScreenTransitionMaximizedPending = false;
    let fullScreenTransitionMaximizedFiber: Fiber.Fiber<void, never> | undefined;
    const stopFullScreenTransitionMaximized = () => {
      fullScreenTransitionMaximizedPending = false;
      if (fullScreenTransitionMaximizedFiber === undefined) return;
      const fiber = fullScreenTransitionMaximizedFiber;
      fullScreenTransitionMaximizedFiber = undefined;
      runFork(Fiber.interrupt(fiber));
    };
    const deferMaximizeUpdateForFullScreenTransition = () => {
      if (
        isEffectivelyFullScreen() ||
        !windowedMaximized ||
        window.isMaximized() ||
        fullScreenTransitionMaximizedPending
      )
        return;
      windowBeforeFullScreenTransitionMaximized = windowedMaximized;
      fullScreenTransitionMaximizedPending = true;
      fullScreenTransitionMaximizedFiber = runFork(
        Effect.sleep(1500).pipe(
          Effect.andThen(
            Effect.sync(() => {
              fullScreenTransitionMaximizedFiber = undefined;
              fullScreenTransitionMaximizedPending = false;
              if (window.isDestroyed()) return;
              if (!isEffectivelyFullScreen()) {
                windowedMaximized = window.isMaximized();
                scheduleBoundsPersist();
              }
            }),
          ),
        ),
      );
    };
    const readMaximized = () => {
      if (placementFrozen || quitBegun()) return windowedMaximized;
      if (!isEffectivelyFullScreen()) {
        const nativeMaximized = window.isMaximized();
        if (!nativeMaximized && fullScreenTransitionMaximizedPending) {
          return windowedMaximized;
        }
        windowedMaximized = nativeMaximized;
      }
      return windowedMaximized;
    };
    const readPlacementExtras = (
      bounds: DesktopAppSettings.DesktopWindowBounds,
    ): DesktopAppSettings.DesktopWindowPlacementExtras => {
      const fullScreen = isEffectivelyFullScreen();
      let display: DesktopAppSettings.DesktopWindowDisplay | null = null;
      // Wayland does not tell a client where its window is, so the monitor
      // cannot be known; the compositor picks it.
      if (!windowPositionReported) return { fullScreen, display };
      try {
        // In full screen the frame is the monitor itself, so a full-screen
        // Space moved to another display in Mission Control is followed.
        const frame = fullScreen ? window.getBounds() : bounds;
        display =
          WindowPlacement.toSavedDisplay(
            WindowPlacement.displayForBounds(frame, readConnectedDisplaysSync()),
          ) ?? (fullScreen ? fullScreenDisplay : null);
      } catch {
        display = null;
      }
      return { fullScreen, display };
    };
    // While saving is off, the placement the window was put in; a change from
    // it is the user's and turns saving back on. Moving a full-screen window
    // to another monitor changes only the monitor, so that is compared too.
    let fallbackWindowBounds = boundsPersistenceEnabled ? null : readPersistableBounds();
    let fallbackWindowMaximized = restoreMode.maximized;
    // Full screen as restored; leaving or entering it is the user's change.
    let fallbackWindowFullScreen = restoreFullScreen;
    let fallbackWindowDisplayId =
      fallbackWindowBounds === null
        ? null
        : (readPlacementExtras(fallbackWindowBounds).display?.id ?? null);
    let applyingFallbackMaximize =
      !revealedWindows.has(window) &&
      placement.savedDisplayMissing &&
      restoreMode.maximized &&
      !boundsPersistenceEnabled;
    let fallbackMaximizeSettleFiber: Fiber.Fiber<void, never> | undefined;
    const stopFallbackMaximizeSettle = () => {
      if (fallbackMaximizeSettleFiber === undefined) return;
      const fiber = fallbackMaximizeSettleFiber;
      fallbackMaximizeSettleFiber = undefined;
      runFork(Fiber.interrupt(fiber));
    };
    const settleFallbackMaximize = () => {
      if (!applyingFallbackMaximize || window.isDestroyed()) return;
      const bounds = readPersistableBounds();
      if (bounds !== null) {
        fallbackWindowBounds = bounds;
        fallbackWindowMaximized = readMaximized();
        fallbackWindowFullScreen = isEffectivelyFullScreen();
        fallbackWindowDisplayId = readPlacementExtras(bounds).display?.id ?? null;
      }
      applyingFallbackMaximize = false;
      stopFallbackMaximizeSettle();
    };
    const startFallbackMaximizeSettle = () => {
      if (!applyingFallbackMaximize || fallbackMaximizeSettleFiber !== undefined) return;
      fallbackMaximizeSettleFiber = runFork(
        Effect.sleep(1500).pipe(
          Effect.andThen(
            Effect.sync(() => {
              fallbackMaximizeSettleFiber = undefined;
              settleFallbackMaximize();
            }),
          ),
        ),
      );
    };
    // The monitor last saved for this window.
    let savedDisplay = persisted.display;
    // Running while macOS moves the window off a monitor that just went away.
    let displayRemovedSettleFiber: Fiber.Fiber<void, never> | undefined;
    // A missing saved monitor the user has since worked without: their changes
    // are saved. One missing at launch already waits for the user's change.
    let acceptedMissingDisplayId: number | null = placement.savedDisplayMissing
      ? (persisted.display?.id ?? null)
      : null;
    const savedDisplayIsGone = (): boolean => {
      if (savedDisplay === null || savedDisplay.id === acceptedMissingDisplayId) return false;
      try {
        const saved = savedDisplay;
        return !readConnectedDisplaysSync().some(
          (display) =>
            display.id === saved.id &&
            display.bounds.width === saved.bounds.width &&
            display.bounds.height === saved.bounds.height,
        );
      } catch {
        return false;
      }
    };
    const stopDisplayRemovedSettle = () => {
      if (displayRemovedSettleFiber === undefined) return;
      const fiber = displayRemovedSettleFiber;
      displayRemovedSettleFiber = undefined;
      runFork(Fiber.interrupt(fiber));
    };
    // Pause saving until macOS has finished moving the window, then take where
    // it was put as the placement a later user change is measured against.
    const settleAfterDisplayRemoved = () => {
      if (boundsPersistFiber !== undefined) {
        const fiber = boundsPersistFiber;
        boundsPersistFiber = undefined;
        runFork(Fiber.interrupt(fiber));
      }
      boundsPersistenceEnabled = false;
      stopDisplayRemovedSettle();
      const lostDisplayId = savedDisplay?.id ?? null;
      displayRemovedSettleFiber = runFork(
        Effect.sleep(DISPLAY_REMOVED_SETTLE_MS).pipe(
          Effect.andThen(
            Effect.sync(() => {
              displayRemovedSettleFiber = undefined;
              acceptedMissingDisplayId = lostDisplayId;
              const bounds = readPersistableBounds();
              if (bounds === null) return;
              fallbackWindowBounds = bounds;
              fallbackWindowMaximized = readMaximized();
              fallbackWindowFullScreen = isEffectivelyFullScreen();
              fallbackWindowDisplayId = readPlacementExtras(bounds).display?.id ?? null;
            }),
          ),
        ),
      );
    };
    const persistCurrentBounds = (): Fiber.Fiber<void, never> | undefined => {
      if (!boundsPersistenceEnabled || placementFrozen) {
        return pendingBoundsPersistFiber;
      }
      const bounds = readPersistableBounds();
      if (bounds === null) {
        return pendingBoundsPersistFiber;
      }
      // The saved monitor vanished before its display-removed event arrived:
      // this placement is where macOS parked the window, not the user's.
      if (savedDisplayIsGone()) {
        settleAfterDisplayRemoved();
        return pendingBoundsPersistFiber;
      }
      const extras = readPlacementExtras(bounds);
      savedDisplay = extras.display;
      acceptedMissingDisplayId = null;
      pendingBoundsPersistFiber = runFork(
        spec.persistBounds(bounds, readMaximized(), extras).pipe(
          Effect.asVoid,
          Effect.catch((error) =>
            logWindowWarning(`failed to persist ${windowLabel} bounds`, {
              message: error.message,
            }),
          ),
        ),
      );
      return pendingBoundsPersistFiber;
    };
    const scheduleBoundsPersist = () => {
      // Once a quit has begun, its own flush saved the placement; windows
      // leaving full screen or closing on the way out are not the user's.
      if (placementFrozen || quitBegun()) {
        return;
      }
      // Read at the change itself: full screen may have begun by the save.
      readMaximized();
      if (displayRemovedSettleFiber !== undefined) {
        settleAfterDisplayRemoved();
        return;
      }
      if (applyingFallbackMaximize) return;
      if (!boundsPersistenceEnabled) {
        const currentBounds = readPersistableBounds();
        if (
          currentBounds === null ||
          (fallbackWindowBounds !== null &&
            windowBoundsEqual(currentBounds, fallbackWindowBounds) &&
            readMaximized() === fallbackWindowMaximized &&
            isEffectivelyFullScreen() === fallbackWindowFullScreen &&
            (readPlacementExtras(currentBounds).display?.id ?? null) === fallbackWindowDisplayId)
        ) {
          return;
        }
      }
      boundsPersistenceEnabled = true;
      if (boundsPersistFiber !== undefined) {
        const fiber = boundsPersistFiber;
        boundsPersistFiber = undefined;
        runFork(Fiber.interrupt(fiber));
      }
      boundsPersistFiber = runFork(
        Effect.sleep(MAIN_WINDOW_BOUNDS_PERSIST_DEBOUNCE_MS).pipe(
          Effect.andThen(
            Effect.sync(() => {
              boundsPersistFiber = undefined;
              void persistCurrentBounds();
            }),
          ),
        ),
      );
    };
    const clearBoundsPersist = () => {
      if (boundsPersistFiber === undefined) {
        return;
      }
      const fiber = boundsPersistFiber;
      boundsPersistFiber = undefined;
      runFork(Fiber.interrupt(fiber));
    };
    const flushBoundsPersist = Effect.sync(() => {
      clearBoundsPersist();
      if (fullScreenTransitionMaximizedPending && !isEffectivelyFullScreen()) {
        windowedMaximized = window.isMaximized();
        stopFullScreenTransitionMaximized();
      }
      return persistCurrentBounds();
    }).pipe(
      Effect.flatMap((fiber) =>
        fiber === undefined ? Effect.void : Fiber.join(fiber).pipe(Effect.asVoid),
      ),
    );
    const stopFullScreenRestore = () => {
      if (fullScreenRestoreFiber === undefined) return;
      const fiber = fullScreenRestoreFiber;
      fullScreenRestoreFiber = undefined;
      runFork(Fiber.interrupt(fiber));
    };
    // Puts the window back into its saved full screen and keeps asking until
    // it is (see FULL_SCREEN_RESTORE_RETRY_DELAYS_MS).
    const requestSavedFullScreen = () => {
      stopFullScreenRestore();
      if (window.isDestroyed() || placementFrozen || window.isFullScreen()) return;
      window.setFullScreen(true);
      let finished = false;
      const fiber = runFork(
        Effect.gen(function* () {
          let attempt = 0;
          for (const delayMs of FULL_SCREEN_RESTORE_RETRY_DELAYS_MS) {
            yield* Effect.sleep(delayMs);
            if (window.isDestroyed() || placementFrozen || window.isFullScreen()) break;
            attempt += 1;
            yield* logWindowInfo(`${windowLabel} full screen not applied yet; asking again`, {
              attempt,
              afterMs: delayMs,
            });
            window.setFullScreen(true);
          }
          finished = true;
          fullScreenRestoreFiber = undefined;
          restoringInitialFullScreen = false;
          if (!window.isDestroyed() && !placementFrozen && !window.isFullScreen()) {
            yield* logWindowWarning(`${windowLabel} could not be put back into full screen`);
          }
        }),
      );
      if (!finished) fullScreenRestoreFiber = fiber;
    };
    const windowId = window.id;
    windowBoundsFlushers.set(windowId, flushBoundsPersist);
    let title = spec.title;
    windowTitleSetters.set(windowId, (nextTitle) => {
      title = nextTitle;
      if (!window.isDestroyed()) window.setTitle(nextTitle);
    });

    // The preview browser has one main host window; a project window is an
    // additional host so previews opened inside it are managed the same way.
    if (spec.role === "main") {
      yield* previewManager.setMainWindow(window);
    } else {
      yield* previewManager.addHostWindow(window);
    }
    window.webContents.on("will-attach-webview", (event, webPreferences, params) => {
      if (
        typeof params.partition !== "string" ||
        !previewManager.isBrowserPartition(params.partition)
      ) {
        event.preventDefault();
        return;
      }
      webPreferences.sandbox = true;
      webPreferences.nodeIntegration = false;
      webPreferences.nodeIntegrationInSubFrames = false;
      webPreferences.contextIsolation = true;
    });

    const contextMenuContents = new WeakSet<Electron.WebContents>();
    const installContextMenu = (
      ownerWindow: Electron.BrowserWindow,
      contents: Electron.WebContents,
    ): void => {
      if (contextMenuContents.has(contents)) return;
      contextMenuContents.add(contents);
      contents.on("context-menu", (event, params) => {
        event.preventDefault();
        if (contents.isDestroyed() || ownerWindow.isDestroyed()) return;
        // Native editing roles act on the focused contents, which may still be
        // the host renderer when the user right-clicks inside a browser guest.
        contents.focus();

        const menuTemplate: Electron.MenuItemConstructorOptions[] = [];

        if (params.misspelledWord) {
          for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
            menuTemplate.push({
              label: suggestion,
              click: () => {
                if (!contents.isDestroyed()) contents.replaceMisspelling(suggestion);
              },
            });
          }
          if (params.dictionarySuggestions.length === 0) {
            menuTemplate.push({ label: "No suggestions", enabled: false });
          }
          menuTemplate.push({ type: "separator" });
        }

        if (Option.isSome(ElectronShell.parseSafeExternalUrl(params.linkURL))) {
          menuTemplate.push(
            {
              label: "Copy Link",
              click: () => {
                void runPromise(electronShell.copyText(params.linkURL));
              },
            },
            { type: "separator" },
          );
        }

        if (params.mediaType === "image") {
          menuTemplate.push({
            label: "Copy Image",
            click: () => {
              if (!contents.isDestroyed()) contents.copyImageAt(params.x, params.y);
            },
          });
          menuTemplate.push({ type: "separator" });
        }

        menuTemplate.push(
          { role: "cut", enabled: params.editFlags.canCut },
          { role: "copy", enabled: params.editFlags.canCopy },
          { role: "paste", enabled: params.editFlags.canPaste },
          { role: "selectAll", enabled: params.editFlags.canSelectAll },
        );

        void runPromise(
          electronMenu.popupTemplate({
            window: ownerWindow,
            template: menuTemplate,
            ...(params.frame ? { frame: params.frame } : {}),
          }),
        );
      });
      contents.on("did-create-window", (popup) => {
        installContextMenu(popup, popup.webContents);
      });
    };
    installContextMenu(window, window.webContents);
    window.webContents.on("did-attach-webview", (_event, contents) => {
      installContextMenu(window, contents);
      void runPromise(previewManager.prepareWebview(contents));
    });

    window.webContents.setWindowOpenHandler(({ url }) => {
      if (Option.isSome(ElectronShell.parseWebExternalUrl(url))) {
        void runPromise(openLinkExternally(url));
      }
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (
        isSameOriginRendererNavigation({
          applicationUrl,
          navigationUrl: url,
        })
      ) {
        return;
      }

      event.preventDefault();
      if (Option.isSome(ElectronShell.parseSafeExternalUrl(url))) {
        void runPromise(openLinkExternally(url));
      }
    });

    // Electron's windowMenu close role owns CmdOrCtrl+W. Holding the
    // close-terminal shortcut can outlive the terminal that handled its first
    // press, so reject repeats before they reach the native window accelerator.
    // Deliberate presses still flow through the renderer or native menu.
    // Intercept the quit accelerator before the native menu sees it and apply
    // the configured direct, hold, or double-press behavior.
    const quitShortcutHandler = makeQuitShortcutHandler({
      platform: environment.platform,
      getMode: () =>
        runPromise(
          Effect.map(
            clientSettings.get,
            Option.match({
              onNone: () => DEFAULT_CLIENT_SETTINGS.confirmQuit,
              onSome: (settings) => settings.confirmQuit,
            }),
          ),
        ),
      notify: (hint) => {
        if (!window.isDestroyed()) {
          window.webContents.send(QUIT_SHORTCUT_CHANNEL, hint);
        }
      },
      // Keep the transparent window focused until the physical shortcut is
      // released so its remaining repeats cannot reach the next app.
      concealWindow: () => {
        // Save full screen and the monitor before concealing leaves full screen.
        clearBoundsPersist();
        if (fullScreenTransitionMaximizedPending && !isEffectivelyFullScreen()) {
          windowedMaximized = window.isMaximized();
          stopFullScreenTransitionMaximized();
        }
        void persistCurrentBounds();
        placementFrozen = true;
        stopFullScreenRestore();
        concealPendingQuitWindow(window);
      },
      quit: () => {
        void runPromise(electronApp.quit);
      },
    });
    window.webContents.on("before-input-event", (event, input) => {
      // 1519: a screen viewer in this window has the keys: Cmd+Q and Cmd+W are the other
      // machine's, so nothing here quits or closes (the menu shortcuts stand aside too).
      if (viewerMenuShortcuts.keysAway(window.webContents.id)) return;
      quitShortcutHandler(event, input);
      // A viewer's PDF keeps Escape from the page; the page closes the viewer if focus is there.
      if (isPlainEscapeDown(input)) window.webContents.send(FRAME_ESCAPE_CHANNEL);
      if (input.type !== "keyDown" || !input.isAutoRepeat) return;
      const modifier = environment.platform === "darwin" ? input.meta : input.control;
      if (modifier && !input.alt && !input.shift && input.key.toLowerCase() === "w") {
        event.preventDefault();
      }
    });
    window.webContents.on("input-event", (_event, input) => {
      if (input.type === "gestureScrollEnd") window.webContents.send(TRACKPAD_SCROLL_END_CHANNEL);
    });

    window.on("focus", () => {
      lastFocusedCaptureWindow = window;
    });
    window.on("page-title-updated", (event) => {
      event.preventDefault();
      window.setTitle(title);
    });
    window.on("resize", () => {
      deferMaximizeUpdateForFullScreenTransition();
      scheduleBoundsPersist();
    });
    window.on("move", scheduleBoundsPersist);
    window.on("maximize", () => {
      settleFallbackMaximize();
      scheduleBoundsPersist();
    });
    window.on("unmaximize", () => {
      deferMaximizeUpdateForFullScreenTransition();
      scheduleBoundsPersist();
    });
    window.on("close", () => {
      if (fullScreenTransitionMaximizedPending && !isEffectivelyFullScreen()) {
        windowedMaximized = window.isMaximized();
      }
      stopFullScreenTransitionMaximized();
      stopFallbackMaximizeSettle();
      if (!quitBegun()) runFork(flushBoundsPersist);
    });
    window.on("enter-full-screen", () => {
      stopFullScreenRestore();
      const initialFullScreenEvent = restoringInitialFullScreen;
      restoringInitialFullScreen = false;
      if (fullScreenTransitionMaximizedPending) {
        windowedMaximized = windowBeforeFullScreenTransitionMaximized;
        maximizeOnReveal = windowBeforeFullScreenTransitionMaximized;
        stopFullScreenTransitionMaximized();
      }
      try {
        fullScreenDisplay = WindowPlacement.toSavedDisplay(
          WindowPlacement.displayForBounds(window.getBounds(), readConnectedDisplaysSync()),
        );
      } catch {
        fullScreenDisplay = null;
      }
      if (!initialFullScreenEvent) scheduleBoundsPersist();
      if (environment.platform === "darwin") {
        window.webContents.send(WINDOW_FULLSCREEN_STATE_CHANNEL, true);
      }
    });
    window.on("leave-full-screen", () => {
      // Leaving full screen is the user's choice; stop asking for it.
      stopFullScreenRestore();
      stopFullScreenTransitionMaximized();
      fullScreenDisplay = null;
      scheduleBoundsPersist();
      if (environment.platform === "darwin") {
        syncMacosWindowButtons(window);
        window.webContents.send(WINDOW_FULLSCREEN_STATE_CHANNEL, false);
      }
    });

    // The saved monitor went away: keep it saved, so the next launch opens the
    // window there again, instead of saving where macOS parked the window.
    // Once the moves settle, a change the user makes is saved as usual.
    {
      const screen = Electron.screen as Partial<Pick<Electron.Screen, "on" | "removeListener">>;
      if (typeof screen.on === "function" && typeof screen.removeListener === "function") {
        const onDisplayRemoved = (_event: unknown, removed: Electron.Display) => {
          if (window.isDestroyed() || placementFrozen) return;
          if (savedDisplay === null || removed.id !== savedDisplay.id) return;
          if (removed.id === acceptedMissingDisplayId) return;
          settleAfterDisplayRemoved();
          runFork(
            logWindowInfo(`${windowLabel} monitor disconnected; keeping its saved placement`, {
              displayId: removed.id,
            }),
          );
        };
        screen.on("display-removed", onDisplayRemoved);
        window.once("closed", () => {
          screen.removeListener?.("display-removed", onDisplayRemoved);
          stopDisplayRemovedSettle();
        });
      }
    }

    // A window that opened away from its saved monitor moves there when the
    // monitor reports itself, unless the user has moved it in the meantime.
    if (placement.savedDisplayMissing) {
      const screen = Electron.screen as Partial<Pick<Electron.Screen, "on" | "removeListener">>;
      if (typeof screen.on === "function" && typeof screen.removeListener === "function") {
        const stopWaiting = () => {
          screen.removeListener?.("display-added", onDisplayAdded);
          screen.removeListener?.("display-metrics-changed", onDisplayAdded);
        };
        const onDisplayAdded = () => {
          // The user moved, resized or toggled full screen in the meantime.
          if (window.isDestroyed() || boundsPersistenceEnabled || window.isFullScreen()) {
            stopWaiting();
            return;
          }
          let next: WindowPlacement.WindowPlacement;
          try {
            next = WindowPlacement.resolveWindowPlacement(persisted, readConnectedDisplaysSync());
          } catch {
            return;
          }
          if (next.kind === "default" || next.savedDisplayMissing) return;
          stopWaiting();
          // Maximized only in place of the missing full screen: back to the
          // saved state before full screen is asked for again.
          if (window.isMaximized()) window.unmaximize();
          window.setBounds(next.bounds);
          if (spec.persisted.maximized) window.maximize();
          windowedMaximized = spec.persisted.maximized;
          maximizeOnReveal = spec.persisted.maximized;
          boundsPersistenceEnabled = true;
          settleFallbackMaximize();
          if (spec.persisted.fullScreen) {
            if (revealedWindows.has(window)) requestSavedFullScreen();
            else fullScreenOnReveal = true;
          }
          runFork(logWindowInfo(`${windowLabel} moved to its saved display`));
        };
        screen.on("display-added", onDisplayAdded);
        // A waking monitor can be listed before it reports its real size.
        screen.on("display-metrics-changed", onDisplayAdded);
        window.once("closed", stopWaiting);
      }
    }

    let developmentLoadRetryIndex = 0;
    let developmentLoadRetryFiber: Fiber.Fiber<void, never> | undefined;
    let rendererRecoveryTimestamps: number[] = [];
    const clearDevelopmentLoadRetry = () => {
      if (developmentLoadRetryFiber === undefined) {
        return;
      }
      const retryFiber = developmentLoadRetryFiber;
      developmentLoadRetryFiber = undefined;
      runFork(Fiber.interrupt(retryFiber));
    };
    const loadApplication = () => {
      if (window.isDestroyed()) {
        return;
      }
      void window.loadURL(spec.url).catch(() => undefined);
    };
    const scheduleDevelopmentLoadRetry = () => {
      if (developmentLoadRetryFiber !== undefined || window.isDestroyed()) {
        return undefined;
      }

      const retryIndex = Math.min(
        developmentLoadRetryIndex,
        DEVELOPMENT_LOAD_RETRY_DELAYS_MS.length - 1,
      );
      const retryInMs = DEVELOPMENT_LOAD_RETRY_DELAYS_MS[retryIndex] ?? 2_000;
      developmentLoadRetryIndex += 1;
      developmentLoadRetryFiber = runFork(
        Effect.sleep(retryInMs).pipe(
          Effect.andThen(
            Effect.sync(() => {
              developmentLoadRetryFiber = undefined;
              if (!window.isDestroyed()) {
                loadApplication();
              }
            }),
          ),
        ),
      );
      return retryInMs;
    };

    window.webContents.on("did-finish-load", () => {
      if (
        environment.isDevelopment &&
        !isSameOriginRendererNavigation({
          applicationUrl,
          navigationUrl: window.webContents.getURL(),
        })
      ) {
        return;
      }
      clearDevelopmentLoadRetry();
      developmentLoadRetryIndex = 0;
      window.setTitle(title);
      if (environment.platform === "darwin") syncMacosWindowButtons(window);
    });
    window.webContents.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame) {
          return;
        }
        const retryInMs =
          environment.isDevelopment &&
          isRetryableDevelopmentRendererLoadFailure({
            applicationUrl,
            errorCode,
            isMainFrame,
            validatedUrl: validatedURL,
          })
            ? scheduleDevelopmentLoadRetry()
            : undefined;
        void runPromise(
          logWindowWarning(`${windowLabel} failed to load`, {
            errorCode,
            errorDescription,
            url: validatedURL,
            ...(retryInMs === undefined ? {} : { retryInMs }),
          }),
        );
      },
    );
    window.webContents.on("render-process-gone", (_event, details) => {
      const recoverable = isRecoverableRendererExit(details.reason);
      // Long sessions can OOM the renderer (V8 heap exhaustion from
      // accumulated thread state). Without a reload the user is left staring
      // at a dead white window while agents keep running invisibly, so
      // recover by reloading — the renderer rehydrates from the backend,
      // which is unaffected. Recovery attempts are bounded so a renderer
      // that dies immediately on boot cannot reload-loop forever.
      runFork(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          rendererRecoveryTimestamps = rendererRecoveryTimestamps.filter(
            (timestamp) => now - timestamp < RENDERER_RECOVERY_WINDOW_MS,
          );
          const shouldRecover =
            recoverable &&
            !window.isDestroyed() &&
            rendererRecoveryTimestamps.length < RENDERER_RECOVERY_MAX_ATTEMPTS;
          yield* logWindowWarning(`${windowLabel} render process gone`, {
            reason: details.reason,
            exitCode: details.exitCode,
            recovering: shouldRecover,
          });
          if (!shouldRecover) {
            return;
          }
          rendererRecoveryTimestamps.push(now);
          yield* Effect.sleep(RENDERER_RECOVERY_RELOAD_DELAY_MS);
          if (!window.isDestroyed()) {
            loadApplication();
          }
        }),
      );
    });

    const revealSubscribers: RevealSubscription[] = [(fire) => window.once("ready-to-show", fire)];
    if (environment.platform === "linux") {
      revealSubscribers.push((fire) => window.webContents.once("did-finish-load", fire));
    }
    bindFirstRevealTrigger(revealSubscribers, () => {
      revealedWindows.add(window);
      // Boot is done; hand the window back to normal hidden-window throttling
      // (see the backgroundThrottling comment on the create options above).
      if (!isDesktopOffscreenTest() && !window.isDestroyed()) {
        window.webContents.setBackgroundThrottling(true);
      }
      // Reveal the real window, then close the connecting splash (if any) so the
      // two don't overlap and there's no blank gap between them.
      if (maximizeOnReveal) {
        window.maximize();
      }
      // Full screen only once the window is on screen: macOS ignores or
      // half-applies it on a window that is not ordered in yet. A maximize
      // asked of a window not yet on screen is checked and asked again too.
      const enterSavedFullScreen = Effect.sync(() => {
        if (
          maximizeOnReveal &&
          !window.isDestroyed() &&
          !window.isMaximized() &&
          !window.isFullScreen()
        ) {
          window.maximize();
        }
        if (window.isMaximized()) {
          settleFallbackMaximize();
        } else {
          startFallbackMaximizeSettle();
        }
        if (fullScreenOnReveal) requestSavedFullScreen();
      });
      void runPromise(
        spec.role === "main"
          ? electronWindow
              .reveal(window)
              .pipe(Effect.andThen(enterSavedFullScreen), Effect.andThen(dismissConnectingSplash))
          : electronWindow.reveal(window).pipe(Effect.andThen(enterSavedFullScreen)),
      );
    });

    loadApplication();
    if (
      !isDesktopOffscreenTest() &&
      environment.isDevelopment &&
      process.env.PERSI_HANDS_PREVIEW !== "1" &&
      spec.role === "main"
    ) {
      window.webContents.openDevTools({ mode: "detach" });
    }

    window.on("closed", () => {
      clearDevelopmentLoadRetry();
      clearBoundsPersist();
      stopFullScreenRestore();
      stopFullScreenTransitionMaximized();
      stopFallbackMaximizeSettle();
      windowTitleSetters.delete(windowId);
      // A write started by "close" may still be running. Quit has to be able
      // to wait for it, so the entry stays until that write settles.
      const pendingPersist = pendingBoundsPersistFiber;
      if (pendingPersist === undefined) {
        windowBoundsFlushers.delete(windowId);
      } else {
        const joinPendingPersist = Fiber.join(pendingPersist).pipe(Effect.asVoid);
        windowBoundsFlushers.set(windowId, joinPendingPersist);
        runFork(
          Fiber.await(pendingPersist).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (windowBoundsFlushers.get(windowId) === joinPendingPersist) {
                  windowBoundsFlushers.delete(windowId);
                }
              }),
            ),
          ),
        );
      }
      // clearMain only clears when this window is the main one.
      void runPromise(electronWindow.clearMain(Option.some(window)));
    });

    return window;
  });

  const createMain = Effect.gen(function* () {
    const persistedSettings = yield* desktopSettings.get;
    const window = yield* createWindow({
      role: "main",
      url: getDesktopUrl(environment.isDevelopment),
      title: environment.displayName,
      persisted: {
        bounds: persistedSettings.mainWindowBounds,
        maximized: persistedSettings.mainWindowMaximized,
        fullScreen: persistedSettings.mainWindowFullScreen === true,
        display: persistedSettings.mainWindowDisplay ?? null,
      },
      fallbackBounds: null,
      persistBounds: desktopSettings.setMainWindowBounds,
    });
    yield* electronWindow.setMain(window);
    yield* logWindowInfo("main window created");
    return window;
  }).pipe(Effect.withSpan("desktop.window.createMain"));

  const openProjectWindow = Effect.fn("desktop.window.openProjectWindow")(function* (
    input: OpenProjectWindowInput,
  ): Effect.fn.Return<Electron.BrowserWindow, DesktopWindowError> {
    const { projectKey } = input;
    const url = getDesktopProjectWindowUrl(environment.isDevelopment, projectKey);
    const existing =
      projectWindows.get(projectKey) ??
      [...new Set(projectWindows.values())].find(
        (window) => !window.isDestroyed() && isProjectWindowOnUrl(window.webContents.getURL(), url),
      );
    if (existing !== undefined && !existing.isDestroyed()) {
      // A first handoff can replace a legacy route with its canonical domain key.
      // Keep the existing native window and its old alias alive; no history is closed.
      projectWindows.set(projectKey, existing);
      // The project may have been renamed since the window opened.
      if (input.title !== undefined) {
        windowTitleSetters.get(existing.id)?.(
          resolveProjectWindowTitle(environment.displayName, input.title),
        );
      }
      // A second request while the window is still starting (a double click)
      // leaves it alone: it shows itself once its first page is ready.
      if (!revealedWindows.has(existing) && existing.webContents.isLoadingMainFrame()) {
        return existing;
      }
      // The window may have been navigated elsewhere since it opened; asking
      // for the project again brings it back to the project.
      if (!isProjectWindowOnUrl(existing.webContents.getURL(), url)) {
        void existing.loadURL(url).catch(() => undefined);
      }
      yield* electronWindow.reveal(existing);
      return existing;
    }

    const persistedSettings = yield* desktopSettings.get;
    const saved = DesktopAppSettings.findProjectWindowState(persistedSettings, projectKey);
    const openProjectWindowCount = [...new Set(projectWindows.values())].filter(
      (window) => !window.isDestroyed(),
    ).length;
    const main = yield* electronWindow.main;
    const mainBounds = Option.isSome(main)
      ? DesktopAppSettings.normalizeMainWindowBounds(main.value.getNormalBounds())
      : null;
    const window = yield* createWindow({
      role: "project",
      projectKey,
      url,
      title: resolveProjectWindowTitle(environment.displayName, input.title),
      persisted: {
        bounds: saved?.bounds ?? null,
        maximized: saved?.maximized ?? false,
        fullScreen: saved?.fullScreen === true,
        display: saved?.display ?? null,
      },
      // Only used when there is no saved position or it is off every display.
      fallbackBounds: resolveProjectWindowFallbackBounds(
        mainBounds,
        yield* readDisplayBounds,
        openProjectWindowCount + 1,
      ),
      persistBounds: (bounds, isMaximized, extras) =>
        desktopSettings.setProjectWindowBounds(projectKey, bounds, isMaximized, extras),
    });
    projectWindows.set(projectKey, window);
    window.once("closed", () => {
      for (const [alias, candidate] of projectWindows)
        if (candidate === window) projectWindows.delete(alias);
    });
    yield* electronWindow.registerSecondary(window);
    yield* logWindowInfo("project window created");
    return window;
  }, openProjectWindowLock.withPermits(1));

  const ensureMain = Effect.gen(function* () {
    const existingWindow = yield* currentMainWindow;
    if (Option.isSome(existingWindow)) {
      return existingWindow.value;
    }
    return yield* createMain;
  }).pipe(Effect.withSpan("desktop.window.ensureMain"));

  const revealOrCreateMain = Effect.gen(function* () {
    const window = yield* ensureMain;
    yield* electronWindow.reveal(window);
    return window;
  }).pipe(Effect.withSpan("desktop.window.revealOrCreateMain"));

  // With the local environment disabled there is no backend to wait for: the
  // renderer is served from bundled assets and only talks to remote environments.
  const waitingForBackend = Effect.gen(function* () {
    if (yield* Ref.get(backendReadyRef)) return false;
    return (yield* desktopSettings.get).localEnvironmentEnabled;
  });

  const createMainIfBackendReady = Effect.gen(function* () {
    if (yield* waitingForBackend) return;
    const existingWindow = yield* currentMainWindow;
    if (Option.isSome(existingWindow)) return;
    yield* createMain;
  }).pipe(Effect.withSpan("desktop.window.createMainIfBackendReady"));

  const showSplash = Effect.fn("desktop.window.showSplash")(
    function* (label: string) {
      // Only when nothing is shown yet: no real window, no existing splash.
      const existingSplash = yield* Ref.get(splashWindowRef);
      if (Option.isSome(existingSplash)) return;
      const existingWindow = yield* electronWindow.currentMainOrFirst;
      if (Option.isSome(existingWindow)) return;

      const shouldUseDarkColors = yield* electronTheme.shouldUseDarkColors;
      const splash = yield* electronWindow.create({
        width: 360,
        height: 220,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        frame: false,
        center: true,
        show: false,
        skipTaskbar: false,
        backgroundColor: getInitialWindowBackgroundColor(shouldUseDarkColors),
        title: environment.displayName,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      yield* rendererHistory.register(splash.webContents, { surface: "splash" });
      yield* Ref.set(splashWindowRef, Option.some(splash));
      splash.once("closed", () => {
        void runPromise(Ref.set(splashWindowRef, Option.none()));
      });
      splash.once("ready-to-show", () => {
        if (!splash.isDestroyed()) {
          splash.show();
        }
      });
      void splash.loadURL(buildConnectingSplashDataUrl(shouldUseDarkColors, label));
      yield* logWindowInfo("connecting splash shown", { label });
    },
    // The splash is best-effort UX — never let it fail startup.
    Effect.catch((error) =>
      logWindowWarning("failed to show connecting splash", { message: error.message }),
    ),
  );
  const showConnectingSplash = showSplash(CONNECTING_TO_WSL_LABEL);
  const showServiceUpdateSplash = showSplash(WAITING_FOR_SERVICE_UPDATE_LABEL);
  const showServiceStartSplash = showSplash(WAITING_FOR_SERVICE_START_LABEL);

  // The app window the user is in: the focused one when it is the main window
  // or a project window, otherwise the main window. Helper windows (preview
  // picture-in-picture, permission prompts) never receive app events.
  const focusedAppWindow = Effect.gen(function* () {
    const focused = yield* focusedMainWindow;
    if (Option.isSome(focused) && (yield* electronWindow.appWindows).includes(focused.value)) {
      return focused;
    }
    return yield* electronWindow.main;
  });

  // The app window a capture belongs to: the focused app window, else the app
  // window the user last worked in (the capture shortcut fires while another
  // app has focus), else the main window.
  const captureAppWindow = Effect.gen(function* () {
    const focused = yield* focusedMainWindow;
    const windows = yield* electronWindow.appWindows;
    if (Option.isSome(focused) && windows.includes(focused.value) && focused.value.isFocused()) {
      lastFocusedCaptureWindow = focused.value;
      return focused;
    }
    if (
      lastFocusedCaptureWindow &&
      windows.includes(lastFocusedCaptureWindow) &&
      !lastFocusedCaptureWindow.isDestroyed()
    ) {
      return Option.some(lastFocusedCaptureWindow);
    }
    return yield* electronWindow.main;
  });

  const snapShotWindows = new Map<string, Electron.BrowserWindow>();

  const dispatchRendererEvent = Effect.fn("desktop.window.dispatchRendererEvent")(function* (
    channel: string,
    payload: unknown,
    {
      reveal = true,
      target = "main",
      pinnedWindow,
    }: {
      readonly reveal?: boolean;
      readonly pinnedWindow?: Electron.BrowserWindow;
      // Without a reveal the event goes to the main window, unless it belongs
      // to whichever app window the user is working in.
      readonly target?: "main" | "focused-app";
    } = {},
  ) {
    const existingWindow = yield* pinnedWindow
      ? Effect.succeedSome(pinnedWindow)
      : target === "focused-app"
        ? reveal
          ? focusedMainWindow
          : focusedAppWindow
        : reveal
          ? currentMainWindow
          : electronWindow.main;
    if (Option.isNone(existingWindow) && (!reveal || (yield* waitingForBackend))) return;
    const targetWindow = Option.isSome(existingWindow) ? existingWindow.value : yield* ensureMain;
    if (targetWindow.isDestroyed()) return;
    const send = Effect.sync(() => {
      if (!targetWindow.isDestroyed()) targetWindow.webContents.send(channel, payload);
    });
    // The renderer must learn about the event even when another process refuses to
    // yield the foreground, so send first and treat the reveal as best effort.
    const dispatch = reveal
      ? send.pipe(Effect.andThen(electronWindow.reveal(targetWindow).pipe(Effect.ignoreCause)))
      : send;
    if (targetWindow.webContents.isLoadingMainFrame()) {
      targetWindow.webContents.once("did-finish-load", () => void runPromise(dispatch));
      return;
    }
    yield* dispatch;
  });

  return DesktopWindow.of({
    createMain,
    ensureMain,
    revealOrCreateMain,
    prepareCaptureReveal: Effect.gen(function* () {
      const existingWindow = yield* captureAppWindow;
      if (Option.isSome(existingWindow)) {
        yield* electronWindow.prepareReveal(existingWindow.value);
      }
    }),
    activate: Effect.gen(function* () {
      const existingWindow = yield* currentMainWindow;
      if (Option.isSome(existingWindow)) {
        yield* electronWindow.reveal(existingWindow.value);
        return;
      }
      // No real main window yet. While the backend is still cold-booting,
      // re-reveal the connecting splash so taskbar/dock activation brings it
      // back instead of doing nothing. Once the backend is ready we fall
      // through to (re)create the real main -- including retrying a previously
      // failed open the pool swallowed -- rather than latching onto the splash.
      const backendReady = yield* Ref.get(backendReadyRef);
      if (!backendReady) {
        const splash = yield* Ref.get(splashWindowRef);
        if (Option.isSome(splash)) {
          yield* electronWindow.reveal(splash.value);
          return;
        }
      }
      yield* createMainIfBackendReady;
    }).pipe(Effect.withSpan("desktop.window.activate")),
    createMainIfBackendReady,
    openProjectWindow,
    showConnectingSplash,
    showServiceUpdateSplash,
    showServiceStartSplash,
    handleBackendReady: Effect.fn("desktop.window.handleBackendReady")(function* (httpBaseUrl) {
      yield* Ref.set(backendReadyRef, true);
      yield* logWindowInfo("backend ready", { source: "http", url: httpBaseUrl.href });
      const windows = yield* electronWindow.appWindows;
      // A window that lost the restarted backend would otherwise wait out its
      // retry timers, or a focus change that a window in the background never gets.
      yield* Effect.sync(() => {
        for (const window of windows) {
          // A frame disposed mid-reload must not keep the main window from opening.
          try {
            if (!window.isDestroyed()) window.webContents.send(BACKEND_READY_CHANNEL);
          } catch {
            // That window reconnects when it loads again.
          }
        }
      });
      // A backend that restarts while someone works in a project window with
      // the main window closed must not open the main window over them.
      if (windows.length > 0) return;
      yield* createMainIfBackendReady;
    }),
    handleBackendNotReady: Ref.set(backendReadyRef, false).pipe(
      Effect.withSpan("desktop.window.handleBackendNotReady"),
    ),
    flushMainWindowBounds: Effect.suspend(() =>
      Effect.forEach([...windowBoundsFlushers.values()], (flush) => flush, { discard: true }),
    ).pipe(Effect.withSpan("desktop.window.flushMainWindowBounds")),
    dispatchMenuAction: Effect.fn("desktop.window.dispatchMenuAction")(function* (action, options) {
      yield* Effect.annotateCurrentSpan({ action });
      yield* dispatchRendererEvent(MENU_ACTION_CHANNEL, action, {
        ...options,
        target: options?.target ?? "focused-app",
      });
    }),
    dispatchSnapShotEvent: Effect.fn("desktop.window.dispatchSnapShotEvent")(function* (event) {
      yield* Effect.annotateCurrentSpan({
        event: event.type,
        captureId: "id" in event ? (event.id ?? null) : null,
      });
      const id = "id" in event ? event.id : undefined;
      if (id && (event.type === "requested" || !snapShotWindows.has(id))) {
        const owner = yield* captureAppWindow;
        if (Option.isSome(owner)) snapShotWindows.set(id, owner.value);
      }
      const owner = id ? snapShotWindows.get(id) : undefined;
      // A destroyed originating window must never fall back to another conversation.
      if (owner?.isDestroyed()) return;
      yield* dispatchRendererEvent(SNAP_SHOT_EVENT_CHANNEL, event, {
        reveal: event.type === "started",
        target: "focused-app",
        ...(owner ? { pinnedWindow: owner } : {}),
      });
    }),
    snapShotOwner: (id) => Effect.sync(() => Option.fromUndefinedOr(snapShotWindows.get(id))),
    forgetSnapShotOwner: (id) =>
      Effect.sync(() => {
        snapShotWindows.delete(id);
      }),
    zoomMain: Effect.fn("desktop.window.zoomMain")(function* (direction) {
      yield* Effect.annotateCurrentSpan({ direction });
      const window = yield* focusedMainWindow;
      if (Option.isNone(window) || window.value.isDestroyed()) {
        return null;
      }
      const webContents = window.value.webContents;
      // Same step size as the Electron zoomIn/zoomOut menu roles.
      webContents.setZoomLevel(
        direction === "reset" ? 0 : webContents.getZoomLevel() + (direction === "in" ? 0.5 : -0.5),
      );
      const zoomLevel = webContents.getZoomLevel();
      const zoomPercent = Math.round(Math.pow(1.2, zoomLevel) * 100);
      if (environment.platform === "darwin") {
        // Zoom is shared by every window on the app origin, so each app
        // window's traffic lights move with it, not only the focused one's.
        // A focused helper window (picture-in-picture, permission helper) is
        // a different origin and leaves the app windows alone.
        const zoomFactor = webContents.getZoomFactor();
        syncMacosWindowButtons(window.value, zoomFactor);
        const appWindows = yield* electronWindow.appWindows;
        if (appWindows.includes(window.value)) {
          for (const appWindow of appWindows) {
            if (appWindow !== window.value) syncMacosWindowButtons(appWindow, zoomFactor);
          }
        }
      }
      // Chromium pushes the new level down to embedded guests, which would zoom
      // the previewed page along with the app UI. The preview browser keeps its
      // own zoom, so put each guest back where the preview left it.
      yield* previewManager.reapplyZoom();
      return { zoomLevel, zoomPercent };
    }),
    syncAppearance: Effect.gen(function* () {
      const shouldUseDarkColors = yield* electronTheme.shouldUseDarkColors;
      yield* electronWindow.syncAllAppearance((window) =>
        syncWindowAppearance(window, shouldUseDarkColors, environment.platform),
      );
    }).pipe(Effect.withSpan("desktop.window.syncAppearance")),
  });
});

export const layer = Layer.effect(DesktopWindow, make);
