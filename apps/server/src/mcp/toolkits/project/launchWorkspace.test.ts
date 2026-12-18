// @effect-diagnostics nodeBuiltinImport:off - Umbrella and submodule fixtures on disk.
import { projectFixture } from "../../../project/ProjectWorkspace.testkit.ts";
import { afterAll, expect, it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type ServerSettings as ServerSettingsValue,
} from "@specweave-studio/contracts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ServerConfig from "../../../config.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { provider } from "../../../studio/fixtures.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ProjectHandlers from "./handlers.ts";
import {
  emptyThreadFolderLaunch,
  holdsSeparateClones,
  launchPlacement,
  launchWorkspaceDefault,
  readIncrementKind,
  rootPlacementNotice,
} from "./launchWorkspace.ts";
import { ProjectToolkit } from "./tools.ts";

const projectId = ProjectId.make("project");

const withProjectMode = (
  mode: "worktree" | "local" | null,
  patch: Partial<ServerSettingsValue> = {},
): ServerSettingsValue => ({
  ...DEFAULT_SERVER_SETTINGS,
  ...patch,
  projectSettingsFolded: true,
  projectSettingsOverrides: mode === null ? {} : { [projectId]: { defaultThreadEnvMode: mode } },
});

it("only the project's own Use worktrees choice gives a launch a worktree", () => {
  const resolve = (settings: ServerSettingsValue) => resolveProjectSettings(settings, projectId);
  expect(
    launchWorkspaceDefault({
      resolved: resolve(withProjectMode("worktree")),
      currentBranch: "main",
    }),
  ).toEqual({ type: "worktree", baseRef: "main", startFromOrigin: true });
  expect(
    launchWorkspaceDefault({
      resolved: resolve(withProjectMode("worktree", { newWorktreesStartFromOrigin: false })),
      currentBranch: "develop",
    }),
  ).toEqual({ type: "worktree", baseRef: "develop", startFromOrigin: false });
  // Off, unset, an environment-wide worktree default, or no branch: the project root.
  expect(
    launchWorkspaceDefault({ resolved: resolve(withProjectMode("local")), currentBranch: "main" }),
  ).toEqual({ type: "root" });
  expect(
    launchWorkspaceDefault({ resolved: resolve(withProjectMode(null)), currentBranch: "main" }),
  ).toEqual({ type: "root" });
  expect(
    launchWorkspaceDefault({
      resolved: resolve(withProjectMode(null, { defaultThreadEnvMode: "worktree" })),
      currentBranch: "main",
    }),
  ).toEqual({ type: "root" });
  expect(
    launchWorkspaceDefault({ resolved: resolve(withProjectMode("worktree")), currentBranch: null }),
  ).toEqual({ type: "root" });
});

it("keeps worktrees for building work and the project folder for everything else", () => {
  const pick = (input: Partial<Parameters<typeof launchPlacement>[0]>) =>
    launchPlacement({
      incrementRef: undefined,
      incrementKind: undefined,
      taskClass: undefined,
      projectFolderBusy: false,
      ...input,
    });
  const cases: Array<[Partial<Parameters<typeof launchPlacement>[0]>, string, string]> = [
    [{ incrementRef: "new" }, "worktree", "new-increment"],
    [{ incrementRef: " new ", taskClass: "review" }, "worktree", "new-increment"],
    [{ incrementRef: "0007", incrementKind: "feature" }, "worktree", "building-increment"],
    [{ incrementRef: "0007", incrementKind: "fix" }, "worktree", "building-increment"],
    [
      { incrementRef: "0007", incrementKind: "feature", taskClass: "review" },
      "root",
      "non-building-task",
    ],
    [{ incrementKind: "fix", taskClass: "research" }, "root", "non-building-task"],
    [{ incrementKind: "feature" }, "worktree", "building-increment"],
    [{ incrementRef: "0007", incrementKind: "marketing" }, "root", "non-building-increment"],
    [{ incrementRef: "0007", incrementKind: "social-post" }, "root", "non-building-increment"],
    [{ incrementRef: "0007", incrementKind: "owner-task" }, "root", "non-building-increment"],
    [{ incrementRef: "0007", incrementKind: "release" }, "root", "non-building-increment"],
    [{ incrementRef: "none" }, "root", "simple-task"],
    [{ incrementRef: "none", taskClass: "code" }, "root", "simple-task"],
    [{}, "root", "no-increment"],
    [{ taskClass: "code" }, "root", "no-increment"],
    [{ taskClass: "review" }, "root", "non-building-task"],
    [{ taskClass: "research" }, "root", "non-building-task"],
    [{ taskClass: "animation-final" }, "root", "non-building-task"],
    [{ taskClass: "translation" }, "root", "non-building-task"],
    // A busy project folder isolates anything that may edit; readers share it.
    [{ incrementRef: "none", projectFolderBusy: true }, "worktree", "project-folder-busy"],
    [{ projectFolderBusy: true }, "worktree", "project-folder-busy"],
    [{ incrementKind: "social-post", projectFolderBusy: true }, "worktree", "project-folder-busy"],
    [{ taskClass: "animation-draft", projectFolderBusy: true }, "worktree", "project-folder-busy"],
    [{ taskClass: "review", projectFolderBusy: true }, "root", "non-building-task"],
    [{ taskClass: "summary", projectFolderBusy: true }, "root", "non-building-task"],
  ];
  for (const [input, placement, reason] of cases)
    expect({ input, ...pick(input) }).toEqual({ input, placement, reason });
  expect(rootPlacementNotice("new-increment")).toBeUndefined();
  expect(rootPlacementNotice("project-folder-busy")).toBeUndefined();
  expect(rootPlacementNotice("simple-task")).toContain("studio_worktree_handoff");
  // A folder of separate clones may not be a Git repository: the work is launched again.
  expect(rootPlacementNotice("simple-task", { separateClones: true })).not.toContain(
    "studio_worktree_handoff",
  );
  expect(rootPlacementNotice("simple-task", { separateClones: true })).toContain('increment "new"');
});

