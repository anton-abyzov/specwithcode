import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2DomainEvent,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ThreadSearch from "./ThreadSearch.ts";

const layerTest = Layer.mergeAll(
  ThreadSearch.layer,
  ProjectionStore.layer,
  ProjectStore.layer,
).pipe(Layer.provideMerge(SqlitePersistence.layerMemory));

const providerInstanceId = ProviderInstanceId.make("codex");
const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 8, 27, 0, minute));

const createProject = (projectId: ProjectId) =>
  Effect.flatMap(ProjectStore.ProjectStoreV2, (projects) =>
    projects.apply({
      sequence: 0,
      eventId: EventId.make(`created:${projectId}`),
      aggregateKind: "project",
      aggregateId: projectId,
      occurredAt: DateTime.formatIso(at(0)),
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
        createdAt: DateTime.formatIso(at(0)),
        updatedAt: DateTime.formatIso(at(0)),
      },
    }),
  );

const thread = (
  threadId: ThreadId,
  projectId: ProjectId,
  overrides: {
    readonly archivedAt?: DateTime.Utc;
    readonly deletedAt?: DateTime.Utc;
    readonly title?: string;
  } = {},
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`created:${threadId}`),
  type: "thread.created",
  threadId,
  providerInstanceId,
  occurredAt: at(0),
  payload: {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId,
    title: overrides.title ?? threadId,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdAt: at(0),
    updatedAt: at(0),
    archivedAt: overrides.archivedAt ?? null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: overrides.deletedAt ?? null,
  },
});

const message = (
  threadId: ThreadId,
  id: string,
  role: "user" | "assistant" | "system",
  text: string,
  options: {
    readonly minute?: number;
    readonly streaming?: boolean;
    readonly createdAt?: DateTime.Utc;
  } = {},
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`message:${id}`),
  type: "message.updated",
  threadId,
  providerInstanceId,
  occurredAt: options.createdAt ?? at(options.minute ?? 1),
  payload: {
    createdBy: role === "user" ? "user" : "agent",
    creationSource: role === "user" ? "web" : "provider",
    id: MessageId.make(id),
    threadId,
    runId: null,
    nodeId: null,
    role,
    text,
    attachments: [],
    streaming: options.streaming ?? false,
    createdAt: options.createdAt ?? at(options.minute ?? 1),
    updatedAt: options.createdAt ?? at(options.minute ?? 1),
  },
});

