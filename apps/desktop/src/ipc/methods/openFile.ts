import { DesktopOpenRequestSchema } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopOpenFile from "../../app/DesktopOpenFile.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { TAKE_OPEN_REQUESTS_CHANNEL } from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

/**
 * Hands the main window the files and links waiting to be opened. Any other
 * window gets nothing and leaves the queue as it is.
 */
export const takeOpenRequests = DesktopIpc.makeIpcMethod({
  channel: TAKE_OPEN_REQUESTS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(DesktopOpenRequestSchema),
  handler: Effect.fn("desktop.ipc.openFile.take")(function* (_input, event) {
    const openFile = yield* DesktopOpenFile.DesktopOpenFile;
    const main = yield* (yield* ElectronWindow.ElectronWindow).currentMainOrFirst;
    if (
      event === undefined ||
      Option.isNone(main) ||
      main.value.isDestroyed() ||
      main.value.webContents.id !== event.sender.id
    )
      return [];
    return yield* openFile.take;
  }),
});