it("reads an increment's kind as the Board does", async () => {
  const root = makeFolder({});
  const write = (id: string, metadata: unknown) => {
    const folder = NodePath.join(root, ".specweave", "increments", id);
    NodeFS.mkdirSync(folder, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(folder, "metadata.json"), JSON.stringify(metadata));
  };
  write("0001-a", { kind: "social-post" });
  write("0002-b", { type: "feature" });
  write("0003-c", { kind: "fix" });
  write("0004-tiktok-reel", {});
  expect(await readIncrementKind({ root, incrementId: "0001-a" })).toBe("social-post");
  expect(await readIncrementKind({ root, incrementId: "0002-b" })).toBe("feature");
  expect(await readIncrementKind({ root, incrementId: "0003-c" })).toBe("fix");
  // Only structured fields count, never the folder name or title.
  expect(await readIncrementKind({ root, incrementId: "0004-tiktok-reel" })).toBe("feature");
  write("0005-e", { title: "Release pipeline: add signing", tags: ["linkedin"] });
  expect(await readIncrementKind({ root, incrementId: "0005-e" })).toBe("marketing");
  write("0006-f", { title: "LinkedIn OAuth import" });
  expect(await readIncrementKind({ root, incrementId: "0006-f" })).toBe("feature");
  // A missing metadata file reads as a feature.
  expect(await readIncrementKind({ root, incrementId: "0009-missing" })).toBe("feature");
});

