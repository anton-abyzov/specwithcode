import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  MessageId,
  ProjectId,
  type ServerSettings as ServerSettingsValue,
  type ThreadIncrementProgress,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as IdAllocator from "../orchestration-v2/IdAllocator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ThreadIncrementProgressService from "../project/ThreadIncrementProgressService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AdversarialReviewReactor from "./AdversarialReviewReactor.ts";
import * as AdversarialReviewService from "./AdversarialReviewService.ts";

const projectId = ProjectId.make("project-review");
const task = (status: ThreadIncrementProgress["tasks"][number]["status"]) =>
  ({ id: `T-${status}`, title: status, status, criteria: [], note: null }) as never;

const personThread = {
  title: "Sign in with passkeys",
  lineage: { relationshipToParent: null },
  origin: undefined,
  archivedAt: null,
  deletedAt: null,
} as const;

describe("featureCompleteForReview", () => {
  it("needs every task done or skipped", () => {
    expect(
      AdversarialReviewReactor.featureCompleteForReview({
        readable: true,
        tasks: [task("done"), task("skipped")],
      }),
    ).toBe(true);
    expect(
      AdversarialReviewReactor.featureCompleteForReview({
        readable: true,
        tasks: [task("done"), task("claimed")],
      }),
    ).toBe(false);
    expect(
      AdversarialReviewReactor.featureCompleteForReview({
        readable: true,
        tasks: [task("done"), task("blocked")],
      }),
    ).toBe(false);
  });

  it("never fires without a readable increment with tasks", () => {
    expect(AdversarialReviewReactor.featureCompleteForReview(null)).toBe(false);
    expect(AdversarialReviewReactor.featureCompleteForReview(undefined)).toBe(false);
    expect(AdversarialReviewReactor.featureCompleteForReview({ readable: true, tasks: [] })).toBe(
      false,
    );
    expect(
      AdversarialReviewReactor.featureCompleteForReview({ readable: false, tasks: [task("done")] }),
    ).toBe(false);
  });
});

describe("runMayTakeAutoReview", () => {
  const delegated = { ...personThread, lineage: { relationshipToParent: "subagent" } };
  const fromCoordinator = { scheduledTaskId: undefined, senderThreadId: "thread:coordinator" };
  it("follows the person-only rules while the thread follows the project", () => {
    expect(AdversarialReviewReactor.runMayTakeAutoReview(personThread as never, undefined)).toBe(
      true,
    );
    expect(
      AdversarialReviewReactor.runMayTakeAutoReview(
        personThread as never,
        fromCoordinator as never,
      ),
    ).toBe(false);
    expect(AdversarialReviewReactor.runMayTakeAutoReview(delegated as never, undefined)).toBe(
      false,
    );
  });

  it("lets the thread's own On review a delegated thread and an agent's run", () => {
    const on = { ...delegated, reviewMode: "on" };
    expect(
      AdversarialReviewReactor.runMayTakeAutoReview(on as never, fromCoordinator as never),
    ).toBe(true);
    expect(
      AdversarialReviewReactor.runMayTakeAutoReview(
        { ...on, title: AdversarialReviewService.adversarialReviewTitle("x") } as never,
        undefined,
      ),
    ).toBe(false);
    expect(
      AdversarialReviewReactor.runMayTakeAutoReview(
        { ...on, archivedAt: "2026-11-18T00:00:00.000Z" } as never,
        undefined,
      ),
    ).toBe(false);
    expect(
      AdversarialReviewReactor.runMayTakeAutoReview(
        { ...on, purpose: "advisor" } as never,
        undefined,
      ),
    ).toBe(false);
  });
});

