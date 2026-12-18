// @effect-diagnostics nodeBuiltinImport:off -- Checks a launch argument synchronously inside an Electron event listener.
/**
 * Files and project-file links the operating system hands to the app (1728).
 *
 * A board opened from Finder arrives as a macOS `open-file` event; on Windows
 * and Linux it is an argument of this launch or of a second one. A link to a
 * project file arrives as `open-url` or as an argument. Both wait in one queue
 * that the main window empties when it is ready, so nothing is lost when the
 * file is what started the app. Only the main window is told, never every
 * window.
 */
import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import * as NodeUrl from "node:url";

import { parseShareLink } from "@specweave-studio/shared/shareLink";
import { HostProcessArguments } from "@specweave-studio/shared/hostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ElectronApp from "../electron/ElectronApp.ts";
import { getDesktopScheme } from "../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { OPEN_REQUEST_CHANNEL } from "../ipc/channels.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { makeComponentLogger } from "./DesktopObservability.ts";

const { logInfo } = makeComponentLogger("desktop-open-file");

/** The one document type the app registers for. */
export const OPEN_FILE_EXTENSION = ".excalidraw";
const MAX_PATH_LENGTH = 4096;
const MAX_LINK_LENGTH = 8192;
/** More than this many waiting opens means something is flooding the app, not a person. */
const MAX_PENDING = 32;

/**
 * Every file here came from the operating system (`open-file`, a launch or a
 * second launch's argument), never from a link or a drop, so each may be
 * asked a one-file grant for when the main window takes it (`openFile.ts`).
 */
export type DesktopOpenRequest =
  | { readonly kind: "file"; readonly path: string; readonly grantId?: string }
  | { readonly kind: "link"; readonly url: string };

type Stat = (path: string) => { isFile(): boolean } | undefined;

const statFile: Stat = (target) => NodeFs.statSync(target, { throwIfNoEntry: false });

/**
 * Whether the operating system may have handed this over as a file to open:
 * an absolute path of an existing regular file of the registered type. A URL,
 * a flag and a relative path are never files, whatever they end with.
 *
 * `anyType` is for a file the system named itself (macOS `open-file`, which
 * fires only for Finder and "Open With"): another type is passed on, so the
 * window can say by name that it does not open here. A launch argument is
 * never trusted that far: the dev entry script is an argument too.
 */
export function isOpenableFilePath(
  value: unknown,
  stat: Stat = statFile,
  anyType = false,
): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_PATH_LENGTH)
    return false;
  if (value.startsWith("-") || value.includes("\0")) return false;
  // `studio://...`, `file:...`, `https:...`: two or more letters before the colon, so a drive letter passes.
  if (/^[a-z][a-z0-9+.-]+:/i.test(value)) return false;
  if (!NodePath.isAbsolute(value)) return false;
  if (!anyType && !value.toLowerCase().endsWith(OPEN_FILE_EXTENSION)) return false;
  try {
    return stat(value)?.isFile() === true;
  } catch {
    return false;
  }
}

/**
 * A link to a project file for this build's scheme, or null for anything else.
 * A link that is malformed past its address (a full path, `..`, no project) is
 * still passed on: the window parses it and says why it was not opened.
 */
export function artifactLinkInValue(value: unknown, scheme: string): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_LINK_LENGTH)
    return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // `/artifact` exactly: `/artifact-app/...` belongs to another handler.
  if (url.protocol !== `${scheme.toLowerCase()}:` || url.host.toLowerCase() !== "app") return null;
  if (url.pathname === "/share") {
    const link = url.searchParams.get("link");
    if (
      !link ||
      link.length > 512 ||
      !parseShareLink(link) ||
      url.searchParams.size !== 1 ||
      url.hash ||
      url.username ||
      url.password
    )
      return null;
    // Retain only the plain wrapper. Never forward a frame, cookie or passcode.
    return `${scheme}://app/share?link=${encodeURIComponent(link)}`;
  }
  return url.pathname === "/artifact" ? value : null;
}

/** A local `file://` address as the path it names; anything else as it is. */
function localFilePath(value: unknown): unknown {
  if (typeof value !== "string" || !/^file:/i.test(value) || value.length > MAX_LINK_LENGTH)
    return value;
  try {
    const url = new URL(value);
    // Another host's file is not on this disk.
    if (url.host !== "" && url.host.toLowerCase() !== "localhost") return value;
    url.host = "";
    return NodeUrl.fileURLToPath(url);
  } catch {
    return value;
  }
}

/** What a launch's arguments ask to open. The executable itself is never a request. */
export function openRequestsInArgv(
  argv: ReadonlyArray<unknown>,
  scheme: string,
  stat: Stat = statFile,
): ReadonlyArray<DesktopOpenRequest> {
  const requests: DesktopOpenRequest[] = [];
  for (const value of argv.slice(1)) {
    const link = artifactLinkInValue(value, scheme);
    if (link !== null) {
      requests.push({ kind: "link", url: link });
      continue;
    }
    // A Linux file manager hands a `%U` handler `file:///...`, not a path.
    const path = localFilePath(value);
    if (isOpenableFilePath(path, stat)) requests.push({ kind: "file", path });
  }
  return requests;
}

