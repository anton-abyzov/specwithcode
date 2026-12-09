import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import { DesktopSnapShotId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as Electron from "electron";
import * as NodeEvents from "node:events";
import { vi } from "vite-plus/test";

vi.mock("electron", async (importOriginal) => ({
  ...(await importOriginal<typeof import("electron")>()),
  session: {
    fromPartition: vi.fn(() => ({
      getUserAgent: vi.fn(() => "Mozilla/5.0 Electron/41.5.0 studio/1.2.3"),
      setPermissionRequestHandler: vi.fn(),
      setUserAgent: vi.fn(),
    })),
  },
  screen: {
    getAllDisplays: vi.fn(() => [
      {
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      },
    ]),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopRendererHistory from "../telemetry/DesktopRendererHistory.ts";
import * as ElectronMenu from "../electron/ElectronMenu.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import {
  BACKEND_READY_CHANNEL,
  MENU_ACTION_CHANNEL,
  SNAP_SHOT_EVENT_CHANNEL,
  TRACKPAD_SCROLL_END_CHANNEL,
  WINDOW_FULLSCREEN_STATE_CHANNEL,
} from "../ipc/channels.ts";
import * as DesktopServerExposure from "../backend/DesktopServerExposure.ts";
import * as DesktopWindow from "./DesktopWindow.ts";
import * as WindowPlacement from "./windowPlacement.ts";
import * as PreviewManager from "../preview/Manager.ts";

const environmentInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "1.2.3",
  appPath: "/repo",
  isPackaged: false,
  resourcesPath: "/repo/resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

function makeFakeBrowserWindow() {
  const windowListeners = new Map<string, (...args: readonly unknown[]) => void>();
  const webContentsListeners = new Map<string, (...args: readonly unknown[]) => void>();
  let zoomLevel = 0;
  const webContents = {
    copyImageAt: vi.fn(),
    focus: vi.fn(),
    isDestroyed: vi.fn(() => false),
    getURL: vi.fn(() => "studio-dev://app/"),
    getZoomLevel: vi.fn(() => zoomLevel),
    getZoomFactor: vi.fn(() => 1.2 ** zoomLevel),
    setZoomLevel: vi.fn((level: number) => {
      zoomLevel = level;
    }),
    isLoadingMainFrame: vi.fn(() => false),
    on: vi.fn((eventName: string, listener: (...args: readonly unknown[]) => void) => {
      webContentsListeners.set(eventName, listener);
    }),
    once: vi.fn<(eventName: string, listener: (...args: readonly unknown[]) => void) => void>(),
    openDevTools: vi.fn(),
    reload: vi.fn(),
    replaceMisspelling: vi.fn(),
    send: vi.fn(),
    setBackgroundThrottling: vi.fn(),
    setWindowOpenHandler: vi.fn(),
  };

  const window = {
    close: vi.fn(),
    focus: vi.fn(),
    getBounds: vi.fn(() => ({ x: 0, y: 0, width: 1100, height: 780 })),
    getNormalBounds: vi.fn(() => ({ x: 0, y: 0, width: 1100, height: 780 })),
    isDestroyed: vi.fn(() => false),
    isFocused: vi.fn(() => true),
    isFullScreen: vi.fn(() => false),
    isMaximized: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    isVisible: vi.fn(() => true),
    loadURL: vi.fn(() => Promise.resolve()),
    maximize: vi.fn(),
    on: vi.fn((eventName: string, listener: (...args: readonly unknown[]) => void) => {
      windowListeners.set(eventName, listener);
    }),
    once: vi.fn((eventName: string, listener: (...args: readonly unknown[]) => void) => {
      windowListeners.set(eventName, listener);
    }),
    restore: vi.fn(),
    setBackgroundColor: vi.fn(),
    setBounds: vi.fn(),
    unmaximize: vi.fn(),
    setAutoHideCursor: vi.fn(),
    setFullScreen: vi.fn(),
    setOpacity: vi.fn(),
    setTitle: vi.fn(),
    setTitleBarOverlay: vi.fn(),
    setWindowButtonPosition: vi.fn(),
    show: vi.fn(),
    webContents,
  };

  return {
    window: window as unknown as Electron.BrowserWindow,
    getBounds: window.getBounds,
    getNormalBounds: window.getNormalBounds,
    isDestroyed: window.isDestroyed,
    isFullScreen: window.isFullScreen,
    isMaximized: window.isMaximized,
    isMinimized: window.isMinimized,
    loadURL: window.loadURL,
    maximize: window.maximize,
    openDevTools: webContents.openDevTools,
    reload: webContents.reload,
    send: webContents.send,
    setZoomLevel: webContents.setZoomLevel,
    setWindowButtonPosition: window.setWindowButtonPosition,
    setBackgroundThrottling: webContents.setBackgroundThrottling,
    setAutoHideCursor: window.setAutoHideCursor,
    setBounds: window.setBounds,
    setFullScreen: window.setFullScreen,
    setOpacity: window.setOpacity,
    unmaximize: window.unmaximize,
    webContentsListeners,
    webContentsOnce: webContents.once,
    windowListeners,
  };
}

const layerDesktopClientSettings = Layer.mock(DesktopClientSettings.DesktopClientSettings)({
  get: Effect.succeedNone,
});

const layerElectronApp = Layer.mock(ElectronApp.ElectronApp)({
  quit: Effect.void,
});

const layerDesktopAssets = Layer.succeed(DesktopAssets.DesktopAssets, {
  iconPaths: Effect.succeed({
    ico: Option.none<string>(),
    icns: Option.none<string>(),
    png: Option.none<string>(),
  }),
  resolveResourcePath: () => Effect.succeed(Option.none<string>()),
} satisfies DesktopAssets.DesktopAssets["Service"]);

const layerDesktopServerExposure = Layer.succeed(DesktopServerExposure.DesktopServerExposure, {
  getState: Effect.die("unexpected getState"),
  backendConfig: Effect.succeed({
    port: 8319,
    bindHost: "127.0.0.1",
    httpBaseUrl: new URL("http://127.0.0.1:8319"),
    tailscaleServeEnabled: false,
    tailscaleServePort: 443,
  }),
  configureFromSettings: () => Effect.die("unexpected configureFromSettings"),
  setMode: () => Effect.die("unexpected setMode"),
  setTailscaleServeEnabled: () => Effect.die("unexpected setTailscaleServeEnabled"),
  attachLocalService: () => Effect.die("unexpected attachLocalService"),
  checkTailscale: Effect.die("unexpected checkTailscale"),
  getAdvertisedEndpoints: Effect.die("unexpected getAdvertisedEndpoints"),
} satisfies DesktopServerExposure.DesktopServerExposure["Service"]);

const layerElectronMenu = Layer.succeed(ElectronMenu.ElectronMenu, {
  setApplicationMenu: () => Effect.void,
  popupTemplate: () => Effect.void,
  showContextMenu: () => Effect.succeedNone,
} satisfies ElectronMenu.ElectronMenu["Service"]);

const layerElectronTheme = Layer.succeed(ElectronTheme.ElectronTheme, {
  shouldUseDarkColors: Effect.succeed(false),
  setSource: () => Effect.void,
  onUpdated: () => Effect.void,
} satisfies ElectronTheme.ElectronTheme["Service"]);

const layerDesktopEnvironment = DesktopEnvironment.layer(environmentInput).pipe(
  Layer.provide(
    Layer.mergeAll(
      NodeServices.layer,
      DesktopConfig.layerTest({
        STUDIO_PORT: "8319",
        VITE_DEV_SERVER_URL: "http://127.0.0.1:5733",
      }),
    ),
  ),
);

const desktopWindowBoundsEquivalence = Schema.toEquivalence(
  DesktopAppSettings.DesktopWindowBoundsSchema,
);

function layerTest(input: {
  readonly window: Electron.BrowserWindow;
  readonly createCount: Ref.Ref<number>;
  readonly mainWindow: Ref.Ref<Option.Option<Electron.BrowserWindow>>;
  readonly createdWindowOptions?: Electron.BrowserWindowConstructorOptions[];
  readonly desktopSettings?: DesktopAppSettings.DesktopSettings;
  readonly mainWindowBoundsUpdates?: DesktopAppSettings.DesktopWindowBounds[];
  readonly mainWindowMaximizedUpdates?: boolean[];
  readonly mainWindowExtrasUpdates?: DesktopAppSettings.DesktopWindowPlacementExtras[];
  readonly beforeMainWindowBoundsUpdate?: (
    bounds: DesktopAppSettings.DesktopWindowBounds,
  ) => Effect.Effect<void>;
  readonly openedExternalUrls?: unknown[];
  readonly copiedTexts?: string[];
  readonly onPopupTemplate?: (input: ElectronMenu.ElectronMenuTemplateInput) => Effect.Effect<void>;
  readonly previewZoomReapplies?: number[];
  readonly onReveal?: (window: Electron.BrowserWindow) => void;
  readonly focusedWindow?: Ref.Ref<Option.Option<Electron.BrowserWindow>>;
  readonly appWindows?: readonly Electron.BrowserWindow[];
  readonly desktopState?: DesktopState.DesktopState["Service"];
}) {
  let desktopSettings = input.desktopSettings ?? DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS;
  const layerDesktopAppSettings = Layer.succeed(DesktopAppSettings.DesktopAppSettings, {
    get: Effect.sync(() => desktopSettings),
    load: Effect.sync(() => desktopSettings),
    setMainWindowBounds: (bounds, isMaximized, extras) =>
      Effect.gen(function* () {
        if (input.beforeMainWindowBoundsUpdate) {
          yield* input.beforeMainWindowBoundsUpdate(bounds);
        }
        if (extras) input.mainWindowExtrasUpdates?.push(extras);
        const changed =
          desktopSettings.mainWindowBounds === null ||
          !desktopWindowBoundsEquivalence(desktopSettings.mainWindowBounds, bounds) ||
          desktopSettings.mainWindowMaximized !== isMaximized;
        if (changed) {
          desktopSettings = {
            ...desktopSettings,
            mainWindowBounds: bounds,
            mainWindowMaximized: isMaximized,
          };
          input.mainWindowBoundsUpdates?.push(bounds);
          input.mainWindowMaximizedUpdates?.push(isMaximized);
        }
        return { settings: desktopSettings, changed };
      }),
    setProjectWindowBounds: () => Effect.die("unexpected project window bounds update"),
    setServerExposureMode: () => Effect.die("unexpected server exposure update"),
    setTailscaleServe: () => Effect.die("unexpected Tailscale Serve update"),
    setUpdateChannel: () => Effect.die("unexpected update channel change"),
    setUpdatePreferences: () => Effect.die("unexpected update preferences change"),
    setWslBackendEnabled: () => Effect.die("unexpected WSL backend toggle"),
    setWslDistro: () => Effect.die("unexpected WSL distro change"),
    setWslOnly: () => Effect.die("unexpected WSL-only toggle"),
    setLocalEnvironmentEnabled: () => Effect.die("unexpected local environment toggle"),
    applyWslWindowsFallback: Effect.die("unexpected WSL Windows fallback"),
    applyWslWindowsFallbackInMemory: Effect.die("unexpected WSL Windows fallback"),
  } satisfies DesktopAppSettings.DesktopAppSettings["Service"]);

  const layerElectronWindow = Layer.succeed(ElectronWindow.ElectronWindow, {
    create: (options) =>
      Effect.sync(() => {
        input.createdWindowOptions?.push(options);
      }).pipe(
        Effect.andThen(Ref.update(input.createCount, (count) => count + 1)),
        Effect.as(input.window),
      ),
    main: Ref.get(input.mainWindow),
    currentMainOrFirst: Ref.get(input.mainWindow),
    focusedMainOrFirst: Ref.get(input.focusedWindow ?? input.mainWindow),
    setMain: (window) => Ref.set(input.mainWindow, Option.some(window)),
    clearMain: () => Ref.set(input.mainWindow, Option.none()),
    registerSecondary: () => Effect.void,
    appWindows: input.appWindows
      ? Effect.succeed(input.appWindows)
      : Effect.map(Ref.get(input.mainWindow), (window) =>
          Option.isSome(window) ? [window.value] : [],
        ),
    appWindowForWebContents: () => Ref.get(input.mainWindow),
    prepareReveal: () => Effect.succeed(false),
    reveal: (window) => Effect.sync(() => input.onReveal?.(window)),
    sendAll: () => Effect.void,
    destroyAll: Effect.void,
    syncAllAppearance: (sync) => sync(input.window),
  } satisfies ElectronWindow.ElectronWindow["Service"]);

  return DesktopWindow.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerDesktopAssets,
        Layer.succeed(DesktopRendererHistory.DesktopRendererHistory, {
          register: () => Effect.void,
          recordMetrics: () => Effect.void,
          shutdown: Effect.void,
        }),
        layerDesktopEnvironment,
        layerDesktopAppSettings,
        layerDesktopClientSettings,
        layerDesktopServerExposure,
        input.desktopState
          ? Layer.succeed(DesktopState.DesktopState, input.desktopState)
          : DesktopState.layer,
        layerElectronApp,
        Layer.succeed(ElectronMenu.ElectronMenu, {
          setApplicationMenu: () => Effect.void,
          showContextMenu: () => Effect.succeedNone,
          popupTemplate: input.onPopupTemplate ?? (() => Effect.void),
        }),
        Layer.succeed(ElectronShell.ElectronShell, {
          openExternal: (url) =>
            Effect.sync(() => {
              input.openedExternalUrls?.push(url);
              return true;
            }),
          openSystemSettings: () => Effect.succeed(true),
          copyText: (text) =>
            Effect.sync(() => {
              input.copiedTexts?.push(text);
            }),
        } satisfies ElectronShell.ElectronShell["Service"]),
        layerElectronTheme,
        layerElectronWindow,
        Layer.mock(PreviewManager.PreviewManager)({
          getBrowserSession: () => Effect.succeed({} as Electron.Session),
          setMainWindow: () => Effect.void,
          prepareWebview: () => Effect.void,
          isBrowserPartition: (partition) => partition.startsWith("persist:studio-preview-"),
          getBrowserPartition: () => Effect.succeed("persist:studio-preview-test"),
          reapplyZoom: () =>
            Effect.sync(() => {
              input.previewZoomReapplies?.push(input.window.webContents.getZoomLevel());
            }),
        }),
      ),
    ),
  );
}

// Builds a DesktopWindow over a fake ElectronWindow whose `create` returns the
// given outcomes in order (null => simulated open failure), and whose
// currentMainOrFirst mirrors the real fallback to the first live window (the
// splash, before any main is registered). Reveal targets are recorded so tests
// can assert what activation actually surfaced.
const makeSplashScenario = (createOutcomes: readonly (Electron.BrowserWindow | null)[]) =>
  Effect.gen(function* () {
    const createdWindows = yield* Ref.make<Electron.BrowserWindow[]>([]);
    const createCalls = yield* Ref.make(0);
    const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
    const revealedWindows = yield* Ref.make<Electron.BrowserWindow[]>([]);
    const fallbackWindow = createOutcomes.find(
      (window): window is Electron.BrowserWindow => window !== null,
    );

    const currentMainOrFirst = Effect.gen(function* () {
      const registered = yield* Ref.get(mainWindow);
      if (Option.isSome(registered)) {
        return registered;
      }
      const created = yield* Ref.get(createdWindows);
      return Option.fromNullishOr(created[0] ?? null);
    });

    const electronWindowShape = {
      create: () =>
        Effect.gen(function* () {
          const index = yield* Ref.getAndUpdate(createCalls, (count) => count + 1);
          const outcome = createOutcomes[index] ?? null;
          if (outcome === null) {
            return yield* new ElectronWindow.ElectronWindowCreateError({
              options: {
                title: null,
                width: null,
                height: null,
                minWidth: null,
                minHeight: null,
                show: null,
                modal: null,
                frame: null,
                transparent: null,
                backgroundColor: null,
                webPreferences: {
                  preload: null,
                  partition: null,
                  backgroundThrottling: null,
                  sandbox: null,
                  contextIsolation: null,
                  nodeIntegration: null,
                  webviewTag: null,
                },
              },
              cause: new Error("simulated window-open failure"),
            });
          }
          yield* Ref.update(createdWindows, (windows) => [...windows, outcome]);
          return outcome;
        }),
      main: Ref.get(mainWindow),
      currentMainOrFirst,
      focusedMainOrFirst: currentMainOrFirst,
      setMain: (window) => Ref.set(mainWindow, Option.some(window)),
      clearMain: () => Ref.set(mainWindow, Option.none()),
      registerSecondary: () => Effect.void,
      appWindows: Effect.map(Ref.get(mainWindow), (window) =>
        Option.isSome(window) ? [window.value] : [],
      ),
      appWindowForWebContents: () => Ref.get(mainWindow),
      prepareReveal: () => Effect.succeed(false),
      reveal: (window) => Ref.update(revealedWindows, (windows) => [...windows, window]),
      sendAll: () => Effect.void,
      destroyAll: Effect.void,
      syncAllAppearance: (sync) => (fallbackWindow ? sync(fallbackWindow) : Effect.void),
    } satisfies ElectronWindow.ElectronWindow["Service"];

    const layer = DesktopWindow.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          layerDesktopAssets,
          Layer.succeed(DesktopRendererHistory.DesktopRendererHistory, {
            register: () => Effect.void,
            recordMetrics: () => Effect.void,
            shutdown: Effect.void,
          }),
          layerDesktopEnvironment,
          DesktopAppSettings.layerTest(),
          layerDesktopClientSettings,
          layerDesktopServerExposure,
          layerElectronApp,
          layerElectronMenu,
          Layer.succeed(ElectronShell.ElectronShell, {
            openExternal: () => Effect.succeed(true),
            openSystemSettings: () => Effect.succeed(true),
            copyText: () => Effect.void,
          } satisfies ElectronShell.ElectronShell["Service"]),
          layerElectronTheme,
          Layer.succeed(ElectronWindow.ElectronWindow, electronWindowShape),
          Layer.mock(PreviewManager.PreviewManager)({
            getBrowserSession: () => Effect.succeed({} as Electron.Session),
            setMainWindow: () => Effect.void,
            isBrowserPartition: (partition) => partition.startsWith("persist:studio-preview-"),
            getBrowserPartition: () => Effect.succeed("persist:studio-preview-test"),
          }),
        ),
      ),
    );

    return { layer, createCalls, mainWindow, revealedWindows } as const;
  });

