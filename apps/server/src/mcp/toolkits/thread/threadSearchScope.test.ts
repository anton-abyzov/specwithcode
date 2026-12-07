import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  MessageId,
  type OrchestrationV2DomainEvent,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@specweave-studio/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../../../orchestration-v2/ProjectStore.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadSearch from "../../../orchestration-v2/ThreadSearch.ts";
import * as SqlitePersistence from "../../../persistence/Sqlite.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ScheduledTasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import { layer as handlers } from "./handlers.ts";
import { ThreadToolkit } from "./tools.ts";

// Synthetic projects: Persi's own, two code projects, and a work project
// switched off for Persi ("Persi can read and send work here" off).
const persi = ProjectId.make("persi");
const codeA = ProjectId.make("code-a");
const busy = ProjectId.make("code-busy");
const workOff = ProjectId.make("work-off");
const settings = {
  [persi]: { kind: "personal" },
  [codeA]: { kind: "code" },
  [busy]: { kind: "code" },
  [workOff]: { kind: "code", sharedOrWork: true },
} as Record<string, Record<string, unknown>>;
const projectRows = Object.entries(settings).map(([id, workspaceSettings]) => ({
  id: ProjectId.make(id),
  title: id,
  deletedAt: null,
  workspaceSettings,
}));

const provider = ProviderInstanceId.make("codex");
const on = (day: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, day, 12));

const persiCaller = ThreadId.make("persi-caller");
const codeCaller = ThreadId.make("code-a-caller");
const target = ThreadId.make("code-a-release");
const persiNote = ThreadId.make("persi-release");
const workThread = ThreadId.make("work-release");
const busyThreads = [0, 1, 2, 3].map((index) => ThreadId.make(`busy-release-${index}`));
const callers = new Map([
  [persiCaller, { ...liveThreadShell(persiCaller), projectId: persi }],
  [codeCaller, { ...liveThreadShell(codeCaller), projectId: codeA }],
]);

const projectCreated = (projectId: ProjectId) =>
  Effect.flatMap(ProjectStore.ProjectStoreV2, (projects) =>
    projects.apply({
      sequence: 0,
      eventId: EventId.make(`created:${projectId}`),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: DateTime.formatIso(on(1)),
      commandId: null,
      causationEventId: null,
      correlationId: null,
      metadata: {},
      type: "project.created",
      payload: {
        projectId,
        title: projectId,
        workspaceRoot: `/work/${projectId}`,
        defaultModelSelection: null,
        scripts: [],
        createdAt: DateTime.formatIso(on(1)),
        updatedAt: DateTime.formatIso(on(1)),
      },
    }),
  );

