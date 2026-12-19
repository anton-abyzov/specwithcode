import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

import type * as Electron from "electron";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronMenu from "../electron/ElectronMenu.ts";
import * as DesktopApplicationMenu from "./DesktopApplicationMenu.ts";
import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopUpdates from "../updates/DesktopUpdates.ts";
import * as DesktopWindow from "./DesktopWindow.ts";
import { DesktopLiveAgent } from "../liveAgent/liveAgentIpc.ts";
import { DesktopLiveSelection } from "../app/DesktopLiveSelection.ts";

const openPilot = vi.hoisted(() => vi.fn());
// The helper's exit waits are read when LiveAgentSession loads; their values do not matter here.
vi.mock("./LiveControl.ts", () => ({
  openLiveControl: openPilot,
  AGENT_RELEASE_WAIT_MS: 1_200,
  AGENT_EXIT_DRAIN_MS: 2_000,
}));

const environmentInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "linux",
  processArch: "arm64",
  appVersion: "1.2.3",
  appPath: "/repo",
  isPackaged: false,
  resourcesPath: "/repo/resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

const layerElectronApp = Layer.succeed(ElectronApp.ElectronApp, {
  metadata: Effect.die("unexpected metadata read"),
  name: Effect.succeed("Persi"),
  systemLocale: Effect.succeed("en-US"),
  whenReady: Effect.void,
  quit: Effect.void,
  exit: () => Effect.void,
  relaunch: () => Effect.void,
  setPath: () => Effect.void,
  setName: () => Effect.void,
  setAboutPanelOptions: () => Effect.void,
  setAppUserModelId: () => Effect.void,
  getAppMetrics: Effect.succeed([]),
  setAsDefaultProtocolClient: () => Effect.succeed(true),
  setDesktopName: () => Effect.void,
  setDockIcon: () => Effect.void,
  appendCommandLineSwitch: () => Effect.void,
  onBeforeQuitForUpdate: () => Effect.void,
  removeCommandLineSwitch: () => Effect.void,
  on: () => Effect.void,
} satisfies ElectronApp.ElectronApp["Service"]);

const layerElectronDialog = Layer.succeed(ElectronDialog.ElectronDialog, {
  pickSaveFile: () => Effect.succeedNone,
  pickFolder: () => Effect.succeedNone,
  pickFiles: () => Effect.succeed([]),
  showMessageBox: () => Effect.succeed({ response: 0, checkboxChecked: false }),
  showErrorBox: () => Effect.void,
} satisfies ElectronDialog.ElectronDialog["Service"]);

const layerDesktopUpdates = Layer.succeed(DesktopUpdates.DesktopUpdates, {
  getState: Effect.die("unexpected getState"),
  isActionActive: Effect.succeed(false),
  isInstallActive: Effect.succeed(false),
  subscribe: Effect.die("unexpected subscribe"),
  emitState: Effect.void,
  disabledReason: Effect.succeedNone,
  configure: Effect.void,
  setChannel: () => Effect.die("unexpected setChannel"),
  check: () => Effect.die("unexpected check"),
  download: Effect.die("unexpected download"),
  install: Effect.die("unexpected install"),
  installPrepared: () => Effect.die("unexpected installPrepared"),
  checkIfStale: () => Effect.void,
  applyPreferences: Effect.void,
  registerLocalServiceProbe: () => Effect.void,
  registerServerSettingsPath: () => Effect.void,
  refreshActivation: Effect.void,
  stageForRun: () => Effect.void,
  appTargetForRun: Effect.succeed(null),
} satisfies DesktopUpdates.DesktopUpdates["Service"]);

const layerDesktopWindow = (selectedAction: Deferred.Deferred<string>) =>
  Layer.succeed(DesktopWindow.DesktopWindow, {
    createMain: Effect.die("unexpected createMain"),
    ensureMain: Effect.die("unexpected ensureMain"),
    revealOrCreateMain: Effect.die("unexpected revealOrCreateMain"),
    activate: Effect.void,
    createMainIfBackendReady: Effect.void,
    openProjectWindow: () => Effect.die("unexpected project window"),
    showConnectingSplash: Effect.void,
    showServiceUpdateSplash: Effect.void,
    showServiceStartSplash: Effect.void,
    handleBackendReady: () => Effect.void,
    handleBackendNotReady: Effect.void,
    flushMainWindowBounds: Effect.void,
    prepareCaptureReveal: Effect.void,
    dispatchMenuAction: (action) => Deferred.succeed(selectedAction, action).pipe(Effect.asVoid),
    dispatchSnapShotEvent: () => Effect.void,
    snapShotOwner: () => Effect.succeedNone,
    forgetSnapShotOwner: () => Effect.void,
    zoomMain: (direction) =>
      Deferred.succeed(selectedAction, `zoom-${direction}`).pipe(
        Effect.as({ zoomLevel: 0, zoomPercent: 100 }),
      ),
    syncAppearance: Effect.void,
  } satisfies DesktopWindow.DesktopWindow["Service"]);

