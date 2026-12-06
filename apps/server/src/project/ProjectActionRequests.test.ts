import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type CardAnswerProvenance,
  CommandId,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadShell,
  type Project,
  type ModelSelection,
  type ProjectFolderCheck,
  ProjectId,
  ProviderInstanceId,
  type RuntimeRequestId,
  type ServerProvider,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Persistence from "../persistence/Sqlite.ts";
import * as ProjectActionRequests from "./ProjectActionRequests.ts";
import { ProjectFolderService } from "./ProjectFolderChange.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { projectFixture } from "./ProjectWorkspace.testkit.ts";

const projectId = ProjectId.make("easychamp");
const otherProjectId = ProjectId.make("old-site");
const threadId = ThreadId.make("coordinator");

interface World {
  readonly projects: Map<ProjectId, Project>;
  readonly dispatched: Array<OrchestrationV2ServerCommand>;
  readonly updates: Array<ProjectService.ProjectUpdateInput>;
  readonly deletes: Array<ProjectService.ProjectDeleteInput>;
  readonly folderChanges: Array<{ workspaceRoot: string; confirmDifferentRepository?: boolean }>;
  failFolderChange: boolean;
  /** Fields the folder check reports on top of `folderCheck`. */
  checkOverride: Partial<ProjectFolderCheck>;
  /** What the folder change reports it did. */
  changeCounts: { readonly reboundWorktrees: number; readonly keptInPlace: number };
  /** Another thread in the project is running: the service denies non-additive folder edits. */
}

function newWorld(): World {
  return {
    projects: new Map([
      [projectId, projectFixture(projectId, { title: "easychamp", workspaceRoot: "/p/stub" })],
      [
        otherProjectId,
        projectFixture(otherProjectId, { title: "Old site", workspaceRoot: "/p/old" }),
      ],
    ]),
    dispatched: [],
    updates: [],
    deletes: [],
    folderChanges: [],
    failFolderChange: false,
    checkOverride: {},
    changeCounts: { reboundWorktrees: 0, keptInPlace: 0 },
  };
}

const folderCheck = (workspaceRoot: string): ProjectFolderCheck => ({
  projectId,
  currentRoot: "/p/stub",
  targetRoot: workspaceRoot,
  unchanged: false,
  targetExists: true,
  currentRepository: null,
  targetRepository: "github.com/easychamp/easychamp",
  sameRepository: false,
  conflictingProject: null,
  activeThreads: [],
  threadCount: 14,
  reboundWorktreeCount: 0,
  keptInPlaceCount: 0,
  specweaveWorkspace: true,
});

const layerFor = (world: World, settings: Parameters<typeof ServerSettings.layerTest>[0] = {}) =>
  ProjectActionRequests.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Persistence.layerMemory,
        // Explicit one-model mode, as the 1653 migration leaves pinned projects.
        ServerSettings.layerTest({ threadModelMode: "model", ...settings }),
        Layer.mock(ProjectService.ProjectService)({
          getById: (id) => Effect.succeed(Option.fromNullishOr(world.projects.get(id))),
          update: (input) => {
            const project = world.projects.get(input.projectId)!;
            const environment = input.workspaceSettings?.environment;
            world.updates.push(input);
            const coordinatorModel = input.workspaceSettings?.coordinatorModelSelection;
            const next = {
              ...project,
              ...(input.defaultModelSelection === undefined
                ? {}
                : { defaultModelSelection: input.defaultModelSelection }),
              workspaceSettings: {
                ...project.workspaceSettings,
                archived: input.workspaceSettings?.archived ?? false,
                ...(environment === undefined ? {} : { environment }),
                ...(coordinatorModel === undefined
                  ? {}
                  : { coordinatorModelSelection: coordinatorModel }),
              } as Project["workspaceSettings"],
            };
            world.projects.set(input.projectId, next);
            return Effect.succeed(next);
          },
          delete: (input) => {
            world.deletes.push(input);
            const project = world.projects.get(input.projectId)!;
            world.projects.delete(input.projectId);
            return Effect.succeed(project);
          },
        }),
        Layer.mock(ProjectFolderService)({
          check: (input) =>
            Effect.succeed({ ...folderCheck(input.workspaceRoot), ...world.checkOverride }),
          change: (input) => {
            world.folderChanges.push({
              workspaceRoot: input.workspaceRoot,
              ...(input.confirmDifferentRepository === undefined
                ? {}
                : { confirmDifferentRepository: input.confirmDifferentRepository }),
            });
            if (world.failFolderChange)
              return Effect.fail(
                new ProjectService.ProjectFolderChangeError({
                  projectId,
                  reason: "active_work",
                  detail: 'Stop the running work first: "Worker".',
                }),
              );
            const project = {
              ...world.projects.get(projectId)!,
              workspaceRoot: input.workspaceRoot,
            };
            world.projects.set(projectId, project);
            return Effect.succeed({
              project,
              previousRoot: "/p/stub",
              ...world.changeCounts,
              relocatedSessions: 0,
            });
          },
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getShellSnapshot: () =>
            Effect.succeed({
              threads: [{ id: threadId, projectId, deletedAt: null }],
              archivedThreads: [],
            } as never),
          getThreadRecords: () =>
            Effect.succeed({
              runs: [{ id: "run-1", ordinal: 1, status: "running", rootNodeId: "node-1" }],
            } as never),
          getThreadShell: () =>
            Effect.succeed({ id: threadId, projectId } as OrchestrationV2ThreadShell),
          dispatch: (command) => {
            world.dispatched.push(command as OrchestrationV2ServerCommand);
            return Effect.succeed({ sequence: world.dispatched.length, storedEvents: [] });
          },
        }),
      ),
    ),
    Layer.provide(NodeServices.layer),
  );

