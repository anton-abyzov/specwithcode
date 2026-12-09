// @effect-diagnostics nodeBuiltinImport:off -- Path arithmetic for a watcher driven by node:fs events.
// @effect-diagnostics globalTimers:off -- Settles a burst of node:fs watch events, outside any Effect.
/**
 * Follows the files a connection has open in a viewer (1728), so a board an
 * agent or another editor rewrites shows the change without a manual refresh.
 *
 * A watch is granted only for a file this connection has already read, and only
 * while the path still leads to the file that was read, so it tells a client
 * nothing the read did not. The sensitive-path rule runs on the written path
 * before any file system call and again on the real path before a watcher
 * exists. A file that later becomes a link, or whose folder is swapped for one,
 * stops sending notices. The file's folder is watched, not the file, so an editor
 * that saves by writing a new file and renaming it over the old one is followed.
 */
import * as NodePath from "node:path";

export const MAX_WATCHES_PER_CONNECTION = 32;
/** Reads remembered per connection: enough for every open viewer, bounded for a long session. */
export const MAX_REMEMBERED_READS = 256;
/** Editors write in bursts (truncate, write, rename); one notice follows the burst. */
export const WATCH_SETTLE_MS = 150;

export type OpenFileWatchRefusal = "invalid" | "protected" | "not_read" | "too_many" | "missing";

export interface FileSignature {
  readonly mtimeMs: number;
  readonly size: number;
  readonly ino: number;
}

