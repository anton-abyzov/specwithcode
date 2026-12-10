// @effect-diagnostics nodeBuiltinImport:off globalDate:off - spawns a real orphan to list.
import * as NodeChildProcess from "node:child_process";
import { once } from "node:events";

import { assert, describe, it } from "@effect/vitest";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import {
  environmentsFromPsE,
  IDLE_GRACE_MS,
  type ListedProcess,
  listProcesses,
  MIN_AGE_MS,
  parseElapsed,
  parsePs,
  selectLeftovers,
  stopLeftover,
  sweep,
  threadStateOf,
} from "./LeftoverProcesses.ts";

const UID = 501;
const THREAD = "thread:delegated-task:abc";
const OLD = MIN_AGE_MS + 60_000;

const proc = (overrides: Partial<ListedProcess>): ListedProcess => ({
  pid: 100,
  ppid: 1,
  uid: UID,
  ageMs: OLD,
  started: "Wed Dec 9 15:32:00 2026",
  command: "/bin/bash /Users/me/.specwithcode/m4/scratch/stress.sh",
  threadId: THREAD,
  keep: false,
  ...overrides,
});

const select = (
  processes: ReadonlyArray<ListedProcess>,
  state: "active" | "recent" | "finished" | "unknown" = "finished",
  ownPids: ReadonlyArray<number> = [],
) =>
  selectLeftovers({
    processes,
    uid: UID,
    ownPids: new Set(ownPids),
    threadState: new Map([[THREAD, state]]),
  });

describe("parsing ps", () => {
  it("reads elapsed times", () => {
    assert.equal(parseElapsed("05:07"), 307_000);
    assert.equal(parseElapsed("17:54:54"), (17 * 3600 + 54 * 60 + 54) * 1000);
    assert.equal(parseElapsed("05-22:42:37"), ((5 * 24 + 22) * 3600 + 42 * 60 + 37) * 1000);
    assert.equal(parseElapsed("soon"), null);
  });

  it("takes the thread id from the environment and keeps it out of the command", () => {
    const rows = parsePs(
      "60232     1   501    17:54:54 Wed Dec  9 15:32:00 2026 /bin/bash stress.sh stress.on\n" +
        "  590     1     0 05-22:42:37 Thu Dec  4 10:45:00 2026 /usr/sbin/coreaudiod\n",
      (pid) =>
        pid === 60232
          ? "/bin/bash stress.sh stress.on TOKEN=secret SPECWEAVE_STUDIO_THREAD_ID=thread:x PERSI_KEEP_PROCESS=1"
          : undefined,
    );
    assert.equal(rows.length, 2);
    assert.deepStrictEqual(rows[0], {
      pid: 60232,
      ppid: 1,
      uid: 501,
      ageMs: (17 * 3600 + 54 * 60 + 54) * 1000,
      started: "Wed Dec 9 15:32:00 2026",
      command: "/bin/bash stress.sh stress.on",
      threadId: "thread:x",
      keep: true,
    });
    assert.equal(rows[1]!.threadId, undefined);
  });

  it("reads environments from ps -E by pid", () => {
    const map = environmentsFromPsE(" 42 node x A=1 SPECWEAVE_STUDIO_THREAD_ID=t\n");
    assert.equal(map.get(42), "node x A=1 SPECWEAVE_STUDIO_THREAD_ID=t");
  });
});

describe("choosing leftovers", () => {
  it("stops an orphan of a finished thread with everything under it", () => {
    const root = proc({ pid: 60232 });
    const loop = proc({ pid: 60245, ppid: 60232, threadId: THREAD });
    const unrelated = proc({ pid: 7, ppid: 2, threadId: undefined });
    const [leftover, ...rest] = select([root, loop, unrelated]);
    assert.equal(rest.length, 0);
    assert.deepStrictEqual(
      leftover!.tree.map((entry) => entry.pid),
      [60232, 60245],
    );
    assert.equal(leftover!.reason, "finished");
  });

  it("stops orphans of a thread that no longer exists", () => {
    assert.equal(select([proc({})], "unknown").length, 1);
  });

  it("keeps processes the rules protect", () => {
    assert.equal(select([proc({})], "active").length, 0);
    assert.equal(select([proc({})], "recent").length, 0);
    assert.equal(select([proc({ threadId: undefined })]).length, 0);
    assert.equal(select([proc({ keep: true })]).length, 0);
    assert.equal(select([proc({ ppid: 4321 })]).length, 0);
    assert.equal(select([proc({ uid: 0 })]).length, 0);
    assert.equal(select([proc({ ageMs: MIN_AGE_MS - 1 })]).length, 0);
    assert.equal(select([proc({ pid: 74758 })], "finished", [74758]).length, 0);
    assert.equal(
      select([proc({ command: "/Applications/Persi.app/Contents/MacOS/Persi" })]).length,
      0,
    );
  });

  it("leaves a kept child out of its parent's tree", () => {
    const [leftover] = select([proc({}), proc({ pid: 101, ppid: 100, keep: true })]);
    assert.deepStrictEqual(
      leftover!.tree.map((entry) => entry.pid),
      [100],
    );
  });
});