/** The person in this machine's own app, unless a test says otherwise (1550). */
const person: CardAnswerProvenance = { presence: "person", route: "own-app" };

const answer = (
  requestId: RuntimeRequestId,
  choice: string,
  answeredBy: CardAnswerProvenance = person,
) =>
  ProjectActionRequests.ProjectActionRequests.pipe(
    Effect.flatMap((requests) =>
      requests.answer({
        type: "runtime-request.respond",
        commandId: CommandId.make(`answer:${requestId}`),
        threadId,
        requestId,
        answers: { approval: choice },
        answeredBy,
      }),
    ),
  );

const request = (input: Omit<ProjectActionRequests.ProjectActionRequestInput, "threadId">) =>
  ProjectActionRequests.ProjectActionRequests.pipe(
    Effect.flatMap((requests) => requests.request({ threadId, ...input })),
  );

const auditRow = (requestId: RuntimeRequestId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      status: string;
      outcome: string | null;
      action: string;
    }>`SELECT status, outcome, action FROM project_action_requests WHERE request_id = ${requestId}`;
    return rows[0];
  });

function card(world: World) {
  const recorded = world.dispatched.find((command) => command.type === "user_input_request.record");
  if (recorded?.type !== "user_input_request.record") throw new Error("no card");
  return recorded;
}

function lastAnswer(world: World) {
  const respond = world.dispatched.findLast(
    (command) => command.type === "runtime-request.respond",
  );
  return respond?.type === "runtime-request.respond" ? respond.answers?.approval : undefined;
}

