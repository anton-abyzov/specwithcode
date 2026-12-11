import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ProviderDriverKind,
  ProviderSessionId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2AppThread,
  type OrchestrationV2TurnItem,
  type SkillUseStamp,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { vskillContentSha } from "../project/projectSkillsInventory.ts";
import { readSkillFileFacts } from "../project/projectSkillsScan.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as IdAllocator from "./IdAllocator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";
import {
  findKnownSkill,
  makeIngestSkillUseStamper,
  makeSkillUseStamper,
  skillFilePath,
  type KnownSkill,
  type SkillUseStamperDeps,
} from "./skillUseStamp.ts";
import { projectTurnItemForWire } from "./WireProjection.ts";

const now = DateTime.makeUnsafe("2026-12-10T12:00:00.000Z");
const THREAD = ThreadId.make("thread:skill-stamp");

function toolItem(fields: {
  readonly id?: string;
  readonly toolName: string | null;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly status?: "running" | "completed" | "failed";
  readonly nativeId?: string;
  readonly skillUse?: SkillUseStamp;
}): Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }> {
  return {
    id: TurnItemId.make(fields.id ?? "turn-item:skill"),
    threadId: THREAD,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: fields.nativeId
      ? { driver: "acpRegistry" as never, nativeId: fields.nativeId, strength: "strong" as never }
      : null,
    parentItemId: null,
    ordinal: 1,
    status: fields.status ?? "completed",
    title: fields.toolName,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    type: "dynamic_tool",
    toolName: fields.toolName,
    input: fields.input ?? {},
    ...(fields.output === undefined ? {} : { output: fields.output }),
    ...(fields.skillUse === undefined ? {} : { skillUse: fields.skillUse }),
  };
}

function commandItem(
  input: string,
): Extract<OrchestrationV2TurnItem, { type: "command_execution" }> {
  return {
    id: TurnItemId.make("turn-item:command"),
    threadId: THREAD,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 2,
    status: "completed",
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    type: "command_execution",
    input,
    output: "---\nname: notes-helper\n---\n",
    exitCode: 0,
  };
}

/** A stamper over a temp folder: real file reads, injected skills and session folder. */
const fileStamper = (options: {
  readonly skills?: ReadonlyArray<KnownSkill>;
  readonly cwd?: string | null;
  readonly overrides?: Partial<SkillUseStamperDeps>;
}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return makeSkillUseStamper({
      homeDir: null,
      runContext: () => Effect.succeed({ cwd: options.cwd ?? null, skills: options.skills ?? [] }),
      storedStamp: () => Effect.succeed(undefined),
      readFacts: (skillPath) =>
        readSkillFileFacts([skillPath]).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.map((facts) => facts.get(skillPath)),
        ),
      ...options.overrides,
    });
  });

const writeSkill = (root: string, name: string, content: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = path.join(root, name);
    yield* fs.makeDirectory(folder, { recursive: true });
    const file = path.join(folder, "SKILL.md");
    yield* fs.writeFileString(file, content);
    return { folder, file };
  });

