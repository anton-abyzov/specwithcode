// @effect-diagnostics nodeBuiltinImport:off -- The rename-save case runs against real files in a private temp folder.
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  MAX_WATCHES_PER_CONNECTION,
  type FileSignature,
  type OpenFileWatchDeps,
  makeConnectionFileWatches,
  openFilePath,
} from "./OpenFileWatch.ts";

const root = NodePath.resolve("/work/project");
const board = NodePath.join(root, "plan.excalidraw");

function fixture(over: Partial<OpenFileWatchDeps> = {}) {
  const folders: Array<{ folder: string; emit: (name: string | null) => void; closed: boolean }> =
    [];
  const files = new Map<string, FileSignature>([[board, { mtimeMs: 1, size: 10, ino: 1 }]]);
  const calls: string[] = [];
  const timers: Array<() => void> = [];
  const deps: OpenFileWatchDeps = {
    isDenied: (path) => path.includes("secret"),
    isProtected: async () => false,
    realpath: async (path) => {
      calls.push(`realpath:${path}`);
      return path;
    },
    stat: async (path) => {
      calls.push(`stat:${path}`);
      return files.get(path) ?? null;
    },
    watchFolder: (folder, onEvent) => {
      const entry = { folder, emit: onEvent, closed: false };
      folders.push(entry);
      return { close: () => (entry.closed = true) };
    },
    setTimer: (run) => timers.push(run),
    clearTimer: (timer) => {
      timers[(timer as number) - 1] = () => undefined;
    },
    ...over,
  };
  const settle = async () => {
    for (const run of timers.splice(0)) run();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { watches: makeConnectionFileWatches(deps), folders, files, calls, settle };
}

describe("a watch on an open file", () => {
  it("tells of a change to the file and of nothing else in its folder", async () => {
    const { watches, folders, files, settle } = fixture();
    watches.noteRead(board);
    const onChange = vi.fn();
    const result = await watches.watch(board, onChange);
    expect(result.ok).toBe(true);
    expect(folders[0]?.folder).toBe(root);

    folders[0]?.emit("other.excalidraw");
    await settle();
    expect(onChange).not.toHaveBeenCalled();

    files.set(board, { mtimeMs: 2, size: 12, ino: 1 });
    folders[0]?.emit("plan.excalidraw");
    folders[0]?.emit("plan.excalidraw");
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);

    // An event with no real change (a touch that left the file as it was) says nothing.
    folders[0]?.emit(null);
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("follows an editor that saves by rename: gone for a moment, then a new file", async () => {
    const { watches, folders, files, settle } = fixture();
    watches.noteRead(board);
    const onChange = vi.fn();
    await watches.watch(board, onChange);
    files.delete(board);
    folders[0]?.emit("plan.excalidraw");
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    files.set(board, { mtimeMs: 1, size: 10, ino: 2 });
    folders[0]?.emit("plan.excalidraw");
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("refuses a sensitive path before any file system call", async () => {
    const { watches, calls, folders } = fixture();
    const secret = NodePath.join(root, "secret.excalidraw");
    watches.noteRead(secret);
    expect(await watches.watch(secret, () => undefined)).toEqual({
      ok: false,
      reason: "protected",
    });
    expect(calls).toEqual([]);
    expect(folders).toEqual([]);
  });

  it("refuses a file whose real path is sensitive, before a watcher exists", async () => {
    for (const over of [
      { realpath: async () => NodePath.resolve("/vault/secret.excalidraw") },
      { isProtected: async () => true },
    ] satisfies Array<Partial<OpenFileWatchDeps>>) {
      const { watches, folders } = fixture(over);
      watches.noteRead(board);
      expect(await watches.watch(board, () => undefined)).toEqual({
        ok: false,
        reason: "protected",
      });
      expect(folders).toEqual([]);
      expect(watches.size()).toBe(0);
    }
  });

  it("refuses a path that no longer leads to the file that was read", async () => {
    let target = board;
    const { watches, folders } = fixture({ realpath: async () => target });
    watches.noteRead(board);
    target = NodePath.join(root, "other.excalidraw");
    expect(await watches.watch(board, () => undefined)).toEqual({ ok: false, reason: "not_read" });
    expect(folders).toEqual([]);
    expect(watches.size()).toBe(0);
  });

  it("stops telling once the file is swapped for a link or its folder is moved", async () => {
    let target = board;
    const { watches, folders, files, settle } = fixture({ realpath: async () => target });
    watches.noteRead(board);
    const onChange = vi.fn();
    expect((await watches.watch(board, onChange)).ok).toBe(true);
    target = NodePath.resolve("/elsewhere/plan.excalidraw");
    files.set(board, { mtimeMs: 2, size: 20, ino: 2 });
    folders[0]!.emit("plan.excalidraw");
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("answers missing, not a defect, when the folder cannot be watched", async () => {
    const { watches } = fixture({
      watchFolder: () => {
        throw new Error("ENOSPC");
      },
    });
    watches.noteRead(board);
    expect(await watches.watch(board, () => undefined)).toEqual({ ok: false, reason: "missing" });
    expect(watches.size()).toBe(0);
    // The place was given back: the limit is still whole.
    const again = fixture();
    again.watches.noteRead(board);
    expect((await again.watches.watch(board, () => undefined)).ok).toBe(true);
  });

  it("gives its place back when its watcher dies", async () => {
    const died: Array<() => void> = [];
    const { watches } = fixture({
      watchFolder: (_folder, _onEvent, onError) => {
        died.push(onError);
        return { close: () => undefined };
      },
    });
    watches.noteRead(board);
    for (let index = 0; index < MAX_WATCHES_PER_CONNECTION; index += 1)
      expect((await watches.watch(board, () => undefined)).ok).toBe(true);
    expect(await watches.watch(board, () => undefined)).toEqual({ ok: false, reason: "too_many" });
    died[0]!();
    expect(watches.size()).toBe(MAX_WATCHES_PER_CONNECTION - 1);
    expect((await watches.watch(board, () => undefined)).ok).toBe(true);
  });

  it("matches the changed name the way a Mac's disk does", async () => {
    const named = NodePath.join(root, "Caf\u00e9.excalidraw");
    const { watches, folders, files, settle } = fixture({ platform: "darwin" });
    files.set(named, { mtimeMs: 1, size: 10, ino: 1 });
    watches.noteRead(named);
    const onChange = vi.fn();
    expect((await watches.watch(named, onChange)).ok).toBe(true);
    files.set(named, { mtimeMs: 2, size: 20, ino: 1 });
    folders[0]!.emit("cafe\u0301.excalidraw");
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("is granted only for a file this connection has read", async () => {
    const { watches, calls } = fixture();
    expect(await watches.watch(board, () => undefined)).toEqual({ ok: false, reason: "not_read" });
    expect(calls).toEqual([]);
    expect(await watches.watch("plan.excalidraw", () => undefined)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("keeps at most 32 watches per connection, counting requests still in flight", async () => {
    const { watches, files } = fixture();
    const paths = Array.from({ length: MAX_WATCHES_PER_CONNECTION + 3 }, (_, index) =>
      NodePath.join(root, `b${index}.excalidraw`),
    );
    for (const path of paths) {
      watches.noteRead(path);
      files.set(path, { mtimeMs: 1, size: 1, ino: 1 });
    }
    const results = await Promise.all(paths.map((path) => watches.watch(path, () => undefined)));
    expect(results.filter((result) => result.ok)).toHaveLength(MAX_WATCHES_PER_CONNECTION);
    expect(results.filter((result) => !result.ok)).toEqual(
      Array.from({ length: 3 }, () => ({ ok: false, reason: "too_many" })),
    );
    expect(watches.size()).toBe(MAX_WATCHES_PER_CONNECTION);
  });

  it("releases its watcher when the viewer closes, and all of them when the connection drops", async () => {
    const { watches, folders, files, settle } = fixture();
    const second = NodePath.join(root, "b.excalidraw");
    files.set(second, { mtimeMs: 1, size: 1, ino: 3 });
    watches.noteRead(board);
    watches.noteRead(second);
    const onChange = vi.fn();
    const first = await watches.watch(board, onChange);
    await watches.watch(second, onChange);
    if (first.ok) first.close();
    expect(folders[0]?.closed).toBe(true);
    expect(watches.size()).toBe(1);
    // A closed watch says nothing, even for an event already on its way.
    files.set(board, { mtimeMs: 9, size: 9, ino: 1 });
    folders[0]?.emit("plan.excalidraw");
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    watches.closeAll();
    expect(folders[1]?.closed).toBe(true);
    expect(watches.size()).toBe(0);
    // The freed places can be taken again.
    expect((await watches.watch(board, onChange)).ok).toBe(true);
  });
});

describe("openFilePath", () => {
  it("takes a full path as written and a relative one under its folder", () => {
    expect(openFilePath(root, "diagrams/plan.excalidraw")).toBe(
      NodePath.join(root, "diagrams", "plan.excalidraw"),
    );
    expect(openFilePath(root, board)).toBe(board);
  });
});

describe("on a real folder", () => {
  let folder: string | null = null;
  afterEach(() => {
    if (folder !== null) NodeFs.rmSync(folder, { recursive: true, force: true });
    folder = null;
  });

  it("sees a save by rename within two seconds", async () => {
    folder = NodeFs.realpathSync(NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "open-watch-")));
    const file = NodePath.join(folder, "plan.excalidraw");
    NodeFs.writeFileSync(file, "one");
    const watches = makeConnectionFileWatches({
      isDenied: () => false,
      isProtected: async () => false,
      realpath: (path) => NodeFs.promises.realpath(path),
      stat: async (path) => {
        const stat = await NodeFs.promises.lstat(path).catch(() => null);
        return stat === null || !stat.isFile()
          ? null
          : { mtimeMs: stat.mtimeMs, size: stat.size, ino: stat.ino };
      },
      watchFolder: (target, onEvent) => {
        const watcher = NodeFs.watch(target, (_event, name) =>
          onEvent(typeof name === "string" ? name : null),
        );
        return { close: () => watcher.close() };
      },
    });
    watches.noteRead(file);
    const changed = new Promise<number>((resolve) => {
      const started = performance.now();
      void watches
        .watch(file, () => resolve(performance.now() - started))
        .then(() => {
          const next = NodePath.join(folder!, ".plan.excalidraw.tmp");
          NodeFs.writeFileSync(next, "two, longer");
          NodeFs.renameSync(next, file);
        });
    });
    expect(await changed).toBeLessThan(2000);
    watches.closeAll();
  });
});
