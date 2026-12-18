// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  boardColumn,
  boardCopiesFor,
  boardPlacement,
  boardStatus,
  ledgerHasTaskEvents,
  ledgerPullRequests,
  ledgerLastAt,
  moveProjectBoardCard,
  readBoardCard,
  readProjectBoard,
} from "./ProjectBoard.ts";
import { commitAll, git, repository, setRemote, worktree } from "./incrementCopies.testkit.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const roots: string[] = [];
const NOW = Date.parse("2026-11-14T12:00:00Z");
// The Board reads 1,500 increments with each file read at most once, and
// reads nothing again for unchanged ones: their parsed files stay cached
// while mtime and size hold. Counting reads keeps the bound exact on a
// loaded CI shard, where a millisecond budget timed the machine instead.
const readFileCalls = vi.mocked(NodeFSP.readFile);
const INCREMENT_FILE = `${NodePath.sep}.specweave${NodePath.sep}increments${NodePath.sep}`;
const incrementReads = () =>
  readFileCalls.mock.calls
    .map(([file]) => String(file))
    .filter((file) => file.includes(INCREMENT_FILE));
const readsOnce = (files: ReadonlyArray<string>) =>
  files.filter((file, index) => files.indexOf(file) !== index);

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => NodeFSP.rm(root, { recursive: true, force: true })),
  );
});

const cardAt = async (root: string, id: string, now: number) =>
  (await readBoardCard(await boardCopiesFor(root), id, now))?.card ?? null;

async function project(): Promise<string> {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "project-board-"));
  roots.push(root);
  await NodeFSP.mkdir(NodePath.join(root, ".specweave", "increments"), { recursive: true });
  return root;
}

const spec = (tasks: number) =>
  [
    "# Example",
    "",
    "## Tasks",
    "",
    ...Array.from({ length: tasks }, (_, index) => {
      const id = `T-${String(index + 1).padStart(2, "0")}`;
      return `### ${id} Step ${index + 1}\n- AC: AC-01 | Files: a.ts | Test: true\n`;
    }),
  ].join("\n");

const event = (task: string, kind: string, extra: Record<string, string> = {}) =>
  JSON.stringify({ t: task, e: kind, by: "tool@host", at: "2026-11-14T10:00:00.000Z", ...extra });

async function increment(
  root: string,
  id: string,
  input: {
    status?: string;
    title?: string;
    updated?: string;
    tasks?: number;
    ledger?: ReadonlyArray<string>;
    metadata?: Record<string, unknown>;
  } = {},
): Promise<string> {
  const folder = NodePath.join(root, ".specweave", "increments", id);
  await NodeFSP.mkdir(folder, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(folder, "metadata.json"),
    JSON.stringify({
      id,
      status: input.status ?? "active",
      title: input.title ?? `Title of ${id}`,
      updated: input.updated ?? "2026-11-01T00:00:00.000Z",
      ...input.metadata,
    }),
  );
  if (input.tasks !== undefined) {
    await NodeFSP.writeFile(NodePath.join(folder, "spec.md"), spec(input.tasks));
  }
  if (input.ledger !== undefined) {
    await NodeFSP.writeFile(NodePath.join(folder, "ledger.jsonl"), `${input.ledger.join("\n")}\n`);
  }
  return folder;
}

describe("boardColumn", () => {
  it("places an increment by status and task counts", () => {
    expect(boardColumn("planned", { total: 3, done: 0 })).toBe("planned");
    expect(boardColumn("backlog", { total: 0, done: 0 })).toBe("planned");
    expect(boardColumn("unknown", { total: 0, done: 0 })).toBe("planned");
    expect(boardColumn("active", { total: 3, done: 1 })).toBe("active");
    expect(boardColumn("in-progress", { total: 0, done: 0 })).toBe("active");
    expect(boardColumn("paused", { total: 3, done: 1 })).toBe("planned");
    expect(boardColumn("active", { total: 3, done: 3 })).toBe("review");
    expect(boardColumn("ready_for_review", { total: 3, done: 1 })).toBe("review");
    expect(boardColumn("completed", { total: 3, done: 1 })).toBe("done");
  });

  it("reads the status spellings older increments and other tools wrote", () => {
    expect(boardColumn("in_progress", { total: 3, done: 1 })).toBe("active");
    expect(boardColumn("ready-for-review", { total: 3, done: 1 })).toBe("review");
    expect(boardColumn("Done", { total: 3, done: 1 })).toBe("done");
    expect(boardColumn("closed", { total: 0, done: 0 })).toBe("done");
    expect(boardStatus("cancelled")).toBe("dropped");
    expect(boardStatus("superseded")).toBe("dropped");
    expect(boardStatus("abandoned")).toBe("dropped");
    expect(boardStatus("something else")).toBe("planned");
  });

  it("honors explicit parking before inferred ledger progress", () => {
    const none = { finished: 0, blocked: 0, active: 0 };
    expect(boardPlacement("planned", { total: 3, done: 1 }, { ...none, finished: 1 })).toEqual({
      column: "planned",
      reason: "status",
    });
    expect(boardPlacement("unknown", { total: 3, done: 0 }, { ...none, active: 1 })).toEqual({
      column: "active",
      reason: "ledger",
    });
    expect(boardPlacement("unknown", { total: 3, done: 1 }, { ...none, finished: 1 })).toEqual({
      column: "planned",
      reason: "status",
    });
    expect(boardPlacement("unknown", { total: 3, done: 0 }, { ...none, blocked: 1 })).toEqual({
      column: "active",
      reason: "ledger",
    });
    expect(boardPlacement("planned", { total: 3, done: 1 }, none)).toEqual({
      column: "planned",
      reason: "status",
    });
    expect(boardPlacement("planned", { total: 2, done: 2 }, { ...none, finished: 2 })).toEqual({
      column: "planned",
      reason: "status",
    });
    expect(boardPlacement("paused", { total: 2, done: 2 })).toEqual({
      column: "planned",
      reason: "status",
    });
    expect(boardPlacement("active", { total: 3, done: 1 })).toEqual({
      column: "active",
      reason: "status",
    });
    expect(boardPlacement("in-review", { total: 3, done: 1 })).toEqual({
      column: "review",
      reason: "status",
    });
    expect(boardPlacement("abandoned", { total: 3, done: 1 })).toEqual({
      column: "done",
      reason: "status",
    });
    expect(boardColumn("backlog", { total: 3, done: 0 }, { ...none, blocked: 1 })).toBe("planned");
  });
});

