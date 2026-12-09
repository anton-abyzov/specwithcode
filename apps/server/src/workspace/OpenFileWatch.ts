// @effect-diagnostics nodeBuiltinImport:off -- Path arithmetic for a watcher driven by node:fs events.
// @effect-diagnostics globalTimers:off -- Settles a burst of node:fs watch events, outside any Effect.
/**
 * Follows the files a connection has open in a viewer (1728), so a board an
 * agent or another editor rewrites shows the change without a manual refresh.
 *
 * A watch is granted only for a file this connection has already read, so it
 * tells a client nothing the read did not. The sensitive-path rule runs on the
 * written path before any file system call and again on the real path before
 * a watcher exists. The file's folder is watched, not the file, so an editor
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
  /** Null for a file that is not there (between an editor's delete and rename). */
  readonly stat: (path: string) => Promise<FileSignature | null>;
  /** Watches one folder, not its subfolders. `name` is null when the platform does not say. */
  readonly watchFolder: (
    folder: string,
    onEvent: (name: string | null) => void,
  ) => { readonly close: () => void };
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
  // Insertion order is age: the oldest read is forgotten first.
  const reads = new Set<string>();
  const live = new Set<() => void>();
  // Counted from the moment a watch is asked for, so parallel requests cannot pass the limit together.
  let reserved = 0;

  const noteRead = (absolutePath: string) => {
    const key = NodePath.normalize(absolutePath);
    reads.delete(key);
    reads.add(key);
    if (reads.size > MAX_REMEMBERED_READS) {
      const oldest = reads.values().next().value;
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
    if (!reads.has(written)) return { ok: false, reason: "not_read" };
    if (reserved >= MAX_WATCHES_PER_CONNECTION) return { ok: false, reason: "too_many" };
    reserved += 1;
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
      const name = NodePath.basename(real);
      let last = await deps.stat(real);
      let timer: unknown = null;
      let closed = false;
      const check = () => {
        timer = null;
        void deps
          .stat(real)
          .catch(() => null)
          .then((now) => {
            if (closed || sameSignature(last, now)) return;
            last = now;
            // A file that is gone for a moment is an editor mid-save; the rename that follows says more.
            if (now !== null) onChange();
          });
      };
      const folder = deps.watchFolder(NodePath.dirname(real), (changed) => {
        if (closed || (changed !== null && changed !== name)) return;
        if (timer !== null) clearTimer(timer);
        timer = setTimer(check, WATCH_SETTLE_MS);
      });
      const close = () => {
        if (closed) return;
        closed = true;
        if (timer !== null) clearTimer(timer);
        folder.close();
        live.delete(close);
        reserved -= 1;
      };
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