const layerElectronMenu = (
  applicationMenuTemplate: Deferred.Deferred<readonly Electron.MenuItemConstructorOptions[]>,
) =>
  Layer.succeed(ElectronMenu.ElectronMenu, {
    setApplicationMenu: (template) =>
      Deferred.succeed(applicationMenuTemplate, template).pipe(Effect.asVoid),
    popupTemplate: () => Effect.void,
    showContextMenu: () => Effect.succeedNone,
  } satisfies ElectronMenu.ElectronMenu["Service"]);

const configureMenu = (
  selectedAction: Deferred.Deferred<string>,
  applicationMenuTemplate: Deferred.Deferred<readonly Electron.MenuItemConstructorOptions[]>,
  platform: "darwin" | "linux" = "linux",
  ask: DesktopLiveSelection["Service"]["ask"] = async () => null,
  includeLiveAgent = true,
) =>
  Effect.gen(function* () {
    const menu = yield* DesktopApplicationMenu.DesktopApplicationMenu;
    yield* menu.configure;
  }).pipe(
    Effect.provide(
      (includeLiveAgent
        ? DesktopApplicationMenu.layer.pipe(
            Layer.provide(
              Layer.succeed(
                DesktopLiveAgent,
                DesktopLiveAgent.of({
                  open: async (setup) => {
                    setup?.();
                    return { ok: false as const, error: "disabled" as const };
                  },
                  start: async () => ({ ok: false as const, error: "disabled" as const }),
                }),
              ),
            ),
          )
        : DesktopApplicationMenu.layer
      ).pipe(
        Layer.provide(Layer.succeed(DesktopLiveSelection, { ask })),
        Layer.provideMerge(layerElectronMenu(applicationMenuTemplate)),
        Layer.provideMerge(layerDesktopWindow(selectedAction)),
        Layer.provideMerge(layerDesktopUpdates),
        Layer.provideMerge(layerElectronDialog),
        Layer.provideMerge(layerElectronApp),
        Layer.provideMerge(
          DesktopEnvironment.layer({ ...environmentInput, platform }).pipe(
            Layer.provide(Layer.mergeAll(NodeServices.layer, DesktopConfig.layerTest({}))),
          ),
        ),
      ),
    ),
  );

