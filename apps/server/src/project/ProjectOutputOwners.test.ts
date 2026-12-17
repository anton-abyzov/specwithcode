// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { ProjectId } from "@specweave-studio/contracts";

import {
  foreignIncrements,
  forgetThreadClaims,
  readThreadClaims,
  type ThreadClaim,
} from "./ProjectOutputOwners.ts";

const folders: string[] = [];
async function folder() {
  const made = await NodeFSP.realpath(
    await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "studio-owners-")),
  );
  folders.push(made);
  return made;
}

afterEach(async () => {
  forgetThreadClaims();
  await Promise.all(
    folders.splice(0).map((made) => NodeFSP.rm(made, { recursive: true, force: true })),
  );
});

const umbrella = "umbrella" as ProjectId;
const nested = "nested" as ProjectId;
const third = "third" as ProjectId;
const gone = "gone" as ProjectId;

describe("foreignIncrements", () => {
  async function owners(
    claims: ReadonlyArray<ThreadClaim>,
    options: { root: string; worktree?: string },
  ) {
    return foreignIncrements({
      realRoot: options.root,
      incrementIds: new Set(["0001-a", "0002-b"]),
      claims,
      projectOf: new Map([
        ["u1", umbrella],
        ["n1", nested],
        ["n2", nested],
        ["t1", third],
        ["g1", gone],
      ]),
      projectId: umbrella,
      titles: new Map([
        [umbrella, "Umbrella"],
        [nested, "Nested"],
        [third, "Third"],
      ]),
      sameCheckout: async (root) => root === options.worktree,
    });
  }
  const claim = (threadId: string, root: string, incrementId = "0001-a", at = 0): ThreadClaim => ({
    threadId,
    incrementId,
    root,
    at,
  });

  it("gives an increment only another project claimed here to that project", async () => {
    const root = await folder();
    const result = await owners([claim("n1", root)], { root });
    expect([...result]).toEqual([["0001-a", { projectId: nested, title: "Nested" }]]);
  });

  it("counts a claim from another checkout of this folder's repository", async () => {
    const root = await folder();
    const worktree = await folder();
    const result = await owners([claim("n1", worktree)], { root, worktree });
    expect(result.get("0001-a")?.projectId).toBe(nested);
  });

  it("keeps an increment this project claimed from any root, even a worktree elsewhere", async () => {
    const root = await folder();
    const elsewhere = await folder();
    const result = await owners([claim("n1", root), claim("u1", elsewhere)], { root });
    expect(result.size).toBe(0);
  });

  it("keeps an increment a same-named folder in an unrelated repository was claimed in", async () => {
    const root = await folder();
    const unrelated = await folder();
    expect((await owners([claim("n1", unrelated)], { root })).size).toBe(0);
  });

  it("keeps increments of unknown threads and deleted projects", async () => {
    const root = await folder();
    expect((await owners([claim("stranger", root), claim("g1", root)], { root })).size).toBe(0);
  });

  it("ignores increments that are not in this folder", async () => {
    const root = await folder();
    expect((await owners([claim("n1", root, "0003-c")], { root })).size).toBe(0);
  });

  it("picks the project with the most claims, then the newest claim", async () => {
    const root = await folder();
    const most = await owners([claim("t1", root), claim("n1", root), claim("n2", root)], { root });
    expect(most.get("0001-a")?.projectId).toBe(nested);
    const newest = await owners(
      [claim("n1", root, "0002-b", 100), claim("t1", root, "0002-b", 200)],
      { root },
    );
    expect(newest.get("0002-b")).toEqual({ projectId: third, title: "Third" });
  });

  it("checks each distinct root once, all at the same time", async () => {
    const root = await folder();
    const a = await folder();
    const b = await folder();
    const asked: string[] = [];
    let inFlight = 0;
    let most = 0;
    let release = () => {};
    const bothAsked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const result = await foreignIncrements({
      realRoot: root,
      incrementIds: new Set(["0001-a", "0002-b"]),
      claims: [claim("n1", a), claim("n2", a, "0002-b"), claim("t1", b, "0002-b")],
      projectOf: new Map([
        ["n1", nested],
        ["n2", nested],
        ["t1", third],
      ]),
      projectId: umbrella,
      titles: new Map([
        [nested, "Nested"],
        [third, "Third"],
      ]),
      sameCheckout: async (real) => {
        asked.push(real);
        inFlight += 1;
        most = Math.max(most, inFlight);
        // Neither check finishes until both have started; a serial caller would hang here.
        if (asked.length === 2) release();
        await bothAsked;
        inFlight -= 1;
        return real === a;
      },
    });
    expect(asked.toSorted()).toEqual([a, b].toSorted());
    expect(most).toBe(2);
    expect(result.get("0001-a")?.projectId).toBe(nested);
    expect(result.get("0002-b")?.projectId).toBe(nested);
  });
});