describe("ledgerPullRequests", () => {
  it("lists each pull request once, the last mentioned first, at most five", () => {
    const pull = (number: number) => `https://github.com/example/app/pull/${number}`;
    const ledger = [1, 2, 1, 3, 4, 5, 6].map((number) =>
      event("T-01", "done", { link: pull(number) }),
    );
    expect(ledgerPullRequests(ledger.join("\n"))).toEqual([6, 5, 4, 3, 1].map(pull));
    expect(ledgerPullRequests("https://github.com/example/app/issues/4")).toEqual([]);
  });
});

describe("ledgerLastAt", () => {
  it("reads the time of the last line that has one, past blank and torn lines", () => {
    const first = event("T-01", "claim", { at: "2026-11-14T09:00:00.000Z" });
    const last = event("T-01", "done", { at: "2026-11-14T11:30:00+01:00" });
    expect(ledgerLastAt(`${first}\n${last}\n`)).toBe("2026-11-14T10:30:00.000Z");
    expect(ledgerLastAt(`${first}\n${last}\n\n{"t":"T-02","e":"cla`)).toBe(
      "2026-11-14T10:30:00.000Z",
    );
    expect(ledgerLastAt(`${first}\n{"t":"T-02","e":"note"}\n`)).toBe("2026-11-14T09:00:00.000Z");
    expect(ledgerLastAt("")).toBeNull();
    expect(ledgerLastAt("not json\n")).toBeNull();
  });
});