export interface OpenFileWatchDeps {
  /** The lexical sensitive-path rule; no file system call. */
  readonly isDenied: (path: string) => boolean;
  /** The sensitive-path rule for a real path, including protected file identities. */
  readonly isProtected: (realPath: string) => Promise<boolean>;
  readonly realpath: (path: string) => Promise<string>;
  /**
   * Null for a file that is not there (between an editor's delete and rename) or is not a
   * regular file itself. A link is never followed.
   */
  readonly stat: (path: string) => Promise<FileSignature | null>;
  /**
   * Watches one folder, not its subfolders. `name` is null when the platform does not say.
   * `onError` is called once when the watcher dies (its folder was removed or unmounted).
   */
  readonly watchFolder: (
    folder: string,
    onEvent: (name: string | null) => void,
    onError: () => void,
  ) => { readonly close: () => void };
  /** How file names compare on this machine's disks; defaults to the running platform. */
  readonly platform?: NodeJS.Platform;
  readonly setTimer?: (run: () => void, ms: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
}

export type OpenFileWatchResult =
  | { readonly ok: true; readonly close: () => void }
  | { readonly ok: false; readonly reason: OpenFileWatchRefusal };

export interface ConnectionFileWatches {
  /** Called when this connection has read a file successfully. */
  readonly noteRead: (absolutePath: string) => void;
  readonly watch: (absolutePath: string, onChange: () => void) => Promise<OpenFileWatchResult>;
  /** The number of live watches, for tests and the per-connection limit. */
  readonly size: () => number;
  readonly closeAll: () => void;
}

const sameSignature = (a: FileSignature | null, b: FileSignature | null) =>
  a === null || b === null
    ? a === b
    : a.mtimeMs === b.mtimeMs && a.size === b.size && a.ino === b.ino;

/** A file name as this platform's disks compare it: macOS ignores case and Unicode form, Windows case. */
const foldName = (name: string, platform: NodeJS.Platform) =>
  platform === "darwin"
    ? name.normalize("NFC").toLowerCase()
    : platform === "win32"
      ? name.toLowerCase()
      : name;

/** The file a read or watch names: `relativePath` as written when it is a full path, else under `cwd`. */
export function openFilePath(cwd: string, relativePath: string): string {
  return NodePath.isAbsolute(relativePath)
    ? NodePath.normalize(relativePath)
    : NodePath.resolve(cwd, relativePath);
}

export function makeConnectionFileWatches(deps: OpenFileWatchDeps): ConnectionFileWatches {
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer =
    deps.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const platform = deps.platform ?? process.platform;
  // Insertion order is age: the oldest read is forgotten first. Each read keeps the real file
  // its path led to then (null when that could not be told), so a path that is later pointed
  // somewhere else is not followed.
  const reads = new Map<string, Promise<string | null>>();
  const live = new Set<() => void>();
  // Counted from the moment a watch is asked for, so parallel requests cannot pass the limit together.
  let reserved = 0;

  const noteRead = (absolutePath: string) => {
    const key = NodePath.normalize(absolutePath);
    // Never followed, so never looked at on disk either.
    if (deps.isDenied(key)) return;
    reads.delete(key);
    reads.set(
      key,
      deps.realpath(key).catch(() => null),
    );
    if (reads.size > MAX_REMEMBERED_READS) {
      const oldest = reads.keys().next().value;
      if (oldest !== undefined) reads.delete(oldest);
    }
  };

  const watch = async (
    absolutePath: string,
    onChange: () => void,
  ): Promise<OpenFileWatchResult> => {
    if (!NodePath.isAbsolute(absolutePath) || absolutePath.includes("\0"))
      return { ok: false, reason: "invalid" };
    const written = NodePath.normalize(absolutePath);
    if (deps.isDenied(written)) return { ok: false, reason: "protected" };
    const read = reads.get(written);
    if (read === undefined) return { ok: false, reason: "not_read" };
    if (reserved >= MAX_WATCHES_PER_CONNECTION) return { ok: false, reason: "too_many" };
    reserved += 1;
    // True once the place is accounted for: held by a live watch, or already given back.
    let granted = false;
    try {
      let real: string;
      try {
        real = await deps.realpath(written);
      } catch {
        return { ok: false, reason: "missing" };
      }
      if (deps.isDenied(real) || (await deps.isProtected(real)))
        return { ok: false, reason: "protected" };
      // The path must still lead to the file this connection read.
      if ((await read) !== real) return { ok: false, reason: "not_read" };
      const name = foldName(NodePath.basename(real), platform);
      // The file as it is now, or null once the path no longer names that same regular file.
      const signature = async (): Promise<FileSignature | null> => {
        const now = await deps.stat(real).catch(() => null);
        if (now === null) return null;
        const still = await deps.realpath(real).catch(() => null);
        return still === real ? now : null;
      };
      let last = await signature();
      if (last === null) return { ok: false, reason: "missing" };
      let timer: unknown = null;
      let closed = false;
      const check = () => {
        timer = null;
        void signature().then((now) => {
          if (closed || sameSignature(last, now)) return;
          last = now;
          // A file that is gone for a moment is an editor mid-save; the rename that follows says more.
          if (now !== null) onChange();
        });
      };
      let folder: { readonly close: () => void } | null = null;
      const close = () => {
        if (closed) return;
        closed = true;
        if (timer !== null) clearTimer(timer);
        folder?.close();
        live.delete(close);
        reserved -= 1;
      };
      try {
        folder = deps.watchFolder(
          NodePath.dirname(real),
          (changed) => {
            if (closed || (changed !== null && foldName(changed, platform) !== name)) return;
            if (timer !== null) clearTimer(timer);
            timer = setTimer(check, WATCH_SETTLE_MS);
          },
          // A watcher that died gives its place back; the viewer keeps its own refresh.
          () => close(),
        );
      } catch {
        // The folder went away, or the machine has no watcher left to give.
        closed = true;
        return { ok: false, reason: "missing" };
      }
      if (closed) {
        // The watcher died while it was being made: `close` already gave the place back.
        folder.close();
        granted = true;
        return { ok: false, reason: "missing" };
      }
      live.add(close);
      granted = true;
      return { ok: true, close };
    } finally {
      if (!granted) reserved -= 1;
    }
  };

  return {
    noteRead,
    watch,
    size: () => live.size,
    closeAll: () => {
      for (const close of [...live]) close();
    },
  };
}
