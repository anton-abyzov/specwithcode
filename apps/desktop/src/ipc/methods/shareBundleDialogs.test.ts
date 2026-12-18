import type * as Electron from "electron";
import { ORCHESTRATION_PROTOCOL_VERSION } from "@specweave-studio/contracts";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { vi } from "vite-plus/test";
vi.mock("electron", () => ({ app: { getPath: (key: string) => "/" + key } }));
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ElectronWindow } from "../../electron/ElectronWindow.ts";
import { ElectronDialog } from "../../electron/ElectronDialog.ts";
import { DesktopAppSettings } from "../../settings/DesktopAppSettings.ts";
import { pickSaveFile, zipSuggestion, shareDownloads } from "./shareBundleDialogs.ts";
it("suggests a filename without taking a directory from the title", () => {
  expect(zipSuggestion("../a\\b")).toBe("-a-b.zip");
  expect(zipSuggestion("...")).toBe("bundle.zip");
  expect(zipSuggestion("Cafe\u0301")).toBe("Café.zip");
});
it.each([
  ["a:b*c?", "a-b-c-.zip"],
  ["a\u0001b", "a-b.zip"],
  ["a".repeat(100), "a".repeat(60) + ".zip"],
  ["a".repeat(59) + " b", "a".repeat(59) + ".zip"],
  ["name. ", "name.zip"],
  ["nUl", "nUl-bundle.zip"],
  ["COM1", "COM1-bundle.zip"],
  ["con.txt", "con-bundle.txt.zip"],
])("suggests a portable name for %s", (name, expected) =>
  expect(zipSuggestion(name)).toBe(expected),
);
it.effect.each([false, true])(
  "refuses an unknown window with local enabled = %s",
  (localEnvironmentEnabled) =>
    Effect.gen(function* () {
      let checked = false;
      const result = yield* pickSaveFile.handler("Example", { sender: { id: 42 } }).pipe(
        Effect.provide(Path.layer),
        Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({})),
        Effect.provideService(DesktopAppSettings, {
          get: Effect.succeed({ localEnvironmentEnabled }),
        } as DesktopAppSettings["Service"]),
        Effect.provideService(ElectronWindow, {
          appWindows: Effect.sync(() => {
            checked = true;
            return [];
          }),
        } as unknown as ElectronWindow["Service"]),
        Effect.provideService(ElectronDialog, {
          pickSaveFile: () => Effect.die("unexpected save dialog"),
        } as unknown as ElectronDialog["Service"]),
      );
      expect(result).toBeNull();
      expect(checked).toBe(localEnvironmentEnabled);
    }),
);

it.effect("refuses a registered page window even when the general lookup finds it", () =>
  Effect.gen(function* () {
    const page = { webContents: { id: 42 } };
    const result = yield* pickSaveFile.handler("Example", { sender: { id: 42 } }).pipe(
      Effect.provide(Path.layer),
      Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({})),
      Effect.provideService(DesktopAppSettings, {
        get: Effect.succeed({ localEnvironmentEnabled: true }),
      } as DesktopAppSettings["Service"]),
      Effect.provideService(ElectronWindow, {
        appWindows: Effect.succeed([{ webContents: { id: 1 } }]),
        appWindowForWebContents: () => Effect.succeedSome(page),
      } as unknown as ElectronWindow["Service"]),
      Effect.provideService(ElectronDialog, {
        pickSaveFile: () => Effect.die("unexpected save dialog"),
      } as unknown as ElectronDialog["Service"]),
    );
    expect(result).toBeNull();
  }),
);