describe("readProjectBoard", () => {
  it("returns one card per increment in the column its files put it in", async () => {
    const root = await project();
    await increment(root, "0001-planned", { status: "planned", tasks: 2 });
    const active = await increment(root, "0002-active", {
      tasks: 3,
      ledger: [
        event("T-01", "claim"),
        event("T-01", "done", {
          evidence: "abc1234",
          link: "https://github.com/example/app/pull/7",
        }),
        event("T-02", "skip", { note: "not needed" }),
        event("T-03", "block", { note: "waiting" }),
      ],
    });
    await increment(root, "0003-review", {
      tasks: 1,
      ledger: [event("T-01", "done", { evidence: "abc1234" })],
    });
    await increment(root, "0004-done", { status: "completed", tasks: 1 });
    await increment(root, "0005-abandoned", { status: "abandoned", tasks: 1 });
    await increment(root, "0006-paused", { status: "paused" });
    await increment(root, "0007-cancelled", { status: "cancelled", tasks: 1 });
    await NodeFSP.mkdir(NodePath.join(root, ".specweave", "increments", "notes"));

    const board = await readProjectBoard(root, { now: NOW });
    const card = (id: string) => board.cards.find((entry) => entry.incrementId === id);

    expect(board.counts).toEqual({
      planned: 2,
      active: 1,
      review: 1,
      done: 1,
      parked: 1,
      needsFix: 0,
      scheduled: 0,
      readyToPost: 0,
    });
    expect(board.cards.map((entry) => entry.incrementId).toSorted()).toEqual([
      "0001-planned",
      "0002-active",
      "0003-review",
      "0004-done",
      "0006-paused",
    ]);
    expect(card("0001-planned")).toMatchObject({
      column: "planned",
      title: "Title of 0001-planned",
      tasks: { total: 2, done: 0 },
      blocked: false,
      pullRequests: [],
    });
    expect(card("0002-active")).toMatchObject({
      column: "active",
      tasks: { total: 3, done: 2 },
      blocked: true,
      pullRequests: ["https://github.com/example/app/pull/7"],
      specPath: NodePath.join(active, "spec.md"),
    });
    expect(card("0003-review")).toMatchObject({ column: "review", tasks: { total: 1, done: 1 } });
    expect(card("0004-done")).toMatchObject({ column: "done", blocked: false });
    expect(card("0006-paused")).toMatchObject({
      column: "planned",
      blocked: false,
      paused: true,
      shelf: "parked",
      tasks: { total: 0, done: 0 },
      specPath: null,
    });
  });

  it("cuts only the Done column, newest first, and keeps its full count", async () => {
    const root = await project();
    for (let index = 1; index <= 40; index += 1) {
      await increment(root, `${String(index).padStart(4, "0")}-closed`, {
        status: "completed",
        updated: new Date(Date.UTC(2026, 0, index)).toISOString(),
      });
    }
    await increment(root, "0100-open", { tasks: 1 });

    const first = await readProjectBoard(root, { now: NOW });
    const done = first.cards.filter((entry) => entry.column === "done");
    expect(first.counts.done).toBe(40);
    expect(first.detail).toBe(true);
    expect(done).toHaveLength(30);
    expect(done[0]?.incrementId).toBe("0040-closed");
    expect(done.at(-1)?.incrementId).toBe("0011-closed");
    expect(first.cards.some((entry) => entry.incrementId === "0100-open")).toBe(true);

    const more = await readProjectBoard(root, { now: NOW, doneLimit: 300 });
    expect(more.cards.filter((entry) => entry.column === "done")).toHaveLength(40);
  });

  it("matches every query word against the folder name or title", async () => {
    const root = await project();
    await increment(root, "0001-login-form", { title: "Login form" });
    await increment(root, "0002-billing", { title: "Billing page", status: "completed" });

    const board = await readProjectBoard(root, { now: NOW, query: "LOGIN 0001" });
    expect(board.cards.map((entry) => entry.incrementId)).toEqual(["0001-login-form"]);
    expect(board.counts).toEqual({
      planned: 0,
      active: 1,
      review: 0,
      done: 0,
      parked: 0,
      needsFix: 0,
      scheduled: 0,
      readyToPost: 0,
    });
    expect((await readProjectBoard(root, { now: NOW, query: "billing form" })).cards).toEqual([]);
  });

  it("re-reads an increment only after its files change", async () => {
    const root = await project();
    const folder = await increment(root, "0001-live", { tasks: 2, ledger: [] });
    expect((await readProjectBoard(root, { now: NOW })).cards[0]?.tasks).toEqual({
      total: 2,
      done: 0,
      active: 0,
      finished: 0,
    });

    // The card's time is the last ledger event's, not the file's: a checkout
    // stamps every file as new.
    const later = new Date(NOW + 60_000);
    await NodeFSP.appendFile(
      NodePath.join(folder, "ledger.jsonl"),
      `${event("T-01", "done", { evidence: "abc1234", at: later.toISOString() })}\n`,
    );
    const stamped = new Date(NOW + 3_600_000);
    await NodeFSP.utimes(NodePath.join(folder, "ledger.jsonl"), stamped, stamped);
    expect((await readProjectBoard(root, { now: NOW })).cards[0]).toMatchObject({
      tasks: { total: 2, done: 1, finished: 1 },
      updatedAt: later.toISOString(),
    });
  });

  it("answers an empty board for a folder without increments", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "project-board-"));
    roots.push(root);
    expect(await readProjectBoard(root, { now: NOW })).toEqual({
      cards: [],
      counts: {
        planned: 0,
        active: 0,
        review: 0,
        done: 0,
        parked: 0,
        needsFix: 0,
        scheduled: 0,
        readyToPost: 0,
      },
      detail: true,
      notDone: 0,
    });
  });

  it("reads 1,500 increments with each file once, and unchanged ones without reading again", async () => {
    const root = await project();
    const ledger = [event("T-01", "done", { evidence: "abc1234" }), event("T-02", "claim")];
    for (let start = 1; start <= 1_500; start += 100) {
      await Promise.all(
        Array.from({ length: 100 }, (_, offset) => {
          const index = start + offset;
          const open = index % 10 === 0;
          return increment(root, `${String(index).padStart(4, "0")}-bulk-increment`, {
            status: open ? "active" : "completed",
            tasks: 4,
            ledger,
          });
        }),
      );
    }

    readFileCalls.mockClear();
    const cold = await readProjectBoard(root, { now: NOW });
    const coldReads = incrementReads();
    readFileCalls.mockClear();
    const warm = await readProjectBoard(root, { now: NOW });
    const warmReads = incrementReads();

    expect(cold.counts).toEqual({
      planned: 0,
      active: 150,
      review: 0,
      done: 1_350,
      parked: 0,
      needsFix: 0,
      scheduled: 0,
      readyToPost: 0,
    });
    expect(cold.cards).toHaveLength(180);
    expect(warm).toEqual(cold);
    expect(coldReads.length).toBeGreaterThan(0);
    expect(readsOnce(coldReads)).toEqual([]);
    expect(warmReads).toEqual([]);
  }, 30_000);

  it("keeps that bound with worktrees and a remote branch in play", async () => {
    const root = await repository("project-board-copies-", roots);
    const ledger = [event("T-01", "done", { evidence: "abc1234" }), event("T-02", "claim")];
    const name = (index: number) => `${String(index).padStart(4, "0")}-bulk-increment`;
    for (let start = 1; start <= 1_500; start += 100) {
      await Promise.all(
        Array.from({ length: 100 }, (_, offset) => {
          const index = start + offset;
          return increment(root, name(index), {
            status: index % 10 === 0 ? "active" : "completed",
            tasks: 4,
            ledger,
          });
        }),
      );
    }
    const merged = commitAll(root, "all");
    setRemote(root, merged);
    // A fetched branch arrives packed; 6,000 loose objects from the local
    // commit would time the disk, not the Board.
    git(root, "repack", "-adq");
    // Four thread worktrees, each holding every increment; one is ahead on an open one.
    const lanes = [];
    for (const lane of ["lane-a", "lane-b", "lane-c", "lane-d"]) {
      lanes.push(await worktree(root, lane, merged, roots));
    }
    await NodeFSP.appendFile(
      NodePath.join(lanes[2]!, ".specweave", "increments", name(10), "ledger.jsonl"),
      `${event("T-02", "done", { evidence: "abc1234" })}\n`,
    );
    const cacheDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "project-board-cache-"));
    roots.push(cacheDir);

    readFileCalls.mockClear();
    const cold = await readProjectBoard(root, { now: NOW, cacheDir });
    const coldReads = incrementReads();
    readFileCalls.mockClear();
    const warm = await readProjectBoard(root, { now: NOW, cacheDir });
    const warmReads = incrementReads();

    expect(cold.counts).toEqual({
      planned: 0,
      active: 150,
      review: 0,
      done: 1_350,
      parked: 0,
      needsFix: 0,
      scheduled: 0,
      readyToPost: 0,
    });
    expect(cold.notDone).toBe(150);
    expect(cold.cards).toHaveLength(180);
    expect(cold.cards.filter((card) => card.source !== undefined)).toMatchObject([
      { incrementId: name(10), tasks: { done: 2 }, source: { kind: "worktree", name: "lane-c" } },
    ]);
    expect(cold.behind).toMatchObject({ ref: "origin/main", count: 0 });
    expect(warm).toEqual(cold);
    expect(coldReads.length).toBeGreaterThan(0);
    expect(readsOnce(coldReads)).toEqual([]);
    expect(warmReads).toEqual([]);
  }, 120_000);

  const at = (iso: string) => ({ at: iso });
  const cardOf = async (root: string, id: string, now = NOW) =>
    (await readProjectBoard(root, { now })).cards.find((entry) => entry.incrementId === id);

  it("keeps planned and backlog cards parked, including completed and blocked tasks", async () => {
    const root = await project();
    await increment(root, "0001-one-done", {
      status: "planned",
      tasks: 3,
      ledger: [event("T-01", "done", { evidence: "abc1234" })],
    });
    await increment(root, "0002-stale-claim", {
      status: "planned",
      tasks: 3,
      ledger: [event("T-01", "claim", at("2026-11-14T09:00:00.000Z"))],
    });
    await increment(root, "0003-skipped", {
      status: "planned",
      tasks: 3,
      ledger: [event("T-01", "skip", { note: "not needed" })],
    });
    await increment(root, "0004-blocked", {
      status: "backlog",
      tasks: 3,
      ledger: [event("T-01", "block", { note: "waiting for keys" })],
    });
    await increment(root, "0005-untouched", { status: "planned", tasks: 3, ledger: [] });

    expect(await cardOf(root, "0001-one-done")).toMatchObject({
      column: "planned",
      columnReason: "status",
      tasks: { done: 1 },
    });
    expect(await cardOf(root, "0002-stale-claim")).toMatchObject({
      column: "planned",
      columnReason: "status",
      tasks: { active: 0 },
    });
    expect(await cardOf(root, "0003-skipped")).toMatchObject({
      column: "planned",
      tasks: { done: 1 },
    });
    expect(await cardOf(root, "0004-blocked")).toMatchObject({
      column: "planned",
      columnReason: "status",
      blocked: false,
      blockedTasks: 1,
    });
    expect(await cardOf(root, "0005-untouched")).toMatchObject({
      column: "planned",
      columnReason: "status",
      blocked: false,
      blockedTasks: 0,
      blockers: [],
      paused: false,
      pausedReason: null,
    });
  });

  it("shelves backlog and paused increments, and a fix-first pause under Needs fix", async () => {
    const root = await project();
    await increment(root, "0001-next", { status: "planned", tasks: 2 });
    await increment(root, "0002-old", {
      status: "backlog",
      tasks: 2,
      ledger: [event("T-01", "done", { evidence: "abc1234" })],
    });
    await increment(root, "0003-deferred", {
      status: "paused",
      tasks: 2,
      metadata: { pausedReason: "Long-horizon: idle since November" },
    });
    await increment(root, "0004-review-high", {
      status: "paused",
      tasks: 2,
      metadata: { pausedReason: "Fix first: closing review high at a.ts:12" },
      ledger: [event("T-01", "block", { note: "needs the fix" })],
    });
    await increment(root, "0005-kind", {
      status: "paused",
      metadata: { pauseKind: "fix-first", pausedReason: "see the review" },
    });
    await increment(root, "0006-kind-wins", {
      status: "paused",
      metadata: { pauseKind: "deferred", pausedReason: "Fix first: settled since" },
    });
    await increment(root, "0007-closed", {
      status: "completed",
      metadata: { pausedReason: "Fix first: long fixed" },
    });
    await increment(root, "0008-stuck", {
      status: "active",
      tasks: 2,
      ledger: [event("T-01", "block", { note: "waiting" })],
    });

    const board = await readProjectBoard(root, { now: NOW });
    const shelf = (id: string) => board.cards.find((entry) => entry.incrementId === id)?.shelf;
    expect(shelf("0001-next")).toBeUndefined();
    expect(shelf("0002-old")).toBe("parked");
    expect(shelf("0003-deferred")).toBe("parked");
    expect(shelf("0004-review-high")).toBe("needsFix");
    expect(shelf("0005-kind")).toBe("needsFix");
    expect(shelf("0006-kind-wins")).toBe("parked");
    expect(shelf("0007-closed")).toBeUndefined();
    expect(shelf("0008-stuck")).toBeUndefined();
    // Shelved cards stay inside `planned`, where an older client lists them.
    expect(board.counts).toEqual({
      planned: 6,
      active: 1,
      review: 0,
      done: 1,
      parked: 3,
      needsFix: 2,
      scheduled: 0,
      readyToPost: 0,
    });
    // Blocked is a blocked task on work that is not parked, and nothing else.
    expect(board.cards.filter((entry) => entry.blocked).map((entry) => entry.incrementId)).toEqual([
      "0008-stuck",
    ]);
    expect(board.cards.find((entry) => entry.incrementId === "0004-review-high")).toMatchObject({
      column: "planned",
      paused: true,
      blocked: false,
      blockedTasks: 1,
    });
  });

  it("moves an increment to Active by its ledger only while work is live", async () => {
    const root = await project();
    await increment(root, "0001-history", {
      status: "unknown",
      tasks: 3,
      ledger: [event("T-01", "done", { evidence: "abc1234" })],
    });
    await increment(root, "0002-blocked", {
      status: "unknown",
      tasks: 3,
      ledger: [event("T-01", "block", { note: "waiting" })],
    });
    expect(await cardOf(root, "0001-history")).toMatchObject({
      column: "planned",
      columnReason: "status",
      tasks: { done: 1, finished: 1 },
    });
    expect(await cardOf(root, "0002-blocked")).toMatchObject({
      column: "active",
      columnReason: "ledger",
      blocked: true,
    });
  });

  it("drops a claim from Active once its lease ends, with no file change", async () => {
    const root = await project();
    await increment(root, "0001-claimed", {
      status: "unknown",
      tasks: 2,
      ledger: [event("T-01", "claim", at("2026-11-14T11:00:00.000Z"))],
    });
    expect(await cardOf(root, "0001-claimed")).toMatchObject({
      column: "active",
      columnReason: "ledger",
      tasks: { total: 2, done: 0, active: 1 },
    });
    const afterLease = Date.parse("2026-11-14T13:01:00.000Z");
    expect(await cardOf(root, "0001-claimed", afterLease)).toMatchObject({
      column: "planned",
      columnReason: "status",
      tasks: { active: 0 },
    });
  });

  it("counts done tasks apart from skipped ones", async () => {
    const root = await project();
    await increment(root, "0001-skipped", {
      status: "active",
      tasks: 4,
      ledger: [
        event("T-01", "skip", { note: "not needed" }),
        event("T-02", "skip", { note: "not needed" }),
        event("T-03", "done", { evidence: "abc1234" }),
      ],
    });
    expect(await cardOf(root, "0001-skipped")).toMatchObject({
      column: "active",
      tasks: { total: 4, done: 3, finished: 1 },
    });
  });

  it("keeps a paused increment out of Active and In review when all tasks are done", async () => {
    const root = await project();
    await increment(root, "0001-paused", {
      status: "paused",
      tasks: 2,
      metadata: { pausedReason: `  waiting on design review${" ".repeat(4)}${"x".repeat(400)}` },
      ledger: [
        event("T-01", "done", { evidence: "abc1234" }),
        event("T-02", "skip", { note: "covered by T-01" }),
      ],
    });
    const card = await cardOf(root, "0001-paused");
    expect(card).toMatchObject({
      column: "planned",
      columnReason: "status",
      paused: true,
      // A pause is not a block: the card is parked, off the Blocked count.
      blocked: false,
      shelf: "parked",
      blockedTasks: 0,
      tasks: { total: 2, done: 2 },
    });
    expect(card?.pausedReason?.startsWith("waiting on design review")).toBe(true);
  });

  it("names the blocked tasks of a paused increment, who blocked them and when", async () => {
    const root = await project();
    await increment(root, "0001-stuck", {
      status: "paused",
      tasks: 3,
      metadata: { pausedReason: "Waiting on keys" },
      ledger: [
        event("T-01", "block", {
          note: "needs the signing key",
          by: "agent@host-a",
          at: "2026-11-14T11:30:00.000Z",
        }),
        event("T-03", "block", { at: "2026-11-14T08:00:00.000Z" }),
      ],
    });
    expect(await cardOf(root, "0001-stuck")).toMatchObject({
      column: "planned",
      blocked: false,
      shelf: "parked",
      paused: true,
      pausedReason: "Waiting on keys",
      blockedTasks: 2,
      blockers: [
        {
          taskId: "T-01",
          title: "Step 1",
          note: "needs the signing key",
          by: "agent@host-a",
          at: "2026-11-14T11:30:00.000Z",
          leased: true,
        },
        {
          taskId: "T-03",
          title: "Step 3",
          note: null,
          by: "tool@host",
          at: "2026-11-14T08:00:00.000Z",
          leased: false,
        },
      ],
    });
    // The block's own lease ends at 13:30 with no file change; the cached card must say so.
    const later = await cardOf(root, "0001-stuck", Date.parse("2026-11-14T13:31:00.000Z"));
    expect(later?.blockers?.map((blocker) => blocker.leased)).toEqual([false, false]);
    expect(later?.blockedTasks).toBe(2);
  });

  it("reports no blockers on a completed increment", async () => {
    const root = await project();
    await increment(root, "0001-closed", {
      status: "completed",
      tasks: 2,
      metadata: { pausedReason: "old reason" },
      ledger: [event("T-01", "block", { note: "never cleared" })],
    });
    expect(await cardOf(root, "0001-closed")).toMatchObject({
      column: "done",
      columnReason: "status",
      blocked: false,
      paused: false,
      pausedReason: null,
      blockedTasks: 0,
      blockers: [],
    });
  });

  it("reads one card exactly as the board shows it", async () => {
    const root = await project();
    await increment(root, "0001-live", {
      status: "planned",
      tasks: 3,
      ledger: [
        event("T-01", "done", {
          evidence: "abc1234",
          link: "https://github.com/example/app/pull/9",
        }),
        event("T-02", "block", { note: "waiting" }),
      ],
    });
    await increment(root, "0002-abandoned", { status: "abandoned", tasks: 1 });

    const board = await readProjectBoard(root, { now: NOW });
    expect(await cardAt(root, "0001-live", NOW)).toEqual(
      board.cards.find((entry) => entry.incrementId === "0001-live"),
    );
    expect(await cardAt(root, "0009-missing", NOW)).toBeNull();
    expect(await cardAt(root, "../0001-live", NOW)).toBeNull();
    expect(board.cards.some((entry) => entry.incrementId === "0002-abandoned")).toBe(false);
    expect(await cardAt(root, "0002-abandoned", NOW)).toMatchObject({
      incrementId: "0002-abandoned",
      status: "abandoned",
      column: "done",
      columnReason: "status",
      blocked: false,
    });
  });

  it("answers only for folders the board itself would list", async () => {
    const root = await project();
    await increment(root, "0001-live", { status: "planned", tasks: 1 });
    await NodeFSP.mkdir(NodePath.join(root, ".specweave", "increments", "notes"));
    const outside = await project();
    const target = await increment(outside, "0002-elsewhere", { status: "active", tasks: 1 });
    await NodeFSP.symlink(
      target,
      NodePath.join(root, ".specweave", "increments", "0002-elsewhere"),
    );

    const board = await readProjectBoard(root, { now: NOW });
    expect(board.cards.map((entry) => entry.incrementId)).toEqual(["0001-live"]);
    // The increments folder itself, a folder that is not an increment, and a link out of the root.
    expect(await cardAt(root, "", NOW)).toBeNull();
    expect(await cardAt(root, "notes", NOW)).toBeNull();
    expect(await cardAt(root, "0002-elsewhere", NOW)).toBeNull();
  });
});