describe("DesktopApplicationMenu", () => {
  it.effect(
    "passes the private selector and Persi Jarvis handoff into the Mac menu launch, without invoking them",
    () =>
      Effect.gen(function* () {
        openPilot.mockClear();
        const selected = yield* Deferred.make<string>();
        const menu = yield* Deferred.make<readonly Electron.MenuItemConstructorOptions[]>();
        const ask = vi.fn(async () => null);
        yield* configureMenu(selected, menu, "darwin", ask);
        const file = (yield* Deferred.await(menu)).find((item) => item.label === "File");
        if (!Array.isArray(file?.submenu)) throw new Error("Missing Mac file menu");
        const item = file.submenu.find((entry) => entry.label === "Live Control…");
        assert.equal(item?.accelerator, "Control+Command+L");
        item?.click?.({} as Electron.MenuItem, {} as Electron.BrowserWindow, {} as KeyboardEvent);
        assert.equal(openPilot.mock.calls.length, 1);
        assert.equal(openPilot.mock.calls[0]?.[2], ask);
        assert.equal(ask.mock.calls.length, 0);
        const onExitToJarvis = openPilot.mock.calls[0]?.[3] as (() => void) | undefined;
        if (typeof onExitToJarvis !== "function") {
          throw new Error("Expected Live Control exit-42 callback to be passed");
        }
        onExitToJarvis();
        assert.equal(yield* Deferred.await(selected), "open-live-agent-settings");
      }),
  );
  it.effect("shows a single Persi Jarvis entry on Mac and opens setup when not opted in", () =>
    Effect.gen(function* () {
      const selected = yield* Deferred.make<string>();
      const menu = yield* Deferred.make<readonly Electron.MenuItemConstructorOptions[]>();
      yield* configureMenu(selected, menu, "darwin");
      const file = (yield* Deferred.await(menu)).find((item) => item.label === "File");
      if (!Array.isArray(file?.submenu)) throw new Error("Missing Mac file menu");
      assert.isUndefined(file.submenu.find((entry) => entry.label === "Ask Persi in Project…"));
      const jarvisItems = file.submenu.filter((entry) => entry.label === "Persi Jarvis…");
      assert.equal(jarvisItems.length, 1);
      const item = jarvisItems[0];
      if (!item?.click) throw new Error("Missing Hands menu item");
      item.click({} as Electron.MenuItem, {} as Electron.BrowserWindow, {} as KeyboardEvent);
      assert.equal(yield* Deferred.await(selected), "open-live-agent-settings");
    }),
  );
  it.effect(
    "falls back to project Persi Jarvis and Live Control exit 42 when DesktopLiveAgent is absent on Mac",
    () =>
      Effect.gen(function* () {
        openPilot.mockClear();
        const selected = yield* Deferred.make<string>();
        const menu = yield* Deferred.make<readonly Electron.MenuItemConstructorOptions[]>();
        yield* configureMenu(selected, menu, "darwin", async () => null, false);
        const file = (yield* Deferred.await(menu)).find((item) => item.label === "File");
        if (!Array.isArray(file?.submenu)) throw new Error("Missing Mac file menu");
        assert.isUndefined(file.submenu.find((entry) => entry.label === "Ask Persi in Project…"));
        const jarvisItems = file.submenu.filter((entry) => entry.label === "Persi Jarvis…");
        assert.equal(jarvisItems.length, 1);
        const jarvisItem = jarvisItems[0];
        if (!jarvisItem?.click) throw new Error("Missing Persi Jarvis fallback item");
        jarvisItem.click(
          {} as Electron.MenuItem,
          {} as Electron.BrowserWindow,
          {} as KeyboardEvent,
        );
        assert.equal(yield* Deferred.await(selected), "ask-project-persi");

        const selectedFromExit = yield* Deferred.make<string>();
        const menuForExit = yield* Deferred.make<readonly Electron.MenuItemConstructorOptions[]>();
        yield* configureMenu(selectedFromExit, menuForExit, "darwin", async () => null, false);
        const fileForExit = (yield* Deferred.await(menuForExit)).find(
          (item) => item.label === "File",
        );
        if (!Array.isArray(fileForExit?.submenu)) throw new Error("Missing Mac file menu");
        const liveControl = fileForExit.submenu.find((entry) => entry.label === "Live Control…");
        liveControl?.click?.(
          {} as Electron.MenuItem,
          {} as Electron.BrowserWindow,
          {} as KeyboardEvent,
        );
        const onExit = openPilot.mock.calls.at(-1)?.[3] as (() => void) | undefined;
        if (typeof onExit !== "function") {
          throw new Error("Expected Live Control exit-42 fallback callback");
        }
        onExit();
        assert.equal(yield* Deferred.await(selectedFromExit), "ask-project-persi");
      }),
  );
  it.effect("installs the native menu and routes Settings through DesktopWindow", () =>
    Effect.gen(function* () {
      const selectedAction = yield* Deferred.make<string>();
      const applicationMenuTemplate =
        yield* Deferred.make<readonly Electron.MenuItemConstructorOptions[]>();

      yield* configureMenu(selectedAction, applicationMenuTemplate);

      const template = yield* Deferred.await(applicationMenuTemplate);
      const fileMenu = template.find((item) => item.label === "File");
      assert.isDefined(fileMenu);
      if (!Array.isArray(fileMenu.submenu)) {
        throw new Error("Expected File menu submenu to be an array.");
      }
      const settingsItem = fileMenu.submenu.find((item) => item.label === "Settings...");
      assert.isDefined(settingsItem);
      const settingsClick = settingsItem.click;
      if (typeof settingsClick !== "function") {
        throw new Error("Expected Settings menu item to have a click handler.");
      }

      settingsClick({} as Electron.MenuItem, {} as Electron.BrowserWindow, {} as KeyboardEvent);
      assert.equal(yield* Deferred.await(selectedAction), "open-settings");
    }),
  );

  it.effect.each([
    ["Persi Jarvis…", "ask-project-persi"],
    ["Leave This Machine...", "away-mode:leave"],
    ["Bring Work Back", "away-mode:back"],
  ] as const)("routes File > %s to the renderer", ([label, action]) =>
    Effect.gen(function* () {
      const selectedAction = yield* Deferred.make<string>();
      const applicationMenuTemplate =
        yield* Deferred.make<readonly Electron.MenuItemConstructorOptions[]>();

      yield* configureMenu(selectedAction, applicationMenuTemplate);

      const template = yield* Deferred.await(applicationMenuTemplate);
      const fileMenu = template.find((item) => item.label === "File");
      if (!Array.isArray(fileMenu?.submenu)) {
        throw new Error("Expected File menu submenu to be an array.");
      }
      const item = fileMenu.submenu.find((entry) => entry.label === label);
      if (typeof item?.click !== "function") {
        throw new Error(`Expected ${label} to have a click handler.`);
      }

      item.click({} as Electron.MenuItem, {} as Electron.BrowserWindow, {} as KeyboardEvent);
      assert.equal(yield* Deferred.await(selectedAction), action);
    }),
  );

  it.effect("owns Paste as Text and routes it through the renderer", () =>
    Effect.gen(function* () {
      const selectedAction = yield* Deferred.make<string>();
      const applicationMenuTemplate =
        yield* Deferred.make<readonly Electron.MenuItemConstructorOptions[]>();

      yield* configureMenu(selectedAction, applicationMenuTemplate);

      const template = yield* Deferred.await(applicationMenuTemplate);
      const editMenu = template.find((item) => item.label === "Edit");
      assert.isDefined(editMenu);
      if (!Array.isArray(editMenu.submenu)) {
        throw new Error("Expected Edit menu submenu to be an array.");
      }
      const pasteAsTextItem = editMenu.submenu.find((item) => item.label === "Paste as Text");
      assert.isDefined(pasteAsTextItem);
      assert.equal(pasteAsTextItem.accelerator, "CmdOrCtrl+Shift+V");
      if (typeof pasteAsTextItem.click !== "function") {
        throw new Error("Expected Paste as Text menu item to have a click handler.");
      }

      pasteAsTextItem.click(
        {} as Electron.MenuItem,
        {} as Electron.BrowserWindow,
        {} as KeyboardEvent,
      );
      assert.equal(yield* Deferred.await(selectedAction), "paste-as-text");
    }),
  );

  // Chromium pastes as plain text for the accelerator on its own. Dispatching
  // the action as well injects a second paste, which doubles the pasted text.
  it.effect("leaves the accelerator to Chromium instead of injecting a paste", () =>
    Effect.gen(function* () {
      const selectedAction = yield* Deferred.make<string>();
      const applicationMenuTemplate =
        yield* Deferred.make<readonly Electron.MenuItemConstructorOptions[]>();

      yield* configureMenu(selectedAction, applicationMenuTemplate);

      const template = yield* Deferred.await(applicationMenuTemplate);
      const editMenu = template.find((item) => item.label === "Edit");
      if (!Array.isArray(editMenu?.submenu)) {
        throw new Error("Expected Edit menu submenu to be an array.");
      }
      const pasteAsTextItem = editMenu.submenu.find((item) => item.label === "Paste as Text");
      if (typeof pasteAsTextItem?.click !== "function") {
        throw new Error("Expected Paste as Text menu item to have a click handler.");
      }

      pasteAsTextItem.click(
        {} as Electron.MenuItem,
        {} as Electron.BrowserWindow,
        {
          triggeredByAccelerator: true,
        } as unknown as KeyboardEvent,
      );
      assert.isFalse(yield* Deferred.isDone(selectedAction));
    }),
  );

  // Zoom must route through DesktopWindow.zoomMain instead of the Electron
  // zoom roles: the roles zoom whichever webContents has focus, which breaks
  // app zoom while an embedded preview WebContentsView holds focus.
  it.effect.each([
    ["CmdOrCtrl+=", "in"],
    ["CmdOrCtrl+Plus", "in"],
    ["CmdOrCtrl+-", "out"],
    ["CmdOrCtrl+0", "reset"],
  ] as const)("routes %s to main-window zoom", ([accelerator, direction]) =>
    Effect.gen(function* () {
      const selectedAction = yield* Deferred.make<string>();
      const applicationMenuTemplate =
        yield* Deferred.make<readonly Electron.MenuItemConstructorOptions[]>();

      yield* configureMenu(selectedAction, applicationMenuTemplate);

      const template = yield* Deferred.await(applicationMenuTemplate);
      const viewMenu = template.find((item) => item.label === "View");
      assert.isDefined(viewMenu);
      if (!Array.isArray(viewMenu.submenu)) {
        throw new Error("Expected View menu submenu to be an array.");
      }

      assert.isUndefined(
        viewMenu.submenu.find((item) => item.role?.toLowerCase().includes("zoom")),
      );

      const zoomItem = viewMenu.submenu.find((item) => item.accelerator === accelerator);
      assert.isDefined(zoomItem);
      assert.equal(zoomItem.accelerator, accelerator);
      if (typeof zoomItem.click !== "function") {
        throw new Error("Expected the zoom menu item to have a click handler.");
      }

      zoomItem.click({} as Electron.MenuItem, {} as Electron.BrowserWindow, {} as KeyboardEvent);
      assert.equal(yield* Deferred.await(selectedAction), `zoom-${direction}`);
    }),
  );
});
