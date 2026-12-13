import { describe, expect, it } from "@effect/vitest";
import {
  CommandId,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import type { ThreadLaunchInput } from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ThreadIncrementProgressService from "../project/ThreadIncrementProgressService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AdversarialReviewService from "./AdversarialReviewService.ts";

const now = Date.parse("2026-11-04T08:00:00.000Z");
const fresh = DateTime.formatIso(DateTime.makeUnsafe(now));
const projectId = ProjectId.make("project-review");
const sourceId = ThreadId.make("thread:source");
const reviewId = ThreadId.make("thread:review");
const worktreePath = "/repo/.worktrees/feat-login";

function provider(
  id: string,
  driver: string,
  displayName: string,
  models: ReadonlyArray<{ readonly slug: string; readonly name: string }>,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    displayName,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: fresh,
    version: null,
    models: models.map((model) => ({ ...model, isCustom: false, capabilities: null })),
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: fresh,
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 20,
          resetsAt: "2026-11-06T00:00:00.000Z",
        },
      ],
    },
    ...over,
  } as ServerProvider;
}

const claude = provider("claudeAgent", "claudeAgent", "Claude", [
  { slug: "claude-opus-5-5", name: "Opus 5.5" },
  { slug: "claude-fable-5-1", name: "Fable 5.1" },
]);
const codex = provider("codex", "codex", "Codex", [
  { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol" },
  { slug: "gpt-6-astra", name: "GPT-6 Astra" },
]);
const copilotClaude = provider("copilot", "acpRegistry", "GitHub Copilot", [
  { slug: "claude-opus-5.5", name: "Claude Opus 5.5" },
]);

const sourceThread = {
  id: sourceId,
  projectId,
  title: "Sign in with passkeys",
  providerInstanceId: claude.instanceId,
  modelSelection: { instanceId: claude.instanceId, model: "claude-opus-5-5" },
  runtimeMode: "auto-accept-edits",
  interactionMode: "plan",
  branch: "feat/login",
  worktreePath,
  linkedPullRequest: {
    projectId,
    repository: "acme/app",
    number: 42,
    url: "https://github.com/acme/app/pull/42",
  },
};

interface RefreshSpy {
  /** The list a usage refresh leaves; a function reads the clock when the refresh ends. */
  after?: ReadonlyArray<ServerProvider> | ((nowMs: number) => ReadonlyArray<ServerProvider>);
  /** How long the refresh takes. */
  takes?: string;
  readonly asked: string[];
}

const services = (
  providers: ReadonlyArray<ServerProvider>,
  launches: Array<ThreadLaunchInput>,
  thread: Partial<typeof sourceThread>,
  /** The list a usage refresh leaves, and the accounts it was asked for. */
  refresh: RefreshSpy = { asked: [] },
) => {
  let current = providers;
  return Layer.mergeAll(
    Layer.succeed(ThreadManagementService.ThreadManagementService, {
      getThreadRecords: (threadId: ThreadId) =>
        Effect.succeed({ thread: { ...sourceThread, ...thread, id: threadId } }),
    } as never),
    Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
      launch: (input: ThreadLaunchInput) =>
        Effect.sync(() => {
          launches.push(input);
          return { threadId: reviewId, projection: {} as never, resumed: false };
        }),
    } as never),
    Layer.succeed(ThreadIncrementProgressService.ThreadIncrementProgressService, {
      read: () =>
        Effect.succeed({
          projectId,
          threads: [
            {
              threadId: sourceId,
              incrementId: "0042-passkeys",
              specPath: "/repo/.specweave/increments/0042-passkeys/spec.md",
            },
          ],
        }),
    } as never),
    Layer.succeed(ProjectService.ProjectService, {
      getById: (id: ProjectId) =>
        Effect.succeed(
          id === projectId
            ? Option.some({ id: projectId, title: "App", workspaceRoot: "/repo" })
            : Option.none(),
        ),
    } as never),
    Layer.succeed(ProviderRegistry.ProviderRegistry, {
      getProviders: Effect.sync(() => current),
      refreshInstance: (instanceId: string) =>
        Effect.gen(function* () {
          refresh.asked.push(instanceId);
          if (refresh.takes !== undefined) yield* TestClock.adjust(refresh.takes as never);
          const at = DateTime.toEpochMillis(yield* DateTime.now);
          const after = refresh.after;
          current = typeof after === "function" ? after(at) : (after ?? current);
          return current;
        }),
    } as never),
    Layer.succeed(ServerSettings.ServerSettingsService, {
      getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
    } as never),
  );
};