describe("thread state", () => {
  const now = Date.UTC(2026, 11, 10, 12);
  const at = (ms: number) => DateTime.makeUnsafe(ms);
  const shell = {
    archivedAt: null,
    deletedAt: null,
    activeRunId: null,
    latestRunCompletedAt: at(now - IDLE_GRACE_MS),
  };

  it("finishes a thread idle past the grace period, archived or deleted", () => {
    assert.equal(threadStateOf(shell, now), "finished");
    assert.equal(threadStateOf({ ...shell, archivedAt: at(now) }, now), "finished");
    assert.equal(threadStateOf({ ...shell, deletedAt: at(now) }, now), "finished");
    assert.equal(threadStateOf(null, now), "unknown");
  });

  it("keeps a running or recently active thread", () => {
    assert.equal(threadStateOf({ ...shell, activeRunId: "run:1" }, now), "active");
    assert.equal(
      threadStateOf({ ...shell, latestRunCompletedAt: at(now - IDLE_GRACE_MS + 1) }, now),
      "recent",
    );
  });
});

describe("sweep", () => {
  it.effect("stops nothing when the process list cannot be read", () =>
    Effect.gen(function* () {
      let stopped = 0;
      const result = yield* sweep({
        list: () => Effect.succeed(null),
        threadState: () => Effect.succeed("finished"),
        stop: () => Effect.sync(() => void stopped++),
        uid: UID,
        ownPids: new Set(),
      });
      assert.equal(result.length, 0);
      assert.equal(stopped, 0);
    }),
  );

  it.effect("asks each orphan's thread once and stops only finished ones", () =>
    Effect.gen(function* () {
      const asked: string[] = [];
      const stopped: number[] = [];
      yield* sweep({
        list: () =>
          Effect.succeed([
            proc({ pid: 1 }),
            proc({ pid: 2 }),
            proc({ pid: 3, threadId: "thread:busy" }),
          ]),
        threadState: (threadId) =>
          Effect.sync(() => {
            asked.push(threadId);
            return threadId === THREAD ? "finished" : "active";
          }),
        stop: (leftover) => Effect.sync(() => void stopped.push(leftover.root.pid)),
        uid: UID,
        ownPids: new Set(),
      });
      assert.deepStrictEqual(asked.toSorted(), ["thread:busy", THREAD]);
      assert.deepStrictEqual(stopped, [1, 2]);
    }),
  );

  it.effect("terms the tree, then kills only members that are still the same process", () =>
    Effect.gen(function* () {
      const sent: string[] = [];
      const root = proc({ pid: 10 });
      const child = proc({ pid: 11, ppid: 10 });
      const reused = proc({ pid: 12, ppid: 10 });
      yield* stopLeftover(
        { root, tree: [root, child, reused], reason: "finished" },
        () => Effect.succeed([child, { ...reused, started: "Thu Dec 10 12:00:00 2026" }]),
        { signal: (pid, name) => void sent.push(`${name}:${pid}`), wait: Effect.void },
      );
      assert.deepStrictEqual(sent, ["SIGTERM:10", "SIGTERM:11", "SIGTERM:12", "SIGKILL:11"]);
    }),
  );
});

const HOST = HostProcessPlatform.defaultValue();

describe("listing this machine's processes", () => {
  it.live.skipIf(HOST !== "darwin" && HOST !== "linux")(
    "reads an orphan's thread id without putting its environment in the command",
    () =>
      Effect.gen(function* () {
        const child = NodeChildProcess.spawn(
          process.execPath,
          ["-e", "setInterval(() => {}, 1000)"],
          {
            detached: true,
            stdio: "ignore",
            env: { ...process.env, SPECWEAVE_STUDIO_THREAD_ID: "thread:leftover-test" },
          },
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => child.kill("SIGKILL")));
        yield* Effect.promise(() => once(child, "spawn"));
        const listed = (yield* listProcesses(HOST))?.find((entry) => entry.pid === child.pid);
        assert.equal(listed?.threadId, "thread:leftover-test");
        assert.notInclude(listed!.command, "SPECWEAVE_STUDIO_THREAD_ID");
      }).pipe(Effect.scoped),
  );
});
