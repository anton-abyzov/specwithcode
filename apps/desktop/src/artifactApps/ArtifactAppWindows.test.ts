import { assert, describe, it } from "@effect/vitest";
import type { DesktopArtifactApp } from "@specweave-studio/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import type * as Electron from "electron";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as ArtifactAppRecords from "./ArtifactAppRecords.ts";
import * as ArtifactAppWindows from "./ArtifactAppWindows.ts";

const idFor = (index: number) => index.toString(16).padStart(32, "0");
const ID = "a".repeat(32);
const WINDOW_URL = `studio://app/#/artifact-app/${ID}`;

describe("isArtifactAppQuitShortcut", () => {
  const key = (input: Partial<Electron.Input>) =>
    ({
      type: "keyDown",
      key: "q",
      code: "KeyQ",
      meta: false,
      control: false,
      alt: false,
      shift: false,
      ...input,
    }) as Electron.Input;
  it("matches Command-Q alone on macOS and Control-Q alone elsewhere, on any layout", () => {
    assert.isTrue(ArtifactAppWindows.isArtifactAppQuitShortcut(key({ meta: true }), "darwin"));
    assert.isTrue(
      ArtifactAppWindows.isArtifactAppQuitShortcut(key({ meta: true, key: "й" }), "darwin"),
    );
    assert.isFalse(ArtifactAppWindows.isArtifactAppQuitShortcut(key({ control: true }), "darwin"));
    // Windows and Linux: Control-Q closes the page (on Linux it would otherwise quit SpecWithCode).
    assert.isTrue(ArtifactAppWindows.isArtifactAppQuitShortcut(key({ control: true }), "win32"));
    assert.isTrue(ArtifactAppWindows.isArtifactAppQuitShortcut(key({ control: true }), "linux"));
    assert.isTrue(
      ArtifactAppWindows.isArtifactAppQuitShortcut(key({ control: true, key: "й" }), "linux"),
    );
    assert.isFalse(ArtifactAppWindows.isArtifactAppQuitShortcut(key({ meta: true }), "linux"));
    assert.isFalse(
      ArtifactAppWindows.isArtifactAppQuitShortcut(key({ control: true, shift: true }), "win32"),
    );
    assert.isFalse(
      ArtifactAppWindows.isArtifactAppQuitShortcut(key({ control: true, alt: true }), "linux"),
    );
    assert.isFalse(
      ArtifactAppWindows.isArtifactAppQuitShortcut(key({ meta: true, shift: true }), "darwin"),
    );
    assert.isFalse(
      ArtifactAppWindows.isArtifactAppQuitShortcut(key({ meta: true, type: "keyUp" }), "darwin"),
    );
    assert.isFalse(
      ArtifactAppWindows.isArtifactAppQuitShortcut(
        key({ meta: true, key: "w", code: "KeyW" }),
        "darwin",
      ),
    );
  });
});

describe("canOpenAnotherArtifactAppWindow", () => {
  it("allows up to ten windows", () => {
    assert.isTrue(ArtifactAppWindows.canOpenAnotherArtifactAppWindow(0));
    assert.isTrue(ArtifactAppWindows.canOpenAnotherArtifactAppWindow(9));
    assert.isFalse(ArtifactAppWindows.canOpenAnotherArtifactAppWindow(10));
    assert.isFalse(ArtifactAppWindows.canOpenAnotherArtifactAppWindow(11));
  });
});

describe("isArtifactAppWindowNavigationAllowed", () => {
  const allowed = (targetUrl: string) =>
    ArtifactAppWindows.isArtifactAppWindowNavigationAllowed({ windowUrl: WINDOW_URL, targetUrl });

  it("allows only the window's own route", () => {
    assert.isTrue(allowed(WINDOW_URL));
  });

  it("refuses other routes, origins, schemes and credentials", () => {
    for (const target of [
      "studio://app/",
      "studio://app/#/",
      `studio://app/#/artifact-app/${"b".repeat(32)}`,
      `studio://app/?x=1#/artifact-app/${ID}`,
      `studio://app/index.html#/artifact-app/${ID}`,
      `studio-dev://app/#/artifact-app/${ID}`,
      `studio://other/#/artifact-app/${ID}`,
      `studio://user@app/#/artifact-app/${ID}`,
      "https://example.com/",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,hi",
      "not a url",
    ]) {
      assert.isFalse(allowed(target), target);
    }
  });

  it("refuses everything when the window URL has no host", () => {
    assert.isFalse(
      ArtifactAppWindows.isArtifactAppWindowNavigationAllowed({
        windowUrl: "data:text/html,x",
        targetUrl: "data:text/html,x",
      }),
    );
  });
});

