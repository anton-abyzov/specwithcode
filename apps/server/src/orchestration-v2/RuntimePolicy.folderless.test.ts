// @effect-diagnostics nodeBuiltinImport:off -- the test checks a real folder on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type ModelSelection,
  type OrchestrationV2AppThread,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import { TEAM_RULES_NONE } from "@specweave-studio/shared/teamRules";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { managedProjectWorkspace } from "../project/ProjectRuntimeRoot.ts";
import type { ProviderInstance } from "../provider/ProviderDriver.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { TeamRules, teamRulesOf } from "../teamRules/TeamRules.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as RuntimePolicy from "./RuntimePolicy.ts";

const projectId = ProjectId.make("project-folderless");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.5",
} satisfies ModelSelection;

const thread = (now: DateTime.Utc): OrchestrationV2AppThread => {
  const id = ThreadId.make("thread:folderless");
  return {
    createdBy: "user",
    creationSource: "web",
    id,
    projectId,
    title: "No folder",
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
};

const policyLayer = RuntimePolicy.layerFromProjectStore.pipe(
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provide(
    Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
      getInstance: () =>
        Effect.succeed({
          snapshot: { getSnapshot: Effect.succeed({}) },
        } as unknown as ProviderInstance),
      listInstances: Effect.succeed([]),
      listUnavailable: Effect.succeed([]),
      streamChanges: Stream.empty,
      subscribeChanges: Effect.never,
    }),
  ),
  Layer.provide(
    Layer.mock(ProjectStore.ProjectStoreV2)({
      get: () =>
        Effect.succeed(
          Option.some({
            projectId,
            title: "No folder",
            workspaceRoot: null,
            defaultModelSelection: null,
            defaultThreadEnvMode: null,
            autoPull: false,
            faviconPath: null,
            projectIcon: null,
            scripts: [],
            createdAt: "2026-12-04T00:00:00.000Z",
            updatedAt: "2026-12-04T00:00:00.000Z",
            deletedAt: null,
          }),
        ),
    }),
  ),
);

it.layer(
  policyLayer.pipe(
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "runtime-policy-folderless-" }),
    ),
    Layer.provideMerge(NodeServices.layer),
  ),
)("RuntimePolicyV2 for a project with no folder", (it) => {
  it.effect("runs its threads in the project's app-managed folder, made on first use", () =>
    Effect.gen(function* () {
      const policy = yield* RuntimePolicy.RuntimePolicyV2;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      const expected = managedProjectWorkspace(baseDir, projectId);
      assert.isFalse(NodeFS.existsSync(expected));
      const resolved = yield* policy
        .resolve({ thread: thread(yield* DateTime.now), modelSelection })
        .pipe(Effect.provideService(TeamRules, teamRulesOf(TEAM_RULES_NONE)));
      assert.equal(resolved.cwd, expected);
      assert.notEqual(resolved.cwd, NodeOS.homedir());
      assert.isTrue(NodeFS.statSync(expected).isDirectory());
      // Only the owner may enter it.
      assert.equal(NodeFS.statSync(expected).mode & 0o077, 0);
    }),
  );
});

it.layer(Layer.merge(policyLayer, NodeServices.layer))(
  "RuntimePolicyV2 without a known data folder",
  (it) => {
    it.effect("refuses the turn instead of running it somewhere else", () =>
      Effect.gen(function* () {
        const policy = yield* RuntimePolicy.RuntimePolicyV2;
        const refused = yield* policy
          .resolve({ thread: thread(yield* DateTime.now), modelSelection })
          .pipe(Effect.provideService(TeamRules, teamRulesOf(TEAM_RULES_NONE)), Effect.flip);
        assert.include(String(refused.cause), "no folder");
      }),
    );
  },
);
