// @effect-diagnostics nodeBuiltinImport:off globalDate:off - the fixture builds real files, links and hard links in a temp folder.
import { LOOSE_FILE_REFUSAL } from "@specweave-studio/contracts";
import { whiteboardRevision } from "@specweave-studio/shared/officeWhiteboard";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { it as effectIt } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as WorkspaceSensitivePaths from "../workspace/WorkspaceSensitivePaths.ts";
import {
  LOOSE_FILE_GRANT_IDLE_MS,
  MAX_LOOSE_FILE_GRANTS,
  inspectLooseFile,
  makeLooseFileAccess,
  makeLooseFileGrantTable,
  makeNodeLooseFileDisk,
} from "./LooseFileGrants.ts";
import * as LooseFileGrants from "./LooseFileGrants.ts";

const board = (elements: number = 0) =>
  JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "test",
    elements: Array.from({ length: elements }, (_, index) => ({
      id: `e${index}`,
      type: "rectangle",
    })),
    appState: {},
    files: {},
  });

let dir: string;
let denied: Set<string>;
let protectedPaths: Set<string>;
const guard = {
  isDenied: (path: string) =>
    [...denied].some((entry) => path === entry || path.startsWith(`${entry}/`)),
  matchesProtectedIdentity: async (path: string) => protectedPaths.has(path),
};
const disk = () => makeNodeLooseFileDisk(guard);

beforeEach(async () => {
  dir = await NodeFSP.realpath(
    await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loose-grants-")),
  );
  denied = new Set();
  protectedPaths = new Set();
});
afterEach(async () => {
  await NodeFSP.rm(dir, { recursive: true, force: true });
});

const write = async (name: string, contents = board()) => {
  const path = NodePath.join(dir, name);
  await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
  await NodeFSP.writeFile(path, contents);
  return path;
};

describe("the grant table", () => {
  it("makes a random 256-bit id bound to the file and the session", () => {
    const table = makeLooseFileGrantTable({ now: () => 0 });
    const a = table.issue({
      realPath: "/a.excalidraw",
      openedPath: "/a.excalidraw",
      sessionId: "s1",
    });
    const b = table.issue({
      realPath: "/b.excalidraw",
      openedPath: "/b.excalidraw",
      sessionId: "s1",
    });
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a, "base64url").byteLength).toBe(32);
    expect(a).not.toBe(b);
    expect(table.use(a, "s1")?.realPath).toBe("/a.excalidraw");
    // Another session, even the same person's, cannot use it.
    expect(table.use(a, "s2")).toBeNull();
    expect(table.use("made-up", "s1")).toBeNull();
  });

  it("ends a grant after 12 hours unused, and counts each use", () => {
    let now = 1_000;
    const table = makeLooseFileGrantTable({ now: () => now });
    const id = table.issue({
      realPath: "/a.excalidraw",
      openedPath: "/a.excalidraw",
      sessionId: "s",
    });
    now += LOOSE_FILE_GRANT_IDLE_MS - 1;
    expect(table.use(id, "s")).not.toBeNull();
    now += LOOSE_FILE_GRANT_IDLE_MS - 1;
    expect(table.use(id, "s")).not.toBeNull();
    now += LOOSE_FILE_GRANT_IDLE_MS;
    expect(table.use(id, "s")).toBeNull();
    expect(table.size()).toBe(0);
  });

  it("keeps at most 64, dropping the one unused longest", () => {
    let now = 0;
    const table = makeLooseFileGrantTable({ now: () => now });
    const ids = Array.from({ length: MAX_LOOSE_FILE_GRANTS }, (_, index) => {
      now += 1;
      return table.issue({
        realPath: `/f${index}.excalidraw`,
        openedPath: `/f${index}.excalidraw`,
        sessionId: "s",
      });
    });
    now += 1;
    // The first is used again, so the second is now the oldest idle one.
    table.use(ids[0]!, "s");
    now += 1;
    table.issue({ realPath: "/new.excalidraw", openedPath: "/new.excalidraw", sessionId: "s" });
    expect(table.size()).toBe(MAX_LOOSE_FILE_GRANTS);
    expect(table.use(ids[0]!, "s")).not.toBeNull();
    expect(table.use(ids[1]!, "s")).toBeNull();
  });

  it("drops every grant of a session that ends, and none of another", () => {
    const table = makeLooseFileGrantTable({ now: () => 0 });
    const mine = table.issue({
      realPath: "/a.excalidraw",
      openedPath: "/a.excalidraw",
      sessionId: "s1",
    });
    const other = table.issue({
      realPath: "/b.excalidraw",
      openedPath: "/b.excalidraw",
      sessionId: "s2",
    });
    table.dropSession("s1");
    expect(table.use(mine, "s1")).toBeNull();
    expect(table.use(other, "s2")).not.toBeNull();
  });

  it("lives in memory only: a new server knows no grant", () => {
    const before = makeLooseFileGrantTable({ now: () => 0 });
    const id = before.issue({
      realPath: "/a.excalidraw",
      openedPath: "/a.excalidraw",
      sessionId: "s",
    });
    expect(makeLooseFileGrantTable({ now: () => 0 }).use(id, "s")).toBeNull();
  });
});