const threadWith = (
  threadId: ThreadId,
  projectId: ProjectId,
  text: string,
  day: number,
): ReadonlyArray<OrchestrationV2DomainEvent> => [
  {
    id: EventId.make(`created:${threadId}`),
    type: "thread.created",
    threadId,
    providerInstanceId: provider,
    occurredAt: on(day),
    payload: {
      createdBy: "user",
      creationSource: "web",
      id: threadId,
      projectId,
      title: threadId,
      providerInstanceId: provider,
      modelSelection: { instanceId: provider, model: "gpt-5" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
      forkedFrom: null,
      createdAt: on(day),
      updatedAt: on(day),
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
  },
  {
    id: EventId.make(`message:${threadId}`),
    type: "message.updated",
    threadId,
    providerInstanceId: provider,
    occurredAt: on(day),
    payload: {
      createdBy: "user",
      creationSource: "web",
      id: MessageId.make(`message:${threadId}`),
      threadId,
      runId: null,
      nodeId: null,
      role: "user",
      text,
      attachments: [],
      streaming: false,
      createdAt: on(day),
      updatedAt: on(day),
    },
  },
];

const storage = Layer.mergeAll(ThreadSearch.layer, ProjectionStore.layer, ProjectStore.layer).pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

const seed = Effect.gen(function* () {
  yield* TestClock.setTime(Date.UTC(2026, 11, 7, 15));
  yield* Effect.forEach(Object.keys(settings), (id) => projectCreated(ProjectId.make(id)), {
    discard: true,
  });
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const text = "Release notes for the desktop build";
  // The wanted thread is the oldest; every distractor is a newer, equally good match.
  const events = [
    ...threadWith(target, codeA, text, 1),
    ...busyThreads.flatMap((id, index) => threadWith(id, busy, text, 2 + index)),
    ...threadWith(workThread, workOff, text, 6),
    ...threadWith(persiNote, persi, text, 7),
  ];
  yield* Effect.forEach(events, projections.apply, { discard: true });
});

type Scope = Pick<McpInvocationContext.McpInvocationScope, "thread" | "client">;
const asThread = (threadId: ThreadId): Scope => ({
  client: undefined,
  thread: { threadId, providerInstanceId: provider, providerSessionId: "test" },
});
const remoteCoordinator: Scope = {
  thread: undefined,
  client: {
    sessionId: "peer",
    label: "Peer",
    access: "read-only",
    principal: { kind: "coordinator", environmentId: EnvironmentId.make("peer") },
  },
};
const localClient: Scope = { thread: undefined, client: undefined };

/** Calls studio_thread_search through the real handler and the real search. */
const searchAs = (scope: Scope, params: Record<string, unknown>) =>
  Effect.gen(function* () {
    const threadSearch = yield* ThreadSearch.ThreadSearch;
    const services = Layer.mergeAll(
      NodeCrypto.layer,
      Layer.succeed(ThreadSearch.ThreadSearch, threadSearch),
      Layer.mock(ProjectService.ProjectService)({
        snapshot: Effect.succeed({
          projects: projectRows,
          updatedAt: "2026-12-07T00:00:00Z",
        } as never),
        getById: (id) =>
          Effect.succeed(Option.fromNullishOr(projectRows.find((row) => row.id === id)) as never),
      }),
      Layer.mock(Threads.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(callers.get(id) ?? null),
      }),
      Layer.mock(ScheduledTasks.ScheduledTaskService)({}),
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("test"),
        requestNamespace: "test",
        issuedAt: 1,
        capabilities: new Set(["orchestration" as const]),
        ...scope,
      }),
    );
    const toolkit = yield* ThreadToolkit.pipe(
      Effect.provide(McpToolAccess.HandlersLayer.layer(handlers).pipe(Layer.provide(services))),
    );
    const output = yield* toolkit
      .handle("studio_thread_search", { query: "release notes", ...params } as never)
      .pipe(Stream.unwrap, Stream.runCollect, Effect.provide(services));
    const result = Array.from(output).at(-1)?.result as {
      readonly matches?: ReadonlyArray<{ readonly threadId: string }>;
      readonly code?: string;
    };
    return result.matches === undefined
      ? { code: result.code }
      : { ids: result.matches.map((match) => match.threadId) };
  });

it.layer(storage)("studio_thread_search project scope", (it) => {
  it.effect("ranks within permitted projects and never widens them", () =>
    Effect.gen(function* () {
      yield* seed;

      // A requested project is searched before the limit: newer matches in
      // other projects no longer crowd out its one match.
      expect(yield* searchAs(asThread(persiCaller), { projectId: codeA, limit: 2 })).toEqual({
        ids: [target],
      });
      expect(yield* searchAs(asThread(codeCaller), { limit: 2 })).toEqual({ ids: [target] });

      // Persi's omitted project is still its own.
      expect(yield* searchAs(asThread(persiCaller), {})).toEqual({ ids: [persiNote] });

      // allProjects covers exactly what studio_project_list shows Persi: its
      // own project and the projects switched on for it, not the work project.
      const persiAll = yield* searchAs(asThread(persiCaller), { allProjects: true, limit: 20 });
      expect(new Set(persiAll.ids)).toEqual(new Set([persiNote, ...busyThreads, target]));

      // A switched-off project stays refused when named.
      expect(yield* searchAs(asThread(persiCaller), { projectId: workOff })).toEqual({
        code: "capability_denied",
      });

      // A code project's thread never sees Persi's threads, even with allProjects.
      const codeAll = yield* searchAs(asThread(codeCaller), { allProjects: true, limit: 20 });
      expect(new Set(codeAll.ids)).toEqual(new Set([workThread, ...busyThreads, target]));
      expect(yield* searchAs(asThread(codeCaller), { projectId: persi })).toMatchObject({
        code: "capability_denied",
      });

      // Another machine's coordinator: Persi's newest match neither shows nor
      // uses up the limit.
      expect(yield* searchAs(remoteCoordinator, { limit: 2 })).toEqual({
        ids: [workThread, busyThreads[3]],
      });

      // This machine's own client outside a thread searches every project, as before.
      expect(yield* searchAs(localClient, { limit: 2 })).toEqual({
        ids: [persiNote, workThread],
      });
    }),
  );
});
