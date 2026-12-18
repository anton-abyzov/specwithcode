import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { beforeEach, vi } from "vite-plus/test";

import * as ElectronDialog from "./ElectronDialog.ts";

const { showMessageBoxMock, showOpenDialogMock, showErrorBoxMock } = vi.hoisted(() => ({
  showMessageBoxMock: vi.fn(),
  showOpenDialogMock: vi.fn(),
  showErrorBoxMock: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: (key: string) => key },
  dialog: {
    showMessageBox: showMessageBoxMock,
    showSaveDialog: showOpenDialogMock,
    showOpenDialog: showOpenDialogMock,
    showErrorBox: showErrorBoxMock,
  },
}));

describe("ElectronDialog", () => {
  it.effect("treats an empty path as cancellation", () =>
    Effect.gen(function* () {
      showOpenDialogMock.mockResolvedValueOnce({ canceled: false, filePath: "" });
      assert.deepStrictEqual(
        yield* ElectronDialog.make.pickSaveFile({ owner: Option.none(), defaultPath: "notes.zip" }),
        Option.none(),
      );
    }),
  );
  it.effect("offers a zip destination and respects cancellation", () =>
    Effect.gen(function* () {
      const input = { owner: Option.none(), defaultPath: "notes.zip" };
      showOpenDialogMock
        .mockResolvedValueOnce({ canceled: true, filePath: "ignored.zip" })
        .mockResolvedValueOnce({ canceled: false, filePath: "/tmp/notes.zip" });
      assert.deepStrictEqual(yield* ElectronDialog.make.pickSaveFile(input), Option.none());
      assert.deepStrictEqual(
        yield* ElectronDialog.make.pickSaveFile(input),
        Option.some("/tmp/notes.zip"),
      );
      assert.deepStrictEqual(showOpenDialogMock.mock.calls[0], [
        {
          defaultPath: NodePath.join("downloads", "notes.zip"),
          filters: [{ name: "ZIP", extensions: ["zip"] }],
        },
      ]);
    }),
  );
  it.effect.each([
    ["notes", "notes.zip"],
    ["notes.ZIP", "notes.ZIP"],
    ["notes.zip", "notes.zip"],
  ])("handles the suffix on %s", ([filePath, expected]) =>
    Effect.gen(function* () {
      showOpenDialogMock.mockResolvedValueOnce({ canceled: false, filePath });
      assert.deepStrictEqual(
        yield* ElectronDialog.make.pickSaveFile({
          owner: Option.none(),
          defaultPath: "example.zip",
        }),
        Option.some(expected),
      );
    }),
  );
  beforeEach(() => {
    showMessageBoxMock.mockReset();
    showOpenDialogMock.mockReset();
    showErrorBoxMock.mockReset();
  });

  it.effect("titles the folder picker and names its confirm button when asked", () =>
    Effect.gen(function* () {
      showOpenDialogMock.mockResolvedValue({ canceled: false, filePaths: ["/workspace/app"] });
      const dialog = yield* ElectronDialog.ElectronDialog;

      const picked = yield* dialog.pickFolder({
        owner: Option.none(),
        defaultPath: Option.some("/workspace"),
        title: " Choose a project folder ",
        buttonLabel: "Add project",
      });

      assert.deepStrictEqual(picked, Option.some("/workspace/app"));
      assert.deepStrictEqual(showOpenDialogMock.mock.calls[0], [
        {
          properties: ["openDirectory", "createDirectory"],
          defaultPath: "/workspace",
          title: "Choose a project folder",
          message: "Choose a project folder",
          buttonLabel: "Add project",
        },
      ]);
    }).pipe(Effect.provide(ElectronDialog.layer)),
  );

  it.effect("keeps the system's own title and button when none are given", () =>
    Effect.gen(function* () {
      showOpenDialogMock.mockResolvedValue({ canceled: true, filePaths: [] });
      const dialog = yield* ElectronDialog.ElectronDialog;

      yield* dialog.pickFolder({ owner: Option.none(), defaultPath: Option.none(), title: "  " });

      assert.deepStrictEqual(showOpenDialogMock.mock.calls[0], [
        { properties: ["openDirectory", "createDirectory"] },
      ]);
    }).pipe(Effect.provide(ElectronDialog.layer)),
  );

  it.effect("opens a single-file picker when multiple selections are disabled", () =>
    Effect.gen(function* () {
      showOpenDialogMock.mockResolvedValue({
        canceled: false,
        filePaths: ["/pictures/icon.png"],
      });
      const dialog = yield* ElectronDialog.ElectronDialog;

      const paths = yield* dialog.pickFiles({
        owner: Option.none(),
        defaultPath: Option.some("/project"),
        filters: [{ name: "Images", extensions: ["png"] }],
        multiple: false,
      });

      assert.deepEqual(paths, ["/pictures/icon.png"]);
      assert.deepEqual(showOpenDialogMock.mock.calls, [
        [
          {
            defaultPath: "/project",
            filters: [{ name: "Images", extensions: ["png"] }],
            properties: ["openFile"],
          },
        ],
      ]);
    }).pipe(Effect.provide(ElectronDialog.layer)),
  );

  it.effect("preserves message box request context and cause", () =>
    Effect.gen(function* () {
      const cause = new Error("message box failed");
      showMessageBoxMock.mockRejectedValue(cause);
      const dialog = yield* ElectronDialog.ElectronDialog;

      const error = yield* Effect.flip(
        dialog.showMessageBox({
          type: "warning",
          title: "Unsaved changes",
          message: "Discard changes?",
          detail: "This cannot be undone.",
          buttons: ["Cancel", "Discard"],
        }),
      );

      assert.instanceOf(error, ElectronDialog.ElectronDialogShowMessageBoxError);
      assert.strictEqual(error.type, "warning");
      assert.strictEqual(error.titleLength, "Unsaved changes".length);
      assert.strictEqual(error.messageLength, "Discard changes?".length);
      assert.strictEqual(error.detailLength, "This cannot be undone.".length);
      assert.strictEqual(error.buttonCount, 2);
      assert.notProperty(error, "title");
      assert.notProperty(error, "dialogMessage");
      assert.notProperty(error, "dialogDetail");
      assert.notProperty(error, "buttons");
      assert.strictEqual(error.cause, cause);
      assert.include(error.message, "warning");
      assert.notInclude(error.message, "Unsaved changes");
      assert.notInclude(error.message, "Discard changes?");
      assert.notInclude(error.message, "This cannot be undone.");
      assert.notInclude(error.message, "Cancel");
      assert.notInclude(error.message, "Discard");
      assert.notInclude(error.message, cause.message);
    }).pipe(Effect.provide(ElectronDialog.layer)),
  );

  it.effect("preserves error box request context and cause in the defect", () =>
    Effect.gen(function* () {
      const cause = new Error("error box failed");
      showErrorBoxMock.mockImplementation(() => {
        throw cause;
      });
      const dialog = yield* ElectronDialog.ElectronDialog;

      const exit = yield* Effect.exit(dialog.showErrorBox("Startup failed", "Could not start."));

      assert.isTrue(exit._tag === "Failure");
      if (exit._tag === "Success") return;
      const error = Cause.squash(exit.cause);
      assert.instanceOf(error, ElectronDialog.ElectronDialogShowErrorBoxError);
      assert.strictEqual(error.titleLength, "Startup failed".length);
      assert.strictEqual(error.contentLength, "Could not start.".length);
      assert.notProperty(error, "title");
      assert.notProperty(error, "content");
      assert.strictEqual(error.cause, cause);
      assert.notInclude(error.message, "Startup failed");
      assert.notInclude(error.message, "Could not start.");
      assert.notInclude(error.message, cause.message);
    }).pipe(Effect.provide(ElectronDialog.layer)),
  );
});
