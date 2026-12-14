// @effect-diagnostics nodeBuiltinImport:off - A temporary SpecWeave folder for the unplanned cases.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import {
  EventId,
  type ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ThreadIncrementProgress,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import { vi } from "vite-plus/test";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  projectBoardLeaseKey,
  withWorkspaceLease,
  withWorkspaceLeases,
} from "../workspace/workspaceLease.ts";
import { canonicalRootPath } from "./ProjectBoard.ts";
import { SpecweaveSetup } from "./SpecweaveSetup.ts";
import type { ThreadIncrementSource } from "./ThreadIncrementProgress.ts";
import * as ThreadIncrementProgressService from "./ThreadIncrementProgressService.ts";

const progressReads = vi.hoisted(() => [] as Array<ReadonlyArray<ThreadIncrementSource>>);
// When set, folder reads wait on it, standing in for a slow pass.
const readGate = vi.hoisted(() => ({ wait: undefined as Promise<void> | undefined }));
// Threads the folder read finds no increment for, and threads that declared a small fix.
const unbound = vi.hoisted(() => new Set<string>());
const smallFixed = vi.hoisted(() => new Set<string>());

vi.mock("./ThreadIncrementProgress.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ThreadIncrementProgress.ts")>()),
  readThreadIncrementProgress: async (
    _workspaceRoot: string,
    sources: ReadonlyArray<ThreadIncrementSource>,
  ) => {
    progressReads.push(sources);
    await readGate.wait;
    return sources
      .filter((source) => source.link?.incrementId !== null && !unbound.has(source.threadId))
      .map((source) => ({ threadId: source.threadId }) as ThreadIncrementProgress);
  },
  threadDeclaredSmallFix: async (threadId: string) => smallFixed.has(threadId),
}));

const layerTest = Layer.mergeAll(
  ProjectionStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
  SqlitePersistence.layerMemory,
);
const PROJECT = ProjectId.make("project:plan");
const OTHER_PROJECT = ProjectId.make("project:other");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;

