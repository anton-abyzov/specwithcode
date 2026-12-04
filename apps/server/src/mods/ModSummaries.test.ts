import { ModGitResult, ModUsageResult } from "@specweave-studio/contracts";
import { assert, describe, it as plainIt } from "@effect/vitest";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  buildModGitSummary,
  MAX_SCANNED_PROJECTS,
  readModGitSummary,
  type ModGitProjectInput,
  type ModGitStatusInput,
} from "./ModGitSummary.ts";
import { buildModUsageSummary, type ModUsageProviderInput } from "./ModUsageSummary.ts";

const decodeUsage = Schema.decodeUnknownSync(ModUsageResult);
const decodeGit = Schema.decodeUnknownSync(ModGitResult);

/** Values a mod must never receive. Each is planted in a field the builders do not read. */
const SECRETS = {
  email: "owner@example.test",
  login: "octo-owner",
  home: "/Users/someone/.claude",
  shadow: "/Users/someone/.shadow-home",
  fingerprint: "claude:sha256:" + "ab".repeat(32),
  pool: "codex:sha256:" + "cd".repeat(32),
  credential: "credential-fingerprint-9f31",
  token: "sk-live-0123456789abcdef",
  plan: "Max 20x",
  instance: "claude-personal-7c1e",
  file: "src/secret/billing.ts",
  url: "https://github.example.test/acme/widgets/pull/41",
  repository: "acme/widgets",
  headBranch: "feature/hidden-head",
  author: "review-author",
  root: "/Users/someone/work/widgets",
};

const assertNoSecrets = (value: unknown) => {
  const text = JSON.stringify(value);
  for (const [name, secret] of Object.entries(SECRETS)) {
    assert.isFalse(text.includes(secret), `${name} reached the summary`);
  }
  assert.notMatch(text, /\/Users\/|[A-Za-z]:\\\\|https?:\/\//u);
};

const LONG = "x".repeat(5_000);

/** A provider snapshot as the registry holds it, with everything a mod must not see. */
const provider = (overrides: Record<string, unknown> = {}) =>
  ({
    instanceId: SECRETS.instance,
    driver: "claudeAgent",
    displayName: "Claude",
    enabled: true,
    installed: true,
    auth: {
      status: "authenticated",
      email: SECRETS.email,
      login: SECRETS.login,
      label: `Signed in as ${SECRETS.email}`,
      profileId: SECRETS.credential,
    },
    runtimePaths: { homePath: SECRETS.home, shadowHomePath: SECRETS.shadow },
    usageLimits: {
      checkedAt: "2026-12-04T10:00:00.000Z",
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "5-hour session",
          usedPercent: 41.26,
          resetsAt: "2026-12-04T15:00:00+02:00",
          used: 615,
          limit: 1500,
          unit: SECRETS.token,
        },
        { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 82 },
      ],
      subscriptionKey: SECRETS.fingerprint,
      quotaPoolId: SECRETS.pool,
      credentialFingerprint: SECRETS.credential,
      planLabel: SECRETS.plan,
      externalUsage: { label: "Usage", url: SECRETS.url },
      credits: { hasCredits: true, unlimited: false, balance: "12.50" },
    },
    ...overrides,
  }) as unknown as ModUsageProviderInput;