it.effect("an approved folder change re-points the project and tells the agent", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId,
      action: "change_folder",
      workspaceRoot: "/p",
      reason: "The project points at a managed stub, not the repository.",
    });
    expect(ProjectActionRequests.isProjectActionRequestId(requestId)).toBe(true);
    const shown = card(world);
    expect(shown.requestId).toBe(requestId);
    expect(shown.questions[0]?.allowCustomAnswer).toBe(false);
    expect(shown.questions[0]?.options.map((option) => option.label)).toEqual([
      "Approve",
      "Decline",
    ]);
    expect(shown.questions[0]?.question).toContain(
      'Change the folder of the project "easychamp" from /p/stub to /p?',
    );
    expect(shown.questions[0]?.question).toContain("Approving confirms it is the right folder.");
    expect(world.folderChanges).toEqual([]);
    expect((yield* auditRow(requestId))?.status).toBe("pending");

    yield* answer(requestId, "Approve");
    expect(world.folderChanges).toEqual([
      { workspaceRoot: "/p", confirmDifferentRepository: true },
    ]);
    expect(lastAnswer(world)).toBe(
      'Approve. Changed the folder of "easychamp" from /p/stub to /p. Threads that run in the project folder use /p from their next turn.',
    );
    expect(yield* auditRow(requestId)).toMatchObject({
      status: "approved",
      action: "change_folder",
    });
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("a folder change card and outcome say which threads stay in the old folder", () => {
  const world = newWorld();
  world.checkOverride = {
    sameRepository: true,
    currentRepository: "github.com/easychamp/site",
    targetRepository: "github.com/easychamp/site",
    keptInPlaceCount: 3,
    nestedProjects: [
      {
        id: otherProjectId,
        title: "Old site",
        workspaceRoot: "/p/old",
        relation: "inside",
        deleted: false,
      },
      {
        id: ProjectId.make("gone"),
        title: "Gone",
        workspaceRoot: "/p/gone",
        relation: "inside",
        deleted: true,
      },
    ],
  };
  world.changeCounts = { reboundWorktrees: 0, keptInPlace: 3 };
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId,
      action: "change_folder",
      workspaceRoot: "/p",
      reason: "Move up to the umbrella.",
    });
    const question = card(world).questions[0]?.question ?? "";
    expect(question.split("\n\n")[2]).toBe(
      '3 threads will keep running in /p/stub, which stays a checkout of its own repository. The coordinator and new threads will use /p. Threads on their own checkouts will keep them. Memory and history stay with the project. Other projects sit inside or around /p: "Old site" (/p/old). They keep their own folders and threads. Deleted projects used folders there: "Gone" (/p/gone). Their threads, memory and routines do not come back.',
    );
    expect(question).not.toContain("run in the new folder");

    yield* answer(requestId, "Approve");
    expect(lastAnswer(world)).toBe(
      'Approve. Changed the folder of "easychamp" from /p/stub to /p. 3 threads keep running in /p/stub, which stays a checkout of its own repository. The coordinator and new threads use /p.',
    );
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("a folder change card counts threads rebound to the same checkout", () => {
  const world = newWorld();
  world.checkOverride = { reboundWorktreeCount: 2 };
  world.changeCounts = { reboundWorktrees: 1, keptInPlace: 0 };
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId,
      action: "change_folder",
      workspaceRoot: "/p",
      reason: "Wrong folder.",
    });
    expect(card(world).questions[0]?.question).toContain(
      "Threads that run in the project folder will use /p from their next turn. 2 threads on a checkout inside /p/stub will use the same checkout inside /p. Memory and history stay with the project.\n\n",
    );
    yield* answer(requestId, "Approve");
    expect(lastAnswer(world)).toBe(
      'Approve. Changed the folder of "easychamp" from /p/stub to /p. Threads that run in the project folder use /p from their next turn. 1 thread on a checkout inside /p/stub now uses the same checkout inside /p.',
    );
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("a folder the check refuses outright shows no card", () => {
  const world = newWorld();
  world.checkOverride = {
    refusal: {
      reason: "folder_protected",
      detail: "/Users/me is the home folder. Choose a project folder inside it instead.",
    },
  };
  return Effect.gen(function* () {
    const refused = yield* request({
      projectId,
      action: "change_folder",
      workspaceRoot: "/Users/me",
      reason: "Everything lives here.",
    }).pipe(Effect.flip);
    expect(refused.message).toBe(
      "/Users/me is the home folder. Choose a project folder inside it instead.",
    );
    expect(world.dispatched).toEqual([]);
    expect(world.folderChanges).toEqual([]);
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("a declined request changes nothing and is recorded", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId: otherProjectId,
      action: "archive",
      reason: "Finished.",
    });
    yield* answer(requestId, "Decline");
    expect(world.updates).toEqual([]);
    expect(lastAnswer(world)).toBe("Decline. Nothing changed.");
    expect((yield* auditRow(requestId))?.status).toBe("declined");
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("only the person approves: another machine's APPROVE applies and records nothing", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId: otherProjectId,
      action: "archive",
      reason: "Finished.",
    });
    const dispatchedBefore = world.dispatched.length;
    for (const answeredBy of [
      { presence: "code", route: "fleet-window", machineId: "environment:a" },
      { presence: "code", route: "worker-grant", threadId: "thread:agent" },
      { presence: "system", route: "server" },
    ] satisfies ReadonlyArray<CardAnswerProvenance>) {
      const refused = yield* Effect.flip(answer(requestId, "Approve", answeredBy));
      expect(String((refused as { readonly cause?: unknown }).cause)).toBe(
        "Only you can answer this card, from this machine's own app or a device you approved there.",
      );
    }
    expect(world.updates).toEqual([]);
    expect(world.dispatched).toHaveLength(dispatchedBefore);
    expect((yield* auditRow(requestId))?.status).toBe("pending");
    // A decline is open to every route, and its resolution carries the caller's provenance.
    const fleet: CardAnswerProvenance = { presence: "code", route: "fleet-window" };
    yield* answer(requestId, "Decline", fleet);
    expect(lastAnswer(world)).toBe("Decline. Nothing changed.");
    const resolved = world.dispatched.findLast(
      (command) => command.type === "runtime-request.respond",
    );
    expect(resolved?.type === "runtime-request.respond" ? resolved.answeredBy : undefined).toEqual(
      fleet,
    );
    expect((yield* auditRow(requestId))?.status).toBe("declined");
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("the person's approval resolves the card with the person's provenance", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId: otherProjectId,
      action: "archive",
      reason: "Finished.",
    });
    yield* answer(requestId, "Approve");
    const resolved = world.dispatched.findLast(
      (command) => command.type === "runtime-request.respond",
    );
    expect(resolved?.type === "runtime-request.respond" ? resolved.answeredBy : undefined).toEqual(
      person,
    );
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("archiving another project applies first, then reports", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId: otherProjectId,
      action: "archive",
      reason: "Finished.",
    });
    yield* answer(requestId, "Approve");
    expect(world.updates).toMatchObject([
      { projectId: otherProjectId, workspaceSettings: { archived: true } },
    ]);
    expect(lastAnswer(world)).toContain('Approve. Archived the project "Old site".');
    expect((yield* auditRow(requestId))?.status).toBe("approved");

    const restore = yield* request({
      projectId: otherProjectId,
      action: "unarchive",
      reason: "Needed again.",
    });
    yield* answer(restore.requestId, "Approve");
    expect(world.updates.at(-1)).toMatchObject({ workspaceSettings: { archived: false } });
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("archiving the asking thread's own project answers before archiving", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { requestId } = yield* request({ projectId, action: "archive", reason: "Done." });
    yield* answer(requestId, "Approve");
    const respondIndex = world.dispatched.findIndex(
      (command) => command.type === "runtime-request.respond",
    );
    expect(respondIndex).toBeGreaterThan(-1);
    expect(world.updates).toHaveLength(1);
    expect(lastAnswer(world)).toContain("Archiving the project now");
    expect((yield* auditRow(requestId))?.status).toBe("approved");
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("delete runs only on approval, with the card exempt from the active-work check", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId: otherProjectId,
      action: "delete",
      reason: "Replaced by the new site.",
    });
    // The first paragraph is what the card asks; consequences and the reason sit below it.
    expect(card(world).questions[0]?.question.split("\n\n")).toEqual([
      'Delete the project "Old site" and its 0 threads?',
      "This cannot be undone. Project memory, plans and routines are removed; source folders and Git branches stay. Archiving keeps everything instead.",
      "Reason: Replaced by the new site.",
    ]);
    expect(world.deletes).toEqual([]);
    yield* answer(requestId, "Approve");
    expect(world.deletes).toMatchObject([
      {
        projectId: otherProjectId,
        force: true,
        confirmationTitle: "Old site",
        approvalRequestId: requestId,
      },
    ]);
    expect(lastAnswer(world)).toBe('Approve. Deleted the project "Old site" and its threads.');
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("deleting the asking thread's own project leaves no card to resolve", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { requestId } = yield* request({ projectId, action: "delete", reason: "Wrong project." });
    const result = yield* answer(requestId, "Approve");
    expect(result.sequence).toBe(0);
    expect(world.deletes).toHaveLength(1);
    expect(world.dispatched.some((command) => command.type === "runtime-request.respond")).toBe(
      false,
    );
    expect((yield* auditRow(requestId))?.status).toBe("approved");
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("an approved change that fails says why and records the failure", () => {
  const world = newWorld();
  world.failFolderChange = true;
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId,
      action: "change_folder",
      workspaceRoot: "/p",
      reason: "Wrong folder.",
    });
    yield* answer(requestId, "Approve");
    expect(lastAnswer(world)).toBe(
      'Approve, but nothing changed: Stop the running work first: "Worker".',
    );
    expect((yield* auditRow(requestId))?.status).toBe("failed");
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("refuses requests that cannot apply", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const restore = yield* request({ projectId, action: "unarchive", reason: "x" }).pipe(
      Effect.flip,
    );
    expect(restore.message).toBe('The project "easychamp" is not archived.');
    const noFolder = yield* request({ projectId, action: "change_folder", reason: "x" }).pipe(
      Effect.flip,
    );
    expect(noFolder.message).toContain("Pass workspaceRoot");
    expect(world.dispatched).toEqual([]);
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("a repeated answer to a decided card goes to the orchestrator unchanged", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId: otherProjectId,
      action: "archive",
      reason: "Finished.",
    });
    yield* answer(requestId, "Decline");
    const before = world.dispatched.length;
    yield* answer(requestId, "Approve");
    expect(world.updates).toEqual([]);
    expect(world.dispatched).toHaveLength(before + 1);
    expect(lastAnswer(world)).toBe("Approve");
  }).pipe(Effect.provide(layerFor(world)));
});