const start = (
  providers: ReadonlyArray<ServerProvider>,
  input: Partial<AdversarialReviewService.AdversarialReviewStartInput> = {},
  thread: Partial<typeof sourceThread> = {},
  refresh: RefreshSpy = { asked: [] },
) => {
  const launches: Array<ThreadLaunchInput> = [];
  return Effect.gen(function* () {
    yield* TestClock.setTime(now);
    const service = yield* AdversarialReviewService.AdversarialReviewService;
    const result = yield* service.start({
      threadId: sourceId,
      commandId: CommandId.make("review-1"),
      trigger: "manual",
      ...input,
    });
    return { result, launches };
  }).pipe(
    Effect.provide(
      AdversarialReviewService.layer.pipe(
        Layer.provide(services(providers, launches, thread, refresh)),
      ),
    ),
  );
};

describe("AdversarialReviewService", () => {
  it.effect("reviews a Claude thread on Codex, on the source worktree, with the prompt", () =>
    Effect.gen(function* () {
      const { result, launches } = yield* start([claude, codex, copilotClaude]);
      expect(result).toEqual({
        status: "started",
        threadId: reviewId,
        reviewer: { instanceId: codex.instanceId, model: "gpt-6.1-sol" },
        skipped: [],
      });
      expect(launches).toHaveLength(1);
      const launch = launches[0]!;
      expect(launch.title).toBe("Adversarial review: Sign in with passkeys");
      expect(launch.modelSelection).toEqual({ instanceId: codex.instanceId, model: "gpt-6.1-sol" });
      // Marked as review work, so a limit stop may keep it on the Review track.
      expect(launch.routing).toMatchObject({
        reviewAuthorFamily: "claude",
        taskClass: "review",
        selection: launch.modelSelection,
      });
      expect(launch.workspaceStrategy).toEqual({
        type: "existing_worktree",
        worktreePath,
        branch: "feat/login",
      });
      expect(launch.runtimeMode).toBe("auto-accept-edits");
      expect(launch.interactionMode).toBe("default");
      expect(launch.launchFallbackFrom).toBeNull();
      expect(launch.increment).toBeUndefined();
      expect(launch.createdBy).toBe("user");
      expect(launch.creationSource).toBe("web");
      const text = launch.initialMessage?.text ?? "";
      expect(text).toContain("Adversarial review.");
      expect(text).toContain("Claude · Opus 5.5");
      expect(text).toContain("0042-passkeys");
      expect(text).toContain("https://github.com/acme/app/pull/42");
      // The mark, not the title, is what tells the review thread apart.
      expect(launch.reviewOf).toEqual({ threadId: "thread:source", incrementId: "0042-passkeys" });
      expect(
        AdversarialReviewService.isAdversarialReviewThread({
          title: "Renamed by its reader",
          reviewOf: launch.reviewOf,
        }),
      ).toBe(true);
      expect(AdversarialReviewService.isAdversarialReviewThread({ title: launch.title })).toBe(
        true,
      );
    }),
  );

  it.effect("refuses a reviewer the person picked from the author's family", () =>
    Effect.gen(function* () {
      const picked = { instanceId: copilotClaude.instanceId, model: "claude-opus-5.5" };
      const { result, launches } = yield* start([claude, codex, copilotClaude], {
        reviewer: picked,
      });
      expect(result).toEqual({
        status: "no-reviewer",
        skipped: [{ selection: picked, reason: "same-family" }],
      });
      expect(launches).toHaveLength(0);
    }),
  );

  it.effect("starts nothing and says why when no other family can review", () =>
    Effect.gen(function* () {
      const signedOutCodex = provider(
        "codex",
        "codex",
        "Codex",
        [{ slug: "gpt-6.1-sol", name: "GPT-6.1 Sol" }],
        { auth: { status: "unauthenticated" } },
      );
      const { result, launches } = yield* start([claude, signedOutCodex, copilotClaude]);
      expect(result.status).toBe("no-reviewer");
      expect(result.skipped.length).toBeGreaterThan(0);
      expect(result.skipped.some((skip) => skip.selection.instanceId === "codex")).toBe(true);
      expect(launches).toHaveLength(0);
    }),
  );

  it.effect("starts an automatic review as the server", () =>
    Effect.gen(function* () {
      const { launches } = yield* start([claude, codex], { trigger: "feature-complete" });
      expect(launches[0]?.createdBy).toBe("system");
      expect(launches[0]?.creationSource).toBe("server");
    }),
  );

  it.effect("reviews work in the project root without switching its branch", () =>
    Effect.gen(function* () {
      const { launches } = yield* start([claude, codex], {}, { worktreePath: null as never });
      expect(launches[0]?.workspaceStrategy).toEqual({ type: "root" });
      const text = launches[0]?.initialMessage?.text ?? "";
      expect(text).toContain("git diff origin/main...feat/login");
      expect(text).toContain("Do not check out the branch");
    }),
  );

  it.effect("reads a reviewer's stale usage again before picking", () =>
    Effect.gen(function* () {
      const old = DateTime.formatIso(DateTime.makeUnsafe(now - 6 * 60_000));
      const full = (checkedAt: string, usedPercent: number) => ({
        usageLimits: {
          checkedAt,
          windows: [
            {
              id: "seven_day",
              kind: "weekly" as const,
              label: "Weekly",
              usedPercent,
              resetsAt: "2026-11-06T00:00:00.000Z",
            },
          ],
        },
      });
      const sol = [{ slug: "gpt-6.1-sol", name: "GPT-6.1 Sol" }];
      // Six minutes ago Codex was near full; a fresh reading shows room.
      const staleCodex = provider("codex", "codex", "Codex", sol, full(old, 95));
      const freshCodex = provider("codex", "codex", "Codex", sol, full(fresh, 30));
      const refresh = { after: [claude, freshCodex], asked: [] as string[] };
      const { result, launches } = yield* start([claude, staleCodex], {}, {}, refresh);
      expect(refresh.asked).toEqual(["codex"]);
      expect(result.status).toBe("started");
      expect(launches[0]?.modelSelection.instanceId).toBe("codex");

      // With every reading fresh nothing is read again.
      const quiet = { asked: [] as string[] };
      yield* start([claude, codex], {}, {}, quiet);
      expect(quiet.asked).toEqual([]);
    }),
  );

  it.effect("counts a reading the refresh took as fresh, though it is newer than the start", () =>
    Effect.gen(function* () {
      const sol = [{ slug: "gpt-6.1-sol", name: "GPT-6.1 Sol" }];
      const reading = (atMs: number, usedPercent: number) => ({
        usageLimits: {
          checkedAt: DateTime.formatIso(DateTime.makeUnsafe(atMs)),
          windows: [
            {
              id: "seven_day",
              kind: "weekly" as const,
              label: "Weekly",
              usedPercent,
              resetsAt: "2026-11-06T00:00:00.000Z",
            },
          ],
        },
      });
      // A real read takes time, so its reading is stamped after the review began.
      const refresh: RefreshSpy = {
        takes: "2 seconds",
        after: (at) => [claude, provider("codex", "codex", "Codex", sol, reading(at, 30))],
        asked: [],
      };
      const stale = provider("codex", "codex", "Codex", sol, reading(now - 6 * 60_000, 95));
      const { result } = yield* start([claude, stale], {}, {}, refresh);
      expect(refresh.asked).toEqual(["codex"]);
      expect(result.status).toBe("started");
      expect(result.skipped).toEqual([]);
    }),
  );
});

