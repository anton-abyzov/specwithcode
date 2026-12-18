import {
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
  ShareZipDownloadResult,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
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

const zipPath =
  /^\/api\/share-bundles\/view\/[a-f0-9]{32}\.[a-f0-9]{64}\.(?:own|received)\.[01]\.\d{13}\.[a-f0-9]{64}\/zip$/;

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
  // downloadURL has no request handle until will-download. Keep the gate installed
  // between attempts so a timed-out response cannot open an unguarded picker.
  const pending = new Map<
    string,
    {
      source: Electron.WebContents;
      accept: (event: Electron.Event, item: Electron.DownloadItem) => void;
    }
  >();
  const retired = new Map<string, number>();
  const unsignedClaim = (url: string) => url.slice(0, url.lastIndexOf("."));
  function onDownload(
    event: Electron.Event,
    item: Electron.DownloadItem,
    source: Electron.WebContents,
  ) {
    const [url] = item.getURLChain();
    if (!url || !zipPath.test(URL.parse(url)?.pathname ?? "")) return;
    const request = pending.get(url);
    if (!request && !retired.has(unsignedClaim(url))) return;
    if (!request || request.source !== source) {
      event.preventDefault();
      return;
    }
    request.accept(event, item);
  }
  const startDownload = Effect.fn("desktop.shareDownloads.start")(function* (
    contents: Electron.WebContents,
    url: string,
  ) {
    // Remember only the unsigned claim until it expires. A retry opens a fresh view.
    const claim = unsignedClaim(url);
    const now = yield* Clock.currentTimeMillis;
    for (const [key, until] of retired) if (until <= now) retired.delete(key);
    if (pending.has(url) || retired.has(claim)) return "failed" as const;
    const started = yield* Deferred.make<void>();
    const result = yield* Deferred.make<ShareZipDownloadResult>();
    let active: Electron.DownloadItem | undefined;
    let headersReceived = false;
    let interrupted = false;
    const finish = (state: ShareZipDownloadResult) => {
      Deferred.doneUnsafe(started, Effect.void);
      Deferred.doneUnsafe(result, Effect.succeed(state));
    };
    function detach() {
      const item = active;
      active = undefined;
      item?.removeListener("updated", updated);
      item?.removeListener("done", done);
      return item;
    }
    function done(_event: Electron.Event, state: "completed" | "cancelled" | "interrupted") {
      detach();
      finish(interrupted || state === "interrupted" ? "failed" : state);
    }
    function stop() {
      const item = detach();
      // Electron can emit done(cancelled) synchronously from cancel.
      if (item) {
        try {
          item.cancel();
        } catch {
          // Destruction may already have invalidated the native handle.
        }
      }
      finish("failed");
    }
    function updated(_event: Electron.Event, state: "progressing" | "interrupted") {
      if (state !== "interrupted" || interrupted) return;
      interrupted = true;
      // Cancelling inside Chromium's update observer re-enters its observer list.
      // Wait one event-loop turn, unless Electron already ended the download.
      setImmediate(() => {
        if (active) stop();
      });
    }
    function accept(event: Electron.Event, item: Electron.DownloadItem) {
      if (Deferred.isDoneUnsafe(started)) {
        event.preventDefault();
        return;
      }
      headersReceived = true;
      if (
        contents.isDestroyed() ||
        item.getURLChain().length !== 1 ||
        item.getMimeType() !== "application/zip"
      ) {
        event.preventDefault();
        finish("failed");
        return;
      }
      try {
        active = item;
        item.once("done", done);
        item.on("updated", updated);
        item.setSaveDialogOptions({
          properties: ["showOverwriteConfirmation", "createDirectory"],
          filters: [{ name: "ZIP", extensions: ["zip"] }],
        });
        Deferred.doneUnsafe(started, Effect.void);
      } catch {
        detach();
        event.preventDefault();
        finish("failed");
      }
    }
    const cleanup = Effect.sync(() => {
      contents.removeListener("destroyed", stop);
      if (pending.get(url)?.accept === accept) {
        pending.delete(url);
        if (!headersReceived) retired.set(claim, Number(claim.slice(-13)));
      }
      if (active) stop();
    });
    return yield* Effect.gen(function* () {
      pending.set(url, { source: contents, accept });
      contents.once("destroyed", stop);
      try {
        contents.downloadURL(url);
      } catch {
        pending.delete(url);
        return "failed" as const;
      }
      const handshake = yield* Deferred.await(started).pipe(Effect.timeoutOption("30 seconds"));
      if (Option.isNone(handshake)) return "failed" as const;
      return yield* Deferred.await(result);
    }).pipe(Effect.ensuring(cleanup));
  });
  const download = makeIpcMethod({
    channel: DOWNLOAD_SHARE_ZIP_CHANNEL,
    payload: Schema.String.check(Schema.isMaxLength(2048)),
    result: ShareZipDownloadResult,
    handler: Effect.fn("desktop.ipc.downloadShareZip")(function* (raw, event) {
      if (!event?.senderFrame) return "failed" as const;
      const windows = yield* ElectronWindow;
      const owner = (yield* windows.appWindows).find(
        (w) =>
          w.webContents.id === event.sender.id && w.webContents.mainFrame === event.senderFrame,
      );
      if (!owner) return "failed" as const;
      const url = URL.parse(raw);
      if (
        !url ||
        !origins.get(owner.webContents.mainFrame)?.has(url.origin) ||
        raw !== url.origin + url.pathname ||
        !zipPath.test(url.pathname)
      )
        return "failed" as const;
      return yield* startDownload(owner.webContents, raw);
    }),
  });
  return { observe, download, onDownload };
}

export const installShareDownloads = Effect.fn("desktop.shareDownloads.install")(function* () {
  const ipc = yield* DesktopIpc;
  const { observe, download, onDownload } = shareDownloads();
  const session = Electron.session.defaultSession;
  session.on("will-download", onDownload);
  const requests = Electron.session.defaultSession.webRequest;
  requests.onCompleted({ urls: ["ws://*/ws*", "wss://*/ws*"] }, observe);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      requests.onCompleted(null);
      session.removeListener("will-download", onDownload);
    }),
  );
  yield* ipc.handle(download);
});