describe("isArtifactAppFrameNavigationAllowed", () => {
  const VERSION = "http://127.0.0.1:3773/assets/page?token=t";
  const allowed = (targetUrl: string, versionUrl: string | null = VERSION) =>
    ArtifactAppWindows.isArtifactAppFrameNavigationAllowed({ versionUrl, targetUrl });

  it("allows only the version's own address, whatever its fragment", () => {
    assert.isTrue(allowed(VERSION));
    assert.isTrue(allowed(`${VERSION}#theme=dark`));
  });

  it("refuses every other address and everything when no version is set", () => {
    for (const target of [
      "http://127.0.0.1:3773/assets/page",
      "http://127.0.0.1:3773/assets/page?token=other",
      "http://127.0.0.1:3773/assets/page?token=t&x=1",
      "http://127.0.0.1:3773/assets/other?token=t",
      "http://127.0.0.1:3774/assets/page?token=t",
      "https://127.0.0.1:3773/assets/page?token=t",
      "http://localhost:3773/assets/page?token=t",
      "http://user@127.0.0.1:3773/assets/page?token=t",
      "https://example.com/",
      "data:text/html,<p>x</p>",
      "blob:null/0f8fad5b-d9cb-469f-a165-70867728950e",
      "about:blank",
      "about:srcdoc",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "studio://app/",
      "not a url",
      "",
    ]) {
      assert.isFalse(allowed(target), target);
    }
    assert.isFalse(allowed(VERSION, null));
  });
});

describe("artifactAppExternalUrl", () => {
  it("passes web addresses only", () => {
    assert.equal(
      ArtifactAppWindows.artifactAppExternalUrl("https://example.com/a"),
      "https://example.com/a",
    );
    assert.equal(
      ArtifactAppWindows.artifactAppExternalUrl("http://example.com"),
      "http://example.com/",
    );
    for (const url of [
      "vscode://file/x",
      "zed://ssh/x",
      "file:///x",
      "studio://app/",
      "mailto:a@b",
      "x",
    ]) {
      assert.isNull(ArtifactAppWindows.artifactAppExternalUrl(url), url);
    }
  });
});

type Listener = (...args: Array<any>) => unknown;

interface FakeWindow {
  readonly window: Electron.BrowserWindow;
  readonly options: Electron.BrowserWindowConstructorOptions;
  readonly windowListeners: Map<string, Array<Listener>>;
  readonly contentsListeners: Map<string, Array<Listener>>;
  readonly loaded: Array<string>;
  readonly appDetails: Array<Electron.AppDetailsOptions>;
  openHandler: ((details: { url: string }) => { action: string }) | undefined;
  destroyed: boolean;
  closed: number;
  shown: number;
}

let nextWebContentsId = 100;

const fakeWindow = (options: Electron.BrowserWindowConstructorOptions): FakeWindow => {
  const windowListeners = new Map<string, Array<Listener>>();
  const contentsListeners = new Map<string, Array<Listener>>();
  const add = (map: Map<string, Array<Listener>>) => (event: string, listener: Listener) => {
    map.set(event, [...(map.get(event) ?? []), listener]);
  };
  const fake: FakeWindow = {
    options,
    windowListeners,
    contentsListeners,
    loaded: [],
    appDetails: [],
    openHandler: undefined,
    destroyed: false,
    closed: 0,
    shown: 0,
    window: undefined as unknown as Electron.BrowserWindow,
  };
  const webContents = {
    id: nextWebContentsId++,
    on: add(contentsListeners),
    once: add(contentsListeners),
    setWindowOpenHandler: (handler: FakeWindow["openHandler"]) => {
      fake.openHandler = handler;
    },
  };
  (fake as { window: unknown }).window = {
    webContents,
    on: add(windowListeners),
    once: add(windowListeners),
    isDestroyed: () => fake.destroyed,
    setAppDetails: (details: Electron.AppDetailsOptions) => fake.appDetails.push(details),
    loadURL: (url: string) => {
      fake.loaded.push(url);
      return Promise.resolve();
    },
    show: () => {
      fake.shown += 1;
    },
    focus: () => undefined,
    close: () => {
      fake.closed += 1;
      fake.destroyed = true;
      for (const listener of windowListeners.get("closed") ?? []) listener();
    },
  };
  return fake;
};