describe("threadTakesAutoReview", () => {
  it("skips review threads, subagents, outside clients and archived threads", () => {
    expect(AdversarialReviewReactor.threadTakesAutoReview(personThread as never)).toBe(true);
    expect(
      AdversarialReviewReactor.threadTakesAutoReview({
        ...personThread,
        title: AdversarialReviewService.adversarialReviewTitle(personThread.title),
      } as never),
    ).toBe(false);
    expect(
      AdversarialReviewReactor.threadTakesAutoReview({
        ...personThread,
        lineage: { relationshipToParent: "subagent" },
      } as never),
    ).toBe(false);
    expect(
      AdversarialReviewReactor.threadTakesAutoReview({
        ...personThread,
        archivedAt: "2026-11-04T08:00:00.000Z",
      } as never),
    ).toBe(false);
  });
});

const coordinatorId = ThreadId.make("thread:coordinator");
const workerId = ThreadId.make("thread:worker");
const otherWorkerId = ThreadId.make("thread:worker-2");
const followsProject = { ...personThread, id: workerId, projectId, creationSource: "mcp" };
const handed = (senderThreadId: string, senderRunId?: string) =>
  ({ senderThreadId, ...(senderRunId === undefined ? {} : { senderRunId }) }) as never;
const person = {} as never;
const coordinator = { id: coordinatorId, projectId, title: "Coordinator", origin: undefined };
/** Reads a launch chain from a table keyed "thread/run". */
const chain =
  (links: Record<string, AdversarialReviewReactor.LaunchChainLink | null>) =>
  (
    threadId: ThreadId,
    runId: string,
  ): Effect.Effect<AdversarialReviewReactor.LaunchChainLink | null> =>
    Effect.succeed(links[`${threadId}/${runId}`] ?? null);
const takes = (
  thread: object,
  message: never | undefined,
  links: Record<string, AdversarialReviewReactor.LaunchChainLink | null> = {},
) => AdversarialReviewReactor.runTakesAutoReview(thread as never, message, chain(links));