it.effect("opens the picker in Downloads for an app window", () =>
  Effect.gen(function* () {
    const owner = { webContents: { id: 42 } };
    const pick = vi.fn(() => Effect.succeedSome("/downloads/Example.zip"));
    const result = yield* pickSaveFile.handler("Example", { sender: { id: 42 } }).pipe(
      Effect.provide(Path.layer),
      Effect.provideService(FileSystem.FileSystem, FileSystem.makeNoop({})),
      Effect.provideService(DesktopAppSettings, {
        get: Effect.succeed({ localEnvironmentEnabled: true }),
      } as DesktopAppSettings["Service"]),
      Effect.provideService(ElectronWindow, {
        appWindows: Effect.succeed([owner]),
      } as unknown as ElectronWindow["Service"]),
      Effect.provideService(ElectronDialog, {
        pickSaveFile: pick,
      } as unknown as ElectronDialog["Service"]),
    );
    expect(result).toBe("/downloads/Example.zip");
    expect(pick).toHaveBeenCalledWith({
      owner: Option.some(owner),
      defaultPath: "/downloads/Example.zip",
    });
  }),
);

const archiveUrl =
  "https://machine.example/api/share-bundles/view/" +
  "a".repeat(32) +
  "." +
  "b".repeat(64) +
  ".own.1.1800000000000." +
  "c".repeat(64) +
  "/zip";
function setupDownload() {
  const { observe, download } = shareDownloads();
  const mainFrame = {};
  const preventDefault = vi.fn();
  const setSaveDialogOptions = vi.fn();
  let listener: (event: unknown, item: unknown, source: unknown) => void;
  const session = {
    on: vi.fn((_: string, cb: typeof listener) => {
      listener = cb;
    }),
    removeListener: vi.fn(),
  };
  const contents = {
    id: 42,
    mainFrame,
    session,
    isDestroyed: () => false,
    once: vi.fn(),
    removeListener: vi.fn(),
    downloadURL: vi.fn((url: string) => {
      listener(
        { preventDefault },
        { getURLChain: () => [url], getMimeType: () => "application/zip", setSaveDialogOptions },
        contents,
      );
    }),
  };
  const upgrade = (statusCode = 101) =>
    observe({
      frame: mainFrame as Electron.WebFrameMain,
      webContents: contents as unknown as Electron.WebContents,
      statusCode,
      resourceType: "webSocket",
      url:
        "wss://machine.example/ws?wsTicket=fixture&orchestrationProtocol=" +
        ORCHESTRATION_PROTOCOL_VERSION,
    });
  const invoke = (url: string, app = true, frame = mainFrame) =>
    download
      .handler(url, { sender: { id: 42 }, senderFrame: frame })
      .pipe(
        Effect.provideService(ElectronWindow, {
          appWindows: Effect.succeed(app ? [{ webContents: contents }] : []),
        } as unknown as ElectronWindow["Service"]),
      );
  return { invoke, upgrade, contents, setSaveDialogOptions, preventDefault };
}
it.effect("only a connected app main frame can start the matching zip download", () =>
  Effect.gen(function* () {
    const { invoke, upgrade, contents, setSaveDialogOptions } = setupDownload();
    expect(yield* invoke(archiveUrl)).toBe(false);
    upgrade(403);
    expect(yield* invoke(archiveUrl)).toBe(false);
    upgrade();
    expect(yield* invoke(archiveUrl, false)).toBe(false);
    expect(yield* invoke(archiveUrl, true, {})).toBe(false);
    for (const url of [
      archiveUrl.replace("machine.", "other."),
      archiveUrl.replace("https:", "http:"),
      archiveUrl.replace("machine.", "user@machine."),
      archiveUrl + "?redirect=1",
      archiveUrl + "#x",
      archiveUrl.replace("/zip", "/f/file"),
      archiveUrl.replace("/view/", "/view/x/../"),
      "https://machine.example/api/share-bundles/view/fake/zip",
    ]) {
      expect(yield* invoke(url)).toBe(false);
    }
    expect(contents.downloadURL).not.toHaveBeenCalled();
    expect(yield* invoke(archiveUrl)).toBe(true);
    expect(contents.downloadURL).toHaveBeenCalledExactlyOnceWith(archiveUrl);
    expect(setSaveDialogOptions).toHaveBeenCalledTimes(1);
    expect(contents.session.removeListener).toHaveBeenCalledWith(
      "will-download",
      expect.any(Function),
    );
  }),
);
