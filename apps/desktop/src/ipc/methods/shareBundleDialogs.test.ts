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
import { pickSaveFile, zipSuggestion } from "./shareBundleDialogs.ts";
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