/**
 * Gives `world`'s project a real folder: add_folder resolves real paths. The folders live
 * in a scoped temporary directory removed when the test ends.
 */
const withFolders = Effect.fn("withFolders")(function* (
  world: World,
  settings: Partial<NonNullable<Project["workspaceSettings"]>> = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const base = yield* fs
    .makeTempDirectoryScoped({ prefix: "add-folder-" })
    .pipe(Effect.flatMap((folder) => fs.realPath(folder)));
  const dir = (name: string) =>
    fs
      .makeDirectory(path.join(base, name), { recursive: true })
      .pipe(Effect.as(path.join(base, name)));
  const link = (target: string, name: string) =>
    fs
      .remove(path.join(base, name), { force: true })
      .pipe(
        Effect.andThen(fs.symlink(target, path.join(base, name))),
        Effect.as(path.join(base, name)),
      );
  const root = yield* dir("project");
  world.projects.set(
    projectId,
    projectFixture(projectId, {
      title: "easychamp",
      workspaceRoot: root,
      workspaceSettings: {
        revision: 3,
        environment: { additionalFolders: [], repositories: [] },
        ...settings,
      } as Project["workspaceSettings"],
    }),
  );
  return { base, root, dir, link };
});

const setApprovedFolders = (world: World, additionalFolders: ReadonlyArray<string>) => {
  const project = world.projects.get(projectId)!;
  world.projects.set(projectId, {
    ...project,
    workspaceSettings: {
      ...project.workspaceSettings,
      environment: { additionalFolders, repositories: [] },
    } as Project["workspaceSettings"],
  });
};

const folderLayer = (world: World) => Layer.mergeAll(layerFor(world), NodeServices.layer);

it.effect("add_folder approved adds the folder's real path", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { dir, link } = yield* withFolders(world);
    const shared = yield* dir("shared");
    const alias = yield* link(shared, "alias");
    const { requestId } = yield* request({
      projectId,
      action: "add_folder",
      folder: alias,
      reason: "The app checkout lives outside the project folder.",
    });
    // The thread toolkit refuses agents answering any card with this prefix.
    expect(ProjectActionRequests.isProjectActionRequestId(requestId)).toBe(true);
    const question = card(world).questions[0]?.question ?? "";
    expect(question.split("\n\n")[0]).toBe(
      `Let agents in the project "easychamp" read and write ${shared}?`,
    );
    expect(question).toContain(`You asked for ${alias}, which resolves to it.`);
    expect(question).toContain("This is the project's first extra folder");
    expect(question).not.toContain("personal project");
    expect(question).toContain("Reason: The app checkout lives outside the project folder.");
    expect(world.updates).toEqual([]);

    yield* answer(requestId, "Approve");
    expect(world.updates).toMatchObject([
      {
        projectId,
        approvalRequestId: requestId,
        workspaceSettings: {
          expectedRevision: 3,
          environment: { additionalFolders: [shared], repositories: [] },
        },
      },
    ]);
    expect(lastAnswer(world)).toBe(
      `Approve. Added ${shared} to the approved folders of "easychamp". Threads there can use it from their next turn.`,
    );
    expect(yield* auditRow(requestId)).toMatchObject({ status: "approved", action: "add_folder" });
  }).pipe(Effect.scoped, Effect.provide(folderLayer(world)));
});

