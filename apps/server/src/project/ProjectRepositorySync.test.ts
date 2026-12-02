// @effect-diagnostics nodeBuiltinImport:off - expected paths use this platform's separator.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as NodeServicesPath from "@effect/platform-node/NodePath";
import { expect, it, vi } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as IdAllocator from "../orchestration-v2/IdAllocator.ts";

import {
  makeFirstPassOfRun,
  makeNoticeMemory,
  makeRepositorySyncRuntime,
} from "./ProjectRepositorySync.ts";

it("tells a project about a folder and reason once a day, across restarts", async () => {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-notices-"));
  const file = NodePath.join(folder, "notices.json");
  const day = 24 * 60 * 60 * 1000;
  const note = (key: string, text: string) => ({ key, level: "behind" as const, text });
  try {
    const untold = makeNoticeMemory(file);
    const first = [note("uncommitted:/a", "130 changes")];
    expect(await untold("p", first, 1_000)).toEqual(first);
    expect(await untold("p", [note("uncommitted:/a", "131 changes")], 2_000)).toEqual([]);
    // A new reason is told alone; another project is told on its own.
    const reason = note("behind:/a", "now clean");
    expect(await untold("p", [...first, reason], 3_000)).toEqual([reason]);
    expect(await untold("q", first, 3_000)).toEqual(first);
    expect(await makeNoticeMemory(file)("p", first, 4_000)).toEqual([]);
    expect(await untold("p", first, 1_000 + day)).toEqual(first);
  } finally {
    NodeFS.rmSync(folder, { recursive: true, force: true });
  }
});

it("keeps the memory in the process when the file cannot be used", async () => {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-notices-"));
  const file = NodePath.join(folder, "broken.json");
  NodeFS.writeFileSync(file, "{not json");
  const gone = NodePath.join(folder, "missing", "notices.json");
  const notes = [{ key: "failed:/a", level: "problem" as const, text: "x" }];
  try {
    for (const path of [file, gone]) {
      const untold = makeNoticeMemory(path);
      expect(await untold("p", notes, 1)).toEqual(notes);
      expect(await untold("p", notes, 2)).toEqual([]);
    }
  } finally {
    NodeFS.rmSync(folder, { recursive: true, force: true });
  }
});

it("syncs a run once across prepare, start and retries", () => {
  const firstPass = makeFirstPassOfRun();
  expect(firstPass("run-1")).toBe(true);
  expect(firstPass("run-1")).toBe(false);
  expect(firstPass("run-2")).toBe(true);
});

/** A folder holding one clean checkout that is a commit behind and one with a change. */
function folderWithCheckouts() {
  const base = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-chat-")));
  const git = (cwd: string, ...args: ReadonlyArray<string>) =>
    NodeChildProcess.execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  const origin = NodePath.join(base, "origin.git");
  const seed = NodePath.join(base, "seed");
  git(base, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  git(base, "clone", "--quiet", origin, seed);
  git(seed, "switch", "--quiet", "-c", "main");
  NodeFS.writeFileSync(NodePath.join(seed, "a.txt"), "one\n");
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "-m", "first");
  git(seed, "push", "--quiet", "origin", "main");
  const root = NodePath.join(base, "scratch");
  const behind = NodePath.join(root, "other-chat", "behind");
  const dirty = NodePath.join(root, "other-chat", "dirty");
  git(base, "clone", "--quiet", origin, behind);
  git(base, "clone", "--quiet", origin, dirty);
  NodeFS.writeFileSync(NodePath.join(dirty, "note.txt"), "unsaved\n");
  NodeFS.writeFileSync(NodePath.join(seed, "b.txt"), "two\n");
  git(seed, "add", ".");
  git(seed, "commit", "--quiet", "-m", "second");
  git(seed, "push", "--quiet", "origin", "main");
  return {
    base,
    root,
    head: () => git(behind, "rev-parse", "HEAD"),
    origin: git(seed, "rev-parse", "HEAD"),
  };
}

let turns = 0;