describe("recorded reviews on a card", () => {
  const record = async (folder: string, name: string, fields: string, verdict: string) => {
    const dir = NodePath.join(folder, "reports", "reviews");
    await NodeFSP.mkdir(dir, { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(dir, name),
      `<!-- specweave review: ${fields} -->\n# Review\nVerdict: ${verdict}\n`,
    );
  };

  it("lists the increment's reviews newest first, with the ledger's author for records without one", async () => {
    const root = await project();
    const folder = await increment(root, "0001-feature", {
      status: "completed",
      tasks: 1,
      ledger: [
        JSON.stringify({ t: "T-01", e: "done", by: "claude@m4", at: "2026-11-14T10:00:00.000Z" }),
      ],
    });
    await increment(root, "0002-unreviewed", { status: "completed", tasks: 1 });
    await record(
      folder,
      "review-claude-opus-5-5-1.md",
      "reviewer=claude-opus-5-5 model=claude-opus-5-5 family=claude at=2026-11-14T10:30:00Z",
      "fix first",
    );
    await record(
      folder,
      "review-muse-wonder-full-1.0-1.md",
      "reviewer=muse-wonder-full-1.0 model=muse-wonder-full-1.0 family=meta author=claude at=2026-11-14T11:00:00Z",
      "ship",
    );

    const board = await readProjectBoard(root, { now: NOW });
    const card = (id: string) => board.cards.find((entry) => entry.incrementId === id);
    expect(card("0001-feature")?.reviews).toEqual([
      {
        model: "muse-wonder-full-1.0",
        family: "meta",
        author: "claude",
        verdict: "ship",
        at: "2026-11-14T11:00:00Z",
      },
      {
        model: "claude-opus-5-5",
        family: "claude",
        author: "claude",
        verdict: "fix first",
        at: "2026-11-14T10:30:00Z",
      },
    ]);
    // No reviews: the field is left out, as older servers do.
    expect(card("0002-unreviewed")).not.toHaveProperty("reviews");
    expect(await cardAt(root, "0001-feature", NOW)).toEqual(card("0001-feature"));
  });

  it("shows a review recorded after the board was first read", async () => {
    const root = await project();
    const folder = await increment(root, "0001-feature", { tasks: 1 });
    expect((await readProjectBoard(root, { now: NOW })).cards[0]).not.toHaveProperty("reviews");
    // A reports folder with no review in it, read twice: still none.
    await NodeFSP.mkdir(NodePath.join(folder, "reports"));
    await NodeFSP.writeFile(NodePath.join(folder, "reports", "notes.md"), "Notes\n");
    expect((await readProjectBoard(root, { now: NOW })).cards[0]).not.toHaveProperty("reviews");
    expect((await readProjectBoard(root, { now: NOW })).cards[0]).not.toHaveProperty("reviews");
    await record(
      folder,
      "review-gpt-6.1-sol-1.md",
      "reviewer=gpt-6.1-sol family=openai author=claude at=2026-11-14T11:00:00Z",
      "ship",
    );
    expect((await readProjectBoard(root, { now: NOW })).cards[0]?.reviews).toEqual([
      {
        model: "gpt-6.1-sol",
        family: "openai",
        author: "claude",
        verdict: "ship",
        at: "2026-11-14T11:00:00Z",
      },
    ]);
  });
});

describe("ledgerHasTaskEvents and board health fields", () => {
  it("distinguishes real task work events from non-work lines", () => {
    expect(ledgerHasTaskEvents("")).toBe(false);
    expect(ledgerHasTaskEvents('{"e":"note","at":"2026-11-14T10:00:00Z"}\n')).toBe(false);
    expect(
      ledgerHasTaskEvents('{"t":"T-01","e":"claim","by":"a@m","at":"2026-11-14T10:00:00Z"}\n'),
    ).toBe(true);
    expect(
      ledgerHasTaskEvents('{"t":"T-01","e":"done","by":"a@m","at":"2026-11-14T10:00:00Z"}\n'),
    ).toBe(true);
    expect(
      ledgerHasTaskEvents('{"t":"T-01","e":"block","by":"a@m","at":"2026-11-14T10:00:00Z"}\n'),
    ).toBe(true);
  });

  it("populates ledgerAt and hasTaskEvents on readProjectBoard cards", async () => {
    const root = await project();
    await increment(root, "0001-zero", { status: "active", tasks: 2 });
    await increment(root, "0002-started", {
      status: "active",
      tasks: 2,
      ledger: [
        event("T-01", "claim", { at: "2026-11-14T11:00:00.000Z" }),
        event("T-01", "release", { at: "2026-11-14T11:05:00.000Z" }),
      ],
    });
    const board = await readProjectBoard(root, { now: NOW });
    const zero = board.cards.find((entry) => entry.incrementId === "0001-zero")!;
    const started = board.cards.find((entry) => entry.incrementId === "0002-started")!;
    expect(zero.hasTaskEvents).toBe(false);
    expect(zero.ledgerAt).toBeNull();
    expect(started.hasTaskEvents).toBe(true);
    expect(started.ledgerAt).toBe("2026-11-14T11:05:00.000Z");
  });
});

describe("moveProjectBoardCard", () => {
  /** Simulates the guarded `specweave` CLI mutating metadata.json on disk. */
  function fakeSpecweaveCli(
    calls: Array<{ args: ReadonlyArray<string>; cwd: string }>,
    overrides: {
      failWith?: { exitCode: number; stderr: string };
    } = {},
  ) {
    return async (args: ReadonlyArray<string>, cwd: string) => {
      calls.push({ args, cwd });
      if (overrides.failWith) {
        return {
          exitCode: overrides.failWith.exitCode,
          stdout: "",
          stderr: overrides.failWith.stderr,
        };
      }
      const [subcommand, id] = args;
      const metaPath = NodePath.join(cwd, ".specweave/increments", id!, "metadata.json");
      const meta = JSON.parse(await NodeFSP.readFile(metaPath, "utf8")) as Record<string, unknown>;
      if (subcommand === "start" || subcommand === "resume") {
        meta.status = "active";
        delete meta.pausedReason;
        delete meta.pausedAt;
      } else if (subcommand === "pause") {
        meta.status = "paused";
        const reasonIdx = args.indexOf("--reason");
        if (reasonIdx !== -1 && args[reasonIdx + 1]) {
          meta.pausedReason = args[reasonIdx + 1];
        }
      } else if (subcommand === "plan") {
        meta.status = "planned";
        delete meta.pausedReason;
        delete meta.pausedAt;
      } else if (subcommand === "complete") {
        meta.status = "completed";
      }
      await NodeFSP.writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
      return { exitCode: 0, stdout: "ok\n", stderr: "" };
    };
  }

  it("delegates planned -> active -> paused -> active -> planned to the guarded specweave CLI", async () => {
    const root = await project();
    await increment(root, "0001-zero", { status: "planned", tasks: 2 });
    const calls: Array<{ args: ReadonlyArray<string>; cwd: string }> = [];
    const runSpecweaveCli = fakeSpecweaveCli(calls);

    const started = await moveProjectBoardCard(root, {
      incrementId: "0001-zero",
      target: "active",
      now: NOW,
      runSpecweaveCli,
    });
    expect(started).toEqual({ ok: true, status: "active", column: "active" });

    const paused = await moveProjectBoardCard(root, {
      incrementId: "0001-zero",
      target: "paused",
      reason: "Waiting on design",
      now: NOW,
      runSpecweaveCli,
    });
    expect(paused).toEqual({ ok: true, status: "paused", column: "planned" });

    const resumed = await moveProjectBoardCard(root, {
      incrementId: "0001-zero",
      target: "active",
      now: NOW,
      runSpecweaveCli,
    });
    expect(resumed).toEqual({ ok: true, status: "active", column: "active" });

    const demoted = await moveProjectBoardCard(root, {
      incrementId: "0001-zero",
      target: "planned",
      now: NOW,
      runSpecweaveCli,
    });
    expect(demoted).toEqual({ ok: true, status: "planned", column: "planned" });

    expect(calls.map((c) => c.args)).toEqual([
      ["start", "0001-zero"],
      ["pause", "0001-zero", "--reason", "Waiting on design"],
      ["resume", "0001-zero"],
      ["plan", "0001-zero"],
    ]);
    expect(calls.every((c) => c.cwd === root)).toBe(true);

    // Refuses moving when the chosen copy's checkout is owned by a running thread.
    const busyRes = await moveProjectBoardCard(root, {
      incrementId: "0001-zero",
      target: "active",
      now: NOW,
      busyRoots: new Set([NodePath.resolve(root)]),
      runSpecweaveCli,
    });
    expect(busyRes.ok).toBe(false);
    if (!busyRes.ok) {
      expect(busyRes.detail).toContain("active thread");
    }
    expect(calls).toHaveLength(4);
  });

  it("closes Ready to close increments into Done via specweave complete --yes and refuses incomplete cards", async () => {
    const root = await project();
    await increment(root, "0005-incomplete", { status: "active", tasks: 2 });
    await increment(root, "0006-ready", {
      status: "active",
      tasks: 1,
      ledger: [event("T-01", "done", { evidence: "abc1234" })],
    });
    const calls: Array<{ args: ReadonlyArray<string>; cwd: string }> = [];

    const refusedIncomplete = await moveProjectBoardCard(root, {
      incrementId: "0005-incomplete",
      target: "done",
      now: NOW,
      runSpecweaveCli: fakeSpecweaveCli(calls),
    });
    expect(refusedIncomplete.ok).toBe(false);
    expect(calls).toHaveLength(0);

    // When the closure gate fails, metadata.json stays unchanged and the gate error is surfaced.
    const gateFailed = await moveProjectBoardCard(root, {
      incrementId: "0006-ready",
      target: "done",
      now: NOW,
      runSpecweaveCli: fakeSpecweaveCli(calls, {
        failWith: { exitCode: 1, stderr: "Error: Closure gate blocked: verify failed\n" },
      }),
    });
    expect(gateFailed).toEqual({
      ok: false,
      code: "invalid",
      detail: "Error: Closure gate blocked: verify failed",
    });
    const stillActive = JSON.parse(
      await NodeFSP.readFile(
        NodePath.join(root, ".specweave/increments/0006-ready/metadata.json"),
        "utf8",
      ),
    );
    expect(stillActive.status).toBe("active");

    // When the closure gate succeeds, the card lands in Done using local-only `--skip-sync`.
    const closed = await moveProjectBoardCard(root, {
      incrementId: "0006-ready",
      target: "done",
      now: NOW,
      runSpecweaveCli: fakeSpecweaveCli(calls),
    });
    expect(closed).toEqual({ ok: true, status: "completed", column: "done" });
    expect(calls.at(-1)?.args).toEqual(["complete", "0006-ready", "--yes", "--skip-sync"]);
  });

  it("canonicalizes symlinked busyRoots, re-checks assertNotBusy, serializes moves per root, and hints CLI upgrades", async () => {
    const root = await project();
    await increment(root, "0007-guarded", { status: "planned", tasks: 1 });
    await increment(root, "0008-second", { status: "planned", tasks: 1 });
    const symlinkAlias = `${root}-alias`;
    await NodeFSP.symlink(root, symlinkAlias);

    const calls: Array<{ args: ReadonlyArray<string>; cwd: string }> = [];
    // Symlinked busy root matches the real checkout path.
    const symlinkBusy = await moveProjectBoardCard(root, {
      incrementId: "0007-guarded",
      target: "active",
      now: NOW,
      busyRoots: new Set([symlinkAlias]),
      runSpecweaveCli: fakeSpecweaveCli(calls),
    });
    expect(symlinkBusy.ok).toBe(false);
    expect(calls).toHaveLength(0);

    // Pre-exec assertNotBusy catches a run that started after initial check.
    const lateBusy = await moveProjectBoardCard(root, {
      incrementId: "0007-guarded",
      target: "active",
      now: NOW,
      assertNotBusy: async () => "An active thread just started on this checkout.",
      runSpecweaveCli: fakeSpecweaveCli(calls),
    });
    expect(lateBusy).toEqual({
      ok: false,
      code: "invalid",
      detail: "An active thread just started on this checkout.",
    });
    expect(calls).toHaveLength(0);

    // Older specweave CLI rejecting `plan` or `--skip-sync` yields an upgrade hint.
    const upgradeHint = await moveProjectBoardCard(root, {
      incrementId: "0007-guarded",
      target: "planned",
      now: NOW,
      runSpecweaveCli: fakeSpecweaveCli(calls, {
        failWith: { exitCode: 1, stderr: "error: unknown command 'plan'\n" },
      }),
    });
    expect(upgradeHint.ok).toBe(false);
    if (!upgradeHint.ok) {
      expect(upgradeHint.detail).toContain("Update SpecWeave in Settings");
    }

    // Concurrent moves against the same canonical root run strictly serially.
    const order: string[] = [];
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let activeCount = 0;
    let maxConcurrent = 0;
    const serialRunner = async (args: ReadonlyArray<string>, cwd: string) => {
      activeCount += 1;
      maxConcurrent = Math.max(maxConcurrent, activeCount);
      order.push(`start:${args[1]}`);
      if (args[1] === "0007-guarded") {
        markFirstStarted();
        await firstGate;
      }
      const result = await fakeSpecweaveCli(calls)(args, cwd);
      order.push(`end:${args[1]}`);
      activeCount -= 1;
      return result;
    };

    const p1 = moveProjectBoardCard(root, {
      incrementId: "0007-guarded",
      target: "active",
      now: NOW,
      runSpecweaveCli: serialRunner,
    });
    await firstStarted;
    const p2 = moveProjectBoardCard(symlinkAlias, {
      incrementId: "0008-second",
      target: "active",
      now: NOW,
      runSpecweaveCli: serialRunner,
    });
    await Promise.resolve();
    releaseFirst();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(maxConcurrent).toBe(1);
    expect(order).toEqual([
      "start:0007-guarded",
      "end:0007-guarded",
      "start:0008-second",
      "end:0008-second",
    ]);
    await NodeFSP.unlink(symlinkAlias);
  });

  it("refuses demoting to planned once any task event exists, even after release", async () => {
    const root = await project();
    await increment(root, "0002-claimed", {
      status: "active",
      tasks: 2,
      ledger: [
        event("T-01", "claim"),
        event("T-01", "release", { at: "2026-11-14T10:05:00.000Z" }),
      ],
    });
    const calls: Array<{ args: ReadonlyArray<string>; cwd: string }> = [];
    const res = await moveProjectBoardCard(root, {
      incrementId: "0002-claimed",
      target: "planned",
      now: NOW,
      runSpecweaveCli: fakeSpecweaveCli(calls),
    });
    expect(res.ok).toBe(false);
    expect(calls).toHaveLength(0);
    if (!res.ok) {
      expect(res.code).toBe("invalid");
      expect(res.detail).toContain("recorded in the ledger");
    }
  });

  it("refuses moving completed increments, review-to-active, or missing/traversal ids", async () => {
    const root = await project();
    await increment(root, "0003-done", { status: "completed", tasks: 1 });
    await increment(root, "0004-review", { status: "ready_for_review", tasks: 1 });
    const calls: Array<{ args: ReadonlyArray<string>; cwd: string }> = [];
    const runSpecweaveCli = fakeSpecweaveCli(calls);

    const doneRes = await moveProjectBoardCard(root, {
      incrementId: "0003-done",
      target: "active",
      now: NOW,
      runSpecweaveCli,
    });
    expect(doneRes.ok).toBe(false);

    const reviewRes = await moveProjectBoardCard(root, {
      incrementId: "0004-review",
      target: "active",
      now: NOW,
      runSpecweaveCli,
    });
    expect(reviewRes.ok).toBe(false);

    const missingRes = await moveProjectBoardCard(root, {
      incrementId: "9999-missing",
      target: "active",
      now: NOW,
      runSpecweaveCli,
    });
    expect(missingRes).toMatchObject({ ok: false, code: "not_found" });

    const traversalRes = await moveProjectBoardCard(root, {
      incrementId: "../0003-done",
      target: "active",
      now: NOW,
      runSpecweaveCli,
    });
    expect(traversalRes).toMatchObject({ ok: false, code: "invalid" });
    expect(calls).toHaveLength(0);
  });
});

it("projects the explicit work kind even when the title names a different workstream", async () => {
  const root = await project();
  const id = "0001-instagram";
  await increment(root, id, { title: "Fix Instagram OAuth callback", metadata: { kind: "fix" } });
  expect(await cardAt(root, id, NOW)).toMatchObject({ kind: "engineering", workKind: "fix" });
});

describe("wait states, scheduled shelf, readyToPost gate and staleActive", () => {
  it("classifies planned wait states, shelves future-scheduled cards, flags readyToPost and staleActive", async () => {
    const root = await project();
    await increment(root, "0010-ready-user", {
      status: "planned",
      tasks: 2,
      metadata: { authorized: true, origin: "user-request" },
    });
    await increment(root, "0011-legacy-unconfirmed", {
      status: "planned",
      tasks: 2,
    });
    await increment(root, "0012-proposal", {
      status: "planned",
      tasks: 2,
      metadata: { origin: "agent-proposal", proposalReason: "Suggested cleanup" },
    });
    await increment(root, "0013-plan-only", {
      status: "planned",
      tasks: 2,
      metadata: { authorized: true, planOnly: true },
    });
    await increment(root, "0014-stopped", {
      status: "planned",
      tasks: 2,
      metadata: { authorized: true, stopped: true, stopReason: "Stopped by owner" },
    });
    await increment(root, "0015-future-scheduled", {
      status: "planned",
      tasks: 2,
      metadata: { authorized: true, scheduledFor: "2026-11-20T09:00:00.000Z" },
    });
    await increment(root, "0016-approval", {
      status: "planned",
      tasks: 2,
      metadata: { authorized: true, approvalRequired: true, approvalReason: "Approve pricing" },
    });
    await increment(root, "0017-queued", {
      status: "planned",
      tasks: 2,
      metadata: { authorized: true },
    });
    await increment(root, "0018-stale-active", {
      status: "active",
      tasks: 2,
    });
    await increment(root, "0019-social-draft", {
      status: "active",
      title: "LinkedIn launch post",
      tasks: 1,
      ledger: [event("T-01", "done", { evidence: "draft-ready" })],
      metadata: { kind: "social-post" },
    });

    const board = await readProjectBoard(root, {
      now: NOW,
      queuedReasons: new Map([["0017-queued", "Project worker limit (2/2)"]]),
    });
    const byId = (id: string) => board.cards.find((entry) => entry.incrementId === id);

    expect(byId("0010-ready-user")).toMatchObject({ waitState: "ready", authorized: true });
    expect(byId("0011-legacy-unconfirmed")).toMatchObject({ waitState: "unconfirmed" });
    expect(byId("0012-proposal")).toMatchObject({
      waitState: "proposal",
      waitReason: "Suggested cleanup",
    });
    expect(byId("0013-plan-only")).toMatchObject({ waitState: "plan-only" });
    expect(byId("0014-stopped")).toMatchObject({
      waitState: "stopped",
      waitReason: "Stopped by owner",
    });
    expect(byId("0015-future-scheduled")).toMatchObject({
      shelf: "scheduled",
      waitState: "scheduled",
      scheduledFor: "2026-11-20T09:00:00.000Z",
    });
    expect(byId("0016-approval")).toMatchObject({
      waitState: "approval",
      waitReason: "Approve pricing",
    });
    expect(byId("0017-queued")).toMatchObject({
      waitState: "queued",
      waitReason: "Project worker limit (2/2)",
    });
    expect(byId("0018-stale-active")).toMatchObject({ staleActive: true });
    expect(byId("0019-social-draft")).toMatchObject({
      column: "review",
      readyToPost: true,
    });
    expect(board.counts).toMatchObject({
      scheduled: 1,
      readyToPost: 1,
    });
  });

  it("refuses closing a Ready to post draft directly into Done without approval/publishing", async () => {
    const root = await project();
    await increment(root, "0020-social-draft", {
      status: "active",
      title: "LinkedIn announcement",
      tasks: 1,
      ledger: [event("T-01", "done", { evidence: "draft" })],
      metadata: { kind: "social-post" },
    });
    const calls: Array<{ args: ReadonlyArray<string>; cwd: string }> = [];
    const refused = await moveProjectBoardCard(root, {
      incrementId: "0020-social-draft",
      target: "done",
      now: NOW,
      runSpecweaveCli: async (args, cwd) => {
        calls.push({ args, cwd });
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.detail).toContain("Ready to post");
    }
    expect(calls).toHaveLength(0);
  });
});