it.effect("a secret transfer approval names the file and works once, for its thread", () => {
  const world = newWorld();
  const secretTransfer = {
    machineId: "m1",
    machineLabel: "M1",
    direction: "send" as const,
    path: "/project/publisher.json",
    sizeBytes: 2048,
  };
  return Effect.gen(function* () {
    yield* withFolders(world);
    const { requestId } = yield* request({
      projectId,
      action: "transfer_secret",
      reason: "The M1 build publishes.",
      secretTransfer,
    });
    const question = card(world).questions[0]?.question ?? "";
    expect(question.split("\n\n")[0]).toBe(
      "Move the secret file /project/publisher.json (2 KB) from this machine to M1?",
    );
    expect(question).toContain("The agent is told its saved path and not to read or print it.");
    const requests = yield* ProjectActionRequests.ProjectActionRequests;
    const use = () => requests.useSecretTransfer({ requestId, threadId });
    expect(yield* use()).toBeUndefined();
    yield* answer(requestId, "Approve");
    expect(lastAnswer(world)).toContain(`approvalId ${requestId}`);
    expect(
      yield* requests.useSecretTransfer({ requestId, threadId: ThreadId.make("another-thread") }),
    ).toBeUndefined();
    expect(yield* use()).toEqual(secretTransfer);
    expect(yield* use()).toBeUndefined();
    expect(yield* auditRow(requestId)).toMatchObject({ status: "used" });
  }).pipe(Effect.scoped, Effect.provide(folderLayer(world)));
});

it.effect("a secret transfer approval lapses after an hour", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    yield* withFolders(world);
    const { requestId } = yield* request({
      projectId,
      action: "transfer_secret",
      reason: "The M1 build publishes.",
      secretTransfer: {
        machineId: "m1",
        machineLabel: "M1",
        direction: "send",
        path: "/project/publisher.json",
        sizeBytes: 2048,
        destinationPath: "/remote/publisher.json",
      },
    });
    expect(card(world).questions[0]?.question).toContain("saving it as /remote/publisher.json");
    yield* answer(requestId, "Approve");
    yield* TestClock.adjust("61 minutes");
    const requests = yield* ProjectActionRequests.ProjectActionRequests;
    expect(yield* requests.useSecretTransfer({ requestId, threadId })).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide(folderLayer(world)));
});

it.effect("a declined add_folder changes nothing", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { dir } = yield* withFolders(world);
    const { requestId } = yield* request({
      projectId,
      action: "add_folder",
      folder: yield* dir("shared"),
      reason: "x",
    });
    yield* answer(requestId, "Decline");
    expect(world.updates).toEqual([]);
    expect(lastAnswer(world)).toBe("Decline. Nothing changed.");
    expect((yield* auditRow(requestId))?.status).toBe("declined");
  }).pipe(Effect.scoped, Effect.provide(folderLayer(world)));
});

it.effect("add_folder refuses protected, reachable, unknown and over-limit folders", () => {
  const world = newWorld();
  const previousHome = process.env.HOME;
  const previousProfile = process.env.USERPROFILE;
  const refused = (folder: string | undefined, target = projectId) =>
    request({
      projectId: target,
      action: "add_folder",
      reason: "x",
      ...(folder === undefined ? {} : { folder }),
    }).pipe(
      Effect.flip,
      Effect.map((error) => error.message),
    );
  return Effect.gen(function* () {
    const { base, root, dir } = yield* withFolders(world);
    const home = yield* dir("home");
    const ssh = yield* dir("home/.ssh");
    const approved = yield* dir("approved");
    const fresh = yield* dir("fresh");
    // The protected-location check reads the home folder from os.homedir(): HOME, or
    // USERPROFILE on Windows.
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    setApprovedFolders(world, [approved]);
    expect(yield* refused(home)).toContain("it is the home folder");
    expect(yield* refused(ssh)).toContain("such as ~/.ssh");
    // A case-insensitive volume (macOS, Windows) resolves another spelling to the same
    // folder; it must be refused the same way, not approved under the new spelling.
    const fs = yield* FileSystem.FileSystem;
    for (const variant of [`${home}/.SSH`, home.toUpperCase()])
      expect(yield* refused(variant)).toContain(
        (yield* fs.exists(variant)) ? "cannot be approved" : "does not exist",
      );
    expect(yield* refused("/")).toContain("cannot be approved");
    expect(yield* refused(approved)).toBe(`Agents in "easychamp" can already reach ${approved}.`);
    expect(yield* refused(root)).toBe(`Agents in "easychamp" can already reach ${root}.`);
    expect(yield* refused(yield* dir("project/src"))).toContain(`it is inside ${root}`);
    expect(yield* refused(`${base}/missing`)).toContain("does not exist");
    expect(yield* refused("relative/folder")).toContain("Pass an absolute folder");
    expect(yield* refused(undefined)).toContain("Pass folder");
    expect(yield* refused(fresh, otherProjectId)).toContain("its own project");
    const full = yield* Effect.forEach(
      Array.from({ length: 16 }, (_, index) => `full-${index}`),
      dir,
    );
    setApprovedFolders(world, full);
    expect(yield* refused(fresh)).toContain("already has 16 approved folders");
    expect(world.dispatched).toEqual([]);
    expect(world.updates).toEqual([]);
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        if (previousHome === undefined) delete process.env.HOME;
        else process.env.HOME = previousHome;
        if (previousProfile === undefined) delete process.env.USERPROFILE;
        else process.env.USERPROFILE = previousProfile;
      }),
    ),
    Effect.scoped,
    Effect.provide(folderLayer(world)),
  );
});