describe("isAdversarialReviewThread", () => {
  it("knows a review by its stored mark, whatever it is renamed to", () => {
    const renamed = { title: "Passkeys, second look" };
    expect(AdversarialReviewService.isAdversarialReviewThread(renamed)).toBe(false);
    expect(
      AdversarialReviewService.isAdversarialReviewThread({
        ...renamed,
        reviewOf: { threadId: "thread:source" as never, incrementId: "0042-passkeys" },
      }),
    ).toBe(true);
    // A review handed out with delegate_task carries the reviewer lock.
    expect(
      AdversarialReviewService.isAdversarialReviewThread({
        ...renamed,
        routing: { reviewFamily: "google" } as never,
      }),
    ).toBe(true);
    // A person's own thread that Auto classed as review work is not a review of other work.
    expect(
      AdversarialReviewService.isAdversarialReviewThread({
        ...renamed,
        routing: { taskClass: "review" } as never,
      }),
    ).toBe(false);
    // A delegated review whose reviewer has no known family carries only the task class.
    expect(
      AdversarialReviewService.isAdversarialReviewThread({
        ...renamed,
        lineage: { relationshipToParent: "subagent" } as never,
        routing: { taskClass: "review" } as never,
      }),
    ).toBe(true);
  });
});

describe("crossFamilyReviewOfHeads", () => {
  const reviewed = {
    head: "a".repeat(40),
    repo: null,
    verdict: "ship" as const,
    reportPath: "/reports/reviews/review-1.md",
    family: "google",
    model: "gemini-4-neon",
    author: null,
  };
  const own = { ...reviewed, family: "claude", model: null, reportPath: "/reports/own.md" };
  const of = AdversarialReviewService.crossFamilyReviewOfHeads;

  it("counts a recorded review of the head by another family", () => {
    expect(of([[reviewed]], "claude")).toBe(reviewed);
    expect(of([[{ ...reviewed, author: "claude" }]], "google")).toEqual({
      ...reviewed,
      author: "claude",
    });
    // The author's own family recorded later does not hide it.
    expect(of([[own, reviewed]], "claude")).toBe(reviewed);
  });

  it("does not count the author's own family, an unknown reviewer or no record", () => {
    expect(of([[reviewed]], "google")).toBeNull();
    expect(of([[{ ...reviewed, author: "google" }]], "claude")).toBeNull();
    expect(of([[{ ...reviewed, family: "unknown", model: null }]], "claude")).toBeNull();
    expect(of([[]], "claude")).toBeNull();
    expect(of([], "claude")).toBeNull();
    expect(of(null, "claude")).toBeNull();
  });

  it("needs another family's review in every repository under review", () => {
    expect(of([[own], [reviewed]], "claude")).toBeNull();
    expect(of([[reviewed], []], "claude")).toBeNull();
    expect(of([[reviewed], [own, reviewed]], "claude")).toBe(reviewed);
  });
});