const app = (installId: string): DesktopArtifactApp => ({
  installId,
  name: `Board ${installId.slice(-2)}`,
  environmentId: "environment-1",
  threadId: "thread-1",
  attachmentId: "attachment-1",
  title: "Board",
  installedAt: "2026-11-24T12:00:00.000Z",
});

const LINUX_APPLICATIONS = "/home/me/.local/share/applications";

const setup = (input: {
  readonly platform?: NodeJS.Platform;
  readonly known: ReadonlyArray<string>;
  /** Files on disk and their text, for the Linux launcher check. */
  readonly files?: Readonly<Record<string, string>>;
  /** Paths that are something other than a regular file (a pipe, a folder). */
  readonly special?: ReadonlyArray<string>;
}) => {
  const created: Array<FakeWindow> = [];
  const identities: Array<ElectronWindow.ElectronWindowIdentity | undefined> = [];
  const files = new Map(Object.entries(input.files ?? {}));
  const special = new Set(input.special ?? []);
  const reads: Array<string> = [];
  const notFound = (method: string, path: string) =>
    PlatformError.systemError({
      _tag: "NotFound",
      module: "FileSystem",
      method,
      pathOrDescriptor: path,
    });
  const registered: Array<{ window: Electron.BrowserWindow; role: string | undefined }> = [];
  const revealed: Array<Electron.BrowserWindow> = [];
  const external: Array<string> = [];
  const messages: Array<Electron.MessageBoxOptions> = [];
  const apps = new Map(input.known.map((installId) => [installId, app(installId)]));

  const layer = ArtifactAppWindows.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(
          DesktopEnvironment.DesktopEnvironment,
          DesktopEnvironment.DesktopEnvironment.of({
            platform: input.platform ?? "darwin",
            isDevelopment: false,
            preloadPath: "/app/preload.js",
            appUserModelId: "com.specweave.studio",
            linuxApplicationsDir: LINUX_APPLICATIONS,
            stateDir: "/state",
            path: { join: (...parts: Array<string>) => parts.join("/") },
          } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
        ),
        Layer.mock(DesktopAssets.DesktopAssets)({
          iconPaths: Effect.succeed({
            ico: Option.some("/app/icon.ico"),
            icns: Option.some("/app/icon.icns"),
            png: Option.some("/app/icon.png"),
          }),
        }),
        Layer.mock(ElectronWindow.ElectronWindow)({
          create: (options, identity) =>
            Effect.sync(() => {
              const fake = fakeWindow(options);
              created.push(fake);
              identities.push(identity);
              return fake.window;
            }),
          registerSecondary: (window, options) =>
            Effect.sync(() => {
              registered.push({ window, role: options?.role });
            }),
          reveal: (window) =>
            Effect.sync(() => {
              revealed.push(window);
            }),
        }),
        Layer.mock(ElectronDialog.ElectronDialog)({
          showMessageBox: (options) =>
            Effect.sync(() => {
              messages.push(options);
              return { response: 0, checkboxChecked: false };
            }),
        }),
        Layer.mock(ElectronShell.ElectronShell)({
          openExternal: (url) =>
            Effect.sync(() => {
              external.push(String(url));
              return true;
            }),
        }),
        Layer.mock(ElectronTheme.ElectronTheme)({ shouldUseDarkColors: Effect.succeed(true) }),
        FileSystem.layerNoop({
          exists: (path) => Effect.succeed(files.has(path)),
          stat: (path) => {
            const text = files.get(path);
            if (special.has(path)) {
              return Effect.succeed({
                type: "FIFO",
                size: ByteSize.bytes(0),
              } as FileSystem.File.Info);
            }
            return text === undefined
              ? Effect.fail(notFound("stat", path))
              : Effect.succeed({
                  type: "File",
                  size: ByteSize.bytes(text.length),
                } as FileSystem.File.Info);
          },
          readFileString: (path) => {
            reads.push(path);
            const text = files.get(path);
            return text === undefined
              ? Effect.fail(notFound("readFileString", path))
              : Effect.succeed(text);
          },
        }),
        Layer.mock(ArtifactAppRecords.ArtifactAppRecords)({
          get: (installId) => Effect.succeed(Option.fromNullishOr(apps.get(installId))),
        }),
      ),
    ),
  );
  return { layer, created, identities, reads, registered, revealed, external, messages };
};

