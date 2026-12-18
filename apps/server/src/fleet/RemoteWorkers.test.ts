import { TeamRules, teamRulesOf } from "../teamRules/TeamRules.ts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EnvironmentId,
  type LogicalProject,
  type ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerSettings from "../serverSettings.ts";
import * as FleetWorkerGrants from "./FleetWorkerGrants.ts";
import * as RemoteWorkerFollower from "./RemoteWorkerFollower.ts";
import * as RemoteWorkers from "./RemoteWorkers.ts";
import * as RemoteWorkerStore from "./RemoteWorkerStore.ts";
import { target } from "./fleetMachine.testkit.ts";
import {
  allow,
  allowLater,
  capabilities,
  eventually,
  launchAnswer,
  launchInput,
  M1,
  project,
  remoteProject,
  rows,
  setup,
} from "./remoteWorkers.testkit.ts";

describe("RemoteWorkers", () => {
  it.live("refuses carried work on a machine too old to hold it, and sends nothing", () => {
    const { remote, layer } = setup({ studio_thread_launch: () => ({ result: launchAnswer }) });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const refused = yield* workers
        .launch(
          launchInput({
            delegation: {
              path: [EnvironmentId.make("env-m4")],
              hops: 1,
              carried: {
                ceiling: "auto-accept-edits",
                owner: "Acme",
                from: EnvironmentId.make("env-m4"),
              },
            },
          }),
        )
        .pipe(Effect.flip);
      expect(refused.code).toBe("machine_unsupported");
      expect(refused.message).toContain("Acme");
      expect(remote.toolCalls.some((call) => call.name === "studio_thread_launch")).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.live("names the assistant launch cap when the destination grants Full access", () => {
    const { remote, layer } = setup({}, {}, { singleHopWorkers: true });
    return Effect.gen(function* () {
      yield* allow("full-access");
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const from = EnvironmentId.make("env-m4");
      const refused = yield* workers
        .launch(
          launchInput({
            runtimeMode: "full-access",
            requestedRuntimeMode: "full-access",
            delegation: {
              path: [from],
              hops: 1,
              singleHop: true,
              carried: {
                from,
                owner: "Persi",
                ceiling: "approval-required",
                workerPolicyCeiling: null,
              },
            },
          }),
        )
        .pipe(Effect.flip);
      expect(refused.code).toBe("runtime_mode_escalation_denied");
      expect(refused.message).toContain("Persi starts personal assistant workers in Supervised");
      expect(remote.toolCalls.some((call) => call.name === "studio_thread_launch")).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.live("sends no work during a hold", () => {
    const { remote, layer } = setup({ studio_thread_launch: () => ({ result: launchAnswer }) });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const refused = yield* workers
        .launch(launchInput())
        .pipe(
          Effect.provideService(
            TeamRules,
            teamRulesOf({ status: "hold", issues: ["broken"], owner: "Acme" }),
          ),
          Effect.flip,
        );
      expect(refused.code).toBe("capability_denied");
      expect(remote.toolCalls.some((call) => call.name === "studio_thread_launch")).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.live("sends the delegation path and says when that machine is too old to check it", () => {
    let answer: Record<string, unknown> = launchAnswer;
    const { remote, layer } = setup({ studio_thread_launch: () => ({ result: answer }) });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const older = yield* workers.launch(launchInput());
      expect(
        remote.toolCalls.find((call) => call.name === "studio_thread_launch")?.args.delegation,
      ).toEqual({ path: ["env-m4"], hops: 1 });
      // A worker from before grants had scopes neither refuses loops nor limits projects.
      expect(older.machineNotice).toContain("older Persi");
      answer = { ...launchAnswer, threadId: "b-thread-2", delegationChecked: true };
      const current = yield* workers.launch(launchInput({ commandId: "command-2" }));
      expect(current.machineNotice).toBeUndefined();
    }).pipe(Effect.provide(layer));
  });

  it.live("sends the increment and task class so that machine picks the workspace", () => {
    const { remote, layer } = setup({ studio_thread_launch: () => ({ result: launchAnswer }) });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      yield* workers.launch(launchInput({ increment: "none", taskClass: "review" }));
      const args = remote.toolCalls.find((call) => call.name === "studio_thread_launch")?.args;
      expect(args).toMatchObject({ increment: "none", taskClass: "review" });
    }).pipe(Effect.provide(layer));
  });

  it.live(
    "launches canonical workers only into fresh verified admitted bindings, including transferred source projects",
    () => {
      const logical: LogicalProject = {
        id: "canonical-project",
        title: "App",
        coordinatorId: "coordinator-lineage",
        members: [
          {
            environmentId: M1.environmentId,
            projectId: ProjectId.make("remote-project"),
            coordinatorThreadId: ThreadId.make("source-coordinator"),
          },
        ],
      };
      let linked = {
        ...remoteProject,
        workspaceSettings: {
          ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
          logicalProject: logical,
          coordinatorThreadId: ThreadId.make("source-coordinator"),
          coordinatorBinding: { state: "transferred" as const, epoch: 0 },
        },
      };
      const { world, remote, layer } = setup({ studio_project_read: () => ({ result: linked }) });
      world.local.current = project({
        workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, logicalProject: logical },
      });
      return Effect.gen(function* () {
        yield* allow();
        const workers = yield* RemoteWorkers.RemoteWorkers;
        const result = yield* workers.launch(launchInput({ localProject: world.local.current }));
        expect(result.projectId).toBe("remote-project");
        expect(remote.toolCalls.some((call) => call.name === "studio_project_list")).toBe(false);
        expect(
          remote.toolCalls.find((call) => call.name === "studio_thread_launch")?.args.projectId,
        ).toBe("remote-project");
        // A stale successful probe or previous launch must never authorize a later detached project.
        linked = {
          ...linked,
          workspaceSettings: {
            ...linked.workspaceSettings,
            logicalProject: { ...logical, id: "now-unrelated" },
          },
        };
        expect(
          (yield* workers
            .launch(launchInput({ commandId: "second", localProject: world.local.current }))
            .pipe(Effect.flip)).code,
        ).toBe("project_unavailable_on_machine");
        expect(
          remote.toolCalls.filter((call) => call.name === "studio_thread_launch"),
        ).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    },
  );

  it.live(
    "never falls back to a repository match or an unadmitted explicit project for canonical launches",
    () => {
      const logical: LogicalProject = {
        id: "canonical-project",
        title: "App",
        coordinatorId: "coordinator-lineage",
        members: [],
      };
      const { world, remote, layer } = setup();
      world.local.current = project({
        workspaceSettings: {
          ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
          logicalProject: logical,
          workerMachine: {
            machineId: M1.id,
            environmentId: M1.environmentId,
            projectId: ProjectId.make("remote-project"),
          },
        },
      });
      return Effect.gen(function* () {
        yield* allow();
        const workers = yield* RemoteWorkers.RemoteWorkers;
        for (const explicit of [undefined, ProjectId.make("remote-project")]) {
          const error = yield* workers
            .launch(launchInput({ localProject: world.local.current, machineProjectId: explicit }))
            .pipe(Effect.flip);
          expect(error.code).toBe("project_unavailable_on_machine");
          expect(error.message).toContain("execution binding");
        }
        const machines = yield* workers.listMachines({
          projectId: world.local.current.id,
          probe: true,
        });
        expect(machines.machines[0]?.project?.match).toBe("none");
        expect(remote.toolCalls.some((call) => call.name === "studio_thread_launch")).toBe(false);
        expect(yield* rows).toEqual([]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.live("rejects ambiguous canonical launches before any destination project is selected", () => {
    const logical: LogicalProject = {
      id: "canonical-project",
      title: "App",
      coordinatorId: "coordinator-lineage",
      members: ["old", "new"].map((id) => ({
        environmentId: M1.environmentId,
        projectId: ProjectId.make(id),
        coordinatorThreadId: ThreadId.make(`coordinator-${id}`),
      })),
    };
    const { world, remote, layer } = setup();
    world.local.current = project({
      workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, logicalProject: logical },
    });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      expect(
        (yield* workers
          .launch(launchInput({ localProject: world.local.current }))
          .pipe(Effect.flip)).code,
      ).toBe("project_ambiguous_on_machine");
      expect(remote.toolCalls).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.live("resolves a logical project's explicit binding without repository heuristics", () => {
    const logical: LogicalProject = {
      id: "canonical-project",
      title: "App",
      coordinatorId: "coordinator-lineage",
      members: [
        {
          environmentId: EnvironmentId.make("env-m1"),
          projectId: ProjectId.make("remote-project"),
          coordinatorThreadId: ThreadId.make("remote-coordinator"),
        },
      ],
    };
    const { world, remote, layer } = setup({
      studio_project_read: () => ({
        result: {
          ...remoteProject,
          workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, logicalProject: logical },
        },
      }),
    });
    world.local.current = project({
      workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, logicalProject: logical },
    });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      expect(
        yield* workers.remoteProjectFor({ machine: M1, localProjectId: world.local.current.id }),
      ).toBe("remote-project");
      expect(remote.toolCalls.map((call) => call.name)).toEqual(["studio_project_read"]);
      world.local.current = project({
        workspaceSettings: {
          ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
          logicalProject: { ...logical, members: [] },
        },
      });
      expect(
        (yield* workers
          .remoteProjectFor({ machine: M1, localProjectId: world.local.current.id })
          .pipe(Effect.flip)).code,
      ).toBe("invalid_request");
      // The same repository is present remotely, but cannot repair an absent canonical binding.
      expect(remote.toolCalls.map((call) => call.name)).toEqual(["studio_project_read"]);
    }).pipe(Effect.provide(layer));
  });

  it.live(
    "refuses ambiguous logical bindings instead of choosing a same-repository project",
    () => {
      const logical: LogicalProject = {
        id: "canonical-project",
        title: "App",
        coordinatorId: "coordinator-lineage",
        members: ["old", "new"].map((id) => ({
          environmentId: EnvironmentId.make("env-m1"),
          projectId: ProjectId.make(id),
          coordinatorThreadId: ThreadId.make(`coordinator-${id}`),
        })),
      };
      const { world, remote, layer } = setup();
      world.local.current = project({
        workspaceSettings: { ...DEFAULT_PROJECT_WORKSPACE_SETTINGS, logicalProject: logical },
      });
      return Effect.gen(function* () {
        const workers = yield* RemoteWorkers.RemoteWorkers;
        expect(
          (yield* workers
            .remoteProjectFor({ machine: M1, localProjectId: world.local.current.id })
            .pipe(Effect.flip)).code,
        ).toBe("invalid_request");
        expect(remote.toolCalls).toEqual([]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.live("never lists this machine as one of its own remote machines", () => {
    const { layer } = setup(
      {},
      {},
      {
        extraTargets: [{ ...target, id: "m4", label: "M4 Max", environmentId: "env-m4" as never }],
      },
    );
    return Effect.gen(function* () {
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const listed = yield* workers.listMachines({ projectId: undefined, probe: false });
      expect(listed.machines.map((machine) => machine.id)).toEqual(["m1"]);
      for (const name of ["m4", "M4 Max", "M4", "env-m4"])
        expect(yield* workers.resolveMachine(name), name).toEqual({ kind: "local" });
      expect((yield* workers.machineLabels).has("env-m4")).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.live("names the one click that lets this machine use a machine that runs work here", () => {
    const policy = (
      coordinatorEnvironmentId: string,
      revokedAt: string | null = null,
      owner: "self" | "other" = "self",
    ) => ({ coordinatorEnvironmentId, revokedAt, owner }) as never;
    const { layer } = setup(
      {},
      {},
      {
        workGrants: {
          enabled: true,
          // M1 is in the fleet already; Ministorm's grant was revoked; M3 runs work here only.
          policies: Effect.succeed([
            policy("env-m1"),
            policy("env-m3"),
            policy("env-mini", "2026-11-01T00:00:00.000Z"),
            // Another person's machine is never told to ask for this one.
            policy("env-anna", null, "other"),
          ]),
        },
      },
    );
    return Effect.gen(function* () {
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const listed = yield* workers.listMachines({ projectId: undefined, probe: false });
      expect(listed.incoming).toEqual([
        {
          label: "the machine that sends work here",
          environmentId: "env-m3",
          status: "needs_reverse_grant",
          allow:
            'On the machine that sends work here, open Settings > Machines and choose "Allow M4" on M4\'s card, on the line "Agents on M4 can start work on the machine that sends work here" (if the machine that sends work here lists M4 as revoked or expired under Who can run work here, allow it again there).',
        },
      ]);
      const asked = yield* workers.resolveMachine("env-m3").pipe(Effect.flip);
      expect(asked.code).toBe("machine_not_authorized");
      expect(asked.message).toContain('"Allow M4"');
      const unknown = yield* workers.resolveMachine("laptop").pipe(Effect.flip);
      expect(unknown.code).toBe("unknown_machine");
      expect(unknown.message).toContain("under incoming");
      expect(unknown.message).not.toContain("env-m3");
    }).pipe(Effect.provide(layer));
  });

  it.live("lists machines with their grant, providers and the matching project", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const before = yield* workers.listMachines({
        projectId: ProjectId.make("local-project"),
        probe: true,
      });
      expect(before.local).toMatchObject({ id: "local", label: "M4", environmentId: "env-m4" });
      expect(before.local.hardware).toBeDefined();
      expect(before.local.load).toBeDefined();
      expect(before.machines).toMatchObject([{ id: "m1", status: "needs_grant", access: null }]);
      yield* allow();
      const after = yield* workers.listMachines({
        projectId: ProjectId.make("local-project"),
        probe: true,
      });
      expect(after.machines[0]).toMatchObject({
        id: "m1",
        label: "M1",
        status: "ready",
        access: "auto",
        project: { match: "identity", projectId: "remote-project", title: "App" },
        providers: [{ providerInstanceId: "codex", driverKind: "codex", models: ["gpt-5.5"] }],
        reachable: true,
      });
      expect(after.machines[0]?.project).not.toHaveProperty("reason");
      // Without a probe a row is the grant alone, and says nothing of reachability.
      const unprobed = yield* workers.listMachines({ projectId: undefined, probe: false });
      expect(unprobed.machines[0]).not.toHaveProperty("reachable");
      expect(unprobed.machines[0]).not.toHaveProperty("providers");
    }).pipe(Effect.provide(layer));
  });

  it.live("asks one machine afresh and drops a no-match read from a list cut short", () => {
    let asked = 0;
    let ends = true;
    const { layer } = setup({
      studio_project_list: () => {
        asked++;
        return { result: { projects: [], nextCursor: ends ? null : 1 } };
      },
    });
    const list = (input: { readonly only?: string; readonly fresh?: boolean }) =>
      RemoteWorkers.RemoteWorkers.pipe(
        Effect.flatMap((workers) =>
          workers.listMachines({
            projectId: ProjectId.make("local-project"),
            probe: true,
            ...input,
          }),
        ),
      );
    return Effect.gen(function* () {
      yield* allow();
      expect((yield* list({})).machines[0]?.project).toMatchObject({ match: "none" });
      expect(asked).toBe(1);
      // The cached answer serves a plain listing; a fresh one asks again.
      yield* list({});
      expect(asked).toBe(1);
      expect((yield* list({ only: "m1", fresh: true })).machines).toHaveLength(1);
      expect(asked).toBe(2);
      // Another machine named: this one is not asked at all.
      expect((yield* list({ only: "elsewhere", fresh: true })).machines).toEqual([]);
      expect(asked).toBe(2);
      // More pages than the cap: "none" there proves nothing.
      ends = false;
      const partial = (yield* list({ only: "m1", fresh: true })).machines[0];
      expect(partial).toMatchObject({ reachable: true });
      expect(partial).not.toHaveProperty("project");
    }).pipe(Effect.provide(layer));
  });

  it.live("a fresh read waits for unread repositories and never takes a bad page as empty", () => {
    const fresh = RemoteWorkers.RemoteWorkers.pipe(
      Effect.flatMap((workers) =>
        workers.listMachines({
          projectId: ProjectId.make("local-project"),
          probe: true,
          only: "m1",
          fresh: true,
        }),
      ),
      Effect.map((listed) => listed.machines[0]),
    );
    let lists = 0;
    const warming = setup({
      // Just started: the matching checkout has no repository identity on the first read.
      studio_project_list: () => ({
        result: {
          projects: [
            {
              ...remoteProject,
              repositoryIdentity: ++lists < 2 ? null : remoteProject.repositoryIdentity,
            },
          ],
          nextCursor: null,
        },
      }),
    });
    const stillCold = setup({
      studio_project_list: () => ({
        result: { projects: [{ ...remoteProject, repositoryIdentity: null }], nextCursor: null },
      }),
    });
    const garbled = setup({ studio_project_list: () => ({ result: {} }) });
    const read = (world: ReturnType<typeof setup>) =>
      Effect.gen(function* () {
        yield* allow();
        return yield* fresh;
      }).pipe(Effect.provide(world.layer));
    return Effect.gen(function* () {
      expect((yield* read(warming))?.project).toMatchObject({ match: "identity" });
      expect(lists).toBe(2);
      // Repositories never read: no "none" to act on.
      expect(yield* read(stillCold)).not.toHaveProperty("project");
      // An answer with no project array says nothing about what is there.
      const bad = yield* read(garbled);
      expect(bad).toMatchObject({ reachable: true });
      expect(bad).not.toHaveProperty("project");
    });
  });

  it.live("a fresh read after a first helper still says no copy, from its last answer", () => {
    const fresh = RemoteWorkers.RemoteWorkers.pipe(
      Effect.flatMap((workers) =>
        workers.listMachines({
          projectId: ProjectId.make("local-project"),
          probe: true,
          only: "m1",
          fresh: true,
        }),
      ),
      Effect.map((listed) => listed.machines[0]),
    );
    // The first helper made M1's "No project" folder, which has no repository.
    const scratch = {
      ...remoteProject,
      id: "remote-scratch",
      title: "No project",
      workspaceRoot: "C:\\Users\\b\\.specwithcode\\scratch",
      repositoryIdentity: null,
    };
    let lists = 0;
    const second = setup({
      orchestrator_capabilities: () => ({ result: { ...capabilities, grantProjects: "all" } }),
      studio_project_list: () => {
        lists++;
        return { result: { projects: [scratch], nextCursor: null, scratchProjectId: scratch.id } };
      },
    });
    let lookalikeLists = 0;
    // A real checkout with the same name and a scratch-like path, still being read: M1
    // does not call it its "No project" folder, so the read waits and says nothing.
    const lookalike = setup({
      orchestrator_capabilities: () => ({ result: { ...capabilities, grantProjects: "all" } }),
      studio_project_list: () => {
        lookalikeLists++;
        return {
          result: {
            projects: [
              { ...scratch, id: "remote-real", workspaceRoot: "C:\\work\\scratchpad\\app" },
            ],
            nextCursor: null,
          },
        };
      },
    });
    let reads = 0;
    // The first read says every project and has an unread checkout; the retry says
    // the grant now shows only listed projects, and none of them.
    const narrowed = setup({
      orchestrator_capabilities: () => ({
        result: { ...capabilities, grantProjects: ++reads < 2 ? "all" : "listed" },
      }),
      studio_project_list: () => ({
        result: {
          projects: reads < 2 ? [{ ...remoteProject, repositoryIdentity: null }] : [],
          nextCursor: null,
        },
      }),
    });
    const read = (world: ReturnType<typeof setup>) =>
      Effect.gen(function* () {
        yield* allow();
        return yield* fresh;
      }).pipe(Effect.provide(world.layer));
    return Effect.gen(function* () {
      expect(yield* read(second)).toMatchObject({
        projectScope: "all",
        project: { match: "none" },
      });
      expect(lists).toBe(1);
      expect(yield* read(lookalike)).not.toHaveProperty("project");
      expect(lookalikeLists).toBeGreaterThan(1);
      expect(yield* read(narrowed)).toMatchObject({
        projectScope: "listed",
        status: "project_not_in_grant",
      });
    });
  });

  it.live("lists the operating system and simulator support each machine reports", () => {
    const list = Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      return (yield* workers.listMachines({ projectId: undefined, probe: true })).machines[0];
    });
    const reporting = setup({
      orchestrator_capabilities: () => ({
        result: { ...capabilities, platform: { os: "darwin", arch: "arm64", iosSimulators: true } },
      }),
    });
    const older = setup();
    return Effect.gen(function* () {
      expect(yield* list.pipe(Effect.provide(reporting.layer))).toMatchObject({
        platform: { os: "darwin", arch: "arm64", iosSimulators: true },
      });
      // A machine from before the report says nothing, so it reads as unknown.
      expect(yield* list.pipe(Effect.provide(older.layer))).not.toHaveProperty("platform");
    });
  });

  it.live("says when that machine's grant covers only some projects, and not this one", () => {
    const scoped = (grantProjects: string, projects: ReadonlyArray<unknown>) =>
      setup({
        orchestrator_capabilities: () => ({ result: { ...capabilities, grantProjects } }),
        studio_project_list: () => ({ result: { projects, nextCursor: null } }),
      });
    const list = RemoteWorkers.RemoteWorkers.pipe(
      Effect.flatMap((workers) =>
        workers.listMachines({ projectId: ProjectId.make("local-project"), probe: true }),
      ),
      Effect.map((listed) => listed.machines[0]),
    );
    return Effect.gen(function* () {
      // Linked only, and this project is not among the linked ones: not ready for it (m4core-03).
      const outside = scoped("linked", []);
      const refused = yield* Effect.gen(function* () {
        yield* allow();
        return yield* list;
      }).pipe(Effect.provide(outside.layer));
      expect(refused).toMatchObject({
        status: "project_not_in_grant",
        projectScope: "linked",
        project: { match: "none" },
      });
      // The reason it does not match travels with the match, for the agent to act on.
      expect(refused?.project?.reason).toEqual(expect.any(String));
      expect(refused?.project?.reason?.length).toBeGreaterThan(0);
      // Every project: ready, and the scope says so.
      const everything = scoped("all", []);
      const open = yield* Effect.gen(function* () {
        yield* allow();
        return yield* list;
      }).pipe(Effect.provide(everything.layer));
      expect(open).toMatchObject({ status: "ready", projectScope: "all" });
    });
  });

  it.live("carries each provider's shared usage and grant, and drops malformed usage", () => {
    const usage = {
      accountFingerprint: `sha256:${"a".repeat(64)}`,
      usedPercent: 40,
      resetsAt: "2026-10-20T18:00:00.000Z",
      signedIn: true,
      observedAt: "2026-10-20T13:00:00.000Z",
      token: "never-shared",
    };
    const { layer } = setup({
      orchestrator_capabilities: () => ({
        result: {
          ...capabilities,
          providers: [
            { ...capabilities.providers[0], usage, allowedByGrant: true },
            {
              ...capabilities.providers[0],
              providerInstanceId: "claude",
              driverKind: "claudeAgent",
              usage: { accountFingerprint: "acct@example.com", usedPercent: 140, signedIn: true },
              allowedByGrant: false,
            },
            {
              ...capabilities.providers[0],
              providerInstanceId: "grok",
              driverKind: "grok",
              usage: "full",
            },
            {
              ...capabilities.providers[0],
              providerInstanceId: "pi",
              driverKind: "pi",
              models: [
                { id: "default", label: "Pi default" },
                { id: "openrouter/anthropic/claude-sonnet-5", label: "Sonnet", paid: true },
                { id: "lmstudio/qwen3", label: "Qwen", paid: "yes" },
                { id: "anthropic/claude", label: "Claude", held: true },
              ],
            },
          ],
        },
      }),
    });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const listed = yield* workers.listMachines({
        projectId: ProjectId.make("local-project"),
        probe: true,
      });
      const [codex, claude, grok, pi] = listed.machines[0]?.providers ?? [];
      const { token: _token, ...shared } = usage;
      expect(codex).toMatchObject({ usage: shared, allowedByGrant: true });
      expect(codex?.usage).not.toHaveProperty("token");
      expect(claude).toMatchObject({
        allowedByGrant: false,
        usage: { accountFingerprint: null, usedPercent: null, resetsAt: null, observedAt: null },
      });
      expect(grok).not.toHaveProperty("usage");
      expect(grok).not.toHaveProperty("allowedByGrant");
      expect(codex).not.toHaveProperty("paidModels");
      expect(pi?.paidModels).toEqual(["openrouter/anthropic/claude-sonnet-5"]);
      expect(pi?.heldModels).toEqual(["anthropic/claude"]);
    }).pipe(Effect.provide(layer));
  });

  it.live("lists and resolves machines by the name the owner gave them", () => {
    // The second machine joined under its host name, which is what this machine is called.
    const { layer } = setup(
      {},
      {},
      { extraTargets: [{ ...target, id: "m4-2", label: "m4", environmentId: "env-m5" as never }] },
    );
    const named = Layer.mock(ServerSettings.ServerSettingsService)({
      getSettings: Effect.succeed({
        machineNicknames: {
          "env-m4": { name: "m4", updatedAt: "2026-10-27T00:00:00.000Z" },
          "env-m5": { name: "m5", updatedAt: "2026-11-11T00:00:00.000Z" },
          "env-m1": { name: "  ", updatedAt: "2026-11-11T00:00:00.000Z" },
        },
      } as never),
    });
    return Effect.gen(function* () {
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const listed = yield* workers.listMachines({ projectId: undefined, probe: false });
      expect(listed.local.label).toBe("m4");
      expect(listed.machines.map((machine) => [machine.id, machine.label])).toEqual([
        ["m1", M1.label],
        ["m4-2", "m5"],
      ]);
      const m5 = { id: "m4-2", label: "m5", environmentId: "env-m5" };
      expect(yield* workers.resolveMachine("m5")).toEqual({ kind: "remote", machine: m5 });
      expect(yield* workers.resolveMachine("M5")).toEqual({ kind: "remote", machine: m5 });
      expect(yield* workers.resolveMachine("m4-2")).toEqual({ kind: "remote", machine: m5 });
      // The name this machine goes by no longer reaches the machine that joined under it.
      expect(yield* workers.resolveMachine("m4")).toEqual({ kind: "local" });
      expect((yield* workers.machineLabels).get("env-m5")).toBe("m5");
    }).pipe(Effect.provide(layer.pipe(Layer.provide(named))));
  });

  it.live("refuses a name two machines answer to, and keeps ids exact", () => {
    const nicknamed = (names: Record<string, string>) =>
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.succeed({
          machineNicknames: Object.fromEntries(
            Object.entries(names).map(([environmentId, name]) => [
              environmentId,
              { name, updatedAt: "2026-11-11T00:00:00.000Z" },
            ]),
          ),
        } as never),
      });
    const second = { ...target, id: "m4-2", label: "m4", environmentId: "env-m5" as never };
    const m5 = { id: "m4-2", environmentId: "env-m5" };
    // The second machine still carries the host name this machine goes by.
    const sharedWithHere = setup({}, {}, { extraTargets: [second] }).layer.pipe(
      Layer.provide(nicknamed({ "env-m4": "m4" })),
    );
    // Two other machines were given one name.
    const sharedByTwo = setup({}, {}, { extraTargets: [second] }).layer.pipe(
      Layer.provide(nicknamed({ "env-m1": "studio", "env-m5": "studio" })),
    );
    // This machine got its own name, so its host name ("M4") is free for the machine that
    // joined under it.
    const hereRenamed = setup({}, {}, { extraTargets: [second] }).layer.pipe(
      Layer.provide(nicknamed({ "env-m4": "studio" })),
    );
    // A machine was named after another machine's id.
    const namedAfterAnId = setup({}, {}, { extraTargets: [second] }).layer.pipe(
      Layer.provide(nicknamed({ "env-m5": "m1" })),
    );
    return Effect.gen(function* () {
      const here = yield* Effect.gen(function* () {
        const workers = yield* RemoteWorkers.RemoteWorkers;
        const refused = yield* workers.resolveMachine("m4").pipe(Effect.flip);
        expect(refused.code).toBe("unknown_machine");
        expect(refused.message).toContain('this machine (machine "local")');
        expect(refused.message).toContain('id "m4-2"');
        return yield* workers.resolveMachine("m4-2");
      }).pipe(Effect.provide(sharedWithHere));
      expect(here).toMatchObject({ kind: "remote", machine: m5 });

      yield* Effect.gen(function* () {
        const workers = yield* RemoteWorkers.RemoteWorkers;
        const refused = yield* workers.resolveMachine("studio").pipe(Effect.flip);
        expect(refused.code).toBe("unknown_machine");
        expect(refused.message).toContain('id "m1"');
        expect(refused.message).toContain('id "m4-2"');
      }).pipe(Effect.provide(sharedByTwo));

      yield* Effect.gen(function* () {
        const workers = yield* RemoteWorkers.RemoteWorkers;
        expect(yield* workers.resolveMachine("studio")).toEqual({ kind: "local" });
        for (const name of ["m4", "M4"])
          expect(yield* workers.resolveMachine(name), name).toMatchObject({
            kind: "remote",
            machine: m5,
          });
      }).pipe(Effect.provide(hereRenamed));

      const byId = yield* Effect.gen(function* () {
        const workers = yield* RemoteWorkers.RemoteWorkers;
        return yield* workers.resolveMachine("m1");
      }).pipe(Effect.provide(namedAfterAnId));
      expect(byId).toEqual({ kind: "remote", machine: M1 });
    });
  });

  it.live("resolves machines by id, label, environment and thread link", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      const workers = yield* RemoteWorkers.RemoteWorkers;
      expect(yield* workers.resolveMachine(undefined)).toEqual({ kind: "local" });
      expect(yield* workers.resolveMachine("local")).toEqual({ kind: "local" });
      expect(yield* workers.resolveMachine("env-m4")).toEqual({ kind: "local" });
      expect(yield* workers.resolveMachine("m1")).toEqual({ kind: "remote", machine: M1 });
      expect(yield* workers.resolveMachine("M1")).toEqual({ kind: "remote", machine: M1 });
      expect(yield* workers.resolveMachine("env-m1")).toEqual({ kind: "remote", machine: M1 });
      expect((yield* workers.resolveMachine("m9").pipe(Effect.flip)).code).toBe("unknown_machine");
      expect(
        yield* workers.resolveThread({ machine: undefined, threadId: "studio://thread/env-m1/t1" }),
      ).toEqual({ target: { kind: "remote", machine: M1 }, threadId: "t1" });
      expect(
        yield* workers.resolveThread({ machine: undefined, threadId: "studio://thread/t2" }),
      ).toEqual({ target: { kind: "local" }, threadId: "t2" });
      expect(
        (yield* workers
          .resolveThread({ machine: "local", threadId: "studio://thread/env-m1/t1" })
          .pipe(Effect.flip)).code,
      ).toBe("invalid_request");
    }).pipe(Effect.provide(layer));
  });

  it.live("launches there within the grant, then wakes the caller once when it finishes", () => {
    const { world, remote, layer } = setup();
    return Effect.gen(function* () {
      yield* allow("auto");
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const result = yield* workers.launch(launchInput());
      expect(result).toMatchObject({
        threadId: "b-thread-1",
        projectId: "remote-project",
        machine: M1,
        threadRef: "studio://thread/env-m1/b-thread-1",
        reportsBack: true,
        // The coordinator learns its worker runs below its own mode, and why.
        runtimeMode: "auto",
        runtimeModeLoweredFrom: "full-access",
      });
      const launch = remote.toolCalls.find((call) => call.name === "studio_thread_launch");
      // Full access here, but the user allowed only auto on M1; the model moved to M1's codex.
      expect(launch?.args).toMatchObject({
        projectId: "remote-project",
        runtimeMode: "auto",
        modelSelection: { instanceId: "codex", model: "gpt-5.5" },
        title: "Fix the flaky test",
        message: "Fix it",
      });
      const [row] = yield* eventually(rows, (current) => current[0]?.state === "idle");
      expect(row).toMatchObject({
        id: "rwt:command-1",
        remoteThreadId: "b-thread-1",
        lastStatus: "completed",
        deliveredRunIds: ["b-run-1"],
        // The lowering is kept on the row, not only logged.
        runtimeMode: "auto",
        loweredFrom: "full-access",
      });
      expect(world.wakes).toEqual([
        {
          commandId: "remote-worker-wake:rwt:command-1:b-run-1",
          mode: "queue",
          threadId: "coordinator",
          text: 'Remote worker [Fix the flaky test](studio://thread/env-m1/b-thread-1) on M1 finished: completed. Read it with studio_thread_read {threadId:"studio://thread/env-m1/b-thread-1"}.',
        },
      ]);
      // People see a notice naming the worker and machine, never the agent-facing text.
      expect(world.notices).toEqual([
        {
          createdBy: "agent",
          summary: "[Fix the flaky test](studio://thread/env-m1/b-thread-1) on M1 reported back.",
        },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.live("starts Codex and Claude workers on Full access for a Full access coordinator", () => {
    const { remote, layer } = setup({
      orchestrator_capabilities: () => ({
        result: {
          ...capabilities,
          runtimeMode: "full-access",
          providers: [
            ...capabilities.providers,
            {
              providerInstanceId: "claude",
              driverKind: "claudeAgent",
              displayName: null,
              models: [{ id: "opus", label: null }],
              canRunChildTask: true,
              canRunCrossProviderChildTask: true,
              constraints: [],
            },
          ],
        },
      }),
      studio_thread_launch: (args) => ({
        result: {
          ...launchAnswer,
          threadId: `b-thread-${String((args.modelSelection as ModelSelection).instanceId)}`,
          modelSelection: args.modelSelection,
        },
      }),
    });
    return Effect.gen(function* () {
      yield* allow("full-access");
      const workers = yield* RemoteWorkers.RemoteWorkers;
      for (const modelSelection of [
        { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
        { instanceId: ProviderInstanceId.make("claude"), model: "opus" },
      ] as ReadonlyArray<ModelSelection>) {
        const result = yield* workers.launch(
          launchInput({
            commandId: `command-${modelSelection.instanceId}`,
            explicitModelSelection: modelSelection,
            runtimeMode: "full-access",
          }),
        );
        expect(result.runtimeMode).toBe("full-access");
        expect(result.runtimeModeLoweredFrom).toBeUndefined();
        expect(result.modelSelection).toEqual(modelSelection);
      }
      const launches = remote.toolCalls.filter((call) => call.name === "studio_thread_launch");
      expect(
        launches.map((call) => [
          (call.args.modelSelection as ModelSelection).instanceId,
          call.args.runtimeMode,
        ]),
      ).toEqual([
        ["codex", "full-access"],
        ["claude", "full-access"],
      ]);
      for (const row of yield* rows) {
        expect(row.runtimeMode).toBe("full-access");
        expect(row.loweredFrom).toBeUndefined();
      }
    }).pipe(Effect.provide(layer));
  });

  it.live("refuses an explicit mode above the grant and a model the machine lacks", () => {
    const { remote, layer } = setup();
    return Effect.gen(function* () {
      yield* allow("auto");
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const escalation = yield* workers
        .launch(launchInput({ requestedRuntimeMode: "full-access" }))
        .pipe(Effect.flip);
      expect(escalation.code).toBe("runtime_mode_escalation_denied");
      const model = yield* workers
        .launch(
          launchInput({
            explicitModelSelection: {
              instanceId: ProviderInstanceId.make("claude"),
              model: "opus",
            } as ModelSelection,
          }),
        )
        .pipe(Effect.flip);
      expect(model.code).toBe("model_unavailable_on_machine");
      expect(remote.toolCalls.some((call) => call.name === "studio_thread_launch")).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.live("names where the user allows workers, then the machine they will run on", () => {
    // Distinct names for both ends, so a swap of the two shows up: the owner's name for
    // this machine, and the target's name as the launch names it.
    const { layer } = setup();
    const named = Layer.mock(ServerSettings.ServerSettingsService)({
      getSettings: Effect.succeed({
        machineNicknames: {
          "env-m4": { name: "Machine A", updatedAt: "2026-11-19T00:00:00.000Z" },
        },
      } as never),
    });
    return Effect.gen(function* () {
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const missing = yield* workers
        .launch(launchInput({ machine: { ...M1, label: "Machine B" } }))
        .pipe(Effect.flip);
      expect(missing.code).toBe("machine_not_authorized");
      // A relayed error keeps the step on the machine it is done on: this one, not the target.
      const step =
        "On Machine A, open Settings > Machines, expand Machine B’s card and choose Set up… for work from Machine A to Machine B. In Connection details, choose Allow under “Most access for agents from Machine A”. This requires Manage access.";
      expect(missing.message).toContain(`Workers are not allowed on Machine B yet. ${step}`);
      expect(missing.message).not.toContain("this machine");
      const personal = launchInput({ machine: { ...M1, label: "Machine B" } });
      const denied = yield* workers
        .launch({ ...personal, delegation: { ...personal.delegation, singleHop: true } })
        .pipe(Effect.flip);
      expect(denied.message).toBe(`I don’t have access to Machine B. ${step}`);
    }).pipe(Effect.provide(layer.pipe(Layer.provide(named))));
  });

  it.live("reports a missing grant and a project without a match there", () => {
    const { layer } = setup({
      studio_project_list: () => ({ result: { projects: [], nextCursor: null } }),
    });
    return Effect.gen(function* () {
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const missing = yield* workers.launch(launchInput()).pipe(Effect.flip);
      expect(missing.code).toBe("machine_not_authorized");
      yield* allow();
      expect((yield* workers.launch(launchInput()).pipe(Effect.flip)).code).toBe(
        "project_unavailable_on_machine",
      );
    }).pipe(Effect.provide(layer));
  });

  it.live("asks again while the other machine is still reading its repositories", () => {
    let lists = 0;
    const { remote, layer } = setup({
      // A machine that just started has not read its projects' repositories yet.
      studio_project_list: () => ({
        result: {
          projects: [
            {
              ...remoteProject,
              repositoryIdentity: ++lists < 2 ? null : remoteProject.repositoryIdentity,
            },
          ],
          nextCursor: null,
        },
      }),
    });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      expect(yield* workers.launch(launchInput())).toMatchObject({ projectId: "remote-project" });
      expect(lists).toBe(2);
      expect(remote.toolCalls.filter((call) => call.name === "studio_thread_launch")).toHaveLength(
        1,
      );
    }).pipe(Effect.provide(layer));
  });

  it.live("tries the app's pick first, and never starts it on a model held back there", () => {
    const codex = ProviderInstanceId.make("codex");
    const held = { instanceId: codex, model: "gpt-5.5" } as ModelSelection;
    const plan = { instanceId: codex, model: "gpt-5.5-mini" } as ModelSelection;
    // That machine bills gpt-5.5 per use, or cannot say how; the mini runs on its plan.
    const sent = (input: Parameters<typeof launchInput>[0]) => {
      const { remote, layer } = setup({
        orchestrator_capabilities: () => ({
          result: {
            ...capabilities,
            providers: [
              {
                ...capabilities.providers[0],
                models: [
                  { id: held.model, label: null, held: true },
                  { id: plan.model, label: null },
                ],
              },
            ],
          },
        }),
      });
      return Effect.gen(function* () {
        yield* allow();
        yield* (yield* RemoteWorkers.RemoteWorkers).launch(launchInput(input));
        return remote.toolCalls.find((call) => call.name === "studio_thread_launch")?.args
          .modelSelection;
      }).pipe(Effect.provide(layer));
    };
    return Effect.gen(function* () {
      // The pick runs there on a plan: it wins over what the caller runs on.
      expect(
        yield* sent({ pickedModelSelection: plan, inheritedModelSelection: held }),
      ).toMatchObject(plan);
      // The pick is held back there: the caller's own model starts, as it did before.
      expect(
        yield* sent({ pickedModelSelection: held, inheritedModelSelection: plan }),
      ).toMatchObject(plan);
      // The caller's own model is inherited whatever it costs there, as before.
      expect(
        yield* sent({ pickedModelSelection: held, inheritedModelSelection: held }),
      ).toMatchObject(held);
      // A model the caller names is the caller's choice.
      expect(
        yield* sent({ explicitModelSelection: held, pickedModelSelection: undefined }),
      ).toMatchObject(held);
    });
  });

  // That machine fits a speed nobody named; one the caller named is checked there (1907 AC-06).
  it.live("marks an inherited or picked speed for fitting, never a named one", () => {
    const fast = {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.5",
      options: [{ id: "serviceTier", value: "ultrafast" }],
    } as ModelSelection;
    const sent = (input: Parameters<typeof launchInput>[0]) => {
      const { remote, layer } = setup();
      return Effect.gen(function* () {
        yield* allow();
        yield* (yield* RemoteWorkers.RemoteWorkers).launch(launchInput(input));
        return remote.toolCalls.find((call) => call.name === "studio_thread_launch")?.args;
      }).pipe(Effect.provide(layer));
    };
    return Effect.gen(function* () {
      expect(yield* sent({ inheritedModelSelection: fast })).toMatchObject({
        modelSelection: fast,
        speedInherited: true,
      });
      expect(yield* sent({ pickedModelSelection: fast })).toMatchObject({
        modelSelection: fast,
        speedInherited: true,
      });
      const named = yield* sent({ explicitModelSelection: fast });
      expect(named).toMatchObject({ modelSelection: fast });
      expect(named).not.toHaveProperty("speedInherited");
    });
  });

  it.live("falls back to this project's worker model when the remote project has none", () => {
    let launches = 0;
    const { remote, layer } = setup({
      studio_thread_launch: (args) => {
        launches += 1;
        return args.modelSelection === undefined
          ? {
              failure:
                "Pass modelSelection: the project has no default model. orchestrator_capabilities lists providers and models.",
            }
          : { result: launchAnswer };
      },
    });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      yield* workers.launch(
        launchInput({
          inheritedModelSelection: {
            instanceId: ProviderInstanceId.make("other"),
            model: "unknown-model",
          } as ModelSelection,
        }),
      );
      expect(launches).toBe(2);
      expect(
        remote.toolCalls.filter((call) => call.name === "studio_thread_launch")[1]?.args,
      ).toMatchObject({ modelSelection: { instanceId: "codex", model: "gpt-5.5" } });
    }).pipe(Effect.provide(layer));
  });

  it.live("never launches twice when the answer is lost, and finds the thread it made", () => {
    let launches = 0;
    const { world, layer } = setup({
      studio_thread_launch: () => {
        launches += 1;
        return { raw: new Response("not json", { status: 200 }) };
      },
    });
    world.tools.studio_thread_list = () => ({
      result: {
        projectId: "remote-project",
        currentThreadId: null,
        threads: [
          {
            threadId: "b-thread-9",
            title: "Fix the flaky test",
            createdBy: "agent",
            creationSource: "mcp",
            status: "running",
            latestRunId: "b-run-9",
            providerInstanceId: "codex",
            model: "gpt-5.5",
            createdAt: DateTime.formatIso(DateTime.nowUnsafe()),
          },
        ],
        nextCursor: null,
        total: 1,
      },
    });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const result = yield* workers.launch(launchInput());
      expect(launches).toBe(1);
      expect(result).toMatchObject({ threadId: "b-thread-9", runId: "b-run-9" });
    }).pipe(Effect.provide(layer));
  });

  it.live("follows a launch whose answer comes from a machine on another version", () => {
    const { layer } = setup({
      studio_thread_launch: () => ({
        result: {
          ...launchAnswer,
          // A status and model shape this version does not know.
          status: "warming_up",
          modelSelection: { provider: "codex", modelId: "gpt-9" },
        },
      }),
    });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const result = yield* workers.launch(launchInput());
      expect(result).toMatchObject({ threadId: "b-thread-1", runId: "b-run-1", status: null });
      expect((yield* rows)[0]).toMatchObject({
        remoteThreadId: "b-thread-1",
        followedRunId: "b-run-1",
      });
    }).pipe(Effect.provide(layer));
  });

  it.live("says a lost launch is unconfirmed when nothing matches, without retrying", () => {
    let launches = 0;
    const { world, layer } = setup({
      studio_thread_launch: () => {
        launches += 1;
        return { raw: new Response("not json", { status: 200 }) };
      },
    });
    world.tools.studio_thread_list = () => ({
      result: {
        projectId: "remote-project",
        currentThreadId: null,
        threads: [],
        nextCursor: null,
        total: 0,
      },
    });
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const error = yield* workers.launch(launchInput()).pipe(Effect.flip);
      expect(error.code).toBe("remote_launch_unconfirmed");
      expect(launches).toBe(1);
      expect((yield* rows)[0]?.state).toBe("launch_unknown");
    }).pipe(Effect.provide(layer));
  });

  it.live("parks on a revoked grant and resumes once workers are allowed again", () => {
    const { world, remote, layer } = setup();
    let finished = false;
    world.tools.studio_thread_wait = () =>
      finished
        ? {
            result: { threadId: "b-thread-1", runId: "b-run-1", status: "failed", timedOut: false },
          }
        : {
            result: { threadId: "b-thread-1", runId: "b-run-1", status: "running", timedOut: true },
          };
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      yield* workers.launch(launchInput());
      // The other machine revokes this grant: every later call answers 401.
      remote.revoke("mcp-token-auto-1");
      yield* eventually(rows, (current) => current[0]?.state === "paused_auth");
      const grants = yield* FleetWorkerGrants.FleetWorkerGrants;
      expect((yield* grants.status("m1")).status).toBe("revoked");
      expect(world.wakes).toEqual([]);
      finished = true;
      // The user allows workers again (past the one-a-minute limit).
      yield* allowLater;
      yield* eventually(rows, (current) => current[0]?.state === "idle");
      expect(world.wakes.map((wake) => wake.text)).toEqual([
        expect.stringContaining("finished: failed"),
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.live("drops the wake for an archived caller and holds it while the project is paused", () => {
    const { world, layer } = setup();
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      world.local.current = project({
        workspaceSettings: {
          ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
          coordinatorThreadId: ThreadId.make("coordinator"),
          paused: true,
        },
      });
      yield* workers.launch(launchInput());
      yield* eventually(rows, (current) => current[0]?.state === "wake_pending");
      expect(world.wakes).toEqual([]);
      world.local.current = project();
      yield* eventually(rows, (current) => current[0]?.state === "idle");
      expect(world.wakes).toHaveLength(1);

      world.caller.archived = true;
      yield* workers.launch(launchInput({ commandId: "command-2" }));
      yield* eventually(rows, (current) =>
        current.some((row) => row.id === "rwt:command-2" && row.state === "disposed"),
      );
      expect(world.wakes).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.live("does not wake a caller that already saw the run finish", () => {
    let release = false;
    const { world, layer } = setup();
    world.tools.studio_thread_wait = () =>
      release
        ? {
            result: {
              threadId: "b-thread-1",
              runId: "b-run-1",
              status: "completed",
              timedOut: false,
            },
          }
        : {
            result: { threadId: "b-thread-1", runId: "b-run-1", status: "running", timedOut: true },
          };
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      yield* workers.launch(launchInput());
      yield* workers.noteFinished({
        callerThreadId: ThreadId.make("coordinator"),
        machineId: "m1",
        remoteThreadId: "b-thread-1",
        runId: "b-run-1",
        status: "completed",
      });
      release = true;
      yield* eventually(rows, (current) => current[0]?.state === "idle");
      yield* Effect.sleep("100 millis");
      expect(world.wakes).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.live("settles a launch left in flight by a restart, and follows the thread it finds", () => {
    const { world, layer } = setup();
    world.tools.studio_thread_list = () => ({
      result: {
        projectId: "remote-project",
        currentThreadId: null,
        threads: [
          {
            threadId: "b-thread-1",
            title: "Fix the flaky test",
            createdBy: "agent",
            creationSource: "mcp",
            status: "running",
            latestRunId: "b-run-1",
            createdAt: DateTime.formatIso(DateTime.nowUnsafe()),
          },
        ],
        nextCursor: null,
        total: 1,
      },
    });
    return Effect.gen(function* () {
      yield* allow();
      const store = yield* RemoteWorkerStore.RemoteWorkerStore;
      const startedAt = DateTime.formatIso(
        DateTime.makeUnsafe(DateTime.toEpochMillis(DateTime.nowUnsafe()) - 5 * 60_000),
      );
      yield* store.modify("rwt:stale", () => ({
        id: "rwt:stale",
        callerThreadId: "coordinator",
        projectId: "local-project",
        machineId: "m1",
        environmentId: "env-m1",
        remoteProjectId: "remote-project",
        remoteThreadId: null,
        title: "Fix the flaky test",
        launchStartedAt: startedAt,
        followedRunId: null,
        reportBack: true,
        state: "launching",
        lastStatus: null,
        deliveredRunIds: [],
        lostContactNotified: false,
        lastError: null,
        updatedAt: startedAt,
      }));
      const follower = yield* RemoteWorkerFollower.RemoteWorkerFollower;
      yield* follower.resume;
      const [row] = yield* eventually(rows, (current) => current[0]?.state === "idle");
      expect(row?.remoteThreadId).toBe("b-thread-1");
      expect(world.wakes).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.live("starts an outside client's scratch worker there without waking anyone", () => {
    const { world, remote, layer } = setup();
    const client = { kind: "client" as const, sessionId: "session-1", label: "Grok" };
    return Effect.gen(function* () {
      yield* allow("auto");
      const workers = yield* RemoteWorkers.RemoteWorkers;
      const { callerThreadId: _thread, ...base } = launchInput();
      const result = yield* workers.launch({
        ...base,
        launchedBy: client,
        localProject: undefined,
        inheritedModelSelection: undefined,
        reportBack: true,
      });
      expect(result).toMatchObject({
        threadId: "b-thread-1",
        projectId: "remote-project",
        reportsBack: false,
        runtimeMode: "auto",
      });
      const launch = remote.toolCalls.find((call) => call.name === "studio_thread_launch");
      // No project to map: that machine makes its own scratch folder.
      expect(launch?.args).toMatchObject({ scratch: true, runtimeMode: "auto" });
      expect(launch?.args).not.toHaveProperty("projectId");
      expect(remote.toolCalls.some((call) => call.name === "studio_project_read")).toBe(false);
      const [row] = yield* eventually(rows, (current) => current[0]?.state === "idle");
      expect(row).toMatchObject({
        callerThreadId: "",
        launchedBy: client,
        projectId: "",
        remoteProjectId: "remote-project",
        reportBack: false,
      });
      yield* Effect.sleep("50 millis");
      expect(world.wakes).toEqual([]);
      // Its rows are the client's alone: no thread here launched that worker.
      const key = { machineId: "m1", remoteThreadId: "b-thread-1" };
      expect(yield* workers.launchedBy({ ...key, launchedBy: client })).toBe(true);
      expect(
        yield* workers.launchedBy({ ...key, callerThreadId: ThreadId.make("coordinator") }),
      ).toBe(false);
      expect(yield* workers.launchedBy({ ...key, callerThreadId: "" as ThreadId })).toBe(false);
      expect(yield* workers.workersForProject(ProjectId.make("local-project"))).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.live("lists a project thread's scratch worker on that project's page", () => {
    const { remote, layer } = setup();
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      // A reviewer on a machine without the project: scratch there, the project's here.
      yield* workers.launch({
        ...launchInput(),
        localProject: undefined,
        listedUnder: ProjectId.make("local-project"),
      });
      const launch = remote.toolCalls.find((call) => call.name === "studio_thread_launch");
      expect(launch?.args).toMatchObject({ scratch: true });
      const listed = yield* eventually(
        workers.workersForProject(ProjectId.make("local-project")),
        (current) => current[0]?.remoteThreadId === "b-thread-1",
      );
      expect(listed).toMatchObject([{ machineId: "m1", remoteThreadId: "b-thread-1" }]);
      const projectId = ProjectId.make("local-project");
      const empty = ProjectId.make("empty-project");
      expect(yield* workers.workersForProjects([projectId, empty])).toEqual([
        { projectId, workers: listed },
        { projectId: empty, workers: [] },
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.live("reads a row stored before clients could launch as its thread's", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      yield* workers.launch(launchInput());
      const store = yield* RemoteWorkerStore.RemoteWorkerStore;
      // An older server wrote no launchedBy.
      yield* store.modify("rwt:command-1", (row) => {
        if (row === undefined) return undefined;
        const { launchedBy: _launchedBy, ...older } = row;
        return older;
      });
      const [row] = yield* eventually(rows, (current) => current[0]?.remoteThreadId !== null);
      expect(row).not.toHaveProperty("launchedBy");
      expect(
        yield* workers.launchedBy({
          launchedBy: { kind: "thread", threadId: "coordinator" },
          machineId: "m1",
          remoteThreadId: "b-thread-1",
        }),
      ).toBe(true);
    }).pipe(Effect.provide(layer));
  });

  it.live("lists this project's remote workers for the UI without tokens", () => {
    const { layer } = setup();
    return Effect.gen(function* () {
      yield* allow();
      const workers = yield* RemoteWorkers.RemoteWorkers;
      yield* workers.launch(launchInput());
      const listed = yield* eventually(
        workers.workersForProject(ProjectId.make("local-project")),
        (current) => current[0]?.state === "idle",
      );
      expect(listed).toMatchObject([
        {
          id: "rwt:command-1",
          machineId: "m1",
          machineLabel: "M1",
          remoteThreadId: "b-thread-1",
          threadRef: "studio://thread/env-m1/b-thread-1",
          title: "Fix the flaky test",
          lastStatus: "completed",
          reachable: true,
        },
      ]);
      expect(JSON.stringify(listed)).not.toContain("mcp-token");
    }).pipe(Effect.provide(layer));
  });
});