it.layer(layerTest)("ThreadSearch", (it) => {
  it.effect("returns one finished user or assistant match per active thread", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const search = yield* ThreadSearch.ThreadSearch;
      const project = ProjectId.make("project:search");
      const deletedProject = ProjectId.make("project:search-deleted");
      yield* createProject(project);
      yield* createProject(deletedProject);
      yield* Effect.flatMap(ProjectStore.ProjectStoreV2, (projects) =>
        projects.apply({
          sequence: 0,
          eventId: EventId.make("deleted:project"),
          aggregateKind: "project",
          aggregateId: deletedProject,
          occurredAt: DateTime.formatIso(at(2)),
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          type: "project.deleted",
          payload: { projectId: deletedProject, deletedAt: DateTime.formatIso(at(2)) },
        }),
      );

      const both = ThreadId.make("thread:both");
      const assistantOnly = ThreadId.make("thread:assistant");
      const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
        thread(both, project),
        message(both, "both-assistant", "assistant", "needle from the answer", { minute: 3 }),
        message(both, "both-user-old", "user", "older needle question", { minute: 1 }),
        message(both, "both-user-new", "user", "newer needle question", { minute: 2 }),
        thread(assistantOnly, project),
        message(assistantOnly, "assistant-only", "assistant", "needle in an answer"),
        message(assistantOnly, "assistant-streaming", "user", "needle still typing", {
          streaming: true,
        }),
        message(assistantOnly, "assistant-system", "system", "needle system prompt"),
        thread(ThreadId.make("thread:archived"), project, { archivedAt: at(1) }),
        message(ThreadId.make("thread:archived"), "archived", "user", "needle archived"),
        thread(ThreadId.make("thread:deleted"), project, { deletedAt: at(1) }),
        message(ThreadId.make("thread:deleted"), "deleted", "user", "needle deleted"),
        thread(ThreadId.make("thread:orphaned"), deletedProject),
        message(ThreadId.make("thread:orphaned"), "orphaned", "user", "needle orphaned"),
      ];
      yield* Effect.forEach(events, projections.apply, { discard: true });

      const result = yield* search.search({ query: "NEEDLE", limit: 20 });
      assert.deepEqual(
        result.matches.map((match) => [match.threadId, match.source, match.snippet]),
        [
          [both, "user", "newer needle question"],
          [assistantOnly, "assistant", "needle in an answer"],
        ],
      );
      assert.lengthOf((yield* search.search({ query: "needle", limit: 1 })).matches, 1);
      // LIKE wildcards in the query match literally.
      assert.deepEqual((yield* search.search({ query: "ne%le" })).matches, []);
    }),
  );

  it.effect("reports an unreadable match as a decode failure", () =>
    Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const search = yield* ThreadSearch.ThreadSearch;
      const sql = yield* SqlClient.SqlClient;
      const project = ProjectId.make("project:search-corrupt");
      const threadId = ThreadId.make("thread:corrupt");
      yield* createProject(project);
      yield* Effect.forEach(
        [thread(threadId, project), message(threadId, "corrupt", "user", "20260927")],
        projections.apply,
        { discard: true },
      );
      yield* sql`
        UPDATE orchestration_v2_projection_messages
        SET payload_json = json_set(payload_json, '$.text', 20260927)
        WHERE message_id = 'corrupt'
      `;

      const error = yield* Effect.flip(search.search({ query: "0260927" }));
      assert.equal(error.operation, "decode");
    }),
  );

  it.effect("finds threads by meaning, paraphrase and spoken time", () =>
    Effect.gen(function* () {
      // Frozen "now": Monday, December 7, 2026, 15:00 UTC.
      yield* TestClock.setTime(Date.UTC(2026, 11, 7, 15));
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const search = yield* ThreadSearch.ThreadSearch;
      const project = ProjectId.make("project:meaning");
      yield* createProject(project);
      const on = (month: number, day: number, hour = 12) =>
        DateTime.makeUnsafe(Date.UTC(2026, month, day, hour));

      const lastWeekFix = ThreadId.make("thread:ios-alerts-last-week");
      const octoberFix = ThreadId.make("thread:iphone-notifications-october");
      const androidBuild = ThreadId.make("thread:android-build");
      const dashboard = ThreadId.make("thread:dashboard-notifications");
      const dictation = ThreadId.make("thread:finder-dictation");
      const skillSearch = ThreadId.make("thread:skill-search");
      const archived = ThreadId.make("thread:archived-ios-alerts");
      const events: ReadonlyArray<OrchestrationV2DomainEvent> = [
        thread(lastWeekFix, project, { title: "Phone alerts" }),
        message(
          lastWeekFix,
          "lw-user",
          "user",
          "Push alerts stopped showing on iOS after the update",
          {
            createdAt: on(11, 2),
          },
        ),
        message(
          lastWeekFix,
          "lw-assistant",
          "assistant",
          "Fixed: the APNs token was dropped on relaunch.",
          {
            createdAt: on(11, 2, 13),
          },
        ),
        thread(octoberFix, project),
        message(octoberFix, "oct-user", "user", "iPhone notifications are broken again", {
          createdAt: on(9, 5),
        }),
        message(
          octoberFix,
          "oct-assistant",
          "assistant",
          "I fixed the notification permission prompt.",
          {
            createdAt: on(9, 5, 13),
          },
        ),
        thread(androidBuild, project),
        message(androidBuild, "android", "user", "Fix the Android build on CI", {
          createdAt: on(11, 3),
        }),
        thread(dashboard, project),
        message(dashboard, "dashboard", "user", "Notification badges for the web dashboard", {
          createdAt: on(11, 1),
        }),
        thread(dictation, project),
        message(
          dictation,
          "dictation",
          "user",
          "Add microphone dictation to the project finder so I can speak a query",
          { createdAt: on(10, 20) },
        ),
        thread(skillSearch, project),
        message(skillSearch, "skill-search", "user", "Improve the skill search ranking", {
          createdAt: on(11, 6),
        }),
        thread(ThreadId.make("thread:config-file"), project),
        message(
          ThreadId.make("thread:config-file"),
          "config",
          "user",
          "Where is the one config file",
          {
            createdAt: on(11, 4),
          },
        ),
        thread(archived, project, { archivedAt: on(11, 3) }),
        message(archived, "archived-alerts", "user", "Fixed iOS alerts", { createdAt: on(11, 2) }),
      ];
      yield* Effect.forEach(events, projections.apply, { discard: true });
      const ids = (query: string) =>
        search
          .search({ query })
          .pipe(Effect.map((result) => result.matches.map((m) => m.threadId)));

      // The spoken time clue puts last week's fix above October's, and drops
      // threads that share only one word (Android "fix", dashboard
      // "notification") as well as the archived thread.
      assert.deepEqual(yield* ids("The thread where we fixed the iPhone notifications last week"), [
        lastWeekFix,
        octoberFix,
      ]);
      assert.deepEqual(yield* ids("iphone notifications in October"), [octoberFix, lastWeekFix]);
      // An exact phrase stays first; meaning matches follow it.
      assert.deepEqual(yield* ids("iPhone notifications"), [octoberFix, lastWeekFix]);
      // A paraphrase with none of the thread's own words for "dictation" or "finder".
      assert.deepEqual(yield* ids("where did we talk about speaking into the search box"), [
        dictation,
      ]);
      const voice = yield* search.search({ query: "voice search" });
      assert.deepEqual(
        voice.matches.map((m) => [m.threadId, m.snippet]),
        [[dictation, "Add microphone dictation to the project finder so I can speak a query"]],
      );
      // A time-only query lists that day's threads.
      assert.deepEqual(yield* ids("what was I doing yesterday"), [skillSearch]);
      // Filler alone finds nothing new.
      assert.deepEqual(yield* ids("the one where we"), []);
    }),
  );
  it.effect("applies a project scope before every limit", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.UTC(2026, 11, 7, 15));
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const search = yield* ThreadSearch.ThreadSearch;
      const wanted = ProjectId.make("project:scope-wanted");
      const busy = ProjectId.make("project:scope-busy");
      yield* createProject(wanted);
      yield* createProject(busy);
      const on = (day: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, day, 12));
      const target = ThreadId.make("thread:scope-target");
      const events: OrchestrationV2DomainEvent[] = [
        thread(target, wanted),
        message(target, "scope-target", "user", "Release notes for the desktop build", {
          createdAt: on(1),
        }),
      ];
      // Newer, equally good matches in another project: a global top-2 holds only these.
      for (let index = 0; index < 4; index += 1) {
        const id = ThreadId.make(`thread:scope-busy-${index}`);
        events.push(
          thread(id, busy),
          message(id, `scope-busy-${index}`, "user", "Release notes for the desktop build", {
            createdAt: on(2 + index),
          }),
        );
      }
      yield* Effect.forEach(events, projections.apply, { discard: true });
      const ids = (query: string, projectIds?: ReadonlyArray<ProjectId>) =>
        search
          .search({ query, limit: 2 }, projectIds === undefined ? undefined : { projectIds })
          .pipe(Effect.map((result) => result.matches.map((match) => match.threadId)));

      // Unscoped, the busy project fills the limit.
      assert.notInclude(yield* ids("release notes"), target);
      // Scoped, each path finds the target: exact, meaning, and time only.
      assert.deepEqual(yield* ids("release notes", [wanted]), [target]);
      assert.deepEqual(yield* ids("the desktop notes we released", [wanted]), [target]);
      assert.deepEqual(yield* ids("what did I do last week", [wanted]), [target]);
      // An empty scope finds nothing.
      assert.deepEqual(yield* ids("release notes", []), []);
    }),
  );
});