it.effect("add_folder changes nothing when the folder's real path moved before approval", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { dir, link } = yield* withFolders(world);
    const shown = yield* dir("shown");
    const swapped = yield* dir("swapped");
    const alias = yield* link(shown, "link");
    const { requestId } = yield* request({
      projectId,
      action: "add_folder",
      folder: alias,
      reason: "x",
    });
    expect(card(world).questions[0]?.question).toContain(`read and write ${shown}?`);
    yield* link(swapped, "link");
    yield* answer(requestId, "Approve");
    expect(world.updates).toEqual([]);
    expect(lastAnswer(world)).toBe(
      `Approve, but nothing changed: ${alias} now resolves to ${swapped}, not the ${shown} the card named. Ask again.`,
    );
    expect((yield* auditRow(requestId))?.status).toBe("failed");
  }).pipe(Effect.scoped, Effect.provide(folderLayer(world)));
});

it.effect("an add_folder card on a personal project says the assistant can route there", () => {
  const world = newWorld();
  return Effect.gen(function* () {
    const { dir } = yield* withFolders(world, { kind: "personal" });
    setApprovedFolders(world, [yield* dir("existing")]);
    yield* request({
      projectId,
      action: "add_folder",
      folder: yield* dir("projects"),
      reason: "x",
    });
    const question = card(world).questions[0]?.question ?? "";
    expect(question).toContain(
      "This is a personal project: the assistant can then also route work into projects inside this folder.",
    );
    expect(question).not.toContain("first extra folder");
  }).pipe(Effect.scoped, Effect.provide(folderLayer(world)));
});

