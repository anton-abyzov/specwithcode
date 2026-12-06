import { projectFixture } from "../../../project/ProjectWorkspace.testkit.ts";
import { describe, expect, it } from "@effect/vitest";
import {
  AuthSessionId,
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EnvironmentId,
  type ModelSelection,
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as EnvironmentAuth from "../../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../../config.ts";
import { nodePath as NodePath } from "../../../nodePath.ts";
import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import * as WorkGrants from "../../../fleet/WorkGrants.ts";
import { workerClientName } from "../../../fleet/workerGrantMint.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as OrchestratorHandlers from "../orchestrator/handlers.ts";
import { OrchestratorToolkit } from "../orchestrator/tools.ts";
import * as ProjectHandlers from "./handlers.ts";
import { ProjectToolkit } from "./tools.ts";
import * as ThreadSearch from "../../../orchestration-v2/ThreadSearch.ts";
import * as ProjectPlans from "../../../project/ProjectPlanService.ts";
import * as ProjectWorkspace from "../../../project/ProjectWorkspaceService.ts";
import * as ScheduledTasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as ProjectMemoryHandlers from "../projectMemory/handlers.ts";
import { ProjectMemoryToolkit } from "../projectMemory/tools.ts";
import * as ProjectPlanHandlers from "../projectPlan/handlers.ts";
import { ProjectPlanToolkit } from "../projectPlan/tools.ts";
import * as ThreadHandlers from "../thread/handlers.ts";
import { ThreadToolkit } from "../thread/tools.ts";
import { PERSONAL_ASSISTANT_PRIVATE_MESSAGE } from "@specweave-studio/shared/personalAssistant";

/**
 * The worker side of a grant: M4MAX (the coordinator) launches on this
 * machine (M3) through its worker grant, and the threads it starts here act
 * under the same grant.
 */
const HERE = EnvironmentId.make("env-m3");
const M4 = EnvironmentId.make("env-m4");
const M1 = EnvironmentId.make("env-m1");
const codex = ProviderInstanceId.make("codex");
const claude = ProviderInstanceId.make("claude");
const linkedProject = ProjectId.make("linked");
const otherProject = ProjectId.make("unlinked");
const householdProject = ProjectId.make("example-household");
const selection = (instanceId: ProviderInstanceId): ModelSelection =>
  ({ instanceId, model: "model" }) as ModelSelection;

const projects = new Map([
  [
    linkedProject as string,
    projectFixture(linkedProject, {
      title: "Linked",
      defaultModelSelection: selection(codex),
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        logicalProject: {
          id: "shared",
          title: "Shared",
          coordinatorId: "coordinator",
          members: [
            {
              environmentId: M4,
              projectId: ProjectId.make("m4-project"),
              coordinatorThreadId: ThreadId.make("c"),
            },
            {
              environmentId: HERE,
              projectId: linkedProject,
              coordinatorThreadId: ThreadId.make("c"),
            },
          ],
        },
      },
    }),
  ],
  [
    otherProject as string,
    projectFixture(otherProject, {
      title: "Private",
      defaultModelSelection: selection(codex),
      workspaceSettings: {
        ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
        goal: "A goal saved for every chat",
        instructions: "Instructions saved for every chat",
      },
    }),
  ],
  [
    householdProject as string,
    projectFixture(householdProject, {
      title: "Example Household",
      workspaceRoot: "/fixtures/example-household",
      defaultModelSelection: selection(codex),
      workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, kind: "personal" },
    }),
  ],
]);

const workerSession = (coordinator: EnvironmentId) => ({
  sessionId: AuthSessionId.make(`session-${coordinator}`),
  principal: { kind: "coordinator", environmentId: coordinator },
  subject: EnvironmentAuth.MCP_CLIENT_SUBJECT,
  client: { label: workerClientName(coordinator), deviceType: "bot" },
});