async function firstTurnIn(
  project: Record<string, unknown>,
  baseDir: string,
  worktreePath: string | null = null,
  stateDir = baseDir,
): Promise<{
  readonly messages: ReadonlyArray<string>;
  readonly ids: ReadonlyArray<string>;
  readonly started: number;
}> {
  const turn = ++turns;
  const messages: Array<string> = [];
  const ids: Array<string> = [];
  const write = vi.fn((input: { readonly events: ReadonlyArray<any> }) =>
    Effect.sync(() => {
      messages.push(input.events[0].payload.message);
      ids.push(input.events[0].payload.id);
    }),
  );
  const startTurn = vi.fn(() => Effect.succeed({} as never));
  const layer = Layer.mergeAll(
    IdAllocator.layer,
    Layer.mock(EventSink.EventSinkV2)({ write: write as never }),
    Layer.succeed(ServerConfig.ServerConfig, { baseDir, stateDir } as never),
    NodeServicesPath.layer,
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      const wrap = yield* makeRepositorySyncRuntime;
      const session = wrap(
        { startTurn } as never,
        () => Effect.succeed(Option.some(project as never)),
        "claudeAgent" as never,
      );
      yield* session.startTurn({
        threadId: "thread",
        runId: `run-${turn}`,
        rootNodeId: "node",
        runOrdinal: 1,
        providerThread: { id: "provider-thread" },
        appThread: { projectId: `project-${turn}`, worktreePath },
      } as never);
    }).pipe(Effect.provide(layer)),
  );
  return { messages, ids, started: startTurn.mock.calls.length };
}

it("leaves other chats' checkouts alone and says nothing in a chat with no project", async () => {
  const { base, root, head, origin } = folderWithCheckouts();
  const before = head();
  try {
    const turn = await firstTurnIn({ id: "scratch", workspaceRoot: root }, base);
    expect(turn).toEqual({ messages: [], ids: [], started: 1 });
    expect(head()).toBe(before);
    expect(head()).not.toBe(origin);
  } finally {
    NodeFS.rmSync(base, { recursive: true, force: true });
  }
}, 30_000);

it("leaves an assistant's folder alone", async () => {
  const { base, root, head } = folderWithCheckouts();
  const before = head();
  try {
    const turn = await firstTurnIn(
      { id: "aide", workspaceRoot: root, workspaceSettings: { kind: "personal" } },
      NodePath.join(base, "elsewhere"),
    );
    expect(turn).toEqual({ messages: [], ids: [], started: 1 });
    expect(head()).toBe(before);
  } finally {
    NodeFS.rmSync(base, { recursive: true, force: true });
  }
}, 30_000);

it("fetches and reports a real project's repositories without changing its checkout", async () => {
  const { base, root, head, origin } = folderWithCheckouts();
  const before = head();
  try {
    const turn = await firstTurnIn(
      { id: "code", workspaceRoot: root },
      NodePath.join(base, "elsewhere"),
      null,
      base,
    );
    expect(turn.started).toBe(1);
    expect(turn.messages).toEqual([
      "2 folders are behind origin. Nothing was changed.\n\nbehind (main): 1 commit behind origin/main.\ndirty (main): 1 commit behind origin/main, 1 uncommitted change.",
    ]);
    // Clients draw this id as a calm row.
    expect(turn.ids[0]).toMatch(/:signal:repositories-behind$/);
    expect(head()).toBe(before);
    expect(head()).not.toBe(origin);
  } finally {
    NodeFS.rmSync(base, { recursive: true, force: true });
  }
}, 30_000);

it("hides folders behind from a thread with its own worktree, but not a problem", async () => {
  const { base, root } = folderWithCheckouts();
  const project = { id: "code", workspaceRoot: root };
  try {
    const worktree = NodePath.join(base, "tree");
    expect(
      (await firstTurnIn(project, NodePath.join(base, "elsewhere"), worktree, base)).messages,
    ).toEqual([]);
    // Hidden is not told: a thread in the project folder still hears it, once.
    expect(
      (await firstTurnIn(project, NodePath.join(base, "elsewhere"), null, base)).messages,
    ).toHaveLength(1);
    expect(
      (await firstTurnIn(project, NodePath.join(base, "elsewhere"), null, base)).messages,
    ).toEqual([]);
    NodeChildProcess.execFileSync("git", [
      "-C",
      NodePath.join(root, "other-chat", "dirty"),
      "remote",
      "set-url",
      "origin",
      NodePath.join(base, "gone.git"),
    ]);
    // The fetch of moments ago is reused, so the broken origin needs a new folder.
    const moved = NodePath.join(base, "moved");
    NodeFS.renameSync(root, moved);
    const down = await firstTurnIn(
      { id: "code", workspaceRoot: moved },
      NodePath.join(base, "elsewhere"),
      worktree,
      base,
    );
    expect(down.messages).toEqual(["dirty: this machine can't reach its origin."]);
    expect(down.ids[0]).toMatch(/:signal:repositories-synced$/);
  } finally {
    NodeFS.rmSync(base, { recursive: true, force: true });
  }
}, 30_000);