it.effect("a coordinator's launch follows the project's Use worktrees switch", () =>
  Effect.gen(function* () {
    const coordinatorId = ThreadId.make("coordinator");
    const instanceId = ProviderInstanceId.make("codex");
    const modelSelection = { instanceId, model: "gpt-5" };
    const trackSelection = {
      instanceId,
      model: "gpt-6.1-sol",
      options: [{ id: "reasoning_effort", value: "medium" }],
    };
    const caller = {
      id: coordinatorId,
      projectId,
      title: "Coordinator",
      branch: null,
      worktreePath: null,
      providerInstanceId: instanceId,
      modelSelection: {
        ...modelSelection,
        options: [{ id: "reasoning_effort", value: "high" }],
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      activeRunId: "active-run",
      lineage: { parentThreadId: null, relationshipToParent: null },
      archivedAt: null,
      deletedAt: null,
    } as unknown as OrchestrationV2ThreadShell;
    let settings = withProjectMode("worktree");
    // A single-repository project with SpecWeave set up, so "new" resolves.
    let workspaceRoot = makeFolder({ ".git": "dir", ".specweave/config.json": "file" });
    let peers: OrchestrationV2ThreadShell[] = [];
    let projectCoordinatorId = coordinatorId;
    const launched: ThreadLaunch.ThreadLaunchInput[] = [];
    const statusReads: string[] = [];
    const dependencies = Layer.mergeAll(
      NodeCrypto.layer,
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment"),
        requestNamespace: "session",
        thread: {
          threadId: coordinatorId,
          providerSessionId: "session",
          providerInstanceId: instanceId,
        },
        client: undefined,
        issuedAt: 0,
        capabilities: new Set(["orchestration" as const]),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        listProjectThreads: () => Effect.sync(() => [caller, ...peers]),
        getThreadShell: () => Effect.succeed(caller),
      }),
      Layer.mock(ThreadLaunch.ThreadLaunchService)({
        launch: (input) => {
          launched.push(input);
          return Effect.succeed({
            threadId: input.threadId,
            projection: { thread: { id: input.threadId, projectId, modelSelection }, runs: [] },
            resumed: false,
          } as unknown as ThreadLaunch.ThreadLaunchResult);
        },
      }),
      Layer.mock(Project.ProjectService)({
        getById: (id) =>
          Effect.succeed(
            Option.some(
              projectFixture(id, {
                workspaceRoot,
                workspaceSettings: {
                  ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
                  coordinatorThreadId: projectCoordinatorId,
                },
              }),
            ),
          ),
      }),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/projects" }),
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.sync(() => settings),
      }),
      Layer.mock(GitVcsDriver.GitVcsDriver)({
        statusDetailsLocal: (cwd) => {
          statusReads.push(cwd);
          return Effect.succeed({
            isRepo: true,
            branch: "feature/base",
          } as GitVcsDriver.GitStatusDetails);
        },
      }),
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.succeed([
          {
            ...provider(instanceId, "codex"),
            models: [modelSelection.model, trackSelection.model].map((slug) => ({
              slug,
              name: slug,
              isCustom: false,
              capabilities: {
                optionDescriptors: [
                  {
                    id: "reasoning_effort",
                    label: "Reasoning effort",
                    type: "select" as const,
                    options: [
                      { id: "medium", label: "Medium" },
                      { id: "high", label: "High", isDefault: true },
                    ],
                  },
                  // The track model offers the Ultracode switch (1506).
                  ...(slug === trackSelection.model
                    ? [{ id: "ultracode", label: "Ultracode", type: "boolean" as const }]
                    : []),
                ],
              },
            })),
          },
        ]),
      }),
      NodeServices.layer,
      ServerConfig.layerTest(process.cwd(), { prefix: "studio-launch-workspace-" }).pipe(
        Layer.provide(NodeServices.layer),
      ),
    );
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(dependencies)),
      ),
    );
    const handle = (params: Parameters<typeof toolkit.handle<"studio_thread_launch">>[1]) =>
      toolkit
        .handle("studio_thread_launch", params)
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(dependencies));
    // "none": this test is about the workspace, and "new" needs SpecWeave set up (1396).
    const base = { title: "Fix", message: "Fix it", modelSelection, increment: "none" } as const;

    // A simple task ("none") starts in the project folder, with a notice why, and reads no git.
    const simple = yield* handle(base);
    expect(launched[0]?.modelSelection).toEqual({
      ...modelSelection,
      options: [{ id: "reasoning_effort", value: "medium" }],
    });
    expect(launched[0]?.workspaceStrategy).toEqual({ type: "root" });
    expect(simple.at(-1)?.result).toMatchObject({
      workspaceNotice: expect.stringContaining("studio_worktree_handoff"),
    });
    // The thread itself reads why it works in the project folder.
    expect(launched[0]?.initialMessage?.text).toContain("this thread works in the project folder");
    expect(statusReads).toEqual([]);

    // A new feature gets today's worktree off the checked-out branch.
    yield* handle({ ...base, increment: "new" });
    expect(launched[1]?.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "feature/base",
      startFromOrigin: true,
    });
    expect(statusReads).toEqual([workspaceRoot]);

    // No increment and no task class is not building work; review and media classes neither.
    yield* handle({ title: "Ask", message: "What does this do?", modelSelection });
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    yield* handle({ ...base, increment: "new", taskClass: "review" });
    expect(launched.pop()?.workspaceStrategy).toMatchObject({ type: "worktree" });
    yield* handle({ ...base, increment: undefined, taskClass: "research" });
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    yield* handle({ ...base, taskClass: "animation-final" });
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });

    // An explicit strategy wins over the selector, either way.
    yield* handle({ ...base, workspaceStrategy: { type: "root" } });
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    yield* handle({
      ...base,
      workspaceStrategy: { type: "worktree", baseRef: "main", startFromOrigin: false },
    });
    expect(launched.pop()?.workspaceStrategy).toMatchObject({ type: "worktree", baseRef: "main" });

    // Another thread running in the project folder: an edit gets a worktree, a review shares it.
    peers = [
      {
        ...caller,
        id: ThreadId.make("busy"),
        activeRunId: "busy-run",
        worktreePath: null,
      } as unknown as OrchestrationV2ThreadShell,
    ];
    yield* handle(base);
    expect(launched.pop()?.workspaceStrategy).toMatchObject({
      type: "worktree",
      baseRef: "feature/base",
    });
    yield* handle({ ...base, taskClass: "review" });
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    // A thread in its own worktree, or one with no run, does not hold the folder.
    peers = [
      { ...peers[0]!, worktreePath: "/elsewhere" },
      { ...peers[0]!, id: ThreadId.make("idle"), activeRunId: null },
    ] as OrchestrationV2ThreadShell[];
    yield* handle(base);
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    // A queued run that has not started yet holds the folder too.
    peers = [{ ...peers[1]!, status: "queued" } as unknown as OrchestrationV2ThreadShell];
    yield* handle(base);
    expect(launched.pop()?.workspaceStrategy).toMatchObject({ type: "worktree" });
    // A thread handed to this machine holds its folder; one running elsewhere or fenced does not.
    const running = { ...peers[0]!, activeRunId: "run" } as unknown as OrchestrationV2ThreadShell;
    peers = [{ ...running, ownerMachineId: "other", executionMachineId: "environment" }] as never;
    yield* handle(base);
    expect(launched.pop()?.workspaceStrategy).toMatchObject({ type: "worktree" });
    peers = [{ ...running, ownerMachineId: "environment", executionMachineId: "other" }] as never;
    yield* handle(base);
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    peers = [
      {
        ...running,
        // Here, so only the fence keeps it from holding the folder.
        ownerMachineId: "other",
        executionMachineId: "environment",
        executionState: "fenced",
      },
    ] as never;
    yield* handle(base);
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    // A provider's own subagent working in the folder holds it, though it has no app run.
    peers = [
      { ...running, activeRunId: null, status: "idle", activityRunStatus: "running" },
    ] as never;
    yield* handle(base);
    expect(launched.pop()?.workspaceStrategy).toMatchObject({ type: "worktree" });
    // A finished run holds nothing, whatever its completion time says.
    peers = [
      {
        ...peers[0]!,
        activeRunId: null,
        status: "completed",
        activityRunStatus: undefined,
        executionState: undefined,
      },
    ] as never;
    yield* handle(base);
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    peers = [];

    // With the switch off the thread starts in the project root without reading git.
    settings = withProjectMode("local");
    const reads = statusReads.length;
    yield* handle({ ...base, increment: "new" });
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    expect(statusReads).toHaveLength(reads);

    // A folder of separate clones: a simple task stays in the project folder...
    settings = withProjectMode("worktree");
    workspaceRoot = makeFolder({
      "repositories/acme/api/.git": "dir",
      ".specweave/config.json": "file",
    });
    yield* handle(base);
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });
    // ...and a new feature starts in its own folder with no repository yet.
    const umbrella = yield* handle({ ...base, increment: "new" });
    expect(launched.pop()?.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "HEAD",
      startFromOrigin: true,
      repositories: [],
    });
    expect(umbrella.at(-1)?.result).toMatchObject({
      workspaceNotice: expect.stringContaining("its own folder on its own branch"),
    });
    // An explicit root still wins there.
    yield* handle({ ...base, increment: "new", workspaceStrategy: { type: "root" } });
    expect(launched.pop()?.workspaceStrategy).toEqual({ type: "root" });

    // An increment that changes the umbrella's child gets a worktree set of it.
    const incrementFolder = NodePath.join(workspaceRoot, ".specweave/increments/0007-multi");
    NodeFS.mkdirSync(incrementFolder, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(incrementFolder, "metadata.json"),
      JSON.stringify({
        id: "0007-multi",
        status: "active",
        repositories: ["repositories/acme/api"],
      }),
    );
    NodeFS.writeFileSync(NodePath.join(incrementFolder, "spec.md"), "# Multi\n");
    const set = yield* handle({ ...base, increment: "0007" });
    expect(launched.at(-1)?.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "feature/base",
      startFromOrigin: true,
      repositories: ["repositories/acme/api"],
    });
    expect(set.at(-1)?.result).toMatchObject({
      workspaceNotice: expect.stringContaining("one folder with a worktree of each"),
    });
    expect(launched.at(-1)?.initialMessage?.text).toContain("SpecWeave planning stays");

    // With task files and no declaration, their owners make the set.
    NodeFS.writeFileSync(
      NodePath.join(incrementFolder, "metadata.json"),
      JSON.stringify({ id: "0007-multi", status: "active" }),
    );
    NodeFS.writeFileSync(
      NodePath.join(incrementFolder, "spec.md"),
      "# Multi\n\n### T-01 One\n- AC: AC-01 | Files: repositories/acme/api/src/a.ts | Test: x\n",
    );
    yield* handle({ ...base, increment: "0007" });
    expect(launched.at(-1)?.workspaceStrategy).toMatchObject({
      repositories: ["repositories/acme/api"],
    });

    // A marketing increment is not building work: it stays in the project folder.
    NodeFS.writeFileSync(
      NodePath.join(incrementFolder, "metadata.json"),
      JSON.stringify({ id: "0007-multi", status: "active", kind: "marketing" }),
    );
    const promo = yield* handle({ ...base, increment: "0007" });
    expect(launched.at(-1)?.workspaceStrategy).toEqual({ type: "root" });
    expect(promo.at(-1)?.result).toMatchObject({
      workspaceNotice: expect.stringContaining("not building work"),
    });
    NodeFS.writeFileSync(
      NodePath.join(incrementFolder, "metadata.json"),
      JSON.stringify({ id: "0007-multi", status: "active", kind: "fix" }),
    );
    yield* handle({ ...base, increment: "0007" });
    expect(launched.at(-1)?.workspaceStrategy).toMatchObject({
      repositories: ["repositories/acme/api"],
    });

    // Use worktrees off: the same launch stays in the project folder.
    settings = withProjectMode("local");
    yield* handle({ ...base, increment: "0007" });
    expect(launched.at(-1)?.workspaceStrategy).toEqual({ type: "root" });

    // A worker inherits its own model as the baseline, but Daily sets the new effort.
    projectCoordinatorId = ThreadId.make("other-coordinator");
    settings = {
      ...withProjectMode("local"),
      projectSettingsOverrides: {
        [projectId]: {
          defaultThreadEnvMode: "local",
          threadModelMode: "tracks",
          modelLanes: { routine: [trackSelection], complex: [] },
        },
      },
    };
    yield* handle({ title: "Daily worker", increment: "none", taskLane: "routine" });
    expect(launched.at(-1)?.routing).toMatchObject({
      baseline: caller.modelSelection,
      moved: true,
    });
    expect(launched.at(-1)?.modelSelection).toEqual(trackSelection);

    // A named model that matches a Daily row with Ultracode on takes it (1506).
    const ultracode = { id: "ultracode", value: true };
    settings = {
      ...settings,
      projectSettingsOverrides: {
        [projectId]: {
          defaultThreadEnvMode: "local",
          threadModelMode: "tracks",
          modelLanes: {
            routine: [{ ...trackSelection, options: [...trackSelection.options, ultracode] }],
            complex: [],
          },
        },
      },
    };
    yield* handle({
      title: "Named worker",
      increment: "none",
      modelSelection: { instanceId, model: trackSelection.model },
    });
    expect(launched.at(-1)?.modelSelection.options).toContainEqual(ultracode);
  }),
);