const setup = (input: {
  readonly prefix: string;
  /** Coordinators whose grants already existed when this version first ran. */
  readonly legacy?: ReadonlyArray<EnvironmentId>;
}) => {
  const shells = new Map<string, OrchestrationV2ThreadShell>();
  const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
  const revoked: Array<string> = [];
  const reached: Array<string> = [];
  const reach = (threadId: string) =>
    Effect.sync(() => reached.push(threadId)).pipe(
      Effect.andThen(
        Effect.fail(new OrchestratorMcpFailure({ code: "invalid_request", message: "reached" })),
      ),
    );
  const live = [...(input.legacy ?? [])].map(workerSession);
  const config = ServerConfig.layerTest(process.cwd(), { prefix: input.prefix }).pipe(
    Layer.provide(NodeServices.layer),
  );
  const base = Layer.mergeAll(
    NodeCrypto.layer,
    NodeServices.layer,
    config,
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({
      setPrincipalRevoked: (principal, isRevoked) =>
        Effect.sync(() => {
          if (isRevoked && principal.kind === "coordinator")
            revoked.push(`session-${principal.environmentId}`);
        }),
      listSessions: () => Effect.succeed(live as never),
      revokeSession: (sessionId) =>
        Effect.sync(() => revoked.push(sessionId)).pipe(Effect.as(true)),
    }),
  );
  const layer = WorkGrants.layer.pipe(Layer.provideMerge(base));
  const services = (
    scope: McpInvocationContext.McpInvocationScope,
    grants: WorkGrants.WorkGrantsShape,
    serverConfig: ServerConfig.ServerConfig["Service"],
  ) =>
    Layer.mergeAll(
      NodeCrypto.layer,
      NodeServices.layer,
      Layer.succeed(ServerConfig.ServerConfig, serverConfig),
      Layer.succeed(WorkGrants.WorkGrants, grants),
      Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(shells.get(id) ?? null),
        getProjectThreadRecords: ({ threadId }) => reach(threadId) as never,
      }),
      Layer.mock(ThreadSearch.ThreadSearch)({
        search: () =>
          Effect.succeed({
            matches: [...shells.values()].map((shell) => ({
              threadId: shell.id,
              projectId: shell.projectId,
              source: "user" as const,
              snippet: "groceries",
              messageCreatedAt: null,
            })),
          } as never),
      }),
      Layer.mock(ProjectWorkspace.ProjectWorkspaceService)({
        readMemory: ({ projectId }) => reach(`memory:${projectId}`) as never,
      }),
      Layer.mock(ProjectPlans.ProjectPlanService)({
        read: ({ projectId }) => reach(`plan:${projectId}`) as never,
      }),
      Layer.mock(ScheduledTasks.ScheduledTaskService)({}),
      Layer.mock(ThreadLaunch.ThreadLaunchService)({
        launch: (launch) => {
          launched.push(launch);
          return Effect.succeed({
            threadId: launch.threadId,
            projection: {
              thread: {
                id: launch.threadId,
                projectId: launch.projectId,
                modelSelection: launch.modelSelection,
              },
              runs: [],
            },
            resumed: false,
          } as unknown as ThreadLaunch.ThreadLaunchResult);
        },
      }),
      Layer.mock(Project.ProjectService)({
        getById: (id) => Effect.succeed(Option.fromNullishOr(projects.get(id))),
        snapshot: Effect.succeed({
          projects: [...projects.values()],
          updatedAt: "2026-10-09T00:00:00Z",
        }),
      }),
      // A call the guards let through reaches the service, which records it.
      Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
        capabilities: () =>
          Effect.succeed({
            parentThreadId: null,
            inheritedProviderInstanceId: null,
            inheritedModel: null,
            runtimeMode: "full-access",
            interactionMode: "default",
            providers: [],
            features: {
              appOwnedSubagents: true,
              asyncPolling: true,
              cancellation: true,
              batchThreadCreation: true,
              threadManagement: true,
              incrementalThreadRead: true,
              scheduledTasks: true,
              maxBatchThreads: 8,
            },
          } as never),
        readThread: (_scope, input) => reach(input.threadId),
        sendToThread: (_scope, input) => reach(input.threadId),
        interruptThread: (_scope, input) => reach(input.threadId),
      }),
      Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
        // "unlinked" stands in for this machine's "No project" folder.
        isScratch: (projectId) => Effect.succeed(projectId === otherProject),
        namedProjectsRoot: "/projects",
        suggestedProjectsRoot: "/projects",
        // A parent that already is a project here, and one that is not.
        previewNamedProject: ({ parentPath }) =>
          Effect.succeed(
            Option.some({
              kind:
                parentPath === NodePath.resolve("/fictional/existing")
                  ? ("uses" as const)
                  : ("creates" as const),
              path:
                parentPath === NodePath.resolve("/fictional/existing")
                  ? parentPath
                  : `${parentPath}/widgets`,
            }),
          ),
        createNamedProject: ({ parentPath }) =>
          Effect.sync(() => reached.push(`create:${parentPath}`)).pipe(
            Effect.andThen(
              Effect.fail(
                new OrchestratorMcpFailure({ code: "invalid_request", message: "reached" }),
              ),
            ),
          ) as never,
      }),
      Layer.mock(GitVcsDriver.GitVcsDriver)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
      Layer.succeed(RemoteWorkers.RemoteWorkers, {
        ...(RemoteWorkers.RemoteWorkers.defaultValue() as RemoteWorkers.RemoteWorkersShape),
        machineLabels: Effect.succeed(new Map([[M4 as string, "M4MAX"]])),
      }),
    );
  const clientScope = (coordinator: EnvironmentId): McpInvocationContext.McpInvocationScope => ({
    environmentId: HERE,
    requestNamespace: `client:${coordinator}`,
    thread: undefined,
    client: {
      sessionId: `session-${coordinator}`,
      principal: { kind: "coordinator", environmentId: coordinator },
      label: workerClientName(coordinator),
      access: "full-access",
    },
    issuedAt: 0,
    capabilities: new Set(["orchestration" as const]),
  });
  const threadScope = (threadId: ThreadId): McpInvocationContext.McpInvocationScope => ({
    environmentId: HERE,
    requestNamespace: `thread:${threadId}`,
    thread: { threadId, providerSessionId: "session", providerInstanceId: codex },
    client: undefined,
    issuedAt: 0,
    capabilities: new Set(["orchestration" as const]),
  });
  const call = (
    tool: string,
    scope: McpInvocationContext.McpInvocationScope,
    params: Record<string, unknown>,
  ) =>
    Effect.gen(function* () {
      const deps = services(scope, yield* WorkGrants.WorkGrants, yield* ServerConfig.ServerConfig);
      const toolkit = yield* ProjectToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(Layer.provide(deps)),
        ),
      );
      const result = yield* toolkit
        .handle(tool as never, params as never)
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(deps));
      return result.at(-1)?.result as unknown as Record<string, unknown>;
    });
  const launch = (
    scope: McpInvocationContext.McpInvocationScope,
    params: Record<string, unknown>,
  ) => call("studio_thread_launch", scope, params);
  const callThread = (
    tool: "studio_thread_read" | "studio_thread_send" | "studio_thread_interrupt",
    scope: McpInvocationContext.McpInvocationScope,
    params: Record<string, unknown>,
  ) =>
    Effect.gen(function* () {
      const deps = services(scope, yield* WorkGrants.WorkGrants, yield* ServerConfig.ServerConfig);
      const toolkit = yield* OrchestratorToolkit.pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(OrchestratorHandlers.layer).pipe(Layer.provide(deps)),
        ),
      );
      const result = yield* toolkit
        .handle(tool, params as never)
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(deps));
      return result.at(-1)?.result as unknown as Record<string, unknown>;
    });
  // Any other toolkit's tool, through the same declared access.
  const callTool = (
    which: "thread" | "memory" | "plan",
    tool: string,
    scope: McpInvocationContext.McpInvocationScope,
    params: Record<string, unknown>,
  ) =>
    Effect.gen(function* () {
      const deps = services(scope, yield* WorkGrants.WorkGrants, yield* ServerConfig.ServerConfig);
      const handled =
        which === "thread"
          ? ThreadToolkit.pipe(
              Effect.provide(
                McpToolAccess.HandlersLayer.layer(ThreadHandlers.layer).pipe(Layer.provide(deps)),
              ),
              Effect.map((toolkit) => toolkit.handle(tool as never, params as never)),
            )
          : which === "memory"
            ? ProjectMemoryToolkit.pipe(
                Effect.provide(
                  McpToolAccess.HandlersLayer.layer(ProjectMemoryHandlers.layer).pipe(
                    Layer.provide(deps),
                  ),
                ),
                Effect.map((toolkit) => toolkit.handle(tool as never, params as never)),
              )
            : ProjectPlanToolkit.pipe(
                Effect.provide(
                  McpToolAccess.HandlersLayer.layer(ProjectPlanHandlers.layer).pipe(
                    Layer.provide(deps),
                  ),
                ),
                Effect.map((toolkit) => toolkit.handle(tool as never, params as never)),
              );
      const result = yield* (yield* handled).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.provide(deps),
      );
      return result.at(-1)?.result as unknown as Record<string, unknown>;
    });
  const origins = WorkGrants.WorkGrants.pipe(Effect.flatMap((service) => service.origins));
  const workGrants = <A, E>(use: (service: WorkGrants.WorkGrantsShape) => Effect.Effect<A, E>) =>
    WorkGrants.WorkGrants.pipe(Effect.flatMap(use));
  const addThread = (id: ThreadId, projectId: ProjectId, instanceId: ProviderInstanceId) =>
    shells.set(id, {
      id,
      projectId,
      providerInstanceId: instanceId,
      modelSelection: selection(instanceId),
      runtimeMode: "full-access",
      interactionMode: "default",
      activeRunId: "run",
      archivedAt: null,
      deletedAt: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: id },
    } as unknown as OrchestrationV2ThreadShell);
  return {
    layer,
    call,
    launch,
    callThread,
    callTool,
    clientScope,
    threadScope,
    launched,
    reached,
    revoked,
    origins,
    workGrants,
    addThread,
  };
};