describe("what a grant may be made for", () => {
  it("grants an existing regular board by its real path", async () => {
    const path = await write("boards/plan.excalidraw");
    await NodeFSP.symlink(NodePath.join(dir, "boards"), NodePath.join(dir, "via"));
    expect(await inspectLooseFile(NodePath.join(dir, "via/plan.excalidraw"), disk())).toEqual({
      ok: true,
      realPath: path,
    });
  });

  it("refuses a path that is not absolute or is too long", async () => {
    expect(await inspectLooseFile("boards/plan.excalidraw", disk())).toEqual({
      ok: false,
      reason: "not_absolute",
    });
    expect(await inspectLooseFile(`/${"a".repeat(4096)}.excalidraw`, disk())).toEqual({
      ok: false,
      reason: "too_long",
    });
  });

  it("refuses anything but a board", async () => {
    const path = await write("notes.json");
    expect(await inspectLooseFile(path, disk())).toEqual({ ok: false, reason: "not_board" });
    await NodeFSP.symlink(path, NodePath.join(dir, "named.excalidraw"));
    expect(await inspectLooseFile(NodePath.join(dir, "named.excalidraw"), disk())).toEqual({
      ok: false,
      reason: "link",
    });
  });

  it("refuses a path the sensitive-path rules deny for writing, as written or real", async () => {
    const path = await write("secret/plan.excalidraw");
    denied.add(NodePath.join(dir, "secret"));
    expect(await inspectLooseFile(path, disk())).toEqual({ ok: false, reason: "protected" });
    await NodeFSP.symlink(NodePath.join(dir, "secret"), NodePath.join(dir, "open"));
    expect(await inspectLooseFile(NodePath.join(dir, "open/plan.excalidraw"), disk())).toEqual({
      ok: false,
      reason: "protected",
    });
  });

  it("refuses a protected file identity", async () => {
    const path = await write("plan.excalidraw");
    protectedPaths.add(path);
    expect(await inspectLooseFile(path, disk())).toEqual({ ok: false, reason: "protected" });
  });

  it("refuses a symlink, a second name and anything that is not a regular file", async () => {
    const path = await write("plan.excalidraw");
    await NodeFSP.symlink(path, NodePath.join(dir, "link.excalidraw"));
    expect(await inspectLooseFile(NodePath.join(dir, "link.excalidraw"), disk())).toEqual({
      ok: false,
      reason: "link",
    });
    await NodeFSP.link(path, NodePath.join(dir, "second.excalidraw"));
    expect(await inspectLooseFile(path, disk())).toEqual({ ok: false, reason: "hard_link" });
    await NodeFSP.mkdir(NodePath.join(dir, "folder.excalidraw"));
    expect(await inspectLooseFile(NodePath.join(dir, "folder.excalidraw"), disk())).toEqual({
      ok: false,
      reason: "not_file",
    });
    expect(await inspectLooseFile(NodePath.join(dir, "gone.excalidraw"), disk())).toEqual({
      ok: false,
      reason: "missing",
    });
  });
});

