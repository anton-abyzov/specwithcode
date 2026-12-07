/**
 * The quick pop-up (1678): one small always-on-top window a global shortcut shows over
 * whatever app is in front, on the display under the pointer. It loads the same client as
 * the main window on the `/quick` route, with the window role "quick-ask".
 *
 * The window is hidden, not closed, between uses so it opens at once and keeps its draft.
 * A hidden window still counts as an open window to Electron, so on Windows and Linux it
 * is destroyed when it is the only window left: the app's quit and tray rules then run
 * exactly as they did before this window existed.
 */
import {
  type ClientSettings,
  ClientSettingsSchema,
  DEFAULT_CLIENT_SETTINGS,
  DESKTOP_QUICK_ASK_OPEN_ACTION_PREFIX,
  type DesktopQuickAskState,
  type DesktopQuickAskThreadTarget,
  type DesktopSnapShotShortcutAvailability,
  type SnapShotKeyChord,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Electron from "electron";
import * as NodeOS from "node:os";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import { isDesktopOffscreenTest } from "../electron/DesktopOffscreen.ts";
import { DESKTOP_WINDOW_ROLE_ARGUMENT, getDesktopUrl } from "../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import { isWaylandSession } from "../snapShot/snapShot.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import { appGlobalShortcuts } from "./appGlobalShortcuts.ts";
import { globalShortcutClaimMessage } from "./GlobalShortcutRegistry.ts";
import {
  QUICK_ASK_NO_SHORTCUT_MESSAGE,
  QUICK_ASK_WAYLAND_MESSAGE,
  quickAskAccelerator,
  quickAskShortcutKey,
} from "./QuickEntryShortcut.ts";
import {
  quickAskGlassSupported,
  quickEntryBounds,
  resizeQuickEntryBounds,
} from "./quickEntryPlacement.ts";

export const QUICK_ASK_WINDOW_ROLE = "quick-ask";
export const QUICK_ASK_ROUTE = "quick";
const OWNER = "quick-ask" as const;
/** A file dialog the pop-up opened takes the focus; this long without it and the hold ends. */
const HOLD_LIMIT_MS = 5 * 60_000;

const { logWarning } = makeComponentLogger("desktop-quick-ask");
// Wall time is not needed, only spans: how long a show took and how long a hold lasts.
const now = () => performance.now();
const encodeClientSettings = Schema.encodeEffect(ClientSettingsSchema);

export class QuickEntry extends Context.Service<
  QuickEntry,
  {
    /** Reads the saved settings, takes the shortcut and starts the hide rules. */
    readonly initialize: Effect.Effect<void>;
    readonly configure: (settings: ClientSettings) => Effect.Effect<void>;
    readonly state: Effect.Effect<DesktopQuickAskState>;
    readonly checkShortcut: (
      shortcut: SnapShotKeyChord,
    ) => Effect.Effect<DesktopSnapShotShortcutAvailability>;
    /** Shows the pop-up. The app menu and the tray call this where no shortcut exists. */
    readonly show: Effect.Effect<void>;
    readonly hide: Effect.Effect<void>;
    readonly toggle: Effect.Effect<void>;
    readonly setExpanded: (expanded: boolean) => Effect.Effect<void>;
    readonly setHeld: (held: boolean) => Effect.Effect<void>;
    /** Hides the pop-up and opens its conversation in the main window. */
    readonly openInApp: (target: DesktopQuickAskThreadTarget) => Effect.Effect<void>;
    /** The pop-up's window when it exists, for sharing a settings change with it. */
    readonly window: Effect.Effect<Option.Option<Electron.BrowserWindow>>;
    /** Whether this webContents is the pop-up's: its four own calls answer nobody else. */
    readonly isQuickEntrySender: (webContentsId: number) => Effect.Effect<boolean>;
  }
>()("@specweave-studio/desktop/quickEntry/QuickEntryWindow/QuickEntry") {}

export function quickAskWindowUrl(desktopUrl: string): string {
  const url = new URL(desktopUrl);
  // The renderer uses hash history, so the route lives in the fragment.
  url.hash = `/${QUICK_ASK_ROUTE}`;
  return url.href;
}

export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const context = yield* Effect.context<never>();
  const run = Effect.runForkWith(context);

  const platform = environment.platform;
  const wayland = platform === "linux" && isWaylandSession(platform, process.env);
  const offscreen = isDesktopOffscreenTest();
  const glassSupported = quickAskGlassSupported(platform, NodeOS.release());

  let settings: ClientSettings = DEFAULT_CLIENT_SETTINGS;
  let window: Electron.BrowserWindow | undefined;
  let creating: Promise<Electron.BrowserWindow | undefined> | undefined;
  let loaded = false;
  // Logical visibility: an offscreen test window is never natively shown.
  let shown = false;
  let expanded = false;
  let heldUntil = 0;
  let shortcutKey: string | undefined;
  let shortcutRegistered = false;
  let shortcutMessage: string | null = null;
  let registeredAccelerator: string | undefined;
  let lastShowMs: number | null = null;
  let placing = false;
  let quitting = false;
  let locked = false;
  let cornerMoves = 0;

  const live = () => (window !== undefined && !window.isDestroyed() ? window : undefined);
  const glassActive = () => {
    if (!glassSupported || !settings.quickAskGlass) return false;
    try {
      return !Electron.nativeTheme.prefersReducedTransparency;
    } catch {
      return true;
    }
  };
  const currentState = (): DesktopQuickAskState => ({
    enabled: settings.quickAskEnabled,
    shortcutRegistered,
    shortcutSupported: !wayland,
    shortcutMessage,
    glass: glassActive(),
    glassSupported,
    lastShowMs,
  });
  const send = (target: Electron.BrowserWindow, channel: string, payload?: unknown) => {
    try {
      if (!target.isDestroyed()) target.webContents.send(channel, payload);
    } catch {
      // The renderer is gone; the next show loads it again.
    }
  };
  const announceState = Effect.gen(function* () {
    const state = currentState();
    const quick = live();
    if (quick !== undefined) send(quick, IpcChannels.QUICK_ASK_STATE_CHANGED_CHANNEL, state);
    for (const appWindow of yield* electronWindow.appWindows) {
      send(appWindow, IpcChannels.QUICK_ASK_STATE_CHANGED_CHANNEL, state);
    }
  });

  const applyGlass = (target: Electron.BrowserWindow) => {
    const glass = glassActive();
    try {
      if (platform === "darwin") target.setVibrancy(glass ? "under-window" : null);
      if (platform === "win32" && glassSupported) {
        target.setBackgroundMaterial(glass ? "acrylic" : "none");
      }
      if (!glass) {
        target.setBackgroundColor(Electron.nativeTheme.shouldUseDarkColors ? "#161616" : "#ffffff");
      } else if (platform === "darwin") {
        target.setBackgroundColor("#00000000");
      }
    } catch {
      // An older system without the material keeps the opaque background.
    }
  };

  const workAreaAtPointer = () => {
    const point = Electron.screen.getCursorScreenPoint();
    return Electron.screen.getDisplayNearestPoint(point).workArea;
  };
  const place = (target: Electron.BrowserWindow) => {
    placing = true;
    try {
      target.setBounds(
        quickEntryBounds({
          workArea: workAreaAtPointer(),
          size: settings.quickAskSize,
          expanded,
          position: settings.quickAskPosition,
          lastPosition: settings.quickAskLastPosition,
        }),
      );
    } finally {
      placing = false;
    }
  };

  const otherWindowsOpen = () =>
    Electron.BrowserWindow.getAllWindows().some(
      (candidate) => candidate !== window && !candidate.isDestroyed(),
    );
  /**
   * Windows and Linux: a hidden pop-up must not be the app's last window, or closing the
   * last real window would neither quit the app nor bring up its tray icon.
   */
  const dropIfLastWindow = () => {
    if (platform === "darwin" || shown || quitting) return;
    const quick = live();
    if (quick === undefined || otherWindowsOpen()) return;
    quick.destroy();
  };

  const conceal = () => {
    const quick = live();
    heldUntil = 0;
    if (!shown) return;
    shown = false;
    if (quick === undefined) return;
    if (!offscreen) quick.hide();
    dropIfLastWindow();
  };

  // A drag reports every step on Windows and Linux; only where it comes to rest is saved.
  const rememberCorner = (target: Electron.BrowserWindow) => {
    if (placing || !shown || settings.quickAskPosition !== "last") return;
    cornerMoves += 1;
    const move = cornerMoves;
    run(
      Effect.sleep("250 millis").pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (move === cornerMoves && !target.isDestroyed()) saveCorner(target);
          }),
        ),
      ),
    );
  };
  const saveCorner = (target: Electron.BrowserWindow) => {
    if (placing || settings.quickAskPosition !== "last") return;
    const [x, y] = target.getPosition();
    if (x === undefined || y === undefined) return;
    const last = settings.quickAskLastPosition;
    if (last !== null && last.x === x && last.y === y) return;
    settings = { ...settings, quickAskLastPosition: { x, y } };
    const next = settings;
    run(
      Effect.gen(function* () {
        yield* clientSettings.set(next);
        // Every window keeps its own copy of the settings; without this the next save from
        // any of them would put the old corner back.
        const encoded = yield* encodeClientSettings(next);
        for (const appWindow of yield* electronWindow.appWindows) {
          send(appWindow, IpcChannels.CLIENT_SETTINGS_CHANGED_CHANNEL, encoded);
        }
        const quick = live();
        if (quick !== undefined) send(quick, IpcChannels.CLIENT_SETTINGS_CHANGED_CHANNEL, encoded);
      }).pipe(
        Effect.catchCause((cause) => logWarning("could not save the pop-up's position", { cause })),
      ),
    );
  };

  const create = Effect.gen(function* () {
    const windowUrl = quickAskWindowUrl(getDesktopUrl(environment.isDevelopment));
    const dark = Electron.nativeTheme.shouldUseDarkColors;
    const glass = glassActive();
    const created = yield* electronWindow.create({
      ...quickEntryBounds({
        workArea: workAreaAtPointer(),
        size: settings.quickAskSize,
        expanded: false,
        position: settings.quickAskPosition,
        lastPosition: settings.quickAskLastPosition,
      }),
      show: false,
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: true,
      title: "Quick ask",
      autoHideMenuBar: true,
      // A panel takes the keyboard without bringing the app and its other windows forward,
      // so the app that was in front gets the keyboard back when the pop-up hides.
      ...(platform === "darwin" ? { type: "panel" as const } : {}),
      ...(platform === "darwin" && glass ? { vibrancy: "under-window" as const } : {}),
      ...(platform === "darwin" ? { visualEffectState: "active" as const } : {}),
      ...(platform === "win32" && glass ? { backgroundMaterial: "acrylic" as const } : {}),
      backgroundColor: glass && platform === "darwin" ? "#00000000" : dark ? "#161616" : "#ffffff",
      webPreferences: {
        preload: environment.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        // The reply keeps streaming while the pop-up is hidden.
        backgroundThrottling: false,
        additionalArguments: [`${DESKTOP_WINDOW_ROLE_ARGUMENT}${QUICK_ASK_WINDOW_ROLE}`],
      },
    });
    window = created;
    loaded = false;
    expanded = false;
    // Registered before the first load: IPC only answers registered windows. The "page"
    // role keeps it out of the app windows that menus, the Dock and notifications pick.
    yield* electronWindow.registerSecondary(created, { role: "page" });
    created.once("closed", () => {
      if (window === created) {
        window = undefined;
        loaded = false;
        shown = false;
      }
    });
    created.on("page-title-updated", (event) => event.preventDefault());
    created.setAlwaysOnTop(true, platform === "darwin" ? "floating" : "pop-up-menu");
    if (platform === "darwin") {
      created.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        // Electron otherwise turns the whole app into an accessory process for a moment,
        // which takes it out of the Dock.
        skipTransformProcessType: true,
      });
    }
    const guardNavigation = (event: { preventDefault: () => void }, url: string) => {
      try {
        const target = new URL(url);
        const own = new URL(windowUrl);
        if (target.origin === own.origin && target.pathname === own.pathname) return;
      } catch {
        // Not a URL: refuse it.
      }
      event.preventDefault();
    };
    created.webContents.on("will-navigate", guardNavigation);
    created.webContents.on("will-redirect", guardNavigation);
    created.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void Electron.shell.openExternal(url).catch(() => undefined);
      return { action: "deny" };
    });
    created.on("blur", () => {
      if (now() < heldUntil) return;
      // A window of this app taking the focus on purpose (Open in SpecWithCode) hides too.
      conceal();
    });
    created.on("focus", () => {
      heldUntil = 0;
    });
    created.on("moved", () => rememberCorner(created));
    created.webContents.on("did-finish-load", () => {
      loaded = true;
      send(created, IpcChannels.QUICK_ASK_STATE_CHANGED_CHANNEL, currentState());
      if (shown) send(created, IpcChannels.QUICK_ASK_SHOWN_CHANNEL);
    });
    created.webContents.on("render-process-gone", () => {
      // Next time, a fresh window: a blank pop-up helps nobody.
      if (!created.isDestroyed()) created.destroy();
    });
    yield* Effect.tryPromise(() => created.loadURL(windowUrl)).pipe(
      Effect.catch((cause) => logWarning("the pop-up's page did not load", { cause })),
    );
    return created;
  });

  const ensureWindow = Effect.gen(function* () {
    const existing = live();
    if (existing !== undefined) return existing;
    creating ??= Effect.runPromiseWith(context)(
      create.pipe(
        Effect.catchCause((cause) =>
          logWarning("could not create the pop-up window", { cause }).pipe(Effect.as(undefined)),
        ),
      ),
    ).finally(() => {
      creating = undefined;
    });
    return yield* Effect.promise(() => creating ?? Promise.resolve(live()));
  });

  // The system is asked, where it answers: an unlock that was never reported must not
  // keep the pop-up shut, and a lock from before the app started still counts.
  const screenLocked = () => {
    try {
      const idle = Electron.powerMonitor.getSystemIdleState(1);
      if (idle === "locked") return true;
      if (idle === "active" || idle === "idle") return false;
    } catch {
      // Fall back to the events.
    }
    return locked;
  };
  const present = Effect.gen(function* () {
    // Nothing is shown over a locked screen, whatever asked for it.
    if (!settings.quickAskEnabled || screenLocked()) return;
    const requested = now();
    const quick = yield* ensureWindow;
    if (quick === undefined || quick.isDestroyed() || screenLocked()) return;
    applyGlass(quick);
    place(quick);
    shown = true;
    if (!offscreen) {
      quick.show();
      quick.focus();
    }
    lastShowMs = now() - requested;
    if (loaded) send(quick, IpcChannels.QUICK_ASK_SHOWN_CHANNEL);
    yield* announceState;
  });

  const hide = Effect.sync(conceal);
  const toggle = Effect.suspend(() => (shown && live() !== undefined ? hide : present));

  const releaseShortcut = () => {
    if (registeredAccelerator !== undefined) {
      appGlobalShortcuts().unregister(OWNER, registeredAccelerator);
      registeredAccelerator = undefined;
    }
    shortcutRegistered = false;
  };
  const applyShortcut = () => {
    const key = quickAskShortcutKey(settings);
    if (key === shortcutKey) return;
    shortcutKey = key;
    releaseShortcut();
    if (!settings.quickAskEnabled) {
      shortcutMessage = null;
      return;
    }
    if (wayland) {
      shortcutMessage = QUICK_ASK_WAYLAND_MESSAGE;
      return;
    }
    const accelerator = quickAskAccelerator(settings.quickAskShortcut);
    if (accelerator === null) {
      shortcutMessage = QUICK_ASK_NO_SHORTCUT_MESSAGE;
      return;
    }
    const claim = appGlobalShortcuts().register(OWNER, accelerator, () => {
      run(toggle.pipe(Effect.catchCause((cause) => logWarning("shortcut failed", { cause }))));
    });
    if (claim.ok) {
      registeredAccelerator = accelerator;
      shortcutRegistered = true;
      shortcutMessage = null;
    } else {
      shortcutMessage =
        `${QUICK_ASK_NO_SHORTCUT_MESSAGE} ${globalShortcutClaimMessage(claim) ?? ""}`.trim();
    }
  };

  const configure = Effect.fn("desktop.quickEntry.configure")(function* (next: ClientSettings) {
    const before = settings;
    settings = next;
    applyShortcut();
    const quick = live();
    if (!next.quickAskEnabled) {
      conceal();
      const leftover = live();
      if (leftover !== undefined) leftover.destroy();
    } else if (quick !== undefined) {
      if (before.quickAskGlass !== next.quickAskGlass) applyGlass(quick);
      if (shown && before.quickAskSize !== next.quickAskSize) {
        placing = true;
        try {
          quick.setBounds(
            resizeQuickEntryBounds({
              current: quick.getBounds(),
              workArea: Electron.screen.getDisplayMatching(quick.getBounds()).workArea,
              size: next.quickAskSize,
              expanded,
            }),
          );
        } finally {
          placing = false;
        }
      }
    }
    yield* announceState;
  });

  let stopListening: (() => void) | undefined;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      stopListening?.();
      stopListening = undefined;
      cornerMoves += 1;
      releaseShortcut();
      const quick = live();
      if (quick !== undefined) quick.destroy();
    }),
  );

  const initialize = Effect.gen(function* () {
    if (stopListening !== undefined) return;
    const stored = yield* clientSettings.get.pipe(Effect.orElseSucceed(() => Option.none()));
    settings = Option.getOrElse(stored, () => DEFAULT_CLIENT_SETTINGS);
    applyShortcut();
    const hideForSystem = () => conceal();
    const onLock = () => {
      locked = true;
      conceal();
    };
    const onUnlock = () => {
      locked = false;
    };
    // Another app took the chord while a recorder had it released.
    const stopLost = appGlobalShortcuts().onLost((owner) => {
      if (owner !== OWNER) return;
      registeredAccelerator = undefined;
      shortcutRegistered = false;
      shortcutMessage = `${QUICK_ASK_NO_SHORTCUT_MESSAGE} ${
        globalShortcutClaimMessage({ ok: false, reason: "system" }) ?? ""
      }`.trim();
      run(announceState);
    });
    Electron.powerMonitor.on("lock-screen", onLock);
    Electron.powerMonitor.on("unlock-screen", onUnlock);
    Electron.powerMonitor.on("suspend", hideForSystem);
    const onWindowCreated = (_event: Electron.Event, created: Electron.BrowserWindow) => {
      created.once("closed", () => {
        // After Electron has dropped the closed window from its list.
        setImmediate(dropIfLastWindow);
      });
    };
    const onBeforeQuit = () => {
      quitting = true;
    };
    const onReducedTransparency = () => {
      const quick = live();
      if (quick !== undefined) applyGlass(quick);
      run(announceState);
    };
    Electron.app.on("browser-window-created", onWindowCreated);
    Electron.app.on("before-quit", onBeforeQuit);
    Electron.nativeTheme.on("updated", onReducedTransparency);
    stopListening = () => {
      stopLost();
      Electron.powerMonitor.removeListener("lock-screen", onLock);
      Electron.powerMonitor.removeListener("unlock-screen", onUnlock);
      Electron.powerMonitor.removeListener("suspend", hideForSystem);
      Electron.app.removeListener("browser-window-created", onWindowCreated);
      Electron.app.removeListener("before-quit", onBeforeQuit);
      Electron.nativeTheme.removeListener("updated", onReducedTransparency);
    };
  });

  return QuickEntry.of({
    initialize: initialize.pipe(
      Effect.catchCause((cause) => logWarning("could not start Quick ask", { cause })),
    ),
    configure,
    state: Effect.sync(currentState),
    checkShortcut: (shortcut) =>
      Effect.sync(() => {
        if (wayland) return { available: false, message: QUICK_ASK_WAYLAND_MESSAGE };
        const accelerator = quickAskAccelerator(shortcut);
        if (accelerator === null) {
          return { available: false, message: "Hold Control, Alt or Command with the key." };
        }
        const claim = appGlobalShortcuts().probe(OWNER, accelerator);
        return { available: claim.ok, message: globalShortcutClaimMessage(claim) };
      }),
    show: present.pipe(Effect.withSpan("desktop.quickEntry.show")),
    hide,
    toggle: toggle.pipe(Effect.withSpan("desktop.quickEntry.toggle")),
    setExpanded: (next) =>
      Effect.sync(() => {
        if (expanded === next) return;
        expanded = next;
        const quick = live();
        if (quick === undefined) return;
        placing = true;
        try {
          const current = quick.getBounds();
          quick.setBounds(
            resizeQuickEntryBounds({
              current,
              workArea: Electron.screen.getDisplayMatching(current).workArea,
              size: settings.quickAskSize,
              expanded: next,
            }),
            !offscreen,
          );
        } finally {
          placing = false;
        }
      }),
    setHeld: (held) =>
      Effect.sync(() => {
        heldUntil = held ? now() + HOLD_LIMIT_MS : 0;
      }),
    openInApp: Effect.fn("desktop.quickEntry.openInApp")(function* (target) {
      conceal();
      yield* desktopWindow
        .dispatchMenuAction(
          `${DESKTOP_QUICK_ASK_OPEN_ACTION_PREFIX}${encodeURIComponent(target.environmentId)}/${encodeURIComponent(target.threadId)}`,
          { reveal: true, target: "main" },
        )
        .pipe(
          Effect.catchCause((cause) =>
            logWarning("could not open the conversation in the main window", { cause }),
          ),
        );
    }),
    window: Effect.sync(() => Option.fromUndefinedOr(live())),
    isQuickEntrySender: (webContentsId) =>
      Effect.sync(() => live()?.webContents.id === webContentsId),
  });
});

export const layer = Layer.effect(QuickEntry, make);
