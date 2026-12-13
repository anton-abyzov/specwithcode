import { DesktopOpenRequestSchema } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopLooseFileGrant from "../../app/DesktopLooseFileGrant.ts";
import * as DesktopOpenFile from "../../app/DesktopOpenFile.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { TAKE_OPEN_REQUESTS_CHANNEL } from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

/**
 * Hands the main window the files and links waiting to be opened. Any other
 * window gets nothing and leaves the queue as it is. Each file the operating
 * system handed over goes with a one-file grant when the server makes one
 * (1728 D-03): the window asks only once it is connected, so the server is up.
 */
export const takeOpenRequests = DesktopIpc.makeIpcMethod({
  channel: TAKE_OPEN_REQUESTS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(DesktopOpenRequestSchema),
  handler: Effect.fn("desktop.ipc.openFile.take")(function* (_input, event) {
    const openFile = yield* DesktopOpenFile.DesktopOpenFile;
    const main = yield* (yield* ElectronWindow.ElectronWindow).main;
    if (
      event === undefined ||
      Option.isNone(main) ||
      main.value.isDestroyed() ||
      main.value.webContents.id !== event.sender.id
    )
      return [];
    const grants = yield* DesktopLooseFileGrant.DesktopLooseFileGrant;
    return yield* DesktopLooseFileGrant.attachLooseFileGrants(
      yield* openFile.take,
      grants.grantFor,
    );
  }),
});
