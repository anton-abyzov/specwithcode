import { assert, it } from "@effect/vitest";
import {
  ThreadId,
  type ThreadSkillUses,
  ThreadSkillUsesSnapshot,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  listedSkillNames,
  makeThreadSkillUsesCache,
  readThreadSkillUses,
  rollUpSkillKey,
  skillDisplayName,
} from "./threadSkillUses.ts";

const decodeSnapshot = Schema.decodeUnknownSync(ThreadSkillUsesSnapshot);
const layer = it.layer(SqlitePersistence.layerMemory);

let seq = 0;
const next = () => (seq += 1);

const addThread = Effect.fn("addThread")(function* (
  id: string,
  options: { readonly provider?: string; readonly deleted?: boolean } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const provider = options.provider ?? "claudeAgent";
  yield* sql`INSERT INTO orchestration_v2_projection_threads (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, deleted_at, payload_json) VALUES (${id}, 'project:skills', ${`Title ${id}`}, ${provider}, 'full-access', 'default', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', ${options.deleted ? "2026-12-02T00:00:00Z" : null}, ${JSON.stringify({ providerInstanceId: provider })})`;
  return ThreadId.make(id);
});

const addRun = Effect.fn("addRun")(function* (threadId: string, providerInstanceId: string) {
  const sql = yield* SqlClient.SqlClient;
  const runId = `${threadId}:run:${next()}`;
  yield* sql`INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, provider_instance_id, status, requested_at, payload_json) VALUES (${runId}, ${threadId}, 1, ${providerInstanceId}, ${providerInstanceId}, 'completed', '2026-12-01T00:00:00Z', '{}')`;
  return runId;
});

