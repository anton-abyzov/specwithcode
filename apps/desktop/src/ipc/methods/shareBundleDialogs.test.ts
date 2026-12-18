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
        Effect.provideService(DesktopAppSettings, {
          get: Effect.succeed({ localEnvironmentEnabled }),
        } as DesktopAppSettings["Service"]),
        Effect.provideService(ElectronWindow, {
          appWindowForWebContents: () => {
            checked = true;
            return Effect.succeedNone;
          },
        } as unknown as ElectronWindow["Service"]),
        Effect.provideService(ElectronDialog, {
          pickSaveFile: () => Effect.die("unexpected save dialog"),
        } as unknown as ElectronDialog["Service"]),
      );
      expect(result).toBeNull();
      expect(checked).toBe(localEnvironmentEnabled);
    }),
);