it.layer(NodeServices.layer)("skillUseStamp", (it) => {
  it.effect(
    "stamps a Claude Skill call with path, version and hash from the provider's skills",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const temp = yield* fs.makeTempDirectoryScoped({ prefix: "skill-stamp-" });
        const content = "---\nname: sw-review\nversion: 2.4.0\n---\nReview the work.\n";
        const { file } = yield* writeSkill(temp, "sw-review", content);
        const stamp = yield* fileStamper({ skills: [{ name: "sw-review", path: file }] });

        // The umbrella prefix resolves to the listed bare skill.
        const item = toolItem({
          toolName: "Skill",
          input: { skill: "specweave-umb:sw-review" },
          output: { success: true, commandName: "sw-review" },
        });
        const stamped = yield* stamp(item);
        assert.deepStrictEqual(stamped.type === "dynamic_tool" ? stamped.skillUse : undefined, {
          name: "specweave-umb:sw-review",
          kind: "skill_tool",
          path: file,
          version: "2.4.0",
          digest: vskillContentSha(content),
        });

        // The stamp survives the wire projection to the client.
        const wire = projectTurnItemForWire(stamped);
        assert.strictEqual(wire.type === "dynamic_tool" ? wire.skillUse?.version : null, "2.4.0");
      }),
  );

  it.effect("stamps a Gemini activation with the folder its text names", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "skill-stamp-" });
      const content = "---\nname: sw-review\n---\nReview.\n";
      const { folder, file } = yield* writeSkill(temp, "sw-review", content);
      const stamp = yield* fileStamper({});
      const stamped = yield* stamp(
        toolItem({
          toolName: '"sw-review": Adversarial review of an increment',
          nativeId: "activate_skill__call_1",
          output: `Skill **sw-review** activated. Resources loaded from \`${folder}\`:\n- SKILL.md`,
        }),
      );
      assert.deepStrictEqual(stamped.type === "dynamic_tool" ? stamped.skillUse : undefined, {
        name: "sw-review",
        kind: "activate_skill",
        path: file,
        version: null,
        digest: vskillContentSha(content),
      });
    }),
  );

  it.effect("resolves a relative SKILL.md read against the session folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "skill-stamp-" });
      const content = "---\nname: notes-helper\nversion: '  '\n---\nNotes.\n";
      const { file } = yield* writeSkill(`${temp}/.agents/skills`, "notes-helper", content);
      const stamp = yield* fileStamper({ cwd: temp });
      const stamped = yield* stamp(commandItem("cat .agents/skills/notes-helper/SKILL.md"));
      // A blank version stays null instead of breaking the event's schema.
      assert.deepStrictEqual(stamped.type === "command_execution" ? stamped.skillUse : undefined, {
        name: "notes-helper",
        kind: "skill_file_read",
        path: file,
        version: null,
        digest: vskillContentSha(content),
      });
    }),
  );

  it.effect("stores null folder, version and hash for a skill it cannot resolve", () =>
    Effect.gen(function* () {
      const stamp = yield* fileStamper({ skills: [{ name: "other", path: "acp://command/x" }] });
      const stamped = yield* stamp(
        toolItem({ toolName: "Using skill: notes-helper", input: { skill: "notes-helper" } }),
      );
      assert.deepStrictEqual(stamped.type === "dynamic_tool" ? stamped.skillUse : undefined, {
        name: "notes-helper",
        kind: "acp_skill",
        path: null,
        version: null,
        digest: null,
      });
    }),
  );

  it.effect("leaves an item without a skill use unchanged and reads nothing", () =>
    Effect.gen(function* () {
      let reads = 0;
      const stamp = makeSkillUseStamper({
        homeDir: null,
        runContext: () => Effect.sync(() => ((reads += 1), { cwd: null, skills: [] })),
        storedStamp: () => Effect.sync(() => ((reads += 1), undefined)),
        readFacts: () => Effect.sync(() => ((reads += 1), undefined)),
      });
      const grep = toolItem({ toolName: "Grep", input: { pattern: "SKILL.md" } });
      assert.strictEqual(yield* stamp(grep), grep);
      const running = toolItem({ toolName: "Skill", input: { skill: "x" }, status: "running" });
      assert.strictEqual(yield* stamp(running), running);
      assert.strictEqual(reads, 0);
    }),
  );

  it.effect("keeps an incoming stamp, the first resolution and the stored stamp", () =>
    Effect.gen(function* () {
      let resolutions = 0;
      const stored: SkillUseStamp = {
        name: "sw-review",
        kind: "skill_tool",
        path: "/skills/sw-review/SKILL.md",
        version: "1.0.0",
        digest: "stored-digest",
      };
      const stamp = makeSkillUseStamper({
        homeDir: null,
        runContext: () => Effect.succeed({ cwd: null, skills: [] }),
        storedStamp: (item) =>
          Effect.succeed(item.id === TurnItemId.make("turn-item:stored") ? stored : undefined),
        readFacts: () =>
          Effect.sync(() => {
            resolutions += 1;
            return { realPath: "/skills/x", digest: `digest-${resolutions}`, fileVersion: null };
          }),
      });

      const incoming = toolItem({
        toolName: "Skill",
        input: { skill: "sw-review" },
        skillUse: { ...stored, digest: "incoming" },
      });
      assert.strictEqual(yield* stamp(incoming), incoming);

      const fromStore = yield* stamp(
        toolItem({ id: "turn-item:stored", toolName: "Skill", input: { skill: "sw-review" } }),
      );
      assert.deepStrictEqual(
        fromStore.type === "dynamic_tool" ? fromStore.skillUse : undefined,
        stored,
      );

      const first = toolItem({
        id: "turn-item:fresh",
        toolName: "Skill",
        input: { skill: "sw-review" },
        output: "Base directory for this skill: /skills/sw-review",
      });
      const once = yield* stamp(first);
      const again = yield* stamp({ ...first, updatedAt: now });
      assert.strictEqual(resolutions, 1);
      assert.deepStrictEqual(
        again.type === "dynamic_tool" ? again.skillUse : undefined,
        once.type === "dynamic_tool" ? once.skillUse : undefined,
      );
    }),
  );

  it.effect("never fails when a resolver throws or fails", () =>
    Effect.gen(function* () {
      const boom = () => {
        throw new Error("boom");
      };
      const stamp = makeSkillUseStamper({
        homeDir: null,
        runContext: () => Effect.sync(boom),
        storedStamp: () => Effect.fail("unreadable"),
        readFacts: () => Effect.sync(boom),
      });
      const viaRegistry = yield* stamp(toolItem({ toolName: "Skill", input: { skill: "a" } }));
      assert.deepStrictEqual(
        viaRegistry.type === "dynamic_tool" ? viaRegistry.skillUse : undefined,
        { name: "a", kind: "skill_tool", path: null, version: null, digest: null },
      );
      const viaPath = yield* stamp(
        toolItem({
          id: "turn-item:path",
          toolName: "Skill",
          input: { skill: "b" },
          output: "Base directory for this skill: /skills/b",
        }),
      );
      assert.strictEqual(
        viaPath.type === "dynamic_tool" ? viaPath.skillUse?.path : undefined,
        "/skills/b/SKILL.md",
      );
    }),
  );

  it.effect("the ingest stamper reads the session folder and the provider's skills", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "skill-stamp-" });
      const content = "---\nname: notes-helper\nversion: 0.3.0\n---\nNotes.\n";
      const { file } = yield* writeSkill(temp, "notes-helper", content);
      const instanceId = ProviderInstanceId.make("copilot");
      const sessionId = ProviderSessionId.make("session:one");
      const projections = {
        getTurnItem: () => Effect.succeed(null),
        getThreadProviderContext: () =>
          Effect.succeed({
            thread: { worktreePath: null },
            providerSessions: [{ id: sessionId, cwd: temp }],
            providerThreads: [],
          }),
      } as unknown as Pick<ProjectionStoreV2Shape, "getTurnItem" | "getThreadProviderContext">;
      const stampIngest = yield* makeIngestSkillUseStamper({
        projections,
        getProviders: Effect.succeed([
          {
            instanceId,
            skills: [],
            workspaceSnapshots: [
              { cwd: temp, skills: [{ name: "notes-helper", path: file, enabled: true }] },
            ],
          },
        ] as never),
      });
      const stamped = yield* stampIngest(
        { providerSessionId: sessionId, providerInstanceId: instanceId, threadId: THREAD },
        toolItem({ toolName: "Using skill: notes-helper", input: { skill: "notes-helper" } }),
      );
      assert.deepStrictEqual(stamped.type === "dynamic_tool" ? stamped.skillUse : undefined, {
        name: "notes-helper",
        kind: "acp_skill",
        path: file,
        version: "0.3.0",
        digest: vskillContentSha(content),
      });
    }),
  );
});

