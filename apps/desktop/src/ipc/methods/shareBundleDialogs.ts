import {
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@specweave-studio/contracts";
import * as Path from "effect/Path";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ElectronWindow } from "../../electron/ElectronWindow.ts";
import { ElectronDialog } from "../../electron/ElectronDialog.ts";
import { DesktopAppSettings } from "../../settings/DesktopAppSettings.ts";
import { DOWNLOAD_SHARE_ZIP_CHANNEL, PICK_SAVE_FILE_CHANNEL } from "../channels.ts";
import { DesktopIpc, makeIpcMethod } from "../DesktopIpc.ts";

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

// The renderer knows the prepared environment. Independently require an orchestration
// upgrade witnessed by Electron in this app document, including relay and tunnel routes.
// Store only origins, never ticket or view URLs.
export function shareDownloads() {
  const origins = new WeakMap<Electron.WebFrameMain, Set<string>>();
  function observe(
    details: Pick<
      Electron.OnCompletedListenerDetails,
      "webContents" | "frame" | "statusCode" | "resourceType" | "url"
    >,
  ) {
    const { frame, webContents } = details;
    if (
      !frame ||
      !webContents ||
      webContents.isDestroyed() ||
      frame !== webContents.mainFrame ||
      details.resourceType !== "webSocket" ||
      details.statusCode !== 101
    )
      return;
    const socket = URL.parse(details.url);
    if (
      !socket ||
      (socket.protocol !== "ws:" && socket.protocol !== "wss:") ||
      socket.pathname !== "/ws" ||
      !socket.searchParams.get("wsTicket") ||
      socket.searchParams.get(ORCHESTRATION_PROTOCOL_QUERY_PARAM) !==
        String(ORCHESTRATION_PROTOCOL_VERSION)
    )
      return;
    const allowed = origins.get(frame) ?? new Set<string>();
    allowed.add((socket.protocol === "wss:" ? "https://" : "http://") + socket.host);
    origins.set(frame, allowed);
  }
  const download = makeIpcMethod({
    channel: DOWNLOAD_SHARE_ZIP_CHANNEL,
    payload: Schema.String.check(Schema.isMaxLength(2048)),
    result: Schema.Boolean,
    handler: Effect.fn("desktop.ipc.downloadShareZip")(function* (raw, event) {
      if (!event?.senderFrame) return false;
      const windows = yield* ElectronWindow;
      const owner = (yield* windows.appWindows).find(
        (w) =>
          w.webContents.id === event.sender.id && w.webContents.mainFrame === event.senderFrame,
      );
      if (!owner) return false;
      const url = URL.parse(raw);
      if (
        !url ||
        !origins.get(owner.webContents.mainFrame)?.has(url.origin) ||
        raw !== url.origin + url.pathname ||
        !/^\/api\/share-bundles\/view\/[a-f0-9]{32}\.[a-f0-9]{64}\.(?:own|received)\.[01]\.\d{13}\.[a-f0-9]{64}\/zip$/.test(
          url.pathname,
        )
      )
        return false;
      return yield* startDownload(owner.webContents, raw);
    }),
  });
  return { observe, download };
}

function startDownload(contents: Electron.WebContents, url: string) {
  return Effect.callback<boolean>((resume) => {
    const session = contents.session;
    function cleanup() {
      session.removeListener("will-download", onDownload);
      contents.removeListener("destroyed", onDestroyed);
    }
    function finish(ok: boolean) {
      cleanup();
      resume(Effect.succeed(ok));
    }
    function onDestroyed() {
      finish(false);
    }
    function onDownload(
      event: Electron.Event,
      item: Electron.DownloadItem,
      source: Electron.WebContents,
    ) {
      if (source !== contents || item.getURLChain()[0] !== url) return;
      if (item.getURLChain().length !== 1 || item.getMimeType() !== "application/zip") {
        event.preventDefault();
        finish(false);
        return;
      }
      item.setSaveDialogOptions({
        properties: ["showOverwriteConfirmation", "createDirectory"],
        filters: [{ name: "ZIP", extensions: ["zip"] }],
      });
      finish(true);
    }
    session.on("will-download", onDownload);
    contents.once("destroyed", onDestroyed);
    try {
      contents.downloadURL(url);
    } catch {
      finish(false);
    }
    return Effect.sync(cleanup);
  }).pipe(
    Effect.timeoutOption("30 seconds"),
    Effect.map((result) => Option.getOrElse(result, () => false)),
  );
}

export const installShareDownloads = Effect.fn("desktop.shareDownloads.install")(function* () {
  const ipc = yield* DesktopIpc;
  const { observe, download } = shareDownloads();
  const requests = Electron.session.defaultSession.webRequest;
  requests.onCompleted({ urls: ["ws://*/ws*", "wss://*/ws*"] }, observe);
  yield* Effect.addFinalizer(() => Effect.sync(() => requests.onCompleted(null)));
  yield* ipc.handle(download);
});
