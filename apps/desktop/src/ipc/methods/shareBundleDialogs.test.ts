import * as NodeEvents from "node:events";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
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
  const { observe, download, onDownload } = shareDownloads();
  const mainFrame = {};
  const contents = Object.assign(new NodeEvents.EventEmitter(), {
    id: 42,
    mainFrame,
    isDestroyed: () => false,
    downloadURL: vi.fn(),
  });
  function headers(url = archiveUrl, chain = [url], mime = "application/zip", source = contents) {
    const event = { preventDefault: vi.fn() };
    const item = Object.assign(new NodeEvents.EventEmitter(), {
      cancel: vi.fn(() => {
        item.emit("done", {}, "cancelled");
      }),
      getURLChain: () => chain,
      getMimeType: () => mime,
      setSaveDialogOptions: vi.fn(),
    });
    onDownload(
      event as unknown as Electron.Event,
      item as unknown as Electron.DownloadItem,
      source as unknown as Electron.WebContents,
    );
    return { item, event };
  }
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
    download.handler(url, { sender: { id: 42 }, senderFrame: frame }).pipe(
      Effect.provideService(ElectronWindow, {
        appWindows: Effect.succeed(app ? [{ webContents: contents }] : []),
      } as unknown as ElectronWindow["Service"]),
    );
  const begin = (url = archiveUrl) =>
    invoke(url).pipe(Effect.forkChild({ startImmediately: true }));
  return { invoke, upgrade, contents, headers, begin };
}
it.effect("only a connected app main frame can start the matching zip download", () =>
  Effect.gen(function* () {
    const { invoke, upgrade, contents, headers, begin } = setupDownload();
    expect(yield* invoke(archiveUrl)).toBe("failed");
    upgrade(403);
    expect(yield* invoke(archiveUrl)).toBe("failed");
    upgrade();
    expect(yield* invoke(archiveUrl, false)).toBe("failed");
    expect(yield* invoke(archiveUrl, true, {})).toBe("failed");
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
      expect(yield* invoke(url)).toBe("failed");
    }
    expect(contents.downloadURL).not.toHaveBeenCalled();
    const attempt = yield* begin();
    expect(contents.downloadURL).toHaveBeenCalledExactlyOnceWith(archiveUrl);
    const { item } = headers();
    expect(item.setSaveDialogOptions).toHaveBeenCalledTimes(1);
    expect(attempt.pollUnsafe()).toBeUndefined();
    item.emit("done", {}, "completed");
    expect(yield* Fiber.join(attempt)).toBe("completed");
    expect(contents.listenerCount("destroyed")).toBe(0);
    expect(item.listenerCount("updated")).toBe(0);
    expect(item.listenerCount("done")).toBe(0);
  }),
);
it.effect(
  "bounds deferred headers but never the picker or transfer and blocks a late first response",
  () =>
    Effect.gen(function* () {
      const { upgrade, headers, begin, invoke, contents } = setupDownload();
      upgrade();
      const first = yield* begin();
      yield* TestClock.adjust("31 seconds");
      expect(yield* Fiber.join(first)).toBe("failed");
      expect(yield* invoke(archiveUrl)).toBe("failed");
      const url = archiveUrl.replace("1800000000000", "1800000000001");
      const retry = yield* begin(url);
      expect(headers().event.preventDefault).toHaveBeenCalledTimes(1);
      yield* TestClock.adjust("28 seconds");
      const { item } = headers(url);
      yield* TestClock.adjust("2 minutes");
      expect(retry.pollUnsafe()).toBeUndefined();
      item.emit("updated", {}, "progressing");
      yield* TestClock.adjust("2 hours");
      expect(retry.pollUnsafe()).toBeUndefined();
      item.emit("done", {}, "completed");
      expect(yield* Fiber.join(retry)).toBe("completed");
      expect(contents.downloadURL).toHaveBeenCalledTimes(2);
    }),
);
it.effect.each(["cancelled", "interrupted", "updated", "destroyed"])(
  "settles %s once and permits a second attempt",
  (mode) =>
    Effect.gen(function* () {
      const { upgrade, headers, begin, contents } = setupDownload();
      upgrade();
      const first = yield* begin();
      const { item } = headers();
      if (mode === "updated") item.emit("updated", {}, "interrupted");
      else if (mode === "destroyed") contents.emit("destroyed");
      else item.emit("done", {}, mode);
      expect(yield* Fiber.join(first)).toBe(mode === "cancelled" ? "cancelled" : "failed");
      expect(item.cancel).toHaveBeenCalledTimes(mode === "updated" || mode === "destroyed" ? 1 : 0);
      expect(contents.listenerCount("destroyed")).toBe(0);
      expect(item.listenerCount("updated")).toBe(0);
      expect(item.listenerCount("done")).toBe(0);
      const retry = yield* begin();
      headers().item.emit("done", {}, "completed");
      expect(yield* Fiber.join(retry)).toBe("completed");
    }),
);
it.effect("rejects foreign sources, redirects and non-zip responses", () =>
  Effect.gen(function* () {
    const { upgrade, headers, begin } = setupDownload();
    upgrade();
    const first = yield* begin();
    expect(
      headers(archiveUrl, [archiveUrl], "application/zip", setupDownload().contents).event
        .preventDefault,
    ).toHaveBeenCalledOnce();
    expect(first.pollUnsafe()).toBeUndefined();
    expect(
      headers(archiveUrl, [archiveUrl, "https://other.example/"]).event.preventDefault,
    ).toHaveBeenCalledOnce();
    expect(yield* Fiber.join(first)).toBe("failed");
    const second = yield* begin();
    expect(
      headers(archiveUrl, [archiveUrl], "text/html").event.preventDefault,
    ).toHaveBeenCalledOnce();
    expect(yield* Fiber.join(second)).toBe("failed");
  }),
);