it("matches names exactly first and keeps plugin namespaces apart", () => {
  const skills = [
    { name: "notes", path: "/a/notes/SKILL.md" },
    { name: "notes:notes", path: "/plugins/notes/skills/notes/SKILL.md" },
    { name: "sw-review", path: "/b/sw-review/SKILL.md" },
    { name: "cmd", path: "acp://command/cmd" },
  ];
  assert.strictEqual(findKnownSkill("notes:notes", skills)?.path, skills[1]!.path);
  assert.strictEqual(findKnownSkill("NOTES", skills)?.path, skills[0]!.path);
  assert.strictEqual(findKnownSkill("specweave-umb:sw-review", skills)?.path, skills[2]!.path);
  assert.strictEqual(findKnownSkill("cmd", skills), undefined);
});

it("turns folders, home and relative paths into an absolute SKILL.md", () => {
  const options = { cwd: "/work/app", homeDir: "/home/me" };
  assert.strictEqual(skillFilePath("/s/x/", options), "/s/x/SKILL.md");
  assert.strictEqual(skillFilePath("/s/x/SKILL.md", options), "/s/x/SKILL.md");
  assert.strictEqual(
    skillFilePath("~/.agents/skills/x", options),
    "/home/me/.agents/skills/x/SKILL.md",
  );
  assert.strictEqual(skillFilePath("skills/x/SKILL.md", options), "/work/app/skills/x/SKILL.md");
  assert.strictEqual(skillFilePath("skills/x", { cwd: null, homeDir: null }), null);
  assert.strictEqual(skillFilePath("acp://command/x", options), null);
});