interface OpenEventEmitter {
  on(event: string, listener: (event: { preventDefault(): void }, value: string) => void): unknown;
  removeListener(
    event: string,
    listener: (event: { preventDefault(): void }, value: string) => void,
  ): unknown;
}

export interface DesktopEarlyOpenFiles {
  /** The paths seen so far; each is returned once. */
  readonly take: () => ReadonlyArray<string>;
  /** The addresses seen so far, of any kind; each is returned once. */
  readonly takeUrls: () => ReadonlyArray<string>;
  readonly dispose: () => void;
}

/**
 * macOS emits the `open-file` or `open-url` that launched the app before any
 * layer is built and drops it when nobody listens. Call this at the top of the
 * main module; the layer drains it and checks each path and address then.
 * Addresses are only noted here, never claimed: other handlers see them too.
 */
export function bufferEarlyOpenFiles(app: OpenEventEmitter): DesktopEarlyOpenFiles {
  let pending: string[] = [];
  const listener = (event: { preventDefault(): void }, path: string) => {
    event.preventDefault();
    if (typeof path === "string" && pending.length < MAX_PENDING) pending.push(path);
  };
  let urls: string[] = [];
  const urlListener = (_event: { preventDefault(): void }, url: string) => {
    if (typeof url === "string" && url.length <= MAX_LINK_LENGTH && urls.length < MAX_PENDING)
      urls.push(url);
  };
  app.on("open-file", listener);
  app.on("open-url", urlListener);
  return {
    take: () => {
      const taken = pending;
      pending = [];
      return taken;
    },
    takeUrls: () => {
      const taken = urls;
      urls = [];
      return taken;
    },
    dispose: () => {
      app.removeListener("open-file", listener);
      app.removeListener("open-url", urlListener);
    },
  };
}

export class DesktopOpenFile extends Context.Service<
  DesktopOpenFile,
  {
    /** Everything waiting to be opened; each request is returned once. */
    readonly take: Effect.Effect<ReadonlyArray<DesktopOpenRequest>>;
  }
>()("@specweave-studio/desktop/app/DesktopOpenFile") {}

const make = Effect.fnUntraced(function* (early: DesktopEarlyOpenFiles) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const startArgv = yield* HostProcessArguments;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const scheme = getDesktopScheme(environment.isDevelopment);
  let pending: DesktopOpenRequest[] = [];
  // Set once a main window has asked for the queue: startup is over by then. Before that
  // the app is still coming up and makes its own window, which asks when it is ready.
  let mainHasAsked = false;

  // The window asks for the queue when it is ready, so a request that arrives
  // before any window exists is not lost: the message only says "look now".
  // Only the real main window: a quick entry or a viewer window never stands in.
  const announce = Effect.gen(function* () {
    const main = yield* electronWindow.main;
    if (Option.isNone(main) || main.value.isDestroyed()) {
      // The app is running with its main window closed: bring it back, and it
      // asks for the queue once it is ready. Never during startup, when a window
      // made here would load before the app can serve it.
      if (mainHasAsked) yield* desktopWindow.activate.pipe(Effect.ignoreCause);
      return;
    }
    main.value.webContents.send(OPEN_REQUEST_CHANNEL);
    yield* electronWindow.reveal(main.value).pipe(Effect.ignore);
  });

  const add = (requests: ReadonlyArray<DesktopOpenRequest>) => {
    if (requests.length === 0) return;
    pending = [...pending, ...requests].slice(-MAX_PENDING);
    runFork(
      logInfo("queued an open request", {
        files: requests.filter((request) => request.kind === "file").length,
        links: requests.filter((request) => request.kind === "link").length,
      }).pipe(Effect.andThen(announce)),
    );
  };

  const addFile = (path: string) => {
    if (isOpenableFilePath(path, statFile, true)) add([{ kind: "file", path }]);
  };

  yield* electronApp.on("open-file", (event: { preventDefault: () => void }, path: string) => {
    event.preventDefault();
    addFile(path);
  });
  yield* electronApp.on("open-url", (event: { preventDefault: () => void }, url: string) => {
    const link = artifactLinkInValue(url, scheme);
    if (link === null) return;
    event.preventDefault();
    add([{ kind: "link", url: link }]);
  });
  yield* electronApp.on("second-instance", (_event: unknown, argv: readonly string[]) => {
    if (Array.isArray(argv)) add(openRequestsInArgv(argv, scheme));
  });

  for (const path of early.take()) addFile(path);
  add(
    early
      .takeUrls()
      .map((url) => artifactLinkInValue(url, scheme))
      .filter((link) => link !== null)
      .map((url) => ({ kind: "link" as const, url })),
  );
  early.dispose();
  add(openRequestsInArgv(startArgv, scheme));

  return DesktopOpenFile.of({
    take: Effect.sync(() => {
      mainHasAsked = true;
      const taken = pending;
      pending = [];
      return taken;
    }),
  });
});

/** Registers the listeners; `early` is the buffer from `bufferEarlyOpenFiles`. */
export const layer = (early: DesktopEarlyOpenFiles) => Layer.effect(DesktopOpenFile, make(early));