const folders: string[] = [];
function makeFolder(entries: Record<string, "dir" | "file">): string {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "launch-workspace-"));
  folders.push(root);
  for (const [path, kind] of Object.entries(entries)) {
    const full = NodePath.join(root, path);
    if (kind === "dir") NodeFS.mkdirSync(full, { recursive: true });
    else {
      NodeFS.mkdirSync(NodePath.dirname(full), { recursive: true });
      NodeFS.writeFileSync(full, "gitdir: elsewhere\n");
    }
  }
  return root;
}
afterAll(() => {
  for (const folder of folders) NodeFS.rmSync(folder, { recursive: true, force: true });
});

it("counts separate clones but not submodules or worktrees", async () => {
  expect(await holdsSeparateClones(makeFolder({ ".git": "dir", "src/index.ts": "file" }))).toBe(
    false,
  );
  expect(
    await holdsSeparateClones(
      makeFolder({ ".git": "dir", ".gitmodules": "file", "vendor-lib/.git": "file" }),
    ),
  ).toBe(false);
  expect(
    await holdsSeparateClones(
      makeFolder({
        ".git": "dir",
        "repositories/acme/api/.git": "dir",
        "repositories/acme/web/.git": "dir",
      }),
    ),
  ).toBe(true);
  expect(await holdsSeparateClones("/does/not/exist")).toBe(false);
});