const claude = ProviderInstanceId.make("claudeAgent");
const fableWithUltracode: ModelSelection = {
  instanceId: claude,
  model: "claude-fable-5-2",
  options: [
    { id: "contextWindow", value: "1m" },
    { id: "effort", value: "high" },
    { id: "ultracode", value: true },
    { id: "thinking", value: true },
  ],
};
const opusHigh: ModelSelection = {
  instanceId: claude,
  model: "claude-opus-5-5",
  options: [
    { id: "effort", value: "high" },
    { id: "thinking", value: true },
  ],
};
const claudeModel = (slug: string, name: string) => ({
  slug,
  name,
  isCustom: false,
  capabilities: {
    optionDescriptors: [
      {
        id: "contextWindow",
        label: "Context window",
        type: "select" as const,
        options: [
          { id: "200k", label: "200k" },
          { id: "1m", label: "1M" },
        ],
      },
      {
        id: "effort",
        label: "Effort",
        type: "select" as const,
        options: [
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
      },
      { id: "ultracode", label: "Ultracode", type: "boolean" as const },
      { id: "thinking", label: "Thinking", type: "boolean" as const },
    ],
  },
});
const claudeProviders = [
  {
    instanceId: claude,
    displayName: "Claude Code",
    models: [
      claudeModel("claude-fable-5-2", "Claude Fable 5.2"),
      claudeModel("claude-opus-5-5", "Claude Opus 5.5"),
    ],
  },
] as unknown as ReadonlyArray<ServerProvider>;

/** The specweave project as its owner saved it: Fable 5.2 with Ultracode for new threads. */
function worldWithSavedModels(): World {
  const world = newWorld();
  const project = world.projects.get(projectId)!;
  world.projects.set(projectId, {
    ...project,
    defaultModelSelection: fableWithUltracode,
    workspaceSettings: {
      ...project.workspaceSettings,
      revision: 45,
      coordinatorModelSelection: opusHigh,
    } as Project["workspaceSettings"],
  });
  return world;
}

it.effect("a model change shows what is replaced and saves exactly what was approved", () => {
  const world = worldWithSavedModels();
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId,
      action: "change_model",
      modelRole: "threads",
      modelSelection: opusHigh,
      providers: claudeProviders,
      reason: "Opus 5.5 is the main model for regular work.",
    });
    expect(card(world).questions[0]?.question.split("\n\n")).toEqual([
      'Change the model new threads start on in the project "easychamp"?',
      "Now: Claude Fable 5.2 on Claude Code (Context window 1M, Effort High, Ultracode on, Thinking on)",
      "New: Claude Opus 5.5 on Claude Code (Effort High, Thinking on)",
      "The new choice leaves off Context window 1M and Ultracode on. Threads already running keep their model; new threads start on the new one. Change it back any time in project settings.",
      "Reason: Opus 5.5 is the main model for regular work.",
    ]);
    // Asking changes nothing: the saved choice stands until the person approves.
    expect(world.updates).toEqual([]);
    expect(world.projects.get(projectId)?.defaultModelSelection).toEqual(fableWithUltracode);

    yield* answer(requestId, "Approve");
    expect(world.updates).toHaveLength(1);
    expect(world.updates[0]).toMatchObject({
      projectId,
      defaultModelSelection: opusHigh,
      approvalRequestId: requestId,
    });
    expect(world.updates[0]?.workspaceSettings).toBeUndefined();
    expect(lastAnswer(world)).toBe(
      'Approve. The model new threads start on of "easychamp" is now Claude Opus 5.5 on Claude Code (Effort High, Thinking on).',
    );
    expect(yield* auditRow(requestId)).toMatchObject({
      status: "approved",
      action: "change_model",
    });
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect(
  "a coordinator model change is revision-checked and a declined one changes nothing",
  () => {
    const world = worldWithSavedModels();
    return Effect.gen(function* () {
      const declined = yield* request({
        projectId,
        action: "change_model",
        modelRole: "coordinator",
        modelSelection: fableWithUltracode,
        providers: claudeProviders,
        reason: "Deep research today.",
      });
      expect(card(world).questions[0]?.question).toContain(
        'Change the coordinator model of the project "easychamp"?',
      );
      expect(card(world).questions[0]?.question).toContain(
        "New: Claude Fable 5.2 on Claude Code (Context window 1M, Effort High, Ultracode on, Thinking on)",
      );
      yield* answer(declined.requestId, "Decline");
      expect(world.updates).toEqual([]);

      world.dispatched.length = 0;
      const approved = yield* request({
        projectId,
        action: "change_model",
        modelRole: "coordinator",
        modelSelection: fableWithUltracode,
        providers: claudeProviders,
        reason: "Deep research today.",
      });
      yield* answer(approved.requestId, "Approve");
      expect(world.updates).toHaveLength(1);
      expect(world.updates[0]?.defaultModelSelection).toBeUndefined();
      expect(world.updates[0]?.workspaceSettings).toEqual({
        expectedRevision: 45,
        coordinatorModelSelection: fableWithUltracode,
      });
      // The model for new threads was not part of the request and stays as saved.
      expect(world.projects.get(projectId)?.defaultModelSelection).toEqual(fableWithUltracode);
    }).pipe(Effect.provide(layerFor(world)));
  },
);

it.effect("an approval changes nothing when the saved model changed after the card", () => {
  const world = worldWithSavedModels();
  return Effect.gen(function* () {
    const { requestId } = yield* request({
      projectId,
      action: "change_model",
      modelRole: "threads",
      modelSelection: opusHigh,
      providers: claudeProviders,
      reason: "Regular work.",
    });
    // The person picks another effort in project settings while the card waits.
    const project = world.projects.get(projectId)!;
    world.projects.set(projectId, {
      ...project,
      defaultModelSelection: {
        ...fableWithUltracode,
        options: fableWithUltracode.options!.map((option) =>
          option.id === "effort" ? { ...option, value: "medium" } : option,
        ),
      },
    });
    yield* answer(requestId, "Approve");
    expect(world.updates).toEqual([]);
    expect(lastAnswer(world)).toContain("Approve, but nothing changed:");
    expect(lastAnswer(world)).toContain("changed after this card was shown");
    expect((yield* auditRow(requestId))?.status).toBe("failed");
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("a model change that cannot apply shows no card", () => {
  const world = worldWithSavedModels();
  return Effect.gen(function* () {
    const refused = (input: Partial<ProjectActionRequests.ProjectActionRequestInput>) =>
      request({
        projectId,
        action: "change_model",
        reason: "Why.",
        providers: claudeProviders,
        ...input,
      }).pipe(
        Effect.flip,
        Effect.map((error) => error.message),
      );
    expect(yield* refused({ modelRole: "threads" })).toContain("Pass role");
    expect(yield* refused({ modelSelection: opusHigh })).toContain("Pass role");
    // Already saved, in another option order.
    expect(
      yield* refused({
        modelRole: "threads",
        modelSelection: {
          ...fableWithUltracode,
          options: fableWithUltracode.options!.toReversed(),
        },
      }),
    ).toContain("already has that model saved");
    expect(
      yield* refused({
        modelRole: "threads",
        modelSelection: { instanceId: claude, model: "claude-opus-9" },
        providers: claudeProviders,
      }),
    ).toContain("does not list the model claude-opus-9");
    expect(
      yield* refused({
        modelRole: "threads",
        modelSelection: { instanceId: ProviderInstanceId.make("nowhere"), model: "x" },
        providers: claudeProviders,
      }),
    ).toContain("has no provider nowhere");
    // A card is a promise: an option the model does not offer, a value it does not
    // list, an option named twice or an unloaded model list never reaches the person.
    expect(
      yield* refused({
        modelRole: "threads",
        modelSelection: { ...opusHigh, options: [{ id: "turbo", value: true }] },
      }),
    ).toContain('has no option "turbo"');
    expect(
      yield* refused({
        modelRole: "threads",
        modelSelection: { ...opusHigh, options: [{ id: "effort", value: "extreme" }] },
      }),
    ).toContain("takes one of: medium, high");
    expect(
      yield* refused({
        modelRole: "threads",
        modelSelection: { ...opusHigh, options: [{ id: "ultracode", value: "yes" }] },
      }),
    ).toContain("pass true or false");
    expect(
      yield* refused({
        modelRole: "threads",
        modelSelection: {
          ...opusHigh,
          options: [
            { id: "effort", value: "high" },
            { id: "effort", value: "medium" },
          ],
        },
      }),
    ).toContain("effort is repeated");
    expect(
      yield* refused({ modelRole: "threads", modelSelection: opusHigh, providers: [] }),
    ).toContain("model list is not loaded yet");
    // A caller that passes no model list at all is checked the same way.
    const unlisted = yield* request({
      projectId,
      action: "change_model",
      modelRole: "threads",
      modelSelection: opusHigh,
      reason: "Why.",
    }).pipe(Effect.flip);
    expect(unlisted.message).toContain("model list is not loaded yet");
    expect(world.dispatched).toEqual([]);
    expect(world.updates).toEqual([]);
  }).pipe(Effect.provide(layerFor(world)));
});

it.effect("a Project settings override is the saved thread model the card and approval use", () => {
  const world = worldWithSavedModels();
  const fableMedium: ModelSelection = {
    ...fableWithUltracode,
    options: fableWithUltracode.options!.map((option) =>
      option.id === "effort" ? { ...option, value: "medium" } : option,
    ),
  };
  return Effect.gen(function* () {
    // The project's own field already says Opus; the override is what threads start on.
    const project = world.projects.get(projectId)!;
    world.projects.set(projectId, { ...project, defaultModelSelection: opusHigh });
    const same = yield* request({
      projectId,
      action: "change_model",
      modelRole: "threads",
      modelSelection: fableMedium,
      providers: claudeProviders,
      reason: "Why.",
    }).pipe(Effect.flip);
    expect(same.message).toContain("already has that model saved");

    const { requestId } = yield* request({
      projectId,
      action: "change_model",
      modelRole: "threads",
      modelSelection: opusHigh,
      providers: claudeProviders,
      reason: "Regular work.",
    });
    expect(card(world).questions[0]?.question.split("\n\n")[1]).toBe(
      "Now: Claude Fable 5.2 on Claude Code (Context window 1M, Effort Medium, Ultracode on, Thinking on)",
    );
    yield* answer(requestId, "Approve");
    expect(world.updates).toHaveLength(1);
    expect(world.updates[0]).toMatchObject({
      defaultModelSelection: opusHigh,
      // The write is refused when the field moved since it was read.
      expectedDefaultModelSelection: opusHigh,
    });
    // The project's field already said Opus, so the service removes no override for
    // an unchanged field: the approval removes it, or threads would stay on Fable.
    const settings = yield* ServerSettings.ServerSettingsService.pipe(
      Effect.flatMap((service) => service.getSettings),
    );
    expect(settings.projectSettingsOverrides[projectId]?.defaultModelSelection).toBeUndefined();
    expect(lastAnswer(world)).toContain("is now Claude Opus 5.5 on Claude Code");
  }).pipe(
    Effect.provide(
      layerFor(world, {
        projectSettingsOverrides: { [projectId]: { defaultModelSelection: fableMedium } },
      }),
    ),
  );
});

it.effect(
  "a project on model tracks takes no thread model change, before or after the card",
  () => {
    const world = worldWithSavedModels();
    const ask = (modelRole: "threads" | "coordinator") =>
      request({
        projectId,
        action: "change_model",
        modelRole,
        modelSelection: modelRole === "threads" ? opusHigh : fableWithUltracode,
        providers: claudeProviders,
        reason: "Why.",
      });
    return Effect.gen(function* () {
      const refused = yield* ask("threads").pipe(Effect.flip);
      expect(refused.message).toContain("start from its model tracks");
      expect(world.dispatched).toEqual([]);
      // The coordinator's own model is not a track.
      yield* ask("coordinator");
      expect(card(world).questions[0]?.question).toContain("Change the coordinator model");
    }).pipe(
      Effect.provide(
        layerFor(world, {
          projectSettingsOverrides: { [projectId]: { threadModelMode: "tracks" } },
        }),
      ),
    );
  },
);

it.effect("a coordinator card goes stale when its model changed, and names a first model", () => {
  const world = worldWithSavedModels();
  return Effect.gen(function* () {
    const stale = yield* request({
      projectId,
      action: "change_model",
      modelRole: "coordinator",
      modelSelection: fableWithUltracode,
      providers: claudeProviders,
      reason: "Deep research.",
    });
    const project = world.projects.get(projectId)!;
    world.projects.set(projectId, {
      ...project,
      workspaceSettings: {
        ...project.workspaceSettings,
        coordinatorModelSelection: null,
      } as Project["workspaceSettings"],
    });
    yield* answer(stale.requestId, "Approve");
    expect(world.updates).toEqual([]);
    expect(lastAnswer(world)).toContain("changed after this card was shown (it is now none saved)");

    // With none saved the card says so, and approval saves the first one.
    world.dispatched.length = 0;
    const first = yield* request({
      projectId,
      action: "change_model",
      modelRole: "coordinator",
      modelSelection: fableWithUltracode,
      providers: claudeProviders,
      reason: "Deep research.",
    });
    expect(card(world).questions[0]?.question.split("\n\n")[1]).toBe("Now: none saved");
    yield* answer(first.requestId, "Approve");
    expect(world.updates).toHaveLength(1);
    expect(world.projects.get(projectId)?.workspaceSettings?.coordinatorModelSelection).toEqual(
      fableWithUltracode,
    );
  }).pipe(Effect.provide(layerFor(world)));
});