describe("buildModUsageSummary", () => {
  plainIt("keeps the name, sign-in, percent and reset, and nothing of the account", () => {
    const summary = buildModUsageSummary([provider()]);
    assert.deepEqual(decodeUsage(summary), summary);
    assert.deepEqual(summary, {
      providers: [
        {
          name: "Claude",
          signedIn: true,
          usedPercent: 82,
          resetsAt: null,
          windows: [
            {
              kind: "session",
              label: "5-hour session",
              usedPercent: 41.3,
              resetsAt: "2026-12-04T13:00:00.000Z",
            },
            { kind: "weekly", label: "Weekly", usedPercent: 82, resetsAt: null },
          ],
        },
      ],
      truncated: false,
    });
    assertNoSecrets(summary);
  });

  plainIt("names a provider after its kind and never after the label a person typed", () => {
    const summary = buildModUsageSummary([
      provider({ displayName: "Claude - Work" }),
      provider({ displayName: "Codex (Acme Corp)", driver: "codex" }),
      provider({ displayName: `Claude (${SECRETS.email})` }),
      provider({ displayName: SECRETS.home, driver: "made-up-driver" }),
      provider({ displayName: "Personal", driver: "claudeAgent" }),
      provider({
        displayName: undefined,
        driver: "opencode",
        usageLimits: {
          windows: [
            { kind: "weekly", label: SECRETS.email, usedPercent: 5, resetsAt: SECRETS.url },
          ],
        },
      }),
    ]);
    assert.deepEqual(
      summary.providers.map((row) => row.name),
      ["Claude", "Codex", "Claude 2", "Provider", "Claude 3", "OpenCode"],
    );
    assert.notMatch(JSON.stringify(summary), /Work|Acme|Personal|made-up/u);
    assert.deepEqual(summary.providers[5]?.windows, [
      { kind: "weekly", label: "weekly", usedPercent: 5, resetsAt: null },
    ]);
    assertNoSecrets(summary);
  });

  plainIt("bounds every string, number and list", () => {
    const windows = Array.from({ length: 500 }, (_, index) => ({
      kind: index === 0 ? "made-up" : "weekly",
      label: LONG,
      usedPercent: index === 0 ? Number.NaN : 900 + index,
      resetsAt: LONG,
    }));
    const summary = buildModUsageSummary(
      Array.from({ length: 80 }, () => provider({ displayName: LONG, usageLimits: { windows } })),
    );
    assert.deepEqual(decodeUsage(summary), summary);
    assert.equal(summary.providers.length, 24);
    assert.isTrue(summary.truncated);
    const first = summary.providers[0]!;
    assert.equal(first.name, "Claude");
    assert.equal(summary.providers[23]?.name, "Claude 24");
    assert.equal(first.windows.length, 8);
    assert.deepEqual(first.windows[0], {
      kind: "other",
      label: `${"x".repeat(59)}…`,
      usedPercent: 0,
      resetsAt: null,
    });
    assert.equal(first.usedPercent, 100);
    assert.isBelow(JSON.stringify(summary).length, 40_000);
  });

  plainIt("reports unknown sign-in as null and leaves out providers that are off", () => {
    const summary = buildModUsageSummary([
      provider({ auth: { status: "unknown" }, usageLimits: undefined }),
      provider({ auth: { status: "unauthenticated" } }),
      provider({ enabled: false }),
      provider({ availability: "unavailable" }),
    ]);
    assert.deepEqual(
      summary.providers.map((row) => [row.signedIn, row.usedPercent]),
      [
        [null, null],
        [false, 82],
      ],
    );
  });
});

/** A Git status as the status service returns it, with the parts a mod must not see. */
const status = (overrides: Record<string, unknown> = {}) =>
  ({
    isRepo: true,
    hasPrimaryRemote: true,
    isDefaultRef: false,
    refName: "1626-mods",
    hasWorkingTreeChanges: true,
    sourceControlProvider: { kind: "github", name: SECRETS.repository, baseUrl: SECRETS.url },
    workingTree: {
      files: [
        { path: SECRETS.file, insertions: 4, deletions: 1 },
        { path: "docs/other.md", insertions: 1, deletions: 0 },
      ],
      insertions: 5,
      deletions: 1,
    },
    branchChanges: { baseRef: SECRETS.headBranch, insertions: 9, deletions: 2 },
    hasUpstream: true,
    aheadCount: 3,
    behindCount: 1,
    ...overrides,
  }) as unknown as ModGitStatusInput;

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  state: "open",
  title: "Add the usage panel",
  headBranch: SECRETS.headBranch,
  baseBranch: "main",
  isDraft: false,
  updatedAt: null,
  syncedAt: "2026-12-04T10:00:00.000Z",
  author: { login: SECRETS.author, name: SECRETS.author },
  additions: 10,
  deletions: 2,
  changedFiles: 3,
  checksState: "passing",
  ...overrides,
});