describe("work started here by another machine", () => {
  it.live("refuses a launch whose path already passed through this machine", () => {
    const world = setup({ prefix: "studio-work-grant-cycle-" });
    return Effect.gen(function* () {
      const refused = yield* world.launch(world.clientScope(M4), {
        title: "Loop",
        projectId: linkedProject,
        message: "go",
        delegation: { path: [HERE, M4], hops: 2 },
      });
      expect(refused).toMatchObject({ code: "delegation_cycle" });
      expect(String(refused.message)).toContain("this machine → M4MAX → this machine");
      expect(world.launched).toHaveLength(0);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("shows the sending machine's originHint on the badge, as display text only", () => {
    const world = setup({ prefix: "studio-work-grant-origin-hint-" });
    return Effect.gen(function* () {
      const started = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: linkedProject,
        message: "go",
        delegation: { path: [M4], hops: 1 },
        originHint: { clientLabel: " Grok ", parentThreadId: "m4-thread" },
      });
      expect(started).toMatchObject({ projectId: linkedProject });
      expect(world.launched.at(-1)?.origin).toEqual({
        kind: "fleet_machine",
        label: "Grok",
        machineLabel: "M4MAX",
        environmentId: M4,
        parentThreadRef: { environmentId: M4, threadId: "m4-thread" },
      });
      // A thread here cannot pass one on as if it came from that machine.
      const workerThread = ThreadId.make(String(started.threadId));
      world.addThread(workerThread, linkedProject, codex);
      yield* world.launch(world.threadScope(workerThread), {
        title: "Child",
        projectId: linkedProject,
        message: "go",
        originHint: { clientLabel: "Fake" },
      });
      expect(world.launched.at(-1)?.origin).toEqual({
        kind: "fleet_machine",
        label: "SpecWithCode",
        machineLabel: "M4MAX",
        environmentId: M4,
      });
    }).pipe(Effect.provide(world.layer));
  });

  it.live("starts linked work, records where it came from, and passes it to its threads", () => {
    const world = setup({ prefix: "studio-work-grant-origin-" });
    return Effect.gen(function* () {
      const started = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: linkedProject,
        message: "go",
        delegation: { path: [M4], hops: 1 },
      });
      expect(started).toMatchObject({ projectId: linkedProject, delegationChecked: true });
      const workerThread = ThreadId.make(String(started.threadId));
      expect(yield* world.origins).toMatchObject([
        { threadId: workerThread, coordinatorEnvironmentId: M4, path: [M4], hops: 1 },
      ]);

      // A thread started by M4MAX's work launches here: same grant, same origin.
      world.addThread(workerThread, linkedProject, codex);
      const child = yield* world.launch(world.threadScope(workerThread), {
        title: "Child",
        projectId: linkedProject,
        message: "go",
      });
      expect(child).toMatchObject({ projectId: linkedProject });
      expect((yield* world.origins).map((origin) => origin.threadId)).toContain(child.threadId);
      // ...but never in a project outside that grant.
      const outside = yield* world.launch(world.threadScope(workerThread), {
        title: "Elsewhere",
        projectId: otherProject,
        message: "go",
      });
      expect(outside).toMatchObject({ code: "outside_grant_scope" });
    }).pipe(Effect.provide(world.layer));
  });

  it.live("keeps a new coordinator to linked projects and the sign-ins it may use", () => {
    const world = setup({ prefix: "studio-work-grant-scope-" });
    return Effect.gen(function* () {
      const outside = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: otherProject,
        message: "go",
      });
      expect(outside).toMatchObject({ code: "outside_grant_scope" });
      expect(String(outside.message)).toContain("not linked to M4MAX");

      yield* world.workGrants((grants) =>
        grants.update({
          coordinatorEnvironmentId: M4,
          accounts: { kind: "listed", instanceIds: [claude] },
        }),
      );
      const wrongAccount = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: linkedProject,
        message: "go",
      });
      expect(wrongAccount).toMatchObject({ code: "account_not_allowed" });
      expect(String(wrongAccount.message)).toContain("claude");
      const rightAccount = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: linkedProject,
        message: "go",
        modelSelection: selection(claude),
      });
      expect(rightAccount).toMatchObject({ projectId: linkedProject });

      yield* world.workGrants((grants) =>
        grants.update({ coordinatorEnvironmentId: M4, owner: "other" }),
      );
      const otherPerson = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: linkedProject,
        message: "go",
        modelSelection: selection(claude),
      });
      // Marking it another person's machine withdraws every sign-in.
      expect(otherPerson).toMatchObject({ code: "account_not_allowed" });
      expect(world.launched).toHaveLength(1);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("lets only a grant covering every project clone or register projects here", () => {
    const world = setup({ prefix: "studio-work-grant-add-project-" });
    return Effect.gen(function* () {
      // A machine allowed after the update starts scoped to linked projects.
      const clone = yield* world.call("studio_project_clone", world.clientScope(M4), {
        remoteUrl: "git@example.com:o/w.git",
        destinationPath: "~/widgets",
      });
      expect(clone).toMatchObject({ code: "outside_grant_scope" });
      const create = yield* world.call("studio_project_create", world.clientScope(M4), {
        title: "Widgets",
        workspaceRoot: "/fictional/widgets",
      });
      expect(create).toMatchObject({ code: "outside_grant_scope" });
      expect(String(create.message)).toContain("cannot add projects here");
    }).pipe(Effect.provide(world.layer));
  });

  it.live("keeps scripts, new folders and other sign-ins off a project it registers", () => {
    // A grant from before scopes covers every project, so it may register one.
    const world = setup({ prefix: "studio-work-grant-create-fields-", legacy: [M4] });
    return Effect.gen(function* () {
      const base = { title: "Widgets", workspaceRoot: "/fictional/widgets" };
      for (const extra of [
        {
          scripts: [
            {
              id: "setup",
              name: "Setup",
              command: "make",
              icon: "play",
              runOnWorktreeCreate: true,
            },
          ],
        },
        { createWorkspaceRootIfMissing: true },
      ]) {
        const refused = yield* world.call("studio_project_create", world.clientScope(M4), {
          ...base,
          ...extra,
        });
        expect(refused, Object.keys(extra)[0]).toMatchObject({ code: "outside_grant_scope" });
        expect(String(refused.message)).toContain("only its user sets them");
      }
      yield* world.workGrants((grants) =>
        grants.update({
          coordinatorEnvironmentId: M4,
          accounts: { kind: "listed", instanceIds: [claude] },
        }),
      );
      const wrongAccount = yield* world.call("studio_project_create", world.clientScope(M4), {
        ...base,
        defaultModelSelection: selection(codex),
      });
      expect(wrongAccount).toMatchObject({ code: "account_not_allowed" });
    }).pipe(Effect.provide(world.layer));
  });

  it.live("lets a full grant choose the parent folder but keeps GitHub publishing off", () => {
    const world = setup({ prefix: "studio-work-grant-create-parent-github-", legacy: [M4] });
    return Effect.gen(function* () {
      for (const extra of [{ github: true }, { github: { account: "fictional-org" } }]) {
        const refused = yield* world.call("studio_project_create", world.clientScope(M4), {
          title: "Widgets",
          ...extra,
        });
        expect(refused, JSON.stringify(extra)).toMatchObject({ code: "outside_grant_scope" });
        expect(String(refused.message)).toContain("only its user does it");
      }
      // A new folder under the parent reaches the create, which applies its own
      // denied-folder checks (ManagedProjectFolders.test.ts).
      const created = yield* world.call("studio_project_create", world.clientScope(M4), {
        title: "Widgets",
        parentPath: "/fictional/parent",
      });
      expect(created).toMatchObject({ message: "reached" });
      expect(world.reached).toContain(`create:${NodePath.resolve("/fictional/parent")}`);
      // A parent that already is a project here is not handed over.
      const existing = yield* world.call("studio_project_create", world.clientScope(M4), {
        title: "Widgets",
        parentPath: "/fictional/existing",
      });
      expect(existing).toMatchObject({ code: "outside_grant_scope" });
      expect(String(existing.message)).toContain("workspaceRoot");
      expect(world.reached).not.toContain(`create:${NodePath.resolve("/fictional/existing")}`);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("tells the coordinator which projects its grant here covers", () => {
    const world = setup({ prefix: "studio-work-grant-capabilities-" });
    return Effect.gen(function* () {
      const scoped = yield* world.callThread(
        "orchestrator_capabilities" as never,
        world.clientScope(M4),
        {},
      );
      expect(scoped).toMatchObject({ grantProjects: "linked" });
      yield* world.workGrants((grants) =>
        grants.update({ coordinatorEnvironmentId: M4, projects: { kind: "all" } }),
      );
      const everything = yield* world.callThread(
        "orchestrator_capabilities" as never,
        world.clientScope(M4),
        {},
      );
      expect(everything).toMatchObject({ grantProjects: "all" });
    }).pipe(Effect.provide(world.layer));
  });

  it.live("lets a grant from before scopes keep working unchanged", () => {
    const world = setup({ prefix: "studio-work-grant-legacy-", legacy: [M4] });
    return Effect.gen(function* () {
      const started = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: otherProject,
        message: "go",
      });
      expect(started).toMatchObject({ projectId: otherProject });
      // A machine allowed after the update starts scoped to linked projects.
      const fresh = yield* world.launch(world.clientScope(M1), {
        title: "Fix",
        projectId: otherProject,
        message: "go",
      });
      expect(fresh).toMatchObject({ code: "outside_grant_scope" });
    }).pipe(Effect.provide(world.layer));
  });

  it.live("refuses more hops than another person's grant allows", () => {
    const world = setup({ prefix: "studio-work-grant-hops-" });
    return Effect.gen(function* () {
      yield* world.launch(world.clientScope(M4), { title: "Seed", projectId: linkedProject });
      yield* world.workGrants((grants) =>
        grants.update({ coordinatorEnvironmentId: M4, owner: "other", accounts: { kind: "all" } }),
      );
      const refused = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: linkedProject,
        message: "go",
        delegation: { path: [M1, M4], hops: 2 },
      });
      expect(refused).toMatchObject({ code: "delegation_limit" });
      expect(String(refused.message)).toContain("env-m1 → M4MAX");
    }).pipe(Effect.provide(world.layer));
  });

  it.live("revokes at once and keeps the revoke when the machine allows itself again", () => {
    const world = setup({ prefix: "studio-work-grant-revoke-", legacy: [M4] });
    return Effect.gen(function* () {
      const revoked = yield* world.workGrants((grants) => grants.revoke(M4));
      expect(revoked.revokedAt).not.toBeNull();
      expect(Date.parse(revoked.interruptAt!) - Date.parse(revoked.revokedAt!)).toBe(120_000);
      expect(world.revoked).toEqual([`session-${M4}`]);
      // A grant minted after the revoke is refused too, until this machine restores it.
      const refused = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: otherProject,
        message: "go",
      });
      expect(refused).toMatchObject({ code: "machine_not_authorized" });
      yield* world.workGrants((grants) => grants.restore(M4));
      const again = yield* world.launch(world.clientScope(M4), {
        title: "Fix",
        projectId: otherProject,
        message: "go",
      });
      expect(again).toMatchObject({ projectId: otherProject });
    }).pipe(Effect.provide(world.layer));
  });
  it.live("keeps a project's saved models to the grant's projects and sign-ins", () => {
    const world = setup({ prefix: "studio-work-grant-project-model-" });
    const fix = ThreadId.make("linked-fix");
    world.addThread(fix, linkedProject, codex);
    return Effect.gen(function* () {
      // M4MAX's first call here makes its grant; its work then started this thread.
      yield* world.call("studio_project_list", world.clientScope(M4), {});
      yield* world.workGrants((service) =>
        service.recordOrigin(fix, { coordinatorEnvironmentId: M4, path: [M4], hops: 1 }),
      );
      yield* world.workGrants((grants) =>
        grants.update({
          coordinatorEnvironmentId: M4,
          accounts: { kind: "listed", instanceIds: [claude] },
        }),
      );
      const scope = world.threadScope(fix);
      // No approval card about a project the grant does not cover.
      const outside = yield* world.call("studio_project_request", scope, {
        action: "change_model",
        projectId: otherProject,
        role: "threads",
        modelSelection: selection(claude),
        reason: "Faster.",
      });
      expect(outside).toMatchObject({ code: "outside_grant_scope" });
      // Nor one that asks the person for a sign-in the grant does not allow.
      const wrongAccount = yield* world.call("studio_project_request", scope, {
        action: "change_model",
        role: "threads",
        modelSelection: selection(codex),
        reason: "Faster.",
      });
      expect(wrongAccount).toMatchObject({ code: "account_not_allowed" });
      // A first model set directly keeps to the allowed sign-ins as well.
      const first = yield* world.call("studio_project_update", scope, {
        projectId: linkedProject,
        workspaceSettings: { expectedRevision: 0, coordinatorModelSelection: selection(codex) },
      });
      expect(first).toMatchObject({ code: "account_not_allowed" });
    }).pipe(Effect.provide(world.layer));
  });
});