const emit = (map: Map<string, Array<Listener>>, event: string, ...args: Array<unknown>) => {
  for (const listener of map.get(event) ?? []) listener(...args);
};

describe("ArtifactAppWindows", () => {
  it.effect("opens a sandboxed window locked to the install's route", () => {
    const fixture = setup({ known: [ID] });
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      assert.equal(yield* windows.open(ID), "opened");
      const [fake] = fixture.created;
      assert.isDefined(fake);
      if (fake === undefined) return;

      const { options } = fake;
      assert.equal(options.title, "Board aa");
      assert.equal(options.width, 1000);
      assert.equal(options.height, 720);
      assert.equal(options.minWidth, 360);
      assert.equal(options.minHeight, 300);
      assert.equal(options.show, false);
      assert.deepEqual(options.webPreferences, {
        preload: "/app/preload.js",
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        additionalArguments: ["--studio-window-role=artifact-app", `--studio-artifact-app=${ID}`],
      });
      assert.notProperty(options, "icon");
      assert.notProperty(options, "titleBarOverlay");
      // The header runs under the buttons, as in the main window.
      assert.equal(options.titleBarStyle, "hiddenInset");
      assert.deepEqual(options.trafficLightPosition, { x: 16, y: 15 });
      // Registered as a page window, so it never stands in for the app.
      assert.deepEqual(fixture.registered, [{ window: fake.window, role: "page" }]);
      assert.deepEqual(fake.loaded, [WINDOW_URL]);
      assert.deepEqual(fake.appDetails, []);
      assert.deepEqual(
        yield* windows.installIdForWebContents(fake.window.webContents.id),
        Option.some(ID),
      );

      // Navigation away is stopped and web addresses go to the browser.
      let prevented = 0;
      const event = { preventDefault: () => (prevented += 1) };
      emit(fake.contentsListeners, "will-navigate", event, WINDOW_URL);
      assert.equal(prevented, 0);
      emit(fake.contentsListeners, "will-navigate", event, "https://example.com/next");
      emit(
        fake.contentsListeners,
        "will-redirect",
        { ...event, url: "studio://app/#/", isMainFrame: true },
        "studio://app/#/",
      );
      // A frame inside the page redirecting is stopped and opens nothing.
      emit(
        fake.contentsListeners,
        "will-redirect",
        { ...event, url: "https://example.com/framed", isMainFrame: false },
        "https://example.com/framed",
      );
      assert.equal(prevented, 3);
      emit(fake.contentsListeners, "will-navigate", event, "file:///etc/hosts");
      assert.equal(prevented, 4);
      assert.deepEqual(fake.openHandler?.({ url: "https://example.com/popup" }), {
        action: "deny",
      });
      assert.deepEqual(fake.openHandler?.({ url: "vscode://file/x" }), { action: "deny" });
      emit(fake.windowListeners, "page-title-updated", event);
      assert.equal(prevented, 5);
      yield* Effect.yieldNow;
      assert.deepEqual(fixture.external, ["https://example.com/next", "https://example.com/popup"]);

      // Shown once its page is ready.
      emit(fake.windowListeners, "ready-to-show");
      yield* Effect.yieldNow;
      assert.deepEqual(fixture.revealed, [fake.window]);

      // A second open focuses the same window.
      assert.equal(yield* windows.open(ID), "focused");
      assert.equal(fixture.created.length, 1);
      assert.deepEqual(fixture.revealed, [fake.window, fake.window]);

      yield* windows.close(ID);
      yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
      assert.equal(fake.closed, 1);
      assert.deepEqual(
        yield* windows.installIdForWebContents(fake.window.webContents.id),
        Option.none(),
      );
      assert.equal(yield* windows.open(ID), "opened");
      assert.equal(fixture.created.length, 2);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("holds every frame in the window to the version it shows", () => {
    const fixture = setup({ known: [ID] });
    const VERSION = "http://127.0.0.1:3773/assets/page?token=t";
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      yield* windows.open(ID);
      const [fake] = fixture.created;
      if (fake === undefined) return assert.fail("no window");
      const blocked = (eventName: string, url: string, isMainFrame: unknown = false) => {
        let prevented = false;
        emit(fake.contentsListeners, eventName, {
          url,
          isMainFrame,
          preventDefault: () => {
            prevented = true;
          },
        });
        return prevented;
      };
      const landed = (url: unknown, isMainFrame = false) =>
        emit(fake.contentsListeners, "did-frame-navigate", {}, url, 200, "OK", isMainFrame);

      // Before a version is set no frame may load anything, the page's own address included.
      assert.isTrue(blocked("will-frame-navigate", VERSION));
      assert.isFalse(yield* windows.isFrameOnVersion(ID));

      yield* windows.setVersionUrl(ID, Option.some(`${VERSION}#theme=dark`));
      assert.isTrue(yield* windows.isFrameOnVersion(ID));
      // The frame's own load, a reload and a theme fragment are the version.
      assert.isFalse(blocked("will-frame-navigate", VERSION));
      assert.isFalse(blocked("will-frame-navigate", `${VERSION}#theme=light`));
      assert.isFalse(blocked("will-redirect", VERSION));
      // A script, a form, a refresh or a nested frame going anywhere else is stopped.
      for (const target of [
        "https://example.com/next",
        "http://127.0.0.1:3773/assets/other?token=t",
        "http://127.0.0.1:3773/assets/page",
        "data:text/html,<p>x</p>",
        "blob:null/0f8fad5b-d9cb-469f-a165-70867728950e",
        "about:blank",
        "not a url",
      ]) {
        assert.isTrue(blocked("will-frame-navigate", target), target);
        assert.isTrue(blocked("will-redirect", target), target);
      }
      // An event that does not say which frame it is for is treated as a frame's.
      for (const unknown of [null, "yes", 0, 1]) {
        assert.isTrue(blocked("will-frame-navigate", "https://example.com/next", unknown));
        assert.isTrue(blocked("will-redirect", "https://example.com/next", unknown));
      }
      // The window's own document is not this guard's: `will-navigate` decides it.
      assert.isFalse(blocked("will-frame-navigate", "https://example.com/next", true));
      // Stopped frame navigations open nothing in the browser.
      yield* Effect.yieldNow;
      assert.deepEqual(fixture.external, []);

      // The version loading, and inline frames, leave the window on its version.
      landed(`${VERSION}#theme=dark`);
      landed("about:srcdoc");
      landed("about:blank");
      assert.isTrue(yield* windows.isFrameOnVersion(ID));
      // A frame seen anywhere else ends it, until a version is set again, and says so once.
      const strayed: Array<string> = [];
      yield* windows.onFrameStrayed(() => {
        throw new Error("a listener that fails");
      });
      yield* windows.onFrameStrayed((installId) => strayed.push(installId));
      landed("https://example.com/next");
      assert.isFalse(yield* windows.isFrameOnVersion(ID));
      assert.deepEqual(strayed, [ID]);
      landed(VERSION);
      landed("https://example.com/again");
      assert.isFalse(yield* windows.isFrameOnVersion(ID));
      assert.deepEqual(strayed, [ID]);
      yield* windows.setVersionUrl(ID, Option.some(VERSION));
      assert.isTrue(yield* windows.isFrameOnVersion(ID));
      landed(undefined);
      assert.isFalse(yield* windows.isFrameOnVersion(ID));
      assert.deepEqual(strayed, [ID, ID]);
      // A page process that ended is a new document: the version is over as well.
      yield* windows.setVersionUrl(ID, Option.some(VERSION));
      emit(fake.contentsListeners, "render-process-gone", {}, { reason: "crashed" });
      assert.isFalse(yield* windows.isFrameOnVersion(ID));
      assert.deepEqual(strayed, [ID, ID, ID]);
      // So is a window whose own document was replaced, by a reload say: the view that named
      // the version is gone, and no frame may load until the new view names one.
      yield* windows.setVersionUrl(ID, Option.some(VERSION));
      landed(WINDOW_URL, true);
      assert.isFalse(yield* windows.isFrameOnVersion(ID));
      assert.isTrue(blocked("will-frame-navigate", VERSION));
      assert.deepEqual(strayed, [ID, ID, ID, ID]);
      // The version's address answering with an error, or failing to load, is not the version.
      const failed = (code: number, isMainFrame = false) =>
        emit(fake.contentsListeners, "did-fail-load", {}, code, "x", VERSION, isMainFrame);
      for (const lost of [
        () => emit(fake.contentsListeners, "did-frame-navigate", {}, VERSION, 404, "x", false),
        () => emit(fake.contentsListeners, "did-frame-navigate", {}, VERSION, undefined, "", false),
        () => failed(-105),
        () => failed(-105, true),
      ]) {
        yield* windows.setVersionUrl(ID, Option.some(VERSION));
        strayed.length = 0;
        lost();
        assert.isFalse(yield* windows.isFrameOnVersion(ID));
        assert.deepEqual(strayed, [ID]);
      }
      // A navigation that was only stopped leaves the document where it was.
      yield* windows.setVersionUrl(ID, Option.some(VERSION));
      strayed.length = 0;
      failed(-3);
      failed(-3, true);
      assert.isTrue(yield* windows.isFrameOnVersion(ID));
      yield* windows.setVersionUrl(ID, Option.none());
      strayed.push(ID, ID, ID, ID);
      // With no version named there is nothing to end.
      landed(WINDOW_URL, true);
      assert.deepEqual(strayed, [ID, ID, ID, ID]);

      // An address that is not a web address sets no version at all.
      for (const bad of ["file:///etc/passwd", "studio://app/", "data:text/html,x", "nope"]) {
        yield* windows.setVersionUrl(ID, Option.some(bad));
        assert.isFalse(yield* windows.isFrameOnVersion(ID), bad);
        assert.isTrue(blocked("will-frame-navigate", bad), bad);
      }
      yield* windows.setVersionUrl(ID, Option.some(VERSION));
      yield* windows.setVersionUrl(ID, Option.none());
      assert.isTrue(blocked("will-frame-navigate", VERSION));

      // Unknown installs have no window and no version.
      const other = "b".repeat(32);
      yield* windows.setVersionUrl(other, Option.some(VERSION));
      assert.isFalse(yield* windows.isFrameOnVersion(other));
      assert.deepEqual(yield* windows.windowForInstall(other), Option.none());
      assert.deepEqual(yield* windows.windowForInstall(ID), Option.some(fake.window));

      // The quit shortcut in an installed page closes that page, never the whole app.
      const press = (input: Record<string, unknown>) => {
        let prevented = false;
        emit(
          fake.contentsListeners,
          "before-input-event",
          {
            preventDefault: () => {
              prevented = true;
            },
          },
          { type: "keyDown", meta: false, control: false, alt: false, shift: false, ...input },
        );
        return prevented;
      };
      assert.isFalse(press({ key: "w", meta: true }));
      assert.isFalse(press({ key: "q", control: true }));
      assert.equal(fake.closed, 0);

      // Closing tells the listeners once and forgets the version.
      const closed: Array<string> = [];
      yield* windows.onClosed(() => {
        throw new Error("a listener that fails");
      });
      yield* windows.onClosed((installId) => closed.push(installId));
      yield* windows.setVersionUrl(ID, Option.some(VERSION));
      // Command-Q closes the page, and the shortcut never reaches the menu's Quit.
      assert.isTrue(press({ key: "Q", meta: true }));
      assert.equal(fake.closed, 1);
      assert.deepEqual(closed, [ID]);
      assert.isFalse(yield* windows.isFrameOnVersion(ID));
      assert.isTrue(blocked("will-frame-navigate", VERSION));

      // The install's next window starts with no version: the closed one's does not carry over.
      assert.equal(yield* windows.open(ID), "opened");
      const next = fixture.created[1];
      if (next === undefined) return assert.fail("no second window");
      assert.isFalse(yield* windows.isFrameOnVersion(ID));
      let prevented = false;
      emit(next.contentsListeners, "will-frame-navigate", {
        url: VERSION,
        isMainFrame: false,
        preventDefault: () => {
          prevented = true;
        },
      });
      assert.isTrue(prevented);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("gives each window its own taskbar identity and icon on Windows", () => {
    const fixture = setup({ platform: "win32", known: [ID] });
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      yield* windows.open(ID);
      const [fake] = fixture.created;
      assert.deepEqual(fake?.appDetails, [{ appId: `com.specweave.studio.artifactapp.${ID}` }]);
      assert.equal(fake?.options.icon, "/app/icon.ico");
      // The app's appearance sync updates this overlay on every app window.
      assert.equal(fake?.options.titleBarStyle, "hidden");
      assert.deepEqual(fake?.options.titleBarOverlay, {
        color: "#01000000",
        height: 40,
        symbolColor: "#f8fafc",
      });
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("uses the page's own icon for its window on Windows and Linux once it has one", () =>
    Effect.gen(function* () {
      for (const [platform, file] of [
        ["win32", `/state/artifact-app-icons/${ID}.ico`],
        ["linux", `/state/artifact-app-icons/${ID}.png`],
      ] as const) {
        const fixture = setup({ platform, known: [ID], files: { [file]: "icon" } });
        yield* Effect.gen(function* () {
          const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
          yield* windows.open(ID);
          assert.equal(fixture.created[0]?.options.icon, file);
        }).pipe(Effect.provide(fixture.layer));
      }
      // Without its file yet, the window keeps the app's icon.
      const fixture = setup({ platform: "linux", known: [ID] });
      yield* Effect.gen(function* () {
        const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
        yield* windows.open(ID);
        assert.equal(fixture.created[0]?.options.icon, "/app/icon.png");
      }).pipe(Effect.provide(fixture.layer));
    }),
  );

  const entryFor = (installId: string) =>
    `[Desktop Entry]\nType=Application\nName=Board\nExec=xdg-open "x"\nX-SpecWithCode-Artifact-App=${installId}\n`;

  it("recognizes only a desktop entry that names the install", () => {
    assert.isTrue(ArtifactAppWindows.isArtifactAppLinuxEntry(entryFor(ID), ID));
    assert.isFalse(ArtifactAppWindows.isArtifactAppLinuxEntry(entryFor(idFor(1)), ID));
    assert.isFalse(ArtifactAppWindows.isArtifactAppLinuxEntry("", ID));
    assert.isFalse(ArtifactAppWindows.isArtifactAppLinuxEntry(`#!/bin/sh\n${entryFor(ID)}`, ID));
    // Cut short: no Type, Name or Exec, so the dock would not list it.
    assert.isFalse(
      ArtifactAppWindows.isArtifactAppLinuxEntry(
        `[Desktop Entry]\nX-SpecWithCode-Artifact-App=${ID}\n`,
        ID,
      ),
    );
  });

  it.effect("never reads a launcher path that is not a regular file", () => {
    const pipe = `${LINUX_APPLICATIONS}/specwithcode-app-${ID}.desktop`;
    const fixture = setup({ platform: "linux", known: [ID], special: [pipe] });
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      yield* windows.open(ID);
      assert.deepEqual(fixture.reads, []);
      assert.deepEqual(fixture.identities, [undefined]);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("gives a Linux window its launcher's desktop id while the launcher is there", () => {
    const fixture = setup({
      platform: "linux",
      known: [ID, idFor(1), idFor(2)],
      files: {
        [`${LINUX_APPLICATIONS}/specwithcode-app-${ID}.desktop`]: entryFor(ID),
        // Something else took the launcher's name.
        [`${LINUX_APPLICATIONS}/specwithcode-app-${idFor(2)}.desktop`]: "[Desktop Entry]\n",
      },
    });
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      yield* windows.open(ID);
      // No launcher, or not this install's: the window stays SpecWithCode's rather
      // than an unknown app.
      yield* windows.open(idFor(1));
      yield* windows.open(idFor(2));
      assert.deepEqual(fixture.identities, [
        { linuxDesktopName: `specwithcode-app-${ID}.desktop` },
        undefined,
        undefined,
      ]);
      assert.deepEqual(fixture.created[0]?.appDetails, []);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("keeps the app's own identity on other systems", () => {
    const fixture = setup({
      platform: "win32",
      known: [ID],
      files: { [`${LINUX_APPLICATIONS}/specwithcode-app-${ID}.desktop`]: entryFor(ID) },
    });
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      yield* windows.open(ID);
      assert.deepEqual(fixture.identities, [undefined]);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("ignores installs that are not recorded or malformed", () => {
    const fixture = setup({ known: [] });
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      assert.equal(yield* windows.open(ID), "unknown");
      assert.equal(yield* windows.open("../../etc"), "unknown");
      assert.equal(fixture.created.length, 0);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("opens at most ten windows and says so on the eleventh", () => {
    const ids = Array.from({ length: 11 }, (_, index) => idFor(index + 1));
    const fixture = setup({ known: ids });
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      const results = yield* Effect.forEach(ids, (installId) => windows.open(installId));
      assert.deepEqual(results, [...Array.from({ length: 10 }, () => "opened"), "limit"]);
      assert.equal(fixture.created.length, 10);
      yield* Effect.yieldNow;
      assert.equal(fixture.messages.length, 1);
      assert.equal(fixture.messages[0]?.message, "Too many installed pages are open");

      // Closing one makes room.
      fixture.created[0]?.window.close();
      assert.equal(yield* windows.open(ids[10]!), "opened");
    }).pipe(Effect.provide(fixture.layer));
  });
});

describe("ArtifactAppWindows in app shims", () => {
  const fakeShim = () => {
    const shim = {
      connected: true,
      quits: 0,
      isConnected: () => shim.connected,
      quit: () => {
        shim.quits += 1;
        shim.connected = false;
      },
    };
    return shim;
  };

  it.effect("opens the window in the shim, shows it there and quits the shim with it", () => {
    const fixture = setup({ known: [ID] });
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      const shim = fakeShim();
      const appShim = shim as unknown as Electron.AppShimHost;
      assert.equal(yield* windows.open(ID, { appShim }), "opened");
      const [fake] = fixture.created;
      if (fake === undefined) return assert.fail("no window");
      assert.strictEqual(fake.options.appShim, appShim);
      // The shim's own menu owns Command-Q there.
      assert.isUndefined(fake.contentsListeners.get("before-input-event"));
      emit(fake.windowListeners, "ready-to-show");
      yield* Effect.yieldNow;
      assert.equal(fake.shown, 1);
      // Shown by the shim, never through app.focus, which would bring SpecWithCode forward.
      assert.deepEqual(fixture.revealed, []);
      assert.deepEqual(yield* windows.shimInstallIds, [ID]);

      // The same shim again (its Dock icon clicked) brings the window forward.
      assert.equal(yield* windows.open(ID, { appShim }), "focused");
      assert.equal(fixture.created.length, 1);
      assert.equal(fake.shown, 2);

      fake.window.close();
      assert.equal(shim.quits, 1);
      assert.deepEqual(yield* windows.shimInstallIds, []);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("replaces a window open outside the shim and releases it at once", () => {
    const fixture = setup({ known: [ID] });
    return Effect.gen(function* () {
      const windows = yield* ArtifactAppWindows.ArtifactAppWindows;
      const closed: Array<string> = [];
      yield* windows.onClosed((installId) => closed.push(installId));
      assert.equal(yield* windows.open(ID), "opened");
      const shim = fakeShim();
      assert.equal(
        yield* windows.open(ID, { appShim: shim as unknown as Electron.AppShimHost }),
        "opened",
      );
      const [outside, inside] = fixture.created;
      assert.equal(outside?.closed, 1);
      assert.isDefined(inside?.options.appShim);
      assert.deepEqual(closed, [ID]);
      assert.deepEqual(yield* windows.windowForInstall(ID), Option.some(inside!.window));
      // A shim that went away is not reopened after a restart.
      shim.connected = false;
      assert.deepEqual(yield* windows.shimInstallIds, []);
      // A plain open still focuses the shim's window rather than making a second one.
      assert.equal(yield* windows.open(ID), "focused");
      assert.equal(fixture.created.length, 2);
    }).pipe(Effect.provide(fixture.layer));
  });
});