const captureOne = DesktopSnapShotId.make("11111111-1111-4111-8111-111111111111");
const captureTwo = DesktopSnapShotId.make("22222222-2222-4222-8222-222222222222");

describe("DesktopWindow", () => {
  it.effect("shows native context menus for browser guests and sign-in popups", () =>
    Effect.gen(function* () {
      const host = makeFakeBrowserWindow();
      const popup = makeFakeBrowserWindow();
      let focusedContents: unknown = host.window.webContents;
      const makeContents = () => {
        const contents = Object.assign(new NodeEvents.EventEmitter(), {
          isDestroyed: vi.fn(() => false),
          focus: vi.fn(() => {
            focusedContents = contents;
          }),
          copyImageAt: vi.fn(),
          replaceMisspelling: vi.fn(),
        });
        return contents;
      };
      const guest = makeContents();
      const popupContents = makeContents();
      const popupWindow = { ...popup.window, webContents: popupContents };
      const menus = yield* Queue.unbounded<{
        input: ElectronMenu.ElectronMenuTemplateInput;
        focusedContents: unknown;
      }>();
      const copiedTexts: string[] = [];
      const layer = layerTest({
        window: host.window,
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
        copiedTexts,
        onPopupTemplate: (input) =>
          Queue.offer(menus, { input, focusedContents }).pipe(Effect.asVoid),
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        const attach = host.webContentsListeners.get("did-attach-webview");
        assert.isDefined(attach);
        attach({}, guest);
        attach({}, guest);
        guest.emit("did-create-window", popupWindow);
        guest.emit("did-create-window", popupWindow);

        for (const [contents, owner] of [
          [guest, host.window],
          [popupContents, popupWindow],
        ] as const) {
          const frame = { routingId: 7 } as Electron.WebFrameMain;
          const preventDefault = vi.fn();
          const params = {
            frame,
            x: 12,
            y: 34,
            misspelledWord: "helo",
            dictionarySuggestions: ["hello"],
            linkURL: "",
            mediaType: "none",
            editFlags: { canCut: false, canCopy: true, canPaste: true, canSelectAll: true },
          };
          focusedContents = host.window.webContents;
          contents.emit("context-menu", { preventDefault }, params);
          const menu = yield* Queue.take(menus);
          assert.strictEqual(menu.input.window, owner);
          assert.strictEqual(menu.input.frame, frame);
          assert.strictEqual(menu.focusedContents, contents);
          assert.equal(preventDefault.mock.calls.length, 1);
          assert.deepEqual(
            menu.input.template.filter((item) => item.role),
            [
              { role: "cut", enabled: false },
              { role: "copy", enabled: true },
              { role: "paste", enabled: true },
              { role: "selectAll", enabled: true },
            ],
          );
          const correction = menu.input.template.find((item) => item.label === "hello");
          assert.isDefined(correction?.click);
          correction.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          assert.deepEqual(contents.replaceMisspelling.mock.calls, [["hello"]]);

          contents.emit(
            "context-menu",
            { preventDefault },
            {
              ...params,
              frame: null,
              misspelledWord: "",
              dictionarySuggestions: [],
              mediaType: "image",
              linkURL: "https://example.com/image.png",
            },
          );
          const imageMenu = (yield* Queue.take(menus)).input;
          assert.isUndefined(imageMenu.frame);
          const copyImage = imageMenu.template.find((item) => item.label === "Copy Image");
          const copyLink = imageMenu.template.find((item) => item.label === "Copy Link");
          assert.isDefined(copyImage?.click);
          assert.isDefined(copyLink?.click);
          copyImage.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          copyLink.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          assert.deepEqual(contents.copyImageAt.mock.calls, [[12, 34]]);
          assert.equal(copiedTexts.at(-1), "https://example.com/image.png");

          contents.isDestroyed.mockReturnValue(true);
          correction.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          copyImage.click({} as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent);
          assert.equal(contents.replaceMisspelling.mock.calls.length, 1);
          assert.equal(contents.copyImageAt.mock.calls.length, 1);
          assert.equal(yield* Queue.size(menus), 0);
        }
      }).pipe(Effect.provide(layer));
    }),
  );

  it("leaves fullscreen before concealing a pending quit", () => {
    const fakeWindow = makeFakeBrowserWindow();

    DesktopWindow.concealPendingQuitWindow(fakeWindow.window);
    assert.deepEqual(fakeWindow.setOpacity.mock.calls, [[0]]);

    fakeWindow.setOpacity.mockClear();
    fakeWindow.isFullScreen.mockReturnValue(true);
    DesktopWindow.concealPendingQuitWindow(fakeWindow.window);
    assert.deepEqual(fakeWindow.setFullScreen.mock.calls, [[false]]);
    assert.deepEqual(fakeWindow.setOpacity.mock.calls, [[0]]);

    fakeWindow.setOpacity.mockClear();
    fakeWindow.isFullScreen.mockReturnValue(false);
    fakeWindow.isDestroyed.mockReturnValue(true);
    DesktopWindow.concealPendingQuitWindow(fakeWindow.window);
    assert.equal(fakeWindow.setOpacity.mock.calls.length, 0);
  });

  it("restores bounds only when the window fits within a connected display", () => {
    const persistedBounds = { x: 2040, y: 80, width: 1320, height: 880 };
    const displays = [
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: 1920, y: 0, width: 2560, height: 1440 },
    ].map((bounds) => WindowPlacement.toConnectedDisplay({ bounds }));
    const saved = { bounds: persistedBounds, display: null, fullScreen: false };

    assert.deepEqual(WindowPlacement.resolveWindowPlacement(saved, displays), {
      kind: "saved",
      bounds: persistedBounds,
      savedDisplayMissing: false,
    });
    assert.deepEqual(WindowPlacement.resolveWindowPlacement(saved, [displays[0]!]), {
      kind: "default",
      savedDisplayMissing: false,
    });
  });

  it("recognizes only same-origin renderer navigations", () => {
    assert.isTrue(
      DesktopWindow.isSameOriginRendererNavigation({
        applicationUrl: "studio://app/",
        navigationUrl: "studio://app/settings/connections",
      }),
    );
    assert.isFalse(
      DesktopWindow.isSameOriginRendererNavigation({
        applicationUrl: "studio://app/",
        navigationUrl: "https://accounts.microsoft.com/oauth",
      }),
    );
    assert.isFalse(
      DesktopWindow.isSameOriginRendererNavigation({
        applicationUrl: "studio://app/",
        navigationUrl: "not a url",
      }),
    );
    for (const navigationUrl of [
      "file:///etc/passwd",
      "data:text/html,hello",
      "javascript:alert(1)",
      "other://app/",
      "studio://other/",
    ]) {
      assert.isFalse(
        DesktopWindow.isSameOriginRendererNavigation({
          applicationUrl: "studio://app/",
          navigationUrl,
        }),
        navigationUrl,
      );
    }
    assert.isTrue(
      DesktopWindow.isSameOriginRendererNavigation({
        applicationUrl: "http://127.0.0.1:5733/",
        navigationUrl: "http://127.0.0.1:5733/settings",
      }),
    );
    assert.isFalse(
      DesktopWindow.isSameOriginRendererNavigation({
        applicationUrl: "http://127.0.0.1:5733/",
        navigationUrl: "http://127.0.0.1:5734/",
      }),
    );
  });

  it.effect("does not open a development window until the backend is ready", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const createdWindowOptions: Electron.BrowserWindowConstructorOptions[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        createdWindowOptions,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.activate;
        assert.equal(yield* Ref.get(createCount), 0);

        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        assert.equal(yield* Ref.get(createCount), 1);
        assert.equal(createdWindowOptions[0]?.width, 1100);
        assert.equal(createdWindowOptions[0]?.height, 780);
        assert.isUndefined(createdWindowOptions[0]?.x);
        assert.isUndefined(createdWindowOptions[0]?.y);
        assert.isTrue(createdWindowOptions[0]?.disableAutoHideCursor);
        assert.isFalse(createdWindowOptions[0]?.webPreferences?.backgroundThrottling);
        assert.deepEqual(fakeWindow.setAutoHideCursor.mock.calls, [[false]]);
        assert.deepEqual(fakeWindow.loadURL.mock.calls[0], ["studio-dev://app/"]);
        assert.equal(fakeWindow.openDevTools.mock.calls.length, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect(
    "opens and reopens the window without backend readiness when local execution is disabled",
    () =>
      Effect.gen(function* () {
        const fakeWindow = makeFakeBrowserWindow();
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const layer = layerTest({
          window: fakeWindow.window,
          createCount,
          mainWindow,
          createdWindowOptions: [],
          desktopSettings: {
            ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
            localEnvironmentEnabled: false,
          },
        });
        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.createMainIfBackendReady;
          assert.equal(yield* Ref.get(createCount), 1);
          yield* Ref.set(mainWindow, Option.none());
          yield* desktopWindow.activate;
          assert.equal(yield* Ref.get(createCount), 2);
          yield* Ref.set(mainWindow, Option.none());
          yield* desktopWindow.dispatchMenuAction("new-thread");
          assert.equal(yield* Ref.get(createCount), 3);
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("blocks only repeated Cmd+W input before it reaches the native window menu", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const beforeInput = fakeWindow.webContentsListeners.get("before-input-event");
        if (!beforeInput) {
          return yield* Effect.die("before-input-event listener was not registered");
        }

        let prevented = false;
        const event = { preventDefault: () => (prevented = true) };
        const input = {
          type: "keyDown",
          isAutoRepeat: true,
          key: "W",
          meta: true,
          control: false,
          alt: false,
          shift: false,
        };
        beforeInput(event, input);
        assert.isTrue(prevented);

        prevented = false;
        beforeInput(event, { ...input, isAutoRepeat: false });
        assert.isFalse(prevented);

        prevented = false;
        beforeInput(event, { ...input, meta: false });
        assert.isFalse(prevented);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("forwards native trackpad release to the renderer", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const send = vi.spyOn(fakeWindow.window.webContents, "send");
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({ window: fakeWindow.window, createCount, mainWindow });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        const onInput = fakeWindow.webContentsListeners.get("input-event");
        if (!onInput) return yield* Effect.die("input-event listener was not registered");
        onInput({}, { type: "gestureScrollUpdate" });
        assert.notInclude(
          send.mock.calls.map(([channel]) => channel),
          TRACKPAD_SCROLL_END_CHANNEL,
        );
        onInput({}, { type: "gestureScrollEnd" });
        assert.isTrue(send.mock.calls.some(([channel]) => channel === TRACKPAD_SCROLL_END_CHANNEL));
      }).pipe(Effect.provide(layer));
    }),
  );

  // Chromium hands the main window's zoom level down to embedded preview
  // guests, so every app zoom has to put the preview browser back at its own
  // zoom or zooming the UI drags the previewed page with it.
  it.effect("restores the preview browser's own zoom after zooming the app", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const previewZoomReapplies: number[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        previewZoomReapplies,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        yield* desktopWindow.zoomMain("out");
        yield* desktopWindow.zoomMain("out");
        yield* desktopWindow.zoomMain("in");
        yield* desktopWindow.zoomMain("reset");

        assert.deepEqual(
          fakeWindow.setZoomLevel.mock.calls.map(([level]) => level),
          [-0.5, -1, -0.5, 0],
        );
        // Recorded after the window level moved, so the preview is put back at
        // its own zoom on every step rather than left on the inherited one.
        assert.deepEqual(previewZoomReapplies, [-0.5, -1, -0.5, 0]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("keeps macOS window buttons centered when zooming and leaving fullscreen", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({ window: fakeWindow.window, createCount, mainWindow });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        for (const direction of ["in", "in", "out", "reset", "out"] as const) {
          yield* desktopWindow.zoomMain(direction);
          const position = fakeWindow.setWindowButtonPosition.mock.lastCall?.[0];
          assert.isDefined(position);
          // The 14-point native buttons should share the zoomed 44px header's center.
          const headerCenter = 22 * fakeWindow.window.webContents.getZoomFactor();
          assert.isAtMost(Math.abs(position.y + 7 - headerCenter), 0.5);
          assert.equal(position.x, 16);
        }

        fakeWindow.isFullScreen.mockReturnValue(true);
        fakeWindow.setWindowButtonPosition.mockClear();
        yield* desktopWindow.zoomMain("reset");
        assert.equal(fakeWindow.setWindowButtonPosition.mock.calls.length, 0);

        fakeWindow.isFullScreen.mockReturnValue(false);
        fakeWindow.getBounds.mockReturnValue({ x: 1700, y: 90, width: 1400, height: 900 });
        fakeWindow.windowListeners.get("leave-full-screen")?.();
        assert.deepEqual(fakeWindow.setWindowButtonPosition.mock.lastCall, [{ x: 16, y: 15 }]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("uses the persisted main window bounds when opening the window", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const createdWindowOptions: Electron.BrowserWindowConstructorOptions[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        createdWindowOptions,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: { x: 120, y: 80, width: 1320, height: 880 },
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        assert.equal(createdWindowOptions[0]?.width, 1320);
        assert.equal(createdWindowOptions[0]?.height, 880);
        assert.equal(createdWindowOptions[0]?.x, 120);
        assert.equal(createdWindowOptions[0]?.y, 80);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("restores the persisted maximized state", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: { x: 120, y: 80, width: 1320, height: 880 },
          mainWindowMaximized: true,
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        assert.equal(fakeWindow.maximize.mock.calls.length, 0);
        const readyToShow = fakeWindow.windowListeners.get("ready-to-show");
        if (!readyToShow) {
          return yield* Effect.die("window ready-to-show listener was not registered");
        }
        fakeWindow.maximize.mockImplementation(() => {
          fakeWindow.isMaximized.mockReturnValue(true);
        });
        readyToShow();
        assert.equal(fakeWindow.maximize.mock.calls.length, 1);
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        // Held, so it is not asked again after the reveal.
        assert.equal(fakeWindow.maximize.mock.calls.length, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("asks again for a maximize dropped before the window was on screen", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.maximize.mockImplementation(() => {
        if (fakeWindow.maximize.mock.calls.length >= 2) {
          fakeWindow.isMaximized.mockReturnValue(true);
          fakeWindow.windowListeners.get("maximize")?.();
        }
      });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: { x: 120, y: 80, width: 1320, height: 880 },
          mainWindowMaximized: true,
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        // The hidden window ignores the first maximize.
        fakeWindow.windowListeners.get("ready-to-show")?.();
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        assert.equal(fakeWindow.maximize.mock.calls.length, 2);
      }).pipe(Effect.provide(layer));
    }),
  );

  // M4's arrangement: built-in, a DELL to its right, a Studio Display to its
  // upper left. Ids are the macOS display ids Electron reports.
  const m4Displays = [
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 1512, height: 982 },
      workArea: { x: 0, y: 34, width: 1512, height: 898 },
    },
    {
      id: 2,
      bounds: { x: 1512, y: 0, width: 1920, height: 1080 },
      workArea: { x: 1512, y: 0, width: 1920, height: 1080 },
    },
    {
      id: 3,
      bounds: { x: -2048, y: -281, width: 2048, height: 1152 },
      workArea: { x: -2048, y: -281, width: 2048, height: 1152 },
    },
  ];
  const asElectronDisplays = (displays: typeof m4Displays) =>
    displays as unknown as Electron.Display[];

  it.effect("reopens full screen on the monitor it was full screen on", () =>
    Effect.gen(function* () {
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(asElectronDisplays(m4Displays));
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const createdWindowOptions: Electron.BrowserWindowConstructorOptions[] = [];
      const mainWindowExtrasUpdates: DesktopAppSettings.DesktopWindowPlacementExtras[] = [];
      const callOrder: string[] = [];
      fakeWindow.setFullScreen.mockImplementation(() => {
        callOrder.push("setFullScreen");
      });
      // Restored into full screen: isFullScreen follows setFullScreen.
      fakeWindow.isFullScreen.mockImplementation(() => callOrder.includes("setFullScreen"));
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        createdWindowOptions,
        mainWindowExtrasUpdates,
        onReveal: () => {
          callOrder.push("reveal");
        },
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          // Normal bounds on the built-in display, full screen on the Studio Display.
          mainWindowBounds: { x: 0, y: 34, width: 1100, height: 780 },
          mainWindowFullScreen: true,
          mainWindowDisplay: { id: 3, bounds: m4Displays[2]!.bounds },
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        const options = createdWindowOptions[0]!;
        const createdBounds = {
          x: options.x!,
          y: options.y!,
          width: options.width!,
          height: options.height!,
        };
        fakeWindow.getNormalBounds.mockReturnValue(createdBounds);
        assert.isTrue(
          WindowPlacement.windowFitsWithinDisplay(
            { x: options.x!, y: options.y!, width: options.width!, height: options.height! },
            m4Displays[2]!.bounds,
          ),
        );
        assert.equal(fakeWindow.setFullScreen.mock.calls.length, 0);
        fakeWindow.windowListeners.get("ready-to-show")?.();
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        // Full screen only after the window is revealed.
        assert.deepEqual(callOrder, ["reveal", "setFullScreen"]);
        assert.deepEqual(fakeWindow.setFullScreen.mock.calls, [[true]]);

        // Leaving the restored full screen is the user's choice and is saved,
        // although the normal bounds did not change.
        fakeWindow.isFullScreen.mockReturnValue(false);
        fakeWindow.getBounds.mockReturnValue({ ...createdBounds });
        fakeWindow.windowListeners.get("leave-full-screen")?.();
        yield* desktopWindow.flushMainWindowBounds;
        assert.equal(mainWindowExtrasUpdates.at(-1)?.fullScreen, false);
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  it.effect("moves the window to its saved monitor when that monitor appears late", () =>
    Effect.gen(function* () {
      // Only the built-in display at launch; the DELL wakes up afterwards.
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(
        asElectronDisplays([m4Displays[0]!]),
      );
      vi.mocked(Electron.screen.on).mockClear();
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const createdWindowOptions: Electron.BrowserWindowConstructorOptions[] = [];
      const savedBounds = { x: 1683, y: 85, width: 1585, height: 898 };
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        createdWindowOptions,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: savedBounds,
          mainWindowFullScreen: true,
          mainWindowDisplay: { id: 2, bounds: m4Displays[1]!.bounds },
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        assert.isUndefined(createdWindowOptions[0]?.x);
        const screenCalls = (calls: unknown) => calls as readonly [string, () => void][];
        const displayAdded = screenCalls(vi.mocked(Electron.screen.on).mock.calls).find(
          ([eventName]) => eventName === "display-added",
        )?.[1];
        if (!displayAdded) {
          return yield* Effect.die("display-added listener was not registered");
        }
        fakeWindow.windowListeners.get("ready-to-show")?.();
        // A pre-show maximize can be dropped, and the window may emit resize
        // while the window manager is still applying the fallback maximize.
        fakeWindow.windowListeners.get("resize")?.();
        vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(asElectronDisplays(m4Displays));
        displayAdded();
        assert.deepEqual(fakeWindow.setBounds.mock.calls, [[savedBounds]]);
        assert.isTrue(
          screenCalls(vi.mocked(Electron.screen.removeListener).mock.calls).some(
            ([eventName]) => eventName === "display-added",
          ),
        );
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  it.effect("saves full screen and the monitor it is on", () =>
    Effect.gen(function* () {
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(asElectronDisplays(m4Displays));
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.getNormalBounds.mockReturnValue({ x: 1700, y: 90, width: 1400, height: 900 });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowExtrasUpdates: DesktopAppSettings.DesktopWindowPlacementExtras[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowExtrasUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        // Full screen on the Studio Display while the normal bounds stay on the DELL.
        fakeWindow.isFullScreen.mockReturnValue(true);
        fakeWindow.getBounds.mockReturnValue(m4Displays[2]!.bounds);
        fakeWindow.windowListeners.get("enter-full-screen")?.();
        yield* desktopWindow.flushMainWindowBounds;
        assert.deepEqual(mainWindowExtrasUpdates.at(-1), {
          fullScreen: true,
          display: { id: 3, bounds: m4Displays[2]!.bounds },
        });

        fakeWindow.isFullScreen.mockReturnValue(false);
        fakeWindow.getBounds.mockReturnValue({ x: 1700, y: 90, width: 1400, height: 900 });
        fakeWindow.windowListeners.get("leave-full-screen")?.();
        yield* desktopWindow.flushMainWindowBounds;
        assert.deepEqual(mainWindowExtrasUpdates.at(-1), {
          fullScreen: false,
          display: { id: 2, bounds: m4Displays[1]!.bounds },
        });
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  it.effect("saves a full-screen window moved to another monitor after an adjusted restore", () =>
    Effect.gen(function* () {
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(asElectronDisplays(m4Displays));
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const createdWindowOptions: Electron.BrowserWindowConstructorOptions[] = [];
      const mainWindowExtrasUpdates: DesktopAppSettings.DesktopWindowPlacementExtras[] = [];
      let fullScreen = false;
      fakeWindow.setFullScreen.mockImplementation((value: boolean) => {
        fullScreen = value;
      });
      fakeWindow.isFullScreen.mockImplementation(() => fullScreen);
      // Like Electron, the window starts at the bounds it was created with.
      const createdBounds = () => {
        const options = createdWindowOptions[0]!;
        return { x: options.x!, y: options.y!, width: options.width!, height: options.height! };
      };
      fakeWindow.getNormalBounds.mockImplementation(createdBounds);
      fakeWindow.getBounds.mockImplementation(createdBounds);
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        createdWindowOptions,
        mainWindowExtrasUpdates,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          // Normal bounds on the Studio Display, full screen on the built-in one.
          mainWindowBounds: { x: -1574, y: -79, width: 1100, height: 780 },
          mainWindowFullScreen: true,
          mainWindowDisplay: { id: 1, bounds: m4Displays[0]!.bounds },
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        // Restored onto the built-in display, the monitor it was full screen on.
        assert.isTrue(
          WindowPlacement.windowFitsWithinDisplay(createdBounds(), m4Displays[0]!.bounds),
        );
        fakeWindow.windowListeners.get("ready-to-show")?.();
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        assert.isTrue(fullScreen);
        fakeWindow.getBounds.mockReturnValue(m4Displays[0]!.bounds);
        fakeWindow.windowListeners.get("enter-full-screen")?.();
        yield* desktopWindow.flushMainWindowBounds;
        // Restoring is not a change to save.
        assert.deepEqual(mainWindowExtrasUpdates, []);

        // The user moves the full-screen window to the Studio Display; only the
        // monitor changes, the normal bounds stay where they were.
        fakeWindow.getBounds.mockReturnValue(m4Displays[2]!.bounds);
        fakeWindow.windowListeners.get("move")?.();
        yield* desktopWindow.flushMainWindowBounds;
        assert.deepEqual(mainWindowExtrasUpdates.at(-1), {
          fullScreen: true,
          display: { id: 3, bounds: m4Displays[2]!.bounds },
        });
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  // The M4 after the November 14 update restart: macOS renumbered the
  // displays, so the saved id 3 (the DELL then) is now the Studio Display.
  const relaunchDisplays = [
    m4Displays[0]!,
    { ...m4Displays[2]!, id: 3 },
    { ...m4Displays[1]!, id: 5 },
  ];
  const relaunchSettings: DesktopAppSettings.DesktopSettings = {
    ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
    // Normal bounds on the Studio Display, full screen on the DELL.
    mainWindowBounds: { x: -1724, y: -114, width: 1400, height: 850 },
    mainWindowFullScreen: true,
    mainWindowDisplay: { id: 3, bounds: { x: 1512, y: 0, width: 1920, height: 1080 } },
  };

  it.effect(
    "asks for full screen again when macOS drops the request after an update relaunch",
    () =>
      Effect.gen(function* () {
        vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(
          asElectronDisplays(relaunchDisplays),
        );
        const fakeWindow = makeFakeBrowserWindow();
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const createdWindowOptions: Electron.BrowserWindowConstructorOptions[] = [];
        const mainWindowExtrasUpdates: DesktopAppSettings.DesktopWindowPlacementExtras[] = [];
        let fullScreen = false;
        // macOS ignores the first request while the relaunched app activates.
        fakeWindow.setFullScreen.mockImplementation((value: boolean) => {
          if (fakeWindow.setFullScreen.mock.calls.length > 1) fullScreen = value;
        });
        fakeWindow.isFullScreen.mockImplementation(() => fullScreen);
        const createdBounds = () => {
          const options = createdWindowOptions[0]!;
          return { x: options.x!, y: options.y!, width: options.width!, height: options.height! };
        };
        fakeWindow.getNormalBounds.mockImplementation(createdBounds);
        fakeWindow.getBounds.mockImplementation(createdBounds);
        const layer = layerTest({
          window: fakeWindow.window,
          createCount,
          mainWindow,
          createdWindowOptions,
          mainWindowExtrasUpdates,
          desktopSettings: relaunchSettings,
        });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
          // Opened on the DELL, found by its bounds under its new id.
          assert.isTrue(
            WindowPlacement.windowFitsWithinDisplay(createdBounds(), relaunchDisplays[2]!.bounds),
          );
          fakeWindow.windowListeners.get("ready-to-show")?.();
          yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
          assert.equal(fakeWindow.setFullScreen.mock.calls.length, 1);
          assert.isFalse(fullScreen);

          // A resize while the request is pending is not saved as windowed.
          fakeWindow.windowListeners.get("resize")?.();
          yield* TestClock.adjust(200);
          yield* desktopWindow.flushMainWindowBounds;
          assert.deepEqual(mainWindowExtrasUpdates, []);

          yield* TestClock.adjust(100);
          assert.equal(fakeWindow.setFullScreen.mock.calls.length, 2);
          assert.isTrue(fullScreen);
          fakeWindow.getBounds.mockReturnValue(relaunchDisplays[2]!.bounds);
          fakeWindow.windowListeners.get("enter-full-screen")?.();
          yield* TestClock.adjust(10_000);
          assert.equal(fakeWindow.setFullScreen.mock.calls.length, 2);
          yield* desktopWindow.flushMainWindowBounds;
          // Restoring is not a change; the saved placement stays as it was.
          assert.deepEqual(mainWindowExtrasUpdates, []);
        }).pipe(Effect.provide(layer));
      }).pipe(
        Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
      ),
  );

  it.effect("stops asking for full screen once the user leaves it", () =>
    Effect.gen(function* () {
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(
        asElectronDisplays(relaunchDisplays),
      );
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        desktopSettings: relaunchSettings,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        fakeWindow.windowListeners.get("ready-to-show")?.();
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        assert.equal(fakeWindow.setFullScreen.mock.calls.length, 1);
        fakeWindow.windowListeners.get("leave-full-screen")?.();
        yield* TestClock.adjust(10_000);
        assert.equal(fakeWindow.setFullScreen.mock.calls.length, 1);
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  it.effect("gives up asking for full screen after the last retry", () =>
    Effect.gen(function* () {
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(
        asElectronDisplays(relaunchDisplays),
      );
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        desktopSettings: relaunchSettings,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        fakeWindow.windowListeners.get("ready-to-show")?.();
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        yield* TestClock.adjust(60_000);
        assert.equal(
          fakeWindow.setFullScreen.mock.calls.length,
          1 + DesktopWindow.FULL_SCREEN_RESTORE_RETRY_DELAYS_MS.length,
        );
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  // M5 after an update restart: full screen on the external monitor, which is
  // not listed at launch (unplugged or asleep).
  const fullScreenOnMissingMonitor: DesktopAppSettings.DesktopSettings = {
    ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
    mainWindowBounds: { x: -1574, y: 86, width: 1100, height: 780 },
    mainWindowFullScreen: true,
    mainWindowDisplay: { id: 3, bounds: { x: -2048, y: -115, width: 2048, height: 1152 } },
  };
  const screenListener = (eventName: string) =>
    (
      vi.mocked(Electron.screen.on).mock.calls as unknown as readonly [string, () => void][]
    ).findLast(([name]) => name === eventName)?.[1];

  it.effect("opens maximized while the saved full-screen monitor is missing", () =>
    Effect.gen(function* () {
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(
        asElectronDisplays([m4Displays[0]!]),
      );
      vi.mocked(Electron.screen.on).mockClear();
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.maximize.mockImplementation(() => {
        fakeWindow.isMaximized.mockReturnValue(true);
      });
      fakeWindow.unmaximize.mockImplementation(() => {
        fakeWindow.isMaximized.mockReturnValue(false);
      });
      fakeWindow.setFullScreen.mockImplementation((value: boolean) => {
        fakeWindow.isFullScreen.mockReturnValue(value);
      });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowExtrasUpdates: DesktopAppSettings.DesktopWindowPlacementExtras[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowExtrasUpdates,
        desktopSettings: fullScreenOnMissingMonitor,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        fakeWindow.windowListeners.get("ready-to-show")?.();
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        assert.equal(fakeWindow.maximize.mock.calls.length, 1);
        assert.equal(fakeWindow.setFullScreen.mock.calls.length, 0);

        // The maximize the app made is not the user's: full screen stays saved.
        fakeWindow.windowListeners.get("maximize")?.();
        fakeWindow.windowListeners.get("resize")?.();
        yield* TestClock.adjust(2_000);
        yield* desktopWindow.flushMainWindowBounds;
        assert.deepEqual(mainWindowExtrasUpdates, []);

        // The monitor wakes and reports its size: back there, in full screen,
        // and not left maximized under it (it was not maximized before).
        const metricsChanged = screenListener("display-metrics-changed");
        if (!metricsChanged) {
          return yield* Effect.die("display-metrics-changed listener was not registered");
        }
        vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(asElectronDisplays(m4Displays));
        metricsChanged();
        assert.equal(fakeWindow.unmaximize.mock.calls.length, 1);
        assert.equal(fakeWindow.setBounds.mock.calls.length, 1);
        assert.equal(fakeWindow.maximize.mock.calls.length, 1);
        assert.deepEqual(fakeWindow.setFullScreen.mock.calls, [[true]]);
        yield* desktopWindow.flushMainWindowBounds;
        assert.equal(mainWindowExtrasUpdates.at(-1)?.fullScreen, true);
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  it.effect("settles and restores placement when maximize is ignored", () =>
    Effect.gen(function* () {
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(
        asElectronDisplays([m4Displays[0]!]),
      );
      vi.mocked(Electron.screen.on).mockClear();
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.getBounds.mockReturnValue({ x: 40, y: 50, width: 900, height: 700 });
      fakeWindow.getNormalBounds.mockReturnValue({ x: 40, y: 50, width: 900, height: 700 });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const mainWindowMaximizedUpdates: boolean[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        desktopSettings: fullScreenOnMissingMonitor,
        mainWindowBoundsUpdates,
        mainWindowMaximizedUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        fakeWindow.windowListeners.get("ready-to-show")?.();
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        assert.isFalse(fakeWindow.isMaximized());

        yield* TestClock.adjust(1_500);
        fakeWindow.getBounds.mockReturnValue({ x: 80, y: 90, width: 960, height: 720 });
        fakeWindow.getNormalBounds.mockReturnValue({ x: 80, y: 90, width: 960, height: 720 });
        fakeWindow.windowListeners.get("move")?.();
        yield* TestClock.adjust(500);
        yield* Effect.promise(() => Promise.resolve());

        assert.deepEqual(mainWindowBoundsUpdates.at(-1), { x: 80, y: 90, width: 960, height: 720 });
        assert.equal(mainWindowMaximizedUpdates.at(-1), false);
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  it.effect("saves placement after the saved display arrives during fallback maximize settle", () =>
    Effect.gen(function* () {
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(
        asElectronDisplays([m4Displays[0]!]),
      );
      vi.mocked(Electron.screen.on).mockClear();
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.maximize.mockImplementation(() => {
        fakeWindow.isMaximized.mockReturnValue(false);
      });
      fakeWindow.unmaximize.mockImplementation(() => {
        fakeWindow.isMaximized.mockReturnValue(false);
      });
      fakeWindow.setBounds.mockImplementation((bounds) => {
        fakeWindow.getBounds.mockReturnValue(bounds);
      });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        desktopSettings: fullScreenOnMissingMonitor,
        mainWindowBoundsUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        fakeWindow.windowListeners.get("ready-to-show")?.();
        vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(asElectronDisplays(m4Displays));
        const displayAdded = (
          vi.mocked(Electron.screen.on).mock.calls as unknown as readonly [string, () => void][]
        ).find(([name]) => name === "display-added")?.[1];
        if (!displayAdded) return yield* Effect.die("display-added listener was not registered");
        displayAdded();

        fakeWindow.getBounds.mockReturnValue({ x: 220, y: 160, width: 1000, height: 800 });
        fakeWindow.windowListeners.get("move")?.();
        yield* TestClock.adjust(500);
        yield* Effect.promise(() => Promise.resolve());
        assert.deepEqual(mainWindowBoundsUpdates.at(-1), {
          x: 220,
          y: 160,
          width: 1000,
          height: 800,
        });
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  it.effect("saves a maximized window that enters full screen as maximized", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowMaximizedUpdates: boolean[] = [];
      const mainWindowExtrasUpdates: DesktopAppSettings.DesktopWindowPlacementExtras[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowMaximizedUpdates,
        mainWindowExtrasUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        fakeWindow.isMaximized.mockReturnValue(true);
        fakeWindow.windowListeners.get("maximize")?.();
        // Native full-screen entry can unmaximize and resize before Electron
        // emits enter-full-screen.
        fakeWindow.isMaximized.mockReturnValue(false);
        fakeWindow.windowListeners.get("unmaximize")?.();
        fakeWindow.windowListeners.get("resize")?.();
        fakeWindow.isFullScreen.mockReturnValue(true);
        fakeWindow.windowListeners.get("enter-full-screen")?.();
        yield* desktopWindow.flushMainWindowBounds;
        assert.deepEqual(mainWindowMaximizedUpdates, [true]);
        assert.equal(mainWindowExtrasUpdates.at(-1)?.fullScreen, true);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("saves nothing while a quit is under way, and again once an install fails", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.getBounds.mockReturnValue({ x: 100, y: 100, width: 1200, height: 800 });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const desktopState = yield* Effect.provide(DesktopState.DesktopState, DesktopState.layer);
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
        desktopState,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        // The quit flushes first, then sets nothing else in stone.
        yield* Ref.set(desktopState.quitting, true);
        yield* desktopWindow.flushMainWindowBounds;
        assert.equal(mainWindowBoundsUpdates.length, 1);

        // On the way out the window leaves full screen and closes.
        fakeWindow.getBounds.mockReturnValue({ x: 0, y: 0, width: 1000, height: 700 });
        fakeWindow.windowListeners.get("leave-full-screen")?.();
        fakeWindow.windowListeners.get("resize")?.();
        fakeWindow.windowListeners.get("close")?.();
        yield* TestClock.adjust(2_000);
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        assert.equal(mainWindowBoundsUpdates.length, 1);

        // An install that did not quit hands the window back to the user.
        yield* Ref.set(desktopState.quitting, false);
        fakeWindow.windowListeners.get("resize")?.();
        yield* TestClock.adjust(2_000);
        yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
        assert.deepEqual(mainWindowBoundsUpdates.at(-1), { x: 0, y: 0, width: 1000, height: 700 });
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("keeps the saved monitor when it disconnects and macOS moves the window", () =>
    Effect.gen(function* () {
      vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(asElectronDisplays(m4Displays));
      vi.mocked(Electron.screen.on).mockClear();
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowExtrasUpdates: DesktopAppSettings.DesktopWindowPlacementExtras[] = [];
      const studioBounds = { x: -1800, y: -200, width: 1400, height: 900 };
      fakeWindow.getBounds.mockReturnValue(studioBounds);
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowExtrasUpdates,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: studioBounds,
          mainWindowDisplay: { id: 3, bounds: m4Displays[2]!.bounds },
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        const screenCalls = (calls: unknown) =>
          calls as readonly [string, (event: unknown, display: Electron.Display) => void][];
        const displayRemoved = screenCalls(vi.mocked(Electron.screen.on).mock.calls).find(
          ([eventName]) => eventName === "display-removed",
        )?.[1];
        if (!displayRemoved) {
          return yield* Effect.die("display-removed listener was not registered");
        }

        // The Studio Display sleeps; macOS parks the window on the built-in one.
        const remaining = [m4Displays[0]!, m4Displays[1]!];
        vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(asElectronDisplays(remaining));
        displayRemoved({}, m4Displays[2] as unknown as Electron.Display);
        const parked = { x: 206, y: 92, width: 1100, height: 780 };
        fakeWindow.getBounds.mockReturnValue(parked);
        fakeWindow.windowListeners.get("move")?.();
        yield* TestClock.adjust(2500);
        // macOS can finish the move in a later step; the settle restarts.
        const settled = { ...parked, y: 118 };
        fakeWindow.getBounds.mockReturnValue(settled);
        fakeWindow.windowListeners.get("resize")?.();
        yield* TestClock.adjust(3000);
        yield* desktopWindow.flushMainWindowBounds;
        assert.deepEqual(mainWindowExtrasUpdates, []);
        // Where macOS left it is the baseline, not a change to save.
        fakeWindow.windowListeners.get("move")?.();
        yield* TestClock.adjust(500);
        assert.deepEqual(mainWindowExtrasUpdates, []);

        // Afterwards the user moves the window themselves; that is saved.
        fakeWindow.getBounds.mockReturnValue({ ...settled, x: 300 });
        fakeWindow.windowListeners.get("move")?.();
        yield* desktopWindow.flushMainWindowBounds;
        assert.deepEqual(mainWindowExtrasUpdates.at(-1), {
          fullScreen: false,
          display: { id: 1, bounds: m4Displays[0]!.bounds },
        });
      }).pipe(Effect.provide(layer));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
    ),
  );

  it.effect(
    "keeps the saved monitor when macOS moves the window before reporting the removal",
    () =>
      Effect.gen(function* () {
        vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(asElectronDisplays(m4Displays));
        const fakeWindow = makeFakeBrowserWindow();
        const createCount = yield* Ref.make(0);
        const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
        const mainWindowExtrasUpdates: DesktopAppSettings.DesktopWindowPlacementExtras[] = [];
        const studioBounds = { x: -1800, y: -200, width: 1400, height: 900 };
        fakeWindow.getBounds.mockReturnValue(studioBounds);
        const layer = layerTest({
          window: fakeWindow.window,
          createCount,
          mainWindow,
          mainWindowExtrasUpdates,
          desktopSettings: {
            ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
            mainWindowBounds: studioBounds,
            mainWindowDisplay: { id: 3, bounds: m4Displays[2]!.bounds },
          },
        });

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;
          yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
          // The Studio Display is gone and the window parked; no event yet.
          vi.mocked(Electron.screen.getAllDisplays).mockReturnValue(
            asElectronDisplays([m4Displays[0]!, m4Displays[1]!]),
          );
          const parked = { x: 206, y: 92, width: 1100, height: 780 };
          fakeWindow.getBounds.mockReturnValue(parked);
          fakeWindow.windowListeners.get("move")?.();
          yield* TestClock.adjust(500);
          yield* TestClock.adjust(3000);
          yield* desktopWindow.flushMainWindowBounds;
          assert.deepEqual(mainWindowExtrasUpdates, []);

          fakeWindow.getBounds.mockReturnValue({ ...parked, x: 300 });
          fakeWindow.windowListeners.get("move")?.();
          yield* desktopWindow.flushMainWindowBounds;
          assert.deepEqual(mainWindowExtrasUpdates.at(-1)?.display?.id, 1);
        }).pipe(Effect.provide(layer));
      }).pipe(
        Effect.ensuring(Effect.sync(() => vi.mocked(Electron.screen.getAllDisplays).mockReset())),
      ),
  );

  // The window boots hidden with throttling disabled so first paint runs at
  // full speed; the first reveal must hand it back to normal hidden-window
  // throttling or a minimized window stays expensive forever.
  it.effect("re-enables background throttling on first reveal", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        assert.equal(fakeWindow.setBackgroundThrottling.mock.calls.length, 0);
        const readyToShow = fakeWindow.windowListeners.get("ready-to-show");
        if (!readyToShow) {
          return yield* Effect.die("window ready-to-show listener was not registered");
        }
        readyToShow();
        assert.deepEqual(fakeWindow.setBackgroundThrottling.mock.calls, [[true]]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("debounces move and resize bounds updates", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const move = fakeWindow.windowListeners.get("move");
        const resize = fakeWindow.windowListeners.get("resize");
        if (!move || !resize) {
          return yield* Effect.die("window bounds listeners were not registered");
        }

        fakeWindow.getBounds.mockReturnValue({ x: 120, y: 80, width: 1280, height: 840 });
        move();
        yield* TestClock.adjust(250);

        fakeWindow.getBounds.mockReturnValue({ x: 160, y: 100, width: 1360, height: 900 });
        resize();
        yield* TestClock.adjust(499);
        assert.deepEqual(mainWindowBoundsUpdates, []);

        yield* TestClock.adjust(1);
        yield* Effect.promise(() => Promise.resolve());
        assert.deepEqual(mainWindowBoundsUpdates, [{ x: 160, y: 100, width: 1360, height: 900 }]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("persists normal bounds and state for a maximized window", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.isMaximized.mockReturnValue(true);
      fakeWindow.getBounds.mockReturnValue({ x: 0, y: 0, width: 1920, height: 1080 });
      fakeWindow.getNormalBounds.mockReturnValue({ x: 220, y: 140, width: 1380, height: 920 });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const mainWindowMaximizedUpdates: boolean[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
        mainWindowMaximizedUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const close = fakeWindow.windowListeners.get("close");
        if (!close) {
          return yield* Effect.die("window close listener was not registered");
        }
        close();
        yield* Effect.promise(() => Promise.resolve());

        assert.deepEqual(mainWindowBoundsUpdates, [{ x: 220, y: 140, width: 1380, height: 920 }]);
        assert.deepEqual(mainWindowMaximizedUpdates, [true]);
        assert.equal(fakeWindow.getNormalBounds.mock.calls.length, 1);
        assert.equal(fakeWindow.getBounds.mock.calls.length, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("persists normal bounds and state from the native maximize event", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const mainWindowMaximizedUpdates: boolean[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
        mainWindowMaximizedUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const maximize = fakeWindow.windowListeners.get("maximize");
        if (!maximize) {
          return yield* Effect.die("window maximize listener was not registered");
        }

        fakeWindow.isMaximized.mockReturnValue(true);
        fakeWindow.getBounds.mockReturnValue({ x: 0, y: 0, width: 1920, height: 1080 });
        fakeWindow.getNormalBounds.mockReturnValue({ x: 220, y: 140, width: 1380, height: 920 });
        maximize();
        yield* TestClock.adjust(500);
        yield* Effect.promise(() => Promise.resolve());

        assert.deepEqual(mainWindowBoundsUpdates, [{ x: 220, y: 140, width: 1380, height: 920 }]);
        assert.deepEqual(mainWindowMaximizedUpdates, [true]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("does not persist bounds that fail the domain schema", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.getBounds.mockReturnValue({ x: 100.4, y: 80.2, width: 839.4, height: 619.4 });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const resize = fakeWindow.windowListeners.get("resize");
        if (!resize) {
          return yield* Effect.die("window resize listener was not registered");
        }
        resize();
        yield* TestClock.adjust(500);
        yield* Effect.promise(() => Promise.resolve());

        assert.deepEqual(mainWindowBoundsUpdates, []);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("preserves unrestorable bounds until the user changes the window", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
        desktopSettings: {
          ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
          mainWindowBounds: { x: 2040, y: 80, width: 1320, height: 880 },
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const close = fakeWindow.windowListeners.get("close");
        const move = fakeWindow.windowListeners.get("move");
        if (!close || !move) {
          return yield* Effect.die("window lifecycle listeners were not registered");
        }

        close();
        yield* Effect.promise(() => Promise.resolve());
        assert.deepEqual(mainWindowBoundsUpdates, []);

        fakeWindow.getBounds.mockReturnValue({ x: 80, y: 60, width: 1280, height: 840 });
        move();
        yield* TestClock.adjust(500);
        yield* Effect.promise(() => Promise.resolve());
        assert.deepEqual(mainWindowBoundsUpdates, [{ x: 80, y: 60, width: 1280, height: 840 }]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("flushes normal bounds when fullscreen before the debounce completes", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.getBounds.mockReturnValue({ x: 0, y: 0, width: 1920, height: 1080 });
      fakeWindow.getNormalBounds.mockReturnValue({ x: 200, y: 130, width: 1400, height: 940 });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const resize = fakeWindow.windowListeners.get("resize");
        if (!resize) {
          return yield* Effect.die("window resize listener was not registered");
        }
        resize();
        yield* TestClock.adjust(250);
        fakeWindow.isFullScreen.mockReturnValue(true);

        yield* desktopWindow.flushMainWindowBounds;

        // The normal bounds are saved, never the full-screen frame (which is
        // read only to find the monitor).
        assert.deepEqual(mainWindowBoundsUpdates, [{ x: 200, y: 130, width: 1400, height: 940 }]);
        assert.equal(fakeWindow.getNormalBounds.mock.calls.length, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("flushes normal bounds when minimized before the debounce completes", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.getBounds.mockReturnValue({ x: -32_000, y: -32_000, width: 160, height: 28 });
      fakeWindow.getNormalBounds.mockReturnValue({ x: 180, y: 120, width: 1440, height: 960 });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const resize = fakeWindow.windowListeners.get("resize");
        if (!resize) {
          return yield* Effect.die("window resize listener was not registered");
        }
        resize();
        yield* TestClock.adjust(250);
        fakeWindow.isMinimized.mockReturnValue(true);

        yield* desktopWindow.flushMainWindowBounds;

        assert.deepEqual(mainWindowBoundsUpdates, [{ x: 180, y: 120, width: 1440, height: 960 }]);
        assert.equal(fakeWindow.getBounds.mock.calls.length, 0);
        assert.equal(fakeWindow.getNormalBounds.mock.calls.length, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("logs display lookup failures before falling back to the default size", () =>
    Effect.gen(function* () {
      const displayLookupFailure = new Error("screen API unavailable");
      vi.mocked(Electron.screen.getAllDisplays).mockImplementationOnce(() => {
        throw displayLookupFailure;
      });
      const logRecords: Array<{
        readonly message: unknown;
        readonly annotations: Readonly<Record<string, unknown>>;
      }> = [];
      const logger = Logger.make(({ fiber, message }) => {
        logRecords.push({
          message,
          annotations: { ...fiber.getRef(References.CurrentLogAnnotations) },
        });
      });
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const createdWindowOptions: Electron.BrowserWindowConstructorOptions[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        createdWindowOptions,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
      }).pipe(
        Effect.provide(Layer.mergeAll(layer, Logger.layer([logger], { mergeWithExisting: false }))),
      );

      const warning = logRecords.find(
        (record) =>
          Array.isArray(record.message) &&
          record.message[0] === "failed to read connected displays; using defaults",
      );
      assert.isDefined(warning);
      assert.strictEqual(warning.annotations.cause, displayLookupFailure);
      assert.equal(createdWindowOptions[0]?.width, 1100);
      assert.equal(createdWindowOptions[0]?.height, 780);
      assert.isUndefined(createdWindowOptions[0]?.x);
      assert.isUndefined(createdWindowOptions[0]?.y);
    }),
  );

  it.effect("persists the current main window bounds before the window closes", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.getBounds.mockReturnValue({ x: 240, y: 160, width: 1410, height: 930 });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const mainWindowBoundsUpdates: DesktopAppSettings.DesktopWindowBounds[] = [];
      const writeStarted = yield* Deferred.make<void>();
      const allowWrite = yield* Deferred.make<void>();
      const flushCompleted = yield* Deferred.make<void>();
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        mainWindowBoundsUpdates,
        beforeMainWindowBoundsUpdate: () =>
          Deferred.succeed(writeStarted, undefined).pipe(
            Effect.andThen(Deferred.await(allowWrite)),
            Effect.asVoid,
          ),
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const close = fakeWindow.windowListeners.get("close");
        if (!close) {
          return yield* Effect.die("window close listener was not registered");
        }
        close();
        yield* Deferred.await(writeStarted);
        fakeWindow.isDestroyed.mockReturnValue(true);
        // Electron emits "closed" once the window is gone. Quit must still
        // wait for the write that "close" started.
        fakeWindow.windowListeners.get("closed")?.();

        const flushFiber = yield* desktopWindow.flushMainWindowBounds.pipe(
          Effect.andThen(Deferred.succeed(flushCompleted, undefined)),
          Effect.forkChild({ startImmediately: true }),
        );
        yield* Effect.yieldNow;
        assert.isFalse(yield* Deferred.isDone(flushCompleted));

        yield* Deferred.succeed(allowWrite, undefined);
        yield* Fiber.join(flushFiber);
        assert.isTrue(yield* Deferred.isDone(flushCompleted));

        assert.deepEqual(mainWindowBoundsUpdates, [
          {
            x: 240,
            y: 160,
            width: 1410,
            height: 930,
          },
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("publishes native macOS fullscreen changes to the renderer", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const enterFullscreen = fakeWindow.windowListeners.get("enter-full-screen");
        const leaveFullscreen = fakeWindow.windowListeners.get("leave-full-screen");
        if (!enterFullscreen || !leaveFullscreen) {
          return yield* Effect.die("fullscreen listeners were not registered");
        }

        enterFullscreen();
        leaveFullscreen();
        assert.deepEqual(fakeWindow.send.mock.calls, [
          [WINDOW_FULLSCREEN_STATE_CHANNEL, true],
          [WINDOW_FULLSCREEN_STATE_CHANNEL, false],
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("recovers when the development renderer is temporarily unreachable", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const didFailLoad = fakeWindow.webContentsListeners.get("did-fail-load");
        const didFinishLoad = fakeWindow.webContentsListeners.get("did-finish-load");
        if (!didFailLoad || !didFinishLoad) {
          return yield* Effect.die("renderer load listeners were not registered");
        }

        didFailLoad({}, -9, "ERR_UNEXPECTED", "studio-dev://app/", true);
        assert.equal(fakeWindow.loadURL.mock.calls.length, 1);

        yield* TestClock.adjust(100);
        assert.deepEqual(fakeWindow.loadURL.mock.calls, [
          ["studio-dev://app/"],
          ["studio-dev://app/"],
        ]);
        assert.equal(fakeWindow.reload.mock.calls.length, 0);

        didFailLoad({}, -9, "ERR_UNEXPECTED", "studio-dev://app/", true);
        didFinishLoad();
        yield* TestClock.adjust(250);
        assert.equal(fakeWindow.loadURL.mock.calls.length, 2);
        assert.equal(fakeWindow.reload.mock.calls.length, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("reloads a window whose renderer the kernel killed", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({ window: fakeWindow.window, createCount, mainWindow });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        const gone = fakeWindow.webContentsListeners.get("render-process-gone");
        if (!gone) return yield* Effect.die("render-process-gone listener was not registered");
        const loads = fakeWindow.loadURL.mock.calls.length;

        gone({}, { reason: "killed", exitCode: 9 });
        yield* TestClock.adjust(1_000);
        assert.equal(fakeWindow.loadURL.mock.calls.length, loads + 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it("treats only a clean exit as nothing to recover from", () => {
    for (const reason of ["crashed", "oom", "abnormal-exit", "killed"] as const) {
      assert.isTrue(DesktopWindow.isRecoverableRendererExit(reason));
    }
    assert.isFalse(DesktopWindow.isRecoverableRendererExit("clean-exit"));
  });

  it("retries only transient failures for the development renderer", () => {
    assert.isTrue(
      DesktopWindow.isRetryableDevelopmentRendererLoadFailure({
        applicationUrl: "studio-dev://app/",
        errorCode: -102,
        isMainFrame: true,
        validatedUrl: "studio-dev://app/",
      }),
    );
    assert.isFalse(
      DesktopWindow.isRetryableDevelopmentRendererLoadFailure({
        applicationUrl: "studio-dev://app/",
        errorCode: -3,
        isMainFrame: true,
        validatedUrl: "studio-dev://app/",
      }),
    );
    assert.isFalse(
      DesktopWindow.isRetryableDevelopmentRendererLoadFailure({
        applicationUrl: "studio-dev://app/",
        errorCode: -102,
        isMainFrame: true,
        validatedUrl: "https://example.com/",
      }),
    );
  });

  it.effect("opens safe off-origin renderer navigations in the system browser", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const openedExternalUrls: unknown[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        openedExternalUrls,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));

        const willNavigate = fakeWindow.webContentsListeners.get("will-navigate");
        if (!willNavigate) {
          return yield* Effect.die("will-navigate listener was not registered");
        }
        let prevented = false;
        willNavigate(
          {
            preventDefault: () => {
              prevented = true;
            },
          },
          "https://accounts.microsoft.com/oauth",
        );
        yield* Effect.promise(() => Promise.resolve());

        assert.isTrue(prevented);
        assert.deepEqual(openedExternalUrls, ["https://accounts.microsoft.com/oauth"]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("opens only web links from popups a frame in the app window asks for", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const openedExternalUrls: unknown[] = [];
      const layer = layerTest({
        window: fakeWindow.window,
        createCount: yield* Ref.make(0),
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
        openedExternalUrls,
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        const setWindowOpenHandler = fakeWindow.window.webContents
          .setWindowOpenHandler as unknown as ReturnType<typeof vi.fn>;
        const handler = setWindowOpenHandler.mock.calls[0]?.[0] as
          | ((details: { url: string }) => { action: string })
          | undefined;
        assert.isFunction(handler);
        for (const url of [
          "https://example.com/docs",
          "http://localhost:3000/",
          "vscode://vscode-remote/ssh-remote+host/home/me/project",
          "zed://ssh/host/home/me/project",
          "file:///etc/passwd",
        ]) {
          assert.deepEqual(handler!({ url }), { action: "deny" }, url);
        }
        yield* Effect.promise(() => Promise.resolve());
        // Editors and other applications open over IPC, never from a popup.
        assert.deepEqual(openedExternalUrls, [
          "https://example.com/docs",
          "http://localhost:3000/",
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect(
    "retries opening the real main on activate when a failed post-readiness open left only the splash",
    () =>
      Effect.gen(function* () {
        const splash = makeFakeBrowserWindow();
        const main = makeFakeBrowserWindow();
        // create #1 -> splash, #2 -> fails (the pool swallows this post-readiness
        // window-open error), #3 -> the real main on activate's retry.
        const scenario = yield* makeSplashScenario([splash.window, null, main.window]);

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;

          // 1. WSL-only boot shows the connecting splash.
          yield* desktopWindow.showConnectingSplash;
          assert.equal(yield* Ref.get(scenario.createCalls), 1);

          // 2. Backend reports ready, but opening the real main fails. The pool
          //    swallows that error in production, so handleBackendReady fails
          //    here without a registered main window -- only the splash is open.
          const readyExit = yield* Effect.exit(
            desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319")),
          );
          assert.equal(readyExit._tag, "Failure");
          assert.equal(yield* Ref.get(scenario.createCalls), 2);
          assert.isTrue(Option.isNone(yield* Ref.get(scenario.mainWindow)));

          // 3. Activating must not mistake the splash for the main window: it
          //    retries the open and brings up the real main instead of leaving
          //    the user stranded on "Connecting to WSL".
          yield* desktopWindow.activate;
          assert.equal(yield* Ref.get(scenario.createCalls), 3);
          const registeredMain = yield* Ref.get(scenario.mainWindow);
          assert.isTrue(Option.isSome(registeredMain));
          assert.equal(Option.getOrThrow(registeredMain), main.window);
        }).pipe(Effect.provide(scenario.layer));
      }),
  );

  it.effect(
    "re-reveals the connecting splash on activate while the backend is still cold-booting",
    () =>
      Effect.gen(function* () {
        const splash = makeFakeBrowserWindow();
        // Only the splash is ever created; the backend never reports ready.
        const scenario = yield* makeSplashScenario([splash.window]);

        yield* Effect.gen(function* () {
          const desktopWindow = yield* DesktopWindow.DesktopWindow;

          yield* desktopWindow.showConnectingSplash;
          assert.equal(yield* Ref.get(scenario.createCalls), 1);

          // Taskbar/dock activation during cold boot must bring the splash back
          // rather than no-op and leave it hidden until the backend finishes.
          yield* desktopWindow.activate;
          assert.equal(yield* Ref.get(scenario.createCalls), 1);
          assert.deepEqual(yield* Ref.get(scenario.revealedWindows), [splash.window]);
        }).pipe(Effect.provide(scenario.layer));
      }),
  );

  it.effect("shows the service update splash and re-reveals it on activate", () =>
    Effect.gen(function* () {
      const splash = makeFakeBrowserWindow();
      const scenario = yield* makeSplashScenario([splash.window]);

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;

        yield* desktopWindow.showServiceUpdateSplash;
        assert.equal(yield* Ref.get(scenario.createCalls), 1);
        const [url] = splash.loadURL.mock.calls[0] as unknown as [string];
        assert.include(decodeURIComponent(url), "Waiting for the Persi service update…");
        assert.notInclude(decodeURIComponent(url), "Connecting to WSL");

        // A Dock click while the app waits brings the splash back, not nothing.
        yield* desktopWindow.activate;
        assert.equal(yield* Ref.get(scenario.createCalls), 1);
        assert.deepEqual(yield* Ref.get(scenario.revealedWindows), [splash.window]);
      }).pipe(Effect.provide(scenario.layer));
    }),
  );

  it.effect("does not dispatch menu actions to the splash before the backend is ready", () =>
    Effect.gen(function* () {
      const splash = makeFakeBrowserWindow();
      const main = makeFakeBrowserWindow();
      const scenario = yield* makeSplashScenario([splash.window, main.window]);

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;

        yield* desktopWindow.showConnectingSplash;
        yield* desktopWindow.dispatchMenuAction("open-settings");

        assert.equal(yield* Ref.get(scenario.createCalls), 1);
        assert.equal(splash.send.mock.calls.length, 0);
        assert.equal(main.send.mock.calls.length, 0);
      }).pipe(Effect.provide(scenario.layer));
    }),
  );

  it.effect("dispatches menu actions after backend readiness when no main window exists", () =>
    Effect.gen(function* () {
      const splash = makeFakeBrowserWindow();
      const main = makeFakeBrowserWindow();
      const scenario = yield* makeSplashScenario([splash.window, null, main.window]);

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;

        yield* desktopWindow.showConnectingSplash;
        const readyExit = yield* Effect.exit(
          desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319")),
        );
        assert.equal(readyExit._tag, "Failure");

        yield* desktopWindow.dispatchMenuAction("open-settings");

        assert.equal(yield* Ref.get(scenario.createCalls), 3);
        assert.deepEqual(main.send.mock.calls, [[MENU_ACTION_CHANNEL, "open-settings"]]);
      }).pipe(Effect.provide(scenario.layer));
    }),
  );

  it.effect("tells every open window that a restarted backend answers again", () =>
    Effect.gen(function* () {
      const main = makeFakeBrowserWindow();
      const project = makeFakeBrowserWindow();
      const closed = makeFakeBrowserWindow();
      closed.window.isDestroyed = () => true;
      const createCount = yield* Ref.make(0);
      const layer = layerTest({
        window: main.window,
        mainWindow: yield* Ref.make(Option.some(main.window)),
        createCount,
        appWindows: [main.window, project.window, closed.window],
      });
      yield* Effect.gen(function* () {
        const service = yield* DesktopWindow.DesktopWindow;
        yield* service.handleBackendReady(new URL("http://127.0.0.1:8319"));
        assert.deepEqual(main.send.mock.calls, [[BACKEND_READY_CHANNEL]]);
        assert.deepEqual(project.send.mock.calls, [[BACKEND_READY_CHANNEL]]);
        assert.deepEqual(closed.send.mock.calls, []);
        // Windows were open, so no main window is created over them.
        assert.equal(yield* Ref.get(createCount), 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("finishes backend-ready handling when a window's frame is gone", () =>
    Effect.gen(function* () {
      const disposed = makeFakeBrowserWindow();
      disposed.send.mockImplementation(() => {
        throw new Error("Render frame was disposed before WebFrameMain could be accessed");
      });
      const created = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const appWindows: Electron.BrowserWindow[] = [disposed.window];
      const layer = layerTest({
        window: created.window,
        mainWindow: yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none()),
        createCount,
        appWindows,
      });
      yield* Effect.gen(function* () {
        const service = yield* DesktopWindow.DesktopWindow;
        yield* service.handleBackendReady(new URL("http://127.0.0.1:8319"));
        assert.equal(disposed.send.mock.calls.length, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect(
    "pins capture lifecycle to its project window across focus changes and window closure",
    () =>
      Effect.gen(function* () {
        const main = makeFakeBrowserWindow();
        const project = makeFakeBrowserWindow();
        const mainWindow = yield* Ref.make(Option.some(main.window));
        const focusedWindow = yield* Ref.make(Option.some(project.window));
        const createCount = yield* Ref.make(0);
        const revealed: Electron.BrowserWindow[] = [];
        const layer = layerTest({
          window: main.window,
          mainWindow,
          focusedWindow,
          createCount,
          appWindows: [main.window, project.window],
          onReveal: (window) => {
            revealed.push(window);
          },
        });
        yield* Effect.gen(function* () {
          const service = yield* DesktopWindow.DesktopWindow;
          yield* service.dispatchSnapShotEvent({ type: "requested", id: captureOne });
          yield* Ref.set(focusedWindow, Option.some(main.window));
          yield* service.dispatchSnapShotEvent({ type: "started", id: captureOne });
          yield* service.dispatchSnapShotEvent({ type: "ready", id: captureOne });
          assert.deepEqual(main.send.mock.calls, []);
          assert.deepEqual(
            project.send.mock.calls.map((call) => call[1]),
            [
              { type: "requested", id: captureOne },
              { type: "started", id: captureOne },
              { type: "ready", id: captureOne },
            ],
          );
          assert.deepEqual(revealed, [project.window]);
          assert.equal(Option.getOrNull(yield* service.snapShotOwner(captureOne)), project.window);
          // Capturing another app keeps the project window most recently used.
          main.window.isFocused = () => false;
          yield* service.dispatchSnapShotEvent({ type: "requested", id: captureTwo });
          assert.equal(Option.getOrNull(yield* service.snapShotOwner(captureTwo)), project.window);
          project.window.isDestroyed = () => true;
          yield* service.dispatchSnapShotEvent({ type: "ready", id: captureOne });
          assert.deepEqual(main.send.mock.calls, []);
          assert.equal(project.send.mock.calls.length, 4);
          yield* service.forgetSnapShotOwner(captureOne);
          assert(Option.isNone(yield* service.snapShotOwner(captureOne)));
        }).pipe(Effect.provide(layer));
      }),
  );

  it.effect("delivers capture completion and late errors without taking focus back", () =>
    Effect.gen(function* () {
      const operations: Array<string> = [];
      let foreground = "Discord";
      const fakeWindow = makeFakeBrowserWindow();
      fakeWindow.send.mockImplementation(() => {
        operations.push("send");
      });
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        onReveal: () => {
          foreground = "Persi";
          operations.push("reveal");
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        yield* desktopWindow.dispatchSnapShotEvent({ type: "started", id: captureOne });
        assert.equal(foreground, "Persi");
        foreground = "Explorer";
        yield* desktopWindow.dispatchSnapShotEvent({ type: "ready", id: captureOne });
        yield* desktopWindow.dispatchSnapShotEvent({ type: "failed", id: captureTwo });

        assert.equal(foreground, "Explorer");
        assert.deepEqual(operations, ["send", "reveal", "send", "send"]);
        assert.deepEqual(fakeWindow.send.mock.calls, [
          [SNAP_SHOT_EVENT_CHANNEL, { type: "started", id: captureOne }],
          [SNAP_SHOT_EVENT_CHANNEL, { type: "ready", id: captureOne }],
          [SNAP_SHOT_EVENT_CHANNEL, { type: "failed", id: captureTwo }],
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("delivers the renderer event even when the reveal fails", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const layer = layerTest({
        window: fakeWindow.window,
        createCount,
        mainWindow,
        onReveal: () => {
          throw new Error("another process kept the foreground");
        },
      });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        yield* Effect.exit(
          desktopWindow.dispatchSnapShotEvent({ type: "started", id: captureOne }),
        );

        assert.deepEqual(fakeWindow.send.mock.calls, [
          [SNAP_SHOT_EVENT_CHANNEL, { type: "started", id: captureOne }],
        ]);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("leaves a completed capture pending while only the connecting splash exists", () =>
    Effect.gen(function* () {
      const splash = makeFakeBrowserWindow();
      const scenario = yield* makeSplashScenario([splash.window]);

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.showConnectingSplash;
        yield* desktopWindow.dispatchSnapShotEvent({ type: "ready", id: captureOne });

        assert.equal(yield* Ref.get(scenario.createCalls), 1);
        assert.equal(splash.send.mock.calls.length, 0);
        assert.deepEqual(yield* Ref.get(scenario.revealedWindows), []);
      }).pipe(Effect.provide(scenario.layer));
    }),
  );

  it.effect("does not reopen a closed main window for a completed capture", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(Option.none());
      const onReveal = vi.fn();
      const layer = layerTest({ window: fakeWindow.window, createCount, mainWindow, onReveal });

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.handleBackendReady(new URL("http://127.0.0.1:8319"));
        fakeWindow.isDestroyed.mockReturnValue(true);
        yield* Ref.set(mainWindow, Option.none());
        yield* desktopWindow.dispatchSnapShotEvent({ type: "ready", id: captureOne });

        assert.equal(yield* Ref.get(createCount), 1);
        assert.equal(fakeWindow.send.mock.calls.length, 0);
        assert.equal(onReveal.mock.calls.length, 0);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("waits for a loading renderer without foregrounding it when capture is ready", () =>
    Effect.gen(function* () {
      const fakeWindow = makeFakeBrowserWindow();
      const createCount = yield* Ref.make(0);
      const mainWindow = yield* Ref.make<Option.Option<Electron.BrowserWindow>>(
        Option.some(fakeWindow.window),
      );
      const onReveal = vi.fn();
      const layer = layerTest({ window: fakeWindow.window, createCount, mainWindow, onReveal });
      vi.mocked(fakeWindow.window.webContents.isLoadingMainFrame).mockReturnValue(true);

      yield* Effect.gen(function* () {
        const desktopWindow = yield* DesktopWindow.DesktopWindow;
        yield* desktopWindow.dispatchSnapShotEvent({ type: "ready", id: captureOne });
        assert.equal(fakeWindow.send.mock.calls.length, 0);
        const onLoad = fakeWindow.webContentsOnce.mock.calls.find(
          ([event]) => event === "did-finish-load",
        )?.[1];
        assert.isDefined(onLoad);
        onLoad?.();

        assert.deepEqual(fakeWindow.send.mock.calls, [
          [SNAP_SHOT_EVENT_CHANNEL, { type: "ready", id: captureOne }],
        ]);
        assert.equal(onReveal.mock.calls.length, 0);
        assert.equal(yield* Ref.get(createCount), 0);
      }).pipe(Effect.provide(layer));
    }),
  );
});