describe("a personal assistant here, seen by another machine's work", () => {
  const localScope: McpInvocationContext.McpInvocationScope = {
    environmentId: HERE,
    requestNamespace: "client:example-desktop",
    thread: undefined,
    client: {
      sessionId: "session-example-desktop",
      principal: { kind: "device", id: "example-desktop" },
      label: "Example Desktop",
      access: "full-access",
    },
    issuedAt: 0,
    capabilities: new Set(["orchestration" as const]),
  };

  it.live("refuses personal creation by remote work before returning private state", () => {
    const world = setup({ prefix: "studio-work-grant-personal-create-", legacy: [M4] });
    return Effect.gen(function* () {
      const started = yield* world.launch(world.clientScope(M4), {
        title: "Remote work",
        projectId: linkedProject,
        message: "go",
        delegation: { path: [M4], hops: 1 },
      });
      expect(started).toMatchObject({ projectId: linkedProject });
      const workerThread = ThreadId.make(String(started.threadId));
      world.addThread(workerThread, linkedProject, codex);
      for (const scope of [world.clientScope(M4), world.threadScope(workerThread)]) {
        for (const params of [
          { title: "Second Persi", kind: "personal" },
          { title: "Second Persi", kind: "personal", workspaceRoot: "/fictional/assistant" },
        ]) {
          const refused = yield* world.call("studio_project_create", scope, params);
          expect(refused).toMatchObject({ code: "outside_grant_scope" });
          expect(String(refused.message)).toContain(PERSONAL_ASSISTANT_PRIVATE_MESSAGE);
          expect(refused).not.toHaveProperty("workspaceRoot");
          expect(refused).not.toHaveProperty("workspaceSettings");
        }
      }
    }).pipe(Effect.provide(world.layer));
  });

  it.live("hides it from a grant covering every project and refuses reading it", () => {
    // A grant from before scopes covers every project here.
    const world = setup({ prefix: "studio-work-grant-personal-project-", legacy: [M4] });
    return Effect.gen(function* () {
      const listed = yield* world.call("studio_project_list", world.clientScope(M4), {});
      const ids = (listed.projects as ReadonlyArray<{ id: string }>).map((project) => project.id);
      expect(ids).toEqual(expect.arrayContaining([linkedProject, otherProject]));
      expect(ids).not.toContain(householdProject);
      // The list names this machine's "No project" folder for the other machine.
      expect(listed.scratchProjectId).toBe(otherProject);
      const read = yield* world.call("studio_project_read", world.clientScope(M4), {
        projectId: householdProject,
      });
      expect(read).toMatchObject({ code: "outside_grant_scope" });
      expect(String(read.message)).toContain(PERSONAL_ASSISTANT_PRIVATE_MESSAGE);
      expect(String(read.message)).toContain("M4MAX cannot reach this machine's assistant.");
      expect(
        yield* world.call("studio_project_read", world.clientScope(M4), {
          projectId: otherProject,
        }),
      ).toMatchObject({ id: otherProject });
      const launched = yield* world.launch(world.clientScope(M4), {
        title: "Errands",
        projectId: householdProject,
        message: "go",
      });
      expect(launched).toMatchObject({ code: "outside_grant_scope" });
      expect(world.launched).toHaveLength(0);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("refuses reading, sending to and interrupting its threads", () => {
    const world = setup({ prefix: "studio-work-grant-personal-thread-", legacy: [M4] });
    const errands = ThreadId.make("household-errands");
    const fix = ThreadId.make("unlinked-fix");
    world.addThread(errands, householdProject, codex);
    world.addThread(fix, otherProject, codex);
    return Effect.gen(function* () {
      // M4MAX's own work started the code project's thread, so it may steer it.
      yield* world.workGrants((service) =>
        service.recordOrigin(fix, { coordinatorEnvironmentId: M4, path: [M4], hops: 1 }),
      );
      for (const [tool, params] of [
        ["studio_thread_read", {}],
        ["studio_thread_send", { message: "hello" }],
        ["studio_thread_interrupt", {}],
      ] as const) {
        const refused = yield* world.callThread(tool, world.clientScope(M4), {
          threadId: errands,
          ...params,
        });
        expect(refused, tool).toMatchObject({ code: "outside_grant_scope" });
        expect(String(refused.message), tool).toContain(PERSONAL_ASSISTANT_PRIVATE_MESSAGE);
        // The same grant still reaches a code project's thread.
        yield* world.callThread(tool, world.clientScope(M4), { threadId: fix, ...params });
      }
      expect(world.reached).toEqual([fix, fix, fix]);
    }).pipe(Effect.provide(world.layer));
  });

  it.live("refuses its queue, requests, forks, memory and plan, and hides it from search", () => {
    const world = setup({ prefix: "studio-work-grant-personal-tools-", legacy: [M4] });
    const errands = ThreadId.make("household-errands");
    const fix = ThreadId.make("unlinked-fix");
    world.addThread(errands, householdProject, codex);
    world.addThread(fix, otherProject, codex);
    return Effect.gen(function* () {
      for (const [tool, params] of [
        ["studio_queue_list", {}],
        ["studio_thread_configuration", {}],
        ["studio_pending_request_list", {}],
        ["studio_thread_fork", { sourcePoint: { type: "latest_stable" } }],
      ] as const) {
        const refused = yield* world.callTool("thread", tool, world.clientScope(M4), {
          threadId: errands,
          ...params,
        });
        expect(refused, tool).toMatchObject({ code: "outside_grant_scope" });
        expect(String(refused.message), tool).toContain(PERSONAL_ASSISTANT_PRIVATE_MESSAGE);
      }
      // The same grant still reaches a code project's thread.
      yield* world.callTool("thread", "studio_queue_list", world.clientScope(M4), {
        threadId: fix,
      });
      expect(world.reached).toEqual([fix]);

      const found = yield* world.callTool("thread", "studio_thread_search", world.clientScope(M4), {
        query: "groceries",
      });
      expect(
        (found.matches as ReadonlyArray<{ projectId: string }>).map((match) => match.projectId),
      ).toEqual([otherProject]);
      expect(
        yield* world.callTool("thread", "studio_thread_search", world.clientScope(M4), {
          query: "groceries",
          projectId: householdProject,
        }),
      ).toMatchObject({ code: "outside_grant_scope" });

      for (const [which, tool] of [
        ["memory", "studio_project_memory_read"],
        ["plan", "studio_project_plan_read"],
      ] as const) {
        const refused = yield* world.callTool(which, tool, world.clientScope(M4), {
          projectId: householdProject,
          name: "MEMORY.md",
        });
        expect(refused, tool).toMatchObject({ code: "outside_grant_scope" });
      }
      expect(world.reached).toEqual([fix]);

      // A caller on this machine without a grant still searches and reads it.
      const local = yield* world.callTool("thread", "studio_thread_search", localScope, {
        query: "groceries",
      });
      expect(
        (local.matches as ReadonlyArray<{ projectId: string }>).map((match) => match.projectId),
      ).toContain(householdProject);
      yield* world.callTool("memory", "studio_project_memory_read", localScope, {
        projectId: householdProject,
        name: "MEMORY.md",
      });
      expect(world.reached).toEqual([fix, `memory:${householdProject}`]);
    }).pipe(Effect.provide(world.layer));
  });

  it.live(
    "lets a caller on this machine without a grant read it, but not list it as a project",
    () => {
      const world = setup({ prefix: "studio-work-grant-personal-local-", legacy: [M4] });
      const errands = ThreadId.make("household-errands");
      world.addThread(errands, householdProject, codex);
      return Effect.gen(function* () {
        const listed = yield* world.call("studio_project_list", localScope, {});
        const ids = (listed.projects as ReadonlyArray<{ id: string }>).map((project) => project.id);
        // Persi is not a project: a caller with no project of its own never lists it.
        expect(ids).toEqual(expect.arrayContaining([linkedProject, otherProject]));
        expect(ids).not.toContain(householdProject);
        expect(
          yield* world.call("studio_project_read", localScope, { projectId: householdProject }),
        ).toMatchObject({ id: householdProject, title: "Example Household" });
        yield* world.callThread("studio_thread_read", localScope, { threadId: errands });
        expect(world.reached).toEqual([errands]);
      }).pipe(Effect.provide(world.layer));
    },
  );

  it.live("shows no chat's goal or instructions when listing or reading No project", () => {
    const world = setup({ prefix: "studio-work-grant-chat-context-", legacy: [M4] });
    const chat = ThreadId.make("one-chat");
    world.addThread(chat, otherProject, codex);
    return Effect.gen(function* () {
      for (const scope of [localScope, world.threadScope(chat)]) {
        const listed = yield* world.call("studio_project_list", scope, {});
        expect(listed).toMatchObject({ scratchProjectId: otherProject });
        const read = yield* world.call("studio_project_read", scope, { projectId: otherProject });
        expect(read).toMatchObject({ id: otherProject, title: "Private" });
        expect(JSON.stringify([listed, read])).not.toContain("saved for every chat");
      }
    }).pipe(Effect.provide(world.layer));
  });

  it.live("leaves it out of a project thread's list and shows it to its own threads", () => {
    const world = setup({ prefix: "studio-work-grant-personal-list-", legacy: [M4] });
    const errands = ThreadId.make("household-errands");
    const fix = ThreadId.make("project-fix");
    world.addThread(errands, householdProject, codex);
    world.addThread(fix, otherProject, codex);
    return Effect.gen(function* () {
      const ids = (listed: Record<string, unknown>) =>
        (listed.projects as ReadonlyArray<{ id: string }>).map((project) => project.id);
      const fromProject = ids(yield* world.call("studio_project_list", world.threadScope(fix), {}));
      expect(fromProject).toEqual(expect.arrayContaining([linkedProject, otherProject]));
      expect(fromProject).not.toContain(householdProject);
      expect(
        ids(yield* world.call("studio_project_list", world.threadScope(errands), {})),
      ).toContain(householdProject);
      // Another project's thread cannot read it by id either (1448 AC-02); its own threads can.
      expect(
        yield* world.call("studio_project_read", world.threadScope(fix), {
          projectId: householdProject,
        }),
      ).toMatchObject({ code: "capability_denied" });
      expect(
        yield* world.call("studio_project_read", world.threadScope(errands), {
          projectId: householdProject,
        }),
      ).toMatchObject({ id: householdProject });
    }).pipe(Effect.provide(world.layer));
  });
});