const addEdge = Effect.fn("addEdge")(function* (
  parent: string,
  child: string,
  origin: "provider_native" | "app_owned",
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id, parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json) VALUES (${`node:${next()}`}, ${parent}, NULL, ${`node:parent:${parent}`}, 'claudeAgent', ${child}, ${origin}, 'completed', '2026-12-01T00:00:00Z', '{}')`;
});

const addItem = Effect.fn("addItem")(function* (
  threadId: string,
  item: Record<string, unknown> & { readonly type: "dynamic_tool" | "command_execution" },
  options: { readonly at?: string; readonly runId?: string | null; readonly status?: string } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const n = next();
  const id = `turn-item:provider:claudeAgent:native-item:${n}`;
  const at = options.at ?? `2026-12-05T10:00:${String(n % 60).padStart(2, "0")}Z`;
  const status = options.status ?? "completed";
  const payload = {
    id,
    threadId,
    status,
    title: null,
    nativeItemRef: { driver: "claudeAgent", nativeId: `native-${n}`, strength: "strong" },
    startedAt: at,
    completedAt: status === "completed" ? at : null,
    updatedAt: at,
    ...item,
  };
  yield* sql`INSERT INTO orchestration_v2_projection_turn_items (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json) VALUES (${id}, ${threadId}, ${options.runId ?? null}, ${n}, ${item.type}, ${status}, ${at}, ${JSON.stringify(payload)})`;
});

const skillCall = (skill: string) => ({
  type: "dynamic_tool" as const,
  toolName: "Skill",
  input: { skill },
  output: { success: true, commandName: skill },
});

const read = (threadIds: ReadonlyArray<string>, maxItems?: number) =>
  readThreadSkillUses(
    { threadIds: threadIds.map((id) => ThreadId.make(id)) },
    maxItems === undefined ? {} : { maxItems },
  );

const threadOf = (threads: ReadonlyArray<ThreadSkillUses>, id: string) => {
  const found = threads.find((thread) => thread.threadId === id);
  assert.isDefined(found);
  return found!;
};

layer("threadSkillUses", (it) => {
  it.effect("attributes started runs to work, advisors and linked review threads once", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const root = yield* addThread("activity-root");
      const worker = yield* addThread("activity-worker");
      const review = yield* addThread("activity-review");
      const automatic = yield* addThread("activity-automatic");
      const delegated = yield* addThread("activity-delegated");
      const advisor = yield* addThread("activity-advisor");
      const foreign = yield* addThread("activity-foreign");
      const unrelated = yield* addThread("activity-unrelated");
      const mark = (id: string, data: object) =>
        sql`UPDATE orchestration_v2_projection_threads SET payload_json = ${JSON.stringify(data)} WHERE thread_id = ${id}`;
      yield* mark(root, { modelSelection: { model: "unused" } });
      yield* mark(advisor, { purpose: "advisor" });
      yield* mark(delegated, { routing: { taskClass: "review", reviewFamily: "openai" } });
      for (const id of [review, automatic, foreign]) {
        const threadId = id === automatic ? worker : root;
        yield* mark(id, { reviewOf: { threadId, incrementId: "1418" } });
      }
      yield* sql`UPDATE orchestration_v2_projection_threads SET project_id = 'elsewhere' WHERE thread_id = ${foreign}`;
      yield* mark(unrelated, { reviewOf: { threadId: "other-work", incrementId: "1418" } });
      for (const child of [worker, review, delegated, advisor])
        yield* addEdge(root, child, "app_owned");
      const native = yield* addThread("activity-native");
      yield* addEdge(review, native, "provider_native");
      yield* sql`UPDATE orchestration_v2_projection_subagents SET started_at = updated_at, payload_json = '{"model":"gemini-4-neon","providerInstanceId":"antigravity"}' WHERE child_thread_id = ${native}`;
      // An older task for the same child should not replace its newer evidence.
      yield* sql`UPDATE orchestration_v2_projection_subagents SET updated_at = '2026-12-02T00:00:00Z' WHERE child_thread_id = ${native}`;
      yield* addEdge(review, native, "provider_native");
      yield* addItem(automatic, skillCall("sw-review"));
      const run = (
        id: string,
        n: number,
        provider: string,
        model: string,
        status = "completed",
      ) => {
        const payload = JSON.stringify({
          modelSelection: { model, instanceId: provider },
          startedAt: status === "completed" ? "2026-12-01T00:00:00Z" : null,
          startMessageId:
            n === 2 ? `limit-fallback:${id}:hop-1:r` : n === 3 ? `limit-api:${id}:r` : "user",
          userMessageId: "steered",
        });
        return sql`INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider, provider_instance_id, status, requested_at, payload_json) VALUES (${id + ":" + n}, ${id}, ${n}, ${provider}, ${provider}, ${status}, '2026-12-01T00:00:00Z', ${payload})`;
      };
      yield* run(root, 1, "codex", "gpt-6.3-astra");
      yield* run(root, 2, "copilot", "claude-fable-5-2");
      yield* run(root, 3, "copilot", "claude-fable-5-2");
      yield* run(root, 4, "copilot", "claude-fable-5-2");
      yield* run(root, 5, "codex", "unused", "queued");
      yield* run(worker, 1, "codex", "gpt-6.3-astra");
      yield* run(review, 1, "copilot", "unused", "failed");
      yield* run(review, 2, "antigravity", "gemini-4-neon");
      yield* run(delegated, 1, "copilot", "gemini-4-neon");
      yield* run(automatic, 1, "antigravity", "unknown-vendor");
      yield* run(advisor, 1, "antigravity", "gemini-4-neon");
      const result = yield* readThreadSkillUses({
        threadIds: [root, review],
        includeActivity: true,
      });
      const [summary, own] = decodeSnapshot(result).threads;
      const sources = summary!.activity!.sources;
      assert.equal(sources.length, 7);
      const source = (id: string) => sources.find((s) => s.threadId === id)!;
      assert.deepEqual(
        source(root).models.map((m) => [m.model, m.runs, m.fallbackRuns]),
        [
          ["gpt-6.3-astra", 1, 0],
          ["claude-fable-5-2", 3, 2],
        ],
      );
      assert.equal(source(worker).role, "implementation");
      assert.equal(source(advisor).role, "advisor");
      assert.equal(source(native).role, "review");
      assert.equal(source(native).models[0]!.nativeTasks, 1);
      assert.equal(source(native).models[0]!.runs, 0);
      assert.equal(source(review).role, "review");
      assert.equal(source(review).models.length, 1);
      assert.equal(source(review).models[0]!.provider, "antigravity");
      assert.equal(source(review).models[0]!.fallbackRuns, 1);
      assert.equal(source(delegated).role, "review");
      assert.equal(source(delegated).models[0]!.family, "google");
      assert.equal(source(automatic).role, "review");
      assert.isNull(source(automatic).models[0]!.family);
      assert.equal(summary!.skills[0]!.sourceThreadId, automatic);
      assert.equal(own!.activity!.sources[0]!.role, "review");
      assert.isUndefined((yield* read([root])).threads[0]!.activity);
    }),
  );

  it.effect("marks only the launched substitute when the user switches before the first run", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const launched = yield* addThread("activity-launched");
      const switched = yield* addThread("activity-switched");
      const home = { instanceId: "codex", model: "gpt-6.3-astra" };
      const substitute = { instanceId: "copilot", model: "gemini-4-neon" };
      const at = "2026-12-01T00:00:00Z";
      for (const id of [launched, switched]) {
        const creation = JSON.stringify({ modelSelection: substitute, launchFallbackFrom: home });
        yield* sql`INSERT INTO orchestration_events (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind, payload_json, metadata_json, application_event_version) VALUES (${id}, 'thread', ${id}, 1, 'thread.created', ${at}, 'server', ${creation}, '{}', 2)`;
        const modelSelection = id === launched ? substitute : home;
        const runId = yield* addRun(id, modelSelection.instanceId);
        yield* sql`UPDATE orchestration_v2_projection_runs SET payload_json = ${JSON.stringify({ modelSelection, startedAt: at })} WHERE run_id = ${runId}`;
      }
      const { threads } = yield* readThreadSkillUses({
        threadIds: [launched, switched],
        includeActivity: true,
      });
      assert.deepEqual(
        threads.map((t) => t.activity!.sources[0]!.models[0]!.fallbackRuns),
        [1, 0],
      );
    }),
  );

  it.effect("skips an unoffered prompt requeued behind a live turn", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const id = yield* addThread("activity-requeued");
      const runId = yield* addRun(id, "codex");
      const startedAt = "2026-12-01T00:00:00Z";
      const original = JSON.stringify({
        id: runId,
        startedAt,
        status: "running",
        activeAttemptId: "busy",
        modelSelection: { model: "gpt-6.3-astra" },
      });
      yield* sql`INSERT INTO orchestration_events (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind, payload_json, metadata_json, application_event_version) VALUES ('busy-start', 'thread', ${id}, 1, 'run.updated', ${startedAt}, 'server', ${original}, '{}', 2)`;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'queued', payload_json = '{"activeAttemptId":"requeued"}' WHERE run_id = ${runId}`;
      yield* sql`INSERT INTO orchestration_v2_projection_run_attempts (attempt_id, thread_id, run_id, attempt_ordinal, root_node_id, provider, provider_thread_id, status, payload_json) VALUES
        ('busy', ${id}, ${runId}, 1, 'same-node', 'codex', 'pt', 'cancelled', ${JSON.stringify({ startedAt })}),
        ('requeued', ${id}, ${runId}, 2, 'same-node', 'codex', 'pt', 'pending', '{}')`;
      const summary = () =>
        readThreadSkillUses({ threadIds: [id], includeActivity: true }).pipe(
          Effect.map((r) => r.threads[0]!.activity!.sources[0]!),
        );
      assert.deepEqual(yield* summary(), {
        threadId: id,
        role: "implementation",
        history: "complete",
        models: [],
      });
      yield* sql`UPDATE orchestration_v2_projection_run_attempts SET provider_turn_id = 'accepted' WHERE attempt_id = 'busy'`;
      assert.equal((yield* summary()).models[0]!.runs, 1);
    }),
  );

  it.effect("credits the started model when a steering restart never opens", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const id = yield* addThread("activity-restart");
      const runId = yield* addRun(id, "copilot");
      const startedAt = "2026-12-01T00:00:00Z";
      const original = {
        id: runId,
        startedAt,
        status: "running",
        activeAttemptId: "first",
        modelSelection: { instanceId: "codex", model: "gpt-6.3-astra" },
      };
      const replacement = {
        ...original,
        status: "failed",
        activeAttemptId: "second",
        modelSelection: { instanceId: "copilot", model: "not-started" },
      };
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'failed', payload_json = ${JSON.stringify(replacement)} WHERE run_id = ${runId}`;
      for (const [attempt, ordinal, started] of [
        ["first", 1, startedAt],
        ["second", 2, null],
      ] as const) {
        yield* sql`INSERT INTO orchestration_v2_projection_run_attempts (attempt_id, thread_id, run_id, attempt_ordinal, root_node_id, provider, provider_thread_id, status, payload_json) VALUES (${attempt}, ${id}, ${runId}, ${ordinal}, 'node', ${started ? "codex" : "copilot"}, 'pt', 'failed', ${JSON.stringify({ startedAt: started })})`;
      }
      yield* sql`WITH RECURSIVE earlier(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM earlier WHERE n<1100)
        INSERT INTO orchestration_events (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind, payload_json, metadata_json, application_event_version)
        SELECT 'older-'||n, 'thread', ${id}, n, 'message.updated', ${startedAt}, 'server', '{}', '{}', 2 FROM earlier`;
      yield* sql`INSERT INTO orchestration_events (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind, payload_json, metadata_json, application_event_version) VALUES ('first-start', 'thread', ${id}, 1101, 'run.updated', ${startedAt}, 'server', ${JSON.stringify(original)}, '{}', 2)`;
      // A start can be buried under thousands of later messages. Place it
      // between two long stretches of unrelated activity to exercise paging.
      yield* sql`WITH RECURSIVE noise(n) AS (VALUES(2) UNION ALL SELECT n+1 FROM noise WHERE n<5000)
        INSERT INTO orchestration_events (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at, actor_kind, payload_json, metadata_json, application_event_version)
        SELECT 'noise-'||n, 'thread', ${id}, n+1100, 'turn-item.updated', ${startedAt}, 'server', '{}', '{}', 2 FROM noise`;
      const summary = () =>
        readThreadSkillUses({ threadIds: [id], includeActivity: true }).pipe(
          Effect.map((result) => result.threads[0]!.activity!.sources[0]!),
        );
      const source = yield* summary();
      assert.deepEqual(
        source.models.map((m) => m.model),
        ["gpt-6.3-astra"],
      );
      yield* sql`DELETE FROM orchestration_events WHERE event_id = 'first-start'`;
      assert.equal((yield* summary()).history, "unrecorded");
    }),
  );

  it.effect("keeps empty, imported and incomplete model histories distinct", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const empty = yield* addThread("activity-empty");
      const imported = yield* addThread("activity-imported");
      const missing = yield* addThread("activity-missing");
      const runless = yield* addThread("activity-runless");
      yield* addItem(runless, skillCall("sw-review"));
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json = '{"historyOrigin":"v1_import"}' WHERE thread_id = ${imported}`;
      yield* addRun(missing, "codex");
      const { threads } = yield* readThreadSkillUses({
        threadIds: [empty, imported, missing, runless],
        includeActivity: true,
      });
      assert.deepEqual(
        threads.map((t) => t.activity!.sources[0]!.history),
        ["complete", "unrecorded", "unrecorded", "unrecorded"],
      );
    }),
  );

  it.effect("rolls up the thread, a native subagent and a worker two levels down", () =>
    Effect.gen(function* () {
      const parent = yield* addThread("thread:rollup:parent");
      const native = yield* addThread("thread:rollup:native");
      const worker = yield* addThread("thread:rollup:worker", { provider: "codex" });
      const deep = yield* addThread("thread:rollup:deep", {
        provider: "acpRegistry_github_copilot",
      });
      const deepNative = yield* addThread("thread:rollup:deep-native");
      yield* addEdge(parent, native, "provider_native");
      yield* addEdge(parent, worker, "app_owned");
      yield* addEdge(worker, deep, "app_owned");
      yield* addEdge(deep, deepNative, "provider_native");

      const parentRun = yield* addRun(parent, "claudeAgent");
      yield* addItem(parent, skillCall("sw-review"), {
        runId: parentRun,
        at: "2026-12-05T10:00:00Z",
      });
      yield* addItem(native, skillCall("notes-helper"), { at: "2026-12-05T10:01:00Z" });
      yield* addItem(
        worker,
        {
          type: "command_execution",
          input: "/bin/zsh -lc 'cat /work/app/.agents/skills/sw-do/SKILL.md'",
          output: "---\nname: sw-do\n---\n",
          exitCode: 0,
        },
        { at: "2026-12-05T10:02:00Z" },
      );
      yield* addItem(
        deep,
        {
          type: "dynamic_tool",
          toolName: "Using skill: sw-done",
          input: { skill: "sw-done" },
          output: { content: 'Skill "sw-done" loaded successfully.' },
        },
        { at: "2026-12-05T10:03:00Z" },
      );
      yield* addItem(deepNative, skillCall("html-report"), { at: "2026-12-05T10:04:00Z" });

      const { threads } = yield* read([parent]);
      assert.strictEqual(threads.length, 1);
      const rollup = threadOf(threads, parent);
      assert.isTrue(rollup.complete);
      assert.deepStrictEqual(
        rollup.skills.map((skill) => [skill.key, skill.usedBy, skill.sourceThreadId]),
        [
          // Certain uses first, newest first; the read last.
          ["html-report", "subagent", deepNative],
          ["sw-done", "worker", deep],
          ["notes-helper", "subagent", native],
          ["sw-review", "thread", parent],
          ["sw-do", "worker", worker],
        ],
      );
      const review = rollup.skills.find((skill) => skill.key === "sw-review")!;
      assert.strictEqual(review.provider, "claudeAgent");
      assert.strictEqual(review.kind, "skill_tool");
      assert.isTrue(review.certain);
      assert.strictEqual(review.sourceTitle, `Title ${parent}`);
      const fileRead = rollup.skills.find((skill) => skill.key === "sw-do")!;
      assert.strictEqual(fileRead.kind, "skill_file_read");
      assert.isFalse(fileRead.certain);
      assert.strictEqual(fileRead.path, "/work/app/.agents/skills/sw-do/SKILL.md");
      // Without a run, the provider comes from the item's native reference.
      assert.strictEqual(
        rollup.skills.find((skill) => skill.key === "sw-done")!.provider,
        "claudeAgent",
      );
    }),
  );

  it.effect("uses the stamp when present and marks older items as not recorded", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:stamp");
      yield* addItem(thread, skillCall("sw-review"), { at: "2026-12-05T09:00:00Z" });
      yield* addItem(
        thread,
        {
          ...skillCall("sw-review"),
          skillUse: {
            name: "sw-review",
            kind: "skill_tool",
            path: "/work/app/.agents/skills/sw-review/SKILL.md",
            version: "3.1.1",
            digest: "abc123def456",
          },
        },
        { at: "2026-12-05T11:00:00Z" },
      );
      yield* addItem(
        thread,
        {
          ...skillCall("sw-review"),
          skillUse: {
            name: "sw-review",
            kind: "skill_tool",
            path: "/work/app/.agents/skills/sw-review/SKILL.md",
            version: "3.1.1",
            digest: "abc123def456",
          },
        },
        { at: "2026-12-05T12:00:00Z" },
      );

      const { threads } = yield* read([thread]);
      const skills = threadOf(threads, thread).skills;
      assert.deepStrictEqual(
        skills.map((skill) => [skill.versionRecorded, skill.version, skill.digest, skill.count]),
        [
          [true, "3.1.1", "abc123def456", 2],
          [false, null, null, 1],
        ],
      );
      assert.strictEqual(skills[0]!.lastUsedAt, "2026-12-05T12:00:00Z");
      assert.strictEqual(skills[0]!.path, "/work/app/.agents/skills/sw-review/SKILL.md");
    }),
  );

  it.effect("merges a prefixed name with the bare one and ignores failed calls", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:prefix");
      yield* addItem(thread, skillCall("work-repo:sw-review"), {
        at: "2026-12-05T10:00:00Z",
      });
      yield* addItem(thread, skillCall("sw-review"), { at: "2026-12-05T10:05:00Z" });
      yield* addItem(thread, skillCall("anthropic-skills:pdf"));
      // A failed call: by status, and by a completed item whose output is an error.
      yield* addItem(thread, skillCall("sw-done"), { status: "failed" });
      yield* addItem(thread, {
        type: "dynamic_tool",
        toolName: "Skill",
        input: { skill: "sw-jev" },
        output: "Error: Unknown skill: sw-jev",
      });
      // A grep of a skill file is not a read.
      yield* addItem(thread, {
        type: "command_execution",
        input: "grep -n name /work/app/.agents/skills/sw-do/SKILL.md",
        output: "2:name: sw-do",
        exitCode: 0,
      });

      const { threads } = yield* read([thread]);
      const skills = threadOf(threads, thread).skills;
      assert.deepStrictEqual(
        skills.map((skill) => [skill.key, skill.name, skill.count]).toSorted(),
        [
          ["anthropic-skills:pdf", "anthropic-skills:pdf", 1],
          ["sw-review", "sw-review", 2],
        ],
      );
      assert.strictEqual(
        skills.find((skill) => skill.key === "sw-review")!.lastUsedAt,
        "2026-12-05T10:05:00Z",
      );
    }),
  );

  it.effect("counts an activation and its follow-up read once, as certain", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:gemini", { provider: "acpRegistry_gemini_cli" });
      const run = yield* addRun(thread, "acpRegistry_gemini_cli");
      yield* addItem(
        thread,
        {
          type: "dynamic_tool",
          toolName: '"sw-review": Review an increment',
          nativeItemRef: {
            driver: "acpRegistry",
            nativeId: "activate_skill__call_1",
            strength: "strong",
          },
          input: {},
          output:
            "Skill **sw-review** activated. Resources loaded from `/work/app/.agents/skills/sw-review`",
        },
        { runId: run, at: "2026-12-05T10:00:00Z" },
      );
      yield* addItem(
        thread,
        {
          type: "dynamic_tool",
          toolName: "read_file",
          input: { absolute_path: "/work/app/.agents/skills/sw-review/SKILL.md" },
          output: "---\nname: sw-review\n---",
        },
        { runId: run, at: "2026-12-05T10:00:05Z" },
      );

      const { threads } = yield* read([thread]);
      const skills = threadOf(threads, thread).skills;
      assert.strictEqual(skills.length, 1);
      assert.strictEqual(skills[0]!.kind, "activate_skill");
      assert.isTrue(skills[0]!.certain);
      assert.strictEqual(skills[0]!.count, 1);
      assert.strictEqual(skills[0]!.provider, "acpRegistry_gemini_cli");
      assert.strictEqual(skills[0]!.lastUsedAt, "2026-12-05T10:00:05Z");
    }),
  );

  it.effect(
    "reads a parent and its child in one call, survives a cycle, and drops unknown ids",
    () =>
      Effect.gen(function* () {
        const parent = yield* addThread("thread:cycle:parent");
        const child = yield* addThread("thread:cycle:child");
        const gone = yield* addThread("thread:cycle:gone", { deleted: true });
        yield* addEdge(parent, child, "app_owned");
        yield* addEdge(parent, child, "app_owned");
        yield* addEdge(child, parent, "provider_native");
        yield* addItem(child, skillCall("sw-do"));
        yield* addItem(gone, skillCall("sw-do"));

        const { threads } = yield* read([parent, child, gone, "thread:cycle:missing"]);
        assert.deepStrictEqual(
          threads.map((thread) => thread.threadId),
          [parent, child],
        );
        const fromParent = threadOf(threads, parent).skills;
        assert.deepStrictEqual(
          fromParent.map((skill) => [skill.key, skill.usedBy, skill.count]),
          [["sw-do", "worker", 1]],
        );
        const fromChild = threadOf(threads, child).skills;
        assert.deepStrictEqual(
          fromChild.map((skill) => [skill.key, skill.usedBy, skill.count]),
          [["sw-do", "thread", 1]],
        );
      }),
  );

  it.effect("answers an empty, complete list for a thread with no skill use", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:quiet");
      yield* addItem(thread, {
        type: "dynamic_tool",
        toolName: "Bash",
        input: { command: "ls" },
        output: "README.md",
      });
      const { threads } = yield* read([thread]);
      assert.deepStrictEqual(threads, [{ threadId: thread, complete: true, skills: [] }]);
    }),
  );

  it.effect("stops at the item cap, keeps the newest and says the list is incomplete", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:cap");
      yield* addItem(thread, skillCall("oldest-skill"), { at: "2026-12-01T10:00:00Z" });
      for (const minute of [1, 2, 3]) {
        yield* addItem(thread, skillCall("sw-review"), {
          at: `2026-12-05T10:0${minute}:00Z`,
        });
      }
      const capped = threadOf((yield* read([thread], 3)).threads, thread);
      assert.isFalse(capped.complete);
      assert.deepStrictEqual(
        capped.skills.map((skill) => [skill.key, skill.count]),
        [["sw-review", 3]],
      );
      const whole = threadOf((yield* read([thread], 4)).threads, thread);
      assert.isTrue(whole.complete);
      assert.strictEqual(whole.skills.length, 2);
    }),
  );

  it.effect("never lets items that name no skill take the cap from real uses", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:cap:noise");
      yield* addItem(thread, skillCall("sw-review"), { at: "2026-12-05T09:00:00Z" });
      for (const minute of [1, 2, 3, 4, 5]) {
        yield* addItem(
          thread,
          {
            type: "command_execution",
            input: "git status",
            output: "modified: .agents/skills/sw-do/SKILL.md\n",
            exitCode: 0,
          },
          { at: `2026-12-05T10:0${minute}:00Z` },
        );
      }
      const capped = threadOf((yield* read([thread], 3)).threads, thread);
      assert.isTrue(capped.complete);
      assert.deepStrictEqual(
        capped.skills.map((skill) => skill.key),
        ["sw-review"],
      );
    }),
  );

  it.effect("reads at most the payload budget per request and finishes on a later read", () =>
    Effect.gen(function* () {
      const cache = makeThreadSkillUsesCache();
      const parent = yield* addThread("thread:budget:parent");
      const worker = yield* addThread("thread:budget:worker");
      yield* addEdge(parent, worker, "app_owned");
      yield* addItem(parent, skillCall("sw-review"), { at: "2026-12-05T10:00:00Z" });
      yield* addItem(parent, skillCall("sw-do"), { at: "2026-12-05T10:01:00Z" });
      yield* addItem(worker, skillCall("notes-helper"), { at: "2026-12-05T10:02:00Z" });
      yield* addItem(worker, skillCall("sw-done"), { at: "2026-12-05T10:03:00Z" });
      const readBudget = () =>
        readThreadSkillUses({ threadIds: [parent] }, { cache, maxPayloadReads: 3 });

      const first = threadOf((yield* readBudget()).threads, parent);
      assert.isFalse(first.complete);
      assert.strictEqual(first.skills.length, 3);

      // The thread read whole stays cached, so the next request reads only the other one.
      const second = threadOf((yield* readBudget()).threads, parent);
      assert.isTrue(second.complete);
      assert.deepStrictEqual(second.skills.map((skill) => skill.key).toSorted(), [
        "notes-helper",
        "sw-do",
        "sw-done",
        "sw-review",
      ]);
    }),
  );

  it.effect(
    "shows the newest uses when a cached thread gained more than one request can read",
    () =>
      Effect.gen(function* () {
        const cache = makeThreadSkillUsesCache();
        const thread = yield* addThread("thread:burst");
        yield* addItem(thread, skillCall("sw-review"), { at: "2026-12-05T10:00:00Z" });
        const readBurst = () =>
          readThreadSkillUses({ threadIds: [thread] }, { cache, maxPayloadReads: 2 });
        assert.isTrue(threadOf((yield* readBurst()).threads, thread).complete);

        yield* addItem(thread, skillCall("sw-do"), { at: "2026-12-05T10:01:00Z" });
        yield* addItem(thread, skillCall("notes-helper"), { at: "2026-12-05T10:02:00Z" });
        yield* addItem(thread, skillCall("sw-done"), { at: "2026-12-05T10:03:00Z" });
        const after = threadOf((yield* readBurst()).threads, thread);
        assert.isFalse(after.complete);
        assert.include(
          after.skills.map((skill) => skill.key),
          "sw-done",
        );
      }),
  );

  it.effect("finds Windows skill reads and Gemini activations with a plain call id", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:prefilter", { provider: "gemini" });
      yield* addItem(thread, {
        type: "dynamic_tool",
        toolName: "Read",
        input: { file_path: "C:\\work\\repo\\.agents\\skills\\sw-review\\SKILL.md" },
        output: "---\nname: sw-review\n---\n",
      });
      yield* addItem(thread, {
        type: "dynamic_tool",
        toolName: "activate_skill",
        nativeItemRef: { driver: "gemini", nativeId: "call_123", strength: "strong" },
        output: "Skill **notes-helper** activated.",
      });
      const skills = threadOf((yield* read([thread])).threads, thread).skills;
      assert.deepStrictEqual(skills.map((skill) => [skill.key, skill.kind]).toSorted(), [
        ["notes-helper", "activate_skill"],
        ["sw-review", "skill_file_read"],
      ]);
    }),
  );

  it.effect("keeps listed plugin namespaces and drops folder prefixes", () =>
    Effect.gen(function* () {
      const thread = yield* addThread("thread:namespaces");
      const worker = yield* addThread("thread:namespaces:worker", { provider: "codex" });
      yield* addEdge(thread, worker, "app_owned");
      yield* addItem(thread, skillCall("sw:do"));
      yield* addItem(worker, {
        type: "command_execution",
        input: "cat /work/app/.agents/skills/do/SKILL.md",
        output: "---\nname: do\n---\n",
        exitCode: 0,
      });
      yield* addItem(thread, skillCall("specweave-umb:sw-review"));
      yield* addItem(thread, skillCall("sw-review"));
      yield* addItem(thread, skillCall("impeccable:impeccable"));
      const { threads } = yield* readThreadSkillUses(
        { threadIds: [thread] },
        { knownSkillNames: ["sw:do", "do", "sw-review"] },
      );
      const skills = threadOf(threads, thread).skills;
      assert.deepStrictEqual(
        skills.map((skill) => [skill.key, skill.name, skill.count]).toSorted(),
        [
          ["do", "do", 1],
          ["impeccable:impeccable", "impeccable:impeccable", 1],
          ["sw-review", "sw-review", 2],
          ["sw:do", "sw:do", 1],
        ],
      );
    }),
  );

  it.effect("rescans a thread only when its completed tool items changed", () =>
    Effect.gen(function* () {
      const cache = makeThreadSkillUsesCache();
      const parent = yield* addThread("thread:cache:parent");
      const worker = yield* addThread("thread:cache:worker");
      yield* addEdge(parent, worker, "app_owned");
      yield* addItem(parent, skillCall("sw-review"), { at: "2026-12-05T10:00:00Z" });
      yield* addItem(worker, skillCall("notes-helper"), { at: "2026-12-05T10:01:00Z" });
      const readCached = () => readThreadSkillUses({ threadIds: [parent] }, { cache });

      const first = threadOf((yield* readCached()).threads, parent);
      assert.strictEqual(cache.scans, 2);
      assert.deepStrictEqual(first.skills.map((skill) => skill.key).toSorted(), [
        "notes-helper",
        "sw-review",
      ]);

      // Nothing changed: no payload is read again.
      const again = threadOf((yield* readCached()).threads, parent);
      assert.strictEqual(cache.scans, 2);
      assert.deepStrictEqual(again, first);

      // A running item does not count; once it completes, only that item is read.
      yield* addItem(worker, skillCall("sw-do"), {
        at: "2026-12-05T10:02:00Z",
        status: "running",
      });
      yield* readCached();
      assert.strictEqual(cache.scans, 2);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET status = 'completed', updated_at = '2026-12-05T10:03:00Z', payload_json = json_set(payload_json, '$.status', 'completed', '$.completedAt', '2026-12-05T10:03:00Z') WHERE thread_id = ${worker} AND status = 'running'`;
      const updated = threadOf((yield* readCached()).threads, parent);
      assert.deepStrictEqual([cache.scans, cache.deltaScans], [2, 1]);
      assert.deepStrictEqual(updated.skills.map((skill) => skill.key).toSorted(), [
        "notes-helper",
        "sw-do",
        "sw-review",
      ]);

      // Two items completing in the same instant as the newest one are both new.
      yield* addItem(worker, skillCall("sw-do"), { at: "2026-12-05T10:03:00Z" });
      yield* addItem(
        worker,
        { type: "command_execution", input: "ls", output: "a" },
        {
          at: "2026-12-05T10:03:00Z",
        },
      );
      const sameInstant = threadOf((yield* readCached()).threads, parent);
      assert.deepStrictEqual([cache.scans, cache.deltaScans], [2, 2]);
      assert.strictEqual(sameInstant.skills.find((skill) => skill.key === "sw-do")?.count, 2);

      // An older item rewritten is not an addition: the thread is scanned again.
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET updated_at = '2026-12-05T10:04:00Z', payload_json = json_set(payload_json, '$.input.skill', 'notes-writer', '$.output.commandName', 'notes-writer') WHERE thread_id = ${worker} AND payload_json LIKE '%notes-helper%'`;
      const rewritten = threadOf((yield* readCached()).threads, parent);
      assert.deepStrictEqual([cache.scans, cache.deltaScans], [3, 2]);
      assert.deepStrictEqual(rewritten.skills.map((skill) => skill.key).toSorted(), [
        "notes-writer",
        "sw-do",
        "sw-review",
      ]);

      // A removed item is not an addition either, even when a new one keeps the count.
      yield* sql`DELETE FROM orchestration_v2_projection_turn_items WHERE thread_id = ${worker} AND payload_json LIKE '%notes-writer%'`;
      yield* addItem(
        worker,
        { type: "command_execution", input: "pwd", output: "/" },
        {
          at: "2026-12-05T10:05:00Z",
        },
      );
      const removed = threadOf((yield* readCached()).threads, parent);
      assert.deepStrictEqual([cache.scans, cache.deltaScans], [4, 2]);
      assert.deepStrictEqual(removed.skills.map((skill) => skill.key).toSorted(), [
        "sw-do",
        "sw-review",
      ]);

      // The newest item rewritten in place at a later time is read again.
      yield* sql`UPDATE orchestration_v2_projection_turn_items SET updated_at = '2026-12-05T10:06:00Z', payload_json = json_set(payload_json, '$.input.skill', 'sw-done', '$.output.commandName', 'sw-done') WHERE thread_id = ${parent}`;
      const inPlace = threadOf((yield* readCached()).threads, parent);
      assert.deepStrictEqual([cache.scans, cache.deltaScans], [5, 2]);
      assert.deepStrictEqual(inPlace.skills.map((skill) => skill.key).toSorted(), [
        "sw-do",
        "sw-done",
      ]);

      // A deleted thread drops out of the answer.
      yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at = '2026-12-06T00:00:00Z' WHERE thread_id = ${parent}`;
      assert.deepStrictEqual((yield* readCached()).threads, []);
    }),
  );
});

it("keys a plugin's own-named skill with its namespace", () => {
  const none = new Set<string>();
  assert.strictEqual(rollUpSkillKey("impeccable:impeccable", none), "impeccable:impeccable");
  assert.strictEqual(rollUpSkillKey("specweave-umb:sw-review", none), "sw-review");
  assert.strictEqual(rollUpSkillKey("notes:review", new Set(["notes"])), "notes:review");
  assert.deepStrictEqual(
    listedSkillNames([
      { skills: [{ name: "sw:do" }], workspaceSnapshots: [{ skills: [{ name: "notes:review" }] }] },
      {},
    ]),
    ["sw:do", "notes:review"],
  );
});

it("keeps the original spelling of the leaf name", () => {
  assert.strictEqual(skillDisplayName("work-repo:SW-Review", "sw-review"), "SW-Review");
  assert.strictEqual(
    skillDisplayName("anthropic-skills:pdf", "anthropic-skills:pdf"),
    "anthropic-skills:pdf",
  );
  assert.strictEqual(skillDisplayName("odd : name", "name"), "name");
});