describe("buildModGitSummary", () => {
  plainIt("keeps branch, counts and pull request state, and no path, URL or author", () => {
    const summary = buildModGitSummary([
      {
        title: "Widgets",
        status: status(),
        pullRequests: [
          { ...snapshot(), key: "h/r#41", number: 41 },
          {
            ...snapshot({ state: "merged", title: "Older work", checksState: null }),
            key: "h/r#12",
            number: 12,
          },
        ],
        unreadPullRequests: 2,
      } as ModGitProjectInput,
    ]);
    assert.deepEqual(decodeGit(summary), summary);
    assert.deepEqual(summary, {
      projects: [
        {
          project: "Widgets",
          branch: "1626-mods",
          ahead: 3,
          behind: 1,
          changedFiles: 2,
          pullRequests: [
            {
              number: 41,
              title: "Add the usage panel",
              state: "open",
              draft: false,
              checks: "passing",
            },
            { number: 12, title: "Older work", state: "merged", draft: false, checks: null },
          ],
          unreadPullRequests: 2,
        },
      ],
      truncated: false,
    });
    assertNoSecrets(summary);
  });

  plainIt("bounds every string, number and list, and drops what it cannot name", () => {
    const pullRequests = [
      ...Array.from({ length: 500 }, (_, index) => ({
        ...snapshot({ title: LONG, checksState: "exploded" }),
        key: `h/r#${index + 1}`,
        number: index + 1,
      })),
      { ...snapshot({ state: "exploded" }), key: "a", number: 900 },
      { ...snapshot({ title: "   " }), key: "b", number: 901 },
      { ...snapshot(), key: "c", number: -4 },
      { ...snapshot(), key: "d", number: 1.5 },
    ];
    const projects = Array.from({ length: 70 }, (_, index) => ({
      title: LONG,
      status: status({
        refName: index === 1 ? null : LONG,
        aheadCount: Number.POSITIVE_INFINITY,
        behindCount: -8,
        workingTree: { files: { length: 4_000_000 } },
      }),
      pullRequests,
      unreadPullRequests: Number.POSITIVE_INFINITY,
    })) as ReadonlyArray<ModGitProjectInput>;
    const summary = buildModGitSummary(projects);
    assert.deepEqual(decodeGit(summary), summary);
    assert.equal(summary.projects.length, 20);
    assert.isTrue(summary.truncated);
    const first = summary.projects[0]!;
    assert.equal(first.project.length, 80);
    assert.equal(first.branch?.length, 120);
    assert.isNull(summary.projects[1]?.branch);
    assert.deepEqual([first.ahead, first.behind, first.changedFiles], [0, 0, 99_999]);
    assert.equal(first.pullRequests.length, 12);
    assert.deepEqual(
      first.pullRequests.map((row) => row.number),
      [500, 499, 498, 497, 496, 495, 494, 493, 492, 491, 490, 489],
    );
    assert.equal(first.pullRequests[0]?.title.length, 160);
    assert.isNull(first.pullRequests[0]?.checks);
    assert.equal(first.unreadPullRequests, 0);
    assert.isBelow(JSON.stringify(summary).length, 80_000);
  });

  plainIt("leaves out folders that are not repositories or could not be read", () => {
    const summary = buildModGitSummary([
      { title: "Notes", status: status({ isRepo: false }), pullRequests: [] },
      { title: "Gone", status: null, pullRequests: [] },
      { title: "Code", status: status(), pullRequests: [] },
    ]);
    assert.deepEqual(
      summary.projects.map((row) => row.project),
      ["Code"],
    );
    assert.isFalse(summary.truncated);
  });

  plainIt("keeps the same number from two repositories, and one link once", () => {
    const summary = buildModGitSummary([
      {
        title: "Two repositories",
        status: status(),
        pullRequests: [
          { ...snapshot({ title: "App change" }), key: "github.com/acme/app#7", number: 7 },
          { ...snapshot({ title: "Docs change" }), key: "github.com/acme/docs#7", number: 7 },
          { ...snapshot({ title: "App change" }), key: "github.com/acme/app#7", number: 7 },
        ],
      },
    ]);
    assert.deepEqual(summary.projects[0]?.pullRequests.map((row) => row.title).toSorted(), [
      "App change",
      "Docs change",
    ]);
  });

  plainIt("says so when pull requests were cut, and not when they all fit", () => {
    const many = (length: number): ModGitProjectInput => ({
      title: "Busy",
      status: status(),
      pullRequests: Array.from({ length }, (_, index) => ({
        ...snapshot(),
        key: `h/r#${index + 1}`,
        number: index + 1,
      })),
    });
    assert.isFalse(buildModGitSummary([many(12)]).truncated);
    const cut = buildModGitSummary([many(13)]);
    assert.equal(cut.projects[0]?.pullRequests.length, 12);
    assert.isTrue(cut.truncated);
  });

  plainIt("fills the list past folders that are not repositories", () => {
    const projects: ModGitProjectInput[] = [
      ...Array.from({ length: 30 }, (_, index) => ({
        title: `Notes ${index}`,
        status: status({ isRepo: false }),
        pullRequests: [],
      })),
      ...Array.from({ length: 20 }, (_, index) => ({
        title: `Code ${index}`,
        status: status(),
        pullRequests: [],
      })),
    ];
    const summary = buildModGitSummary(projects);
    assert.equal(summary.projects.length, 20);
    assert.equal(summary.projects[19]?.project, "Code 19");
    assert.isFalse(summary.truncated);
    assert.isTrue(buildModGitSummary([...projects, projects[49]!]).truncated);
  });
});