describe("standing", () => {
  const reviewTask = { origin: "app_owned", status: "running", routing: { taskClass: "review" } };
  const read = (subagents: ReadonlyArray<object>, peers: ReadonlyArray<object> = []) =>
    Effect.gen(function* () {
      const service = yield* AdversarialReviewService.AdversarialReviewService;
      return yield* service.standing(sourceId);
    }).pipe(
      Effect.provide(
        AdversarialReviewService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              services([claude, codex], [], {}),
              Layer.succeed(ThreadManagementService.ThreadManagementService, {
                listProjectThreads: () => Effect.succeed(peers),
                getThreadRecords: (threadId: ThreadId) =>
                  Effect.succeed({ thread: { ...sourceThread, id: threadId }, subagents }),
              } as never),
            ),
          ),
        ),
      ),
    );

  it.effect("recognizes only live sibling reviews of the same increment", () =>
    Effect.gen(function* () {
      const sibling = {
        reviewOf: { threadId: "other", incrementId: "0042-passkeys" },
        activeRunId: "active",
        deletedAt: null,
        archivedAt: null,
      };
      expect(yield* read([], [sibling])).toEqual({ kind: "running" });
      expect(
        yield* read(
          [],
          [
            { ...sibling, activeRunId: null },
            { ...sibling, archivedAt: 1 },
            { ...sibling, reviewOf: { incrementId: "another" } },
          ],
        ),
      ).toBeNull();
    }),
  );

  it.effect("says a review the thread handed out is still running", () =>
    Effect.gen(function* () {
      expect(yield* read([reviewTask])).toEqual({ kind: "running" });
    }),
  );

  it.effect("is nothing for a finished review, other work, or no record of the head", () =>
    Effect.gen(function* () {
      expect(yield* read([{ ...reviewTask, status: "completed" }])).toBeNull();
      expect(yield* read([{ ...reviewTask, routing: { taskClass: "code" } }])).toBeNull();
      expect(yield* read([{ ...reviewTask, purpose: "advisor" }])).toBeNull();
      expect(yield* read([])).toBeNull();
    }),
  );
});