describe("reading and saving by grant", () => {
  const app = { sessionId: "app", ownAppHere: true };
  const setup = async () => {
    const path = await write("plan.excalidraw");
    const table = makeLooseFileGrantTable({ now: () => 0 });
    const access = makeLooseFileAccess(table, disk());
    const grantId = table.issue({ realPath: path, openedPath: path, sessionId: "app" });
    return { path, table, access, grantId };
  };

  it("refuses every caller but the granted app session with one answer that says nothing", async () => {
    const { access, grantId } = await setup();
    const refusals = await Promise.all(
      [
        access.read(grantId, { sessionId: "app", ownAppHere: false }),
        access.read(grantId, { sessionId: "browser", ownAppHere: true }),
        access.read("made-up", app),
        access.write(
          { grantId, contents: board(), expectedRevision: "r" },
          { sessionId: "app", ownAppHere: false },
        ),
        access.write({ grantId: "made-up", contents: board(), expectedRevision: "r" }, app),
      ].map((attempt) =>
        attempt.then(
          () => null,
          (error: unknown) => error,
        ),
      ),
    );
    for (const refusal of refusals)
      expect(refusal).toMatchObject({
        _tag: "ProjectLooseFileError",
        failure: "refused",
        message: LOOSE_FILE_REFUSAL,
      });
  });

  it("reads the board and names its real path for following changes", async () => {
    const { access, grantId, path } = await setup();
    const read = await access.read(grantId, app);
    expect(read).toMatchObject({ contents: board(), path, openedPath: path });
  });

  it("saves to the same file by a locked replace, leaving nothing beside it", async () => {
    const { access, grantId, path } = await setup();
    const before = await NodeFSP.stat(path);
    const next = board(3);
    await access.write(
      { grantId, contents: next, expectedRevision: whiteboardRevision(board()) },
      app,
    );
    expect(await NodeFSP.readFile(path, "utf8")).toBe(next);
    // A rename: a new file took the name, the old one was never truncated in place.
    expect((await NodeFSP.stat(path)).ino).not.toBe(before.ino);
    expect(await NodeFSP.readdir(dir)).toEqual(["plan.excalidraw"]);
  });

  it.skipIf(process.platform === "win32")("keeps the board's own permissions on save", async () => {
    const { access, grantId, path } = await setup();
    await NodeFSP.chmod(path, 0o600);
    await access.write(
      { grantId, contents: board(1), expectedRevision: whiteboardRevision(board()) },
      app,
    );
    expect((await NodeFSP.stat(path)).mode & 0o777).toBe(0o600);
    await NodeFSP.chmod(path, 0o664);
    await access.write(
      { grantId, contents: board(2), expectedRevision: whiteboardRevision(board(1)) },
      app,
    );
    expect((await NodeFSP.stat(path)).mode & 0o777).toBe(0o664);
  });

  it("refuses a save that builds on an older revision, and runs two saves one at a time", async () => {
    const { access, grantId, path } = await setup();
    const base = whiteboardRevision(board());
    const outcomes = await Promise.allSettled([
      access.write({ grantId, contents: board(1), expectedRevision: base }, app),
      access.write({ grantId, contents: board(2), expectedRevision: base }, app),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === "rejected");
    expect(rejected?.status === "rejected" ? rejected.reason : null).toMatchObject({
      failure: "conflict",
    });
    expect([board(1), board(2)]).toContain(await NodeFSP.readFile(path, "utf8"));
    expect(await NodeFSP.readdir(dir)).toEqual(["plan.excalidraw"]);
  });

  it("accepts only bytes that parse as a board within its limits", async () => {
    const { access, grantId, path } = await setup();
    const base = whiteboardRevision(board());
    for (const contents of [
      "not json",
      JSON.stringify({ type: "excalidrawlib" }),
      board(20_001),
      " ".repeat(16 * 1024 * 1024 + 1),
    ])
      await expect(
        access.write({ grantId, contents, expectedRevision: base }, app),
      ).rejects.toMatchObject({
        failure: "invalid",
      });
    expect(await NodeFSP.readFile(path, "utf8")).toBe(board());
  });

  it("stops saving when the file became a link, got a second name, moved or became protected", async () => {
    const base = whiteboardRevision(board());
    // A link put in its place: the link's target is never written.
    {
      const { access, grantId, path } = await setup();
      const elsewhere = await write("elsewhere.excalidraw", "keep");
      await NodeFSP.rm(path);
      await NodeFSP.symlink(elsewhere, path);
      await expect(
        access.write({ grantId, contents: board(1), expectedRevision: base }, app),
      ).rejects.toMatchObject({ failure: "changed" });
      await expect(access.read(grantId, app)).rejects.toMatchObject({ failure: "changed" });
      expect(await NodeFSP.readFile(elsewhere, "utf8")).toBe("keep");
      await NodeFSP.rm(path);
      await NodeFSP.rm(elsewhere);
    }
    // A second name.
    {
      const { access, grantId, path } = await setup();
      await NodeFSP.link(path, NodePath.join(dir, "second.excalidraw"));
      await expect(
        access.write({ grantId, contents: board(1), expectedRevision: base }, app),
      ).rejects.toMatchObject({ failure: "changed" });
      expect(await NodeFSP.readFile(path, "utf8")).toBe(board());
      await NodeFSP.rm(NodePath.join(dir, "second.excalidraw"));
    }
    // Its folder swapped for a link to another folder.
    {
      const path = await write("inner/plan.excalidraw");
      const table = makeLooseFileGrantTable({ now: () => 0 });
      const access = makeLooseFileAccess(table, disk());
      const grantId = table.issue({ realPath: path, openedPath: path, sessionId: "app" });
      await NodeFSP.rename(NodePath.join(dir, "inner"), NodePath.join(dir, "moved"));
      await NodeFSP.symlink(NodePath.join(dir, "moved"), NodePath.join(dir, "inner"));
      await expect(
        access.write({ grantId, contents: board(1), expectedRevision: base }, app),
      ).rejects.toMatchObject({ failure: "changed" });
      expect(await NodeFSP.readFile(NodePath.join(dir, "moved/plan.excalidraw"), "utf8")).toBe(
        board(),
      );
    }
    // Protected for writing since the grant.
    {
      const { access, grantId, path } = await setup();
      protectedPaths.add(path);
      await expect(
        access.write({ grantId, contents: board(1), expectedRevision: base }, app),
      ).rejects.toMatchObject({ failure: "changed" });
      expect(await NodeFSP.readFile(path, "utf8")).toBe(board());
    }
  });
});

describe("the grant store", () => {
  effectIt.effect("drops a session's grants when that session ends", () =>
    Effect.gen(function* () {
      const path = NodePath.join(
        NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "loose-store-"))),
        "plan.excalidraw",
      );
      NodeFS.writeFileSync(path, board());
      const ended = yield* Deferred.make<void>();
      const watchedSessions: Array<string> = [];
      const sessions = Layer.succeed(SessionStore.SessionStore)({
        watchEnd: (session: { readonly sessionId: string }) =>
          Effect.sync(() => {
            watchedSessions.push(session.sessionId);
            return Deferred.await(ended);
          }),
      } as unknown as SessionStore.SessionStore["Service"]);
      const paths = Layer.succeed(WorkspaceSensitivePaths.SensitivePaths)({
        isDenied: () => false,
        matchesProtectedIdentity: async () => false,
      } as unknown as WorkspaceSensitivePaths.SensitivePathGuard);
      yield* Effect.gen(function* () {
        const grants = yield* LooseFileGrants.LooseFileGrants;
        const sessionId = "app-session" as never;
        const id = yield* grants.issue({
          realPath: path,
          openedPath: path,
          session: { sessionId },
        });
        yield* grants.issue({ realPath: path, openedPath: path, session: { sessionId } });
        const caller = { sessionId: "app-session", ownAppHere: true };
        // A second grant on the same file replaced the first.
        expect(yield* grants.read(id, caller).pipe(Effect.flip)).toMatchObject({
          failure: "refused",
        });
        const id2 = yield* grants.issue({
          realPath: path,
          openedPath: path,
          session: { sessionId },
        });
        expect((yield* grants.read(id2, caller)).contents).toBe(board());
        expect(watchedSessions).toEqual(["app-session"]);
        yield* Deferred.succeed(ended, undefined);
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        expect(yield* grants.read(id2, caller).pipe(Effect.flip)).toMatchObject({
          failure: "refused",
          message: LOOSE_FILE_REFUSAL,
        });
      }).pipe(
        Effect.provide(
          LooseFileGrants.layer.pipe(
            // The shared guard above is used; the config is only for building one without it.
            Layer.provide(
              Layer.mergeAll(
                sessions,
                paths,
                Layer.succeed(ServerConfig.ServerConfig)({} as never),
              ),
            ),
          ),
        ),
      );
      NodeFS.rmSync(NodePath.dirname(path), { recursive: true, force: true });
    }),
  );
});