it.layer(
  Layer.mergeAll(
    ThreadSearch.layerWith({ meaningScanLimit: 3 }),
    ProjectionStore.layer,
    ProjectStore.layer,
  ).pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
)("ThreadSearch with a small scan limit", (it) => {
  it.effect("reads messages in the spoken time window before newer ones", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.UTC(2026, 11, 7, 15));
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const search = yield* ThreadSearch.ThreadSearch;
      const project = ProjectId.make("project:scan-limit");
      yield* createProject(project);
      const october = ThreadId.make("thread:october-release");
      const recent = (index: number) => ThreadId.make(`thread:recent-release-${index}`);
      const events: OrchestrationV2DomainEvent[] = [
        thread(october, project),
        message(october, "october", "user", "Release notes for the desktop build", {
          createdAt: DateTime.makeUnsafe(Date.UTC(2026, 9, 8, 12)),
        }),
      ];
      // Four newer threads match the same words and would fill the scan.
      for (let index = 0; index < 4; index += 1) {
        events.push(
          thread(recent(index), project),
          message(recent(index), `recent-${index}`, "user", "Release notes for the desktop build", {
            createdAt: DateTime.makeUnsafe(Date.UTC(2026, 11, 1 + index, 12)),
          }),
        );
      }
      yield* Effect.forEach(events, projections.apply, { discard: true });

      const result = yield* search.search({ query: "the desktop release notes from October" });
      assert.equal(result.matches[0]?.threadId, october);
    }),
  );
});