it("gives an empty thread folder only to a folder of separate clones", async () => {
  const umbrella = makeFolder({ ".git": "dir", "repositories/acme/api/.git": "dir" });
  const single = makeFolder({ ".git": "dir" });
  const worktree = { type: "worktree", baseRef: "main" } as const;
  const project = (workspaceRoot: string) => ({ id: workspaceRoot, workspaceRoot });
  const empty = await emptyThreadFolderLaunch(worktree, project(umbrella));
  expect(empty.workspaceStrategy).toEqual({ ...worktree, repositories: [] });
  expect(empty.notice).toContain("studio_worktree_add_repository");
  expect(empty.notice).toContain("Do not edit or commit in the project folder's clones");
  expect(empty.notice).toContain("- api: repositories/acme/api (no remote, no branch checked out)");
  expect(empty.notice).toContain(umbrella);
  // One repository with no clones inside keeps its single worktree, even with an empty list.
  expect(await emptyThreadFolderLaunch({ ...worktree, repositories: [] }, project(single))).toEqual(
    { workspaceStrategy: worktree, notice: null },
  );
  // A named repository, a named set and root are left as they came.
  for (const strategy of [
    { ...worktree, repository: "repositories/acme/api" },
    { ...worktree, repositories: ["."] },
    { type: "root" },
  ] as const)
    expect(await emptyThreadFolderLaunch(strategy, project(umbrella))).toEqual({
      workspaceStrategy: strategy,
      notice: null,
    });
});