describe("runTakesAutoReview", () => {
  const fromPerson = { [`${coordinatorId}/run-c1`]: { thread: coordinator, message: person } };

  it.effect("reviews a worker its coordinator launched from a person's run", () =>
    Effect.gen(function* () {
      expect(yield* takes(followsProject, handed(coordinatorId, "run-c1"), fromPerson)).toBe(true);
      // A task handed out with delegate_task is the same handed work.
      expect(
        yield* takes(
          { ...followsProject, lineage: { relationshipToParent: "subagent" } },
          handed(coordinatorId, "run-c1"),
          fromPerson,
        ),
      ).toBe(true);
    }),
  );

  it.effect("does not review a routine's coordinator's worker", () =>
    Effect.gen(function* () {
      expect(
        yield* takes(followsProject, handed(coordinatorId, "run-c1"), {
          [`${coordinatorId}/run-c1`]: {
            thread: coordinator,
            message: { scheduledTaskId: "task:nightly" } as never,
          },
        }),
      ).toBe(false);
    }),
  );

  it.effect("does not review a worker another project's coordinator launched", () =>
    Effect.gen(function* () {
      expect(
        yield* takes(followsProject, handed(coordinatorId, "run-c1"), {
          [`${coordinatorId}/run-c1`]: {
            thread: { ...coordinator, projectId: ProjectId.make("project-other") },
            message: person,
          },
        }),
      ).toBe(false);
      expect(
        yield* takes(followsProject, handed(coordinatorId, "run-c1"), {
          [`${coordinatorId}/run-c1`]: {
            thread: { ...coordinator, origin: { kind: "fleet_machine", label: "m4" } as never },
            message: person,
          },
        }),
      ).toBe(false);
    }),
  );

  it.effect("never reviews a review thread, renamed or not, nor work one handed out", () =>
    Effect.gen(function* () {
      const reviewOf = { threadId: sourceId, incrementId: "0042-passkeys" };
      expect(
        yield* takes(
          { ...followsProject, title: "Renamed", reviewOf },
          handed(coordinatorId, "run-c1"),
          fromPerson,
        ),
      ).toBe(false);
      expect(
        yield* takes(followsProject, handed(coordinatorId, "run-c1"), {
          [`${coordinatorId}/run-c1`]: {
            thread: { ...coordinator, title: "Renamed", reviewOf },
            message: person,
          },
        }),
      ).toBe(false);
    }),
  );

  it.effect("follows four hops to a person and no further", () =>
    Effect.gen(function* () {
      const hop = (index: number, message: never) => ({
        thread: { ...coordinator, id: ThreadId.make(`thread:hop-${index}`) },
        message,
      });
      const four = {
        "thread:hop-1/run-1": hop(1, handed("thread:hop-2", "run-2")),
        "thread:hop-2/run-2": hop(2, handed("thread:hop-3", "run-3")),
        "thread:hop-3/run-3": hop(3, handed("thread:hop-4", "run-4")),
        "thread:hop-4/run-4": hop(4, person),
      };
      expect(yield* takes(followsProject, handed("thread:hop-1", "run-1"), four)).toBe(true);
      expect(
        yield* takes(followsProject, handed("thread:hop-1", "run-1"), {
          ...four,
          "thread:hop-4/run-4": hop(4, handed("thread:hop-5", "run-5")),
          "thread:hop-5/run-5": hop(5, person),
        }),
      ).toBe(false);
    }),
  );

  it.effect("does not review when the chain cannot be followed", () =>
    Effect.gen(function* () {
      // A launch from before the sending run was stamped.
      expect(yield* takes(followsProject, handed(coordinatorId), fromPerson)).toBe(false);
      // A sending run that cannot be read.
      expect(yield* takes(followsProject, handed(coordinatorId, "run-gone"), fromPerson)).toBe(
        false,
      );
      expect(
        yield* takes(followsProject, handed(coordinatorId, "run-c1"), {
          [`${coordinatorId}/run-c1`]: { thread: coordinator, message: undefined },
        }),
      ).toBe(false);
      // A thread that comes up twice.
      expect(
        yield* takes(followsProject, handed(coordinatorId, "run-c1"), {
          [`${coordinatorId}/run-c1`]: { thread: coordinator, message: handed(workerId, "run-w0") },
          [`${workerId}/run-w0`]: { thread: followsProject, message: person },
        }),
      ).toBe(false);
    }),
  );

  it.effect("keeps Off, advisors, a provider's own subagents and outside work out", () =>
    Effect.gen(function* () {
      const message = handed(coordinatorId, "run-c1");
      expect(yield* takes({ ...followsProject, reviewMode: "off" }, message, fromPerson)).toBe(
        false,
      );
      expect(yield* takes({ ...followsProject, purpose: "advisor" }, message, fromPerson)).toBe(
        false,
      );
      expect(
        yield* takes(
          {
            ...followsProject,
            lineage: { relationshipToParent: "subagent" },
            creationSource: "provider",
          },
          message,
          fromPerson,
        ),
      ).toBe(false);
      expect(
        yield* takes(
          { ...followsProject, origin: { kind: "mcp_client", label: "Cursor" } },
          message,
          fromPerson,
        ),
      ).toBe(false);
      expect(
        yield* takes(
          { ...followsProject, archivedAt: "2026-12-09T00:00:00.000Z" },
          message,
          fromPerson,
        ),
      ).toBe(false);
    }),
  );
});

const sourceId = ThreadId.make("thread:source");
const reviewThreadId = ThreadId.make("thread:review");
const completed = (threadId: ThreadId, runId: string) =>
  ({
    type: "run.updated",
    payload: {
      id: runId,
      threadId,
      status: "completed",
      userMessageId: MessageId.make(`message-${runId}`),
    },
  }) as never;