const addThread = Effect.fn("addThread")(function* (
  id: string,
  options: {
    readonly projectId?: ProjectId;
    readonly deleted?: boolean;
    readonly providerChild?: boolean;
    readonly parent?: string;
    readonly worktreePath?: string | null;
  } = {},
) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const now = yield* DateTime.now;
  const threadId = ThreadId.make(id);
  const payload = {
    createdBy: options.providerChild ? ("agent" as const) : ("user" as const),
    creationSource: options.providerChild ? ("provider" as const) : ("web" as const),
    id: threadId,
    projectId: options.projectId ?? PROJECT,
    title: `Thread ${id}`,
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    runtimeMode: "full-access" as const,
    interactionMode: "default" as const,
    branch: `inc/${id}`,
    worktreePath: options.worktreePath !== undefined ? options.worktreePath : `/work/${id}`,
    activeProviderThreadId: null,
    lineage: options.providerChild
      ? {
          parentThreadId: ThreadId.make(options.parent ?? "thread:parent"),
          relationshipToParent: "subagent" as const,
          rootThreadId: ThreadId.make(options.parent ?? "thread:parent"),
        }
      : { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
  yield* store.apply({
    id: EventId.make(`event:${id}:created`),
    type: "thread.created",
    threadId,
    occurredAt: now,
    payload,
  });
  if (options.deleted) {
    yield* store.apply({
      id: EventId.make(`event:${id}:deleted`),
      type: "thread.deleted",
      threadId,
      occurredAt: now,
      payload: { ...payload, deletedAt: now },
    });
  }
  return threadId;
});

/** One run of the thread, with a file change unless `changed` is false. */
const addRun = Effect.fn("addRun")(function* (
  threadId: ThreadId,
  options: { readonly ordinal?: number; readonly status?: string; readonly changed?: boolean } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const ordinal = options.ordinal ?? 1;
  const runId = `${threadId}:run:${ordinal}`;
  yield* sql`INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, status, requested_at, payload_json) VALUES (${runId}, ${threadId}, ${ordinal}, 'codex', ${options.status ?? "completed"}, '2026-10-22T10:00:00Z', '{}')`;
  if (options.changed === false) return;
  yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES (${`${runId}:edit`}, ${threadId}, ${runId}, ${ordinal}, 'file_change', 'completed', '2026-10-22T10:00:00Z', '{}')`;
});

/** A project folder SpecWeave plans in: set up by `specweave init`, with `.specweave/increments`. */
const specweaveRoot = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "plan-unplanned-"));
  NodeFS.mkdirSync(NodePath.join(root, ".specweave", "increments"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, ".specweave", "config.json"), "{}");
  return root;
};

/** The service over the real projection store, counting its thread reads. */
const makeService = Effect.fn("makeService")(function* (workspaceRoot = "/work/root") {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const calls = { shell: 0, summaries: 0 };
  const counted: ProjectionStore.ProjectionStoreV2Shape = {
    ...store,
    getThreadShell: (threadId) => {
      calls.shell += 1;
      return store.getThreadShell(threadId);
    },
    getThreadSummaries: (projectId, threadIds) => {
      calls.summaries += 1;
      return store.getThreadSummaries!(projectId, threadIds);
    },
  };
  const service = yield* ThreadIncrementProgressService.make.pipe(
    Effect.provideService(ProjectionStore.ProjectionStoreV2, counted),
    Effect.provideService(
      ProjectStore.ProjectStoreV2,
      ProjectStore.ProjectStoreV2.of({
        get: () => Effect.succeedSome({ workspaceRoot }),
      } as never),
    ),
  );
  return { service, calls };
});

it.layer(layerTest)("ThreadIncrementProgressService", (it) => {
  it.effect("reads every thread in one projection read and skips deleted and foreign ones", () =>
    Effect.gen(function* () {
      progressReads.length = 0;
      const ids = yield* Effect.forEach(
        Array.from({ length: 20 }, (_, index) => index),
        (index) => addThread(`thread:batch:${String(index).padStart(2, "0")}`),
      );
      const deleted = yield* addThread("thread:batch:deleted", { deleted: true });
      const foreign = yield* addThread("thread:batch:foreign", { projectId: OTHER_PROJECT });
      const { service, calls } = yield* makeService();

      const snapshot = yield* service.read({
        projectId: PROJECT,
        threadIds: [...ids, deleted, foreign, ThreadId.make("thread:batch:unknown")],
      });

      assert.deepStrictEqual(calls, { shell: 0, summaries: 1 });
      assert.deepStrictEqual(
        snapshot.threads.map((thread) => thread.threadId),
        ids.map(String),
      );
      const { evidence, ...first } = progressReads[0]![0]!;
      assert.deepStrictEqual(first, {
        threadId: ThreadId.make("thread:batch:00"),
        title: "Thread thread:batch:00",
        branch: "inc/thread:batch:00",
        worktreePath: "/work/thread:batch:00",
      });
      assert.strictEqual(typeof evidence?.workedIn, "function");
    }),
  );

  it.effect("identical reads within five seconds share one folder read", () =>
    Effect.gen(function* () {
      progressReads.length = 0;
      const first = yield* addThread("thread:shared:a");
      const second = yield* addThread("thread:shared:b");
      const { service } = yield* makeService();
      const input = { projectId: PROJECT, threadIds: [second, first] };

      yield* Effect.all([service.read(input), service.read(input), service.read(input)], {
        concurrency: "unbounded",
      });
      yield* service.read({ projectId: PROJECT, threadIds: [first, second] });
      assert.strictEqual(progressReads.length, 1);

      // A hand-made link changes what the read depends on, so it reads again.
      yield* service.link({ projectId: PROJECT, threadId: first, link: { type: "none" } });
      yield* service.read(input);
      assert.strictEqual(progressReads.length, 2);

      yield* TestClock.adjust("5 seconds");
      yield* service.read(input);
      assert.strictEqual(progressReads.length, 3);
    }),
  );

  it.effect("a read still running after five seconds stays shared", () =>
    Effect.gen(function* () {
      progressReads.length = 0;
      let release = () => {};
      readGate.wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      const thread = yield* addThread("thread:slow");
      const { service } = yield* makeService();
      const input = { projectId: PROJECT, threadIds: [thread] };

      const first = yield* Effect.forkChild(service.read(input));
      while (progressReads.length === 0) yield* Effect.yieldNow;
      yield* TestClock.adjust("6 seconds");
      const second = yield* Effect.forkChild(service.read(input));
      yield* Effect.yieldNow;
      assert.strictEqual(progressReads.length, 1);

      release();
      readGate.wait = undefined;
      yield* Fiber.join(first);
      yield* Fiber.join(second);
      yield* TestClock.adjust("4 seconds");
      yield* service.read(input);
      assert.strictEqual(progressReads.length, 1);

      yield* TestClock.adjust("1 second");
      yield* service.read(input);
      assert.strictEqual(progressReads.length, 2);
    }),
  );

  it.effect("lists threads that changed code with no increment, small fix or none link", () =>
    Effect.gen(function* () {
      const root = specweaveRoot();
      try {
        const bound = yield* addThread("thread:unplanned:bound");
        const none = yield* addThread("thread:unplanned:none");
        const smallFix = yield* addThread("thread:unplanned:small-fix");
        const child = yield* addThread("thread:unplanned:child", { providerChild: true });
        const unplanned = yield* addThread("thread:unplanned:edited");
        const readOnly = yield* addThread("thread:unplanned:read-only");
        const idle = yield* addThread("thread:unplanned:idle");
        for (const thread of [bound, none, smallFix, child, unplanned]) yield* addRun(thread);
        yield* addRun(readOnly, { changed: false });
        for (const thread of [none, smallFix, child, unplanned, readOnly, idle]) {
          unbound.add(thread);
        }
        smallFixed.add(smallFix);
        const { service } = yield* makeService(root);
        yield* service.link({ projectId: PROJECT, threadId: none, link: { type: "none" } });

        const snapshot = yield* service.read({
          projectId: PROJECT,
          threadIds: [bound, none, smallFix, child, unplanned, readOnly, idle],
        });

        assert.strictEqual(snapshot.specweave, true);
        assert.deepStrictEqual(
          snapshot.threads.map((thread) => thread.threadId),
          [bound],
        );
        assert.deepStrictEqual(snapshot.unplanned, [unplanned]);
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }),
  );

  it.effect("keeps a settled no until the thread's next run, and never while one runs", () =>
    Effect.gen(function* () {
      const root = specweaveRoot();
      try {
        const settled = yield* addThread("thread:unplanned:later");
        const running = yield* addThread("thread:unplanned:running");
        yield* addRun(settled, { changed: false });
        yield* addRun(running, { status: "running", changed: false });
        unbound.add(settled);
        unbound.add(running);
        const { service } = yield* makeService(root);
        const input = { projectId: PROJECT, threadIds: [settled, running] };
        assert.deepStrictEqual((yield* service.read(input)).unplanned, []);

        // The running turn edits a file: read again at once.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES ('running:edit', ${running}, ${`${running}:run:1`}, 2, 'file_change', 'completed', '2026-10-22T10:00:00Z', '{}')`;
        assert.deepStrictEqual((yield* service.read(input)).unplanned, [running]);

        // The settled thread's next run edits a file: its new last run reads again.
        yield* addRun(settled, { ordinal: 2 });
        yield* TestClock.adjust("5 seconds");
        assert.deepStrictEqual(
          (yield* service.read(input)).unplanned,
          [settled, running].toSorted(),
        );
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }),
  );

  it.effect("counts a provider-native subagent's edits for its parent", () =>
    Effect.gen(function* () {
      const root = specweaveRoot();
      try {
        const parent = yield* addThread("thread:unplanned:delegating");
        const child = yield* addThread("thread:unplanned:delegate", {
          providerChild: true,
          parent,
        });
        yield* addRun(parent, { changed: false });
        // Native subagent edits are runless items under the child's own thread id.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES ('delegate:edit', ${child}, NULL, 1, 'file_change', 'completed', '2026-10-22T10:00:00Z', '{}')`;
        unbound.add(parent);
        unbound.add(child);
        const { service } = yield* makeService(root);

        const snapshot = yield* service.read({ projectId: PROJECT, threadIds: [parent, child] });

        assert.deepStrictEqual(snapshot.unplanned, [parent]);
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }),
  );

  it.effect("drops a native subagent's edits once the run that spawned it is rolled back", () =>
    Effect.gen(function* () {
      const root = specweaveRoot();
      try {
        const parent = yield* addThread("thread:unplanned:undone-parent");
        const child = yield* addThread("thread:unplanned:undone-child", {
          providerChild: true,
          parent,
        });
        yield* addRun(parent, { changed: false });
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES ('undone:edit', ${child}, NULL, 1, 'file_change', 'completed', '2026-10-22T10:00:00Z', '{"fileName":"/work/app/src/index.ts"}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json) VALUES ('node:undone', ${parent}, ${`${parent}:run:1`}, 'node:undone-parent', 'codex', ${child}, 'provider_native', 'completed', '2026-10-22T10:00:00Z', '{}')`;
        unbound.add(parent);
        unbound.add(child);
        const { service } = yield* makeService(root);
        const input = { projectId: PROJECT, threadIds: [parent, child] };
        assert.deepStrictEqual((yield* service.read(input)).unplanned, [parent]);

        yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'rolled_back' WHERE thread_id = ${parent}`;
        const snapshot = yield* service.read(input);
        assert.deepStrictEqual(snapshot.unplanned, []);
        assert.strictEqual(snapshot.documentation, undefined);
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }),
  );

  it.effect("lists report and spec-only work as documentation, not code", () =>
    Effect.gen(function* () {
      const root = specweaveRoot();
      try {
        const reports = yield* addThread("thread:unplanned:reports");
        const mixed = yield* addThread("thread:unplanned:mixed");
        const delegating = yield* addThread("thread:unplanned:spec-parent");
        const child = yield* addThread("thread:unplanned:spec-child", {
          providerChild: true,
          parent: delegating,
        });
        const sql = yield* SqlClient.SqlClient;
        const edit = (id: string, threadId: ThreadId, runId: string | null, payload: object) =>
          sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES (${id}, ${threadId}, ${runId}, 1, 'file_change', 'completed', '2026-10-22T10:00:00Z', ${JSON.stringify(payload)})`;
        for (const thread of [reports, mixed, delegating])
          yield* addRun(thread, { changed: false });
        yield* edit("reports:spec", reports, `${reports}:run:1`, {
          fileName: "/work/umb/.specweave/increments/1001-x/spec.md",
        });
        yield* edit("reports:page", reports, `${reports}:run:1`, {
          fileName: "/home/me/evidence/run-1/report.html",
          changes: [
            { operation: "add", path: "/home/me/evidence/run-1/report.html" },
            { operation: "add", path: "/home/me/evidence/run-1/dark.png" },
          ],
        });
        yield* edit("mixed:notes", mixed, `${mixed}:run:1`, { fileName: "/work/app/NOTES.md" });
        yield* edit("mixed:code", mixed, `${mixed}:run:1`, {
          fileName: "/work/app/reports/summary.md",
          changes: [
            { operation: "update", path: "/work/app/reports/summary.md" },
            { operation: "update", path: "/work/app/src/reports/view.ts" },
          ],
        });
        yield* edit("child:ledger", child, null, {
          fileName: "C:\\work\\umb\\.specweave\\increments\\1001-x\\ledger.jsonl",
        });
        for (const thread of [reports, mixed, delegating, child]) unbound.add(thread);
        const { service } = yield* makeService(root);

        const snapshot = yield* service.read({
          projectId: PROJECT,
          threadIds: [reports, mixed, delegating, child],
        });

        assert.deepStrictEqual(snapshot.unplanned, [mixed]);
        assert.deepStrictEqual(snapshot.documentation, [delegating, reports].toSorted());
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }),
  );

  it.effect("a running thread's code edit after a document edit is not hidden", () =>
    Effect.gen(function* () {
      const root = specweaveRoot();
      try {
        const thread = yield* addThread("thread:unplanned:doc-then-code");
        yield* addRun(thread, { status: "running", changed: false });
        unbound.add(thread);
        const sql = yield* SqlClient.SqlClient;
        const edit = (id: string, ordinal: number, fileName: string) =>
          sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES (${id}, ${thread}, ${`${thread}:run:1`}, ${ordinal}, 'file_change', 'completed', '2026-10-22T10:00:00Z', ${JSON.stringify({ fileName })})`;
        const { service } = yield* makeService(root);
        const input = { projectId: PROJECT, threadIds: [thread] };
        yield* edit("doc-then-code:readme", 1, "/work/app/README.md");
        const first = yield* service.read(input);
        assert.deepStrictEqual(first.unplanned, []);
        assert.deepStrictEqual(first.documentation, [thread]);

        yield* edit("doc-then-code:src", 2, "/work/app/src/index.ts");
        yield* TestClock.adjust("10 seconds");
        const second = yield* service.read(input);
        assert.deepStrictEqual(second.unplanned, [thread]);
        assert.strictEqual(second.documentation, undefined);
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }),
  );

  it.effect("finds a code change past the first page of document edits", () =>
    Effect.gen(function* () {
      const root = specweaveRoot();
      try {
        // Its worktree is /work/reports: a checkout under a folder named
        // "reports" is judged by paths inside it, so its data file is code.
        const thread = yield* addThread("reports");
        yield* addRun(thread, { changed: false });
        unbound.add(thread);
        const sparse = yield* addThread("rare-edit");
        yield* addRun(sparse);
        unbound.add(sparse);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES ('reports:data', ${thread}, ${`${thread}:run:1`}, 1, 'file_change', 'completed', '2026-10-22T10:00:00Z', ${JSON.stringify({ fileName: "/work/reports/data.json" })})`;
        // Both query plans must find the oldest code change past pages of
        // documentation with the same ordinal. Bury the longer history in
        // unrelated tool output, beyond the two-page threshold.
        for (const [id, count] of [
          [thread, 59],
          [sparse, 29],
        ] as const) {
          yield* sql`WITH RECURSIVE docs(n) AS (
            VALUES(1) UNION ALL SELECT n + 1 FROM docs WHERE n < ${count}
          )
          INSERT INTO orchestration_v2_projection_turn_items
            (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
          SELECT ${id} || ':z:' || n, ${id}, ${`${id}:run:1`}, 1, 'file_change', 'completed',
            '2026-10-22T10:00:00Z', '{"fileName":"docs/guide.md"}' FROM docs`;
        }
        yield* sql`WITH RECURSIVE tools(n) AS (
          VALUES(1) UNION ALL SELECT n + 1 FROM tools WHERE n < 5000
        )
        INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
        SELECT 'reports:tool:' || n, ${thread}, NULL, n + 1, 'command_execution', 'completed',
          '2026-10-22T10:00:00Z', '{}' FROM tools`;
        const { service } = yield* makeService(root);
        const statements: string[] = [];
        const tracer = Tracer.make({
          span(options) {
            const span = new Tracer.NativeSpan(options);
            const end = span.end.bind(span);
            span.end = (time, exit) => {
              end(time, exit);
              const text = span.attributes.get("db.query.text");
              if (
                typeof text === "string" &&
                (text.includes('item.turn_item_id AS "itemId"') ||
                  text.includes("GROUP BY item.thread_id"))
              )
                statements.push(text);
            };
            return span;
          },
        });
        const snapshot = yield* service
          .read({ projectId: PROJECT, threadIds: [thread, sparse] })
          .pipe(Effect.withTracer(tracer));
        assert.deepStrictEqual(snapshot.unplanned, [sparse, thread]);
        // A long history must not rebuild the full set of edits for every page.
        assert.lengthOf(
          statements.filter((text) => text.includes("item.rowid IN")),
          1,
        );
        assert.equal(new Set(statements).size, 4);
        for (const statistics of [false, true]) {
          if (statistics) {
            yield* sql`ANALYZE orchestration_v2_projection_turn_items`;
            yield* sql`ANALYZE orchestration_v2_projection_runs`;
          }
          for (const statement of new Set(statements)) {
            const count = statement.includes("GROUP BY");
            const filtered = statement.includes("item.rowid IN");
            const ordered = statement.includes("thread_ordinal_idx");
            const plan = yield* sql.unsafe<{ readonly detail: string }>(
              `EXPLAIN QUERY PLAN ${statement}`,
              count
                ? [thread, sparse]
                : [thread, ...(filtered ? [thread] : []), 1, "reports:z:9", 25],
            );
            const details = plan.map((row) => row.detail).join("\n");
            if (ordered) assert.include(details, "(thread_id=? AND (ordinal,turn_item_id)<(?,?))");
            if (!ordered || filtered)
              assert.include(details, "(thread_id=? AND type=? AND status=?)");
            if (count || filtered)
              assert.include(details, "COVERING INDEX project_context_compaction_lookup");
            if (count) assert.notInclude(details, "TEMP B-TREE");
          }
        }
        // Leave the documents in place but undo the code edit on the last page.
        yield* addRun(thread, { ordinal: 2, status: "rolled_back", changed: false });
        yield* sql`UPDATE orchestration_v2_projection_turn_items SET run_id = ${`${thread}:run:2`} WHERE turn_item_id = 'reports:data'`;
        const fresh = yield* makeService(root);
        const remaining = yield* fresh.service.read({ projectId: PROJECT, threadIds: [thread] });
        assert.deepStrictEqual(remaining.unplanned, []);
        assert.deepStrictEqual(remaining.documentation, [thread]);
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }),
  );

  it("classifies changed paths as documentation or code", () => {
    for (const path of [
      "/u/umb/.specweave/increments/1001-x/spec.md",
      ".specweave/config.json",
      "docs/guide.MD",
      "/u/app/reports/run/notes.txt",
      "/u/app/reports/run/screenshot.png",
      "C:\\u\\evidence\\capture.webm",
      "/u/app/reports/run/frame.b64",
    ]) {
      assert.strictEqual(ThreadIncrementProgressService.isDocumentationPath(path), true, path);
    }
    for (const path of [
      "/u/app/src/reports/view.ts",
      "/u/app/evidence/run.sh",
      "/u/app/package.json",
      "File change",
      "/u/app/report.html",
      "README.txt",
      "requirements.txt",
      "CMakeLists.txt",
    ]) {
      assert.strictEqual(ThreadIncrementProgressService.isDocumentationPath(path), false, path);
    }
    assert.strictEqual(ThreadIncrementProgressService.fileChangeKind(null, "[]"), "code");
    assert.strictEqual(ThreadIncrementProgressService.fileChangeKind("a.md", "not json"), "code");
    assert.strictEqual(
      ThreadIncrementProgressService.fileChangeKind("a.md", '[["b.md","src/old.ts"]]'),
      "code",
    );
    assert.strictEqual(
      ThreadIncrementProgressService.fileChangeKind("a.md", '[["b.md",null]]'),
      "documentation",
    );
    // Judged inside the checkout: its own location does not make it a report folder.
    assert.strictEqual(
      ThreadIncrementProgressService.fileChangeKind("/w/reports/app/out.json", "[]", [
        "/w/reports/app",
      ]),
      "code",
    );
    assert.strictEqual(
      ThreadIncrementProgressService.fileChangeKind("/w/reports/app/reports/out.json", "[]", [
        "/w/reports/app",
      ]),
      "documentation",
    );
  });

  it.effect("stops flagging a thread once its edits are rolled back", () =>
    Effect.gen(function* () {
      const root = specweaveRoot();
      try {
        const thread = yield* addThread("thread:unplanned:rolled-back");
        yield* addRun(thread);
        unbound.add(thread);
        const { service } = yield* makeService(root);
        const input = { projectId: PROJECT, threadIds: [thread] };
        assert.deepStrictEqual((yield* service.read(input)).unplanned, [thread]);

        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'rolled_back' WHERE thread_id = ${thread}`;
        assert.deepStrictEqual((yield* service.read(input)).unplanned, []);
      } finally {
        NodeFS.rmSync(root, { recursive: true, force: true });
      }
    }),
  );

  it.effect("says nothing about unplanned work outside a SpecWeave project", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:unplanned:plain");
      yield* addRun(thread);
      unbound.add(thread);
      const { service } = yield* makeService();

      const snapshot = yield* service.read({ projectId: PROJECT, threadIds: [thread] });

      assert.strictEqual(snapshot.specweave, false);
      assert.strictEqual(snapshot.unplanned, undefined);
    }),
  );

  /** A file_change item of the thread naming `path`, at `ordinal`. */
  const addChange = Effect.fn("addChange")(function* (
    threadId: ThreadId,
    ordinal: number,
    path: string,
    status = "completed",
    at = "2026-11-11T19:00:00Z",
  ) {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES (${`${threadId}:change:${ordinal}`}, ${threadId}, NULL, ${ordinal}, 'file_change', ${status}, ${at}, ${JSON.stringify({ fileName: path })})`;
  });
  const evidenceOf = (
    service: ThreadIncrementProgressService.ThreadIncrementProgressService["Service"],
  ) =>
    Effect.fn("evidenceOf")(function* (threadId: ThreadId) {
      progressReads.length = 0;
      yield* TestClock.adjust("6 seconds");
      yield* service.read({ projectId: PROJECT, threadIds: [threadId] });
      return progressReads[0]![0]!.evidence!;
    });

  it.effect("tells the reader which folders a thread itself changed files in", () =>
    Effect.gen(function* () {
      const worker = yield* addThread("thread:evidence:worker");
      const other = yield* addThread("thread:evidence:other");
      const parent = yield* addThread("thread:evidence:parent");
      const child = yield* addThread("thread:evidence:child", {
        providerChild: true,
        parent: "thread:evidence:parent",
      });
      yield* addChange(worker, 1, "/home/anton/live/spec-os/server/src/app.ts");
      yield* addChange(other, 1, "/home/anton/live/spec-os-two/a.ts");
      yield* addChange(child, 1, "/srv/elsewhere/client/src/dock.tsx");
      const sql = yield* SqlClient.SqlClient;
      // Codex and ACP name their paths in `changes`, a move's old path included.
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES ('thread:evidence:other:moved', ${other}, NULL, 2, 'file_change', 'completed', '2026-11-11T19:00:00Z', ${JSON.stringify({ fileName: "b.ts", changes: [{ operation: "move", path: "/tmp/out/b.ts", oldPath: "/opt/moved/b.ts" }] })})`;
      const { service } = yield* makeService();
      const evidence = evidenceOf(service);

      const worked = yield* evidence(worker);
      assert.isTrue(yield* Effect.promise(() => worked.workedIn(["/home/anton/live/spec-os"])));
      assert.isTrue(yield* Effect.promise(() => worked.workedIn(["/nope", "/home/anton/live"])));
      // A folder whose name only starts the same is another folder.
      assert.isFalse(yield* Effect.promise(() => worked.workedIn(["/home/anton/live/spec"])));

      // Another thread's work proves nothing for this one, whatever a claim file says.
      const others = yield* evidence(other);
      assert.isFalse(yield* Effect.promise(() => others.workedIn(["/home/anton/live/spec-os"])));
      assert.isTrue(yield* Effect.promise(() => others.workedIn(["/opt/moved"])));

      // A provider-native subagent's edits belong to the thread that spawned it.
      const parents = yield* evidence(parent);
      assert.isTrue(yield* Effect.promise(() => parents.workedIn(["/srv/elsewhere"])));
    }),
  );

  it.effect("lists the specs a thread wrote newest first, reading only what is new", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:evidence:specs");
      const specOf = (id: string) => `/home/anton/live/spec-os/.specweave/increments/${id}/spec.md`;
      yield* addChange(thread, 1, specOf("0001-first"));
      yield* addChange(thread, 2, "/home/anton/live/spec-os/.specweave/config.json");
      yield* addChange(thread, 3, "/home/anton/live/spec-os/docs/spec.md");
      yield* addChange(thread, 4, specOf("0002-second"));
      const { service } = yield* makeService();
      const evidence = evidenceOf(service);
      const read = (source: { readonly writtenSpecs: () => Promise<ReadonlyArray<string>> }) =>
        Effect.promise(() => source.writtenSpecs());

      assert.deepStrictEqual(yield* read(yield* evidence(thread)), [
        specOf("0002-second"),
        specOf("0001-first"),
      ]);

      // What was read stays read: a later poll takes only newer items.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET payload_json = '{"fileName":"/rewritten"}' WHERE thread_id = ${thread} AND ordinal <= 4`;
      yield* addChange(thread, 5, specOf("0001-first"));
      // Still being written: seen now, and read again once it settles.
      yield* addChange(thread, 6, "", "running");
      yield* addChange(thread, 7, specOf("0003-third"));
      assert.deepStrictEqual(yield* read(yield* evidence(thread)), [
        specOf("0003-third"),
        specOf("0001-first"),
        specOf("0002-second"),
      ]);
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET status = 'completed', payload_json = ${JSON.stringify({ fileName: specOf("0004-fourth") })} WHERE thread_id = ${thread} AND ordinal = 6`;
      assert.deepStrictEqual(yield* read(yield* evidence(thread)), [
        specOf("0003-third"),
        specOf("0004-fourth"),
        specOf("0001-first"),
        specOf("0002-second"),
      ]);
    }),
  );

  it.effect("starts a long thread's evidence at its newest thousand file changes", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:evidence:long");
      const sql = yield* SqlClient.SqlClient;
      yield* addChange(thread, 1, "/old/.specweave/increments/0001-old/spec.md");
      yield* sql`
        WITH RECURSIVE n(i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM n WHERE i < 1001)
        INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
        SELECT ${thread} || ':bulk:' || i, ${thread}, NULL, i, 'file_change', 'completed', '2026-11-11T19:00:00Z', '{"fileName":"/work/src/a.ts"}' FROM n
      `;
      yield* addChange(thread, 1002, "/new/.specweave/increments/0002-new/spec.md");
      const { service } = yield* makeService();
      const evidence = yield* evidenceOf(service)(thread);
      assert.deepStrictEqual(yield* Effect.promise(() => evidence.writtenSpecs()), [
        "/new/.specweave/increments/0002-new/spec.md",
      ]);
      assert.isFalse(yield* Effect.promise(() => evidence.workedIn(["/old"])));
      assert.isTrue(yield* Effect.promise(() => evidence.workedIn(["/work"])));
    }),
  );

  it.effect("counts only edits that completed, and waits for the ones still running", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:evidence:status");
      const spec = "/srv/never/.specweave/increments/0001-never/spec.md";
      yield* addChange(thread, 1, "/srv/never/a.ts", "failed");
      yield* addChange(thread, 2, spec, "cancelled");
      yield* addChange(thread, 3, "/srv/never/b.ts", "interrupted");
      // Stuck for good, like an edit whose provider process died.
      yield* addChange(thread, 4, "/srv/stuck/a.ts", "running");
      yield* addChange(thread, 5, "/srv/waiting/a.ts", "pending");
      const { service } = yield* makeService();
      const evidence = evidenceOf(service);
      const inside = (root: string) =>
        Effect.gen(function* () {
          const source = yield* evidence(thread);
          return yield* Effect.promise(() => source.workedIn([root]));
        });

      // An edit that failed, was cancelled or was cut off was never applied.
      assert.isFalse(yield* inside("/srv/never"));
      assert.isFalse(yield* inside("/srv/stuck"));
      assert.isFalse(yield* inside("/srv/waiting"));
      const first = yield* evidence(thread);
      assert.deepStrictEqual(yield* Effect.promise(() => first.writtenSpecs()), []);

      // The stuck one never hides what comes after it, and the waiting one counts once it lands.
      const sql = yield* SqlClient.SqlClient;
      yield* addChange(thread, 6, "/srv/later/a.ts");
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET status = 'completed' WHERE thread_id = ${thread} AND ordinal = 5`;
      assert.isTrue(yield* inside("/srv/later"));
      assert.isTrue(yield* inside("/srv/waiting"));
      assert.isFalse(yield* inside("/srv/stuck"));
      // An edit that settles as failed stops being waited for.
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET status = 'failed' WHERE thread_id = ${thread} AND ordinal = 4`;
      assert.isFalse(yield* inside("/srv/stuck"));
    }),
  );

  it.effect("keeps a rolled-back run's edits as proof of where the thread worked", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:evidence:rolled-back");
      yield* addRun(thread, { status: "rolled_back", changed: false });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES ('thread:evidence:rolled-back:edit', ${thread}, ${`${thread}:run:1`}, 1, 'file_change', 'completed', '2026-11-11T19:00:00Z', ${JSON.stringify({ fileName: "/srv/undone/.specweave/increments/0001-undone/spec.md" })})`;
      const { service } = yield* makeService();
      const evidence = yield* evidenceOf(service)(thread);
      // The thread did write there; whether the folder is still there is the reader's check.
      assert.isTrue(yield* Effect.promise(() => evidence.workedIn(["/srv/undone"])));
      assert.deepStrictEqual(yield* Effect.promise(() => evidence.writtenSpecs()), [
        "/srv/undone/.specweave/increments/0001-undone/spec.md",
      ]);
    }),
  );

  it.effect("orders a subagent's specs with its parent's by when each was written", () =>
    Effect.gen(function* () {
      const parent = yield* addThread("thread:evidence:order:parent");
      const child = yield* addThread("thread:evidence:order:child", {
        providerChild: true,
        parent: "thread:evidence:order:parent",
      });
      const specOf = (id: string) => `/srv/plan/.specweave/increments/${id}/spec.md`;
      yield* addChange(
        parent,
        40,
        specOf("0001-parent-early"),
        "completed",
        "2026-11-11T10:00:00Z",
      );
      yield* addChange(child, 1, specOf("0002-child-later"), "completed", "2026-11-11T12:00:00Z");
      yield* addChange(parent, 41, specOf("0003-parent-last"), "completed", "2026-11-11T13:00:00Z");
      const { service } = yield* makeService();
      const evidence = yield* evidenceOf(service)(parent);
      assert.deepStrictEqual(yield* Effect.promise(() => evidence.writtenSpecs()), [
        specOf("0003-parent-last"),
        specOf("0002-child-later"),
        specOf("0001-parent-early"),
      ]);
    }),
  );

  it.effect("counts a subagent started after the first read, within a minute or so", () =>
    Effect.gen(function* () {
      const parent = yield* addThread("thread:evidence:late:parent");
      yield* addChange(parent, 1, "/srv/parent/a.ts");
      const { service } = yield* makeService();
      const evidence = evidenceOf(service);
      const inside = (root: string) =>
        Effect.gen(function* () {
          const source = yield* evidence(parent);
          return yield* Effect.promise(() => source.workedIn([root]));
        });
      assert.isFalse(yield* inside("/srv/child"));

      const child = yield* addThread("thread:evidence:late:child", {
        providerChild: true,
        parent: "thread:evidence:late:parent",
      });
      yield* addChange(child, 1, "/srv/child/a.ts");
      // The project's subagents are listed again after a minute.
      yield* TestClock.adjust("61 seconds");
      assert.isTrue(yield* inside("/srv/child"));
      // Another project's thread is never this one's subagent.
      const foreign = yield* addThread("thread:evidence:late:foreign", {
        projectId: OTHER_PROJECT,
        providerChild: true,
        parent: "thread:evidence:late:parent",
      });
      yield* addChange(foreign, 1, "/srv/foreign/a.ts");
      yield* TestClock.adjust("61 seconds");
      assert.isFalse(yield* inside("/srv/foreign"));
    }),
  );

  it.effect("reads a thread afresh once its history was purged and its ordinals start over", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:evidence:purged");
      const specOf = (id: string) => `/srv/purged/.specweave/increments/${id}/spec.md`;
      yield* addChange(thread, 40, specOf("0001-before"));
      const { service } = yield* makeService();
      const evidence = evidenceOf(service);
      const specs = Effect.gen(function* () {
        const source = yield* evidence(thread);
        return yield* Effect.promise(() => source.writtenSpecs());
      });
      assert.deepStrictEqual(yield* specs, [specOf("0001-before")]);

      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM orchestration_v2_projection_turn_items WHERE thread_id = ${thread}`;
      assert.deepStrictEqual(yield* specs, []);
      yield* addChange(thread, 1, specOf("0002-after"));
      assert.deepStrictEqual(yield* specs, [specOf("0002-after")]);
    }),
  );

  it("compares paths as text, and proves nothing from a relative one or one with dots up", () => {
    const inside = ThreadIncrementProgressService.isInsideAny;
    assert.isTrue(inside("/home/a/live/spec-os/src/app.ts", ["/home/a/live/spec-os"]));
    assert.isTrue(inside("/home/a/live/spec-os/src/app.ts", ["/home/a/live/spec-os/"]));
    // `..` may cross a link, so where it lands cannot be told from the text: it proves nothing.
    assert.isFalse(inside("/home/a/live/spec-os/../other/app.ts", ["/home/a/live/spec-os"]));
    assert.isFalse(inside("/home/a/live/spec-os/../other/app.ts", ["/home/a/live/other"]));
    assert.isFalse(inside("/proj/link/../victim/f.ts", ["/proj/victim"]));
    assert.isFalse(inside("/home/a/live/spec-os/app.ts", ["/home/a/live/x/../spec-os"]));
    // On POSIX a backslash is part of a file name, never a separator.
    assert.isFalse(inside("/elsewhere/a\\..\\..\\root/x.ts", ["/root"]));
    assert.isFalse(inside("/elsewhere\\root/x.ts", ["/elsewhere/root"]));
    assert.isTrue(inside("/home/a/live/./spec-os//src/app.ts", ["/home/a/live/spec-os"]));
    assert.isFalse(inside("/home/a/live/spec-os-two/app.ts", ["/home/a/live/spec-os"]));
    assert.isFalse(inside("/home/a/live/spec-os", ["/home/a/live/spec-os"]));
    // Windows spellings: either separator, any drive-letter case.
    assert.isTrue(inside("C:\\work\\spec-os\\src\\app.ts", ["c:/work/spec-os"]));
    assert.isFalse(inside("C:\\work\\spec-os\\..\\x.ts", ["C:\\work\\spec-os"]));
    assert.isFalse(inside("D:/work/spec-os/app.ts", ["C:/work/spec-os"]));
    // Nothing here knows which folder a relative path was meant from.
    assert.isFalse(inside("src/app.ts", ["/home/a/live/spec-os"]));
    assert.isFalse(inside("../spec-os/src/app.ts", ["/home/a/live/spec-os"]));
    assert.isFalse(inside("/home/a/app.ts", ["live/spec-os"]));
    // A filesystem or drive root is never a planning folder.
    assert.isFalse(inside("/etc/hosts", ["/"]));
    assert.isFalse(inside("C:/Windows/system.ini", ["C:/"]));
  });

  it.effect(
    "blocks board card moves when a running thread shares the project root (worktreePath null)",
    () =>
      Effect.gen(function* () {
        const root = specweaveRoot();
        try {
          const incDir = NodePath.join(root, ".specweave", "increments", "0001-shared-root");
          NodeFS.mkdirSync(incDir, { recursive: true });
          NodeFS.writeFileSync(
            NodePath.join(incDir, "metadata.json"),
            JSON.stringify({
              id: "0001-shared-root",
              status: "planned",
              created: "2026-12-01T00:00:00Z",
            }),
          );
          NodeFS.writeFileSync(
            NodePath.join(incDir, "spec.md"),
            "# 0001-shared-root\n\n## Tasks\n\n### T-001: One\n",
          );

          const sharedRootThread = yield* addThread("thread:shared-root-running", {
            worktreePath: null,
          });
          yield* addRun(sharedRootThread, { status: "running", changed: false });
          const { service } = yield* makeService(root);

          const failure = yield* Effect.flip(
            service.boardMove({
              projectId: PROJECT,
              incrementId: "0001-shared-root",
              target: "active",
            }),
          );

          assert.strictEqual(failure.code, "invalid");
          assert.match(failure.detail ?? "", /active thread/i);
        } finally {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`
            UPDATE orchestration_v2_projection_runs
            SET status = 'completed'
            WHERE thread_id = 'thread:shared-root-running'
          `;
          NodeFS.rmSync(root, { recursive: true, force: true });
        }
      }),
  );

  it.effect(
    "blocks board moves across projects sharing a canonical root and routes CLI via SpecweaveSetup.runCli",
    () =>
      Effect.gen(function* () {
        const root = specweaveRoot();
        const alias = `${root}-symlink`;
        NodeFS.symlinkSync(root, alias);
        const sql = yield* SqlClient.SqlClient;
        try {
          const incDir = NodePath.join(root, ".specweave", "increments", "0002-cross-proj");
          NodeFS.mkdirSync(incDir, { recursive: true });
          const metaPath = NodePath.join(incDir, "metadata.json");
          NodeFS.writeFileSync(
            metaPath,
            JSON.stringify({
              id: "0002-cross-proj",
              status: "planned",
              created: "2026-12-01T00:00:00Z",
            }),
          );
          NodeFS.writeFileSync(
            NodePath.join(incDir, "spec.md"),
            "# 0002-cross-proj\n\n## Tasks\n\n### T-001: One\n",
          );

          // Register OTHER_PROJECT pointing at the symlink alias of the same checkout.
          yield* sql`
            INSERT OR REPLACE INTO projection_projects
              (project_id, title, workspace_root, default_model_selection_json, scripts_json, created_at, updated_at, deleted_at)
            VALUES
              (${OTHER_PROJECT}, 'Other', ${alias}, NULL, '[]', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', NULL)
          `;
          const otherThread = yield* addThread("thread:other-project-running", {
            projectId: OTHER_PROJECT,
            worktreePath: null,
          });
          yield* addRun(otherThread, { status: "running", changed: false });

          const cliCalls: Array<{ cwd: string; args: ReadonlyArray<string> }> = [];
          const store = yield* ProjectionStore.ProjectionStoreV2;
          const service = yield* ThreadIncrementProgressService.make.pipe(
            Effect.provideService(ProjectionStore.ProjectionStoreV2, store),
            Effect.provideService(
              ProjectStore.ProjectStoreV2,
              ProjectStore.ProjectStoreV2.of({
                get: () => Effect.succeedSome({ workspaceRoot: root }),
              } as never),
            ),
            Effect.provideService(
              SpecweaveSetup,
              SpecweaveSetup.of({
                setUp: () => Effect.die("unused"),
                runCli: (cwd, args) =>
                  Effect.sync(() => {
                    cliCalls.push({ cwd, args });
                    const meta = JSON.parse(NodeFS.readFileSync(metaPath, "utf8")) as Record<
                      string,
                      unknown
                    >;
                    meta.status = "active";
                    NodeFS.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
                    return { exitCode: 0, stdout: "ok\n", stderr: "" };
                  }),
              }),
            ),
          );

          // Blocked while OTHER_PROJECT's thread is running on the same canonical root.
          const blocked = yield* Effect.flip(
            service.boardMove({
              projectId: PROJECT,
              incrementId: "0002-cross-proj",
              target: "active",
            }),
          );
          assert.strictEqual(blocked.code, "invalid");
          assert.strictEqual(cliCalls.length, 0);

          // Once OTHER_PROJECT's run completes, boardMove succeeds via SpecweaveSetup.runCli.
          yield* sql`
            UPDATE orchestration_v2_projection_runs
            SET status = 'completed'
            WHERE thread_id = ${otherThread}
          `;
          const moved = yield* service.boardMove({
            projectId: PROJECT,
            incrementId: "0002-cross-proj",
            target: "active",
          });
          assert.strictEqual(moved.status, "active");
          assert.strictEqual(moved.column, "active");
          assert.strictEqual(cliCalls.length, 1);
          assert.deepStrictEqual(cliCalls[0]?.args, ["start", "0002-cross-proj"]);
        } finally {
          NodeFS.rmSync(alias, { force: true });
          NodeFS.rmSync(root, { recursive: true, force: true });
        }
      }),
  );

  it.effect(
    "boardMove serializes with provider turn start via shared project-board and checkout leases",
    () =>
      Effect.gen(function* () {
        const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-board-lease-"));
        const incDir = NodePath.join(root, ".specweave", "increments", "0003-lease");
        const metaPath = NodePath.join(incDir, "metadata.json");
        try {
          NodeFS.mkdirSync(incDir, { recursive: true });
          NodeFS.writeFileSync(
            metaPath,
            JSON.stringify({ id: "0003-lease", status: "planned" }, null, 2),
          );
          NodeFS.writeFileSync(
            NodePath.join(incDir, "spec.md"),
            "# 0003\n\n## Tasks\n\n### T-01 Work\n- AC: AC-01\n",
          );

          const events: string[] = [];
          let releaseCli!: () => void;
          let cliStarted!: () => void;
          const cliEntered = new Promise<void>((resolve) => {
            cliStarted = resolve;
          });
          const cliGate = new Promise<void>((resolve) => {
            releaseCli = resolve;
          });

          const store = yield* ProjectionStore.ProjectionStoreV2;
          const service = yield* ThreadIncrementProgressService.make.pipe(
            Effect.provideService(ProjectionStore.ProjectionStoreV2, store),
            Effect.provideService(
              ProjectStore.ProjectStoreV2,
              ProjectStore.ProjectStoreV2.of({
                get: () => Effect.succeedSome({ workspaceRoot: root }),
              } as never),
            ),
            Effect.provideService(
              SpecweaveSetup,
              SpecweaveSetup.of({
                setUp: () => Effect.die("unused"),
                runCli: () =>
                  Effect.promise(async () => {
                    events.push("cli:start");
                    cliStarted();
                    await cliGate;
                    const meta = JSON.parse(NodeFS.readFileSync(metaPath, "utf8")) as Record<
                      string,
                      unknown
                    >;
                    meta.status = "active";
                    NodeFS.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
                    events.push("cli:end");
                    return { exitCode: 0, stdout: "ok\n", stderr: "" };
                  }),
              }),
            ),
          );

          // Start a boardMove whose CLI stays in-flight.
          const moveFiber = yield* Effect.forkChild(
            service.boardMove({
              projectId: PROJECT,
              incrementId: "0003-lease",
              target: "active",
            }),
          );
          yield* Effect.promise(() => cliEntered);

          // A concurrent provider turn start barrier on the same project/checkout
          // MUST block until boardMove finishes `specweave` and releases the lease.
          const turnBarrierFiber = yield* Effect.forkChild(
            withWorkspaceLease(
              projectBoardLeaseKey(PROJECT),
              withWorkspaceLeases(
                [NodePath.resolve(root), canonicalRootPath(root)],
                Effect.sync(() => {
                  events.push("turn:entered");
                }),
              ),
            ),
          );

          // Give the turn barrier fiber multiple scheduler turns; it must still be blocked.
          for (let i = 0; i < 5; i += 1) {
            yield* Effect.yieldNow;
          }
          assert.deepStrictEqual(events, ["cli:start"]);

          releaseCli();
          const moved = yield* Fiber.join(moveFiber);
          yield* Fiber.join(turnBarrierFiber);
          assert.strictEqual(moved.status, "active");
          assert.deepStrictEqual(events, ["cli:start", "cli:end", "turn:entered"]);
        } finally {
          NodeFS.rmSync(root, { recursive: true, force: true });
        }
      }),
  );
});