describe("readModGitSummary", () => {
  const projects = [
    { projectId: "p-1", title: "Widgets", workspaceRoot: SECRETS.root },
    { projectId: "p-2", title: "Broken", workspaceRoot: "/Users/someone/work/broken" },
    {
      projectId: "p-3",
      title: "Archived",
      workspaceRoot: "/Users/someone/work/old",
      workspaceSettings: { archived: true },
    },
  ];
  const link = (number: number, overrides: Record<string, unknown> = {}) => ({
    host: "github.example.test",
    repository: SECRETS.repository,
    number,
    url: SECRETS.url,
    source: "agent",
    linkedAt: "2026-12-04T10:00:00.000Z",
    snapshot: snapshot({ title: `Linked ${number}` }),
    stack: null,
    ...overrides,
  });

  it.effect("reads live projects only and survives a project that fails", () =>
    Effect.gen(function* () {
      const asked: string[] = [];
      const summary = yield* readModGitSummary({
        projects: Effect.succeed(projects),
        threads: Effect.succeed([
          {
            projectId: "p-1",
            pullRequests: [link(7), link(8, { source: "stack-dismissed" })],
          },
          { projectId: "p-3", pullRequests: [link(99)] },
          { projectId: "p-1" },
        ]),
        status: (cwd) => {
          asked.push(cwd);
          return cwd === SECRETS.root ? Effect.succeed(status()) : Effect.fail("git exploded");
        },
      });
      assert.deepEqual(asked.toSorted(), ["/Users/someone/work/broken", SECRETS.root].toSorted());
      assert.deepEqual(decodeGit(summary), summary);
      assert.deepEqual(summary.projects, [
        {
          project: "Widgets",
          branch: "1626-mods",
          ahead: 3,
          behind: 1,
          changedFiles: 2,
          pullRequests: [
            { number: 7, title: "Linked 7", state: "open", draft: false, checks: "passing" },
          ],
          unreadPullRequests: 0,
        },
      ]);
      assert.isFalse(summary.truncated);
      assertNoSecrets(summary);
    }),
  );

  it.effect("counts a link the app has not read yet and has no way to ask a host", () =>
    Effect.gen(function* () {
      const sources = {
        projects: Effect.succeed(projects.slice(0, 1)),
        threads: Effect.succeed([
          {
            projectId: "p-1",
            pullRequests: [
              link(7),
              link(9, { snapshot: null }),
              link(9, { snapshot: null }),
              link(10, { snapshot: null }),
              // Read in one thread and not in another: it is known.
              link(7, { snapshot: null }),
              link(11, { snapshot: null, source: "stack-dismissed" }),
            ],
          },
        ]),
        status: () => Effect.succeed(status()),
      };
      // Local Git, the projects and the threads are everything a read is given.
      assert.deepEqual(Object.keys(sources).toSorted(), ["projects", "status", "threads"]);
      const summary = yield* readModGitSummary(sources);
      assert.deepEqual(
        summary.projects[0]?.pullRequests.map((row) => row.number),
        [7],
      );
      assert.equal(summary.projects[0]?.unreadPullRequests, 2);
      assertNoSecrets(summary);
    }),
  );

  it.effect("tells two repositories' pull requests with one number apart", () =>
    Effect.gen(function* () {
      const summary = yield* readModGitSummary({
        projects: Effect.succeed(projects.slice(0, 1)),
        threads: Effect.succeed([
          { projectId: "p-1", pullRequests: [link(7), link(7, { repository: "acme/docs" })] },
          { projectId: "p-1", pullRequests: [link(7)] },
        ]),
        status: () => Effect.succeed(status()),
      });
      assert.deepEqual(
        summary.projects[0]?.pullRequests.map((row) => row.number),
        [7, 7],
      );
    }),
  );

  it.effect("leaves out the personal assistant and projects a check made", () =>
    Effect.gen(function* () {
      const asked: string[] = [];
      const summary = yield* readModGitSummary({
        projects: Effect.succeed([
          { ...projects[0]!, workspaceSettings: { kind: "code" } },
          {
            projectId: "p-4",
            title: "Assistant",
            workspaceRoot: "/Users/someone/assistant",
            workspaceSettings: { kind: "personal" },
          },
          {
            projectId: "p-5",
            title: "Check",
            workspaceRoot: "/Users/someone/check",
            workspaceSettings: { origin: "automated" },
          },
        ]),
        threads: Effect.succeed([]),
        status: (cwd) => {
          asked.push(cwd);
          return Effect.succeed(status());
        },
      });
      assert.deepEqual(asked, [SECRETS.root]);
      assert.deepEqual(
        summary.projects.map((row) => row.project),
        ["Widgets"],
      );
    }),
  );

  it.effect("fills the list from past folders that are not repositories", () =>
    Effect.gen(function* () {
      const many = (count: number, repositoriesFrom: number) =>
        Array.from({ length: count }, (_, index) => ({
          projectId: `m-${index}`,
          title: `Project ${index}`,
          workspaceRoot: index < repositoriesFrom ? `/notes/${index}` : `/code/${index}`,
        }));
      const read = (count: number, repositoriesFrom: number) => {
        let asked = 0;
        return readModGitSummary({
          projects: Effect.succeed(many(count, repositoriesFrom)),
          threads: Effect.succeed([]),
          status: (cwd) => {
            asked += 1;
            return Effect.succeed(status({ isRepo: cwd.startsWith("/code/") }));
          },
        }).pipe(Effect.map((summary) => ({ summary, asked: () => asked })));
      };

      // 30 folders of notes come first: the 20 repositories behind them are all listed.
      const filled = yield* read(50, 30);
      assert.equal(filled.summary.projects.length, 20);
      assert.equal(filled.summary.projects[0]?.project, "Project 30");
      assert.isFalse(filled.summary.truncated);

      // More repositories than fit: the scan stops early and says so.
      const over = yield* read(200, 0);
      assert.equal(over.summary.projects.length, 20);
      assert.isTrue(over.summary.truncated);
      assert.isAtMost(over.asked(), 24);

      // Nothing but notes: the scan is bounded, and what it never read is reported.
      const notes = yield* read(200, 200);
      assert.equal(notes.summary.projects.length, 0);
      assert.equal(notes.asked(), MAX_SCANNED_PROJECTS);
      assert.isTrue(notes.summary.truncated);
    }),
  );
});