/** An umbrella whose clones under `committed` are real repositories with one commit. */
function makeUmbrella(committed: ReadonlyArray<string>, fresh: ReadonlyArray<string> = []): string {
  const root = makeFolder({
    ".git": "dir",
    ...Object.fromEntries(fresh.map((path) => [`${path}/.git`, "dir" as const])),
  });
  for (const path of committed) {
    const folder = NodePath.join(root, path);
    NodeFS.mkdirSync(folder, { recursive: true });
    const git = (...args: ReadonlyArray<string>) =>
      NodeChildProcess.execFileSync(
        "git",
        ["-C", folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
        { stdio: "ignore" },
      );
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "init");
  }
  return root;
}

it("starts with the repositories the task names by path, and says why", async () => {
  const umbrella = makeUmbrella(
    ["repositories/acme/api", "repositories/acme/api-dev", "repositories/acme/web"],
    ["repositories/acme/fresh"],
  );
  const worktree = { type: "worktree", baseRef: "main" } as const;
  const project = { id: umbrella, workspaceRoot: umbrella };
  const named = await emptyThreadFolderLaunch(
    worktree,
    project,
    "Fix repositories/acme/api/src/a.ts. Persi and web need nothing.",
  );
  expect(named.workspaceStrategy).toEqual({ ...worktree, repositories: ["repositories/acme/api"] });
  expect(named.notice).toContain(
    "It starts with a worktree of api (repositories/acme/api), because its task names repositories/acme/api/src/a.ts.",
  );
  expect(named.notice).toContain("Before changing any other repository, add it");
  // A path written on another machine, and a name in backticks.
  const remote = await emptyThreadFolderLaunch(
    worktree,
    project,
    "See /home/other/umb/repositories/acme/web/x.ts and `api-dev`",
  );
  expect(remote.workspaceStrategy).toEqual({
    ...worktree,
    repositories: ["repositories/acme/web", "repositories/acme/api-dev"],
  });
  expect(remote.notice).toContain(
    "web (repositories/acme/web, named as /home/other/umb/repositories/acme/web/x.ts)",
  );
  // A repository this machine has not cloned is not picked and does not fail the launch.
  const missing = await emptyThreadFolderLaunch(
    worktree,
    project,
    "Fix repositories/acme/billing/a.ts",
  );
  expect(missing.workspaceStrategy).toEqual({ ...worktree, repositories: [] });
  expect(missing.notice).toContain("with no repository yet");
  // A clone with no commit cannot give a worktree: it is named in the notice, not picked.
  const fresh = await emptyThreadFolderLaunch(
    worktree,
    project,
    "Fix repositories/acme/fresh/a.ts and repositories/acme/web/b.ts",
  );
  expect(fresh.workspaceStrategy).toEqual({ ...worktree, repositories: ["repositories/acme/web"] });
  expect(fresh.notice).toContain(
    "Its task also names fresh, which has no commit to start a worktree from, so it was not added.",
  );
});