const runReactor = (input: {
  readonly auto: boolean;
  readonly notices?: string[];
  /** The source thread's own review choice. */
  readonly reviewMode?: "on" | "off" | null;
  /** The choice from the source thread's second read on, as if changed during the recheck wait. */
  readonly laterReviewMode?: "on" | "off" | null;
  /** The source thread's project from its second read on, as if it moved during the wait. */
  readonly laterProjectId?: ProjectId;
  readonly tasks: ReadonlyArray<never>;
  /** Tasks from the second read on, as a cached first read would lag them. */
  readonly laterTasks?: ReadonlyArray<never>;
  readonly binding?: ThreadIncrementProgress["binding"];
  readonly events: ReadonlyArray<never>;
  /** Time to let pass after the events, for the recheck. */
  readonly wait?: string;
  /** Per thread: fields laid over the person's thread, its runs and its messages. */
  readonly threads?: Record<
    string,
    {
      readonly thread?: object;
      readonly runs?: ReadonlyArray<object>;
      readonly messages?: ReadonlyArray<object>;
    }
  >;
  /** What already covers the finished work, as the review service reads it. */
  readonly standing?: AdversarialReviewService.StandingReview;
}) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<void>();
    const starts: Array<AdversarialReviewService.AdversarialReviewStartInput> = [];
    let reads = 0;
    let threadReads = 0;
    const settings: ServerSettingsValue = {
      ...DEFAULT_SERVER_SETTINGS,
      adversarialReview: {
        ...DEFAULT_SERVER_SETTINGS.adversarialReview,
        autoOnFeatureComplete: input.auto,
      },
    };
    const services = Layer.mergeAll(
      Layer.succeed(EventSink.EventSinkV2, {
        commitCommand: (command: { events: { payload: { message: string } }[] }) =>
          Effect.sync(() => input.notices?.push(command.events[0]!.payload.message)),
      } as never),
      Layer.succeed(IdAllocator.IdAllocatorV2, {
        allocate: { event: () => Effect.succeed("event") },
        derive: { runSignalTurnItem: () => "item" },
      } as never),
      Layer.succeed(ThreadManagementService.ThreadManagementService, {
        streamDomainEvents: Stream.concat(
          Stream.fromIterable(input.events),
          Stream.fromEffect(Deferred.succeed(done, undefined)).pipe(
            Stream.drain,
            // The domain event stream never ends; ending it would stop the reactor's fibers.
            Stream.concat(Stream.never),
          ),
        ),
        getThreadRecords: (threadId: ThreadId) => {
          const later = threadId === sourceId && threadReads++ > 0;
          const reviewMode =
            later && input.laterReviewMode !== undefined
              ? input.laterReviewMode
              : threadId === sourceId
                ? input.reviewMode
                : undefined;
          return Effect.succeed({
            thread: {
              ...personThread,
              ...(reviewMode === undefined ? {} : { reviewMode }),
              id: threadId,
              projectId: later ? (input.laterProjectId ?? projectId) : projectId,
              title:
                threadId === reviewThreadId
                  ? AdversarialReviewService.adversarialReviewTitle(personThread.title)
                  : personThread.title,
              ...input.threads?.[threadId]?.thread,
            },
            messages: input.threads?.[threadId]?.messages ?? [],
            runs: input.threads?.[threadId]?.runs ?? [],
          });
        },
      } as never),
      Layer.succeed(ProjectService.ProjectService, {
        getById: (id: ProjectId) =>
          Effect.succeed(Option.some({ id, title: "App", workspaceRoot: "/repo" })),
      } as never),
      Layer.succeed(ServerSettings.ServerSettingsService, {
        getSettings: Effect.succeed(settings),
      } as never),
      Layer.succeed(ThreadIncrementProgressService.ThreadIncrementProgressService, {
        read: (request: { readonly threadIds: ReadonlyArray<ThreadId> }) =>
          Effect.succeed({
            projectId,
            threads: request.threadIds.map((threadId) => ({
              threadId,
              incrementId: "0042-passkeys",
              binding: input.binding ?? "claim",
              readable: true,
              tasks: reads++ === 0 ? input.tasks : (input.laterTasks ?? input.tasks),
            })),
          }),
      } as never),
      Layer.succeed(AdversarialReviewService.AdversarialReviewService, {
        start: (request: AdversarialReviewService.AdversarialReviewStartInput) =>
          Effect.sync(() => {
            starts.push(request);
            if (input.notices)
              return {
                status: "no-reviewer" as const,
                skipped: [
                  {
                    selection: { instanceId: "copilot", model: "gemini-4-neon" } as never,
                    reason: "limited" as const,
                  },
                ],
              };
            return {
              status: "started" as const,
              threadId: reviewThreadId,
              reviewer: { instanceId: "codex", model: "gpt-6.1-sol" } as never,
              skipped: [],
            };
          }),
        standing: () => Effect.succeed(input.standing ?? null),
      }),
    );
    yield* AdversarialReviewReactor.start.pipe(Effect.provide(services));
    yield* Deferred.await(done);
    if (input.wait !== undefined) {
      yield* TestClock.adjust(input.wait as never);
      for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
    }
    return starts;
  }).pipe(Effect.scoped);

