import * as Path from "effect/Path";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ElectronWindow } from "../../electron/ElectronWindow.ts";
import { ElectronDialog } from "../../electron/ElectronDialog.ts";
import { DesktopAppSettings } from "../../settings/DesktopAppSettings.ts";
import { PICK_SAVE_FILE_CHANNEL } from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export function zipSuggestion(title: string) {
  const name = Array.from(
    title
      .normalize("NFC")
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, "-")
      .trim(),
  )
    .slice(0, 60)
    .join("");
  const safe = name.replace(/^\.+|[.\s]+$/g, "") || "bundle";
  const device = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?=\.|$)/i;
  return safe.replace(device, (base) => base.trimEnd() + "-bundle") + ".zip";
}
export const pickSaveFile = makeIpcMethod({
  channel: PICK_SAVE_FILE_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(200)),
  result: Schema.NullOr(Schema.String),
  handler: Effect.fn("desktop.ipc.pickSaveFile")(function* (title, event) {
    const settings = yield* DesktopAppSettings;
    if (!event || !(yield* settings.get).localEnvironmentEnabled) return null;
    const windows = yield* ElectronWindow;
    const owner = Option.fromNullishOr(
      (yield* windows.appWindows).find((window) => window.webContents.id === event.sender.id),
    );
    if (Option.isNone(owner)) return null;
    const path = yield* Path.Path;
    const defaultPath = path.join(Electron.app.getPath("downloads"), zipSuggestion(title));
    const dialog = yield* ElectronDialog;
    return Option.getOrNull(yield* dialog.pickSaveFile({ owner, defaultPath }));
  }),
});