const layerStores = Layer.merge(EventStore.layer, ProjectionStore.layer).pipe(
  Layer.provide(SqlitePersistence.layerMemory),
);
const layerSink = EventSink.layer.pipe(
  Layer.provide(Layer.mergeAll(layerStores, SqlitePersistence.layerMemory)),
);
const layerIngest = Layer.mergeAll(
  layerStores,
  layerSink,
  IdAllocator.layer,
  ProviderEventIngestor.layer.pipe(
    Layer.provide(
      Layer.mergeAll(layerStores, layerSink, IdAllocator.layer, ThreadCommandExecutor.layer),
    ),
  ),
).pipe(Layer.provideMerge(NodeServices.layer));

it.layer(layerIngest)("skillUseStamp in the ingestor", (it) => {
  it.effect("stores the stamp, stamps once and leaves older history unstamped", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const sink = yield* EventSink.EventSinkV2;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const temp = yield* fs.makeTempDirectoryScoped({ prefix: "skill-stamp-" });
      const content = "---\nname: sw-review\nversion: 5.0.0\n---\nReview.\n";
      const { folder, file } = yield* writeSkill(temp, "sw-review", content);

      const instanceId = ProviderInstanceId.make("claude");
      const driver = ProviderDriverKind.make("claudeAgent");
      const projectId = yield* ids.allocate.project({ fixtureName: "skill-stamp" });
      const threadId = yield* ids.allocate.thread({ fixtureName: "skill-stamp", projectId });
      const thread: OrchestrationV2AppThread = {
        createdBy: "user",
        creationSource: "web",
        id: threadId,
        projectId,
        title: "Skill stamp",
        providerInstanceId: instanceId,
        modelSelection: { instanceId, model: "claude-test" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        branchPullRequest: null,
        activeOrderKey: null,
        activeProviderThreadId: null,
        lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
        forkedFrom: null,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      };
      yield* sink.write({
        events: [
          {
            id: yield* ids.allocate.event({ threadId }),
            type: "thread.created",
            threadId,
            occurredAt: now,
            payload: thread,
          },
        ],
      });
      const providerSessionId = yield* ids.allocate.providerSession({
        providerInstanceId: instanceId,
        threadId,
      });
      const ingest = (turnItem: OrchestrationV2TurnItem) =>
        ingestor.ingestNormalized({
          providerSessionId,
          providerInstanceId: instanceId,
          threadId,
          event: { type: "turn_item.updated", driver, turnItem },
        });

      const used = {
        ...toolItem({
          id: "turn-item:skill-stamp:used",
          toolName: "Skill",
          input: { skill: "sw-review" },
          output: `Base directory for this skill: ${folder}`,
        }),
        threadId,
      };
      const first = yield* ingest(used);
      assert.strictEqual(first.length, 1);
      const stored = yield* store.getTurnItem({ threadId, itemId: used.id });
      assert.deepStrictEqual(stored?.type === "dynamic_tool" ? stored.skillUse : undefined, {
        name: "sw-review",
        kind: "skill_tool",
        path: file,
        version: "5.0.0",
        digest: vskillContentSha(content),
      });
      // The same item again changes nothing, so nothing is stored again.
      assert.deepStrictEqual(yield* ingest(used), []);

      // A use stored before stamping existed keeps no version when it is updated.
      const older = { ...used, id: TurnItemId.make("turn-item:skill-stamp:older") };
      yield* sink.write({
        events: [
          {
            id: yield* ids.allocate.event({ threadId }),
            type: "turn-item.updated",
            threadId,
            occurredAt: now,
            payload: older,
          },
        ],
      });
      yield* ingest({ ...older, updatedAt: DateTime.makeUnsafe("2026-12-10T13:00:00.000Z") });
      const kept = yield* store.getTurnItem({ threadId, itemId: older.id });
      assert.strictEqual(kept?.type === "dynamic_tool" ? kept.skillUse : null, undefined);
    }),
  );
});