describe("AdversarialReviewReactor", () => {
  it.effect("reports unavailable reviewers once without consuming later attempts", () =>
    Effect.gen(function* () {
      const notices: string[] = [];
      const starts = yield* runReactor({
        notices,
        auto: true,
        tasks: [task("done")],
        events: [completed(sourceId, "one"), completed(sourceId, "two")],
      });
      expect(starts).toHaveLength(2);
      expect(notices).toEqual([
        "No automatic review: no model from another family is ready. gemini-4-neon (copilot): at its usage limit.",
      ]);
    }),
  );
  it.effect("starts one review when the increment's last task finishes", () =>
    Effect.gen(function* () {
      const starts = yield* runReactor({
        auto: true,
        tasks: [task("done"), task("skipped")],
        events: [
          completed(sourceId, "run-1"),
          completed(sourceId, "run-2"),
          completed(reviewThreadId, "run-3"),
        ],
      });
      expect(starts).toEqual([
        {
          threadId: sourceId,
          commandId: "adversarial-review:project-review:0042-passkeys",
          trigger: "feature-complete",
        },
      ]);
    }),
  );

  it.effect("starts nothing with the setting off or a task still open", () =>
    Effect.gen(function* () {
      const off = yield* runReactor({
        auto: false,
        tasks: [task("done")],
        events: [completed(sourceId, "run-1")],
      });
      const open = yield* runReactor({
        auto: true,
        tasks: [task("done"), task("claimed")],
        events: [completed(sourceId, "run-1")],
      });
      expect(off).toEqual([]);
      expect(open).toEqual([]);
    }),
  );

  it.effect("reads the thread's own choice before the project's", () =>
    Effect.gen(function* () {
      const onOverOff = yield* runReactor({
        auto: false,
        reviewMode: "on",
        tasks: [task("done")],
        events: [completed(sourceId, "run-1")],
      });
      const offOverOn = yield* runReactor({
        auto: true,
        reviewMode: "off",
        tasks: [task("done")],
        events: [completed(sourceId, "run-1")],
      });
      const follows = yield* runReactor({
        auto: true,
        reviewMode: null,
        tasks: [task("done")],
        events: [completed(sourceId, "run-1")],
      });
      expect(onOverOff.map((start) => start.threadId)).toEqual([sourceId]);
      expect(offOverOn).toEqual([]);
      expect(follows.map((start) => start.threadId)).toEqual([sourceId]);
    }),
  );

  it.effect("never reviews an increment a thread only names", () =>
    Effect.gen(function* () {
      const starts = yield* runReactor({
        auto: true,
        binding: "name",
        tasks: [task("done")],
        events: [completed(sourceId, "run-1")],
      });
      expect(starts).toEqual([]);
    }),
  );

  it.effect("looks again once the cached progress has expired", () =>
    Effect.gen(function* () {
      const early = yield* runReactor({
        auto: true,
        tasks: [task("done"), task("claimed")],
        laterTasks: [task("done"), task("done")],
        events: [completed(sourceId, "run-1")],
        wait: "5 seconds",
      });
      expect(early).toEqual([]);
      const later = yield* runReactor({
        auto: true,
        tasks: [task("done"), task("claimed")],
        laterTasks: [task("done"), task("done")],
        events: [completed(sourceId, "run-1")],
        wait: "6 seconds",
      });
      expect(later.map((start) => start.commandId)).toEqual([
        "adversarial-review:project-review:0042-passkeys",
      ]);
    }),
  );

  it.effect("starts nothing on the recheck once the thread moved to another project", () =>
    Effect.gen(function* () {
      const starts = yield* runReactor({
        auto: true,
        laterProjectId: ProjectId.make("project-other"),
        tasks: [task("done"), task("claimed")],
        laterTasks: [task("done"), task("done")],
        events: [completed(sourceId, "run-1")],
        wait: "6 seconds",
      });
      expect(starts).toEqual([]);
    }),
  );

  it.effect("starts nothing on the recheck once the thread was set to Off", () =>
    Effect.gen(function* () {
      const starts = yield* runReactor({
        auto: true,
        reviewMode: null,
        laterReviewMode: "off",
        tasks: [task("done"), task("claimed")],
        laterTasks: [task("done"), task("done")],
        events: [completed(sourceId, "run-1")],
        wait: "6 seconds",
      });
      expect(starts).toEqual([]);
    }),
  );
  const launchedBy = (workerRun: string) => ({
    thread: { creationSource: "mcp" },
    messages: [
      { id: `message-${workerRun}`, senderThreadId: coordinatorId, senderRunId: "run-c1" },
    ],
  });
  const coordinatorThreads = {
    [coordinatorId]: {
      runs: [{ id: "run-c1", userMessageId: "message-run-c1" }],
      messages: [{ id: "message-run-c1" }],
    },
  };

  it.effect("reviews a coordinator's worker when the project says so", () =>
    Effect.gen(function* () {
      const starts = yield* runReactor({
        auto: true,
        tasks: [task("done")],
        events: [completed(workerId, "run-w1")],
        threads: { ...coordinatorThreads, [workerId]: launchedBy("run-w1") },
      });
      expect(starts.map((start) => start.threadId)).toEqual([workerId]);
      const off = yield* runReactor({
        auto: false,
        tasks: [task("done")],
        events: [completed(workerId, "run-w1")],
        threads: { ...coordinatorThreads, [workerId]: launchedBy("run-w1") },
      });
      expect(off).toEqual([]);
    }),
  );

  it.effect("starts one review when two workers finish one increment", () =>
    Effect.gen(function* () {
      const starts = yield* runReactor({
        auto: true,
        tasks: [task("done")],
        events: [completed(workerId, "run-w1"), completed(otherWorkerId, "run-w2")],
        threads: {
          ...coordinatorThreads,
          [workerId]: launchedBy("run-w1"),
          [otherWorkerId]: launchedBy("run-w2"),
        },
      });
      expect(starts.map((start) => start.threadId)).toEqual([workerId]);
    }),
  );

  it.effect("starts nothing while a handed-out review runs or the head is already reviewed", () =>
    Effect.gen(function* () {
      const running = yield* runReactor({
        auto: true,
        tasks: [task("done")],
        events: [completed(sourceId, "run-1"), completed(sourceId, "run-2")],
        standing: { kind: "running" },
      });
      const recorded = yield* runReactor({
        auto: true,
        tasks: [task("done")],
        events: [completed(sourceId, "run-1")],
        standing: { kind: "recorded", head: "a".repeat(40), reportPath: "/reports/review-1.md" },
      });
      expect(running).toEqual([]);
      expect(recorded).toEqual([]);
    }),
  );
});