describe("readThreadClaims", () => {
  const write = (dir: string, name: string, value: unknown) =>
    NodeFSP.writeFile(
      NodePath.join(dir, name),
      typeof value === "string" ? value : JSON.stringify(value),
    );
  const valid = (threadId: string, incrementId = "0001-a") => ({
    version: 1,
    threadId,
    root: "/work/repo",
    incrementId,
    at: "2026-12-01T10:00:00.000Z",
  });

  it("reads valid claims, taking the thread from the file, and skips the rest", async () => {
    const dir = await folder();
    await write(dir, "file-name.json", valid("thread-a"));
    await write(dir, "broken.json", "{");
    await write(dir, "old-version.json", { ...valid("thread-b"), version: 2 });
    await write(dir, "bad-increment.json", valid("thread-c", "../escape"));
    await write(dir, "no-root.json", { ...valid("thread-d"), root: 3 });
    await write(dir, "empty-root.json", { ...valid("thread-f"), root: "" });
    await write(dir, "relative-root.json", { ...valid("thread-g"), root: "work/repo" });
    await write(dir, "notes.txt", valid("thread-e"));
    expect(await readThreadClaims(dir)).toEqual([
      {
        threadId: "thread-a",
        incrementId: "0001-a",
        root: "/work/repo",
        at: Date.parse("2026-12-01T10:00:00.000Z"),
      },
    ]);
  });

  it("reuses a read until the folder changes", async () => {
    const dir = await folder();
    await write(dir, "a.json", valid("thread-a"));
    expect((await readThreadClaims(dir)).map((claim) => claim.incrementId)).toEqual(["0001-a"]);
    // Rewritten in place: the folder keeps its mtime and count, so the earlier read is reused.
    await write(dir, "a.json", valid("thread-a", "0002-b"));
    expect((await readThreadClaims(dir)).map((claim) => claim.incrementId)).toEqual(["0001-a"]);
    // A new claim file changes the folder.
    await write(dir, "b.json", valid("thread-b", "0003-c"));
    expect((await readThreadClaims(dir)).map((claim) => claim.incrementId).toSorted()).toEqual([
      "0002-b",
      "0003-c",
    ]);
  });

  it("keeps one claim per thread, the newest, whatever the file is called", async () => {
    const dir = await folder();
    await write(dir, "thread-a.json", {
      ...valid("thread-a", "0002-b"),
      at: "2026-12-02T10:00:00.000Z",
    });
    await write(dir, "thread-a.backup.json", valid("thread-a", "0001-a"));
    await write(dir, "thread-b.json", valid("thread-b", "0003-c"));
    const claims = await readThreadClaims(dir);
    expect(claims.map((claim) => `${claim.threadId}:${claim.incrementId}`).toSorted()).toEqual([
      "thread-a:0002-b",
      "thread-b:0003-c",
    ]);
  });

  it("shares one read between callers that ask at the same time", async () => {
    const dir = await folder();
    await write(dir, "a.json", valid("thread-a"));
    const [first, second] = await Promise.all([readThreadClaims(dir), readThreadClaims(dir)]);
    expect(first).toHaveLength(1);
    expect(second).toBe(first);
  });

  it("forgets a folder's read when the folder goes away", async () => {
    const parent = await folder();
    const dir = NodePath.join(parent, "threads");
    await NodeFSP.mkdir(dir);
    await write(dir, "a.json", valid("thread-a"));
    await NodeFSP.utimes(dir, 1_800_000_000, 1_800_000_000);
    expect(await readThreadClaims(dir)).toHaveLength(1);
    await NodeFSP.rm(dir, { recursive: true });
    expect(await readThreadClaims(dir)).toEqual([]);
    // Recreated with the same mtime and entry count: a remembered read would match it.
    await NodeFSP.mkdir(dir);
    await write(dir, "a.json", valid("thread-a", "0002-b"));
    await NodeFSP.utimes(dir, 1_800_000_000, 1_800_000_000);
    expect((await readThreadClaims(dir)).map((claim) => claim.incrementId)).toEqual(["0002-b"]);
  });

  it("gives no claims for a missing folder and does not remember it", async () => {
    const parent = await folder();
    const dir = NodePath.join(parent, "threads");
    expect(await readThreadClaims(dir)).toEqual([]);
    await NodeFSP.mkdir(dir);
    await write(dir, "a.json", valid("thread-a"));
    expect(await readThreadClaims(dir)).toHaveLength(1);
  });
});
